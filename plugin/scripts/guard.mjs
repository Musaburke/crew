#!/usr/bin/env node
// PreToolUse hook. Keeps every Claude off main, stops force-pushes, and asks before an edit
// lands in someone else's area or a shared file. No network calls: it must answer in milliseconds.
// Repos without crew.json are left alone, so the plugin can be installed everywhere.
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { git, repoRoot, loadConfig, areaOf, toPosix, guardMode, myPerson, readCache, writeCache, relativeTime, isSolo, issueFromBranch, clean } from './lib.mjs';
import { commonDir, liveChats, noteEdit, claimTask, touchClaims } from './chats.mjs';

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
    // A branch switch earlier in the same command: the branch read above is stale for everything after it, so
    // "git switch main && git commit" can't slip past. Later commits, pushes without an explicit branch, and file
    // writes wait for a command of their own, where the branch is read again.
    const moved = SWITCHED;
    let switched = false;
    const later = 'Switch branches in a command of its own first, then run the rest, so crew can check which branch it lands on.';
    if (ctx.root && switchesBranch(cmd) && shellWrite(cmd, ctx.root, input.cwd || ctx.root)) return deny(`This command switches branch and then changes files. ${later}`);
    // Look at each simple command on its own, so "git status && echo -f" never trips the force check.
    for (const [i, { part, env, piped }] of commandParts(cmd, '/').entries()) {
      if (ctx.skip?.has(i)) continue; // a git command that runs in another repo: judged there
      const words = gitWords(part, env, piped);
      if (!words) continue;
      const sub = subOf(words);
      // From a branch, making a new one (-b, -c) can't end on main, even when it fails: only a bare push still waits.
      if (moved.test(sub || '') && !words.includes('--')) { switched = switched === true || onMain || !makesBranch(words.slice(words.indexOf(sub, words.findIndex(isGit) + 1)), main) ? true : 'new'; continue; }
      if (switched && sub === 'branch' && words.some((w) => /^(-[a-zA-Z]*[mM]|--move)/.test(w))) switched = true; // the new branch can be renamed over main
      const at = words.indexOf(sub, words.findIndex(isGit) + 1);
      if (/^(--abort|--quit|--help)$/.test(words[at + 1] || '') && words.length === at + 2) continue; // backs out or explains: nothing lands
      // A plain "git pull" is fine on any branch, main included, so it is fine after a switch too.
      if (switched === true && (['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'am'].includes(sub) || (sub === 'pull' && pushArgs(words.slice(at + 1)).targets.length))) return deny(`This command switches branch and then runs git ${sub}. ${later}`);
      // Settings given on the command line can rename a push or choose what it sends: then the words below mean nothing.
      if (words.slice(0, Math.max(at, 0)).some((w) => /^(alias\.|push\.default=(matching|upstream|tracking)|remote\.[^=]*\.(push|mirror)=)/i.test(w)))
        return deny('Run git without alias, push.default or remote push settings on the command line, so crew can see what it does.');
      if (sub === 'push') {
        const { flags, targets } = pushArgs(words.slice(at + 1));
        if (flags.some((w) => w === '--force' || /^-[a-zA-Z]*f/.test(w)) || targets.some((w) => w.startsWith('+')))
          return deny('No force-push. To rewrite your own branch use --force-with-lease, and never on a branch someone else uses.');
        // git takes any clear start of a long option: --mirro is --mirror.
        if (flags.some((w) => w.length > 3 && ['--all', '--mirror', '--branches'].some((o) => o.startsWith(w))))
          return deny(`No --all, --branches or --mirror pushes: they can update ${main}. Push your own branch.`);
        if (targets.some((w) => landsOn(w, main)) || workedOut(targets, main))
          return deny(`Never push to ${main}. Open a pull request instead (the crew finish skill does it).`);
        if (/^(\S*\/)?xargs$/.test(words[0])) return deny('Name the branch in the push itself, not through xargs, so crew can check where it goes.');
        // Tags alone: git then pushes no branch at all.
        if (flags.includes('--tags') && targets.length <= 1) continue;
        // No refspec given: git pushes to @{push}, which can be main (push.default=upstream with main as upstream).
        if (targets.length <= 1 && ctx.pushDest && ctx.pushDest.replace(/^[^/]+\//, '') === main)
          return deny(`This branch pushes to ${main} by default. Push to your own branch: git push -u origin HEAD:<your-branch>.`);
        // No refspec, or a bare HEAD, pushes whatever branch the switch landed on: main, maybe.
        if (switched && (targets.length <= 1 || targets.slice(1).some((w) => /^(HEAD|@)$/.test(w)))) return deny(`This command switches branch and then pushes without naming the branch. ${later}`);
        // Every target named, and none of them main (checked above): a tag, another branch, an old branch to delete.
        const named = targets.length > 1 && targets.slice(1).every((w) => /^[\w./:-]+$/.test(w) && !/^(HEAD|@)$/.test(w));
        if (onMain && !named) return deny(`You are on ${main}. Set the work up as a task yourself, without asking: crew start <n> for the matching open issue (write one first with crew gh issue create if none fits), tell the user in one line, then carry on on that branch. Ask only if start reports a clash.`);
      }
      if (onMain && ['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'am'].includes(sub) && !(sub === 'merge' && words.includes('--ff-only')))
        return deny(`You are on ${main}. Set the work up as a task yourself, without asking: crew start <n> for the matching open issue (write one first with crew gh issue create if none fits), tell the user in one line, then carry on on that branch. Ask only if start reports a clash.`);
    }
    return null;
  }

  // File edits.
  if (rel == null || (onMain && ctx.root && neverCommitted(ctx.root, rel))) return null; // outside this repo, or git ignores it (.env)
  if (onMain) return deny(`You are on ${main}. Set the work up as a task yourself, without asking: crew start <n> for the matching open issue (write one first with crew gh issue create if none fits), tell the user in one line, then carry on on that branch. Ask only if start reports a clash.`);
  if (mode === 'off') return null;
  // Another chat of the same person changed this file a moment ago: ask once, before one undoes the other.
  const twin = ctx.chats?.find((c) => c.files[rel]);
  const twinKey = twin && `chat:${twin.id}:${rel}`;
  if (twin && !ctx.asked?.has(twinKey)) {
    const why = `another of your chats changed ${rel} ${relativeTime(twin.files[rel])}${twin.root === ctx.home ? ' in this same folder. Read the file again first, so neither chat undoes the other.' : ` on ${twin.branch || 'another branch'}, in ${twin.root}. Changing it here too can mean a merge conflict later.`}`;
    if (mode === 'warn') return { warn: why, asked: twinKey };
    return { asked: twinKey, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `crew: ${why} Edit anyway? (crew asks once per file.)` } };
  }
  // A teammate's open PR changes this file too: ask once per file on this branch, before the clash grows.
  const other = ctx.others?.get(rel);
  if (other && !ctx.asked?.has(`${branch}:${rel}`)) {
    const why = `${other.name} is also changing ${rel} in their open PR #${other.pr}${other.title ? ` ${other.title}` : ''}. Editing it too means a merge conflict later; it may be worth a quick word with them first.`;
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

/** Does this checkout or switch make a new branch with a plain name that is not main? `words` start at checkout or
 * switch: before that, -c is one of git's own settings. */
function makesBranch(words, main) {
  const i = words.findIndex((w) => /^-[bc]$/.test(w));
  return i > 0 && /^[\w./-]+$/.test(words[i + 1] || '') && words[i + 1] !== main;
}

/** A file that can't end up on main: git ignores it (.env, node_modules, dist), or it is a stale .git lock. git does not
 * call a folder ignored while a tracked file is in it. */
function neverCommitted(root, rel) {
  const p = toPosix(rel);
  if (/^\.git\/([\w.-]+\/)*[\w.-]+\.lock$/.test(p)) return true;
  if (!p) return false;
  // "dist/" in .gitignore only matches a folder, and one that is not there yet needs the slash to read as one.
  return git(['check-ignore', '--', p, ...(fs.existsSync(path.join(root, p)) ? [] : [`${p}/`])], { cwd: root }) !== null;
}

/** Commands whose arguments are only text or a search: a git command quoted inside them is not run. */
const TEXT_ONLY = /^(echo|printf|grep|egrep|fgrep|rg|gh|cat)$/;
/** The words of a simple command that runs git, or null. Read as a shell would first; failing that with the quotes off,
 * so eval 'git push origin main' reads as the push it is, unless the quotes are only text (gh pr create --body '...').
 * Text piped onward or saved to a file may reach a shell, so it still counts. */
function gitWords(part, env, piped) {
  const known = (w) => expandVars(w, env); // after the split: a value with a space in it is still one word
  const words = shellWords(part).map(known);
  if (subOf(words)) return words;
  if (!piped && !redirsIn(part).targets.some((t) => t !== null && !t.startsWith('/dev/')) && TEXT_ONLY.test(path.basename(unwrap(words)[0] || ''))) return null;
  const loose = part.replace(/['"]/g, ' ').trim().split(/\s+/).map(known);
  return subOf(loose) ? loose : null;
}

/** The arguments after "git push": options, and the remote and refspecs. Redirections (2>&1, > file) and the values of
 * options that take one are neither. */
function pushArgs(args) {
  const flags = [], targets = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (/^(\d*|&)[<>]/.test(w)) { if (/^(\d*|&)[<>]+\|?$/.test(w)) i++; continue; }
    if (['-o', '--push-option', '--receive-pack', '--exec', '--repo'].includes(w)) { i++; continue; }
    if (w.startsWith('#')) break;
    if (!w) continue;
    if (w.startsWith('-')) flags.push(w); else targets.push(...braces(w));
  }
  return { flags, targets };
}
/** a{b,c}d as the shell gives it: abd acd. */
function braces(w) {
  const m = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/.exec(w);
  return m ? m[2].split(',').flatMap((x) => braces(m[1] + x + m[3])) : [w];
}
/** Can this refspec update main? Its destination is what follows the last ":"; a lone ":" means every branch both sides
 * have, and a * can stand for main. */
function landsOn(spec, main) {
  const bare = spec.replace(/\\/g, '').replace(/^\+/, ''); // ma\in is main
  if (bare === ':') return true;
  const dest = bare.split(':').pop().replace(/^(refs\/)?heads\//, '');
  if (!dest.includes('*')) return dest === main;
  const [a, b] = dest.split('*');
  return ['', 'refs/', 'refs/heads/', 'heads/'].some((p) => (p + main).startsWith(a) && (p + main).endsWith(b));
}

/** Does a $( ), a backtick, ${X:-...} or $'...' in the branch name mention main? What it gives can't be known here, so
 * naming main is enough. $(git branch --show-current) and $BRANCH don't, and stay allowed. */
function workedOut(targets, main) {
  const s = targets.join(' '), at = s.search(/[$`]/);
  return at >= 0 && s.slice(at).split(/[^\w./-]+|:-?/).some((w) => w.replace(/^-|^(refs\/)?heads\//g, '') === main);
}

/** A part as text that reads the same on its own: variables set earlier in the command are filled in. */
function spelledOut({ part, env }) {
  return lexWords(part).map(({ v, raw }) => {
    const w = expandVars(v, env);
    return w === v ? raw : `'${w.replace(/'/g, `'"'"'`)}'`;
  }).join(' ');
}

/** The command itself, without what runs it: A=1, env, command, sudo -u me, then, do ... */
function unwrap(words) {
  let i = 0;
  for (; i < words.length; i++) {
    const w = words[i];
    if (/^[A-Za-z_]\w*=/.test(w) || /^(if|then|elif|else|while|until|do|!|\{|time|nohup|exec|builtin)$/.test(w)) continue;
    if (!/^(sudo|env|command)$/.test(path.basename(w))) break;
    while (words[i + 1]?.startsWith('-')) i += /^(-[ugCS]|--user|--group|--unset|--chdir)$/.test(words[i + 1]) ? 2 : 1;
  }
  return words.slice(i);
}

/** What a shell runs inside this text: the commands in $( ), backticks, <( ) and >( ), not those in single quotes. */
function substitutions(s) {
  const out = [];
  let dq = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '"') { dq = !dq; continue; }
    if (ch === "'" && !dq) { const e = s.indexOf("'", i + 1); if (e < 0) break; i = e; continue; }
    if (ch === '`') {
      let e = i + 1;
      while (e < s.length && s[e] !== '`') e += s[e] === '\\' ? 2 : 1;
      out.push(s.slice(i + 1, e)); i = e; continue;
    }
    if (s[i + 1] !== '(' || !(ch === '$' || (!dq && (ch === '<' || ch === '>')))) continue;
    if (ch === '$' && s[i + 2] === '(') { i += 2; continue; } // $(( sum ))
    let depth = 1, q = null, e = i + 2;
    for (; e < s.length && depth; e++) {
      const c = s[e];
      if (c === '\\') { e++; continue; }
      if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '(') depth++; else if (c === ')') depth--;
    }
    out.push(s.slice(i + 2, depth ? e : e - 1)); i = e - 1;
  }
  return out;
}

/** The command without its heredoc bodies, which are text (cat <<EOF > file still writes the file). Two bodies stay: one
 * fed to a shell or saved as a .sh script, and the $( ) parts of an unquoted one, which the shell runs. A heredoc that never ends stays too. */
function withoutDocs(cmd) {
  // It starts at a line's start, or at the ")" right after another one's end: trying every letter took 30 s on a long line.
  return String(cmd).replace(/(?:(?<![^\n])|(?=\))(?<=\n[ \t]*\w+[ \t]*))([^\n]*?)(?<!<)<<(?!<)-?[ \t]*(['"]?)([A-Za-z_]\w*)\2([^\n]*)\n(?:([\s\S]*?)\n)?[ \t]*\3[ \t]*(?=\n|\)|$)/g, (m, before, q, tag, rest, body = '') => {
    const shell = /(^|[\s;&|(/])(?:[bzdk]?a?sh|eval|source)\b[^|;&]*$/.test(before) || /\|\s*(?:sudo\s+)?(?:\S*\/)?[bzdk]?a?sh\b/.test(rest)
      || />\s*\S*\.(?:[bzdk]?a?sh|command)\b/.test(`${before} ${rest}`);
    const runs = shell ? body : q ? '' : substitutions(body.replace(/['"]/g, ' ')).join('\n');
    return `${before} ${rest}${runs ? `\n${runs}` : ''}`;
  });
}

/** Words of one simple command, split the way a shell does: quotes can sit inside a word (-c user.name="A B" is one
 * word, cd "/a b" is two), and an unclosed quote runs to the end of the text. */
export function shellWords(s) { return lexWords(s).map((x) => x.v); }

/** Like shellWords, but each word keeps its raw text too ({ v: value, raw: as typed, quotes included }). */
function lexWords(s) {
  const out = [];
  let w = null, q = null, from = 0;
  const end = (i) => { if (w !== null) { out.push({ v: w, raw: s.slice(from, i) }); w = null; } };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === q) q = null;
      else if (ch === '\\' && q === '"' && /["\\$`]/.test(s[i + 1] || '')) w += s[++i];
      else w += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { if (w === null) from = i; q = ch; w = w ?? ''; continue; }
    // A backslash escapes only a space, a quote or another backslash, so C:\Users\x stays a Windows path.
    if (ch === '\\' && /[\s"'\\]/.test(s[i + 1] || '')) { if (w === null) from = i; w = (w ?? '') + s[++i]; continue; }
    if (/\s/.test(ch)) { end(i); continue; }
    if (w === null) from = i;
    w = (w ?? '') + ch;
  }
  end(s.length);
  return out;
}

/** A command cut into simple commands and the operators between them: ; && || | & newline ( ). Quote-aware, so
 * sh -c 'a && b' stays whole, and $( ... ) stays inside its word. Operators: seq, and, or, pipe, bg, open, close. */
function splitTokens(s) {
  const out = [];
  let cur = '', q = null, sub = 0;
  const flush = () => { if (cur.trim()) out.push({ text: cur }); cur = ''; };
  const op = (o) => { flush(); out.push({ op: o }); };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i], nx = s[i + 1], pv = s[i - 1];
    if (q) {
      cur += ch;
      if (ch === '\\' && q === '"' && nx !== undefined) cur += s[++i];
      else if (ch === q) q = null;
      continue;
    }
    if (ch === '\\' && nx !== undefined) { cur += ch + s[++i]; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { q = ch; cur += ch; continue; }
    if (sub) { cur += ch; if (ch === '(') sub++; else if (ch === ')') sub--; continue; }
    if (ch === '(' && (pv === '$' || pv === '<' || pv === '>')) { sub = 1; cur += ch; continue; }
    if (ch === '\n' || ch === ';') { op('seq'); continue; }
    if (ch === '&') {
      if (nx === '&') { op('and'); i++; continue; }
      if (pv === '>' || pv === '<' || nx === '>') { cur += ch; continue; } // >&2, &>file
      op('bg'); continue;
    }
    if (ch === '|') {
      if (pv === '>') { cur += ch; continue; } // >| file
      if (nx === '|') { op('or'); i++; } else op('pipe');
      continue;
    }
    if (ch === '(') { op('open'); continue; }
    if (ch === ')') { op('close'); continue; }
    cur += ch;
  }
  flush();
  return out;
}

/** The simple commands of a shell command as text, subshells and sh -c scripts opened up. */
export function splitParts(cmd) { return commandParts(cmd, '/').map((p) => p.part); }

/** The script of bash -c "script" (also sh, zsh, dash, ksh, sudo in front, -lc and the like), or null. */
function shellScript(words) {
  let i = words[0] === 'sudo' ? 1 : 0;
  if (!/^(?:[bzdk]?a?sh)$/.test(path.basename(words[i] || ''))) return null;
  for (i++; i < words.length; i++) {
    if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(words[i])) return words[i + 1] ?? null;
    if (!words[i].startsWith('-')) return null;
  }
  return null;
}

const isGit = (w) => /^git(\.exe)?$/.test(w) || /[\\/]git(\.exe)?$/.test(w);
/** git subcommands that change which branch HEAD is on. */
const SWITCHED = /^(checkout|switch)$/;
/** Does any part of this command switch branch (not "git checkout -- file", which only restores files)? */
export function switchesBranch(cmd) {
  return splitParts(cmd).some((p) => SWITCHED.test(gitSub(p.trim()) || '') && !/\s--(\s|$)/.test(p.replace(/['"]/g, ' ')));
}

/** The git subcommand in a simple command ("git -C x log --grep commit" gives "log"), or null. Shell words first
 * (git -C "a b" commit), then the quote-stripped words, so a git command inside sh -c '...' still reads as itself. */
export function gitSub(c) {
  return subOf(shellWords(c)) || subOf(c.replace(/['"]/g, ' ').trim().split(/\s+/));
}
function subOf(words) {
  let i = words.findIndex(isGit);
  if (i < 0) return null;
  for (i++; i < words.length; i++) {
    const w = words[i];
    if (['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'].includes(w)) { i++; continue; }
    if (w.startsWith('-')) continue;
    return w;
  }
  return null;
}

/** Each simple command of a shell command, with the folder it runs in: after `cd X` or `pushd X`, and for git also
 * `-C X`, `--work-tree X` or `--git-dir X/.git`. Anything it can't follow ($VAR, cd -, popd, cd -P x, ~user) puts it
 * back in the session's folder, the old answer. Used only to judge each git command in the repo it runs in: claude
 * often runs `cd /other/repo && git commit` from a session opened somewhere else. */
export function commandParts(cmd, cwd, env0) {
  let dir = cwd;
  // Where the current list of commands began: a trailing & runs the list in a background subshell, so the cd in it
  // does not reach what follows. Subshells ( ... ) put the folder and variables back when they close.
  let listStart = cwd;
  const stack = [];
  // Variables set earlier in the same command (D=/x; git -C $D ...), plus $HOME, so their paths can be followed.
  let env = new Map(env0 || [['HOME', os.homedir()]]);
  const known = (t) => typeof t === 'string' && t !== '' && t !== '-' && !t.startsWith('-') && !/[$`*?(){}]/.test(t) && !/^~[^/\\]/.test(t);
  const at = (base, t) => path.resolve(base, t.replace(/^~(?=[\\/]|$)/, os.homedir()));
  const out = [];
  const toks = splitTokens(withoutDocs(cmd));
  for (let t = 0; t < toks.length; t++) {
    if (toks[t].op) {
      const o = toks[t].op;
      if (o === 'seq') listStart = dir;
      else if (o === 'bg') dir = listStart;
      else if (o === 'open') { stack.push({ dir, listStart, env }); env = new Map(env); listStart = dir; }
      else if (o === 'close') { const s = stack.pop(); if (s) ({ dir, listStart, env } = s); }
      continue;
    }
    const part = toks[t].text;
    const piped = toks[t + 1]?.op === 'pipe';
    env.set('PWD', dir);
    // What $( ) and backticks run counts as a command of its own; its cd stays inside it.
    for (const inner of substitutions(part)) out.push(...commandParts(inner, dir, env));
    const raw = shellWords(part);
    if (raw[0] === '{') raw.shift(); // { cmd; } is a group in the same shell
    if (!raw.length || (raw.length === 1 && raw[0] === '}')) continue;
    // bash -c "script": the script's own commands, in the folder this one runs in; its cd stays inside it.
    const script = shellScript(raw);
    if (script != null) { out.push(...commandParts(script, dir, env)); continue; }
    const words = raw.map((w) => expandVars(w, env));
    // A part that only sets variables (A=/x, export A=/x): remember the ones whose value can be known.
    const sets = (raw[0] === 'export' ? raw.slice(1) : raw);
    if (sets.length && sets.every((w) => /^[A-Za-z_]\w*=/.test(w))) {
      for (const w of sets) {
        const k = w.slice(0, w.indexOf('=')), v = expandVars(w.slice(w.indexOf('=') + 1), env);
        if (known(v) || v === '') env.set(k, v.replace(/^~(?=[\\/]|$)/, os.homedir())); else env.delete(k);
      }
      out.push({ part, dir, env: new Map(env) });
      continue;
    }
    if (['cd', 'pushd', 'popd'].includes(words[0])) {
      if (toks[t - 1]?.op === 'pipe' || toks[t + 1]?.op === 'pipe') { out.push({ part, dir, env: new Map(env) }); continue; }
      dir = words[0] !== 'popd' && words.length === 2 && known(words[1]) ? at(dir, words[1])
        : words[0] === 'cd' && words.length === 1 ? os.homedir() : cwd;
      out.push({ part, dir, env: new Map(env) });
      continue;
    }
    let here = dir;
    const g = words.findIndex(isGit);
    if (g >= 0) for (let i = g + 1; i < words.length; i++) {
      const w = words[i];
      const eq = w.startsWith('--') && w.includes('=');
      const flag = eq ? w.slice(0, w.indexOf('=')) : w;
      if (['-C', '--work-tree', '--git-dir'].includes(flag)) {
        const val = eq ? w.slice(w.indexOf('=') + 1) : words[i + 1];
        if (!known(val)) { here = cwd; break; }
        here = at(here, val);
        if (flag === '--git-dir' && path.basename(here) === '.git') here = path.dirname(here);
        if (!eq) i++;
        continue;
      }
      if (['-c', '--namespace', '--exec-path'].includes(w)) { i++; continue; }
      if (!w.startsWith('-')) break;
    }
    out.push({ part, dir: here, env: new Map(env), piped });
  }
  return out;
}

/** $NAME and ${NAME} replaced from env; any other $ is left as it is (so the word stays unknown). */
function expandVars(w, env) {
  return String(w).replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (m, a, b) => (env.has(a || b) ? env.get(a || b) : m));
}

const WRITERS = /^(rm|mv|cp|touch|truncate|tee|mkdir|rmdir|ln|install|patch|rsync|dd)$/;
/** The first repo file a shell command would write, or null. Looks at redirections, in-place edits and file
 * commands. Quoted text is read as text, so echo "a > b" is not a write, while a quoted file argument or the
 * script of bash -c "..." is looked at. Paths outside the repo (and /dev/*) are fine. */
export function shellWrite(cmd, root, cwd) {
  for (const { part, dir, env } of commandParts(cmd, cwd)) {
    const hit = partWrite(part, root, dir, env);
    if (hit) return hit;
  }
  return null;
}

/** Targets of the unquoted > and >> in one word as typed ("" when the target is the next word), and whether the
 * word has any redirection at all (> or <), which keeps it out of the command's arguments. */
function redirsIn(raw) {
  const targets = [];
  let q = null, any = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (q) { if (ch === q) q = null; continue; }
    if (ch === '\\') { i++; continue; }
    if (ch === '"' || ch === "'") { q = ch; continue; }
    if (ch !== '>' && ch !== '<') continue;
    if (/[-=<>]/.test(raw[i - 1] || '') && i > 0 && raw[i - 1] !== '>') continue; // a->b, x=>y, <<<
    any = true;
    if (ch === '<') continue;
    let j = i + 1;
    if (raw[j] === '>') j++;
    if (raw[j] === '|') j++;
    let k = j, qq = null;
    for (; k < raw.length; k++) {
      const c = raw[k];
      if (qq) { if (c === qq) qq = null; continue; }
      if (c === '"' || c === "'") { qq = c; continue; }
      if (/[<>()]/.test(c)) break;
    }
    const text = raw.slice(j, k);
    if (!(raw[i - 1] === '>')) targets.push(text.startsWith('&') || text.startsWith('(') ? null : text);
    i = k - 1;
  }
  return { targets, any };
}

function partWrite(part, root, cwd, env) {
  const inRepo = (t) => {
    if (!t || t.startsWith('/dev/') || t.startsWith('&') || t === '-') return false;
    const x = expandVars(t, env);
    // A path built from a variable that can't be known here ($TMP/x) isn't taken for a file in the repo.
    if (/\$/.test(x)) return false;
    const abs = realish(path.resolve(cwd, x.replace(/^~(?=[\\/])/, os.homedir())));
    const rel = path.relative(root, abs);
    return !rel.startsWith('..') && !path.isAbsolute(rel) && !neverCommitted(root, rel);
  };
  const toks = lexWords(part);
  if (toks[0]?.v === '{') toks.shift();
  // Redirections (2>/dev/null, 2>&1, > file) are never a file argument of rm/cp/mv: judged here, then left out.
  const words = [];
  for (let i = 0; i < toks.length; i++) {
    const { v, raw } = toks[i];
    const { targets, any } = redirsIn(raw);
    if (!any) { words.push(v); continue; }
    for (let n = 0; n < targets.length; n++) {
      let t = targets[n];
      if (t === '') { t = toks[i + 1]?.v; i++; } // "> file": the target is the next word
      else if (t) t = shellWords(t)[0];
      if (inRepo(t)) return t;
    }
    if (!targets.length && /^\d*<$/.test(raw)) i++; // "< file"
  }
  if (!words.length) return null;
  const [first = '', ...rest] = unwrap(words);
  const tool = path.basename(first);
  const plain = rest.filter((w) => !w.startsWith('-') && w !== '');
  const inPlace = ['sed', 'perl'].includes(tool) && rest.some((w) => /^-[a-zA-Z]*i|^--in-place/.test(w));
  if (!(inPlace || WRITERS.test(tool || '') || (tool === 'git' && /^(apply|am)$/.test(rest[0] || '')))) return null;
  let looked = plain;
  if (tool === 'dd') looked = plain.filter((w) => w.startsWith('of=')).map((w) => w.slice(3));
  else if (['cp', 'ln', 'install', 'rsync'].includes(tool)) {
    // cp, ln, install and rsync only write their destination: the last argument, or the folder after -t.
    const t = rest.findIndex((w) => w === '-t' || w.startsWith('--target-directory'));
    const dest = t >= 0 ? (rest[t].includes('=') ? rest[t].split('=')[1] : rest[t + 1]) : plain.at(-1);
    looked = dest ? [dest] : [];
  } else if (inPlace) {
    // The sed script or perl code is not a file: the word after -e, or else the first plain word.
    const e = rest.findIndex((w) => w === '-e' || w === '-f');
    looked = e >= 0 ? plain.filter((w) => w !== rest[e + 1]) : plain.slice(1);
  }
  return looked.find((a) => !/^s[/|#]/.test(a) && inRepo(a)) || null;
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

/** Judge one tool call in one repo: its crew.json, branch and team. `skip`: git commands judged in another repo. */
function judge(input, root, skip) {
  const cfg = loadConfig(root);
  if (!cfg || cfg.error) return null;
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
  for (const p of cache?.people || []) if (p.login !== cache.me && p.state !== 'paused' && p.pr && p.branch !== branch) for (const f of p.files || []) others.set(f, { name: p.name, pr: p.pr.number, title: p.pr.title || p.issue?.title || '' });
  const asked = new Set(readCache(root, 'overlap-asked.json')?.keys || []);
  const chats = rel && input.session_id ? liveChats(root, { except: input.session_id, gitDir }) : [];
  const out = decide(input, { chats, home: root, branch, cfg, rel, root: fs.realpathSync.native(root), mode: guardMode(root), mine: [].concat(me?.area || []), others, asked, pushDest, skip });
  const asks = out?.asked || (out?.overlap && `${branch}:${out.overlap}`);
  if (asks) writeCache(root, 'overlap-asked.json', { keys: [...asked, asks].slice(-200) });
  if (rel && out?.hookSpecificOutput?.permissionDecision !== 'deny') noteEdit(root, input.session_id, { rel, branch }, { gitDir });
  return isSolo(cfg) ? soloClaim(input, root, { cfg, branch, rel, gitDir, asked, out }) : out;
}

/** Solo mode: an edit on a task's branch claims that task for this chat. When another live chat has it, the first such
 * edit asks. It only ever adds a question: whatever the guard already said stands. */
function soloClaim(input, root, { cfg, branch, rel, gitDir, asked, out }) {
  const id = input.session_id;
  const said = out?.hookSpecificOutput?.permissionDecision;
  touchClaims(root, id, { gitDir });
  const n = issueFromBranch(branch);
  if (!id || !rel || !n || said === 'deny' || branch === cfg.mainBranch) return out;
  const title = (readCache(root, 'status.json')?.people || []).find((p) => p.issue?.number === n)?.issue.title;
  const c = claimTask(root, id, { number: n, title, branch }, { gitDir });
  const mode = guardMode(root);
  const key = `claim:${n}:${c.by?.id}:${id}`;
  if (c.ok || !c.by || mode === 'off' || said || asked.has(key)) return out;
  writeCache(root, 'overlap-asked.json', { keys: [...(readCache(root, 'overlap-asked.json')?.keys || []), key].slice(-200) });
  const why = `another of your chats has task #${n}${c.by.title ? ` ${clean(c.by.title, 80)}` : ''}, which this branch is for. Two chats on one task overwrite each other: pick another task, or go on only if that chat is finished.`;
  if (mode === 'warn') return { ...(out || {}), warn: out?.warn ? `${out.warn} Also, ${why}` : why };
  return { ...(out || {}), hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `crew: ${why}` } };
}

/** The repo folder an edit is judged in: the session's own, or, for a file in another worktree of the same repo, that
 * worktree, with the branch it is on. */
function worktreeOf(input, start, home) {
  const file = input.tool_input?.file_path || input.tool_input?.notebook_path;
  if (!file || input.tool_name === 'Bash') return home;
  let d = path.dirname(realish(path.resolve(start, file)));
  if (!path.relative(fs.realpathSync.native(home), d).startsWith('..') && !fs.existsSync(path.join(home, '.git', 'worktrees'))) return home;
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  const there = repoRoot(d);
  return there && there !== home && commonDir(there) === commonDir(home) ? there : home;
}

/** A command from Claude Code's PowerShell tool (Windows), written the way the checks above read a shell: backslashes
 * are folders there, a backtick is the escape, and the file cmdlets are the same acts as tee, rm, cp and mv. */
export function fromPowerShell(cmd) {
  const same = { 'set-content': 'tee', 'add-content': 'tee', 'out-file': 'tee', 'tee-object': 'tee', 'new-item': 'touch', ni: 'touch', 'remove-item': 'rm', del: 'rm', 'copy-item': 'cp', copy: 'cp', 'move-item': 'mv', move: 'mv' };
  return String(cmd || '')
    .replace(/`\r?\n/g, ' ').replace(/`/g, '').replace(/\\/g, '/')
    .replace(/(\d|\*)?>>?\s*\$null\b/gi, '')
    .replace(/(^|[\s;|&({])([a-z]+(?:-[a-z]+)?)(?=\s)/gi, (m, before, w) => (same[w.toLowerCase()] ? before + same[w.toLowerCase()] : m))
    .replace(/\s-(Value|ItemType|Encoding|InputObject|Filter|ErrorAction|EA)\s+("[^"]*"|'[^']*'|[^\s;|&]+)/gi, '');
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  if (!input || typeof input !== 'object') return;
  if (input.tool_name === 'PowerShell') input = { ...input, tool_name: 'Bash', tool_input: { ...input.tool_input, command: fromPowerShell(input.tool_input?.command) } };
  const start = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const home = repoRoot(start);
  let out = null;
  const skip = new Set();
  if (input.tool_name === 'Bash') {
    // A git command that runs in another repo (cd /B && git commit, git -C /B push) is judged in that repo, with its
    // own crew.json and branch. Everything else in the command is judged in the session's repo, exactly as before.
    const away = new Map();
    for (const [i, p] of commandParts(input.tool_input?.command || '', start).entries()) {
      if (!/\bgit\b/.test(p.part) || !gitSub(p.part)) continue;
      let d = p.dir; // a folder that isn't there (yet) is judged by the nearest one that is
      while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
      const root = repoRoot(d);
      if (!root || (home && fs.realpathSync.native(root) === fs.realpathSync.native(home))) continue;
      if (!away.has(root)) away.set(root, []);
      away.get(root).push(spelledOut(p));
      skip.add(i);
    }
    for (const [root, parts] of away) {
      out = judge({ ...input, cwd: root, tool_input: { ...input.tool_input, command: parts.join('\n') } }, root, null);
      if (out?.hookSpecificOutput?.permissionDecision === 'deny') break;
    }
  }
  if (!out?.hookSpecificOutput && home) out = judge(input, worktreeOf(input, start, home), skip) || out;
  if (!out) return;
  if (out.warn) {
    process.stdout.write(JSON.stringify({ systemMessage: `crew: ${out.warn}`, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: `crew: ${out.warn} Tell the user in one line.` } }));
    return;
  }
  delete out.asked; delete out.overlap;
  process.stdout.write(JSON.stringify(out));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('guard.mjs')) main();
