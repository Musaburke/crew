import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { globToRegex, matchesAny, areaOf, issueFromBranch, branchFor, addCollaborators, isTeam } from '../scripts/lib.mjs';
import { decide } from '../scripts/guard.mjs';
import { checkState, issueOfPr, plannedFiles, findClashes, line, versionBit } from '../scripts/status.mjs';
import { noteVersion, readOutbox } from '../scripts/notes.mjs';
import { findSecrets, otherReviewers, blockedByReview, ruleFrom, reviewDeadlock, needsIssue, dependentWarning } from '../scripts/crew.mjs';

const cfg = {
  mainBranch: 'main',
  people: [{ name: 'Musa', github: 'musa', area: 'site' }, { name: 'Sami', github: 'sami', area: 'search' }],
  areas: { site: { paths: ['src/pages/**', 'src/components'] }, search: { paths: ['src/server/**'] } },
  shared: ['src/lib/types.ts', 'package.json', 'docs/contract.md'],
  commands: {}, staleDays: 2,
};
const ctx = (o = {}) => ({ branch: 'musa/12-results', cfg, rel: null, mode: 'ask', mine: ['site'], ...o });
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
const edit = { tool_name: 'Edit', tool_input: { file_path: 'x' } };
const decision = (out) => out?.hookSpecificOutput?.permissionDecision || (out?.warn ? 'warn' : 'allow');

test('globs', () => {
  assert.ok(globToRegex('src/**/*.ts').test('src/a/b/c.ts'));
  assert.ok(globToRegex('src/**/*.ts').test('src/c.ts'));
  assert.ok(!globToRegex('src/*.ts').test('src/a/c.ts'));
  assert.ok(globToRegex('src/components').test('src/components/Row.tsx'));
  assert.ok(globToRegex('src/components/').test('src/components/a/b.tsx'));
  assert.ok(!globToRegex('src/components').test('src/componentsX/a.tsx'));
  assert.ok(globToRegex('*.md').test('README.md'));
  assert.ok(globToRegex('file?.js').test('file1.js'));
  assert.ok(globToRegex('a.b').test('a.b') && !globToRegex('a.b').test('axb'));
  assert.ok(matchesAny('.\\src\\lib\\types.ts', ['src/lib/types.ts']));
});

test('areas: shared wins, unknown is null', () => {
  assert.equal(areaOf(cfg, 'src/lib/types.ts'), 'shared');
  assert.equal(areaOf(cfg, 'src/pages/index.tsx'), 'site');
  assert.equal(areaOf(cfg, 'src/server/api.ts'), 'search');
  assert.equal(areaOf(cfg, 'README.md'), null);
});

test('branches and issues', () => {
  assert.equal(issueFromBranch('musa/12-flight-api'), 12);
  assert.equal(issueFromBranch('12-flight-api'), 12);
  assert.equal(issueFromBranch('feature/x'), null);
  assert.equal(branchFor('musa', 14, 'Results page: show stops & times!'), 'musa/14-results-page-show-stops-times');
  assert.equal(branchFor('musa', 3, '???'), 'musa/3-work');
  assert.equal(branchFor('m', 6, 'Ünïcode — émoji 🚀'), 'm/6-unicode-emoji');
  assert.ok(branchFor('m', 7, 'a'.repeat(256)).length < 110); // git can't make a branch file with a longer name
  assert.equal(issueOfPr({ headRefName: 'x', body: 'Fixes #7 and more' }), 7);
  assert.equal(issueOfPr({ headRefName: 'sami/9-a', body: 'Closes #7' }), 9);
});

test('guard: main and force-push', () => {
  const cases = [
    [bash('git push --force'), ctx(), 'deny'],
    [bash('git push -f origin musa/12-x'), ctx(), 'deny'],
    [bash('git push -uf origin x'), ctx(), 'deny'],
    [bash('git push origin +musa/12-x'), ctx(), 'deny'],
    [bash('git push --force-with-lease'), ctx(), 'allow'],
    [bash('git push origin main'), ctx(), 'deny'],
    [bash('git push origin HEAD:main'), ctx(), 'deny'],
    [bash('git push -u origin musa/12-results'), ctx(), 'allow'],
    [bash('git push'), ctx({ branch: 'main' }), 'deny'],
    [bash('git commit -m "x"'), ctx({ branch: 'main' }), 'deny'],
    [bash('git add . && git commit -m wip'), ctx({ branch: 'main' }), 'deny'],
    [bash('git commit -m "x"'), ctx(), 'allow'],
    [bash('git pull --ff-only'), ctx({ branch: 'main' }), 'allow'],
    [bash('git merge --ff-only origin/main'), ctx({ branch: 'main' }), 'allow'],
    [bash('git status && echo -f'), ctx(), 'allow'],
    [bash('npm test -- -f'), ctx(), 'allow'],
    [bash('git log --oneline main'), ctx({ branch: 'main' }), 'allow'],
    [bash('git -C sub push --force'), ctx(), 'deny'],
    [bash('git rebase main'), ctx({ branch: 'main' }), 'deny'],
    [bash('echo "git push --force" > notes.txt'), ctx(), 'deny'], // conservative: quoted text still trips it
  ];
  for (const [inp, c, want] of cases) assert.equal(decision(decide(inp, c)), want, inp.tool_input.command);
});

