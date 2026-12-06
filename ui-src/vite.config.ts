import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const resolvedOutDir = process.env.ATELIER_OUT_DIR
  ? path.resolve(process.env.ATELIER_OUT_DIR)
  : path.resolve(__dirname, 'dist');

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
    emptyOutDir: true,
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
