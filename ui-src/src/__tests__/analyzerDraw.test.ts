import { describe, expect, it, vi } from 'vitest';
import {
  auditFreqToNorm,
  auditNormToFreq,
  clearAuditDrawCaches,
  dbToNorm,
  drawAuditCanvas,
  formatDbfs,
  formatFreq,
  layoutNonOverlappingAnnotations,
  resolveSpectrogramPoint,
  sampleSpecColor,
} from '@/utils/analyzerDraw';
import { buildAuditExportFilename, buildAuditLedgerRows } from '@/utils/auditExport';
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
});
