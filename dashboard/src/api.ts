// The page's only link to its server. Two hosts, one contract:
// - crew's local server: the address carries a one-time key (?k=...), kept for this tab only.
// - the hosted page (Cloudflare Worker): signed in with GitHub through an encrypted cookie; the repo comes from ?repo=.
import type { ActionInput } from '../../core/actions';
import type { RemovePlan, RemoveResult } from '../../core/remove';
import type { Snapshot } from '../../core/types';
import { busy } from './update';

/** The key comes once in the address crew opens (?k=...), is kept for this tab only, and leaves the address. */
function key(): string {
  const q = new URLSearchParams(location.search);
  const k = q.get('k');
  if (k) {
    sessionStorage.setItem('crew:key', k);
    q.delete('k');
    history.replaceState(history.state, '', `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`);
  }
  return k || sessionStorage.getItem('crew:key') || '';
}
const KEY = key();
/** No key means the hosted page: GitHub sign-in through a cookie. */
export const HOSTED = !KEY;
const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

/** Which repo the hosted page shows: ?repo= in the address, else this tab's last one, else this device's last one. */
export function currentRepo(): string {
  const q = new URLSearchParams(location.search).get('repo') || '';
  if (REPO_RE.test(q)) { sessionStorage.setItem('crew:repo', q); localStorage.setItem('crew:repo', q); return q; }
  const last = sessionStorage.getItem('crew:repo') || localStorage.getItem('crew:repo') || '';
  return REPO_RE.test(last) ? last : '';
}
export const signInHref = (repo = currentRepo()) => `/auth/login${repo ? `?repo=${encodeURIComponent(repo)}` : ''}`;

