// Doing one dashboard action for real. Read GitHub fresh, check the version the person saw, run the same rule the
// page ran, then make the smallest GitHub change that matches. Nothing is written if any check fails.
import { runAction, taskOf, type ActionInput } from './actions';
import { goLive, IDEA_LABEL, parseVersion, recipients, settingsOf, type Ctx, type Settings, type Task, type TaskState } from './logic';
import { marker, writeContent, writeDue, writeTick, writeWith } from './markers';
import { BOARD_LABEL, membersOf, parseConfig, readSnapshot, type Raw } from './snapshot';
import type { Snapshot } from './types';
import { GitHubError, type GitHub, type Repo } from './gh';

/** ok: what happened, plus the issue's new version (for an undo) and the id of a new note (so it can be taken back). */
export type Outcome = { ok: true; activity: string; warning?: string; number?: number; updatedAt?: string; id?: string } | { ok: false; error: string; wait?: boolean };
/** A snapshot the host read moments ago. Under 10 s old, it is used for the rule check instead of reading all of
 * GitHub again; a task's own version is still read fresh (one small call) before anything is written. */
export interface Cached { snap: Snapshot; raw: Raw; at: number }

// GitHub lets anyone who can read a repo open issues and comment, but drops the owner, phase and labels without saying,
// and the team never sees their notes: so say no before anything half-lands.
const READ_ONLY = 'You can only read this repo on GitHub, so crew can’t save changes for you. Ask its owner for write access.';
const STATE_LABEL: Partial<Record<TaskState, string>> = { doing: 'doing', paused: 'paused', review: 'crew:review' };
const ALL_STATE_LABELS = ['doing', 'paused', 'crew:review'];
/** People's text can't carry markers of its own: an HTML comment opener is shown, not hidden. */
/** Typed text can't pose as one of crew's hidden markers; other HTML comments (issue templates) are left alone. */
const noMarkers = (s: string) => s.replace(/<!--(\s*crew:)/gi, '&lt;!--$1');
const safeText = (s: string) => s.replace(/<!--/g, '&lt;!--').replace(/-->/g, '--&gt;');
const pings = (to: string) => recipients(to).map((l) => `@${l} `).join('');
const PIN = 'mutation PinBoard($id: ID!) { pinIssue(input: {issueId: $id}) { issue { number } } }';

export const b64 = (text: string) => { const bytes = new TextEncoder().encode(text); let bin = ''; for (const x of bytes) bin += String.fromCharCode(x); return btoa(bin); };
/** Save docs/plan.md on main as one commit. When main is protected, the same change goes on a crew-plan-* branch
 * with a pull request instead. Returns the PR number in that case. `expected`: the plan the change was made from;
 * if main says something else now, a teammate saved in between and nothing is written. */
export function savePlan(gh: GitHub, main: string, text: string, me: string, now = Date.now(), expected?: string): Promise<{ pr?: number }> {
  return saveFile(gh, main, { path: 'docs/plan.md', kind: 'plan', text, message: 'Update the project plan', expected }, me, now);
}
const CLASH: Record<'plan' | 'settings', string> = {
  plan: 'Someone changed the plan while you were editing. Your draft is kept: copy what you need, press Cancel to see their version, then edit again.',
  settings: 'Someone changed crew.json while you were saving. Showing the latest now.',
};
/** One crew-owned file saved as one commit on main, or (main protected) on its own branch with a pull request.
 * Never last-write-wins: the file on main must still be what the change was made from (`expected`), the save names
 * the version it read, and when GitHub refuses, main is read again: if the file moved, it was a teammate's save
 * (refused, nothing written); if not, main is protected (a pull request built on that same version). */
