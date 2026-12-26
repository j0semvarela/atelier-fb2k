import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Dices, Play } from 'lucide-react';
import type { AlbumGroup, DynamicPalette } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { AlbumCard } from '@/components/library/AlbumCard';
import { useArtwork } from '@/hooks/useArtwork';
import { artworkCache } from '@/services/artworkCache';
import {
  DEFAULT_PALETTE,
  extractPaletteFromUrl,
  getCachedPaletteForPath,
} from '@/utils/colorExtract';
import { formatTotalDuration, getAlbumQualityInfo } from '@/utils/format';
import { clamp } from '@/utils/math';
import { playAlbumTracks, showNativeContextMenu } from '@/services/fbActions';

interface LibraryHeroStageProps {
  heroAlbum: AlbumGroup;
  isHeroPlaying: boolean;
  canShuffleHero: boolean;
  recentAlbums: AlbumGroup[];
  showRecentShelf: boolean;
  cardWidth: number;
  cacheVersion: number;
  selectedAlbumId: string | null;
  playingAlbumKey: string | null;
  isPlaying: boolean;
  pureArt: boolean;
  onSelectAlbum: (album: AlbumGroup) => void;
  onShuffleHeroPick: () => void;
  onCardHoverStart?: (album: AlbumGroup) => void;
  onRailMouseLeave?: () => void;
  onHeroAmbientChange?: (ambient: HeroAmbientSnapshot | null) => void;
}

type SlotIndex = 0 | 1;
export type HeroSlotPhase = 'idle' | 'outgoing' | 'active';

export interface HeroBackdropSlot {
  key: string;
  gradient: string;
}

export interface HeroAmbientSnapshot {
  slots: readonly [HeroBackdropSlot | null, HeroBackdropSlot | null];
  phases: readonly [HeroSlotPhase, HeroSlotPhase];
  hasRecentShelf: boolean;
}

const CROSSFADE_CLEANUP_MS = 680;
const MAX_HERO_PALETTE_CACHE = 80;
const NOOP_HOVER = () => {};
const heroPaletteCache = new Map<string, DynamicPalette>();

function buildHeroPaletteKey(
  album: Pick<AlbumGroup, 'coverTrackPath' | 'coverTrackSubsong'>,
): string {
  const path = album.coverTrackPath;
  if (!path) return '';
  if (/\|subsong:\d+$/i.test(path)) return path;
  return album.coverTrackSubsong && album.coverTrackSubsong > 0
    ? `${path}|subsong:${album.coverTrackSubsong}`
    : path;
}

function storeHeroPalette(key: string, palette: DynamicPalette): void {
  if (!key) return;
  if (heroPaletteCache.has(key)) {
    heroPaletteCache.delete(key);
  } else if (heroPaletteCache.size >= MAX_HERO_PALETTE_CACHE) {
    const oldest = heroPaletteCache.keys().next().value;
    if (oldest !== undefined) heroPaletteCache.delete(oldest);
  }
  heroPaletteCache.set(key, palette);
}

function buildBackdropGradient(palette: DynamicPalette): string {
  return [
    `radial-gradient(ellipse 74% 88% at 18% 30%, ${palette.glow1} 0%, transparent 68%)`,
    `radial-gradient(ellipse 68% 76% at 78% 18%, ${palette.glow2} 0%, transparent 64%)`,
    `radial-gradient(ellipse 60% 70% at 48% 68%, ${palette.glow3} 0%, transparent 72%)`,
    `linear-gradient(180deg, ${palette.canvasTop} 0%, ${palette.canvasMid} 52%, transparent 100%)`,
  ].join(', ');
}

