import { useCallback, useEffect, useRef, useState } from 'react';
import { listAlbumPdfBooklets, openBookletPdf } from './bridge';
import { normalizeWindowsPath } from './partition';

export interface UseAlbumBookletsResult {
  booklets: string[];
  isLoading: boolean;
  openBooklet: (path: string) => Promise<boolean>;
}

const EMPTY_BOOKLETS: string[] = [];
const MAX_CACHE_ENTRIES = 500;

let cachedVersion = 0;
let cacheEpoch = 0;
const bookletsByDirCache = new Map<string, string[]>();

function syncCacheVersion(cacheVersion: number): void {
  if (cachedVersion !== cacheVersion) {
    cachedVersion = cacheVersion;
    cacheEpoch++;
    bookletsByDirCache.clear();
  }
}

function getDirCacheKey(albumDir: string): string {
  return normalizeWindowsPath(albumDir) || albumDir.trim().toLowerCase();
}

function readCachedBooklets(albumDir: string, cacheVersion: number): string[] | undefined {
  syncCacheVersion(cacheVersion);
  return bookletsByDirCache.get(getDirCacheKey(albumDir));
}

function writeCachedBooklets(
  albumDir: string,
  cacheVersion: number,
  expectedEpoch: number,
  booklets: string[],
): void {
  if (cachedVersion !== cacheVersion || cacheEpoch !== expectedEpoch) return;
  const key = getDirCacheKey(albumDir);
  if (bookletsByDirCache.size >= MAX_CACHE_ENTRIES && !bookletsByDirCache.has(key)) {
    const oldestKey = bookletsByDirCache.keys().next().value;
    if (oldestKey !== undefined) {
      bookletsByDirCache.delete(oldestKey);
    }
  }
  bookletsByDirCache.set(key, booklets);
}

/**
 * Clears the in-memory album PDF booklet lookup cache.
 */
export function clearAlbumBookletsCache(): void {
  cacheEpoch++;
  bookletsByDirCache.clear();
}

/**
 * Lists `.pdf` booklet files in `albumDir` via `listAlbumPdfBooklets`, backed by an in-memory
 * cache invalidated whenever `cacheVersion` changes and guarded against rapid track/album switches.
 */
export function useAlbumBooklets(
  albumDir: string | null | undefined,
  cacheVersion = 0,
): UseAlbumBookletsResult {
  const trimmedDir = typeof albumDir === 'string' ? albumDir.trim() : '';

  const [booklets, setBooklets] = useState<string[]>(() => {
    if (!trimmedDir) return EMPTY_BOOKLETS;
    return readCachedBooklets(trimmedDir, cacheVersion) ?? EMPTY_BOOKLETS;
  });
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (!trimmedDir) return false;
    return readCachedBooklets(trimmedDir, cacheVersion) === undefined;
  });

  const requestSeqRef = useRef(0);

  useEffect(() => {
    const seq = ++requestSeqRef.current;

    if (!trimmedDir) {
      setBooklets(EMPTY_BOOKLETS);
      setIsLoading(false);
      return;
    }

    const cached = readCachedBooklets(trimmedDir, cacheVersion);
    if (cached !== undefined) {
      setBooklets(cached);
      setIsLoading(false);
      return;
    }

    let active = true;
    const reqEpoch = cacheEpoch;
    setBooklets(EMPTY_BOOKLETS);
    setIsLoading(true);

    void listAlbumPdfBooklets(trimmedDir)
      .then((found) => {
        const list = found.length > 0 ? found : EMPTY_BOOKLETS;
        writeCachedBooklets(trimmedDir, cacheVersion, reqEpoch, list);
        if (!active || requestSeqRef.current !== seq) return;
        setBooklets(list);
      })
      .catch(() => {
        if (!active || requestSeqRef.current !== seq) return;
        setBooklets(EMPTY_BOOKLETS);
      })
      .finally(() => {
        if (!active || requestSeqRef.current !== seq) return;
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [trimmedDir, cacheVersion]);

  const openBooklet = useCallback(async (filePath: string): Promise<boolean> => {
    return openBookletPdf(filePath);
  }, []);

  return { booklets, isLoading, openBooklet };
}
