// Notes and handoffs from the command line and from Claude. Every post goes through the outbox: it is saved first,
// then sent, and removed only once GitHub has it. Each one carries a random id in its marker, so a retry after a
// lost answer finds the first try instead of posting twice. Handoffs cost no model and no tokens: they come from git.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { git, run, readCache, writeCache, cacheDir, issueFromBranch, loadConfig, toPosix, testAs, githubSlug } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEEK = 7 * 86400000;

export const newCid = () => crypto.randomBytes(9).toString('hex');
export function repoOf(root) {
  const full = githubSlug(git(['remote', 'get-url', 'origin'], { cwd: root }));
  const [owner, name] = full.split('/');
  return owner && name && /^[\w.-]+$/.test(owner) && /^[\w.-]+$/.test(name) ? { owner, name } : null;
}

// ---------- the outbox ----------
export const readOutbox = (root) => (Array.isArray(readCache(root, 'outbox.json')) ? readCache(root, 'outbox.json') : []);
export function queue(root, entry) {
  const box = readOutbox(root).filter((e) => e.cid !== entry.cid);
  box.push({ ...entry, at: entry.at || Date.now(), tries: entry.tries || 0 });
  writeCache(root, 'outbox.json', box);
}
/** Send the outbox in the background, so a hook never waits on GitHub. */
export function flushLater(root) {
  if (!readOutbox(root).length) return;
  spawn(process.execPath, [path.join(HERE, 'crew.mjs'), 'outbox'], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, CLAUDE_PROJECT_DIR: root } }).unref();
}

/** Worth trying again later: offline, GitHub down or busy, or a sign-in that expired (it works again after signing in). Anything else (a rule said no) never will work. */
const retryable = (e) => !e?.status || e.status >= 500 || e.status === 401 || e.status === 429 || (e.status === 403 && /too many/i.test(e.message || ''));

/** Post one entry. { ok, id, activity } when GitHub has it; { ok:false, keep } when it should stay queued. */
export async function send(root, entry, core) {
  const token = run('gh', ['auth', 'token'], { timeout: 5000 });
  const repo = repoOf(root);
  if (!token || !repo) return { ok: false, keep: true, error: token ? 'This repo has no GitHub remote.' : 'Not signed in to GitHub.' };
  const c = core || (await import('../server/core.mjs'));
  try {
    const out = await c.postOnce(c.github(token, repo), repo, entry);
    return out.ok ? out : { ok: false, keep: false, error: out.error };
  } catch (e) {
    return { ok: false, keep: retryable(e), error: e.message };
  }
}

/** Send everything waiting. Entries a week old, or ones GitHub refused, are dropped (and remembered in dropped.json). */
export async function flush(root, core) {
  const lock = path.join(cacheDir(root), 'outbox.lock');
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); } catch {
    try { if (Date.now() - fs.statSync(lock).mtimeMs < 60000) return { sent: 0, left: readOutbox(root).length }; fs.writeFileSync(lock, String(process.pid)); } catch { return { sent: 0, left: 0 }; }
  }
  let sent = 0;
  try {
    for (const e of readOutbox(root)) {
      const r = await send(root, e, core);
      const box = readOutbox(root);
      const rest = box.filter((x) => x.cid !== e.cid);
      if (r.ok) sent++;
      else if (r.keep && Date.now() - e.at < WEEK) rest.push({ ...e, tries: (e.tries || 0) + 1, error: r.error });
      else writeCache(root, 'dropped.json', [...(readCache(root, 'dropped.json') || []).slice(-9), { ...e, error: r.error, droppedAt: Date.now() }]);
      writeCache(root, 'outbox.json', rest);
    }
  } finally { fs.rmSync(lock, { force: true }); }
  return { sent, left: readOutbox(root).length };
}

/** Tell the team which crew this computer runs (the Members page shows it): when it changed, and again once a week in
 * case the comment was lost. One GitHub write per new version. Goes out with the outbox. */
export function noteVersion(root, me, version, now = Date.now()) {
  if (!me || !version || testAs()) return false;
  const last = readCache(root, 'version-sent.json');
  if (last && last.v === version && last.me === me && now - last.at < WEEK) return false;
  queue(root, { cid: 'crewversion', kind: 'version', to: 'all', text: version });
  writeCache(root, 'version-sent.json', { v: version, me, at: now });
  return true;
}

// ---------- sessions and handoffs ----------
/** Called at session start: where HEAD was, so the end of the chat knows what this chat did. */
export function markSessionStart(root, id, now = Date.now()) {
  if (!id) return;
  const all = readCache(root, 'sessions.json') || {};
  for (const [k, v] of Object.entries(all)) if (now - (v?.at || 0) > 3 * 86400000) delete all[k];
  if (!all[id]) all[id] = { head: git(['rev-parse', 'HEAD'], { cwd: root }) || null, at: now };
  writeCache(root, 'sessions.json', all);
}

/** Next / Watch out lines Claude keeps while it works. */
export const scratchFile = (root) => path.join(cacheDir(root), 'scratch.md');
export function readScratch(text) {
  const get = (label) => new RegExp(`^\\s*(?:[-*]\\s*)?${label}:\\s*(.+)$`, 'mi').exec(text || '')?.[1].trim() || '';
  return { next: get('Next'), watch: get('Watch out') };
}

