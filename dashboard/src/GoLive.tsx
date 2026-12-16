// Go live: crew's own repo only, leads only. Puts a new crew version live for every team. The page only offers it;
// the server checks the repo, the lead, the version and main's checks again on fresh GitHub data before anything.
import { useEffect, useRef, useState } from 'react';
import { sendAction } from './api';
import { Icon } from './Icons';
import { newer, parseVersion, suggestVersion, type Release } from './logic';
import { ModalCard, type Ctx } from './pages';
import { repoUrl } from './shared';

const CHECKS: Record<Release['mainChecks'], string> = { passing: 'main’s checks pass (every OS).', running: 'main’s checks are still running.', failing: 'main’s checks are failing: fix them before going live.', none: 'main has no checks yet.' };

export function GoLive({ c, release }: { c: Ctx; release: Release }) {
  const [open, setOpen] = useState(false);
  const ready = newer(release.mainVersion, release.lastTag);
  if (c.actor.role !== 'lead' || (!release.waiting && !ready)) return null;
  const n = release.waiting;
  return (
    <section className="golive-band" aria-label="Go live">
      <span className="golive-words">
        <b>{ready ? `v${release.mainVersion} is ready to go live` : `${n} change${n === 1 ? '' : 's'} waiting to go live`}</b>
        <span>{release.lastTag ? `Everyone is on ${release.lastTag}.` : 'No release yet.'} Only you can see this: it is for crew itself.</span>
      </span>
      <button type="button" className="btn small" onClick={() => setOpen(true)}>Go live</button>
      {open && <GoLiveCard c={c} release={release} onClose={() => setOpen(false)} />}
    </section>
  );
}

type Phase = 'idle' | 'pr' | 'merge' | 'publish' | 'done';
const STEPS: { id: Exclude<Phase, 'idle' | 'done'>; text: string }[] = [
  { id: 'pr', text: 'Open the version pull request' },
  { id: 'merge', text: 'Merge it once its checks pass' },
  { id: 'publish', text: 'Publish once main’s checks pass' },
];
const POLL_MS = 10000;
const MAX_WAIT_MS = 45 * 60 * 1000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The open page drives the three steps after one confirmation. Every step asks the server, which checks everything again
 * on GitHub's fresh copy, so closing the page loses nothing: pressing Go live again picks up where GitHub says it is. */
async function drive(v: string, bumped: boolean, step: (p: Phase, note?: string) => void, alive: () => boolean): Promise<string | null> {
  const wait = async <T extends { ok: boolean; wait?: boolean; error?: string }>(label: Phase, run: () => Promise<T>): Promise<T | string> => {
    const t0 = Date.now();
    for (;;) {
      const out = await run();
      if (!alive()) return 'stopped';
      if (out.ok) return out;
      if (!out.wait) return out.error || 'GitHub didn’t take that.';
      if (Date.now() - t0 > MAX_WAIT_MS) return 'Still waiting after 45 minutes. Nothing was lost: press Go live again to carry on from here.';
      step(label, out.error);
      await sleep(POLL_MS);
      if (!alive()) return 'stopped';
    }
  };
  if (bumped) {
    step('pr');
    const opened = await sendAction({ name: 'goLive', version: v }, true);
    if (!alive()) return 'stopped';
    if (!opened.ok) return opened.error || 'GitHub didn’t take that.';
    step('merge');
    const merged = await wait('merge', () => sendAction({ name: 'mergeRelease', pr: opened.number || 0 }, true));
    if (typeof merged === 'string') return merged;
  }
  step('publish');
  const live = await wait('publish', () => sendAction({ name: 'goLive', version: v, only: 'publish' }, true));
  if (typeof live === 'string') return live;
  return null;
}