export async function saveFile(gh: GitHub, main: string, f: { path: 'docs/plan.md' | 'crew.json'; kind: 'plan' | 'settings'; text: string; message: string; expected?: string }, me: string, now = Date.now()): Promise<{ pr?: number }> {
  const read = async (ref: string) => {
    try { const g = await gh.rest('GET', `contents/${f.path}?ref=${ref}`); return { sha: String(g?.sha || ''), text: typeof g?.content === 'string' ? unb64(g.content) : null }; } catch (e) { if (e instanceof GitHubError && e.status === 404) return null; throw e; }
  };
  const put = async (branch: string, sha?: string) => gh.rest('PUT', `contents/${f.path}`, { message: f.message, content: b64(f.text), branch, ...(sha ? { sha } : {}) });
  const before = await read(main);
  if (f.expected !== undefined && before?.text != null && before.text.trim() !== f.expected.trim()) throw new GitHubError(CLASH[f.kind], 409);
  if (f.expected !== undefined && !before && f.expected.trim()) throw new GitHubError(CLASH[f.kind], 409);
  try { await put(main, before?.sha); return {}; } catch (e) {
    if (!(e instanceof GitHubError) || ![403, 409, 422].includes(e.status)) throw e;
    const now2 = await read(main);
    if ((now2?.sha || '') !== (before?.sha || '')) throw new GitHubError(CLASH[f.kind], 409);
  }
  const head = (await gh.rest('GET', `git/ref/heads/${main}`)).object.sha;
  const branch = `crew-${f.kind}-${me.toLowerCase().replace(/[^a-z0-9-]/g, '')}-${now.toString(36)}`;
  await gh.rest('POST', 'git/refs', { ref: `refs/heads/${branch}`, sha: head });
  await put(branch, (await read(branch))?.sha);
  const pr = await gh.rest('POST', 'pulls', { title: f.message, head: branch, base: main, body: 'Changed in the crew dashboard. Main is protected, so this waits for a review.' });
  return { pr: pr.number };
}

/** The version PR: a crew-release-vX-Y-Z branch from main where plugin.json and package.json say the new version.
 * Only their "version" line changes; the result must still parse with that version, or nothing is opened. */
