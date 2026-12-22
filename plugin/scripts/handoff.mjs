#!/usr/bin/env node
// SessionEnd hook: when a chat did work on a task branch, leave a handoff on the crew board, from git alone (no model,
// no tokens). Done = this chat's commits, Changed = their files, Uncommitted = files not committed yet (never committed
// for you). Next / Watch out come from the scratch file Claude keeps as it works. Queued in the outbox, then sent in the
// background, so closing the chat never waits on GitHub and a failed post is retried at the next session start.
import fs from 'node:fs';
import { repoRoot, loadConfig, parseJson, readCache, writeCache } from './lib.mjs';
import { dropChat } from './chats.mjs';
import { buildHandoff, sessionWork, queue, flushLater, newCid, scratchFile } from './notes.mjs';

async function main() {
  let raw = '';
  for await (const c of process.stdin) raw += c;
  const input = parseJson(raw) || {};
  const root = repoRoot(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  if (!root) return;
  dropChat(root, input.session_id);
  const cfg = loadConfig(root);
  if (!cfg || cfg.error) return;
  const sessions = readCache(root, 'sessions.json') || {};
  const start = sessions[input.session_id];
  if (!start) return; // a chat crew never saw start: nothing to compare against
  const h = buildHandoff(sessionWork(root, start));
  if (!h) return;
  // Commit subjects, file names and the scratch lines go on the board: never if they look like a secret.
  try { if ((await import('./crew.mjs')).findSecretsInText(h.text).length) return; } catch {}
  queue(root, { cid: newCid(), kind: 'handoff', to: 'all', about: h.about, text: h.text });
  // The next chat starts from here, and writes its own Next / Watch out.
  delete sessions[input.session_id];
  writeCache(root, 'sessions.json', sessions);
  try { fs.rmSync(scratchFile(root), { force: true }); } catch {}
  flushLater(root);
}

if (process.argv[1]?.endsWith('handoff.mjs')) main().catch(() => {});
