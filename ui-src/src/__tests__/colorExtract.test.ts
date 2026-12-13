// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DynamicPalette } from '@/types/models';

const { idbPaletteMock } = vi.hoisted(() => ({
  idbPaletteMock: {
    idbGetAllPalettes: vi.fn(async () => new Map<string, DynamicPalette>()),
    idbPutPalette: vi.fn(async () => {}),
    idbClearAll: vi.fn(async () => {}),
    idbDeleteKeys: vi.fn(async () => {}),
    idbGetArtworkBlob: vi.fn(async () => null),
    idbGetArtworkKeys: vi.fn(async () => new Set<string>()),
    idbPruneOldEntries: vi.fn(async () => ({ evictedArtworks: [] as string[] })),
    idbPutArtworkBlob: vi.fn(async () => {}),
  },
}));

vi.mock('@/services/artworkDb', () => idbPaletteMock);

import { artworkCache } from '@/services/artworkCache';
import {
  clearPaletteCache,
  DEFAULT_PALETTE,
  extractPaletteFromUrl,
  getCachedPaletteForPath,
  invalidatePalettePaths,
} from '@/utils/colorExtract';

function mockSolidCanvas(r: number, g: number, b: number) {
  const pixels = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
    pixels[i + 3] = 255;
  }
  const origCreateElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
    if (tagName === 'canvas') {
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: vi.fn(),
          getImageData: () => ({ data: pixels }),
        }),
      } as unknown as HTMLCanvasElement;
    }
    return origCreateElement(tagName);
  });
}

describe('colorExtract — error non-poisoning, generation safety & alias invalidation', () => {
  beforeEach(() => {
    clearPaletteCache();
    artworkCache.registerAlbumAliases([]);
    idbPaletteMock.idbPutPalette.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    clearPaletteCache();
    artworkCache.registerAlbumAliases([]);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not poison paletteByUrl or IDB after img.onerror so a retry succeeds cleanly', async () => {
    mockSolidCanvas(40, 120, 220);

    let attempt = 0;
    class FlakyImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        attempt++;
        const currentAttempt = attempt;
        queueMicrotask(() => {
          if (currentAttempt === 1) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }
    }
    vi.stubGlobal('Image', FlakyImage);

    const url = 'blob:retry-cover';
    const path = 'C:\\Music\\Retry\\01.flac';

    // 1) First load fails -> returns DEFAULT_PALETTE without poisoning paletteByUrl or IDB
    const first = await extractPaletteFromUrl(url, path);
    expect(first).toEqual(DEFAULT_PALETTE);
    expect(getCachedPaletteForPath(path)).toBeNull();
    expect(idbPaletteMock.idbPutPalette).not.toHaveBeenCalled();

    // 2) Second load for the SAME URL retries Image() and extracts real blue palette
    const second = await extractPaletteFromUrl(url, path);
    expect(attempt).toBe(2);
    expect(second).not.toEqual(DEFAULT_PALETTE);
    expect(getCachedPaletteForPath(path)).toEqual(second);
    expect(idbPaletteMock.idbPutPalette).toHaveBeenCalledTimes(1);
  });

  it('invalidates in-flight extraction after clearPaletteCache() without repopulating RAM or IDB', async () => {
    mockSolidCanvas(210, 80, 40);

    const pending: Array<{ onload: (() => void) | null }> = [];
    class DeferredImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        pending.push(this);
      }
    }
    vi.stubGlobal('Image', DeferredImage);

    const url = 'blob:stale-palette';
    const path = 'C:\\Music\\Stale\\01.flac';
    const promise = extractPaletteFromUrl(url, path);

    await Promise.resolve();
    clearPaletteCache();
    pending[0]?.onload?.();
    await promise;

    expect(getCachedPaletteForPath(path)).toBeNull();
    expect(idbPaletteMock.idbPutPalette).not.toHaveBeenCalled();
  });

  it('resolves canonical album aliases and clears linked URLs in invalidatePalettePaths()', async () => {
    mockSolidCanvas(50, 190, 90);

    let loads = 0;
    class OkImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        loads++;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', OkImage);

    const track1 = 'C:\\Music\\Alias\\01.flac';
    const track2 = 'C:\\Music\\Alias\\02.flac';
    artworkCache.registerAlbumAliases([
      {
        title: 'Alias Album',
        coverTrackPath: track1,
        tracks: [{ path: track1 }, { path: track2 }],
      },
    ]);

    const sharedUrl = 'http://fb2k/art/alias.jpg';
    const extracted = await extractPaletteFromUrl(sharedUrl, track1);
    expect(loads).toBe(1);
    expect(getCachedPaletteForPath(track2)).toEqual(extracted);

    // Invalidating track2 clears canonical album palette AND linked sharedUrl from paletteByUrl
    invalidatePalettePaths([track2]);
    expect(getCachedPaletteForPath(track1)).toBeNull();
    expect(getCachedPaletteForPath(track2)).toBeNull();

    // Next extraction for the same URL must re-decode the image instead of hitting stale paletteByUrl
    await extractPaletteFromUrl(sharedUrl, track1);
    expect(loads).toBe(2);
  });
});
