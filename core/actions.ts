// Every change a person can make in the dashboard, by name. The page runs it on what it shows (instant answer,
// confirm boxes); the server runs the same one again on fresh GitHub data before writing anything.
import { mergeRelease, assign, cancelOffer, react, checkProfile, createPhase, createTask, deleteNote, editPhase, removePhase, markRead, postNote, respondOffer, setDue, setLevel, LEVELS, type Level, editTask, setHelpers, setPhase, setPlanDoc, setState, STATES, tick, setSettings, CHECK_RULES, REVIEW_MODES, goLive, addIdea, backIdea, makeTask, dropIdea, type Idea, type Release, type Settings, type Actor, type Change, type Ctx, type Note, type Phase, type Task, type TaskState } from './logic';

export type ActionInput =
  | { name: 'assign'; n: number; to: string | null }
  | { name: 'respond'; n: number; accept: boolean; reason?: string }
  | { name: 'cancelOffer'; n: number }
  | { name: 'setDue'; n: number; due: string | null }
  | { name: 'setLevel'; n: number; level: Level | null }
  | { name: 'setPhase'; n: number; phase: number }
  | { name: 'createTask'; title: string; assignee: string | null; due: string | null; phase: number; body?: string; checklist?: string[]; helpers?: string[] }
  | { name: 'postNote'; text: string; to: string; about?: string; replyTo?: string }
  | { name: 'createPhase'; title: string; due: string; goal: string }
  /** n is the phase's milestone number. base: the phase as it was when the edit started. */
  | { name: 'editPhase'; n: number; title: string; due: string; goal: string; base?: { title: string; due: string; goal: string } }
  | { name: 'removePhase'; n: number }
  | { name: 'setState'; n: number; state: TaskState }
  | { name: 'tick'; n: number; index: number; done: boolean }
  | { name: 'editTask'; n: number; title: string; body: string; checklist: { text: string; done: boolean; note?: string }[] }
  /** Everyone working on the task besides its owner, and which of them are equal to the owner. */
  | { name: 'setHelpers'; n: number; helpers: string[]; equal: string[] }
  | { name: 'deleteNote'; id: string }
  | { name: 'markRead'; id: string; read: boolean }
  | { name: 'react'; id: string; on: boolean }
  | { name: 'setProfile'; display: string; colour: string | null }
  /** base: the plan as it was when the edit started, so a teammate's change in between is never overwritten. */
  | { name: 'setPlan'; text: string; base?: string }
  /** Team settings in crew.json; a lead only. base: the settings the page showed. */
  | { name: 'setSettings'; settings: Settings; base?: Settings }
  /** crew's own repo only: a lead puts a new crew version live (or first opens the PR that sets it). */
  | { name: 'goLive'; version: string; only?: 'publish' }
  /** crew's own repo only: a lead merges the version PR that Go live opened (and nothing else). */
  | { name: 'mergeRelease'; pr: number }
  /** Ideas: anyone on the team adds and backs one; a lead makes it a task (the same issue) or closes it. */
  | { name: 'addIdea'; title: string; body?: string }
  | { name: 'backIdea'; n: number; on: boolean }
  | { name: 'makeTask'; n: number; title: string; assignee: string | null; due: string | null; phase: number; body?: string }
  | { name: 'dropIdea'; n: number; reason?: string };
export type ActionName = ActionInput['name'];

export interface Board { tasks: Task[]; notes: Note[]; phases: Phase[]; ideas?: Idea[]; planDoc?: string; settings?: Settings; release?: Release }
export type Result = Change<Board>;

const onTasks = (b: Board, r: Change<Task[]>): Result => (r.ok ? { ...r, value: { ...b, tasks: r.value } } : r);
const onNotes = (b: Board, r: Change<Note[]>): Result => (r.ok ? { ...r, value: { ...b, notes: r.value } } : r);
/** Actions about one task carry its number; the server checks that issue's version before writing. */
export const taskOf = (a: ActionInput): number | null => ('n' in a && a.name !== 'editPhase' && a.name !== 'removePhase' ? a.n : null);

