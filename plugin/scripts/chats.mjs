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

/** The chat ended: it is no longer working on anything. */
export function dropChat(root, id) {
  if (!id) return;
  try { const dir = chatsDir(root); if (dir) fs.rmSync(fileOf(dir, id), { force: true }); } catch {}
}
