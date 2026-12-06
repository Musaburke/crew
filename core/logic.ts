// Every rule for changing tasks and notes, in one place. Pure: no React, no runtime imports,
// "today" and the team are passed in, inputs are never mutated. Undo is a second change, checked against what is
// there now (undoChange), never a restored snapshot.

export type Role = 'lead' | 'member';
export interface Member { login: string; name: string; role: Role }
export interface Actor { login: string; role: Role }
export type TaskState = 'todo' | 'doing' | 'paused' | 'review' | 'done';
/** One line of a task's history, stored as data: who did it, when (ISO date or date-time), and the words after
 * their name. A person named in the words is "{to}", filled in when shown, so a rename never leaves old names. */
export interface HistoryItem { when: string; text: string; by?: string; to?: string }
/** A request to take over someone's task. The task stays theirs until the person asked accepts. */
export interface Offer { to: string; from: string; when: string }
export interface Task {
  number: number; title: string; assignee: string | null; due: string | null; phase: number; area: string; state: TaskState;
  createdBy?: string; body?: string; checklist?: { text: string; done: boolean }[]; history?: HistoryItem[]; branch?: string; pr?: number; offer?: Offer;
  /** GitHub's last-changed time for this issue: every write is checked against it, so nothing is overwritten silently. */
  updatedAt?: string; shared?: string[];
}
export interface Phase { number: number; title: string; due: string; goal: string; start?: string }
export interface Note {
  id: string; kind: 'decision' | 'note' | 'handoff'; who: string; to: string; about?: string; title: string; text: string; ago: number;
  handoff?: { done: string; next: string; watch: string }; claude?: boolean;
}
export interface Ctx { today: string; team: Member[]; phases: Phase[]; now?: string; branches?: string[] }
export type Action = 'assign' | 'take' | 'handoff' | 'setDue' | 'setPhase' | 'create' | 'editPlan' | 'postNote';

export type Change<T> =
  | { ok: true; value: T; activity: string; warning?: string; unchanged?: boolean }
  | { ok: false; error: string; confirm?: undefined }
  | { ok: false; confirm: string; confirmTitle?: string; confirmYes?: string; error?: undefined };

export const TITLE_MAX = 120;
export const NOTE_MAX = 4000;
export const NOTE_TITLE_MAX = 90;
const ACTIVE: TaskState[] = ['doing', 'paused', 'review'];

// ---------- dates ----------
/** A real calendar date in strict YYYY-MM-DD form (rejects 2026-02-30, 2026-2-3, " 2026-01-01"). */
export function isDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
export function addDays(iso: string, n: number) {
  const t = new Date(Date.parse(iso) + n * 86400000);
  return t.toISOString().slice(0, 10);
}

// ---------- people ----------
const nameIn = (ctx: Ctx, login: string | null) => (login ? ctx.team.find((m) => m.login === login)?.name || `${login} (former member)` : 'nobody');
export const inTeam = (ctx: Ctx, login: string) => ctx.team.some((m) => m.login === login);
/** History words with the named person filled in: "assigned #14 to {to}" -> "assigned #14 to Amira". */
export const historyText = (h: HistoryItem, name: (login: string) => string) => (h.to ? h.text.replace('{to}', name(h.to)) : h.text);

// ---------- permissions ----------
/** Can this person do this? Always gives a plain reason when not. */
export function can(actor: Actor, action: Action, task: Task | null, ctx: Ctx, to?: string | null): { ok: boolean; reason: string } {
  const yes = { ok: true, reason: '' };
  if (task && task.state === 'done' && action !== 'postNote') return { ok: false, reason: 'This task is done, so it can’t be changed.' };
  if (actor.role === 'lead') return yes;
  const owner = task?.assignee ?? null;
  const ownerName = nameIn(ctx, owner);
  switch (action) {
    case 'postNote':
      return yes;
    case 'create':
      return to == null || to === actor.login ? yes : { ok: false, reason: 'Members can add tasks for themselves or leave them unassigned. Ask a lead to assign someone else.' };
    case 'take':
      if (!task) return { ok: false, reason: 'No task.' };
      return owner === null ? yes : owner === actor.login ? { ok: false, reason: 'This is already yours.' } : { ok: false, reason: `This is ${ownerName}’s task.` };
    case 'handoff':
      return owner === actor.login ? yes : { ok: false, reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can hand it on.` : 'Nobody has this task yet.' };
    case 'assign':
      if (owner === actor.login) return yes; // handing on your own task
      if (owner === null && to === actor.login) return yes; // taking a free task
      if (owner === null) return { ok: false, reason: 'Only a lead can give a free task to someone else. You can take it yourself.' };
      return { ok: false, reason: `This is ${ownerName}’s task. Only ${ownerName} or a lead can change who has it.` };
    case 'setDue':
      if (owner === actor.login) return yes;
      return { ok: false, reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can change its date.` : 'Only a lead can set a date on a free task.' };
    case 'setPhase':
    case 'editPlan':
      return { ok: false, reason: 'Only a lead can change the plan.' };
  }
}

