// The workflow commands as people run them: real git repos with a real (bare) origin, and a fake gh on PATH
// that answers from a fixture and logs every call, so each test can check the exact GitHub calls crew made.
// The fake gh is a shell script, so these run on macOS and Linux; Windows runs the other test files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const skip = process.platform === 'win32' ? 'fake gh needs a POSIX shell' : false;
const CREW = fileURLToPath(new URL('../scripts/crew.mjs', import.meta.url));
const FAKE = fileURLToPath(new URL('./fixtures/fake-gh.mjs', import.meta.url));
const SCHEMA = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../crew.schema.json', import.meta.url)), 'utf8'));
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew-flow-')));
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bin = path.join(tmp, 'bin');
if (!skip) {
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
}

const CREW_JSON = { mainBranch: 'main', people: [{ name: 'Me', github: 'me' }, { name: 'Ali', github: 'ali' }], areas: {}, shared: [], commands: {} };

/** A clone with an origin, on main, with crew.json committed. */
function repo(name, crew = CREW_JSON) {
  const bare = path.join(tmp, `${name}.git`);
  const dir = path.join(tmp, name);
  g(tmp, 'init', '-q', '--bare', '-b', 'main', bare);
  g(tmp, 'clone', '-q', bare, dir);
  g(dir, 'config', 'user.email', 't@t'); g(dir, 'config', 'user.name', 't');
  g(dir, 'switch', '-qc', 'main');
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(crew, null, 2));
  g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'init'); g(dir, 'push', '-q', '-u', 'origin', 'main');
  return dir;
}

/** Run crew with a fixture. Returns { code, out, calls } where calls are the gh argument lists. */
function crew(dir, args, routes = [], { home, env = {} } = {}) {
  const fx = path.join(tmp, `fx-${Math.random().toString(36).slice(2)}.json`);
  const log = `${fx}.log`;
  fs.writeFileSync(fx, JSON.stringify({ log, routes }));
  fs.writeFileSync(log, '');
  const e = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, CREW_FAKE_GH: fx, CREW_TEST: '1', CREW_AS: 'me', CREW_GH: 'gh', ...env };
  delete e.CLAUDE_PROJECT_DIR;
  if (home) { e.HOME = home; e.USERPROFILE = home; }
  const r = spawnSync(process.execPath, [CREW, ...args], { cwd: dir, encoding: 'utf8', env: e, timeout: 60000 });
  const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { code: r.status, out: `${r.stdout}${r.stderr}`, calls };
}
const has = (calls, ...words) => calls.some((c) => words.every((w) => c.includes(w)));
const issue = (assignees = [], extra = {}) => ({ match: 'issue view 5 --json number', out: { number: 5, title: 'Flight search', body: '', assignees: assignees.map((login) => ({ login })), labels: [], state: 'OPEN', ...extra } });

test('start: a free task is claimed with a draft PR', { skip }, () => {
  const r = repo('start-free');
  const out = crew(r, ['start', '5', '--ok-clash'], [issue(), { match: 'pr list', out: [] }, { match: 'pr create', out: 'https://github.com/o/r/pull/9' }]);
  assert.equal(out.code, 0, out.out);
  assert.ok(has(out.calls, 'issue', 'edit', '5', '--add-assignee', '@me', '--add-label', 'doing', '--remove-label', 'paused'));
  assert.ok(has(out.calls, 'pr', 'create', '--draft'));
  assert.equal(g(r, 'branch', '--show-current'), 'me/5-flight-search');
  assert.equal(g(r, 'ls-remote', '--heads', 'origin', 'me/5-flight-search').length > 0, true);
});

test('start: uncommitted changes on main come along to the new branch; another branch\'s never do', { skip }, () => {
  const r = repo('start-carry');
  fs.writeFileSync(path.join(r, 'crew.json'), JSON.stringify({ ...CREW_JSON, note: 'edited' }, null, 2));
  fs.writeFileSync(path.join(r, 'new.txt'), 'hi');
  const out = crew(r, ['start', '5', '--ok-clash'], [issue(), { match: 'pr list', out: [] }, { match: 'pr create', out: 'https://github.com/o/r/pull/9' }]);
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /came along to this branch/);
  assert.equal(g(r, 'branch', '--show-current'), 'me/5-flight-search');
  assert.equal(fs.readFileSync(path.join(r, 'new.txt'), 'utf8'), 'hi');
  assert.match(g(r, 'status', '--porcelain'), /crew\.json/);
  assert.equal(g(r, 'stash', 'list'), '');
  const again = crew(r, ['start', '6', '--ok-clash'], [{ ...issue(), match: 'issue view 6 --json number' }]);
  assert.notEqual(again.code, 0);
  assert.match(again.out, /uncommitted changes on another branch/);
});

