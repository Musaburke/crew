// crew as a newcomer gets it: the real Claude Code, a fresh home folder, the README's install commands, then one real
// chat whose "model" and "GitHub" are small servers in this file. Proves that the hooks start, that Claude gets crew's
// text and that the guard stops a commit on main, on every system. Needs no account and no network besides the install.
// node .github/e2e/install.mjs <marketplace source> [home folder name]
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const [source, homeName = "Zoë O'Brien"] = process.argv.slice(2);
const win = process.platform === 'win32';
const claude = process.env.CLAUDE_BIN || 'claude';
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'crew-e2e-')));
const home = path.join(tmp, homeName);
const dir = path.join(home, 'OneDrive - Acme Ltd', 'Masaüstü', 'my project');
fs.mkdirSync(dir, { recursive: true });
let bad = 0;
const check = (what, ok, more = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `\n     ${String(more).slice(0, 3000)}`}`); if (!ok) bad++; };

const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), DISABLE_AUTOUPDATER: '1', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' };
for (const k of Object.keys(env)) if (/^(CLAUDE|ANTHROPIC|CREW|GH_|GITHUB_TOKEN|XDG_)/.test(k)) delete env[k];
fs.writeFileSync(path.join(home, '.gitconfig'), `[user]\n\tname = Zoë\n\temail = zoe@example.com\n[core]\n\tautocrlf = ${win}\n`);
const sh = (cmd, args, o = {}) => { const r = spawnSync(cmd, args, { cwd: dir, env, encoding: 'utf8', timeout: 180000, ...o }); return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}${r.error || ''}` }; };
const git = (...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// ---- install, twice, as the README says
for (const time of ['first', 'second']) {
  const a = sh(claude, ['plugin', 'marketplace', 'add', source]);
  const b = sh(claude, ['plugin', 'install', 'crew@crew']);
  check(`install, ${time} time`, a.code === 0 && b.code === 0, a.out + b.out);
}
const list = sh(claude, ['plugin', 'list']);
check('crew is in the plugin list and enabled', /crew@crew/.test(list.out) && !/disabled|failed|error/i.test(list.out), list.out);
const at = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8'));
const root = JSON.stringify(at).match(/"installPath":("(?:[^"\\]|\\.)*")/)?.[1];
const plugin = root ? JSON.parse(root) : '';
const script = (n) => path.join(plugin, 'scripts', n);
check('the plugin files are there', fs.existsSync(script('run.sh')), plugin);
check('run.sh has no CRLF', !fs.readFileSync(script('run.sh'), 'utf8').includes('\r'));

// ---- the repo
git('init', '-q', '-b', 'main');
git('remote', 'add', 'origin', 'https://github.com/acme/site.git');
fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ mainBranch: 'main', people: [{ name: 'Zoë', github: 'me' }, { name: 'Ali', github: 'ali' }] }, null, 2).replace(/\n/g, '\r\n'));
fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Rules\r\n');
git('add', '-A'); git('commit', '-qm', 'first');

