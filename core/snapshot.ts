// Reads one repo from GitHub in a single GraphQL call and turns it into what the dashboard shows.
// GitHub is the only store: issues are tasks, milestones are phases, comments with crew markers are notes and
// requests. Who did something is always the GitHub author, never what a marker claims.
import { andList, voidOffers, settingsOf, isCrewRepo, parseVersion, LEVELS, IDEA_LABEL, type Idea, type Release, type HistoryItem, type Member, type Note, type Offer, type Phase, type Task, type TaskState } from './logic';
import { login as bare, readChecklist, readDue, readMarker, readWith, stripChecklist, stripMarkers } from './markers';
import type { Activity, Checks, Clash, Detail, DonePR, OldTask, Person, PR, Snapshot } from './types';
import type { GitHub, Repo } from './gh';

export const PALETTE = ['#8fb8e8', '#9fd0b4', '#d9a6c4', '#e0c08a', '#7fd3d6', '#b8d08f', '#ee9a86', '#cfd6df'];
export const BOARD_LABEL = 'crew:board';
const STATE_LABELS = ['doing', 'paused', 'crew:review'];
const COMMENT = `databaseId body createdAt author { login } editor { login } reactions(content: EYES, first: 20) { nodes { databaseId user { login } } } thumbs: reactions(content: THUMBS_UP, first: 30) { nodes { databaseId user { login } } }`;

export interface CrewConfig {
  mainBranch: string;
  people: { name: string; github: string; area?: string | string[] }[];
  leads?: string[];
  /** Collaborators who took themselves off the crew team: having write access doesn't put them back. */
  left?: string[];
  staleDays: number;
}
/** What the server needs to write safely: each issue exactly as GitHub has it now. */
export interface Raw {
  issues: Map<number, { body: string; labels: string[]; assignees: string[]; milestone: number | null; updatedAt: string; state: 'OPEN' | 'CLOSED'; title: string }>;
  config: CrewConfig | null;
  /** Each note's 👀 reactions: comment id -> lower-case login -> reaction id (to take your own back). */
  reactions: Map<string, Map<string, number>>;
  /** Each note's 👍 reactions, the same shape (to take your own back). */
  thumbs: Map<string, Map<string, number>>;
  /** Each idea's 👍 reactions: issue number -> lower-case login -> reaction id (to take your own back). */
  ideaThumbs: Map<number, Map<string, number>>;
  /** Each person's crew:profile comment on the board: lower-case login -> comment id. */
  profiles: Map<string, string>;
  /** Each person's crew:version comment: lower-case login -> comment id and the version in it. */
  versions: Map<string, { id: string; v: string }>;
  /** The people the repo makes leads: admins and maintainers. */
  admins: Set<string>;
  /** Why there is no config: crew.json is missing, or it is there and can't be read. */
  noConfig?: string;
  /** This person can read the repo on GitHub but not write to it. */
  readOnly: boolean;
}
const BROKEN = 'This repo’s crew.json can’t be read: it isn’t valid JSON, or its people list is missing.';

export const QUERY = `query Snapshot($owner: String!, $name: String!, $crew: Boolean = false) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    viewerPermission
    deleteBranchOnMerge
    collaborators(first: 50) { edges { permission node { login } } }
    board: issues(first: 1, labels: ["crew:board"], states: OPEN) { nodes { number author { login } comments(last: 100) { nodes { ${COMMENT} } } early: comments(first: 100) { nodes { databaseId body author { login } } } } }
    defaultBranchRef { name target { ... on Commit { oid statusCheckRollup { state } history(first: 20) { nodes { messageHeadline committedDate author { user { login } } } } } } }
    crew: object(expression: "HEAD:crew.json") { ... on Blob { text } }
    plan: object(expression: "HEAD:docs/plan.md") { ... on Blob { text } }
    pluginJson: object(expression: "HEAD:plugin/.claude-plugin/plugin.json") @include(if: $crew) { ... on Blob { text } }
    tags: refs(refPrefix: "refs/tags/", first: 1, orderBy: {field: TAG_COMMIT_DATE, direction: DESC}) @include(if: $crew) { nodes {
      name compare(headRef: "main") { aheadBy commits(last: 100) { nodes { messageHeadline } } }
      target { ... on Commit { committedDate } ... on Tag { target { ... on Commit { committedDate } } } }
    } }
    refs(refPrefix: "refs/heads/", first: 100) { nodes { name } }
    milestones(first: 100, states: [OPEN, CLOSED]) { nodes { number title description dueOn state createdAt } }
    issues(first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
      number title body state createdAt updatedAt closedAt
      author { login }
      assignees(first: 10) { nodes { login } }
      labels(first: 20) { nodes { name } }
      milestone { number }
      thumbs: reactions(content: THUMBS_UP, first: 50) { nodes { databaseId user { login } } }
      comments(last: 40) { nodes { ${COMMENT} } }
      timelineItems(last: 20, itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT, MILESTONED_EVENT, CLOSED_EVENT, REOPENED_EVENT, LABELED_EVENT]) { nodes {
        __typename
        ... on AssignedEvent { createdAt actor { login } assignee { ... on User { login } } }
        ... on UnassignedEvent { createdAt actor { login } assignee { ... on User { login } } }
        ... on MilestonedEvent { createdAt actor { login } milestoneTitle }
        ... on ClosedEvent { createdAt actor { login } }
        ... on ReopenedEvent { createdAt actor { login } }
        ... on LabeledEvent { createdAt actor { login } label { name } }
      } }
    } }
    donePrs: pullRequests(first: 20, states: [MERGED, CLOSED], orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
      number title headRefName isCrossRepository merged mergedAt closedAt author { login } mergedBy { login }
    } }
    pullRequests(first: 50, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
      number title isDraft headRefName isCrossRepository body createdAt updatedAt
      author { login }
      reviewDecision
      reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
      files(first: 60) { nodes { path } }
      commits(last: 5) { nodes { commit { messageHeadline committedDate statusCheckRollup { state contexts(first: 20) { nodes {
        __typename ... on CheckRun { name conclusion status } ... on StatusContext { context state }
      } } } } } }
    } }
  }
}`;

