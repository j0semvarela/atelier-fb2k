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
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('foo-webview-sdk')) return 'vendor-sdk';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('react') || id.includes('scheduler') || id.includes('@tanstack')) {
            return 'vendor-react';
          }
          return 'vendor';
        },
      },
    },
  },
});
