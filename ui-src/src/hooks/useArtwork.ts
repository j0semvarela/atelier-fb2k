import { useEffect, useState } from 'react';
import { artworkCache } from '@/services/artworkCache';

interface ArtworkEntry {
  path: string | undefined;
  cacheVersion: number;
  url: string | null;
}

/**
 * Resolves a track's canonical cover URL from RAM -> IndexedDB -> foobar2000.
 * Strictly binds the returned URL to `(path, cacheVersion)` so switching albums
 * can NEVER return the previous album's URL even for a single render frame.
 */
export function useArtwork(path: string | undefined, cacheVersion = 0): string | null {
  const [entry, setEntry] = useState<ArtworkEntry>(() => {
    if (!path) return { path, cacheVersion, url: null };
    const hit = artworkCache.getCached(path);
    return { path, cacheVersion, url: hit !== undefined ? hit : null };
  });

  useEffect(() => {
    if (!path) {
      setEntry({ path: undefined, cacheVersion, url: null });
      return;
    }

    artworkCache.retain(path);
    const hit = artworkCache.getCached(path);
    if (hit !== undefined) {
      setEntry({ path, cacheVersion, url: hit });
      return () => {
        artworkCache.release(path);
      };
    }

    let active = true;
    const cancel = artworkCache.request(path, (resolved) => {
      if (active) {
        setEntry({ path, cacheVersion, url: resolved });
      }
    });

    return () => {
      active = false;
      cancel();
      artworkCache.release(path);
    };
  }, [path, cacheVersion]);

  if (!path) return null;
  const syncHit = artworkCache.getCached(path);
  if (syncHit !== undefined) return syncHit;
  return entry.path === path && entry.cacheVersion === cacheVersion ? entry.url : null;
}