// ---------- small helpers ----------
const lower = (s: string | null | undefined) => (s || '').toLowerCase();
const minutesAgo = (iso: string, now: number) => Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
export function agoWords(iso: string, now: number) {
  const m = minutesAgo(iso, now);
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / 1440);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}
/** The issue a branch is for: crew names branches login/12-short-name. */
export const issueOfBranch = (branch: string) => Number(/^[^/]+\/(\d+)-/.exec(branch)?.[1]) || null;
const ownerOfBranch = (branch: string) => /^([^/]+)\/\d+-/.exec(branch)?.[1] || null;
const closes = (body: string) => Number(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i.exec(body || '')?.[1]) || null;

function checksOf(rollup: any): Checks {
  const s = rollup?.state;
  if (!s) return 'passing';
  if (s === 'SUCCESS') return 'passing';
  if (s === 'PENDING' || s === 'EXPECTED') return 'running';
  return 'failing';
}
function checkList(rollup: any): { name: string; state: Checks }[] {
  return (rollup?.contexts?.nodes || []).map((c: any) => {
    if (c.__typename === 'CheckRun') return { name: c.name, state: c.status !== 'COMPLETED' ? 'running' : ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(c.conclusion) ? 'passing' : 'failing' };
    return { name: c.context, state: c.state === 'SUCCESS' ? 'passing' : c.state === 'PENDING' || c.state === 'EXPECTED' ? 'running' : 'failing' };
  });
}

export function parseConfig(text: string | null | undefined): CrewConfig | null {
  if (!text) return null;
  try {
    const c = JSON.parse(text);
    if (!c || !Array.isArray(c.people)) return null;
    const people = c.people.filter((p: any) => p && typeof p.github === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(p.github))
      .map((p: any) => ({ name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 40) : p.github, github: p.github, area: p.area }));
    const leads = Array.isArray(c.leads) ? c.leads.filter((l: unknown) => typeof l === 'string') : undefined;
    const left = Array.isArray(c.left) ? c.left.filter((l: unknown) => typeof l === 'string') : undefined;
    return { mainBranch: typeof c.mainBranch === 'string' ? c.mainBranch : 'main', people: left ? people.filter((p: any) => !left.some((l: string) => l.toLowerCase() === p.github.toLowerCase())) : people, leads, ...(left ? { left } : {}), staleDays: Number(c.staleDays) > 0 ? Number(c.staleDays) : 2 };
  } catch { return null; }
}

/** crew.json's people plus the repo's live collaborators with write access, so someone a lead adds to the repo is on
 * the team at once, with no crew.json change. People in crew.json keep their name and area; new ones show by login.
 * When the whole list could be read (it needs push access, and stops at 50), people no longer on the repo drop out. */
export function withCollaborators(cfg: CrewConfig, collaborators: any): CrewConfig {
  const edges: any[] = collaborators?.edges;
  if (!Array.isArray(edges)) return cfg;
  const writers = edges.filter((e) => ['WRITE', 'MAINTAIN', 'ADMIN'].includes(e?.permission) && typeof e.node?.login === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(e.node.login)).map((e) => e.node.login as string);
  if (!writers.length) return cfg;
  const live = new Set(writers.map(lower));
  const gone = new Set((cfg.left || []).map(lower));
  const whole = edges.length < 50;
  const people = cfg.people.filter((p) => !whole || live.has(lower(p.github)));
  for (const login of writers) if (!gone.has(lower(login)) && !people.some((p) => lower(p.github) === lower(login))) people.push({ name: login, github: login, area: undefined });
  return { ...cfg, people };
}

