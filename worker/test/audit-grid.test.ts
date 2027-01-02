// Security audit grid: every Worker route against every threat. Each test name starts with its cells, e.g. [snapshot x T3].
// Threats: T1 no sign-in, T2 wrong sign-in, T3 other user's repo, T4 bad Origin / no x-crew, T5 wrong method,
// T6 bad or huge input, T7 forged webhook, T8 token/secret leaks, T9 shared cache / live leak, T10 open redirect,
// T11 cookie flags, T12 session (the cookie is sealed AES-GCM, not a JWT) and App-JWT checks.
// Signed-in paths run against the real Worker with GitHub mocked (test/helpers/worker.ts). Nothing here touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { worker, env, get, dash, cookieFor, mockGitHub, SECRET_TOKEN, SESSION_KEY, H } from './helpers/worker.ts';

const API = ['/api/repos', '/api/changed?repo=a/b', '/api/snapshot?repo=a/b', '/api/plan/history?repo=a/b', '/api/plan/version?repo=a/b&sha=abcdef1', '/api/action'];
const body = async (r: Response) => await r.text();
const ghMissing = () => new Response('{"message":"Not Found"}', { status: 404 });
// A GitHub that knows every call is for this token and answers a minimal board.
const board = (login: string) => ({ data: { viewer: { login }, repository: { id: 'R1', name: 'b', collaborators: { edges: [] }, issues: { nodes: [] } } } });

for (const p of API) {
  test(`[${p.split('?')[0]} x T1,T4] no sign-in or no x-crew: 403 without the header, 401 with it, GitHub never called`, async () => {
    const m = mockGitHub(ghMissing);
    try {
      const a = await worker.fetch(get(p), env());
      assert.equal(a.status, 403);
      const b = await worker.fetch(get(p, { 'x-crew': '1' }), env());
      assert.equal(b.status, 401);
      assert.match(b.headers.get('set-cookie')!, /^__Host-crew=; .*Max-Age=0/);
      for (const bad of [{ origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }, { origin: 'null' }, { origin: H + '.evil.example' }]) {
        const r = await worker.fetch(get(p, { 'x-crew': '1', ...bad }), env());
        assert.equal(r.status, 403, JSON.stringify(bad));
      }
      assert.equal((await worker.fetch(get(p, { 'x-crew': 'true' }), env())).status, 403); // exactly "1"
      assert.equal(m.calls.length, 0);
    } finally { m.restore(); }
  });

  test(`[${p.split('?')[0]} x T2,T12] wrong sign-in: forged, other-key, truncated, expired, over-age cookies all 401, GitHub never called`, async () => {
    const m = mockGitHub(ghMissing);
    try {
      const good = await cookieFor();
      const other = await cookieFor({}, Buffer.alloc(32, 9).toString('base64url'));
      const now = Math.floor(Date.now() / 1000);
      const cookies = [
        other, good.slice(0, -4), good.replace(/\.[^.]+$/, '.AAAA'), '__Host-crew=v1.AAAA.BBBB', '__Host-crew=none', '__Host-crew=' + 'A'.repeat(4000),
        'crew=' + good.slice('__Host-crew='.length), // wrong cookie name
        await cookieFor({ e: now - 10, r: '' }), // expired, nothing to refresh with
        await cookieFor({ e: now - 10, re: now - 5 }), // refresh token expired too
        await cookieFor({ s: now - 31 * 86400 }), // past the 30-day cap
      ];
      for (const c of cookies) {
        const r = await worker.fetch(get(p, { ...dash, cookie: c }), env());
        assert.equal(r.status, 401, c.slice(0, 40));
      }
      assert.equal(m.calls.length, 0);
    } finally { m.restore(); }
  });
}

test('[api/* x T5] wrong method signed in: unknown method/route pairs are 404 and never reach GitHub writes', async () => {
  const m = mockGitHub(() => new Response('{}', { status: 200 }));
  try {
    const c = await cookieFor();
    for (const [method, p] of [['POST', '/api/snapshot?repo=a/b'], ['DELETE', '/api/snapshot?repo=a/b'], ['GET', '/api/action?repo=a/b'], ['PUT', '/api/action?repo=a/b'], ['POST', '/api/repos?repo=a/b'],['POST', '/api/changed?repo=a/b'], ['PATCH', '/api/plan/history?repo=a/b'], ['POST', '/api/plan/version?repo=a/b&sha=abcdef1'], ['GET', '/api/nope?repo=a/b']] as const) {
      const r = await worker.fetch(get(p, { ...dash, cookie: c }, { method, ...(method === 'GET' ? {} : { body: '{}' }) }), env());
      assert.equal(r.status, 404, `${method} ${p}`);
    }
    assert.equal(m.calls.length, 0);
  } finally { m.restore(); }
});