async function openVersionPr(gh: GitHub, main: string, sha: string, v: string): Promise<{ pr: number; resumed?: boolean }> {
  const branch = `crew-release-v${v.replace(/\./g, '-')}`;
  try { await gh.rest('POST', 'git/refs', { ref: `refs/heads/${branch}`, sha }); } catch (e) {
    if (!(e instanceof GitHubError && e.status === 422)) throw e;
    // Pressing Go live again after closing the page: the version PR is already open, so carry on with that one.
    const open = await openReleasePr(gh, branch, v);
    if (open) return { pr: open, resumed: true };
    throw new GitHubError(`A pull request for v${v} is already being made (branch ${branch}). Merge or close it first.`, 422);
  }
  for (const file of ['plugin/.claude-plugin/plugin.json', 'package.json']) {
    const got = await gh.rest('GET', `contents/${file}?ref=${branch}`);
    const text = unb64(String(got?.content || ''));
    const next = text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${v}$2`);
    let ok = false;
    try { ok = JSON.parse(next).version === v; } catch { /* checked below */ }
    if (!ok) throw new GitHubError(`${file} doesn’t have a version crew can change. Nothing was opened.`);
    await gh.rest('PUT', `contents/${file}`, { message: `Release v${v}`, content: b64(next), branch, sha: got.sha });
  }
  const pr = await gh.rest('POST', 'pulls', { title: `Release v${v}`, head: branch, base: main, body: `Sets crew's version to ${v}. Opened by Go live in the crew dashboard. Once this is merged and main's checks pass, Go live publishes v${v}.` });
  try { await gh.rest('PATCH', `issues/${pr.number}`, { labels: ['release'] }); } catch { /* the label only spares the linked-issue check */ }
  return { pr: pr.number };
}

/** The open pull request on this release branch, if Go live already made one. */
async function openReleasePr(gh: GitHub, branch: string, v: string): Promise<number | null> {
  const list = await gh.rest('GET', 'pulls?state=open&per_page=100');
  const hit = (Array.isArray(list) ? list : []).find((p: any) => p?.head?.ref === branch && p?.title === `Release v${v}`);
  return hit && Number.isInteger(hit.number) ? hit.number : null;
}

const RELEASE_TITLE = /^Release v(\d{1,4}\.\d{1,4}\.\d{1,4})$/;
const VERSION_FILES = ['package.json', 'plugin/.claude-plugin/plugin.json'];
const VERSION_LINE = /^\s*"version"\s*:\s*"[^"]*",?\s*$/;
/** Merges a pull request only if Go live opened it, read fresh from GitHub: its branch is crew-release-vX-Y-Z from this
 * repo (not a fork), its title is "Release vX.Y.Z", it carries the `release` label, a lead opened it, its checks all
 * passed, and the only change is the "version" line of the two version files. Anything else is refused and nothing merges. */
async function mergeReleasePr(gh: GitHub, main: string, n: number, isLead: (login: string) => boolean): Promise<{ ok: true; version: string; merged: boolean } | { ok: false; error: string; wait?: boolean }> {
  const no = (why: string) => ({ ok: false as const, error: `PR #${n} isn’t a release pull request that Go live opened (${why}), so crew won’t merge it.` });
  const pr = await gh.rest('GET', `pulls/${n}`);
  const m = RELEASE_TITLE.exec(String(pr?.title || ''));
  if (!pr || !m) return no('its title isn’t “Release vX.Y.Z”');
  const v = m[1];
  if (pr.head?.ref !== `crew-release-v${v.replace(/\./g, '-')}`) return no('its branch isn’t crew-release-v' + v.replace(/\./g, '-'));
  if (!pr.head?.repo || !pr.base?.repo || pr.head.repo.full_name !== pr.base.repo.full_name) return no('it comes from a fork');
  if (pr.base?.ref !== main) return no(`it doesn’t target ${main}`);
  if (!(pr.labels || []).some((l: any) => (typeof l === 'string' ? l : l?.name) === 'release')) return no('it has no release label');
  if (!isLead(String(pr.user?.login || ''))) return no('a lead didn’t open it');
  if (pr.merged) return { ok: true, version: v, merged: false };
  if (pr.state !== 'open') return { ok: false, error: `PR #${n} is closed without being merged.` };
  const files = await gh.rest('GET', `pulls/${n}/files?per_page=100`);
  const names = (Array.isArray(files) ? files : []).map((f: any) => String(f?.filename));
  if (names.length !== VERSION_FILES.length || !VERSION_FILES.every((f) => names.includes(f))) return no('it changes more than the two version files');
  for (const f of files) {
    const lines = String(f.patch || '').split('\n').filter((l) => /^[+-]/.test(l));
    const del = lines.filter((l) => l[0] === '-'), add = lines.filter((l) => l[0] === '+');
    if (f.status !== 'modified' || del.length !== 1 || add.length !== 1 || !VERSION_LINE.test(del[0].slice(1)) || !VERSION_LINE.test(add[0].slice(1))) return no(`${f.filename} changes more than its version line`);
    if (!add[0].includes(`"${v}"`)) return no(`${f.filename} doesn’t set version ${v}`);
  }
  const sha = String(pr.head?.sha || '');
  if (!/^[0-9a-f]{40}$/.test(sha)) return no('its latest commit can’t be read');
  const runs = (await gh.rest('GET', `commits/${sha}/check-runs?per_page=100`))?.check_runs || [];
  const status = await gh.rest('GET', `commits/${sha}/status`);
  const statuses = Array.isArray(status?.statuses) ? status.statuses : [];
  const bad = runs.find((r: any) => r.status === 'completed' && !['success', 'neutral', 'skipped'].includes(r.conclusion));
  if (bad || ['failure', 'error'].includes(status?.state)) return { ok: false, error: `PR #${n}’s checks failed${bad ? ` (${String(bad.name).slice(0, 60)})` : ''}. Nothing was merged and nothing goes live.` };
  if (!runs.length && !statuses.length) return { ok: false, error: `PR #${n}’s checks haven’t started yet.`, wait: true };
  if (runs.some((r: any) => r.status !== 'completed') || (statuses.length && status?.state === 'pending')) return { ok: false, error: `PR #${n}’s checks are still running.`, wait: true };
  if (pr.mergeable === false) return { ok: false, error: `PR #${n} has a merge conflict. Close it and press Go live again.` };
  await gh.rest('PUT', `pulls/${n}/merge`, { sha, merge_method: 'squash', commit_title: `Release v${v} (#${n})` });
  return { ok: true, version: v, merged: true };
}

export const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s+/g, '')), (c) => c.charCodeAt(0)));
/** Team settings, written into crew.json as GitHub has it right now. Only staleDays, checks and review change; every other
 * line of the file stays as it is. The lead check runs again on this fresh copy, so a stale page can't slip past it. */
