// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advanceTimersAndFlush,
  createDeferred,
  settleAsync,
} from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack as makeBaseTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import type { LibraryTrack } from 'foo-webview-sdk';
import type { Track } from '@/types/models';
import { artworkCache } from '@/services/artworkCache';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { useLibrary } from '@/hooks/useLibrary';

function makeTrack(overrides: Partial<Track> = {}): LibraryTrack {
  const handle = overrides.handle ?? 'h-1';
  const path = overrides.path ?? `C:\\Music\\Album\\${handle}.flac`;
  return {
    ...makeBaseTrack({
      handle,
      path,
      absolutePath: path,
      title: `Track ${handle}`,
      artist: 'Artist A',
      artists: ['Artist A'],
      album: 'Album A',
      albumArtist: 'Artist A',
      albumArtists: ['Artist A'],
      date: '2023',
      duration: 210,
      fileSize: 40_000_000,
      bitrate: 2400,
      rating: 4,
      ...overrides,
    }),
    index: 0,
  };
}

async function flushAct(): Promise<void> {
  await act(async () => {
    await settleAsync();
  });
}

describe('useLibrary', () => {
  beforeEach(async () => {
    resetMockFbSdk(fbMock);
    await artworkCache.clear(false, false);
    clearDiagLog();
    vi.spyOn(artworkCache, 'scheduleBackgroundPrewarm').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('loads built-in demo tracks when foobar2000 host is unavailable', async () => {
    fbMock.isAvailable.mockReturnValue(false);

    const { result } = renderHook(() => useLibrary());
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.hostAvailable).toBe(false);
    expect(result.current.tracks.length).toBe(3);
    expect(result.current.albums.length).toBe(2);
    expect(result.current.error).toBeNull();
  });

  it('loads fast-path library, probes bit depths, fetches recently added, and cleans up listeners', async () => {
    const t1 = makeTrack({ handle: 'h-1', album: 'Kind of Blue', artist: 'Miles Davis' });
    const t2 = makeTrack({ handle: 'h-2', album: 'In Rainbows', artist: 'Radiohead' });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 2 });
    fbMock.library.getAll.mockResolvedValue({ success: true, tracks: [t1, t2] });
    fbMock.titleformat.evalFieldsBatch.mockResolvedValue({
      success: true,
      results: [
        { path: t1.path, success: true, bps: '24' },
        { path: t2.path, success: true, bps: '16' },
      ],
    });
    fbMock.library.getRecentlyAdded.mockResolvedValue({
      success: true,
      tracks: [t2],
    });

    const { result, unmount } = renderHook(() => useLibrary());
    await waitFor(() => {
      expect(result.current.albums.find((a) => a.title === 'Kind of Blue')?.bitDepth).toBe(24);
      expect(result.current.recentTrackKeys).toEqual([t2.path]);
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.tracks).toHaveLength(2);
    expect(result.current.albums).toHaveLength(2);
    expect(result.current.albums.find((a) => a.title === 'In Rainbows')?.bitDepth).toBe(16);
    expect(fbMock.listenerCount()).toBe(4);

    unmount();
    expect(fbMock.listenerCount()).toBe(0);
  });

  it('falls back to enumerateTracks when single getAll fails and handles status errors cleanly', async () => {
    const t1 = makeTrack({ handle: 'h-enum' });
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValue({ success: false });
    fbMock.library.enumerateTracks.mockImplementation(async function* () {
      yield { tracks: [t1] };
    });

    const first = renderHook(() => useLibrary());
    await waitFor(() => {
      expect(first.result.current.tracks).toHaveLength(1);
    });
    expect(first.result.current.tracks[0].handle).toBe('h-enum');
    first.unmount();

    // Error status path
    fbMock.library.getStatus.mockResolvedValue({
      success: false,
      error: 'Media library database busy',
    });
    const second = renderHook(() => useLibrary());
    await waitFor(() => {
      expect(second.result.current.error).toBe('Media library database busy');
    });
    expect(second.result.current.isLoading).toBe(false);
  });

  it('streams paginated libraries (>4000 tracks) progressively while deferring background probes until complete', async () => {
    const page1Track = makeTrack({ handle: 'p1', album: 'Page One' });
    const page2Track = makeTrack({ handle: 'p2', album: 'Page Two' });

    const page1 = createDeferred<{ success: true; tracks: LibraryTrack[] }>();
    const page2 = createDeferred<{ success: true; tracks: LibraryTrack[] }>();

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 4500 });
    fbMock.library.getAll.mockReturnValueOnce(page1.promise).mockReturnValueOnce(page2.promise);

    const { result } = renderHook(() => useLibrary());
    await waitFor(() => {
      expect(fbMock.library.getAll).toHaveBeenCalledTimes(1);
    });

    page1.resolve({ success: true, tracks: [page1Track] });
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.tracks).toHaveLength(1);
    });
    expect(fbMock.titleformat.evalFieldsBatch).not.toHaveBeenCalled();
    expect(fbMock.library.getRecentlyAdded).not.toHaveBeenCalled();

    page2.resolve({ success: true, tracks: [page2Track] });
    await waitFor(() => {
      expect(result.current.tracks).toHaveLength(2);
      expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);
      expect(fbMock.library.getRecentlyAdded).toHaveBeenCalledTimes(1);
    });
  });

  it('coalesces library change events and performs targeted incremental sync without full cache wipe', async () => {
    vi.useFakeTimers();
    const tKeep = makeTrack({ handle: 'h-keep', album: 'Untouched Album' });
    const tMod = makeTrack({ handle: 'h-mod', title: 'Old Title', album: 'Mod Album' });
    const tRem = makeTrack({ handle: 'h-rem', album: 'Removed Album' });
    const tModUpdated = makeTrack({ handle: 'h-mod', title: 'New Title', album: 'Mod Album' });
    const tAdded = makeTrack({ handle: 'h-new', title: 'Brand New', album: 'New Album' });

    const invalidateSpy = vi.spyOn(artworkCache, 'invalidatePaths');
    const clearSpy = vi.spyOn(artworkCache, 'clear');

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 3 });
    fbMock.library.getAll.mockResolvedValue({ success: true, tracks: [tKeep, tMod, tRem] });
    fbMock.library.getChanges.mockResolvedValueOnce({
      success: true,
      epoch: 'ep-1',
      revision: 10,
      resync: false,
      changed: [],
      removed: [],
    });

    const { result } = renderHook(() => useLibrary());
    await flushAct();
    expect(result.current.tracks).toHaveLength(3);
    expect(result.current.cacheVersion).toBe(0);

    fbMock.library.getChanges.mockResolvedValueOnce({
      success: true,
      epoch: 'ep-1',
      revision: 12,
      resync: false,
      changed: ['h-mod', 'h-new'],
      removed: ['h-rem'],
    });
    fbMock.library.getTracks.mockResolvedValueOnce({
      success: true,
      tracks: [tModUpdated, tAdded],
    });

    act(() => {
      fbMock.emit('library:itemsAdded');
      vi.advanceTimersByTime(150);
      fbMock.emit('library:itemsModified');
      vi.advanceTimersByTime(150);
      fbMock.emit('library:itemsRemoved');
    });

    expect(fbMock.library.getTracks).not.toHaveBeenCalled();

    await act(async () => {
      await advanceTimersAndFlush(500);
    });

    expect(fbMock.library.getChanges).toHaveBeenLastCalledWith({ epoch: 'ep-1', since: 10 });
    expect(fbMock.library.getTracks).toHaveBeenCalledTimes(1);
    expect(result.current.tracks.map((t) => t.handle)).toEqual(['h-keep', 'h-mod', 'h-new']);
    expect(result.current.tracks.find((t) => t.handle === 'h-mod')?.title).toBe('New Title');
    expect(result.current.cacheVersion).toBe(1);

    expect(clearSpy).not.toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith([tModUpdated.path, tAdded.path, tRem.path]);
  });

  it('serializes concurrent incremental sync bursts sequentially without overlapping getChanges calls', async () => {
    vi.useFakeTimers();
    const t1 = makeTrack({ handle: 'h-1', title: 'V0' });
    const t1V1 = makeTrack({ handle: 'h-1', title: 'V1' });
    const t2New = makeTrack({ handle: 'h-2', title: 'Added In Burst 2' });
    const firstGetTracks = createDeferred<{ success: true; tracks: Track[] }>();

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValue({ success: true, tracks: [t1] });
    fbMock.library.getChanges
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 1,
        resync: false,
        changed: [],
        removed: [],
      })
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 2,
        resync: false,
        changed: ['h-1'],
        removed: [],
      })
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 3,
        resync: false,
        changed: ['h-2'],
        removed: [],
      });
    fbMock.library.getTracks
      .mockReturnValueOnce(firstGetTracks.promise)
      .mockResolvedValueOnce({ success: true, tracks: [t2New] });

    const { result } = renderHook(() => useLibrary());
    await flushAct();
    expect(result.current.tracks).toHaveLength(1);

    // Burst 1 enters syncIncrementalChanges and pauses at getTracks()
    act(() => {
      fbMock.emit('library:itemsModified');
    });
    await act(async () => {
      await advanceTimersAndFlush(500);
    });
    expect(fbMock.library.getChanges).toHaveBeenCalledTimes(2);
    expect(fbMock.library.getTracks).toHaveBeenCalledTimes(1);

    // Burst 2 arrives >450ms later while Burst 1 is still in flight -> must NOT call getChanges concurrently
    act(() => {
      fbMock.emit('library:itemsAdded');
    });
    await act(async () => {
      await advanceTimersAndFlush(500);
    });
    expect(fbMock.library.getChanges).toHaveBeenCalledTimes(2);

    // Resolve Burst 1 -> Burst 2 drains automatically using updated revision 2
    firstGetTracks.resolve({ success: true, tracks: [t1V1] });
    await flushAct();

    expect(fbMock.library.getChanges).toHaveBeenCalledTimes(3);
    expect(fbMock.library.getChanges).toHaveBeenLastCalledWith({ epoch: 'ep-1', since: 2 });
    expect(result.current.tracks.map((t) => `${t.handle}:${t.title}`)).toEqual([
      'h-1:V1',
      'h-2:Added In Burst 2',
    ]);
  });

  it('discards stale in-flight incremental sync and supersedes in-flight paginated load on reloadLibrary()', async () => {
    vi.useFakeTimers();
    const initial = makeTrack({ handle: 'h-1', title: 'Initial' });
    const staleDiffTrack = makeTrack({ handle: 'h-1', title: 'STALE_OVERWRITE' });
    const reloaded = makeTrack({ handle: 'h-fresh', title: 'Fresh After Reload' });
    const slowGetTracks = createDeferred<{ success: true; tracks: Track[] }>();

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValueOnce({ success: true, tracks: [initial] });
    fbMock.library.getChanges
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 1,
        resync: false,
        changed: [],
        removed: [],
      })
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 2,
        resync: false,
        changed: ['h-1'],
        removed: [],
      })
      .mockResolvedValue({
        success: true,
        epoch: 'ep-2',
        revision: 1,
        resync: false,
        changed: [],
        removed: [],
      });
    fbMock.library.getTracks.mockReturnValueOnce(slowGetTracks.promise);

    const { result, unmount } = renderHook(() => useLibrary());
    await flushAct();

    // Start incremental sync and hold it mid-flight
    act(() => {
      fbMock.emit('library:itemsModified');
    });
    await act(async () => {
      await advanceTimersAndFlush(500);
    });
    expect(fbMock.library.getTracks).toHaveBeenCalledTimes(1);

    // Trigger reloadLibrary() while slowGetTracks is still pending
    fbMock.library.getAll.mockResolvedValueOnce({ success: true, tracks: [reloaded] });
    await act(async () => {
      const p = result.current.reloadLibrary();
      await advanceTimersAndFlush(400);
      await p;
    });
    expect(result.current.tracks.map((t) => t.handle)).toEqual(['h-fresh']);

    // Stale pre-reload getTracks resolves late -> must be discarded by libraryEpochRef
    slowGetTracks.resolve({ success: true, tracks: [staleDiffTrack] });
    await flushAct();
    expect(result.current.tracks.map((t) => t.handle)).toEqual(['h-fresh']);
    unmount();

    // Case 2: reloadLibrary() supersedes an active paginated initial load cleanly
    const stalePage1 = createDeferred<{ success: true; tracks: LibraryTrack[] }>();
    const freshAfterReload = makeTrack({ handle: 'h-reloaded', title: 'Reloaded Track' });
    fbMock.library.getStatus
      .mockResolvedValueOnce({ success: true, enabled: true, count: 4500 })
      .mockResolvedValueOnce({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll
      .mockReturnValueOnce(stalePage1.promise)
      .mockResolvedValueOnce({ success: true, tracks: [freshAfterReload] });

    const second = renderHook(() => useLibrary());
    await flushAct();

    await act(async () => {
      const p = second.result.current.reloadLibrary();
      await advanceTimersAndFlush(400);
      await p;
    });
    expect(second.result.current.tracks.map((t) => t.handle)).toEqual(['h-reloaded']);

    // Old page 1 resolves after reload -> discarded
    stalePage1.resolve({ success: true, tracks: [makeTrack({ handle: 'h-stale-page' })] });
    await flushAct();
    expect(second.result.current.tracks.map((t) => t.handle)).toEqual(['h-reloaded']);
  });

  it('falls back to full reload on resync and clears caches cleanly during reloadLibrary', async () => {
    vi.useFakeTimers();
    const onToast = vi.fn();
    const t1 = makeTrack({ handle: 'h-1' });
    const t2 = makeTrack({ handle: 'h-2' });
    const clearSpy = vi.spyOn(artworkCache, 'clear');

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValue({ success: true, tracks: [t1] });
    fbMock.library.getChanges.mockResolvedValueOnce({
      success: true,
      epoch: 'ep-1',
      revision: 1,
      resync: false,
      changed: [],
      removed: [],
    });

    const { result } = renderHook(() => useLibrary(onToast));
    await flushAct();
    expect(result.current.tracks).toHaveLength(1);

    // 1) Resync triggered by itemsModified -> wipes caches and reloads all tracks
    fbMock.library.getChanges.mockResolvedValueOnce({
      success: true,
      epoch: 'ep-2',
      revision: 1,
      resync: true,
      changed: [],
      removed: [],
    });
    fbMock.library.getAll.mockResolvedValue({ success: true, tracks: [t1, t2] });
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 2 });

    act(() => {
      fbMock.emit('library:itemsModified');
    });
    await act(async () => {
      await advanceTimersAndFlush(500);
    });

    expect(clearSpy).toHaveBeenCalledWith(true, false);
    expect(result.current.tracks).toHaveLength(2);
    expect(result.current.cacheVersion).toBe(1);

    // 2) Explicit reloadLibrary() triggers full host rescan & toast
    clearSpy.mockClear();
    let reloadDone = false;
    await act(async () => {
      const p = result.current.reloadLibrary();
      await advanceTimersAndFlush(400);
      await p;
      reloadDone = true;
    });

    expect(reloadDone).toBe(true);
    expect(clearSpy).toHaveBeenCalledWith(true, true);
    expect(fbMock.library.invalidateCache).toHaveBeenCalledTimes(1);
    expect(fbMock.library.rescan).toHaveBeenCalledTimes(1);
    expect(fbMock.library.refresh).toHaveBeenCalledTimes(1);
    expect(result.current.cacheVersion).toBe(2);
    expect(onToast).toHaveBeenCalledWith('Library rescanned & cache refreshed');

    // 3) clearCaches() clears local caches and bumps cacheVersion so mounted CoverArt re-hydrates
    clearSpy.mockClear();
    act(() => {
      void result.current.clearCaches();
    });
    await flushAct();
    expect(clearSpy).toHaveBeenCalledWith(true, true);
    expect(result.current.cacheVersion).toBe(3);
  });

  it('retries failed paginated pages once and surfaces error + diagLog if pagination remains incomplete', async () => {
    const p1 = makeTrack({ handle: 'p1', album: 'Page One' });
    const p2 = makeTrack({ handle: 'p2', album: 'Page Two' });

    // Case A: Page 2 fails once, succeeds on retry -> complete load with zero error
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 4500 });
    fbMock.library.getAll
      .mockResolvedValueOnce({ success: true, tracks: [p1] })
      .mockResolvedValueOnce({ success: false, error: 'transient busy' })
      .mockResolvedValueOnce({ success: true, tracks: [p2] });

    const okRun = renderHook(() => useLibrary());
    await waitFor(() => {
      expect(okRun.result.current.tracks).toHaveLength(2);
    });
    expect(okRun.result.current.error).toBeNull();
    expect(fbMock.library.getAll).toHaveBeenCalledTimes(3);
    okRun.unmount();

    // Case B: Page 2 fails twice -> error set, toast fired, diagLog populated, cursor captured pre-fetch is NOT committed
    const onToast = vi.fn();
    clearDiagLog();
    fbMock.library.getChanges.mockClear();
    fbMock.library.getAll
      .mockResolvedValueOnce({ success: true, tracks: [p1] })
      .mockRejectedValueOnce(new Error('IPC timeout'))
      .mockRejectedValueOnce(new Error('IPC timeout'));

    const failRun = renderHook(() => useLibrary(onToast));
    await waitFor(() => {
      expect(failRun.result.current.error).toBe('IPC timeout');
    });

    expect(failRun.result.current.tracks).toHaveLength(1);
    expect(onToast).toHaveBeenCalledWith(
      'Library load incomplete — some tracks could not be fetched',
    );
    // Initial cursor probe ran before pagination, without advancing since cursor on failed load
    expect(fbMock.library.getChanges).toHaveBeenCalledTimes(1);
    expect(fbMock.library.getChanges).toHaveBeenCalledWith();
    expect(
      getDiagEntries().some(
        (e) => e.scope === 'library' && e.level === 'error' && e.detail === 'IPC timeout',
      ),
    ).toBe(true);
  });

  it('defers incremental sync events arriving mid-load cleanly and runs once when load completes', async () => {
    vi.useFakeTimers();
    const initial = makeTrack({ handle: 'h-init', title: 'Initial' });
    const updated = makeTrack({ handle: 'h-init', title: 'Updated' });
    const initialLoad = createDeferred<{ success: true; tracks: LibraryTrack[] }>();

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockReturnValueOnce(initialLoad.promise);
    fbMock.library.getChanges
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 1,
        resync: false,
        changed: [],
        removed: [],
      })
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 2,
        resync: false,
        changed: ['h-init'],
        removed: [],
      });
    fbMock.library.getTracks.mockResolvedValueOnce({ success: true, tracks: [updated] });

    const { result } = renderHook(() => useLibrary());
    await flushAct();

    act(() => {
      fbMock.emit('library:itemsModified');
    });
    await act(async () => {
      await advanceTimersAndFlush(500);
    });
    expect(fbMock.library.getTracks).not.toHaveBeenCalled();

    initialLoad.resolve({ success: true, tracks: [initial] });
    await flushAct();

    expect(fbMock.library.getTracks).toHaveBeenCalledTimes(1);
    expect(result.current.tracks[0]?.title).toBe('Updated');
  });

  it('reloads on library:initialized, falls back on incremental sync error, and logs background probe errors', async () => {
    vi.useFakeTimers();
    const t1 = makeTrack({ handle: 'h-init-1', album: 'Album One' });
    const t2 = makeTrack({ handle: 'h-init-2', album: 'Album Two' });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValueOnce({ success: true, tracks: [t1] });
    fbMock.library.getChanges.mockResolvedValueOnce({
      success: true,
      epoch: 'ep-1',
      revision: 1,
      resync: false,
      changed: [],
      removed: [],
    });
    fbMock.titleformat.evalFieldsBatch.mockRejectedValueOnce(new Error('TF batch timeout'));
    fbMock.library.getRecentlyAdded.mockRejectedValueOnce(new Error('Recent query unavailable'));

    const { result } = renderHook(() => useLibrary());
    await flushAct();
    expect(result.current.tracks.map((t) => t.handle)).toEqual(['h-init-1']);

    // 1) Incremental sync throws -> falls back cleanly to full loadAllTracks(true)
    fbMock.library.getChanges
      .mockRejectedValueOnce(new Error('Diff cursor corrupted'))
      .mockResolvedValue({
        success: true,
        epoch: 'ep-2',
        revision: 1,
        resync: false,
        changed: [],
        removed: [],
      });
    fbMock.library.getAll.mockResolvedValueOnce({ success: true, tracks: [t1, t2] });
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 2 });

    act(() => {
      fbMock.emit('library:itemsModified');
    });
    await act(async () => {
      await advanceTimersAndFlush(500);
    });
    expect(result.current.tracks.map((t) => t.handle)).toEqual(['h-init-1', 'h-init-2']);

    // 2) library:initialized invalidates epoch/cursor and triggers fresh full load
    fbMock.library.getStatus.mockResolvedValueOnce({ success: true, enabled: true, count: 0 });
    act(() => {
      fbMock.emit('library:initialized');
    });
    await flushAct();
    expect(result.current.tracks).toHaveLength(0);
    expect(getDiagEntries().some((e) => e.scope === 'library')).toBe(true);
  });

  it('falls back to full reload when incremental getTracks returns { success: false } instead of silently skipping tracks', async () => {
    vi.useFakeTimers();
    const t1 = makeTrack({ handle: 'h-1', title: 'Track 1' });
    const t2 = makeTrack({ handle: 'h-2', title: 'Track 2 Added' });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValueOnce({ success: true, tracks: [t1] });
    fbMock.library.getChanges
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 5,
        resync: false,
        changed: [],
        removed: [],
      })
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 6,
        resync: false,
        changed: ['h-2'],
        removed: [],
      })
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-1',
        revision: 6,
        resync: false,
        changed: [],
        removed: [],
      });

    const { result } = renderHook(() => useLibrary());
    await flushAct();
    expect(result.current.tracks.map((t) => t.handle)).toEqual(['h-1']);

    // getTracks returns { success: false } -> MUST log error and recover via full loadAllTracks(true)
    fbMock.library.getTracks.mockResolvedValueOnce({
      success: false,
      error: 'Handle batch failed',
    });
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 2 });
    fbMock.library.getAll.mockResolvedValueOnce({ success: true, tracks: [t1, t2] });

    act(() => {
      fbMock.emit('library:itemsAdded');
    });
    await act(async () => {
      await advanceTimersAndFlush(500);
    });

    expect(result.current.tracks.map((t) => t.handle)).toEqual(['h-1', 'h-2']);
    expect(fbMock.library.getAll).toHaveBeenCalledTimes(2);
    expect(
      getDiagEntries().some(
        (e) =>
          e.scope === 'library' &&
          e.level === 'error' &&
          e.message.includes('getTracks chunk returned unsuccessful'),
      ),
    ).toBe(true);
  });

  it('ignores library:initialized while reloadLibrary() is active and keeps reloadLibrary reference stable across onToast changes', async () => {
    vi.useFakeTimers();
    const t1 = makeTrack({ handle: 'h-1' });
    const toast1 = vi.fn();
    const toast2 = vi.fn();

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValue({ success: true, tracks: [t1] });
    fbMock.library.getChanges.mockResolvedValue({
      success: true,
      epoch: 'ep-1',
      revision: 1,
      resync: false,
      changed: [],
      removed: [],
    });

    const { result, rerender } = renderHook(({ cb }) => useLibrary(cb), {
      initialProps: { cb: toast1 },
    });
    await flushAct();

    const initialReloadRef = result.current.reloadLibrary;
    rerender({ cb: toast2 });
    expect(result.current.reloadLibrary).toBe(initialReloadRef);

    fbMock.library.getAll.mockClear();

    await act(async () => {
      const p = result.current.reloadLibrary();
      await advanceTimersAndFlush(0);
      // Host emits library:initialized mid-rescan -> must be ignored while reloadingRef is true
      fbMock.emit('library:initialized');
      await advanceTimersAndFlush(400);
      await p;
    });

    // Exactly ONE full reload (from reloadLibrary itself), never a duplicate from library:initialized
    expect(fbMock.library.getAll).toHaveBeenCalledTimes(1);
    expect(toast2).toHaveBeenCalledWith('Library rescanned & cache refreshed');
    expect(toast1).not.toHaveBeenCalled();
  });

  it('commits probed bit depths per 250-album chunk so cancelling between chunk 1 and 2 preserves chunk 1 and finishes chunk 2', async () => {
    const tracks520 = Array.from({ length: 520 }, (_, i) =>
      makeTrack({
        handle: `h-alb-${i}`,
        path: `C:\\Music\\Alb${i}\\01.flac`,
        absolutePath: `C:\\Music\\Alb${i}\\01.flac`,
        album: `Album ${String(i).padStart(3, '0')}`,
        artist: `Artist ${i}`,
        albumArtist: `Artist ${i}`,
      }),
    );

    const chunk2Deferred = createDeferred<{
      success: true;
      results: Array<{ path: string; success: boolean; bps: string }>;
    }>();

    let batchCall = 0;
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 520 });
    fbMock.library.getAll.mockResolvedValue({ success: true, tracks: tracks520 });
    fbMock.titleformat.evalFieldsBatch.mockImplementation((paths: string[]) => {
      batchCall++;
      if (batchCall === 2) {
        return chunk2Deferred.promise;
      }
      return Promise.resolve({
        success: true,
        results: paths.map((p) => ({ path: p, success: true, bps: '24' })),
      });
    });

    const { result } = renderHook(() => useLibrary());

    // Chunk 1 (250 albums) commits immediately even while chunk 2 is still pending
    await waitFor(() => {
      expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);
      const probedCount = result.current.albums.filter((a) => a.bitDepth === 24).length;
      expect(probedCount).toBe(250);
    });

    // Trigger effect cleanup (cancelling chunk 2 mid-flight) via clearCaches() -> bumps cacheVersion
    act(() => {
      void result.current.clearCaches();
    });

    // Resolve stale chunk 2 after cancellation
    chunk2Deferred.resolve({
      success: true,
      results: tracks520.slice(250, 500).map((t) => ({ path: t.path, success: true, bps: '16' })),
    });

    // Next effect run skips the 250 already-committed chunk 1 albums and probes remaining 270 (250 + 20)
    await waitFor(() => {
      const probedCount = result.current.albums.filter((a) => a.bitDepth === 24).length;
      expect(probedCount).toBe(520);
    });

    // Call 1 (250) + cancelled Call 2 (250) + resumed Call 3 (250) + Call 4 (20) = 4 batch calls total
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(4);
    expect(fbMock.titleformat.evalFieldsBatch.mock.calls[2][0]).toHaveLength(250);
    expect(fbMock.titleformat.evalFieldsBatch.mock.calls[3][0]).toHaveLength(20);
  });

  it('captures initial sync cursor before downloading pages and drains library:items* events arriving during reloadLibrary', async () => {
    vi.useFakeTimers();
    const callOrder: string[] = [];
    const t1 = makeTrack({ handle: 'h-1', title: 'Initial' });
    const t2 = makeTrack({ handle: 'h-2', title: 'Added During Reload' });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getChanges.mockImplementation(
      async (params?: { epoch?: string; since?: number }) => {
        callOrder.push(params ? `getChanges:since:${params.since}` : 'getChanges:init');
        if (!params) {
          return {
            success: true,
            epoch: 'ep-1',
            revision: 10,
            resync: false,
            changed: [],
            removed: [],
          };
        }
        return {
          success: true,
          epoch: 'ep-1',
          revision: 11,
          resync: false,
          changed: ['h-2'],
          removed: [],
        };
      },
    );
    fbMock.library.getAll.mockImplementation(async () => {
      callOrder.push('getAll');
      return { success: true, tracks: [t1] };
    });
    fbMock.library.getTracks.mockResolvedValue({ success: true, tracks: [t2] });

    const { result } = renderHook(() => useLibrary());
    await flushAct();

    // Cursor MUST be captured BEFORE getAll downloads tracks
    expect(callOrder.slice(0, 2)).toEqual(['getChanges:init', 'getAll']);

    // Emit library:itemsAdded WHILE reloadLibrary() is active -> must drain automatically in finally
    await act(async () => {
      const p = result.current.reloadLibrary();
      await advanceTimersAndFlush(0);
      fbMock.emit('library:itemsAdded');
      await advanceTimersAndFlush(400);
      await p;
    });
    await flushAct();

    expect(fbMock.library.getTracks).toHaveBeenCalledTimes(1);
    expect(result.current.tracks.map((t) => t.handle)).toEqual(['h-1', 'h-2']);
  });

  it('keeps isLoading true on cold start when initialized === false and itemCount === 0 until library:initialized arrives', async () => {
    vi.useFakeTimers();
    const t1 = makeTrack({ handle: 'h-cold-1', title: 'Cold Track 1' });
    const t2 = makeTrack({ handle: 'h-cold-2', title: 'Cold Track 2' });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus
      .mockResolvedValueOnce({
        success: true,
        enabled: true,
        initialized: false,
        itemCount: 0,
      })
      .mockResolvedValueOnce({
        success: true,
        enabled: true,
        initialized: true,
        itemCount: 2,
      });
    fbMock.library.getAll.mockResolvedValueOnce({ success: true, tracks: [t1, t2] });

    const { result } = renderHook(() => useLibrary());
    await flushAct();

    expect(result.current.isLoading).toBe(true);
    expect(result.current.tracks).toHaveLength(0);
    expect(fbMock.library.getAll).not.toHaveBeenCalled();

    await act(async () => {
      await advanceTimersAndFlush(2000);
    });
    expect(result.current.isLoading).toBe(true);
    expect(fbMock.library.getStatus).toHaveBeenCalledTimes(1);

    act(() => {
      fbMock.emit('library:initialized');
    });
    await flushAct();

    expect(result.current.isLoading).toBe(false);
    expect(result.current.tracks.map((t) => t.handle)).toEqual(['h-cold-1', 'h-cold-2']);
    expect(fbMock.library.getStatus).toHaveBeenCalledTimes(2);

    // Safety timer was cleared when library:initialized arrived
    await act(async () => {
      await advanceTimersAndFlush(5500);
    });
    expect(fbMock.library.getStatus).toHaveBeenCalledTimes(2);
  });

  it('releases isLoading via the 5s safety timer when library:initialized never fires', async () => {
    vi.useFakeTimers();
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({
      success: true,
      enabled: true,
      initialized: false,
      itemCount: 0,
    });

    const { result, unmount } = renderHook(() => useLibrary());
    await flushAct();

    expect(result.current.isLoading).toBe(true);
    expect(fbMock.library.getStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      await advanceTimersAndFlush(4999);
    });
    expect(result.current.isLoading).toBe(true);
    expect(fbMock.library.getStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      await advanceTimersAndFlush(1);
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.tracks).toHaveLength(0);
    expect(fbMock.library.getStatus).toHaveBeenCalledTimes(2);
    unmount();

    // If tracks became available before the 5s fallback fired, the re-query loads them
    const recoveredTrack = makeTrack({ handle: 'h-fallback-1', title: 'Recovered Track' });
    fbMock.library.getStatus
      .mockResolvedValueOnce({
        success: true,
        enabled: true,
        initialized: false,
        itemCount: 0,
      })
      .mockResolvedValue({
        success: true,
        enabled: true,
        initialized: true,
        itemCount: 1,
      });
    fbMock.library.getAll.mockResolvedValueOnce({ success: true, tracks: [recoveredTrack] });

    const second = renderHook(() => useLibrary());
    await flushAct();
    expect(second.result.current.isLoading).toBe(true);

    await act(async () => {
      await advanceTimersAndFlush(5000);
    });
    expect(second.result.current.isLoading).toBe(false);
    expect(second.result.current.tracks.map((t) => t.handle)).toEqual(['h-fallback-1']);
  });

  it('finishes with isLoading false when library is initialized and genuinely empty', async () => {
    vi.useFakeTimers();
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({
      success: true,
      enabled: true,
      initialized: true,
      itemCount: 0,
    });

    const { result } = renderHook(() => useLibrary());
    await flushAct();

    expect(result.current.isLoading).toBe(false);
    expect(result.current.tracks).toHaveLength(0);
    expect(fbMock.library.getAll).not.toHaveBeenCalled();

    // No safety timer scheduled when initialized === true
    await act(async () => {
      await advanceTimersAndFlush(5500);
    });
    expect(fbMock.library.getStatus).toHaveBeenCalledTimes(1);
  });

  it('[EM-080/TM-054] does not mark evalFieldsBatch rows with infoAvailable: false as permanently probed and retries them', async () => {
    const t1 = makeTrack({
      handle: 'C:\\Music\\Retry\\01.flac',
      path: 'file://C:\\Music\\Retry\\01.flac',
      absolutePath: 'C:\\Music\\Retry\\01.flac',
      album: 'Retry Album',
    });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValue({ success: true, tracks: [t1] });
    fbMock.titleformat.evalFieldsBatch
      .mockResolvedValueOnce({
        success: true,
        results: [{ path: t1.path, success: true, infoAvailable: false, bps: '' }],
      })
      .mockResolvedValueOnce({
        success: true,
        results: [
          { path: t1.path, success: true, infoAvailable: true, bps: '24', encoding: 'lossless' },
        ],
      });

    const { result } = renderHook(() => useLibrary());
    await waitFor(() => {
      expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);
    });
    expect(result.current.albums[0]?.bitDepth).toBeNull();

    // Bump cacheVersion to re-run probe effect: track must be retried because infoAvailable was false
    act(() => {
      void result.current.clearCaches();
    });

    await waitFor(() => {
      expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);
      expect(result.current.albums[0]?.bitDepth).toBe(24);
    });
  });

  it('[EM-081/TM-054] falls back to absolutePath when handle is missing and matches Windows paths across file:// schemes, slashes, and casing', async () => {
    vi.useFakeTimers();
    const tKeep = makeTrack({
      handle: 'C:\\Music\\Keep.flac',
      path: 'file://C:\\Music\\Keep.flac',
      absolutePath: 'C:\\Music\\Keep.flac',
      title: 'Keep',
    });
    const tUpdate = makeTrack({
      handle: 'C:\\Music\\A.flac',
      path: 'file://C:\\Music\\A.flac',
      absolutePath: 'C:\\Music\\A.flac',
      title: 'Old A',
    });
    const tRemove = makeTrack({
      handle: 'C:\\Music\\B.flac',
      path: 'file:///C:/Music/B.flac',
      absolutePath: 'C:\\Music\\B.flac',
      title: 'Remove B',
    });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 3 });
    fbMock.library.getAll.mockResolvedValue({ success: true, tracks: [tKeep, tUpdate, tRemove] });
    fbMock.library.getChanges
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-win',
        revision: 1,
        resync: false,
        changed: [],
        removed: [],
      })
      .mockResolvedValueOnce({
        success: true,
        epoch: 'ep-win',
        revision: 2,
        resync: false,
        changed: ['c:\\music\\a.flac'],
        removed: ['c:/music/b.flac'],
      });

    // Incremental track omits `handle`, has `absolutePath` differing from `file://` path
    fbMock.library.getTracks.mockResolvedValueOnce({
      success: true,
      tracks: [
        {
          path: 'file:///C:/Music/A.flac',
          absolutePath: 'C:\\Music\\A.flac',
          subsong: 0,
          title: 'Updated A',
          artist: 'Artist A',
          album: 'Album A',
          duration: 210,
        },
      ],
    });

    const { result } = renderHook(() => useLibrary());
    await flushAct();
    expect(result.current.tracks).toHaveLength(3);

    act(() => {
      fbMock.emit('library:itemsModified');
    });
    await act(async () => {
      await advanceTimersAndFlush(500);
    });

    expect(result.current.tracks).toHaveLength(2);
    const updated = result.current.tracks.find((t) => t.title === 'Updated A');
    expect(updated).toBeDefined();
    expect(updated?.handle).toBe('C:\\Music\\A.flac');
    expect(result.current.tracks.some((t) => t.title === 'Old A')).toBe(false);
    expect(result.current.tracks.some((t) => t.title === 'Remove B')).toBe(false);
  });
});
