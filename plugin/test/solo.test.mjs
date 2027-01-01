// Solo mode: one person's chats claim tasks from each other. Real repos with a real origin, the real hooks and commands,
// and a fake gh. Team repos are checked to never use any of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIVE, chatMap, claimTask, liveClaims } from '../scripts/chats.mjs';
import { loadConfig } from '../scripts/lib.mjs';
import { soloAnswers } from '../scripts/crew.mjs';
import { render } from '../scripts/status.mjs';

const skip = process.platform === 'win32' ? 'fake gh needs a POSIX shell' : false;
const script = (n) => fileURLToPath(new URL(`../scripts/${n}.mjs`, import.meta.url));
const FAKE = fileURLToPath(new URL('./fixtures/fake-gh.mjs', import.meta.url));
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew-solo-')));
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const bin = path.join(tmp, 'bin');
const home = path.join(tmp, 'home');
fs.mkdirSync(bin); fs.mkdirSync(home);
if (!skip) fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });

const SOLO = { mode: 'solo', mainBranch: 'main', people: [{ name: 'Me', github: 'me' }], review: 'off' };
const { mode: _, ...TEAM } = SOLO;
function repo(name, cfg = SOLO) {
  const bare = path.join(tmp, `${name}.git`), dir = path.join(tmp, name);
  g(tmp, 'init', '-q', '--bare', '-b', 'main', bare); g(tmp, 'clone', '-q', bare, dir);
  g(dir, 'config', 'user.email', 't@t'); g(dir, 'config', 'user.name', 't'); g(dir, 'switch', '-qc', 'main');
  if (cfg) fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(cfg));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'init'); g(dir, 'push', '-q', '-u', 'origin', 'main');
  return g(dir, 'rev-parse', '--show-toplevel');
}
const issue = (n, title, mine) => ({ match: `issue view ${n} --json number`, out: { number: n, title, body: '', assignees: mine ? [{ login: 'me' }] : [], labels: [], state: 'OPEN' } });
const FREE = [issue(5, 'Flight search'), issue(6, 'Hotel page'), { match: 'pr list', out: [] }, { match: 'pr create', out: 'https://github.com/o/r/pull/9' }];
const MINE = [issue(5, 'Flight search', true), { match: 'pr list', out: [] }];
function setup(chat, routes) {
  const fx = path.join(tmp, `fx-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(fx, JSON.stringify({ log: `${fx}.log`, routes })); fs.writeFileSync(`${fx}.log`, '');
  const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: `${bin}${path.delimiter}${process.env.PATH}`, CREW_FAKE_GH: fx, CREW_TEST: '1', CREW_AS: 'me', CREW_GH: 'gh', CLAUDE_CODE_SESSION_ID: chat || '' };
  delete env.CLAUDE_PROJECT_DIR;
  return { env, log: `${fx}.log` };
}
function crew(dir, chat, args, routes = FREE) {
  const { env, log } = setup(chat, routes);
  const r = spawnSync(process.execPath, [script('crew'), ...args], { cwd: dir, encoding: 'utf8', env, timeout: 60000 });
  return { code: r.status, out: r.stdout + r.stderr, calls: fs.readFileSync(log, 'utf8') };
}
const crewLater = (dir, chat, args) => new Promise((resolve) => {
  const p = spawn(process.execPath, [script('crew'), ...args], { cwd: dir, env: setup(chat, FREE).env });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => resolve({ code, out }));
});
function hook(name, input) {
  const r = spawnSync(process.execPath, [script(name)], { input: JSON.stringify(input), encoding: 'utf8', env: setup('', []).env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const edit = (cwd, id, file) => { const o = hook('guard', { tool_name: 'Edit', cwd, session_id: id, tool_input: { file_path: path.resolve(cwd, file) } }); return JSON.parse(o || '{}').hookSpecificOutput || {}; };
const claimsAt = (r) => path.join(r, '.git', 'crew', 'claims');
const holders = (r) => liveClaims(r).map((c) => `${c.number}:${c.id}`).sort();
const age = (r, n) => { const t = (Date.now() - LIVE - 5000) / 1000; fs.utimesSync(path.join(claimsAt(r), `${n}.json`), t, t); };

test('solo: a second chat cannot start or resume a task another chat has', { skip }, () => {
  const r = repo('claim');
  const a = crew(r, 'A', ['start', '5', '--worktree']);
  assert.equal(a.code, 0, a.out);
  assert.deepEqual(holders(r), ['5:A']);
  for (const args of [['start', '5'], ['start', '5', '--worktree'], ['start', '5', '--same-folder', '--ok-clash']]) {
    const b = crew(r, 'B', args, MINE);
    assert.equal(b.code, 3, b.out);
    assert.match(b.out, /Another of your chats has #5 Flight search/);
    assert.doesNotMatch(b.calls, /"edit"|"create"/);
  }
  // A plain terminal has no chat id: still not the same chat.
  assert.equal(crew(r, '', ['start', '5'], MINE).code, 3);
  assert.deepEqual(holders(r), ['5:A']);
  assert.equal(crew(r, 'B', ['start', '6', '--worktree']).code, 0);
  assert.deepEqual(holders(r), ['5:A', '6:B']);
});

test('solo: two chats at the same moment, one gets the task', { skip }, async () => {
  const r = repo('race');
  const got = await Promise.all(['A', 'B', 'C', 'D'].map((c) => crewLater(r, c, ['start', '5', '--worktree'])));
  assert.equal(got.filter((x) => x.code === 0).length, 1, got.map((x) => x.out).join('\n---\n'));
  assert.equal(got.filter((x) => x.code === 3).length, 3);
  assert.equal(holders(r).length, 1);
});

test('solo: two chats never start different tasks in one folder', { skip }, async () => {
  const r = repo('folder');
  const got = await Promise.all([crewLater(r, 'A', ['start', '5']), crewLater(r, 'B', ['start', '6'])]);
  assert.deepEqual(got.map((x) => x.code).sort(), [0, 3], got.map((x) => x.out).join('\n---\n'));
  assert.match(got.find((x) => x.code === 3).out, /--worktree/);
  // The very same task in the same folder: taken, not "use a worktree".
  const n = liveClaims(r)[0].number;
  assert.match(crew(r, 'C', ['start', String(n)]).out, new RegExp(`Another of your chats has #${n} `));
  assert.equal(holders(r).length, 1);
});

