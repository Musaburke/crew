// The written project plan (docs/plan.md): who may change it. What the server sends to GitHub is in plugin/test/dashboard.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setPlanDoc, PLAN_MAX, type Ctx } from '../../core/logic.ts';

const ctx: Ctx = {
  today: '2026-12-05',
  team: [{ login: 'amira', name: 'Amira', role: 'member' }, { login: 'jon', name: 'Jon', role: 'lead' }],
  phases: [],
};
const jon = { login: 'jon', role: 'lead' as const };
const amira = { login: 'amira', role: 'member' as const };

test('only a lead can change the plan', () => {
  const r = setPlanDoc('', '# Plan', amira, ctx);
  assert.equal(r.ok, false);
  const l = setPlanDoc('', '# Plan', jon, ctx);
  assert.ok(l.ok);
  assert.equal(l.ok && l.value, '# Plan\n');
  assert.equal(l.ok && l.activity, 'changed the project plan');
});

test('the plan is tidied, capped, and an unchanged save does nothing', () => {
  const r = setPlanDoc('# Plan\n', '# Plan\r\n\n  ', jon, ctx);
  assert.ok(r.ok && r.unchanged);
  assert.equal(setPlanDoc('', 'x'.repeat(PLAN_MAX + 1), jon, ctx).ok, false);
  assert.equal(setPlanDoc('', 42, jon, ctx).ok, false);
});

test('a save based on an older plan is refused, so a teammate’s change is never overwritten', () => {
  const r = setPlanDoc('# Theirs\n', '# Mine', jon, ctx, '# Before\n');
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.error || '', /changed the plan while you were editing/);
  assert.ok(setPlanDoc('# Before\n', '# Mine', jon, ctx, '# Before').ok);
});

test('plan history diff marks added and removed lines', async () => {
  const { diffLines } = await import('../../core/diff.ts');
  assert.deepEqual(diffLines('a\nb\nc', 'a\nx\nc').map((l) => l.kind + l.text), ['samea', 'delb', 'addx', 'samec']);
  assert.deepEqual(diffLines('', 'a').map((l) => l.kind), ['add']);
  assert.deepEqual(diffLines('a', ''), [{ kind: 'del', text: 'a' }]);
});

// ---- phases: rename, move, remove (leads only) ----
import { editPhase, removePhase, type Phase, type Task } from '../../core/logic.ts';

const phases: Phase[] = [{ number: 1, title: 'Search works', due: '2026-12-09', goal: 'Real prices' }, { number: 2, title: 'Launch', due: '2026-12-20', goal: '' }];
const tasks: Task[] = [
  { number: 9, title: 'Picker', assignee: 'amira', due: null, phase: 1, area: '', state: 'doing' },
  { number: 10, title: 'Form', assignee: 'jon', due: null, phase: 2, area: '', state: 'todo' },
];

test('a member can’t rename or remove a phase', () => {
  assert.equal(editPhase(phases, 1, { title: 'X', due: '2026-12-09', goal: '' }, amira, ctx).ok, false);
  assert.equal(removePhase(phases, tasks, 1, amira, ctx, true).ok, false);
});

test('a lead renames a phase; same checks as adding one', () => {
  const r = editPhase(phases, 1, { title: 'Search is live', due: '2026-12-10', goal: 'Real prices' }, jon, ctx);
  assert.ok(r.ok);
  assert.equal(r.ok && r.value[0].title, 'Search is live');
  assert.equal(r.ok && r.activity, 'renamed the phase Search works to Search is live');
  assert.equal(editPhase(phases, 1, { title: 'launch', due: '2026-12-10', goal: '' }, jon, ctx).ok, false, 'no two phases with one name');
  assert.equal(editPhase(phases, 1, { title: '', due: '2026-12-10', goal: '' }, jon, ctx).ok, false);
  assert.equal(editPhase(phases, 1, { title: 'A', due: '2026-02-30', goal: '' }, jon, ctx).ok, false);
  assert.equal(editPhase(phases, 7, { title: 'A', due: '2026-12-10', goal: '' }, jon, ctx).ok, false);
  const same = editPhase(phases, 1, { title: 'Search works', due: '2026-12-09', goal: 'Real prices' }, jon, ctx);
  assert.ok(same.ok && same.unchanged);
});

test('removing a phase asks first, then leaves its tasks with no phase', () => {
  const ask = removePhase(phases, tasks, 1, jon, ctx);
  assert.equal(ask.ok, false);
  assert.match((!ask.ok && ask.confirm) || '', /task stays, with no phase/);
  const r = removePhase(phases, tasks, 1, jon, ctx, true);
  assert.ok(r.ok);
  assert.deepEqual(r.ok && r.value.phases.map((p) => p.number), [2]);
  assert.equal(r.ok && r.value.tasks.find((t) => t.number === 9)!.phase, 0);
  assert.equal(r.ok && r.value.tasks.find((t) => t.number === 10)!.phase, 2);
});
