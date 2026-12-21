// @vitest-environment happy-dom
import type React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { clearDiagLog } from '@/services/diagLog';
import type { HiResAuditOptions, HiResAuditReport } from '@/utils/hiresAudit';

const { useRealIntegrationRef } = vi.hoisted(() => ({
  useRealIntegrationRef: { current: false },
}));

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

const runHiResAuditMock = vi.fn();
const getCachedHiResAuditMock = vi.fn();
const drawAuditCanvasMock = vi.fn();
const clearAuditDrawCachesMock = vi.fn();
const exportAuditReportPngMock = vi.fn();
const fetchTrackTechInfoMock = vi.fn();

vi.mock('@/utils/hiresAudit', async () => {
  const actual = await vi.importActual<typeof import('@/utils/hiresAudit')>('@/utils/hiresAudit');
  return {
    ...actual,
    runHiResAudit: (...args: unknown[]) =>
      useRealIntegrationRef.current
        ? (actual.runHiResAudit as (...a: unknown[]) => unknown)(...args)
        : runHiResAuditMock(...args),
    getCachedHiResAudit: (...args: unknown[]) =>
      useRealIntegrationRef.current
        ? (actual.getCachedHiResAudit as (...a: unknown[]) => unknown)(...args)
        : getCachedHiResAuditMock(...args),
    clearHiResAuditCache: actual.clearHiResAuditCache,
  };
});

vi.mock('@/utils/analyzerDraw', async () => {
  const actual =
    await vi.importActual<typeof import('@/utils/analyzerDraw')>('@/utils/analyzerDraw');
  return {
    ...actual,
    AUDIT_RESPONSE_PAD: { left: 46, right: 16, top: 28, bottom: 26 },
    AUDIT_SPEC_PAD: { left: 46, right: 54, top: 18, bottom: 26 },
    drawAuditCanvas: (...args: unknown[]) =>
      useRealIntegrationRef.current
        ? (actual.drawAuditCanvas as (...a: unknown[]) => unknown)(...args)
        : drawAuditCanvasMock(...args),
    clearAuditDrawCaches: (...args: unknown[]) => {
      actual.clearAuditDrawCaches();
      return clearAuditDrawCachesMock(...args);
    },
  };
});

vi.mock('@/utils/auditExport', () => ({
  exportAuditReportPng: (...args: unknown[]) => exportAuditReportPngMock(...args),
}));

vi.mock('@/services/fbActions', () => ({
  fetchTrackTechInfo: (...args: unknown[]) => fetchTrackTechInfoMock(...args),
}));

import { AppActionsProvider } from '@/contexts/AppContext';
import {
  getAuditLoadingFallbackLabel,
  StudioAnalyzerModal,
} from '@/components/StudioAnalyzerModal';
import { clearHiResAuditCache } from '@/utils/hiresAudit';
import { clearSpectrogramCache } from '@/utils/analyzerSpectrogram';

function makeReport(overrides: Partial<HiResAuditReport> = {}): HiResAuditReport {
  return {
    mode: 'quick',
    sampleRate: 96000,
    channels: 2,
    durationSec: 240,
    nyquist: 48000,
    fftSize: 8192,
    codec: 'FLAC',
    ceilingHz: 34200,
    ultrasonicDb: -82.4,
    farUltrasonicDb: -96.2,
    midBandDb: -41.0,
    noiseFloorDb: -108.0,
    truePeakDb: -0.45,
    truePeakOversample: 4,
    integratedLufs: -13.4,
    loudnessRangeLu: 8.1,
    loudnessIsEstimated: true,
    loudnessLayoutAssumption: null,
    estimatedDr: 12,
    drExact: 12.1,
    drIsEstimated: true,
    analyzedSec: 16,
    isSampled: true,
    decodeTruncated: false,
    decodeResampled: false,
    specHasTimeGaps: true,
    effectiveBitDepth: 24,
    isZeroPaddedBitDepth: false,
    bitDepthNote:
      'Active LSBs observed down to 24-bit (includes dither/processing; not analog ENOB).',
    brickwallCutoffHz: null,
    spuriousToneHz: null,
    isDsdNoiseShaped: false,
    isAnalogRollOff: false,
    verdict: 'authentic-hires',
    verdictTitle: 'Ultrasonic Content Observed',
    verdictDetail: 'Broadband ultrasonic energy observed above 22.05 kHz, extending to ~34.2 kHz.',
    specCols: 16,
    specRows: 16,
    passageCount: 5,
    passages: [],
    specData: new Float32Array(256),
    peakEnvelopeDb: new Float32Array(16),
    avgEnvelopeDb: new Float32Array(16),
    fullPeakBinsDb: new Float32Array(4096),
    fullAvgBinsDb: new Float32Array(4096),
    tonalBands: [
      { label: 'Sub', range: '20–60 Hz', db: -42, tiltDb: 1.2, norm: 0.54 },
      { label: 'Bass', range: '60–250 Hz', db: -38, tiltDb: 0.8, norm: 0.53 },
      { label: 'Mid', range: '250–2 kHz', db: -35, tiltDb: 0, norm: 0.5 },
      { label: 'Presence', range: '2–8 kHz', db: -40, tiltDb: -3.1, norm: 0.4 },
      { label: 'Air', range: '8–20 kHz', db: -48, tiltDb: -8.4, norm: 0.22 },
    ],
    ...overrides,
  };
}

