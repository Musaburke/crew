// Two people (or two tabs) changing the same thing at the same moment, and a board whose maker has left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/worker.ts';
const { buildSnapshot, readSnapshot } = await import('../../core/snapshot.ts');
const { perform } = await import('../../core/write.ts');

const repo = { owner: 'acme', name: 'shop' };
const CFG = { people: [{ name: 'Alice', github: 'alice' }, { name: 'Bo', github: 'bo' }], leads: ['alice', 'bo'] };
/** A GitHub that keeps what is written to it. */
function hub(o: { boardBy?: string; people?: string[] } = {}) {
  const boards: { number: number; by: string; comments: any[] }[] = o.boardBy ? [{ number: 9, by: o.boardBy, comments: [{ databaseId: 1, body: '<!-- crew:note kind=note to=all -->\nRead me', createdAt: '2027-01-01T10:00:00Z', author: { login: 'alice' } }] }] : [];
  const phase = { number: 1, title: 'Beta', description: 'Old goal', dueOn: '2027-02-01T12:00:00Z', state: 'OPEN' };
  const assignees = (o.people || []).map((login) => ({ login }));
  const writes: [string, string, any][] = [];
  let id = 100;
  const as = (me: string) => ({
    graphql: async (q: string) => {
      const cut = (kind: string) => Number(new RegExp(`${kind}\\(first: (\\d+)\\)`).exec(q)?.[1] || 0);
      return structuredClone({ viewer: { login: me }, repository: { viewerPermission: 'ADMIN', collaborators: null, crew: { text: JSON.stringify(CFG) }, defaultBranchRef: { name: 'main', target: { history: { nodes: [] } } }, pullRequests: { nodes: [] }, milestones: { nodes: [phase] },
        board: { nodes: boards.slice(0, 1).map((b) => ({ number: b.number, author: { login: b.by }, comments: { nodes: b.comments } })) },
        issues: { nodes: [{ number: 4, title: 'Build', body: '', state: 'OPEN', createdAt: '2027-01-01T10:00:00Z', updatedAt: '2027-01-01T10:00:00Z', author: { login: 'alice' }, assignees: { nodes: assignees.slice(0, cut('assignees')) }, labels: { nodes: [] }, milestone: null, comments: { nodes: [] } }] } } });
    },
    rest: async (m: string, p: string, b?: any) => {
      if (m !== 'GET') writes.push([m, p, b]);
      if (m === 'POST' && p === 'issues') { const n = ++id; boards.push({ number: n, by: me, comments: [] }); return { number: n, title: b.title, node_id: 'x' }; }
      const c = /^issues\/(\d+)\/comments$/.exec(p);
      if (c) { const made = { databaseId: ++id, body: b.body, createdAt: '2027-01-02T10:00:00Z', author: { login: me } }; boards.find((x) => x.number === Number(c[1]))?.comments.push(made); return { id: made.databaseId }; }
      if (m === 'PATCH' && p === 'milestones/1') { phase.title = b.title; phase.description = b.description; phase.dueOn = b.due_on; }
      return {};
    },
  }) as any;
  return { as, boards, phase, writes };
}

test('two first notes within seconds land on one crew board', async () => {
  const h = hub();
  const cached = { ...(await readSnapshot(h.as('bo'), repo)), at: Date.now() };
  assert.equal((await perform(h.as('alice'), repo, { name: 'postNote', text: 'first', to: 'all' })).ok, true);
  assert.equal((await perform(h.as('bo'), repo, { name: 'postNote', text: 'second', to: 'all' }, { cached })).ok, true);
  assert.equal(h.boards.length, 1);
  assert.equal((await readSnapshot(h.as('alice'), repo)).snap.notes.length, 2);
});

test('the board and its notes stay when the person who opened it leaves the team', async () => {
  const h = hub({ boardBy: 'carol' });
  assert.equal((await readSnapshot(h.as('alice'), repo)).snap.notes.length, 1);
  await perform(h.as('alice'), repo, { name: 'postNote', text: 'still here', to: 'all' });
  assert.equal(h.boards.length, 1);
  assert.equal((await readSnapshot(h.as('alice'), repo)).snap.notes.length, 2);
});

test('a phase a teammate changed meanwhile is not overwritten', async () => {
  const h = hub();
  const base = { title: 'Beta', due: '2027-02-01', goal: 'Old goal' };
  assert.equal((await perform(h.as('alice'), repo, { name: 'editPhase', n: 1, ...base, due: '2027-03-01', base })).ok, true);
  const r: any = await perform(h.as('bo'), repo, { name: 'editPhase', n: 1, ...base, goal: 'New goal', base });
  assert.equal(r.ok, false);
  assert.match(r.error, /changed this phase/);
  assert.deepEqual([h.phase.dueOn.slice(0, 10), h.phase.description], ['2027-03-01', 'Old goal']);
});

test('a phase save that already landed is fine when sent again', async () => {
  const h = hub();
  const base = { title: 'Beta', due: '2027-02-01', goal: 'Old goal' };
  for (let i = 0; i < 2; i++) assert.equal((await perform(h.as('bo'), repo, { name: 'editPhase', n: 1, ...base, goal: 'New goal', base })).ok, true);
});

test('a phase a teammate changed seconds ago is not overwritten, even with a board read just before', async () => {
  const h = hub();
  const base = { title: 'Beta', due: '2027-02-01', goal: 'Old goal' };
  const cached: any = { ...(await readSnapshot(h.as('bo'), repo)), at: Date.now() };
  assert.equal((await perform(h.as('alice'), repo, { name: 'editPhase', n: 1, ...base, goal: 'Their goal', base })).ok, true);
  const r: any = await perform(h.as('bo'), repo, { name: 'editPhase', n: 1, ...base, goal: 'New goal', base }, { cached });
  assert.equal(r.ok, false);
  assert.equal(h.phase.description, 'Their goal');
});

test('a task with an owner and five helpers keeps all six when one is taken off', async () => {
  const h = hub({ people: ['alice', 'bo', 'c1', 'c2', 'c3', 'c4'] });
  const { snap } = await readSnapshot(h.as('alice'), repo);
  assert.equal(snap.tasks[0].helpers?.length, 5);
  await perform(h.as('alice'), repo, { name: 'setHelpers', n: 4, helpers: ['bo', 'c1', 'c2', 'c4'], equal: [] }, { confirmed: true });
  assert.deepEqual(h.writes.at(-1)![2].assignees, ['alice', 'bo', 'c1', 'c2', 'c4']);
});
