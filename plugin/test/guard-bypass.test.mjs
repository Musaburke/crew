// Ways past the guard found in the security pass of 2026-12-30, each one judged by the real hook in a throwaway repo.
// The commands are only ever read by the guard, never run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GUARD = process.env.GUARD_SCRIPT || fileURLToPath(new URL('../scripts/guard.mjs', import.meta.url));
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew-bypass-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function repo(name, { crew = true, branch = null } = {}) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 't@t'); g(dir, 'config', 'user.name', 't');
  if (crew) fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', areas: {}, shared: [], people: [{ name: 'Me', github: 'me' }] }));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'init');
  if (branch) g(dir, 'switch', '-qc', branch);
  return dir;
}
function verdict(cwd, command) {
  const r = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8', env: { ...process.env, CREW_TEST: '1', CREW_AS: 'me' } });
  assert.equal(r.status, 0, r.stderr);
  return (r.stdout && JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision) || 'allow';
}
const mine = repo('mine', { branch: 'me/1-x' }), onMain = repo('on-main'), other = repo('other', { crew: false });
const all = (cwd, want, list) => { for (const c of list) assert.equal(verdict(cwd, c), want, c); };

test('a push to main inside $( ), backticks or <( ) is a push to main', () => {
  all(mine, 'deny', ['out=$(git push origin main 2>&1)', 'echo "$(git push origin main)"', 'echo `git push origin main`', 'cat <(git push origin main)',
    'cat <<EOF\n$(git push origin main)\nEOF']);
});

test('a commit or a file write inside $( ) counts on main', () => {
  all(onMain, 'deny', ['x=$(git commit -m x)', 'echo "$(git commit -am x)"', 'x=$(rm a.txt)']);
});

test('every refspec that can land on main is stopped', () => {
  all(mine, 'deny', ['git push origin HEAD:heads/main', 'git push origin :', 'git push origin "refs/heads/*:refs/heads/*"', "git push origin 'refs/heads/*'",
    'git push origin {me/1-x,main}', 'git push origin m"ai"n', 'git push origin ma\\in', 'git push -o ci.skip origin main']);
});

test('pushing every branch is stopped under any spelling, and so is config that changes what a push sends', () => {
  all(mine, 'deny', ['git push --branches origin', 'git push --al origin', 'git push --mirro', 'git -c push.default=matching push',
    'git -c remote.origin.push=HEAD:main push', 'git -c alias.p=push p origin main', 'echo main | xargs git push origin']);
});

test('main in a variable set in the same command is main', () => {
  all(mine, 'deny', ['B=main; git push origin $B', 'B=main && git push origin HEAD:$B', 'B=main; git push origin "HEAD:${B}"']);
});

test('the same command in two repos is judged in both, not only in the first', () => {
  all(mine, 'deny', [`cd ${other} && git push origin main; cd ${mine} && git push origin main`]);
  all(onMain, 'deny', [`cd ${other} && git commit -m x; cd ${onMain} && git commit -m x`]);
});

test('a redirection is not a branch name: the default push target is still checked', () => {
  const up = repo('upstream-main');
  g(up, 'remote', 'add', 'origin', other);
  g(up, 'fetch', '-q', 'origin');
  g(up, 'switch', '-qc', 'me/2-y');
  g(up, 'branch', '-q', '--set-upstream-to', 'origin/main');
  g(up, 'config', 'push.default', 'upstream');
  all(up, 'deny', ['git push', 'git push origin', 'git push origin 2>&1', 'git push origin > /tmp/out.txt', 'git push -o ci.skip origin']);
});

test('an apostrophe in a heredoc does not hide the commands after it', () => {
  all(onMain, 'deny', ["cat >> /tmp/notes.md <<'EOF'\nit's done\nEOF\ngit commit -qm x", "python3 - <<'EOF'\nprint(\"it's\")\nEOF\ngit add -A && git commit -qm x"]);
  all(mine, 'deny', ["cat > /tmp/notes.md <<'EOF'\nit's done\nEOF\ngit push origin main"]);
});

test('--ff-only only excuses a merge that really has it', () => {
  all(onMain, 'deny', ['git commit -m "--ff-only"', 'git commit -m "use --ff-only"', 'git merge -m "no --ff-only here" x']);
  all(onMain, 'allow', ['git merge --ff-only origin/main']);
});

test('file commands behind env, command, sudo -u, if and do still count on main', () => {
  all(onMain, 'deny', ['env rm a.txt', 'env A=1 rm a.txt', 'A=1 rm a.txt', 'command rm a.txt', 'sudo -u me rm a.txt', 'if true; then rm a.txt; fi', 'for i in 1; do rm a.txt; done',
    'dd if=/dev/null of=a.txt', 'rsync /etc/hosts a.txt', 'echo x > $PWD/a.txt']);
  all(onMain, 'allow', ['env A=1 ls', 'rsync a.txt /tmp/x', 'dd if=a.txt of=/dev/null', 'if true; then ls; fi']);
});

test('a branch name the shell works out counts as main when it says main', () => {
  all(mine, 'deny', ["git push origin $'main'", 'git push origin $(echo main)', 'git push origin "$(echo main)"', 'git push origin HEAD:`echo main`', 'git push origin ${X:-main}', 'git push origin "HEAD:${X:-main}"']);
  all(mine, 'allow', ['git push -u origin "$(git branch --show-current)"', 'git push origin $(git rev-parse --abbrev-ref HEAD)', 'git push origin "$BRANCH"', 'git push origin me/1-main-page', 'git push origin "${X:-me/1-main-page}"']);
});

test('text about a push is not a push', () => {
  all(mine, 'allow', ["cat > /tmp/notes.md <<'EOF'\nnever run git push origin main, it's bad\nEOF", "gh pr create --body 'run git push origin main'",
    'grep -rn "git push origin main" docs', 'echo "git push --force"', 'git commit -m "$(cat <<\'EOF\'\nstop git push --force\nEOF\n)"', 'git commit -m "do not git push origin main"']);
});

test('text that is handed to a shell is still a push', () => {
  all(mine, 'deny', ['bash <<EOF\ngit push origin main\nEOF', "cat <<'EOF' | sh\ngit push origin main\nEOF", 'echo "git push origin main" | sh', 'eval "git push origin main"',
    "cat > /tmp/x.sh <<'EOF'\ngit push origin main\nEOF\nbash /tmp/x.sh", 'echo "git push origin main" > /tmp/x',
    'cat <<< x\ngit push origin main', 'echo $((1<<2))\ngit push origin main']);
});
