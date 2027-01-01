import { describe, expect, it } from 'vitest';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import {
  buildClassicalIndex,
  normalizeClassicalTracks,
  resolveClassicalPlaybackMeta,
  type ClassicalRawTags,
  type PartitionDecision,
} from '@/classical';
import { trackKey } from '@/utils/format';

function makeBeethovenNineTracks() {
  const base = {
    artist: 'Berliner Philharmoniker',
    artists: ['Berliner Philharmoniker'],
    album: 'Beethoven: Symphony No. 9',
    albumArtist: 'Herbert von Karajan',
    albumArtists: ['Herbert von Karajan'],
    genre: 'Classical',
    date: '1963',
    discNumber: 1,
    sampleRate: 96000,
    codec: 'FLAC',
  };

  return [
    makeTrack({
      ...base,
      path: 'D:\\Classical\\Beethoven9\\01.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\01.flac',
      title: 'I. Allegro ma non troppo, un poco maestoso',
      trackNumber: 1,
      duration: 940,
    }),
    makeTrack({
      ...base,
      path: 'D:\\Classical\\Beethoven9\\02.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\02.flac',
      title: 'II. Molto vivace',
      trackNumber: 2,
      duration: 645,
    }),
    makeTrack({
      ...base,
      path: 'D:\\Classical\\Beethoven9\\03.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\03.flac',
      title: 'III. Adagio molto e cantabile',
      trackNumber: 3,
      duration: 912,
    }),
    makeTrack({
      ...base,
      path: 'D:\\Classical\\Beethoven9\\04.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\04.flac',
      title: 'IV. Presto – Allegro assai',
      trackNumber: 4,
      duration: 1420,
    }),
  ];
}