test('start: someone else\'s task is refused without --take-over', { skip }, () => {
  const r = repo('start-theirs');
  const out = crew(r, ['start', '5', '--ok-clash'], [issue(['ali']), { match: 'pr list', out: [] }]);
  assert.equal(out.code, 1);
  assert.match(out.out, /assigned to Ali/);
  assert.ok(!has(out.calls, 'issue', 'edit'));
});

test('start --take-over: a member asks the owner instead of taking it', { skip }, () => {
  const r = repo('start-member', { ...CREW_JSON, leads: ['ali'] });
  const out = crew(r, ['start', '5', '--ok-clash', '--take-over'], [issue(['ali']), { match: 'pr list', out: [] }, { match: 'repo view', out: 'WRITE' }]);
  assert.equal(out.code, 7, out.out);
  const comment = out.calls.find((c) => c[0] === 'issue' && c[1] === 'comment');
  assert.ok(comment, 'posted a request');
  assert.match(comment[comment.indexOf('--body') + 1], /<!-- crew:offer to=@ali from=@me -->/);
  assert.ok(!has(out.calls, 'issue', 'edit'));
  assert.equal(g(r, 'branch', '--show-current'), 'main');
});

test('start --take-over: a lead replaces the old owner instead of adding to them', { skip }, () => {
  const r = repo('start-lead');
  const out = crew(r, ['start', '5', '--ok-clash', '--take-over'], [issue(['ali']), { match: 'pr list', out: [] }, { match: 'repo view', out: 'ADMIN' }, { match: 'pr create', out: 'https://github.com/o/r/pull/9' }]);
  assert.equal(out.code, 0, out.out);
  assert.ok(has(out.calls, 'issue', 'edit', '5', '--add-assignee', '@me', '--remove-assignee', 'ali'));
});

