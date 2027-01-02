// A newcomer's first hour, as it really goes wrong: no git name, a refused push, an empty repo, a stale clone,
// unusual remotes, and crew's own sign-in being refreshed by several chats at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const skip = process.platform === 'win32' ? 'fake gh needs a POSIX shell' : false;
const SCRIPTS = fileURLToPath(new URL('../scripts/', import.meta.url));
const FAKE = fileURLToPath(new URL('./fixtures/fake-gh.mjs', import.meta.url));
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew-new-')));
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
if (!skip) fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t'];

/** A home folder with no git name and no guessing one (as on a fresh Windows computer), unless `id`. */
function home(name, id = true) {
  const h = path.join(tmp, `home-${name}`);
  fs.mkdirSync(h, { recursive: true });
  fs.writeFileSync(path.join(h, '.gitconfig'), id ? '[user]\n\tname = t\n\temail = t@t\n' : '[user]\n\tuseConfigOnly = true\n');
  return h;
}
function env(h, more = {}) {
  const e = { ...process.env, HOME: h, USERPROFILE: h, PATH: `${bin}${path.delimiter}${process.env.PATH}`, GIT_CONFIG_NOSYSTEM: '1', CREW_GH: 'gh', CREW_DASHBOARD_URL: 'http://127.0.0.1:9', ...more };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CODE_SESSION_ID', 'CREW_TEST', 'CREW_AS', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL']) delete e[k];
  return e;
}
const g = (cwd, h, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: env(h), stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** A repo whose origin is a bare folder under github.com/acme, so crew reads it as acme/<name>. */
function repo(name, h, { commit = true, branch = 'main' } = {}) {
  const bare = path.join(tmp, 'github.com', 'acme', `${name}.git`);
  const dir = path.join(tmp, name);
  g(tmp, h, 'init', '-q', '--bare', '-b', 'main', bare);
  g(tmp, h, 'init', '-q', '-b', branch, dir);
  g(dir, h, 'remote', 'add', 'origin', bare.replace(/\\/g, '/')); // as an address is written, on Windows too
  if (commit) {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'x');
    g(dir, h, 'add', '-A'); g(dir, h, ...ID, 'commit', '-qm', 'init'); g(dir, h, 'push', '-qu', 'origin', branch);
  }
  return { dir, bare };
}
function crew(dir, h, args, routes = []) {
  const fx = path.join(tmp, `fx-${Math.random().toString(36).slice(2)}.json`);
  const name = path.basename(dir);
  const base = [{ match: 'auth token', out: 'tok' }, { match: 'api user -q', out: 'me' }, { match: 'api user --jq', out: 'me' }, { match: `api repos/acme/${name}/collaborators`, out: ['me'] }];
  fs.writeFileSync(fx, JSON.stringify({ log: `${fx}.log`, routes: [...base, ...routes, { match: `api repos/acme/${name}`, out: { id: 1, default_branch: 'main', permissions: { admin: true }, owner: { id: 2 } } }] }));
  fs.writeFileSync(`${fx}.log`, '');
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'crew.mjs'), ...args], { cwd: dir, encoding: 'utf8', env: env(h, { CREW_FAKE_GH: fx }), timeout: 60000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, calls: fs.readFileSync(`${fx}.log`, 'utf8') };
}
const onMain = (dir, h, file = 'crew.json') => { g(dir, h, 'fetch', '-q', 'origin'); return spawnSync('git', ['show', `origin/main:${file}`], { cwd: dir, encoding: 'utf8', env: env(h) }).stdout; };

test('setup: with no git name it stops before writing anything, says what to run, and then works', { skip }, () => {
  const h = home('noid', false);
  const { dir } = repo('noid', h);
  const first = crew(dir, h, ['auto-setup', '--no-open']);
  assert.notEqual(first.code, 0);
  assert.match(first.out, /git config --global user\.name "me"/);
  assert.match(first.out, /user\.email "[^"]*me@users\.noreply\.github\.com"/);
  assert.equal(fs.existsSync(path.join(dir, 'crew.json')), false);
  g(dir, h, 'config', '--global', 'user.name', 'me'); g(dir, h, 'config', '--global', 'user.email', 'me@users.noreply.github.com');
  const again = crew(dir, h, ['auto-setup', '--no-open']);
  assert.equal(again.code, 0, again.out);
  assert.match(onMain(dir, h), /"mainBranch"/);
});

test('setup: after a refused push, running it again finishes the job', { skip }, () => {
  const h = home('push');
  const { dir, bare } = repo('push', h);
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'Our own rules\n');
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'rules'); g(dir, h, 'push', '-q');
  const hook = path.join(bare, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\necho "error: Permission to acme/push.git denied to me."; exit 1\n', { mode: 0o755 });
  assert.notEqual(crew(dir, h, ['auto-setup', '--no-open']).code, 0);
  fs.rmSync(hook);
  const again = crew(dir, h, ['auto-setup', '--no-open']);
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /crew is set up/);
  assert.match(onMain(dir, h), /"mainBranch"/);
  assert.match(onMain(dir, h, 'AGENTS.md'), /^Our own rules\n[\s\S]*<!-- crew -->/);
  assert.equal(onMain(dir, h, 'AGENTS.md').match(/<!-- crew -->/g).length, 1);
  assert.equal(g(dir, h, 'status', '--porcelain'), '');
  assert.match(crew(dir, h, ['auto-setup', '--no-open']).out, /already set it up/);
});

