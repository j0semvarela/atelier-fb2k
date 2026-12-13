import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import type { PlaybackSnapshot, Track } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import {
  classifyOutputBackend,
  deriveQuickSignalVerdict,
  fetchAudioConsoleSnapshot,
  formatBackendLabel,
  formatBackendShortBadge,
  inspectSignalPath,
  isExclusiveBackend,
} from '@/services/signalPath';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    handle: 'C:\\Music\\Test\\01 Track.flac',
    path: 'C:\\Music\\Test\\01 Track.flac',
    absolutePath: 'C:\\Music\\Test\\01 Track.flac',
    subsong: 0,
    title: 'Test Track',
    artist: 'Test Artist',
    artists: ['Test Artist'],
    album: 'Test Album',
    albumArtist: 'Test Artist',
    albumArtists: ['Test Artist'],
    genre: 'Jazz',
    date: '2024',
    trackNumber: 1,
    discNumber: 1,
    duration: 240,
    fileSize: 60_000_000,
    bitrate: 2800,
    sampleRate: 96000,
    channels: 2,
    codec: 'FLAC',
    rating: 0,
    ...overrides,
  };
}

function makePlayback(overrides: Partial<PlaybackSnapshot> = {}): PlaybackSnapshot {
  const track = overrides.track === undefined ? makeTrack() : overrides.track;
  return {
    state: 'playing',
    track,
    position: 10,
    duration: 240,
    volume: 100,
    volumeDb: 0,
    isMuted: false,
    order: 'default',
    stopAfterCurrent: false,
    tech: track
      ? {
          codec: track.codec,
          bitDepth: 24,
          sampleRate: track.sampleRate,
          bitrate: track.bitrate,
          channels: track.channels,
          encoding: 'lossless',
          profile: '',
        }
      : null,
    ...overrides,
  };
}

function makeOutput(overrides: Partial<OutputDeviceState> = {}): OutputDeviceState {
  return {
    devices: [],
    currentOutputName: 'Topping E30 II',
    currentOutputModule: 'WASAPI (exclusive)',
    currentDeviceName: 'Topping E30 II',
    bitDepth: 24,
    bufferLength: 250,
    useDither: false,
    useFades: false,
    ...overrides,
  };
}

describe('classifyOutputBackend', () => {
  it('detects WASAPI Exclusive even when tag is only in outputName module', () => {
    const kind = classifyOutputBackend('WASAPI (exclusive)', 'Speakers (Topping E30 II)');
    expect(kind).toBe('wasapi-exclusive');
    expect(isExclusiveBackend(kind)).toBe(true);
    expect(formatBackendLabel(kind)).toBe('WASAPI Exclusive');
    expect(formatBackendShortBadge(kind)).toBe('EXCL');
  });

  it('detects ASIO from module name or device label', () => {
    expect(classifyOutputBackend('ASIO', 'iFi (by AMR) HD USB Audio')).toBe('asio');
    expect(classifyOutputBackend('', 'ASIO : Topping USB Audio Device')).toBe('asio');
    expect(formatBackendShortBadge('asio')).toBe('ASIO');
  });

  it('detects Kernel Streaming', () => {
    expect(classifyOutputBackend('KS', 'USB DAC')).toBe('ks');
    expect(classifyOutputBackend('', 'Kernel Streaming : Chord Mojo')).toBe('ks');
    expect(formatBackendShortBadge('ks')).toBe('KS');
  });

  it('classifies Windows Shared Mixer accurately and resists misleading hardware brand names', () => {
    const kind = classifyOutputBackend('Default', 'Speakers (Realtek Audio)');
    expect(kind).toBe('shared');
    expect(isExclusiveBackend(kind)).toBe(false);

    // Hardware names containing "Exclusive" or "KS" must NOT trigger false Bit-Perfect verdicts
    expect(classifyOutputBackend('Default', 'Exclusive Audio DAC')).toBe('shared');
    expect(classifyOutputBackend('Default', 'KS Studio Monitor')).toBe('shared');
    expect(classifyOutputBackend('WASAPI (shared)', 'Speakers (DAC) [exclusive]')).toBe('shared');
    expect(classifyOutputBackend(undefined, 'Exclusive Audio DAC')).toBe('shared');
    expect(classifyOutputBackend(undefined, 'KS Studio Monitor')).toBe('shared');
  });
});

