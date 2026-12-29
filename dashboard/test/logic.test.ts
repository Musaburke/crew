import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, assign, can, cancelOffer, respondOffer, cleanTitle, createTask, historyText, isDate, phaseless, phaseStatus, planPhases, postNote, prGroup, awaitsMe, setDue, setLevel, levelRank, setPhase, undoChange, voidOffers, type Ctx, type Note, type PrLite, type Task } from '../../core/logic.ts';

const ctx: Ctx = {
  today: '2026-12-05',
  team: [
    { login: 'amira', name: 'Amira', role: 'member' },
    { login: 'jon', name: 'Jon', role: 'lead' },
    { login: 'priya', name: 'Priya', role: 'member' },
  ],
  phases: [
    { number: 1, title: 'Search works', due: '2026-12-09', goal: '' },
    { number: 2, title: 'Results', due: '2026-12-16', goal: '' },
  ],
};
const amira = { login: 'amira', role: 'member' as const };
const jon = { login: 'jon', role: 'lead' as const };
const priya = { login: 'priya', role: 'member' as const };
const T = (number: number, assignee: string | null, state: Task['state'] = 'todo', due: string | null = null, phase = 1): Task => ({ number, title: `Task ${number}`, assignee, due, phase, area: 'site', state });
const base = (): Task[] => [T(1, 'amira', 'doing', '2026-12-08'), T(2, 'priya', 'todo', '2026-12-03'), T(3, null), T(4, 'jon', 'done'), T(5, 'amira', 'todo', null, 2), T(6, 'jon', 'review')];
const ok = <T,>(r: { ok: boolean }): r is { ok: true; value: T; activity: string; warning?: string; unchanged?: boolean } => r.ok;

