import { describe, expect, it } from 'vitest';
import type { AlbumGroup } from '@/types/models';
import { makeAlbum, makeTrack } from '@/__tests__/helpers/testFixtures';
import {
  buildArtistEntries,
  buildAudioFacetSections,
  buildGenreEntries,
} from '@/utils/sidebarTaxonomy';

describe('sidebarTaxonomy builders', () => {
  const sampleAlbums: AlbumGroup[] = [
    makeAlbum({
      id: 'a1',
      artist: 'Björk',
      genre: 'Electronic',
      trackCount: 10,
      maxSampleRate: 44100,
      bitDepth: 16,
    }),
    makeAlbum({
      id: 'a2',
      artist: 'Björk',
      genre: 'Electronic',
      trackCount: 12,
      maxSampleRate: 96000,
      bitDepth: 24,
      isHiRes: true,
      editionLabel: '24-bit Master',
    }),
    makeAlbum({
      id: 'a3',
      artist: 'Miles Davis',
      genre: 'Jazz',
      trackCount: 5,
      maxSampleRate: 2_822_400,
      bitDepth: 1,
      isHiRes: true,
      isDsd: true,
      codecSummary: 'DSD',
    }),
    makeAlbum({
      id: 'a4',
      artist: 'Kanye West',
      genre: '',
      trackCount: 10,
      maxSampleRate: 48000,
      bitDepth: 24,
      codecSummary: 'FLAC',
    }),
    makeAlbum({
      id: 'a5',
      artist: 'Daft Punk',
      genre: 'Electronic',
      trackCount: 13,
      maxSampleRate: 44100,
      bitDepth: null,
      isLossless: false,
      codecSummary: 'MP3',
    }),
  ];

  it('aggregates artists case-insensitively and sorts naturally', () => {
    const artists = buildArtistEntries(sampleAlbums);
    expect(artists.map((a) => a.name)).toEqual(['Björk', 'Daft Punk', 'Kanye West', 'Miles Davis']);
    const bjork = artists.find((a) => a.name === 'Björk');
    expect(bjork).toBeDefined();
    expect(bjork?.albumCount).toBe(2);
    expect(bjork?.trackCount).toBe(22);
  });

  it('aggregates genres by descending album count and falls back to Uncategorized', () => {
    const genres = buildGenreEntries(sampleAlbums);
    expect(genres[0]).toMatchObject({ name: 'Electronic', albumCount: 3 });
    expect(genres.some((g) => g.name === 'Uncategorized' && g.albumCount === 1)).toBe(true);
  });

  // --- Ola 4A: TM-021 (co-remediation with EM-043) ---
  it('builds non-overlapping Resolution, Sample Rate, and Codec facet sections', () => {
    const sections = buildAudioFacetSections(sampleAlbums);
    expect(sections.map((s) => s.title)).toEqual(['Resolution', 'Sample Rate', 'Codec']);

    const resolution = sections[0].items;
    expect(resolution.find((i) => i.id === 'tier-hires')?.albumCount).toBe(1);
    expect(resolution.find((i) => i.id === 'tier-24bit')?.albumCount).toBe(1);
    expect(resolution.find((i) => i.id === 'tier-16bit')?.albumCount).toBe(1);
    expect(resolution.find((i) => i.id === 'tier-dsd')?.albumCount).toBe(1);
    expect(resolution.find((i) => i.id === 'tier-lossy')?.albumCount).toBe(1);
    expect(resolution.find((i) => i.id === 'tier-editions')?.albumCount).toBe(1);

    const disjointTotal = resolution
      .filter((i) => i.id !== 'tier-editions')
      .reduce((sum, item) => sum + item.albumCount, 0);
    expect(disjointTotal).toBe(sampleAlbums.length);

    const rates = sections[1].items.map((i) => i.filter.value);
    expect(rates).toEqual(['2822400', '96000', '48000', '44100']);

    const codecs = sections[2].items.map((i) => i.filter.label);
    expect(codecs[0]).toBe('FLAC');
    expect(codecs).toContain('DSD');
    expect(codecs).toContain('MP3');
  });

  // --- Ola 4A: EM-043, TM-021 ---
  it('[EM-043][TM-021] keeps mixed-quality albums out of tier-lossy and indexes all 3 codecs from tracks', () => {
    const mixedAlb = makeAlbum({
      id: 'mix-1',
      isLossless: false,
      isMixedQuality: true,
      isHiRes: false,
      isDsd: false,
      bitDepth: null,
      codecSummary: 'FLAC / MP3',
      tracks: [
        makeTrack({ path: 'C:\\Mix\\1.flac', codec: 'FLAC', sampleRate: 44100 }),
        makeTrack({ path: 'C:\\Mix\\2.mp3', codec: 'MP3', sampleRate: 44100 }),
        makeTrack({ path: 'C:\\Mix\\3.wav', codec: 'WAV', sampleRate: 48000 }),
      ],
    });
    const sections = buildAudioFacetSections([mixedAlb]);
    const resolution = sections.find((s) => s.title === 'Resolution')?.items ?? [];
    expect(resolution.find((i) => i.id === 'tier-lossy')).toBeUndefined();
    const disjointTotal = resolution
      .filter((i) => i.id !== 'tier-editions')
      .reduce((sum, item) => sum + item.albumCount, 0);
    expect(disjointTotal).toBe(1);

    const codecLabels = (sections.find((s) => s.title === 'Codec')?.items ?? []).map(
      (i) => i.filter.label,
    );
    expect(codecLabels).toEqual(expect.arrayContaining(['FLAC', 'MP3', 'WAV']));
  });

  // --- Ola 4A: EM-094 ---
  it('[EM-094] trims artist whitespace and splits multi-artist and multi-genre tags consistently', () => {
    const albums = [
      makeAlbum({ id: 'm1', artist: '  Miles Davis  ', genre: 'Rock, Indie', trackCount: 4 }),
      makeAlbum({ id: 'm2', artist: 'Miles Davis', genre: 'Indie', trackCount: 6 }),
      makeAlbum({ id: 'm3', artist: 'Artist A; Artist B', genre: 'Jazz; Ambient', trackCount: 5 }),
    ];
    const artists = buildArtistEntries(albums);
    const miles = artists.find((a) => a.name === 'Miles Davis');
    expect(miles?.albumCount).toBe(2);
    expect(miles?.trackCount).toBe(10);
    expect(artists.find((a) => a.name === 'Artist A')?.albumCount).toBe(1);
    expect(artists.find((a) => a.name === 'Artist B')?.albumCount).toBe(1);

    const genres = buildGenreEntries(albums);
    expect(genres.find((g) => g.name === 'Indie')?.albumCount).toBe(2);
    expect(genres.find((g) => g.name === 'Rock')?.albumCount).toBe(1);
    expect(genres.find((g) => g.name === 'Jazz')?.albumCount).toBe(1);
    expect(genres.find((g) => g.name === 'Ambient')?.albumCount).toBe(1);
  });

  // --- Ola 4A: EM-096 ---
  it('[EM-096] indexes every distinct sample rate present in tracks of a multi-rate album', () => {
    const multiRate = makeAlbum({
      id: 'mr1',
      maxSampleRate: 96000,
      minSampleRate: 44100,
      hasMixedSampleRates: true,
      tracks: [
        makeTrack({ path: 'C:\\MR\\1.flac', sampleRate: 44100 }),
        makeTrack({ path: 'C:\\MR\\2.flac', sampleRate: 96000 }),
      ],
    });
    const sections = buildAudioFacetSections([multiRate]);
    const srSection = sections.find((s) => s.title === 'Sample Rate');
    const srValues = srSection?.items.map((i) => i.filter.value) ?? [];
    expect(srValues).toEqual(['96000', '44100']);
  });

  // --- Ola 8: TM-049 (strictly locale-independent collation invariants; sidebarTaxonomy.ts uses Intl.Collator(undefined)) ---
  it('[TM-049] preserves locale-independent diacritic, numeric, case-insensitive, and idempotent ordering in sidebarTaxonomy', () => {
    const albums = [
      makeAlbum({ id: 'c1', artist: 'Fable', genre: 'Vol 10' }),
      makeAlbum({ id: 'c2', artist: 'Élan', genre: 'Vol 2' }),
      makeAlbum({ id: 'c3', artist: 'Bravo', genre: 'Beta' }),
      makeAlbum({ id: 'c4', artist: 'Álamo', genre: 'alpha' }),
    ];

    const artists1 = buildArtistEntries(albums).map((a) => a.name);
    const artists2 = buildArtistEntries([...albums].reverse()).map((a) => a.name);
    expect(artists1).toEqual(artists2);
    expect(artists1.indexOf('Álamo')).toBeLessThan(artists1.indexOf('Bravo'));
    expect(artists1.indexOf('Élan')).toBeLessThan(artists1.indexOf('Fable'));

    // Equal albumCount genres break ties using numeric + case-insensitive collator
    const genres1 = buildGenreEntries(albums).map((g) => g.name);
    const genres2 = buildGenreEntries([...albums].reverse()).map((g) => g.name);
    expect(genres1).toEqual(genres2);
    expect(genres1.indexOf('alpha')).toBeLessThan(genres1.indexOf('Beta'));
    expect(genres1.indexOf('Vol 2')).toBeLessThan(genres1.indexOf('Vol 10'));
  });
});
