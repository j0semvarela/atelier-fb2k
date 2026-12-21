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

describe('ambientThumb — shared 96px GPU texture cache', () => {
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
      for (let i = 0; i < 60; i++) {
        await buildAmbientThumb(`http://fb2k/art/cover-${i}.jpg`);
      }
      // Pure read on entry 0 must NOT mutate LRU order
      expect(getCachedAmbientThumb('http://fb2k/art/cover-0.jpg')).not.toBeNull();

      // Insert 61st entry -> entry 0 (oldest untouched) is evicted
      await buildAmbientThumb('http://fb2k/art/cover-60.jpg');
      expect(getCachedAmbientThumb('http://fb2k/art/cover-0.jpg')).toBeNull();
      expect(getCachedAmbientThumb('http://fb2k/art/cover-1.jpg')).not.toBeNull();

      // Calling buildAmbientThumb on entry 1 refreshes its LRU recency so entry 2 is evicted next
      await buildAmbientThumb('http://fb2k/art/cover-1.jpg');
      await buildAmbientThumb('http://fb2k/art/cover-61.jpg');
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

  it('samples luminance/saturation on sharp 96x96 BEFORE running the overscanned pre-blur pass', async () => {
    class InstantImage {
      crossOrigin = '';
      decoding = '';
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
      filters: string[];
      toDataURL: ReturnType<typeof vi.fn>;
    }> = [];

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        const idx = createdCanvases.length;
        const drawCalls: unknown[][] = [];
        const filters: string[] = [];
        const toDataURL = vi.fn(
          (type?: string) => `data:${type ?? 'image/png'};base64,canvas-${idx}`,
        );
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
          getImageData: vi.fn(() => {
            callOrder.push(`sample:${idx}`);
            const pixels = new Uint8ClampedArray(96 * 96 * 4);
            for (let i = 0; i < pixels.length; i += 4) {
              pixels[i] = 200;
              pixels[i + 1] = 100;
              pixels[i + 2] = 50;
              pixels[i + 3] = 255;
            }
            return { data: pixels };
          }),
        };
        const record = { width: 0, height: 0, drawCalls, filters, toDataURL };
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
    // Sharp sampling must happen on canvas 0 BEFORE downsample (canvas 1) and overscan blur (canvas 2)
    expect(callOrder).toEqual(['draw:0', 'sample:0', 'draw:1', 'draw:2']);
    expect(createdCanvases).toHaveLength(3);
    expect(createdCanvases[0].width).toBe(96);
    expect(createdCanvases[1].width).toBe(24);
    expect(createdCanvases[2].width).toBe(96);
    // Overscan draw (-18, -18, 132, 132) avoids dark edge vignettes with blur(6px)
    expect(createdCanvases[2].drawCalls[0].slice(1)).toEqual([-18, -18, 132, 132]);
    expect(createdCanvases[2].filters).toContain('blur(6px)');
    expect(createdCanvases[2].toDataURL).toHaveBeenCalledWith('image/png');
    expect(info?.dataUrl).toBe('data:image/png;base64,canvas-2');
    // Luminance/saturation come from the sharp 96x96 pixels (200, 100, 50)
    expect(info?.luminance).toBeCloseTo(
      0.2126 * (200 / 255) + 0.7152 * (100 / 255) + 0.0722 * (50 / 255),
      3,
    );
    expect(info?.saturation).toBeCloseTo((200 - 50) / 200, 3);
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
