// Taking crew off a repo, from the repo switch screen. Two different things:
// - leave: only yourself, in a team. Your login goes in crew.json's `left` list (a plain collaborator would otherwise
//   join the team again by having write access).
// - delete: crew's files come out of the repo, in a pull request a person merges. Repo admins, or a team of one.
// Who may do which is decided here from GitHub's own answer, on the server, every time.
import { GitHubError, type GitHub, type Repo } from './gh';
import { parseConfig, withCollaborators } from './snapshot';
import { saveFile, b64, unb64 } from './write';

export type RemoveMode = 'delete' | 'leave' | 'rejoin' | 'none';
export interface RemovePlan { login: string; mode: RemoveMode; admin: boolean; solo: boolean; why?: string }
export type RemoveResult = { ok: true; mode: RemoveMode; pr?: number; url?: string; kept: string[]; failed: string[] } | { ok: false; error: string };

const QUERY = `query($owner: String!, $name: String!) { viewer { login } repository(owner: $owner, name: $name) {
  viewerPermission collaborators(first: 50) { edges { permission node { login } } }
  crew: object(expression: "HEAD:crew.json") { ... on Blob { text } }
  board: issues(labels: ["crew:board"], states: OPEN, first: 5) { nodes { number } } } }`;

/** The two templates setup copies as they are: deleted only while still exactly crew's (a test keeps these in step). */
export const PR_TEMPLATE = 'Closes #\n\n**What changed:**\n\n**Touches shared files?** No / Yes: which, and why\n\n**How I checked it:**\n\n**Added to docs/ (decisions, notes, contract)?** No / Yes\n';
export const TASK_TEMPLATE = '---\nname: Task\nabout: One piece of work one person can pick up\nlabels: []\n---\n\n**What:**\n\n**Done when:**\n\n**Files it will likely touch:** (put paths in backticks, like `src/lib/types.ts`, so crew can spot clashes)\n\n**Area:** (add the area:<name> label)\n';
/** The team's own writing: only with "also delete board, notes, labels". */
const NOTES = ['docs/contract.md', 'docs/decisions.md', 'docs/notes.md', 'docs/plan.md'];
const CREW_LABELS = /^(doing|paused|area:shared|crew:(unreviewed|review|board)|priority:(urgent|high|low))$/;
const lower = (s: string) => s.toLowerCase();

async function look(gh: GitHub, repo: Repo) {
  const d: any = await gh.graphql(QUERY, { owner: repo.owner, name: repo.name });
  const r = d?.repository;
  if (!r) throw new GitHubError('You can’t see that repo, or crew isn’t installed on it.', 404);
  const login = String(d.viewer.login);
  const text: string | null = r.crew?.text ?? null;
  const cfg = parseConfig(text);
  const admin = r.viewerPermission === 'ADMIN';
  // Solo only when the whole collaborator list was read and nobody else is on the team.
  const edges = r.collaborators?.edges;
  const team = cfg ? withCollaborators(cfg, r.collaborators).people : [];
  const solo = Array.isArray(edges) && edges.length < 50 && team.length === 1 && lower(team[0].github) === lower(login) && ['WRITE', 'MAINTAIN', 'ADMIN'].includes(r.viewerPermission);
  const left = Boolean(cfg?.left?.some((l) => lower(l) === lower(login)));
  const on = team.some((p) => lower(p.github) === lower(login));
  const mode: RemoveMode = !text ? 'none' : admin || solo ? 'delete' : left ? 'rejoin' : on ? 'leave' : 'none';
  const why = mode !== 'none' ? undefined : !text ? 'crew isn’t set up on this repo’s main branch, so there is nothing to remove. You can hide it.' : 'You aren’t on this repo’s crew team, so there is nothing to remove. You can hide it.';
  return { plan: { login, mode, admin, solo, ...(why ? { why } : {}) } as RemovePlan, cfg, text, board: (r.board?.nodes || []).map((n: any) => Number(n.number)) as number[] };
}

export const removePlan = async (gh: GitHub, repo: Repo): Promise<RemovePlan> => (await look(gh, repo)).plan;

