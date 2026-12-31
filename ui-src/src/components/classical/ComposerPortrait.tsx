import React, { useEffect, useState } from 'react';
import { useComposerPortrait } from '@/classical/useComposerPortrait';

export type ComposerPortraitSize = 'sm' | 'md' | 'lg';

export interface ComposerPortraitProps {
  name: string;
  deathYear: number | null;
  size?: ComposerPortraitSize;
  className?: string;
}

export const ComposerPortrait: React.FC<ComposerPortraitProps> = React.memo(
  ({ name, deathYear, size = 'md', className = '' }) => {
    const { url, monogram } = useComposerPortrait(name, deathYear);
    const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
    const [failedUrl, setFailedUrl] = useState<string | null>(null);

    useEffect(() => {
      setFailedUrl((prev) => (prev && prev !== url ? null : prev));
    }, [url]);

    const showImage = Boolean(url && failedUrl !== url);
    const isLoaded = Boolean(showImage && loadedUrl === url);

    return (
      <div
        className={`opus-portrait opus-portrait--${size} ${isLoaded ? 'has-photo' : ''} ${className}`.trim()}
      >
        <span className="opus-portrait-monogram" aria-hidden={isLoaded ? true : undefined}>
          {monogram}
        </span>
        {showImage && url && (
          <img
            src={url}
            alt={name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            className={`opus-portrait-img ${isLoaded ? 'is-loaded' : ''}`}
            onLoad={() => setLoadedUrl(url)}
            onError={() => setFailedUrl(url)}
          />
        )}
        <div className="opus-portrait-vignette" aria-hidden="true" />
      </div>
    );
  },
);

ComposerPortrait.displayName = 'ComposerPortrait';
