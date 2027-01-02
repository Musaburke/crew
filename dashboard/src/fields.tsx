import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { addDays, isDate } from './logic';

/** Close a popover on a click outside it or its trigger. */
function useDismiss(open: boolean, close: () => void, refs: React.RefObject<HTMLElement | null>[]) {
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!refs.some((r) => r.current && e.target instanceof Node && r.current.contains(e.target))) close(); };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, [open, close, refs]);
}

/**
 * Place a popover next to its trigger, always fully on screen: below if it fits, else above, and slid
 * left or right to stay inside the window. It is drawn on top of the page (a portal), so no panel,
 * sheet or scroll area can cut it off, and it follows the trigger when the page scrolls.
 */
function usePlacement(open: boolean, trigger: React.RefObject<HTMLElement | null>, pop: React.RefObject<HTMLElement | null>) {
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0, pointerEvents: 'none' });
  useLayoutEffect(() => {
    if (!open) { setStyle({ opacity: 0, pointerEvents: 'none' }); return; }
    const place = () => {
      const t = trigger.current?.getBoundingClientRect(), p = pop.current;
      if (!t || !p) return;
      const m = 8, gap = 6, w = p.offsetWidth, h = p.offsetHeight;
      let top = t.bottom + gap;
      let origin = 'top';
      if (top + h > innerHeight - m) {
        if (t.top - gap - h >= m) { top = t.top - gap - h; origin = 'bottom'; }
        else top = Math.max(m, innerHeight - h - m);
      }
      const left = Math.min(Math.max(m, t.left), Math.max(m, innerWidth - w - m));
      setStyle({ top, left, minWidth: Math.min(Math.max(t.width, 220), innerWidth - 2 * m), transformOrigin: `${origin} ${t.left - left + t.width / 2}px` });
    };
    place();
    addEventListener('scroll', place, true);
    addEventListener('resize', place);
    // The popover can grow after it is placed (a month with 6 weeks): place it again when its size changes.
    const ro = typeof ResizeObserver !== 'undefined' && pop.current ? new ResizeObserver(place) : null;
    if (ro && pop.current) ro.observe(pop.current);
    return () => { removeEventListener('scroll', place, true); removeEventListener('resize', place); ro?.disconnect(); };
  }, [open, trigger, pop]);
  return style;
}

// ---------------- Select ----------------
export interface Option<V> { value: V; label: string; hint?: string; dot?: string; icon?: ReactNode }

/** multi: several values joined by commas ("amira,priya"). Picking one ticks it and keeps the list open; the value
 * `all` (Everyone) clears the ticks, and un-ticking the last one goes back to `all`. */
