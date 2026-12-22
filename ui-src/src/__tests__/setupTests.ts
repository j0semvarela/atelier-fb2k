import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { resetVolumeState } from '@/services/volumeStore';

function invokeOptionalReset(mod: Record<string, unknown>, exportName: string): void {
  if (!Object.prototype.hasOwnProperty.call(mod, exportName)) return;
  try {
    const fn = mod[exportName];
    if (typeof fn === 'function') {
      (fn as () => void)();
    }
  } catch {
    // Ignore Vitest partial vi.mock namespace proxy traps for unmocked exports
  }
}

afterEach(async () => {
  resetVolumeState();
  if (typeof document !== 'undefined') {
    cleanup();
  }

  const diagMod = (await import('@/services/diagLog')) as Record<string, unknown>;
  invokeOptionalReset(diagMod, 'clearDiagLog');

  const audioMod = (await import('@/services/audioEngine')) as Record<string, unknown>;
  invokeOptionalReset(audioMod, 'clearHostRuntimeCapabilitiesCache');

  const fbActionsMod = (await import('@/services/fbActions')) as Record<string, unknown>;
  invokeOptionalReset(fbActionsMod, 'clearAlbumExtraMetaCache');
  invokeOptionalReset(fbActionsMod, '__resetFbActionsStateForTest');

  vi.restoreAllMocks();
});
