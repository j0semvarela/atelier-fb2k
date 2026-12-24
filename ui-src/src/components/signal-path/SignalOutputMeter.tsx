import React, { useEffect, useRef } from 'react';
import type { PcmStream } from 'foo-webview-sdk';
import { subscribeAudioStream } from '@/services/audioEngine';
import type { PostDspFormat } from '@/services/signalPath';
import { linearToDb } from '@/utils/audioMeters';

interface SignalOutputMeterProps {
  isPlaying: boolean;
  sampleRate: number;
  trackPath?: string;
  trackSubsong?: number;
  onPostDspFormatChange?: (fmt: PostDspFormat | null) => void;
}

const METER_FLOOR_DB = -60;
const HOLD_MS = 1100;
const REF_DT_SEC = 1 / 60;
const MAX_DT_SEC = 0.1;
const MAX_DRAIN_CHUNKS = 32;

function canonicalTrackId(trackPath?: string, trackSubsong?: number): string {
  if (!trackPath) return '';
  if (/\|subsong:\d+$/i.test(trackPath)) return trackPath;
  const safeSubsong =
    typeof trackSubsong === 'number' && Number.isInteger(trackSubsong) && trackSubsong > 0
      ? trackSubsong
      : 0;
  return safeSubsong > 0 ? `${trackPath}|subsong:${safeSubsong}` : trackPath;
}

function drainStreamBacklog(stream: PcmStream | null): void {
  if (!stream || stream.ended) return;
  for (let i = 0; i < MAX_DRAIN_CHUNKS; i++) {
    if (!stream.read()) break;
  }
}

function dbToNorm(db: number): number {
  if (!Number.isFinite(db) || db <= METER_FLOOR_DB) return 0;
  if (db >= 0) return 1;
  return (db - METER_FLOOR_DB) / -METER_FLOOR_DB;
}

const METER_SCALE_TICKS = [-48, -36, -24, -12, -6, -3, 0] as const;
const METER_MAJOR_TICKS = new Set<number>([-48, -24, -12, -6, 0]);
const METER_SCALE_LABELS = [
  { db: -48, label: '-48' },
  { db: -24, label: '-24' },
  { db: -12, label: '-12' },
  { db: -6, label: '-6' },
  { db: 0, label: '0' },
] as const;

