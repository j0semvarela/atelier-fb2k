// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaylistInfo } from 'foo-webview-sdk';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import {
  mockFbSdk as fbMock,
  resetMockFbSdk,
  type MockEvalFieldsBatchResponse,
} from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import {
  clearAlbumExtraMetaCache,
  fetchAlbumExtraMeta,
  fetchTrackExplicit,
  invalidateAlbumExtraMetaPaths,
  LIBRARY_PLAYBACK_PLAYLIST,
  playAlbumTracks,
  playTracksNext,
  pruneInternalQueuePlaylistIfIdle,
  queueTracks,
  setTrackRating,
  WEBVIEW_QUEUE_PLAYLIST,
} from '@/services/fbActions';

describe('fbActions — serialization, cancellation, cache bounds & wrappers', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearAlbumExtraMetaCache();
    clearDiagLog();
    fbMock.isAvailable.mockReturnValue(true);
  });

  it('serializes queueTracks / playTracksNext with pruneInternalQueuePlaylistIfIdle so staging is never wiped before fb.queue.add', async () => {
    const events: string[] = [];
    const t1 = makeTrack({ handle: 'h-q1', path: 'C:\\Music\\q1.flac' });
    const t2 = makeTrack({ handle: 'h-q2', path: 'C:\\Music\\q2.flac' });

    const addHandlesDeferred = createDeferred<{
      success: true;
      addedCount: number;
      countBefore: number;
    }>();

    let stagingCount = 0;
    let queueCount = 0;

    fbMock.queue.getCount.mockImplementation(async () => ({ success: true, count: queueCount }));
    fbMock.playlist.getAll.mockImplementation(async () => ({
      success: true,
      playlists: [
        {
          index: 1,
          guid: 'wv-queue-guid',
          name: WEBVIEW_QUEUE_PLAYLIST,
          trackCount: stagingCount,
          isActive: false,
          isPlaying: false,
          isLocked: false,
          isAutoplaylist: false,
        },
      ],
    }));
    fbMock.playlist.clear.mockImplementation(async () => {
      events.push('playlist.clear');
      stagingCount = 0;
      return { success: true };
    });
    fbMock.playlist.addHandles.mockImplementationOnce(() => {
      events.push('playlist.addHandles:start');
      return addHandlesDeferred.promise;
    });
    fbMock.queue.add.mockImplementation(async () => {
      events.push('queue.add');
      queueCount += 1;
      return { success: true };
    });

    const queuePromise = queueTracks([t1]);
    await Promise.resolve();
    await Promise.resolve();

    // Concurrent prune while queueTracks is mid-staging (before queue.add has run) MUST NOT clear staging!
    stagingCount = 1;
    const pruneMidFlight = pruneInternalQueuePlaylistIfIdle();

    addHandlesDeferred.resolve({ success: true, addedCount: 1, countBefore: 0 });
    const [ok] = await Promise.all([queuePromise, pruneMidFlight]);

    expect(ok).toBe(true);
    expect(events).toEqual(['playlist.addHandles:start', 'queue.add']);
    expect(fbMock.playlist.clear).not.toHaveBeenCalled();

    // Also verify playTracksNext stays serialized with prune
    fbMock.playlist.addHandles.mockResolvedValueOnce({
      success: true,
      addedCount: 1,
      countBefore: 1,
    });
    fbMock.queue.insertNext.mockImplementation(async () => {
      events.push('queue.insertNext');
      return { success: true };
    });
    const nextOk = await playTracksNext([t2]);
    expect(nextOk).toBe(true);
    expect(events[events.length - 1]).toBe('queue.insertNext');
  });

  it('cancels superseded concurrent playAlbumTracks calls so only the latest album populates and plays', async () => {
    const albumA = [
      makeTrack({ handle: 'h-a1', path: 'C:\\Music\\A\\01.flac', album: 'Album A' }),
      makeTrack({ handle: 'h-a2', path: 'C:\\Music\\A\\02.flac', album: 'Album A' }),
    ];
    const albumB = [makeTrack({ handle: 'h-b1', path: 'C:\\Music\\B\\01.flac', album: 'Album B' })];

    const albumAGetAll = createDeferred<{
      success: true;
      playlists: PlaylistInfo[];
    }>();

    const libPlaylist: PlaylistInfo = {
      index: 0,
      guid: 'lib-pl-guid',
      name: LIBRARY_PLAYBACK_PLAYLIST,
      trackCount: 0,
      isActive: true,
      isPlaying: false,
      isLocked: false,
      isAutoplaylist: false,
    };

    fbMock.playlist.getAll
      .mockReturnValueOnce(albumAGetAll.promise)
      .mockResolvedValueOnce({ success: true, playlists: [libPlaylist] });
    fbMock.playlist.addHandles.mockImplementation(async (_guid, handles) => ({
      success: true,
      addedCount: handles.length,
      countBefore: 0,
    }));

    const callA = playAlbumTracks(albumA, 0);
    const callB = playAlbumTracks(albumB, 0);

    const okB = await callB;
    expect(okB).toBe(true);

    // Resolve stale Album A lookup after Album B finished -> MUST abort without clearing or playing Album A
    albumAGetAll.resolve({ success: true, playlists: [libPlaylist] });
    const okA = await callA;

    expect(okA).toBe(false);
    expect(fbMock.playlist.clear).toHaveBeenCalledTimes(1);
    expect(fbMock.playlist.addHandles).toHaveBeenCalledTimes(1);
    expect(fbMock.playlist.addHandles).toHaveBeenCalledWith('lib-pl-guid', [
      { path: albumB[0].path, subsong: 0 },
    ]);
    expect(fbMock.playlist.playTrack).toHaveBeenCalledTimes(1);
    expect(fbMock.playlist.playTrack).toHaveBeenCalledWith('lib-pl-guid', 0);
  });

  it('guards albumMetaCache with albumMetaGen, caps trackExplicitCache at 2000, and invalidates albumMetaCache on setTrackRating', async () => {
    const tr = makeTrack({ handle: 'h-meta-1', path: 'C:\\Music\\M\\01.flac' });
    const slowBatch = createDeferred<MockEvalFieldsBatchResponse>();

    fbMock.titleformat.evalFieldsBatch
      .mockReturnValueOnce(slowBatch.promise)
      .mockResolvedValueOnce({
        success: true,
        results: [{ path: tr.path, success: true, advisory: '0', bitDepth: '24', rating: '3' }],
      })
      .mockResolvedValueOnce({
        success: true,
        results: [{ path: tr.path, success: true, advisory: '0', bitDepth: '24', rating: '5' }],
      });

    // 1) Start fetch, then clearAlbumExtraMetaCache() mid-flight -> stale response must NOT populate cache
    const stalePromise = fetchAlbumExtraMeta('alb-1', [tr]);
    clearAlbumExtraMetaCache();
    slowBatch.resolve({
      success: true,
      results: [{ path: tr.path, success: true, advisory: '1', bitDepth: '16', rating: '1' }],
    });
    await stalePromise;

    const freshMeta = await fetchAlbumExtraMeta('alb-1', [tr]);
    expect(freshMeta.ratingByPath[tr.path]).toBe(3);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);

    // 2) setTrackRating invalidates albumMetaCache so subsequent fetchAlbumExtraMeta re-queries host
    const ratedOk = await setTrackRating(tr.path, 5);
    expect(ratedOk).toBe(true);
    const afterRating = await fetchAlbumExtraMeta('alb-1', [tr]);
    expect(afterRating.ratingByPath[tr.path]).toBe(5);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(3);

    // 3) trackExplicitCache is bounded to 2000 entries across bulk fetchAlbumExtraMeta batches
    clearAlbumExtraMetaCache();
    const bulkTracks = Array.from({ length: 2005 }, (_, i) =>
      makeTrack({ handle: `h-exp-${i}`, path: `C:\\Music\\Exp\\${i}.flac` }),
    );
    fbMock.titleformat.evalFieldsBatch.mockResolvedValueOnce({
      success: true,
      results: bulkTracks.map((t) => ({ path: t.path, success: true, advisory: '1' })),
    });
    await fetchAlbumExtraMeta('alb-bulk', bulkTracks);

    // Entry 0 was evicted (>2000), so fetchTrackExplicit(bulkTracks[0]) queries titleformat.eval
    fbMock.titleformat.eval.mockResolvedValueOnce({ success: true, result: '1' });
    const exp0 = await fetchTrackExplicit(bulkTracks[0]);
    expect(exp0).toBe(true);
    expect(fbMock.titleformat.eval).toHaveBeenCalledTimes(1);

    // Entry 2004 is still cached -> 0 extra titleformat.eval calls
    const expLast = await fetchTrackExplicit(bulkTracks[2004]);
    expect(expLast).toBe(true);
    expect(fbMock.titleformat.eval).toHaveBeenCalledTimes(1);
  });

  it('clears stale albumMetaInFlight entries when invalidated mid-flight so subsequent fetches re-query IPC', async () => {
    const tracks = [makeTrack({ handle: 'h-inflight-1', path: 'C:\\Music\\InFlight\\01.flac' })];
    const firstBatch = createDeferred<MockEvalFieldsBatchResponse>();

    fbMock.titleformat.evalFieldsBatch
      .mockReturnValueOnce(firstBatch.promise)
      .mockResolvedValueOnce({
        success: true,
        results: [
          { path: tracks[0].path, success: true, advisory: '0', bitDepth: '24', rating: '5' },
        ],
      });

    const firstPromise = fetchAlbumExtraMeta('alb-1', tracks);
    invalidateAlbumExtraMetaPaths([tracks[0].path]);

    firstBatch.resolve({
      success: true,
      results: [
        { path: tracks[0].path, success: true, advisory: '0', bitDepth: '16', rating: '3' },
      ],
    });
    const firstMeta = await firstPromise;
    expect(firstMeta.ratingByPath[tracks[0].path]).toBe(3);

    const secondMeta = await fetchAlbumExtraMeta('alb-1', tracks);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);
    expect(secondMeta.ratingByPath[tracks[0].path]).toBe(5);
  });

  it('logs real IPC failures to diagLog instead of swallowing them silently', async () => {
    const tr = makeTrack({ handle: 'h-err', path: 'C:\\Music\\err.flac' });
    fbMock.rating.set.mockRejectedValueOnce(new Error('Rating DB locked'));

    const ok = await setTrackRating(tr.path, 4);
    expect(ok).toBe(false);
    expect(getDiagEntries().some((e) => e.detail === 'Rating DB locked')).toBe(true);
  });
});
