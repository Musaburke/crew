import { useCallback, useEffect, useRef, useState } from 'react';
import { Fence } from './Fence';
import { Select } from './fields';
import { Icon } from './Icons';
import { Members } from './Members';
import { History, Mine, needsYou, Notes, Overview, Plan, PRs, TaskControls, TaskDetail, Tasks, type Ctx } from './pages';
import { Tour } from './Tour';
import type { Change, Ctx as LCtx } from './logic';
import { DEMO_TODAY, demoActivity, demoNotes, demoPhases, demoPRs, demoRepo, demoTasks, demoTeam, PAIRS, type Activity, type Note, type Task } from './demo';
import { ColourPicker, colourOf, firstName, Logo, ME, notesForMe, setMe, smooth } from './shared';

export { Logo };

const PAGES = ['overview', 'mine', 'tasks', 'prs', 'plan', 'members', 'notes', 'history'] as const;
type Page = (typeof PAGES)[number];
const TITLES: Record<Page, string> = { overview: 'Overview', mine: 'My tasks', tasks: 'Tasks', prs: 'Pull requests', plan: 'Plan', members: 'Members', notes: 'Notes', history: 'History' };
const GROUPS: [string, Page[]][] = [['Today', ['overview', 'mine']], ['Work', ['tasks', 'prs', 'plan']], ['Team', ['members', 'notes', 'history']]];
const TABS: Page[] = ['overview', 'mine', 'tasks', 'prs'];
const LCTX: LCtx = { today: DEMO_TODAY, team: demoTeam.map((p) => ({ login: p.login, name: p.name, role: p.role })), phases: demoPhases };

function readRoute(): { page: Page; sub?: string } {
  const [p, sub] = location.hash.slice(1).split('/');
  return { page: (PAGES as readonly string[]).includes(p) ? (p as Page) : 'overview', sub };
}

type Toast = { id: number; text: string; tone?: 'error' | 'warn'; undo?: () => void };
type Confirm = { title: string; message: string; yes: string; onYes: () => void };