/** Leads: crew.json's leads list, plus the repo's admins and maintainers. With no list (older setups), everyone on
 * the team is a lead. Names: a person's own profile name on the board wins over crew.json. */
export function membersOf(cfg: CrewConfig, admins: Set<string> = new Set(), names: Map<string, string> = new Map()): Member[] {
  const leads = cfg.leads ? new Set(cfg.leads.map(lower)) : null;
  return cfg.people.map((p) => ({ login: p.github, name: names.get(lower(p.github)) || p.name, role: !leads || leads.has(lower(p.github)) || admins.has(lower(p.github)) ? 'lead' : 'member' }));
}
/** Repo admins and maintainers, lower-case. The viewer's own permission always counts, even when the collaborator
 * list can't be read (it needs push access). */
export function adminsOf(r: any, me: string): Set<string> {
  const out = new Set<string>();
  for (const e of r?.collaborators?.edges || []) if (['ADMIN', 'MAINTAIN'].includes(e?.permission) && e.node?.login) out.add(lower(e.node.login));
  if (['ADMIN', 'MAINTAIN'].includes(r?.viewerPermission)) out.add(lower(me));
  return out;
}

// ---------- the snapshot ----------
/** GitHub puts null in a list for anything it can't show this person (a deleted or hidden item). Taken out everywhere
 * at once: one null in one old issue's history used to stop the whole board from opening. */
function withoutHoles(x: any): any {
  if (Array.isArray(x)) return x.filter((v) => v !== null).map(withoutHoles);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, withoutHoles(v)]));
  return x;
}
export async function readSnapshot(gh: GitHub, repo: Repo, now = Date.now()): Promise<{ snap: Snapshot; raw: Raw }> {
  // crew's own repo also reads what Go live needs (its version and last release); every other repo skips it.
  const data = await gh.graphql(QUERY, { owner: repo.owner, name: repo.name, crew: isCrewRepo(repo.owner, repo.name) });
  return buildSnapshot(data, repo, now);
}

