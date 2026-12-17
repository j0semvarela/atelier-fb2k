import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import type { PlaybackSnapshot, Track } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { buildSignalPathReport, fetchAudioConsoleSnapshot } from '@/services/signalPath';

const sampleTrack: Track = {
  handle: 'C:\\Music\\Test\\01.flac',
  path: 'C:\\Music\\Test\\01.flac',
  absolutePath: 'C:\\Music\\Test\\01.flac',
  subsong: 0,
  title: 'Take Five',
  artist: 'Dave Brubeck',
  artists: ['Dave Brubeck'],
  album: 'Time Out',
  albumArtist: 'Dave Brubeck',
  albumArtists: ['Dave Brubeck'],
  genre: 'Jazz',
  date: '1959',
  trackNumber: 1,
  discNumber: 1,
  duration: 324,
  fileSize: 80_000_000,
  bitrate: 2900,
  sampleRate: 96000,
  channels: 2,
  codec: 'FLAC',
  rating: 5,
};

const sampleOutput: OutputDeviceState = {
  devices: [],
  currentOutputName: 'Topping E30 II',
  currentOutputModule: 'WASAPI (exclusive)',
  currentDeviceName: 'Topping E30 II',
  bitDepth: 24,
  bufferLength: 250,
  useDither: false,
  useFades: false,
};

function makePlayback(overrides: Partial<PlaybackSnapshot> = {}): PlaybackSnapshot {
  return {
    state: 'playing',
    track: sampleTrack,
    position: 12,
    duration: 324,
    volume: 100,
    volumeDb: 0,
    isMuted: false,
    order: 'default',
    stopAfterCurrent: false,
    tech: {
      codec: 'FLAC',
      bitDepth: 24,
      sampleRate: 96000,
      bitrate: 2900,
      channels: 2,
      encoding: 'lossless',
      profile: '',
    },
    ...overrides,
  };
}

describe('fetchAudioConsoleSnapshot & pure buildSignalPathReport', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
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
      makePlayback({ order: 'default' }),
      sampleOutput,
      hostData,
    );
    expect(linearReport.stages.find((s) => s.id === 'replaygain')?.badge).toBe('-3.50 dB');

    // Shuffle playback -> Track gain (-6.00 dB)
    const shuffleReport = buildSignalPathReport(
      makePlayback({ order: 'shuffle-tracks' }),
      sampleOutput,
      hostData,
    );
    expect(shuffleReport.stages.find((s) => s.id === 'replaygain')?.badge).toBe('-6.00 dB');

    // Volume drag + mute updates volume stage immediately
    const mutedReport = buildSignalPathReport(
      makePlayback({ volume: 0, volumeDb: -100, isMuted: true }),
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
    const resampled = buildSignalPathReport(makePlayback(), sampleOutput, hostData, undefined, {
      sampleRate: 192000,
      channels: 2,
    });
    expect(
      resampled.telemetryChips.some((c) => c.label === 'Resampled 96 kHz → 192 kHz' && c.warn),
    ).toBe(true);
    expect(fbMock.dsp.getChain).not.toHaveBeenCalled();
  });
});
