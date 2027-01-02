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

test('webhook: the repo it is about, by its GitHub number (a rename keeps it), or null', () => {
  assert.equal(repoOf({ repository: { id: 42, full_name: 'Musaburke/Crew' } }), '42');
  for (const bad of [null, {}, { repository: {} }, { repository: { full_name: 'a/b' } }, { repository: { id: '42' } }, { repository: { id: 0 } }, { repository: { id: 1.5 } }]) assert.equal(repoOf(bad), null);
});

test('webhook: a body is read only up to the cap, even with no length header', async () => {
  const { readCapped } = await import('../src/webhook.ts');
  const stream = (chunks: number[]) => new ReadableStream<Uint8Array>({ start(c) { for (const n of chunks) c.enqueue(new Uint8Array(n).fill(65)); c.close(); } });
  assert.equal((await readCapped(stream([10, 10]), 20))!.byteLength, 20);
  assert.equal(await readCapped(stream([10, 10, 1]), 20), null);
  assert.equal(new TextDecoder().decode((await readCapped(stream([3]), 20))!), 'AAA');
  assert.equal((await readCapped(null, 20))!.byteLength, 0);
  let pulled = 0; // stops reading as soon as it's over: the rest is never pulled in
  const endless = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)); } });
  assert.equal(await readCapped(endless, 4096), null);
  assert.ok(pulled < 10);
});
