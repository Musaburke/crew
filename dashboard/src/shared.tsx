import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Fence } from './Fence';
import { Icon } from './Icons';
import { PAIRS, type Note, type Person, type Task } from './demo';
import { repoUrl, store } from './store';
import { crewState, isFolded, latestCrew, sentTo } from './logic';
export { repoUrl };

/** The signed-in person. The demo can switch it ("Viewing as"); App re-renders everything when it changes. */
export let ME = 'amira';
export const setMe = (login: string) => { ME = login; };

export function Logo({ size = 26 }: { size?: number }) {
  // Mini fence: stepped columns, one prism-lit top.
  const cols = [0.95, 0.7, 0.45, 0.7, 0.95];
  const peak = [0.6, 0.85, 1, 0.85, 0.6]; // on hover the valley rises into a peak
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden="true">
      {cols.map((h, i) => (
        <rect key={i} x={1 + i * 5.8} y={30 - h * 28} width="4.6" height={h * 28} rx="1" fill={i === 2 ? 'url(#lg)' : 'currentColor'}
          style={{ ['--to' as string]: (peak[i] / h).toFixed(3), ['--k' as string]: Math.abs(i - 2) }} />
      ))}
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.18" stopColor="var(--main)" />
          <stop offset="0.4" stopColor="#3a3b40" />
        </linearGradient>
      </defs>
    </svg>
  );
}

// ---- People ----
export const person = (login: string) => store.snap.team.find((p) => p.login === login);
/** Where this browser keeps a written plan that isn't saved yet, per repo. */
export const planDraftKey = () => `crew:plan-draft:${store.snap.repo.owner}/${store.snap.repo.name}`;
export const firstName = (login: string) => person(login)?.name || login;
export const nameOf = (login: string) => (login === ME ? 'You' : firstName(login));
export const colourOf = (login: string | null, main: string) => (!login ? '#6b6d73' : login === ME ? main : person(login)?.colour || '#a3a5ab');

/** A person's GitHub photo inside a ring of their colour. Their initial shows until it loads, or if it can't. */
export function Avatar({ login, main, size = 30 }: { login: string | null; main: string; size?: number }) {
  const c = colourOf(login, main);
  const src = login ? person(login)?.avatar : undefined;
  return (
    <span className="avatar" style={{ width: size, height: size, background: `color-mix(in oklab, ${c} 30%, light-dark(#ffffff, #1a1a1d))`, ['--ring' as string]: c }} aria-hidden="true">
      {login ? [...firstName(login)][0] : '?'}
      {src && <img src={src} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.hidden = true; }} />}
    </span>
  );
}

// ---- Time words ----
const DAY = 86400000;
export const daysUntil = (iso: string) => Math.round((Date.parse(iso) - Date.parse(store.snap.today)) / DAY);
/** A task's number as people see it. A task still being made on GitHub has no number yet (a negative stand-in):
 * GitHub hands out numbers, shared with pull requests, so a guess would often be wrong. */
export const isNew = (t: { number: number }) => t.number < 0;
export const taskNo = (t: { number: number }) => (isNew(t) ? 'New' : `#${t.number}`);

export function dueWord(iso: string | null) {
  if (!iso) return 'No deadline';
  const d = daysUntil(iso);
  if (d < 0) return `Overdue ${-d} day${d === -1 ? '' : 's'}`;
  if (d === 0) return 'Due today';
  if (d === 1) return 'Due tomorrow';
  const date = new Date(iso + 'T12:00:00');
  return `Due ${date.toLocaleDateString('en-GB', d < 7 ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' })}`;
}
export const dueTone = (iso: string | null, done = false) => (done || !iso ? '' : daysUntil(iso) < 0 ? 'late' : daysUntil(iso) <= 2 ? 'soon' : '');
export function agoWord(min: number) {
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  const d = Math.round(min / 1440);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
export const stateWords: Record<Task['state'], string> = { todo: 'Not started', doing: 'In progress', paused: 'Paused', review: 'In review', done: 'Done' };

/** Notes for the signed-in person: sent to them, or about an issue they own. */
export function notesForMe(notes: Note[], tasks: Task[]) {
  const mine = new Set(tasks.filter((t) => t.assignee === ME || t.helpers?.includes(ME)).map((t) => `#${t.number}`));
  // To you, about your tasks, or to everyone (handoffs aside) and not read yet: the same rule as the status line's ✉.
  return notes.filter((n) => n.who !== ME && !n.deleted && !n.readBy?.includes(ME) && !isFolded(n, tasks, store.snap.today) && (sentTo(n, ME) || (n.to === 'all' && n.kind !== 'handoff') || (n.about && mine.has(n.about))));
}

/** Swap views smoothly where the browser can (Safari 18+, Chrome); otherwise just swap. */
export function smooth(fn: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> } };
  if (d.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // A hidden tab or a second change skips the animation: the views still swap, so that is not an error.
    const t = d.startViewTransition(fn);
    t.ready.catch(() => {});
    t.finished.catch(() => {});
  } else fn();
}