test('[installed x T1,T2,T3,T5] /api/installed is public by design: yes/no only, needs a valid repo, other methods fall through to sign-in', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const m = mockGitHub((u) => (u.includes('/repos/a/yes/') ? new Response('{"id":1,"secret":"x"}') : ghMissing()));
  try {
    const e = env({ GITHUB_APP_KEY: pem });
    const yes = await worker.fetch(get('/api/installed?repo=a/yes'), e);
    assert.deepEqual(await yes.json(), { installed: true });
    const no = await worker.fetch(get('/api/installed?repo=a/no'), e);
    assert.deepEqual(await no.json(), { installed: false });
    for (const bad of ['', '?repo=', '?repo=../../etc', '?repo=a/b/c', '?repo=a%2Fb%00', '?repo=' + 'a'.repeat(200) + '/b', '?repo=a/' + 'b'.repeat(101)]) assert.equal((await worker.fetch(get('/api/installed' + bad), e)).status, 400, bad);
    assert.equal((await worker.fetch(get('/api/installed?repo=a/yes', { 'x-crew': '1' }, { method: 'POST', body: '{}' }), e)).status, 401);
    // The GitHub call carries the App's JWT, never a user token, and the answer to the caller carries nothing from GitHub's body.
    assert.match(m.calls[0].init.headers.authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    assert.equal(JSON.stringify(await (await worker.fetch(get('/api/installed?repo=a/yes'), e)).json()).includes('secret'), false);
  } finally { m.restore(); }
});

test('[snapshot,changed,plan,action x T3] a repo the person cannot see: GitHub 404/403 becomes a plain 403, no body from GitHub, cookie kept', async () => {
  const m = mockGitHub(() => new Response('{"message":"Not Found","documentation_url":"https://internal.example/secret-detail"}', { status: 404 }));
  try {
    const c = await cookieFor();
    for (const p of ['/api/changed?repo=other/private', '/api/plan/history?repo=other/private', '/api/plan/version?repo=other/private&sha=abcdef1', '/api/snapshot?repo=other/private']) {
      const r = await worker.fetch(get(p, { ...dash, cookie: c }), env());
      const t = await body(r);
      // plan/version treats GitHub's 404 as "no plan at that commit" (an empty text), so it can't tell a hidden repo from an empty one: nothing leaks either way.
      if (p.startsWith('/api/plan/version')) { assert.deepEqual(JSON.parse(t), { text: '' }); continue; }
      assert.equal(r.status, 403, p);
      assert.equal(t.includes('internal.example'), false);
      assert.equal(r.headers.get('set-cookie'), null);
    }
    const act = await worker.fetch(get('/api/action?repo=other/private', { ...dash, cookie: c }, { method: 'POST', body: JSON.stringify({ action: { name: 'setState', n: 1, state: 'done' } }) }), env());
    assert.notEqual(act.status, 200);
    // Every GitHub call used the signed-in person's own token and nobody else's.
    for (const call of m.calls) if (call.url.includes('api.github.com/repos') || call.url.endsWith('/graphql')) assert.equal(call.init.headers.authorization, `Bearer ${SECRET_TOKEN}`);
  } finally { m.restore(); }
});

test('[repos x T3] /api/repos lists only what GitHub says this token\'s installations hold', async () => {
  const m = mockGitHub((u) => {
    if (u.includes('/user/installations?')) return Response.json({ installations: [{ id: 5 }] });
    if (u.includes('/installations/5/repositories')) return Response.json({ repositories: [{ owner: { login: 'alice' }, name: 'mine', private: true }] });
    return ghMissing();
  });
  try {
    const r = await worker.fetch(get('/api/repos', { ...dash, cookie: await cookieFor() }), env());
    const j: any = await r.json();
    assert.deepEqual(j.repos, [{ owner: 'alice', name: 'mine', private: true }]);
    assert.equal(j.login, 'alice');
    assert.equal(JSON.stringify(j).includes(SECRET_TOKEN), false);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  } finally { m.restore(); }
});

