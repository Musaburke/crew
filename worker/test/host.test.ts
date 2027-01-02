// The dashboard answers on one address. A dot after the host name broke sign-in: GitHub refused the redirect_uri (#174).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worker, env } from './helpers/worker.ts';

const ask = (url: string, init: RequestInit = {}) => worker.fetch(new Request(url, init), env());

test('a dot after the host name is dropped before anything else, keeping path and query', async () => {
  for (const path of ['/', '/app?repo=o%2Fr', '/auth/login?repo=o%2Fr', '/auth/callback?code=c&state=s', '/api/repos', '/demo']) {
    const r = await ask(`https://crew.test.${path}`);
    assert.equal(r.status, 301, path);
    assert.equal(r.headers.get('location'), `https://crew.test${path}`);
    assert.equal(r.headers.get('set-cookie'), null, 'no cookie for the wrong spelling');
  }
});

test('http and a dot are fixed in one hop, and a POST stays a POST', async () => {
  assert.equal((await ask('http://crew.test./auth/login')).headers.get('location'), 'https://crew.test/auth/login');
  const r = await ask('https://crew.test./auth/logout', { method: 'POST' });
  assert.equal(r.status, 308);
  assert.equal(r.headers.get('location'), 'https://crew.test/auth/logout');
});

test('sign-in sends GitHub the normal address, and localhost stays on http', async () => {
  const to = new URL((await ask('https://crew.test/auth/login')).headers.get('location')!);
  assert.equal(to.searchParams.get('redirect_uri'), 'https://crew.test/auth/callback');
  const local = await ask('http://localhost:8787/auth/login');
  assert.equal(local.status, 302);
  assert.equal(new URL(local.headers.get('location')!).searchParams.get('redirect_uri'), 'http://localhost:8787/auth/callback');
});