const find = (tasks: Task[], n: number) => tasks.find((t) => t.number === n) || null;
const replace = (tasks: Task[], next: Task) => tasks.map((t) => (t.number === next.number ? next : t));
const stamp = (ctx: Ctx) => ctx.now || ctx.today;
const withHistory = (t: Task, ctx: Ctx, text: string, by?: string, to?: string | null): Task => ({ ...t, history: [...(t.history || []), { when: stamp(ctx), text, by, ...(to ? { to } : {}) }] });

/** The state work goes into when it changes hands: doing pauses, a task with an open PR stays in review. */
const handedOn = (t: Task): TaskState => (t.state === 'doing' ? 'paused' : t.state === 'review' && !t.pr ? 'paused' : t.state);

/** Is a request still good? Only while the person who sent it still has the task and it isn't done. */
export function offerCurrent(t: Task, ctx: Ctx): boolean {
  return Boolean(t.offer && t.state !== 'done' && t.offer.from === t.assignee && inTeam(ctx, t.offer.to) && inTeam(ctx, t.offer.from));
}
/** Requests that went out of date (the task moved on, or someone left the team) are dropped. */
export function voidOffers(tasks: Task[], ctx: Ctx): Task[] {
  return tasks.map((t) => (t.offer && !offerCurrent(t, ctx) ? { ...t, offer: undefined } : t));
}

/** One warning for a due date, used by every change that sets one. */
export function dueWarning(due: string | null, phase: Phase | undefined, today: string): string | undefined {
  if (!due) return undefined;
  if (daysBetween(today, due) < 0) return 'That date is already past, so the task shows as overdue.';
  if (phase && daysBetween(phase.due, due) > 0) return `That is after the “${phase.title}” deadline.`;
  return undefined;
}

// ---------- tasks ----------
/**
 * Change who has a task.
 * - Handing your own task to someone else only sends them a request: nobody gets work dumped on them.
 *   It stays yours until they accept (respondOffer).
 * - Taking a free task, giving yours up, or a lead assigning work happen straight away.
 * - Work already in progress needs a confirm, then pauses so the next person continues from the handoff.
 */
export function assign(tasks: Task[], n: number, to: string | null, actor: Actor, ctx: Ctx, confirmed = false): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  if (t.state === 'done') return { ok: false, error: 'This task is done, so it can’t be changed.' };
  if (to !== null && !inTeam(ctx, to)) return { ok: false, error: `${to} isn’t on this team.` };
  if (to === t.assignee) return { ok: true, value: tasks, activity: '', unchanged: true };
  // A lead's change is always direct, even on their own task. A member handing on their own work asks first.
  const action: Action = t.assignee === null && to === actor.login ? 'take' : t.assignee === actor.login && actor.role !== 'lead' ? 'handoff' : 'assign';
  const allowed = can(actor, action, t, ctx, to);
  if (!allowed.ok) return { ok: false, error: allowed.reason };

  if (action === 'handoff' && to !== null) {
    if (t.offer?.to === to) return { ok: true, value: tasks, activity: '', unchanged: true };
    if (t.offer) return { ok: false, error: `You already asked ${nameIn(ctx, t.offer.to)} to take this. Cancel that request first.` };
    const activity = `asked ${nameIn(ctx, to)} to take #${n}`;
    const next = withHistory({ ...t, offer: { to, from: actor.login, when: ctx.today } }, ctx, `asked {to} to take #${n}`, actor.login, to);
    return { ok: true, value: replace(tasks, next), activity, warning: `It stays yours until ${nameIn(ctx, to)} accepts.` };
  }

  const inProgress = t.assignee !== null && ACTIVE.includes(t.state);
  const from = nameIn(ctx, t.assignee);
  if (inProgress && !confirmed) {
    return {
      ok: false, confirmTitle: 'Change who has this task?', confirmYes: 'Yes, change it',
      confirm: to === null
        ? `${t.assignee === actor.login ? 'You have' : `${from} has`} work in progress on #${n}. Unassigning pauses it, so whoever picks it up continues from the last handoff.`
        : `${from} has work in progress on #${n}. ${nameIn(ctx, to)} will continue from the last handoff, and the task is paused until they start.`,
    };
  }
  const state: TaskState = inProgress ? handedOn(t) : t.state;
  const activity = action === 'take' ? `took #${n} ${t.title}`
    : to === null ? `unassigned #${n} ${t.title}`
    : to === actor.login ? `took over #${n} ${t.title}`
    : `assigned #${n} to ${nameIn(ctx, to)}`;
  const words = action === 'take' ? `took #${n}` : to === null ? `unassigned #${n}` : to === actor.login ? `took over #${n}` : `assigned #${n} to {to}`;
  const next = withHistory({ ...t, assignee: to, state, offer: undefined }, ctx, words, actor.login, to && to !== actor.login ? to : null);
  return { ok: true, value: replace(tasks, next), activity };
}

