import React, { useEffect, useRef } from 'react';
import { subscribeAudioStream } from '@/services/audioEngine';
import { linearToDb } from '@/utils/audioMeters';

interface SignalOutputMeterProps {
  isPlaying: boolean;
  sampleRate: number;
  trackPath?: string;
}

const METER_FLOOR_DB = -60;
const HOLD_MS = 1100;

function dbToNorm(db: number): number {
  if (!Number.isFinite(db) || db <= METER_FLOOR_DB) return 0;
  if (db >= 0) return 1;
  return (db - METER_FLOOR_DB) / -METER_FLOOR_DB;
}

function drawTrackBar(
  ctx: CanvasRenderingContext2D,
  w: number,
  y: number,
  h: number,
  levelNorm: number,
  holdNorm: number,
  fillGrad: CanvasGradient,
): void {
  const r = h / 2;

  // Base whisper-fine resting rail
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.roundRect(0, y, w, h, r);
  ctx.fill();

  // Active level fill (pre-cached width-keyed gradient)
  if (levelNorm > 0.004) {
    const fillW = Math.max(h, levelNorm * w);
    ctx.fillStyle = fillGrad;
    ctx.beginPath();
    ctx.roundRect(0, y, fillW, h, r);
    ctx.fill();
  }

  // Peak-hold micro tick
  if (holdNorm > 0.02) {
    const hx = Math.min(w - 1.5, Math.max(0, holdNorm * w - 1.5));
    ctx.fillStyle =
      holdNorm >= 0.995
        ? '#ff6b6b'
        : holdNorm >= 0.88
          ? 'rgba(246, 224, 174, 0.95)'
          : 'rgba(255, 255, 255, 0.72)';
    ctx.fillRect(hx, y - 0.5, 1.5, h + 1);
  }
}

function foldPlanesPeak(planes: readonly Float32Array[]): { lPk: number; rPk: number } {
  const chCount = planes.length;
  let lPk = 0;
  let rPk = 0;

  for (let c = 0; c < chCount; c++) {
    const plane = planes[c];
    let chPk = 0;
    for (let i = 0; i < plane.length; i++) {
      const a = Math.abs(plane[i]);
      if (a > chPk) chPk = a;
    }

    if (c === 0) {
      if (chPk > lPk) lPk = chPk;
      if (chCount === 1 && chPk > rPk) rPk = chPk;
    } else if (c === 1) {
      if (chPk > rPk) rPk = chPk;
    } else if (chCount === 4) {
      // Quad layout: Back Left (2) -> L, Back Right (3) -> R
      if (c === 2) {
        if (chPk > lPk) lPk = chPk;
      } else if (chPk > rPk) {
        rPk = chPk;
      }
    } else if (c === 2 || c === 3) {
      // Center / LFE in 3.0, 5.1, 7.1 fold equally into L and R
      if (chPk > lPk) lPk = chPk;
      if (chPk > rPk) rPk = chPk;
    } else if (c % 2 === 0) {
      if (chPk > lPk) lPk = chPk;
    } else if (chPk > rPk) {
      rPk = chPk;
    }
  }

  return { lPk, rPk };
}

