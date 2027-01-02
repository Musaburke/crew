// Team settings, saved in crew.json. Leads change them; everyone else sees them with a lock. The page only offers
// the change: the server runs the same lead check again on crew.json as GitHub has it, and writes nothing else.
import { useEffect, useState } from 'react';
import { Select } from './fields';
import { Icon } from './Icons';
import { andList, CHECK_RULES, REVIEW_MODES, STALE_MAX, type CheckRule, type ReviewMode, type Settings as S } from './logic';
import type { Ctx } from './pages';
import { PageHead, PanelHead, repoUrl } from './shared';

const CHECKS: Record<CheckRule, [string, string]> = {
  issue: ['Linked task', 'Every pull request says which task it is for (Closes #12).'],
  area: ['Stay in your area', 'Every pull request has an area label, so the team sees what it touches.'],
  shared: ['Shared files need everyone’s OK', 'Changes to shared files (crew.json and the like) are labelled area:shared, so the whole team looks.'],
  secrets: ['No secrets', 'Pull requests can’t add keys, passwords or tokens.'],
  tests: ['Tests pass', 'The team’s test command passes before merging.'],
};
const REVIEWS: Record<ReviewMode, [string, string]> = {
  off: ['Off', 'Nobody has to approve. The author merges their own work, and nothing is flagged as merged without review. Right for a team of one.'],
  teammate: ['A teammate', 'Someone else on the team approves before a pull request merges.'],
  lead: ['A lead', 'A lead approves before a pull request merges.'],
};
const same = (a: S, b: S) => a.staleDays === b.staleDays && a.review === b.review && CHECK_RULES.every((k) => a.checks[k] === b.checks[k]);

export function Settings(c: Ctx) {
  const saved = c.data.settings;
  const lead = c.actor.role === 'lead' && c.data.team.some((p) => p.login === c.actor.login);
  const [draft, setDraft] = useState<S | null>(null);
  const [error, setError] = useState('');
  // Once the saved settings match the draft (saved, or a teammate made the same change), the draft is done.
  useEffect(() => { if (draft && saved && same(draft, saved)) setDraft(null); }, [draft, saved]);
  const leads = c.data.team.filter((p) => p.role === 'lead').map((p) => p.name);
  const head = <PageHead icon="settings" title="Settings" desc="How crew works for this team. Saved in crew.json, so every change is a commit everyone can see." />;
  if (!saved) return <>{head}<section className="panel"><p className="setting-muted">This repo has no crew.json yet. Ask Claude to set crew up, then the team’s settings show here.</p></section></>;
  const now = draft || saved;
  const dirty = Boolean(draft && !same(draft, saved));
  const edit = (next: S) => { setError(''); setDraft(next); };
  const save = () => {
    if (!draft) return;
    const err = c.act({ name: 'setSettings', settings: draft, base: saved });
    if (err) setError(err);
  };
  const branchOn = c.data.deleteBranchOnMerge;
  return (
    <>
      {head}
      {!lead && <p className="settings-lock" role="note"><Icon name="lock" size={16} />Only a lead can change these{leads.length ? `. Ask ${andList(leads)}.` : '.'}</p>}

      <section className="panel" aria-labelledby="set-branches">
        <PanelHead id="set-branches" title="Branches" />
        <div className="setting">
          <div className="setting-words">
            <h3>Delete a branch once it’s merged</h3>
            <p>GitHub removes a pull request’s branch when it merges, so old branches don’t pile up. Only a repo admin can switch this, on GitHub. crew never asks for admin access.</p>
          </div>
          <div className="setting-control">
            <span className={`setting-state ${branchOn ? 'on' : branchOn === false ? 'off' : ''}`}>{branchOn ? 'On' : branchOn === false ? 'Off' : 'Unknown'}</span>
            <a className="btn-quiet small" href={`${repoUrl()}/settings#merge-button-settings`} target="_blank" rel="noreferrer"><Icon name="github" size={16} />Change on GitHub</a>
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="set-review">
        <PanelHead id="set-review" title="Review before merging" />
        <div className="setting">
          <div className="setting-words">
            <h3>Who has to approve a pull request</h3>
            <p>{REVIEWS[now.review][1]}</p>
          </div>
          <div className="setting-control">
            {lead
              ? <Select<ReviewMode> label="Who has to approve a pull request before it merges" value={now.review} options={REVIEW_MODES.map((m) => ({ value: m, label: REVIEWS[m][0] }))} onChange={(review) => edit({ ...now, review })} />
              : <span className="setting-state">{REVIEWS[now.review][0]}</span>}
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="set-stale">
        <PanelHead id="set-stale" title="Stale work" />
        <div className="setting">
          <div className="setting-words">
            <h3>Work counts as stale after</h3>
            <p>A task in progress with no push for this long shows as stale, so the team can check in.</p>
          </div>
          <div className="setting-control">
            <label className="days">
              <input type="number" min={1} max={STALE_MAX} step={1} value={now.staleDays} disabled={!lead} aria-label="Days before work counts as stale"
                onChange={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 1 && v <= STALE_MAX) edit({ ...now, staleDays: v }); }} />
              <span>day{now.staleDays === 1 ? '' : 's'}</span>
            </label>
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="set-checks">
        <PanelHead id="set-checks" title="crew check on pull requests" />
        {CHECK_RULES.map((k) => (
          <div className="setting" key={k}>
            <div className="setting-words">
              <h3>{CHECKS[k][0]}</h3>
              <p>{CHECKS[k][1]}</p>
            </div>
            <div className="setting-control">
              <label className="check-label"><input type="checkbox" role="switch" checked={now.checks[k]} disabled={!lead}
                onChange={(e) => edit({ ...now, checks: { ...now.checks, [k]: e.target.checked } })} />{now.checks[k] ? 'On' : 'Off'}</label>
            </div>
          </div>
        ))}
      </section>

      {lead && dirty && (
        <div className="settings-save" role="region" aria-label="Unsaved settings">
          {error && <p className="form-error" role="alert">{error}</p>}
          <span className="setting-muted">{c.live ? 'Saving commits crew.json to GitHub.' : 'In a real repo, saving commits crew.json.'}</span>
          <button type="button" className="btn-quiet small" onClick={() => { setDraft(null); setError(''); }}>Cancel</button>
          <button type="button" className="btn small" onClick={save}>Save settings</button>
        </div>
      )}
    </>
  );
}
