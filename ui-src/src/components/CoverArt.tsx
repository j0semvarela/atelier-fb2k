import React, { useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';
import { useArtwork } from '@/hooks/useArtwork';
import { artworkCache } from '@/services/artworkCache';

interface CoverArtProps {
  path?: string;
  src?: string | null;
  cacheVersion?: number;
  alt: string;
  className?: string;
  iconSize?: number;
}

export const CoverArt: React.FC<CoverArtProps> = React.memo(
  ({ path, src, cacheVersion = 0, alt, className = '', iconSize = 32 }) => {
    const fetchedUrl = useArtwork(src === undefined ? path : undefined, cacheVersion);
    const url = src !== undefined ? src : fetchedUrl;
    const alreadyDecoded = artworkCache.isDecoded(url);
    const [committedUrl, setCommittedUrl] = useState<string | null>(() =>
      alreadyDecoded && url ? url : null,
    );

    // Sync immediately when switching to an already-decoded URL, or clear when artwork is explicitly absent
    useEffect(() => {
      if (url && artworkCache.isDecoded(url)) {
        setCommittedUrl((prev) => (prev === url ? prev : url));
      } else if (src === null || (!path && !url)) {
        setCommittedUrl(null);
      }
    }, [url, src, path]);

    const isCurrentReady = Boolean(url && (alreadyDecoded || committedUrl === url));
    const hasPreviousFrame = Boolean(committedUrl && committedUrl !== url && url);
    const isBlobLike = Boolean(url && (url.startsWith('blob:') || url.startsWith('data:')));
    const showFallback = !isCurrentReady && !hasPreviousFrame;

    return (
      <div className={`cover-art ${className}`}>
        {showFallback && (
          <div className="cover-art-fallback" aria-hidden="true">
            <Disc3 size={iconSize} strokeWidth={1.4} />
          </div>
        )}
        {hasPreviousFrame && committedUrl && (
          <img
            src={committedUrl}
            alt=""
            aria-hidden="true"
            crossOrigin="anonymous"
            decoding="sync"
            draggable={false}
            className="cover-art-img cover-art-prev is-loaded no-fade"
          />
        )}
        {url && (
          <img
            src={url}
            alt={alt}
            crossOrigin="anonymous"
            loading={alreadyDecoded || isBlobLike || src !== undefined ? 'eager' : 'lazy'}
            decoding={alreadyDecoded || isBlobLike ? 'sync' : 'async'}
            draggable={false}
            onLoad={() => {
              artworkCache.markDecoded(url);
              setCommittedUrl(url);
            }}
            onError={() => {
              if (committedUrl === url) setCommittedUrl(null);
            }}
            className={`cover-art-img ${isCurrentReady ? 'is-loaded' : ''} ${alreadyDecoded || hasPreviousFrame ? 'no-fade' : ''}`}
          />
        )}
      </div>
    );
  },
);

CoverArt.displayName = 'CoverArt';