/** The person asked answers a request: accept takes the task over, decline leaves it with its owner. */
export function respondOffer(tasks: Task[], n: number, accept: boolean, actor: Actor, ctx: Ctx): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  if (!t.offer) return { ok: false, error: 'There is no request on this task any more.' };
  if (t.offer.to !== actor.login) return { ok: false, error: `Only ${nameIn(ctx, t.offer.to)} can answer this request.` };
  if (t.state === 'done') return { ok: false, error: 'This task is done, so it can’t be changed.' };
  const from = nameIn(ctx, t.offer.from);
  if (!accept) {
    const activity = `said no to taking #${n} from ${from}`;
    return { ok: true, value: replace(tasks, withHistory({ ...t, offer: undefined }, ctx, `said no to taking #${n} from {to}`, actor.login, t.offer.from)), activity };
  }
  // The task may have moved on since the request was sent: a new owner, or the sender left the team.
  if (!offerCurrent(t, ctx)) return { ok: false, error: 'This request is out of date: the task changed since it was sent.' };
  const state: TaskState = t.assignee !== null && ACTIVE.includes(t.state) ? handedOn(t) : t.state;
  const activity = `took over #${n} from ${from}`;
  return { ok: true, value: replace(tasks, withHistory({ ...t, assignee: actor.login, state, offer: undefined }, ctx, `took over #${n} from {to}`, actor.login, t.offer.from)), activity };
}

/** Whoever sent a request (or a lead) can take it back before it is answered. */
export function cancelOffer(tasks: Task[], n: number, actor: Actor, ctx: Ctx): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  if (!t.offer) return { ok: false, error: 'There is no request on this task any more.' };
  if (t.offer.from !== actor.login && actor.role !== 'lead') return { ok: false, error: `Only ${nameIn(ctx, t.offer.from)} or a lead can cancel this request.` };
  const activity = `cancelled the request for ${nameIn(ctx, t.offer.to)} to take #${n}`;
  return { ok: true, value: replace(tasks, withHistory({ ...t, offer: undefined }, ctx, `cancelled the request for {to} to take #${n}`, actor.login, t.offer.to)), activity };
}

export function setDue(tasks: Task[], n: number, due: string | null, actor: Actor, ctx: Ctx): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  if (due !== null && !isDate(due)) return { ok: false, error: 'That isn’t a real date.' };
  const allowed = can(actor, 'setDue', t, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  if (due === t.due) return { ok: true, value: tasks, activity: '', unchanged: true };
  const warning = dueWarning(due, ctx.phases.find((p) => p.number === t.phase), ctx.today);
  const activity = due ? `set #${n} due ${due}` : `cleared the date on #${n}`;
  const next = withHistory({ ...t, due }, ctx, activity, actor.login);
  return { ok: true, value: replace(tasks, next), activity, warning };
}

export function setPhase(tasks: Task[], n: number, phase: number, actor: Actor, ctx: Ctx): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  const ph = ctx.phases.find((p) => p.number === phase);
  if (!ph) return { ok: false, error: 'That phase doesn’t exist.' };
  const allowed = can(actor, 'setPhase', t, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  if (phase === t.phase) return { ok: true, value: tasks, activity: '', unchanged: true };
  const warning = t.due && daysBetween(ph.due, t.due) > 0 ? `Its date is after the “${ph.title}” deadline.` : undefined;
  const activity = `moved #${n} to ${ph.title}`;
  return { ok: true, value: replace(tasks, withHistory({ ...t, phase }, ctx, activity, actor.login)), activity, warning };
}

