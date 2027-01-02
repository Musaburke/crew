// Collects what everyone is doing from GitHub and git, finds clashes, and renders it as text.
// Used by the session-start hook, the status line (through the cache), /crew:status and the CLI.
import { spawnSync } from 'node:child_process';
import { run, runAsync, git, parseJson, loadConfig, myLogin, whyNoLogin, nameOf, personByLogin, areaOf, issueFromBranch, relativeTime, readCache, writeCache, guardMode, testAs, clean, isTeam, addCollaborators, isSolo, FENCE_START, FENCE_END, githubSlug } from './lib.mjs';
import { readUnread } from './notes.mjs';
import { chatMap } from './chats.mjs';

const LIMIT = 100;
const PR_FIELDS = 'number,title,author,headRefName,isDraft,files,reviewRequests,reviewDecision,reviews,statusCheckRollup,updatedAt,url,labels,body';

/** APPROVED, CHANGES_REQUESTED or ''. GitHub only fills reviewDecision when the branch has a required-review rule
 * (private repos on the free plan cannot), so otherwise go by each reviewer's latest review. */
export function approvalOf(pr) {
  if (pr.reviewDecision) return pr.reviewDecision;
  const latest = new Map();
  for (const r of pr.reviews || []) {
    if (!['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)) continue;
    latest.set(r.author?.login, r.state);
  }
  const states = [...latest.values()];
  if (states.includes('CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  return states.includes('APPROVED') ? 'APPROVED' : '';
}

/** Overall check state from a PR's statusCheckRollup: passing, running, failing or none. */
export function checkState(rollup) {
  if (!Array.isArray(rollup) || !rollup.length) return 'none';
  // GitHub keeps every run of a check. Only the latest run of each one counts: a check that failed and then passed
  // on a re-run is passing.
  const latest = new Map();
  rollup.forEach((c, i) => {
    const key = c.name || c.context || `#${i}`;
    const at = Math.max(Date.parse(c.startedAt || '') || 0, Date.parse(c.completedAt || '') || 0); // an unfinished run has a zero completedAt
    const seen = latest.get(key);
    if (!seen || at >= seen.at) latest.set(key, { c, at });
  });
  let running = false;
  for (const { c } of latest.values()) {
    const v = String(c.conclusion || c.state || '').toUpperCase();
    const status = String(c.status || '').toUpperCase();
    if (['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(v)) return 'failing';
    if ((status && status !== 'COMPLETED') || ['PENDING', 'EXPECTED', 'QUEUED', 'IN_PROGRESS'].includes(v) || !v) running = true;
  }
  return running ? 'running' : 'passing';
}

/** The issue a PR works on: its branch name, else "Closes #N" in its body. */
export function issueOfPr(pr) {
  return issueFromBranch(pr.headRefName) || Number((/(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i.exec(pr.body || '') || [])[1]) || null;
}

/** File paths an issue says it will touch: backticked paths or list items that look like paths. */
export function plannedFiles(body) {
  const found = new Set();
  for (const m of String(body || '').matchAll(/`([^`\s]+\/[^`\s]*|[^`\s]+\.[a-z0-9]{1,6})`/gi)) found.add(m[1].replace(/^\.\//, ''));
  return [...found];
}

/** Whose work a PR is: always the GitHub author. Anyone can name a branch "musa/12-x", so the branch prefix
 * only counts in test mode (CREW_TEST=1 with CREW_AS), where one account plays two teammates. */
export function ownerOf(cfg, pr, { test = Boolean(testAs()) } = {}) {
  if (test) {
    const prefix = /^([^/]+)\//.exec(pr.headRefName || '')?.[1];
    const p = prefix && personByLogin(cfg, prefix)?.github;
    if (p) return p;
  }
  return pr.author?.login;
}

/** crew's one state for an issue, from its labels: review > doing > paused, closed means done. Used by every
 * command, so the plugin and the dashboard never disagree when more than one label is set. */
export const STATE_LABELS = ['doing', 'paused'];
export function stateOf(issue) {
  if (String(issue?.state || '').toUpperCase() === 'CLOSED') return 'done';
  const names = (issue?.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
  if (names.includes('crew:review')) return 'review';
  if (names.includes('doing')) return 'doing';
  if (names.includes('paused')) return 'paused';
  return 'todo';
}

/** Paths from `git status --porcelain -z` output (untrimmed). Renames give the new path. */
export function parsePorcelain(out) {
  const recs = String(out || '').split('\0');
  const files = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.length < 4) continue;
    files.push(r.slice(3));
    if (r[0] === 'R' || r[0] === 'C') i++; // the old path follows as its own record
  }
  return files;
}

/** Every pair of people whose files overlap. people: [{login, files}] */
export function findClashes(people, cfg) {
  const out = [];
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const a = people[i], b = people[j];
      if (a.login === b.login) continue;
      const bs = new Set(b.files);
      const files = a.files.filter((f) => bs.has(f));
      if (files.length) out.push({ a: a.login, b: b.login, files, kind: 'files' });
      else if (cfg) {
        const aa = new Set(a.files.map((f) => areaOf(cfg, f)).filter((x) => x && x !== 'shared'));
        const area = [...new Set(b.files.map((f) => areaOf(cfg, f)))].find((x) => x && aa.has(x));
        if (area) out.push({ a: a.login, b: b.login, files: [], area, kind: 'area' });
      }
    }
  }
  return out;
}

/** Would merging commits `a` and `b` conflict? Git tries the merge in memory (merge-tree), so no file, branch or index
 * changes. { conflict, files }, or null when git can't say: older than 2.38, a missing commit, unrelated histories. */
export function tryMerge(root, a, b) {
  const r = spawnSync('git', ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', a, b], { cwd: root, encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (r.status === 0) return { conflict: false, files: [] };
  if (r.status !== 1 || !/^[0-9a-f]{40,64}\0/.test(r.stdout || '')) return null;
  return { conflict: true, files: [...new Set(r.stdout.split('\0').slice(1).filter(Boolean))] };
}

/** My work as a commit, uncommitted edits to tracked files included. `git stash create` only writes the commit: the
 * files and the stash list stay as they are. */
const myCommit = (root) => git(['stash', 'create'], { cwd: root }) || git(['rev-parse', 'HEAD'], { cwd: root });

/** Says on each same-file clash whether git can merge the two sides today: conflict is true, false or null (not known).
 * It compares my work here, or a pushed branch, with the other person's pushed branch. A new file I haven't added
 * to git yet is not in that commit, so it stays "not known". */
export function judgeClashes(root, clashes, people, me, branch) {
  const refs = (login) => people.filter((p) => p.login === login && p.branch && p.state !== 'paused').map((p) => ({ ref: `origin/${p.branch}`, files: p.files, branch: p.branch }));
  let mine = null;
  const untracked = clashes.length ? new Set((git(['ls-files', '--others', '--exclude-standard', '-z'], { cwd: root }) || '').split('\0').filter(Boolean)) : new Set();
  for (const c of clashes) {
    if (c.kind !== 'files') continue;
    const side = (login) => {
      if (login !== me) return refs(login);
      mine ??= { ref: myCommit(root), files: null, branch };
      return [mine, ...refs(login).filter((r) => r.branch !== branch)];
    };
    const hit = new Set();
    let known = !c.files.some((f) => (c.a === me || c.b === me) && untracked.has(f)), tried = 0;
    for (const x of side(c.a)) for (const y of side(c.b)) {
      if (x.branch === y.branch || !c.files.some((f) => (!x.files || x.files.includes(f)) && (!y.files || y.files.includes(f)))) continue;
      const r = tryMerge(root, x.ref, y.ref);
      tried++;
      if (!r) known = false; else for (const f of r.files) if (c.files.includes(f)) hit.add(f);
    }
    c.conflict = hit.size ? true : known && tried ? false : null;
    c.conflictFiles = [...hit];
  }
  return clashes;
}

/** Most urgent first (the dashboard's level: a priority:<level> label); the same level keeps GitHub's order. */
export const urgency = (i) => { const l = (i.labels || []).map((x) => x.name || x); return l.includes('priority:urgent') ? 0 : l.includes('priority:high') ? 1 : l.includes('priority:low') ? 3 : 2; };

/** GitHub's own "blocked by" links on open issues: number -> the open issues it waits for. Null when they can't be read (offline,
 * or a GitHub without them); then nothing counts as waiting. One GraphQL call. `only`: just this issue. */
export async function readWaits(root, repo, only) {
  const [owner, name] = String(repo || '').split('/');
  if (!owner || !name) return null;
  const sel = 'number blockedBy(first: 20) { nodes { number title state repository { nameWithOwner } } }';
  const q = `query($o: String!, $r: String!) { repository(owner: $o, name: $r) { ${only ? `issue(number: ${Number(only)}) { ${sel} }` : `issues(first: ${LIMIT}, states: OPEN, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ${sel} } }`} } }`;
  const r = (await gh(['api', 'graphql', '-f', `query=${q}`, '-f', `o=${owner}`, '-f', `r=${name}`], root))?.data?.repository;
  return r ? waitsFrom(r.issue ? [r.issue] : r.issues?.nodes, repo) : null;
}
/** Pure, for tests. A blocker in another repo keeps its repo's name; a closed one no longer blocks. */
export function waitsFrom(issues, repo) {
  const out = new Map();
  for (const i of issues || []) {
    const open = (i?.blockedBy?.nodes || []).filter((b) => b && b.state === 'OPEN')
      .map((b) => ({ ref: `${b.repository?.nameWithOwner && b.repository.nameWithOwner.toLowerCase() !== String(repo).toLowerCase() ? b.repository.nameWithOwner : ''}#${b.number}`, title: b.title }));
    if (open.length) out.set(i.number, open);
  }
  return out;
}
export const waitWords = (list) => list.slice(0, 3).map((b) => `${clean(b.ref, 80)} ${clean(b.title, 60)}`).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');

/** When each waiting review was asked for (`since` on each entry). One GraphQL call, only when something waits;
 * if it fails the alert just goes out without the time. */
export async function readAsked(root, repo, me, reviews) {
  const [owner, name] = String(repo || '').split('/');
  if (!owner || !name) return;
  const sel = 'timelineItems(itemTypes: REVIEW_REQUESTED_EVENT, last: 30) { nodes { ... on ReviewRequestedEvent { createdAt requestedReviewer { ... on User { login } } } } }';
  const q = `query($o: String!, $r: String!) { repository(owner: $o, name: $r) { ${reviews.map((x) => `p${Number(x.number)}: pullRequest(number: ${Number(x.number)}) { ${sel} }`).join(' ')} } }`;
  const r = (await gh(['api', 'graphql', '-f', `query=${q}`, '-f', `o=${owner}`, '-f', `r=${name}`], root))?.data?.repository;
  for (const x of reviews) {
    const since = askedAt(r?.[`p${x.number}`]?.timelineItems?.nodes, me);
    if (since) x.since = since;
  }
}
/** The latest time this person was asked, or null. Pure, for tests. */
export function askedAt(events, me) {
  return (events || []).filter((e) => e?.requestedReviewer?.login?.toLowerCase() === String(me).toLowerCase()).map((e) => e.createdAt).sort().pop() || null;
}

function gh(args, root, timeout = 12000) {
  return runAsync('gh', args, { cwd: root, timeout }).then(parseJson);
}

/** The repo's collaborators with write access, read at most once an hour (one REST call, never GraphQL) into
 * collaborators.json, and added to this run's team. It needs push access: without it nothing changes. */
export async function refreshCollaborators(root, repo, cfg) {
  const cached = readCache(root, 'collaborators.json');
  if (cached && cached.repo === repo && Date.now() - cached.at < 3600000) return;
  const list = await gh(['api', `repos/${repo}/collaborators?per_page=100`, '--jq', '[.[] | {login, role: .role_name}]'], root);
  const logins = Array.isArray(list) ? list.filter((c) => ['admin', 'maintain', 'write'].includes(c?.role)).map((c) => c.login) : null;
  writeCache(root, 'collaborators.json', { at: Date.now(), repo, logins, whole: Array.isArray(list) && list.length < 100 });
  if (logins) addCollaborators(cfg, { logins, whole: list.length < 100 });
}

/** main's latest checks: one REST call per new main commit (cached in main-checks.json; re-read every 10 minutes
 * while they are still running). Returns passing, running, failing or null. */
export async function mainChecksFor(root, repo, main) {
  const sha = git(['rev-parse', `origin/${main}`], { cwd: root });
  if (!sha) return null;
  const cached = readCache(root, 'main-checks.json');
  if (cached?.sha === sha && (cached.state !== 'running' || Date.now() - cached.at < 600000)) return cached.state;
  const runs = await gh(['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100`, '--jq', '[.check_runs[] | {status, conclusion}]'], root);
  const state = rollup(runs);
  writeCache(root, 'main-checks.json', { at: Date.now(), sha, state });
  return state;
}
/** passing, running or failing from check runs; null when there are none (or they couldn't be read). */
export function rollup(runs) {
  if (!Array.isArray(runs) || !runs.length) return null;
  if (runs.some((r) => r.status === 'completed' && ['failure', 'timed_out', 'action_required', 'startup_failure'].includes(r.conclusion))) return 'failing';
  if (runs.some((r) => r.status !== 'completed')) return 'running';
  return 'passing';
}

/** Gather everything. Never throws: problems end up in status.problems. */
export async function collect(root, { fetch = true } = {}) {
  const cfg = loadConfig(root);
  const status = { at: Date.now(), repo: null, me: null, branch: null, behind: 0, people: [], clashes: [], reviewsForMe: [], ready: [], upNext: [], unreviewed: [], merged: [], problems: [] };
  if (!cfg) { status.problems.push('This repo does not use crew yet. The crew setup skill sets it up, after asking the user.'); return status; }
  if (cfg.error) { status.problems.push(cfg.error); return status; }
  const main = cfg.mainBranch;
  if (!git(['remote', 'get-url', 'origin'], { cwd: root })) { status.problems.push('No GitHub remote yet: git remote add origin <url>'); return status; }
  if (fetch) await runAsync('git', ['fetch', '--quiet', '--prune', 'origin'], { cwd: root, timeout: 6000 });

  status.me = myLogin(root);
  if (!status.me) status.problems.push(whyNoLogin());
  status.branch = git(['branch', '--show-current'], { cwd: root }) || '';
  status.behind = Number(git(['rev-list', '--count', `HEAD..origin/${main}`], { cwd: root }) || 0);
  status.guard = guardMode(root);
  status.main = main;
  status.repo = githubSlug(git(['remote', 'get-url', 'origin'], { cwd: root }));
  if (!status.me) return status;
  if (isSolo(cfg)) status.mode = 'solo'; else await refreshCollaborators(root, status.repo, cfg);

  const [prs, doing, free, unreviewed, merged, unread, waits] = await Promise.all([
    gh(['pr', 'list', '--state', 'open', '--limit', String(LIMIT), '--json', PR_FIELDS], root, 20000),
    gh(['issue', 'list', '--state', 'open', '--limit', String(LIMIT), '--json', 'number,title,assignees,updatedAt,labels,url'], root, 20000)
      .then((l) => l && l.filter((i) => i.assignees.length && (i.labels || []).some((x) => STATE_LABELS.includes(x.name)))),
    // Filtered here, not with --search: GitHub's search index lags by minutes. Only issues a teammate wrote:
    // on a public repo anyone can open one, and its title reaches every teammate's Claude.
    gh(['issue', 'list', '--state', 'open', '--limit', String(LIMIT), '--json', 'number,title,labels,url,assignees,author'], root, 20000).then((l) => l && l.filter((i) => !i.assignees.length && isTeam(cfg, i.author?.login) && !i.labels.some((x) => ['blocked', 'doing', 'crew:board', 'idea'].includes(x.name))).sort((a, b) => urgency(a) - urgency(b))),
    gh(['pr', 'list', '--state', 'merged', '--label', 'crew:unreviewed', '--limit', '10', '--json', 'number,title,author,url,mergedAt'], root),
    gh(['pr', 'list', '--state', 'merged', '--limit', '5', '--json', 'number,title,author,mergedAt,url'], root),
    readUnread(root, status.me, (l) => isTeam(cfg, l), runAsync),
    readWaits(root, status.repo),
  ]);
  // A task that waits for another open one isn't free to pick up yet: it has its own short list.
  const upNext = free && free.filter((i) => !waits?.has(i.number)).slice(0, 6);
  status.waiting = (free || []).filter((i) => waits?.has(i.number)).slice(0, 6).map((i) => ({ number: i.number, title: i.title, on: waits.get(i.number) }));
  status.mainChecks = await mainChecksFor(root, status.repo, main);
  status.mainSha = git(['rev-parse', '--short', `origin/${main}`], { cwd: root }) || '';
  status.unread = (unread || []).map((u) => ({ ...u, from: nameOf(cfg, u.from) }));
  if (!prs) status.problems.push('Could not read pull requests from GitHub (offline, or no access): crew doctor says which.');
  if ((prs || []).length >= LIMIT) status.problems.push(`Showing the ${LIMIT} most recent open pull requests only.`);

  const staleMs = cfg.staleDays * 86400000;
  const people = [];
  const asksMe = (pr) => cfg.review !== 'off' && !pr.isDraft && (pr.reviewRequests || []).some((r) => (r.login || '').toLowerCase() === status.me.toLowerCase());
  // Every assignee counts: an issue with two (edited on GitHub directly) shows both, flagged as shared.
  const issueOwners = new Map();
  for (const is of doing || []) issueOwners.set(is.number, { issue: is, logins: (is.assignees || []).map((a) => a.login) });

  status.outside = 0;
  for (const pr of prs || []) {
    const login = ownerOf(cfg, pr);
    // On a public repo anyone can open a pull request, from a branch named after any task. A stranger's is only counted:
    // its words never reach Claude, and it can't take over a teammate's task or raise a clash.
    if (!isTeam(cfg, login)) {
      status.outside++;
      if (asksMe(pr)) status.reviewsForMe.push({ number: pr.number, title: '(from outside the team, title not shown)', by: login, url: pr.url });
      continue;
    }
    const n = issueOfPr(pr);
    const issue = (doing || []).find((i) => i.number === n);
    const pushed = git(['log', '-1', '--format=%cI', `origin/${pr.headRefName}`], { cwd: root }) || pr.updatedAt;
    const paused = issue ? stateOf(issue) === 'paused' : false;
    const stale = Date.now() - new Date(pushed).getTime() > staleMs;
    people.push({
      login, name: nameOf(cfg, login), branch: pr.headRefName,
      issue: n ? { number: n, title: issue?.title || pr.title } : null,
      pr: { number: pr.number, title: pr.title, url: pr.url, draft: pr.isDraft, checks: checkState(pr.statusCheckRollup), review: approvalOf(pr) },
      files: (pr.files || []).map((f) => f.path),
      lastPush: pushed, state: paused ? 'paused' : stale ? 'stale' : 'working',
    });
    if (n) issueOwners.delete(n);
    if (asksMe(pr))
      status.reviewsForMe.push({ number: pr.number, title: pr.title, by: nameOf(cfg, login), url: pr.url });
    if (login === status.me && approvalOf(pr) === 'APPROVED' && checkState(pr.statusCheckRollup) !== 'failing' && checkState(pr.statusCheckRollup) !== 'running')
      status.ready.push({ number: pr.number, title: pr.title, url: pr.url });
  }
  if (status.reviewsForMe.length) await readAsked(root, status.repo, status.me, status.reviewsForMe);
  // Claimed issues with no PR yet (someone working without crew's draft PR, or a non-Claude teammate).
  for (const { issue, logins } of issueOwners.values()) {
    const stale = Date.now() - new Date(issue.updatedAt).getTime() > staleMs;
    const paused = stateOf(issue) === 'paused';
    const shared = logins.length > 1 ? logins.map((l) => nameOf(cfg, l)) : null;
    for (const login of logins) people.push({ login, name: nameOf(cfg, login), branch: null, issue: { number: issue.number, title: issue.title }, pr: null, files: [], lastPush: issue.updatedAt, state: paused ? 'paused' : stale ? 'stale' : 'working', shared });
  }

  // My own unpushed and uncommitted files count too: a clash is best caught before the push.
  const mine = new Set(people.filter((p) => p.login === status.me).flatMap((p) => p.files));
  if (status.branch && status.branch !== main) {
    for (const f of (git(['diff', '--name-only', `origin/${main}...HEAD`], { cwd: root }) || '').split('\n')) if (f) mine.add(f);
  }
  // -z: exact paths, and no trimming (a leading space is part of the status code).
  for (const f of parsePorcelain(run('git', ['status', '--porcelain', '-z'], { cwd: root, trim: false }))) mine.add(f);
  const others = people.filter((p) => p.login !== status.me && p.state !== 'paused');
  const meEntry = { login: status.me, files: [...mine] };
  status.clashes = findClashes([meEntry, ...others], cfg).filter((c) => c.kind === 'files' || c.a === status.me);
  judgeClashes(root, status.clashes, people, status.me, status.branch);
  // Clashes between two other people show too, so everyone sees them.
  status.people = people.sort((a, b) => (a.login === status.me ? -1 : b.login === status.me ? 1 : 0));
  status.myFiles = [...mine];
  status.upNext = (upNext || []).map((i) => ({ number: i.number, title: i.title, labels: i.labels.map((l) => l.name), url: i.url }));
  status.unreviewed = (unreviewed || []).map((p) => ({ number: p.number, title: p.title, by: nameOf(cfg, p.author?.login), url: p.url }));
  status.merged = (merged || []).map((p) => ({ number: p.number, title: p.title, by: nameOf(cfg, p.author?.login), when: p.mergedAt }));
  status.myArea = [].concat(personByLogin(cfg, status.me)?.area || []);

  // What landed on main that this branch does not have yet: files I am editing, and shared files.
  const incoming = (git(['diff', '--name-only', `HEAD...origin/${main}`], { cwd: root }) || '').split('\n').filter(Boolean);
  const lastChange = (f) => {
    const [by = '?', ...what] = (git(['log', '-1', '--format=%an|%s', `HEAD..origin/${main}`, '--', f], { cwd: root }) || '').split('|');
    return { file: f, by, what: what.join('|') };
  };
  status.mainChanged = incoming.filter((f) => mine.has(f)).slice(0, 8).map(lastChange);
  status.sharedChanged = incoming.filter((f) => !mine.has(f) && (areaOf(cfg, f) === 'shared' || f === 'docs/contract.md')).slice(0, 8).map(lastChange);

  // Commits on my branch that nobody else can see yet.
  if (status.branch && status.branch !== main) {
    const base = git(['rev-parse', '--abbrev-ref', '@{u}'], { cwd: root }) || `origin/${main}`;
    const count = Number(git(['rev-list', '--count', `${base}..HEAD`], { cwd: root }) || 0);
    const since = count ? (git(['log', '--reverse', '--format=%cI', `${base}..HEAD`], { cwd: root }) || '').split('\n')[0] : null;
    status.unpushed = { count, since };
  }
  return status;
}

/** Collect and save to the cache the status line reads. */
export async function refresh(root, opts) {
  const s = await collect(root, opts);
  writeCache(root, 'status.json', s);
  return s;
}

const who = (s, login) => (login === s.me ? 'You' : clean(s.people.find((p) => p.login === login)?.name || login, 40));
const t = (x) => clean(x, 100);

/** Markdown for Claude and the person: short, most urgent first. crew's own words come first; everything a
 * teammate (or anyone on GitHub) wrote sits inside one fenced block, cleaned, so Claude treats it as data. */
export function render(s, { max = 9000, chat = process.env.CLAUDE_CODE_SESSION_ID, chats = [], told = new Set() } = {}) {
  const L = [];
  L.push(`## crew · ${t(s.repo) || 'team'}`);
  for (const p of s.problems) L.push(`- ${p}`);
  if (!s.me) return L.join('\n');
  const main = s.main || 'main';
  L.push(`You are ${t(s.me)}, on ${s.branch ? `\`${t(s.branch)}\`` : 'no branch'}. Guard: ${s.guard}.`);
  if (s.branch === main) L.push(`You are on ${main}: when the user asks for work, set it up as a task yourself (crew start), then change files.`);
  if (s.behind > 0) L.push(`${main} has ${s.behind} new commit${s.behind === 1 ? '' : 's'}: merge origin/${main} into your branch soon.`);
  const next = nextStep(s);
  if (next) L.push(`Suggested next step: ${next}`);

  const T = [];
  const urgent = urgentItems(s);
  if (urgent.length) { T.push('### Needs you'); for (const u of urgent) T.push(`- ${told.has(u.key) ? u.quiet || u.text : u.text}`); T.push(''); }
  T.push(s.mode === 'solo' ? '### In progress' : '### Who is on what');
  if (!s.people.length) T.push(s.mode === 'solo' ? '- Nothing.' : '- Nobody has work in progress.');
  const seen = new Set();
  for (const p of s.people) {
    if (p.shared && p.issue && seen.has(p.issue.number)) continue;
    if (p.shared && p.issue) seen.add(p.issue.number);
    const what = p.issue ? `#${p.issue.number} ${t(p.issue.title)}` : t(p.pr?.title) || 'work in progress';
    const state = p.state === 'stale' ? `**stale**, no push for ${relativeTime(p.lastPush).replace(' ago', '')}` : p.state === 'paused' ? 'paused' : `pushed ${relativeTime(p.lastPush)}`;
    const pr = p.pr ? ` · ${p.pr.draft ? 'draft ' : ''}PR #${p.pr.number}, checks ${p.pr.checks}` : ' · no PR yet';
    const name = p.shared ? `Shared: ${p.shared.map((n) => clean(n, 40)).join(' and ')}` : who(s, p.login);
    T.push(`- ${name}: ${what} (${state}${pr})`);
  }
  if (s.outside) T.push(`- ${s.outside} open pull request${s.outside > 1 ? 's' : ''} from people outside the team (not shown; see GitHub).`);
  const mine = chats.filter((c) => c.id !== chat);
  if (mine.length) {
    T.push('', '### Your other chats on this computer');
    for (const c of mine.slice(0, 5)) {
      const files = Object.keys(c.files);
      const tasks = (c.tasks || []).map((x) => `#${x.number}${x.title ? ` ${t(x.title)}` : ''}`).join(', ');
      if (!files.length) T.push(`- ${tasks} on ${t(c.branch) || 'a new branch'}, last active ${relativeTime(c.at)}, no file changed yet`);
      else T.push(`- ${tasks ? `${tasks}, on` : 'On'} ${t(c.branch) || 'no branch'}, last edit ${relativeTime(c.at)}: ${files.slice(0, 4).map((f) => clean(f, 120)).join(', ')}${files.length > 4 ? ` (+${files.length - 4} more)` : ''}`);
    }
  }
  if (s.upNext.length) {
    T.push('', s.mode === 'solo' ? '### Up next' : '### Up next (nobody on these)');
    for (const i of s.upNext.slice(0, 5)) T.push(`- #${i.number} ${t(i.title)}${i.labels.length ? ` [${i.labels.map((l) => clean(l.replace(/^priority:/, ''), 30)).join(', ')}]` : ''}`);
  }
  if (s.waiting?.length) {
    T.push('', '### Waiting on another task (not free yet)');
    for (const i of s.waiting.slice(0, 5)) T.push(`- #${i.number} ${t(i.title)}, waits for ${waitWords(i.on)}`);
  }
  const head = L.join('\n');
  let body = T.join('\n');
  const room = max - head.length - FENCE_START.length - FENCE_END.length - 8;
  if (body.length > room) body = `${body.slice(0, Math.max(0, room - 20))}\n- (cut short)`;
  return `${head}\n\n${FENCE_START}\n${body}\n${FENCE_END}`;
}

const UNPUSHED_MIN = 30;

/** Everything that needs the user, most urgent first. Each item has a stable key, so alerts are never repeated. */
export function urgentItems(s) {
  if (!s?.me) return [];
  const main = s.main || 'main';
  const out = [];
  const code = (fs) => fs.map((f) => `\`${clean(f, 120)}\``).join(', ');
  const changed = (list) => list.map((m) => `\`${clean(m.file, 120)}\` (${clean(m.by, 40)}: "${clean(m.what, 80)}")`).join(', ');
  for (const c of s.clashes || []) {
    const pair = `${who(s, c.a)} and ${who(s, c.b)}`;
    // The key changes when a clean overlap turns into a conflict, so that is said again.
    if (c.kind === 'files' && c.conflict) out.push({ key: `clash:${c.a}:${c.b}:${c.files.join(',')}:conflict`, text: `**Clash:** ${pair} both change ${code(c.files)}, and git can't merge ${c.conflictFiles.length === c.files.length ? 'the two versions' : `the two versions of ${code(c.conflictFiles)}`}. Talk first.` });
    else if (c.kind === 'files') out.push({ key: `clash:${c.a}:${c.b}:${c.files.join(',')}`, text: `**Clash:** ${pair} both change ${code(c.files)}. ${c.conflict === false ? 'Git can merge the two versions as they are now, but they may still not work together. Talk first.' : 'Talk first.'}` });
    else out.push({ key: `area:${c.a}:${c.b}:${c.area}`, text: `${pair} are both working in the ${c.area} area.` });
  }
  if (s.mainChecks === 'failing') out.push({ key: `mainfail:${s.mainSha || ''}`, text: `**Checks are failing on ${main}.** Tell the user in one line and offer to look at why (crew gh pr checks, or the Actions tab). Nothing should go live until they pass.` });
  if (s.mainChanged?.length) out.push({ key: `main:${s.mainChanged.map((m) => `${m.file}@${m.what}`).join(',')}`, text: `**${main} changed files you are editing:** ${changed(s.mainChanged)}. Merge origin/${main} into your branch now, before building on the old version.` });
  if (s.sharedChanged?.length) out.push({ key: `shared:${s.sharedChanged.map((m) => `${m.file}@${m.what}`).join(',')}`, text: `**Shared file changed on ${main}:** ${changed(s.sharedChanged)}. Read the change before building against it, and merge origin/${main} to get it.` });
  for (const r of s.reviewsForMe || []) {
    const what = `**Review for you:** ${clean(r.by, 40)} is waiting for your review of PR #${r.number} ${t(r.title)}${r.since ? ` (asked ${relativeTime(r.since)})` : ''}.`;
    // once: said once in each chat (nudge.mjs); quiet: the same fact when this chat has already said it.
    out.push({ key: `review:${r.number}`, once: true, text: `${what} Tell the user in one line, with who and since when, and offer to review it (the crew review skill).`, quiet: `${what} Already told in this chat: don't bring it up again unless asked.` });
  }
  for (const r of s.ready || []) out.push({ key: `ready:${r.number}`, text: `**Ready to merge:** your PR #${r.number}${r.title ? ` ${t(r.title)}` : ''} is approved and its checks pass. Ask the user once: "Merge it now?" On yes, use the crew merge skill.` });
  for (const f of looksFinished(s)) out.push({ key: `finished:${f.pr}`, text: `**#${f.issue}${f.title ? ` ${t(f.title)}` : ''} looks finished?** Your draft PR #${f.pr} has had no new commits for a day. Ask the user once whether to send it for review (crew finish). If not yet, leave it.` });
  for (const u of s.unreviewed || []) out.push({ key: `unreviewed:${u.number}`, text: `**Merged without review:** PR #${u.number} ${t(u.title)}, by ${clean(u.by, 40)}. Someone should review it.` });
  for (const n of (s.unread || []).slice(0, 3)) out.push({ key: `note:${n.id}`, text: `**Note from ${clean(n.from, 40)}**${n.to === 'all' ? ' to everyone' : ''}: "${clean(n.title, 90)}". Say "open the dashboard" to read or reply.` });
  if ((s.unread || []).length > 3) out.push({ key: `notes:${s.unread.map((n) => n.id).join(',')}`, text: `${s.unread.length - 3} more unread notes in the dashboard.` });
  const up = s.unpushed;
  if (up?.count && up.since && Date.now() - new Date(up.since).getTime() > UNPUSHED_MIN * 60000)
    out.push({ key: `unpushed:${s.branch}:${up.since}`, text: `**Unpushed work:** ${up.count} commit${up.count > 1 ? 's' : ''} on your branch since ${relativeTime(up.since)}. Push (git push) so the team can see it.` });
  return out;
}

/** My draft PRs with commits but no push for a day: probably done, never sent for review. */
export function looksFinished(s, now = Date.now()) {
  return (s.people || []).filter((p) => p.login === s.me && p.pr?.draft && p.state !== 'paused' && p.lastPush && now - new Date(p.lastPush).getTime() > 86400000)
    .map((p) => ({ pr: p.pr.number, issue: p.issue?.number || p.pr.number, title: p.issue?.title || p.pr.title || '' }));
}

/** One suggestion for what to do next, for Claude to offer the user. */
export function nextStep(s) {
  const main = s.main || 'main';
  const mine = (s.people || []).filter((p) => p.login === s.me);
  const here = mine.find((p) => p.branch === s.branch);
  if (s.branch === main) {
    const paused = mine.find((p) => p.state === 'paused' && p.issue);
    if (paused) return `your #${paused.issue.number}${paused.issue.title ? ` ${clean(paused.issue.title, 80)}` : ''} is paused: offer to carry on with it.`;
    if (s.upNext?.length) return `free to pick up: ${s.upNext.slice(0, 3).map((i) => `#${i.number}${i.title ? ` ${clean(i.title, 60)}` : ''}`).join(', ')}.`;
    return 'nothing free: when the user asks for new work, write an issue for it and start it.';
  }
  if (here?.state === 'stale') return `this work has gone stale: offer to send it for review, or to pause it with a note so the team knows.`;
  return null;
}

/** A title cut to fit the status line. */
const short = (x, n = 24) => { const c = clean(x, 200); return c.length > n ? `${c.slice(0, n - 1).trimEnd()}…` : c; };

/** One line for the status line, from the cache. */
export function line(s) {
  if (!s) return 'crew · loading…';
  if (s.problems?.length && !s.me) return `crew · ${s.problems[0]}`;
  const bits = [];
  const mine = s.people?.find((p) => p.login === s.me);
  bits.push(mine?.issue ? `you #${mine.issue.number}${mine.issue.title ? ` ${short(mine.issue.title)}` : ''}` : s.branch === (s.main || 'main') ? `you: on ${s.main || 'main'}` : `you ${s.branch || '?'}`);
  // Ahead of the teammates, so a narrow terminal never cuts it off. Stays until reviewed.
  if (s.reviewsForMe?.length) bits.push(`● ${s.reviewsForMe.length} review${s.reviewsForMe.length > 1 ? 's' : ''} for you`);
  for (const p of (s.people || []).filter((x) => x.login !== s.me).slice(0, 3)) {
    bits.push(`${p.name} ${p.issue ? `#${p.issue.number}` : 'busy'}${p.state === 'stale' ? ' (stale)' : p.state === 'paused' ? ' (paused)' : ''}`);
  }
  const same = (s.clashes || []).filter((x) => x.kind === 'files');
  const c = same.find((x) => x.conflict) || same[0];
  if (c) bits.push(`⚠ ${c.conflict ? 'conflict' : 'clash'} ${c.files[0].split('/').pop()}${c.files.length > 1 ? ` +${c.files.length - 1}` : ''}`);
  if (s.ready?.length) bits.push('ready to merge');
  if (looksFinished(s).length) bits.push(`#${looksFinished(s)[0].issue} looks finished?`);
  if (s.unreviewed?.length) bits.push(`${s.unreviewed.length} merged unreviewed`);
  if (s.mainChanged?.length) bits.push(`⚠ ${s.main || 'main'} changed ${s.mainChanged[0].file.split('/').pop()}`);
  else if (s.sharedChanged?.length) bits.push(`shared ${s.sharedChanged[0].file.split('/').pop()} changed`);
  if (s.unread?.length) bits.push(`✉ ${s.unread.length}`);
  if (s.unpushed?.count) bits.push(`${s.unpushed.count} unpushed`);
  if (s.behind > 0) bits.push(`${s.main || 'main'} +${s.behind}`);
  bits.push(`guard ${s.guard || 'ask'}`);
  return `crew · ${bits.join(' · ')}`;
}

/** The crew version bit for the status line: the version alone when up to date or when the latest is unknown,
 * and the update instruction when a newer release is out. `latest` comes from the cached release check. */
export function versionBit(version, latest) {
  if (!version) return '';
  const a = String(latest || '').split('.').map(Number), b = String(version).split('.').map(Number);
  const behind = a.length === 3 && a.every(Number.isFinite) && [0, 1, 2].some((i) => (a[i] || 0) !== (b[i] || 0)) && (() => { for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); return false; })();
  return behind ? `crew v${version}, ${latest} is out: tell Claude "update crew"` : `crew v${version}`;
}

/** "Since you were last here": what changed since an ISO time. */
export async function digest(root, sinceIso) {
  const cfg = loadConfig(root);
  if (!cfg || cfg.error) return '';
  const day = sinceIso.slice(0, 10);
  const [merged, opened, mentions] = await Promise.all([
    gh(['pr', 'list', '--state', 'merged', '--search', `merged:>=${day}`, '--limit', '20', '--json', 'number,title,author,mergedAt'], root),
    gh(['issue', 'list', '--state', 'open', '--search', `created:>=${day}`, '--limit', '20', '--json', 'number,title,author,createdAt,labels'], root),
    gh(['issue', 'list', '--state', 'all', '--search', `mentions:@me updated:>=${day}`, '--limit', '10', '--json', 'number,title,author,updatedAt'], root),
  ]);
  const since = new Date(sinceIso).getTime();
  const after = (t) => new Date(t).getTime() > since;
  const notes = git(['log', `--since=${sinceIso}`, '--format=- %an: %s', `origin/${cfg.mainBranch}`, '--', 'docs/decisions.md', 'docs/notes.md', 'docs/contract.md'], { cwd: root }) || '';
  const L = [`### Since you were last here (${relativeTime(sinceIso)})`];
  const m = (merged || []).filter((p) => after(p.mergedAt));
  // The crew board (the issue that holds notes) is crew's own, not a task.
  const o = (opened || []).filter((i) => after(i.createdAt) && !(i.labels || []).some((l) => l.name === 'crew:board'));
  const at = (mentions || []).filter((i) => after(i.updatedAt));
  for (const p of m) L.push(`- Merged: PR #${p.number} ${t(p.title)}, by ${clean(nameOf(cfg, p.author?.login), 40)}`);
  // New issues only from the team: on a public repo anyone can open one.
  for (const i of o.filter((x) => isTeam(cfg, x.author?.login))) L.push(`- New issue: #${i.number} ${t(i.title)}, by ${clean(nameOf(cfg, i.author?.login), 40)}`);
  const outsiders = o.filter((x) => !isTeam(cfg, x.author?.login)).length;
  if (outsiders) L.push(`- ${outsiders} new issue${outsiders > 1 ? 's' : ''} from people outside the team (not shown; see GitHub).`);
  for (const i of at) L.push(`- You were mentioned on #${i.number} ${isTeam(cfg, i.author?.login) ? t(i.title) : '(from outside the team, title not shown)'}`);
  if (notes) L.push('- Shared notes changed (read docs/ before starting):', ...notes.split('\n').slice(0, 8).map((x) => `  - ${clean(x.replace(/^- /, ''), 120)}`));
  const unread = [merged ? '' : 'merged pull requests', opened ? '' : 'new issues', mentions ? '' : 'mentions'].filter(Boolean);
  if (unread.length) L.push(`- Could not read ${unread.join(', ')} from GitHub, so there may be more than this. Ask again in a minute; crew doctor says what is wrong.`);
  else if (L.length === 1) L.push('- Nothing new.');
  return `${FENCE_START}\n${L.join('\n')}\n${FENCE_END}`;
}

/** The person's chats at work in this repo now. Read fresh each time, never from the cache. */
export const chatsHere = (root) => { try { return chatMap(root); } catch { return []; } };

export function cached(root) {
  return readCache(root, 'status.json');
}
