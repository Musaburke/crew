// The only way crew talks to GitHub. Writes are limited to a short list of routes on one repo: issues, comments,
// milestones, pinning the crew board, your own 👀 reaction on a note, the written plan (docs/plan.md, by a lead) and
// the team settings in crew.json (by a lead; write.ts changes only those keys). Never code, merges or repo settings.
// The only branches it makes are crew-plan-* and crew-settings-*, when main is locked. On crew's own repo only, a lead
// can also put a new crew live: a crew-release-* branch that sets the version, and a release (a vX.Y.Z tag).
// The only deletes are taking back your own 👀 (write.ts only ever sends the id of the signed-in person's reaction)
// and a lead removing a phase (its milestone; the issues stay).

export interface Repo { owner: string; name: string }
export interface GitHub {
  graphql<T = any>(query: string, variables?: Record<string, unknown>): Promise<T>;
  rest<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T>;
  /** Has anything on the board changed since `etag`? Free when nothing has: see changed() below. */
  changed?(etag: string | null): Promise<{ changed: boolean; etag: string | null }>;
}

const ROUTES: [string, RegExp][] = [
  ['GET', /^issues\/\d+$/],
  ['POST', /^issues$/],
  ['PATCH', /^issues\/\d+$/],
  ['POST', /^issues\/\d+\/comments$/],
  ['POST', /^milestones$/],
  ['PATCH', /^milestones\/\d+$/],
  ['DELETE', /^milestones\/\d+$/],
  ['PATCH', /^issues\/comments\/\d+$/],
  ['POST', /^issues\/comments\/\d+\/reactions$/],
  ['DELETE', /^issues\/comments\/\d+\/reactions\/\d+$/],
  // The written plan, and nothing else in the repo: read it, save it, or (when main is locked) propose it in a PR.
  ['GET', /^contents\/docs\/plan\.md(\?ref=[\w./-]+)?$/],
  ['GET', /^commits\?path=docs\/plan\.md&per_page=\d{1,3}$/],
  ['PUT', /^contents\/docs\/plan\.md$/],
  // The team settings: crew.json, read and saved the same way as the plan.
  ['GET', /^contents\/crew\.json(\?ref=[\w./-]+)?$/],
  ['PUT', /^contents\/crew\.json$/],
  // Go live, crew's own repo only (checked in github() below): the version files, on the release branch only.
  ['GET', /^contents\/(plugin\/\.claude-plugin\/plugin|package)\.json\?ref=crew-release-v\d+-\d+-\d+$/],
  ['PUT', /^contents\/(plugin\/\.claude-plugin\/plugin|package)\.json$/],
  ['POST', /^releases$/],
  // Merging the version PR Go live opened (write.ts checks it is one first): read it, its files and its checks, then squash it.
  ['GET', /^pulls\/\d{1,9}$/],
  ['GET', /^pulls\/\d{1,9}\/files\?per_page=100$/],
  ['GET', /^pulls\?state=open&per_page=100$/],
  ['GET', /^commits\/[0-9a-f]{40}\/(check-runs\?per_page=100|status)$/],
  ['PUT', /^pulls\/\d{1,9}\/merge$/],
  ['GET', /^git\/ref\/heads\/[\w./-]+$/],
  ['POST', /^git\/refs$/],
  ['POST', /^pulls$/],
  // Removing crew from a repo (remove.ts): crew's own files, on a crew-remove-* branch only, then its labels.
  ['GET', /^contents\/(\.github\/(workflows\/crew-check\.yml|pull_request_template\.md|ISSUE_TEMPLATE\/task\.md)|AGENTS\.md|CLAUDE\.md|\.claude\/settings\.json|docs\/(contract|decisions|notes|plan)\.md|crew\.json)\?ref=crew-remove-[a-z0-9-]+$/],
  ['PUT', /^contents\/(AGENTS\.md|CLAUDE\.md|\.claude\/settings\.json)$/],
  ['DELETE', /^contents\/(\.github\/(workflows\/crew-check\.yml|pull_request_template\.md|ISSUE_TEMPLATE\/task\.md)|AGENTS\.md|CLAUDE\.md|\.claude\/settings\.json|docs\/(contract|decisions|notes|plan)\.md|crew\.json)$/],
  ['GET', /^labels\?per_page=100$/],
  ['DELETE', /^labels\/(doing|paused|area%3Ashared|crew%3A(unreviewed|review|board)|priority%3A(urgent|high|low))$/],
];
/** A new branch or pull request is only ever crew's own crew-plan-*, crew-settings-* or crew-release-* or crew-remove-* branch. */
const PLAN_BRANCH = /^crew-(plan|settings|release|remove)-[a-z0-9-]{1,60}$/;
const RELEASE_BRANCH = /^crew-release-v\d+-\d+-\d+$/;
const REMOVE_BRANCH = /^crew-remove-[a-z0-9-]{1,60}$/;
const VERSION_FILE = /^contents\/(plugin\/\.claude-plugin\/plugin|package)\.json$/;
const MERGE_KEYS = ['sha', 'merge_method', 'commit_title'];
const RELEASE_KEYS = ['tag_name', 'target_commitish', 'name', 'generate_release_notes'];
const bodyOk = (method: string, path: string, body: any) =>
  // Deleting a file, or editing the shared ones, only ever happens on a removal branch: never on main.
  (method === 'DELETE' && path.startsWith('contents/')) || (method === 'PUT' && /^contents\/(AGENTS\.md|CLAUDE\.md|\.claude\/settings\.json)$/.test(path)) ? typeof body?.branch === 'string' && REMOVE_BRANCH.test(body.branch)
  : method === 'POST' && path === 'git/refs' ? typeof body?.ref === 'string' && PLAN_BRANCH.test(body.ref.replace(/^refs\/heads\//, '')) && body.ref.startsWith('refs/heads/')
    : method === 'POST' && path === 'pulls' ? typeof body?.head === 'string' && PLAN_BRANCH.test(body.head)
      // The plan and crew.json: on main, or on their own crew-plan-* / crew-settings-* branch; never on another crew
      // branch (a release branch, someone's plan), and only a plain branch name.
      : method === 'PUT' && (path === 'contents/docs/plan.md' || path === 'contents/crew.json') ? typeof body?.branch === 'string' && /^[\w.-]+(\/[\w.-]+)*$/.test(body.branch) && body.branch.length <= 100 && !/\.\.|(^|\/)\.|\.lock$|\/$/.test(body.branch)
        && (path === 'contents/docs/plan.md' ? /^crew-plan-/.test(body.branch) || !/^crew-/.test(body.branch) : /^crew-settings-/.test(body.branch) || !/^crew-/.test(body.branch))
      // The version files change only on a crew-release-* branch, never straight on main.
      : method === 'PUT' && VERSION_FILE.test(path) ? typeof body?.branch === 'string' && RELEASE_BRANCH.test(body.branch)
        // Only a squash of one exact commit, titled "Release vX.Y.Z (#N)": no other way of merging.
        : method === 'PUT' && /^pulls\/\d+\/merge$/.test(path) ? Boolean(body) && Object.keys(body).every((k) => MERGE_KEYS.includes(k)) && /^[0-9a-f]{40}$/.test(body.sha) && body.merge_method === 'squash' && /^Release v\d+\.\d+\.\d+ \(#\d+\)$/.test(String(body.commit_title))
        // A release is a plain vX.Y.Z on an exact commit: no drafts, no pre-releases, nothing else.
        : method === 'POST' && path === 'releases' ? Boolean(body) && Object.keys(body).every((k) => RELEASE_KEYS.includes(k)) && /^v\d+\.\d+\.\d+$/.test(body.tag_name) && body.name === body.tag_name && /^[0-9a-f]{40}$/.test(body.target_commitish) && body.generate_release_notes === true
          : true;
/** Is this REST call allowed? Paths are relative to the repo ("issues/12"). */
export const allowed = (method: string, path: string, body?: unknown) => ROUTES.some(([m, re]) => m === method && re.test(path)) && bodyOk(method, path, body);
/** Going live touches crew's own releases: never any other repo, whatever a page or a bug asks for. */
export const releaseRoute = (path: string, body?: any) => path === 'releases' || /^pulls(\/\d+(\/files)?(\?|$)|\?)/.test(path) || /^pulls\/\d+\/merge$/.test(path) || /^commits\/[0-9a-f]{40}\//.test(path) || VERSION_FILE.test(path.replace(/\?.*$/, ''))
  || (path === 'git/refs' && /^refs\/heads\/crew-release-/.test(String(body?.ref))) || (path === 'pulls' && /^crew-release-/.test(String(body?.head)));
export const CREW_REPO = { owner: 'Musaburke', name: 'crew' };
const crewRepo = (r: Repo) => r.owner.toLowerCase() === CREW_REPO.owner.toLowerCase() && r.name.toLowerCase() === CREW_REPO.name.toLowerCase();
/** GraphQL: reads, plus the one mutation that pins the crew board. */
export const allowedQuery = (q: string) => /^\s*query\b/.test(q) || /^\s*mutation PinBoard\(\$id: ID!\) \{ pinIssue\(input: \{issueId: \$id\}\) \{ issue \{ number \} \} \}\s*$/.test(q);

/** An ETag sent back by the page: only the shape GitHub gives, so nothing else reaches a request header. */
export const cleanTag = (v: unknown): string | null => (typeof v === 'string' && /^(W\/)?"[\w-]{1,128}"$/.test(v) ? v : null);

export class GitHubError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) { super(message); this.status = status; }
}

/** Refusals that have nothing to do with the person's own access: saying "no write access" would send them the wrong way. */
function refused(text: string): string | null {
  if (/SAML/i.test(text)) return 'This organisation uses single sign-on (SAML SSO). Sign in to it on GitHub, then sign in to crew again.';
  if (/archived/i.test(text)) return 'This repo is archived on GitHub, so nothing in it can change.';
  return null;
}
function friendly(status: number, text: string): string {
  if (status === 401) return 'GitHub sign-in has expired. Ask Claude to sign you in to GitHub again.';
  if (status === 403 && /rate limit/i.test(text)) return 'GitHub says too many requests for now. Try again in a few minutes.';
  if (status === 410) return 'Issues are turned off in this repo, and crew keeps its tasks there. A repo admin can turn them on in the repo’s settings on GitHub.';
  if (status === 403 && refused(text)) return refused(text)!;
  if (status === 403 || status === 404) return 'GitHub refused this: your account may not have write access to this repo.';
  if (status === 422 && /"field":\s*"assignees?"/.test(text)) return 'GitHub can only assign people who have access to this repo. Check their GitHub login in crew.json, or invite them to the repo.';
  if (status === 422) return `GitHub could not save that: ${(/"message":\s*"([^"]+)"/.exec(text)?.[1] || 'it did not accept the change').slice(0, 160)}.`;
  return `GitHub did not answer (${status || 'offline'}). Try again in a moment.`;
}

export function github(token: string, repo: Repo, f: typeof fetch = fetch, api = 'https://api.github.com'): GitHub {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'crew-dashboard', 'content-type': 'application/json' };
  const call = async (method: string, url: string, body: unknown) => {
    let res: Response;
    try { res = await f(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); } catch { throw new GitHubError(friendly(0, '')); }
    // The answer can still drop half way (a cancelled request, a dropped connection): that is "try again", not a crash.
    let text: string;
    try { text = await res.text(); } catch { throw new GitHubError(friendly(0, '')); }
    if (!res.ok) throw new GitHubError(friendly(res.status, text), res.status);
    try { return text ? JSON.parse(text) : null; } catch { throw new GitHubError(`GitHub sent an answer crew couldn’t read (${res.status}). Try again in a moment.`, res.status); }
  };
  return {
    async graphql(query, variables = {}) {
      if (!allowedQuery(query)) throw new GitHubError('crew blocked a GitHub call it does not allow.');
      const out = await call('POST', `${api}/graphql`, { query, variables });
      // A repo this person can't see comes back as an empty repository beside an error, not as an HTTP 404.
      const hidden = out?.data?.repository === null && out.errors?.find((e: any) => e?.path?.length === 1 && e.path[0] === 'repository');
      if (hidden) throw new GitHubError(...(hidden.type === 'NOT_FOUND' ? ['You can’t see that repo: it was renamed, deleted or is private, or crew isn’t installed on it.', 404] : [refused(String(hidden.message)) || `GitHub: ${String(hidden.message).slice(0, 160)}`, 403]) as [string, number]);
      if (out?.errors?.length && !out.data) throw new GitHubError(`GitHub: ${String(out.errors[0].message).slice(0, 160)}`);
      return out.data;
    },
    async rest(method, path, body) {
      if (!allowed(method, path, body) || (releaseRoute(path, body) && !crewRepo(repo))) throw new GitHubError('crew blocked a GitHub call it does not allow.');
      return call(method, `${api}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/${path}`, body);
    },
    // The cheap "anything changed?" question. The most recently updated issue or PR: any new or edited issue, PR,
    // comment (crew's notes included), label, assignee or push to a PR moves it. Asked with the last answer's ETag,
    // GitHub replies 304 when nothing changed, and a 304 doesn't count against the rate limit.
    async changed(etag) {
      const url = `${api}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues?state=all&sort=updated&direction=desc&per_page=1`;
      let res: Response;
      try { res = await f(url, { method: 'GET', headers: { ...headers, ...(etag ? { 'if-none-match': etag } : {}) } }); } catch { throw new GitHubError(friendly(0, '')); }
      if (res.status === 304) return { changed: false, etag };
      const text = await res.text().catch(() => '');
      if (!res.ok) throw new GitHubError(friendly(res.status, text), res.status);
      return { changed: true, etag: res.headers.get('etag') };
    },
  };
}
