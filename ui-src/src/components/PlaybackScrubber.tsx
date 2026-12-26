import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatDuration } from '@/utils/format';
import { prepareHiDpiCanvas } from '@/utils/canvasCurves';
import { clamp01 } from '@/utils/math';
import { usePlaybackTime } from '@/services/playbackClock';
import { getCachedWaveform, loadTrackWaveform } from '@/services/waveformCache';
import { toggleScrubberMode, useScrubberMode } from '@/services/scrubberPrefs';

interface PlaybackScrubberProps {
  variant: 'bar' | 'now-playing';
  trackPath?: string;
  trackSubsong?: number;
  fallbackDuration: number;
  losslessLabel?: string;
  centerSlot?: React.ReactNode;
  onSeek: (seconds: number) => Promise<void>;
}

const KEY_SEEK_STEP = 5;

function sampleEnvelope(peaks: number[], normX: number): number {
  const n = peaks.length;
  if (n === 0) return 0;
  const exact = normX * (n - 1);
  const lo = Math.floor(exact);
  const hi = Math.min(n - 1, lo + 1);
  const t = exact - lo;
  return peaks[lo] * (1 - t) + peaks[hi] * t;
}

/**
 * Draws a crisp, continuous HiDPI sculpted waveform silhouette (smooth mirrored envelope)
 * ONCE per track/resize — zero per-frame canvas redraws during playback!
 */
function paintSilhouetteCanvas(
  canvas: HTMLCanvasElement,
  peaks: number[],
  width: number,
  height: number,
  style: 'base' | 'played',
): void {
  const frame = prepareHiDpiCanvas(canvas, width, height);
  if (!frame) return;
  const { ctx } = frame;

  const centerY = height / 2;
  const maxHalfH = Math.max(4, height / 2 - 2);
  const minHalfH = 1.0;

  // Sample 1 point per CSS pixel for full Retina sharpness with subtle 3-tap smoothing
  const steps = Math.max(60, Math.min(width, 640));
  const xs = new Float32Array(steps);
  const hs = new Float32Array(steps);

  for (let i = 0; i < steps; i++) {
    const norm = steps > 1 ? i / (steps - 1) : 0;
    const prev = sampleEnvelope(peaks, Math.max(0, norm - 1 / steps));
    const curr = sampleEnvelope(peaks, norm);
    const next = sampleEnvelope(peaks, Math.min(1, norm + 1 / steps));
    const smooth = prev * 0.2 + curr * 0.6 + next * 0.2;
    // Slight perceptual expansion so dynamic contrasts read beautifully
    const sculpted = Math.pow(smooth, 1.15);
    xs[i] = norm * width;
    hs[i] = Math.max(minHalfH, sculpted * maxHalfH);
  }

  // Build closed mirrored envelope path (top contour left->right, bottom contour right->left)
  ctx.beginPath();
  ctx.moveTo(xs[0], centerY - hs[0]);
  for (let i = 1; i < steps; i++) {
    ctx.lineTo(xs[i], centerY - hs[i]);
  }
  for (let i = steps - 1; i >= 0; i--) {
    ctx.lineTo(xs[i], centerY + hs[i] * 0.72);
  }
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  if (style === 'played') {
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.78)');
    grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.96)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.56)');
  } else {
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.28)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.12)');
  }
  ctx.fillStyle = grad;
  ctx.fill();

  // Whisper-thin centerline anchors the waveform cleanly to the dark-cinema aesthetic
  ctx.fillStyle = style === 'played' ? 'rgba(255, 255, 255, 0.95)' : 'rgba(255, 255, 255, 0.22)';
  ctx.fillRect(0, centerY - 0.5, width, 1);

  ctx.restore();
}

