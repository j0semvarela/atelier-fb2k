// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
    const paths = Array.from({ length: 602 }, (_, i) => `C:\\Music\\Evict\\${String(i).padStart(4, '0')}.flac`);
    fbMock.artwork.getFb2kUrlByPathBatch.mockImplementation(async (items: Array<{ path: string }>) => ({
      success: true,
      artworks: items.map((it) => ({
        path: it.path,
        available: true,
        dataUrl: `http://fb2k/art/${encodeURIComponent(it.path)}`,
      })),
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
    let resolveBatch!: (val: unknown) => void;
    fbMock.artwork.getFb2kUrlByPathBatch.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveBatch = res;
        }),
    );

    const track = 'C:\\Music\\Stale\\01.flac';
    const onResult = vi.fn();
    artworkCache.request(track, onResult);
    await vi.advanceTimersByTimeAsync(30);

    // Clear increments generation before host resolves
    artworkCache.clear(false, false);
    resolveBatch({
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

    // Releasing the last holder flushes deferred revocation cleanly
    artworkCache.release(track);
    expect(revokedUrls).toContain('blob:mock-1');
  });
});