const list = (files, max = 6) => (files.length > max ? `${files.slice(0, max).join(', ')} (+${files.length - max} more)` : files.join(', '));

/** The handoff text for one chat, from git alone. Null when the chat did no work on a task branch (nothing posted). */
export function buildHandoff({ branch, commits, changed, uncommitted, scratch, main = 'main' }) {
  const n = issueFromBranch(branch);
  if (!n || branch === main) return null;
  if (!commits.length && !changed.length && !uncommitted.length) return null;
  const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
  const L = [`Handoff on #${n}`];
  L.push(`Done: ${commits.length ? clip(commits.slice(0, 5).join('; '), 400) + (commits.length > 5 ? ` (+${commits.length - 5} more commits)` : '') : 'no commits this chat'}`);
  L.push(`Next: ${clip(scratch.next || 'not written down: read the last commits and the task', 300)}`);
  L.push(`Watch out: ${clip(scratch.watch || 'nothing noted', 300)}`);
  if (changed.length) L.push(`Changed: ${list(changed)}`);
  if (uncommitted.length) L.push(`Uncommitted: ${list(uncommitted)} (only on this computer)`);
  return { about: `#${n}`, text: L.join('\n') };
}

/** Gather what one chat did, from git. */
export function sessionWork(root, start) {
  const cfg = loadConfig(root);
  const main = cfg?.mainBranch || 'main';
  const branch = git(['branch', '--show-current'], { cwd: root }) || '';
  const head = start?.head;
  // Only this chat's own commits: a pull or a merge of main brings in teammates' work, which is not "Done" here.
  const onMain = git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${main}`], { cwd: root });
  const range = head ? [`${head}..HEAD`, ...(onMain ? [`^${onMain}`] : [])] : null;
  const commits = range ? (git(['log', '--no-merges', '--format=%s', ...range], { cwd: root }) || '').split('\n').filter(Boolean).reverse() : [];
  const changed = range ? [...new Set((git(['log', '--no-merges', '--name-only', '--format=', ...range], { cwd: root }) || '').split('\n').filter(Boolean).map(toPosix))] : [];
  const uncommitted = (run('git', ['status', '--porcelain'], { cwd: root, trim: false }) || '').split('\n').filter(Boolean).map((l) => toPosix(l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, '')));
  let scratch = { next: '', watch: '' };
  try { scratch = readScratch(fs.readFileSync(scratchFile(root), 'utf8')); } catch {}
  return { branch, commits, changed, uncommitted, scratch, main };
}

// ---------- unread notes, for the status line and the mid-chat nudge ----------
const BOARD_QUERY = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { issues(labels: ["crew:board"], states: OPEN, first: 1) { nodes { comments(last: 40) { nodes { databaseId body createdAt author { login } reactions(content: EYES, first: 20) { nodes { user { login } } } } } } } } }`;

/** Notes to me (or to everyone) from a teammate in the last 2 weeks that I haven't marked read. Handoffs mention nobody
 * and stay out of the count. Pure, for tests: `comments` as GitHub returns them. */
export function unreadFrom(comments, me, isTeam, now = Date.now()) {
  const lower = (s) => String(s || '').toLowerCase();
  const out = [];
  for (const c of comments || []) {
    const m = /<!--\s*crew:note((?:\s+[^\s>]+)*)\s*-->/.exec(c.body || '');
    if (!m) continue;
    const attrs = Object.fromEntries(m[1].trim().split(/\s+/).filter((p) => p.includes('=')).map((p) => { const i = p.indexOf('='); try { return [p.slice(0, i), decodeURIComponent(p.slice(i + 1))]; } catch { return [p.slice(0, i), '']; } }));
    const who = c.author?.login;
    if (!who || lower(who) === lower(me) || !isTeam(who)) continue;
    if (attrs.deleted === '1' || attrs.kind === 'handoff') continue;
    // 'all', or one or more logins joined by commas.
    const to = String(attrs.to || 'all');
    const named = to === 'all' ? [] : to.split(',').map((l) => lower(l.replace(/^@/, '')));
    if (to !== 'all' && !named.includes(lower(me))) continue;
    if (now - Date.parse(c.createdAt) > 14 * 86400000) continue;
    if ((c.reactions?.nodes || []).some((r) => lower(r.user?.login) === lower(me))) continue;
    const title = (c.body || '').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*(?:@[A-Za-z0-9-]{1,39}\s+)+/, '').trim().split('\n')[0] || 'Note';
    out.push({ id: String(c.databaseId), from: who, to: to === 'all' ? 'all' : 'you', title });
  }
  return out;
}

export async function readUnread(root, me, isTeam, runAsync) {
  const repo = repoOf(root);
  if (!repo || !me) return [];
  const out = await runAsync('gh', ['api', 'graphql', '-f', `query=${BOARD_QUERY}`, '-f', `owner=${repo.owner}`, '-f', `name=${repo.name}`], { cwd: root, timeout: 12000 });
  try { return unreadFrom(JSON.parse(out)?.data?.repository?.issues?.nodes?.[0]?.comments?.nodes, me, isTeam); } catch { return []; }
}
