import type { HiResAuditReport } from '@/utils/hiresAudit';
import { formatDuration } from '@/utils/format';
import { clamp01 } from '@/utils/math';
import {
  AUDIT_SPEC_PAD,
  SPEC_MAX_DB,
  SPEC_MIN_DB,
  auditFreqToNorm,
  auditNormToFreq,
  dbToLinearPower,
  formatFreq,
  linearPowerToDb,
  resolveSpectrogramPoint,
  sampleSpecColor,
  type AuditFreqScale,
  type AuditHoverPoint,
  type AuditSpecPalette,
} from '@/utils/analyzerMath';

export interface AuditPlotRect {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  plotW: number;
  plotH: number;
}

/** Shared floored/clamped plot geometry used identically by canvas renderers and mouse hover math. */
export function computeAuditPlotRect(
  cssWidth: number,
  cssHeight: number,
  pad: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  },
): AuditPlotRect {
  const width = Number.isFinite(cssWidth) ? Math.floor(cssWidth) : 0;
  const height = Number.isFinite(cssHeight) ? Math.floor(cssHeight) : 0;
  const plotW = Math.max(60, width - pad.left - pad.right);
  const plotH = Math.max(60, height - pad.top - pad.bottom);
  return {
    width,
    height,
    padLeft: pad.left,
    padRight: pad.right,
    padTop: pad.top,
    padBottom: pad.bottom,
    plotW,
    plotH,
  };
}

function releaseOffscreenCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

// 1-entry bitmap cache so 2D spectrogram hover redraws run at 120fps without rebuilding ImageData
let cachedSpecBitmap: {
  specData: Float32Array;
  freqScale: AuditFreqScale;
  palette: AuditSpecPalette;
  nyquist: number;
  specCols: number;
  specRows: number;
  canvas: HTMLCanvasElement;
} | null = null;

export function clearSpectrogramCache(): void {
  if (cachedSpecBitmap) {
    releaseOffscreenCanvas(cachedSpecBitmap.canvas);
    cachedSpecBitmap = null;
  }
}

function getSpectrogramBitmap(
  report: HiResAuditReport,
  freqScale: AuditFreqScale,
  palette: AuditSpecPalette,
): HTMLCanvasElement | null {
  const { specCols, specRows, specData, nyquist } = report;
  if (
    !Number.isInteger(specCols) ||
    !Number.isInteger(specRows) ||
    specCols <= 0 ||
    specRows <= 0
  ) {
    return null;
  }

  if (
    cachedSpecBitmap &&
    cachedSpecBitmap.specData === specData &&
    cachedSpecBitmap.freqScale === freqScale &&
    cachedSpecBitmap.palette === palette &&
    cachedSpecBitmap.nyquist === nyquist &&
    cachedSpecBitmap.specCols === specCols &&
    cachedSpecBitmap.specRows === specRows
  ) {
    return cachedSpecBitmap.canvas;
  }

  if (typeof document === 'undefined') return null;
  const off = document.createElement('canvas');
  off.width = specCols;
  off.height = specRows;
  const octx = off.getContext('2d');
  if (!octx) {
    releaseOffscreenCanvas(off);
    return null;
  }

  const img = octx.createImageData(specCols, specRows);
  const px = img.data;
  const isHiRes = nyquist > 24500;
  const dbSpan = SPEC_MAX_DB - SPEC_MIN_DB;

  const rowSrcFloor = new Int32Array(specRows);
  const rowSrcCeil = new Int32Array(specRows);
  const rowSrcFrac = new Float32Array(specRows);
  const rowUseMax = new Uint8Array(specRows);
  const rowUltrasonic = new Uint8Array(specRows);
  const safeNyq = Math.max(1, nyquist);
  const denom = Math.max(1, specRows - 1);

  for (let y = 0; y < specRows; y++) {
    const normFreq = 1 - y / denom;
    const hz = auditNormToFreq(normFreq, safeNyq, freqScale);

    if (freqScale === 'log' && specRows > 1) {
      const normLo = y === specRows - 1 ? 0 : 1 - (y + 0.5) / denom;
      const normHi = y === 0 ? 1 : 1 - (y - 0.5) / denom;
      const hzLo = auditNormToFreq(normLo, safeNyq, 'log');
      const hzHi = auditNormToFreq(normHi, safeNyq, 'log');
      const rLo = Math.max(0, Math.min(specRows - 1, Math.floor((hzLo / safeNyq) * specRows)));
      const rHi = Math.max(rLo, Math.min(specRows - 1, Math.ceil((hzHi / safeNyq) * specRows) - 1));

      if (rHi > rLo + 1) {
        rowSrcFloor[y] = rLo;
        rowSrcCeil[y] = rHi;
        rowSrcFrac[y] = 0;
        rowUseMax[y] = 1;
      } else {
        const srcR = Math.max(0, Math.min(specRows - 1, (hz / safeNyq) * specRows - 0.5));
        const r0 = Math.floor(srcR);
        const r1 = Math.min(specRows - 1, r0 + 1);
        rowSrcFloor[y] = r0;
        rowSrcCeil[y] = r1;
        rowSrcFrac[y] = srcR - r0;
        rowUseMax[y] = 0;
      }
    } else {
      const srcR = clamp01(hz / safeNyq) * (specRows - 1);
      const r0 = Math.floor(srcR);
      const r1 = Math.min(specRows - 1, r0 + 1);
      rowSrcFloor[y] = r0;
      rowSrcCeil[y] = r1;
      rowSrcFrac[y] = srcR - r0;
      rowUseMax[y] = 0;
    }

    rowUltrasonic[y] = isHiRes && hz >= 22050 ? 1 : 0;
  }

  for (let c = 0; c < specCols; c++) {
    const colBase = c * specRows;
    for (let y = 0; y < specRows; y++) {
      const r0 = rowSrcFloor[y];
      const r1 = rowSrcCeil[y];
      let db: number;
      if (rowUseMax[y] === 1) {
        db = specData[colBase + r0];
        for (let r = r0 + 1; r <= r1; r++) {
          const v = specData[colBase + r];
          if (v > db) db = v;
        }
      } else {
        const frac = rowSrcFrac[y];
        if (r0 === r1) {
          db = specData[colBase + r0];
        } else {
          const pwr =
            dbToLinearPower(specData[colBase + r0]) * (1 - frac) +
            dbToLinearPower(specData[colBase + r1]) * frac;
          db = linearPowerToDb(pwr);
        }
      }
      const norm = clamp01((db - SPEC_MIN_DB) / dbSpan);
      const [red, grn, blu, alpha] = sampleSpecColor(norm, palette, rowUltrasonic[y] === 1);
      const idx = (y * specCols + c) * 4;
      px[idx] = red;
      px[idx + 1] = grn;
      px[idx + 2] = blu;
      px[idx + 3] = alpha;
    }
  }

  octx.putImageData(img, 0, 0);
  if (cachedSpecBitmap) {
    releaseOffscreenCanvas(cachedSpecBitmap.canvas);
  }
  cachedSpecBitmap = { specData, freqScale, palette, nyquist, specCols, specRows, canvas: off };
  return off;
}