describe('resolveClassicalPlaybackMeta', () => {
  it('returns null for null tracks or standard non-classical tracks', () => {
    const emptyIndex = buildClassicalIndex([]);
    const standardTrack = makeTrack({
      path: 'C:\\Music\\Rock\\01.flac',
      title: 'Nude',
      artist: 'Radiohead',
      album: 'In Rainbows',
      genre: 'Alternative Rock',
    });
    const decisions = new Map<string, PartitionDecision>([
      [trackKey(standardTrack), { mode: 'standard', reason: 'default-standard' }],
    ]);

    expect(resolveClassicalPlaybackMeta(null, emptyIndex, decisions)).toBeNull();
    expect(resolveClassicalPlaybackMeta(standardTrack, emptyIndex, decisions)).toBeNull();
    expect(resolveClassicalPlaybackMeta(standardTrack, null, null)).toBeNull();
  });

  it('resolves O(1) indexed classical tracks with clean movement title (no Mov. X of/de Y) and credits ordered soloists -> conductors -> ensembles', () => {
    const tracks = makeBeethovenNineTracks();
    const rawTags = new Map<string, ClassicalRawTags>(
      tracks.map((tr) => [
        trackKey(tr),
        {
          composer: 'Ludwig van Beethoven',
          work: 'Symphony No. 9 in D minor, Op. 125',
          movementName: tr.title,
          orchestra: 'Berliner Philharmoniker',
          conductor: 'Herbert von Karajan',
          performer: 'Ludwig van Beethoven; Gundula Janowitz',
        },
      ]),
    );

    const index = buildClassicalIndex(normalizeClassicalTracks(tracks, rawTags));
    const meta = resolveClassicalPlaybackMeta(tracks[1], index);

    expect(meta).not.toBeNull();
    expect(meta?.composerName).toBe('Ludwig van Beethoven');
    expect(meta?.workTitle).toBe('Symphony No. 9 in D minor, Op. 125');
    expect(meta?.movementTitle).toBe('II. Molto vivace');
    expect(meta?.movementPosition).toBe(2);
    expect(meta?.movementTotal).toBe(4);
    expect(meta?.movementProgressLabel).toBe('II. Molto vivace');
    expect(meta?.movementProgressLabel).not.toMatch(/Mov\.\s*\d+/i);
    expect(meta?.creditsList).toEqual([
      'Gundula Janowitz',
      'Herbert von Karajan',
      'Berliner Philharmoniker',
    ]);
    expect(meta?.primaryCredits).toEqual([
      'Gundula Janowitz',
      'Herbert von Karajan',
      'Berliner Philharmoniker',
    ]);
    expect(meta?.overflowCreditsCount).toBe(0);
    expect(meta?.creditsLine).toBe(
      'Gundula Janowitz · Herbert von Karajan · Berliner Philharmoniker',
    );
    expect(meta?.creditsLine).not.toContain('Beethoven');
    expect(meta?.albumDir).toBe('D:\\Classical\\Beethoven9');
  });

  it('caps primaryCredits at 3 and reports exact overflowCreditsCount for large ensembles', () => {
    const tracks = makeBeethovenNineTracks();
    const rawTags = new Map<string, ClassicalRawTags>(
      tracks.map((tr) => [
        trackKey(tr),
        {
          composer: 'Ludwig van Beethoven',
          work: 'Symphony No. 9 in D minor, Op. 125',
          movementName: tr.title,
          orchestra: 'Berliner Philharmoniker',
          conductor: 'Herbert von Karajan',
          performer: 'Gundula Janowitz; Hilde Rössl-Majdan; Waldemar Kmentt; Walter Berry',
        },
      ]),
    );

    const index = buildClassicalIndex(normalizeClassicalTracks(tracks, rawTags));
    const meta = resolveClassicalPlaybackMeta(tracks[3], index);

    expect(meta?.creditsList).toEqual([
      'Gundula Janowitz',
      'Hilde Rössl-Majdan',
      'Waldemar Kmentt',
      'Walter Berry',
      'Herbert von Karajan',
      'Berliner Philharmoniker',
    ]);
    expect(meta?.primaryCredits).toEqual([
      'Gundula Janowitz',
      'Hilde Rössl-Majdan',
      'Waldemar Kmentt',
    ]);
    expect(meta?.overflowCreditsCount).toBe(3);
  });

  it('keeps clean movement title for single-movement excerpts and returns empty label when movement matches workTitle or is not a real movement', () => {
    const singleTrackDistinct = makeTrack({
      path: 'D:\\Classical\\Debussy\\01.flac',
      absolutePath: 'D:\\Classical\\Debussy\\01.flac',
      title: 'Clair de lune',
      artist: 'Arturo Benedetti Michelangeli',
      artists: ['Arturo Benedetti Michelangeli'],
      album: 'Debussy: Suite bergamasque',
      albumArtist: 'Claude Debussy',
      albumArtists: ['Claude Debussy'],
      genre: 'Classical',
      trackNumber: 1,
    });
    const singleTrackSame = makeTrack({
      path: 'D:\\Classical\\Barber\\01.flac',
      absolutePath: 'D:\\Classical\\Barber\\01.flac',
      title: 'Adagio for Strings, Op. 11',
      artist: 'New York Philharmonic',
      artists: ['New York Philharmonic'],
      album: 'Barber: Adagio',
      albumArtist: 'Leonard Bernstein',
      albumArtists: ['Leonard Bernstein'],
      genre: 'Classical',
      trackNumber: 1,
    });
    const singleTrackNonMovement = makeTrack({
      path: 'D:\\Classical\\Satie\\01.flac',
      absolutePath: 'D:\\Classical\\Satie\\01.flac',
      title: 'Bonus Track Version',
      artist: 'Alexandre Tharaud',
      artists: ['Alexandre Tharaud'],
      album: 'Satie: Avant-dernières pensées',
      albumArtist: 'Erik Satie',
      albumArtists: ['Erik Satie'],
      genre: 'Classical',
      trackNumber: 1,
    });

    const rawTags = new Map<string, ClassicalRawTags>([
      [
        trackKey(singleTrackDistinct),
        {
          composer: 'Claude Debussy',
          work: 'Suite bergamasque, L. 75',
          movementName: 'III. Clair de lune',
          performer: 'Arturo Benedetti Michelangeli',
        },
      ],
      [
        trackKey(singleTrackSame),
        {
          composer: 'Samuel Barber',
          work: 'Adagio for Strings, Op. 11',
          movementName: 'Adagio for Strings, Op. 11',
          orchestra: 'New York Philharmonic',
          conductor: 'Leonard Bernstein',
        },
      ],
      [
        trackKey(singleTrackNonMovement),
        {
          composer: 'Erik Satie',
          work: 'Gymnopédie No. 1',
          movementName: 'Remastered Edition',
          performer: 'Alexandre Tharaud',
        },
      ],
    ]);

    const index = buildClassicalIndex(
      normalizeClassicalTracks(
        [singleTrackDistinct, singleTrackSame, singleTrackNonMovement],
        rawTags,
      ),
    );

    const distinctMeta = resolveClassicalPlaybackMeta(singleTrackDistinct, index);
    expect(distinctMeta?.movementPosition).toBe(1);
    expect(distinctMeta?.movementTotal).toBe(1);
    expect(distinctMeta?.movementProgressLabel).toBe('III. Clair de lune');

    const sameMeta = resolveClassicalPlaybackMeta(singleTrackSame, index);
    expect(sameMeta?.movementTotal).toBe(1);
    expect(sameMeta?.movementProgressLabel).toBe('');
    expect(sameMeta?.creditsList).toEqual(['Leonard Bernstein', 'New York Philharmonic']);
    expect(sameMeta?.creditsLine).toBe('Leonard Bernstein · New York Philharmonic');

    const nonMovMeta = resolveClassicalPlaybackMeta(singleTrackNonMovement, index);
    expect(nonMovMeta?.movementProgressLabel).toBe('');
  });

  it('falls back cleanly to single-track normalization when classified as classical but not yet in classicalIndex', () => {
    const unindexedClassical = makeTrack({
      path: 'D:\\Classical\\Mozart\\01.flac',
      absolutePath: 'D:\\Classical\\Mozart\\01.flac',
      title: 'Symphony No. 41 in C major, K. 551: I. Allegro vivace',
      artist: 'Wiener Philharmoniker',
      artists: ['Wiener Philharmoniker'],
      album: 'Mozart: Jupiter Symphony',
      albumArtist: 'Wolfgang Amadeus Mozart',
      albumArtists: ['Wolfgang Amadeus Mozart'],
      genre: 'Classical',
    });

    const emptyIndex = buildClassicalIndex([]);
    const decisions = new Map<string, PartitionDecision>([
      [trackKey(unindexedClassical), { mode: 'classical', reason: 'folder-root' }],
    ]);

    const meta = resolveClassicalPlaybackMeta(unindexedClassical, emptyIndex, decisions);
    expect(meta).not.toBeNull();
    expect(meta?.composerName).toBe('Wolfgang Amadeus Mozart');
    expect(meta?.workTitle).toBe('Symphony No. 41 in C major, K. 551');
    expect(meta?.movementTitle).toBe('I. Allegro vivace');
    expect(meta?.movementPosition).toBe(1);
    expect(meta?.movementTotal).toBe(1);
    expect(meta?.movementProgressLabel).toBe('I. Allegro vivace');
    expect(meta?.creditsList).toEqual(['Wiener Philharmoniker']);
    expect(meta?.primaryCredits).toEqual(['Wiener Philharmoniker']);
    expect(meta?.overflowCreditsCount).toBe(0);
    expect(meta?.creditsLine).toBe('Wiener Philharmoniker');
    expect(meta?.albumDir).toBe('D:\\Classical\\Mozart');
  });

  it('strips remaster, studio, and recording edition suffixes from movementProgressLabel while keeping editorialNote for tooltips', () => {
    const tracks = [
      makeTrack({
        path: 'D:\\Classical\\Rubinstein\\01.flac',
        absolutePath: 'D:\\Classical\\Rubinstein\\01.flac',
        title: 'I. Allegro maestoso (2022 Remastered, Studio 1961)',
        artist: 'Arthur Rubinstein',
        album: 'Chopin: Piano Concerto No. 1',
        albumArtist: 'Arthur Rubinstein',
        genre: 'Classical',
        trackNumber: 1,
      }),
      makeTrack({
        path: 'D:\\Classical\\Rubinstein\\02.flac',
        absolutePath: 'D:\\Classical\\Rubinstein\\02.flac',
        title: 'II. Romanze - Larghetto [Remastered]',
        artist: 'Arthur Rubinstein',
        album: 'Chopin: Piano Concerto No. 1',
        albumArtist: 'Arthur Rubinstein',
        genre: 'Classical',
        trackNumber: 2,
      }),
    ];

    const rawTags = new Map<string, ClassicalRawTags>([
      [
        trackKey(tracks[0]),
        {
          composer: 'Frédéric Chopin',
          work: 'Piano Concerto No. 1 in E minor, Op. 11',
          movementName: 'I. Allegro maestoso (2022 Remastered, Studio 1961)',
        },
      ],
      [
        trackKey(tracks[1]),
        {
          composer: 'Frédéric Chopin',
          work: 'Piano Concerto No. 1 in E minor, Op. 11',
          movementName: 'II. Romanze - Larghetto [Remastered]',
        },
      ],
    ]);

    const index = buildClassicalIndex(normalizeClassicalTracks(tracks, rawTags));

    const m1 = resolveClassicalPlaybackMeta(tracks[0], index);
    expect(m1?.movementProgressLabel).toBe('I. Allegro maestoso');
    expect(m1?.editorialNote).toBe('2022 Remastered, Studio 1961');

    const m2 = resolveClassicalPlaybackMeta(tracks[1], index);
    expect(m2?.movementProgressLabel).toBe('II. Romanze - Larghetto');
    expect(m2?.editorialNote).toBe('Remastered');
  });
});
