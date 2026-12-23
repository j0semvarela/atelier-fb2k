import { useEffect, useState } from 'react';
import { logDiag } from '@/services/diagLog';

export interface AmbientThumbInfo {
  dataUrl: string;
  luminance: number; // 0 (pitch black) .. 1 (pure white)
  saturation: number; // 0 (monochrome) .. 1 (vivid)
}

const AMBIENT_THUMB_SIZE = 32;
const AMBIENT_WEBP_QUALITY = 0.8;
const AMBIENT_JPEG_QUALITY = 0.82;
const MAX_AMBIENT_CACHE = 128;
const MAX_CONCURRENT_THUMBS = 2;

interface QueuedThumbTask {
  isCurrent: () => boolean;
  start: () => void;
  cancel: () => void;
}

const ambientThumbCache = new Map<string, AmbientThumbInfo>();
const inFlightThumbs = new Map<string, Promise<AmbientThumbInfo | null>>();
const urlInvalidationEpoch = new Map<string, number>();
const pendingQueue: QueuedThumbTask[] = [];
let activeThumbCount = 0;
let drainScheduled = false;
let ambientGen = 0;

function getUrlEpoch(url: string): number {
  return urlInvalidationEpoch.get(url) ?? 0;
}

/**
 * Pure read of the ambient texture cache (safe during React render without mutating LRU order).
 * LRU recency is refreshed in `buildAmbientThumb()` and inside `useAmbientThumbUrl`'s effect.
 */
export function getCachedAmbientThumb(src: string | null | undefined): AmbientThumbInfo | null {
  if (!src) return null;
  return ambientThumbCache.get(src) ?? null;
}

function touchCachedThumb(src: string): AmbientThumbInfo | null {
  const hit = ambientThumbCache.get(src);
  if (!hit) return null;
  ambientThumbCache.delete(src);
  ambientThumbCache.set(src, hit);
  return hit;
}

function pruneInvalidatedQueueTasks(): void {
  const cancelled: QueuedThumbTask[] = [];
  let write = 0;
  for (let i = 0; i < pendingQueue.length; i++) {
    const task = pendingQueue[i];
    if (task.isCurrent()) {
      pendingQueue[write++] = task;
    } else {
      cancelled.push(task);
    }
  }
  pendingQueue.length = write;
  for (let i = 0; i < cancelled.length; i++) {
    cancelled[i].cancel();
  }
}

function drainQueue(): void {
  while (pendingQueue.length > 0 && activeThumbCount < MAX_CONCURRENT_THUMBS) {
    const next = pendingQueue.shift();
    if (!next) break;
    if (!next.isCurrent()) {
      next.cancel();
      continue;
    }
    next.start();
  }
}

function scheduleQueueDrain(): void {
  if (drainScheduled || pendingQueue.length === 0 || activeThumbCount >= MAX_CONCURRENT_THUMBS) {
    return;
  }
  drainScheduled = true;
  const run = () => {
    drainScheduled = false;
    drainQueue();
  };
  if (typeof globalThis.requestIdleCallback === 'function') {
    globalThis.requestIdleCallback(run, { timeout: 50 });
  } else {
    setTimeout(run, 0);
  }
}

export function clearAmbientThumbCache(): void {
  ambientGen++;
  ambientThumbCache.clear();
  inFlightThumbs.clear();
  urlInvalidationEpoch.clear();
  pruneInvalidatedQueueTasks();
}

export function invalidateAmbientThumb(urls: string | readonly string[]): void {
  const list = typeof urls === 'string' ? [urls] : urls;
  for (let i = 0; i < list.length; i++) {
    const u = list[i];
    if (!u) continue;
    urlInvalidationEpoch.set(u, getUrlEpoch(u) + 1);
    ambientThumbCache.delete(u);
    inFlightThumbs.delete(u);
  }
  pruneInvalidatedQueueTasks();
}

function storeThumb(src: string, info: AmbientThumbInfo): void {
  if (ambientThumbCache.has(src)) ambientThumbCache.delete(src);
  ambientThumbCache.set(src, info);
  if (ambientThumbCache.size > MAX_AMBIENT_CACHE) {
    const oldest = ambientThumbCache.keys().next().value;
    if (oldest !== undefined) ambientThumbCache.delete(oldest);
  }
}

/**
 * Downscales full-resolution artwork (720–1400 px) directly to a cached 32×32 WebP data URL
 * (falling back to JPEG when WebP encoding returns PNG) and extracts luminance/saturation metrics.
 * Work runs through a bounded concurrency queue (<= 2 active loads) with non-blocking idle dispatch.
 */
