import type { HiResAuditReport } from '@/utils/hiresAudit';
import {
  describeFrequencyBand,
  prepareHiDpiCanvas,
  traceMonotonicSpline,
  type CurvePoint,
} from '@/utils/canvasCurves';
import { clamp01 } from '@/utils/math';
import {
  AUDIT_RESPONSE_PAD,
  LIVE_SPECTRUM_PAD,
  SPECTRUM_MAX_DB,
  SPECTRUM_MIN_DB,
  SPECTRUM_MIN_FREQ,
  SPECTRUM_NUM_COLS,
  auditFreqToNorm,
  auditNormToFreq,
  dbToNorm,
  formatFreq,
  layoutNonOverlappingAnnotations,
  sampleResponseCurves,
  type AuditAnnotationInput,
  type AuditDrawOptions,
  type AuditFreqScale,
  type AuditHoverPoint,
  type AuditSpecPalette,
} from '@/utils/analyzerMath';
import {
  clearSpectrogramCache,
  computeAuditPlotRect,
  drawSpectrogram,
  type AuditPlotRect,
} from '@/utils/analyzerSpectrogram';

export { computeAuditPlotRect, type AuditPlotRect };

export {
  AUDIT_RESPONSE_PAD,
  AUDIT_SPEC_PAD,
  LIVE_SPECTRUM_PAD,
  SPECTRUM_MAX_DB,
  SPECTRUM_MIN_DB,
  SPECTRUM_MIN_FREQ,
  SPECTRUM_NUM_COLS,
  auditFreqToNorm,
  auditNormToFreq,
  dbToNorm,
  formatDbfs,
  formatFreq,
  layoutNonOverlappingAnnotations,
  resolveSpectrogramPoint,
  sampleResponseCurves,
  sampleSpecColor,
  type AuditAnnotationInput,
  type AuditAnnotationPlacement,
  type AuditDrawOptions,
  type AuditFreqScale,
  type AuditHoverPoint,
  type AuditSpecPalette,
  type SpectrogramProbeResult,
} from '@/utils/analyzerMath';

export interface LiveSpectrumDrawArgs {
  canvas: HTMLCanvasElement;
  smooth: Float32Array;
  peak: Float32Array;
  raw?: Float32Array;
  nyquist: number;
  hoverNormX: number | null;
  cssWidth?: number;
  cssHeight?: number;
}

const livePts: CurvePoint[] = Array.from({ length: SPECTRUM_NUM_COLS }, () => ({ x: 0, y: 0 }));
const peakPts: CurvePoint[] = Array.from({ length: SPECTRUM_NUM_COLS }, () => ({ x: 0, y: 0 }));

function ensureLivePointCapacity(count: number): void {
  while (livePts.length < count) {
    livePts.push({ x: 0, y: 0 });
    peakPts.push({ x: 0, y: 0 });
  }
}

const LIVE_COMPACT_TICKS_LOW_SR: ReadonlyArray<{ hz: number; label: string; ref?: boolean }> = [
  { hz: 50, label: '50' },
  { hz: 200, label: '200' },
  { hz: 1000, label: '1k' },
  { hz: 5000, label: '5k' },
  { hz: 10000, label: '10k' },
];

const LIVE_COMPACT_TICKS_STANDARD: ReadonlyArray<{ hz: number; label: string; ref?: boolean }> = [
  { hz: 50, label: '50' },
  { hz: 200, label: '200' },
  { hz: 1000, label: '1k' },
  { hz: 5000, label: '5k' },
  { hz: 20000, label: '20k', ref: true },
];

const LIVE_COMPACT_TICKS_HIRES: ReadonlyArray<{ hz: number; label: string; ref?: boolean }> = [
  ...LIVE_COMPACT_TICKS_STANDARD,
  { hz: 40000, label: '40k' },
];

