// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PcmRingRead, PcmStreamFormat, SpectrumBinsFrame } from 'foo-webview-sdk';
import {
  createDefaultSpectrumSub,
  mockFbSdk as fbMock,
  resetMockFbSdk,
  type MockPcmStream,
} from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { FALLBACK_TAP_LABEL, PCM_TAP_LABEL, SpectrumAnalyzer } from '@/components/SpectrumAnalyzer';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { clearAuditDrawCaches } from '@/utils/analyzerDraw';
import { clearSpectrogramCache } from '@/utils/analyzerSpectrogram';
import { LiveSpectrumFft } from '@/utils/liveSpectrumFft';
import { SPECTRUM_MIN_DB, SPECTRUM_NUM_COLS } from '@/utils/analyzerMath';

function createControlledStream(initialFormat: PcmStreamFormat | null): {
  stream: MockPcmStream;
  offFormat: ReturnType<typeof vi.fn>;
  offEnded: ReturnType<typeof vi.fn>;
  emitFormat: (fmt: PcmStreamFormat) => void;
  emitEnded: () => void;
  setNextChunk: (chunk: PcmRingRead | null) => void;
  resolveReady: () => void;
} {
  let currentFormat = initialFormat;
  let nextChunk: PcmRingRead | null = null;
  let formatCb: ((fmt: PcmStreamFormat) => void) | null = null;
  let endedCb: (() => void) | null = null;
  let isEnded = false;
  let resolveReadyFn: ((v: { ok: true; subscriptionId: string }) => void) | null = null;
  const offFormat = vi.fn(() => {
    formatCb = null;
  });
  const offEnded = vi.fn(() => {
    endedCb = null;
  });

  const ready = new Promise<{ ok: true; subscriptionId: string }>((resolve) => {
    resolveReadyFn = resolve;
  });

  const stream: MockPcmStream = {
    subscriptionId: 'pcm-spec-test',
    ready,
    get format() {
      return currentFormat;
    },
    get ended() {
      return isEnded;
    },
    onFormat: vi.fn((cb: (fmt: PcmStreamFormat) => void) => {
      formatCb = cb;
      return offFormat;
    }),
    onEnded: vi.fn((cb: () => void) => {
      endedCb = cb;
      return offEnded;
    }),
    read: vi.fn(() => {
      const out = nextChunk;
      nextChunk = null;
      return out;
    }),
    unsubscribe: vi.fn(),
  };

  return {
    stream,
    offFormat,
    offEnded,
    emitFormat: (fmt: PcmStreamFormat) => {
      currentFormat = fmt;
      formatCb?.(fmt);
    },
    emitEnded: () => {
      isEnded = true;
      endedCb?.();
    },
    setNextChunk: (chunk: PcmRingRead | null) => {
      nextChunk = chunk;
    },
    resolveReady: () => {
      resolveReadyFn?.({ ok: true, subscriptionId: 'pcm-spec-test' });
    },
  };
}

