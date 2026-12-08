// Go live: crew's own repo only, leads only. Puts a new crew version live for every team. The page only offers it;
// the server checks the repo, the lead, the version and main's checks again on fresh GitHub data before anything.
import { useState } from 'react';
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

function GoLiveCard({ c, release, onClose }: { c: Ctx; release: Release; onClose: () => void }) {
  const [version, setVersion] = useState(() => suggestVersion(release));
  const [error, setError] = useState('');
  const v = version.replace(/^v/, '').trim();
  const valid = Boolean(parseVersion(v)) && newer(v, release.lastTag);
  const bump = valid && v !== release.mainVersion;
  const submit = () => {
    const err = c.act({ name: 'goLive', version: v });
    if (err) setError(err); else onClose();
  };
  return (
    <ModalCard id="golive-title" title="Go live" required={false} className="golive-card" onClose={onClose} onSubmit={(e) => { e.preventDefault(); submit(); }}
      actions={<>
        <button type="button" className="btn-quiet small" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn small danger" disabled={!valid}>{bump ? 'Open the version PR' : `Go live with v${v}`}</button>
      </>}>
      <label className="golive-version">
        <span>Version</span>
        <input className="text-field" value={version} onChange={(e) => { setVersion(e.target.value); setError(''); }} aria-describedby="golive-hint" spellCheck={false} />
      </label>
      <p id="golive-hint" className="task-card-note">
        {!parseVersion(v) ? 'Three numbers, like 1.7.0.' : !valid ? `Pick a version newer than ${release.lastTag}.`
          : bump ? `Step 1 of 2: this opens a pull request that sets the version to ${v}. Merge it, then press Go live again.` : `main is on ${v}: this publishes it.`}
        {' '}Suggested from what changed: a fix only is 1.6.1, anything new is 1.7.0.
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
      {error && <p className="form-error" role="alert">{error}</p>}
    </ModalCard>
  );
}