test('guard: edits', () => {
  assert.equal(decision(decide(edit, ctx({ branch: 'main', rel: 'src/pages/a.tsx' }))), 'deny');
  assert.equal(decision(decide(edit, ctx({ branch: 'main', rel: null }))), 'allow'); // outside the repo
  assert.equal(decision(decide(edit, ctx({ rel: 'src/pages/a.tsx' }))), 'allow');
  assert.equal(decision(decide(edit, ctx({ rel: 'src/server/api.ts' }))), 'ask');
  assert.match(decide(edit, ctx({ rel: 'src/server/api.ts' })).hookSpecificOutput.permissionDecisionReason, /Sami's/);
  assert.equal(decision(decide(edit, ctx({ rel: 'src/lib/types.ts' }))), 'ask');
  assert.equal(decision(decide(edit, ctx({ rel: 'src/server/api.ts', mode: 'warn' }))), 'warn');
  assert.equal(decision(decide(edit, ctx({ rel: 'src/server/api.ts', mode: 'off' }))), 'allow');
  assert.equal(decision(decide(edit, ctx({ rel: 'src/server/api.ts', mine: [] }))), 'allow'); // unknown person: no area to protect
  assert.equal(decision(decide(edit, ctx({ rel: 'README.md' }))), 'allow');
  assert.equal(decision(decide(edit, ctx({ branch: 'main', rel: 'README.md', mode: 'off' }))), 'deny'); // main never turns off
});

test('check state', () => {
  assert.equal(checkState([]), 'none');
  assert.equal(checkState([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'COMPLETED', conclusion: 'SKIPPED' }]), 'passing');
  assert.equal(checkState([{ status: 'IN_PROGRESS', conclusion: '' }]), 'running');
  assert.equal(checkState([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'COMPLETED', conclusion: 'FAILURE' }]), 'failing');
  // A check that failed and then passed on a re-run is passing; the latest run of each check is what counts.
  const run = (name, conclusion, at, status = 'COMPLETED') => ({ name, status, conclusion, startedAt: at, completedAt: status === 'COMPLETED' ? at : '0001-01-01T00:00:00Z' });
  assert.equal(checkState([run('crew', 'FAILURE', '2026-12-15T00:27:00Z'), run('crew', 'SUCCESS', '2026-12-15T00:29:00Z'), run('dashboard', 'SUCCESS', '2026-12-15T00:26:00Z')]), 'passing');
  assert.equal(checkState([run('crew', 'SUCCESS', '2026-12-15T00:27:00Z'), run('crew', 'FAILURE', '2026-12-15T00:29:00Z')]), 'failing');
  assert.equal(checkState([run('crew', 'FAILURE', '2026-12-15T00:27:00Z'), run('crew', '', '2026-12-15T00:29:00Z', 'IN_PROGRESS')]), 'running');
  assert.equal(checkState([{ state: 'PENDING' }]), 'running');
  assert.equal(checkState([{ state: 'SUCCESS' }]), 'passing');
});

test('planned files and clashes', () => {
  assert.deepEqual(plannedFiles('Touch `src/lib/types.ts` and `src/pages/results.tsx`, maybe `npm`'), ['src/lib/types.ts', 'src/pages/results.tsx']);
  const c = findClashes([{ login: 'musa', files: ['src/lib/types.ts', 'src/pages/a.tsx'] }, { login: 'sami', files: ['src/lib/types.ts'] }, { login: 'lee', files: ['src/pages/b.tsx'] }], cfg);
  assert.deepEqual(c.find((x) => x.b === 'sami'), { a: 'musa', b: 'sami', files: ['src/lib/types.ts'], kind: 'files' });
  assert.equal(c.find((x) => x.b === 'lee').kind, 'area');
});

test('status line', () => {
  assert.equal(line(null), 'crew · loading…');
  const s = { me: 'musa', branch: 'musa/12-x', guard: 'ask', behind: 2, people: [{ login: 'musa', name: 'Musa', issue: { number: 12 } }, { login: 'sami', name: 'Sami', issue: { number: 14 }, state: 'stale' }], clashes: [{ kind: 'files', files: ['src/lib/types.ts'] }], reviewsForMe: [{}], ready: [], unreviewed: [] };
  assert.equal(line(s), 'crew · you #12 · ● 1 review for you · Sami #14 (stale) · ⚠ clash types.ts · main +2 · guard ask');
});

test('secrets', () => {
  const diff = ['+++ b/src/a.ts', '+const k = "AKIAABCDEFGHIJKLMNOP"', '+const ok = process.env.API_KEY', '+++ b/b.ts', '+password: "hunter2hunter2hunter2"', '-old line AKIAABCDEFGHIJKLMNOP'].join('\n');
  assert.deepEqual(findSecrets(diff).map((h) => h.file), ['src/a.ts', 'b.ts']);
  assert.equal(findSecrets('+++ b/x\n+const api_key = "your_key_here_xxxxxxxx"').length, 0);
});