/** The session ended: the page is on its way to GitHub's sign-in, so anything unsaved must be stored, not shown. */
export class SignedOut extends Error {}
/** A change was sent but no answer came back: it may be on GitHub already, so nobody is told it wasn't saved. */
export class Unsure extends Error {}
const UNSURE = 'No answer came back, so this may have saved. Check your connection, then look for it here before you send it again.';

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const repo = HOSTED && !/[?&]repo=/.test(path) ? currentRepo() : '';
  const url = repo ? `${path}${path.includes('?') ? '&' : '?'}repo=${encodeURIComponent(repo)}` : path;
  let res: Response;
  const change = path === '/api/action';
  try {
    // x-crew: a header no other site can send without asking first, so a page elsewhere can't use your session.
    res = await fetch(url, { ...init, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-crew': '1', ...(KEY ? { 'x-crew-key': KEY } : {}), ...(init.headers || {}) } });
  } catch {
    if (change) throw new Unsure(HOSTED ? UNSURE : `${UNSURE} If crew’s server has stopped, ask Claude to open the dashboard again.`);
    throw new Error(HOSTED ? 'Can’t reach crew right now. Check your connection and try again.' : 'The dashboard’s server has stopped. Ask Claude to open the dashboard again.');
  }
  const body = await res.json().catch(() => null);
  if (HOSTED && res.status === 401) {
    // Leaving for sign-in would throw away what is being typed. A check in the background waits; a picture says so.
    if (path === '/api/image') throw new Error('You’ve been signed out. Send your message without the image: crew keeps it and signs you in again.');
    if (/^\/api\/(changed|snapshot)/.test(path) && shownAt && busy()) throw new SignedOut('You’ve been signed out.');
    location.href = signInHref();
    throw new SignedOut('You were signed out before this was saved.');
  }
  if (change && !body) throw new Unsure(UNSURE);
  if (!res.ok && !body?.snapshot) throw new Error(body?.error || 'Something went wrong. Try again in a moment.');
  // "Today" is this person's own day: the server's clock is on UTC, so a task due today showed as overdue in the evening
  // in America, and as not due yet in the morning in Asia.
  for (const s of [body, body?.snapshot]) if (s?.today && s.repo) s.today = localToday();
  return body as T;
}
const localToday = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Staying up to date cheaply. Reading the whole board is one big GitHub request; asking "anything changed?" with the
// last answer's ETag is free when nothing has. So the page asks often and reads the board only on a yes, plus a full
// read every few minutes for what the question can't see (test results, phases, branches).
//
// The ETag only ever stands for a board the page has actually shown: a read's tag is kept when its snapshot is
// applied (applied()), never when it was thrown away, and only from a fresh read (a kept read on the server could be
// older than the tag). A failed check never turns into "read everything every 15 s".
let tag: string | null = null; // the board on screen
let shownAt = 0; // when that board was read
let startedAt = 0; // when the latest read started
let next: { tag: string | null; at: number } | null = null; // a finished read waiting to be applied
let liveUp = false;
const FULL_EVERY = 5 * 60 * 1000;
type Changed = { changed: boolean; etag: string | null };
const askChanged = (etag: string | null) => call<Changed>(`/api/changed${etag ? `?etag=${encodeURIComponent(etag)}` : ''}`);

/** The whole board. Its ETag is asked for just before the read (free if it's the one on screen), so a change during
 * the read still shows up next time. Call applied() once the snapshot is on screen. */
export async function loadSnapshot(fresh = false): Promise<Snapshot> {
  const at = Date.now();
  startedAt = at;
  const t = fresh ? askChanged(tag).then((r) => r.etag ?? tag).catch(() => tag) : Promise.resolve(tag);
  const snap = await call<Snapshot>(`/api/snapshot${fresh ? '?fresh=1' : ''}`);
  next = { tag: await t, at };
  return snap;
}
/** The snapshot loadSnapshot just gave is now on screen: its ETag is the one to compare against. */
export function applied() { if (next) { tag = next.tag; shownAt = next.at; next = null; } }
/** Has a read started since `t`? (A change that arrived before that read is in it.) */
export const readSince = (t: number) => startedAt > t;

/** Should the page read the whole board again? Something changed on GitHub, or the board on screen is a few minutes old. */
export async function boardChanged(): Promise<boolean> {
  if (!shownAt || Date.now() - shownAt > FULL_EVERY) return true;
  if (liveUp) return false; // the live connection says when something changes: no need to ask
  try {
    const r = await askChanged(tag);
    if (!tag) { tag = r.etag; return false; } // no tag yet (a check failed): take one now, compare from the next tick
    return r.changed;
  } catch { return false; } // can't ask right now: the 5-minute read still comes
}
export type Saved = { ok: boolean; error?: string; activity?: string; warning?: string; snapshot?: Snapshot; updatedAt?: string; id?: string; number?: number };
export const sendAction = (action: ActionInput, confirmed: boolean, base?: string) =>
  call<Saved>('/api/action', { method: 'POST', body: JSON.stringify({ action, confirmed, base }) });

/** Earlier versions of docs/plan.md, newest first, and one version's text. Read on demand, never polled. */
export type PlanVersion = { sha: string; by: string; at: string; message: string };
export const loadPlanHistory = () => call<{ versions: PlanVersion[] }>('/api/plan/history').then((r) => r.versions || []);
export const loadPlanVersion = (sha: string) => call<{ text: string }>(`/api/plan/version?sha=${encodeURIComponent(sha)}`).then((r) => r.text || '');

/** Hosted only: the repos this person can open (the crew App is installed on them), and where to install it. */
export type Repos = { login: string; repos: { owner: string; name: string; private: boolean }[]; install: string };
export const loadRepos = () => call<Repos>('/api/repos');
// The repo screen names the repo it acts on: it isn't the one the page is showing.
const forRepo = (repo: string) => `/api/remove?repo=${encodeURIComponent(repo)}`;
export const loadRemovePlan = (repo: string) => call<RemovePlan>(forRepo(repo));
export const sendRemove = (repo: string, body: { mode: string; confirm: string; extras: boolean }) => call<RemoveResult>(forRepo(repo), { method: 'POST', body: JSON.stringify(body) });
const OUT = 'crew:signed-out';
// Signed out in another tab: leave this one too. Otherwise its next question to the server would send it to GitHub,
// which signs the person straight back in.
if (HOSTED) addEventListener('storage', (e) => { if (e.key === OUT && e.newValue) location.href = '/'; });
/** False when crew couldn't be reached: the sign-in cookie is still there, so the page must not look signed out. */
export async function signOut(): Promise<boolean> {
  const r = await fetch('/auth/logout', { method: 'POST', headers: { 'x-crew': '1' }, credentials: 'same-origin' }).catch(() => null);
  if (!r?.ok) return false;
  sessionStorage.removeItem('crew:repo');
  localStorage.removeItem('crew:repo');
  localStorage.setItem(OUT, String(Date.now()));
  location.href = '/';
  return true;
}

/** Calls `tick` every 15 s while the page is in view, and when it comes back into view. Returns a stop function.
 * The one place the page asks for new data, so a push from GitHub can replace polling without touching the screens.
 * Each tick is the free "anything changed?" question (boardChanged), so asking often costs nothing. */
export function subscribe(tick: () => void, every = 15000): () => void {
  const t = setInterval(() => { if (!document.hidden) tick(); }, every);
  const onShow = () => { if (!document.hidden) tick(); };
  document.addEventListener('visibilitychange', onShow);
  addEventListener('focus', onShow);
  return () => { clearInterval(t); document.removeEventListener('visibilitychange', onShow); removeEventListener('focus', onShow); };
}


/** Hosted only: the live connection. GitHub tells crew when anything in the repo changes and crew passes on a bare
 * "changed" (never any data), so teammates' changes show in a second or two with no polling. Reconnects by itself;
 * while it is down, the 15 s "anything changed?" check carries on as before. Returns a stop function. */
export function goLive(on: { changed: () => void; opened: () => void }): () => void {
  if (!HOSTED || typeof WebSocket === 'undefined') return () => {};
  let ws: WebSocket | null = null;
  let stop = false, wait = 1000, timer = 0, pinger = 0;
  const open = () => {
    const repo = currentRepo();
    if (stop || !repo) return;
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live?repo=${encodeURIComponent(repo)}`);
    ws.onopen = () => {
      // Catch up on anything missed while the connection was down, asked before liveUp is set (it would skip the ask).
      on.opened();
      liveUp = true; wait = 1000;
      // Keep-alive: answered by the server without waking anything, so it costs nothing.
      pinger = window.setInterval(() => { if (ws?.readyState === WebSocket.OPEN) ws.send('ping'); }, 30000);
    };
    ws.onmessage = (e) => { if (e.data === 'changed') on.changed(); };
    ws.onclose = () => {
      liveUp = false; clearInterval(pinger);
      if (!stop) { timer = window.setTimeout(open, wait); wait = Math.min(wait * 2, 60000); }
    };
  };
  open();
  return () => { stop = true; liveUp = false; clearTimeout(timer); clearInterval(pinger); ws?.close(); };
}

/** Images in messages (hosted only). A note holds only `[image:<id>]`; the picture stays with crew, per repo. */
export const imageSrc = (id: string) => `/api/image?repo=${encodeURIComponent(currentRepo())}&id=${id}`;
/** A photo carries hidden details, GPS place among them. Drawing it again keeps only the pixels (turned the right way
 * up). A GIF goes as it is: redrawing would stop it moving, and it has no camera details. */
export const redrawn = (file: Blob) => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
async function clean(file: Blob): Promise<Blob> {
  if (!redrawn(file)) return file; // the worker refuses other types
  const bad = () => new Error('Could not read that image.');
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw bad(); });
  const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height)); // phones refuse very large canvases
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, file.type, 0.9));
  if (!out) throw bad(); // never fall back to the original: it still has the GPS place
  return out;
}
export const uploadImage = async (file: Blob) => {
  const body = await clean(file);
  const r = await call<{ id: string }>('/api/image', { method: 'POST', body, headers: { 'content-type': body.type || 'application/octet-stream' } });
  return r.id;
};