function GoLiveCard({ c, release, onClose }: { c: Ctx; release: Release; onClose: () => void }) {
  const [version, setVersion] = useState(() => suggestVersion(release));
  const [error, setError] = useState('');
  const v = version.replace(/^v/, '').trim();
  const valid = Boolean(parseVersion(v)) && newer(v, release.lastTag);
  const bump = valid && v !== release.mainVersion;
  const base = parseVersion(release.lastTag || '') || parseVersion(release.mainVersion) || [0, 0, 0];
  const fixOnly = `${base[0]}.${base[1]}.${base[2] + 1}`, anyNew = `${base[0]}.${base[1] + 1}.0`;
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState('');
  const running = phase !== 'idle' && phase !== 'done';
  const on = useRef(true);
  useEffect(() => () => { on.current = false; }, []);
  const submit = () => {
    if (running) return;
    setError(''); setPhase(bump ? 'pr' : 'publish');
    drive(v, bump, (p, n) => { setPhase(p); setNote(n || ''); }, () => on.current).then((err) => {
      if (!on.current) return;
      if (err) { setError(err); setPhase('idle'); } else setPhase('done');
    }).catch((e: Error) => { if (on.current) { setError(e.message); setPhase('idle'); } });
  };
  return (
    <ModalCard id="golive-title" title="Go live" required={false} className="golive-card" onClose={onClose} onSubmit={(e) => { e.preventDefault(); submit(); }}
      actions={<>
        <button type="button" className="btn-quiet small" onClick={onClose}>{phase === 'done' ? 'Close' : running ? 'Close (it carries on only while this page is open)' : 'Cancel'}</button>
        {phase !== 'done' && <button type="submit" className="btn small danger" disabled={!valid || running}>{running ? 'Going live…' : `Go live with v${v}`}</button>}
      </>}>
      <label className="golive-version">
        <span>Version</span>
        <input className="text-field" value={version} onChange={(e) => { setVersion(e.target.value); setError(''); }} aria-describedby="golive-hint" spellCheck={false} />
      </label>
      <p id="golive-hint" className="task-card-note">
        {!parseVersion(v) ? 'Three numbers, like 1.7.0.' : !valid ? `Pick a version newer than ${release.lastTag}.`
          : bump ? `One confirmation does it all: this opens a pull request that sets the version to ${v}, merges it once its checks pass, then publishes once main’s checks pass. Keep this page open; if you close it, press Go live again and it carries on from where GitHub is.` : `main is on ${v}: this publishes it.`}
        {' '}Suggested from what changed: a fix only is {fixOnly}, anything new is {anyNew}.
      </p>
      <div>
        <p className="golive-sub">{release.waiting} change{release.waiting === 1 ? '' : 's'} since {release.lastTag || 'the start'}</p>
        {release.changes.length ? (
          <ul className="golive-changes">{release.changes.slice(0, 12).map((p) => <li key={p.number}><a href={`${repoUrl()}/pull/${p.number}`} target="_blank" rel="noreferrer">#{p.number}</a> {p.title}</li>)}</ul>
        ) : <p className="task-card-note">No merged pull requests listed (only the last 20 are read).</p>}
      </div>
      <p className={`golive-checks ${release.mainChecks}`}>{CHECKS[release.mainChecks]}</p>
      <div className="golive-warn" role="note">
        <Icon name="alert" size={18} />
        <span>Going live updates <b>every team’s</b> crew in Claude Code within the hour and redeploys the hosted dashboard. A release can’t be taken back: a mistake needs a newer version. Nothing happens until you confirm.</span>
      </div>
      {phase !== 'idle' && (
        <ol className="golive-steps" aria-label="Progress" aria-live="polite">
          {(bump ? STEPS : STEPS.slice(2)).map((st) => {
            const order = ['pr', 'merge', 'publish', 'done'];
            const state = phase === 'done' || order.indexOf(st.id) < order.indexOf(phase) ? 'done' : st.id === phase ? 'now' : 'next';
            return <li key={st.id} className={`golive-step ${state}`} data-state={state}>{state === 'done' ? '✓ ' : state === 'now' ? '… ' : ''}{st.text}{state === 'now' && note ? ` — ${note}` : ''}</li>;
          })}
        </ol>
      )}
      {phase === 'done' && <p className="golive-checks passing" role="status">v{v} is live. Every team’s crew updates within the hour, and the hosted dashboard deploys from the release.</p>}
      {error && <p className="form-error" role="alert">{error} Nothing further was published.</p>}
    </ModalCard>
  );
}
