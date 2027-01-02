// The guard as Claude Code runs it: a real process, real repos on disk, odd paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GUARD = fileURLToPath(new URL('../scripts/guard.mjs', import.meta.url));
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew guard ')));
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

function repo(name, crew = { areas: { site: { paths: ['site/**'] }, api: { paths: ['api/**'] } }, shared: ['types.ts'], people: [{ name: 'Me', github: 'me', area: 'site' }, { name: 'Ali', github: 'ali', area: 'api' }] }, branch = 'main') {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  g(dir, 'init', '-q', '-b', branch);
  g(dir, 'config', 'user.email', 't@t'); g(dir, 'config', 'user.name', 't');
  if (crew !== null) fs.writeFileSync(path.join(dir, 'crew.json'), typeof crew === 'string' ? crew : JSON.stringify({ mainBranch: branch, ...crew }));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'init');
  return dir;
}
function run(input, env = {}) {
  const r = spawnSync(process.execPath, [GUARD], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CREW_TEST: '1', CREW_AS: 'me', ...env } });
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout ? JSON.parse(r.stdout) : null;
  return out?.hookSpecificOutput?.permissionDecision || (out?.systemMessage ? 'warn' : 'allow');
}
const edit = (cwd, file, tool = 'Edit') => ({ tool_name: tool, cwd, tool_input: tool === 'NotebookEdit' ? { notebook_path: file } : { file_path: file } });
const bash = (cwd, command) => ({ tool_name: 'Bash', cwd, tool_input: { command } });

test('main: every edit tool, relative and absolute paths, paths with spaces', () => {
  const r = repo('on main');
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) assert.equal(run(edit(r, path.join(r, 'x.txt'), tool)), 'deny', tool);
  assert.equal(run(edit(r, 'rel/x.txt')), 'deny');
  assert.equal(run(edit(r, path.join(r, 'dir with space', 'é.txt'))), 'deny');
  assert.equal(run(edit(r, path.join(tmp, 'elsewhere.txt'))), 'allow'); // outside the repo
  assert.equal(run(edit(r, path.join(os.homedir(), '.claude', 'x.md'))), 'allow');
});

test('custom main branch name, detached HEAD', () => {
  const r = repo('trunk', undefined, 'trunk');
  assert.equal(run(edit(r, path.join(r, 'x'))), 'deny');
  assert.equal(run(bash(r, 'git push origin trunk')), 'deny');
  g(r, 'checkout', '-q', '--detach');
  assert.equal(run(edit(r, path.join(r, 'site/x'))), 'allow'); // detached: not on main
});

test('repos without crew, or with broken crew.json, are left alone', () => {
  const none = repo('no crew', null);
  assert.equal(run(edit(none, path.join(none, 'x'))), 'allow');
  const bad = repo('bad json', '{ nope');
  assert.equal(run(edit(bad, path.join(bad, 'x'))), 'allow');
  assert.equal(run(edit(tmp, path.join(tmp, 'x'))), 'allow'); // not a git repo at all
});

test('areas on a branch: own, other, shared, symlinked path, worktree', () => {
  const r = repo('branch');
  g(r, 'switch', '-qc', 'me/1-x');
  assert.equal(run(edit(r, path.join(r, 'site/a.ts'))), 'allow');
  assert.equal(run(edit(r, path.join(r, 'api/a.ts'))), 'ask');
  assert.equal(run(edit(r, path.join(r, 'types.ts'))), 'ask');
  assert.equal(run(edit(r, path.join(r, 'readme.md'))), 'allow');
  const link = path.join(tmp, 'link-to-branch');
  let linked = true;
  try { fs.symlinkSync(r, link, 'junction'); } catch { linked = false; } // Windows without developer mode
  if (linked) assert.equal(run(edit(link, path.join(link, 'api/a.ts'))), 'ask');
  const wt = path.join(tmp, 'wt');
  g(r, 'worktree', 'add', '-q', wt, '-b', 'me/2-y');
  assert.equal(run(edit(wt, path.join(wt, 'api/b.ts'))), 'ask');
  assert.equal(run(edit(wt, path.join(wt, 'site/b.ts'))), 'allow');
});

