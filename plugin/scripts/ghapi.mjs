#!/usr/bin/env node
// A stand-in for the GitHub CLI, for computers without gh (or with gh signed out). It takes the same arguments
// crew passes to gh and prints what gh would, but talks to the GitHub API with crew's own sign-in (auth.mjs).
// Only the gh commands crew uses are here; anything else exits 1. It never asks a question.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { crewToken } from './auth.mjs';
import { githubSlug, parseJson } from './lib.mjs';

/** What GitHub said went wrong. Its message alone is often only "Validation Failed": the reason is in the list beside it. */
function reason(text) {
  const d = parseJson(text);
  if (!d?.message) return /"message":\s*"([^"]+)"/.exec(text)?.[1] || text;
  const why = [].concat(d.errors || []).map((x) => (typeof x === 'string' ? x : x?.message || [x?.field, x?.code].filter(Boolean).join(' '))).filter(Boolean);
  return [d.message, ...why].join('. ');
}

const API = process.env.CREW_GITHUB_API || 'https://api.github.com';

class Fail extends Error {}

// ---------- arguments ----------
/** Split gh-style args into positionals and options. Repeated options collect into arrays. */
export function parseArgs(args) {
  const pos = [], opts = {};
  const bool = new Set(['--draft', '--squash', '--rebase', '--merge', '--delete-branch', '--admin', '--force', '--paginate', '--version', '--approve', '--request-changes', '--comment-only', '--fill', '--comments', '-d']);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('-') && a.length > 1) {
      const eq = /^--([\w-]+)=([\s\S]*)$/.exec(a);
      const key = eq ? eq[1] : a.replace(/^-+/, '');
      const val = eq ? eq[2] : bool.has(a) ? true : args[++i];
      if (key in opts) opts[key] = [].concat(opts[key], val);
      else opts[key] = val;
    } else pos.push(a);
  }
  return { pos, opts };
}
const all = (v) => (v === undefined ? [] : [].concat(v));
/** Labels and people: gh takes them repeated or joined by commas. */
const names = (v) => all(v).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean);
const SHORT = { t: 'title', b: 'body', F: 'body-file', l: 'label', a: 'assignee', m: 'milestone', B: 'base', H: 'head', d: 'draft', L: 'limit', s: 'state', S: 'search', q: 'jq', c: 'comments' };
// What each command understands. Anything else is an error: dropping an option quietly gives a wrong answer that looks right.
const KNOWN = {
  'issue view': 'json jq comments', 'pr view': 'json jq comments',
  'issue list': 'json jq state limit label search', 'pr list': 'json jq state limit label search base head',
  'issue edit': 'add-label remove-label add-assignee remove-assignee title body body-file', 'pr edit': 'add-label remove-label add-reviewer title body body-file',
  'issue comment': 'body body-file', 'pr comment': 'body body-file',
  'issue create': 'title body body-file label assignee milestone', 'pr create': 'title body body-file base head draft label',
  'pr ready': '', 'pr close': 'comment', 'pr merge': 'squash rebase merge delete-branch admin', 'pr diff': '', 'pr checks': '',
  'pr review': 'approve request-changes comment-only body body-file',
};

