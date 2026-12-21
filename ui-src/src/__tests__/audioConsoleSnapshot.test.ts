import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { buildSignalPathReport, fetchAudioConsoleSnapshot } from '@/services/signalPath';

const sampleTrack = makeTrack({
  handle: 'C:\\Music\\Test\\01.flac',
  path: 'C:\\Music\\Test\\01.flac',
  absolutePath: 'C:\\Music\\Test\\01.flac',
  title: 'Take Five',
  artist: 'Dave Brubeck',
  artists: ['Dave Brubeck'],
  album: 'Time Out',
  albumArtist: 'Dave Brubeck',
  albumArtists: ['Dave Brubeck'],
  date: '1959',
  duration: 324,
  fileSize: 80_000_000,
  bitrate: 2900,
  rating: 5,
});

const sampleOutput = makeOutput({ bufferLength: 250 });

function makeSamplePlayback(overrides: Parameters<typeof makePlayback>[0] = {}) {
  return makePlayback({ track: sampleTrack, position: 12, duration: 324, ...overrides });
}

describe('fetchAudioConsoleSnapshot & pure buildSignalPathReport', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearDiagLog();
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputName: 'WASAPI (exclusive)',
      deviceName: 'Topping E30 II',
      bitDepth: 24,
      bufferLength: 250,
      useDither: false,
      useFades: false,
    });
    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: 'Pure',
      activePresetIndex: 0,
      dsps: [],
    });
    fbMock.dsp.getPresets.mockResolvedValue({
      success: true,
      presets: [{ index: 0, name: 'Pure', active: true }],
    });
    fbMock.dsp.getAvailable.mockResolvedValue({
      success: true,
      dsps: [{ guid: '{eq}', name: 'Equalizer', hasConfig: true }],
    });
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'auto',
      processingMode: 'gain_and_peak',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValue({
      success: true,
      results: [
        {
          path: sampleTrack.path,
          success: true,
          hasReplayGain: true,
          trackGainRaw: -6.0,
          albumGainRaw: -3.5,
          trackPeakRaw: 0.92,
          albumPeakRaw: 0.95,
          trackPeak: '0.920000',
          albumGain: '-3.50 dB',
        },
      ],
    });
    fbMock.titleformat.eval.mockResolvedValue({ success: true, result: '14' });
  });

  afterEach(() => {
    clearDiagLog();
  });

  it('fetches Signal Path + Engine in a single deduplicated IPC batch (no duplicate dsp/RG calls)', async () => {
    const snap = await fetchAudioConsoleSnapshot(sampleTrack, sampleOutput, false);

    expect(fbMock.config.getOutputConfig).toHaveBeenCalledTimes(1);
    expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(1);
    expect(fbMock.dsp.getPresets).toHaveBeenCalledTimes(1);
    expect(fbMock.replaygain.getSettings).toHaveBeenCalledTimes(1);
    expect(fbMock.replaygain.get).toHaveBeenCalledTimes(1);
    expect(fbMock.titleformat.eval).toHaveBeenCalledTimes(1);
    expect(fbMock.dsp.getAvailable).not.toHaveBeenCalled();

    expect(snap.engine.presets).toHaveLength(1);
    expect(snap.engine.activePreset).toBe('Pure');
    expect(snap.hostData.dynamicRange).toBe('DR14');
    expect(snap.hostData.rgSourceMode).toBe('auto');

    // Requesting available DSPs fetches them cleanly
    const withAvail = await fetchAudioConsoleSnapshot(sampleTrack, sampleOutput, true);
    expect(fbMock.dsp.getAvailable).toHaveBeenCalledTimes(1);
    expect(withAvail.engine.availableDsps).toHaveLength(1);
  });

  it('recomputes volume, mute, and auto ReplayGain mode synchronously with 0 IPC calls', async () => {
    const { hostData } = await fetchAudioConsoleSnapshot(sampleTrack, sampleOutput, false);
    vi.clearAllMocks();

    // Linear playback -> Album gain (-3.50 dB)
    const linearReport = buildSignalPathReport(
      makeSamplePlayback({ order: 'default' }),
      sampleOutput,
      hostData,
    );
    expect(linearReport.stages.find((s) => s.id === 'replaygain')?.badge).toBe('-3.50 dB');

    // Shuffle playback -> Track gain (-6.00 dB)
    const shuffleReport = buildSignalPathReport(
      makeSamplePlayback({ order: 'shuffle-tracks' }),
      sampleOutput,
      hostData,
    );
    expect(shuffleReport.stages.find((s) => s.id === 'replaygain')?.badge).toBe('-6.00 dB');

    // Volume drag + mute updates volume stage immediately
    const mutedReport = buildSignalPathReport(
      makeSamplePlayback({ volume: 0, volumeDb: -100, isMuted: true }),
      sampleOutput,
      hostData,
    );
    expect(mutedReport.stages.find((s) => s.id === 'volume')?.badge).toBe('Muted');

    // Zero host IPC calls during all 3 live state recomputations
    expect(fbMock.config.getOutputConfig).not.toHaveBeenCalled();
    expect(fbMock.dsp.getChain).not.toHaveBeenCalled();
    expect(fbMock.replaygain.getSettings).not.toHaveBeenCalled();
  });

  it('captures outputId and evaluates postDspFormat synchronously without extra IPC', async () => {
    fbMock.config.getOutputConfig.mockResolvedValueOnce({
      success: true,
      outputId: '{wasapi-excl-guid}',
      deviceId: '{dac-guid}',
      outputName: 'WASAPI (exclusive)',
      deviceName: 'Topping E30 II',
      bitDepth: 24,
      bufferLength: 250,
      useDither: false,
      useFades: false,
    });
    const { hostData } = await fetchAudioConsoleSnapshot(sampleTrack, sampleOutput, false);
    expect(hostData.outputId).toBe('{wasapi-excl-guid}');

    vi.clearAllMocks();
    const resampled = buildSignalPathReport(
      makeSamplePlayback(),
      sampleOutput,
      hostData,
      undefined,
      {
        sampleRate: 192000,
        channels: 2,
      },
    );
    expect(
      resampled.telemetryChips.some((c) => c.label === 'Resampled 96 kHz → 192 kHz' && c.warn),
    ).toBe(true);
    expect(fbMock.dsp.getChain).not.toHaveBeenCalled();
  });

  // --- Ola 4A: EM-006, TM-009 ---
  it('[EM-006][TM-009] records replaygain-track and output failures in failedDomains and diagLog and prevents bit-perfect', async () => {
    // 1) PERMISSION_DENIED top-level failure (LHP-12 real response shape)
    clearDiagLog();
    fbMock.replaygain.get.mockResolvedValueOnce({
      success: false,
      code: 'PERMISSION_DENIED',
      error: 'replaygain.get: path security denied for paths[0]',
    });
    const deniedSnap = await fetchAudioConsoleSnapshot(sampleTrack, sampleOutput, false);
    expect(deniedSnap.failedDomains).toContain('replaygain-track');
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to read track ReplayGain tags',
          detail: expect.stringContaining('PERMISSION_DENIED'),
        }),
      ]),
    );
    const deniedReport = buildSignalPathReport(
      makeSamplePlayback(),
      sampleOutput,
      deniedSnap.hostData,
    );
    expect(deniedReport.verdict).not.toBe('bit-perfect');

    // 2) Row-level success: false inside top-level success: true
    clearDiagLog();
    fbMock.replaygain.get.mockResolvedValueOnce({
      success: true,
      results: [{ path: sampleTrack.path, success: false, error: 'file unreadable' }],
    });
    const rowFailSnap = await fetchAudioConsoleSnapshot(sampleTrack, sampleOutput, false);
    expect(rowFailSnap.failedDomains).toContain('replaygain-track');
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to read track ReplayGain tags',
          detail: expect.stringContaining('file unreadable'),
        }),
      ]),
    );
    const rowFailReport = buildSignalPathReport(
      makeSamplePlayback(),
      sampleOutput,
      rowFailSnap.hostData,
    );
    expect(rowFailReport.verdict).not.toBe('bit-perfect');

    // 3) config.getOutputConfig failure -> output in failedDomains + not bit-perfect
    clearDiagLog();
    fbMock.config.getOutputConfig.mockResolvedValueOnce({
      success: false,
      code: 'OPERATION_FAILED',
      error: 'output config unavailable',
    });
    const outFailSnap = await fetchAudioConsoleSnapshot(sampleTrack, sampleOutput, false);
    expect(outFailSnap.failedDomains).toContain('output');
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to read output config telemetry',
        }),
      ]),
    );
    const outFailReport = buildSignalPathReport(
      makeSamplePlayback(),
      sampleOutput,
      outFailSnap.hostData,
    );
    expect(outFailReport.verdict).not.toBe('bit-perfect');
  });
});