test('unknown person (not in crew.json, or not signed in): still kept off main, no area asks', () => {
  const r = repo('stranger');
  assert.equal(run(edit(r, path.join(r, 'x')), { CREW_AS: 'nobody' }), 'deny');
  g(r, 'switch', '-qc', 'x/1-y');
  assert.equal(run(edit(r, path.join(r, 'api/a.ts')), { CREW_AS: 'nobody' }), 'allow');
});

test('git command shapes', () => {
  const r = repo('cmds');
  const on = (c) => run(bash(r, c));
  for (const c of ['git push', 'git commit -am x', 'git merge feature', 'cd sub && git commit -m x', 'git stash && git rebase main', 'git cherry-pick abc']) assert.equal(on(c), 'deny', c);
  for (const c of ['git status', 'git pull --ff-only', 'git switch -c me/3-z', 'git log main', 'ls -f', 'git fetch origin main', 'git diff main...HEAD', 'gh pr merge 3 --squash']) assert.equal(on(c), 'allow', c);
  g(r, 'switch', '-qc', 'me/3-z');
  for (const c of ['git push --force', 'git push -f', 'git push origin +me/3-z', 'git push origin HEAD:main', 'git push origin me/3-z:main', 'git push origin main', 'git push --force origin me/3-z']) assert.equal(on(c), 'deny', c);
  for (const c of ['git push', 'git push -u origin me/3-z', 'git push --force-with-lease', 'git push --force-with-lease=me/3-z', 'git commit --amend --no-edit', 'git push --follow-tags']) assert.equal(on(c), 'allow', c);
});

test('shell writes: blocked on main, fine on a branch', () => {
  const r = repo('shell');
  assert.equal(run(bash(r, 'echo hi > notes.txt')), 'deny');
  assert.equal(run(bash(r, 'echo hi > ' + path.join(tmp, 'outside.txt'))), 'allow');
  g(r, 'switch', '-qc', 'me/9-x');
  assert.equal(run(bash(r, 'echo hi > notes.txt')), 'allow');
});

test('malformed hook input never crashes or blocks', () => {
  for (const raw of ['', 'not json', '{}', '{"tool_name":"Edit"}', '{"tool_name":"Bash","tool_input":{}}']) {
    const r = spawnSync(process.execPath, [GUARD], { input: raw, encoding: 'utf8' });
    assert.equal(r.status, 0, raw);
    assert.equal(r.stdout, '', raw);
  }
});

test('shell writes through a symlinked project path are still caught on main', async () => {
  const { shellWrite } = await import('../scripts/guard.mjs');
  const r = repo('sym shell');
  const link = path.join(tmp, 'sym-link');
  try { fs.symlinkSync(r, link, 'junction'); } catch { return; }
  assert.ok(shellWrite('echo hi > src/a.js', fs.realpathSync.native(r), link));
  assert.equal(run(bash(link, 'echo hi > notes.txt')), 'deny');
});

test('uncommitted files keep their full names in status (porcelain parsing)', async () => {
  const r = repo('porcelain');
  fs.writeFileSync(path.join(r, 'b.txt'), 'x'); g(r, 'add', 'b.txt'); g(r, 'commit', '-qm', 'b');
  fs.writeFileSync(path.join(r, 'b.txt'), 'changed'); // " M b.txt": the leading space must survive
  fs.writeFileSync(path.join(r, 'new file.ts'), 'x');
  g(r, 'mv', 'a.txt', 'renamed.txt');
  const { parsePorcelain } = await import('../scripts/status.mjs');
  const { run: runCmd } = await import('../scripts/lib.mjs');
  const files = parsePorcelain(runCmd('git', ['status', '--porcelain', '-z'], { cwd: r, trim: false }));
  assert.deepEqual(files.sort(), ['b.txt', 'new file.ts', 'renamed.txt']);
});

