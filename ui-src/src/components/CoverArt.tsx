import React, { useEffect, useRef, useState } from 'react';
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
    const retainedUrlsRef = useRef<Map<string, () => void>>(new Map());
    const retainedPrevPathRef = useRef<{ path: string; release: () => void } | null>(null);

    // Retry failed URLs and drop stale committed frames whenever caches are refreshed/cleared
    useEffect(() => {
      setFailedUrl((prev) => (prev === null ? prev : null));
      setCommitted((prev) => (prev && prev.cacheVersion !== cacheVersion ? null : prev));
    }, [cacheVersion]);

    // Sync immediately when switching to an already-decoded URL, reset failed state on URL change,
    // or clear frame when artwork is explicitly absent
    useEffect(() => {
      if (failedUrl !== null && url !== failedUrl) {
        setFailedUrl((prev) => (prev === null ? prev : null));
      }
      if (url && artworkCache.isDecoded(url) && failedUrl !== url) {
        setCommitted((prev) =>
          prev && prev.url === url && prev.path === activePath && prev.cacheVersion === cacheVersion
            ? prev
            : { url, path: activePath, cacheVersion },
        );
      } else if (src === null || (!path && !url)) {
        setCommitted((prev) => (prev === null ? prev : null));
        setFailedUrl((prev) => (prev === null ? prev : null));
      }
    }, [url, src, path, activePath, cacheVersion, failedUrl]);

    const committedUrl =
      committed && committed.cacheVersion === cacheVersion ? committed.url : null;
    const activeSrcUrl = src !== undefined && url ? url : null;

    // Keep previous album's path retained while .cover-art-prev is mounted during crossfade
    const retainedPrevPath =
      activePath !== undefined &&
      committed &&
      committed.cacheVersion === cacheVersion &&
      committed.path &&
      committed.path !== activePath
        ? committed.path
        : undefined;

    // Consolidated retention sync: diff held URLs and previous path in place so committing an
    // already-retained `src` URL or re-rendering with the same tuple performs 0 retain/release churn.
    useEffect(() => {
      const heldUrls = retainedUrlsRef.current;
      const desiredUrls = new Set<string>();
      if (committedUrl) desiredUrls.add(committedUrl);
      if (activeSrcUrl) desiredUrls.add(activeSrcUrl);

      for (const nextUrl of desiredUrls) {
        if (!heldUrls.has(nextUrl)) {
          heldUrls.set(nextUrl, artworkCache.retainUrl(nextUrl));
        }
      }
      for (const [heldUrl, release] of Array.from(heldUrls.entries())) {
        if (!desiredUrls.has(heldUrl)) {
          heldUrls.delete(heldUrl);
          release();
        }
      }

      const prevHeld = retainedPrevPathRef.current;
      if (prevHeld?.path !== retainedPrevPath) {
        if (prevHeld) {
          retainedPrevPathRef.current = null;
          prevHeld.release();
        }
        if (retainedPrevPath) {
          retainedPrevPathRef.current = {
            path: retainedPrevPath,
            release: artworkCache.retain(retainedPrevPath),
          };
        }
      }
    }, [committedUrl, activeSrcUrl, retainedPrevPath]);

    // Release all active URL/path retentions on unmount
    useEffect(() => {
      const heldUrls = retainedUrlsRef.current;
      return () => {
        for (const release of heldUrls.values()) {
          release();
        }
        heldUrls.clear();
        const prevHeld = retainedPrevPathRef.current;
        if (prevHeld) {
          retainedPrevPathRef.current = null;
          prevHeld.release();
        }
      };
    }, []);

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
            decoding="async"
            draggable={false}
            onError={() => setCommitted((prev) => (prev === null ? prev : null))}
            className="cover-art-img cover-art-prev is-loaded no-fade"
          />
        )}
        {url && !isCurrentFailed && (
          <img
            src={url}
            alt={alt}
            crossOrigin="anonymous"
            loading={alreadyDecoded || isBlobLike || src !== undefined ? 'eager' : 'lazy'}
            decoding="async"
            draggable={false}
            onLoad={() => {
              artworkCache.markDecoded(url);
              if (failedUrl === url) {
                setFailedUrl((prev) => (prev === url ? null : prev));
              }
              if (
                committed &&
                committed.url === url &&
                committed.path === activePath &&
                committed.cacheVersion === cacheVersion
              ) {
                return;
              }
              setCommitted((prev) =>
                prev &&
                prev.url === url &&
                prev.path === activePath &&
                prev.cacheVersion === cacheVersion
                  ? prev
                  : { url, path: activePath, cacheVersion },
              );
            }}
            onError={() => {
              setFailedUrl((prev) => (prev === url ? prev : url));
              setCommitted((prev) => (prev === null ? prev : null));
            }}
            className={`cover-art-img ${isCurrentReady ? 'is-loaded' : ''} ${alreadyDecoded || hasPreviousFrame ? 'no-fade' : ''}`}
          />
        )}
      </div>
    );
  },
);

CoverArt.displayName = 'CoverArt';
