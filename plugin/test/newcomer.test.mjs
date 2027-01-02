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
  g(dir, h, 'remote', 'add', 'origin', bare);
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
