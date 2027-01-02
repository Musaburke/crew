import { useState } from 'react';
import { Icon } from './Icons';
import type { Task, Phase } from '../../core/logic';
import type { Person } from '../../core/types';

/** "Get set up": a short list on Overview that ticks itself from the real board and hides once it's all done.
 * Leads get the team-wide steps (team, plan, first tasks); members get their own (colours, first task). */
type Step = { key: string; title: string; text: string; done: boolean; action: string; run: () => void; untick?: () => void };

const storeKey = (repoKey: string) => `crew:setup:${repoKey}`;
const read = (repoKey: string): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(storeKey(repoKey)) || '{}'); } catch { return {}; } };
/** Hidden with its Hide button? The profile, the shortcuts list (?) and How crew works offer it back. */
export const setupHidden = (repoKey: string) => Boolean(read(repoKey).hidden);
export const showSetup = (repoKey: string) => { const v = read(repoKey); delete v.hidden; localStorage.setItem(storeKey(repoKey), JSON.stringify(v)); };
/** crew's own housekeeping issues (setting crew up, moving to a new version) aren't the team's work. */
const crewChore = (t: Task) => /^(set up crew|update crew to|move to crew|crew:)/i.test(t.title.trim());

export function Setup({ me, team, phases, planWritten, tasks, repoKey, phone, coloursChosen, go, openColours, onHide }: {
  me: { login: string; role: 'lead' | 'member' }; team: Person[]; phases: Phase[]; planWritten: boolean; tasks: Task[]; repoKey: string; phone: boolean; coloursChosen: boolean;
  go: (r: string) => void; openColours: () => void; onHide: () => void;
}) {
  const [local, setLocal] = useState<Record<string, boolean>>(() => read(repoKey));
  const mark = (k: string, on = true) => { const next = { ...local, [k]: on }; if (!on) delete next[k]; setLocal(next); localStorage.setItem(storeKey(repoKey), JSON.stringify(next)); };
  const work = tasks.filter((t) => !crewChore(t));
  const lead = me.role === 'lead';
  const phoneStep: Step = { key: 'phone', title: 'Put crew on your phone', text: 'Open this page on your phone, then Share (⋮ on Android) › Add to Home Screen.', done: Boolean(local.phone), action: 'Done that', run: () => mark('phone'), untick: () => mark('phone', false) };
  const steps: Step[] = lead ? [
    { key: 'team', title: 'Your team is in', text: team.length > 1 ? `${team.length} people on the board.` : 'Just you so far. Invite teammates to the repo on GitHub with write access. They show up here once they accept.', done: team.length > 1, action: 'See members', run: () => go('members') },
    // Two parts in one step, and the words say which part is still missing.
    { key: 'plan', title: 'Write the plan and add a first phase', done: planWritten && phases.length > 0, action: 'Open plan', run: () => go('plan'),
      text: planWritten && !phases.length ? 'Plan written ✓. Now add a first phase: a name and a deadline.'
        : !planWritten && phases.length ? 'First phase added ✓. Now write the plan: what you’re building and why.'
        : 'Both are on the Plan page: the plan in words, then phases with deadlines. Or tell Claude roughly what you’re building and by when.' },
    { key: 'tasks', title: 'Add the first tasks', text: 'A few small tasks so people can pick something up.', done: work.length >= 3, action: 'Open tasks', run: () => go('tasks') },
    ...(phone ? [phoneStep] : []),
  ] : [
    { key: 'colours', title: 'Pick your colours', text: 'So the team can spot you at a glance.', done: coloursChosen, action: 'Choose', run: openColours },
    { key: 'task', title: 'Take your first task', text: work.some((t) => t.state !== 'done' && !t.assignee) ? 'Grab a free one here, or just ask Claude “what should I work on?”.' : 'No free tasks yet. Tell Claude what you want to build: it sets the task up for you.', done: work.some((t) => t.assignee === me.login || t.helpers?.includes(me.login)), action: 'Free tasks', run: () => go('tasks/unassigned') },
    ...(phone ? [phoneStep] : []),
  ];
  const left = steps.filter((s) => !s.done).length;
  if (!left || local.hidden) return null;
  const done = steps.length - left;
  return (
    <section className="panel setup" aria-labelledby="setup-title">
      <div className="panel-head">
        <h2 id="setup-title">Get set up</h2>
        <span className="setup-count">{done} of {steps.length} done</span>
        <button type="button" className="setup-hide" onClick={() => { mark('hidden'); onHide(); }} title="Bring it back from your profile or the shortcuts list (?)">Hide</button>
      </div>
      <div className="bar" role="img" aria-label={`${done} of ${steps.length} steps done`}><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ul className="setup-list">
        {/* What's left comes first; finished steps stay underneath, greyed out with a tick. */}
        {[...steps.filter((s) => !s.done), ...steps.filter((s) => s.done)].map((s) => (
          <li key={s.key} className={s.done ? 'done' : ''}>
            <span className="setup-tick" aria-hidden="true">{s.done && <Icon name="check" size={14} />}</span>
            <span className="setup-words"><b>{s.title}</b><span>{s.text}</span></span>
            {s.done ? (s.untick ? <button type="button" className="link-btn" onClick={s.untick}>Not done yet</button> : <span className="sr-only">Done</span>) : <button type="button" className="link-btn" onClick={s.run}>{s.action}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
