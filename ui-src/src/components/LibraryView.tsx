import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { AlertTriangle, FolderPlus, Music2, Play, RefreshCw, Shuffle } from 'lucide-react';
import type { AlbumGroup, AlbumSortMode, SidebarFilter, Track } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { AlbumCard } from '@/components/library/AlbumCard';
import { LibraryHeroStage, type HeroAmbientSnapshot } from '@/components/library/LibraryHeroStage';
import { LibrarySubbar, type LibraryDisplayMode } from '@/components/library/LibrarySubbar';
import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import { formatDuration, trackKey } from '@/utils/format';
import { shuffleCopy } from '@/utils/math';
import { usePersistedState } from '@/utils/storage';
import { createIdempotentLoader } from '@/utils/viewPreload';
import {
  openLibraryPreferences,
  playAlbumTracks,
  showNativeContextMenu,
} from '@/services/fbActions';
import { ALPHABET, getBucketLetter } from '@/utils/libraryQueries';

const loadAlbumShowcaseCarousel = createIdempotentLoader(() =>
  import('@/components/AlbumShowcaseCarousel').then((m) => ({
    default: m.AlbumShowcaseCarousel,
  })),
);
const AlbumShowcaseCarousel = lazy(loadAlbumShowcaseCarousel);

const LIB_VIEW_MODE_KEY = 'atelier.libraryViewMode';
const LIB_PURE_ART_KEY = 'atelier.libraryPureArt';
const sanitizeDisplayMode = (v: unknown): LibraryDisplayMode =>
  v === 'showcase' ? 'showcase' : 'grid';
const sanitizePureArt = (v: unknown): boolean => v === true || v === '1' || v === 1;

interface LibraryViewProps {
  albums: AlbumGroup[];
  encodingByPath?: ReadonlyMap<string, string>;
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
  error?: string | null;
  cacheVersion: number;
  onSelectAlbum: (album: AlbumGroup) => void;
  onPreloadAlbumDetail?: () => void;
  onReloadLibrary: () => void;
  heroAmbientStageRef?: React.RefObject<HTMLDivElement | null>;
  isHeroAmbientMounted?: boolean;
  onHeroAmbientChange?: (ambient: HeroAmbientSnapshot | null) => void;
}

const GRID_GAP = 28;
const GRID_PADDING = 40;

const FILTER_TYPE_LABELS: Record<SidebarFilter['type'], string> = {
  artist: 'Artist',
  genre: 'Genre',
  quality: 'Audio',
  samplerate: 'Sample Rate',
  codec: 'Codec',
  editions: 'Editions',
  recent: 'Library',
  favorites: 'Rated',
};

interface LibraryVirtualGridHandle {
  scrollToIndex: (index: number, options?: { align?: 'start' | 'center' | 'end' | 'auto' }) => void;
}

interface LibraryVirtualGridProps {
  rows: AlbumGroup[][];
  scrollElement: HTMLDivElement | null;
  gridOffsetTop: number;
  rowHeight: number;
  columns: number;
  cardWidth: number;
  rightPad: number;
  cacheVersion: number;
  selectedAlbumId: string | null;
  playingAlbumKey: string | null;
  isPlaying: boolean;
  pureArt: boolean;
  onSelectAlbum: (album: AlbumGroup) => void;
  onCardHoverStart: (album: AlbumGroup) => void;
  onMouseLeave: () => void;
  gridCanvasRef: React.RefObject<HTMLDivElement | null>;
  gridHandleRef: React.RefObject<LibraryVirtualGridHandle | null>;
}

const LibraryVirtualGrid: React.FC<LibraryVirtualGridProps> = React.memo(
  ({
    rows,
    scrollElement,
    gridOffsetTop,
    rowHeight,
    columns,
    cardWidth,
    rightPad,
    cacheVersion,
    selectedAlbumId,
    playingAlbumKey,
    isPlaying,
    pureArt,
    onSelectAlbum,
    onCardHoverStart,
    onMouseLeave,
    gridCanvasRef,
    gridHandleRef,
  }) => {
    const rowVirtualizer = useVirtualizer({
      count: rows.length,
      getScrollElement: () => scrollElement,
      estimateSize: () => rowHeight,
      scrollMargin: gridOffsetTop,
      overscan: 2,
    });

    useEffect(() => {
      rowVirtualizer.measure();
    }, [rowHeight, columns, gridOffsetTop, scrollElement, rowVirtualizer]);

    useImperativeHandle(
      gridHandleRef,
      () => ({
        scrollToIndex: (index, options) => {
          rowVirtualizer.scrollToIndex(index, options);
        },
      }),
      [rowVirtualizer],
    );

    return (
      <div
        ref={gridCanvasRef}
        className="album-grid-canvas"
        onMouseLeave={onMouseLeave}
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
                  pureArt={pureArt}
                  onSelect={onSelectAlbum}
                  onHoverStart={onCardHoverStart}
                />
              ))}
            </div>
          );
        })}
      </div>
    );
  },
);