test('solo: a claim goes when the chat ends, pauses, fails to start or falls quiet, and the next chat gets the folder', { skip }, () => {
  const r = repo('ends');
  assert.notEqual(crew(r, 'A', ['start', '5'], [{ match: 'issue view 5 --json number', out: { number: 5, title: 'Flight search', body: '', assignees: [{ login: 'ali' }], labels: [], state: 'OPEN' } }, { match: 'pr list', out: [] }]).code, 0);
  assert.deepEqual(holders(r), []);
  assert.equal(crew(r, 'A', ['start', '5', '--worktree']).code, 0);
  hook('handoff', { cwd: r, session_id: 'A' });
  assert.deepEqual(holders(r), []);
  const b = crew(r, 'B', ['start', '5'], MINE);
  assert.equal(b.code, 0, b.out);
  assert.match(b.out, /has a folder of its own: .*ends-5/);
  assert.deepEqual(holders(r), ['5:B']);
  age(r, 5);
  assert.equal(crew(r, 'C', ['start', '5'], MINE).code, 0);
  assert.deepEqual(holders(r), ['5:C']);
  assert.equal(crew(r, 'D', ['start', '5', '--take-over'], MINE).code, 0);
  assert.deepEqual(holders(r), ['5:D']);
  const p = crew(path.join(tmp, 'ends-5'), 'D', ['pause'], []);
  assert.equal(p.code, 0, p.out);
  assert.deepEqual(holders(r), []);
});

test('solo: a plain terminal can pause and resume its own task, and never releases a chat\'s', { skip }, () => {
  const r = repo('terminal');
  assert.equal(crew(r, '', ['start', '5']).code, 0);
  assert.equal(crew(r, '', ['pause'], []).code, 0);
  assert.deepEqual(holders(r), []);
  const back = crew(r, 'A', ['start', '5'], MINE);
  assert.equal(back.code, 0, back.out);
  crew(r, '', ['pause'], []);
  assert.deepEqual(holders(r), ['5:A']);
});

