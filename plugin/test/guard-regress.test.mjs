// One regression test per guard bug that was fixed (git log -- plugin/scripts/guard.mjs). Each test is written to
// fail on the guard as it was before that fix. GUARD_SCRIPT points the tests at another copy of guard.mjs, which is how
// that was checked: GUARD_SCRIPT=/path/to/old/guard.mjs node --test plugin/test/guard-regress.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GUARD = process.env.GUARD_SCRIPT || fileURLToPath(new URL('../scripts/guard.mjs', import.meta.url));
const mod = await import(pathToFileURL(GUARD).href);
const { decide, shellWrite } = mod;

const cfg = { mainBranch: 'main', people: [{ name: 'Me', github: 'me', area: 'site' }], areas: { site: { paths: ['site/**'] } }, shared: [], commands: {} };
const bashIn = (cmd, ctx = {}) => decide({ tool_name: 'Bash', tool_input: { command: cmd } }, { branch: 'me/1-x', cfg, rel: null, mode: 'ask', mine: ['site'], root: '/work/repo', ...ctx });
const verdict = (out) => out?.hookSpecificOutput?.permissionDecision || 'allow';
const stops = (cmd, ctx) => verdict(bashIn(cmd, ctx)) === 'deny';
const onMain = { branch: 'main' };

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew regress ')));
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function repo(name, { crew = true, branch = null, trunk = 'main' } = {}) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  g(dir, 'init', '-q', '-b', trunk);
  g(dir, 'config', 'user.email', 't@t'); g(dir, 'config', 'user.name', 't');
  if (crew) fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: trunk, areas: { site: { paths: ['site/**'] } }, shared: [], people: [{ name: 'Me', github: 'me', area: 'site' }] }));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'init');
  if (branch) g(dir, 'switch', '-qc', branch);
  return dir;
}
function hook(cwd, input) {
  const r = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ cwd, ...input }), encoding: 'utf8', env: { ...process.env, CREW_TEST: '1', CREW_AS: 'me' } });
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout ? JSON.parse(r.stdout) : null;
  return out?.hookSpecificOutput?.permissionDecision || (out?.systemMessage ? 'warn' : 'allow');
}
const live = (cwd, command) => hook(cwd, { tool_name: 'Bash', tool_input: { command } });

// 2b29297 (#1, audit fixes): the subcommand is the first word after git's own options, not any word that spells it.
test('2b29297: "commit" as an argument is not a commit; "commit" after git options is', () => {
  for (const c of ['git log --grep commit', 'git log --grep=push', 'git status && echo merge', 'git -C /x log --author commit', 'git diff --stat rebase', 'git show -s commit', 'git branch -a push'])
    assert.equal(stops(c, onMain), false, c);
  for (const c of ['git commit -m x', 'git -C /x commit -m x', 'git -c core.editor=true commit', 'git --no-pager commit -a', '/usr/bin/git commit -m x', 'git merge feature', 'git cherry-pick abc', 'git revert abc', 'git am p.patch', 'git rebase main'])
    assert.equal(stops(c, onMain), true, c);
});

// 2b29297: the force check looks at one simple command at a time.
test('2b29297: -f in another command is not a force-push; a real one is', () => {
  assert.equal(stops('git status && echo -f'), false);
  assert.equal(stops('git push -u origin me/1-x && ls -f'), false);
  for (const c of ['git push -f', 'git push --force', 'git push origin +me/1-x', 'git push -uf origin me/1-x', 'git push origin me/1-x --force']) assert.equal(stops(c), true, c);
  for (const c of ['git push --force-with-lease', 'git push --force-if-includes']) assert.equal(stops(c), false, c);
});

// 2b29297: quotes are stripped, so a git command wrapped in sh -c or bash -c is read as itself.
test('2b29297: sh -c and bash -c wrappers do not hide a push to main or a commit on main', () => {
  assert.equal(stops("sh -c 'git push origin main'"), true);
  assert.equal(stops('bash -c "git push --force origin me/1-x"'), true);
  assert.equal(stops("sh -c 'git commit -m x'", onMain), true);
  assert.equal(stops('bash -c "git push origin HEAD:main"'), true);
  assert.equal(stops("sh -c 'git status'", onMain), false);
});

