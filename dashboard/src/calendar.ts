// The Overview's activity calendar: what happened on which day, from data the page already has.
import type { Activity, DonePR, OldTask } from '../../core/types';
import type { Note, Task } from './logic';

/** One thing that happened. day: YYYY-MM-DD where the reader is. done: a finished task or a merged pull request. */
export type Happened = { day: string; who: string[]; text: string; done: boolean };
type From = { tasks: Task[]; notes: Note[]; donePrs: DonePR[]; activity: Activity[]; oldTasks: OldTask[]; today: string; now: number; name: (login: string) => string };

/** Plain dates stay as they are; exact times become the reader's own day. */
export const dayOf = (when: string) => {
  if (when.length <= 10) return when;
  const d = new Date(when);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shortDay = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** A history line that makes sense away from its task: says which task, and dates as people say them. */
const plain = (text: string, t: Task, to: string) => (text === 'created it' ? `added #${t.number} ${t.title}`
  : text.replace('{to}', to).replace(/\d{4}-\d\d-\d\d/g, shortDay).replace(/#\d+$/, (n) => `${n} ${t.title}`));
const DONE = /^marked #\d+ done$/;

/** Finished work counts once: a merged pull request made for a task that is itself finished is left out. */
export function happened(d: From): Happened[] {
  const out: Happened[] = [];
  const fromAgo = (mins: number) => dayOf(new Date(d.now - mins * 60000).toISOString());
  const finished = new Set<number>(d.oldTasks.map((t) => t.number));
  for (const t of d.oldTasks) out.push({ day: dayOf(t.when), who: t.who, text: `Finished #${t.number} ${t.title}`, done: true });
  for (const t of d.tasks) {
    if (t.number < 0) continue; // still being made on GitHub
    const people = [t.assignee, ...(t.helpers || [])].filter((l): l is string => Boolean(l));
    const history = t.history || [];
    const last = t.state === 'done' ? history.map((h) => DONE.test(h.text)).lastIndexOf(true) : -1;
    history.forEach((h, i) => {
      if (i === last || !h.by) return;
      out.push({ day: dayOf(h.when), who: [h.by], text: `${d.name(h.by)} ${plain(h.text, t, h.to ? d.name(h.to) : '')}`, done: false });
    });
    if (t.state !== 'done') continue;
    const when = history[last]?.when || t.closedAt || t.due;
    if (!when) continue;
    finished.add(t.number);
    const by = history[last]?.by;
    out.push({ day: dayOf(when), who: people.length ? people : by ? [by] : [], text: `Finished #${t.number} ${t.title}`, done: true });
  }
  for (const p of d.donePrs) {
    if (p.task && finished.has(p.task)) continue;
    out.push({ day: dayOf(p.when), who: [p.by], text: `${p.merged ? 'Merged' : 'Closed'} PR #${p.number} ${p.title}`, done: p.merged });
  }
  for (const n of d.notes) if (!n.deleted) out.push({ day: fromAgo(n.ago), who: [n.who], text: `${d.name(n.who)} ${n.replyTo ? 'replied' : n.kind === 'decision' ? 'wrote down a decision' : 'left a note'}: ${n.title}`.replace('left a note: Handoff · ', 'left a handoff on '), done: false });
  // Tasks and notes are above, with their full history; the feed adds only pull requests opened and commits.
  for (const a of d.activity) if (a.kind === 'pr' || (a.kind === 'commit' && !a.text.startsWith('merged PR'))) out.push({ day: fromAgo(a.ago), who: [a.who], text: `${d.name(a.who)} ${a.text}`, done: false });
  // The reader's clock can be a little ahead of the day the data was read on: that still counts as today.
  return out.map((h) => (h.day > d.today ? { ...h, day: d.today } : h)).sort((a, b) => Number(b.done) - Number(a.done));
}

/** Fixed scale, never stretched to look busier: 0 nothing, 1 updates only, 2 one finished, 3 two or more finished. */
export const levelOf = (items: Happened[]): 0 | 1 | 2 | 3 => {
  const n = items.filter((i) => i.done).length;
  return n > 1 ? 3 : n ? 2 : items.length ? 1 : 0;
};
/** Monday 0 .. Sunday 6. */
export const weekday = (iso: string) => (new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7;