export const SignalOutputMeter: React.FC<SignalOutputMeterProps> = React.memo(
  ({ isPlaying, sampleRate, trackPath }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const readoutRef = useRef<HTMLSpanElement>(null);
    const isPlayingRef = useRef(isPlaying);
    isPlayingRef.current = isPlaying;
    const sampleRateRef = useRef(sampleRate);
    sampleRateRef.current = sampleRate;
    const startLoopRef = useRef<(() => void) | null>(null);

    const stateRef = useRef({
      lDb: METER_FLOOR_DB,
      rDb: METER_FLOOR_DB,
      lHoldDb: METER_FLOOR_DB,
      rHoldDb: METER_FLOOR_DB,
      lHoldUntil: 0,
      rHoldUntil: 0,
      clipped: false,
      lastTextAt: 0,
    });

    // Reset peaks cleanly on track change
    useEffect(() => {
      const s = stateRef.current;
      s.lHoldDb = METER_FLOOR_DB;
      s.rHoldDb = METER_FLOOR_DB;
      s.clipped = false;
      if (readoutRef.current) {
        readoutRef.current.textContent = '−∞ dB';
        readoutRef.current.classList.remove('is-hot', 'is-clip');
      }
    }, [trackPath]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      let alive = true;
      let rafId: number | null = null;
      let widthCss = 0;
      let heightCss = 22;
      let gradCache: {
        ctx: CanvasRenderingContext2D;
        width: number;
        normalGrad: CanvasGradient;
        clipGrad: CanvasGradient;
      } | null = null;

      const getBarGradients = (ctx: CanvasRenderingContext2D, w: number) => {
        if (gradCache && gradCache.ctx === ctx && gradCache.width === w) {
          return gradCache;
        }
        const normalGrad = ctx.createLinearGradient(0, 0, w, 0);
        normalGrad.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
        normalGrad.addColorStop(0.76, 'rgba(255, 255, 255, 0.88)');
        normalGrad.addColorStop(0.9, 'rgba(246, 224, 174, 0.94)');
        normalGrad.addColorStop(1, 'rgba(246, 224, 174, 0.98)');

        const clipGrad = ctx.createLinearGradient(0, 0, w, 0);
        clipGrad.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
        clipGrad.addColorStop(0.76, 'rgba(255, 255, 255, 0.88)');
        clipGrad.addColorStop(0.9, 'rgba(246, 224, 174, 0.94)');
        clipGrad.addColorStop(1, '#ff6b6b');

        gradCache = { ctx, width: w, normalGrad, clipGrad };
        return gradCache;
      };

      const syncCanvasSize = () => {
        const rect = canvas.getBoundingClientRect();
        widthCss = Math.max(40, Math.round(rect.width));
        heightCss = Math.max(18, Math.round(rect.height || 22));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const pw = Math.round(widthCss * dpr);
        const ph = Math.round(heightCss * dpr);
        if (canvas.width !== pw || canvas.height !== ph) {
          canvas.width = pw;
          canvas.height = ph;
        }
      };

      const paint = () => {
        const ctx = canvas.getContext('2d');
        if (!ctx || widthCss <= 0) return;
        const dpr = canvas.width / widthCss;
        const { normalGrad, clipGrad } = getBarGradients(ctx, widthCss);
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, widthCss, heightCss);

        const s = stateRef.current;
        const barH = 2;
        const topY = Math.round(heightCss * 0.28) - 1;
        const botY = Math.round(heightCss * 0.72) - 1;

        // Subtle reference ticks (-24, -12, -6 dB) in center gap
        const midY = Math.round((topY + barH + botY) / 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        for (const tickDb of [-24, -12, -6]) {
          const tx = Math.round(dbToNorm(tickDb) * widthCss);
          ctx.fillRect(tx, midY, 1, 1.5);
        }

        drawTrackBar(
          ctx,
          widthCss,
          topY,
          barH,
          dbToNorm(s.lDb),
          dbToNorm(s.lHoldDb),
          s.lDb >= -0.15 ? clipGrad : normalGrad,
        );
        drawTrackBar(
          ctx,
          widthCss,
          botY,
          barH,
          dbToNorm(s.rDb),
          dbToNorm(s.rHoldDb),
          s.rDb >= -0.15 ? clipGrad : normalGrad,
        );

        ctx.restore();
      };

      syncCanvasSize();
      paint();

      const ro =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              syncCanvasSize();
              paint();
            })
          : null;
      ro?.observe(canvas);

      const pcmStream = subscribeAudioStream({ bufferSeconds: 0.2, interval: 0.033 });
      if (!pcmStream) {
        return () => {
          alive = false;
          ro?.disconnect();
        };
      }

      let pcmReady = false;
      void pcmStream.ready.then((outcome) => {
        if (!alive) return;
        pcmReady = outcome.ok;
      });

      const isCurrentlySettledIdle = () => {
        const s = stateRef.current;
        return (
          !isPlayingRef.current &&
          s.lDb <= METER_FLOOR_DB + 0.1 &&
          s.rDb <= METER_FLOOR_DB + 0.1 &&
          s.lHoldDb <= METER_FLOOR_DB + 0.1 &&
          s.rHoldDb <= METER_FLOOR_DB + 0.1
        );
      };

      const tick = (now: number) => {
        if (!alive || document.hidden) {
          rafId = null;
          return;
        }
        const s = stateRef.current;

        let gotAudio = false;
        if (pcmReady && !pcmStream.ended && isPlayingRef.current) {
          const chunk = pcmStream.read();
          if (chunk && chunk.planes.length > 0 && chunk.planes[0].length > 0) {
            gotAudio = true;
            const { lPk, rPk } = foldPlanesPeak(chunk.planes);

            const instL = linearToDb(lPk, METER_FLOOR_DB);
            const instR = linearToDb(rPk, METER_FLOOR_DB);

            s.lDb = instL > s.lDb ? s.lDb * 0.25 + instL * 0.75 : s.lDb * 0.84 + instL * 0.16;
            s.rDb = instR > s.rDb ? s.rDb * 0.25 + instR * 0.75 : s.rDb * 0.84 + instR * 0.16;

            if (instL >= s.lHoldDb) {
              s.lHoldDb = instL;
              s.lHoldUntil = now + HOLD_MS;
            }
            if (instR >= s.rHoldDb) {
              s.rHoldDb = instR;
              s.rHoldUntil = now + HOLD_MS;
            }
            if (instL >= -0.1 || instR >= -0.1) {
              s.clipped = true;
            }
          }
        }

        if (!gotAudio) {
          const decay = isPlayingRef.current ? 1.15 : 2.2;
          s.lDb = Math.max(METER_FLOOR_DB, s.lDb - decay);
          s.rDb = Math.max(METER_FLOOR_DB, s.rDb - decay);
        }

        if (now > s.lHoldUntil && s.lHoldDb > METER_FLOOR_DB) {
          s.lHoldDb = Math.max(METER_FLOOR_DB, s.lHoldDb - 0.45);
        }
        if (now > s.rHoldUntil && s.rHoldDb > METER_FLOOR_DB) {
          s.rHoldDb = Math.max(METER_FLOOR_DB, s.rHoldDb - 0.45);
        }

        paint();

        // Throttle DOM numeric readout updates (~10 Hz, zero React re-renders)
        if (readoutRef.current && now - s.lastTextAt >= 95) {
          s.lastTextAt = now;
          const peakNow = Math.max(s.lDb, s.rDb);
          if (peakNow <= METER_FLOOR_DB + 0.5) {
            readoutRef.current.textContent = '−∞ dB';
            readoutRef.current.classList.remove('is-hot', 'is-clip');
          } else {
            readoutRef.current.textContent = `${peakNow.toFixed(1)} dB`;
            readoutRef.current.classList.toggle('is-clip', peakNow >= -0.15);
            readoutRef.current.classList.toggle('is-hot', peakNow >= -6 && peakNow < -0.15);
          }
        }

        if (!isCurrentlySettledIdle()) {
          rafId = requestAnimationFrame(tick);
        } else {
          rafId = null;
          if (readoutRef.current) {
            readoutRef.current.textContent = '−∞ dB';
            readoutRef.current.classList.remove('is-hot', 'is-clip');
          }
        }
      };

      const startLoop = () => {
        if (!alive || rafId !== null || document.hidden) return;
        rafId = requestAnimationFrame(tick);
      };
      startLoopRef.current = startLoop;

      const onVisibilityChange = () => {
        if (document.hidden) {
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
        } else if (isPlayingRef.current || !isCurrentlySettledIdle()) {
          startLoop();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      if (isPlayingRef.current && !document.hidden) {
        startLoop();
      }

      return () => {
        alive = false;
        startLoopRef.current = null;
        document.removeEventListener('visibilitychange', onVisibilityChange);
        ro?.disconnect();
        if (rafId !== null) cancelAnimationFrame(rafId);
        pcmStream.unsubscribe();
      };
    }, []);

    // Wake animation loop whenever playback starts (and let it glide down to idle on pause)
    useEffect(() => {
      if (isPlaying) {
        startLoopRef.current?.();
      }
    }, [isPlaying]);

    return (
      <div className="signal-meter" aria-label="Live stereo output level">
        <div className="signal-meter-channels" aria-hidden="true">
          <span>L</span>
          <span>R</span>
        </div>
        <canvas ref={canvasRef} className="signal-meter-canvas" />
        <span ref={readoutRef} className="signal-meter-readout">
          −∞ dB
        </span>
      </div>
    );
  },
);

SignalOutputMeter.displayName = 'SignalOutputMeter';