// 2b29297: every refspec is read, so naming main in any form is stopped.
test('2b29297: pushes naming main in any refspec form, --all and --mirror are stopped', () => {
  for (const c of ['git push origin main', 'git push origin HEAD:main', 'git push origin me/1-x:main', 'git push origin +main', 'git push origin +HEAD:main', 'git push origin HEAD:refs/heads/main', 'git push origin refs/heads/main', 'git push origin me/1-x main', 'git push --all', 'git push --mirror origin', 'git push -u origin HEAD:main'])
    assert.equal(stops(c), true, c);
  for (const c of ['git push origin me/1-x', 'git push -u origin HEAD', 'git push origin HEAD:me/1-x', 'git push origin me/1-x:feature/main', 'git push origin refs/heads/me/1-x', 'git push origin tag v1'])
    assert.equal(stops(c), false, c);
});

// 2b29297: a bare "git push" goes to @{push}, which can be main.
test('2b29297: a push with no refspec is stopped when the branch pushes to main by default', () => {
  assert.equal(stops('git push', { pushDest: 'origin/main' }), true);
  assert.equal(stops('git push origin', { pushDest: 'origin/main' }), true);
  assert.equal(stops('git push -u', { pushDest: 'upstream/main' }), true);
  assert.equal(stops('git push', { pushDest: 'origin/me/1-x' }), false);
  assert.equal(stops('git push', { pushDest: null }), false);
  // With a refspec the default is not used.
  assert.equal(stops('git push origin me/1-x', { pushDest: 'origin/main' }), false);
});

test('2b29297: the real hook asks git where a bare push goes (push.default=upstream, upstream is main)', () => {
  const bare = path.join(tmp, 'remote.git');
  fs.mkdirSync(bare);
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  const r = repo('pushdefault', { branch: 'me/1-x' });
  g(r, 'remote', 'add', 'origin', bare);
  g(r, 'push', '-q', 'origin', 'main');
  g(r, 'branch', '-q', '--set-upstream-to=origin/main');
  g(r, 'config', 'push.default', 'upstream');
  assert.equal(live(r, 'git push'), 'deny');
  assert.equal(live(r, 'git push origin me/1-x'), 'allow');
});

// 2b29297: a detached HEAD on main's commit is main.
test('2b29297: a detached HEAD on the remote main commit is main; a rebase in progress is not', () => {
  const bare = path.join(tmp, 'remote2.git');
  fs.mkdirSync(bare);
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  const r = repo('detached');
  g(r, 'remote', 'add', 'origin', bare);
  g(r, 'push', '-q', 'origin', 'main');
  g(r, 'fetch', '-q', 'origin');
  g(r, 'checkout', '-q', '--detach');
  assert.equal(hook(r, { tool_name: 'Edit', tool_input: { file_path: path.join(r, 'x.txt') } }), 'deny');
  assert.equal(live(r, 'echo x > y.txt'), 'deny');
  assert.equal(live(r, 'git commit -am x'), 'deny');
  // Not main's commit: free.
  fs.writeFileSync(path.join(r, 'b.txt'), 'b');
  g(r, 'add', '-A'); g(r, 'commit', '-qm', 'two');
  assert.equal(hook(r, { tool_name: 'Edit', tool_input: { file_path: path.join(r, 'x.txt') } }), 'allow');
});

// f26c434 (#43): a command that cd's into another repo is judged in that repo.
test('f26c434: cd X && git and git -C X are judged in X, not in the session repo', () => {
  const home = repo('f26-home');
  const task = repo('f26-task', { branch: 'me/1-x' });
  const main2 = repo('f26-main');
  for (const c of [`cd "${task}" && git commit -am x`, `git -C "${task}" commit -am x`, `git --work-tree="${task}" commit -am x`, `git --git-dir="${task}/.git" commit -am x`]) assert.equal(live(home, c), 'allow', c);
  for (const c of [`cd "${main2}" && git commit -am x`, `git -C "${main2}" commit -am x`, `git -C "${main2}" push origin main`]) assert.equal(live(task, c), 'deny', c);
  // A harmless command elsewhere never covers a commit here.
  assert.equal(live(home, `git -C "${task}" status && git commit -am x`), 'deny');
});

