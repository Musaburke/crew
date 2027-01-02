import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** First-visit tour: a spotlight on one part of the page and a short glass note beside it. Skip any time. */
type Step = { route?: string; target?: string; mobileTarget?: string; title: string; text: string; mobileText?: string };
const STEPS_ALL: Step[] = [
  { title: 'Welcome to crew', text: 'This is where your team sees who is doing what, what is due and what needs you. The tour takes about a minute.' },
  { target: '.sidebar nav', mobileTarget: '.tabbar', title: 'Everything lives here', text: 'Today is about you, Work is the project, Team is people and notes. The numbers show what is waiting.', mobileText: 'Your main pages. The plan, ideas, people and notes are under More. A dot means something is waiting.' },
  { route: 'overview', target: '.ov-stats', title: 'Overview', text: 'The numbers first. Hover a bar to see the task behind it. “Needs you” lists anything waiting on you, like a review or a note.', mobileText: 'The numbers first. “Needs you” lists anything waiting on you, like a review or a note.' },
  { route: 'mine', target: '.main .panel', title: 'My tasks', text: 'Everything assigned to you, soonest first. Open a task to see its checklist, notes and history.' },
  { route: 'tasks', target: '.main .panel', title: 'Tasks', text: 'Take a free task, set your dates, or hand your work to someone. Other people’s tasks are locked; ask them, or a lead, to change them.' },
  { route: 'plan', target: '.steps', title: 'Plan', text: 'The phases in order. “You are here” marks the current one, and each phase says whether it is on track, at risk or late.' },
  { route: 'members', target: '.map', title: 'Members', text: 'How the team connects: who shares a file, who asked who for a review, who works in the same area.' },
  { route: 'notes', target: '.note-tabs', title: 'Notes and handoffs', text: 'Notes for you, and the handoffs each Claude leaves when a chat ends, so nobody loses their place.' },
  { target: '.me .swatch', mobileTarget: '.mobile-top .swatch', title: 'Your colours', text: 'Dark or light, and a colour pair for yourself. Your teammates keep theirs, so everyone is easy to spot.' },
  { route: 'overview', title: 'You’re set', text: 'You can take this tour again from How crew works, at the bottom of the sidebar.', mobileText: 'You can take this tour again from How crew works, under More.' },
];

type Rect = { top: number; left: number; width: number; height: number } | null;

/** Where to go when a tour of the sample team ends: the dashboard it was started from (same site only). */
export function tourBack(): string | null {
  const back = sessionStorage.getItem('crew:tourBack');
  try { return back && new URL(back).origin === location.origin ? back : null; } catch { return null; }
}

