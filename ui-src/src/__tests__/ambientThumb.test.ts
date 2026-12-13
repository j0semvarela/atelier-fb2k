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
          toDataURL: () => 'data:image/jpeg;base64,thumb',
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
});
