import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import type { HostOutputEntry } from '@/types/models';
import {
  clearHostRuntimeCapabilitiesCache,
  fetchHostRuntimeCapabilities,
  type HostVersionInfo,
} from '@/services/audioEngine';
import {
  EMPTY_SIGNAL_HOST_DATA,
  buildSignalPathReport,
  classifyOutputBackend,
  deriveQuickSignalVerdict,
  fetchAudioConsoleSnapshot,
  findMatchingOutputEntry,
  formatBackendLabel,
  formatBackendShortBadge,
  isExclusiveBackend,
} from '@/services/signalPath';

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

  it('classifies generic "Default" entries deterministically via OutputEntry capability flags while excluding DS, UPnP, and Null', () => {
    expect(
      classifyOutputBackend('Default', 'Speakers (Realtek(R) Audio)', {
        supportsMultipleStreams: false,
        needsBitdepthConfig: true,
        needsDitherConfig: false,
      }),
    ).toBe('wasapi-exclusive');

    expect(
      classifyOutputBackend('Default', 'Speakers (Realtek(R) Audio)', {
        supportsMultipleStreams: false,
        needsBitdepthConfig: false,
        needsDitherConfig: true,
      }),
    ).toBe('wasapi-exclusive');

    expect(
      classifyOutputBackend('Default', 'Speakers (Realtek(R) Audio)', {
        supportsMultipleStreams: true,
        needsBitdepthConfig: false,
        needsDitherConfig: false,
      }),
    ).toBe('shared');

    // Non-WASAPI modules (DirectSound/DS, UPnP, Null) must NEVER become wasapi-exclusive via capability flags
    const exclLikeFlags = {
      supportsMultipleStreams: false,
      needsBitdepthConfig: true,
      needsDitherConfig: true,
    };
    expect(classifyOutputBackend('DirectSound', 'Speakers', exclLikeFlags)).toBe('shared');
    expect(classifyOutputBackend('DS', 'Speakers', exclLikeFlags)).toBe('shared');
    expect(classifyOutputBackend('UPnP', 'Living Room Renderer', exclLikeFlags)).toBe('shared');
    expect(classifyOutputBackend('Null Output', 'Null Output', exclLikeFlags)).toBe('null');
  });

  // --- Ola 4A: EM-008, EM-041 ---
  it('[EM-008] rejects negated Exclusive labels and prioritizes Null Output before ASIO/KS', () => {
    expect(classifyOutputBackend('Non-Exclusive Output', 'Speakers')).toBe('shared');
    expect(classifyOutputBackend('Not Exclusive', 'Speakers')).toBe('shared');
    expect(classifyOutputBackend('KS', 'Null Output')).toBe('null');
    expect(classifyOutputBackend('ASIO', 'Null Output')).toBe('null');
  });

  it('[EM-041] classifies WASAPI event/push, Default with [exclusive], UPnP high latency, and Null Output', () => {
    expect(classifyOutputBackend('', 'WASAPI (event) : DAC')).toBe('wasapi-exclusive');
    expect(classifyOutputBackend('', 'WASAPI (push) : DAC')).toBe('wasapi-exclusive');
    expect(classifyOutputBackend('WASAPI (event)', 'DAC')).toBe('wasapi-exclusive');
    expect(classifyOutputBackend('WASAPI (push)', 'DAC')).toBe('wasapi-exclusive');

    // LHP-12 confirmed Default + [exclusive] without entryCapabilities
    expect(classifyOutputBackend('Default', 'Speakers (Realtek(R) Audio) [exclusive]')).toBe(
      'wasapi-exclusive',
    );
    // Hardware name containing bare "Exclusive" word still stays shared
    expect(classifyOutputBackend('Default', 'Exclusive Audio DAC')).toBe('shared');

    // LHP-12 UPnP entry has supportsMultipleStreams: false AND isHighLatency: true
    expect(
      classifyOutputBackend('Custom', 'Living Room Renderer', {
        supportsMultipleStreams: false,
        needsBitdepthConfig: true,
        needsDitherConfig: true,
        isHighLatency: true,
      }),
    ).toBe('shared');
  });
});

async function evaluateLiveSignalPath(
  playback: Parameters<typeof buildSignalPathReport>[0],
  outputState: Parameters<typeof buildSignalPathReport>[1],
  volumeState?: Parameters<typeof buildSignalPathReport>[3],
  postDspFormat?: Parameters<typeof buildSignalPathReport>[4],
) {
  if (!playback.track) {
    return buildSignalPathReport(
      playback,
      outputState,
      EMPTY_SIGNAL_HOST_DATA,
      volumeState,
      postDspFormat,
    );
  }
  const [{ hostData }, capabilities] = await Promise.all([
    fetchAudioConsoleSnapshot(playback.track, outputState, false),
    fetchHostRuntimeCapabilities(),
  ]);
  return buildSignalPathReport(
    playback,
    outputState,
    {
      ...hostData,
      versionInfo: capabilities.available ? capabilities.versionInfo : null,
      outputEntries: capabilities.available ? capabilities.outputEntries : [],
    },
    volumeState,
    postDspFormat,
  );
}

