// Several people on one task: an owner, helpers, and helpers the owner made equal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assign, can, createTask, editTask, onTask, respondOffer, ownsTask, setDue, setHelpers, setState, type Ctx, type Task } from '../../core/logic.ts';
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

test('a helper who isn’t equal can leave, but can’t change anyone else', () => {
  const t = task({ helpers: ['priya', 'jon'] });
  assert.match((setHelpers([t], 5, { helpers: ['jon'], equal: [] }, priya, ctx) as { confirmTitle: string }).confirmTitle, /^Leave #5/, 'leaving asks first');
  const leave = setHelpers([t], 5, { helpers: ['jon'], equal: [] }, priya, ctx, true);
  assert.ok(leave.ok);
  assert.equal(leave.ok && leave.activity, 'left #5');
  assert.equal(setHelpers([t], 5, { helpers: ['priya'], equal: [] }, priya, ctx).ok, false, 'can’t take Jon off');
  assert.equal(setHelpers([t], 5, { helpers: ['priya', 'jon'], equal: ['priya'] }, priya, ctx).ok, false, 'can’t make themselves equal');
  assert.equal(setHelpers([t], 5, { helpers: ['jon'], equal: ['jon'] }, priya, ctx).ok, false, 'leaving doesn’t carry other changes');
});

test('the owner can’t be their own helper, and helpers must be on the team', () => {
  assert.equal(setHelpers([task()], 5, { helpers: ['amira'], equal: [] }, amira, ctx).ok, false);
  assert.equal(setHelpers([task()], 5, { helpers: ['stranger'], equal: [] }, amira, ctx).ok, false);
});

test('a free task has no helpers until someone owns it', () => {
  assert.equal(setHelpers([task({ assignee: null })], 5, { helpers: ['priya'], equal: [] }, { login: 'jon', role: 'lead' }, ctx).ok, false);
});

test('a helper who becomes the owner stops being a helper; the old owner leaves', () => {
  const t = task({ helpers: ['priya', 'jon'], equal: ['priya'] });
  assert.ok((assign([t], 5, 'priya', { login: 'jon', role: 'lead' }, ctx) as { confirm?: string }).confirm, 'taking it off Amira asks first');
  const r = assign([t], 5, 'priya', { login: 'jon', role: 'lead' }, ctx, true);
  assert.ok(r.ok);
  assert.equal(r.ok && r.value[0].assignee, 'priya');
  assert.deepEqual(r.ok && r.value[0].helpers, ['jon']);
  assert.equal(r.ok && r.value[0].equal, undefined);
});

test('owner picks Nobody while others help: it asks, then a helper takes over (equal first)', () => {
  const t = task({ helpers: ['jon', 'priya'], equal: ['priya'], state: 'doing' });
  const ask = assign([t], 5, null, amira, ctx);
  assert.equal(ask.ok, false);
  assert.match(!ask.ok && ask.confirm || '', /Priya becomes the owner/);
  const r = assign([t], 5, null, amira, ctx, true);
  assert.ok(r.ok);
  const now = r.ok ? r.value[0] : t;
  assert.equal(now.assignee, 'priya');
  assert.deepEqual(now.helpers, ['jon']);
  assert.equal(now.equal, undefined);
  assert.equal(now.state, 'paused', 'work in progress pauses until they carry on');
  assert.equal(r.ok && r.activity, 'handed #5 to Priya');
});

test('with no equal helper, the first helper takes over; with none left on the team, it goes free', () => {
  const r = assign([task({ helpers: ['jon', 'priya'] })], 5, null, amira, ctx, true);
  assert.equal(r.ok && r.value[0].assignee, 'jon');
  const gone = assign([task({ helpers: ['someone-who-left'] })], 5, null, amira, ctx, true);
  assert.equal(gone.ok && gone.value[0].assignee, null);
  assert.equal(gone.ok && gone.value[0].helpers, undefined);
});

test('a lead making it free with helpers still hands it on: take the helpers off first', () => {
  const lead = { login: 'jon', role: 'lead' as const };
  const t = task({ helpers: ['priya'] });
  assert.equal(assign([t], 5, null, lead, ctx, true).ok && assign([t], 5, null, lead, ctx, true).ok && (assign([t], 5, null, lead, ctx, true) as any).value[0].assignee, 'priya');
  const cleared = setHelpers([t], 5, { helpers: [], equal: [] }, lead, ctx, true);
  const free = assign(cleared.ok ? cleared.value : [], 5, null, lead, ctx, true);
  assert.equal(free.ok && free.value[0].assignee, null);
});

test('an equal helper can’t change the owner, hand it on, or make it free', () => {
  const t = task({ helpers: ['priya'], equal: ['priya'] });
  assert.equal(assign([t], 5, 'jon', priya, ctx).ok, false);
  assert.equal(assign([t], 5, null, priya, ctx, true).ok, false);
  assert.equal(assign([t], 5, 'priya', priya, ctx).ok, false, 'can’t take it over without a request');
});

test('asking a helper to take over: on accept they own it, the old owner leaves, the rest stay', () => {
  const t = task({ helpers: ['priya', 'jon'], equal: ['jon'] });
  const asked = assign([t], 5, 'priya', amira, ctx);
  assert.ok(asked.ok && asked.value[0].offer?.to === 'priya');
  const r = respondOffer(asked.ok ? asked.value : [], 5, true, priya, ctx);
  assert.ok(r.ok);
  const now = r.ok ? r.value[0] : t;
  assert.equal(now.assignee, 'priya');
  assert.deepEqual(now.helpers, ['jon']);
  assert.deepEqual(now.equal, ['jon']);
});

test('a helper who left the team stays listed until taken off, and can’t be added back', () => {
  const t = task({ helpers: ['someone-who-left', 'priya'] });
  assert.ok(setHelpers([t], 5, { helpers: ['someone-who-left'], equal: [] }, amira, ctx, true).ok, 'removing Priya keeps the former helper');
  assert.ok(setHelpers([t], 5, { helpers: ['priya'], equal: [] }, amira, ctx, true).ok, 'taking them off works');
  assert.equal(setHelpers([task()], 5, { helpers: ['someone-who-left'], equal: [] }, amira, ctx).ok, false);
  assert.equal(setHelpers([t], 5, { helpers: t.helpers!, equal: ['someone-who-left'] }, amira, ctx).ok && setHelpers([t], 5, { helpers: t.helpers!, equal: ['someone-who-left'] }, amira, ctx).unchanged, true, 'can’t be made equal');
});

test('nobody changes a done task’s people, not even leaving', () => {
  const t = task({ helpers: ['priya'], state: 'done' });
  assert.equal(setHelpers([t], 5, { helpers: [], equal: [] }, amira, ctx).ok, false);
  assert.equal(setHelpers([t], 5, { helpers: [], equal: [] }, priya, ctx).ok, false);
  assert.equal(assign([t], 5, null, amira, ctx).ok, false);
});

test('a member who isn’t on the task can’t change anything on it', () => {
  const t = task({ assignee: 'priya', helpers: ['amira'] });
  const jonMember = { login: 'jon', role: 'member' as const };
  const ctx2 = { ...ctx, team: ctx.team.map((m) => ({ ...m, role: 'member' as const })) };
  assert.equal(setHelpers([t], 5, { helpers: ['amira', 'jon'], equal: [] }, jonMember, ctx2).ok, false);
  assert.equal(setState([t], 5, 'doing', jonMember, ctx2).ok, false);
  assert.equal(editTask([t], 5, { title: 'x', body: '', checklist: [] }, jonMember, ctx2).ok, false);
  assert.equal(assign([t], 5, 'jon', jonMember, ctx2).ok, false);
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
  assert.equal(writeContent(body, 'Old text', 'New text', [{ text: 'a', done: true }, { text: 'b', done: false }]), '<!-- crew:with owner=amira -->\n<!-- crew:due 2026-12-10 -->\nNew text\n\n- [x] a\n- [ ] b');
  assert.equal(writeContent('Plain', 'Plain', '', []), '');
});

test('edit task: only the checklist changed, so its lines change in place', () => {
  const body = '**What:** search\n\n**Done when:**\n- [ ] one\n- [ ] two\n\n**Files:** `a.ts`';
  const text = '**What:** search\n\n**Done when:**\n\n\n**Files:** `a.ts`';
  assert.equal(writeContent(body, text, text, [{ text: 'one', done: true }, { text: 'two v2', done: false }, { text: 'three', done: false }]),
    '**What:** search\n\n**Done when:**\n- [x] one\n- [ ] two v2\n- [ ] three\n\n**Files:** `a.ts`');
  assert.equal(writeContent(body, text, text, [{ text: 'one', done: false }]), '**What:** search\n\n**Done when:**\n- [ ] one\n\n**Files:** `a.ts`');
  assert.equal(writeContent('Just words', 'Just words', 'Just words', [{ text: 'new', done: false }]), 'Just words\n\n- [ ] new');
});

test('edit task: new words put the steps back under Done when, and template comments survive', () => {
  const body = '<!-- crew:due 2026-12-10 -->\n<!-- fill this in -->\n**What:** x\n**Done when:**\n- [ ] one';
  const out = writeContent(body, '<!-- fill this in -->\n**What:** x\n**Done when:**', '<!-- fill this in -->\n**What:** y\n**Done when:**', [{ text: 'one', done: false }]);
  assert.equal(out, '<!-- crew:due 2026-12-10 -->\n<!-- fill this in -->\n**What:** y\n**Done when:**\n- [ ] one');
});

test('taking a helper off asks first, naming them; adding never asks', () => {
  const t = task({ helpers: ['priya', 'jon'] });
  const ask = setHelpers([t], 5, { helpers: ['jon'], equal: [] }, amira, ctx) as { confirmTitle: string; confirm: string };
  assert.equal(ask.confirmTitle, 'Take Priya off #5?');
  assert.match(ask.confirm, /Priya stops helping/);
  assert.ok(setHelpers([task()], 5, { helpers: ['priya'], equal: [] }, amira, ctx).ok, 'adding needs no confirm');
});

test('checklist steps can carry a description on the indented line under them', async () => {
  const { readChecklist, writeTick, stripChecklist } = await import('../../core/markers.ts');
  const { editTask } = await import('../../core/logic.ts');
  const body = 'Search\n\n- [ ] form\n  Two fields: from and to\n- [x] results\n- [ ] paging\n    with a\n    second line\n\nNotes after';
  assert.deepEqual(readChecklist(body), [{ text: 'form', done: false, note: 'Two fields: from and to' }, { text: 'results', done: true }, { text: 'paging', done: false, note: 'with a second line' }]);
  assert.equal(stripChecklist(body).replace(/\n+/g, '\n').trim(), 'Search\nNotes after', 'descriptions stay out of "What it is"');
  // Ticking changes only the tick: the description stays.
  assert.equal(writeTick(body, 0, true), body.replace('- [ ] form', '- [x] form'));
  // Same words, steps changed: add, change and remove descriptions where they are.
  const steps = [{ text: 'form', done: false }, { text: 'results', done: true, note: 'Ten per page' }, { text: 'paging', done: false, note: 'Next and back' }, { text: 'sort', done: false, note: 'By price' }];
  assert.equal(writeContent(body, 'Search', 'Search', steps), 'Search\n\n- [ ] form\n- [x] results\n  Ten per page\n- [ ] paging\n  Next and back\n- [ ] sort\n  By price\n\nNotes after');
  // Words changed: steps written fresh, with their descriptions.
  assert.equal(writeContent('Old', 'Old', 'New', [{ text: 'a', done: false, note: 'why\nit matters' }]), 'New\n\n- [ ] a\n  why it matters');
  // Read back what was written.
  assert.deepEqual(readChecklist(writeContent(body, 'Search', 'Search', steps)), steps);

  // Editing a task keeps a description, cleaned; too long is refused.
  const ctx = { config: { people: [{ login: 'amira', name: 'Amira' }], leads: ['amira'] } } as any;
  const actor = { login: 'amira', role: 'lead' } as const;
  const tasks = [{ number: 1, title: 'Search', assignee: 'amira', due: null, phase: 0, area: '', state: 'todo', body: 'Search', checklist: [{ text: 'form', done: false }] }] as any;
  const r = editTask(tasks, 1, { title: 'Search', body: 'Search', checklist: [{ text: 'form', done: false, note: '  Two\tfields ' }] }, actor as any, ctx);
  assert.ok(r.ok && !r.unchanged);
  assert.deepEqual((r as any).value[0].checklist, [{ text: 'form', done: false, note: 'Two fields' }]);
  const long = editTask(tasks, 1, { title: 'Search', body: 'Search', checklist: [{ text: 'form', done: false, note: 'x'.repeat(301) }] }, actor as any, ctx);
  assert.ok(!long.ok);
});
