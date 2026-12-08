import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** version.json: which build this is (the entry file's name, which changes whenever the code does). An open
 * dashboard compares it with its own script to know a newer crew is live. A static file: no GitHub call, no cost. */
const version = (): Plugin => ({
  name: 'crew-version',
  apply: 'build',
  generateBundle(_, bundle) {
    const entry = Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry);
    if (entry) this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: entry.fileName.split('/').pop() }) + '\n' });
  },
});

export default defineConfig({
  plugins: [react(), version()],
  server: { host: '127.0.0.1', port: 5180, strictPort: true },
});
