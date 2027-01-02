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
/** How much a task matters, highest first. No level is Normal. Kept on GitHub as a priority:<level> label. */
export type Level = 'urgent' | 'high' | 'low';
export const LEVELS: Level[] = ['urgent', 'high', 'low'];
export const levelWord: Record<Level | 'normal', string> = { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' };
/** Highest first, for sorting: urgent 0, high 1, normal 2, low 3. */
export const levelRank = (l: Level | null | undefined) => (l === 'urgent' ? 0 : l === 'high' ? 1 : l === 'low' ? 3 : 2);
export interface Task {
  number: number; title: string; assignee: string | null; due: string | null; phase: number; area: string; state: TaskState;
  level?: Level;
  createdBy?: string; body?: string; checklist?: { text: string; done: boolean; note?: string }[]; history?: HistoryItem[]; branch?: string; pr?: number; offer?: Offer;
  /** GitHub's last-changed time for this issue: every write is checked against it, so nothing is overwritten silently. */
  updatedAt?: string;
  /** Others working on it with the owner (GitHub assignees after the first). */
  helpers?: string[];
  /** Helpers the owner made equal: they can change the status, date, checklist and helpers, like the owner.
   * Only the owner (or a lead) can hand the task itself to someone else. */
  equal?: string[];
  /** The last time someone said no to taking this, with their optional reason (shown to whoever asked). */
  declined?: { by: string; from: string; reason: string; when: string };
  /** When it was closed (done), for folding old notes into it. */
  closedAt?: string;
  /** Plain comments left on the GitHub issue (not crew's own notes), oldest first: shown in the task's Talk. ago in minutes. */
  comments?: { id: number; who: string; text: string; ago: number }[];
}
/** An idea: an issue with the `idea` label. No phase, no owner, no date yet. Teammates back it with a 👍;
 * a lead turns it into a task (the same issue), or closes it as "not doing" with a reason. */
export interface Idea { number: number; title: string; body: string; by: string; when: string; backers: string[]; updatedAt?: string }
export const IDEA_LABEL = 'idea';
export interface Phase { number: number; title: string; due: string; goal: string; start?: string }
export interface Note {
  id: string; kind: 'decision' | 'note' | 'handoff'; who: string; to: string; about?: string; title: string; text: string; ago: number;
  handoff?: { done: string; next: string; watch: string }; claude?: boolean;
  /** A reply points at the note it answers (always the first note of the thread: one level only). */
  replyTo?: string;
  /** The id crew gave a note written from the command line or a handoff, so a retry never posts it twice. */
  cid?: string;
  /** Deleted notes stay as a placeholder, so their replies still have a home. */
  deleted?: boolean; deletedBy?: string;
  /** Who has marked it read (a 👀 reaction on GitHub). */
  readBy?: string[];
  /** Who gave it a 👍 (a GitHub +1 reaction). */
  likedBy?: string[];
}
export interface Ctx { today: string; team: Member[]; phases: Phase[]; now?: string; branches?: string[] }
export type Action = 'assign' | 'take' | 'handoff' | 'setDue' | 'setLevel' | 'setPhase' | 'create' | 'editPlan' | 'postNote' | 'setState' | 'tick' | 'setHelpers' | 'editTask';

export type Change<T> =
  | { ok: true; value: T; activity: string; warning?: string; unchanged?: boolean }
  /** wait: nothing is wrong, the step just isn't ready yet (checks running); the caller may ask again later. */
  | { ok: false; error: string; confirm?: undefined; wait?: boolean }
  /** danger: the change can't be taken back, or it lands on someone else (their work, the whole team): shown in red. */
  | { ok: false; confirm: string; confirmTitle?: string; confirmYes?: string; danger?: boolean; error?: undefined; wait?: undefined };

export const TITLE_MAX = 120;
export const NOTE_MAX = 4000;
export const NOTE_TITLE_MAX = 90;
export const REASON_MAX = 280;
export const NAME_MAX = 40;
export const STATES: TaskState[] = ['todo', 'doing', 'paused', 'review', 'done'];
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
  if (task && task.state === 'done' && action !== 'postNote') {
    if (action === 'setState') return actor.role === 'lead' ? yes : { ok: false, reason: 'Only a lead can reopen a done task.' };
    return { ok: false, reason: 'This task is done, so it can’t be changed.' };
  }
  if (actor.role === 'lead') return yes;
  const owner = task?.assignee ?? null;
  const ownerName = nameIn(ctx, owner);
  const runs = ownsTask(task, actor.login); // the owner, or a helper the owner made equal
  switch (action) {
    case 'postNote':
      return yes;
    case 'create':
      return to == null || to === actor.login ? yes : { ok: false, reason: 'Members can add tasks for themselves or leave them unassigned. Ask a lead to assign someone else.' };
    case 'take':
      if (!task) return { ok: false, reason: 'No task.' };
      return owner === null ? yes : runs ? { ok: false, reason: 'This is already yours.' } : { ok: false, reason: `This is ${ownerName}’s task.` };
    case 'handoff':
      return owner === actor.login ? yes : { ok: false, reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can hand it on.` : 'Nobody has this task yet.' };
    case 'assign':
      if (owner === actor.login) return yes; // handing on your own task
      if (owner === null && to === actor.login) return yes; // taking a free task
      if (owner === null) return { ok: false, reason: 'Only a lead can give a free task to someone else. You can take it yourself.' };
      return { ok: false, reason: `This is ${ownerName}’s task. Only ${ownerName} or a lead can change who has it.` };
    case 'setDue':
      if (runs) return yes;
      return { ok: false, reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can change its date.` : 'Only a lead can set a date on a free task.' };
    case 'setLevel':
      if (runs) return yes;
      return { ok: false, reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can change how urgent it is.` : 'Only a lead can set how urgent a free task is.' };
    case 'setState':
    case 'tick':
      if (runs) return yes;
      return { ok: false, reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can ${action === 'tick' ? 'tick its checklist' : 'change its status'}.` : 'Nobody has this task yet. Take it first.' };
    case 'editTask':
      if (runs) return yes;
      return { ok: false, reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can edit it.` : 'Only a lead can edit a free task. Take it first.' };
    case 'setHelpers':
      if (runs) return yes;
      return { ok: false, reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can change who works on it with them.` : 'Give the task an owner first.' };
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
/** Whoever may run a task: its owner, or a helper the owner made equal. */
export const ownsTask = (t: Task | null | undefined, login: string) => Boolean(t && login && (t.assignee === login || (t.equal || []).includes(login)));
/** On the task at all: the owner or a helper. Their My tasks shows it. */
export const onTask = (t: Task, login: string) => t.assignee === login || (t.helpers || []).includes(login);
export const HELPERS_MAX = 5;
/** Who takes a task over if its owner steps off while others help: a helper with the owner's rights first, then the
 * first helper. Null when nobody (on the team) helps. */
export function heirOf(t: Task, ctx: Ctx): string | null {
  if (!t.assignee) return null;
  const helpers = (t.helpers || []).filter((h) => inTeam(ctx, h));
  return (t.equal || []).find((h) => helpers.includes(h)) || helpers[0] || null;
}
/** When someone becomes the owner they stop being a helper; with no owner left, nobody helps. */
function withoutHelper(t: Task, owner: string | null): Pick<Task, 'helpers' | 'equal'> {
  if (owner === null) return { helpers: undefined, equal: undefined };
  const helpers = (t.helpers || []).filter((h) => h !== owner);
  const equal = (t.equal || []).filter((h) => h !== owner);
  return { helpers: helpers.length ? helpers : undefined, equal: equal.length ? equal : undefined };
}

/** Change a task's title, description and checklist (ticks kept as given). */
export function editTask(tasks: Task[], n: number, input: { title: unknown; body: string; checklist: { text: string; done: boolean; note?: string }[] }, actor: Actor, ctx: Ctx): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  const allowed = can(actor, 'editTask', t, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  const title = cleanTitle(input.title);
  if (!title) return { ok: false, error: 'Give the task a title.' };
  if (title.length > TITLE_MAX) return { ok: false, error: `Keep the title under ${TITLE_MAX} characters.` };
  const body = (input.body || '').replace(/\r\n?/g, '\n').trim();
  if (body.length > NOTE_MAX) return { ok: false, error: `Keep the description under ${NOTE_MAX} characters.` };
  const checklist = input.checklist.map((i) => { const note = cleanTitle(i.note); return { text: cleanTitle(i.text), done: Boolean(i.done), ...(note ? { note } : {}) }; }).filter((i) => i.text);
  if (checklist.length > CHECK_MAX) return { ok: false, error: `Up to ${CHECK_MAX} checklist items.` };
  if (checklist.some((i) => i.text.length > CHECK_ITEM_MAX)) return { ok: false, error: `Keep each checklist item under ${CHECK_ITEM_MAX} characters.` };
  if (checklist.some((i) => (i.note || '').length > CHECK_NOTE_MAX)) return { ok: false, error: `Keep each step's description under ${CHECK_NOTE_MAX} characters.` };
  const same = title === t.title && body === (t.body || '').trim() && JSON.stringify(checklist) === JSON.stringify((t.checklist || []).map((i) => ({ text: i.text, done: i.done, ...(i.note ? { note: i.note } : {}) })));
  if (same) return { ok: true, value: tasks, activity: '', unchanged: true };
  const activity = title !== t.title ? `renamed #${n} to ${title}` : `edited #${n}`;
  return { ok: true, value: replace(tasks, withHistory({ ...t, title, body, checklist }, ctx, activity, actor.login)), activity };
}

/** Who works on a task with its owner, and which of them are equal to the owner. */
export function setHelpers(tasks: Task[], n: number, input: { helpers: string[]; equal: string[] }, actor: Actor, ctx: Ctx, confirmed = false): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  const before = t.helpers || [], beforeEq = t.equal || [];
  // A helper can always leave on their own, and change nothing else.
  const leaving = before.includes(actor.login) && !input.helpers.includes(actor.login)
    && input.helpers.length === before.length - 1 && input.helpers.every((h) => before.includes(h))
    && [...new Set(input.equal)].sort().join() === beforeEq.filter((h) => h !== actor.login).sort().join();
  if (!leaving) {
    const allowed = can(actor, 'setHelpers', t, ctx);
    if (!allowed.ok) return { ok: false, error: allowed.reason };
  } else if (t.state === 'done') return { ok: false, error: 'This task is done, so it can’t be changed.' };
  if (!t.assignee) return { ok: false, error: 'Give the task an owner first.' };
  const helpers = [...new Set(input.helpers)];
  if (helpers.length > HELPERS_MAX) return { ok: false, error: `Up to ${HELPERS_MAX} people can help on one task.` };
  for (const h of helpers) {
    // Someone who left the team can stay listed until they're taken off, but can't be added.
    if (!inTeam(ctx, h) && !before.includes(h)) return { ok: false, error: `${h} isn’t on this team.` };
    if (h === t.assignee) return { ok: false, error: `${nameIn(ctx, h)} already owns this task.` };
  }
  const equal = [...new Set(input.equal)].filter((h) => helpers.includes(h) && inTeam(ctx, h));
  const added = helpers.filter((h) => !before.includes(h)), gone = before.filter((h) => !helpers.includes(h));
  const madeEq = equal.filter((h) => !beforeEq.includes(h)), unEq = beforeEq.filter((h) => helpers.includes(h) && !equal.includes(h));
  if (!added.length && !gone.length && !madeEq.length && !unEq.length) return { ok: true, value: tasks, activity: '', unchanged: true };
  const names = (l: string[]) => andList(l.map((h) => nameIn(ctx, h)));
  // Taking someone off, or leaving, always asks first: one stray click shouldn't drop a person from the work.
  if (gone.length && !confirmed) {
    return leaving
      ? { ok: false, confirmTitle: `Leave #${n}?`, confirmYes: 'Leave task', confirm: `You stop helping on #${n} ${t.title}. ${nameIn(ctx, t.assignee)} can add you back.` }
      : { ok: false, danger: true, confirmTitle: `Take ${names(gone)} off #${n}?`, confirmYes: 'Take off', confirm: `${names(gone)} ${gone.length === 1 ? 'stops' : 'stop'} helping on #${n} ${t.title}. You can add them back later.` };
  }
  const said = [
    added.length && `added ${names(added)} to #${n}`,
    gone.length && (leaving ? `left #${n}` : `took ${names(gone)} off #${n}`),
    madeEq.length && `made ${names(madeEq)} equal on #${n}`,
    unEq.length && `made ${names(unEq)} a helper again on #${n}`,
  ].filter(Boolean) as string[];
  const activity = said.join(', ');
  const next = withHistory({ ...t, helpers: helpers.length ? helpers : undefined, equal: equal.length ? equal : undefined }, ctx, activity, actor.login);
  return { ok: true, value: replace(tasks, next), activity };
}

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
  // Nobody, while others help: the task goes to a helper instead of being dropped (one with the owner's rights first).
  // To make it free for anyone, take the helpers off first.
  const heir = to === null ? heirOf(t, ctx) : null;
  if (heir) {
    if (!confirmed) {
      const leaver = t.assignee === actor.login ? 'You leave' : `${from} leaves`;
      return {
        ok: false, confirmTitle: `Hand #${n} to ${nameIn(ctx, heir)}?`, confirmYes: `Yes, ${nameIn(ctx, heir)} takes it`,
        confirm: `${leaver} #${n} and ${nameIn(ctx, heir)} becomes the owner, because they help on it.${inProgress ? ' It is paused until they carry on.' : ''} To make it free for anyone instead, take the helpers off first.`,
      };
    }
    const next = withHistory({ ...t, ...withoutHelper(t, heir), assignee: heir, state: inProgress ? handedOn(t) : t.state, offer: undefined }, ctx, `handed #${n} to {to}`, actor.login, heir);
    return { ok: true, value: replace(tasks, next), activity: `handed #${n} to ${nameIn(ctx, heir)}` };
  }
  // A lead taking a task off someone else asks first, even before work starts (in progress has its own words below).
  if (!inProgress && !confirmed && t.assignee !== null && t.assignee !== actor.login) {
    return {
      ok: false, danger: true, confirmTitle: `Take #${n} off ${from}?`, confirmYes: to === null ? 'Yes, make it free' : `Yes, give it to ${to === actor.login ? 'me' : nameIn(ctx, to)}`,
      confirm: to === null
        ? `${from} stops owning #${n} ${t.title}, and anyone can pick it up.`
        : `${from} stops owning #${n} ${t.title}, and ${to === actor.login ? 'you take' : `${nameIn(ctx, to)} takes`} it over.`,
    };
  }
  if (inProgress && !confirmed) {
    return {
      ok: false, danger: true, confirmTitle: 'Change who has this task?', confirmYes: 'Yes, change it',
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
  const next = withHistory({ ...t, ...withoutHelper(t, to), assignee: to, state, offer: undefined }, ctx, words, actor.login, to && to !== actor.login ? to : null);
  return { ok: true, value: replace(tasks, next), activity };
}

/** The person asked answers a request: accept takes the task over, decline leaves it with its owner. */
export function respondOffer(tasks: Task[], n: number, accept: boolean, actor: Actor, ctx: Ctx, reason = ''): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  if (!t.offer) return { ok: false, error: 'There is no request on this task any more.' };
  if (t.offer.to !== actor.login) return { ok: false, error: `Only ${nameIn(ctx, t.offer.to)} can answer this request.` };
  if (t.state === 'done') return { ok: false, error: 'This task is done, so it can’t be changed.' };
  const from = nameIn(ctx, t.offer.from);
  if (!accept) {
    const why = cleanTitle(reason);
    if (why.length > REASON_MAX) return { ok: false, error: `Keep the reason under ${REASON_MAX} characters.` };
    const activity = `said no to taking #${n} from ${from}${why ? `: ${why}` : ''}`;
    const declined = { by: actor.login, from: t.offer.from, reason: why, when: stamp(ctx) };
    return { ok: true, value: replace(tasks, withHistory({ ...t, offer: undefined, declined }, ctx, `said no to taking #${n} from {to}${why ? `: ${why}` : ''}`, actor.login, t.offer.from)), activity };
  }
  // The task may have moved on since the request was sent: a new owner, or the sender left the team.
  if (!offerCurrent(t, ctx)) return { ok: false, error: 'This request is out of date: the task changed since it was sent.' };
  const state: TaskState = t.assignee !== null && ACTIVE.includes(t.state) ? handedOn(t) : t.state;
  const activity = `took over #${n} from ${from}`;
  return { ok: true, value: replace(tasks, withHistory({ ...t, ...withoutHelper(t, actor.login), assignee: actor.login, state, offer: undefined }, ctx, `took over #${n} from {to}`, actor.login, t.offer.from)), activity };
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

export function setLevel(tasks: Task[], n: number, level: Level | null, actor: Actor, ctx: Ctx): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  if (level !== null && !LEVELS.includes(level)) return { ok: false, error: 'That isn’t a level.' };
  const allowed = can(actor, 'setLevel', t, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  if (level === (t.level ?? null)) return { ok: true, value: tasks, activity: '', unchanged: true };
  const activity = `set #${n} to ${levelWord[level ?? 'normal'].toLowerCase()}`;
  const { level: _old, ...rest } = t;
  const next = withHistory(level ? { ...rest, level } : rest, ctx, activity, actor.login);
  return { ok: true, value: replace(tasks, next), activity };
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

const STATE_WORDS: Record<TaskState, string> = { todo: 'set #N back to not started', doing: 'started #N', paused: 'paused #N', review: 'put #N up for review', done: 'marked #N done' };
/**
 * The owner or a lead changes a task's status. Done closes the issue and asks first if checklist items are left.
 * Only a lead reopens a done task.
 */
export function setState(tasks: Task[], n: number, state: TaskState, actor: Actor, ctx: Ctx, confirmed = false): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  if (!STATES.includes(state)) return { ok: false, error: 'That isn’t a status.' };
  const allowed = can(actor, 'setState', t, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  if (state === t.state) return { ok: true, value: tasks, activity: '', unchanged: true };
  const left = (t.checklist || []).filter((i) => !i.done).length;
  if (state === 'done' && left && !confirmed) {
    return { ok: false, confirmTitle: `Mark #${n} done?`, confirmYes: 'Mark done', confirm: `${left} checklist item${left === 1 ? ' is' : 's are'} not ticked. Mark it done anyway?` };
  }
  const words = t.state === 'done' ? `reopened #${n}` : STATE_WORDS[state].replace('#N', `#${n}`);
  const next = withHistory({ ...t, state, closedAt: state === 'done' ? stamp(ctx) : undefined }, ctx, words, actor.login);
  return { ok: true, value: replace(tasks, next), activity: words };
}

/** Tick or untick one checklist line (the owner or a lead). Only that line of the issue body changes. */
export function tick(tasks: Task[], n: number, index: number, done: boolean, actor: Actor, ctx: Ctx): Change<Task[]> {
  const t = find(tasks, n);
  if (!t) return { ok: false, error: `There is no task #${n}.` };
  const list = t.checklist || [];
  const item = list[index];
  if (!item) return { ok: false, error: 'That checklist item isn’t there any more.' };
  const allowed = can(actor, 'tick', t, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  if (item.done === done) return { ok: true, value: tasks, activity: '', unchanged: true };
  const label = item.text.length > 60 ? item.text.slice(0, 59) + '…' : item.text;
  const activity = `${done ? 'ticked' : 'unticked'} “${label}” on #${n}`;
  const next = withHistory({ ...t, checklist: list.map((x, i) => (i === index ? { ...x, done } : x)) }, ctx, activity, actor.login);
  return { ok: true, value: replace(tasks, next), activity };
}

export const cleanTitle = (s: unknown) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '');

export const CHECK_MAX = 30;
export const CHECK_ITEM_MAX = 200;
export const CHECK_NOTE_MAX = 300;
export function createTask(tasks: Task[], input: { title: unknown; assignee: string | null; due: string | null; phase: number; area?: string; body?: string; checklist?: string[]; helpers?: string[] }, actor: Actor, ctx: Ctx): Change<Task[]> {
  const title = cleanTitle(input.title);
  if (!title) return { ok: false, error: 'Give the task a title.' };
  if (title.length > TITLE_MAX) return { ok: false, error: `Keep the title under ${TITLE_MAX} characters.` };
  if (input.assignee !== null && !inTeam(ctx, input.assignee)) return { ok: false, error: `${input.assignee} isn’t on this team.` };
  const allowed = can(actor, 'create', null, ctx, input.assignee);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  // 0 means no phase: a new team can add tasks before it has planned any phases. Once there are phases, pick one.
  const phase = ctx.phases.find((p) => p.number === input.phase);
  if (!phase && (input.phase !== 0 || ctx.phases.length)) return { ok: false, error: 'Pick a phase.' };
  if (input.due !== null && !isDate(input.due)) return { ok: false, error: 'That isn’t a real date.' };
  const body = (input.body || '').replace(/\r\n?/g, '\n').trim();
  if (body.length > NOTE_MAX) return { ok: false, error: `Keep the description under ${NOTE_MAX} characters.` };
  const checklist = (input.checklist || []).map((x) => cleanTitle(x)).filter(Boolean);
  if (checklist.length > CHECK_MAX) return { ok: false, error: `Up to ${CHECK_MAX} checklist items.` };
  if (checklist.some((x) => x.length > CHECK_ITEM_MAX)) return { ok: false, error: `Keep each checklist item under ${CHECK_ITEM_MAX} characters.` };
  // Helpers work with an owner: members can only add them to a task they own themselves.
  const helpers = [...new Set(input.helpers || [])];
  if (helpers.length && !input.assignee) return { ok: false, error: 'Pick an owner before adding helpers.' };
  if (helpers.length > HELPERS_MAX) return { ok: false, error: `Up to ${HELPERS_MAX} people can help on one task.` };
  for (const h of helpers) {
    if (!inTeam(ctx, h)) return { ok: false, error: `${h} isn’t on this team.` };
    if (h === input.assignee) return { ok: false, error: `${nameIn(ctx, h)} already owns this task.` };
  }
  // Sample data only: on GitHub the number comes back from GitHub (it is shared with pull requests).
  const number = tasks.reduce((m, t) => Math.max(m, t.number), 0) + 1;
  const warning = dueWarning(input.due, phase, ctx.today);
  const task: Task = {
    number, title, assignee: input.assignee, due: input.due, phase: phase?.number ?? 0, area: input.area || 'site', state: 'todo',
    ...(helpers.length ? { helpers } : {}), ...(body ? { body } : {}),
    createdBy: actor.login, checklist: checklist.map((text) => ({ text, done: false })), history: [{ when: stamp(ctx), text: 'created it', by: actor.login }],
  };
  return { ok: true, value: [...tasks, task], activity: `added #${number} ${title}`, warning };
}

// ---------- notes ----------
export function postNote(notes: Note[], input: { text: unknown; to: string; about?: string; replyTo?: string }, actor: Actor, tasks: Task[], ctx: Ctx): Change<Note[]> {
  const raw = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!raw) return { ok: false, error: 'Write something first.' };
  if (raw.length > NOTE_MAX) return { ok: false, error: `Notes can be up to ${NOTE_MAX} characters.` };
  if (input.replyTo) return reply(notes, raw, input.replyTo, actor, ctx);
  const list = [...new Set(recipients(input.to))];
  if (input.to !== 'all') {
    if (!list.length || list.some((l) => !inTeam(ctx, l))) return { ok: false, error: 'Pick who the note is for.' };
    if (list.includes(actor.login)) return { ok: false, error: 'Pick someone else, or Everyone.' };
    if (list.length > NOTE_TO_MAX) return { ok: false, error: `Send it to up to ${NOTE_TO_MAX} people, or to Everyone.` };
  }
  const to = input.to === 'all' ? 'all' : list.join(',');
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
  const note: Note = { id: noteId(), kind: 'note', who: actor.login, to, about: input.about || undefined, title, text: text.trim(), ago: 0 };
  return { ok: true, value: [note, ...notes], activity: `left a note${to === 'all' ? '' : ` for ${andList(list.map((l) => nameIn(ctx, l)))}`}` };
}

/** Who a note is for. `to` is 'all' or logins joined by commas; an empty list means everyone. */
export const recipients = (to: string): string[] => (to === 'all' ? [] : to.split(',').filter(Boolean));
/** Is this note sent to this person by name (not to everyone)? */
export const sentTo = (n: { to: string }, login: string) => recipients(n.to).includes(login);
export const NOTE_TO_MAX = 8;
/** "Amira", "Amira and Priya", "Amira, Priya and Sam". */
export const andList = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

const noteId = () => `n${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
/** A reply joins the thread of the note it answers (one level: a reply to a reply joins the same thread). It goes
 * to the note's author, or back to whoever the note was for when the author replies. */
function reply(notes: Note[], raw: string, replyTo: string, actor: Actor, ctx: Ctx): Change<Note[]> {
  const hit = notes.find((n) => n.id === replyTo);
  const root = hit?.replyTo ? notes.find((n) => n.id === hit.replyTo) : hit;
  if (!root) return { ok: false, error: 'That note isn’t there any more.' };
  if (root.deleted) return { ok: false, error: 'That note was deleted, so it can’t take replies.' };
  // A reply goes to everyone else in the conversation: the author and the people the note named. To everyone stays to everyone.
  const others = root.to === 'all' ? [] : [root.who, ...recipients(root.to)].filter((l, i, a) => l !== actor.login && inTeam(ctx, l) && a.indexOf(l) === i);
  const to = others.length ? others.join(',') : 'all';
  const [first, ...rest] = raw.split('\n');
  const title = first.length > NOTE_TITLE_MAX ? first.slice(0, NOTE_TITLE_MAX - 1).trimEnd() + '…' : first;
  const text = ((first.length > NOTE_TITLE_MAX ? first + '\n' : '') + rest.join('\n')).trim();
  const note: Note = { id: noteId(), kind: 'note', who: actor.login, to, about: root.about, title, text, ago: 0, replyTo: root.id };
  return { ok: true, value: [note, ...notes], activity: `replied to ${root.who === actor.login ? 'their own note' : `${nameIn(ctx, root.who)}’s note`}` };
}

/** The author or a lead deletes a note. It stays as "deleted note" so its replies keep their place. */
export function deleteNote(notes: Note[], id: string, actor: Actor, ctx: Ctx): Change<Note[]> {
  const n = notes.find((x) => x.id === id);
  if (!n) return { ok: false, error: 'That note isn’t there any more.' };
  if (n.deleted) return { ok: true, value: notes, activity: '', unchanged: true };
  if (n.who !== actor.login && actor.role !== 'lead') return { ok: false, error: `Only ${nameIn(ctx, n.who)} or a lead can delete this note.` };
  const next = notes.map((x) => (x.id === id ? { ...x, deleted: true, deletedBy: actor.login, title: '', text: '', handoff: undefined } : x));
  return { ok: true, value: next, activity: n.who === actor.login ? 'deleted a note' : `deleted ${nameIn(ctx, n.who)}’s note` };
}

/** Mark a note read or unread for yourself (a 👀 reaction on GitHub). Never edits the note. */
export function markRead(notes: Note[], id: string, read: boolean, actor: Actor): Change<Note[]> {
  const n = notes.find((x) => x.id === id);
  if (!n || n.deleted) return { ok: false, error: 'That note isn’t there any more.' };
  if (n.who === actor.login) return { ok: false, error: 'This is your own note.' };
  const has = (n.readBy || []).includes(actor.login);
  if (has === read) return { ok: true, value: notes, activity: '', unchanged: true };
  const readBy = read ? [...(n.readBy || []), actor.login] : (n.readBy || []).filter((l) => l !== actor.login);
  return { ok: true, value: notes.map((x) => (x.id === id ? { ...x, readBy } : x)), activity: read ? 'marked a note read' : 'marked a note unread' };
}

/** A 👍 on a note: yours to give or take back. */
export function react(notes: Note[], id: string, on: boolean, actor: Actor): Change<Note[]> {
  const n = notes.find((x) => x.id === id);
  if (!n || n.deleted) return { ok: false, error: 'That note isn’t there any more.' };
  const has = (n.likedBy || []).includes(actor.login);
  if (has === on) return { ok: true, value: notes, activity: '', unchanged: true };
  const likedBy = on ? [...(n.likedBy || []), actor.login] : (n.likedBy || []).filter((l) => l !== actor.login);
  return { ok: true, value: notes.map((x) => (x.id === id ? { ...x, likedBy } : x)), activity: on ? 'gave a note a 👍' : 'took back a 👍' };
}

// ---------- ideas ----------
const onTeam = (ctx: Ctx, login: string) => ctx.team.some((m) => m.login === login);
/** Anyone on the team can add an idea: a title, and a few words on why if they like. */
export function addIdea(ideas: Idea[], input: { title: unknown; body?: unknown }, actor: Actor, ctx: Ctx): Change<Idea[]> {
  if (!onTeam(ctx, actor.login)) return { ok: false, error: 'Only people on the team can add ideas.' };
  const title = cleanTitle(input.title);
  if (!title) return { ok: false, error: 'Give the idea a title.' };
  if (title.length > TITLE_MAX) return { ok: false, error: `Keep the title under ${TITLE_MAX} characters.` };
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n?/g, '\n').trim() : '';
  if (body.length > NOTE_MAX) return { ok: false, error: `Keep the details under ${NOTE_MAX} characters.` };
  // Sample data only: on GitHub the number comes back from GitHub.
  const number = ideas.reduce((m, x) => Math.max(m, x.number), 0) + 1;
  return { ok: true, value: [{ number, title, body, by: actor.login, when: stamp(ctx), backers: [] }, ...ideas], activity: `added the idea “${title}”` };
}
/** Back an idea with a 👍, or take yours back. Your own idea can be backed too: it counts like anyone's. */
export function backIdea(ideas: Idea[], n: number, on: boolean, actor: Actor, ctx: Ctx): Change<Idea[]> {
  if (!onTeam(ctx, actor.login)) return { ok: false, error: 'Only people on the team can back ideas.' };
  const idea = ideas.find((x) => x.number === n);
  if (!idea) return { ok: false, error: 'That idea isn’t there any more.' };
  const has = idea.backers.includes(actor.login);
  if (has === on) return { ok: true, value: ideas, activity: '', unchanged: true };
  const backers = on ? [...idea.backers, actor.login] : idea.backers.filter((l) => l !== actor.login);
  return { ok: true, value: ideas.map((x) => (x.number === n ? { ...x, backers } : x)), activity: on ? `backed the idea #${n}` : `took back a 👍 on #${n}` };
}
/** A lead turns an idea into a task: the same issue, now with a phase, maybe an owner and a date. The task follows
 * every rule a new task does. */
export function makeTask(ideas: Idea[], tasks: Task[], n: number, input: { title: unknown; assignee: string | null; due: string | null; phase: number; body?: string }, actor: Actor, ctx: Ctx): Change<{ ideas: Idea[]; tasks: Task[] }> {
  const idea = ideas.find((x) => x.number === n);
  if (!idea) return { ok: false, error: 'That idea isn’t there any more.' };
  if (actor.role !== 'lead') return { ok: false, error: 'Only a lead can turn an idea into a task.' };
  const r = createTask(tasks, input, actor, ctx);
  if (!r.ok) return r;
  const made = r.value.at(-1)!;
  const task: Task = { ...made, number: n, createdBy: idea.by, history: [{ when: idea.when, text: 'added it as an idea', by: idea.by }, { when: stamp(ctx), text: `made #${n} a task`, by: actor.login }] };
  return { ok: true, value: { ideas: ideas.filter((x) => x.number !== n), tasks: [...tasks, task] }, activity: `made the idea #${n} a task`, warning: r.warning };
}
/** Not doing it: a lead, or whoever had the idea, closes it with a reason everyone can read. */
export function dropIdea(ideas: Idea[], n: number, reason: unknown, actor: Actor, ctx: Ctx): Change<Idea[]> {
  const idea = ideas.find((x) => x.number === n);
  if (!idea) return { ok: false, error: 'That idea isn’t there any more.' };
  if (actor.role !== 'lead' && idea.by !== actor.login) return { ok: false, error: 'Only a lead, or whoever had the idea, can close it.' };
  const why = typeof reason === 'string' ? reason.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
  if (why.length > REASON_MAX) return { ok: false, error: `Keep the reason under ${REASON_MAX} characters.` };
  if (actor.role === 'lead' && idea.by !== actor.login && !why) return { ok: false, error: 'Say why, so whoever had the idea knows.' };
  return { ok: true, value: ideas.filter((x) => x.number !== n), activity: `closed the idea #${n}${why ? `: ${why}` : ''}` };
}
/** Most backed first, then newest. */
export const byBacking = (a: Idea, b: Idea) => b.backers.length - a.backers.length || b.when.localeCompare(a.when);

/** A display name (1–40 characters) and a colour. The GitHub login always shows under the name. */
export function checkProfile(input: { name: unknown; colour: unknown }): Change<{ name: string; colour: string | null }> {
  const name = cleanTitle(input.name);
  if (!name) return { ok: false, error: 'Write a name.' };
  if (name.length > NAME_MAX) return { ok: false, error: `Keep your name under ${NAME_MAX} characters.` };
  const colour = input.colour == null ? null : typeof input.colour === 'string' && /^#[0-9a-f]{6}$/i.test(input.colour) ? input.colour.toLowerCase() : undefined;
  if (colour === undefined) return { ok: false, error: 'That colour isn’t a colour.' };
  return { ok: true, value: { name, colour }, activity: 'changed their profile' };
}

/** Notes about a task that has been done for 7 days or more fold into that task, off the Notes lists. */
export function isFolded(n: Note, tasks: Task[], today: string): boolean {
  const m = /^#(\d+)$/.exec(n.about || '');
  const t = m ? find(tasks, Number(m[1])) : null;
  return Boolean(t && t.state === 'done' && t.closedAt && daysBetween(t.closedAt.slice(0, 10), today) >= 7);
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
export interface PrLite { number: number; draft: boolean; checks: 'passing' | 'running' | 'failing'; review: 'approved' | 'waiting' | 'changes'; reviewer: string | null; reviewers?: string[] }
/** A review this person has been asked for and not given yet (GitHub drops them from the list once they review). */
export function awaitsMe(pr: Pick<PrLite, 'draft' | 'reviewer' | 'reviewers'>, me: string) {
  return !pr.draft && (pr.reviewers ?? [pr.reviewer]).includes(me);
}
export type PrGroup = 'review' | 'ready' | 'approvedNotGreen' | 'waiting' | 'drafts';
/** The one group a pull request shows in on the PR page. Every PR lands in exactly one. */
export function prGroup(pr: PrLite, me: string): PrGroup {
  if (awaitsMe(pr, me)) return 'review';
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

// ---------- the written plan ----------
export const PLAN_MAX = 40000;
/** A lead rewrites the written project plan (docs/plan.md). Members read it. */
export function setPlanDoc(current: string, text: unknown, actor: Actor, ctx: Ctx, base?: string): Change<string> {
  const allowed = can(actor, 'editPlan', null, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  if (typeof text !== 'string') return { ok: false, error: 'Write the plan first.' };
  if (base !== undefined && base.trim() !== current.trim()) return { ok: false, error: 'Someone changed the plan while you were editing. Your draft is kept: copy what you need, press Cancel to see their version, then edit again.' };
  const next = text.replace(/\r\n/g, '\n').replace(/\s+$/, '') + '\n';
  if (next.length > PLAN_MAX) return { ok: false, error: `Keep the plan under ${PLAN_MAX.toLocaleString('en-GB')} characters.` };
  if (next.trim() === current.trim()) return { ok: true, value: current, activity: '', unchanged: true };
  return { ok: true, value: next, activity: 'changed the project plan' };
}

// ---------- phases ----------
export const GOAL_MAX = 280;
/** A lead renames a phase, moves its deadline or rewrites its goal. Same checks as adding one. */
/** `base` is the phase as the form opened with it, so a teammate's change in between is never overwritten. */
export function editPhase(phases: Phase[], n: number, input: { title: unknown; due: unknown; goal: unknown }, actor: Actor, ctx: Ctx, base?: { title: string; due: string; goal: string }): Change<Phase[]> {
  const allowed = can(actor, 'editPlan', null, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  const p = phases.find((x) => x.number === n);
  if (!p) return { ok: false, error: 'That phase isn’t there any more.' };
  if (base && (base.title !== p.title || base.due !== p.due || base.goal !== p.goal)) return { ok: false, error: 'Someone changed this phase while you were editing. Press Cancel to see their version, then edit again.' };
  const title = cleanTitle(input.title);
  if (!title) return { ok: false, error: 'Give the phase a name.' };
  if (title.length > TITLE_MAX) return { ok: false, error: `Keep the name under ${TITLE_MAX} characters.` };
  if (phases.some((x) => x.number !== n && x.title.toLowerCase() === title.toLowerCase())) return { ok: false, error: 'There is already a phase with that name.' };
  if (!isDate(input.due)) return { ok: false, error: 'Pick a deadline.' };
  const goal = cleanTitle(input.goal);
  if (goal.length > GOAL_MAX) return { ok: false, error: `Keep the goal under ${GOAL_MAX} characters.` };
  if (title === p.title && input.due === p.due && goal === p.goal) return { ok: true, value: phases, activity: '', unchanged: true };
  const what = title !== p.title ? `renamed the phase ${p.title} to ${title}` : `changed the phase ${title}`;
  const warning = input.due !== p.due && daysBetween(ctx.today, input.due) < 0 ? 'That deadline is already past.' : undefined;
  return { ok: true, value: phases.map((x) => (x.number === n ? { ...x, title, due: input.due as string, goal } : x)), activity: what, warning };
}
/** A lead removes a phase. Its tasks stay, with no phase, until someone moves them. Always asks first. */
export function removePhase(phases: Phase[], tasks: Task[], n: number, actor: Actor, ctx: Ctx, confirmed = false): Change<{ phases: Phase[]; tasks: Task[] }> {
  const allowed = can(actor, 'editPlan', null, ctx);
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  const p = phases.find((x) => x.number === n);
  if (!p) return { ok: false, error: 'That phase isn’t there any more.' };
  const inIt = tasks.filter((t) => t.phase === n).length;
  if (!confirmed) {
    return {
      ok: false, danger: true, confirmTitle: `Remove ${p.title}?`, confirmYes: 'Remove phase',
      confirm: `${inIt ? `Its ${inIt === 1 ? 'task stays' : `${inIt} tasks stay`}, with no phase, until you move ${inIt === 1 ? 'it' : 'them'}. ` : ''}This deletes its milestone on GitHub and can’t be undone.`,
    };
  }
  return { ok: true, value: { phases: phases.filter((x) => x.number !== n), tasks: tasks.map((t) => (t.phase === n ? { ...t, phase: 0 } : t)) }, activity: `removed the phase ${p.title}` };
}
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

// ---------- team settings ----------
/** The crew.json settings a lead can change in the dashboard. Nothing else in crew.json is ever written by it. */
export const CHECK_RULES = ['issue', 'area', 'shared', 'secrets', 'tests'] as const;
export type CheckRule = (typeof CHECK_RULES)[number];
/** Who must approve a pull request before it merges: nobody, anyone else on the team, or a lead. */
export const REVIEW_MODES = ['off', 'teammate', 'lead'] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];
export interface Settings { staleDays: number; checks: Record<CheckRule, boolean>; review: ReviewMode }
export const DEFAULT_SETTINGS: Settings = { staleDays: 2, review: 'teammate', checks: { issue: true, area: false, shared: true, secrets: true, tests: true } };
export const STALE_MAX = 30;
const CHECK_WORDS: Record<CheckRule, string> = { issue: 'a linked task', area: 'staying in your area', shared: 'everyone’s OK on shared files', secrets: 'no secrets', tests: 'tests passing' };
/** Settings from crew.json, with crew's defaults where it says nothing (the same defaults the checks use). */
export function settingsOf(c: any): Settings {
  // The same defaults crew check uses: the area rule is on once the team has areas.
  const checks = { ...DEFAULT_SETTINGS.checks, area: Boolean(c?.areas && typeof c.areas === 'object' && Object.keys(c.areas).length) };
  for (const k of CHECK_RULES) if (typeof c?.checks?.[k] === 'boolean') checks[k] = c.checks[k];
  const d = Number(c?.staleDays);
  const review = REVIEW_MODES.includes(c?.review) ? (c.review as ReviewMode) : DEFAULT_SETTINGS.review;
  return { staleDays: Number.isInteger(d) && d >= 1 && d <= STALE_MAX ? d : DEFAULT_SETTINGS.staleDays, checks, review };
}
const sameSettings = (a: Settings, b: Settings) => a.staleDays === b.staleDays && a.review === b.review && CHECK_RULES.every((k) => a.checks[k] === b.checks[k]);
/** A lead changes team settings. `base` is what the page showed, so a teammate's change in between is never undone. */
export function setSettings(current: Settings, next: Settings, actor: Actor, ctx: Ctx, base?: Settings, confirmed = false): Change<Settings> {
  if (!inTeam(ctx, actor.login) || actor.role !== 'lead') return { ok: false, error: 'Only a lead can change team settings.' };
  if (!Number.isInteger(next.staleDays) || next.staleDays < 1 || next.staleDays > STALE_MAX) return { ok: false, error: `Pick between 1 and ${STALE_MAX} days.` };
  if (!REVIEW_MODES.includes(next.review)) return { ok: false, error: 'Pick off, a teammate or a lead for reviews.' };
  if (base && !sameSettings(base, current)) return { ok: false, error: 'Someone changed the settings while you had them open. Showing theirs now.' };
  if (sameSettings(current, next)) return { ok: true, value: current, activity: '', unchanged: true };
  // Switching a check off lets things through for the whole team: say what, and ask first.
  const off = CHECK_RULES.filter((k) => current.checks[k] && !next.checks[k]);
  const reviewOff = current.review !== 'off' && next.review === 'off';
  if (reviewOff && !confirmed) return { ok: false, danger: true, confirm: 'Anyone on the team will be able to merge their own pull requests without a review, and nothing will be flagged as merged without review. Turn reviews off?', confirmTitle: 'Turn reviews off?', confirmYes: 'Turn off' };
  if (off.length && !confirmed) return { ok: false, danger: true, confirm: `Pull requests will no longer be checked for ${andList(off.map((k) => CHECK_WORDS[k]))}, for everyone on the team. Turn ${off.length > 1 ? 'these checks' : 'this check'} off?`, confirmTitle: `Turn off ${off.length > 1 ? 'checks' : 'a check'}?`, confirmYes: 'Turn off' };
  const said: string[] = [];
  if (next.staleDays !== current.staleDays) said.push(`work counts as stale after ${next.staleDays} day${next.staleDays === 1 ? '' : 's'}`);
  for (const k of CHECK_RULES) if (next.checks[k] !== current.checks[k]) said.push(`crew check ${next.checks[k] ? 'now asks for' : 'no longer asks for'} ${CHECK_WORDS[k]}`);
  if (next.review !== current.review) said.push(next.review === 'off' ? 'pull requests no longer need a review' : next.review === 'lead' ? 'pull requests need a lead’s review' : 'pull requests need a teammate’s review');
  return { ok: true, value: { staleDays: next.staleDays, checks: { ...next.checks }, review: next.review }, activity: `changed team settings: ${said.join(', ')}` };
}

// ---------- going live (crew's own repo only) ----------
/** The one repo whose releases are crew itself. Go live exists nowhere else. */
export const CREW_REPO = 'Musaburke/crew';
export const isCrewRepo = (owner: string, name: string) => `${owner}/${name}`.toLowerCase() === CREW_REPO.toLowerCase();
/** What a lead needs to put a new crew live: read with the board, only on crew's own repo. */
export interface Release {
  /** The newest release tag, e.g. "v1.6.0" (none before the first). */
  lastTag: string | null;
  /** The version in plugin.json on main. */
  mainVersion: string;
  /** Commits on main since the last release. */
  waiting: number;
  /** Pull requests merged since the last release, newest first. */
  changes: { number: number; title: string }[];
  /** main's latest commit, and whether its checks (every OS) passed. */
  mainSha: string;
  mainChecks: 'passing' | 'running' | 'failing' | 'none';
}
const SEMVER = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
export const parseVersion = (v: string) => { const m = SEMVER.exec(String(v).replace(/^v/, '')); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] as const : null; };
export function newer(a: string, b: string | null): boolean {
  const x = parseVersion(a), y = b ? parseVersion(b) : [0, 0, 0] as const;
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
/** The newest crew anyone here is known to have: the dashboard's own version and every teammate's. */
export const latestCrew = (known: (string | undefined)[]): string | null =>
  known.reduce<string | null>((best, v) => (v && newer(v, best) ? v.replace(/^v/, '') : best), null);
/** Is this person's crew the newest known one? unknown: they haven't opened a chat here with a crew that says its version. */
export const crewState = (version: string | undefined, latest: string | null): 'current' | 'behind' | 'unknown' =>
  !version || !parseVersion(version) ? 'unknown' : latest && newer(latest, version) ? 'behind' : 'current';
/** A fix only: 1.6.1. Anything new: 1.7.0. Read from the merged pull requests' titles; the lead can change it. */
export function suggestVersion(r: Pick<Release, 'lastTag' | 'mainVersion' | 'changes'>): string {
  const base = parseVersion(r.lastTag || '') || parseVersion(r.mainVersion) || [0, 0, 0];
  const fixesOnly = r.changes.length > 0 && r.changes.every((c) => /^(fix|fixes|fixed|repair|correct|tidy|typo|docs?)\b/i.test(c.title.trim()));
  const next = fixesOnly ? `${base[0]}.${base[1]}.${base[2] + 1}` : `${base[0]}.${base[1] + 1}.0`;
  // main may already carry a newer version (a version PR merged): that is the one to publish.
  return newer(r.mainVersion, r.lastTag) && !newer(next, r.mainVersion) ? r.mainVersion : next;
}
/** A lead puts a new crew version live. Two steps: when main isn't on that version yet, a pull request that sets it
 * ("bump"); once that is merged and main's checks pass, the release itself ("publish"). Always asks first, in red. */
export function goLive(release: Release | undefined, version: unknown, actor: Actor, ctx: Ctx, confirmed = false, only?: 'publish'): Change<{ step: 'bump' | 'publish'; version: string }> {
  if (!release) return { ok: false, error: 'Go live is only for crew’s own repo.' };
  if (!inTeam(ctx, actor.login) || actor.role !== 'lead') return { ok: false, error: 'Only a lead can put a new crew live.' };
  const v = typeof version === 'string' ? version.replace(/^v/, '').trim() : '';
  if (!parseVersion(v)) return { ok: false, error: 'Write the version as three numbers, like 1.7.0.' };
  if (!newer(v, release.lastTag)) return { ok: false, error: `Pick a version newer than the last release (${release.lastTag}).` };
  if (!release.waiting && release.lastTag) return { ok: false, error: `Nothing has changed since ${release.lastTag}.` };
  // The page resuming after the version PR merged: never open another PR, only wait for main to show the version.
  if (only === 'publish' && v !== release.mainVersion) return { ok: false, error: `main isn’t on ${v} yet.`, wait: true };
  if (v !== release.mainVersion) {
    if (newer(release.mainVersion, release.lastTag) && newer(v, release.mainVersion) === false) return { ok: false, error: `main is already on ${release.mainVersion}. Go live with that, or pick a newer one.` };
    if (!confirmed) return { ok: false, danger: true, confirmTitle: `Get v${v} ready?`, confirmYes: 'Open the version PR', confirm: `This opens a pull request that sets crew’s version to ${v}. Nothing goes live yet: once it is merged and the checks pass, press Go live again to publish.` };
    return { ok: true, value: { step: 'bump', version: v }, activity: `opened the pull request for crew v${v}` };
  }
  if (release.mainChecks === 'running') return { ok: false, error: 'main’s checks are still running (Mac included). Go live once they pass.', wait: true };
  if (release.mainChecks !== 'passing') return { ok: false, error: 'main’s checks aren’t passing, so this can’t go live. Fix them first.' };
  if (!confirmed) return { ok: false, danger: true, confirmTitle: `Put crew v${v} live?`, confirmYes: `Go live with v${v}`, confirm: `Every team’s crew in Claude Code updates to v${v} within the hour, and the hosted dashboard redeploys. A release can’t be taken back: a mistake needs a newer version.` };
  return { ok: true, value: { step: 'publish', version: v }, activity: `put crew v${v} live` };
}

/** Merging the release PR Go live opened: crew's own repo, a lead only. The PR itself (its branch, label, title, checks and
 * files) is checked in write.ts on GitHub's fresh copy; this is the part that needs no GitHub. */
export function mergeRelease(release: Release | undefined, pr: unknown, actor: Actor, ctx: Ctx): Change<{ pr: number }> {
  if (!release) return { ok: false, error: 'Go live is only for crew’s own repo.' };
  if (!inTeam(ctx, actor.login) || actor.role !== 'lead') return { ok: false, error: 'Only a lead can put a new crew live.' };
  if (typeof pr !== 'number' || !Number.isInteger(pr) || pr < 1) return { ok: false, error: 'Which pull request?' };
  return { ok: true, value: { pr }, activity: `merged release PR #${pr}` };
}
