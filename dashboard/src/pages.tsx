import type React from 'react';
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { DatePicker, Select, type Option } from './fields';
import { Icon } from './Icons';
import { andList, awaitsMe, can, heirOf, LEVELS, levelRank, levelWord, type Level, onTask, HELPERS_MAX, daysBetween, recipients, sentTo, GOAL_MAX, historyText, isFolded, phaseless, phaseStatus, planPhases, prGroup, REASON_MAX, STATES, TITLE_MAX, type Actor, type Release, type Settings, type Ctx as LCtx, type Idea, type Phase, type PhaseStatus, type PrGroup } from './logic';
import type { ActionInput } from '../../core/actions';
import { type Activity, type Clash, type DonePR, type Note, type Person, type PR, type Task } from './demo';
import { createPortal } from 'react-dom';
import { PlanHistory } from './PlanHistory';
import { GoLive } from './GoLive';
import { ActivityCard, StatCard, Tooltip, type Bar } from './OverviewParts';
import { Markdown } from './Markdown';
import { useModal } from './useModal';
import { store } from './store';
import { plain, Rich, unpack, useAttach } from './Images';
import { planDraftKey, agoWord, Avatar, checkWord, isNew, taskNo, colourOf, daysUntil, dueTone, dueWord, firstName, ME, nameOf, notesForMe, PageHead, PanelHead, FoldBody, FoldHead, useFold, repoUrl, stateWords } from './shared';

export type Go = (route: string, opts?: { replace?: boolean }) => void;
/** The repo's data. Sample data in /demo; GitHub's in the real dashboard. Pages never read the demo file directly. */
export type Data = { team: Person[]; prs: PR[]; donePrs: DonePR[]; clashes: Clash[]; phases: Phase[]; planDoc: string; mainChecks?: 'passing' | 'running' | 'failing'; settings?: Settings; deleteBranchOnMerge?: boolean; release?: Release };
/** GitHub didn't take a message: puts it back in the box it came from. False when that box is gone or in use again. */
export type Lost = (text: string, why: string) => boolean;
/** A change with typed text that wasn't saved, kept so its card can open again with everything in it. */
export type Unsent = { a: ActionInput; why: string; key: number; was?: Task }; // was: the task as it was before the edit
export type Ctx = {
  main: string; tasks: Task[]; notes: Note[]; activity: Activity[]; go: Go; sub?: string;
  actor: Actor; lctx: LCtx; flash: number | null; data: Data;
  /** Run one named change: checked here at once, then saved to GitHub in the real dashboard. Returns an error or null. */
  act: (a: ActionInput, n?: number, opts?: { quiet?: boolean; lost?: Lost }) => string | null;
  live: boolean;
  compose: { to: string; about: string; key: number; ask?: boolean; text?: string; replyTo?: string } | null;
  /** Open the note card, addressed and about something if given. */
  writeNote: (to: string, about: string) => void;
  /** Open the New task card. */
  newTask: () => void;
  askChange: (t: Task) => void; noteAbout: (t: Task) => void; openTask: (n: number) => void;
  opened: Set<number>; toggleOpen: (n: number) => void;
  /** The Get set up list, shown on Overview until it is done. */
  setup?: React.ReactNode;
};

const open = (t: Task) => t.state !== 'done';
const shortDate = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const byDue = (a: Task, b: Task) => (a.due || '9999').localeCompare(b.due || '9999') || a.number - b.number;
const phaseOf = (d: Data, n: number) => d.phases.find((p) => p.number === n);
export const STATUS_TONE: Record<PhaseStatus, string> = { Done: 'done', Late: 'late', 'At risk': 'risk', 'On track': 'track', 'Not started': 'idle', 'No tasks': 'idle' };
const inTeamList = (d: Data, login: string | null) => !login || d.team.some((p) => p.login === login);
/** When a done task was finished: its last history line, else its due date. */
const doneOn = (t: Task) => (t.history?.at(-1)?.when || t.due || store.snap.today).slice(0, 10);
const RECENT_DAYS = 14;

// ---- Needs you: everything waiting on the signed-in person, each with a way to act ----
/** title: what it is about, on the first line. why: what it needs, under it. */
export function needsYou(tasks: Task[], notes: Note[], d: Data) {
  const items: { key: string; title: string; why: string; to: string }[] = [];
  for (const t of tasks.filter((t) => onTask(t, ME) && open(t) && t.due && daysUntil(t.due) < 0)) items.push({ key: `o${t.number}`, title: `#${t.number} ${t.title}`, why: 'Overdue', to: 'mine' });
  for (const t of tasks.filter((t) => t.offer?.to === ME)) items.push({ key: `a${t.number}`, title: `#${t.number} ${t.title}`, why: `${firstName(t.offer!.from)} asked you to take it`, to: 'mine' });
  // A no to your request stays here for 3 days, with their reason.
  for (const t of tasks.filter((t) => t.declined?.from === ME && !t.offer && daysBetween(t.declined.when.slice(0, 10), store.snap.today) <= 3)) {
    items.push({ key: `d${t.number}`, title: `#${t.number} ${t.title}`, why: `${firstName(t.declined!.by)} said no to taking it${t.declined!.reason ? `: ${t.declined!.reason}` : ''}`, to: 'mine' });
  }
  for (const pr of d.settings?.review === 'off' ? [] : d.prs) if (awaitsMe(pr, ME)) items.push({ key: `r${pr.number}`, title: `PR #${pr.number} ${pr.title}`, why: `${firstName(pr.by)} asked you to review it`, to: 'prs' });
  for (const n of notesForMe(notes, tasks)) items.push({ key: `n${n.id}`, title: plain(n.title), why: `${firstName(n.who)} ${n.kind === 'decision' ? 'wrote down a decision' : n.to === 'all' ? 'left the team a note' : 'left you a note'}`, to: 'notes' });
  for (const c of d.clashes) if (c.a === ME || c.b === ME) items.push({ key: `c${c.file}`, title: c.file.split('/').pop()!, why: `You and ${firstName(c.a === ME ? c.b : c.a)} are both changing it. Talk first`, to: 'members' });
  if (d.mainChecks === 'failing') items.push({ key: 'mainfail', title: 'Checks are failing on main', why: 'Fix them before anyone builds on it or goes live', to: 'prs' });
  for (const p of d.team) if (p.state === 'stale' && p.login !== ME) items.push({ key: `s${p.login}`, title: `${p.name}’s ${p.issue ? p.issue.title : 'work'}`, why: 'No push for a while', to: `members/${p.login}` });
  return items;
}

// ---------------- Tasks: one row, its controls, its detail ----------------
const personOptions = (team: Person[], withNobody: boolean, main: string, only?: string[], asks = false): Option<string>[] => [
  ...(withNobody ? [{ value: '', label: 'Nobody', hint: asks ? 'Give it up so anyone can take it' : 'Free to pick up', dot: '#55575d' }] : []),
  ...team.filter((p) => !only || only.includes(p.login)).map((p) => ({
    value: p.login, label: p.login === ME ? `${p.name} (you)` : p.name, dot: colourOf(p.login, main),
    hint: asks && p.login !== ME ? 'Sends a request: stays yours until they accept' : p.role === 'lead' ? 'Lead' : undefined,
  })),
];
/** "Jon", or "Jon with Amira and Priya" when others help. */
const withWords = (t: Task, d: Data) => {
  const nm = (l: string) => (inTeamList(d, l) ? firstName(l) : `${l} (former member)`);
  const owner = t.assignee ? (inTeamList(d, t.assignee) ? nameOf(t.assignee) : `${t.assignee} (former member)`) : 'Nobody yet';
  return t.helpers?.length ? `${owner} with ${andList(t.helpers.map(nm))}` : owner;
};
const phaseOptions = (d: Data): Option<number>[] => planPhases(d.phases).map((p) => ({ value: p.number, label: p.title, hint: dueWord(p.due).replace('Due', 'Deadline') }));

