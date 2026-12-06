import type { StudioMeterSnapshot } from '@/utils/audioMeters';
import type { HiResAuditReport } from '@/utils/hiresAudit';
import {
  describeFrequencyBand,
  prepareHiDpiCanvas,
  smoothEnvelope,
  traceSmoothSpline,
  type CurvePoint,
} from '@/utils/canvasCurves';
import { clamp01 } from '@/utils/math';

export const SPECTRUM_MIN_DB = -108;
export const SPECTRUM_MAX_DB = 0;
export const SPECTRUM_MIN_FREQ = 20;
export const METER_MIN_DB = -60;
export const SPECTRUM_NUM_COLS = 180;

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

/**
 * Monochrome-silver mastering colormap matching the player's dark-cinema identity.
 * Above 22.05 kHz on Hi-Res containers, adds a subtle ice tint to highlight ultrasonics.
 */
function monochromeSpecColor(t: number, isUltrasonic: boolean): [number, number, number] {
  const c = Math.pow(Math.max(0, Math.min(1, t)), 1.32);
  if (isUltrasonic) {
    return [
      Math.round(8 + c * 150),
      Math.round(11 + c * 206),
      Math.round(16 + c * 239),
    ];
  }
  const lum = Math.round(7 + c * 226);
  return [lum, lum, Math.min(255, lum + Math.round(c * 8))];
}

export interface LiveSpectrumDrawArgs {
  canvas: HTMLCanvasElement;
  smooth: Float32Array;
  peak: Float32Array;
  nyquist: number;
  expanded: boolean;
  hoverNormX: number | null;
}

