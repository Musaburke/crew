// A person's own chats on this computer, so two of them don't change the same file or switch branch under each other.
// Nothing goes to GitHub and it costs no tokens: the guard hook notes each file edit, the end of the chat drops it.
// A chat only appears once it edits a file. One small file per chat, in the .git folder every worktree of the repo
// shares, so chats in different worktrees see each other and two chats never write the same file.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { git, parseJson } from './lib.mjs';

/** A chat with no edit for this long no longer counts as working (it may have been closed without its end hook). */
export const LIVE = 45 * 60000;
const MAX_FILES = 200;

/** The .git folder shared by all worktrees. A worktree's own git folder names it in its "commondir" file.
 * Always the real path: on Windows git writes D:/x and Node D:\x, and the two must compare equal. */
export function commonDir(root, gitDir = git(['rev-parse', '--absolute-git-dir'], { cwd: root })) {
  if (!gitDir) return null;
  let dir = path.resolve(gitDir);
  try { dir = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()); } catch {}
  try { return fs.realpathSync.native(dir); } catch { return dir; }
}
const chatsDir = (root, gitDir) => { const c = commonDir(root, gitDir); return c && path.join(c, 'crew', 'chats'); };
const fileOf = (dir, id) => path.join(dir, `${crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 24)}.json`);

/** Note that this chat is changing a file. Never throws: a note that can't be kept must not stop an edit. */
export function noteEdit(root, id, { rel, branch }, { gitDir, now = Date.now() } = {}) {
  if (!id || !rel) return;
  try {
    const dir = chatsDir(root, gitDir);
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const f = fileOf(dir, id);
    const old = fs.existsSync(f) ? parseJson(fs.readFileSync(f, 'utf8')) : null;
    const files = Object.entries({ ...(old?.root === root && old?.branch === branch ? old.files : {}), [rel]: now })
      .filter(([, t]) => now - t < LIVE).sort((a, b) => b[1] - a[1]).slice(0, MAX_FILES);
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ id, root, branch, at: now, files: Object.fromEntries(files) }));
    fs.renameSync(tmp, f);
  } catch {}
}

/** This person's chats that changed a file lately, newest first, without the chat asking. */
export function liveChats(root, { except, gitDir, now = Date.now() } = {}) {
  const dir = chatsDir(root, gitDir);
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const f = path.join(dir, name);
    try {
      const c = parseJson(fs.readFileSync(f, 'utf8'));
      if (!c || typeof c.at !== 'number' || now - c.at > LIVE) { fs.rmSync(f, { force: true }); continue; }
      if (c.id === except || !fs.existsSync(c.root)) continue;
      out.push({ id: c.id, root: c.root, branch: c.branch || '', at: c.at, files: c.files || {} });
    } catch {}
  }
  return out.sort((a, b) => b.at - a.at);
}

// Solo mode: which chat has which task. GitHub sees one person, so it can't tell their chats apart. One file per task,
// in the same shared .git folder. The file's modified time is the chat's last sign of life, so keeping a claim alive
// can never bring back one that was released.
const claimsDir = (root, gitDir) => { const c = commonDir(root, gitDir); return c && path.join(c, 'crew', 'claims'); };
const claimFile = (dir, n) => path.join(dir, `${Number(n)}.json`);

/** Live claims, newest first. One from a chat that fell quiet, or whose folder is gone, no longer counts. */
export function liveClaims(root, { gitDir, now = Date.now() } = {}) {
  const dir = claimsDir(root, gitDir);
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!/^\d+\.json$/.test(name)) continue;
    try {
      const f = path.join(dir, name);
      const c = parseJson(fs.readFileSync(f, 'utf8'));
      const at = fs.statSync(f).mtimeMs;
      if (c?.id && c.number && now - at <= LIVE && fs.existsSync(c.root)) out.push({ ...c, at });
    } catch {}
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Run fn with the claims folder to itself. Null when it stays busy. A lock left by a crash goes after 10 s. */
function withClaims(root, gitDir, fn) {
  const dir = claimsDir(root, gitDir);
  if (!dir) return null;
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'lock');
  const until = Date.now() + 3000;
  for (;;) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch {
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) { fs.rmSync(lock, { force: true }); continue; } } catch {}
      if (Date.now() > until) return null;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { return fn(dir); } finally { fs.rmSync(lock, { force: true }); }
}

