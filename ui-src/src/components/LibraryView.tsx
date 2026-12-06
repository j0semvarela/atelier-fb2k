import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { FolderPlus, Music2, Play, RefreshCw, Shuffle } from 'lucide-react';
import type { AlbumGroup, AlbumSortMode, SidebarFilter, Track } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { AlbumShowcaseCarousel } from '@/components/AlbumShowcaseCarousel';
import { AlbumCard } from '@/components/library/AlbumCard';
import { LibraryHeroStage } from '@/components/library/LibraryHeroStage';
import { LibrarySubbar, type LibraryDisplayMode } from '@/components/library/LibrarySubbar';
import { useArtwork } from '@/hooks/useArtwork';
import { formatDuration, trackKey } from '@/utils/format';
import { shuffleCopy } from '@/utils/math';
import { usePersistedState } from '@/utils/storage';
import { openLibraryPreferences, playAlbumTracks, showNativeContextMenu } from '@/services/fbActions';
import { ALPHABET, getBucketLetter } from '@/utils/libraryQueries';

const LIB_VIEW_MODE_KEY = 'atelier.libraryViewMode';
const LIB_PURE_ART_KEY = 'atelier.libraryPureArt';
const sanitizeDisplayMode = (v: unknown): LibraryDisplayMode => (v === 'showcase' ? 'showcase' : 'grid');
const sanitizePureArt = (v: unknown): boolean => v === true || v === '1' || v === 1;

interface LibraryViewProps {
  albums: AlbumGroup[];
  recentAlbums?: AlbumGroup[];
  totalTracks: number;
  matchingTracks: Track[];
  searchQuery: string;
  activeFilter: SidebarFilter | null;
  onClearFilter: () => void;
  sortMode: AlbumSortMode;
  onSortModeChange: (mode: AlbumSortMode) => void;
  coverSize: number;
  onCoverSizeChange: (size: number) => void;
  selectedAlbumId: string | null;
  playingAlbumKey: string | null;
  currentTrack: Track | null;
  isPlaying: boolean;
  isLoading: boolean;
  isReloading: boolean;
  libraryEnabled: boolean;
  cacheVersion: number;
  onSelectAlbum: (album: AlbumGroup) => void;
  onReloadLibrary: () => void;
}

const GRID_GAP = 28;
const GRID_PADDING = 40;

