// A person's own chats on one computer: the real guard and end-of-chat hooks, on real repos and worktrees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIVE, liveChats, noteEdit } from '../scripts/chats.mjs';
import { render } from '../scripts/status.mjs';

const script = (n) => fileURLToPath(new URL(`../scripts/${n}.mjs`, import.meta.url));
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew chats ')));
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function repo(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 't@t'); g(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'init'); g(dir, 'switch', '-qc', 'me/1-x');
  return g(dir, 'rev-parse', '--show-toplevel'); // as git spells it, so Windows paths compare equal
}
function hook(name, input) {
  const env = { ...process.env, CREW_TEST: '1', CREW_AS: 'me' };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [script(name)], { input: JSON.stringify(input), encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}
const edit = (cwd, id, file) => hook('guard', { tool_name: 'Edit', cwd, session_id: id, tool_input: { file_path: path.resolve(cwd, file) } });
const said = (o) => [o?.hookSpecificOutput?.permissionDecision || 'allow', o?.hookSpecificOutput?.permissionDecisionReason || ''];

test('two chats, one file: the second is asked once; its own files and other files are never asked about', () => {
  const r = repo('same');
  assert.equal(said(edit(r, 'A', 'a.txt'))[0], 'allow');
  assert.equal(said(edit(r, 'A', 'a.txt'))[0], 'allow');
  assert.equal(said(edit(r, 'B', 'b.txt'))[0], 'allow');
  const [what, why] = said(edit(r, 'B', 'a.txt'));
  assert.equal(what, 'ask');
  assert.match(why, /another of your chats changed a\.txt just now in this same folder/);
  assert.equal(said(edit(r, 'B', 'a.txt'))[0], 'allow');
});

test('worktrees of one repo see each other, and a file in another worktree is judged on that worktree\'s branch', () => {
  const r = repo('trees');
  const wt = path.join(tmp, 'trees-2');
  g(r, 'worktree', 'add', '-q', '-b', 'me/2-y', wt, 'main');
  edit(r, 'A', 'a.txt');
  const [what, why] = said(edit(wt, 'B', 'a.txt'));
  assert.equal(what, 'ask');
  assert.match(why, /on me\/1-x/);
  // Chat A, opened in the first folder, edits a file of the second: noted there.
  edit(r, 'A', path.join(wt, 'c.txt'));
  assert.equal(liveChats(r).find((c) => c.id === 'A').branch, 'me/2-y');
  // A worktree on main is main, wherever the chat was opened.
  const onMain = path.join(tmp, 'trees-main');
  g(r, 'worktree', 'add', '-q', onMain, 'main');
  assert.equal(said(edit(r, 'A', path.join(onMain, 'a.txt')))[0], 'deny');
});

test('a chat is only listed after an edit, and goes when it ends or falls quiet; a refused edit is not listed', () => {
  const r = repo('ends');
  hook('guard', { tool_name: 'Bash', cwd: r, session_id: 'A', tool_input: { command: 'ls' } });
  assert.equal(liveChats(r).length, 0);
  edit(r, 'A', 'a.txt');
  assert.equal(liveChats(r).length, 1);
  assert.equal(liveChats(r, { except: 'A' }).length, 0);
  hook('handoff', { cwd: r, session_id: 'A' });
  assert.equal(liveChats(r).length, 0);
  assert.equal(said(edit(r, 'B', 'a.txt'))[0], 'allow');
  noteEdit(r, 'old', { rel: 'a.txt', branch: 'me/1-x' }, { now: Date.now() - LIVE - 1000 });
  assert.deepEqual(liveChats(r).map((c) => c.id), ['B']);
  g(r, 'switch', '-q', 'main');
  assert.equal(said(edit(r, 'C', 'a.txt'))[0], 'deny');
  assert.deepEqual(liveChats(r).map((c) => c.id), ['B']);
});

test('guard off asks nothing; warn says it without stopping', () => {
  const r = repo('modes');
  const mode = (m) => { fs.mkdirSync(path.join(r, '.git', 'crew'), { recursive: true }); fs.writeFileSync(path.join(r, '.git', 'crew', 'guard.json'), JSON.stringify({ mode: m })); };
  edit(r, 'A', 'a.txt');
  mode('off');
  assert.equal(edit(r, 'B', 'a.txt'), null);
  mode('warn');
  assert.match(edit(r, 'C', 'a.txt').systemMessage, /another of your chats changed a\.txt/);
});

test('status lists the other chats, never the one asking', () => {
  const s = { me: 'me', repo: 'o/r', branch: 'me/1-x', main: 'main', guard: 'ask', people: [], clashes: [], upNext: [], problems: [] };
  const chats = [{ id: 'A', root: '/r', branch: 'me/1-x', at: Date.now(), files: { 'a.txt': 1 } }, { id: 'B', root: '/r2', branch: 'me/2-y', at: Date.now(), files: { 'b.txt': 1 } }];
  const out = render(s, { chat: 'A', chats });
  assert.match(out, /Your other chats on this computer\n- On me\/2-y, last edit just now: b\.txt/);
  assert.doesNotMatch(out, /a\.txt/);
  assert.doesNotMatch(render(s, { chat: 'A', chats: chats.slice(0, 1) }), /other chats/);
});
