import { useEffect, useState } from 'react';
import { logDiag } from '@/services/diagLog';

export interface AmbientThumbInfo {
  dataUrl: string;
  luminance: number; // 0 (pitch black) .. 1 (pure white)
  saturation: number; // 0 (monochrome) .. 1 (vivid)
}

const AMBIENT_THUMB_SIZE = 96;
const AMBIENT_DOWNSAMPLE_SIZE = 24;
const AMBIENT_OVERSCAN = 18;
const MAX_AMBIENT_CACHE = 60;

const ambientThumbCache = new Map<string, AmbientThumbInfo>();
const inFlightThumbs = new Map<string, Promise<AmbientThumbInfo | null>>();
const urlInvalidationEpoch = new Map<string, number>();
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

export function clearAmbientThumbCache(): void {
  ambientGen++;
  ambientThumbCache.clear();
  inFlightThumbs.clear();
  urlInvalidationEpoch.clear();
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
 * Downscales full-resolution artwork (720–1400 px) to a cached 96×96 lossless PNG data URL
 * and extracts luminance/saturation metrics. Feeding 96×96 instead of 1400×1400 into full-screen
 * CSS `blur(18px–24px)` cuts GPU pixel bandwidth without JPEG 8×8 DCT blocking or 4:2:0 chroma banding.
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
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';

      const finishWithFallback = () => {
        resolve(isCurrent() ? fallbackInfo() : null);
      };

      img.onload = () => {
        if (!isCurrent()) {
          resolve(null);
          return;
        }
        if (
          (img.naturalWidth !== undefined && img.naturalWidth <= 0) ||
          (img.naturalHeight !== undefined && img.naturalHeight <= 0)
        ) {
          resolve(null);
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
          ctx.drawImage(img, 0, 0, AMBIENT_THUMB_SIZE, AMBIENT_THUMB_SIZE);

          // Fast luminance & saturation sampling (~0.05 ms) for dark-cinema backdrop calibration
          let lumSum = 0;
          let satSum = 0;
          let count = 0;
          const { data } = ctx.getImageData(0, 0, AMBIENT_THUMB_SIZE, AMBIENT_THUMB_SIZE);
          for (let i = 0; i < data.length; i += 16) {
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

          // Pre-blur pass AFTER luminance/saturation sampling: bicubic downsample + overscan
          // draw (-18, -18, 132, 132) prevents dark edge vignettes while allowing CSS background
          // blur radii to stay at 18px–24px (~16× lower Skia GPU cost).
          let outputCanvas = canvas;
          const smallCanvas = document.createElement('canvas');
          smallCanvas.width = AMBIENT_DOWNSAMPLE_SIZE;
          smallCanvas.height = AMBIENT_DOWNSAMPLE_SIZE;
          const smallCtx = smallCanvas.getContext('2d');
          const blurCanvas = document.createElement('canvas');
          blurCanvas.width = AMBIENT_THUMB_SIZE;
          blurCanvas.height = AMBIENT_THUMB_SIZE;
          const blurCtx = blurCanvas.getContext('2d');

          if (smallCtx && blurCtx) {
            smallCtx.imageSmoothingEnabled = true;
            smallCtx.imageSmoothingQuality = 'high';
            smallCtx.drawImage(canvas, 0, 0, AMBIENT_DOWNSAMPLE_SIZE, AMBIENT_DOWNSAMPLE_SIZE);

            blurCtx.imageSmoothingEnabled = true;
            blurCtx.imageSmoothingQuality = 'high';
            try {
              blurCtx.filter = 'blur(6px)';
            } catch {
              // Ignore environments without CanvasRenderingContext2D.filter
            }
            const overscanSize = AMBIENT_THUMB_SIZE + AMBIENT_OVERSCAN * 2;
            blurCtx.drawImage(
              smallCanvas,
              -AMBIENT_OVERSCAN,
              -AMBIENT_OVERSCAN,
              overscanSize,
              overscanSize,
            );
            try {
              blurCtx.filter = 'none';
            } catch {
              // Ignore environments without CanvasRenderingContext2D.filter
            }
            outputCanvas = blurCanvas;
          }

          const info: AmbientThumbInfo = {
            dataUrl: outputCanvas.toDataURL('image/png'),
            luminance: count > 0 ? lumSum / count : 0.35,
            saturation: count > 0 ? satSum / count : 0.3,
          };

          if (!isCurrent()) {
            resolve(null);
            return;
          }
          storeThumb(src, info);
          resolve(info);
        } catch (err) {
          logDiag('artwork', 'Failed to generate ambient thumbnail', err);
          finishWithFallback();
        }
      };
      img.onerror = () => resolve(null);
      img.src = src;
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
 * React hook returning the cached 96×96 ambient texture data URL for any cover URL.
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
