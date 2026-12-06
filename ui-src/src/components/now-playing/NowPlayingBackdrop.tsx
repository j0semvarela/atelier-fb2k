import React, { useEffect, useState } from 'react';

export interface AmbientThumbInfo {
  dataUrl: string;
  luminance: number; // 0 (pitch black) .. 1 (pure white)
  saturation: number; // 0 (monochrome) .. 1 (vivid)
}

export interface AmbientBackdropState {
  current: AmbientThumbInfo | null;
  previous: AmbientThumbInfo | null;
  epoch: number;
}

const ambientThumbCache = new Map<string, AmbientThumbInfo>();

function buildAmbientThumb(src: string): Promise<AmbientThumbInfo | null> {
  const cached = ambientThumbCache.get(src);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    const finishWithFallback = () => {
      const fallback: AmbientThumbInfo = {
        dataUrl: src,
        luminance: 0.42,
        saturation: 0.35,
      };
      resolve(fallback);
    };

    img.onload = () => {
      try {
        const size = 96;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          finishWithFallback();
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);

        // Fast luminance & saturation sampling (~0.05ms) for dark-cinema backdrop calibration
        let lumSum = 0;
        let satSum = 0;
        let count = 0;
        const { data } = ctx.getImageData(0, 0, size, size);
        for (let i = 0; i < data.length; i += 16) {
          const r = data[i] / 255;
          const g = data[i + 1] / 255;
          const b = data[i + 2] / 255;
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          lumSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
          satSum += max > 0 ? (max - min) / max : 0;
          count++;
        }

        const info: AmbientThumbInfo = {
          dataUrl: canvas.toDataURL('image/jpeg', 0.84),
          luminance: count > 0 ? lumSum / count : 0.35,
          saturation: count > 0 ? satSum / count : 0.3,
        };

        if (ambientThumbCache.size >= 60) {
          const oldest = ambientThumbCache.keys().next().value;
          if (oldest !== undefined) ambientThumbCache.delete(oldest);
        }
        ambientThumbCache.set(src, info);
        resolve(info);
      } catch {
        finishWithFallback();
      }
    };
    img.onerror = () => finishWithFallback();
    img.src = src;
  });
}

export function useAmbientBackdrop(coverUrl: string | null): AmbientBackdropState {
  const [ambient, setAmbient] = useState<AmbientBackdropState>({
    current: null,
    previous: null,
    epoch: 0,
  });

  useEffect(() => {
    let active = true;
    if (!coverUrl) {
      setAmbient((prev) =>
        prev.current === null
          ? prev
          : { current: null, previous: prev.current, epoch: prev.epoch + 1 },
      );
      return;
    }

    void buildAmbientThumb(coverUrl).then((thumb) => {
      if (!active || !thumb) return;
      setAmbient((prev) => {
        if (prev.current?.dataUrl === thumb.dataUrl) return prev;
        return {
          current: thumb,
          previous: prev.current,
          epoch: prev.epoch + 1,
        };
      });
    });

    return () => {
      active = false;
    };
  }, [coverUrl]);

  return ambient;
}

export function computeBackdropStageStyle(ambient: AmbientBackdropState): React.CSSProperties {
  // Deep dark-cinema backdrop calibration: keeps every cover moody, rich and velvety
  // from frame 1 (never washed-out bright) while preserving crisp white typography.
  const curLum = ambient.current?.luminance ?? 0.3;
  const curSat = ambient.current?.saturation ?? 0.35;
  const bgBrightness = Number((0.64 - Math.min(1, curLum) * 0.24).toFixed(3));
  const bgSaturate = Number((1.65 + Math.min(0.35, curSat * 0.55)).toFixed(2));
  const scrimCenter = Number((0.24 + Math.max(0, curLum - 0.28) * 0.32).toFixed(3));
  const scrimEdge = Number((0.54 + Math.max(0, curLum - 0.2) * 0.24).toFixed(3));
  const scrimRight = Number((0.4 + Math.max(0, curLum - 0.2) * 0.26).toFixed(3));

  return {
    '--np-bg-brightness': bgBrightness,
    '--np-bg-saturate': bgSaturate,
    '--np-scrim-center': scrimCenter,
    '--np-scrim-edge': scrimEdge,
    '--np-scrim-right': scrimRight,
  } as React.CSSProperties;
}

interface NowPlayingBackdropProps {
  ambient: AmbientBackdropState;
}

export const NowPlayingBackdrop: React.FC<NowPlayingBackdropProps> = React.memo(({ ambient }) => (
  <div className="np-ambient-mesh" aria-hidden="true">
    {ambient.previous && (
      <img
        src={ambient.previous.dataUrl}
        alt=""
        className="np-art-backdrop is-prev"
      />
    )}
    {ambient.current ? (
      <img
        key={`bg-${ambient.epoch}`}
        src={ambient.current.dataUrl}
        alt=""
        className="np-art-backdrop is-curr"
      />
    ) : (
      <>
        <div className="np-orb np-orb-1" />
        <div className="np-orb np-orb-2" />
        <div className="np-orb np-orb-3" />
      </>
    )}
    <div className="np-ambient-scrim" />
    <div className="np-ambient-grain" />
  </div>
));

NowPlayingBackdrop.displayName = 'NowPlayingBackdrop';
