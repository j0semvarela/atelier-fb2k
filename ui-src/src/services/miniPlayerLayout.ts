import fb from 'foo-webview-sdk';
import { readStorage, writeStorage } from '@/utils/storage';

export type MiniMode = 'horizontal' | 'square';

export const MINI_MODE_KEY = 'atelier.miniMode';

export const MINI_MODE_DIMS: Record<MiniMode, { w: number; h: number }> = {
  horizontal: { w: 444, h: 124 },
  square: { w: 280, h: 280 },
};

export const MINI_MIN_SIZE = { w: 240, h: 112 } as const;

export function getStoredMiniMode(): MiniMode {
  return readStorage(MINI_MODE_KEY) === 'square' ? 'square' : 'horizontal';
}

export function saveMiniMode(mode: MiniMode): void {
  writeStorage(MINI_MODE_KEY, mode);
}

/** Resolves host DPI scale factor cleanly, falling back to `window.devicePixelRatio`. */
export async function resolveHostDpiScale(): Promise<number> {
  const fallback = Math.max(1, window.devicePixelRatio || 1);
  if (!fb.isAvailable()) return fallback;
  try {
    const dpiRes = await fb.ui.getDpiScale();
    if (dpiRes.success && typeof dpiRes.scale === 'number' && dpiRes.scale > 0) {
      return dpiRes.scale;
    }
  } catch {
    // Fallback to browser devicePixelRatio
  }
  return fallback;
}