test('setup: unfinished edits in a file setup also writes are never published, even half way through a setup', { skip }, () => {
  const h = home('edits');
  const { dir, bare } = repo('edits', h);
  const settings = '{\n  "env": { "A": "1" }\n}\n';
  addAll(dir, h, { 'AGENTS.md': 'Our rules\n', 'CLAUDE.md': 'Hello\n', '.claude/settings.json': settings, 'docs/notes.md': 'Notes\n' });
  const refused = (why) => {
    const r = crew(dir, h, ['auto-setup', '--no-open']);
    assert.notEqual(r.code, 0, why);
    assert.match(r.out, /uncommitted changes/, why);
    assert.equal(onMain(dir, h), '', why);
  };
  // A crew.json on disk only, and a private line in each file.
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  for (const [f, text] of Object.entries({ 'AGENTS.md': 'Our rules\nprivate\n', 'CLAUDE.md': 'Hello\nprivate\n', '.claude/settings.json': settings.replace('"1"', '"private"'), 'docs/notes.md': 'Notes\nprivate\n' })) {
    fs.writeFileSync(path.join(dir, f), text);
    refused(f);
    assert.equal(fs.readFileSync(path.join(dir, f), 'utf8'), text, f);
    g(dir, h, 'checkout', '-q', '--', f);
  }
  // A setup that stopped at the push, then a private line next to crew's own.
  const hook = path.join(bare, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\necho "error: Permission to acme/edits.git denied to me."; exit 1\n', { mode: 0o755 });
  assert.notEqual(crew(dir, h, ['auto-setup', '--no-open']).code, 0);
  fs.rmSync(hook);
  for (const f of ['AGENTS.md', 'CLAUDE.md', '.claude/settings.json']) {
    const at = path.join(dir, f);
    const crews = fs.readFileSync(at, 'utf8');
    fs.writeFileSync(at, f.endsWith('.json') ? crews.replace('"1"', '"private"') : `${crews}private\n`);
    refused(`${f} after a stopped setup`);
    fs.writeFileSync(at, crews);
  }
  // Only crew's own lines left: it finishes.
  const done = crew(dir, h, ['auto-setup', '--no-open']);
  assert.equal(done.code, 0, done.out);
  assert.match(onMain(dir, h, 'AGENTS.md'), /^Our rules\n[\s\S]*<!-- crew -->/);
  assert.match(onMain(dir, h, '.claude/settings.json'), /"A": "1"[\s\S]*crew@crew/);
  assert.equal(g(dir, h, 'status', '--porcelain'), '');
});

test('setup: what is staged is never published either, even when the folder no longer shows it', { skip }, () => {
  const h = home('staged');
  const { dir } = repo('staged', h);
  addAll(dir, h, { '.claude/settings.json': '{}\n' });
  const mine = JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] });
  for (const [f, back] of [['secret.txt', null], ['a.txt', 'x'], ['.claude/settings.json', '{}\n']]) {
    for (const args of [[], ['--solo']]) {
      fs.writeFileSync(path.join(dir, 'crew.json'), mine);
      fs.writeFileSync(path.join(dir, f), '{ "a": "private" }\n');
      g(dir, h, 'add', '--', f);
      if (back === null) fs.rmSync(path.join(dir, f)); else fs.writeFileSync(path.join(dir, f), back);
      const r = crew(dir, h, ['auto-setup', '--no-open', ...args]);
      assert.notEqual(r.code, 0, `${f} ${args}`);
      assert.match(r.out, /uncommitted changes/);
      assert.doesNotMatch(`${onMain(dir, h, f)}`, /private/);
      g(dir, h, 'reset', '-q', '--hard');
    }
  }
});

test('setup: a crew.json written by hand and never committed keeps its choices', { skip }, () => {
  const h = home('hand');
  const { dir } = repo('hand', h);
  const mine = JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }], areas: { site: { paths: ['src/**'] } }, staleDays: 5 });
  fs.writeFileSync(path.join(dir, 'crew.json'), mine);
  const r = crew(dir, h, ['auto-setup', '--no-open']);
  assert.equal(r.code, 0, r.out);
  assert.equal(onMain(dir, h), mine);
});

test('setup: a clone that is behind never overwrites the crew.json a teammate already pushed', { skip }, () => {
  const h = home('stale');
  const { dir, bare } = repo('stale', h);
  const other = path.join(tmp, 'stale-other');
  g(tmp, h, 'clone', '-q', bare, other);
  const theirs = JSON.stringify({ mainBranch: 'main', people: [{ name: 'Ali', github: 'ali' }], areas: { site: { paths: ['src/**'] } } });
  fs.writeFileSync(path.join(other, 'crew.json'), theirs);
  g(other, h, 'add', '-A'); g(other, h, 'commit', '-qm', 'Set up crew'); g(other, h, 'push', '-q');
  const r = crew(dir, h, ['auto-setup', '--no-open']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /already set it up/);
  assert.equal(onMain(dir, h), theirs);
  assert.equal(fs.readFileSync(path.join(dir, 'crew.json'), 'utf8'), theirs);
});

test('setup: an empty GitHub repo takes whatever branch the person is on', { skip }, () => {
  const h = home('empty');
  const { dir } = repo('empty', h, { commit: false, branch: 'master' });
  const r = crew(dir, h, ['auto-setup', '--no-open']);
  assert.equal(r.code, 0, r.out);
  assert.equal(JSON.parse(g(dir, h, 'show', 'origin/master:crew.json')).mainBranch, 'master');
});

test('setup: a GitLab repo is told crew needs GitHub, not to add a remote it already has', { skip }, () => {
  const h = home('lab');
  const { dir } = repo('lab', h);
  g(dir, h, 'remote', 'set-url', 'origin', 'git@gitlab.com:acme/lab.git');
  const r = crew(dir, h, ['auto-setup', '--no-open']);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /only works with GitHub/);
  assert.doesNotMatch(r.out, /git remote add origin/);
});

