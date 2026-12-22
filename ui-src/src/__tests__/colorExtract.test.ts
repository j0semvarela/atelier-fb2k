// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import type { DynamicPalette } from '@/types/models';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

const { idbPaletteMock } = vi.hoisted(() => ({
  idbPaletteMock: {
    idbGetAllPalettes: vi.fn(async () => new Map<string, DynamicPalette>()),
    idbPutPalette: vi.fn(async () => true),
    idbClearAll: vi.fn(async () => {}),
    idbDeleteKeys: vi.fn(async () => {}),
    idbGetArtworkBlob: vi.fn(async () => null),
    idbGetArtworkKeys: vi.fn(async () => new Set<string>()),
    idbPruneOldEntries: vi.fn(async () => ({ evictedArtworks: [] as string[] })),
    idbPutArtworkBlob: vi.fn(async () => true),
  },
}));

vi.mock('@/services/artworkDb', () => idbPaletteMock);

import { artworkCache } from '@/services/artworkCache';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import {
  clearPaletteCache,
  DEFAULT_PALETTE,
  extractPaletteFromUrl,
  getCachedPaletteForPath,
  invalidatePalettePaths,
} from '@/utils/colorExtract';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function wcagContrast(hexA: string, hexB: string): number {
  const lum = (hex: string) => {
    const [r, g, b] = hexToRgb(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = lum(hexA);
  const l2 = lum(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function rgbSaturation(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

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
    resetMockFbSdk(fbMock);
    clearPaletteCache();
    clearDiagLog();
    artworkCache.registerAlbumAliases([]);
    idbPaletteMock.idbPutPalette.mockReset().mockResolvedValue(true);
  });

  afterEach(() => {
    clearPaletteCache();
    clearDiagLog();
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

  it('[TM-026, kill 11.7C:M09] discards invalidated pathA in flight without touching sibling pathB', async () => {
    mockSolidCanvas(60, 170, 220);

    const pending = new Map<string, { onload: (() => void) | null }>();
    class DeferredImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(val: string) {
        pending.set(val, this);
      }
    }
    vi.stubGlobal('Image', DeferredImage);

    const pathA = 'C:\\Music\\Targeted\\A.flac';
    const pathB = 'C:\\Music\\Targeted\\B.flac';
    const pA = extractPaletteFromUrl('blob:a', pathA);
    const pB = extractPaletteFromUrl('blob:b', pathB);

    await Promise.resolve();
    invalidatePalettePaths([pathA]);

    pending.get('blob:a')?.onload?.();
    pending.get('blob:b')?.onload?.();
    await Promise.all([pA, pB]);

    expect(getCachedPaletteForPath(pathA)).toBeNull();
    expect(idbPaletteMock.idbPutPalette).not.toHaveBeenCalledWith(
      expect.stringContaining('targeted\\a.flac'),
      expect.anything(),
    );
    expect(getCachedPaletteForPath(pathB)).not.toBeNull();
  });

  it('[EM-039] enforces LRU cap on paletteByPath and cleans evicted URLs from urlsByPathKey', async () => {
    vi.useFakeTimers();
    try {
      mockSolidCanvas(80, 140, 200);
      class OkImage {
        crossOrigin = '';
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_val: string) {
          queueMicrotask(() => this.onload?.());
        }
      }
      vi.stubGlobal('Image', OkImage);

      for (let i = 0; i < 605; i++) {
        const p = extractPaletteFromUrl(`blob:lru-pal-${i}`, `C:\\Music\\LruPal\\${i}.flac`);
        await vi.runAllTimersAsync();
        await p;
      }
      expect(getCachedPaletteForPath('C:\\Music\\LruPal\\0.flac')).toBeNull();
      expect(getCachedPaletteForPath('C:\\Music\\LruPal\\604.flac')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('[EM-040] ensures WCAG 2.1 contrast >= 4.5:1 for accent & accentBright on saturated red and blue covers', async () => {
    class OkImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', OkImage);

    const cases: Array<{ name: string; rgb: [number, number, number]; url: string }> = [
      { name: 'saturated red #dc2828', rgb: [0xdc, 0x28, 0x28], url: 'blob:wcag-red' },
      { name: 'saturated blue #0018a8', rgb: [0x00, 0x18, 0xa8], url: 'blob:wcag-blue' },
    ];

    for (const c of cases) {
      mockSolidCanvas(c.rgb[0], c.rgb[1], c.rgb[2]);
      const pal = await extractPaletteFromUrl(c.url);
      for (const bg of [pal.canvasTop, pal.canvasMid, pal.canvasBottom]) {
        expect(wcagContrast(pal.accent, bg), `${c.name} accent vs ${bg}`).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(
          wcagContrast(pal.accentBright, bg),
          `${c.name} accentBright vs ${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      // Must preserve chroma instead of collapsing to pure white/gray
      expect(rgbSaturation(pal.accent), `${c.name} saturation`).toBeGreaterThan(0.2);
    }
  });

  it('[EM-086, EM-087] does not persist 0x0 or fully transparent covers and never emits #NaNNaNNaN', async () => {
    // 1) 0x0 image
    class ZeroImage {
      crossOrigin = '';
      naturalWidth = 0;
      naturalHeight = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', ZeroImage);
    const zeroPath = 'C:\\Music\\Empty\\zero.flac';
    const zeroPal = await extractPaletteFromUrl('blob:zero', zeroPath);
    expect(zeroPal).toEqual(DEFAULT_PALETTE);
    expect(getCachedPaletteForPath(zeroPath)).toBeNull();
    expect(idbPaletteMock.idbPutPalette).not.toHaveBeenCalled();

    // 2) 100% transparent image (alpha = 0)
    class OkImage {
      crossOrigin = '';
      naturalWidth = 64;
      naturalHeight = 64;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', OkImage);
    const origCreateElement = document.createElement.bind(document);
    const transparent = new Uint8ClampedArray(64 * 64 * 4);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: vi.fn(), getImageData: () => ({ data: transparent }) }),
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });
    const transPath = 'C:\\Music\\Empty\\trans.flac';
    expect(await extractPaletteFromUrl('blob:trans', transPath)).toEqual(DEFAULT_PALETTE);
    expect(getCachedPaletteForPath(transPath)).toBeNull();
    expect(idbPaletteMock.idbPutPalette).not.toHaveBeenCalled();

    // 3) Flat array containing NaN must NOT emit #NaNNaNNaN (EM-087)
    const nanPixels = new Array<number>(64 * 64 * 4).fill(NaN);
    for (let i = 3; i < nanPixels.length; i += 4) {
      nanPixels[i] = 255;
    }
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: vi.fn(), getImageData: () => ({ data: nanPixels }) }),
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });
    const nanPal = await extractPaletteFromUrl('blob:nan-pixels');
    for (const val of [
      nanPal.accent,
      nanPal.accentBright,
      nanPal.canvasTop,
      nanPal.canvasMid,
      nanPal.canvasBottom,
    ]) {
      expect(val).not.toMatch(/NaN/i);
      expect(val).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('[EM-088, EM-092] normalizes Windows path variants, deduplicates concurrent imageUrl decodes across invalidated pathA/valid pathB, and logs errors', async () => {
    mockSolidCanvas(60, 170, 220);

    let imageCreates = 0;
    const pending: Array<{ onload: (() => void) | null }> = [];
    class DeferredImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        imageCreates++;
        pending.push(this);
      }
    }
    vi.stubGlobal('Image', DeferredImage);

    // 1) Deduplicate concurrent decodes for the same imageUrl with different pathKeys
    const pathA = 'C:/Music/Dedup/A.flac';
    const pathB = 'file:///C:/Music/Dedup/B.flac';
    const sharedUrl = 'blob:dedup-shared';
    const pA = extractPaletteFromUrl(sharedUrl, pathA);
    const pB = extractPaletteFromUrl(sharedUrl, pathB);
    await Promise.resolve();
    expect(imageCreates).toBe(1);

    invalidatePalettePaths([pathA]);
    pending[0]?.onload?.();
    await Promise.all([pA, pB]);

    expect(getCachedPaletteForPath(pathA)).toBeNull();
    expect(getCachedPaletteForPath('c:\\music\\dedup\\b.flac')).not.toBeNull();
    expect(getCachedPaletteForPath('file://C:\\Music\\Dedup\\B.flac')).not.toBeNull();

    // 2) Exception in onload logs to diagLog('artwork')
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            drawImage: vi.fn(),
            getImageData: () => {
              throw new Error('color read failed');
            },
          }),
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });
    const pErr = extractPaletteFromUrl('blob:throw-pal');
    await Promise.resolve();
    pending[1]?.onload?.();
    expect(await pErr).toEqual(DEFAULT_PALETTE);
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'artwork',
          level: 'warn',
          detail: 'color read failed',
        }),
      ]),
    );
  });

  it('[PERF-09] captures Blob synchronously, uses createImageBitmap with 0 new Image(), always closes bitmap, enforces WCAG >= 4.5:1, and cleans in-flight map on reject', async () => {
    vi.useFakeTimers();
    try {
      const sampleBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' });
      const url = 'blob:bitmap-fast-1';
      let currentBlob: Blob | null = sampleBlob;
      const getBlobSpy = vi
        .spyOn(artworkCache, 'getBlobForUrl')
        .mockImplementation((u) => (u === url ? currentBlob : null));

      let imageCtorCalls = 0;
      class GuardedImage {
        constructor() {
          imageCtorCalls++;
        }
      }
      vi.stubGlobal('Image', GuardedImage);

      const closeSpy = vi.fn();
      const createBitmapMock = vi.fn(async () => ({
        width: 64,
        height: 64,
        close: closeSpy,
      }));
      vi.stubGlobal('createImageBitmap', createBitmapMock);

      const idleCallbacks: Array<() => void> = [];
      vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
        idleCallbacks.push(cb);
        return idleCallbacks.length;
      });
      vi.stubGlobal('cancelIdleCallback', vi.fn());

      // Saturated red cover to confirm WCAG AA >= 4.5:1
      mockSolidCanvas(0xdc, 0x28, 0x28);

      // 1) Normal flow: Blob captured synchronously BEFORE idle callback runs
      const promise = extractPaletteFromUrl(url);
      expect(getBlobSpy).toHaveBeenCalledWith(url);
      // Simulate revocation AFTER synchronous call entry, BEFORE idle callback fires
      currentBlob = null;
      expect(createBitmapMock).not.toHaveBeenCalled();
      expect(idleCallbacks.length).toBeGreaterThan(0);

      // Run idle callback -> createImageBitmap invoked once with captured Blob, 0 new Image(), bitmap closed
      idleCallbacks.shift()!();
      const pal = await promise;
      expect(imageCtorCalls).toBe(0);
      expect(createBitmapMock).toHaveBeenCalledTimes(1);
      expect(createBitmapMock).toHaveBeenCalledWith(sampleBlob);
      expect(closeSpy).toHaveBeenCalledTimes(1);
      for (const bg of [pal.canvasTop, pal.canvasMid, pal.canvasBottom]) {
        expect(wcagContrast(pal.accent, bg)).toBeGreaterThanOrEqual(4.5);
        expect(wcagContrast(pal.accentBright, bg)).toBeGreaterThanOrEqual(4.5);
      }

      // 2) Canvas processing error must STILL close bitmap in finally
      const errCloseSpy = vi.fn();
      const errUrl = 'blob:bitmap-canvas-err';
      currentBlob = sampleBlob;
      getBlobSpy.mockImplementation((u) => (u === errUrl ? currentBlob : null));
      createBitmapMock.mockResolvedValueOnce({ width: 64, height: 64, close: errCloseSpy });
      const origCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        if (tagName === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext: () => ({
              drawImage: () => {
                throw new Error('draw boom');
              },
              getImageData: () => ({ data: new Uint8ClampedArray(64 * 64 * 4) }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return origCreateElement(tagName);
      });

      const errPromise = extractPaletteFromUrl(errUrl);
      idleCallbacks.shift()!();
      expect(await errPromise).toEqual(DEFAULT_PALETTE);
      expect(errCloseSpy).toHaveBeenCalledTimes(1);

      // 3) Rejected createImageBitmap cleans in-flight map so retry succeeds
      const retryUrl = 'blob:bitmap-reject-retry';
      const retryCloseSpy = vi.fn();
      getBlobSpy.mockImplementation((u) => (u === retryUrl ? sampleBlob : null));
      createBitmapMock
        .mockRejectedValueOnce(new Error('decode failed'))
        .mockResolvedValueOnce({ width: 64, height: 64, close: retryCloseSpy });
      mockSolidCanvas(40, 120, 220);

      const pFail = extractPaletteFromUrl(retryUrl);
      idleCallbacks.shift()!();
      expect(await pFail).toEqual(DEFAULT_PALETTE);

      const pRetry = extractPaletteFromUrl(retryUrl);
      idleCallbacks.shift()!();
      const retryPal = await pRetry;
      expect(retryPal).not.toEqual(DEFAULT_PALETTE);
      expect(retryCloseSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('[PERF-09] falls back cleanly to new Image() when createImageBitmap is unavailable or Blob is absent, deferring extraction work', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('createImageBitmap', undefined);
      vi.spyOn(artworkCache, 'getBlobForUrl').mockReturnValue(null);

      let drawCalls = 0;
      const origCreateElement = document.createElement.bind(document);
      const pixels = new Uint8ClampedArray(64 * 64 * 4);
      for (let i = 0; i < pixels.length; i += 4) {
        pixels[i] = 50;
        pixels[i + 1] = 180;
        pixels[i + 2] = 90;
        pixels[i + 3] = 255;
      }
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        if (tagName === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext: () => ({
              drawImage: () => {
                drawCalls++;
              },
              getImageData: () => ({ data: pixels }),
            }),
          } as unknown as HTMLCanvasElement;
        }
        return origCreateElement(tagName);
      });

      const imgs: Array<{ onload: (() => void) | null }> = [];
      class FallbackImage {
        crossOrigin = '';
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) {
          imgs.push(this);
        }
      }
      vi.stubGlobal('Image', FallbackImage);

      const idleCallbacks: Array<() => void> = [];
      vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
        idleCallbacks.push(cb);
        return idleCallbacks.length;
      });

      const promise = extractPaletteFromUrl('blob:fallback-no-bitmap');
      expect(imgs.length).toBe(1);

      // Firing onload must defer canvas drawImage/clustering to idle callback, NOT run synchronously
      imgs[0].onload?.();
      expect(drawCalls).toBe(0);
      expect(idleCallbacks.length).toBeGreaterThan(0);

      idleCallbacks.shift()!();
      const pal = await promise;
      expect(drawCalls).toBe(1);
      expect(pal).not.toEqual(DEFAULT_PALETTE);
    } finally {
      vi.useRealTimers();
    }
  });
});