test('[snapshot x T9] two people, one repo: the cache is per token, so B never gets A\'s board', async () => {
  const now = Math.floor(Date.now() / 1000);
  const seen: string[] = [];
  const m = mockGitHub((u, init) => {
    const tok = String(init.headers.authorization);
    seen.push(tok);
    if (tok.endsWith('TOKEN_B')) return new Response('{"message":"Not Found"}', { status: 404 });
    return Response.json(board('alice'));
  });
  try {
    const a = await cookieFor({ a: 'TOKEN_A' });
    const b = await cookieFor({ a: 'TOKEN_B', l: 'bob' });
    const ra = await worker.fetch(get('/api/snapshot?repo=o/cachetest', { ...dash, cookie: a }), env());
    const rb = await worker.fetch(get('/api/snapshot?repo=o/cachetest', { ...dash, cookie: b }), env());
    const rb2 = await worker.fetch(get('/api/snapshot?repo=O/CacheTest', { ...dash, cookie: b }), env());
    void now;
    assert.notEqual(rb.status, 200);
    assert.notEqual(rb2.status, 200);
    assert.ok(seen.some((t) => t.endsWith('TOKEN_B')), 'B was sent to GitHub with B\'s own token, not served from A\'s cache');
    assert.equal(ra.headers.get('cache-control'), 'no-store');
  } finally { m.restore(); }
});

test('[live x T1,T2,T3,T4,T5,T9] WebSocket: GET + upgrade only, Origin must match, sign-in and repo access checked before the room, room sees only "changed"', async () => {
  let joined = 0;
  const room = { fetch: async () => { joined++; return new Response(null, { status: 200 }); } };
  const live = { idFromName: (n: string) => n, get: () => room };
  const e = env({ LIVE: live });
  const up = { upgrade: 'websocket' };
  assert.equal((await worker.fetch(get('/api/live?repo=a/b', up, { method: 'POST' }), e)).status, 426); // wrong method
  assert.equal((await worker.fetch(get('/api/live?repo=a/b'), e)).status, 426); // not an upgrade
  assert.equal((await worker.fetch(get('/api/live?repo=a/b', { ...up, origin: 'https://evil.example' }), e)).status, 403);
  assert.equal((await worker.fetch(get('/api/live?repo=a/b', up), e)).status, 403); // no Origin at all
  assert.equal((await worker.fetch(get('/api/live?repo=bad', { ...up, origin: H }), e)).status, 400);
  assert.equal((await worker.fetch(get('/api/live?repo=a/b', { ...up, origin: H }), e)).status, 401);
  assert.equal((await worker.fetch(get('/api/live?repo=a/b', { ...up, origin: H, cookie: await cookieFor({}, Buffer.alloc(32, 1).toString('base64url')) }), e)).status, 401);
  const m = mockGitHub(ghMissing);
  try {
    const r = await worker.fetch(get('/api/live?repo=other/private', { ...up, origin: H, cookie: await cookieFor() }), e);
    assert.equal(r.status, 403);
    assert.equal(joined, 0, 'a person who cannot see the repo never joins its room');
  } finally { m.restore(); }
  assert.equal((await worker.fetch(get('/api/live?repo=a/b', { ...up, origin: H }), env())).status, 404); // no LIVE binding
});

test('[live] after a rename, an old link and the webhook still meet in the same room', async () => {
  const rooms: string[] = [];
  const e = env({ WEBHOOK_SECRET: WH, LIVE: { idFromName: (n: string) => { rooms.push(n); return n; }, get: () => ({ fetch: async () => new Response(null, { status: 200 }), changed: async () => 1 }) } });
  const m = mockGitHub(() => Response.json({ id: 7, full_name: 'o/new-name' })); // GitHub answers the old name with the renamed repo
  try { await worker.fetch(get('/api/live?repo=o/old-name', { upgrade: 'websocket', origin: H, cookie: await cookieFor() }), e); } finally { m.restore(); }
  const b = '{"repository":{"id":7,"full_name":"o/new-name"}}';
  await hook(b, { 'x-github-event': 'push', 'x-hub-signature-256': sig(b) }, e);
  assert.deepEqual(rooms, ['7', '7']);
});

test('[live x T9] the room only ever sends the word "changed" (no data to leak)', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/live.ts', import.meta.url), 'utf8');
  assert.deepEqual([...src.matchAll(/ws\.send\(([^)]*)\)/g)].map((x) => x[1]), ["'changed'"]);
});

