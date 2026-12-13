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
    setupFiles: ['src/__tests__/setupTests.ts'],
    include: ['src/__tests__/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'lcov'],
      include: [
        'src/utils/**/*.ts',
        'src/services/**/*.ts',
        'src/hooks/usePlayback.ts',
        'src/hooks/useLibrary.ts',
        'src/components/AudioConsole.tsx',
        'src/components/CoverArt.tsx',
        'src/components/StudioAnalyzerModal.tsx',
        'src/components/NowPlayingView.tsx',
      ],
      exclude: ['src/__tests__/**', 'src/types/**'],
      thresholds: {
        'src/utils/audioDsp.ts': { lines: 90, functions: 95 },
        'src/utils/hiresAuditCore.ts': { lines: 90, functions: 90 },
        'src/utils/hiresAudit.ts': { lines: 85 },
        'src/services/signalPath.ts': { lines: 90, functions: 95 },
        'src/services/audioEngine.ts': { lines: 85, functions: 90 },
        'src/services/diagLog.ts': { lines: 95, functions: 95 },
        'src/utils/outputDevices.ts': { lines: 95, functions: 95 },
        'src/utils/storage.ts': { lines: 90, functions: 95 },
        'src/utils/math.ts': { lines: 100, functions: 100 },
        'src/hooks/usePlayback.ts': { lines: 90, functions: 88 },
        'src/hooks/useLibrary.ts': { lines: 90, functions: 88 },
        'src/components/AudioConsole.tsx': { lines: 85, functions: 75 },
        'src/components/CoverArt.tsx': { lines: 90, functions: 90 },
        'src/components/StudioAnalyzerModal.tsx': { lines: 80, functions: 75 },
      },
    },
  },
});
