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
export const CLIP_PEAK_DB = -0.1;
export const DYNAMICS_WINDOW_MS = 8000;
export const DYNAMICS_SAMPLE_INTERVAL_MS = 50;
export const DYNAMICS_CAPACITY = Math.round(DYNAMICS_WINDOW_MS / DYNAMICS_SAMPLE_INTERVAL_MS);

const HOLD_MS = 1100;
const REF_DT_SEC = 1 / 60;
const MAX_DT_SEC = 0.1;
const MAX_DRAIN_CHUNKS = 32;
const SILENCE_SETTLE_MS = 1500;

export const METER_SCALE_TICKS = [-48, -36, -24, -12, -6, -3, 0] as const;
const METER_MAJOR_TICKS = new Set<number>([-48, -24, -12, -6, 0]);
export const METER_SCALE_LABELS = [
  { db: -48, label: '-48' },
  { db: -24, label: '-24' },
  { db: -12, label: '-12' },
  { db: -6, label: '-6' },
  { db: 0, label: '0' },
] as const;

export interface StereoDynamicsRing {
  left: Float32Array;
  right: Float32Array;
  head: number;
  count: number;
  lastSampleAt: number | null;
}

/** Projects a dBFS reading in [METER_FLOOR_DB, 0] to linear bar scale [0, 1]. */
export function dbToMeterNorm(db: number): number {
  if (!Number.isFinite(db) || db <= METER_FLOOR_DB) return 0;
  if (db >= 0) return 1;
  return (db - METER_FLOOR_DB) / -METER_FLOOR_DB;
}

/**
 * Perceptual projection for the symmetrical L/R dynamics oscilloscope.
 * Compresses the quiet floor (-60..-36 dB -> 0..0.14) and expands the musical
 * upper range (-36..0 dB -> 0.14..1.0 with power curve) so transients, drums,
 * vocals, and quiet passages retain clear relief even on hot modern masters.
 */
export function dbToDynamicsHeight(db: number): number {
  if (!Number.isFinite(db) || db <= METER_FLOOR_DB) return 0;
  if (db >= 0) return 1;
  if (db < -36) {
    const t = (db - METER_FLOOR_DB) / (-36 - METER_FLOOR_DB);
    return 0.14 * Math.pow(t, 1.2);
  }
  const t = (db + 36) / 36;
  return 0.14 + 0.86 * Math.pow(t, 1.5);
}

const CLIP_DYNAMICS_NORM = dbToDynamicsHeight(CLIP_PEAK_DB);

/** Clamps frame delta time (ms) into safe seconds `(0, MAX_DT_SEC]`. */
export function clampMeterDtSec(rawDtMs: number): number {
  const sec = rawDtMs / 1000;
  if (!Number.isFinite(sec) || sec <= 0) return REF_DT_SEC;
  return Math.min(sec, MAX_DT_SEC);
}

/** Creates preallocated fixed-size stereo L/R ring buffers for the 8s dynamics scope. */
export function createDynamicsRing(capacity = DYNAMICS_CAPACITY): StereoDynamicsRing {
  return {
    left: new Float32Array(capacity),
    right: new Float32Array(capacity),
    head: 0,
    count: 0,
    lastSampleAt: null,
  };
}

/** Clears both stereo L/R dynamics ring buffers without reallocating. */
export function resetDynamicsRing(ring: StereoDynamicsRing): void {
  ring.left.fill(0);
  ring.right.fill(0);
  ring.head = 0;
  ring.count = 0;
  ring.lastSampleAt = null;
}

/**
 * Timestamp-driven stereo sampler for the 8s dynamics ring buffers.
 * Zero allocations; writes at most once per `DYNAMICS_SAMPLE_INTERVAL_MS`.
 */
