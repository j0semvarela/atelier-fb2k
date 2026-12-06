import React from 'react';
import { Play } from 'lucide-react';
import type { AlbumGroup } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { useArtwork } from '@/hooks/useArtwork';
import { playAlbumTracks, showNativeContextMenu } from '@/services/fbActions';

export interface AlbumCardProps {
  album: AlbumGroup;
  cardWidth: number;
  cacheVersion: number;
  isSelected: boolean;
  isCurrAlbum: boolean;
  isPlaying: boolean;
  isHovered: boolean;
  isDimmed: boolean;
  pureArt: boolean;
  onSelect: (album: AlbumGroup) => void;
  onHoverStart: (album: AlbumGroup) => void;
  onHoverEnd: (albumId: string) => void;
}

export const AlbumCard: React.FC<AlbumCardProps> = React.memo(
  ({
    album,
    cardWidth,
    cacheVersion,
    isSelected,
    isCurrAlbum,
    isPlaying,
    isHovered,
    isDimmed,
    pureArt,
    onSelect,
    onHoverStart,
    onHoverEnd,
  }) => {
    // Only fetch cached cover URL for under-glow on the single hovered sleeve (zero overhead on idle cards)
    const glowUrl = useArtwork(isHovered ? album.coverTrackPath : undefined, cacheVersion);

    return (
      <article
        className={`album-card ${isSelected ? 'is-selected' : ''} ${isCurrAlbum ? 'is-playing' : ''} ${isHovered ? 'is-spotlight' : ''} ${isDimmed ? 'is-dimmed' : ''} ${pureArt ? 'is-pure-art' : ''}`}
        onClick={() => onSelect(album)}
        onDoubleClick={() => void playAlbumTracks(album.tracks, 0)}
        onMouseEnter={() => onHoverStart(album)}
        onMouseLeave={() => onHoverEnd(album.id)}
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
            <div className="album-card-pure-overlay" aria-hidden={!isHovered}>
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
