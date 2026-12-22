// crew's own sign-in (device flow), its gh stand-in, auto-setup's answers and the consent rules.
// No network: GitHub is a fake fetch. Runs on every system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew-signin-')));
process.env.CREW_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOME = path.join(tmp, 'home');
process.env.USERPROFILE = process.env.HOME;
fs.mkdirSync(process.env.HOME, { recursive: true });

const auth = await import('../scripts/auth.mjs');
const { ghapi, parseArgs, jq, shape } = await import('../scripts/ghapi.mjs');
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const SCRIPTS = fileURLToPath(new URL('../scripts/', import.meta.url));

/** A fake fetch: routes are [method, url-regex, status, body]; every call is logged. */
function fakeFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ method, url: String(url), body: init.body ? JSON.parse(init.body) : undefined, accept: init.headers?.accept });
    const r = routes.find(([m, re]) => m === method && re.test(String(url)));
    if (!r) return new Response('{"message":"Not Found"}', { status: 404 });
    const body = typeof r[3] === 'function' ? r[3](calls.at(-1)) : r[3];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: r[2], headers: r[4] || {} });
  };
  f.calls = calls;
  return f;
}

test('device flow: waits through pending and slow_down, then saves the token for this user only', async () => {
  const answers = [{ error: 'authorization_pending' }, { error: 'slow_down', interval: 5 }, { access_token: 'ghu_abc', expires_in: 28800, refresh_token: 'ghr_x', refresh_token_expires_in: 15897600 }];
  const f = fakeFetch([['POST', /oauth\/access_token/, 200, () => answers.shift()]]);
  const waits = [];
  const a = await auth.pollDevice({ device_code: 'd', interval: 5, expires_in: 900 }, { f, sleep: async (ms) => waits.push(ms) });
  assert.equal(a.token, 'ghu_abc');
  assert.deepEqual(waits, [5000, 5000, 10000]);
  assert.match(f.calls[0].url, /client_id=Iv23liqVt2826zkl30Wf/);
  assert.match(f.calls[0].url, /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code/);
  assert.equal(auth.readAuth().refresh, 'ghr_x');
  if (process.platform !== 'win32') assert.equal(fs.statSync(auth.authFile()).mode & 0o777, 0o600);
});

test('device flow: cancel and expiry give plain reasons', async () => {
  const sleep = async () => {};
  await assert.rejects(auth.pollDevice({ device_code: 'd' }, { f: fakeFetch([['POST', /access_token/, 200, { error: 'access_denied' }]]), sleep }), /cancelled/);
  await assert.rejects(auth.pollDevice({ device_code: 'd' }, { f: fakeFetch([['POST', /access_token/, 200, { error: 'expired_token' }]]), sleep }), /expired/);
  await assert.rejects(auth.startDevice(fakeFetch([['POST', /device\/code/, 200, { error: 'device_flow_disabled' }]])), /turned off/);
});

test('crew token: used as is, refreshed under 10 minutes left (client id only), old one kept when offline', async () => {
  const now = Date.now();
  auth.saveAuth({ token: 'fresh', refresh: 'r1', expires: now + 3600000, refreshExpires: now + 1e10 });
  assert.equal(await auth.crewToken({ f: fakeFetch([]) }), 'fresh');
  auth.saveAuth({ token: 'old', refresh: 'r1', expires: now + 120000, refreshExpires: now + 1e10 });
  const f = fakeFetch([['POST', /access_token/, 200, { access_token: 'new', expires_in: 28800, refresh_token: 'r2' }]]);
  assert.equal(await auth.crewToken({ f }), 'new');
  assert.match(f.calls[0].url, /grant_type=refresh_token&refresh_token=r1/);
  assert.doesNotMatch(f.calls[0].url, /secret/);
  assert.equal(auth.readAuth().refresh, 'r2');
  auth.saveAuth({ token: 'old', refresh: 'r1', expires: now + 120000 });
  assert.equal(await auth.crewToken({ f: async () => { throw new Error('offline'); } }), 'old');
  auth.saveAuth({ token: 'dead', refresh: 'r1', expires: now - 1000, refreshExpires: now - 1 });
  assert.equal(await auth.crewToken({ f: fakeFetch([]) }), null);
  auth.forgetAuth();
  assert.equal(await auth.crewToken(), null);
});