const LIVE_DB_TICKS = [-20, -40, -60, -80, -100] as const;
const LIVE_REF_LINE_DASH: number[] = [2, 3];
const LIVE_HOVER_LINE_DASH: number[] = [2, 2];

interface LiveFillGradEntry {
  padTop: number;
  plotH: number;
  grad: CanvasGradient;
}

let liveFillGradCache = new WeakMap<CanvasRenderingContext2D, LiveFillGradEntry>();

export function drawLiveSpectrumCanvas({
  canvas,
  smooth,
  peak,
  raw,
  nyquist,
  hoverNormX,
  cssWidth,
  cssHeight,
}: LiveSpectrumDrawArgs): void {
  const frame = prepareHiDpiCanvas(canvas, cssWidth, cssHeight);
  if (!frame) return;
  const { ctx, width: w, height: h } = frame;

  try {
    const { left: padLeft, right: padRight, top: padTop, bottom: padBottom } = LIVE_SPECTRUM_PAD;
    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBottom;
    if (plotW <= 10 || plotH <= 10) return;

    const dbToY = (db: number) =>
      padTop + (1 - dbToNorm(db, SPECTRUM_MIN_DB, SPECTRUM_MAX_DB)) * plotH;

    // Calibrated dBFS Y-axis grid & tick labels
    ctx.font = '500 9px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    let lastDbLabelY = -Infinity;
    for (const db of LIVE_DB_TICKS) {
      const y = Math.round(dbToY(db)) + 0.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      if (y - lastDbLabelY >= 16) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
        ctx.fillText(`${db}`, padLeft - 6, y);
        lastDbLabelY = y;
      }
    }

    const baseY = Math.round(padTop + plotH) + 0.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, baseY);
    ctx.lineTo(padLeft + plotW, baseY);
    ctx.stroke();

    if (!Number.isFinite(nyquist) || nyquist <= SPECTRUM_MIN_FREQ) return;

    const logMin = Math.log10(SPECTRUM_MIN_FREQ);
    const logSpan = Math.log10(nyquist) - logMin;
    if (!Number.isFinite(logSpan) || logSpan <= 0) return;

    const freqToX = (hz: number) => padLeft + ((Math.log10(hz) - logMin) / logSpan) * plotW;

    ctx.font = '500 9.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const compactTicks =
      nyquist >= 42000
        ? LIVE_COMPACT_TICKS_HIRES
        : nyquist < 20000
          ? LIVE_COMPACT_TICKS_LOW_SR
          : LIVE_COMPACT_TICKS_STANDARD;

    let lastFreqLabelRight = -Infinity;
    for (const tick of compactTicks) {
      if (tick.hz > nyquist * 0.99) continue;
      const x = Math.round(freqToX(tick.hz)) + 0.5;
      if (tick.ref && nyquist > 24500) {
        ctx.save();
        try {
          ctx.setLineDash(LIVE_REF_LINE_DASH);
          ctx.strokeStyle = 'rgba(246, 224, 174, 0.3)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, padTop + 4);
          ctx.lineTo(x, padTop + plotH);
          ctx.stroke();
        } finally {
          ctx.restore();
        }
      }
      const tw = ctx.measureText(tick.label).width;
      if (x - tw / 2 >= lastFreqLabelRight + 8) {
        ctx.fillStyle =
          tick.ref && nyquist > 24500 ? 'rgba(246, 224, 174, 0.78)' : 'rgba(255, 255, 255, 0.28)';
        ctx.fillText(tick.label, x, padTop + plotH + 7);
        lastFreqLabelRight = x + tw / 2;
      }
    }

    const colCount = Math.min(smooth.length, peak.length);
    if (colCount <= 0) return;

    ensureLivePointCapacity(colCount);
    const denom = Math.max(1, colCount - 1);
    for (let i = 0; i < colCount; i++) {
      const x = padLeft + (i / denom) * plotW;
      livePts[i].x = x;
      livePts[i].y = dbToY(smooth[i]);
      peakPts[i].x = x;
      peakPts[i].y = dbToY(peak[i]);
    }

    // Strictly clip spectrum traces and fill to the calibrated plot area
    ctx.save();
    try {
      ctx.beginPath();
      ctx.rect(padLeft, padTop, plotW, plotH);
      ctx.clip();

      ctx.beginPath();
      traceMonotonicSpline(ctx, peakPts, true, colCount);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(padLeft, padTop + plotH);
      traceMonotonicSpline(ctx, livePts, false, colCount);
      ctx.lineTo(padLeft + plotW, padTop + plotH);
      ctx.closePath();

      const cachedGrad = liveFillGradCache.get(ctx);
      let fillGrad: CanvasGradient;
      if (cachedGrad && cachedGrad.padTop === padTop && cachedGrad.plotH === plotH) {
        fillGrad = cachedGrad.grad;
      } else {
        fillGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
        fillGrad.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
        fillGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.05)');
        fillGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        liveFillGradCache.set(ctx, { padTop, plotH, grad: fillGrad });
      }
      ctx.fillStyle = fillGrad;
      ctx.fill();

      // Double-stroke halo + primary contour (avoids expensive per-frame Gaussian shadowBlur)
      ctx.save();
      try {
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        traceMonotonicSpline(ctx, livePts, true, colCount);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 4.5;
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } finally {
        ctx.restore();
      }
    } finally {
      ctx.restore();
    }

    if (hoverNormX !== null && Number.isFinite(hoverNormX)) {
      const clamped = Math.max(0, Math.min(1, hoverNormX));
      const colIdx =
        colCount === 1 ? 0 : Math.max(0, Math.min(colCount - 1, Math.round(clamped * denom)));
      const hx = Math.round(padLeft + clamped * plotW) + 0.5;
      const hFreq = Math.pow(10, logMin + clamped * logSpan);
      const hPeakDb = peak[colIdx];
      const hRawDb = raw && colIdx < raw.length ? raw[colIdx] : null;
      const hasLiveRaw =
        hRawDb !== null && Number.isFinite(hRawDb) && hRawDb > SPECTRUM_MIN_DB + 0.5;
      const hy = dbToY(hPeakDb);

      ctx.save();
      try {
        ctx.setLineDash(LIVE_HOVER_LINE_DASH);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hx, padTop);
        ctx.lineTo(hx, padTop + plotH);
        ctx.stroke();
      } finally {
        ctx.restore();
      }

      if (Number.isFinite(hx) && Number.isFinite(hy)) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(hx, hy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      const pkText = !Number.isFinite(hPeakDb)
        ? hPeakDb === Number.POSITIVE_INFINITY
          ? '+∞ dB'
          : '−∞'
        : hPeakDb <= SPECTRUM_MIN_DB + 0.5
          ? '−∞'
          : `${hPeakDb.toFixed(1)} dB`;
      const label = hasLiveRaw
        ? `${formatFreq(hFreq)} · ${hRawDb.toFixed(1)} dB · Pk ${pkText}`
        : `${formatFreq(hFreq)} · ${pkText}`;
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
  } finally {
    ctx.restore();
  }
}