export function buildAmbientThumb(src: string): Promise<AmbientThumbInfo | null> {
  if (!src) return Promise.resolve(null);
  const cached = touchCachedThumb(src);
  if (cached) return Promise.resolve(cached);

  const existing = inFlightThumbs.get(src);
  if (existing) return existing;

  const gen = ambientGen;
  const startEpoch = getUrlEpoch(src);
  const isCurrent = () => gen === ambientGen && getUrlEpoch(src) === startEpoch;
  const fallbackInfo = (): AmbientThumbInfo | null => {
    if (src.startsWith('blob:')) return null;
    return {
      dataUrl: src,
      luminance: 0.42,
      saturation: 0.35,
    };
  };

  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    const fb = fallbackInfo();
    if (fb && isCurrent()) {
      storeThumb(src, fb);
    }
    return Promise.resolve(fb);
  }

  const promise: Promise<AmbientThumbInfo | null> = new Promise<AmbientThumbInfo | null>(
    (resolve) => {
      let started = false;
      let released = false;
      let settled = false;

      const settle = (value: AmbientThumbInfo | null) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };

      const releaseSlot = () => {
        if (!started || released) return;
        released = true;
        if (activeThumbCount > 0) activeThumbCount--;
        scheduleQueueDrain();
      };

      const finish = (value: AmbientThumbInfo | null) => {
        try {
          settle(value);
        } finally {
          releaseSlot();
        }
      };

      const finishWithFallback = () => {
        finish(isCurrent() ? fallbackInfo() : null);
      };

      const start = () => {
        if (!isCurrent()) {
          settle(null);
          return;
        }
        started = true;
        activeThumbCount++;
        try {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.decoding = 'async';

          img.onload = () => {
            if (!isCurrent()) {
              finish(null);
              return;
            }
            if (
              (img.naturalWidth !== undefined && img.naturalWidth <= 0) ||
              (img.naturalHeight !== undefined && img.naturalHeight <= 0)
            ) {
              finish(null);
              return;
            }
            try {
              const canvas = document.createElement('canvas');
              canvas.width = AMBIENT_THUMB_SIZE;
              canvas.height = AMBIENT_THUMB_SIZE;
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (!ctx) {
                finishWithFallback();
                return;
              }
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'medium';
              ctx.drawImage(img, 0, 0, AMBIENT_THUMB_SIZE, AMBIENT_THUMB_SIZE);

              // Sample luminance & saturation directly on the downscaled <= 32×32 grid
              let lumSum = 0;
              let satSum = 0;
              let count = 0;
              const { data } = ctx.getImageData(0, 0, AMBIENT_THUMB_SIZE, AMBIENT_THUMB_SIZE);
              for (let i = 0; i < data.length; i += 4) {
                const a = data[i + 3];
                if (a === 0) continue;
                const r = data[i] / 255;
                const g = data[i + 1] / 255;
                const b = data[i + 2] / 255;
                const max = Math.max(r, g, b);
                const min = Math.min(r, g, b);
                lumSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
                satSum += max > 0 ? (max - min) / max : 0;
                count++;
              }

              let dataUrl = canvas.toDataURL('image/webp', AMBIENT_WEBP_QUALITY);
              if (dataUrl.startsWith('data:image/png')) {
                dataUrl = canvas.toDataURL('image/jpeg', AMBIENT_JPEG_QUALITY);
              }

              const info: AmbientThumbInfo = {
                dataUrl,
                luminance: count > 0 ? lumSum / count : 0.35,
                saturation: count > 0 ? satSum / count : 0.3,
              };

              if (!isCurrent()) {
                finish(null);
                return;
              }
              storeThumb(src, info);
              finish(info);
            } catch (err) {
              logDiag('artwork', 'Failed to generate ambient thumbnail', err);
              finishWithFallback();
            }
          };

          img.onerror = () => {
            finish(null);
          };

          img.src = src;
        } catch (err) {
          logDiag('artwork', 'Failed to generate ambient thumbnail', err);
          finishWithFallback();
        }
      };

      const task: QueuedThumbTask = {
        isCurrent,
        start,
        cancel: () => settle(null),
      };

      if (activeThumbCount < MAX_CONCURRENT_THUMBS && pendingQueue.length === 0) {
        start();
      } else {
        pendingQueue.push(task);
        scheduleQueueDrain();
      }
    },
  ).finally(() => {
    if (inFlightThumbs.get(src) === promise) {
      inFlightThumbs.delete(src);
    }
  });

  inFlightThumbs.set(src, promise);
  return promise;
}

/**
 * React hook returning the cached 32×32 ambient texture data URL for any cover URL.
 * Returns synchronously on cache hit, and resolves asynchronously without blocking UI frames.
 */
export function useAmbientThumbUrl(src: string | null | undefined): string | null {
  const [entry, setEntry] = useState<{ src: string | null | undefined; dataUrl: string | null }>(
    () => ({
      src,
      dataUrl: getCachedAmbientThumb(src)?.dataUrl ?? null,
    }),
  );

  useEffect(() => {
    if (!src) {
      setEntry({ src: null, dataUrl: null });
      return;
    }
    const instant = touchCachedThumb(src);
    if (instant) {
      setEntry({ src, dataUrl: instant.dataUrl });
      return;
    }
    let active = true;
    void buildAmbientThumb(src).then((info) => {
      if (active) {
        setEntry({ src, dataUrl: info ? info.dataUrl : null });
      }
    });
    return () => {
      active = false;
    };
  }, [src]);

  if (!src) return null;
  const syncHit = getCachedAmbientThumb(src);
  if (syncHit) return syncHit.dataUrl;
  return entry.src === src ? entry.dataUrl : null;
}
