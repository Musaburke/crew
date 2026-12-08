import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapCache } from '../src/cache.ts';

test('cache: an unfinished read is never handed to another request', async () => {
  const c = snapCache<string>();
  let release!: (v: string) => void;
  let reads = 0;
  const first = c.get('k', () => { reads++; return new Promise<string>((r) => { release = r; }); });
  // A second request while the first is still reading does its own read instead of waiting on the first one's.
  const second = c.get('k', async () => { reads++; return 'own'; });
  assert.equal(await second, 'own');
  release('first');
  assert.equal(await first, 'first');
  assert.equal(reads, 2);
});

test('cache: a cancelled read fails only its own request, and the next one reads afresh', async () => {
  const c = snapCache<string>();
  await assert.rejects(c.get('k', async () => { throw new Error('The operation was aborted'); }));
  assert.equal(c.peek('k'), null);
  assert.equal(await c.get('k', async () => 'ok'), 'ok');
});

test('cache: a finished read is shared for a few seconds, then read again; fresh and drop skip it', async () => {
  let t = 0;
  const c = snapCache<number>(10000, 500, () => t);
  let n = 0;
  const read = async () => ++n;
  assert.equal(await c.get('k', read), 1);
  t = 5000; assert.equal(await c.get('k', read), 1);
  assert.equal(await c.get('k', read, true), 2);
  c.drop('k'); assert.equal(c.peek('k'), null);
  t = 20000; assert.equal(await c.get('k', read), 3);
  t = 31000; assert.equal(c.peek('k'), null);
});

test('cache: a read that started before a save is never kept after it', async () => {
  const c = snapCache<string>();
  let release!: (v: string) => void;
  const before = c.get('k', () => new Promise<string>((r) => { release = r; }));
  c.drop('k'); // the save lands while the read is still on its way
  release('pre-save board');
  assert.equal(await before, 'pre-save board'); // its own request still gets an answer
  assert.equal(c.peek('k'), null); // but nobody else does
});

test('cache: a slower, older read never replaces a newer one', async () => {
  let t = 0;
  const c = snapCache<string>(10000, 500, () => t);
  let slow!: (v: string) => void;
  const old = c.get('k', () => new Promise<string>((r) => { slow = r; }));
  t = 1; await c.get('k', async () => 'newer', true);
  t = 2; slow('older'); await old;
  assert.equal(c.peek('k'), 'newer');
});

test('remember: a map never grows past its cap, oldest out first', async () => {
  const { remember } = await import('../src/cache.ts');
  const m = new Map<string, number>();
  for (let i = 0; i < 10; i++) remember(m, `r${i}`, i, 3);
  assert.deepEqual([...m.keys()], ['r7', 'r8', 'r9']);
  remember(m, 'r7', 70, 3); // set again: now the newest
  remember(m, 'x', 0, 3);
  assert.deepEqual([...m.keys()], ['r9', 'r7', 'x']);
});
