// Bundles core/ into one plain file for the plugin's local server, so installing crew needs no build step.
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: { entry: '../core/server.ts', formats: ['es'], fileName: () => 'core.mjs' },
    outDir: '../plugin/server', emptyOutDir: false, minify: false, target: 'node20', copyPublicDir: false,
  },
});
