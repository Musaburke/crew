#!/usr/bin/env node
// crew's own GitHub sign-in: the crew GitHub App's device flow. The person pastes one code on github.com and
// clicks Authorize; nothing else to install. The token is saved on this computer only (~/.config/crew/auth.json,
// readable by this user alone) and refreshed on its own: access tokens last 8 hours, the refresh token 6 months.
// Device-flow tokens refresh with the public client id alone, so no secret ships with crew.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CLIENT_ID = 'Iv23liqVt2826zkl30Wf';
const GITHUB = process.env.CREW_GITHUB_WEB || 'https://github.com';

export function authFile() {
  const base = process.env.CREW_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'crew');
  return path.join(base, 'auth.json');
}

export function readAuth() {
  try { const a = JSON.parse(fs.readFileSync(authFile(), 'utf8')); return a && a.token ? a : null; } catch { return null; }
}

export function saveAuth(a) {
  const f = authFile();
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(a), { mode: 0o600 });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, 0o600); } catch {}
}

export function forgetAuth() { fs.rmSync(authFile(), { force: true }); }

/** GitHub's answer to a token request, turned into what crew saves. */
export function fromGrant(g, now = Date.now()) {
  return {
    token: g.access_token,
    refresh: g.refresh_token || null,
    expires: g.expires_in ? now + g.expires_in * 1000 : null,
    refreshExpires: g.refresh_token_expires_in ? now + g.refresh_token_expires_in * 1000 : null,
  };
}

async function post(url, params, f) {
  const res = await f(`${url}?${new URLSearchParams(params)}`, { method: 'POST', headers: { accept: 'application/json', 'user-agent': 'crew' } });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { error: `http_${res.status}` }; }
}

/** Step 1: ask GitHub for a code. { device_code, user_code, verification_uri, expires_in, interval } */
export async function startDevice(f = fetch) {
  const r = await post(`${GITHUB}/login/device/code`, { client_id: CLIENT_ID }, f);
  if (!r.device_code) throw new Error(r.error === 'device_flow_disabled' ? 'Device sign-in is turned off for the crew App.' : `GitHub did not give a code (${r.error || 'no answer'}).`);
  return r;
}

/** Step 2: wait until the person clicks Authorize. Resolves to the saved auth, or throws with a plain reason. */
export async function pollDevice(dev, { f = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  let wait = (dev.interval || 5) * 1000;
  const until = now() + (dev.expires_in || 900) * 1000;
  while (now() < until) {
    await sleep(wait);
    const r = await post(`${GITHUB}/login/oauth/access_token`, { client_id: CLIENT_ID, device_code: dev.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }, f);
    if (r.access_token) { const a = fromGrant(r, now()); saveAuth(a); return a; }
    if (r.error === 'authorization_pending') continue;
    if (r.error === 'slow_down') { wait = ((r.interval || dev.interval || 5) + 5) * 1000; continue; }
    if (r.error === 'access_denied') throw new Error('Sign-in was cancelled on GitHub.');
    if (r.error === 'expired_token' || r.error === 'token_expired') break;
    throw new Error(`GitHub sign-in failed (${r.error || 'no answer'}).`);
  }
  throw new Error('The code expired before it was used. Sign in again for a new one.');
}

/** A working token from crew's own sign-in, refreshed when under 10 minutes are left; null when there is none. */
export async function crewToken({ f = fetch, now = Date.now } = {}) {
  const a = readAuth();
  if (!a) return null;
  if (!a.expires || a.expires - now() > 600000) return a.token;
  if (!a.refresh || (a.refreshExpires && a.refreshExpires < now())) return null;
  const r = await post(`${GITHUB}/login/oauth/access_token`, { client_id: CLIENT_ID, grant_type: 'refresh_token', refresh_token: a.refresh }, f).catch(() => ({}));
  if (!r.access_token) return a.expires > now() ? a.token : null; // offline: use what is left
  const next = fromGrant(r, now());
  saveAuth(next);
  return next.token;
}

// `node auth.mjs poll <device_code> <interval> <expires_in>`: crew login starts this in the background.
if (process.argv[1]?.endsWith('auth.mjs') && process.argv[2] === 'poll') {
  const [, , , device_code, interval, expires_in] = process.argv;
  pollDevice({ device_code, interval: Number(interval), expires_in: Number(expires_in) }).then(() => process.exit(0), () => process.exit(1));
}
