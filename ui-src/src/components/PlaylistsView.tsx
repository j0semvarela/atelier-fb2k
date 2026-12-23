import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PlaylistInfo, PlaylistTrackPartial, Track } from 'foo-webview-sdk';
import { useVirtualizer } from '@tanstack/react-virtual';
import { AlertTriangle, ArrowDown, ArrowUp, RefreshCw, X } from 'lucide-react';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { PlaylistSwitcherBar } from '@/components/playlists/PlaylistSwitcherBar';
import { PlaylistHero } from '@/components/playlists/PlaylistHero';
import { useArtwork } from '@/hooks/useArtwork';
import type { PresencePhase } from '@/hooks/useAnimatedPresence';
import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';
import {
  formatDuration,
  formatSampleRate,
  isDsdCodec,
  isLosslessCodec,
  trackKey,
} from '@/utils/format';
import {
  createManagedAutoplaylist,
  createPlaylist,
  duplicatePlaylist,
  fetchTrackEncodings,
  getAllPlaylists,
  getPlaylistTrackCount,
  getPlaylistTracks,
  isHostAvailable,
  isInternalPlaylist,
  LIBRARY_PLAYBACK_PLAYLIST,
  movePlaylistTracks,
  playPlaylistShuffled,
  playPlaylistTrack,
  removePlaylist,
  removePlaylistTracks,
  renamePlaylist,
  setActivePlaylist,
  showNativeContextMenu,
  subscribePlaylistEvents,
} from '@/services/fbActions';

interface PlaylistsViewProps {
  currentTrack: Track | null;
  currentTrackEncoding?: string;
  encodingByPath?: ReadonlyMap<string, string>;
  isPlaying: boolean;
  cacheVersion: number;
  searchQuery: string;
  onToast?: (msg: string) => void;
  presencePhase?: PresencePhase;
}

interface PreferredSelection {
  guid?: string | null;
  index?: number;
}

interface PendingRemoveTrack {
  index: number;
  title: string;
  targetGuid: string;
}

const MAX_CONTENT_VERSION_RETRIES = 2;

function isLibAutoPlaylist(pl: PlaylistInfo): boolean {
  return pl.name.trim().toLowerCase() === LIBRARY_PLAYBACK_PLAYLIST.toLowerCase();
}

