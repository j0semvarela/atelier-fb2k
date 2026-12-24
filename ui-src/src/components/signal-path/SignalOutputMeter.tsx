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

export const METER_FLOOR_DB = -60;
export const DYNAMICS_WINDOW_MS = 8000;
export const DYNAMICS_SAMPLE_INTERVAL_MS = 50;
export const DYNAMICS_CAPACITY = Math.round(DYNAMICS_WINDOW_MS / DYNAMICS_SAMPLE_INTERVAL_MS);

const HOLD_MS = 1100;
const REF_DT_SEC = 1 / 60;
const MAX_DT_SEC = 0.1;
const MAX_DRAIN_CHUNKS = 32;
const SILENCE_SETTLE_MS = 1500;
const WARN_PEAK_DB = -0.5;
const CLIP_PEAK_DB = -0.15;

export const METER_SCALE_TICKS = [-48, -36, -24, -12, -6, -3, 0] as const;
const METER_MAJOR_TICKS = new Set<number>([-48, -24, -12, -6, -3, 0]);
export const METER_SCALE_LABELS = [
  { db: -48, label: '-48' },
  { db: -24, label: '-24' },
  { db: -12, label: '-12' },
  { db: -6, label: '-6' },
  { db: -3, label: '-3' },
  { db: 0, label: '0' },
] as const;

export interface DynamicsRing {
  buffer: Float32Array;
  head: number;
  count: number;
  lastSampleAt: number | null;
}

/** Projects a dBFS reading in [METER_FLOOR_DB, 0] to normalized [0, 1]. */
export function dbToMeterNorm(db: number): number {
  if (!Number.isFinite(db) || db <= METER_FLOOR_DB) return 0;
  if (db >= 0) return 1;
  return (db - METER_FLOOR_DB) / -METER_FLOOR_DB;
}

/** Clamps frame delta time (ms) into safe seconds `(0, MAX_DT_SEC]`. */
export function clampMeterDtSec(rawDtMs: number): number {
  const sec = rawDtMs / 1000;
  if (!Number.isFinite(sec) || sec <= 0) return REF_DT_SEC;
  return Math.min(sec, MAX_DT_SEC);
}

/** Creates a preallocated fixed-size ring buffer for the 8s dynamics envelope. */
export function createDynamicsRing(capacity = DYNAMICS_CAPACITY): DynamicsRing {
  return {
    buffer: new Float32Array(capacity),
    head: 0,
    count: 0,
    lastSampleAt: null,
  };
}

/** Clears the 8s dynamics ring buffer without reallocating. */
export function resetDynamicsRing(ring: DynamicsRing): void {
  ring.buffer.fill(0);
  ring.head = 0;
  ring.count = 0;
  ring.lastSampleAt = null;
}

/**
 * Timestamp-driven sampler for the 8s dynamics envelope ring buffer.
 * Zero allocations; writes at most once per `DYNAMICS_SAMPLE_INTERVAL_MS`.
 */
export function pushDynamicsSample(ring: DynamicsRing, nowMs: number, peakDb: number): boolean {
  if (!Number.isFinite(nowMs)) return false;
  if (
    ring.lastSampleAt !== null &&
    nowMs >= ring.lastSampleAt &&
    nowMs - ring.lastSampleAt < DYNAMICS_SAMPLE_INTERVAL_MS
  ) {
    return false;
  }
  const norm = dbToMeterNorm(peakDb);
  ring.buffer[ring.head] = norm;
  ring.head = (ring.head + 1) % ring.buffer.length;
  if (ring.count < ring.buffer.length) {
    ring.count += 1;
  }
  ring.lastSampleAt = nowMs;
  return true;
}

/** Copies ring buffer samples chronologically (oldest -> newest) into `out`. */
export function getDynamicsChronological(ring: DynamicsRing, out: Float32Array): number {
  const n = Math.min(ring.count, out.length);
  const cap = ring.buffer.length;
  const start = (ring.head - n + cap) % cap;
  for (let i = 0; i < n; i++) {
    out[i] = ring.buffer[(start + i) % cap];
  }
  return n;
}

interface MeterPalette {
  fg: string;
  pure: string;
  warn: string;
  clip: string;
}

/**
 * Resolves CSS design tokens ONCE (never inside the rAF callback).
 * Falls back cleanly to monochrome `'white'` when CSS custom properties are
 * unavailable (e.g. `jsdom`/`happy-dom`).
 */