// ---------- talking to GitHub ----------
export function client(token, f = fetch) {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'crew' };
  async function rest(method, path, body, { accept, raw } = {}) {
    const url = /^https?:/.test(path) ? path : `${API}/${path.replace(/^\//, '')}`;
    const res = await f(url, { method, headers: { ...headers, ...(accept ? { accept } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    if (!res.ok) { const e = new Fail(`GitHub ${res.status}: ${reason(text).slice(0, 300)}`); e.status = res.status; throw e; }
    if (raw) return { text, link: res.headers.get('link') };
    return text ? JSON.parse(text) : null;
  }
  async function graphql(query, variables = {}) {
    const out = await rest('POST', 'graphql', { query, variables });
    if (out?.errors?.length && !out.data) throw new Fail(`GitHub: ${out.errors[0].message}`);
    return out;
  }
  return { rest, graphql };
}

/** owner/name from the origin remote of the folder crew runs in. */
export function repoHere(cwd = process.cwd()) {
  let url = '';
  try { url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
  const [owner, name] = githubSlug(url).split('/');
  return owner && name ? { owner, name, full: `${owner}/${name}` } : null;
}
function branchHere(cwd = process.cwd()) {
  try { return execFileSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
}

// ---------- gh's --json fields, as GraphQL ----------
const FIELDS = {
  author: 'author { login }',
  assignees: 'assignees(first: 20) { nodes { login } }',
  labels: 'labels(first: 30) { nodes { name } }',
  files: 'files(first: 100) { nodes { path additions deletions } }',
  reviewRequests: 'reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { name } } } }',
  reviews: 'reviews(last: 50) { nodes { author { login } state submittedAt } }',
  comments: 'comments(last: 100) { nodes { author { login } body createdAt } }',
  statusCheckRollup: 'commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } }',
};
const SCALARS = new Set(['number', 'title', 'body', 'url', 'state', 'createdAt', 'updatedAt', 'mergedAt', 'closedAt', 'isDraft', 'headRefName', 'baseRefName', 'mergeable', 'reviewDecision', 'id']);
export function selection(json) {
  return String(json || 'number').split(',').map((f) => f.trim()).filter(Boolean).map((f) => {
    if (FIELDS[f]) return FIELDS[f];
    if (SCALARS.has(f)) return f;
    throw new Fail(`crew's GitHub helper does not know the field "${f}".`);
  }).join(' ');
}
/** GraphQL's { nodes: [...] } become plain lists, the way gh prints them. */
export function shape(node, json) {
  if (!node) return node;
  const out = {};
  for (const f of String(json || 'number').split(',').map((x) => x.trim()).filter(Boolean)) {
    if (f === 'statusCheckRollup') out[f] = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes || [];
    else if (f === 'reviewRequests') out[f] = (node.reviewRequests?.nodes || []).map((n) => n.requestedReviewer || {}).map((r) => (r.login ? { __typename: 'User', login: r.login } : { __typename: 'Team', name: r.name }));
    else if (node[f] && typeof node[f] === 'object' && Array.isArray(node[f].nodes)) out[f] = node[f].nodes;
    else out[f] = node[f] ?? (f === 'reviewDecision' ? '' : null);
  }
  return out;
}

const STATES = { open: '[OPEN]', closed: '[CLOSED]', merged: '[MERGED]', all: null };

// ---------- the commands ----------
async function issueOrPrList(kind, o, gh, repo) {
  const state = String(o.state || 'open').toLowerCase();
  const limit = Math.min(Number(o.limit) || 30, 100);
  const sel = selection(o.json);
  let nodes;
  if (o.search || o.label) {
    const q = [o.base ? `base:"${o.base}"` : '', o.head ? `head:"${o.head}"` : '', `repo:${repo.full}`, kind === 'issue' ? 'is:issue' : 'is:pr', state === 'all' ? '' : `is:${state}`, ...names(o.label).map((l) => `label:"${l}"`), o.search || ''].filter(Boolean).join(' ');
    const type = kind === 'issue' ? 'Issue' : 'PullRequest';
    const r = await gh.graphql(`query($q: String!, $n: Int!) { search(query: $q, type: ISSUE, first: $n) { nodes { ... on ${type} { ${sel} } } } }`, { q, n: limit });
    nodes = r.data.search.nodes.filter((n) => n && Object.keys(n).length);
  } else {
    const conn = kind === 'issue' ? 'issues' : 'pullRequests';
    const states = STATES[state];
    const ends = [o.head && `, headRefName: ${JSON.stringify(o.head)}`, o.base && `, baseRefName: ${JSON.stringify(o.base)}`].filter(Boolean).join('');
    const r = await gh.graphql(`query($o: String!, $r: String!, $n: Int!) { repository(owner: $o, name: $r) { ${conn}(first: $n${states ? `, states: ${states}` : ''}${ends}, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ${sel} } } } }`, { o: repo.owner, r: repo.name, n: limit });
    nodes = r.data.repository[conn].nodes;
  }
  return JSON.stringify(nodes.map((n) => shape(n, o.json)));
}

async function viewOne(kind, n, o, gh, repo, cwd) {
  const sel = selection(o.json);
  if (kind === 'pr' && !n) {
    const head = branchHere(cwd);
    const r = await gh.graphql(`query($o: String!, $r: String!, $h: String!) { repository(owner: $o, name: $r) { pullRequests(headRefName: $h, first: 1, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ${sel} } } } }`, { o: repo.owner, r: repo.name, h: head });
    const node = r.data.repository.pullRequests.nodes[0];
    if (!node) throw new Fail(`no pull requests found for branch "${head}"`);
    return JSON.stringify(shape(node, o.json));
  }
  const field = kind === 'issue' ? 'issue' : 'pullRequest';
  const r = await gh.graphql(`query($o: String!, $r: String!, $n: Int!) { repository(owner: $o, name: $r) { ${field}(number: $n) { ${sel} } } }`, { o: repo.owner, r: repo.name, n: Number(n) });
  const node = r.data.repository[field];
  if (!node) throw new Fail(`Could not find ${kind} #${n}`);
  return JSON.stringify(shape(node, o.json));
}

async function me(gh) { return (await gh.rest('GET', 'user')).login; }

async function editIssue(n, o, gh, repo) {
  const base = `repos/${repo.full}/issues/${n}`;
  const add = names(o['add-label']);
  if (add.length) await gh.rest('POST', `${base}/labels`, { labels: add });
  for (const l of names(o['remove-label'])) await gh.rest('DELETE', `${base}/labels/${encodeURIComponent(l)}`).catch((e) => { if (e.status !== 404) throw e; });
  const who = async (list) => Promise.all(list.map(async (l) => (l === '@me' ? me(gh) : l)));
  const addA = await who(names(o['add-assignee']));
  if (addA.length) await gh.rest('POST', `${base}/assignees`, { assignees: addA });
  const remA = await who(names(o['remove-assignee']));
  if (remA.length) await gh.rest('DELETE', `${base}/assignees`, { assignees: remA });
  if (o.title || o.body) await gh.rest('PATCH', base, { ...(o.title ? { title: o.title } : {}), ...(o.body ? { body: o.body } : {}) });
  return '';
}

async function comment(n, body, gh, repo) {
  return (await gh.rest('POST', `repos/${repo.full}/issues/${n}/comments`, { body })).html_url;
}

async function milestoneNumber(title, gh, repo) {
  const list = await gh.rest('GET', `repos/${repo.full}/milestones?state=all&per_page=100`);
  const m = list.find((x) => x.title.toLowerCase() === String(title).toLowerCase());
  if (!m) throw new Fail(`could not find milestone "${title}"`);
  return m.number;
}

/** A tiny jq: just the shapes crew uses (".login", ".a.b", "[.[].login]", "length", "[.a[] | {b, c: .d}]"). */
export function jq(data, expr) {
  const e = String(expr).trim();
  const path = (v, p) => p.split('.').filter(Boolean).reduce((x, k) => (x == null ? x : x[k]), v);
  const many = /^\[\.\[\]((?:\.[\w-]+)*)\]$/.exec(e);
  if (many) return JSON.stringify((Array.isArray(data) ? data : []).map((x) => path(x, many[1])));
  const pick = /^\[((?:\.[\w-]+)*)\.?\[\] \| \{([^{}]+)\}\]$/.exec(e);
  if (pick) {
    const keys = pick[2].split(',').map((k) => k.split(':').map((x) => x.trim()));
    return JSON.stringify((path(data, pick[1]) || []).map((x) => Object.fromEntries(keys.map(([k, from]) => [k, path(x, from || k) ?? null]))));
  }
  if (e === 'length') return String(data?.length ?? 0);
  if (/^(\.[\w-]+)+$/.test(e) || e === '.') { const v = e === '.' ? data : path(data, e); return typeof v === 'string' ? v : JSON.stringify(v ?? null); }
  throw new Fail(`crew's GitHub helper cannot run the jq "${e}".`);
}

async function api(pos, o, gh) {
  const target = pos[0];
  const method = String(o.X || o.method || (o.f || o.F || o.field || o['raw-field'] ? 'POST' : 'GET')).toUpperCase();
  const fields = {};
  for (const kv of [...all(o.f), ...all(o['raw-field'])]) { const i = kv.indexOf('='); fields[kv.slice(0, i)] = kv.slice(i + 1); }
  // -F, as in gh: whole numbers, true, false and null go as themselves, not as text.
  for (const kv of [...all(o.F), ...all(o.field)]) { const i = kv.indexOf('='), v = kv.slice(i + 1); fields[kv.slice(0, i)] = /^(-?\d+|true|false|null)$/.test(v) ? JSON.parse(v) : v; }
  const accept = all(o.H).map((h) => /^accept:\s*(.+)$/i.exec(h)?.[1]).find(Boolean);
  let data;
  if (target === 'graphql') {
    const { query, ...vars } = fields;
    data = await gh.graphql(query, vars);
  } else if (accept && /raw|diff/.test(accept)) {
    return (await gh.rest(method, target, method === 'GET' ? undefined : fields, { accept, raw: true })).text;
  } else if (o.paginate && method === 'GET') {
    data = [];
    let url = target + (target.includes('?') ? '&' : '?') + 'per_page=100';
    for (let page = 0; url && page < 20; page++) {
      const r = await gh.rest('GET', url, undefined, { raw: true });
      data.push(...JSON.parse(r.text));
      url = /<([^>]+)>;\s*rel="next"/.exec(r.link || '')?.[1] || null;
    }
  } else data = await gh.rest(method, target, method === 'GET' ? undefined : fields);
  const expr = o.jq || o.q;
  return expr ? jq(data, expr) : JSON.stringify(data);
}

export async function ghapi(args, { token, f = fetch, cwd = process.cwd() } = {}) {
  // --comment carries text for pr close, and none for pr review.
  if (args[0] === 'pr' && args[1] === 'review') args = args.map((a) => (a === '--comment' ? '--comment-only' : a));
  const { pos, opts } = parseArgs(args);
  const o = pos[0] === 'api' ? opts : Object.fromEntries(Object.entries(opts).map(([k, v]) => [SHORT[k] || k, v]));
  if (o['body-file']) o.body = fs.readFileSync(o['body-file'] === '-' ? 0 : o['body-file'], 'utf8');
  const [group, verb, ...rest] = pos;
  if (o.version) return 'gh (crew stand-in)';
  if (group === 'auth' && verb === 'token') { if (!token) throw new Fail('not signed in'); return token; }
  if (!token) throw new Fail('Not signed in to GitHub. Run: crew login');
  const gh = client(token, f);
  if (group === 'api') return api([verb, ...rest], o, gh);
  const repo = repoHere(cwd);
  if (!repo) throw new Fail('This folder has no GitHub remote.');
  const R = `repos/${repo.full}`;
  const known = KNOWN[`${group} ${verb}`];
  const odd = known === undefined ? null : Object.keys(o).find((k) => !known.split(' ').includes(k));
  if (odd) throw new Fail(`crew's GitHub helper does not know "--${odd}" for "gh ${group} ${verb}", so nothing was done.${known ? ` It knows: ${known.split(' ').map((k) => `--${k}`).join(', ')}.` : ''}`);
  // No --json: the parts a person would read, not just the number.
  if (['view', 'list'].includes(verb) && KNOWN[`${group} ${verb}`] && !o.json) o.json = verb === 'list' ? 'number,title,state' : `number,title,state,url,author,labels,body${o.comments ? ',comments' : ''}`;
  // As in gh, a pr command without a number means the pull request of the branch you are on.
  const n = rest[0] || (group === 'pr' && ['edit', 'comment', 'ready', 'close', 'merge', 'review'].includes(verb) ? String(JSON.parse(await viewOne('pr', '', { json: 'number' }, gh, repo, cwd)).number) : undefined);
  switch (`${group} ${verb}`) {
    case 'issue view': case 'pr view': case 'issue list': case 'pr list': {
      const out = await (verb === 'view' ? viewOne(group, n, o, gh, repo, cwd) : issueOrPrList(group, o, gh, repo));
      return o.jq ? jq(JSON.parse(out), o.jq) : out;
    }
    case 'issue edit': return editIssue(n, o, gh, repo);
    case 'issue comment': case 'pr comment': return comment(n, o.body || '', gh, repo);
    case 'issue create': {
      const body = { title: o.title, body: o.body || '' };
      if (o.milestone) body.milestone = await milestoneNumber(o.milestone, gh, repo);
      if (o.assignee) body.assignees = await Promise.all(names(o.assignee).map(async (l) => (l === '@me' ? me(gh) : l)));
      if (o.label) body.labels = names(o.label);
      return (await gh.rest('POST', `${R}/issues`, body)).html_url;
    }
    case 'pr create': {
      const pr = await gh.rest('POST', `${R}/pulls`, { title: o.title, body: o.body || '', base: o.base || (await gh.rest('GET', R)).default_branch, head: o.head || branchHere(cwd), draft: Boolean(o.draft) });
      if (o.label) await gh.rest('POST', `${R}/issues/${pr.number}/labels`, { labels: names(o.label) });
      return pr.html_url;
    }
    case 'pr edit': {
      const add = names(o['add-reviewer']);
      if (add.length) await gh.rest('POST', `${R}/pulls/${n}/requested_reviewers`, { reviewers: add });
      await editIssue(n, o, gh, repo); // GitHub keeps a pull request's title, text and labels with the issues
      return '';
    }
    case 'pr ready': {
      const pr = await gh.rest('GET', `${R}/pulls/${n}`);
      await gh.graphql('mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { number } } }', { id: pr.node_id });
      return '';
    }
    case 'pr close': {
      if (o.comment) await comment(n, o.comment, gh, repo);
      await gh.rest('PATCH', `${R}/pulls/${n}`, { state: 'closed' });
      return '';
    }
    case 'pr merge': {
      const pr = await gh.rest('GET', `${R}/pulls/${n}`);
      await gh.rest('PUT', `${R}/pulls/${n}/merge`, { merge_method: o.squash ? 'squash' : o.rebase ? 'rebase' : 'merge', ...(o.squash ? { commit_title: `${pr.title} (#${pr.number})` } : {}) });
      if (o['delete-branch'] && pr.head?.repo?.full_name === repo.full) await gh.rest('DELETE', `${R}/git/refs/heads/${pr.head.ref.split('/').map(encodeURIComponent).join('/')}`).catch(() => {});
      return '';
    }
    case 'pr diff': {
      const target = n || (await JSON.parse(await viewOne('pr', '', { json: 'number' }, gh, repo, cwd)).number);
      return (await gh.rest('GET', `${R}/pulls/${target}`, undefined, { accept: 'application/vnd.github.diff', raw: true })).text;
    }
    case 'pr review': {
      const event = o.approve ? 'APPROVE' : o['request-changes'] ? 'REQUEST_CHANGES' : 'COMMENT';
      await gh.rest('POST', `${R}/pulls/${n}/reviews`, { event, ...(o.body ? { body: o.body } : {}) });
      return '';
    }
    case 'pr checks': {
      const pr = JSON.parse(await viewOne('pr', n, { json: 'statusCheckRollup' }, gh, repo, cwd));
      const lines = pr.statusCheckRollup.map((c) => `${c.name || c.context}\t${(c.conclusion || c.state || c.status || '').toLowerCase()}`);
      return lines.join('\n') || 'no checks reported';
    }
    case 'label create': {
      const body = { name: n, color: o.color || 'ededed', description: o.description || '' };
      try { await gh.rest('POST', `${R}/labels`, body); } catch (e) {
        if (e.status !== 422 || !o.force) throw e;
        await gh.rest('PATCH', `${R}/labels/${encodeURIComponent(n)}`, { new_name: n, color: body.color, description: body.description });
      }
      return '';
    }
    case 'label list': {
      const list = await gh.rest('GET', `${R}/labels?per_page=100`);
      return JSON.stringify(list.map((l) => ({ name: l.name })));
    }
    case 'repo view': {
      const r = await gh.graphql('query($o: String!, $r: String!) { repository(owner: $o, name: $r) { viewerPermission nameWithOwner id databaseId owner { login } } }', { o: repo.owner, r: repo.name });
      const data = r.data.repository;
      const picked = o.json ? Object.fromEntries(String(o.json).split(',').map((k) => [k, data[k]])) : data;
      return o.q || o.jq ? jq(picked, o.q || o.jq) : JSON.stringify(picked);
    }
    default: throw new Fail(`crew's GitHub helper does not handle "gh ${group} ${verb}".`);
  }
}

/** The token crew uses without gh: its own sign-in, else GH_TOKEN / GITHUB_TOKEN. */
export async function standInToken() {
  return (await crewToken()) || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || null;
}

if (process.argv[1]?.endsWith('ghapi.mjs')) {
  standInToken()
    .then((token) => ghapi(process.argv.slice(2), { token }))
    // Exit only once everything is written: leaving at once cuts an answer over 64 KB short.
    .then((out) => process.stdout.write(out || '', () => process.exit(0)))
    .catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
}
