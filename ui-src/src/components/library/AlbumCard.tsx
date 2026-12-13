import React, { useState } from 'react';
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
        onMouseEnter={() => {
          setHovered(true);
          onHoverStart(album);
        }}
        onMouseLeave={() => {
          setHovered(false);
        }}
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
