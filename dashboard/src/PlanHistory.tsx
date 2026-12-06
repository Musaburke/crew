import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModal } from './useModal';
import { Avatar, agoWord, nameOf } from './shared';
import { diffLines } from '../../core/diff';
import { loadPlanHistory, loadPlanVersion, type PlanVersion } from './api';
import { demoPlanHistory } from './demo';

/** Every saved version of the written plan, newest first, and what each save changed. Nothing is ever lost:
 * git keeps them all, and a lead can put an old one back (that is a new save, so it can be undone the same way). */
export function PlanHistory({ live, main, lead, current, onRestore, onClose }: {
  live: boolean; main: string; lead: boolean; current: string;
  onRestore: (text: string) => string | null; onClose: () => void;
}) {
  const ref = useModal<HTMLDivElement>(true);
  const [versions, setVersions] = useState<PlanVersion[] | null>(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState(0);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [restoreError, setRestoreError] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [onClose]);

  useEffect(() => {
    if (!live) { setVersions(demoPlanHistory.map((v) => ({ sha: v.sha, by: v.by, at: v.at, message: v.message }))); setTexts(Object.fromEntries(demoPlanHistory.map((v) => [v.sha, v.text]))); return; }
    loadPlanHistory().then(setVersions).catch((e: Error) => setError(e.message));
  }, [live]);

  // The picked version and the one before it (to show what that save changed).
  const want = versions ? [versions[pick]?.sha, versions[pick + 1]?.sha].filter(Boolean) as string[] : [];
  useEffect(() => {
    if (!live) return;
    for (const sha of want) if (texts[sha] === undefined) loadPlanVersion(sha).then((t) => setTexts((x) => ({ ...x, [sha]: t }))).catch((e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, want.join()]);

  const v = versions?.[pick];
  const after = v ? texts[v.sha] : undefined;
  const prevSha = versions?.[pick + 1]?.sha;
  const before = prevSha ? texts[prevSha] : '';
  const ready = after !== undefined && before !== undefined;
  const lines = ready ? diffLines(before, after) : [];
  const isCurrent = ready && after.trim() === current.trim();
  const mins = (iso: string) => Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));

  // On body, outside the page: the page behind goes inert while this is open.
  return createPortal(
    <>
      <div className="modal-scrim" onClick={onClose} />
      <div ref={ref} className="task-sheet glass plan-history" role="dialog" aria-modal="true" aria-labelledby="ph-title">
        <div className="sheet-head">
          <h2 id="ph-title">Plan history</h2>
          <button type="button" className="close" onClick={onClose} autoFocus>Close</button>
        </div>
        {error ? <p className="form-error" role="alert">{error}</p>
          : !versions ? <p className="panel-note" aria-live="polite">Loading earlier versions…</p>
          : !versions.length ? <p className="panel-note">No saved versions yet. Each time the plan is saved, a version appears here.</p>
          : (
            <div className="ph-body">
              <ol className="ph-list" aria-label="Versions, newest first">
                {versions.map((x, i) => (
                  <li key={x.sha}>
                    <button type="button" className="ph-item" aria-current={i === pick ? 'true' : undefined} onClick={() => { setPick(i); setRestoreError(''); }}>
                      <Avatar login={x.by} main={main} size={26} />
                      <span><b>{nameOf(x.by)}</b><small>{x.at ? agoWord(mins(x.at)) : ''}{i === 0 ? ' · current' : ''}</small></span>
                    </button>
                  </li>
                ))}
              </ol>
              <section className="ph-diff" aria-label="What this version changed" aria-live="polite">
                {!ready ? <p className="panel-note">Loading this version…</p> : (
                  <>
                    <div className="ph-diff-head">
                      <p>{!prevSha ? 'The first version of the plan.' : lines.some((l) => l.kind !== 'same') ? 'What this save changed.' : 'This save changed spacing only.'}</p>
                      {lead && !isCurrent && <button type="button" className="btn-quiet small" onClick={() => { const e = onRestore(after); if (e) setRestoreError(e); else onClose(); }}>Restore this version</button>}
                    </div>
                    {restoreError && <p className="form-error" role="alert">{restoreError}</p>}
                    <pre className="ph-lines">{lines.map((l, i) => (
                      <span key={i} className={`ph-line ${l.kind}`}><span className="sr-only">{l.kind === 'add' ? 'Added: ' : l.kind === 'del' ? 'Removed: ' : ''}</span>{l.text || ' '}{'\n'}</span>
                    ))}</pre>
                  </>
                )}
              </section>
            </div>
          )}
      </div>
    </>,
    document.body,
  );
}