export const LibraryView: React.FC<LibraryViewProps> = React.memo(({
  albums,
  recentAlbums = [],
  totalTracks,
  matchingTracks,
  searchQuery,
  activeFilter,
  onClearFilter,
  sortMode,
  onSortModeChange,
  coverSize,
  onCoverSizeChange,
  selectedAlbumId,
  playingAlbumKey,
  currentTrack,
  isPlaying,
  isLoading,
  isReloading,
  libraryEnabled,
  cacheVersion,
  onSelectAlbum,
  onReloadLibrary,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridCanvasRef = useRef<HTMLDivElement>(null);
  const jumpTimerRef = useRef<number | null>(null);
  const spotlightTimerRef = useRef<number | null>(null);
  const hoverClearTimerRef = useRef<number | null>(null);
  const sessionSeedRef = useRef<number>(Math.random());

  const [containerWidth, setContainerWidth] = useState(960);
  const [gridOffsetTop, setGridOffsetTop] = useState(0);
  const [jumpIndicator, setJumpIndicator] = useState<string | null>(null);
  const [manualHeroId, setManualHeroId] = useState<string | null>(null);
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const [spotlightAlbum, setSpotlightAlbum] = useState<AlbumGroup | null>(null);
  const [spotlightLayer, setSpotlightLayer] = useState<{ prev: string | null; curr: string | null }>({
    prev: null,
    curr: null,
  });

  const [displayMode, setDisplayMode] = usePersistedState<LibraryDisplayMode>(
    LIB_VIEW_MODE_KEY,
    'grid',
    sanitizeDisplayMode,
  );
  const [pureArt, setPureArt] = usePersistedState<boolean>(
    LIB_PURE_ART_KEY,
    false,
    sanitizePureArt,
  );

  // Reset manual hero pick whenever a new track starts playing so the Hero tracks live playback
  useEffect(() => {
    if (playingAlbumKey) {
      setManualHeroId(null);
    }
  }, [playingAlbumKey]);

  const handleTogglePureArt = useCallback(() => setPureArt((prev) => !prev), [setPureArt]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let rafId: number | null = null;
    const update = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const w = el.clientWidth;
        if (w > 0) {
          setContainerWidth((prev) => (prev === w ? prev : w));
        }
      });
    };
    const initialW = el.clientWidth;
    if (initialW > 0) setContainerWidth(initialW);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', update);
      if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
      if (spotlightTimerRef.current !== null) window.clearTimeout(spotlightTimerRef.current);
      if (hoverClearTimerRef.current !== null) window.clearTimeout(hoverClearTimerRef.current);
    };
  }, []);

  const currentKey = currentTrack ? trackKey(currentTrack) : null;
  const trimmedSearch = searchQuery.trim();
  const isShowcaseActive = displayMode === 'showcase' && !trimmedSearch;
  const showEditorialHero =
    !isShowcaseActive && !trimmedSearch && !activeFilter && albums.length > 0;

  // Pick Cinematic Hero Album: manual dice pick > currently playing album > session curated Rediscover pick
  const heroAlbum = useMemo<AlbumGroup | null>(() => {
    if (!showEditorialHero || albums.length === 0) return null;
    if (manualHeroId) {
      const found = albums.find((a) => a.id === manualHeroId);
      if (found) return found;
    }
    if (playingAlbumKey) {
      const playing = albums.find((a) => a.id === playingAlbumKey);
      if (playing) return playing;
    }
    const idx = Math.floor(sessionSeedRef.current * albums.length) % albums.length;
    return albums[idx] ?? albums[0];
  }, [showEditorialHero, albums, manualHeroId, playingAlbumKey]);

  const isHeroPlaying = Boolean(heroAlbum && playingAlbumKey === heroAlbum.id);
  const spotlightCoverUrl = useArtwork(spotlightAlbum?.coverTrackPath, cacheVersion);

  // Dual-layer Spotlight crossfade: keep previous cover visible underneath while the next melts in seamlessly
  useEffect(() => {
    if (!spotlightCoverUrl) return;
    setSpotlightLayer((s) => {
      if (s.curr === spotlightCoverUrl) return s;
      return { prev: s.curr, curr: spotlightCoverUrl };
    });
  }, [spotlightCoverUrl]);

  const handleShuffleHeroPick = useCallback(() => {
    if (albums.length < 2) return;
    let pick = albums[Math.floor(Math.random() * albums.length)];
    for (let tries = 0; tries < 6 && pick.id === heroAlbum?.id; tries++) {
      pick = albums[Math.floor(Math.random() * albums.length)];
    }
    setManualHeroId(pick.id);
  }, [albums, heroAlbum?.id]);

  const handleCardHoverStart = useCallback((album: AlbumGroup) => {
    if (hoverClearTimerRef.current !== null) {
      window.clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
    setHoveredCardId(album.id);
    if (spotlightTimerRef.current !== null) window.clearTimeout(spotlightTimerRef.current);
    spotlightTimerRef.current = window.setTimeout(() => {
      spotlightTimerRef.current = null;
      setSpotlightAlbum(album);
    }, 55);
  }, []);

  const handleCardHoverEnd = useCallback((albumId: string) => {
    if (hoverClearTimerRef.current !== null) window.clearTimeout(hoverClearTimerRef.current);
    hoverClearTimerRef.current = window.setTimeout(() => {
      hoverClearTimerRef.current = null;
      setHoveredCardId((prev) => (prev === albumId ? null : prev));
    }, 60);
  }, []);

  const handleGridMouseLeave = useCallback(() => {
    if (hoverClearTimerRef.current !== null) {
      window.clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
    setHoveredCardId(null);
    if (spotlightTimerRef.current !== null) {
      window.clearTimeout(spotlightTimerRef.current);
      spotlightTimerRef.current = null;
    }
    setSpotlightAlbum(null);
  }, []);

  const showAlphaBar =
    (sortMode === 'album-asc' || sortMode === 'artist-asc') &&
    albums.length >= 16 &&
    !trimmedSearch;

  const rightPad = showAlphaBar ? GRID_PADDING + 18 : GRID_PADDING;
  const usableWidth = Math.max(240, containerWidth - GRID_PADDING - rightPad);
  const minCols = usableWidth < 520 ? 2 : 3;
  const columns = Math.max(minCols, Math.round((usableWidth + GRID_GAP) / (coverSize + GRID_GAP)));
  const cardWidth = Math.floor((usableWidth - GRID_GAP * (columns - 1)) / columns);
  const cardMetaHeight = pureArt ? 4 : 52;
  const rowHeight = cardWidth + cardMetaHeight + GRID_GAP;

  const rows = useMemo(() => {
    const out: AlbumGroup[][] = [];
    for (let i = 0; i < albums.length; i += columns) {
      out.push(albums.slice(i, i + columns));
    }
    return out;
  }, [albums, columns]);

  const letterToRow = useMemo(() => {
    const map = new Map<string, number>();
    if (!showAlphaBar) return map;
    for (let i = 0; i < albums.length; i++) {
      const keyStr = sortMode === 'artist-asc' ? albums[i].artist : albums[i].title;
      const letter = getBucketLetter(keyStr);
      if (!map.has(letter)) {
        map.set(letter, Math.floor(i / columns));
      }
    }
    return map;
  }, [albums, columns, showAlphaBar, sortMode]);

  const artistHeroInfo = useMemo(() => {
    if (activeFilter?.type !== 'artist' || albums.length === 0 || trimmedSearch) return null;
    let trackCount = 0;
    let hiResCount = 0;
    const allTracks: Track[] = [];
    for (let i = 0; i < albums.length; i++) {
      trackCount += albums[i].trackCount;
      if (albums[i].isHiRes) hiResCount++;
      allTracks.push(...albums[i].tracks);
    }
    return {
      name: activeFilter.label,
      coverPath: albums[0].coverTrackPath,
      albumCount: albums.length,
      trackCount,
      hiResCount,
      allTracks,
    };
  }, [activeFilter, albums, trimmedSearch]);

  const showRecentShelf = showEditorialHero && recentAlbums.length >= 4;

  // Measure vertical offset of the virtualized grid canvas inside .library-scroll
  useLayoutEffect(() => {
    const top = gridCanvasRef.current?.offsetTop ?? 0;
    setGridOffsetTop((prev) => (prev === top ? prev : top));
  }, [
    containerWidth,
    showEditorialHero,
    showRecentShelf,
    Boolean(artistHeroInfo),
    matchingTracks.length,
    pureArt,
    isShowcaseActive,
  ]);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    scrollMargin: gridOffsetTop,
    overscan: 2,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [rowHeight, columns, gridOffsetTop, rowVirtualizer]);

  const jumpToLetter = (letter: string) => {
    const targetRow = letterToRow.get(letter);
    if (targetRow === undefined) return;
    rowVirtualizer.scrollToIndex(targetRow, { align: 'start' });
    setJumpIndicator(letter);
    if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
    jumpTimerRef.current = window.setTimeout(() => {
      jumpTimerRef.current = null;
      setJumpIndicator(null);
    }, 650);
  };

  const subbarTitle = trimmedSearch
    ? `Results for “${trimmedSearch}”`
    : activeFilter
      ? activeFilter.label
      : showRecentShelf
        ? 'All Albums'
        : 'Albums';

  const filterTypeLabel = activeFilter
    ? activeFilter.type === 'artist'
      ? 'Artist'
      : activeFilter.type === 'genre'
        ? 'Genre'
        : activeFilter.type === 'samplerate'
          ? 'Sample Rate'
          : activeFilter.type === 'codec'
            ? 'Codec'
            : activeFilter.type === 'editions'
              ? 'Editions'
              : activeFilter.type === 'recent'
                ? 'Library'
                : activeFilter.type === 'favorites'
                  ? 'Rated'
                  : 'Audio'
    : '';

  const handleShuffleArtist = async () => {
    if (!artistHeroInfo) return;
    await playAlbumTracks(shuffleCopy(artistHeroInfo.allTracks), 0);
  };

  const subbarSharedProps = {
    title: subbarTitle,
    albumCount: albums.length,
    totalTracks,
    trimmedSearch,
    activeFilter,
    filterTypeLabel,
    onClearFilter,
    sortMode,
    onSortModeChange,
    displayMode,
    isShowcaseActive,
    onDisplayModeChange: setDisplayMode,
    coverSize,
    onCoverSizeChange,
    pureArt,
    onTogglePureArt: handleTogglePureArt,
    isReloading,
    onReloadLibrary,
  };

  return (
    <div
      ref={containerRef}
      className={`library-container ${isShowcaseActive ? 'is-showcase-mode' : ''} ${showEditorialHero ? 'has-editorial-hero' : ''}`}
    >
      {/* Live Dual-Layer Interactive Spotlight Atmosphere */}
      {!isShowcaseActive && (
        <div
          className={`library-spotlight-wash ${Boolean(spotlightAlbum && spotlightLayer.curr) ? 'is-active' : ''}`}
          aria-hidden="true"
        >
          {spotlightLayer.prev && (
            <img
              src={spotlightLayer.prev}
              alt=""
              className="library-spotlight-img is-prev"
              decoding="async"
            />
          )}
          {spotlightLayer.curr && (
            <img
              key={spotlightLayer.curr}
              src={spotlightLayer.curr}
              alt=""
              className="library-spotlight-img is-curr"
              decoding="async"
            />
          )}
        </div>
      )}

      {/* Top subbar only when Hero is NOT shown (Search / Filter / Showcase / Empty) */}
      {!showEditorialHero && <LibrarySubbar {...subbarSharedProps} inline={false} />}

      {isLoading ? (
        <div className="empty-state">
          <RefreshCw size={28} className="spin-icon muted-icon" />
          <h3>Loading media library…</h3>
          <p>Indexing albums and tracks from foobar2000</p>
        </div>
      ) : albums.length === 0 && !trimmedSearch && !activeFilter ? (
        <div className="empty-state">
          <div className="empty-icon-wrap">
            <Music2 size={32} />
          </div>
          <h3>{libraryEnabled ? 'Your music library is empty' : 'Media Library not configured'}</h3>
          <p>
            Add your music folder in foobar2000 Preferences → Media Library, then click Reload
            Library to populate the cover grid.
          </p>
          <div className="empty-actions">
            <button type="button" className="btn-primary" onClick={() => void openLibraryPreferences()}>
              <FolderPlus size={15} />
              <span>Configure Music Folder</span>
            </button>
            <button type="button" className="btn-secondary" onClick={onReloadLibrary}>
              <RefreshCw size={15} />
              <span>Reload Library</span>
            </button>
          </div>
        </div>
      ) : isShowcaseActive ? (
        <AlbumShowcaseCarousel
          albums={albums}
          sortMode={sortMode}
          playingAlbumKey={playingAlbumKey}
          isPlaying={isPlaying}
          cacheVersion={cacheVersion}
          onSelectAlbum={onSelectAlbum}
        />
      ) : (
        <div className="library-body-wrap">
          <div ref={scrollRef} className="library-scroll">
            {showEditorialHero && heroAlbum && (
              <LibraryHeroStage
                heroAlbum={heroAlbum}
                isHeroPlaying={isHeroPlaying}
                canShuffleHero={albums.length > 1}
                recentAlbums={recentAlbums}
                showRecentShelf={showRecentShelf}
                cardWidth={cardWidth}
                cacheVersion={cacheVersion}
                selectedAlbumId={selectedAlbumId}
                playingAlbumKey={playingAlbumKey}
                isPlaying={isPlaying}
                hoveredCardId={hoveredCardId}
                pureArt={pureArt}
                onSelectAlbum={onSelectAlbum}
                onShuffleHeroPick={handleShuffleHeroPick}
                onCardHoverStart={handleCardHoverStart}
                onCardHoverEnd={handleCardHoverEnd}
                onRailMouseLeave={handleGridMouseLeave}
              />
            )}

            {showEditorialHero && <LibrarySubbar {...subbarSharedProps} inline />}

            {artistHeroInfo && (
              <section className="artist-hero-banner" aria-label={`Artist: ${artistHeroInfo.name}`}>
                <CoverArt
                  path={artistHeroInfo.coverPath}
                  cacheVersion={cacheVersion}
                  alt={artistHeroInfo.name}
                  className="artist-hero-avatar"
                  iconSize={36}
                />
                <div className="artist-hero-copy">
                  <div className="artist-hero-kicker">Artist Discography</div>
                  <h1 className="artist-hero-name">{artistHeroInfo.name}</h1>
                  <div className="artist-hero-stats">
                    <span>
                      {artistHeroInfo.albumCount}{' '}
                      {artistHeroInfo.albumCount === 1 ? 'album' : 'albums'} ·{' '}
                      {artistHeroInfo.trackCount} tracks
                    </span>
                  </div>
                </div>
                <div className="artist-hero-actions">
                  <button
                    type="button"
                    className="apple-white-play-pill"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void playAlbumTracks(artistHeroInfo.allTracks, 0)}
                  >
                    <Play size={14} fill="currentColor" />
                    <span>Play</span>
                  </button>
                  <button
                    type="button"
                    className="liquid-circle-action"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleShuffleArtist()}
                    title={`Shuffle ${artistHeroInfo.name}`}
                    aria-label={`Shuffle ${artistHeroInfo.name}`}
                  >
                    <Shuffle size={15} />
                  </button>
                </div>
              </section>
            )}

            {trimmedSearch && matchingTracks.length > 0 && (
              <section className="search-tracks-section">
                <div className="section-heading">
                  <span>Matching Tracks</span>
                  <span className="section-pill">{matchingTracks.length}</span>
                </div>
                <div className="search-tracks-list">
                  {matchingTracks.slice(0, 12).map((track, idx) => {
                    const isCurr = currentKey === trackKey(track);
                    return (
                      <div
                        key={`${trackKey(track)}-${idx}`}
                        className={`search-track-row ${isCurr ? 'is-current' : ''}`}
                        onDoubleClick={() => void playAlbumTracks(matchingTracks, idx)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          void showNativeContextMenu([track]);
                        }}
                      >
                        <CoverArt
                          path={track.path}
                          cacheVersion={cacheVersion}
                          alt={track.album || track.title}
                          className="search-track-thumb"
                          iconSize={15}
                        />
                        <div className="search-track-meta">
                          <div className="search-track-title">{track.title}</div>
                          <div className="search-track-sub">
                            {track.artist} · {track.album}
                          </div>
                        </div>
                        <span className="search-track-codec">{track.codec?.toUpperCase()}</span>
                        <span className="search-track-dur">{formatDuration(track.duration)}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {albums.length === 0 ? (
              <div className="empty-state compact">
                <h3>No matching albums</h3>
                <p>No albums matched the current filter.</p>
              </div>
            ) : (
              <div
                ref={gridCanvasRef}
                className={`album-grid-canvas ${hoveredCardId ? 'has-spotlight' : ''}`}
                onMouseLeave={handleGridMouseLeave}
                style={{
                  height: `${rowVirtualizer.getTotalSize() + 18}px`,
                  position: 'relative',
                }}
              >
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const rowAlbums = rows[vRow.index];
                  const topY = vRow.start - rowVirtualizer.options.scrollMargin + 12;
                  return (
                    <div
                      key={vRow.key}
                      className="album-grid-row"
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: `${GRID_PADDING}px`,
                        right: `${rightPad}px`,
                        height: `${vRow.size}px`,
                        transform: `translate3d(0, ${topY}px, 0)`,
                        gridTemplateColumns: `repeat(${columns}, ${cardWidth}px)`,
                        gap: `${GRID_GAP}px`,
                      }}
                    >
                      {rowAlbums.map((album) => (
                        <AlbumCard
                          key={album.id}
                          album={album}
                          cardWidth={cardWidth}
                          cacheVersion={cacheVersion}
                          isSelected={selectedAlbumId === album.id}
                          isCurrAlbum={playingAlbumKey === album.id}
                          isPlaying={isPlaying}
                          isHovered={hoveredCardId === album.id}
                          isDimmed={hoveredCardId !== null && hoveredCardId !== album.id}
                          pureArt={pureArt}
                          onSelect={onSelectAlbum}
                          onHoverStart={handleCardHoverStart}
                          onHoverEnd={handleCardHoverEnd}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {showAlphaBar && (
            <nav className="alpha-jump-bar" aria-label="Jump to letter">
              {ALPHABET.map((letter) => {
                const enabled = letterToRow.has(letter);
                return (
                  <button
                    key={letter}
                    type="button"
                    disabled={!enabled}
                    className={`alpha-jump-btn ${enabled ? '' : 'is-disabled'}`}
                    onClick={() => jumpToLetter(letter)}
                    title={enabled ? `Jump to ${letter}` : undefined}
                  >
                    {letter}
                  </button>
                );
              })}
            </nav>
          )}

          {jumpIndicator && (
            <div className="alpha-jump-hud" aria-hidden="true">
              {jumpIndicator}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

LibraryView.displayName = 'LibraryView';
