import { describe, expect, it, vi } from 'vitest';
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
  sampleSpecColor,
} from '@/utils/analyzerDraw';
import {
  buildAuditExportFilename,
  buildAuditLedgerRows,
  exportAuditReportPng,
} from '@/utils/auditExport';
import { smoothEnvelope, smoothEnvelopeInto } from '@/utils/canvasCurves';
import type { HiResAuditReport } from '@/utils/hiresAudit';
import { clamp, clamp01, shuffleCopy } from '@/utils/math';
import { playbackClock } from '@/services/playbackClock';

describe('analyzerDraw & math utilities', () => {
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
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        if (placed[i].row !== placed[j].row) continue;
        const a = getBox(placed[i]);
        const b = getBox(placed[j]);
        expect(a.right <= b.left || b.right <= a.left).toBe(true);
      }
    }
  });

  it('renders transparent spectrogram silence floor and resolves 2D hover probes accurately', () => {
    // Silence floor must be fully transparent (no milky box)
    expect(sampleSpecColor(0, 'silver-gold', false)[3]).toBe(0);
    expect(sampleSpecColor(0.02, 'thermal', false)[3]).toBe(0);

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

    const baseReport = {
      ceilingHz: 32500,
      nyquist: 48000,
      fftSize: 8192,
      estimatedDr: 12,
      drIsEstimated: false,
      truePeakDb: -0.45,
      integratedLufs: -14.2,
      loudnessRangeLu: 7.6,
      loudnessIsEstimated: false,
      effectiveBitDepth: 24,
      isZeroPaddedBitDepth: false,
      ultrasonicDb: -82.4,
      brickwallCutoffHz: null,
      spuriousToneHz: null,
    } as unknown as HiResAuditReport;

    const fullRows = buildAuditLedgerRows(baseReport);
    expect(fullRows.find((r) => r.label === 'Loudness')?.value).toBe('-14.2 LUFS · LRA 7.6 LU');

    const quickRows = buildAuditLedgerRows({
      ...baseReport,
      drIsEstimated: true,
      loudnessIsEstimated: true,
    });
    expect(quickRows.find((r) => r.label === 'Loudness')?.value).toBe('~-14.2 LUFS · Est.');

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

    const origWindow = globalThis.window;
    const origDocument = globalThis.document;
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => {
        const ctx = makeMockCtx();
        offscreenCtxs.push(ctx);
        return { width: 0, height: 0, getContext: () => ctx };
      }),
    });

    try {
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
    } finally {
      clearAuditDrawCaches();
      vi.stubGlobal('window', origWindow);
      vi.stubGlobal('document', origDocument);
    }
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
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => ({ width: 0, height: 0, getContext: () => offCtx })),
    });

    try {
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
    } finally {
      clearAuditDrawCaches();
      vi.stubGlobal('window', origWindow);
      vi.stubGlobal('document', origDocument);
    }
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

    const origWindow = globalThis.window;
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    try {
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
    } finally {
      clearAuditDrawCaches();
      vi.stubGlobal('window', origWindow);
    }
  });

  it('completes exportAuditReportPng cleanly on cover timeout or image error and releases canvases & Blob URL', async () => {
    vi.useFakeTimers();
    clearAuditDrawCaches();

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

    const origWindow = globalThis.window;
    const origDocument = globalThis.document;
    const origImage = globalThis.Image;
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
      integratedLufs: -14.0,
      loudnessRangeLu: 7.2,
      loudnessIsEstimated: true,
      estimatedDr: 12,
      drExact: 12.1,
      drIsEstimated: true,
      effectiveBitDepth: 24,
      isZeroPaddedBitDepth: false,
      brickwallCutoffHz: null,
      spuriousToneHz: null,
      isDsdNoiseShaped: false,
      isAnalogRollOff: false,
      verdict: 'authentic-hires',
      verdictTitle: 'Authentic Hi-Res',
      verdictDetail: 'Verified ultrasonic harmonic content.',
      specCols: 16,
      specRows: 256,
      passageCount: 5,
      passages: [],
      specData: new Float32Array(16 * 256).fill(-100),
      peakEnvelopeDb: new Float32Array(256).fill(-40),
      avgEnvelopeDb: new Float32Array(256).fill(-55),
      fullPeakBinsDb: new Float32Array(4096).fill(-40),
      fullAvgBinsDb: new Float32Array(4096).fill(-55),
      tonalBands: [{ label: 'Sub', range: '20–60 Hz', db: -40, tiltDb: 0, norm: 0.55 }],
    } as unknown as HiResAuditReport;

    try {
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
    } finally {
      vi.stubGlobal('window', origWindow);
      vi.stubGlobal('document', origDocument);
      vi.stubGlobal('Image', origImage);
      vi.stubGlobal('URL', origUrl);
      vi.useRealTimers();
      clearAuditDrawCaches();
    }
  });
});
