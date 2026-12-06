// Every change a person can make in the dashboard, by name. The page runs it on what it shows (instant answer,
// confirm boxes); the server runs the same one again on fresh GitHub data before writing anything.
import { assign, cancelOffer, createPhase, createTask, postNote, respondOffer, setDue, setPhase, type Actor, type Change, type Ctx, type Note, type Phase, type Task } from './logic';

export type ActionInput =
  | { name: 'assign'; n: number; to: string | null }
  | { name: 'respond'; n: number; accept: boolean }
  | { name: 'cancelOffer'; n: number }
  | { name: 'setDue'; n: number; due: string | null }
  | { name: 'setPhase'; n: number; phase: number }
  | { name: 'createTask'; title: string; assignee: string | null; due: string | null; phase: number }
  | { name: 'postNote'; text: string; to: string; about?: string }
  | { name: 'createPhase'; title: string; due: string; goal: string };
export type ActionName = ActionInput['name'];

export interface Board { tasks: Task[]; notes: Note[]; phases: Phase[] }
export type Result = Change<Board>;

const onTasks = (b: Board, r: Change<Task[]>): Result => (r.ok ? { ...r, value: { ...b, tasks: r.value } } : r);

/** Run one action on a board. Never changes the input. */
export function runAction(a: ActionInput, b: Board, actor: Actor, ctx: Ctx, confirmed = false): Result {
  switch (a.name) {
    case 'assign': return onTasks(b, assign(b.tasks, a.n, a.to, actor, ctx, confirmed));
    case 'respond': return onTasks(b, respondOffer(b.tasks, a.n, a.accept, actor, ctx));
    case 'cancelOffer': return onTasks(b, cancelOffer(b.tasks, a.n, actor, ctx));
    case 'setDue': return onTasks(b, setDue(b.tasks, a.n, a.due, actor, ctx));
    case 'setPhase': return onTasks(b, setPhase(b.tasks, a.n, a.phase, actor, ctx));
    case 'createTask': return onTasks(b, createTask(b.tasks, { title: a.title, assignee: a.assignee, due: a.due, phase: a.phase }, actor, ctx));
    case 'postNote': {
      const r = postNote(b.notes, { text: a.text, to: a.to, about: a.about }, actor, b.tasks, ctx);
      return r.ok ? { ...r, value: { ...b, notes: r.value } } : r;
    }
    case 'createPhase': {
      const r = createPhase(b.phases, { title: a.title, due: a.due, goal: a.goal }, actor, { ...ctx, phases: b.phases });
      return r.ok ? { ...r, value: { ...b, phases: r.value } } : r;
    }
  }
}

/** Only these shapes are accepted from a page: anything else is refused before any rule runs. */
export function parseAction(x: unknown): ActionInput | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : null);
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : null);
  const who = (v: unknown) => (v === null ? null : typeof v === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(v) ? v : undefined);
  const date = (v: unknown) => (v === null ? null : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const n = num(o.n);
  switch (o.name) {
    case 'assign': { const to = who(o.to); return n !== null && to !== undefined ? { name: 'assign', n, to } : null; }
    case 'respond': return n !== null && typeof o.accept === 'boolean' ? { name: 'respond', n, accept: o.accept } : null;
    case 'cancelOffer': return n !== null ? { name: 'cancelOffer', n } : null;
    case 'setDue': { const due = date(o.due); return n !== null && due !== undefined ? { name: 'setDue', n, due } : null; }
    case 'setPhase': { const phase = num(o.phase); return n !== null && phase !== null ? { name: 'setPhase', n, phase } : null; }
    case 'createTask': {
      const title = str(o.title, 400), assignee = who(o.assignee), due = date(o.due), phase = num(o.phase);
      return title !== null && assignee !== undefined && due !== undefined && phase !== null ? { name: 'createTask', title, assignee, due, phase } : null;
    }
    case 'postNote': {
      const text = str(o.text, 8000), to = str(o.to, 39), about = o.about === undefined ? undefined : str(o.about, 300);
      return text !== null && to !== null && about !== null ? { name: 'postNote', text, to, ...(about ? { about } : {}) } : null;
    }
    case 'createPhase': {
      const title = str(o.title, 400), due = date(o.due), goal = str(o.goal ?? '', 1000);
      return title !== null && typeof due === 'string' && goal !== null ? { name: 'createPhase', title, due, goal } : null;
    }
  }
  return null;
}