/** Why something is locked, shown on tap or focus too, not only on mouse hover. */
function Locked({ reason, children }: { reason: string; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  const id = useId();
  return (
    <span className="locked-wrap">
      <button type="button" className="locked" aria-expanded={shown} aria-describedby={shown ? id : undefined} onClick={() => setShown((v) => !v)} onBlur={() => setShown(false)}>
        <svg width="13" height="13" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 9h10v8H5zM7 9V6a3 3 0 0 1 6 0v3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
        {children}
      </button>
      {shown && <span className="locked-why" role="note" id={id}>{reason}</span>}
    </span>
  );
}

const stateOptions: Option<Task['state']>[] = STATES.map((s) => ({ value: s, label: stateWords[s], hint: s === 'done' ? 'Closes the issue' : undefined }));
function StatusField({ t, c }: { t: Task; c: Ctx }) {
  return <Select label={`Status of #${t.number}`} value={t.state} options={t.state === 'done' ? stateOptions.map((o) => (o.value === 'done' ? o : { ...o, hint: 'Reopens it' })) : stateOptions} className="status-field"
    onChange={(v) => c.act({ name: 'setState', n: t.number, state: v }, t.number)} />;
}

/** Asked to take a task: accept, or say no with an optional reason the sender sees. */
function OfferAsk({ t, c }: { t: Task; c: Ctx }) {
  const [saying, setSaying] = useState(false);
  const [why, setWhy] = useState('');
  const from = firstName(t.offer!.from);
  if (saying) {
    return (
      <form className="decline-box" onSubmit={(e) => { e.preventDefault(); c.act({ name: 'respond', n: t.number, accept: false, ...(why.trim() ? { reason: why.trim() } : {}) }, t.number); }}>
        <label className="labelled grow"><span>Why? (optional, {from} sees this)</span>
          <input className="text-field" value={why} maxLength={REASON_MAX} onChange={(e) => setWhy(e.target.value)} placeholder="For example: busy with #12 until Friday" autoFocus />
        </label>
        <button type="submit" className="btn small">Say no</button>
        <button type="button" className="btn-quiet small" onClick={() => setSaying(false)}>Back</button>
      </form>
    );
  }
  return (
    <span className="offer-ask">
      <span>{from} asks you to take this</span>
      <button type="button" className="btn small" onClick={() => c.act({ name: 'respond', n: t.number, accept: true }, t.number)}>Accept</button>
      <button type="button" className="btn-quiet small" onClick={() => setSaying(true)}>Decline</button>
    </span>
  );
}

const LEVEL_HINT: Record<Level | 'normal', string> = { urgent: 'Do this first', high: 'Soon', normal: 'Like most tasks', low: 'When there is time' };
const levelOptions: Option<string>[] = [...LEVELS.slice(0, 2), 'normal', LEVELS[2]].map((l) => ({ value: l === 'normal' ? '' : l, label: levelWord[l as Level | 'normal'], hint: LEVEL_HINT[l as Level | 'normal'] }));
/** A small tag beside a task's title for anything but Normal, so what matters most stands out everywhere. */
export function LevelTag({ level }: { level?: Level }) {
  return level ? <span className={`level-tag ${level}`}>{levelWord[level]}</span> : null;
}

export function TaskControls({ t, c }: { t: Task; c: Ctx }) {
  if (isNew(t)) return <span className="due">Saving to GitHub…</span>; // no changes until it has its real number
  if (t.state === 'done') return c.actor.role === 'lead' ? <div className="editors"><StatusField t={t} c={c} /></div> : <span className="due">Done</span>;
  const stateOk = can(c.actor, 'setState', t, c.lctx).ok;
  const assignOk = t.assignee === c.actor.login || c.actor.role === 'lead';
  const takeOk = t.assignee === null && can(c.actor, 'take', t, c.lctx).ok;
  const dueOk = can(c.actor, 'setDue', t, c.lctx).ok;
  const levelOk = can(c.actor, 'setLevel', t, c.lctx).ok;
  const phaseOk = can(c.actor, 'setPhase', t, c.lctx).ok;
  const ph = phaseOf(c.data, t.phase);
  const owner = t.assignee === c.actor.login;
  const offer = t.offer;
  const heir = heirOf(t, c.lctx);
  const former = !inTeamList(c.data, t.assignee);
  const who = (l: string) => (inTeamList(c.data, l) ? firstName(l) : `${l} (former member)`);
  // Asked to take it: the request is the whole row. Its owner, date and "Ask" can wait until you answer.
  if (offer && offer.to === c.actor.login) {
    return (
      <div className="editors"><OfferAsk t={t} c={c} /></div>
    );
  }
  const canCancel = offer && (offer.from === c.actor.login || c.actor.role === 'lead');
  return (
    <div className="editors">
      {offer && (
        // While a request is out, the owner sees it in place of the Who menu, with a way to take it back.
        <span className="offer-wait">
          <span>Asked {firstName(offer.to)}{offer.from === c.actor.login ? '' : ` for ${firstName(offer.from)}`}</span>
          {canCancel && <button type="button" className="link-btn" onClick={() => c.act({ name: 'cancelOffer', n: t.number }, t.number)}>Cancel request</button>}
        </span>
      )}
      {offer && owner && c.actor.role !== 'lead' ? null : assignOk ? (
        <Select label={`Who has #${t.number}`} value={t.assignee || ''}
          options={[...personOptions(c.data.team, true, c.main, undefined, owner && c.actor.role !== 'lead').map((o) => (o.value === '' && heir ? { ...o, hint: `Hands it to ${firstName(heir)}, who helps on it` } : o)), ...(former && t.assignee ? [{ value: t.assignee, label: `${t.assignee} (former member)`, hint: 'Left the team: reassign this' }] : [])]}
          onChange={(v) => c.act({ name: 'assign', n: t.number, to: v || null }, t.number)} />
      ) : takeOk ? (
        <button type="button" className="btn small take" onClick={() => c.act({ name: 'assign', n: t.number, to: c.actor.login }, t.number)}>Take it</button>
      ) : (
        <Locked reason={former ? 'This person has left the team. A lead can reassign it.' : can(c.actor, 'assign', t, c.lctx).reason}>
          {t.assignee ? `${who(t.assignee)}’s task` : 'A lead assigns this'}
        </Locked>
      )}
      {stateOk && <StatusField t={t} c={c} />}
      {dueOk ? (
        <DatePicker label={`Due date for #${t.number}`} value={t.due} today={store.snap.today} display={(v) => (v ? dueWord(v) : 'No deadline')}
          mark={ph ? { date: ph.due, label: `${ph.title} deadline` } : undefined}
          onChange={(v) => c.act({ name: 'setDue', n: t.number, due: v }, t.number)} />
      ) : <span className={`due-chip ${dueTone(t.due)}`}>{dueWord(t.due)}</span>}
      {levelOk && (
        <Select label={`How urgent #${t.number} is`} value={t.level || ''} options={levelOptions} className={`level-field ${t.level || 'normal'}`}
          onChange={(v) => c.act({ name: 'setLevel', n: t.number, level: (v || null) as Level | null }, t.number)} />
      )}
      {phaseOk && (
        <Select label={`Phase for #${t.number}`} value={t.phase} options={phaseOptions(c.data)} className="phase-field" placeholder="No phase"
          onChange={(v) => c.act({ name: 'setPhase', n: t.number, phase: v }, t.number)} />
      )}
      {!assignOk && !takeOk && t.assignee && !former && <button type="button" className="link-btn" onClick={() => c.askChange(t)}>Ask {firstName(t.assignee)}</button>}
    </div>
  );
}

function Block({ icon, title, count, children }: { icon: string; title: string; count?: string | number; children: ReactNode }) {
  return (
    <section className="detail-block">
      <h4><span className="block-icon"><Icon name={icon} size={15} /></span>{title}{count !== undefined && <span className="pill">{count}</span>}</h4>
      {children}
    </section>
  );
}

export function TaskDetail({ t, c }: { t: Task; c: Ctx }) {
  const list = t.checklist || [];
  const doneCount = list.filter((i) => i.done).length;
  const tickOk = can(c.actor, 'tick', t, c.lctx).ok;
  const pr = c.data.prs.find((p) => p.number === t.pr);
  const about = c.notes.filter((n) => !n.deleted && !n.replyTo && (n.about === `#${t.number}` || (t.branch && n.about === `branch:${t.branch}`)));
  const ph = phaseOf(c.data, t.phase);
  const nm = (l: string) => (inTeamList(c.data, l) ? firstName(l) : `${l} (former member)`);
  const [editing, setEditing] = useState(false);
  return (
    <div className="task-detail">
      {editing && <EditTask c={c} t={t} onDone={() => setEditing(false)} />}
      <div className="detail-col">
        <Block icon="notes" title="What it is">
          {t.body?.replace(/<!--[\s\S]*?-->/g, '').trim() ? <p className="body">{t.body.replace(/<!--[\s\S]*?-->/g, '').replace(/\n{3,}/g, '\n\n').trim()}</p> : <p className="empty">No description yet.{can(c.actor, 'editTask', t, c.lctx).ok ? ' Add one with Edit task.' : ''}</p>}
        </Block>
        {list.length > 0 && (
          <Block icon="check" title="Checklist" count={`${doneCount}/${list.length}`}>
            <ul className="checklist">
              {list.map((i, idx) => tickOk ? (
                <li key={idx} className={i.done ? 'done' : ''}>
                  <label className="tick"><input type="checkbox" checked={i.done} onChange={(e) => c.act({ name: 'tick', n: t.number, index: idx, done: e.target.checked }, t.number)} /><span className="box" aria-hidden="true"><Icon name="check" size={12} /></span>{i.text}</label>
                  {i.note && <p className="check-note">{i.note}</p>}
                </li>
              ) : <li key={idx} className={i.done ? 'done' : ''}><span className="box" aria-hidden="true">{i.done && <Icon name="check" size={12} />}</span>{i.text}<span className="sr-only">{i.done ? ' (done)' : ' (not done)'}</span>{i.note && <p className="check-note">{i.note}</p>}</li>)}
            </ul>
          </Block>
        )}
        <Block icon="tasks" title="Details">
          <dl className="facts">
            <dt>Who</dt><dd>{withWords(t, c.data)}{t.offer ? ` · asked ${t.offer.to === ME ? 'you' : firstName(t.offer.to)} to take it` : ''}</dd>
            <dt>Status</dt><dd>{stateWords[t.state]}</dd>
            {t.declined && !t.offer && <><dt>Request</dt><dd>{t.declined.by === ME ? 'You' : firstName(t.declined.by)} said no to taking it{t.declined.reason ? `: ${t.declined.reason}` : ''}</dd></>}
            <dt>Level</dt><dd>{levelWord[t.level || 'normal']}</dd>
            <dt>Due</dt><dd className={dueTone(t.due, t.state === 'done')}>{t.state === 'done' ? 'Done' : dueWord(t.due)}</dd>
            <dt>Phase</dt><dd>{ph ? `${ph.title} · ${dueWord(ph.due).replace('Due', 'deadline')}` : 'No phase (its milestone is gone)'}</dd>
            <dt>Area</dt><dd>{t.area}</dd>
            {t.branch && <><dt>Branch</dt><dd><code>{t.branch}</code></dd></>}
            {pr && <><dt>Pull request</dt><dd>#{pr.number} · <span className={`state ${checkWord[pr.checks][1]}`}>{checkWord[pr.checks][0].toLowerCase()}</span></dd></>}
          </dl>
        </Block>
        {t.assignee && <People t={t} c={c} />}
      </div>
      <div className="detail-col">
        <TaskTalk c={c} t={t} about={about} />
        <Block icon="history" title="History" count={(t.history || []).length}>
          <ol className="history">
            {[...(t.history || [])].reverse().map((h, i) => <li key={i}><time dateTime={h.when}>{shortDate(h.when.slice(0, 10))}</time><span><b>{h.by ? nameOf(h.by) : 'Someone'}</b> {historyText(h, nm)}</span></li>)}
          </ol>
        </Block>
        <div className="links">
          {t.state !== 'done' && can(c.actor, 'editTask', t, c.lctx).ok && <button type="button" className="btn-quiet small" onClick={() => setEditing(true)}>Edit task</button>}
          {t.state !== 'done' && <button type="button" className="btn-quiet small" onClick={() => c.noteAbout(t)}>Leave a note about this</button>}
          <a className="btn-quiet small" href={`${repoUrl()}/issues/${t.number}`}><Icon name="github" size={16} />Open on GitHub</a>
        </div>
      </div>
    </div>
  );
}

/** For a message box that stays on screen after Send: takes the message back when GitHub didn't. */
function useLost(text: string, setText: (v: string) => void, setError: (v: string) => void, attach: ReturnType<typeof useAttach>): Lost {
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const used = useRef(false);
  used.current = Boolean(text.trim()) || attach.any || attach.busy;
  return (sent, why) => {
    if (!here.current || used.current) return false;
    const was = unpack(sent);
    setText(was.text); attach.put(was.ids); setError(why);
    return true;
  };
}

/** Talk on a task. Every message is an ordinary note about the task, so it also shows in Notes (one inbox, no second
 * place to check). The task's talk is one thread: the first message starts it, the rest are replies to it. */
function TaskTalk({ c, t, about }: { c: Ctx; t: Task; about: Note[] }) {
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const [error, setError] = useState('');
  const roots = about.filter((n) => n.kind !== 'handoff');
  const rootIds = new Set(roots.map((n) => n.id));
  // crew notes about the task, plus plain comments left on its GitHub issue, in one list, oldest first.
  type Msg = { key: string; who: string; ago: number; text: string; github?: boolean };
  const msgs: Msg[] = [
    ...[...roots, ...c.notes.filter((n) => n.replyTo && rootIds.has(n.replyTo) && !n.deleted)].map((n) => ({ key: `n${n.id}`, who: n.who, ago: n.ago, text: [n.title, n.text].filter(Boolean).join('\n') })),
    ...(t.comments || []).map((g) => ({ key: `g${g.id}`, who: g.who, ago: g.ago, text: g.text, github: true })),
  ].sort((a, b) => b.ago - a.ago);
  const handoff = about.filter((n) => n.kind === 'handoff').sort((a, b) => a.ago - b.ago)[0];
  const shown = all ? msgs : msgs.slice(-5);
  const root = [...roots].sort((a, b) => a.ago - b.ago)[0];
  const attach = useAttach(setError, c.live);
  const lost = useLost(text, setText, setError, attach);
  const others = [t.assignee, ...(t.helpers || [])].filter((l): l is string => Boolean(l) && l !== ME && inTeamList(c.data, l));
  const send = (e: FormEvent) => {
    e.preventDefault();
    if ((!text.trim() && !attach.any) || attach.busy) return;
    const err = c.act({ name: 'postNote', text: attach.compose(text), to: others.length ? others.join(',') : 'all', about: `#${t.number}`, ...(root ? { replyTo: root.id } : {}) }, undefined, { lost });
    if (err) setError(err);
    else { setText(''); setError(''); attach.clear(); }
  };
  return (
    <Block icon="notes" title="Talk" count={msgs.length || undefined}>
      {handoff?.handoff && <p className="talk-handoff"><b>{handoff.claude ? `${firstName(handoff.who)}’s Claude` : nameOf(handoff.who)}</b> left a handoff {handoff.ago ? agoWord(handoff.ago) : 'just now'}. Next: {handoff.handoff.next}</p>}
      {msgs.length > 5 && !all && <button type="button" className="link-btn" onClick={() => setAll(true)}>Show {msgs.length - 5} earlier</button>}
      {shown.length ? (
        <ul className="talk">
          {shown.map((n) => (
            <li key={n.key} className={n.who === ME ? 'mine' : ''} style={{ ['--c' as string]: colourOf(n.who, c.main) }}>
              <span className="talk-who"><b>{n.who === ME ? 'You' : firstName(n.who)}</b> · {n.ago ? agoWord(n.ago) : 'just now'}{n.github && <> · <a className="talk-gh" href={`${repoUrl()}/issues/${t.number}#issuecomment-${n.key.slice(1)}`} target="_blank" rel="noreferrer">on GitHub</a></>}</span>
              <span className="talk-text"><Rich text={n.text} /></span>
            </li>
          ))}
        </ul>
      ) : <p className="empty">Nothing said here yet.</p>}
      {t.state !== 'done' && (
        <form className="talk-box" onSubmit={send}>
          <label className="sr-only" htmlFor={`talk-${t.number}`}>Message about #{t.number}</label>
          <textarea id={`talk-${t.number}`} className="text-field" rows={2} value={text} maxLength={4000} onPaste={attach.onPaste} onDragOver={attach.onDragOver} onDrop={attach.onDrop} onChange={(e) => { setText(e.target.value); setError(''); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(e); }}
            placeholder={others.length ? `Message ${andList(others.map(firstName))}` : 'Message the team about this task'} />
          <button className="btn small" type="submit" disabled={(!text.trim() && !attach.any) || attach.busy}>Send</button>
          {attach.button}
          {attach.previews}
        </form>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="talk-note">Also shows in Notes, so there’s one place to catch up. Comments left on the GitHub issue show here too.</p>
    </Block>
  );
}

/** Who works on a task with its owner. Helpers see it in their My tasks; an equal helper can also change the
 * status, date, checklist and helpers. Only the owner or a lead hands the task itself on. */
function People({ t, c }: { t: Task; c: Ctx }) {
  const helpers = t.helpers || [], equal = t.equal || [];
  const edit = t.state !== 'done' && can(c.actor, 'setHelpers', t, c.lctx).ok; // owner, equal helpers, leads
  const iHelp = helpers.includes(c.actor.login);
  const others = c.data.team.filter((p) => p.login !== t.assignee && !helpers.includes(p.login));
  const save = (h: string[], e: string[]) => c.act({ name: 'setHelpers', n: t.number, helpers: h, equal: e.filter((x) => h.includes(x)) }, t.number);
  const who = (l: string) => { const p = c.data.team.find((x) => x.login === l); return p ? `${p.name}${l === ME ? ' (you)' : ''}` : `${l} (former member)`; };
  return (
    <Block icon="members" title="Working on it" count={1 + helpers.length}>
      <ul className="people-list">
        <li className="owner">
          <Avatar login={t.assignee} main={c.main} size={28} />
          <span className="people-name">{who(t.assignee!)}</span>
          <span className="people-role">Owner</span>
        </li>
        {helpers.map((h) => (
          <li key={h}>
            <Avatar login={h} main={c.main} size={28} />
            <span className="people-name">{who(h)}</span>
            {edit && inTeamList(c.data, h) ? (
              <label className="people-eq" title="Can change the status, date, checklist and helpers. Only the owner or a lead hands the task on.">
                <input type="checkbox" checked={equal.includes(h)} onChange={(e) => save(helpers, e.target.checked ? [...equal, h] : equal.filter((x) => x !== h))} />Same rights as the owner
              </label>
            ) : <span className="people-role">{equal.includes(h) ? 'Helper, same rights as the owner' : 'Helper'}</span>}
            {edit && <button type="button" className="icon-btn" aria-label={`Take ${who(h)} off #${t.number}`} onClick={() => save(helpers.filter((x) => x !== h), equal)}>×</button>}
          </li>
        ))}
      </ul>
      {edit && others.length > 0 && helpers.length < HELPERS_MAX && (
        <Select label={`Add a helper to #${t.number}`} value="" placeholder="Add a helper" className="add-helper"
          options={personOptions(others, false, c.main)} onChange={(v) => { if (v) save([...helpers, v], equal); }} />
      )}
      {!edit && iHelp && t.state !== 'done' && <button type="button" className="btn-quiet small" onClick={() => save(helpers.filter((x) => x !== c.actor.login), equal.filter((x) => x !== c.actor.login))}>Leave this task</button>}
      <p className="people-line">Helpers see this task in their My tasks. {equal.length ? 'Same rights means they can change its status, date, checklist and helpers.' : ''} Only the owner or a lead hands it on.</p>
    </Block>
  );
}

function TaskItem({ t, c, showWho = true, controls = true, extra }: { t: Task; c: Ctx; showWho?: boolean; controls?: boolean; extra?: ReactNode }) {
  // Kept by the app, not this row, so a task that moves to another group stays open.
  const expanded = c.opened.has(t.number);
  const setExpanded = () => c.toggleOpen(t.number);
  const ph = phaseOf(c.data, t.phase);
  const list = t.checklist || [];
  // The line under the title only says what the controls beside it don't already show.
  const stateShown = controls && (t.state === 'done' || can(c.actor, 'setState', t, c.lctx).ok);
  const phaseShown = controls && t.state !== 'done' && can(c.actor, 'setPhase', t, c.lctx).ok;
  return (
    <li className={`task${expanded ? ' open' : ''}${c.flash === t.number ? ' flash' : ''}`} id={`task-${t.number}`} style={{ ['--c' as string]: colourOf(t.assignee, c.main) }}>
      <div className="task-line">
        <button type="button" className="task-toggle" aria-expanded={expanded} disabled={isNew(t)} onClick={setExpanded}>
          <svg className="task-chev" width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3 7.5 6 4.5 9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {showWho && <Avatar login={t.assignee} main={c.main} size={28} />}
          <span className="row-main">
            <b className="with-tag"><i>{taskNo(t)} {t.title}</i>{!controls || !can(c.actor, 'setLevel', t, c.lctx).ok || t.state === 'done' ? <LevelTag level={t.level} /> : null}</b>
            <span>
              {[
                showWho ? withWords(t, c.data) : t.assignee && t.assignee !== ME && t.helpers?.includes(ME) ? `Helping ${firstName(t.assignee)}` : !!t.helpers?.length && `with ${andList(t.helpers.map((h) => (h === ME ? 'you' : firstName(h))))}`,
                !stateShown && !(t.state === 'done' && !controls) && stateWords[t.state],
                !phaseShown && (ph?.title || 'No phase'),
                list.length > 0 && t.state !== 'done' && `${list.filter((i) => i.done).length}/${list.length} done`,
              ].filter(Boolean).join(' · ')}
              {!controls && <>{(showWho || !phaseShown) ? ' · ' : ''}<span className={`due ${dueTone(t.due, t.state === 'done')}`}>{t.state === 'done' ? 'Done' : dueWord(t.due)}</span></>}
            </span>
          </span>
        </button>
        {controls && <TaskControls t={t} c={c} />}
      </div>
      {extra}
      {expanded && !isNew(t) && <TaskDetail t={t} c={c} />}
    </li>
  );
}

// ---------------- Overview ----------------
const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Evening' : h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening'; };

/** One line for someone back after a day or more: what the team did since. The time they were last here is kept for
 * the whole visit (sessionStorage), so a reload doesn't lose the line. The sample team always pretends two days. */
function useAway(activity: Activity[]): string | null {
  const key = `crew:lastSeen:${store.snap.repo.owner}/${store.snap.repo.name}:${ME}`;
  const [since] = useState(() => {
    if (!store.live) return Date.now() - 2 * 86400000;
    const kept = Number(sessionStorage.getItem(key));
    if (kept) return kept;
    const last = Number(localStorage.getItem(key)) || 0;
    sessionStorage.setItem(key, String(last || Date.now()));
    return last;
  });
  useEffect(() => { if (store.live) localStorage.setItem(key, String(Date.now())); }, [key]);
  if (!since || Date.now() - since < 86400000) return null;
  const mins = (Date.now() - since) / 60000;
  const theirs = activity.filter((a) => a.who !== ME && a.ago <= mins);
  const n = (k: Activity['kind'][]) => theirs.filter((a) => k.includes(a.kind)).length;
  const parts = [[n(['task', 'commit']), 'update', 'updates'], [n(['pr']), 'pull request change', 'pull request changes'], [n(['note', 'handoff']), 'note', 'notes']] as const;
  const said = parts.filter(([v]) => v > 0).map(([v, one, many]) => `${v} ${v === 1 ? one : many}`);
  if (!said.length) return null;
  const day = new Date(since).toLocaleDateString('en-GB', { weekday: 'long' });
  return `Since ${day}: ${said.join(', ')} from the team.`;
}

const NEEDS_SHOWN = 4;
/** Whose it is and when it is due, for a bar's tip. */
const barOf = (t: Task, d: Data, on: boolean): Bar => ({ key: t.number, title: `${taskNo(t)} ${t.title}`, on, lines: [withWords(t, d), t.state === 'done' ? 'Done' : dueWord(t.due)] });
const onFirst = (a: Bar, b: Bar) => Number(b.on) - Number(a.on);

export function Overview(c: Ctx) {
  const { tasks, notes, go, activity, data } = c;
  const [allNeeds, setAllNeeds] = useState(false);
  const items = needsYou(tasks, notes, data);
  const shown = allNeeds || items.length === NEEDS_SHOWN + 1 ? items : items.slice(0, NEEDS_SHOWN);
  const openTasks = tasks.filter(open);
  const week = openTasks.filter((t) => t.due && daysUntil(t.due) <= 7).sort(byDue);
  const yours = week.filter((t) => onTask(t, ME)).length;
  const free = openTasks.filter((t) => !t.assignee).length;
  const phases = planPhases(data.phases);
  const current = phases.find((p) => daysUntil(p.due) >= 0) || phases[phases.length - 1];
  const inPhase = current ? tasks.filter((t) => t.phase === current.number) : [];
  const done = inPhase.filter((t) => t.state === 'done').length;
  const away = useAway(activity);
  const start = !tasks.length; // a brand new team: getting set up comes before empty numbers
  return (
    <div className="ov">
      <header className="ov-hello">
        <div>
          <h1>{greeting()}, {firstName(ME)}</h1>
          <p>{away || (items.length ? `${items.length} ${items.length === 1 ? 'thing needs' : 'things need'} you.` : 'Nothing needs you right now.')}</p>
        </div>
        <div className="ov-acts">
          <button type="button" className="btn-quiet small" onClick={() => c.writeNote('all', '')}>Write a note</button>
          <button type="button" className="btn small" onClick={c.newTask}>New task</button>
        </div>
      </header>
      {start && c.setup}
      <div className="ov-stats">
        <StatCard label="Due this week" to="mine" value={week.length} on={`${yours} yours`} off={`${week.length - yours} for others`} bars={week.map((t) => barOf(t, data, onTask(t, ME))).sort(onFirst)} />
        <StatCard label={current ? `Phase: ${current.title}` : 'No phase yet'} to="plan" value={`${done} of ${inPhase.length}`} on={`${done} done`} off={`${inPhase.length - done} left`} bars={inPhase.map((t) => barOf(t, data, t.state === 'done')).sort(onFirst)} />
        <StatCard label="Free tasks" to="tasks/unassigned" value={free} on={`${free} free`} off={`${openTasks.length - free} taken`} bars={openTasks.map((t) => barOf(t, data, !t.assignee)).sort(onFirst)} />
      </div>
      <div className="ov-mid">
        <ActivityCard tasks={tasks} notes={notes} donePrs={data.donePrs} activity={activity} />
        <section className="ov-box ov-needs glass" aria-labelledby="needs-title">
          <h2 id="needs-title">Needs you {items.length > 0 && <em>{items.length}</em>}</h2>
          {items.length ? (
            <ul>
              {shown.map((i) => <li key={i.key}><span><b>{i.title}</b><em>{i.why}</em></span><button type="button" className="btn-quiet small" onClick={() => go(i.to)} aria-label={`View ${i.title}`}>View</button></li>)}
            </ul>
          ) : <p className="empty">Nothing is waiting on you.</p>}
          {items.length > NEEDS_SHOWN + 1 && <button type="button" className="ov-more" aria-expanded={allNeeds} onClick={() => setAllNeeds((v) => !v)}>{allNeeds ? 'Show fewer' : `Show ${items.length - NEEDS_SHOWN} more`}</button>}
        </section>
      </div>
      {data.release && <GoLive c={c} release={data.release} />}
      {!start && c.setup}
      <Tooltip />
    </div>
  );
}


// ---------------- My tasks ----------------
export function Mine(c: Ctx) {
  const [older, setOlder] = useState(false);
  const mine = c.tasks.filter((t) => onTask(t, ME));
  const doneAll = mine.filter((t) => !open(t)).sort((a, b) => doneOn(b).localeCompare(doneOn(a)));
  const doneShown = older ? doneAll : doneAll.filter((t) => daysBetween(doneOn(t), store.snap.today) <= RECENT_DAYS);
  const groups: [string, Task[], string][] = [
    ['Asked to take', c.tasks.filter((t) => t.offer?.to === ME && open(t)), 'late'],
    ['Overdue', mine.filter((t) => open(t) && t.due && daysUntil(t.due) < 0), 'late'],
    ['Due this week', mine.filter((t) => open(t) && t.due && daysUntil(t.due) >= 0 && daysUntil(t.due) <= 7), ''],
    ['Later', mine.filter((t) => open(t) && t.due && daysUntil(t.due) > 7), ''],
    ['No deadline', mine.filter((t) => open(t) && !t.due), ''],
    ['Done', doneShown, ''],
  ];
  return (
    <>
      <PageHead icon="mine" title="My tasks" desc="Everything assigned to you, soonest first. Open one to see the details." />
      {groups.filter(([, l]) => l.length).map(([title, list, tone], i) => (
        <FoldPanel key={title} k={`mine:${title}`} id={`mine-${i}`} title={title} count={list.length} tone={tone ? 'accent' : undefined}>
          {title === 'Asked to take' && <p className="panel-note">A teammate wants to hand these to you. Nothing changes until you accept.</p>}
          <ul className="rows tasks">{(title === 'Done' ? list : [...list].sort(byDue)).map((t) => <TaskItem key={t.number} t={t} c={c} showWho={title === 'Asked to take'} controls={open(t)} />)}</ul>
          {title === 'Done' && doneAll.length > doneShown.length && <button type="button" className="link-btn more-btn" onClick={() => setOlder(true)}>Show {doneAll.length - doneShown.length} older</button>}
        </FoldPanel>
      ))}
      {!mine.some(open) && !c.tasks.some((t) => t.offer?.to === ME) && <p className="empty">{c.tasks.some((t) => open(t) && !t.assignee) ? <>Nothing assigned to you. Pick something from <a href="#tasks/unassigned">Free tasks</a>, or ask Claude “what should I work on?”.</> : <>Nothing assigned to you, and no free tasks yet. Tell Claude what you want to build: it sets up the task for you.</>}</p>}
    </>
  );
}

// ---------------- Tasks ----------------
/** The big card in the middle of the screen, the page behind blurred: for adding and changing things.
 * Escape closes an open menu or calendar first, then the card. */
export function ModalCard({ id, title, onClose, onSubmit, children, actions, wide = false, required = true, className = '', lost }: { lost?: string; id: string; title: string; onClose: () => void; onSubmit: (e: FormEvent) => void; children: ReactNode; actions: ReactNode; wide?: boolean; required?: boolean; className?: string }) {
  const ref = useModal<HTMLFormElement>(true);
  // Typed something? A stray click outside or Escape asks before throwing it away. Cancel and Save stay direct.
  const [dirty, setDirty] = useState(Boolean(lost));
  const [asking, setAsking] = useState(false);
  const leave = useCallback(() => { if (dirty) setAsking(true); else onClose(); }, [dirty, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.pop')) return;
      e.stopPropagation();
      if (asking) setAsking(false); else leave();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [leave, asking]);
  return createPortal(
    <>
      <div className="modal-scrim blur" onClick={leave} />
      <form ref={ref} className={`confirm task-card glass${wide ? ' wide' : ''}${className ? ' ' + className : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} onSubmit={onSubmit} onInput={() => setDirty(true)} noValidate>
        <div className="task-card-head">
          <h2 id={id}>{title}</h2>
          {required && <p><b className="req" aria-hidden="true">*</b> required</p>}
        </div>
        {lost && <p className="form-error" role="alert">{lost} Everything you typed is still here.</p>}
        {children}
        {asking
          ? <div key="discard" className="form-actions discard danger" role="alert">
              <p><Icon name="alert" size={18} />Close without saving? What you typed is lost.</p>
              <button type="button" className="btn-quiet small" onClick={() => setAsking(false)} autoFocus>Keep editing</button>
              <button type="button" className="btn small danger" onClick={onClose}>Discard</button>
            </div>
          : <div key="actions" className="form-actions">{actions}</div>}
      </form>
    </>,
    document.body,
  );
}
const Req = () => <b className="req" aria-hidden="true">*</b>;
const Opt = () => <em className="opt">optional</em>;

/** Edit a task in the same card: title, description, checklist, and (for a lead) its phase. Owner and helpers stay
 * on the task itself, where requests and confirms already work. */
function EditTask({ c, t, onDone, again, before, lost }: { c: Ctx; t: Task; onDone: () => void; again?: Extract<ActionInput, { name: 'editTask' }>; before?: Task; lost?: string }) {
  const lead = c.actor.role === 'lead';
  const [title, setTitle] = useState(again?.title ?? t.title);
  const [body, setBody] = useState(again?.body ?? t.body ?? '');
  const [items, setItems] = useState(() => (again?.checklist || t.checklist || []).map((i, k) => ({ ...i, k })));
  const [phase, setPhaseV] = useState(t.phase);
  const [error, setError] = useState('');
  const next = useRef(items.length);
  const was = useRef(before ?? t); // the task these words were typed over: `t` moves on when a teammate changes it
  const words = (x: Task) => JSON.stringify([x.title, x.body || '', x.checklist || []]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const typed = items.filter((i) => i.text.trim()).map(({ text, done, note }) => ({ text: text.trim(), done, ...(note?.trim() ? { note: note.trim() } : {}) }));
    // Sent before, and it did land though no answer came: nothing left to send.
    if (again && phase === t.phase && words(t) === words({ ...t, title: title.trim(), body: body.trim(), checklist: typed })) { onDone(); return; }
    if (words(t) !== words(was.current)) { setError('Someone changed this task while you were editing. Copy what you need, press Cancel to see their version, then edit again.'); return; }
    const err = c.act({ name: 'editTask', n: t.number, title, body, checklist: items.filter((i) => i.text.trim()).map(({ text, done, note }) => ({ text, done, ...(note?.trim() ? { note } : {}) })) }, t.number, { quiet: phase !== was.current.phase });
    if (err) { setError(err); return; }
    if (lead && phase !== was.current.phase) { const e2 = c.act({ name: 'setPhase', n: t.number, phase }, t.number); if (e2) { setError(e2); return; } }
    onDone();
  };
  const set = (k: number, v: Partial<{ text: string; done: boolean; note: string }>) => setItems((l) => l.map((i) => (i.k === k ? { ...i, ...v } : i)));
  return (
    <ModalCard id="edit-task-title" title={`Edit #${t.number}`} lost={lost} onClose={onDone} onSubmit={submit}
      actions={<><button className="btn-quiet small" type="button" onClick={onDone}>Cancel</button><button className="btn small" type="submit">Save</button></>}>
      <label className="labelled"><span>Title <Req /></span><input className="text-field" value={title} onChange={(e) => { setTitle(e.target.value); setError(''); }} maxLength={TITLE_MAX} autoFocus required aria-required="true" /></label>
      {lead && c.data.phases.length > 0 && <div className="labelled"><span>Phase <Req /></span><Select label="Phase" value={phase} options={phaseOptions(c.data)} onChange={setPhaseV} /></div>}
      <label className="labelled"><span>Description <Opt /></span><textarea className="text-field" rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} placeholder="What it is, and how you'll know it's done" /></label>
      <div className="labelled"><span>Checklist <Opt /></span>
        <ul className="check-edit">
          {items.map((i, idx) => (
            <li key={i.k}>
              <label className="tick-only"><input type="checkbox" checked={i.done} onChange={(e) => set(i.k, { done: e.target.checked })} aria-label={`Step ${idx + 1} done`} /></label>
              <input className="text-field" value={i.text} maxLength={200} onChange={(e) => set(i.k, { text: e.target.value })} aria-label={`Step ${idx + 1}`}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const k = next.current++; setItems((l) => [...l.slice(0, idx + 1), { text: '', done: false, k }, ...l.slice(idx + 1)]); requestAnimationFrame(() => (document.querySelector<HTMLInputElement>(`.check-edit li:nth-child(${idx + 2}) .text-field`))?.focus()); } }} />
              <button type="button" className="icon-btn" aria-label={`Remove step ${idx + 1}`} onClick={() => setItems((l) => l.filter((x) => x.k !== i.k))}>×</button>
              {i.note !== undefined
                ? <input className="text-field check-note-field" value={i.note} maxLength={300} onChange={(e) => set(i.k, { note: e.target.value })} aria-label={`Description of step ${idx + 1}`} placeholder="A short description (optional)" autoFocus={!i.note} />
                : <button type="button" className="link-btn add-note" onClick={() => set(i.k, { note: '' })}>+ Description</button>}
            </li>
          ))}
        </ul>
        <button type="button" className="link-btn add-step" onClick={() => { const k = next.current++; setItems((l) => [...l, { text: '', done: false, k }]); requestAnimationFrame(() => (document.querySelector<HTMLInputElement>('.check-edit li:last-child .text-field'))?.focus()); }}>+ Add a step</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </ModalCard>
  );
}

/** Add a task: a big card in the middle, the page behind blurred. Required fields carry a *, the rest say optional. */
export function NewTask({ c, onDone, from, again, lost }: { c: Ctx; onDone: () => void; from?: Idea; again?: Extract<ActionInput, { name: 'createTask' | 'makeTask' }>; lost?: string }) {
  const made = again?.name === 'createTask' ? again : undefined;
  const lead = c.actor.role === 'lead';
  const hasPhases = c.data.phases.length > 0;
  const [title, setTitle] = useState(again?.title ?? from?.title ?? '');
  const [who, setWho] = useState(again?.assignee || '');
  const [helpers, setHelpers] = useState(made?.helpers?.join(',') || '');
  const [due, setDueV] = useState<string | null>(again?.due || null);
  const [phase, setPhaseV] = useState(again?.phase || planPhases(c.data.phases).find((p) => p.due && daysUntil(p.due) >= 0)?.number || c.data.phases[0]?.number || 0);
  const [body, setBody] = useState(again ? again.body || '' : from?.body || '');
  const [checks, setChecks] = useState(made?.checklist?.join('\n') || '');
  const [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const helperList = who ? helpers.split(',').filter(Boolean).filter((h) => h !== who) : [];
    const checklist = checks.split('\n').map((x) => x.trim()).filter(Boolean);
    // The error shows once, here in the card, not in a toast as well.
    const err = from ? c.act({ name: 'makeTask', n: from.number, title, assignee: who || null, due, phase, body: body.trim() || undefined }, undefined, { quiet: true }) : c.act({ name: 'createTask', title, assignee: who || null, due, phase, body: body.trim() || undefined, checklist: checklist.length ? checklist : undefined, helpers: helperList.length ? helperList : undefined }, undefined, { quiet: true });
    if (err) setError(err);
    else onDone();
  };
  const ph = phaseOf(c.data, phase);
  return (
    <ModalCard id="new-title" title={from ? 'Make it a task' : 'New task'} lost={lost} onClose={onDone} onSubmit={submit}
      actions={<><button className="btn-quiet small" type="button" onClick={onDone}>Cancel</button><button className="btn small" type="submit">{from ? 'Make it a task' : 'Add task'}</button></>}>
        {from && <p className="panel-note">#{from.number} stays the same issue: it leaves Ideas and shows on Tasks and the Plan. {firstName(from.by)} is kept as who had it.</p>}
        <label className="labelled"><span>Title <Req /> <small className="count" aria-live="polite">{title.length > TITLE_MAX - 30 ? `${title.length} / ${TITLE_MAX}` : ''}</small></span>
          <input className="text-field" value={title} onChange={(e) => { setTitle(e.target.value); setError(''); }} maxLength={TITLE_MAX} placeholder="What needs doing?" autoFocus required aria-required="true" aria-invalid={!!error && !title.trim()} /></label>
        <div className="task-card-row">
          {hasPhases
            ? <div className="labelled"><span>Phase <Req /></span><Select label="Phase" value={phase} options={phaseOptions(c.data)} onChange={setPhaseV} /></div>
            : <div className="labelled"><span>Phase</span><p className="task-card-note">No phases yet. A lead adds them on the Plan page.</p></div>}
          <div className="labelled"><span>Due date <Opt /></span><DatePicker label="Due date" value={due} today={store.snap.today} display={(v) => (v ? dueWord(v) : 'No deadline')} onChange={setDueV} mark={ph ? { date: ph.due, label: `${ph.title} deadline` } : undefined} /></div>
        </div>
        <div className="task-card-row">
          <div className="labelled"><span>Owner <Opt /></span><Select label="Owner" value={who} options={personOptions(c.data.team, true, c.main, lead ? undefined : [c.actor.login])} onChange={(v) => { setWho(v); if (!v) setHelpers(''); }} /></div>
          {!from && <div className="labelled"><span>Helpers <Opt /></span>
            {who
              ? <Select multi none="" label="Helpers" value={helpers.split(',').filter((h) => h && h !== who).join(',')} placeholder="Nobody" options={personOptions(c.data.team.filter((p) => p.login !== who), false, c.main)} onChange={(v) => setHelpers(String(v))} />
              : <p className="task-card-note">Pick an owner first.</p>}
          </div>}
        </div>
        <label className="labelled"><span>Description <Opt /></span><textarea className="text-field" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} placeholder="What it is, and how you'll know it's done" /></label>
        {!from && <label className="labelled"><span>Checklist <Opt /></span><textarea className="text-field" rows={3} value={checks} onChange={(e) => setChecks(e.target.value)} placeholder={'One step per line'} /></label>}
        {!lead && <p className="panel-note">As a member you can own a task yourself or leave it free. A lead can give it to someone else.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
    </ModalCard>
  );
}

/** Copy text, and say so only when it really worked. Otherwise select it and say how to copy by hand. */
function CopyCmd({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'failed'>('idle');
  const code = useRef<HTMLElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('ok');
    } catch {
      const r = document.createRange();
      if (code.current) { r.selectNodeContents(code.current); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); }
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2400);
  };
  return (
    <button type="button" className="cmd-chip" onClick={copy}>
      <code ref={code}>{text}</code>
      <Icon name={state === 'ok' ? 'check' : 'copy'} size={14} />
      <span className={state === 'failed' ? 'cmd-hint' : 'sr-only'} aria-live="polite">{state === 'ok' ? 'Copied' : state === 'failed' ? `Press ${/Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl+'}C to copy` : 'Copy'}</span>
    </button>
  );
}

