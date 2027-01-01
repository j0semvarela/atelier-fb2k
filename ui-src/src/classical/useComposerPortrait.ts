import { useEffect, useState } from 'react';
import {
  fetchComposerPortrait,
  getCachedComposerPortrait,
  getComposerMonogram,
  isPortraitEligible,
} from './composerPortraits';

export interface UseComposerPortraitResult {
  url: string | null;
  isLoading: boolean;
  monogram: string;
}

export function useComposerPortrait(
  canonicalName: string | null | undefined,
  deathYear: number | null | undefined,
): UseComposerPortraitResult {
  const cleanName = (canonicalName ?? '').trim();
  const eligible = Boolean(cleanName) && isPortraitEligible(deathYear);
  const monogram = getComposerMonogram(cleanName);
  const initialCache = eligible
    ? getCachedComposerPortrait(cleanName, deathYear)
    : { hit: true, url: null };

  const [state, setState] = useState<{
    key: string;
    url: string | null;
    isLoading: boolean;
  }>(() => ({
    key: `${cleanName}|${deathYear ?? 'living'}`,
    url: initialCache.url,
    isLoading: eligible && !initialCache.hit,
  }));

  const currentKey = `${cleanName}|${deathYear ?? 'living'}`;

  useEffect(() => {
    if (!eligible) {
      setState((prev) =>
        prev.key === currentKey && prev.url === null && !prev.isLoading
          ? prev
          : { key: currentKey, url: null, isLoading: false },
      );
      return;
    }

    const cached = getCachedComposerPortrait(cleanName, deathYear);
    if (cached.hit) {
      setState((prev) =>
        prev.key === currentKey && prev.url === cached.url && !prev.isLoading
          ? prev
          : { key: currentKey, url: cached.url, isLoading: false },
      );
      return;
    }

    const controller = new AbortController();
    let active = true;

    setState({ key: currentKey, url: null, isLoading: true });

    void fetchComposerPortrait(cleanName, deathYear, controller.signal).then((url) => {
      if (!active || controller.signal.aborted) return;
      setState({ key: currentKey, url, isLoading: false });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [cleanName, deathYear, eligible, currentKey]);

  if (!eligible) {
    return { url: null, isLoading: false, monogram };
  }

  if (state.key !== currentKey) {
    return {
      url: initialCache.url,
      isLoading: !initialCache.hit,
      monogram,
    };
  }

  return {
    url: state.url,
    isLoading: state.isLoading,
    monogram,
  };
}