test('f26c434: quoted folders with spaces, quotes inside a word, Windows paths and unfollowable cds', async () => {
  const { shellWords, commandParts, gitSub } = mod;
  assert.equal(gitSub('git -C "a b" commit -m x'), 'commit');
  assert.equal(stops('git -C "a b" commit -m x', onMain), true);
  assert.equal(stops('git -c user.name="A B" commit -m x', onMain), true);
  assert.deepEqual(shellWords('git -c user.name="A B" commit'), ['git', '-c', 'user.name=A B', 'commit']);
  assert.deepEqual(shellWords('cd D:\\work\\b && git commit'), ['cd', 'D:\\work\\b', '&&', 'git', 'commit']);
  assert.deepEqual(shellWords('cd "C:\\Users\\me\\a b"'), ['cd', 'C:\\Users\\me\\a b']);
  assert.deepEqual(shellWords('cd a\\ b'), ['cd', 'a b']);
  assert.deepEqual(shellWords('echo "say \\"hi\\""'), ['echo', 'say "hi"']);
  // popd, cd -P, cd - and $VAR can't be followed: the session's folder, never "somewhere else".
  const A = path.resolve('/work/a'), B = path.resolve('/work/b');
  const dirs = (c) => commandParts(c, A).filter((p) => gitSub(p.part)).map((p) => p.dir);
  for (const c of [`cd ${B}; cd - ; git commit`, `pushd ${B} && popd && git commit`, `cd -P ${B} && git commit`, 'cd $UNSET && git commit', 'git -C $UNSET commit']) assert.deepEqual(dirs(c), [A], c);
});

// f26c434 review fix: cd moves only git commands; writes in the session repo are still judged there.
test('f26c434: a write here before a cd away is still caught on main', () => {
  for (const c of ['echo x > a.txt; cd /tmp', 'rm -rf site && cd /tmp', 'cp a.txt b.txt; cd ~']) assert.equal(stops(c, onMain), true, c);
  assert.equal(stops('git -C /tmp/a status && git push origin main'), true);
  assert.equal(stops('git -C /tmp/a status; git commit -am x', onMain), true);
});

// 2a8964f (#57): 2>/dev/null and other redirections are not file arguments.
test('2a8964f: rm, cp and mv with a redirection are not writes to a repo file called "2>/dev/null"', () => {
  const root = path.resolve('/work/repo');
  for (const c of ['rm -f /tmp/x 2>/dev/null', 'rm -rf /tmp/a 2>&1', 'cp /tmp/a /tmp/b >&2', 'mv /tmp/a /tmp/b 2> /dev/null', 'rm /tmp/x &>/dev/null', 'rm /tmp/x < /dev/null', 'rm -f /tmp/x >/dev/null 2>&1', 'touch /tmp/x 2>/dev/null', 'mkdir -p /tmp/d 2>&1'])
    assert.equal(shellWrite(c, root, root), null, c);
  assert.equal(shellWrite('rm -f a.txt 2>/dev/null', root, root), 'a.txt');
  assert.equal(shellWrite('rm -f /tmp/x 2>log.txt', root, root), 'log.txt');
  assert.equal(shellWrite('cp /tmp/a b.txt > /dev/null', root, root), 'b.txt');
});

// 7135344 (#108): cp, ln and install write only their destination.
test('7135344: cp, ln and install from a repo file to somewhere else are not writes to the repo', () => {
  const root = path.resolve('/work/repo');
  const w = (c) => shellWrite(c, root, root);
  for (const c of ['cp a.txt /tmp/a.txt', 'cp -r src /tmp/backup', 'cp a.txt b.txt /tmp', 'ln -s a.txt /tmp/link', 'install a.txt /tmp/a', 'install -m 755 run.sh /usr/local/bin/run', 'cp -t /tmp a.txt b.txt', 'cp --target-directory=/tmp a.txt', 'sudo cp a.txt /etc/a', 'ln -sf ../a.txt /tmp/l'])
    assert.equal(w(c), null, c);
  for (const c of ['cp /tmp/x a.txt', 'cp /tmp/x a.txt b.txt', 'ln -s /tmp/x link', 'install /tmp/x run.sh', 'cp -t . /tmp/x', 'cp --target-directory=src /tmp/x', 'install -m 644 /tmp/x docs/x'])
    assert.ok(w(c), c);
  // mv and rm change every file they name.
  assert.ok(w('mv a.txt /tmp/a.txt'));
  assert.ok(w('rm a.txt /tmp/x'));
});

