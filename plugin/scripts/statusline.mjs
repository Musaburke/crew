#!/usr/bin/env node
// Status line: the user's own line first (unchanged), then crew's line from the cache.
// Reads only the cache so it stays instant; starts a background refresh when the cache is old.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { repoRoot, loadConfig, parseJson, readCache } from './lib.mjs';
import { line, versionBit } from './status.mjs';

let raw = '';
for await (const c of process.stdin) raw += c;
const input = parseJson(raw) || {};
const conf = parseJson(fs.existsSync(path.join(os.homedir(), '.claude', 'crew', 'statusline.json')) ? fs.readFileSync(path.join(os.homedir(), '.claude', 'crew', 'statusline.json'), 'utf8') : null) || {};
const out = [];
if (conf.inner) {
  const r = spawnSync(conf.inner, { input: raw, shell: true, encoding: 'utf8', timeout: 4000 });
  if (r.stdout?.trim()) out.push(r.stdout.replace(/\n+$/, ''));
}
const cwd = input.workspace?.current_dir || input.cwd || process.cwd();
const root = repoRoot(cwd);
if (root && loadConfig(root)) {
  const s = readCache(root, 'status.json');
  if (!s || Date.now() - s.at > 60000) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const child = spawn(process.execPath, [path.join(here, 'crew.mjs'), 'refresh'], { cwd: root, detached: true, stdio: 'ignore', env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
    child.unref();
  }
  const box = readCache(root, 'outbox.json');
  const ver = parseJson(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.claude-plugin', 'plugin.json'), 'utf8'))?.version;
  const seen = parseJson(fs.existsSync(path.join(os.homedir(), '.claude', 'crew', 'update.json')) ? fs.readFileSync(path.join(os.homedir(), '.claude', 'crew', 'update.json'), 'utf8') : 'null');
  const bit = versionBit(ver, seen?.latest);
  out.push(line(s) + (Array.isArray(box) && box.length ? ` · outbox ${box.length}` : '') + (bit ? ` · ${bit}` : ''));
}
process.stdout.write(out.join('\n'));
