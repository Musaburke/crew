import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icons';
import { colourOf, firstName, ME, PageHead } from './shared';
import type { Ctx } from './pages';
import { setupHidden, showSetup } from './Setup';
import { store } from './store';

/** One update crew carries between two Claudes: what one side did, and what the other side hears. */
type Beat = { from: 0 | 1; did: string; heard: string };

/** "How crew works": what crew is, in plain words, for people who never read the README.
 * Shown on the first visit, then from the sidebar. Ends with the dashboard tour. */
export function How(c: Ctx & { startTour: () => void; copied: (text: string) => void }) {
  const repoKey = `${store.snap.repo.owner}/${store.snap.repo.name}`;
  const hidden = setupHidden(repoKey);
  const mate = c.data.team.find((p) => p.login !== ME)?.login;
  const names: [string, string] = [ME ? firstName(ME) : 'You', mate ? firstName(mate) : 'Your teammate'];
  const colours: [string, string] = [c.main, mate ? colourOf(mate, c.main) : c.main];
  const beats: Beat[] = [
    { from: 0, did: 'Started #14 Login page', heard: `${names[0]} is on the login page` },
    { from: 1, did: 'Editing api/flights.ts', heard: `${names[1]} is changing a file you use` },
    { from: 0, did: 'Sent #14 for review', heard: 'A review is waiting for you' },
  ];
  const says = ['What should I work on?', 'Start the login page', 'Is anyone touching the API?', 'I’m stopping for today', 'That’s done, send it for review', `Tell ${names[1] === 'Your teammate' ? 'the team' : names[1]} the API changed`];

  return (
    <>
      <PageHead icon="how" title="How crew works" desc="Your team’s Claudes, kept in sync." />
      <section className="panel how-hero" aria-labelledby="how-title">
        <div className="how-words">
          <h2 id="how-title">You talk to Claude. <span>crew does the admin.</span></h2>
          <p>Everyone builds with their own Claude. crew lets those Claudes know about each other: no doubling up, no tripping over files, no lost place.</p>
          <p className="how-promise">No commands to learn. Promise.</p>
        </div>
        <Relay names={names} colours={colours} beats={beats} />
      </section>

      <div className="how-points">
        {[
          ['tasks', 'Claims your task', 'Ask for something and crew tells the team you’re on it.'],
          ['alert', 'Spots clashes early', 'About to edit a file a teammate is changing? You hear first.'],
          ['handoff', 'Keeps your place', 'Close the chat whenever. crew leaves a note for next time.'],
          ['prs', 'Gets it reviewed', 'When it looks done, Claude offers to send it to the team.'],
        ].map(([icon, title, text]) => (
          <div key={title} className="how-point">
            <span className="chip"><Icon name={icon} size={20} /></span>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        ))}
      </div>

      <section className="panel how-kinds" aria-labelledby="kinds-title">
        <h2 id="kinds-title">Phases, tasks and ideas</h2>
        <div className="how-points">
          {[
            ['plan', 'A phase', 'A goal with a finish date, like “Launch beta by 23 Dec”. Every phase has a deadline.'],
            ['tasks', 'A task', 'One piece of work inside a phase, with one owner. A date is optional.'],
            ['ideas', 'An idea', 'Something the team might do later: no phase, owner or date. Back it with a 👍; a lead turns the best into tasks.'],
          ].map(([icon, title, text]) => (
            <div key={title} className="how-point">
              <span className="chip"><Icon name={icon} size={20} /></span>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="panel how-say" aria-labelledby="say-title">
        <h2 id="say-title">Things you can just say</h2>
        <p className="panel-note">Or put it your own way. Claude knows what you mean. Tap one to copy it.</p>
        <div className="say-chips">
          {says.map((s) => (
            <button key={s} type="button" className="say-chip" onClick={() => { void navigator.clipboard?.writeText(s); c.copied(s); }}>“{s}”</button>
          ))}
        </div>
      </section>

      <div className="how-next">
        <button type="button" className="btn" onClick={c.startTour}>Show me around the dashboard</button>
        <button type="button" className="btn-quiet" onClick={() => c.go('overview')}>Go to Overview</button>
        {hidden && <button type="button" className="btn-quiet" onClick={() => { showSetup(repoKey); c.go('overview'); }}>Show Get set up again</button>}
      </div>
      <p className="how-keys">On a keyboard, press <kbd>?</kbd> for shortcuts. Something broken? <a href="https://github.com/Musaburke/crew/issues/new" target="_blank" rel="noreferrer">Report a problem</a>.</p>
    </>
  );
}

/** Two Claudes and crew between them. An update leaves one side, travels the line, and lands on the other.
 * Still on reduced motion, paused off screen and on a hidden tab. */
function Relay({ names, colours, beats }: { names: [string, string]; colours: [string, string]; beats: Beat[] }) {
  const [i, setI] = useState(0);
  const [phase, setPhase] = useState<'leave' | 'travel' | 'land'>('land');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let visible = true, timer = 0, step = 0;
    const order: ('leave' | 'travel' | 'land')[] = ['leave', 'travel', 'land'];
    const waits = { leave: 900, travel: 1500, land: 2600 };
    const tick = () => {
      if (!visible || document.hidden) return;
      const p = order[step % 3];
      if (p === 'leave' && step > 0) setI((n) => (n + 1) % beats.length);
      setPhase(p);
      step++;
      timer = window.setTimeout(tick, waits[p]);
    };
    const resume = () => { clearTimeout(timer); if (visible && !document.hidden) timer = window.setTimeout(tick, 400); };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; resume(); });
    if (box.current) io.observe(box.current);
    document.addEventListener('visibilitychange', resume);
    return () => { clearTimeout(timer); io.disconnect(); document.removeEventListener('visibilitychange', resume); };
  }, [beats.length]);

  const b = beats[i];
  const to = b.from === 0 ? 1 : 0;
  return (
    <div ref={box} className={`relay is-${phase} from-${b.from}`} role="img" aria-label={`${names[0]}'s Claude and ${names[1]}'s Claude, connected through crew. When one starts a task or changes a file, the other hears about it.`}>
      {[0, 1].map((side) => (
        <div key={side} className={`relay-card glass side-${side}`} style={{ ['--c' as string]: colours[side] }}>
          <span className="light" />
          <b>{names[side]}’s Claude</b>
          {/* One line each: what this side did, or what it just heard, else what it is quietly getting on with. */}
          <span className="relay-slot">
            <span className={`relay-line did${side === b.from ? ' on' : ''}`}>{b.did}</span>
            <span className={`relay-line heard${side === to && phase === 'land' ? ' on' : ''}`}>{b.heard}</span>
            <span className={`relay-line idle${side === to && phase !== 'land' ? ' on' : ''}`}>{side === 0 ? 'Heads down on #9' : 'Heads down on #12'}</span>
          </span>
        </div>
      ))}
      <div className="relay-track" aria-hidden="true">
        <span className="relay-hub">crew</span>
        <span className="relay-dot" style={{ ['--c' as string]: colours[b.from] }} />
      </div>
    </div>
  );
}
