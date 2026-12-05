import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { DatePicker, Select, type Option } from './fields';
import { Icon } from './Icons';
import { addDays, assign, can, cancelOffer, createTask, respondOffer, daysBetween, phaseStatus, postNote, setDue, setPhase, type Actor, type Change, type Ctx as LCtx, type PhaseStatus } from './logic';
import { DEMO_TODAY, demoClashes, demoPhases, demoPlanDoc, demoPRs, demoTeam, type Activity, type Note, type Task } from './demo';
import { agoWord, Avatar, checkWord, colourOf, daysUntil, dueTone, dueWord, firstName, ME, nameOf, notesForMe, PageHead, PanelHead, repoUrl, stateWords } from './shared';

export type Go = (route: string) => void;
export type Ctx = {
  main: string; tasks: Task[]; notes: Note[]; activity: Activity[]; go: Go; sub?: string;
  actor: Actor; lctx: LCtx; flash: number | null;
  runTasks: (op: (confirmed: boolean) => Change<Task[]>, n?: number) => string | null;
  runNotes: (op: () => Change<Note[]>) => string | null;
  compose: { to: string; about: string; key: number } | null;
  askChange: (t: Task) => void; noteAbout: (t: Task) => void; openTask: (n: number) => void;
};

const open = (t: Task) => t.state !== 'done';
const shortDate = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const byDue = (a: Task, b: Task) => (a.due || '9999').localeCompare(b.due || '9999') || a.number - b.number;
const phaseOf = (n: number) => demoPhases.find((p) => p.number === n);
export const STATUS_TONE: Record<PhaseStatus, string> = { Done: 'done', Late: 'late', 'At risk': 'risk', 'On track': 'track', 'Not started': 'idle', 'No tasks': 'idle' };
const phaseStart = (i: number) => (i === 0 ? null : demoPhases[i - 1].due);

// ---- Needs you: everything waiting on the signed-in person, each with a way to act ----
export function needsYou(tasks: Task[], notes: Note[]) {
  const items: { key: string; text: string; tone: 'accent' | 'main' | 'late'; to: string }[] = [];
  for (const t of tasks.filter((t) => t.assignee === ME && open(t) && t.due && daysUntil(t.due) < 0)) items.push({ key: `o${t.number}`, text: `#${t.number} ${t.title} is overdue.`, tone: 'late', to: 'mine' });
  for (const t of tasks.filter((t) => t.offer?.to === ME)) items.push({ key: `a${t.number}`, text: `${firstName(t.offer!.from)} asked you to take #${t.number} ${t.title}.`, tone: 'main', to: 'mine' });
  for (const pr of demoPRs) if (pr.reviewer === ME) items.push({ key: `r${pr.number}`, text: `${firstName(pr.by)} asked you to review PR #${pr.number}, ${pr.title}.`, tone: 'main', to: 'prs' });
  for (const n of notesForMe(notes, tasks)) items.push({ key: `n${n.id}`, text: `${firstName(n.who)} left you a note: ${n.title}.`, tone: 'main', to: 'notes' });
  for (const c of demoClashes) if (c.a === ME || c.b === ME) items.push({ key: `c${c.file}`, text: `You and ${firstName(c.a === ME ? c.b : c.a)} both change ${c.file.split('/').pop()}. Talk first?`, tone: 'accent', to: 'members' });
  for (const p of demoTeam) if (p.state === 'stale' && p.login !== ME) items.push({ key: `s${p.login}`, text: `${p.name}’s ${p.issue.title.toLowerCase()} has had no push for 3 days.`, tone: 'accent', to: `members/${p.login}` });
  return items;
}

// ---------------- Tasks: one row, its controls, its detail ----------------
const personOptions = (withNobody: boolean, main: string, only?: string[], asks = false): Option<string>[] => [
  ...(withNobody ? [{ value: '', label: 'Nobody', hint: asks ? 'Give it up so anyone can take it' : 'Free to pick up', dot: '#55575d' }] : []),
  ...demoTeam.filter((p) => !only || only.includes(p.login)).map((p) => ({
    value: p.login, label: p.login === ME ? `${p.name} (you)` : p.name, dot: colourOf(p.login, main),
    hint: asks && p.login !== ME ? 'Sends a request: stays yours until they accept' : p.role === 'lead' ? 'Lead' : undefined,
  })),
];
const phaseOptions: Option<number>[] = demoPhases.map((p) => ({ value: p.number, label: p.title, hint: dueWord(p.due).replace('Due', 'Deadline') }));

