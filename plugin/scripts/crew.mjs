#!/usr/bin/env node
// crew's command line. The skills call it for every step that must be exact; people without
// Claude Code use it directly: npx --allow-git=root github:Musaburke/crew <command>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run, git, parseJson, repoRoot, loadConfig, myLogin, personByLogin, nameOf, setGuardMode, guardMode, GUARD_MODES, branchFor, readCache, writeCache, areaOf, matchesAny, relativeTime } from './lib.mjs';
import { collect, refresh, render, digest, plannedFiles, findClashes, checkState, issueOfPr, approvalOf, ownerOf } from './status.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
const VERSION = parseJson(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'))?.version || '0.0.0';
const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name) => argv.includes(`--${name}`);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i > -1 ? argv[i + 1] : undefined; };
const pos = argv.slice(1).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] || '').match(/^--(note-file|answers|title)$/));

const say = (s = '') => process.stdout.write(`${s}\n`);
function fail(msg, code = 1) { say(msg); process.exit(code); }
function sh(cmdName, args, root, timeout = 60000) {
  const r = spawnSync(cmdName, args, { cwd: root, encoding: 'utf8', timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' } });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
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
    say(flag('json') ? JSON.stringify(s, null, 2) : render(s));
  },

  async refresh() {
    if (!root || !loadConfig(root)) return;
    const lock = readCache(root, 'refresh.lock');
    if (lock && Date.now() - lock.at < 30000 && lock.pid !== process.pid) return; // another refresh is running
    writeCache(root, 'refresh.lock', { at: Date.now(), pid: process.pid });
    try { await refresh(root); } finally { writeCache(root, 'refresh.lock', { at: 0 }); }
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
    if (!issue) fail(`Could not read issue #${n}.`);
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
    if (!n) fail('Usage: crew start <issue number> [--ok-clash]');
    const me = myLogin(root) || fail("Not signed in to GitHub: run 'gh auth login'.");
    const dirty = git(['status', '--porcelain'], { cwd: root });
    if (dirty) fail(`You have uncommitted changes. Commit, stash or pause them first:\n${dirty}`);
    const issue = ghJson(['issue', 'view', String(n), '--json', 'number,title,body,assignees,labels,state'], root) || fail(`Could not read issue #${n}.`);
    if (issue.state !== 'OPEN') fail(`#${n} is ${issue.state.toLowerCase()}.`);
    // Who holds it: the owner of its open PR (crew opens one at the start), else the assignees.
    const openPrs = ghJson(['pr', 'list', '--state', 'open', '--json', 'number,headRefName,body,author', '--limit', '100'], root) || [];
    const pr0 = openPrs.find((p) => issueOfPr(p) === n);
    const holders = pr0 ? [ownerOf(cfg, pr0)] : issue.assignees.map((a) => a.login);
    const same = (l) => String(l).toLowerCase() === me.toLowerCase();
    const others = holders.filter((l) => !same(l));
    const main = cfg.mainBranch;

    // Already mine: resume its branch.
    const mineAlready = holders.some(same);
    if (mineAlready) {
      const pr = pr0;
      const branch = pr?.headRefName || (git(['branch', '--list', `*/${n}-*`, '--format=%(refname:short)'], { cwd: root }) || '').split('\n')[0];
      if (branch) {
        sh('git', ['fetch', 'origin'], root);
        const sw = sh('git', ['switch', branch], root);
        if (!sw.ok) fail(sw.err);
        sh('git', ['pull', '--ff-only'], root);
        const m = sh('git', ['merge', '--no-edit', `origin/${main}`], root);
        sh('gh', ['issue', 'edit', String(n), '--remove-label', 'paused', '--add-label', 'doing'], root);
        say(`Resumed #${n} ${issue.title} on ${branch}${pr ? ` (PR #${pr.number})` : ''}.`);
        if (!m.ok) say(`Merging the latest ${main} hit conflicts. Resolve them before going on:\n${m.out}`);
        const notes = ghJson(['issue', 'view', String(n), '--json', 'comments'], root)?.comments || [];
        const last = notes.filter((c) => /^Paused\./.test(c.body || '')).pop();
        if (last) say(`\nThe last handover note on it:\n${last.body}`);
        return;
      }
    }
    if (others.length && !flag('take-over')) fail(`#${n} is assigned to ${others.map((l) => nameOf(cfg, l)).join(', ')}. Ask them first; to take it over after they agree (or it is stale), add --take-over.`);

    if (!flag('ok-clash')) {
      const s = await collect(root);
      const planned = plannedFiles(issue.body);
      const hits = s.people.filter((p) => p.login !== me && p.state !== 'paused').map((p) => ({ p, files: planned.filter((f) => p.files.includes(f)) })).filter((h) => h.files.length);
      if (hits.length) fail(`Clash: ${hits.map((h) => `${h.p.name} is already changing ${h.files.join(', ')}`).join('; ')}.\nPick another issue, wait for their PR, or agree with them first. Re-run with --ok-clash once agreed.`, 3);
    }

    let r = sh('git', ['switch', main], root); if (!r.ok) fail(r.err);
    r = sh('git', ['pull', '--ff-only', 'origin', main], root); if (!r.ok) fail(`Could not update ${main}: ${r.err}`);
    const branch = branchFor(me, n, issue.title);
    r = sh('git', ['switch', '-c', branch], root); if (!r.ok) fail(r.err);
    // An empty commit so the draft PR can open before any code exists: everyone sees the claim at once.
    sh('git', ['commit', '--allow-empty', '-m', `Start #${n}: ${issue.title}`], root);
    r = sh('git', ['push', '-u', 'origin', branch], root); if (!r.ok) fail(`Branch made, but the push failed: ${r.err}`);
    const area = issue.labels.map((l) => l.name).find((l) => l.startsWith('area:'));
    sh('gh', ['issue', 'edit', String(n), '--add-assignee', '@me', '--add-label', 'doing', '--remove-label', 'paused'], root);
    const body = `Closes #${n}\n\nWork in progress. crew opened this draft when the task started, so the team can see it. Commits land here as the work goes.`;
    const prArgs = ['pr', 'create', '--draft', '--title', issue.title, '--body', body, '--base', main, '--head', branch];
    if (area) prArgs.push('--label', area);
    const pr = sh('gh', prArgs, root);
    say(`Started #${n} ${issue.title}\n- Branch: ${branch}\n- Draft PR: ${pr.ok ? pr.out : `not opened (${pr.err})`}`);
    await refresh(root, { fetch: false });
  },

  /** Push, mark paused, and leave a handover note on the issue. */
  async pause() {
    const cfg = need(root);
    const branch = git(['branch', '--show-current'], { cwd: root });
    if (!branch || branch === cfg.mainBranch) fail('Nothing to pause: you are not on a task branch.');
    if (git(['status', '--porcelain'], { cwd: root })) fail('Commit your changes first (a "WIP:" commit is fine), then pause.');
    const n = Number((/(?:^|\/)(\d+)-/.exec(branch) || [])[1]);
    const r = sh('git', ['push', '-u', 'origin', branch], root); if (!r.ok) fail(r.err);
    const note = opt('note-file') ? fs.readFileSync(opt('note-file'), 'utf8') : pos.join(' ');
    if (n) {
      sh('gh', ['issue', 'edit', String(n), '--add-label', 'paused'], root);
      if (note) sh('gh', ['issue', 'comment', String(n), '--body', `Paused.\n\n${note}`], root);
    }
    say(`Paused${n ? ` #${n}` : ''}. Pushed ${branch}.${note ? ' Handover note posted.' : ''} Resume with /crew:start ${n || '<issue>'}.`);
  },

  /** Run checks, catch up with main, push, mark the PR ready and ask for review. */
  async finish() {
    const cfg = need(root);
    const branch = git(['branch', '--show-current'], { cwd: root });
    if (!branch || branch === cfg.mainBranch) fail('Not on a task branch.');
    if (git(['status', '--porcelain'], { cwd: root })) fail('Commit your changes first.');
    sh('git', ['fetch', 'origin'], root);
    const m = sh('git', ['merge', '--no-edit', `origin/${cfg.mainBranch}`], root);
    if (!m.ok) fail(`Merging the latest ${cfg.mainBranch} hit conflicts. Resolve them (ask before touching someone else's files), commit, then finish again.\n${m.out}`, 4);
    for (const [name, c] of Object.entries(cfg.commands)) {
      if (!c || name === 'dev') continue;
      say(`Running ${name}: ${c}`);
      const r = spawnSync(c, { cwd: root, shell: true, encoding: 'utf8', timeout: 600000 });
      if (r.status !== 0) fail(`${name} failed:\n${(r.stdout + r.stderr).trim().split('\n').slice(-30).join('\n') || '(no output)'}`, 5);
    }
    const p = sh('git', ['push', '-u', 'origin', branch], root); if (!p.ok) fail(p.err);
    const pr = ghJson(['pr', 'view', '--json', 'number,url,isDraft,body'], root);
    if (!pr) fail('Pushed, but this branch has no PR. Open one: gh pr create --fill');
    if (pr.isDraft) sh('gh', ['pr', 'ready', String(pr.number)], root);
    const me = (myLogin(root) || '').toLowerCase();
    const reviewers = cfg.people.map((x) => x.github).filter((g) => g && g.toLowerCase() !== me);
    // Ask each reviewer on their own, so one bad login (typo, not a collaborator, or the author) never hides the rest.
    const asked = [], missed = [];
    for (const r of reviewers) (sh('gh', ['pr', 'edit', String(pr.number), '--add-reviewer', r], root).ok ? asked : missed).push(r);
    const n = issueOfPr({ headRefName: branch, body: pr.body });
    if (n) sh('gh', ['issue', 'edit', String(n), '--remove-label', 'paused'], root);
    say(`PR #${pr.number} is ready for review${asked.length ? `, requested from ${asked.map((g) => nameOf(cfg, g)).join(', ')}` : ''}: ${pr.url}`);
    if (missed.length) say(`Could not request a review from ${missed.map((g) => `${nameOf(cfg, g)} (${g})`).join(', ')}: check their GitHub login in crew.json and that they can access the repo. Tell them about the PR yourself for now.`);
    if (!reviewers.length) say('Nobody else is in crew.json "people", so no review was requested.');
    await refresh(root, { fetch: false });
  },

  /** Squash-merge my PR once approved and green. --urgent skips the approval and says so everywhere. */
  async merge() {
    const cfg = need(root);
    const n = pos[0] ? String(Number(pos[0])) : '';
    const pr = ghJson(['pr', 'view', ...(n ? [n] : []), '--json', 'number,title,url,author,reviewDecision,reviews,statusCheckRollup,isDraft,headRefName,state,body,mergeable'], root) || fail('No PR found for this branch.');
    if (pr.state !== 'OPEN') fail(`PR #${pr.number} is ${pr.state.toLowerCase()}.`);
    const me = myLogin(root);
    const owner = ownerOf(cfg, pr);
    if (String(owner).toLowerCase() !== String(me).toLowerCase() && !flag('not-mine')) fail(`PR #${pr.number} is ${nameOf(cfg, owner)}'s. In crew the author merges their own PR.`);
    const checks = checkState(pr.statusCheckRollup);
    if (checks === 'failing') fail(`Checks are failing on PR #${pr.number}. Fix them first: gh pr checks ${pr.number}`);
    if (checks === 'running') fail(`Checks are still running on PR #${pr.number}. Try again in a minute.`);
    const urgent = flag('urgent');
    const approval = approvalOf(pr);
    if (approval !== 'APPROVED' && !urgent) fail(`PR #${pr.number} is not approved yet${approval === 'CHANGES_REQUESTED' ? ' (changes were requested)' : ''}. Wait for the review, or merge with --urgent if it truly cannot wait.`);
    if (pr.mergeable === 'CONFLICTING') fail(`PR #${pr.number} conflicts with ${cfg.mainBranch}. Run /crew:finish to catch up first.`);
    if (pr.isDraft) sh('gh', ['pr', 'ready', String(pr.number)], root);
    if (urgent && approval !== 'APPROVED') {
      sh('gh', ['label', 'create', 'crew:unreviewed', '--color', 'e8b36a', '--description', 'Merged without review: needs a look', '--force'], root);
      sh('gh', ['pr', 'edit', String(pr.number), '--add-label', 'crew:unreviewed'], root);
    }
    const r = sh('gh', ['pr', 'merge', String(pr.number), '--squash', '--delete-branch'], root, 120000);
    if (!r.ok) fail(`Merge failed: ${r.err}`);
    if (urgent && approval !== 'APPROVED') sh('gh', ['pr', 'comment', String(pr.number), '--body', 'Merged without review (urgent). Please review it after the fact; remove the crew:unreviewed label once done.'], root);
    const issue = issueOfPr(pr);
    if (issue) sh('gh', ['issue', 'edit', String(issue), '--remove-label', 'doing', '--remove-label', 'paused'], root);
    sh('git', ['switch', cfg.mainBranch], root);
    sh('git', ['pull', '--ff-only'], root);
    say(`Merged PR #${pr.number} ${pr.title}${urgent && approval !== 'APPROVED' ? ' without review (flagged for everyone until reviewed)' : ''}. You are back on ${cfg.mainBranch}, up to date.`);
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
    const remote = (git(['remote', 'get-url', 'origin'], { cwd: root }) || '').replace(/^.*github\.com[:/]/, '').replace(/\.git$/, '');
    const collaborators = remote ? parseJson(run('gh', ['api', `repos/${remote}/collaborators`, '--jq', '[.[].login]'])) : null;
    const main = git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: root })?.replace('origin/', '') || git(['branch', '--show-current'], { cwd: root }) || 'main';
    say(JSON.stringify({ repo: remote, mainBranch: main, me: myLogin(root), collaborators, folders: counts, scripts: pkg?.scripts || {}, hasCrewJson: fs.existsSync(path.join(root, 'crew.json')), existing: loadConfig(root) }, null, 2));
  },

  /** Write crew.json, docs, templates, labels and project settings from the answers /crew:setup gathered. */
  async setup() {
    if (!root) fail('Not inside a git repo.');
    const file = opt('answers');
    if (!file) fail('Usage: crew setup --answers answers.json   (run /crew:setup in Claude Code to be asked the questions)');
    const a = parseJson(fs.readFileSync(file, 'utf8')) || fail('answers.json is not valid JSON.');
    const written = [];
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
      mainBranch: a.mainBranch || 'main',
      people: a.people || [],
      areas: a.areas || {},
      shared: a.shared || [],
      commands: a.commands || {},
      staleDays: a.staleDays || 2,
      checks: { issue: true, area: Object.keys(a.areas || {}).length > 0, shared: true, secrets: true, tests: Boolean(a.commands?.test), ...(a.checks || {}) },
    };
    put('crew.json', `${JSON.stringify(cfg, null, 2)}\n`, { keep: false });
    put('docs/contract.md', tpl('docs/contract.md'));
    put('docs/decisions.md', tpl('docs/decisions.md'));
    put('docs/notes.md', tpl('docs/notes.md'));
    put('.github/pull_request_template.md', tpl('github/pull_request_template.md'));
    put('.github/ISSUE_TEMPLATE/task.md', tpl('github/ISSUE_TEMPLATE/task.md'));
    put('.github/workflows/crew-check.yml', tpl('github/workflows/crew-check.yml'));

    // AGENTS.md: the same rules for teammates who use another AI tool, or none.
    const rules = tpl('AGENTS.md');
    const agents = path.join(root, 'AGENTS.md');
    if (!fs.existsSync(agents)) put('AGENTS.md', rules);
    else if (!fs.readFileSync(agents, 'utf8').includes('<!-- crew -->')) { fs.appendFileSync(agents, `\n${rules}`); written.push('AGENTS.md (crew section added)'); }
    const claudeMd = path.join(root, 'CLAUDE.md');
    const pointer = '\n<!-- crew -->\nThis repo uses crew: read AGENTS.md (team rules) and docs/ before starting. Start work with /crew:start, finish with /crew:finish.\n';
    if (!fs.existsSync(claudeMd)) put('CLAUDE.md', `# CLAUDE.md\n${pointer}`);
    else if (!fs.readFileSync(claudeMd, 'utf8').includes('<!-- crew -->')) { fs.appendFileSync(claudeMd, pointer); written.push('CLAUDE.md (crew line added)'); }

    // Project settings: teammates who open the repo in Claude Code get asked to install crew.
    const sp = path.join(root, '.claude', 'settings.json');
    const settings = parseJson(fs.existsSync(sp) ? fs.readFileSync(sp, 'utf8') : '{}');
    const warnings = [];
    if (!settings || typeof settings !== 'object') warnings.push('.claude/settings.json is not valid JSON, so setup left it alone: fix it and run setup again so teammates get asked to install crew.');
    else {
    settings.extraKnownMarketplaces = { ...(settings.extraKnownMarketplaces || {}), crew: { source: { source: 'github', repo: 'Musaburke/crew' } } };
    settings.enabledPlugins = { ...(settings.enabledPlugins || {}), 'crew@crew': true };
    const allow = new Set(settings.permissions?.allow || []);
    for (const p of ['Bash(gh issue list:*)', 'Bash(gh issue view:*)', 'Bash(gh pr list:*)', 'Bash(gh pr view:*)', 'Bash(gh pr diff:*)', 'Bash(gh pr checks:*)', 'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git fetch:*)', 'Bash(git branch:*)', 'Skill(crew:status)', 'Skill(crew:catchup)', 'Skill(crew:guard)', 'Skill(crew:doctor)']) allow.add(p);
    settings.permissions = { ...(settings.permissions || {}), allow: [...allow] };
    fs.mkdirSync(path.dirname(sp), { recursive: true });
    fs.writeFileSync(sp, `${JSON.stringify(settings, null, 2)}\n`);
    written.push('.claude/settings.json');
    }

    const lab = makeLabels(cfg);
    if (lab.made < lab.total) warnings.push(`Created ${lab.made} of ${lab.total} GitHub labels${git(['remote', 'get-url', 'origin'], { cwd: root }) ? '' : ' (no GitHub remote yet)'}. Once the repo is on GitHub, run: crew labels`);
    say(JSON.stringify({ written, labels: `${lab.made}/${lab.total}`, warnings }, null, 2));
  },

  /** Create crew's GitHub labels (doing, paused, area:*...). Safe to run any time. */
  async labels() {
    const cfg = need(root);
    if (!git(['remote', 'get-url', 'origin'], { cwd: root })) fail('No GitHub remote yet. Add one (git remote add origin <url>), push, then run this again.');
    const { made, total } = makeLabels(cfg);
    say(made === total ? `All ${total} crew labels are in place.` : `Created ${made} of ${total} labels. Check you are signed in (gh auth status) and can write to the repo.`);
  },

  /** Check everything crew needs, with a fix for each problem. */
  async doctor() {
    const L = [];
    const ok = (good, text, fix) => L.push(`${good ? 'ok  ' : 'FIX '} ${text}${good || !fix ? '' : `\n     -> ${fix}`}`);
    const nodeMajor = Number(process.versions.node.split('.')[0]);
    ok(nodeMajor >= 18, `Node ${process.versions.node}`, 'Install Node 18 or newer: https://nodejs.org');
    ok(Boolean(run('git', ['--version'])), 'git installed', 'Install git: https://git-scm.com');
    const ghv = run('gh', ['--version']);
    ok(Boolean(ghv), 'GitHub CLI installed', 'Install gh: https://cli.github.com');
    const me = ghv ? run('gh', ['api', 'user', '-q', '.login'], { timeout: 8000 }) : null;
    ok(Boolean(me), `Signed in to GitHub${me ? ` as ${me}` : ''}`, "Run: gh auth login");
    ok(Boolean(root), 'Inside a git repo', 'cd into your project folder');
    if (root) {
      const remote = git(['remote', 'get-url', 'origin'], { cwd: root });
      ok(Boolean(remote), `GitHub remote${remote ? `: ${remote}` : ''}`, 'git remote add origin <url>');
      const cfg = loadConfig(root);
      ok(cfg && !cfg.error, cfg?.error || (cfg ? 'crew.json found' : 'crew.json missing'), 'Run /crew:setup');
      if (cfg && !cfg.error) {
        const p = personByLogin(cfg, me);
        ok(Boolean(p), p ? `You are in crew.json as ${p.name}${[].concat(p.area || []).length ? ` (area: ${[].concat(p.area).join(', ')})` : ''}` : `Your login (${me}) is not in crew.json people`, 'Add yourself to "people" in crew.json');
        for (const ar of Object.keys(cfg.areas)) if (!(cfg.areas[ar].paths || []).length) ok(false, `Area "${ar}" has no paths`, 'Give it "paths" in crew.json');
        const labels = parseJson(run('gh', ['label', 'list', '--limit', '100', '--json', 'name'], { cwd: root })) || [];
        const missing = ['doing', 'paused'].filter((n) => !labels.some((l) => l.name === n));
        ok(!missing.length, missing.length ? `Missing labels: ${missing.join(', ')}` : 'Labels in place', `Run: node "${path.join(HERE, 'crew.mjs')}" labels`);
        ok(fs.existsSync(path.join(root, '.github', 'workflows', 'crew-check.yml')), 'PR check workflow', 'Run /crew:setup again');
        const branch = git(['branch', '--show-current'], { cwd: root });
        ok(branch !== cfg.mainBranch || !git(['status', '--porcelain'], { cwd: root }), branch === cfg.mainBranch ? `On ${cfg.mainBranch}, clean` : `On ${branch}`, `You have changes on ${cfg.mainBranch}: move them to a branch (git switch -c <name>)`);
        ok(true, `Guard mode: ${guardMode(root)}`);
      }
    }
    const sl = statuslineConf();
    ok(Boolean(sl.installed), sl.installed ? 'Status line installed' : 'Status line not installed (optional)', 'Run: /crew:setup, or crew statusline --install');
    say(`crew ${VERSION} doctor\n${L.join('\n')}`);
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
    const bin = syncBin();
    const command = `node "${path.join(bin, 'statusline.mjs')}"`;
    if (settings.statusLine?.command === command) return say('Already installed.');
    // Never wrap crew's own line (an old install at another path): that would print crew twice, or loop.
    const current = settings.statusLine && settings.statusLine.type === 'command' ? settings.statusLine : null;
    const prev = current && !isCrewLine(current.command) ? current : conf.innerSettings || null;
    fs.mkdirSync(path.join(os.homedir(), '.claude', 'crew'), { recursive: true });
    fs.writeFileSync(path.join(os.homedir(), '.claude', 'crew', 'statusline.json'), JSON.stringify({ inner: prev?.command || null, innerSettings: prev, installedAt: new Date().toISOString() }, null, 2));
    settings.statusLine = { type: 'command', command, padding: prev?.padding ?? 0, refreshInterval: 30 };
    fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
    say(`Installed. ${prev ? 'Your own status line stays on the first line; crew adds a second.' : 'crew shows its line at the bottom of Claude Code.'} Remove any time with: crew statusline --uninstall`);
  },

  /** The PR check (GitHub Action). Reads the event, fails with a plain reason for each rule broken. */
  async 'check-pr'() {
    need(root);
    const event = parseJson(process.env.GITHUB_EVENT_PATH ? fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8') : null);
    const n = String(pos[0] || event?.pull_request?.number || '');
    if (!n) fail('No pull request number (run inside a pull_request workflow, or pass one).');
    const pr = ghJson(['pr', 'view', n, '--json', 'body,labels,files,isDraft,headRefName,baseRefName'], root) || fail(`Could not read PR #${n}.`);
    const cfg = baseConfig(pr.baseRefName);
    if (flag('test-command')) return say(cfg.checks?.tests === false ? '' : cfg.commands?.test || '');
    const checks = { issue: true, area: Object.keys(cfg.areas).length > 0, shared: true, secrets: true, ...(cfg.checks || {}) };
    const problems = [];
    const labels = pr.labels.map((l) => l.name);
    const files = pr.files.map((f) => f.path);
    if (!pr.isDraft) {
      if (checks.issue && !issueOfPr(pr)) problems.push('Link the issue: put "Closes #<number>" in the PR description.');
      if (checks.area && !labels.some((l) => l.startsWith('area:'))) problems.push('Add an area label (area:<name>) so the team sees what this touches.');
      if (checks.shared) {
        const shared = files.filter((f) => matchesAny(f, cfg.shared));
        if (files.includes('crew.json') && !labels.includes('area:shared')) problems.push('This changes crew.json (the team rules). Label the PR area:shared and get everyone\'s OK.');
        if (shared.length && !labels.includes('area:shared')) problems.push(`This changes shared files (${shared.join(', ')}). Label the PR area:shared and get both people's OK.`);
      }
    }
    if (checks.secrets) {
      const diff = run('gh', ['pr', 'diff', n], { cwd: root, timeout: 30000 }) || '';
      for (const hit of findSecrets(diff)) problems.push(`Possible secret in ${hit.file}: ${hit.kind}. Remove it, rotate it, and keep it in an env var.`);
      for (const f of files) if (/(^|\/)\.env(\..+)?$/.test(f) && !/\.example$|\.sample$/.test(f)) problems.push(`${f} looks like an env file with real values. Do not commit it; add it to .gitignore.`);
    }
    if (problems.length) fail(`crew check: ${problems.length} thing${problems.length > 1 ? 's' : ''} to fix\n${problems.map((p) => `- ${p}`).join('\n')}`);
    say('crew check: all good.');
  },

  version() { say(VERSION); },

  help() {
    say(`crew ${VERSION}: see who is working on what, and avoid clashes.
Commands:
  status            who is on what, clashes, reviews waiting
  catchup           what changed since you were last here
  clash <issue>     would this issue clash with anyone's open work?
  start <issue>     claim it: branch, push, draft PR (or resume your own)
  pause [note]      push and leave a handover note
  finish            catch up with main, run checks, mark PR ready, ask for review
  merge [--urgent]  squash-merge your approved, green PR
  guard [mode]      ask | warn | off, for edits outside your area
  labels            create crew's GitHub labels
  doctor            check your setup
  statusline --install | --uninstall
In Claude Code, use the /crew:<command> skills instead.`);
  },
};

export const SECRET_PATTERNS = [
  ['AWS access key', /AKIA[0-9A-Z]{16}/],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI-style key', /\bsk-(proj-)?[A-Za-z0-9]{32,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ['Stripe secret key', /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ['Private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['Hard-coded secret', /\b(?:api[_-]?key|secret|password|passwd|token)\b["']?\s*[:=]\s*["'][^"'\s]{16,}["']/i],
];

/** crew.json as it is on the base branch, so a pull request cannot loosen the rules it is checked by. */
function baseConfig(base) {
  const repo = process.env.GITHUB_REPOSITORY || (git(['remote', 'get-url', 'origin'], { cwd: root }) || '').replace(/^.*github\.com[:/]/, '').replace(/\.git$/, '');
  const text = repo && base ? run('gh', ['api', `repos/${repo}/contents/crew.json?ref=${encodeURIComponent(base)}`, '-H', 'Accept: application/vnd.github.raw'], { timeout: 15000 }) : null;
  const cfg = parseJson(text);
  if (!cfg) return loadConfig(root); // no crew.json on the base yet (the setup PR itself)
  return { areas: {}, shared: [], commands: {}, checks: {}, ...cfg };
}

/** Secrets in the added lines of a unified diff. */
export function findSecrets(diff) {
  const hits = [];
  let file = '?';
  for (const l of String(diff).split('\n')) {
    if (l.startsWith('+++ ')) { file = l.replace(/^\+\+\+ (b\/)?/, ''); continue; }
    if (!l.startsWith('+') || l.startsWith('+++')) continue;
    if (/example|placeholder|your[_-]?key|xxxx|<[^>]+>|process\.env|import\.meta\.env/i.test(l)) continue;
    for (const [kind, re] of SECRET_PATTERNS) if (re.test(l)) { hits.push({ file, kind }); break; }
  }
  return hits;
}

function makeLabels(cfg) {
  const labels = [['doing', '8fb8e8', 'Someone is working on this'], ['paused', 'a3a5ab', 'Work started, paused for now'], ['blocked', 'e8907a', 'Waiting on something else'], ['area:shared', 'e8b36a', 'Changes a shared file'], ['crew:unreviewed', 'e8b36a', 'Merged without review: needs a look']];
  for (const name of Object.keys(cfg.areas || {})) labels.push([`area:${name}`, '9fd0b4', `Work in the ${name} area`]);
  const made = labels.filter(([n, c, d]) => sh('gh', ['label', 'create', n, '--color', c, '--description', d, '--force'], root).ok).length;
  return { made, total: labels.length };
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

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const fn = commands[cmd] || (cmd ? null : commands.help);
  if (!fn) fail(`Unknown command: ${cmd}. Run: crew help`);
  Promise.resolve(fn()).catch((e) => fail(`crew ${cmd} failed: ${e.message}`));
}
