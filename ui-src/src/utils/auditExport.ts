import type { HiResAuditReport } from '@/utils/hiresAudit';
import { OCTAVE_REF_NORM } from '@/utils/audioDsp';
import { drawAuditCanvas, type AuditFreqScale, type AuditSpecPalette } from '@/utils/analyzerDraw';
import { formatSampleRate } from '@/utils/format';

function formatSampledBadge(analyzedSec: number): string {
  return `Sampled (~${Math.max(1, Math.round(analyzedSec))} s)`;
}

export interface AuditExportParams {
  report: HiResAuditReport;
  vizMode: 'response' | 'spectrogram';
  freqScale: AuditFreqScale;
  specPalette: AuditSpecPalette;
  title: string;
  artist: string;
  album?: string;
  specSummary?: string;
  coverUrl?: string | null;
}

/** Sanitizes artist/title/mode into a Windows-safe PNG filename. */
export function buildAuditExportFilename(
  artist: string | undefined,
  title: string | undefined,
  vizMode: 'response' | 'spectrogram',
): string {
  const sanitizePart = (value: string | undefined): string =>
    (value ?? '')
      // eslint-disable-next-line no-control-regex -- Strip ASCII control characters for Windows-safe filenames
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const joined = [sanitizePart(artist), sanitizePart(title)].filter(Boolean).join(' - ');
  const clean = Array.from(joined || 'track')
    .slice(0, 72)
    .join('')
    .trim();
  return `atelier-audit-${clean || 'track'}-${vizMode}.png`;
}

const COVER_LOAD_TIMEOUT_MS = 4000;
const BLOB_REVOKE_DELAY_MS = 10_000;