test('start: two people at once, the earlier PR keeps the task', { skip }, () => {
  const r = repo('start-race');
  const theirs = { number: 8, headRefName: 'ali/5-flight', body: 'Closes #5', author: { login: 'ali' }, createdAt: '2026-12-05T10:00:00Z' };
  const mine = { number: 9, headRefName: 'me/5-flight-search', body: 'Closes #5', author: { login: 'me' }, createdAt: '2026-12-05T10:00:02Z' };
  const out = crew(r, ['start', '5', '--ok-clash'], [issue(), { match: 'pr list', outs: [[], [theirs, mine]] }, { match: 'pr create', out: 'https://github.com/o/r/pull/9' }]);
  assert.equal(out.code, 3, out.out);
  assert.match(out.out, /Ali started #5 a moment before you/);
  assert.ok(has(out.calls, 'pr', 'close', '9'));
  assert.ok(has(out.calls, 'issue', 'edit', '5', '--remove-assignee', '@me'));
});

test('start: a failed push claims nothing, and the next try reuses the branch', { skip }, () => {
  const r = repo('start-push');
  const url = g(r, 'remote', 'get-url', 'origin');
  const routes = [issue(), { match: 'pr list', out: [] }, { match: 'pr create', out: 'https://github.com/o/r/pull/9' }];
  // Break the push only: fetch and pull still read the real origin.
  g(r, 'remote', 'set-url', '--push', 'origin', path.join(tmp, 'nowhere.git'));
  const first = crew(r, ['start', '5', '--ok-clash'], routes);
  assert.equal(first.code, 1);
  assert.match(first.out, /nothing is claimed on GitHub yet/);
  assert.ok(!has(first.calls, 'issue', 'edit'));
  g(r, 'remote', 'set-url', '--push', 'origin', url);
  const second = crew(r, ['start', '5', '--ok-clash'], routes);
  assert.equal(second.code, 0, second.out);
  assert.match(second.out, /reused from an earlier try/);
  assert.equal(Number(g(r, 'rev-list', '--count', 'origin/main..HEAD')), 1); // still one start commit, not two
});

/** A clone on a task branch, pushed, ready to pause or finish. */
function onTask(name, crewJson) {
  const r = repo(name, crewJson);
  g(r, 'switch', '-qc', 'me/5-flight-search');
  fs.writeFileSync(path.join(r, 'search.js'), 'export const x = 1;\n');
  g(r, 'add', '-A'); g(r, 'commit', '-qm', 'work'); g(r, 'push', '-q', '-u', 'origin', 'me/5-flight-search');
  return r;
}

test('merge: review "off" merges an unapproved PR with no flag; "lead" needs a lead\'s approval', { skip }, () => {
  const pr = (o) => ({ match: 'pr view', out: { number: 9, title: 'T', url: 'u', author: { login: 'me' }, reviewDecision: '', reviews: [], statusCheckRollup: [], isDraft: false, headRefName: 'me/5-flight-search', state: 'OPEN', body: 'Closes #5', mergeable: 'MERGEABLE', ...o } });
  const team = (review) => ({ ...JSON.parse(JSON.stringify(CREW_JSON)), review, leads: ['me'] });
  // off: nobody has to approve, so no wait and no "merged without review" label.
  let r = onTask('review-off', team('off'));
  let out = crew(r, ['merge'], [pr({})]);
  assert.equal(out.code, 0, out.out);
  assert.ok(has(out.calls, 'pr', 'merge', '9', '--squash'));
  assert.ok(!has(out.calls, 'pr', 'edit', '9', '--add-label', 'crew:unreviewed')); // (status only lists that label, it never adds it)
  assert.ok(!has(out.calls, 'label', 'create'));
  assert.doesNotMatch(out.out, /without review/);
  // teammate (the default): any other person's approval is enough, none waits.
  r = onTask('review-teammate', team('teammate'));
  out = crew(r, ['merge'], [pr({})]);
  assert.equal(out.code, 1); assert.match(out.out, /not approved yet/);
  // lead: an approval from someone who is not a lead does not count.
  r = onTask('review-lead', team('lead'));
  out = crew(r, ['merge'], [pr({ reviewDecision: 'APPROVED', reviews: [{ state: 'APPROVED', author: { login: 'ali' } }] })]);
  assert.equal(out.code, 1); assert.match(out.out, /a lead has to approve it/);
  // lead: Ali is the lead here, so his approval is enough.
  r = onTask('review-lead-ok', { ...team('lead'), leads: ['ali'] });
  out = crew(r, ['merge'], [pr({ reviewDecision: 'APPROVED', reviews: [{ state: 'APPROVED', author: { login: 'ali' } }] })]);
  assert.equal(out.code, 0, out.out);
  assert.ok(has(out.calls, 'pr', 'merge', '9', '--squash'));
});

test('finish: review "off" asks nobody to review', { skip }, () => {
  const r = onTask('finish-review-off', { ...JSON.parse(JSON.stringify(CREW_JSON)), review: 'off' });
  const out = crew(r, ['finish'], [{ match: 'pr view', out: { number: 9, title: 'T', url: 'u', isDraft: true, body: 'Closes #5' } }]);
  assert.equal(out.code, 0, out.out);
  assert.ok(!has(out.calls, '--add-reviewer'));
  assert.match(out.out, /Review is off for this repo/);
});

/** crew's own repo on a fake GitHub: main is on 1.0.0 (tag v1.0.0) with one fix waiting. Merging the version PR
 * (the fake "pr merge" route) pushes 1.0.1 to the bare origin, as a real merge would. */
function crewOwnRepo(name) {
  // The bare origin lives under .../github.com/Musaburke/crew.git, so the remote reads as crew's own repo on GitHub.
  const bare = path.join(tmp, `${name}-origin`, 'github.com', 'Musaburke', 'crew.git');
  const dir = path.join(tmp, name);
  const other = path.join(tmp, `${name}-other`);
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  g(tmp, 'init', '-q', '--bare', '-b', 'main', bare);
  g(tmp, 'clone', '-q', bare, dir);
  g(dir, 'config', 'user.email', 't@t'); g(dir, 'config', 'user.name', 't');
  g(dir, 'switch', '-qc', 'main');
  const ver = (v) => JSON.stringify({ version: v });
  fs.mkdirSync(path.join(dir, 'plugin', '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin', '.claude-plugin', 'plugin.json'), ver('1.0.0'));
  fs.writeFileSync(path.join(dir, 'package.json'), ver('1.0.0'));
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ ...CREW_JSON, review: 'off', leads: ['me'] }));
  g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'init'); g(dir, 'tag', 'v1.0.0');
  fs.writeFileSync(path.join(dir, 'fix.txt'), 'x'); g(dir, 'add', '-A'); g(dir, 'commit', '-qm', 'Fix a bug (#2)');
  g(dir, 'push', '-q', '-u', 'origin', 'main', '--tags');
  const bump = `git clone -q ${bare} ${other} && cd ${other} && git config user.email t@t && git config user.name t && sed -i.bak 's/1.0.0/1.0.1/' package.json plugin/.claude-plugin/plugin.json && rm -f *.bak plugin/.claude-plugin/*.bak && git commit -qam 'Release v1.0.1 (#7)' && git push -q origin main`;
  const b64 = (v) => Buffer.from(ver(v)).toString('base64');
  const prView = (checks) => ({ match: 'pr view 7', out: { number: 7, title: 'Release v1.0.1', url: 'u', author: { login: 'me' }, reviewDecision: '', reviews: [], statusCheckRollup: checks, isDraft: false, headRefName: 'crew-release-v1-0-1', state: 'OPEN', body: '', mergeable: 'MERGEABLE' } });
  const passing = [{ status: 'COMPLETED', conclusion: 'SUCCESS' }];
  const routes = (checks) => [
    { match: 'api -X POST repos/Musaburke/crew/git/refs', out: { ref: 'r' } },
    { match: 'api repos/Musaburke/crew/contents/', out: { content: b64('1.0.0'), sha: 's' } },
    { match: 'api -X PUT repos/Musaburke/crew/contents/', out: { ok: true } },
    { match: 'api -X POST repos/Musaburke/crew/pulls', out: { number: 7, html_url: 'https://github.com/Musaburke/crew/pull/7' } },
    { match: 'api -X POST repos/Musaburke/crew/issues/7/labels', out: [] },
    prView(checks),
    { match: 'pr list --state open --base', out: [] },
    { match: 'pr merge 7', run: bump },
    { match: 'api repos/Musaburke/crew/commits/', out: { check_runs: [{ status: 'completed', conclusion: 'success' }] } },
    { match: 'release create', out: 'https://github.com/Musaburke/crew/releases/tag/v1.0.1' },
  ];
  return { dir, routes, passing, failing: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] };
}

