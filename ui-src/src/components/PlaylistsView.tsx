import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import type { PlaylistInfo, PlaylistTrackPartial, Track } from 'foo-webview-sdk';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { PlaylistSwitcherBar } from '@/components/playlists/PlaylistSwitcherBar';
import { PlaylistHero } from '@/components/playlists/PlaylistHero';
import { useArtwork } from '@/hooks/useArtwork';
import {
  formatDuration,
  formatSampleRate,
  isDsdCodec,
  isLosslessCodec,
  trackKey,
} from '@/utils/format';
import {
  isInternalPlaylist,
  LIBRARY_PLAYBACK_PLAYLIST,
  showNativeContextMenu,
} from '@/services/fbActions';

interface PlaylistsViewProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  cacheVersion: number;
  searchQuery: string;
  onToast?: (msg: string) => void;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = React.memo(
  ({ currentTrack, isPlaying, cacheVersion, searchQuery, onToast }) => {
    const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
    const [selectedIndex, setSelectedIndex] = useState<number>(0);
    const [tracks, setTracks] = useState<PlaylistTrackPartial[]>([]);
    const [loadingTracks, setLoadingTracks] = useState(false);
    const [tracksOffsetTop, setTracksOffsetTop] = useState(0);

    const scrollRef = useRef<HTMLDivElement>(null);
    const tracksCanvasRef = useRef<HTMLDivElement>(null);
    const loadSeqRef = useRef(0);
    const refreshTimerRef = useRef<number | null>(null);

    const loadPlaylists = useCallback(async () => {
      if (!fb.isAvailable()) return;
      const res = await fb.playlist.getAll();
      if (res.success) {
        const visible = res.playlists.filter((p) => !isInternalPlaylist(p.name));
        setPlaylists(visible);
        const active = visible.find((p) => p.isActive);
        if (active) {
          setSelectedIndex((prev) => (visible.some((p) => p.index === prev) ? prev : active.index));
        } else if (visible.length > 0) {
          setSelectedIndex((prev) =>
            visible.some((p) => p.index === prev) ? prev : visible[0].index,
          );
        }
      }
    }, []);

    const loadPlaylistTracks = useCallback(async (playlistIdx: number) => {
      if (!fb.isAvailable()) return;
      const seq = ++loadSeqRef.current;
      setLoadingTracks(true);
      try {
        const countRes = await fb.playlist.getCount(playlistIdx);
        if (seq !== loadSeqRef.current) return;
        const total = countRes.success ? countRes.count : 0;
        if (total <= 0) {
          setTracks([]);
          return;
        }
        const collected: PlaylistTrackPartial[] = [];
        const pageSize = 1500;
        for (let start = 0; start < total; start += pageSize) {
          const res = await fb.playlist.getTracks(playlistIdx, start, pageSize);
          if (seq !== loadSeqRef.current) return;
          if (res.success && Array.isArray(res.tracks)) {
            collected.push(...res.tracks);
          } else {
            break;
          }
        }
        if (seq === loadSeqRef.current) {
          setTracks(collected);
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoadingTracks(false);
        }
      }
    }, []);

    useEffect(() => {
      void loadPlaylists();
    }, [loadPlaylists]);

    useEffect(() => {
      if (playlists.length > 0) {
        void loadPlaylistTracks(selectedIndex);
      } else {
        setTracks([]);
      }
    }, [playlists.length, selectedIndex, loadPlaylistTracks]);

    useEffect(() => {
      if (!fb.isAvailable()) return;
      const scheduleRefresh = () => {
        if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = window.setTimeout(() => {
          refreshTimerRef.current = null;
          void loadPlaylists();
          void loadPlaylistTracks(selectedIndex);
        }, 150);
      };
      const unsubs = [
        fb.on('playlist:created', scheduleRefresh),
        fb.on('playlist:removed', scheduleRefresh),
        fb.on('playlist:renamed', scheduleRefresh),
        fb.on('playlist:itemsAdded', scheduleRefresh),
        fb.on('playlist:itemsRemoved', scheduleRefresh),
        fb.on('playlist:itemsReordered', scheduleRefresh),
        fb.on('playlist:itemsReplaced', scheduleRefresh),
        fb.on('playlist:activated', () => void loadPlaylists()),
      ];
      return () => {
        if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
        for (const u of unsubs) u();
      };
    }, [loadPlaylists, loadPlaylistTracks, selectedIndex]);

    const filteredTracks = useMemo(() => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return tracks;
      return tracks.filter((t) => {
        const hay = `${t.title || ''} ${t.artist || ''} ${t.album || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }, [tracks, searchQuery]);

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
    const selectedPlaylist = playlists.find((p) => p.index === selectedIndex) || null;
    const isLibAuto = Boolean(
      selectedPlaylist &&
      selectedPlaylist.name.toLowerCase() === LIBRARY_PLAYBACK_PLAYLIST.toLowerCase(),
    );
    const canEditSelectedTracks = Boolean(
      selectedPlaylist &&
      !selectedPlaylist.isLocked &&
      !selectedPlaylist.isAutoplaylist &&
      !searchQuery.trim(),
    );
    const currentKey = currentTrack ? trackKey(currentTrack) : null;

    const measureTracksOffset = useCallback(() => {
      const top = tracksCanvasRef.current?.offsetTop ?? 0;
      setTracksOffsetTop((prev) => (prev === top ? prev : top));
    }, []);

    useLayoutEffect(() => {
      measureTracksOffset();
    }, [
      selectedPlaylist?.index,
      collagePaths.length,
      loadingTracks,
      filteredTracks.length,
      measureTracksOffset,
    ]);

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

    const handleSelectPlaylist = useCallback((pl: PlaylistInfo) => {
      setSelectedIndex(pl.index);
      if (fb.isAvailable()) void fb.playlist.setActive(pl.guid || pl.index);
    }, []);

    const handleCreateNormal = useCallback(
      async (name: string) => {
        if (!fb.isAvailable()) return;
        const res = await fb.playlist.create(name);
        if (res.success && typeof res.index === 'number') {
          await loadPlaylists();
          setSelectedIndex(res.index);
          onToast?.(`Playlist “${name}” created`);
        }
      },
      [loadPlaylists, onToast],
    );

    const handleCreateSmart = useCallback(
      async (name: string, query: string, sort: string) => {
        if (!fb.isAvailable()) return;
        const res = await fb.playlist.createManagedAutoplaylist(
          name,
          query,
          sort || undefined,
          true,
        );
        if (res.success) {
          const listRes = await fb.playlist.getAll();
          if (listRes.success) {
            const visible = listRes.playlists.filter((p) => !isInternalPlaylist(p.name));
            setPlaylists(visible);
            const created = visible.find((p) => p.guid === res.playlistGuid);
            if (created) setSelectedIndex(created.index);
          } else {
            await loadPlaylists();
          }
          onToast?.(`Smart playlist “${name}” created`);
        } else {
          onToast?.('Failed to create Smart Playlist');
        }
      },
      [loadPlaylists, onToast],
    );

    const handleRenamePlaylist = useCallback(
      async (pl: PlaylistInfo, nextName: string) => {
        if (!fb.isAvailable()) return;
        const res = await fb.playlist.rename(pl.guid || pl.index, nextName);
        if (res.success) {
          await loadPlaylists();
          onToast?.(`Renamed to “${nextName}”`);
        }
      },
      [loadPlaylists, onToast],
    );

    const handleDuplicatePlaylist = useCallback(
      async (pl: PlaylistInfo) => {
        if (!fb.isAvailable()) return;
        const res = await fb.playlist.duplicate(pl.guid || pl.index, `${pl.name} (Copy)`);
        if (res.success) {
          await loadPlaylists();
          onToast?.(`Duplicated “${pl.name}”`);
        }
      },
      [loadPlaylists, onToast],
    );

    const handleDeletePlaylist = useCallback(
      async (pl: PlaylistInfo) => {
        if (!fb.isAvailable()) return;
        await fb.playlist.remove(pl.guid || pl.index);
        await loadPlaylists();
        onToast?.(`Deleted playlist “${pl.name}”`);
      },
      [loadPlaylists, onToast],
    );

    const handlePlayFirst = useCallback(() => {
      if (!fb.isAvailable() || !selectedPlaylist || filteredTracks.length === 0) return;
      const first = filteredTracks[0];
      const firstIdx = typeof first?.index === 'number' ? first.index : 0;
      void fb.playlist.playTrack(selectedPlaylist.index, firstIdx);
    }, [filteredTracks, selectedPlaylist]);

    const handleShufflePlay = useCallback(async () => {
      if (!fb.isAvailable() || !selectedPlaylist || filteredTracks.length === 0) return;
      const pickIdx = Math.floor(Math.random() * filteredTracks.length);
      const chosen = filteredTracks[pickIdx];
      const targetTrackIdx = typeof chosen?.index === 'number' ? chosen.index : pickIdx;
      await fb.player.setOrder('shuffle-tracks');
      await fb.playlist.playTrack(selectedPlaylist.index, targetTrackIdx);
    }, [filteredTracks, selectedPlaylist]);

    const handleMoveTrack = async (rowIndex: number, delta: number) => {
      if (!selectedPlaylist || !fb.isAvailable()) return;
      const res = await fb.playlist.moveTracks(
        selectedPlaylist.guid || selectedPlaylist.index,
        [rowIndex],
        delta,
      );
      if (res.success) {
        await loadPlaylistTracks(selectedPlaylist.index);
      }
    };

    const handleRemoveTrack = async (rowIndex: number) => {
      if (!selectedPlaylist || !fb.isAvailable()) return;
      const res = await fb.playlist.removeTracks(selectedPlaylist.guid || selectedPlaylist.index, [
        rowIndex,
      ]);
      if (res.success) {
        await loadPlaylistTracks(selectedPlaylist.index);
      }
    };

    return (
      <div className="playlists-stage">
        {leadCoverUrl && (
          <div className="pl-backdrop" aria-hidden="true">
            <img
              key={leadCoverUrl}
              src={leadCoverUrl}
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
            selectedIndex={selectedIndex}
            onSelectPlaylist={handleSelectPlaylist}
            onCreateNormal={handleCreateNormal}
            onCreateSmart={handleCreateSmart}
          />

          {selectedPlaylist && (
            <div className="pl-content-inner">
              <PlaylistHero
                playlist={selectedPlaylist}
                isLibAuto={isLibAuto}
                trackCount={filteredTracks.length}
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
                {loadingTracks ? (
                  <div className="empty-state compact">
                    <p>Loading playlist tracks…</p>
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
                      const codecUpper = (track.codec || '').toUpperCase();
                      const isTrackDsd = isDsdCodec(codecUpper);
                      const isTrackLossless = isTrackDsd || isLosslessCodec(codecUpper);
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
                            onDoubleClick={() => {
                              if (fb.isAvailable() && selectedPlaylist) {
                                void fb.playlist.playTrack(selectedPlaylist.index, tIndex);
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
