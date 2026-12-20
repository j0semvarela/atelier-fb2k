import type { PlaybackSnapshot, Track } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';

function volumePercentToDb(volume: number): number {
  if (!Number.isFinite(volume) || volume >= 100) return 0;
  if (volume <= 0) return -100;
  return Math.max(-100, Math.min(0, Math.round(50 * Math.log10(volume / 100) * 10) / 10));
}

export function makeTrack(overrides: Partial<Track> = {}): Track {
  const subsong = overrides.subsong ?? 0;
  const rawPath = overrides.path ?? overrides.handle ?? 'C:\\Music\\Test\\01 Track.flac';
  const basePath = rawPath.replace(/\|subsong:\d+$/i, '');
  const path = overrides.path ?? rawPath;
  const handle =
    overrides.handle ?? (subsong > 0 ? `${basePath}|subsong:${subsong}` : rawPath);
  return {
    handle,
    path,
    absolutePath: overrides.absolutePath ?? path,
    subsong,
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

export function makePlayback(overrides: Partial<PlaybackSnapshot> = {}): PlaybackSnapshot {
  const track = overrides.track === undefined ? makeTrack() : overrides.track;
  const volume = overrides.volume ?? 100;
  const volumeDb = overrides.volumeDb ?? volumePercentToDb(volume);
  return {
    state: 'playing',
    track,
    position: 10,
    duration: track?.duration ?? 240,
    volume,
    volumeDb,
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

export function makeOutput(overrides: Partial<OutputDeviceState> = {}): OutputDeviceState {
  return {
    devices: [],
    currentOutputName: 'Topping E30 II',
    currentOutputModule: 'WASAPI (exclusive)',
    currentDeviceName: 'Topping E30 II',
    bitDepth: 24,
    bufferLength: 0.25,
    useDither: false,
    useFades: false,
    ...overrides,
  };
}