/** Filters live in the address (?q=, ?phase=, ?late=1), so a reload or a shared link keeps them. */
function useFilter() {
  const read = () => new URLSearchParams(location.search);
  const [f, setF] = useState(() => ({ q: read().get('q') || '', phase: Number(read().get('phase')) || 0, late: read().get('late') === '1' }));
  const set = (next: Partial<typeof f>) => {
    const v = { ...f, ...next };
    setF(v);
    const p = read(); // keeps ?repo=, so a shared link opens the same repo
    for (const k of ['q', 'phase', 'late']) p.delete(k);
    if (v.q) p.set('q', v.q);
    if (v.phase) p.set('phase', String(v.phase));
    if (v.late) p.set('late', '1');
    const qs = p.toString();
    history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
  };
  return [f, set] as const;
}

/** Most urgent first; tasks at the same level keep their order. */
const byLevel = (ts: Task[]) => [...ts].sort((a, b) => levelRank(a.level) - levelRank(b.level));
/** Free tasks grouped by phase, in plan order, so what comes first is on top. Tasks whose phase is gone go last. */
function freeByPhase(free: Task[], phases: Phase[]) {
  const ordered = planPhases(phases);
  const groups = ordered.map((p) => ({ key: `p${p.number}`, title: p.title, due: p.due as string | null, tasks: byLevel(free.filter((t) => t.phase === p.number)) }));
  const known = new Set(ordered.map((p) => p.number));
  groups.push({ key: 'none', title: 'No phase', due: null, tasks: byLevel(free.filter((t) => !known.has(t.phase))) });
  return groups.filter((g) => g.tasks.length);
}