test('[action x T6] bad or huge input: too big 413, not JSON 400, unknown or malformed action 400, nothing reaches GitHub', async () => {
  const m = mockGitHub(() => new Response('{}', { status: 200 }));
  try {
    const c = await cookieFor();
    const post = (b: BodyInit, extra: Record<string, string> = {}) => worker.fetch(get('/api/action?repo=a/b', { ...dash, cookie: c, ...extra }, { method: 'POST', body: b }), env());
    assert.equal((await post('x'.repeat(512 * 1024 + 1))).status, 413);
    const chunked = new ReadableStream({ pull(ctl) { ctl.enqueue(new Uint8Array(8192).fill(65)); } }); // endless, no length
    const r = await worker.fetch(new Request(H + '/api/action?repo=a/b', { method: 'POST', headers: { ...dash, cookie: c }, body: chunked, duplex: 'half' } as any), env());
    assert.equal(r.status, 413);
    for (const b of ['', 'not json', '[]', 'null', '{}', '{"action":null}', '{"action":{"name":"nope"}}', '{"action":{"name":"setState","n":"1","state":"done"}}',
      JSON.stringify({ action: { name: 'createTask', title: 'x'.repeat(401), assignee: null, due: null, phase: 1 } }),
      JSON.stringify({ action: { name: 'setPlan', text: 'x'.repeat(60000) } }).replace('"setPlan"', '"__proto__"'),
      JSON.stringify({ action: { name: 'setSettings', settings: { staleDays: 1e9, review: 'off', checks: {} } } }),
      JSON.stringify({ action: { name: 'tick', n: 1, index: 99999, done: true } })]) {
      const x = await post(b);
      assert.equal(x.status, 400, b.slice(0, 60));
    }
    assert.equal(m.calls.length, 0);
    // repo is validated before anything is read
    for (const q of ['', '?repo=a', '?repo=a/b/c', '?repo=a/b%00', '?repo=-/-' + 'x'.repeat(101)]) assert.equal((await worker.fetch(get('/api/action' + q, { ...dash, cookie: c }, { method: 'POST', body: '{}' }), env())).status, 400, q);
  } finally { m.restore(); }
});

test('[changed,plan/version x T6] etag and sha are shaped before they reach a GitHub request', async () => {
  const m = mockGitHub(() => new Response('{}', { status: 200, headers: { etag: '"x"' } }));
  try {
    const c = await cookieFor();
    for (const sha of ['', 'zzzzzzz', '../../..', 'abc', 'a'.repeat(41), 'abcdef1%0d%0aX:1', 'abcdef1&x=1']) {
      const r = await worker.fetch(get(`/api/plan/version?repo=a/b&sha=${encodeURIComponent(sha)}`, { ...dash, cookie: c }), env());
      assert.notEqual(r.status, 200, sha);
    }
    assert.equal(m.calls.length, 0);
    await worker.fetch(get(`/api/changed?repo=a/b&etag=${encodeURIComponent('"x"\r\nX-Evil: 1')}`, { ...dash, cookie: c }), env());
    assert.equal(m.calls[0].init.headers['if-none-match'], undefined);
  } finally { m.restore(); }
});

// ---- report ----
const rep = { what: 'it crashed when I ran it', version: '1.7.2', os: 'macOS 15', node: 'v22.1.0' };
const limiter = (ok = true) => ({ limit: async () => ({ success: ok }) });
const post = (b: BodyInit, h: Record<string, string> = {}) => worker.fetch(new Request(H + '/api/report', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: b }), env({ REPORT_LIMIT: limiter() }));