function loadCoverImage(
  url: string,
  timeoutMs = COVER_LOAD_TIMEOUT_MS,
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    let settled = false;
    const img = new Image();
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.crossOrigin = 'anonymous';
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function verdictAccentColor(verdict: HiResAuditReport['verdict']): string {
  switch (verdict) {
    case 'authentic-hires':
    case 'dsd-noise-shaped':
      return '#f6e0ae';
    case 'clean-lossless':
      return 'rgba(255, 255, 255, 0.82)';
    case 'upsampled':
      return '#e8c27a';
    case 'suspected-transcode':
      return '#ff9c9c';
    default:
      return 'rgba(255, 255, 255, 0.62)';
  }
}

function describeDrShort(dr: number): string {
  if (dr >= 12) return 'Wide';
  if (dr >= 8) return 'Balanced';
  if (dr >= 6) return 'Punchy';
  return 'Compressed';
}

export interface AuditLedgerRow {
  label: string;
  value: string;
  accent?: string;
}

/** Builds the deterministic forensic ledger rows rendered in the 1600×900 PNG dossier card. */
export function buildAuditLedgerRows(report: HiResAuditReport): AuditLedgerRow[] {
  const isSampled = Boolean(report.isSampled);
  const estPrefix = isSampled ? '~' : '';
  const estSuffix = isSampled ? ' · Est.' : '';
  const tpFactor = report.truePeakOversample === 2 ? 2 : 4;

  const rows: AuditLedgerRow[] = [];

  if (report.decodeTruncated) {
    rows.push({
      label: 'Incomplete Decode',
      value: 'Truncated by host',
      accent: '#ff9c9c',
    });
  }
  if (report.decodeResampled) {
    rows.push({
      label: 'Host-Resampled',
      value: 'Not native PCM',
      accent: '#e8c27a',
    });
  }

  rows.push(
    {
      label: 'Effective Ceiling',
      value: Number.isFinite(report.ceilingHz)
        ? `${estPrefix}${(report.ceilingHz / 1000).toFixed(1)} kHz${estSuffix}`
        : '—',
    },
    {
      label: 'Nyquist Limit',
      value: Number.isFinite(report.nyquist) ? `${(report.nyquist / 1000).toFixed(1)} kHz` : '—',
    },
    {
      label: 'Dynamic Range',
      value: Number.isFinite(report.estimatedDr)
        ? report.drIsEstimated
          ? `~DR${report.estimatedDr} · Est. (${describeDrShort(report.estimatedDr)})`
          : `DR${report.estimatedDr} · ${describeDrShort(report.estimatedDr)}`
        : '—',
    },
    {
      label: `${tpFactor}× True Peak`,
      value: Number.isFinite(report.truePeakDb)
        ? `${estPrefix}${report.truePeakDb >= 0.005 ? '+' : ''}${report.truePeakDb.toFixed(2)} dBTP${estSuffix}`
        : '—',
      accent:
        Number.isFinite(report.truePeakDb) && report.truePeakDb > 0.05 ? '#ff9c9c' : undefined,
    },
  );

  if (report.integratedLufs != null && Number.isFinite(report.integratedLufs)) {
    const prefix = report.loudnessIsEstimated ? '~' : '';
    const suffix = report.loudnessIsEstimated
      ? ' · Est.'
      : report.loudnessRangeLu != null && Number.isFinite(report.loudnessRangeLu)
        ? ` · LRA ${report.loudnessRangeLu.toFixed(1)} LU`
        : '';
    rows.push({
      label: 'Loudness',
      value: `${prefix}${report.integratedLufs.toFixed(1)} LUFS${suffix}`,
    });
  }

  if (report.loudnessLayoutAssumption) {
    rows.push({
      label: 'BS.1770 Layout',
      value: report.loudnessLayoutAssumption,
      accent: '#e8c27a',
    });
  }

  if (report.effectiveBitDepth != null && Number.isFinite(report.effectiveBitDepth)) {
    rows.push({
      label: 'Bit-Plane Occupancy',
      value: `${report.effectiveBitDepth}-bit · ${report.isZeroPaddedBitDepth ? 'Zero-padded' : 'Active LSBs'}${estSuffix}`,
      accent: report.isZeroPaddedBitDepth ? '#e8c27a' : undefined,
    });
  }
  if (Number.isFinite(report.nyquist) && report.nyquist > 24500) {
    rows.push({
      label: 'Ultrasonic (22.5–30k)',
      value:
        Number.isFinite(report.ultrasonicDb) && report.ultrasonicDb > -115
          ? `${estPrefix}${report.ultrasonicDb.toFixed(1)} dB${estSuffix}`
          : `Noise floor${estSuffix}`,
    });
  }
  if (report.brickwallCutoffHz != null && Number.isFinite(report.brickwallCutoffHz)) {
    rows.push({
      label: 'Brickwall Cutoff',
      value: `~${(report.brickwallCutoffHz / 1000).toFixed(1)} kHz${estSuffix}`,
      accent: '#e8c27a',
    });
  }
  if (report.spuriousToneHz != null && Number.isFinite(report.spuriousToneHz)) {
    rows.push({
      label: 'Narrowband Tone',
      value: `~${(report.spuriousToneHz / 1000).toFixed(1)} kHz · Excluded`,
    });
  }

  return rows;
}

/** Computes the exact pixel-aligned 0 dB reference Y coordinate at the 50% mark of the Octave Distribution bar track. */
export function computeOctaveZeroLineY(barAreaTop: number, barMaxH: number): number {
  const safeTop = Number.isFinite(barAreaTop) ? barAreaTop : 0;
  const safeH = Number.isFinite(barMaxH) ? Math.max(0, barMaxH) : 0;
  return safeTop + Math.round(safeH * (1 - OCTAVE_REF_NORM)) + 0.5;
}

/**
 * Composes a self-contained 1600×900 Dark-Cinema Matte PNG spectral report card
 * combining track metadata, spectral profile, mastering ledger, Octave Energy Distribution,
 * and the active Frequency Response or Spectrogram chart, then triggers a PNG download.
 */
export async function exportAuditReportPng(params: AuditExportParams): Promise<void> {
  const { report, vizMode, freqScale, specPalette, title, artist, album, specSummary, coverUrl } =
    params;

  const width = 1600;
  const height = 900;
  const canvas = document.createElement('canvas');
  let chartCanvas: HTMLCanvasElement | null = null;

  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to initialize export canvas');
    }

    // 1. Obsidian Dark-Cinema backdrop + soft ambient radial tone
    ctx.fillStyle = '#07070a';
    ctx.fillRect(0, 0, width, height);

    const coverImg = coverUrl ? await loadCoverImage(coverUrl) : null;
    if (coverImg) {
      ctx.save();
      ctx.globalAlpha = 0.24;
      ctx.filter = 'blur(64px) saturate(1.3) brightness(0.45)';
      ctx.drawImage(coverImg, -120, -120, width + 240, height + 240);
      ctx.restore();
    }

    const scrim = ctx.createRadialGradient(520, 420, 60, 800, 450, 1080);
    scrim.addColorStop(0, 'rgba(8, 9, 13, 0.35)');
    scrim.addColorStop(1, 'rgba(6, 6, 9, 0.88)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);

    const padX = 56;
    const padTop = 44;

    // 2. Editorial Header
    ctx.font = '500 14px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.46)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const leftHead = album ? `Atelier · Spectral Audit · ${album}` : 'Atelier · Spectral Audit';
    ctx.fillText(leftHead, padX, padTop);

    ctx.textAlign = 'right';
    const sampledLabel = report.isSampled ? formatSampledBadge(report.analyzedSec) : null;
    const modeLabel =
      report.mode === 'full' || !report.isSampled
        ? `Full Track (${report.specHasTimeGaps ? 'Sampled Envelopes' : 'Peak-Pooled'})`
        : `${report.passageCount} Passages (${sampledLabel})`;
    const vizLabel = vizMode === 'response' ? 'Frequency Response' : 'Spectrogram';
    const scaleLabel = freqScale === 'log' ? 'Log' : 'Linear';
    const rightHead =
      vizMode === 'spectrogram'
        ? `${vizLabel} · ${scaleLabel} · ${specPalette === 'thermal' ? 'Thermal' : 'Silver'} · ${modeLabel} · ${report.fftSize}-pt`
        : `${vizLabel} · ${scaleLabel} · ${modeLabel} · ${report.fftSize}-pt FFT`;
    ctx.fillText(rightHead, width - padX, padTop);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, padTop + 26);
    ctx.lineTo(width - padX, padTop + 26);
    ctx.stroke();

    // 3. Left Dossier Column
    const colLeft = padX;
    const colW = 396;
    const bodyTop = padTop + 56;

    // Divider between dossier and chart stage
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(colLeft + colW + 32, bodyTop);
    ctx.lineTo(colLeft + colW + 32, height - 48);
    ctx.stroke();

    // Track anchor (cover + title/artist/spec)
    const coverSize = 76;
    if (coverImg) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(colLeft, bodyTop, coverSize, coverSize, 10);
      ctx.clip();
      ctx.drawImage(coverImg, colLeft, bodyTop, coverSize, coverSize);
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.beginPath();
      ctx.roundRect(colLeft, bodyTop, coverSize, coverSize, 10);
      ctx.fill();
    }

    const metaX = colLeft + coverSize + 16;
    const metaMaxW = colW - coverSize - 16;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '700 19px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    const titleLines = wrapTextLines(ctx, title || 'Untitled Track', metaMaxW, 2);
    titleLines.forEach((line, idx) => {
      ctx.fillText(line, metaX, bodyTop + 2 + idx * 23);
    });

    const artistY = bodyTop + 6 + titleLines.length * 23;
    ctx.font = '500 14px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.fillText(
      wrapTextLines(ctx, artist || 'Unknown Artist', metaMaxW, 1)[0] ?? '',
      metaX,
      artistY,
    );

    const specLine = specSummary || `${report.codec} · ${formatSampleRate(report.sampleRate)}`;
    ctx.font = '500 12px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.fillText(specLine, metaX, artistY + 21);

    // Spectral Profile block
    let cursorY = bodyTop + coverSize + 30;
    ctx.font = '600 12px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = verdictAccentColor(report.verdict);
    ctx.fillText(
      sampledLabel ? `Spectral Profile · ${sampledLabel}` : 'Spectral Profile',
      colLeft,
      cursorY,
    );

    cursorY += 20;
    ctx.font = '700 24px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    const titleProfileLines = wrapTextLines(ctx, report.verdictTitle, colW, 2);
    titleProfileLines.forEach((line, idx) => {
      ctx.fillText(line, colLeft, cursorY + idx * 29);
    });

    cursorY += titleProfileLines.length * 29 + 8;
    ctx.font = '400 13px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
    const detailLines = wrapTextLines(ctx, report.verdictDetail, colW, 3);
    detailLines.forEach((line, idx) => {
      ctx.fillText(line, colLeft, cursorY + idx * 19);
    });
    cursorY += detailLines.length * 19 + 6;

    ctx.font = '400 11px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.fillText(
      'Observes decoded frequency energy only; does not prove prior mastering chain.',
      colLeft,
      cursorY,
    );
    cursorY += 22;

    // Precision Spec Ledger (dynamically spaced so rows never collide with Octave Distribution)
    const rows = buildAuditLedgerRows(report);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(colLeft, cursorY);
    ctx.lineTo(colLeft + colW, cursorY);
    ctx.stroke();

    const maxLedgerBottom = height - 158;
    const availLedgerH = Math.max(180, maxLedgerBottom - cursorY);
    const rowH = Math.max(24, Math.min(36, Math.floor(availLedgerH / Math.max(1, rows.length))));
    for (const row of rows) {
      const midY = cursorY + rowH * 0.5;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = '500 12.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
      ctx.fillText(row.label, colLeft, midY);

      ctx.textAlign = 'right';
      ctx.font = '600 13px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = row.accent ?? 'rgba(255, 255, 255, 0.92)';
      ctx.fillText(row.value, colLeft + colW, midY);

      cursorY += rowH;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
      ctx.beginPath();
      ctx.moveTo(colLeft, cursorY);
      ctx.lineTo(colLeft + colW, cursorY);
      ctx.stroke();
    }

    // Descriptive 5-band Octave Energy Distribution (0 dB/oct = Pink Slope) with explicit 0 dB line
    const tonalTop = Math.max(cursorY + 24, height - 140);
    if (tonalTop + 76 <= height - 36 && report.tonalBands.length > 0) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = '600 11.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.46)';
      const octHeader = sampledLabel
        ? `Octave Distribution (0 dB/oct = Pink Slope) · ${sampledLabel}`
        : 'Octave Distribution (0 dB/oct = Pink Slope)';
      ctx.fillText(octHeader, colLeft, tonalTop);

      const barAreaTop = tonalTop + 26;
      const barMaxH = 44;
      const slotW = colW / report.tonalBands.length;

      // Explicit 0 dB Midband / Pink-Slope horizontal reference line (exact 50% of bar track)
      const zeroLineY = computeOctaveZeroLineY(barAreaTop, barMaxH);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(colLeft, zeroLineY);
      ctx.lineTo(colLeft + colW, zeroLineY);
      ctx.stroke();
      ctx.restore();

      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.font = '500 9.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.fillText('0 dB', colLeft + colW, zeroLineY - 2);

      const baselineY = barAreaTop + barMaxH + 0.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.beginPath();
      ctx.moveTo(colLeft, baselineY);
      ctx.lineTo(colLeft + colW, baselineY);
      ctx.stroke();

      report.tonalBands.forEach((b, idx) => {
        const cx = colLeft + slotW * (idx + 0.5);
        const bh = Math.max(4, Math.round(b.norm * barMaxH));
        const grad = ctx.createLinearGradient(
          0,
          barAreaTop + barMaxH - bh,
          0,
          barAreaTop + barMaxH,
        );
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.88)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0.22)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(cx - 4, barAreaTop + barMaxH - bh, 8, bh, [4, 4, 0, 0]);
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = '500 11px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.46)';
        ctx.fillText(b.label, cx, barAreaTop + barMaxH + 8);
      });
    }

    // 4. Right Chart Stage (reuses exact production drawAuditCanvas with zero duplication)
    const chartX = colLeft + colW + 64;
    const chartY = bodyTop;
    const chartW = width - chartX - padX;
    const chartH = height - chartY - 48;

    chartCanvas = document.createElement('canvas');
    chartCanvas.width = chartW;
    chartCanvas.height = chartH;
    drawAuditCanvas(chartCanvas, report, vizMode, {
      freqScale,
      specPalette,
      hover: null,
      cssWidth: chartW,
      cssHeight: chartH,
    });

    ctx.drawImage(chartCanvas, chartX, chartY, chartW, chartH);

    // 5. Trigger crisp PNG download
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!blob) {
      throw new Error('Failed to encode PNG snapshot');
    }

    const url = URL.createObjectURL(blob);
    let link: HTMLAnchorElement | null = null;
    let clicked = false;
    try {
      link = document.createElement('a');
      link.href = url;
      link.download = buildAuditExportFilename(artist, title, vizMode);
      document.body.appendChild(link);
      link.click();
      clicked = true;
    } finally {
      if (link && link.parentNode) {
        link.parentNode.removeChild(link);
      }
      if (clicked) {
        window.setTimeout(() => URL.revokeObjectURL(url), BLOB_REVOKE_DELAY_MS);
      } else {
        URL.revokeObjectURL(url);
      }
    }
  } finally {
    if (chartCanvas) {
      chartCanvas.width = 0;
      chartCanvas.height = 0;
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}