export function buildSnapshot(given: any, repo: Repo, now = Date.now()): { snap: Snapshot; raw: Raw } {
  const data = withoutHoles(given);
  const r = data.repository;
  const me: string = data.viewer.login;
  const today = new Date(now - new Date(now).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const problems: string[] = [];
  const parsed = parseConfig(r.crew?.text);
  const cfg = parsed && withCollaborators(parsed, r.collaborators);
  // crew.json doesn't say which branch is the main one: it is the one GitHub says, which isn't always called main.
  if (cfg && typeof jsonOf(r.crew?.text)?.mainBranch !== 'string' && r.defaultBranchRef?.name) cfg.mainBranch = r.defaultBranchRef.name;
  const noConfig = cfg ? undefined : r.crew?.text?.trim() ? BROKEN : 'This repo has no crew.json yet, so crew can’t check who may do what.';
  const readOnly = r.viewerPermission === 'READ';
  if (!cfg) problems.push(noConfig === BROKEN ? `${BROKEN} Nobody shows as a teammate until it is fixed. Ask Claude to fix crew.json.` : 'This repo has no crew.json on its main branch yet, so nobody shows as a teammate. Ask Claude to set up crew.');
  const inCfg = (l: string | null | undefined) => Boolean(l && cfg?.people.some((p) => lower(p.github) === lower(l)));
  // The crew board: the oldest open issue labelled crew:board. Notes and profiles live in its comments, and only a
  // teammate's count. Whoever opened it may have left the team since: the board stays (adding a label needs access).
  const boardIssue = r.board?.nodes?.[0] || null;
  const boardComments: any[] = boardIssue?.comments?.nodes || [];
  // Names, colours and versions are often set in a team's first days: the board's first 100 comments are looked through
  // for those as well, so they don't vanish once 100 notes have come after them. Older first: the latest one wins.
  const standing: any[] = [...(boardIssue?.early?.nodes || []), ...boardComments];
  // Profiles: each person's latest crew:profile comment (written by them) sets their name and colour.
  const profileOf = new Map<string, { id: string; name: string; colour: string }>();
  for (const c of standing) {
    const m = readMarker(c.body);
    if (m?.kind !== 'profile' || !inCfg(c.author?.login)) continue;
    const name = String(m.attrs.name || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 40);
    profileOf.set(lower(c.author.login), { id: String(c.databaseId), name, colour: /^#[0-9a-f]{6}$/i.test(m.attrs.colour || '') ? m.attrs.colour.toLowerCase() : '' });
  }
  // Versions: each person's latest crew:version comment, written by their own crew.
  const versionOf = new Map<string, { id: string; v: string }>();
  for (const c of standing) {
    const m = readMarker(c.body);
    if (m?.kind === 'version' && inCfg(c.author?.login) && parseVersion(m.attrs.v || '')) versionOf.set(lower(c.author.login), { id: String(c.databaseId), v: m.attrs.v });
  }
  const admins = adminsOf(r, me);
  const members = cfg ? membersOf(cfg, admins, new Map([...profileOf].filter(([, p]) => p.name).map(([k, p]) => [k, p.name]))) : [];
  const team = new Map(members.map((m) => [lower(m.login), m]));
  const canon = (l: string | null | undefined) => (l ? team.get(lower(l))?.login || l : null);
  const isTeam = (l: string | null | undefined) => Boolean(l && team.has(lower(l)));
  const isLead = (l: string | null | undefined) => Boolean(l && team.get(lower(l))?.role === 'lead');
  if (cfg && !isTeam(me)) problems.push(`You (${me}) aren't in this repo's crew.json, so you can look but not change anything. Ask a lead to add you.`);
  else if (cfg && readOnly) problems.push('You can only read this repo on GitHub, so you can look but not change anything. Ask its owner for write access.');

  // Phases: GitHub milestones. The deadline is the milestone's due date.
  // A phase starts when its milestone was made, unless the deadline came first.
  const phases: Phase[] = (r.milestones?.nodes || []).map((m: any) => {
    const due = m.dueOn ? String(m.dueOn).slice(0, 10) : '';
    const made = String(m.createdAt || '').slice(0, 10);
    return { number: m.number, title: m.title, due, goal: m.description || '', ...(made && (!due || made <= due) ? { start: made } : {}) };
  });

  const raw: Raw = { issues: new Map(), config: cfg, reactions: new Map(), thumbs: new Map(), ideaThumbs: new Map(), profiles: new Map([...profileOf].map(([k, p]) => [k, p.id])), versions: versionOf, admins, readOnly, ...(noConfig ? { noConfig } : {}) };
  const prsRaw: any[] = r.pullRequests?.nodes || [];
  const issues: any[] = r.issues?.nodes || [];
  if (issues.length >= 100) problems.push('Showing the 100 most recently changed issues only.');

  // Anyone can open a pull request from a fork of a public repo, and call its branch what they like. Its branch name and
  // "Closes #5" only count when a teammate opened it, or the branch is in this repo (that needs push access).
  const ours = (p: any) => isTeam(p.author?.login) || p.isCrossRepository === false;
  const byOf = (p: any): string => {
    const owner = ours(p) ? ownerOfBranch(p.headRefName) : null;
    return (isTeam(owner) && canon(owner)) || canon(p.author?.login) || '?';
  };
  const prFor = (n: number) => prsRaw.find((p) => ours(p) && (issueOfBranch(p.headRefName) === n || closes(p.body) === n));
  const tasks: Task[] = [];
  const activity: Activity[] = [];
  const oldTasks: OldTask[] = [];
  const notes: Note[] = [];
  const ideas: Idea[] = [];

  // The owner and helpers of a task from its GitHub assignees and its crew:with line (when it has helpers).
  const whoIsOn = (assignees: string[], w: ReturnType<typeof readWith>): Pick<Task, 'assignee' | 'helpers' | 'equal'> => {
    const owner = (w && assignees.find((a) => lower(a) === lower(w.owner))) || assignees[0] || null;
    const helpers = assignees.filter((a) => a !== owner);
    const equal = helpers.filter((h) => w?.equal.some((e) => lower(e) === lower(h)));
    return { assignee: owner, ...(helpers.length ? { helpers } : {}), ...(equal.length ? { equal } : {}) };
  };
  for (const i of issues) {
    if (i.labels.nodes.some((l: any) => l.name === BOARD_LABEL)) continue;
    const labels: string[] = i.labels.nodes.map((l: any) => l.name);
    const assignees: string[] = i.assignees.nodes.map((a: any) => canon(a.login)!);
    raw.issues.set(i.number, { body: i.body || '', labels, assignees, milestone: i.milestone?.number ?? null, updatedAt: i.updatedAt, state: i.state, title: i.title });
    // Ideas live in their own list: never a task, never in Up next or the plan. Closed ones are gone.
    if (labels.includes(IDEA_LABEL)) {
      if (i.state !== 'OPEN') continue;
      const thumbs = new Map<string, number>();
      for (const r of i.thumbs?.nodes || []) if (r.user?.login) thumbs.set(lower(r.user.login), r.databaseId);
      raw.ideaThumbs.set(i.number, thumbs);
      ideas.push({ number: i.number, title: i.title, body: stripMarkers(i.body || '').trim().slice(0, 4000), by: canon(i.author?.login) || i.author?.login || 'ghost',
        when: i.createdAt, backers: [...thumbs.keys()].filter((l) => isTeam(l)).map((l) => canon(l)!), updatedAt: i.updatedAt });
      continue;
    }
    const pr = prFor(i.number);
    const state: TaskState = i.state === 'CLOSED' ? 'done' : labels.includes('crew:review') || (pr && !pr.isDraft) ? 'review' : labels.includes('doing') ? 'doing' : labels.includes('paused') ? 'paused' : 'todo';
    // Closed tasks older than 30 days stay off the board.
    if (state === 'done' && i.closedAt && now - Date.parse(i.closedAt) > 30 * 86400000) {
      oldTasks.push({ number: i.number, title: i.title, who: (i.assignees?.nodes || []).map((a: any) => canon(a.login)).filter(Boolean) as string[], when: i.closedAt });
      continue;
    }

    // History: GitHub's own events, plus crew's request markers, in time order.
    const history: HistoryItem[] = [{ when: i.createdAt, text: 'created it', by: canon(i.author?.login) || undefined }];
    for (const e of i.timelineItems?.nodes || []) {
      const by = canon(e.actor?.login) || undefined;
      const who = canon(e.assignee?.login);
      if (e.__typename === 'AssignedEvent' && who) history.push(who === by ? { when: e.createdAt, text: `took #${i.number}`, by } : { when: e.createdAt, text: `assigned #${i.number} to {to}`, by, to: who });
      else if (e.__typename === 'UnassignedEvent' && who) history.push(who === by ? { when: e.createdAt, text: `gave up #${i.number}`, by } : { when: e.createdAt, text: `unassigned {to} from #${i.number}`, by, to: who });
      else if (e.__typename === 'MilestonedEvent') history.push({ when: e.createdAt, text: `moved #${i.number} to ${e.milestoneTitle}`, by });
      else if (e.__typename === 'ClosedEvent') history.push({ when: e.createdAt, text: `marked #${i.number} done`, by });
      else if (e.__typename === 'ReopenedEvent') history.push({ when: e.createdAt, text: `reopened #${i.number}`, by });
      else if (e.__typename === 'LabeledEvent' && STATE_LABELS.includes(e.label?.name)) history.push({ when: e.createdAt, text: e.label.name === 'doing' ? `started #${i.number}` : e.label.name === 'paused' ? `paused #${i.number}` : `put #${i.number} up for review`, by });
    }

    // Requests to take a task: an offer stands until the person asked answers, or the sender (or a lead) cancels.
    let offer: Offer | undefined;
    let declined: Task['declined'];
    const comments: NonNullable<Task['comments']> = [];
    for (const c of i.comments?.nodes || []) {
      const m = readMarker(c.body);
      const author = canon(c.author?.login);
      // A plain comment someone left on the issue on GitHub: it shows in the task's Talk. Bots and crew's own markers don't.
      if (!m && c.author?.login && !/\[bot\]$/i.test(c.author.login) && typeof c.databaseId === 'number') {
        const text = stripMarkers(String(c.body || '')).trim().slice(0, 4000);
        if (text) comments.push({ id: c.databaseId, who: author || c.author.login, text, ago: minutesAgo(c.createdAt, now) });
        continue;
      }
      if (!m || !isTeam(author)) continue;
      if (m.kind === 'offer' && lower(bare(m.attrs.from)) === lower(author) && isTeam(bare(m.attrs.to))) {
        offer = { to: canon(bare(m.attrs.to))!, from: author!, when: String(c.createdAt).slice(0, 10) };
        history.push({ when: c.createdAt, text: `asked {to} to take #${i.number}`, by: author!, to: offer.to });
      } else if (m.kind === 'answer' && offer && lower(offer.to) === lower(author)) {
        const reason = m.attrs.v === 'accept' ? '' : String(m.attrs.reason || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 280);
        history.push({ when: c.createdAt, text: m.attrs.v === 'accept' ? `took over #${i.number} from {to}` : `said no to taking #${i.number} from {to}${reason ? `: ${reason}` : ''}`, by: author!, to: offer.from });
        declined = m.attrs.v === 'accept' ? undefined : { by: author!, from: offer.from, reason, when: c.createdAt };
        offer = undefined;
      } else if (m.kind === 'cancel' && offer && (lower(offer.from) === lower(author) || isLead(author))) {
        history.push({ when: c.createdAt, text: `cancelled the request for {to} to take #${i.number}`, by: author!, to: offer.to });
        offer = undefined;
      }
    }
    history.sort((a, b) => a.when.localeCompare(b.when));
    for (const h of history.slice(1)) if (h.by) activity.push({ who: h.by, kind: 'task', text: h.text.replace('{to}', team.get(lower(h.to))?.name || h.to || ''), ago: minutesAgo(h.when, now) });

    const area = labels.find((l) => l.startsWith('area:'))?.slice(5) || '';
    const level = LEVELS.find((l) => labels.includes(`priority:${l}`));
    tasks.push({
      ...whoIsOn(assignees, readWith(i.body)),
      number: i.number, title: i.title, due: readDue(i.body), phase: i.milestone?.number ?? 0, area, state,
      createdBy: canon(i.author?.login) || undefined, body: stripChecklist(stripMarkers(i.body || '')).trim(),
      checklist: readChecklist(i.body), history, branch: pr?.headRefName, pr: pr?.number, offer, updatedAt: i.updatedAt,
      ...(level ? { level } : {}), ...(declined ? { declined } : {}), ...(comments.length ? { comments: comments.slice(-20) } : {}), ...(state === 'done' && i.closedAt ? { closedAt: i.closedAt } : {}),
    });
  }

  // Notes: comments on the crew board with a crew:note marker, written by a teammate.
  for (const c of boardComments) {
    const m = readMarker(c.body);
    const who = canon(c.author?.login);
    if (!m || m.kind !== 'note' || !isTeam(who)) continue;
    const id = String(c.databaseId);
    // 'all', or the teammates it names (one or several, joined by commas). Nobody left on the team means everyone.
    const named = m.attrs.to === 'all' ? [] : [...new Set(String(m.attrs.to || '').split(',').map((l) => canon(bare(l))).filter((l): l is string => isTeam(l)))];
    const to = named.length ? named.join(',') : 'all';
    // A note to people starts with "@login ..." so GitHub notifies them; those pings aren't part of what people read.
    const [first = '', ...rest] = stripMarkers(c.body).replace(/^(?:@[A-Za-z0-9-]{1,39}\s+)+/, '').split('\n');
    const kind = m.attrs.kind === 'handoff' || m.attrs.kind === 'decision' ? m.attrs.kind : 'note';
    const eyes = new Map<string, number>();
    for (const r of c.reactions?.nodes || []) if (r.user?.login) eyes.set(lower(r.user.login), r.databaseId);
    raw.reactions.set(id, eyes);
    const thumbs = new Map<string, number>();
    for (const r of c.thumbs?.nodes || []) if (r.user?.login) thumbs.set(lower(r.user.login), r.databaseId);
    raw.thumbs.set(id, thumbs);
    const likedBy = [...thumbs.keys()].filter((l) => isTeam(l)).map((l) => canon(l)!);
    const readBy = [...eyes.keys()].filter((l) => isTeam(l) && l !== lower(who)).map((l) => canon(l)!);
    const deleted = m.attrs.deleted === '1';
    const replyTo = /^\d{1,15}$/.test(m.attrs.reply || '') ? m.attrs.reply : undefined;
    const body = rest.join('\n').trim();
    const handoff = kind === 'handoff' && !deleted ? readHandoff(body) : undefined;
    const cid = /^[a-z0-9]{6,32}$/.test(m.attrs.cid || '') ? m.attrs.cid : undefined;
    notes.push({
      id, kind, who: who!, to, about: m.attrs.about || undefined, title: deleted ? '' : first.trim().slice(0, 90) || 'Note', text: deleted ? '' : body, ago: minutesAgo(c.createdAt, now),
      ...(m.attrs.by === 'claude' ? { claude: true } : {}), ...(handoff ? { handoff } : {}), ...(cid ? { cid } : {}), ...(replyTo ? { replyTo } : {}), ...(readBy.length ? { readBy } : {}), ...(likedBy.length ? { likedBy } : {}),
      ...(deleted ? { deleted: true, deletedBy: canon(c.editor?.login) || who! } : {}),
    });
    const text = deleted ? 'deleted a note' : kind === 'handoff' ? 'left a handoff' : replyTo ? 'replied to a note' : `left a note${to === 'all' ? '' : ` for ${andList(named.map((l) => team.get(lower(l))?.name || l))}`}`;
    activity.push({ who: deleted ? canon(c.editor?.login) || who! : who!, kind: kind === 'handoff' ? 'handoff' : 'note', text, ago: minutesAgo(c.createdAt, now) });
  }
  // A reply whose note isn't in the last 100 comments any more shows on its own, as a plain note.
  for (const n of notes) if (n.replyTo && !notes.some((x) => x.id === n.replyTo)) delete n.replyTo;
  // Newest first; two in the same minute go by GitHub's id, so a chat never shows a reply above the one it followed.
  notes.sort((a, b) => a.ago - b.ago || Number(b.id) - Number(a.id));

  // Pull requests, each with its owner: crew's branch name first (login/12-name), else the author.
  const prs: PR[] = [];
  const detail: Record<string, Detail> = {};
  const people = new Map<string, Person>();
  members.forEach((m, idx) => people.set(lower(m.login), { login: m.login, name: m.name, role: m.role, colour: profileOf.get(lower(m.login))?.colour || PALETTE[idx % PALETTE.length], state: 'idle', lastPush: '', issue: null, area: [].concat((cfg!.people[idx].area as any) || []).join(', '), files: [], pr: null, lastCommit: null, avatar: `https://avatars.githubusercontent.com/${encodeURIComponent(m.login)}?size=80`, ...(versionOf.has(lower(m.login)) ? { crew: versionOf.get(lower(m.login))!.v } : {}) }));
  const staleMs = (cfg?.staleDays || 2) * 86400000;

  const donePrs: DonePR[] = (r.donePrs?.nodes || []).map((p: any) => ({
    number: p.number, title: p.title, merged: Boolean(p.merged), when: p.mergedAt || p.closedAt,
    by: byOf(p),
    ...(p.mergedBy?.login ? { mergedBy: canon(p.mergedBy.login) || p.mergedBy.login } : {}),
    // Merged means a teammate accepted it, so then it stands for its task whoever wrote it.
    ...((p.merged || ours(p)) && issueOfBranch(p.headRefName) ? { task: issueOfBranch(p.headRefName)! } : {}),
  })).sort((a: DonePR, b: DonePR) => b.when.localeCompare(a.when));

  for (const p of prsRaw) {
    const by = byOf(p);
    const last = p.commits?.nodes?.at(-1)?.commit;
    const checks = checksOf(last?.statusCheckRollup);
    const reviewers: string[] = (p.reviewRequests?.nodes || []).map((n: any) => canon(n.requestedReviewer?.login)).filter(Boolean);
    const reviewer = reviewers[0] || null;
    const review = p.reviewDecision === 'APPROVED' ? 'approved' : p.reviewDecision === 'CHANGES_REQUESTED' ? 'changes' : 'waiting';
    prs.push({ number: p.number, title: p.title, by, draft: p.isDraft, checks, review, reviewer, reviewers });
    activity.push({ who: by, kind: 'pr', text: `opened PR #${p.number}, ${p.title}`, ago: minutesAgo(p.createdAt, now) });
    const person = people.get(lower(by));
    if (!person || person.pr) continue; // newest PR per person shows on their card
    const n = issueOfBranch(p.headRefName) || closes(p.body);
    const task = tasks.find((t) => t.number === n);
    const pushed = last?.committedDate || p.updatedAt;
    person.pr = { number: p.number, checks, draft: p.isDraft };
    person.issue = n ? { number: n, title: task?.title || p.title } : { number: p.number, title: p.title };
    person.files = (p.files?.nodes || []).map((f: any) => f.path);
    person.lastCommit = last ? { message: last.messageHeadline, when: agoWords(last.committedDate, now) } : null;
    person.lastPush = `pushed ${agoWords(pushed, now)}`;
    person.state = task?.state === 'paused' ? 'paused' : now - Date.parse(pushed) > staleMs ? 'stale' : 'working';
    detail[person.login] = {
      body: task?.body || stripMarkers(p.body || '') || 'No description.',
      commits: (p.commits?.nodes || []).slice().reverse().map((c: any) => ({ message: c.commit.messageHeadline, when: agoWords(c.commit.committedDate, now) })),
      checks: checkList(last?.statusCheckRollup),
    };
  }
  // Someone on a task with no PR yet still shows as working on it.
  for (const t of tasks) {
    const person = t.assignee ? people.get(lower(t.assignee)) : null;
    if (!person || person.issue || !['doing', 'paused', 'review'].includes(t.state)) continue;
    person.issue = { number: t.number, title: t.title };
    person.state = t.state === 'paused' ? 'paused' : 'working';
    person.lastPush = t.updatedAt ? `updated ${agoWords(t.updatedAt, now)}` : '';
    detail[person.login] = { body: t.body || 'No description.', commits: [], checks: [] };
  }
  for (const p of people.values()) detail[p.login] ??= { body: '', commits: [], checks: [] };

  // Clashes: two people whose open work changes the same file.
  const clashes: Clash[] = [];
  const list = [...people.values()].filter((p) => p.state !== 'paused');
  list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
    for (const f of a.files) if (b.files.includes(f)) clashes.push({ a: a.login, b: b.login, file: f });
  }));

  for (const c of r.defaultBranchRef?.target?.history?.nodes || []) {
    const who = canon(c.author?.user?.login);
    if (!who) continue;
    // Read as a sentence after the person's name: "Musa merged PR #10", "Musa committed “Add search”".
    const head = String(c.messageHeadline || '').trim();
    const pr = /^Merge pull request #(\d+)\b/.exec(head);
    if (/^Merge (branch|remote-tracking branch)\b/.test(head)) continue; // catching up with main is noise here
    activity.push({ who, kind: 'commit', text: pr ? `merged PR #${pr[1]}` : `committed “${head.slice(0, 100)}”`, ago: minutesAgo(c.committedDate, now) });
  }
  activity.sort((a, b) => a.ago - b.ago);

  const snap: Snapshot = {
    repo, me: canon(me) || me, today, team: [...people.values()], tasks: voidOffers(tasks, { today, team: members, phases }), ideas, notes, phases, prs, donePrs, oldTasks, clashes, detail,
    activity: activity.slice(0, 40), planDoc: r.plan?.text || '', branches: (r.refs?.nodes || []).map((b: any) => b.name), board: boardIssue?.number ?? null, problems,
    ...(cfg ? { settings: settingsOf(jsonOf(r.crew?.text)) } : {}),
    ...(isCrewRepo(repo.owner, repo.name) && r.pluginJson ? { release: releaseOf(r, donePrs) } : {}),
    ...(typeof r.deleteBranchOnMerge === 'boolean' ? { deleteBranchOnMerge: r.deleteBranchOnMerge } : {}),
    ...(mainChecks(r.defaultBranchRef?.target?.statusCheckRollup?.state) ? { mainChecks: mainChecks(r.defaultBranchRef?.target?.statusCheckRollup?.state)! } : {}),
  };
  return { snap, raw };
}

