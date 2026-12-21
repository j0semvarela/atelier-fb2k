// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaylistInfo } from 'foo-webview-sdk';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import {
  createDefaultPcmStream,
  createFailedSpectrumSub,
  mockFbSdk as fbMock,
  resetMockFbSdk,
  type MockEvalFieldsBatchResponse,
} from '@/__tests__/helpers/mockFbSdk';
import { makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { clearDiagLog, getDiagEntries, logDiag } from '@/services/diagLog';
import { fetchHostRuntimeCapabilities } from '@/services/audioEngine';
import {
  __resetFbActionsStateForTest,
  addTracksToPlaylist,
  checkTrackLyricsExists,
  clearAlbumExtraMetaCache,
  fetchAlbumExtraMeta,
  fetchTrackEncodings,
  fetchTrackExplicit,
  fetchTrackTechInfo,
  getPlaylistTracks,
  httpGetText,
  invalidateAlbumExtraMetaPaths,
  isInternalPlaylist,
  LIBRARY_PLAYBACK_PLAYLIST,
  movePlaylistTracks,
  openLibraryPreferences,
  openPreferences,
  playAlbumTracks,
  playPlaylistShuffled,
  playTracksNext,
  pruneInternalQueuePlaylistIfIdle,
  queueTracks,
  removePlaylistTracks,
  setTrackRating,
  subscribePlaylistEvents,
  TRACK_TECH_FIELD_SEP,
  WEBVIEW_QUEUE_PLAYLIST,
  writeTrackMetadata,
} from '@/services/fbActions';

describe('fbActions — serialization, cancellation, cache bounds & wrappers', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearAlbumExtraMetaCache();
    __resetFbActionsStateForTest();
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

  it('uses safe delimiter in fetchTrackTechInfo so pipes inside codec_profile never shift fields, extracts $info(channels), and avoids fabricating AUDIO', async () => {
    const tr = makeTrack({
      handle: 'h-pipe',
      path: 'C:\\Music\\pipe.wv',
      codec: '',
      sampleRate: 0,
      bitrate: 0,
      channels: 0,
    });

    fbMock.titleformat.eval.mockResolvedValueOnce({
      success: true,
      result: [
        '24',
        'lossless',
        'High | Extra | 6ch',
        '2810',
        '96000',
        'WavPack | Hybrid',
        '6',
      ].join(TRACK_TECH_FIELD_SEP),
    });

    const tech = await fetchTrackTechInfo(tr);
    expect(fbMock.titleformat.eval).toHaveBeenCalledWith(
      expect.stringContaining('$info(channels)'),
      tr.path,
    );
    expect(tech).toEqual({
      codec: 'WAVPACK | HYBRID',
      bitDepth: 24,
      sampleRate: 96000,
      bitrate: 2810,
      channels: 6,
      encoding: 'lossless',
      profile: 'High | Extra | 6ch',
    });

    // Empty codec from both track and host MUST remain empty string, never fabricated 'AUDIO'
    fbMock.titleformat.eval.mockResolvedValueOnce({
      success: true,
      result: ['', '', '', '', '', '', ''].join(TRACK_TECH_FIELD_SEP),
    });
    const missingCodecTech = await fetchTrackTechInfo(tr);
    expect(missingCodecTech.codec).toBe('');
    expect(missingCodecTech.bitDepth).toBeNull();
    expect(missingCodecTech.channels).toBe(0);
  });

  it('evaluates dynamic %bitrate% against the playing track when useDynamicBitrate is enabled', async () => {
    const tr = makeTrack({
      handle: 'h-vbr',
      path: 'C:\\Music\\vbr.mp3',
      codec: 'MP3',
      sampleRate: 44100,
      bitrate: 192,
      channels: 2,
    });

    fbMock.titleformat.eval.mockResolvedValueOnce({
      success: true,
      result: ['', 'lossy', 'MP3 VBR V0', '278', '44100', 'MP3', '2'].join(TRACK_TECH_FIELD_SEP),
    });

    const tech = await fetchTrackTechInfo(tr, { useDynamicBitrate: true });
    expect(fbMock.titleformat.eval).toHaveBeenCalledTimes(1);
    const [pattern, pathArg] = fbMock.titleformat.eval.mock.calls[0];
    expect(pattern).toContain('%bitrate%');
    expect(pathArg).toBeUndefined();
    expect(tech.bitrate).toBe(278);
    expect(tech.encoding).toBe('lossy');
    expect(tech.channels).toBe(2);
  });

  it('connects $info(encoding) in fetchAlbumExtraMeta and populates encodingByPath', async () => {
    const t1 = makeTrack({ handle: 'h-enc-1', path: 'C:\\Music\\WV\\01.wv', codec: 'WavPack' });
    const t2 = makeTrack({ handle: 'h-enc-2', path: 'C:\\Music\\WV\\02.wv', codec: 'WavPack' });

    fbMock.titleformat.evalFieldsBatch.mockResolvedValueOnce({
      success: true,
      results: [
        { path: t1.path, success: true, bitDepth: '24', encoding: 'Lossy' },
        { path: t2.path, success: true, bitDepth: '24', encoding: 'lossless' },
      ],
    });

    const meta = await fetchAlbumExtraMeta('alb-wv', [t1, t2]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledWith(
      [t1.path, t2.path],
      expect.objectContaining({ encoding: '$info(encoding)' }),
    );
    expect(meta.encodingByPath).toEqual({
      [t1.path]: 'lossy',
      [t2.path]: 'lossless',
    });
  });

  // --- Ola 1A: TM-006 / 11.7B:M13 ---
  it('[TM-006] identifies internal queue playlist case-insensitively and prunes only unlocked non-autoplaylist [WebView Queue] when idle', async () => {
    expect(isInternalPlaylist('  [webview queue]  ')).toBe(true);
    expect(isInternalPlaylist('Favorites')).toBe(false);

    fbMock.queue.getCount.mockResolvedValueOnce({ success: true, count: 0 });
    fbMock.playlist.getAll.mockResolvedValueOnce({
      success: true,
      playlists: [
        {
          index: 0,
          guid: 'wv-locked-guid',
          name: WEBVIEW_QUEUE_PLAYLIST,
          trackCount: 3,
          isActive: false,
          isPlaying: false,
          isLocked: true,
          isAutoplaylist: false,
        },
        {
          index: 1,
          guid: 'wv-auto-guid',
          name: WEBVIEW_QUEUE_PLAYLIST,
          trackCount: 4,
          isActive: false,
          isPlaying: false,
          isLocked: false,
          isAutoplaylist: true,
        },
        {
          index: 2,
          guid: 'wv-idle-guid',
          name: '  [webview queue]  ',
          trackCount: 2,
          isActive: false,
          isPlaying: false,
          isLocked: false,
          isAutoplaylist: false,
        },
      ],
    });

    await pruneInternalQueuePlaylistIfIdle();

    expect(fbMock.playlist.clear).toHaveBeenCalledTimes(1);
    expect(fbMock.playlist.clear).toHaveBeenCalledWith('wv-idle-guid');
  });

  // --- Ola 1A: TM-007 / 11.7B:M14 ---
  it('[TM-007] falls back on { success: false } and IPC rejections across queueTracks, playTracksNext, and addTracksToPlaylist', async () => {
    const t1 = makeTrack({ handle: 'h-fb-1', path: 'C:\\Music\\Fallback\\01.flac' });
    const stagingPl: PlaylistInfo = {
      index: 1,
      guid: 'wv-q-guid',
      name: WEBVIEW_QUEUE_PLAYLIST,
      trackCount: 0,
      isActive: false,
      isPlaying: false,
      isLocked: false,
      isAutoplaylist: false,
    };

    // 1) queueTracks: queue.add returns { success: false } -> falls back to queue.addPaths (kills 11.7B:M14)
    fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [stagingPl] });
    fbMock.playlist.addHandles.mockResolvedValue({
      success: true,
      addedCount: 1,
      countBefore: 0,
    });
    fbMock.queue.add.mockResolvedValueOnce({ success: false, error: 'busy' });
    fbMock.queue.addPaths.mockResolvedValueOnce({ success: true });

    expect(await queueTracks([t1])).toBe(true);
    expect(fbMock.queue.addPaths).toHaveBeenCalledWith([t1.path]);

    // Both queue.add and queue.addPaths failing -> returns false
    fbMock.queue.add.mockResolvedValueOnce({ success: false, error: 'busy' });
    fbMock.queue.addPaths.mockResolvedValueOnce({ success: false, error: 'queue full' });
    expect(await queueTracks([t1])).toBe(false);

    // 2) playTracksNext: queue.insertNext returns { success: false } -> falls back to path array; both failing -> false
    fbMock.queue.insertNext
      .mockResolvedValueOnce({ success: false, error: 'busy' })
      .mockResolvedValueOnce({ success: true });
    expect(await playTracksNext([t1])).toBe(true);
    expect(fbMock.queue.insertNext).toHaveBeenNthCalledWith(2, [t1.path], 0);

    fbMock.queue.insertNext
      .mockRejectedValueOnce(new Error('IPC down'))
      .mockRejectedValueOnce(new Error('IPC still down'));
    expect(await playTracksNext([t1])).toBe(false);

    // 3) addTracksToPlaylist: playlist.addHandles { success: false } -> falls back to playlist.add; rejection + failure -> false
    fbMock.playlist.addHandles.mockResolvedValueOnce({ success: false, error: 'invalid handle' });
    fbMock.playlist.add.mockResolvedValueOnce({ success: true });
    expect(await addTracksToPlaylist('pl-target', [t1])).toBe(true);
    expect(fbMock.playlist.add).toHaveBeenCalledWith('pl-target', [t1.path]);

    fbMock.playlist.addHandles.mockRejectedValueOnce(new Error('handle IPC fail'));
    fbMock.playlist.add.mockResolvedValueOnce({ success: false, error: 'locked' });
    expect(await addTracksToPlaylist('pl-target', [t1])).toBe(false);
  });

  // --- Ola 1A: EM-001 ---
  it('[EM-001] httpGetText awaits async http:response via fb.http.request, rejects incomplete receipts, and logs failures', async () => {
    fbMock.http.get.mockResolvedValueOnce({
      success: true,
      async: true,
      requestId: 'req-lrc-1',
    });

    const pending = httpGetText('https://lrclib.net/api/get?track_name=Test');
    await Promise.resolve();
    await Promise.resolve();
    fbMock.emit('http:response', {
      requestId: 'req-lrc-1',
      success: true,
      status: 200,
      body: '{"syncedLyrics":"[00:01.00]Hello"}',
    });

    const okRes = await pending;
    expect(fbMock.http.request).toHaveBeenCalledWith(
      'https://lrclib.net/api/get?track_name=Test',
      expect.objectContaining({ timeout: expect.any(Number) }),
    );
    expect(okRes).toEqual({
      success: true,
      status: 200,
      body: '{"syncedLyrics":"[00:01.00]Hello"}',
    });

    // Incomplete receipt without status/body must NOT resolve as success
    fbMock.http.request.mockResolvedValueOnce({
      success: true,
      async: true,
      requestId: 'req-no-body',
    });
    const incompleteRes = await httpGetText('https://lrclib.net/api/search?track_name=Test');
    expect(incompleteRes.success).toBe(false);
    expect(getDiagEntries().length).toBeGreaterThan(0);

    // Rejected request returns error and logs to diagLog
    clearDiagLog();
    fbMock.http.request.mockRejectedValueOnce(new Error('HTTP timeout'));
    const errRes = await httpGetText('https://lrclib.net/api/search?track_name=Timeout');
    expect(errRes).toEqual({ success: false, error: 'HTTP timeout' });
    expect(getDiagEntries().some((e) => e.detail === 'HTTP timeout')).toBe(true);
  });

  // --- Ola 1A: EM-002 ---
  it('[EM-002] writeTrackMetadata waits for metadata:writeComplete, handles deferred error, PERMISSION_DENIED, and dispatched:false without premature cache invalidation', async () => {
    const tr = makeTrack({ handle: 'h-meta-w', path: 'C:\\Music\\Write\\01.flac' });
    fbMock.titleformat.evalFieldsBatch.mockResolvedValue({
      success: true,
      results: [{ path: tr.path, success: true, advisory: '0', bitDepth: '24', rating: '3' }],
    });
    await fetchAlbumExtraMeta('alb-write', [tr]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);

    // 1) Deferred failure via metadata:writeComplete
    fbMock.metadata.write.mockResolvedValueOnce({
      success: true,
      path: tr.path,
      handlePath: tr.path,
      subsong: 0,
      dispatched: true,
      note: 'Write queued',
    });
    const failedWritePromise = writeTrackMetadata(tr.path, { TITLE: 'Broken Write' }, 0);
    // Listener MUST be registered before metadata.write resolves
    expect(fbMock.listenerCount('metadata:writeComplete')).toBe(1);
    await Promise.resolve();
    await Promise.resolve();
    fbMock.emit('metadata:writeComplete', {
      operation: 'write',
      path: tr.path,
      subsong: 0,
      code: 2,
      success: false,
      status: 'error',
    });
    const failRes = await failedWritePromise;
    expect(failRes.success).toBe(false);
    expect(fbMock.listenerCount('metadata:writeComplete')).toBe(0);
    expect(getDiagEntries().length).toBeGreaterThan(0);

    // Cache MUST still be intact after failed write (no premature invalidation)
    await fetchAlbumExtraMeta('alb-write', [tr]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);

    // 2) Synchronous PERMISSION_DENIED (as observed in LHP-03)
    clearDiagLog();
    fbMock.metadata.write.mockResolvedValueOnce({
      success: false,
      code: 'PERMISSION_DENIED',
      error: 'metadata.write: path security denied',
    });
    const deniedRes = await writeTrackMetadata(tr.path, { TITLE: 'Denied' }, 0);
    expect(deniedRes).toEqual({
      success: false,
      error: 'metadata.write: path security denied',
    });
    expect(fbMock.listenerCount('metadata:writeComplete')).toBe(0);
    expect(getDiagEntries().some((e) => e.detail?.includes('path security denied'))).toBe(true);
    await fetchAlbumExtraMeta('alb-write', [tr]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);

    // 3) dispatched: false / "No tags to update" resolves cleanly without hanging or invalidating cache
    fbMock.metadata.write.mockResolvedValueOnce({
      success: true,
      path: tr.path,
      dispatched: false,
      note: 'No tags to update',
    });
    const noopRes = await writeTrackMetadata(tr.path, {}, 0);
    expect(noopRes.success).toBe(true);
    expect(fbMock.listenerCount('metadata:writeComplete')).toBe(0);
    await fetchAlbumExtraMeta('alb-write', [tr]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);

    // 4) Confirmed success via metadata:writeComplete invalidates albumMetaCache
    const okRes = await writeTrackMetadata(tr.path, { TITLE: 'Confirmed Title' }, 0);
    expect(okRes.success).toBe(true);
    expect(fbMock.listenerCount('metadata:writeComplete')).toBe(0);
    await fetchAlbumExtraMeta('alb-write', [tr]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);
  });

  // --- Ola 1A: EM-003 ---
  it('[EM-003] playAlbumTracks aborts when target is null, filters locked/autoplaylists on retry, uses playlistGuid, serializes mutations, and sanitizes NaN startIndex', async () => {
    const album = [
      makeTrack({ handle: 'h-em3-1', path: 'C:\\Music\\EM3\\01.flac' }),
      makeTrack({ handle: 'h-em3-2', path: 'C:\\Music\\EM3\\02.flac' }),
    ];

    // 1) Locked / autoplaylist on initial & retry + create fails -> MUST return false and NEVER touch playlist: 0
    const lockedLibPl: PlaylistInfo = {
      index: 3,
      guid: 'locked-lib-guid',
      name: LIBRARY_PLAYBACK_PLAYLIST,
      trackCount: 5,
      isActive: false,
      isPlaying: false,
      isLocked: true,
      isAutoplaylist: false,
    };
    fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [lockedLibPl] });
    fbMock.playlist.create.mockResolvedValueOnce({ success: false, error: 'create denied' });

    const aborted = await playAlbumTracks(album, 0);
    expect(aborted).toBe(false);
    expect(fbMock.playlist.replaceAllAndPlay).not.toHaveBeenCalled();

    // 2) Fallback replaceAllAndPlay uses playlistGuid (not mutable index) and sanitizes NaN startIndex
    const validLibPl: PlaylistInfo = {
      index: 4,
      guid: 'lib-valid-guid',
      name: LIBRARY_PLAYBACK_PLAYLIST,
      trackCount: 0,
      isActive: false,
      isPlaying: false,
      isLocked: false,
      isAutoplaylist: false,
    };
    fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [validLibPl] });
    fbMock.playlist.addHandles.mockResolvedValueOnce({
      success: false,
      error: 'handle resolution failed',
    });
    fbMock.playlist.replaceAllAndPlay.mockResolvedValueOnce({ success: true });

    const fallbackOk = await playAlbumTracks(album, Number.NaN);
    expect(fallbackOk).toBe(true);
    expect(fbMock.playlist.replaceAllAndPlay).toHaveBeenCalledWith({
      playlistGuid: 'lib-valid-guid',
      paths: [album[0].path, album[1].path],
      playIndex: 0,
    });

    // 3) Serializes concurrent mutations so callB waits while callA is mid-clear (no interleaving)
    const albumB = [makeTrack({ handle: 'h-em3-b1', path: 'C:\\Music\\EM3B\\01.flac' })];
    const clearStarted = createDeferred<void>();
    const clearDeferred = createDeferred<{ success: true }>();
    const ops: string[] = [];

    fbMock.playlist.clear
      .mockImplementationOnce(() => {
        ops.push('clear:A:start');
        clearStarted.resolve();
        return clearDeferred.promise;
      })
      .mockImplementationOnce(async () => {
        ops.push('clear:B');
        return { success: true };
      });
    fbMock.playlist.addHandles.mockImplementation(async (_guid, handles) => {
      ops.push(`addHandles:${handles.length}`);
      return { success: true, addedCount: handles.length, countBefore: 0 };
    });

    const callA = playAlbumTracks(album, 0);
    await clearStarted.promise;
    const callB = playAlbumTracks(albumB, Number.NaN);
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }

    // While callA holds the mutation lock during clear, callB MUST NOT have called clear yet
    expect(ops).toEqual(['clear:A:start']);

    clearDeferred.resolve({ success: true });
    const [resA, resB] = await Promise.all([callA, callB]);
    expect(resA).toBe(false);
    expect(resB).toBe(true);
    expect(ops).toEqual(['clear:A:start', 'clear:B', 'addHandles:1']);
    expect(fbMock.playlist.playTrack).toHaveBeenLastCalledWith('lib-valid-guid', 0);
  });

  // --- Ola 1A: EM-019 ---
  it('[EM-019] fetchTrackExplicit and fetchAlbumExtraMeta do not cache failures or infoAvailable:false, log errors, and avoid TDZ ReferenceError', async () => {
    const tr = makeTrack({ handle: 'h-em19', path: 'C:\\Music\\EM19\\01.flac' });

    // 1) fetchTrackExplicit must NOT cache false on !res.success
    fbMock.titleformat.eval
      .mockResolvedValueOnce({ success: false, error: 'eval unavailable' })
      .mockResolvedValueOnce({ success: true, result: '1' });

    expect(await fetchTrackExplicit(tr)).toBe(false);
    expect(getDiagEntries().some((e) => e.detail?.includes('eval unavailable'))).toBe(true);
    expect(await fetchTrackExplicit(tr)).toBe(true);
    expect(fbMock.titleformat.eval).toHaveBeenCalledTimes(2);

    // 2) fetchAlbumExtraMeta skips caching when row.infoAvailable === false
    clearAlbumExtraMetaCache();
    clearDiagLog();
    fbMock.titleformat.evalFieldsBatch
      .mockResolvedValueOnce({
        success: true,
        results: [
          {
            path: tr.path,
            success: true,
            infoAvailable: false,
            advisory: '',
            bitDepth: '16',
          },
        ],
      })
      .mockResolvedValueOnce({
        success: true,
        results: [
          {
            path: tr.path,
            success: true,
            infoAvailable: true,
            advisory: '1',
            bitDepth: '24',
          },
        ],
      });

    const firstMeta = await fetchAlbumExtraMeta('alb-unavail', [tr]);
    expect(firstMeta.explicitByPath[tr.path]).toBeUndefined();
    const secondMeta = await fetchAlbumExtraMeta('alb-unavail', [tr]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);
    expect(secondMeta.explicitByPath[tr.path]).toBe(true);
    expect(secondMeta.bitDepthByPath[tr.path]).toBe(24);

    // 3) fetchAlbumExtraMeta logs !res.success to diagLog and does not cache
    clearAlbumExtraMetaCache();
    clearDiagLog();
    fbMock.titleformat.evalFieldsBatch.mockResolvedValueOnce({
      success: false,
      error: 'batch eval denied',
    });
    await fetchAlbumExtraMeta('alb-fail', [tr]);
    expect(getDiagEntries().some((e) => e.detail?.includes('batch eval denied'))).toBe(true);

    // 4) Synchronous throw inside evalFieldsBatch must NOT trigger TDZ ReferenceError on `promise`
    clearAlbumExtraMetaCache();
    clearDiagLog();
    fbMock.titleformat.evalFieldsBatch.mockImplementationOnce(() => {
      throw new Error('sync host failure');
    });
    const syncMeta = await fetchAlbumExtraMeta('alb-tdz', [tr]);
    expect(syncMeta.explicitByPath).toEqual({});
    expect(getDiagEntries().some((e) => e.detail === 'sync host failure')).toBe(true);
  });

  // --- Ola 1A: EM-024 ---
  it('[EM-024] openLibraryPreferences falls back to openPreferences and logs code/error on { success: false }', async () => {
    fbMock.config.showLibraryPreferences.mockResolvedValueOnce({
      success: false,
      code: 'OPERATION_FAILED',
      error: 'Media Library preferences blocked',
    });
    fbMock.misc.showPreferences.mockResolvedValueOnce({
      success: false,
      code: 'NOT_SUPPORTED',
      error: 'Preferences dialog unavailable',
    });

    await openLibraryPreferences();

    expect(fbMock.misc.showPreferences).toHaveBeenCalledTimes(1);
    const diagDetails = getDiagEntries()
      .map((e) => e.detail)
      .join(' | ');
    expect(diagDetails).toContain('OPERATION_FAILED');
    expect(diagDetails).toContain('Media Library preferences blocked');
    expect(diagDetails).toContain('NOT_SUPPORTED');

    clearDiagLog();
    fbMock.misc.showPreferences.mockResolvedValueOnce({
      success: false,
      code: 'TIMEOUT',
      error: 'Dialog timed out',
    });
    await openPreferences();
    expect(getDiagEntries().some((e) => e.detail?.includes('TIMEOUT'))).toBe(true);
  });

  // --- Ola 1A: TM-008 (checkTrackLyricsExists wrapper) ---
  it('[TM-008/EM-005] checkTrackLyricsExists detects file sidecars, embedded-only sources, and logs failures', async () => {
    fbMock.lyrics.exists.mockResolvedValueOnce({
      success: true,
      exists: true,
      sources: ['embedded', 'file:01 Song.lrc'],
    });
    expect(await checkTrackLyricsExists('C:\\Music\\01.flac')).toEqual({
      success: true,
      exists: true,
      hasFileSidecar: true,
      sources: ['embedded', 'file:01 Song.lrc'],
    });

    fbMock.lyrics.exists.mockResolvedValueOnce({
      success: true,
      exists: true,
      sources: ['embedded'],
    });
    expect(await checkTrackLyricsExists('C:\\Music\\02.flac')).toEqual({
      success: true,
      exists: true,
      hasFileSidecar: false,
      sources: ['embedded'],
    });

    fbMock.lyrics.exists.mockResolvedValueOnce({
      success: false,
      error: 'Permission denied',
    });
    const failed = await checkTrackLyricsExists('C:\\Music\\03.flac');
    expect(failed.success).toBe(false);
    expect(failed.error).toBe('Permission denied');
    expect(getDiagEntries().some((e) => e.detail === 'Permission denied')).toBe(true);
  });

  // --- Ola 1A: TM-008 (fetchTrackEncodings) ---
  it('[TM-008] fetchTrackEncodings normalizes encodings and ignores failed rows', async () => {
    fbMock.titleformat.evalFieldsBatch.mockResolvedValueOnce({
      success: true,
      results: [
        { path: 'C:\\Music\\a.flac', success: true, encoding: 'Lossless' },
        { path: 'C:\\Music\\b.mp3', success: false, encoding: 'lossy' },
        { path: 'C:\\Music\\c.opus', success: true, infoAvailable: false, encoding: 'lossy' },
      ],
    });

    const enc = await fetchTrackEncodings([
      'C:\\Music\\a.flac',
      'C:\\Music\\b.mp3',
      'C:\\Music\\c.opus',
    ]);
    expect(enc).toEqual({ 'C:\\Music\\a.flac': 'lossless' });
  });

  // --- Ola 1A: EM-023, EM-078, TM-023, TM-057 ---
  it('[EM-023/EM-078/TM-023/TM-057] mockFbSdk returns fresh copies, enforces disconnected-host semantics, and aligns SDK + fixture contracts', async () => {
    const wf1 = await fbMock.audio.generateFullWaveform('C:\\a.flac');
    const wf2 = await fbMock.audio.generateFullWaveform('C:\\a.flac');
    expect(wf1).not.toBe(wf2);
    expect(wf1.waveform).not.toBe(wf2.waveform);
    expect(wf1.cached).toBe(false);
    expect('fromCache' in wf1).toBe(false);
    expect(wf1.resolution).toBeTypeOf('number');

    const libStatus = await fbMock.library.getStatus();
    expect(libStatus).toMatchObject({
      success: true,
      enabled: true,
      initialized: true,
      scanning: false,
    });

    const rgSettings = await fbMock.replaygain.getSettings();
    expect(rgSettings).toMatchObject({ success: true, active: false });

    const orderRes = await fbMock.player.setOrder('shuffle-tracks');
    expect(orderRes).toEqual({ success: true, order: 4, orderName: 'shuffle-tracks' });

    const specSub = fbMock.audio.subscribeSpectrum(vi.fn(), { output: 'bands', bands: 32 });
    expect(await specSub.ready).toMatchObject({ ok: true, output: 'bands', bands: 32 });

    const failedSpec = createFailedSpectrumSub('NOT_SUPPORTED');
    expect(await failedSpec.ready).toMatchObject({ ok: false, code: 'NOT_SUPPORTED' });

    const nullFormatStream = createDefaultPcmStream({ format: null });
    expect(nullFormatStream.format).toBeNull();

    // Fixtures (TM-023)
    expect(makeOutput().bufferLength).toBe(0.25);
    expect(makeTrack({ path: 'C:\\Music\\Cue.cue', subsong: 2 }).handle).toBe(
      'C:\\Music\\Cue.cue|subsong:2',
    );
    expect(makePlayback({ volume: 50 }).volumeDb).toBeLessThan(0);

    // Disconnected host semantics (EM-023)
    fbMock.isAvailable.mockReturnValue(false);
    expect(await fbMock.ready()).toBe(false);
    expect(await fbMock.playlist.getAll()).toMatchObject({
      success: false,
      code: 'NOT_SUPPORTED',
      error: 'No foobar2000 host is available',
    });
    const unsub = fbMock.on('playback:stateChanged', vi.fn());
    expect(fbMock.listenerCount('playback:stateChanged')).toBe(0);
    unsub();
  });

  // --- Ola 1B: EM-076 ---
  it('[EM-076] subscribePlaylistEvents supports fb.ready() late injection, early unsubscribe, and rejection/false guards', async () => {
    // 1) Late injection success: false -> ready() -> true
    fbMock.isAvailable.mockReturnValue(false);
    const readyOk = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(readyOk.promise);
    const onChange = vi.fn();
    const onActivated = vi.fn();

    const unsubLate = subscribePlaylistEvents({ onChange, onActivated });
    expect(fbMock.listenerCount('playlist:created')).toBe(0);

    fbMock.isAvailable.mockReturnValue(true);
    readyOk.resolve(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(fbMock.listenerCount('playlist:created')).toBe(1);
    expect(fbMock.listenerCount('playlist:activated')).toBe(1);
    fbMock.emit('playlist:created');
    fbMock.emit('playlist:activated');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onActivated).toHaveBeenCalledTimes(1);

    unsubLate();
    expect(fbMock.listenerCount('playlist:created')).toBe(0);
    expect(fbMock.listenerCount('playlist:activated')).toBe(0);

    // 2) Unsubscribe before ready() resolves -> 0 leaked listeners
    fbMock.isAvailable.mockReturnValue(false);
    const readyEarly = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(readyEarly.promise);
    const unsubEarly = subscribePlaylistEvents({ onChange: vi.fn(), onActivated: vi.fn() });
    unsubEarly();

    fbMock.isAvailable.mockReturnValue(true);
    readyEarly.resolve(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.listenerCount()).toBe(0);

    // 3) ready() resolves false or rejects -> 0 listeners, 0 unhandled rejections
    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockResolvedValueOnce(false);
    const uFalse = subscribePlaylistEvents({ onChange: vi.fn() });
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.listenerCount()).toBe(0);
    uFalse();

    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockRejectedValueOnce(new Error('ready failed'));
    const uRej = subscribePlaylistEvents({ onChange: vi.fn() });
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.listenerCount()).toBe(0);
    uRej();
  });

  // --- Ola 1B: EM-077 ---
  it('[EM-077] playPlaylistShuffled checks setOrder().success and logs failures instead of returning false success', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.player.setOrder.mockResolvedValueOnce({
      success: false,
      code: 'OPERATION_FAILED',
      error: 'Playback order locked',
    });

    const ok = await playPlaylistShuffled('pl-1', 0);
    expect(ok).toBe(false);
    expect(fbMock.playlist.playTrack).not.toHaveBeenCalled();
    const diagDetails = getDiagEntries()
      .map((e) => e.detail ?? '')
      .join(' | ');
    expect(diagDetails).toContain('Playback order locked');
  });

  // --- Ola 6A: EM-135 (Red-safe using existing TS signature) ---
  it('[EM-135] subscribePlaylistEvents listens to playlist:lockChanged, playlist:reordered, and playlist:autoplaylistConfigChanged', () => {
    const onChange = vi.fn();
    const unsub = subscribePlaylistEvents({ onChange });

    expect(fbMock.listenerCount('playlist:lockChanged')).toBe(1);
    expect(fbMock.listenerCount('playlist:reordered')).toBe(1);
    expect(fbMock.listenerCount('playlist:autoplaylistConfigChanged')).toBe(1);

    fbMock.emit('playlist:lockChanged', { playlist: 0, playlistGuid: 'g1', locked: true });
    fbMock.emit('playlist:reordered', { count: 2, guids: ['g2', 'g1'] });
    fbMock.emit('playlist:autoplaylistConfigChanged', { playlistGuid: 'g1', revision: 'r1' });
    expect(onChange).toHaveBeenCalledTimes(3);

    unsub();
    expect(fbMock.listenerCount('playlist:lockChanged')).toBe(0);
    expect(fbMock.listenerCount('playlist:reordered')).toBe(0);
    expect(fbMock.listenerCount('playlist:autoplaylistConfigChanged')).toBe(0);
  });

  // --- Ola 6A: typed wrapper contracts (EM-123, EM-125, EM-135) ---
  it('[EM-123/EM-125/EM-135] propagates string[] metadata writes, contentVersion, expectedVersion/STALE_TARGET, and dedicated playlist event handlers', async () => {
    // 1) writeTrackMetadata accepts string[] multivalue tags and empty [] removal
    const tr = makeTrack({ path: 'C:\\Music\\MultiWrap.flac' });
    fbMock.metadata.write.mockResolvedValueOnce({
      success: true,
      path: tr.path,
      dispatched: false,
    });
    const wRes = await writeTrackMetadata(tr.path, {
      ARTIST: ['Miles Davis', 'John Coltrane'],
      GENRE: [],
      TITLE: 'Act I; Scene 2',
    });
    expect(wRes.success).toBe(true);
    expect(fbMock.metadata.write).toHaveBeenCalledWith(
      tr.path,
      {
        ARTIST: ['Miles Davis', 'John Coltrane'],
        GENRE: [],
        TITLE: 'Act I; Scene 2',
      },
      undefined,
    );

    // 2) getPlaylistTracks propagates contentVersion
    fbMock.playlist.getTracks.mockResolvedValueOnce({
      success: true,
      tracks: [],
      contentVersion: 'cv-abc-123',
    });
    const page = await getPlaylistTracks('pl-g', 0, 50);
    expect(page).toEqual({ success: true, tracks: [], contentVersion: 'cv-abc-123' });

    // 3) movePlaylistTracks / removePlaylistTracks pass expectedVersion when defined, omit when undefined, and surface STALE_TARGET
    fbMock.playlist.moveTracks.mockResolvedValueOnce({
      success: true,
      contentVersion: 'cv-after-move',
    });
    expect(await movePlaylistTracks('pl-g', [0], 1, 'cv-abc-123')).toEqual({
      success: true,
      contentVersion: 'cv-after-move',
    });
    expect(fbMock.playlist.moveTracks).toHaveBeenCalledWith('pl-g', [0], 1, 'cv-abc-123');

    fbMock.playlist.moveTracks.mockResolvedValueOnce({
      success: false,
      code: 'STALE_TARGET',
      error: 'Version mismatch',
    });
    expect(await movePlaylistTracks('pl-g', [0], 1)).toEqual({
      success: false,
      code: 'STALE_TARGET',
      error: 'Version mismatch',
    });
    expect(fbMock.playlist.moveTracks).toHaveBeenLastCalledWith('pl-g', [0], 1);

    fbMock.playlist.removeTracks.mockResolvedValueOnce({
      success: false,
      code: 'STALE_TARGET',
      error: 'Playlist changed',
    });
    expect(await removePlaylistTracks('pl-g', [2], 'cv-stale')).toEqual({
      success: false,
      code: 'STALE_TARGET',
      error: 'Playlist changed',
    });
    expect(fbMock.playlist.removeTracks).toHaveBeenCalledWith('pl-g', [2], 'cv-stale');

    // 4) subscribePlaylistEvents wires dedicated callbacks when provided
    const onChange = vi.fn();
    const onLockChanged = vi.fn();
    const onReordered = vi.fn();
    const onAutoplaylistConfigChanged = vi.fn();
    const unsub = subscribePlaylistEvents({
      onChange,
      onLockChanged,
      onReordered,
      onAutoplaylistConfigChanged,
    });
    fbMock.emit('playlist:lockChanged');
    fbMock.emit('playlist:reordered');
    fbMock.emit('playlist:autoplaylistConfigChanged');
    expect(onChange).not.toHaveBeenCalled();
    expect(onLockChanged).toHaveBeenCalledTimes(1);
    expect(onReordered).toHaveBeenCalledTimes(1);
    expect(onAutoplaylistConfigChanged).toHaveBeenCalledTimes(1);
    unsub();
  });
});

