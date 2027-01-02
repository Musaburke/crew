// crew's hosted dashboard: a Cloudflare Worker in front of the same dashboard build and the same core rules as the
// local server. Sign-in is the "crew dashboard" GitHub App acting as each person (user tokens), so people only ever
// see repos they can already see on GitHub, and only where the App is installed.
// Nothing is stored on the server: the tokens live in an encrypted, HttpOnly cookie in the person's own browser.
import { github, readSnapshot, perform, parseAction, GitHubError, planHistory, planAt, cleanTag } from '../../core/server';
import { removeCrew, removePlan } from '../../core/remove';
import { seal, unseal, type Session } from './session';
import { appJwt } from './jwt';
import { snapCache, remember } from './cache';
import plugin from '../../plugin/.claude-plugin/plugin.json' with { type: 'json' }; // deployed from a release, so this is the live version
import { Live, Refresher } from './live';
import { MAX_SESSION, UA, endSession, refreshSession, tokenFrom } from './auth';
import { addState, readState, readStates, tokenKey } from './refresh';
import { signed, repoOf, readCapped } from './webhook';
import { IMAGE_ID_RE, IMAGE_MAX_BYTES, IMAGE_OWNER_BYTES, imageIdKey, imageKey, ownerBytes, sniff } from './images';
import { parseReport, fileReport, ReportError, REPORT_MAX_BYTES } from './report';

export { Live, Refresher };

