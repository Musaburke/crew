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
