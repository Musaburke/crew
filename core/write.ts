// Doing one dashboard action for real. Read GitHub fresh, check the version the person saw, run the same rule the
// page ran, then make the smallest GitHub change that matches. Nothing is written if any check fails.
import { runAction, taskOf, type ActionInput } from './actions';
import type { Ctx, Task, TaskState } from './logic';
import { marker, writeDue, writeTick } from './markers';
import { BOARD_LABEL, membersOf, readSnapshot, type Raw } from './snapshot';
import type { Snapshot } from './types';
import { GitHubError, type GitHub, type Repo } from './gh';

/** ok: what happened, plus the issue's new version (for an undo) and the id of a new note (so it can be taken back). */
export type Outcome = { ok: true; activity: string; warning?: string; number?: number; updatedAt?: string; id?: string } | { ok: false; error: string };
/** A snapshot the host read moments ago. Under 10 s old, it is used for the rule check instead of reading all of
 * GitHub again; a task's own version is still read fresh (one small call) before anything is written. */
export interface Cached { snap: Snapshot; raw: Raw; at: number }

const STATE_LABEL: Partial<Record<TaskState, string>> = { doing: 'doing', paused: 'paused', review: 'crew:review' };
const ALL_STATE_LABELS = ['doing', 'paused', 'crew:review'];
/** People's text can't carry markers of its own: an HTML comment opener is shown, not hidden. */
const safeText = (s: string) => s.replace(/<!--/g, '&lt;!--').replace(/-->/g, '--&gt;');
const PIN = 'mutation PinBoard($id: ID!) { pinIssue(input: {issueId: $id}) { issue { number } } }';

