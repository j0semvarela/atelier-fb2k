import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useArtwork } from '@/hooks/useArtwork';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';

export interface LibrarySpotlightHandle {
  setCoverPath: (path: string | null) => void;
}

interface LibrarySpotlightWashProps {
  cacheVersion: number;
  ref?: React.Ref<LibrarySpotlightHandle>;
}

/**
 * Isolated ambient hover spotlight wash for LibraryView.
 * Driven imperatively via ref so hovering across album cards NEVER re-renders LibraryView,
 * LibrarySubbar, LibraryHeroStage, or the virtualized album grid.
 */
export const LibrarySpotlightWash: React.FC<LibrarySpotlightWashProps> = React.memo(
  ({ cacheVersion, ref }) => {
    const [activeCoverPath, setActiveCoverPath] = useState<string | null>(null);
    const [layer, setLayer] = useState<{ prev: string | null; curr: string | null }>({
      prev: null,
      curr: null,
    });
    const timerRef = useRef<number | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        setCoverPath(path: string | null) {
          if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          if (path === null) {
            setActiveCoverPath(null);
            return;
          }
          timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            setActiveCoverPath(path);
          }, 55);
        },
      }),
      [],
    );

    useEffect(() => {
      return () => {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      };
    }, []);

    const rawCoverUrl = useArtwork(activeCoverPath ?? undefined, cacheVersion);
    const thumbUrl = useAmbientThumbUrl(rawCoverUrl);

    useEffect(() => {
      if (!thumbUrl) return;
      setLayer((s) => {
        if (s.curr === thumbUrl) return s;
        return { prev: s.curr, curr: thumbUrl };
      });
    }, [thumbUrl]);

    const isActive = Boolean(activeCoverPath && layer.curr);

    return (
      <div
        className={`library-spotlight-wash ${isActive ? 'is-active' : ''}`}
        aria-hidden="true"
      >
        {layer.prev && (
          <img
            src={layer.prev}
            alt=""
            className="library-spotlight-img is-prev"
            decoding="async"
          />
        )}
        {layer.curr && (
          <img
            key={layer.curr}
            src={layer.curr}
            alt=""
            className="library-spotlight-img is-curr"
            decoding="async"
          />
        )}
      </div>
    );
  },
);

LibrarySpotlightWash.displayName = 'LibrarySpotlightWash';
