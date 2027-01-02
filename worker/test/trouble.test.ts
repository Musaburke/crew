// What people hit when GitHub or their own set-up isn't the happy path: a repo they can't see, GitHub failing in the
// middle of a refresh, two tabs signing in, many installs, a class behind one address. GitHub is a fake here, but each
// answer has the shape the real one gives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worker, env, get, dash, cookieFor, mockGitHub, H } from './helpers/worker.ts';

const now = () => Math.floor(Date.now() / 1000);
const missing = (name: string) => Response.json({ data: { viewer: { login: 'alice' }, repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: `Could not resolve to a Repository with the name '${name}'.` }] });
const cookies = (r: Response) => r.headers.getSetCookie();
const jar = (r: Response, name: string) => cookies(r).find((c) => c.startsWith(name + '='))?.split(';')[0];

test('a repo that is missing, renamed away or private says so, and is not called a passing GitHub problem', async () => {
  const m = mockGitHub(() => missing('a/gone'));
  try {
    const cookie = await cookieFor();
    const snap = await worker.fetch(get('/api/snapshot?repo=a/gone', { ...dash, cookie }), env());
    assert.equal(snap.status, 403);
    assert.match((await snap.json() as any).error, /can’t see that repo/);
    const plan = await worker.fetch(get('/api/remove?repo=a/gone', { ...dash, cookie }), env());
    assert.equal(plan.status, 403);
    const act = await worker.fetch(get('/api/action?repo=a/gone', { ...dash, cookie }, { method: 'POST', body: JSON.stringify({ action: { name: 'setState', n: 1, state: 'done' } }) }), env());
    assert.equal(act.status, 403);
    assert.match((await act.json() as any).error, /can’t see that repo/);
  } finally { m.restore(); }
});

test('an organisation that needs SSO says that, not "try again"', async () => {
  const m = mockGitHub(() => Response.json({ data: { viewer: { login: 'alice' }, repository: null }, errors: [{ type: 'FORBIDDEN', path: ['repository'], message: 'Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization.' }] }));
  try {
    const r = await worker.fetch(get('/api/snapshot?repo=org/sso', { ...dash, cookie: await cookieFor() }), env());
    assert.equal(r.status, 403);
    assert.match((await r.json() as any).error, /SAML|SSO/);
  } finally { m.restore(); }
});

for (const [how, answer] of [['a 502 page', () => new Response('<html>Unicorn!</html>', { status: 502 })], ['no answer', () => { throw new TypeError('network'); }]] as const) {
  test(`GitHub down during a refresh (${how}): nobody is signed out`, async () => {
    const m = mockGitHub((u) => (u.includes('access_token') ? answer() : Response.json({}, { headers: { etag: '"x"' } })));
    try {
      // Still a few minutes left on the old token: carry on with it.
      const soon = await worker.fetch(get('/api/changed?repo=a/b', { ...dash, cookie: await cookieFor({ e: now() + 120, r: 'ghr_soon' + how }) }), env());
      assert.equal(soon.status, 200);
      // Already over: an error to try again on, and the cookie stays, because its refresh token still works.
      const over = await worker.fetch(get('/api/changed?repo=a/b', { ...dash, cookie: await cookieFor({ e: now() - 10, r: 'ghr_over' + how }) }), env());
      assert.ok(over.status >= 500, String(over.status));
      assert.deepEqual(cookies(over), []);
    } finally { m.restore(); }
  });
}

test('GitHub refusing the refresh token (revoked, used) still signs the person out', async () => {
  const m = mockGitHub(() => Response.json({ error: 'bad_refresh_token' }));
  try {
    const r = await worker.fetch(get('/api/changed?repo=a/b', { ...dash, cookie: await cookieFor({ e: now() - 10, r: 'ghr_bad' }) }), env());
    assert.equal(r.status, 401);
    assert.match(cookies(r)[0], /^__Host-crew=; .*Max-Age=0/);
  } finally { m.restore(); }
});

const signInGitHub = () => mockGitHub((u) => (u.includes('access_token') ? Response.json({ access_token: 'ghu_new', refresh_token: 'ghr_new', expires_in: 28800, refresh_token_expires_in: 15897600 }) : Response.json({ login: 'alice' })));
const stateOf = (r: Response) => new URL(r.headers.get('location')!).searchParams.get('state')!;