// ---- dates ----
test('isDate accepts only real strict dates', () => {
  for (const d of ['2026-12-05', '2028-02-29', '2026-01-31', '2026-12-31']) assert.equal(isDate(d), true, d);
  for (const d of ['2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-1-5', ' 2026-12-05', '2026-12-05T00:00', '', null, undefined, 20261205, 'yesterday']) assert.equal(isDate(d), false, String(d));
});
test('addDays crosses months and years', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

// ---- permissions ----
test('members cannot touch other people’s tasks', () => {
  const t = base();
  assert.equal(can(amira, 'assign', t[1], ctx, 'amira').ok, false);
  assert.equal(can(amira, 'setDue', t[1], ctx).ok, false);
  assert.match(can(amira, 'setDue', t[1], ctx).reason, /Priya/);
  assert.equal(can(amira, 'handoff', t[1], ctx).ok, false);
  assert.equal(can(amira, 'setPhase', t[0], ctx).ok, false);
  assert.equal(can(amira, 'editPlan', null, ctx).ok, false);
});
test('members can take free tasks, date and hand on their own', () => {
  const t = base();
  assert.equal(can(amira, 'take', t[2], ctx).ok, true);
  assert.equal(can(amira, 'assign', t[2], ctx, 'amira').ok, true);
  assert.equal(can(amira, 'assign', t[2], ctx, 'priya').ok, false, 'cannot give a free task to someone else');
  assert.equal(can(amira, 'setDue', t[0], ctx).ok, true);
  assert.equal(can(amira, 'handoff', t[0], ctx).ok, true);
  assert.equal(can(amira, 'setDue', t[2], ctx).ok, false, 'free task date is lead-only');
  assert.equal(can(amira, 'take', t[0], ctx).ok, false, 'already yours');
});
test('leads can do everything except change done tasks', () => {
  const t = base();
  for (const a of ['assign', 'take', 'handoff', 'setDue', 'setPhase', 'create', 'editPlan', 'postNote'] as const) assert.equal(can(jon, a, t[1], ctx, 'amira').ok, true, a);
  assert.equal(can(jon, 'setDue', t[3], ctx).ok, false);
  assert.equal(can(amira, 'postNote', t[3], ctx).ok, true, 'notes about done tasks are fine');
});
test('members create tasks only for themselves or nobody', () => {
  assert.equal(can(amira, 'create', null, ctx, null).ok, true);
  assert.equal(can(amira, 'create', null, ctx, 'amira').ok, true);
  assert.equal(can(amira, 'create', null, ctx, 'jon').ok, false);
});

// ---- assign ----
test('assign: taking a free task', () => {
  const t = base();
  const r = assign(t, 3, 'amira', amira, ctx);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value.find((x) => x.number === 3)!.assignee, 'amira');
  assert.equal(r.value.find((x) => x.number === 3)!.state, 'todo');
  assert.match(r.activity, /^took #3/);
  assert.equal(t[2].assignee, null, 'input not mutated');
});
test('assign: member blocked on someone else’s task, with a reason', () => {
  const r = assign(base(), 2, 'amira', amira, ctx);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /Priya/);
});
test('handoff: handing your own task only sends a request; it stays yours', () => {
  const t = base();
  const r = assign(t, 1, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(r));
  const task = r.value.find((x) => x.number === 1)!;
  assert.equal(task.assignee, 'amira', 'still Amira’s');
  assert.deepEqual(task.offer, { to: 'priya', from: 'amira', when: ctx.today });
  assert.equal(task.state, 'doing');
  assert.match(r.warning!, /until Priya accepts/);
  assert.equal(task.history?.at(-1)?.by, 'amira');
});
test('handoff: accept moves it and pauses work in progress', () => {
  const asked = assign(base(), 1, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(asked));
  const r = respondOffer(asked.value, 1, true, priya, ctx);
  assert.ok(ok<Task[]>(r));
  const task = r.value.find((x) => x.number === 1)!;
  assert.equal(task.assignee, 'priya');
  assert.equal(task.state, 'paused');
  assert.equal(task.offer, undefined);
  const h = task.history!.at(-1)!;
  assert.equal(h.by, 'priya');
  assert.equal(historyText(h, (l) => ctx.team.find((m) => m.login === l)!.name), 'took over #1 from Amira');
});
test('handoff: decline leaves it with the owner', () => {
  const asked = assign(base(), 1, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(asked));
  const r = respondOffer(asked.value, 1, false, priya, ctx);
  assert.ok(ok<Task[]>(r));
  const task = r.value.find((x) => x.number === 1)!;
  assert.equal(task.assignee, 'amira');
  assert.equal(task.offer, undefined);
});
test('handoff: only the person asked can answer; others get a reason', () => {
  const asked = assign(base(), 1, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(asked));
  assert.match((respondOffer(asked.value, 1, true, amira, ctx) as { error: string }).error, /Only Priya/);
  assert.match((respondOffer(asked.value, 1, true, jon, ctx) as { error: string }).error, /Only Priya/, 'not even a lead');
  assert.match((respondOffer(base(), 1, true, priya, ctx) as { error: string }).error, /no request/);
  assert.match((respondOffer(base(), 99, true, priya, ctx) as { error: string }).error, /no task/);
});
test('handoff: one request at a time; asking the same person again is a no-op', () => {
  const asked = assign(base(), 1, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(asked));
  const again = assign(asked.value, 1, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(again));
  assert.equal(again.unchanged, true);
  assert.match((assign(asked.value, 1, 'jon', amira, ctx) as { error: string }).error, /already asked Priya/);
});
test('handoff: sender or a lead can cancel; nobody else', () => {
  const asked = assign(base(), 1, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(asked));
  assert.equal(cancelOffer(asked.value, 1, priya, ctx).ok, false);
  const byLead = cancelOffer(asked.value, 1, jon, ctx);
  assert.ok(ok<Task[]>(byLead));
  assert.equal(byLead.value[0].offer, undefined);
  const bySender = cancelOffer(asked.value, 1, amira, ctx);
  assert.ok(ok<Task[]>(bySender));
  assert.match((cancelOffer(base(), 1, amira, ctx) as { error: string }).error, /no request/);
});
test('handoff: a lead assigning directly clears any pending request', () => {
  const asked = assign(base(), 1, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(asked));
  const r = assign(asked.value, 1, 'jon', jon, ctx, true);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value[0].assignee, 'jon');
  assert.equal(r.value[0].offer, undefined);
});
test('handoff: giving up your own in-progress task still asks first', () => {
  const r = assign(base(), 1, null, amira, ctx);
  assert.ok((r as { confirm?: string }).confirm);
});
test('assign: unassigning in-progress work needs a confirm', () => {
  const r = assign(base(), 6, null, jon, ctx);
  assert.ok((r as { confirm?: string }).confirm);
  const r2 = assign(base(), 6, null, jon, ctx, true);
  assert.ok(ok<Task[]>(r2));
  assert.equal(r2.value.find((x) => x.number === 6)!.state, 'paused');
});
test('assign: a lead moving someone’s todo task asks first, then keeps its state', () => {
  assert.match((assign(base(), 2, 'amira', jon, ctx) as { confirmTitle: string }).confirmTitle, /^Take #2 off/);
  const r = assign(base(), 2, 'amira', jon, ctx, true);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value.find((x) => x.number === 2)!.state, 'todo');
  assert.equal(r.activity, 'assigned #2 to Amira');
});
test('assign: same person is a no-op', () => {
  const t = base();
  const r = assign(t, 1, 'amira', amira, ctx);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.unchanged, true);
  assert.equal(r.value, t);
});
test('assign: errors for missing, done, unknown', () => {
  assert.match((assign(base(), 99, 'amira', jon, ctx) as { error: string }).error, /no task #99/);
  assert.match((assign(base(), 4, 'amira', jon, ctx) as { error: string }).error, /done/);
  assert.match((assign(base(), 3, 'mallory', jon, ctx) as { error: string }).error, /isn’t on this team/);
});
test('assign: lead taking over someone’s todo task reads naturally', () => {
  const r = assign(base(), 2, 'jon', jon, ctx, true);
  assert.ok(ok<Task[]>(r));
  assert.match(r.activity, /^took over #2/);
});

// ---- setDue ----
test('setDue: own task, valid date', () => {
  const r = setDue(base(), 1, '2026-12-07', amira, ctx);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value[0].due, '2026-12-07');
  assert.equal(r.warning, undefined);
});
test('setDue: rejects fake and partial dates (the Safari bug)', () => {
  for (const d of ['2026-02-30', '2026-12-', '', '12/08/2026']) assert.equal(setDue(base(), 1, d, amira, ctx).ok, false, d);
});
test('setDue: null clears', () => {
  const r = setDue(base(), 1, null, amira, ctx);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value[0].due, null);
});
test('setDue: warns on past and on after-phase dates', () => {
  const past = setDue(base(), 1, '2026-12-01', amira, ctx);
  assert.ok(ok<Task[]>(past));
  assert.match(past.warning!, /past/);
  const late = setDue(base(), 1, '2026-12-12', amira, ctx);
  assert.ok(ok<Task[]>(late));
  assert.match(late.warning!, /after/);
  const onDeadline = setDue(base(), 1, '2026-12-09', amira, ctx);
  assert.ok(ok<Task[]>(onDeadline));
  assert.equal(onDeadline.warning, undefined, 'the deadline day itself is fine');
});
test('setDue: blocked on others’ tasks and done tasks', () => {
  assert.equal(setDue(base(), 2, '2026-12-10', amira, ctx).ok, false);
  assert.equal(setDue(base(), 4, '2026-12-10', jon, ctx).ok, false);
  assert.equal(setDue(base(), 2, '2026-12-10', jon, ctx).ok, true);
});

