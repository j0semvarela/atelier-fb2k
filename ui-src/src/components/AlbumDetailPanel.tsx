import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PlaylistInfo } from 'foo-webview-sdk';
import {
  Check,
  ChevronLeft,
  FolderPlus,
  ListMusic,
  ListPlus,
  ListStart,
  MoreHorizontal,
  Play,
  Plus,
  Shuffle,
  Star,
} from 'lucide-react';
import type { AlbumExtraMeta, AlbumGroup, DynamicPalette, Track } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';

const ArtworkLightbox = lazy(() =>
  import('@/components/ArtworkLightbox').then((m) => ({ default: m.ArtworkLightbox })),
);
import { useArtwork } from '@/hooks/useArtwork';
import type { PresencePhase } from '@/hooks/useAnimatedPresence';
import { useDismissable } from '@/hooks/useDismissable';
import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import {
  DEFAULT_PALETTE,
  extractPaletteFromUrl,
  getCachedPaletteForPath,
} from '@/utils/colorExtract';
import {
  formatDuration,
  formatLongDuration,
  formatSampleRate,
  getAlbumQualityInfo,
  isDsdCodec,
  isLosslessCodec,
  trackKey,
} from '@/utils/format';
import { shuffleCopy } from '@/utils/math';
import {
  addTracksToPlaylist,
  createPlaylistWithTracks,
  fetchAlbumExtraMeta,
  getAllPlaylists,
  isHostAvailable,
  isInternalPlaylist,
  LIBRARY_PLAYBACK_PLAYLIST,
  playAlbumTracks,
  playTracksNext,
  queueTracks,
  setTrackRating,
  showNativeContextMenu,
} from '@/services/fbActions';
import { useShowRatings } from '@/services/uiPrefs';

interface AlbumDetailPanelProps {
  album: AlbumGroup | null;
  currentTrack: Track | null;
  isPlaying: boolean;
  cacheVersion: number;
  onClose: () => void;
  onNavigateToArtist?: (artistName: string) => void;
  onPaletteChange?: (palette: DynamicPalette | null) => void;
  onToast?: (msg: string) => void;
  presencePhase?: PresencePhase;
}