/** Give a task to a chat, unless another live chat has it: { ok, fresh } or { ok: false, by, folder }. `by` is null when
 * the claims could not be read or saved, which is never a yes. `alone` also refuses a folder where another chat has a
 * task. `apart`: the task is about to get a folder of its own, so it doesn't occupy this one. `force` takes it anyway.
 * A chat that moves a folder to another branch lets go of the task it had there. */
export function claimTask(root, id, { number, title = '', branch = '', apart = false, root: at = root }, { alone = false, force = false, gitDir } = {}) {
  try {
    return withClaims(root, gitDir, (dir) => {
      const live = liveClaims(root, { gitDir });
      const had = live.find((c) => c.number === number);
      if (had && had.id !== id && !force) return { ok: false, by: had };
      const here = alone && live.find((c) => c.id !== id && c.number !== number && c.root === root && !c.apart);
      if (here) return { ok: false, by: here, folder: true };
      const mine = had?.id === id;
      const f = claimFile(dir, number);
      const tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ id, number, title: title || (had && had.title) || '', branch, root: at, ...(apart ? { apart } : {}) }));
      fs.renameSync(tmp, f);
      if (branch && !apart) for (const c of live) if (c.id === id && c.number !== number && c.root === at) fs.rmSync(claimFile(dir, c.number), { force: true });
      return { ok: true, fresh: !mine };
    }) || { ok: false, by: null };
  } catch { return { ok: false, by: null }; }
}

/** The chat is still there: its claims stay live. */
export function touchClaims(root, id, { gitDir, now = Date.now() } = {}) {
  if (!id) return;
  for (const c of liveClaims(root, { gitDir, now })) {
    if (c.id === id && now - c.at > 60000) try { fs.utimesSync(claimFile(claimsDir(root, gitDir), c.number), now / 1000, now / 1000); } catch {}
  }
}

/** The id a plain terminal claims with: new every time, since nothing tells two terminals apart. */
export const terminalId = () => `terminal-${process.pid}-${Date.now()}`;

/** Let go of this chat's claims: all of them, or one task. With no chat id (a plain terminal) and a task, that task's
 * claim goes if a terminal made it, never a chat's. */
export function releaseClaims(root, id, number) {
  try {
    const dir = claimsDir(root);
    if ((!id && !number) || !dir || !fs.existsSync(dir)) return;
    withClaims(root, undefined, () => {
      for (const name of fs.readdirSync(dir)) {
        if (!/^\d+\.json$/.test(name) || (number && name !== `${number}.json`)) continue;
        const f = path.join(dir, name);
        const by = String(parseJson(fs.readFileSync(f, 'utf8'))?.id || '');
        if (id ? by === id : by.startsWith('terminal-')) fs.rmSync(f, { force: true });
      }
    });
  } catch {}
}

/** Chats with a changed file or a named task, one entry each: what the map shows. */
export function chatMap(root, opts) {
  const chats = liveChats(root, opts);
  for (const c of liveClaims(root, opts)) {
    if (c.id === opts?.except) continue;
    const task = { number: c.number, title: c.title };
    const had = chats.find((x) => x.id === c.id);
    if (!had) chats.push({ id: c.id, root: c.root, branch: c.branch, at: c.at, files: {}, tasks: [task] });
    else { (had.tasks ||= []).push(task); had.at = Math.max(had.at, c.at); }
  }
  return chats.sort((a, b) => b.at - a.at);
}

/** The chat ended: it is no longer working on anything. */
export function dropChat(root, id) {
  if (!id) return;
  releaseClaims(root, id);
  try { const dir = chatsDir(root); if (dir) fs.rmSync(fileOf(dir, id), { force: true }); } catch {}
}