// ---- setPhase ----
test('setPhase: lead only, phase must exist, warns on late date', () => {
  assert.equal(setPhase(base(), 1, 2, amira, ctx).ok, false);
  assert.equal(setPhase(base(), 1, 9, jon, ctx).ok, false);
  const r = setPhase([T(7, 'amira', 'todo', '2026-12-12', 2)], 7, 1, jon, ctx);
  assert.ok(ok<Task[]>(r));
  assert.match(r.warning!, /after/);
});

// ---- createTask ----
test('createTask: cleans the title and numbers after the highest', () => {
  const r = createTask(base(), { title: '  Fix\tthe\n  header \u0007 ', assignee: null, due: null, phase: 1 }, amira, ctx);
  assert.ok(ok<Task[]>(r));
  const t = r.value.at(-1)!;
  assert.equal(t.title, 'Fix the header');
  assert.equal(t.number, 7);
  assert.equal(t.state, 'todo');
  assert.equal(t.createdBy, 'amira');
});
test('createTask: first task in an empty list is #1', () => {
  const r = createTask([], { title: 'First', assignee: null, due: null, phase: 1 }, jon, ctx);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value[0].number, 1);
});
test('createTask: validation errors', () => {
  const bad = (input: Parameters<typeof createTask>[1], actor = jon) => (createTask(base(), input, actor, ctx) as { error?: string }).error;
  assert.match(bad({ title: '   ', assignee: null, due: null, phase: 1 })!, /title/);
  assert.match(bad({ title: 'x'.repeat(121), assignee: null, due: null, phase: 1 })!, /120/);
  assert.equal(createTask(base(), { title: 'x'.repeat(120), assignee: null, due: null, phase: 1 }, jon, ctx).ok, true, '120 is fine');
  assert.match(bad({ title: 'A', assignee: 'mallory', due: null, phase: 1 })!, /team/);
  assert.match(bad({ title: 'A', assignee: null, due: null, phase: 7 })!, /phase/);
  assert.match(bad({ title: 'A', assignee: null, due: '2026-02-31', phase: 1 })!, /real date/);
  assert.match(bad({ title: 'A', assignee: 'priya', due: null, phase: 1 }, amira)!, /Members/);
  assert.match(bad({ title: 42 as unknown as string, assignee: null, due: null, phase: 1 })!, /title/);
});
test('cleanTitle handles non-strings', () => {
  assert.equal(cleanTitle(undefined), '');
  assert.equal(cleanTitle('a  b'), 'a b');
});

