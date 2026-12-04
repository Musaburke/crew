#!/usr/bin/env node
// SessionStart hook: tells Claude (and the person) who is on what before any work starts.
// First session of the day, or after 6 h away, it leads with "since you were last here".
// Never fails the session: any problem becomes one plain line.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { repoRoot, loadConfig, readCache, writeCache } from './lib.mjs';
import { refresh, render, digest, urgentItems } from './status.mjs';
import { markSeen } from './nudge.mjs';

/** What Claude should know about crew, in as few words as possible. The user may never read the README. */
function tips(main) {
  return `crew rules: never edit or commit on ${main}; if anything above says Clash, raise it with the user before touching those files.
crew commands to suggest when they fit (one short line, not a list): /crew:start <issue> to begin (checks clashes, opens a draft PR) or resume; push after each working step; /crew:pause with a handover note when the user stops; /crew:finish when the issue's "Done when" is met (writes decisions to docs/, asks for review); /crew:review <pr> when a review waits; /crew:merge once approved; /crew:catchup after time away; /crew:status for the team; /crew:guard warn if area prompts annoy them; /crew:doctor if crew misbehaves. Read docs/ before changing shared shapes.`;
}

async function main() {
  let input = {};
  try { let raw = ''; for await (const c of process.stdin) raw += c; input = JSON.parse(raw || '{}'); } catch {}
  const root = repoRoot(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  if (!root) return;
  const cfg = loadConfig(root);
  if (!cfg) {
    // Plugin installed but this repo has no crew.json: one hint only if the project asked for crew.
    const sp = path.join(root, '.claude', 'settings.json');
    if (fs.existsSync(sp) && fs.readFileSync(sp, 'utf8').includes('crew@crew')) process.stdout.write('crew: this repo is set to use crew but has no crew.json yet. Run /crew:setup.\n');
    return;
  }
  const s = await refresh(root);
  let out = render(s);
  const seen = readCache(root, 'seen.json')?.at;
  const away = !seen || Date.now() - seen > 6 * 3600000 || new Date(seen).toDateString() !== new Date().toDateString();
  if (away && s.me && input.source !== 'compact') {
    const since = new Date(seen || Date.now() - 86400000).toISOString();
    out = `${render(s)}\n\n${await digest(root, since)}`;
  }
  writeCache(root, 'seen.json', { at: Date.now(), prev: seen || null }); // prev: the visit before this one, for /crew:catchup
  markSeen(root, urgentItems(s)); // shown here, so the mid-session alerts will not repeat them
  out += `\n\n${tips(cfg.mainBranch)}`;
  process.stdout.write(out.slice(0, 9500));
  // Keep the status line's stable copy in step with this plugin version.
  try {
    if (fs.existsSync(path.join(os.homedir(), '.claude', 'crew', 'statusline.json'))) (await import('./crew.mjs')).syncBin();
  } catch {}
}

main().catch((e) => process.stdout.write(`crew: could not load team status (${e.message}).\n`));