export const cleanTitle = (s: unknown) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '');

export function createTask(tasks: Task[], input: { title: unknown; assignee: string | null; due: string | null; phase: number; area?: string }, actor: Actor, ctx: Ctx): Change<Task[]> {
  const title = cleanTitle(input.title);
  if (!title) return { ok: false, error: 'Give the task a title.' };
  if (title.length > TITLE_MAX) return { ok: false, error: `Keep the title under ${TITLE_MAX} characters.` };
  if (input.assignee !== null && !inTeam(ctx, input.assignee)) return { ok: false, error: `${input.assignee} isn’t on this team.` };
  const allowed = can(actor, 'create', null, ctx, input.assignee);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  // 0 means no phase: a new team can add tasks before it has planned any phases.
  const phase = ctx.phases.find((p) => p.number === input.phase);
  if (!phase && (input.phase !== 0 || ctx.phases.length)) return { ok: false, error: 'Pick a phase.' };
  if (input.due !== null && !isDate(input.due)) return { ok: false, error: 'That isn’t a real date.' };
  // Sample data only: on GitHub the number comes back from GitHub (it is shared with pull requests).
  const number = tasks.reduce((m, t) => Math.max(m, t.number), 0) + 1;
  const warning = dueWarning(input.due, phase, ctx.today);
  const task: Task = {
    number, title, assignee: input.assignee, due: input.due, phase: phase?.number ?? 0, area: input.area || 'site', state: 'todo',
    createdBy: actor.login, checklist: [], history: [{ when: stamp(ctx), text: 'created it', by: actor.login }],
  };
  return { ok: true, value: [...tasks, task], activity: `added #${number} ${title}`, warning };
}

// ---------- notes ----------
export function postNote(notes: Note[], input: { text: unknown; to: string; about?: string }, actor: Actor, tasks: Task[], ctx: Ctx): Change<Note[]> {
  const raw = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!raw) return { ok: false, error: 'Write something first.' };
  if (raw.length > NOTE_MAX) return { ok: false, error: `Notes can be up to ${NOTE_MAX} characters.` };
  if (input.to !== 'all' && !inTeam(ctx, input.to)) return { ok: false, error: 'Pick who the note is for.' };
  if (input.to === actor.login) return { ok: false, error: 'Pick someone else, or Everyone.' };
  if (input.about?.startsWith('branch:')) {
    // A note can be about a branch, which must exist in the repo.
    const b = input.about.slice(7);
    const known = ctx.branches || tasks.map((t) => t.branch).filter(Boolean);
    if (!b || !known.includes(b)) return { ok: false, error: 'That branch doesn’t exist.' };
  } else if (input.about) {
    const n = /^#(\d+)$/.exec(input.about);
    const t = n ? find(tasks, Number(n[1])) : null;
    if (!t || t.state === 'done') return { ok: false, error: 'That task isn’t open.' };
  }
  const [first, ...rest] = raw.split('\n');
  const title = first.length > NOTE_TITLE_MAX ? first.slice(0, NOTE_TITLE_MAX - 1).trimEnd() + '…' : first;
  const text = (first.length > NOTE_TITLE_MAX ? first + '\n' : '') + rest.join('\n').trim();
  const note: Note = { id: `n${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, kind: 'note', who: actor.login, to: input.to, about: input.about || undefined, title, text: text.trim(), ago: 0 };
  return { ok: true, value: [note, ...notes], activity: `left a note${input.to === 'all' ? '' : ` for ${nameIn(ctx, input.to)}`}` };
}

// ---------- undo ----------
/**
 * Undo one change as a second change. It works only while each task it touched is exactly as that change left
 * it; if anyone changed it since, nothing is overwritten and the reason comes back. The undo adds a history line
 * rather than erasing one, so History never loses anything.
 */
export function undoChange(current: Task[], before: Task[], after: Task[], actor: Actor, ctx: Ctx, activity: string): Change<Task[]> {
  const touched = after.filter((t) => !before.includes(t));
  if (!touched.length) return { ok: true, value: current, activity: '', unchanged: true };
  let next = current;
  for (const t of touched) {
    const now = find(current, t.number);
    if (now !== t) return { ok: false, error: `#${t.number} changed since, so this can’t be undone.` };
    const old = find(before, t.number);
    if (!old) { next = next.filter((x) => x.number !== t.number); continue; } // a new task: take it away again
    next = replace(next, withHistory({ ...old, history: t.history }, ctx, `undid: ${activity}`, actor.login));
  }
  return { ok: true, value: next, activity: `undid: ${activity}` };
}

