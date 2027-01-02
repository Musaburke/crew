#!/usr/bin/env node
// A stand-in for the GitHub CLI in tests. Answers from the JSON file in CREW_FAKE_GH and logs every call.
// Each route: { "match": "issue view 5", "out": <json or text>, "code": 0 } or "outs": [...] for answers in turn.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const file = process.env.CREW_FAKE_GH;
const fx = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
const line = args.join(' ');
fs.appendFileSync(fx.log, `${JSON.stringify(args)}\n`);
const i = (fx.routes || []).findIndex((r) => line.startsWith(r.match));
if (i < 0) {
  if (/^(pr|issue) list /.test(line) && !/ (-q|--jq) /.test(line)) process.stdout.write('[]'); // as gh does when there are none
  process.exit(0);
}
const r = fx.routes[i];
let out = r.out;
if (r.outs) {
  const n = (r.used || 0);
  out = r.outs[Math.min(n, r.outs.length - 1)];
  r.used = n + 1;
  fs.writeFileSync(file, JSON.stringify(fx));
}
if (r.run) spawnSync('sh', ['-c', r.run], { stdio: 'ignore' }); // e.g. push a commit, as a real merge would
if (out !== undefined) process.stdout.write(typeof out === 'string' ? out : JSON.stringify(out));
if (r.err) process.stderr.write(r.err);
process.exit(r.code || 0);