describe('inspectSignalPath', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
  });

  it('returns idle when no track is loaded', async () => {
    const report = await inspectSignalPath(makePlayback({ track: null, tech: null }), makeOutput());
    expect(report.verdict).toBe('idle');
    expect(report.stages).toHaveLength(0);
  });

  it('verifies Bit-Perfect on 24/96 FLAC with WASAPI Exclusive and unity volume across all 8 real stages', async () => {
    const report = await inspectSignalPath(makePlayback(), makeOutput());
    expect(report.verdict).toBe('bit-perfect');
    expect(report.verdictTitle).toBe('Bit-Perfect');
    expect(report.telemetryChips.some((c) => c.label === '24-bit Match')).toBe(true);
    expect(report.telemetryChips.some((c) => c.label === '96 kHz')).toBe(true);
    expect(report.stages.map((s) => s.icon)).toEqual([
      'source',
      'decoder',
      'replaygain',
      'dsp',
      'volume',
      'dither',
      'transport',
      'output',
    ]);
    expect(report.stages.find((s) => s.id === 'decoder')?.badge).toBe('64-bit');
    expect(report.stages.find((s) => s.id === 'dither')?.badge).toBe('24-bit');
    expect(report.stages.find((s) => s.id === 'transport')?.label).toBe('WASAPI Exclusive');
    expect(report.stages.find((s) => s.id === 'output')?.badge).toBe('Direct');
  });

  it('distinguishes lossless 16→24-bit zero-padding from bit-depth truncation', async () => {
    const pb16 = makePlayback({
      tech: {
        codec: 'FLAC',
        bitDepth: 16,
        sampleRate: 44100,
        bitrate: 920,
        channels: 2,
        encoding: 'lossless',
        profile: '',
      },
    });
    const report = await inspectSignalPath(pb16, makeOutput({ bitDepth: 24 }));
    expect(report.verdict).toBe('bit-perfect');
    const ditherStage = report.stages.find((s) => s.id === 'dither');
    expect(ditherStage?.tone).toBe('pure');
    expect(ditherStage?.subtitle).toContain('16→24-bit zero-padded');
  });

  it('flags OS Mixer Active on Windows Shared output', async () => {
    const report = await inspectSignalPath(
      makePlayback(),
      makeOutput({ currentOutputModule: 'Default', currentDeviceName: 'Speakers (USB)' }),
    );
    expect(report.verdict).toBe('os-mixer');
    expect(report.verdictTitle).toBe('OS Mixer Active');
  });

  it('flags Bit-Depth Truncated with dedicated bit-truncated verdict when 24-bit lossless outputs to 16-bit DAC', async () => {
    const report = await inspectSignalPath(makePlayback(), makeOutput({ bitDepth: 16 }));
    expect(report.verdict).toBe('bit-truncated');
    expect(report.verdictTitle).toBe('Bit-Depth Truncated');
    expect(report.telemetryChips.some((c) => c.label === '24→16-bit' && c.warn)).toBe(true);
  });

  it('marks Enhanced Signal Path when volume is attenuated or dither/fades are active', async () => {
    const atten = await inspectSignalPath(
      makePlayback({ volume: 82, volumeDb: -6.5 }),
      makeOutput(),
    );
    expect(atten.verdict).toBe('enhanced');

    const faded = await inspectSignalPath(makePlayback(), makeOutput({ useFades: true }));
    expect(faded.verdict).toBe('enhanced');
    expect(faded.verdictSubtitle).toContain('Output Fades');
  });

  it('handles native 1-bit DSD64 on ASIO cleanly without bit truncation warning', async () => {
    const dsdTrack = makeTrack({ codec: 'DSD', sampleRate: 2_822_400, bitrate: 5644 });
    const report = await inspectSignalPath(
      makePlayback({
        track: dsdTrack,
        tech: {
          codec: 'DSD',
          bitDepth: 1,
          sampleRate: 2_822_400,
          bitrate: 5644,
          channels: 2,
          encoding: 'lossless',
          profile: '',
        },
      }),
      makeOutput({ currentOutputModule: 'ASIO', currentDeviceName: 'Topping DAC', bitDepth: 32 }),
    );
    expect(report.verdict).toBe('bit-perfect');
    expect(report.telemetryChips.some((c) => c.label === '1-bit DSD')).toBe(true);
    expect(report.telemetryChips.some((c) => c.label === '2.82 MHz (DSD64)')).toBe(true);
  });

  it('reports DSD→PCM conversion honestly on Windows Shared Mixer instead of claiming native 1-bit DSD', async () => {
    const dsdTrack = makeTrack({ codec: 'DSD', sampleRate: 2_822_400, bitrate: 5644 });
    const report = await inspectSignalPath(
      makePlayback({
        track: dsdTrack,
        tech: {
          codec: 'DSD',
          bitDepth: 1,
          sampleRate: 2_822_400,
          bitrate: 5644,
          channels: 2,
          encoding: 'lossless',
          profile: '',
        },
      }),
      makeOutput({
        currentOutputModule: 'Default',
        currentDeviceName: 'Speakers (Realtek Audio)',
        bitDepth: 24,
      }),
    );

    expect(report.verdict).toBe('os-mixer');
    expect(report.telemetryChips.some((c) => c.label === 'DSD→PCM' && c.warn)).toBe(true);
    const decoder = report.stages.find((s) => s.id === 'decoder');
    expect(decoder?.badge).toBe('DSD→PCM');
    expect(decoder?.subtitle).toContain('Windows Shared Mixer converts DSD to PCM');
    expect(report.stages.find((s) => s.id === 'dither')?.badge).toBe('24-bit');
  });

  it('reports DSD→PCM conversion when DSP chain is active or SACD outputs PCM rate on ASIO', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputName: 'ASIO',
      deviceName: 'Topping DAC',
      bitDepth: 32,
      bufferLength: 250,
      useDither: false,
      useFades: false,
    });
    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: '',
      dsps: [{ index: 0, guid: '{eq}', name: 'Equalizer' }],
    });

    const dsdTrack = makeTrack({ codec: 'DSD', sampleRate: 2_822_400, bitrate: 5644 });
    const withDsp = await inspectSignalPath(
      makePlayback({
        track: dsdTrack,
        tech: {
          codec: 'DSD',
          bitDepth: 1,
          sampleRate: 2_822_400,
          bitrate: 5644,
          channels: 2,
          encoding: 'lossless',
          profile: '',
        },
      }),
      makeOutput({ currentOutputModule: 'ASIO', currentDeviceName: 'Topping DAC', bitDepth: 32 }),
    );
    expect(withDsp.verdict).toBe('enhanced');
    expect(withDsp.stages.find((s) => s.id === 'decoder')?.badge).toBe('DSD→PCM');
    expect(withDsp.stages.find((s) => s.id === 'decoder')?.subtitle).toContain('DSP chain');

    // No DSP, but SACD decoder outputting 176.4 kHz PCM
    fbMock.dsp.getChain.mockResolvedValue({ success: true, activePreset: '', dsps: [] });
    const pcmOut = await inspectSignalPath(
      makePlayback({
        track: makeTrack({ codec: 'DSD', sampleRate: 176400, bitrate: 5644 }),
        tech: {
          codec: 'DSD',
          bitDepth: 1,
          sampleRate: 176400,
          bitrate: 5644,
          channels: 2,
          encoding: 'lossless',
          profile: '',
        },
      }),
      makeOutput({ currentOutputModule: 'ASIO', currentDeviceName: 'Topping DAC', bitDepth: 32 }),
    );
    expect(pcmOut.verdict).toBe('enhanced');
    expect(pcmOut.stages.find((s) => s.id === 'decoder')?.subtitle).toContain(
      'SACD decoder outputting PCM',
    );
  });

  it('reports DoP on WASAPI Exclusive DSD and honest DSD→PCM when volume, ReplayGain, or fades alter DSD', async () => {
    const dsdTrack = makeTrack({ codec: 'DSD', sampleRate: 2_822_400, bitrate: 5644 });
    const dsdTech = {
      codec: 'DSD',
      bitDepth: 1,
      sampleRate: 2_822_400,
      bitrate: 5644,
      channels: 2,
      encoding: 'lossless',
      profile: '',
    };

    // 1) WASAPI Exclusive + unity volume + no RG/DSP/fades -> honest DoP container
    const dopReport = await inspectSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech }),
      makeOutput({ currentOutputModule: 'WASAPI (exclusive)', bitDepth: 24 }),
    );
    expect(dopReport.verdict).toBe('bit-perfect');
    expect(dopReport.telemetryChips.some((c) => c.label === 'DSD DoP')).toBe(true);
    expect(dopReport.stages.find((s) => s.id === 'decoder')?.badge).toBe('DSD DoP');
    expect(dopReport.stages.find((s) => s.id === 'dither')?.badge).toBe('DoP');

    // 2) ASIO DSD with attenuated software volume -> honest DSD→PCM (NOT native 1-bit!)
    const attenDsd = await inspectSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech, volume: 78, volumeDb: -5.4 }),
      makeOutput({ currentOutputModule: 'ASIO', currentDeviceName: 'Topping DAC', bitDepth: 32 }),
    );
    expect(attenDsd.verdict).toBe('enhanced');
    expect(attenDsd.stages.find((s) => s.id === 'decoder')?.badge).toBe('DSD→PCM');
    expect(attenDsd.stages.find((s) => s.id === 'decoder')?.subtitle).toContain('software volume');
    expect(attenDsd.stages.find((s) => s.id === 'dither')?.badge).toBe('32-bit');

    // 3) ASIO DSD with Output Fades -> honest DSD→PCM
    const fadedDsd = await inspectSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech }),
      makeOutput({
        currentOutputModule: 'ASIO',
        currentDeviceName: 'Topping DAC',
        bitDepth: 32,
        useFades: true,
      }),
    );
    expect(fadedDsd.verdict).toBe('enhanced');
    expect(fadedDsd.stages.find((s) => s.id === 'decoder')?.badge).toBe('DSD→PCM');
    expect(fadedDsd.stages.find((s) => s.id === 'decoder')?.subtitle).toContain('output fades');

    // 4) ASIO DSD with active ReplayGain -> honest DSD→PCM
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputName: 'ASIO',
      deviceName: 'Topping DAC',
      bitDepth: 32,
      bufferLength: 250,
      useDither: false,
      useFades: false,
    });
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'track',
      processingMode: 'gain',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValue({
      success: true,
      results: [
        {
          path: dsdTrack.path,
          success: true,
          hasReplayGain: true,
          trackGainRaw: -4.2,
          trackPeakRaw: 0.9,
        },
      ],
    });
    const rgDsd = await inspectSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech }),
      makeOutput({ currentOutputModule: 'ASIO', currentDeviceName: 'Topping DAC', bitDepth: 32 }),
    );
    expect(rgDsd.verdict).toBe('enhanced');
    expect(rgDsd.stages.find((s) => s.id === 'decoder')?.badge).toBe('DSD→PCM');
    expect(rgDsd.stages.find((s) => s.id === 'decoder')?.subtitle).toContain('ReplayGain');
  });

  it('keeps native 1-bit DSD and DoP Bit-Perfect when PCM dither is enabled, while still flagging dither on DSD→PCM', async () => {
    const dsdTrack = makeTrack({ codec: 'DSD', sampleRate: 2_822_400, bitrate: 5644 });
    const dsdTech = {
      codec: 'DSD',
      bitDepth: 1,
      sampleRate: 2_822_400,
      bitrate: 5644,
      channels: 2,
      encoding: 'lossless',
      profile: '',
    };

    // 1) Native ASIO DSD64 with PCM dither enabled -> dither is bypassed, verdict stays bit-perfect
    const asioOut = makeOutput({
      currentOutputModule: 'ASIO',
      currentDeviceName: 'Topping DAC',
      bitDepth: 32,
      useDither: true,
    });
    const asioDsd = await inspectSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech }),
      asioOut,
    );
    expect(asioDsd.verdict).toBe('bit-perfect');
    expect(asioDsd.stages.find((s) => s.id === 'dither')?.tone).toBe('pure');
    expect(asioDsd.stages.find((s) => s.id === 'dither')?.subtitle).toContain('Dither bypassed');
    expect(
      deriveQuickSignalVerdict(makePlayback({ track: dsdTrack, tech: dsdTech }), asioOut),
    ).toBe('bit-perfect');

    // 2) WASAPI Exclusive DoP with PCM dither enabled -> dither is bypassed, verdict stays bit-perfect
    const dopOut = makeOutput({
      currentOutputModule: 'WASAPI (exclusive)',
      bitDepth: 24,
      useDither: true,
    });
    const dopDsd = await inspectSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech }),
      dopOut,
    );
    expect(dopDsd.verdict).toBe('bit-perfect');
    expect(dopDsd.stages.find((s) => s.id === 'dither')?.badge).toBe('DoP');
    expect(dopDsd.stages.find((s) => s.id === 'dither')?.subtitle).toContain('Dither bypassed');
    expect(deriveQuickSignalVerdict(makePlayback({ track: dsdTrack, tech: dsdTech }), dopOut)).toBe(
      'bit-perfect',
    );

    // 3) DSD converted to PCM (attenuated volume or PCM-rate SACD output) with dither -> enhanced + Dither
    const attenDsd = await inspectSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech, volume: 80, volumeDb: -4.8 }),
      asioOut,
    );
    expect(attenDsd.verdict).toBe('enhanced');
    expect(attenDsd.verdictSubtitle).toContain('Dither');
    expect(attenDsd.stages.find((s) => s.id === 'dither')?.tone).toBe('enhanced');

    const pcmRateDsd = makePlayback({
      track: makeTrack({ codec: 'DSD', sampleRate: 176400, bitrate: 5644 }),
      tech: { ...dsdTech, sampleRate: 176400 },
    });
    const pcmRateReport = await inspectSignalPath(pcmRateDsd, asioOut);
    expect(pcmRateReport.verdict).toBe('enhanced');
    expect(pcmRateReport.verdictSubtitle).toContain('Dither');
    expect(deriveQuickSignalVerdict(pcmRateDsd, asioOut)).toBe('enhanced');
  });

  it('derives synchronous quick verdicts accurately including bit-truncated and lossy', () => {
    expect(deriveQuickSignalVerdict(makePlayback({ track: null, tech: null }), makeOutput())).toBe(
      'idle',
    );
    expect(
      deriveQuickSignalVerdict(
        makePlayback({ track: makeTrack({ codec: 'MP3' }), tech: null }),
        makeOutput(),
      ),
    ).toBe('lossy');
    expect(
      deriveQuickSignalVerdict(makePlayback(), makeOutput({ currentOutputModule: 'Default' })),
    ).toBe('os-mixer');
    expect(deriveQuickSignalVerdict(makePlayback(), makeOutput({ bitDepth: 16 }))).toBe(
      'bit-truncated',
    );
    expect(deriveQuickSignalVerdict(makePlayback({ volume: 80, volumeDb: -5 }), makeOutput())).toBe(
      'enhanced',
    );
    expect(deriveQuickSignalVerdict(makePlayback(), makeOutput())).toBe('bit-perfect');
  });

  it('classifies MP3 as Lossy Source', async () => {
    const mp3 = makeTrack({ codec: 'MP3', sampleRate: 44100, bitrate: 320 });
    const report = await inspectSignalPath(
      makePlayback({
        track: mp3,
        tech: {
          codec: 'MP3',
          bitDepth: null,
          sampleRate: 44100,
          bitrate: 320,
          channels: 2,
          encoding: 'lossy',
          profile: 'CBR',
        },
      }),
      makeOutput(),
    );
    expect(report.verdict).toBe('lossy');
  });
});

