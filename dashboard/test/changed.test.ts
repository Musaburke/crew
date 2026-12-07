// The free "anything changed?" question that keeps the dashboard up to date without using up GitHub's rate limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { github, cleanTag } from '../../core/gh.ts';

const repo = { owner: 'o', name: 'r' };
function fake(answer: (h: Record<string, string>) => Response) {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const f = (async (url: string, init: RequestInit) => { const headers = init.headers as Record<string, string>; seen.push({ url, headers }); return answer(headers); }) as unknown as typeof fetch;
  return { gh: github('t', repo, f), seen };
}

test('changed: asks for the most recently updated issue, with the last ETag', async () => {
  const { gh, seen } = fake(() => new Response('[]', { status: 200, headers: { etag: 'W/"abc"' } }));
  assert.deepEqual(await gh.changed!(null), { changed: true, etag: 'W/"abc"' });
  assert.match(seen[0].url, /\/repos\/o\/r\/issues\?state=all&sort=updated&direction=desc&per_page=1$/);
  assert.equal(seen[0].headers['if-none-match'], undefined);
  await gh.changed!('W/"abc"');
  assert.equal(seen[1].headers['if-none-match'], 'W/"abc"');
});

test('changed: a 304 means nothing changed, and keeps the ETag', async () => {
  const { gh } = fake((h) => new Response(null, { status: h['if-none-match'] ? 304 : 200, headers: { etag: '"x"' } }));
  assert.deepEqual(await gh.changed!('"x"'), { changed: false, etag: '"x"' });
});

test('changed: a GitHub error or a dropped connection is a plain GitHubError', async () => {
  const { gh } = fake(() => new Response('{"message":"API rate limit exceeded"}', { status: 403 }));
  await assert.rejects(gh.changed!(null), /too many requests/);
  const off = github('t', repo, (async () => { throw new Error('offline'); }) as unknown as typeof fetch);
  await assert.rejects(off.changed!(null), /did not answer/);
});

test('cleanTag: only an ETag the way GitHub writes one reaches a request header', () => {
  for (const ok of ['"abc"', 'W/"abc-123"', `"${'a'.repeat(64)}"`]) assert.equal(cleanTag(ok), ok);
  for (const bad of [null, '', 'abc', '"a"\r\nx: y', '"a b"', 'W/abc', `"${'a'.repeat(200)}"`, 42]) assert.equal(cleanTag(bad), null);
});