function resolveMeterPalette(el: Element): MeterPalette {
  const fallback: MeterPalette = {
    fg: 'white',
    pure: 'white',
    warn: 'white',
    clip: 'white',
  };
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return fallback;
  }
  try {
    const cs = window.getComputedStyle(el);
    const fg = cs.getPropertyValue('--text-primary').trim() || 'white';
    const pure = cs.getPropertyValue('--bitperfect').trim() || fg;
    const warn = cs.getPropertyValue('--tone-warn').trim() || fg;
    const clip = cs.getPropertyValue('--accent-bright').trim() || warn;
    return { fg, pure, warn, clip };
  } catch {
    return fallback;
  }
}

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

function fillRoundedOrRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  } else {
    ctx.fillRect(x, y, w, h);
  }
}

function drawTrackBar(
  ctx: CanvasRenderingContext2D,
  xOffset: number,
  w: number,
  y: number,
  h: number,
  levelNorm: number,
  holdNorm: number,
  levelDb: number,
  holdDb: number,
  palette: MeterPalette,
): void {
  const r = Math.min(1, h / 2);

  // Subtle resting rail
  ctx.save();
  ctx.globalAlpha = 0.09;
  ctx.fillStyle = palette.pure;
  fillRoundedOrRect(ctx, xOffset, y, w, h, r);

  // Active level fill (strictly monochrome; warning token only near clipping >= -0.5 dB)
  if (levelNorm > 0.004) {
    const fillW = Math.max(h, levelNorm * w);
    ctx.globalAlpha = levelDb >= WARN_PEAK_DB ? 0.96 : 0.88;
    ctx.fillStyle =
      levelDb >= CLIP_PEAK_DB
        ? palette.clip
        : levelDb >= WARN_PEAK_DB
          ? palette.warn
          : palette.pure;
    fillRoundedOrRect(ctx, xOffset, y, fillW, h, r);
  }

  // Peak-hold precision micro tick
  if (holdNorm > 0.02) {
    const hx = xOffset + Math.min(w - 1.5, Math.max(0, holdNorm * w - 1.5));
    ctx.globalAlpha = holdDb >= WARN_PEAK_DB ? 1 : 0.9;
    ctx.fillStyle =
      holdDb >= CLIP_PEAK_DB ? palette.clip : holdDb >= WARN_PEAK_DB ? palette.warn : palette.pure;
    ctx.fillRect(hx, y - 1, 1.5, h + 2);
  }
  ctx.restore();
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

function formatDbText(db: number): string {
  if (!Number.isFinite(db) || db <= METER_FLOOR_DB + 0.5) return '−∞ dB';
  return `${db.toFixed(1)} dB`;
}

function isReducedMotionPreferred(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const SignalOutputMeter: React.FC<SignalOutputMeterProps> = React.memo(
  ({ isPlaying, sampleRate, trackPath, trackSubsong, onPostDspFormatChange }) => {
    const trackId = canonicalTrackId(trackPath, trackSubsong);
    const prevTrackIdRef = useRef<string>(trackId);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const readoutRef = useRef<HTMLSpanElement>(null);
    const peakReadoutRef = useRef<HTMLSpanElement>(null);
    const isPlayingRef = useRef(isPlaying);
    isPlayingRef.current = isPlaying;
    const sampleRateRef = useRef(sampleRate);
    sampleRateRef.current = sampleRate;
    const hasTrackRef = useRef(Boolean(trackId));
    hasTrackRef.current = Boolean(trackId);
    const onPostDspFormatChangeRef = useRef(onPostDspFormatChange);
    onPostDspFormatChangeRef.current = onPostDspFormatChange;
    const lastReportedFmtRef = useRef<PostDspFormat | null>(null);
    const pcmStreamRef = useRef<PcmStream | null>(null);
    const startLoopRef = useRef<(() => void) | null>(null);
    const stopLoopRef = useRef<((freeze?: boolean) => void) | null>(null);
    const paintRef = useRef<(() => void) | null>(null);

    const dynamicsRef = useRef<DynamicsRing>(createDynamicsRing());
    const scratchTraceRef = useRef<Float32Array>(new Float32Array(DYNAMICS_CAPACITY));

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
      sessionPeakDb: METER_FLOOR_DB,
      lHoldUntil: 0,
      rHoldUntil: 0,
      lastTextAt: 0,
      lastTickAt: null as number | null,
      silenceSince: null as number | null,
    });

    const syncDomReadouts = (forcePeakZero?: boolean) => {
      const s = stateRef.current;
      if (readoutRef.current) {
        const peakNow = forcePeakZero ? METER_FLOOR_DB : Math.max(s.lDb, s.rDb);
        readoutRef.current.textContent = formatDbText(peakNow);
        readoutRef.current.classList.toggle('is-clip', peakNow >= CLIP_PEAK_DB);
        readoutRef.current.classList.toggle(
          'is-hot',
          peakNow >= WARN_PEAK_DB && peakNow < CLIP_PEAK_DB,
        );
      }
      if (peakReadoutRef.current) {
        const held = forcePeakZero ? METER_FLOOR_DB : s.sessionPeakDb;
        peakReadoutRef.current.textContent = formatDbText(held);
        peakReadoutRef.current.classList.toggle('is-warn', held >= WARN_PEAK_DB);
        peakReadoutRef.current.classList.toggle('is-clip', held >= CLIP_PEAK_DB);
      }
    };

    // Reset peaks, ring buffer, and drain any stale backlog on idle or track/subsong change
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
      s.sessionPeakDb = METER_FLOOR_DB;
      s.lHoldUntil = 0;
      s.rHoldUntil = 0;
      s.lastTickAt = null;
      s.silenceSince = null;
      resetDynamicsRing(dynamicsRef.current);
      syncDomReadouts(true);
      paintRef.current?.();
      if (!trackId) {
        stopLoopRef.current?.(false);
      }
    }, [trackId]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      let alive = true;
      let rafId: number | null = null;
      let widthCss = 0;
      let heightCss = 104;
      let reducedMotion = isReducedMotionPreferred();
      // Cached palette resolved strictly outside the rAF loop
      let palette = resolveMeterPalette(canvas);

      const syncCanvasSize = () => {
        const rect = canvas.getBoundingClientRect();
        widthCss = Math.max(80, Math.round(rect.width || 240));
        heightCss = Math.max(92, Math.round(rect.height || 104));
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

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, widthCss, heightCss);

        const s = stateRef.current;
        const gutter = 14;
        const barW = Math.max(40, widthCss - gutter);
        const barH = 4;
        const lY = 4;
        const rY = 14;
        const tickLineY = 23;
        const labelY = 33;
        const traceTop = 48;
        const traceH = Math.max(36, heightCss - traceTop - 4);

        // Compact L / R indicators aligned on exact bar rows
        ctx.fillStyle = palette.fg;
        ctx.globalAlpha = 0.56;
        ctx.font = '600 9px "Segoe UI Variable", Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('L', 0, lY + barH / 2 + 0.5);
        ctx.fillText('R', 0, rY + barH / 2 + 0.5);
        ctx.globalAlpha = 1;

        drawTrackBar(
          ctx,
          gutter,
          barW,
          lY,
          barH,
          dbToMeterNorm(s.lDb),
          dbToMeterNorm(s.lHoldDb),
          s.lDb,
          s.lHoldDb,
          palette,
        );
        drawTrackBar(
          ctx,
          gutter,
          barW,
          rY,
          barH,
          dbToMeterNorm(s.rDb),
          dbToMeterNorm(s.rHoldDb),
          s.rDb,
          s.rHoldDb,
          palette,
        );

        // Mathematically aligned dB scale ticks using exact same dbToMeterNorm projection
        for (const tickDb of METER_SCALE_TICKS) {
          const isMajor = METER_MAJOR_TICKS.has(tickDb);
          const tx =
            gutter + Math.min(barW - 1, Math.max(0, Math.round(dbToMeterNorm(tickDb) * barW)));
          ctx.fillStyle = tickDb === 0 ? palette.warn : palette.fg;
          ctx.globalAlpha = tickDb === 0 ? 0.58 : isMajor ? 0.28 : 0.14;
          ctx.fillRect(tx, tickLineY, 1, isMajor ? 3 : 2);
        }

        // Pixel-exact dB labels positioned with the exact same dbToMeterNorm projection
        ctx.font = '500 8.5px "Segoe UI Variable", Inter, sans-serif';
        ctx.textBaseline = 'alphabetic';
        for (const item of METER_SCALE_LABELS) {
          const norm = dbToMeterNorm(item.db);
          const lx = gutter + norm * barW;
          ctx.fillStyle = item.db === 0 ? palette.warn : palette.fg;
          ctx.globalAlpha = item.db === 0 ? 0.72 : 0.5;
          if (norm <= 0.02) {
            ctx.textAlign = 'left';
          } else if (norm >= 0.98) {
            ctx.textAlign = 'right';
          } else {
            ctx.textAlign = 'center';
          }
          ctx.fillText(item.label, lx, labelY);
        }

        // Subtle baseline & label for integrated 8s dynamics envelope
        ctx.globalAlpha = 0.48;
        ctx.fillStyle = palette.fg;
        ctx.font = '600 8.5px "Segoe UI Variable", Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(reducedMotion ? 'DYNAMICS · STATIC' : 'DYNAMICS · 8S', 0, traceTop - 4);

        const baseLineY = traceTop + traceH;
        ctx.globalAlpha = 0.12;
        ctx.fillStyle = palette.fg;
        ctx.fillRect(0, baseLineY, widthCss, 1);

        // Mid-scale -24 dB subtle guide inside dynamics scope
        const midY = traceTop + traceH * (1 - dbToMeterNorm(-24));
        ctx.globalAlpha = 0.06;
        ctx.fillRect(0, Math.round(midY), widthCss, 1);

        // Monochrome 8s dynamics envelope trace (frozen on pause, static calm render in reduced motion)
        const ring = dynamicsRef.current;
        const scratch = scratchTraceRef.current;
        const sampleCount = getDynamicsChronological(ring, scratch);

        if (sampleCount > 1 && !reducedMotion) {
          const stepX = widthCss / Math.max(1, ring.buffer.length - 1);
          const startX = widthCss - (sampleCount - 1) * stepX;

          ctx.beginPath();
          ctx.moveTo(startX, baseLineY);
          for (let i = 0; i < sampleCount; i++) {
            const px = startX + i * stepX;
            const py = baseLineY - scratch[i] * traceH;
            ctx.lineTo(px, py);
          }
          ctx.lineTo(startX + (sampleCount - 1) * stepX, baseLineY);
          ctx.closePath();
          ctx.globalAlpha = 0.09;
          ctx.fillStyle = palette.pure;
          ctx.fill();

          ctx.beginPath();
          for (let i = 0; i < sampleCount; i++) {
            const px = startX + i * stepX;
            const py = baseLineY - scratch[i] * traceH;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.globalAlpha = 0.78;
          ctx.strokeStyle = palette.pure;
          ctx.lineWidth = 1.25;
          ctx.lineJoin = 'round';
          ctx.stroke();
        } else if (reducedMotion) {
          // Under prefers-reduced-motion, keep bars & PEAK fully live and show a calm static level marker
          const instNorm = dbToMeterNorm(Math.max(s.lDb, s.rDb));
          const levelY = baseLineY - instNorm * traceH;
          ctx.globalAlpha = 0.42;
          ctx.fillStyle = palette.pure;
          ctx.fillRect(0, Math.round(levelY), widthCss, 1);
        }

        ctx.restore();
      };
      paintRef.current = paint;

      syncCanvasSize();
      paint();

      const ro =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              palette = resolveMeterPalette(canvas);
              syncCanvasSize();
              paint();
            })
          : null;
      ro?.observe(canvas);

      const mql =
        typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          ? window.matchMedia('(prefers-reduced-motion: reduce)')
          : null;
      const onMotionChange = (e: MediaQueryListEvent) => {
        reducedMotion = e.matches;
        paint();
      };
      mql?.addEventListener?.('change', onMotionChange);

      const pcmStream = subscribeAudioStream({ bufferSeconds: 0.2, interval: 0.033 });
      if (!pcmStream) {
        emitPostDspFormat(null);
        return () => {
          alive = false;
          paintRef.current = null;
          mql?.removeEventListener?.('change', onMotionChange);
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

      const isFullyQuiet = () => {
        const s = stateRef.current;
        return (
          s.lDb <= METER_FLOOR_DB + 0.1 &&
          s.rDb <= METER_FLOOR_DB + 0.1 &&
          s.lHoldDb <= METER_FLOOR_DB + 0.1 &&
          s.rHoldDb <= METER_FLOOR_DB + 0.1
        );
      };

      const stopLoop = (freeze = true) => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        stateRef.current.lastTickAt = null;
        stateRef.current.silenceSince = null;
        // Reset dynamics sample anchor on pause/hide so resuming never causes a dt jump
        dynamicsRef.current.lastSampleAt = null;
        if (freeze) {
          paint();
        }
      };
      stopLoopRef.current = stopLoop;

      const tick = (now: number) => {
        if (!alive || document.hidden || !isPlayingRef.current || !hasTrackRef.current) {
          stopLoop(true);
          return;
        }

        const s = stateRef.current;
        const dtSec = s.lastTickAt === null ? REF_DT_SEC : clampMeterDtSec(now - s.lastTickAt);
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
            const instMax = Math.max(instL, instR);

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
            if (instMax > s.sessionPeakDb) {
              s.sessionPeakDb = instMax;
            }
          }
        }

        if (!gotAudio) {
          const decay = 1.15 * dtFrames;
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

        // Sample 8s dynamics envelope strictly inside rAF (zero setInterval)
        if (!reducedMotion) {
          pushDynamicsSample(dynamicsRef.current, now, Math.max(s.lDb, s.rDb));
        }

        paint();

        // Throttle DOM numeric readout updates (~10 Hz, zero React re-renders per frame)
        if (now - s.lastTextAt >= 95) {
          s.lastTextAt = now;
          syncDomReadouts(false);
        }

        // Stop rAF after sustained silence when bars & holds have completely settled
        if (!gotAudio && isFullyQuiet()) {
          if (s.silenceSince === null) {
            s.silenceSince = now;
          } else if (now - s.silenceSince >= SILENCE_SETTLE_MS) {
            syncDomReadouts(false);
            stopLoop(false);
            return;
          }
        } else {
          s.silenceSince = null;
        }

        rafId = requestAnimationFrame(tick);
      };

      const startLoop = () => {
        if (!alive || rafId !== null || document.hidden || !isPlayingRef.current) return;
        if (!hasTrackRef.current) return;
        // Reset reference timestamps on resume to prevent dt jumps
        stateRef.current.lastTickAt = null;
        stateRef.current.silenceSince = null;
        dynamicsRef.current.lastSampleAt = null;
        rafId = requestAnimationFrame(tick);
      };
      startLoopRef.current = startLoop;

      const onVisibilityChange = () => {
        if (document.hidden) {
          stopLoop(true);
        } else if (isPlayingRef.current && hasTrackRef.current) {
          startLoop();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      if (isPlayingRef.current && hasTrackRef.current && !document.hidden) {
        startLoop();
      }

      return () => {
        alive = false;
        startLoopRef.current = null;
        stopLoopRef.current = null;
        paintRef.current = null;
        pcmStreamRef.current = null;
        document.removeEventListener('visibilitychange', onVisibilityChange);
        mql?.removeEventListener?.('change', onMotionChange);
        ro?.disconnect();
        if (rafId !== null) cancelAnimationFrame(rafId);
        offFormat();
        offEnded();
        emitPostDspFormat(null);
        pcmStream.unsubscribe();
      };
    }, []);

    // Wake rAF when playback starts; freeze trace immediately and report null format on pause
    useEffect(() => {
      if (isPlaying && trackId) {
        startLoopRef.current?.();
        const stream = pcmStreamRef.current;
        if (stream && !stream.ended && stream.format) {
          const { sampleRate: sr, channels: ch } = stream.format;
          if (sr > 0 && ch > 0) {
            emitPostDspFormat({ sampleRate: sr, channels: ch });
          }
        }
      } else {
        stopLoopRef.current?.(true);
        emitPostDspFormat(null);
      }
    }, [isPlaying, trackId]);

    return (
      <section className="signal-meter-wrap" aria-label="Post-DSP Level (Pre-RG / Pre-Vol)">
        <div className="signal-meter-head">
          <span className="signal-meter-title">Post-DSP Level (Pre-RG / Pre-Vol)</span>
          <div className="signal-meter-metrics">
            <span className="signal-meter-peak-group">
              <span className="signal-meter-peak-label">PEAK</span>
              <span ref={peakReadoutRef} className="signal-meter-peak">
                −∞ dB
              </span>
            </span>
            <span ref={readoutRef} className="signal-meter-readout">
              −∞ dB
            </span>
          </div>
        </div>
        <div className="signal-meter">
          <canvas ref={canvasRef} className="signal-meter-canvas" aria-hidden="true" />
        </div>
      </section>
    );
  },
);

SignalOutputMeter.displayName = 'SignalOutputMeter';
