import { RepoPicker } from './RepoPicker';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useModal } from './useModal';
import { Select } from './fields';
import { Icon } from './Icons';
import { justUpdated, watchUpdates } from './update';
import { Members } from './Members';
import { Settings } from './Settings';
import { History, Ideas, Mine, needsYou, NewTask, NoteWriter, Notes, Overview, Plan, PRs, canResend, Resend, TaskControls, TaskDetail, Tasks, type Ctx, type Lost, type Unsent } from './pages';
import { Tour } from './Tour';
import { How } from './How';
import { Setup, setupHidden, showSetup } from './Setup';
import { andList, awaitsMe, byBacking, undoChange, voidOffers, type Change, type Ctx as LCtx, type Idea, type Phase } from './logic';
import { demoTeam, PAIRS, type Activity, type Note, type Task } from './demo';
import { reverseOf, runAction, taskOf, type ActionInput, type Board } from '../../core/actions';
import type { Snapshot } from '../../core/types';
import { setSnapshot, store } from './store';
import { applied, boardChanged, currentRepo, goLive, HOSTED, loadSnapshot, readSince, sendAction, SignedOut, subscribe, Unsure } from './api';
import { planDraftKey, Avatar, Backdrop, ColourPicker, colourOf, firstName, Logo, ME, notesForMe, repoUrl, savedLook, setMe, smooth, wearLook, type Look } from './shared';
import { Profile } from './Profile';

export { Logo };

const PAGES = ['overview', 'mine', 'tasks', 'prs', 'plan', 'ideas', 'members', 'notes', 'history', 'settings', 'how'] as const;
type Page = (typeof PAGES)[number];
const TITLES: Record<Page, string> = { overview: 'Overview', mine: 'My tasks', tasks: 'Tasks', prs: 'Pull requests', plan: 'Plan', ideas: 'Ideas', members: 'Members', notes: 'Notes', history: 'History', settings: 'Settings', how: 'How crew works' };
const GROUPS: [string, Page[]][] = [['Today', ['overview', 'mine']], ['Work', ['tasks', 'prs', 'plan', 'ideas']], ['Team', ['members', 'notes', 'history']]];
const TABS: Page[] = ['overview', 'mine', 'tasks', 'prs'];
/** Keys 1 to 9, then 0, open the pages in the sidebar's order. */
/** Settings is pinned in the sidebar foot, so it is always visible; it keeps the last key. */
const KEY_PAGES: Page[] = [...GROUPS.flatMap(([, items]) => items), 'settings'];
/** "/app" is the real dashboard (crew's local server, later the hosted one); "/demo" is the sample team. */
export const LIVE = location.pathname.replace(/\/$/, '') === '/app';
const HEX = /^#[0-9a-f]{6}$/i;
/** Saved colours, only if they are real #rrggbb values; anything else falls back to the default pair. */
function savedColours() {
  try {
    const c = JSON.parse(localStorage.getItem('crew:colours') || '');
    if (HEX.test(c?.main) && HEX.test(c?.accent)) return { main: c.main as string, accent: c.accent as string };
  } catch { /* fall through */ }
  return { main: PAIRS[0].main, accent: PAIRS[0].accent };
}

function readRoute(): { page: Page; sub?: string } {
  const [p, sub] = location.hash.slice(1).split('?')[0].split('/');
  return { page: (PAGES as readonly string[]).includes(p) ? (p as Page) : 'overview', sub };
}

type Toast = { id: number; text: string; tone?: 'error' | 'warn'; undo?: () => void };
/** danger: can't be taken back, or lands on someone else's work or the whole team. Shown in red. */
type Confirm = { title: string; message: string; yes: string; onYes: () => void; danger?: boolean };
/** quiet: errors show by the field, not in a toast. confirmed: the person already said yes. base: the version an
 * undo is checked against. undo: this is an undo, so it doesn't offer another. */
type ActOpts = { quiet?: boolean; confirmed?: boolean; base?: string; undo?: boolean; lost?: Lost };

/** The real dashboard: load GitHub's data first, then show the same App on it. */
export function Live() {
  const picking = HOSTED && (!currentRepo() || new URLSearchParams(location.search).has('pick'));
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (picking) return;
    let gone = false;
    // One quiet retry first: a blip on the way to GitHub shouldn't land anyone on the error page.
    const retry = () => new Promise<void>((r) => setTimeout(r, 1200)).then(() => { if (gone) throw new Error('gone'); return loadSnapshot(true); });
    loadSnapshot(true).catch(retry).then((s) => { if (gone) return; setSnapshot(s); applied(); store.live = true; setSnap(s); }).catch((e: Error) => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [picking]);
  if (picking) return <RepoPicker />;
  if (snap) return <App />;
  return (
    <>
      <Backdrop look={savedLook()} />
      <main className="loading" aria-live="polite">
        <Logo size={34} />
        {error ? <><h1>The dashboard couldn’t load</h1><p>{error}</p><div className="loading-actions"><button type="button" className="btn small" onClick={() => location.reload()}>Try again</button>{HOSTED && <a className="btn-quiet small" href="/app?pick">Pick another repo</a>}</div></> : <p>Loading your team from GitHub…</p>}
      </main>
    </>
  );
}