export function drawLiveSpectrumCanvas({
  canvas,
  smooth,
  peak,
  nyquist,
  expanded,
  hoverNormX,
}: LiveSpectrumDrawArgs): void {
  const frame = prepareHiDpiCanvas(canvas);
  if (!frame) return;
  const { ctx, width: w, height: h } = frame;

  const padLeft = expanded ? 34 : 28;
  const padRight = expanded ? 14 : 10;
  const padTop = expanded ? 24 : 8;
  const padBottom = expanded ? 24 : 18;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;
  const logMin = Math.log10(SPECTRUM_MIN_FREQ);
  const logSpan = Math.log10(nyquist) - logMin;

  const freqToX = (hz: number) => padLeft + ((Math.log10(hz) - logMin) / logSpan) * plotW;
  const dbToY = (db: number) =>
    padTop + (1 - dbToNorm(db, SPECTRUM_MIN_DB, SPECTRUM_MAX_DB)) * plotH;

  if (expanded) {
    ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    const bandMarks = [
      { hz: 38, text: 'Sub' },
      { hz: 130, text: 'Bass' },
      { hz: 750, text: 'Midrange' },
      { hz: 3800, text: 'Presence' },
      { hz: 13000, text: 'Air' },
      ...(nyquist > 26000 ? [{ hz: Math.min(nyquist * 0.84, 34000), text: 'Ultra' }] : []),
    ];
    for (const bm of bandMarks) {
      if (bm.hz > SPECTRUM_MIN_FREQ && bm.hz < nyquist * 0.96) {
        ctx.fillText(bm.text, freqToX(bm.hz), padTop - 7);
      }
    }
  }

  ctx.font = expanded
    ? '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif'
    : '500 9px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const db of [-20, -40, -60, -80, -100]) {
    const y = Math.round(dbToY(db)) + 0.5;
    ctx.strokeStyle = expanded ? 'rgba(255, 255, 255, 0.048)' : 'rgba(255, 255, 255, 0.065)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.fillText(`${db}`, padLeft - 6, y);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const freqTicks = [
    { hz: 50, label: '50' },
    { hz: 100, label: '100' },
    ...(expanded ? [{ hz: 200, label: '200' }] : []),
    { hz: 500, label: '500' },
    { hz: 1000, label: '1k' },
    ...(expanded ? [{ hz: 2000, label: '2k' }] : []),
    { hz: 5000, label: '5k' },
    { hz: 10000, label: '10k' },
    { hz: 20000, label: '20k', ref: true },
    ...(nyquist >= 42000 ? [{ hz: 40000, label: '40k' }] : []),
    ...(expanded && nyquist >= 85000 ? [{ hz: 80000, label: '80k' }] : []),
  ];

  for (const tick of freqTicks) {
    if (tick.hz > nyquist * 0.99) continue;
    const x = Math.round(freqToX(tick.hz)) + 0.5;
    ctx.save();
    if (tick.ref && nyquist > 24500) {
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(143, 211, 255, 0.36)';
    } else {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
    }
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, padTop);
    ctx.lineTo(x, padTop + plotH);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle =
      tick.ref && nyquist > 24500 ? 'rgba(176, 224, 255, 0.8)' : 'rgba(255, 255, 255, 0.36)';
    ctx.fillText(tick.label, x, padTop + plotH + 4);
  }

  if (expanded) {
    const displaySmooth = smoothEnvelope(smooth, 2);
    const displayPeak = smoothEnvelope(peak, 2);
    const splineN = 76;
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
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(padLeft, padTop + plotH);
    traceSmoothSpline(ctx, livePts, false, 0.22);
    ctx.lineTo(padLeft + plotW, padTop + plotH);
    ctx.closePath();

    const fillGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    fillGrad.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
    fillGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.07)');
    fillGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = fillGrad;
    ctx.fill();

    ctx.save();
    ctx.shadowColor = 'rgba(255, 255, 255, 0.28)';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    traceSmoothSpline(ctx, livePts, true, 0.22);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.beginPath();
    for (let i = 0; i < SPECTRUM_NUM_COLS; i++) {
      const x = padLeft + (i / (SPECTRUM_NUM_COLS - 1)) * plotW;
      const y = dbToY(peak[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(padLeft, padTop + plotH);
    for (let i = 0; i < SPECTRUM_NUM_COLS; i++) {
      const x = padLeft + (i / (SPECTRUM_NUM_COLS - 1)) * plotW;
      const y = dbToY(smooth[i]);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(padLeft + plotW, padTop + plotH);
    ctx.closePath();

    const fillGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    fillGrad.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
    fillGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.11)');
    fillGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = fillGrad;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < SPECTRUM_NUM_COLS; i++) {
      const x = padLeft + (i / (SPECTRUM_NUM_COLS - 1)) * plotW;
      const y = dbToY(smooth[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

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
    const label = expanded
      ? `${formatFreq(hFreq)}  ·  ${describeFrequencyBand(hFreq)}  ·  ${dbText}`
      : `${formatFreq(hFreq)} · ${dbText}`;
    ctx.font = expanded
      ? '600 10.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif'
      : '600 9.5px "Segoe UI", system-ui, sans-serif';
    const textW = ctx.measureText(label).width;
    const boxW = textW + (expanded ? 18 : 12);
    const boxH = expanded ? 24 : 17;
    const boxX = expanded
      ? Math.max(padLeft + 4, Math.min(padLeft + plotW - boxW - 4, hx - boxW / 2))
      : clamped > 0.62
        ? padLeft + 6
        : w - padRight - boxW - 4;
    const boxY = expanded ? Math.max(padTop + 6, hy - 34) : padTop + 2;

    ctx.fillStyle = 'rgba(14, 15, 19, 0.88)';
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, expanded ? 999 : 5);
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

export function drawStereoMetersCanvas(canvas: HTMLCanvasElement, m: StudioMeterSnapshot): void {
  const meterFrame = prepareHiDpiCanvas(canvas);
  if (!meterFrame) return;
  const { ctx, width: w } = meterFrame;

  const labelW = 14;
  const valW = 50;
  const barX = labelW + 4;
  const barW = Math.max(40, w - barX - valW - 4);
  const barH = 7;

  const peakGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  peakGrad.addColorStop(0, 'rgba(255, 255, 255, 0.38)');
  peakGrad.addColorStop(dbToNorm(-3, METER_MIN_DB, 0), 'rgba(255, 255, 255, 0.46)');
  peakGrad.addColorStop(dbToNorm(-0.8, METER_MIN_DB, 0), 'rgba(240, 184, 110, 0.8)');
  peakGrad.addColorStop(1, 'rgba(255, 118, 118, 0.94)');

  const channels = [
    { ch: 'L', y: 6, peak: m.lTruePeakDb, rms: m.lRmsDb, hold: m.lHoldDb },
    { ch: 'R', y: 21, peak: m.rTruePeakDb, rms: m.rRmsDb, hold: m.rHoldDb },
  ];

  ctx.font = '600 9.5px "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'middle';

  for (const c of channels) {
    const midY = c.y + barH / 2;
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.fillText(c.ch, 0, midY);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.beginPath();
    ctx.roundRect(barX, c.y, barW, barH, 3.5);
    ctx.fill();

    const peakNorm = dbToNorm(c.peak, METER_MIN_DB, 0);
    const rmsNorm = dbToNorm(c.rms, METER_MIN_DB, 0);
    const holdNorm = dbToNorm(c.hold, METER_MIN_DB, 0);

    if (peakNorm > 0.005) {
      ctx.fillStyle = peakGrad;
      ctx.beginPath();
      ctx.roundRect(barX, c.y, Math.max(3, peakNorm * barW), barH, 3.5);
      ctx.fill();
    }

    if (rmsNorm > 0.005) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.beginPath();
      ctx.roundRect(barX, c.y, Math.max(3, rmsNorm * barW), barH, 3.5);
      ctx.fill();
    }

    if (holdNorm > 0.01) {
      const hx = barX + Math.min(barW - 1.5, holdNorm * barW);
      ctx.fillStyle = c.hold >= -0.05 ? '#ff8484' : '#ffffff';
      ctx.fillRect(hx, c.y, 1.8, barH);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = c.hold >= -0.05 ? '#ff9696' : 'rgba(255, 255, 255, 0.78)';
    ctx.fillText(formatDbfs(c.hold), w, midY);
  }

  ctx.font = '500 8.5px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
  for (const tick of [-48, -24, -12, -6, 0]) {
    const tx = barX + dbToNorm(tick, METER_MIN_DB, 0) * barW;
    ctx.fillText(tick === 0 ? '0' : `${tick}`, tx, 38);
  }

  ctx.restore();
}

export function drawPhaseCorrelationCanvas(
  canvas: HTMLCanvasElement,
  phaseCorrelation: number,
): void {
  const phaseFrame = prepareHiDpiCanvas(canvas);
  if (!phaseFrame) return;
  const { ctx, width: w } = phaseFrame;

  const barY = 3;
  const barH = 5;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.beginPath();
  ctx.roundRect(0, barY, w, barH, 3);
  ctx.fill();

  const midX = w / 2;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.fillRect(midX - 0.5, 1, 1, 9);

  const corr = Math.max(-1, Math.min(1, phaseCorrelation));
  const endX = midX + corr * (w / 2);
  const segLeft = Math.min(midX, endX);
  const segW = Math.max(2, Math.abs(endX - midX));
  ctx.fillStyle =
    corr < -0.1
      ? 'rgba(255, 128, 128, 0.92)'
      : corr < 0.2
        ? 'rgba(240, 184, 110, 0.85)'
        : 'rgba(176, 224, 255, 0.88)';
  ctx.beginPath();
  ctx.roundRect(segLeft, barY, segW, barH, 3);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(Math.max(3, Math.min(w - 3, endX)), barY + barH / 2, 2.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export function drawAuditCanvas(
  canvas: HTMLCanvasElement,
  report: HiResAuditReport,
  vizMode: 'response' | 'spectrogram',
  hoverNormX: number | null,
): void {
  const frame = prepareHiDpiCanvas(canvas);
  if (!frame) return;
  const { ctx, width: w, height: h } = frame;

  const {
    specCols,
    specRows,
    passageCount,
    specData,
    peakEnvelopeDb,
    avgEnvelopeDb,
    nyquist,
    ceilingHz,
  } = report;

  if (vizMode === 'response') {
    const padLeft = 36;
    const padRight = 14;
    const padTop = 26;
    const padBottom = 26;
    const plotW = Math.max(60, w - padLeft - padRight);
    const plotH = Math.max(60, h - padTop - padBottom);
    const minDb = -104;
    const maxDb = 0;

    const freqToX = (hz: number) => padLeft + (hz / nyquist) * plotW;
    const dbToY = (db: number) =>
      padTop + (1 - Math.max(0, Math.min(1, (db - minDb) / (maxDb - minDb)))) * plotH;

    if (nyquist > 24500) {
      const xCd = freqToX(22050);
      ctx.fillStyle = 'rgba(155, 218, 255, 0.04)';
      ctx.fillRect(xCd, padTop, padLeft + plotW - xCd, plotH);
    }

    ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const db of [-20, -40, -60, -80, -100]) {
      const y = Math.round(dbToY(db)) + 0.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.048)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
      ctx.fillText(`${db}`, padLeft - 8, y);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const maxKhz = nyquist / 1000;
    const stepKhz = maxKhz > 60 ? 15 : maxKhz > 30 ? 10 : 4;
    for (let khz = 0; khz <= maxKhz + 0.05; khz += stepKhz) {
      const x = Math.round(freqToX(khz * 1000)) + 0.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.048)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.fillText(`${khz}k`, x, padTop + plotH + 8);
    }

    ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    const bandLabels = [
      { hz: 1400, text: 'Bass & Low-Mid' },
      { hz: 6000, text: 'Presence' },
      { hz: 14500, text: 'Air & Harmonics' },
      ...(nyquist > 26000 ? [{ hz: Math.min(nyquist * 0.78, 34000), text: 'Ultrasonic' }] : []),
    ];
    for (const b of bandLabels) {
      if (b.hz < nyquist * 0.94) {
        ctx.fillText(b.text, freqToX(b.hz), padTop - 8);
      }
    }

    if (nyquist > 24500) {
      const xCd = Math.round(freqToX(22050)) + 0.5;
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(168, 222, 255, 0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xCd, padTop);
      ctx.lineTo(xCd, padTop + plotH);
      ctx.stroke();
      ctx.restore();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(176, 224, 255, 0.78)';
      ctx.fillText('22.05 kHz · CD Limit', xCd + 7, padTop + 4);
    }

    if (ceilingHz > 1500 && ceilingHz <= nyquist) {
      const xCeil = Math.round(freqToX(ceilingHz)) + 0.5;
      ctx.save();
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xCeil, padTop);
      ctx.lineTo(xCeil, padTop + plotH);
      ctx.stroke();
      ctx.restore();

      const placeLeft = xCeil > padLeft + plotW - 120;
      ctx.textAlign = placeLeft ? 'right' : 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
      ctx.fillText(
        `Ceiling ${(ceilingHz / 1000).toFixed(1)} kHz`,
        placeLeft ? xCeil - 8 : xCeil + 8,
        padTop + 4,
      );
    }

    const smoothPeak = smoothEnvelope(peakEnvelopeDb, 2);
    const smoothAvg = smoothEnvelope(avgEnvelopeDb, 2);

    const sampleCount = Math.min(72, specRows);
    const peakPts: CurvePoint[] = [];
    const avgPts: CurvePoint[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const frac = i / (sampleCount - 1);
      const idx = Math.min(specRows - 1, Math.round(frac * (specRows - 1)));
      const x = padLeft + frac * plotW;
      peakPts.push({ x, y: dbToY(smoothPeak[idx]) });
      avgPts.push({ x, y: dbToY(smoothAvg[idx]) });
    }

    ctx.beginPath();
    traceSmoothSpline(ctx, peakPts, true, 0.22);
    traceSmoothSpline(ctx, [...avgPts].reverse(), false, 0.22);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.fill();

    ctx.beginPath();
    traceSmoothSpline(ctx, peakPts, true, 0.22);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(padLeft, padTop + plotH);
    traceSmoothSpline(ctx, avgPts, false, 0.22);
    ctx.lineTo(padLeft + plotW, padTop + plotH);
    ctx.closePath();

    const fillGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    fillGrad.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    fillGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.065)');
    fillGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = fillGrad;
    ctx.fill();

    ctx.save();
    ctx.shadowColor = 'rgba(255, 255, 255, 0.26)';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    traceSmoothSpline(ctx, avgPts, true, 0.22);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();

    if (hoverNormX !== null) {
      const clamped = Math.max(0, Math.min(1, hoverNormX));
      const hx = Math.round(padLeft + clamped * plotW) + 0.5;
      const hz = clamped * nyquist;
      const rIdx = Math.min(specRows - 1, Math.round(clamped * (specRows - 1)));
      const avgDb = smoothAvg[rIdx];
      const pkDb = smoothPeak[rIdx];
      const avgY = dbToY(avgDb);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, padTop);
      ctx.lineTo(hx, padTop + plotH);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(hx, avgY, 3.5, 0, Math.PI * 2);
      ctx.fill();

      const freqStr = hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${Math.round(hz)} Hz`;
      const label = `${freqStr}  ·  ${describeFrequencyBand(hz)}  ·  ${avgDb.toFixed(1)} dB (Pk ${pkDb.toFixed(1)})`;
      ctx.font = '600 10.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
      const twTxt = ctx.measureText(label).width;
      const boxW = twTxt + 18;
      const boxH = 24;
      const boxX = Math.max(padLeft + 4, Math.min(padLeft + plotW - boxW - 4, hx - boxW / 2));
      const boxY = Math.max(padTop + 6, avgY - 34);

      ctx.fillStyle = 'rgba(14, 15, 19, 0.88)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, boxX + boxW / 2, boxY + boxH / 2 + 0.5);
    }
  } else {
    const padLeft = 36;
    const padRight = 14;
    const padTop = 14;
    const padBottom = 26;
    const plotW = Math.max(60, w - padLeft - padRight);
    const plotH = Math.max(60, h - padTop - padBottom);

    const off = document.createElement('canvas');
    off.width = specCols;
    off.height = specRows;
    const octx = off.getContext('2d');
    if (octx) {
      const img = octx.createImageData(specCols, specRows);
      const px = img.data;
      const cdRow = nyquist > 24500 ? Math.floor((22050 / nyquist) * specRows) : specRows;
      for (let c = 0; c < specCols; c++) {
        for (let r = 0; r < specRows; r++) {
          const db = specData[c * specRows + r];
          const norm = (db + 102) / 94;
          const [red, grn, blu] = monochromeSpecColor(norm, r >= cdRow);
          const y = specRows - 1 - r;
          const idx = (y * specCols + c) * 4;
          px[idx] = red;
          px[idx + 1] = grn;
          px[idx + 2] = blu;
          px[idx + 3] = Math.round(40 + Math.max(0, Math.min(1, norm)) * 212);
        }
      }
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, padLeft, padTop, plotW, plotH);
    }

    const isThreePassages = (passageCount ?? (specCols === 192 ? 3 : 1)) >= 3;

    if (isThreePassages) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 3; i++) {
        const x = Math.round(padLeft + (i / 3) * plotW) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();
      }
    }

    ctx.font = '500 10px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const maxKhz = nyquist / 1000;
    const tickStep = maxKhz > 60 ? 20 : maxKhz > 30 ? 10 : 4;
    for (let khz = 0; khz <= maxKhz + 0.1; khz += tickStep) {
      const y = Math.round(padTop + (1 - khz / maxKhz) * plotH) + 0.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fillText(`${khz}k`, padLeft - 8, y);
    }

    if (ceilingHz > 2000 && ceilingHz < nyquist * 0.99) {
      const yCeil = Math.round(padTop + (1 - ceilingHz / nyquist) * plotH) + 0.5;
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.46)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, yCeil);
      ctx.lineTo(padLeft + plotW, yCeil);
      ctx.stroke();
      ctx.restore();

      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.fillText(`Ceiling ${(ceilingHz / 1000).toFixed(1)} kHz`, padLeft + plotW - 6, yCeil - 4);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    if (isThreePassages) {
      const labels = ['Intro · 18%', 'Mid · 50%', 'Climax · 76%'];
      for (let i = 0; i < 3; i++) {
        ctx.fillText(labels[i], padLeft + ((i + 0.5) / 3) * plotW, padTop + plotH + 8);
      }
    } else {
      ctx.fillText('Continuous Track', padLeft + plotW / 2, padTop + plotH + 8);
    }
  }

  ctx.restore();
}