export function Select<V extends string | number>({ value, options, onChange, label, className = '', placeholder = 'Choose', multi = false, none = 'all' }: {
  value: V; options: Option<V>[]; onChange: (v: V) => void; label: string; className?: string; placeholder?: string; multi?: boolean;
  /** A multi-select's value with nothing ticked. */
  none?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ s: '', t: 0 });
  const id = useId();
  const picked = multi ? String(value).split(',') : [];
  const isOn = (o: Option<V>) => (multi ? picked.includes(String(o.value)) : o.value === value);
  const chosen = options.filter(isOn);
  const current = multi
    ? chosen.length > 1 ? { ...chosen[0], label: chosen.length === 2 ? `${chosen[0].label}, ${chosen[1].label}` : `${chosen[0].label} +${chosen.length - 1}` } : chosen[0]
    : options.find((o) => o.value === value);
  const close = () => setOpen(false);
  useDismiss(open, close, [btn, list]);
  const placed = usePlacement(open, btn, list);

  const show = (at = Math.max(0, options.findIndex(isOn))) => {
    setActive(at);
    setOpen(true);
  };
  useLayoutEffect(() => { if (open) list.current?.focus({ preventScroll: true }); }, [open]);
  // Keep the active option visible by scrolling the list itself, never the page.
  useEffect(() => {
    const ul = list.current, li = ul?.querySelector<HTMLElement>(`[data-i="${active}"]`);
    if (!open || !ul || !li) return;
    if (li.offsetTop < ul.scrollTop) ul.scrollTop = li.offsetTop - 6;
    else if (li.offsetTop + li.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = li.offsetTop + li.offsetHeight - ul.clientHeight + 6;
  }, [open, active]);

  const pick = (i: number) => {
    const o = options[i];
    if (!o) return;
    if (multi && String(o.value) !== 'all') {
      const rest = picked.filter((v) => v !== 'all');
      const next = rest.includes(String(o.value)) ? rest.filter((v) => v !== String(o.value)) : [...rest, String(o.value)];
      onChange((next.length ? next.join(',') : none) as V);
      return; // stays open, so several people can be ticked in a row
    }
    setOpen(false);
    btn.current?.focus();
    if (o.value !== value) onChange(o.value);
  };
  const onBtnKey = (e: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); }
  };
  const onListKey = (e: KeyboardEvent) => {
    const last = options.length - 1;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(last, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(last); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); }
    else if (e.key === 'Tab') { btn.current?.focus(); setOpen(false); } // the list is at the end of the page: Tab goes on from the button
    else if (e.key.length === 1 && /\S/.test(e.key)) {
      // Type to jump: letters typed within a second build up a prefix.
      const now = Date.now();
      typed.current = { s: (now - typed.current.t < 1000 ? typed.current.s : '') + e.key.toLowerCase(), t: now };
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.s));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <span className={`field ${className}`}>
      <button ref={btn} type="button" className="field-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${current?.label || placeholder}`}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={onBtnKey}>
        {current?.dot && <i className="opt-dot" style={{ background: current.dot }} />}
        {current?.icon}
        <span className="field-value">{current?.label || placeholder}</span>
        <svg className="field-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && createPortal(
        <ul ref={list} className="pop glass listbox" style={placed} role="listbox" tabIndex={-1} aria-label={label} aria-multiselectable={multi || undefined}
          aria-activedescendant={`${id}-${active}`} onKeyDown={onListKey}>
          {options.map((o, i) => (
            <li key={String(o.value)} id={`${id}-${i}`} data-i={i} role="option" aria-selected={isOn(o)}
              className={`${i === active ? 'active' : ''}${isOn(o) ? ' chosen' : ''}`}
              onPointerMove={() => setActive(i)} onClick={() => pick(i)}>
              {o.dot && <i className="opt-dot" style={{ background: o.dot }} />}
              {o.icon}
              <span className="opt-words"><span>{o.label}</span>{o.hint && <small>{o.hint}</small>}</span>
              {isOn(o) && <svg className="opt-tick" width="14" height="14" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </span>
  );
}

// ---------------- DatePicker ----------------
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const ymd = (iso: string) => iso.split('-').map(Number) as [number, number, number];
const monthStart = (iso: string) => iso.slice(0, 8) + '01';
const shiftMonth = (iso: string, n: number) => {
  const [y, m, d] = ymd(iso);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const days = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, days)).padStart(2, '0')}`;
};
const weekday = (iso: string) => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
const longDate = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** required: a date must be picked (a phase's deadline), so there is no "No deadline". invalid: outlined in red. */
export function DatePicker({ value, onChange, today, label, display, mark, required = false, invalid = false }: {
  value: string | null; onChange: (v: string | null) => void; today: string; label: string; display: (v: string | null) => string; mark?: { date: string; label: string }; required?: boolean; invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(value || today);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const turning = useRef(false); // ‹ or › pressed by keyboard: stay on it, so pressing it again turns another month
  const close = () => setOpen(false);
  useDismiss(open, close, [btn, pop]);
  const placed = usePlacement(open, btn, pop);

  const show = () => { setFocus(value && isDate(value) ? value : today); setOpen(true); };
  useLayoutEffect(() => { if (turning.current) turning.current = false; else if (open) grid.current?.querySelector<HTMLElement>(`[data-d="${focus}"]`)?.focus({ preventScroll: true }); }, [open, focus]);

  const choose = (v: string | null) => {
    setOpen(false);
    btn.current?.focus();
    if (v === null || isDate(v)) onChange(v); // never a half-typed date
  };
  const turn = (e: React.MouseEvent, n: number) => { turning.current = document.activeElement === e.currentTarget; setFocus(shiftMonth(focus, n)); };
  const onKey = (e: KeyboardEvent) => {
    const step: Record<string, () => string> = {
      ArrowLeft: () => addDays(focus, -1), ArrowRight: () => addDays(focus, 1), ArrowUp: () => addDays(focus, -7), ArrowDown: () => addDays(focus, 7),
      PageUp: () => shiftMonth(focus, -1), PageDown: () => shiftMonth(focus, 1), Home: () => addDays(focus, -weekday(focus)), End: () => addDays(focus, 6 - weekday(focus)),
    };
    if (step[e.key]) { e.preventDefault(); setFocus(step[e.key]()); }
    else if (e.key === 'Tab') {
      // The calendar sits at the end of the page, so Tab goes round inside it. Esc leaves.
      const all = [...(pop.current?.querySelectorAll<HTMLElement>('button:not([tabindex="-1"])') || [])];
      const at = all.indexOf(document.activeElement as HTMLElement);
      e.preventDefault(); e.stopPropagation();
      all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
    }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); }
  };

  const first = monthStart(focus);
  const [y, m] = ymd(first);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = weekday(first);
  const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => (i < lead || i >= lead + days ? null : addDays(first, i - lead)));
  const nextMon = addDays(today, 7 - weekday(today));
  const quick: [string, string | null][] = [['Today', today], ['Tomorrow', addDays(today, 1)], ['Next Monday', nextMon], ['In 2 weeks', addDays(today, 14)]];

  return (
    <span className="field">
      <button ref={btn} type="button" className={`field-btn date${value ? '' : ' empty'}`} aria-haspopup="dialog" aria-expanded={open} aria-invalid={invalid || undefined} aria-required={required || undefined} aria-label={`${display(value)}. ${label}${value ? `, ${longDate(value)}` : required ? ', not picked yet' : ''}`}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); show(); } }}>
        <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5h12v11H4zM4 9h12M8 3v4M12 3v4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span className="field-value">{display(value)}</span>
      </button>
      {open && createPortal(
        <div ref={pop} className="pop glass datepop" style={placed} role="dialog" aria-label={label} onKeyDown={onKey}
          onBlur={(e) => { const to = e.relatedTarget as Node | null; if (to && !pop.current?.contains(to) && to !== btn.current) setOpen(false); }}>
          <div className="cal-head">
            <button type="button" className="cal-nav" onClick={(e) => turn(e, -1)} aria-label="Previous month">‹</button>
            <b aria-live="polite">{MONTHS[m - 1]} {y}</b>
            <button type="button" className="cal-nav" onClick={(e) => turn(e, 1)} aria-label="Next month">›</button>
          </div>
          <div className="cal-grid" ref={grid} role="group" aria-label={`${MONTHS[m - 1]} ${y}`}>
            {DOW.map((d) => <span key={d} className="cal-dow" aria-hidden="true">{d}</span>)}
            {cells.map((d, i) => d ? (
              <button key={d} type="button" data-d={d} tabIndex={d === focus ? 0 : -1}
                className={`cal-day${d === value ? ' chosen' : ''}${d === today ? ' today' : ''}${mark && d === mark.date ? ' marked' : ''}${d < today ? ' past' : ''}`}
                aria-label={`${longDate(d)}${d === today ? ', today' : ''}${mark && d === mark.date ? `, ${mark.label}` : ''}`} aria-pressed={d === value}
                onClick={() => choose(d)} onFocus={() => d !== focus && setFocus(d)}>
                {Number(d.slice(8))}
              </button>
            ) : <span key={`x${i}`} />)}
          </div>
          {mark && <p className="cal-key"><i />{mark.label}</p>}
          <div className="cal-quick">
            {quick.map(([l, v]) => <button key={l} type="button" onClick={() => choose(v)}>{l}</button>)}
            {!required && <button type="button" className="clear" aria-pressed={!value} onClick={() => choose(null)}>No deadline</button>}
          </div>
        </div>,
        document.body,
      )}
    </span>
  );
}
