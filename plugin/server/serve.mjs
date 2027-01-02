#!/usr/bin/env node
// crew's dashboard on this computer. Serves the built dashboard and two API routes, signed in as whoever the
// GitHub CLI is signed in as. Safe by design:
// - listens on 127.0.0.1 only, never the network
// - every API call must carry this run's secret key, from a page on this exact address (no other site or
//   DNS-rebinding page can use it)
// - the GitHub token stays in this process and is never sent to the page
// - stops by itself 30 minutes after the last request (an open tab asks every 15 seconds)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { github, readSnapshot, perform, parseAction, GitHubError, planHistory, planAt, cleanTag } from './core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const IDLE_MS = Number(process.env.CREW_DASHBOARD_IDLE_MS) || 30 * 60 * 1000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
const CSP = "default-src 'self'; img-src 'self' data: https://avatars.githubusercontent.com; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Start the server. Resolves with { port, key, close } once it listens. */
/** A fresh token from crew's own sign-in (refreshed when old) or gh: GitHub sign-ins can expire while a tab stays open. */
function renewToken() {
  const r = spawnSync(process.execPath, [path.join(HERE, '..', 'scripts', 'crew.mjs'), 'gh', 'auth', 'token'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : null;
}

export function start({ repo, token, port = 0, key = crypto.randomBytes(24).toString('hex'), onIdle = () => process.exit(0), renew = renewToken }) {
  // On a 401, get a fresh token once and try again, so a dashboard left open past the sign-in's 8 hours keeps working.
  let inner = github(token, repo);
  const retry = (pick) => async (...a) => {
    try { return await pick(inner)(...a); } catch (e) {
      if (!(e instanceof GitHubError) || e.status !== 401) throw e;
      const t = renew();
      if (!t || t === token) throw e;
      token = t; inner = github(t, repo);
      return pick(inner)(...a);
    }
  };
  const gh = { graphql: retry((g) => g.graphql), rest: retry((g) => g.rest), changed: retry((g) => g.changed) };
  let last = Date.now();
  let cache = null; // { at, promise }: several tabs asking at once share one GitHub call
  const read = (fresh = false) => {
    if (!fresh && cache && Date.now() - cache.at < 10000) return cache.promise;
    const at = Date.now();
    const promise = readSnapshot(gh, repo).then((r) => ({ ...r, at }));
    cache = { at, promise };
    promise.catch(() => { cache = null; });
    return promise;
  };
  const snapshot = (fresh = false) => read(fresh).then((r) => ({ ...r.snap, crewVersion: VERSION }));

  // Anything that goes wrong in a request ends that request, never the whole dashboard: any page in the browser can
  // send one here (an address like "//" can't even be read as a URL).
  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      process.stderr.write(`crew dashboard: ${e?.stack || e}\n`);
      if (!res.headersSent) res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('Bad request.');
    });
  });
  const handle = async (req, res) => {
    last = Date.now();
    const addr = `127.0.0.1:${server.address().port}`;
    const head = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' };
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { ...head, 'content-type': type }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    // DNS rebinding: a page on some other name that resolves here is refused outright.
    if (req.headers.host !== addr && req.headers.host !== `localhost:${addr.split(':')[1]}`) return send(421, { error: 'Wrong address.' });
    const url = new URL(req.url, `http://${addr}`);

    if (url.pathname.startsWith('/api/')) {
      const origin = req.headers.origin;
      if (origin && origin !== `http://${addr}` && origin !== `http://localhost:${addr.split(':')[1]}`) return send(403, { error: 'Not from the dashboard.' });
      const given = String(req.headers['x-crew-key'] || '');
      if (given.length !== key.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key))) return send(401, { error: 'This dashboard link has expired. Ask Claude to open the dashboard again.' });
      try {
        // "Anything changed?": free from GitHub when nothing has. The page reads the whole board only on a yes.
        if (req.method === 'GET' && url.pathname === '/api/changed') return send(200, await gh.changed(cleanTag(url.searchParams.get('etag'))));
        if (req.method === 'GET' && url.pathname === '/api/snapshot') return send(200, await snapshot(url.searchParams.has('fresh')));
        if (req.method === 'GET' && url.pathname === '/api/plan/history') return send(200, { versions: await planHistory(gh) });
        if (req.method === 'GET' && url.pathname === '/api/plan/version') return send(200, { text: await planAt(gh, url.searchParams.get('sha') || '') });
        if (req.method === 'POST' && url.pathname === '/api/action') {
          const body = await readBody(req);
          const action = parseAction(body?.action);
          if (!action) return send(400, { ok: false, error: 'That change wasn’t understood.' });
          // A snapshot read in the last 10 s does for the rule check; perform still reads the task's own version.
          const cached = cache && Date.now() - cache.at < 10000 ? await cache.promise.catch(() => null) : null;
          const out = await perform(gh, repo, action, { base: typeof body.base === 'string' ? body.base : undefined, confirmed: body.confirmed === true, cached });
          cache = null;
          // Read GitHub again straight away, in the background: the page asks for it next, and a quick second
          // change (an undo) then finds a recent snapshot instead of waiting on a full read.
          if (out.ok) read(true).catch(() => {});
          // Saved: answer at once (the page already shows the change, and fetches GitHub's copy next).
          // Refused: send GitHub's current copy, so the page puts back what is really there.
          return send(200, out.ok ? out : { ...out, snapshot: await snapshot(true) });
        }
        return send(404, { error: 'No such route.' });
      } catch (e) {
        const message = e instanceof GitHubError ? e.message : 'Something went wrong reading GitHub. Try again in a moment.';
        if (!(e instanceof GitHubError)) process.stderr.write(`crew dashboard: ${e?.stack || e}\n`);
        return send(e instanceof GitHubError && e.status === 401 ? 401 : 502, { ok: false, error: message });
      }
    }

    if (req.method !== 'GET') return send(405, { error: 'Read only.' });
    // Static files: the built dashboard. Every other path is the app page.
    let rel = '';
    try { rel = decodeURIComponent(url.pathname); } catch { return send(400, 'Bad address.', 'text/plain'); }
    const file = path.normalize(path.join(PUBLIC, rel));
    const inside = file.startsWith(PUBLIC + path.sep);
    if (inside && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { ...head, 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store' });
      return fs.createReadStream(file).pipe(res);
    }
    res.writeHead(200, { ...head, 'content-type': TYPES['.html'], 'content-security-policy': CSP, 'x-frame-options': 'DENY' });
    res.end(fs.readFileSync(path.join(PUBLIC, 'index.html')));
  };

  const timer = setInterval(() => { if (Date.now() - last > IDLE_MS) { clearInterval(timer); server.close(); onIdle(); } }, Math.min(60000, IDLE_MS));
  timer.unref?.();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ port: server.address().port, key, close: () => { clearInterval(timer); server.close(); } }));
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 512 * 1024) { req.destroy(); resolve(null); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

// Run directly: node serve.mjs <owner/name> <state-file>. The token comes on stdin, never in the arguments
// (other users on the machine can read process arguments). A second stdin line "<port> <key>" starts it on the
// address an open tab already has: after a plugin update the new server takes over and the tab keeps working.
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version || ''; } catch { return ''; } })();
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [full, stateFile] = process.argv.slice(2);
  const [owner, name] = String(full || '').split('/');
  let token = '';
  process.stdin.on('data', (c) => { token += c; });
  process.stdin.on('end', async () => {
    const [first = '', second = ''] = token.split('\n');
    token = first.trim();
    const m = /^(\d{2,5}) ([a-f0-9]{48})$/.exec(second.trim());
    if (!owner || !name || !token) { process.stderr.write('crew dashboard: missing repo or token\n'); process.exit(2); }
    const s = await start({ repo: { owner, name }, token, ...(m ? { port: Number(m[1]), key: m[2] } : {}), onIdle: () => { try { fs.rmSync(stateFile, { force: true }); } catch {} process.exit(0); } });
    if (stateFile) fs.writeFileSync(stateFile, JSON.stringify({ port: s.port, key: s.key, pid: process.pid, repo: full, version: VERSION, at: Date.now() }), { mode: 0o600 });
    process.stdout.write(JSON.stringify({ port: s.port }) + '\n');
  });
}
