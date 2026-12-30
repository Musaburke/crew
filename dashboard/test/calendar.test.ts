import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayOf, happened, levelOf, weekday } from '../src/calendar.ts';

const task = (number: number, more: object) => ({ number, title: `T${number}`, assignee: 'amira', due: null, phase: 1, area: '', state: 'doing', ...more }) as any;
const run = (more: object) => happened({ tasks: [], notes: [], donePrs: [], activity: [], oldTasks: [], today: '2026-12-05', now: Date.parse('2026-12-05T12:00:00'), name: (l) => l, ...more });

test('finished work counts once: a merged PR for a finished task is left out', () => {
  const out = run({
    tasks: [task(3, { state: 'done', history: [{ when: '2026-12-04', text: 'marked #3 done', by: 'jon' }] })],
    donePrs: [{ number: 9, title: 'x', by: 'amira', merged: true, when: '2026-12-04', task: 3 }, { number: 10, title: 'y', by: 'jon', merged: true, when: '2026-12-04' }],
  });
  assert.deepEqual(out.filter((h) => h.done).map((h) => h.text), ['Finished #3 T3', 'Merged PR #10 y']);
  assert.deepEqual(out[0].who, ['amira'], 'it belongs to whoever did the task, not whoever closed it');
});
test('a reopened task is an update, not finished work', () => {
  const out = run({ tasks: [task(3, { history: [{ when: '2026-12-03', text: 'marked #3 done', by: 'jon' }, { when: '2026-12-04', text: 'reopened #3', by: 'jon' }] })] });
  assert.equal(out.length, 2);
  assert.ok(out.every((h) => !h.done));
});
test('a PR closed without merging is not finished work', () => {
  assert.equal(run({ donePrs: [{ number: 9, title: 'x', by: 'a', merged: false, when: '2026-12-04' }] })[0].done, false);
});
test('the scale is fixed: finished work sets it, updates never add up', () => {
  const h = (done: boolean) => ({ day: '', who: [], text: '', done });
  assert.equal(levelOf([]), 0);
  assert.equal(levelOf(Array(50).fill(h(false))), 1);
  assert.equal(levelOf([h(true), h(false)]), 2);
  assert.equal(levelOf([h(true), h(true)]), 3);
});
test('days: Monday is 0, plain dates stay put, a clock ahead still means today', () => {
  assert.equal(weekday('2026-11-30'), 0);
  assert.equal(weekday('2026-12-06'), 6);
  assert.equal(dayOf('2026-12-01'), '2026-12-01');
  assert.equal(run({ oldTasks: [{ number: 1, title: 'a', who: [], when: '2026-12-06' }] })[0].day, '2026-12-05');
});