test('two tabs signing in at once: both finish, each on its own repo', async () => {
  const m = signInGitHub();
  try {
    const one = await worker.fetch(get('/auth/login?repo=a/first'), env());
    const two = await worker.fetch(get('/auth/login?repo=a/my.second', { cookie: jar(one, '__Host-crew-state')! }), env());
    const back1 = await worker.fetch(get(`/auth/callback?code=c1&state=${stateOf(one)}`, { cookie: jar(two, '__Host-crew-state')! }), env());
    assert.equal(back1.headers.get('location'), '/app?repo=a%2Ffirst');
    const back2 = await worker.fetch(get(`/auth/callback?code=c2&state=${stateOf(two)}`, { cookie: jar(back1, '__Host-crew-state')! }), env());
    assert.equal(back2.headers.get('location'), '/app?repo=a%2Fmy.second');
    // Each state works once.
    const again = await worker.fetch(get(`/auth/callback?code=c3&state=${stateOf(one)}`, { cookie: jar(back1, '__Host-crew-state')! }), env());
    assert.equal(again.headers.get('location'), '/?signin=failed');
  } finally { m.restore(); }
});

test('pressing Sign in over and over keeps the state cookie small', async () => {
  let cookie = '';
  for (let i = 0; i < 30; i++) cookie = jar(await worker.fetch(get(`/auth/login?repo=a/${'r'.repeat(100)}`, cookie ? { cookie } : {}), env()), '__Host-crew-state')!;
  assert.ok(cookie.length < 1000, String(cookie.length));
});

test('GitHub down at the end of sign-in: back to the sign-in page, not a page of code', async () => {
  const m = mockGitHub(() => { throw new TypeError('network'); });
  try {
    const one = await worker.fetch(get('/auth/login'), env());
    const r = await worker.fetch(get(`/auth/callback?code=c&state=${stateOf(one)}`, { cookie: jar(one, '__Host-crew-state')! }), env());
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/?signin=failed');
  } finally { m.restore(); }
});

test('the repo list: over 10 installs, over 100 repos, and one install GitHub refuses', async () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ id: i + 1, account: { login: `org${i + 1}` } }));
  const m = mockGitHub((u) => {
    const url = new URL(u);
    const page = Number(url.searchParams.get('page') || 1);
    if (url.pathname === '/user/installations') return Response.json({ total_count: 14, installations: page === 1 ? many : [] });
    const id = Number(/installations\/(\d+)\//.exec(url.pathname)![1]);
    if (id === 3) return Response.json({ message: 'This installation has been suspended' }, { status: 403 });
    const total = id === 1 ? 230 : 1;
    const from = (page - 1) * 100;
    return Response.json({ total_count: total, repositories: Array.from({ length: Math.max(0, Math.min(100, total - from)) }, (_, k) => ({ owner: { login: `org${id}` }, name: `r${from + k}`, private: false })) });
  });
  try {
    const r = await worker.fetch(get('/api/repos', { ...dash, cookie: await cookieFor() }), env());
    assert.equal(r.status, 200);
    const names = (await r.json() as any).repos.map((x: any) => `${x.owner}/${x.name}`);
    assert.equal(names.length, 230 + 12);
    assert.ok(names.includes('org14/r0') && names.includes('org1/r229'));
    assert.ok(m.calls.length <= 50, `${m.calls.length} calls: Cloudflare's free plan stops a request at 50`);
  } finally { m.restore(); }
});

test('a class behind one address: signed-in people are limited one by one, not together', async () => {
  const keys: string[] = [];
  const e = env({ API_LIMIT: { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: true }; } } });
  const m = mockGitHub(() => Response.json([], { headers: { etag: '"x"' } }));
  try {
    for (const l of ['alice', 'bob']) await worker.fetch(get('/api/changed?repo=a/b', { ...dash, 'cf-connecting-ip': '9.9.9.9', cookie: await cookieFor({ l }) }), e);
    await worker.fetch(get('/api/changed?repo=a/b', { ...dash, 'cf-connecting-ip': '9.9.9.9', cookie: '__Host-crew=v1.forged.cookie' }), e);
    assert.notEqual(keys[0], keys[1]);
    assert.equal(keys[2], '9.9.9.9'); // nothing proven: by address, as before
  } finally { m.restore(); }
});

test('issues turned off, or an archived repo: the message names the reason', async () => {
  for (const [status, message, want] of [[410, 'Issues has been disabled in this repository.', /issues are turned off/i], [403, 'Repository was archived so is read-only.', /archived/i]] as const) {
    const m = mockGitHub(() => Response.json({ message }, { status }));
    try {
      const r = await worker.fetch(get('/api/changed?repo=a/b', { ...dash, cookie: await cookieFor() }), env());
      assert.match((await r.json() as any).error, want);
    } finally { m.restore(); }
  }
});
void H;