export function drawSpectrogram(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  report: HiResAuditReport,
  freqScale: AuditFreqScale,
  palette: AuditSpecPalette,
  hover: AuditHoverPoint | null,
): void {
  const { specCols, nyquist, ceilingHz, spuriousToneHz, passages, mode, durationSec } = report;
  const { padLeft, padTop, plotW, plotH } = computeAuditPlotRect(w, h, AUDIT_SPEC_PAD);

  const freqToY = (hz: number) => padTop + (1 - auditFreqToNorm(hz, nyquist, freqScale)) * plotH;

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
      const cx = padLeft + (((p.startCol + p.endCol) * 0.5) / Math.max(1, specCols)) * plotW;
      const ts = formatDuration(p.startSec);
      const label = colW >= 115 ? `${p.label} · ${ts}` : ts;
      ctx.fillText(label, cx, padTop + plotH + 8);
    }
  } else if (Number.isFinite(durationSec) && durationSec > 0) {
    const tickCount = Math.max(4, Math.min(7, Math.floor(plotW / 120) + 1));
    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      const x = padLeft + frac * plotW;
      const label = formatDuration(frac * durationSec);
      ctx.textAlign = i === 0 ? 'left' : i === tickCount ? 'right' : 'center';
      ctx.fillText(label, x, padTop + plotH + 8);
    }
  } else {
    ctx.textAlign = 'center';
    ctx.fillText('Duration unknown', padLeft + plotW * 0.5, padTop + plotH + 8);
  }

  // 6. Sleek vertical dB color scale bar on right gutter (0 to -108 dB)
  const barX = Math.round(padLeft + plotW + 10);
  const barW = 4;
  const barGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
  for (let s = 0; s <= 10; s++) {
    const frac = s / 10;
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
  for (const dbTick of [0, -24, -48, -72, -96, -108]) {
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

    const dbStr = !Number.isFinite(probe.db)
      ? probe.db === Number.POSITIVE_INFINITY
        ? '+∞ dB'
        : '−∞ dB'
      : probe.db <= -119.5
        ? '−∞ dB'
        : `${probe.db.toFixed(1)} dB`;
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
      hx + 12 + boxW > padLeft + plotW - 6 ? Math.max(padLeft + 6, hx - boxW - 12) : boxX;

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