// ---- notes ----
const notes: Note[] = [];
test('postNote: title from first line, body from the rest', () => {
  const r = postNote(notes, { text: '  Pull main\r\nI changed types.ts  ', to: 'jon', about: '#1' }, amira, base(), ctx);
  assert.ok(ok<Note[]>(r));
  assert.equal(r.value[0].title, 'Pull main');
  assert.equal(r.value[0].text, 'I changed types.ts');
  assert.equal(r.value[0].about, '#1');
});
test('postNote: long first line is cut with an ellipsis and kept in full in the body', () => {
  const long = 'a'.repeat(120);
  const r = postNote(notes, { text: long, to: 'all' }, amira, base(), ctx);
  assert.ok(ok<Note[]>(r));
  assert.equal(r.value[0].title.length, 90);
  assert.ok(r.value[0].title.endsWith('…'));
  assert.equal(r.value[0].text, long);
});
test('postNote: validation', () => {
  const err = (input: Parameters<typeof postNote>[1]) => (postNote(notes, input, amira, base(), ctx) as { error?: string }).error;
  assert.match(err({ text: '   ', to: 'all' })!, /Write/);
  assert.match(err({ text: 'x'.repeat(4001), to: 'all' })!, /4000/);
  assert.equal(postNote(notes, { text: 'x'.repeat(4000), to: 'all' }, amira, base(), ctx).ok, true);
  assert.match(err({ text: 'hi', to: 'mallory' })!, /Pick/);
  assert.match(err({ text: 'hi', to: 'amira' })!, /someone else/);
  assert.match(err({ text: 'hi', to: 'all', about: '#4' })!, /open/, 'done task');
  assert.match(err({ text: 'hi', to: 'all', about: '#99' })!, /open/);
  assert.match(err({ text: 'hi', to: 'all', about: 'drop table' })!, /open/);
});

// ---- phase status ----
test('phaseStatus covers every state', () => {
  const ph = ctx.phases[0];
  const today = ctx.today;
  assert.equal(phaseStatus(ph, [], today), 'No tasks');
  assert.equal(phaseStatus(ph, [T(1, 'a', 'done')], today), 'Done');
  assert.equal(phaseStatus(ph, [T(1, 'amira', 'doing')], '2026-12-10'), 'Late');
  assert.equal(phaseStatus(ph, [T(1, 'amira', 'doing')], '2026-12-09'), 'On track', 'due today is not late');
  assert.equal(phaseStatus(ph, [T(1, 'amira', 'doing', '2026-12-04')], today), 'At risk', 'overdue task');
  assert.equal(phaseStatus(ph, [T(1, null)], today), 'At risk', 'unassigned near deadline');
  assert.equal(phaseStatus(ph, [1, 2, 3, 4, 5, 6].map((n) => T(n, 'amira', 'doing')), ctx.today), 'At risk', 'more open tasks than days left');
  assert.equal(phaseStatus(ctx.phases[1], [T(1, 'amira', 'todo', null, 2)], today, '2026-12-09'), 'Not started');
});
test('phaseStatus: started work before the phase start is not "Not started"', () => {
  assert.equal(phaseStatus(ctx.phases[1], [T(1, 'amira', 'doing', null, 2)], ctx.today, '2026-12-09'), 'On track');
});

