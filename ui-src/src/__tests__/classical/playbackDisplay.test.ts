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

  it('resolves O(1) indexed classical tracks with movement progress, work, composer, and deduplicated credits', () => {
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
    expect(meta?.movementProgressLabel).toBe('II. Molto vivace · Mov. 2 de 4');
    expect(meta?.creditsLine).toBe(
      'Berliner Philharmoniker · Herbert von Karajan · Gundula Janowitz',
    );
    expect(meta?.creditsLine).not.toContain('Beethoven');
    expect(meta?.albumDir).toBe('D:\\Classical\\Beethoven9');
  });

  it('omits "Mov. 1 de 1" for single-movement works and omits redundant movement title equal to workTitle', () => {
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
    ]);

    const index = buildClassicalIndex(
      normalizeClassicalTracks([singleTrackDistinct, singleTrackSame], rawTags),
    );

    const distinctMeta = resolveClassicalPlaybackMeta(singleTrackDistinct, index);
    expect(distinctMeta?.movementPosition).toBe(1);
    expect(distinctMeta?.movementTotal).toBe(1);
    expect(distinctMeta?.movementProgressLabel).toBe('III. Clair de lune');
    expect(distinctMeta?.movementProgressLabel).not.toContain('Mov. 1 de 1');

    const sameMeta = resolveClassicalPlaybackMeta(singleTrackSame, index);
    expect(sameMeta?.movementTotal).toBe(1);
    expect(sameMeta?.movementProgressLabel).toBe('');
    expect(sameMeta?.creditsLine).toBe('New York Philharmonic · Leonard Bernstein');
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
    expect(meta?.creditsLine).toBe('Wiener Philharmoniker');
    expect(meta?.albumDir).toBe('D:\\Classical\\Mozart');
  });
});