test('solo guard: an edit on a task branch claims it; another chat is asked once; reading claims nothing', { skip }, () => {
  const r = repo('guard');
  g(r, 'switch', '-qc', 'me/5-x');
  hook('guard', { tool_name: 'Bash', cwd: r, session_id: 'A', tool_input: { command: 'ls' } });
  assert.deepEqual(chatMap(r), []);
  edit(r, 'A', 'a.txt');
  assert.deepEqual(holders(r), ['5:A']);
  const asked = edit(r, 'B', 'b.txt');
  assert.equal(asked.permissionDecision, 'ask');
  assert.match(asked.permissionDecisionReason, /another of your chats has task #5/);
  assert.equal(edit(r, 'B', 'b.txt').permissionDecision, undefined);
  assert.deepEqual(holders(r), ['5:A']);
  // Any tool call keeps the chat's claim alive.
  const t = (Date.now() - LIVE + 60000) / 1000; fs.utimesSync(path.join(claimsAt(r), '5.json'), t, t);
  hook('guard', { tool_name: 'Bash', cwd: r, session_id: 'A', tool_input: { command: 'ls' } });
  assert.ok(Date.now() - liveClaims(r)[0].at < 60000);
  // main stays protected in solo.
  g(r, 'switch', '-q', 'main');
  assert.equal(edit(r, 'A', 'a.txt').permissionDecision, 'deny');
});

test('a claim that can\'t be saved is never a yes', () => {
  const r = repo('broken');
  fs.mkdirSync(path.join(r, '.git', 'crew'), { recursive: true });
  fs.writeFileSync(claimsAt(r), 'a file where the folder should be');
  assert.deepEqual(claimTask(r, 'A', { number: 5 }), { ok: false, by: null });
});

test('team: no claims, same resume, same guard, collaborators still join', { skip }, () => {
  for (const [name, cfg] of [['team', TEAM], ['odd', { ...TEAM, mode: 'Solo!' }]]) {
    const r = repo(name, cfg);
    assert.equal(crew(r, 'A', ['start', '5']).code, 0);
    assert.equal(crew(r, 'B', ['start', '5'], MINE).code, 0);
    edit(r, 'A', 'a.txt');
    assert.equal(edit(r, 'B', 'b.txt').permissionDecision, undefined);
    assert.equal(fs.existsSync(claimsAt(r)), false);
    fs.writeFileSync(path.join(r, '.git', 'crew', 'collaborators.json'), JSON.stringify({ logins: ['me', 'ali'], whole: true }));
    assert.equal(loadConfig(r).people.length, 2);
    assert.equal(loadConfig(r).mode, 'team');
  }
  const r = repo('defaults', { mainBranch: 'main', people: [] });
  assert.equal(loadConfig(r).review, 'teammate');
});

test('solo setup: only me, no review, no settings file touched', { skip }, () => {
  const r = repo('setup', null);
  const answers = path.join(tmp, 'answers.json');
  const base = { mainBranch: 'main', people: [{ name: 'Me', github: 'me' }, { name: 'Ali', github: 'ali' }], leads: ['me', 'ali'], shared: ['crew.json'] };
  fs.writeFileSync(answers, JSON.stringify(soloAnswers(base, 'me')));
  const out = crew(r, 'A', ['setup', '--answers', answers], []);
  assert.equal(out.code, 0, out.out);
  const cfg = JSON.parse(fs.readFileSync(path.join(r, 'crew.json'), 'utf8'));
  assert.deepEqual([cfg.mode, cfg.review, cfg.people.length, cfg.leads], ['solo', 'off', 1, ['me']]);
  assert.equal(fs.existsSync(path.join(r, '.claude')), false);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'settings.json')), false);
  assert.match(fs.readFileSync(path.join(r, 'AGENTS.md'), 'utf8'), /one person/i);
  const t = repo('setup-team', null);
  fs.writeFileSync(answers, JSON.stringify(base));
  crew(t, 'A', ['setup', '--answers', answers], []);
  const team = JSON.parse(fs.readFileSync(path.join(t, 'crew.json'), 'utf8'));
  assert.deepEqual([team.mode, team.review, team.people.length], [undefined, undefined, 2]);
  assert.ok(fs.existsSync(path.join(t, '.claude', 'settings.json')));
});

test('ideas: saved as issues labelled idea, and listed', { skip }, () => {
  const r = repo('ideas');
  const a = crew(r, 'A', ['idea', 'dark mode'], [{ match: 'issue create', out: 'https://github.com/o/r/issues/7' }]);
  assert.equal(a.code, 0, a.out);
  assert.match(a.calls, /"--title","dark mode","--label","idea"/);
  assert.match(crew(r, 'A', ['idea'], [{ match: 'issue list', out: [{ number: 7, title: 'dark mode' }] }]).out, /#7 dark mode/);
});

test('the map shows a chat with a named task before its first edit', () => {
  const s = { me: 'me', mode: 'solo', repo: 'o/r', branch: 'main', main: 'main', guard: 'ask', people: [], clashes: [], upNext: [], problems: [] };
  const out = render(s, { chat: 'A', chats: [{ id: 'B', root: '/r', branch: 'me/5-x', at: Date.now(), files: {}, tasks: [{ number: 5, title: 'Flight search' }] }] });
  assert.match(out, /#5 Flight search on me\/5-x, last active just now, no file changed yet/);
});
