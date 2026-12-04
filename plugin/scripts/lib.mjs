// Shared helpers for crew's scripts. Node 18+, no packages, works on macOS, Linux and Windows.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' };

/** Run a command and return trimmed stdout, or null on any failure (missing binary, non-zero exit, timeout). */
export function run(cmd, args, { cwd, timeout = 8000, trim = true } = {}) {
  try {
    const out = execFileSync(cmd, args, { cwd, timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: ENV, windowsHide: true });
    return trim ? out.trim() : out;
  } catch {
    return null;
  }
}

/** Same as run, but async, so several gh calls can go at once. */
export function runAsync(cmd, args, { cwd, timeout = 10000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, encoding: 'utf8', env: ENV, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) =>
      resolve(err ? null : stdout.trim()),
    );
  });
}

export const git = (args, o) => run('git', args, o);

export function parseJson(text) {
  if (text == null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

/** The repo root for a starting folder, or null when not in a git repo. */
export function repoRoot(start = process.cwd()) {
  return git(['rev-parse', '--show-toplevel'], { cwd: start });
}

/** Folder inside .git where crew keeps its cache (never committed). */
export function cacheDir(root) {
  const gd = git(['rev-parse', '--absolute-git-dir'], { cwd: root });
  if (!gd) return null;
  const dir = path.join(gd, 'crew');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function readCache(root, name) {
  const dir = cacheDir(root);
  if (!dir) return null;
  return parseJson(fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8') : null);
}

export function writeCache(root, name, data) {
  const dir = cacheDir(root);
  if (!dir) return;
  const file = path.join(dir, name);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file); // atomic, so the status line never reads half a file
}

/** crew.json at the repo root, filled with defaults. null when the repo does not use crew. */
export function loadConfig(root) {
  const file = path.join(root, 'crew.json');
  if (!fs.existsSync(file)) return null;
  const cfg = parseJson(fs.readFileSync(file, 'utf8'));
  if (!cfg || typeof cfg !== 'object') return { error: 'crew.json is not valid JSON. Run /crew:doctor.' };
  cfg.mainBranch ||= 'main';
  cfg.people = Array.isArray(cfg.people) ? cfg.people : [];
  cfg.areas = cfg.areas && typeof cfg.areas === 'object' ? cfg.areas : {};
  cfg.shared = Array.isArray(cfg.shared) ? cfg.shared : [];
  cfg.commands = cfg.commands && typeof cfg.commands === 'object' ? cfg.commands : {};
  cfg.staleDays = Number.isFinite(cfg.staleDays) ? cfg.staleDays : 2;
  return cfg;
}

export function personByLogin(cfg, login) {
  if (!login) return null;
  return cfg.people.find((p) => String(p.github || '').toLowerCase() === login.toLowerCase()) || null;
}

/** Display name for a GitHub login: the name in crew.json, else the login. */
export function nameOf(cfg, login) {
  return personByLogin(cfg, login)?.name || login;
}

/** The signed-in GitHub login, cached for a day so hooks stay fast. */
export function myLogin(root, { cachedOnly = false } = {}) {
  if (process.env.CREW_AS) return process.env.CREW_AS; // tests: act as another teammate from one account
  const cached = readCache(root, 'me.json');
  if (cached?.login && (cachedOnly || Date.now() - cached.at < 86400000)) return cached.login;
  if (cachedOnly) return null;
  const login = run('gh', ['api', 'user', '-q', '.login'], { timeout: 5000 });
  if (login) writeCache(root, 'me.json', { login, at: Date.now() });
  return login;
}

/** Glob to RegExp: ** crosses folders, * stays inside one, ? is one character. Paths use forward slashes. */
export function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
        i += glob[i + 2] === '/' ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // A bare folder ("src/server" or "src/server/") covers everything inside it.
  if (!/[*?]/.test(glob)) re = re.replace(/\/$/, '') + '(?:/.*)?';
  return new RegExp(`^${re}$`);
}

export function matchesAny(file, globs) {
  const f = toPosix(file);
  return globs.some((g) => globToRegex(toPosix(g)).test(f));
}

export function toPosix(p) {
  return String(p).replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Which area a repo-relative file belongs to: 'shared', an area name, or null. Shared wins. */
export function areaOf(cfg, file) {
  if (matchesAny(file, cfg.shared)) return 'shared';
  for (const [name, area] of Object.entries(cfg.areas)) {
    if (matchesAny(file, area.paths || [])) return name;
  }
  return null;
}

/** The issue number in a crew branch name: "musa/12-flight-api" or "12-flight-api". */
export function issueFromBranch(branch) {
  const m = /(?:^|\/)(\d+)-/.exec(branch || '');
  return m ? Number(m[1]) : null;
}

export function relativeTime(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

/** This person's crew.json entry (name, github, area), or null. */
export function myPerson(root, cfg, opts) {
  return personByLogin(cfg, myLogin(root, opts));
}

/** Guard mode for cross-area and shared-file edits, kept per person per clone: ask (default), warn or off. */
export const GUARD_MODES = ['ask', 'warn', 'off'];
export function guardMode(root) {
  const m = readCache(root, 'guard.json')?.mode;
  return GUARD_MODES.includes(m) ? m : 'ask';
}
export function setGuardMode(root, mode) {
  if (!GUARD_MODES.includes(mode)) throw new Error(`Guard mode must be one of: ${GUARD_MODES.join(', ')}`);
  writeCache(root, 'guard.json', { mode, at: Date.now() });
}

/** Branch name for an issue: "<login>/<n>-<slug>". */
export function branchFor(login, number, title) {
  const slug = String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 5).join('-');
  return `${login}/${number}-${slug || 'work'}`;
}