// ---- Headings ----
export function PageHead({ icon, title, desc, children }: { icon: string; title: string; desc: string; children?: ReactNode }) {
  return (
    <header className="page-head">
      <span className="chip"><Icon name={icon} size={22} /></span>
      <div className="page-head-words">
        <h1>{title}</h1>
        <p>{desc}</p>
      </div>
      {children && <div className="page-head-actions">{children}</div>}
    </header>
  );
}
// ---- Folded groups: a tap on a group's header hides its list; remembered on this device ----
const FOLD_KEY = 'crew:folded';
const foldSubs = new Set<() => void>();
let folded: string[] = (() => { try { const v = JSON.parse(localStorage.getItem(FOLD_KEY) || '[]'); return Array.isArray(v) ? v.filter((k) => typeof k === 'string') : []; } catch { return []; } })();
const setFolded = (next: string[]) => { folded = next; try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* private mode: fold for this visit only */ } foldSubs.forEach((f) => f()); };
/** Whether a group is folded, and a toggle. Keys look like "tasks:person:ana"; folding one never touches another. */
export function useFold(key: string): [boolean, () => void] {
  const list = useSyncExternalStore((f) => { foldSubs.add(f); return () => { foldSubs.delete(f); }; }, () => folded);
  const isFolded = list.includes(key);
  return [isFolded, () => setFolded(isFolded ? folded.filter((k) => k !== key) : [...folded, key])];
}
const Chev = () => <svg className="fold-chev" width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** A panel's header. With `fold`, the title is a button that folds the panel's body (`#<id>-body`). */
export function PanelHead({ id, title, count, tone, fold, children }: { id: string; title: string; count?: number; tone?: 'accent' | 'main'; fold?: [boolean, () => void]; children?: ReactNode }) {
  const pill = count !== undefined && <span className={`pill${tone && count ? ' ' + tone : ''}`}>{count}</span>;
  return (
    <div className={`panel-head${fold?.[0] ? ' folded' : ''}`}>
      {fold ? (
        <h2 id={id}><button type="button" className="fold-btn" aria-expanded={!fold[0]} aria-controls={`${id}-body`} onClick={fold[1]}>{title}{pill}<Chev /></button></h2>
      ) : <h2 id={id}>{title}{pill}</h2>}
      {children}
    </div>
  );
}
/** The part of a foldable group that hides. */
export function FoldBody({ id, folded: hide, children }: { id: string; folded: boolean; children: ReactNode }) {
  return <div id={`${id}-body`} hidden={hide}>{children}</div>;
}
/** A small foldable sub-group heading (Free tasks by phase). */
export function FoldHead({ id, fold, children }: { id: string; fold: [boolean, () => void]; children: ReactNode }) {
  return <h3><button type="button" className="fold-btn" aria-expanded={!fold[0]} aria-controls={`${id}-body`} onClick={fold[1]}>{children}<Chev /></button></h3>;
}

// ---- Colours: curated pairs, or a custom pair softened so it stays calm on the dark glass ----
function hexToHsl(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToHex(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, '0');
  return `#${f(0)}${f(8)}${f(4)}`;
}
/** Keep any picked colour readable and calm: limit how vivid it is, and keep it light enough for dark glass. */
export function calm(hex: string) {
  const [h, s, l] = hexToHsl(hex);
  return hslToHex(h, Math.min(s, 0.62), Math.min(0.82, Math.max(0.64, l)));
}

/** Everything about how crew looks for you, in one menu on the colour circle: mode, background, colours. */
export type Look = { mode: 'dark' | 'light'; bg: 'full' | 'calm' };
/** Saved on this device. Dark with the full background until you choose. */
export function savedLook(): Look {
  try {
    const l = JSON.parse(localStorage.getItem('crew:look') || '');
    return { mode: l?.mode === 'light' ? 'light' : 'dark', bg: l?.bg === 'calm' ? 'calm' : 'full' };
  } catch { return { mode: 'dark', bg: 'full' }; }
}
/** Put the look on the page. The sign-in page never calls this: it stays dark. */
export function wearLook(l: Look) {
  const r = document.documentElement;
  r.dataset.mode = l.mode;
  r.dataset.bg = l.bg;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', l.mode === 'light' ? '#f4f5f8' : '#0a0a0b');
}
/** What sits behind every dashboard page: the fence, plus a soft wash of your colours in light mode. Calm: neither. */
export function Backdrop({ look }: { look: Look }) {
  if (look.bg === 'calm') return null;
  return <>{look.mode === 'light' && <div className="wash" aria-hidden="true" />}<Fence mode="low" still={look.mode === 'light'} /></>;
}

