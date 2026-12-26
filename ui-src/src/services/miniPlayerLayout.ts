import fb from 'foo-webview-sdk';
import { logDiag } from '@/services/diagLog';
import { clamp } from '@/utils/math';
import { readStorage, writeStorage } from '@/utils/storage';

export type MiniMode = 'horizontal' | 'square';

export const MINI_MODE_KEY = 'atelier.miniMode';
export const MINI_SQUARE_REST_TEXT_KEY = 'atelier.miniSquareRestText';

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

export function getStoredMiniSquareRestText(): boolean {
  return readStorage(MINI_SQUARE_REST_TEXT_KEY) !== 'false';
}

export function saveMiniSquareRestText(show: boolean): void {
  writeStorage(MINI_SQUARE_REST_TEXT_KEY, show ? 'true' : 'false');
}

/** Safe physical Windows DPI scale bounds (100%–400%). */
export const MIN_HOST_DPI_SCALE = 1;
export const MAX_HOST_DPI_SCALE = 4;

function sanitizeDpiScale(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return clamp(raw, MIN_HOST_DPI_SCALE, MAX_HOST_DPI_SCALE);
}

/** Resolves host DPI scale factor cleanly within `[1, 4]`, falling back to `window.devicePixelRatio`. */
export async function resolveHostDpiScale(): Promise<number> {
  const browserDpr = typeof window !== 'undefined' ? window.devicePixelRatio : MIN_HOST_DPI_SCALE;
  const fallback = sanitizeDpiScale(browserDpr) ?? MIN_HOST_DPI_SCALE;
  if (!fb.isAvailable()) return fallback;
  try {
    const dpiRes = await fb.ui.getDpiScale();
    if (dpiRes.success) {
      const scale = sanitizeDpiScale(dpiRes.scale);
      if (scale !== null) {
        return scale;
      }
      logDiag('settings', 'Host returned invalid DPI scale', String(dpiRes.scale));
    } else {
      const code = typeof dpiRes.code === 'string' && dpiRes.code.trim() ? dpiRes.code.trim() : '';
      const error =
        typeof dpiRes.error === 'string' && dpiRes.error.trim() ? dpiRes.error.trim() : '';
      const detail = code && error ? `${code}: ${error}` : error || code || 'success=false';
      logDiag('settings', 'Host DPI scale query failed', detail);
    }
  } catch (err) {
    logDiag('settings', 'Failed to query host DPI scale', err);
  }
  return fallback;
}
