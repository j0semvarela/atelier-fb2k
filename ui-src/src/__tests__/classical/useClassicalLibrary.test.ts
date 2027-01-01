// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import type { AlbumGroup, Track } from '@/types/models';
import { buildAlbumGroups } from '@/utils/format';
import {
  DEFAULT_CLASSICAL_PARTITION_CONFIG,
  type ClassicalPartitionConfig,
  type ClassicalRawTags,
} from '@/classical/types';

const bridgeMocks = vi.hoisted(() => ({
  queryExplicitModePaths: vi.fn<() => Promise<string[]>>(async () => []),
  hydrateClassicalTags: vi.fn<
    (
      tracks: readonly Pick<Track, 'path' | 'subsong'>[],
      opts?: { signal?: AbortSignal },
    ) => Promise<Map<string, ClassicalRawTags>>
  >(async () => new Map()),
  clearClassicalTagCache: vi.fn(),
  invalidateClassicalTagCache: vi.fn(),
}));

vi.mock('@/classical/bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/classical/bridge')>();
  return {
    ...actual,
    queryExplicitModePaths: bridgeMocks.queryExplicitModePaths,
    hydrateClassicalTags: bridgeMocks.hydrateClassicalTags,
    clearClassicalTagCache: bridgeMocks.clearClassicalTagCache,
    invalidateClassicalTagCache: bridgeMocks.invalidateClassicalTagCache,
  };
});

import { useClassicalLibrary } from '@/classical/useClassicalLibrary';

