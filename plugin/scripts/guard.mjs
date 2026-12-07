#!/usr/bin/env node
// PreToolUse hook. Keeps every Claude off main, stops force-pushes, and asks before an edit
// lands in someone else's area or a shared file. No network calls: it must answer in milliseconds.
// Repos without crew.json are left alone, so the plugin can be installed everywhere.
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { git, repoRoot, loadConfig, areaOf, toPosix, guardMode, myPerson, readCache, writeCache } from './lib.mjs';

export function decide(input, ctx) {
  const { branch, cfg, rel, mode, mine } = ctx;
  const main = cfg.mainBranch;
  const onMain = branch === main;
  const tool = input.tool_name;

  if (tool === 'Bash') {
    const cmd = String(input.tool_input?.command || '');
    if (onMain && ctx.root) {
      const hit = shellWrite(cmd, ctx.root, input.cwd || ctx.root);
      if (hit) return deny(`You are on ${main}, and this command changes ${hit}. Set the work up as a task yourself, without asking: crew start <n> for the matching open issue (write one first with crew gh issue create if none fits), tell the user in one line, then carry on on that branch. Ask only if start reports a clash.`);
    }
    // Look at each simple command on its own, so "git status && echo -f" never trips the force check.
    for (const part of cmd.split(/&&|\|\||;|\||\n/)) {
      // Quotes off, so sh -c 'git push origin main' reads as the push it is.
      const c = part.replace(/['"]/g, ' ').trim();
      if (!/\bgit\b/.test(c)) continue;
      const sub = gitSub(part.trim());
      if (sub === 'push') {
        if (/--force(?!-with-lease|-if-includes)\b|--force$|\s-[a-zA-Z]*f[a-zA-Z]*(\s|$)|\s\+\S/.test(c))
          return deny('No force-push. To rewrite your own branch use --force-with-lease, and never on a branch someone else uses.');
        const words = c.split(/\s+/);
        if (words.some((w) => w === '--all' || w === '--mirror'))
          return deny(`No --all or --mirror pushes: they can update ${main}. Push your own branch.`);
        // Every refspec, normalised: drop a leading +, take the destination after ":", strip refs/heads/.
        const dest = (w) => w.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '');
        const targets = words.slice(words.indexOf('push') + 1).filter((w) => w && !w.startsWith('-'));
        if (targets.some((w) => dest(w) === main))
          return deny(`Never push to ${main}. Open a pull request instead (the crew finish skill does it).`);
        // No refspec given: git pushes to @{push}, which can be main (push.default=upstream with main as upstream).
        if (targets.length <= 1 && ctx.pushDest && ctx.pushDest.replace(/^[^/]+\//, '') === main)
          return deny(`This branch pushes to ${main} by default. Push to your own branch: git push -u origin HEAD:<your-branch>.`);
        if (onMain) return deny(`You are on ${main}. Set the work up as a task yourself, without asking: crew start <n> for the matching open issue (write one first with crew gh issue create if none fits), tell the user in one line, then carry on on that branch. Ask only if start reports a clash.`);
      }
      if (onMain && ['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'am'].includes(sub) && !/--ff-only/.test(c))
        return deny(`You are on ${main}. Set the work up as a task yourself, without asking: crew start <n> for the matching open issue (write one first with crew gh issue create if none fits), tell the user in one line, then carry on on that branch. Ask only if start reports a clash.`);
    }
    return null;
  }

  // File edits.
  if (rel == null) return null; // outside this repo
  if (onMain) return deny(`You are on ${main}. Set the work up as a task yourself, without asking: crew start <n> for the matching open issue (write one first with crew gh issue create if none fits), tell the user in one line, then carry on on that branch. Ask only if start reports a clash.`);
  if (mode === 'off') return null;
  // A teammate's open PR changes this file too: ask once per file on this branch, before the clash grows.
  const other = ctx.others?.get(rel);
  if (other && !ctx.asked?.has(`${branch}:${rel}`)) {
    const why = `${other.name} is also changing ${rel} in their open PR #${other.pr}. Editing it too means a merge conflict later; it may be worth a quick word with them first.`;
    if (mode === 'warn') return { warn: why, overlap: rel };
    return { overlap: rel, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `crew: ${why} Edit anyway? (crew asks once per file.)` } };
  }
  const area = areaOf(cfg, rel);
  if (!area) return null;
  let why = null;
  if (area === 'shared') why = `${rel} is a shared file (crew.json "shared"). Changing it affects everyone.`;
  else if (mine.length && !mine.includes(area)) {
    const owner = cfg.people.find((p) => [].concat(p.area || []).includes(area));
    why = `${rel} is in the ${area} area${owner ? `, which is ${owner.name}'s` : ''}.`;
  }
  if (!why) return null;
  const tip = 'To stop these questions, tell Claude "just warn me about other areas" or "turn the area check off".';
  if (mode === 'warn') return { warn: `${why} (guard: warn)` };
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `crew: ${why} Allow this edit? ${tip}` } };
}

/** The git subcommand in a simple command ("git -C x log --grep commit" gives "log"), or null. */
/** The folder a shell command's git work really runs in: after any leading `cd X`, and `git -C X`. Claude often runs
 * `cd /other/repo && git commit` from a session opened in another repo, so the session's folder is the wrong one to
 * judge. A folder it can't work out ($VAR, cd -, ~user) falls back to the session's folder. */
/** Words of one simple command, with quotes honoured: cd "/a b" is two words. */
function shellWords(s) {
  const out = [];
  for (const m of s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

export function commandDir(cmd, cwd) {
  let dir = cwd;
  const known = (t) => t && !/[$`*?(){}]/.test(t) && !/^~[^/\\]/.test(t);
  const at = (t) => path.resolve(dir, t.replace(/^~(?=[\\/]|$)/, os.homedir()));
  for (const part of String(cmd).split(/&&|\|\||;|\n/)) {
    const words = shellWords(part);
    if ((words[0] === 'cd' || words[0] === 'pushd') && words.length <= 2) {
      // A cd it can't follow (cd -, $VAR) goes back to the session's folder: the old, stricter answer.
      dir = words.length === 1 ? os.homedir() : known(words[1]) && words[1] !== '-' ? at(words[1]) : cwd;
      continue;
    }
    const g = words.findIndex((w) => w === 'git' || /[\\/]git(\.exe)?$/.test(w));
    if (g < 0) continue;
    for (let i = g + 1; i < words.length; i++) {
      if (words[i] === '-C' && known(words[i + 1])) return at(words[i + 1]);
      if (['-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'].includes(words[i])) { i++; continue; }
      if (!words[i].startsWith('-')) break;
    }
    return dir;
  }
  return dir;
}

export function gitSub(c) {
  // Quotes honoured first (git -C "a b" commit), then the quote-stripped words (sh -c 'git push ...').
  return subOf(shellWords(c)) || subOf(c.replace(/['"]/g, ' ').trim().split(/\s+/));
}
function subOf(words) {
  let i = words.findIndex((w) => w === 'git' || /[\\/]git(\.exe)?$/.test(w));
  if (i < 0) return null;
  for (i++; i < words.length; i++) {
    const w = words[i];
    if (['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'].includes(w)) { i++; continue; }
    if (w.startsWith('-')) continue;
    return w;
  }
  return null;
}

const WRITERS = /^(?:sudo\s+)?(rm|mv|cp|touch|truncate|tee|mkdir|rmdir|ln|install|patch)\b/;
/** The first repo file a shell command would write, or null. Looks at redirections, in-place edits and file
 * commands. Quoted text is skipped, so echo "a > b" is not a write. Paths outside the repo (and /dev/*) are fine. */
export function shellWrite(cmd, root, cwd) {
  const inRepo = (t) => {
    if (!t || t.startsWith('/dev/') || t.startsWith('&') || t === '-') return false;
    const abs = realish(path.resolve(cwd, t.replace(/^~(?=[\\/])/, os.homedir())));
    const rel = path.relative(root, abs);
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  // Heredoc bodies first (keep the rest of the marker line: `cat <<EOF > file` still writes), then quoted text.
  const bare = cmd
    .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)(?:\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)|[\s\S]*$)/g, ' $3')
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '""');
  for (const m of bare.matchAll(/(?:^|[^0-9&>=<-])\d?>>?\|?\s*([^\s;&|<>()]+)/g)) if (inRepo(m[1])) return m[1];
  for (const part of bare.split(/&&|\|\||;|\||\n/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const c = words.join(' ');
    const args = words.slice(1).filter((w) => !w.startsWith('-') && w !== '""');
    if (/^(?:sed|perl)\b.*\s-[a-z]*i/.test(c) || WRITERS.test(c) || /^git\s+(apply|am)\b/.test(c)) {
      const target = args.find((a) => !/^s[/|#]/.test(a) && inRepo(a));
      if (target) return target;
    }
  }
  return null;
}

/** realpath for a path that may not exist yet: resolve the nearest existing folder, keep the rest. */
function realish(p) {
  let head = p;
  const tail = [];
  while (!fs.existsSync(head)) {
    const up = path.dirname(head);
    if (up === head) return p;
    tail.unshift(path.basename(head));
    head = up;
  }
  return path.join(fs.realpathSync.native(head), ...tail);
}

function deny(reason) {
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `crew: ${reason}` } };
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  const start = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  // A shell command is judged in the repo it runs in (after cd / git -C), not the one the session was opened in.
  if (input.tool_name === 'Bash') {
    // A folder that isn't there (yet) is judged by the nearest one that is, so it never slips past as "no repo".
    let dir = commandDir(input.tool_input?.command || '', start);
    while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    input = { ...input, cwd: dir };
  }
  const root = repoRoot(input.cwd || start);
  if (!root) return;
  const cfg = loadConfig(root);
  if (!cfg || cfg.error) return;
  let branch = git(['branch', '--show-current'], { cwd: root }) || '';
  // A detached HEAD sitting on main's commit is main, as far as editing goes.
  const gitDir = git(['rev-parse', '--absolute-git-dir'], { cwd: root }) || '';
  const rebasing = ['rebase-merge', 'rebase-apply'].some((d) => fs.existsSync(path.join(gitDir, d)));
  if (!branch && !rebasing) {
    const head = git(['rev-parse', 'HEAD'], { cwd: root });
    if (head && head === git(['rev-parse', `refs/remotes/origin/${cfg.mainBranch}`], { cwd: root })) branch = cfg.mainBranch;
  }
  const isPush = input.tool_name === 'Bash' && /\bpush\b/.test(String(input.tool_input?.command || ''));
  const pushDest = isPush ? git(['rev-parse', '--abbrev-ref', '@{push}'], { cwd: root }) : null;
  const file = input.tool_input?.file_path || input.tool_input?.notebook_path;
  let rel = null;
  if (file) {
    const abs = path.resolve(input.cwd || root, file);
    const real = realish(abs);
    const r = path.relative(fs.realpathSync.native(root), real);
    rel = r && !r.startsWith('..') && !path.isAbsolute(r) ? toPosix(r) : null;
  }
  const me = myPerson(root, cfg, { cachedOnly: true });
  // Files in teammates' open PRs, from the status cache (no network here).
  const cache = rel ? readCache(root, 'status.json') : null;
  const others = new Map();
  // The branch you're on is shared work (a helper on the owner's branch), never a clash with yourself.
  for (const p of cache?.people || []) if (p.login !== cache.me && p.state !== 'paused' && p.pr && p.branch !== branch) for (const f of p.files || []) others.set(f, { name: p.name, pr: p.pr.number });
  const asked = new Set(readCache(root, 'overlap-asked.json')?.keys || []);
  const out = decide(input, { branch, cfg, rel, root: fs.realpathSync.native(root), mode: guardMode(root), mine: [].concat(me?.area || []), others, asked, pushDest });
  if (!out) return;
  if (out.overlap) writeCache(root, 'overlap-asked.json', { keys: [...asked, `${branch}:${out.overlap}`].slice(-200) });
  if (out.warn) {
    process.stdout.write(JSON.stringify({ systemMessage: `crew: ${out.warn}`, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: `crew: ${out.warn} Tell the user in one line.` } }));
    return;
  }
  delete out.overlap;
  process.stdout.write(JSON.stringify(out));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('guard.mjs')) main();