test('status sees main changing my files and shared files, and unpushed commits', async () => {
  const bare = path.join(tmp, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const a = repo('teammate A');
  g(a, 'remote', 'add', 'origin', bare); g(a, 'push', '-q', '-u', 'origin', 'main');
  const b = path.join(tmp, 'teammate B');
  execFileSync('git', ['clone', '-q', bare, b]);
  g(b, 'config', 'user.email', 'j@t'); g(b, 'config', 'user.name', 'Jon');
  g(a, 'switch', '-qc', 'me/1-x');
  fs.mkdirSync(path.join(a, 'site'), { recursive: true });
  fs.writeFileSync(path.join(a, 'site', 'page.ts'), 'mine'); g(a, 'add', '-A'); g(a, 'commit', '-qm', 'page'); g(a, 'push', '-q', '-u', 'origin', 'me/1-x');
  fs.writeFileSync(path.join(a, 'a.txt'), 'local'); g(a, 'commit', '-qam', 'not pushed');
  fs.mkdirSync(path.join(b, 'site'), { recursive: true });
  fs.writeFileSync(path.join(b, 'site', 'page.ts'), 'theirs'); fs.writeFileSync(path.join(b, 'types.ts'), 'shape');
  g(b, 'add', '-A'); g(b, 'commit', '-qm', 'Change page and types (#5)'); g(b, 'push', '-q', 'origin', 'main');
  process.env.CREW_TEST = '1'; process.env.CREW_AS = 'me';
  const { collect } = await import('../scripts/status.mjs');
  const s = await collect(a, { fetch: true });
  assert.deepEqual(s.mainChanged.map((m) => [m.file, m.by, m.what]), [['site/page.ts', 'Jon', 'Change page and types (#5)']]);
  assert.deepEqual(s.sharedChanged.map((m) => m.file), ['types.ts']);
  assert.equal(s.unpushed.count, 1);
});

test('a git command in another repo is judged in that repo (cd X && git, git -C X)', () => {
  const onMain = repo('session on main');
  const onTask = repo('other on a task');
  g(onTask, 'switch', '-qc', 'me/7-x');
  // Session opened in a repo on main, committing in a repo on a task branch: allowed.
  for (const c of [`cd "${onTask}" && git commit -am x`, `git -C "${onTask}" commit -am x`]) assert.equal(run(bash(onMain, c)), 'allow', c);
  // The other way round: the repo the command really runs in is on main, so it is stopped.
  for (const c of [`cd "${onMain}" && git commit -am x`, `git -C "${onMain}" commit -am x`]) assert.equal(run(bash(onTask, c)), 'deny', c);
  // A cd it can't follow is judged in the session's repo (here on a task branch): the old answer.
  assert.equal(run(bash(onTask, `cd "${onMain}"; cd - ; git commit -am x`)), 'allow');
  // A harmless git command elsewhere never covers a commit or push here.
  assert.equal(run(bash(onMain, `git -C "${onTask}" status && git commit -am x`)), 'deny');
  const plain = repo('plain, no crew', null);
  assert.equal(run(bash(onMain, `git -C "${plain}" log; git push --force origin main`)), 'deny');
  // Writes in the session's repo are still caught when the command also cds away.
  for (const c of ['echo x > a.txt; cd /tmp', `rm -rf site && cd "${plain}"`, 'cp a.txt b.txt; cd ~']) assert.equal(run(bash(onMain, c)), 'deny', c);
  // Into a repo with no crew.json: crew leaves it alone.
  assert.equal(run(bash(onMain, `cd "${plain}" && git commit -am x`)), 'allow');
});

// Claude Code gives the guard 10 seconds and runs the command anyway when it takes longer.
test('a very long command is still checked in time', () => {
  const r = repo('long');
  for (const long of ['x'.repeat(200000), 'echo a; '.repeat(25000), `echo "${'QUJD'.repeat(50000)}"`]) {
    const t = Date.now();
    assert.equal(run(bash(r, `${long}\ngit push --force origin main`)), 'deny');
    assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
  }
});

test('input that is not an object is ignored, not a crash', () => {
  for (const x of [null, [], 'x', 5]) assert.equal(run(x), 'allow');
});
