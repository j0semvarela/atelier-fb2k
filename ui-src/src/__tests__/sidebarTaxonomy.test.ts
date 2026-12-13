import { describe, expect, it } from 'vitest';
import type { AlbumGroup } from '@/types/models';
import {
  buildArtistEntries,
  buildAudioFacetSections,
  buildGenreEntries,
} from '@/utils/sidebarTaxonomy';

function makeAlbum(overrides: Partial<AlbumGroup>): AlbumGroup {
  return {
    id: 'alb-1',
    title: 'Album One',
    artist: 'Artist A',
    year: '2020',
    yearNum: 2020,
    genre: 'Electronic',
    coverTrackPath: 'C:\\Music\\A\\1.flac',
    coverTrackSubsong: 0,
    tracks: [],
    trackCount: 10,
    discCount: 1,
    totalDuration: 2400,
    codecSummary: 'FLAC',
    maxSampleRate: 44100,
    bitDepth: 16,
    isLossless: true,
    isHiRes: false,
    isDsd: false,
    searchBlob: 'artist a album one',
    ...overrides,
  };
}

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
    const bjork = artists.find((a) => a.name === 'Björk')!;
    expect(bjork.albumCount).toBe(2);
    expect(bjork.trackCount).toBe(22);
  });

  it('aggregates genres by descending album count and falls back to Uncategorized', () => {
    const genres = buildGenreEntries(sampleAlbums);
    expect(genres[0]).toMatchObject({ name: 'Electronic', albumCount: 3 });
    expect(genres.some((g) => g.name === 'Uncategorized' && g.albumCount === 1)).toBe(true);
  });

  it('builds non-overlapping Resolution, Sample Rate, and Codec facet sections', () => {
    const sections = buildAudioFacetSections(sampleAlbums);
    expect(sections.map((s) => s.title)).toEqual(['Resolution', 'Sample Rate', 'Codec']);

    const resolution = sections[0].items;
    expect(resolution.find((i) => i.id === 'tier-hires')?.albumCount).toBe(2);
    expect(resolution.find((i) => i.id === 'tier-24bit')?.albumCount).toBe(1);
    expect(resolution.find((i) => i.id === 'tier-16bit')?.albumCount).toBe(1);
    expect(resolution.find((i) => i.id === 'tier-dsd')?.albumCount).toBe(1);
    expect(resolution.find((i) => i.id === 'tier-lossy')?.albumCount).toBe(1);
    expect(resolution.find((i) => i.id === 'tier-editions')?.albumCount).toBe(1);

    const rates = sections[1].items.map((i) => i.filter.value);
    expect(rates).toEqual(['2822400', '96000', '48000', '44100']);

    const codecs = sections[2].items.map((i) => i.filter.label);
    expect(codecs[0]).toBe('FLAC');
    expect(codecs).toContain('DSD');
    expect(codecs).toContain('MP3');
  });
});