// 8010583 (#122): where each part runs, and variables set earlier.
test('8010583: writes after cd, and through variables set earlier, are judged where they land', () => {
  const root = path.resolve('/work/repo'), B = path.resolve('/work/b');
  const w = (c) => shellWrite(c, root, root);
  for (const c of [`cd ${B} && echo hi > notes.md`, `cd ${B} && mkdir -p run/logs`, `cd ${B}; nohup ./x.sh > logs/out.txt 2>&1 &`, 'cd ~/.cache && touch a.txt', `D=${B}; mkdir -p $D/logs`, `D=${B}; echo x > $D/a.out`, `export D=${B} && cp x \${D}/y`, 'echo x > $UNKNOWN/a.out', 'mkdir -p $TMPDIR/x', 'echo x > $HOME/a.txt'])
    assert.equal(w(c), null, c);
  assert.equal(w(`cd ${B} && cd ${root} && echo x > a.md`), 'a.md');
  assert.equal(w('cd sub && echo x > a.md'), 'a.md');
  assert.equal(w(`D=${root}/docs; echo x > $D/a.md`), '$D/a.md');
  assert.equal(w('D=docs; echo x > $D/a.md'), '$D/a.md');
  assert.equal(w(`cd ${B} && cat <<'EOF' > a.md\necho x > b.md\nEOF`), null);
});

test('8010583: git -C with a variable set earlier is judged in that folder', () => {
  const home = repo('r122-home');
  const task = repo('r122-task', { branch: 'me/1-x' });
  const main2 = repo('r122-main');
  assert.equal(live(home, `B="${task}"; git -C $B commit -am x`), 'allow');
  assert.equal(live(home, `B="${task}" && cd $B && git commit -am x`), 'allow');
  assert.equal(live(task, `B="${main2}"; git -C $B commit -am x`), 'deny');
  assert.equal(live(task, `export B="${main2}" && cd "$B" && git commit -am x`), 'deny');
  // A variable that was never set can't be followed: the session's repo decides.
  assert.equal(live(home, 'git -C $NOPE commit -am x'), 'deny');
  assert.equal(live(task, 'git -C $NOPE commit -am x'), 'allow');
});

// a82ff72 (#97): a branch switch earlier in the same command makes the branch read before it stale.
test('a82ff72: switching to main and then committing, merging or pushing in one command is stopped', () => {
  for (const c of ['git switch main && git commit -am x', 'git checkout main; git commit -am x', 'git checkout main && git merge feature', 'git switch main && git rebase x', 'git checkout main && git cherry-pick abc', 'git checkout main && git revert abc', 'git checkout main && git am p.patch', 'git checkout main && git pull origin me/2-y', 'git switch -C main origin/main && git commit -m x', 'git checkout main && git push', 'git switch main && git push origin HEAD', 'git checkout main && git push origin +HEAD'])
    assert.equal(stops(c), true, c);
  for (const c of ['git switch main && echo x > a.txt', 'git checkout main && rm -rf site', 'git checkout main; cp /tmp/x a.txt'])
    assert.equal(stops(c), true, c);
});

test('a82ff72: switching branch and then doing harmless things, or restoring files, is fine', () => {
  for (const c of ['git switch main && git status', 'git checkout main && git log', 'git checkout main && git fetch', 'git switch me/2-y && git push origin me/2-y', 'git checkout -- a.txt && git commit -am x', 'git checkout -- . ; git commit -am x', 'git switch main && echo x > /tmp/out'])
    assert.equal(stops(c), false, c);
  // On main, the commit is already stopped by the ordinary rule.
  assert.equal(stops('git checkout -- a.txt && git commit -am x', onMain), true);
});