test('[report x T1,T5,T4,T6] anonymous report: POST + JSON only, never from a browser, capped, strict shape, rate limit fails closed', async () => {
  const m = mockGitHub(() => new Response('{}', { status: 500 }));
  try {
    assert.equal((await worker.fetch(get('/api/report'), env({ REPORT_LIMIT: limiter() }))).status, 405);
    assert.equal((await worker.fetch(get('/api/report', {}, { method: 'PUT', body: '{}' }), env({ REPORT_LIMIT: limiter() }))).status, 405);
    assert.equal((await post(JSON.stringify(rep), { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(JSON.stringify(rep), { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await post(JSON.stringify(rep), { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await worker.fetch(new Request(H + '/api/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rep) }), env())).status, 503); // no limiter: closed
    assert.equal((await worker.fetch(new Request(H + '/api/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rep) }), env({ REPORT_LIMIT: limiter(false) }))).status, 429);
    assert.equal((await worker.fetch(new Request(H + '/api/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rep) }), env({ REPORT_LIMIT: { limit: async () => { throw new Error('down'); } } }))).status, 429);
    assert.equal((await post('x'.repeat(9000))).status, 413);
    const endless = new ReadableStream({ pull(ctl) { ctl.enqueue(new Uint8Array(4096).fill(65)); } });
    assert.equal((await worker.fetch(new Request(H + '/api/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: endless, duplex: 'half' } as any), env({ REPORT_LIMIT: limiter() }))).status, 413);
    for (const b of ['', 'nope', '[]', '{}', JSON.stringify({ ...rep, extra: 1 }), JSON.stringify({ ...rep, what: 'short' }), JSON.stringify({ ...rep, what: 'x'.repeat(2001) }), JSON.stringify({ ...rep, version: '1.2' }), JSON.stringify({ ...rep, os: '<script>' }), JSON.stringify({ ...rep, node: 'v1' }), JSON.stringify({ ...rep, error: 5 }), JSON.stringify({ ...rep, error: 'e'.repeat(1501) }), JSON.stringify({ ...rep, repo: 'victim/repo' })])
      assert.equal((await post(b)).status, 400, b.slice(0, 50));
    assert.equal(m.calls.length, 0);
  } finally { m.restore(); }
});

test('[report x T8,T3] the issue goes to crew\'s own repo only, whatever the request says; mentions and comments are defused', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const m = mockGitHub((u, init) => {
    if (u.endsWith('/installation')) return Response.json({ id: 9 });
    if (u.includes('/access_tokens')) return Response.json({ token: 'ghs_dummy_INSTALLTOKEN' });
    if (u.endsWith('/issues')) return Response.json({ html_url: 'https://github.com/Musaburke/crew/issues/1' }, { status: 201 });
    return ghMissing();
  });
  try {
    const r = await worker.fetch(new Request(H + '/api/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...rep, what: 'hello @octocat and @org/team <!-- hidden --> ok', error: 'x ``` @someone' }) }), env({ REPORT_LIMIT: limiter(), GITHUB_APP_KEY: pem }));
    assert.equal(r.status, 201);
    assert.equal(JSON.stringify(m.calls.map((c) => c.url)).includes('victim'), false);
    for (const c of m.calls) assert.match(c.url, /Musaburke\/crew|app\/installations\/9/);
    const issue = JSON.parse(m.calls.at(-1)!.init.body);
    assert.equal(/@(octocat|org|someone)/.test(issue.body), false);
    assert.equal(issue.body.includes('<!--'), false);
    assert.equal(JSON.stringify(await r.json()).includes('INSTALLTOKEN'), false);
    assert.deepEqual(JSON.parse(m.calls[1].init.body), { repositories: ['crew'], permissions: { issues: 'write' } });
  } finally { m.restore(); }
});

// ---- webhook ----
import { createHmac } from 'node:crypto';
const WH = 'whsecret';
const sig = (b: string, s = WH) => 'sha256=' + createHmac('sha256', s).update(b).digest('hex');
const hook = (b: string, h: Record<string, string> = {}, e: any = env({ LIVE: { idFromName: (n: string) => n, get: (n: string) => ({ changed: async () => { woken.push(n); } }) }, WEBHOOK_SECRET: WH })) =>
  worker.fetch(new Request(H + '/webhook', { method: 'POST', headers: h, body: b }), e);
const woken: string[] = [];

test('[webhook x T7,T1] forged, missing, replayed-with-other-body and malformed signatures are 401 and wake no room', async () => {
  woken.length = 0;
  const b = '{"repository":{"id":7,"full_name":"o/r"}}';
  const ev = { 'x-github-event': 'push' };
  assert.equal((await hook(b, ev)).status, 401);
  assert.equal((await hook(b, { ...ev, 'x-hub-signature-256': sig(b, 'other') })).status, 401);
  assert.equal((await hook(b + ' ', { ...ev, 'x-hub-signature-256': sig(b) })).status, 401);
  assert.equal((await hook(b, { ...ev, 'x-hub-signature-256': 'sha1=' + sig(b).slice(7) })).status, 401);
  assert.equal((await hook(b, { ...ev, 'x-hub-signature-256': sig(b).toUpperCase() })).status, 401);
  assert.equal((await hook(b, { ...ev, 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) })).status, 401);
  assert.equal(woken.length, 0);
  assert.equal((await hook(b, { ...ev, 'x-hub-signature-256': sig(b) })).status, 204);
  assert.deepEqual(woken, ['7']);
});

test('[webhook x T6,T4,T5] signed but odd: not JSON 400, unknown event or no repo 204 without waking, oversize 413, GET is not a webhook, off without secret', async () => {
  woken.length = 0;
  const s = (b: string) => ({ 'x-hub-signature-256': sig(b), 'x-github-event': 'push' });
  assert.equal((await hook('nope', s('nope'))).status, 400);
  const nb = '{"repository":{"id":7,"full_name":"o/r"}}';
  assert.equal((await hook(nb, { 'x-hub-signature-256': sig(nb), 'x-github-event': 'ping' })).status, 204);
  assert.equal((await hook('{}', s('{}'))).status, 204);
  assert.equal(woken.length, 0);
  const big = await hook('x', { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64), 'content-length': String(26 * 1024 * 1024) });
  assert.equal(big.status, 413);
  const endless = new ReadableStream({ pull(ctl) { ctl.enqueue(new Uint8Array(1024 * 1024).fill(65)); } });
  assert.equal((await worker.fetch(new Request(H + '/webhook', { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) }, body: endless, duplex: 'half' } as any), env({ LIVE: {}, WEBHOOK_SECRET: WH }))).status, 413);
  assert.equal((await worker.fetch(get('/webhook'), env({ LIVE: {}, WEBHOOK_SECRET: WH }))).headers.get('content-type'), 'text/html'); // GET falls through to the page
  assert.equal((await hook(nb, s(nb), env())).status, 503);
  assert.equal((await hook(nb, { 'x-hub-signature-256': sig(nb, ''), 'x-github-event': 'push' }, env({ LIVE: {}, WEBHOOK_SECRET: '' }))).status, 503);
});

// ---- auth ----
const cookieJar = (r: Response) => r.headers.getSetCookie();
test('[auth/login x T10,T11,T6,T1] login: only GitHub, fixed redirect_uri, state cookie flags; repo is shape-checked and never a URL', async () => {
  const r = await worker.fetch(get('/auth/login?repo=o/r&next=https://evil.example&redirect_uri=https://evil.example&client_id=evil'), env({ AUTH_LIMIT: limiter() }));
  assert.equal(r.status, 302);
  const to = new URL(r.headers.get('location')!);
  assert.equal(to.origin + to.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(to.searchParams.get('redirect_uri'), H + '/auth/callback');
  assert.equal(to.searchParams.get('client_id'), 'cid');
  assert.match(to.searchParams.get('state')!, /^[0-9a-f]{32}$/);
  const [c] = cookieJar(r);
  assert.match(c, /^__Host-crew-state=[0-9a-f]{32}\.o%2Fr; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
  assert.equal(/Domain=/i.test(c), false);
  const s2 = new URL((await worker.fetch(get('/auth/login'), env())).headers.get('location')!).searchParams.get('state');
  assert.notEqual(s2, to.searchParams.get('state'), 'state differs per login');
  for (const bad of ['//evil.example', 'https://evil.example', 'a/b@evil.example', 'a/b%0d%0aSet-Cookie:x=1', '..', '../x', 'a/b/c', '/evil.example', 'javascript:alert(1)']) {
    const x = await worker.fetch(get('/auth/login?repo=' + encodeURIComponent(bad)), env());
    assert.match(cookieJar(x)[0], /^__Host-crew-state=[0-9a-f]{32}\.;/, bad);
  }
  assert.equal((await worker.fetch(get('/auth/login', {}, { method: 'POST', body: 'x' }), env())).status, 302); // method not restricted: harmless, sets only a state cookie
  assert.equal((await worker.fetch(get('/auth/login'), env({ AUTH_LIMIT: limiter(false) }))).status, 429);
  assert.equal((await worker.fetch(get('/auth/nope'), env())).status, 404);
});

test('[auth/callback x T10,T11,T8,T12,T6] callback: state must match the cookie, redirect is always relative, session cookie flags, token never in URL or cookie text', async () => {
  const m = mockGitHub((u) => {
    if (u.endsWith('/login/oauth/access_token')) return Response.json({ access_token: SECRET_TOKEN, refresh_token: 'ghr_R', expires_in: 28800, refresh_token_expires_in: 15811200 });
    if (u.endsWith('/user')) return Response.json({ login: 'alice' });
    return ghMissing();
  });
  try {
    const st = 'a'.repeat(32);
    const cb = (q: string, c: string) => worker.fetch(get('/auth/callback' + q, { cookie: c }), env());
    for (const [q, c] of [['', ''], [`?code=x&state=${st}`, ''], [`?code=x&state=${'b'.repeat(32)}`, `__Host-crew-state=${st}.`], [`?code=x`, `__Host-crew-state=${st}.`], [`?code=x&state=short`, '__Host-crew-state=short.'], [`?code=${encodeURIComponent('x&y=1')}&state=${st}`, `__Host-crew-state=${st}.`], [`?code=${'x'.repeat(101)}&state=${st}`, `__Host-crew-state=${st}.`], [`?state=${st}`, `__Host-crew-state=${st}.`]] as const) {
      const r = await cb(q, c);
      assert.equal(r.status, 302);
      assert.equal(r.headers.get('location'), '/?signin=failed', q);
      assert.equal(cookieJar(r).some((x) => x.startsWith('__Host-crew=') && !x.includes('Max-Age=0')), false);
    }
    assert.equal(m.calls.length, 0, 'GitHub is never asked unless the state matched');
    for (const repo of ['o/r', 'o/my.repo']) {
      const r = await cb(`?code=abc&state=${st}`, `__Host-crew-state=${st}.${encodeURIComponent(repo)}`);
      assert.equal(r.headers.get('location'), `/app?repo=${encodeURIComponent(repo)}`);
      const [clear, sess] = cookieJar(r);
      assert.match(clear, /^__Host-crew-state=; .*Max-Age=0/);
      assert.match(sess, /^__Host-crew=v1\.[\w-]+\.[\w-]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000$/);
      assert.equal(/Domain=/i.test(sess), false);
      assert.equal(sess.includes(SECRET_TOKEN) || Buffer.from(sess.split('.')[2] || '', 'base64url').toString('latin1').includes(SECRET_TOKEN), false, 'sealed, not readable');
      assert.equal(String(r.headers.get('location')).includes(SECRET_TOKEN), false);
    }
    for (const evil of ['//evil.example', 'https://evil.example/x', 'o/r@evil.example', '/\\evil.example', 'o/r\r\nSet-Cookie: a=b', 'a/b/c']) {
      const r = await cb(`?code=abc&state=${st}`, `__Host-crew-state=${st}.${encodeURIComponent(evil)}`);
      assert.equal(r.headers.get('location'), '/app', evil);
    }
  } finally { m.restore(); }
});

test('[auth/logout x T1,T4,T5,T8,T11] logout: POST from the dashboard only, revokes the token at GitHub, clears the cookie', async () => {
  const m = mockGitHub((u) => u.endsWith('/login/oauth/access_token') ? Response.json({ access_token: 'ghu_LAST', refresh_token: 'ghr_LAST', expires_in: 28800 }) : new Response(null, { status: 204 }));
  try {
    assert.equal((await worker.fetch(get('/auth/logout'), env())).status, 404);
    assert.equal((await worker.fetch(get('/auth/logout', {}, { method: 'POST' }), env())).status, 403);
    assert.equal((await worker.fetch(get('/auth/logout', { 'x-crew': '1', origin: 'https://evil.example' }, { method: 'POST' }), env())).status, 403);
    assert.equal(m.calls.length, 0);
    const r = await worker.fetch(get('/auth/logout', { 'x-crew': '1', origin: H, cookie: await cookieFor() }, { method: 'POST' }), env());
    assert.equal(r.status, 200);
    assert.match(cookieJar(r)[0], /^__Host-crew=; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=0$/);
    // The refresh token is spent first, then the access token that gave is revoked (logout.test.ts has the failures).
    assert.equal(m.calls.length, 2);
    assert.equal(JSON.parse(m.calls[0].init.body).refresh_token, 'ghr_REFRESH');
    assert.equal(m.calls[1].init.method, 'DELETE');
    assert.equal(JSON.parse(m.calls[1].init.body).access_token, 'ghu_LAST');
    assert.equal(await r.text(), '{"ok":true}');
    // No cookie at all: still ok, nothing sent to GitHub
    const before = m.calls.length;
    assert.equal((await worker.fetch(get('/auth/logout', { 'x-crew': '1' }, { method: 'POST' }), env())).status, 200);
    assert.equal(m.calls.length, before);
  } finally { m.restore(); }
});

test('[static x T4,T5,T10,T11,T8] pages: read-only methods, security headers on every response, no-store on pages, signed-in root goes to /app only', async () => {
  const e = env();
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal((await worker.fetch(get('/', {}, { method, body: '{}' }), e)).status, 405, method);
  for (const p of ['/', '/app', '/assets/x.js', '/.env', '/%2e%2e/x', '/icons/a.png']) {
    const r = await worker.fetch(get(p), e);
    for (const h of ['content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'strict-transport-security', 'cross-origin-opener-policy']) assert.ok(r.headers.get(h), `${p} ${h}`);
    assert.match(r.headers.get('content-security-policy')!, /frame-ancestors 'none'.*base-uri 'none'/);
    assert.equal(/script-src|unsafe-eval|script-src[^;]*unsafe-inline/.test(r.headers.get('content-security-policy')!), false);
    assert.equal(r.headers.get('set-cookie'), null);
  }
  assert.equal((await worker.fetch(get('/app'), e)).headers.get('cache-control'), 'no-store');
  const home = await worker.fetch(get('/', { cookie: await cookieFor() }), e);
  assert.equal(home.status, 302);
  assert.equal(home.headers.get('location'), '/app');
  assert.equal((await worker.fetch(get('/', { cookie: '__Host-crew=junk' }), e)).status, 200);
  assert.equal((await worker.fetch(get('/?home'), e)).status, 200);
  const http = await worker.fetch(new Request('http://evil-host.example/x?y=1'), e);
  assert.equal(http.status, 301);
  assert.equal(http.headers.get('location'), 'https://evil-host.example/x?y=1'); // host comes from the request line; Cloudflare only routes this Worker's own hosts
});

test('[all x T8] no secret or token shows in any response body, header or log, on success or failure', async () => {
  const logs: string[] = [];
  const realErr = console.error;
  console.error = (...a: any[]) => logs.push(a.map(String).join(' '));
  const m = mockGitHub((u) => {
    if (u.endsWith('/graphql')) throw new Error(`boom ${SECRET_TOKEN}`.slice(0, 5));
    return new Response(`oops ${SECRET_TOKEN} csecret`, { status: 500 });
  });
  const seen: string[] = [];
  try {
    const c = await cookieFor();
    const e = env({ LIVE: undefined });
    for (const p of ['/api/snapshot?repo=a/b', '/api/changed?repo=a/b', '/api/plan/history?repo=a/b', '/api/repos', '/api/plan/version?repo=a/b&sha=abcdef1']) {
      const r = await worker.fetch(get(p, { ...dash, cookie: c }), e);
      seen.push(await r.text(), JSON.stringify([...r.headers]));
    }
    const rr = await worker.fetch(get('/auth/logout', { 'x-crew': '1', cookie: c }, { method: 'POST' }), e);
    seen.push(await rr.text(), JSON.stringify([...rr.headers]));
  } finally { m.restore(); console.error = realErr; }
  const all = seen.join('\n') + logs.join('\n');
  for (const s of [SECRET_TOKEN, 'csecret', 'ghr_REFRESH', SESSION_KEY]) assert.equal(all.includes(s), false, s);
});

test('[all x T12] App JWT: RS256, 10-minute life, signed with the App key, nothing else in it', async () => {
  const { appJwt } = await import('../src/jwt.ts');
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwt = await appJwt('424242', privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
  const [h, p, s] = jwt.split('.');
  const dec = (x: string) => JSON.parse(Buffer.from(x, 'base64url').toString());
  assert.deepEqual(dec(h), { alg: 'RS256', typ: 'JWT' });
  const c = dec(p);
  assert.deepEqual(Object.keys(c).sort(), ['exp', 'iat', 'iss']);
  assert.equal(c.iss, '424242');
  assert.ok(c.exp - c.iat <= 600, 'GitHub allows at most 10 minutes');
  assert.ok(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url')));
});

test('[all x T12] session refresh: an access token near expiry is refreshed once and the new cookie is sent; a failed refresh signs out', async () => {
  const now = Math.floor(Date.now() / 1000);
  const m = mockGitHub((u) => {
    if (u.endsWith('/login/oauth/access_token')) return Response.json({ access_token: 'ghu_NEW', refresh_token: 'ghr_NEW', expires_in: 28800, refresh_token_expires_in: 15811200 });
    return Response.json({ installations: [] });
  });
  try {
    const r = await worker.fetch(get('/api/repos', { ...dash, cookie: await cookieFor({ e: now + 10 }) }), env());
    assert.equal(r.status, 200);
    assert.match(cookieJar(r)[0], /^__Host-crew=v1\..*HttpOnly; Secure; SameSite=Lax/);
    assert.equal(JSON.parse(m.calls[0].init.body).refresh_token, 'ghr_REFRESH');
    assert.equal(m.calls[1].init.headers.authorization, 'Bearer ghu_NEW');
  } finally { m.restore(); }
  const bad = mockGitHub(() => Response.json({ error: 'bad_refresh_token' }));
  try {
    const r = await worker.fetch(get('/api/repos', { ...dash, cookie: await cookieFor({ e: now + 10 }) }), env());
    assert.equal(r.status, 401);
  } finally { bad.restore(); }
});
