// Security audit FINDINGS: each test below fails today and proves one problem. They are skipped so npm test stays green.
// Run them to see the failure: CREW_AUDIT=1 npm test   (or node --test --experimental-strip-types test/audit-findings.test.ts)
// When a finding is fixed, delete its `skip` (the whole `opts` argument) so it guards the fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { worker, env, get, dash, cookieFor, mockGitHub, H } from './helpers/worker.ts';

const opts = (note: string) => ({ skip: process.env.CREW_AUDIT ? false : note });

test('F1 [repo param, every /api route] owner/.. and owner/. pass the repo check and climb out of /repos/owner/name in the GitHub URL', opts('finding F1: parseRepo allows "." and ".." as the repo name'), async () => {
  const m = mockGitHub(() => new Response('{}', { status: 200, headers: { etag: '"x"' } }));
  try {
    const r = await worker.fetch(get('/api/changed?repo=o/..', { ...dash, cookie: await cookieFor() }), env());
    // Expected: 400 "Pick a repo first." Actual: 200, and GitHub was asked for a different path than the person's repo.
    assert.equal(r.status, 400);
    assert.equal(m.calls.length, 0, `GitHub was called with ${m.calls[0]?.url} -> ${m.calls[0] && new URL(m.calls[0].url).pathname}`);
  } finally { m.restore(); }
});

test('F2 [any signed-in /api route, /api/installed, /api/report] a failure outside the try block (refresh network error, bad App key) escapes as an unhandled exception', opts('finding F2: no top-level error boundary in fetch()'), async () => {
  const now = Math.floor(Date.now() / 1000);
  const m = mockGitHub(() => { throw new TypeError('network down'); });
  try {
    // Token near expiry, GitHub's token endpoint unreachable: session() throws before the try/catch in api().
    const a = await worker.fetch(get('/api/repos', { ...dash, cookie: await cookieFor({ e: now + 10 }) }), env());
    assert.ok(a.status >= 400 && a.status < 600);
    assert.ok(a.headers.get('content-security-policy'), 'error answers carry the security headers and no-store');
    // A mangled App key: /api/installed throws from appJwt.
    const b = await worker.fetch(get('/api/installed?repo=o/r2'), env({ GITHUB_APP_KEY: 'not a key' }));
    assert.ok(b.status >= 400);
  } finally { m.restore(); }
});

test('F3 [/api/report] a server-side error message (crypto/key text) is returned to the anonymous caller', opts('finding F3: report() returns e.message for any Error'), async () => {
  const r = await worker.fetch(new Request(H + '/api/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ what: 'it crashed when I ran it', version: '1.7.2', os: 'macOS 15', node: 'v22.1.0' }) }), env({ REPORT_LIMIT: { limit: async () => ({ success: true }) }, GITHUB_APP_KEY: 'not a key' }));
  const t = (await r.json() as any).error as string;
  // Actual: the runtime's own text (e.g. "The string to be decoded is not correctly encoded."). Only fixed, crew-written strings should leave.
  assert.match(t, /^(crew’s own repo can’t take reports right now\.|GitHub didn’t take the report\.|Couldn’t file the report\.)/);
});

test('F4 [/auth/callback] a malformed percent sequence in the state cookie throws instead of failing sign-in', opts('finding F4: decodeURIComponent unguarded'), async () => {
  const st = 'a'.repeat(32);
  const m = mockGitHub((u) => (u.endsWith('/access_token') ? Response.json({ access_token: 'ghu_x', expires_in: 28800 }) : Response.json({ login: 'alice' })));
  try {
    const r = await worker.fetch(get(`/auth/callback?code=abc&state=${st}`, { cookie: `__Host-crew-state=${st}.%E0%A4%A` }), env());
    assert.equal(r.status, 302);
  } finally { m.restore(); }
});

test('F5 [/auth/logout] answers {ok:true} even when GitHub did not revoke the token, so a copied cookie may stay valid for hours', opts('finding F5: revoke result ignored'), async () => {
  const m = mockGitHub(() => new Response('{"message":"Bad credentials"}', { status: 500 }));
  try {
    const r = await worker.fetch(get('/auth/logout', { 'x-crew': '1', origin: H, cookie: await cookieFor() }, { method: 'POST' }), env());
    const j: any = await r.json();
    // Expected: the page can tell the person the token was not revoked (revoked:false) or retry. Actual: {"ok":true} with no signal.
    assert.notEqual(JSON.stringify(j), '{"ok":true}');
  } finally { m.restore(); }
});

test('F6 [/api/report] #123 references and links in a report body are not defused, so anonymous callers can plant backlinks and autolinks in crew\'s issues', opts('finding F6: quiet() handles @ and <!-- only'), async () => {
  const { issueFor } = await import('../src/report.ts');
  const out = issueFor({ what: 'see #1 and https://evil.example/x and Musaburke/crew#2 please', version: '1.0.0', os: 'x', node: '1.0.0' }).body;
  assert.equal(/(^|\s)#1\b/.test(out), false);
  assert.equal(out.includes('https://evil.example'), false);
});

test('F7 [/api/installed] every new repo name makes one App-JWT call to GitHub; a spread-out caller can burn the App\'s hourly quota that also files reports', opts('finding F7: unauthenticated GitHub fan-out'), async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const m = mockGitHub(() => new Response('{}', { status: 404 }));
  try {
    for (let i = 0; i < 60; i++) await worker.fetch(get(`/api/installed?repo=probe/name${i}`), env({ GITHUB_APP_KEY: pem }));
    assert.ok(m.calls.length < 60, `${m.calls.length} GitHub calls for 60 different made-up repos from one caller`);
  } finally { m.restore(); }
});

test('F8 [/webhook] an unsigned POST is read in full (up to 25 MB) before the missing signature is noticed', opts('finding F8: header not checked before buffering'), async () => {
  let pulled = 0;
  const body = new ReadableStream({ pull(c) { if (pulled >= 20) return c.close(); pulled++; c.enqueue(new Uint8Array(1024 * 1024)); } });
  const r = await worker.fetch(new Request(H + '/webhook', { method: 'POST', body, duplex: 'half' } as any), env({ LIVE: {}, WEBHOOK_SECRET: 's' }));
  assert.equal(r.status, 401);
  assert.ok(pulled <= 1, `read ${pulled} MB from a caller with no signature header`);
});
