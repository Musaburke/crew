import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { signed, repoOf } from '../src/webhook.ts';

const body = new TextEncoder().encode('{"repository":{"full_name":"Musaburke/crew"}}');
const sig = (secret: string, b: Uint8Array) => `sha256=${createHmac('sha256', secret).update(b).digest('hex')}`;

test("webhook: only GitHub's signature with our secret passes", async () => {
  assert.equal(await signed('s3cret', body.buffer, sig('s3cret', body)), true);
  assert.equal(await signed('s3cret', body.buffer, sig('other', body)), false);
  assert.equal(await signed('s3cret', new TextEncoder().encode('{"x":1}').buffer, sig('s3cret', body)), false);
  for (const bad of [null, '', 'sha1=abc', 'sha256=', `sha256=${'z'.repeat(64)}`, `sha256=${'0'.repeat(63)}`]) assert.equal(await signed('s3cret', body.buffer, bad), false, String(bad));
  assert.equal(await signed('', body.buffer, sig('', body)), false); // no secret set: nothing passes
});

test('webhook: the repo it is about, lower-case, or null', () => {
  assert.equal(repoOf({ repository: { full_name: 'Musaburke/Crew' } }), 'musaburke/crew');
  for (const bad of [null, {}, { repository: {} }, { repository: { full_name: 'no-slash' } }, { repository: { full_name: 'a/b/c' } }, { repository: { full_name: 42 } }]) assert.equal(repoOf(bad), null);
});
