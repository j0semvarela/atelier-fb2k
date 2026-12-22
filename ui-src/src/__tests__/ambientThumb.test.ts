// @vitest-environment happy-dom
import React from 'react';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import {
  buildAmbientThumb,
  clearAmbientThumbCache,
  getCachedAmbientThumb,
  invalidateAmbientThumb,
  useAmbientThumbUrl,
} from '@/utils/ambientThumb';
import {
  NowPlayingBackdrop,
  useAmbientBackdrop,
} from '@/components/now-playing/NowPlayingBackdrop';

describe('ambientThumb — shared 32px GPU texture cache', () => {
  beforeEach(() => {
    clearAmbientThumbCache();
    clearDiagLog();
  });

  afterEach(() => {
    clearAmbientThumbCache();
    clearDiagLog();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns null on empty input and never exposes raw blob: URLs in non-DOM environments [EM-033, TM-030]', async () => {
    const origImage = globalThis.Image;
    vi.stubGlobal('Image', undefined);
    try {
      expect(await buildAmbientThumb('')).toBeNull();
      expect(getCachedAmbientThumb('')).toBeNull();

      // blob: URLs must NEVER be returned unretained when extraction is unavailable
      expect(await buildAmbientThumb('blob:cover-1')).toBeNull();
      expect(getCachedAmbientThumb('blob:cover-1')).toBeNull();

      // Non-blob HTTP URLs may still fall back safely in non-DOM environments
      const httpInfo = await buildAmbientThumb('http://fb2k/art/cover-1.jpg');
      expect(httpInfo).not.toBeNull();
      expect(httpInfo?.dataUrl).toBe('http://fb2k/art/cover-1.jpg');
      expect(getCachedAmbientThumb('http://fb2k/art/cover-1.jpg')).toEqual(httpInfo);
    } finally {
      vi.stubGlobal('Image', origImage);
    }
  });

  it('keeps getCachedAmbientThumb pure while buildAmbientThumb refreshes LRU recency', async () => {
    const origImage = globalThis.Image;
    vi.stubGlobal('Image', undefined);
    try {
      for (let i = 0; i < 128; i++) {
        await buildAmbientThumb(`http://fb2k/art/cover-${i}.jpg`);
      }
      // Pure read on entry 0 must NOT mutate LRU order
      expect(getCachedAmbientThumb('http://fb2k/art/cover-0.jpg')).not.toBeNull();

      // Insert 129th entry -> entry 0 (oldest untouched) is evicted
      await buildAmbientThumb('http://fb2k/art/cover-128.jpg');
      expect(getCachedAmbientThumb('http://fb2k/art/cover-0.jpg')).toBeNull();
      expect(getCachedAmbientThumb('http://fb2k/art/cover-1.jpg')).not.toBeNull();

      // Calling buildAmbientThumb on entry 1 refreshes its LRU recency so entry 2 is evicted next
      await buildAmbientThumb('http://fb2k/art/cover-1.jpg');
      await buildAmbientThumb('http://fb2k/art/cover-129.jpg');
      expect(getCachedAmbientThumb('http://fb2k/art/cover-1.jpg')).not.toBeNull();
      expect(getCachedAmbientThumb('http://fb2k/art/cover-2.jpg')).toBeNull();
    } finally {
      vi.stubGlobal('Image', origImage);
    }
  });

  it('returns null on img.onerror instead of leaking the raw source URL', async () => {
    class FailingImage {
      crossOrigin = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal('Image', FailingImage);

    const res = await buildAmbientThumb('blob:broken-cover');
    expect(res).toBeNull();
    expect(getCachedAmbientThumb('blob:broken-cover')).toBeNull();
  });

  it('discards stale in-flight builds after clearAmbientThumbCache() or invalidateAmbientThumb()', async () => {
    const pendingImages: Array<{ onload: (() => void) | null }> = [];
    class DeferredImage {
      crossOrigin = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        pendingImages.push(this);
      }
    }
    vi.stubGlobal('Image', DeferredImage);

    const fakeCtx = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(96 * 96 * 4).fill(128) })),
    };
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toDataURL: () => 'data:image/png;base64,thumb',
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    const p1 = buildAmbientThumb('blob:stale-1');
    clearAmbientThumbCache();
    pendingImages[0]?.onload?.();
    expect(await p1).toBeNull();
    expect(getCachedAmbientThumb('blob:stale-1')).toBeNull();

    const p2 = buildAmbientThumb('blob:stale-2');
    invalidateAmbientThumb('blob:stale-2');
    pendingImages[1]?.onload?.();
    expect(await p2).toBeNull();
    expect(getCachedAmbientThumb('blob:stale-2')).toBeNull();
  });

  it('downscales to <= 32x32 before getImageData, skips blur filter, and encodes WebP without PNG or blob:', async () => {
    class InstantImage {
      crossOrigin = '';
      decoding = '';
      naturalWidth = 1400;
      naturalHeight = 1400;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', InstantImage);

    const callOrder: string[] = [];
    const createdCanvases: Array<{
      width: number;
      height: number;
      drawCalls: unknown[][];
      sampleDims: Array<[number, number, number, number]>;
      filters: string[];
      toDataURL: ReturnType<typeof vi.fn>;
    }> = [];

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        const idx = createdCanvases.length;
        const drawCalls: unknown[][] = [];
        const sampleDims: Array<[number, number, number, number]> = [];
        const filters: string[] = [];
        const toDataURL = vi.fn((type?: string, quality?: number) => {
          callOrder.push(`encode:${idx}:${type ?? 'default'}:${quality ?? ''}`);
          return `data:${type ?? 'image/png'};base64,canvas-${idx}`;
        });
        let currentFilter = 'none';
        const ctx = {
          imageSmoothingEnabled: false,
          imageSmoothingQuality: 'low',
          get filter() {
            return currentFilter;
          },
          set filter(v: string) {
            currentFilter = v;
            filters.push(v);
          },
          drawImage: vi.fn((...args: unknown[]) => {
            drawCalls.push(args);
            callOrder.push(`draw:${idx}`);
          }),
          getImageData: vi.fn((sx: number, sy: number, sw: number, sh: number) => {
            sampleDims.push([sx, sy, sw, sh]);
            callOrder.push(`sample:${idx}`);
            const pixels = new Uint8ClampedArray(sw * sh * 4);
            for (let i = 0; i < pixels.length; i += 4) {
              pixels[i] = 200;
              pixels[i + 1] = 100;
              pixels[i + 2] = 50;
              pixels[i + 3] = 255;
            }
            return { data: pixels };
          }),
        };
        const record = { width: 0, height: 0, drawCalls, sampleDims, filters, toDataURL };
        createdCanvases.push(record);
        return {
          get width() {
            return record.width;
          },
          set width(v: number) {
            record.width = v;
          },
          get height() {
            return record.height;
          },
          set height(v: number) {
            record.height = v;
          },
          getContext: () => ctx,
          toDataURL,
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    const info = await buildAmbientThumb('blob:sharp-1400');
    expect(info).not.toBeNull();
    expect(createdCanvases).toHaveLength(1);
    const outCanvas = createdCanvases[0];
    expect(outCanvas.width).toBeLessThanOrEqual(32);
    expect(outCanvas.height).toBeLessThanOrEqual(32);
    expect(outCanvas.sampleDims).toHaveLength(1);
    expect(outCanvas.sampleDims[0][2]).toBeLessThanOrEqual(32);
    expect(outCanvas.sampleDims[0][3]).toBeLessThanOrEqual(32);
    expect(outCanvas.filters.some((f) => f.includes('blur'))).toBe(false);
    expect(outCanvas.toDataURL).not.toHaveBeenCalledWith('image/png');
    expect(outCanvas.toDataURL).toHaveBeenCalledTimes(1);
    const [mime, quality] = outCanvas.toDataURL.mock.calls[0] as [string, number];
    expect(mime).toBe('image/webp');
    expect(quality).toBeGreaterThanOrEqual(0.78);
    expect(quality).toBeLessThanOrEqual(0.82);
    expect(callOrder[0]).toBe('draw:0');
    expect(callOrder[1]).toBe('sample:0');
    expect(callOrder[2]).toMatch(/^encode:0:image\/webp:/);
    expect(info?.dataUrl.startsWith('data:image/webp;')).toBe(true);
    expect(info?.dataUrl.startsWith('blob:')).toBe(false);
    expect(info?.luminance).toBeCloseTo(
      0.2126 * (200 / 255) + 0.7152 * (100 / 255) + 0.0722 * (50 / 255),
      3,
    );
    expect(info?.saturation).toBeCloseTo((200 - 50) / 200, 3);
  });

  it('falls back from WebP to JPEG when canvas.toDataURL("image/webp") returns data:image/png', async () => {
    class InstantImage {
      crossOrigin = '';
      decoding = '';
      naturalWidth = 512;
      naturalHeight = 512;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', InstantImage);

    const toDataURL = vi.fn((type?: string, _quality?: number) => {
      if (type === 'image/webp') return 'data:image/png;base64,webp-unsupported';
      if (type === 'image/jpeg') return 'data:image/jpeg;base64,fallback-ok';
      return 'data:image/png;base64,unexpected';
    });
    const fakeCtx = {
      drawImage: vi.fn(),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(160),
      })),
    };
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toDataURL,
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    const info = await buildAmbientThumb('blob:webp-fallback');
    expect(toDataURL).toHaveBeenCalledTimes(2);
    expect(toDataURL.mock.calls[0][0]).toBe('image/webp');
    expect(toDataURL.mock.calls[1][0]).toBe('image/jpeg');
    expect(toDataURL.mock.calls[1][1]).toBeGreaterThanOrEqual(0.78);
    expect(toDataURL.mock.calls[1][1]).toBeLessThanOrEqual(0.85);
    expect(info?.dataUrl).toBe('data:image/jpeg;base64,fallback-ok');
  });

  it('caps concurrent Image loads at <= 2 across a burst of 8+ URLs and discards invalidated queued jobs', async () => {
    let activeLoads = 0;
    let maxActiveLoads = 0;
    const loadedUrls: string[] = [];
    const pending: Array<{
      url: string;
      onload: (() => void) | null;
      onerror: (() => void) | null;
    }> = [];

    class TrackedImage {
      crossOrigin = '';
      decoding = '';
      naturalWidth = 64;
      naturalHeight = 64;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(val: string) {
        loadedUrls.push(val);
        activeLoads++;
        maxActiveLoads = Math.max(maxActiveLoads, activeLoads);
        const entry = {
          url: val,
          onload: () => {
            activeLoads--;
            this.onload?.();
          },
          onerror: () => {
            activeLoads--;
            this.onerror?.();
          },
        };
        pending.push(entry);
      }
    }
    vi.stubGlobal('Image', TrackedImage);

    const fakeCtx = {
      drawImage: vi.fn(),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(140),
      })),
    };
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toDataURL: () => 'data:image/webp;base64,queued-ok',
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    const urls = Array.from({ length: 10 }, (_, i) => `blob:burst-${i}`);
    const promises = urls.map((u) => buildAmbientThumb(u));

    // Only 2 should be in flight immediately
    expect(maxActiveLoads).toBeLessThanOrEqual(2);
    expect(pending.length).toBe(2);

    // Invalidate a queued URL (burst-5) and an in-flight URL (burst-0)
    invalidateAmbientThumb('blob:burst-0');
    invalidateAmbientThumb('blob:burst-5');

    // Drain all pending loads as they are dispatched asynchronously
    let guard = 0;
    while (guard < 50) {
      while (pending.length > 0) {
        const next = pending.shift();
        next?.onload?.();
      }
      await new Promise((r) => setTimeout(r, 5));
      if (pending.length === 0 && activeLoads === 0) break;
      guard++;
    }

    const results = await Promise.all(promises);
    expect(maxActiveLoads).toBeLessThanOrEqual(2);
    expect(results[0]).toBeNull();
    expect(results[5]).toBeNull();
    expect(getCachedAmbientThumb('blob:burst-0')).toBeNull();
    expect(getCachedAmbientThumb('blob:burst-5')).toBeNull();
    // Invalidated queued URL should never even instantiate an Image load
    expect(loadedUrls).not.toContain('blob:burst-5');
    for (let i = 0; i < urls.length; i++) {
      if (i === 0 || i === 5) continue;
      expect(results[i]?.dataUrl).toBe('data:image/webp;base64,queued-ok');
    }
  });

  it('releases concurrency slots without deadlock after onerror and thrown processing errors', async () => {
    let activeLoads = 0;
    let maxActiveLoads = 0;
    let failEncodeUrl: string | null = 'blob:res-throw';

    class ControlledImage {
      crossOrigin = '';
      decoding = '';
      naturalWidth = 64;
      naturalHeight = 64;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(val: string) {
        activeLoads++;
        maxActiveLoads = Math.max(maxActiveLoads, activeLoads);
        queueMicrotask(() => {
          activeLoads--;
          if (val.includes('fail')) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }
    }
    vi.stubGlobal('Image', ControlledImage);

    let currentUrl = '';
    const fakeCtx = {
      drawImage: vi.fn((img: { _url?: string }) => {
        currentUrl = img._url ?? '';
      }),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(120),
      })),
    };
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toDataURL: () => {
            if (failEncodeUrl && currentUrl === failEncodeUrl) {
              failEncodeUrl = null;
              throw new Error('Encode boom');
            }
            return 'data:image/webp;base64,recovered';
          },
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    // Track URL on the image instance via subclassing
    class TaggedImage extends ControlledImage {
      _url = '';
      override set src(val: string) {
        this._url = val;
        super.src = val;
      }
    }
    vi.stubGlobal('Image', TaggedImage);

    const results = await Promise.all([
      buildAmbientThumb('blob:res-fail-1'),
      buildAmbientThumb('blob:res-fail-2'),
      buildAmbientThumb('blob:res-throw'),
      buildAmbientThumb('blob:res-ok-1'),
      buildAmbientThumb('blob:res-ok-2'),
      buildAmbientThumb('blob:res-ok-3'),
    ]);

    expect(maxActiveLoads).toBeLessThanOrEqual(2);
    expect(results[0]).toBeNull();
    expect(results[1]).toBeNull();
    expect(results[2]).toBeNull();
    expect(results[3]?.dataUrl).toBe('data:image/webp;base64,recovered');
    expect(results[4]?.dataUrl).toBe('data:image/webp;base64,recovered');
    expect(results[5]?.dataUrl).toBe('data:image/webp;base64,recovered');
  });

  it('[EM-032, EM-033, TM-030] scopes invalidation per URL, returns null for blob: on null 2d context, and covers useAmbientThumbUrl + NowPlayingBackdrop', async () => {
    const pendingImages = new Map<string, { onload: (() => void) | null }>();
    class DeferredImage {
      crossOrigin = '';
      decoding = '';
      naturalWidth = 96;
      naturalHeight = 96;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(val: string) {
        pendingImages.set(val, this);
      }
    }
    vi.stubGlobal('Image', DeferredImage);

    let returnNullCtx = false;
    const fakeCtx = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(96 * 96 * 4).fill(180) })),
    };
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => (returnNullCtx ? null : fakeCtx),
          toDataURL: () => 'data:image/png;base64,valid-thumb',
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    // 1) EM-032: invalidating blob:a must NOT discard in-flight blob:b
    const pA = buildAmbientThumb('blob:a');
    const pB = buildAmbientThumb('blob:b');
    invalidateAmbientThumb('blob:a');
    pendingImages.get('blob:a')?.onload?.();
    pendingImages.get('blob:b')?.onload?.();
    expect(await pA).toBeNull();
    expect((await pB)?.dataUrl).toBe('data:image/png;base64,valid-thumb');
    expect(getCachedAmbientThumb('blob:a')).toBeNull();
    expect(getCachedAmbientThumb('blob:b')?.dataUrl).toBe('data:image/png;base64,valid-thumb');

    // 2) EM-033 + TM-030: canvas.getContext('2d') === null on blob: returns null (never raw blob:)
    returnNullCtx = true;
    const pNullCtx = buildAmbientThumb('blob:cover-null-ctx');
    pendingImages.get('blob:cover-null-ctx')?.onload?.();
    expect(await pNullCtx).toBeNull();
    expect(getCachedAmbientThumb('blob:cover-null-ctx')).toBeNull();

    // 3) useAmbientThumbUrl returns cached data URL without JSX
    const { result, rerender } = renderHook(({ url }) => useAmbientThumbUrl(url), {
      initialProps: { url: 'blob:b' as string | null },
    });
    expect(result.current).toBe('data:image/png;base64,valid-thumb');
    rerender({ url: null });
    expect(result.current).toBeNull();

    // 4) Real NowPlayingBackdrop never mounts raw blob: on canvas failure, and unrelated invalidation does not freeze active backdrop
    returnNullCtx = false;
    function BackdropHarness({ coverUrl }: { coverUrl: string | null }) {
      const ambient = useAmbientBackdrop(coverUrl);
      return React.createElement(NowPlayingBackdrop, { ambient });
    }
    const view = render(React.createElement(BackdropHarness, { coverUrl: 'blob:active-cover' }));
    act(() => {
      returnNullCtx = true;
      pendingImages.get('blob:active-cover')?.onload?.();
    });
    await waitFor(() => {
      const imgs = Array.from(view.container.querySelectorAll('img'));
      expect(imgs.every((img) => !img.getAttribute('src')?.startsWith('blob:'))).toBe(true);
    });

    returnNullCtx = false;
    view.rerender(React.createElement(BackdropHarness, { coverUrl: 'blob:next-cover' }));
    invalidateAmbientThumb('blob:unrelated-cover');
    act(() => {
      pendingImages.get('blob:next-cover')?.onload?.();
    });
    await waitFor(() => {
      const curr = view.container.querySelector<HTMLImageElement>('img.np-art-backdrop.is-curr');
      expect(curr?.getAttribute('src')).toBe('data:image/png;base64,valid-thumb');
    });
  });

  it('[EM-092] ignores alpha=0 pixels, rejects naturalWidth=0 images, and logs canvas errors to diagLog', async () => {
    let natW = 96;
    let natH = 96;
    class ControlledImage {
      crossOrigin = '';
      decoding = '';
      naturalWidth = natW;
      naturalHeight = natH;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', ControlledImage);

    let throwOnToDataUrl = false;
    const fakeCtx = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => {
        const pixels = new Uint8ClampedArray(96 * 96 * 4);
        for (let i = 0; i < pixels.length; i += 4) {
          if ((i / 4) % 2 === 0) {
            // Transparent white pixel — must be ignored when averaging luminance/saturation
            pixels[i] = 255;
            pixels[i + 1] = 255;
            pixels[i + 2] = 255;
            pixels[i + 3] = 0;
          } else {
            // Opaque dark crimson pixel
            pixels[i] = 100;
            pixels[i + 1] = 20;
            pixels[i + 2] = 20;
            pixels[i + 3] = 255;
          }
        }
        return { data: pixels };
      }),
    };
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toDataURL: () => {
            if (throwOnToDataUrl) throw new Error('Tainted canvas');
            return 'data:image/png;base64,alpha-ok';
          },
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    // 1) Even indices are transparent white (alpha=0); only opaque pixels (100,20,20) count
    // Note: loop steps by 16 bytes (4 pixels), so index 0, 4, 8... are all alpha=0 unless we check non-zero alpha too
    // Make every 4th pixel opaque (100,20,20) and others transparent white!
    fakeCtx.getImageData.mockImplementationOnce(() => {
      const pixels = new Uint8ClampedArray(96 * 96 * 4);
      for (let i = 0; i < pixels.length; i += 4) {
        const px = i / 4;
        if (px % 8 === 0) {
          pixels[i] = 255;
          pixels[i + 1] = 255;
          pixels[i + 2] = 255;
          pixels[i + 3] = 0;
        } else {
          pixels[i] = 100;
          pixels[i + 1] = 20;
          pixels[i + 2] = 20;
          pixels[i + 3] = 255;
        }
      }
      return { data: pixels };
    });

    const info = await buildAmbientThumb('blob:alpha-mix');
    expect(info).not.toBeNull();
    const expectedLum = 0.2126 * (100 / 255) + 0.7152 * (20 / 255) + 0.0722 * (20 / 255);
    expect(info?.luminance).toBeCloseTo(expectedLum, 3);
    expect(info?.saturation).toBeCloseTo((100 - 20) / 100, 3);

    // 2) naturalWidth=0 image resolves null without caching
    natW = 0;
    natH = 0;
    expect(await buildAmbientThumb('blob:zero-dim')).toBeNull();
    expect(getCachedAmbientThumb('blob:zero-dim')).toBeNull();

    // 3) Thrown exception inside onload logs to diagLog('artwork') and returns null for blob:
    natW = 96;
    natH = 96;
    throwOnToDataUrl = true;
    expect(await buildAmbientThumb('blob:tainted')).toBeNull();
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'artwork',
          level: 'warn',
          message: 'Failed to generate ambient thumbnail',
          detail: 'Tainted canvas',
        }),
      ]),
    );
  });
});