export const AlbumDetailPanel: React.FC<AlbumDetailPanelProps> = React.memo(
  ({
    album,
    currentTrack,
    isPlaying,
    cacheVersion,
    onClose,
    onNavigateToArtist,
    onPaletteChange,
    onToast,
    presencePhase = 'entered',
  }) => {
    const isExiting = presencePhase === 'exiting';
    const albumCoverUrl = useArtwork(album?.coverTrackPath, cacheVersion);
    const showRatings = useShowRatings();
    const [albumPalette, setAlbumPalette] = useState<DynamicPalette>(
      () => getCachedPaletteForPath(album?.coverTrackPath) ?? DEFAULT_PALETTE,
    );
    const [extraMeta, setExtraMeta] = useState<AlbumExtraMeta | null>(null);
    const [justQueued, setJustQueued] = useState(false);
    const [justPlayNext, setJustPlayNext] = useState(false);
    const [lightboxOpen, setLightboxOpen] = useState(false);
    const [plMenuOpen, setPlMenuOpen] = useState(false);
    const [userPlaylists, setUserPlaylists] = useState<PlaylistInfo[]>([]);
    const [newPlName, setNewPlName] = useState('');
    const [localRatings, setLocalRatings] = useState<Record<string, number>>({});
    const [showStickyBar, setShowStickyBar] = useState(false);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
    const setScrollNode = useCallback((node: HTMLDivElement | null) => {
      scrollRef.current = node;
      setScrollEl(node);
    }, []);
    useSmoothWheelScroll(scrollEl);
    const plMenuRef = useRef<HTMLDivElement>(null);
    const queuedTimerRef = useRef<number | null>(null);
    const playNextTimerRef = useRef<number | null>(null);
    const mountedRef = useRef(true);
    const ratingSeqByKeyRef = useRef<Map<string, number>>(new Map());
    const activeAlbumIdRef = useRef<string | null>(album?.id ?? null);
    activeAlbumIdRef.current = album?.id ?? null;

    useEffect(() => {
      mountedRef.current = true;
      const ratingSeqMap = ratingSeqByKeyRef.current;
      return () => {
        mountedRef.current = false;
        ratingSeqMap.clear();
        if (queuedTimerRef.current !== null) window.clearTimeout(queuedTimerRef.current);
        if (playNextTimerRef.current !== null) window.clearTimeout(playNextTimerRef.current);
      };
    }, []);

    // Reset scroll, sticky bar, popovers & lightbox when navigating from Album A -> Album B
    useEffect(() => {
      ratingSeqByKeyRef.current.clear();
      setLightboxOpen(false);
      setPlMenuOpen(false);
      setLocalRatings({});
      setShowStickyBar(false);
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
      }
    }, [album?.id]);

    // Show compact sticky bar smoothly once scrolled past the album hero
    useEffect(() => {
      const el = scrollRef.current;
      if (!el || !album) return;
      const onScroll = () => {
        const next = el.scrollTop > 220;
        setShowStickyBar((prev) => (prev === next ? prev : next));
      };
      el.addEventListener('scroll', onScroll, { passive: true });
      return () => el.removeEventListener('scroll', onScroll);
    }, [album]);

    // Load user playlists when "Add to Playlist" popover opens
    useEffect(() => {
      if (!plMenuOpen || !isHostAvailable()) return;
      let active = true;
      void getAllPlaylists().then((res) => {
        if (!active) return;
        if (res.success && Array.isArray(res.playlists)) {
          setUserPlaylists(
            res.playlists.filter(
              (p) =>
                !p.isLocked &&
                !p.isAutoplaylist &&
                !isInternalPlaylist(p.name) &&
                p.name.toLowerCase() !== LIBRARY_PLAYBACK_PLAYLIST.toLowerCase(),
            ),
          );
        }
      });
      return () => {
        active = false;
      };
    }, [plMenuOpen]);

    useEffect(() => {
      if (!isExiting) return;
      setPlMenuOpen(false);
      setLightboxOpen(false);
    }, [isExiting]);

    useDismissable(plMenuOpen && !isExiting, plMenuRef, () => setPlMenuOpen(false));

    // Extract monochromatic cover canvas directly from THIS album's cover
    // and propagate it up to App so the ENTIRE window adopts the album's color seamlessly.
    useEffect(() => {
      let active = true;
      if (!album) {
        onPaletteChange?.(null);
        return;
      }

      const cachedPal = getCachedPaletteForPath(album.coverTrackPath);
      if (cachedPal) {
        setAlbumPalette(cachedPal);
        onPaletteChange?.(cachedPal);
        return;
      }

      if (!albumCoverUrl) {
        setAlbumPalette(DEFAULT_PALETTE);
        onPaletteChange?.(DEFAULT_PALETTE);
        return;
      }

      void extractPaletteFromUrl(albumCoverUrl, album.coverTrackPath).then((pal) => {
        if (active) {
          setAlbumPalette(pal);
          onPaletteChange?.(pal);
        }
      });
      return () => {
        active = false;
      };
    }, [album, albumCoverUrl, onPaletteChange]);

    // Fetch real Explicit tags, Copyright, Release Date, and Bit Depth from foobar2000
    useEffect(() => {
      let active = true;
      setExtraMeta(null);
      setJustQueued(false);
      setJustPlayNext(false);
      if (!album) return;
      void fetchAlbumExtraMeta(album.id, album.tracks).then((meta) => {
        if (active) setExtraMeta(meta);
      });
      return () => {
        active = false;
      };
    }, [album, cacheVersion]);

    const currentKey = currentTrack ? trackKey(currentTrack) : null;

    const groupedByDisc = useMemo(() => {
      if (!album) return [];
      const discs = new Map<number, Array<{ track: Track; flatIndex: number }>>();
      album.tracks.forEach((track, flatIndex) => {
        const d = track.discNumber || 1;
        let list = discs.get(d);
        if (!list) {
          list = [];
          discs.set(d, list);
        }
        list.push({ track, flatIndex });
      });
      return Array.from(discs.entries()).sort((a, b) => a[0] - b[0]);
    }, [album]);

    const effectiveAlbum = useMemo(() => {
      if (!album || !extraMeta || Object.keys(extraMeta.encodingByPath).length === 0) return album;
      let losslessCount = 0;
      let lossyCount = 0;
      let dsdCount = 0;
      for (let i = 0; i < album.tracks.length; i++) {
        const tr = album.tracks[i];
        const k = trackKey(tr);
        const enc = extraMeta.encodingByPath[k] ?? extraMeta.encodingByPath[tr.path];
        const trDsd = isDsdCodec(tr.codec);
        const trLossless = isLosslessCodec(tr.codec, enc);
        if (trDsd) dsdCount++;
        if (trLossless) losslessCount++;
        else lossyCount++;
      }
      const nextIsLossless = album.tracks.length > 0 && losslessCount === album.tracks.length;
      const nextIsMixedQuality = losslessCount > 0 && lossyCount > 0;
      const nextIsDsd =
        nextIsLossless && album.tracks.length > 0 && dsdCount === album.tracks.length;
      const nextIsHiRes =
        nextIsLossless && (nextIsDsd || (album.isHiRes && album.maxSampleRate > 48000));
      return {
        ...album,
        isLossless: nextIsLossless,
        isMixedQuality: nextIsMixedQuality,
        isDsd: nextIsDsd,
        isHiRes: nextIsHiRes,
      };
    }, [album, extraMeta]);

    if (!album) return null;

    const handlePlayNextAlbum = async () => {
      const ok = await playTracksNext(album.tracks);
      if (ok) {
        setJustPlayNext(true);
        onToast?.(`Playing “${album.title}” next`);
        if (playNextTimerRef.current !== null) window.clearTimeout(playNextTimerRef.current);
        playNextTimerRef.current = window.setTimeout(() => {
          playNextTimerRef.current = null;
          setJustPlayNext(false);
        }, 1800);
      }
    };

    const handleQueueAlbum = async () => {
      const ok = await queueTracks(album.tracks);
      if (ok) {
        setJustQueued(true);
        onToast?.(`Added “${album.title}” to queue`);
        if (queuedTimerRef.current !== null) window.clearTimeout(queuedTimerRef.current);
        queuedTimerRef.current = window.setTimeout(() => {
          queuedTimerRef.current = null;
          setJustQueued(false);
        }, 1800);
      }
    };

    const handleShuffleAlbum = async () => {
      await playAlbumTracks(shuffleCopy(album.tracks), 0);
    };

    const handleAddToPlaylist = async (pl: PlaylistInfo) => {
      setPlMenuOpen(false);
      const ok = await addTracksToPlaylist(pl.guid, album.tracks);
      if (ok) {
        onToast?.(`Added “${album.title}” to ${pl.name}`);
      }
    };

    const handleCreatePlaylistWithAlbum = async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = newPlName.trim();
      if (!trimmed) return;
      setNewPlName('');
      setPlMenuOpen(false);
      const ok = await createPlaylistWithTracks(trimmed, album.tracks);
      if (ok) {
        onToast?.(`Created playlist “${trimmed}” with ${album.trackCount} tracks`);
      }
    };

    const handleRateRow = async (track: Track, star: number, currentRating: number) => {
      if (!isHostAvailable()) return;
      const key = trackKey(track);
      const reqAlbumId = album.id;
      const next = currentRating === star ? 0 : star;
      const nextSeq = (ratingSeqByKeyRef.current.get(key) ?? 0) + 1;
      ratingSeqByKeyRef.current.set(key, nextSeq);
      setLocalRatings((prev) => ({ ...prev, [key]: next }));
      const ok = await setTrackRating(track.path, next, track.subsong);
      if (
        !mountedRef.current ||
        activeAlbumIdRef.current !== reqAlbumId ||
        ratingSeqByKeyRef.current.get(key) !== nextSeq
      ) {
        return;
      }
      if (ok) {
        onToast?.(next > 0 ? `Rated “${track.title}” ${next} ★` : 'Rating cleared');
      } else {
        setLocalRatings((prev) => ({ ...prev, [key]: currentRating }));
        onToast?.('Failed to update track rating');
      }
    };

    const pageStyle = {
      '--album-bg-top': albumPalette.canvasTop,
      '--album-bg-mid': albumPalette.canvasMid,
      '--album-bg-bottom': albumPalette.canvasBottom,
    } as React.CSSProperties;

    const eyebrowParts = [album.genre, album.year, album.editionLabel].filter(Boolean);
    const firstTrackBps =
      album.tracks.length > 0 ? extraMeta?.bitDepthByPath[trackKey(album.tracks[0])] : undefined;
    const resolvedAlbum = effectiveAlbum ?? album;
    const heroQuality = getAlbumQualityInfo(resolvedAlbum, firstTrackBps);
    const heroIsLossless = heroQuality.isLossless;
    const heroIsHiRes = heroQuality.isHiRes;
    const heroSpec = heroQuality.spec;
    const heroTier = heroQuality.tier;

    const scrollToTop = () => {
      const prefersReduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      scrollRef.current?.scrollTo({
        top: 0,
        behavior: prefersReduced ? 'auto' : 'smooth',
      });
    };

    return (
      <section
        className="album-page"
        style={pageStyle}
        aria-label={`Album: ${album.title}`}
        data-presence={presencePhase}
        aria-hidden={isExiting ? true : undefined}
        inert={isExiting}
      >
        {/* Borderless Matte Top Bar + Smart Sticky Compact Identity on Scroll */}
        <div className={`album-page-bar ${showStickyBar ? 'is-scrolled' : ''}`}>
          <div className="album-bar-left">
            <button
              type="button"
              className="liquid-circle-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onClose}
              title="Back to Albums (Esc)"
              aria-label="Back to Albums"
            >
              <ChevronLeft size={20} strokeWidth={1.75} />
            </button>

            <div className={`album-sticky-meta ${showStickyBar ? 'is-visible' : ''}`}>
              <button
                type="button"
                className="album-sticky-top-btn"
                onClick={scrollToTop}
                title="Scroll to top"
                aria-label="Scroll to top"
              >
                <CoverArt
                  src={albumCoverUrl}
                  alt={album.title}
                  className="album-sticky-thumb"
                  iconSize={14}
                />
                <span className="album-sticky-text">
                  <span className="album-sticky-title">{album.title}</span>
                  <span className="album-sticky-artist">{album.artist}</span>
                </span>
              </button>
              <button
                type="button"
                className="album-sticky-play"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  void playAlbumTracks(album.tracks, 0);
                }}
                title={`Play ${album.title}`}
                aria-label={`Play ${album.title}`}
              >
                <Play size={12} fill="currentColor" style={{ marginLeft: 1 }} />
                <span>Play</span>
              </button>
            </div>
          </div>

          <div className="liquid-pill-group" ref={plMenuRef}>
            <button
              type="button"
              className="liquid-pill-icon"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void handlePlayNextAlbum()}
              title="Play album next"
              aria-label="Play album next"
            >
              {justPlayNext ? <Check size={16} /> : <ListStart size={16} />}
            </button>
            <button
              type="button"
              className="liquid-pill-icon"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setPlMenuOpen((v) => !v)}
              title="Add album to playlist"
              aria-label="Add album to playlist"
              aria-haspopup="dialog"
              aria-expanded={plMenuOpen}
            >
              <FolderPlus size={16} />
            </button>
            <button
              type="button"
              className="liquid-pill-icon"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void showNativeContextMenu(album.tracks)}
              title="foobar2000 native menu (Convert, Properties…)"
              aria-label="Album options"
            >
              <MoreHorizontal size={17} />
            </button>

            {plMenuOpen && (
              <div className="album-pl-popover" role="dialog" aria-label="Add album to playlist">
                <div className="output-popover-header">
                  <div className="output-popover-heading">
                    <div className="output-popover-title">Add to Playlist</div>
                    <div className="output-popover-sub">
                      {album.tracks.length} track{album.tracks.length === 1 ? '' : 's'}
                    </div>
                  </div>
                </div>
                <div className="album-pl-list">
                  {userPlaylists.length === 0 ? (
                    <div className="output-empty">No user playlists yet</div>
                  ) : (
                    userPlaylists.map((pl) => (
                      <button
                        key={pl.guid || pl.index}
                        type="button"
                        className="album-pl-row"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void handleAddToPlaylist(pl)}
                      >
                        <ListMusic
                          size={13}
                          strokeWidth={1.8}
                          className="album-pl-icon"
                          aria-hidden="true"
                        />
                        <span className="album-pl-name">{pl.name}</span>
                        <span className="album-pl-count">{pl.trackCount}</span>
                      </button>
                    ))
                  )}
                </div>
                <form
                  className="album-pl-create"
                  onSubmit={(e) => void handleCreatePlaylistWithAlbum(e)}
                >
                  <input
                    type="text"
                    value={newPlName}
                    onChange={(e) => setNewPlName(e.target.value)}
                    placeholder="New playlist name…"
                    aria-label="New playlist name"
                  />
                  <button
                    type="submit"
                    className="album-pl-create-btn"
                    disabled={!newPlName.trim()}
                    title="Create playlist and add album"
                    aria-label="Create playlist"
                  >
                    <Plus size={13} strokeWidth={2.2} />
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>

        <div ref={setScrollNode} className="album-page-scroll">
          <div className="album-page-inner">
            {/* Cinematic Editorial Album Hero (Fluid from Windowed to 4K F11) */}
            <header className="album-hero">
              <div
                className="album-hero-art-wrap is-clickable"
                role="button"
                tabIndex={0}
                aria-label={`Inspect full artwork for ${album.title}`}
                title="Click to inspect full artwork & booklet"
                onClick={() => setLightboxOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    setLightboxOpen(true);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  void showNativeContextMenu(album.tracks);
                }}
              >
                <CoverArt
                  src={albumCoverUrl}
                  alt={album.title}
                  className="album-hero-art"
                  iconSize={68}
                />
              </div>

              <div className="album-hero-meta">
                {eyebrowParts.length > 0 && (
                  <div className="album-hero-eyebrow">{eyebrowParts.join(' · ')}</div>
                )}

                <h1 className="album-hero-title">{album.title}</h1>

                <button
                  type="button"
                  className="album-hero-artist album-artist-link"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onNavigateToArtist?.(album.artist)}
                  title={`View all albums by ${album.artist}`}
                >
                  {album.artist}
                </button>

                <div className="album-hero-sub">
                  {(heroIsLossless || heroSpec) && (
                    <span
                      className={`album-quality-inline ${heroIsHiRes || resolvedAlbum.isDsd ? 'is-hires' : ''}`}
                    >
                      {heroIsLossless && (
                        <LosslessWaveGlyph className="album-lossless-wave" width={17} height={11} />
                      )}
                      {heroTier && <span className="album-quality-tier">{heroTier}</span>}
                      {heroTier && heroSpec && (
                        <span className="album-quality-sep" aria-hidden="true">
                          ·
                        </span>
                      )}
                      {heroSpec && <span className="album-quality-spec">{heroSpec}</span>}
                    </span>
                  )}
                  {(heroIsLossless || heroSpec) && (
                    <span className="album-hero-sep" aria-hidden="true">
                      ·
                    </span>
                  )}
                  <span className="album-hero-count">
                    {album.trackCount} {album.trackCount === 1 ? 'track' : 'tracks'}
                    {album.totalDuration > 0 ? ` · ${formatLongDuration(album.totalDuration)}` : ''}
                  </span>
                  {extraMeta?.dynamicRange && (
                    <span className="apple-meta-badge" title="Album Dynamic Range">
                      {extraMeta.dynamicRange}
                    </span>
                  )}
                  {extraMeta?.albumGain && (
                    <span className="apple-meta-badge" title="ReplayGain Album Gain">
                      RG {extraMeta.albumGain}
                    </span>
                  )}
                </div>

                <div className="album-hero-actions">
                  <button
                    type="button"
                    className="apple-white-play-pill"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void playAlbumTracks(album.tracks, 0)}
                  >
                    <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                    <span>Play</span>
                  </button>
                  <button
                    type="button"
                    className="liquid-circle-action"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleShuffleAlbum()}
                    title="Shuffle Album"
                    aria-label="Shuffle Album"
                  >
                    <Shuffle size={16} />
                  </button>
                  <button
                    type="button"
                    className="liquid-circle-action"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleQueueAlbum()}
                    title="Add to Queue"
                    aria-label="Add to Queue"
                  >
                    {justQueued ? <Check size={16} /> : <ListPlus size={16} />}
                  </button>
                </div>
              </div>
            </header>

            {/* Clean Matte Tracklist with 1-Click Hover Play, [E] Badges & Unified Lossless Wave */}
            <div className="album-tracklist">
              {groupedByDisc.map(([discNum, rows]) => (
                <div key={discNum} className="disc-group">
                  {album.discCount > 1 && <div className="album-disc-header">Disc {discNum}</div>}
                  {rows.map(({ track, flatIndex }) => {
                    const key = trackKey(track);
                    const isCurrent = currentKey === key;
                    const isExplicit = Boolean(extraMeta?.explicitByPath[key]);
                    const bps = extraMeta?.bitDepthByPath[key];
                    const trackEncoding =
                      extraMeta?.encodingByPath[key] ?? extraMeta?.encodingByPath[track.path];
                    const rating =
                      localRatings[key] !== undefined
                        ? localRatings[key]
                        : (extraMeta?.ratingByPath[key] ?? track.rating ?? 0);
                    const codecUpper = (track.codec || '').toUpperCase();
                    const isTrackDsd = isDsdCodec(codecUpper);
                    const isTrackLossless =
                      isLosslessCodec(codecUpper, trackEncoding) ||
                      (isTrackDsd && trackEncoding?.trim().toLowerCase() !== 'lossy');
                    const isTrackHiRes =
                      isTrackDsd || (isTrackLossless && track.sampleRate > 48000);
                    const rateLabel =
                      track.sampleRate > 0 ? formatSampleRate(track.sampleRate) : '';
                    const compactSpec = isTrackDsd
                      ? rateLabel || 'DSD'
                      : bps && rateLabel
                        ? `${bps}-bit/${rateLabel}`
                        : rateLabel || (bps ? `${bps}-bit` : codecUpper);
                    const fullSpecTooltip = [
                      codecUpper,
                      bps ? `${bps}-bit` : '',
                      rateLabel,
                      !isTrackLossless && track.bitrate > 0 ? `${track.bitrate} kbps` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <div
                        key={`${key}-${flatIndex}`}
                        className={`apple-track-row ${showRatings ? 'has-ratings-col' : ''} ${isCurrent ? 'is-current' : ''}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`Play ${track.title || track.path}`}
                        onDoubleClick={() => void playAlbumTracks(album.tracks, flatIndex)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            void playAlbumTracks(album.tracks, flatIndex);
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          void showNativeContextMenu([track]);
                        }}
                      >
                        <div className="apple-track-num">
                          {isCurrent && isPlaying ? (
                            <span className="eq-bars light" aria-label="Playing">
                              <i />
                              <i />
                              <i />
                            </span>
                          ) : (
                            <>
                              <span className="apple-track-idx">
                                {track.trackNumber || flatIndex + 1}
                              </span>
                              <button
                                type="button"
                                className="apple-track-play-btn"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void playAlbumTracks(album.tracks, flatIndex);
                                }}
                                title={`Play ${track.title || 'track'}`}
                                aria-label={`Play ${track.title || 'track'}`}
                              >
                                <Play size={13} fill="currentColor" style={{ marginLeft: 1 }} />
                              </button>
                            </>
                          )}
                        </div>

                        <div className="apple-track-main">
                          <div className="apple-track-title-line">
                            <span className="apple-track-title">{track.title || track.path}</span>
                            {isExplicit && (
                              <span className="explicit-badge" title="Explicit">
                                E
                              </span>
                            )}
                          </div>
                          {track.artist &&
                            track.artist.toLowerCase() !== album.artist.toLowerCase() && (
                              <div className="apple-track-artist">{track.artist}</div>
                            )}
                        </div>

                        {showRatings && (
                          <div className={`apple-track-stars ${rating > 0 ? 'has-rating' : ''}`}>
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                type="button"
                                className={`row-star-btn ${star <= rating ? 'is-filled' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleRateRow(track, star, rating);
                                }}
                                title={star === rating ? 'Clear rating' : `Rate ${star}★`}
                                aria-label={`Rate ${track.title} ${star} stars`}
                              >
                                <Star size={11} fill={star <= rating ? 'currentColor' : 'none'} />
                              </button>
                            ))}
                          </div>
                        )}

                        <div
                          className={`apple-track-spec ${isTrackHiRes ? 'is-hires' : ''}`}
                          title={fullSpecTooltip}
                        >
                          {isTrackLossless ? (
                            <>
                              <LosslessWaveGlyph
                                className="album-lossless-wave is-compact"
                                width={14}
                                height={10}
                              />
                              <span className="apple-track-spec-val">{compactSpec}</span>
                            </>
                          ) : (
                            <span className="apple-track-spec-val">
                              {[codecUpper, track.bitrate > 0 ? `${track.bitrate}k` : rateLabel]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          )}
                        </div>
                        <div className="apple-track-dur">{formatDuration(track.duration)}</div>

                        <button
                          type="button"
                          className="apple-track-more"
                          title="foobar2000 native menu (Convert, Properties…)"
                          aria-label={`Options for ${track.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void showNativeContextMenu([track]);
                          }}
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            {/* Clean Album Footer (Track Count & Duration, Optional Catalog & Copyright) */}
            <footer className="album-footer">
              <div>
                {album.trackCount} {album.trackCount === 1 ? 'song' : 'songs'},{' '}
                {formatLongDuration(album.totalDuration)}
              </div>
              {extraMeta?.catalogNumber && <div>Catalog {extraMeta.catalogNumber}</div>}
              {extraMeta?.copyrightLine && <div>{extraMeta.copyrightLine}</div>}
            </footer>
          </div>
        </div>

        {lightboxOpen && !isExiting && (
          <Suspense fallback={null}>
            <ArtworkLightbox
              isOpen={lightboxOpen && !isExiting}
              trackPath={album.coverTrackPath}
              absolutePath={album.tracks[0]?.absolutePath}
              initialCoverUrl={albumCoverUrl}
              albumTitle={album.title}
              artistName={album.artist}
              onClose={() => setLightboxOpen(false)}
            />
          </Suspense>
        )}
      </section>
    );
  },
);

AlbumDetailPanel.displayName = 'AlbumDetailPanel';
