import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import type { LibraryTrackPartial, Track } from 'foo-webview-sdk';
import type { AlbumGroup } from '@/types/models';
import { applyBitDepthsToAlbums, buildAlbumGroups, trackKey } from '@/utils/format';
import { artworkCache } from '@/services/artworkCache';
import { clearPaletteCache, invalidatePalettePaths } from '@/utils/colorExtract';
import {
  clearAlbumExtraMetaCache,
  invalidateAlbumExtraMetaPaths,
} from '@/services/fbActions';
import { clearWaveformCache, invalidateWaveformPaths } from '@/services/waveformCache';

export interface LibraryHookResult {
  tracks: Track[];
  albums: AlbumGroup[];
  recentTrackKeys: string[];
  isLoading: boolean;
  isReloading: boolean;
  libraryEnabled: boolean;
  cacheVersion: number;
  hostAvailable: boolean;
  error: string | null;
  reloadLibrary: () => Promise<void>;
}

const FAST_SINGLE_FETCH_LIMIT = 4000;
const LIBRARY_PAGE_SIZE = 2500;
const GET_TRACKS_CHUNK_SIZE = 2500;

interface SyncCursor {
  epoch: string;
  revision: number;
}

function normalizePartialTrack(raw: LibraryTrackPartial): Track | null {
  const path = raw.path || raw.absolutePath || '';
  if (!path) return null;
  const subsong = typeof raw.subsong === 'number' ? raw.subsong : 0;
  const handle = raw.handle || (subsong > 0 ? `${path}|subsong:${subsong}` : path);
  return {
    handle,
    path,
    absolutePath: raw.absolutePath || path,
    subsong,
    title: raw.title || '',
    artist: raw.artist || '',
    artists: Array.isArray(raw.artists) ? raw.artists : raw.artist ? [raw.artist] : [],
    album: raw.album || '',
    albumId: raw.albumId,
    albumArtist: raw.albumArtist || '',
    albumArtists: Array.isArray(raw.albumArtists)
      ? raw.albumArtists
      : raw.albumArtist
        ? [raw.albumArtist]
        : [],
    genre: raw.genre || '',
    date: raw.date || '',
    trackNumber: typeof raw.trackNumber === 'number' ? raw.trackNumber : 0,
    discNumber: typeof raw.discNumber === 'number' ? raw.discNumber : 0,
    duration: typeof raw.duration === 'number' ? raw.duration : 0,
    fileSize: typeof raw.fileSize === 'number' ? raw.fileSize : -1,
    bitrate: typeof raw.bitrate === 'number' ? raw.bitrate : 0,
    sampleRate: typeof raw.sampleRate === 'number' ? raw.sampleRate : 0,
    channels: typeof raw.channels === 'number' ? raw.channels : 0,
    codec: raw.codec || '',
    rating: typeof raw.rating === 'number' ? raw.rating : 0,
  };
}

function handleId(t: Pick<Track, 'handle' | 'path' | 'subsong'>): string {
  return t.handle || trackKey(t);
}

const DEMO_TRACKS: Track[] = [
  {
    handle: 'demo-1',
    path: 'C:\\Music\\Demo\\Random Access Memories\\01 Give Life Back to Music.flac',
    absolutePath: 'C:\\Music\\Demo\\Random Access Memories\\01 Give Life Back to Music.flac',
    subsong: 0,
    title: 'Give Life Back to Music',
    artist: 'Daft Punk',
    artists: ['Daft Punk'],
    album: 'Random Access Memories',
    albumArtist: 'Daft Punk',
    albumArtists: ['Daft Punk'],
    genre: 'Electronic',
    date: '2013',
    trackNumber: 1,
    discNumber: 1,
    duration: 274,
    fileSize: 94210000,
    bitrate: 2742,
    sampleRate: 88200,
    channels: 2,
    codec: 'FLAC',
    rating: 5,
  },
  {
    handle: 'demo-2',
    path: 'C:\\Music\\Demo\\Random Access Memories\\08 Get Lucky.flac',
    absolutePath: 'C:\\Music\\Demo\\Random Access Memories\\08 Get Lucky.flac',
    subsong: 0,
    title: 'Get Lucky (feat. Pharrell Williams)',
    artist: 'Daft Punk',
    artists: ['Daft Punk'],
    album: 'Random Access Memories',
    albumArtist: 'Daft Punk',
    albumArtists: ['Daft Punk'],
    genre: 'Electronic',
    date: '2013',
    trackNumber: 8,
    discNumber: 1,
    duration: 369,
    fileSize: 121000000,
    bitrate: 2688,
    sampleRate: 88200,
    channels: 2,
    codec: 'FLAC',
    rating: 5,
  },
  {
    handle: 'demo-3',
    path: 'C:\\Music\\Demo\\In Rainbows\\01 15 Step.flac',
    absolutePath: 'C:\\Music\\Demo\\In Rainbows\\01 15 Step.flac',
    subsong: 0,
    title: '15 Step',
    artist: 'Radiohead',
    artists: ['Radiohead'],
    album: 'In Rainbows',
    albumArtist: 'Radiohead',
    albumArtists: ['Radiohead'],
    genre: 'Alternative Rock',
    date: '2007',
    trackNumber: 1,
    discNumber: 1,
    duration: 237,
    fileSize: 28100000,
    bitrate: 948,
    sampleRate: 44100,
    channels: 2,
    codec: 'FLAC',
    rating: 5,
  },
];

