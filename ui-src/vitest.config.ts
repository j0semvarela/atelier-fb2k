import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/__tests__/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'lcov'],
      include: ['src/utils/**/*.ts', 'src/services/**/*.ts'],
      exclude: ['src/__tests__/**', 'src/types/**'],
      thresholds: {
        'src/utils/audioDsp.ts': { lines: 90, functions: 95 },
        'src/utils/hiresAuditCore.ts': { lines: 90, functions: 90 },
        'src/utils/hiresAudit.ts': { lines: 85 },
        'src/services/signalPath.ts': { lines: 90, functions: 95 },
        'src/services/audioEngine.ts': { lines: 85, functions: 90 },
        'src/utils/outputDevices.ts': { lines: 95, functions: 95 },
        'src/utils/storage.ts': { lines: 90, functions: 95 },
        'src/utils/math.ts': { lines: 100, functions: 100 },
      },
    },
  },
});