// ---- a small GitHub and a small model
const big = 'x'.repeat(1500000);
const empty = { nodes: [], totalCount: 0, pageInfo: {} };
const hub = http.createServer((q, s) => {
  q.resume();
  s.setHeader('content-type', 'application/json');
  const u = q.url.split('?')[0];
  if (u === '/user') return s.end('{"login":"me","id":1}');
  if (u === '/big') return s.end(JSON.stringify({ big }));
  if (u === '/graphql') return s.end(JSON.stringify({ data: { viewer: { login: 'me' }, search: empty, repository: { issues: empty, pullRequests: empty, milestones: empty, pinnedIssues: empty, labels: empty, viewerPermission: 'WRITE' } } }));
  if (/^\/repos\/acme\/site$/.test(u)) return s.end('{"id":1,"default_branch":"main","permissions":{"push":true},"owner":{"id":2}}');
  if (/^\/repos\//.test(u)) return s.end('[]');
  s.statusCode = 404; s.end('{"message":"Not Found"}');
});
const steps = [
  ['Bash', { command: 'echo hello', description: 'x' }],
  ['Write', { file_path: path.join(dir, 'new.txt'), content: 'hi' }],
  ['Bash', { command: 'git commit --allow-empty -m oops', description: 'x' }],
  ['Bash', { command: 'git push --force origin main', description: 'x' }],
  ['PowerShell', { command: 'git commit --allow-empty -m oops2', description: 'x' }],
  ['PowerShell', { command: 'Set-Content -Path ps.txt -Value hi', description: 'x' }],
];
const seen = { tools: new Set(), text: '', results: {}, used: [] };
const model = http.createServer((q, s) => {
  let raw = ''; q.on('data', (c) => { raw += c; }); q.on('end', () => {
    let b = {}; try { b = JSON.parse(raw); } catch {}
    if (!/\/messages$/.test(q.url.split('?')[0])) { s.setHeader('content-type', 'application/json'); return s.end('{"input_tokens":1}'); }
    const names = (b.tools || []).map((t) => t.name);
    let content = { type: 'text', text: 'ok' };
    if (names.includes('Write')) {
      names.forEach((n) => seen.tools.add(n));
      seen.text = JSON.stringify(b.messages) + JSON.stringify(b.system || '');
      for (const m of b.messages) for (const c of Array.isArray(m.content) ? m.content : []) if (c.type === 'tool_result') seen.results[c.tool_use_id] = typeof c.content === 'string' ? c.content : JSON.stringify(c.content);
      let i = seen.used.length;
      while (i < steps.length && !names.includes(steps[i][0])) { seen.used.push(null); i++; }
      if (i < steps.length) { seen.used.push(steps[i]); content = { type: 'tool_use', id: `toolu_${i}`, name: steps[i][0], input: steps[i][1] }; }
    }
    const stop = content.type === 'text' ? 'end_turn' : 'tool_use';
    const msg = { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    if (!b.stream) { s.setHeader('content-type', 'application/json'); return s.end(JSON.stringify({ ...msg, content: [content], stop_reason: stop })); }
    s.setHeader('content-type', 'text/event-stream');
    const ev = (type, d) => s.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    ev('message_start', { message: msg });
    ev('content_block_start', { index: 0, content_block: content.type === 'text' ? { type: 'text', text: '' } : { ...content, input: {} } });
    ev('content_block_delta', { index: 0, delta: content.type === 'text' ? { type: 'text_delta', text: content.text } : { type: 'input_json_delta', partial_json: JSON.stringify(content.input) } });
    ev('content_block_stop', { index: 0 });
    ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
    ev('message_stop', {});
    s.end();
  });
});
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
Object.assign(env, { CREW_GITHUB_API: await listen(hub), CREW_GITHUB_WEB: 'http://127.0.0.1:9', CREW_DASHBOARD_URL: 'http://127.0.0.1:9', CREW_GH: 'api', GH_TOKEN: 'test' });
/** Async, so the servers above can answer while it runs. */
const go = (cmd, args, { input, ...o } = {}) => new Promise((r) => {
  const t = Date.now(), c = spawn(cmd, args, { cwd: dir, env, ...o });
  let out = '', err = '';
  c.stdout.on('data', (x) => { out += x; }); c.stderr.on('data', (x) => { err += x; });
  c.on('error', (e) => r({ code: -1, out, err: String(e), ms: 0 })); c.on('close', (code) => r({ code, out, err, ms: Date.now() - t }));
  c.stdin.end(input || '');
  setTimeout(() => c.kill(), 170000).unref();
});

// ---- one real chat. The browser must not open: the hello is marked as done.
fs.mkdirSync(path.join(dir, '.git', 'crew'), { recursive: true });
fs.writeFileSync(path.join(dir, '.git', 'crew', 'firsts.json'), '{"hello":1,"dashboard":1,"offer":1}');
const chat = await go(claude, ['-p', 'hello', '--dangerously-skip-permissions'], { env: { ...env, ANTHROPIC_BASE_URL: await listen(model), ANTHROPIC_API_KEY: 'sk-ant-test', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } });
console.log(`     tools Claude has here: ${[...seen.tools].join(', ')}`);
check('the chat ran to the end', chat.code === 0 && seen.used.length === steps.length, chat.out + chat.err);
check('session start: Claude got crew\'s rules', /crew rules: never edit or commit on main/.test(seen.text), seen.text.slice(0, 1500));
check('session start: no error line', !/could not load team status|crew needs Node/.test(seen.text), seen.text.match(/.{200}could not load team status.{300}/)?.[0]);
steps.forEach(([tool, input], i) => {
  if (!seen.used[i]) return console.log(`     (no ${tool} tool here: ${input.command})`);
  const res = seen.results[`toolu_${i}`] || '(no result)';
  if (i === 0) check('a harmless command is left alone', /hello/.test(res), res);
  else check(`guard stops on main: ${tool} ${input.command || path.basename(input.file_path)}`, /You are on main|force-push|force push|main/i.test(res) && /crew|task|branch/i.test(res), res);
});
check('nothing was committed or written on main', git('rev-list', '--count', 'HEAD') === '1' && git('status', '--porcelain') === '', git('log', '--oneline') + git('status', '--porcelain'));

// ---- the commands, and each hook's time
const crew = (...a) => go(process.execPath, [script('crew.mjs'), ...a]);
for (const c of ['doctor', 'status', 'help']) { const r = await crew(c); check(`crew ${c}`, r.code === 0 || c === 'doctor', r.out + r.err); if (c !== 'help') console.log(r.out.replace(/^/gm, '     | ')); }
const api = await go(process.execPath, [script('ghapi.mjs'), 'api', 'big']);
check('a 1.5 MB answer comes through whole', api.out.length > big.length, `${api.out.length} characters`);
const bash = win ? [process.env.CREW_BASH || 'C:\\Program Files\\Git\\bin\\bash.exe'] : ['bash'];
const plain = path.join(home, 'no repo here'); fs.mkdirSync(plain);
for (const where of [dir, plain]) for (const [n, more] of [['session-start', { source: 'startup' }], ['guard', { tool_name: 'Edit', tool_input: { file_path: path.join(where, 'a.txt') } }], ['nudge', { prompt: 'hi' }], ['statusline', {}], ['handoff', { reason: 'exit' }]]) {
  const r = await go(bash[0], [script('run.sh'), script(`${n}.mjs`)], { cwd: where, input: JSON.stringify({ session_id: 's1', cwd: where, ...more }) });
  check(`${n} in ${where === dir ? 'the repo' : 'a plain folder'}: ${r.ms} ms, ${r.out.length} characters`, r.code === 0 && !r.err && (where === dir || !r.out), r.out + r.err);
}
hub.close(); model.close(); model.closeAllConnections(); hub.closeAllConnections();
await new Promise((r) => setTimeout(r, 1500)); // background refreshes
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch {}
console.log(bad ? `${bad} failed` : 'all ok');
process.exit(bad ? 1 : 0);