export function useLibrary(onToast?: (msg: string) => void): LibraryHookResult {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [recentTrackKeys, setRecentTrackKeys] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isReloading, setIsReloading] = useState(false);
  const [libraryEnabled, setLibraryEnabled] = useState(true);
  const [cacheVersion, setCacheVersion] = useState(0);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [bitDepthMap, setBitDepthMap] = useState<Map<string, number>>(() => new Map());
  const hostAvailable = fb.isAvailable();
  const tracksRef = useRef<Track[]>([]);
  const loadingRef = useRef(false);
  const reloadingRef = useRef(false);
  const refreshTimerRef = useRef<number | null>(null);
  const syncCursorRef = useRef<SyncCursor | null>(null);
  const pendingModifiedFlagRef = useRef(false);
  const probedBitDepthKeysRef = useRef<Set<string>>(new Set());

  tracksRef.current = tracks;

  const captureSyncCursor = useCallback(async () => {
    if (!fb.isAvailable()) return;
    try {
      const ch = await fb.library.getChanges();
      if (ch.success) {
        syncCursorRef.current = { epoch: ch.epoch, revision: ch.revision };
      }
    } catch {
      // Non-fatal
    }
  }, []);

  const loadAllTracks = useCallback(
    async (forceFresh: boolean) => {
      if (loadingRef.current) return;
      loadingRef.current = true;
      setError(null);

      if (!fb.isAvailable()) {
        setTracks(DEMO_TRACKS);
        setLibraryRevision((r) => r + 1);
        setLibraryEnabled(true);
        setIsLoading(false);
        loadingRef.current = false;
        return;
      }

      try {
        const status = await fb.library.getStatus();
        if (status.success) {
          setLibraryEnabled(status.enabled);
          const total = status.count ?? status.itemCount ?? 0;
          if (!status.enabled || total === 0) {
            setTracks([]);
            setLibraryRevision((r) => r + 1);
            setIsLoading(false);
            loadingRef.current = false;
            void captureSyncCursor();
            return;
          }

          if (total <= FAST_SINGLE_FETCH_LIMIT) {
            // Fast path for libraries up to 4,000 tracks: single cached/async IPC call
            const res = await fb.library.getAll(0, total, {
              useCache: !forceFresh,
              asyncResult: true,
              timeout: 30000,
            });

            if (res.success && Array.isArray(res.tracks)) {
              setTracks(res.tracks);
            } else {
              const collected: Track[] = [];
              for await (const page of fb.library.enumerateTracks({ pageSize: 1500 })) {
                collected.push(...page.tracks);
              }
              setTracks(collected);
            }
          } else {
            // Scalable paginated path for massive audiophile libraries (10k-100k+ tracks):
            // avoids giant single JSON IPC payloads and updates progressively
            const collected: Track[] = [];
            for (let start = 0; start < total; start += LIBRARY_PAGE_SIZE) {
              const pageRes = await fb.library.getAll(start, LIBRARY_PAGE_SIZE, {
                useCache: !forceFresh,
                asyncResult: true,
                timeout: 30000,
              });
              if (pageRes.success && Array.isArray(pageRes.tracks) && pageRes.tracks.length > 0) {
                collected.push(...pageRes.tracks);
                if (start === 0) {
                  // Show first batch quickly so large libraries feel responsive immediately
                  setTracks(collected.slice());
                  setIsLoading(false);
                }
              } else {
                break;
              }
            }
            setTracks(collected);
          }

          setLibraryRevision((r) => r + 1);
          void captureSyncCursor();
        } else {
          setError(status.error || 'Unable to query media library');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load library');
      } finally {
        setIsLoading(false);
        loadingRef.current = false;
      }
    },
    [captureSyncCursor],
  );

  /**
   * Incremental sync via `library.getChanges()` + `library.getTracks()` so editing tags
   * or adding one album never re-serializes 50,000 tracks or wipes the full artwork cache.
   */
  const syncIncrementalChanges = useCallback(
    async (hadModifiedEvent: boolean) => {
      if (!fb.isAvailable() || loadingRef.current) return;
      const cursor = syncCursorRef.current;
      if (!cursor) {
        await loadAllTracks(true);
        return;
      }

      try {
        const diff = await fb.library.getChanges({
          epoch: cursor.epoch,
          since: cursor.revision,
        });

        if (!diff.success || diff.resync) {
          if (hadModifiedEvent) {
            artworkCache.clear(true, false);
            clearPaletteCache();
            clearAlbumExtraMetaCache();
            probedBitDepthKeysRef.current.clear();
            setBitDepthMap(new Map());
            setCacheVersion((v) => v + 1);
          }
          await loadAllTracks(true);
          return;
        }

        syncCursorRef.current = { epoch: diff.epoch, revision: diff.revision };
        const changedHandles = diff.changed ?? [];
        const removedHandles = diff.removed ?? [];
        if (changedHandles.length === 0 && removedHandles.length === 0) return;

        // Fetch ONLY changed/added tracks in bounded chunks
        const updatedTracks: Track[] = [];
        for (let i = 0; i < changedHandles.length; i += GET_TRACKS_CHUNK_SIZE) {
          const slice = changedHandles.slice(i, i + GET_TRACKS_CHUNK_SIZE);
          const trRes = await fb.library.getTracks(slice);
          if (trRes.success && Array.isArray(trRes.tracks)) {
            for (let j = 0; j < trRes.tracks.length; j++) {
              const norm = normalizePartialTrack(trRes.tracks[j]);
              if (norm) updatedTracks.push(norm);
            }
          }
        }

        const removedSet = new Set(removedHandles);
        const removedTracks =
          removedSet.size > 0
            ? tracksRef.current.filter((tr) => removedSet.has(handleId(tr)))
            : [];
        const updatedByHandle = new Map<string, Track>();
        for (let i = 0; i < updatedTracks.length; i++) {
          updatedByHandle.set(handleId(updatedTracks[i]), updatedTracks[i]);
        }

        setTracks((prev) => {
          const next: Track[] = [];
          const seen = new Set<string>();
          for (let i = 0; i < prev.length; i++) {
            const tr = prev[i];
            const id = handleId(tr);
            if (removedSet.has(id)) continue;
            const replacement = updatedByHandle.get(id);
            if (replacement) {
              next.push(replacement);
              seen.add(id);
            } else {
              next.push(tr);
            }
          }
          for (const [id, tr] of updatedByHandle.entries()) {
            if (!seen.has(id)) next.push(tr);
          }
          return next;
        });
        setLibraryRevision((r) => r + 1);

        // Targeted invalidation ONLY for changed/removed paths (zero full-library flicker!)
        const invalidatedTracks: Track[] = [];
        if (hadModifiedEvent && updatedTracks.length > 0) {
          invalidatedTracks.push(...updatedTracks);
        }
        if (removedTracks.length > 0) {
          invalidatedTracks.push(...removedTracks);
        }

        if (invalidatedTracks.length > 0) {
          const affectedPaths = invalidatedTracks.map((t) => t.path);
          artworkCache.invalidatePaths(affectedPaths);
          invalidatePalettePaths(affectedPaths);
          invalidateWaveformPaths(affectedPaths);
          invalidateAlbumExtraMetaPaths(affectedPaths);
          setBitDepthMap((prev) => {
            if (prev.size === 0) return prev;
            const copy = new Map(prev);
            for (let i = 0; i < invalidatedTracks.length; i++) {
              const k = trackKey(invalidatedTracks[i]);
              probedBitDepthKeysRef.current.delete(k);
              copy.delete(k);
            }
            return copy;
          });
          if (hadModifiedEvent && updatedTracks.length > 0) {
            setCacheVersion((v) => v + 1);
          }
        }
      } catch {
        await loadAllTracks(true);
      }
    },
    [loadAllTracks],
  );

  const reloadLibrary = useCallback(async () => {
    if (reloadingRef.current) return;
    reloadingRef.current = true;
    setIsReloading(true);
    try {
      artworkCache.clear(true, true);
      clearPaletteCache();
      clearWaveformCache();
      clearAlbumExtraMetaCache();
      probedBitDepthKeysRef.current.clear();
      setBitDepthMap(new Map());
      syncCursorRef.current = null;

      if (fb.isAvailable()) {
        try {
          await fb.library.invalidateCache();
        } catch {
          // Non-fatal
        }
        try {
          await fb.library.rescan();
        } catch {
          // Fallback to refresh
        }
        try {
          await fb.library.refresh();
        } catch {
          // Non-fatal
        }
        // Give foobar2000 a brief moment to register newly discovered files
        await new Promise((r) => window.setTimeout(r, 350));
      }

      await loadAllTracks(true);
      setCacheVersion((v) => v + 1);
      onToast?.('Library rescanned & cache refreshed');
    } finally {
      reloadingRef.current = false;
      setIsReloading(false);
    }
  }, [loadAllTracks, onToast]);

  useEffect(() => {
    void loadAllTracks(false);
  }, [loadAllTracks]);

  // Auto-sync when foobar2000 detects added/removed/modified tracks
  useEffect(() => {
    if (!fb.isAvailable()) return;

    const scheduleIncrementalSync = (isModified: boolean) => {
      if (isModified) pendingModifiedFlagRef.current = true;
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        const hadMod = pendingModifiedFlagRef.current;
        pendingModifiedFlagRef.current = false;
        void syncIncrementalChanges(hadMod);
      }, 450);
    };

    const unsubs = [
      fb.on('library:initialized', () => {
        syncCursorRef.current = null;
        void loadAllTracks(true);
      }),
      fb.on('library:itemsAdded', () => scheduleIncrementalSync(false)),
      fb.on('library:itemsRemoved', () => scheduleIncrementalSync(false)),
      fb.on('library:itemsModified', () => scheduleIncrementalSync(true)),
    ];

    return () => {
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
      for (const u of unsubs) u();
    };
  }, [loadAllTracks, syncIncrementalChanges]);

  const baseAlbums = useMemo(() => buildAlbumGroups(tracks), [tracks]);

  // Fast background read of real $info(bitspersample) for any albums not yet probed
  useEffect(() => {
    if (isLoading || baseAlbums.length === 0 || !fb.isAvailable()) return;
    let active = true;
    const missingKeys: string[] = [];
    for (let i = 0; i < baseAlbums.length; i++) {
      const a = baseAlbums[i];
      const k = trackKey({ path: a.coverTrackPath, subsong: a.coverTrackSubsong });
      if (!probedBitDepthKeysRef.current.has(k)) {
        missingKeys.push(k);
      }
    }
    if (missingKeys.length === 0) return;

    void (async () => {
      const fetched = new Map<string, number>();
      const CHUNK = 250;
      for (let i = 0; i < missingKeys.length; i += CHUNK) {
        if (!active) return;
        const slice = missingKeys.slice(i, i + CHUNK);
        try {
          const res = await fb.titleformat.evalFieldsBatch(slice, { bps: '$info(bitspersample)' });
          if (!active) return;
          if (res.success && Array.isArray(res.results)) {
            for (let j = 0; j < res.results.length; j++) {
              const row = res.results[j];
              const key = slice[j] || row.path;
              probedBitDepthKeysRef.current.add(key);
              if (!row.success) continue;
              const bps = parseInt(row.bps || '', 10);
              if (Number.isFinite(bps) && bps > 0) {
                fetched.set(key, bps);
              }
            }
          }
        } catch {
          // Non-fatal
        }
      }
      if (active && fetched.size > 0) {
        setBitDepthMap((prev) => {
          const merged = new Map(prev);
          for (const [k, v] of fetched.entries()) {
            merged.set(k, v);
          }
          return merged;
        });
      }
    })();

    return () => {
      active = false;
    };
  }, [baseAlbums, isLoading, cacheVersion]);

  const albums = useMemo(
    () => applyBitDepthsToAlbums(baseAlbums, bitDepthMap),
    [baseAlbums, bitDepthMap],
  );

  // Map every album track to its canonical cover key and gently prewarm uncached covers in IDB
  useEffect(() => {
    if (isLoading || baseAlbums.length === 0) return;
    artworkCache.registerAlbumAliases(baseAlbums);
    artworkCache.scheduleBackgroundPrewarm(baseAlbums.map((a) => a.coverTrackPath));
  }, [baseAlbums, isLoading, cacheVersion]);

  // Fetch Recently Added track keys whenever library content changes (even if net track count is unchanged)
  const hasTracks = tracks.length > 0;
  useEffect(() => {
    if (isLoading || !hasTracks || !fb.isAvailable()) return;
    let active = true;
    void fb.library
      .getRecentlyAdded(240, 'added')
      .then((res) => {
        if (!active || !res.success || !Array.isArray(res.tracks)) return;
        const keys: string[] = [];
        for (let i = 0; i < res.tracks.length; i++) {
          const t = res.tracks[i];
          if (t?.path) {
            keys.push(trackKey({ path: t.path, subsong: t.subsong ?? 0 }));
          }
        }
        setRecentTrackKeys(keys);
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      active = false;
    };
  }, [isLoading, hasTracks, libraryRevision, cacheVersion]);

  return {
    tracks,
    albums,
    recentTrackKeys,
    isLoading,
    isReloading,
    libraryEnabled,
    cacheVersion,
    hostAvailable,
    error,
    reloadLibrary,
  };
}
