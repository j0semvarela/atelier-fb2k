import type { PlaybackSnapshot, Track } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';

export function makeTrack(overrides: Partial<Track> = {}): Track {
  const handle = overrides.handle ?? 'C:\\Music\\Test\\01 Track.flac';
  const path = overrides.path ?? handle;
  return {
    handle,
    path,
    absolutePath: overrides.absolutePath ?? path,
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

export function makePlayback(overrides: Partial<PlaybackSnapshot> = {}): PlaybackSnapshot {
  const track = overrides.track === undefined ? makeTrack() : overrides.track;
  return {
    state: 'playing',
    track,
    position: 10,
    duration: track?.duration ?? 240,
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

export function makeOutput(overrides: Partial<OutputDeviceState> = {}): OutputDeviceState {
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
