// A team that has used crew for months: what still shows once GitHub's pages are full.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/worker.ts'; // lets core's extensionless imports load
const { buildSnapshot, QUERY } = await import('../../core/snapshot.ts');

const { marker } = await import('../../core/markers.ts');

const at = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 60000).toISOString();
const comment = (id: number, body: string, login = 'alice') => ({ databaseId: id, body, createdAt: at(id), author: { login }, editor: null, reactions: { nodes: [] }, thumbs: { nodes: [] } });
const all = [
  comment(1, `${marker('profile', { name: 'Ali', colour: '#112233' })}\nAli’s crew profile.`),
  comment(2, `${marker('version', { v: '1.11.1' })}\nUses crew 1.11.1.`),
  ...Array.from({ length: 130 }, (_, i) => comment(i + 3, `${marker('note', { kind: 'note', to: 'all' })}\nNote ${i}`)),
];
const data = (comments: any[]) => ({ viewer: { login: 'alice' }, repository: {
  viewerPermission: 'WRITE', collaborators: null, crew: { text: JSON.stringify({ people: [{ name: 'Alice', github: 'alice' }], leads: ['alice'] }) },
  board: { nodes: [{ number: 9, author: { login: 'alice' }, comments: { nodes: comments.slice(-100) }, early: { nodes: comments.slice(0, 100).map(({ databaseId, body, author }) => ({ databaseId, body, author })) } }] },
  issues: { nodes: [] }, pullRequests: { nodes: [] }, milestones: { nodes: [] },
} });

test('a name, colour and version set early stay once the board has over 100 comments', () => {
  const { snap, raw } = buildSnapshot(data(all), { owner: 'a', name: 'b' });
  assert.equal(snap.team[0].name, 'Ali');
  assert.equal(snap.team[0].colour, '#112233');
  assert.equal(snap.team[0].crew, '1.11.1');
  assert.equal(raw.profiles.get('alice'), '1'); // so a change edits that comment, and doesn't add another
  assert.equal(snap.notes.length, 100); // notes are still the newest 100, each once
});
test('a newer profile wins over an early one, and a short board counts nothing twice', () => {
  const { snap } = buildSnapshot(data([...all, comment(500, `${marker('profile', { name: 'Lina', colour: '#445566' })}\nx`)]), { owner: 'a', name: 'b' });
  assert.equal(snap.team[0].name, 'Lina');
  assert.equal(buildSnapshot(data(all.slice(0, 5)), { owner: 'a', name: 'b' }).snap.notes.length, 3);
});
test('milestones: GitHub gives the oldest first, so the page asked for is as big as it gets', () => {
  assert.match(QUERY, /milestones\(first: 100,/);
});
test('GitHub leaves null in a list for anything it can’t show: the rest of the board still shows', () => {
  const d = data(all.slice(0, 5));
  d.repository.issues.nodes = [null, { number: 4, title: 'Real', body: '', state: 'OPEN', createdAt: at(1), updatedAt: at(2), closedAt: null, author: null, assignees: { nodes: [null] }, labels: { nodes: [null] }, milestone: null, thumbs: { nodes: [null] }, comments: { nodes: [null] },
    timelineItems: { nodes: [null, { __typename: 'ClosedEvent', createdAt: at(3), actor: null }] } }] as any;
  d.repository.pullRequests.nodes = [null] as any;
  d.repository.milestones.nodes = [null] as any;
  const { snap } = buildSnapshot(d, { owner: 'a', name: 'b' });
  assert.deepEqual(snap.tasks.map((t: any) => t.title), ['Real']);
});