test('guard: shell commands that write repo files on main', async () => {
  const { shellWrite } = await import('../scripts/guard.mjs');
  const R = '/r';
  const w = (c, cwd = '/r') => shellWrite(c, R, cwd);
  for (const c of ['echo hi > notes.txt', 'cat > src/a.ts <<EOF\nx\nEOF', 'printf x >> log.md', 'sed -i "" "s/a/b/" a.txt', 'sed -i.bak s/a/b/ a.txt', "perl -pi -e 's/a/b/' x.js", 'echo x | tee out.txt', 'rm -rf src', 'mv a b', 'cp /tmp/x ./y', 'touch new.ts', 'mkdir docs', 'git apply fix.patch', 'npm test > results.txt', 'echo x > /r/abs.txt', 'cd /r && echo x>y'])
    assert.ok(w(c), c);
  for (const c of ['echo "a > b"', "echo 'x > y'", 'npm test 2>&1', 'ls > /dev/null', 'echo x > /tmp/out', 'rm -rf /tmp/x', 'cat a.txt', 'grep -r foo src', 'sed s/a/b/ a.txt', 'node -e "x>1"', 'git status', 'echo x >&2', 'cmd 2>/dev/null', 'npm install', 'echo x > ~/.cache/y', 'test 1 -gt 0'])
    assert.equal(w(c), null, c);
  assert.equal(w('echo x > ../outside.txt'), null);
  assert.ok(w('echo x > a.txt', '/r/sub'));
});

test('review fixes: regressions', async () => {
  const { shellWrite, decide: d } = await import('../scripts/guard.mjs');
  const { approvalOf } = await import('../scripts/status.mjs');
  // heredoc with the redirect after the marker, and quoted markers
  assert.ok(shellWrite("cat <<'EOF' > src/a.js\nhi\nEOF", '/r', '/r'));
  assert.ok(shellWrite('cat <<EOF >> b.md\nx > y\nEOF', '/r', '/r'));
  assert.equal(shellWrite("cat <<'EOF'\necho x > a.txt\nEOF", '/r', '/r'), null); // only text inside the body
  assert.ok(shellWrite("cat <<'EOF'\nbody\nEOF\necho x > after.txt", '/r', '/r'));
  // refspec forms that update main
  const c = { branch: 'me/1-x', cfg, rel: null, mode: 'ask', mine: [] };
  for (const cmd of ['git push origin feat:refs/heads/main', 'git push origin refs/heads/main', 'git push origin --all', 'git push --mirror', 'git push origin +HEAD:main'])
    assert.equal(decision(d(bash(cmd), c)), 'deny', cmd);
  for (const cmd of ['git push origin me/1-x', 'git push origin HEAD:me/1-x', 'git push --force-with-lease --force-if-includes', 'git push origin maintenance'])
    assert.equal(decision(d(bash(cmd), c)), 'allow', cmd);
  // approvals without branch protection
  assert.equal(approvalOf({ reviewDecision: '', reviews: [] }), '');
  assert.equal(approvalOf({ reviewDecision: '', reviews: [{ author: { login: 'a' }, state: 'APPROVED' }] }), 'APPROVED');
  assert.equal(approvalOf({ reviewDecision: '', reviews: [{ author: { login: 'a' }, state: 'CHANGES_REQUESTED' }, { author: { login: 'a' }, state: 'APPROVED' }] }), 'APPROVED');
  assert.equal(approvalOf({ reviewDecision: '', reviews: [{ author: { login: 'a' }, state: 'APPROVED' }, { author: { login: 'b' }, state: 'CHANGES_REQUESTED' }] }), 'CHANGES_REQUESTED');
  assert.equal(approvalOf({ reviewDecision: '', reviews: [{ author: { login: 'a' }, state: 'APPROVED' }, { author: { login: 'a' }, state: 'COMMENTED' }] }), 'APPROVED');
  assert.equal(approvalOf({ reviewDecision: 'REVIEW_REQUIRED', reviews: [] }), 'REVIEW_REQUIRED');
  // custom main name in the status line
  assert.match(line({ me: 'm', branch: 'develop', main: 'develop', guard: 'ask', people: [], clashes: [] }), /you: on develop/);
});

