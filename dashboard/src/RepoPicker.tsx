import { useEffect, useRef, useState, type FormEvent } from 'react';
import { currentRepo, loadRemovePlan, loadRepos, sendRemove, type Repos } from './api';
import type { RemovePlan, RemoveResult } from '../../core/remove';
import { Backdrop, Logo, savedLook } from './shared';
import { useModal } from './useModal';

type Repo = Repos['repos'][number];
const fullName = (r: Repo) => `${r.owner}/${r.name}`;
const hiddenKey = (login: string) => `crew:hidden:${login.toLowerCase()}`;
function readHidden(login: string): string[] {
  try { const v = JSON.parse(localStorage.getItem(hiddenKey(login)) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
}

/** Hosted page: choose which repo to open. Only repos the crew App is installed on, that this person can see. */
export function RepoPicker() {
  const [data, setData] = useState<Repos | null>(null);
  const [error, setError] = useState('');
  const [hidden, setHiddenState] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [removing, setRemoving] = useState<Repo | null>(null);
  useEffect(() => { loadRepos().then((d) => { setData(d); setHiddenState(readHidden(d.login)); }).catch((e: Error) => setError(e.message)); }, []);
  // A row that leaves the list takes the keyboard's place with it: go to the row now in its spot.
  const main = useRef<HTMLElement>(null);
  const gone = useRef(-1);
  useEffect(() => {
    if (gone.current < 0 || removing) return;
    const rows = main.current?.querySelectorAll<HTMLElement>('.repo-actions button:first-child') || [];
    if (document.activeElement === document.body) (rows[Math.min(gone.current, rows.length - 1)] || main.current?.querySelector<HTMLElement>('.repo-hidden button'))?.focus();
    gone.current = -1;
  }, [hidden, removing]);
  const now = currentRepo();
  // Hiding is only about this screen, for this person, on this device: nothing on GitHub changes.
  const setHidden = (repo: string, hide: boolean) => {
    gone.current = [...shown, ...tucked].findIndex((r) => fullName(r) === repo);
    setHiddenState((was) => {
      const next = hide ? [...was.filter((x) => x !== repo), repo] : was.filter((x) => x !== repo);
      localStorage.setItem(hiddenKey(data!.login), JSON.stringify(next));
      if (!next.length) setShowHidden(false); // the list closes with its last repo, so it opens closed next time
      return next;
    });
  };
  const shown = data?.repos.filter((r) => !hidden.includes(fullName(r))) || [];
  const tucked = data?.repos.filter((r) => hidden.includes(fullName(r))) || [];
  const link = (r: Repo) => <a href={`/app?repo=${encodeURIComponent(fullName(r))}`} aria-current={fullName(r) === now ? 'true' : undefined}><span className="repo-owner">{r.owner} /</span> <b>{r.name}</b>{r.private && <span className="sample">private</span>}</a>;
  return (
    <>
      <Backdrop look={savedLook()} />
      <main ref={main} className="loading repo-pick" aria-live="polite">
        <Logo size={34} />
        {error ? <><h1>Couldn’t load your repos</h1><p>{error}</p><button type="button" className="btn small" onClick={() => location.reload()}>Try again</button></>
          : !data ? <p>Finding your repos…</p>
          : <>
            <h1>{data.repos.length ? 'Pick a repo' : 'No repos yet'}</h1>
            <p>{data.repos.length ? `Signed in as ${data.login}. These are the repos crew is installed on that you can see.` : `Signed in as ${data.login}. A repo admin installs crew on the team’s repo once; then it shows here for everyone on it.`}</p>
            {shown.length > 0 && (
              <ul className="repo-list">
                {shown.map((r) => (
                  <li key={fullName(r)}>
                    {link(r)}
                    <span className="repo-actions">
                      <button type="button" className="btn-quiet small" aria-label={`Hide ${fullName(r)}`} onClick={() => setHidden(fullName(r), true)}>Hide</button>
                      <button type="button" className="btn-quiet small" aria-label={`Remove ${fullName(r)}`} onClick={() => setRemoving(r)}>Remove</button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {tucked.length > 0 && (
              <div className="repo-hidden">
                <button type="button" className="btn-quiet small" aria-expanded={showHidden} onClick={() => setShowHidden(!showHidden)}>{showHidden ? 'Close hidden' : `Hidden (${tucked.length})`}</button>
                {showHidden && (
                  <ul className="repo-list">
                    {tucked.map((r) => <li key={fullName(r)}>{link(r)}<span className="repo-actions"><button type="button" className="btn-quiet small" aria-label={`Show ${fullName(r)} again`} onClick={() => setHidden(fullName(r), false)}>Unhide</button></span></li>)}
                  </ul>
                )}
              </div>
            )}
            <div className="loading-actions">
              <a className={data.repos.length ? 'btn-quiet small' : 'btn small'} href={data.install}>Install crew on a repo</a>
            </div>
          </>}
      </main>
      {removing && <RemoveDialog repo={removing} onClose={() => setRemoving(null)} onLeft={() => setHidden(fullName(removing), true)} />}
    </>
  );
}

/** One box, worded for what GitHub says this person may do: delete crew, leave the team, or come back. */
function RemoveDialog({ repo, onClose, onLeft }: { repo: Repo; onClose: () => void; onLeft: () => void }) {
  const full = fullName(repo);
  const [plan, setPlan] = useState<RemovePlan | null>(null);
  const [error, setError] = useState('');
  const [typed, setTyped] = useState('');
  const [extras, setExtras] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Extract<RemoveResult, { ok: true }> | null>(null);
  const ref = useModal<HTMLDivElement>(true);
  useEffect(() => { loadRemovePlan(full).then(setPlan).catch((e: Error) => setError(e.message)); }, [full]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);
  const mode = plan?.mode;
  const ready = mode === 'leave' || mode === 'rejoin' || (mode === 'delete' && typed.trim().toLowerCase() === repo.name.toLowerCase());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true); setError('');
    try {
      const out = await sendRemove(full, { mode: mode!, confirm: typed.trim(), extras });
      if (!out.ok) setError(out.error);
      else { setDone(out); if (out.mode === 'leave' && !out.pr) onLeft(); }
    } catch (x) { setError((x as Error).message); }
    setBusy(false);
  };
  const title = done ? (done.mode === 'delete' ? 'Pull request opened' : done.pr ? 'Waiting for a merge' : done.mode === 'leave' ? 'You left the team' : 'You’re back on the team')
    : mode === 'delete' ? `Remove crew from ${repo.name}?` : mode === 'leave' ? `Leave ${repo.name}’s crew team?` : mode === 'rejoin' ? `Rejoin ${repo.name}’s crew team?` : `Remove ${repo.name}`;
  return (
    <>
      <div className="modal-scrim blur" onClick={() => !busy && onClose()} />
      <div ref={ref} className={`confirm task-card${mode === 'delete' && !done ? ' danger' : ''}`} role="dialog" aria-modal="true" aria-labelledby="remove-title" tabIndex={-1}>
        <h2 id="remove-title">{title}</h2>
        {done ? (
          <>
            <p>{done.mode === 'delete' ? 'Nothing changes on main until you merge it.' : done.pr ? 'Main is protected, so this is a pull request. It takes effect once merged.' : done.mode === 'leave' ? 'Your login is off the crew team. The repo is now under Hidden on this screen.' : 'You’re on the team again.'}</p>
            {done.kept.length > 0 && <p className="task-card-note">Kept: {done.kept.join(', ')}</p>}
            {done.failed.length > 0 && <p>Delete these by hand: {done.failed.join(', ')}</p>}
            <div className="form-actions">
              {done.url && <a className="btn small" href={done.url} target="_blank" rel="noreferrer">Open pull request #{done.pr}</a>}
              <button type="button" className="btn-quiet small" autoFocus onClick={onClose}>Close</button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} className="repo-remove">
            {!plan && !error && <p>Checking what you can do on GitHub…</p>}
            {plan?.why && <p>{plan.why}</p>}
            {mode === 'leave' && <p>Only you are removed. The team, the board and the repo stay as they are. You can rejoin from this screen.</p>}
            {mode === 'rejoin' && <p>You left this team earlier. This puts you back on it.</p>}
            {mode === 'delete' && (
              <>
                <p>Opens a pull request that deletes crew’s files. Your code stays.</p>
                <label className="repo-extras"><input type="checkbox" checked={extras} onChange={(e) => setExtras(e.target.checked)} /> <span>Also delete board, notes, labels <small>The board and labels go straight away; the notes go in the pull request.</small></span></label>
                <label className="repo-confirm"><span>Type <b>{repo.name}</b> to confirm</span><input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus /></label>
              </>
            )}
            {error && <p role="alert" className="repo-error">{error}</p>}
            <div className="form-actions">
              <button type="button" className="btn-quiet small" onClick={onClose} disabled={busy}>{mode === 'none' ? 'Close' : 'Cancel'}</button>
              {mode && mode !== 'none' && <button type="submit" className="btn small" disabled={!ready || busy}>{busy ? 'Working…' : mode === 'delete' ? 'Remove crew' : mode === 'leave' ? 'Leave team' : 'Rejoin'}</button>}
            </div>
          </form>
        )}
      </div>
    </>
  );
}