async function saveSettings(gh: GitHub, main: string, next: Settings, seen: Settings, raw: Raw, team: Map<string, string>, me: string, message: string): Promise<{ pr?: number } | { error: string }> {
  const file = await gh.rest('GET', `contents/crew.json?ref=${main}`);
  const text = typeof file?.content === 'string' ? unb64(file.content) : '';
  let obj: any;
  try { obj = JSON.parse(text); } catch { return { error: 'crew.json on GitHub isn’t valid JSON right now, so crew won’t touch it. The crew doctor skill finds what is wrong.' }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { error: 'crew.json on GitHub isn’t a crew config right now, so crew won’t touch it.' };
  const cfg = parseConfig(text);
  const lead = cfg && membersOf(cfg, raw.admins, team).find((m) => m.login.toLowerCase() === me.toLowerCase())?.role === 'lead';
  if (!lead) return { error: 'Only a lead can change team settings.' };
  const now = settingsOf(obj);
  if (now.staleDays !== seen.staleDays || now.review !== seen.review || Object.keys(now.checks).some((k) => (now.checks as any)[k] !== (seen.checks as any)[k])) return { error: 'Someone changed the settings while you had them open. Showing theirs now.' };
  obj.staleDays = next.staleDays;
  obj.review = next.review;
  obj.checks = { ...(obj.checks && typeof obj.checks === 'object' && !Array.isArray(obj.checks) ? obj.checks : {}), ...next.checks };
  return saveFile(gh, main, { path: 'crew.json', kind: 'settings', text: JSON.stringify(obj, null, 2) + '\n', message, expected: text }, me);
}

export async function perform(gh: GitHub, repo: Repo, a: ActionInput, opts: { base?: string; confirmed?: boolean; now?: number; cached?: Cached | null } = {}): Promise<Outcome> {
  const t0 = opts.now ?? Date.now();
  // Going live always reads GitHub fresh: the version, the last release and main's checks must be right now. So does a
  // phase edit: a phase has no version to ask about, so a kept copy would miss a change made seconds ago.
  const recent = opts.cached && t0 - opts.cached.at < 10000 && !['goLive', 'mergeRelease', 'editPhase'].includes(a.name) ? opts.cached : null;
  let { snap, raw } = recent || (await readSnapshot(gh, repo, opts.now));
  const n = taskOf(a);
  // The issue exactly as GitHub has it now. With a recent snapshot, one small read says whether it is still current.
  let fresh: { body: string; labels: string[]; updatedAt: string } | null = null;
  if (n !== null && recent) {
    let got: any = null;
    try { got = await gh.rest('GET', `issues/${n}`); } catch (e) { if (!(e instanceof GitHubError && e.status === 404)) throw e; }
    if (got && got.updated_at === raw.issues.get(n)?.updatedAt) fresh = { body: got.body || '', labels: (got.labels || []).map((l: any) => (typeof l === 'string' ? l : l.name)), updatedAt: got.updated_at };
    else ({ snap, raw } = await readSnapshot(gh, repo, opts.now));
  }
  if (!raw.config) return { ok: false, error: raw.noConfig! };
  const members = membersOf(raw.config, raw.admins, new Map(snap.team.map((p) => [p.login.toLowerCase(), p.name])));
  const me = members.find((m) => m.login.toLowerCase() === snap.me.toLowerCase());
  if (!me) return { ok: false, error: `You (${snap.me}) aren’t in this repo’s crew.json. Ask a lead to add you.` };
  if (raw.readOnly) return { ok: false, error: READ_ONLY };
  const actor = { login: me.login, role: me.role };
  const ctx: Ctx = { today: snap.today, team: members, phases: snap.phases, now: new Date(opts.now ?? Date.now()).toISOString(), branches: snap.branches };

  if (n !== null) {
    const issue = raw.issues.get(n);
    if (!issue) return { ok: false, error: `#${n} isn’t ${a.name.endsWith('Idea') || a.name === 'makeTask' ? 'an idea' : 'a task'} in this repo any more.` };
    if (opts.base && opts.base !== issue.updatedAt) return { ok: false, error: `#${n} changed on GitHub since you opened it. Showing the latest now.` };
  }

  const r = runAction(a, { tasks: snap.tasks, notes: snap.notes, phases: snap.phases, ideas: snap.ideas || [], planDoc: snap.planDoc, settings: snap.settings, release: snap.release }, actor, ctx, opts.confirmed);
  if (!r.ok) return { ok: false, error: r.error || r.confirm || 'That change isn’t allowed.', ...(r.wait ? { wait: true } : {}) };
  if (r.unchanged) return { ok: true, activity: '' };
  const done = { ok: true as const, activity: r.activity, ...(r.warning ? { warning: r.warning } : {}) };

  switch (a.name) {
    case 'createTask': {
      const t = r.value.tasks.at(-1)!;
      const text = [noMarkers(t.body || ''), (t.checklist || []).map((i) => `- [ ] ${noMarkers(i.text)}`).join('\n')].filter(Boolean).join('\n\n');
      const body = writeWith(writeDue(text, a.due), t.assignee, t.helpers || [], []);
      const made = await gh.rest('POST', 'issues', { title: t.title, body, assignees: t.assignee ? [t.assignee, ...(t.helpers || [])] : [], ...(a.phase ? { milestone: a.phase } : {}) });
      return { ...done, activity: `added #${made.number} ${made.title}`, number: made.number };
    }
    case 'addIdea': {
      const idea = r.value.ideas![0];
      const made = await gh.rest('POST', 'issues', { title: idea.title, body: noMarkers(idea.body), labels: [IDEA_LABEL] });
      return { ...done, activity: `added the idea #${made.number} ${made.title}`, number: made.number };
    }
    case 'backIdea': {
      if (a.on) await gh.rest('POST', `issues/${a.n}/reactions`, { content: '+1' });
      else {
        // Only ever the signed-in person's own 👍.
        const mine = raw.ideaThumbs.get(a.n)?.get(snap.me.toLowerCase());
        if (mine) await gh.rest('DELETE', `issues/${a.n}/reactions/${mine}`);
      }
      return done;
    }
    case 'dropIdea': {
      const why = (a.reason || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
      await gh.rest('POST', `issues/${a.n}/comments`, { body: `Not doing this idea${why ? `: ${safeText(why)}` : '.'}` });
      await gh.rest('PATCH', `issues/${a.n}`, { state: 'closed', state_reason: 'not_planned' });
      return done;
    }
    case 'makeTask': {
      // The same issue becomes the task: the idea label goes, the phase, owner and date arrive.
      const t = r.value.tasks.find((x) => x.number === a.n)!;
      const issue = raw.issues.get(a.n)!;
      const body = writeWith(writeDue(noMarkers(t.body || ''), t.due), t.assignee, [], []);
      const saved = await gh.rest('PATCH', `issues/${a.n}`, { title: t.title, body, assignees: t.assignee ? [t.assignee] : [], labels: issue.labels.filter((l) => l !== IDEA_LABEL), milestone: t.phase || null });
      return { ...done, number: a.n, ...(saved?.updated_at ? { updatedAt: saved.updated_at } : {}) };
    }
    case 'setPlan': {
      const main = raw.config.mainBranch || 'main';
      const out = await savePlan(gh, main, r.value.planDoc || '', snap.me, Date.now(), snap.planDoc);
      return out.pr ? { ...done, activity: `proposed a plan change in PR #${out.pr}`, warning: `${main} is protected, so the change is a pull request (#${out.pr}). It shows here once it is merged.` } : done;
    }
    case 'goLive': {
      const rel = snap.release!;
      const step = goLive(rel, a.version, actor, ctx, true, a.only);
      if (!step.ok) return { ok: false, error: step.error || 'That isn’t allowed.', ...(step.wait ? { wait: true } : {}) };
      const v = step.value.version;
      if (step.value.step === 'publish') {
        await gh.rest('POST', 'releases', { tag_name: `v${v}`, target_commitish: rel.mainSha, name: `v${v}`, generate_release_notes: true });
        return { ...done, warning: `Every team’s crew updates within the hour; the hosted dashboard deploys from the release.` };
      }
      const out = await openVersionPr(gh, raw.config.mainBranch || 'main', rel.mainSha, v);
      return { ...done, number: out.pr, activity: out.resumed ? `carried on with PR #${out.pr} for crew v${v}` : `opened PR #${out.pr} to set crew’s version to ${v}`, warning: `Merge PR #${out.pr} once its checks pass, then press Go live again to publish v${v}.` };
    }
    case 'mergeRelease': {
      const leads = new Set(members.filter((m) => m.role === 'lead').map((m) => m.login.toLowerCase()));
      const out = await mergeReleasePr(gh, raw.config.mainBranch || 'main', a.pr, (login) => leads.has(login.toLowerCase()));
      if (!out.ok) return { ok: false, error: out.error, ...(out.wait ? { wait: true } : {}) };
      return { ...done, number: a.pr, activity: out.merged ? `merged PR #${a.pr}, which sets crew’s version to ${out.version}` : `found PR #${a.pr} already merged` };
    }
    case 'setSettings': {
      const main = raw.config.mainBranch || 'main';
      const words = r.activity.replace(/^changed team settings: /, '');
      const out = await saveSettings(gh, main, r.value.settings!, snap.settings!, raw, new Map(snap.team.map((p) => [p.login.toLowerCase(), p.name])), snap.me, `Team settings: ${words}`.slice(0, 200));
      if ('error' in out) return { ok: false, error: out.error };
      return out.pr ? { ...done, activity: `proposed a settings change in PR #${out.pr}`, warning: `${main} is protected, so the change is a pull request (#${out.pr}). It takes effect once it is merged.` } : done;
    }
    case 'createPhase': {
      const p = r.value.phases.at(-1)!;
      await gh.rest('POST', 'milestones', { title: p.title, due_on: `${p.due}T12:00:00Z`, description: p.goal });
      return done;
    }
    case 'editPhase': {
      const p = r.value.phases.find((x) => x.number === a.n)!;
      await gh.rest('PATCH', `milestones/${a.n}`, { title: p.title, due_on: `${p.due}T12:00:00Z`, description: p.goal });
      return done;
    }
    case 'removePhase': {
      // GitHub takes the milestone off every issue that had it.
      await gh.rest('DELETE', `milestones/${a.n}`);
      return done;
    }
    case 'postNote': {
      const board = await ensureBoard(gh, repo, snap.board);
      const note = r.value.notes[0];
      const text = [note.title, note.text].filter(Boolean).join('\n');
      // A note to people starts with their @logins, so GitHub notifies each one. Notes to everyone mention nobody.
      const ping = pings(note.to);
      const made = await gh.rest('POST', `issues/${board}/comments`, { body: `${marker('note', { kind: 'note', to: note.to, about: note.about, reply: note.replyTo })}\n${ping}${safeText(text)}` });
      return { ...done, id: String(made.id) };
    }
    case 'deleteNote': {
      const note = snap.notes.find((x) => x.id === a.id)!;
      // The note becomes a placeholder: replies keep their thread, History keeps "X deleted a note".
      await gh.rest('PATCH', `issues/comments/${a.id}`, { body: `${marker('note', { kind: note.kind, to: note.to, about: note.about, reply: note.replyTo, deleted: 1 })}\nDeleted.` });
      return done;
    }
    case 'markRead': {
      if (a.read) await gh.rest('POST', `issues/comments/${a.id}/reactions`, { content: 'eyes' });
      else {
        // Only ever the signed-in person's own reaction.
        const mine = raw.reactions.get(a.id)?.get(snap.me.toLowerCase());
        if (mine) await gh.rest('DELETE', `issues/comments/${a.id}/reactions/${mine}`);
      }
      return done;
    }
    case 'react': {
      if (a.on) await gh.rest('POST', `issues/comments/${a.id}/reactions`, { content: '+1' });
      else {
        // Only ever the signed-in person's own 👍.
        const mine = raw.thumbs.get(a.id)?.get(snap.me.toLowerCase());
        if (mine) await gh.rest('DELETE', `issues/comments/${a.id}/reactions/${mine}`);
      }
      return done;
    }
    case 'setProfile': {
      const board = await ensureBoard(gh, repo, snap.board);
      const p = { name: a.display.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(), colour: a.colour || undefined };
      const body = `${marker('profile', p)}\n${safeText(p.name)}’s crew profile.`;
      const mine = raw.profiles.get(snap.me.toLowerCase());
      if (mine) await gh.rest('PATCH', `issues/comments/${mine}`, { body });
      else await gh.rest('POST', `issues/${board}/comments`, { body });
      return done;
    }
    default: {
      const before = snap.tasks.find((t) => t.number === n)!;
      const after = r.value.tasks.find((t) => t.number === n)!;
      const known = raw.issues.get(n!)!;
      const issue = fresh ? { ...known, ...fresh } : known;
      // Comments first: a request or its answer is the record of what happened.
      const reason = a.name === 'respond' && !a.accept ? after.declined?.reason || '' : '';
      if (a.name === 'respond') await gh.rest('POST', `issues/${n}/comments`, { body: `${marker('answer', { v: a.accept ? 'accept' : 'decline', reason })}\n${a.accept ? 'Accepted: taking this over.' : `Said no to taking this over${reason ? `: ${safeText(reason)}` : '.'}`}` });
      if (a.name === 'cancelOffer') await gh.rest('POST', `issues/${n}/comments`, { body: `${marker('cancel')}\nCancelled the request to take this over.` });
      if (after.offer && after.offer.to !== before.offer?.to) {
        const asker = members.find((m) => m.login === after.offer!.from)?.name || after.offer.from;
        await gh.rest('POST', `issues/${n}/comments`, { body: `${marker('offer', { to: '@' + after.offer.to, from: '@' + after.offer.from })}\n@${after.offer.to}, ${asker} asked you to take over this task. Answer in the crew dashboard; it stays theirs until you accept.` });
      }
      const patch = issuePatch(before, after, issue);
      if (a.name === 'tick') {
        const body = writeTick(issue.body, a.index, a.done);
        if (body === null) return { ok: false, error: `#${n}’s checklist changed on GitHub since you opened it. Showing the latest now.` };
        patch.body = body;
      }
      if (a.name === 'editTask') {
        if (after.title !== before.title) patch.title = after.title;
        patch.body = writeContent(issue.body, before.body || '', noMarkers(after.body || ''), (after.checklist || []).map((i) => ({ text: noMarkers(i.text), done: i.done, ...(i.note ? { note: noMarkers(i.note) } : {}) })));
      }
      if (!Object.keys(patch).length) return done;
      const saved = await gh.rest('PATCH', `issues/${n}`, patch);
      return { ...done, ...(saved?.updated_at ? { updatedAt: saved.updated_at } : {}) };
    }
  }
}

/** A note from the command line (crew note) or a chat's handoff. `cid` is a random id written into the marker, so a
 * retry from the outbox finds the first try and never posts twice. Notes follow the same rules as the dashboard's.
 * A handoff mentions nobody, and edits this person's last handoff on the same task if that one is under an hour old. */
export interface CliNote { cid: string; kind: 'note' | 'handoff' | 'version'; text: string; to: string; about?: string; replyTo?: string }
export async function postOnce(gh: GitHub, repo: Repo, n: CliNote, opts: { now?: number } = {}): Promise<Outcome> {
  if (n.kind === 'version') return postVersion(gh, repo, n.text, opts);
  if (!/^[a-z0-9]{6,32}$/.test(n.cid)) return { ok: false, error: 'A note needs a proper id.' };
  const { snap, raw } = await readSnapshot(gh, repo, opts.now);
  const already = snap.notes.find((x) => x.cid === n.cid);
  if (already) return { ok: true, activity: 'already posted', id: already.id };
  if (!raw.config) return { ok: false, error: raw.noConfig! };
  const members = membersOf(raw.config, raw.admins, new Map(snap.team.map((p) => [p.login.toLowerCase(), p.name])));
  const me = members.find((m) => m.login.toLowerCase() === snap.me.toLowerCase());
  if (!me) return { ok: false, error: `You (${snap.me}) aren’t in this repo’s crew.json. Ask a lead to add you.` };
  const actor = { login: me.login, role: me.role };
  const ctx: Ctx = { today: snap.today, team: members, phases: snap.phases, now: new Date(opts.now ?? Date.now()).toISOString(), branches: snap.branches };
  if (raw.readOnly) return { ok: false, error: READ_ONLY };
  const text = n.text.replace(/\r\n?/g, '\n').trim();
  if (n.kind === 'handoff') {
    if (!text || text.length > 8000) return { ok: false, error: 'A handoff needs some text, up to 8000 characters.' };
    const about = /^#\d{1,9}$/.test(n.about || '') ? n.about : undefined;
    const last = snap.notes.find((x) => x.kind === 'handoff' && x.claude && !x.deleted && x.who.toLowerCase() === me.login.toLowerCase() && x.about === about && x.ago < 60);
    const body = (t: string) => `${marker('note', { kind: 'handoff', to: 'all', about, by: 'claude', cid: n.cid })}\n${safeText(t)}`;
    if (last) {
      await gh.rest('PATCH', `issues/comments/${last.id}`, { body: body(mergeHandoff([last.title, last.text].join('\n'), text)) });
      return { ok: true, activity: 'updated the handoff', id: last.id };
    }
    const board = await ensureBoard(gh, repo, snap.board);
    const made = await gh.rest('POST', `issues/${board}/comments`, { body: body(text) });
    return { ok: true, activity: 'left a handoff', id: String(made.id) };
  }
  const r = runAction({ name: 'postNote', text, to: n.to, about: n.about, replyTo: n.replyTo }, { tasks: snap.tasks, notes: snap.notes, phases: snap.phases }, actor, ctx);
  if (!r.ok) return { ok: false, error: r.error || 'That note isn’t allowed.' };
  const note = r.value.notes[0];
  const board = await ensureBoard(gh, repo, snap.board);
  const ping = pings(note.to);
  const made = await gh.rest('POST', `issues/${board}/comments`, { body: `${marker('note', { kind: 'note', to: note.to, about: note.about, reply: note.replyTo, cid: n.cid })}\n${ping}${safeText([note.title, note.text].filter(Boolean).join('\n'))}` });
  return { ok: true, activity: r.activity, id: String(made.id) };
}

/** The crew version this person runs, in one comment of theirs on the crew board, edited when it changes. No board yet:
 * nothing is written, because a version is not worth opening an issue for. */
async function postVersion(gh: GitHub, repo: Repo, version: string, opts: { now?: number }): Promise<Outcome> {
  if (!parseVersion(version)) return { ok: false, error: 'That isn’t a crew version.' };
  const { snap, raw } = await readSnapshot(gh, repo, opts.now);
  if (!snap.team.some((p) => p.login.toLowerCase() === snap.me.toLowerCase())) return { ok: false, error: `You (${snap.me}) aren’t in this repo’s crew.json.` };
  if (!snap.board) return { ok: false, error: 'This repo has no crew board yet.' };
  const mine = raw.versions.get(snap.me.toLowerCase());
  if (mine?.v === version) return { ok: true, activity: 'already up to date', id: mine.id };
  const body = `${marker('version', { v: version })}\nUses crew ${version}. crew keeps this comment up to date for the Members page.`;
  if (mine) { await gh.rest('PATCH', `issues/comments/${mine.id}`, { body }); return { ok: true, activity: 'updated the crew version', id: mine.id }; }
  const made = await gh.rest('POST', `issues/${snap.board}/comments`, { body });
  return { ok: true, activity: 'noted the crew version', id: String(made.id) };
}

/** Two chats' handoffs on one task within the hour become one: commits and changed files add up, Next and Watch out
 * come from the newer chat unless it wrote none, and Uncommitted is always the newer (it is what is left now). */
export function mergeHandoff(older: string, newer: string): string {
  const LABELS = ['Done', 'Next', 'Watch out', 'Changed', 'Uncommitted'];
  const parse = (t: string) => Object.fromEntries(LABELS.map((l) => [l, new RegExp(`^${l}:\\s*(.*)$`, 'mi').exec(t)?.[1].trim() || '']));
  const a = parse(older), b = parse(newer);
  const empty = (v: string) => !v || /^(no commits this chat|not written down|nothing noted)/.test(v);
  const out: Record<string, string> = {
    Done: empty(a.Done) ? b.Done : empty(b.Done) ? a.Done : `${a.Done}; ${b.Done}`,
    Next: empty(b.Next) ? a.Next || b.Next : b.Next,
    'Watch out': empty(b['Watch out']) ? a['Watch out'] || b['Watch out'] : b['Watch out'],
    Changed: [...new Set([a.Changed, b.Changed].filter(Boolean).flatMap((v) => v.split(', ')))].join(', '),
    Uncommitted: b.Uncommitted,
  };
  const head = newer.split('\n')[0];
  return [head, ...LABELS.filter((l) => out[l]).map((l) => `${l}: ${out[l].slice(0, 600)}`)].join('\n');
}

const BOARD = `query Board($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { board: issues(first: 1, labels: ["${BOARD_LABEL}"], states: OPEN) { nodes { number } } } }`;
/** The crew board's number, making and pinning it first if the team has none yet. GitHub is asked again right before
 * making one: a teammate's first note may have made it since the board was read, and notes on a second one never show. */
async function ensureBoard(gh: GitHub, repo: Repo, board: number | null): Promise<number> {
  const open = board ?? (await gh.graphql(BOARD, { owner: repo.owner, name: repo.name }))?.repository?.board?.nodes?.[0]?.number;
  if (open) return open;
  const made = await gh.rest('POST', 'issues', { title: 'crew board', labels: [BOARD_LABEL], body: `${marker('board')}\nThe team's notes from the crew dashboard live here as comments. Leave this issue open.` });
  try { await gh.graphql(PIN, { id: made.node_id }); } catch { /* pinning is a nicety; the board works unpinned */ }
  return made.number;
}

/** The fields of one issue that a change touched, and nothing else. Assignees are an exact list, never added to. */
export function issuePatch(before: Task, after: Task, issue: { body: string; labels: string[] }): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const same = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((x) => b.includes(x));
  const peopleChanged = after.assignee !== before.assignee || !same(after.helpers, before.helpers) || !same(after.equal, before.equal);
  if (after.assignee !== before.assignee || !same(after.helpers, before.helpers)) patch.assignees = after.assignee ? [after.assignee, ...(after.helpers || [])] : [];
  if (after.state !== before.state) {
    const keep = issue.labels.filter((l) => !ALL_STATE_LABELS.includes(l));
    const add = STATE_LABEL[after.state];
    patch.labels = add ? [...keep, add] : keep;
    if (after.state === 'done') patch.state = 'closed';
    if (before.state === 'done') patch.state = 'open';
  }
  if ((after.level ?? null) !== (before.level ?? null)) {
    const keep = ((patch.labels as string[] | undefined) || issue.labels).filter((l) => !l.startsWith('priority:'));
    patch.labels = after.level ? [...keep, `priority:${after.level}`] : keep;
  }
  let body = issue.body;
  if (after.due !== before.due) body = writeDue(body, after.due);
  if (peopleChanged) body = writeWith(body, after.assignee, after.helpers || [], after.equal || []);
  if (body !== issue.body) patch.body = body;
  if (after.phase !== before.phase) patch.milestone = after.phase || null;
  return patch;
}
