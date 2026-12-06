// The only way crew talks to GitHub. Writes are limited to a short list of routes on one repo: issues, comments,
// milestones, pinning the crew board, and your own 👀 reaction on a note. Never code, branches, merges or settings.
// The only delete is taking back your own 👀 (write.ts only ever sends the id of the signed-in person's reaction).

export interface Repo { owner: string; name: string }
export interface GitHub {
  graphql<T = any>(query: string, variables?: Record<string, unknown>): Promise<T>;
  rest<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T>;
}

const ROUTES: [string, RegExp][] = [
  ['GET', /^issues\/\d+$/],
  ['POST', /^issues$/],
  ['PATCH', /^issues\/\d+$/],
  ['POST', /^issues\/\d+\/comments$/],
  ['POST', /^milestones$/],
  ['PATCH', /^milestones\/\d+$/],
  ['PATCH', /^issues\/comments\/\d+$/],
  ['POST', /^issues\/comments\/\d+\/reactions$/],
  ['DELETE', /^issues\/comments\/\d+\/reactions\/\d+$/],
];
/** Is this REST call allowed? Paths are relative to the repo ("issues/12"). */
export const allowed = (method: string, path: string) => ROUTES.some(([m, re]) => m === method && re.test(path));
/** GraphQL: reads, plus the one mutation that pins the crew board. */
export const allowedQuery = (q: string) => /^\s*query\b/.test(q) || /^\s*mutation PinBoard\(\$id: ID!\) \{ pinIssue\(input: \{issueId: \$id\}\) \{ issue \{ number \} \} \}\s*$/.test(q);

export class GitHubError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

function friendly(status: number, text: string): string {
  if (status === 401) return 'GitHub sign-in has expired. Ask Claude to sign you in to GitHub again.';
  if (status === 403 && /rate limit/i.test(text)) return 'GitHub says too many requests for now. Try again in a few minutes.';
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
    const text = await res.text();
    if (!res.ok) throw new GitHubError(friendly(res.status, text), res.status);
    return text ? JSON.parse(text) : null;
  };
  return {
    async graphql(query, variables = {}) {
      if (!allowedQuery(query)) throw new GitHubError('crew blocked a GitHub call it does not allow.');
      const out = await call('POST', `${api}/graphql`, { query, variables });
      if (out?.errors?.length && !out.data) throw new GitHubError(`GitHub: ${String(out.errors[0].message).slice(0, 160)}`);
      return out.data;
    },
    async rest(method, path, body) {
      if (!allowed(method, path)) throw new GitHubError('crew blocked a GitHub call it does not allow.');
      return call(method, `${api}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/${path}`, body);
    },
  };
}