describe('buildSignalPathReport with live host snapshot', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearHostRuntimeCapabilitiesCache();
    clearDiagLog();
  });

  afterEach(() => {
    clearDiagLog();
  });

  it('returns idle when no track is loaded', async () => {
    const report = await evaluateLiveSignalPath(
      makePlayback({ track: null, tech: null }),
      makeOutput(),
    );
    expect(report.verdict).toBe('idle');
    expect(report.stages).toHaveLength(0);
  });

  it('verifies Bit-Perfect on 24/96 FLAC with WASAPI Exclusive and unity volume across all 8 real stages without inventing 64-bit when versionInfo is absent', async () => {
    const report = await evaluateLiveSignalPath(makePlayback(), makeOutput());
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
    const decoder = report.stages.find((s) => s.id === 'decoder');
    expect(decoder?.subtitle).toBe('foobar2000 Audio Engine');
    expect(decoder?.subtitle).not.toContain('64-bit');
    expect(decoder?.badge).toBe('Engine');
    expect(report.stages.find((s) => s.id === 'dither')?.badge).toBe('24-bit');
    expect(report.stages.find((s) => s.id === 'transport')?.label).toBe('WASAPI Exclusive');
    expect(report.stages.find((s) => s.id === 'output')?.badge).toBe('Direct');
  });

  // --- Ola 4A: TM-020 (co-remediation with EM-044) ---
  it('reports real host build architecture from versionInfo without fabricating Float PCM precision', () => {
    const v64: HostVersionInfo = {
      version: 'foobar2000 v2.26.3',
      foobar2000: 'foobar2000 v2.26.3',
      versionFull: 'foobar2000',
      is64bit: true,
      isPortable: true,
      plugin: { name: 'foo_ui_webview2', version: '2.3.0' },
    };
    const v32: HostVersionInfo = {
      ...v64,
      version: 'foobar2000 v2.1.5',
      foobar2000: 'foobar2000 v2.1.5',
      is64bit: false,
      isPortable: false,
    };

    const rep64 = buildSignalPathReport(makePlayback(), makeOutput(), {
      ...EMPTY_SIGNAL_HOST_DATA,
      versionInfo: v64,
    });
    const sub64 = rep64.stages.find((s) => s.id === 'decoder')?.subtitle ?? '';
    expect(sub64).toContain('foobar2000 v2.26.3');
    expect(sub64).toContain('64-bit build');
    expect(sub64).not.toContain('64-bit Float PCM');
    expect(rep64.stages.find((s) => s.id === 'decoder')?.badge).toBe('64-bit');

    const rep32 = buildSignalPathReport(makePlayback(), makeOutput(), {
      ...EMPTY_SIGNAL_HOST_DATA,
      versionInfo: v32,
    });
    const sub32 = rep32.stages.find((s) => s.id === 'decoder')?.subtitle ?? '';
    expect(sub32).toContain('foobar2000 v2.1.5');
    expect(sub32).toContain('32-bit build');
    expect(sub32).not.toContain('32-bit Float PCM');
    expect(rep32.stages.find((s) => s.id === 'decoder')?.badge).toBe('32-bit');

    const repNull = buildSignalPathReport(makePlayback(), makeOutput(), {
      ...EMPTY_SIGNAL_HOST_DATA,
      versionInfo: null,
    });
    expect(repNull.stages.find((s) => s.id === 'decoder')?.subtitle).toBe(
      'foobar2000 Audio Engine',
    );
    expect(repNull.stages.find((s) => s.id === 'decoder')?.subtitle).not.toContain('64-bit');
    expect(repNull.stages.find((s) => s.id === 'decoder')?.badge).not.toBe('64-bit');
  });

  it('omits channel label when track and tech channels are unknown instead of inventing Stereo', () => {
    const unknownChTrack = makeTrack({ channels: 0 });
    const rep = buildSignalPathReport(
      makePlayback({
        track: unknownChTrack,
        tech: {
          codec: 'FLAC',
          bitDepth: 24,
          sampleRate: 96000,
          bitrate: 2800,
          channels: 0,
          encoding: 'lossless',
          profile: '',
        },
      }),
      makeOutput(),
    );
    const sourceSub = rep.stages.find((s) => s.id === 'source')?.subtitle ?? '';
    expect(sourceSub).not.toContain('Stereo');
    expect(sourceSub).toContain('24-bit');
  });

  it('honors $info(encoding) so lossy WavPack is classified as lossy instead of lossless', () => {
    const wvLossy = makePlayback({
      track: makeTrack({ codec: 'WavPack', sampleRate: 44100, bitrate: 320 }),
      tech: {
        codec: 'WavPack',
        bitDepth: null,
        sampleRate: 44100,
        bitrate: 320,
        channels: 2,
        encoding: 'lossy',
        profile: '',
      },
    });
    expect(deriveQuickSignalVerdict(wvLossy, makeOutput())).toBe('lossy');
    const report = buildSignalPathReport(wvLossy, makeOutput());
    expect(report.verdict).toBe('lossy');
    expect(report.stages.find((s) => s.id === 'source')?.badge).toBe('Lossy');
  });

  it('cross-references outputId against OutputEntry and never displays a misleading float-output label when outputBitDepth === 0', () => {
    const noConfigEntry: HostOutputEntry = {
      guid: '{shared-out}',
      name: 'WASAPI (shared)',
      needsBitdepthConfig: false,
      needsDitherConfig: false,
      supportsMultipleStreams: true,
      isHighLatency: false,
      isLowLatency: true,
    };
    const repZero = buildSignalPathReport(
      makePlayback(),
      makeOutput({ bitDepth: 0, useDither: false }),
      {
        ...EMPTY_SIGNAL_HOST_DATA,
        outputId: '{shared-out}',
        outputBitDepth: 0,
        useDither: true,
        outputEntries: [noConfigEntry],
      },
    );
    const ditherZero = repZero.stages.find((s) => s.id === 'dither');
    expect(ditherZero?.subtitle).not.toMatch(/float\s+output/i);
    expect(ditherZero?.subtitle).toContain('Format managed by output module');
    expect(ditherZero?.tone).toBe('pure');

    // Even when OutputEntry is unavailable, bitDepth === 0 must never display a float-output label
    const repNoEntry = buildSignalPathReport(
      makePlayback(),
      makeOutput({ bitDepth: 0, useDither: false }),
      { ...EMPTY_SIGNAL_HOST_DATA, outputBitDepth: 0 },
    );
    const ditherNoEntry = repNoEntry.stages.find((s) => s.id === 'dither');
    expect(ditherNoEntry?.subtitle).not.toMatch(/float\s+output/i);
    expect(ditherNoEntry?.badge).toBe('Auto');

    // Matches OutputEntry by module name when outputId GUID is absent
    const repByName = buildSignalPathReport(
      makePlayback(),
      makeOutput({ currentOutputModule: 'WASAPI (shared)', bitDepth: 0, useDither: false }),
      {
        ...EMPTY_SIGNAL_HOST_DATA,
        outputId: '',
        outputModuleName: 'WASAPI (shared)',
        outputBitDepth: 0,
        outputEntries: [noConfigEntry],
      },
    );
    expect(repByName.stages.find((s) => s.id === 'dither')?.subtitle).toContain(
      'Format managed by output module',
    );
  });

  it('produces Bit-Perfect verdict for generic "Default" WASAPI Exclusive entry via capability flags and OS Mixer Active for generic "Default" WASAPI Shared entry', () => {
    const sharedDefaultEntry: HostOutputEntry = {
      guid: '{default-shared-guid}',
      name: 'Default',
      needsBitdepthConfig: false,
      needsDitherConfig: false,
      supportsMultipleStreams: true,
      isHighLatency: false,
      isLowLatency: true,
    };
    const exclusiveDefaultEntry: HostOutputEntry = {
      guid: '{default-excl-guid}',
      name: 'Default',
      needsBitdepthConfig: true,
      needsDitherConfig: true,
      supportsMultipleStreams: false,
      isHighLatency: false,
      isLowLatency: true,
    };

    const exclusiveReport = buildSignalPathReport(
      makePlayback(),
      makeOutput({
        currentOutputModule: 'Default',
        currentDeviceName: 'Speakers (Realtek(R) Audio)',
        currentOutputName: 'Speakers (Realtek(R) Audio)',
        bitDepth: 24,
        useDither: false,
        useFades: false,
      }),
      {
        ...EMPTY_SIGNAL_HOST_DATA,
        outputId: '{default-excl-guid}',
        outputModuleName: 'Default',
        outputDeviceName: 'Speakers (Realtek(R) Audio)',
        outputBitDepth: 24,
        outputEntries: [sharedDefaultEntry, exclusiveDefaultEntry],
      },
    );
    expect(exclusiveReport.verdict).toBe('bit-perfect');
    expect(exclusiveReport.verdictTitle).toBe('Bit-Perfect');
    expect(exclusiveReport.stages.find((s) => s.id === 'transport')?.label).toBe(
      'WASAPI Exclusive',
    );
    expect(exclusiveReport.stages.find((s) => s.id === 'transport')?.subtitle).toContain(
      'OS mixer bypassed',
    );
    expect(exclusiveReport.stages.find((s) => s.id === 'output')?.badge).toBe('Direct');

    const sharedReport = buildSignalPathReport(
      makePlayback(),
      makeOutput({
        currentOutputModule: 'Default',
        currentDeviceName: 'Speakers (Realtek(R) Audio)',
        currentOutputName: 'Speakers (Realtek(R) Audio)',
        bitDepth: 16,
      }),
      {
        ...EMPTY_SIGNAL_HOST_DATA,
        outputId: '{default-shared-guid}',
        outputModuleName: 'Default',
        outputDeviceName: 'Speakers (Realtek(R) Audio)',
        outputBitDepth: 16,
        outputEntries: [sharedDefaultEntry, exclusiveDefaultEntry],
      },
    );
    expect(sharedReport.verdict).toBe('os-mixer');
    expect(sharedReport.stages.find((s) => s.id === 'transport')?.label).toBe(
      'Windows Shared Mixer',
    );
    expect(sharedReport.stages.find((s) => s.id === 'dither')?.subtitle).toContain(
      'Format managed by output module',
    );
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
    const report = await evaluateLiveSignalPath(pb16, makeOutput({ bitDepth: 24 }));
    expect(report.verdict).toBe('bit-perfect');
    const ditherStage = report.stages.find((s) => s.id === 'dither');
    expect(ditherStage?.tone).toBe('pure');
    expect(ditherStage?.subtitle).toContain('16→24-bit zero-padded');
  });

  it('flags OS Mixer Active on Windows Shared output', async () => {
    const report = await evaluateLiveSignalPath(
      makePlayback(),
      makeOutput({ currentOutputModule: 'Default', currentDeviceName: 'Speakers (USB)' }),
    );
    expect(report.verdict).toBe('os-mixer');
    expect(report.verdictTitle).toBe('OS Mixer Active');
  });

  it('flags Bit-Depth Truncated with dedicated bit-truncated verdict when 24-bit lossless outputs to 16-bit DAC', async () => {
    const report = await evaluateLiveSignalPath(makePlayback(), makeOutput({ bitDepth: 16 }));
    expect(report.verdict).toBe('bit-truncated');
    expect(report.verdictTitle).toBe('Bit-Depth Truncated');
    expect(report.telemetryChips.some((c) => c.label === '24→16-bit' && c.warn)).toBe(true);
  });

  it('marks Enhanced Signal Path when volume is attenuated or dither/fades are active', async () => {
    const atten = await evaluateLiveSignalPath(
      makePlayback({ volume: 82, volumeDb: -6.5 }),
      makeOutput(),
    );
    expect(atten.verdict).toBe('enhanced');

    const faded = await evaluateLiveSignalPath(makePlayback(), makeOutput({ useFades: true }));
    expect(faded.verdict).toBe('enhanced');
    expect(faded.verdictSubtitle).toContain('Output Fades');
  });

  it('reports DSD sources honestly without fabricating direct 1-bit or DoP-to-hardware claims', async () => {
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

    // 1) ASIO DSD64: verifiable facts only, explicitly noting SDK limitation
    const asioReport = await evaluateLiveSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech }),
      makeOutput({ currentOutputModule: 'ASIO', currentDeviceName: 'Topping DAC', bitDepth: 32 }),
    );
    expect(asioReport.verdict).toBe('bit-perfect');
    expect(asioReport.telemetryChips.some((c) => c.label === '2.82 MHz (DSD64)')).toBe(true);
    const asioText = JSON.stringify(asioReport);
    expect(asioText).not.toMatch(/direct\s+1-bit\s+dsd/i);
    expect(asioText).not.toMatch(/dop\s+to\s+hardware/i);
    expect(asioReport.stages.find((s) => s.id === 'decoder')?.subtitle).toContain('foo_input_sacd');
    expect(asioReport.verdictSubtitle).toContain('foo_input_sacd');

    // 2) WASAPI Exclusive DSD64: never fabricates DoP to hardware
    const wasapiReport = await evaluateLiveSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech }),
      makeOutput({ currentOutputModule: 'WASAPI (exclusive)', bitDepth: 24 }),
    );
    expect(wasapiReport.verdict).toBe('bit-perfect');
    const wasapiText = JSON.stringify(wasapiReport);
    expect(wasapiText).not.toMatch(/direct\s+1-bit\s+dsd/i);
    expect(wasapiText).not.toMatch(/dop\s+to\s+hardware/i);
    expect(wasapiReport.stages.find((s) => s.id === 'dither')?.badge).toBe('24-bit');

    // 3) Windows Shared Mixer DSD64 -> OS Mixer Active
    const sharedReport = await evaluateLiveSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech }),
      makeOutput({
        currentOutputModule: 'Default',
        currentDeviceName: 'Speakers (Realtek Audio)',
        bitDepth: 24,
      }),
    );
    expect(sharedReport.verdict).toBe('os-mixer');

    // 4) Attenuated volume / fades / dither on DSD -> Enhanced (honest, no fake 'Dither bypassed')
    const attenDsd = await evaluateLiveSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech, volume: 78, volumeDb: -5.4 }),
      makeOutput({ currentOutputModule: 'ASIO', currentDeviceName: 'Topping DAC', bitDepth: 32 }),
    );
    expect(attenDsd.verdict).toBe('enhanced');

    const ditherDsd = await evaluateLiveSignalPath(
      makePlayback({ track: dsdTrack, tech: dsdTech }),
      makeOutput({
        currentOutputModule: 'ASIO',
        currentDeviceName: 'Topping DAC',
        bitDepth: 32,
        useDither: true,
      }),
    );
    expect(ditherDsd.verdict).toBe('enhanced');
    expect(ditherDsd.verdictSubtitle).toContain('Dither');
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
    expect(deriveQuickSignalVerdict(makePlayback(), makeOutput())).not.toBe('bit-perfect');
    expect(deriveQuickSignalVerdict(makePlayback(), makeOutput())).toBe('unverified');
  });

  it('classifies MP3 as Lossy Source', async () => {
    const mp3 = makeTrack({ codec: 'MP3', sampleRate: 44100, bitrate: 320 });
    const report = await evaluateLiveSignalPath(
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

describe('buildSignalPathReport — live host IPC (ReplayGain, DSP, DR & OutputConfig)', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearHostRuntimeCapabilitiesCache();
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
  });

  afterEach(() => {
    clearDiagLog();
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

    const shuffled = await evaluateLiveSignalPath(
      makePlayback({ order: 'shuffle-tracks' }),
      makeOutput(),
    );
    const rgShuffle = shuffled.stages.find((s) => s.id === 'replaygain');
    expect(shuffled.verdict).toBe('enhanced');
    expect(rgShuffle?.tone).toBe('enhanced');
    expect(rgShuffle?.badge).toBe('-6.00 dB');
    expect(rgShuffle?.subtitle).toContain('Track mode active');
    expect(rgShuffle?.subtitle).toContain('Peak 0.980');

    const linear = await evaluateLiveSignalPath(makePlayback({ order: 'default' }), makeOutput());
    const rgLinear = linear.stages.find((s) => s.id === 'replaygain');
    expect(rgLinear?.badge).toBe('-3.00 dB');
    expect(rgLinear?.subtitle).toContain('Album mode active');
  });

  it('evaluates exact clip-prevention math peak * 10^(totalGain/20) > 1.0 in gain_and_peak and peak modes', async () => {
    // 1) peak mode with rawPeak > 1.0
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

    const peakReport = await evaluateLiveSignalPath(makePlayback(), makeOutput());
    const peakRg = peakReport.stages.find((s) => s.id === 'replaygain');
    expect(peakReport.verdict).toBe('enhanced');
    expect(peakRg?.badge).toBe('Limiter');
    expect(peakRg?.subtitle).toContain('Clip prevention active');

    // 2) gain_and_peak mode: rawPeak = 0.80, trackGain = +3.0 dB, preampWithRg = +2.0 dB
    // Projected peak = 0.80 * 10^(5.0 / 20) = 1.4226 > 1.0 -> clip prevention MUST trigger and clamp gain to +1.94 dB
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'track',
      processingMode: 'gain_and_peak',
      preampWithRg: 2.0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValue({
      success: true,
      results: [
        {
          path: 'C:\\Music\\Test\\01 Track.flac',
          success: true,
          hasReplayGain: true,
          trackGainRaw: 3.0,
          trackPeakRaw: 0.8,
        },
      ],
    });

    const gainPeakReport = await evaluateLiveSignalPath(makePlayback(), makeOutput());
    const gainPeakRg = gainPeakReport.stages.find((s) => s.id === 'replaygain');
    expect(gainPeakReport.verdict).toBe('enhanced');
    expect(gainPeakRg?.subtitle).toContain('Clip prevention active');
    expect(gainPeakRg?.badge).toBe('+1.94 dB');
    expect(gainPeakReport.verdictSubtitle).toContain('Clip prevention');
  });

  it('handles untagged tracks with unity gain and shows bypassed RG info when disabled', async () => {
    fbMock.replaygain.getSettings.mockResolvedValueOnce({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValueOnce({
      success: true,
      results: [{ path: 'C:\\Music\\Test\\01 Track.flac', success: true, hasReplayGain: false }],
    });

    const untagged = await evaluateLiveSignalPath(makePlayback(), makeOutput());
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

    const bypassed = await evaluateLiveSignalPath(makePlayback(), makeOutput());
    const rgBypassed = bypassed.stages.find((s) => s.id === 'replaygain');
    expect(rgBypassed?.tone).toBe('muted');
    expect(rgBypassed?.subtitle).toContain('Bypassed (Album -5.20 dB · Peak 0.942)');
  });

  it('expands multi-DSP chains, verifies resampling and channel changes via postDspFormat, and refuses to claim Resampled when postDspFormat is null', async () => {
    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: 'Headphone Studio',
      dsps: [
        { index: 0, guid: '{eq}', name: 'Parametric EQ' },
        { index: 1, guid: '{sox}', name: 'Resampler (SoX)' },
      ],
    });
    fbMock.titleformat.eval.mockResolvedValue({ success: true, result: '13' });

    // 1) postDspFormat === null (paused/inactive): MUST NOT claim "Resampled"
    const unverified = await evaluateLiveSignalPath(makePlayback(), makeOutput(), undefined, null);
    expect(unverified.verdict).toBe('enhanced');
    expect(unverified.telemetryChips.some((c) => c.label === 'DR13')).toBe(true);
    expect(unverified.telemetryChips.some((c) => c.label.includes('Resampled'))).toBe(false);

    const dspStages = unverified.stages.filter((s) => s.icon === 'dsp');
    expect(dspStages).toHaveLength(2);
    expect(dspStages[0].label).toBe('DSP 01 · Parametric EQ');
    expect(dspStages[0].subtitle).toBe('Preset · Headphone Studio');
    expect(dspStages[1].label).toBe('DSP 02 · Resampler (SoX)');
    expect(dspStages[1].subtitle).toBe('Resampler in DSP chain (play to verify post-DSP rate)');
    expect(dspStages[1].badge).toBe('In Chain');

    // 2) postDspFormat verifies resampling (96 kHz -> 192 kHz) and channel upmix (Stereo -> 5.1)
    const verified = await evaluateLiveSignalPath(makePlayback(), makeOutput(), undefined, {
      sampleRate: 192000,
      channels: 6,
    });
    expect(
      verified.telemetryChips.some((c) => c.label === 'Resampled 96 kHz → 192 kHz' && c.warn),
    ).toBe(true);
    expect(verified.telemetryChips.some((c) => c.label === 'Stereo → 5.1' && c.warn)).toBe(true);
    const verifiedResampler = verified.stages.filter((s) => s.icon === 'dsp')[1];
    expect(verifiedResampler.subtitle).toBe('Verified post-DSP: 96 kHz → 192 kHz');
    expect(verifiedResampler.badge).toBe('192 kHz');

    // 3) postDspFormat matches source rate (96 kHz -> 96 kHz): verified pass-through, no Resampled chip
    const passthrough = await evaluateLiveSignalPath(makePlayback(), makeOutput(), undefined, {
      sampleRate: 96000,
      channels: 2,
    });
    expect(passthrough.telemetryChips.some((c) => c.label.includes('Resampled'))).toBe(false);
    expect(passthrough.stages.filter((s) => s.icon === 'dsp')[1].badge).toBe('Pass-through');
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

    const report = await evaluateLiveSignalPath(makePlayback(), makeOutput({ bitDepth: 24 }));
    expect(report.verdict).toBe('bit-truncated');
    expect(report.verdictTitle).toBe('Bit-Depth Truncated');
    expect(report.telemetryChips.some((c) => c.label === '24→16-bit' && c.warn)).toBe(true);
    expect(report.telemetryChips.some((c) => c.label.startsWith('DR'))).toBe(false);
    expect(report.stages.find((s) => s.id === 'dsp')?.badge).toBe('Unavailable');
  });

  it.each([16, 24, 32])(
    'reports DSD on %i-bit WASAPI Exclusive (16-bit, 24-bit, 32-bit) without fabricating DoP claims',
    async (depth) => {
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

      fbMock.config.getOutputConfig.mockResolvedValueOnce({
        success: true,
        outputName: 'WASAPI (exclusive)',
        deviceName: 'Topping E30 II',
        bitDepth: depth,
        bufferLength: 250,
        useDither: false,
        useFades: false,
      });
      const outCfg = makeOutput({ currentOutputModule: 'WASAPI (exclusive)', bitDepth: depth });
      const rep = await evaluateLiveSignalPath(dsdPlayback, outCfg);
      expect(rep.verdict).toBe('bit-perfect');
      expect(rep.stages.find((s) => s.id === 'dither')?.badge).toBe(`${depth}-bit`);
      expect(JSON.stringify(rep)).not.toMatch(/direct\s+1-bit\s+dsd/i);
      expect(JSON.stringify(rep)).not.toMatch(/dop\s+to\s+hardware/i);
    },
  );

  it('refuses to declare Bit-Perfect and reports failedDomains when dsp.getChain or replaygain.getSettings fails', async () => {
    fbMock.dsp.getChain.mockRejectedValueOnce(new Error('DSP IPC down'));
    const snapDspFail = await fetchAudioConsoleSnapshot(makeTrack(), makeOutput(), false);
    expect(snapDspFail.failedDomains).toContain('dsp');

    fbMock.dsp.getChain.mockRejectedValueOnce(new Error('DSP IPC down'));
    const dspFailReport = await evaluateLiveSignalPath(makePlayback(), makeOutput());
    expect(dspFailReport.verdict).not.toBe('bit-perfect');
    expect(dspFailReport.verdictTitle).toBe('Telemetry Incomplete');
    expect(dspFailReport.stages.find((s) => s.id === 'dsp')?.badge).toBe('Unavailable');

    fbMock.replaygain.getSettings.mockResolvedValueOnce({ success: false });
    const rgFailReport = await evaluateLiveSignalPath(makePlayback(), makeOutput());
    expect(rgFailReport.verdict).not.toBe('bit-perfect');
    expect(rgFailReport.verdictTitle).toBe('Telemetry Incomplete');
    expect(rgFailReport.stages.find((s) => s.id === 'replaygain')?.badge).toBe('Unavailable');
  });

  // --- Ola 4A: EM-006, EM-007, EM-041, EM-043, EM-045, EM-047, EM-095, TM-009, TM-024, TM-051 ---
  it('[EM-006][TM-009] fails closed on PERMISSION_DENIED, row.success=false, missing row, and output config failure with exact diagLog entries', async () => {
    // 1) PERMISSION_DENIED (LHP-12 confirmed)
    clearDiagLog();
    fbMock.replaygain.getSettings.mockResolvedValueOnce({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain_and_peak',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValueOnce({
      success: false,
      code: 'PERMISSION_DENIED',
      error: 'replaygain.get: path security denied for paths[0]',
    });
    const deniedSnap = await fetchAudioConsoleSnapshot(makeTrack(), makeOutput(), false);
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
    const deniedRep = buildSignalPathReport(makePlayback(), makeOutput(), deniedSnap.hostData);
    expect(deniedRep.verdict).not.toBe('bit-perfect');
    expect(deniedRep.verdictTitle).toBe('Telemetry Incomplete');

    // 2) row.success === false inside { success: true }
    clearDiagLog();
    fbMock.replaygain.getSettings.mockResolvedValueOnce({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValueOnce({
      success: true,
      results: [{ path: 'C:\\Music\\Test\\01 Track.flac', success: false, error: 'read error' }],
    });
    const rowFailSnap = await fetchAudioConsoleSnapshot(makeTrack(), makeOutput(), false);
    expect(rowFailSnap.failedDomains).toContain('replaygain-track');
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to read track ReplayGain tags',
          detail: expect.stringContaining('read error'),
        }),
      ]),
    );
    expect(
      buildSignalPathReport(makePlayback(), makeOutput(), rowFailSnap.hostData).verdict,
    ).not.toBe('bit-perfect');

    // 3) config.getOutputConfig failure
    clearDiagLog();
    fbMock.config.getOutputConfig.mockResolvedValueOnce({
      success: false,
      code: 'OPERATION_FAILED',
      error: 'output cfg boom',
    });
    const outFailSnap = await fetchAudioConsoleSnapshot(makeTrack(), makeOutput(), false);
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
    expect(
      buildSignalPathReport(makePlayback(), makeOutput(), outFailSnap.hostData).verdict,
    ).not.toBe('bit-perfect');
  });

  it('[EM-007][TM-024] honors activeOutputEntry bitDepth/dither config flags in deriveQuickSignalVerdict', () => {
    const noConfigFlags = {
      needsBitdepthConfig: false,
      needsDitherConfig: false,
      supportsMultipleStreams: false,
    };
    const pb24 = makePlayback();
    const out16Dither = makeOutput({ bitDepth: 16, useDither: true });
    // Without entry flags: 16 < 24 triggers bit-truncated
    expect(deriveQuickSignalVerdict(pb24, out16Dither)).toBe('bit-truncated');
    // With needsBitdepthConfig: false & needsDitherConfig: false: module manages format (matches buildSignalPathReport)
    const quickWithEntry = deriveQuickSignalVerdict(pb24, out16Dither, undefined, noConfigFlags);
    expect(quickWithEntry).not.toBe('bit-truncated');
    expect(quickWithEntry).not.toBe('enhanced');
  });

  it('[EM-041][TM-051] ties-break LHP-12 duplicate Default entries by guid and strips DS/UPnP/Default prefixes in output stage', () => {
    const lhp12Entries: HostOutputEntry[] = [
      {
        guid: '{EEEB07DE-C2C8-44C2-985C-C85856D96DA1}',
        name: '',
        needsBitdepthConfig: false,
        needsDitherConfig: false,
        supportsMultipleStreams: true,
        isHighLatency: false,
        isLowLatency: true,
      },
      {
        guid: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}',
        name: 'Default',
        needsBitdepthConfig: true,
        needsDitherConfig: true,
        supportsMultipleStreams: false,
        isHighLatency: false,
        isLowLatency: true,
      },
      {
        guid: '{D41D2423-FBB0-4635-B233-7054F79814AB}',
        name: 'Default',
        needsBitdepthConfig: false,
        needsDitherConfig: false,
        supportsMultipleStreams: true,
        isHighLatency: false,
        isLowLatency: true,
      },
    ];

    expect(
      findMatchingOutputEntry('{0dd9b977-765b-4804-bf2d-b28ebf0c510d}', 'Default', lhp12Entries)
        ?.supportsMultipleStreams,
    ).toBe(false);
    expect(
      findMatchingOutputEntry('{d41d2423-fbb0-4635-b233-7054f79814ab}', 'Default', lhp12Entries)
        ?.supportsMultipleStreams,
    ).toBe(true);
    // Ambiguous name without guid returns null
    expect(findMatchingOutputEntry('', 'Default', lhp12Entries)).toBeNull();
    // Null Output with empty name matched by GUID
    expect(
      findMatchingOutputEntry('{eeeb07de-c2c8-44c2-985c-c85856d96da1}', '', lhp12Entries)?.guid,
    ).toBe('{EEEB07DE-C2C8-44C2-985C-C85856D96DA1}');

    const dsRep = buildSignalPathReport(makePlayback(), makeOutput(), {
      ...EMPTY_SIGNAL_HOST_DATA,
      outputModuleName: 'DS',
      outputDeviceName: 'DS : Speakers (USB)',
    });
    expect(dsRep.stages.find((s) => s.id === 'output')?.label).toBe('Speakers (USB)');

    const upnpRep = buildSignalPathReport(makePlayback(), makeOutput(), {
      ...EMPTY_SIGNAL_HOST_DATA,
      outputModuleName: 'UPnP',
      outputDeviceName: 'UPnP : Living Room Renderer',
    });
    expect(upnpRep.stages.find((s) => s.id === 'output')?.label).toBe('Living Room Renderer');
  });

  it('[EM-043] reuses isHiResQuality in buildSignalPathReport for 16-bit/96kHz FLAC and lossy DSD', () => {
    const flac16_96 = makePlayback({
      tech: {
        codec: 'FLAC',
        bitDepth: 16,
        sampleRate: 96000,
        bitrate: 1800,
        channels: 2,
        encoding: 'lossless',
        profile: '',
      },
    });
    const rep16_96 = buildSignalPathReport(flac16_96, makeOutput());
    expect(rep16_96.stages.find((s) => s.id === 'source')?.badge).toBe('Lossless');

    const dsdLossy = makePlayback({
      track: makeTrack({ codec: 'DSD', sampleRate: 2_822_400 }),
      tech: {
        codec: 'DSD',
        bitDepth: 1,
        sampleRate: 2_822_400,
        bitrate: 5644,
        channels: 2,
        encoding: 'lossy',
        profile: '',
      },
    });
    const repDsdLossy = buildSignalPathReport(dsdLossy, makeOutput());
    expect(repDsdLossy.verdict).toBe('lossy');
  });

  it('[EM-045][TM-024] discards DR when infoAvailable is false and displays albumPeak in album mode', async () => {
    fbMock.titleformat.eval.mockResolvedValueOnce({
      success: true,
      result: '12',
      infoAvailable: false,
    });
    const snap = await fetchAudioConsoleSnapshot(makeTrack(), makeOutput(), false);
    expect(snap.hostData.dynamicRange).toBe('');
    expect(snap.failedDomains).toContain('dynamic-range');

    const albumPeakRep = buildSignalPathReport(makePlayback({ order: 'default' }), makeOutput(), {
      ...EMPTY_SIGNAL_HOST_DATA,
      rgSourceMode: 'album',
      rgProcMode: 'gain_and_peak',
      rgTrackInfo: {
        path: 'C:\\Music\\Test\\01 Track.flac',
        success: true,
        hasReplayGain: true,
        trackGainRaw: -6.0,
        albumGainRaw: -3.5,
        trackPeakRaw: 0.91,
        albumPeakRaw: 0.995,
        trackPeak: '0.910000',
        albumGain: '-3.50 dB',
      },
    });
    expect(albumPeakRep.stages.find((s) => s.id === 'replaygain')?.subtitle).toContain(
      'Peak 0.995',
    );
  });

  it('[EM-047] detects SRC, Sample Rate Converter, dBpoweramp, and Secret Rabbit Code resamplers without false positives', () => {
    for (const name of [
      'dBpoweramp SRC',
      'Custom SRC',
      'Sample Rate Converter',
      'Secret Rabbit Code',
    ]) {
      const rep = buildSignalPathReport(makePlayback(), makeOutput(), {
        ...EMPTY_SIGNAL_HOST_DATA,
        dsps: [{ index: 0, guid: '{r}', name }],
      });
      expect(rep.stages.find((s) => s.icon === 'dsp')?.badge).toBe('In Chain');
    }

    for (const name of ['Equalizer', 'Crossfeed', 'Advanced Limiter']) {
      const rep = buildSignalPathReport(makePlayback(), makeOutput(), {
        ...EMPTY_SIGNAL_HOST_DATA,
        dsps: [{ index: 0, guid: '{x}', name }],
      });
      expect(rep.stages.find((s) => s.icon === 'dsp')?.badge).toBe('Active');
    }
  });

  it('[EM-095] deeply freezes EMPTY_SIGNAL_HOST_DATA and its nested arrays', () => {
    expect(Object.isFrozen(EMPTY_SIGNAL_HOST_DATA)).toBe(true);
    expect(Object.isFrozen(EMPTY_SIGNAL_HOST_DATA.dsps)).toBe(true);
    expect(Object.isFrozen(EMPTY_SIGNAL_HOST_DATA.failedDomains)).toBe(true);
  });

  it('[EM-006] marks replaygain-track failed with exact diagLog entry when replaygain.get returns empty results: [] for a track', async () => {
    clearDiagLog();
    fbMock.replaygain.getSettings.mockResolvedValueOnce({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValueOnce({
      success: true,
      results: [],
    });
    const snap = await fetchAudioConsoleSnapshot(makeTrack(), makeOutput(), false);
    expect(snap.failedDomains).toContain('replaygain-track');
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to read track ReplayGain tags',
        }),
      ]),
    );
    expect(buildSignalPathReport(makePlayback(), makeOutput(), snap.hostData).verdict).not.toBe(
      'bit-perfect',
    );
  });
});
