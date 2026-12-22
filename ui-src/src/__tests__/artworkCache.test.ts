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
    idbPutArtworkBlob: vi.fn(async () => true),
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

  beforeEach(async () => {
    vi.useFakeTimers();
    objUrlCounter = 0;
    revokedUrls.length = 0;

    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);

    idbMock.idbClearAll.mockReset().mockResolvedValue(undefined);
    idbMock.idbDeleteKeys.mockReset().mockResolvedValue(undefined);
    idbMock.idbGetArtworkBlob.mockReset().mockResolvedValue(null);
    idbMock.idbPutArtworkBlob.mockReset().mockResolvedValue(true);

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

    await artworkCache.clear(true, false);
    artworkCache.registerAlbumAliases([]);
    clearDiagLog();
  });

  afterEach(async () => {
    await artworkCache.clear(false, false);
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
    await artworkCache.clear(false, false);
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

    // Releasing the last holder defers revocation outside microtasks (idle/timer), then revokes cleanly
    artworkCache.release(track);
    expect(revokedUrls).not.toContain('blob:mock-1');
    await Promise.resolve();
    expect(revokedUrls).not.toContain('blob:mock-1');
    await vi.runAllTimersAsync();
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

    // Releasing the second handle drops the original key's refCount to 0 and revokes after deferred idle/timer window
    releaseSecond();
    await Promise.resolve();
    expect(revokedUrls).not.toContain('blob:mock-1');
    await vi.runAllTimersAsync();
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

    await artworkCache.clear(true, true);

    // Cache entries are wiped immediately, unretained blob is revoked now, retained blob stays alive for mounted <img>
    expect(artworkCache.getCached(retained)).toBeUndefined();
    expect(artworkCache.getCached(unretained)).toBeUndefined();
    expect(revokedUrls).toContain(unretainedUrl);
    expect(revokedUrls).not.toContain(retainedUrl);

    // Once the component re-renders on cacheVersion bump and releases old handle, blob is revoked after deferred idle/timer window
    releaseRetained();
    await Promise.resolve();
    expect(revokedUrls).not.toContain(retainedUrl);
    await vi.runAllTimersAsync();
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
      await artworkCache.clear(false, false);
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
    await artworkCache.clear(false, false);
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

  it('[EM-029, TM-031] does not mark persistedKeys when idbPutArtworkBlob returns false or rejects', async () => {
    const track = 'C:\\Music\\QuotaFail\\01.flac';
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValue({
      success: true,
      artworks: [{ path: track, available: true, dataUrl: 'http://fb2k/art/quota.jpg' }],
    });
    idbMock.idbPutArtworkBlob.mockResolvedValueOnce(false);

    artworkCache.request(track, () => {});
    await vi.runAllTimersAsync();
    expect(artworkCache.getCached(track)).toBe('blob:mock-1');

    // Clear RAM only -> since put returned false, key must NOT be in persistedKeys so IDB get is NOT called
    await artworkCache.clear(false, false);
    idbMock.idbGetArtworkBlob.mockClear();
    artworkCache.request(track, () => {});
    await vi.runAllTimersAsync();
    expect(idbMock.idbGetArtworkBlob).not.toHaveBeenCalled();

    // Rejected put must also not mark persistedKeys and must log diag
    const track2 = 'C:\\Music\\QuotaFail\\02.flac';
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValue({
      success: true,
      artworks: [{ path: track2, available: true, dataUrl: 'http://fb2k/art/quota2.jpg' }],
    });
    idbMock.idbPutArtworkBlob.mockRejectedValueOnce(new Error('IDB put rejected'));
    artworkCache.request(track2, () => {});
    await vi.runAllTimersAsync();
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'artwork',
          level: 'warn',
          detail: 'IDB put rejected',
        }),
      ]),
    );
    await artworkCache.clear(false, false);
    idbMock.idbGetArtworkBlob.mockClear();
    artworkCache.request(track2, () => {});
    await vi.runAllTimersAsync();
    expect(idbMock.idbGetArtworkBlob).not.toHaveBeenCalled();
  });

  it('[EM-030, TM-031] discards stale in-flight fetch and IDB reads after invalidatePaths([path])', async () => {
    const track = 'C:\\Music\\RaceInv\\01.flac';

    // 1) Seed persistedKeys then clear RAM only
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: track, available: true, dataUrl: 'http://fb2k/art/seed.jpg' }],
    });
    artworkCache.request(track, () => {});
    await vi.runAllTimersAsync();
    await artworkCache.clear(false, false);

    // 2) Defer IDB read and invalidate while in flight -> stale blob must be discarded
    const idbDef = createDeferred<Blob | null>();
    idbMock.idbGetArtworkBlob.mockReturnValueOnce(idbDef.promise);
    const idbListener = vi.fn();
    artworkCache.request(track, idbListener);
    await Promise.resolve();
    await Promise.resolve();

    artworkCache.invalidatePaths([track]);
    idbDef.resolve(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }));
    await vi.runAllTimersAsync();

    expect(idbListener).not.toHaveBeenCalledWith(expect.stringMatching(/^blob:/));
    expect(artworkCache.getCached(track)).toBeUndefined();

    // 3) Defer fetch during batch resolution and invalidate while in flight -> must not repopulate memCache or persistedKeys
    const fetchDef = createDeferred<{ ok: boolean; blob: () => Promise<Blob> }>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => fetchDef.promise),
    );
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: track, available: true, dataUrl: 'http://fb2k/art/stale-fetch.jpg' }],
    });
    idbMock.idbPutArtworkBlob.mockClear();
    const fetchListener = vi.fn();
    artworkCache.request(track, fetchListener);
    await vi.advanceTimersByTimeAsync(30);

    artworkCache.invalidatePaths([track]);
    fetchDef.resolve({
      ok: true,
      blob: async () => new Blob([new Uint8Array([9, 9, 9])], { type: 'image/webp' }),
    });
    await vi.runAllTimersAsync();

    expect(fetchListener).not.toHaveBeenCalled();
    expect(artworkCache.getCached(track)).toBeUndefined();
    expect(idbMock.idbPutArtworkBlob).not.toHaveBeenCalled();
  });

  it('[EM-031, TM-031] rejects mismatched artwork.getCurrent fallback and caches only when canonical path matches', async () => {
    const pathA = 'C:\\Music\\Mismatch\\A.flac';
    const pathB = 'C:\\Music\\Mismatch\\B.flac';
    fbMock.artwork.getFb2kUrlByPath.mockResolvedValue({ success: false });

    // Player switched to B while requesting A -> must NOT poison hiResCache[A] with B's cover
    fbMock.artwork.getCurrent.mockResolvedValueOnce({
      success: true,
      available: true,
      type: 'front',
      dataUrl: 'data:image/jpeg;base64,COVER_B',
    });
    fbMock.player.getCurrentTrack.mockResolvedValueOnce({
      success: true,
      found: true,
      track: {
        path: `file://${pathB}`,
        title: 'B',
        artist: 'Art',
        album: 'Alb',
        duration: 100,
      } as never,
    });
    const resMismatch = await artworkCache.getCurrentHighResInfo(pathA, 1400);
    expect(resMismatch.url).toBeNull();
    expect(artworkCache.getCachedHighRes(pathA)).toBeUndefined();

    // Player matches A canonically (file:// + forward slashes) -> allowed and cached
    fbMock.artwork.getCurrent.mockResolvedValueOnce({
      success: true,
      available: true,
      type: 'front',
      dataUrl: 'data:image/jpeg;base64,COVER_A',
    });
    fbMock.player.getCurrentTrack.mockResolvedValueOnce({
      success: true,
      found: true,
      track: {
        path: 'file:///C:/Music/Mismatch/A.flac',
        title: 'A',
        artist: 'Art',
        album: 'Alb',
        duration: 100,
      } as never,
    });
    const resMatch = await artworkCache.getCurrentHighResInfo(pathA, 1400);
    expect(resMatch).toEqual({ url: 'data:image/jpeg;base64,COVER_A', isHiRes: true });
    expect(artworkCache.getCachedHighRes(pathA)).toBe('data:image/jpeg;base64,COVER_A');
  });

  it('[EM-037, TM-031] distinguishes 404 (cache null) from HTTP 500 / oversized blob (logDiag, never cache fb2k://)', async () => {
    // 1) HTTP 404 -> caches null
    const track404 = 'C:\\Music\\Status\\404.flac';
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: track404, available: true, dataUrl: 'fb2k://artwork/missing' }],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404, blob: async () => new Blob() })),
    );
    artworkCache.request(track404, () => {});
    await vi.runAllTimersAsync();
    expect(artworkCache.getCached(track404)).toBeNull();

    // 2) HTTP 500 -> logs diag and does NOT poison memCache with fb2k:// URL
    clearDiagLog();
    const track500 = 'C:\\Music\\Status\\500.flac';
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: track500, available: true, dataUrl: 'fb2k://artwork/server-error' }],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 500, blob: async () => new Blob() })),
    );
    const l500 = vi.fn();
    artworkCache.request(track500, l500);
    await vi.runAllTimersAsync();
    expect(artworkCache.getCached(track500)).toBeUndefined();
    expect(l500).toHaveBeenCalledWith(null);
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'artwork',
          level: 'warn',
          message: expect.stringMatching(/HTTP 500/i),
        }),
      ]),
    );

    // 3) Oversized blob (>= 4_500_000 bytes) -> logs diag and does NOT poison memCache
    clearDiagLog();
    const trackBig = 'C:\\Music\\Status\\huge.flac';
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: trackBig, available: true, dataUrl: 'fb2k://artwork/huge' }],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array(4_500_000)], { type: 'image/jpeg' }),
      })),
    );
    artworkCache.request(trackBig, () => {});
    await vi.runAllTimersAsync();
    expect(artworkCache.getCached(trackBig)).toBeUndefined();
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'artwork',
          level: 'warn',
          message: expect.stringMatching(/exceeded maximum size/i),
        }),
      ]),
    );
  });

  it('[EM-088] normalizes file://, file:///, forward/back slashes, and casing identically', () => {
    const a = normalizeArtworkKey('C:/Music/Red.flac');
    const b = normalizeArtworkKey('file:///C:/Music/Red.flac');
    const c = normalizeArtworkKey('file://C:\\Music\\Red.flac');
    const d = normalizeArtworkKey('c:\\music\\red.flac');
    expect(a).toBe('c:\\music\\red.flac');
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(d).toBe(a);
  });

  it('[EM-092] cancels pending 9s prune timer on clear(true), resets pruneScheduled, and logs revoke/highRes errors', async () => {
    idbMock.idbPruneOldEntries.mockClear();
    // Trigger ensureIdbReady() which schedules 9s prune timer
    artworkCache.request('C:\\Music\\Prune\\01.flac', () => {});
    await vi.advanceTimersByTimeAsync(100);

    // Clear with IDB wipe before 9s elapses -> timer must be cancelled
    await artworkCache.clear(true, false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(idbMock.idbPruneOldEntries).not.toHaveBeenCalled();

    // After clear(true), pruneScheduled is reset so a later request reschedules prune cleanly
    idbMock.idbPruneOldEntries.mockClear();
    artworkCache.request('C:\\Music\\Prune\\02.flac', () => {});
    await vi.advanceTimersByTimeAsync(9_500);
    expect(idbMock.idbPruneOldEntries).toHaveBeenCalledTimes(1);

    // getCurrentHighResInfo logs path lookup failure
    clearDiagLog();
    fbMock.artwork.getFb2kUrlByPath.mockRejectedValueOnce(new Error('hiRes path failed'));
    await artworkCache.getCurrentHighResInfo('C:\\Music\\Prune\\err.flac', 1400);
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'artwork',
          level: 'warn',
          message: 'High-res artwork path lookup failed',
          detail: 'hiRes path failed',
        }),
      ]),
    );

    // Revoke error logs to diagLog('artwork')
    clearDiagLog();
    vi.spyOn(URL, 'revokeObjectURL').mockImplementationOnce(() => {
      throw new Error('revoke boom');
    });
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [
        { path: 'C:\\Music\\Prune\\rev.flac', available: true, dataUrl: 'http://fb2k/rev.jpg' },
      ],
    });
    artworkCache.request('C:\\Music\\Prune\\rev.flac', () => {});
    await vi.runAllTimersAsync();
    await artworkCache.clear(false, false);
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'artwork',
          level: 'warn',
          message: 'Failed to revoke artwork object URL',
          detail: 'revoke boom',
        }),
      ]),
    );
  });

  it('[PERF-03] coalesces async deliveries via rAF at <= 4 callbacks per frame while keeping memCache hits synchronous', async () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const paths = Array.from(
      { length: 20 },
      (_, i) => `C:\\Music\\Burst\\${String(i).padStart(2, '0')}.flac`,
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

    const delivered: Array<string | null> = [];
    for (const p of paths) {
      artworkCache.request(p, (url) => {
        delivered.push(url);
      });
    }

    // Advance past BATCH_DELAY_MS (22ms) to trigger batch fetch, without running rAF callbacks
    await vi.advanceTimersByTimeAsync(30);
    // Flush microtasks so fetch + blob resolve and enqueue deliveries
    for (let i = 0; i < 20; i++) await Promise.resolve();

    expect(delivered.length).toBe(0);
    expect(rafQueue.length).toBeGreaterThan(0);

    // Tick 1: at most 4 callbacks delivered per frame
    let maxPerFrame = 0;
    let ticks = 0;
    while (rafQueue.length > 0 && ticks < 20) {
      ticks++;
      const before = delivered.length;
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const cb of batch) cb(ticks * 16);
      const count = delivered.length - before;
      maxPerFrame = Math.max(maxPerFrame, count);
      expect(count).toBeLessThanOrEqual(4);
    }

    expect(maxPerFrame).toBeLessThanOrEqual(4);
    expect(delivered.length).toBe(20);
    expect(delivered.every((u) => typeof u === 'string' && u.startsWith('blob:mock-'))).toBe(true);

    // Synchronous hit for an already-cached entry must bypass rAF entirely
    const syncListener = vi.fn();
    artworkCache.request(paths[0], syncListener);
    expect(syncListener).toHaveBeenCalledTimes(1);
    expect(syncListener).toHaveBeenCalledWith(artworkCache.getCached(paths[0]));
    expect(rafQueue.length).toBe(0);
  });

  it('[PERF-03] skips unsubscribed listeners in rAF queue and protects queued blob URLs from eviction/cleanup', async () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const retainCounts = new Map<string, number>();
    const releaseCounts = new Map<string, number>();
    const origRetainUrl = artworkCache.retainUrl.bind(artworkCache);
    vi.spyOn(artworkCache, 'retainUrl').mockImplementation((url) => {
      if (url) retainCounts.set(url, (retainCounts.get(url) ?? 0) + 1);
      const release = origRetainUrl(url);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        if (url) releaseCounts.set(url, (releaseCounts.get(url) ?? 0) + 1);
        release();
      };
    });

    const pUnsub = 'C:\\Music\\QueueSafe\\unsub.flac';
    const pKeep = 'C:\\Music\\QueueSafe\\keep.flac';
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

    const unsubListener = vi.fn();
    const keepResults: Array<string | null> = [];
    const cancelUnsub = artworkCache.request(pUnsub, unsubListener);
    artworkCache.request(pKeep, (url) => {
      keepResults.push(url);
    });

    await vi.advanceTimersByTimeAsync(30);
    for (let i = 0; i < 20; i++) await Promise.resolve();

    const unsubUrl = artworkCache.getCached(pUnsub)!;
    const keepUrl = artworkCache.getCached(pKeep)!;
    expect(unsubUrl).toMatch(/^blob:mock-/);
    expect(keepUrl).toMatch(/^blob:mock-/);

    // Unsubscribe first listener while queued in rAF -> 0 invocations and immediate hold release
    cancelUnsub();

    // Force eviction pressure (> 600 entries) and run cleanup timers while keepUrl is still queued
    const fillerPaths = Array.from(
      { length: 610 },
      (_, i) => `C:\\Music\\QueueEvict\\${String(i).padStart(4, '0')}.flac`,
    );
    for (const fp of fillerPaths) {
      artworkCache.request(fp, () => {});
    }
    await vi.advanceTimersByTimeAsync(200);
    for (let i = 0; i < 30; i++) await Promise.resolve();

    // While keepUrl is queued, it must NOT have been revoked
    expect(revokedUrls).not.toContain(keepUrl);

    // Drain rAF queue completely
    let ticks = 0;
    while (rafQueue.length > 0 && ticks < 300) {
      ticks++;
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const cb of batch) cb(ticks * 16);
    }

    expect(unsubListener).not.toHaveBeenCalled();
    expect(keepResults.length).toBe(1);
    if (keepResults[0]) {
      expect(revokedUrls).not.toContain(keepResults[0]);
    }
    // Every temporary retainUrl acquired by the queue must close with exact balance 0
    for (const [url, count] of retainCounts.entries()) {
      expect(releaseCounts.get(url) ?? 0).toBe(count);
    }
  });

  it('[PERF-08] handles 700 entries with deferred pins outside microtasks and unpins old URL on deferred key overwrite', async () => {
    const paths = Array.from(
      { length: 700 },
      (_, i) => `C:\\Music\\Stress\\${String(i).padStart(4, '0')}.flac`,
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

    // Retain first 50 entries so deferredRevocations is populated when invalidated
    const pinnedPaths = paths.slice(0, 50);
    const releasers = pinnedPaths.map((p) => artworkCache.retain(p));
    for (const p of paths) {
      artworkCache.request(p, () => {});
    }
    await vi.runAllTimersAsync();

    const pinnedUrls = pinnedPaths.map((p) => artworkCache.getCached(p)!);
    expect(pinnedUrls[0]).toMatch(/^blob:mock-/);

    // Invalidate pinned paths -> URLs stay alive while keys are retained
    artworkCache.invalidatePaths(pinnedPaths);
    expect(revokedUrls).not.toContain(pinnedUrls[0]);

    // Release key 0 -> must NOT revoke synchronously in microtasks
    releasers[0]();
    await Promise.resolve();
    expect(revokedUrls).not.toContain(pinnedUrls[0]);

    // Advancing timers/idle callback revokes key 0 while key 1..49 remain pinned
    await vi.runAllTimersAsync();
    expect(revokedUrls).toContain(pinnedUrls[0]);
    expect(revokedUrls).not.toContain(pinnedUrls[1]);

    // Overwrite deferred key 1 (urlA -> urlB): re-populate key 1 with urlB while still retained, then invalidate again
    const urlA = pinnedUrls[1];
    artworkCache.request(pinnedPaths[1], () => {});
    await vi.runAllTimersAsync();
    const urlB = artworkCache.getCached(pinnedPaths[1])!;
    expect(urlB).toMatch(/^blob:mock-/);
    expect(urlB).not.toBe(urlA);

    artworkCache.invalidatePaths([pinnedPaths[1]]);
    await vi.runAllTimersAsync();
    // urlA is no longer pinned by key 1 and must be revoked; urlB remains protected while key 1 is held
    expect(revokedUrls).toContain(urlA);
    expect(revokedUrls).not.toContain(urlB);

    // Release remaining holders and flush deferred cleanup
    for (let i = 1; i < releasers.length; i++) releasers[i]();
    await vi.runAllTimersAsync();
    expect(revokedUrls).toContain(urlB);
  });

  it('[PERF-09] exposes Blob via getBlobForUrl() while active and returns null after revocation or clear', async () => {
    const track = 'C:\\Music\\BlobBridge\\01.flac';
    const expectedBlob = new Blob([new Uint8Array([10, 20, 30])], { type: 'image/webp' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        blob: async () => expectedBlob,
      })),
    );
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: track, available: true, dataUrl: 'http://fb2k/art/blob-bridge.jpg' }],
    });

    artworkCache.request(track, () => {});
    await vi.runAllTimersAsync();

    const url = artworkCache.getCached(track)!;
    expect(url).toMatch(/^blob:mock-/);
    expect(artworkCache.getBlobForUrl(url)).toBe(expectedBlob);
    expect(artworkCache.getBlobForUrl(null)).toBeNull();
    expect(artworkCache.getBlobForUrl('blob:missing')).toBeNull();

    await artworkCache.clear(false, false);
    expect(artworkCache.getBlobForUrl(url)).toBeNull();
  });
});
