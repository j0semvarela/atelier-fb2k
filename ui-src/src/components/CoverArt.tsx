import React, { useState } from 'react';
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
    const [loadedUrl, setLoadedUrl] = useState<string | null>(() => (alreadyDecoded && url ? url : null));

    const isLoaded = Boolean(url && (alreadyDecoded || loadedUrl === url));

    return (
      <div className={`cover-art ${className}`}>
        {!isLoaded && (
          <div className="cover-art-fallback" aria-hidden="true">
            <Disc3 size={iconSize} strokeWidth={1.4} />
          </div>
        )}
        {url && (
          <img
            src={url}
            alt={alt}
            crossOrigin="anonymous"
            loading="lazy"
            decoding="async"
            draggable={false}
            onLoad={() => {
              artworkCache.markDecoded(url);
              setLoadedUrl(url);
            }}
            className={`cover-art-img ${isLoaded ? 'is-loaded' : ''} ${alreadyDecoded ? 'no-fade' : ''}`}
          />
        )}
      </div>
    );
  },
);

CoverArt.displayName = 'CoverArt';