function renderWithAppActions(ui: React.ReactElement, showToast = vi.fn()) {
  const value = {
    cacheVersion: 0,
    showToast,
    navigateToArtist: vi.fn(),
    navigateToTrackAlbum: vi.fn(),
    openNowPlaying: vi.fn(),
    openStudioAnalyzer: vi.fn(),
    openSettings: vi.fn(),
    openMetadata: vi.fn(),
  };
  const result = render(<AppActionsProvider value={value}>{ui}</AppActionsProvider>);
  return {
    ...result,
    showToast,
    rerenderWithActions: (nextUi: React.ReactElement) =>
      result.rerender(<AppActionsProvider value={value}>{nextUi}</AppActionsProvider>),
  };
}

describe('StudioAnalyzerModal', () => {
  beforeEach(() => {
    useRealIntegrationRef.current = false;
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    clearDiagLog();
    clearHiResAuditCache();
    clearSpectrogramCache();
    window.localStorage.clear();
    runHiResAuditMock.mockReset();
    getCachedHiResAuditMock.mockReset().mockReturnValue(null);
    drawAuditCanvasMock.mockReset();
    clearAuditDrawCachesMock.mockReset();
    exportAuditReportPngMock.mockReset().mockResolvedValue(undefined);
    fetchTrackTechInfoMock.mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    useRealIntegrationRef.current = false;
    clearDiagLog();
    clearHiResAuditCache();
    clearSpectrogramCache();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('auto-runs Quick audit on open, paints canvas, and toggles view tabs, scale, and spectrogram palette', async () => {
    const user = userEvent.setup();
    const report = makeReport();
    runHiResAuditMock.mockImplementation(
      async (_p: string, _s: number, _d: number, _c: string, opts: HiResAuditOptions) => {
        opts.onProgress?.({
          completedWindows: 2,
          totalWindows: 5,
          fraction: 0.4,
          stageLabel: 'Auditing mid passage (3/5)…',
        });
        return report;
      },
    );

    const playback = makePlayback();
    renderWithAppActions(
      <StudioAnalyzerModal
        isOpen
        playback={playback}
        coverUrl="http://fb2k/art/cover.jpg"
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByText('Ultrasonic Content Observed')).toBeInTheDocument();
    expect(runHiResAuditMock).toHaveBeenCalledTimes(1);
    expect(runHiResAuditMock).toHaveBeenCalledWith(
      playback.track!.path,
      0,
      240,
      'FLAC',
      expect.objectContaining({
        mode: 'quick',
        bitDepth: 24,
        encoding: 'lossless',
        bypassCache: false,
      }),
    );
    await waitFor(() => {
      expect(drawAuditCanvasMock).toHaveBeenCalledWith(
        expect.any(HTMLCanvasElement),
        report,
        'response',
        expect.objectContaining({ freqScale: 'linear', specPalette: 'silver-gold' }),
      );
    });

    // Switch Lin -> Log and Frequency Response -> Spectrogram -> Thermal
    await user.click(screen.getByRole('radio', { name: 'Log' }));
    await user.click(screen.getByRole('tab', { name: 'Spectrogram' }));
    await user.click(screen.getByRole('radio', { name: 'Thermal' }));

    await waitFor(() => {
      expect(drawAuditCanvasMock).toHaveBeenLastCalledWith(
        expect.any(HTMLCanvasElement),
        report,
        'spectrogram',
        expect.objectContaining({ freqScale: 'log', specPalette: 'thermal' }),
      );
    });
    expect(window.localStorage.getItem('atelier:audit:freqScale')).toBe('log');
    expect(window.localStorage.getItem('atelier:audit:specPalette')).toBe('thermal');

    await user.click(screen.getByRole('tab', { name: 'Frequency Response' }));
    expect(screen.getByRole('tab', { name: 'Frequency Response' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('serves LRU cached report immediately without invoking runHiResAudit', async () => {
    const cachedReport = makeReport({ verdictTitle: 'Cached Master Verdict' });
    getCachedHiResAuditMock.mockReturnValue(cachedReport);

    renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={vi.fn()} />,
    );

    expect(await screen.findByText('Cached Master Verdict')).toBeInTheDocument();
    expect(runHiResAuditMock).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(drawAuditCanvasMock).toHaveBeenCalled();
    });
  });

  it('aborts in-flight audit and clears stale report when playback track changes or modal closes', async () => {
    const firstAudit = createDeferred<HiResAuditReport>();
    const secondAudit = createDeferred<HiResAuditReport>();
    const signals: AbortSignal[] = [];

    runHiResAuditMock
      .mockImplementationOnce((_p, _s, _d, _c, opts: HiResAuditOptions) => {
        if (opts.signal) signals.push(opts.signal);
        return firstAudit.promise;
      })
      .mockImplementationOnce((_p, _s, _d, _c, opts: HiResAuditOptions) => {
        if (opts.signal) signals.push(opts.signal);
        return secondAudit.promise;
      });

    const track1 = makeTrack({ handle: 't1', path: 'C:\\Music\\A.flac', title: 'Track A' });
    const track2 = makeTrack({ handle: 't2', path: 'C:\\Music\\B.flac', title: 'Track B' });

    const { rerenderWithActions } = renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback({ track: track1 })} onClose={vi.fn()} />,
    );

    await waitFor(() => {
      expect(runHiResAuditMock).toHaveBeenCalledTimes(1);
    });
    expect(signals[0].aborted).toBe(false);

    // Switch to Track B while Track A audit is in flight -> Track A signal must abort
    rerenderWithActions(
      <StudioAnalyzerModal isOpen playback={makePlayback({ track: track2 })} onClose={vi.fn()} />,
    );

    await waitFor(() => {
      expect(runHiResAuditMock).toHaveBeenCalledTimes(2);
    });
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    // Closing the modal aborts Track B's active audit and clears offscreen draw caches
    clearAuditDrawCachesMock.mockClear();
    rerenderWithActions(
      <StudioAnalyzerModal
        isOpen={false}
        playback={makePlayback({ track: track2 })}
        onClose={vi.fn()}
      />,
    );
    expect(signals[1].aborted).toBe(true);
    expect(clearAuditDrawCachesMock).toHaveBeenCalledTimes(1);
  });

  it('does not abort an in-flight audit or reset mode when tech.bitDepth hydrates on the same track', async () => {
    const user = userEvent.setup();
    const quickDeferred = createDeferred<HiResAuditReport>();
    const fullDeferred = createDeferred<HiResAuditReport>();
    const signals: AbortSignal[] = [];

    runHiResAuditMock
      .mockImplementationOnce((_p, _s, _d, _c, opts: HiResAuditOptions) => {
        if (opts.signal) signals.push(opts.signal);
        return quickDeferred.promise;
      })
      .mockImplementationOnce((_p, _s, _d, _c, opts: HiResAuditOptions) => {
        if (opts.signal) signals.push(opts.signal);
        return fullDeferred.promise;
      });

    const track = makeTrack({ handle: 't-hyd', path: 'C:\\Music\\Hydrate.flac', title: 'Hydrate' });

    // Open with tech === null -> starts initial Quick audit
    const { rerenderWithActions } = renderWithAppActions(
      <StudioAnalyzerModal
        isOpen
        playback={makePlayback({ track, tech: null })}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(runHiResAuditMock).toHaveBeenCalledTimes(1);
    });
    expect(signals[0].aborted).toBe(false);

    // Late hydration of playback.tech.bitDepth arrives mid-audit -> MUST NOT abort or restart
    rerenderWithActions(
      <StudioAnalyzerModal
        isOpen
        playback={makePlayback({
          track,
          tech: {
            codec: 'FLAC',
            bitDepth: 24,
            sampleRate: 96000,
            bitrate: 2800,
            channels: 2,
            encoding: 'lossless',
            profile: '',
          },
        })}
        onClose={vi.fn()}
      />,
    );

    expect(signals[0].aborted).toBe(false);
    expect(runHiResAuditMock).toHaveBeenCalledTimes(1);

    // Resolve Quick audit and start Full Track; another tech update must not abort Full Track or reset mode
    await act(async () => {
      quickDeferred.resolve(makeReport({ mode: 'quick', verdictTitle: 'Quick Settled' }));
    });
    expect(await screen.findByText('Quick Settled')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Full Track' }));
    await waitFor(() => {
      expect(runHiResAuditMock).toHaveBeenCalledTimes(2);
    });
    expect(signals[1].aborted).toBe(false);

    rerenderWithActions(
      <StudioAnalyzerModal
        isOpen
        playback={makePlayback({
          track,
          tech: {
            codec: 'FLAC',
            bitDepth: 16,
            sampleRate: 96000,
            bitrate: 2800,
            channels: 2,
            encoding: 'lossless',
            profile: '',
          },
        })}
        onClose={vi.fn()}
      />,
    );

    expect(signals[1].aborted).toBe(false);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

    await act(async () => {
      fullDeferred.resolve(
        makeReport({
          mode: 'full',
          verdictTitle: 'Full Track Settled',
          loudnessIsEstimated: false,
          drIsEstimated: false,
        }),
      );
    });
    expect(await screen.findByText('Full Track Settled')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Full Track' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('switches Quick -> Full Track, cancels cleanly reverting mode back to Quick, and uses cache hit when available', async () => {
    const user = userEvent.setup();
    const quickReport = makeReport({ mode: 'quick' });
    const fullDeferred = createDeferred<HiResAuditReport>();
    let fullSignal: AbortSignal | undefined;

    runHiResAuditMock
      .mockResolvedValueOnce(quickReport)
      .mockImplementationOnce((_p, _s, _d, _c, opts: HiResAuditOptions) => {
        fullSignal = opts.signal;
        return fullDeferred.promise;
      });

    renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={vi.fn()} />,
    );

    await screen.findByText('Ultrasonic Content Observed');

    // Switch to Full Track -> starts full scan and displays Cancel button
    await user.click(screen.getByRole('radio', { name: 'Full Track' }));
    const cancelBtn = await screen.findByRole('button', { name: 'Cancel' });
    expect(fullSignal?.aborted).toBe(false);

    // Click Cancel -> aborts full scan and reverts radio back to Quick
    await user.click(cancelBtn);
    expect(fullSignal?.aborted).toBe(true);
    expect(screen.getByRole('radio', { name: 'Quick' })).toHaveAttribute('aria-checked', 'true');

    // Switching to Full Track when cached returns immediately with zero new runHiResAudit
    const cachedFull = makeReport({
      mode: 'full',
      verdictTitle: 'Cached Full Master',
      loudnessIsEstimated: false,
      drIsEstimated: false,
    });
    getCachedHiResAuditMock.mockImplementation((_p, _s, mode) =>
      mode === 'full' ? cachedFull : null,
    );
    await user.click(screen.getByRole('radio', { name: 'Full Track' }));
    expect(await screen.findByText('Cached Full Master')).toBeInTheDocument();
    expect(runHiResAuditMock).toHaveBeenCalledTimes(2);
  });

  it('hydrates missing tech metadata, displays audit errors, and retries with bypassCache: true', async () => {
    const user = userEvent.setup();
    fetchTrackTechInfoMock.mockResolvedValueOnce({
      codec: 'FLAC',
      bitDepth: 24,
      sampleRate: 192000,
      bitrate: 4800,
      channels: 2,
      encoding: 'lossless',
      profile: '',
    });
    runHiResAuditMock
      .mockRejectedValueOnce(new Error('PCM decoder timed out'))
      .mockResolvedValueOnce(makeReport({ verdictTitle: 'Recovered After Retry' }));

    renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback({ tech: null })} onClose={vi.fn()} />,
    );

    expect((await screen.findAllByText('PCM decoder timed out')).length).toBeGreaterThanOrEqual(1);
    expect(fetchTrackTechInfoMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Retry/i }));
    expect(await screen.findByText('Recovered After Retry')).toBeInTheDocument();
    expect(runHiResAuditMock).toHaveBeenLastCalledWith(
      expect.any(String),
      0,
      240,
      'FLAC',
      expect.objectContaining({ bypassCache: true }),
    );
  });

  it('handles PNG export success/failure, resets Saved PNG after 1800ms, and closes modal on Escape key', async () => {
    const onClose = vi.fn();
    const showToast = vi.fn();
    runHiResAuditMock.mockResolvedValue(makeReport());

    vi.useFakeTimers();
    try {
      renderWithAppActions(
        <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={onClose} />,
        showToast,
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText('Ultrasonic Content Observed')).toBeInTheDocument();

      // 1) Export PNG success -> button transitions to Saved PNG
      const exportBtn = screen.getByRole('button', { name: /Export PNG/i });
      fireEvent.mouseDown(exportBtn);
      fireEvent.click(exportBtn);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByRole('button', { name: /Saved PNG/i })).toBeInTheDocument();
      expect(exportAuditReportPngMock).toHaveBeenCalledTimes(1);

      // 2) Advance the 1800ms reset timer -> button returns cleanly to Export PNG
      await act(async () => {
        vi.advanceTimersByTime(1800);
      });
      expect(screen.getByRole('button', { name: /Export PNG/i })).toBeInTheDocument();

      // 3) Trigger failure on next export -> shows honest error toast and stays Export PNG
      exportAuditReportPngMock.mockRejectedValueOnce(new Error('Disk full'));
      const retryExportBtn = screen.getByRole('button', { name: /Export PNG/i });
      fireEvent.mouseDown(retryExportBtn);
      fireEvent.click(retryExportBtn);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(showToast).toHaveBeenCalledWith('Failed to export PNG report');
      expect(screen.getByRole('button', { name: /Export PNG/i })).toBeInTheDocument();

      // 4) Escape closes modal
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('coalesces hover repaints in requestAnimationFrame, observes ResizeObserver, and cleans up on unmount', async () => {
    const observed = new Map<Element, ResizeObserverCallback>();
    const OrigRO = globalThis.ResizeObserver;
    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        observed.set(target, this.cb);
      }
      unobserve(target: Element) {
        observed.delete(target);
      }
      disconnect() {
        for (const [el, cb] of observed.entries()) {
          if (cb === this.cb) observed.delete(el);
        }
      }
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafQueue.delete(id);
    });

    try {
      const report = makeReport();
      runHiResAuditMock.mockResolvedValue(report);

      const { unmount } = renderWithAppActions(
        <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={vi.fn()} />,
      );

      await screen.findByText('Ultrasonic Content Observed');

      const canvas = document.querySelector<HTMLCanvasElement>('canvas.spectrogram-canvas');
      expect(canvas).not.toBeNull();
      await waitFor(() => {
        expect(observed.size).toBe(1);
      });
      vi.spyOn(canvas!, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 500,
        height: 300,
        right: 500,
        bottom: 300,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      drawAuditCanvasMock.mockClear();

      // Multiple mousemoves in same frame coalesce into ONE requestAnimationFrame repaint
      fireEvent.mouseEnter(canvas!);
      fireEvent.mouseMove(canvas!, { clientX: 146, clientY: 128 });
      fireEvent.mouseMove(canvas!, { clientX: 246, clientY: 150 });
      expect(rafSpy).toHaveBeenCalledTimes(1);
      expect(drawAuditCanvasMock).not.toHaveBeenCalled();

      // Flush the coalesced rAF -> draws with latest hover coordinates
      act(() => {
        for (const [id, cb] of Array.from(rafQueue.entries())) {
          rafQueue.delete(id);
          cb(16);
        }
      });
      expect(drawAuditCanvasMock).toHaveBeenCalledTimes(1);
      expect(drawAuditCanvasMock).toHaveBeenLastCalledWith(
        canvas,
        report,
        'response',
        expect.objectContaining({
          hover: expect.objectContaining({ normX: expect.any(Number), normY: expect.any(Number) }),
        }),
      );

      // Mouse leave clears hover immediately
      drawAuditCanvasMock.mockClear();
      fireEvent.mouseLeave(canvas!);
      expect(drawAuditCanvasMock).toHaveBeenCalledWith(
        canvas,
        report,
        'response',
        expect.objectContaining({ hover: null }),
      );

      // ResizeObserver callback triggers repaint
      drawAuditCanvasMock.mockClear();
      expect(observed.size).toBe(1);
      const roCb = Array.from(observed.values())[0];
      act(() => {
        roCb([], {} as ResizeObserver);
      });
      expect(drawAuditCanvasMock).toHaveBeenCalled();

      // Schedule a pending rAF then unmount -> cancelAnimationFrame and ResizeObserver.disconnect run
      fireEvent.mouseMove(canvas!, { clientX: 200, clientY: 120 });
      expect(rafQueue.size).toBe(1);

      unmount();
      expect(cancelRafSpy).toHaveBeenCalled();
      expect(observed.size).toBe(0);
    } finally {
      vi.stubGlobal('ResizeObserver', OrigRO);
    }
  });

  it('displays 2x vs 4x True Peak, Sampled Quick markers, Incomplete Decode & Host-Resampled alerts, and rejects unknown duration without fabricating 120s/44100Hz', async () => {
    const report192Quick = makeReport({
      sampleRate: 192000,
      nyquist: 96000,
      truePeakOversample: 2,
      analyzedSec: 16,
      isSampled: true,
      decodeTruncated: true,
      decodeResampled: true,
      spuriousToneHz: 29000,
      loudnessLayoutAssumption: 'Assumed 4.0 Quad (L/R/Ls/Rs); dwChannelMask unavailable',
    });
    runHiResAuditMock.mockResolvedValueOnce(report192Quick);

    const { rerenderWithActions } = renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={vi.fn()} />,
    );

    expect(await screen.findByText('Spectral Profile')).toBeInTheDocument();
    expect(screen.getByText('2× True Peak')).toBeInTheDocument();
    expect(screen.getByText('Incomplete Decode')).toBeInTheDocument();
    expect(screen.getByText('Host-Resampled')).toBeInTheDocument();
    expect(screen.getByText('Narrowband Tone')).toBeInTheDocument();
    expect(screen.getByText('Bit-Plane Occupancy')).toBeInTheDocument();
    expect(screen.getByText('Octave Distribution')).toBeInTheDocument();
    expect(screen.getAllByText(/Sampled \(~16 s\)/).length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText('Est.').length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText(/0 dB\/oct = Pink Slope/)).toBeInTheDocument();
    expect(screen.getByText('0 dB')).toBeInTheDocument();
    const zeroLine = document.querySelector<HTMLDivElement>(
      '.dossier-tonal-stage > .dossier-tonal-zero-line',
    );
    expect(zeroLine).not.toBeNull();
    expect(zeroLine?.style.top).toBe('50%');
    expect(document.querySelectorAll('.dossier-tonal-stage > .dossier-tonal-track')).toHaveLength(
      5,
    );
    expect(
      screen.getByText('Assumed 4.0 Quad (L/R/Ls/Rs); dwChannelMask unavailable'),
    ).toBeInTheDocument();

    // Verify 48 kHz Full Track shows 4x True Peak and omits Quick Sampled tags
    const report48Full = makeReport({
      mode: 'full',
      sampleRate: 48000,
      nyquist: 24000,
      truePeakOversample: 4,
      isSampled: false,
      drIsEstimated: false,
      loudnessIsEstimated: false,
      specHasTimeGaps: false,
      verdict: 'clean-lossless',
      verdictTitle: 'Full-Band Spectrum (No Brickwall Cutoff)',
    });
    runHiResAuditMock.mockResolvedValueOnce(report48Full);
    const track48 = makeTrack({
      handle: 't48',
      path: 'C:\\Music\\48k.flac',
      sampleRate: 48000,
      duration: 180,
    });
    rerenderWithActions(
      <StudioAnalyzerModal
        isOpen
        playback={makePlayback({ track: track48, duration: 180 })}
        onClose={vi.fn()}
      />,
    );
    expect(await screen.findByText('4× True Peak')).toBeInTheDocument();
    expect(screen.queryByText(/Sampled \(~/)).not.toBeInTheDocument();

    // Unknown duration (0) and unknown sampleRate (0) must NOT fabricate 120 s or 44.1 kHz
    runHiResAuditMock.mockClear();
    const unknownTrack = makeTrack({
      handle: 't-unk',
      path: 'C:\\Music\\stream.flac',
      sampleRate: 0,
      duration: 0,
      codec: 'FLAC',
    });
    rerenderWithActions(
      <StudioAnalyzerModal
        isOpen
        playback={makePlayback({ track: unknownTrack, duration: 0, tech: null })}
        onClose={vi.fn()}
      />,
    );
    expect((await screen.findAllByText(/duration is unknown/i)).length).toBeGreaterThanOrEqual(1);
    expect(runHiResAuditMock).not.toHaveBeenCalled();
    expect(screen.queryByText(/44\.1 kHz/)).not.toBeInTheDocument();
  });

  // --- Ola 3B: TM-037 (kills 11.7D:M11) ---
  it('[TM-037] aborts in-flight audit and re-runs when only .cue subsong changes on the same path', async () => {
    const d1 = createDeferred<HiResAuditReport>();
    const d2 = createDeferred<HiResAuditReport>();
    const signals: AbortSignal[] = [];

    runHiResAuditMock
      .mockImplementationOnce((_p, _s, _d, _c, opts: HiResAuditOptions) => {
        if (opts.signal) signals.push(opts.signal);
        return d1.promise;
      })
      .mockImplementationOnce((_p, _s, _d, _c, opts: HiResAuditOptions) => {
        if (opts.signal) signals.push(opts.signal);
        return d2.promise;
      });

    const sub1 = makeTrack({
      handle: 'cue-1',
      path: 'C:\\Music\\Album.cue',
      subsong: 1,
      title: 'Part I',
    });
    const sub2 = makeTrack({
      handle: 'cue-2',
      path: 'C:\\Music\\Album.cue',
      subsong: 2,
      title: 'Part II',
    });

    const { rerenderWithActions } = renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback({ track: sub1 })} onClose={vi.fn()} />,
    );
    await waitFor(() => expect(runHiResAuditMock).toHaveBeenCalledTimes(1));
    expect(runHiResAuditMock).toHaveBeenLastCalledWith(
      'C:\\Music\\Album.cue',
      1,
      expect.any(Number),
      expect.any(String),
      expect.any(Object),
    );
    expect(signals[0].aborted).toBe(false);

    rerenderWithActions(
      <StudioAnalyzerModal isOpen playback={makePlayback({ track: sub2 })} onClose={vi.fn()} />,
    );
    await waitFor(() => expect(runHiResAuditMock).toHaveBeenCalledTimes(2));
    expect(signals[0].aborted).toBe(true);
    expect(runHiResAuditMock).toHaveBeenLastCalledWith(
      'C:\\Music\\Album.cue',
      2,
      expect.any(Number),
      expect.any(String),
      expect.any(Object),
    );
  });

  // --- Ola 3B: EM-072 (Truncated Decode + full loading message) ---
  it('[EM-072] distinguishes Truncated Decode from Sampled Envelopes in spectrogram header and parameterizes full-mode loading copy', async () => {
    const user = userEvent.setup();
    const truncatedFull = makeReport({
      mode: 'full',
      isSampled: false,
      decodeTruncated: true,
      specHasTimeGaps: true,
      verdictTitle: 'Truncated Full Report',
    });
    runHiResAuditMock.mockResolvedValueOnce(truncatedFull);

    renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={vi.fn()} />,
    );
    expect(await screen.findByText('Truncated Full Report')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Spectrogram' }));
    expect(screen.getByText(/Truncated Decode/)).toBeInTheDocument();
    expect(screen.queryByText(/Sampled Envelopes/)).not.toBeInTheDocument();

    // EM-072(3): Loading fallback copy is parameterized by auditMode
    expect(getAuditLoadingFallbackLabel('full')).toMatch(/full track/i);
    expect(getAuditLoadingFallbackLabel('full')).not.toMatch(/5 balanced passages/i);
    expect(getAuditLoadingFallbackLabel('quick')).toMatch(/5 balanced passages/i);
  });

  // --- Ola 3B: EM-073 ---
  it('[EM-073] reverts auditMode to previous report mode on error or close-abort and shows non-destructive error banner', async () => {
    const user = userEvent.setup();
    const quickReport = makeReport({ mode: 'quick', verdictTitle: 'Previous Quick Report' });
    const fullDeferred = createDeferred<HiResAuditReport>();
    runHiResAuditMock
      .mockResolvedValueOnce(quickReport)
      .mockRejectedValueOnce(new Error('Full track decode failed'))
      .mockImplementationOnce(() => fullDeferred.promise);

    const { rerenderWithActions } = renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={vi.fn()} />,
    );
    expect(await screen.findByText('Previous Quick Report')).toBeInTheDocument();

    // 1) Failing Full Track re-audit reverts mode back to Quick AND renders non-destructive alert
    await user.click(screen.getByRole('radio', { name: 'Full Track' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Full track decode failed');
    expect(screen.getByText('Previous Quick Report')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Quick' })).toHaveAttribute('aria-checked', 'true');

    // 2) Closing modal mid-Full-Track re-audit reverts mode back to Quick upon reopen
    await user.click(screen.getByRole('radio', { name: 'Full Track' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument());
    rerenderWithActions(
      <StudioAnalyzerModal isOpen={false} playback={makePlayback()} onClose={vi.fn()} />,
    );
    rerenderWithActions(<StudioAnalyzerModal isOpen playback={makePlayback()} onClose={vi.fn()} />);
    expect(screen.getByRole('radio', { name: 'Quick' })).toHaveAttribute('aria-checked', 'true');
  });

  // --- Ola 3B: EM-116 ---
  it('[EM-116] serializes Export PNG clicks synchronously and suppresses stale completion after modal closes', async () => {
    const showToast = vi.fn();
    const exportDeferred = createDeferred<void>();
    exportAuditReportPngMock.mockReturnValue(exportDeferred.promise);
    runHiResAuditMock.mockResolvedValueOnce(makeReport({ verdictTitle: 'Export Guard Report' }));

    const { rerenderWithActions } = renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={vi.fn()} />,
      showToast,
    );
    expect(await screen.findByText('Export Guard Report')).toBeInTheDocument();

    const exportBtn = screen.getByRole('button', { name: /Export PNG/i });
    // Two synchronous clicks in the same tick must fire ONLY 1 export
    fireEvent.click(exportBtn);
    fireEvent.click(exportBtn);
    expect(exportAuditReportPngMock).toHaveBeenCalledTimes(1);

    // Close modal while export is in-flight, then reject -> stale toast must NOT fire
    rerenderWithActions(
      <StudioAnalyzerModal isOpen={false} playback={makePlayback()} onClose={vi.fn()} />,
    );
    await act(async () => {
      exportDeferred.reject(new Error('late disk error'));
      await Promise.resolve();
    });
    expect(showToast).not.toHaveBeenCalled();
  });

  // --- Ola 3B: EM-117 ---
  it('[EM-117] aligns hover normalized coords with floored/clamped render plot rect for fractional and narrow canvases', async () => {
    const rafQueue = new Map<number, FrameRequestCallback>();
    let rafId = 1;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = rafId++;
      rafQueue.set(id, cb);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafQueue.delete(id);
    });

    const report = makeReport({ verdictTitle: 'Geometry Parity' });
    runHiResAuditMock.mockResolvedValueOnce(report);
    renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={vi.fn()} />,
    );
    expect(await screen.findByText('Geometry Parity')).toBeInTheDocument();
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.spectrogram-canvas')!;

    // 1) Fractional rect 500.7 x 300.4 -> floored 500 x 300, AUDIT_RESPONSE_PAD = {46,16,28,26} => plot 438 x 246
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 500.7,
      height: 300.4,
      right: 500.7,
      bottom: 300.4,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    drawAuditCanvasMock.mockClear();
    fireEvent.mouseEnter(canvas);
    fireEvent.mouseMove(canvas, { clientX: 46 + 438, clientY: 28 + 246 });
    act(() => {
      for (const [id, cb] of Array.from(rafQueue.entries())) {
        rafQueue.delete(id);
        cb(16);
      }
    });
    expect(drawAuditCanvasMock).toHaveBeenLastCalledWith(
      canvas,
      report,
      'response',
      expect.objectContaining({
        cssWidth: 500,
        cssHeight: 300,
        hover: { normX: 1, normY: 1 },
      }),
    );

    // 2) Narrow rect 80 x 80 -> floored plotW/plotH clamped to 60 x 60
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 80,
      height: 80,
      right: 80,
      bottom: 80,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    drawAuditCanvasMock.mockClear();
    fireEvent.mouseEnter(canvas);
    fireEvent.mouseMove(canvas, { clientX: 46 + 30, clientY: 28 + 30 });
    act(() => {
      for (const [id, cb] of Array.from(rafQueue.entries())) {
        rafQueue.delete(id);
        cb(32);
      }
    });
    expect(drawAuditCanvasMock).toHaveBeenLastCalledWith(
      canvas,
      report,
      'response',
      expect.objectContaining({
        hover: { normX: 0.5, normY: 0.5 },
      }),
    );
  });

  // --- Ola 3B: TM-039 (real integration with hiresAudit LRU cache + analyzerDraw) ---
  it('[TM-039] integrates with real hiresAudit LRU cache and analyzerDraw mocking only foo-webview-sdk decodePcm', async () => {
    useRealIntegrationRef.current = true;
    const sr = 48000;
    const samples = new Float32Array(sr * 4);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / sr);
    }
    const releaseSpy = vi.fn();
    fbMock.audio.decodePcm.mockImplementation(async () => ({
      sampleRate: sr,
      channels: 2,
      getChannelView: () => samples,
      release: releaseSpy,
    }));

    const intTrack = makeTrack({
      handle: 'int-1',
      path: 'C:\\Music\\RealIntegration.flac',
      subsong: 0,
      sampleRate: sr,
      duration: 60,
    });

    const { rerenderWithActions, unmount } = renderWithAppActions(
      <StudioAnalyzerModal
        isOpen
        playback={makePlayback({ track: intTrack, duration: 60 })}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByText('Spectral Profile')).toBeInTheDocument();
    const decodeCallsFirstOpen = fbMock.audio.decodePcm.mock.calls.length;
    expect(decodeCallsFirstOpen).toBeGreaterThan(0);
    expect(releaseSpy).toHaveBeenCalledTimes(decodeCallsFirstOpen);

    // Close and reopen same track -> served from real LRU cache (0 extra decodePcm calls!)
    rerenderWithActions(
      <StudioAnalyzerModal
        isOpen={false}
        playback={makePlayback({ track: intTrack, duration: 60 })}
        onClose={vi.fn()}
      />,
    );
    expect(clearAuditDrawCachesMock).toHaveBeenCalled();

    rerenderWithActions(
      <StudioAnalyzerModal
        isOpen
        playback={makePlayback({ track: intTrack, duration: 60 })}
        onClose={vi.fn()}
      />,
    );
    expect(await screen.findByText('Spectral Profile')).toBeInTheDocument();
    expect(fbMock.audio.decodePcm).toHaveBeenCalledTimes(decodeCallsFirstOpen);

    unmount();
  });
});