/** A panel whose list folds away with a tap on its header; remembered per group on this device. */
function FoldPanel({ k, id, title, count, tone, head, style, className = '', children }: { k: string; id: string; title: string; count?: number; tone?: 'accent' | 'main'; head?: ReactNode; style?: CSSProperties; className?: string; children: ReactNode }) {
  const fold = useFold(k);
  return (
    <section className={`panel${className ? ' ' + className : ''}`} aria-labelledby={id} style={style}>
      <PanelHead id={id} title={title} count={count} tone={tone} fold={fold}>{head}</PanelHead>
      <FoldBody id={id} folded={fold[0]}>{children}</FoldBody>
    </section>
  );
}
function PhaseGroup({ k, id, title, children }: { k: string; id: string; title: ReactNode; children: ReactNode }) {
  const fold = useFold(k);
  return (
    <div className="phase-group">
      <FoldHead id={id} fold={fold}>{title}</FoldHead>
      <FoldBody id={id} folded={fold[0]}>{children}</FoldBody>
    </div>
  );
}

export function Tasks(c: Ctx) {
  const tab = c.sub === 'unassigned' ? 'unassigned' : c.sub === 'done' ? 'done' : 'everyone';
  const [adding, setAdding] = useState(false);
  const [older, setOlder] = useState(false);
  const [f, setF] = useFilter();
  const q = f.q.trim().toLowerCase();
  const match = (t: Task) => (!q || `#${t.number} ${t.title} ${t.assignee || ''} ${t.area}`.toLowerCase().includes(q))
    && (!f.phase || t.phase === f.phase) && (!f.late || Boolean(t.due && open(t) && daysUntil(t.due) < 0));
  const shown = c.tasks.filter(match);
  const active = shown.filter(open);
  const free = active.filter((t) => !t.assignee).sort(byDue);
  // People not in the team list (they left, or were never added) get their own group, so nothing vanishes.
  const others = active.filter((t) => t.assignee && !inTeamList(c.data, t.assignee)).sort(byDue);
  const doneAll = shown.filter((t) => !open(t)).sort((a, b) => doneOn(b).localeCompare(doneOn(a)));
  const doneShown = older ? doneAll : doneAll.filter((t) => daysBetween(doneOn(t), store.snap.today) <= RECENT_DAYS);
  const filtering = Boolean(q || f.phase || f.late);
  return (
    <>
      <PageHead icon="tasks" title="Tasks" desc={c.actor.role === 'lead' ? 'Who is doing what, and by when. As a lead you can assign anyone.' : 'Who is doing what, and by when. Take a free task, or change your own.'}>
        <button type="button" className="btn small" onClick={() => setAdding((v) => !v)} aria-expanded={adding}><Icon name="plus" size={16} />New task</button>
      </PageHead>
      {adding && <NewTask c={c} onDone={() => setAdding(false)} />}
      <div className="filter-row" role="search">
        <label className="labelled grow"><span className="sr-only">Search tasks</span><input id="task-search" className="text-field" type="search" value={f.q} onChange={(e) => setF({ q: e.target.value })} placeholder="Search tasks" /></label>
        <Select label="Phase" value={f.phase} options={[{ value: 0, label: 'Every phase' }, ...phaseOptions(c.data)]} onChange={(v) => setF({ phase: v })} />
        <label className="check-label"><input type="checkbox" checked={f.late} onChange={(e) => setF({ late: e.target.checked })} />Only late</label>
        {filtering && <button type="button" className="link-btn" onClick={() => setF({ q: '', phase: 0, late: false })}>Clear</button>}
      </div>
      <nav className="tabs" aria-label="Task views">
        <a href="#tasks" aria-current={tab === 'everyone' ? 'page' : undefined}>By person <span className="pill">{active.length - free.length}</span></a>
        <a href="#tasks/unassigned" aria-current={tab === 'unassigned' ? 'page' : undefined}>Free tasks <span className="pill">{free.length}</span></a>
        <a href="#tasks/done" aria-current={tab === 'done' ? 'page' : undefined}>Done <span className="pill">{doneAll.length}</span></a>
      </nav>
      {tab === 'everyone' && c.data.team.map((p) => {
        const list = active.filter((t) => t.assignee === p.login).sort(byDue);
        if (filtering && !list.length) return null;
        return (
          <FoldPanel key={p.login} k={`tasks:person:${p.login}`} id={`t-${p.login}`} title={p.login === ME ? `${p.name} (you)` : p.name} count={list.length}
            head={p.role === 'lead' ? <span className="role-tag">Lead</span> : undefined} style={{ ['--c' as string]: colourOf(p.login, c.main) }}>
            {list.length ? <ul className="rows tasks">{list.map((t) => <TaskItem key={t.number} t={t} c={c} showWho={false} />)}</ul> : <p className="empty">Nothing assigned.</p>}
          </FoldPanel>
        );
      })}
      {tab === 'everyone' && others.length > 0 && (
        <FoldPanel k="tasks:others" id="t-others" title="Others" count={others.length}>
          <p className="panel-note">People who aren’t on the team list, such as someone who left. A lead can reassign their tasks.</p>
          <ul className="rows tasks">{others.map((t) => <TaskItem key={t.number} t={t} c={c} />)}</ul>
        </FoldPanel>
      )}
      {tab === 'everyone' && filtering && active.length - free.length === 0 && <p className="empty">No task matches. Try clearing the filters.</p>}
      {tab === 'unassigned' && (
        <section className="panel" aria-labelledby="t-un">
          <PanelHead id="t-un" title="Free to pick up" count={free.length} />
          <p className="panel-note">{c.actor.role === 'lead' ? 'Give one to someone, or start it in Claude with the command.' : 'Take one here, or start it in Claude with the command.'}</p>
          {free.length ? freeByPhase(free, c.data.phases).map((g) => (
            <PhaseGroup key={g.key} k={`tasks:free:${g.key}`} id={`t-free-${g.key}`} title={<>{g.title}<span className="pill">{g.tasks.length}</span>{g.due && <span> · {daysUntil(g.due) < 0 ? 'deadline passed' : dueWord(g.due).replace('Due', 'deadline')}</span>}</>}>
              <ul className="rows tasks">
                {g.tasks.map((t) => <TaskItem key={t.number} t={t} c={c} extra={isNew(t) ? undefined : <CopyCmd text={`Start #${t.number} with crew`} />} />)}
              </ul>
            </PhaseGroup>
          )) : <p className="empty">{filtering ? 'No free task matches.' : 'Every task has someone.'}</p>}
        </section>
      )}
      {tab === 'done' && (
        <FoldPanel k="tasks:done" id="t-done" title={older ? 'Done' : `Done in the last ${RECENT_DAYS} days`} count={doneShown.length}>
          {doneShown.length ? <ul className="rows tasks">{doneShown.map((t) => <TaskItem key={t.number} t={t} c={c} controls={false} />)}</ul> : <p className="empty">Nothing finished lately.</p>}
          {doneAll.length > doneShown.length && <button type="button" className="link-btn more-btn" onClick={() => setOlder(true)}>Show {doneAll.length - doneShown.length} older</button>}
        </FoldPanel>
      )}
      {!c.live && <p className="demo-note">Sample data: changes stay in this tab.</p>}
    </>
  );
}