interface CachedResponseLayer {
  report: HiResAuditReport;
  freqScale: AuditFreqScale;
  width: number;
  height: number;
  dpr: number;
  canvas: HTMLCanvasElement;
  displayAvg: Float32Array;
  displayPeak: Float32Array;
  sampleCount: number;
  hasPlacedRefs: boolean;
}

let cachedResponseLayer: CachedResponseLayer | null = null;

/** Clears cached offscreen Response, Spectrogram, and Live gradient layers. */
export function clearAuditDrawCaches(): void {
  if (cachedResponseLayer) {
    cachedResponseLayer.canvas.width = 0;
    cachedResponseLayer.canvas.height = 0;
    cachedResponseLayer = null;
  }
  liveFillGradCache = new WeakMap<CanvasRenderingContext2D, LiveFillGradEntry>();
  clearSpectrogramCache();
}

function renderFrequencyResponseBase(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  report: HiResAuditReport,
  freqScale: AuditFreqScale,
): {
  displayAvg: Float32Array;
  displayPeak: Float32Array;
  sampleCount: number;
  hasPlacedRefs: boolean;
} {
  const { nyquist, ceilingHz, spuriousToneHz } = report;

  const { padLeft, padTop, plotW, plotH } = computeAuditPlotRect(w, h, AUDIT_RESPONSE_PAD);
  const minDb = -116;
  const maxDb = 0;

  const freqToX = (hz: number) => padLeft + auditFreqToNorm(hz, nyquist, freqScale) * plotW;
  const dbToY = (db: number) => padTop + (1 - (db - minDb) / (maxDb - minDb)) * plotH;

  if (nyquist > 24500) {
    const xCd = freqToX(22050);
    ctx.fillStyle = 'rgba(246, 224, 174, 0.04)';
    ctx.fillRect(xCd, padTop, padLeft + plotW - xCd, plotH);
  }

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

  const floorY = Math.round(padTop + plotH) + 0.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padLeft, floorY);
  ctx.lineTo(padLeft + plotW, floorY);
  ctx.stroke();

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

  const sampleCount = Math.max(128, Math.min(260, Math.round(plotW / 3.5)));
  const { peakVals, avgVals } = sampleResponseCurves(report, sampleCount, freqScale);

  const peakPts: CurvePoint[] = [];
  const avgPts: CurvePoint[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const frac = i / (sampleCount - 1);
    const x = padLeft + frac * plotW;
    peakPts.push({ x, y: dbToY(peakVals[i]) });
    avgPts.push({ x, y: dbToY(avgVals[i]) });
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(padLeft, padTop, plotW, plotH);
  ctx.clip();

  ctx.beginPath();
  traceMonotonicSpline(ctx, peakPts, true);
  traceMonotonicSpline(ctx, [...avgPts].reverse(), false);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.fill();

  ctx.beginPath();
  traceMonotonicSpline(ctx, peakPts, true);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(padLeft, padTop + plotH + 4);
  traceMonotonicSpline(ctx, avgPts, false);
  ctx.lineTo(padLeft + plotW, padTop + plotH + 4);
  ctx.closePath();

  const fillGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
  fillGrad.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
  fillGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.06)');
  fillGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = fillGrad;
  ctx.fill();

  ctx.save();
  ctx.shadowColor = 'rgba(255, 255, 255, 0.24)';
  ctx.shadowBlur = 7;
  ctx.beginPath();
  traceMonotonicSpline(ctx, avgPts, true);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.93)';
  ctx.lineWidth = 1.55;
  ctx.stroke();
  ctx.restore();

  ctx.restore();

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

  return {
    displayAvg: avgVals,
    displayPeak: peakVals,
    sampleCount,
    hasPlacedRefs: placedRefs.length > 0,
  };
}