// ---------- pull requests ----------
export interface PrLite { number: number; draft: boolean; checks: 'passing' | 'running' | 'failing'; review: 'approved' | 'waiting' | 'changes'; reviewer: string | null }
export type PrGroup = 'review' | 'ready' | 'approvedNotGreen' | 'waiting' | 'drafts';
/** The one group a pull request shows in on the PR page. Every PR lands in exactly one. */
export function prGroup(pr: PrLite, me: string): PrGroup {
  if (pr.reviewer === me && !pr.draft) return 'review';
  if (pr.draft) return 'drafts';
  if (pr.review === 'approved') return pr.checks === 'passing' ? 'ready' : 'approvedNotGreen';
  return 'waiting';
}

// ---------- plan ----------
/** Phases in deadline order, each with a start: its own, else the previous deadline, else 9 days before. */
export function planPhases(phases: (Phase & { start?: string })[]): (Phase & { start: string })[] {
  // A phase with no deadline (a GitHub milestone without a due date) sorts last and never breaks the timeline.
  const sorted = [...phases].sort((a, b) => (a.due ? (b.due ? a.due.localeCompare(b.due) : -1) : b.due ? 1 : 0) || a.number - b.number);
  // Later phases begin where the one before ends; the first begins on its own start (when it was made).
  return sorted.map((p, i) => ({ ...p, start: (i && sorted[i - 1].due) || p.start || (p.due ? addDays(p.due, -9) : '') }));
}
/** Tasks whose phase no longer exists (a deleted milestone): shown in their own "No phase" column. */
export const phaseless = (tasks: Task[], phases: Phase[]) => tasks.filter((t) => !phases.some((p) => p.number === t.phase));

export type PhaseStatus = 'Done' | 'Late' | 'At risk' | 'On track' | 'Not started' | 'No tasks';
export function phaseStatus(phase: Phase, tasks: Task[], today: string, start: string | null = null): PhaseStatus {
  const list = tasks.filter((t) => t.phase === phase.number);
  if (!list.length) return 'No tasks';
  const open = list.filter((t) => t.state !== 'done');
  if (!open.length) return 'Done';
  const left = daysBetween(today, phase.due);
  if (left < 0) return 'Late';
  const begun = list.some((t) => t.state !== 'todo');
  if (!begun && start && daysBetween(today, start) > 0) return 'Not started';
  if (open.some((t) => t.due && daysBetween(today, t.due) < 0)) return 'At risk';
  if (left <= 7 && open.some((t) => !t.assignee)) return 'At risk';
  if (open.length > left + 1) return 'At risk'; // today still counts as a working day
  return 'On track';
}

// ---------- phases ----------
export const GOAL_MAX = 280;
/** A lead adds a phase (a GitHub milestone): a title, a deadline and a one-line goal. */
export function createPhase(phases: Phase[], input: { title: unknown; due: unknown; goal: unknown }, actor: Actor, ctx: Ctx): Change<Phase[]> {
  const allowed = can(actor, 'editPlan', null, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  const title = cleanTitle(input.title);
  if (!title) return { ok: false, error: 'Give the phase a name.' };
  if (title.length > TITLE_MAX) return { ok: false, error: `Keep the name under ${TITLE_MAX} characters.` };
  if (phases.some((p) => p.title.toLowerCase() === title.toLowerCase())) return { ok: false, error: 'There is already a phase with that name.' };
  if (!isDate(input.due)) return { ok: false, error: 'Pick a deadline.' };
  const goal = cleanTitle(input.goal);
  if (goal.length > GOAL_MAX) return { ok: false, error: `Keep the goal under ${GOAL_MAX} characters.` };
  const number = phases.reduce((m, p) => Math.max(m, p.number), 0) + 1; // sample data only: GitHub gives the real number
  const warning = daysBetween(ctx.today, input.due) < 0 ? 'That deadline is already past.' : undefined;
  return { ok: true, value: [...phases, { number, title, due: input.due, goal }], activity: `added the phase ${title}`, warning };
}