describe('inspectSignalPath — live host IPC (ReplayGain, DSP, DR & OutputConfig)', () => {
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
  });

  it('selects Track ReplayGain in auto mode during shuffle and Album gain during linear playback', async () => {
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'auto',
      processingMode: 'gain_and_peak',
      preampWithRg: 1.5,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValue({
      success: true,
      results: [
        {
          path: 'C:\\Music\\Test\\01 Track.flac',
          success: true,
          hasReplayGain: true,
          trackGainRaw: -7.5,
          albumGainRaw: -4.5,
          trackPeakRaw: 0.98,
          albumPeakRaw: 0.99,
          trackPeak: '0.980000',
          albumGain: '-4.50 dB',
        },
      ],
    });

    const shuffled = await inspectSignalPath(
      makePlayback({ order: 'shuffle-tracks' }),
      makeOutput(),
    );
    const rgShuffle = shuffled.stages.find((s) => s.id === 'replaygain');
    expect(shuffled.verdict).toBe('enhanced');
    expect(rgShuffle?.tone).toBe('enhanced');
    expect(rgShuffle?.badge).toBe('-6.00 dB');
    expect(rgShuffle?.subtitle).toContain('Track mode active');
    expect(rgShuffle?.subtitle).toContain('Peak 0.980');

    const linear = await inspectSignalPath(makePlayback({ order: 'default' }), makeOutput());
    const rgLinear = linear.stages.find((s) => s.id === 'replaygain');
    expect(rgLinear?.badge).toBe('-3.00 dB');
    expect(rgLinear?.subtitle).toContain('Album mode active');
  });

  it('activates peak-limiter stage when processingMode is peak and rawPeak exceeds 1.0', async () => {
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'track',
      processingMode: 'peak',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValue({
      success: true,
      results: [
        {
          path: 'C:\\Music\\Test\\01 Track.flac',
          success: true,
          hasReplayGain: true,
          trackGainRaw: 0,
          trackPeakRaw: 1.08,
        },
      ],
    });

    const report = await inspectSignalPath(makePlayback(), makeOutput());
    const rgStage = report.stages.find((s) => s.id === 'replaygain');
    expect(report.verdict).toBe('enhanced');
    expect(rgStage?.badge).toBe('Limiter');
    expect(rgStage?.subtitle).toContain('Clip prevention active');
  });

  it('handles untagged tracks with unity gain and shows bypassed RG info when disabled', async () => {
    fbMock.replaygain.getSettings.mockResolvedValueOnce({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValueOnce({ success: true, results: [] });

    const untagged = await inspectSignalPath(makePlayback(), makeOutput());
    const rgUntagged = untagged.stages.find((s) => s.id === 'replaygain');
    expect(untagged.verdict).toBe('bit-perfect');
    expect(rgUntagged?.badge).toBe('0.00 dB');
    expect(rgUntagged?.subtitle).toContain('Track untagged');

    // Disabled RG on tagged track displays bypassed summary
    fbMock.replaygain.getSettings.mockResolvedValueOnce({
      success: true,
      sourceMode: 'none',
      processingMode: 'none',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValueOnce({
      success: true,
      results: [
        {
          path: 'C:\\Music\\Test\\01 Track.flac',
          success: true,
          hasReplayGain: true,
          albumGain: '-5.20 dB',
          trackPeak: '0.942000',
        },
      ],
    });

    const bypassed = await inspectSignalPath(makePlayback(), makeOutput());
    const rgBypassed = bypassed.stages.find((s) => s.id === 'replaygain');
    expect(rgBypassed?.tone).toBe('muted');
    expect(rgBypassed?.subtitle).toContain('Bypassed (Album -5.20 dB · Peak 0.942)');
  });

  it('expands multi-DSP chains, detects resamplers, and parses DR titleformat chips', async () => {
    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: 'Headphone Studio',
      dsps: [
        { index: 0, guid: '{eq}', name: 'Parametric EQ' },
        { index: 1, guid: '{sox}', name: 'Resampler (SoX)' },
      ],
    });
    fbMock.titleformat.eval.mockResolvedValue({ success: true, result: '13' });

    const report = await inspectSignalPath(makePlayback(), makeOutput());
    expect(report.verdict).toBe('enhanced');
    expect(report.telemetryChips.some((c) => c.label === 'DR13')).toBe(true);
    expect(report.telemetryChips.some((c) => c.label === 'Resampled' && c.warn)).toBe(true);

    const dspStages = report.stages.filter((s) => s.icon === 'dsp');
    expect(dspStages).toHaveLength(2);
    expect(dspStages[0].label).toBe('DSP 01 · Parametric EQ');
    expect(dspStages[0].subtitle).toBe('Preset · Headphone Studio');
    expect(dspStages[1].label).toBe('DSP 02 · Resampler (SoX)');
    expect(dspStages[1].badge).toBe('Resampling');

    // Recognizes PGGB-RT as an active resampler too
    fbMock.dsp.getChain.mockResolvedValueOnce({
      success: true,
      activePreset: '',
      dsps: [{ index: 0, guid: '{pggb}', name: 'PGGB-RT' }],
    });
    const pggbReport = await inspectSignalPath(makePlayback(), makeOutput());
    expect(pggbReport.telemetryChips.some((c) => c.label === 'Resampled' && c.warn)).toBe(true);
    expect(pggbReport.stages.find((s) => s.icon === 'dsp')?.badge).toBe('Resampling');
  });

  it('applies live getOutputConfig overrides and stays resilient when one IPC query rejects', async () => {
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputName: 'WASAPI (exclusive)',
      deviceName: 'Topping E30 II',
      bitDepth: 16,
      bufferLength: 500,
      useDither: true,
      useFades: false,
    });
    fbMock.dsp.getChain.mockRejectedValue(new Error('IPC timeout'));
    fbMock.titleformat.eval.mockResolvedValue({ success: true, result: '?' });

    const report = await inspectSignalPath(makePlayback(), makeOutput({ bitDepth: 24 }));
    expect(report.verdict).toBe('bit-truncated');
    expect(report.verdictTitle).toBe('Bit-Depth Truncated');
    expect(report.telemetryChips.some((c) => c.label === '24→16-bit' && c.warn)).toBe(true);
    expect(report.telemetryChips.some((c) => c.label.startsWith('DR'))).toBe(false);
    expect(report.stages.find((s) => s.id === 'dsp')?.badge).toBe('Unavailable');
  });

  it('requires >= 24-bit output for WASAPI Exclusive DSD DoP (16-bit -> enhanced DSD->PCM, 24/32-bit -> bit-perfect DoP)', async () => {
    const dsdTrack = makeTrack({ codec: 'DSD', sampleRate: 2_822_400, bitrate: 5644 });
    const dsdPlayback = makePlayback({
      track: dsdTrack,
      tech: {
        codec: 'DSD',
        bitDepth: 1,
        sampleRate: 2_822_400,
        bitrate: 5644,
        channels: 2,
        encoding: 'lossless',
        profile: '',
      },
    });

    // 16-bit WASAPI Exclusive cannot carry 24-bit DoP
    fbMock.config.getOutputConfig.mockResolvedValueOnce({
      success: true,
      outputName: 'WASAPI (exclusive)',
      deviceName: 'Topping E30 II',
      bitDepth: 16,
      bufferLength: 250,
      useDither: false,
      useFades: false,
    });
    const out16 = makeOutput({ currentOutputModule: 'WASAPI (exclusive)', bitDepth: 16 });
    expect(deriveQuickSignalVerdict(dsdPlayback, out16)).toBe('enhanced');

    const report16 = await inspectSignalPath(dsdPlayback, out16);
    expect(report16.verdict).toBe('enhanced');
    expect(report16.telemetryChips.some((c) => c.label === 'DSD→PCM')).toBe(true);
    expect(report16.stages.find((s) => s.id === 'decoder')?.badge).toBe('DSD→PCM');
    expect(report16.stages.find((s) => s.id === 'decoder')?.subtitle).toContain('16-bit');

    // 24-bit and 32-bit WASAPI Exclusive carry DoP Bit-Perfect
    for (const depth of [24, 32]) {
      fbMock.config.getOutputConfig.mockResolvedValueOnce({
        success: true,
        outputName: 'WASAPI (exclusive)',
        deviceName: 'Topping E30 II',
        bitDepth: depth,
        bufferLength: 250,
        useDither: false,
        useFades: false,
      });
      const outOk = makeOutput({ currentOutputModule: 'WASAPI (exclusive)', bitDepth: depth });
      expect(deriveQuickSignalVerdict(dsdPlayback, outOk)).toBe('bit-perfect');

      const reportOk = await inspectSignalPath(dsdPlayback, outOk);
      expect(reportOk.verdict).toBe('bit-perfect');
      expect(reportOk.telemetryChips.some((c) => c.label === 'DSD DoP')).toBe(true);
      expect(reportOk.stages.find((s) => s.id === 'decoder')?.badge).toBe('DSD DoP');
    }
  });

  it('refuses to declare Bit-Perfect and reports failedDomains when dsp.getChain or replaygain.getSettings fails', async () => {
    fbMock.dsp.getChain.mockRejectedValueOnce(new Error('DSP IPC down'));
    const snapDspFail = await fetchAudioConsoleSnapshot(makeTrack(), makeOutput(), false);
    expect(snapDspFail.failedDomains).toContain('dsp');

    fbMock.dsp.getChain.mockRejectedValueOnce(new Error('DSP IPC down'));
    const dspFailReport = await inspectSignalPath(makePlayback(), makeOutput());
    expect(dspFailReport.verdict).not.toBe('bit-perfect');
    expect(dspFailReport.verdictTitle).toBe('Telemetry Incomplete');
    expect(dspFailReport.stages.find((s) => s.id === 'dsp')?.badge).toBe('Unavailable');

    fbMock.replaygain.getSettings.mockResolvedValueOnce({ success: false });
    const rgFailReport = await inspectSignalPath(makePlayback(), makeOutput());
    expect(rgFailReport.verdict).not.toBe('bit-perfect');
    expect(rgFailReport.verdictTitle).toBe('Telemetry Incomplete');
    expect(rgFailReport.stages.find((s) => s.id === 'replaygain')?.badge).toBe('Unavailable');
  });
});
