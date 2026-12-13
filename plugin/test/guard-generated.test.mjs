// Generated command variants: the guard must stop a command only when it touches THIS repo (on main).
// The variants come from guard-generated.mjs. Variants that expose a real guard bug are listed in `known` and
// run only in the skipped tests at the bottom, each with the command that fails. They are not fixed here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { R, writeVariants, quietVariants, joinVariants, shapeVariants, gitVariants } from './guard-generated.mjs';

const GUARD = process.env.GUARD_SCRIPT || fileURLToPath(new URL('../scripts/guard.mjs', import.meta.url));
const { decide } = await import(pathToFileURL(GUARD).href);
const cfg = { mainBranch: 'main', people: [], areas: {}, shared: [] };
const verdict = (cmd) => decide({ tool_name: 'Bash', cwd: R, tool_input: { command: cmd } }, { branch: 'main', cfg, rel: null, root: R, mode: 'ask', mine: [] })?.hookSpecificOutput?.permissionDecision === 'deny';

const wrongOnes = (variants) => variants.filter((v) => verdict(v.cmd) !== v.touches).map((v) => `${v.touches ? 'should stop' : 'should allow'}: ${JSON.stringify(v.cmd)}`);
function check(variants) { assert.deepEqual(wrongOnes(variants), []); }

test('generated: writes after cd, pushd and variables are judged where they land (1800 variants)', () => {
  const v = writeVariants();
  assert.ok(v.length >= 1500, `${v.length} variants`);
  assert.ok(v.some((x) => x.touches) && v.some((x) => !x.touches));
  check(v);
});

test('generated: commands that write nothing are never stopped', () => {
  const v = quietVariants();
  assert.ok(v.length >= 100);
  check(v);
});

test('generated: && ; and newline carry the folder from one command to the next', () => {
  check(joinVariants());
});

const known = new Set(shapeVariants().filter((v) => v.bug).map((v) => v.bug));
test('generated: subshells, groups, background jobs and quoted paths that the guard reads right', () => {
  check(shapeVariants().filter((v) => !v.bug));
});

// ---- git commands, in real repos, through the real hook process ----
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew gen ')));
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function repo(name, crew, branch) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 't@t'); g(dir, 'config', 'user.name', 't');
  if (crew) fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', areas: {}, shared: [], people: [{ name: 'Me', github: 'me' }] }));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'init');
  if (branch) g(dir, 'switch', '-qc', branch);
  return dir;
}
const dirs = { home: repo('home', true), main2: repo('main two', true), task: repo('task', true, 'me/1-x'), plain: repo('plain', false) };

function hook(session, command) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [GUARD], { env: { ...process.env, CREW_TEST: '1', CREW_AS: 'me' } });
    let out = '';
    p.stdout.on('data', (b) => (out += b));
    p.on('error', reject);
    p.on('close', () => { try { resolve(JSON.parse(out || 'null')?.hookSpecificOutput?.permissionDecision === 'deny'); } catch (e) { reject(e); } });
    p.stdin.end(JSON.stringify({ tool_name: 'Bash', cwd: session, tool_input: { command } }));
  });
}
async function checkGit(variants, extra = []) {
  const wrong = [...extra];
  for (let i = 0; i < variants.length; i += 12) {
    await Promise.all(variants.slice(i, i + 12).map(async (v) => {
      if ((await hook(v.session, v.cmd)) !== v.touches) wrong.push(`${v.touches ? 'should stop' : 'should allow'} (session ${path.basename(v.session)}): ${JSON.stringify(v.cmd)}`);
    }));
  }
  assert.deepEqual(wrong.sort(), []);
}
const git = gitVariants(dirs);

test('generated: a git commit is stopped only when it lands in a crew repo on main (cd, pushd, variables, git -C, quotes)', async () => {
  const v = git.filter((x) => !x.bug);
  assert.ok(v.length >= 150, `${v.length} variants`);
  assert.ok(v.some((x) => x.touches) && v.some((x) => !x.touches));
  await checkGit(v);
});

// ---- real guard bugs found by the variants above. Skipped: guard.mjs is not changed here. ----
const bugs = {
  'subshell-cd-not-followed': 'A cd inside ( ... ) or { ... } or sh -c is not followed: the guard judges the command in the session\'s repo. A commit in another repo is stopped here, and a write to this repo after cd elsewhere is let through, e.g. "cd /other && (cd /this/repo && echo x > a.txt)" is allowed on main.',
  'brace-group-cd-not-followed': '{ cd /other; echo x > a.txt; } is judged in the session\'s repo, so a write that only touches /other is stopped.',
  'background-cd-leaks': '"cd /other && sleep 1 & echo y > b.txt" runs the cd in a background subshell, so the write lands in this repo, but the guard thinks it is in /other and allows it.',
  'quoted-shell-c-write-missed': 'Quoted text is blanked before the write check, so bash -c "echo x > a.txt" on main is allowed.',
  'quoted-file-arg-missed': 'A quoted file argument is blanked and then ignored, so touch "a b.txt", rm -rf "my dir" and mkdir "x y" on main are allowed.',
  'sh-c-string-split': 'sh -c \'cd /other && echo x > a.txt\' is split at && inside the quotes, so the write is judged in this repo and stopped.',
  'quoted-path-read-as-cwd-file': 'echo x > "/other/a.txt" blanks the quoted path to "" and reads it as a file in the current folder, so a write outside the repo is stopped.',
};
for (const [bug, note] of Object.entries(bugs)) {
  if (!known.has(bug) && !git.some((v) => v.bug === bug)) continue;
  (process.env.RUN_KNOWN_BUGS ? test : test.skip)(`BUG ${bug}: ${note}`, async () => {
    await checkGit(git.filter((v) => v.bug === bug), wrongOnes(shapeVariants().filter((v) => v.bug === bug)));
  });
}