// A new branch cannot be main, so from another branch the usual "start a branch and commit" one-liner goes through.
test('"git switch -c me/2-y && git commit -am x" on a branch is allowed: the new branch cannot be main', () => {
  for (const c of ['git switch -c me/2-y && git commit -am x', 'git checkout -b me/2-y && git commit -am x', 'git switch -c me/2-y; git push -u origin me/2-y'])
    assert.equal(stops(c), false, c);
});

test('a82ff72: the real hook stops "git switch main && git commit" from a task branch', () => {
  const r = repo('switch', { branch: 'me/1-x' });
  assert.equal(live(r, 'git switch main && git commit -am x'), 'deny');
  assert.equal(live(r, 'git commit -am x'), 'allow');
  assert.equal(live(r, 'git switch main && echo x > a.txt'), 'deny');
});

// 51572da (#19): a PR on the branch you are on is shared work, never a clash with yourself.
test('51572da: an open PR from your own branch does not ask you about your own files', () => {
  const r = repo('overlap', { branch: 'me/1-x' });
  const dir = path.join(g(r, 'rev-parse', '--absolute-git-dir'), 'crew');
  fs.mkdirSync(dir, { recursive: true });
  const person = (branch) => ({ login: 'ali', name: 'Ali', state: 'working', pr: { number: 5, title: 'Search' }, branch, files: ['site/a.ts'] });
  const write = (people) => fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ me: 'me', people }));
  const edit = { tool_name: 'Edit', tool_input: { file_path: path.join(r, 'site/a.ts') } };
  write([person('me/1-x')]); // the owner's PR is this very branch: I'm helping on it
  assert.equal(hook(r, edit), 'allow');
  write([person('ali/2-y')]); // a different branch changes the same file: ask once
  assert.equal(hook(r, edit), 'ask');
  assert.equal(hook(r, edit), 'allow'); // asked once per file
});

// #125: five kinds of command that wrote to main (or committed there) without being stopped.
test('#125: a cd inside ( ) ends with the subshell, and a cd inside it is followed', () => {
  assert.equal(stops('cd /other && (cd /work/repo && echo x > a.txt)', onMain), true);
  assert.equal(stops('(cd /other && echo x > a.txt)', onMain), false);
  assert.equal(stops('(cd /other && true); echo x > a.txt', onMain), true);
  assert.equal(stops('{ cd /other; echo x > a.txt; }', onMain), false);
});
test('#125: a command followed by & runs in a subshell, so its cd does not carry over', () => {
  assert.equal(stops('cd /other && sleep 1 & echo y > b.txt', onMain), true);
  assert.equal(stops('cd /other && sleep 1; echo y > b.txt', onMain), false);
});
test('#125: the script of bash -c / sh -c is judged like any command', () => {
  for (const c of ['bash -c "echo x > a.txt"', "sh -c 'echo x > a.txt'", 'bash -lc "touch a.txt"', 'sudo sh -c "rm a.txt"'])
    assert.equal(stops(c, onMain), true, c);
  for (const c of ["sh -c 'cd /other && echo x > a.txt'", 'cd /other && bash -c "echo x > a.txt"', 'bash -c "echo a > /dev/null"'])
    assert.equal(stops(c, onMain), false, c);
  // A git command inside the quotes is still seen.
  assert.equal(stops("sh -c 'git status && git " + "push origin main'", {}), true);
  assert.equal(stops('sh -c "git commit -am x"', onMain), true);
});
test('#125: a quoted file argument of rm, touch, mkdir and mv still counts as written', () => {
  for (const c of ['touch "a b.txt"', 'rm -rf "src/my file"', 'mkdir -p "x y"', "mv 'a b' c", 'cp x "a b"', "sed -i 's/a/b/' 'my file.txt'"])
    assert.equal(stops(c, onMain), true, c);
  for (const c of ['touch "/other/a b.txt"', 'echo "a > b"', "echo 'rm -rf x'", 'echo x > "/other/a.txt"', 'cp "a b" /other/x', "sed -i 's/a/b/' '/other/f'"])
    assert.equal(stops(c, onMain), false, c);
});
test('#125: a git commit in a subshell is judged in the folder the subshell cds to', () => {
  const home = repo('sub-home', { branch: 'me/1-x' });
  const other = repo('sub-main');
  const q = (d) => JSON.stringify(d);
  const run = (cwd, command) => hook(cwd, { tool_name: 'Bash', tool_input: { command } });
  assert.equal(run(home, `(cd ${q(other)} && git commit -am x)`), 'deny');
  assert.equal(run(other, `(cd ${q(home)} && git commit -am x)`), 'allow');
  assert.equal(run(home, `(cd ${q(other)} && git status); git commit -am x`), 'allow');
});