test('golive: one confirmation runs the version PR, the merge and the release, end to end', { skip }, () => {
  const x = crewOwnRepo('golive-full');
  const out = crew(x.dir, ['golive', '--version', '1.0.1', '--yes'], x.routes(x.passing), { env: { CREW_POLL_MS: '50' } });
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /crew v1\.0\.1 is live/);
  const at = (...w) => out.calls.findIndex((c) => w.every((t) => c.includes(t)));
  assert.ok(at('api', '-X', 'POST', 'repos/Musaburke/crew/pulls') >= 0);
  assert.ok(at('pr', 'merge', '7', '--squash') > at('api', '-X', 'POST', 'repos/Musaburke/crew/pulls'));
  assert.ok(at('release', 'create', 'v1.0.1') > at('pr', 'merge', '7', '--squash'));
  assert.equal(g(x.dir, 'branch', '--show-current'), 'main'); // nobody is moved off their own branch
});

test('golive: stops with a reason, and publishes nothing, when the version PR\'s checks fail', { skip }, () => {
  const x = crewOwnRepo('golive-fail');
  const out = crew(x.dir, ['golive', '--version', '1.0.1', '--yes'], x.routes(x.failing), { env: { CREW_POLL_MS: '50' } });
  assert.equal(out.code, 1);
  assert.match(out.out, /checks on PR #7 Release v1\.0\.1 are failing/);
  assert.ok(!has(out.calls, 'pr', 'merge'));
  assert.ok(!has(out.calls, 'release', 'create'));
});

test('golive --no-wait: opens the version PR and stops there, as before', { skip }, () => {
  const x = crewOwnRepo('golive-nowait');
  const out = crew(x.dir, ['golive', '--version', '1.0.1', '--yes', '--no-wait'], x.routes(x.passing));
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /Nothing is live yet/);
  assert.ok(!has(out.calls, 'pr', 'merge'));
});

test('pause: swaps doing for paused, so the issue has one state', { skip }, () => {
  const r = onTask('pause-labels');
  const out = crew(r, ['pause', 'Done: search. Next: tests.']);
  assert.equal(out.code, 0, out.out);
  assert.ok(has(out.calls, 'issue', 'edit', '5', '--remove-label', 'doing', '--add-label', 'paused'));
  assert.ok(has(out.calls, 'issue', 'comment', '5'));
});

test('pause: refuses to push a committed .env or a secret, and a secret in the note', { skip }, () => {
  const r = onTask('pause-env');
  fs.writeFileSync(path.join(r, '.env'), 'DB=postgres://x\n');
  g(r, 'add', '-A'); g(r, 'commit', '-qm', 'oops');
  const out = crew(r, ['pause', 'note']);
  assert.equal(out.code, 8, out.out);
  assert.match(out.out, /\.env looks like an env file/);
  assert.equal(g(r, 'rev-list', '--count', 'origin/me/5-flight-search..HEAD'), '1'); // not pushed
  assert.ok(!has(out.calls, 'issue', 'comment'));

  const r2 = onTask('pause-note');
  const note = crew(r2, ['pause', 'key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123']);
  assert.equal(note.code, 8, note.out);
  assert.match(note.out, /possible secret in your handover note/);
  assert.ok(!has(note.calls, 'issue', 'comment'));
});

test('finish: new or changed crew.json commands wait for an OK, then run', { skip }, () => {
  const cfg = { ...CREW_JSON, commands: { test: `"${process.execPath}" -e "require('fs').writeFileSync('ran.txt','1')"` } };
  const r = onTask('finish-cmds', cfg);
  const routes = [{ match: 'pr view', out: { number: 9, url: 'https://github.com/o/r/pull/9', isDraft: true, body: 'Closes #5' } }];
  const first = crew(r, ['finish'], routes);
  assert.equal(first.code, 6, first.out);
  assert.match(first.out, /new or changed since you last ran them here/);
  assert.ok(!fs.existsSync(path.join(r, 'ran.txt')), 'did not run before the OK');
  const ok = crew(r, ['finish', '--trust-commands'], routes);
  assert.equal(ok.code, 0, ok.out);
  assert.ok(fs.existsSync(path.join(r, 'ran.txt')));
  fs.rmSync(path.join(r, 'ran.txt'));
  const again = crew(r, ['finish'], routes);
  assert.equal(again.code, 0, again.out); // same commands: no question
  assert.ok(has(again.calls, 'issue', 'edit', '5', '--remove-label', 'paused', '--add-label', 'doing'));
});

