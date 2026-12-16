import { describe, expect, it } from 'vitest';
import type { Track } from '@/types/models';
import {
  applyBitDepthsToAlbums,
  buildAlbumGroups,
  checkLosslessCodec,
  formatDuration,
  formatLongDuration,
  formatSampleRate,
  formatSignedDb,
  getAlbumQualityInfo,
  isDsdCodec,
  isHiResQuality,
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

describe('lossless classification, mixed albums & honest Hi-Res rules', () => {
  it('prioritizes $info(encoding) over codec name and uses strict word-boundary fallback regex', () => {
    // Priority to host encoding: WavPack lossy/hybrid MUST be false
    expect(checkLosslessCodec('WavPack', 'lossy')).toBe(false);
    expect(checkLosslessCodec('WavPack', 'lossless')).toBe(true);
    expect(isLosslessCodec('FLAC', 'lossy')).toBe(false);
    expect(isLosslessCodec('UnknownContainer', 'lossless')).toBe(true);

    // No false positives on ADPCM / DPCM / lossy WMA / lossy DTS
    expect(checkLosslessCodec('ADPCM')).toBe(false);
    expect(checkLosslessCodec('IMA ADPCM')).toBe(false);
    expect(checkLosslessCodec('MS-ADPCM')).toBe(false);
    expect(checkLosslessCodec('DPCM')).toBe(false);
    expect(checkLosslessCodec('WMA')).toBe(false);
    expect(checkLosslessCodec('WMA Pro')).toBe(false);
    expect(checkLosslessCodec('DTS')).toBe(false);
    expect(checkLosslessCodec('DTS-HD HRA')).toBe(false);
    expect(checkLosslessCodec('MP3')).toBe(false);
    expect(checkLosslessCodec('AAC')).toBe(false);
    expect(checkLosslessCodec('Opus')).toBe(false);

    // Recognizes genuine lossless codecs when encoding is unavailable
    expect(checkLosslessCodec('WMA Lossless')).toBe(true);
    expect(checkLosslessCodec('WMA 9.2 Lossless')).toBe(true);
    expect(checkLosslessCodec('OptimFROG')).toBe(true);
    expect(checkLosslessCodec('MLP')).toBe(true);
    expect(checkLosslessCodec('TrueHD')).toBe(true);
    expect(checkLosslessCodec('Dolby TrueHD')).toBe(true);
    expect(checkLosslessCodec('ALS')).toBe(true);
    expect(checkLosslessCodec('MPEG-4 ALS')).toBe(true);
    expect(checkLosslessCodec('DTS-HD MA')).toBe(true);
    expect(checkLosslessCodec('DTS-HD Master Audio')).toBe(true);
    expect(checkLosslessCodec('PCM')).toBe(true);
    expect(checkLosslessCodec('LPCM')).toBe(true);
    expect(checkLosslessCodec("Monkey's Audio")).toBe(true);
  });

  it('never marks a mixed lossless + lossy album as Lossless or Hi-Res', () => {
    const flacTrack = makeTrack({
      path: 'C:\\Music\\Mix\\Album\\01 Intro.flac',
      album: 'Mixed Album',
      codec: 'FLAC',
      sampleRate: 96000,
      trackNumber: 1,
    });
    const mp3Track = makeTrack({
      path: 'C:\\Music\\Mix\\Album\\02 Bonus.mp3',
      album: 'Mixed Album',
      codec: 'MP3',
      sampleRate: 44100,
      trackNumber: 2,
    });

    const [album] = buildAlbumGroups([flacTrack, mp3Track]);
    expect(album.isLossless).toBe(false);
    expect(album.isMixedQuality).toBe(true);
    expect(album.isHiRes).toBe(false);

    const quality = getAlbumQualityInfo(album);
    expect(quality.isLossless).toBe(false);
    expect(quality.isHiRes).toBe(false);
    expect(quality.tier).toBe('Mixed');
    expect(quality.isMixedQuality).toBe(true);
  });

  it('honors encodingByPath in buildAlbumGroups so lossy WavPack albums are not marked Lossless', () => {
    const t1 = makeTrack({
      path: 'C:\\Music\\WV\\01.wv',
      album: 'Hybrid WV',
      codec: 'WavPack',
      sampleRate: 96000,
      trackNumber: 1,
    });
    const encodingMap = new Map<string, string>([[trackKey(t1), 'lossy']]);
    const [album] = buildAlbumGroups([t1], undefined, encodingMap);
    expect(album.isLossless).toBe(false);
    expect(album.isHiRes).toBe(false);
  });

  it('never creates Frankenstein bitDepth/maxSampleRate specs for heterogeneous sample rate albums', () => {
    const t1 = makeTrack({
      path: 'C:\\Music\\Hetero\\01 Redbook.flac',
      album: 'Heterogeneous Release',
      codec: 'FLAC',
      sampleRate: 44100,
      trackNumber: 1,
    });
    const t2 = makeTrack({
      path: 'C:\\Music\\Hetero\\02 Bonus.flac',
      album: 'Heterogeneous Release',
      codec: 'FLAC',
      sampleRate: 96000,
      trackNumber: 2,
    });

    const bitDepthMap = new Map<string, number>([[trackKey(t1), 16]]);
    const [initial] = buildAlbumGroups([t1, t2]);
    expect(initial.hasMixedSampleRates).toBe(true);
    expect(initial.bitDepth).toBeNull();

    // Even after library probes Track 1's bitDepth (16-bit), it MUST NOT attach 16-bit onto 96 kHz
    const [patched] = applyBitDepthsToAlbums([initial], bitDepthMap);
    expect(patched.bitDepth).toBeNull();

    // Even if AlbumDetailPanel passes Track 1's overrideBitDepth (16), spec MUST NOT be "16-bit/96 kHz"
    const quality = getAlbumQualityInfo(patched, 16);
    expect(quality.spec).not.toContain('16-bit/96');
    expect(quality.spec).toBe('44.1 kHz – 96 kHz');
  });

  it('rejects 16-bit / 96 kHz as Hi-Res Lossless once bitDepth is known while preserving 24-bit / 96 kHz and unprobed library badges', () => {
    const t16_96 = makeTrack({
      path: 'C:\\Music\\Test\\16_96\\01.flac',
      album: 'Sixteen NinetySix',
      codec: 'FLAC',
      sampleRate: 96000,
    });
    const t24_96 = makeTrack({
      path: 'C:\\Music\\Test\\24_96\\01.flac',
      album: 'TwentyFour NinetySix',
      codec: 'FLAC',
      sampleRate: 96000,
    });

    // Before library background bit-depth probe finishes: provisionally Hi-Res so LibraryView badges render
    const initial = buildAlbumGroups([t16_96, t24_96]);
    const alb16Before = initial.find((a) => a.title === 'Sixteen NinetySix')!;
    const alb24Before = initial.find((a) => a.title === 'TwentyFour NinetySix')!;
    expect(alb16Before.bitDepth).toBeNull();
    expect(alb16Before.isHiRes).toBe(true);
    expect(alb24Before.isHiRes).toBe(true);

    // Override bitDepth = 16 in getAlbumQualityInfo immediately rejects Hi-Res Lossless
    expect(getAlbumQualityInfo(alb16Before, 16)).toEqual({
      tier: 'Lossless',
      spec: '16-bit/96 kHz',
      isLossless: true,
      isHiRes: false,
    });

    // Once background probe resolves real bit depths: 16-bit/96k is downgraded, 24-bit/96k stays Hi-Res
    const bitDepthMap = new Map<string, number>([
      [trackKey(t16_96), 16],
      [trackKey(t24_96), 24],
    ]);
    const patched = applyBitDepthsToAlbums(initial, bitDepthMap);
    const alb16After = patched.find((a) => a.title === 'Sixteen NinetySix')!;
    const alb24After = patched.find((a) => a.title === 'TwentyFour NinetySix')!;

    expect(alb16After.bitDepth).toBe(16);
    expect(alb16After.isHiRes).toBe(false);
    expect(getAlbumQualityInfo(alb16After)).toEqual({
      tier: 'Lossless',
      spec: '16-bit/96 kHz',
      isLossless: true,
      isHiRes: false,
    });

    expect(alb24After.bitDepth).toBe(24);
    expect(alb24After.isHiRes).toBe(true);
    expect(getAlbumQualityInfo(alb24After)).toEqual({
      tier: 'Hi-Res Lossless',
      spec: '24-bit/96 kHz',
      isLossless: true,
      isHiRes: true,
    });

    expect(isHiResQuality(true, false, 96000, 16)).toBe(false);
    expect(isHiResQuality(true, false, 96000, 24)).toBe(true);
    expect(isHiResQuality(true, false, 48000, 24)).toBe(false);
    expect(isHiResQuality(true, true, 2_822_400, 1)).toBe(true);
    expect(isHiResQuality(false, false, 96000, 24)).toBe(false);
  });
});
