import { useEffect, useState } from 'react';
import { fetchVerifiedWikimediaThumbnail, getCachedWikimediaThumbnail } from './wikimediaMedia';

export interface UseWikimediaThumbnailOptions {
  allowLiveFallbackForPublicDomain?: boolean;
  thumbWidth?: number;
}

export interface UseWikimediaThumbnailResult {
  url: string | null;
  isLoading: boolean;
}

export function useWikimediaThumbnail(
  pageTitle: string | null | undefined,
  opts?: UseWikimediaThumbnailOptions,
): UseWikimediaThumbnailResult {
  const cleanTitle = (pageTitle ?? '').trim();
  const allowPdFallback = Boolean(opts?.allowLiveFallbackForPublicDomain);
  const thumbWidth = opts?.thumbWidth;

  const initialCache = cleanTitle
    ? getCachedWikimediaThumbnail(cleanTitle)
    : { hit: true, url: null };

  const [state, setState] = useState<{
    key: string;
    url: string | null;
    isLoading: boolean;
  }>(() => ({
    key: cleanTitle,
    url: initialCache.url,
    isLoading: Boolean(cleanTitle) && !initialCache.hit,
  }));

  useEffect(() => {
    if (!cleanTitle) {
      setState((prev) =>
        prev.key === '' && prev.url === null && !prev.isLoading
          ? prev
          : { key: '', url: null, isLoading: false },
      );
      return;
    }

    const cached = getCachedWikimediaThumbnail(cleanTitle);
    if (cached.hit) {
      setState((prev) =>
        prev.key === cleanTitle && prev.url === cached.url && !prev.isLoading
          ? prev
          : { key: cleanTitle, url: cached.url, isLoading: false },
      );
      return;
    }

    const controller = new AbortController();
    let active = true;

    setState({ key: cleanTitle, url: null, isLoading: true });

    void fetchVerifiedWikimediaThumbnail(cleanTitle, {
      allowLiveFallbackForPublicDomain: allowPdFallback,
      thumbWidth,
      signal: controller.signal,
    }).then((url) => {
      if (!active || controller.signal.aborted) return;
      setState({ key: cleanTitle, url, isLoading: false });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [cleanTitle, allowPdFallback, thumbWidth]);

  if (!cleanTitle) {
    return { url: null, isLoading: false };
  }

  if (state.key !== cleanTitle) {
    return {
      url: initialCache.url,
      isLoading: !initialCache.hit,
    };
  }

  return {
    url: state.url,
    isLoading: state.isLoading,
  };
}
