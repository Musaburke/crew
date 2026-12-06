// Doing one dashboard action for real. Read GitHub fresh, check the version the person saw, run the same rule the
// page ran, then make the smallest GitHub change that matches. Nothing is written if any check fails.
import { runAction, type ActionInput } from './actions';
import type { Ctx, Task, TaskState } from './logic';
import { marker, writeDue } from './markers';
import { BOARD_LABEL, membersOf, readSnapshot } from './snapshot';
import type { GitHub, Repo } from './gh';

export type Outcome = { ok: true; activity: string; warning?: string; number?: number } | { ok: false; error: string };

const STATE_LABEL: Partial<Record<TaskState, string>> = { doing: 'doing', paused: 'paused', review: 'crew:review' };
const ALL_STATE_LABELS = ['doing', 'paused', 'crew:review'];
/** People's text can't carry markers of its own: an HTML comment opener is shown, not hidden. */
const safeText = (s: string) => s.replace(/<!--/g, '&lt;!--').replace(/-->/g, '--&gt;');
const PIN = 'mutation PinBoard($id: ID!) { pinIssue(input: {issueId: $id}) { issue { number } } }';

export async function perform(gh: GitHub, repo: Repo, a: ActionInput, opts: { base?: string; confirmed?: boolean; now?: number } = {}): Promise<Outcome> {
  const { snap, raw } = await readSnapshot(gh, repo, opts.now);
  if (!raw.config) return { ok: false, error: 'This repo has no crew.json yet, so crew can’t check who may do what.' };
  const members = membersOf(raw.config);
  const me = members.find((m) => m.login.toLowerCase() === snap.me.toLowerCase());
  if (!me) return { ok: false, error: `You (${snap.me}) aren’t in this repo’s crew.json. Ask a lead to add you.` };
  const actor = { login: me.login, role: me.role };
  const ctx: Ctx = { today: snap.today, team: members, phases: snap.phases, now: new Date(opts.now ?? Date.now()).toISOString(), branches: snap.branches };

  const n = 'n' in a ? a.n : null;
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
      let board = snap.board;
      if (!board) {
        const made = await gh.rest('POST', 'issues', { title: 'crew board', labels: [BOARD_LABEL], body: `${marker('board')}\nThe team's notes from the crew dashboard live here as comments. Leave this issue open.` });
        board = made.number;
        try { await gh.graphql(PIN, { id: made.node_id }); } catch { /* pinning is a nicety; the board works unpinned */ }
      }
      const note = r.value.notes[0];
      const text = [note.title, note.text].filter(Boolean).join('\n');
      await gh.rest('POST', `issues/${board}/comments`, { body: `${marker('note', { kind: 'note', to: a.to, about: a.about })}\n${safeText(text)}` });
      return done;
    }
    default: {
      const before = snap.tasks.find((t) => t.number === n)!;
      const after = r.value.tasks.find((t) => t.number === n)!;
      const issue = raw.issues.get(n!)!;
      // Comments first: a request or its answer is the record of what happened.
      if (a.name === 'respond') await gh.rest('POST', `issues/${n}/comments`, { body: `${marker('answer', { v: a.accept ? 'accept' : 'decline' })}\n${a.accept ? 'Accepted: taking this over.' : 'Said no to taking this over.'}` });
      if (a.name === 'cancelOffer') await gh.rest('POST', `issues/${n}/comments`, { body: `${marker('cancel')}\nCancelled the request to take this over.` });
      if (after.offer && after.offer.to !== before.offer?.to) {
        const asker = members.find((m) => m.login === after.offer!.from)?.name || after.offer.from;
        await gh.rest('POST', `issues/${n}/comments`, { body: `${marker('offer', { to: '@' + after.offer.to, from: '@' + after.offer.from })}\n@${after.offer.to}, ${asker} asked you to take over this task. Answer in the crew dashboard; it stays theirs until you accept.` });
      }
      const patch = issuePatch(before, after, issue);
      if (Object.keys(patch).length) await gh.rest('PATCH', `issues/${n}`, patch);
      return done;
    }
  }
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