export const LibraryHeroStage: React.FC<LibraryHeroStageProps> = React.memo(
  ({
    heroAlbum,
    isHeroPlaying,
    canShuffleHero,
    recentAlbums,
    showRecentShelf,
    cardWidth,
    cacheVersion,
    selectedAlbumId,
    playingAlbumKey,
    isPlaying,
    pureArt,
    onSelectAlbum,
    onShuffleHeroPick,
    onCardHoverStart,
    onRailMouseLeave,
    onHeroAmbientChange,
  }) => {
    const recentRailRef = useRef<HTMLDivElement>(null);
    const leftArrowRef = useRef<HTMLButtonElement>(null);
    const rightArrowRef = useRef<HTMLButtonElement>(null);
    const railBoundsRef = useRef({ measured: false, maxScroll: 0 });
    const heroCoverUrl = useArtwork(heroAlbum.coverTrackPath, cacheVersion);
    const heroPaletteKey = buildHeroPaletteKey(heroAlbum);
    const heroCacheKey = `${heroPaletteKey}#v${cacheVersion}`;

    const [slots, setSlots] = useState<[HeroBackdropSlot | null, HeroBackdropSlot | null]>([
      null,
      null,
    ]);
    const [phases, setPhases] = useState<[HeroSlotPhase, HeroSlotPhase]>(['idle', 'idle']);

    const mountedRef = useRef(true);
    const seqRef = useRef(0);
    const activeSlotRef = useRef<SlotIndex | null>(null);
    const activeKeyRef = useRef<string | null>(null);
    const cleanupTimerRef = useRef<number | null>(null);
    const phasesRef = useRef<[HeroSlotPhase, HeroSlotPhase]>(['idle', 'idle']);

    const clearCleanupTimer = useCallback(() => {
      if (cleanupTimerRef.current !== null) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }
    }, []);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        clearCleanupTimer();
      };
    }, [clearCleanupTimer]);

    const commitBackdropPalette = useCallback(
      (key: string, palette: DynamicPalette) => {
        if (!mountedRef.current) return;
        if (activeKeyRef.current === key) return;

        const gradient = buildBackdropGradient(palette);
        const prevSlot = activeSlotRef.current;
        const nextSlot: SlotIndex = prevSlot === 0 ? 1 : 0;

        setSlots((prev) => {
          const next: [HeroBackdropSlot | null, HeroBackdropSlot | null] = [prev[0], prev[1]];
          next[nextSlot] = { key, gradient };
          return next;
        });

        activeSlotRef.current = nextSlot;
        activeKeyRef.current = key;

        const nextPhases: [HeroSlotPhase, HeroSlotPhase] =
          prevSlot === null
            ? nextSlot === 0
              ? ['active', 'idle']
              : ['idle', 'active']
            : nextSlot === 0
              ? ['active', 'outgoing']
              : ['outgoing', 'active'];

        phasesRef.current = nextPhases;
        setPhases(nextPhases);

        clearCleanupTimer();
        if (prevSlot !== null) {
          const outgoingSlot = prevSlot;
          cleanupTimerRef.current = window.setTimeout(() => {
            cleanupTimerRef.current = null;
            if (!mountedRef.current) return;
            const settled: [HeroSlotPhase, HeroSlotPhase] = [...phasesRef.current];
            if (settled[outgoingSlot] === 'outgoing') {
              settled[outgoingSlot] = 'idle';
              phasesRef.current = settled;
              setPhases(settled);
            }
          }, CROSSFADE_CLEANUP_MS);
        }
      },
      [clearCleanupTimer],
    );

    // Derive chromatic Hero backdrop strictly from heroAlbum (never hover),
    // retaining heroCoverUrl safely during async decode and dropping stale A->B resolves.
    useEffect(() => {
      const seq = ++seqRef.current;
      const releaseUrl = heroCoverUrl ? artworkCache.retainUrl(heroCoverUrl) : null;

      const cached =
        heroPaletteCache.get(heroCacheKey) ??
        getCachedPaletteForPath(heroPaletteKey) ??
        (heroAlbum.coverTrackSubsong === 0
          ? getCachedPaletteForPath(heroAlbum.coverTrackPath)
          : null);

      if (cached) {
        storeHeroPalette(heroCacheKey, cached);
        commitBackdropPalette(heroCacheKey, cached);
        return () => {
          releaseUrl?.();
        };
      }

      if (!heroCoverUrl) {
        commitBackdropPalette(`${heroCacheKey}#neutral`, DEFAULT_PALETTE);
        return () => {
          releaseUrl?.();
        };
      }

      let active = true;
      void extractPaletteFromUrl(heroCoverUrl, heroPaletteKey)
        .then((palette) => {
          if (!active || !mountedRef.current || seq !== seqRef.current) return;
          storeHeroPalette(heroCacheKey, palette);
          commitBackdropPalette(heroCacheKey, palette);
        })
        .catch(() => {
          if (!active || !mountedRef.current || seq !== seqRef.current) return;
          commitBackdropPalette(`${heroCacheKey}#neutral`, DEFAULT_PALETTE);
        });

      return () => {
        active = false;
        releaseUrl?.();
      };
    }, [
      heroCacheKey,
      heroPaletteKey,
      heroCoverUrl,
      heroAlbum.coverTrackPath,
      heroAlbum.coverTrackSubsong,
      commitBackdropPalette,
    ]);

    useEffect(() => {
      if (!onHeroAmbientChange) return;
      onHeroAmbientChange({
        slots,
        phases,
        hasRecentShelf: showRecentShelf,
      });
    }, [onHeroAmbientChange, slots, phases, showRecentShelf]);

    useEffect(() => {
      if (!onHeroAmbientChange) return;
      return () => {
        onHeroAmbientChange(null);
      };
    }, [onHeroAmbientChange]);

    const applyRailArrowState = useCallback((scrollLeft: number) => {
      const rail = recentRailRef.current;
      const leftBtn = leftArrowRef.current;
      const rightBtn = rightArrowRef.current;
      const { measured, maxScroll } = railBoundsRef.current;

      if (!measured) {
        if (rail) {
          if (rail.hasAttribute('data-fade-left')) rail.removeAttribute('data-fade-left');
          if (rail.hasAttribute('data-fade-right')) rail.removeAttribute('data-fade-right');
        }
        if (leftBtn && rightBtn) {
          leftBtn.removeAttribute('aria-disabled');
          rightBtn.removeAttribute('aria-disabled');
          leftBtn.dataset.canScroll = 'true';
          rightBtn.dataset.canScroll = 'true';
        }
        return;
      }

      const canScrollLeft = scrollLeft > 1;
      const canScrollRight = maxScroll - scrollLeft > 1;

      if (rail) {
        if (canScrollLeft) {
          if (rail.getAttribute('data-fade-left') !== 'true') {
            rail.setAttribute('data-fade-left', 'true');
          }
        } else if (rail.hasAttribute('data-fade-left')) {
          rail.removeAttribute('data-fade-left');
        }

        if (canScrollRight) {
          if (rail.getAttribute('data-fade-right') !== 'true') {
            rail.setAttribute('data-fade-right', 'true');
          }
        } else if (rail.hasAttribute('data-fade-right')) {
          rail.removeAttribute('data-fade-right');
        }
      }

      if (leftBtn && rightBtn) {
        leftBtn.setAttribute('aria-disabled', canScrollLeft ? 'false' : 'true');
        rightBtn.setAttribute('aria-disabled', canScrollRight ? 'false' : 'true');
        leftBtn.dataset.canScroll = canScrollLeft ? 'true' : 'false';
        rightBtn.dataset.canScroll = canScrollRight ? 'true' : 'false';
      }
    }, []);

    const measureRailAndSyncArrows = useCallback(() => {
      const rail = recentRailRef.current;
      if (!rail) return;
      const viewportW = rail.clientWidth;
      const contentW = rail.scrollWidth;
      railBoundsRef.current = {
        measured: viewportW > 0 && contentW > 0,
        maxScroll: Math.max(0, contentW - viewportW),
      };
      applyRailArrowState(rail.scrollLeft);
    }, [applyRailArrowState]);

    useEffect(() => {
      if (!showRecentShelf) return;
      const rail = recentRailRef.current;
      if (!rail) return;

      let rafId = 0;
      const cancelPendingRaf = () => {
        if (rafId !== 0) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      };

      const syncRailDirect = () => {
        cancelPendingRaf();
        measureRailAndSyncArrows();
      };

      syncRailDirect();

      const onRailScroll = () => {
        if (rafId !== 0) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          applyRailArrowState(rail.scrollLeft);
        });
      };
      rail.addEventListener('scroll', onRailScroll, { passive: true });

      const ro =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              syncRailDirect();
            })
          : null;
      ro?.observe(rail);

      return () => {
        cancelPendingRaf();
        rail.removeEventListener('scroll', onRailScroll);
        ro?.disconnect();
      };
    }, [
      showRecentShelf,
      recentAlbums.length,
      cardWidth,
      measureRailAndSyncArrows,
      applyRailArrowState,
    ]);

    const heroQuality = useMemo(() => {
      const info = getAlbumQualityInfo(heroAlbum);
      if (!info.tier && !info.spec) return null;
      return info;
    }, [heroAlbum]);

    const scrollRecentShelf = useCallback((dir: -1 | 1) => {
      const el = recentRailRef.current;
      if (!el) return;
      const step = Math.max(360, Math.round(el.clientWidth * 0.72));
      const prefersReduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollBy({ left: dir * step, behavior: prefersReduced ? 'auto' : 'smooth' });
    }, []);

    const shelfCardSize = clamp(Math.round(cardWidth * 0.92), 176, 220);
    const cardHoverHandler = onCardHoverStart ?? NOOP_HOVER;

    return (
      <div className="lib-hero-stage-shell">
        <div className="lib-hero-backdrop" aria-hidden="true">
          <div
            className="lib-hero-backdrop-layer"
            data-phase={phases[0]}
            data-key={slots[0]?.key ?? ''}
            style={slots[0] ? { backgroundImage: slots[0].gradient } : undefined}
          />
          <div
            className="lib-hero-backdrop-layer"
            data-phase={phases[1]}
            data-key={slots[1]?.key ?? ''}
            style={slots[1] ? { backgroundImage: slots[1].gradient } : undefined}
          />
          <div className="lib-hero-backdrop-scrim" />
        </div>

        <section className="lib-hero-stage" aria-label={`Featured album: ${heroAlbum.title}`}>
          <div className="lib-hero-inner">
            <div
              className="lib-hero-art-wrap"
              role="button"
              tabIndex={0}
              aria-label={`Open album ${heroAlbum.title}`}
              onClick={() => onSelectAlbum(heroAlbum)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectAlbum(heroAlbum);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                void showNativeContextMenu(heroAlbum.tracks);
              }}
              title={`Open ${heroAlbum.title}`}
            >
              <CoverArt
                src={heroCoverUrl}
                path={heroAlbum.coverTrackPath}
                cacheVersion={cacheVersion}
                alt={heroAlbum.title}
                className="lib-hero-art"
                iconSize={64}
              />
            </div>

            <div className="lib-hero-copy">
              <div className="lib-hero-eyebrow">
                <span className={isHeroPlaying ? 'is-live' : ''}>
                  {isHeroPlaying ? 'Now Playing' : 'Rediscover'}
                </span>
                {heroAlbum.year && (
                  <>
                    <span className="lib-hero-dot">·</span>
                    <span>{heroAlbum.year}</span>
                  </>
                )}
                {heroAlbum.genre && (
                  <>
                    <span className="lib-hero-dot">·</span>
                    <span>{heroAlbum.genre}</span>
                  </>
                )}
              </div>

              <h1 className="lib-hero-title" title={heroAlbum.title}>
                <button
                  type="button"
                  className="lib-hero-title-btn"
                  onClick={() => onSelectAlbum(heroAlbum)}
                >
                  {heroAlbum.title}
                </button>
              </h1>
              <div className="lib-hero-artist">{heroAlbum.artist}</div>

              <div className="lib-hero-meta-row">
                {heroQuality && (
                  <span className={`lib-hero-quality ${heroQuality.isHiRes ? 'is-hires' : ''}`}>
                    {heroQuality.isLossless && (
                      <LosslessWaveGlyph className="lib-hero-wave" width={17} height={11} />
                    )}
                    {heroQuality.tier && (
                      <span className="lib-hero-q-tier">{heroQuality.tier}</span>
                    )}
                    {heroQuality.tier && heroQuality.spec && (
                      <span className="lib-hero-dot">·</span>
                    )}
                    {heroQuality.spec && (
                      <span className="lib-hero-q-spec">{heroQuality.spec}</span>
                    )}
                  </span>
                )}
                <span className="lib-hero-tracks">
                  {heroAlbum.trackCount} {heroAlbum.trackCount === 1 ? 'track' : 'tracks'}
                  {heroAlbum.totalDuration > 0
                    ? ` · ${formatTotalDuration(heroAlbum.totalDuration)}`
                    : ''}
                </span>
              </div>

              <div className="lib-hero-actions">
                <button
                  type="button"
                  className="lib-hero-play-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void playAlbumTracks(heroAlbum.tracks, 0)}
                >
                  <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                  <span>Play</span>
                </button>
                <button
                  type="button"
                  className="lib-hero-secondary-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onSelectAlbum(heroAlbum)}
                >
                  <span>Open Album</span>
                </button>
                {canShuffleHero && (
                  <button
                    type="button"
                    className="lib-hero-dice-btn"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onShuffleHeroPick}
                    title="Show another album from your library"
                    aria-label="Show another album"
                  >
                    <Dices size={15} strokeWidth={1.7} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {showRecentShelf && (
          <section className="lib-recent-shelf" aria-label="Recently Added">
            <div className="lib-shelf-header">
              <h2 className="lib-shelf-title">Recently Added</h2>
              <div className="lib-shelf-arrows">
                <button
                  ref={leftArrowRef}
                  type="button"
                  className="lib-shelf-arrow"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => scrollRecentShelf(-1)}
                  aria-label="Scroll Recently Added left"
                >
                  <ChevronLeft size={16} strokeWidth={1.75} />
                </button>
                <button
                  ref={rightArrowRef}
                  type="button"
                  className="lib-shelf-arrow"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => scrollRecentShelf(1)}
                  aria-label="Scroll Recently Added right"
                >
                  <ChevronRight size={16} strokeWidth={1.75} />
                </button>
              </div>
            </div>

            <div ref={recentRailRef} className="lib-recent-rail" onMouseLeave={onRailMouseLeave}>
              {recentAlbums.map((album) => (
                <div
                  key={`recent-${album.id}`}
                  className="lib-recent-item"
                  style={{ width: shelfCardSize }}
                >
                  <AlbumCard
                    album={album}
                    cardWidth={shelfCardSize}
                    cacheVersion={cacheVersion}
                    isSelected={selectedAlbumId === album.id}
                    isCurrAlbum={playingAlbumKey === album.id}
                    isPlaying={isPlaying}
                    pureArt={pureArt}
                    onSelect={onSelectAlbum}
                    onHoverStart={cardHoverHandler}
                  />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  },
);

LibraryHeroStage.displayName = 'LibraryHeroStage';
