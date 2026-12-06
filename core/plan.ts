// Earlier versions of the written plan (docs/plan.md). Git already keeps every version, so nothing new is stored:
// the list is the file's commits on main, and one version is the file as it was at that commit.
import { GitHubError, type GitHub } from './gh';

export interface PlanVersion { sha: string; by: string; at: string; message: string }

/** The last 30 saves of docs/plan.md on main, newest first. */
export async function planHistory(gh: GitHub): Promise<PlanVersion[]> {
  const list: any[] = await gh.rest('GET', 'commits?path=docs/plan.md&per_page=30');
  return (list || []).map((c) => ({
    sha: String(c.sha),
    by: c.author?.login || c.commit?.author?.name || 'someone',
    at: c.commit?.author?.date || c.commit?.committer?.date || '',
    message: String(c.commit?.message || '').split('\n')[0].slice(0, 120),
  }));
}

const fromB64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

/** docs/plan.md as it was at one commit; '' if the file did not exist there. */
export async function planAt(gh: GitHub, sha: string): Promise<string> {
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) throw new GitHubError('That isn’t a version of the plan.', 400);
  try {
    const r = await gh.rest('GET', `contents/docs/plan.md?ref=${sha}`);
    return r?.content ? fromB64(r.content) : '';
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return '';
    throw e;
  }
}
