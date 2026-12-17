import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Disc3, Play, Shuffle } from 'lucide-react';
import type { AlbumGroup, AlbumSortMode } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { useArtwork } from '@/hooks/useArtwork';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';
import {
  formatTotalDuration,
  getAlbumQualityInfo,
  isDsdCodec,
  isLosslessCodec,
  trackKey,
} from '@/utils/format';
import { ALPHABET, getBucketLetter } from '@/utils/libraryQueries';
import { clamp, clamp01, shuffleCopy } from '@/utils/math';
import { playAlbumTracks, showNativeContextMenu } from '@/services/fbActions';

interface AlbumShowcaseCarouselProps {
  albums: AlbumGroup[];
  encodingByPath?: ReadonlyMap<string, string>;
  sortMode: AlbumSortMode;
  playingAlbumKey: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onSelectAlbum: (album: AlbumGroup) => void;
}

const VISIBLE_RADIUS = 5;

export const AlbumShowcaseCarousel: React.FC<AlbumShowcaseCarouselProps> = React.memo(
  ({
    albums,
    encodingByPath,
    sortMode,
    playingAlbumKey,
    isPlaying,
    cacheVersion,
    onSelectAlbum,
  }) => {
    const stageRef = useRef<HTMLDivElement>(null);
    const scrubTrackRef = useRef<HTMLDivElement>(null);
    const wheelAccumRef = useRef(0);
    const wheelResetTimerRef = useRef<number | null>(null);
    const [stageSize, setStageSize] = useState({ w: 1120, h: 720 });
    const [isScrubbing, setIsScrubbing] = useState(false);

    const [activeIndex, setActiveIndex] = useState<number>(() => {
      if (playingAlbumKey) {
        const idx = albums.findIndex((a) => a.id === playingAlbumKey);
        if (idx >= 0) return idx;
      }
      return 0;
    });

    // Preserve focused album identity across sort changes, or safely clamp when filtered
    const prevAlbumsRef = useRef(albums);
    const focusedIdRef = useRef<string | null>(albums[activeIndex]?.id ?? null);
    if (prevAlbumsRef.current === albums && albums[activeIndex]) {
      focusedIdRef.current = albums[activeIndex].id;
    }

    useEffect(() => {
      if (prevAlbumsRef.current === albums) return;
      prevAlbumsRef.current = albums;
      if (albums.length === 0) {
        focusedIdRef.current = null;
        setActiveIndex(0);
        return;
      }
      const prevId = focusedIdRef.current;
      if (prevId) {
        const preservedIdx = albums.findIndex((a) => a.id === prevId);
        if (preservedIdx >= 0) {
          setActiveIndex(preservedIdx);
          return;
        }
      }
      setActiveIndex((prev) => Math.max(0, Math.min(albums.length - 1, prev)));
    }, [albums]);

    // Track full stage dimensions for fluid windowed -> 4K fullscreen 3D spacing
    useEffect(() => {
      const el = stageRef.current;
      if (!el) return;
      const update = () => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          setStageSize({ w: rect.width, h: rect.height });
        }
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    const focusedAlbum = albums[activeIndex] ?? null;
    const resolvedFocusedAlbum = useMemo(() => {
      if (!focusedAlbum || !encodingByPath || encodingByPath.size === 0) return focusedAlbum;
      const coverKey = trackKey({
        path: focusedAlbum.coverTrackPath,
        subsong: focusedAlbum.coverTrackSubsong,
      });
      const coverEnc = encodingByPath.get(coverKey);
      let matched = false;
      let losslessCount = 0;
      let lossyCount = 0;
      let dsdCount = 0;
      for (let i = 0; i < focusedAlbum.tracks.length; i++) {
        const tr = focusedAlbum.tracks[i];
        const trEnc = encodingByPath.get(trackKey(tr)) ?? (i === 0 ? coverEnc : undefined);
        if (trEnc !== undefined) matched = true;
        const trDsd = isDsdCodec(tr.codec);
        const trLossless = isLosslessCodec(tr.codec, trEnc ?? coverEnc);
        if (trDsd) dsdCount++;
        if (trLossless) losslessCount++;
        else lossyCount++;
      }
      if (!matched || focusedAlbum.tracks.length === 0) return focusedAlbum;
      const nextIsLossless = losslessCount === focusedAlbum.tracks.length;
      const nextIsMixedQuality = losslessCount > 0 && lossyCount > 0;
      const nextIsDsd = nextIsLossless && dsdCount === focusedAlbum.tracks.length;
      const nextIsHiRes =
        nextIsLossless &&
        (nextIsDsd || (focusedAlbum.isHiRes && focusedAlbum.maxSampleRate > 48000));
      return {
        ...focusedAlbum,
        isLossless: nextIsLossless,
        isMixedQuality: nextIsMixedQuality,
        isDsd: nextIsDsd,
        isHiRes: nextIsHiRes,
      };
    }, [focusedAlbum, encodingByPath]);
    const focusedCoverUrl = useArtwork(focusedAlbum?.coverTrackPath, cacheVersion);
    const focusedThumbUrl = useAmbientThumbUrl(focusedCoverUrl);

    // Smooth dark-cinema crossfade ambient backdrop keyed by focused album pre-blurred thumb
    const [bgPair, setBgPair] = useState<{
      curr: string | null;
      prev: string | null;
      epoch: number;
    }>({ curr: null, prev: null, epoch: 0 });

    useEffect(() => {
      if (!focusedCoverUrl) {
        setBgPair((p) => (p.curr === null ? p : { curr: null, prev: p.curr, epoch: p.epoch + 1 }));
        return;
      }
      if (!focusedThumbUrl) return;
      setBgPair((p) => {
        if (p.curr === focusedThumbUrl) return p;
        return { curr: focusedThumbUrl, prev: p.curr, epoch: p.epoch + 1 };
      });
    }, [focusedCoverUrl, focusedThumbUrl]);

    const stepBy = useCallback(
      (delta: number) => {
        if (albums.length <= 1) return;
        setActiveIndex((prev) => Math.max(0, Math.min(albums.length - 1, prev + delta)));
      },
      [albums.length],
    );

    // Keyboard navigation while Showcase is visible
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        const targetEl = e.target instanceof Element ? e.target : null;
        if (
          target?.tagName === 'INPUT' ||
          target?.tagName === 'TEXTAREA' ||
          target?.tagName === 'SELECT' ||
          target?.isContentEditable ||
          targetEl?.closest('.showcase-scrub-track') ||
          document.querySelector('[role="dialog"][aria-modal="true"]')
        ) {
          return;
        }
        const el = stageRef.current;
        if (!el || el.offsetParent === null) return;

        if (!e.ctrlKey && !e.altKey && !e.metaKey) {
          const isNavKey =
            e.key === 'ArrowRight' ||
            e.key === 'ArrowLeft' ||
            e.key === 'PageDown' ||
            e.key === 'PageUp' ||
            e.key === 'Home' ||
            e.key === 'End';
          if (
            isNavKey &&
            targetEl?.closest('[role="slider"], [role="listbox"], [role="menu"], [role="dialog"]')
          ) {
            return;
          }
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            e.stopImmediatePropagation();
            stepBy(1);
            return;
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            e.stopImmediatePropagation();
            stepBy(-1);
            return;
          }
          if (e.key === 'PageDown') {
            e.preventDefault();
            e.stopImmediatePropagation();
            stepBy(10);
            return;
          }
          if (e.key === 'PageUp') {
            e.preventDefault();
            e.stopImmediatePropagation();
            stepBy(-10);
            return;
          }
          if (e.key === 'Home') {
            e.preventDefault();
            e.stopImmediatePropagation();
            setActiveIndex(0);
            return;
          }
          if (e.key === 'End' && albums.length > 0) {
            e.preventDefault();
            e.stopImmediatePropagation();
            setActiveIndex(albums.length - 1);
            return;
          }
          if (e.key === 'Enter' && focusedAlbum) {
            if (
              targetEl?.closest(
                'button, a[href], [role="button"], [role="option"], [role="menuitem"], [role="tab"], [role="radio"], [role="switch"]',
              )
            ) {
              return;
            }
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.shiftKey) {
              void playAlbumTracks(focusedAlbum.tracks, 0);
            } else {
              onSelectAlbum(focusedAlbum);
            }
          }
        }
      };

      window.addEventListener('keydown', onKeyDown, true);
      return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [albums.length, focusedAlbum, onSelectAlbum, stepBy]);

    // Smooth wheel / trackpad horizontal or vertical glide (non-passive native listener prevents console warnings)
    useEffect(() => {
      const el = stageRef.current;
      if (!el) return;
      const onWheel = (e: WheelEvent) => {
        const primaryDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(primaryDelta) < 2) return;
        e.preventDefault();

        wheelAccumRef.current += primaryDelta;
        const threshold = 58;
        if (Math.abs(wheelAccumRef.current) >= threshold) {
          const steps = Math.trunc(wheelAccumRef.current / threshold);
          wheelAccumRef.current -= steps * threshold;
          stepBy(steps);
        }

        if (wheelResetTimerRef.current !== null) window.clearTimeout(wheelResetTimerRef.current);
        wheelResetTimerRef.current = window.setTimeout(() => {
          wheelAccumRef.current = 0;
          wheelResetTimerRef.current = null;
        }, 180);
      };
      el.addEventListener('wheel', onWheel, { passive: false });
      return () => {
        el.removeEventListener('wheel', onWheel);
        if (wheelResetTimerRef.current !== null) window.clearTimeout(wheelResetTimerRef.current);
      };
    }, [stepBy]);

    // Pointer-capture drag scrubbing across the entire catalog
    const updateIndexFromClientX = useCallback(
      (clientX: number) => {
        const el = scrubTrackRef.current;
        if (!el || albums.length <= 1) return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0) return;
        const ratio = clamp01((clientX - rect.left) / rect.width);
        const nextIdx = Math.round(ratio * (albums.length - 1));
        setActiveIndex((prev) => (prev === nextIdx ? prev : nextIdx));
      },
      [albums.length],
    );

    const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || albums.length <= 1) return;
      e.preventDefault();
      if (typeof e.currentTarget.setPointerCapture === 'function') {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      setIsScrubbing(true);
      updateIndexFromClientX(e.clientX);
    };

    const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isScrubbing) return;
      updateIndexFromClientX(e.clientX);
    };

    const handleScrubPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isScrubbing) return;
      if (
        typeof e.currentTarget.hasPointerCapture === 'function' &&
        e.currentTarget.hasPointerCapture(e.pointerId)
      ) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setIsScrubbing(false);
    };

    const handleScrubLostPointerCapture = () => {
      setIsScrubbing(false);
    };

    const handleScrubKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (albums.length <= 1) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        stepBy(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        stepBy(-1);
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        e.stopPropagation();
        stepBy(10);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        e.stopPropagation();
        stepBy(-10);
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(albums.length - 1);
      }
    };

    // Map A–Z jump letters when sorted alphabetically
    const showAlphaStrip =
      (sortMode === 'artist-asc' || sortMode === 'album-asc') && albums.length >= 12;

    const letterToIndex = useMemo(() => {
      const map = new Map<string, number>();
      if (!showAlphaStrip) return map;
      for (let i = 0; i < albums.length; i++) {
        const keyStr = sortMode === 'artist-asc' ? albums[i].artist : albums[i].title;
        const letter = getBucketLetter(keyStr);
        if (!map.has(letter)) map.set(letter, i);
      }
      return map;
    }, [albums, showAlphaStrip, sortMode]);

    const activeLetter = useMemo(() => {
      if (!showAlphaStrip || !focusedAlbum) return '';
      return getBucketLetter(sortMode === 'artist-asc' ? focusedAlbum.artist : focusedAlbum.title);
    }, [focusedAlbum, showAlphaStrip, sortMode]);

    const handleShuffleFocused = async () => {
      if (!focusedAlbum) return;
      await playAlbumTracks(shuffleCopy(focusedAlbum.tracks), 0);
    };

    if (albums.length === 0 || !focusedAlbum) {
      return (
        <div className="empty-state compact">
          <Disc3 size={28} className="muted-icon" />
          <h3>No albums to showcase</h3>
          <p>Clear your filter or search query to browse your collection.</p>
        </div>
      );
    }

    // Responsive gallery geometry scaling cleanly from compact windowed to 1440p/4K fullscreen
    const availH = Math.max(240, stageSize.h - 330);
    const coverPx = Math.round(clamp(Math.min(availH * 0.72, stageSize.w * 0.28), 188, 410));
    const firstSpread = coverPx * 0.78;
    const extraSpread = coverPx * 0.31;

    const startIdx = Math.max(0, activeIndex - VISIBLE_RADIUS);
    const endIdx = Math.min(albums.length - 1, activeIndex + VISIBLE_RADIUS);
    const visibleItems: Array<{ album: AlbumGroup; index: number; offset: number }> = [];
    for (let i = startIdx; i <= endIdx; i++) {
      visibleItems.push({ album: albums[i], index: i, offset: i - activeIndex });
    }

    const eyebrowParts = [focusedAlbum.genre, focusedAlbum.year, focusedAlbum.editionLabel].filter(
      Boolean,
    );

    const {
      isLossless,
      isHiRes,
      tier: qualityTier,
      spec: qualitySpec,
    } = getAlbumQualityInfo(resolvedFocusedAlbum ?? focusedAlbum);
    const durationText =
      focusedAlbum.totalDuration > 0 ? formatTotalDuration(focusedAlbum.totalDuration) : '';

    const progressPct = albums.length > 1 ? (activeIndex / (albums.length - 1)) * 100 : 100;

    return (
      <div ref={stageRef} className={`showcase-stage ${isScrubbing ? 'is-scrubbing' : ''}`}>
        {/* Full-Bleed Dark-Cinema Blurred Backdrop extending to y = 0 behind Titlebar & Subbar */}
        <div className="showcase-backdrop" aria-hidden="true">
          {bgPair.prev && (
            <img src={bgPair.prev} alt="" className="showcase-bg-img is-prev" decoding="async" />
          )}
          {bgPair.curr && (
            <img
              key={`sc-bg-${bgPair.epoch}`}
              src={bgPair.curr}
              alt=""
              className="showcase-bg-img is-curr"
              decoding="async"
            />
          )}
          <div className="showcase-bg-scrim" />
          <div className="showcase-bg-grain" />
        </div>

        {/* 3D Perspective Cover Flow Deck */}
        <div className="showcase-deck" style={{ minHeight: `${coverPx + 24}px` }}>
          <button
            type="button"
            className="showcase-nav-arrow is-left"
            disabled={activeIndex === 0}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => stepBy(-1)}
            aria-label="Previous album"
          >
            <ChevronLeft size={20} strokeWidth={1.75} />
          </button>

          <div className="showcase-perspective">
            {visibleItems.map(({ album, index, offset }) => {
              const abs = Math.abs(offset);
              const sign = offset < 0 ? -1 : 1;
              const isCenter = offset === 0;
              const translateX = isCenter ? 0 : sign * (firstSpread + (abs - 1) * extraSpread);
              const translateZ = isCenter ? 68 : -64 - abs * 38;
              const rotateY = isCenter ? 0 : -sign * Math.min(56, 42 + (abs - 1) * 3.5);
              const scale = isCenter ? 1 : Math.max(0.54, 0.82 - (abs - 1) * 0.065);
              const opacity = isCenter ? 1 : Math.max(0.08, 0.86 - (abs - 1) * 0.19);
              const zIndex = 30 - abs;
              const isCurrPlaying = playingAlbumKey === album.id && isPlaying;

              return (
                <div
                  key={album.id}
                  className={`showcase-sleeve ${isCenter ? 'is-center' : ''}`}
                  role="button"
                  tabIndex={isCenter ? 0 : -1}
                  aria-label={isCenter ? `Open ${album.title}` : `Focus ${album.title}`}
                  style={{
                    width: `${coverPx}px`,
                    height: `${coverPx}px`,
                    zIndex,
                    opacity,
                    transform: `translate3d(${translateX.toFixed(1)}px, 0, ${translateZ}px) rotateY(${rotateY}deg) scale(${scale.toFixed(3)})`,
                  }}
                  onClick={() => {
                    if (isCenter) {
                      onSelectAlbum(album);
                    } else {
                      setActiveIndex(index);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      if (isCenter) {
                        onSelectAlbum(album);
                      } else {
                        setActiveIndex(index);
                      }
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    void showNativeContextMenu(album.tracks);
                  }}
                  title={isCenter ? `Open ${album.title}` : album.title}
                >
                  {isCenter && focusedThumbUrl && (
                    <img
                      src={focusedThumbUrl}
                      alt=""
                      aria-hidden="true"
                      className="showcase-center-glow"
                      decoding="async"
                    />
                  )}
                  <div className="showcase-sleeve-frame">
                    <CoverArt
                      path={album.coverTrackPath}
                      cacheVersion={cacheVersion}
                      alt={album.title}
                      className="showcase-sleeve-cover"
                      iconSize={Math.round(coverPx * 0.24)}
                    />
                    {isCurrPlaying && (
                      <div className="album-playing-pill" aria-label="Now playing">
                        <span className="eq-bars">
                          <i />
                          <i />
                          <i />
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="showcase-nav-arrow is-right"
            disabled={activeIndex >= albums.length - 1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => stepBy(1)}
            aria-label="Next album"
          >
            <ChevronRight size={20} strokeWidth={1.75} />
          </button>
        </div>

        {/* Focused Editorial Album Plaque */}
        <div className="showcase-plaque">
          {eyebrowParts.length > 0 && (
            <div className="showcase-plaque-eyebrow">{eyebrowParts.join(' · ')}</div>
          )}

          <h3 className="showcase-plaque-title" title={focusedAlbum.title}>
            <button
              type="button"
              className="showcase-plaque-title-btn"
              onClick={() => onSelectAlbum(focusedAlbum)}
            >
              {focusedAlbum.title}
            </button>
          </h3>

          <div className="showcase-plaque-artist" title={focusedAlbum.artist}>
            {focusedAlbum.artist}
          </div>

          <div className="showcase-plaque-sub">
            {(isLossless || qualitySpec || qualityTier) && (
              <span className={`showcase-quality ${isHiRes ? 'is-hires' : ''}`}>
                {isLossless && (
                  <LosslessWaveGlyph className="showcase-lossless-wave" width={16} height={10} />
                )}
                {qualityTier && <span className="showcase-quality-tier">{qualityTier}</span>}
                {qualityTier && qualitySpec && (
                  <span className="showcase-dot" aria-hidden="true">
                    ·
                  </span>
                )}
                {qualitySpec && <span className="showcase-quality-spec">{qualitySpec}</span>}
              </span>
            )}
            {(isLossless || qualitySpec || qualityTier) && (
              <span className="showcase-dot" aria-hidden="true">
                ·
              </span>
            )}
            <span>
              {focusedAlbum.tracks.length} {focusedAlbum.tracks.length === 1 ? 'track' : 'tracks'}
              {durationText ? ` · ${durationText}` : ''}
            </span>
          </div>

          <div className="showcase-plaque-actions">
            <button
              type="button"
              className="showcase-play-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void playAlbumTracks(focusedAlbum.tracks, 0)}
            >
              <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
              <span>Play</span>
            </button>
            <button
              type="button"
              className="showcase-ghost-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onSelectAlbum(focusedAlbum)}
            >
              Open Album
            </button>
            <button
              type="button"
              className="showcase-icon-action"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void handleShuffleFocused()}
              title="Shuffle album"
              aria-label="Shuffle album"
            >
              <Shuffle size={15} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Tactile Drag Scrubber & Instant A–Z Jump Strip */}
        <div className="showcase-nav-footer">
          <div className="showcase-scrubber-row">
            <span className="showcase-counter">
              {activeIndex + 1} / {albums.length}
            </span>
            <div
              ref={scrubTrackRef}
              className={`showcase-scrub-track ${isScrubbing ? 'is-dragging' : ''}`}
              role="slider"
              tabIndex={0}
              aria-label="Browse albums"
              aria-valuemin={1}
              aria-valuemax={albums.length}
              aria-valuenow={activeIndex + 1}
              aria-valuetext={`${focusedAlbum.title} (${activeIndex + 1} of ${albums.length})`}
              onPointerDown={handleScrubPointerDown}
              onPointerMove={handleScrubPointerMove}
              onPointerUp={handleScrubPointerUp}
              onPointerCancel={handleScrubPointerUp}
              onLostPointerCapture={handleScrubLostPointerCapture}
              onKeyDown={handleScrubKeyDown}
              title="Click or drag to glide across your library"
            >
              <div className="showcase-scrub-fill" style={{ width: `${progressPct.toFixed(2)}%` }}>
                <span className="showcase-scrub-thumb" aria-hidden="true" />
              </div>
            </div>
          </div>

          {showAlphaStrip && (
            <nav className="showcase-alpha-row" aria-label="Jump to letter">
              {ALPHABET.map((letter) => {
                const targetIdx = letterToIndex.get(letter);
                const enabled = targetIdx !== undefined;
                const isCurr = enabled && letter === activeLetter;
                return (
                  <button
                    key={letter}
                    type="button"
                    disabled={!enabled}
                    className={`showcase-alpha-btn ${isCurr ? 'is-active' : ''} ${enabled ? '' : 'is-disabled'}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      if (targetIdx !== undefined) setActiveIndex(targetIdx);
                    }}
                  >
                    {letter}
                  </button>
                );
              })}
            </nav>
          )}
        </div>
      </div>
    );
  },
);

AlbumShowcaseCarousel.displayName = 'AlbumShowcaseCarousel';