/** What merged since the last release: the commits between its tag and main, by the "(#N)" a squash merge ends with,
 * newest first (as crew golive lists them). Never by date: a PR's merge time can be a second after its own commit's,
 * so a released PR would look like it's still waiting. Dates only when the commits weren't read. */
function changesSince(tag: any, donePrs: DonePR[], since: string): { number: number; title: string }[] {
  const heads: unknown[] | undefined = tag?.compare?.commits?.nodes?.map((c: any) => c?.messageHeadline);
  if (Array.isArray(heads)) return heads.map((h) => /^(.*) \(#(\d+)\)$/.exec(String(h || ''))).filter((m): m is RegExpExecArray => Boolean(m)).map((m) => ({ number: Number(m[2]), title: m[1] })).reverse();
  return donePrs.filter((p) => p.merged && (!since || p.when > since)).map((p) => ({ number: p.number, title: p.title }));
}

/** Go live's facts, from the same request: main's version, the last release tag, and what merged since. */
export function releaseOf(r: any, donePrs: DonePR[]): Release {
  const tag = r.tags?.nodes?.[0];
  const since = tag ? String(tag.target?.committedDate || tag.target?.target?.committedDate || '') : '';
  const version = jsonOf(r.pluginJson?.text)?.version;
  const checks = mainChecks(r.defaultBranchRef?.target?.statusCheckRollup?.state);
  return {
    lastTag: tag?.name || null,
    mainVersion: typeof version === 'string' ? version : '0.0.0',
    waiting: tag ? Number(tag.compare?.aheadBy) || 0 : Number(r.defaultBranchRef?.target?.history?.nodes?.length) || 0,
    changes: changesSince(tag, donePrs, since),
    mainSha: String(r.defaultBranchRef?.target?.oid || ''),
    mainChecks: checks || 'none',
  };
}

const jsonOf = (t: unknown) => { try { return JSON.parse(String(t)); } catch { return null; } };

/** main's latest commit, from GitHub's rollup of its checks: passing, running or failing (none when it has no checks). */
export function mainChecks(state: unknown): 'passing' | 'running' | 'failing' | null {
  return state === 'SUCCESS' ? 'passing' : state === 'PENDING' || state === 'EXPECTED' ? 'running' : state === 'FAILURE' || state === 'ERROR' ? 'failing' : null;
}

/** A handoff's three parts, from lines that start "Done:", "Next:" and "Watch out:". Changed and Uncommitted lines
 * join Done and Watch out, so the dashboard's three headings hold everything. */
export function readHandoff(text: string): { done: string; next: string; watch: string } | undefined {
  const get = (label: string) => new RegExp(`^${label}:\\s*(.*)$`, 'mi').exec(text)?.[1].trim() || '';
  const done = [get('Done'), get('Changed') && `Changed: ${get('Changed')}`].filter(Boolean).join(' · ');
  const watch = [get('Watch out'), get('Uncommitted') && `Not committed yet: ${get('Uncommitted')}`].filter(Boolean).join(' · ');
  const next = get('Next');
  return done || next || watch ? { done: done || '—', next: next || '—', watch: watch || 'Nothing.' } : undefined;
}
