import { describe, expect, it } from 'vitest';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import {
  DSD_CODEC_RE,
  LOSSLESS_CODEC_RE,
  applyBitDepthsToAlbums,
  buildAlbumGroups,
  extractYear,
  formatBitrate,
  formatChannels,
  formatDuration,
  formatLongDuration,
  formatSampleRate,
  formatSignedDb,
  formatTotalDuration,
  getAlbumKey,
  getAlbumQualityInfo,
  getArtistKey,
  getParentDir,
  getTrackQualityInfo,
  isDsdCodec,
  isEffectiveLossless,
  isHiResQuality,
  isLosslessCodec,
  normalizeBufferMs,
  resolveAlbumQualityWithEncodings,
  sortAlbums,
  trackKey,
  trackToContextHandle,
} from '@/utils/format';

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
    expect(isLosslessCodec('WavPack', 'lossy')).toBe(false);
    expect(isLosslessCodec('WavPack', 'lossless')).toBe(true);
    expect(isLosslessCodec('FLAC', 'lossy')).toBe(false);
    expect(isLosslessCodec('UnknownContainer', 'lossless')).toBe(true);

    // No false positives on ADPCM / DPCM / lossy WMA / lossy DTS
    expect(isLosslessCodec('ADPCM')).toBe(false);
    expect(isLosslessCodec('IMA ADPCM')).toBe(false);
    expect(isLosslessCodec('MS-ADPCM')).toBe(false);
    expect(isLosslessCodec('DPCM')).toBe(false);
    expect(isLosslessCodec('WMA')).toBe(false);
    expect(isLosslessCodec('WMA Pro')).toBe(false);
    expect(isLosslessCodec('DTS')).toBe(false);
    expect(isLosslessCodec('DTS-HD HRA')).toBe(false);
    expect(isLosslessCodec('MP3')).toBe(false);
    expect(isLosslessCodec('AAC')).toBe(false);
    expect(isLosslessCodec('Opus')).toBe(false);

    // Recognizes genuine lossless codecs when encoding is unavailable
    expect(isLosslessCodec('WMA Lossless')).toBe(true);
    expect(isLosslessCodec('WMA 9.2 Lossless')).toBe(true);
    expect(isLosslessCodec('OptimFROG')).toBe(true);
    expect(isLosslessCodec('MLP')).toBe(true);
    expect(isLosslessCodec('TrueHD')).toBe(true);
    expect(isLosslessCodec('Dolby TrueHD')).toBe(true);
    expect(isLosslessCodec('ALS')).toBe(true);
    expect(isLosslessCodec('MPEG-4 ALS')).toBe(true);
    expect(isLosslessCodec('DTS-HD MA')).toBe(true);
    expect(isLosslessCodec('DTS-HD Master Audio')).toBe(true);
    expect(isLosslessCodec('PCM')).toBe(true);
    expect(isLosslessCodec('LPCM')).toBe(true);
    expect(isLosslessCodec("Monkey's Audio")).toBe(true);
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
    const alb16Before = initial.find((a) => a.title === 'Sixteen NinetySix');
    const alb24Before = initial.find((a) => a.title === 'TwentyFour NinetySix');
    expect(alb16Before).toBeDefined();
    expect(alb24Before).toBeDefined();
    if (!alb16Before || !alb24Before) return;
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
    const alb16After = patched.find((a) => a.title === 'Sixteen NinetySix');
    const alb24After = patched.find((a) => a.title === 'TwentyFour NinetySix');
    expect(alb16After).toBeDefined();
    expect(alb24After).toBeDefined();
    if (!alb16After || !alb24After) return;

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

  // --- Ola 4A: EM-042, EM-043, EM-046, EM-093, EM-094, EM-096, TM-005 (kills 11.7B:M05), TM-024, TM-051 ---
  it('[TM-005][EM-046] builds distinct idempotent trackKey values for CUE subsongs and normalizes invalid subsongs', () => {
    const cue0 = trackKey({ path: 'C:\\Music\\Album.cue', subsong: 0 });
    const cue1 = trackKey({ path: 'C:\\Music\\Album.cue', subsong: 1 });
    const cue2 = trackKey({ path: 'C:\\Music\\Album.cue', subsong: 2 });
    expect(cue0).toBe('C:\\Music\\Album.cue');
    expect(cue1).toBe('C:\\Music\\Album.cue|subsong:1');
    expect(cue2).toBe('C:\\Music\\Album.cue|subsong:2');
    expect(cue1).not.toBe(cue0);
    expect(cue2).not.toBe(cue1);

    // Idempotent when |subsong:N is already present and never appends negative subsong
    expect(trackKey({ path: 'C:\\Music\\Album.cue|subsong:2', subsong: 2 })).toBe(
      'C:\\Music\\Album.cue|subsong:2',
    );
    expect(trackKey({ path: 'C:\\Music\\Album.cue', subsong: -1 })).toBe('C:\\Music\\Album.cue');
    expect(trackKey({ path: 'C:\\Music\\Album.cue', subsong: 1.5 })).toBe('C:\\Music\\Album.cue');

    expect(trackToContextHandle({ path: 'C:\\Music\\Album.cue', subsong: 3 })).toEqual({
      path: 'C:\\Music\\Album.cue',
      subsong: 3,
    });
    expect(trackToContextHandle({ path: 'C:\\Music\\Album.cue', subsong: -1 })).toEqual({
      path: 'C:\\Music\\Album.cue',
      subsong: 0,
    });
    expect(trackToContextHandle({ path: 'C:\\Music\\Album.cue', subsong: 2.7 })).toEqual({
      path: 'C:\\Music\\Album.cue',
      subsong: 0,
    });
  });

  it('[EM-042][TM-024] never contaminates MP3 track without encodingByPath entry with cover track lossless encoding', () => {
    const flacTrack = makeTrack({
      path: 'C:\\Music\\Mix2\\01 Intro.flac',
      album: 'Mixed Unprobed MP3',
      codec: 'FLAC',
      sampleRate: 96000,
      trackNumber: 1,
    });
    const mp3Track = makeTrack({
      path: 'C:\\Music\\Mix2\\02 Outro.mp3',
      album: 'Mixed Unprobed MP3',
      codec: 'MP3',
      sampleRate: 44100,
      trackNumber: 2,
    });
    const initial = buildAlbumGroups([flacTrack, mp3Track]);
    const encOnlyTrack1 = new Map<string, string>([[trackKey(flacTrack), 'lossless']]);
    const [patched] = applyBitDepthsToAlbums(initial, new Map(), encOnlyTrack1);
    expect(patched.isLossless).toBe(false);
    expect(patched.isMixedQuality).toBe(true);
    expect(patched.isHiRes).toBe(false);
  });

  it('[EM-043] preserves all 3 codecs without truncating codecSummary to 2 items', () => {
    const tracks = [
      makeTrack({
        path: 'C:\\Music\\Tri\\01.flac',
        album: 'Tri Codec',
        codec: 'FLAC',
        trackNumber: 1,
      }),
      makeTrack({
        path: 'C:\\Music\\Tri\\02.mp3',
        album: 'Tri Codec',
        codec: 'MP3',
        trackNumber: 2,
      }),
      makeTrack({
        path: 'C:\\Music\\Tri\\03.wav',
        album: 'Tri Codec',
        codec: 'WAV',
        trackNumber: 3,
      }),
    ];
    const [album] = buildAlbumGroups(tracks);
    expect(album.codecSummary).toBe('FLAC / MP3 / WAV');
  });

  it('[EM-093][TM-051] guards non-finite/negative values in formatters, years, normalizeBufferMs, and sortAlbums', () => {
    expect(formatTotalDuration(0)).toBe('0 min');
    expect(formatTotalDuration(3600)).toBe('1 hr');
    expect(formatTotalDuration(5400)).toBe('1 hr 30 min');
    expect(formatTotalDuration(Number.NaN)).toBe('0 min');

    expect(formatSampleRate(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatSampleRate(Number.NaN)).toBe('');
    expect(formatSampleRate(-44100)).toBe('');

    expect(formatBitrate(320.4)).toBe('320 kbps');
    expect(formatBitrate(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatBitrate(Number.NaN)).toBe('');
    expect(formatBitrate(-128)).toBe('');

    expect(formatChannels(1)).toBe('Mono');
    expect(formatChannels(2)).toBe('Stereo');
    expect(formatChannels(6)).toBe('5.1');
    expect(formatChannels(8)).toBe('7.1');
    expect(formatChannels(4)).toBe('4ch');
    expect(formatChannels(-1)).toBe('');
    expect(formatChannels(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatChannels(49.9)).toBe('');

    expect(extractYear('2024-03-15')).toBe('2024');
    expect(extractYear('1959')).toBe('1959');
    expect(extractYear('0000')).toBe('');
    expect(extractYear('99')).toBe('');
    expect(extractYear('abc')).toBe('');
    expect(extractYear(undefined)).toBe('');

    // LHP-12 seconds contract + explicit ms compatibility without 1000x jump at 49.9 vs 50
    expect(normalizeBufferMs(1)).toBe(1000);
    expect(normalizeBufferMs(0.25)).toBe(250);
    expect(normalizeBufferMs(1000)).toBe(1000);
    expect(normalizeBufferMs(Number.NaN)).toBe(0);
    expect(normalizeBufferMs(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeBufferMs(-1)).toBe(0);
    expect(Math.abs(normalizeBufferMs(49.9) - normalizeBufferMs(50))).toBeLessThanOrEqual(1);

    const a2020 = buildAlbumGroups([
      makeTrack({ path: 'C:\\A\\1.flac', album: 'A2020', date: '2020' }),
    ])[0];
    const aNaN = {
      ...buildAlbumGroups([makeTrack({ path: 'C:\\B\\1.flac', album: 'ANaN', date: '' })])[0],
      yearNum: Number.NaN,
    };
    const a1999 = buildAlbumGroups([
      makeTrack({ path: 'C:\\C\\1.flac', album: 'A1999', date: '1999' }),
    ])[0];
    expect(sortAlbums([aNaN, a1999, a2020], 'year-desc').map((a) => a.title)).toEqual([
      'A2020',
      'A1999',
      'ANaN',
    ]);
    expect(sortAlbums([aNaN, a2020, a1999], 'year-asc').map((a) => a.title)).toEqual([
      'A1999',
      'A2020',
      'ANaN',
    ]);
  });

  it('[EM-094][TM-051] handles Windows roots, UNC roots, POSIX roots, and HTTP URLs in getParentDir', () => {
    expect(getParentDir('C:\\file.flac')).toBe('C:\\');
    expect(getParentDir('C:\\Music\\Album\\01.flac')).toBe('C:\\Music\\Album');
    expect(getParentDir('file:///C:/Music/01.flac')).toBe('C:/Music');
    expect(getParentDir('http://stream/live')).toBe('');
    expect(getParentDir('https://radio.example/stream.mp3')).toBe('');
    expect(getParentDir('/single.flac')).toBe('/');
    expect(getParentDir('/music/album/01.flac')).toBe('/music/album');
    expect(getParentDir('\\\\server\\share\\file.flac')).toBe('\\\\server\\share');
    expect(getParentDir('\\\\server\\share\\sub\\file.flac')).toBe('\\\\server\\share\\sub');
    expect(getParentDir(undefined)).toBe('');
  });

  it('[EM-096][TM-051] recognizes Wave64/W64 in LOSSLESS_CODEC_RE and tests DSD_CODEC_RE, getAlbumKey, getArtistKey', () => {
    expect(LOSSLESS_CODEC_RE.test('Wave64')).toBe(true);
    expect(LOSSLESS_CODEC_RE.test('W64')).toBe(true);
    expect(LOSSLESS_CODEC_RE.test('FLAC')).toBe(true);
    expect(LOSSLESS_CODEC_RE.test('MP3')).toBe(false);

    expect(DSD_CODEC_RE.test('DSF')).toBe(true);
    expect(DSD_CODEC_RE.test('DFF')).toBe(true);
    expect(DSD_CODEC_RE.test('DSD64')).toBe(true);
    expect(DSD_CODEC_RE.test('FLAC')).toBe(false);

    expect(
      getAlbumKey({ album: ' Kind of Blue ', albumArtist: ' Miles Davis ', artist: 'Other' }),
    ).toBe('miles davis|||kind of blue');
    expect(getArtistKey({ albumArtist: '', artist: '  Björk  ' })).toBe('björk');
    expect(getArtistKey({ albumArtist: '', artist: '' })).toBe('unknown artist');
  });

  it('[EM-095] propagates optional Track.albumId onto AlbumGroup', () => {
    const tWithId = makeTrack({
      path: 'C:\\Id\\1.flac',
      album: 'Opaque Album',
      albumId: 'opaque-42',
    });
    const [albWithId] = buildAlbumGroups([tWithId]);
    expect(albWithId.albumId).toBe('opaque-42');

    const tNoId = makeTrack({ path: 'C:\\NoId\\1.flac', album: 'Plain Album' });
    const [albNoId] = buildAlbumGroups([tNoId]);
    expect(albNoId.albumId).toBeUndefined();
  });

  // --- Ola 8: TM-049 (strictly locale-independent collation invariants; format.ts uses Intl.Collator(undefined)) ---
  it('[TM-049] enforces locale-independent natural, case-insensitive, diacritic, and idempotent sort invariants in sortAlbums', () => {
    const albumOf = (title: string, artist: string, date = '2020') =>
      buildAlbumGroups([
        makeTrack({
          path: `C:\\Collate\\${artist}_${title}.flac`,
          album: title,
          artist,
          albumArtist: artist,
          date,
        }),
      ])[0];

    const aAccent = albumOf('Álamo', 'Zed');
    const bPlain = albumOf('Bravo', 'Alpha');
    const eAccent = albumOf('Élan', 'Mid');
    const fPlain = albumOf('Fable', 'Mid');
    const num2 = albumOf('Album 2', 'Artist');
    const num10 = albumOf('Album 10', 'Artist');
    const tieLower = albumOf('echo', 'Beta');
    const tieUpper = albumOf('ECHO', 'Alpha');

    const once = sortAlbums(
      [fPlain, num10, bPlain, tieLower, num2, eAccent, tieUpper, aAccent],
      'album-asc',
    );
    const titles = once.map((a) => a.title);

    // Strictly locale-independent diacritic ordering (never asserts divergent Ñ vs Nb order)
    expect(titles.indexOf('Álamo')).toBeLessThan(titles.indexOf('Bravo'));
    expect(titles.indexOf('Élan')).toBeLessThan(titles.indexOf('Fable'));

    // Numeric ordering: 2 precedes 10
    expect(titles.indexOf('Album 2')).toBeLessThan(titles.indexOf('Album 10'));

    // Case-insensitive title tie broken deterministically by artist ('Alpha' before 'Beta')
    const idxUpper = titles.indexOf('ECHO');
    const idxLower = titles.indexOf('echo');
    expect(idxUpper).toBeGreaterThanOrEqual(0);
    expect(idxLower).toBe(idxUpper + 1);
    expect(once[idxUpper].artist).toBe('Alpha');
    expect(once[idxLower].artist).toBe('Beta');

    // Idempotence: sorting an already-sorted list produces the exact same sequence
    const twice = sortAlbums(once, 'album-asc');
    expect(twice.map((a) => `${a.title}|${a.artist}`)).toEqual(
      once.map((a) => `${a.title}|${a.artist}`),
    );
  });
});

describe('track and album quality helpers (AUD-014 / AUD-015)', () => {
  it('evaluates isEffectiveLossless across native DSD, lossy-tagged DSD, lossless, and lossy tracks', () => {
    expect(isEffectiveLossless('DSD64')).toBe(true);
    expect(isEffectiveLossless('DSD64', 'lossless')).toBe(true);
    expect(isEffectiveLossless('DSD64', ' lossy ')).toBe(false);
    expect(isEffectiveLossless('RAW', undefined, true)).toBe(true);
    expect(isEffectiveLossless('RAW', 'LOSSY', true)).toBe(false);
    expect(isEffectiveLossless('FLAC')).toBe(true);
    expect(isEffectiveLossless('MP3')).toBe(false);
    expect(isEffectiveLossless('M4A', 'lossless')).toBe(true);
    expect(isEffectiveLossless('FLAC', 'lossy')).toBe(false);
  });

  it('derives TrackQualityInfo for DSD, Hi-Res Lossless, standard Lossless, lossy, and empty/fallback inputs', () => {
    expect(
      getTrackQualityInfo({
        codec: 'DSD64',
        sampleRate: 2_822_400,
        bitDepth: 1,
      }),
    ).toEqual({
      isDsd: true,
      isLossless: true,
      qualityTierLabel: 'DSD',
      qualitySpecLabel: '1-bit/2.82 MHz (DSD64)',
    });

    expect(
      getTrackQualityInfo({
        codec: 'PCM',
        sampleRate: 2_822_400,
        bitDepth: null,
      }),
    ).toEqual({
      isDsd: true,
      isLossless: true,
      qualityTierLabel: 'DSD',
      qualitySpecLabel: '2.82 MHz (DSD64)',
    });

    expect(
      getTrackQualityInfo({
        codec: 'DSD128',
        encoding: 'lossy',
        sampleRate: 5_644_800,
      }),
    ).toEqual({
      isDsd: true,
      isLossless: false,
      qualityTierLabel: 'DSD',
      qualitySpecLabel: '5.64 MHz (DSD128)',
    });

    expect(
      getTrackQualityInfo({
        codec: 'FLAC',
        sampleRate: 96000,
        bitDepth: 24,
      }),
    ).toEqual({
      isDsd: false,
      isLossless: true,
      qualityTierLabel: 'Hi-Res Lossless',
      qualitySpecLabel: '24-bit/96 kHz',
    });

    expect(
      getTrackQualityInfo({
        fallbackCodec: 'flac',
        fallbackSampleRate: 44100,
        bitDepth: 0,
      }),
    ).toEqual({
      isDsd: false,
      isLossless: true,
      qualityTierLabel: 'Lossless',
      qualitySpecLabel: '44.1 kHz',
    });

    expect(
      getTrackQualityInfo({
        codec: 'MP3',
        encoding: 'lossy',
        sampleRate: 44100,
      }),
    ).toEqual({
      isDsd: false,
      isLossless: false,
      qualityTierLabel: 'MP3',
      qualitySpecLabel: '44.1 kHz',
    });

    expect(getTrackQualityInfo({ sampleRate: 44100 })).toEqual({
      isDsd: false,
      isLossless: false,
      qualityTierLabel: '',
      qualitySpecLabel: '',
    });

    expect(getTrackQualityInfo({ codec: 'FLAC', sampleRate: 0 })).toEqual({
      isDsd: false,
      isLossless: true,
      qualityTierLabel: 'Lossless',
      qualitySpecLabel: '',
    });
  });

  it('resolves album quality with Record encodingByPath (lossless, mixed, DSD, Hi-Res, path fallback, empty tracks)', () => {
    const t1 = makeTrack({
      path: 'C:\\Music\\Alac\\1.m4a',
      album: 'ALAC Album',
      codec: 'AAC',
      sampleRate: 96000,
    });
    const t2 = makeTrack({
      path: 'C:\\Music\\Alac\\2.m4a',
      album: 'ALAC Album',
      codec: 'AAC',
      sampleRate: 96000,
    });
    const [baseAlbum] = buildAlbumGroups([t1, t2]);

    // No-op when encoding map/record is missing or empty
    expect(resolveAlbumQualityWithEncodings(baseAlbum, undefined)).toBe(baseAlbum);
    expect(resolveAlbumQualityWithEncodings(baseAlbum, {})).toBe(baseAlbum);
    expect(resolveAlbumQualityWithEncodings(baseAlbum, new Map())).toBe(baseAlbum);

    // 100% lossless via trackKey + raw track.path fallback, preserving Hi-Res flag when album.isHiRes
    const hiResBase = { ...baseAlbum, isHiRes: true };
    const resolvedAllLossless = resolveAlbumQualityWithEncodings(hiResBase, {
      [trackKey(t1)]: 'lossless',
      [t2.path]: 'lossless',
    });
    expect(resolvedAllLossless.isLossless).toBe(true);
    expect(resolvedAllLossless.isMixedQuality).toBe(false);
    expect(resolvedAllLossless.isDsd).toBe(false);
    expect(resolvedAllLossless.isHiRes).toBe(true);

    // Standard-rate lossless is not Hi-Res even if album.isHiRes was set
    const stdRateBase = { ...hiResBase, maxSampleRate: 44100 };
    const resolvedStdRate = resolveAlbumQualityWithEncodings(stdRateBase, {
      [trackKey(t1)]: 'lossless',
      [trackKey(t2)]: 'lossless',
    });
    expect(resolvedStdRate.isLossless).toBe(true);
    expect(resolvedStdRate.isHiRes).toBe(false);

    // Mixed quality album when one track is overridden as lossy
    const resolvedMixed = resolveAlbumQualityWithEncodings(hiResBase, {
      [trackKey(t1)]: 'lossless',
      [trackKey(t2)]: 'lossy',
    });
    expect(resolvedMixed.isLossless).toBe(false);
    expect(resolvedMixed.isMixedQuality).toBe(true);
    expect(resolvedMixed.isDsd).toBe(false);
    expect(resolvedMixed.isHiRes).toBe(false);

    // 100% DSD album
    const dsdTrack = makeTrack({
      path: 'C:\\Music\\Dsd\\1.dsf',
      album: 'DSD Album',
      codec: 'DSD64',
      sampleRate: 2_822_400,
    });
    const [dsdAlbum] = buildAlbumGroups([dsdTrack]);
    const resolvedDsd = resolveAlbumQualityWithEncodings(dsdAlbum, {
      [trackKey(dsdTrack)]: 'lossless',
    });
    expect(resolvedDsd.isLossless).toBe(true);
    expect(resolvedDsd.isDsd).toBe(true);
    expect(resolvedDsd.isHiRes).toBe(true);
    expect(resolvedDsd.isMixedQuality).toBe(false);

    // Empty tracks in non-coverFallback mode recomputes all flags to false
    const emptyAlbum = { ...hiResBase, tracks: [] };
    const resolvedEmpty = resolveAlbumQualityWithEncodings(emptyAlbum, {
      'C:\\Other\\1.flac': 'lossless',
    });
    expect(resolvedEmpty).not.toBe(emptyAlbum);
    expect(resolvedEmpty.isLossless).toBe(false);
    expect(resolvedEmpty.isMixedQuality).toBe(false);
    expect(resolvedEmpty.isDsd).toBe(false);
    expect(resolvedEmpty.isHiRes).toBe(false);
  });

  it('resolves album quality with ReadonlyMap and fallbackToCoverEncoding parity', () => {
    const t1 = makeTrack({
      path: 'C:\\Music\\Carousel\\1.m4a',
      album: 'Carousel Album',
      codec: 'AAC',
      sampleRate: 48000,
    });
    const t2 = makeTrack({
      path: 'C:\\Music\\Carousel\\2.m4a',
      album: 'Carousel Album',
      codec: 'AAC',
      sampleRate: 48000,
    });
    const [album] = buildAlbumGroups([t1, t2]);

    // Unmatched map or empty tracks returns original album reference unchanged
    const unmatchedMap = new Map([['C:\\Unrelated\\1.flac#0', 'lossless']]);
    expect(
      resolveAlbumQualityWithEncodings(album, unmatchedMap, { fallbackToCoverEncoding: true }),
    ).toBe(album);

    const emptyAlbum = { ...album, tracks: [] };
    const coverMap = new Map([[trackKey(t1), 'lossless']]);
    expect(
      resolveAlbumQualityWithEncodings(emptyAlbum, coverMap, { fallbackToCoverEncoding: true }),
    ).toBe(emptyAlbum);

    // Cover encoding propagates to subsequent tracks without explicit entries
    const resolvedViaCover = resolveAlbumQualityWithEncodings(album, coverMap, {
      fallbackToCoverEncoding: true,
    });
    expect(resolvedViaCover.isLossless).toBe(true);
    expect(resolvedViaCover.isMixedQuality).toBe(false);

    // Per-track entry overrides cover encoding and marks mixed quality
    const mixedMap = new Map([
      [trackKey(t1), 'lossless'],
      [trackKey(t2), 'lossy'],
    ]);
    const resolvedMixed = resolveAlbumQualityWithEncodings(album, mixedMap, {
      fallbackToCoverEncoding: true,
    });
    expect(resolvedMixed.isLossless).toBe(false);
    expect(resolvedMixed.isMixedQuality).toBe(true);

    // Match on non-first track without cover entry still resolves
    const secondOnlyMap = new Map([[trackKey(t2), 'lossless']]);
    const resolvedSecondOnly = resolveAlbumQualityWithEncodings(album, secondOnlyMap, {
      fallbackToCoverEncoding: true,
    });
    expect(resolvedSecondOnly.isLossless).toBe(false);
    expect(resolvedSecondOnly.isMixedQuality).toBe(true);
  });
});
