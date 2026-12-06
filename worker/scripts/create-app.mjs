#!/usr/bin/env node
// One-time: create the "crew dashboard" GitHub App from a manifest. Opens a local page with one button; GitHub shows
// its own "Create GitHub App" page; GitHub then sends a one-time code back here, which is swapped for the App's keys.
// Keys go to worker/.dev.vars (git-ignored, owner-only) and app.json (public ids only). Nothing is printed.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '..');
const HOST = process.env.CREW_HOST || 'https://crew-dashboard.muburke07.workers.dev';
const PORT = 4599;
const state = crypto.randomBytes(16).toString('hex');
const manifest = {
  name: process.env.CREW_APP_NAME || 'crew dashboard',
  url: 'https://github.com/Musaburke/crew',
  description: 'The crew team dashboard: who is working on what, tasks, phases and notes, live from GitHub. Signs you in as yourself; sees only repos it is installed on. Also signs the crew plugin in, so no GitHub CLI is needed.',
  hook_attributes: { url: `${HOST}/hooks`, active: false },
  redirect_url: `http://127.0.0.1:${PORT}/done`,
  callback_urls: [`${HOST}/auth/callback`, 'http://127.0.0.1:8787/auth/callback'],
  setup_url: `${HOST}/app`,
  setup_on_update: false,
  request_oauth_on_install: false,
  public: true,
  // Write on pull requests, contents and workflows: since 1.1.0 the crew plugin can do everything through the App,
  // with no GitHub CLI (open and merge PRs, push branches, commit the crew PR check at setup). The manifest cannot
  // turn on Device Flow: after creating the App, tick "Enable Device Flow" in its General settings.
  default_permissions: { issues: 'write', pull_requests: 'write', contents: 'write', workflows: 'write', metadata: 'read', checks: 'read', statuses: 'read' },
  default_events: [],
};
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const page = (body) => `<!doctype html><meta charset="utf-8"><title>crew: create the GitHub App</title><style>body{font:17px/1.5 system-ui;background:#16181d;color:#eef0f4;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:30rem;padding:2rem}button{font:inherit;padding:.8rem 1.4rem;border-radius:999px;border:0;background:#8fb8e8;color:#10131a;font-weight:600;cursor:pointer}</style><main>${body}</main>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(page(`<h1>Create the crew dashboard App</h1><p>Next, GitHub shows its own page. Press <b>Create GitHub App</b> there. Nothing else to fill in.</p><form method="post" action="https://github.com/settings/apps/new?state=${state}"><input type="hidden" name="manifest" value="${esc(JSON.stringify(manifest))}"><button>Continue to GitHub</button></form>`));
  }
  if (url.pathname === '/done') {
    if (url.searchParams.get('state') !== state || !/^[\w-]{10,80}$/.test(url.searchParams.get('code') || '')) { res.writeHead(400); return res.end('Wrong state.'); }
    const r = await fetch(`https://api.github.com/app-manifests/${url.searchParams.get('code')}/conversions`, { method: 'POST', headers: { accept: 'application/vnd.github+json', 'user-agent': 'crew-setup' } });
    const app = await r.json();
    if (!r.ok) { res.writeHead(500); res.end('GitHub refused the code. Run the script again.'); process.exit(1); }
    const pkcs8 = crypto.createPrivateKey(app.pem).export({ type: 'pkcs8', format: 'pem' }).toString();
    const vars = {
      GITHUB_CLIENT_SECRET: app.client_secret,
      GITHUB_APP_KEY: pkcs8,
      SESSION_KEY: crypto.randomBytes(32).toString('base64'),
    };
    fs.writeFileSync(path.join(ROOT, '.secrets.json'), JSON.stringify(vars), { mode: 0o600 });
    fs.writeFileSync(path.join(ROOT, '.dev.vars'), Object.entries(vars).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join('\n') + '\n', { mode: 0o600 });
    fs.writeFileSync(path.join(ROOT, 'app.json'), JSON.stringify({ id: app.id, slug: app.slug, client_id: app.client_id, html_url: app.html_url, owner: app.owner?.login }, null, 2) + '\n');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(`<h1>Done</h1><p>The <b>${esc(app.name)}</b> App exists. You can close this tab and go back to Claude.</p>`));
    process.stdout.write(`created ${app.slug} (id ${app.id})\n`);
    setTimeout(() => process.exit(0), 300);
  } else { res.writeHead(404); res.end(); }
});
server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`open http://127.0.0.1:${PORT}/\n`);
  try { execFileSync('open', [`http://127.0.0.1:${PORT}/`]); } catch {}
});
