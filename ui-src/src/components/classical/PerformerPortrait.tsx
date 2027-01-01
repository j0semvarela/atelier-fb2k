import React, { useEffect, useState } from 'react';
import { getComposerMonogram } from '@/classical/composerPortraits';
import { getInstrumentPhotoPage } from '@/classical/wikimediaMedia';
import { useWikimediaThumbnail } from '@/classical/useWikimediaThumbnail';

export type PerformerPortraitSize = 'sm' | 'md' | 'lg';

export interface PerformerPortraitProps {
  name: string;
  instrumentLabel: string;
  size?: PerformerPortraitSize;
  className?: string;
}

export const PerformerPortrait: React.FC<PerformerPortraitProps> = React.memo(
  ({ name, instrumentLabel, size = 'md', className = '' }) => {
    const pageTitle = getInstrumentPhotoPage(instrumentLabel);
    const { url } = useWikimediaThumbnail(pageTitle, { thumbWidth: 520 });
    const monogram = getComposerMonogram(name);

    const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
    const [failedUrl, setFailedUrl] = useState<string | null>(null);

    useEffect(() => {
      setFailedUrl((prev) => (prev && prev !== url ? null : prev));
    }, [url]);

    const showImage = Boolean(url && failedUrl !== url);
    const isLoaded = Boolean(showImage && loadedUrl === url);

    return (
      <div
        className={`opus-portrait opus-portrait--instrument opus-portrait--${size} ${isLoaded ? 'has-photo' : ''} ${className}`.trim()}
      >
        <span className="opus-portrait-monogram" aria-hidden={isLoaded ? true : undefined}>
          {monogram}
        </span>
        {showImage && url && (
          <img
            src={url}
            alt={`${name} — ${instrumentLabel}`}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            className={`opus-portrait-img opus-portrait-img--instrument ${isLoaded ? 'is-loaded' : ''}`}
            onLoad={() => setLoadedUrl(url)}
            onError={() => setFailedUrl(url)}
          />
        )}
        <div className="opus-portrait-vignette" aria-hidden="true" />
      </div>
    );
  },
);

PerformerPortrait.displayName = 'PerformerPortrait';