describe('SpectrumAnalyzer single-source PCM architecture', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    clearDiagLog();
    clearAuditDrawCaches();
    clearSpectrogramCache();
  });

  afterEach(() => {
    clearDiagLog();
    clearAuditDrawCaches();
    clearSpectrogramCache();
    vi.restoreAllMocks();
  });

  it('uses single-source subscribeStream (bufferSeconds >= 1.2), labels tap point, PSR (3 s), 2× True Peak at 192 kHz, and exact Nyquist at 32 kHz', async () => {
    const ctrl = createControlledStream({
      sampleRate: 192000,
      channels: 2,
      capacityFrames: 230400,
      epoch: 1,
    });
    fbMock.audio.subscribeStream.mockReturnValue(ctrl.stream);

    const onPostDspFormatChange = vi.fn();

    const { rerender, unmount } = render(
      <SpectrumAnalyzer
        trackPath="C:\\Music\\HiRes192.flac"
        sampleRate={192000}
        isPlaying={true}
        onPostDspFormatChange={onPostDspFormatChange}
      />,
    );

    // Single-source: subscribeStream called ONCE with bufferSeconds >= 1.2, subscribeSpectrum NEVER called
    expect(fbMock.audio.subscribeStream).toHaveBeenCalledTimes(1);
    const streamOpts = fbMock.audio.subscribeStream.mock.calls[0][0];
    expect(streamOpts?.bufferSeconds).toBeGreaterThanOrEqual(1.2);
    expect(fbMock.audio.subscribeSpectrum).not.toHaveBeenCalled();

    // Explicit tap label, PSR (3 s), 2× True Peak at 192 kHz, and warming (< 3 s)
    expect(screen.getByText(PCM_TAP_LABEL)).toBeInTheDocument();
    expect(screen.getByText('PSR (3 s)')).toBeInTheDocument();
    expect(screen.queryByText(/Crest\s*\/\s*PLR/i)).not.toBeInTheDocument();
    expect(screen.getByText('2× True Peak')).toBeInTheDocument();
    expect(screen.getByText('Warming (< 3 s)')).toBeInTheDocument();
    expect(screen.getAllByText(/< 3 s/)).toHaveLength(2);
    expect(screen.getByText('Nyquist 96.0 kHz')).toBeInTheDocument();

    // Reports post-DSP format to AudioConsole without opening another stream
    expect(onPostDspFormatChange).toHaveBeenCalledWith({ sampleRate: 192000, channels: 2 });

    // Switch to 32 kHz track -> exact Nyquist 16.0 kHz (never clamped to 22.05 kHz!) and 4× True Peak
    rerender(
      <SpectrumAnalyzer
        trackPath="C:\\Music\\Broadcast32k.flac"
        sampleRate={32000}
        isPlaying={true}
        onPostDspFormatChange={onPostDspFormatChange}
      />,
    );
    expect(screen.getByText('Nyquist 16.0 kHz')).toBeInTheDocument();
    expect(screen.getByText('4× True Peak')).toBeInTheDocument();

    // Switch to unknown sampleRate (0) with no stream format -> shows Pending, never fabricates 44.1 kHz
    const emptyCtrl = createControlledStream(null);
    fbMock.audio.subscribeStream.mockReturnValue(emptyCtrl.stream);
    unmount();
    expect(ctrl.stream.unsubscribe).toHaveBeenCalledTimes(1);
    expect(ctrl.offFormat).toHaveBeenCalledTimes(1);
    expect(ctrl.offEnded).toHaveBeenCalledTimes(1);

    render(
      <SpectrumAnalyzer trackPath="C:\\Music\\Pending.flac" sampleRate={0} isPlaying={false} />,
    );
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.queryByText(/22\.1 kHz|44\.1 kHz/)).not.toBeInTheDocument();
  });

  it('handles chunk.dropped > 0 cleanly and transitions shortTermReady after 3.0 s of audio', async () => {
    const fs = 16000;
    const ctrl = createControlledStream({
      sampleRate: fs,
      channels: 2,
      capacityFrames: 19200,
      epoch: 1,
    });
    ctrl.resolveReady();
    fbMock.audio.subscribeStream.mockReturnValue(ctrl.stream);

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

    const flushFrame = (nowMs: number) => {
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of pending) cb(nowMs);
    };

    try {
      const { unmount } = render(
        <SpectrumAnalyzer trackPath="C:\\Music\\Tone16.flac" sampleRate={fs} isPlaying={true} />,
      );

      // Wait for pcmStream.ready microtask
      await act(async () => {
        await Promise.resolve();
      });

      // Push 3.0 s of 1 kHz stereo sine in 0.5 s chunks (6 chunks * 8000 frames)
      const chunkFrames = 8000;
      const sine = new Float32Array(chunkFrames);
      for (let i = 0; i < chunkFrames; i++) {
        sine[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / fs);
      }

      for (let c = 0; c < 6; c++) {
        ctrl.setNextChunk({
          planes: [sine, sine],
          frames: chunkFrames,
          dropped: 0,
          hostTimeMs: (c + 1) * 500,
          segments: [],
        });
        act(() => {
          flushFrame((c + 1) * 300);
        });
      }

      // After 3.0 s, short-term warm-up tag (< 3 s) is cleared
      expect(screen.queryByText(/< 3 s/)).not.toBeInTheDocument();

      // Now inject a chunk with dropped > 0 followed by silence: discontinuity resets meters back to warming (< 3 s)
      const silence = new Float32Array(1600);
      ctrl.setNextChunk({
        planes: [silence, silence],
        frames: 1600,
        dropped: 2048,
        hostTimeMs: 4000,
        segments: [],
      });
      act(() => {
        flushFrame(3000);
      });

      expect(screen.getAllByText(/< 3 s/).length).toBeGreaterThan(0);

      unmount();
      expect(ctrl.stream.unsubscribe).toHaveBeenCalledTimes(1);
      expect(ctrl.offFormat).toHaveBeenCalledTimes(1);
      expect(ctrl.offEnded).toHaveBeenCalledTimes(1);
    } finally {
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
    }
  });

  it('falls back honestly to Post-RG subscribeSpectrum and hides PCM meters when subscribeStream does not exist on host', () => {
    const originalSubscribeStream = fbMock.audio.subscribeStream;
    const stopFallback = createDefaultSpectrumSub({ output: 'bins' });
    fbMock.audio.subscribeSpectrum.mockReturnValue(stopFallback);
    try {
      Object.defineProperty(fbMock.audio, 'subscribeStream', {
        value: undefined,
        configurable: true,
        writable: true,
      });

      const { unmount } = render(
        <SpectrumAnalyzer
          trackPath="C:\\Music\\LegacyHost.flac"
          sampleRate={44100}
          isPlaying={true}
        />,
      );

      expect(fbMock.audio.subscribeSpectrum).toHaveBeenCalledTimes(1);
      expect(screen.getByText(FALLBACK_TAP_LABEL)).toBeInTheDocument();
      // PCM meters must be hidden (never shown frozen or fabricated)
      expect(screen.queryByText('Momentary Loudness')).not.toBeInTheDocument();
      expect(screen.queryByText('Short-Term (3 s)')).not.toBeInTheDocument();
      expect(screen.queryByText(/True Peak/)).not.toBeInTheDocument();
      expect(screen.queryByText('PSR (3 s)')).not.toBeInTheDocument();
      // Bandwidth / Nyquist ledger row remains visible
      expect(screen.getByText('Bandwidth')).toBeInTheDocument();
      expect(screen.getByText('Nyquist 22.1 kHz')).toBeInTheDocument();
      unmount();
      expect(stopFallback).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(fbMock.audio, 'subscribeStream', {
        value: originalSubscribeStream,
        configurable: true,
        writable: true,
      });
    }
  });

  it('computes 0 dBFS calibrated Blackman-Harris FFT in LiveSpectrumFft with exact Nyquist and discontinuity reset', () => {
    const fft = new LiveSpectrumFft(SPECTRUM_NUM_COLS);
    const fs = 32000;
    const len = 4096;
    const sine = new Float32Array(len);
    const freqHz = 1000;
    for (let i = 0; i < len; i++) {
      sine[i] = Math.sin((2 * Math.PI * freqHz * i) / fs);
    }

    const smooth = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);
    const peak = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);
    const raw = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);

    expect(fft.pushPlanes([sine, sine], fs)).toBe(true);
    expect(fft.currentNyquist).toBe(16000);
    const ceil = fft.computeInto(smooth, peak, raw);
    expect(ceil).not.toBeNull();

    // Find column corresponding to 1 kHz on log scale [20..16000]
    const logMin = Math.log10(20);
    const logSpan = Math.log10(16000) - logMin;
    const col1k = Math.round(((Math.log10(freqHz) - logMin) / logSpan) * (SPECTRUM_NUM_COLS - 1));
    let maxNear1k = SPECTRUM_MIN_DB;
    for (let c = Math.max(0, col1k - 2); c <= Math.min(SPECTRUM_NUM_COLS - 1, col1k + 2); c++) {
      if (raw[c] > maxNear1k) maxNear1k = raw[c];
    }
    expect(maxNear1k).toBeGreaterThan(-1.5);
    expect(maxNear1k).toBeLessThanOrEqual(0.2);

    // After discontinuity, ring buffer requires fresh contiguous window before computing
    fft.handleDiscontinuity();
    expect(fft.computeInto(smooth, peak, raw)).toBeNull();

    // Multichannel 5.1 streaming in smaller chunks fills ring cleanly
    const zeros = new Float32Array(2048);
    const center = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) {
      center[i] = 0.8 * Math.sin((2 * Math.PI * 2000 * i) / fs);
    }
    expect(fft.pushPlanes([zeros, zeros, center, zeros, zeros, zeros], fs)).toBe(false);
    expect(fft.pushPlanes([zeros, zeros, center, zeros, zeros, zeros], fs)).toBe(true);
    expect(fft.computeInto(smooth, peak, raw)).not.toBeNull();
  });

  // --- Ola 2: TM-001 (kills 11.7A:M08), EM-010, EM-011, EM-107 ---
  it('[TM-001 / 11.7A:M08] calibrates -20 dBFS 1 kHz sine in LiveSpectrumFft within [-20.5, -19.5] dBFS', () => {
    const fft = new LiveSpectrumFft(SPECTRUM_NUM_COLS);
    const fs = 32000;
    const len = 4096;
    const sine = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      sine[i] = 0.1 * Math.sin((2 * Math.PI * 1000 * i) / fs); // -20.000 dBFS exact bin 128
    }

    const smooth = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);
    const peak = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);
    const raw = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);

    expect(fft.pushPlanes([sine, sine], fs)).toBe(true);
    expect(fft.computeInto(smooth, peak, raw)).not.toBeNull();

    const logMin = Math.log10(20);
    const logSpan = Math.log10(fs / 2) - logMin;
    const col1k = Math.floor(((Math.log10(1000) - logMin) / logSpan) * SPECTRUM_NUM_COLS);
    expect(raw[col1k]).toBeGreaterThanOrEqual(-20.5);
    expect(raw[col1k]).toBeLessThanOrEqual(-19.5);
  });

  it('[EM-010] exposes exact 0.000 dBFS DC and Nyquist bins and maps near-Nyquist tones cleanly into the top column of LiveSpectrumFft', () => {
    const fft = new LiveSpectrumFft(SPECTRUM_NUM_COLS);
    const fs = 32000;
    const len = 4096;

    const smooth = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);
    const peak = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);
    const raw = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);

    // 1) Constant DC 1.0 -> exact 0.000 dBFS (not +6.0206 dBFS!)
    const dc = new Float32Array(len).fill(1.0);
    expect(fft.pushPlanes([dc, dc], fs)).toBe(true);
    expect(fft.computeInto(smooth, peak, raw)).not.toBeNull();
    expect(fft.dcDb).toBeCloseTo(0.0, 3);

    // 2) Alternating Nyquist ±1.0 -> exact 0.000 dBFS at bin N/2 (exposed without out-of-range read)
    const nyq = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      nyq[i] = (i & 1) === 0 ? 1.0 : -1.0;
    }
    expect(fft.pushPlanes([nyq, nyq], fs)).toBe(true);
    expect(fft.computeInto(smooth, peak, raw)).not.toBeNull();
    expect(fft.nyquistDb).toBeCloseTo(0.0, 3);

    // 3) Near-Nyquist 0 dBFS sine (15875 Hz = exact bin 2032) maps into top column at 0.000 dBFS
    const nearNyq = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      nearNyq[i] = Math.sin((2 * Math.PI * 2032 * i) / len);
    }
    expect(fft.pushPlanes([nearNyq, nearNyq], fs)).toBe(true);
    expect(fft.computeInto(smooth, peak, raw)).not.toBeNull();
    expect(raw[SPECTRUM_NUM_COLS - 1]).toBeGreaterThan(-0.2);
    expect(raw[SPECTRUM_NUM_COLS - 1]).toBeLessThanOrEqual(0.1);
  });

  it('[EM-011 / EM-107] preserves 0 dBFS L/R in 5.1 & 7.1, excludes LFE, preserves Center level, and exposes layout assumption', () => {
    const fs = 32000;
    const len = 4096;
    const zeros = new Float32Array(len);
    const sine1k = new Float32Array(len);
    const sine2kCenter = new Float32Array(len);
    const sine60Lfe = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      sine1k[i] = Math.sin((2 * Math.PI * 1000 * i) / fs);
      sine2kCenter[i] = 0.8 * Math.sin((2 * Math.PI * 2000 * i) / fs); // -1.938 dBFS
      sine60Lfe[i] = Math.sin((2 * Math.PI * 60 * i) / fs);
    }

    const logMin = Math.log10(20);
    const logSpan = Math.log10(fs / 2) - logMin;
    const col1k = Math.floor(((Math.log10(1000) - logMin) / logSpan) * SPECTRUM_NUM_COLS);
    const col2k = Math.floor(((Math.log10(2000) - logMin) / logSpan) * SPECTRUM_NUM_COLS);

    const measureRaw = (planes: Float32Array[]) => {
      const fft = new LiveSpectrumFft(SPECTRUM_NUM_COLS);
      const smooth = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);
      const peak = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);
      const raw = new Float32Array(SPECTRUM_NUM_COLS).fill(SPECTRUM_MIN_DB);
      expect(fft.pushPlanes(planes, fs)).toBe(true);
      expect(fft.computeInto(smooth, peak, raw)).not.toBeNull();
      return { fft, raw };
    };

    // 1) 5.1 L/R at 1 kHz 0 dBFS -> near 0 dBFS (no 2/6 attenuation!)
    const res51Lr = measureRaw([sine1k, sine1k, zeros, zeros, zeros, zeros]);
    expect(res51Lr.raw[col1k]).toBeGreaterThan(-0.5);
    expect(res51Lr.raw[col1k]).toBeLessThanOrEqual(0.2);

    // 2) 7.1 L/R at 1 kHz 0 dBFS -> near 0 dBFS (no 2/8 attenuation!)
    const res71Lr = measureRaw([sine1k, sine1k, zeros, zeros, zeros, zeros, zeros, zeros]);
    expect(res71Lr.raw[col1k]).toBeGreaterThan(-0.5);
    expect(res71Lr.raw[col1k]).toBeLessThanOrEqual(0.2);

    // 3) 5.1 LFE-only (60 Hz 0 dBFS) -> excluded at silence floor (<= -100 dBFS)
    const res51Lfe = measureRaw([zeros, zeros, zeros, sine60Lfe, zeros, zeros]);
    let maxLfeDb = SPECTRUM_MIN_DB;
    for (let c = 0; c < res51Lfe.raw.length; c++) {
      if (res51Lfe.raw[c] > maxLfeDb) maxLfeDb = res51Lfe.raw[c];
    }
    expect(maxLfeDb).toBeLessThanOrEqual(-100);

    // 4) 5.1 Center-only (2 kHz, amp = 0.8 = -1.94 dBFS) -> reflects true level without 2/6 penalty
    const res51Center = measureRaw([zeros, zeros, sine2kCenter, zeros, zeros, zeros]);
    expect(res51Center.raw[col2k]).toBeGreaterThan(-2.5);
    expect(res51Center.raw[col2k]).toBeLessThan(-1.5);

    // 5) EM-107: LiveSpectrumFft exposes BS.1770-4 channelLayoutAssumption for 4ch and 5ch
    const res4ch = measureRaw([sine1k, sine1k, zeros, zeros]);
    expect(res4ch.fft.channelLayoutAssumption).toMatch(/4\.0 Quad.*dwChannelMask/i);

    const res5ch = measureRaw([sine1k, sine1k, zeros, zeros, zeros]);
    expect(res5ch.fft.channelLayoutAssumption).toMatch(/5\.0.*dwChannelMask/i);
    expect(res51Lr.fft.channelLayoutAssumption).toBeNull();
  });

  // --- Ola 3B: TM-034 (kills 11.7D:M08) ---
  it('[TM-034] falls back to subscribeSpectrum and unsubscribes PCM stream on stream.ready NOT_SUPPORTED', async () => {
    const notSupportedStream: MockPcmStream = {
      subscriptionId: 'pcm-ns',
      ready: Promise.resolve({
        ok: false as const,
        code: 'NOT_SUPPORTED',
        error: 'unsupported',
      }),
      format: null,
      ended: false,
      onFormat: vi.fn(() => () => {}),
      onEnded: vi.fn(() => () => {}),
      read: vi.fn(() => null),
      unsubscribe: vi.fn(),
    };
    const fbSub = createDefaultSpectrumSub({ output: 'bins' });
    fbMock.audio.subscribeStream.mockReturnValueOnce(notSupportedStream);
    fbMock.audio.subscribeSpectrum.mockReturnValueOnce(fbSub);

    const { unmount } = render(
      <SpectrumAnalyzer trackPath="C:\\Music\\NoPcm.flac" sampleRate={44100} isPlaying={true} />,
    );
    await act(async () => {
      await notSupportedStream.ready;
      await Promise.resolve();
    });
    expect(notSupportedStream.unsubscribe).toHaveBeenCalledTimes(1);
    expect(fbMock.audio.subscribeSpectrum).toHaveBeenCalledTimes(1);
    unmount();
    expect(fbSub).toHaveBeenCalledTimes(1);
  });

  // --- Ola 3B: EM-119 ---
  it('[EM-119] logs diag with code and error when stream.ready resolves ok: false', async () => {
    const opFailStream: MockPcmStream = {
      subscriptionId: 'pcm-fail',
      ready: Promise.resolve({
        ok: false as const,
        code: 'OPERATION_FAILED',
        error: 'max streams reached',
      }),
      format: null,
      ended: false,
      onFormat: vi.fn(() => () => {}),
      onEnded: vi.fn(() => () => {}),
      read: vi.fn(() => null),
      unsubscribe: vi.fn(),
    };
    fbMock.audio.subscribeStream.mockReturnValueOnce(opFailStream);
    const { unmount } = render(
      <SpectrumAnalyzer trackPath="C:\\Music\\OpFail.flac" sampleRate={44100} isPlaying={true} />,
    );
    await act(async () => {
      await opFailStream.ready;
      await Promise.resolve();
    });
    expect(opFailStream.unsubscribe).toHaveBeenCalledTimes(1);
    expect(
      getDiagEntries().some(
        (e) =>
          e.scope === 'audio-console' &&
          (e.detail ?? '').includes('OPERATION_FAILED') &&
          (e.detail ?? '').includes('max streams reached'),
      ),
    ).toBe(true);
    unmount();
  });

  // --- Ola 3B: EM-069 ---
  it('[EM-069] stops fallback subscription and logs diag when sub.ready fails or returns wrong output', async () => {
    const originalSubscribeStream = fbMock.audio.subscribeStream;
    const failedSub = Object.assign(vi.fn(), {
      ready: Promise.resolve({
        ok: false as const,
        code: 'OPERATION_FAILED',
        error: 'spectrum limit',
      }),
    });
    const wrongOutputSub = Object.assign(vi.fn(), {
      ready: Promise.resolve({
        ok: true as const,
        subscriptionId: 'spec-bands',
        fftSize: 8192,
        bands: 48,
        fps: 30,
        scale: 'db' as const,
        output: 'bands' as const,
        channels: 'mix' as const,
        backgroundThrottle: true,
        minFrequency: 20,
        maxFrequency: null,
        streamReady: true,
      }),
    });
    try {
      Object.defineProperty(fbMock.audio, 'subscribeStream', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      fbMock.audio.subscribeSpectrum.mockReturnValueOnce(failedSub);
      const { unmount: unmount3 } = render(
        <SpectrumAnalyzer trackPath="C:\\Music\\FbFail.flac" sampleRate={44100} isPlaying={true} />,
      );
      await act(async () => {
        await failedSub.ready;
        await Promise.resolve();
      });
      expect(failedSub).toHaveBeenCalledTimes(1);
      expect(
        getDiagEntries().some(
          (e) =>
            e.scope === 'audio-console' &&
            (e.detail ?? '').includes('OPERATION_FAILED') &&
            (e.detail ?? '').includes('spectrum limit'),
        ),
      ).toBe(true);
      expect(screen.getByText('FFT spectrum unavailable on current host')).toBeInTheDocument();
      unmount3();

      clearDiagLog();
      fbMock.audio.subscribeSpectrum.mockReturnValueOnce(wrongOutputSub);
      const { unmount: unmount4 } = render(
        <SpectrumAnalyzer
          trackPath="C:\\Music\\FbWrongOut.flac"
          sampleRate={44100}
          isPlaying={true}
        />,
      );
      await act(async () => {
        await wrongOutputSub.ready;
        await Promise.resolve();
      });
      expect(wrongOutputSub).toHaveBeenCalledTimes(1);
      expect(
        getDiagEntries().some(
          (e) => e.scope === 'audio-console' && (e.detail ?? '').includes('bands'),
        ),
      ).toBe(true);
      unmount4();
    } finally {
      Object.defineProperty(fbMock.audio, 'subscribeStream', {
        value: originalSubscribeStream,
        configurable: true,
        writable: true,
      });
    }
  });

  // --- Ola 3B: EM-070 (drain backlog on trackPath change) ---
  it('[EM-070] drains residual pcmStream backlog on trackPath change before next rAF', () => {
    const ctrl = createControlledStream({
      sampleRate: 48000,
      channels: 2,
      capacityFrames: 16384,
      epoch: 1,
    });
    fbMock.audio.subscribeStream.mockReturnValue(ctrl.stream);
    const stale = new Float32Array(256).fill(0.95);
    ctrl.setNextChunk({
      planes: [stale, stale],
      frames: 256,
      dropped: 0,
      hostTimeMs: 100,
      segments: [],
    });

    const { rerender, unmount } = render(
      <SpectrumAnalyzer trackPath="C:\\Music\\A.flac" sampleRate={48000} isPlaying={false} />,
    );
    expect(ctrl.stream.read).not.toHaveBeenCalled();

    rerender(
      <SpectrumAnalyzer trackPath="C:\\Music\\B.flac" sampleRate={48000} isPlaying={false} />,
    );
    // Changing trackPath must drain the stale chunk left in the ring buffer immediately
    expect(ctrl.stream.read).toHaveBeenCalled();

    // Changing only trackSubsong on a .cue track also drains backlog and resets state
    vi.mocked(ctrl.stream.read).mockClear();
    ctrl.setNextChunk({
      planes: [stale, stale],
      frames: 256,
      dropped: 0,
      hostTimeMs: 200,
      segments: [],
    });
    rerender(
      <SpectrumAnalyzer
        trackPath="C:\\Music\\Album.cue"
        trackSubsong={1}
        sampleRate={48000}
        isPlaying={false}
      />,
    );
    vi.mocked(ctrl.stream.read).mockClear();
    ctrl.setNextChunk({
      planes: [stale, stale],
      frames: 256,
      dropped: 0,
      hostTimeMs: 300,
      segments: [],
    });
    rerender(
      <SpectrumAnalyzer
        trackPath="C:\\Music\\Album.cue"
        trackSubsong={2}
        sampleRate={48000}
        isPlaying={false}
      />,
    );
    expect(ctrl.stream.read).toHaveBeenCalled();

    // Idempotency: path already ending with |subsong:2 does not re-drain on redundant trackSubsong={2}
    rerender(
      <SpectrumAnalyzer
        trackPath="C:\\Music\\Album.cue|subsong:2"
        trackSubsong={2}
        sampleRate={48000}
        isPlaying={false}
      />,
    );
    vi.mocked(ctrl.stream.read).mockClear();
    rerender(
      <SpectrumAnalyzer
        trackPath="C:\\Music\\Album.cue|subsong:2"
        trackSubsong={2}
        sampleRate={48000}
        isPlaying={false}
      />,
    );
    expect(ctrl.stream.read).not.toHaveBeenCalled();
    unmount();
  });

  // --- Ola 3B: EM-118 (no continuous rAF loop in spectrum-fallback mode) ---
  it('[EM-118] does not run a continuous rAF polling loop in spectrum-fallback mode', () => {
    const originalSubscribeStream = fbMock.audio.subscribeStream;
    let capturedCb: ((frame: SpectrumBinsFrame) => void) | null = null;
    const fbSub = createDefaultSpectrumSub({ output: 'bins' });
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    try {
      Object.defineProperty(fbMock.audio, 'subscribeStream', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      fbMock.audio.subscribeSpectrum.mockImplementation((cb) => {
        capturedCb = cb as (frame: SpectrumBinsFrame) => void;
        return fbSub;
      });

      const { unmount } = render(
        <SpectrumAnalyzer
          trackPath="C:\\Music\\FallbackNoRaf.flac"
          sampleRate={48000}
          isPlaying={true}
        />,
      );

      act(() => {
        capturedCb?.({
          event: 'audio:spectrum',
          subscriptionId: 'spec-1',
          output: 'bins',
          channels: 'mix',
          scale: 'db',
          state: 'playing',
          sampleRate: 48000,
          fftSize: 8192,
          firstBin: 0,
          spectrum: new Array(256).fill(-30),
        } as unknown as SpectrumBinsFrame);
      });

      expect(rafSpy).not.toHaveBeenCalled();
      unmount();
    } finally {
      Object.defineProperty(fbMock.audio, 'subscribeStream', {
        value: originalSubscribeStream,
        configurable: true,
        writable: true,
      });
    }
  });

  it('[TM-035] forwards dynamic onFormat post-DSP updates and clears on onEnded (kills 11.7D:M09)', () => {
    const ctrl = createControlledStream(null);
    fbMock.audio.subscribeStream.mockReturnValue(ctrl.stream);
    const onPostDspFormatChange = vi.fn();

    render(
      <SpectrumAnalyzer
        trackPath="C:\\Music\\DynamicFormat.flac"
        sampleRate={44100}
        isPlaying={true}
        onPostDspFormatChange={onPostDspFormatChange}
      />,
    );

    act(() => {
      ctrl.emitFormat({
        sampleRate: 96000,
        channels: 2,
        capacityFrames: 16384,
        epoch: 2,
      });
    });
    expect(onPostDspFormatChange).toHaveBeenCalledWith({ sampleRate: 96000, channels: 2 });

    act(() => {
      ctrl.emitEnded();
    });
    expect(onPostDspFormatChange).toHaveBeenLastCalledWith(null);
  });

  it('[TM-059] cancels rAF when document.hidden becomes true and resumes on visibilitychange', () => {
    const ctrl = createControlledStream({
      sampleRate: 48000,
      channels: 2,
      capacityFrames: 16384,
      epoch: 1,
    });
    fbMock.audio.subscribeStream.mockReturnValue(ctrl.stream);

    const origHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hiddenVal = false;
    Object.defineProperty(document, 'hidden', {
      get: () => hiddenVal,
      configurable: true,
    });
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 42);
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    try {
      const { unmount } = render(
        <SpectrumAnalyzer
          trackPath="C:\\Music\\Visibility.flac"
          sampleRate={48000}
          isPlaying={true}
        />,
      );
      expect(rafSpy).toHaveBeenCalled();
      const callsBefore = rafSpy.mock.calls.length;

      hiddenVal = true;
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(cancelSpy).toHaveBeenCalledWith(42);

      hiddenVal = false;
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(rafSpy.mock.calls.length).toBeGreaterThan(callsBefore);
      unmount();
    } finally {
      if (origHidden) {
        Object.defineProperty(document, 'hidden', origHidden);
      } else {
        delete (document as { hidden?: boolean }).hidden;
      }
    }
  });
});
