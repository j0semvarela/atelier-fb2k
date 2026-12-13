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

interface CommittedFrame {
  url: string;
  path?: string;
  cacheVersion: number;
}

export const CoverArt: React.FC<CoverArtProps> = React.memo(
  ({ path, src, cacheVersion = 0, alt, className = '', iconSize = 32 }) => {
    const activePath = src === undefined ? path : undefined;
    const fetchedUrl = useArtwork(activePath, cacheVersion);
    const url = src !== undefined ? src : fetchedUrl;
    const alreadyDecoded = artworkCache.isDecoded(url);
    const [committed, setCommitted] = useState<CommittedFrame | null>(() =>
      alreadyDecoded && url ? { url, path: activePath, cacheVersion } : null,
    );
    const [failedUrl, setFailedUrl] = useState<string | null>(null);

    // Retry failed URLs and drop stale committed frames whenever caches are refreshed/cleared
    useEffect(() => {
      setFailedUrl(null);
      setCommitted((prev) => (prev && prev.cacheVersion !== cacheVersion ? null : prev));
    }, [cacheVersion]);

    // Sync immediately when switching to an already-decoded URL, reset failed state on URL change,
    // or clear frame when artwork is explicitly absent
    useEffect(() => {
      if (failedUrl !== null && url !== failedUrl) {
        setFailedUrl(null);
      }
      if (url && artworkCache.isDecoded(url) && failedUrl !== url) {
        setCommitted((prev) =>
          prev && prev.url === url && prev.path === activePath && prev.cacheVersion === cacheVersion
            ? prev
            : { url, path: activePath, cacheVersion },
        );
      } else if (src === null || (!path && !url)) {
        setCommitted(null);
        setFailedUrl(null);
      }
    }, [url, src, path, activePath, cacheVersion, failedUrl]);

    const committedUrl =
      committed && committed.cacheVersion === cacheVersion ? committed.url : null;

    // Retain committedUrl by URL so `.cover-art-prev` and active frames cannot be revoked
    // across `clear()`, LRU eviction, or album alias remapping in BOTH `path` and `src` modes.
    useEffect(() => {
      if (!committedUrl) return;
      return artworkCache.retainUrl(committedUrl);
    }, [committedUrl]);

    // In `src` mode, also retain the active incoming URL while it loads before committing
    const retainedActiveSrc = src !== undefined && url && url !== committedUrl ? url : null;
    useEffect(() => {
      if (!retainedActiveSrc) return;
      return artworkCache.retainUrl(retainedActiveSrc);
    }, [retainedActiveSrc]);

    // Keep previous album's path retained while .cover-art-prev is mounted during crossfade
    const retainedPrevPath =
      activePath !== undefined &&
      committed &&
      committed.cacheVersion === cacheVersion &&
      committed.path &&
      committed.path !== activePath
        ? committed.path
        : undefined;

    useEffect(() => {
      if (!retainedPrevPath) return;
      return artworkCache.retain(retainedPrevPath);
    }, [retainedPrevPath]);

    const isCurrentFailed = Boolean(url && failedUrl === url);
    const isCurrentReady = Boolean(
      url && !isCurrentFailed && (alreadyDecoded || committedUrl === url),
    );
    const hasPreviousFrame = Boolean(
      committedUrl && committedUrl !== url && url && !isCurrentFailed,
    );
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
            onError={() => setCommitted(null)}
            className="cover-art-img cover-art-prev is-loaded no-fade"
          />
        )}
        {url && !isCurrentFailed && (
          <img
            src={url}
            alt={alt}
            crossOrigin="anonymous"
            loading={alreadyDecoded || isBlobLike || src !== undefined ? 'eager' : 'lazy'}
            decoding={alreadyDecoded ? 'sync' : 'async'}
            draggable={false}
            onLoad={() => {
              artworkCache.markDecoded(url);
              setFailedUrl((prev) => (prev === url ? null : prev));
              setCommitted({ url, path: activePath, cacheVersion });
            }}
            onError={() => {
              setFailedUrl(url);
              setCommitted(null);
            }}
            className={`cover-art-img ${isCurrentReady ? 'is-loaded' : ''} ${alreadyDecoded || hasPreviousFrame ? 'no-fade' : ''}`}
          />
        )}
      </div>
    );
  },
);

CoverArt.displayName = 'CoverArt';
