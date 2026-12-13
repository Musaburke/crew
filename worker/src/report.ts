// Anonymous bug reports from `crew report --anonymous`: the Worker files the issue on crew's own repo as the crew App,
// so the person needs no GitHub sign-in and their login never shows. The repo is fixed here, never taken from the
// request. Every field has a strict shape and a size cap; the issue text is built here, not sent by the client.
export const REPORT_REPO = 'Musaburke/crew';
export const REPORT_MAX_BYTES = 8 * 1024;

/** An error whose message is crew's own wording, safe to show the caller. Anything else stays on the server. */
export class ReportError extends Error {}

export interface Report { what: string; version: string; os: string; node: string; error?: string }

const clean = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
/** Exactly a report, or null. Unknown fields refuse the whole thing. */
export function parseReport(x: unknown): Report | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (Object.keys(o).some((k) => !['what', 'version', 'os', 'node', 'error'].includes(k))) return null;
  if (typeof o.what !== 'string' || typeof o.version !== 'string' || typeof o.os !== 'string' || typeof o.node !== 'string') return null;
  const what = clean(o.what);
  if (what.length < 10 || what.length > 2000) return null;
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(o.version)) return null;
  if (!/^[A-Za-z0-9 ._()-]{1,40}$/.test(o.os)) return null;
  if (!/^v?\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(o.node)) return null;
  let error: string | undefined;
  if (o.error !== undefined) {
    if (typeof o.error !== 'string') return null;
    error = clean(o.error);
    if (error.length > 1500) return null;
  }
  return { what, version: o.version, os: o.os, node: o.node, ...(error ? { error } : {}) };
}

/** Text safe to post: it can't @mention anyone, hide anything in an HTML comment, or break out of its code block. */
// Also no #123 / owner/repo#123 backlinks and no links: a zero-width space stops GitHub linking them.
const quiet = (s: string) => s.replace(/@(?=[A-Za-z0-9-])/g, '@​').replace(/<!--/g, '&lt;!--')
  .replace(/#(?=\d)/g, '#\u200b').replace(/\b(https?:\/\/|www\.)/gi, (m) => m[0] + '\u200b' + m.slice(1));
export function issueFor(r: Report): { title: string; body: string; labels: string[] } {
  const first = r.what.split('\n')[0].replace(/\s+/g, ' ').slice(0, 70);
  const body = [
    quiet(r.what),
    '',
    `**crew** ${r.version} · **OS** ${r.os} · **Node** ${r.node}`,
    ...(r.error ? ['', '**Last error**', '```text', quiet(r.error).replace(/```/g, '`​``'), '```'] : []),
    '',
    '_Sent anonymously with `crew report`. Personal details (paths, repo names, logins) were taken out before sending._',
  ].join('\n');
  return { title: `Bug report: ${quiet(first)}`, body, labels: ['bug', 'anonymous report'] };
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/** File it as the App: an installation token for crew's repo only, allowed to write issues and nothing else. */
export async function fileReport(r: Report, jwt: string, ua: string, f: Fetch = fetch): Promise<string> {
  const head = (auth: string) => ({ authorization: auth, accept: 'application/vnd.github+json', 'user-agent': ua, 'content-type': 'application/json' });
  const inst = await f(`https://api.github.com/repos/${REPORT_REPO}/installation`, { headers: head(`Bearer ${jwt}`) });
  if (!inst.ok) throw new ReportError('crew’s own repo can’t take reports right now.');
  const { id } = (await inst.json()) as { id: number };
  const tok = await f(`https://api.github.com/app/installations/${id}/access_tokens`, { method: 'POST', headers: head(`Bearer ${jwt}`), body: JSON.stringify({ repositories: [REPORT_REPO.split('/')[1]], permissions: { issues: 'write' } }) });
  if (!tok.ok) throw new ReportError('crew’s own repo can’t take reports right now.');
  const { token } = (await tok.json()) as { token: string };
  const made = await f(`https://api.github.com/repos/${REPORT_REPO}/issues`, { method: 'POST', headers: head(`token ${token}`), body: JSON.stringify(issueFor(r)) });
  if (!made.ok) throw new ReportError('GitHub didn’t take the report. Try again later, or report it on GitHub.');
  return String(((await made.json()) as { html_url?: string }).html_url || '');
}