// ---- undo safety ----
test('no change ever mutates its input (undo = keep the old array)', () => {
  const t = base();
  const snapshot = JSON.stringify(t);
  assign(t, 3, 'amira', amira, ctx);
  assign(t, 1, 'priya', amira, ctx, true);
  respondOffer(t, 1, true, priya, ctx);
  setDue(t, 1, '2026-12-07', amira, ctx);
  setPhase(t, 1, 2, jon, ctx);
  createTask(t, { title: 'x', assignee: null, due: null, phase: 1 }, jon, ctx);
  assert.equal(JSON.stringify(t), snapshot);
});

// ---- 5 Dec audit ----
const name = (l: string) => ctx.team.find((m) => m.login === l)?.name || l;
test('audit 1: a lead handing on their own task is direct, not a request', () => {
  const t = [T(7, 'jon', 'todo')];
  const r = assign(t, 7, 'amira', jon, ctx);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value[0].assignee, 'amira');
  assert.equal(r.value[0].offer, undefined);
});
test('audit 2: accepting an out-of-date request is refused', () => {
  const asked = assign(base(), 1, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(asked));
  // A lead moved the task to Jon in the meantime (keeping the stale offer, as old data might).
  const moved = asked.value.map((x) => (x.number === 1 ? { ...x, assignee: 'jon' } : x));
  assert.match((respondOffer(moved, 1, true, priya, ctx) as { error: string }).error, /out of date/);
  // The sender left the team.
  const gone: Ctx = { ...ctx, team: ctx.team.filter((m) => m.login !== 'amira') };
  assert.match((respondOffer(asked.value, 1, true, priya, gone) as { error: string }).error, /out of date/);
  assert.equal(voidOffers(asked.value, gone)[0].offer, undefined, 'void requests are dropped');
});
test('audit 3: handing on a task in review with a PR keeps it in review', () => {
  const t = [{ ...T(8, 'amira', 'review'), pr: 30 }];
  const asked = assign(t, 8, 'priya', amira, ctx);
  assert.ok(ok<Task[]>(asked));
  const r = respondOffer(asked.value, 8, true, priya, ctx);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value[0].state, 'review');
  const lead = assign([{ ...T(9, 'amira', 'doing') }], 9, 'priya', jon, ctx, true);
  assert.ok(ok<Task[]>(lead));
  assert.equal(lead.value[0].state, 'paused', 'doing still pauses');
});
test('audit 4: a new task warns about the phase deadline', () => {
  const r = createTask(base(), { title: 'Late one', assignee: null, due: '2026-12-12', phase: 1 }, jon, ctx);
  assert.ok(ok<Task[]>(r));
  assert.match(r.warning!, /after the “Search works” deadline/);
});
test('audit 5: notes can be about a branch that exists', () => {
  const tasks = [{ ...T(1, 'amira', 'doing'), branch: 'amira/1-x' }];
  const r = postNote([], { text: 'Rebased', to: 'all', about: 'branch:amira/1-x' }, jon, tasks, ctx);
  assert.ok(ok<Note[]>(r));
  assert.match((postNote([], { text: 'x', to: 'all', about: 'branch:nope' }, jon, tasks, ctx) as { error: string }).error, /branch/);
});
test('audit 6: tasks in a deleted phase are found, and phase status ignores them', () => {
  const t = [T(1, 'amira', 'doing', null, 1), T(2, 'amira', 'todo', null, 9)];
  assert.deepEqual(phaseless(t, ctx.phases).map((x) => x.number), [2]);
  assert.notEqual(phaseStatus(ctx.phases[0], t, ctx.today), 'No tasks');
});
test('audit 7: a former member shows as one; only a lead can reassign their task', () => {
  const t = [T(1, 'olu', 'doing')];
  assert.match(can(amira, 'assign', t[0], ctx, 'amira').reason, /olu \(former member\)/);
  const r = assign(t, 1, 'amira', jon, ctx, true);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value[0].assignee, 'amira');
});
test('audit 30/52: undo is a second change, refused if the task moved on, and adds a history line', () => {
  const before = base();
  const r = setDue(before, 1, '2026-12-07', amira, ctx);
  assert.ok(ok<Task[]>(r));
  const u = undoChange(r.value, before, r.value, amira, ctx, r.activity);
  assert.ok(ok<Task[]>(u));
  const t1 = u.value.find((x) => x.number === 1)!;
  assert.equal(t1.due, '2026-12-08');
  assert.match(t1.history!.at(-1)!.text, /^undid: set #1 due/);
  assert.equal(t1.history!.length, r.value.find((x) => x.number === 1)!.history!.length + 1, 'nothing erased');
  // Someone changed it after: undo refuses and overwrites nothing.
  const later = setDue(r.value, 1, '2026-12-09', jon, ctx);
  assert.ok(ok<Task[]>(later));
  assert.match((undoChange(later.value, before, r.value, amira, ctx, r.activity) as { error: string }).error, /changed since/);
  // A teammate's change to another task in between survives the undo.
  const other = setDue(r.value, 5, '2026-12-10', amira, ctx);
  assert.ok(ok<Task[]>(other));
  const u2 = undoChange(other.value, before, r.value, amira, ctx, r.activity);
  assert.ok(ok<Task[]>(u2));
  assert.equal(u2.value.find((x) => x.number === 5)!.due, '2026-12-10');
  // Undoing a new task removes it again.
  const made = createTask(before, { title: 'New', assignee: null, due: null, phase: 1 }, jon, ctx);
  assert.ok(ok<Task[]>(made));
  const gone = undoChange(made.value, before, made.value, jon, ctx, made.activity);
  assert.ok(ok<Task[]>(gone));
  assert.equal(gone.value.length, before.length);
});
test('audit 50: history keeps names out of the words, so two-word names and renames show right', () => {
  const team: Ctx = { ...ctx, team: [...ctx.team, { login: 'ma', name: 'Mary Ann', role: 'member' }] };
  const r = assign([T(1, 'jon', 'todo')], 1, 'ma', jon, team);
  assert.ok(ok<Task[]>(r));
  const h = r.value[0].history!.at(-1)!;
  assert.equal(h.by, 'jon');
  assert.equal(historyText(h, (l) => team.team.find((m) => m.login === l)!.name), 'assigned #1 to Mary Ann');
  assert.equal(historyText(h, () => 'Mia'), 'assigned #1 to Mia', 'a rename shows the new name');
});
test('audit 51: history lines carry a time when one is given', () => {
  const r = setDue(base(), 1, '2026-12-07', amira, { ...ctx, now: '2026-12-05T14:32:00.000Z' });
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value[0].history!.at(-1)!.when, '2026-12-05T14:32:00.000Z');
});
test('audit 48: every PR lands in exactly one group', () => {
  const all: PrLite[] = [];
  for (const draft of [true, false]) for (const checks of ['passing', 'running', 'failing'] as const) for (const review of ['approved', 'waiting', 'changes'] as const) for (const reviewer of [null, 'amira', 'jon'])
    all.push({ number: all.length + 1, draft, checks, review, reviewer });
  const groups = all.map((p) => prGroup(p, 'amira'));
  assert.equal(groups.length, all.length);
  assert.equal(prGroup({ number: 1, draft: false, checks: 'failing', review: 'approved', reviewer: null }, 'amira'), 'approvedNotGreen');
  assert.equal(prGroup({ number: 1, draft: false, checks: 'running', review: 'approved', reviewer: 'jon' }, 'amira'), 'approvedNotGreen');
  assert.equal(prGroup({ number: 1, draft: false, checks: 'passing', review: 'approved', reviewer: null }, 'amira'), 'ready');
});
test('audit 53: phases out of order are sorted and each gets a start', () => {
  const p = planPhases([{ number: 2, title: 'B', due: '2026-12-16', goal: '' }, { number: 1, title: 'A', due: '2026-12-09', goal: '' }, { number: 3, title: 'C', due: '2026-12-09', goal: '' }]);
  assert.deepEqual(p.map((x) => x.number), [1, 3, 2]);
  assert.equal(p[0].start, '2026-11-30');
  assert.equal(p[1].start, '2026-12-09');
  assert.equal(p[2].start, '2026-12-09');
});