function hasBalancedQueryParens(query: string): boolean {
  let depth = 0;
  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

interface PlaylistVirtualTracklistProps {
  filteredTracks: PlaylistTrackPartial[];
  scrollElement: HTMLDivElement | null;
  tracksOffsetTop: number;
  currentKey: string | null;
  currentTrackEncoding?: string;
  encodingByPath?: ReadonlyMap<string, string>;
  localEncodings: Record<string, string>;
  isPlaying: boolean;
  cacheVersion: number;
  canEditSelectedTracks: boolean;
  mutatingTrack: boolean;
  selectedPlaylistTarget: string | number;
  selectedPlaylistGuid: string;
  onPlayTrack: (target: string | number, trackIndex: number) => void;
  onContextMenuTrack: (track: PlaylistTrackPartial) => void;
  onMoveTrack: (rowIndex: number, delta: number) => void;
  onRequestRemoveTrack: (pending: PendingRemoveTrack) => void;
}

const PlaylistVirtualTracklist: React.FC<PlaylistVirtualTracklistProps> = React.memo(
  ({
    filteredTracks,
    scrollElement,
    tracksOffsetTop,
    currentKey,
    currentTrackEncoding,
    encodingByPath,
    localEncodings,
    isPlaying,
    cacheVersion,
    canEditSelectedTracks,
    mutatingTrack,
    selectedPlaylistTarget,
    selectedPlaylistGuid,
    onPlayTrack,
    onContextMenuTrack,
    onMoveTrack,
    onRequestRemoveTrack,
  }) => {
    const rowVirtualizer = useVirtualizer({
      count: filteredTracks.length,
      getScrollElement: () => scrollElement,
      estimateSize: () => 56,
      scrollMargin: tracksOffsetTop,
      overscan: 4,
    });

    useEffect(() => {
      rowVirtualizer.measure();
    }, [tracksOffsetTop, scrollElement, rowVirtualizer]);

    return (
      <div
        className="pl-tracklist-canvas"
        style={{
          height: `${rowVirtualizer.getTotalSize()}px`,
          width: '100%',
          position: 'relative',
        }}
      >
        {rowVirtualizer.getVirtualItems().map((vRow) => {
          const track = filteredTracks[vRow.index];
          const tIndex = typeof track.index === 'number' ? track.index : vRow.index;
          const key = track.path ? trackKey({ path: track.path, subsong: track.subsong ?? 0 }) : '';
          const isCurr = Boolean(currentKey && key === currentKey);
          const trackEncoding =
            (key ? (encodingByPath?.get(key) ?? localEncodings[key]) : undefined) ??
            (isCurr ? currentTrackEncoding : undefined);
          const codecUpper = (track.codec || '').toUpperCase();
          const isTrackDsd = isDsdCodec(codecUpper);
          const isTrackLossless =
            isLosslessCodec(codecUpper, trackEncoding) ||
            (isTrackDsd && trackEncoding?.trim().toLowerCase() !== 'lossy');
          const isTrackHiRes = isTrackDsd || (isTrackLossless && (track.sampleRate || 0) > 48000);
          const rateLabel =
            track.sampleRate && track.sampleRate > 0 ? formatSampleRate(track.sampleRate) : '';
          const topY = vRow.start - rowVirtualizer.options.scrollMargin;

          return (
            <div
              key={`${key}-${tIndex}`}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${vRow.size}px`,
                transform: `translate3d(0, ${topY}px, 0)`,
              }}
            >
              <div
                className={`pl-track-row ${canEditSelectedTracks ? 'is-editable' : ''} ${isCurr ? 'is-current' : ''}`}
                role="button"
                tabIndex={0}
                aria-label={`Play ${track.title || track.path || 'track'}`}
                onDoubleClick={() => onPlayTrack(selectedPlaylistTarget, tIndex)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    onPlayTrack(selectedPlaylistTarget, tIndex);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onContextMenuTrack(track);
                }}
              >
                <div className="pl-col-idx">
                  {isCurr && isPlaying ? (
                    <span className="eq-bars light" aria-label="Playing">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : (
                    tIndex + 1
                  )}
                </div>

                <CoverArt
                  path={track.path}
                  cacheVersion={cacheVersion}
                  alt={track.album || track.title || ''}
                  className="pl-track-thumb"
                  iconSize={15}
                />

                <div className="pl-col-title">
                  <div className="pl-track-title">{track.title || track.path}</div>
                  <div className="pl-track-artist">{track.artist || 'Unknown Artist'}</div>
                </div>

                <div className="pl-col-album">{track.album || ''}</div>

                <div
                  className={`pl-col-spec ${isTrackHiRes ? 'is-hires' : ''}`}
                  title={[codecUpper, rateLabel].filter(Boolean).join(' · ')}
                >
                  {isTrackLossless ? (
                    <>
                      <LosslessWaveGlyph
                        className="pl-lossless-wave is-compact"
                        width={14}
                        height={10}
                      />
                      <span>{rateLabel || codecUpper}</span>
                    </>
                  ) : (
                    <span>{[codecUpper, rateLabel].filter(Boolean).join(' · ')}</span>
                  )}
                </div>

                <div className="pl-col-dur">{formatDuration(track.duration)}</div>

                {canEditSelectedTracks && (
                  <div className="pl-row-controls">
                    <button
                      type="button"
                      disabled={mutatingTrack || tIndex === 0}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveTrack(tIndex, -1);
                      }}
                      title="Move up"
                      aria-label="Move track up"
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      disabled={mutatingTrack || tIndex >= filteredTracks.length - 1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveTrack(tIndex, 1);
                      }}
                      title="Move down"
                      aria-label="Move track down"
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      className="is-remove"
                      disabled={mutatingTrack}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRequestRemoveTrack({
                          index: tIndex,
                          title: track.title || track.path || `Track ${tIndex + 1}`,
                          targetGuid: selectedPlaylistGuid,
                        });
                      }}
                      title="Remove from playlist"
                      aria-label="Remove track"
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  },
);

PlaylistVirtualTracklist.displayName = 'PlaylistVirtualTracklist';

export const PlaylistsView: React.FC<PlaylistsViewProps> = React.memo(
  ({
    currentTrack,
    currentTrackEncoding,
    encodingByPath,
    isPlaying,
    cacheVersion,
    searchQuery,
    onToast,
    presencePhase = 'entered',
  }) => {
    const isExiting = presencePhase === 'exiting';
    const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
    const [selectedGuid, setSelectedGuid] = useState<string | null>(null);
    const [selectedIndex, setSelectedIndex] = useState<number>(0);
    const [tracks, setTracks] = useState<PlaylistTrackPartial[]>([]);
    const [localEncodings, setLocalEncodings] = useState<Record<string, string>>({});
    const [loadingTracks, setLoadingTracks] = useState(false);
    const [playlistsError, setPlaylistsError] = useState<string | null>(null);
    const [tracksError, setTracksError] = useState<string | null>(null);
    const [tracksOffsetTop, setTracksOffsetTop] = useState(0);
    const [mutatingTrack, setMutatingTrack] = useState(false);
    const [pendingRemoveTrack, setPendingRemoveTrack] = useState<PendingRemoveTrack | null>(null);

    const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
    useSmoothWheelScroll(scrollEl);
    const heroRef = useRef<HTMLElement>(null);
    const tracksCanvasRef = useRef<HTMLDivElement>(null);
    const mountedRef = useRef(true);
    const playlistsSeqRef = useRef(0);
    const tracksSeqRef = useRef(0);
    const selectSeqRef = useRef(0);
    const refreshTimerRef = useRef<number | null>(null);
    const selectedGuidRef = useRef<string | null>(null);
    const selectedIndexRef = useRef<number>(-1);
    const contentVersionRef = useRef<string | undefined>(undefined);
    const mutatingTrackRef = useRef(false);
    const creatingNormalRef = useRef(false);
    const creatingSmartRef = useRef(false);
    const renamingRef = useRef(false);
    const duplicatingRef = useRef(false);
    const deletingRef = useRef(false);

    const loadPlaylists = useCallback(
      async (
        preferred?: PreferredSelection,
      ): Promise<{ ok: boolean; playlist: PlaylistInfo | null }> => {
        if (!isHostAvailable()) return { ok: false, playlist: null };
        const seq = ++playlistsSeqRef.current;
        const res = await getAllPlaylists();
        if (!mountedRef.current || seq !== playlistsSeqRef.current) {
          return { ok: false, playlist: null };
        }
        if (!res.success) {
          setPlaylistsError(res.error || 'Failed to load playlists');
          return { ok: false, playlist: null };
        }

        setPlaylistsError(null);
        const visible = res.playlists.filter((p) => !isInternalPlaylist(p.name));
        setPlaylists(visible);

        let resolved: PlaylistInfo | null = null;
        if (preferred?.guid) {
          resolved = visible.find((p) => p.guid === preferred.guid) ?? null;
        }
        if (!resolved && typeof preferred?.index === 'number') {
          resolved = visible.find((p) => p.index === preferred.index) ?? null;
        }
        if (!resolved && selectedGuidRef.current) {
          resolved = visible.find((p) => p.guid && p.guid === selectedGuidRef.current) ?? null;
        }
        if (!resolved && selectedIndexRef.current >= 0) {
          resolved = visible.find((p) => p.index === selectedIndexRef.current) ?? null;
        }
        if (!resolved) {
          resolved = visible.find((p) => p.isActive) ?? visible[0] ?? null;
        }

        selectedGuidRef.current = resolved?.guid || null;
        selectedIndexRef.current = resolved ? resolved.index : -1;
        setSelectedGuid(resolved?.guid || null);
        setSelectedIndex(resolved?.index ?? 0);
        return { ok: true, playlist: resolved };
      },
      [],
    );

    const loadPlaylistTracks = useCallback(
      async (playlist: PlaylistInfo | null) => {
        const seq = ++tracksSeqRef.current;
        if (!playlist || !isHostAvailable()) {
          if (mountedRef.current) {
            contentVersionRef.current = undefined;
            setTracks([]);
            setTracksError(null);
            setLoadingTracks(false);
          }
          return;
        }

        const targetId = playlist.guid || playlist.index;
        setLoadingTracks(true);
        setTracksError(null);
        try {
          for (let attempt = 0; attempt <= MAX_CONTENT_VERSION_RETRIES; attempt++) {
            const countRes = await getPlaylistTrackCount(targetId);
            if (!mountedRef.current || seq !== tracksSeqRef.current) return;
            if (!countRes.success) {
              contentVersionRef.current = undefined;
              setTracks([]);
              setTracksError(countRes.error || 'Failed to load playlist tracks');
              return;
            }
            const total = countRes.count;
            if (total <= 0) {
              contentVersionRef.current = undefined;
              setTracks([]);
              setTracksError(null);
              return;
            }

            const collected: PlaylistTrackPartial[] = [];
            const pageSize = 1500;
            let attemptVersion: string | undefined;
            let versionDiverged = false;

            for (let start = 0; start < total; start += pageSize) {
              const res = await getPlaylistTracks(targetId, start, pageSize);
              if (!mountedRef.current || seq !== tracksSeqRef.current) return;
              if (!res.success) {
                contentVersionRef.current = undefined;
                setTracks(collected);
                setTracksError(res.error || 'Failed to load playlist tracks');
                return;
              }
              if (res.tracks.length === 0) {
                break;
              }
              if (res.contentVersion !== undefined) {
                if (attemptVersion === undefined) {
                  attemptVersion = res.contentVersion;
                } else if (res.contentVersion !== attemptVersion) {
                  versionDiverged = true;
                  break;
                }
              }
              collected.push(...res.tracks);
            }

            if (versionDiverged) {
              if (attempt < MAX_CONTENT_VERSION_RETRIES) {
                continue;
              }
              contentVersionRef.current = undefined;
              setTracks([]);
              const msg = 'Playlist changed while loading. Please retry.';
              setTracksError(msg);
              onToast?.(msg);
              return;
            }

            if (mountedRef.current && seq === tracksSeqRef.current) {
              contentVersionRef.current = attemptVersion;
              setTracks(collected);
              setTracksError(null);
            }
            return;
          }
        } finally {
          if (mountedRef.current && seq === tracksSeqRef.current) {
            setLoadingTracks(false);
          }
        }
      },
      [onToast],
    );

    const refreshSequenced = useCallback(
      async (preferred?: PreferredSelection) => {
        const result = await loadPlaylists(preferred);
        if (!mountedRef.current || !result.ok) return;
        await loadPlaylistTracks(result.playlist);
      },
      [loadPlaylists, loadPlaylistTracks],
    );

    useEffect(() => {
      mountedRef.current = true;
      void refreshSequenced();
      return () => {
        mountedRef.current = false;
      };
    }, [refreshSequenced]);

    useEffect(() => {
      if (!isHostAvailable()) return;
      const scheduleRefresh = () => {
        if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = window.setTimeout(() => {
          refreshTimerRef.current = null;
          void refreshSequenced();
        }, 150);
      };
      const handleImmediateLockChange = () => {
        if (refreshTimerRef.current !== null) {
          window.clearTimeout(refreshTimerRef.current);
          refreshTimerRef.current = null;
        }
        void refreshSequenced();
      };
      const handleActivated = () => {
        const prevGuid = selectedGuidRef.current;
        void loadPlaylists().then((result) => {
          if (!mountedRef.current || !result.ok) return;
          const nextGuid = result.playlist?.guid || null;
          if (nextGuid !== prevGuid) {
            void loadPlaylistTracks(result.playlist);
          }
        });
      };
      const unsub = subscribePlaylistEvents({
        onChange: scheduleRefresh,
        onActivated: handleActivated,
        onLockChanged: handleImmediateLockChange,
        onReordered: scheduleRefresh,
        onAutoplaylistConfigChanged: scheduleRefresh,
      });
      return () => {
        if (refreshTimerRef.current !== null) {
          window.clearTimeout(refreshTimerRef.current);
          refreshTimerRef.current = null;
        }
        unsub();
      };
    }, [loadPlaylists, loadPlaylistTracks, refreshSequenced]);

    const activeSearchQuery = searchQuery.trim();
    const filteredTracks = useMemo(() => {
      const q = activeSearchQuery.toLowerCase();
      if (!q) return tracks;
      return tracks.filter((t) => {
        const hay = `${t.title || ''} ${t.artist || ''} ${t.album || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }, [tracks, activeSearchQuery]);

    const playlistStats = useMemo(() => {
      let totalSec = 0;
      for (let i = 0; i < filteredTracks.length; i++) {
        totalSec += filteredTracks[i].duration || 0;
      }
      return { totalSec };
    }, [filteredTracks]);

    // Extract up to 4 unique album cover paths for a crisp 2x2 mosaic (or clean single art)
    const collagePaths = useMemo<string[]>(() => {
      const out: string[] = [];
      const seenAlbums = new Set<string>();
      for (let i = 0; i < tracks.length && out.length < 4; i++) {
        const t = tracks[i];
        if (!t.path) continue;
        const albKey = `${(t.album || '').toLowerCase()}::${(t.artist || '').toLowerCase()}`;
        if (seenAlbums.has(albKey)) continue;
        seenAlbums.add(albKey);
        out.push(t.path);
      }
      if (out.length === 0 && tracks[0]?.path) {
        out.push(tracks[0].path);
      }
      return out;
    }, [tracks]);

    const leadCoverUrl = useArtwork(collagePaths[0], cacheVersion);
    const leadBackdropThumbUrl = useAmbientThumbUrl(leadCoverUrl);
    const selectedPlaylist = useMemo(() => {
      if (playlists.length === 0) return null;
      if (selectedGuid) {
        const byGuid = playlists.find((p) => p.guid === selectedGuid);
        if (byGuid) return byGuid;
      }
      return playlists.find((p) => p.index === selectedIndex) ?? null;
    }, [playlists, selectedGuid, selectedIndex]);
    const isLibAuto = Boolean(selectedPlaylist && isLibAutoPlaylist(selectedPlaylist));
    const canEditSelectedTracks = Boolean(
      selectedPlaylist &&
      selectedPlaylist.guid &&
      !selectedPlaylist.isLocked &&
      !selectedPlaylist.isAutoplaylist &&
      !isLibAuto &&
      !activeSearchQuery,
    );

    useEffect(() => {
      setPendingRemoveTrack(null);
    }, [selectedPlaylist?.guid, selectedPlaylist?.index, canEditSelectedTracks]);

    useEffect(() => {
      setLocalEncodings({});
      if (!isHostAvailable() || tracks.length === 0) {
        return;
      }
      const missing: string[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < tracks.length && missing.length < 500; i++) {
        const tr = tracks[i];
        if (!tr.path) continue;
        const k = trackKey({ path: tr.path, subsong: tr.subsong ?? 0 });
        if (seen.has(k) || encodingByPath?.has(k)) continue;
        seen.add(k);
        missing.push(k);
      }
      if (missing.length === 0) return;

      let active = true;
      void fetchTrackEncodings(missing).then((next) => {
        if (!active) return;
        if (Object.keys(next).length > 0) {
          setLocalEncodings(next);
        }
      });

      return () => {
        active = false;
      };
    }, [selectedPlaylist?.guid, selectedPlaylist?.index, tracks, encodingByPath]);

    const currentKey = currentTrack ? trackKey(currentTrack) : null;

    const measureTracksOffset = useCallback(() => {
      const top = tracksCanvasRef.current?.offsetTop ?? 0;
      setTracksOffsetTop((prev) => (prev === top ? prev : top));
    }, []);

    useLayoutEffect(() => {
      measureTracksOffset();
    }, [
      selectedPlaylist?.guid,
      selectedPlaylist?.index,
      collagePaths.length,
      loadingTracks,
      filteredTracks.length,
      tracks.length,
      activeSearchQuery,
      playlistsError,
      tracksError,
      measureTracksOffset,
    ]);

    useEffect(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const heroEl = heroRef.current;
      if (!heroEl) return;

      let rafId: number | null = null;
      const onHeroResize = () => {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          measureTracksOffset();
        });
      };

      const ro = new ResizeObserver(onHeroResize);
      ro.observe(heroEl);
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        ro.disconnect();
      };
    }, [selectedPlaylist?.guid, selectedPlaylist?.index, measureTracksOffset]);

    const handleSelectPlaylist = useCallback(
      (pl: PlaylistInfo) => {
        selectedGuidRef.current = pl.guid || null;
        selectedIndexRef.current = pl.index;
        contentVersionRef.current = undefined;
        setPendingRemoveTrack(null);
        setLocalEncodings({});
        setSelectedGuid(pl.guid || null);
        setSelectedIndex(pl.index);
        const seq = ++selectSeqRef.current;
        void setActivePlaylist(pl.guid || pl.index).then((ok) => {
          if (!mountedRef.current || seq !== selectSeqRef.current) return;
          if (!ok) {
            onToast?.(`Failed to activate playlist “${pl.name}”`);
          }
        });
        void loadPlaylistTracks(pl);
      },
      [loadPlaylistTracks, onToast],
    );

    const handleCreateNormal = useCallback(
      async (name: string): Promise<boolean> => {
        if (!isHostAvailable() || creatingNormalRef.current) return false;
        const trimmed = name.trim();
        if (!trimmed) {
          onToast?.('Playlist name cannot be empty');
          return false;
        }
        if (playlists.some((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase())) {
          onToast?.(`Playlist “${trimmed}” already exists`);
          return false;
        }
        creatingNormalRef.current = true;
        try {
          const res = await createPlaylist(trimmed);
          if (res.success && (res.guid || typeof res.index === 'number')) {
            await refreshSequenced({ guid: res.guid || null, index: res.index });
            onToast?.(`Playlist “${trimmed}” created`);
            return true;
          }
          onToast?.(`Failed to create playlist “${trimmed}”${res.error ? `: ${res.error}` : ''}`);
          return false;
        } finally {
          creatingNormalRef.current = false;
        }
      },
      [playlists, refreshSequenced, onToast],
    );

    const handleCreateSmart = useCallback(
      async (name: string, query: string, sort: string): Promise<boolean> => {
        if (!isHostAvailable() || creatingSmartRef.current) return false;
        const trimmed = name.trim();
        const trimmedQuery = query.trim();
        if (!trimmed) {
          onToast?.('Smart playlist name cannot be empty');
          return false;
        }
        if (playlists.some((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase())) {
          onToast?.(`Playlist “${trimmed}” already exists`);
          return false;
        }
        if (!trimmedQuery || !hasBalancedQueryParens(trimmedQuery)) {
          onToast?.('Smart playlist query is invalid or has unbalanced parentheses');
          return false;
        }
        creatingSmartRef.current = true;
        try {
          const res = await createManagedAutoplaylist(
            trimmed,
            trimmedQuery,
            sort || undefined,
            true,
          );
          if (res.success) {
            await refreshSequenced(res.playlistGuid ? { guid: res.playlistGuid } : undefined);
            onToast?.(`Smart playlist “${trimmed}” created`);
            return true;
          }
          onToast?.(`Failed to create Smart Playlist${res.error ? `: ${res.error}` : ''}`);
          return false;
        } finally {
          creatingSmartRef.current = false;
        }
      },
      [playlists, refreshSequenced, onToast],
    );

    const handleRenamePlaylist = useCallback(
      async (pl: PlaylistInfo, nextName: string) => {
        if (!isHostAvailable() || renamingRef.current) return;
        if (!pl.guid || pl.isLocked || isLibAutoPlaylist(pl)) {
          onToast?.(`Cannot rename playlist “${pl.name}”`);
          return;
        }
        const trimmed = nextName.trim();
        if (!trimmed) {
          onToast?.('Playlist name cannot be empty');
          return;
        }
        if (
          playlists.some(
            (p) => p.guid !== pl.guid && p.name.trim().toLowerCase() === trimmed.toLowerCase(),
          )
        ) {
          onToast?.(`Playlist “${trimmed}” already exists`);
          return;
        }
        renamingRef.current = true;
        try {
          const res = await renamePlaylist(pl.guid, trimmed);
          if (res.success) {
            await loadPlaylists({ guid: pl.guid, index: pl.index });
            onToast?.(`Renamed to “${trimmed}”`);
          } else {
            onToast?.(`Failed to rename playlist “${pl.name}”${res.error ? `: ${res.error}` : ''}`);
          }
        } finally {
          renamingRef.current = false;
        }
      },
      [loadPlaylists, playlists, onToast],
    );

    const handleDuplicatePlaylist = useCallback(
      async (pl: PlaylistInfo) => {
        if (!isHostAvailable() || duplicatingRef.current) return;
        if (!pl.guid) {
          onToast?.(`Cannot duplicate playlist “${pl.name}”: missing identifier`);
          return;
        }
        duplicatingRef.current = true;
        try {
          const res = await duplicatePlaylist(pl.guid, `${pl.name} (Copy)`);
          if (res.success) {
            if (res.guid) {
              await refreshSequenced({ guid: res.guid });
            } else {
              await loadPlaylists();
            }
            onToast?.(`Duplicated “${pl.name}”`);
          } else {
            onToast?.(
              `Failed to duplicate playlist “${pl.name}”${res.error ? `: ${res.error}` : ''}`,
            );
          }
        } finally {
          duplicatingRef.current = false;
        }
      },
      [loadPlaylists, refreshSequenced, onToast],
    );

    const handleDeletePlaylist = useCallback(
      async (pl: PlaylistInfo) => {
        if (!isHostAvailable() || deletingRef.current) return;
        if (!pl.guid || pl.isLocked || isLibAutoPlaylist(pl)) {
          onToast?.(`Cannot delete playlist “${pl.name}”`);
          return;
        }
        deletingRef.current = true;
        try {
          const ok = await removePlaylist(pl.guid);
          if (ok) {
            await refreshSequenced();
            onToast?.(`Deleted playlist “${pl.name}”`);
          } else {
            onToast?.(`Failed to delete playlist “${pl.name}”`);
          }
        } finally {
          deletingRef.current = false;
        }
      },
      [refreshSequenced, onToast],
    );

    const handlePlayFirst = useCallback(() => {
      if (!selectedPlaylist || filteredTracks.length === 0) return;
      const first = filteredTracks[0];
      const firstIdx = typeof first?.index === 'number' ? first.index : 0;
      void playPlaylistTrack(selectedPlaylist.guid || selectedPlaylist.index, firstIdx).then(
        (ok) => {
          if (!ok) onToast?.('Failed to play playlist track');
        },
      );
    }, [filteredTracks, onToast, selectedPlaylist]);

    const handleShufflePlay = useCallback(async () => {
      if (!selectedPlaylist || filteredTracks.length === 0) return;
      const pickIdx = Math.floor(Math.random() * filteredTracks.length);
      const chosen = filteredTracks[pickIdx];
      const targetTrackIdx = typeof chosen?.index === 'number' ? chosen.index : pickIdx;
      const ok = await playPlaylistShuffled(
        selectedPlaylist.guid || selectedPlaylist.index,
        targetTrackIdx,
      );
      if (!ok) {
        onToast?.('Failed to start shuffled playback');
      }
    }, [filteredTracks, onToast, selectedPlaylist]);

    const handlePlayTrack = useCallback(
      (target: string | number, trackIndex: number) => {
        void playPlaylistTrack(target, trackIndex).then((ok) => {
          if (!ok) onToast?.('Failed to play playlist track');
        });
      },
      [onToast],
    );

    const handleContextMenuTrack = useCallback(
      (track: PlaylistTrackPartial) => {
        if (track.path) {
          void showNativeContextMenu([track as Track]).then((ok) => {
            if (!ok) onToast?.('Failed to open context menu');
          });
        }
      },
      [onToast],
    );

    const handleRequestRemoveTrack = useCallback((pending: PendingRemoveTrack) => {
      setPendingRemoveTrack(pending);
    }, []);

    const handleMoveTrack = useCallback(
      (rowIndex: number, delta: number) => {
        if (!selectedPlaylist || !isHostAvailable() || mutatingTrackRef.current) return;
        if (
          !selectedPlaylist.guid ||
          selectedPlaylist.isLocked ||
          selectedPlaylist.isAutoplaylist ||
          isLibAutoPlaylist(selectedPlaylist)
        ) {
          return;
        }
        const targetPlaylist = selectedPlaylist;
        const targetGuid = selectedPlaylist.guid;
        const expectedVersion = contentVersionRef.current;

        mutatingTrackRef.current = true;
        setMutatingTrack(true);
        void (async () => {
          try {
            const res = await movePlaylistTracks(targetGuid, [rowIndex], delta, expectedVersion);
            if (!mountedRef.current || selectedGuidRef.current !== targetGuid) return;
            if (res.success) {
              if (res.contentVersion) {
                contentVersionRef.current = res.contentVersion;
              }
              await loadPlaylistTracks(targetPlaylist);
            } else if (res.code === 'STALE_TARGET') {
              onToast?.('Playlist changed — reloading latest tracks');
              await loadPlaylistTracks(targetPlaylist);
            } else {
              onToast?.(`Failed to reorder playlist track${res.error ? `: ${res.error}` : ''}`);
            }
          } finally {
            mutatingTrackRef.current = false;
            if (mountedRef.current) {
              setMutatingTrack(false);
            }
          }
        })();
      },
      [loadPlaylistTracks, onToast, selectedPlaylist],
    );

    const handleConfirmRemoveTrack = async () => {
      const pending = pendingRemoveTrack;
      if (!pending || !selectedPlaylist || !isHostAvailable() || mutatingTrackRef.current) return;
      if (
        !selectedPlaylist.guid ||
        selectedPlaylist.guid !== pending.targetGuid ||
        selectedPlaylist.isLocked ||
        selectedPlaylist.isAutoplaylist ||
        isLibAutoPlaylist(selectedPlaylist)
      ) {
        setPendingRemoveTrack(null);
        return;
      }
      const targetPlaylist = selectedPlaylist;
      const targetGuid = selectedPlaylist.guid;
      const expectedVersion = contentVersionRef.current;

      mutatingTrackRef.current = true;
      setMutatingTrack(true);
      try {
        const res = await removePlaylistTracks(targetGuid, [pending.index], expectedVersion);
        if (!mountedRef.current || selectedGuidRef.current !== targetGuid) return;
        setPendingRemoveTrack(null);
        if (res.success) {
          if (res.contentVersion) {
            contentVersionRef.current = res.contentVersion;
          }
          await loadPlaylistTracks(targetPlaylist);
        } else if (res.code === 'STALE_TARGET') {
          onToast?.('Playlist changed — reloading latest tracks');
          await loadPlaylistTracks(targetPlaylist);
        } else {
          onToast?.(`Failed to remove track from playlist${res.error ? `: ${res.error}` : ''}`);
        }
      } finally {
        mutatingTrackRef.current = false;
        if (mountedRef.current) {
          setMutatingTrack(false);
        }
      }
    };

    return (
      <div
        className="playlists-stage"
        data-presence={presencePhase}
        aria-hidden={isExiting ? true : undefined}
        inert={isExiting}
      >
        {leadBackdropThumbUrl && (
          <div className="pl-backdrop" aria-hidden="true">
            <img
              key={leadBackdropThumbUrl}
              src={leadBackdropThumbUrl}
              alt=""
              className="pl-backdrop-img"
              decoding="async"
            />
            <div className="pl-backdrop-scrim" />
          </div>
        )}

        <div ref={setScrollEl} className="pl-scroll-host">
          <PlaylistSwitcherBar
            playlists={playlists}
            selectedIndex={selectedPlaylist?.index ?? selectedIndex}
            selectedGuid={selectedPlaylist?.guid ?? selectedGuid}
            hasError={Boolean(playlistsError)}
            onSelectPlaylist={handleSelectPlaylist}
            onCreateNormal={handleCreateNormal}
            onCreateSmart={handleCreateSmart}
          />

          {playlistsError && playlists.length === 0 && (
            <div className="empty-state compact" role="alert">
              <div className="error-boundary-icon">
                <AlertTriangle size={20} />
              </div>
              <h3>Unable to load playlists</h3>
              <p>{playlistsError}</p>
              <div className="empty-actions">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void refreshSequenced()}
                >
                  <RefreshCw size={15} />
                  <span>Retry</span>
                </button>
              </div>
            </div>
          )}

          {playlistsError && playlists.length > 0 && (
            <div className="library-error-banner" role="alert">
              <AlertTriangle size={14} className="library-error-banner-icon" aria-hidden="true" />
              <span className="library-error-banner-text">
                Playlist refresh failed — {playlistsError}
              </span>
              <button
                type="button"
                className="library-error-banner-btn"
                onClick={() => void refreshSequenced()}
              >
                <RefreshCw size={12} />
                <span>Retry</span>
              </button>
            </div>
          )}

          {selectedPlaylist && (
            <div className="pl-content-inner">
              <PlaylistHero
                heroRef={heroRef}
                playlist={selectedPlaylist}
                isLibAuto={isLibAuto}
                trackCount={filteredTracks.length}
                totalTrackCount={tracks.length}
                activeSearchQuery={activeSearchQuery}
                totalSec={playlistStats.totalSec}
                collagePaths={collagePaths}
                leadCoverUrl={leadCoverUrl}
                cacheVersion={cacheVersion}
                onPlay={handlePlayFirst}
                onShuffle={() => void handleShufflePlay()}
                onRename={handleRenamePlaylist}
                onDuplicate={handleDuplicatePlaylist}
                onDelete={handleDeletePlaylist}
                onLayoutChange={measureTracksOffset}
              />

              <div ref={tracksCanvasRef} className="pl-tracklist-section">
                {pendingRemoveTrack && canEditSelectedTracks && (
                  <div
                    className="engine-confirm-bar"
                    role="alertdialog"
                    aria-label={`Remove track ${pendingRemoveTrack.title}`}
                  >
                    <span className="engine-confirm-text">
                      Remove “{pendingRemoveTrack.title}” from “{selectedPlaylist.name}”?
                    </span>
                    <div className="engine-confirm-actions">
                      <button
                        type="button"
                        className="engine-confirm-btn"
                        disabled={mutatingTrack}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setPendingRemoveTrack(null)}
                      >
                        Cancel remove
                      </button>
                      <button
                        type="button"
                        className="engine-confirm-btn is-danger"
                        disabled={mutatingTrack}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void handleConfirmRemoveTrack()}
                      >
                        Confirm remove
                      </button>
                    </div>
                  </div>
                )}

                {tracksError && filteredTracks.length > 0 && (
                  <div className="library-error-banner" role="alert">
                    <AlertTriangle
                      size={14}
                      className="library-error-banner-icon"
                      aria-hidden="true"
                    />
                    <span className="library-error-banner-text">
                      Playlist tracks load incomplete — {tracksError}
                    </span>
                    <button
                      type="button"
                      className="library-error-banner-btn"
                      onClick={() => void loadPlaylistTracks(selectedPlaylist)}
                    >
                      <RefreshCw size={12} />
                      <span>Retry</span>
                    </button>
                  </div>
                )}

                {loadingTracks ? (
                  <div className="empty-state compact">
                    <p>Loading playlist tracks…</p>
                  </div>
                ) : tracksError && filteredTracks.length === 0 ? (
                  <div className="empty-state compact" role="alert">
                    <div className="error-boundary-icon">
                      <AlertTriangle size={20} />
                    </div>
                    <h3>Unable to load playlist tracks</h3>
                    <p>{tracksError}</p>
                    <div className="empty-actions">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => void loadPlaylistTracks(selectedPlaylist)}
                      >
                        <RefreshCw size={15} />
                        <span>Retry</span>
                      </button>
                    </div>
                  </div>
                ) : filteredTracks.length === 0 ? (
                  <div className="empty-state compact">
                    <p>
                      {searchQuery.trim()
                        ? 'No tracks matched your search.'
                        : 'This playlist is empty.'}
                    </p>
                  </div>
                ) : (
                  <PlaylistVirtualTracklist
                    filteredTracks={filteredTracks}
                    scrollElement={scrollEl}
                    tracksOffsetTop={tracksOffsetTop}
                    currentKey={currentKey}
                    currentTrackEncoding={currentTrackEncoding}
                    encodingByPath={encodingByPath}
                    localEncodings={localEncodings}
                    isPlaying={isPlaying}
                    cacheVersion={cacheVersion}
                    canEditSelectedTracks={canEditSelectedTracks}
                    mutatingTrack={mutatingTrack}
                    selectedPlaylistTarget={selectedPlaylist.guid || selectedPlaylist.index}
                    selectedPlaylistGuid={selectedPlaylist.guid ?? ''}
                    onPlayTrack={handlePlayTrack}
                    onContextMenuTrack={handleContextMenuTrack}
                    onMoveTrack={handleMoveTrack}
                    onRequestRemoveTrack={handleRequestRemoveTrack}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  },
);

PlaylistsView.displayName = 'PlaylistsView';