// --- Ola 1B: TM-022 (Non-tautological consecutive pollution -> clean isolation via setupTests afterEach) ---
describe('[TM-022] setupTests global afterEach singleton isolation', () => {
  const tmTrack = makeTrack({ handle: 'h-tm022', path: 'C:\\Music\\TM022\\01.flac' });
  const tmLibPlaylist: PlaylistInfo = {
    index: 0,
    guid: 'tm022-lib-guid',
    name: LIBRARY_PLAYBACK_PLAYLIST,
    trackCount: 1,
    isActive: true,
    isPlaying: false,
    isLocked: false,
    isAutoplaylist: false,
  };

  function configureHostMocksForTm022(): void {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getVersionInfo.mockResolvedValue({
      success: true,
      version: 'foobar2000 v2.24.3',
      foobar2000: 'foobar2000 v2.24.3',
      versionFull: 'foobar2000',
      is64bit: true,
      isPortable: true,
      plugin: { name: 'foo_ui_webview2', version: '2.3.0' },
    });
    fbMock.titleformat.evalFieldsBatch.mockResolvedValue({
      success: true,
      results: [{ path: tmTrack.path, success: true, advisory: '0', bitDepth: '24', rating: '4' }],
    });
    fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [tmLibPlaylist] });
    fbMock.playlist.addHandles.mockResolvedValue({
      success: true,
      addedCount: 1,
      countBefore: 0,
    });
    fbMock.playlist.getTracksAt.mockResolvedValue({
      success: true,
      tracks: [{ path: tmTrack.path, subsong: 0 }],
    });
  }

  it('1) pollutes diagLog, cachedHostCapabilities, albumMetaCache, and fbActions session state without any local cleanup', async () => {
    configureHostMocksForTm022();

    logDiag('settings', 'tm022-polluted-entry', 'should-not-leak');
    expect(getDiagEntries()).toHaveLength(1);

    const caps = await fetchHostRuntimeCapabilities(false);
    expect(caps.failedDomains).toEqual([]);
    expect(fbMock.config.getVersionInfo).toHaveBeenCalledTimes(1);

    await fetchAlbumExtraMeta('alb-tm022', [tmTrack]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);

    expect(await playAlbumTracks([tmTrack], 0)).toBe(true);
    expect(fbMock.playlist.clear).toHaveBeenCalledTimes(1);

    // Confirm fbActions session signature fast-path is now hot within the same test
    expect(await playAlbumTracks([tmTrack], 0)).toBe(true);
    expect(fbMock.playlist.getTracksAt).toHaveBeenCalledTimes(1);
    expect(fbMock.playlist.clear).toHaveBeenCalledTimes(1);
  });

  it('2) starts with all singletons clean exclusively thanks to setupTests afterEach', async () => {
    configureHostMocksForTm022();

    // 1) diagLog was cleared globally
    expect(getDiagEntries()).toEqual([]);

    // 2) cachedHostCapabilities was cleared globally -> must re-query host IPC
    await fetchHostRuntimeCapabilities(false);
    expect(fbMock.config.getVersionInfo).toHaveBeenCalledTimes(1);

    // 3) albumMetaCache was cleared globally -> must re-query titleformat.evalFieldsBatch
    await fetchAlbumExtraMeta('alb-tm022', [tmTrack]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);

    // 4) fbActions session state (lastLibraryPlaylistGuid / lastLibrarySignature) was cleared globally
    //    -> must rebuild playlist (clear + addHandles) instead of taking the stale getTracksAt fast-path
    expect(await playAlbumTracks([tmTrack], 0)).toBe(true);
    expect(fbMock.playlist.getTracksAt).not.toHaveBeenCalled();
    expect(fbMock.playlist.clear).toHaveBeenCalledTimes(1);
    expect(fbMock.playlist.addHandles).toHaveBeenCalledTimes(1);
  });
});