test('start: with no git name it stops before claiming, instead of a claim with no pull request', { skip }, () => {
  const h = home('start', false);
  const { dir } = repo('start', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, ...ID, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  const r = crew(dir, h, ['start', '5', '--ok-clash'], [{ match: 'issue view 5', out: { number: 5, title: 'Search', body: '', assignees: [], labels: [], state: 'OPEN' } }, { match: 'pr list', out: [] }]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /git config --global user\.name/);
  assert.doesNotMatch(r.calls, /"issue","edit"/);
  assert.equal(g(dir, h, 'branch', '--show-current'), 'main');
});

/** crew's stand-in for gh, run as crew runs it, against a small GitHub. */
async function standIn(args, body) {
  const srv = http.createServer((q, s) => { q.resume(); s.end(JSON.stringify(body)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const e = { ...process.env, CREW_CONFIG_DIR: path.join(tmp, 'nobody'), GH_TOKEN: 't', CREW_GITHUB_API: `http://127.0.0.1:${srv.address().port}` };
  const r = await new Promise((done) => {
    const c = spawn(process.execPath, [path.join(SCRIPTS, 'ghapi.mjs'), ...args], { env: e });
    let out = '', err = ''; c.stderr.on('data', (x) => { err += x; });
    c.stdout.on('data', (x) => { out += x; });
    c.on('close', (code) => done({ code, out, err }));
  });
  srv.close();
  return r;
}

test('without gh: an answer over 64 KB comes through whole', async () => {
  const body = { text: 'x'.repeat(1500000) };
  const r = await standIn(['api', 'big'], body);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.length, JSON.stringify(body).length);
});

test('without gh: every jq expression in crew\'s scripts works', async () => {
  const { jq } = await import('../scripts/ghapi.mjs');
  const used = fs.readdirSync(SCRIPTS).filter((f) => f.endsWith('.mjs')).flatMap((f) => [...fs.readFileSync(path.join(SCRIPTS, f), 'utf8').matchAll(/'(?:--jq|-q)', *'([^'-][^']*)'/g)].map((m) => m[1]));
  assert.ok(used.length > 8);
  for (const e of used) assert.doesNotThrow(() => jq(e.startsWith('[.[]') ? [] : { check_runs: [] }, e), e);
  assert.equal(jq([{ login: 'a', role_name: 'write', id: 1 }], '[.[] | {login, role: .role_name}]'), '[{"login":"a","role":"write"}]');
  assert.equal(jq({ check_runs: [{ status: 'completed', conclusion: 'failure', id: 1 }] }, '[.check_runs[] | {status, conclusion}]'), '[{"status":"completed","conclusion":"failure"}]');
  assert.equal(jq([{}, {}], 'length'), '2');
});

test('finish: a key in a very big change, and an env file in a folder with accents, are still caught; a chatty test run passes', { skip }, () => {
  const h = home('leak');
  const { dir } = repo('leak', h);
  const chatty = `"${process.execPath}" -e "process.stdout.write('x'.repeat(3000000))"`;
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', review: 'off', people: [{ name: 'Me', github: 'me' }], commands: { test: chatty } }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q'); g(dir, h, 'switch', '-qc', 'me/5-x');
  fs.writeFileSync(path.join(dir, 'data.txt'), 'some ordinary line\n'.repeat(100000));
  fs.writeFileSync(path.join(dir, 'key.js'), `const k = "ghp_${'a1B2'.repeat(9)}";\n`);
  fs.mkdirSync(path.join(dir, 'été')); fs.writeFileSync(path.join(dir, 'été', '.env'), 'A=b\n');
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'work');
  const r = crew(dir, h, ['finish', '--trust-commands']);
  assert.match(r.out, /possible secret in key\.js/);
  assert.match(r.out, /été\/\.env looks like an env file/);
  assert.doesNotMatch(r.out, /test failed/);
});

test('guard: Claude Code\'s PowerShell tool on Windows is held to the same rules, and ordinary commands are not stopped', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(SCRIPTS, '..', 'hooks', 'hooks.json'), 'utf8'));
  assert.match('PowerShell', new RegExp(`^(${hooks.hooks.PreToolUse[0].matcher})$`));
  const h = home('ps');
  const { dir } = repo('ps', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew');
  const ask = (command) => spawnSync(process.execPath, [path.join(SCRIPTS, 'guard.mjs')], { cwd: dir, encoding: 'utf8', env: env(h), input: JSON.stringify({ tool_name: 'PowerShell', cwd: dir, tool_input: { command } }) }).stdout;
  const stopped = ['git commit -m "x"', 'git add . ; git commit -m x', 'git push --force', 'git push origin main', 'Set-Content -Path src\\a.txt -Value "hi there"', '"hi" | Out-File a.txt', 'Remove-Item -Recurse -Force src', 'New-Item -ItemType File -Path b.txt', 'echo hi > a.txt', 'git commit `\n -m x'];
  const fine = ['git status', 'git status 2>$null', 'git fetch *> $null', 'Get-ChildItem -Recurse -Filter *.ts', 'Get-Content .\\a.txt | Select-String foo', 'npm test', '$env:FOO = "bar"; npm run dev', 'git log --oneline | Select-Object -First 5', 'Test-Path C:\\Windows\\System32', 'git switch -c me/5-x', 'Write-Output "a > b"', 'if ($?) { git diff }'];
  for (const c of stopped) assert.match(ask(c), /"deny"/, c);
  for (const c of fine) assert.equal(ask(c), '', c);
});

test('remotes: every way people write a GitHub address is read as owner/name; other hosts are not', async () => {
  const { githubSlug } = await import('../scripts/lib.mjs');
  for (const u of ['https://github.com/o/r', 'https://github.com/o/r/', 'https://github.com/o/r.git/', 'https://GitHub.com/o/r.git', 'https://www.github.com/o/r', 'https://me@github.com/o/r.git', 'git@github.com:o/r.git', 'git@github.com:/o/r.git', 'git@github.com-work:o/r.git', 'ssh://git@github.com/o/r.git', 'ssh://git@github.com:22/o/r.git', 'ssh://git@ssh.github.com:443/o/r.git', 'git://github.com/o/r']) assert.equal(githubSlug(u), 'o/r', u);
  assert.equal(githubSlug('git@github.com:123/my.site.git'), '123/my.site');
  for (const u of ['', null, 'git@gitlab.com:o/r.git', 'https://notgithub.com/o/r.git', 'https://github.company.com/o/r.git', 'https://github.com/o']) assert.equal(githubSlug(u), '', String(u));
});

test('sign-in: several crew processes refreshing at once after 8 hours all get the new token', async () => {
  let good = 'r1', n = 0, tries = 0;
  const srv = http.createServer((q, s) => setTimeout(() => {
    tries++;
    if (new URL(q.url, 'http://x').searchParams.get('refresh_token') !== good) return s.end(JSON.stringify({ error: 'bad_refresh_token' })); // GitHub takes each one once
    good = `r${++n + 1}`;
    s.end(JSON.stringify({ access_token: `tok${n}`, expires_in: 28800, refresh_token: good, refresh_token_expires_in: 1e7 }));
  }, 150));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const dir = path.join(tmp, 'cfg');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'auth.json'), JSON.stringify({ token: 'old', refresh: 'r1', expires: Date.now() - 1000, refreshExpires: Date.now() + 1e9 }));
  const e = { ...process.env, CREW_CONFIG_DIR: dir, CREW_GITHUB_WEB: `http://127.0.0.1:${srv.address().port}` };
  delete e.GH_TOKEN; delete e.GITHUB_TOKEN;
  const all = await Promise.all(Array.from({ length: 6 }, () => new Promise((r) => {
    const c = spawn(process.execPath, [path.join(SCRIPTS, 'ghapi.mjs'), 'auth', 'token'], { env: e });
    let o = ''; c.stdout.on('data', (x) => { o += x; }); c.on('close', () => r(o.trim()));
  })));
  srv.close();
  assert.deepEqual(all, Array(6).fill('tok1'));
  assert.equal(tries, 1);
  assert.deepEqual(fs.readdirSync(dir), ['auth.json']);
});

