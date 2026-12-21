import type { HiResAuditReport } from '@/utils/hiresAudit';
import { clamp01 } from '@/utils/math';

export const SPECTRUM_MIN_DB = -108;
export const SPECTRUM_MAX_DB = 0;
export const SPECTRUM_MIN_FREQ = 20;
export const SPECTRUM_NUM_COLS = 180;

export const SPEC_MIN_DB = -108;
export const SPEC_MAX_DB = 0;

export type AuditFreqScale = 'linear' | 'log';
export type AuditSpecPalette = 'silver-gold' | 'thermal';

export interface AuditHoverPoint {
  normX: number;
  normY?: number;
}

export interface AuditDrawOptions {
  freqScale?: AuditFreqScale;
  specPalette?: AuditSpecPalette;
  hover?: AuditHoverPoint | null;
  cssWidth?: number;
  cssHeight?: number;
}

export interface AuditAnnotationInput {
  id: string;
  x: number;
  text: string;
  width: number;
  color: string;
  preferSide?: 'left' | 'right';
}

export interface AuditAnnotationPlacement {
  id: string;
  x: number;
  text: string;
  color: string;
  align: 'left' | 'right';
  textX: number;
  row: number;
}

export interface SpectrogramProbeResult {
  hz: number;
  timeSec: number;
  db: number;
  passageLabel: string | null;
}

export const LIVE_SPECTRUM_PAD = {
  left: 30,
  right: 6,
  top: 10,
  bottom: 22,
} as const;

export const AUDIT_RESPONSE_PAD = {
  left: 40,
  right: 16,
  top: 28,
  bottom: 26,
} as const;

export const AUDIT_SPEC_PAD = {
  left: 40,
  right: 46,
  top: 14,
  bottom: 28,
} as const;

const AUDIT_LOG_MIN_HZ = 20;

const THERMAL_STOPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.0, 7, 8, 13],
  [0.25, 26, 36, 68],
  [0.52, 106, 62, 107],
  [0.78, 201, 123, 66],
  [1.0, 248, 236, 208],
];

export function dbToNorm(db: number, minDb: number, maxDb: number): number {
  if (db === Number.POSITIVE_INFINITY) return 1;
  if (
    !Number.isFinite(db) ||
    !Number.isFinite(minDb) ||
    !Number.isFinite(maxDb) ||
    maxDb === minDb
  ) {
    return 0;
  }
  return clamp01((db - minDb) / (maxDb - minDb));
}