export async function removeCrew(gh: GitHub, repo: Repo, req: { mode: string; confirm?: string; extras?: boolean }, now = Date.now()): Promise<RemoveResult> {
  const { plan, cfg, text, board } = await look(gh, repo);
  // The page asks for what it showed; if GitHub now says otherwise, nothing happens.
  if (plan.mode === 'none' || req.mode !== plan.mode) return { ok: false, error: plan.why || 'Your access to this repo changed. Close this and try again.' };
  const main = cfg?.mainBranch || 'main';
  if (plan.mode === 'delete') {
    if (lower(req.confirm || '') !== lower(repo.name)) return { ok: false, error: `Type ${repo.name} to confirm.` };
    return { ok: true, mode: 'delete', ...(await deleteCrew(gh, repo, main, plan.login, Boolean(req.extras), board, now)) };
  }
  let obj: any;
  try { obj = JSON.parse(text!); } catch { return { ok: false, error: 'crew.json on GitHub isn’t valid JSON right now, so crew won’t touch it.' }; }
  const not = (l: unknown) => typeof l !== 'string' || lower(l) !== lower(plan.login);
  const left = (Array.isArray(obj.left) ? obj.left : []).filter(not);
  if (plan.mode === 'leave') {
    left.push(plan.login);
    obj.people = (Array.isArray(obj.people) ? obj.people : []).filter((p: any) => not(p?.github));
    if (Array.isArray(obj.leads)) obj.leads = obj.leads.filter(not);
  }
  if (left.length) obj.left = left; else delete obj.left;
  const message = plan.mode === 'leave' ? `${plan.login} leaves the crew team` : `${plan.login} rejoins the crew team`;
  const saved = await saveFile(gh, main, { path: 'crew.json', kind: 'settings', text: `${JSON.stringify(obj, null, 2)}\n`, message, expected: text! }, plan.login, now);
  return { ok: true, mode: plan.mode, ...saved, ...(saved.pr ? { url: prUrl(repo, saved.pr) } : {}), kept: [], failed: [] };
}

const prUrl = (r: Repo, n: number) => `https://github.com/${r.owner}/${r.name}/pull/${n}`;

