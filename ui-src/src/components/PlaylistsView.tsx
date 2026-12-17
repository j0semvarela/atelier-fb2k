import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PlaylistInfo, PlaylistTrackPartial, Track } from 'foo-webview-sdk';
import { useVirtualizer } from '@tanstack/react-virtual';
import { AlertTriangle, ArrowDown, ArrowUp, RefreshCw, X } from 'lucide-react';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { PlaylistSwitcherBar } from '@/components/playlists/PlaylistSwitcherBar';
import { PlaylistHero } from '@/components/playlists/PlaylistHero';
import { useArtwork } from '@/hooks/useArtwork';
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
}

interface PreferredSelection {
  guid?: string | null;
  index?: number;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = React.memo(
  ({
    currentTrack,
    currentTrackEncoding,
    encodingByPath,
    isPlaying,
    cacheVersion,
    searchQuery,
    onToast,
  }) => {
    const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
    const [selectedGuid, setSelectedGuid] = useState<string | null>(null);
    const [selectedIndex, setSelectedIndex] = useState<number>(0);
    const [tracks, setTracks] = useState<PlaylistTrackPartial[]>([]);
    const [localEncodings, setLocalEncodings] = useState<Record<string, string>>({});
    const [loadingTracks, setLoadingTracks] = useState(false);
    const [playlistsError, setPlaylistsError] = useState<string | null>(null);
    const [tracksError, setTracksError] = useState<string | null>(null);
    const [tracksOffsetTop, setTracksOffsetTop] = useState(0);

    const scrollRef = useRef<HTMLDivElement>(null);
    const heroRef = useRef<HTMLElement>(null);
    const tracksCanvasRef = useRef<HTMLDivElement>(null);
    const mountedRef = useRef(true);
    const playlistsSeqRef = useRef(0);
    const tracksSeqRef = useRef(0);
    const refreshTimerRef = useRef<number | null>(null);
    const selectedGuidRef = useRef<string | null>(null);
    const selectedIndexRef = useRef<number>(-1);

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

    const loadPlaylistTracks = useCallback(async (playlist: PlaylistInfo | null) => {
      const seq = ++tracksSeqRef.current;
      if (!playlist || !isHostAvailable()) {
        if (mountedRef.current) {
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
        const countRes = await getPlaylistTrackCount(targetId);
        if (!mountedRef.current || seq !== tracksSeqRef.current) return;
        if (!countRes.success) {
          setTracks([]);
          setTracksError(countRes.error || 'Failed to load playlist tracks');
          return;
        }
        const total = countRes.count;
        if (total <= 0) {
          setTracks([]);
          setTracksError(null);
          return;
        }
        const collected: PlaylistTrackPartial[] = [];
        const pageSize = 1500;
        for (let start = 0; start < total; start += pageSize) {
          const res = await getPlaylistTracks(targetId, start, pageSize);
          if (!mountedRef.current || seq !== tracksSeqRef.current) return;
          if (!res.success) {
            setTracks(collected);
            setTracksError(res.error || 'Failed to load playlist tracks');
            return;
          }
          collected.push(...res.tracks);
        }
        if (mountedRef.current && seq === tracksSeqRef.current) {
          setTracks(collected);
          setTracksError(null);
        }
      } finally {
        if (mountedRef.current && seq === tracksSeqRef.current) {
          setLoadingTracks(false);
        }
      }
    }, []);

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
      const unsub = subscribePlaylistEvents({
        onChange: scheduleRefresh,
        onActivated: () => void loadPlaylists(),
      });
      return () => {
        if (refreshTimerRef.current !== null) {
          window.clearTimeout(refreshTimerRef.current);
          refreshTimerRef.current = null;
        }
        unsub();
      };
    }, [loadPlaylists, refreshSequenced]);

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
    const isLibAuto = Boolean(
      selectedPlaylist &&
      selectedPlaylist.name.toLowerCase() === LIBRARY_PLAYBACK_PLAYLIST.toLowerCase(),
    );
    const canEditSelectedTracks = Boolean(
      selectedPlaylist &&
      !selectedPlaylist.isLocked &&
      !selectedPlaylist.isAutoplaylist &&
      !activeSearchQuery,
    );
    useEffect(() => {
      if (!isHostAvailable() || tracks.length === 0) {
        setLocalEncodings({});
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
    }, [tracks, encodingByPath]);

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

    const rowVirtualizer = useVirtualizer({
      count: filteredTracks.length,
      getScrollElement: () => scrollRef.current,
      estimateSize: () => 56,
      scrollMargin: tracksOffsetTop,
      overscan: 10,
    });

    useEffect(() => {
      rowVirtualizer.measure();
    }, [tracksOffsetTop, rowVirtualizer]);

    const handleSelectPlaylist = useCallback(
      (pl: PlaylistInfo) => {
        selectedGuidRef.current = pl.guid || null;
        selectedIndexRef.current = pl.index;
        setSelectedGuid(pl.guid || null);
        setSelectedIndex(pl.index);
        void setActivePlaylist(pl.guid || pl.index);
        void loadPlaylistTracks(pl);
      },
      [loadPlaylistTracks],
    );

    const handleCreateNormal = useCallback(
      async (name: string) => {
        if (!isHostAvailable()) return;
        const res = await createPlaylist(name);
        if (res.success && (res.guid || typeof res.index === 'number')) {
          await refreshSequenced({ guid: res.guid || null, index: res.index });
          onToast?.(`Playlist “${name}” created`);
        } else {
          onToast?.(`Failed to create playlist “${name}”`);
        }
      },
      [refreshSequenced, onToast],
    );

    const handleCreateSmart = useCallback(
      async (name: string, query: string, sort: string) => {
        if (!isHostAvailable()) return;
        const res = await createManagedAutoplaylist(name, query, sort || undefined, true);
        if (res.success) {
          await refreshSequenced(res.playlistGuid ? { guid: res.playlistGuid } : undefined);
          onToast?.(`Smart playlist “${name}” created`);
        } else {
          onToast?.('Failed to create Smart Playlist');
        }
      },
      [refreshSequenced, onToast],
    );

    const handleRenamePlaylist = useCallback(
      async (pl: PlaylistInfo, nextName: string) => {
        if (!isHostAvailable()) return;
        const ok = await renamePlaylist(pl.guid || pl.index, nextName);
        if (ok) {
          await loadPlaylists({ guid: pl.guid || null, index: pl.index });
          onToast?.(`Renamed to “${nextName}”`);
        } else {
          onToast?.(`Failed to rename playlist “${pl.name}”`);
        }
      },
      [loadPlaylists, onToast],
    );

    const handleDuplicatePlaylist = useCallback(
      async (pl: PlaylistInfo) => {
        if (!isHostAvailable()) return;
        const res = await duplicatePlaylist(pl.guid || pl.index, `${pl.name} (Copy)`);
        if (res.success) {
          await loadPlaylists();
          onToast?.(`Duplicated “${pl.name}”`);
        } else {
          onToast?.(`Failed to duplicate playlist “${pl.name}”`);
        }
      },
      [loadPlaylists, onToast],
    );

    const handleDeletePlaylist = useCallback(
      async (pl: PlaylistInfo) => {
        if (!isHostAvailable()) return;
        const ok = await removePlaylist(pl.guid || pl.index);
        if (ok) {
          await refreshSequenced();
          onToast?.(`Deleted playlist “${pl.name}”`);
        } else {
          onToast?.(`Failed to delete playlist “${pl.name}”`);
        }
      },
      [refreshSequenced, onToast],
    );

    const handlePlayFirst = useCallback(() => {
      if (!selectedPlaylist || filteredTracks.length === 0) return;
      const first = filteredTracks[0];
      const firstIdx = typeof first?.index === 'number' ? first.index : 0;
      void playPlaylistTrack(selectedPlaylist.guid || selectedPlaylist.index, firstIdx);
    }, [filteredTracks, selectedPlaylist]);

    const handleShufflePlay = useCallback(async () => {
      if (!selectedPlaylist || filteredTracks.length === 0) return;
      const pickIdx = Math.floor(Math.random() * filteredTracks.length);
      const chosen = filteredTracks[pickIdx];
      const targetTrackIdx = typeof chosen?.index === 'number' ? chosen.index : pickIdx;
      await playPlaylistShuffled(selectedPlaylist.guid || selectedPlaylist.index, targetTrackIdx);
    }, [filteredTracks, selectedPlaylist]);

    const handleMoveTrack = async (rowIndex: number, delta: number) => {
      if (!selectedPlaylist || !isHostAvailable()) return;
      const ok = await movePlaylistTracks(
        selectedPlaylist.guid || selectedPlaylist.index,
        [rowIndex],
        delta,
      );
      if (ok) {
        await loadPlaylistTracks(selectedPlaylist);
      } else {
        onToast?.('Failed to reorder playlist track');
      }
    };

    const handleRemoveTrack = async (rowIndex: number) => {
      if (!selectedPlaylist || !isHostAvailable()) return;
      const ok = await removePlaylistTracks(selectedPlaylist.guid || selectedPlaylist.index, [
        rowIndex,
      ]);
      if (ok) {
        await loadPlaylistTracks(selectedPlaylist);
      } else {
        onToast?.('Failed to remove track from playlist');
      }
    };

    return (
      <div className="playlists-stage">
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

        <div ref={scrollRef} className="pl-scroll-host">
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
                      const key = track.path
                        ? trackKey({ path: track.path, subsong: track.subsong ?? 0 })
                        : '';
                      const isCurr = Boolean(currentKey && key === currentKey);
                      const trackEncoding =
                        (key ? (encodingByPath?.get(key) ?? localEncodings[key]) : undefined) ??
                        (isCurr ? currentTrackEncoding : undefined);
                      const codecUpper = (track.codec || '').toUpperCase();
                      const isTrackDsd = isDsdCodec(codecUpper);
                      const isTrackLossless =
                        isLosslessCodec(codecUpper, trackEncoding) ||
                        (isTrackDsd && trackEncoding?.trim().toLowerCase() !== 'lossy');
                      const isTrackHiRes =
                        isTrackDsd || (isTrackLossless && (track.sampleRate || 0) > 48000);
                      const rateLabel =
                        track.sampleRate && track.sampleRate > 0
                          ? formatSampleRate(track.sampleRate)
                          : '';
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
                            onDoubleClick={() => {
                              if (selectedPlaylist) {
                                void playPlaylistTrack(
                                  selectedPlaylist.guid || selectedPlaylist.index,
                                  tIndex,
                                );
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.target !== e.currentTarget) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                e.stopPropagation();
                                if (selectedPlaylist) {
                                  void playPlaylistTrack(
                                    selectedPlaylist.guid || selectedPlaylist.index,
                                    tIndex,
                                  );
                                }
                              }
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              if (track.path) {
                                void showNativeContextMenu([track as Track]);
                              }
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
                              <div className="pl-track-artist">
                                {track.artist || 'Unknown Artist'}
                              </div>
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
                                  disabled={tIndex === 0}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleMoveTrack(tIndex, -1);
                                  }}
                                  title="Move up"
                                  aria-label="Move track up"
                                >
                                  <ArrowUp size={12} />
                                </button>
                                <button
                                  type="button"
                                  disabled={tIndex >= filteredTracks.length - 1}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleMoveTrack(tIndex, 1);
                                  }}
                                  title="Move down"
                                  aria-label="Move track down"
                                >
                                  <ArrowDown size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="is-remove"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleRemoveTrack(tIndex);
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
