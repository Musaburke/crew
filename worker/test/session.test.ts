import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seal, unseal } from '../src/session.ts';

const KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
const OTHER = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
const s = { a: 'ghu_x', r: 'ghr_y', e: 2000000000, re: 2100000000, l: 'ana', s: 1900000000 };

test('session: seals and opens; the token is never readable in the cookie', async () => {
  const c = await seal(KEY, s);
  assert.ok(!c.includes('ghu_x') && !Buffer.from(c.split('.')[2], 'base64url').toString().includes('ghu_x'));
  assert.deepEqual(await unseal(KEY, c), s);
});

test('session: a changed, forged, foreign-key or oversized cookie opens to nothing', async () => {
  const c = await seal(KEY, s);
  const flip = c.slice(0, -2) + (c.at(-2) === 'A' ? 'B' : 'A') + c.at(-1);
  assert.equal(await unseal(KEY, flip), null);
  assert.equal(await unseal(OTHER, c), null);
  assert.equal(await unseal(KEY, 'v1.AAAA.BBBB'), null);
  assert.equal(await unseal(KEY, ''), null);
  assert.equal(await unseal(KEY, `v1.${'A'.repeat(4000)}.x`), null);
});
