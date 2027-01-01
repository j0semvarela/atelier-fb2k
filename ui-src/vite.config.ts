import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const defaultOutDir = path.resolve(__dirname, 'dist');
const resolvedOutDir = process.env.ATELIER_OUT_DIR
  ? path.resolve(process.env.ATELIER_OUT_DIR)
  : defaultOutDir;

const normalizePath = (target: string): string =>
  process.platform === 'win32' ? path.resolve(target).toLowerCase() : path.resolve(target);

const isDefaultOutDir = normalizePath(resolvedOutDir) === normalizePath(defaultOutDir);
const isStagingDir = process.env.ATELIER_STAGING_DIR === '1';

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: resolvedOutDir,
    emptyOutDir: isDefaultOutDir || isStagingDir,
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (
            norm.endsWith('/src/classical/composersData.ts') ||
            norm.endsWith('/src/classical/composerDictionary.ts') ||
            norm.endsWith('/src/classical/performerRoles.ts')
          ) {
            return 'classical-data';
          }
          if (!norm.includes('node_modules')) return undefined;
          if (norm.includes('foo-webview-sdk')) return 'vendor-sdk';
          if (norm.includes('lucide-react')) return 'vendor-icons';
          if (norm.includes('react') || norm.includes('scheduler') || norm.includes('@tanstack')) {
            return 'vendor-react';
          }
          return 'vendor';
        },
      },
    },
  },
});