// ---- round B ----
import { checkProfile, deleteNote, isFolded, markRead, setState, tick } from '../../core/logic.ts';
const withList = (t: Task, done: boolean[]): Task => ({ ...t, checklist: done.map((d, i) => ({ text: `item ${i}`, done: d })) });

test('setState: owner or lead; done asks when items are left; only a lead reopens', () => {
  const ts = [withList(T(1, 'amira', 'doing'), [true, false]), T(2, 'priya'), T(3, 'amira', 'done')];
  assert.equal(setState(ts, 2, 'doing', amira, ctx).ok, false, 'not hers');
  const r = setState(ts, 1, 'done', amira, ctx);
  assert.ok(!r.ok && r.confirm && /1 checklist item is not ticked/.test(r.confirm));
  const d = setState(ts, 1, 'done', amira, ctx, true);
  assert.ok(ok<Task[]>(d) && d.value[0].state === 'done' && d.activity === 'marked #1 done');
  assert.equal(setState(ts, 3, 'doing', amira, ctx).ok, false);
  assert.match((setState(ts, 3, 'doing', amira, ctx) as { error: string }).error, /Only a lead can reopen/);
  const re = setState(ts, 3, 'todo', jon, ctx);
  assert.ok(ok<Task[]>(re) && re.activity === 'reopened #3' && re.value[2].closedAt === undefined);
  assert.equal(setState(ts, 1, 'blocked' as Task['state'], jon, ctx).ok, false);
  const all = setState([withList(T(1, 'amira', 'doing'), [true])], 1, 'done', amira, ctx);
  assert.equal(all.ok, true, 'all ticked: no confirm');
});