export function App() {
  const live = store.live;
  const [route, setRoute] = useState(readRoute);
  const [viewAs, setViewAs] = useState(() => (live ? store.snap.me : localStorage.getItem('crew:viewAs') || 'amira'));
  const [, setVersion] = useState(0); // a new snapshot from GitHub re-renders everything
  setMe(live ? store.snap.me : viewAs); // every helper reads the signed-in person from here, before this render
  const snap = store.snap;
  const me = snap.team.find((p) => p.login === (live ? snap.me : viewAs)) || (live ? { login: snap.me, name: snap.me, role: 'member' as const } : demoTeam[0]);
  // Someone not in crew.json can look but not change anything: the rules treat them as a member of nothing.
  const actor = { login: me.login, role: me.role };
  const [phases, setPhasesState] = useState<Phase[]>(snap.phases);
  const [planDoc, setPlanDocState] = useState(snap.planDoc);
  // Latest copies for changes that run later (a confirm, an undo), like tasksRef below.
  const phasesRef = useRef(phases);
  const planRef = useRef(planDoc);
  const setPhases = (next: Phase[]) => { phasesRef.current = next; setPhasesState(next); };
  const setPlanDoc = (next: string) => { planRef.current = next; setPlanDocState(next); };
  const [settings, setSettingsState] = useState(snap.settings);
  const settingsRef = useRef(settings);
  const setSettings = (next: typeof settings) => { settingsRef.current = next; setSettingsState(next); };
  // Everything the pages show comes from here: sample data in /demo, GitHub's snapshot in the real dashboard.
  const DATA: Ctx['data'] = { team: snap.team, prs: snap.prs, donePrs: snap.donePrs || [], clashes: snap.clashes, phases, planDoc, mainChecks: snap.mainChecks, settings, deleteBranchOnMerge: snap.deleteBranchOnMerge, release: snap.release };
  const LCTX: LCtx = { today: snap.today, team: snap.team.map((p) => ({ login: p.login, name: p.name, role: p.role })), phases, branches: live ? snap.branches : undefined };

  const [tasks, setTasksState] = useState<Task[]>(() => voidOffers(snap.tasks, LCTX));
  // The latest tasks, for changes that run later (a confirm, an undo): never a copy from an older screen.
  const tasksRef = useRef(tasks);
  const setTasks = (next: Task[]) => { tasksRef.current = next; setTasksState(next); };
  const [opened, setOpened] = useState<Set<number>>(() => new Set(new URLSearchParams(location.hash.split('?')[1] || '').getAll('open').map(Number).filter(Boolean)));
  const [notes, setNotesState] = useState<Note[]>(snap.notes);
  const notesRef = useRef(notes);
  const setNotes = (next: Note[]) => { notesRef.current = next; setNotesState(next); };
  const [ideas, setIdeasState] = useState<Idea[]>(snap.ideas || []);
  const ideasRef = useRef(ideas);
  const setIdeas = (next: Idea[]) => { ideasRef.current = next; setIdeasState(next); };
  const [profile, setProfile] = useState(false);
  const [activity, setActivity] = useState<Activity[]>(snap.activity);
  const [toast, setToast] = useState<Toast | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [flash, setFlash] = useState<number | null>(null);
  const [compose, setCompose] = useState<Ctx['compose']>(null);
  const [newTask, setNewTask] = useState(false);
  // Typed text GitHub didn't take. Kept for this tab too, so it is still here after signing in again or a reload.
  const unsentKey = `crew:unsent:${snap.repo.owner}/${snap.repo.name}`;
  const [unsent, setUnsentState] = useState<Unsent[]>(() => { try { return live ? JSON.parse(sessionStorage.getItem(unsentKey) || '[]') : []; } catch { return []; } });
  const unsentRef = useRef(unsent);
  const setUnsent = (next: Unsent[]) => {
    unsentRef.current = next; setUnsentState(next);
    try { if (next.length) sessionStorage.setItem(unsentKey, JSON.stringify(next)); else sessionStorage.removeItem(unsentKey); } catch { /* storage full or off: it is still on screen */ }
  };
  const [resend, setResend] = useState<Unsent | null>(null);
  // Its card opens by itself, but never on top of another one or in the middle of typing something else.
  useEffect(() => {
    if (!unsent.length || resend) return undefined;
    const look = () => {
      const el = document.activeElement as HTMLInputElement | null;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]') || (el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && el.value)) return;
      setToast(null); // the card says it, and on a phone the message would sit on its buttons
      setResend(unsentRef.current[0] || null);
    };
    const t = setInterval(look, 400);
    look();
    return () => clearInterval(t);
  }, [unsent, resend]);
  const [sheet, setSheet] = useState<number | null>(null);
  const [picker, setPicker] = useState<'side' | 'top' | null>(null);
  const [more, setMore] = useState(false);
  const [keys, setKeys] = useState(false);
  const [setupRev, setSetupRev] = useState(0);
  const [picked, setPicked] = useState(() => localStorage.getItem('crew:colours-picked') === '1');
  const [tour, setTour] = useState(() => {
    const forced = new URLSearchParams(location.search).has('tour');
    if (forced) history.replaceState(null, '', location.pathname + location.hash); // a shared ?tour link plays once, not on every reload
    // A first visit opens on How crew works; its button starts the tour. Later visits open where they were.
    if (!forced && !localStorage.getItem('crew:how') && !localStorage.getItem('crew:tour') && !navigator.webdriver && !location.hash) { localStorage.setItem('crew:how', 'seen'); history.replaceState(null, '', `${location.pathname}${location.search}#how`); }
    return forced;
  });
  const [colours, setColours] = useState<{ main: string; accent: string }>(savedColours);
  const [look, setLook] = useState<Look>(savedLook);
  useLayoutEffect(() => { wearLook(look); localStorage.setItem('crew:look', JSON.stringify(look)); }, [look]);
  const [intro] = useState(() => !sessionStorage.getItem('crew:intro'));
  const [settled, setSettled] = useState(!intro);
  const toastTimer = useRef(0);

  useEffect(() => {
    document.documentElement.style.setProperty('--pm', colours.main);
    document.documentElement.style.setProperty('--pa', colours.accent);
    localStorage.setItem('crew:colours', JSON.stringify(colours));
  }, [colours]);
  useEffect(() => { if (!live) localStorage.setItem('crew:viewAs', viewAs); }, [viewAs, live]);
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

  // A newer crew went live: move to it by itself when nothing is being typed, then say so once.
  useEffect(() => {
    if (justUpdated()) say({ text: 'crew updated.' });
    return import.meta.env.DEV ? undefined : watchUpdates();
  }, [say]);

  // Arrived from "Sign in with GitHub" before sign-in is live: say so once, then tidy the address.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (!q.has('soon')) return;
    q.delete('soon');
    history.replaceState(history.state, '', `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`);
    say({ text: 'Sign-in comes soon. This is a sample team to try in the meantime.' });
  }, [say]);
  // Closing the More menu puts the page behind back where it was scrolled, after the new page is in: go to the top after that.
  const toTop = useRef(false);
  useEffect(() => { if (toTop.current) { toTop.current = false; scrollTo({ top: 0 }); } }, [route]);
  const go = useCallback((to: string, opts: { replace?: boolean } = {}) => {
    const next = { page: (to.split('/')[0] || 'overview') as Page, sub: to.split('/')[1] };
    smooth(() => {
      const samePage = next.page === readRoute().page;
      history[opts.replace ? 'replaceState' : 'pushState'](null, '', `#${to}`);
      setRoute(next);
      setMore(false);
      if (!samePage) { toTop.current = true; scrollTo({ top: 0 }); }
    });
  }, []);

  const lctx = (): LCtx => ({ ...LCTX, now: new Date().toISOString() });
  void viewAs;
  const log = (kind: Activity['kind'], text: string) => setActivity((a) => [{ who: actor.login, kind, text, ago: 0 }, ...a]);
  const flashTask = (num: number | null) => {
    setFlash(num);
    setTimeout(() => setFlash(null), 1600);
    // A task that moved to another group stays open and comes into view where it landed.
    if (num !== null) requestAnimationFrame(() => document.getElementById(`task-${num}`)?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  };

  // Every task change goes through here: confirm when asked, apply, log it, offer undo. Each op runs on the
  // tasks as they are at that moment, so a confirm or undo never works from an older copy.
  const runTasks = (op: (current: Task[], confirmed: boolean) => Change<Task[]>, n?: number, opts: ActOpts = {}, wire?: ActionInput): string | null => {
    const apply = (confirmed: boolean) => {
      const before = tasksRef.current;
      const r = op(before, confirmed);
      if (!r.ok) { if (r.error && !opts.quiet) say({ text: r.error, tone: 'error' }); return r.error || null; }
      if (r.unchanged) return null;
      // A new task on GitHub gets its number from GitHub's answer; until then it has a stand-in and shows as "New".
      const pending = live && wire?.name === 'createTask' ? -Date.now() : undefined;
      const after = pending ? r.value.map((t, i) => (i === r.value.length - 1 ? { ...t, number: pending } : t)) : r.value;
      setTasks(after);
      log('task', r.activity);
      flashTask(n ?? after[after.length - 1]?.number ?? null);
      if (live && wire) {
        const board = (ts: Task[]): Board => ({ tasks: ts, notes: notesRef.current, phases: phasesRef.current, planDoc: planRef.current });
        save(wire, confirmed || Boolean(opts.confirmed), opts.base ?? (n !== undefined ? before.find((t) => t.number === n)?.updatedAt : undefined), r, opts.undo ? undefined : { before: board(before), after: board(after) }, false, pending, opts.lost);
        return null;
      }
      // The sample team offers Undo only where the real dashboard can (reverseOf), so both behave the same.
      const canUndo = !wire || Boolean(reverseOf(wire, { tasks: before, notes: notesRef.current, phases: phasesRef.current }, { tasks: after, notes: notesRef.current, phases: phasesRef.current }));
      say({
        text: `You ${r.activity}.${r.warning ? ' ' + r.warning : ''}`, tone: r.warning ? 'warn' : undefined,
        ...(canUndo ? { undo: () => {
          const u = undoChange(tasksRef.current, before, after, actor, lctx(), r.activity);
          if (!u.ok) { say({ text: u.error || 'This can’t be undone.', tone: 'error' }); return; }
          setTasks(u.value);
          log('task', u.activity);
          say({ text: 'Undone.' });
        } } : {}),
      });
      return null;
    };
    const first = op(tasksRef.current, Boolean(opts.confirmed));
    if (!first.ok && first.confirm) {
      setConfirm({ title: first.confirmTitle || 'Are you sure?', message: first.confirm, yes: first.confirmYes || 'Yes', danger: first.danger, onYes: () => apply(true) });
      return null;
    }
    return apply(false);
  };
  // The real dashboard: the change is already on screen; GitHub gets it now. The server checks it again on fresh
  // data, so a change someone else made in the meantime is never overwritten. Then the screen shows GitHub's copy.
  const saving = useRef(0);
  const applySnap = (s: Snapshot) => {
    setSnapshot(s);
    setTasks(voidOffers(s.tasks, { ...LCTX, phases: s.phases, team: s.team.map((p) => ({ login: p.login, name: p.name, role: p.role })) }));
    setNotes(s.notes); setIdeas(s.ideas || []); setActivity(s.activity); setPhases(s.phases); setPlanDoc(s.planDoc); setSettings(s.settings); setVersion((v) => v + 1);
  };
  // Undo here is the opposite change, sent through the same rules on GitHub's current copy (reverseOf), so it is
  // refused with a reason if the task moved on. Changes with no safe opposite simply don't offer Undo.
  // Changes to one task go one after another. Sent together, each one writes the description it read before the other
  // landed, so of three quick ticks only one stayed. `moved`: the version this page's own save turned another into, so
  // the next one in line isn't refused as someone else's change.
  const line = useRef(new Map<number, Promise<unknown>>());
  const moved = useRef(new Map<string, string>());
  const send = (a: ActionInput, confirmed: boolean, base: string | undefined) => {
    const n = taskOf(a);
    if (n === null) return sendAction(a, confirmed, base);
    const go = async () => {
      let from = base;
      while (from && moved.current.has(`${n} ${from}`)) from = moved.current.get(`${n} ${from}`);
      const out = await sendAction(a, confirmed, from);
      if (out.ok && from && out.updatedAt && out.updatedAt > from) moved.current.set(`${n} ${from}`, out.updatedAt);
      return out;
    };
    const before = line.current.get(n);
    const mine = before ? before.then(go, go) : go();
    line.current.set(n, mine);
    return mine;
  };
  const save = (a: ActionInput, confirmed: boolean, base: string | undefined, r: { activity: string; warning?: string }, sides?: { before: Board; after: Board }, quiet = false, pending?: number, lost?: Lost) => {
    saving.current++;
    if (!quiet) say({ text: pending ? 'Saving: adding the task on GitHub…' : `Saving: you ${r.activity}…` });
    // A new task that GitHub didn't make leaves the screen; one it made takes GitHub's number straight away.
    const unmade = () => { if (pending) setTasks(tasksRef.current.filter((t) => t.number !== pending)); };
    // Not saved: take the change off the screen (unless something newer is already there) and keep what was typed.
    const failed = (why: string, leaving = false, unsure = false) => {
      unmade();
      if (sides) {
        const { before: b, after: f } = sides;
        if (tasksRef.current === f.tasks) setTasks(b.tasks);
        else {
          // Something newer is on screen: take back only what this change did to its own task.
          const n = taskOf(a), was = b.tasks.find((t) => t.number === n), made = f.tasks.find((t) => t.number === n);
          const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
          if (was && made) setTasks(tasksRef.current.map((t) => (t.number === n ? { ...t, ...Object.fromEntries((Object.keys({ ...was, ...made }) as (keyof Task)[]).filter((k) => !same(was[k], made[k]) && same(t[k], made[k])).map((k) => [k, was[k]])) } : t)));
        }
        if (notesRef.current === f.notes) setNotes(b.notes);
        if (phasesRef.current === f.phases) setPhases(b.phases);
        if (f.ideas && b.ideas && ideasRef.current === f.ideas) setIdeas(b.ideas);
        if (b.planDoc !== undefined && planRef.current === f.planDoc) setPlanDoc(b.planDoc);
        if (b.settings && settingsRef.current === f.settings) setSettings(b.settings);
      }
      if (sides && a.name === 'setPlan') {
        try { localStorage.setItem(planDraftKey(), a.text); why += ' Your text is kept: press Edit to carry on.'; } catch { /* storage full or off */ }
      } else if (sides && canResend(a)) {
        if (!leaving && a.name === 'postNote' && lost?.(a.text, unsure ? why : `Not sent. ${why}`)) return;
        const was = a.name === 'editTask' ? sides.before.tasks.find((t) => t.number === a.n) : undefined;
        setUnsent([...unsentRef.current, { a, why: unsure ? why : `Not saved. ${why}`, key: Date.now() + Math.random(), ...(was ? { was } : {}) }]);
      }
      say({ text: why, tone: 'error' });
    };
    send(a, confirmed, base).then((out) => {
      if (out.snapshot) applySnap(out.snapshot);
      if (!out.ok) { failed(out.error || 'GitHub didn’t take that change.'); return; }
      if (pending) {
        const real = out.number;
        if (real) { setTasks(tasksRef.current.map((t) => (t.number === pending ? { ...t, number: real } : t))); flashTask(real); } else unmade();
      }
      if (quiet) return;
      // A plan change that went to a pull request (main is locked) has nothing on main to undo yet.
      const back = sides && !out.activity?.startsWith('proposed') ? reverseOf(a, sides.before, sides.after, out.id) : null;
      say({
        text: `Saved: you ${out.activity || r.activity}.${out.warning ? ' ' + out.warning : ''}`, tone: out.warning ? 'warn' : undefined,
        ...(back ? { undo: () => { act(back, taskOf(back) ?? undefined, { confirmed: true, base: out.updatedAt, undo: true }); } } : {}),
      });
    }).catch((e: Error) => failed(e.message, e instanceof SignedOut, e instanceof Unsure)).finally(() => { saving.current--; refresh(true); }); // fresh: GitHub's copy after the save, never a kept read from before it
  };
  const refresh = useCallback((fresh = false) => {
    if (!live || saving.current) return;
    loadSnapshot(fresh).then((s) => { if (!saving.current) { applySnap(s); applied(); } }).catch(() => { /* the next try will do; the page keeps what it has */ });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);
  // Every 15 s: the free "anything changed?" first, and the whole board only on a yes (fresh: skip the server's short cache).
  const check = useCallback(() => {
    if (!live || saving.current) return;
    boardChanged().then((yes) => { if (yes) refresh(true); });
  }, [live, refresh]);
  useEffect(() => (live ? subscribe(check) : undefined), [live, check]);
  // Live (hosted): GitHub says something changed. A burst of changes becomes one read, and a change is skipped only
  // when a read that started after it arrived already covers it.
  const liveTimer = useRef(0);
  const liveSince = useRef(0);
  useEffect(() => {
    if (!live) return undefined;
    const stop = goLive({
      changed: () => {
        if (!liveSince.current) liveSince.current = Date.now();
        clearTimeout(liveTimer.current);
        liveTimer.current = window.setTimeout(() => { const t = liveSince.current; liveSince.current = 0; if (!readSince(t)) refresh(true); }, 800);
      },
      opened: check,
    });
    return () => { stop(); clearTimeout(liveTimer.current); liveSince.current = 0; };
  }, [live, refresh, check]);

  /** Every change from a page, by name: checked here at once, then saved to GitHub in the real dashboard. */
  const act = (a: ActionInput, n?: number, opts: ActOpts = {}): string | null => {
    const board = (ts: Task[]) => ({ tasks: ts, notes: notesRef.current, phases: phasesRef.current, planDoc: planRef.current });
    if (a.name === 'deleteNote' && !opts.confirmed) {
      setConfirm({ title: 'Delete this note?', message: 'Everyone sees “Message deleted” in its place, and any replies stay. This can’t be undone.', yes: 'Delete', danger: true, onYes: () => act(a, n, { ...opts, confirmed: true }) });
      return null;
    }
    if (a.name === 'postNote' || a.name === 'deleteNote' || a.name === 'markRead' || a.name === 'react') return runNotes(a, opts);
    if (a.name === 'setProfile') {
      const r = runAction(a, board(tasksRef.current), actor, lctx());
      if (!r.ok) return r.error || 'Something is missing.';
      setSnapshot({ ...store.snap, team: store.snap.team.map((p) => (p.login === actor.login ? { ...p, name: a.display.replace(/\s+/g, ' ').trim(), ...(a.colour ? { colour: a.colour } : {}) } : p)) });
      setVersion((v) => v + 1);
      if (live) save(a, true, undefined, r);
      else say({ text: 'Profile saved.' });
      return null;
    }
    if (a.name === 'addIdea' || a.name === 'backIdea' || a.name === 'dropIdea' || a.name === 'makeTask') return runIdeas(a, opts);
    if (a.name === 'setPlan' || a.name === 'setSettings' || a.name === 'goLive' || a.name === 'createPhase' || a.name === 'editPhase' || a.name === 'removePhase') return runBoard(a, opts);
    return runTasks((ts, ok) => { const r = runAction(a, board(ts), actor, lctx(), ok); return r.ok ? { ...r, value: r.value.tasks } : r; }, n, opts, a);
  };

  /** Changes to the plan itself: the written plan and the phases. Asks first when the rule says so, offers Undo. */
  const runBoard = (a: ActionInput, opts: ActOpts): string | null => {
    const before: Board = { tasks: tasksRef.current, notes: notesRef.current, phases: phasesRef.current, planDoc: planRef.current, settings: settingsRef.current, release: store.snap.release };
    const r = runAction(a, before, actor, lctx(), Boolean(opts.confirmed));
    if (!r.ok) {
      if (r.confirm) { setConfirm({ title: r.confirmTitle || 'Are you sure?', message: r.confirm, yes: r.confirmYes || 'Yes', danger: r.danger, onYes: () => runBoard(a, { ...opts, confirmed: true }) }); return null; }
      return r.error || 'Something is missing.';
    }
    if (r.unchanged) return null;
    setPhases(r.value.phases);
    setPlanDoc(r.value.planDoc || '');
    if (r.value.settings !== before.settings) setSettings(r.value.settings);
    if (r.value.tasks !== before.tasks) setTasks(r.value.tasks);
    log('task', r.activity);
    const sides = opts.undo ? undefined : { before, after: r.value };
    if (live) { save(a, true, undefined, r, sides); return null; }
    const back = sides ? reverseOf(a, before, r.value) : null;
    const text = opts.undo ? 'Undone.' : a.name === 'setPlan' ? 'Plan saved. In a real repo this is a commit to docs/plan.md.' : a.name === 'setSettings' ? 'Settings saved. In a real repo this is a commit to crew.json.' : `You ${r.activity}.${r.warning ? ' ' + r.warning : ''}`;
    say({ text, tone: r.warning && !opts.undo ? 'warn' : undefined, ...(back ? { undo: () => { runBoard(back, { confirmed: true, undo: true }); } } : {}) });
    return null;
  };

  /** Ideas: add, back (a 👍, quiet like a note's), make into a task, or close as not doing. */
  const runIdeas = (a: ActionInput, opts: ActOpts): string | null => {
    const before: Board = { tasks: tasksRef.current, notes: notesRef.current, phases: phasesRef.current, ideas: ideasRef.current };
    const r = runAction(a, before, actor, lctx());
    if (!r.ok) { if (!opts.quiet && r.error) say({ text: r.error, tone: 'error' }); return r.error || 'Something is missing.'; }
    if (r.unchanged) return null;
    // A new idea on GitHub gets its number from GitHub; until then it has a stand-in number below zero.
    const next = live && a.name === 'addIdea' ? r.value.ideas!.map((x, i) => (i === 0 ? { ...x, number: -Date.now() } : x)) : r.value.ideas!;
    setIdeas(next);
    if (r.value.tasks !== before.tasks) { setTasks(r.value.tasks); flashTask(a.name === 'makeTask' ? a.n : null); }
    const quiet = a.name === 'backIdea';
    if (!quiet) log('task', r.activity);
    if (live) { save(a, true, a.name === 'makeTask' || a.name === 'dropIdea' ? before.ideas!.find((x) => x.number === a.n)?.updatedAt : undefined, r, opts.undo ? undefined : { before, after: { ...r.value, ideas: next } }, quiet); return null; }
    if (quiet) return null;
    say({ text: a.name === 'makeTask' ? `#${a.n} is a task now. It shows on Tasks and the Plan.` : `You ${r.activity}.${r.warning ? ' ' + r.warning : ''}`, tone: r.warning ? 'warn' : undefined });
    return null;
  };

  const runNotes = (a: ActionInput, opts: ActOpts): string | null => {
    const before: Board = { tasks: tasksRef.current, notes: notesRef.current, phases: phasesRef.current };
    const r = runAction(a, before, actor, lctx());
    if (!r.ok) return r.error || 'Something is missing.';
    if (r.unchanged) return null;
    setNotes(r.value.notes);
    // Reading a note is yours alone: no toast. A reply sent from the thread shows up in the chat itself, so no toast
    // there either (a failure still shows).
    // A 👍 is yours alone too, and taking it back is one more tap: no toast, no Undo, nothing in the activity list.
    const quiet = a.name === 'markRead' || a.name === 'react' || (a.name === 'postNote' && Boolean(a.replyTo) && Boolean(opts.quiet));
    if (a.name !== 'markRead' && a.name !== 'react') log('note', r.activity);
    if (live) { save(a, true, undefined, r, opts.undo ? undefined : { before, after: r.value }, quiet, undefined, opts.lost); return null; }
    if (quiet) return null;
    if (a.name === 'postNote') {
      // Undo takes back only this note, never anything posted since.
      const posted = r.value.notes[0];
      say({ text: a.replyTo ? 'Reply posted.' : 'Note posted.', undo: () => { setNotes(notesRef.current.filter((x) => x.id !== posted.id)); log('note', 'took back a note'); say({ text: 'Undone.' }); } });
    } else say({ text: 'Note deleted.' });
    return null;
  };
  const writeNote = (to: string, about: string, ask = false) => { setSheet(null); setCompose({ to, about, key: Date.now(), ...(ask ? { ask } : {}) }); };

  useEffect(() => {
    const onPop = () => smooth(() => { setRoute(readRoute()); setMore(false); setSheet(null); setPicker(null); }); // Back leaves no menu over the page it goes to
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || tour) return;
      if (confirm) setConfirm(null);
      else if (keys) setKeys(false);
      else if (profile) setProfile(false);
      else if (sheet !== null) setSheet(null);
      else if (picker) setPicker(null);
      else if (more) setMore(false);
      else if (route.page === 'members' && route.sub) go('members');
    };
    addEventListener('popstate', onPop);
    addEventListener('keydown', onKey);
    return () => { removeEventListener('popstate', onPop); removeEventListener('keydown', onKey); };
  }, [picker, more, route, go, confirm, sheet, tour, profile, keys]);

  // Keyboard shortcuts: never while typing, with a modifier held, or with anything open on top.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable="true"], [role="listbox"], [role="dialog"], [role="alertdialog"]')) return;
      if (tour || confirm || profile || sheet !== null || more || picker) return;
      if (e.key === '?') { e.preventDefault(); setKeys((v) => !v); return; }
      if (keys) return;
      const n = /^[0-9]$/.test(e.key) ? Number(e.key) || 10 : 0;
      if (n >= 1 && n <= KEY_PAGES.length) { e.preventDefault(); go(KEY_PAGES[n - 1]); return; }
      if (e.key === 'n' || e.key === 'N') { e.preventDefault(); setNewTask(true); return; }
      if (e.key === '/') {
        e.preventDefault();
        if (route.page !== 'tasks') go('tasks');
        setTimeout(() => document.getElementById('task-search')?.focus(), route.page === 'tasks' ? 0 : 350);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [tour, confirm, profile, sheet, more, picker, keys, route.page, go]);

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

  // Reviews asked of the signed-in person and not given yet: the banner and the PRs count, until they review.
  const waiting = settings?.review === 'off' ? [] : DATA.prs.filter((p) => awaitsMe(p, ME));
  const waitingBy = andList([...new Set(waiting.map((p) => firstName(p.by)))]);
  const counts: Partial<Record<Page, { n: number; tone?: 'accent' }>> = {
    overview: { n: needsYou(tasks, notes, DATA).length, tone: 'accent' },
    mine: { n: tasks.filter((t) => (t.assignee === ME || t.helpers?.includes(ME)) && t.state !== 'done').length },
    tasks: { n: tasks.filter((t) => t.state !== 'done').length },
    ideas: { n: ideas.length },
    prs: waiting.length ? { n: waiting.length, tone: 'accent' } : { n: DATA.prs.length },
    members: { n: DATA.team.length },
    notes: { n: notesForMe(notes, tasks).length, tone: 'accent' },
  };
  const navRef = useRef<HTMLElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const checkNav = () => { const n = navRef.current; if (n) setMoreBelow(n.scrollHeight - n.scrollTop - n.clientHeight > 6); };
  useEffect(() => {
    const n = navRef.current; if (!n) return;
    checkNav();
    const ro = new ResizeObserver(checkNav); ro.observe(n);
    return () => ro.disconnect();
  }, []);
  const navItem = (p: Page) => (
    <a key={p} href={`#${p}`} className="nav-item" aria-current={route.page === p ? 'page' : undefined}>
      <Icon name={p} />
      <span>{TITLES[p]}</span>
      {counts[p] && counts[p]!.n > 0 && <span className={`pill${counts[p]!.tone ? ' ' + counts[p]!.tone : ''}`}>{counts[p]!.n}{p === 'prs' && waiting.length > 0 && <span className="sr-only"> waiting for your review</span>}</span>}
    </a>
  );
  const repoKey = `${snap.repo.owner}/${snap.repo.name}`;
  const setupGone = setupHidden(repoKey);
  const bringSetup = () => { showSetup(repoKey); setSetupRev((n) => n + 1); };
  const hideSetup = () => { setSetupRev((n) => n + 1); say({ text: `Get set up is hidden. Bring it back from your profile${matchMedia('(hover: none)').matches ? '' : ' or the shortcuts list (press ?)'}.`, undo: bringSetup }); document.getElementById('main')?.focus({ preventScroll: true }); };
  const ctx: Ctx = {
    main: colours.main, tasks, notes, activity, go, sub: route.sub, actor, lctx: LCTX, flash, act, live, compose, data: DATA,
    setup: <Setup key={setupRev} onHide={hideSetup} me={me} team={snap.team} phases={phases} planWritten={Boolean(planDoc?.trim())} tasks={tasks} repoKey={`${snap.repo.owner}/${snap.repo.name}`} phone={live && HOSTED} coloursChosen={picked || colours.main !== PAIRS[0].main || colours.accent !== PAIRS[0].accent} go={go} openColours={() => setPicker(matchMedia('(max-width: 900px)').matches ? 'top' : 'side')} />,
    opened, toggleOpen: (n) => setOpened((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n); else next.add(n);
      // Kept in the address, so a reload or a shared link opens the same tasks.
      const [path] = location.hash.split('?');
      const q = [...next].map((x) => `open=${x}`).join('&');
      history.replaceState(null, '', `${path || '#overview'}${q ? `?${q}` : ''}`);
      return next;
    }),
    askChange: (t) => writeNote(t.assignee || 'all', `#${t.number}`, true),
    writeNote: (to, about) => writeNote(to, about),
    noteAbout: (t) => { const on = [t.assignee, ...(t.helpers || [])].filter((l): l is string => Boolean(l) && l !== ME); writeNote(on.length ? on.join(',') : 'all', `#${t.number}`); },
    openTask: setSheet, newTask: () => setNewTask(true),
  };
  // Choosing any pair counts as picking your colours, the default one included.
  const pickColours = (m: string, a: string) => { setColours({ main: m, accent: a }); localStorage.setItem('crew:colours-picked', '1'); setPicked(true); };
  const viewAsSelect = (
    <Select label="Viewing as" value={viewAs} className="view-as"
      options={demoTeam.map((p) => ({ value: p.login, label: p.name, hint: p.role === 'lead' ? 'Lead: can assign anyone' : 'Member: own tasks only', dot: colourOf(p.login, colours.main) }))}
      onChange={(v) => { setViewAs(v); say({ text: `Now viewing as ${firstName(v)}.` }); }} />
  );
  const page = {
    how: <How {...ctx} startTour={() => { localStorage.setItem('crew:how', 'seen'); if (live) { sessionStorage.setItem('crew:tourBack', location.href); location.href = '/demo?tour'; } else setTour(true); }} copied={(t) => say({ text: `Copied “${t}”. Say it to Claude in your repo.` })} />,
    overview: <Overview {...ctx} />, mine: <Mine {...ctx} />, tasks: <Tasks {...ctx} />, prs: <PRs {...ctx} />,
    plan: <Plan {...ctx} />, ideas: <Ideas {...ctx} ideas={[...ideas].sort(byBacking)} />, settings: <Settings {...ctx} />, history: <History {...ctx} />, members: <Members main={colours.main} tasks={tasks} go={go} sub={route.sub} />, notes: <Notes {...ctx} />,
  }[route.page];
  const sheetTask = sheet !== null ? tasks.find((t) => t.number === sheet) : undefined;
  const sheetRef = useModal<HTMLDivElement>(Boolean(sheetTask));
  const confirmRef = useModal<HTMLDivElement>(Boolean(confirm));
  const moreRef = useModal<HTMLDivElement>(more);
  const keysRef = useModal<HTMLDivElement>(keys);

  return (
    <>
      <Backdrop look={look} />
      {intro && <div className={`fence-veil${settled ? ' gone' : ''}`} aria-hidden="true" />}
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>

      <div className={`shell${settled ? '' : ' rising'}`}>
        <aside className="sidebar glass" aria-label="crew">
          <a className="brand" href="#overview" aria-label="crew, overview"><Logo />crew</a>
          {live && HOSTED ? (
            <a className="repo-switch" href="/app?pick" aria-label={`${snap.repo.owner}/${snap.repo.name}: switch repo`}>
              <span className="repo-owner">{snap.repo.owner} /</span>
              <strong>{snap.repo.name}</strong>
              <span className="repo-change">Switch</span>
            </a>
          ) : (
            <div className="repo-switch">
              <span className="repo-owner">{snap.repo.owner} /</span>
              <strong>{snap.repo.name}</strong>
              {!live && <span className="sample">sample data</span>}
            </div>
          )}
          <nav aria-label="Sections" ref={navRef} onScroll={checkNav}>
            {GROUPS.map(([label, items]) => (
              <div key={label} className="nav-group">
                <p className="nav-label" id={`g-${label}`}>{label}</p>
                <div aria-labelledby={`g-${label}`}>{items.map(navItem)}</div>
              </div>
            ))}
          </nav>
          {moreBelow && <button type="button" className="nav-more" onClick={() => navRef.current?.scrollBy({ top: 140, behavior: 'smooth' })} aria-label="Scroll for more sections"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>More</button>}
          <div className="side-foot">
            {navItem('settings')}
            <a href="#how" className="nav-item how-link" aria-current={route.page === 'how' ? 'page' : undefined}><Icon name="how" /><span>How crew works</span></a>
            <div className="me">
              {live ? (
                <button type="button" className="me-open" onClick={() => setProfile(true)} aria-label={`Your profile: ${me.name}`}>
                  <Avatar login={me.login} main={colours.main} size={30} />
                  <span className="me-words"><span className="me-label">Signed in as</span><b className="me-name">{me.name}</b></span>
                </button>
              ) : <><Avatar login={me.login} main={colours.main} size={30} /><div className="me-words"><span className="me-label">Viewing as</span>{viewAsSelect}</div></>}
              <button className="swatch" aria-label="How crew looks: mode, background and colours" aria-expanded={picker === 'side'} onClick={() => setPicker((v) => (v === 'side' ? null : 'side'))} />
              {picker === 'side' && <ColourPicker className="up" main={colours.main} accent={colours.accent} onPick={pickColours} look={look} onLook={setLook} onClose={() => setPicker(null)} />}
            </div>
          </div>
        </aside>

        <header className="mobile-top glass">
          <a className="brand" href="#overview" aria-label="crew, overview"><Logo size={22} /></a>
          <span className="mobile-title">{TITLES[route.page]}</span>
          {!live && <span className="sample">sample data</span>}
          {live && HOSTED && <a className="mobile-repo" href="/app?pick" aria-label={`${snap.repo.owner}/${snap.repo.name}: switch repo`}><span>{snap.repo.name}</span><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></a>}
          <button className="swatch" aria-label="How crew looks: mode, background and colours" aria-expanded={picker === 'top'} onClick={() => setPicker((v) => (v === 'top' ? null : 'top'))} />
          {picker === 'top' && <ColourPicker className="down" main={colours.main} accent={colours.accent} onPick={pickColours} look={look} onLook={setLook} onClose={() => setPicker(null)} />}
        </header>

        <main id="main" className="main" tabIndex={-1} key={`${route.page}-${viewAs}`}>
          {waiting.length > 0 && (
            <div className="problem glass review-wait" role="status">
              <span><b>{waitingBy} {waitingBy.includes(' and ') ? 'are' : 'is'} waiting for your review</b>{waiting.length === 1 ? `: #${waiting[0].number} ${waiting[0].title}` : `: ${waiting.length} pull requests`}</span>
              <a className="btn small" href={waiting.length === 1 ? `${repoUrl()}/pull/${waiting[0].number}` : '#prs'}>Open</a>
            </div>
          )}
          {snap.problems.map((p) => <p key={p} className="problem glass" role="status">{p}</p>)}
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
          <div ref={moreRef} className="sheet glass" role="dialog" aria-modal="true" aria-label="More sections">
            {live && HOSTED && (
              <a className="repo-switch sheet-repo" href="/app?pick" aria-label={`${snap.repo.owner}/${snap.repo.name}: switch repo`}>
                <span className="repo-owner">{snap.repo.owner} /</span>
                <strong>{snap.repo.name}</strong>
                <span className="repo-change">Switch</span>
              </a>
            )}
            <div>{(['plan', 'ideas', 'members', 'notes', 'history', 'settings', 'how'] as Page[]).map(navItem)}</div>
            <div className="sheet-foot">{!live && <><span className="me-label">Viewing as</span>{viewAsSelect}</>}{live && <button type="button" className="tour-again" onClick={() => { setMore(false); setProfile(true); }}>Your profile</button>}</div>
          </div>
        </>
      )}

      {sheetTask && (
        <>
          <div className="modal-scrim" onClick={() => setSheet(null)} />
          <div ref={sheetRef} className="task-sheet glass" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
            <div className="sheet-head">
              <h2 id="sheet-title">#{sheetTask.number} {sheetTask.title}</h2>
              <button type="button" className="close" onClick={() => setSheet(null)} autoFocus>Close</button>
            </div>
            <TaskControls t={sheetTask} c={ctx} />
            <TaskDetail t={sheetTask} c={ctx} />
          </div>
        </>
      )}

      {profile && <Profile me={me} look={look} onLook={setLook} colours={colours} onColours={pickColours} act={act} onClose={() => setProfile(false)} setupHidden={setupGone} showSetup={() => { bringSetup(); setProfile(false); go('overview'); }} />}

      {/* On the body, not in the page: a confirm can open over the thread panel, which also sits outside the page. */}
      {confirm && createPortal(
        <>
          <div className="modal-scrim" onClick={() => setConfirm(null)} />
          <div ref={confirmRef} className={`confirm glass${confirm.danger ? ' danger' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text">
            <h2 id="confirm-title">{confirm.danger && <Icon name="alert" size={20} />}{confirm.title}</h2>
            <p id="confirm-text">{confirm.message}</p>
            <div className="form-actions">
              <button type="button" className="btn-quiet small" onClick={() => setConfirm(null)} autoFocus>Cancel</button>
              <button type="button" className={`btn small${confirm.danger ? ' danger' : ''}`} onClick={() => { const c = confirm; setConfirm(null); c.onYes(); }}>{confirm.yes}</button>
            </div>
          </div>
        </>,
        document.body,
      )}

      {keys && createPortal(
        <>
          <div className="modal-scrim" onClick={() => setKeys(false)} />
          <div ref={keysRef} className="confirm keys glass" role="dialog" aria-modal="true" aria-labelledby="keys-title">
            <h2 id="keys-title">Keyboard shortcuts</h2>
            <dl className="key-list">
              {KEY_PAGES.map((p, i) => <div key={p}><dt><kbd>{(i + 1) % 10}</kbd></dt><dd>{TITLES[p]}</dd></div>)}
              <div><dt><kbd>N</kbd></dt><dd>New task</dd></div>
              <div><dt><kbd>/</kbd></dt><dd>Search tasks</dd></div>
              <div><dt><kbd>Esc</kbd></dt><dd>Close what’s open</dd></div>
              <div><dt><kbd>?</kbd></dt><dd>Show or hide this list</dd></div>
            </dl>
            {setupGone && <p className="keys-hidden">You hid Get set up. <button type="button" className="link-btn" onClick={() => { bringSetup(); setKeys(false); go('overview'); }}>Show it again</button></p>}
            <div className="form-actions"><button type="button" className="btn small" onClick={() => setKeys(false)} autoFocus>Done</button></div>
          </div>
        </>,
        document.body,
      )}

      <div className="toast-wrap" aria-live="polite">
        {toast && (
          <div key={toast.id} className={`toast glass${toast.tone ? ' ' + toast.tone : ''}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
            <span>{toast.text}</span>
            {toast.undo && <button type="button" onClick={() => { const u = toast.undo!; setToast(null); u(); }}>Undo</button>}
          </div>
        )}
      </div>

      {newTask && <NewTask c={ctx} onDone={() => setNewTask(false)} />}
      {compose && <NoteWriter c={ctx} start={compose} key={compose.key} onClose={() => setCompose(null)} />}
      {resend && <Resend c={ctx} ideas={ideas} u={resend} key={resend.key} onDone={() => { setUnsent(unsentRef.current.filter((x) => x.key !== resend.key)); setResend(null); }} />}
      {tour && settled && <Tour go={go} onClose={() => setTour(false)} />}
    </>
  );
}
