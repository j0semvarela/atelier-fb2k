import React, { useEffect, useState } from 'react';
import { buildAmbientThumb, type AmbientThumbInfo } from '@/utils/ambientThumb';

export type { AmbientThumbInfo };

export interface AmbientBackdropState {
  current: AmbientThumbInfo | null;
  previous: AmbientThumbInfo | null;
  epoch: number;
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
