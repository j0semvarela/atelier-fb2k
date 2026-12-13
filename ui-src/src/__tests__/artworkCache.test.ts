// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

const { idbMock } = vi.hoisted(() => ({
  idbMock: {
    idbClearAll: vi.fn(async () => {}),
    idbDeleteKeys: vi.fn(async () => {}),
    idbGetArtworkBlob: vi.fn(async () => null as Blob | null),
    idbGetArtworkKeys: vi.fn(async () => new Set<string>()),
    idbPruneOldEntries: vi.fn(async () => ({ evictedArtworks: [] as string[] })),
    idbPutArtworkBlob: vi.fn(async () => {}),
  },
}));

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});
vi.mock('@/services/artworkDb', () => idbMock);

import {
  artworkCache,
  CANONICAL_COVER_SIZE,
  NOW_PLAYING_COVER_SIZE,
  normalizeArtworkKey,
} from '@/services/artworkCache';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import {
  buildAmbientThumb,
  getCachedAmbientThumb,
  invalidateAmbientThumb,
} from '@/utils/ambientThumb';

describe('artworkCache — 3-tier LRU, aliasing & lifecycle', () => {
  let objUrlCounter = 0;
  const revokedUrls: string[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    objUrlCounter = 0;
    revokedUrls.length = 0;

    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);

    idbMock.idbClearAll.mockReset().mockResolvedValue(undefined);
    idbMock.idbDeleteKeys.mockReset().mockResolvedValue(undefined);
    idbMock.idbGetArtworkBlob.mockReset().mockResolvedValue(null);
    idbMock.idbPutArtworkBlob.mockReset().mockResolvedValue(undefined);

    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:mock-${++objUrlCounter}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revokedUrls.push(url);
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        blob: async () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' }),
      })),
    );

    artworkCache.clear(true, false);
    artworkCache.registerAlbumAliases([]);
    clearDiagLog();
  });

  afterEach(() => {
    artworkCache.clear(false, false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('uses crisp Retina canonical (720px) and Now Playing (1400px) resolution tiers', () => {
    expect(CANONICAL_COVER_SIZE).toBe(720);
    expect(NOW_PLAYING_COVER_SIZE).toBe(1400);
  });

  it('aliases all tracks of a named multi-track album to its canonical cover key', () => {
    artworkCache.registerAlbumAliases([
      {
        title: 'In Rainbows',
        coverTrackPath: 'C:\\Music\\In Rainbows\\01 15 Step.flac',
        tracks: [
          { path: 'C:\\Music\\In Rainbows\\01 15 Step.flac' },
          { path: 'C:\\Music\\In Rainbows\\02 Bodysnatchers.flac' },
        ],
      },
      {
        title: 'Unknown Album',
        coverTrackPath: 'C:\\Music\\Loose\\a.flac',
        tracks: [{ path: 'C:\\Music\\Loose\\a.flac' }, { path: 'C:\\Music\\Loose\\b.flac' }],
      },
    ]);

    const canon = normalizeArtworkKey('C:\\Music\\In Rainbows\\01 15 Step.flac');
    expect(artworkCache.resolveCanonicalKey('C:\\Music\\In Rainbows\\02 Bodysnatchers.flac')).toBe(
      canon,
    );
    // Unknown Album tracks must stay independent so loose singles don't share one cover
    expect(artworkCache.resolveCanonicalKey('C:\\Music\\Loose\\b.flac')).toBe(
      normalizeArtworkKey('C:\\Music\\Loose\\b.flac'),
    );
  });

  it('batches host fetches, persists to IDB, and serves subsequent hits at 0ms from memory', async () => {
    const track1 = 'C:\\Music\\AlbumA\\01.flac';
    const track2 = 'C:\\Music\\AlbumA\\02.flac';
    artworkCache.registerAlbumAliases([
      {
        title: 'Album A',
        coverTrackPath: track1,
        tracks: [{ path: track1 }, { path: track2 }],
      },
    ]);

    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: track1, available: true, dataUrl: 'http://fb2k/art/album-a.jpg' }],
    });

    const listener1 = vi.fn();
    const listener2 = vi.fn();
    artworkCache.request(track1, listener1);
    artworkCache.request(track2, listener2);

    await vi.runAllTimersAsync();

    expect(fbMock.artwork.getFb2kUrlByPathBatch).toHaveBeenCalledTimes(1);
    expect(listener1).toHaveBeenCalledWith('blob:mock-1');
    expect(listener2).toHaveBeenCalledWith('blob:mock-1');
    expect(idbMock.idbPutArtworkBlob).toHaveBeenCalledTimes(1);

    // Synchronous 0ms memory hit for both canonical and aliased tracks
    expect(artworkCache.getCached(track1)).toBe('blob:mock-1');
    expect(artworkCache.getCached(track2)).toBe('blob:mock-1');
  });

  it('protects retained covers from LRU eviction while revoking unretained oldest entries', async () => {
    const retainedPath = 'C:\\Music\\Evict\\0000.flac';
    const unretainedOldest = 'C:\\Music\\Evict\\0001.flac';
    artworkCache.retain(retainedPath);

    // Fill 602 entries via batched host fetch (> MAX_MEM_ENTRIES = 600)
    const paths = Array.from(
      { length: 602 },
      (_, i) => `C:\\Music\\Evict\\${String(i).padStart(4, '0')}.flac`,
    );
    fbMock.artwork.getFb2kUrlByPathBatch.mockImplementation(async (items) => ({
      success: true,
      artworks: items.map((it) => {
        const p = typeof it === 'string' ? it : it.path;
        return {
          path: p,
          available: true,
          dataUrl: `http://fb2k/art/${encodeURIComponent(p)}`,
        };
      }),
    }));

    for (const p of paths) {
      artworkCache.request(p, () => {});
    }
    await vi.runAllTimersAsync();

    expect(artworkCache.getCached(retainedPath)).toBeDefined();
    expect(artworkCache.getCached(unretainedOldest)).toBeUndefined();
    expect(revokedUrls.length).toBeGreaterThanOrEqual(2);

    // Releasing the retained key triggers deferred eviction if still over cap
    artworkCache.release(retainedPath);
  });

  it('aborts stale in-flight fetches on clear() and revokes tracked blob URLs', async () => {
    const batchDeferred = createDeferred<{
      success: true;
      artworks: Array<{ path: string; available: boolean; dataUrl?: string }>;
    }>();
    fbMock.artwork.getFb2kUrlByPathBatch.mockImplementationOnce(() => batchDeferred.promise);

    const track = 'C:\\Music\\Stale\\01.flac';
    const onResult = vi.fn();
    artworkCache.request(track, onResult);
    await vi.advanceTimersByTimeAsync(30);

    // Clear increments generation before host resolves
    artworkCache.clear(false, false);
    batchDeferred.resolve({
      success: true,
      artworks: [{ path: track, available: true, dataUrl: 'http://fb2k/stale.jpg' }],
    });
    await vi.runAllTimersAsync();

    expect(onResult).not.toHaveBeenCalled();
    expect(artworkCache.getCached(track)).toBeUndefined();
  });

  it('invalidates targeted canonical & alias keys and deletes them from IDB', async () => {
    const t1 = 'C:\\Music\\Edit\\01.flac';
    const t2 = 'C:\\Music\\Edit\\02.flac';
    artworkCache.registerAlbumAliases([
      { title: 'Edit Album', coverTrackPath: t1, tracks: [{ path: t1 }, { path: t2 }] },
    ]);

    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: t1, available: true, dataUrl: 'http://fb2k/edit.jpg' }],
    });

    artworkCache.request(t2, () => {});
    await vi.runAllTimersAsync();
    expect(artworkCache.getCached(t2)).toBe('blob:mock-1');

    artworkCache.invalidatePaths([t2]);
    expect(artworkCache.getCached(t1)).toBeUndefined();
    expect(artworkCache.getCached(t2)).toBeUndefined();
    expect(revokedUrls).toContain('blob:mock-1');
    expect(idbMock.idbDeleteKeys).toHaveBeenCalledWith(
      expect.arrayContaining([normalizeArtworkKey(t1), normalizeArtworkKey(t2)]),
    );
  });

  it('caches hi-res Now Playing URLs in the dedicated hiRes LRU', async () => {
    const track = 'C:\\Music\\HiRes\\01.flac';
    fbMock.artwork.getFb2kUrlByPath.mockResolvedValueOnce({
      success: true,
      available: true,
      dataUrl: 'http://fb2k/hires-1400.jpg',
    });

    const first = await artworkCache.getCurrentHighRes(track, 1400);
    const second = await artworkCache.getCurrentHighRes(track, 1400);

    expect(first).toBe('http://fb2k/hires-1400.jpg');
    expect(second).toBe('http://fb2k/hires-1400.jpg');
    expect(fbMock.artwork.getFb2kUrlByPath).toHaveBeenCalledTimes(1);
  });

  it('defers blob revocation during invalidatePaths() while a cover is retained in DOM, then revokes on release()', async () => {
    const track = 'C:\\Music\\Retained\\01.flac';
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: track, available: true, dataUrl: 'http://fb2k/retained.jpg' }],
    });

    artworkCache.retain(track);
    artworkCache.request(track, () => {});
    await vi.runAllTimersAsync();

    expect(artworkCache.getCached(track)).toBe('blob:mock-1');

    // Invalidate while retained: cache key is cleared so next fetch gets fresh art,
    // but existing blob URL is NOT revoked until release() prevents broken <img> flicker
    artworkCache.invalidatePaths([track]);
    expect(artworkCache.getCached(track)).toBeUndefined();
    expect(revokedUrls).not.toContain('blob:mock-1');

    // Releasing the last holder defers revocation by one microtask grace window, then revokes cleanly
    artworkCache.release(track);
    expect(revokedUrls).not.toContain('blob:mock-1');
    await Promise.resolve();
    expect(revokedUrls).toContain('blob:mock-1');
  });

  it('pins retain() disposer to the original key across registerAlbumAliases() and stays idempotent', async () => {
    const track1 = 'C:\\Music\\ReAlias\\01.flac';
    const track2 = 'C:\\Music\\ReAlias\\02.flac';

    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: track2, available: true, dataUrl: 'http://fb2k/realias.jpg' }],
    });

    // Retain track2 BEFORE album aliases exist (keyed under track2's raw key)
    const releaseFirst = artworkCache.retain(track2);
    const releaseSecond = artworkCache.retain(track2);
    artworkCache.request(track2, () => {});
    await vi.runAllTimersAsync();
    expect(artworkCache.getCached(track2)).toBe('blob:mock-1');

    // Now register album aliases pointing track2 -> track1
    artworkCache.registerAlbumAliases([
      {
        title: 'ReAlias Album',
        coverTrackPath: track1,
        tracks: [{ path: track1 }, { path: track2 }],
      },
    ]);

    // Invalidate while still retained under track2's original key -> revocation deferred
    artworkCache.invalidatePaths([track2]);
    expect(revokedUrls).not.toContain('blob:mock-1');

    // Calling releaseFirst twice is idempotent and must NOT decrement releaseSecond's hold
    releaseFirst();
    releaseFirst();
    expect(revokedUrls).not.toContain('blob:mock-1');

    // Releasing the second handle drops the original key's refCount to 0 and revokes after microtask grace
    releaseSecond();
    await Promise.resolve();
    expect(revokedUrls).toContain('blob:mock-1');
  });

  it('defers revoking retained blob URLs during clear() while revoking unretained URLs immediately', async () => {
    const retained = 'C:\\Music\\ClearSafe\\retained.flac';
    const unretained = 'C:\\Music\\ClearSafe\\unretained.flac';

    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [
        { path: retained, available: true, dataUrl: 'http://fb2k/clear-retained.jpg' },
        { path: unretained, available: true, dataUrl: 'http://fb2k/clear-unretained.jpg' },
      ],
    });

    const releaseRetained = artworkCache.retain(retained);
    artworkCache.request(retained, () => {});
    artworkCache.request(unretained, () => {});
    await vi.runAllTimersAsync();

    const retainedUrl = artworkCache.getCached(retained)!;
    const unretainedUrl = artworkCache.getCached(unretained)!;
    expect(retainedUrl).toMatch(/^blob:mock-/);
    expect(unretainedUrl).toMatch(/^blob:mock-/);

    artworkCache.clear(true, true);

    // Cache entries are wiped immediately, unretained blob is revoked now, retained blob stays alive for mounted <img>
    expect(artworkCache.getCached(retained)).toBeUndefined();
    expect(artworkCache.getCached(unretained)).toBeUndefined();
    expect(revokedUrls).toContain(unretainedUrl);
    expect(revokedUrls).not.toContain(retainedUrl);

    // Once the component re-renders on cacheVersion bump and releases old handle, blob is revoked after microtask grace
    releaseRetained();
    await Promise.resolve();
    expect(revokedUrls).toContain(retainedUrl);
  });

  it('logs batch artwork host failures to diagLog instead of swallowing silently', async () => {
    const track = 'C:\\Music\\Fail\\01.flac';
    fbMock.artwork.getFb2kUrlByPathBatch.mockRejectedValueOnce(new Error('IPC broken pipe'));

    const onResult = vi.fn();
    artworkCache.request(track, onResult);
    await vi.runAllTimersAsync();

    expect(onResult).toHaveBeenCalledWith(null);
    const entries = getDiagEntries();
    expect(entries.some((e) => e.scope === 'artwork' && e.detail === 'IPC broken pipe')).toBe(true);
  });

  it('evicts stale ambientThumb entries on invalidatePaths(), clear(), and direct invalidateAmbientThumb()', async () => {
    const track = 'C:\\Music\\Ambient\\01.flac';
    const hostUrl = 'http://fb2k/art/ambient-host.jpg';
    fbMock.artwork.getFb2kUrlByPath.mockResolvedValue({
      success: true,
      available: true,
      dataUrl: hostUrl,
    });

    const loadedUrl = await artworkCache.getCurrentHighRes(track, 1400);
    expect(loadedUrl).toBe(hostUrl);

    // Seed ambientThumbCache via buildAmbientThumb in node/happy-dom fallback (no Image)
    const origImage = globalThis.Image;
    vi.stubGlobal('Image', undefined);
    try {
      await buildAmbientThumb(hostUrl);
      expect(getCachedAmbientThumb(hostUrl)).not.toBeNull();

      // Targeted path invalidation evicts the reused host URL from ambientThumbCache
      artworkCache.invalidatePaths([track]);
      expect(getCachedAmbientThumb(hostUrl)).toBeNull();

      // Re-seed and verify artworkCache.clear() clears ambientThumbCache too
      await buildAmbientThumb(hostUrl);
      expect(getCachedAmbientThumb(hostUrl)).not.toBeNull();
      artworkCache.clear(false, false);
      expect(getCachedAmbientThumb(hostUrl)).toBeNull();

      // Direct invalidateAmbientThumb removes targeted entry without touching others
      const otherUrl = 'http://fb2k/art/keep-me.jpg';
      await buildAmbientThumb(hostUrl);
      await buildAmbientThumb(otherUrl);
      invalidateAmbientThumb([hostUrl]);
      expect(getCachedAmbientThumb(hostUrl)).toBeNull();
      expect(getCachedAmbientThumb(otherUrl)).not.toBeNull();
    } finally {
      vi.stubGlobal('Image', origImage);
    }
  });

  it('keeps getCached() pure without mutating LRU eviction order', async () => {
    const paths = Array.from(
      { length: 601 },
      (_, i) => `C:\\Music\\PureLru\\${String(i).padStart(4, '0')}.flac`,
    );
    fbMock.artwork.getFb2kUrlByPathBatch.mockImplementation(async (items) => ({
      success: true,
      artworks: items.map((it) => {
        const p = typeof it === 'string' ? it : it.path;
        return {
          path: p,
          available: true,
          dataUrl: `http://fb2k/art/${encodeURIComponent(p)}`,
        };
      }),
    }));

    // Fill exact 600 entries (0000..0599)
    for (let i = 0; i < 600; i++) {
      artworkCache.request(paths[i], () => {});
    }
    await vi.runAllTimersAsync();

    // Pure read of entry 0000 must NOT promote it in LRU
    expect(artworkCache.getCached(paths[0])).toBeDefined();

    // Insert 601st entry -> entry 0000 is still the oldest and gets evicted
    artworkCache.request(paths[600], () => {});
    await vi.runAllTimersAsync();

    expect(artworkCache.getCached(paths[0])).toBeUndefined();
    expect(artworkCache.getCached(paths[1])).toBeDefined();
    expect(artworkCache.getCached(paths[600])).toBeDefined();
  });

  it('deduplicates concurrent requests arriving while a batch IPC is already in flight', async () => {
    const track = 'C:\\Music\\InFlight\\01.flac';
    const batchDeferred = createDeferred<{
      success: true;
      artworks: Array<{ path: string; available: boolean; dataUrl?: string }>;
    }>();
    fbMock.artwork.getFb2kUrlByPathBatch.mockImplementationOnce(() => batchDeferred.promise);

    const listener1 = vi.fn();
    const listener2 = vi.fn();
    artworkCache.request(track, listener1);
    // Advance past BATCH_DELAY_MS so flushPending() starts and clears this.pending
    await vi.advanceTimersByTimeAsync(30);
    expect(fbMock.artwork.getFb2kUrlByPathBatch).toHaveBeenCalledTimes(1);

    // Second request arrives while batch is still awaiting host response
    artworkCache.request(track, listener2);
    await vi.advanceTimersByTimeAsync(30);
    expect(fbMock.artwork.getFb2kUrlByPathBatch).toHaveBeenCalledTimes(1);

    batchDeferred.resolve({
      success: true,
      artworks: [{ path: track, available: true, dataUrl: 'http://fb2k/art/inflight.jpg' }],
    });
    await vi.runAllTimersAsync();

    expect(fbMock.artwork.getFb2kUrlByPathBatch).toHaveBeenCalledTimes(1);
    expect(listener1).toHaveBeenCalledWith('blob:mock-1');
    expect(listener2).toHaveBeenCalledWith('blob:mock-1');
  });

  it('revokes replaced blob URL and clears decodedUrls when touchLru overwrites an existing key', async () => {
    const raceTrack = 'C:\\Music\\Overwrite\\02.flac';

    // 1) Seed persistedKeys with raceTrack via a normal request, then clear RAM only
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: raceTrack, available: true, dataUrl: 'http://fb2k/art/seed.jpg' }],
    });
    artworkCache.request(raceTrack, () => {});
    await vi.runAllTimersAsync();
    artworkCache.clear(false, false);
    revokedUrls.length = 0;

    // 2) Start a new request: first IDB read returns null -> host batch runs and hangs on fetch
    let resolveRaceFetch!: (val: { ok: boolean; blob: () => Promise<Blob> }) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise((res) => {
            resolveRaceFetch = res;
          }),
      ),
    );
    idbMock.idbGetArtworkBlob.mockResolvedValueOnce(null);
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: raceTrack, available: true, dataUrl: 'http://fb2k/art/race.jpg' }],
    });
    artworkCache.request(raceTrack, () => {});
    await vi.advanceTimersByTimeAsync(30);

    // 3) While host fetch is pending, getCurrentHighResInfo falls back to IDB and populates memCache with blob:mock-2
    idbMock.idbGetArtworkBlob.mockResolvedValueOnce(
      new Blob([new Uint8Array([3, 4])], { type: 'image/webp' }),
    );
    fbMock.artwork.getFb2kUrlByPath.mockResolvedValueOnce({ success: false });
    const fallbackInfo = await artworkCache.getCurrentHighResInfo(raceTrack, 1400);
    expect(fallbackInfo.isHiRes).toBe(false);
    expect(fallbackInfo.url).toBe('blob:mock-2');
    artworkCache.markDecoded('blob:mock-2');
    expect(artworkCache.isDecoded('blob:mock-2')).toBe(true);

    // 4) Host fetch now completes and overwrites the same key with blob:mock-3 -> blob:mock-2 must be revoked & unmarked
    resolveRaceFetch({
      ok: true,
      blob: async () => new Blob([new Uint8Array([5, 6])], { type: 'image/webp' }),
    });
    await vi.runAllTimersAsync();

    expect(artworkCache.getCached(raceTrack)).toBe('blob:mock-3');
    expect(artworkCache.isDecoded('blob:mock-2')).toBe(false);
    expect(revokedUrls).toContain('blob:mock-2');
  });

  it('scales canvas fallback proportionally so 1440x900 encodes at 720x450', async () => {
    const track = 'C:\\Music\\Aspect\\01.flac';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('CORS blocked');
      }),
    );

    class AspectImage {
      crossOrigin = '';
      naturalWidth = 1440;
      naturalHeight = 900;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', AspectImage);

    let createdCanvas: { width: number; height: number } | null = null;
    const drawImage = vi.fn();
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        const fakeCanvas = {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage }),
          toBlob: (cb: (b: Blob | null) => void) =>
            cb(new Blob([new Uint8Array([7, 8])], { type: 'image/webp' })),
        };
        createdCanvas = fakeCanvas;
        return fakeCanvas as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: track, available: true, dataUrl: 'http://fb2k/art/wide.jpg' }],
    });

    const onResult = vi.fn();
    artworkCache.request(track, onResult);
    await vi.runAllTimersAsync();

    expect(createdCanvas).not.toBeNull();
    expect(createdCanvas!.width).toBe(720);
    expect(createdCanvas!.height).toBe(450);
    expect(drawImage).toHaveBeenCalledWith(expect.any(AspectImage), 0, 0, 720, 450);
    expect(onResult).toHaveBeenCalledWith('blob:mock-1');
  });
});