export function Tour({ go, onClose }: { go: (r: string, o?: { replace?: boolean }) => void; onClose: () => void }) {
  // Started from a real dashboard: the tour runs on the sample team, so every page has something to show.
  const fromLive = useRef(Boolean(tourBack())).current;
  const STEPS = fromLive ? STEPS_ALL.map((s, n) => n === 0 ? { ...s, text: `${s.text} It uses a sample team, so every page has something in it. You go back to your own dashboard at the end.` } : n === STEPS_ALL.length - 1 ? { ...s, mobileText: undefined, text: 'Take it again any time from How crew works. Now back to your own dashboard.' } : s) : STEPS_ALL;
  // Tour steps swap pages without filling the Back button's history, and closing returns to where you were.
  const startedOn = useRef(location.hash.slice(1) || 'overview');
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect>(null);
  const [tipPos, setTipPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const tip = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const step = STEPS[i];
  const mobile = matchMedia('(max-width: 900px)').matches;
  const last = i === STEPS.length - 1;

  const measure = useCallback(() => {
    const sel = (mobile && step.mobileTarget) || step.target;
    const el = sel ? document.querySelector<HTMLElement>(sel) : null;
    if (!el) { setRect(null); return; }
    const r = el.getBoundingClientRect();
    const pad = 8;
    setRect({ top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: Math.min(r.height + pad * 2, innerHeight - 24) });
  }, [step, mobile]);

  // Go to the step's page, bring its part into view, then light it.
  useEffect(() => {
    if (step.route) go(step.route, { replace: true });
    let raf = 0;
    const t = setTimeout(() => {
      const sel = (mobile && step.mobileTarget) || step.target;
      const el = sel ? document.querySelector<HTMLElement>(sel) : null;
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      el?.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
      raf = requestAnimationFrame(() => setTimeout(measure, still ? 0 : 380));
    }, step.route ? 120 : 0);
    return () => { clearTimeout(t); cancelAnimationFrame(raf); };
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    addEventListener('resize', measure);
    addEventListener('scroll', measure, true);
    return () => { removeEventListener('resize', measure); removeEventListener('scroll', measure, true); };
  }, [measure]);

  // Place the note beside the lit part: below if there is room, else above, right or left of it. When nothing is free
  // (a phone), it goes to the top or bottom edge of the screen, whichever hides less of what it is talking about.
  useLayoutEffect(() => {
    const box = tip.current?.getBoundingClientRect();
    const w = box?.width || 340, h = box?.height || 200, m = 16;
    if (!rect) { setTipPos({ top: innerHeight / 2 - h / 2, left: innerWidth / 2 - w / 2 }); return; }
    const gap = 14, bottom = rect.top + rect.height, right = rect.left + rect.width;
    const fits = bottom + gap + h <= innerHeight - m || rect.top - gap - h >= m;
    const side = fits ? 0 : right + gap + w <= innerWidth - m ? right + gap : rect.left - gap - w >= m ? rect.left - gap - w : 0;
    if (side) { setTipPos({ top: Math.max(m, Math.min(innerHeight - h - m, rect.top)), left: side }); return; }
    let top = bottom + gap;
    if (top + h > innerHeight - m) top = rect.top - h - gap;
    if (top < m) top = Math.max(0, bottom - (innerHeight - h - m)) <= Math.max(0, m + h - rect.top) ? Math.max(m, innerHeight - h - m) : m;
    const left = Math.min(innerWidth - w - m, Math.max(m, rect.left + Math.min(24, rect.width / 2 - w / 2 + rect.width / 2 - 24)));
    setTipPos({ top, left });
  }, [rect, i]);

  useEffect(() => { next.current?.focus(); }, [i]);

  const finish = useCallback(() => {
    localStorage.setItem('crew:tour', 'done');
    const back = tourBack();
    if (back) { sessionStorage.removeItem('crew:tourBack'); location.href = back; return; }
    go(startedOn.current, { replace: true }); onClose();
  }, [onClose, go]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); }
      else if (e.key === 'ArrowRight' && !last) setI((n) => n + 1);
      else if (e.key === 'ArrowLeft' && i > 0) setI((n) => n - 1);
      else if (e.key === 'Tab') {
        // Keep focus inside the tour note.
        const f = tip.current?.querySelectorAll<HTMLElement>('button');
        if (!f?.length) return;
        const first = f[0], end = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); end.focus(); }
        else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first.focus(); }
      }
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [i, last, finish]);

  return (
    <div className="tour" aria-live="polite">
      <div className={`tour-hole${rect ? '' : ' none'}`} style={rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : undefined} />
      <div ref={tip} className="tour-tip glass" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text" style={{ top: tipPos.top, left: tipPos.left }}>
        <p className="tour-count">Step {i + 1} of {STEPS.length}</p>
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-text">{(mobile && step.mobileText) || step.text}</p>
        <div className="tour-dots" aria-hidden="true">{STEPS.map((_, n) => <i key={n} className={n === i ? 'on' : n < i ? 'seen' : ''} />)}</div>
        <div className="tour-actions">
          {!last && <button type="button" className="tour-skip" onClick={finish}>Skip tour</button>}
          <span className="spacer" />
          {i > 0 && <button type="button" className="btn-quiet small" onClick={() => setI(i - 1)}>Back</button>}
          <button ref={next} type="button" className="btn small" onClick={() => (last ? finish() : setI(i + 1))}>{i === 0 ? 'Show me' : last ? (fromLive ? 'Back to my dashboard' : 'Start using crew') : 'Next'}</button>
        </div>
      </div>
    </div>
  );
}
