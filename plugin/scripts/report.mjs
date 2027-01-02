// crew report: a bug report about crew itself, written so it never carries anything personal. The text is scrubbed
// (paths, repo names, logins, emails, anything secret-looking), shown in full, and only sent on a second, explicit run.
// As you: an issue on crew's repo under your GitHub name. --anonymous: the hosted dashboard files it as the crew App.
import os from 'node:os';

export const REPORT_REPO = 'Musaburke/crew';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Take out what could say who or where someone is. `known`: words to hide, such as the repo and teammates' logins. */
export function scrub(text, { home = os.homedir(), known = [] } = {}) {
  let t = String(text || '');
  if (home && home.length > 1) t = t.split(home).join('~');
  t = t
    .replace(/(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,}/g, '<secret>')
    .replace(/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, '<secret>')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, '<secret>')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '<secret>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
    // A folder name can hold spaces and quotes (C:\Users\Zoë O'Brien\OneDrive - Acme\...), so a path runs on to its
    // last slash on the line. Better to hide a few words too many than to leave half a name.
    .replace(/(?:file:\/\/\/?)?(?:(?<![A-Za-z])[A-Za-z]:[\\/](?!\/)|\\\\(?=\w)|(?<![\w.])\/[a-z](?=\/(?:Users|home)\/)|\/(?:Users|home)\/|(?<![\w.])\/(?:Volumes|mnt|media|private|var|opt|srv|tmp)\/|~[\\/])(?:[^\n"`:<>|]*[\\/])?[^\s'"`):<>|]*/g, '<path>')
    .replace(/(github\.com[/:])(?!Musaburke\/crew(?![\w-]))[\w.-]+\/[\w.-]+/gi, '$1<hidden>')
    .replace(/(<email>:)[\w.-]+\/[\w.-]+/g, '$1<hidden>');
  const words = [...new Set(known.filter((w) => typeof w === 'string' && w.length >= 3))].sort((a, b) => b.length - a.length);
  for (const w of words) t = t.replace(new RegExp(`(?<![A-Za-z0-9_-])${esc(w)}(?![A-Za-z0-9_-])`, 'gi'), '<hidden>');
  return t.trim();
}

/** The same issue text the hosted dashboard builds for an anonymous report. */
export function reportIssue({ what, version, os: osName, node, error }, anonymous = false) {
  const quiet = (s) => s.replace(/@(?=[A-Za-z0-9-])/g, '@​').replace(/<!--/g, '&lt;!--');
  const first = what.split('\n')[0].replace(/\s+/g, ' ').slice(0, 70);
  const body = [
    quiet(what), '',
    `**crew** ${version} · **OS** ${osName} · **Node** ${node}`,
    ...(error ? ['', '**Last error**', '```text', quiet(error).replace(/```/g, '`​``'), '```'] : []),
    '', `_Sent ${anonymous ? 'anonymously ' : ''}with \`crew report\`. Personal details (paths, repo names, logins) were taken out before sending._`,
  ].join('\n');
  return { title: `Bug report: ${quiet(first)}`, body };
}

export const systemFacts = () => ({ os: `${process.platform} ${os.release()}`.replace(/[^A-Za-z0-9 ._()-]/g, '').slice(0, 40), node: process.version });

/** Send it without a name, through the hosted dashboard. */
export async function sendAnonymous(base, report, f = fetch) {
  const res = await f(`${base.replace(/\/$/, '')}/api/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report), signal: AbortSignal.timeout(20000) });
  let out = {};
  try { out = await res.json(); } catch { /* says nothing useful */ }
  if (!res.ok || !out.url) throw new Error(out.error || `The hosted dashboard answered ${res.status}.`);
  return out.url;
}
