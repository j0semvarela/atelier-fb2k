import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import type { AlbumGroup } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { useArtwork } from '@/hooks/useArtwork';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';
import { playAlbumTracks, showNativeContextMenu } from '@/services/fbActions';

export interface AlbumCardProps {
  album: AlbumGroup;
  cardWidth: number;
  cacheVersion: number;
  isSelected: boolean;
  isCurrAlbum: boolean;
  isPlaying: boolean;
  pureArt: boolean;
  onSelect: (album: AlbumGroup) => void;
  onHoverStart: (album: AlbumGroup) => void;
}

const HOVER_INTENT_DELAY_MS = 100;

const pendingHoverCancelers = new Set<() => void>();
let scrollListenerAttached = false;

function detachGlobalScrollListener(): void {
  if (!scrollListenerAttached || typeof document === 'undefined') return;
  document.removeEventListener('scroll', handleGlobalScroll, { capture: true });
  scrollListenerAttached = false;
}

function handleGlobalScroll(): void {
  if (pendingHoverCancelers.size === 0) return;
  const cancelers = Array.from(pendingHoverCancelers);
  pendingHoverCancelers.clear();
  detachGlobalScrollListener();
  for (let i = 0; i < cancelers.length; i++) {
    cancelers[i]();
  }
}

function attachGlobalScrollListener(): void {
  if (scrollListenerAttached || typeof document === 'undefined') return;
  document.addEventListener('scroll', handleGlobalScroll, { capture: true, passive: true });
  scrollListenerAttached = true;
}

function registerPendingHover(cancel: () => void): void {
  pendingHoverCancelers.add(cancel);
  attachGlobalScrollListener();
}

function unregisterPendingHover(cancel: () => void): void {
  pendingHoverCancelers.delete(cancel);
  if (pendingHoverCancelers.size === 0) {
    detachGlobalScrollListener();
  }
}

export const AlbumCard: React.FC<AlbumCardProps> = React.memo(
  ({
    album,
    cardWidth,
    cacheVersion,
    isSelected,
    isCurrAlbum,
    isPlaying,
    pureArt,
    onSelect,
    onHoverStart,
  }) => {
    const [hovered, setHovered] = useState(false);
    const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hoveredRef = useRef(false);
    const cancelPendingRef = useRef<(() => void) | null>(null);
    const albumRef = useRef(album);
    const onHoverStartRef = useRef(onHoverStart);

    useEffect(() => {
      albumRef.current = album;
      onHoverStartRef.current = onHoverStart;
    }, [album, onHoverStart]);

    const clearPendingHover = useCallback(() => {
      if (hoverTimerRef.current !== null) {
        clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      if (cancelPendingRef.current !== null) {
        const cancelFn = cancelPendingRef.current;
        cancelPendingRef.current = null;
        unregisterPendingHover(cancelFn);
      }
    }, []);

    useEffect(() => {
      return () => {
        clearPendingHover();
      };
    }, [clearPendingHover]);

    const scheduleHoverIntent = useCallback(() => {
      if (hoveredRef.current) return;
      clearPendingHover();
      const cancelFn = () => {
        if (hoverTimerRef.current !== null) {
          clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = null;
        }
        cancelPendingRef.current = null;
        unregisterPendingHover(cancelFn);
      };
      cancelPendingRef.current = cancelFn;
      registerPendingHover(cancelFn);
      hoverTimerRef.current = setTimeout(() => {
        hoverTimerRef.current = null;
        cancelPendingRef.current = null;
        unregisterPendingHover(cancelFn);
        hoveredRef.current = true;
        setHovered(true);
        onHoverStartRef.current(albumRef.current);
      }, HOVER_INTENT_DELAY_MS);
    }, [clearPendingHover]);

    // Only fetch cached cover URL for under-glow on this single hovered sleeve (0 re-renders on siblings)
    const rawGlowUrl = useArtwork(hovered ? album.coverTrackPath : undefined, cacheVersion);
    const glowUrl = useAmbientThumbUrl(rawGlowUrl);

    return (
      <article
        className={`album-card ${isSelected ? 'is-selected' : ''} ${isCurrAlbum ? 'is-playing' : ''} ${hovered ? 'is-spotlight' : ''} ${pureArt ? 'is-pure-art' : ''}`}
        style={{ width: cardWidth }}
        role="button"
        tabIndex={0}
        aria-label={`Open album ${album.title} by ${album.artist}`}
        onClick={() => onSelect(album)}
        onDoubleClick={() => void playAlbumTracks(album.tracks, 0)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            onSelect(album);
          }
        }}
        onMouseEnter={scheduleHoverIntent}
        onMouseLeave={() => {
          clearPendingHover();
          if (hoveredRef.current) {
            hoveredRef.current = false;
            setHovered(false);
          }
        }}
        onPointerDown={clearPendingHover}
        onContextMenu={(e) => {
          e.preventDefault();
          void showNativeContextMenu(album.tracks);
        }}
      >
        <div className="album-card-art-wrap" style={{ width: cardWidth, height: cardWidth }}>
          {glowUrl && (
            <img src={glowUrl} alt="" className="album-card-under-glow" aria-hidden="true" />
          )}
          <CoverArt
            path={album.coverTrackPath}
            cacheVersion={cacheVersion}
            alt={album.title}
            className="album-card-cover"
            iconSize={Math.round(cardWidth * 0.24)}
          />
          {pureArt && (
            <div className="album-card-pure-overlay" aria-hidden={!hovered}>
              <div className="album-card-pure-title">{album.title}</div>
              <div className="album-card-pure-artist">{album.artist}</div>
            </div>
          )}
          <button
            type="button"
            className="album-card-play"
            title={`Play ${album.title}`}
            aria-label={`Play ${album.title}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              void playAlbumTracks(album.tracks, 0);
            }}
          >
            <Play size={16} fill="currentColor" style={{ marginLeft: 1 }} />
          </button>
          {album.editionLabel && (
            <span className="album-edition-badge" title={`Edition / Master: ${album.editionLabel}`}>
              {album.editionLabel}
            </span>
          )}
          {isCurrAlbum && isPlaying && (
            <div className="album-playing-pill" aria-label="Now playing">
              <span className="eq-bars">
                <i />
                <i />
                <i />
              </span>
            </div>
          )}
        </div>
        {!pureArt && (
          <div className="album-card-meta">
            <div className="album-card-title" title={album.title}>
              {album.title}
            </div>
            <div className="album-card-sub" title={album.artist}>
              <span className="album-card-artist">{album.artist}</span>
            </div>
          </div>
        )}
      </article>
    );
  },
);

AlbumCard.displayName = 'AlbumCard';
