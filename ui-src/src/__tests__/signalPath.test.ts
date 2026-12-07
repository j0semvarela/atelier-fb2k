import { describe, expect, it } from 'vitest';
import type { PlaybackSnapshot, Track } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import {
  classifyOutputBackend,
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

  it('classifies Windows Shared Mixer accurately', () => {
    const kind = classifyOutputBackend('Default', 'Speakers (Realtek Audio)');
    expect(kind).toBe('shared');
    expect(isExclusiveBackend(kind)).toBe(false);
  });
});

describe('inspectSignalPath', () => {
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

  it('flags Bit-Depth Truncated when 24-bit lossless outputs to 16-bit DAC', async () => {
    const report = await inspectSignalPath(makePlayback(), makeOutput({ bitDepth: 16 }));
    expect(report.verdict).toBe('os-mixer');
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
