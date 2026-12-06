// Several people on one task: an owner, helpers, and helpers the owner made equal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assign, can, createTask, editTask, onTask, ownsTask, setDue, setHelpers, setState, type Ctx, type Task } from '../../core/logic.ts';
import { readWith, writeContent, writeWith } from '../../core/markers.ts';

const ctx: Ctx = {
  today: '2026-12-05',
  team: [{ login: 'jon', name: 'Jon', role: 'lead' }, { login: 'amira', name: 'Amira', role: 'member' }, { login: 'priya', name: 'Priya', role: 'member' }],
  phases: [],
};
const amira = { login: 'amira', role: 'member' as const };
const priya = { login: 'priya', role: 'member' as const };
const task = (x: Partial<Task> = {}): Task => ({ number: 5, title: 'Search', assignee: 'amira', due: null, phase: 0, area: 'site', state: 'todo', ...x });

test('the owner adds a helper; the helper sees it as theirs but can’t run it', () => {
  const r = setHelpers([task()], 5, { helpers: ['priya'], equal: [] }, amira, ctx);
  assert.ok(r.ok);
  const t = r.ok ? r.value[0] : task();
  assert.deepEqual(t.helpers, ['priya']);
  assert.equal(r.ok && r.activity, 'added Priya to #5');
  assert.ok(onTask(t, 'priya'));
  assert.equal(ownsTask(t, 'priya'), false);
  assert.equal(setState([t], 5, 'doing', priya, ctx).ok, false);
});

test('an equal helper can change status and date, but not hand the task on', () => {
  const t = task({ helpers: ['priya'], equal: ['priya'] });
  assert.ok(setState([t], 5, 'doing', priya, ctx).ok);
  assert.ok(setDue([t], 5, '2026-12-09', priya, ctx).ok);
  assert.equal(can(priya, 'assign', t, ctx, 'jon').ok, false);
});

test('a helper who isn’t equal can’t change who helps', () => {
  const r = setHelpers([task({ helpers: ['priya'] })], 5, { helpers: [], equal: [] }, priya, ctx);
  assert.equal(r.ok, false);
});

test('the owner can’t be their own helper, and helpers must be on the team', () => {
  assert.equal(setHelpers([task()], 5, { helpers: ['amira'], equal: [] }, amira, ctx).ok, false);
  assert.equal(setHelpers([task()], 5, { helpers: ['stranger'], equal: [] }, amira, ctx).ok, false);
});

test('a free task has no helpers until someone owns it', () => {
  assert.equal(setHelpers([task({ assignee: null })], 5, { helpers: ['priya'], equal: [] }, { login: 'jon', role: 'lead' }, ctx).ok, false);
});

test('a helper who becomes the owner stops being a helper; unassigning clears everyone', () => {
  const t = task({ helpers: ['priya', 'jon'], equal: ['priya'] });
  const r = assign([t], 5, 'priya', { login: 'jon', role: 'lead' }, ctx);
  assert.ok(r.ok);
  assert.deepEqual(r.ok && r.value[0].helpers, ['jon']);
  assert.equal(r.ok && r.value[0].equal, undefined);
  const u = assign([t], 5, null, { login: 'jon', role: 'lead' }, ctx);
  assert.equal(u.ok && u.value[0].helpers, undefined);
});

test('the owner line in the issue body round-trips and leaves the rest alone', () => {
  const body = 'Some text\n- [ ] one';
  const w = writeWith(body, 'amira', ['priya'], ['priya']);
  assert.deepEqual(readWith(w), { owner: 'amira', equal: ['priya'] });
  assert.equal(writeWith(w, 'amira', [], []), body);
});

test('new task: a member can own it and add helpers, but can’t give it to someone else', () => {
  const ph = { ...ctx, phases: [{ number: 1, title: 'One', due: '2026-12-20', goal: '' }] };
  const mine = createTask([], { title: 'Footer', assignee: 'amira', due: null, phase: 1, helpers: ['priya'], body: 'Links', checklist: ['a', ' ', 'b'] }, amira, ph);
  assert.ok(mine.ok);
  assert.deepEqual(mine.ok && mine.value[0].helpers, ['priya']);
  assert.deepEqual(mine.ok && mine.value[0].checklist?.map((i) => i.text), ['a', 'b']);
  assert.equal(createTask([], { title: 'Footer', assignee: 'priya', due: null, phase: 1 }, amira, ph).ok, false);
  assert.equal(createTask([], { title: 'Footer', assignee: null, due: null, phase: 1, helpers: ['priya'] }, amira, ph).ok, false, 'helpers need an owner');
  assert.equal(createTask([], { title: 'Footer', assignee: 'amira', due: null, phase: 0 }, amira, ph).ok, false, 'once there are phases, pick one');
  assert.ok(createTask([], { title: 'Footer', assignee: 'priya', due: null, phase: 1, helpers: ['amira'] }, { login: 'jon', role: 'lead' }, ph).ok, 'a lead can give it to anyone');
});

test('edit task: the owner and an equal helper can, a plain helper can’t', () => {
  const t = task({ helpers: ['priya', 'jon'], equal: ['jon'], checklist: [{ text: 'a', done: true }] });
  const input = { title: 'Search v2', body: 'More', checklist: [{ text: 'a', done: true }, { text: 'b', done: false }] };
  const r = editTask([t], 5, input, amira, ctx);
  assert.ok(r.ok);
  assert.equal(r.ok && r.activity, 'renamed #5 to Search v2');
  assert.equal(editTask([t], 5, input, priya, ctx).ok, false);
  assert.ok(editTask([t], 5, input, { login: 'jon', role: 'member' }, ctx).ok);
  assert.ok(editTask([t], 5, { title: 'Search', body: '', checklist: [{ text: 'a', done: true }] }, amira, ctx).ok && editTask([t], 5, { title: 'Search', body: '', checklist: [{ text: 'a', done: true }] }, amira, ctx).unchanged);
  assert.equal(editTask([t], 5, { ...input, title: ' ' }, amira, ctx).ok, false);
});

test('edit task: crew’s marker lines stay at the top of the issue', () => {
  const body = '<!-- crew:with owner=amira -->\n<!-- crew:due 2026-12-10 -->\nOld text\n- [x] a';
  assert.equal(writeContent(body, 'New text', [{ text: 'a', done: true }, { text: 'b', done: false }]), '<!-- crew:with owner=amira -->\n<!-- crew:due 2026-12-10 -->\nNew text\n\n- [x] a\n- [ ] b');
  assert.equal(writeContent('Plain', '', []), '');
});