// ---------------- Ideas ----------------
/** Anything the team might do later. Not a task yet: no phase, no owner, no date. A 👍 backs it; a lead makes the
 * best ones tasks (the same issue) or closes one as not doing, with a reason. */
export function Ideas(c: Ctx & { ideas: Idea[] }) {
  const lead = c.actor.role === 'lead';
  const [adding, setAdding] = useState(false);
  const [making, setMaking] = useState<Idea | null>(null);
  // Most backed first when the page opens; a 👍 while you're here never moves a row out from under your finger.
  const order = useRef<number[] | null>(null);
  if (!order.current) order.current = c.ideas.map((i) => i.number);
  const known = new Map(order.current.map((n, k) => [n, k]));
  const list = [...c.ideas].sort((a, b) => (known.get(a.number) ?? -1) - (known.get(b.number) ?? -1));
  return (
    <>
      <PageHead icon="ideas" title="Ideas" desc={lead ? 'Things the team might do later. Back the ones you want with a 👍. Turn the best ones into tasks.' : 'Things the team might do later. Back the ones you want with a 👍; a lead turns the best ones into tasks.'}>
        <button type="button" className="btn small" onClick={() => setAdding((v) => !v)} aria-expanded={adding}><Icon name="plus" size={16} />New idea</button>
      </PageHead>
      {adding && <IdeaForm c={c} onDone={() => setAdding(false)} />}
      {making && <NewTask c={c} from={making} onDone={() => setMaking(null)} />}
      <section className="panel" aria-labelledby="ideas-list">
        <PanelHead id="ideas-list" title="Most backed first" count={c.ideas.length} />
        <p className="panel-note">An idea has no phase, owner or date. It stays off Tasks, the Plan and Up next until a lead makes it a task.</p>
        {c.ideas.length
          ? <ul className="rows ideas">{list.map((i) => <IdeaItem key={i.number} i={i} c={c} onMake={() => setMaking(i)} />)}</ul>
          : <p className="empty">No ideas yet. Add one: a title is enough.</p>}
      </section>
      {!c.live && <p className="demo-note">Sample data: changes stay in this tab.</p>}
    </>
  );
}

function IdeaForm({ c, onDone, again, lost }: { c: Ctx; onDone: () => void; again?: Extract<ActionInput, { name: 'addIdea' }>; lost?: string }) {
  const [title, setTitle] = useState(again?.title || '');
  const [body, setBody] = useState(again?.body || '');
  const [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const err = c.act({ name: 'addIdea', title, ...(body.trim() ? { body: body.trim() } : {}) }, undefined, { quiet: true });
    if (err) setError(err); else onDone();
  };
  return (
    <ModalCard id="idea-title" title="New idea" lost={lost} onClose={onDone} onSubmit={submit}
      actions={<><button className="btn-quiet small" type="button" onClick={onDone}>Cancel</button><button className="btn small" type="submit">Add idea</button></>}>
      <label className="labelled"><span>Idea <Req /></span>
        <input className="text-field" value={title} onChange={(e) => { setTitle(e.target.value); setError(''); }} maxLength={TITLE_MAX} placeholder="What could the team do?" autoFocus required aria-required="true" aria-invalid={!!error && !title.trim()} /></label>
      <label className="labelled"><span>Why it matters <Opt /></span><textarea className="text-field" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} placeholder="Who it helps, or where you saw it" /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
    </ModalCard>
  );
}

function IdeaItem({ i, c, onMake }: { i: Idea; c: Ctx; onMake: () => void }) {
  const lead = c.actor.role === 'lead';
  const mine = i.backers.includes(ME);
  const pending = i.number < 0;
  const [closing, setClosing] = useState(false);
  const [why, setWhy] = useState('');
  const [error, setError] = useState('');
  const canClose = lead || i.by === ME;
  const who = i.backers.map((l) => (l === ME ? 'you' : firstName(l)));
  const ago = Math.max(0, Math.round((Date.now() - Date.parse(i.when)) / 60000));
  return (
    <li id={`idea-${i.number}`} className="idea">
      <Avatar login={i.by} main={c.main} size={26} />
      <div className="row-main">
        <b>{pending ? 'New' : `#${i.number}`} {i.title}</b>
        <span>{i.by === ME ? 'Your idea' : `${nameOf(i.by)}’s idea`} · {Number.isFinite(ago) ? agoWord(ago) : ''}</span>
        {i.body && <p className="idea-body">{i.body.length > 220 ? `${i.body.slice(0, 220).trimEnd()}…` : i.body}</p>}
        {closing && (
          <form className="decline-box" onSubmit={(e) => { e.preventDefault(); const err = c.act({ name: 'dropIdea', n: i.number, ...(why.trim() ? { reason: why.trim() } : {}) }, undefined, { quiet: true }); if (err) setError(err); }}>
            <label className="labelled grow"><span>{lead && i.by !== ME ? `Why not? (${firstName(i.by)} sees this)` : 'Why? (optional)'}</span>
              <input className="text-field" value={why} maxLength={REASON_MAX} onChange={(e) => { setWhy(e.target.value); setError(''); }} placeholder="For example: out of scope for this year" autoFocus aria-invalid={!!error} /></label>
            <button type="submit" className="btn small">Close idea</button>
            <button type="button" className="btn-quiet small" onClick={() => { setClosing(false); setError(''); }}>Back</button>
            {error && <span className="field-error" role="alert">{error}</span>}
          </form>
        )}
      </div>
      {!closing && (
        <div className="idea-actions">
          <button type="button" className={`like${mine ? ' on' : ''}`} aria-pressed={mine} disabled={pending} title={who.length ? `👍 from ${andList(who)}` : 'Back this idea'}
            aria-label={`${mine ? 'Take back your 👍' : 'Back this idea'}${i.backers.length ? `, ${i.backers.length} so far` : ''}`}
            onClick={() => c.act({ name: 'backIdea', n: i.number, on: !mine })}>
            <span aria-hidden="true">👍</span>{i.backers.length > 0 && <span>{i.backers.length}</span>}
          </button>
          {lead && !pending && <button type="button" className="btn small" onClick={onMake}>Make it a task</button>}
          {canClose && !pending && <button type="button" className="btn-quiet small" onClick={() => setClosing(true)}>Not doing</button>}
        </div>
      )}
    </li>
  );
}

// ---------------- Pull requests ----------------
export function PRs({ main, data, sub }: Ctx) {
  const history = sub === 'history';
  // Every PR lands in exactly one group (prGroup), so none can fall between them.
  const GROUPS: [PrGroup, string, string][] = [
    ['review', 'Needs your review', 'Nothing to review.'],
    ['ready', 'Ready to merge', 'Nothing is approved with green checks yet.'],
    ['approvedNotGreen', 'Approved, checks not green', 'No approved pull request is waiting on its checks.'],
    ['waiting', 'Waiting for review', 'No pull requests are waiting.'],
    ['drafts', 'Drafts', 'No drafts.'],
  ];
  const groups: [string, PR[], string][] = GROUPS
    .map(([g, title, empty]) => [title, data.prs.filter((p) => prGroup(p, ME) === g), empty] as [string, PR[], string])
    .filter(([title, list]) => list.length || title !== 'Approved, checks not green');
  return (
    <>
      <PageHead icon="prs" title="Pull requests" desc="Reviews, checks, and what is ready to merge.">
        <a className="btn-quiet small" href={`${repoUrl()}/pulls`}><Icon name="github" size={16} />On GitHub</a>
      </PageHead>
      <nav className="tabs" aria-label="Which pull requests">
        <a href="#prs" aria-current={history ? undefined : 'page'}>Open <span className="pill">{data.prs.length}</span></a>
        <a href="#prs/history" aria-current={history ? 'page' : undefined}>History <span className="pill">{data.donePrs.length}</span></a>
      </nav>
      {history ? <PrHistory main={main} list={data.donePrs} /> : groups.map(([title, list, empty], i) => (
        <FoldPanel key={title} k={`prs:${title}`} id={`pr-${i}`} title={title} count={list.length} tone={i === 0 && list.length ? 'accent' : undefined}>
          {list.length ? (
            <ul className="rows">
              {list.map((pr) => (
                <li key={pr.number}>
                  <Avatar login={pr.by} main={main} size={26} />
                  <div className="row-main">
                    <b>#{pr.number} {pr.title}</b>
                    <span>{nameOf(pr.by)} · {pr.draft ? 'draft, still being built' : pr.review === 'approved' ? 'approved' : pr.reviewer ? `review asked from ${awaitsMe(pr, ME) ? 'you' : firstName(pr.reviewer)}` : 'no reviewer yet'}</span>
                  </div>
                  <span className={`state ${checkWord[pr.checks][1]}`}>{checkWord[pr.checks][0]}</span>
                  <a className="row-go" href={`${repoUrl()}/pull/${pr.number}`} aria-label={`Open PR #${pr.number} on GitHub`}>›</a>
                </li>
              ))}
            </ul>
          ) : <p className="empty">{empty}</p>}
        </FoldPanel>
      ))}
    </>
  );
}

/** Finished pull requests, newest first: who made it, and when it was merged (or closed without merging). */
function PrHistory({ main, list }: { main: string; list: DonePR[] }) {
  return (
    <FoldPanel k="prs:history" id="pr-history" title="Merged and closed">
      {list.length ? (
        <ul className="rows">
          {list.map((pr) => (
            <li key={pr.number}>
              <Avatar login={pr.by} main={main} size={26} />
              <div className="row-main">
                <b>#{pr.number} {pr.title}</b>
                <span>{nameOf(pr.by)} · {pr.merged ? `merged ${agoWord(Math.max(0, Math.round((Date.now() - Date.parse(pr.when)) / 60000)))}${pr.mergedBy && pr.mergedBy !== pr.by ? ` by ${pr.mergedBy === ME ? 'you' : firstName(pr.mergedBy)}` : ''}` : `closed without merging, ${agoWord(Math.max(0, Math.round((Date.now() - Date.parse(pr.when)) / 60000)))}`}</span>
              </div>
              <span className={`state${pr.merged ? ' ok' : ''}`}>{pr.merged ? 'Merged' : 'Closed'}</span>
              <a className="row-go" href={`${repoUrl()}/pull/${pr.number}`} aria-label={`Open PR #${pr.number} on GitHub`}>›</a>
            </li>
          ))}
        </ul>
      ) : <p className="empty">Nothing merged yet. Finished pull requests show here.</p>}
    </FoldPanel>
  );
}

// ---------------- Plan: timeline with a Today line, then a column per phase ----------------
const stateIcon = (t: Task) => (t.state === 'done' ? '✓' : t.due && daysUntil(t.due) < 0 ? '!' : t.state === 'todo' ? '' : '•');

/** The roadmap: the phases in order as equal steps, never a calendar, so 2 phases or 10 read the same.
 * Phases come one after another; the work that runs side by side is the tasks inside a phase. */