export function ColourPicker({ main, accent, onPick, onClose, className = '', look, onLook }: { look: Look; onLook: (l: Look) => void; main: string; accent: string; onPick: (m: string, a: string) => void; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as HTMLElement).closest('.swatch')) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    ref.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [onClose]);
  return (
    <div ref={ref} className={`picker glass ${className}`} role="dialog" aria-label="How crew looks">
      <p className="picker-title" id="pick-mode">Mode</p>
      <div className="seg" role="group" aria-labelledby="pick-mode">
        {(['dark', 'light'] as const).map((m) => <button key={m} type="button" aria-pressed={look.mode === m} onClick={() => onLook({ ...look, mode: m })}>{m === 'dark' ? 'Dark' : 'Light'}</button>)}
      </div>
      <p className="picker-title" id="pick-bg">Background</p>
      <div className="seg" role="group" aria-labelledby="pick-bg">
        {(['full', 'calm'] as const).map((b) => <button key={b} type="button" aria-pressed={look.bg === b} onClick={() => onLook({ ...look, bg: b })}>{b === 'full' ? 'Full' : 'Calm'}</button>)}
      </div>
      <p className="picker-title">Colours</p>
      <div className="pairs">
        {PAIRS.map((p) => (
          <button key={p.name} type="button" className="pair" title={p.name} aria-label={p.name} aria-pressed={p.main === main && p.accent === accent}
            style={{ background: `linear-gradient(135deg, ${p.main} 50%, ${p.accent} 50%)` }} onClick={() => onPick(p.main, p.accent)} />
        ))}
      </div>
      <p className="picker-title">Or your own</p>
      <div className="custom">
        <label>Main <input type="color" value={main} onChange={(e) => onPick(calm(e.target.value), accent)} /></label>
        <label>Accent <input type="color" value={accent} onChange={(e) => onPick(main, calm(e.target.value))} /></label>
      </div>
    </div>
  );
}

// ---- Person card (Members page) ----
const checkWord = { passing: ['Checks passing', 'ok'], running: ['Checks running', 'run'], failing: ['Checks failing', 'bad'] } as const;
export { checkWord };
const SHOW_FILES = 3;

/** For one person: who they share files with, and which files. */
export function sharesFor(login: string) {
  const byOther = new Map<string, string[]>();
  for (const c of store.snap.clashes) {
    const other = c.a === login ? c.b : c.b === login ? c.a : null;
    if (!other) continue;
    byOther.set(other, [...(byOther.get(other) || []), c.file]);
  }
  return byOther;
}
const areaOfFile = (f: string) => (f.startsWith('src/server') ? 'search' : f.startsWith('src/lib') ? 'shared' : 'site');

function stateWord(p: Person) {
  if (p.state === 'stale') return `Stale · ${p.lastPush}`;
  if (p.state === 'paused') return 'Paused';
  if (p.state === 'idle') return 'Not on a task right now';
  return `Working · ${p.lastPush}`;
}

/** Which crew this person runs, and how to update when it is behind the newest one known here. */
function CrewVersion({ p }: { p: Person }) {
  const latest = latestCrew([store.snap.crewVersion, ...store.snap.team.map((x) => x.crew)]);
  const state = crewState(p.crew, latest);
  if (state === 'unknown') return <p className="crew-version">crew version not known yet</p>;
  if (state === 'current') return <p className="crew-version">crew {p.crew}, up to date</p>;
  return <p className="crew-version behind">crew {p.crew}, behind {latest}. {p.login === ME ? 'Tell Claude “update crew”, then reopen Claude Code.' : 'They can tell Claude “update crew”, then reopen Claude Code.'}</p>;
}