export function TaskControls({ t, c }: { t: Task; c: Ctx }) {
  if (t.state === 'done') return <span className="due">Done</span>;
  const assignOk = t.assignee === c.actor.login || c.actor.role === 'lead';
  const takeOk = t.assignee === null && can(c.actor, 'take', t, c.lctx).ok;
  const dueOk = can(c.actor, 'setDue', t, c.lctx).ok;
  const phaseOk = can(c.actor, 'setPhase', t, c.lctx).ok;
  const ph = phaseOf(t.phase);
  const owner = t.assignee === c.actor.login;
  const offer = t.offer;
  return (
    <div className="editors">
      {offer && offer.to === c.actor.login && (
        <span className="offer-ask">
          <span>{firstName(offer.from)} asks you to take this</span>
          <button type="button" className="btn small" onClick={() => c.runTasks(() => respondOffer(c.tasks, t.number, true, c.actor, c.lctx), t.number)}>Accept</button>
          <button type="button" className="btn-quiet small" onClick={() => c.runTasks(() => respondOffer(c.tasks, t.number, false, c.actor, c.lctx), t.number)}>Decline</button>
        </span>
      )}
      {offer && offer.to !== c.actor.login && (
        <span className="offer-wait">
          <span>Waiting for {firstName(offer.to)} to accept</span>
          {(offer.from === c.actor.login || c.actor.role === 'lead') && <button type="button" className="link-btn" onClick={() => c.runTasks(() => cancelOffer(c.tasks, t.number, c.actor, c.lctx), t.number)}>Cancel request</button>}
        </span>
      )}
      {assignOk ? (
        <Select label={`Who has #${t.number}`} value={t.assignee || ''} options={personOptions(true, c.main, undefined, owner)}
          onChange={(v) => c.runTasks((ok) => assign(c.tasks, t.number, v || null, c.actor, c.lctx, ok), t.number)} />
      ) : takeOk ? (
        <button type="button" className="btn small take" onClick={() => c.runTasks((ok) => assign(c.tasks, t.number, c.actor.login, c.actor, c.lctx, ok), t.number)}>Take it</button>
      ) : (
        <span className="locked" title={can(c.actor, 'assign', t, c.lctx).reason}>
          <svg width="13" height="13" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 9h10v8H5zM7 9V6a3 3 0 0 1 6 0v3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
          {t.assignee ? `${firstName(t.assignee)}’s task` : 'A lead assigns this'}
        </span>
      )}
      {dueOk ? (
        <DatePicker label={`Due date for #${t.number}`} value={t.due} today={DEMO_TODAY} display={(v) => (v ? dueWord(v) : 'Set date')}
          mark={ph ? { date: ph.due, label: `${ph.title} deadline` } : undefined}
          onChange={(v) => c.runTasks(() => setDue(c.tasks, t.number, v, c.actor, c.lctx), t.number)} />
      ) : <span className={`due-chip ${dueTone(t.due)}`}>{dueWord(t.due)}</span>}
      {phaseOk && (
        <Select label={`Phase for #${t.number}`} value={t.phase} options={phaseOptions} className="phase-field"
          onChange={(v) => c.runTasks(() => setPhase(c.tasks, t.number, v, c.actor, c.lctx), t.number)} />
      )}
      {!assignOk && !takeOk && t.assignee && <button type="button" className="link-btn" onClick={() => c.askChange(t)}>Ask {firstName(t.assignee)}</button>}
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
  const pr = demoPRs.find((p) => p.number === t.pr);
  const about = c.notes.filter((n) => n.about === `#${t.number}`);
  const ph = phaseOf(t.phase);
  return (
    <div className="task-detail">
      <div className="detail-col">
        <Block icon="notes" title="What it is">
          <p className="body">{t.body}</p>
        </Block>
        {list.length > 0 && (
          <Block icon="check" title="Checklist" count={`${doneCount}/${list.length}`}>
            <ul className="checklist">
              {list.map((i) => <li key={i.text} className={i.done ? 'done' : ''}><span className="box" aria-hidden="true">{i.done && <Icon name="check" size={12} />}</span>{i.text}<span className="sr-only">{i.done ? ' (done)' : ' (not done)'}</span></li>)}
            </ul>
          </Block>
        )}
        <Block icon="tasks" title="Details">
          <dl className="facts">
            <dt>Who</dt><dd>{t.assignee ? nameOf(t.assignee) : 'Nobody yet'}{t.offer ? ` · asked ${t.offer.to === ME ? 'you' : firstName(t.offer.to)} to take it` : ''}</dd>
            <dt>Status</dt><dd>{stateWords[t.state]}</dd>
            <dt>Due</dt><dd className={dueTone(t.due, t.state === 'done')}>{t.state === 'done' ? 'Done' : dueWord(t.due)}</dd>
            <dt>Phase</dt><dd>{ph?.title}{ph ? ` · ${dueWord(ph.due).replace('Due', 'deadline')}` : ''}</dd>
            <dt>Area</dt><dd>{t.area}</dd>
            {t.branch && <><dt>Branch</dt><dd><code>{t.branch}</code></dd></>}
            {pr && <><dt>Pull request</dt><dd>#{pr.number} · <span className={`state ${checkWord[pr.checks][1]}`}>{checkWord[pr.checks][0].toLowerCase()}</span></dd></>}
          </dl>
        </Block>
      </div>
      <div className="detail-col">
        <Block icon="handoff" title="Notes and handoffs" count={about.length}>
          {about.length ? (
            <ul className="about-notes">
              {about.map((n) => <li key={n.id}><b>{n.claude ? `${firstName(n.who)}’s Claude` : nameOf(n.who)}</b> · {n.kind === 'handoff' ? 'handoff' : 'note'} · {n.ago ? agoWord(n.ago) : 'just now'}<span>{n.handoff ? `Next: ${n.handoff.next}` : n.title}</span></li>)}
            </ul>
          ) : <p className="empty">No notes yet.</p>}
        </Block>
        <Block icon="history" title="History" count={(t.history || []).length}>
          <ol className="history">
            {[...(t.history || [])].reverse().map((h, i) => <li key={i}><time>{shortDate(h.when)}</time>{h.text}</li>)}
          </ol>
        </Block>
        <div className="links">
          <button type="button" className="btn-quiet small" onClick={() => c.noteAbout(t)}>Leave a note about this</button>
          <a className="btn-quiet small" href={`${repoUrl}/issues/${t.number}`}><Icon name="github" size={16} />Open on GitHub</a>
        </div>
      </div>
    </div>
  );
}

function TaskItem({ t, c, showWho = true, controls = true, extra }: { t: Task; c: Ctx; showWho?: boolean; controls?: boolean; extra?: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const ph = phaseOf(t.phase);
  const list = t.checklist || [];
  return (
    <li className={`task${expanded ? ' open' : ''}${c.flash === t.number ? ' flash' : ''}`} id={`task-${t.number}`} style={{ ['--c' as string]: colourOf(t.assignee, c.main) }}>
      <div className="task-line">
        <button type="button" className="task-toggle" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          <svg className="task-chev" width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3 7.5 6 4.5 9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {showWho && <Avatar login={t.assignee} main={c.main} size={28} />}
          <span className="row-main">
            <b>#{t.number} {t.title}</b>
            <span>
              {showWho && <>{t.assignee ? nameOf(t.assignee) : 'Nobody yet'} · </>}
              {stateWords[t.state]} · {ph?.title}
              {list.length > 0 && <> · {list.filter((i) => i.done).length}/{list.length} done</>}
              {!controls && <> · <span className={`due ${dueTone(t.due, t.state === 'done')}`}>{t.state === 'done' ? 'Done' : dueWord(t.due)}</span></>}
            </span>
          </span>
        </button>
        {controls && <TaskControls t={t} c={c} />}
      </div>
      {extra}
      {expanded && <TaskDetail t={t} c={c} />}
    </li>
  );
}

// ---------------- Overview ----------------
export function Overview(c: Ctx) {
  const { main, tasks, notes, go, activity } = c;
  const items = needsYou(tasks, notes);
  const week = tasks.filter((t) => open(t) && t.due && daysUntil(t.due) <= 7);
  const mineWeek = week.filter((t) => t.assignee === ME).length;
  const unassigned = tasks.filter((t) => open(t) && !t.assignee);
  const ci = Math.max(0, demoPhases.findIndex((p) => daysUntil(p.due) >= 0));
  const current = demoPhases[ci];
  const inPhase = tasks.filter((t) => t.phase === current.number);
  const done = inPhase.filter((t) => t.state === 'done').length;
  const status = phaseStatus(current, tasks, DEMO_TODAY, phaseStart(ci));
  const tiles = [
    { label: 'Needs you', value: items.length, to: 'overview', tone: 'accent', hint: 'Listed below' },
    { label: 'Due this week', value: week.length, to: 'mine', tone: '', hint: mineWeek === 1 ? '1 is yours' : `${mineWeek} are yours` },
    { label: 'Open pull requests', value: demoPRs.length, to: 'prs', tone: '', hint: `${demoPRs.filter((p) => p.reviewer === ME).length} waiting on you` },
    { label: 'Free tasks', value: unassigned.length, to: 'tasks/unassigned', tone: '', hint: 'Nobody has these yet' },
  ];
  return (
    <>
      <PageHead icon="overview" title="Overview" desc="What needs you, and what the team did today." />
      <div className="tiles">
        {tiles.map((t) => (
          <a key={t.label} className={`tile ${t.tone}`} href={`#${t.to}`} onClick={(e) => { if (t.to === 'overview') { e.preventDefault(); document.getElementById('needs-title')?.scrollIntoView({ behavior: 'smooth' }); } }}>
            <span className="tile-value">{t.value}</span>
            <span className="tile-label">{t.label}</span>
            <span className="tile-hint">{t.hint}</span>
          </a>
        ))}
      </div>
      <div className="split">
        <section className="panel" aria-labelledby="needs-title">
          <PanelHead id="needs-title" title="Needs you" count={items.length} tone="accent" />
          {items.length ? (
            <ul className="needs-list">
              {items.map((i) => <li key={i.key} className={i.tone}><i /><span>{i.text}</span><button type="button" className="link-btn" onClick={() => go(i.to)}>View</button></li>)}
            </ul>
          ) : <p className="empty">Nothing is waiting on you.</p>}
        </section>
        <section className="panel" aria-labelledby="act-title">
          <PanelHead id="act-title" title="Team activity" />
          <ul className="activity">
            {activity.slice(0, 8).map((a, i) => (
              <li key={i}>
                <Avatar login={a.who} main={main} size={26} />
                <span className="act-words"><b>{a.kind === 'handoff' ? `${firstName(a.who)}’s Claude` : nameOf(a.who)}</b> {a.text}</span>
                <time>{a.ago ? agoWord(a.ago) : 'just now'}</time>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section className="panel phase-card" aria-labelledby="phase-title">
        <PanelHead id="phase-title" title={`Current phase: ${current.title}`}>
          <button type="button" className="link-btn" onClick={() => go('plan')}>Open plan</button>
        </PanelHead>
        <p className="panel-note"><span className={`status ${STATUS_TONE[status]}`}>{status}</span> {current.goal} {dueWord(current.due).replace('Due', 'Deadline')}.</p>
        <div className={`bar ${STATUS_TONE[status]}`} role="img" aria-label={`${done} of ${inPhase.length} tasks done`}><span style={{ width: `${(done / Math.max(1, inPhase.length)) * 100}%` }} /></div>
        <p className="bar-words">{done} of {inPhase.length} tasks done</p>
      </section>
    </>
  );
}

// ---------------- My tasks ----------------
export function Mine(c: Ctx) {
  const mine = c.tasks.filter((t) => t.assignee === ME);
  const groups: [string, Task[], string][] = [
    ['Asked to take', c.tasks.filter((t) => t.offer?.to === ME && open(t)), 'late'],
    ['Overdue', mine.filter((t) => open(t) && t.due && daysUntil(t.due) < 0), 'late'],
    ['Due this week', mine.filter((t) => open(t) && t.due && daysUntil(t.due) >= 0 && daysUntil(t.due) <= 7), ''],
    ['Later', mine.filter((t) => open(t) && t.due && daysUntil(t.due) > 7), ''],
    ['No date yet', mine.filter((t) => open(t) && !t.due), ''],
    ['Done', mine.filter((t) => !open(t)), ''],
  ];
  return (
    <>
      <PageHead icon="mine" title="My tasks" desc="Everything assigned to you, soonest first. Open one to see the details." />
      {groups.filter(([, l]) => l.length).map(([title, list, tone], i) => (
        <section key={title} className="panel" aria-labelledby={`mine-${i}`}>
          <PanelHead id={`mine-${i}`} title={title} count={list.length} tone={tone ? 'accent' : undefined} />
          {title === 'Asked to take' && <p className="panel-note">A teammate wants to hand these to you. Nothing changes until you accept.</p>}
          <ul className="rows tasks">{[...list].sort(byDue).map((t) => <TaskItem key={t.number} t={t} c={c} showWho={title === 'Asked to take'} controls={open(t)} />)}</ul>
        </section>
      ))}
      {!mine.some(open) && !c.tasks.some((t) => t.offer?.to === ME) && <p className="empty">Nothing assigned to you. Pick something from <a href="#tasks/unassigned">Free tasks</a>.</p>}
    </>
  );
}

// ---------------- Tasks ----------------
function NewTask({ c, onDone }: { c: Ctx; onDone: () => void }) {
  const lead = c.actor.role === 'lead';
  const [title, setTitle] = useState('');
  const [who, setWho] = useState('');
  const [due, setDueV] = useState<string | null>(null);
  const [phase, setPhaseV] = useState(demoPhases.find((p) => daysUntil(p.due) >= 0)?.number || 1);
  const [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const err = c.runTasks(() => createTask(c.tasks, { title, assignee: who || null, due, phase }, c.actor, c.lctx));
    if (err) setError(err);
    else onDone();
  };
  const ph = phaseOf(phase);
  return (
    <form className="panel new-task" onSubmit={submit} aria-labelledby="new-title" noValidate>
      <PanelHead id="new-title" title="New task" />
      <div className="new-grid">
        <label className="labelled grow"><span>Title</span><input className="text-field" value={title} onChange={(e) => { setTitle(e.target.value); setError(''); }} maxLength={140} placeholder="What needs doing?" autoFocus aria-invalid={!!error} aria-describedby={error ? 'new-err' : undefined} /></label>
        <div className="labelled"><span>Who</span><Select label="Who" value={who} options={personOptions(true, c.main, lead ? undefined : [c.actor.login])} onChange={setWho} /></div>
        <div className="labelled"><span>Due</span><DatePicker label="Due date" value={due} today={DEMO_TODAY} display={(v) => (v ? dueWord(v) : 'No date')} onChange={setDueV} mark={ph ? { date: ph.due, label: `${ph.title} deadline` } : undefined} /></div>
        <div className="labelled"><span>Phase</span><Select label="Phase" value={phase} options={phaseOptions} onChange={setPhaseV} /></div>
      </div>
      {!lead && <p className="panel-note">As a member you can add tasks for yourself or leave them free. A lead can assign them to others.</p>}
      {error && <p className="form-error" id="new-err" role="alert">{error}</p>}
      <div className="form-actions"><button className="btn small" type="submit">Add task</button><button className="btn-quiet small" type="button" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

export function Tasks(c: Ctx) {
  const tab = c.sub === 'unassigned' ? 'unassigned' : c.sub === 'done' ? 'done' : 'everyone';
  const [adding, setAdding] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const active = c.tasks.filter(open);
  const free = active.filter((t) => !t.assignee).sort(byDue);
  return (
    <>
      <PageHead icon="tasks" title="Tasks" desc={c.actor.role === 'lead' ? 'Who is doing what, and by when. As a lead you can assign anyone.' : 'Who is doing what, and by when. Take a free task, or change your own.'}>
        <button type="button" className="btn small" onClick={() => setAdding((v) => !v)} aria-expanded={adding}><Icon name="plus" size={16} />New task</button>
      </PageHead>
      {adding && <NewTask c={c} onDone={() => setAdding(false)} />}
      <nav className="tabs" aria-label="Task views">
        <a href="#tasks" aria-current={tab === 'everyone' ? 'page' : undefined}>By person <span className="pill">{active.length - free.length}</span></a>
        <a href="#tasks/unassigned" aria-current={tab === 'unassigned' ? 'page' : undefined}>Free tasks <span className="pill">{free.length}</span></a>
        <a href="#tasks/done" aria-current={tab === 'done' ? 'page' : undefined}>Done <span className="pill">{c.tasks.length - active.length}</span></a>
      </nav>
      {tab === 'everyone' && demoTeam.map((p) => {
        const list = active.filter((t) => t.assignee === p.login).sort(byDue);
        return (
          <section key={p.login} className="panel" aria-labelledby={`t-${p.login}`} style={{ ['--c' as string]: colourOf(p.login, c.main) }}>
            <PanelHead id={`t-${p.login}`} title={p.login === ME ? `${p.name} (you)` : p.name} count={list.length}>
              {p.role === 'lead' && <span className="role-tag">Lead</span>}
            </PanelHead>
            {list.length ? <ul className="rows tasks">{list.map((t) => <TaskItem key={t.number} t={t} c={c} showWho={false} />)}</ul> : <p className="empty">Nothing assigned.</p>}
          </section>
        );
      })}
      {tab === 'unassigned' && (
        <section className="panel" aria-labelledby="t-un">
          <PanelHead id="t-un" title="Free to pick up" count={free.length} />
          <p className="panel-note">{c.actor.role === 'lead' ? 'Give one to someone, or start it in Claude with the command.' : 'Take one here, or start it in Claude with the command.'}</p>
          {free.length ? (
            <ul className="rows tasks">
              {free.map((t) => (
                <TaskItem key={t.number} t={t} c={c} extra={
                  <button type="button" className="cmd-chip" onClick={() => { navigator.clipboard?.writeText(`/crew:start ${t.number}`); setCopied(t.number); setTimeout(() => setCopied(null), 1600); }}>
                    <code>/crew:start {t.number}</code><Icon name={copied === t.number ? 'check' : 'copy'} size={14} /><span className="sr-only">{copied === t.number ? 'Copied' : 'Copy command'}</span>
                  </button>
                } />
              ))}
            </ul>
          ) : <p className="empty">Every task has someone.</p>}
        </section>
      )}
      {tab === 'done' && (
        <section className="panel" aria-labelledby="t-done">
          <PanelHead id="t-done" title="Done" count={c.tasks.length - active.length} />
          <ul className="rows tasks">{c.tasks.filter((t) => !open(t)).map((t) => <TaskItem key={t.number} t={t} c={c} controls={false} />)}</ul>
        </section>
      )}
      <p className="demo-note">Sample data: changes stay in this tab.</p>
    </>
  );
}

// ---------------- Pull requests ----------------
export function PRs({ main }: Ctx) {
  const groups: [string, typeof demoPRs, string][] = [
    ['Needs your review', demoPRs.filter((p) => p.reviewer === ME), 'Nothing to review.'],
    ['Ready to merge', demoPRs.filter((p) => !p.draft && p.review === 'approved' && p.checks === 'passing'), 'Nothing is approved with green checks yet.'],
    ['Waiting for review', demoPRs.filter((p) => !p.draft && p.review !== 'approved' && p.reviewer !== ME), 'No pull requests are waiting.'],
    ['Drafts', demoPRs.filter((p) => p.draft), 'No drafts.'],
  ];
  return (
    <>
      <PageHead icon="prs" title="Pull requests" desc="Reviews, checks, and what is ready to merge.">
        <a className="btn-quiet small" href={`${repoUrl}/pulls`}><Icon name="github" size={16} />On GitHub</a>
      </PageHead>
      {groups.map(([title, list, empty], i) => (
        <section key={title} className="panel" aria-labelledby={`pr-${i}`}>
          <PanelHead id={`pr-${i}`} title={title} count={list.length} tone={i === 0 && list.length ? 'accent' : undefined} />
          {list.length ? (
            <ul className="rows">
              {list.map((pr) => (
                <li key={pr.number}>
                  <Avatar login={pr.by} main={main} size={26} />
                  <div className="row-main">
                    <b>#{pr.number} {pr.title}</b>
                    <span>{nameOf(pr.by)} · {pr.draft ? 'draft, still being built' : pr.reviewer ? `review asked from ${pr.reviewer === ME ? 'you' : firstName(pr.reviewer)}` : 'no reviewer yet'}</span>
                  </div>
                  <span className={`state ${checkWord[pr.checks][1]}`}>{checkWord[pr.checks][0]}</span>
                  <a className="row-go" href={`${repoUrl}/pull/${pr.number}`} aria-label={`Open PR #${pr.number} on GitHub`}>›</a>
                </li>
              ))}
            </ul>
          ) : <p className="empty">{empty}</p>}
        </section>
      ))}
    </>
  );
}

// ---------------- Plan: timeline with a Today line, then a column per phase ----------------
function PlanDoc({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) { out.push(<ul key={out.length}>{list.map((l) => <li key={l}>{l}</li>)}</ul>); list = []; } };
  for (const line of text.split('\n')) {
    if (line.startsWith('- ')) { list.push(line.slice(2)); continue; }
    flush();
    if (line.startsWith('## ')) out.push(<h3 key={out.length}>{line.slice(3)}</h3>);
    else if (line.startsWith('# ')) out.push(<p key={out.length} className="doc-title">{line.slice(2)}</p>);
    else if (line.trim()) out.push(<p key={out.length}>{line}</p>);
  }
  flush();
  return <div className="doc">{out}</div>;
}

const short = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const stateIcon = (t: Task) => (t.state === 'done' ? '✓' : t.due && daysUntil(t.due) < 0 ? '!' : t.state === 'todo' ? '' : '•');

function Timeline({ tasks }: { tasks: Task[] }) {
  const start = addDays(demoPhases[0].due, -9);
  const end = addDays(demoPhases[demoPhases.length - 1].due, 1);
  const span = daysBetween(start, end);
  const pos = (iso: string) => Math.min(100, Math.max(0, (daysBetween(start, iso) / span) * 100));
  return (
    <div className="timeline" role="img" aria-label={`Timeline. Today is ${short(DEMO_TODAY)}. ` + demoPhases.map((p, i) => `${p.title}: ${phaseStatus(p, tasks, DEMO_TODAY, phaseStart(i))}, deadline ${short(p.due)}`).join('. ')}>
      <div className="tl-track">
        {demoPhases.map((p, i) => {
          const from = pos(i === 0 ? start : demoPhases[i - 1].due);
          const list = tasks.filter((t) => t.phase === p.number);
          const done = list.filter((t) => t.state === 'done').length;
          const st = phaseStatus(p, tasks, DEMO_TODAY, phaseStart(i));
          return (
            <div key={p.number} className={`tl-seg ${STATUS_TONE[st]}`} style={{ left: `${from}%`, width: `${pos(p.due) - from}%` }}>
              <span className="tl-bar"><span className="tl-fill" style={{ width: `${(done / Math.max(1, list.length)) * 100}%` }} /></span>
              <span className="tl-label"><b>{p.number}. {p.title}</b><span><span className={`status ${STATUS_TONE[st]}`}>{st}</span> · {done} of {list.length} done</span></span>
            </div>
          );
        })}
        <div className="tl-today" style={{ left: `${pos(DEMO_TODAY)}%` }}><span>Today</span></div>
      </div>
      <div className="tl-axis" aria-hidden="true">
        {[start, ...demoPhases.map((p) => p.due)].map((d, i) => <span key={d} style={{ left: `${pos(d)}%` }}>{i === 0 ? `Start · ${short(d)}` : short(d)}</span>)}
      </div>
    </div>
  );
}

export function Plan(c: Ctx) {
  const lead = c.actor.role === 'lead';
  return (
    <>
      <PageHead icon="plan" title="Plan" desc="Where the project is, what each phase needs, and the plan behind it.">
        <a className="btn-quiet small" href={`${repoUrl}/milestones`}><Icon name="github" size={16} />Milestones</a>
      </PageHead>
      <section className="panel" aria-labelledby="road-title">
        <PanelHead id="road-title" title="Roadmap">
          <ul className="status-key" aria-label="What the colours mean">
            <li className="done">Done</li><li className="track">On track</li><li className="risk">At risk</li><li className="late">Late</li>
          </ul>
        </PanelHead>
        <Timeline tasks={c.tasks} />
        <ol className="tl-list">
          {demoPhases.map((p, i) => {
            const st = phaseStatus(p, c.tasks, DEMO_TODAY, phaseStart(i));
            const list = c.tasks.filter((t) => t.phase === p.number);
            const todayHere = daysUntil(p.due) >= 0 && (i === 0 || daysUntil(demoPhases[i - 1].due) < 0);
            return (
              <li key={p.number} className={STATUS_TONE[st]}>
                {todayHere && <span className="tl-list-today">Today · {short(DEMO_TODAY)}</span>}
                <span className="tl-dot" />
                <b>{p.number}. {p.title}</b>
                <span><span className={`status ${STATUS_TONE[st]}`}>{st}</span> · {list.filter((t) => t.state === 'done').length} of {list.length} done · deadline {short(p.due)}</span>
              </li>
            );
          })}
        </ol>
      </section>
      <div className="phase-cols">
        {demoPhases.map((p, i) => {
          const list = c.tasks.filter((t) => t.phase === p.number).sort((a, b) => Number(a.state === 'done') - Number(b.state === 'done') || byDue(a, b));
          const done = list.filter((t) => t.state === 'done').length;
          const st = phaseStatus(p, c.tasks, DEMO_TODAY, phaseStart(i));
          return (
            <section key={p.number} className={`panel phase-col ${STATUS_TONE[st]}`} aria-labelledby={`ph-${p.number}`}>
              <div className="phase-col-head">
                <span className="phase-num">{p.number}</span>
                <div>
                  <h2 id={`ph-${p.number}`}>{p.title}</h2>
                  <p><span className={`status ${STATUS_TONE[st]}`}>{st}</span> · {dueWord(p.due).replace('Due', 'Deadline')}</p>
                </div>
              </div>
              <p className="phase-goal">{p.goal}</p>
              <div className={`bar ${STATUS_TONE[st]}`} role="img" aria-label={`${done} of ${list.length} done`}><span style={{ width: `${(done / Math.max(1, list.length)) * 100}%` }} /></div>
              <p className="bar-words">{done} of {list.length} done</p>
              <ul className="mini-cards">
                {list.map((t) => (
                  <li key={t.number}>
                    <button type="button" className={`mini-card ${t.state}${t.due && open(t) && daysUntil(t.due) < 0 ? ' late' : ''}`} style={{ ['--c' as string]: colourOf(t.assignee, c.main) }} onClick={() => c.openTask(t.number)} aria-label={`#${t.number} ${t.title}, ${t.assignee ? nameOf(t.assignee) : 'nobody yet'}, ${t.state === 'done' ? 'done' : dueWord(t.due)}. Open details.`}>
                      <span className="mini-state" aria-hidden="true">{stateIcon(t)}</span>
                      <span className="mini-words"><b>#{t.number} {t.title}</b><span>{t.assignee ? nameOf(t.assignee) : 'Nobody yet'} · {t.state === 'done' ? 'Done' : dueWord(t.due)}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <section className="panel" aria-labelledby="doc-title">
        <PanelHead id="doc-title" title="Project plan">
          <span className="panel-aside">{lead ? <>Change it with <code>/crew:plan</code> in Claude</> : 'Only a lead can change the plan'}</span>
        </PanelHead>
        <PlanDoc text={demoPlanDoc} />
      </section>
    </>
  );
}

// ---------------- Notes ----------------
const NOTE_TABS = [
  { id: 'you', href: '#notes', icon: 'mine', name: 'For you', line: 'Notes left for you, or about your tasks.' },
  { id: 'handoffs', href: '#notes/handoffs', icon: 'handoff', name: 'Handoffs', line: 'What each Claude left when a chat ended.' },
  { id: 'all', href: '#notes/all', icon: 'notes', name: 'Everything', line: 'Every note from the whole team.' },
  { id: 'decisions', href: '#notes/decisions', icon: 'check', name: 'Decisions', line: 'Choices the team agreed on.' },
] as const;

export function Notes(c: Ctx) {
  const { main, tasks, notes } = c;
  const tab = (NOTE_TABS.find((t) => t.id === c.sub)?.id) || 'you';
  const [text, setText] = useState('');
  const [to, setTo] = useState('all');
  const [about, setAbout] = useState('');
  const [error, setError] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!c.compose) return;
    setTo(c.compose.to); setAbout(c.compose.about); setError('');
    box.current?.focus();
    box.current?.scrollIntoView({ block: 'center' });
  }, [c.compose]);
  const lists = { you: notesForMe(notes, tasks), handoffs: notes.filter((n) => n.kind === 'handoff'), all: notes, decisions: notes.filter((n) => n.kind === 'decision') };
  const post = (e: FormEvent) => {
    e.preventDefault();
    const err = c.runNotes(() => postNote(notes, { text, to, about: about || undefined }, c.actor, tasks, c.lctx));
    if (err) setError(err);
    else { setText(''); setAbout(''); setError(''); }
  };
  const list = lists[tab];
  const meta = NOTE_TABS.find((t) => t.id === tab)!;
  const empty = { you: 'No notes for you right now.', handoffs: 'No handoffs yet. One is left automatically when a Claude chat ends.', all: 'No notes yet.', decisions: 'No decisions written down yet.' }[tab];
  const toOptions: Option<string>[] = [{ value: 'all', label: 'Everyone', hint: 'The whole team' }, ...personOptions(false, main).filter((o) => o.value !== ME)];
  const aboutOptions: Option<string>[] = [{ value: '', label: 'Nothing specific' }, ...tasks.filter(open).map((t) => ({ value: `#${t.number}`, label: `#${t.number} ${t.title}`, hint: t.assignee ? nameOf(t.assignee) : 'Free' }))];
  return (
    <>
      <PageHead icon="notes" title="Notes" desc="Notes to each other, decisions, and the handoffs Claude leaves when a chat ends." />
      <form className="panel note-box" onSubmit={post} aria-labelledby="write-title" noValidate>
        <PanelHead id="write-title" title="Write a note" />
        <textarea ref={box} className="text-field" value={text} onChange={(e) => { setText(e.target.value); setError(''); }} rows={3} placeholder="Leave a note for the team, a person, or a task. The first line is the title." aria-label="Note" aria-invalid={!!error} />
        <div className="note-controls">
          <div className="labelled"><span>To</span><Select label="To" value={to} options={toOptions} onChange={setTo} /></div>
          <div className="labelled"><span>About</span><Select label="About" value={about} options={aboutOptions} onChange={setAbout} /></div>
          <span className="spacer" />
          <span className={`count${text.length > 4000 ? ' over' : ''}`}>{text.length ? `${text.length} / 4000` : ''}</span>
          <button className="btn small" type="submit" disabled={!text.trim()}>Post note</button>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>
      <h2 className="section-title">Read notes</h2>
      <nav className="note-tabs" aria-label="Which notes">
        {NOTE_TABS.map((t) => (
          <a key={t.id} href={t.href} aria-current={tab === t.id ? 'page' : undefined}>
            <span className="note-tab-icon"><Icon name={t.icon} size={18} /></span>
            <span className="note-tab-words"><b>{t.name}</b><span>{t.line}</span></span>
            <span className={`pill${t.id === 'you' && lists.you.length ? ' accent' : ''}`}>{lists[t.id].length}</span>
          </a>
        ))}
      </nav>
      <p className="list-title"><b>{meta.name}</b> · {meta.line}</p>
      {list.length ? (
        <ul className="note-list">
          {list.map((n) => (
            <li key={n.id} className={`note-card ${n.kind}`} style={{ ['--c' as string]: colourOf(n.who, main) }}>
              <div className="note-top">
                <Avatar login={n.who} main={main} size={30} />
                <div className="note-who">
                  <b>{n.claude ? `${firstName(n.who)}’s Claude` : nameOf(n.who)}</b>
                  <span>{n.kind === 'handoff' ? 'Handoff' : n.kind === 'decision' ? 'Decision' : 'Note'}{n.to !== 'all' ? ` to ${n.to === ME ? 'you' : firstName(n.to)}` : ' to everyone'}{n.about ? ` · about ${n.about}` : ''} · {n.ago ? agoWord(n.ago) : 'just now'}</span>
                </div>
                {n.kind === 'handoff' && <span className="kind-icon"><Icon name="handoff" size={16} /></span>}
              </div>
              <h3>{n.title}</h3>
              {n.text && <p>{n.text}</p>}
              {n.handoff && (
                <dl className="handoff-body">
                  <dt>Done</dt><dd>{n.handoff.done}</dd>
                  <dt>Next</dt><dd>{n.handoff.next}</dd>
                  <dt>Watch out</dt><dd>{n.handoff.watch}</dd>
                </dl>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="empty">{empty}</p>}
    </>
  );
}

// ---------------- History: every change, newest first ----------------
type Entry = { key: string; when: string; by: string | null; text: string; kind: 'task' | 'note'; task?: number; order: number };
const loginFromText = (text: string) => demoTeam.find((p) => text.startsWith(p.name + ' ') || text.startsWith(p.name + '’'))?.login || null;
const dayWord = (iso: string) => {
  const d = daysBetween(iso, DEMO_TODAY);
  return d === 0 ? 'Today' : d === 1 ? 'Yesterday' : new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
};

export function History(c: Ctx) {
  const [who, setWho] = useState('');
  const kind = c.sub === 'tasks' ? 'task' : c.sub === 'notes' ? 'note' : 'all';
  const entries: Entry[] = [];
  c.tasks.forEach((t) => (t.history || []).forEach((h, i) => entries.push({ key: `t${t.number}-${i}`, when: h.when, by: h.by || loginFromText(h.text), text: h.text.replace(/^\S+\s/, ''), kind: 'task', task: t.number, order: i })));
  c.notes.forEach((n) => entries.push({
    key: `n${n.id}`, when: addDays(DEMO_TODAY, -Math.floor(n.ago / 1440)), by: n.who, kind: 'note', order: 1000 - n.ago,
    text: `${n.kind === 'handoff' ? 'left a handoff' : n.kind === 'decision' ? 'wrote down a decision' : 'left a note'}${n.to !== 'all' ? ` for ${n.to === ME ? 'you' : firstName(n.to)}` : ''}: ${n.title}`,
  }));
  const shown = entries
    .filter((e) => (kind === 'all' || e.kind === kind) && (!who || e.by === who))
    .sort((a, b) => b.when.localeCompare(a.when) || b.order - a.order);
  const days = [...new Set(shown.map((e) => e.when))];
  const people: Option<string>[] = [{ value: '', label: 'Everyone' }, ...personOptions(false, c.main)];
  return (
    <>
      <PageHead icon="history" title="History" desc="Every change to tasks and notes, who made it and when. Nothing is lost." />
      <div className="history-bar">
        <nav className="tabs" aria-label="What to show">
          <a href="#history" aria-current={kind === 'all' ? 'page' : undefined}>Everything</a>
          <a href="#history/tasks" aria-current={kind === 'task' ? 'page' : undefined}>Tasks</a>
          <a href="#history/notes" aria-current={kind === 'note' ? 'page' : undefined}>Notes</a>
        </nav>
        <div className="labelled inline"><span>Who</span><Select label="Show changes by" value={who} options={people} onChange={setWho} /></div>
      </div>
      {days.length ? days.map((d) => (
        <section key={d} className="panel" aria-labelledby={`day-${d}`}>
          <PanelHead id={`day-${d}`} title={dayWord(d)} count={shown.filter((e) => e.when === d).length} />
          <ul className="log">
            {shown.filter((e) => e.when === d).map((e) => {
              const t = e.task ? c.tasks.find((x) => x.number === e.task) : undefined;
              return (
                <li key={e.key}>
                  <Avatar login={e.by} main={c.main} size={28} />
                  <span className="log-words"><b>{e.by ? nameOf(e.by) : 'Someone'}</b> {e.text}</span>
                  {t && <button type="button" className="log-task" onClick={() => c.openTask(t.number)}>#{t.number} {t.title}</button>}
                </li>
              );
            })}
          </ul>
        </section>
      )) : <p className="empty">Nothing matches. Try Everyone.</p>}
    </>
  );
}