LibraryVirtualGrid.displayName = 'LibraryVirtualGrid';

export const LibraryView: React.FC<LibraryViewProps> = React.memo(
  ({
    albums,
    encodingByPath,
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
    error = null,
    cacheVersion,
    onSelectAlbum,
    onPreloadAlbumDetail,
    onReloadLibrary,
    heroAmbientStageRef,
    isHeroAmbientMounted = false,
    onHeroAmbientChange,
  }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
    useSmoothWheelScroll(scrollEl);
    const gridHeaderRef = useRef<HTMLDivElement>(null);
    const gridCanvasRef = useRef<HTMLDivElement>(null);
    const gridHandleRef = useRef<LibraryVirtualGridHandle | null>(null);
    const jumpTimerRef = useRef<number | null>(null);
    const sessionSeedRef = useRef<number>(Math.random());

    const [containerWidth, setContainerWidth] = useState(960);
    const [gridOffsetTop, setGridOffsetTop] = useState(0);
    const [jumpIndicator, setJumpIndicator] = useState<string | null>(null);
    const [manualHeroId, setManualHeroId] = useState<string | null>(null);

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

    // Measure actual width before first paint to prevent a 1-frame flash at fallback 960px columns
    useLayoutEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const initialW = el.clientWidth;
      if (initialW > 0) {
        setContainerWidth((prev) => (prev === initialW ? prev : initialW));
      }
    }, []);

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
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
      ro?.observe(el);
      window.addEventListener('resize', update);
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        ro?.disconnect();
        window.removeEventListener('resize', update);
        if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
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

    const handleShuffleHeroPick = useCallback(() => {
      if (albums.length < 2) return;
      let pick = albums[Math.floor(Math.random() * albums.length)];
      for (let tries = 0; tries < 6 && pick.id === heroAlbum?.id; tries++) {
        pick = albums[Math.floor(Math.random() * albums.length)];
      }
      setManualHeroId(pick.id);
    }, [albums, heroAlbum?.id]);

    const handleCardHoverStart = useCallback((_album: AlbumGroup) => {}, []);

    const handleGridMouseLeave = useCallback(() => {}, []);

    const showAlphaBar =
      (sortMode === 'album-asc' || sortMode === 'artist-asc') &&
      albums.length >= 16 &&
      !trimmedSearch;

    const rightPad = showAlphaBar ? GRID_PADDING + 18 : GRID_PADDING;
    const usableWidth = Math.max(240, containerWidth - GRID_PADDING - rightPad);
    const minCols = usableWidth < 520 ? 2 : 3;
    const columns = Math.max(
      minCols,
      Math.round((usableWidth + GRID_GAP) / (coverSize + GRID_GAP)),
    );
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
    const hasArtistHero = Boolean(artistHeroInfo);
    const hasAlbums = albums.length > 0;
    const heroAlbumId = heroAlbum?.id ?? null;

    useEffect(() => {
      if (!onHeroAmbientChange) return;
      if (!showEditorialHero || !heroAlbum) {
        onHeroAmbientChange(null);
      }
    }, [onHeroAmbientChange, showEditorialHero, heroAlbum]);

    const applyHeroAmbientScroll = useCallback(
      (scrollTop: number) => {
        const stageEl = heroAmbientStageRef?.current;
        if (!stageEl) return;
        const range = showRecentShelf ? 540 : 360;
        const clampedY = Math.min(Math.max(0, scrollTop), range);
        const nextOpacity = Math.max(0, 1 - clampedY / range);
        stageEl.style.transform = `translate3d(0, ${-clampedY}px, 0)`;
        stageEl.style.opacity = nextOpacity.toFixed(3);
      },
      [heroAmbientStageRef, showRecentShelf],
    );

    const heroAmbientRafRef = useRef(0);

    const cancelHeroAmbientRaf = useCallback(() => {
      if (heroAmbientRafRef.current !== 0) {
        cancelAnimationFrame(heroAmbientRafRef.current);
        heroAmbientRafRef.current = 0;
      }
    }, []);

    useLayoutEffect(() => {
      if (!scrollEl || !showEditorialHero || !isHeroAmbientMounted) return;
      cancelHeroAmbientRaf();
      applyHeroAmbientScroll(scrollEl.scrollTop);
    }, [
      scrollEl,
      showEditorialHero,
      isHeroAmbientMounted,
      applyHeroAmbientScroll,
      cancelHeroAmbientRaf,
    ]);

    useEffect(() => {
      if (!scrollEl || !heroAmbientStageRef || !showEditorialHero) return;
      const targetEl = scrollEl;
      const onLibraryScroll = () => {
        if (heroAmbientRafRef.current !== 0) return;
        heroAmbientRafRef.current = requestAnimationFrame(() => {
          heroAmbientRafRef.current = 0;
          applyHeroAmbientScroll(targetEl.scrollTop);
        });
      };
      targetEl.addEventListener('scroll', onLibraryScroll, { passive: true });
      return () => {
        targetEl.removeEventListener('scroll', onLibraryScroll);
        cancelHeroAmbientRaf();
      };
    }, [
      scrollEl,
      heroAmbientStageRef,
      showEditorialHero,
      applyHeroAmbientScroll,
      cancelHeroAmbientRaf,
    ]);

    const syncGridOffsetTop = useCallback(() => {
      const top = gridCanvasRef.current?.offsetTop ?? 0;
      setGridOffsetTop((prev) => (prev === top ? prev : top));
    }, []);

    // Measure vertical offset of the virtualized grid canvas inside .library-scroll
    useLayoutEffect(() => {
      syncGridOffsetTop();
    }, [
      syncGridOffsetTop,
      containerWidth,
      showEditorialHero,
      showRecentShelf,
      heroAlbumId,
      recentAlbums.length,
      hasArtistHero,
      hasAlbums,
      matchingTracks.length,
      pureArt,
      isShowcaseActive,
    ]);

    // Observe dynamic height changes in the pre-grid header (hero title wrap, fonts, artist banner)
    useEffect(() => {
      if (isShowcaseActive || !hasAlbums || typeof ResizeObserver === 'undefined') return;
      const headerEl = gridHeaderRef.current;
      if (!headerEl) return;

      let rafId: number | null = null;
      const onHeaderResize = () => {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          syncGridOffsetTop();
        });
      };

      const ro = new ResizeObserver(onHeaderResize);
      ro.observe(headerEl);
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        ro.disconnect();
      };
    }, [isShowcaseActive, hasAlbums, syncGridOffsetTop]);

    const jumpToLetter = (letter: string) => {
      const targetRow = letterToRow.get(letter);
      if (targetRow === undefined) return;
      gridHandleRef.current?.scrollToIndex(targetRow, { align: 'start' });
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

    const filterTypeLabel = activeFilter ? (FILTER_TYPE_LABELS[activeFilter.type] ?? 'Audio') : '';

    const handleShuffleArtist = async () => {
      if (!artistHeroInfo) return;
      await playAlbumTracks(shuffleCopy(artistHeroInfo.allTracks), 0);
    };

    const subbarSharedProps = useMemo(
      () => ({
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
      }),
      [
        subbarTitle,
        albums.length,
        totalTracks,
        trimmedSearch,
        activeFilter,
        filterTypeLabel,
        onClearFilter,
        sortMode,
        onSortModeChange,
        displayMode,
        isShowcaseActive,
        setDisplayMode,
        coverSize,
        onCoverSizeChange,
        pureArt,
        handleTogglePureArt,
        isReloading,
        onReloadLibrary,
      ],
    );

    const handleContainerIntent = useCallback(
      (event: React.SyntheticEvent<HTMLDivElement>) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('.view-options-trigger, .view-opt-seg-btn')) {
          void loadAlbumShowcaseCarousel();
        }
        if (
          onPreloadAlbumDetail &&
          target.closest(
            '.album-card, .lib-hero-art-wrap, .lib-hero-title-btn, .lib-hero-secondary-btn, .showcase-sleeve',
          )
        ) {
          onPreloadAlbumDetail();
        }
      },
      [onPreloadAlbumDetail],
    );

    return (
      <div
        ref={containerRef}
        className={`library-container ${isShowcaseActive ? 'is-showcase-mode' : ''} ${showEditorialHero ? 'has-editorial-hero' : ''}`}
        onMouseOver={handleContainerIntent}
        onFocus={handleContainerIntent}
      >
        {/* Top subbar only when Hero is NOT shown (Search / Filter / Showcase / Empty) */}
        {!showEditorialHero && <LibrarySubbar {...subbarSharedProps} inline={false} />}

        {isLoading ? (
          <div className="empty-state">
            <RefreshCw size={28} className="spin-icon muted-icon" />
            <h3>Loading media library…</h3>
            <p>Indexing albums and tracks from foobar2000</p>
          </div>
        ) : error && albums.length === 0 ? (
          <div className="empty-state" role="alert">
            <div className="error-boundary-icon">
              <AlertTriangle size={20} />
            </div>
            <h3>Unable to load media library</h3>
            <p>{error}</p>
            <div className="empty-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={onReloadLibrary}
                disabled={isReloading}
              >
                <RefreshCw size={15} className={isReloading ? 'spin-icon' : ''} />
                <span>Retry</span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void openLibraryPreferences()}
              >
                <FolderPlus size={15} />
                <span>Configure Music Folder</span>
              </button>
            </div>
          </div>
        ) : albums.length === 0 && !trimmedSearch && !activeFilter ? (
          <div className="empty-state">
            <div className="empty-icon-wrap">
              <Music2 size={32} />
            </div>
            <h3>
              {libraryEnabled ? 'Your music library is empty' : 'Media Library not configured'}
            </h3>
            <p>
              Add your music folder in foobar2000 Preferences → Media Library, then click Reload
              Library to populate the cover grid.
            </p>
            <div className="empty-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() => void openLibraryPreferences()}
              >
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
          <Suspense fallback={null}>
            <AlbumShowcaseCarousel
              albums={albums}
              encodingByPath={encodingByPath}
              sortMode={sortMode}
              playingAlbumKey={playingAlbumKey}
              isPlaying={isPlaying}
              cacheVersion={cacheVersion}
              onSelectAlbum={onSelectAlbum}
            />
          </Suspense>
        ) : (
          <div
            className="library-body-wrap"
            style={{ '--lib-right-pad': `${rightPad}px` } as React.CSSProperties}
          >
            <div ref={setScrollEl} className="library-scroll">
              <div ref={gridHeaderRef} className="library-grid-header">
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
                    pureArt={pureArt}
                    onSelectAlbum={onSelectAlbum}
                    onShuffleHeroPick={handleShuffleHeroPick}
                    onCardHoverStart={handleCardHoverStart}
                    onRailMouseLeave={handleGridMouseLeave}
                    onHeroAmbientChange={onHeroAmbientChange}
                  />
                )}

                {showEditorialHero && <LibrarySubbar {...subbarSharedProps} inline />}

                {error && albums.length > 0 && (
                  <div className="library-error-banner" role="alert">
                    <AlertTriangle
                      size={14}
                      className="library-error-banner-icon"
                      aria-hidden="true"
                    />
                    <span className="library-error-banner-text">
                      Library load incomplete — {error}
                    </span>
                    <button
                      type="button"
                      className="library-error-banner-btn"
                      onClick={onReloadLibrary}
                      disabled={isReloading}
                    >
                      <RefreshCw size={12} className={isReloading ? 'spin-icon' : ''} />
                      <span>Retry</span>
                    </button>
                  </div>
                )}

                {artistHeroInfo && (
                  <section
                    className="artist-hero-banner"
                    aria-label={`Artist: ${artistHeroInfo.name}`}
                  >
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
                            role="button"
                            tabIndex={0}
                            aria-label={`Play ${track.title} by ${track.artist}`}
                            onDoubleClick={() => void playAlbumTracks(matchingTracks, idx)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                e.stopPropagation();
                                void playAlbumTracks(matchingTracks, idx);
                              }
                            }}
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
                            <span className="search-track-dur">
                              {formatDuration(track.duration)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
              </div>

              {albums.length === 0 ? (
                <div className="empty-state compact">
                  <h3>No matching albums</h3>
                  <p>No albums matched the current filter.</p>
                </div>
              ) : (
                <LibraryVirtualGrid
                  rows={rows}
                  scrollElement={scrollEl}
                  gridOffsetTop={gridOffsetTop}
                  rowHeight={rowHeight}
                  columns={columns}
                  cardWidth={cardWidth}
                  rightPad={rightPad}
                  cacheVersion={cacheVersion}
                  selectedAlbumId={selectedAlbumId}
                  playingAlbumKey={playingAlbumKey}
                  isPlaying={isPlaying}
                  pureArt={pureArt}
                  onSelectAlbum={onSelectAlbum}
                  onCardHoverStart={handleCardHoverStart}
                  onMouseLeave={handleGridMouseLeave}
                  gridCanvasRef={gridCanvasRef}
                  gridHandleRef={gridHandleRef}
                />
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
  },
);

LibraryView.displayName = 'LibraryView';
