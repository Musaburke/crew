// The Overview's cards: the thin-bar numbers, the activity calendar, and the one tooltip they share.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { happened, levelOf, weekday, type Happened } from './calendar';
import { daysBetween, type Note, type Task } from './logic';
import type { Activity, DonePR } from './demo';
import { ME, nameOf } from './shared';
import { store } from './store';

// ---- One tooltip for every bar and square. Only it re-renders as the pointer moves. ----
type TipAt = { x: number; y: number; title: string; lines: string[] } | null;
let showTip: (t: TipAt) => void = () => {};
const TIP_LINES = 6;
export function Tooltip() {
  const [t, set] = useState<TipAt>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    showTip = set;
    const hide = () => set(null);
    window.addEventListener('scroll', hide, { passive: true });
    return () => { showTip = () => {}; window.removeEventListener('scroll', hide); };
  }, []);
  // Kept fully on screen: flipped above the pointer near the bottom, pushed in at the right.
  useLayoutEffect(() => {
    const el = box.current;
    if (!t || !el) return;
    const x = Math.max(8, Math.min(t.x + 14, innerWidth - el.offsetWidth - 8));
    const y = t.y + 16 + el.offsetHeight > innerHeight - 8 ? Math.max(8, t.y - el.offsetHeight - 12) : t.y + 16;
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }, [t]);
  if (!t) return null;
  const more = t.lines.length - TIP_LINES;
  return createPortal(
    <div ref={box} className="ov-tip" aria-hidden="true">
      <b>{t.title}</b>
      {t.lines.slice(0, more === 1 ? TIP_LINES + 1 : TIP_LINES).map((l, i) => <span key={i}>{l}</span>)}
      {more > 1 && <span>and {more} more</span>}
    </div>, document.body);
}
/** Hover, tap or focus shows the tip; a screen reader gets the same words as a label. */
const tip = (title: string, lines: string[], first: boolean) => ({
  role: 'img', tabIndex: first ? 0 : -1, 'aria-label': `${title}: ${lines.join(', ')}`,
  onPointerMove: (e: React.PointerEvent) => showTip({ x: e.clientX, y: e.clientY, title, lines }),
  onClick: (e: React.MouseEvent) => showTip({ x: e.clientX, y: e.clientY, title, lines }),
  onFocus: (e: React.FocusEvent) => { if (!(e.target as Element).matches(':focus-visible')) return; const r = e.target.getBoundingClientRect(); showTip({ x: r.left, y: r.bottom - 8, title, lines }); },
  onPointerLeave: () => showTip(null), onBlur: () => showTip(null),
});
/** One Tab stop for the whole set; arrow keys move inside it. step: how far up and down go. */
const arrows = (step: { side: number; down: number }) => (e: KeyboardEvent<HTMLElement>) => {
  const by = { ArrowRight: step.side, ArrowLeft: -step.side, ArrowDown: step.down, ArrowUp: -step.down }[e.key];
  if (!by) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="img"]')];
  const to = all[all.indexOf(document.activeElement as HTMLElement) + by];
  if (to) { e.preventDefault(); to.focus(); }
};

// ---- Number cards ----
export type Bar = { key: number; title: string; lines: string[]; on: boolean };
const MOST = 48; // more groups than this would not fit as separate bars
/** Thin bars, one group per task. Past 48 tasks each bar stands for a few of them, and its tip says which. */
function Bars({ bars }: { bars: Bar[] }) {
  const groups: Bar[] = bars.length <= MOST ? bars : Array.from({ length: MOST }, (_, i) => {
    const some = bars.slice(Math.floor((i * bars.length) / MOST), Math.floor(((i + 1) * bars.length) / MOST));
    return { key: some[0].key, title: some.length === 1 ? some[0].title : `${some.length} tasks`, lines: some.length === 1 ? some[0].lines : some.map((b) => b.title), on: some.filter((b) => b.on).length * 2 >= some.length };
  });
  const per = Math.max(1, Math.min(14, Math.round(40 / Math.max(1, groups.length))));
  if (!groups.length) return <div className="ov-bars" aria-hidden="true"><span>{Array.from({ length: 40 }, (_, k) => <i key={k} />)}</span></div>;
  return (
    <div className={groups.length <= 12 ? 'ov-bars few' : 'ov-bars'} role="group" aria-label="One group of bars per task" onKeyDown={arrows({ side: 1, down: 1 })}>
      {groups.map((b, i) => <span key={b.key} className={b.on ? 'on' : ''} {...tip(b.title, b.lines, i === 0)}>{Array.from({ length: per }, (_, k) => <i key={k} />)}</span>)}
    </div>
  );
}
export function StatCard({ label, to, value, bars, on, off }: { label: string; to: string; value: ReactNode; bars: Bar[]; on: string; off: string }) {
  return (
    <section className="ov-box glass">
      <h2 className="ov-label"><a href={`#${to}`}>{label}</a></h2>
      <strong className="ov-num">{value}</strong>
      <Bars bars={bars} />
      <p className="ov-key"><b />{on}<b className="off" />{off}</p>
    </section>
  );
}