function PhaseSteps({ tasks, phases: raw }: { tasks: Task[]; phases: Phase[] }) {
  const phases = planPhases(raw);
  if (!phases.length) return null;
  const today = store.snap.today;
  const stat = phases.map((p) => phaseStatus(p, tasks, today, p.start));
  // You are here: the first phase that isn't finished (all done, or its deadline passed with nothing in it).
  let here = phases.findIndex((p, i) => stat[i] !== 'Done' && !(stat[i] === 'No tasks' && p.due && daysUntil(p.due) < 0));
  if (here < 0) here = phases.length - 1;
  return (
    <ol className="steps" aria-label="Phases in order">
      {phases.map((p, i) => {
        const list = tasks.filter((t) => t.phase === p.number);
        const done = list.filter((t) => t.state === 'done').length;
        const st = stat[i];
        const past = i < here;
        return (
          <li key={p.number} className={`step ${STATUS_TONE[st]}${i === here ? ' here' : ''}${past ? ' past' : ''}`} aria-current={i === here ? 'step' : undefined}>
            <span className="step-dot" aria-hidden="true">{st === 'Done' ? <Icon name="check" size={14} /> : i + 1}</span>
            <span className="step-words">
              {i === here && <span className="step-here">You are here</span>}
              <b>{p.title}</b>
              <span><span className={`status ${STATUS_TONE[st]}`}>{st}</span> · {p.due ? dueWord(p.due).replace('Due', 'Deadline') : 'No deadline'}</span>
              <span className={`bar ${STATUS_TONE[st]}`} role="img" aria-label={`${done} of ${list.length} done`}><span style={{ width: `${(done / Math.max(1, list.length)) * 100}%` }} /></span>
              <span className="step-count">{list.length ? `${done} of ${list.length} done` : 'No tasks yet'}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The sentence to give Claude, so planning works without knowing any command. */
export const PLAN_ASK = 'Plan the project in crew: here is our plan. ';

/** A lead adds a phase, or changes one: a name, a deadline and a one-line goal. Saved as a GitHub milestone. */
function PhaseForm({ c, phase, onDone, again, lost }: { c: Ctx; phase?: Phase; onDone: () => void; again?: Extract<ActionInput, { name: 'createPhase' | 'editPhase' }>; lost?: string }) {
  const [was] = useState((again?.name === 'editPhase' && again.base) || (phase && { title: phase.title, due: phase.due, goal: phase.goal })); // a card that opens again keeps the version it started from
  const [title, setTitle] = useState(again?.title ?? phase?.title ?? '');
  const [due, setDueV] = useState<string | null>(again?.due || phase?.due || null);
  const [goal, setGoal] = useState(again?.goal ?? phase?.goal ?? '');
  const [error, setError] = useState('');
  const [missing, setMissing] = useState<'' | 'title' | 'due'>('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // A missing field is marked where it is, in red, not only in a line at the bottom.
    if (!title.trim()) { setMissing('title'); setError(''); return; }
    if (!due) { setMissing('due'); setError(''); return; }
    const err = phase
      ? c.act({ name: 'editPhase', n: phase.number, title, due, goal, base: was }, undefined, { quiet: true })
      : c.act({ name: 'createPhase', title, due, goal }, undefined, { quiet: true });
    if (err) setError(err);
    else onDone();
  };
  return (
    <ModalCard id="phase-card-title" title={phase ? `Change “${phase.title}”` : 'New phase'} lost={lost} onClose={onDone} onSubmit={submit}
      actions={<>
        {phase && <button className="link-btn danger" type="button" onClick={() => { onDone(); c.act({ name: 'removePhase', n: phase.number }); }}>Remove phase</button>}
        <span className="spacer" />
        <button className="btn-quiet small" type="button" onClick={onDone}>Cancel</button>
        <button className="btn small" type="submit">{phase ? 'Save' : 'Add phase'}</button>
      </>}>
      <label className="labelled"><span>Name <Req /></span><input className="text-field" value={title} onChange={(e) => { setTitle(e.target.value); setError(''); if (missing === 'title') setMissing(''); }} maxLength={TITLE_MAX} placeholder="For example: First working version" autoFocus required aria-required="true" aria-invalid={missing === 'title' || undefined} aria-describedby={missing === 'title' ? 'phase-title-missing' : undefined} />
        {missing === 'title' && <span className="field-error" id="phase-title-missing" role="alert">Give the phase a name.</span>}</label>
      <div className="labelled"><span>Deadline <Req /></span><DatePicker required invalid={missing === 'due'} label="Deadline" value={due} today={store.snap.today} display={(v) => (v ? dueWord(v).replace('Due', 'Deadline') : 'Pick a date')} onChange={(v) => { setDueV(v); setError(''); if (missing === 'due') setMissing(''); }} />
        {missing === 'due' && <span className="field-error" role="alert">Every phase needs a deadline: it's when the phase's goal should be done.</span>}</div>
      <label className="labelled"><span>Goal <Opt /></span><textarea className="text-field" rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={GOAL_MAX} placeholder="What is true when this phase is done?" /></label>
      <p className="task-card-note">Phases run one after another. Each one starts when the one before it ends.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </ModalCard>
  );
}

/** A new project: two ways to start, here or by telling Claude. */
function PlanStart({ c, onAdd }: { c: Ctx; onAdd: () => void }) {
  const lead = c.actor.role === 'lead';
  return (
    <section className="panel plan-start" aria-labelledby="start-title">
      <PanelHead id="start-title" title="Plan your project" />
      <p className="panel-lead">Split the work into phases, each with a deadline, then add the tasks for each one. Two ways to start:</p>
      <div className="start-ways">
        <div className="start-way">
          <h3>Add it here</h3>
          <p>{lead ? 'Add your first phase, then tasks from the Tasks page.' : 'A lead adds the phases. You can add tasks from the Tasks page.'}</p>
          {lead ? <button type="button" className="btn small" onClick={onAdd}>Add a phase</button> : <a className="btn-quiet small" href="#tasks">Go to Tasks</a>}
        </div>
        {lead ? (
          <div className="start-way">
            <h3>Tell Claude your plan</h3>
            <p>In a Claude chat in this repo, start with this sentence, then paste or describe your plan. Claude shows you the phases and tasks before it adds anything.</p>
            <CopyCmd text={PLAN_ASK} />
          </div>
        ) : (
          <div className="start-way">
            <h3>Have ideas for the plan?</h3>
            <p>Send them to the team as a note. A lead turns them into phases.</p>
            <a className="btn-quiet small" href="#notes">Write a note</a>
          </div>
        )}
      </div>
    </section>
  );
}

/** The written project plan (docs/plan.md). Leads edit it here; saving commits it to main (a PR if main is locked). */
function PlanDoc({ c }: { c: Ctx }) {
  const lead = c.actor.role === 'lead';
  // An unsaved draft is kept in this browser, so closing the tab or a crash never loses a long edit.
  const draftKey = planDraftKey();
  const [draft, setDraftState] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [base, setBase] = useState('');
  const setDraft = (v: string | null) => { setDraftState(v); setDiscard(false); if (v === null || v === c.data.planDoc) localStorage.removeItem(draftKey); else localStorage.setItem(draftKey, v); };
  const startEdit = () => { const kept = localStorage.getItem(draftKey); setRestored(!!kept && kept !== c.data.planDoc); setDraftState(kept ?? c.data.planDoc); setBase(c.data.planDoc); };
  const dirty = draft !== null && draft !== c.data.planDoc;
  const cancel = () => {
    if (error) { setDraftState(null); setError(''); setRestored(false); return; } // after a clash the draft stays stored, ready for the next Edit
    if (dirty && !discard) { setDiscard(true); return; }
    setDraft(null); setError(''); setRestored(false);
  };
  const save = () => { const e = c.act({ name: 'setPlan', text: draft || '', base }); if (e) setError(e); else { setDraft(null); setError(''); setRestored(false); } };
  return (
    <section className="panel plan-doc" aria-labelledby="doc-title">
      <PanelHead id="doc-title" title="Project plan">
        <span className="plan-doc-links">
          {c.data.planDoc && <button type="button" className="link-btn" onClick={() => setHistory(true)}>History</button>}
          {lead ? <button type="button" className="link-btn" onClick={startEdit}>{c.data.planDoc ? 'Edit' : 'Write the plan'}</button> : <span className="panel-aside">Only a lead can change it</span>}
        </span>
      </PanelHead>
      {draft !== null && (
        <ModalCard id="plan-card-title" title="Project plan" wide required={false} onClose={cancel} onSubmit={(e) => { e.preventDefault(); save(); }}
          actions={<>
            <button type="button" className={`btn-quiet small${discard ? ' danger' : ''}`} onClick={cancel}>{discard ? 'Throw away changes?' : 'Cancel'}</button>
            <button type="submit" className="btn small" title="Save (⌘ Enter)">Save plan</button>
          </>}>
          <label className="sr-only" htmlFor="plan-text">Project plan</label>
          {restored && <p className="task-card-note">Picked up your unsaved draft from last time.</p>}
          <textarea id="plan-text" className="text-field plan-text" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }} rows={18} autoFocus placeholder={PLAN_OUTLINE} />
          <p className="task-card-note">Markdown works: # for headings, - for lists. Saving updates docs/plan.md for the whole team.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
        </ModalCard>
      )}
      {c.data.planDoc?.trim() ? <Markdown text={c.data.planDoc} /> : (
        <div className="plan-empty">
          <p className="panel-note">{lead ? 'No written plan yet. Write it here, or tell Claude and it will draft one with you.' : 'No written plan yet. A lead writes it; you can suggest what goes in with a note.'}</p>
          <div className="plan-hint">
            <p>A good plan says:</p>
            <ul>{PLAN_PARTS.map(([h, d]) => <li key={h}><b>{h}</b>: {d}</li>)}</ul>
          </div>
        </div>
      )}
      {history && <PlanHistory live={c.live} main={c.main} lead={lead} current={c.data.planDoc} onRestore={(text) => c.act({ name: 'setPlan', text, base: c.data.planDoc })} onClose={() => setHistory(false)} />}
    </section>
  );
}

/** What a good written plan covers: shown in italics while there is none, and as the editor's outline. */
const PLAN_PARTS: [string, string][] = [
  ['The goal', 'what you are building, for whom, and why it matters'],
  ['What’s in and what’s out', 'so nobody builds the wrong thing'],
  ['Phases and deadlines', 'the big steps, each with a date'],
  ['Who does what', 'each person’s part or area'],
  ['Risks and open questions', 'what could go wrong, what is still undecided'],
  ['Done means', 'how you’ll know it worked'],
];
const PLAN_OUTLINE = ['# Our plan', '', '## Goal', 'What we are building, for whom, and why.', '', '## In and out', '- In: …', '- Out (not now): …', '', '## Phases', '1. … (by …)', '2. … (by …)', '', '## Who does what', '- Name: their part', '', '## Risks and open questions', '- …', '', '## Done means', '- …'].join('\n');

/** One task as a small card on the Plan page. */
function MiniCard({ c, t }: { c: Ctx; t: Task }) {
  // Leads drag open tasks between phases. The phase menu on each task does the same with a keyboard or on a phone.
  const drag = c.actor.role === 'lead' && t.state !== 'done' && !isNew(t);
  return (
    <button type="button" draggable={drag || undefined} onDragStart={drag ? (e) => { e.dataTransfer.setData('text/x-crew-task', String(t.number)); e.dataTransfer.effectAllowed = 'move'; } : undefined} className={`mini-card ${t.state}${t.due && open(t) && daysUntil(t.due) < 0 ? ' late' : ''}`} style={{ ['--c' as string]: colourOf(t.assignee, c.main) }} disabled={isNew(t)} onClick={() => c.openTask(t.number)}>
      <span className="mini-state" aria-hidden="true">{stateIcon(t)}</span>
      <span className="mini-words"><b className="with-tag"><i>{taskNo(t)} {t.title}</i><LevelTag level={t.level} /></b><span>{withWords(t, c.data)} · {t.state === 'done' ? 'Done' : dueWord(t.due)}</span></span>
      <span className="sr-only">. Open details.</span>
    </button>
  );
}

/** Open tasks that aren't in a phase (made before any phase, by Claude, or left when a phase was removed).
 * Done ones aren't here: they're in Tasks › Done. */
function Unphased({ c, list }: { c: Ctx; list: Task[] }) {
  const openOnes = list.filter((t) => t.state !== 'done').sort(byDue);
  if (!openOnes.length) return null;
  return (
    <FoldPanel k="plan:unphased" className="unphased" id="unphased-title" title="Not in a phase yet" count={openOnes.length}>
      <p className="unphased-line">{c.actor.role === 'lead' ? 'Drag a task into a phase, or open it and pick one.' : 'A lead puts these into phases.'}</p>
      <ul className="mini-cards unphased-list">{openOnes.map((t) => <li key={t.number}><MiniCard c={c} t={t} /></li>)}</ul>
    </FoldPanel>
  );
}

export function Plan(c: Ctx) {
  const lead = c.actor.role === 'lead';
  const phases = planPhases(c.data.phases);
  const lost = phaseless(c.tasks, c.data.phases);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [dropOn, setDropOn] = useState<number | null>(null);
  if (!c.data.phases.length) {
    return (
      <>
        <PageHead icon="plan" title="Plan" desc="Where the project is, what each phase needs, and the plan behind it." />
        <PlanStart c={c} onAdd={() => setAdding(true)} />
        {adding && <PhaseForm c={c} onDone={() => setAdding(false)} />}
        {(c.data.planDoc || c.actor.role === 'lead') && <PlanDoc c={c} />}
      </>
    );
  }
  return (
    <>
      <PageHead icon="plan" title="Plan" desc="Where the project is, what each phase needs, and the plan behind it.">
        {lead && !adding && <button type="button" className="btn small" onClick={() => setAdding(true)}>Add a phase</button>}
        <a className="btn-quiet small" href={`${repoUrl()}/milestones`}><Icon name="github" size={16} />Milestones</a>
      </PageHead>
      {adding && <PhaseForm c={c} onDone={() => setAdding(false)} />}
      <FoldPanel k="plan:roadmap" id="road-title" title="Roadmap"
        head={<ul className="status-key" aria-label="What the colours mean"><li className="done">Done</li><li className="track">On track</li><li className="risk">At risk</li><li className="late">Late</li></ul>}>
        <PhaseSteps tasks={c.tasks} phases={c.data.phases} />
      </FoldPanel>
      <div className="phase-cols">
        {phases.map((p, i) => {
          const list = c.tasks.filter((t) => t.phase === p.number).sort((a, b) => Number(a.state === 'done') - Number(b.state === 'done') || byDue(a, b));
          const done = list.filter((t) => t.state === 'done').length;
          const st: PhaseStatus = phaseStatus(p, c.tasks, store.snap.today, p.start);
          return (
            <section key={p.number} className={`panel phase-col ${STATUS_TONE[st]}${dropOn === p.number ? ' drop' : ''}`} aria-labelledby={`ph-${p.number}`}
              onDragOver={lead ? (e) => { if (e.dataTransfer.types.includes('text/x-crew-task')) { e.preventDefault(); setDropOn(p.number); } } : undefined}
              onDragLeave={lead ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropOn(null); } : undefined}
              onDrop={lead ? (e) => { e.preventDefault(); setDropOn(null); const n = Number(e.dataTransfer.getData('text/x-crew-task')); const t = c.tasks.find((x) => x.number === n); if (t && t.phase !== p.number) c.act({ name: 'setPhase', n, phase: p.number }, n); } : undefined}>
              <div className="phase-col-head">
                <span className="phase-num">{i + 1}</span>
                <div>
                  <h2 id={`ph-${p.number}`}>{p.title}</h2>
                  <p><span className={`status ${STATUS_TONE[st]}`}>{st}</span> · {dueWord(p.due).replace('Due', 'Deadline')}</p>
                </div>
                {lead && <button type="button" className="link-btn phase-edit-btn" onClick={() => setEditing(p.number)} aria-label={`Change ${p.title}`}>Edit</button>}
              </div>
              {editing === p.number && <PhaseForm c={c} phase={p} onDone={() => setEditing(null)} />}
              {p.goal && <p className="phase-goal">{p.goal}</p>}
              <div className={`bar ${STATUS_TONE[st]}`} role="img" aria-label={`${done} of ${list.length} done`}><span style={{ width: `${(done / Math.max(1, list.length)) * 100}%` }} /></div>
              <p className="bar-words">{list.length ? `${done} of ${list.length} done` : 'No tasks in this phase yet.'}</p>
              <ul className="mini-cards">{list.map((t) => <li key={t.number}><MiniCard c={c} t={t} /></li>)}</ul>
            </section>
          );
        })}
      </div>
      {lost.length > 0 && <Unphased c={c} list={lost} />}
      <PlanDoc c={c} />
    </>
  );
}

// ---------------- Notes ----------------
const NOTE_TABS = [
  { id: 'you', href: '#notes', icon: 'mine', name: 'For you', line: 'Left for you or your tasks.' },
  { id: 'team', href: '#notes/team', icon: 'members', name: 'Team', line: 'Everything said to the whole team, read or not.' },
  { id: 'threads', href: '#notes/threads', icon: 'notes', name: 'Threads', line: 'Conversations, newest first.' },
  { id: 'handoffs', href: '#notes/handoffs', icon: 'handoff', name: 'Handoffs', line: 'Left by Claude as a chat ends.' },
  { id: 'all', href: '#notes/all', icon: 'notes', name: 'Everything', line: 'Every note from the team.' },
  { id: 'sent', href: '#notes/sent', icon: 'sent', name: 'Sent', line: 'Yours, and who read them.' },
] as const;

/** What a thread is about, as a heading: the task or branch it's about, else what the first note said. */
const threadSubject = (n: Note, tasks: Task[]) => {
  const t = n.about?.startsWith('#') ? tasks.find((x) => `#${x.number}` === n.about) : null;
  return t ? `#${t.number} ${t.title}` : n.about?.startsWith('branch:') ? `Branch ${n.about.slice(7)}` : n.deleted ? 'Deleted note' : plain(n.title);
};
/** Who is in a thread: "Jon, Amira and you". */
const threadPeople = (people: string[]) => andList([...people.filter((l) => l !== ME).map(firstName), ...(people.includes(ME) ? ['you'] : [])]);
const whoWrote = (n: Note) => (n.claude ? `${firstName(n.who)}’s Claude` : nameOf(n.who));
/** "Read by Priya" / "Not read yet": for the person it went to, or anyone when it went to everyone. */
function readWords(n: Note) {
  const named = recipients(n.to);
  const by = named.length ? (n.readBy || []).filter((l) => named.includes(l)) : n.readBy || [];
  return by.length ? `Read by ${by.map((l) => (l === ME ? 'you' : firstName(l))).join(', ')}` : 'Not read yet';
}

/** Is this message waiting for me: sent to me by someone else, and not marked read. */
const unreadForMe = (x: Note) => !x.deleted && x.who !== ME && (sentTo(x, ME) || (x.to === 'all' && x.kind !== 'handoff')) && !(x.readBy || []).includes(ME);
/** "to you", "to Amira and Priya", "to everyone". */
const toWords = (to: string) => { const named = recipients(to); return named.length ? `to ${andList(named.map((l) => (l === ME ? 'you' : firstName(l))))}` : 'to everyone'; };
/** When a thread last moved: its newest message. */
const goneWord = (x: Note) => `Message deleted${x.deletedBy && x.deletedBy !== x.who ? ` by ${x.deletedBy === ME ? 'you' : firstName(x.deletedBy)}` : ''}`;
const lastAgo = (n: Note, replies: Note[]) => Math.min(n.ago, ...replies.map((r) => r.ago));

/** One note, its newest reply, and what you can do with it. The whole conversation opens in the thread panel. */
function NoteCard({ n, c, replies, sent, onOpen }: { n: Note; c: Ctx; replies: Note[]; sent?: boolean; onOpen: (reply?: boolean) => void }) {
  const canDelete = (x: Note) => !x.deleted && (x.who === ME || c.actor.role === 'lead');
  const read = Boolean(n.readBy?.includes(ME));
  const last = replies.at(-1);
  // Mark as read covers the whole thread, so a long conversation never needs reading message by message.
  const unread = [n, ...replies].filter(unreadForMe);
  return (
    <li className={`note-card ${n.kind}${n.deleted ? ' gone' : ''}`} style={{ ['--c' as string]: colourOf(n.who, c.main) }}>
      {n.deleted ? <p className="note-gone">Deleted note{n.deletedBy && n.deletedBy !== n.who ? ` (deleted by ${nameOf(n.deletedBy)})` : ''}</p> : <>
        <div className="note-top">
          <Avatar login={n.who} main={c.main} size={30} />
          <div className="note-who">
            <b>{whoWrote(n)} <small>@{n.who}</small></b>
            <span>{n.kind === 'handoff' ? 'Handoff' : n.kind === 'decision' ? 'Decision' : 'Note'} {toWords(n.to)}{n.about ? ` · about ${n.about.replace(/^branch:/, '')}` : ''} · {n.ago ? agoWord(n.ago) : 'just now'}</span>
          </div>
          {n.kind === 'handoff' && <span className="kind-icon"><Icon name="handoff" size={16} /></span>}
        </div>
        <h3><Rich text={n.title} /></h3>
        {n.text && <p><Rich text={n.text} /></p>}
        {n.handoff && (
          <dl className="handoff-body">
            <dt>Done</dt><dd>{n.handoff.done}</dd>
            <dt>Next</dt><dd>{n.handoff.next}</dd>
            <dt>Watch out</dt><dd>{n.handoff.watch}</dd>
          </dl>
        )}
      </>}
      {last && (
        <button type="button" className="last-reply" onClick={() => onOpen()}>
          <Avatar login={last.who} main={c.main} size={22} />
          <span className="last-words"><b>{whoWrote(last)}</b> {last.deleted ? <i>{goneWord(last)}</i> : plain([last.title, last.text].filter(Boolean).join(' '))}</span>
          <span className="last-count">{replies.length === 1 ? 'Open thread' : `All ${replies.length} replies`}</span>
        </button>
      )}
      {!n.deleted && (
        <div className="note-actions">
          {sent && <span className={`read-state${readWords(n) === 'Not read yet' ? '' : ' seen'}`}>{readWords(n)}</span>}
          <button type="button" className="link-btn" onClick={() => onOpen(true)}>Reply</button>
          <Like n={n} c={c} />
          {unread.length ? <button type="button" className="link-btn" aria-pressed={false} onClick={() => unread.forEach((m) => c.act({ name: 'markRead', id: m.id, read: true }))}>{unread.length > 1 ? `Mark ${unread.length} as read` : 'Mark as read'}</button>
            : n.who !== ME && <button type="button" className="link-btn" aria-pressed={read} onClick={() => c.act({ name: 'markRead', id: n.id, read: !read })}>{read ? <><Icon name="check" size={13} />Read</> : 'Mark as read'}</button>}
          {canDelete(n) && <button type="button" className="link-btn quiet" onClick={() => c.act({ name: 'deleteNote', id: n.id })}>Delete</button>}
        </div>
      )}
    </li>
  );
}

/** 👍 with a count: one tap to say "seen, agreed" without a reply. */
function Like({ n, c }: { n: Note; c: Ctx }) {
  const by = n.likedBy || [];
  const mine = by.includes(ME);
  const who = by.map((l) => (l === ME ? 'you' : firstName(l)));
  return (
    <button type="button" className={`like${mine ? ' on' : ''}`} aria-pressed={mine} title={who.length ? `👍 from ${andList(who)}` : 'Give it a 👍'}
      aria-label={`${mine ? 'Take back your 👍' : 'Give it a 👍'}${by.length ? `, ${by.length} so far` : ''}`}
      onClick={() => c.act({ name: 'react', id: n.id, on: !mine })}>
      <span aria-hidden="true">👍</span>{by.length > 0 && <span>{by.length}</span>}
    </button>
  );
}

/** One conversation, top to bottom like a chat, with the reply box at the bottom. Side panel; full screen on a phone. */
function ThreadPanel({ n, replies, c, reply, onClose }: { n: Note; replies: Note[]; c: Ctx; reply: boolean; onClose: () => void }) {
  const ref = useModal<HTMLDivElement>(true);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const toEnd = () => { const l = list.current; if (l) l.scrollTop = l.scrollHeight; };
  const canDelete = (x: Note) => !x.deleted && (x.who === ME || c.actor.role === 'lead');
  // On a phone the sheet fits the part of the screen you can see, so Safari's bars and the keyboard never cover the reply box.
  useEffect(() => {
    const vv = window.visualViewport, el = ref.current;
    if (!vv || !el) return;
    const fit = () => {
      // Keep the newest message in view when the keyboard opens or closes, if you were reading the end.
      const l = list.current, atEnd = !l || l.scrollHeight - l.scrollTop - l.clientHeight < 80;
      el.style.setProperty('--vv-h', `${vv.height}px`); el.style.setProperty('--vv-top', `${vv.offsetTop}px`);
      if (atEnd) requestAnimationFrame(toEnd);
    };
    fit();
    vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit);
    // iPhone drags the page behind any touch that isn't scrolling something: only the message list and the reply box may move.
    const onTouch = (e: TouchEvent) => {
      const t = e.target as HTMLElement;
      const l = list.current;
      if (t.closest('textarea')) return;
      if (l && l.contains(t) && l.scrollHeight > l.clientHeight) return;
      if (e.cancelable) e.preventDefault();
    };
    document.addEventListener('touchmove', onTouch, { passive: false });
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); document.removeEventListener('touchmove', onTouch); };
  }, [ref]);
  // Opening a thread reads it: everything unread is marked read at once, and stays highlighted as new until you close it.
  const [fresh] = useState(() => new Set([n, ...replies].filter(unreadForMe).map((m) => m.id)));
  useEffect(() => { fresh.forEach((id) => c.act({ name: 'markRead', id, read: true })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Open at the newest message, like a chat. Reply focuses the box with a mouse; on a phone you tap it, so the keyboard
  // doesn't cover the conversation the moment it opens.
  useEffect(() => { toEnd(); }, [replies.length]);
  useEffect(() => { if (reply && matchMedia('(hover: hover)').matches) box.current?.focus({ preventScroll: true }); }, [reply]);
  // The reply box grows with what you type, up to about five lines.
  useEffect(() => { const b = box.current; if (!b) return; b.style.height = 'auto'; b.style.height = `${Math.min(b.scrollHeight, 132)}px`; }, [text]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  const attach = useAttach(setError, c.live);
  const lost = useLost(text, setText, setError, attach);
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if ((!text.trim() && !attach.any) || attach.busy) return;
    const err = c.act({ name: 'postNote', text: attach.compose(text), to: 'all', replyTo: n.id }, undefined, { quiet: true, lost });
    if (err) setError(err);
    else { setText(''); setError(''); attach.clear(); }
  };
  const people = [...new Set([n.who, ...replies.map((r) => r.who)])];
  const msgs = [n, ...replies];
  // Outside the page: the modal makes everything behind it inert, and this sits above it.
  return createPortal(
    <>
      <div className="modal-scrim" onClick={onClose} />
      <div ref={ref} className="thread-panel glass" role="dialog" aria-modal="true" aria-labelledby="thread-title" style={{ ['--c' as string]: colourOf(n.who, c.main) }}>
        <div className="thread-head">
          <div>
            <h2 id="thread-title">{threadSubject(n, c.tasks)}</h2>
            <p>{n.about && !n.deleted ? `Started with “${plain(n.title)}” · ` : ''}{threadPeople(people)} · {replies.length} {replies.length === 1 ? 'reply' : 'replies'}</p>
          </div>
          <button type="button" className="close" onClick={onClose}>Close</button>
        </div>
        <ol ref={list} className="thread-msgs">
          {msgs.map((m, i) => (
            <li key={m.id} className={`msg${m.who === ME ? ' mine' : ''}${fresh.has(m.id) ? ' unread' : ''}`} style={{ ['--c' as string]: colourOf(m.who, c.main) }}>
              <Avatar login={m.who} main={c.main} size={28} />
              <div className="msg-body">
                <span className="msg-who"><b>{m.who === ME ? 'You' : whoWrote(m)}</b> · {m.ago ? agoWord(m.ago) : 'just now'}{i === 0 && m.to !== 'all' ? ` · ${toWords(m.to)}` : ''}{fresh.has(m.id) && <em className="msg-new">New</em>}
                  {!m.deleted && <Like n={m} c={c} />}
                  {canDelete(m) && <button type="button" className="msg-delete" onClick={() => c.act({ name: 'deleteNote', id: m.id })} aria-label={`Delete ${m.who === ME ? 'your' : `${whoWrote(m)}’s`} ${i === 0 ? 'note' : 'reply'}`}>Delete</button>}</span>
                {m.deleted ? <p className="note-gone">{goneWord(m)}</p> : <>
                  {i === 0 ? <><p className="msg-title"><Rich text={m.title} /></p>{m.text && <p><Rich text={m.text} /></p>}</> : <p><Rich text={[m.title, m.text].filter(Boolean).join('\n')} /></p>}
                  {m.handoff && (
                    <dl className="handoff-body">
                      <dt>Done</dt><dd>{m.handoff.done}</dd>
                      <dt>Next</dt><dd>{m.handoff.next}</dd>
                      <dt>Watch out</dt><dd>{m.handoff.watch}</dd>
                    </dl>
                  )}
                </>}
              </div>
            </li>
          ))}
        </ol>
        {n.deleted ? <p className="panel-note thread-closed">This note was deleted, so it can’t take replies.</p> : (
          <form className="thread-reply" onSubmit={send}>
            <textarea ref={box} className="text-field" rows={1} value={text} placeholder={`Reply to ${people.filter((l) => l !== ME).map((l) => firstName(l)).join(', ') || 'the thread'}`} aria-label="Reply" aria-invalid={!!error}
              onPaste={attach.onPaste} onDragOver={attach.onDragOver} onDrop={attach.onDrop} onChange={(e) => { setText(e.target.value); setError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); }} />
            <button className="btn small" type="submit" disabled={(!text.trim() && !attach.any) || attach.busy}>Send</button>
            {attach.button}
            {attach.previews}
            {error && <p className="form-error" role="alert">{error}</p>}
          </form>
        )}
      </div>
    </>,
    document.body,
  );
}

/** Write a note, from anywhere: Notes, "Leave a note about this", or asking someone to change their task. */
export function NoteWriter({ c, start, onClose, lost }: { c: Ctx; start: NonNullable<Ctx['compose']>; onClose: () => void; lost?: string }) {
  const [was] = useState(() => unpack(start.text || ''));
  const [text, setText] = useState(was.text);
  const [to, setTo] = useState(start.to || 'all');
  const [about, setAbout] = useState(start.about || '');
  const [error, setError] = useState('');
  const task = c.tasks.find((t) => `#${t.number}` === about);
  const attach = useAttach(setError, c.live, was.ids);
  const post = (e: FormEvent) => {
    e.preventDefault();
    if (attach.busy) return;
    if (!text.trim() && !attach.any) { setError('Write the note first.'); return; }
    const err = c.act({ name: 'postNote', text: attach.compose(text), to, ...(about ? { about } : {}), ...(start.replyTo ? { replyTo: start.replyTo } : {}) });
    if (err) setError(err);
    else onClose();
  };
  const toOptions: Option<string>[] = [{ value: 'all', label: 'Everyone', hint: 'The whole team' }, ...personOptions(c.data.team, false, c.main).filter((o) => o.value !== ME)];
  const aboutOptions: Option<string>[] = [
    { value: '', label: 'Nothing specific' },
    ...c.tasks.filter(open).map((t) => ({ value: `#${t.number}`, label: `#${t.number} ${t.title}`, hint: t.assignee ? nameOf(t.assignee) : 'Free' })),
    ...[...new Set(c.tasks.filter(open).map((t) => t.branch).filter((b): b is string => Boolean(b)))].map((b) => ({ value: `branch:${b}`, label: b, hint: 'Branch' })),
  ];
  const title = start.ask && task?.assignee ? `Ask ${firstName(task.assignee)} about #${task.number}` : start.replyTo ? 'Send your reply again' : 'Write a note';
  return (
    <ModalCard id="note-card-title" title={title} className="note-box" lost={lost} onClose={onClose} onSubmit={post}
      actions={<>
        <span className={`count${text.length > 4000 ? ' over' : ''}`}>{text.length ? `${text.length} / 4000` : ''}</span>
        {attach.button}
        <span className="spacer" />
        <button className="btn-quiet small" type="button" onClick={onClose}>Cancel</button>
        <button className="btn small" type="submit" disabled={(!text.trim() && !attach.any) || attach.busy}>{start.ask ? 'Send' : 'Post note'}</button>
      </>}>
      {!start.replyTo && <div className="note-controls task-card-row">
        <div className="labelled"><span>To <Req /></span><Select label="To" value={to} options={toOptions} onChange={setTo} multi /></div>
        <div className="labelled"><span>About <Opt /></span><Select label="About" value={about} options={aboutOptions} onChange={setAbout} /></div>
      </div>}
      <label className="labelled"><span>Note <Req /></span>
        <textarea className="text-field" value={text} onChange={(e) => { setText(e.target.value); setError(''); }} rows={5} autoFocus aria-label="Note" aria-invalid={!!error} onPaste={attach.onPaste} onDragOver={attach.onDragOver} onDrop={attach.onDrop}
          placeholder={start.ask ? 'What should change, and why? The first line is the title.' : 'The first line is the title.'} /></label>
      {attach.previews}
      <p className="task-card-note">The whole team can see every note. People in To also get a GitHub notification.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </ModalCard>
  );
}

/** Changes whose typed text is worth keeping when a save fails. The written plan keeps its own draft (PlanDoc). */
export const canResend = (a: ActionInput) => ['postNote', 'createTask', 'makeTask', 'editTask', 'addIdea', 'createPhase', 'editPhase'].includes(a.name);

/** The card a failed save came from, open again with everything typed in it and the reason. */
export function Resend({ c, ideas, u, onDone }: { c: Ctx; ideas: Idea[]; u: Unsent; onDone: () => void }) {
  const { a, why } = u;
  const idea = a.name === 'makeTask' ? ideas.find((i) => i.number === a.n) : undefined;
  const task = a.name === 'editTask' ? c.tasks.find((t) => t.number === a.n) : undefined;
  const phase = a.name === 'editPhase' ? c.data.phases.find((p) => p.number === a.n) : undefined;
  const gone = (a.name === 'makeTask' && !idea) || (a.name === 'editTask' && !task) || (a.name === 'editPhase' && !phase);
  useEffect(() => { if (gone) onDone(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  if (gone) return null;
  if (a.name === 'postNote') return <NoteWriter c={c} start={{ to: a.to, about: a.about || '', text: a.text, replyTo: a.replyTo, key: u.key }} lost={why} onClose={onDone} />;
  if (a.name === 'createTask' || a.name === 'makeTask') return <NewTask c={c} from={idea} again={a} lost={why} onDone={onDone} />;
  if (a.name === 'editTask') return <EditTask c={c} t={task!} again={a} before={u.was} lost={why} onDone={onDone} />;
  if (a.name === 'addIdea') return <IdeaForm c={c} again={a} lost={why} onDone={onDone} />;
  if (a.name === 'createPhase' || a.name === 'editPhase') return <PhaseForm c={c} phase={phase} again={a} lost={why} onDone={onDone} />;
  return null;
}

export function Notes(c: Ctx) {
  const { tasks, notes } = c;
  // Old links to #notes/decisions open Team with Decisions only on.
  const tab = c.sub === 'decisions' ? 'team' : (NOTE_TABS.find((t) => t.id === c.sub)?.id) || 'you';
  const [decisionsOnly, setDecisionsOnly] = useState(c.sub === 'decisions');
  const [q, setQ] = useState(() => new URLSearchParams(location.hash.split('?')[1] || '').get('q') || '');
  const search = (v: string) => {
    setQ(v);
    // Kept in the address, so a reload or a shared link keeps the search.
    const [path] = location.hash.split('?');
    history.replaceState(null, '', `${path || '#notes'}${v ? `?q=${encodeURIComponent(v)}` : ''}`);
  };
  // Threads: replies hang under their note. A deleted note with no replies leaves no trace in the lists.
  // Oldest first, like a chat. Two replies in the same minute share an age, so the list's own order (newest first) breaks the tie.
  const repliesOf = (id: string) => notes.map((r, i) => ({ r, i })).filter(({ r }) => r.replyTo === id).sort((a, b) => b.r.ago - a.r.ago || b.i - a.i).map(({ r }) => r);
  const top = notes.filter((n) => !n.replyTo && !isFolded(n, tasks, store.snap.today) && (!n.deleted || repliesOf(n.id).length));
  // A reply for you brings its whole thread into For you.
  const forMe = new Set(notesForMe(notes, tasks).map((n) => n.replyTo || n.id));
  // Threads: every note with replies, the one that moved last first.
  const threads = top.filter((n) => repliesOf(n.id).length).sort((a, b) => lastAgo(a, repliesOf(a.id)) - lastAgo(b, repliesOf(b.id)));
  const [thread, setThread] = useState<{ id: string; reply: boolean } | null>(null);
  const openNote = thread ? notes.find((n) => n.id === thread.id) : null;
  const lists = {
    you: top.filter((n) => forMe.has(n.id)), threads, handoffs: top.filter((n) => n.kind === 'handoff'), all: top, sent: top.filter((n) => n.who === ME && !n.deleted),
    team: decisionsOnly ? top.filter((n) => n.kind === 'decision') : top.filter((n) => n.to === 'all' && n.kind !== 'handoff'),
  };
  // Search looks through a note, its replies and who wrote them.
  const words = q.trim().toLowerCase();
  const hit = (n: Note) => [n, ...repliesOf(n.id)].some((m) => `${m.title}\n${m.text}\n${nameOf(m.who)}\n${m.who}`.toLowerCase().includes(words));
  const list = words ? lists[tab].filter(hit) : lists[tab];
  const meta = NOTE_TABS.find((t) => t.id === tab)!;
  const empty = words ? `No notes here match “${q.trim()}”.` : { you: 'No notes for you right now. Notes you mark as read stay in Team or Everything.', team: decisionsOnly ? 'No decisions written down yet.' : 'Nothing has been said to the whole team yet.', threads: 'No conversations yet. Reply to a note to start one.', handoffs: 'No handoffs yet.', all: 'No notes yet.', sent: 'You haven’t written a note yet.' }[tab];
  return (
    <>
      <PageHead icon="notes" title="Notes" desc="Notes to each other, decisions, and the handoffs Claude leaves when a chat ends.">
        <button type="button" className="btn small" onClick={() => c.writeNote('all', '')}>Write a note</button>
      </PageHead>
      <nav className="tabs note-tabs" aria-label="Which notes">
        {NOTE_TABS.map((t) => (
          <a key={t.id} href={t.href} aria-current={tab === t.id ? 'page' : undefined}>
            {t.name}
            {lists[t.id].length > 0 && <span className={`pill${t.id === 'you' ? ' accent' : ''}`}>{lists[t.id].length}</span>}
          </a>
        ))}
      </nav>
      <div className="note-filter">
        <p className="list-title">{decisionsOnly && tab === 'team' ? 'Decisions the team wrote down.' : meta.line}</p>
        {tab === 'team' && <label className="check-label"><input type="checkbox" checked={decisionsOnly} onChange={(e) => setDecisionsOnly(e.target.checked)} />Decisions only</label>}
        <label className="note-search"><span className="sr-only">Search notes</span><input className="text-field" type="search" value={q} onChange={(e) => search(e.target.value)} placeholder="Search notes" /></label>
      </div>
      {!list.length ? <p className="empty">{empty}</p> : tab === 'threads' ? (
        <ul className="thread-list">
          {list.map((n) => {
            const rs = repliesOf(n.id);
            const last = rs.at(-1)!;
            const waiting = [n, ...rs].some(unreadForMe);
            const people = [...new Set([n.who, ...rs.map((r) => r.who)])];
            return (
              <li key={n.id}>
                <button type="button" className={`thread-row${waiting ? ' waiting' : ''}`} onClick={() => setThread({ id: n.id, reply: false })} style={{ ['--c' as string]: colourOf(last.who, c.main) }}>
                  <span className="thread-faces" aria-hidden="true">{people.slice(0, 3).map((l) => <Avatar key={l} login={l} main={c.main} size={26} />)}</span>
                  <span className="thread-words">
                    <b>{threadSubject(n, tasks)}</b>
                    <span className="thread-context">{n.about?.startsWith('#') && !n.deleted ? `“${plain(n.title)}” · ` : ''}{n.who === ME ? 'You' : firstName(n.who)} started it · {threadPeople(people)}</span>
                    <span>Latest, {last.who === ME ? 'you' : whoWrote(last)}: {last.deleted ? <i>{goneWord(last)}</i> : plain([last.title, last.text].filter(Boolean).join(' '))}</span>
                  </span>
                  <span className="thread-meta">
                    <span>{agoWord(lastAgo(n, rs)) || 'just now'}</span>
                    <span className="pill">{rs.length}</span>
                    {waiting && <span className="sr-only">New for you</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="note-list">
          {list.map((n) => <NoteCard key={n.id} n={n} c={c} replies={repliesOf(n.id)} sent={tab === 'sent'} onOpen={(reply) => setThread({ id: n.id, reply: Boolean(reply) })} />)}
        </ul>
      )}
      {openNote && <ThreadPanel n={openNote} replies={repliesOf(openNote.id)} c={c} reply={thread!.reply} onClose={() => setThread(null)} />}
    </>
  );
}

// ---------------- History: every change, newest first ----------------
type Entry = { key: string; when: string; by: string | null; text: string; kind: 'task' | 'note'; task?: number };
const dayWord = (iso: string) => {
  const d = daysBetween(iso, store.snap.today);
  return d === 0 ? 'Today' : d === 1 ? 'Yesterday' : new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
};
const clock = (iso: string) => (iso.length > 10 ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
const DAYS_PER_PAGE = 7;

export function History(c: Ctx) {
  const [who, setWho] = useState('');
  const [pages, setPages] = useState(1);
  const kind = c.sub === 'tasks' ? 'task' : c.sub === 'notes' ? 'note' : 'all';
  const nm = (l: string) => (inTeamList(c.data, l) ? firstName(l) : `${l} (former member)`);
  const entries: Entry[] = [];
  // Each line is data (who, when, what), so names are looked up now: a rename shows everywhere at once.
  c.tasks.forEach((t) => (t.history || []).forEach((h, i) => entries.push({ key: `t${t.number}-${i}`, when: h.when, by: h.by || null, text: historyText(h, nm), kind: 'task', task: t.number })));
  c.notes.forEach((n) => entries.push({
    key: `n${n.id}`, when: new Date(Date.parse(`${store.snap.today}T18:00:00Z`) - n.ago * 60000).toISOString(), by: n.who, kind: 'note',
    text: n.deleted ? 'wrote a note, since deleted' : `${n.kind === 'handoff' ? 'left a handoff' : n.kind === 'decision' ? 'wrote down a decision' : n.replyTo ? 'replied to a note' : 'left a note'}${n.to !== 'all' ? ` ${toWords(n.to).replace(/^to/, 'for')}` : ''}: ${plain(n.title)}`,
  }));
  // Deleting is a change too: History keeps who did it.
  c.notes.filter((n) => n.deleted && n.deletedBy).forEach((n) => entries.push({ key: `d${n.id}`, when: new Date(Date.parse(`${store.snap.today}T18:00:00Z`) - n.ago * 60000 + 1000).toISOString(), by: n.deletedBy!, kind: 'note', text: n.deletedBy === n.who ? 'deleted a note' : `deleted ${firstName(n.who)}’s note` }));
  // Full times sort first; a line with only a date sorts as the end of that day's dated lines, in the order made.
  const sortKey = (e: Entry) => (e.when.length > 10 ? e.when : `${e.when}T00:00:00.000Z`);
  const shown = entries
    .filter((e) => (kind === 'all' || e.kind === kind) && (!who || e.by === who))
    .map((e, i) => ({ e, i }))
    .sort((a, b) => sortKey(b.e).localeCompare(sortKey(a.e)) || b.i - a.i)
    .map(({ e }) => e);
  const allDays = [...new Set(shown.map((e) => e.when.slice(0, 10)))];
  const days = allDays.slice(0, pages * DAYS_PER_PAGE);
  const people: Option<string>[] = [{ value: '', label: 'Everyone' }, ...personOptions(c.data.team, false, c.main)];
  return (
    <>
      <PageHead icon="history" title="History" desc="Every change to tasks and notes, who made it and when. Undo adds a line too, so nothing is lost." />
      <div className="history-bar">
        <nav className="tabs" aria-label="What to show">
          <a href="#history" aria-current={kind === 'all' ? 'page' : undefined}>Everything</a>
          <a href="#history/tasks" aria-current={kind === 'task' ? 'page' : undefined}>Tasks</a>
          <a href="#history/notes" aria-current={kind === 'note' ? 'page' : undefined}>Notes</a>
        </nav>
        <div className="labelled inline"><span>Who</span><Select label="Show changes by" value={who} options={people} onChange={setWho} /></div>
      </div>
      {days.length ? days.map((d) => {
        const list = shown.filter((e) => e.when.slice(0, 10) === d);
        return (
          <FoldPanel key={d} k={`history:${d}`} id={`day-${d}`} title={dayWord(d)} count={list.length}>
            <ul className="log">
              {list.map((e) => {
                const t = e.task ? c.tasks.find((x) => x.number === e.task) : undefined;
                return (
                  <li key={e.key}>
                    <Avatar login={e.by} main={c.main} size={28} />
                    <span className="log-words"><b>{e.by ? nameOf(e.by) : 'Someone'}</b> {e.text}</span>
                    {clock(e.when) && <time className="log-time" dateTime={e.when}>{clock(e.when)}</time>}
                    {t && <button type="button" className="log-task" onClick={() => c.openTask(t.number)}>#{t.number} {t.title}</button>}
                  </li>
                );
              })}
            </ul>
          </FoldPanel>
        );
      }) : <p className="empty">{who || kind !== 'all' ? 'Nothing matches. Try Everyone and Everything.' : 'Nothing has happened yet. Changes to tasks and notes show up here as the team works.'}</p>}
      {allDays.length > days.length && <button type="button" className="btn-quiet small more-btn" onClick={() => setPages((n) => n + 1)}>Show older days</button>}
    </>
  );
}