export function App() {
  const [route, setRoute] = useState(readRoute);
  const [viewAs, setViewAs] = useState(() => localStorage.getItem('crew:viewAs') || 'amira');
  setMe(viewAs); // every helper reads the signed-in person from here, before this render
  const me = demoTeam.find((p) => p.login === viewAs) || demoTeam[0];
  const actor = { login: me.login, role: me.role };

  const [tasks, setTasks] = useState<Task[]>(demoTasks);
  const [notes, setNotes] = useState<Note[]>(demoNotes);
  const [activity, setActivity] = useState<Activity[]>(demoActivity);
  const [toast, setToast] = useState<Toast | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [flash, setFlash] = useState<number | null>(null);
  const [compose, setCompose] = useState<Ctx['compose']>(null);
  const [sheet, setSheet] = useState<number | null>(null);
  const [picker, setPicker] = useState<'side' | 'top' | null>(null);
  const [more, setMore] = useState(false);
  const [tour, setTour] = useState(() => {
    const forced = new URLSearchParams(location.search).has('tour');
    if (forced) history.replaceState(null, '', location.pathname + location.hash); // a shared ?tour link plays once, not on every reload
    return forced || (!localStorage.getItem('crew:tour') && !navigator.webdriver);
  });
  const [colours, setColours] = useState<{ main: string; accent: string }>(() => {
    try { return JSON.parse(localStorage.getItem('crew:colours') || '') as { main: string; accent: string }; } catch { return { main: PAIRS[0].main, accent: PAIRS[0].accent }; }
  });
  const [intro] = useState(() => !sessionStorage.getItem('crew:intro'));
  const [settled, setSettled] = useState(!intro);
  const toastTimer = useRef(0);

  useEffect(() => {
    document.documentElement.style.setProperty('--main', colours.main);
    document.documentElement.style.setProperty('--accent', colours.accent);
    localStorage.setItem('crew:colours', JSON.stringify(colours));
  }, [colours]);
  useEffect(() => { localStorage.setItem('crew:viewAs', viewAs); }, [viewAs]);
  useEffect(() => {
    if (!intro) return;
    sessionStorage.setItem('crew:intro', '1');
    const t = setTimeout(() => setSettled(true), 60);
    return () => clearTimeout(t);
  }, [intro]);
  useEffect(() => { document.title = `${TITLES[route.page]} · crew`; }, [route.page]);

  const say = useCallback((t: Omit<Toast, 'id'>) => {
    clearTimeout(toastTimer.current);
    setToast({ ...t, id: Date.now() });
    toastTimer.current = window.setTimeout(() => setToast(null), t.undo ? 7000 : 4500);
  }, []);

  const go = useCallback((to: string) => {
    const next = { page: (to.split('/')[0] || 'overview') as Page, sub: to.split('/')[1] };
    smooth(() => {
      const samePage = next.page === readRoute().page;
      history.pushState(null, '', `#${to}`);
      setRoute(next);
      setMore(false);
      if (!samePage) scrollTo({ top: 0 });
    });
  }, []);

  // Every task change goes through here: confirm when asked, apply, log it, offer undo.
  const runTasks = (op: (confirmed: boolean) => Change<Task[]>, n?: number): string | null => {
    const apply = (r: Change<Task[]>) => {
      if (!r.ok) { if (r.error) say({ text: r.error, tone: 'error' }); return r.error || null; }
      if (r.unchanged) return null;
      const before = tasks, beforeAct = activity;
      setTasks(r.value);
      setActivity([{ who: actor.login, kind: 'task', text: r.activity, ago: 0 }, ...activity]);
      const num = n ?? r.value[r.value.length - 1]?.number;
      setFlash(num ?? null);
      setTimeout(() => setFlash(null), 1600);
      say({ text: `You ${r.activity}.${r.warning ? ' ' + r.warning : ''}`, tone: r.warning ? 'warn' : undefined, undo: () => { setTasks(before); setActivity(beforeAct); say({ text: 'Undone.' }); } });
      return null;
    };
    const first = op(false);
    if (!first.ok && first.confirm) {
      setConfirm({ title: 'Change who has this task?', message: first.confirm, yes: 'Yes, change it', onYes: () => apply(op(true)) });
      return null;
    }
    return apply(first);
  };
  const runNotes = (op: () => Change<Note[]>): string | null => {
    const r = op();
    if (!r.ok) return r.error || 'Something is missing.';
    const before = notes;
    setNotes(r.value);
    setActivity([{ who: actor.login, kind: 'note', text: r.activity, ago: 0 }, ...activity]);
    say({ text: 'Note posted.', undo: () => { setNotes(before); say({ text: 'Undone.' }); } });
    return null;
  };
  const writeNote = (to: string, about: string) => { setSheet(null); setCompose({ to, about, key: Date.now() }); go('notes'); };

  useEffect(() => {
    const onPop = () => smooth(() => setRoute(readRoute()));
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || tour) return;
      if (confirm) setConfirm(null);
      else if (sheet !== null) setSheet(null);
      else if (picker) setPicker(null);
      else if (more) setMore(false);
      else if (route.page === 'members' && route.sub) go('members');
    };
    addEventListener('popstate', onPop);
    addEventListener('keydown', onKey);
    return () => { removeEventListener('popstate', onPop); removeEventListener('keydown', onKey); };
  }, [picker, more, route, go, confirm, sheet, tour]);

  // Plain links inside pages (href="#tasks/unassigned") go through the same router.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest('a');
      const href = a?.getAttribute('href');
      if (!href?.startsWith('#') || e.metaKey || e.ctrlKey || e.defaultPrevented) return;
      e.preventDefault();
      go(href.slice(1));
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [go]);

  const counts: Partial<Record<Page, { n: number; tone?: 'accent' }>> = {
    overview: { n: needsYou(tasks, notes).length, tone: 'accent' },
    mine: { n: tasks.filter((t) => t.assignee === ME && t.state !== 'done').length },
    tasks: { n: tasks.filter((t) => t.state !== 'done').length },
    prs: { n: demoPRs.length },
    members: { n: demoTeam.length },
    notes: { n: notesForMe(notes, tasks).length, tone: 'accent' },
  };
  const navItem = (p: Page) => (
    <a key={p} href={`#${p}`} className="nav-item" role="listitem" aria-current={route.page === p ? 'page' : undefined}>
      <Icon name={p} />
      <span>{TITLES[p]}</span>
      {counts[p] && counts[p]!.n > 0 && <span className={`pill${counts[p]!.tone ? ' ' + counts[p]!.tone : ''}`}>{counts[p]!.n}</span>}
    </a>
  );
  const ctx: Ctx = {
    main: colours.main, tasks, notes, activity, go, sub: route.sub, actor, lctx: LCTX, flash, runTasks, runNotes, compose,
    askChange: (t) => writeNote(t.assignee || 'all', `#${t.number}`),
    noteAbout: (t) => writeNote(t.assignee && t.assignee !== ME ? t.assignee : 'all', `#${t.number}`),
    openTask: setSheet,
  };
  const pickColours = (m: string, a: string) => setColours({ main: m, accent: a });
  const viewAsSelect = (
    <Select label="Viewing as" value={viewAs} className="view-as"
      options={demoTeam.map((p) => ({ value: p.login, label: p.name, hint: p.role === 'lead' ? 'Lead: can assign anyone' : 'Member: own tasks only', dot: colourOf(p.login, colours.main) }))}
      onChange={(v) => { setViewAs(v); say({ text: `Now viewing as ${firstName(v)}.` }); }} />
  );
  const page = {
    overview: <Overview {...ctx} />, mine: <Mine {...ctx} />, tasks: <Tasks {...ctx} />, prs: <PRs {...ctx} />,
    plan: <Plan {...ctx} />, history: <History {...ctx} />, members: <Members main={colours.main} tasks={tasks} go={go} sub={route.sub} />, notes: <Notes {...ctx} />,
  }[route.page];
  const sheetTask = sheet !== null ? tasks.find((t) => t.number === sheet) : undefined;

  return (
    <>
      <Fence mode="low" />
      {intro && <div className={`fence-veil${settled ? ' gone' : ''}`} aria-hidden="true" />}
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>

      <div className={`shell${settled ? '' : ' rising'}`}>
        <aside className="sidebar glass" aria-label="crew">
          <a className="brand" href="#overview" aria-label="crew, overview"><Logo />crew</a>
          <div className="repo-switch">
            <span className="repo-owner">{demoRepo.owner} /</span>
            <strong>{demoRepo.name}</strong>
            <span className="sample">sample data</span>
          </div>
          <nav aria-label="Sections">
            {GROUPS.map(([label, items]) => (
              <div key={label} className="nav-group">
                <p className="nav-label" id={`g-${label}`}>{label}</p>
                <div role="list" aria-labelledby={`g-${label}`}>{items.map(navItem)}</div>
              </div>
            ))}
          </nav>
          <div className="side-foot">
            <button type="button" className="tour-again" onClick={() => setTour(true)}>Take the tour</button>
            <div className="me">
              <span className="avatar" aria-hidden="true" style={{ background: `color-mix(in oklab, ${colours.main} 30%, #1a1a1d)` }}>{me.name[0]}</span>
              <div className="me-words"><span className="me-label">Viewing as</span>{viewAsSelect}</div>
              <button className="swatch" aria-label="Choose your colours" aria-expanded={picker === 'side'} onClick={() => setPicker((v) => (v === 'side' ? null : 'side'))} />
              {picker === 'side' && <ColourPicker className="up" main={colours.main} accent={colours.accent} onPick={pickColours} onClose={() => setPicker(null)} />}
            </div>
          </div>
        </aside>

        <header className="mobile-top glass">
          <a className="brand" href="#overview" aria-label="crew, overview"><Logo size={22} /></a>
          <span className="mobile-title">{TITLES[route.page]}</span>
          <span className="sample">sample data</span>
          <button className="swatch" aria-label="Choose your colours" aria-expanded={picker === 'top'} onClick={() => setPicker((v) => (v === 'top' ? null : 'top'))} />
          {picker === 'top' && <ColourPicker className="down" main={colours.main} accent={colours.accent} onPick={pickColours} onClose={() => setPicker(null)} />}
        </header>

        <main id="main" className="main" tabIndex={-1} key={`${route.page}-${viewAs}`}>
          {page}
        </main>
      </div>

      <nav className="tabbar glass" aria-label="Sections">
        {TABS.map((p) => (
          <a key={p} href={`#${p}`} aria-current={route.page === p ? 'page' : undefined}>
            <span className="tab-icon"><Icon name={p} size={20} />{counts[p]?.tone && counts[p]!.n > 0 && <i />}</span>
            {p === 'prs' ? 'PRs' : TITLES[p]}
          </a>
        ))}
        <button aria-expanded={more} aria-current={!TABS.includes(route.page) ? 'page' : undefined} onClick={() => setMore((v) => !v)}>
          <span className="tab-icon"><Icon name="more" size={20} />{counts.notes!.n > 0 && <i />}</span>More
        </button>
      </nav>
      {more && (
        <>
          <div className="sheet-scrim" onClick={() => setMore(false)} />
          <div className="sheet glass" role="dialog" aria-label="More sections">
            <div role="list">{(['plan', 'members', 'notes', 'history'] as Page[]).map(navItem)}</div>
            <div className="sheet-foot"><span className="me-label">Viewing as</span>{viewAsSelect}<button type="button" className="tour-again" onClick={() => { setMore(false); setTour(true); }}>Take the tour</button></div>
          </div>
        </>
      )}

      {sheetTask && (
        <>
          <div className="modal-scrim" onClick={() => setSheet(null)} />
          <div className="task-sheet glass" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
            <div className="sheet-head">
              <h2 id="sheet-title">#{sheetTask.number} {sheetTask.title}</h2>
              <button type="button" className="close" onClick={() => setSheet(null)} autoFocus>Close</button>
            </div>
            <TaskControls t={sheetTask} c={ctx} />
            <TaskDetail t={sheetTask} c={ctx} />
          </div>
        </>
      )}

      {confirm && (
        <>
          <div className="modal-scrim" onClick={() => setConfirm(null)} />
          <div className="confirm glass" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text">
            <h2 id="confirm-title">{confirm.title}</h2>
            <p id="confirm-text">{confirm.message}</p>
            <div className="form-actions">
              <button type="button" className="btn-quiet small" onClick={() => setConfirm(null)} autoFocus>Cancel</button>
              <button type="button" className="btn small" onClick={() => { const c = confirm; setConfirm(null); c.onYes(); }}>{confirm.yes}</button>
            </div>
          </div>
        </>
      )}

      <div className="toast-wrap" aria-live="polite">
        {toast && (
          <div key={toast.id} className={`toast glass${toast.tone ? ' ' + toast.tone : ''}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
            <span>{toast.text}</span>
            {toast.undo && <button type="button" onClick={() => { const u = toast.undo!; setToast(null); u(); }}>Undo</button>}
          </div>
        )}
      </div>

      {tour && settled && <Tour go={go} onClose={() => setTour(false)} />}
    </>
  );
}