// ---- Activity calendar ----
const CELL = 26, GAP = 5, MAX_WEEKS = 26;
const longDay = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayBefore = (today: string, n: number) => new Date(Date.parse(today + 'T12:00:00Z') - n * 86400000).toISOString().slice(0, 10);

function Seg<T extends string>({ label, options, value, onPick, small }: { label: string; options: readonly T[]; value: T; onPick: (v: T) => void; small?: boolean }) {
  return <div className={`seg${small ? ' small' : ''}`} role="group" aria-label={label}>{options.map((o) => <button key={o} type="button" aria-pressed={value === o} onClick={() => onPick(o)}>{o}</button>)}</div>;
}

export function ActivityCard({ tasks, notes, donePrs, activity }: { tasks: Task[]; notes: Note[]; donePrs: DonePR[]; activity: Activity[] }) {
  const [who, setWho] = useState<'You' | 'Team'>('Team');
  const [range, setRange] = useState<'30 days' | 'Year'>('30 days');
  const [weeks, setWeeks] = useState(9);
  const room = useRef<HTMLDivElement>(null);
  // The squares never change size: a wider card shows more weeks.
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const fit = () => setWeeks(Math.max(5, Math.min(MAX_WEEKS, Math.floor((el.clientWidth + GAP) / (CELL + GAP)))));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { today, oldTasks } = store.snap;
  const all = useMemo(() => happened({ tasks, notes, donePrs, activity, oldTasks: oldTasks || [], today, name: nameOf,
    now: store.live ? Date.now() : Date.parse(today + 'T12:00:00') }), [tasks, notes, donePrs, activity, oldTasks, today]);
  const items = who === 'Team' ? all : all.filter((h) => h.who.includes(ME));
  const year = range === 'Year';
  const span = year ? 365 : 30;
  const back = (h: Happened) => daysBetween(h.day, today);
  const finished = items.filter((h) => h.done && back(h) < span).length;
  // Days group by date, weeks by Monday-to-Sunday, the same weeks the day view draws as columns.
  const later = 6 - weekday(today);
  const byCell = new Map<number, Happened[]>();
  for (const h of items) { const k = year ? Math.floor((back(h) + later) / 7) : back(h); byCell.set(k, [...(byCell.get(k) || []), h]); }
  const cells = year ? Array.from({ length: 56 }, (_, i) => 55 - i) : Array.from({ length: weeks * 7 }, (_, i) => weeks * 7 - 1 - i - later);
  const real = cells.filter((n) => (year ? n <= 52 : n >= 0));
  return (
    <section className="ov-box ov-activity glass" aria-labelledby="act-title">
      <div className="ov-head">
        <h2 id="act-title">Activity</h2>
        <Seg label="Whose activity" options={['You', 'Team'] as const} value={who} onPick={setWho} />
      </div>
      <div className="ov-sum">
        <span>{finished} finished</span>
        <Seg label="Calendar range" options={['30 days', 'Year'] as const} value={range} onPick={setRange} small />
      </div>
      <div ref={room} className="ov-room">
        <div className="ov-squares" role="group" aria-label={year ? 'Activity by week, oldest first' : 'Activity by day, oldest first'} onKeyDown={arrows({ side: 7, down: 1 })}>
          {cells.map((n) => {
            if (year ? n > 52 : n < 0) return <i key={n} className="none" />;
            const es = byCell.get(n) || [];
            const title = year ? (n ? `${n} ${n === 1 ? 'week' : 'weeks'} ago` : 'This week') : n ? longDay(dayBefore(today, n)) : 'Today';
            return <i key={n} className={`l${levelOf(es)}`} {...tip(title, es.length ? es.map((e) => e.text) : [year ? 'Nothing that week' : 'Nothing that day'], n === real[real.length - 1])} />;
          })}
        </div>
      </div>
      <p className="ov-legend"><span><i className="l1" />Updates</span><span><i className="l2" />1 finished</span><span><i className="l3" />2 or more</span></p>
    </section>
  );
}
