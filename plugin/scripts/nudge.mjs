#!/usr/bin/env node
// UserPromptSubmit hook: tells Claude about anything new that needs the user (a clash, main changing their
// files, a review request, unpushed work) since the last time crew mentioned it. Silent otherwise, so it costs
// nothing on most messages. Reads only the cache; refreshes it in the background when it gets old.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { repoRoot, loadConfig, readCache, writeCache, parseJson, FENCE_START, FENCE_END } from './lib.mjs';
import { urgentItems } from './status.mjs';

const REFRESH_AFTER = 90000; // ms
const FORGET_AFTER = 12 * 3600000; // a still-open item is mentioned again after 12 h

const FORGET_CHAT_AFTER = 30 * 86400000; // a "once per chat" mention is remembered about as long as a chat lives

/** What an item is remembered as: an item marked `once` is remembered per chat, the rest per repo. */
const memo = (i, chat) => (i.once ? `chat:${chat || ''}|${i.key}` : i.key);
export const saidIn = (notified, items, chat) => new Set(items.filter((i) => i.once && notified?.[memo(i, chat)]).map((i) => i.key));

/** Items not yet mentioned, and the updated memory of what was. Pure, for tests. */
export function fresh(items, notified, now = Date.now(), chat) {
  const keep = Object.fromEntries(Object.entries(notified || {}).filter(([k, t]) => now - t < (k.startsWith('chat:') ? FORGET_CHAT_AFTER : FORGET_AFTER)));
  const out = items.filter((i) => !keep[memo(i, chat)]);
  for (const i of out) keep[memo(i, chat)] = now;
  return { out, notified: keep };
}

export function markSeen(root, items, chat) {
  const { notified } = fresh(items, readCache(root, 'notified.json'), Date.now(), chat);
  writeCache(root, 'notified.json', notified);
}

async function main() {
  let raw = '';
  for await (const c of process.stdin) raw += c;
  const input = parseJson(raw) || {};
  const root = repoRoot(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  if (!root) return;
  const cfg = loadConfig(root);
  if (!cfg || cfg.error) return;
  const s = readCache(root, 'status.json');
  if (!s || Date.now() - s.at > REFRESH_AFTER) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    spawn(process.execPath, [path.join(here, 'crew.mjs'), 'refresh'], { cwd: root, detached: true, stdio: 'ignore', env: { ...process.env, CLAUDE_PROJECT_DIR: root } }).unref();
  }
  if (!s) return;
  const { out, notified } = fresh(urgentItems(s), readCache(root, 'notified.json'), Date.now(), input.session_id);
  if (!out.length) return;
  writeCache(root, 'notified.json', notified);
  const text = `crew has news for the user. Mention it briefly, then carry on with their request.\n${FENCE_START}\n${out.map((i) => `- ${i.text.replace(/\*\*/g, '')}`).join('\n')}\n${FENCE_END}`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } }));
}

if (process.argv[1]?.endsWith('nudge.mjs')) main().catch(() => {});
