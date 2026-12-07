import type { HiResAuditReport } from '@/utils/hiresAudit';
import {
  describeFrequencyBand,
  prepareHiDpiCanvas,
  smoothEnvelope,
  traceSmoothSpline,
  type CurvePoint,
} from '@/utils/canvasCurves';
import { formatDuration } from '@/utils/format';
import { clamp01 } from '@/utils/math';

export const SPECTRUM_MIN_DB = -108;
export const SPECTRUM_MAX_DB = 0;
export const SPECTRUM_MIN_FREQ = 20;
export const SPECTRUM_NUM_COLS = 180;

const SPEC_MIN_DB = -108;
const SPEC_MAX_DB = 0;

export function dbToNorm(db: number, minDb: number, maxDb: number): number {
  if (!Number.isFinite(db)) return 0;
  return clamp01((db - minDb) / (maxDb - minDb));
}

export function formatFreq(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return k >= 10 ? `${k.toFixed(1)} kHz` : `${k.toFixed(2)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

export function formatDbfs(db: number): string {
  if (!Number.isFinite(db) || db <= -90) return '−∞ dB';
  return `${db.toFixed(1)} dB`;
}

const THERMAL_STOPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.0, 7, 8, 13],
  [0.25, 26, 36, 68],
  [0.52, 106, 62, 107],
  [0.78, 201, 123, 66],
  [1.0, 248, 236, 208],
];

/**
 * Computes RGBA spectrogram color for normalized intensity `t` in [0..1].
 * - `silver-gold`: perceptual monochrome studio silver with warm champagne-gold ultrasonics (>22.05 kHz).
 * - `thermal`: obsidian dark-cinema forensic heatmap (indigo -> plum -> burnished amber -> ivory).
 * Silent floor (`t <= 0.03`) fades smoothly to transparent alpha = 0 so no milky box appears.
 */
export function sampleSpecColor(
  t: number,
  palette: AuditSpecPalette,
  isUltrasonic: boolean,
): [number, number, number, number] {
  const clamped = clamp01(t);

  if (palette === 'thermal') {
    // Keep sub--98 dB tape/ADC floor obsidian-transparent so empty ultrasonic space stays clean
    const alpha =
      clamped <= 0.09 ? 0 : Math.round(Math.pow(clamp01((clamped - 0.09) / 0.91), 0.92) * 255);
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

  // Silver & Gold perceptual contrast curve (reveals -80..-102 dB nuances cleanly)
  const alpha =
    clamped <= 0.05 ? 0 : Math.round(Math.pow(clamp01((clamped - 0.05) / 0.95), 0.78) * 255);
  const c = Math.pow(clamped, 1.18);
  if (isUltrasonic) {
    return [
      Math.round(20 + c * 232),
      Math.round(16 + c * 208),
      Math.round(10 + c * 152),
      alpha,
    ];
  }
  const lum = Math.round(12 + c * 236);
  return [lum, Math.min(255, lum + 1), Math.min(255, lum + 4), alpha];
}

export interface LiveSpectrumDrawArgs {
  canvas: HTMLCanvasElement;
  smooth: Float32Array;
  peak: Float32Array;
  nyquist: number;
  hoverNormX: number | null;
}

export function drawLiveSpectrumCanvas({
  canvas,
  smooth,
  peak,
  nyquist,
  hoverNormX,
}: LiveSpectrumDrawArgs): void {
  const frame = prepareHiDpiCanvas(canvas);
  if (!frame) return;
  const { ctx, width: w, height: h } = frame;

  const padLeft = 4;
  const padRight = 4;
  const padTop = 10;
  const padBottom = 22;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;
  const logMin = Math.log10(SPECTRUM_MIN_FREQ);
  const logSpan = Math.log10(nyquist) - logMin;

  const freqToX = (hz: number) => padLeft + ((Math.log10(hz) - logMin) / logSpan) * plotW;
  const dbToY = (db: number) =>
    padTop + (1 - dbToNorm(db, SPECTRUM_MIN_DB, SPECTRUM_MAX_DB)) * plotH;

  // Frameless editorial baseline & whisper-quiet frequency anchors (zero grid box)
  const baseY = Math.round(padTop + plotH) + 0.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padLeft, baseY);
  ctx.lineTo(w - padRight, baseY);
  ctx.stroke();

  ctx.font = '500 9.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const compactTicks = [
    { hz: 50, label: '50' },
    { hz: 200, label: '200' },
    { hz: 1000, label: '1k' },
    { hz: 5000, label: '5k' },
    { hz: 20000, label: '20k', ref: true },
    ...(nyquist >= 42000 ? [{ hz: 40000, label: '40k' }] : []),
  ];

  for (const tick of compactTicks) {
    if (tick.hz > nyquist * 0.99) continue;
    const x = Math.round(freqToX(tick.hz)) + 0.5;
    if (tick.ref && nyquist > 24500) {
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = 'rgba(246, 224, 174, 0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padTop + 4);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle =
      tick.ref && nyquist > 24500 ? 'rgba(246, 224, 174, 0.78)' : 'rgba(255, 255, 255, 0.28)';
    ctx.fillText(tick.label, x, padTop + plotH + 7);
  }

  // Silky smooth Bezier FFT spline
  const displaySmooth = smoothEnvelope(smooth, 2);
  const displayPeak = smoothEnvelope(peak, 2);
  const splineN = 64;
  const livePts: CurvePoint[] = [];
  const peakPts: CurvePoint[] = [];
  for (let i = 0; i < splineN; i++) {
    const frac = i / (splineN - 1);
    const col = Math.min(SPECTRUM_NUM_COLS - 1, Math.round(frac * (SPECTRUM_NUM_COLS - 1)));
    const x = padLeft + frac * plotW;
    livePts.push({ x, y: dbToY(displaySmooth[col]) });
    peakPts.push({ x, y: dbToY(displayPeak[col]) });
  }

  ctx.beginPath();
  traceSmoothSpline(ctx, peakPts, true, 0.22);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(padLeft, padTop + plotH);
  traceSmoothSpline(ctx, livePts, false, 0.22);
  ctx.lineTo(padLeft + plotW, padTop + plotH);
  ctx.closePath();

  const fillGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
  fillGrad.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
  fillGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.05)');
  fillGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = fillGrad;
  ctx.fill();

  ctx.save();
  ctx.shadowColor = 'rgba(255, 255, 255, 0.26)';
  ctx.shadowBlur = 7;
  ctx.beginPath();
  traceSmoothSpline(ctx, livePts, true, 0.22);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  if (hoverNormX !== null) {
    const clamped = Math.max(0, Math.min(1, hoverNormX));
    const colIdx = Math.round(clamped * (SPECTRUM_NUM_COLS - 1));
    const hx = Math.round(padLeft + clamped * plotW) + 0.5;
    const hFreq = Math.pow(10, logMin + clamped * logSpan);
    const hPeakDb = peak[colIdx];
    const hy = dbToY(hPeakDb);

    ctx.save();
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, padTop);
    ctx.lineTo(hx, padTop + plotH);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(hx, hy, 2.5, 0, Math.PI * 2);
    ctx.fill();

    const dbText = hPeakDb <= SPECTRUM_MIN_DB + 1 ? '−∞' : `${hPeakDb.toFixed(1)} dB`;
    const label = `${formatFreq(hFreq)} · ${dbText}`;
    ctx.font = '600 9.5px "Segoe UI", system-ui, sans-serif';
    const textW = ctx.measureText(label).width;
    const boxW = textW + 12;
    const boxH = 17;
    const boxX = clamped > 0.62 ? padLeft + 6 : w - padRight - boxW - 4;
    const boxY = padTop + 2;

    ctx.fillStyle = 'rgba(14, 15, 19, 0.88)';
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, boxX + boxW / 2, boxY + boxH / 2 + 0.5);
  }

  ctx.restore();
}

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

const AUDIT_LOG_MIN_HZ = 20;

/** Maps a frequency in Hz to normalized horizontal/vertical plot coordinates [0..1]. */
export function auditFreqToNorm(hz: number, nyquist: number, scale: AuditFreqScale): number {
  if (nyquist <= 0) return 0;
  if (scale === 'log') {
    const safeNyq = Math.max(AUDIT_LOG_MIN_HZ * 2, nyquist);
    const logMin = Math.log10(AUDIT_LOG_MIN_HZ);
    const logMax = Math.log10(safeNyq);
    const clampedHz = Math.max(AUDIT_LOG_MIN_HZ, Math.min(safeNyq, hz));
    return clamp01((Math.log10(clampedHz) - logMin) / (logMax - logMin));
  }
  return clamp01(hz / nyquist);
}

/** Inverse of `auditFreqToNorm`: maps normalized coordinate [0..1] back to Hz. */
export function auditNormToFreq(norm: number, nyquist: number, scale: AuditFreqScale): number {
  const t = clamp01(norm);
  if (nyquist <= 0) return 0;
  if (scale === 'log') {
    const safeNyq = Math.max(AUDIT_LOG_MIN_HZ * 2, nyquist);
    const logMin = Math.log10(AUDIT_LOG_MIN_HZ);
    const logMax = Math.log10(safeNyq);
    return Math.pow(10, logMin + t * (logMax - logMin));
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

    let chosen: { align: 'left' | 'right'; textX: number; left: number; right: number; row: number } | null =
      null;

    for (let row = 0; row < 4 && !chosen; row++) {
      for (const side of order) {
        const textX = side === 'right' ? item.x + gapPx : item.x - gapPx;
        const left = side === 'right' ? textX : textX - item.width;
        const right = side === 'right' ? textX + item.width : textX;
        // Canvas textAlign: placing text to the right of `x` grows rightward ('left'); left of `x` grows leftward ('right')
        const align: 'left' | 'right' = side === 'right' ? 'left' : 'right';
        if (fitsOnRow(left, right, row)) {
          chosen = { align, textX, left, right, row };
          break;
        }
      }
    }

    if (!chosen) {
      // Fallback: clamp inside plot on next available row
      const side: 'left' | 'right' = item.x > (minX + maxX) * 0.5 ? 'left' : 'right';
      const rawTextX = side === 'right' ? item.x + gapPx : item.x - gapPx;
      const textX =
        side === 'right'
          ? Math.min(maxX - item.width - 2, Math.max(minX + 2, rawTextX))
          : Math.max(minX + item.width + 2, Math.min(maxX - 2, rawTextX));
      const left = side === 'right' ? textX : textX - item.width;
      const right = side === 'right' ? textX + item.width : textX;
      const align: 'left' | 'right' = side === 'right' ? 'left' : 'right';
      chosen = { align, textX, left, right, row: 2 };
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
 * - Aggregates multiple bins per column via max (peak) and power-mean (avg) so sharp cliffs
 *   and narrow tones survive intact.
 * - Linearly interpolates sub-bin intervals at low frequencies in Log mode for smooth bass curves.
 */
function sampleResponseCurves(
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
  const binHz = nyquist / Math.max(1, srcLen - 1);

  for (let i = 0; i < sampleCount; i++) {
    const fCenter = auditNormToFreq(i / (sampleCount - 1), nyquist, freqScale);
    const fLo =
      i === 0
        ? fCenter
        : auditNormToFreq((i - 0.5) / (sampleCount - 1), nyquist, freqScale);
    const fHi =
      i === sampleCount - 1
        ? fCenter
        : auditNormToFreq((i + 0.5) / (sampleCount - 1), nyquist, freqScale);

    const exactBin = Math.max(1, Math.min(srcLen - 1, fCenter / binHz));
    const b0 = Math.max(1, Math.floor(fLo / binHz));
    const b1 = Math.min(srcLen - 1, Math.ceil(fHi / binHz));

    if (b1 <= b0 + 1) {
      // Sub-bin interpolation (primarily low-frequency Log scale)
      const i0 = Math.max(1, Math.floor(exactBin));
      const i1 = Math.min(srcLen - 1, i0 + 1);
      const frac = exactBin - i0;
      peakVals[i] = srcPeak[i0] * (1 - frac) + srcPeak[i1] * frac;
      avgVals[i] = srcAvg[i0] * (1 - frac) + srcAvg[i1] * frac;
    } else {
      let pk = -120;
      let pwrSum = 0;
      let cnt = 0;
      for (let b = b0; b <= b1; b++) {
        if (srcPeak[b] > pk) pk = srcPeak[b];
        const db = srcAvg[b];
        pwrSum += db > -119.5 ? Math.pow(10, db / 10) : 0;
        cnt++;
      }
      peakVals[i] = pk;
      const meanPwr = cnt > 0 ? pwrSum / cnt : 0;
      avgVals[i] = meanPwr > 1e-12 ? 10 * Math.log10(meanPwr) : -120;
    }
  }

  return { peakVals, avgVals };
}

export const AUDIT_RESPONSE_PAD = {
  left: 40,
  right: 16,
  top: 28,
  bottom: 26,
} as const;

function drawFrequencyResponse(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  report: HiResAuditReport,
  freqScale: AuditFreqScale,
  hover: AuditHoverPoint | null,
): void {
  const { nyquist, ceilingHz, spuriousToneHz } = report;

  const { left: padLeft, right: padRight, top: padTop, bottom: padBottom } = AUDIT_RESPONSE_PAD;
  const plotW = Math.max(60, w - padLeft - padRight);
  const plotH = Math.max(60, h - padTop - padBottom);
  const minDb = -116;
  const maxDb = 0;

  const freqToX = (hz: number) => padLeft + auditFreqToNorm(hz, nyquist, freqScale) * plotW;
  // Unclamped Y allows curves below `minDb` to exit smoothly below the clipped plot floor
  const dbToY = (db: number) => padTop + (1 - (db - minDb) / (maxDb - minDb)) * plotH;

  // Subtle champagne tint across the ultrasonic region (> 22.05 kHz) on Hi-Res tracks
  if (nyquist > 24500) {
    const xCd = freqToX(22050);
    ctx.fillStyle = 'rgba(246, 224, 174, 0.04)';
    ctx.fillRect(xCd, padTop, padLeft + plotW - xCd, plotH);
  }

  // Horizontal dB grid & labels
  ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const db of [-20, -40, -60, -80, -100]) {
    const y = Math.round(dbToY(db)) + 0.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(padLeft + plotW, y);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fillText(`${db}`, padLeft - 9, y);
  }

  // Clean bottom baseline
  const floorY = Math.round(padTop + plotH) + 0.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padLeft, floorY);
  ctx.lineTo(padLeft + plotW, floorY);
  ctx.stroke();

  // Frequency X-axis grid & ticks (Log or Linear, collision-guarded)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const xTicks: Array<{ hz: number; label: string }> = [];
  if (freqScale === 'log') {
    const candidates = [
      { hz: 20, label: '20' },
      { hz: 50, label: '50' },
      { hz: 100, label: '100' },
      { hz: 200, label: '200' },
      { hz: 500, label: '500' },
      { hz: 1000, label: '1k' },
      { hz: 2000, label: '2k' },
      { hz: 5000, label: '5k' },
      { hz: 10000, label: '10k' },
      { hz: 20000, label: '20k' },
      { hz: 30000, label: '30k' },
      { hz: 40000, label: '40k' },
      { hz: 60000, label: '60k' },
      { hz: 80000, label: '80k' },
    ];
    for (const c of candidates) {
      if (c.hz <= nyquist * 0.995) xTicks.push(c);
    }
  } else {
    const maxKhz = nyquist / 1000;
    const stepKhz = maxKhz > 70 ? 15 : maxKhz > 32 ? 8 : 4;
    for (let khz = 0; khz <= maxKhz + 0.05; khz += stepKhz) {
      xTicks.push({ hz: khz * 1000, label: `${khz}k` });
    }
  }

  let lastTickLabelRight = -Infinity;
  for (const tick of xTicks) {
    const x = Math.round(freqToX(tick.hz)) + 0.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.048)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, padTop);
    ctx.lineTo(x, padTop + plotH);
    ctx.stroke();

    const tw = ctx.measureText(tick.label).width;
    const labelLeft = x - tw / 2;
    if (labelLeft >= lastTickLabelRight + 14) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.fillText(tick.label, x, padTop + plotH + 8);
      lastTickLabelRight = x + tw / 2;
    }
  }

  // Top frequency region headers (pixel-width collision guarded for 44.1 / 96 / 192 kHz & Log/Lin)
  ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';

  const bandRegions =
    freqScale === 'log'
      ? [
          { lo: 20, hi: 250, text: 'Sub & Bass' },
          { lo: 250, hi: 2000, text: 'Midrange' },
          { lo: 2000, hi: 8000, text: 'Presence' },
          { lo: 8000, hi: Math.min(22050, nyquist), text: 'Air' },
          ...(nyquist > 26000 ? [{ lo: 22050, hi: nyquist, text: 'Ultrasonic' }] : []),
        ]
      : nyquist > 60000
        ? [
            { lo: 0, hi: 22050, text: 'Audible (0–22 kHz)' },
            { lo: 22050, hi: nyquist, text: 'Ultrasonic' },
          ]
        : nyquist > 26000
          ? [
              { lo: 0, hi: 4500, text: 'Bass' },
              { lo: 4500, hi: 11000, text: 'Presence' },
              { lo: 11000, hi: 22050, text: 'Air' },
              { lo: 22050, hi: nyquist, text: 'Ultrasonic' },
            ]
          : [
              { lo: 0, hi: 3500, text: 'Bass & Low-Mid' },
              { lo: 3500, hi: 9500, text: 'Presence' },
              { lo: 9500, hi: nyquist, text: 'Air & Harmonics' },
            ];

  let lastRegionRight = padLeft - 8;
  for (const reg of bandRegions) {
    if (reg.lo >= nyquist * 0.96) continue;
    const x0 = freqToX(reg.lo);
    const x1 = freqToX(Math.min(nyquist, reg.hi));
    const cx = (x0 + x1) * 0.5;
    const tw = ctx.measureText(reg.text).width;
    const left = cx - tw * 0.5;
    const right = cx + tw * 0.5;
    if (left >= Math.max(padLeft, lastRegionRight + 14) && right <= padLeft + plotW) {
      ctx.fillText(reg.text, cx, padTop - 9);
      lastRegionRight = right;
    }
  }

  // High-precision curves sampled directly from full 2048 FFT bins
  const sampleCount = Math.max(128, Math.min(260, Math.round(plotW / 3.5)));
  const { peakVals, avgVals } = sampleResponseCurves(report, sampleCount, freqScale);
  const displayPeak = smoothEnvelope(peakVals, 1);
  const displayAvg = smoothEnvelope(avgVals, 1);

  const peakPts: CurvePoint[] = [];
  const avgPts: CurvePoint[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const frac = i / (sampleCount - 1);
    const x = padLeft + frac * plotW;
    peakPts.push({ x, y: dbToY(displayPeak[i]) });
    avgPts.push({ x, y: dbToY(displayAvg[i]) });
  }

  // Clip curves cleanly to plot bounds so sub-floor segments vanish cleanly instead of glowing on X-axis
  ctx.save();
  ctx.beginPath();
  ctx.rect(padLeft, padTop, plotW, plotH);
  ctx.clip();

  // Dynamic headroom band between Peak Hold and Mean curves
  ctx.beginPath();
  traceSmoothSpline(ctx, peakPts, true, 0.16);
  traceSmoothSpline(ctx, [...avgPts].reverse(), false, 0.16);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.fill();

  // Peak Hold stroke
  ctx.beginPath();
  traceSmoothSpline(ctx, peakPts, true, 0.16);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Mean curve vertical gradient fill
  ctx.beginPath();
  ctx.moveTo(padLeft, padTop + plotH + 4);
  traceSmoothSpline(ctx, avgPts, false, 0.16);
  ctx.lineTo(padLeft + plotW, padTop + plotH + 4);
  ctx.closePath();

  const fillGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
  fillGrad.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
  fillGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.06)');
  fillGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = fillGrad;
  ctx.fill();

  // Primary Mean curve stroke with subtle cinema glow
  ctx.save();
  ctx.shadowColor = 'rgba(255, 255, 255, 0.24)';
  ctx.shadowBlur = 7;
  ctx.beginPath();
  traceSmoothSpline(ctx, avgPts, true, 0.16);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.93)';
  ctx.lineWidth = 1.55;
  ctx.stroke();
  ctx.restore();

  ctx.restore(); // End plot clip

  // Vertical forensic reference lines + collision-free labels
  ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  const refAnnotations: AuditAnnotationInput[] = [];

  if (nyquist > 24500) {
    const xCd = Math.round(freqToX(22050)) + 0.5;
    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(246, 224, 174, 0.44)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xCd, padTop);
    ctx.lineTo(xCd, padTop + plotH);
    ctx.stroke();
    ctx.restore();

    const text = '22.05 kHz · CD Limit';
    refAnnotations.push({
      id: 'cd-limit',
      x: xCd,
      text,
      width: ctx.measureText(text).width,
      color: 'rgba(246, 224, 174, 0.86)',
      preferSide: 'right',
    });
  }

  if (ceilingHz > 1500 && ceilingHz <= nyquist) {
    const xCeil = Math.round(freqToX(ceilingHz)) + 0.5;
    ctx.save();
    ctx.setLineDash([2, 4]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xCeil, padTop);
    ctx.lineTo(xCeil, padTop + plotH);
    ctx.stroke();
    ctx.restore();

    const text = `Ceiling ${(ceilingHz / 1000).toFixed(1)} kHz`;
    refAnnotations.push({
      id: 'ceiling',
      x: xCeil,
      text,
      width: ctx.measureText(text).width,
      color: 'rgba(255, 255, 255, 0.76)',
      preferSide: ceilingHz < 22050 ? 'left' : 'right',
    });
  }

  if (spuriousToneHz !== null && spuriousToneHz > 22500 && spuriousToneHz < nyquist * 0.98) {
    const xTone = Math.round(freqToX(spuriousToneHz)) + 0.5;
    ctx.save();
    ctx.setLineDash([1, 4]);
    ctx.strokeStyle = 'rgba(246, 200, 128, 0.34)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xTone, padTop);
    ctx.lineTo(xTone, padTop + plotH);
    ctx.stroke();
    ctx.restore();

    const text = `Tone ${(spuriousToneHz / 1000).toFixed(1)} kHz`;
    refAnnotations.push({
      id: 'spurious-tone',
      x: xTone,
      text,
      width: ctx.measureText(text).width,
      color: 'rgba(246, 200, 128, 0.74)',
      preferSide: 'right',
    });
  }

  const placedRefs = layoutNonOverlappingAnnotations(refAnnotations, padLeft, padLeft + plotW);
  ctx.textBaseline = 'top';
  for (const p of placedRefs) {
    ctx.textAlign = p.align;
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.textX, padTop + 5 + p.row * 16);
  }

  // Interactive hover crosshair with dual Mean + Peak markers
  if (hover) {
    const clamped = clamp01(hover.normX);
    const hx = Math.round(padLeft + clamped * plotW) + 0.5;
    const hz = auditNormToFreq(clamped, nyquist, freqScale);
    const idx = Math.min(sampleCount - 1, Math.round(clamped * (sampleCount - 1)));
    const avgDb = displayAvg[idx];
    const pkDb = displayPeak[idx];
    const avgY = dbToY(avgDb);
    const pkY = dbToY(pkDb);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, padTop);
    ctx.lineTo(hx, padTop + plotH);
    ctx.stroke();

    // Peak curve ring marker
    if (pkY >= padTop && pkY <= padTop + plotH) {
      ctx.save();
      ctx.fillStyle = 'rgba(12, 13, 17, 0.9)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.arc(hx, pkY, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Mean curve solid dot marker
    if (avgY >= padTop && avgY <= padTop + plotH) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(hx, avgY, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const freqStr = formatFreq(hz);
    const avgText = avgDb <= minDb + 0.5 ? '−∞' : `${avgDb.toFixed(1)} dB`;
    const pkText = pkDb <= minDb + 0.5 ? '−∞' : `${pkDb.toFixed(1)} dB`;
    const label = `${freqStr}  ·  ${describeFrequencyBand(hz)}  ·  Mean ${avgText}  ·  Peak ${pkText}`;

    ctx.font = '600 10.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    const twTxt = ctx.measureText(label).width;
    const boxW = twTxt + 20;
    const boxH = 24;
    const topSafeY = padTop + (placedRefs.length > 0 ? 28 : 8);
    const anchorY = Math.min(
      padTop + plotH - boxH - 8,
      Math.max(topSafeY, Math.min(avgY, pkY) - 34),
    );
    const boxX = Math.max(padLeft + 6, Math.min(padLeft + plotW - boxW - 6, hx - boxW / 2));

    ctx.fillStyle = 'rgba(10, 11, 15, 0.92)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(boxX, anchorY, boxW, boxH, 999);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, boxX + boxW / 2, anchorY + boxH / 2 + 0.5);
  }
}

export const AUDIT_SPEC_PAD = {
  left: 40,
  right: 46,
  top: 14,
  bottom: 28,
} as const;

export interface SpectrogramProbeResult {
  hz: number;
  timeSec: number;
  db: number;
  passageLabel: string | null;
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
  const hz = auditNormToFreq(1 - ny, nyquist, freqScale);
  const row = Math.max(
    0,
    Math.min(specRows - 1, Math.round((hz / Math.max(1, nyquist)) * (specRows - 1))),
  );
  const db = specData[col * specRows + row] ?? -120;

  let timeSec = nx * Math.max(1, durationSec || 60);
  let passageLabel: string | null = null;

  if (passages && passages.length > 0) {
    const found =
      passages.find((p) => col >= p.startCol && col < p.endCol) ??
      passages[passages.length - 1];
    const spanCols = Math.max(1, found.endCol - found.startCol - 1);
    const localFrac = clamp01((col - found.startCol) / spanCols);
    timeSec = found.startSec + localFrac * Math.max(0, found.endSec - found.startSec);
    passageLabel = found.label;
  }

  return { hz, timeSec, db, passageLabel };
}

// 1-entry bitmap cache so 2D spectrogram hover redraws run at 120fps without rebuilding ImageData
let cachedSpecBitmap: {
  specData: Float32Array;
  freqScale: AuditFreqScale;
  palette: AuditSpecPalette;
  canvas: HTMLCanvasElement;
} | null = null;

function getSpectrogramBitmap(
  report: HiResAuditReport,
  freqScale: AuditFreqScale,
  palette: AuditSpecPalette,
): HTMLCanvasElement | null {
  if (
    cachedSpecBitmap &&
    cachedSpecBitmap.specData === report.specData &&
    cachedSpecBitmap.freqScale === freqScale &&
    cachedSpecBitmap.palette === palette
  ) {
    return cachedSpecBitmap.canvas;
  }

  const { specCols, specRows, specData, nyquist } = report;
  const off = document.createElement('canvas');
  off.width = specCols;
  off.height = specRows;
  const octx = off.getContext('2d');
  if (!octx) return null;

  const img = octx.createImageData(specCols, specRows);
  const px = img.data;
  const isHiRes = nyquist > 24500;
  const dbSpan = SPEC_MAX_DB - SPEC_MIN_DB;

  // Precompute vertical row mapping (Linear or Logarithmic with linear row interpolation)
  const rowSrcFloor = new Int32Array(specRows);
  const rowSrcCeil = new Int32Array(specRows);
  const rowSrcFrac = new Float32Array(specRows);
  const rowUltrasonic = new Uint8Array(specRows);

  for (let y = 0; y < specRows; y++) {
    const normFreq = 1 - y / Math.max(1, specRows - 1);
    const hz = auditNormToFreq(normFreq, nyquist, freqScale);
    const srcR = clamp01(hz / Math.max(1, nyquist)) * (specRows - 1);
    const r0 = Math.floor(srcR);
    const r1 = Math.min(specRows - 1, r0 + 1);
    rowSrcFloor[y] = r0;
    rowSrcCeil[y] = r1;
    rowSrcFrac[y] = srcR - r0;
    rowUltrasonic[y] = isHiRes && hz >= 22050 ? 1 : 0;
  }

  for (let c = 0; c < specCols; c++) {
    const colBase = c * specRows;
    for (let y = 0; y < specRows; y++) {
      const r0 = rowSrcFloor[y];
      const r1 = rowSrcCeil[y];
      const frac = rowSrcFrac[y];
      const db =
        r0 === r1
          ? specData[colBase + r0]
          : specData[colBase + r0] * (1 - frac) + specData[colBase + r1] * frac;
      const norm = (db - SPEC_MIN_DB) / dbSpan;
      const [red, grn, blu, alpha] = sampleSpecColor(norm, palette, rowUltrasonic[y] === 1);
      const idx = (y * specCols + c) * 4;
      px[idx] = red;
      px[idx + 1] = grn;
      px[idx + 2] = blu;
      px[idx + 3] = alpha;
    }
  }

  octx.putImageData(img, 0, 0);
  cachedSpecBitmap = { specData, freqScale, palette, canvas: off };
  return off;
}

function drawSpectrogram(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  report: HiResAuditReport,
  freqScale: AuditFreqScale,
  palette: AuditSpecPalette,
  hover: AuditHoverPoint | null,
): void {
  const { specCols, nyquist, ceilingHz, spuriousToneHz, passages, mode, durationSec } = report;
  const { left: padLeft, right: padRight, top: padTop, bottom: padBottom } = AUDIT_SPEC_PAD;
  const plotW = Math.max(60, w - padLeft - padRight);
  const plotH = Math.max(60, h - padTop - padBottom);

  const freqToY = (hz: number) =>
    padTop + (1 - auditFreqToNorm(hz, nyquist, freqScale)) * plotH;

  // 1. Render cached high-resolution spectrogram bitmap
  const bitmap = getSpectrogramBitmap(report, freqScale, palette);
  if (bitmap) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, padLeft, padTop, plotW, plotH);
  }

  // Clean bottom baseline
  const floorY = Math.round(padTop + plotH) + 0.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padLeft, floorY);
  ctx.lineTo(padLeft + plotW, floorY);
  ctx.stroke();

  // 2. Passage splice hairlines (only for multi-passage Quick mode, never in continuous Full Track)
  const isDiscretePassages = mode !== 'full' && passages && passages.length > 1;
  if (isDiscretePassages) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
    ctx.lineWidth = 1;
    for (let i = 0; i < passages.length - 1; i++) {
      const fracX = passages[i].endCol / Math.max(1, specCols);
      const x = Math.round(padLeft + fracX * plotW) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();
    }
  }

  // 3. Y-axis frequency grid & ticks (Linear or Log, collision-guarded)
  ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  const yTicks: Array<{ hz: number; label: string }> = [];
  if (freqScale === 'log') {
    const candidates = [
      { hz: 50, label: '50' },
      { hz: 200, label: '200' },
      { hz: 500, label: '500' },
      { hz: 1000, label: '1k' },
      { hz: 2000, label: '2k' },
      { hz: 5000, label: '5k' },
      { hz: 10000, label: '10k' },
      { hz: 20000, label: '20k' },
      { hz: 40000, label: '40k' },
      { hz: 80000, label: '80k' },
    ];
    for (const c of candidates) {
      if (c.hz <= nyquist * 0.995) yTicks.push(c);
    }
  } else {
    const maxKhz = nyquist / 1000;
    const tickStep = maxKhz > 70 ? 20 : maxKhz > 32 ? 10 : 4;
    // Skip 0k label on Y-axis so bottom-left corner never crowds the 0:00 timestamp
    for (let khz = tickStep; khz <= maxKhz + 0.1; khz += tickStep) {
      yTicks.push({ hz: khz * 1000, label: `${khz}k` });
    }
  }

  let lastLabelY = Infinity;
  for (const tick of yTicks) {
    const y = Math.round(freqToY(tick.hz)) + 0.5;
    if (y < padTop - 2 || y > padTop + plotH + 2) continue;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(padLeft + plotW, y);
    ctx.stroke();

    if (Math.abs(lastLabelY - y) >= 20) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fillText(tick.label, padLeft - 9, y);
      lastLabelY = y;
    }
  }

  // 4. Horizontal forensic reference lines (CD Limit + Ceiling + Spurious Tone) with anti-collision
  const horizRefs: Array<{
    hz: number;
    y: number;
    label: string;
    stroke: string;
    text: string;
    dash: number[];
    preferRight: boolean;
  }> = [];

  if (nyquist > 24500) {
    horizRefs.push({
      hz: 22050,
      y: Math.round(freqToY(22050)) + 0.5,
      label: '22.05 kHz · CD Limit',
      stroke: 'rgba(246, 224, 174, 0.52)',
      text: 'rgba(246, 224, 174, 0.88)',
      dash: [3, 4],
      preferRight: false,
    });
  }

  if (ceilingHz > 2000 && ceilingHz < nyquist * 0.99) {
    horizRefs.push({
      hz: ceilingHz,
      y: Math.round(freqToY(ceilingHz)) + 0.5,
      label: `Ceiling ${(ceilingHz / 1000).toFixed(1)} kHz`,
      stroke: 'rgba(255, 255, 255, 0.48)',
      text: 'rgba(255, 255, 255, 0.8)',
      dash: [2, 4],
      preferRight: true,
    });
  }

  if (spuriousToneHz !== null && spuriousToneHz > 22500 && spuriousToneHz < nyquist * 0.98) {
    horizRefs.push({
      hz: spuriousToneHz,
      y: Math.round(freqToY(spuriousToneHz)) + 0.5,
      label: `Tone ${(spuriousToneHz / 1000).toFixed(1)} kHz`,
      stroke: 'rgba(246, 200, 128, 0.42)',
      text: 'rgba(246, 200, 128, 0.82)',
      dash: [1, 4],
      preferRight: true,
    });
  }

  const placedRightYs: number[] = [];
  const placedLeftYs: number[] = [];
  ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';

  for (const ref of horizRefs) {
    if (ref.y < padTop + 2 || ref.y > padTop + plotH - 2) continue;

    ctx.save();
    ctx.setLineDash(ref.dash);
    ctx.strokeStyle = ref.stroke;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, ref.y);
    ctx.lineTo(padLeft + plotW, ref.y);
    ctx.stroke();
    ctx.restore();

    const rightBusy = placedRightYs.some((py) => Math.abs(py - ref.y) < 16);
    const leftBusy = placedLeftYs.some((py) => Math.abs(py - ref.y) < 16);
    const useRight = ref.preferRight ? !rightBusy || leftBusy : leftBusy && !rightBusy;
    const placeBelow = ref.y < padTop + 16;

    ctx.textAlign = useRight ? 'right' : 'left';
    ctx.textBaseline = placeBelow ? 'top' : 'bottom';
    ctx.fillStyle = ref.text;
    ctx.fillText(
      ref.label,
      useRight ? padLeft + plotW - 7 : padLeft + 7,
      placeBelow ? ref.y + 4 : ref.y - 4,
    );

    if (useRight) placedRightYs.push(ref.y);
    else placedLeftYs.push(ref.y);
  }

  // 5. Real timestamp X-axis labels
  ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.44)';

  if (isDiscretePassages) {
    const colW = plotW / Math.max(1, passages.length);
    for (const p of passages) {
      const cx = padLeft + ((p.startCol + p.endCol) * 0.5 / Math.max(1, specCols)) * plotW;
      const ts = formatDuration(p.startSec);
      const label = colW >= 115 ? `${p.label} · ${ts}` : ts;
      ctx.fillText(label, cx, padTop + plotH + 8);
    }
  } else {
    const dur = Math.max(1, durationSec || 60);
    const tickCount = Math.max(4, Math.min(7, Math.floor(plotW / 120) + 1));
    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      const x = padLeft + frac * plotW;
      const label = formatDuration(frac * dur);
      ctx.textAlign = i === 0 ? 'left' : i === tickCount ? 'right' : 'center';
      ctx.fillText(label, x, padTop + plotH + 8);
    }
  }

  // 6. Sleek vertical dB color scale bar on right gutter (0 to -108 dB)
  const barX = Math.round(padLeft + plotW + 10);
  const barW = 4;
  const barGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
  for (let s = 0; s <= 10; s++) {
    const frac = s / 10; // 0 = top (0 dB), 1 = bottom (-108 dB)
    const [r, g, b, a] = sampleSpecColor(1 - frac, palette, false);
    const effA = Math.max(0.14, (a / 255) * 0.84);
    barGrad.addColorStop(frac, `rgba(${r}, ${g}, ${b}, ${effA.toFixed(3)})`);
  }
  ctx.fillStyle = barGrad;
  ctx.beginPath();
  ctx.roundRect(barX, padTop, barW, plotH, 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = '500 9px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
  for (const dbTick of [0, -25, -50, -75, -100]) {
    const t = clamp01((dbTick - SPEC_MIN_DB) / (SPEC_MAX_DB - SPEC_MIN_DB));
    const y = padTop + (1 - t) * plotH;
    const clampedY = Math.max(padTop + 5, Math.min(padTop + plotH - 5, y));
    ctx.fillText(`${dbTick}`, barX + barW + 6, clampedY);
  }

  // 7. Interactive 2D hover crosshair (Frequency · Timestamp · Local dB)
  if (hover && hover.normY !== undefined) {
    const nx = clamp01(hover.normX);
    const ny = clamp01(hover.normY);
    const hx = Math.round(padLeft + nx * plotW) + 0.5;
    const hy = Math.round(padTop + ny * plotH) + 0.5;
    const probe = resolveSpectrogramPoint(report, nx, ny, freqScale);

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, padTop);
    ctx.lineTo(hx, padTop + plotH);
    ctx.moveTo(padLeft, hy);
    ctx.lineTo(padLeft + plotW, hy);
    ctx.stroke();

    ctx.fillStyle = 'rgba(10, 11, 15, 0.85)';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    const dbStr = probe.db <= SPEC_MIN_DB + 0.5 ? '−∞ dB' : `${probe.db.toFixed(1)} dB`;
    const label = `${formatFreq(probe.hz)}  ·  ${formatDuration(probe.timeSec)}  ·  ${dbStr}`;

    ctx.font = '600 10.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    const twTxt = ctx.measureText(label).width;
    const boxW = twTxt + 20;
    const boxH = 24;
    const boxX = Math.max(padLeft + 6, Math.min(padLeft + plotW - boxW - 6, hx + 12));
    const preferAbove = hy > padTop + 42;
    const boxY = Math.max(
      padTop + 6,
      Math.min(padTop + plotH - boxH - 6, preferAbove ? hy - boxH - 10 : hy + 12),
    );
    const finalX =
      hx + 12 + boxW > padLeft + plotW - 6
        ? Math.max(padLeft + 6, hx - boxW - 12)
        : boxX;

    ctx.fillStyle = 'rgba(10, 11, 15, 0.92)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(finalX, boxY, boxW, boxH, 999);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, finalX + boxW / 2, boxY + boxH / 2 + 0.5);
  }
}

export function drawAuditCanvas(
  canvas: HTMLCanvasElement,
  report: HiResAuditReport,
  vizMode: 'response' | 'spectrogram',
  hoverOrOptions: number | null | AuditDrawOptions = null,
): void {
  const frame = prepareHiDpiCanvas(canvas);
  if (!frame) return;
  const { ctx, width: w, height: h } = frame;

  const options: AuditDrawOptions =
    typeof hoverOrOptions === 'number'
      ? { hover: { normX: hoverOrOptions } }
      : hoverOrOptions === null
        ? { hover: null }
        : hoverOrOptions;

  const freqScale: AuditFreqScale = options.freqScale ?? 'linear';
  const specPalette: AuditSpecPalette = options.specPalette ?? 'silver-gold';
  const hover = options.hover ?? null;

  if (vizMode === 'response') {
    drawFrequencyResponse(ctx, w, h, report, freqScale, hover);
  } else {
    drawSpectrogram(ctx, w, h, report, freqScale, specPalette, hover);
  }

  ctx.restore();
}
