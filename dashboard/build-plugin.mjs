// Builds the dashboard and the shared core into the plugin, so installing crew needs no build step.
// Run: npm run build:plugin (from dashboard/). Commit plugin/server/public and plugin/server/core.mjs.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const server = path.join(here, '..', 'plugin', 'server');
execSync('npx tsc -b && npx vite build', { cwd: here, stdio: 'inherit' });
execSync('npx vite build --config vite.server.config.ts', { cwd: here, stdio: 'inherit' });
fs.rmSync(path.join(server, 'public'), { recursive: true, force: true });
fs.cpSync(path.join(here, 'dist'), path.join(server, 'public'), { recursive: true });
console.log('plugin/server is up to date');
