// Boards that aren't set up the usual way, and people who may only look.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worker, env, get, dash, cookieFor, mockGitHub } from './helpers/worker.ts';
const { buildSnapshot } = await import('../../core/snapshot.ts');
const { perform } = await import('../../core/write.ts');
const { parseAction } = await import('../../core/actions.ts');

const repo = { owner: 'acme', name: 'shop' };
const CFG = { people: [{ name: 'Alice', github: 'alice' }, { name: 'Bo', github: 'bo' }], leads: ['alice'] };
const data = (o: { crew?: string | null; me?: string; perm?: string; branch?: string } = {}) => ({ viewer: { login: o.me || 'alice' }, repository: {
  viewerPermission: o.perm || 'WRITE', collaborators: null, crew: o.crew === null ? null : { text: o.crew ?? JSON.stringify(CFG) }, plan: { text: 'Old plan\n' },
  defaultBranchRef: { name: o.branch || 'main', target: { history: { nodes: [] } } }, board: { nodes: [] }, issues: { nodes: [] }, pullRequests: { nodes: [] }, milestones: { nodes: [] },
} });
function fake(o: Parameters<typeof data>[0] = {}) {
  const writes: [string, string, any][] = [];
  const gh = { graphql: async () => data(o), rest: async (m: string, p: string, b?: any) => {
    if (m !== 'GET') writes.push([m, p, b]);
    if (p.startsWith('contents/')) return { sha: 's', content: Buffer.from('Old plan\n').toString('base64') };
    return { number: 5, id: 6, title: b?.title };
  } } as any;
  return { gh, writes };
}

test('a crew.json that can’t be read says so, and never "no crew.json yet"', async () => {
  for (const crew of ['{ "people": [', '{"people": {}}', '<<<<<<< HEAD']) {
    const { snap } = buildSnapshot(data({ crew }), repo);
    assert.match(snap.problems.join(), /crew\.json can’t be read/);
    assert.doesNotMatch(snap.problems.join(), /no crew\.json/);
    const r: any = await perform(fake({ crew }).gh, repo, { name: 'addIdea', title: 'x' });
    assert.match(r.error, /crew\.json can’t be read/);
  }
  assert.match(buildSnapshot(data({ crew: null }), repo).snap.problems.join(), /no crew\.json/);
});

test('with no mainBranch in crew.json, a plan is saved on the repo’s own main branch', async () => {
  const f = fake({ branch: 'master' });
  assert.equal((await perform(f.gh, repo, { name: 'setPlan', text: 'New plan' })).ok, true);
  assert.equal(f.writes[0][2].branch, 'master');
  const g = fake({ branch: 'dev', crew: JSON.stringify({ ...CFG, mainBranch: 'main' }) });
  await perform(g.gh, repo, { name: 'setPlan', text: 'New plan' });
  assert.equal(g.writes[0][2].branch, 'main'); // what crew.json says still wins
});

test('someone who can only read the repo changes nothing, and is told why', async () => {
  for (const a of [{ name: 'createTask', title: 'x', assignee: 'bo', due: null, phase: 0 }, { name: 'postNote', text: 'hi', to: 'all' }, { name: 'addIdea', title: 'x' }] as const) {
    const f = fake({ me: 'bo', perm: 'READ' });
    const r: any = await perform(f.gh, repo, a as any);
    assert.equal(r.ok, false, a.name);
    assert.match(r.error, /only read this repo/);
    assert.equal(f.writes.length, 0);
    assert.equal((await perform(fake({ me: 'bo' }).gh, repo, a as any)).ok, true, a.name);
  }
});

test('the longest plan crew allows saves, in any language', async () => {
  const text = 'خطة\n'.repeat(9900), base = 'خطط\n'.repeat(9900);
  const m = mockGitHub((u) => (u.endsWith('/graphql') ? Response.json({ data: { ...data(), repository: { ...data().repository, plan: { text: base } } } })
    : u.includes('/contents/') ? Response.json({ sha: 's', content: Buffer.from(base).toString('base64') }) : Response.json({})));
  try {
    const r = await worker.fetch(get('/api/action?repo=acme/shop', { ...dash, cookie: await cookieFor() }, { method: 'POST', body: JSON.stringify({ action: { name: 'setPlan', text, base } }) }), env());
    assert.deepEqual([r.status, (await r.json()).ok], [200, true]);
  } finally { m.restore(); }
  // A plan that grew past the limit on GitHub can still be cut down here.
  assert.ok(parseAction({ name: 'setPlan', text: 'short', base: 'x'.repeat(60000) }));
});