function getFrequencyResponseLayer(
  report: HiResAuditReport,
  freqScale: AuditFreqScale,
  w: number,
  h: number,
  dpr: number,
): CachedResponseLayer | null {
  if (
    cachedResponseLayer &&
    cachedResponseLayer.report === report &&
    cachedResponseLayer.freqScale === freqScale &&
    cachedResponseLayer.width === w &&
    cachedResponseLayer.height === h &&
    cachedResponseLayer.dpr === dpr
  ) {
    return cachedResponseLayer;
  }

  if (typeof document === 'undefined') return null;
  const off = document.createElement('canvas');
  off.width = Math.round(w * dpr);
  off.height = Math.round(h * dpr);
  const octx = off.getContext('2d');
  if (!octx) return null;

  octx.save();
  octx.scale(dpr, dpr);
  const meta = renderFrequencyResponseBase(octx, w, h, report, freqScale);
  octx.restore();

  if (cachedResponseLayer) {
    cachedResponseLayer.canvas.width = 0;
    cachedResponseLayer.canvas.height = 0;
  }
  cachedResponseLayer = {
    report,
    freqScale,
    width: w,
    height: h,
    dpr,
    canvas: off,
    ...meta,
  };
  return cachedResponseLayer;
}

function drawFrequencyResponse(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  report: HiResAuditReport,
  freqScale: AuditFreqScale,
  hover: AuditHoverPoint | null,
): void {
  const { nyquist } = report;
  const { padLeft, padTop, plotW, plotH } = computeAuditPlotRect(w, h, AUDIT_RESPONSE_PAD);
  const minDb = -116;
  const maxDb = 0;
  const dbToY = (db: number) => padTop + (1 - (db - minDb) / (maxDb - minDb)) * plotH;

  let displayAvg: Float32Array;
  let displayPeak: Float32Array;
  let sampleCount: number;
  let hasPlacedRefs: boolean;

  const cached = getFrequencyResponseLayer(report, freqScale, w, h, dpr);
  if (cached) {
    ctx.drawImage(cached.canvas, 0, 0, w, h);
    displayAvg = cached.displayAvg;
    displayPeak = cached.displayPeak;
    sampleCount = cached.sampleCount;
    hasPlacedRefs = cached.hasPlacedRefs;
  } else {
    const direct = renderFrequencyResponseBase(ctx, w, h, report, freqScale);
    displayAvg = direct.displayAvg;
    displayPeak = direct.displayPeak;
    sampleCount = direct.sampleCount;
    hasPlacedRefs = direct.hasPlacedRefs;
  }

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

    if (avgY >= padTop && avgY <= padTop + plotH) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(hx, avgY, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const freqStr = formatFreq(hz);
    const avgText = !Number.isFinite(avgDb)
      ? avgDb === Number.POSITIVE_INFINITY
        ? '+∞ dB'
        : '−∞'
      : avgDb <= minDb + 0.5
        ? '−∞'
        : `${avgDb.toFixed(1)} dB`;
    const pkText = !Number.isFinite(pkDb)
      ? pkDb === Number.POSITIVE_INFINITY
        ? '+∞ dB'
        : '−∞'
      : pkDb <= minDb + 0.5
        ? '−∞'
        : `${pkDb.toFixed(1)} dB`;
    const label = `${freqStr}  ·  ${describeFrequencyBand(hz)}  ·  Mean ${avgText}  ·  Peak ${pkText}`;

    ctx.font = '600 10.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    const twTxt = ctx.measureText(label).width;
    const boxW = twTxt + 20;
    const boxH = 24;
    const topSafeY = padTop + (hasPlacedRefs ? 28 : 8);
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

export function drawAuditCanvas(
  canvas: HTMLCanvasElement,
  report: HiResAuditReport,
  vizMode: 'response' | 'spectrogram',
  hoverOrOptions: number | null | AuditDrawOptions = null,
): void {
  const options: AuditDrawOptions =
    typeof hoverOrOptions === 'number'
      ? { hover: { normX: hoverOrOptions } }
      : hoverOrOptions === null
        ? { hover: null }
        : hoverOrOptions;

  const frame = prepareHiDpiCanvas(canvas, options.cssWidth, options.cssHeight);
  if (!frame) return;
  const { ctx, width: w, height: h, dpr } = frame;

  const freqScale: AuditFreqScale = options.freqScale ?? 'linear';
  const specPalette: AuditSpecPalette = options.specPalette ?? 'silver-gold';
  const hover = options.hover ?? null;

  try {
    if (vizMode === 'response') {
      drawFrequencyResponse(ctx, w, h, dpr, report, freqScale, hover);
    } else {
      drawSpectrogram(ctx, w, h, report, freqScale, specPalette, hover);
    }
  } finally {
    ctx.restore();
  }
}