test('alerts: keys, next step, never repeated', async () => {
  const { urgentItems, nextStep } = await import('../scripts/status.mjs');
  const { fresh } = await import('../scripts/nudge.mjs');
  const old = new Date(Date.now() - 45 * 60000).toISOString();
  const s = { me: 'm', main: 'main', branch: 'm/1-x', people: [], clashes: [], reviewsForMe: [{ number: 4, title: 'T', by: 'Jon' }], ready: [], unreviewed: [],
    mainChanged: [{ file: 'src/a.ts', by: 'Jon', what: 'Fix a (#3)' }], sharedChanged: [{ file: 'docs/contract.md', by: 'Jon', what: 'New field (#3)' }], unpushed: { count: 2, since: old } };
  const items = urgentItems(s);
  assert.deepEqual(items.map((i) => i.key.split(':')[0]), ['main', 'shared', 'review', 'unpushed']);
  assert.match(items[0].text, /main changed files you are editing/);
  assert.equal(urgentItems({ ...s, unpushed: { count: 1, since: new Date().toISOString() } }).some((i) => i.key.startsWith('unpushed')), false); // under 30 min: quiet
  const first = fresh(items, {});
  assert.equal(first.out.length, 4);
  assert.equal(fresh(items, first.notified).out.length, 0); // second message: silent
  assert.equal(fresh(items, first.notified, Date.now() + 13 * 3600000).out.length, 3); // still open after 12 h: once more, except the review (once per chat)
  assert.match(nextStep({ ...s, branch: 'main', upNext: [{ number: 7 }, { number: 8 }] }), /free to pick up: #7, #8/);
  assert.match(nextStep({ ...s, branch: 'main', people: [{ login: 'm', state: 'paused', issue: { number: 2 } }] }), /your #2 is paused: offer to carry on with it/);
  assert.equal(nextStep(s), null);
});

test('guard: editing a file in a teammate\'s open PR asks once', async () => {
  const others = new Map([['src/a.ts', { name: 'Jon', pr: 12 }]]);
  const c = (o) => ({ branch: 'm/1-x', cfg, rel: 'src/a.ts', mode: 'ask', mine: [], others, asked: new Set(), ...o });
  const out = decide(edit, c());
  assert.equal(decision(out), 'ask');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /Jon is also changing src\/a.ts in their open PR #12/);
  assert.equal(out.overlap, 'src/a.ts');
  assert.equal(decision(decide(edit, c({ asked: new Set(['m/1-x:src/a.ts']) }))), 'allow');
  assert.equal(decision(decide(edit, c({ mode: 'warn' }))), 'warn');
  assert.equal(decision(decide(edit, c({ mode: 'off' }))), 'allow');
  assert.equal(decision(decide(edit, c({ branch: 'main' }))), 'deny');
});

test('PR owner: always the author; the branch prefix counts only in test mode', async () => {
  const { ownerOf } = await import('../scripts/status.mjs');
  // Anyone can name a branch after a teammate: outside test mode that changes nothing.
  assert.equal(ownerOf(cfg, { headRefName: 'sami/3-x', author: { login: 'musa' } }, { test: false }), 'musa');
  assert.equal(ownerOf(cfg, { headRefName: 'feature-x', author: { login: 'lee' } }, { test: false }), 'lee');
  // Test mode (CREW_TEST=1 with CREW_AS): one account plays two people.
  assert.equal(ownerOf(cfg, { headRefName: 'sami/3-x', author: { login: 'musa' } }, { test: true }), 'sami');
  assert.equal(ownerOf(cfg, { headRefName: 'stranger/3-x', author: { login: 'musa' } }, { test: true }), 'musa');
});

test('guard: a git command is judged in the repo it runs in (cd X && git, git -C X)', async () => {
  const { commandParts, gitSub, shellWords } = await import('../scripts/guard.mjs');
  const os = await import('node:os');
  const path = await import('node:path');
  // Paths as this computer writes them (D:\work\b on Windows).
  const A = path.resolve('/work/a'), B = path.resolve('/work/b');
  const gitDir = (cmd) => commandParts(cmd, A).filter((p) => gitSub(p.part)).map((p) => p.dir);
  assert.deepEqual(gitDir('git commit -m x'), [A]);
  assert.deepEqual(gitDir(`cd ${B} && git commit -m x`), [B]);
  assert.deepEqual(gitDir(`cd "${B}" && git add . && git commit -m x`), [B, B]);
  assert.deepEqual(gitDir(`git -C ${B} commit -m x`), [B]);
  assert.deepEqual(gitDir(`git --work-tree=${B} commit`), [B]);
  assert.deepEqual(gitDir(`git --git-dir ${path.join(B, '.git')} commit`), [B]);
  assert.deepEqual(gitDir(`cd ${B} && git -C ../c commit -m x`), [path.resolve('/work/c')]);
  assert.deepEqual(gitDir('cd sub && git commit'), [path.join(A, 'sub')]);
  assert.deepEqual(gitDir('cd ~/proj && git push'), [path.join(os.homedir(), 'proj')]);
  // Each git command gets its own folder: a harmless one elsewhere never covers a commit here.
  assert.deepEqual(gitDir(`git -C ${B} status && git commit -am x`), [B, A]);
  // Folders it can't follow fall back to the session's own folder, never to "somewhere else".
  for (const c of [`cd ${B}; cd - ; git commit`, 'cd $REPO && git commit', `pushd ${B} && popd && git commit`, `cd -P ${B} && git commit`, 'git -C $X commit']) assert.deepEqual(gitDir(c), [A], c);
  // Shell words: quotes inside a word, unclosed quotes.
  assert.deepEqual(shellWords('git -c user.name="A B" commit'), ['git', '-c', 'user.name=A B', 'commit']);
  assert.equal(gitSub('git -c user.name="A B" commit -m x'), 'commit');
  assert.equal(gitSub("git commit'"), 'commit');
  assert.equal(gitSub(`git -C "${B}" commit`), 'commit');
  assert.equal(gitSub("sh -c 'git add . "), 'add');
});

test('guard: quoted and nested git commands on main are still stopped', () => {
  for (const c of ["sh -c 'git add . && git commit'", 'bash -c "cd x && git push"', 'git -c user.name="A B" commit -m x', `git -C "a b" commit -m x`])
    assert.equal(decision(decide(bash(c), ctx({ branch: 'main' }))), 'deny', c);
});

test('guard: Windows paths keep their backslashes', async () => {
  const { shellWords } = await import('../scripts/guard.mjs');
  assert.deepEqual(shellWords('cd D:\\work\\b && git commit'), ['cd', 'D:\\work\\b', '&&', 'git', 'commit']);
  assert.deepEqual(shellWords('cd "C:\\Users\\me\\a b"'), ['cd', 'C:\\Users\\me\\a b']);
  assert.deepEqual(shellWords('cd a\\ b'), ['cd', 'a b']);
  assert.deepEqual(shellWords('echo "say \\"hi\\""'), ['echo', 'say "hi"']);
});

test('guard: writes and git commands that only touch other folders are not this repo\'s (#121)', async () => {
  const { shellWrite, commandParts, gitSub } = await import('../scripts/guard.mjs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = path.resolve('/work/repo'), B = path.resolve('/work/b');
  const w = (c) => shellWrite(c, root, root);
  // A cd earlier in the command moves where relative paths land.
  for (const c of [`cd ${B} && echo hi > notes.md`, `cd ${B} && mkdir -p run/logs`, `cd ${B}; nohup ./x.sh > logs/out.txt 2>&1 &`, 'cd ~/.cache && touch a.txt'])
    assert.equal(w(c), null, c);
  assert.equal(w(`cd ${B} && cd ${root} && echo x > a.md`), 'a.md');
  assert.equal(w('cd sub && echo x > a.md'), 'a.md');
  // Variables: set earlier in the command are followed; unknown ones are not taken for repo files.
  for (const c of [`D=${B}; mkdir -p $D/logs`, `D=${B}; echo x > $D/a.out`, `export D=${B} && cp x \${D}/y`, 'echo x > $UNKNOWN/a.out', 'mkdir -p $TMPDIR/x', 'echo x > $HOME/a.txt'])
    assert.equal(w(c), null, c);
  assert.equal(w(`D=${root}/docs; echo x > $D/a.md`), '$D/a.md');
  assert.equal(w('D=docs; echo x > $D/a.md'), '$D/a.md');
  // Heredoc bodies are still skipped with the per-part reading.
  assert.equal(w(`cd ${B} && cat <<'EOF' > a.md\necho x > b.md\nEOF`), null);
  // git -C with a variable set earlier is judged in that folder.
  const gitDir = (c) => commandParts(c, root).filter((p) => gitSub(p.part)).map((p) => p.dir);
  assert.deepEqual(gitDir(`B=${B}; git -C $B push origin main`), [B]);
  assert.deepEqual(gitDir(`B=${B} && cd $B && git merge x`), [B]);
  assert.deepEqual(gitDir('git -C $HOME/b status'), [path.join(os.homedir(), 'b')]);
  assert.deepEqual(gitDir('B=$(pwd); git -C $B commit'), [root], 'a value it can\'t know stays in the session folder');
});

test('status: Up next puts urgent tasks first, then high, normal and low, keeping GitHub order within a level', async () => {
  const { urgency } = await import('../scripts/status.mjs');
  const L = (n, ...names) => ({ number: n, labels: names.map((name) => ({ name })) });
  const list = [L(1), L(2, 'priority:low'), L(3, 'bug', 'priority:urgent'), L(4), L(5, 'priority:high')];
  assert.deepEqual(list.sort((a, b) => urgency(a) - urgency(b)).map((i) => i.number), [3, 5, 1, 4, 2]);
});

test('team: collaborators with write access join crew.json people; removed ones drop out only when the whole list was read', () => {
  const cfg = () => ({ people: [{ name: 'Musa', github: 'Musaburke', area: 'site' }, { name: 'Old', github: 'gone' }] });
  const a = addCollaborators(cfg(), { logins: ['musaburke', 'SayedM', '<x>'], whole: true });
  assert.deepEqual(a.people, [{ name: 'Musa', github: 'Musaburke', area: 'site' }, { name: 'SayedM', github: 'SayedM' }]);
  assert.equal(isTeam(a, 'sayedm'), true);
  assert.equal(isTeam(a, 'gone'), false);
  assert.equal(addCollaborators(cfg(), { logins: ['SayedM'], whole: false }).people.length, 3, 'a cut-off list removes nobody');
  for (const none of [null, { logins: null }, { logins: [] }]) assert.equal(addCollaborators(cfg(), none).people.length, 2);
});

test('guard: redirections are never read as files that rm, cp or mv change', async () => {
  const { shellWrite } = await import('../scripts/guard.mjs');
  const path = await import('node:path');
  const root = path.resolve('/work/repo');
  for (const c of ['rm -f /tmp/x 2>/dev/null', 'rm -rf /tmp/a 2>&1', 'cp /tmp/a /tmp/b >&2', 'mv /tmp/a /tmp/b 2> /dev/null', 'rm /tmp/x &>/dev/null', 'rm /tmp/x < /dev/null'])
    assert.equal(shellWrite(c, root, root), null, c);
  // Real writes in the repo are still caught: a file argument, or a redirect into the repo.
  assert.equal(shellWrite('rm -f a.txt 2>/dev/null', root, root), 'a.txt');
  assert.equal(shellWrite('rm -f /tmp/x 2>log.txt', root, root), 'log.txt');
  assert.equal(shellWrite('cp /tmp/a b.txt > /dev/null', root, root), 'b.txt');
  assert.equal(shellWrite('echo x > out.txt', root, root), 'out.txt');
});

test('a lead alone on the team is never stuck waiting for a review', () => {
  const solo = { mainBranch: 'main', people: [{ name: 'Musa', github: 'Musaburke' }] };
  const two = { mainBranch: 'main', people: [{ name: 'Musa', github: 'Musaburke' }, { name: 'Sami', github: 'sami' }] };
  assert.deepEqual(otherReviewers(solo, 'musaburke'), []);
  assert.deepEqual(otherReviewers(two, 'Musaburke'), ['sami']);
  assert.deepEqual(otherReviewers({}, 'x'), []);

  assert.ok(blockedByReview('GraphQL: At least 1 approving review is required by reviewers with write access. (mergePullRequest)'));
  assert.ok(blockedByReview('Pull request is not mergeable: the base branch policy prohibits the merge.'));
  assert.ok(!blockedByReview('Pull request is not mergeable: merge conflict'));

  // classic branch protection, admins may bypass (this repo on 2026-12-07)
  const classic = ruleFrom({ required_pull_request_reviews: { required_approving_review_count: 1 }, enforce_admins: { enabled: false } }, []);
  assert.deepEqual(classic, { approvals: 1, classic: 1, ruleset: 0, adminsBypass: true });
  const stuck = reviewDeadlock(solo, 'Musaburke', classic);
  assert.match(stuck.text, /only one on the team/);
  assert.match(stuck.fix, /crew merge still works/);
  assert.match(stuck.fix, /--fix-reviews/);
  // "Do not allow bypassing"
  const strict = ruleFrom({ required_pull_request_reviews: { required_approving_review_count: 1 }, enforce_admins: { enabled: true } }, []);
  assert.equal(strict.adminsBypass, false);
  assert.match(reviewDeadlock(solo, 'Musaburke', strict).fix, /^Run crew doctor --fix-reviews/);
  // a ruleset: the fix is in GitHub's settings
  const rs = ruleFrom(null, [{ type: 'pull_request', parameters: { required_approving_review_count: 2 } }]);
  assert.equal(rs.approvals, 2);
  assert.match(reviewDeadlock(solo, 'Musaburke', rs).text, /2 approving reviews/);
  assert.match(reviewDeadlock(solo, 'Musaburke', rs).fix, /Rulesets/);
  // all is well
  assert.equal(reviewDeadlock(two, 'Musaburke', classic), null);
  assert.equal(reviewDeadlock(solo, 'Musaburke', ruleFrom({ required_status_checks: {} }, [])), null);
  assert.equal(reviewDeadlock(solo, 'Musaburke', null), null);
  assert.equal(ruleFrom(null, null), null);
});

test('hello: once per person per repo, ever, even if the cache is lost, another clone is used or the start fails part way', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const { hello } = await import('../scripts/session-start.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-hello-'));
  const keep = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = path.join(tmp, 'home');
  try {
    const repo = (name, remote = 'git@github.com:acme/app.git') => {
      const r = path.join(tmp, name);
      fs.mkdirSync(r);
      execFileSync('git', ['init', '-q'], { cwd: r });
      execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: r });
      return r;
    };
    const a = repo('a');
    let opened = 0;
    const open = async () => { opened++; };
    assert.match(await hello(a, undefined, open), /First chat with crew/);
    assert.equal(opened, 1);
    // The start failed after that (nothing else saved), or the cache was wiped: still no second hello.
    fs.rmSync(path.join(a, '.git', 'crew'), { recursive: true, force: true });
    assert.equal(await hello(a, undefined, open), '');
    // Another clone of the same repo on this computer: no hello.
    assert.equal(await hello(repo('a-copy', 'https://github.com/acme/app'), undefined, open), '');
    assert.equal(opened, 1, 'the dashboard opened by itself only once');
    // Someone who used crew in a repo before this version (seen) never gets one; a new repo does.
    assert.equal(await hello(repo('old', 'git@github.com:acme/old.git'), Date.now() - 86400000, open), '');
    assert.match(await hello(repo('new', 'git@github.com:acme/new.git'), undefined, open), /First chat/);
    // Two chats starting together: only one says hello.
    const both = await Promise.all([hello(repo('r1', 'git@github.com:acme/race.git'), undefined, open), hello(repo('r2', 'git@github.com:acme/race.git'), undefined, open)]);
    assert.equal(both.filter(Boolean).length, 1);
  } finally {
    for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('issues and PRs are named with their title, not the number alone', async () => {
  const { urgentItems, nextStep, line } = await import('../scripts/status.mjs');
  const old = new Date(Date.now() - 2 * 86400000).toISOString();
  const s = {
    me: 'musa', main: 'main', branch: 'main',
    people: [
      { login: 'musa', name: 'Musa', state: 'working', lastPush: old, issue: { number: 36, title: 'New collaborators join the crew team automatically' }, pr: { number: 40, title: 'Collaborators join', draft: true } },
      { login: 'musa', name: 'Musa', state: 'paused', issue: { number: 12, title: 'Search results page' } },
    ],
    ready: [{ number: 41, title: 'Dark mode', url: 'u' }],
    upNext: [{ number: 7, title: 'Login page', labels: [] }],
  };
  const texts = urgentItems(s).map((x) => x.text).join('\n');
  assert.match(texts, /your PR #41 Dark mode is approved/);
  assert.match(texts, /#36 New collaborators join the crew team automatically looks finished\?/);
  assert.match(nextStep(s), /#12 Search results page is paused/);
  assert.match(nextStep({ ...s, people: [] }), /free to pick up: #7 Login page\./);
  assert.match(line({ ...s, people: [s.people[0]] }), /you #36 New collaborators join…/);
});

test('hello: without the crew App the dashboard waits, says why, and opens by itself once the App is on', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const { hello } = await import('../scripts/session-start.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-hello-app-'));
  const keep = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = path.join(tmp, 'home');
  try {
    const r = path.join(tmp, 'repo');
    fs.mkdirSync(r);
    execFileSync('git', ['init', '-q'], { cwd: r });
    execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/noapp.git'], { cwd: r });
    let installed = false, opened = 0;
    const open = async () => { if (!installed) { const e = new Error('Install it at https://github.com/apps/crew-dashboard/installations/new'); e.appMissing = true; throw e; } opened++; };
    const first = await hello(r, undefined, open);
    assert.match(first, /First chat with crew/);
    assert.match(first, /can't open yet/);
    assert.match(first, /installations\/new/);
    assert.equal(opened, 0);
    assert.equal(await hello(r, Date.now(), open), '', 'still no App: nothing more to say');
    installed = true;
    assert.match(await hello(r, Date.now(), open), /just opened .* for the first time/);
    assert.equal(opened, 1);
    assert.equal(await hello(r, Date.now(), open), '', 'and only once');
    assert.equal(opened, 1);
  } finally {
    for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('a release or docs-only PR needs no linked issue; everything else does', () => {
  assert.equal(needsIssue([], ['plugin/scripts/crew.mjs']), true);
  assert.equal(needsIssue(['release'], ['plugin/.claude-plugin/plugin.json', 'package.json']), false);
  assert.equal(needsIssue(['Docs'], ['README.md']), false);
  assert.equal(needsIssue([], ['docs/plan.md']), false, 'only docs/ files');
  assert.equal(needsIssue([], ['docs/plan.md', 'core/logic.ts']), true);
  assert.equal(needsIssue([], []), true);
});

test('failing checks on main reach the briefing; the rollup reads check runs', async () => {
  const { rollup, urgentItems } = await import('../scripts/status.mjs');
  assert.equal(rollup(null), null);
  assert.equal(rollup([]), null);
  assert.equal(rollup([{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'skipped' }]), 'passing');
  assert.equal(rollup([{ status: 'completed', conclusion: 'success' }, { status: 'queued', conclusion: null }]), 'running');
  assert.equal(rollup([{ status: 'queued', conclusion: null }, { status: 'completed', conclusion: 'failure' }]), 'failing');
  const items = urgentItems({ me: 'musa', main: 'main', mainChecks: 'failing', mainSha: 'abc1234' });
  assert.match(items[0].text, /Checks are failing on main/);
  assert.equal(items[0].key, 'mainfail:abc1234');
  assert.equal(urgentItems({ me: 'musa', main: 'main', mainChecks: 'passing' }).length, 0);
});

test('crew merge names whose PR builds on the branch it would delete', () => {
  const cfg = { people: [{ name: 'Sam', github: 'sam' }] };
  const one = dependentWarning(cfg, { headRefName: 'a/1-x' }, [{ number: 9, title: 'Next bit', author: { login: 'sam' } }]);
  assert.match(one, /PR #9 Next bit \(Sam\) builds on your branch a\/1-x/);
  assert.match(one, /crew merge --keep-branch/);
  assert.match(one, /talk to Sam first/);
  const two = dependentWarning(cfg, { headRefName: 'b' }, [{ number: 1, title: 'A', author: { login: 'sam' } }, { number: 2, title: 'B', author: { login: 'sam' } }]);
  assert.match(two, /build on your branch/);
  assert.match(two, /talk to Sam first/);
});

test('report: scrub takes out paths, emails, secrets and known names; the issue pings no one', async () => {
  const { scrub, reportIssue, sendAnonymous } = await import('../scripts/report.mjs');
  const t = scrub('At /Users/ana/x/y and C:\\Users\\ana\\z, ~/code/app, mail ana@x.io, ghp_abcdefghijklmnopqrstuvwxyz012345, team/app by Ana and anabel', { home: '/Users/ana', known: ['team/app', 'team', 'app', 'Ana'] });
  assert.ok(!/ana@|ghp_|\/Users|C:\\|~\/code|team\/app/.test(t), t);
  assert.ok(t.includes('<hidden>') && t.includes('anabel'), 'a name hides as a whole word only');
  const i = reportIssue({ what: 'Hi @someone it broke', version: '1.7.0', os: 'linux 6', node: 'v22.1.0', error: 'x ``` y' }, true);
  assert.ok(!i.body.includes('@someone') && i.body.includes('anonymously'));
  assert.equal((i.body.match(/```/g) || []).length, 2);
  let sent;
  const url = await sendAnonymous('https://h.example/', { what: 'x' }, async (u, init) => { sent = [u, init]; return new Response(JSON.stringify({ url: 'https://github.com/Musaburke/crew/issues/9' }), { status: 201 }); });
  assert.equal(url, 'https://github.com/Musaburke/crew/issues/9');
  assert.equal(sent[0], 'https://h.example/api/report');
  await assert.rejects(sendAnonymous('https://h.example', {}, async () => new Response(JSON.stringify({ error: 'Too many reports' }), { status: 429 })), /Too many reports/);
});

test('guard: cp, ln and install write only their destination; mv and rm change every file they name', async () => {
  const { shellWrite } = await import('../scripts/guard.mjs');
  const path = await import('node:path');
  const root = path.resolve('/work/repo');
  for (const c of ['cp plugin/server/core.mjs /tmp/x.mjs', 'cp -r src /tmp/copy', 'ln -s README.md /tmp/r', 'cp a.txt $S/b.txt', 'cp a.txt ${TMPDIR}/b', 'install -m 644 a.txt /usr/local/x', 'cp -t /tmp a.txt b.txt'])
    assert.equal(shellWrite(c, root, root), null, c);
  assert.equal(shellWrite('cp /tmp/x a.txt', root, root), 'a.txt');
  assert.equal(shellWrite('cp -t docs /tmp/a /tmp/b', root, root), 'docs');
  assert.equal(shellWrite('cp --target-directory=docs /tmp/a', root, root), 'docs');
  assert.equal(shellWrite('mv a.txt /tmp/a', root, root), 'a.txt', 'mv takes the file away');
  assert.equal(shellWrite('rm -rf site', root, root), 'site');
});

test('versionBit: up to date, behind and unknown', () => {
  assert.equal(versionBit('1.8.1', '1.8.1'), 'crew v1.8.1');
  assert.equal(versionBit('1.9.0', '1.8.1'), 'crew v1.9.0');
  assert.equal(versionBit('1.8.1', '1.9.0'), 'crew v1.8.1, 1.9.0 is out: tell Claude "update crew"');
  assert.equal(versionBit('1.8.1', '1.10.0'), 'crew v1.8.1, 1.10.0 is out: tell Claude "update crew"');
  assert.equal(versionBit('1.8.1', null), 'crew v1.8.1');
  assert.equal(versionBit('1.8.1', 'junk'), 'crew v1.8.1');
  assert.equal(versionBit(undefined, '1.9.0'), '');
});

test('noteVersion: queued once per version, again after a week, never without a login or version', () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-version-'));
  execFileSync('git', ['init', '-q'], { cwd: r });
  assert.equal(noteVersion(r, 'me', '1.8.1'), true);
  assert.equal(noteVersion(r, 'me', '1.8.1'), false);
  assert.equal(noteVersion(r, 'me', '1.9.0'), true);
  assert.deepEqual(readOutbox(r).map((e) => [e.kind, e.text]), [['version', '1.9.0']]);
  assert.equal(noteVersion(r, 'me', '1.9.0', Date.now() + 8 * 86400000), true);
  assert.equal(noteVersion(r, null, '2.0.0'), false);
  assert.equal(noteVersion(r, 'me', undefined), false);
  fs.rmSync(r, { recursive: true, force: true });
});

test('a waiting review is said once in each chat, with who and since when', async () => {
  const { fresh, saidIn } = await import('../scripts/nudge.mjs');
  const { urgentItems, render, askedAt } = await import('../scripts/status.mjs');
  const since = new Date(Date.now() - 3 * 3600000).toISOString();
  const s = { me: 'm', main: 'main', branch: 'm/1-x', repo: 'o/r', behind: 0, guard: 'ask', problems: [], people: [], upNext: [], reviewsForMe: [{ number: 4, title: 'T', by: 'Jon', since }] };
  const items = urgentItems(s);
  assert.match(items[0].text, /Jon is waiting for your review of PR #4 .*\(asked 3/);
  const a = fresh(items, {}, Date.now(), 'chat-a');
  assert.equal(a.out.length, 1);
  assert.equal(fresh(items, a.notified, Date.now() + 13 * 3600000, 'chat-a').out.length, 0); // same chat, next day: silent
  assert.equal(fresh(items, a.notified, Date.now(), 'chat-b').out.length, 1); // a new chat hears it
  assert.match(render(s, { chat: 'chat-a', told: saidIn(a.notified, items, 'chat-a') }), /Already told in this chat/);
  assert.doesNotMatch(render(s, { chat: 'chat-b', told: saidIn(a.notified, items, 'chat-b') }), /Already told/);
  const ev = (login, createdAt) => ({ createdAt, requestedReviewer: { login } });
  assert.equal(askedAt([ev('M', '2026-01-01'), ev('x', '2026-03-01'), ev('m', '2026-02-01')], 'm'), '2026-02-01');
  assert.equal(askedAt(undefined, 'm'), null);
});
