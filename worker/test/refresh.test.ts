import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memo, readState, tokenKey } from '../src/refresh.ts';

test('two tabs refreshing the same token share one refresh', async () => {
  let calls = 0;
  const once = memo<string | null>();
  const run = () => new Promise<string>((r) => { calls++; setTimeout(() => r('new-cookie'), 20); });
  const [a, b] = await Promise.all([once('k', run), once('k', run)]);
  assert.equal(calls, 1, 'the single-use token is spent once');
  assert.equal(a, 'new-cookie');
  assert.equal(b, 'new-cookie', 'the second tab gets the winner’s sign-in, not a sign-out');
  assert.equal(await once('k', run), 'new-cookie', 'a late request in the window gets it too');
  assert.equal(calls, 1);
});

test('a failed refresh is not kept, and old answers expire', async () => {
  let t = 0, calls = 0;
  const once = memo<string | null>(1000, 1000, () => t);
  assert.equal(await once('k', async () => { calls++; return null; }), null);
  assert.equal(await once('k', async () => { calls++; return 'ok'; }), 'ok', 'tried again after a failure');
  t = 5000;
  await once('k', async () => { calls++; return 'later'; });
  assert.equal(calls, 3);
});

test('the memo has a size cap', async () => {
  const once = memo<string>(60000, 3);
  for (const k of ['a', 'b', 'c', 'd']) await once(k, async () => k);
  let ran = false;
  await once('a', async () => { ran = true; return 'a'; });
  assert.ok(ran, 'the oldest entry made room');
});

test('a refresh token is never its own key', async () => {
  const k = await tokenKey('ghr_secret');
  assert.match(k, /^[0-9a-f]{64}$/);
  assert.ok(!k.includes('secret'));
});

test('sign-in comes back to a repo with dots in its name', () => {
  assert.deepEqual(readState('abc123.owner%2Fmy.repo'), ['abc123', 'owner%2Fmy.repo']);
  assert.deepEqual(readState('abc123.owner%2Fa.b.c'), ['abc123', 'owner%2Fa.b.c']);
  assert.deepEqual(readState('abc123'), ['abc123', '']);
});