test('tick: one item, owner or lead, never on done tasks', () => {
  const ts = [withList(T(1, 'amira', 'doing'), [false, false]), withList(T(2, 'priya'), [false]), withList(T(3, 'amira', 'done'), [false])];
  const r = tick(ts, 1, 1, true, amira, ctx);
  assert.ok(ok<Task[]>(r));
  assert.deepEqual(r.value[0].checklist!.map((i) => i.done), [false, true]);
  assert.equal(ts[0].checklist![1].done, false, 'input untouched');
  assert.equal(tick(ts, 2, 0, true, amira, ctx).ok, false);
  assert.equal(tick(ts, 2, 0, true, jon, ctx).ok, true);
  assert.equal(tick(ts, 3, 0, true, jon, ctx).ok, false);
  assert.equal(tick(ts, 1, 9, true, amira, ctx).ok, false);
  assert.equal((tick(ts, 1, 0, false, amira, ctx) as { unchanged?: boolean }).unchanged, true);
});

const N = (id: string, who: string, to = 'all', o: Partial<Note> = {}): Note => ({ id, kind: 'note', who, to, title: id, text: '', ago: 5, ...o });

test('replies: one level, to everyone else in the conversation', () => {
  const notes = [N('1', 'jon', 'amira', { about: '#1' }), N('2', 'amira', 'jon', { replyTo: '1' })];
  const r = postNote(notes, { text: 'ok', to: 'all', replyTo: '2' }, priya, base(), ctx);
  assert.ok(ok<Note[]>(r));
  assert.deepEqual([r.value[0].replyTo, r.value[0].to, r.value[0].about], ['1', 'jon,amira', '#1'], 'a reply to a reply joins the first note, to both people in it');
  const own = postNote(notes, { text: 'and', to: 'all', replyTo: '1' }, jon, base(), ctx);
  assert.ok(ok<Note[]>(own) && own.value[0].to === 'amira');
  assert.equal(postNote(notes, { text: 'x', to: 'all', replyTo: '9' }, jon, base(), ctx).ok, false);
  const gone = [N('1', 'jon', 'all', { deleted: true })];
  assert.match((postNote(gone, { text: 'x', to: 'all', replyTo: '1' }, amira, base(), ctx) as { error: string }).error, /deleted/);
});

test('deleteNote: author or lead; it stays as a placeholder', () => {
  const notes = [N('1', 'amira'), N('2', 'priya')];
  assert.equal(deleteNote(notes, '2', amira, ctx).ok, false);
  const r = deleteNote(notes, '2', jon, ctx);
  assert.ok(ok<Note[]>(r) && r.value[1].deleted && r.value[1].deletedBy === 'jon' && r.value[1].title === '' && r.activity === 'deleted Priya’s note');
  assert.ok(ok<Note[]>(deleteNote(notes, '1', amira, ctx)));
});

