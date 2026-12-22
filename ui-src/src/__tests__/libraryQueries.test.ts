import { describe, expect, it } from 'vitest';
import type { AlbumGroup } from '@/types/models';
import { makeAlbum, makeTrack } from '@/__tests__/helpers/testFixtures';
import {
  ALPHABET,
  albumMatchesQuality,
  applySidebarFilter,
  buildTrackSearchIndex,
  getAlbumQualityTier,
  getBucketLetter,
  orderRecentAlbums,
  searchAlbums,
  searchTracks,
  tokenizeQuery,
} from '@/utils/libraryQueries';

describe('libraryQueries quality tiers & filtering', () => {
  const cdAlb = makeAlbum({ id: 'cd', bitDepth: 16, isLossless: true, isHiRes: false });
  const bit24Alb = makeAlbum({ id: 'b24', bitDepth: 24, isLossless: true, isHiRes: false });
  const hiresAlb = makeAlbum({
    id: 'hi',
    bitDepth: 24,
    maxSampleRate: 96000,
    isLossless: true,
    isHiRes: true,
  });
  const dsdAlb = makeAlbum({
    id: 'dsd',
    codecSummary: 'DSD',
    isLossless: true,
    isHiRes: true,
    isDsd: true,
  });
  const lossyAlb = makeAlbum({
    id: 'mp3',
    codecSummary: 'MP3',
    bitDepth: null,
    isLossless: false,
    isHiRes: false,
  });

  // --- Ola 4A: TM-021 (co-remediation with EM-043) ---
  it('classifies mutually-exclusive quality tiers accurately', () => {
    const mixedAlb = makeAlbum({
      id: 'mix',
      codecSummary: 'FLAC / MP3',
      bitDepth: null,
      isLossless: false,
      isMixedQuality: true,
      isHiRes: false,
    });
    expect(getAlbumQualityTier(cdAlb)).toBe('16bit');
    expect(getAlbumQualityTier(bit24Alb)).toBe('24bit');
    expect(getAlbumQualityTier(hiresAlb)).toBe('hires');
    expect(getAlbumQualityTier(dsdAlb)).toBe('dsd');
    expect(getAlbumQualityTier(mixedAlb)).toBe('mixed');
    expect(getAlbumQualityTier(lossyAlb)).toBe('lossy');

    expect(albumMatchesQuality(dsdAlb, 'dsd')).toBe(true);
    expect(albumMatchesQuality(hiresAlb, 'dsd')).toBe(false);
    expect(albumMatchesQuality(dsdAlb, 'hires')).toBe(false);
    expect(albumMatchesQuality(mixedAlb, 'lossy')).toBe(false);
    expect(albumMatchesQuality(mixedAlb, 'mixed')).toBe(true);
    expect(albumMatchesQuality(bit24Alb, '24bit')).toBe(true);
    expect(albumMatchesQuality(cdAlb, '24bit')).toBe(false);
  });

  it('orders recent albums uniquely and obeys limit', () => {
    const albumById = new Map<string, AlbumGroup>([
      ['a', cdAlb],
      ['b', bit24Alb],
      ['c', hiresAlb],
    ]);
    const trackToAlbumId = new Map<string, string>([
      ['t1', 'b'],
      ['t2', 'b'],
      ['t3', 'a'],
      ['t4', 'c'],
    ]);
    expect(
      orderRecentAlbums(['t1', 't2', 't3', 't4'], trackToAlbumId, albumById).map((x) => x.id),
    ).toEqual(['b24', 'cd', 'hi']);
    expect(
      orderRecentAlbums(['t1', 't2', 't3', 't4'], trackToAlbumId, albumById, 2).map((x) => x.id),
    ).toEqual(['b24', 'cd']);
  });

  it('filters favorites, artist, and multi-token search accurately', () => {
    const fav4 = makeAlbum({
      id: 'fav4',
      artist: 'Miles Davis',
      title: 'Kind of Blue',
      yearNum: 1959,
      searchBlob: 'miles davis kind of blue jazz 1959 flac',
      tracks: [makeTrack({ rating: 4 }), makeTrack({ rating: 4 })],
    });
    const fav5 = makeAlbum({
      id: 'fav5',
      artist: 'Miles Davis',
      title: 'In a Silent Way',
      yearNum: 1969,
      searchBlob: 'miles davis in a silent way jazz 1969 flac',
      tracks: [makeTrack({ rating: 5 })],
    });
    const unrated = makeAlbum({ id: 'unrated', tracks: [makeTrack({ rating: 0 })] });

    const favRes = applySidebarFilter(
      [fav4, unrated, fav5],
      { type: 'favorites', value: 'favorites', label: 'Favorites' },
      [],
    );
    expect(favRes.map((a) => a.id)).toEqual(['fav5', 'fav4']);

    const artistRes = applySidebarFilter(
      [fav4, unrated, fav5],
      { type: 'artist', value: 'miles davis', label: 'Miles Davis' },
      [],
    );
    expect(artistRes.map((a) => a.id)).toEqual(['fav5', 'fav4']);

    expect(searchAlbums([fav4, fav5], 'miles 1959').map((a) => a.id)).toEqual(['fav4']);
  });

  it('indexes and searches tracks with result cap', () => {
    const tracks = [
      makeTrack({ path: '1.flac', title: 'So What', artist: 'Miles Davis', album: 'Kind of Blue' }),
      makeTrack({
        path: '2.flac',
        title: 'Blue in Green',
        artist: 'Miles Davis',
        album: 'Kind of Blue',
      }),
      makeTrack({ path: '3.flac', title: '15 Step', artist: 'Radiohead', album: 'In Rainbows' }),
    ];
    const index = buildTrackSearchIndex(tracks);
    expect(searchTracks(tracks, index, 'miles green').map((t) => t.title)).toEqual([
      'Blue in Green',
    ]);
    expect(searchTracks(tracks, index, 'miles', 1)).toHaveLength(1);
  });

  it('normalizes diacritics and non-alpha initials into A–Z / # buckets', () => {
    expect(ALPHABET).toHaveLength(27);
    expect(ALPHABET[0]).toBe('#');
    expect(ALPHABET[26]).toBe('Z');
    expect(getBucketLetter('Björk')).toBe('B');
    expect(getBucketLetter('Árbol')).toBe('A');
    expect(getBucketLetter('  électricité')).toBe('E');
    expect(getBucketLetter('22, A Million')).toBe('#');
    expect(getBucketLetter('')).toBe('#');
  });

  it('applies quality, genre, samplerate, codec, editions, recent, null filters and empty search queries cleanly', () => {
    const jazz90 = makeAlbum({
      id: 'j90',
      genre: 'Jazz / Fusion',
      yearNum: 1994,
      year: '1994',
      maxSampleRate: 96000,
      codecSummary: 'FLAC',
      editionLabel: 'FLAC 24-bit 96k',
    });
    const rock00 = makeAlbum({
      id: 'r00',
      genre: 'Rock',
      yearNum: 2003,
      year: '2003',
      maxSampleRate: 44100,
      codecSummary: 'ALAC',
    });
    const all = [cdAlb, bit24Alb, hiresAlb, dsdAlb, lossyAlb, jazz90, rock00];

    expect(applySidebarFilter(all, null, [])).toEqual(all);
    expect(
      applySidebarFilter(all, { type: 'recent', value: 'recent', label: 'Recent' }, [rock00]),
    ).toEqual([rock00]);
    expect(
      applySidebarFilter(
        all,
        { type: 'genre', value: 'jazz / fusion', label: 'Jazz / Fusion' },
        [],
      ).map((a) => a.id),
    ).toEqual(['j90']);
    expect(
      applySidebarFilter(all, { type: 'samplerate', value: '96000', label: '96 kHz' }, []).some(
        (a) => a.id === 'j90',
      ),
    ).toBe(true);
    expect(
      applySidebarFilter(all, { type: 'codec', value: 'alac', label: 'ALAC' }, []).map((a) => a.id),
    ).toEqual(['r00']);
    expect(
      applySidebarFilter(all, { type: 'editions', value: 'editions', label: 'Editions' }, []).map(
        (a) => a.id,
      ),
    ).toEqual(['j90']);
    expect(
      applySidebarFilter(all, { type: 'quality', value: 'hires', label: 'Hi-Res' }, []).map(
        (a) => a.id,
      ),
    ).toEqual(['hi']);
    expect(albumMatchesQuality(cdAlb, '16bit')).toBe(true);
    expect(albumMatchesQuality(lossyAlb, '16bit')).toBe(false);
    expect(albumMatchesQuality(lossyAlb, 'lossy')).toBe(true);
    expect(albumMatchesQuality(cdAlb, 'all')).toBe(true);
    expect(searchAlbums(all, '   ')).toEqual(all);
    expect(searchTracks([], [], '   ')).toEqual([]);
  });

  // --- Ola 4A: EM-043, EM-094, EM-096, TM-051 ---
  it('[EM-094][TM-051] tokenizes and searches albums/tracks diacritic-insensitively', () => {
    expect(tokenizeQuery('  José   Björk  ')).toEqual(['jose', 'bjork']);
    expect(tokenizeQuery('   ')).toEqual([]);

    const joseAlb = makeAlbum({
      id: 'jose',
      artist: 'José González',
      searchBlob: 'josé gonzález veneer 2003 flac',
    });
    const bjorkAlb = makeAlbum({
      id: 'bjork',
      artist: 'Björk',
      searchBlob: 'björk homogenic 1997 flac',
    });
    expect(searchAlbums([joseAlb, bjorkAlb], 'Jose').map((a) => a.id)).toEqual(['jose']);
    expect(searchAlbums([joseAlb, bjorkAlb], 'Bjork').map((a) => a.id)).toEqual(['bjork']);

    const tracks = [
      makeTrack({ path: '1.flac', title: 'Heartbeats', artist: 'José González', album: 'Veneer' }),
      makeTrack({ path: '2.flac', title: 'Jóga', artist: 'Björk', album: 'Homogenic' }),
    ];
    const index = buildTrackSearchIndex(tracks);
    expect(searchTracks(tracks, index, 'Jose').map((t) => t.artist)).toEqual(['José González']);
    expect(searchTracks(tracks, index, 'Bjork Joga').map((t) => t.title)).toEqual(['Jóga']);
  });

  it('[EM-043][EM-096] matches 3rd codec and secondary sample rate from album tracks', () => {
    const triMulti = makeAlbum({
      id: 'tm1',
      codecSummary: 'FLAC / MP3',
      maxSampleRate: 96000,
      minSampleRate: 44100,
      hasMixedSampleRates: true,
      tracks: [
        makeTrack({ path: 'C:\\TM\\1.flac', codec: 'FLAC', sampleRate: 44100 }),
        makeTrack({ path: 'C:\\TM\\2.mp3', codec: 'MP3', sampleRate: 44100 }),
        makeTrack({ path: 'C:\\TM\\3.wav', codec: 'WAV', sampleRate: 96000 }),
      ],
    });
    expect(
      applySidebarFilter([triMulti], { type: 'codec', value: 'wav', label: 'WAV' }, []).map(
        (a) => a.id,
      ),
    ).toEqual(['tm1']);
    expect(
      applySidebarFilter(
        [triMulti],
        { type: 'samplerate', value: '44100', label: '44.1 kHz' },
        [],
      ).map((a) => a.id),
    ).toEqual(['tm1']);
  });
});