// A newcomer's ordinary work on main: none of it can put anything on main.
test('on main: ignored files, backing out, tags and other branches are left alone', () => {
  const r = repo('newcomer');
  fs.writeFileSync(path.join(r, '.gitignore'), 'node_modules\ndist/\nkept/\n.env\n');
  fs.mkdirSync(path.join(r, 'node_modules')); fs.mkdirSync(path.join(r, 'kept'));
  fs.writeFileSync(path.join(r, 'kept', 'in-git.txt'), 'x'); fs.writeFileSync(path.join(r, '.env.example'), 'A=1');
  g(r, 'add', '-A'); g(r, 'add', '-f', 'kept/in-git.txt'); g(r, 'commit', '-qm', 'more');
  for (const c of ['cp .env.example .env', 'echo "KEY=1" >> .env', 'rm -rf node_modules && npm install', 'rm -rf dist && npm run build', 'rm -f .git/index.lock', 'git merge --abort', 'git rebase --abort', 'git cherry-pick --quit', 'git commit --help', 'git push --tags', 'git push origin v1.0', 'git push origin --delete old', 'git push -u origin me/1-x'])
    assert.equal(live(r, c), 'allow', c);
  for (const c of ['cp .env a.txt', 'rm -rf node_modules a.txt', 'rm -rf kept', 'rm kept/in-git.txt', 'rm -rf .git', 'echo x > .git/config', 'git merge --abort x && git merge y', 'git push', 'git push origin HEAD', 'git push origin @', 'git push origin "$B"', 'git push origin v1 main', 'git push --tags origin main', 'git push --tags origin HEAD', 'git push --follow-tags', 'git push origin --delete main', 'git push -f --tags'])
    assert.equal(live(r, c), 'deny', c);
  const edit = (f) => hook(r, { tool_name: 'Edit', tool_input: { file_path: path.join(r, f) } });
  assert.equal(edit('.env'), 'allow');
  for (const f of ['a.txt', 'kept/in-git.txt', '.git/config', '.env.example']) assert.equal(edit(f), 'deny', f);
});

test('from a branch: updating main in one line is fine; landing something on it is not', () => {
  for (const c of ['git checkout main && git pull', 'git switch main; git pull --ff-only; git switch -', 'git checkout -b me/2-y && git add -A && git commit -m x && git push -u origin me/2-y'])
    assert.equal(stops(c), false, c);
  for (const c of ['git checkout main && git pull && git commit -am x', 'git checkout main && git pull origin me/1-x', 'git checkout -b me/2-y && git push', 'git checkout -b x; git checkout main; git commit -am x', 'git checkout main && git checkout -b x; git commit -am x', 'git checkout -B main && git commit -am x', 'git switch -c main && git commit -am x', 'git checkout -b "$X" && git commit -am x',
    // -c before the word checkout is a git setting, not a new branch; and a new branch can be renamed over main
    'git -c core.bare checkout main && git commit -am x', 'git -c core.pager switch main && git merge y', 'git checkout -b x && git branch -M main && git commit -am x', 'git switch -c x; git branch --move --force main; git commit -am x'])
    assert.equal(stops(c), true, c);
  assert.equal(stops('git -c core.pager=cat checkout -b me/2-y && git commit -am x'), false);
  assert.equal(stops('git.exe commit -am x', onMain), true);
  assert.equal(stops('git checkout -b x; git commit -am x', onMain), true);
  assert.equal(stops(`python3 - <<'E'\nt("git switch -c a && git commit -am x")\nE`), false);
});
