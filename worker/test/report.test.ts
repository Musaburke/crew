import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReport, issueFor, fileReport } from '../src/report.ts';

const ok = { what: 'The dashboard shows a blank page after sign-in.', version: '1.7.0', os: 'darwin 25.6.0', node: 'v22.3.0' };

test('report: only the exact shape crew sends is taken', () => {
  assert.deepEqual(parseReport(ok), ok);
  assert.equal(parseReport({ ...ok, repo: 'evil/repo' }), null, 'no extra fields, so no other repo');
  assert.equal(parseReport({ ...ok, what: 'short' }), null);
  assert.equal(parseReport({ ...ok, what: 'x'.repeat(2001) }), null);
  assert.equal(parseReport({ ...ok, version: '1.7' }), null);
  assert.equal(parseReport({ ...ok, os: '<script>' }), null);
  assert.equal(parseReport({ ...ok, node: 'latest' }), null);
  assert.equal(parseReport({ ...ok, error: 5 }), null);
  assert.equal(parseReport({ ...ok, error: 'e'.repeat(1501) }), null);
  assert.equal(parseReport([ok]), null);
  assert.equal(parseReport(null), null);
});

test('report: the issue can’t ping anyone, hide text or break its code block', () => {
  const i = issueFor({ ...ok, what: 'Hi @octocat <!-- hidden -->\nmore', error: 'boom ``` @x' });
  assert.ok(!/@octocat/.test(i.body) && !/@octocat/.test(i.title));
  assert.ok(!i.body.includes('<!--'));
  assert.equal((i.body.match(/```/g) || []).length, 2, 'only the block’s own fences');
  assert.deepEqual(i.labels, ['bug', 'anonymous report']);
  assert.ok(i.title.startsWith('Bug report: Hi @'));
});

test('report: filed as the App, with a token for crew’s repo and issues only', async () => {
  const calls: [string, any][] = [];
  const f = async (url: string, init: any = {}) => {
    calls.push([url, init]);
    if (url.endsWith('/installation')) return new Response(JSON.stringify({ id: 9 }));
    if (url.includes('/access_tokens')) return new Response(JSON.stringify({ token: 't' }));
    return new Response(JSON.stringify({ html_url: 'https://github.com/Musaburke/crew/issues/200' }), { status: 201 });
  };
  const url = await fileReport(ok, 'jwt', 'ua', f as any);
  assert.equal(url, 'https://github.com/Musaburke/crew/issues/200');
  assert.deepEqual(JSON.parse(calls[1][1].body), { repositories: ['crew'], permissions: { issues: 'write' } });
  assert.equal(calls[2][0], 'https://api.github.com/repos/Musaburke/crew/issues');
});