export const PlaybackScrubber: React.FC<PlaybackScrubberProps> = React.memo(
  ({
    variant,
    trackPath,
    trackSubsong = 0,
    fallbackDuration,
    losslessLabel,
    centerSlot,
    onSeek,
  }) => {
    const { position, duration: clockDuration } = usePlaybackTime();
    const scrubberMode = useScrubberMode(variant);
    const isWaveMode = scrubberMode === 'waveform';

    const [isScrubbing, setIsScrubbing] = useState(false);
    const [scrubPos, setScrubPos] = useState(0);
    const [hoverRatio, setHoverRatio] = useState<number | null>(null);
    const [peaks, setPeaks] = useState<number[] | null>(() =>
      isWaveMode ? getCachedWaveform(trackPath, trackSubsong) : null,
    );
    const [trackWidth, setTrackWidth] = useState(0);

    const progressRef = useRef<HTMLDivElement>(null);
    const baseCanvasRef = useRef<HTMLCanvasElement>(null);
    const playedCanvasRef = useRef<HTMLCanvasElement>(null);
    const prevPosRef = useRef<number>(position);
    const activePointerIdRef = useRef<number | null>(null);

    const hasWaveform = isWaveMode && Boolean(peaks && peaks.length > 0);
    const canvasHeight = variant === 'now-playing' ? 32 : 20;

    // Cancel any active scrub / hover overlay immediately when the track changes
    useEffect(() => {
      setIsScrubbing(false);
      setHoverRatio(null);
      const pointerId = activePointerIdRef.current;
      activePointerIdRef.current = null;
      const el = progressRef.current;
      if (
        pointerId !== null &&
        el &&
        typeof el.hasPointerCapture === 'function' &&
        el.hasPointerCapture(pointerId)
      ) {
        el.releasePointerCapture(pointerId);
      }
    }, [trackPath, trackSubsong]);

    // Fetch / hydrate real 600-point RMS waveform (cached in RAM + IndexedDB forever after first play)
    useEffect(() => {
      if (!isWaveMode || !trackPath) {
        setPeaks(null);
        return;
      }

      const cached = getCachedWaveform(trackPath, trackSubsong);
      if (cached) {
        setPeaks(cached);
        return;
      }

      setPeaks(null);
      const controller = new AbortController();
      void loadTrackWaveform(trackPath, trackSubsong, controller.signal).then((loaded) => {
        if (!controller.signal.aborted && loaded) {
          setPeaks(loaded);
        }
      });

      return () => {
        controller.abort();
      };
    }, [isWaveMode, trackPath, trackSubsong]);

    // Track exact container pixel width in BOTH minimal and waveform modes
    // (drives HiDPI waveform canvas rendering and GPU translate3d playhead/thumb offsets)
    useEffect(() => {
      const el = progressRef.current;
      if (!el) return;
      const update = () => {
        const w = Math.floor(el.clientWidth || el.getBoundingClientRect().width);
        if (w > 0) setTrackWidth((prev) => (prev === w ? prev : w));
      };
      update();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, [variant, isWaveMode, hasWaveform]);

    // Paint static base & played silhouette canvases ONCE when track or width changes
    useEffect(() => {
      if (!hasWaveform || !peaks || trackWidth <= 0) return;
      if (baseCanvasRef.current) {
        paintSilhouetteCanvas(baseCanvasRef.current, peaks, trackWidth, canvasHeight, 'base');
      }
      if (playedCanvasRef.current) {
        paintSilhouetteCanvas(playedCanvasRef.current, peaks, trackWidth, canvasHeight, 'played');
      }
    }, [hasWaveform, peaks, trackWidth, canvasHeight]);

    const duration = clockDuration || fallbackDuration || 0;
    const displayPos = isScrubbing ? scrubPos : position;
    const remaining = Math.max(0, duration - displayPos);
    const progressRatio = duration > 0 ? clamp01(displayPos / duration) : 0;
    const progressPct = progressRatio * 100;

    // Smooth GPU linear glide during continuous playback; instant snap on seek/scrub/track reset
    const posDelta = displayPos - prevPosRef.current;
    const shouldGlide = !isScrubbing && posDelta >= 0 && posDelta < 0.8;

    useLayoutEffect(() => {
      prevPosRef.current = displayPos;
    }, [displayPos]);

    const computeRatioFromPointer = (clientX: number): number => {
      const el = progressRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return clamp01((clientX - rect.left) / rect.width);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (duration <= 0) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        void onSeek(Math.min(duration, displayPos + KEY_SEEK_STEP));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void onSeek(Math.max(0, displayPos - KEY_SEEK_STEP));
      } else if (e.key === 'Home') {
        e.preventDefault();
        void onSeek(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        void onSeek(Math.max(0, duration - 1));
      }
    };

    const releaseCaptureIfHeld = (el: HTMLDivElement, pointerId: number) => {
      if (typeof el.hasPointerCapture === 'function' && el.hasPointerCapture(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
      if (activePointerIdRef.current === pointerId) {
        activePointerIdRef.current = null;
      }
    };

    const sliderHandlers = {
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || duration <= 0) return;
        if (typeof e.currentTarget.setPointerCapture === 'function') {
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        activePointerIdRef.current = e.pointerId;
        const r = computeRatioFromPointer(e.clientX);
        setIsScrubbing(true);
        setScrubPos(r * duration);
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        if (!hasWaveform && !isScrubbing) return;
        const r = computeRatioFromPointer(e.clientX);
        if (hasWaveform && duration > 0) setHoverRatio(r);
        if (isScrubbing && duration > 0) {
          setScrubPos(r * duration);
        }
      },
      onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
        if (!isScrubbing) return;
        releaseCaptureIfHeld(e.currentTarget, e.pointerId);
        const r = computeRatioFromPointer(e.clientX);
        setIsScrubbing(false);
        void onSeek(r * duration);
      },
      onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => {
        releaseCaptureIfHeld(e.currentTarget, e.pointerId);
        setIsScrubbing(false);
        setHoverRatio(null);
      },
      onLostPointerCapture: () => {
        activePointerIdRef.current = null;
        setIsScrubbing(false);
        setHoverRatio(null);
      },
      onPointerLeave: () => {
        if (!isScrubbing) setHoverRatio(null);
      },
      onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => {
        e.preventDefault();
        toggleScrubberMode(variant);
      },
      onKeyDown: handleKeyDown,
      role: 'slider' as const,
      'aria-label': 'Playback position',
      'aria-valuemin': 0,
      'aria-valuemax': Math.round(duration),
      'aria-valuenow': Math.round(displayPos),
      tabIndex: 0,
      title: 'Click or drag to seek · Right-click to toggle Waveform / Minimal bar',
    };

    const waveformBody = (
      <div className="wave-stack" style={{ height: `${canvasHeight}px` }}>
        <canvas
          ref={baseCanvasRef}
          className="wave-canvas wave-canvas-base"
          style={{ height: `${canvasHeight}px` }}
        />
        <canvas
          ref={playedCanvasRef}
          className={`wave-canvas wave-canvas-played ${shouldGlide ? 'is-gliding' : ''}`}
          style={{
            height: `${canvasHeight}px`,
            clipPath: `inset(0 ${(100 - progressPct).toFixed(3)}% 0 0)`,
          }}
        />
        {duration > 0 && (
          <span
            className={`wave-playhead ${shouldGlide ? 'is-gliding' : ''}`}
            style={
              trackWidth > 0
                ? {
                    transform: `translate3d(${(progressRatio * trackWidth).toFixed(2)}px, 0, 0) translateX(-50%)`,
                  }
                : { left: `${progressPct.toFixed(3)}%` }
            }
            aria-hidden="true"
          />
        )}
        {hoverRatio !== null && duration > 0 && (
          <>
            <span
              className="wave-hover-line"
              style={{ left: `${(hoverRatio * 100).toFixed(3)}%` }}
              aria-hidden="true"
            />
            <span
              className="wave-hover-tip"
              style={{ left: `${Math.max(6, Math.min(94, hoverRatio * 100))}%` }}
              aria-hidden="true"
            >
              {formatDuration(hoverRatio * duration)}
            </span>
          </>
        )}
      </div>
    );

    if (variant === 'now-playing') {
      return (
        <div className="np-scrubber-block">
          <div
            ref={progressRef}
            className={`np-progress ${hasWaveform ? 'is-waveform' : ''} ${isScrubbing ? 'is-scrubbing' : ''}`}
            {...sliderHandlers}
          >
            {hasWaveform ? (
              waveformBody
            ) : (
              <div className="np-progress-track">
                <div
                  className={`np-progress-fill ${shouldGlide ? 'is-gliding' : ''}`}
                  style={{ transform: `scaleX(${progressRatio.toFixed(5)})` }}
                />
              </div>
            )}
          </div>

          <div className="np-time-row">
            <span>{formatDuration(displayPos)}</span>
            {centerSlot ??
              (losslessLabel && <span className="np-lossless-inline">{losslessLabel}</span>)}
            <span>-{formatDuration(remaining)}</span>
          </div>
        </div>
      );
    }

    return (
      <div className="pb-scrub-row">
        <span className="pb-time">{formatDuration(displayPos)}</span>
        <div
          ref={progressRef}
          className={`pb-progress ${hasWaveform ? 'is-waveform' : ''} ${isScrubbing ? 'is-scrubbing' : ''}`}
          {...sliderHandlers}
        >
          {hasWaveform ? (
            waveformBody
          ) : (
            <>
              <div className="pb-progress-track">
                <div
                  className={`pb-progress-fill ${shouldGlide ? 'is-gliding' : ''}`}
                  style={{ transform: `scaleX(${progressRatio.toFixed(5)})` }}
                />
              </div>
              <div
                className={`pb-progress-thumb ${shouldGlide ? 'is-gliding' : ''}`}
                style={
                  trackWidth > 0
                    ? {
                        transform: `translate3d(${(progressRatio * trackWidth).toFixed(2)}px, -50%, 0) translateX(-50%)`,
                      }
                    : { left: `${progressPct.toFixed(3)}%` }
                }
              />
            </>
          )}
        </div>
        <span className="pb-time">{formatDuration(duration)}</span>
      </div>
    );
  },
);

PlaybackScrubber.displayName = 'PlaybackScrubber';