test('merge: refuses unapproved, someone else\'s and conflicting PRs; urgent is flagged', { skip }, () => {
  const r = onTask('merge');
  const pr = (o) => ({ match: 'pr view', out: { number: 9, title: 'T', url: 'u', author: { login: 'me' }, reviewDecision: '', reviews: [], statusCheckRollup: [], isDraft: false, headRefName: 'me/5-flight-search', state: 'OPEN', body: 'Closes #5', mergeable: 'MERGEABLE', ...o } });
  let out = crew(r, ['merge'], [pr({})]);
  assert.equal(out.code, 1); assert.match(out.out, /not approved yet/);
  out = crew(r, ['merge'], [pr({ author: { login: 'ali' }, headRefName: 'ali/5-x', reviewDecision: 'APPROVED' })]);
  assert.equal(out.code, 1); assert.match(out.out, /is Ali's/);
  // A branch named after me does not make Ali's PR mine (outside test mode).
  out = crew(r, ['merge'], [pr({ author: { login: 'ali' }, headRefName: 'me/5-x', reviewDecision: 'APPROVED' })], { env: { CREW_TEST: '', CREW_AS: '' } });
  assert.match(out.out, /is Ali's|Not signed in|No PR/);
  assert.ok(!has(out.calls, 'pr', 'merge'));
  out = crew(r, ['merge'], [pr({ reviewDecision: 'APPROVED', mergeable: 'CONFLICTING' })]);
  assert.equal(out.code, 1); assert.match(out.out, /conflicts with main/);
  out = crew(r, ['merge', '--urgent'], [pr({})]);
  assert.equal(out.code, 0, out.out);
  assert.ok(has(out.calls, 'pr', 'edit', '9', '--add-label', 'crew:unreviewed'));
  assert.ok(has(out.calls, 'pr', 'merge', '9', '--squash'));
});

/** A very small JSON Schema check, enough for crew.schema.json: types, required, enums of keys. */
function validate(schema, value, at = 'crew.json') {
  const errs = [];
  const types = [].concat(schema.type || []);
  const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v === 'number' ? 'number' : typeof v);
  if (schema.oneOf) { if (!schema.oneOf.some((s) => !validate(s, value, at).length)) errs.push(`${at}: matches no option`); return errs; }
  if (types.length && !types.includes(typeOf(value))) return [`${at}: expected ${types.join('|')}`];
  if (typeOf(value) === 'object') {
    for (const k of schema.required || []) if (!(k in value)) errs.push(`${at}.${k}: missing`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) errs.push(...validate(schema.properties[k], v, `${at}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${at}.${k}: not allowed`);
      else if (typeof schema.additionalProperties === 'object') errs.push(...validate(schema.additionalProperties, v, `${at}.${k}`));
    }
  }
  if (typeOf(value) === 'array' && schema.items) value.forEach((v, i) => errs.push(...validate(schema.items, v, `${at}[${i}]`)));
  return errs;
}

test('setup: appends to AGENTS.md and CLAUDE.md once, pins the PR check, narrow permissions, flags unknown logins', { skip }, () => {
  const r = repo('setup');
  g(r, 'remote', 'set-url', 'origin', 'https://github.com/o/setup.git'); // the login check only runs for a GitHub repo
  fs.writeFileSync(path.join(r, 'AGENTS.md'), '# Ours\n');
  fs.writeFileSync(path.join(r, 'CLAUDE.md'), '# Ours\n');
  fs.mkdirSync(path.join(r, '.claude'));
  fs.writeFileSync(path.join(r, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(git branch:*)', 'Bash(npm test)'] } }));
  const answers = path.join(tmp, 'answers.json');
  fs.writeFileSync(answers, JSON.stringify({ people: [{ name: 'Me', github: 'me' }, { name: 'Ali', github: 'aly-typo' }], commands: { test: 'npm test' } }));
  const routes = [{ match: 'api repos/', out: '["me","ali"]' }];
  const first = crew(r, ['setup', '--answers', answers], routes);
  assert.equal(first.code, 0, first.out);
  crew(r, ['setup', '--answers', answers], routes);
  const count = (f) => fs.readFileSync(path.join(r, f), 'utf8').split('<!-- crew -->').length - 1;
  assert.equal(count('AGENTS.md'), 1);
  assert.equal(count('CLAUDE.md'), 1);
  const wf = fs.readFileSync(path.join(r, '.github', 'workflows', 'crew-check.yml'), 'utf8');
  const version = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../.claude-plugin/plugin.json', import.meta.url)), 'utf8')).version;
  assert.equal(wf.match(new RegExp(`github:Musaburke/crew#v${version.replace(/\./g, '\\.')} `, 'g')).length, 2);
  const allow = JSON.parse(fs.readFileSync(path.join(r, '.claude', 'settings.json'), 'utf8')).permissions.allow;
  assert.ok(!allow.includes('Bash(git branch:*)'), 'no rule that covers git branch -D');
  assert.ok(allow.includes('Bash(npm test)'), 'the team\'s own rules stay');
  assert.match(JSON.parse(first.out).warnings.join(' '), /Not collaborators on .*Ali \(aly-typo\)/);
  // What setup writes is valid against the published schema.
  assert.deepEqual(validate(SCHEMA, JSON.parse(fs.readFileSync(path.join(r, 'crew.json'), 'utf8'))), []);
});

test('setup: an invalid .claude/settings.json is left alone', { skip }, () => {
  const r = repo('setup-bad');
  fs.mkdirSync(path.join(r, '.claude'));
  fs.writeFileSync(path.join(r, '.claude', 'settings.json'), '{ not json');
  const answers = path.join(tmp, 'answers2.json');
  fs.writeFileSync(answers, JSON.stringify({ people: [] }));
  const out = crew(r, ['setup', '--answers', answers]);
  assert.equal(out.code, 0, out.out);
  assert.equal(fs.readFileSync(path.join(r, '.claude', 'settings.json'), 'utf8'), '{ not json');
  assert.match(out.out, /not valid JSON, so setup left it alone/);
});

test('statusline: install keeps the user\'s line, uninstall restores it, and never undoes a later change', { skip }, () => {
  const home = path.join(tmp, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const sp = path.join(home, '.claude', 'settings.json');
  const own = { type: 'command', command: 'echo mine', padding: 1 };
  fs.writeFileSync(sp, JSON.stringify({ statusLine: own, theme: 'dark' }));
  const r = repo('statusline');
  assert.equal(crew(r, ['statusline', '--install'], [], { home }).code, 0);
  let s = JSON.parse(fs.readFileSync(sp, 'utf8'));
  assert.match(s.statusLine.command, /\.claude\/crew\/bin\/statusline\.mjs/);
  assert.equal(s.theme, 'dark');
  assert.equal(crew(r, ['statusline', '--uninstall'], [], { home }).code, 0);
  s = JSON.parse(fs.readFileSync(sp, 'utf8'));
  assert.deepEqual(s.statusLine, own);
  // Installed, then the user sets their own line: uninstall leaves it alone.
  crew(r, ['statusline', '--install'], [], { home });
  s = JSON.parse(fs.readFileSync(sp, 'utf8'));
  s.statusLine = { type: 'command', command: 'echo newer' };
  fs.writeFileSync(sp, JSON.stringify(s));
  const out = crew(r, ['statusline', '--uninstall'], [], { home });
  assert.match(out.out, /left as they are/);
  assert.equal(JSON.parse(fs.readFileSync(sp, 'utf8')).statusLine.command, 'echo newer');
});

test('status: an issue with two assignees shows both, as shared', { skip }, async () => {
  const r = repo('shared-issue');
  const routes = [
    { match: 'pr list --state open', out: [] },
    { match: 'issue list --state open --limit 100 --json number,title,assignees', out: [{ number: 5, title: 'Flight search', assignees: [{ login: 'me' }, { login: 'ali' }], updatedAt: new Date().toISOString(), labels: [{ name: 'doing' }], url: 'u' }] },
  ];
  const out = crew(r, ['status', '--no-fetch'], routes);
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /Shared: Me and Ali: #5 Flight search/);
});

test('plan --doc: a lead saves the written plan to main through GitHub; a member is refused', { skip }, () => {
  const r = repo('plan-doc');
  g(r, 'remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  const doc = path.join(tmp, 'plan.md');
  fs.writeFileSync(doc, '# Flight finder\n## Goal\nCheap flights.\n');
  const out = crew(r, ['plan', '--doc', doc], [{ match: 'api repos/o/r/contents/docs/plan.md?ref=main', out: 'abc123' }]);
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /Saved the written plan to docs\/plan\.md on main/);
  const put = out.calls.find((c) => c.includes('PUT'));
  assert.ok(put && put.includes('repos/o/r/contents/docs/plan.md') && put.includes('branch=main') && put.includes('sha=abc123'), JSON.stringify(out.calls));
  assert.ok(put.includes(`content=${Buffer.from('# Flight finder\n## Goal\nCheap flights.\n').toString('base64')}`));
  const m = repo('plan-doc-member', { ...CREW_JSON, leads: ['ali'] });
  g(m, 'remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  const no = crew(m, ['plan', '--doc', doc], [{ match: 'repo view', out: 'WRITE' }]);
  assert.notEqual(no.code, 0);
  assert.match(no.out, /Only a lead/);
  assert.equal(no.calls.some((c) => c.includes('PUT')), false);
});

test('status: a same-file clash says whether git can merge it, uncommitted edits included, and touches nothing', { skip }, async () => {
  const { judgeClashes, urgentItems, line, tryMerge } = await import('../scripts/status.mjs');
  const r = repo('conflict');
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
  const put = (at, text) => fs.writeFileSync(path.join(r, 'x.txt'), lines.map((l, i) => (i === at ? text : l)).join('\n'));
  put(-1); g(r, 'add', '-A'); g(r, 'commit', '-qm', 'x'); g(r, 'push', '-q');
  g(r, 'switch', '-qc', 'ali/2-b'); put(2, 'ali'); g(r, 'commit', '-qam', 'ali'); g(r, 'push', '-q', '-u', 'origin', 'ali/2-b');
  g(r, 'switch', '-qc', 'me/1-a', 'main');
  const people = [{ login: 'ali', name: 'Ali', branch: 'ali/2-b', files: ['x.txt'], state: 'working' }];
  const judge = (files = ['x.txt']) => judgeClashes(r, [{ a: 'me', b: 'ali', files, kind: 'files' }], people, 'me', 'me/1-a')[0];
  put(25, 'mine far away');
  const clean = judge();
  assert.equal(clean.conflict, false);
  put(2, 'mine, same line'); // not committed
  const before = g(r, 'status', '--porcelain');
  const bad = judge();
  assert.equal(bad.conflict, true);
  assert.deepEqual(bad.conflictFiles, ['x.txt']);
  assert.equal(g(r, 'status', '--porcelain'), before);
  assert.equal(g(r, 'stash', 'list'), '');
  // A new file git doesn't know yet can't be compared: said as not known, never as clean.
  fs.writeFileSync(path.join(r, 'new.txt'), 'n'); put(25, 'far');
  assert.equal(judge(['x.txt', 'new.txt']).conflict, null);
  assert.equal(tryMerge(r, 'HEAD', 'origin/nope'), null);
  const s = (c) => ({ me: 'me', branch: 'me/1-a', main: 'main', people, clashes: [c] });
  const [a, b] = [urgentItems(s(clean))[0], urgentItems(s(bad))[0]];
  assert.match(a.text, /Git can merge the two versions as they are now/);
  assert.match(b.text, /git can't merge the two versions/);
  assert.notEqual(a.key, b.key);
  assert.match(line(s(bad)), /⚠ conflict x\.txt/);
  assert.match(line(s(clean)), /⚠ clash x\.txt/);
});

test('start: won\'t switch the branch under another of your chats; --worktree gives the task its own folder', { skip }, () => {
  const r = repo('start-apart');
  const chats = path.join(r, '.git', 'crew', 'chats');
  fs.mkdirSync(chats, { recursive: true });
  fs.writeFileSync(path.join(chats, 'a.json'), JSON.stringify({ id: 'other', root: r, branch: 'me/1-x', at: Date.now(), files: { 'a.txt': Date.now() } }));
  g(r, 'switch', '-qc', 'me/1-x');
  fs.writeFileSync(path.join(r, 'crew.json'), `${fs.readFileSync(path.join(r, 'crew.json'), 'utf8')}\n`); // the other chat's unsaved work
  const routes = [issue(), { match: 'pr list', out: [] }, { match: 'pr create', out: 'https://github.com/o/r/pull/9' }];
  g(r, 'stash'); // a clean folder, so only the other chat stands in the way
  const env = { CLAUDE_CODE_SESSION_ID: 'mine' };
  const no = crew(r, ['start', '5', '--ok-clash'], routes, { env });
  assert.equal(no.code, 3, no.out);
  assert.match(no.out, /Another of your chats is working in this folder on me\/1-x/);
  assert.ok(!has(no.calls, 'issue', 'edit'));
  g(r, 'stash', 'pop');
  const yes = crew(r, ['start', '5', '--ok-clash', '--worktree'], routes, { env });
  assert.equal(yes.code, 0, yes.out);
  const dir = path.join(tmp, 'start-apart-5');
  assert.ok(yes.out.includes(`Folder: ${dir}`), yes.out);
  assert.doesNotMatch(yes.out, /came along/);
  assert.equal(g(dir, 'branch', '--show-current'), 'me/5-flight-search');
  assert.equal(g(dir, 'rev-parse', '--abbrev-ref', '@{u}'), 'origin/me/5-flight-search');
  assert.ok(has(yes.calls, 'pr', 'create', '--draft'));
  // The first folder is exactly as it was.
  assert.equal(g(r, 'branch', '--show-current'), 'me/1-x');
  assert.match(g(r, 'status', '--porcelain'), /crew\.json/);
  // The chat itself, or one that said the other is finished, starts here as always.
  g(r, 'checkout', '-q', '--', 'crew.json');
  const same = crew(r, ['start', '5', '--ok-clash', '--same-folder'], [issue([], { title: 'Other name' }), ...routes.slice(1)], { env });
  assert.equal(same.code, 0, same.out);
  assert.equal(g(r, 'branch', '--show-current'), 'me/5-other-name');
});

const waits = (nodes) => ({ match: 'api graphql -f query=query($o: String!, $r: String!) { repository(owner: $o, name: $r) { issue', out: { data: { repository: nodes } } });
const by = (number, title, state = 'OPEN', nameWithOwner = 'o/r') => ({ number, title, state, repository: { nameWithOwner } });

test('blocked by: a task that waits leaves Up next, and comes back when its blocker closes', { skip }, () => {
  const r = repo('waits');
  g(r, 'remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  const free = (number, title) => ({ number, title, labels: [], url: 'u', assignees: [], author: { login: 'ali' } });
  const routes = (nodes) => [{ match: 'pr list', out: [] }, { match: 'issue list --state open --limit 100 --json number,title,labels', out: [free(5, 'Results page'), free(6, 'Search form'), free(7, 'Footer')] }, waits(nodes)];
  const status = (nodes) => crew(r, ['status', '--no-fetch'], routes(nodes)).out;
  const out = status({ issues: { nodes: [{ number: 5, blockedBy: { nodes: [by(6, 'Search form'), by(3, 'Old', 'CLOSED')] } }, { number: 7, blockedBy: { nodes: [by(2, 'Design', 'OPEN', 'o/design')] } }] } });
  const next = out.slice(out.indexOf('### Up next'), out.indexOf('### Waiting'));
  assert.match(next, /#6 Search form/);
  assert.doesNotMatch(next, /#5|#7/);
  assert.match(out, /### Waiting on another task \(not free yet\)\n- #5 Results page, waits for #6 Search form\n- #7 Footer, waits for o\/design#2 Design/);
  assert.match(out, /Suggested next step: free to pick up: #6 Search form\./);
  const done = status({ issues: { nodes: [{ number: 5, blockedBy: { nodes: [by(6, 'Search form', 'CLOSED')] } }] } });
  assert.match(done, /#5 Results page/);
  assert.doesNotMatch(done, /Waiting on/);
  assert.match(status(null), /#5 Results page/); // links unreadable: nothing is held back
});

test('start: a task waiting on another says so and claims nothing; --ok-blocked goes on', { skip }, () => {
  const r = repo('start-blocked');
  // crew reads the repo's name from the address, so the local origin sits in a folder that reads as one on GitHub.
  const bare = path.join(tmp, 'github.com', 'o', 'r.git');
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  fs.renameSync(path.join(tmp, 'start-blocked.git'), bare);
  g(r, 'remote', 'set-url', 'origin', bare);
  const routes = [issue(), { match: 'pr list', out: [] }, { match: 'pr create', out: 'https://github.com/o/r/pull/9' }, waits({ issue: { number: 5, blockedBy: { nodes: [by(4, 'Flight API')] } } })];
  const no = crew(r, ['start', '5', '--ok-clash'], routes);
  assert.equal(no.code, 3, no.out);
  assert.match(no.out, /#5 waits for #4 Flight API, still open/);
  assert.ok(!has(no.calls, 'issue', 'edit'));
  assert.equal(g(r, 'branch', '--show-current'), 'main');
  const yes = crew(r, ['start', '5', '--ok-clash', '--ok-blocked'], routes);
  assert.equal(yes.code, 0, yes.out);
  assert.ok(has(yes.calls, 'pr', 'create', '--draft'));
});

test('plan: "after" links tasks on GitHub; a wrong title or a loop creates nothing', { skip }, () => {
  const r = repo('plan-after');
  g(r, 'remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  const file = path.join(tmp, 'plan-after.json');
  const plan = (tasks) => { fs.writeFileSync(file, JSON.stringify({ phases: [{ title: 'One', due: '2027-01-10', tasks }] })); return crew(r, ['plan', '--file', file], [
    { match: 'api repos/o/r/milestones?', out: [{ title: 'One' }] }, { match: 'api repos/o/r/issues?', out: [{ number: 3, title: 'Design', state: 'open' }] },
    { match: 'issue create --title Results', out: 'https://github.com/o/r/issues/11' }, { match: 'issue create --title Form', out: 'https://github.com/o/r/issues/12' },
    { match: 'api repos/o/r/issues/12 --jq', out: '9012' }, { match: 'api repos/o/r/issues/3 --jq', out: '9003' }]); };
  const ok = plan([{ title: 'Results', after: ['form', 'Design'] }, { title: 'Form' }]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /#11 Results waits for #12 form\n  #11 Results waits for #3 Design/);
  for (const id of ['issue_id=9012', 'issue_id=9003']) assert.ok(has(ok.calls, 'POST', 'repos/o/r/issues/11/dependencies/blocked_by', '-F', id), id);
  for (const [tasks, why] of [[[{ title: 'Results', after: ['Nope'] }], /waits for "Nope", which is not in this plan/], [[{ title: 'A', after: ['B'] }, { title: 'B', after: ['A'] }], /"A" waits for itself/], [[{ title: 'A', after: 'B' }, { title: 'B' }], /must be a list/]]) {
    const no = plan(tasks);
    assert.notEqual(no.code, 0);
    assert.match(no.out, why);
    assert.ok(!has(no.calls, 'issue', 'create'));
  }
});
