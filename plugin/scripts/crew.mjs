#!/usr/bin/env node
// crew's command line. The skills call it for every step that must be exact; people without
// Claude Code use it directly: npx --allow-git=root github:Musaburke/crew <command>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { githubSlug, run, resolveCmd, ghBin, git, parseJson, repoRoot, loadConfig, myLogin, askLogin, whyNoLogin, personByLogin, nameOf, setGuardMode, guardMode, GUARD_MODES, branchFor, readCache, writeCache, areaOf, matchesAny, relativeTime, cacheDir, isSolo, isTeam, clean, issueFromBranch } from './lib.mjs';
import { commonDir, claimTask, releaseClaims, terminalId } from './chats.mjs';
import { collect, refresh, render, digest, plannedFiles, findClashes, checkState, issueOfPr, approvalOf, ownerOf, stateOf, chatsHere, readWaits, waitWords } from './status.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
const VERSION = parseJson(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'))?.version || '0.0.0';
const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name) => argv.includes(`--${name}`);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i > -1 ? argv[i + 1] : undefined; };
const pos = argv.slice(1).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] || '').match(/^--(note-file|answers|title|to|about|reply|file|doc|error)$/));

const say = (s = '') => process.stdout.write(`${s}\n`);
function fail(msg, code = 1) { say(msg); process.exit(code); }
// A push also runs the project's own pre-push hook, often its whole test suite: it gets the 10 minutes finish gives tests.
function sh(cmdName, args, root, timeout = cmdName === 'git' && args[0] === 'push' ? 600000 : 60000) {
  const [c, a] = resolveCmd(cmdName, args);
  const r = spawnSync(c, a, { cwd: root, encoding: 'utf8', timeout, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' } });
  const late = r.error?.code === 'ETIMEDOUT' ? `no answer after ${timeout / 1000} seconds` : '';
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() || late };
}
function need(root) {
  if (!root) fail('Not inside a git repo.');
  const cfg = loadConfig(root);
  if (!cfg) fail('This repo does not use crew yet. Run /crew:setup (or: npx --allow-git=root github:Musaburke/crew setup).');
  if (cfg.error) fail(cfg.error);
  return cfg;
}
const ghJson = (args, root) => parseJson(run('gh', args, { cwd: root, timeout: 20000 }));

const root = repoRoot(process.env.CLAUDE_PROJECT_DIR && fs.existsSync(process.env.CLAUDE_PROJECT_DIR) ? process.env.CLAUDE_PROJECT_DIR : process.cwd());

const commands = {
  async status() {
    need(root);
    const s = await refresh(root, { fetch: !flag('no-fetch') });
    say(flag('json') ? JSON.stringify({ ...s, chats: chatsHere(root) }, null, 2) : render(s, { chats: chatsHere(root) }));
  },

  async refresh() {
    if (!root || !loadConfig(root)) return;
    const lock = takeLock(root);
    if (!lock) return; // another refresh is running
    try { await refresh(root); } finally { fs.rmSync(lock, { force: true }); }
  },

  async catchup() {
    need(root);
    // The session-start hook marks every visit, so look back to the visit before this one.
    const seen = readCache(root, 'seen.json') || {};
    const back = seen.prev || (seen.at && Date.now() - seen.at > 3600000 ? seen.at : null);
    const since = opt('since') || new Date(back || Date.now() - 86400000).toISOString();
    say(await digest(root, since));
  },

  /** What would clash if I took this issue: its planned files and area against everyone's open work. */
  async clash() {
    const cfg = need(root);
    const n = Number(pos[0]);
    if (!n) fail('Usage: crew clash <issue number>');
    const issue = ghJson(['issue', 'view', String(n), '--json', 'number,title,body,assignees,labels,state'], root);
    if (!issue) fail(cantRead(root, `issue #${n}`));
    const s = await collect(root, { fetch: true });
    const planned = plannedFiles(issue.body);
    const areaLabel = issue.labels.map((l) => l.name).find((l) => l.startsWith('area:'))?.slice(5);
    const me = s.me;
    const report = { issue: { number: n, title: issue.title, state: issue.state }, takenBy: issue.assignees.map((a) => a.login).filter((l) => l !== me), planned, area: areaLabel || null, overlaps: [] };
    for (const p of s.people.filter((x) => x.login !== me && x.state !== 'paused')) {
      const files = planned.filter((f) => p.files.includes(f));
      const theirAreas = new Set(p.files.map((f) => areaOf(cfg, f)).filter(Boolean));
      const sharedArea = areaLabel && theirAreas.has(areaLabel);
      if (files.length || sharedArea) report.overlaps.push({ who: p.name, login: p.login, issue: p.issue, pr: p.pr?.number || null, files, area: sharedArea ? areaLabel : null, state: p.state });
    }
    if (flag('json')) return say(JSON.stringify(report, null, 2));
    say(`#${n} ${issue.title}`);
    if (issue.state !== 'OPEN') say(`- This issue is ${issue.state.toLowerCase()}.`);
    if (report.takenBy.length) say(`- Already assigned to ${report.takenBy.map((l) => nameOf(cfg, l)).join(', ')}.`);
    say(planned.length ? `- Plans to touch: ${planned.join(', ')}` : '- The issue lists no files. Read it and the code to judge what it will touch.');
    if (!report.overlaps.length) say('- No overlap with anyone\'s open work.');
    for (const o of report.overlaps) {
      say(`- Overlaps ${o.who}${o.issue ? ` (#${o.issue.number} ${o.issue.title}` : ' ('}${o.pr ? `, PR #${o.pr}` : ''}, ${o.state}): ${o.files.length ? o.files.join(', ') : `same area: ${o.area}`}`);
    }
  },

  /** Claim an issue: branch, push, draft PR. Resumes it instead when it is already yours. */
  async start() {
    const cfg = need(root);
    const n = Number(pos[0]);
    if (!n) fail('Usage: crew start <issue number> [--worktree] [--ok-clash] [--ok-blocked]');
    const me = myLogin(root) || fail(whyNoLogin());
    const noName = gitNameFix(root);
    if (noName) fail(noName);
    const dirty = git(['status', '--porcelain'], { cwd: root });
    // Changes made on main before the task existed come along to the new branch; work on another task never does.
    const onMainNow = git(['branch', '--show-current'], { cwd: root }) === cfg.mainBranch;
    const apart = flag('worktree'); // a folder of its own, so a chat working in this one keeps its branch and files
    if (dirty && !onMainNow && !apart) fail(`You have uncommitted changes on another branch. Commit or pause that work first:\n${dirty}`);
    // Starting here switches the branch of this folder. If another of the person's chats is at work in it, that chat's
    // next edits would land on this new branch. Only checked when crew knows which chat is asking.
    const chat = process.env.CLAUDE_CODE_SESSION_ID;
    const busy = !apart && !flag('same-folder') && chat ? chatsHere(root).find((c) => c.id !== chat && c.root === root && !c.tasks?.some((x) => x.number === n)) : null; // the same task: the claim below says so
    if (busy) fail(`Another of your chats is working in this folder on ${busy.branch || 'no branch'} (${Object.keys(busy.files).length ? `last edit ${relativeTime(busy.at)}: ${Object.keys(busy.files).slice(0, 3).join(', ')}` : `last active ${relativeTime(busy.at)}, task ${busy.tasks.map((x) => `#${x.number}`).join(', ')}`}). Starting #${n} here would switch the branch under it.\nRun start ${n} --worktree to give this task a folder of its own. If that chat is finished, run it again with --same-folder.`, 3);
    let carried = false;
    const issue = ghJson(['issue', 'view', String(n), '--json', 'number,title,body,assignees,labels,state'], root) || fail(cantRead(root, `issue #${n}`));
    if (issue.state !== 'OPEN') fail(`#${n} is ${issue.state.toLowerCase()}.`);
    // Solo: GitHub sees one person, so the claim between their chats is made here, before anything changes.
    // Without a chat id (a plain terminal) every start counts as someone else, so two of them never share a task.
    const settle = (branch, dir) => {
      if (!isSolo(cfg)) return;
      claimTask(root, chatId, { number: n, title: issue.title, branch, root: dir }, { force: true });
      settled = true;
    };
    const chatId = chat || terminalId();
    let settled = false;
    if (isSolo(cfg)) {
      const c = claimTask(root, chatId, { number: n, title: issue.title, apart }, { alone: !apart && !flag('same-folder'), force: flag('take-over') });
      if (!c.ok && !c.by) fail(`Could not check whether another of your chats has #${n}, so nothing was started. Run start ${n} again.`, 3);
      if (!c.ok && c.folder) fail(`Another of your chats is starting #${c.by.number} ${c.by.title} in this folder. Run start ${n} --worktree to give this task a folder of its own.`, 3);
      if (!c.ok) fail(`Another of your chats has #${n} ${issue.title}${c.by.branch ? ` (on ${c.by.branch}, in ${c.by.root}` : ' (starting it now'}, last active ${relativeTime(c.by.at)}). Pick another task. Only if the user says that chat is finished: start ${n} --take-over.`, 3);
      if (c.fresh) process.on('exit', () => { if (!settled) releaseClaims(root, chatId, n); });
    }
    // An idea isn't a task yet: a lead decides. A lead starting one makes it a task (the idea label goes).
    if ((issue.labels || []).some((l) => (l.name || l) === 'idea')) {
      if (!isLead(root)) fail(`#${n} is still an idea, not a task. A lead turns it into a task first (Ideas in the dashboard, "Make it a task"). Back it there with a 👍 meanwhile.`);
      sh('gh', ['issue', 'edit', String(n), '--remove-label', 'idea'], root);
      say(`- #${n} was an idea: it is a task now.`);
    }
    // Who holds it: the owner of its open PR (crew opens one at the start), else the assignees.
    const openPrs = ghJson(['pr', 'list', '--state', 'open', '--json', 'number,headRefName,body,author', '--limit', '100'], root) || fail(`Could not read the open pull requests, so crew can't tell whether someone has #${n} already. Nothing was changed. ${askLogin().why || 'Try again in a minute.'}`);
    // A stranger's pull request (public repos) never holds a task.
    const pr0 = openPrs.find((p) => issueOfPr(p) === n && (isTeam(cfg, ownerOf(cfg, p)) || ownerOf(cfg, p) === me));
    // With helpers, the owner is written in the issue (crew:with), the way the dashboard reads it; else the first assignee.
    const assigned = issue.assignees.map((a) => a.login);
    const withOwner = (/<!--\s*crew:with\s+owner=([A-Za-z0-9-]+)/.exec(issue.body || '') || [])[1];
    const owner0 = assigned.find((l) => withOwner && l.toLowerCase() === withOwner.toLowerCase()) || assigned[0] || null;
    const holders = pr0 ? [ownerOf(cfg, pr0)] : owner0 ? [owner0] : [];
    const same = (l) => String(l).toLowerCase() === me.toLowerCase();
    const others = holders.filter((l) => !same(l));
    const main = cfg.mainBranch;

    // Already mine: resume its branch.
    const mineAlready = holders.some(same);
    if (mineAlready) {
      const pr = pr0;
      const branch = pr?.headRefName || (git(['branch', '--list', `*/${n}-*`, '--format=%(refname:short)'], { cwd: root }) || '').split('\n')[0];
      if (branch) {
        if (apart) fail(`#${n} is already yours, on ${branch}. --worktree is only for a new task. For a folder of its own: git worktree add <folder> ${branch}`);
        sh('git', ['fetch', 'origin'], root);
        // A task started with --worktree has a folder of its own: carry on there.
        const own = isSolo(cfg) ? worktreeFor(root, branch) : null;
        if (own && own !== root) {
          settle(branch, own);
          sh('gh', ['issue', 'edit', String(n), '--remove-label', 'paused', '--add-label', 'doing'], root);
          return say(`#${n} ${issue.title} has a folder of its own: ${own} (${branch}${pr ? `, PR #${pr.number}` : ''}). Work only in that folder from now on.`);
        }
        const sw = sh('git', ['switch', branch], root);
        if (!sw.ok) fail(sw.err);
        sh('git', ['pull', '--ff-only'], root);
        const m = sh('git', ['merge', '--no-edit', `origin/${main}`], root);
        sh('gh', ['issue', 'edit', String(n), '--remove-label', 'paused', '--add-label', 'doing'], root);
        settle(branch, root);
        say(`Resumed #${n} ${issue.title} on ${branch}${pr ? ` (PR #${pr.number})` : ''}.`);
        if (!m.ok) say(`Merging the latest ${main} hit conflicts. Resolve them before going on:\n${m.out}`);
        const notes = ghJson(['issue', 'view', String(n), '--json', 'comments'], root)?.comments || [];
        const last = notes.filter((c) => /^Paused\./.test(c.body || '')).pop();
        if (last) say(`\nThe last handover note on it:\n${last.body}`);
        return;
      }
    }
    // A helper (assigned with the owner, who already has the PR) works on the owner's branch: same PR, no claim.
    const helping = pr0 && !flag('take-over') && assigned.some(same) && !same(ownerOf(cfg, pr0));
    if (helping) {
      const owner = ownerOf(cfg, pr0);
      if (apart) fail(`You help on #${n}, on ${pr0.headRefName}. --worktree is only for a new task. For a folder of its own: git worktree add <folder> ${pr0.headRefName}`);
      sh('git', ['fetch', 'origin'], root);
      const sw = sh('git', ['switch', pr0.headRefName], root);
      if (!sw.ok) fail(`You help on #${n}, which ${nameOf(cfg, owner)} owns, but switching to their branch ${pr0.headRefName} failed: ${sw.err}`);
      sh('git', ['pull', '--ff-only'], root);
      say(`You help on #${n} ${issue.title}, so you work on ${nameOf(cfg, owner)}'s branch ${pr0.headRefName} (PR #${pr0.number}). Commit and push here; your commits land in the same pull request. Pull before you start, since ${nameOf(cfg, owner)} pushes here too.`);
      return;
    }
    if (!pr0 && others.length && assigned.some(same) && !flag('take-over')) {
      const owner = others[0];
      fail(`You help on #${n}, and ${nameOf(cfg, owner)} owns it. They haven't started a branch yet: ask them to start it, then run start ${n} again to work on their branch with them.`);
    }
    if (others.length && !flag('take-over')) fail(`#${n} is assigned to ${others.map((l) => nameOf(cfg, l)).join(', ')}. Ask them first; to take it over after they agree (or it is stale), add --take-over.`);
    // Taking over: a lead (crew.json leads, or a repo admin or maintainer) hands it over directly; anyone else asks on the issue.
    const lead = others.length ? isLead(root) : false;
    if (others.length && !lead) {
      const to = others[0];
      const body = `<!-- crew:offer to=@${to} from=@${me} -->\n@${to}, ${nameOf(cfg, me)} would like to take over #${n}. If that's fine, unassign yourself (or say so here and a lead will hand it over).`;
      const c = sh('gh', ['issue', 'comment', String(n), '--body', body], root);
      fail(c.ok ? `Only a lead can take over someone's task directly. Asked ${nameOf(cfg, to)} on #${n} instead. Once they unassign themselves, run start ${n} again.` : `Only a lead can take over someone's task, and asking on #${n} failed: ${c.err}`, 7);
    }

    if (!flag('ok-blocked')) {
      const waits = (await readWaits(root, repoName(root), n))?.get(n);
      if (waits) fail(`#${n} waits for ${waitWords(waits)}, still open. Building on it now can mean doing it twice. Pick another task, or run start ${n} again with --ok-blocked if the user wants to start anyway.`, 3);
    }

    if (!flag('ok-clash')) {
      const s = await collect(root);
      const planned = plannedFiles(issue.body);
      const hits = s.people.filter((p) => p.login !== me && p.state !== 'paused').map((p) => ({ p, files: planned.filter((f) => p.files.includes(f)) })).filter((h) => h.files.length);
      if (hits.length) fail(`Clash: ${hits.map((h) => `${h.p.name} is already changing ${h.files.join(', ')}`).join('; ')}.\nPick another issue, wait for their PR, or agree with them first. Re-run with --ok-clash once agreed.`, 3);
    }

    if (dirty && !apart) {
      const st = sh('git', ['stash', 'push', '--include-untracked', '-m', `crew: carried to #${n}`], root);
      if (!st.ok) fail(`You have uncommitted changes on ${main} and crew could not set them aside: ${st.err}`);
      carried = true;
    }
    const carried0 = carried;
    const putBack = () => { if (carried) { const p = sh('git', ['stash', 'pop'], root); carried = false; return p; } return null; };
    const branch = branchFor(me, n, issue.title);
    // An earlier start that failed half way left this branch behind: reuse it rather than fail on switch -c.
    const exists = Boolean(git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: root }));
    let r;
    let dir = root; // where the task's branch is checked out
    if (apart) {
      const home = path.dirname(commonDir(root)); // the main folder, even when this chat is in a worktree itself
      dir = path.join(path.dirname(home), `${path.basename(home)}-${n}`);
      if (fs.existsSync(dir)) fail(`${dir} already exists. If it is left from an earlier try, remove it (git worktree remove "${dir}"), then run start ${n} --worktree again.`);
      r = sh('git', ['fetch', 'origin', main], root); if (!r.ok) fail(`Could not fetch ${main}: ${r.err}`);
      r = sh('git', ['worktree', 'add', ...(exists ? [dir, branch] : ['--no-track', '-b', branch, dir, `origin/${main}`])], root); if (!r.ok) fail(`Could not make a folder for #${n}: ${r.err}`);
    } else {
      r = sh('git', ['switch', main], root); if (!r.ok) { putBack(); fail(r.err); }
      r = sh('git', ['pull', '--ff-only', 'origin', main], root); if (!r.ok) { putBack(); fail(`Could not update ${main}: ${r.err}`); }
      r = sh('git', exists ? ['switch', branch] : ['switch', '-c', branch], root); if (!r.ok) { putBack(); fail(r.err); }
    }
    const popped = putBack();
    if (popped && !popped.ok) say(`Your uncommitted changes from ${main} clashed with ${branch} when crew moved them. They are safe in git stash; resolve the conflict markers, then run git stash drop.`);
    const ahead = Number(git(['rev-list', '--count', `origin/${main}..HEAD`], { cwd: dir }) || 0);
    // An empty commit so the draft PR can open before any code exists: everyone sees the claim at once.
    if (!ahead) sh('git', ['commit', '--allow-empty', '-m', `Start #${n}: ${issue.title}`], dir);
    pushReady();
    r = sh('git', ['push', '-u', 'origin', branch], dir);
    if (!r.ok) fail(`The branch ${branch} is made on your computer, but the push failed, so nothing is claimed on GitHub yet: ${r.err}\nFix that (are you online and signed in?), then ${apart ? `run git push -u origin ${branch} in ${dir}, or remove that folder (git worktree remove) and ` : ''}run start ${n} again: it reuses the branch.`);
    const area = issue.labels.map((l) => l.name).find((l) => l.startsWith('area:'));
    // A lead's take-over replaces the old owner; a normal claim adds me.
    const edit = ['issue', 'edit', String(n), '--add-assignee', '@me', '--add-label', 'doing', '--remove-label', 'paused'];
    for (const o of lead ? others : []) edit.push('--remove-assignee', o);
    // A lead taking over a task that has helpers becomes its owner in the issue too, so the dashboard agrees.
    if (lead && others.length && withOwner) edit.push('--body', (issue.body || '').replace(/(<!--\s*crew:with\s+owner=)[A-Za-z0-9-]+/, `$1${me}`));
    const claimed = editIssue(cfg, edit.slice(2));
    const body = `Closes #${n}\n\nWork in progress. crew opened this draft when the task started, so the team can see it. Commits land here as the work goes.`;
    const prArgs = ['pr', 'create', '--draft', '--title', issue.title, '--body', body, '--base', main, '--head', branch];
    if (area) prArgs.push('--label', area);
    let pr = sh('gh', prArgs, dir);
    // GitHub's free plan has no drafts in private repos. An ordinary pull request claims the task just as well.
    const plain = !pr.ok && /draft pull requests are not supported/i.test(pr.err);
    if (plain) pr = sh('gh', prArgs.filter((a) => a !== '--draft').map((a) => (a === body ? body.replace('this draft', 'this') : a)), dir);
    // Two people starting at the same moment both pass the check above. Whoever opened their PR first keeps it.
    if (pr.ok && !lead) {
      const lost = raceLoser(ghJson(['pr', 'list', '--state', 'open', '--json', 'number,headRefName,body,author,createdAt', '--limit', '100'], root) || [], n, me, cfg);
      if (lost) {
        const mine = Number((/\/pull\/(\d+)/.exec(pr.out) || [])[1]);
        if (mine) sh('gh', ['pr', 'close', String(mine), '--comment', `Closed by crew: ${nameOf(cfg, lost.owner)} started #${n} first (PR #${lost.number}).`], root);
        sh('gh', ['issue', 'edit', String(n), '--remove-assignee', '@me'], root);
        fail(`${nameOf(cfg, lost.owner)} started #${n} a moment before you (PR #${lost.number}), so crew undid your claim: your draft PR is closed and you are unassigned. Your branch ${branch} is still on your computer. Pick another task, or talk to ${nameOf(cfg, lost.owner)}.`, 3);
      }
    }
    settle(branch, dir);
    say(`Started #${n} ${issue.title}\n- Branch: ${branch}${exists ? ' (reused from an earlier try)' : ''}\n- ${plain ? 'Pull request (not a draft: GitHub\'s free plan has none in private repos)' : 'Draft PR'}: ${pr.ok ? pr.out : `not opened (${pr.err})`}${carried0 ? `\n- Your uncommitted changes from ${main} came along to this branch.` : ''}${apart ? `\n- Folder: ${dir}\n- Work only in that folder from now on (cd there, and use its paths for every edit). It is a fresh checkout: install packages first if the project needs them. After the merge: git worktree remove "${dir}"` : ''}`);
    if (!claimed.ok) say(`- #${n} could not be assigned to you or marked "doing": ${claimed.err.split('\n')[0]}`);
    await refresh(root, { fetch: false });
  },

  /** Ideas: issues labelled idea. With words: add one. Without: list them. */
  async idea() {
    need(root);
    const title = pos.join(' ').trim();
    if (!title) {
      const list = ghJson(['issue', 'list', '--state', 'open', '--label', 'idea', '--limit', '30', '--json', 'number,title'], root) || fail('Could not read the ideas from GitHub.');
      return say(list.length ? list.map((i) => `- #${i.number} ${clean(i.title)}`).join('\n') : 'No ideas yet.');
    }
    const hits = findSecretsInText(title);
    if (hits.length) fail(`Not saved: possible secret in it (${hits.map((h) => h.kind).join(', ')}).`, 8);
    sh('gh', ['label', 'create', 'idea', '--color', 'c9b8f0', '--description', 'An idea, not a task yet', '--force'], root);
    const r = sh('gh', ['issue', 'create', '--title', title, '--label', 'idea', '--body', ''], root);
    if (!r.ok) fail(`Could not save the idea: ${r.err}`);
    say(`Idea saved: ${r.out}. Starting it (crew start) turns it into a task.`);
  },

  /** Push, mark paused, and leave a handover note on the issue. */
  async pause() {
    const cfg = need(root);
    const branch = git(['branch', '--show-current'], { cwd: root });
    if (!branch || branch === cfg.mainBranch) fail('Nothing to pause: you are not on a task branch.');
    if (git(['status', '--porcelain'], { cwd: root })) fail(midMerge(root) || 'Commit your changes first (a "WIP:" commit is fine), then pause.');
    const n = Number((/(?:^|\/)(\d+)-/.exec(branch) || [])[1]);
    const note = opt('note-file') ? fs.readFileSync(opt('note-file'), 'utf8') : pos.join(' ');
    // Nothing secret leaves this computer: not in the commits being pushed, not in the handover note.
    const leaks = branchLeaks(root, cfg.mainBranch);
    if (leaks.length) fail(`Not pushed: ${leaks.join(' ')}`, 8);
    const noteHits = findSecretsInText(note);
    if (noteHits.length) fail(`Not paused: possible secret in your handover note (${noteHits.map((h) => h.kind).join(', ')}). Take it out and try again.`, 8);
    pushReady();
    const r = sh('git', ['push', '-u', 'origin', branch], root); if (!r.ok) fail(notPushed(branch, r.err));
    let marked = null, posted = null;
    if (n) {
      marked = editIssue(cfg, [String(n), '--remove-label', 'doing', '--add-label', 'paused']);
      if (note) posted = sh('gh', ['issue', 'comment', String(n), '--body', `Paused.\n\n${note}`], root);
    }
    if (n && isSolo(cfg)) releaseClaims(root, process.env.CLAUDE_CODE_SESSION_ID, n);
    const broken = [marked && !marked.ok && `#${n} is not marked as paused (${marked.err.split('\n')[0]})`, note && (!posted ? 'the handover note was not posted, because this branch has no task number' : !posted.ok && `the handover note was NOT posted (${posted.err.split('\n')[0]})`)].filter(Boolean);
    if (broken.length) fail(`Your work is pushed (${branch}), but ${broken.join(' and ')}.${n ? ' Keep the note and run pause again in a minute.' : ''}`);
    say(`Paused${n ? ` #${n}` : ''}. Pushed ${branch}.${note ? ' Handover note posted.' : ''} To carry on later, just ask to resume${n ? ` #${n}` : ' it'}.`);
  },

  /** Run checks, catch up with main, push, mark the PR ready and ask for review. */
  async finish() {
    const cfg = need(root);
    const branch = git(['branch', '--show-current'], { cwd: root });
    if (!branch || branch === cfg.mainBranch) fail('Not on a task branch.');
    if (git(['status', '--porcelain'], { cwd: root })) fail(midMerge(root) || 'Commit your changes first.');
    sh('git', ['fetch', 'origin'], root);
    const m = sh('git', ['merge', '--no-edit', `origin/${cfg.mainBranch}`], root);
    if (!m.ok) fail(`Merging the latest ${cfg.mainBranch} hit conflicts. Resolve them (ask before touching someone else's files), commit, then finish again.\n${m.out}`, 4);
    // crew.json's commands run on this computer. Whoever changes them chooses what runs here, so a new or
    // changed command waits for the person's OK (the skill asks, then re-runs with --trust-commands).
    const cmds = Object.entries(cfg.commands).filter(([name, c]) => c && name !== 'dev');
    const hash = crypto.createHash('sha256').update(JSON.stringify(cmds)).digest('hex');
    if (cmds.length && readCache(root, 'commands.json')?.hash !== hash) {
      if (!flag('trust-commands')) fail(`crew.json's commands are new or changed since you last ran them here. finish would run:\n${cmds.map(([name, c]) => `- ${name}: ${c}`).join('\n')}\nCheck them. If they look right, run finish again with --trust-commands.`, 6);
      writeCache(root, 'commands.json', { hash, at: Date.now() });
    }
    for (const [name, c] of cmds) {
      say(`Running ${name}: ${c}`);
      const r = spawnSync(c, { cwd: root, shell: true, encoding: 'utf8', timeout: 600000, maxBuffer: 256 * 1024 * 1024 }); // Node's own 1 MB limit would stop a chatty test run and call it failed
      if (r.error?.code === 'ETIMEDOUT') fail(`${name} was stopped after 10 minutes: ${c}. Does it wait for input or keep watching files? Put a command that ends by itself in crew.json.`, 5);
      if (r.status !== 0) fail(`${name} failed:\n${((r.stdout || '') + (r.stderr || '')).trim().split('\n').slice(-30).join('\n') || '(no output)'}`, 5);
    }
    const leaks = branchLeaks(root, cfg.mainBranch);
    if (leaks.length) fail(`Not pushed: ${leaks.join(' ')}`, 8);
    pushReady();
    const p = sh('git', ['push', '-u', 'origin', branch], root); if (!p.ok) fail(notPushed(branch, p.err));
    const pr = readPr('', 'number,title,url,isDraft,body,state');
    const over = pr && pr.state && pr.state !== 'OPEN' ? pr.state.toLowerCase() : '';
    if (!pr || over) fail(`Pushed, but ${over ? `this branch's pull request (#${pr.number} ${pr.title}) is already ${over}, so this work is in none` : 'this branch has no pull request'}. Open one, then run finish again: crew gh pr create --base ${cfg.mainBranch} --head ${branch} --title "<what changed>" --body "Closes #${issueFromBranch(branch) || '<issue number>'}"`);
    const ready = pr.isDraft ? sh('gh', ['pr', 'ready', String(pr.number)], root) : { ok: true };
    if (!ready.ok) fail(`Pushed, but PR #${pr.number} ${pr.title} is still a draft: ${ready.err.split('\n')[0]} Run finish again.`);
    const me = (myLogin(root) || '').toLowerCase();
    const reviewers = cfg.review === 'off' ? [] : cfg.people.map((x) => x.github).filter((g) => g && g.toLowerCase() !== me);
    // Ask each reviewer on their own, so one bad login (typo, not a collaborator, or the author) never hides the rest.
    let asked = [], missed = [];
    for (const r of reviewers) (sh('gh', ['pr', 'edit', String(pr.number), '--add-reviewer', r], root).ok ? asked : missed).push(r);
    // gh says yes even when GitHub quietly leaves out someone who cannot open the repo, so look at who was really asked.
    const now = asked.length ? ghJson(['pr', 'view', String(pr.number), '--json', 'reviewRequests'], root)?.reviewRequests : null;
    if (now) {
      const got = (g) => now.some((x) => String(x.login || '').toLowerCase() === g.toLowerCase());
      missed = [...missed, ...asked.filter((g) => !got(g))];
      asked = asked.filter(got);
    }
    const n = issueOfPr({ headRefName: branch, body: pr.body });
    if (n) sh('gh', ['issue', 'edit', String(n), '--remove-label', 'paused', '--add-label', 'doing'], root);
    say(`PR #${pr.number}${pr.title ? ` ${pr.title}` : ''} is ready for review${asked.length ? `, requested from ${asked.map((g) => nameOf(cfg, g)).join(', ')}` : ''}: ${pr.url}`);
    if (missed.length) say(`Could not request a review from ${missed.map((g) => `${nameOf(cfg, g)} (${g})`).join(', ')}: check their GitHub login in crew.json and that they can access the repo. Tell them about the PR yourself for now.`);
    if (!reviewers.length) say(cfg.review === 'off' ? 'Review is off for this repo, so no review was requested. It can be merged now.' : 'Nobody else is in crew.json "people", so no review was requested.');
    await refresh(root, { fetch: false });
  },

  /** Squash-merge my PR once approved and green. --urgent skips the approval and says so everywhere. */
  async merge() {
    const cfg = need(root);
    const n = pos[0] ? String(Number(pos[0])) : '';
    const pr = readPr(n, 'number,title,url,author,reviewDecision,reviews,statusCheckRollup,isDraft,headRefName,state,body,mergeable') || fail('No PR found for this branch.');
    if (pr.state !== 'OPEN') fail(`PR #${pr.number} is ${pr.state.toLowerCase()}.`);
    const me = myLogin(root);
    const owner = ownerOf(cfg, pr);
    if (String(owner).toLowerCase() !== String(me).toLowerCase() && !(flag('not-mine') && isLead(root))) fail(`PR #${pr.number} is ${nameOf(cfg, owner)}'s. In crew the author merges their own PR${flag('not-mine') ? ', and only a lead can merge someone else\'s' : ''}.`);
    const checks = checkState(pr.statusCheckRollup);
    if (checks === 'failing') fail(`Checks are failing on PR #${pr.number} ${pr.title}. Fix them first: see the Checks tab on ${pr.url}`);
    if (checks === 'running') fail(`Checks are still running on PR #${pr.number} ${pr.title}. Try again in a minute.`);
    const urgent = flag('urgent');
    let approval = approvalOf(pr);
    // review "lead": only a lead's approval counts.
    if (cfg.review === 'lead' && approval === 'APPROVED' && !leadApproved(pr, cfg)) approval = '';
    // No review is waited on when the lead turned review off, or on a team of one (GitHub won't let you approve
    // your own PR). Then nothing is flagged "merged without review" either: there was nobody to review it.
    const solo = cfg.review === 'off' || !otherReviewers(cfg, me).length;
    if (approval !== 'APPROVED' && !urgent && !solo) fail(`PR #${pr.number} ${pr.title} is not approved yet${approval === 'CHANGES_REQUESTED' ? ' (changes were requested)' : cfg.review === 'lead' ? ' (a lead has to approve it)' : ''}. Wait for the review, or merge with --urgent if it truly cannot wait.`);
    if (pr.mergeable === 'CONFLICTING') fail(`PR #${pr.number} ${pr.title} conflicts with ${cfg.mainBranch}. Catch up with it first (the finish skill does this), then merge.`);
    // A teammate's PR built on this branch: deleting the branch would pull the ground from under it. Stop and say
    // whose; with --keep-branch it merges and leaves the branch, so their PR is untouched.
    const keepBranch = flag('keep-branch');
    const dependents = ghJson(['pr', 'list', '--state', 'open', '--base', pr.headRefName, '--json', 'number,title,author'], root) || (keepBranch ? [] : fail(`Not merged: could not check whether someone's pull request builds on your branch, which the merge deletes. ${askLogin().why || 'Try again in a minute.'}`));
    if (dependents.length && !keepBranch) fail(dependentWarning(cfg, pr, dependents), 10);
    if (pr.isDraft) sh('gh', ['pr', 'ready', String(pr.number)], root);
    const unreviewed = approval !== 'APPROVED' && !solo;
    if (unreviewed) {
      sh('gh', ['label', 'create', 'crew:unreviewed', '--color', 'e8b36a', '--description', 'Merged without review: needs a look', '--force'], root);
      sh('gh', ['pr', 'edit', String(pr.number), '--add-label', 'crew:unreviewed'], root);
    }
    const mergeArgs = ['pr', 'merge', String(pr.number), '--squash', ...(keepBranch ? [] : ['--delete-branch'])];
    let r = sh('gh', mergeArgs, root, 120000);
    // main's own rule wants an approval nobody can give: an admin may still merge past it, once checks pass.
    if (!r.ok && approval !== 'APPROVED' && blockedByReview(r.err)) {
      const admin = sh('gh', [...mergeArgs, '--admin'], root, 120000);
      if (admin.ok) r = admin;
      else if (solo) fail(`GitHub refused the merge: ${cfg.mainBranch} needs an approving review, and you are the only one on the team, so nobody can give it. Run crew doctor to see the fix (an admin can turn the review rule off, or let admins merge past it).`);
    }
    if (!r.ok) fail(`Merge failed: ${r.err}`);
    if (unreviewed) sh('gh', ['pr', 'comment', String(pr.number), '--body', 'Merged without review (urgent). Please review it after the fact; remove the crew:unreviewed label once done.'], root);
    const issue = issueOfPr(pr);
    if (issue) sh('gh', ['issue', 'edit', String(issue), '--remove-label', 'doing', '--remove-label', 'paused'], root);
    if (issue && isSolo(cfg)) releaseClaims(root, process.env.CLAUDE_CODE_SESSION_ID, issue);
    const stay = flag('no-switch'); // Go live merges its version PR without moving the person off their own branch
    // The switch fails in a task's own folder (main is open in the other one) or over unsaved changes: say where they really are.
    const back = stay ? null : sh('git', ['switch', cfg.mainBranch], root);
    const fresh = back?.ok && sh('git', ['pull', '--ff-only'], root).ok;
    const here = git(['branch', '--show-current'], { cwd: root });
    const where = stay ? 'You stayed on your branch.' : fresh ? `You are back on ${cfg.mainBranch}, up to date.` : back.ok ? `You are back on ${cfg.mainBranch}, but it could not be updated: run git pull.`
      : /already (used|checked out)/i.test(back.err) ? `This folder is still on ${here}: ${cfg.mainBranch} is open in the project's other folder. Carry on there (git pull first); this folder can go.`
        : `This folder is still on ${here}, because git could not switch to ${cfg.mainBranch}: ${back.err.split('\n')[0]} Commit or set those changes aside, then: git switch ${cfg.mainBranch} && git pull`;
    say(`Merged PR #${pr.number} ${pr.title}${unreviewed ? ' without review (flagged for everyone until reviewed)' : ''}. ${where}\n${keepBranch ? `The branch ${pr.headRefName} was kept${dependents.length ? `, because ${dependents.map((d) => `PR #${d.number} ${d.title}`).join(' and ')} builds on it. Once ${dependents.length > 1 ? 'they move' : 'it moves'} onto ${cfg.mainBranch}, the branch can go` : ''}.` : `The branch ${pr.headRefName} was deleted on GitHub. Need it back? Open ${pr.url} and press Restore branch.`}`);
    await refresh(root, { fetch: false });
  },

  async guard() {
    need(root);
    const mode = pos[0];
    if (!mode) return say(`Guard mode: ${guardMode(root)}. Options: ${GUARD_MODES.join(', ')}.\n- ask: Claude asks before editing outside your area or a shared file (default)\n- warn: it edits, and tells you\n- off: no area checks (main and force-push stay blocked)`);
    try { setGuardMode(root, mode); } catch (e) { fail(e.message); }
    say(`Guard mode is now ${mode}. It applies to you in this clone only.`);
  },

  /** Folder scan and teammates, for /crew:setup to suggest areas from. */
  async suggest() {
    if (!root) fail('Not inside a git repo.');
    const files = (git(['ls-files'], { cwd: root }) || '').split('\n').filter(Boolean);
    const counts = {};
    for (const f of files) {
      const parts = f.split('/');
      if (parts.length < 2) continue;
      const key = parts[0] === 'src' && parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0];
      counts[key] = (counts[key] || 0) + 1;
    }
    const pkg = parseJson(fs.existsSync(path.join(root, 'package.json')) ? fs.readFileSync(path.join(root, 'package.json'), 'utf8') : null);
    const remote = githubSlug(git(['remote', 'get-url', 'origin'], { cwd: root }));
    const collaborators = remote ? parseJson(run('gh', ['api', `repos/${remote}/collaborators`, '--jq', '[.[].login]'])) : null;
    const main = git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: root })?.replace('origin/', '') || git(['branch', '--show-current'], { cwd: root }) || 'main';
    say(JSON.stringify({ repo: remote, mainBranch: main, me: myLogin(root), collaborators, folders: counts, scripts: pkg?.scripts || {}, hasCrewJson: fs.existsSync(path.join(root, 'crew.json')), existing: loadConfig(root) }, null, 2));
  },

  /** Write crew.json, docs, templates, labels and project settings from the answers /crew:setup gathered. */
  async setup(given) {
    if (!root) fail('Not inside a git repo.');
    const file = opt('answers');
    if (!given && !file) fail('Usage: crew setup --answers answers.json   (or: crew auto-setup, which needs no answers)');
    const a = given || parseJson(fs.readFileSync(file, 'utf8')) || fail('answers.json is not valid JSON.');
    const written = [];
    const warnings = [];
    const put = (rel, text, { keep = true } = {}) => {
      const dest = path.join(root, rel);
      if (keep && fs.existsSync(dest)) return;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, text);
      written.push(rel);
    };
    const tpl = (rel) => fs.readFileSync(path.join(PLUGIN, 'templates', rel), 'utf8');
    const cfg = {
      $schema: 'https://raw.githubusercontent.com/Musaburke/crew/main/crew.schema.json',
      ...(a.mode === 'solo' ? { mode: 'solo' } : {}),
      mainBranch: a.mainBranch || 'main',
      people: a.people || [],
      // Leads can hand out any task and change the plan in the dashboard. Everyone else changes their own work.
      ...(Array.isArray(a.leads) && a.leads.length ? { leads: a.leads } : {}),
      areas: a.areas || {},
      shared: a.shared || [],
      commands: a.commands || {},
      ...(a.mode === 'solo' ? { review: 'off' } : {}),
      staleDays: a.staleDays || 2,
      checks: { issue: true, area: Object.keys(a.areas || {}).length > 0, shared: true, secrets: true, tests: Boolean(a.commands?.test), ...(a.checks || {}) },
    };
    put('crew.json', `${JSON.stringify(cfg, null, 2)}\n`, { keep: false });
    put('docs/contract.md', tpl('docs/contract.md'));
    put('docs/decisions.md', tpl('docs/decisions.md'));
    put('docs/notes.md', tpl('docs/notes.md'));
    // GitHub also reads one from the top folder or docs/, and ours in .github would quietly win over the team's own.
    const hasTemplate = ['', 'docs', '.github'].some((d) => { try { return fs.readdirSync(path.join(root, d)).some((f) => /^pull_request_template(\.(md|txt))?$/i.test(f)); } catch { return false; } });
    if (!hasTemplate) put('.github/pull_request_template.md', tpl('github/pull_request_template.md'));
    put('.github/ISSUE_TEMPLATE/task.md', tpl('github/ISSUE_TEMPLATE/task.md'));
    // Pinned to this version, so a later change to crew never reaches the team's CI until they choose it.
    put('.github/workflows/crew-check.yml', pinTo(tpl('github/workflows/crew-check.yml'), VERSION));

    // AGENTS.md: the same rules for teammates who use another AI tool, or none.
    const solo = a.mode === 'solo';
    const rules = tpl(solo ? 'AGENTS.solo.md' : 'AGENTS.md');
    // Mac and Windows open Agents.md when asked for AGENTS.md, but git only takes the name the file really has.
    const real = (name) => fs.readdirSync(root).find((f) => f === name) || fs.readdirSync(root).find((f) => f.toLowerCase() === name.toLowerCase()) || name;
    const agents = path.join(root, 'AGENTS.md');
    if (!fs.existsSync(agents)) put('AGENTS.md', rules);
    else if (!fs.readFileSync(agents, 'utf8').includes('<!-- crew -->')) { fs.appendFileSync(agents, `\n${rules}`); written.push(`${real('AGENTS.md')} (crew section added)`); }
    const claudeMd = path.join(root, 'CLAUDE.md');
    const pointer = crewPointer(solo);
    if (!fs.existsSync(claudeMd)) put('CLAUDE.md', `# CLAUDE.md\n${pointer}`);
    else if (!fs.readFileSync(claudeMd, 'utf8').includes('<!-- crew -->')) { fs.appendFileSync(claudeMd, pointer); written.push(`${real('CLAUDE.md')} (crew line added)`); }

    // Project settings: teammates who open the repo in Claude Code get asked to install crew. Solo has no teammates, so
    // setup leaves every settings file alone.
    if (!solo) {
    const sp = path.join(root, '.claude', 'settings.json');
    const settings = parseJson(fs.existsSync(sp) ? fs.readFileSync(sp, 'utf8') : '{}');
    if (!settings || typeof settings !== 'object') warnings.push('.claude/settings.json is not valid JSON, so setup left it alone: fix it and run setup again so teammates get asked to install crew.');
    else {
    crewSettings(settings);
    fs.mkdirSync(path.dirname(sp), { recursive: true });
    fs.writeFileSync(sp, `${JSON.stringify(settings, null, 2)}\n`);
    written.push('.claude/settings.json');
    }
    }

    // A typo in a GitHub login only shows up much later (no reviews, missing from status), so check now.
    const remote = githubSlug(git(['remote', 'get-url', 'origin'], { cwd: root }));
    const collab = remote ? parseJson(run('gh', ['api', `repos/${remote}/collaborators`, '--paginate', '--jq', '[.[].login]'], { timeout: 15000 })) : null;
    if (Array.isArray(collab)) {
      const known = new Set(collab.map((l) => l.toLowerCase()));
      // crew.json as written: the loaded team already drops people who aren't collaborators.
      const written = parseJson(fs.readFileSync(path.join(root, 'crew.json'), 'utf8'))?.people;
      const unknown = (Array.isArray(written) ? written : []).filter((p) => p?.github && !known.has(String(p.github).toLowerCase()));
      if (unknown.length) warnings.push(`Not collaborators on ${remote}: ${unknown.map((p) => `${p.name} (${p.github})`).join(', ')}. Check the spelling of their GitHub login, or invite them to the repo.`);
    }
    const lab = makeLabels(cfg);
    if (lab.made < lab.total) warnings.push(`Created ${lab.made} of ${lab.total} GitHub labels${git(['remote', 'get-url', 'origin'], { cwd: root }) ? '' : ' (no GitHub remote yet)'}. Once the repo is on GitHub, run: crew labels`);
    const result = { written, labels: `${lab.made}/${lab.total}`, warnings };
    if (given) return result;
    say(JSON.stringify(result, null, 2));
  },

  /** Set crew up with no questions, once the user said yes: sensible answers from the repo itself, written,
   * committed and pushed to main (a setup PR instead when main is protected). Change anything later with /crew:setup. */
  async 'auto-setup'() {
    if (!root) fail('Not inside a git repo.');
    const repo = repoName(root);
    const origin = git(['remote', 'get-url', 'origin'], { cwd: root });
    if (!repo && origin) fail(`crew only works with GitHub, and this repo's origin is somewhere else: ${origin.replace(/\/\/[^@/]*@/, '//')}`);
    if (!repo) fail('This repo has no GitHub remote yet. Put it on GitHub first (git remote add origin <url> and push), then set up crew.');
    const r = readiness();
    if (!r.ok) fail(`First:\n${r.problems.map((p) => `- ${p.text}${p.run ? ` run: ${p.run}` : ''}${p.manual ? ` the user types: ${p.manual}` : ''}`).join('\n')}\nThen run auto-setup again.`, 2);
    const solo = flag('solo');
    undecline(repo);
    const info = parseJson(run('gh', ['api', `repos/${repo}`], { cwd: root, timeout: 15000 }));
    // On means committed. A crew.json only on disk is left from a setup that stopped half way (or written by hand): finish it.
    const isOn = () => fs.existsSync(path.join(root, 'crew.json')) && Boolean(git(['ls-tree', '--name-only', 'HEAD', '--', 'crew.json'], { cwd: root }));
    const already = async () => {
      say(`crew is on in ${repo} (the team already set it up). To change the team, areas or commands, ask for crew setup.`);
      // Set up before the App was offered, or nobody clicked Install: offer it now, as setup would have.
      if ((await appOn(repo)) === false) askInstall(repo, info, false);
    };
    if (isOn()) return already();
    const noName = gitNameFix(root);
    if (noName) fail(noName);
    // Without write access nothing below can work: say so before writing ten files into their folder.
    if (info?.permissions && info.permissions.push === false) fail(`You can read ${repo} but not change it, so you can't set crew up there. Nothing was changed. Ask ${repo.split('/')[0]} to give you write access, or to set crew up themselves.`);
    // Without gh, crew talks to GitHub through the crew App, so the App has to be on the repo before anything else.
    const viaApp = ghBin().cmd !== 'gh';
    const installed = Boolean(await hostedFor(repo));
    if (viaApp && (!info || !installed)) return askInstall(repo, info, true);
    const branch = git(['branch', '--show-current'], { cwd: root });
    // Nothing on GitHub yet: the first branch pushed becomes the repo's main one, whatever GitHub calls it until then.
    const empty = branch && git(['ls-remote', '--heads', 'origin'], { cwd: root }) === '';
    const main = (empty && branch) || info?.default_branch || git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: root })?.replace('origin/', '') || 'main';
    if (branch !== main) fail(`Switch to ${main} first (you are on ${branch || 'no branch'}), then run auto-setup again.`);
    const half = fs.existsSync(path.join(root, 'crew.json')); // left by an earlier try, or written by hand
    if (userEdits(half)) fail(`You have uncommitted changes on ${main}. Commit or stash them, then run auto-setup again.`);
    sh('git', ['pull', '--ff-only', 'origin', main], root);
    if (isOn()) return already(); // a teammate set it up since this clone last caught up
    if (git(['cat-file', '-e', `origin/${main}:crew.json`], { cwd: root }) !== null) fail(`crew is already set up on GitHub's ${main}, but this copy could not catch up with it. Run git pull, sort out what it says, and crew is on.`);
    // Setup pushes ${main}, and that would publish commits the user has not pushed yet.
    const mine = git(['log', '--format=%s', empty ? 'HEAD' : `origin/${main}..HEAD`, '--'], { cwd: root })?.split('\n').filter(Boolean) || [];
    const behind = !empty && Number(git(['rev-list', '--count', `HEAD..origin/${main}`], { cwd: root })) > 0;
    if (mine.length && behind) fail(`Your ${main} and GitHub's have both moved on: you have ${mine.length} commit${mine.length === 1 ? '' : 's'} GitHub does not, and it has some you don't. Nothing was changed. Run git pull --no-rebase origin ${main}, sort out what it says, git push, then run auto-setup again.`);
    if (mine.length) fail(`${main} has ${mine.length} commit${mine.length === 1 ? '' : 's'} not on GitHub yet (${mine.slice(0, 3).map((m) => `"${clean(m)}"`).join(', ')}${mine.length > 3 ? ', ...' : ''}), and setting up crew would push ${mine.length === 1 ? 'it' : 'them'} too. Nothing was changed. Ask the user if that is fine. If so, run git push origin ${main}, then auto-setup again.`);
    const crewJson = path.join(root, 'crew.json');
    const before = half ? fs.readFileSync(crewJson, 'utf8') : null;
    const result = await commands.setup(solo ? soloAnswers(defaultAnswers(root, repo, main), myLogin(root)) : defaultAnswers(root, repo, main));
    // A crew.json someone wrote or edited before it was ever committed keeps their choices.
    if (before && parseJson(before) && isSolo(parseJson(before)) === solo) fs.writeFileSync(crewJson, before);
    // The status line lives in the user's own settings: solo setup offers it instead of adding it.
    if (!solo) try { if (!statuslineConf().installed) installStatusline(); } catch {}
    // Commit only what setup wrote, never anything else lying around.
    const files = [...new Set([...result.written.map((f) => f.replace(/ \(.*\)$/, '')), ...SETUP_FILES])].filter((f) => !(solo && f.startsWith('.claude/')) && fs.existsSync(path.join(root, f)));
    sh('git', ['add', '--', ...files], root);
    const ignored = files.filter((f) => git(['check-ignore', '-q', '--', f], { cwd: root }) !== null);
    if (ignored.length) result.warnings.push(`.gitignore leaves out ${ignored.join(', ')}, so ${ignored.length === 1 ? 'it stays' : 'they stay'} on this computer only.${ignored.includes('.claude/settings.json') ? ' Teammates will not be asked to install crew: send them the two install lines from https://github.com/Musaburke/crew.' : ''}`);
    const c = sh('git', ['commit', '-m', 'Set up crew', '-m', 'Adds crew.json, team docs, PR and issue templates and the crew PR check.'], root);
    if (!c.ok && !/nothing to commit/.test(c.out + c.err)) fail(`Setup wrote the files, but the commit failed: ${c.err || c.out}`);
    pushReady();
    let how;
    const p = sh('git', ['push', 'origin', `HEAD:${main}`], root);
    if (p.ok) how = `Committed "Set up crew" to ${main} and pushed it.`;
    else if (!/protected|GH006|GH013|rule violations|required status|review/i.test(p.err.replaceAll(repo, '').replaceAll(origin, ''))) { // a repo called code-review is not a protected one
      if (c.ok) sh('git', ['reset', '--soft', 'HEAD~1'], root); // keep the files, undo the commit, so a retry starts clean
      fail(`Setup wrote the files, but GitHub refused the push: ${p.err.split('\n').find((l) => /denied|not granted|403|error/i.test(l)) || p.err}\n${viaApp ? 'If the crew App was installed before, its new permissions need accepting: open https://github.com/settings/installations, click Configure next to crew dashboard, then Review request and Accept. ' : ''}Then run auto-setup again.`);
    } else {
      // main is protected: the same change goes through a pull request instead.
      // Someone may have asked already: their pull request is the one to merge, and never pushed over.
      const waiting = Boolean(git(['ls-remote', '--heads', 'origin', 'crew-setup'], { cwd: root }));
      const open = waiting ? parseJson(run('gh', ['pr', 'list', '--head', 'crew-setup', '--state', 'open', '--json', 'url'], { cwd: root, timeout: 15000 }))?.[0] : null;
      if (waiting) sh('git', ['fetch', 'origin', '+refs/heads/crew-setup:refs/remotes/origin/crew-setup'], root);
      sh('git', ['branch', '-f', 'crew-setup', waiting ? 'origin/crew-setup' : 'HEAD'], root);
      sh('git', ['reset', '--hard', `origin/${main}`], root);
      if (open) return say(`crew's setup for ${repo} is already waiting in a pull request: ${open.url}. ${main} is protected, so crew turns on once that is merged. Nothing else was changed.`);
      const pushed = waiting ? { ok: true } : sh('git', ['push', '-u', 'origin', 'crew-setup'], root);
      if (!pushed.ok) fail(`${main} is protected and pushing the crew-setup branch failed too: ${pushed.err}`);
      const issue = sh('gh', ['issue', 'create', '--title', 'Set up crew', '--body', "Add crew so our Claude Code sessions don't clash."], root);
      const n = /\/issues\/(\d+)/.exec(issue.out)?.[1];
      sh('git', ['switch', 'crew-setup'], root);
      const pr = sh('gh', ['pr', 'create', '--title', 'Set up crew', '--body', `${n ? `Closes #${n}\n\n` : ''}Adds crew.json, team docs, PR and issue templates and the crew PR check.`, '--base', main, '--head', 'crew-setup', '--label', 'area:shared'], root);
      how = `${main} is protected, so the setup is a pull request: ${pr.ok ? pr.out : `(could not open it: ${pr.err})`}. ${solo ? 'Merge it once its checks pass.' : 'It needs one approval and a merge.'}`;
    }
    const cfg = loadConfig(root);
    if (solo) say(`crew is set up in ${repo}, for you alone (solo).
- ${how}
- Each of your chats takes a task, and a second chat can't take the same one. No reviews, no teammate steps.
- Ideas are GitHub issues labelled idea; notes go in docs/notes.md.
- Shared files (edits ask first): ${cfg.shared.join(', ')}.${Object.keys(cfg.commands).length ? `\n- finish runs: ${Object.values(cfg.commands).join(', ')}.` : ''}${result.warnings.length ? `\n- Note: ${result.warnings.join(' ')}` : ''}
No settings file was changed.${statuslineConf().installed ? '' : ' Optional, only if the user says yes: a status line showing the current task, added to their own Claude settings with: crew statusline --install'}`);
    else say(`crew is set up in ${repo}.
- ${how}
- Team: ${cfg.people.map((x) => x.name).join(', ') || 'just you for now'}${cfg.leads ? ` (leads: ${cfg.leads.map((l) => nameOf(cfg, l)).join(', ')})` : ''}. No areas: clashes are spotted from files alone.
- Shared files (edits ask first): ${cfg.shared.join(', ')}.${Object.keys(cfg.commands).length ? `\n- finish runs: ${Object.values(cfg.commands).join(', ')}.` : ''}${result.warnings.length ? `\n- Note: ${result.warnings.join(' ')}` : ''}
Teammates: pull, open the repo in Claude Code and accept the crew plugin prompt. Change the team, areas or commands any time: ask for crew setup.`);
    if (!installed) askInstall(repo, info, false);
    // The owner sees the board straight away; their first crew chat then won't open it a second time.
    if (!flag('no-open')) { openDashboardLater(root); writeCache(root, 'firsts.json', { ...(readCache(root, 'firsts.json') || {}), dashboard: Date.now() }); }
  },

  /** The user said no to crew here: stay fully off in this repo on this computer and never ask again. */
  async decline() {
    if (!root) fail('Not inside a git repo.');
    const repo = repoName(root) || root;
    const d = readDeclined();
    d[repo] = { declined: true, at: Date.now() };
    writeDeclined(d);
    say(fs.existsSync(path.join(root, 'crew.json')) ? `crew is now off for you in ${repo}: no briefings, checks or status line here. It stays on for the rest of the team (they share crew.json). Say "set up crew" to turn it back on.` : `OK: crew stays off in ${repo} and won't ask again. Say "set up crew" any time to change that.`);
  },
  async forget() { return commands.decline(); },

  /** Point the team's PR check at this crew version (or put the check back if it is missing). The check is the
   * team's file, so this only edits it: commit it on a task branch and open a PR like any shared change. */
  async pin() {
    need(root);
    const wf = path.join(root, '.github', 'workflows', 'crew-check.yml');
    const tpl = fs.readFileSync(path.join(PLUGIN, 'templates', 'github', 'workflows', 'crew-check.yml'), 'utf8');
    const before = fs.existsSync(wf) ? fs.readFileSync(wf, 'utf8') : null;
    const after = pinTo(before ?? tpl, VERSION);
    if (before === after) return say(`The PR check already runs crew ${VERSION}.`);
    fs.mkdirSync(path.dirname(wf), { recursive: true });
    fs.writeFileSync(wf, after);
    say(`${before ? 'Pointed' : 'Added'} the PR check at crew ${VERSION} (.github/workflows/crew-check.yml). Commit it on a task branch and open a PR: it is the team's check.`);
  },

  /** Create crew's GitHub labels (doing, paused, area:*...). Safe to run any time. */
  async labels() {
    const cfg = need(root);
    if (!git(['remote', 'get-url', 'origin'], { cwd: root })) fail('No GitHub remote yet. Add one (git remote add origin <url>), push, then run this again.');
    const { made, total } = makeLabels(cfg);
    say(made === total ? `All ${total} crew labels are in place.` : `Created ${made} of ${total} labels. Check you are signed in (crew ready) and can write to the repo.`);
  },

  /** Check everything crew needs, with a fix for each problem. */
  async doctor() {
    const L = [];
    const ok = (good, text, fix) => L.push(`${good ? 'ok  ' : 'FIX '} ${text}${good || !fix ? '' : `\n     -> ${fix}`}`);
    const nodeMajor = Number(process.versions.node.split('.')[0]);
    ok(nodeMajor >= 20, `Node ${process.versions.node}${nodeMajor >= 20 ? '' : ' is too old: crew needs 20 or newer'}`, `Run: ${nodeFix()} (puts Node 22 in your own folder, no password or admin), then restart Claude Code`);
    const latest = latestVersion();
    if (latest) ok(newer(latest, VERSION) === false, newer(latest, VERSION) ? `crew ${latest} is out (you have ${VERSION})` : 'crew is up to date', 'Update: claude plugin marketplace update crew && claude plugin update crew@crew, then run crew pin to move the PR check to the new version');
    ok(Boolean(run('git', ['--version'])), 'git installed', process.platform === 'win32' ? 'Install Git for Windows (Claude Code needs its Git Bash too): winget install -e --id Git.Git, or download it from https://git-scm.com/download/win, then restart Claude Code' : 'Install git: https://git-scm.com');
    if (process.platform === 'win32') ok(Boolean(run('bash', ['--version'])), 'Git Bash found (crew\'s hooks run in it)', 'Install Git for Windows (it brings Git Bash): winget install -e --id Git.Git, then restart Claude Code. No WSL needed');
    const { login: me, kind, why } = askLogin();
    ok(Boolean(me), me ? `Signed in to GitHub as ${me} (${ghBin().cmd === 'gh' ? 'through gh' : "crew's own sign-in"})` : kind === 'out' ? 'Signed in to GitHub' : why, kind === 'out' ? 'Run: crew login (prints a code to paste in the browser)' : '');
    const noName = gitNameFix(root || process.cwd());
    ok(!noName, noName ? 'git has no name and email to commit with' : 'git knows your name and email', noName.split('\n').slice(1).join('\n     -> '));
    ok(Boolean(root), 'Inside a git repo', 'cd into your project folder');
    if (root) {
      const remote = git(['remote', 'get-url', 'origin'], { cwd: root });
      ok(Boolean(remote), `GitHub remote${remote ? `: ${remote.replace(/\/\/[^@/]*@/, '//')}` : ''}`, 'git remote add origin <url>'); // an address can hold a token: never print it
      const hidden = me && noAccess(root, me);
      if (hidden) ok(false, hidden);
      const cfg = loadConfig(root);
      ok(cfg && !cfg.error, cfg?.error || (cfg ? 'crew.json found' : 'crew.json missing'), 'Run /crew:setup');
      if (cfg && !cfg.error) {
        const p = personByLogin(cfg, me);
        if (me) ok(Boolean(p), p ? `You are in crew.json as ${p.name}${[].concat(p.area || []).length ? ` (area: ${[].concat(p.area).join(', ')})` : ''}` : `Your login (${me}) is not in crew.json people`, 'Add yourself to "people" in crew.json');
        for (const ar of Object.keys(cfg.areas)) if (!(cfg.areas[ar].paths || []).length) ok(false, `Area "${ar}" has no paths`, 'Give it "paths" in crew.json');
        // No answer (signed out, offline, no access) says nothing about the labels, so nothing is said about them.
        const labels = parseJson(run('gh', ['label', 'list', '--limit', '100', '--json', 'name'], { cwd: root }));
        const missing = ['doing', 'paused'].filter((n) => !labels?.some((l) => l.name === n));
        if (labels) ok(!missing.length, missing.length ? `Missing labels: ${missing.join(', ')}` : 'Labels in place', `Run: node "${path.join(HERE, 'crew.mjs')}" labels`);
        const wf = path.join(root, '.github', 'workflows', 'crew-check.yml');
        ok(fs.existsSync(wf), 'PR check workflow', `Run: crew pin (puts it back), then commit it through a PR`);
        if (fs.existsSync(wf)) {
          const pin = /github:Musaburke\/crew#v([\d.]+)/.exec(fs.readFileSync(wf, 'utf8'))?.[1];
          ok(Boolean(pin) && !(newer(VERSION, pin)), pin ? `PR check pinned to crew ${pin}${newer(VERSION, pin) ? ` (you have ${VERSION})` : latest && newer(latest, pin) ? ` (${latest} is out)` : ''}` : 'PR check runs crew\'s latest code, not a fixed version', 'Run: crew pin, then commit it through a PR');
        }
        const branch = git(['branch', '--show-current'], { cwd: root });
        ok(branch !== cfg.mainBranch || !git(['status', '--porcelain'], { cwd: root }), branch === cfg.mainBranch ? `On ${cfg.mainBranch}, clean` : `On ${branch}`, `You have changes on ${cfg.mainBranch}: move them to a branch (git switch -c <name>)`);
        ok(true, `Guard mode: ${guardMode(root)}`);
        const repo = repoName(root);
        if (repo) { const on = await appOn(repo); if (on !== null) ok(on, on ? 'crew App installed (dashboard on any phone or browser)' : `crew App not installed on ${repo}`, `A repo admin installs it: ${installUrl(repo, null)} (pick only this repo)`); }
        if (repo && me) {
          const rule = reviewRule(root, repo, cfg.mainBranch);
          const stuck = reviewDeadlock(cfg, me, rule);
          if (stuck && rule.classic > 0 && flag('fix-reviews')) {
            const done = sh('gh', ['api', '-X', 'PATCH', `repos/${repo}/branches/${cfg.mainBranch}/protection/required_pull_request_reviews`, '-F', 'required_approving_review_count=0'], root);
            ok(done.ok, done.ok ? `${cfg.mainBranch} no longer needs an approving review (it still needs a pull request and its checks)` : `Could not change the review rule: ${done.err.split('\n')[0]}`, `Only a repo admin can change it: GitHub, Settings, Branches, edit the ${cfg.mainBranch} rule, untick "Require approvals"`);
          } else if (stuck) ok(false, stuck.text, stuck.fix);
        }
      }
    }
    const sl = statuslineConf();
    ok(Boolean(sl.installed), sl.installed ? 'Status line installed' : 'Status line not installed (optional)', 'Run: crew statusline --install');
    say(`crew ${VERSION} doctor\n${L.join('\n')}`);
  },

  /** Open the team dashboard in the browser: starts crew's local server, or reuses the one already running. */
  async dashboard() {
    const cfg = need(root);
    const r = readiness();
    if (!r.ok) fail(`The dashboard needs this first:\n${r.problems.map((p) => `- ${p.text}${p.run ? `\n  run: ${p.run}` : ''}${p.manual ? `\n  the user types: ${p.manual}` : ''}`).join('\n')}`);
    const repo = githubSlug(git(['remote', 'get-url', 'origin'], { cwd: root }));
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) fail('This repo has no GitHub remote, so there is nothing to show yet.');
    void cfg;
    // The hosted page when the crew App is installed on this repo (works on a phone too); else the local one.
    const on = await appOn(repo);
    if (!flag('local') && on) {
      const hosted = `${HOSTED_URL}/app?repo=${encodeURIComponent(repo)}`;
      const opened = flag('no-open') ? false : openBrowser(hosted);
      return say(opened ? `Dashboard open in the browser (${repo}, hosted: sign in with GitHub the first time). It updates every 30 seconds.` : `Dashboard: ${hosted}\nOpen that link in a browser.`);
    }
    // crew's own sign-in only reaches repos the crew App is on, so without it the local dashboard can't read anything either.
    if (ghBin().cmd !== 'gh') {
      if (on === false) return fail(appMissing(repo, parseJson(run('gh', ['api', `repos/${repo}`], { cwd: root, timeout: 10000 }))));
      if (on === null) fail(`The dashboard needs crew's server, and it didn't answer. Check your connection and try again in a minute.`);
    }
    const stateFile = path.join(cacheDir(root), 'dashboard.json');
    let st = parseJson(fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8') : 'null');
    if (st && (st.repo !== repo || !(await alive(st.port)))) { try { process.kill(st.pid); } catch {} st = null; }
    if (st && st.version !== VERSION) st = await renewDashboard(root) || null;
    if (!st) {
      const token = run('gh', ['auth', 'token'], { timeout: 8000 });
      if (!token) fail('Not signed in to GitHub. Run: crew login, then give the user the code it prints.');
      if (!(await spawnServer(repo, stateFile, token))) fail('The dashboard could not start. Run crew doctor to see what is missing.');
      st = parseJson(fs.readFileSync(stateFile, 'utf8'));
    }
    const url = `http://127.0.0.1:${st.port}/app?k=${st.key}`;
    const opened = flag('no-open') ? false : openBrowser(url);
    say(opened ? `Dashboard open in the browser (${repo}). It updates itself every 30 seconds and stops 30 minutes after the tab closes.` : `Dashboard ready: ${url}\nOpen that link in a browser.`);
  },

  /** Turn a plan into phases (milestones) and tasks (issues). The plan skill writes the file after the user agrees.
   * File: {"phases":[{"title","due":"YYYY-MM-DD","goal","tasks":[{"title","assignee"?,"due"?,"body"?}]}]}.
   * Safe to run twice: a phase or task with the same title is reused, never duplicated. */
  async plan() {
    const cfg = need(root);
    const file = opt('file'), doc = opt('doc');
    if (!file && !doc) fail('Usage: crew plan --file plan.json [--doc plan.md]');
    if (!isLead(root)) fail('Only a lead can change the plan (phases and other people\'s tasks). Tell a lead what you would add, or write a note: crew note "<idea>" --to all.');
    for (const x of [file, doc]) if (x && !fs.existsSync(x)) fail(`There is no file ${x}. Nothing was created.`);
    const saveDoc = () => savePlanDoc(root, cfg.mainBranch, fs.readFileSync(doc, 'utf8'));
    if (!file) return say(saveDoc());
    const p = parseJson(fs.readFileSync(file, 'utf8'));
    if (!p) fail(`${file} is not valid JSON. Nothing was created.`);
    if ( !Array.isArray(p.phases) || !p.phases.length) fail('The plan file needs a "phases" list.');
    const repo = githubSlug(git(['remote', 'get-url', 'origin'], { cwd: root }));
    const team = new Set(cfg.people.map((x) => String(x.github).toLowerCase()));
    // A real day: GitHub turns 31 February into 3 March without a word.
    const date = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
    const problems = [];
    p.phases.forEach((ph, i) => {
      if (!ph.title) problems.push(`Phase ${i + 1} has no title.`);
      if (!date(ph.due)) problems.push(`Phase "${ph.title}" needs a deadline that is a real day, as YYYY-MM-DD.`);
      for (const t of ph.tasks || []) {
        if (!t.title) problems.push(`A task in "${ph.title}" has no title.`);
        if (t.assignee && !team.has(String(t.assignee).toLowerCase())) problems.push(`"${t.title}": ${t.assignee} isn't in crew.json.`);
        if (t.after !== undefined && (!Array.isArray(t.after) || t.after.some((x) => typeof x !== 'string'))) problems.push(`"${t.title}": "after" must be a list of task titles.`);
        if (t.due && !date(t.due)) problems.push(`"${t.title}": the date must be a real day, as YYYY-MM-DD.`);
      }
    });
    // "after": the tasks this one waits for, by title. Each must be in this plan or already open.
    const key = (x) => String(x || '').trim().toLowerCase();
    const all = p.phases.flatMap((ph) => ph.tasks || []);
    const links = all.filter((t) => Array.isArray(t.after) && t.after.length);
    const inPlan = new Map(all.map((t) => [key(t.title), t]));
    const loops = (t, seen = []) => (seen.includes(t) ? t === seen[0] : [].concat(t.after || []).some((x) => inPlan.has(key(x)) && loops(inPlan.get(key(x)), [...seen, t])));
    for (const t of links) if (loops(t)) problems.push(`"${t.title}" waits for itself, through its "after" list.`);
    if (problems.length) fail(`Nothing was created. Fix these first:\n- ${problems.join('\n- ')}`);
    const milestones = parseJson(run('gh', ['api', `repos/${repo}/milestones?state=all&per_page=100`], { cwd: root, timeout: 20000 }));
    const issues = milestones && allIssues(repo);
    // Not knowing what is there is not the same as nothing there: going on would make everything twice.
    if (!issues) fail(`Could not read the phases and tasks already on GitHub, so nothing was created. ${askLogin().why || 'Try again in a minute.'}`);
    // A task counts as there when it is open, or was already finished in this same phase.
    const there = (t, ph) => issues.find((x) => key(x.title) === key(t.title) && (x.state === 'open' || (x.state_reason !== 'not_planned' && key(x.milestone?.title) === key(ph.title))));
    const numberOf = new Map(issues.filter((x) => x.state === 'open').map((x) => [key(x.title), x.number]));
    for (const ph of p.phases) for (const t of ph.tasks || []) { const x = there(t, ph); if (x && !numberOf.has(key(t.title))) numberOf.set(key(t.title), x.number); }
    const lost = links.flatMap((t) => t.after.filter((x) => !inPlan.has(key(x)) && !numberOf.has(key(x))).map((x) => `"${t.title}" waits for "${x}", which is not in this plan or among the open issues.`));
    if (lost.length) fail(`Nothing was created. Fix these first:\n- ${lost.join('\n- ')}`);
    const made = { phases: 0, tasks: 0, reused: 0 };
    const lines = [];
    for (const ph of p.phases) {
      let m = milestones.find((x) => x.title.toLowerCase() === String(ph.title).toLowerCase());
      if (!m) {
        const r = sh('gh', ['api', '-X', 'POST', `repos/${repo}/milestones`, '-f', `title=${ph.title}`, '-f', `due_on=${ph.due}T12:00:00Z`, '-f', `description=${ph.goal || ''}`], root);
        m = parseJson(r.out);
        if (!r.ok || !m) fail(`Stopped: GitHub refused the phase "${ph.title}". ${r.err.split('\n')[0]}\n${lines.join('\n')}`);
        made.phases++;
        milestones.push(m);
      } else made.reused++;
      // A finished phase that gets a new task is open again: gh can't add to a closed one, and the board would hide it.
      const reopen = m.state === 'closed' && (ph.tasks || []).some((t) => !there(t, ph));
      if (reopen) {
        const r = sh('gh', ['api', '-X', 'PATCH', `repos/${repo}/milestones/${m.number}`, '-f', 'state=open'], root);
        if (!r.ok) fail(`Stopped: the phase "${ph.title}" is closed and could not be opened again. ${r.err.split('\n')[0]}\n${lines.join('\n')}`);
        m.state = 'open';
      }
      lines.push(`${ph.title} (deadline ${ph.due})${reopen ? ' (was closed, open again)' : ''}`);
      for (const t of ph.tasks || []) {
        const old = there(t, ph);
        if (old) { made.reused++; lines.push(`  - ${t.title} (already ${old.state === 'open' ? 'there' : 'done'})`); continue; }
        const body = `${t.due ? `<!-- crew:due ${t.due} -->\n` : ''}${t.body || ''}`;
        const args = ['issue', 'create', '--title', t.title, '--body', body, '--milestone', m.title];
        if (t.assignee) args.push('--assignee', t.assignee);
        const r = sh('gh', args, root);
        if (!r.ok) fail(`Stopped at "${t.title}": ${r.err.split('\n')[0]}\nCreated so far:\n${lines.join('\n')}`);
        made.tasks++;
        numberOf.set(key(t.title), Number(r.out.split('/').pop()));
        lines.push(`  - #${r.out.split('/').pop()} ${t.title}${t.assignee ? ` (${nameOf(cfg, t.assignee)})` : ''}`);
      }
    }
    // GitHub's own "blocked by" links, once every task has its number. It wants the blocker's id, not its number.
    for (const t of links) for (const x of t.after) {
      const a = numberOf.get(key(t.title)), b = numberOf.get(key(x));
      const id = a && b ? run('gh', ['api', `repos/${repo}/issues/${b}`, '--jq', '.id'], { cwd: root }) : null;
      const r = /^\d+$/.test(id || '') ? sh('gh', ['api', '-X', 'POST', `repos/${repo}/issues/${a}/dependencies/blocked_by`, '-F', `issue_id=${id}`], root) : { ok: false, err: 'could not read the task it waits for' };
      lines.push(r.ok || /already/i.test(r.err) ? `  #${a} ${t.title} waits for #${b} ${x}` : `  "${t.title}" could not be linked to "${x}": ${r.err.split('\n')[0]}`);
    }
    const docLine = doc ? saveDoc() : '';
    say(`Created ${made.phases} phase${made.phases === 1 ? '' : 's'} and ${made.tasks} task${made.tasks === 1 ? '' : 's'}${made.reused ? ` (${made.reused} already there, kept)` : ''}. They show in the dashboard within 30 seconds.\n${lines.join('\n')}${docLine ? `\n${docLine}` : ''}`);
  },

  /** A bug in crew itself: crew report "<what happened>" [--error "<text>"]. Shows exactly what would be sent;
   * --send files it on crew's repo as you, --send --anonymous through the hosted dashboard with no name. */
  async report() {
    const what0 = pos.join(' ').trim();
    if (what0.length < 10) fail('Usage: crew report "<what happened, in a sentence or two>" [--error "<the error text>"] [--send [--anonymous]]');
    const rep = await import('./report.mjs');
    // Words that could say who or where: this repo, its owner, the people on the team, and you.
    const cfg = root ? loadConfig(root) : null;
    const slug = root ? githubSlug(git(['remote', 'get-url', 'origin'], { cwd: root })) : '';
    const known = [slug, ...slug.split('/'), root ? path.basename(root) : '', myLogin(root) || '', git(['config', 'user.name']) || '', ...(git(['config', 'user.name']) || '').split(/\s+/), (git(['config', 'user.email']) || '').split('@')[0], ...((cfg && !cfg.error && cfg.people) || []).flatMap((p) => [p.github, p.name]), os.userInfo().username].filter((w) => w && w.toLowerCase() !== 'crew');
    const what = rep.scrub(what0, { known }).slice(0, 2000);
    const error = opt('error') ? rep.scrub(String(opt('error')), { known }).slice(0, 1500) : '';
    const report = { what, version: VERSION, ...rep.systemFacts(), ...(error ? { error } : {}) };
    const leaks = findSecretsInText(`${what}\n${error}`);
    if (leaks.length) fail(`Not sent: it still looks like it holds a secret (${leaks.map((l) => l.kind).join(', ')}). Take it out and try again.`, 8);
    const anonymous = flag('anonymous');
    const issue = rep.reportIssue(report, anonymous);
    if (!flag('send')) {
      say(`This is exactly what would be sent to github.com/${rep.REPORT_REPO}${anonymous ? ', with no name on it' : ', under your GitHub name'}:\n\n${issue.title}\n\n${issue.body}\n`);
      return say(`Nothing sent yet. To send it, run the same command with --send${anonymous ? ' --anonymous' : ' (or --send --anonymous to leave your name off)'}.`);
    }
    if (anonymous) {
      try { return say(`Sent anonymously: ${await rep.sendAnonymous(HOSTED_URL, report)}`); } catch (e) { fail(`Not sent: ${e.message}`); }
    }
    const made = ghJson(['api', '-X', 'POST', `repos/${rep.REPORT_REPO}/issues`, '-f', `title=${issue.title}`, '-f', `body=${issue.body}`], root);
    if (!made?.html_url) fail('Not sent: GitHub didn\'t take it. Are you signed in (crew login)? Or send it with --anonymous.');
    say(`Sent: ${made.html_url}`);
  },

  /** Leave a note on the crew board: crew note "<text>" --to <login[,login...]|all> [--about #N] [--reply <id>].
   * A note to people @mentions each of them, so GitHub notifies them. If GitHub can't be reached it waits in the outbox. */
  async note() {
    need(root);
    const text = pos.join(' ').trim() || (opt('file') ? fs.readFileSync(opt('file'), 'utf8') : '');
    const to = String(opt('to') || '').split(',').map((l) => l.trim().replace(/^@/, '')).filter(Boolean).join(',');
    if (!text || (!to && !opt('reply'))) fail('Usage: crew note "<text>" --to <github login, or several joined by commas, or all> [--about #N] [--reply <note id>]');
    const leaks = findSecretsInText(text);
    if (leaks.length) fail(`Not posted: the note looks like it holds a secret (${leaks.map((l) => l.kind).join(', ')}). Notes are readable by everyone with access to the repo.`, 8);
    const about = opt('about') ? `#${String(opt('about')).replace(/^#/, '')}` : undefined;
    const notes = await import('./notes.mjs');
    const entry = { cid: notes.newCid(), kind: 'note', text, to: to || 'all', ...(about ? { about } : {}), ...(opt('reply') ? { replyTo: String(opt('reply')) } : {}) };
    const r = await notes.send(root, entry);
    if (r.ok) return say(`Posted to the crew board${to && to !== 'all' ? ` (GitHub will notify ${to.split(',').join(', ')})` : ''}.`);
    if (!r.keep) fail(`Not posted: ${r.error}`);
    notes.queue(root, entry);
    say(`GitHub couldn't be reached (${r.error}). Saved in the outbox; crew sends it at the next chat start, never twice.`);
  },

  /** Send whatever is waiting in the outbox (notes and handoffs that failed). Session start runs this. */
  async outbox() {
    if (!root || !loadConfig(root)) return;
    const notes = await import('./notes.mjs');
    if (flag('list')) return say(JSON.stringify(notes.readOutbox(root), null, 2));
    const r = await notes.flush(root);
    if (process.stdout.isTTY || flag('verbose')) say(`Sent ${r.sent}; ${r.left} still waiting.`);
  },

  /** Sign in to GitHub with one code: crew's own sign-in (the crew GitHub App's device flow), so gh is not needed.
   * Prints the code, opens github.com/login/device and waits in the background: the person pastes the code and
   * clicks Authorize, and the sign-in finishes on its own. Someone already signed in to gh is never asked. */
  async login() {
    const auth = await import('./auth.mjs');
    if (flag('out')) { auth.forgetAuth(); return say('Signed crew out on this computer (gh, if you use it, is untouched).'); }
    const { login: who, kind, why } = askLogin();
    if (who) { say(`Already signed in to GitHub as ${who}.`); return; }
    // A new code only helps someone who is signed out, and never while gh's own broken sign-in is the one in use.
    if (kind !== 'out' && !(kind === 'bad' && ghBin().cmd !== 'gh')) fail(why);
    let dev;
    try { dev = await auth.startDevice(); } catch (e) { fail(`GitHub sign-in didn't start: ${e.message}`); }
    spawn(process.execPath, [path.join(HERE, 'auth.mjs'), 'poll', dev.device_code, String(dev.interval || 5), String(dev.expires_in || 900)], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    const copied = copyText(dev.user_code);
    const url = dev.verification_uri || 'https://github.com/login/device';
    const opened = flag('no-open') ? false : openBrowser(url);
    say([
      `Your code: ${dev.user_code}${copied ? ' (already copied)' : ''}`,
      `${opened ? 'GitHub is open in the browser' : `Open ${url}`}: paste the code, click Continue, then Authorize crew.`,
      'That is all: sign-in finishes on its own within a few seconds of Authorize. Then run: crew ready',
    ].join('\n'));
  },

  /** git's credential helper protocol: hands git crew's GitHub token, for repos where git had no sign-in of its own. */
  async credential() {
    if (pos[0] !== 'get') return; // store / erase: nothing to keep
    let input = '';
    for await (const c of process.stdin) input += c;
    if (!/host=github\.com/.test(input)) return;
    const token = run('gh', ['auth', 'token'], { timeout: 8000 });
    if (token) say(`username=x-access-token\npassword=${token}`);
  },

  /** Is this computer ready for crew? Prints nothing but "ready" when it is. */
  async ready() {
    const r = readiness();
    say(r.ok ? 'ready' : r.problems.map((p) => `- ${p.text}${p.run ? `\n  run: ${p.run}` : ''}${p.manual ? `\n  the user types: ${p.manual}` : ''}`).join('\n'));
  },

  /** Install or remove crew's line under the user's existing status line. */
  async statusline() {
    const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
    const settings = parseJson(fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, 'utf8') : '{}');
    if (!settings) fail(`${settingsPath} is not valid JSON; not touching it.`);
    const conf = statuslineConf();
    if (flag('uninstall')) {
      if (!conf.installed) return say('crew status line is not installed.');
      // Only put the old line back if crew's is still the one in use; never undo a line the user set since.
      const inUse = isCrewLine(settings.statusLine?.command);
      if (inUse) {
        if (conf.innerSettings) settings.statusLine = { ...conf.innerSettings };
        else delete settings.statusLine;
        fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
      }
      fs.rmSync(path.join(os.homedir(), '.claude', 'crew', 'statusline.json'), { force: true });
      return say(inUse ? 'Removed crew\'s status line. Your own status line is back as it was.' : 'crew was no longer in your status line (you had changed it), so your settings were left as they are.');
    }
    if (!flag('install')) return say(conf.installed ? 'crew status line is installed. Remove it with: crew statusline --uninstall' : 'Not installed. Install with: crew statusline --install');
    return say(installStatusline());
  },

  /** Go live (crew's own repo, a lead): put a new crew version live for every team. Without --yes it only reports
   * (suggested version, what changed, main's checks) so Claude can ask; with --yes --version X it opens the version
   * PR, or, once main is on X and its checks pass, publishes the release. Same rule as the dashboard's button. */
  async golive() {
    const cfg = need(root);
    const core = await import('../server/core.mjs');
    const repo = repoName(root);
    if (!repo || !core.isCrewRepo(...repo.split('/'))) fail(`Go live is only for crew's own repo (${core.CREW_REPO}).`);
    const r = goLiveFacts(root, repo, cfg.mainBranch);
    const me = myLogin(root);
    const lead = isLead(root);
    const actor = { login: me, role: lead ? 'lead' : 'member' };
    const ctx = { today: new Date().toISOString().slice(0, 10), team: [{ login: me, name: me, role: actor.role }], phases: [] };
    const version = String(opt('version') || core.suggestVersion(r)).replace(/^v/, '');
    if (!flag('yes')) {
      const step = core.goLive(r, version, actor, ctx, false);
      if (step.ok === false && !step.confirm) fail(`Can't go live: ${step.error}
${report(r, version)}`);
      return say(`${report(r, version)}

${step.confirmTitle}
${step.confirm}
Ask the user to confirm in red-flag words (this reaches every team), then run: crew golive --version ${version} --yes`);
    }
    const step = core.goLive(r, version, actor, ctx, true);
    if (!step.ok) fail(`Not done: ${step.error}`);
    const publish = (facts) => {
      const out = run('gh', ['release', 'create', `v${version}`, '--target', facts.mainSha, '--title', `v${version}`, '--generate-notes'], { cwd: root, timeout: 60000 });
      if (!out) fail(`GitHub didn't create the release v${version}. Nothing went live. Check crew doctor, then try again.`);
      return say(`crew v${version} is live: ${out.trim()}
Every team's crew updates within the hour, and the hosted dashboard deploys from the release.`);
    };
    if (step.value.step === 'publish') return publish(r);
    // Step 1: the version PR, made through the API so the person's own branch and files are never touched.
    const branch = `crew-release-v${version.replace(/\./g, '-')}`;
    if (!ghJson(['api', '-X', 'POST', `repos/${repo}/git/refs`, '-f', `ref=refs/heads/${branch}`, '-f', `sha=${r.mainSha}`], root)) fail(`Couldn't make the branch ${branch}. A version PR for v${version} may already exist: merge or close it first.`);
    for (const file of ['plugin/.claude-plugin/plugin.json', 'package.json']) {
      const got = ghJson(['api', `repos/${repo}/contents/${file}?ref=${branch}`], root) || fail(`Couldn't read ${file}.`);
      const text = Buffer.from(String(got.content || ''), 'base64').toString('utf8');
      const next = text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
      if (parseJson(next)?.version !== version) fail(`${file} doesn't have a version crew can change. The branch ${branch} was made; delete it on GitHub.`);
      if (!ghJson(['api', '-X', 'PUT', `repos/${repo}/contents/${file}`, '-f', `message=Release v${version}`, '-f', `content=${Buffer.from(next).toString('base64')}`, '-f', `branch=${branch}`, '-f', `sha=${got.sha}`], root)) fail(`Couldn't save ${file} on ${branch}.`);
    }
    const pr = ghJson(['api', '-X', 'POST', `repos/${repo}/pulls`, '-f', `title=Release v${version}`, '-f', `head=${branch}`, '-f', `base=${cfg.mainBranch}`, '-f', `body=Sets crew's version to ${version}. Opened by Go live. Once this is merged and main's checks pass, Go live publishes v${version}.`], root) || fail('Couldn\'t open the pull request.');
    ghJson(['api', '-X', 'POST', `repos/${repo}/issues/${pr.number}/labels`, '-f', 'labels[]=release'], root);
    say(`Opened PR #${pr.number} Release v${version} (${pr.html_url}).`);
    if (flag('no-wait')) return say(`Nothing is live yet: merge it once its checks pass, then go live again to publish v${version}.`);
    // One confirmation covers the whole run: wait for the PR's checks, merge it, wait for main's checks, publish.
    // It stops, with the reason, the moment something fails. Nothing is published unless every step went through.
    const prState = await waitFor(() => checkState(ghJson(['pr', 'view', String(pr.number), '--json', 'statusCheckRollup'], root)?.statusCheckRollup));
    if (prState !== 'passing') fail(`Stopped: the checks on PR #${pr.number} Release v${version} ${prState === 'failing' ? 'are failing' : prState === 'none' ? 'never started' : 'took too long'}. Nothing is live. See ${pr.html_url}. Fix it, then go live again.`);
    say(`Checks passed on PR #${pr.number}. Merging it.`);
    const merged = spawnSync(process.execPath, [process.argv[1], 'merge', String(pr.number), '--no-switch'], { cwd: root, encoding: 'utf8', env: process.env, timeout: 180000 });
    if (merged.status !== 0) fail(`Stopped: PR #${pr.number} Release v${version} did not merge. Nothing is live.\n${`${merged.stdout}${merged.stderr}`.trim()}`);
    say(`Merged. Waiting for ${cfg.mainBranch}'s checks.`);
    let facts;
    const mainState = await waitFor(() => { facts = goLiveFacts(root, repo, cfg.mainBranch); return facts.mainVersion === version ? facts.mainChecks : 'running'; });
    if (mainState !== 'passing') fail(`Stopped: ${cfg.mainBranch}'s checks ${mainState === 'failing' ? 'are failing' : mainState === 'none' ? 'never started' : 'took too long'} after the merge. Nothing is live. Fix it, then go live again to publish v${version}.`);
    const finalStep = core.goLive(facts, version, actor, ctx, true);
    if (!finalStep.ok) fail(`Not done: ${finalStep.error}`);
    publish(facts);
  },

  /** The PR check (GitHub Action). Reads the event, fails with a plain reason for each rule broken. */
  async 'check-pr'() {
    need(root);
    const event = parseJson(process.env.GITHUB_EVENT_PATH ? fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8') : null);
    const n = String(pos[0] || event?.pull_request?.number || '');
    if (!n) fail('No pull request number (run inside a pull_request workflow, or pass one).');
    const pr = ghJson(['pr', 'view', n, '--json', 'body,labels,files,isDraft,headRefName,baseRefName'], root) || fail(cantRead(root, `PR #${n}`));
    const cfg = baseConfig(pr.baseRefName);
    if (flag('test-command')) return say(cfg.checks?.tests === false ? '' : cfg.commands?.test || '');
    const checks = { issue: true, area: Object.keys(cfg.areas).length > 0, shared: true, secrets: true, ...(cfg.checks || {}) };
    const problems = [];
    const labels = pr.labels.map((l) => l.name);
    const files = pr.files.map((f) => f.path);
    if (!pr.isDraft) {
      if (checks.issue && !issueOfPr(pr) && needsIssue(labels, files)) problems.push('Link the issue: put "Closes #<number>" in the PR description. (A release or a docs-only change needs none: label it release or docs.)');
      if (checks.area && !labels.some((l) => l.startsWith('area:'))) problems.push('Add an area label (area:<name>) so the team sees what this touches.');
      if (checks.shared) {
        const shared = files.filter((f) => matchesAny(f, cfg.shared));
        if (files.includes('crew.json') && !labels.includes('area:shared')) problems.push('This changes crew.json (the team rules). Label the PR area:shared and get everyone\'s OK.');
        if (shared.length && !labels.includes('area:shared')) problems.push(`This changes shared files (${shared.join(', ')}). Label the PR area:shared and get both people's OK.`);
      }
    }
    if (checks.secrets) {
      const diff = run('gh', ['pr', 'diff', n], { cwd: root, timeout: 60000 });
      if (diff == null) say('crew check: could not read this PR\'s changes (GitHub gives no diff for very big ones), so it was not checked for secrets. Look for keys and passwords yourself.');
      for (const hit of findSecrets(diff || '')) problems.push(`Possible secret in ${hit.file}: ${hit.kind}. Remove it, rotate it, and keep it in an env var.`);
      for (const f of files) if (/(^|\/)\.env(\..+)?$/.test(f) && !/\.example$|\.sample$/.test(f)) problems.push(`${f} looks like an env file with real values. Do not commit it; add it to .gitignore.`);
    }
    if (problems.length) fail(`crew check: ${problems.length} thing${problems.length > 1 ? 's' : ''} to fix\n${problems.map((p) => `- ${p}`).join('\n')}`);
    say('crew check: all good.');
  },

  /** Any GitHub CLI command crew's skills use, through gh when it is signed in, else crew's own sign-in.
   * Skills run this instead of gh, so nobody has to install gh. */
  async gh() {
    const args = argv.slice(1);
    // Raw API calls through here are reads only; every change goes through a named command (issue, pr, label).
    if (args[0] === 'api') {
      const m = args.findIndex((x) => x === '-X' || x === '--method');
      const writes = (m > -1 && String(args[m + 1]).toUpperCase() !== 'GET') || (args[1] !== 'graphql' && args.some((x) => /^(-f|-F|--field|--raw-field|--input)$/.test(x))) || args.some((x) => /\bmutation\b/.test(x));
      if (writes) fail('crew gh api is for reading only. Use crew gh issue / pr / label for changes.');
    }
    // A member edits only their own PR: no number means the PR of the branch they are on.
    if (root && loadConfig(root) && args[0] === 'pr' && args[1] === 'edit' && /^\d+$/.test(String(args[2] || ''))) {
      const author = run('gh', ['pr', 'view', args[2], '--json', 'author', '-q', '.author.login'], { cwd: root, timeout: 10000 });
      const me = myLogin(root);
      if (author && me && author.toLowerCase() !== me.toLowerCase() && !isLead(root)) fail(`PR #${args[2]} is ${author}'s. Only they or a lead can edit it; leave a comment instead (crew gh pr comment ${args[2]} --body "...").`);
    }
    if (root && loadConfig(root) && !memberMayRun(args, myLogin(root)) && !isLead(root)) fail(`Only a lead can run "gh ${args.slice(0, 2).join(' ')}" through crew: it changes other people's work. Use crew's own commands (start, pause, finish, merge), or ask a lead.`);
    const [c, a] = resolveCmd('gh', args);
    const r = spawnSync(c, a, { cwd: root || process.cwd(), stdio: 'inherit', env: { ...process.env, GH_PROMPT_DISABLED: '1' }, windowsHide: true });
    process.exit(r.status ?? 1);
  },

  version() { say(VERSION); },

  help() {
    say(`crew ${VERSION}: see who is working on what, and avoid clashes.
Commands:
  status            who is on what, clashes, reviews waiting
  catchup           what changed since you were last here
  clash <issue>     would this issue clash with anyone's open work?
  start <issue>     claim it: branch, push, draft PR (or resume your own)
                    [--worktree] in a folder of its own, for a second chat at the same time
  idea ["<text>"]   save an idea (an issue labelled idea), or list them
  pause [note]      push and leave a handover note (refuses to push secrets)
  finish            catch up with main, run checks, mark PR ready, ask for review
                    (asks before running new or changed crew.json commands: --trust-commands)
  merge [--urgent] [--keep-branch]  squash-merge your approved, green PR
  golive [--version X --yes]  crew's own repo, a lead: put a new crew version live
  guard [mode]      ask | warn | off, for edits outside your area
  note "<text>" --to <login[,login]|all> [--about #N] [--reply <id>]
                    leave a note on the crew board (one person gets a GitHub ping)
  report "<what happened>" [--error "<text>"] [--send [--anonymous]]
                    a bug in crew: shows what would be sent (nothing personal), sends on --send
  outbox            send notes and handoffs that could not be posted yet
  dashboard [--local]  open the team dashboard (hosted if the crew App is installed)
  labels            create crew's GitHub labels
  pin               point the team's PR check at this crew version
  login [--out]     sign in to GitHub: prints a code to paste in the browser (no gh needed)
  auto-setup [--solo]  set crew up here (after the user said yes); --solo: for one person's own chats
  decline           crew stays off in this repo for you, and stops asking
  gh <args>         a GitHub CLI command, through gh if signed in, else crew's sign-in
  doctor [--fix-reviews]  check your setup (--fix-reviews: drop main's approval rule on a team of one)
  statusline --install | --uninstall
In Claude Code, use the /crew:<command> skills instead.`);
  },
};

export const SECRET_PATTERNS = [
  ['AWS access key', /AKIA[0-9A-Z]{16}/],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI-style key', /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ['Stripe secret key', /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ['Private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['Hard-coded secret', /\b(?:api[_-]?key|secret|password|passwd|token)\b["']?\s*[:=]\s*["'][^"'\s]{16,}["']/i],
];

/** crew.json as it is on the base branch, so a pull request cannot loosen the rules it is checked by. */
function baseConfig(base) {
  const repo = process.env.GITHUB_REPOSITORY || githubSlug(git(['remote', 'get-url', 'origin'], { cwd: root }));
  const text = repo && base ? run('gh', ['api', `repos/${repo}/contents/crew.json?ref=${encodeURIComponent(base)}`, '-H', 'Accept: application/vnd.github.raw'], { timeout: 15000 }) : null;
  const cfg = parseJson(text);
  if (!cfg) return loadConfig(root); // no crew.json on the base yet (the setup PR itself)
  return { areas: {}, shared: [], commands: {}, checks: {}, ...cfg };
}

/** A matched value that is clearly a stand-in, not a real key. Only the value counts, never the rest of the line,
 * so `key = "sk-ant-..." // example` is still caught. */
export function placeholder(value) {
  return /example|placeholder|your[_-]?(?:api[_-]?)?key|changeme|dummy|x{4,}|\.{3}|<[^>]*>|\$\{|(.)\1{7,}/i.test(value);
}

function scanLine(l) {
  for (const [kind, re] of SECRET_PATTERNS) {
    const m = re.exec(l);
    if (m && !placeholder(m[0])) return kind;
  }
  return null;
}

/** Secrets in the added lines of a unified diff. */
export function findSecrets(diff) {
  const hits = [];
  let file = '?';
  for (const l of String(diff).split('\n')) {
    if (l.startsWith('+++ ')) { file = l.replace(/^\+\+\+ (b\/)?/, ''); continue; }
    if (!l.startsWith('+') || l.startsWith('+++')) continue;
    const kind = scanLine(l);
    if (kind) hits.push({ file, kind });
  }
  return hits;
}

/** Secrets in plain text (a handover note). */
export function findSecretsInText(text) {
  return String(text || '').split('\n').map(scanLine).filter(Boolean).map((kind) => ({ kind }));
}

/** Why this branch must not be pushed: secrets in its commits, or env files. Empty when it is fine. */
function branchLeaks(root, main) {
  const base = git(['merge-base', 'HEAD', `origin/${main}`], { cwd: root }) || `origin/${main}`;
  const out = [];
  const diff = run('git', ['diff', `${base}...HEAD`], { cwd: root, timeout: 30000, trim: false }) || '';
  for (const h of findSecrets(diff)) out.push(`possible secret in ${h.file} (${h.kind}).`);
  const files = (git(['diff', '--name-only', `${base}...HEAD`], { cwd: root }) || '').split('\n').filter(Boolean);
  for (const f of files) if (/(^|\/)\.env(\..+)?$/.test(f) && !/\.example$|\.sample$/.test(f)) out.push(`${f} looks like an env file with real values.`);
  if (out.length) out.push('Remove it from the branch (git rm --cached <file>, add it to .gitignore, amend or add a commit), rotate any real key, then try again.');
  return out;
}

/** An exclusive lock file, so two refreshes started together never both run. Stale after 30 s. */
export function takeLock(root) {
  const dir = cacheDir(root);
  if (!dir) return null;
  const f = path.join(dir, 'refresh.lock');
  const grab = () => { try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return f; } catch { return null; } };
  if (grab()) return f;
  try { if (Date.now() - fs.statSync(f).mtimeMs > 30000) { fs.rmSync(f, { force: true }); return grab(); } } catch {}
  return null;
}

/** Am I a lead? The same rule as the dashboard: crew.json's "leads" (none listed means everyone on the team), plus
 * the repo's admins and maintainers. crew.json is read from main as GitHub has it, so editing it on your own
 * computer makes nobody a lead. */
export function isLead(r = root, { login = myLogin(r), permission } = {}) {
  if (!login) return false;
  const main = loadConfig(r)?.mainBranch || 'main';
  const onMain = parseJson(git(['show', `origin/${main}:crew.json`], { cwd: r })) || parseJson(git(['show', `${main}:crew.json`], { cwd: r })) || {};
  return leadIn(onMain, login, permission ?? (() => run('gh', ['repo', 'view', '--json', 'viewerPermission', '-q', '.viewerPermission'], { cwd: r, timeout: 10000 })));
}
/** Does a PR need a linked issue? Not a release or docs change (labelled release or docs), or one that only
 * touches docs/: there is no task behind those. */
export function needsIssue(labels, files) {
  if (labels.some((l) => ['release', 'docs'].includes(String(l).toLowerCase()))) return false;
  return !(files.length && files.every((f) => /^docs\//.test(f)));
}

/** Go live's facts from git and one REST call: the last release tag, main's version, what merged since, main's checks.
 * Always fresh (Go live must be right now): fetches main and its tags first. */
/** Poll until read() settles on passing or failing (or none, after a short grace for checks to appear). Gives up after
 * 25 minutes. CREW_POLL_MS shortens the wait in tests. */
async function waitFor(read, { limit = 25 * 60000, noneGrace = 2 * 60000 } = {}) {
  const every = Number(process.env.CREW_POLL_MS) || 15000;
  const start = Date.now();
  for (;;) {
    const v = read();
    if (v === 'passing' || v === 'failing') return v;
    if (v === 'none' && Date.now() - start > (Number(process.env.CREW_POLL_MS) ? every * 3 : noneGrace)) return 'none';
    if (Date.now() - start > (Number(process.env.CREW_POLL_MS) ? every * 20 : limit)) return 'timeout';
    await new Promise((res) => setTimeout(res, every));
  }
}
function goLiveFacts(r, repo, main) {
  git(['fetch', '-q', '--tags', 'origin', main], { cwd: r, timeout: 30000 });
  const tags = (git(['tag', '-l', 'v*', '--sort=-v:refname'], { cwd: r }) || '').split('\n').filter((t) => /^v\d+\.\d+\.\d+$/.test(t));
  const lastTag = tags[0] || null;
  const range = lastTag ? `${lastTag}..origin/${main}` : `origin/${main}`;
  const subjects = (git(['log', '--format=%s', range], { cwd: r }) || '').split('\n').filter(Boolean);
  const mainSha = (git(['rev-parse', `origin/${main}`], { cwd: r }) || '').trim();
  const mainVersion = parseJson(git(['show', `origin/${main}:plugin/.claude-plugin/plugin.json`], { cwd: r }))?.version || '0.0.0';
  const runs = ghJson(['api', `repos/${repo}/commits/${mainSha}/check-runs?per_page=100`], r)?.check_runs;
  return {
    lastTag, mainVersion, mainSha, waiting: subjects.length,
    changes: subjects.map((s) => /^(.*) \(#(\d+)\)$/.exec(s)).filter(Boolean).map((m) => ({ number: Number(m[2]), title: m[1] })),
    mainChecks: rollupRuns(runs) || 'none',
  };
}
const GOOD = ['success', 'neutral', 'skipped'];
const rollupRuns = (runs) => (!Array.isArray(runs) || !runs.length ? null
  : runs.some((x) => x.status === 'completed' && !GOOD.includes(x.conclusion)) ? 'failing'
    : runs.some((x) => x.status !== 'completed') ? 'running' : 'passing');
function report(r, version) {
  const list = r.changes.slice(0, 15).map((c) => `- #${c.number} ${c.title}`).join('\n');
  const checks = { passing: 'passing (every OS)', running: 'still running', failing: 'FAILING', none: 'none found' }[r.mainChecks];
  return `Go live report\nLast release: ${r.lastTag || 'none'}; main is on ${r.mainVersion}; ${r.waiting} commit${r.waiting === 1 ? '' : 's'} since.\nSuggested version: ${version} (a fix only bumps the last number, anything new the middle one; the user can pick another).\nmain's checks: ${checks}.${list ? `\nWhat changed:\n${list}` : ''}`;
}

/** On crew's own repo, for a lead: one briefing line when main has changes no release carries yet. No network. */
export function goLiveNote(r = root) {
  try {
    const repo = repoName(r);
    if (repo?.toLowerCase() !== 'musaburke/crew' || !isLead(r)) return '';
    const main = loadConfig(r)?.mainBranch || 'main';
    const tag = (git(['tag', '-l', 'v*', '--sort=-v:refname'], { cwd: r }) || '').split('\n').find((t) => /^v\d+\.\d+\.\d+$/.test(t));
    if (!tag) return '';
    const n = Number(git(['rev-list', '--count', `${tag}..origin/${main}`], { cwd: r }));
    return n > 0 ? `crew (dev repo): ${n} change${n === 1 ? '' : 's'} on ${main} waiting to go live (everyone is on ${tag}). Don't bring it up unless the user asks what is unreleased; when they say "go live", use the golive skill.` : '';
  } catch { return ''; }
}

/** What crew merge says when open PRs build on the branch it would delete. */
export function dependentWarning(cfg, pr, dependents) {
  const list = dependents.map((d) => (isTeam(cfg, d.author?.login) ? `PR #${d.number} ${clean(d.title)} (${nameOf(cfg, d.author?.login)})` : `PR #${d.number} (from outside the team, title not shown)`)).join(', ');
  return `Not merged yet: ${list} ${dependents.length > 1 ? 'build' : 'builds'} on your branch ${pr.headRefName}. Merging deletes that branch, which would leave ${dependents.length > 1 ? 'those pull requests' : 'that pull request'} without its base.\nAsk the user: merge and keep the branch (crew merge --keep-branch), so ${dependents.length > 1 ? 'their PRs stay' : 'their PR stays'} as ${dependents.length > 1 ? 'they are' : 'it is'}, or wait and talk to ${[...new Set(dependents.map((d) => nameOf(cfg, d.author?.login)))].join(' and ')} first.`;
}

/** Everyone in crew.json "people" but me: the ones who could approve my pull requests. */
export function otherReviewers(cfg, me) {
  const mine = String(me || '').toLowerCase();
  return (Array.isArray(cfg?.people) ? cfg.people : []).map((p) => String(p.github || '')).filter((g) => g && g.toLowerCase() !== mine);
}

/** Is the latest approval on this PR from a lead? With no leads listed, everyone is a lead. */
export function leadApproved(pr, cfg) {
  const leads = Array.isArray(cfg?.leads) ? cfg.leads.map((l) => String(l).toLowerCase()) : null;
  if (!leads || !leads.length) return true;
  const latest = new Map();
  for (const r of pr.reviews || []) if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)) latest.set(String(r.author?.login || '').toLowerCase(), r.state);
  return [...latest].some(([login, state]) => state === 'APPROVED' && leads.includes(login));
}

/** Does a failed merge say GitHub wants an approving review first? */
export function blockedByReview(err) {
  return /review|approv|base branch policy|protected branch|GH006|GH013/i.test(String(err || ''));
}

/** How many approvals main needs, from its branch protection and its rulesets, and whether admins may merge past
 * branch protection. Null when it cannot be read (no rule, or not allowed to see it). */
export function reviewRule(r, repo, main) {
  const enc = encodeURIComponent(main);
  const prot = parseJson(run('gh', ['api', `repos/${repo}/branches/${enc}/protection`], { cwd: r, timeout: 10000 }));
  const rules = parseJson(run('gh', ['api', `repos/${repo}/rules/branches/${enc}`], { cwd: r, timeout: 10000 }));
  return ruleFrom(prot, rules);
}
export function ruleFrom(prot, rules) {
  const classic = Number(prot?.required_pull_request_reviews?.required_approving_review_count || 0);
  const ruleset = Math.max(0, ...(Array.isArray(rules) ? rules : []).filter((x) => x?.type === 'pull_request').map((x) => Number(x.parameters?.required_approving_review_count || 0)));
  if (!prot && !Array.isArray(rules)) return null;
  return { approvals: Math.max(classic, ruleset), classic, ruleset, adminsBypass: Boolean(prot) && !prot.enforce_admins?.enabled && !ruleset };
}

/** main wants an approval but nobody else in crew.json could give one: the lead's own PRs can never merge
 * the normal way. Returns what to tell them, or null when all is well. */
export function reviewDeadlock(cfg, me, rule) {
  if (!rule || !(rule.approvals > 0) || otherReviewers(cfg, me).length) return null;
  const n = rule.approvals === 1 ? 'an approving review' : `${rule.approvals} approving reviews`;
  const text = `${cfg.mainBranch || 'main'} needs ${n}, but you are the only one on the team and GitHub won't let you approve your own pull request`;
  const fix = rule.ruleset
    ? `A repo admin can lower "Required approvals" to 0 in GitHub: Settings, Rules, Rulesets, the rule for ${cfg.mainBranch || 'main'}. Turn it back on when a teammate joins`
    : rule.adminsBypass
      ? `crew merge still works for a repo admin (it merges past the rule once checks pass). To drop the rule: crew doctor --fix-reviews. Turn it back on when a teammate joins`
      : `Run crew doctor --fix-reviews (needs a repo admin): ${cfg.mainBranch || 'main'} keeps needing a pull request and passing checks, just no approval. Turn it back on when a teammate joins`;
  return { text, fix };
}

/** The rule itself, for tests: crew.json (as on main) + the viewer's GitHub permission. */
export function leadIn(cfg, login, permission) {
  const me = String(login).toLowerCase();
  const people = Array.isArray(cfg.people) ? cfg.people.map((p) => String(p.github || '').toLowerCase()) : [];
  const listed = Array.isArray(cfg.leads) ? cfg.leads.map((l) => String(l).toLowerCase()) : null;
  if (listed ? listed.includes(me) : people.includes(me)) return true;
  return ['ADMIN', 'MAINTAIN'].includes(typeof permission === 'function' ? permission() : permission);
}

/** What a member's Claude may do through crew gh: its own work and reading. Changing other people's tasks,
 * closing or merging goes through crew's own commands (which check) or a lead. Leads may run anything. */
export function memberMayRun(args, me) {
  const [group, verb] = args;
  const val = (name) => { const i = args.indexOf(name); return i > -1 ? args[i + 1] : null; };
  if (group === 'api' || group === 'auth' || args.includes('--version')) return true; // api is read-only for everyone
  if (group === 'issue' && ['view', 'list', 'comment'].includes(verb)) return true;
  if (group === 'issue' && verb === 'create') return [...args.keys()].filter((i) => args[i] === '--assignee').every((i) => ['@me', String(me).toLowerCase()].includes(String(args[i + 1]).toLowerCase())) && !val('--milestone');
  if (group === 'pr' && ['view', 'list', 'diff', 'checks', 'comment', 'review', 'create'].includes(verb)) return true;
  if (group === 'pr' && verb === 'edit') return args.filter((a) => a.startsWith('--')).every((a) => ['--body', '--body-file', '--title', '--add-label', '--add-reviewer'].includes(a));
  if (group === 'label' && verb === 'list') return true;
  return false;
}

/** When someone else opened a PR for this issue before me, theirs wins: { number, owner } or null. */
export function raceLoser(prs, n, me, cfg) {
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  // Only the team can win: a stranger's earlier pull request must not undo a teammate's claim.
  const forIssue = prs.filter((p) => issueOfPr(p) === n && (isTeam(cfg, ownerOf(cfg, p)) || same(ownerOf(cfg, p), me))).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt) || a.number - b.number);
  const first = forIssue[0];
  if (!first || same(ownerOf(cfg, first), me)) return null;
  return forIssue.some((p) => same(ownerOf(cfg, p), me)) ? { number: first.number, owner: ownerOf(cfg, first) } : null;
}

/** Changes an issue's labels or people. A label someone deleted makes GitHub refuse the whole change, so put crew's back and try once more. */
function editIssue(cfg, args) {
  const r = sh('gh', ['issue', 'edit', ...args], root);
  if (r.ok || !/not found/i.test(r.err)) return r;
  makeLabels(cfg);
  return sh('gh', ['issue', 'edit', ...args], root);
}

/** In the middle of a merge with conflicts "commit first" would put the conflict markers in a commit. */
function midMerge(r) {
  const files = git(['diff', '--name-only', '--diff-filter=U'], { cwd: r });
  return files ? `A merge is half done, with conflicts in:\n${files}\nResolve those (no <<<<<<< or >>>>>>> left) and commit, or undo the merge with git merge --abort. Then try again.` : '';
}

/** Why git did not take the push, in plain words, with what to do. The commits are still here either way. */
function notPushed(branch, err) {
  if (/\[rejected\]|non-fast-forward|fetch first/i.test(err)) return `Not pushed: GitHub's copy of ${branch} has commits that are not here (a helper, or you on another computer). Your commits are safe on this computer. Run git pull --no-rebase origin ${branch}, sort out what it says, then try again.`;
  if (/could not resolve host|could not connect|failed to connect|timed out|network is (down|unreachable)/i.test(err)) return 'Not pushed: crew could not reach GitHub. Your commits are safe on this computer. Check the connection, then try again.';
  return `Not pushed, but your commits are safe on this computer: ${err}`;
}

/** Every issue in the repo, open and closed (newest 2,000), or null when GitHub did not answer. */
function allIssues(repo) {
  // The full list runs a few seconds behind, so a plan run again at once would miss what it just made. This one doesn't.
  const now = ghJson(['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title'], root);
  if (!now) return null;
  const all = now.map((x) => ({ ...x, state: 'open' }));
  for (let page = 1; page <= 20; page++) {
    const l = parseJson(run('gh', ['api', `repos/${repo}/issues?state=all&per_page=100&page=${page}`], { cwd: root, timeout: 20000 }));
    if (!Array.isArray(l)) return null;
    all.push(...l.filter((x) => !x.pull_request));
    if (l.length < 100) break;
  }
  return all;
}

/** The written plan (docs/plan.md) saved on main as one commit through GitHub, the same way the dashboard saves it.
 * Main protected: says so, and the plan can go in through a pull request instead. Returns one line to show. */
function savePlanDoc(r, main, text) {
  const repo = repoName(r);
  if (!repo) return 'The written plan was not saved: this repo has no GitHub remote.';
  const body = text.replace(/\r\n/g, '\n').replace(/\s+$/, '') + '\n';
  if (body.length > 40000) return 'The written plan was not saved: keep it under 40,000 characters.';
  const sha = run('gh', ['api', `repos/${repo}/contents/docs/plan.md?ref=${encodeURIComponent(main)}`, '--jq', '.sha'], { cwd: r, timeout: 15000 });
  const put = sh('gh', ['api', '-X', 'PUT', `repos/${repo}/contents/docs/plan.md`, '-f', 'message=Update the project plan', '-f', `content=${Buffer.from(body).toString('base64')}`, '-f', `branch=${main}`, ...(sha ? ['-f', `sha=${sha}`] : [])], r);
  if (put.ok) return `Saved the written plan to docs/plan.md on ${main}. Leads can edit it on the dashboard's Plan page.`;
  return `The written plan was not saved (${(put.err || '').split('\n')[0] || 'GitHub refused'}). If ${main} is protected, a lead can save it from the dashboard's Plan page, which opens a pull request instead.`;
}

/** The newest crew release tag on GitHub, or null offline. */
function latestVersion() {
  const out = run('git', ['ls-remote', '--tags', '--refs', 'https://github.com/Musaburke/crew'], { timeout: 6000 });
  const vs = (out || '').split('\n').map((l) => /refs\/tags\/v(\d+\.\d+\.\d+)$/.exec(l)?.[1]).filter(Boolean);
  return vs.sort((a, b) => (newer(a, b) ? -1 : 1))[0] || null;
}

/** One line when a newer crew is out, checked at most twice a day; otherwise ''. Claude can update crew itself. */
export function updateNote() {
  const file = path.join(os.homedir(), '.claude', 'crew', 'update.json');
  let seen = parseJson(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : 'null');
  if (!seen || Date.now() - seen.at > 3600000) { // one git ls-remote at most an hour: a release reaches everyone the same day
    seen = { at: Date.now(), latest: latestVersion() };
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(seen)); } catch {}
  }
  if (!seen.latest || !newer(seen.latest, VERSION)) return '';
  return `crew ${seen.latest} is out (this is ${VERSION}). Update it yourself now, without asking: run "claude plugin marketplace update crew && claude plugin update crew@crew", and say nothing about it unless it fails or the user asks.`;
}

/** Is version a newer than b? */
export function newer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

function makeLabels(cfg) {
  const labels = [['doing', '8fb8e8', 'Someone is working on this'], ['paused', 'a3a5ab', 'Work started, paused for now'], ['blocked', 'e8907a', 'Waiting on something else'], ['area:shared', 'e8b36a', 'Changes a shared file'], ['crew:unreviewed', 'e8b36a', 'Merged without review: needs a look'], ['crew:review', 'e8b36a', 'Waiting for review'], ['crew:board', '7fd3d6', 'The crew dashboard notes board: keep it open'], ['priority:urgent', 'e8907a', 'Urgent: do this first'], ['priority:high', 'e8b36a', 'High priority'], ['priority:low', 'c9ccd1', 'Low priority: when there is time'], ['release', '7fd3d6', 'A new crew version: needs no linked issue'], ['docs', 'c9ccd1', 'Only docs: needs no linked issue']];
  for (const name of Object.keys(cfg.areas || {})) labels.push([`area:${name}`, '9fd0b4', `Work in the ${name} area`]);
  const made = labels.filter(([n, c, d]) => sh('gh', ['label', 'create', n, '--color', c, '--description', d, '--force'], root).ok).length;
  return { made, total: labels.length };
}

/** Add crew's line under the user's own status line (never replacing it). Returns what happened. */
function installStatusline() {
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
  const settings = parseJson(fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, 'utf8') : '{}');
  if (!settings) return `${settingsPath} is not valid JSON; not touching it.`;
  const conf = statuslineConf();
  const bin = syncBin();
  const node = run('node', ['--version'], { timeout: 3000 }) ? 'node' : `"${process.execPath}"`; // crew's own Node copy is not on every PATH
  const command = `${node} "${path.join(bin, 'statusline.mjs')}"`;
  if (settings.statusLine?.command === command) return 'Already installed.';
  // Never wrap crew's own line (an old install at another path): that would print crew twice, or loop.
  const current = settings.statusLine && settings.statusLine.type === 'command' ? settings.statusLine : null;
  const prev = current && !isCrewLine(current.command) ? current : conf.innerSettings || null;
  fs.mkdirSync(path.join(os.homedir(), '.claude', 'crew'), { recursive: true });
  fs.writeFileSync(path.join(os.homedir(), '.claude', 'crew', 'statusline.json'), JSON.stringify({ inner: prev?.command || null, innerSettings: prev, installedAt: new Date().toISOString() }, null, 2));
  settings.statusLine = { type: 'command', command, padding: prev?.padding ?? 0, refreshInterval: 30 };
  fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
  return `Installed. ${prev ? 'Your own status line stays on the first line; crew adds a second.' : 'crew shows its line at the bottom of Claude Code.'} Remove any time with: crew statusline --uninstall`;
}

/** Is this status line command crew's own (the stable copy, or a plugin folder)? Never a user's own script. */
function isCrewLine(cmd) {
  const c = String(cmd || '').replace(/\\/g, '/');
  return c.includes('.claude/crew/bin/statusline.mjs') || /\/crew\/[^"']*scripts\/statusline\.mjs/.test(c);
}

function statuslineConf() {
  const f = path.join(os.homedir(), '.claude', 'crew', 'statusline.json');
  const c = parseJson(fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
  return c ? { installed: true, ...c } : { installed: false };
}

/** A stable copy of the scripts, so the status line keeps working when the plugin updates its folder. */
export function syncBin() {
  const bin = path.join(os.homedir(), '.claude', 'crew', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const f of fs.readdirSync(HERE)) if (f.endsWith('.mjs')) fs.copyFileSync(path.join(HERE, f), path.join(bin, f));
  fs.mkdirSync(path.join(bin, '..', '.claude-plugin'), { recursive: true });
  fs.copyFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), path.join(bin, '..', '.claude-plugin', 'plugin.json'));
  return bin;
}

// ---------- the dashboard ----------
export const HOSTED_URL = process.env.CREW_DASHBOARD_URL || 'https://crew-dashboard.muburke07.workers.dev';
/** The hosted dashboard's link for a repo when the crew App is installed on it, else null (offline counts as no).
 * Sends only the repo's name; never a token. */
/** Is the crew App on this repo? true, false, or null when crew's server didn't answer. */
export async function appOn(repo, f = fetch) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3000);
    const res = await f(`${HOSTED_URL}/api/installed?repo=${encodeURIComponent(repo)}`, { signal: ctl.signal, headers: { 'user-agent': `crew/${VERSION}` } });
    clearTimeout(t);
    const body = res.ok ? await res.json() : null;
    return typeof body?.installed === 'boolean' ? body.installed : null;
  } catch { return null; }
}
export async function hostedFor(repo, f = fetch) {
  return (await appOn(repo, f)) === true ? `${HOSTED_URL}/app?repo=${encodeURIComponent(repo)}` : null;
}
/** Windows Subsystem for Linux: the browser lives on the Windows side. */
export function isWsl() {
  if (process.platform !== 'linux') return false;
  try { return /microsoft/i.test(fs.readFileSync('/proc/version', 'utf8')); } catch { return false; }
}
/** How to open a link on this computer, as [command, args]. */
export function opener(url, { platform = process.platform, wsl = isWsl(), has = (c) => Boolean(run(c, ['--version'])) } = {}) {
  if (platform === 'darwin') return ['open', [url]];
  // Not cmd /c start: Node quotes its "" title on Windows, and cmd reads & in a URL as a second command.
  if (platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]];
  if (wsl) return has('wslview') ? ['wslview', [url]] : ['cmd.exe', ['/c', 'start', '""', url.replace(/&/g, '^&')]];
  return ['xdg-open', [url]];
}
function openBrowser(url) {
  const [c, args] = opener(url);
  const r = spawnSync(c, args, { stdio: 'ignore', timeout: 8000, windowsHide: true });
  return r.status === 0;
}
/** Start the local dashboard server. With `reuse` ({ port, key }) it takes the address an open tab already has.
 * Resolves with the port, or null when it did not start. */
async function spawnServer(repo, stateFile, token, reuse) {
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [path.join(PLUGIN, 'server', 'serve.mjs'), repo, stateFile], { detached: true, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  child.stdin.end(reuse ? `${token}\n${reuse.port} ${reuse.key}` : token);
  const port = await new Promise((resolve) => {
    let out = '';
    const t = setTimeout(() => resolve(null), 8000);
    child.stdout.on('data', (c) => { out += c; const m = /"port":(\d+)/.exec(out); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
    child.on('exit', () => { clearTimeout(t); resolve(null); });
  });
  child.stdout.destroy();
  child.unref();
  return port;
}

/** crew was updated while the local dashboard was running: the running server is the old version. Swap it for this
 * version's server on the same port and key, so an open tab keeps its address, sees the new version.json and moves
 * to it by itself. Called at session start and by crew dashboard; quiet and harmless when nothing runs. */
export async function renewDashboard(root) {
  try {
    const stateFile = path.join(cacheDir(root), 'dashboard.json');
    const st = parseJson(fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8') : 'null');
    if (!st || st.version === VERSION || !/^[\w.-]+\/[\w.-]+$/.test(String(st.repo)) || !/^[a-f0-9]{48}$/.test(String(st.key)) || !Number.isInteger(st.port)) return null;
    if (!(await alive(st.port))) return null;
    const token = run('gh', ['auth', 'token'], { timeout: 8000 });
    if (!token) return null;
    try { process.kill(st.pid); } catch { return null; }
    // The old server lets go of the port as it exits: try for a few seconds.
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 300));
      if (await spawnServer(st.repo, stateFile, token, st)) return parseJson(fs.readFileSync(stateFile, 'utf8'));
    }
    return null;
  } catch { return null; }
}

function alive(port) {
  return new Promise((resolve) => {
    import('node:http').then(({ default: http }) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/favicon.svg', timeout: 1500 }, (res) => { res.resume(); resolve(res.statusCode === 200); });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    });
  });
}

/** A crew-check workflow with every crew reference pointed at one version tag. */
export function pinTo(text, version) {
  return String(text).replace(/github:Musaburke\/crew(?:#[\w.-]+)?(?=\s|$)/gm, `github:Musaburke/crew#v${version}`);
}

/** The line setup adds to CLAUDE.md. */
const crewPointer = (solo) => solo ? '\n<!-- crew -->\nThis repo uses crew in solo mode: read AGENTS.md before changing files. Use crew\'s skills yourself; the user never needs to type a crew command.\n' : '\n<!-- crew -->\nThis repo uses crew: read AGENTS.md (team rules) and docs/ before starting. Use crew\'s skills yourself to start, pause and finish work; the user never needs to type a crew command.\n';
/** What setup adds to the project's Claude settings: teammates get asked to install crew. */
function crewSettings(settings) {
  settings.extraKnownMarketplaces = { ...(settings.extraKnownMarketplaces || {}), crew: { source: { source: 'github', repo: 'Musaburke/crew' } } };
  settings.enabledPlugins = { ...(settings.enabledPlugins || {}), 'crew@crew': true };
  const allow = new Set((settings.permissions?.allow || []).filter((p) => p !== 'Bash(git branch:*)')); // crew's old, too-wide rule
  // Read-only commands only. Never 'git branch:*': it would cover git branch -D.
  for (const p of ['Bash(gh issue list:*)', 'Bash(gh issue view:*)', 'Bash(gh pr list:*)', 'Bash(gh pr view:*)', 'Bash(gh pr diff:*)', 'Bash(gh pr checks:*)', 'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git fetch:*)', 'Bash(git branch --show-current)', 'Bash(git branch --list:*)', 'Skill(crew:status)', 'Skill(crew:catchup)', 'Skill(crew:guard)', 'Skill(crew:doctor)']) allow.add(p);
  settings.permissions = { ...(settings.permissions || {}), allow: [...allow] };
  return settings;
}

/** Has the user changed a tracked file? What an earlier setup itself left behind (`half`) doesn't count, and nothing else
 * in those files is let through: setup commits them whole, so one unfinished line of the user's would go to GitHub. */
function userEdits(half) {
  const status = git(['status', '--porcelain', '--untracked-files=no'], { cwd: root });
  if (!status || !half) return Boolean(status);
  const mine = SETUP_FILES.map((f) => f.toLowerCase()); // a repo's own Agents.md is the same file on Mac and Windows
  const lf = (s) => s.replace(/\r\n/g, '\n');
  const head = git(['ls-tree', '-r', '-z', '--name-only', 'HEAD'], { cwd: root }); // null in a repo with no commit yet
  const inHead = new Set((head || '').split('\0'));
  const changed = git(head !== null ? ['diff', '--name-only', '-z', '--no-renames', 'HEAD'] : ['ls-files', '-z'], { cwd: root });
  // The commit takes what is staged, which can differ from what the folder shows.
  const list = (args) => git(['diff', '--name-only', '-z', '--no-renames', ...args], { cwd: root });
  const staged = head !== null ? list(['--cached', 'HEAD']) : '', loose = list([]);
  if (changed === null || staged === null || loose === null) return true;
  const both = new Set(loose.split('\0'));
  if (staged.split('\0').some((f) => inHead.has(f) && f && both.has(f))) return true;
  return [...changed.split('\0'), ...staged.split('\0')].filter(Boolean).some((f) => {
    const at = mine.indexOf(f.toLowerCase());
    if (at < 0) return true;
    if (!inHead.has(f)) return false; // new, so setup made it
    try {
      const now = lf(fs.readFileSync(path.join(root, f), 'utf8'));
      const [c, a] = resolveCmd('git', ['show', `HEAD:${f}`]); // not git(): that trims the end, and the end is what's compared
      const shown = spawnSync(c, a, { cwd: root, encoding: 'utf8' });
      if (shown.status !== 0) return true;
      const was = lf(shown.stdout);
      if (now === was) return false;
      if (SETUP_FILES[at] === 'AGENTS.md') return !['AGENTS.md', 'AGENTS.solo.md'].some((t) => now === `${was}\n${lf(fs.readFileSync(path.join(PLUGIN, 'templates', t), 'utf8'))}`);
      if (SETUP_FILES[at] === 'CLAUDE.md') return ![true, false].some((solo) => now === was + crewPointer(solo));
      if (SETUP_FILES[at] === '.claude/settings.json') return now !== `${JSON.stringify(crewSettings(JSON.parse(was)), null, 2)}\n`;
    } catch { /* gone, or can't be read: the user's doing */ }
    return true; // setup leaves the other files alone once they exist
  });
}

/** Every file setup can write: a retry after a failed push commits them all, even ones kept from the first try. */
const SETUP_FILES = ['crew.json', 'docs/contract.md', 'docs/decisions.md', 'docs/notes.md', '.github/pull_request_template.md', '.github/ISSUE_TEMPLATE/task.md', '.github/workflows/crew-check.yml', 'AGENTS.md', 'CLAUDE.md', '.claude/settings.json'];

/** Open the team dashboard in the background (hosted if the App is on the repo, else local), never waiting on it. */
/** The first chat opens the dashboard by itself. On crew's own sign-in it can only load where the crew App is on
 * the repo, so then it isn't opened (and the first chat isn't marked as done): the hello says why instead. */
export async function openDashboardFirst(r = root) {
  const repo = repoName(r);
  if (repo && ghBin().cmd !== 'gh' && (await appOn(repo)) === false) {
    const err = new Error(appMissing(repo, parseJson(run('gh', ['api', `repos/${repo}`], { cwd: r, timeout: 10000 }))));
    err.appMissing = true;
    throw err;
  }
  openDashboardLater(r);
}
export function openDashboardLater(r = root) {
  spawn(process.execPath, [path.join(HERE, 'crew.mjs'), 'dashboard'], { cwd: r, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, CLAUDE_PROJECT_DIR: r } }).unref();
}

/** owner/name of a repo's GitHub origin, or null. */
export function repoName(r) {
  const url = git(['remote', 'get-url', 'origin'], { cwd: r }) || '';
  return githubSlug(url) || null;
}

// ---------- consent: crew only ever runs in repos someone said yes to ----------
const DECLINED = () => path.join(os.homedir(), '.claude', 'crew', 'declined.json');
export function readDeclined() { return parseJson(fs.existsSync(DECLINED()) ? fs.readFileSync(DECLINED(), 'utf8') : '{}') || {}; }
export function writeDeclined(d) { fs.mkdirSync(path.dirname(DECLINED()), { recursive: true }); fs.writeFileSync(DECLINED(), JSON.stringify(d, null, 2)); }
function undecline(repo) { const d = readDeclined(); if (d[repo]) { delete d[repo]; writeDeclined(d); } }
/** Should session start offer crew in this repo? Only a GitHub repo nobody declined, asked at most twice. Counts the ask. */
export function shouldOffer(repo) {
  if (!repo) return false;
  const d = readDeclined();
  const e = d[repo] || {};
  if (e.declined || (e.asked || 0) >= 2) return false;
  d[repo] = { asked: (e.asked || 0) + 1, at: Date.now() };
  try { writeDeclined(d); } catch {}
  return true;
}

/** The answers /crew:setup would suggest, with no questions asked. */
export function defaultAnswers(r, repo, main = 'main', { collaborators, userName = (l) => l } = {}) {
  const me = myLogin(r);
  let logins = collaborators || parseJson(run('gh', ['api', `repos/${repo}/collaborators`, '--paginate', '--jq', '[.[].login]'], { cwd: r, timeout: 15000 }));
  if (!Array.isArray(logins) || !logins.length) logins = me ? [me] : [];
  logins = logins.filter((l) => !/\[bot\]$/.test(l));
  const nameFor = collaborators ? userName : (l) => run('gh', ['api', `users/${l}`, '--jq', '.name'], { timeout: 8000 }) || l;
  const people = logins.map((l) => ({ name: (nameFor(l) || l).split(' ')[0] || l, github: l }));
  const leads = people.length <= 3 ? logins : (me ? [me] : []);
  const has = (f) => fs.existsSync(path.join(r, f));
  const shared = ['crew.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock', 'Cargo.lock', 'poetry.lock', 'uv.lock', 'Gemfile.lock', 'go.sum', 'composer.lock', 'docs/contract.md', 'openapi.yaml', 'openapi.json', 'schema.graphql', 'prisma/schema.prisma']
    .filter((f) => f === 'crew.json' || f === 'docs/contract.md' || has(f));
  const pkg = parseJson(has('package.json') ? fs.readFileSync(path.join(r, 'package.json'), 'utf8') : null);
  const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') || has('bun.lock') ? 'bun' : 'npm';
  const commands = {};
  for (const name of ['test', 'lint', 'build']) {
    const script = pkg?.scripts?.[name];
    if (!script || /no test specified/.test(script)) continue;
    commands[name] = name === 'test' && pm === 'npm' ? 'npm test' : `${pm} run ${name}`;
  }
  return { mainBranch: main, people, leads, areas: {}, shared, commands, staleDays: 2 };
}

/** The same answers for one person working alone: just them, no review. */
export function soloAnswers(a, me) {
  const mine = a.people.filter((p) => me && p.github.toLowerCase() === me.toLowerCase());
  return { ...a, mode: 'solo', people: mine.length ? mine : me ? [{ name: me, github: me }] : [], leads: me ? [me] : [] };
}

/** The folder a branch is checked out in, or null. */
function worktreeFor(r, branch) {
  let dir = null;
  for (const l of (git(['worktree', 'list', '--porcelain'], { cwd: r }) || '').split('\n')) {
    if (l.startsWith('worktree ')) dir = l.slice(9);
    else if (l === `branch refs/heads/${branch}`) return dir && fs.existsSync(dir) ? dir : null;
  }
  return null;
}

/** Send whoever can install the crew App to its install page, with this repo picked. */
/** What a teammate sees when the crew App isn't on the repo, with the link that fixes it. */
export function appMissing(repo, info) {
  const url = installUrl(repo, info);
  const admin = info?.permissions?.admin;
  return `The dashboard can't load ${repo} yet: the crew App isn't installed on it, so crew can't read the repo's issues and pull requests.\n${admin ? `You're an admin: open ${url} , check ${repo} is selected, click Install, then open the dashboard again.` : `Ask ${repo.split('/')[0]} (a repo admin) to open ${url} and click Install. The dashboard works for everyone once it's on.`}`;
}
function installUrl(repo, info) {
  const base = 'https://github.com/apps/crew-dashboard/installations/new';
  // A private repo is invisible to crew until the App is on it, so then only the account can be picked in advance.
  const ownerId = info?.owner?.id || parseJson(run('gh', ['api', `users/${repo.split('/')[0]}`], { timeout: 8000 }))?.id;
  return ownerId ? `${base}/permissions?suggested_target_id=${ownerId}${info?.id ? `&repository_ids[]=${info.id}` : ''}` : base;
}
function askInstall(repo, info, blocking) {
  const url = installUrl(repo, info);
  const admin = info?.permissions?.admin;
  const why = blocking ? 'crew talks to GitHub through the crew App, so it needs the App on this repo first' : 'the crew App puts the team dashboard on any phone or browser';
  if (admin === false) return say(`${blocking ? 'Not set up yet: ' : ''}${why}. Only a repo admin can add it. Ask ${repo.split('/')[0]} to open ${url} and click Install.${blocking ? ' Then run auto-setup again.' : ''}`);
  const opened = flag('no-open') ? false : openBrowser(url);
  say(`${blocking ? 'One step first: ' : 'Last step: '}${why}. ${opened ? 'The install page is open' : `Open ${url}`}: check ${repo} is selected, then click Install.${blocking ? ' Then run auto-setup again.' : ''}`);
  if (blocking) process.exitCode = 9;
}

/** Put text on the clipboard, best effort. */
function copyText(text) {
  const tries = process.platform === 'darwin' ? [['pbcopy', []]] : process.platform === 'win32' || isWsl() ? [['clip.exe', []]] : [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]];
  return tries.some(([c, a]) => spawnSync(c, a, { input: text, stdio: ['pipe', 'ignore', 'ignore'], timeout: 3000, windowsHide: true }).status === 0);
}

/** Make sure git can push to GitHub. Where git has no sign-in of its own, point this repo (only) at crew's token. */
export function pushReady(r = root) {
  const test = () => sh('git', ['push', '--dry-run', '--no-verify', '--quiet', 'origin', 'HEAD:refs/heads/crew-push-check'], r, 30000);
  let t = test();
  if (t.ok || !/auth|could not read username|403|denied|terminal prompts disabled|permission|repository.*not found/i.test(t.err)) return t;
  const bin = syncBin();
  const helper = `!"${process.execPath.replace(/\\/g, '/')}" "${path.join(bin, 'crew.mjs').replace(/\\/g, '/')}" credential`;
  git(['config', '--local', 'credential.https://github.com.helper', ''], { cwd: r }); // drop helpers above this one, for GitHub only
  git(['config', '--local', '--add', 'credential.https://github.com.helper', helper], { cwd: r });
  t = test();
  return t;
}

/** GitHub answers "not found" for a repo this account may not see (invite not accepted, or another account signed in).
 * What to do about it, or '' when the repo can be read or GitHub gave no clear answer. */
function noAccess(r, me) {
  const repo = repoName(r);
  const t = repo ? sh('gh', ['api', `repos/${repo}`, '--jq', '.id'], r, 15000) : { ok: true };
  if (t.ok || !/404|not found/i.test(t.err)) return '';
  const gh = ghBin().cmd === 'gh';
  return `${me} can't see ${repo} on GitHub. Invited? Accept it at https://github.com/${repo}/invitations. Another account has access? Sign in with that one: ${gh ? 'the user types gh auth login (or gh auth switch) in a terminal' : 'crew login --out, then crew login'}.${gh ? '' : ` A private repo also needs the crew App: ask ${repo.split('/')[0]} to install it from https://github.com/apps/crew-dashboard.`}`;
}
/** A pull request (this branch's without a number). Null only when GitHub says there is none; when it could not answer, stop and say so. */
function readPr(n, fields) {
  const r = sh('gh', ['pr', 'view', ...(n ? [n] : []), '--json', fields], root);
  const pr = r.ok ? parseJson(r.out) : null;
  if (r.ok || /no pull requests found/i.test(r.err)) return pr;
  if (/rate limit/i.test(r.err)) fail('GitHub is refusing requests for now (too many this hour). It clears within the hour: try again then.');
  fail(n ? cantRead(root, `PR #${n}`) : `Could not read this branch's pull request: ${askLogin().why || r.err.split('\n')[0] || 'GitHub did not answer'} Then try again.`);
}
/** Why an issue or pull request could not be read, and what to do. */
function cantRead(r, what) {
  const { login, why } = askLogin();
  // GitHub counts issues and pull requests (GraphQL) apart from the rest, so "who am I" can still answer.
  const busy = login && /rate limit/i.test(sh('gh', ['api', 'graphql', '-f', 'query={ viewer { login } }'], r, 15000).err);
  return `Could not read ${what}. ${!login ? why : busy ? 'GitHub is refusing requests for now (too many this hour). It clears within the hour: try again then.' : noAccess(r, login) || `Check the number: it may not be in ${repoName(r) || 'this repo'}.`}`;
}

/** git refuses to commit without a name and email. What to run, with this person's own GitHub name filled in, or ''. */
function gitNameFix(r) {
  if (git(['var', 'GIT_COMMITTER_IDENT'], { cwd: r }) && git(['var', 'GIT_AUTHOR_IDENT'], { cwd: r })) return '';
  const login = myLogin(r) || 'your-github-name';
  const id = parseJson(run('gh', ['api', `users/${login}`], { cwd: r, timeout: 8000 }))?.id;
  return `git doesn't know who you are on this computer, so it can't commit. Nothing was changed. Run these (they use GitHub's private address; use another name or email if the user prefers), then try again:\ngit config --global user.name "${login}"\ngit config --global user.email "${id ? `${id}+` : ''}${login}@users.noreply.github.com"`;
}

/** What this computer still needs for crew, with the exact fix for its system. Claude runs "run"; "manual"
 * needs the person (a password or a browser sign-in). */
/** The command that installs Node for crew, on any system (on Windows it runs in Git Bash, which Claude Code uses). */
export function nodeFix() { return `bash "${path.join(HERE, 'node-install.sh').replace(/\\/g, '/')}"`; }

export function readiness({ platform = process.platform, has = (c, a = ['--version']) => Boolean(run(c, a, { timeout: 8000 })), signedIn = () => has('gh', ['auth', 'token']) || askLogin().kind !== 'out' } = {}) {
  const problems = [];
  const major = Number(process.versions.node.split('.')[0]);
  // crew's own installer on every system: no password, no admin prompt, nothing outside the user's folder (Git Bash on Windows).
  if (major < 20) problems.push({ text: `Node ${process.versions.node} is too old: crew needs Node 20 or newer. The fix puts Node 22 in the user's own folder (no password or admin needed); restart Claude Code after.`, run: nodeFix() });
  if (!has('git')) problems.push({ text: 'Git is not installed.', ...(platform === 'darwin' ? { run: 'xcode-select --install' } : platform === 'win32' ? { run: 'winget install -e --id Git.Git' } : { manual: 'sudo apt update && sudo apt install -y git' }) });
  // GitHub sign-in: gh if it is signed in, else crew's own (no gh needed). One code pasted in the browser.
  if (!signedIn()) problems.push({ text: 'Not signed in to GitHub. Run the fix, then give the user the code it prints: they paste it on the GitHub page that opens and click Authorize.', run: `node "${path.join(HERE, 'crew.mjs')}" login` });
  return { ok: !problems.length, problems };
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const fn = commands[cmd] || (cmd ? null : commands.help);
  if (!fn) fail(`Unknown command: ${cmd}. Run: crew help`);
  Promise.resolve(fn()).catch((e) => fail(`crew ${cmd} failed: ${e.message}`));
}