// ---- offline, busy and expired are not "signed out"
/** Runs crew's own sign-in against a small GitHub that always gives `answer`, or against nothing when it is null. */
async function against(answer, fn, more = {}) {
  const srv = http.createServer((q, s) => { q.resume(); q.on('end', () => { s.statusCode = answer[0]; s.end(answer[1]); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = answer ? `http://127.0.0.1:${srv.address().port}` : 'http://127.0.0.1:9';
  try { return await fn({ CREW_GH: 'api', GH_TOKEN: 'x', GITHUB_TOKEN: '', CREW_GITHUB_API: url, CREW_GITHUB_WEB: url, ...more }); } finally { srv.close(); srv.closeAllConnections(); }
}
/** Async: the small GitHub lives in this process. */
const crewAsync = (dir, h, args, more) => new Promise((r) => {
  const c = spawn(process.execPath, [path.join(SCRIPTS, 'crew.mjs'), ...args], { cwd: dir, env: env(h, more) });
  let out = ''; c.stdout.on('data', (x) => { out += x; }); c.stderr.on('data', (x) => { out += x; }); c.on('close', () => r(out));
});
const WHY = [
  ['offline', null, /Could not reach GitHub/],
  ['GitHub down', [502, '<html>bad gateway</html>'], /Could not reach GitHub/],
  ['rate limited', [403, '{"message":"API rate limit exceeded for user ID 1."}'], /too many this hour/],
  ['sign-in removed', [401, '{"message":"Bad credentials"}'], /no longer accepts this sign-in/],
];
for (const [what, answer, want] of WHY) test(`${what}: status, start and doctor say so, not "Not signed in"`, { skip }, async () => {
  const n = `why-${what.replace(/\W/g, '')}`, h = home(n), { dir } = repo(n, h);
  fs.writeFileSync(path.join(dir, 'crew.json'), '{"mainBranch":"main","people":[{"name":"T","github":"t"}]}');
  for (const args of [['status'], ['start', '1'], ['doctor'], ['ready']]) {
    const out = await against(answer, (m) => crewAsync(dir, h, args, m));
    assert.doesNotMatch(out, /Not signed in|Your login \(null\)|Missing labels/, args[0]);
    if (args[0] !== 'ready') assert.match(out, want, args[0]);
  }
});

test('gh whose sign-in was removed: crew login says to sign gh in again, not a code that would change nothing', { skip }, async () => {
  const h = home('badgh'), { dir } = repo('badgh', h), b = path.join(tmp, 'badgh-bin');
  fs.mkdirSync(b);
  fs.writeFileSync(path.join(b, 'gh'), '#!/bin/sh\n[ "$1 $2" = "auth token" ] && { echo tok; exit 0; }\necho "gh: Bad credentials (HTTP 401)" >&2; exit 1\n', { mode: 0o755 });
  const out = await against(null, (m) => crewAsync(dir, h, ['login', '--no-open'], m), { CREW_GH: 'gh', PATH: `${b}${path.delimiter}${process.env.PATH}` });
  assert.match(out, /gh auth login/);
});

test('an expired sign-in that cannot be renewed offline is not "signed out"', { skip }, async () => {
  const h = home('renew'), { dir } = repo('renew', h), conf = path.join(h, 'conf');
  fs.mkdirSync(conf);
  fs.writeFileSync(path.join(conf, 'auth.json'), JSON.stringify({ token: 'old', refresh: 'r', expires: Date.now() - 1000, refreshExpires: Date.now() + 1e9 }));
  const m = { CREW_CONFIG_DIR: conf, GH_TOKEN: '' };
  assert.equal((await against(null, (x) => crewAsync(dir, h, ['ready'], x), m)).trim(), 'ready');
  assert.match(await against([200, '{"error":"bad_refresh_token"}'], (x) => crewAsync(dir, h, ['ready'], x), m), /Not signed in/);
});

test('a dropped connection while waiting for Authorize does not end the sign-in', async () => {
  const old = process.env.CREW_CONFIG_DIR;
  process.env.CREW_CONFIG_DIR = path.join(tmp, 'poll-conf');
  try {
    const { pollDevice } = await import('../scripts/auth.mjs');
    const said = [() => { throw new TypeError('fetch failed'); }, () => ({ status: 502, text: async () => '<html>' }), () => ({ status: 200, text: async () => '{"access_token":"t1"}' })];
    const a = await pollDevice({ device_code: 'd', interval: 1, expires_in: 60 }, { f: async () => said.shift()(), sleep: async () => {} });
    assert.equal(a.token, 't1');
  } finally { if (old === undefined) delete process.env.CREW_CONFIG_DIR; else process.env.CREW_CONFIG_DIR = old; }
});

const addAll = (dir, h, files, push = true) => {
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'my own work');
  if (push) g(dir, h, 'push', '-q');
};

test('setup: commits not on GitHub yet are never published without asking', { skip }, () => {
  const h = home('unpushed');
  const { dir, bare } = repo('unpushed', h);
  addAll(dir, h, { 'wip.txt': 'not ready' }, false);
  const r = crew(dir, h, ['auto-setup', '--no-open']);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /1 commit not on GitHub yet \("my own work"\)[\s\S]*Ask the user/);
  assert.equal(onMain(dir, h, 'wip.txt'), '');
  assert.equal(g(dir, h, 'status', '--porcelain'), '');
  const other = `${dir}-other`;
  g(tmp, h, 'clone', '-q', bare, other);
  addAll(other, h, { 'theirs.txt': '1' });
  const both = crew(dir, h, ['auto-setup', '--no-open']);
  assert.match(both.out, /both moved on[\s\S]*git pull --no-rebase origin main/);
  assert.equal(g(dir, h, 'status', '--porcelain'), '');
});

test('setup: someone who can only read the repo is told so, with nothing written', { skip }, () => {
  const h = home('reader');
  const { dir } = repo('reader', h);
  const r = crew(dir, h, ['auto-setup', '--no-open'], [{ match: 'api repos/acme/reader/collaborators', code: 1 }, { match: 'api repos/acme/reader', out: { id: 1, default_branch: 'main', permissions: { admin: false, push: false, pull: true }, owner: { id: 2 } } }]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /can read acme\/reader but not change it[\s\S]*Ask acme/);
  assert.equal(g(dir, h, 'status', '--porcelain'), '');
});

test('setup: keeps the team\'s own pull request template and oddly cased files, and says what .gitignore leaves out', { skip }, () => {
  const h = home('theirs');
  const { dir } = repo('theirs', h);
  addAll(dir, h, { 'PULL_REQUEST_TEMPLATE.md': 'ours\n', 'Agents.md': 'Our rules\n', '.gitignore': '.claude/\n' });
  const r = crew(dir, h, ['auto-setup', '--no-open']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\.gitignore leaves out \.claude\/settings\.json[\s\S]*will not be asked to install crew/);
  assert.equal(onMain(dir, h, '.github/pull_request_template.md'), '');
  assert.match(onMain(dir, h, 'Agents.md'), /^Our rules\n/);
  assert.equal(g(dir, h, 'status', '--porcelain'), ''); // on a Mac the crew section used to stay behind, uncommitted
});

test('setup: protected main and a setup pull request already open points at it and pushes over nothing', { skip }, () => {
  const h = home('prot2');
  const { dir, bare } = repo('prot2', h);
  fs.writeFileSync(path.join(bare, 'hooks', 'update'), '#!/bin/sh\n[ "$1" = refs/heads/main ] && { echo "error: GH006: Protected branch update failed for refs/heads/main."; exit 1; }\nexit 0\n', { mode: 0o755 });
  const pr = 'https://github.com/acme/prot2/pull/2';
  const first = crew(dir, h, ['auto-setup', '--no-open'], [{ match: 'issue create', out: 'https://github.com/acme/prot2/issues/1' }, { match: 'pr create', out: pr }]);
  assert.equal(first.code, 0, first.out);
  const tip = g(bare, h, 'rev-parse', 'crew-setup');
  fs.mkdirSync(path.join(tmp, 'second'));
  const two = path.join(tmp, 'second', 'prot2');
  g(tmp, h, 'clone', '-q', bare, two);
  const second = crew(two, h, ['auto-setup', '--no-open'], [{ match: 'pr list', out: [{ url: pr }] }]);
  assert.equal(second.code, 0, second.out);
  assert.match(second.out, /already waiting in a pull request: https:\/\/github\.com\/acme\/prot2\/pull\/2/);
  assert.doesNotMatch(second.calls, /"create","--title"/);
  assert.equal(g(bare, h, 'rev-parse', 'crew-setup'), tip);
  assert.equal(g(two, h, 'branch', '--show-current'), 'main');
  assert.equal(g(two, h, 'status', '--porcelain'), '');
  // The branch is there but its pull request never opened: open it now.
  const third = crew(two, h, ['auto-setup', '--no-open'], [{ match: 'pr list', out: [] }, { match: 'pr create', out: pr }]);
  assert.match(third.out, /the setup is a pull request: https/);
  assert.equal(g(bare, h, 'rev-parse', 'crew-setup'), tip);
});

test('report: folder names with spaces, other drives and other repos do not get through', async () => {
  const { scrub } = await import('../scripts/report.mjs');
  for (const t of ["open 'C:\\Users\\Zoë O'Brien\\OneDrive - Bigcorp\\a b\\x.js'", 'at file:///C:/Users/Zoe Smith/Bigcorp/a.mjs:10:3', 'D:\\Work\\Bigcorp\\x.js failed', '/c/Users/Ana/Bigcorp/a.js', '/Volumes/Bigcorp Disk/a b/c.js not found', '\\\\server\\Bigcorp\\a.js', '{"cwd":"C:\\\\Users\\\\Ana\\\\Bigcorp"}', 'see https://github.com/Bigcorp/app/pull/3', 'git@github.com:Bigcorp/app.git']) {
    assert.doesNotMatch(scrub(t, { home: '/Users/me' }), /Bigcorp|Zo|Ana|Brien|Smith/, t);
  }
  const plain = 'crew status failed: see https://github.com/Musaburke/crew/issues/5, src/lib.mjs:10 and docs/notes.md, 50/50';
  assert.equal(scrub(plain, { home: '/Users/me' }), plain);
});

test('an account that cannot see the repo is told about the invite and the other account; doctor never prints a token', { skip }, () => {
  const h = home('noaccess');
  const { dir } = repo('noaccess', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  const gone = [{ match: 'issue view', code: 1, err: 'GraphQL: Could not resolve to a Repository' }, { match: 'api repos/acme/noaccess', code: 1, err: 'gh: Not Found (HTTP 404)' }];
  for (const args of [['start', '5'], ['doctor']]) {
    const r = crew(dir, h, args, gone);
    assert.match(r.out, /me can't see acme\/noaccess on GitHub[\s\S]*noaccess\/invitations[\s\S]*gh auth switch/, args[0]);
  }
  const typo = crew(dir, h, ['start', '999'], [{ match: 'issue view', code: 1 }]);
  assert.match(typo.out, /Could not read issue #999\. Check the number: it may not be in acme\/noaccess/);
  g(dir, h, 'remote', 'set-url', 'origin', 'https://me:ghp_notarealtoken@github.com/acme/noaccess.git');
  const d = crew(dir, h, ['doctor']);
  assert.match(d.out, /GitHub remote: https:\/\/github\.com\/acme\/noaccess\.git/);
  assert.doesNotMatch(d.out, /notarealtoken/);
});

test('push: git signed in as another account ("Repository not found") falls back to crew\'s sign-in', { skip }, async () => {
  const h = home('otheracct');
  const { dir } = repo('otheracct', h);
  const srv = http.createServer((q, s) => { s.writeHead(404, { 'content-type': 'text/plain' }); s.end('Repository not found.'); }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.on('listening', r));
  g(dir, h, 'remote', 'set-url', 'origin', `http://127.0.0.1:${srv.address().port}/acme/otheracct.git`);
  const js = `import(${JSON.stringify(new URL('../scripts/crew.mjs', import.meta.url).href)}).then((m) => { m.pushReady(${JSON.stringify(dir)}); })`;
  await new Promise((r) => spawn(process.execPath, ['--input-type=module', '-e', js], { cwd: dir, env: env(h), stdio: 'ignore' }).on('close', r));
  srv.close();
  assert.match(g(dir, h, 'config', '--local', '--get-all', 'credential.https://github.com.helper'), /crew\.mjs" credential/);
});

// ---------- the daily loop ----------
test('start: where GitHub has no draft pull requests (free plan, private repo) it opens an ordinary one', { skip }, () => {
  const h = home('nodraft'), { dir } = repo('nodraft', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  const r = crew(dir, h, ['start', '5'], [
    { match: 'issue view 5', out: { number: 5, title: 'Header', body: '', assignees: [], labels: [], state: 'OPEN' } },
    { match: 'pr list', out: [] }, { match: 'issue list', out: [] },
    { match: 'pr create --draft', code: 1, err: 'pull request create failed: GraphQL: Draft pull requests are not supported in this repository. (createPullRequest)' },
    { match: 'pr create --title', out: 'https://github.com/acme/nodraft/pull/6' },
  ]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Pull request \(not a draft[^\n]*pull\/6/);
});

/** crew's stand-in for gh against a small GitHub that remembers what it was sent. */
async function helper(args, answer) {
  const sent = [];
  const { ghapi } = await import('../scripts/ghapi.mjs');
  const dir = path.join(tmp, 'helper');
  if (!fs.existsSync(dir)) { execFileSync('git', ['init', '-q', '-b', 'me/5-x', dir]); execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/w.git'], { cwd: dir }); }
  const f = async (url, o) => {
    const call = { method: o.method, url: url.replace(/^https?:\/\/[^/]+\//, ''), body: o.body ? JSON.parse(o.body) : null };
    sent.push(call);
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(answer(call)) };
  };
  let out = null, error = '';
  try { out = await ghapi(args, { token: 't', f, cwd: dir }); } catch (e) { error = e.message; }
  return { out, error, sent };
}

test('without gh: pr list keeps to the base and head it was asked for, so merge does not see every PR as built on yours', async () => {
  const nodes = (c) => ({ data: { repository: { pullRequests: { nodes: /baseRefName: "me\/5-x"|headRefName: "crew-setup"/.test(c.body.query) ? [] : [{ number: 9 }] } } } });
  assert.equal((await helper(['pr', 'list', '--state', 'open', '--base', 'me/5-x', '--json', 'number'], nodes)).out, '[]');
  assert.equal((await helper(['pr', 'list', '--state', 'open', '--head', 'crew-setup', '--json', 'number'], nodes)).out, '[]');
});

test('without gh: pr edit changes the text of the PR of this branch; an option it does not know is an error, not silence', async () => {
  const answer = (c) => (c.url === 'graphql' ? { data: { repository: { pullRequests: { nodes: [{ number: 9 }] }, pullRequest: { author: { login: 'me' } }, issue: { number: 5, title: 'T', body: 'the text', state: 'OPEN' } } } } : {});
  const file = path.join(tmp, 'body.md'); fs.writeFileSync(file, 'New text');
  const r = await helper(['pr', 'edit', '--body-file', file], answer);
  assert.deepEqual(r.sent.at(-1), { method: 'PATCH', url: 'repos/acme/w/issues/9', body: { body: 'New text' } });
  const odd = await helper(['issue', 'list', '--author', 'x'], answer);
  assert.match(odd.error, /does not know "--author"/);
  assert.equal(odd.sent.length, 0);
  assert.equal((await helper(['pr', 'view', '9', '--json', 'author', '-q', '.author.login'], answer)).out, 'me');
  assert.match((await helper(['issue', 'view', '5'], answer)).out, /the text/);
  const made = await helper(['issue', 'create', '-t', 'A', '--body=B', '--label', 'doing,area:site'], answer);
  assert.deepEqual(made.sent.at(-1).body, { title: 'A', body: 'B', labels: ['doing', 'area:site'] });
});

test('finish: says a review was requested only from people GitHub really asked', { skip }, () => {
  const h = home('asked'), { dir } = repo('asked', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }, { name: 'Ann', github: 'ann' }, { name: 'Jon', github: 'jon' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  g(dir, h, 'switch', '-qc', 'me/5-x'); g(dir, h, 'commit', '-q', '--allow-empty', '-m', 'work');
  const r = crew(dir, h, ['finish'], [
    { match: 'pr view 6 --json reviewRequests', out: { reviewRequests: [{ __typename: 'User', login: 'Ann' }] } },
    { match: 'pr view', out: { number: 6, title: 'X', url: 'https://github.com/acme/asked/pull/6', isDraft: false, body: 'Closes #5' } },
  ]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /requested from Ann: /);
  assert.match(r.out, /Could not request a review from Jon \(jon\)/);
});

test('merge: says where you really are: in a task folder of its own, over unsaved changes, or back on main', { skip }, () => {
  const h = home('where'), { dir } = repo('where', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  const routes = [{ match: 'pr view', out: { number: 6, title: 'X', url: 'https://github.com/acme/where/pull/6', author: { login: 'me' }, reviews: [], statusCheckRollup: [], state: 'OPEN', headRefName: 'me/5-x', body: 'Closes #5', mergeable: 'MERGEABLE' } }, { match: 'pr list', out: [] }];
  const task = path.join(tmp, 'task', 'where'); // same last name, so the fake gh answers for it
  g(dir, h, 'worktree', 'add', '-q', '-b', 'me/5-x', task);
  const apart = crew(task, h, ['merge'], routes);
  assert.equal(apart.code, 0, apart.out);
  assert.match(apart.out, /still on me\/5-x: main is open in the project's other folder/);
  assert.doesNotMatch(apart.out, /You are back on main/);
  g(dir, h, 'switch', '-qc', 'me/7-y'); fs.writeFileSync(path.join(dir, 'a.txt'), 'theirs'); g(dir, h, 'commit', '-qam', 'y'); fs.writeFileSync(path.join(dir, 'a.txt'), 'unsaved');
  assert.match(crew(dir, h, ['merge'], routes).out, /still on me\/7-y, because git could not switch to main/);
  g(dir, h, 'checkout', '-q', 'a.txt');
  assert.match(crew(dir, h, ['merge'], routes).out, /You are back on main, up to date/);
});

test('merge and finish: GitHub refusing to answer is not "no pull request"', { skip }, () => {
  const h = home('limit'), { dir } = repo('limit', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q'); g(dir, h, 'switch', '-qc', 'me/5-x');
  for (const cmd of ['merge', 'finish']) {
    const busy = crew(dir, h, [cmd], [{ match: 'pr view', code: 1, err: 'GraphQL: API rate limit already exceeded for user ID 1.' }]);
    assert.match(busy.out, /too many this hour/); assert.notEqual(busy.code, 0);
    assert.doesNotMatch(busy.out, /No PR found|has no pull request/);
  }
  assert.match(crew(dir, h, ['finish'], [{ match: 'pr view', code: 1, err: 'no pull requests found for branch "me/5-x"' }]).out, /crew gh pr create --base main --head me\/5-x/);
});

test('plan: a finished task is not made again, a closed phase opens, an impossible date or a refused read creates nothing', { skip }, () => {
  const h = home('plan'), { dir } = repo('plan', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  const file = path.join(tmp, 'plan-new.json'), doc = path.join(tmp, 'plan-new.md');
  fs.writeFileSync(doc, '# Plan');
  const plan = (phases, routes) => { fs.writeFileSync(file, typeof phases === 'string' ? phases : JSON.stringify({ phases })); return crew(dir, h, ['plan', '--file', file, '--doc', doc], routes); };
  const phase = { title: 'One', due: '2027-03-01', tasks: [{ title: 'Form' }, { title: 'Results', after: ['Form'] }, { title: 'Dropped' }] };
  const closed = (number, title, more) => ({ number, title, state: 'closed', milestone: { title: 'One' }, ...more });
  const there = [
    { match: 'api repos/acme/plan/milestones?', out: [{ number: 4, title: 'One', state: 'closed' }] },
    { match: 'api repos/acme/plan/issues?', out: [closed(3, 'Form', { state_reason: 'completed' }), closed(2, 'Dropped', { state_reason: 'not_planned' }), { number: 9, title: 'Results', state: 'open', pull_request: {} }] },
    { match: 'issue create --title Results', out: 'https://github.com/acme/plan/issues/11' }, { match: 'issue create', out: 'https://github.com/acme/plan/issues/12' },
    { match: 'api repos/acme/plan/issues/3 --jq', out: '9003' },
  ];
  const r = plan([phase], there);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Form \(already done\)/);
  assert.match(r.out, /#11 Results waits for #3 Form/);
  assert.match(r.out, /was closed, open again/);
  assert.doesNotMatch(r.calls, /"--title","Form"/);
  assert.match(r.calls, /"--title","Dropped"/);
  assert.match(r.calls, /"PATCH","repos\/acme\/plan\/milestones\/4","-f","state=open"/);
  const nothing = (x, why) => { assert.notEqual(x.code, 0); assert.match(x.out, why); assert.doesNotMatch(x.calls, /"create"|"POST"|"PUT"|"PATCH"/); };
  nothing(plan([{ ...phase, due: '2027-02-31' }], there), /real day/);
  nothing(plan('{"phases":[', there), /not valid JSON/);
  const busy = { code: 1, err: 'HTTP 403: API rate limit exceeded' };
  nothing(plan([phase], [{ match: 'api repos/acme/plan/milestones?', ...busy }]), /Could not read the phases and tasks/);
  nothing(plan([phase], [there[0], { match: 'api repos/acme/plan/issues?', ...busy }]), /Could not read the phases and tasks/);
  nothing(crew(dir, h, ['plan', '--file', path.join(tmp, 'none.json')]), /There is no file/);
});

test('start and merge: pull requests that could not be read are not "none"', { skip }, () => {
  const h = home('unread'), { dir } = repo('unread', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }, { name: 'Ann', github: 'ann' }], review: 'off' }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  const down = { match: 'pr list', code: 1, err: 'HTTP 502: Bad Gateway' };
  const s = crew(dir, h, ['start', '5'], [{ match: 'issue view 5', out: { number: 5, title: 'X', body: '', assignees: [], labels: [], state: 'OPEN' } }, down]);
  assert.notEqual(s.code, 0);
  assert.match(s.out, /Could not read the open pull requests/);
  assert.equal(g(dir, h, 'branch', '--show-current'), 'main');
  g(dir, h, 'switch', '-qc', 'me/5-x');
  const m = crew(dir, h, ['merge'], [{ match: 'pr view', out: { number: 6, title: 'X', url: 'u', author: { login: 'me' }, reviews: [], statusCheckRollup: [], state: 'OPEN', headRefName: 'me/5-x', body: 'Closes #5', mergeable: 'MERGEABLE' } }, down]);
  assert.notEqual(m.code, 0);
  assert.match(m.out, /Not merged: could not check/);
  assert.doesNotMatch(m.calls, /"pr","merge"/);
});

test('pause, start and finish: what GitHub did not take is said, not called done', { skip }, () => {
  const h = home('silent'), { dir } = repo('silent', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }, { name: 'Ann', github: 'ann' }], review: 'off' }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  const task = [{ match: 'issue view 5', out: { number: 5, title: 'X', body: '', assignees: [], labels: [], state: 'OPEN' } }, { match: 'pr create', out: 'https://github.com/acme/silent/pull/6' }];
  // Someone deleted the "doing" label: crew puts it back and claims the task.
  const s = crew(dir, h, ['start', '5'], [{ match: 'issue edit 5', outs: [''], code: 1, err: "'doing' not found" }, ...task]);
  assert.match(s.calls, /"label","create","doing"/);
  assert.match(s.out, /Started #5[\s\S]*could not be assigned to you/);
  const lost = crew(dir, h, ['pause', 'Next: the form'], [{ match: 'issue comment', code: 1, err: 'HTTP 502: Bad Gateway' }]);
  assert.notEqual(lost.code, 0);
  assert.match(lost.out, /pushed[\s\S]*note was NOT posted/);
  assert.match(crew(dir, h, ['pause', 'Next: the form']).out, /Paused #5\.[\s\S]*Handover note posted/);
  const pr = { number: 6, title: 'X', url: 'u', body: 'Closes #5' };
  const over = crew(dir, h, ['finish'], [{ match: 'pr view', out: { ...pr, isDraft: false, state: 'MERGED' } }]);
  assert.notEqual(over.code, 0);
  assert.match(over.out, /already merged[\s\S]*crew gh pr create/);
  const draft = crew(dir, h, ['finish'], [{ match: 'pr view', out: { ...pr, isDraft: true, state: 'OPEN' } }, { match: 'pr ready', code: 1, err: 'HTTP 502' }]);
  assert.match(draft.out, /still a draft/);
  // A half-done merge: "commit first" would commit the conflict markers.
  const b = g(dir, h, 'branch', '--show-current');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'mine'); g(dir, h, 'commit', '-qam', 'mine');
  g(dir, h, 'switch', '-q', 'main'); fs.writeFileSync(path.join(dir, 'a.txt'), 'theirs'); g(dir, h, 'commit', '-qam', 'theirs'); g(dir, h, 'push', '-q'); g(dir, h, 'switch', '-q', b);
  assert.match(crew(dir, h, ['finish']).out, /hit conflicts/);
  for (const cmd of ['finish', 'pause']) assert.match(crew(dir, h, [cmd]).out, /half done, with conflicts in:\na\.txt/);
});

test('handoff: teammates\' commits that came in with main are not this chat\'s work; an expired sign-in keeps the note', async () => {
  const h = home('handoff'), { dir, bare } = repo('handoff', h);
  const { sessionWork, queue, flush, readOutbox } = await import('../scripts/notes.mjs');
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  const head = g(dir, h, 'rev-parse', 'HEAD');
  const other = path.join(tmp, 'handoff-jon');
  const theirs = (name) => { fs.writeFileSync(path.join(other, name), 'x'); g(other, h, 'add', '-A'); g(other, h, 'commit', '-qm', `Jon ${name}`); g(other, h, 'push', '-q'); };
  g(tmp, h, 'clone', '-q', bare, other); theirs('one.txt');
  g(dir, h, 'pull', '-q'); g(dir, h, 'switch', '-qc', 'me/5-x');
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'x'); g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'Mine');
  theirs('two.txt'); g(dir, h, 'fetch', '-q'); g(dir, h, 'merge', '-q', '--no-edit', 'origin/main');
  const w = sessionWork(dir, { head });
  assert.deepEqual([w.commits, w.changed], [['Mine'], ['mine.txt']]);
  queue(dir, { cid: 'c1', kind: 'note', to: 'all', text: 'hi' });
  // In a process of its own, so crew picks up this sign-in.
  const script = `const { flush } = await import(${JSON.stringify(new URL('../scripts/notes.mjs', import.meta.url).href)});
    await flush(${JSON.stringify(dir)}, { github: () => ({}), postOnce: async () => { throw Object.assign(new Error('GitHub sign-in has expired.'), { status: 401 }); } });`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8', env: env(h, { CREW_GH: 'api', GH_TOKEN: 'x' }) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(readOutbox(dir)[0]?.error || 'dropped', /expired/);
});

test('guard: on main, a redirection right after quoted words is still a write', () => {
  const h = home('redir');
  const { dir } = repo('redir', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), '{"mainBranch":"main","people":[{"name":"me","github":"me"}]}');
  const ask = (command) => spawnSync(process.execPath, [path.join(SCRIPTS, 'guard.mjs')], { cwd: dir, encoding: 'utf8', env: env(h), input: JSON.stringify({ cwd: dir, tool_name: 'Bash', tool_input: { command } }) }).stdout;
  for (const c of ['echo "x">a.txt', "echo 'x'>>README.md", 'printf "a">"my file.md"']) assert.match(ask(c), /"deny"/, c);
  for (const c of ['echo "a > b"', 'echo "a>b.js"', "awk '$1>5' a.txt", '[[ "a" == "b" ]]', 'node -e "if (1>0) x()"', 'echo "x">/dev/null', 'git log --format="%h>%s"']) assert.equal(ask(c), '', c);
});

test('catchup: GitHub not answering is not "nothing new"', { skip }, () => {
  const h = home('catch');
  const { dir } = repo('catch', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), '{"mainBranch":"main","people":[{"name":"me","github":"me"}]}');
  const quiet = crew(dir, h, ['catchup']);
  assert.match(quiet.out, /Nothing new/);
  const down = crew(dir, h, ['catchup'], [{ match: 'pr list', err: 'HTTP 502', code: 1 }, { match: 'issue list', err: 'HTTP 502', code: 1 }]);
  assert.doesNotMatch(down.out, /Nothing new/);
  assert.match(down.out, /Could not read/);
});

test('pause and finish: a push GitHub did not take says what to do, and that the work is safe', { skip }, () => {
  const h = home('pushno'), { dir, bare } = repo('pushno', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  g(dir, h, 'switch', '-qc', 'me/5-x'); g(dir, h, 'push', '-qu', 'origin', 'me/5-x');
  const other = path.join(tmp, 'pushno-jon');
  g(tmp, h, 'clone', '-q', '-b', 'me/5-x', bare, other);
  fs.writeFileSync(path.join(other, 'jon.txt'), 'x'); g(other, h, 'add', '-A'); g(other, h, 'commit', '-qm', 'Jon helps'); g(other, h, 'push', '-q');
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'x'); g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'Mine');
  for (const cmd of ['pause', 'finish']) {
    const r = crew(dir, h, [cmd]);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /git pull --no-rebase origin me\/5-x/, cmd);
    assert.match(r.out, /safe on this computer/, cmd);
    assert.doesNotMatch(r.out, /hint:|\[rejected\]/, cmd);
  }
  g(dir, h, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'me/5-x');
  assert.equal(crew(dir, h, ['pause']).code, 0);
  g(dir, h, 'commit', '-q', '--allow-empty', '-m', 'more');
  g(dir, h, 'remote', 'set-url', 'origin', 'https://github.com.invalid/acme/pushno.git');
  assert.match(crew(dir, h, ['pause']).out, /could not reach GitHub.*safe on this computer/is);
});

test('start: too many requests is said as that, not "check the number"', { skip }, () => {
  const h = home('busy'), { dir } = repo('busy', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  // GitHub counts GraphQL (issues, pull requests) apart from the rest, so "who am I" still answers.
  const err = 'GraphQL: API rate limit already exceeded for user ID 1.';
  const busy = crew(dir, h, ['start', '5'], [{ match: 'issue view', code: 1, err }, { match: 'api graphql', code: 1, err }]);
  assert.match(busy.out, /too many this hour/);
  assert.doesNotMatch(busy.out, /Check the number/);
  assert.match(crew(dir, h, ['start', '5'], [{ match: 'issue view', code: 1, err: 'Could not resolve to an issue' }]).out, /Check the number/);
});

test('without gh: a review that is only a comment works as gh writes it', async () => {
  const r = await helper(['pr', 'review', '9', '--comment', '--body', 'Nice'], () => ({}));
  assert.equal(r.error, '');
  assert.deepEqual(r.sent.at(-1), { method: 'POST', url: 'repos/acme/w/pulls/9/reviews', body: { event: 'COMMENT', body: 'Nice' } });
});

test('pause: the project\'s pre-push hook runs once, on the real push, not on crew\'s own check that it may push', { skip: skip || process.platform === 'win32' }, () => {
  const h = home('hook'), { dir } = repo('hook', h);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Me', github: 'me' }] }));
  g(dir, h, 'add', '-A'); g(dir, h, 'commit', '-qm', 'crew'); g(dir, h, 'push', '-q');
  g(dir, h, 'switch', '-qc', 'me/5-x'); g(dir, h, 'commit', '-q', '--allow-empty', '-m', 'work');
  const ran = path.join(tmp, 'hook-ran');
  fs.writeFileSync(path.join(dir, '.git/hooks/pre-push'), `#!/bin/sh\necho run >> "${ran}"\n`, { mode: 0o755 });
  assert.equal(crew(dir, h, ['pause']).code, 0);
  assert.equal(fs.readFileSync(ran, 'utf8'), 'run\n');
});

test('without gh: a refusal says why, as GitHub gave it', async () => {
  const { ghapi } = await import('../scripts/ghapi.mjs');
  await helper([], () => ({})); // makes the repo
  const say = async (body) => { try { await ghapi(['pr', 'review', '9', '--approve', '--body', 'ok'], { token: 't', cwd: path.join(tmp, 'helper'), f: async () => ({ ok: false, status: 422, headers: { get: () => null }, text: async () => body }) }); } catch (e) { return e.message; } };
  assert.match(await say('{"message":"Unprocessable Entity","errors":["Review Can not approve your own pull request"]}'), /Can not approve your own pull request/);
  assert.match(await say('{"message":"Validation Failed","errors":[{"message":"title can\'t be blank","field":"title"}]}'), /title can't be blank/);
  assert.match(await say('{"message":"Validation Failed","errors":[{"resource":"Label","code":"already_exists","field":"name"}]}'), /name already_exists/);
  assert.equal(await say('<html>no</html>'), 'GitHub 422: <html>no</html>');
});
