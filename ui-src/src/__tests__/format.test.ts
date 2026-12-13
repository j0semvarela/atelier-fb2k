import { describe, expect, it } from 'vitest';
import type { Track } from '@/types/models';
import {
  applyBitDepthsToAlbums,
  buildAlbumGroups,
  formatDuration,
  formatLongDuration,
  formatSampleRate,
  formatSignedDb,
  getAlbumQualityInfo,
  isDsdCodec,
  isLosslessCodec,
  trackKey,
} from '@/utils/format';

function makeTrack(overrides: Partial<Track>): Track {
  const path = overrides.path || 'C:\\Music\\Artist\\Album\\01 Song.flac';
  return {
    handle: path,
    path,
    absolutePath: path,
    subsong: 0,
    title: 'Song',
    artist: 'Artist',
    artists: ['Artist'],
    album: 'Album',
    albumArtist: 'Artist',
    albumArtists: ['Artist'],
    genre: 'Rock',
    date: '2013',
    trackNumber: 1,
    discNumber: 1,
    duration: 210,
    fileSize: 30_000_000,
    bitrate: 1000,
    sampleRate: 44100,
    channels: 2,
    codec: 'FLAC',
    rating: 0,
    ...overrides,
  };
}

describe('formatSampleRate & formatDuration', () => {
  it('formats PCM sample rates cleanly', () => {
    expect(formatSampleRate(44100)).toBe('44.1 kHz');
    expect(formatSampleRate(48000)).toBe('48 kHz');
    expect(formatSampleRate(96000)).toBe('96 kHz');
    expect(formatSampleRate(192000)).toBe('192 kHz');
  });

  it('formats native DSD sample rates in MHz with DSD tier', () => {
    expect(formatSampleRate(2_822_400)).toBe('2.82 MHz (DSD64)');
    expect(formatSampleRate(5_644_800)).toBe('5.64 MHz (DSD128)');
    expect(formatSampleRate(11_289_600)).toBe('11.29 MHz (DSD256)');
    expect(formatSampleRate(22_579_200)).toBe('22.58 MHz (DSD512)');
  });

  it('formats durations with hours when needed', () => {
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3661)).toBe('1:01:01');
    expect(formatDuration(0)).toBe('0:00');
    expect(formatLongDuration(3660)).toBe('1 hour, 1 minute');
    expect(formatSignedDb(1.5)).toBe('+1.50 dB');
    expect(formatSignedDb(-3)).toBe('-3.00 dB');
    expect(isLosslessCodec('FLAC')).toBe(true);
    expect(isLosslessCodec('MP3')).toBe(false);
    expect(isDsdCodec('DSF')).toBe(true);
    expect(
      getAlbumQualityInfo({
        isDsd: false,
        isHiRes: true,
        isLossless: true,
        bitDepth: 24,
        maxSampleRate: 96000,
        codecSummary: 'FLAC',
      }),
    ).toEqual({
      tier: 'Hi-Res Lossless',
      spec: '24-bit/96 kHz',
      isLossless: true,
      isHiRes: true,
    });
    expect(
      getAlbumQualityInfo({
        isDsd: true,
        isHiRes: true,
        isLossless: true,
        bitDepth: 1,
        maxSampleRate: 2_822_400,
        codecSummary: 'DSD',
      }),
    ).toEqual({
      tier: 'DSD',
      spec: '1-bit/2.82 MHz (DSD64)',
      isLossless: true,
      isHiRes: true,
    });
    expect(
      getAlbumQualityInfo({
        isDsd: false,
        isHiRes: false,
        isLossless: false,
        bitDepth: null,
        maxSampleRate: 44100,
        codecSummary: 'MP3',
      }),
    ).toEqual({
      tier: 'MP3',
      spec: '44.1 kHz',
      isLossless: false,
      isHiRes: false,
    });
    expect(
      getAlbumQualityInfo(
        {
          isDsd: false,
          isHiRes: false,
          isLossless: true,
          bitDepth: null,
          maxSampleRate: 44100,
          codecSummary: 'FLAC',
        },
        16,
      ),
    ).toEqual({
      tier: 'Lossless',
      spec: '16-bit/44.1 kHz',
      isLossless: true,
      isHiRes: false,
    });
  });
});

describe('buildAlbumGroups & applyBitDepthsToAlbums', () => {
  it('merges multi-disc CD1/CD2 subfolders into one album', () => {
    const tracks = [
      makeTrack({
        path: 'C:\\Music\\PF\\The Wall\\CD1\\01 In The Flesh.flac',
        album: 'The Wall',
        discNumber: 1,
        trackNumber: 1,
      }),
      makeTrack({
        path: 'C:\\Music\\PF\\The Wall\\CD2\\01 Hey You.flac',
        album: 'The Wall',
        discNumber: 2,
        trackNumber: 1,
      }),
    ];
    const albums = buildAlbumGroups(tracks);
    expect(albums).toHaveLength(1);
    expect(albums[0].discCount).toBe(2);
    expect(albums[0].trackCount).toBe(2);
  });

  it('splits overlapping masters in different folders and updates edition labels once bit-depth arrives', () => {
    const t16 = makeTrack({
      path: 'C:\\Music\\Daft Punk\\RAM_CD\\01 Give Life.flac',
      album: 'Random Access Memories',
      artist: 'Daft Punk',
      albumArtist: 'Daft Punk',
      sampleRate: 44100,
      trackNumber: 1,
    });
    const t24 = makeTrack({
      path: 'C:\\Music\\Daft Punk\\RAM_Master\\01 Give Life.flac',
      album: 'Random Access Memories',
      artist: 'Daft Punk',
      albumArtist: 'Daft Punk',
      sampleRate: 44100,
      trackNumber: 1,
    });

    const initial = buildAlbumGroups([t16, t24]);
    expect(initial).toHaveLength(2);

    const bitDepthMap = new Map<string, number>([
      [trackKey(t16), 16],
      [trackKey(t24), 24],
    ]);
    const patched = applyBitDepthsToAlbums(initial, bitDepthMap);

    const labels = patched.map((a) => a.editionLabel).sort();
    expect(labels).toEqual(['FLAC 16-bit 44.1k', 'FLAC 24-bit 44.1k']);
    expect(patched.find((a) => a.bitDepth === 24)?.searchBlob).toContain('24-bit');
  });
});
