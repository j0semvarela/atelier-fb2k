// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PcmRingRead, PcmStreamFormat } from 'foo-webview-sdk';
import {
  mockFbSdk as fbMock,
  resetMockFbSdk,
  type MockPcmStream,
} from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { FALLBACK_TAP_LABEL, PCM_TAP_LABEL, SpectrumAnalyzer } from '@/components/SpectrumAnalyzer';
import { LiveSpectrumFft } from '@/utils/liveSpectrumFft';
import { SPECTRUM_MIN_DB, SPECTRUM_NUM_COLS } from '@/utils/analyzerMath';

function createControlledStream(initialFormat: PcmStreamFormat | null): {
  stream: MockPcmStream;
  emitFormat: (fmt: PcmStreamFormat) => void;
  setNextChunk: (chunk: PcmRingRead | null) => void;
  resolveReady: () => void;
} {
  let currentFormat = initialFormat;
  let nextChunk: PcmRingRead | null = null;
  let formatCb: ((fmt: PcmStreamFormat) => void) | null = null;
  let resolveReadyFn: ((v: { ok: true; subscriptionId: string }) => void) | null = null;

  const ready = new Promise<{ ok: true; subscriptionId: string }>((resolve) => {
    resolveReadyFn = resolve;
  });

  const stream: MockPcmStream = {
    subscriptionId: 'pcm-spec-test',
    ready,
    get format() {
      return currentFormat;
    },
    ended: false,
    onFormat: vi.fn((cb: (fmt: PcmStreamFormat) => void) => {
      formatCb = cb;
      return () => {
        if (formatCb === cb) formatCb = null;
      };
    }),
    onEnded: vi.fn(() => () => {}),
    read: vi.fn(() => {
      const out = nextChunk;
      nextChunk = null;
      return out;
    }),
    unsubscribe: vi.fn(),
  };

  return {
    stream,
    emitFormat: (fmt: PcmStreamFormat) => {
      currentFormat = fmt;
      formatCb?.(fmt);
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
    } finally {
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
    }
  });

  it('falls back honestly to Post-RG subscribeSpectrum and hides PCM meters when subscribeStream does not exist on host', () => {
    const originalSubscribeStream = fbMock.audio.subscribeStream;
    try {
      Object.defineProperty(fbMock.audio, 'subscribeStream', {
        value: undefined,
        configurable: true,
        writable: true,
      });

      render(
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
});
