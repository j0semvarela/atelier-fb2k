import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SPECTRUM_NUM_COLS,
  auditFreqToNorm,
  auditNormToFreq,
  clearAuditDrawCaches,
  dbToNorm,
  drawAuditCanvas,
  drawLiveSpectrumCanvas,
  formatDbfs,
  formatFreq,
  layoutNonOverlappingAnnotations,
  resolveSpectrogramPoint,
  sampleResponseCurves,
  sampleSpecColor,
} from '@/utils/analyzerDraw';
import { SPEC_MAX_DB, SPEC_MIN_DB } from '@/utils/analyzerMath';
import { clearSpectrogramCache } from '@/utils/analyzerSpectrogram';
import {
  buildAuditExportFilename,
  buildAuditLedgerRows,
  computeOctaveZeroLineY,
  exportAuditReportPng,
} from '@/utils/auditExport';
import {
  computePchipSlopes,
  evaluatePchipSegment,
  prepareHiDpiCanvas,
  smoothEnvelope,
  smoothEnvelopeInto,
  traceMonotonicSpline,
  type CurvePoint,
} from '@/utils/canvasCurves';
import type { HiResAuditReport } from '@/utils/hiresAudit';
import { clamp, clamp01, shuffleCopy } from '@/utils/math';
import { playbackClock } from '@/services/playbackClock';