/** crew's part of AGENTS.md and CLAUDE.md taken out; the rest stays as written. */
export function withoutCrew(path: 'AGENTS.md' | 'CLAUDE.md', text: string): string {
  const at = text.indexOf('<!-- crew -->');
  if (at < 0) return text;
  let rest = text.slice(at + '<!-- crew -->'.length);
  if (path === 'CLAUDE.md') rest = rest.replace(/^\s*This repo uses crew:[^\n]*\n?/, '');
  // AGENTS.md: crew's section is its "## Working together (crew)" heading, up to the next heading of that level or higher.
  else { rest = rest.replace(/^\s*## Working together \(crew\)/, ''); const next = rest.search(/^#{1,2} /m); rest = next < 0 ? '' : rest.slice(next); }
  const before = text.slice(0, at).trimEnd();
  const out = [before, rest.trim()].filter(Boolean).join('\n\n');
  return out ? `${out}\n` : '';
}

/** crew's keys out of .claude/settings.json. Null when it isn't readable JSON (then it is left alone). */
export function settingsWithoutCrew(text: string): string | null {
  let s: any;
  try { s = JSON.parse(text); } catch { return null; }
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  if (s.extraKnownMarketplaces) { delete s.extraKnownMarketplaces.crew; if (!Object.keys(s.extraKnownMarketplaces).length) delete s.extraKnownMarketplaces; }
  if (s.enabledPlugins) { delete s.enabledPlugins['crew@crew']; if (!Object.keys(s.enabledPlugins).length) delete s.enabledPlugins; }
  if (Array.isArray(s.permissions?.allow)) s.permissions.allow = s.permissions.allow.filter((p: unknown) => !String(p).startsWith('Skill(crew:'));
  return Object.keys(s).length ? `${JSON.stringify(s, null, 2)}\n` : '';
}

async function deleteCrew(gh: GitHub, repo: Repo, main: string, me: string, extras: boolean, board: number[], now: number) {
  const kept: string[] = [], failed: string[] = [];
  const branch = `crew-remove-${lower(me).replace(/[^a-z0-9-]/g, '')}-${now.toString(36)}`;
  const head = (await gh.rest('GET', `git/ref/heads/${main}`)).object.sha;
  await gh.rest('POST', 'git/refs', { ref: `refs/heads/${branch}`, sha: head });
  const read = async (path: string) => {
    try { const g = await gh.rest('GET', `contents/${path}?ref=${branch}`); return { sha: String(g.sha), text: unb64(String(g.content || '')) }; } catch (e) { if (e instanceof GitHubError && e.status === 404) return null; throw e; }
  };
  const drop = (path: string, sha: string) => gh.rest('DELETE', `contents/${path}`, { message: `Remove crew: ${path}`, sha, branch });
  const write = (path: string, sha: string, text: string) => gh.rest('PUT', `contents/${path}`, { message: `Remove crew from ${path}`, content: b64(text), sha, branch });

  // The workflow needs a permission the App may not have: then it is named in the pull request, to delete by hand.
  const check = '.github/workflows/crew-check.yml';
  const workflow = await read(check);
  if (workflow) { try { await drop(check, workflow.sha); } catch (e) { if (!(e instanceof GitHubError && [403, 404, 422].includes(e.status))) throw e; failed.push(check); } }
  for (const [path, ours] of [['.github/pull_request_template.md', PR_TEMPLATE], ['.github/ISSUE_TEMPLATE/task.md', TASK_TEMPLATE]]) {
    const f = await read(path);
    if (!f) continue;
    if (f.text.trim() === ours.trim()) await drop(path, f.sha); else kept.push(path);
  }
  for (const path of ['AGENTS.md', 'CLAUDE.md'] as const) {
    const f = await read(path);
    if (!f) continue;
    const next = withoutCrew(path, f.text);
    if (next === f.text) continue;
    // A file that was only crew's goes; setup's bare "# CLAUDE.md" title counts as only crew's.
    if (!next.trim() || next.trim() === '# CLAUDE.md') await drop(path, f.sha); else await write(path, f.sha, next);
  }
  const settings = await read('.claude/settings.json');
  if (settings) {
    const next = settingsWithoutCrew(settings.text);
    if (next === null) kept.push('.claude/settings.json');
    else if (!next) await drop('.claude/settings.json', settings.sha);
    else if (next !== settings.text) await write('.claude/settings.json', settings.sha, next);
  }
  for (const path of NOTES) {
    const f = await read(path);
    if (!f) continue;
    if (extras) await drop(path, f.sha); else kept.push(path);
  }
  // Last: while it is there, this can be run again.
  const cfg = await read('crew.json');
  if (cfg) await drop('crew.json', cfg.sha);

  const body = ['Removes crew from this repo. Asked for from the crew repo screen. Nothing changes on main until you merge this.',
    kept.length ? `\nKept:\n${kept.map((p) => `- \`${p}\``).join('\n')}` : '',
    failed.length ? `\nCrew could not delete these, so delete them by hand:\n${failed.map((p) => `- \`${p}\``).join('\n')}` : '',
    '\nThe crew GitHub App stays installed until you remove it in GitHub’s settings.'].filter(Boolean).join('\n');
  const pr = await gh.rest('POST', 'pulls', { title: 'Remove crew', head: branch, base: main, body });

  // The board and labels aren't files, so they can't wait for the merge. Only once the pull request is open.
  if (extras) {
    for (const n of board) { try { await gh.rest('PATCH', `issues/${n}`, { state: 'closed' }); } catch { failed.push(`the crew board (#${n})`); } }
    try {
      for (const l of (await gh.rest('GET', 'labels?per_page=100')) as { name: string }[]) {
        if (CREW_LABELS.test(l.name)) await gh.rest('DELETE', `labels/${encodeURIComponent(l.name)}`);
      }
    } catch { failed.push('some crew labels'); }
  }
  return { pr: pr.number as number, url: prUrl(repo, pr.number), kept, failed };
}
