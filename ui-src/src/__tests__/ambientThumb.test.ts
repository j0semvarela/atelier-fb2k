// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAmbientThumb,
  clearAmbientThumbCache,
  getCachedAmbientThumb,
  invalidateAmbientThumb,
} from '@/utils/ambientThumb';

describe('ambientThumb — shared 96px GPU texture cache', () => {
  beforeEach(() => {
    clearAmbientThumbCache();
  });

  afterEach(() => {
    clearAmbientThumbCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns null on empty input and falls back safely in non-DOM environments', async () => {
    const origImage = globalThis.Image;
    vi.stubGlobal('Image', undefined);
    try {
      expect(await buildAmbientThumb('')).toBeNull();
      expect(getCachedAmbientThumb('')).toBeNull();

      const info = await buildAmbientThumb('blob:cover-1');
      expect(info).not.toBeNull();
      expect(info?.dataUrl).toBe('blob:cover-1');
      expect(getCachedAmbientThumb('blob:cover-1')).toEqual(info);
    } finally {
      vi.stubGlobal('Image', origImage);
    }
  });

  it('keeps getCachedAmbientThumb pure while buildAmbientThumb refreshes LRU recency', async () => {
    const origImage = globalThis.Image;
    vi.stubGlobal('Image', undefined);
    try {
      for (let i = 0; i < 60; i++) {
        await buildAmbientThumb(`blob:cover-${i}`);
      }
      // Pure read on entry 0 must NOT mutate LRU order
      expect(getCachedAmbientThumb('blob:cover-0')).not.toBeNull();

      // Insert 61st entry -> entry 0 (oldest untouched) is evicted
      await buildAmbientThumb('blob:cover-60');
      expect(getCachedAmbientThumb('blob:cover-0')).toBeNull();
      expect(getCachedAmbientThumb('blob:cover-1')).not.toBeNull();

      // Calling buildAmbientThumb on entry 1 refreshes its LRU recency so entry 2 is evicted next
      await buildAmbientThumb('blob:cover-1');
      await buildAmbientThumb('blob:cover-61');
      expect(getCachedAmbientThumb('blob:cover-1')).not.toBeNull();
      expect(getCachedAmbientThumb('blob:cover-2')).toBeNull();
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
});