describe('useClassicalLibrary — in-memory partition, non-blocking hydration & standard fast path', () => {
  beforeEach(() => {
    bridgeMocks.queryExplicitModePaths.mockReset().mockResolvedValue([]);
    bridgeMocks.hydrateClassicalTags.mockReset().mockResolvedValue(new Map());
    bridgeMocks.clearClassicalTagCache.mockReset();
    bridgeMocks.invalidateClassicalTagCache.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the exact same standardAlbums array reference with zero hydration IPC when no classical tracks exist', async () => {
    const rockTracks = [
      makeTrack({
        path: 'C:\\Music\\Rock\\01.flac',
        absolutePath: 'C:\\Music\\Rock\\01.flac',
        title: 'Airbag',
        artist: 'Radiohead',
        album: 'OK Computer',
        albumArtist: 'Radiohead',
        genre: 'Alternative Rock',
      }),
    ];
    const albums: AlbumGroup[] = buildAlbumGroups(rockTracks);

    const { result } = renderHook(() =>
      useClassicalLibrary({
        tracks: rockTracks,
        albums,
        recentTrackKeys: [],
        cacheVersion: 0,
        partitionConfig: DEFAULT_CLASSICAL_PARTITION_CONFIG,
      }),
    );

    await waitFor(() => {
      expect(bridgeMocks.queryExplicitModePaths).toHaveBeenCalledTimes(1);
    });

    expect(result.current.classicalTrackCount).toBe(0);
    expect(result.current.standardTrackCount).toBe(1);
    expect(result.current.standardAlbums).toBe(albums);
    expect(result.current.isHydrating).toBe(false);
    expect(bridgeMocks.hydrateClassicalTags).not.toHaveBeenCalled();
  });

  it('partitions classical tracks, hydrates tags asynchronously without blocking, and builds ClassicalLibraryIndex', async () => {
    const rockTrack = makeTrack({
      path: 'C:\\Music\\Rock\\01.flac',
      absolutePath: 'C:\\Music\\Rock\\01.flac',
      title: 'So What',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      albumArtist: 'Miles Davis',
      genre: 'Jazz',
    });
    const beethovenTrack = makeTrack({
      path: 'D:\\Classical\\Beethoven\\01.flac',
      absolutePath: 'D:\\Classical\\Beethoven\\01.flac',
      title: 'I. Allegro ma non troppo',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9',
      albumArtist: 'Herbert von Karajan',
      genre: 'Classical',
      trackNumber: 1,
      discNumber: 1,
      duration: 940,
      sampleRate: 96000,
    });
    const allTracks = [rockTrack, beethovenTrack];
    const allAlbums = buildAlbumGroups(allTracks);

    const hydrateDeferred = createDeferred<Map<string, ClassicalRawTags>>();
    bridgeMocks.hydrateClassicalTags.mockImplementationOnce(() => hydrateDeferred.promise);

    const config: ClassicalPartitionConfig = {
      ...DEFAULT_CLASSICAL_PARTITION_CONFIG,
      folderRoots: ['D:\\Classical'],
    };

    const { result } = renderHook(() =>
      useClassicalLibrary({
        tracks: allTracks,
        albums: allAlbums,
        recentTrackKeys: [beethovenTrack.path],
        cacheVersion: 0,
        partitionConfig: config,
      }),
    );

    // Immediate in-memory partition before hydration resolves
    expect(result.current.classicalTrackCount).toBe(1);
    expect(result.current.standardTrackCount).toBe(1);
    expect(result.current.standardAlbums.map((a) => a.title)).toEqual(['Kind of Blue']);
    expect(result.current.isHydrating).toBe(true);
    expect(bridgeMocks.hydrateClassicalTags).toHaveBeenCalledTimes(1);

    // Complete background hydration with rich classical tags
    await act(async () => {
      hydrateDeferred.resolve(
        new Map<string, ClassicalRawTags>([
          [
            beethovenTrack.path,
            {
              composer: 'Ludwig van Beethoven',
              work: 'Symphony No. 9 in D minor, Op. 125',
              movementName: 'I. Allegro ma non troppo',
              conductor: 'Herbert von Karajan',
              orchestra: 'Berliner Philharmoniker',
              bitDepth: 24,
              encoding: 'lossless',
            },
          ],
        ]),
      );
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.isHydrating).toBe(false);
    });

    expect(result.current.classicalIndex.composerCount).toBe(1);
    expect(result.current.classicalIndex.workCount).toBe(1);
    expect(result.current.classicalIndex.recordingCount).toBe(1);
    const recording = Array.from(result.current.classicalIndex.recordingsById.values())[0];
    expect(recording.composerName).toBe('Ludwig van Beethoven');
    expect(recording.workTitle).toBe('Symphony No. 9 in D minor, Op. 125');
    expect(recording.conductors).toEqual(['Herbert von Karajan']);
    expect(recording.bitDepth).toBe(24);
  });

  it('aborts in-flight hydration cleanly on unmount and re-partitions tracks with %ATELIER_MODE%', async () => {
    const taggedTrack = makeTrack({
      path: 'C:\\Music\\Misc\\01.flac',
      absolutePath: 'C:\\Music\\Misc\\01.flac',
      title: 'Cello Suite No. 1: Prelude',
      artist: 'Pablo Casals',
      album: 'Bach Cello Suites',
      albumArtist: 'Pablo Casals',
      genre: 'Instrumental',
    });
    const allTracks = [taggedTrack];
    const allAlbums = buildAlbumGroups(allTracks);

    let capturedSignal: AbortSignal | undefined;
    const pendingHydrate = createDeferred<Map<string, ClassicalRawTags>>();
    bridgeMocks.queryExplicitModePaths.mockResolvedValueOnce([taggedTrack.path]);
    bridgeMocks.hydrateClassicalTags.mockImplementationOnce((_tracks, opts) => {
      capturedSignal = opts?.signal;
      return pendingHydrate.promise;
    });

    const first = renderHook(() =>
      useClassicalLibrary({
        tracks: allTracks,
        albums: allAlbums,
        recentTrackKeys: [],
        cacheVersion: 0,
        partitionConfig: DEFAULT_CLASSICAL_PARTITION_CONFIG,
      }),
    );

    await waitFor(() => {
      expect(bridgeMocks.hydrateClassicalTags).toHaveBeenCalledTimes(1);
    });
    expect(capturedSignal?.aborted).toBe(false);

    first.unmount();
    expect(capturedSignal?.aborted).toBe(true);

    // Resolve after unmount — must not throw
    pendingHydrate.resolve(new Map());
    await Promise.resolve();

    // Now test explicit %ATELIER_MODE% = classical promotion on a fresh mount
    bridgeMocks.queryExplicitModePaths.mockResolvedValueOnce([taggedTrack.path]);
    bridgeMocks.hydrateClassicalTags.mockResolvedValueOnce(
      new Map<string, ClassicalRawTags>([
        [
          taggedTrack.path,
          {
            atelierMode: 'classical',
            composer: 'Johann Sebastian Bach',
            work: 'Cello Suite No. 1 in G major, BWV 1007',
          },
        ],
      ]),
    );

    const second = renderHook(() =>
      useClassicalLibrary({
        tracks: allTracks,
        albums: allAlbums,
        recentTrackKeys: [],
        cacheVersion: 1,
        partitionConfig: DEFAULT_CLASSICAL_PARTITION_CONFIG,
      }),
    );

    await waitFor(() => {
      expect(second.result.current.classicalTrackCount).toBe(1);
      expect(second.result.current.standardTrackCount).toBe(0);
    });
    expect(second.result.current.standardAlbums).toEqual([]);
    expect(second.result.current.classicalIndex.composerCount).toBe(1);
  });

  it('re-hydrates only targeted tracks via refreshClassicalTags without full cache wipe', async () => {
    const t1 = makeTrack({
      path: 'D:\\Classical\\Eclipse\\03.flac',
      absolutePath: 'D:\\Classical\\Eclipse\\03.flac',
      title: 'Introduction. Allegro moderato',
      artist: 'Hilary Hahn',
      album: 'Eclipse',
      albumArtist: 'Hilary Hahn',
      genre: 'Classical',
      trackNumber: 3,
    });
    const t2 = makeTrack({
      path: 'D:\\Classical\\Other\\01.flac',
      absolutePath: 'D:\\Classical\\Other\\01.flac',
      title: 'Nocturne',
      artist: 'Arthur Rubinstein',
      album: 'Chopin Nocturnes',
      albumArtist: 'Arthur Rubinstein',
      genre: 'Classical',
      trackNumber: 1,
    });
    const allTracks = [t1, t2];
    const allAlbums = buildAlbumGroups(allTracks);

    bridgeMocks.hydrateClassicalTags
      .mockResolvedValueOnce(
        new Map<string, ClassicalRawTags>([
          [t1.path, { composer: 'Pablo de Sarasate', work: 'Old Work' }],
          [t2.path, { composer: 'Frédéric Chopin', work: 'Nocturne in E-flat' }],
        ]),
      )
      .mockResolvedValueOnce(
        new Map<string, ClassicalRawTags>([
          [t1.path, { composer: 'Pablo de Sarasate', work: 'Carmen Fantasy, Op. 25' }],
        ]),
      );

    const { result } = renderHook(() =>
      useClassicalLibrary({
        tracks: allTracks,
        albums: allAlbums,
        recentTrackKeys: [],
        cacheVersion: 0,
        partitionConfig: DEFAULT_CLASSICAL_PARTITION_CONFIG,
      }),
    );

    await waitFor(() => {
      expect(result.current.isHydrating).toBe(false);
      const titles = Array.from(result.current.classicalIndex.byWork.values()).map((w) => w.title);
      expect(titles).toContain('Old Work');
    });
    expect(bridgeMocks.hydrateClassicalTags).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.refreshClassicalTags([t1.path]);
    });

    await waitFor(() => {
      expect(bridgeMocks.hydrateClassicalTags).toHaveBeenCalledTimes(2);
    });

    expect(bridgeMocks.invalidateClassicalTagCache).toHaveBeenCalledWith([t1.path]);
    expect(bridgeMocks.clearClassicalTagCache).not.toHaveBeenCalled();
    expect(bridgeMocks.hydrateClassicalTags.mock.calls[1][0]).toEqual([t1]);

    await waitFor(() => {
      const workTitles = Array.from(result.current.classicalIndex.byWork.values()).map(
        (w) => w.title,
      );
      expect(workTitles).toContain('Carmen Fantasy, Op. 25');
      expect(workTitles).toContain('Nocturne in E-flat');
    });
  });
});