export function Card({ p, main, open, onOpen, onClose, lit, onLight, index, tasks }: {
  p: Person; main: string; open: boolean; onOpen: () => void; onClose: () => void; lit: string | null; onLight: (f: string | null) => void; index: number; tasks: Task[];
}) {
  const [label, cls] = p.pr ? checkWord[p.pr.checks] : ['No pull request yet', ''];
  const shares = sharesFor(p.login);
  const shared = new Set([...shares.values()].flat());
  const files = [...p.files].sort((a, b) => Number(shared.has(b)) - Number(shared.has(a)));
  const shown = files.slice(0, SHOW_FILES);
  const more = files.length - shown.length;
  const d = store.snap.detail[p.login];
  const byArea = new Map<string, string[]>();
  for (const f of files) byArea.set(areaOfFile(f), [...(byArea.get(areaOfFile(f)) || []), f]);
  const myTasks = tasks.filter((t) => t.assignee === p.login && t.state !== 'done');
  const handoff = store.snap.notes.find((n) => n.kind === 'handoff' && n.who === p.login);

  const fileItem = (f: string) => (
    <li key={f} className={`${shared.has(f) ? 'shared' : ''}${lit === f ? ' lit' : ''}`}
      onPointerEnter={shared.has(f) ? () => onLight(f) : undefined} onPointerLeave={shared.has(f) ? () => onLight(null) : undefined}>
      {f}
    </li>
  );

  return (
    <article className={`card glass ${p.state}${open ? ' open' : ''}`} style={{ ['--c' as string]: colourOf(p.login, main), ['--i' as string]: index, viewTransitionName: `card-${p.login}` }}
      onClick={open ? undefined : onOpen}>
      <span className="light" />
      {!open && <button className="card-hit" aria-label={`Open ${p.name}'s work`} onClick={(e) => { e.stopPropagation(); onOpen(); }} />}
      <div className="who">
        <Avatar login={p.login} main={main} size={40} />
        <div>
          <b>{p.login === ME ? `${p.name} (you)` : p.name}</b>
          <span>{stateWord(p)}</span>
        </div>
        {open && <button className="close" onClick={onClose}>Close</button>}
      </div>
      {p.issue ? <p className="issue"><em>#{p.issue.number}</em>{p.issue.title}</p> : <p className="issue">No task picked up</p>}
      <p className="meta">{[p.area, p.pr && `${p.pr.draft ? 'draft ' : ''}PR #${p.pr.number}`].filter(Boolean).join(' · ')}</p>
      <CrewVersion p={p} />
      {[...shares].map(([other, fs]) => (
        <p key={other} className="overlap">Shares {fs.length === 1 ? '1 file' : `${fs.length} files`} with {firstName(other)}</p>
      ))}

      {!open && (
        <>
          <ul className="files" aria-label="Files this work touches">
            {shown.map(fileItem)}
            {more > 0 && <li className="more">+ {more} more</li>}
          </ul>
          {p.lastCommit && <p className="commit"><span>Last commit · {p.lastCommit.when}</span>{p.lastCommit.message}</p>}
          <div className="pr"><span className={cls}>{label}</span><span>Open</span></div>
        </>
      )}

      {open && d && (
        <div className="detail">
          <section>
            <h3>The issue</h3>
            <p className="body">{d.body}</p>
            <h3>Files, by area</h3>
            {[...byArea].map(([area, fs]) => (
              <div key={area} className="area-group">
                <span className={`area-name${area === 'shared' ? ' is-shared' : ''}`}>{area}</span>
                <ul className="files">{fs.map(fileItem)}</ul>
              </div>
            ))}
            <h3>Assigned tasks</h3>
            <ul className="mini-tasks">
              {myTasks.map((t) => <li key={t.number}><span>{taskNo(t)} {t.title}</span><span className={`due ${dueTone(t.due)}`}>{dueWord(t.due)}</span></li>)}
            </ul>
          </section>
          <section>
            {handoff?.handoff && (
              <>
                <h3>Last handoff · {agoWord(handoff.ago)}</h3>
                <dl className="handoff-body">
                  <dt>Done</dt><dd>{handoff.handoff.done}</dd>
                  <dt>Next</dt><dd>{handoff.handoff.next}</dd>
                  <dt>Watch out</dt><dd>{handoff.handoff.watch}</dd>
                </dl>
              </>
            )}
            <h3>Commits</h3>
            <ol className="commits">
              {d.commits.map((c) => <li key={c.message}><span>{c.message}</span><time>{c.when}</time></li>)}
            </ol>
            {p.pr && (
              <>
                <h3>Checks on PR #{p.pr.number}</h3>
                <ul className="checks">
                  {d.checks.map((c) => <li key={c.name} className={c.state}><i />{c.name}<span>{c.state}</span></li>)}
                </ul>
              </>
            )}
            <div className="links">
              {p.pr && <a className="btn small" href={`${repoUrl()}/pull/${p.pr.number}`}>Open PR #{p.pr.number}</a>}
              {p.issue && <a className="btn-quiet small" href={`${repoUrl()}/issues/${p.issue.number}`}>Open issue</a>}
            </div>
          </section>
        </div>
      )}
    </article>
  );
}