test('stand-in: argument parsing and the small jq crew uses', () => {
  assert.deepEqual(parseArgs(['issue', 'edit', '5', '--add-label', 'a', '--add-label', 'b', '--draft']), { pos: ['issue', 'edit', '5'], opts: { 'add-label': ['a', 'b'], draft: true } });
  assert.equal(jq({ login: 'me' }, '.login'), 'me');
  assert.equal(jq([{ login: 'a' }, { login: 'b' }], '[.[].login]'), '["a","b"]');
  assert.throws(() => jq({}, 'map(.x)'), /cannot run/);
});

test('stand-in: GraphQL lists come out flat, the way gh prints them', () => {
  const node = { number: 3, labels: { nodes: [{ name: 'doing' }] }, reviewDecision: null, reviewRequests: { nodes: [{ requestedReviewer: { login: 'ali' } }] }, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 't', status: 'COMPLETED', conclusion: 'SUCCESS' }] } } } }] } };
  assert.deepEqual(shape(node, 'number,labels,reviewDecision,reviewRequests,statusCheckRollup'), { number: 3, labels: [{ name: 'doing' }], reviewDecision: '', reviewRequests: [{ __typename: 'User', login: 'ali' }], statusCheckRollup: [{ __typename: 'CheckRun', name: 't', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
});

const repoDir = path.join(tmp, 'clone');
fs.mkdirSync(repoDir);
g(repoDir, 'init', '-q', '-b', 'main');
g(repoDir, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');

test('stand-in: the writes crew makes, as REST calls on the right repo', async () => {
  const R = 'https://api.github.com/repos/acme/widgets';
  const f = fakeFetch([
    ['GET', /\/user$/, 200, { login: 'me' }],
    ['POST', /issues\/5\/labels$/, 200, []],
    ['DELETE', /issues\/5\/labels\/paused$/, 404, { message: 'Label does not exist' }],
    ['POST', /issues\/5\/assignees$/, 201, {}],
    ['POST', /\/pulls$/, 201, { number: 9, html_url: 'https://github.com/acme/widgets/pull/9' }],
    ['POST', /issues\/9\/labels$/, 200, []],
    ['POST', /\/labels$/, 422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] }],
    ['PATCH', /\/labels\/doing$/, 200, {}],
    ['GET', /\/pulls\/9$/, 200, { number: 9, title: 'Flight search', node_id: 'PR_1', head: { ref: 'me/5-flight', repo: { full_name: 'acme/widgets' } } }],
    ['PUT', /\/pulls\/9\/merge$/, 200, { merged: true }],
    ['DELETE', /git\/refs\/heads\/me\/5-flight$/, 204, ''],
  ]);
  const run = (args) => ghapi(args, { token: 't', f, cwd: repoDir });
  assert.equal(await run(['issue', 'edit', '5', '--add-label', 'doing', '--remove-label', 'paused', '--add-assignee', '@me']), '');
  assert.deepEqual(f.calls.find((c) => c.url.endsWith('/assignees')).body, { assignees: ['me'] });
  assert.equal(await run(['pr', 'create', '--draft', '--title', 'T', '--body', 'Closes #5', '--base', 'main', '--head', 'me/5-flight', '--label', 'area:site']), 'https://github.com/acme/widgets/pull/9');
  assert.deepEqual(f.calls.find((c) => c.method === 'POST' && c.url === `${R}/pulls`).body, { title: 'T', body: 'Closes #5', base: 'main', head: 'me/5-flight', draft: true });
  await run(['label', 'create', 'doing', '--color', '8fb8e8', '--description', 'd', '--force']);
  assert.equal(f.calls.at(-1).method, 'PATCH');
  await run(['pr', 'merge', '9', '--squash', '--delete-branch']);
  assert.deepEqual(f.calls.find((c) => c.method === 'PUT').body, { merge_method: 'squash', commit_title: 'Flight search (#9)' });
  assert.equal(f.calls.at(-1).method, 'DELETE');
  await assert.rejects(run(['repo', 'delete']), /does not handle/);
  await assert.rejects(ghapi(['issue', 'view', '5'], { f, cwd: repoDir }), /Not signed in/);
});

test('stand-in: api --paginate follows GitHub\'s next links', async () => {
  const f = fakeFetch([
    ['GET', /collaborators\?per_page=100$/, 200, [{ login: 'a' }], { link: '<https://api.github.com/repos/acme/widgets/collaborators?per_page=100&page=2>; rel="next"' }],
    ['GET', /page=2$/, 200, [{ login: 'b' }]],
  ]);
  assert.equal(await ghapi(['api', 'repos/acme/widgets/collaborators', '--paginate', '--jq', '[.[].login]'], { token: 't', f, cwd: repoDir }), '["a","b"]');
});

test('auto-setup answers: collaborators as the team, leads for small teams, lockfiles shared, package scripts', async () => {
  fs.writeFileSync(path.join(repoDir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest', lint: 'eslint .', dev: 'vite' } }));
  fs.writeFileSync(path.join(repoDir, 'pnpm-lock.yaml'), '');
  process.env.CREW_TEST = '1'; process.env.CREW_AS = 'musa';
  const { defaultAnswers } = await import('../scripts/crew.mjs');
  const a = defaultAnswers(repoDir, 'acme/widgets', 'main', { collaborators: ['musa', 'sayed', 'dependabot[bot]'], userName: (l) => ({ musa: 'Musa Burke' }[l]) });
  assert.deepEqual(a.people, [{ name: 'Musa', github: 'musa' }, { name: 'sayed', github: 'sayed' }]);
  assert.deepEqual(a.leads, ['musa', 'sayed']);
  assert.deepEqual(a.shared, ['crew.json', 'pnpm-lock.yaml', 'docs/contract.md']);
  assert.deepEqual(a.commands, { test: 'pnpm run test', lint: 'pnpm run lint' });
  assert.deepEqual(a.areas, {});
  const big = defaultAnswers(repoDir, 'acme/widgets', 'main', { collaborators: ['musa', 'a', 'b', 'c'] });
  assert.deepEqual(big.leads, ['musa']);
});

test('consent: asks at most twice per repo, never after a no, never outside GitHub', async () => {
  const { shouldOffer, readDeclined, writeDeclined } = await import('../scripts/crew.mjs');
  assert.equal(shouldOffer(null), false);
  assert.equal(shouldOffer('acme/a'), true);
  assert.equal(shouldOffer('acme/a'), true);
  assert.equal(shouldOffer('acme/a'), false);
  writeDeclined({ ...readDeclined(), 'acme/b': { declined: true } });
  assert.equal(shouldOffer('acme/b'), false);
});

test('privacy: a repo without crew.json gets one consent line, no gh call and no network; a declined repo gets nothing', { skip: process.platform === 'win32' ? 'fake gh needs a POSIX shell' : false }, () => {
  const home = path.join(tmp, 'home2');
  const bin = path.join(tmp, 'bin2');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(bin, { recursive: true });
  const log = path.join(tmp, 'gh-calls.log');
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho "$@" >> "${log}"\n`, { mode: 0o755 });
  const noNet = path.join(tmp, 'nonet.mjs');
  fs.writeFileSync(noNet, `globalThis.fetch = () => { require('fs').appendFileSync(${JSON.stringify(log)}, 'fetch\\n'); throw new Error('no'); };`.replace("require('fs')", "process.getBuiltinModule('fs')"));
  const r = path.join(tmp, 'other');
  fs.mkdirSync(r);
  g(r, 'init', '-q'); g(r, 'remote', 'add', 'origin', 'git@github.com:acme/other.git');
  const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: `${bin}${path.delimiter}${process.env.PATH}`, CLAUDE_PROJECT_DIR: r };
  const start = () => spawnSync(process.execPath, ['--import', noNet, path.join(SCRIPTS, 'session-start.mjs')], { input: '{}', encoding: 'utf8', env, cwd: r }).stdout;
  const out = start();
  assert.match(out, /^crew: not set up in this repo\. Ask the user once/);
  assert.ok(Buffer.byteLength(out) < 300);
  assert.equal(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', '');
  assert.deepEqual(fs.readdirSync(r), ['.git']);
  spawnSync(process.execPath, [path.join(SCRIPTS, 'crew.mjs'), 'decline'], { env, cwd: r, encoding: 'utf8' });
  assert.equal(start(), '');
});

test('crew pin: every crew reference in the PR check points at one version tag', async () => {
  const { pinTo } = await import('../scripts/crew.mjs');
  const tpl = fs.readFileSync(new URL('../templates/github/workflows/crew-check.yml', import.meta.url), 'utf8');
  const pinned = pinTo(tpl, '1.2.3');
  assert.equal(pinned, tpl.replaceAll('github:Musaburke/crew ', 'github:Musaburke/crew#v1.2.3 ').replace(/github:Musaburke\/crew$/gm, 'github:Musaburke/crew#v1.2.3'));
  const old = 'run: npx --yes --allow-git=root github:Musaburke/crew#v1.0.0 check-pr\n  x=$(npx github:Musaburke/crew#easy-setup check-pr --test-command)\n';
  assert.equal(pinTo(old, '1.1.0'), old.replace('#v1.0.0', '#v1.1.0').replace('#easy-setup', '#v1.1.0'));
  assert.equal(pinTo(pinned, '1.2.3'), pinned);
});

test('lead rule: crew.json leads (everyone when none listed) plus admins and maintainers, as the dashboard does', async () => {
  const { leadIn } = await import('../scripts/crew.mjs');
  const cfg = { people: [{ github: 'Musa' }, { github: 'sayed' }], leads: ['musa'] };
  assert.equal(leadIn(cfg, 'musa', 'WRITE'), true);
  assert.equal(leadIn(cfg, 'sayed', 'WRITE'), false);
  assert.equal(leadIn(cfg, 'sayed', 'MAINTAIN'), true);
  assert.equal(leadIn({ people: cfg.people }, 'sayed', 'WRITE'), true); // no leads list: everyone on the team
  assert.equal(leadIn({ people: cfg.people }, 'stranger', 'WRITE'), false);
  assert.equal(leadIn(cfg, 'sayed', () => 'ADMIN'), true);
});

test('crew gh for members: reading and their own work only', async () => {
  const { memberMayRun } = await import('../scripts/crew.mjs');
  const ok = (a) => memberMayRun(a, 'sayed');
  assert.equal(ok(['pr', 'view', '9', '--json', 'title']), true);
  assert.equal(ok(['pr', 'review', '9', '--approve', '--body', 'nice']), true);
  assert.equal(ok(['issue', 'create', '--title', 'T', '--body', 'b']), true);
  assert.equal(ok(['issue', 'create', '--title', 'T', '--assignee', '@me']), true);
  assert.equal(ok(['issue', 'create', '--title', 'T', '--assignee', 'musa']), false);
  assert.equal(ok(['issue', 'create', '--title', 'T', '--milestone', 'Launch']), false);
  assert.equal(ok(['issue', 'edit', '5', '--add-assignee', 'sayed']), false);
  assert.equal(ok(['issue', 'close', '5']), false);
  assert.equal(ok(['pr', 'merge', '9']), false);
  assert.equal(ok(['pr', 'edit', '9', '--body-file', 'x.md']), true);
  assert.equal(ok(['pr', 'edit', '9', '--remove-reviewer', 'musa']), false);
  assert.equal(ok(['label', 'create', 'x']), false);
});

test('gh stand-in: -F sends numbers and true/false as themselves, -f always as text', async () => {
  let sent;
  const f = async (url, o) => { sent = JSON.parse(o.body); return new Response('{}', { status: 200 }); };
  await ghapi(['api', '-X', 'POST', 'repos/acme/widgets/issues/1/dependencies/blocked_by', '-F', 'issue_id=9012', '-F', 'on=true', '-F', 'name=v1', '-f', 'text=12'], { token: 't', f, cwd: repoDir });
  assert.deepEqual(sent, { issue_id: 9012, on: true, name: 'v1', text: '12' });
});