function drawTrackBar(
  ctx: CanvasRenderingContext2D,
  w: number,
  y: number,
  h: number,
  levelNorm: number,
  holdNorm: number,
  fillGrad: CanvasGradient,
): void {
  const r = Math.min(1, h / 2);

  // Base whisper-fine resting instrument rail
  ctx.fillStyle = 'rgba(255, 255, 255, 0.085)';
  ctx.beginPath();
  ctx.roundRect(0, y, w, h, r);
  ctx.fill();

  // Active level fill (pre-cached width-keyed gradient, zero DOM layout churn)
  if (levelNorm > 0.004) {
    const fillW = Math.max(h, levelNorm * w);
    ctx.fillStyle = fillGrad;
    ctx.beginPath();
    ctx.roundRect(0, y, fillW, h, r);
    ctx.fill();
  }

  // Peak-hold precision micro tick
  if (holdNorm > 0.02) {
    const hx = Math.min(w - 1.5, Math.max(0, holdNorm * w - 1.5));
    ctx.fillStyle =
      holdNorm >= 0.995
        ? '#ff6b6b'
        : holdNorm >= 0.88
          ? 'rgba(246, 224, 174, 0.96)'
          : 'rgba(255, 255, 255, 0.82)';
    ctx.fillRect(hx, y - 1, 1.5, h + 2);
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
    } else if (chCount >= 6 && c === 3) {
      // Exclude LFE (.1) from L/R peak bars so sub-bass bursts never trigger false L/R clip warnings
      continue;
    } else if (c === 2 || (c === 3 && chCount < 6)) {
      // Center in 3.0, 5.0, 5.1, 7.1 folds 1:1 into L and R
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
  ({ isPlaying, sampleRate, trackPath, trackSubsong, onPostDspFormatChange }) => {
    const trackId = canonicalTrackId(trackPath, trackSubsong);
    const prevTrackIdRef = useRef<string>(trackId);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const readoutRef = useRef<HTMLSpanElement>(null);
    const isPlayingRef = useRef(isPlaying);
    isPlayingRef.current = isPlaying;
    const sampleRateRef = useRef(sampleRate);
    sampleRateRef.current = sampleRate;
    const onPostDspFormatChangeRef = useRef(onPostDspFormatChange);
    onPostDspFormatChangeRef.current = onPostDspFormatChange;
    const lastReportedFmtRef = useRef<PostDspFormat | null>(null);
    const pcmStreamRef = useRef<PcmStream | null>(null);
    const startLoopRef = useRef<(() => void) | null>(null);

    const emitPostDspFormat = (next: PostDspFormat | null) => {
      const prev = lastReportedFmtRef.current;
      if (
        prev === next ||
        (prev && next && prev.sampleRate === next.sampleRate && prev.channels === next.channels)
      ) {
        return;
      }
      lastReportedFmtRef.current = next;
      onPostDspFormatChangeRef.current?.(next);
    };

    const stateRef = useRef({
      lDb: METER_FLOOR_DB,
      rDb: METER_FLOOR_DB,
      lHoldDb: METER_FLOOR_DB,
      rHoldDb: METER_FLOOR_DB,
      lHoldUntil: 0,
      rHoldUntil: 0,
      lastTextAt: 0,
      lastTickAt: null as number | null,
    });

    // Reset peaks and drain any stale ring backlog cleanly on track/subsong change
    useEffect(() => {
      if (prevTrackIdRef.current !== trackId) {
        prevTrackIdRef.current = trackId;
        drainStreamBacklog(pcmStreamRef.current);
      }
      const s = stateRef.current;
      s.lDb = METER_FLOOR_DB;
      s.rDb = METER_FLOOR_DB;
      s.lHoldDb = METER_FLOOR_DB;
      s.rHoldDb = METER_FLOOR_DB;
      s.lHoldUntil = 0;
      s.rHoldUntil = 0;
      s.lastTickAt = null;
      if (readoutRef.current) {
        readoutRef.current.textContent = '−∞ dB';
        readoutRef.current.classList.remove('is-hot', 'is-clip');
      }
    }, [trackId]);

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
        const rawDpr = window.devicePixelRatio;
        const dpr = Number.isFinite(rawDpr) && rawDpr > 0 ? Math.min(rawDpr, 2) : 1;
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
        const barH = 3;
        const topY = Math.round(heightCss * 0.25) - 1;
        const botY = Math.round(heightCss * 0.75) - 2;

        // Subtle mastering console reference ticks in center gap
        const midY = Math.round((topY + barH + botY) / 2);
        for (const tickDb of METER_SCALE_TICKS) {
          const isMajor = METER_MAJOR_TICKS.has(tickDb);
          const rawX = Math.round(dbToNorm(tickDb) * widthCss);
          const tx = Math.min(widthCss - 1, Math.max(0, rawX));
          ctx.fillStyle =
            tickDb === 0
              ? 'rgba(246, 224, 174, 0.36)'
              : isMajor
                ? 'rgba(255, 255, 255, 0.2)'
                : 'rgba(255, 255, 255, 0.1)';
          ctx.fillRect(tx, isMajor ? midY - 1 : midY, 1, isMajor ? 2.5 : 1.5);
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
        emitPostDspFormat(null);
        return () => {
          alive = false;
          ro?.disconnect();
        };
      }
      pcmStreamRef.current = pcmStream;

      const publishCurrentStreamFormat = () => {
        if (!alive || !isPlayingRef.current || pcmStream.ended) {
          emitPostDspFormat(null);
          return;
        }
        const fmt = pcmStream.format;
        if (fmt && fmt.sampleRate > 0 && fmt.channels > 0) {
          emitPostDspFormat({ sampleRate: fmt.sampleRate, channels: fmt.channels });
        }
      };

      const offFormat = pcmStream.onFormat((fmt) => {
        if (!alive) return;
        if (isPlayingRef.current && fmt.sampleRate > 0 && fmt.channels > 0) {
          emitPostDspFormat({ sampleRate: fmt.sampleRate, channels: fmt.channels });
        }
      });

      const offEnded = pcmStream.onEnded(() => {
        if (!alive) return;
        emitPostDspFormat(null);
      });

      let pcmReady = false;
      void pcmStream.ready.then((outcome) => {
        if (!alive) return;
        pcmReady = outcome.ok;
        if (outcome.ok) {
          publishCurrentStreamFormat();
        } else {
          emitPostDspFormat(null);
        }
      });

      publishCurrentStreamFormat();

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
          stateRef.current.lastTickAt = null;
          rafId = null;
          return;
        }
        const s = stateRef.current;
        const rawDtSec = s.lastTickAt === null ? REF_DT_SEC : (now - s.lastTickAt) / 1000;
        const dtSec =
          Number.isFinite(rawDtSec) && rawDtSec > 0 ? Math.min(rawDtSec, MAX_DT_SEC) : REF_DT_SEC;
        s.lastTickAt = now;
        const dtFrames = dtSec * 60;

        let gotAudio = false;
        if (pcmReady && !pcmStream.ended && isPlayingRef.current) {
          const chunk = pcmStream.read();
          if (chunk && chunk.planes.length > 0 && chunk.planes[0].length > 0) {
            gotAudio = true;
            const { lPk, rPk } = foldPlanesPeak(chunk.planes);

            const instL = linearToDb(lPk, METER_FLOOR_DB);
            const instR = linearToDb(rPk, METER_FLOOR_DB);

            const attackKeep = Math.pow(0.25, dtFrames);
            const releaseKeep = Math.pow(0.84, dtFrames);
            s.lDb =
              instL > s.lDb
                ? s.lDb * attackKeep + instL * (1 - attackKeep)
                : s.lDb * releaseKeep + instL * (1 - releaseKeep);
            s.rDb =
              instR > s.rDb
                ? s.rDb * attackKeep + instR * (1 - attackKeep)
                : s.rDb * releaseKeep + instR * (1 - releaseKeep);

            if (instL >= s.lHoldDb) {
              s.lHoldDb = instL;
              s.lHoldUntil = now + HOLD_MS;
            }
            if (instR >= s.rHoldDb) {
              s.rHoldDb = instR;
              s.rHoldUntil = now + HOLD_MS;
            }
          }
        }

        if (!gotAudio) {
          const decay = (isPlayingRef.current ? 1.15 : 2.2) * dtFrames;
          s.lDb = Math.max(METER_FLOOR_DB, s.lDb - decay);
          s.rDb = Math.max(METER_FLOOR_DB, s.rDb - decay);
        }

        const holdFall = 0.45 * dtFrames;
        if (now > s.lHoldUntil && s.lHoldDb > METER_FLOOR_DB) {
          s.lHoldDb = Math.max(METER_FLOOR_DB, s.lHoldDb - holdFall);
        }
        if (now > s.rHoldUntil && s.rHoldDb > METER_FLOOR_DB) {
          s.rHoldDb = Math.max(METER_FLOOR_DB, s.rHoldDb - holdFall);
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
          s.lastTickAt = null;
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
        pcmStreamRef.current = null;
        document.removeEventListener('visibilitychange', onVisibilityChange);
        ro?.disconnect();
        if (rafId !== null) cancelAnimationFrame(rafId);
        offFormat();
        offEnded();
        emitPostDspFormat(null);
        pcmStream.unsubscribe();
      };
    }, []);

    // Wake animation loop whenever playback starts; report null post-DSP format immediately on pause
    useEffect(() => {
      if (isPlaying) {
        startLoopRef.current?.();
        const stream = pcmStreamRef.current;
        if (stream && !stream.ended && stream.format) {
          const { sampleRate: sr, channels: ch } = stream.format;
          if (sr > 0 && ch > 0) {
            emitPostDspFormat({ sampleRate: sr, channels: ch });
          }
        }
      } else {
        emitPostDspFormat(null);
      }
    }, [isPlaying]);

    return (
      <div className="signal-meter-wrap">
        <div className="signal-meter-head">
          <div className="signal-meter-title">Post-DSP Level (Pre-RG / Pre-Vol)</div>
        </div>
        <div className="signal-meter" aria-label="Post-DSP Level (Pre-RG / Pre-Vol)">
          <div className="signal-meter-channels" aria-hidden="true">
            <span>L</span>
            <span>R</span>
          </div>
          <div className="signal-meter-track">
            <canvas ref={canvasRef} className="signal-meter-canvas" />
            <div className="signal-meter-scale" aria-hidden="true">
              {METER_SCALE_LABELS.map((tick) => (
                <span
                  key={tick.db}
                  className={`signal-meter-scale-mark ${tick.db === 0 ? 'is-zero' : ''}`}
                  style={{ left: `${dbToNorm(tick.db) * 100}%` }}
                >
                  {tick.label}
                </span>
              ))}
            </div>
          </div>
          <span ref={readoutRef} className="signal-meter-readout">
            −∞ dB
          </span>
        </div>
      </div>
    );
  },
);

SignalOutputMeter.displayName = 'SignalOutputMeter';
