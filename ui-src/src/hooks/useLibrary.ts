import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import type { LibraryTrackPartial, Track } from 'foo-webview-sdk';
import type { AlbumGroup } from '@/types/models';
import { applyBitDepthsToAlbums, buildAlbumGroups, trackKey } from '@/utils/format';
import { DEMO_TRACKS } from '@/data/demoTracks';
import { artworkCache } from '@/services/artworkCache';
import { clearAmbientThumbCache } from '@/utils/ambientThumb';
import { logDiag } from '@/services/diagLog';
import { clearPaletteCache, invalidatePalettePaths } from '@/utils/colorExtract';
import { clearAlbumExtraMetaCache, invalidateAlbumExtraMetaPaths } from '@/services/fbActions';
import { clearWaveformCache, invalidateWaveformPaths } from '@/services/waveformCache';

export interface LibraryHookResult {
  tracks: Track[];
  albums: AlbumGroup[];
  encodingByPath: ReadonlyMap<string, string>;
  recentTrackKeys: string[];
  isLoading: boolean;
  isReloading: boolean;
  libraryEnabled: boolean;
  cacheVersion: number;
  hostAvailable: boolean;
  error: string | null;
  reloadLibrary: () => Promise<void>;
  clearCaches: () => Promise<void>;
}

const FAST_SINGLE_FETCH_LIMIT = 4000;
const LIBRARY_PAGE_SIZE = 2500;
const GET_TRACKS_CHUNK_SIZE = 2500;
const INIT_WAIT_TIMEOUT_MS = 5000;

interface SyncCursor {
  epoch: string;
  revision: number;
}

const FILE_SCHEME_WIN_RE = /^file:\/\/\/?(?=[a-zA-Z]:)/i;
const SUBSONG_SUFFIX_RE = /(\|subsong:\d+)$/i;

function normalizeHandleKey(raw: string): string {
  if (!raw) return '';
  let suffix = '';
  let base = raw;
  const subMatch = raw.match(SUBSONG_SUFFIX_RE);
  if (subMatch) {
    suffix = subMatch[1].toLowerCase();
    base = raw.slice(0, -subMatch[1].length);
  }
  const stripped = base.replace(FILE_SCHEME_WIN_RE, '');
  if (/^[a-zA-Z]:[\\/]/.test(stripped)) {
    return `${stripped.replace(/\//g, '\\').toLowerCase()}${suffix}`;
  }
  return `${base}${suffix}`;
}

function normalizePartialTrack(raw: LibraryTrackPartial): Track | null {
  const path = raw.path || raw.absolutePath || '';
  if (!path) return null;
  const subsong = typeof raw.subsong === 'number' ? raw.subsong : 0;
  const baseHandle = raw.handle || raw.absolutePath || path;
  const handle =
    raw.handle || subsong <= 0 || SUBSONG_SUFFIX_RE.test(baseHandle)
      ? baseHandle
      : `${baseHandle}|subsong:${subsong}`;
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
  return normalizeHandleKey(t.handle || trackKey(t));
}