describe('analyzerDraw & math utilities', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    clearAuditDrawCaches();
    clearSpectrogramCache();
    playbackClock.sync({ position: 0, duration: 0, playing: false });
  });
  it('normalizes dB ranges and formats frequencies and dBFS cleanly', () => {
    expect(dbToNorm(-60, -60, 0)).toBe(0);
    expect(dbToNorm(0, -60, 0)).toBe(1);
    expect(dbToNorm(-30, -60, 0)).toBeCloseTo(0.5);
    expect(dbToNorm(Number.NaN, -60, 0)).toBe(0);

    expect(formatFreq(440)).toBe('440 Hz');
    expect(formatFreq(2500)).toBe('2.50 kHz');
    expect(formatFreq(22050)).toBe('22.1 kHz');

    expect(formatDbfs(-12.34)).toBe('-12.3 dB');
    expect(formatDbfs(-95)).toBe('−∞ dB');
    expect(formatDbfs(Number.NEGATIVE_INFINITY)).toBe('−∞ dB');
  });

  it('inverts Linear and Logarithmic audit frequency mappings accurately', () => {
    for (const nyquist of [22050, 48000, 96000]) {
      for (const scale of ['linear', 'log'] as const) {
        for (const hz of [50, 1000, 10000, 22050]) {
          if (hz > nyquist) continue;
          const norm = auditFreqToNorm(hz, nyquist, scale);
          const back = auditNormToFreq(norm, nyquist, scale);
          expect(back).toBeCloseTo(hz, 1);
        }
      }
    }

    // In log scale, 22.05 kHz on a 96 kHz Nyquist canvas sits well to the right of linear (23%)
    expect(auditFreqToNorm(22050, 96000, 'log')).toBeGreaterThan(0.75);
    expect(auditFreqToNorm(22050, 96000, 'linear')).toBeCloseTo(22050 / 96000, 4);
  });

  it('places nearby CD Limit and Ceiling annotations with true Canvas textAlign and zero overlap', () => {
    // Models Vivid Light (Ceiling 21.4 kHz vs CD Limit 22.05 kHz) and Pink Floyd 192 kHz (22.05 vs 27.2 kHz)
    const widths: Record<string, number> = { cd: 112, ceil: 88, tone: 78 };
    const placed = layoutNonOverlappingAnnotations(
      [
        {
          id: 'cd',
          x: 430,
          text: '22.05 kHz · CD Limit',
          width: widths.cd,
          color: '#f6e0ae',
          preferSide: 'right',
        },
        {
          id: 'ceil',
          x: 418,
          text: 'Ceiling 21.4 kHz',
          width: widths.ceil,
          color: '#ffffff',
          preferSide: 'left',
        },
        {
          id: 'tone',
          x: 452,
          text: 'Tone 29.0 kHz',
          width: widths.tone,
          color: '#f6c880',
          preferSide: 'right',
        },
      ],
      40,
      900,
    );

    expect(placed).toHaveLength(3);

    // Explicit Canvas 2D textAlign direction check: right of line -> align 'left'; left of line -> align 'right'
    const cd = placed.find((p) => p.id === 'cd')!;
    const ceil = placed.find((p) => p.id === 'ceil')!;
    expect(cd.textX).toBeGreaterThan(cd.x);
    expect(cd.align).toBe('left');
    expect(ceil.textX).toBeLessThan(ceil.x);
    expect(ceil.align).toBe('right');

    // Verify no pair on the same row overlaps horizontally using real Canvas 2D bounding boxes
    const getBox = (p: (typeof placed)[number]) => {
      const w = widths[p.id];
      const left = p.align === 'left' ? p.textX : p.textX - w;
      return { left, right: left + w };
    };
    let pairAssertions = 0;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        if (placed[i].row !== placed[j].row) continue;
        const a = getBox(placed[i]);
        const b = getBox(placed[j]);
        expect(a.right <= b.left || b.right <= a.left).toBe(true);
        pairAssertions++;
      }
    }
    expect.assertions(5 + pairAssertions);
  });

  it('renders transparent spectrogram silence floor at -108 dB, visible palette at -105 dB, and resolves 2D hover probes accurately', () => {
    // True silence floor (-108 dB -> t = 0) must be fully transparent (no milky box)
    expect(sampleSpecColor(0, 'silver-gold', false)[3]).toBe(0);
    expect(sampleSpecColor(0, 'thermal', false)[3]).toBe(0);

    // No blind zone above -108 dB: -105 dB must be visible (alpha > 0) in BOTH palettes
    const tMinus105 = dbToNorm(-105, SPEC_MIN_DB, SPEC_MAX_DB);
    expect(tMinus105).toBeGreaterThan(0);
    expect(sampleSpecColor(tMinus105, 'silver-gold', false)[3]).toBeGreaterThan(0);
    expect(sampleSpecColor(tMinus105, 'silver-gold', true)[3]).toBeGreaterThan(0);
    expect(sampleSpecColor(tMinus105, 'thermal', false)[3]).toBeGreaterThan(0);

    // High intensity ultrasonic pixel in silver-gold must be warm gold (R > B)
    const [ur, , ub, ua] = sampleSpecColor(0.85, 'silver-gold', true);
    expect(ua).toBeGreaterThan(200);
    expect(ur).toBeGreaterThan(ub + 40);

    // 2D spectrogram probe resolves exact passage timestamp, frequency, and dB
    const specCols = 10;
    const specRows = 16;
    const specData = new Float32Array(specCols * specRows).fill(-100);
    // Put a -18 dB marker at col 7, row 8 (mid frequency)
    specData[7 * specRows + 8] = -18;

    const fakeReport = {
      specCols,
      specRows,
      specData,
      nyquist: 48000,
      durationSec: 200,
      passages: [
        { label: 'Intro', startSec: 20, endSec: 23.2, startCol: 0, endCol: 5 },
        { label: 'Mid', startSec: 100, endSec: 103.2, startCol: 5, endCol: 10 },
      ],
    } as unknown as HiResAuditReport;

    const probe = resolveSpectrogramPoint(fakeReport, 7 / 9, 1 - 8 / 15, 'linear');
    expect(probe.passageLabel).toBe('Mid');
    expect(probe.timeSec).toBeGreaterThanOrEqual(100);
    expect(probe.timeSec).toBeLessThanOrEqual(103.2);
    expect(probe.hz).toBeCloseTo((8 / 15) * 48000, 0);
    expect(probe.db).toBe(-18);
  });

  it('sanitizes Windows-unsafe characters when building PNG export filenames and formats EBU R128 ledger rows', () => {
    expect(buildAuditExportFilename('Pink Floyd', 'Shine On: Pts. 1/5?', 'spectrogram')).toBe(
      'atelier-audit-Pink Floyd - Shine On Pts. 15-spectrogram.png',
    );
    expect(buildAuditExportFilename('', '', 'response')).toBe('atelier-audit-track-response.png');
    expect(computeOctaveZeroLineY(786, 44)).toBe(808.5);

    const baseReport = {
      ceilingHz: 32500,
      nyquist: 48000,
      fftSize: 8192,
      estimatedDr: 12,
      drIsEstimated: false,
      truePeakDb: -0.45,
      truePeakOversample: 4,
      integratedLufs: -14.2,
      loudnessRangeLu: 7.6,
      loudnessIsEstimated: false,
      loudnessLayoutAssumption: null,
      analyzedSec: 240,
      isSampled: false,
      decodeTruncated: false,
      decodeResampled: false,
      specHasTimeGaps: false,
      effectiveBitDepth: 24,
      isZeroPaddedBitDepth: false,
      bitDepthNote: null,
      ultrasonicDb: -82.4,
      brickwallCutoffHz: null,
      spuriousToneHz: null,
    } as unknown as HiResAuditReport;

    const fullRows = buildAuditLedgerRows(baseReport);
    expect(fullRows.find((r) => r.label === 'Loudness')?.value).toBe('-14.2 LUFS · LRA 7.6 LU');
    expect(fullRows.find((r) => r.label === '4× True Peak')?.value).toBe('-0.45 dBTP');
    expect(fullRows.find((r) => r.label === 'Bit-Plane Occupancy')?.value).toBe(
      '24-bit · Active LSBs',
    );

    const quickRows = buildAuditLedgerRows({
      ...baseReport,
      sampleRate: 192000,
      truePeakOversample: 2,
      drIsEstimated: true,
      loudnessIsEstimated: true,
      isSampled: true,
      decodeTruncated: true,
      decodeResampled: true,
      spuriousToneHz: 29000,
      loudnessLayoutAssumption: 'Assumed 5.0 (L/R/C/Ls/Rs); dwChannelMask unavailable',
    });
    expect(quickRows.find((r) => r.label === 'Incomplete Decode')?.value).toBe('Truncated by host');
    expect(quickRows.find((r) => r.label === 'Host-Resampled')?.value).toBe('Not native PCM');
    expect(quickRows.find((r) => r.label === '2× True Peak')?.value).toBe('~-0.45 dBTP · Est.');
    expect(quickRows.find((r) => r.label === 'Effective Ceiling')?.value).toBe('~32.5 kHz · Est.');
    expect(quickRows.find((r) => r.label === 'Ultrasonic (22.5–30k)')?.value).toBe(
      '~-82.4 dB · Est.',
    );
    expect(quickRows.find((r) => r.label === 'Loudness')?.value).toBe('~-14.2 LUFS · Est.');
    expect(quickRows.find((r) => r.label === 'Narrowband Tone')?.value).toBe(
      '~29.0 kHz · Excluded',
    );
    expect(quickRows.find((r) => r.label === 'BS.1770 Layout')?.value).toMatch(/Assumed 5\.0/);

    const silentRows = buildAuditLedgerRows({
      ...baseReport,
      integratedLufs: null,
      loudnessRangeLu: null,
    });
    expect(silentRows.some((r) => r.label === 'Loudness')).toBe(false);
  });

  it('clamps values safely and shuffles without mutating source arrays', () => {
    expect(clamp(50, 0, 10)).toBe(10);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(Number.NaN, 2, 10)).toBe(2);
    expect(clamp01(1.4)).toBe(1);

    const original = [1, 2, 3, 4, 5, 6];
    const shuffled = shuffleCopy(original);
    expect(original).toEqual([1, 2, 3, 4, 5, 6]);
    expect(shuffled.slice().sort((a, b) => a - b)).toEqual(original);
  });

  it('syncs and clamps playbackClock snapshots cleanly when paused/stopped', () => {
    playbackClock.sync({ position: 42.5, duration: 240, playing: false });
    expect(playbackClock.getSnapshot()).toEqual({ position: 42.5, duration: 240 });

    playbackClock.sync({ position: -10, duration: 180, playing: false });
    expect(playbackClock.getSnapshot()).toEqual({ position: 0, duration: 180 });
  });

  it('caches the static Frequency Response layer offscreen and reuses it across hover frames', () => {
    clearAuditDrawCaches();

    const makeMockCtx = () => {
      const grad = { addColorStop: vi.fn() };
      return {
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        bezierCurveTo: vi.fn(),
        arc: vi.fn(),
        roundRect: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        setLineDash: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
        createLinearGradient: vi.fn(() => grad),
        drawImage: vi.fn(),
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        shadowColor: '',
        shadowBlur: 0,
      };
    };

    const mainCtx = makeMockCtx();
    const offscreenCtxs: ReturnType<typeof makeMockCtx>[] = [];

    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => {
        const ctx = makeMockCtx();
        offscreenCtxs.push(ctx);
        return { width: 0, height: 0, getContext: () => ctx };
      }),
    });

    const mainCanvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 800, height: 400 })),
      getContext: () => mainCtx,
    } as unknown as HTMLCanvasElement;

    const report = {
      nyquist: 48000,
      fftSize: 8192,
      ceilingHz: 32000,
      spuriousToneHz: null,
      fullPeakBinsDb: new Float32Array(4096).fill(-40),
      fullAvgBinsDb: new Float32Array(4096).fill(-55),
      peakEnvelopeDb: new Float32Array(256).fill(-40),
      avgEnvelopeDb: new Float32Array(256).fill(-55),
    } as unknown as HiResAuditReport;

    // First render builds the offscreen base once and blits it
    drawAuditCanvas(mainCanvas, report, 'response', {
      freqScale: 'linear',
      hover: { normX: 0.25 },
      cssWidth: 800,
      cssHeight: 400,
    });
    // Second & third hover frames reuse the exact same offscreen base canvas
    drawAuditCanvas(mainCanvas, report, 'response', {
      freqScale: 'linear',
      hover: { normX: 0.5 },
      cssWidth: 800,
      cssHeight: 400,
    });
    drawAuditCanvas(mainCanvas, report, 'response', {
      freqScale: 'linear',
      hover: { normX: 0.75 },
      cssWidth: 800,
      cssHeight: 400,
    });

    expect(offscreenCtxs).toHaveLength(1);
    expect(mainCtx.drawImage).toHaveBeenCalledTimes(3);
    // Zero forced layout reads because cssWidth/cssHeight were supplied
    expect(mainCanvas.getBoundingClientRect).not.toHaveBeenCalled();

    // Changing freqScale invalidates cache and rebuilds once
    drawAuditCanvas(mainCanvas, report, 'response', {
      freqScale: 'log',
      hover: { normX: 0.5 },
      cssWidth: 800,
      cssHeight: 400,
    });
    expect(offscreenCtxs).toHaveLength(2);
  });

  it('preserves a 1-row 29 kHz ultrasonic tone in Log spectrogram bitmap and hover probe via max reduction', () => {
    clearAuditDrawCaches();
    const specCols = 16;
    const specRows = 256;
    const nyquist = 48000;
    const specData = new Float32Array(specCols * specRows).fill(-120);
    const toneRow = Math.floor((29000 / nyquist) * specRows);
    for (let c = 0; c < specCols; c++) {
      specData[c * specRows + toneRow] = -12;
    }

    const report = {
      mode: 'full',
      specCols,
      specRows,
      specData,
      nyquist,
      durationSec: 120,
      ceilingHz: 29000,
      spuriousToneHz: 29000,
      passages: [{ label: 'Full Track', startSec: 0, endSec: 120, startCol: 0, endCol: specCols }],
    } as unknown as HiResAuditReport;

    let capturedPixels: Uint8ClampedArray | null = null;
    const makeSpecCtx = () => {
      const grad = { addColorStop: vi.fn() };
      return {
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        arc: vi.fn(),
        roundRect: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        setLineDash: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
        createLinearGradient: vi.fn(() => grad),
        drawImage: vi.fn(),
        createImageData: vi.fn((w: number, h: number) => ({
          width: w,
          height: h,
          data: new Uint8ClampedArray(w * h * 4),
        })),
        putImageData: vi.fn((img: { data: Uint8ClampedArray }) => {
          capturedPixels = img.data;
        }),
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
      };
    };

    const mainCtx = makeSpecCtx();
    const offCtx = makeSpecCtx();
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => ({ width: 0, height: 0, getContext: () => offCtx })),
    });

    const mainCanvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 640, height: 256 })),
      getContext: () => mainCtx,
    } as unknown as HTMLCanvasElement;

    drawAuditCanvas(mainCanvas, report, 'spectrogram', {
      freqScale: 'log',
      specPalette: 'silver-gold',
      cssWidth: 640,
      cssHeight: 256,
    });

    expect(capturedPixels).not.toBeNull();
    const px = capturedPixels!;
    // Check column 8 across the Log y-band around 29 kHz for bright ultrasonic gold pixels
    const norm29k = auditFreqToNorm(29000, nyquist, 'log');
    const centerY = Math.round((1 - norm29k) * (specRows - 1));
    let foundBrightTone = false;
    for (let y = Math.max(0, centerY - 2); y <= Math.min(specRows - 1, centerY + 2); y++) {
      const idx = (y * specCols + 8) * 4;
      const r = px[idx];
      const b = px[idx + 2];
      const a = px[idx + 3];
      if (a > 200 && r > b + 40) {
        foundBrightTone = true;
        break;
      }
    }
    expect(foundBrightTone).toBe(true);

    // Hover probe on Log scale at 29 kHz also recovers the exact -12 dB tone via max reduction
    const probe = resolveSpectrogramPoint(report, 0.5, 1 - norm29k, 'log');
    expect(probe.db).toBe(-12);
  });

  it('draws live spectrum without shadowBlur, layout reads, or gradient recreation when dimensions are provided', () => {
    clearAuditDrawCaches();

    // Verify smoothEnvelopeInto parity with smoothEnvelope for 1, 2, and 3 passes
    const src = new Float32Array([0, -20, -60, -10, -80, -30, -5, -40]);
    const out = new Float32Array(src.length);
    const scratch = new Float32Array(src.length);
    for (const passes of [1, 2, 3]) {
      const ref = smoothEnvelope(src, passes);
      const res = smoothEnvelopeInto(src, out, scratch, passes);
      expect(res).toBe(out);
      for (let i = 0; i < src.length; i++) {
        expect(out[i]).toBeCloseTo(ref[i], 6);
      }
    }

    let maxShadowBlurSet = 0;
    let shadowBlurVal = 0;
    const grad = { addColorStop: vi.fn() };
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      clearRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
      createLinearGradient: vi.fn(() => grad),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      lineCap: 'butt',
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      shadowColor: '',
      get shadowBlur() {
        return shadowBlurVal;
      },
      set shadowBlur(v: number) {
        shadowBlurVal = v;
        if (v > maxShadowBlurSet) maxShadowBlurSet = v;
      },
    };

    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 400, height: 160 })),
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;

    const smooth = new Float32Array(SPECTRUM_NUM_COLS).fill(-45);
    const peak = new Float32Array(SPECTRUM_NUM_COLS).fill(-30);

    for (let frame = 0; frame < 3; frame++) {
      drawLiveSpectrumCanvas({
        canvas,
        smooth,
        peak,
        nyquist: 48000,
        hoverNormX: frame === 2 ? 0.5 : null,
        cssWidth: 400,
        cssHeight: 160,
      });
    }

    expect(maxShadowBlurSet).toBe(0);
    expect(canvas.getBoundingClientRect).not.toHaveBeenCalled();
    expect(ctx.createLinearGradient).toHaveBeenCalledTimes(1);
    expect(ctx.clip).toHaveBeenCalledTimes(3);
    // Calibrated dBFS grid labels are rendered
    expect(ctx.fillText).toHaveBeenCalledWith('-20', expect.any(Number), expect.any(Number));
    expect(ctx.fillText).toHaveBeenCalledWith('-100', expect.any(Number), expect.any(Number));
    // Full column resolution (no 180 -> 64 decimation): 3 curves x (SPECTRUM_NUM_COLS - 1) segments per frame
    expect(ctx.bezierCurveTo).toHaveBeenCalledTimes(3 * 3 * (SPECTRUM_NUM_COLS - 1));
  });

  it('guarantees zero overshoot and zero undershoot in Fritsch-Carlson PCHIP on brickwall steps and narrow tones', () => {
    const assertMonotonicity = (pts: CurvePoint[]) => {
      const slopes = computePchipSlopes(pts);
      for (let i = 0; i < pts.length - 1; i++) {
        const y0 = pts[i].y;
        const y1 = pts[i + 1].y;
        const h = pts[i + 1].x - pts[i].x;
        const lo = Math.min(y0, y1);
        const hi = Math.max(y0, y1);
        for (let step = 0; step <= 64; step++) {
          const t = step / 64;
          const val = evaluatePchipSegment(y0, y1, slopes[i], slopes[i + 1], h, t);
          expect(val).toBeGreaterThanOrEqual(lo - 1e-9);
          expect(val).toBeLessThanOrEqual(hi + 1e-9);
        }
      }

      // Also verify actual Canvas2D bezierCurveTo control points stay within [lo, hi]
      const bezierCalls: number[][] = [];
      const mockCtx = {
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        bezierCurveTo: vi.fn((...args: number[]) => bezierCalls.push(args)),
      } as unknown as CanvasRenderingContext2D;
      traceMonotonicSpline(mockCtx, pts, true);
      expect(bezierCalls).toHaveLength(pts.length - 1);
      for (let i = 0; i < bezierCalls.length; i++) {
        const [, cp1y, , cp2y, , endY] = bezierCalls[i];
        const lo = Math.min(pts[i].y, pts[i + 1].y);
        const hi = Math.max(pts[i].y, pts[i + 1].y);
        expect(cp1y).toBeGreaterThanOrEqual(lo - 1e-9);
        expect(cp1y).toBeLessThanOrEqual(hi + 1e-9);
        expect(cp2y).toBeGreaterThanOrEqual(lo - 1e-9);
        expect(cp2y).toBeLessThanOrEqual(hi + 1e-9);
        expect(endY).toBeCloseTo(pts[i + 1].y, 9);
      }
    };

    // 1) Brickwall step: 0 dB -> -100 dB
    const brickwall: CurvePoint[] = [0, 0, 0, 0, -100, -100, -100, -100].map((y, idx) => ({
      x: idx * 10,
      y,
    }));
    assertMonotonicity(brickwall);
    // Reversed x sequence (used for closed Frequency Response band fills)
    assertMonotonicity([...brickwall].reverse());

    // 2) Isolated narrow tone: -100 dB -> 0 dB -> -100 dB
    const narrowTone: CurvePoint[] = [-100, -100, -100, 0, -100, -100, -100].map((y, idx) => ({
      x: idx * 10,
      y,
    }));
    assertMonotonicity(narrowTone);

    // 3) Asymmetric steep transition with non-uniform x spacing
    const nonUniform: CurvePoint[] = [
      { x: 0, y: 0 },
      { x: 2, y: -1 },
      { x: 10, y: -55 },
      { x: 14, y: -99 },
      { x: 30, y: -100 },
    ];
    assertMonotonicity(nonUniform);
  });

  it('uses exact binHz = sampleRate / fftSize, linear-power interpolation, peak-hold aggregation, and unsmoothed raw FFT tooltips', () => {
    clearAuditDrawCaches();
    const sampleRate = 96000;
    const fftSize = 8192;
    const halfFft = fftSize / 2; // 4096 bins
    const binHz = sampleRate / fftSize; // exact 11.71875 Hz

    // 1) Low-frequency linear-power interpolation (fewer bins than pixels)
    const fullPeakBinsDb = new Float32Array(halfFft).fill(-100);
    const fullAvgBinsDb = new Float32Array(halfFft).fill(-100);
    // Put 0 dB on bin 2 (23.4375 Hz) and -100 dB on bin 3 (35.15625 Hz)
    fullPeakBinsDb[2] = 0;
    fullAvgBinsDb[2] = 0;
    // Put a single narrow -6.0 dB peak spike at bin 2048 (exactly 24000.0 Hz = Nyquist / 2)
    fullPeakBinsDb[2048] = -6.0;
    // Put two bins inside the upper half (bins 3000..3010) with -20 dB avg and -10 dB on one bin
    fullAvgBinsDb[2048] = -12.0;

    const report = {
      sampleRate,
      nyquist: sampleRate / 2,
      fftSize,
      ceilingHz: 24000,
      spuriousToneHz: null,
      fullPeakBinsDb,
      fullAvgBinsDb,
      peakEnvelopeDb: new Float32Array(256).fill(-100),
      avgEnvelopeDb: new Float32Array(256).fill(-100),
    } as unknown as HiResAuditReport;

    // Sample midpoint frequency between bin 2 (23.4375 Hz) and bin 3 (35.15625 Hz): 29.296875 Hz
    // On log scale [20..48000], find a dense sampleCount where a column sits near 29.3 Hz
    const logRes = sampleResponseCurves(report, 1024, 'log');
    const normMid23 = auditFreqToNorm(2.5 * binHz, sampleRate / 2, 'log');
    const colMid23 = Math.round(normMid23 * 1023);
    // Linear power midpoint of 0 dB (1.0) and -100 dB (1e-10) is 0.5 => -3.01 dB (NOT -50 dB!)
    expect(logRes.peakVals[colMid23]).toBeGreaterThan(-4.0);
    expect(logRes.peakVals[colMid23]).toBeLessThan(-2.0);
    expect(logRes.avgVals[colMid23]).toBeGreaterThan(-4.0);
    expect(logRes.avgVals[colMid23]).toBeLessThan(-2.0);

    // 2) Multi-bin column aggregation: linear scale at 24000 Hz (norm = 0.5 -> bin 2048)
    const linRes = sampleResponseCurves(report, 201, 'linear');
    // Peak-hold preserves exact -6.0 dB spike without attenuation
    expect(linRes.peakVals[100]).toBeCloseTo(-6.0, 4);
    // Average aggregates in linear power (1 bin at -12 dB among ~20 bins at -100 dB => ~-25 dB, NOT -95 dB!)
    expect(linRes.avgVals[100]).toBeGreaterThan(-27);
    expect(linRes.avgVals[100]).toBeLessThan(-23);

    // 3) Tooltips read exact unsmoothed raw FFT values in BOTH Frequency Response and Live Spectrum
    const capturedTexts: string[] = [];
    const makeCtx = () => {
      const grad = { addColorStop: vi.fn() };
      return {
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        bezierCurveTo: vi.fn(),
        arc: vi.fn(),
        roundRect: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        setLineDash: vi.fn(),
        fillText: vi.fn((txt: string) => capturedTexts.push(txt)),
        measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
        createLinearGradient: vi.fn(() => grad),
        drawImage: vi.fn(),
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineJoin: 'miter',
        lineCap: 'butt',
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        shadowColor: '',
        shadowBlur: 0,
      };
    };

    const mainCtx = makeCtx();
    const offCtx = makeCtx();
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => ({ width: 0, height: 0, getContext: () => offCtx })),
    });

    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 800, height: 400 })),
      getContext: () => mainCtx,
    } as unknown as HTMLCanvasElement;

    // Hover right over 24.0 kHz (normX = 0.5) in Frequency Response -> tooltip must show exact raw Peak -6.0 dB
    drawAuditCanvas(canvas, report, 'response', {
      freqScale: 'linear',
      hover: { normX: 0.5 },
      cssWidth: 800,
      cssHeight: 400,
    });
    const respTooltip = capturedTexts.find((t) => t.includes('Peak '));
    expect(respTooltip).toBeDefined();
    expect(respTooltip).toContain('Peak -6.0 dB');

    // Hover right over an isolated -8.5 dB raw spike in Live Spectrum -> tooltip must show exact -8.5 dB
    capturedTexts.length = 0;
    const liveSmooth = new Float32Array(SPECTRUM_NUM_COLS).fill(-90);
    const livePeak = new Float32Array(SPECTRUM_NUM_COLS).fill(-90);
    const liveRaw = new Float32Array(SPECTRUM_NUM_COLS).fill(-90);
    const spikeCol = 90;
    liveSmooth[spikeCol] = -25;
    livePeak[spikeCol] = -8.5;
    liveRaw[spikeCol] = -10.2;

    drawLiveSpectrumCanvas({
      canvas,
      smooth: liveSmooth,
      peak: livePeak,
      raw: liveRaw,
      nyquist: 48000,
      hoverNormX: spikeCol / (SPECTRUM_NUM_COLS - 1),
      cssWidth: 400,
      cssHeight: 180,
    });
    const liveTooltip = capturedTexts.find((t) => t.includes('Pk '));
    expect(liveTooltip).toBeDefined();
    expect(liveTooltip).toContain('-10.2 dB');
    expect(liveTooltip).toContain('Pk -8.5 dB');
  });

  it('completes exportAuditReportPng cleanly on cover timeout or image error and releases canvases & Blob URL', async () => {
    vi.useFakeTimers();
    clearAuditDrawCaches();

    const drawnTexts: string[] = [];
    const makeMockExportCtx = () => {
      const grad = { addColorStop: vi.fn() };
      return {
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        bezierCurveTo: vi.fn(),
        arc: vi.fn(),
        roundRect: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        setLineDash: vi.fn(),
        fillText: vi.fn((txt: string) => drawnTexts.push(txt)),
        measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
        createLinearGradient: vi.fn(() => grad),
        createRadialGradient: vi.fn(() => grad),
        drawImage: vi.fn(),
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        globalAlpha: 1,
        filter: 'none',
        shadowColor: '',
        shadowBlur: 0,
      };
    };

    const createdCanvases: Array<{ width: number; height: number }> = [];
    const clickSpy = vi.fn();
    const removeChildSpy = vi.fn();
    const appendChildSpy = vi.fn((node: { parentNode?: unknown }) => {
      node.parentNode = { removeChild: removeChildSpy };
    });
    const createObjectURLSpy = vi.fn(() => 'blob:audit-export-test');
    const revokeObjectURLSpy = vi.fn();

    let imageBehavior: 'hang' | 'error' = 'hang';
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      crossOrigin = '';
      set src(_value: string) {
        if (imageBehavior === 'error') {
          queueMicrotask(() => this.onerror?.());
        }
        // When 'hang', neither onload nor onerror fires
      }
    }

    const origUrl = globalThis.URL;

    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    vi.stubGlobal('document', {
      createElement: vi.fn((tag: string) => {
        if (tag === 'canvas') {
          const ctx = makeMockExportCtx();
          const fakeCanvas = {
            width: 0,
            height: 0,
            getContext: () => ctx,
            toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['png'], { type: 'image/png' })),
            getBoundingClientRect: () => ({ width: 800, height: 400 }),
          };
          createdCanvases.push(fakeCanvas);
          return fakeCanvas;
        }
        return {
          href: '',
          download: '',
          parentNode: null,
          click: clickSpy,
        };
      }),
      body: {
        appendChild: appendChildSpy,
      },
    });
    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal('URL', {
      ...origUrl,
      createObjectURL: createObjectURLSpy,
      revokeObjectURL: revokeObjectURLSpy,
    });

    const report = {
      mode: 'quick',
      sampleRate: 96000,
      channels: 2,
      durationSec: 180,
      nyquist: 48000,
      fftSize: 8192,
      codec: 'FLAC',
      ceilingHz: 32000,
      ultrasonicDb: -80,
      farUltrasonicDb: -95,
      midBandDb: -40,
      noiseFloorDb: -102,
      truePeakDb: -0.5,
      truePeakOversample: 2,
      integratedLufs: -14.0,
      loudnessRangeLu: 7.2,
      loudnessIsEstimated: true,
      loudnessLayoutAssumption: null,
      estimatedDr: 12,
      drExact: 12.1,
      drIsEstimated: true,
      analyzedSec: 16,
      isSampled: true,
      decodeTruncated: true,
      decodeResampled: true,
      specHasTimeGaps: true,
      effectiveBitDepth: 24,
      isZeroPaddedBitDepth: false,
      bitDepthNote: null,
      brickwallCutoffHz: null,
      spuriousToneHz: null,
      isDsdNoiseShaped: false,
      isAnalogRollOff: false,
      verdict: 'authentic-hires',
      verdictTitle: 'Ultrasonic Content Observed',
      verdictDetail: 'Broadband ultrasonic energy observed above 22.05 kHz.',
      specCols: 16,
      specRows: 256,
      passageCount: 5,
      passages: [],
      specData: new Float32Array(16 * 256).fill(-100),
      peakEnvelopeDb: new Float32Array(256).fill(-40),
      avgEnvelopeDb: new Float32Array(256).fill(-55),
      fullPeakBinsDb: new Float32Array(4096).fill(-40),
      fullAvgBinsDb: new Float32Array(4096).fill(-55),
      tonalBands: [{ label: 'Sub', range: '20–60 Hz', db: -40, tiltDb: 0, norm: 0.5 }],
    } as unknown as HiResAuditReport;

    // 1) Hanging cover image settles via 4 s timeout without stalling export
    imageBehavior = 'hang';
    const p1 = exportAuditReportPng({
      report,
      vizMode: 'response',
      freqScale: 'linear',
      specPalette: 'silver-gold',
      title: 'Timeout Track',
      artist: 'Artist',
      coverUrl: 'blob:hung-cover',
    });
    await vi.advanceTimersByTimeAsync(4100);
    await p1;

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(removeChildSpy).toHaveBeenCalledTimes(1);
    // Verify PNG forensic parity strings (Spectral Profile, 2x True Peak, Incomplete Decode, Host-Resampled, Pink Slope)
    expect(drawnTexts.some((t) => t.includes('Spectral Profile · Sampled (~16 s)'))).toBe(true);
    expect(drawnTexts).toContain('2× True Peak');
    expect(drawnTexts).toContain('Incomplete Decode');
    expect(drawnTexts).toContain('Host-Resampled');
    expect(
      drawnTexts.some((t) =>
        t.includes('Octave Distribution (0 dB/oct = Pink Slope) · Sampled (~16 s)'),
      ),
    ).toBe(true);
    expect(drawnTexts).toContain('0 dB');
    // Export canvases must have their backing stores released to 0x0
    expect(createdCanvases[0].width).toBe(0);
    expect(createdCanvases[0].height).toBe(0);
    // Blob URL stays alive past the old 1500 ms window and revokes after 10 s
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:audit-export-test');

    // 2) Broken cover image firing onerror resolves immediately without stalling
    imageBehavior = 'error';
    await exportAuditReportPng({
      report,
      vizMode: 'response',
      freqScale: 'log',
      specPalette: 'silver-gold',
      title: 'Error Track',
      artist: 'Artist',
      coverUrl: 'blob:broken-cover',
    });
    expect(clickSpy).toHaveBeenCalledTimes(2);
    expect(removeChildSpy).toHaveBeenCalledTimes(2);
  });

  // --- Ola 3A: EM-065 ---
  it('[EM-065] rejects NaN/non-positive dimensions and normalizes negative or non-finite devicePixelRatio in prepareHiDpiCanvas', () => {
    const scaleSpy = vi.fn();
    const ctx = {
      save: vi.fn(),
      scale: scaleSpy,
      clearRect: vi.fn(),
    };
    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: Number.NaN, height: Number.NaN })),
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;

    vi.stubGlobal('window', { devicePixelRatio: 1 });
    expect(prepareHiDpiCanvas(canvas, Number.NaN, 200)).toBeNull();
    expect(prepareHiDpiCanvas(canvas, 200, Number.NaN)).toBeNull();

    vi.stubGlobal('window', { devicePixelRatio: -1 });
    const frame = prepareHiDpiCanvas(canvas, 300, 150);
    expect(frame).not.toBeNull();
    expect(frame!.dpr).toBe(1);
    expect(canvas.width).toBe(300);
    expect(canvas.height).toBe(150);
    expect(scaleSpy).toHaveBeenCalledWith(1, 1);
  });

  // --- Ola 3A: EM-066 ---
  it('[EM-066] revokes Blob URL immediately if anchor creation or appendChild throws before link.click()', async () => {
    const makeCtx = () => {
      const grad = { addColorStop: vi.fn() };
      return {
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        bezierCurveTo: vi.fn(),
        arc: vi.fn(),
        roundRect: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        setLineDash: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
        createLinearGradient: vi.fn(() => grad),
        createRadialGradient: vi.fn(() => grad),
        drawImage: vi.fn(),
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        globalAlpha: 1,
        filter: 'none',
        shadowColor: '',
        shadowBlur: 0,
      };
    };

    const createObjectURLSpy = vi.fn(() => 'blob:leak-check');
    const revokeObjectURLSpy = vi.fn();

    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    vi.stubGlobal('URL', {
      createObjectURL: createObjectURLSpy,
      revokeObjectURL: revokeObjectURLSpy,
    });
    vi.stubGlobal('document', {
      createElement: vi.fn((tag: string) => {
        if (tag === 'canvas') {
          const ctx = makeCtx();
          return {
            width: 0,
            height: 0,
            getContext: () => ctx,
            toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['png'], { type: 'image/png' })),
            getBoundingClientRect: () => ({ width: 800, height: 400 }),
          };
        }
        return { href: '', download: '', parentNode: null, click: vi.fn() };
      }),
      body: {
        appendChild: vi.fn(() => {
          throw new Error('DOM appendChild failed');
        }),
      },
    });

    const report = {
      mode: 'full',
      sampleRate: 48000,
      channels: 2,
      durationSec: 120,
      nyquist: 24000,
      fftSize: 4096,
      codec: 'FLAC',
      ceilingHz: 21000,
      ultrasonicDb: -120,
      farUltrasonicDb: -120,
      midBandDb: -40,
      noiseFloorDb: -108,
      truePeakDb: -1.0,
      truePeakOversample: 4,
      integratedLufs: -14,
      loudnessRangeLu: 6,
      loudnessIsEstimated: false,
      loudnessLayoutAssumption: null,
      estimatedDr: 10,
      drExact: 10,
      drIsEstimated: false,
      analyzedSec: 120,
      isSampled: false,
      decodeTruncated: false,
      decodeResampled: false,
      specHasTimeGaps: false,
      effectiveBitDepth: 16,
      isZeroPaddedBitDepth: false,
      bitDepthNote: null,
      brickwallCutoffHz: null,
      spuriousToneHz: null,
      isDsdNoiseShaped: false,
      isAnalogRollOff: false,
      verdict: 'clean-lossless',
      verdictTitle: 'Full-Band Spectrum',
      verdictDetail: 'Clean',
      specCols: 8,
      specRows: 16,
      passageCount: 1,
      passages: [],
      specData: new Float32Array(128).fill(-100),
      peakEnvelopeDb: new Float32Array(16).fill(-40),
      avgEnvelopeDb: new Float32Array(16).fill(-55),
      fullPeakBinsDb: new Float32Array(2048).fill(-40),
      fullAvgBinsDb: new Float32Array(2048).fill(-55),
      tonalBands: [{ label: 'Mid', range: '250–2 kHz', db: -40, tiltDb: 0, norm: 0.5 }],
    } as unknown as HiResAuditReport;

    await expect(
      exportAuditReportPng({
        report,
        vizMode: 'response',
        freqScale: 'linear',
        specPalette: 'silver-gold',
        title: 'Fail Export',
        artist: 'Artist',
      }),
    ).rejects.toThrow('DOM appendChild failed');

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:leak-check');
  });

  // --- Ola 3A: EM-110 ---
  it('[EM-110] handles +Infinity/non-finite inputs in dbToNorm/formatDbfs/formatFreq, bounds low-nyquist log mapping, and avoids stacking overflow annotations on row 2', () => {
    expect(dbToNorm(Number.POSITIVE_INFINITY, -60, 0)).toBe(1);
    expect(dbToNorm(Number.NEGATIVE_INFINITY, -60, 0)).toBe(0);
    expect(formatDbfs(Number.POSITIVE_INFINITY)).toBe('+∞ dB');
    expect(formatFreq(Number.NaN)).toBe('—');
    expect(formatFreq(Number.POSITIVE_INFINITY)).toBe('—');
    expect(formatFreq(-10)).toBe('—');
    expect(auditNormToFreq(1, 15, 'log')).toBeLessThanOrEqual(15);

    const crowded = Array.from({ length: 6 }, (_, i) => ({
      id: `a${i}`,
      x: 120,
      text: `Label ${i}`,
      width: 90,
      color: '#fff',
      preferSide: 'right' as const,
    }));
    const placed = layoutNonOverlappingAnnotations(crowded, 40, 260);
    expect(placed).toHaveLength(6);
    const rows = placed.map((p) => p.row);
    // Overflow labels must NOT all pile onto row 2
    expect(rows.filter((r) => r === 2).length).toBeLessThanOrEqual(1);
    expect(new Set(rows).size).toBeGreaterThanOrEqual(5);
  });

  // --- Ola 3A: EM-111 & TM-016 (kills 11.7A:M11 and M11b) ---
  it('[EM-111][TM-016] computes exact Brodlie harmonic slopes (M11), enforces Fritsch-Carlson r2 <= 9 (M11b), and sanitizes non-finite inputs in PCHIP & smoothing', () => {
    // 1) Fixture 1 for 11.7A:M11 (no r2 > 9 interference): (0,0), (1,1), (2,5) -> secants 1 & 4
    //    Brodlie weighted harmonic mean = (3 + 3) / (3/1 + 3/4) = 1.6 (arithmetic mean would be 2.5)
    const brodliePts: CurvePoint[] = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 5 },
    ];
    const brodlieSlopes = computePchipSlopes(brodliePts);
    expect(brodlieSlopes[1]).toBeCloseTo(1.6, 6);
    expect(Math.abs(brodlieSlopes[1] - 2.5)).toBeGreaterThan(0.5);
    // Verify r2 <= 9 on both segments
    const r2Seg0 = (brodlieSlopes[0] / 1) ** 2 + (brodlieSlopes[1] / 1) ** 2;
    const r2Seg1 = (brodlieSlopes[1] / 4) ** 2 + (brodlieSlopes[2] / 4) ** 2;
    expect(r2Seg0).toBeLessThanOrEqual(9);
    expect(r2Seg1).toBeLessThanOrEqual(9);

    // 2) Fixture 2 for M11b (triggers Fritsch-Carlson r2 > 9 limiter): (0,0), (1,100), (101,101), (102,201)
    const fcPts: CurvePoint[] = [
      { x: 0, y: 0 },
      { x: 1, y: 100 },
      { x: 101, y: 101 },
      { x: 102, y: 201 },
    ];
    const fcSlopes = computePchipSlopes(fcPts);
    const dMid = (101 - 100) / (101 - 1); // 0.01
    const alphaMid = fcSlopes[1] / dMid;
    const betaMid = fcSlopes[2] / dMid;
    expect(alphaMid * alphaMid + betaMid * betaMid).toBeLessThanOrEqual(9 + 1e-9);

    // 3) Non-finite input resilience (EM-111)
    const corruptPts: CurvePoint[] = [
      { x: 0, y: 0 },
      { x: 1, y: Number.NaN },
      { x: 2, y: Number.POSITIVE_INFINITY },
      { x: 3, y: 10 },
      { x: 4, y: 20 },
    ];
    const corruptSlopes = computePchipSlopes(corruptPts);
    for (let i = 0; i < corruptSlopes.length; i++) {
      expect(Number.isFinite(corruptSlopes[i])).toBe(true);
    }

    expect(Number.isFinite(evaluatePchipSegment(0, 10, Number.NaN, 1, 1, 0.5))).toBe(true);
    expect(Number.isFinite(evaluatePchipSegment(0, 10, Number.POSITIVE_INFINITY, 1, 1, 0.5))).toBe(
      true,
    );

    const dirtyEnv = new Float32Array([-40, -40, Number.NaN, -40, Number.POSITIVE_INFINITY, -40]);
    const smoothOut = new Float32Array(dirtyEnv.length);
    const smoothScratch = new Float32Array(dirtyEnv.length);
    smoothEnvelopeInto(dirtyEnv, smoothOut, smoothScratch, 2);
    for (let i = 0; i < smoothOut.length; i++) {
      expect(Number.isFinite(smoothOut[i])).toBe(true);
    }
  });

  // --- Ola 3A: EM-112 ---
  it('[EM-112] applies track fallback after stripping forbidden filename chars and never splits UTF-16 surrogate pairs', () => {
    expect(buildAuditExportFilename('<>:"/\\|?*', '', 'response')).toBe(
      'atelier-audit-track-response.png',
    );
    expect(buildAuditExportFilename('???', '***', 'spectrogram')).toBe(
      'atelier-audit-track-spectrogram.png',
    );

    // 71 ASCII chars + 1 surrogate-pair emoji (73 UTF-16 code units, 72 Unicode code points)
    const emojiName = buildAuditExportFilename(`${'A'.repeat(71)}🎵`, '', 'response');
    expect(emojiName).toBe(`atelier-audit-${'A'.repeat(71)}🎵-response.png`);
    // Ensure zero lone high or low UTF-16 surrogates
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(emojiName)).toBe(
      false,
    );
  });

  // --- Ola 3A: EM-113 ---
  it('[EM-113] guards NaN/undefined ledger metrics, clamps negative barMaxH in computeOctaveZeroLineY, and labels Ultrasonic (22.5–30k)', () => {
    expect(computeOctaveZeroLineY(100, -10)).toBeGreaterThanOrEqual(100);

    const corruptReport = {
      ceilingHz: Number.NaN,
      nyquist: 48000,
      fftSize: 8192,
      estimatedDr: Number.NaN,
      drIsEstimated: false,
      truePeakDb: Number.NaN,
      truePeakOversample: 4,
      integratedLufs: undefined,
      loudnessRangeLu: Number.NaN,
      loudnessIsEstimated: false,
      loudnessLayoutAssumption: null,
      analyzedSec: 120,
      isSampled: false,
      decodeTruncated: false,
      decodeResampled: false,
      specHasTimeGaps: false,
      effectiveBitDepth: null,
      isZeroPaddedBitDepth: false,
      bitDepthNote: null,
      ultrasonicDb: Number.NaN,
      brickwallCutoffHz: Number.NaN,
      spuriousToneHz: Number.NaN,
    } as unknown as HiResAuditReport;

    const rows = buildAuditLedgerRows(corruptReport);
    for (const row of rows) {
      expect(row.value).not.toContain('NaN');
    }
    expect(rows.some((r) => r.label === 'Loudness')).toBe(false);
    expect(rows.some((r) => r.label === 'Ultrasonic (22.5–30k)')).toBe(true);
  });

  // --- Ola 3B: TM-018 ---
  it('[TM-018] leaves no stubbed window global or dirty playbackClock state after previous tests', () => {
    expect('window' in globalThis).toBe(false);
    expect(playbackClock.getSnapshot()).toEqual({ position: 0, duration: 0 });
  });

  // --- Ola 3B: EM-016 (kills 11.7A:M12b) ---
  it('[EM-016][TM-002] keeps saveDepth === 0, ignores NaN hover, and handles colCount === 1 hover without throwing', async () => {
    const makeInstrumentedCtx = () => {
      let saveDepth = 0;
      const nonFiniteCoords: string[] = [];
      const checkFinite = (op: string, args: number[]) => {
        for (const a of args) {
          if (!Number.isFinite(a)) {
            nonFiniteCoords.push(`${op}(${args.join(',')})`);
          }
        }
      };
      const grad = { addColorStop: vi.fn() };
      return {
        get saveDepth() {
          return saveDepth;
        },
        nonFiniteCoords,
        save: vi.fn(() => {
          saveDepth++;
        }),
        restore: vi.fn(() => {
          saveDepth--;
        }),
        scale: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo: vi.fn((x: number, y: number) => checkFinite('moveTo', [x, y])),
        lineTo: vi.fn((x: number, y: number) => checkFinite('lineTo', [x, y])),
        bezierCurveTo: vi.fn((...args: number[]) => checkFinite('bezierCurveTo', args)),
        arc: vi.fn((x: number, y: number, r: number) => checkFinite('arc', [x, y, r])),
        roundRect: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        setLineDash: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
        createLinearGradient: vi.fn(() => grad),
        createRadialGradient: vi.fn(() => grad),
        drawImage: vi.fn(),
        createImageData: vi.fn((w: number, h: number) => {
          if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
            throw new RangeError(`IndexSizeError: Invalid createImageData(${w}, ${h})`);
          }
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        }),
        putImageData: vi.fn(),
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineJoin: 'miter',
        lineCap: 'butt',
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        globalAlpha: 1,
        filter: 'none',
        shadowColor: '',
        shadowBlur: 0,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
      };
    };

    const mainCtx = makeInstrumentedCtx();
    const offCtx = makeInstrumentedCtx();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    vi.stubGlobal('document', {
      createElement: vi.fn((tag: string) => {
        if (tag === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext: () => offCtx,
            toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['png'], { type: 'image/png' })),
            getBoundingClientRect: () => ({ width: 800, height: 400 }),
          };
        }
        return { href: '', download: '', parentNode: null, click: vi.fn() };
      }),
      body: { appendChild: vi.fn() },
    });
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:tm002'),
      revokeObjectURL: vi.fn(),
    });

    const mainCanvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 400, height: 180 })),
      getContext: () => mainCtx,
    } as unknown as HTMLCanvasElement;

    // 1) EM-016: colCount === 1 with hoverNormX = 0.8 must not throw or unbalance saveDepth
    drawLiveSpectrumCanvas({
      canvas: mainCanvas,
      smooth: new Float32Array([-30]),
      peak: new Float32Array([-20]),
      nyquist: 48000,
      hoverNormX: 0.8,
      cssWidth: 400,
      cssHeight: 180,
    });
    expect(mainCtx.saveDepth).toBe(0);
    expect(mainCtx.nonFiniteCoords).toEqual([]);

    // 2) EM-016: hoverNormX = NaN must be ignored without NaN coords or unbalanced saveDepth
    drawLiveSpectrumCanvas({
      canvas: mainCanvas,
      smooth: new Float32Array(SPECTRUM_NUM_COLS).fill(-40),
      peak: new Float32Array(SPECTRUM_NUM_COLS).fill(-30),
      nyquist: 48000,
      hoverNormX: Number.NaN,
      cssWidth: 400,
      cssHeight: 180,
    });
    expect(mainCtx.saveDepth).toBe(0);
    expect(mainCtx.nonFiniteCoords).toEqual([]);

    // 3) TM-002: drawAuditCanvas & exportAuditReportPng maintain saveDepth === 0
    const goodReport = {
      mode: 'full',
      sampleRate: 48000,
      channels: 2,
      durationSec: 120,
      nyquist: 24000,
      fftSize: 4096,
      codec: 'FLAC',
      ceilingHz: 21000,
      ultrasonicDb: -120,
      farUltrasonicDb: -120,
      midBandDb: -40,
      noiseFloorDb: -108,
      truePeakDb: -1.0,
      truePeakOversample: 4,
      integratedLufs: -14,
      loudnessRangeLu: 6,
      loudnessIsEstimated: false,
      loudnessLayoutAssumption: null,
      estimatedDr: 10,
      drExact: 10,
      drIsEstimated: false,
      analyzedSec: 120,
      isSampled: false,
      decodeTruncated: false,
      decodeResampled: false,
      specHasTimeGaps: false,
      effectiveBitDepth: 16,
      isZeroPaddedBitDepth: false,
      bitDepthNote: null,
      brickwallCutoffHz: null,
      spuriousToneHz: null,
      isDsdNoiseShaped: false,
      isAnalogRollOff: false,
      verdict: 'clean-lossless',
      verdictTitle: 'Full-Band Spectrum',
      verdictDetail: 'Clean',
      specCols: 8,
      specRows: 16,
      passageCount: 1,
      passages: [],
      specData: new Float32Array(128).fill(-60),
      peakEnvelopeDb: new Float32Array(16).fill(-40),
      avgEnvelopeDb: new Float32Array(16).fill(-55),
      fullPeakBinsDb: new Float32Array(2048).fill(-40),
      fullAvgBinsDb: new Float32Array(2048).fill(-55),
      tonalBands: [{ label: 'Mid', range: '250–2 kHz', db: -40, tiltDb: 0, norm: 0.5 }],
    } as unknown as HiResAuditReport;

    drawAuditCanvas(mainCanvas, goodReport, 'response', { cssWidth: 800, cssHeight: 400 });
    expect(mainCtx.saveDepth).toBe(0);
    expect(offCtx.saveDepth).toBe(0);

    await exportAuditReportPng({
      report: goodReport,
      vizMode: 'response',
      freqScale: 'linear',
      specPalette: 'silver-gold',
      title: 'Balance Check',
      artist: 'Artist',
    });
    expect(offCtx.saveDepth).toBe(0);
    expect(mainCtx.saveDepth).toBe(0);
  });

  // --- Ola 3B: EM-017 ---
  it('[EM-017][TM-002] guards zero/negative spectrogram dims and preserves saveDepth === 0 on drawAuditCanvas error', () => {
    let saveDepth = 0;
    const grad = { addColorStop: vi.fn() };
    const makeCtx = (throwOnDrawImage = false) => ({
      save: vi.fn(() => {
        saveDepth++;
      }),
      restore: vi.fn(() => {
        saveDepth--;
      }),
      scale: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
      createLinearGradient: vi.fn(() => grad),
      drawImage: vi.fn(() => {
        if (throwOnDrawImage) throw new Error('boom');
      }),
      createImageData: vi.fn((w: number, h: number) => {
        if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
          throw new RangeError(`IndexSizeError: Invalid createImageData(${w}, ${h})`);
        }
        return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      }),
      putImageData: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
    });

    const mainCtx = makeCtx(false);
    const offCtx = makeCtx(false);
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => ({ width: 0, height: 0, getContext: () => offCtx })),
    });
    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 640, height: 256 })),
      getContext: () => mainCtx,
    } as unknown as HTMLCanvasElement;

    const badSpecReport = {
      mode: 'full',
      specCols: 0,
      specRows: 16,
      specData: new Float32Array(0),
      nyquist: 48000,
      durationSec: 120,
      ceilingHz: 24000,
      spuriousToneHz: null,
      passages: [],
    } as unknown as HiResAuditReport;
    drawAuditCanvas(canvas, badSpecReport, 'spectrogram', { cssWidth: 640, cssHeight: 256 });
    expect(saveDepth).toBe(0);
    expect(offCtx.createImageData).not.toHaveBeenCalled();

    // Even if ctx.drawImage throws mid-draw, try/finally restores saveDepth to 0
    const throwCtx = makeCtx(true);
    const throwCanvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 640, height: 256 })),
      getContext: () => throwCtx,
    } as unknown as HTMLCanvasElement;
    const validSpec = {
      ...badSpecReport,
      specCols: 4,
      specRows: 4,
      specData: new Float32Array(16).fill(-80),
    } as unknown as HiResAuditReport;
    expect(() =>
      drawAuditCanvas(throwCanvas, validSpec, 'spectrogram', { cssWidth: 640, cssHeight: 256 }),
    ).toThrow('boom');
    expect(saveDepth).toBe(0);
  });

  // --- Ola 3B: EM-067, EM-115, TM-004 (kills 11.7A:M12 & M12c) ---
  it('[EM-067][EM-115][TM-004] invalidates spectrogram bitmap cache across palette, freqScale, nyquist, and geometry changes and zeroes offscreen canvases on clear', () => {
    const createdCanvases: Array<{ width: number; height: number; getContext: () => unknown }> = [];
    const lastPixels: Uint8ClampedArray[] = [];
    const makeCtx = () => {
      const grad = { addColorStop: vi.fn() };
      return {
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        bezierCurveTo: vi.fn(),
        arc: vi.fn(),
        roundRect: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        setLineDash: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
        createLinearGradient: vi.fn(() => grad),
        drawImage: vi.fn(),
        createImageData: vi.fn((w: number, h: number) => ({
          width: w,
          height: h,
          data: new Uint8ClampedArray(w * h * 4),
        })),
        putImageData: vi.fn((img: { data: Uint8ClampedArray }) => {
          lastPixels.push(new Uint8ClampedArray(img.data));
        }),
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        shadowColor: '',
        shadowBlur: 0,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
      };
    };

    const mainCtx = makeCtx();
    const offCtx = makeCtx();
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => {
        const c = { width: 0, height: 0, getContext: () => offCtx };
        createdCanvases.push(c);
        return c;
      }),
    });

    const mainCanvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 640, height: 256 })),
      getContext: () => mainCtx,
    } as unknown as HTMLCanvasElement;

    const specData = new Float32Array(16 * 16).fill(-90);
    // Put a strong tone at row 8 across all columns (16 cols x 16 rows)
    for (let c = 0; c < 16; c++) specData[c * 16 + 8] = -12;

    const baseReport = {
      mode: 'full',
      specCols: 16,
      specRows: 16,
      specData,
      nyquist: 48000,
      durationSec: 120,
      ceilingHz: 24000,
      spuriousToneHz: null,
      fftSize: 8192,
      fullPeakBinsDb: new Float32Array(4096).fill(-40),
      fullAvgBinsDb: new Float32Array(4096).fill(-55),
      peakEnvelopeDb: new Float32Array(16).fill(-40),
      avgEnvelopeDb: new Float32Array(16).fill(-55),
      passages: [],
    } as unknown as HiResAuditReport;

    // 1) silver-gold / log
    drawAuditCanvas(mainCanvas, baseReport, 'spectrogram', {
      freqScale: 'log',
      specPalette: 'silver-gold',
      cssWidth: 640,
      cssHeight: 256,
    });
    expect(offCtx.createImageData).toHaveBeenCalledTimes(1);

    // 2) thermal / log -> kills 11.7A:M12
    drawAuditCanvas(mainCanvas, baseReport, 'spectrogram', {
      freqScale: 'log',
      specPalette: 'thermal',
      cssWidth: 640,
      cssHeight: 256,
    });
    expect(offCtx.createImageData).toHaveBeenCalledTimes(2);
    expect(lastPixels[1]).not.toEqual(lastPixels[0]);

    // 3) thermal / linear -> kills 11.7A:M12c
    drawAuditCanvas(mainCanvas, baseReport, 'spectrogram', {
      freqScale: 'linear',
      specPalette: 'thermal',
      cssWidth: 640,
      cssHeight: 256,
    });
    expect(offCtx.createImageData).toHaveBeenCalledTimes(3);
    expect(lastPixels[2]).not.toEqual(lastPixels[1]);

    // 4) EM-067: change nyquist on same specData -> must invalidate cache
    drawAuditCanvas(
      mainCanvas,
      { ...baseReport, nyquist: 96000 },
      'spectrogram',
      { freqScale: 'linear', specPalette: 'thermal', cssWidth: 640, cssHeight: 256 },
    );
    expect(offCtx.createImageData).toHaveBeenCalledTimes(4);

    // 5) EM-067: change specCols x specRows on same specData -> must invalidate cache
    drawAuditCanvas(
      mainCanvas,
      { ...baseReport, nyquist: 96000, specCols: 8, specRows: 32 },
      'spectrogram',
      { freqScale: 'linear', specPalette: 'thermal', cssWidth: 640, cssHeight: 256 },
    );
    expect(offCtx.createImageData).toHaveBeenCalledTimes(5);
    expect(offCtx.createImageData).toHaveBeenLastCalledWith(8, 32);
  });

  // --- Ola 3B: EM-115 ---
  it('[EM-115] zeroes offscreen canvas backing stores on clearSpectrogramCache and clearAuditDrawCaches', () => {
    const createdCanvases: Array<{ width: number; height: number; getContext: () => unknown }> = [];
    const grad = { addColorStop: vi.fn() };
    const makeCtx = () => ({
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
      createLinearGradient: vi.fn(() => grad),
      drawImage: vi.fn(),
      createImageData: vi.fn((w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      })),
      putImageData: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      shadowColor: '',
      shadowBlur: 0,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
    });
    const mainCtx = makeCtx();
    const offCtx = makeCtx();
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => {
        const c = { width: 0, height: 0, getContext: () => offCtx };
        createdCanvases.push(c);
        return c;
      }),
    });
    const mainCanvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 640, height: 256 })),
      getContext: () => mainCtx,
    } as unknown as HTMLCanvasElement;
    const baseReport = {
      mode: 'full',
      specCols: 8,
      specRows: 16,
      specData: new Float32Array(128).fill(-80),
      nyquist: 48000,
      durationSec: 120,
      ceilingHz: 24000,
      spuriousToneHz: null,
      fftSize: 8192,
      fullPeakBinsDb: new Float32Array(4096).fill(-40),
      fullAvgBinsDb: new Float32Array(4096).fill(-55),
      peakEnvelopeDb: new Float32Array(16).fill(-40),
      avgEnvelopeDb: new Float32Array(16).fill(-55),
      passages: [],
    } as unknown as HiResAuditReport;

    drawAuditCanvas(mainCanvas, baseReport, 'spectrogram', {
      freqScale: 'linear',
      specPalette: 'silver-gold',
      cssWidth: 640,
      cssHeight: 256,
    });
    const specCanvas = createdCanvases[createdCanvases.length - 1];
    expect(specCanvas.width).toBe(8);
    expect(specCanvas.height).toBe(16);
    clearSpectrogramCache();
    expect(specCanvas.width).toBe(0);
    expect(specCanvas.height).toBe(0);

    drawAuditCanvas(mainCanvas, baseReport, 'response', {
      freqScale: 'linear',
      cssWidth: 800,
      cssHeight: 400,
    });
    const respCanvas = createdCanvases[createdCanvases.length - 1];
    expect(respCanvas.width).toBe(800);
    expect(respCanvas.height).toBe(400);
    clearAuditDrawCaches();
    expect(respCanvas.width).toBe(0);
    expect(respCanvas.height).toBe(0);
  });

  // --- Ola 3B: EM-068 ---
  it('[EM-068] never renders NaN or Infinity dB in live spectrum or spectrogram hover tooltips', () => {
    const texts: string[] = [];
    const grad = { addColorStop: vi.fn() };
    const makeCtx = () => ({
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn(),
      fillText: vi.fn((t: string) => texts.push(t)),
      measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
      createLinearGradient: vi.fn(() => grad),
      drawImage: vi.fn(),
      createImageData: vi.fn((w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      })),
      putImageData: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      lineCap: 'butt',
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      shadowColor: '',
      shadowBlur: 0,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
    });

    const mainCtx = makeCtx();
    const offCtx = makeCtx();
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => ({ width: 0, height: 0, getContext: () => offCtx })),
    });
    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 400, height: 180 })),
      getContext: () => mainCtx,
    } as unknown as HTMLCanvasElement;

    const smooth = new Float32Array(SPECTRUM_NUM_COLS).fill(-50);
    drawLiveSpectrumCanvas({
      canvas,
      smooth,
      peak: new Float32Array(SPECTRUM_NUM_COLS).fill(Number.NaN),
      nyquist: 48000,
      hoverNormX: 0.5,
      cssWidth: 400,
      cssHeight: 180,
    });
    drawLiveSpectrumCanvas({
      canvas,
      smooth,
      peak: new Float32Array(SPECTRUM_NUM_COLS).fill(Number.POSITIVE_INFINITY),
      nyquist: 48000,
      hoverNormX: 0.5,
      cssWidth: 400,
      cssHeight: 180,
    });
    const liveJoined = texts.join('\n');
    expect(liveJoined).not.toContain('NaN');
    expect(liveJoined).not.toContain('Infinity');

    texts.length = 0;
    const specReportNaN = {
      mode: 'full',
      specCols: 4,
      specRows: 4,
      specData: new Float32Array(16).fill(Number.NaN),
      nyquist: 48000,
      durationSec: 60,
      ceilingHz: 24000,
      spuriousToneHz: null,
      passages: [],
    } as unknown as HiResAuditReport;
    drawAuditCanvas(canvas, specReportNaN, 'spectrogram', {
      hover: { normX: 0.5, normY: 0.5 },
      cssWidth: 640,
      cssHeight: 256,
    });
    drawAuditCanvas(
      canvas,
      { ...specReportNaN, specData: new Float32Array(16).fill(Number.POSITIVE_INFINITY) },
      'spectrogram',
      { hover: { normX: 0.5, normY: 0.5 }, cssWidth: 640, cssHeight: 256 },
    );
    const specJoined = texts.join('\n');
    expect(specJoined).not.toContain('NaN');
    expect(specJoined).not.toContain('Infinity');
  });

  // --- Ola 3B: EM-120 ---
  it('[EM-120] reuses module-level setLineDash array references across consecutive live spectrum frames', () => {
    const dashArgs: unknown[][] = [];
    const grad = { addColorStop: vi.fn() };
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      clearRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn((arr: unknown[]) => dashArgs.push(arr)),
      fillText: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
      createLinearGradient: vi.fn(() => grad),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      lineCap: 'butt',
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      shadowColor: '',
      shadowBlur: 0,
    };
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: vi.fn(() => ({ width: 400, height: 180 })),
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;
    const smooth = new Float32Array(SPECTRUM_NUM_COLS).fill(-50);
    const peak = new Float32Array(SPECTRUM_NUM_COLS).fill(-30);
    drawLiveSpectrumCanvas({
      canvas,
      smooth,
      peak,
      nyquist: 48000,
      hoverNormX: 0.5,
      cssWidth: 400,
      cssHeight: 180,
    });
    drawLiveSpectrumCanvas({
      canvas,
      smooth,
      peak,
      nyquist: 48000,
      hoverNormX: 0.5,
      cssWidth: 400,
      cssHeight: 180,
    });
    expect(dashArgs).toHaveLength(4);
    expect(dashArgs[0]).toBe(dashArgs[2]);
    expect(dashArgs[1]).toBe(dashArgs[3]);
  });
});
