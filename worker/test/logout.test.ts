// Signing out must leave a copied cookie worthless: both the access token and the refresh token in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worker, env, get, dash, cookieFor, H } from './helpers/worker.ts';

/** A GitHub that keeps tokens the way its docs say: a refresh token works once, and using it kills the old access token. */
function statefulGitHub(down = false) {
  const access = new Set<string>(['ghu_1']), refresh = new Map<string, string>([['ghr_1', 'ghu_1']]);
  let n = 1;
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: any, init: any) => {
    const url = String(u), body = init?.body ? JSON.parse(init.body) : {};
    if (url.endsWith('/login/oauth/access_token')) {
      if (down) return new Response('', { status: 503 });
      const old = refresh.get(body.refresh_token);
      if (!old) return Response.json({ error: 'bad_refresh_token' });
      refresh.delete(body.refresh_token); access.delete(old); n++;
      access.add(`ghu_${n}`); refresh.set(`ghr_${n}`, `ghu_${n}`);
      return Response.json({ access_token: `ghu_${n}`, refresh_token: `ghr_${n}`, expires_in: 28800, refresh_token_expires_in: 15811200 });
    }
    if (init?.method === 'DELETE') return new Response(null, { status: access.delete(body.access_token) ? 204 : 404 });
    const token = String(init?.headers?.authorization || '').replace('Bearer ', '');
    return access.has(token) ? Response.json({ installations: [] }) : new Response('{}', { status: 401 });
  }) as any;
  return { access, refresh, expire: (t: string) => access.delete(t), restore: () => { globalThis.fetch = real; } };
}
const now = () => Math.floor(Date.now() / 1000);
const out = (cookie: string) => worker.fetch(get('/auth/logout', { 'x-crew': '1', origin: H, cookie }, { method: 'POST' }), env());
const use = (cookie: string) => worker.fetch(get('/api/repos', { ...dash, cookie }), env());

test('a cookie copied before sign-out can’t be used after it, even once its access token has run out', async () => {
  const g = statefulGitHub();
  try {
    const fresh = { a: 'ghu_1', r: 'ghr_1' };
    assert.equal((await use(await cookieFor(fresh))).status, 200, 'works before signing out');
    assert.deepEqual(await (await out(await cookieFor(fresh))).json(), { ok: true });
    assert.equal((await use(await cookieFor(fresh))).status, 401, 'the access token is dead');
    // Eight hours later the same copied cookie goes for its refresh token instead.
    assert.equal((await use(await cookieFor({ ...fresh, e: now() - 1 }))).status, 401, 'the refresh token is dead too');
    assert.equal(g.access.size, 0, 'no working access token is left behind');
  } finally { g.restore(); }
});

test('signing out after the access token has expired still ends the sign-in', async () => {
  const g = statefulGitHub();
  try {
    g.expire('ghu_1');
    const old = await cookieFor({ a: 'ghu_1', r: 'ghr_1', e: now() - 60 });
    assert.deepEqual(await (await out(old)).json(), { ok: true });
    assert.equal((await use(old)).status, 401);
  } finally { g.restore(); }
});

test('when GitHub can’t end the refresh token, sign-out says so, and still revokes the access token', async () => {
  const g = statefulGitHub(true);
  try {
    const r = await out(await cookieFor({ a: 'ghu_1', r: 'ghr_1' }));
    assert.deepEqual(await r.json(), { ok: true, revoked: false });
    assert.match(r.headers.get('set-cookie')!, /^__Host-crew=; .*Max-Age=0/);
    assert.equal(g.access.has('ghu_1'), false);
  } finally { g.restore(); }
});

test('a refresh token GitHub already refuses counts as ended', async () => {
  const g = statefulGitHub();
  try {
    g.refresh.clear();
    assert.deepEqual(await (await out(await cookieFor({ a: 'ghu_1', r: 'ghr_1' }))).json(), { ok: true });
    assert.equal(g.access.has('ghu_1'), false);
  } finally { g.restore(); }
});