export function pushDynamicsSample(
  ring: StereoDynamicsRing,
  nowMs: number,
  leftDb: number,
  rightDb = leftDb,
): boolean {
  if (!Number.isFinite(nowMs)) return false;
  if (
    ring.lastSampleAt !== null &&
    nowMs >= ring.lastSampleAt &&
    nowMs - ring.lastSampleAt < DYNAMICS_SAMPLE_INTERVAL_MS
  ) {
    return false;
  }
  ring.left[ring.head] = dbToDynamicsHeight(leftDb);
  ring.right[ring.head] = dbToDynamicsHeight(rightDb);
  ring.head = (ring.head + 1) % ring.left.length;
  if (ring.count < ring.left.length) {
    ring.count += 1;
  }
  ring.lastSampleAt = nowMs;
  return true;
}

/** Copies stereo ring buffer samples chronologically (oldest -> newest) into preallocated outputs. */
export function getDynamicsChronological(
  ring: StereoDynamicsRing,
  outLeft: Float32Array,
  outRight?: Float32Array,
): number {
  const cap = ring.left.length;
  const maxOut = outRight ? Math.min(outLeft.length, outRight.length) : outLeft.length;
  const n = Math.min(ring.count, maxOut);
  const start = (ring.head - n + cap) % cap;
  for (let i = 0; i < n; i++) {
    const idx = (start + i) % cap;
    outLeft[i] = ring.left[idx];
    if (outRight) {
      outRight[i] = ring.right[idx];
    }
  }
  return n;
}

interface MeterPalette {
  fg: string;
  pure: string;
  warn: string;
  clip: string;
}

interface RgbTriplet {
  r: number;
  g: number;
  b: number;
}

interface CachedFillGradient {
  ctx: CanvasRenderingContext2D;
  topY: number;
  bottomY: number;
  color: string;
  grad: CanvasGradient;
}

const DYNAMICS_GUIDE_DBS = [-12, -24] as const;
export const DYNAMICS_LABEL_LANE_PX = 24;
const DYNAMICS_TOP_PAD_PX = 8;

const NAMED_RGB_FALLBACKS: Record<string, RgbTriplet> = {
  white: { r: 255, g: 255, b: 255 },
  black: { r: 0, g: 0, b: 0 },
};

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 255;
  return Math.max(0, Math.min(255, Math.round(v)));
}

function clampAlpha(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.max(0, Math.min(1, v));
}

/**
 * Safely parses CSS color tokens (`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, or named
 * white/black) into an RGB triplet without concatenating opacity suffixes onto `#hex`.
 */
export function parseCssColorToRgb(raw: string): RgbTriplet | null {
  const token = raw.trim().toLowerCase();
  if (!token) return null;

  const named = NAMED_RGB_FALLBACKS[token];
  if (named) return named;

  if (token.startsWith('#')) {
    const hex = token.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0] + hex[0], 16);
      const g = Number.parseInt(hex[1] + hex[1], 16);
      const b = Number.parseInt(hex[2] + hex[2], 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return { r, g, b };
      }
      return null;
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return { r, g, b };
      }
      return null;
    }
    return null;
  }

  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*[\d.]+)?\s*\)$/.exec(
    token,
  );
  if (rgbMatch) {
    return {
      r: clampByte(Number.parseFloat(rgbMatch[1])),
      g: clampByte(Number.parseFloat(rgbMatch[2])),
      b: clampByte(Number.parseFloat(rgbMatch[3])),
    };
  }

  return null;
}

/**
 * Applies an alpha multiplier to a resolved CSS color token via validated `rgba(...)` output.
 * Falls back strictly to monochrome white RGB when the input cannot be parsed.
 */
