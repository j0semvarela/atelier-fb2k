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
 * Above 22.05 kHz on Hi-Res containers, adds a warm champagne-gold tint to highlight ultrasonics.
 */
function monochromeSpecColor(t: number, isUltrasonic: boolean): [number, number, number] {
  const c = Math.pow(Math.max(0, Math.min(1, t)), 1.32);
  if (isUltrasonic) {
    return [
      Math.round(14 + c * 232),
      Math.round(12 + c * 212),
      Math.round(9 + c * 165),
    ];
  }
  const lum = Math.round(7 + c * 226);
  return [lum, lum, Math.min(255, lum + Math.round(c * 6))];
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
      ctx.fillStyle = 'rgba(246, 224, 174, 0.045)';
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
      ctx.strokeStyle = 'rgba(246, 224, 174, 0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xCd, padTop);
      ctx.lineTo(xCd, padTop + plotH);
      ctx.stroke();
      ctx.restore();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(246, 224, 174, 0.82)';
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