/** Run one action on a board. Never changes the input. */
export function runAction(a: ActionInput, b: Board, actor: Actor, ctx: Ctx, confirmed = false): Result {
  switch (a.name) {
    case 'assign': return onTasks(b, assign(b.tasks, a.n, a.to, actor, ctx, confirmed));
    case 'respond': return onTasks(b, respondOffer(b.tasks, a.n, a.accept, actor, ctx, a.reason));
    case 'cancelOffer': return onTasks(b, cancelOffer(b.tasks, a.n, actor, ctx));
    case 'setDue': return onTasks(b, setDue(b.tasks, a.n, a.due, actor, ctx));
    case 'setLevel': return onTasks(b, setLevel(b.tasks, a.n, a.level, actor, ctx));
    case 'setPhase': return onTasks(b, setPhase(b.tasks, a.n, a.phase, actor, ctx));
    case 'createTask': return onTasks(b, createTask(b.tasks, { title: a.title, assignee: a.assignee, due: a.due, phase: a.phase, body: a.body, checklist: a.checklist, helpers: a.helpers }, actor, ctx));
    case 'postNote': return onNotes(b, postNote(b.notes, { text: a.text, to: a.to, about: a.about, replyTo: a.replyTo }, actor, b.tasks, ctx));
    case 'setState': return onTasks(b, setState(b.tasks, a.n, a.state, actor, ctx, confirmed));
    case 'tick': return onTasks(b, tick(b.tasks, a.n, a.index, a.done, actor, ctx));
    case 'editTask': return onTasks(b, editTask(b.tasks, a.n, { title: a.title, body: a.body, checklist: a.checklist }, actor, ctx));
    case 'setHelpers': return onTasks(b, setHelpers(b.tasks, a.n, { helpers: a.helpers, equal: a.equal }, actor, ctx, confirmed));
    case 'deleteNote': return onNotes(b, deleteNote(b.notes, a.id, actor, ctx));
    case 'markRead': return onNotes(b, markRead(b.notes, a.id, a.read, actor));
    case 'react': {
      if (!ctx.team.some((m) => m.login === actor.login)) return { ok: false, error: 'Only people on the team can react to notes.' };
      return onNotes(b, react(b.notes, a.id, a.on, actor));
    }
    case 'setProfile': {
      if (!ctx.team.some((m) => m.login === actor.login)) return { ok: false, error: 'Only people on the team have a profile here.' };
      const r = checkProfile({ name: a.display, colour: a.colour });
      return r.ok ? { ...r, value: b } : r;
    }
    case 'createPhase': {
      const r = createPhase(b.phases, { title: a.title, due: a.due, goal: a.goal }, actor, { ...ctx, phases: b.phases });
      return r.ok ? { ...r, value: { ...b, phases: r.value } } : r;
    }
    case 'editPhase': {
      const r = editPhase(b.phases, a.n, { title: a.title, due: a.due, goal: a.goal }, actor, ctx, a.base);
      return r.ok ? { ...r, value: { ...b, phases: r.value } } : r;
    }
    case 'removePhase': {
      const r = removePhase(b.phases, b.tasks, a.n, actor, ctx, confirmed);
      return r.ok ? { ...r, value: { ...b, ...r.value } } : r;
    }
    case 'setPlan': {
      const r = setPlanDoc(b.planDoc || '', a.text, actor, ctx, a.base);
      return r.ok ? { ...r, value: { ...b, planDoc: r.value } } : r;
    }
    case 'addIdea': { const r = addIdea(b.ideas || [], { title: a.title, body: a.body }, actor, ctx); return r.ok ? { ...r, value: { ...b, ideas: r.value } } : r; }
    case 'backIdea': { const r = backIdea(b.ideas || [], a.n, a.on, actor, ctx); return r.ok ? { ...r, value: { ...b, ideas: r.value } } : r; }
    case 'dropIdea': { const r = dropIdea(b.ideas || [], a.n, a.reason, actor, ctx); return r.ok ? { ...r, value: { ...b, ideas: r.value } } : r; }
    case 'makeTask': {
      const r = makeTask(b.ideas || [], b.tasks, a.n, { title: a.title, assignee: a.assignee, due: a.due, phase: a.phase, body: a.body }, actor, ctx);
      return r.ok ? { ...r, value: { ...b, ...r.value } } : r;
    }
    case 'goLive': {
      const r = goLive(b.release, a.version, actor, ctx, confirmed, a.only);
      return r.ok ? { ...r, value: b } : r;
    }
    case 'mergeRelease': {
      const r = mergeRelease(b.release, a.pr, actor, ctx);
      return r.ok ? { ...r, value: b } : r;
    }
    case 'setSettings': {
      if (!b.settings) return { ok: false, error: 'This repo has no crew.json yet, so there are no team settings to change.' };
      const r = setSettings(b.settings, a.settings, actor, ctx, a.base, confirmed);
      return r.ok ? { ...r, value: { ...b, settings: r.value } } : r;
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
  const id = (v: unknown) => (typeof v === 'string' && /^\d{1,15}$/.test(v) ? v : null);
  const date = (v: unknown) => (v === null ? null : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const n = num(o.n);
  switch (o.name) {
    case 'assign': { const to = who(o.to); return n !== null && to !== undefined ? { name: 'assign', n, to } : null; }
    case 'respond': {
      const reason = o.reason === undefined ? undefined : str(o.reason, 400);
      return n !== null && typeof o.accept === 'boolean' && reason !== null ? { name: 'respond', n, accept: o.accept, ...(reason ? { reason } : {}) } : null;
    }
    case 'cancelOffer': return n !== null ? { name: 'cancelOffer', n } : null;
    case 'setDue': { const due = date(o.due); return n !== null && due !== undefined ? { name: 'setDue', n, due } : null; }
    case 'setLevel': { const level = o.level === null ? null : LEVELS.includes(o.level as Level) ? (o.level as Level) : undefined; return n !== null && level !== undefined ? { name: 'setLevel', n, level } : null; }
    case 'setPhase': { const phase = num(o.phase); return n !== null && phase !== null ? { name: 'setPhase', n, phase } : null; }
    case 'createTask': {
      const title = str(o.title, 400), assignee = who(o.assignee), due = date(o.due), phase = num(o.phase);
      // Optional extras: missing is fine, the wrong shape refuses the whole action.
      const body = o.body === undefined ? undefined : str(o.body, 4000);
      const strings = (v: unknown, max: number, len: number, re?: RegExp) => (v === undefined ? undefined : Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length <= len && (!re || re.test(x))) ? (v as string[]) : null);
      const checklist = strings(o.checklist, 30, 200), helpers = strings(o.helpers, 8, 39, /^[A-Za-z0-9-]{1,39}$/);
      if (body === null || checklist === null || helpers === null) return null;
      return title !== null && assignee !== undefined && due !== undefined && phase !== null
        ? { name: 'createTask', title, assignee, due, phase, ...(body ? { body } : {}), ...(checklist?.length ? { checklist } : {}), ...(helpers?.length ? { helpers } : {}) } : null;
    }
    case 'postNote': {
      const text = str(o.text, 8000), to = typeof o.to === 'string' && /^(all|[A-Za-z0-9-]{1,39}(,[A-Za-z0-9-]{1,39}){0,7})$/.test(o.to) ? o.to : null, about = o.about === undefined ? undefined : str(o.about, 300);
      const replyTo = o.replyTo === undefined ? undefined : id(o.replyTo);
      return text !== null && to !== null && about !== null && replyTo !== null ? { name: 'postNote', text, to, ...(about ? { about } : {}), ...(replyTo ? { replyTo } : {}) } : null;
    }
    case 'setPlan': {
      const text = str(o.text, 40000);
      if (text === null) return null;
      if (o.base === undefined) return { name: 'setPlan', text };
      const base = str(o.base, 200000); // a plan that grew too long on GitHub can still be cut down here
      return base !== null ? { name: 'setPlan', text, base } : null;
    }
    case 'addIdea': {
      const title = str(o.title, 400), body = o.body === undefined ? undefined : str(o.body, 4000);
      return title !== null && body !== null ? { name: 'addIdea', title, ...(body ? { body } : {}) } : null;
    }
    case 'backIdea': return n !== null && typeof o.on === 'boolean' ? { name: 'backIdea', n, on: o.on } : null;
    case 'dropIdea': {
      const reason = o.reason === undefined ? undefined : str(o.reason, 400);
      return n !== null && reason !== null ? { name: 'dropIdea', n, ...(reason ? { reason } : {}) } : null;
    }
    case 'makeTask': {
      const title = str(o.title, 400), assignee = who(o.assignee), due = date(o.due), phase = num(o.phase), body = o.body === undefined ? undefined : str(o.body, 4000);
      return n !== null && title !== null && assignee !== undefined && due !== undefined && phase !== null && body !== null
        ? { name: 'makeTask', n, title, assignee, due, phase, ...(body ? { body } : {}) } : null;
    }
    case 'goLive': return typeof o.version === 'string' && /^v?\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(o.version) && (o.only === undefined || o.only === 'publish') ? { name: 'goLive', version: o.version.replace(/^v/, ''), ...(o.only ? { only: 'publish' as const } : {}) } : null;
    case 'mergeRelease': { const pr = num(o.pr); return pr !== null && pr > 0 ? { name: 'mergeRelease', pr } : null; }
    case 'setSettings': {
      const settings = settingsShape(o.settings);
      if (!settings) return null;
      if (o.base === undefined) return { name: 'setSettings', settings };
      const base = settingsShape(o.base);
      return base ? { name: 'setSettings', settings, base } : null;
    }
    case 'createPhase': {
      const title = str(o.title, 400), due = date(o.due), goal = str(o.goal ?? '', 1000);
      return title !== null && typeof due === 'string' && goal !== null ? { name: 'createPhase', title, due, goal } : null;
    }
    case 'editPhase': {
      const title = str(o.title, 400), due = date(o.due), goal = str(o.goal ?? '', 1000);
      if (n === null || n <= 0 || title === null || typeof due !== 'string' || goal === null) return null;
      if (o.base === undefined) return { name: 'editPhase', n, title, due, goal };
      const was = (o.base || {}) as Record<string, unknown>; // as GitHub had it: a goal written there can be any length
      const base = { title: str(was.title, 400), due: str(was.due, 10), goal: str(was.goal, 100000) };
      return base.title !== null && base.due !== null && base.goal !== null ? { name: 'editPhase', n, title, due, goal, base: base as { title: string; due: string; goal: string } } : null;
    }
    case 'removePhase': return n !== null && n > 0 ? { name: 'removePhase', n } : null;
    case 'setState': return n !== null && STATES.includes(o.state as TaskState) ? { name: 'setState', n, state: o.state as TaskState } : null;
    case 'tick': { const index = num(o.index); return n !== null && index !== null && index < 500 && typeof o.done === 'boolean' ? { name: 'tick', n, index, done: o.done } : null; }
    case 'deleteNote': { const i = id(o.id); return i ? { name: 'deleteNote', id: i } : null; }
    case 'markRead': { const i = id(o.id); return i && typeof o.read === 'boolean' ? { name: 'markRead', id: i, read: o.read } : null; }
    case 'editTask': {
      const title = str(o.title, 400), body = str(o.body, 4000);
      const ok = Array.isArray(o.checklist) && o.checklist.length <= 30 && o.checklist.every((i: any) => i && typeof i.text === 'string' && i.text.length <= 200 && typeof i.done === 'boolean' && (i.note === undefined || (typeof i.note === 'string' && i.note.length <= 300)));
      return n !== null && title !== null && body !== null && ok ? { name: 'editTask', n, title, body, checklist: (o.checklist as any[]).map((i) => ({ text: i.text, done: i.done, ...(i.note ? { note: i.note } : {}) })) } : null;
    }
    case 'setHelpers': {
      const list = (v: unknown) => (Array.isArray(v) && v.length <= 8 && v.every((x) => typeof x === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(x)) ? (v as string[]) : null);
      const helpers = list(o.helpers), equal = list(o.equal);
      return n !== null && helpers && equal ? { name: 'setHelpers', n, helpers, equal } : null;
    }
    case 'react': { const i = id(o.id); return i && typeof o.on === 'boolean' ? { name: 'react', id: i, on: o.on } : null; }
    case 'setProfile': {
      const display = str(o.display, 200), colour = o.colour === null ? null : typeof o.colour === 'string' && /^#[0-9a-f]{6}$/i.test(o.colour) ? o.colour : undefined;
      return display !== null && colour !== undefined ? { name: 'setProfile', display, colour } : null;
    }
  }
  return null;
}

/** Exactly a Settings object: a whole number of days and a yes or no for each check, nothing more. */
function settingsShape(v: unknown): Settings | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, any>;
  if (Object.keys(o).some((k) => k !== 'staleDays' && k !== 'checks' && k !== 'review')) return null;
  if (!REVIEW_MODES.includes(o.review)) return null;
  if (!Number.isInteger(o.staleDays) || o.staleDays < 1 || o.staleDays > 365) return null;
  if (!o.checks || typeof o.checks !== 'object' || Object.keys(o.checks).length !== CHECK_RULES.length) return null;
  if (!CHECK_RULES.every((k) => typeof o.checks[k] === 'boolean')) return null;
  return { staleDays: o.staleDays, review: o.review, checks: Object.fromEntries(CHECK_RULES.map((k) => [k, o.checks[k]])) as Settings['checks'] };
}

/**
 * Undo in the real dashboard: the opposite change, sent through the same rules on what GitHub has now, so it is
 * refused with a reason if the task moved on. Null when a change has no safe opposite (a new task, an accepted
 * request, a deleted note): those are said plainly instead of offering Undo.
 * `before` and `after` are the board either side of the change; `madeId` is the id GitHub gave a new note.
 */
export function reverseOf(a: ActionInput, before: Board, after: Board, madeId?: string): ActionInput | null {
  const n = taskOf(a);
  const t = n !== null ? before.tasks.find((x) => x.number === n) : undefined;
  const now = n !== null ? after.tasks.find((x) => x.number === n) : undefined;
  switch (a.name) {
    case 'assign':
      if (!t || !now) return null;
      if (now.offer && !t.offer) return { name: 'cancelOffer', n: a.n }; // it only sent a request: take the request back
      // A change that also moved helpers (a helper took over) can't be put back with one step, so it offers no Undo.
      if ((t.helpers || []).join() !== (now.helpers || []).join() || (t.equal || []).join() !== (now.equal || []).join()) return null;
      return t.offer || t.assignee === now.assignee ? null : { name: 'assign', n: a.n, to: t.assignee };
    case 'setDue': return t ? { name: 'setDue', n: a.n, due: t.due } : null;
    case 'setLevel': return t ? { name: 'setLevel', n: a.n, level: t.level ?? null } : null;
    case 'setPhase': return t && t.phase ? { name: 'setPhase', n: a.n, phase: t.phase } : null;
    case 'setState': return t ? { name: 'setState', n: a.n, state: t.state } : null;
    case 'tick': return { name: 'tick', n: a.n, index: a.index, done: !a.done };
    case 'editTask': return t ? { name: 'editTask', n: a.n, title: t.title, body: t.body || '', checklist: (t.checklist || []).map((i) => ({ text: i.text, done: i.done, ...(i.note ? { note: i.note } : {}) })) } : null;
    case 'setHelpers': return t ? { name: 'setHelpers', n: a.n, helpers: t.helpers || [], equal: t.equal || [] } : null;
    case 'markRead': return { name: 'markRead', id: a.id, read: !a.read };
    case 'react': return { name: 'react', id: a.id, on: !a.on };
    case 'backIdea': return { name: 'backIdea', n: a.n, on: !a.on };
    case 'postNote': return madeId ? { name: 'deleteNote', id: madeId } : null;
    case 'editPhase': {
      const p = before.phases.find((x) => x.number === a.n), q = after.phases.find((x) => x.number === a.n);
      return p && q ? { name: 'editPhase', n: a.n, title: p.title, due: p.due, goal: p.goal, base: { title: q.title, due: q.due, goal: q.goal } } : null;
    }
    // The plan goes back to what it was, checked against what was just saved, so a teammate's later save is never lost.
    case 'setPlan': return before.planDoc?.trim() && after.planDoc !== undefined ? { name: 'setPlan', text: before.planDoc, base: after.planDoc } : null;
    case 'setSettings': return before.settings && after.settings ? { name: 'setSettings', settings: before.settings, base: after.settings } : null;
    default: return null;
  }
}