test('markRead: for yourself only, never on your own note', () => {
  const notes = [N('1', 'jon', 'amira'), N('2', 'amira')];
  const r = markRead(notes, '1', true, amira);
  assert.ok(ok<Note[]>(r) && r.value[0].readBy!.includes('amira'));
  assert.ok(ok<Note[]>(markRead(r.value, '1', false, amira)) );
  assert.equal(markRead(notes, '2', true, amira).ok, false);
});

test('respond: a decline keeps an optional reason (≤280) for the sender', () => {
  const ts = [{ ...T(1, 'amira', 'doing'), offer: { to: 'priya', from: 'amira', when: '2026-12-04' } }];
  const r = respondOffer(ts, 1, false, priya, ctx, '  busy with #2 ');
  assert.ok(ok<Task[]>(r));
  assert.deepEqual([r.value[0].declined!.reason, r.value[0].declined!.from, r.value[0].offer], ['busy with #2', 'amira', undefined]);
  assert.equal(respondOffer(ts, 1, false, priya, ctx, 'x'.repeat(281)).ok, false);
});

test('profile: a name of 1–40 and a real colour', () => {
  assert.ok(checkProfile({ name: ' Amira  K ', colour: '#AABBCC' }).ok);
  assert.equal(checkProfile({ name: '', colour: null }).ok, false);
  assert.equal(checkProfile({ name: 'x'.repeat(41), colour: null }).ok, false);
  assert.equal(checkProfile({ name: 'A', colour: 'url(x)' }).ok, false);
});

test('notes about a task done 7+ days ago fold into it', () => {
  const ts = [{ ...T(1, 'amira', 'done'), closedAt: '2026-11-27T10:00:00Z' }, { ...T(2, 'amira', 'done'), closedAt: '2026-12-01T10:00:00Z' }];
  assert.equal(isFolded(N('a', 'jon', 'all', { about: '#1' }), ts, ctx.today), true);
  assert.equal(isFolded(N('b', 'jon', 'all', { about: '#2' }), ts, ctx.today), false);
  assert.equal(isFolded(N('c', 'jon'), ts, ctx.today), false);
});


test('setLevel: the owner or a lead sets how urgent a task is; Normal clears it', () => {
  const r = setLevel(base(), 1, 'urgent', amira, ctx);
  assert.ok(ok<Task[]>(r));
  assert.equal(r.value.find((t) => t.number === 1)!.level, 'urgent');
  assert.equal(r.activity, 'set #1 to urgent');
  const back = setLevel(r.value, 1, null, amira, ctx);
  assert.ok(ok<Task[]>(back));
  assert.equal('level' in back.value.find((t) => t.number === 1)!, false, 'Normal leaves no level behind');
  assert.equal(back.activity, 'set #1 to normal');
  assert.equal((setLevel(r.value, 1, 'urgent', amira, ctx) as { unchanged?: boolean }).unchanged, true);
});

test('setLevel: members can’t change someone else’s or a free task; leads can; done tasks are fixed', () => {
  assert.match((setLevel(base(), 2, 'high', amira, ctx) as { error: string }).error, /Only .* or a lead can change how urgent/);
  assert.match((setLevel(base(), 3, 'high', amira, ctx) as { error: string }).error, /Only a lead can set how urgent a free task is/);
  assert.equal(setLevel(base(), 3, 'high', jon, ctx).ok, true);
  assert.equal(setLevel(base(), 4, 'high', jon, ctx).ok, false);
  assert.equal(setLevel(base(), 1, 'extreme' as never, amira, ctx).ok, false);
});

test('levelRank: urgent, high, normal, low', () => {
  assert.deepEqual(['low', null, 'urgent', 'high'].sort((a, b) => levelRank(a as never) - levelRank(b as never)), ['urgent', 'high', null, 'low']);
});

test('a review waits on everyone asked, not only the first, and not on a draft', () => {
  const pr = { draft: false, reviewer: 'jon', reviewers: ['jon', 'amira'] };
  assert.equal(awaitsMe(pr, 'amira'), true);
  assert.equal(awaitsMe(pr, 'priya'), false);
  assert.equal(awaitsMe({ ...pr, draft: true }, 'amira'), false);
  assert.equal(awaitsMe({ draft: false, reviewer: 'amira' }, 'amira'), true);
});