describe('EM-154 — openPreferences boolean contract', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearDiagLog();
    fbMock.isAvailable.mockReturnValue(true);
  });

  afterEach(() => {
    clearDiagLog();
    resetMockFbSdk(fbMock);
  });

  it('returns false without calling IPC or logging when host is unavailable', async () => {
    fbMock.isAvailable.mockReturnValue(false);

    const ok = await openPreferences();

    expect(ok).toBe(false);
    expect(fbMock.misc.showPreferences).not.toHaveBeenCalled();
    expect(getDiagEntries()).toEqual([]);
  });

  it('returns false and logs scope:playback when misc.showPreferences resolves with { success: false }', async () => {
    fbMock.misc.showPreferences.mockResolvedValueOnce({
      success: false,
      code: 'NOT_SUPPORTED',
      error: 'unavailable',
    });

    const ok = await openPreferences();

    expect(ok).toBe(false);
    expect(getDiagEntries()).toEqual([
      expect.objectContaining({
        scope: 'playback',
        level: 'warn',
        message: 'misc.showPreferences failed',
        detail: 'NOT_SUPPORTED: unavailable',
      }),
    ]);
  });

  it('returns false and logs scope:playback when misc.showPreferences rejects', async () => {
    fbMock.misc.showPreferences.mockRejectedValueOnce(new Error('IPC bridge reset'));

    const ok = await openPreferences();

    expect(ok).toBe(false);
    expect(getDiagEntries()).toEqual([
      expect.objectContaining({
        scope: 'playback',
        level: 'warn',
        message: 'misc.showPreferences IPC failed',
        detail: 'IPC bridge reset',
      }),
    ]);
  });

  it('returns true with no diagLog entries when misc.showPreferences succeeds', async () => {
    fbMock.misc.showPreferences.mockResolvedValueOnce({ success: true });

    const ok = await openPreferences();

    expect(ok).toBe(true);
    expect(getDiagEntries()).toEqual([]);
  });
});
