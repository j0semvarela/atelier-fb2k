import React, { useCallback, useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight, Dices, Play } from 'lucide-react';
import type { AlbumGroup } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { AlbumCard } from '@/components/library/AlbumCard';
import { useArtwork } from '@/hooks/useArtwork';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';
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
  onCardHoverStart: (album: AlbumGroup) => void;
  onRailMouseLeave: () => void;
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
  }) => {
    const recentRailRef = useRef<HTMLDivElement>(null);
    const heroCoverUrl = useArtwork(heroAlbum.coverTrackPath, cacheVersion);
    const heroBackdropThumbUrl = useAmbientThumbUrl(heroCoverUrl);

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

    return (
      <>
        <section className="lib-hero-stage" aria-label={`Featured album: ${heroAlbum.title}`}>
          {heroBackdropThumbUrl && (
            <div className="lib-hero-backdrop" aria-hidden="true">
              <img
                src={heroBackdropThumbUrl}
                alt=""
                className="lib-hero-backdrop-img"
                decoding="async"
              />
              <div className="lib-hero-backdrop-scrim" />
            </div>
          )}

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
              {heroBackdropThumbUrl && (
                <img
                  src={heroBackdropThumbUrl}
                  alt=""
                  className="lib-hero-art-glow"
                  aria-hidden="true"
                />
              )}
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
                  type="button"
                  className="lib-shelf-arrow"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => scrollRecentShelf(-1)}
                  aria-label="Scroll Recently Added left"
                >
                  <ChevronLeft size={16} strokeWidth={1.75} />
                </button>
                <button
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
                    onHoverStart={onCardHoverStart}
                  />
                </div>
              ))}
            </div>
          </section>
        )}
      </>
    );
  },
);

LibraryHeroStage.displayName = 'LibraryHeroStage';