export interface Env {
  ASSETS: Fetcher;
  AUTH_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  API_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** Anonymous bug reports: a few a minute per address. */
  REPORT_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GITHUB_APP_ID: string;
  GITHUB_APP_SLUG: string;
  GITHUB_APP_KEY: string;
  SESSION_KEY: string;
  /** Live updates (live.ts): one room per repo, and the secret GitHub signs its webhooks with. */
  LIVE?: DurableObjectNamespace<Live>;
  /** One refresh per GitHub refresh token, across every Worker instance (refresh.ts). */
  REFRESH?: DurableObjectNamespace<Refresher>;
  WEBHOOK_SECRET?: string;
  /** Images in messages (images.ts). Without it, uploading is off. */
  IMAGES?: KVNamespace;
  UPLOAD_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

// Styles allow 'unsafe-inline': React sets style={} on elements (bar widths, colours), which CSP counts as inline style.
// Scripts don't: script-src falls back to default-src 'self', so injected script can't run. Inline style alone can
// restyle the page but not read or send anything (connect-src and form-action stay locked).
const CSP = "default-src 'self'; img-src 'self' data: https://avatars.githubusercontent.com; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const SECURITY: Record<string, string> = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin',
};
const COOKIE = '__Host-crew';
const STATE = '__Host-crew-state';
// The name can't be only dots: "." and ".." would climb out of /repos/owner/name in the GitHub URL.
const REPO_RE = /^([A-Za-z0-9-]{1,39})\/(?!\.+$)([A-Za-z0-9._-]{1,100})$/;

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...SECURITY, ...extra } });
const redirect = (to: string, cookies: string[] = []) => {
  const h = new Headers({ location: to, 'cache-control': 'no-store', ...SECURITY });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 302, headers: h });
};
const cookie = (name: string, value: string, maxAge: number) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
function readCookie(req: Request, name: string): string {
  for (const part of (req.headers.get('cookie') || '').split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return '';
}
const ip = (req: Request) => req.headers.get('cf-connecting-ip') || 'unknown';
// Signed-in people are counted one by one: a class or an office shares one address. The name comes from the sealed
// cookie, so nobody can make one up to get a fresh allowance.
async function caller(req: Request, env: Env) {
  const s = await unseal(env.SESSION_KEY, readCookie(req, COOKIE));
  return s?.l ? `@${s.l.toLowerCase()}` : ip(req);
}
// Fails open on purpose: if Cloudflare's rate limiter is missing or errors, requests go through rather than everyone
// being locked out. It only slows abuse down; GitHub's own limits and the person's token still apply to every call.
async function limited(lim: Env['AUTH_LIMIT'], key: string) {
  if (!lim) return false;
  try { return !(await lim.limit({ key })).success; } catch { return false; }
}
const randomHex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const parseRepo = (v: string | null) => { const m = REPO_RE.exec(v || ''); return m ? { owner: m[1], name: m[2] } : null; };

const ghUser = async (token: string, path: string) => {
  const res = await fetch(`https://api.github.com${path}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': UA } });
  if (!res.ok) throw new GitHubError(res.status === 401 ? 'Your GitHub sign-in has expired.' : 'GitHub did not answer. Try again in a moment.', res.status);
  return res.json() as Promise<any>;
};

/** The signed-in session, refreshed when the 8-hour user token is close to expiring. `set` is the new cookie, if any. */
async function session(req: Request, env: Env): Promise<{ s: Session; set?: string } | null> {
  const s = await unseal(env.SESSION_KEY, readCookie(req, COOKIE));
  const now = Math.floor(Date.now() / 1000);
  if (!s || now - s.s > MAX_SESSION) return null;
  if (s.e - now > 300) return { s };
  if (!s.r || s.re < now) return null;
  // One refresh per refresh token, shared by every tab asking at once: the token is single use. The Refresher Durable
  // Object (one per token, refresh.ts) does the sharing. Never a promise shared between this Worker's requests:
  // Cloudflare ties I/O to the request that started it (docs/notes.md), so a second tab could hang or be signed out.
  let sealed: string | null = null;
  let viaObject = false;
  if (env.REFRESH) { try { sealed = await env.REFRESH.get(env.REFRESH.idFromName(await tokenKey(s.r))).refresh(readCookie(req, COOKIE)); viaObject = true; } catch { /* done in place below */ } }
  if (!viaObject) {
    try { sealed = await refreshSession(env, s); } catch (e) {
      // GitHub didn't answer, which says nothing about this sign-in: use the old token while it lasts, never sign out.
      if (s.e > now) return { s };
      throw e;
    }
  }
  const next = sealed ? await unseal(env.SESSION_KEY, sealed) : null;
  return next ? { s: next, set: cookie(COOKIE, sealed!, MAX_SESSION) } : null;
}

// Finished snapshots only: see cache.ts for why an unfinished read is never shared between requests.
const snaps = snapCache<any>();
const cachedRead = (key: string, gh: ReturnType<typeof github>, repo: { owner: string; name: string }, fresh = false) =>
  snaps.get(key, () => { const at = Date.now(); return readSnapshot(gh, repo).then((r: any) => ({ ...r, at })); }, fresh);
// Capped, so asking about many made-up repos can't grow the worker's memory without end.
const installs = new Map<string, { at: number; v: boolean }>();
const MAX_INSTALLS = 2000;
// Fresh lookups cost the App one GitHub call each, with no sign-in to pin them on anyone: cap them per minute.
const lookups = { at: 0, n: 0 };
const MAX_LOOKUPS = 30;

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  // Only this page may call: a custom header (other sites can't send it without asking first) and, when the browser
  // says where the call comes from, it must be here.
  const origin = req.headers.get('origin');
  const site = req.headers.get('sec-fetch-site');
  if (url.pathname === '/api/live') return live(req, env, url, origin);
  if (url.pathname === '/api/report') return report(req, env);
  // An <img> can't send the x-crew header, so reading an image has its own checks (below).
  if (url.pathname === '/api/image' && req.method === 'GET') return showImage(req, env, url, site);
  if (url.pathname !== '/api/installed') {
    if (req.headers.get('x-crew') !== '1' || (origin && origin !== url.origin) || (site && site !== 'same-origin')) return json({ error: 'Not from the dashboard.' }, 403);
  }
  if (await limited(env.API_LIMIT, await caller(req, env))) return json({ error: 'Too many requests. Wait a minute and try again.' }, 429);

  // Is the crew App installed on this repo? The plugin asks before choosing the hosted or local dashboard. Says only
  // yes or no, never anything about the repo.
  if (url.pathname === '/api/installed' && req.method === 'GET') {
    const repo = parseRepo(url.searchParams.get('repo'));
    if (!repo) return json({ error: 'Give ?repo=owner/name.' }, 400);
    const k = `${repo.owner}/${repo.name}`.toLowerCase();
    const hit = installs.get(k);
    // A yes holds for 5 minutes; a no only for 30 s, so a fresh install shows up straight away.
    if (hit && Date.now() - hit.at < (hit.v ? 300000 : 30000)) return json({ installed: hit.v });
    const now = Date.now();
    if (now - lookups.at > 60000) { lookups.at = now; lookups.n = 0; }
    if (++lookups.n > MAX_LOOKUPS) return json({ error: 'Too many lookups. Try again in a minute.' }, 429);
    const v = await installed(env, repo);
    remember(installs, k, { at: Date.now(), v }, MAX_INSTALLS);
    return json({ installed: v });
  }

  const got = await session(req, env);
  if (!got) return json({ error: 'Sign in with GitHub to see your team.' }, 401, { 'set-cookie': cookie(COOKIE, '', 0) });
  const extra: Record<string, string> = got.set ? { 'set-cookie': got.set } : {};
  const token = got.s.a;
  try {
    if (url.pathname === '/api/repos' && req.method === 'GET') {
      const list: any = await ghUser(token, '/user/installations?per_page=100');
      const repos: { owner: string; name: string; private: boolean }[] = [];
      const insts: any[] = list.installations || [];
      let calls = 1, read = 0, failed: unknown = null;
      // Cloudflare's free plan stops a request at 50 outgoing calls: 45 leaves room for a token refresh.
      for (const inst of insts) {
        try {
          for (let page = 1; calls < 45; page++) {
            calls++;
            const r: any = await ghUser(token, `/user/installations/${inst.id}/repositories?per_page=100${page > 1 ? `&page=${page}` : ''}`);
            read++;
            for (const x of r.repositories || []) repos.push({ owner: x.owner.login, name: x.name, private: x.private });
            if ((r.repositories || []).length < 100) break;
          }
        } catch (e) {
          // One organisation GitHub refuses (suspended, or it wants SSO) doesn't hide everyone else's repos.
          if (e instanceof GitHubError && e.status === 401) throw e;
          failed = e;
        }
      }
      if (failed && !read) throw failed;
      repos.sort((a, b) => `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`));
      return json({ login: got.s.l, repos, install: `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new` }, 200, extra);
    }
    const repo = parseRepo(url.searchParams.get('repo'));
    if (!repo) return json({ error: 'Pick a repo first.' }, 400, extra);
    // Every call runs as the person, with their own token: GitHub itself decides what they may see and change.
    const gh = github(token, repo, (u, i) => fetch(u, i));
    // The repo screen's Remove: what this person may do (GET), then do it (POST). Permission is read from GitHub both times.
    if (url.pathname === '/api/remove' && req.method === 'GET') return json(await removePlan(gh, repo), 200, extra);
    if (url.pathname === '/api/remove' && req.method === 'POST') {
      const raw = await readCapped(req.body, 1024);
      let body: any = null;
      try { body = JSON.parse(new TextDecoder().decode(raw!)); } catch { /* not understood, below */ }
      if (typeof body?.mode !== 'string') return json({ ok: false, error: 'That change wasn’t understood.' }, 400, extra);
      const out = await removeCrew(gh, repo, { mode: body.mode, confirm: typeof body.confirm === 'string' ? body.confirm : '', extras: body.extras === true });
      snaps.drop(`${await hash(token)}:${repo.owner}/${repo.name}`.toLowerCase());
      return json(out, 200, extra);
    }
    const key = `${await hash(token)}:${repo.owner}/${repo.name}`.toLowerCase();
    // "Anything changed?": a 304 from GitHub when nothing has, which costs nothing. The page reads the whole board only on a yes.
    if (url.pathname === '/api/changed' && req.method === 'GET') return json(await gh.changed!(cleanTag(url.searchParams.get('etag'))), 200, extra);
    if (url.pathname === '/api/snapshot' && req.method === 'GET') {
      const r = await cachedRead(key, gh, repo, url.searchParams.has('fresh'));
      return json({ ...r.snap, crewVersion: plugin.version }, 200, extra);
    }
    // Earlier versions of the written plan: read only, as the person, straight from git.
    if (url.pathname === '/api/plan/history' && req.method === 'GET') return json({ versions: await planHistory(gh) }, 200, extra);
    if (url.pathname === '/api/plan/version' && req.method === 'GET') return json({ text: await planAt(gh, url.searchParams.get('sha') || '') }, 200, extra);
    if (url.pathname === '/api/image' && req.method === 'POST') return await upload(req, env, got.s, repo, extra);
    if (url.pathname === '/api/action' && req.method === 'POST') {
      const raw = await readCapped(req.body, ACTION_MAX_BYTES);
      if (!raw) return json({ ok: false, error: 'That change is too big.' }, 413, extra);
      let body: any = null;
      try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { /* not understood, below */ }
      const action = parseAction(body?.action);
      if (!action) return json({ ok: false, error: 'That change wasn’t understood.' }, 400, extra);
      const cached = snaps.peek(key);
      const out = await perform(gh, repo, action, { base: typeof body.base === 'string' ? body.base : undefined, confirmed: body.confirmed === true, cached });
      snaps.drop(key);
      // No read after the response: Cloudflare would cancel it. The page asks for a fresh snapshot itself (refresh(true)).
      if (out.ok) return json(out, 200, extra);
      const r = await cachedRead(key, gh, repo, true);
      return json({ ...out, snapshot: { ...r.snap, crewVersion: plugin.version } }, 200, extra);
    }
    return json({ error: 'No such route.' }, 404, extra);
  } catch (e) {
    if (e instanceof GitHubError) {
      if (e.status === 401) return json({ ok: false, error: 'Sign in with GitHub again.' }, 401, { 'set-cookie': cookie(COOKIE, '', 0) });
      // A repo the person can't see, or one crew isn't installed on, looks the same: GitHub says it isn't there.
      return json({ ok: false, error: e.message }, e.status === 404 || e.status === 403 ? 403 : 502, extra);
    }
    // Never log tokens or request bodies: only what kind of failure it was.
    console.error('crew api error', (e as Error)?.name, (e as Error)?.message?.slice(0, 200));
    const msg = /Could not resolve to a Repository/i.test(String((e as Error)?.message)) ? 'You can’t see that repo, or crew isn’t installed on it.' : 'Something went wrong reading GitHub. Try again in a moment.';
    return json({ ok: false, error: msg }, 502, extra);
  }
}

// A plan is up to 40,000 characters and is sent twice (the new one, and the one it was made from), in any language.
const ACTION_MAX_BYTES = 512 * 1024;

// A yes to "can this person see the repo?", kept for a minute so a thread of pictures is one GitHub call, not ten.
const seen = new Map<string, { at: number; id: number; owner: string }>();

/** One image. Signed in, and able to see the repo on GitHub right now (within a minute). Never usable as a page. */
async function showImage(req: Request, env: Env, url: URL, site: string | null): Promise<Response> {
  if (site === 'cross-site') return json({ error: 'Not from the dashboard.' }, 403);
  if (await limited(env.API_LIMIT, await caller(req, env))) return json({ error: 'Too many requests. Wait a minute and try again.' }, 429);
  const got = await session(req, env);
  if (!got) return json({ error: 'Sign in with GitHub to see this image.' }, 401);
  const extra: Record<string, string> = got.set ? { 'set-cookie': got.set } : {};
  const repo = parseRepo(url.searchParams.get('repo'));
  const id = url.searchParams.get('id') || '';
  if (!repo || !IMAGE_ID_RE.test(id)) return json({ error: 'No such image.' }, 404, extra);
  const k = `${await hash(got.s.a)}:${repo.owner}/${repo.name}`.toLowerCase();
  let on = seen.get(k);
  if (!on || Date.now() - on.at >= 60000) {
    try { const r: any = await ghUser(got.s.a, `/repos/${repo.owner}/${repo.name}`); on = { at: Date.now(), id: r.id, owner: r.owner?.login || repo.owner }; }
    catch { return json({ error: 'You can’t see that repo.' }, 403, extra); }
    remember(seen, k, on, MAX_INSTALLS);
  }
  let hit = await env.IMAGES?.getWithMetadata<{ type: string }>(imageIdKey(on.owner, on.id, id), 'arrayBuffer');
  if (!hit?.value) hit = await env.IMAGES?.getWithMetadata<{ type: string }>(imageKey(repo, id), 'arrayBuffer');
  if (!hit?.value) return json({ error: 'No such image.' }, 404, extra);
  return new Response(hit.value, { headers: { ...SECURITY, 'content-type': sniff(new Uint8Array(hit.value)) || 'application/octet-stream', 'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-origin', 'cache-control': 'private, max-age=300', ...extra } });
}

/** Store one image for a repo. Only someone who can push there, and only where crew is installed: otherwise anyone
 * signed in could fill the free storage from a repo of their own, or through someone's public one. */
async function upload(req: Request, env: Env, s: Session, repo: { owner: string; name: string }, extra: Record<string, string>): Promise<Response> {
  const no = (error: string, status: number) => json({ ok: false, error }, status, extra);
  if (!env.IMAGES) return no('Could not upload: images aren’t set up on this dashboard.', 503);
  if (await limited(env.UPLOAD_LIMIT, s.l)) return no('Too many uploads. Wait a minute and try again.', 429);
  const on: any = await ghUser(s.a, `/repos/${repo.owner}/${repo.name}`);
  if (!on?.permissions?.push) return no('Only people who can push to this repo can add images.', 403);
  if (!(await installed(env, repo))) return no('crew isn’t installed on that repo.', 403);
  if (Number(req.headers.get('content-length') || 0) > IMAGE_MAX_BYTES) return no('That image is over 5 MB.', 413);
  const raw = await readCapped(req.body, IMAGE_MAX_BYTES);
  if (!raw) return no('That image is over 5 MB.', 413);
  const type = sniff(new Uint8Array(raw));
  if (!type) return no('Only PNG, JPEG, GIF and WebP images can be added.', 415);
  const id = randomHex(16);
  const size = raw.byteLength;
  try {
    const owner: string = on.owner?.login || repo.owner; // GitHub's own answer: an old link can still say the old name
    if (await ownerBytes(env.IMAGES, owner) + size > IMAGE_OWNER_BYTES) return no(`${owner} has used all its image space (100 MB).`, 403);
    await env.IMAGES.put(imageIdKey(owner, on.id, id), raw, { metadata: { type, by: s.l, size } });
  } catch { return no('Could not upload the image. Crew’s free image storage is full, or has had all the uploads it takes today.', 503); }
  return json({ ok: true, id }, 201, extra);
}

/** Is the crew App on this repo? Asked as the App. Throws nothing: an unclear answer is a no. */
async function installed(env: Env, repo: { owner: string; name: string }) {
  const res = await fetch(`https://api.github.com/repos/${repo.owner}/${repo.name}/installation`, { headers: { authorization: `Bearer ${await appJwt(env.GITHUB_APP_ID, env.GITHUB_APP_KEY)}`, accept: 'application/vnd.github+json', 'user-agent': UA } });
  return res.ok;
}

async function hash(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function auth(req: Request, env: Env, url: URL): Promise<Response> {
  if (await limited(env.AUTH_LIMIT, ip(req))) return new Response('Too many sign-in attempts. Wait a minute and try again.', { status: 429, headers: SECURITY });

  if (url.pathname === '/auth/login') {
    // Where to go after: only ever this site's /app, with a repo name that passed the check. No open redirect.
    const repo = parseRepo(url.searchParams.get('repo'));
    const state = randomHex(16);
    const back = repo ? `${repo.owner}/${repo.name}` : '';
    const to = new URL('https://github.com/login/oauth/authorize');
    to.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
    to.searchParams.set('redirect_uri', `${url.origin}/auth/callback`);
    to.searchParams.set('state', state);
    return redirect(to.toString(), [cookie(STATE, addState(readCookie(req, STATE), `${state}.${encodeURIComponent(back)}`), 600)]);
  }

  if (url.pathname === '/auth/callback') {
    const code = url.searchParams.get('code') || '';
    const given = url.searchParams.get('state') || '';
    // Another tab may be signing in too: take out only this sign-in's state, and leave the other tab's.
    const states = readStates(readCookie(req, STATE));
    const mine = states.find((x) => readState(x)[0] === given) || '';
    const [want, backRaw] = readState(mine);
    const rest = states.filter((x) => x !== mine).join('~');
    const clear = cookie(STATE, rest, rest ? 600 : 0);
    if (!want || want.length !== 32 || given !== want || !/^[\w-]{1,100}$/.test(code)) return redirect('/?signin=failed', [clear]);
    let back: ReturnType<typeof parseRepo> = null;
    try { back = parseRepo(decodeURIComponent(backRaw)); } catch { return redirect('/?signin=failed', [clear]); }
    const s = await tokenFrom(env, { code, redirect_uri: `${url.origin}/auth/callback` }).catch(() => null);
    if (!s) return redirect('/?signin=failed', [clear]);
    try { s.l = String((await ghUser(s.a, '/user')).login || ''); } catch { return redirect('/?signin=failed', [clear]); }
    return redirect(back ? `/app?repo=${encodeURIComponent(`${back.owner}/${back.name}`)}` : '/app', [clear, cookie(COOKIE, await seal(env.SESSION_KEY, s), MAX_SESSION)]);
  }

  if (url.pathname === '/auth/logout' && req.method === 'POST') {
    const origin = req.headers.get('origin');
    if (req.headers.get('x-crew') !== '1' || (origin && origin !== url.origin)) return json({ error: 'Not from the dashboard.' }, 403);
    // Signing out also ends the sign-in at GitHub (both tokens), so a copied cookie is worthless afterwards.
    const s = await unseal(env.SESSION_KEY, readCookie(req, COOKIE));
    const revoked = s ? await endSession(env, s) : true;
    return json(revoked ? { ok: true } : { ok: true, revoked: false }, 200, { 'set-cookie': cookie(COOKIE, '', 0) });
  }
  return new Response('Not found', { status: 404, headers: SECURITY });
}

/** A dashboard opening its live connection. Only from this page (the Origin must be here: a WebSocket can't carry the
 * x-crew header), only signed in, and only for a repo the person can see on GitHub. */
async function live(req: Request, env: Env, url: URL, origin: string | null): Promise<Response> {
  if (!env.LIVE) return json({ error: 'Live updates are off.' }, 404);
  if (req.method !== 'GET' || req.headers.get('upgrade') !== 'websocket') return json({ error: 'Expected a WebSocket.' }, 426);
  if (origin !== url.origin) return json({ error: 'Not from the dashboard.' }, 403);
  if (await limited(env.API_LIMIT, await caller(req, env))) return json({ error: 'Too many requests. Wait a minute and try again.' }, 429);
  const repo = parseRepo(url.searchParams.get('repo'));
  if (!repo) return json({ error: 'Pick a repo first.' }, 400);
  const got = await session(req, env);
  if (!got) return json({ error: 'Sign in with GitHub to see your team.' }, 401);
  // Can this person see the repo? One small REST call, as them.
  let id: unknown;
  try { id = (await ghUser(got.s.a, `/repos/${repo.owner}/${repo.name}`)).id; } catch { return json({ error: 'You can’t see that repo, or crew isn’t installed on it.' }, 403); }
  const res = await env.LIVE.get(env.LIVE.idFromName(String(id))).fetch(req);
  // A sign-in refreshed just now must reach the browser: GitHub's refresh token is single use.
  if (!got.set || res.status !== 101) return res;
  return new Response(null, { status: 101, webSocket: res.webSocket, headers: { 'set-cookie': got.set } });
}

/** An anonymous bug report from `crew report --anonymous` (a terminal, never a web page). Fails closed: without the
 * report limiter nothing is filed. Small JSON only; the issue text is built on the server, on crew's own repo only. */
async function report(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Send a report with POST.' }, 405);
  // Browsers say where a request comes from; crew's CLI doesn't. A web page can't file reports for someone.
  if (req.headers.get('origin') || req.headers.get('sec-fetch-site')) return json({ error: 'Reports come from crew in a terminal.' }, 403);
  if (!(req.headers.get('content-type') || '').startsWith('application/json')) return json({ error: 'Send JSON.' }, 415);
  if (!env.REPORT_LIMIT) return json({ error: 'Anonymous reports are off right now. Report it on GitHub instead.' }, 503);
  let ok = false;
  try { ok = (await env.REPORT_LIMIT.limit({ key: ip(req) })).success; } catch { ok = false; }
  if (!ok) return json({ error: 'Too many reports from here. Wait a minute and try again.' }, 429);
  if (Number(req.headers.get('content-length') || 0) > REPORT_MAX_BYTES) return json({ error: 'That report is too long.' }, 413);
  const raw = await readCapped(req.body, REPORT_MAX_BYTES);
  if (!raw) return json({ error: 'That report is too long.' }, 413);
  let body: unknown = null;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { /* refused below */ }
  const r = parseReport(body);
  if (!r) return json({ error: 'That report isn’t in the shape crew sends (say what happened in 10 to 2000 characters).' }, 400);
  try { return json({ url: await fileReport(r, await appJwt(env.GITHUB_APP_ID, env.GITHUB_APP_KEY), UA) }, 201); }
  catch (e) { return json({ error: e instanceof ReportError ? e.message : 'Couldn’t file the report.' }, 502); }
}

/** The events that change what the board shows. Anything else (and GitHub's ping) wakes nothing. */
const BOARD_EVENTS = new Set(['issues', 'issue_comment', 'pull_request', 'pull_request_review', 'push', 'milestone', 'label', 'check_run', 'check_suite', 'create', 'delete', 'member']);

/** GitHub telling crew something changed in a repo the App is on. Signed with WEBHOOK_SECRET; carries nothing onward
 * but "changed" to that repo's open dashboards. */
async function webhook(req: Request, env: Env): Promise<Response> {
  if (!env.LIVE || !env.WEBHOOK_SECRET) return new Response('Live updates are off.', { status: 503, headers: SECURITY });
  if (!req.headers.get('x-hub-signature-256')) return new Response('Bad signature.', { status: 401, headers: SECURITY }); // before reading up to 25 MB
  if (Number(req.headers.get('content-length') || 0) > 25 * 1024 * 1024) return new Response('Too big.', { status: 413, headers: SECURITY });
  const body = await readCapped(req.body, 25 * 1024 * 1024); // GitHub's own cap; chunked bodies have no length header
  if (!body) return new Response('Too big.', { status: 413, headers: SECURITY });
  if (!(await signed(env.WEBHOOK_SECRET, body, req.headers.get('x-hub-signature-256')))) return new Response('Bad signature.', { status: 401, headers: SECURITY });
  let payload: unknown = null;
  try { payload = JSON.parse(new TextDecoder().decode(body)); } catch { return new Response('Not JSON.', { status: 400, headers: SECURITY }); }
  const repo = repoOf(payload);
  if (!repo || !BOARD_EVENTS.has(req.headers.get('x-github-event') || '')) return new Response(null, { status: 204, headers: SECURITY });
  await env.LIVE.get(env.LIVE.idFromName(repo)).changed();
  return new Response(null, { status: 204, headers: SECURITY });
}

async function route(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // One address only, before any cookie or sign-in: https, and no dot after the host name. "crew.example." loads like
    // "crew.example", but GitHub refuses it as a sign-in redirect_uri and the sign-in cookie is per spelling (#174).
    const to = new URL(url);
    to.hostname = url.hostname.replace(/\.+$/, '');
    if (to.hostname !== '127.0.0.1' && to.hostname !== 'localhost') to.protocol = 'https:';
    // 308 keeps the method and body of anything that isn't a plain page load.
    if (to.href !== url.href) return new Response(null, { status: req.method === 'GET' || req.method === 'HEAD' ? 301 : 308, headers: { location: to.href, ...SECURITY } });
    if (url.pathname === '/webhook' && req.method === 'POST') return webhook(req, env);
    if (url.pathname.startsWith('/api/')) return api(req, env, url);
    if (url.pathname.startsWith('/auth/')) return auth(req, env, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Read only.', { status: 405, headers: SECURITY });
    // The sign-in page skips straight to the dashboard for someone already signed in.
    if (url.pathname === '/' && !url.searchParams.has('home') && readCookie(req, COOKIE) && (await unseal(env.SESSION_KEY, readCookie(req, COOKIE)))) return redirect('/app');
    const res = await env.ASSETS.fetch(req);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY)) out.headers.set(k, v);
    // The live connection (wss://this host): spelled out, since older Safari doesn't count wss under 'self'.
    out.headers.set('content-security-policy', CSP.replace("connect-src 'self'", `connect-src 'self' wss://${url.host}`));
    if (!url.pathname.startsWith('/assets/')) out.headers.set('cache-control', url.pathname.startsWith('/icons/') || url.pathname === '/og.jpg' ? 'public, max-age=86400' : 'no-store');
    return out;
}

export default {
  // Anything that escapes a route (a failed token refresh, a bad App key) still answers with crew's headers, never
  // Cloudflare's bare 500. Only the kind of failure is logged, never tokens or request bodies.
  async fetch(req: Request, env: Env): Promise<Response> {
    try { return await route(req, env); }
    catch (e) {
      console.error('crew worker error', (e as Error)?.name);
      return json({ ok: false, error: 'Something went wrong. Try again in a moment.' }, 500);
    }
  },
};
