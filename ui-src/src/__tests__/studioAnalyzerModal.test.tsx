// @vitest-environment happy-dom
import type React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';
import type { HiResAuditOptions, HiResAuditReport } from '@/utils/hiresAudit';

const runHiResAuditMock = vi.fn();
const getCachedHiResAuditMock = vi.fn();
const drawAuditCanvasMock = vi.fn();
const clearAuditDrawCachesMock = vi.fn();
const exportAuditReportPngMock = vi.fn();
const fetchTrackTechInfoMock = vi.fn();

vi.mock('@/utils/hiresAudit', () => ({
  runHiResAudit: (...args: unknown[]) => runHiResAuditMock(...args),
  getCachedHiResAudit: (...args: unknown[]) => getCachedHiResAuditMock(...args),
}));

vi.mock('@/utils/analyzerDraw', () => ({
  AUDIT_RESPONSE_PAD: { left: 46, right: 16, top: 28, bottom: 26 },
  AUDIT_SPEC_PAD: { left: 46, right: 54, top: 18, bottom: 26 },
  drawAuditCanvas: (...args: unknown[]) => drawAuditCanvasMock(...args),
  clearAuditDrawCaches: (...args: unknown[]) => clearAuditDrawCachesMock(...args),
}));

vi.mock('@/utils/auditExport', () => ({
  exportAuditReportPng: (...args: unknown[]) => exportAuditReportPngMock(...args),
}));

vi.mock('@/services/fbActions', () => ({
  fetchTrackTechInfo: (...args: unknown[]) => fetchTrackTechInfoMock(...args),
}));

import { AppActionsProvider } from '@/contexts/AppContext';
import { StudioAnalyzerModal } from '@/components/StudioAnalyzerModal';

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
    window.localStorage.clear();
    runHiResAuditMock.mockReset();
    getCachedHiResAuditMock.mockReset().mockReturnValue(null);
    drawAuditCanvasMock.mockReset();
    clearAuditDrawCachesMock.mockReset();
    exportAuditReportPngMock.mockReset().mockResolvedValue(undefined);
    fetchTrackTechInfoMock.mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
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

  it('handles PNG export success/failure and closes modal on Escape key', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const showToast = vi.fn();
    runHiResAuditMock.mockResolvedValue(makeReport());

    renderWithAppActions(
      <StudioAnalyzerModal isOpen playback={makePlayback()} onClose={onClose} />,
      showToast,
    );

    await screen.findByText('Ultrasonic Content Observed');

    // 1) Export PNG success -> button transitions to Saved PNG
    await user.click(screen.getByRole('button', { name: /Export PNG/i }));
    expect(await screen.findByRole('button', { name: /Saved PNG/i })).toBeInTheDocument();
    expect(exportAuditReportPngMock).toHaveBeenCalledTimes(1);

    // 2) Wait for Saved PNG reset or trigger failure on next export
    exportAuditReportPngMock.mockRejectedValueOnce(new Error('Disk full'));
    await user.click(screen.getByRole('button', { name: /Saved PNG/i }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith('Failed to export PNG report');
    });

    // 3) Escape closes modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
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
});