export function useLibrary(onToast?: (msg: string) => void): LibraryHookResult {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [recentTrackKeys, setRecentTrackKeys] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isHydratingPages, setIsHydratingPages] = useState(false);
  const [isReloading, setIsReloading] = useState(false);
  const [libraryEnabled, setLibraryEnabled] = useState(true);
  const [cacheVersion, setCacheVersion] = useState(0);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [bitDepthMap, setBitDepthMap] = useState<Map<string, number>>(() => new Map());
  const [encodingMap, setEncodingMap] = useState<Map<string, string>>(() => new Map());
  const hostAvailable = fb.isAvailable();
  const mountedRef = useRef(true);
  const tracksRef = useRef<Track[]>([]);
  const libraryEpochRef = useRef(0);
  const activeLoadEpochRef = useRef<number | null>(null);
  const syncSeqRef = useRef(0);
  const activeSyncIdRef = useRef<number | null>(null);
  const reloadingRef = useRef(false);
  const refreshTimerRef = useRef<number | null>(null);
  const reloadTimerRef = useRef<number | null>(null);
  const initWaitTimerRef = useRef<number | null>(null);
  const syncCursorRef = useRef<SyncCursor | null>(null);
  const pendingModifiedFlagRef = useRef(false);
  const pendingSyncRef = useRef(false);
  const loadAllTracksRef = useRef<((forceFresh: boolean) => Promise<void>) | null>(null);
  const syncIncrementalRef = useRef<((hadModified: boolean) => Promise<void>) | null>(null);
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const probedBitDepthKeysRef = useRef<Set<string>>(new Set());
  const bitDepthGenRef = useRef(0);

  tracksRef.current = tracks;

  const clearInitWaitTimer = useCallback(() => {
    if (initWaitTimerRef.current !== null) {
      window.clearTimeout(initWaitTimerRef.current);
      initWaitTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
      clearInitWaitTimer();
    };
  }, [clearInitWaitTimer]);

  const fetchSyncCursor = useCallback(async (expectedEpoch: number): Promise<SyncCursor | null> => {
    if (!fb.isAvailable()) return null;
    try {
      const ch = await fb.library.getChanges();
      if (mountedRef.current && expectedEpoch === libraryEpochRef.current && ch.success) {
        return { epoch: ch.epoch, revision: ch.revision };
      }
    } catch (err) {
      logDiag('library', 'Failed to capture library sync cursor', err);
    }
    return null;
  }, []);

  const captureSyncCursor = useCallback(
    async (expectedEpoch: number) => {
      const cursor = await fetchSyncCursor(expectedEpoch);
      if (cursor && mountedRef.current && expectedEpoch === libraryEpochRef.current) {
        syncCursorRef.current = cursor;
      }
    },
    [fetchSyncCursor],
  );

  const loadAllTracks = useCallback(
    async (forceFresh: boolean) => {
      if (activeLoadEpochRef.current !== null && !forceFresh) return;
      clearInitWaitTimer();
      const runEpoch = ++libraryEpochRef.current;
      activeLoadEpochRef.current = runEpoch;
      const isStale = () => !mountedRef.current || runEpoch !== libraryEpochRef.current;
      let waitingForInit = false;
      setError(null);

      try {
        if (!fb.isAvailable()) {
          if (import.meta.env.DEV) {
            if (!isStale()) {
              setTracks(DEMO_TRACKS);
              setLibraryRevision((r) => r + 1);
              setLibraryEnabled(true);
              setIsLoading(false);
            }
          } else if (!isStale()) {
            setTracks([]);
            setLibraryRevision((r) => r + 1);
            setLibraryEnabled(false);
            setIsLoading(false);
          }
          return;
        }

        const status = await fb.library.getStatus();
        if (isStale()) return;
        if (status.success) {
          setLibraryEnabled(status.enabled);
          const total = status.count ?? status.itemCount ?? 0;
          if (status.enabled && status.initialized === false && total === 0) {
            waitingForInit = true;
            initWaitTimerRef.current = window.setTimeout(() => {
              initWaitTimerRef.current = null;
              if (!mountedRef.current || runEpoch !== libraryEpochRef.current) return;
              void (async () => {
                try {
                  const retryStatus = await fb.library.getStatus();
                  if (!mountedRef.current || runEpoch !== libraryEpochRef.current) return;
                  if (retryStatus.success) {
                    setLibraryEnabled(retryStatus.enabled);
                    const retryTotal = retryStatus.count ?? retryStatus.itemCount ?? 0;
                    if (retryStatus.enabled && retryTotal > 0) {
                      await loadAllTracksRef.current?.(true);
                      return;
                    }
                    setTracks([]);
                    setLibraryRevision((r) => r + 1);
                    setIsLoading(false);
                    void captureSyncCursor(runEpoch);
                    return;
                  }
                  const msg = retryStatus.error || 'Unable to query media library';
                  logDiag(
                    'library',
                    'Library status re-query after init wait failed',
                    msg,
                    'error',
                  );
                  setError(msg);
                  setIsLoading(false);
                } catch (retryErr) {
                  if (!mountedRef.current || runEpoch !== libraryEpochRef.current) return;
                  logDiag(
                    'library',
                    'Library status re-query after init wait threw',
                    retryErr,
                    'error',
                  );
                  setError(retryErr instanceof Error ? retryErr.message : 'Failed to load library');
                  setIsLoading(false);
                }
              })();
            }, INIT_WAIT_TIMEOUT_MS);
            return;
          }
          if (!status.enabled || total === 0) {
            setTracks([]);
            setLibraryRevision((r) => r + 1);
            setIsLoading(false);
            void captureSyncCursor(runEpoch);
            return;
          }

          // Capture sync cursor BEFORE downloading pages so mutations occurring mid-fetch are never skipped
          const preFetchCursor = await fetchSyncCursor(runEpoch);
          if (isStale()) return;

          if (total <= FAST_SINGLE_FETCH_LIMIT) {
            // Fast path for libraries up to 4,000 tracks: single cached/async IPC call
            const res = await fb.library.getAll(0, total, {
              useCache: !forceFresh,
              asyncResult: true,
              timeout: 30000,
            });
            if (isStale()) return;

            if (res.success && Array.isArray(res.tracks)) {
              setTracks(res.tracks);
            } else {
              const collected: Track[] = [];
              for await (const page of fb.library.enumerateTracks({ pageSize: 1500 })) {
                if (isStale()) return;
                collected.push(...page.tracks);
              }
              if (isStale()) return;
              setTracks(collected);
            }
          } else {
            // Scalable paginated path for massive audiophile libraries (10k-100k+ tracks):
            // shows first batch immediately while deferring background probes until pagination finishes
            setIsHydratingPages(true);
            const collected: Track[] = [];
            let paginationError: string | null = null;

            for (let start = 0; start < total; start += LIBRARY_PAGE_SIZE) {
              let pageTracks: Track[] | null = null;
              for (let attempt = 0; attempt < 2; attempt++) {
                try {
                  const pageRes = await fb.library.getAll(start, LIBRARY_PAGE_SIZE, {
                    useCache: !forceFresh && attempt === 0,
                    asyncResult: true,
                    timeout: 30000,
                  });
                  if (isStale()) return;
                  if (pageRes.success && Array.isArray(pageRes.tracks)) {
                    pageTracks = pageRes.tracks;
                    break;
                  }
                  if (attempt === 1) {
                    paginationError =
                      (!pageRes.success && pageRes.error) ||
                      `Failed to load library page at offset ${start}`;
                    logDiag(
                      'library',
                      `Paginated library fetch failed at offset ${start}`,
                      paginationError,
                      'error',
                    );
                  }
                } catch (pageErr) {
                  if (isStale()) return;
                  if (attempt === 1) {
                    paginationError =
                      pageErr instanceof Error
                        ? pageErr.message
                        : `Failed to load library page at offset ${start}`;
                    logDiag(
                      'library',
                      `Paginated library fetch threw at offset ${start}`,
                      pageErr,
                      'error',
                    );
                  }
                }
              }

              if (!pageTracks) {
                break;
              }
              if (pageTracks.length === 0) {
                break;
              }

              collected.push(...pageTracks);
              if (start === 0) {
                setTracks(collected.slice());
                setIsLoading(false);
              }
            }
            if (isStale()) return;
            setTracks(collected);

            if (paginationError) {
              setError(paginationError);
              onToastRef.current?.('Library load incomplete — some tracks could not be fetched');
              return;
            }
          }

          if (isStale()) return;
          setLibraryRevision((r) => r + 1);
          if (preFetchCursor) {
            syncCursorRef.current = preFetchCursor;
          } else {
            await captureSyncCursor(runEpoch);
          }
        } else {
          const msg = status.error || 'Unable to query media library';
          logDiag('library', 'Library status query failed', msg, 'error');
          setError(msg);
        }
      } catch (err) {
        if (!isStale()) {
          logDiag('library', 'Failed to load media library', err, 'error');
          setError(err instanceof Error ? err.message : 'Failed to load library');
        }
      } finally {
        if (runEpoch === libraryEpochRef.current) {
          if (activeLoadEpochRef.current === runEpoch) {
            activeLoadEpochRef.current = null;
          }
          if (mountedRef.current) {
            setIsHydratingPages(false);
            if (!waitingForInit) {
              setIsLoading(false);
            }
          }
          if (
            !waitingForInit &&
            mountedRef.current &&
            pendingSyncRef.current &&
            activeSyncIdRef.current === null &&
            !reloadingRef.current
          ) {
            pendingSyncRef.current = false;
            const hadMod = pendingModifiedFlagRef.current;
            pendingModifiedFlagRef.current = false;
            void syncIncrementalRef.current?.(hadMod);
          }
        }
      }
    },
    [captureSyncCursor, clearInitWaitTimer, fetchSyncCursor],
  );
  loadAllTracksRef.current = loadAllTracks;

  /**
   * Incremental sync via `library.getChanges()` + `library.getTracks()` so editing tags
   * or adding one album never re-serializes 50,000 tracks or wipes the full artwork cache.
   */
  const syncIncrementalChanges = useCallback(
    async (hadModifiedEvent: boolean) => {
      if (
        !fb.isAvailable() ||
        activeLoadEpochRef.current !== null ||
        activeSyncIdRef.current !== null
      ) {
        return;
      }
      const cursor = syncCursorRef.current;
      if (!cursor) {
        await loadAllTracks(true);
        return;
      }

      const runEpoch = libraryEpochRef.current;
      const syncId = ++syncSeqRef.current;
      activeSyncIdRef.current = syncId;
      const isStale = () => !mountedRef.current || runEpoch !== libraryEpochRef.current;
      let delegatedToFullLoad = false;

      try {
        const diff = await fb.library.getChanges({
          epoch: cursor.epoch,
          since: cursor.revision,
        });
        if (isStale()) return;

        if (!diff.success || diff.resync) {
          bitDepthGenRef.current++;
          probedBitDepthKeysRef.current.clear();
          setBitDepthMap(new Map());
          setEncodingMap(new Map());
          if (hadModifiedEvent) {
            void artworkCache.clear(true, false);
            clearAmbientThumbCache();
            clearPaletteCache();
            clearAlbumExtraMetaCache();
            setCacheVersion((v) => v + 1);
          }
          delegatedToFullLoad = true;
          if (activeSyncIdRef.current === syncId) activeSyncIdRef.current = null;
          await loadAllTracks(true);
          return;
        }

        const changedHandles = diff.changed ?? [];
        const removedHandles = diff.removed ?? [];
        if (changedHandles.length === 0 && removedHandles.length === 0) {
          syncCursorRef.current = { epoch: diff.epoch, revision: diff.revision };
          return;
        }

        // Fetch ONLY changed/added tracks in bounded chunks
        const updatedTracks: Track[] = [];
        for (let i = 0; i < changedHandles.length; i += GET_TRACKS_CHUNK_SIZE) {
          const slice = changedHandles.slice(i, i + GET_TRACKS_CHUNK_SIZE);
          const trRes = await fb.library.getTracks(slice);
          if (isStale()) return;
          if (!trRes.success || !Array.isArray(trRes.tracks)) {
            logDiag(
              'library',
              'Incremental getTracks chunk returned unsuccessful response; falling back to full reload',
              !trRes.success && 'error' in trRes ? trRes.error : undefined,
              'error',
            );
            delegatedToFullLoad = true;
            if (activeSyncIdRef.current === syncId) activeSyncIdRef.current = null;
            await loadAllTracks(true);
            return;
          }
          for (let j = 0; j < trRes.tracks.length; j++) {
            const norm = normalizePartialTrack(trRes.tracks[j]);
            if (norm) updatedTracks.push(norm);
          }
        }
        if (isStale()) return;

        // Advance cursor only after all changed chunks succeeded so no tracks can be silently skipped
        syncCursorRef.current = { epoch: diff.epoch, revision: diff.revision };

        const removedSet = new Set(removedHandles.map(normalizeHandleKey));
        const removedTracks =
          removedSet.size > 0 ? tracksRef.current.filter((tr) => removedSet.has(handleId(tr))) : [];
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
          setEncodingMap((prev) => {
            if (prev.size === 0) return prev;
            const copy = new Map(prev);
            for (let i = 0; i < invalidatedTracks.length; i++) {
              copy.delete(trackKey(invalidatedTracks[i]));
            }
            return copy;
          });
          if (hadModifiedEvent && updatedTracks.length > 0) {
            setCacheVersion((v) => v + 1);
          }
        }
      } catch (err) {
        if (isStale()) return;
        logDiag('library', 'Incremental library sync failed; falling back to full reload', err);
        delegatedToFullLoad = true;
        if (activeSyncIdRef.current === syncId) activeSyncIdRef.current = null;
        await loadAllTracks(true);
      } finally {
        if (activeSyncIdRef.current === syncId) {
          activeSyncIdRef.current = null;
        }
        if (
          !delegatedToFullLoad &&
          mountedRef.current &&
          pendingSyncRef.current &&
          activeLoadEpochRef.current === null &&
          activeSyncIdRef.current === null &&
          !reloadingRef.current &&
          runEpoch === libraryEpochRef.current
        ) {
          pendingSyncRef.current = false;
          const hadMod = pendingModifiedFlagRef.current;
          pendingModifiedFlagRef.current = false;
          void syncIncrementalRef.current?.(hadMod);
        }
      }
    },
    [loadAllTracks],
  );
  syncIncrementalRef.current = syncIncrementalChanges;

  const clearCaches = useCallback(async (): Promise<void> => {
    const diskClearPromise = artworkCache.clear(true, true);
    clearAmbientThumbCache();
    clearPaletteCache();
    const waveClearPromise = clearWaveformCache(false);
    clearAlbumExtraMetaCache();
    setCacheVersion((v) => v + 1);
    await Promise.all([diskClearPromise, waveClearPromise]);
  }, []);

  const reloadLibrary = useCallback(async () => {
    if (reloadingRef.current) return;
    reloadingRef.current = true;
    setIsReloading(true);
    try {
      // Invalidate any in-flight initial load or incremental sync immediately
      clearInitWaitTimer();
      libraryEpochRef.current++;
      activeLoadEpochRef.current = null;
      activeSyncIdRef.current = null;
      pendingSyncRef.current = false;
      pendingModifiedFlagRef.current = false;

      const diskClearPromise = artworkCache.clear(true, true);
      clearAmbientThumbCache();
      clearPaletteCache();
      const waveClearPromise = clearWaveformCache(false);
      clearAlbumExtraMetaCache();
      await Promise.all([diskClearPromise, waveClearPromise]);
      bitDepthGenRef.current++;
      probedBitDepthKeysRef.current.clear();
      setBitDepthMap(new Map());
      setEncodingMap(new Map());
      syncCursorRef.current = null;

      if (fb.isAvailable()) {
        try {
          await fb.library.invalidateCache();
        } catch (err) {
          logDiag('library', 'Failed to invalidate host library cache', err);
        }
        try {
          await fb.library.rescan();
        } catch (err) {
          logDiag('library', 'Host library rescan failed; falling back to refresh', err);
        }
        try {
          await fb.library.refresh();
        } catch (err) {
          logDiag('library', 'Host library refresh failed', err);
        }
        // Give foobar2000 a brief moment to register newly discovered files
        await new Promise<void>((resolve) => {
          reloadTimerRef.current = window.setTimeout(() => {
            reloadTimerRef.current = null;
            resolve();
          }, 350);
        });
        if (!mountedRef.current) return;
      }

      await loadAllTracks(true);
      if (mountedRef.current) {
        setCacheVersion((v) => v + 1);
        onToastRef.current?.('Library rescanned & cache refreshed');
      }
    } finally {
      reloadingRef.current = false;
      if (mountedRef.current) {
        setIsReloading(false);
      }
      if (
        mountedRef.current &&
        pendingSyncRef.current &&
        activeLoadEpochRef.current === null &&
        activeSyncIdRef.current === null
      ) {
        pendingSyncRef.current = false;
        const hadMod = pendingModifiedFlagRef.current;
        pendingModifiedFlagRef.current = false;
        void syncIncrementalRef.current?.(hadMod);
      }
    }
  }, [clearInitWaitTimer, loadAllTracks]);

  useEffect(() => {
    void loadAllTracks(false);
  }, [loadAllTracks]);

  // Auto-sync when foobar2000 detects added/removed/modified tracks
  useEffect(() => {
    if (!fb.isAvailable()) return;

    const scheduleIncrementalSync = (isModified: boolean) => {
      if (isModified) pendingModifiedFlagRef.current = true;
      if (reloadingRef.current) {
        pendingSyncRef.current = true;
        return;
      }
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        if (!mountedRef.current) return;
        if (reloadingRef.current) {
          pendingSyncRef.current = true;
          return;
        }
        if (activeLoadEpochRef.current !== null || activeSyncIdRef.current !== null) {
          // Defer cleanly until active load or incremental sync finishes — zero recursive timer polling
          pendingSyncRef.current = true;
          return;
        }
        const hadMod = pendingModifiedFlagRef.current;
        pendingModifiedFlagRef.current = false;
        void syncIncrementalChanges(hadMod);
      }, 450);
    };

    const unsubs = [
      fb.on('library:initialized', () => {
        clearInitWaitTimer();
        if (reloadingRef.current) return;
        libraryEpochRef.current++;
        activeLoadEpochRef.current = null;
        activeSyncIdRef.current = null;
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
  }, [clearInitWaitTimer, loadAllTracks, syncIncrementalChanges]);

  const baseAlbums = useMemo(() => buildAlbumGroups(tracks), [tracks]);

  // Fast background read of real $info(bitspersample) for any albums not yet probed
  useEffect(() => {
    if (isLoading || isHydratingPages || baseAlbums.length === 0 || !fb.isAvailable()) return;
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

    const probeGen = bitDepthGenRef.current;
    void (async () => {
      const CHUNK = 250;
      for (let i = 0; i < missingKeys.length; i += CHUNK) {
        if (!active || !mountedRef.current || probeGen !== bitDepthGenRef.current) return;
        const slice = missingKeys.slice(i, i + CHUNK);
        try {
          const res = await fb.titleformat.evalFieldsBatch(slice, {
            bps: '$info(bitspersample)',
            encoding: '$info(encoding)',
          });
          if (!active || !mountedRef.current || probeGen !== bitDepthGenRef.current) return;
          if (res.success && Array.isArray(res.results)) {
            const chunkFetched = new Map<string, number>();
            const chunkEncodings = new Map<string, string>();
            const chunkProbed: string[] = [];
            for (let j = 0; j < res.results.length; j++) {
              const row = res.results[j];
              const key = slice[j] || row.path;
              if (!row.success || row.infoAvailable === false) continue;
              chunkProbed.push(key);
              const bps = parseInt(row.bps || '', 10);
              if (Number.isFinite(bps) && bps > 0) {
                chunkFetched.set(key, bps);
              }
              const enc = (row.encoding || '').trim().toLowerCase();
              if (enc) {
                chunkEncodings.set(key, enc);
              }
            }
            for (let k = 0; k < chunkProbed.length; k++) {
              probedBitDepthKeysRef.current.add(chunkProbed[k]);
            }
            if (chunkFetched.size > 0) {
              setBitDepthMap((prev) => {
                const merged = new Map(prev);
                for (const [k, v] of chunkFetched.entries()) {
                  merged.set(k, v);
                }
                return merged;
              });
            }
            if (chunkEncodings.size > 0) {
              setEncodingMap((prev) => {
                const merged = new Map(prev);
                for (const [k, v] of chunkEncodings.entries()) {
                  merged.set(k, v);
                }
                return merged;
              });
            }
          }
        } catch (err) {
          logDiag('library', 'Bit-depth metadata probe batch failed', err);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [baseAlbums, isLoading, isHydratingPages, cacheVersion]);

  const albums = useMemo(
    () => applyBitDepthsToAlbums(baseAlbums, bitDepthMap, encodingMap),
    [baseAlbums, bitDepthMap, encodingMap],
  );

  // Map every album track to its canonical cover key and gently prewarm uncached covers in IDB
  useEffect(() => {
    if (isLoading || isHydratingPages || baseAlbums.length === 0) return;
    artworkCache.registerAlbumAliases(baseAlbums);
    artworkCache.scheduleBackgroundPrewarm(baseAlbums.map((a) => a.coverTrackPath));
  }, [baseAlbums, isLoading, isHydratingPages, cacheVersion]);

  // Fetch Recently Added track keys whenever library content changes (even if net track count is unchanged)
  const hasTracks = tracks.length > 0;
  useEffect(() => {
    if (isLoading || isHydratingPages || !hasTracks || !fb.isAvailable()) return;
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
      .catch((err) => {
        logDiag('library', 'Recently Added library query failed', err);
      });
    return () => {
      active = false;
    };
  }, [isLoading, isHydratingPages, hasTracks, libraryRevision, cacheVersion]);

  return {
    tracks,
    albums,
    encodingByPath: encodingMap,
    recentTrackKeys,
    isLoading,
    isReloading,
    libraryEnabled,
    cacheVersion,
    hostAvailable,
    error,
    reloadLibrary,
    clearCaches,
  };
}