export async function perform(gh: GitHub, repo: Repo, a: ActionInput, opts: { base?: string; confirmed?: boolean; now?: number; cached?: Cached | null } = {}): Promise<Outcome> {
  const t0 = opts.now ?? Date.now();
  const recent = opts.cached && t0 - opts.cached.at < 10000 ? opts.cached : null;
  let { snap, raw } = recent || (await readSnapshot(gh, repo, opts.now));
  const n = taskOf(a);
  // The issue exactly as GitHub has it now. With a recent snapshot, one small read says whether it is still current.
  let fresh: { body: string; labels: string[]; updatedAt: string } | null = null;
  if (n !== null && recent) {
    let got: any = null;
    try { got = await gh.rest('GET', `issues/${n}`); } catch (e) { if (!(e instanceof GitHubError && e.status === 404)) throw e; }
    if (got && got.updated_at === raw.issues.get(n)?.updatedAt) fresh = { body: got.body || '', labels: (got.labels || []).map((l: any) => (typeof l === 'string' ? l : l.name)), updatedAt: got.updated_at };
    else ({ snap, raw } = await readSnapshot(gh, repo, opts.now));
  }
  if (!raw.config) return { ok: false, error: 'This repo has no crew.json yet, so crew can’t check who may do what.' };
  const members = membersOf(raw.config, raw.admins, new Map(snap.team.map((p) => [p.login.toLowerCase(), p.name])));
  const me = members.find((m) => m.login.toLowerCase() === snap.me.toLowerCase());
  if (!me) return { ok: false, error: `You (${snap.me}) aren’t in this repo’s crew.json. Ask a lead to add you.` };
  const actor = { login: me.login, role: me.role };
  const ctx: Ctx = { today: snap.today, team: members, phases: snap.phases, now: new Date(opts.now ?? Date.now()).toISOString(), branches: snap.branches };

  if (n !== null) {
    const issue = raw.issues.get(n);
    if (!issue) return { ok: false, error: `#${n} isn’t a task in this repo any more.` };
    if (opts.base && opts.base !== issue.updatedAt) return { ok: false, error: `#${n} changed on GitHub since you opened it. Showing the latest now.` };
  }

  const r = runAction(a, { tasks: snap.tasks, notes: snap.notes, phases: snap.phases }, actor, ctx, opts.confirmed);
  if (!r.ok) return { ok: false, error: r.error || r.confirm || 'That change isn’t allowed.' };
  if (r.unchanged) return { ok: true, activity: '' };
  const done = { ok: true as const, activity: r.activity, ...(r.warning ? { warning: r.warning } : {}) };

  switch (a.name) {
    case 'createTask': {
      const body = writeDue('', a.due);
      const made = await gh.rest('POST', 'issues', { title: r.value.tasks.at(-1)!.title, body, assignees: a.assignee ? [a.assignee] : [], ...(a.phase ? { milestone: a.phase } : {}) });
      return { ...done, activity: `added #${made.number} ${made.title}`, number: made.number };
    }
    case 'createPhase': {
      const p = r.value.phases.at(-1)!;
      await gh.rest('POST', 'milestones', { title: p.title, due_on: `${p.due}T12:00:00Z`, description: p.goal });
      return done;
    }
    case 'postNote': {
      const board = await ensureBoard(gh, snap.board);
      const note = r.value.notes[0];
      const text = [note.title, note.text].filter(Boolean).join('\n');
      // A note to one person starts with @login, so GitHub notifies them. Notes to everyone mention nobody.
      const ping = note.to !== 'all' ? `@${note.to} ` : '';
      const made = await gh.rest('POST', `issues/${board}/comments`, { body: `${marker('note', { kind: 'note', to: note.to, about: note.about, reply: note.replyTo })}\n${ping}${safeText(text)}` });
      return { ...done, id: String(made.id) };
    }
    case 'deleteNote': {
      const note = snap.notes.find((x) => x.id === a.id)!;
      // The note becomes a placeholder: replies keep their thread, History keeps "X deleted a note".
      await gh.rest('PATCH', `issues/comments/${a.id}`, { body: `${marker('note', { kind: note.kind, to: note.to, about: note.about, reply: note.replyTo, deleted: 1 })}\nDeleted.` });
      return done;
    }
    case 'markRead': {
      if (a.read) await gh.rest('POST', `issues/comments/${a.id}/reactions`, { content: 'eyes' });
      else {
        // Only ever the signed-in person's own reaction.
        const mine = raw.reactions.get(a.id)?.get(snap.me.toLowerCase());
        if (mine) await gh.rest('DELETE', `issues/comments/${a.id}/reactions/${mine}`);
      }
      return done;
    }
    case 'setProfile': {
      const board = await ensureBoard(gh, snap.board);
      const p = { name: a.display.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(), colour: a.colour || undefined };
      const body = `${marker('profile', p)}\n${safeText(p.name)}’s crew profile.`;
      const mine = raw.profiles.get(snap.me.toLowerCase());
      if (mine) await gh.rest('PATCH', `issues/comments/${mine}`, { body });
      else await gh.rest('POST', `issues/${board}/comments`, { body });
      return done;
    }
    default: {
      const before = snap.tasks.find((t) => t.number === n)!;
      const after = r.value.tasks.find((t) => t.number === n)!;
      const known = raw.issues.get(n!)!;
      const issue = fresh ? { ...known, ...fresh } : known;
      // Comments first: a request or its answer is the record of what happened.
      const reason = a.name === 'respond' && !a.accept ? after.declined?.reason || '' : '';
      if (a.name === 'respond') await gh.rest('POST', `issues/${n}/comments`, { body: `${marker('answer', { v: a.accept ? 'accept' : 'decline', reason })}\n${a.accept ? 'Accepted: taking this over.' : `Said no to taking this over${reason ? `: ${safeText(reason)}` : '.'}`}` });
      if (a.name === 'cancelOffer') await gh.rest('POST', `issues/${n}/comments`, { body: `${marker('cancel')}\nCancelled the request to take this over.` });
      if (after.offer && after.offer.to !== before.offer?.to) {
        const asker = members.find((m) => m.login === after.offer!.from)?.name || after.offer.from;
        await gh.rest('POST', `issues/${n}/comments`, { body: `${marker('offer', { to: '@' + after.offer.to, from: '@' + after.offer.from })}\n@${after.offer.to}, ${asker} asked you to take over this task. Answer in the crew dashboard; it stays theirs until you accept.` });
      }
      const patch = issuePatch(before, after, issue);
      if (a.name === 'tick') {
        const body = writeTick(issue.body, a.index, a.done);
        if (body === null) return { ok: false, error: `#${n}’s checklist changed on GitHub since you opened it. Showing the latest now.` };
        patch.body = body;
      }
      if (!Object.keys(patch).length) return done;
      const saved = await gh.rest('PATCH', `issues/${n}`, patch);
      return { ...done, ...(saved?.updated_at ? { updatedAt: saved.updated_at } : {}) };
    }
  }
}

/** The crew board's number, making and pinning it first if the team has none yet. */
async function ensureBoard(gh: GitHub, board: number | null): Promise<number> {
  if (board) return board;
  const made = await gh.rest('POST', 'issues', { title: 'crew board', labels: [BOARD_LABEL], body: `${marker('board')}\nThe team's notes from the crew dashboard live here as comments. Leave this issue open.` });
  try { await gh.graphql(PIN, { id: made.node_id }); } catch { /* pinning is a nicety; the board works unpinned */ }
  return made.number;
}

/** The fields of one issue that a change touched, and nothing else. Assignees are an exact list, never added to. */
export function issuePatch(before: Task, after: Task, issue: { body: string; labels: string[] }): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (after.assignee !== before.assignee) patch.assignees = after.assignee ? [after.assignee] : [];
  if (after.state !== before.state) {
    const keep = issue.labels.filter((l) => !ALL_STATE_LABELS.includes(l));
    const add = STATE_LABEL[after.state];
    patch.labels = add ? [...keep, add] : keep;
    if (after.state === 'done') patch.state = 'closed';
    if (before.state === 'done') patch.state = 'open';
  }
  if (after.due !== before.due) patch.body = writeDue(issue.body, after.due);
  if (after.phase !== before.phase) patch.milestone = after.phase || null;
  return patch;
}