export function colorWithAlpha(color: string, alpha: number): string {
  const rgb = parseCssColorToRgb(color) ?? NAMED_RGB_FALLBACKS.white;
  const a = clampAlpha(alpha);
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})`;
}

/**
 * Traces a continuous smoothed curve through `(xs[0..count-1], ys[0..count-1])` using quadratic
 * midpoints (`quadraticCurveTo`), matching Spectrum's organic precision aesthetics. All inputs
 * are finite-guarded so empty initial samples rest cleanly on `baseY` with zero `NaN` values.
 */
export function traceSmoothedMidpointCurve(
  ctx: CanvasRenderingContext2D,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  count: number,
  baseY: number,
  moveToFirst = true,
): void {
  if (count <= 0) return;
  const safeBase = Number.isFinite(baseY) ? baseY : 0;
  const safeX = (raw: number) => (Number.isFinite(raw) ? raw : 0);
  const safeY = (raw: number) => (Number.isFinite(raw) ? raw : safeBase);

  const x0 = safeX(xs[0]);
  const y0 = safeY(ys[0]);
  if (moveToFirst) {
    ctx.moveTo(x0, y0);
  } else {
    ctx.lineTo(x0, y0);
  }

  if (count === 1) return;
  if (count === 2) {
    ctx.lineTo(safeX(xs[1]), safeY(ys[1]));
    return;
  }

  for (let i = 1; i < count - 1; i++) {
    const xi = safeX(xs[i]);
    const yi = safeY(ys[i]);
    const xNext = safeX(xs[i + 1]);
    const yNext = safeY(ys[i + 1]);
    const midX = (xi + xNext) * 0.5;
    const midY = (yi + yNext) * 0.5;
    ctx.quadraticCurveTo(xi, yi, midX, midY);
  }

  const last = count - 1;
  ctx.lineTo(safeX(xs[last]), safeY(ys[last]));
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

  // Active level fill (monochrome white for healthy levels; clip alert strictly >= -0.1 dB)
  if (levelNorm > 0.004) {
    const fillW = Math.max(h, levelNorm * w);
    const isClip = levelDb >= CLIP_PEAK_DB;
    ctx.globalAlpha = isClip ? 0.98 : 0.88;
    ctx.fillStyle = isClip ? palette.clip : palette.pure;
    fillRoundedOrRect(ctx, xOffset, y, fillW, h, r);
  }

  // Peak-hold precision micro tick
  if (holdNorm > 0.02) {
    const hx = xOffset + Math.min(w - 1.5, Math.max(0, holdNorm * w - 1.5));
    const isClip = holdDb >= CLIP_PEAK_DB;
    ctx.globalAlpha = isClip ? 1 : 0.92;
    ctx.fillStyle = isClip ? palette.clip : palette.pure;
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
    const hostRef = useRef<HTMLDivElement>(null);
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

    // Preallocated stereo circular buffers + scratch readouts (zero allocations inside rAF)
    const dynamicsRef = useRef<StereoDynamicsRing>(createDynamicsRing());
    const scratchLeftRef = useRef<Float32Array>(new Float32Array(DYNAMICS_CAPACITY));
    const scratchRightRef = useRef<Float32Array>(new Float32Array(DYNAMICS_CAPACITY));
    const scratchXRef = useRef<Float32Array>(new Float32Array(DYNAMICS_CAPACITY));
    const scratchPrimaryYRef = useRef<Float32Array>(new Float32Array(DYNAMICS_CAPACITY));
    const scratchSecondaryYRef = useRef<Float32Array>(new Float32Array(DYNAMICS_CAPACITY));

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
      dynPeakL: METER_FLOOR_DB,
      dynPeakR: METER_FLOOR_DB,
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
      }
      if (peakReadoutRef.current) {
        const held = forcePeakZero ? METER_FLOOR_DB : s.sessionPeakDb;
        peakReadoutRef.current.textContent = formatDbText(held);
        // Strictly monochrome white for healthy peaks (including -0.4 dB); alert ONLY on >= -0.1 dB
        peakReadoutRef.current.classList.toggle('is-clip', held >= CLIP_PEAK_DB);
      }
    };

    // Reset peaks, stereo ring buffers, and drain stale backlog on idle or track/subsong change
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
      s.dynPeakL = METER_FLOOR_DB;
      s.dynPeakR = METER_FLOOR_DB;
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
      const host = hostRef.current;
      const canvas = canvasRef.current;
      if (!host || !canvas) return;

      let alive = true;
      let rafId: number | null = null;
      let widthCss = 0;
      let heightCss = 140;
      let reducedMotion = isReducedMotionPreferred();
      // Cached palette & vertical fill gradient resolved strictly outside the rAF loop
      let palette = resolveMeterPalette(canvas);
      let cachedFillGrad: CachedFillGradient | null = null;

      const getScopeFillGradient = (
        ctx: CanvasRenderingContext2D,
        topY: number,
        bottomY: number,
        color: string,
      ): CanvasGradient | null => {
        if (typeof ctx.createLinearGradient !== 'function') return null;
        if (
          cachedFillGrad &&
          cachedFillGrad.ctx === ctx &&
          cachedFillGrad.topY === topY &&
          cachedFillGrad.bottomY === bottomY &&
          cachedFillGrad.color === color
        ) {
          return cachedFillGrad.grad;
        }
        const grad = ctx.createLinearGradient(0, topY, 0, bottomY);
        grad.addColorStop(0, colorWithAlpha(color, 0.16));
        grad.addColorStop(0.58, colorWithAlpha(color, 0.045));
        grad.addColorStop(1, colorWithAlpha(color, 0));
        cachedFillGrad = { ctx, topY, bottomY, color, grad };
        return grad;
      };

      const syncCanvasSize = () => {
        const rect = host.getBoundingClientRect();
        widthCss = Math.max(80, Math.round(rect.width || 240));
        heightCss = Math.max(124, Math.round(rect.height || 140));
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
        const labelY = 34;
        const scopeLabelY = 50;
        const scopeTop = 58;
        const plotTop = scopeTop + DYNAMICS_TOP_PAD_PX;
        const plotBottom = Math.min(heightCss - 8, scopeTop + 86);
        const plotH = Math.max(40, plotBottom - plotTop);
        const baseY = plotBottom;
        const labelLaneW = widthCss >= 120 ? DYNAMICS_LABEL_LANE_PX : 18;
        const dynamicsRight = Math.max(40, widthCss - labelLaneW);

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

        // Mathematically aligned dB scale ticks (includes subtle unlabeled hairline at -3 dB)
        for (const tickDb of METER_SCALE_TICKS) {
          const isMajor = METER_MAJOR_TICKS.has(tickDb);
          const tx =
            gutter + Math.min(barW - 1, Math.max(0, Math.round(dbToMeterNorm(tickDb) * barW)));
          ctx.fillStyle = tickDb === 0 ? palette.warn : palette.fg;
          ctx.globalAlpha = tickDb === 0 ? 0.54 : isMajor ? 0.28 : 0.16;
          ctx.fillRect(tx, tickLineY, 1, isMajor ? 3 : 2);
        }

        // Collision-free dB labels (-48, -24, -12, -6, 0) aligned with dbToMeterNorm
        ctx.font = '500 8.5px "Segoe UI Variable", Inter, sans-serif';
        ctx.textBaseline = 'alphabetic';
        for (const item of METER_SCALE_LABELS) {
          const norm = dbToMeterNorm(item.db);
          const lx = gutter + norm * barW;
          ctx.fillStyle = item.db === 0 ? palette.warn : palette.fg;
          ctx.globalAlpha = item.db === 0 ? 0.68 : 0.52;
          if (norm <= 0.02) {
            ctx.textAlign = 'left';
          } else if (norm >= 0.98) {
            ctx.textAlign = 'right';
          } else {
            ctx.textAlign = 'center';
          }
          ctx.fillText(item.label, lx, labelY);
        }

        // Oscilloscope micro header (zero box, directly on obsidian surface)
        ctx.fillStyle = palette.fg;
        ctx.globalAlpha = 0.54;
        ctx.font = '600 8.5px "Segoe UI Variable", Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(reducedMotion ? 'DYNAMICS · STATIC' : 'DYNAMICS · 8S', 0, scopeLabelY);

        ctx.globalAlpha = 0.48;
        ctx.textAlign = 'right';
        ctx.fillText('L / R', widthCss, scopeLabelY);

        // Spectrum-aligned hairline guides (-12 dB / -24 dB) bounded to dynamicsRight + dedicated right label lane
        ctx.save();
        ctx.lineWidth = 1;
        ctx.strokeStyle = palette.fg;
        ctx.font = '500 8px "Segoe UI Variable", Inter, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (const guideDb of DYNAMICS_GUIDE_DBS) {
          const gy = Math.round(plotBottom - dbToDynamicsHeight(guideDb) * plotH) + 0.5;
          ctx.globalAlpha = 0.06;
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(dynamicsRight, gy);
          ctx.stroke();

          ctx.fillStyle = palette.fg;
          ctx.globalAlpha = 0.5;
          ctx.fillText(`${guideDb}`, widthCss, gy);
        }

        const crispBaseY = Math.round(plotBottom) + 0.5;
        ctx.globalAlpha = 0.1;
        ctx.beginPath();
        ctx.moveTo(0, crispBaseY);
        ctx.lineTo(dynamicsRight, crispBaseY);
        ctx.stroke();
        ctx.restore();

        const ring = dynamicsRef.current;
        const scratchL = scratchLeftRef.current;
        const scratchR = scratchRightRef.current;
        const xs = scratchXRef.current;
        const primaryY = scratchPrimaryYRef.current;
        const secondaryY = scratchSecondaryYRef.current;
        const sampleCount = getDynamicsChronological(ring, scratchL, scratchR);

        if (!reducedMotion) {
          const cap = ring.left.length;
          const emptyCount = Math.max(0, cap - sampleCount);
          const denom = Math.max(1, cap - 1);

          for (let i = 0; i < cap; i++) {
            xs[i] = (i / denom) * dynamicsRight;
            if (i < emptyCount) {
              // Empty initial segments rest cleanly on baseline (zero NaN)
              primaryY[i] = baseY;
              secondaryY[i] = baseY;
            } else {
              const sIdx = i - emptyCount;
              const rawL = scratchL[sIdx];
              const rawR = scratchR[sIdx];
              const lVal = Number.isFinite(rawL) ? Math.max(0, Math.min(1, rawL)) : 0;
              const rVal = Number.isFinite(rawR) ? Math.max(0, Math.min(1, rawR)) : 0;
              const maxVal = lVal >= rVal ? lVal : rVal;
              const minVal = lVal <= rVal ? lVal : rVal;
              primaryY[i] = plotBottom - maxVal * plotH;
              secondaryY[i] = plotBottom - minVal * plotH;
            }
          }

          const latestNorm =
            sampleCount > 0
              ? Math.max(
                  Number.isFinite(scratchL[sampleCount - 1]) ? scratchL[sampleCount - 1] : 0,
                  Number.isFinite(scratchR[sampleCount - 1]) ? scratchR[sampleCount - 1] : 0,
                )
              : 0;
          const activeLevelDb = Math.max(s.lDb, s.rDb);
          const hasActiveSignal =
            hasTrackRef.current &&
            sampleCount > 0 &&
            (activeLevelDb > METER_FLOOR_DB + 0.5 || latestNorm > 0.01);

          // Clipped smooth envelope curves strictly bounded to [0..dynamicsRight] x [plotTop..plotBottom]
          ctx.save();
          if (typeof ctx.rect === 'function' && typeof ctx.clip === 'function') {
            ctx.beginPath();
            ctx.rect(0, plotTop - 3, dynamicsRight + 1, plotH + 6);
            ctx.clip();
          }

          // Subtle vertical monochrome gradient fill (16% -> 0%), cached strictly by plotTop..plotBottom & palette
          ctx.beginPath();
          ctx.moveTo(xs[0], baseY);
          traceSmoothedMidpointCurve(ctx, xs, primaryY, cap, baseY, false);
          ctx.lineTo(xs[cap - 1], baseY);
          ctx.closePath();
          const fillGrad = getScopeFillGradient(ctx, plotTop, plotBottom, palette.pure);
          if (fillGrad) {
            ctx.globalAlpha = 1;
            ctx.fillStyle = fillGrad;
            ctx.fill();
          }

          // Secondary ultra-fine stereo contour (min(L, R), ~30% opacity, no fill)
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.strokeStyle = palette.pure;
          ctx.lineWidth = 1;
          ctx.globalAlpha = 0.3;
          ctx.beginPath();
          traceSmoothedMidpointCurve(ctx, xs, secondaryY, cap, baseY, true);
          ctx.stroke();

          // Primary continuous envelope: subtle double-stroke halo (zero shadowBlur) + 1.4px contour
          ctx.beginPath();
          traceSmoothedMidpointCurve(ctx, xs, primaryY, cap, baseY, true);
          ctx.strokeStyle = palette.pure;
          ctx.lineWidth = 3.2;
          ctx.globalAlpha = 0.1;
          ctx.stroke();

          ctx.lineWidth = 1.4;
          ctx.globalAlpha = 0.92;
          ctx.stroke();
          ctx.restore();

          // Discreet live head dot terminating at dynamicsRight before the -12/-24 lane (strictly visible ONLY with active signal)
          if (hasActiveSignal && typeof ctx.arc === 'function') {
            const dotX = xs[cap - 1];
            const dotY = primaryY[cap - 1];
            const isDotClip = activeLevelDb >= CLIP_PEAK_DB || latestNorm >= CLIP_DYNAMICS_NORM;
            if (Number.isFinite(dotX) && Number.isFinite(dotY)) {
              ctx.save();
              ctx.fillStyle = isDotClip ? palette.clip : palette.pure;
              ctx.globalAlpha = isDotClip ? 1 : 0.95;
              ctx.beginPath();
              ctx.arc(dotX, dotY, 2, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }
        } else {
          // Under prefers-reduced-motion: keep bars, dB & PEAK 100% live and render a calm static level band
          const maxDb = Math.max(s.lDb, s.rDb);
          const minDb = Math.min(s.lDb, s.rDb);
          const maxStatic = dbToDynamicsHeight(maxDb) * plotH;
          const minStatic = dbToDynamicsHeight(minDb) * plotH;
          if (maxStatic > 1) {
            const yTop = Math.round(plotBottom - maxStatic) + 0.5;
            const fillGrad = getScopeFillGradient(ctx, plotTop, plotBottom, palette.pure);
            if (fillGrad) {
              ctx.globalAlpha = 0.7;
              ctx.fillStyle = fillGrad;
              ctx.fillRect(0, yTop, dynamicsRight, Math.max(1, plotBottom - yTop));
            }
            ctx.fillStyle = maxDb >= CLIP_PEAK_DB ? palette.clip : palette.pure;
            ctx.globalAlpha = 0.52;
            ctx.fillRect(0, yTop, dynamicsRight, 1);
          }
          if (minStatic > 1 && Math.abs(maxStatic - minStatic) > 2) {
            ctx.fillStyle = palette.pure;
            ctx.globalAlpha = 0.24;
            ctx.fillRect(0, Math.round(plotBottom - minStatic) + 0.5, dynamicsRight, 1);
          }
        }

        ctx.restore();
      };
      paintRef.current = paint;

      syncCanvasSize();
      paint();

      // Observe dedicated host container (never canvas) to prevent flex resize loops
      const ro =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              palette = resolveMeterPalette(canvas);
              syncCanvasSize();
              paint();
            })
          : null;
      ro?.observe(host);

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

        // Track window peak between 50 ms samples so short L/R transients keep full vertical relief
        if (s.lDb > s.dynPeakL) s.dynPeakL = s.lDb;
        if (s.rDb > s.dynPeakR) s.dynPeakR = s.rDb;

        // Sample stereo L/R dynamics strictly inside rAF (zero setInterval)
        if (
          !reducedMotion &&
          pushDynamicsSample(dynamicsRef.current, now, s.dynPeakL, s.dynPeakR)
        ) {
          s.dynPeakL = s.lDb;
          s.dynPeakR = s.rDb;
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
        cachedFillGrad = null;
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
          <span className="signal-meter-title" title="Post-DSP Level (Pre-RG / Pre-Vol)">
            Post-DSP Level
          </span>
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
        <div ref={hostRef} className="signal-meter">
          <canvas ref={canvasRef} className="signal-meter-canvas" aria-hidden="true" />
        </div>
      </section>
    );
  },
);

SignalOutputMeter.displayName = 'SignalOutputMeter';