export function formatFreq(hz: number): string {
  if (!Number.isFinite(hz) || hz < 0) return '—';
  if (hz >= 1000) {
    const k = hz / 1000;
    return k >= 10 ? `${k.toFixed(1)} kHz` : `${k.toFixed(2)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

export function formatDbfs(db: number): string {
  if (db === Number.POSITIVE_INFINITY) return '+∞ dB';
  if (!Number.isFinite(db) || db <= -90) return '−∞ dB';
  return `${db.toFixed(1)} dB`;
}

const RESPONSE_FLOOR_DB = -120;

export function dbToLinearPower(db: number, floorDb = RESPONSE_FLOOR_DB): number {
  if (!Number.isFinite(db) || db <= floorDb + 0.5) return 0;
  return Math.pow(10, db / 10);
}

export function linearPowerToDb(power: number, floorDb = RESPONSE_FLOOR_DB): number {
  if (!Number.isFinite(power) || power <= 1e-12) return floorDb;
  return Math.max(floorDb, 10 * Math.log10(power));
}

/**
 * Computes RGBA spectrogram color for normalized intensity `t` in [0..1] spanning
 * `SPEC_MIN_DB (-108 dB)` to `SPEC_MAX_DB (0 dB)`.
 * - `silver-gold`: perceptual monochrome studio silver with warm champagne-gold ultrasonics (>22.05 kHz).
 * - `thermal`: obsidian dark-cinema forensic heatmap (indigo -> plum -> burnished amber -> ivory).
 * Only values at or below `SPEC_MIN_DB` (`t <= 0`) are transparent (`alpha = 0`), eliminating
 * any blind zone above `-108 dB`.
 */
export function sampleSpecColor(
  t: number,
  palette: AuditSpecPalette,
  isUltrasonic: boolean,
): [number, number, number, number] {
  const clamped = clamp01(t);

  if (palette === 'thermal') {
    const alpha = clamped <= 0 ? 0 : Math.max(1, Math.round(Math.pow(clamped, 0.72) * 255));
    for (let i = 0; i < THERMAL_STOPS.length - 1; i++) {
      const s0 = THERMAL_STOPS[i];
      const s1 = THERMAL_STOPS[i + 1];
      if (clamped <= s1[0]) {
        const f = (clamped - s0[0]) / Math.max(1e-6, s1[0] - s0[0]);
        return [
          Math.round(s0[1] + (s1[1] - s0[1]) * f),
          Math.round(s0[2] + (s1[2] - s0[2]) * f),
          Math.round(s0[3] + (s1[3] - s0[3]) * f),
          alpha,
        ];
      }
    }
    const last = THERMAL_STOPS[THERMAL_STOPS.length - 1];
    return [last[1], last[2], last[3], alpha];
  }

  const alpha = clamped <= 0 ? 0 : Math.max(1, Math.round(Math.pow(clamped, 0.68) * 255));
  const c = Math.pow(clamped, 1.12);
  if (isUltrasonic) {
    return [Math.round(24 + c * 228), Math.round(19 + c * 205), Math.round(12 + c * 150), alpha];
  }
  const lum = Math.round(16 + c * 232);
  return [lum, Math.min(255, lum + 1), Math.min(255, lum + 4), alpha];
}

/** Maps a frequency in Hz to normalized horizontal/vertical plot coordinates [0..1]. */
export function auditFreqToNorm(hz: number, nyquist: number, scale: AuditFreqScale): number {
  if (!Number.isFinite(nyquist) || nyquist <= 0) return 0;
  if (scale === 'log' && nyquist > AUDIT_LOG_MIN_HZ * 2) {
    const logMin = Math.log10(AUDIT_LOG_MIN_HZ);
    const logMax = Math.log10(nyquist);
    const clampedHz = Math.max(AUDIT_LOG_MIN_HZ, Math.min(nyquist, hz));
    return clamp01((Math.log10(clampedHz) - logMin) / (logMax - logMin));
  }
  return clamp01(hz / nyquist);
}

/** Inverse of `auditFreqToNorm`: maps normalized coordinate [0..1] back to Hz. */
export function auditNormToFreq(norm: number, nyquist: number, scale: AuditFreqScale): number {
  const t = clamp01(norm);
  if (!Number.isFinite(nyquist) || nyquist <= 0) return 0;
  if (scale === 'log' && nyquist > AUDIT_LOG_MIN_HZ * 2) {
    const logMin = Math.log10(AUDIT_LOG_MIN_HZ);
    const logMax = Math.log10(nyquist);
    return Math.min(nyquist, Math.pow(10, logMin + t * (logMax - logMin)));
  }
  return t * nyquist;
}

/**
 * Deterministic collision-free label placement for vertical reference lines (e.g., CD Limit,
 * Effective Ceiling, Spurious Tone). Flips sides first, then staggers vertically into rows
 * so two reference labels can never overlap at any sample rate or canvas width.
 */
export function layoutNonOverlappingAnnotations(
  items: AuditAnnotationInput[],
  minX: number,
  maxX: number,
  gapPx = 8,
  padPx = 10,
): AuditAnnotationPlacement[] {
  const placedBoxes: Array<{ row: number; left: number; right: number }> = [];
  const results: AuditAnnotationPlacement[] = [];

  const fitsOnRow = (left: number, right: number, row: number): boolean => {
    if (left < minX + 2 || right > maxX - 2) return false;
    for (const box of placedBoxes) {
      if (box.row !== row) continue;
      if (left < box.right + padPx && right > box.left - padPx) {
        return false;
      }
    }
    return true;
  };

  for (const item of items) {
    const order: Array<'left' | 'right'> =
      item.preferSide === 'left' ? ['left', 'right'] : ['right', 'left'];

    let chosen: {
      align: 'left' | 'right';
      textX: number;
      left: number;
      right: number;
      row: number;
    } | null = null;

    for (let row = 0; row < 4 && !chosen; row++) {
      for (const side of order) {
        const textX = side === 'right' ? item.x + gapPx : item.x - gapPx;
        const left = side === 'right' ? textX : textX - item.width;
        const right = side === 'right' ? textX + item.width : textX;
        const align: 'left' | 'right' = side === 'right' ? 'left' : 'right';
        if (fitsOnRow(left, right, row)) {
          chosen = { align, textX, left, right, row };
          break;
        }
      }
    }

    if (!chosen) {
      const side: 'left' | 'right' = item.x > (minX + maxX) * 0.5 ? 'left' : 'right';
      const rawTextX = side === 'right' ? item.x + gapPx : item.x - gapPx;
      const textX =
        side === 'right'
          ? Math.min(maxX - item.width - 2, Math.max(minX + 2, rawTextX))
          : Math.max(minX + item.width + 2, Math.min(maxX - 2, rawTextX));
      const left = side === 'right' ? textX : textX - item.width;
      const right = side === 'right' ? textX + item.width : textX;
      const align: 'left' | 'right' = side === 'right' ? 'left' : 'right';
      let overflowRow = 0;
      while (
        placedBoxes.some(
          (box) => box.row === overflowRow && left < box.right + padPx && right > box.left - padPx,
        )
      ) {
        overflowRow++;
      }
      chosen = { align, textX, left, right, row: overflowRow };
    }

    placedBoxes.push({ row: chosen.row, left: chosen.left, right: chosen.right });
    results.push({
      id: item.id,
      x: item.x,
      text: item.text,
      color: item.color,
      align: chosen.align,
      textX: chosen.textX,
      row: chosen.row,
    });
  }

  return results;
}

/**
 * Samples high-resolution FFT bin arrays (`fullPeakBinsDb` / `fullAvgBinsDb`) across `sampleCount`
 * horizontal display columns for either Linear or Logarithmic frequency scales:
 * - Exact bin spacing `binHz = sampleRate / fftSize`
 * - Linear power (`10^(dB/10)`) interpolation when fewer bins than pixels (low frequencies)
 * - Peak-hold (`max`) for Peak and linear-power mean for Average when multiple bins share a column
 */
export function sampleResponseCurves(
  report: HiResAuditReport,
  sampleCount: number,
  freqScale: AuditFreqScale,
): { peakVals: Float32Array; avgVals: Float32Array } {
  const peakVals = new Float32Array(sampleCount);
  const avgVals = new Float32Array(sampleCount);

  const hasFullBins =
    report.fullPeakBinsDb &&
    report.fullPeakBinsDb.length > 0 &&
    report.fullAvgBinsDb &&
    report.fullAvgBinsDb.length === report.fullPeakBinsDb.length;

  const srcPeak = hasFullBins ? report.fullPeakBinsDb : report.peakEnvelopeDb;
  const srcAvg = hasFullBins ? report.fullAvgBinsDb : report.avgEnvelopeDb;
  const srcLen = srcPeak.length;
  const nyquist = Math.max(1, report.nyquist);
  const sampleRate = report.sampleRate > 0 ? report.sampleRate : nyquist * 2;
  const binHz = hasFullBins
    ? report.fftSize > 0
      ? sampleRate / report.fftSize
      : nyquist / Math.max(1, srcLen)
    : nyquist / Math.max(1, srcLen);

  const denom = Math.max(1, sampleCount - 1);

  for (let i = 0; i < sampleCount; i++) {
    const fCenter = auditNormToFreq(i / denom, nyquist, freqScale);
    const fLo = i === 0 ? fCenter : auditNormToFreq((i - 0.5) / denom, nyquist, freqScale);
    const fHi =
      i === sampleCount - 1 ? fCenter : auditNormToFreq((i + 0.5) / denom, nyquist, freqScale);

    const bStart = Math.max(1, Math.ceil(fLo / binHz));
    const bEnd = Math.min(srcLen - 1, Math.floor(fHi / binHz));

    if (bEnd >= bStart + 1) {
      let pk = RESPONSE_FLOOR_DB;
      let pwrSum = 0;
      let cnt = 0;
      for (let b = bStart; b <= bEnd; b++) {
        if (srcPeak[b] > pk) pk = srcPeak[b];
        pwrSum += dbToLinearPower(srcAvg[b]);
        cnt++;
      }
      peakVals[i] = pk;
      avgVals[i] = linearPowerToDb(cnt > 0 ? pwrSum / cnt : 0);
    } else {
      const exactBin = Math.max(1, Math.min(srcLen - 1, fCenter / binHz));
      const i0 = Math.max(1, Math.floor(exactBin));
      const i1 = Math.min(srcLen - 1, i0 + 1);
      const frac = exactBin - i0;
      const pkPwr = dbToLinearPower(srcPeak[i0]) * (1 - frac) + dbToLinearPower(srcPeak[i1]) * frac;
      const avgPwr = dbToLinearPower(srcAvg[i0]) * (1 - frac) + dbToLinearPower(srcAvg[i1]) * frac;
      peakVals[i] = linearPowerToDb(pkPwr);
      avgVals[i] = linearPowerToDb(avgPwr);
    }
  }

  return { peakVals, avgVals };
}

/**
 * Resolves a normalized 2D cursor coordinate `(normX, normY)` on the spectrogram
 * (`normY = 0` at top/Nyquist, `normY = 1` at bottom/low-freq) into exact frequency,
 * real track timestamp, and local energy in dB.
 */
export function resolveSpectrogramPoint(
  report: HiResAuditReport,
  normX: number,
  normY: number,
  freqScale: AuditFreqScale,
): SpectrogramProbeResult {
  const nx = clamp01(normX);
  const ny = clamp01(normY);
  const { specCols, specRows, specData, nyquist, passages, durationSec } = report;

  const col = Math.max(0, Math.min(specCols - 1, Math.round(nx * (specCols - 1))));
  const safeNyq = Math.max(1, nyquist);
  const hz = auditNormToFreq(1 - ny, safeNyq, freqScale);
  let db: number;

  if (freqScale === 'log' && specRows > 1) {
    const halfStep = 0.5 / (specRows - 1);
    const hzLo = auditNormToFreq(Math.max(0, 1 - ny - halfStep), safeNyq, 'log');
    const hzHi = auditNormToFreq(Math.min(1, 1 - ny + halfStep), safeNyq, 'log');
    const rLo = Math.max(0, Math.min(specRows - 1, Math.floor((hzLo / safeNyq) * specRows)));
    const rHi = Math.max(rLo, Math.min(specRows - 1, Math.ceil((hzHi / safeNyq) * specRows) - 1));
    if (rHi > rLo + 1) {
      let maxDb = -120;
      const colBase = col * specRows;
      for (let r = rLo; r <= rHi; r++) {
        const v = specData[colBase + r] ?? -120;
        if (v > maxDb) maxDb = v;
      }
      db = maxDb;
    } else {
      const row = Math.max(0, Math.min(specRows - 1, Math.floor((hz / safeNyq) * specRows)));
      db = specData[col * specRows + row] ?? -120;
    }
  } else {
    const row = Math.max(0, Math.min(specRows - 1, Math.floor((hz / safeNyq) * specRows)));
    db = specData[col * specRows + row] ?? -120;
  }

  let timeSec = Number.isFinite(durationSec) && durationSec > 0 ? nx * durationSec : 0;
  let passageLabel: string | null = null;

  if (passages && passages.length > 0) {
    const found =
      passages.find((p) => col >= p.startCol && col < p.endCol) ?? passages[passages.length - 1];
    const spanCols = Math.max(1, found.endCol - found.startCol - 1);
    const localFrac = clamp01((col - found.startCol) / spanCols);
    timeSec = found.startSec + localFrac * Math.max(0, found.endSec - found.startSec);
    passageLabel = found.label;
  }

  return { hz, timeSec, db, passageLabel };
}
