import { describe, expect, it } from 'vitest';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import { buildClassicalIndex } from '@/classical/classicalIndex';
import { COMPOSER_DICTIONARY } from '@/classical/composerDictionary';
import { normalizeClassicalTracks } from '@/classical/normalizer';
import { searchClassicalIndex } from '@/classical/search';
import type { ClassicalForm, ClassicalRawTags, NormalizedClassicalTrack } from '@/classical/types';

function createRichLibraryIndex() {
  const tracks = [
    // 1. Beethoven Symphony No. 9 — Karajan 1963 (24/96)
    makeTrack({
      path: 'C:\\Classical\\Beethoven\\Sym9-Karajan\\01.flac',
      title: 'I. Allegro ma non troppo',
      album: 'Beethoven: Symphony No. 9 (Karajan 1963)',
      albumArtist: 'Herbert von Karajan; Berliner Philharmoniker',
      genre: 'Classical',
      date: '1963',
      discNumber: 1,
      trackNumber: 1,
      duration: 920,
      sampleRate: 96000,
    }),
    makeTrack({
      path: 'C:\\Classical\\Beethoven\\Sym9-Karajan\\02.flac',
      title: 'II. Molto vivace',
      album: 'Beethoven: Symphony No. 9 (Karajan 1963)',
      albumArtist: 'Herbert von Karajan; Berliner Philharmoniker',
      genre: 'Classical',
      date: '1963',
      discNumber: 1,
      trackNumber: 2,
      duration: 615,
      sampleRate: 96000,
    }),
    // 2. Beethoven Symphony No. 9 — Bernstein 1989 (16/44.1)
    makeTrack({
      path: 'C:\\Classical\\Beethoven\\Sym9-Bernstein\\01.flac',
      title: 'I. Allegro ma non troppo',
      album: 'Beethoven: Sinfonía nº 9 (Bernstein 1989)',
      albumArtist: 'Leonard Bernstein',
      genre: 'Classical',
      date: '1989',
      discNumber: 1,
      trackNumber: 1,
      duration: 980,
      sampleRate: 44100,
    }),
    // 3. Beethoven Symphony No. 5 — Karajan 1969 (trap for numeric token "9" inside "1969")
    makeTrack({
      path: 'C:\\Classical\\Beethoven\\Sym5-Karajan\\01.flac',
      title: 'I. Allegro con brio',
      album: 'Beethoven: Symphony No. 5 (Karajan 1969)',
      albumArtist: 'Herbert von Karajan; Berliner Philharmoniker',
      genre: 'Classical',
      date: '1969',
      discNumber: 1,
      trackNumber: 1,
      duration: 440,
      sampleRate: 44100,
    }),
    // 4. J.S. Bach Cello Suite No. 1, BWV 1007 — Rostropovich
    makeTrack({
      path: 'C:\\Classical\\Bach\\CelloSuites\\01.flac',
      title: 'I. Prélude',
      album: 'Bach: Six Cello Suites',
      albumArtist: 'Mstislav Rostropovich',
      genre: 'Baroque',
      date: '1991',
      discNumber: 1,
      trackNumber: 1,
      duration: 165,
      sampleRate: 44100,
    }),
    // 5. Mozart Symphony No. 40, K. 550 — Karl Böhm
    makeTrack({
      path: 'C:\\Classical\\Mozart\\Sym40-Bohm\\01.flac',
      title: 'I. Molto allegro',
      album: 'Mozart: Late Symphonies',
      albumArtist: 'Karl Böhm; Wiener Philharmoniker',
      genre: 'Classical',
      date: '1976',
      discNumber: 1,
      trackNumber: 1,
      duration: 485,
      sampleRate: 96000,
    }),
    // 6. Dvořák Symphony No. 9 "From the New World", Op. 95 — Rafael Kubelík
    makeTrack({
      path: 'C:\\Classical\\Dvorak\\Sym9-Kubelik\\01.flac',
      title: 'I. Adagio – Allegro molto',
      album: 'Dvořák: Sinfonía nº 9 "Del Nuevo Mundo"',
      albumArtist: 'Rafael Kubelík; Berliner Philharmoniker',
      genre: 'Romantic',
      date: '1973',
      discNumber: 1,
      trackNumber: 1,
      duration: 560,
      sampleRate: 44100,
    }),
  ];

  const rawTags = new Map<string, ClassicalRawTags>([
    [
      tracks[0].path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        movementName: 'I. Allegro ma non troppo',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
    [
      tracks[1].path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        movementName: 'II. Molto vivace',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
    [
      tracks[2].path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Sinfonía nº 9 en re menor, Op. 125',
        movementName: 'I. Allegro ma non troppo',
        conductor: 'Leonard Bernstein',
        orchestra: 'Bavarian Radio Symphony Orchestra',
        bitDepth: 16,
        encoding: 'lossless',
      },
    ],
    [
      tracks[3].path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 5 in C minor, Op. 67',
        movementName: 'I. Allegro con brio',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 16,
        encoding: 'lossless',
      },
    ],
    [
      tracks[4].path,
      {
        composer: 'Johann Sebastian Bach',
        work: 'Cello Suite No. 1 in G major, BWV 1007',
        movementName: 'I. Prélude',
        performer: 'Mstislav Rostropovich',
        bitDepth: 16,
        encoding: 'lossless',
      },
    ],
    [
      tracks[5].path,
      {
        composer: 'Wolfgang Amadeus Mozart',
        work: 'Symphony No. 40 in G minor, K. 550',
        movementName: 'I. Molto allegro',
        conductor: 'Karl Böhm',
        orchestra: 'Wiener Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
    [
      tracks[6].path,
      {
        composer: 'Antonín Dvořák',
        work: 'Sinfonía nº 9 en mi menor, Op. 95',
        movementName: 'I. Adagio – Allegro molto',
        conductor: 'Rafael Kubelík',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 16,
        encoding: 'lossless',
      },
    ],
  ]);

  return buildClassicalIndex(normalizeClassicalTracks(tracks, rawTags));
}

describe('classical/search — searchClassicalIndex', () => {
  it('returns empty collections immediately for empty or whitespace queries', () => {
    const index = createRichLibraryIndex();
    for (const q of ['', '   ', '   ...  ']) {
      const res = searchClassicalIndex(index, q);
      expect(res).toEqual({
        query: q,
        composers: [],
        works: [],
        recordings: [],
        performers: [],
        albums: [],
        totalMatches: 0,
      });
    }
  });

  it('matches "Beethoven 9 Karajan" strictly on Karajan Beethoven 9 and excludes Bernstein and Beethoven 5 (1969)', () => {
    const index = createRichLibraryIndex();
    const res = searchClassicalIndex(index, 'Beethoven 9 Karajan');

    expect(res.recordings).toHaveLength(1);
    expect(res.recordings[0].workKey).toBe('ludwig-van-beethoven::op-125');
    expect(res.recordings[0].conductors).toEqual(['Herbert von Karajan']);
    expect(res.recordings[0].year).toBe('1963');

    // Works includes Beethoven Symphony No. 9, NOT Symphony No. 5
    expect(res.works).toHaveLength(1);
    expect(res.works[0].workKey).toBe('ludwig-van-beethoven::op-125');

    // Albums includes Karajan's Beethoven 9 album only
    expect(res.albums).toHaveLength(1);
    expect(res.albums[0].title).toContain('Karajan 1963');
  });

  it('does not falsely combine facets across different recordings of the same work', () => {
    const index = createRichLibraryIndex();
    // Karajan is 1963, Bernstein is 1989 -> no single recording has both Karajan and 1989
    const res = searchClassicalIndex(index, 'Beethoven 9 Karajan 1989');
    expect(res.recordings).toHaveLength(0);
    expect(res.works).toHaveLength(0);
  });

  it('matches "bwv 1007", "bwv1007", "bach cello", and composer aliases like "JS Bach"', () => {
    const index = createRichLibraryIndex();

    const byCatalog = searchClassicalIndex(index, 'bwv 1007');
    expect(byCatalog.works).toHaveLength(1);
    expect(byCatalog.works[0].workKey).toBe('johann-sebastian-bach::bwv-1007');
    expect(byCatalog.recordings).toHaveLength(1);

    const byCompact = searchClassicalIndex(index, 'bwv1007');
    expect(byCompact.works).toHaveLength(1);
    expect(byCompact.works[0].workKey).toBe('johann-sebastian-bach::bwv-1007');

    const byCello = searchClassicalIndex(index, 'bach cello');
    expect(byCello.works).toHaveLength(1);
    expect(byCello.works[0].title).toContain('Cello Suite No. 1');
    expect(byCello.recordings).toHaveLength(1);
    expect(byCello.recordings[0].soloists).toContain('Mstislav Rostropovich');

    const byAlias = searchClassicalIndex(index, 'JS Bach');
    expect(byAlias.composers.map((c) => c.id)).toContain('johann-sebastian-bach');
    expect(byAlias.works.map((w) => w.workKey)).toContain('johann-sebastian-bach::bwv-1007');
  });

  it('handles diacritics, punctuation, catalog variants, and multilingual forms/periods', () => {
    const index = createRichLibraryIndex();

    // Accent-insensitive Spanish "Sinfonia 9" matches both "Sinfonía nº 9" and English "Symphony No. 9"
    const sinfonia9 = searchClassicalIndex(index, 'Sinfonia 9');
    expect(sinfonia9.works.map((w) => w.workKey)).toContain('ludwig-van-beethoven::op-125');
    expect(sinfonia9.works.map((w) => w.workKey)).toContain('antonin-dvorak::op-95');

    // Catalog punctuation omitted ("Op 125" <-> "Op. 125", "KV 550" <-> "K. 550")
    const op125 = searchClassicalIndex(index, 'Op 125');
    expect(op125.works.map((w) => w.workKey)).toEqual(['ludwig-van-beethoven::op-125']);
    expect(op125.recordings).toHaveLength(2);

    const kv550 = searchClassicalIndex(index, 'KV 550');
    expect(kv550.works.map((w) => w.workKey)).toEqual(['wolfgang-amadeus-mozart::k-550']);

    // Diacritic-insensitive composer & conductor ("Dvorak Kubelik", "Bohm")
    const dvorak = searchClassicalIndex(index, 'Dvorak Kubelik');
    expect(dvorak.recordings).toHaveLength(1);
    expect(dvorak.recordings[0].composerId).toBe('antonin-dvorak');

    const bohm = searchClassicalIndex(index, 'Bohm Mozart');
    expect(bohm.recordings).toHaveLength(1);
    expect(bohm.recordings[0].conductors).toEqual(['Karl Böhm']);

    // Multilingual period query ("barroco bach")
    const baroque = searchClassicalIndex(index, 'barroco bach');
    expect(baroque.composers.map((c) => c.id)).toEqual(['johann-sebastian-bach']);
    expect(baroque.works.map((w) => w.workKey)).toEqual(['johann-sebastian-bach::bwv-1007']);
  });

  it('respects opts.limit per category while reporting full totalMatches', () => {
    const index = createRichLibraryIndex();
    const unlimited = searchClassicalIndex(index, 'Berliner');
    expect(unlimited.recordings.length).toBeGreaterThanOrEqual(3);
    expect(unlimited.totalMatches).toBe(
      unlimited.composers.length +
        unlimited.works.length +
        unlimited.recordings.length +
        unlimited.performers.length +
        unlimited.albums.length,
    );

    const limited = searchClassicalIndex(index, 'Berliner', { limit: 1 });
    expect(limited.recordings.length).toBeLessThanOrEqual(1);
    expect(limited.works.length).toBeLessThanOrEqual(1);
    expect(limited.albums.length).toBeLessThanOrEqual(1);
    expect(limited.totalMatches).toBe(unlimited.totalMatches);
  });
});

describe('classical/benchmark — 10,000-track indexing and faceted search performance', () => {
  function generateSyntheticTracks(totalTracks: number): NormalizedClassicalTrack[] {
    const composers = COMPOSER_DICTIONARY.slice(0, 50);
    const conductors = [
      'Herbert von Karajan',
      'Leonard Bernstein',
      'Claudio Abbado',
      'Carlos Kleiber',
      'Sir Simon Rattle',
      'Karl Böhm',
      'Riccardo Muti',
      'Bernard Haitink',
      'Sir John Eliot Gardiner',
      'Nikolaus Harnoncourt',
    ];
    const ensembles = [
      'Berliner Philharmoniker',
      'Wiener Philharmoniker',
      'London Symphony Orchestra',
      'Royal Concertgebouw Orchestra',
      'Chicago Symphony Orchestra',
      'Staatskapelle Dresden',
      'Orchestre de Paris',
      'Academy of St Martin in the Fields',
    ];
    const soloists = [
      'Martha Argerich',
      'Anne-Sophie Mutter',
      'Yo-Yo Ma',
      'Mstislav Rostropovich',
      'Maurizio Pollini',
      'Hilary Hahn',
      'Glenn Gould',
      'Alfred Brendel',
    ];
    const forms: readonly ClassicalForm[] = [
      'symphony',
      'concerto',
      'sonata',
      'quartet',
      'suite',
      'choral',
      'chamber',
      'solo',
    ];
    const formTitles: Readonly<Record<ClassicalForm, string>> = {
      symphony: 'Symphony',
      concerto: 'Piano Concerto',
      sonata: 'Sonata',
      quartet: 'String Quartet',
      suite: 'Cello Suite',
      choral: 'Mass',
      chamber: 'Piano Trio',
      solo: 'Nocturne',
      opera: 'Opera',
      other: 'Fantasy',
    };
    const movements = ['I. Allegro', 'II. Adagio', 'III. Scherzo', 'IV. Finale'];

    const out: NormalizedClassicalTrack[] = new Array(totalTracks);
    const movementsPerRecording = 4;
    const recordingTotal = totalTracks / movementsPerRecording; // 2,500 recordings

    let idx = 0;
    for (let r = 0; r < recordingTotal; r++) {
      const comp = composers[r % composers.length];
      const workOrdinal = Math.floor(r / composers.length) % 10; // 10 works per composer -> 500 works
      const edition = Math.floor(r / (composers.length * 10)); // 5 recordings per work
      const form = forms[workOrdinal % forms.length];
      const catalogNum = 10 + workOrdinal * 11;
      const catalogNumber = `Op. ${catalogNum}`;
      const catalogNormalized = `op-${catalogNum}`;
      const workKey = `${comp.id}::${catalogNormalized}`;
      const workTitle = `${formTitles[form]} No. ${workOrdinal + 1}, ${catalogNumber}`;

      const conductor = conductors[(r + edition) % conductors.length];
      const ensemble = ensembles[(r + workOrdinal) % ensembles.length];
      const soloist =
        form === 'concerto' || form === 'solo' || form === 'suite'
          ? soloists[r % soloists.length]
          : '';

      const year = String(1955 + ((r * 7) % 68));
      const albumIndex = Math.floor(r / 2); // 1,250 two-disc albums
      const discNumber = (r % 2) + 1;
      const albumConductor = conductors[albumIndex % conductors.length];
      const albumTitle = `Classical Collection Vol. ${albumIndex + 1}`;
      const isHiRes = edition % 2 === 0;

      for (let m = 0; m < movementsPerRecording; m++) {
        const path = `C:\\Classical\\Bench\\Alb${albumIndex}\\CD${discNumber}\\0${m + 1}.flac`;
        const tr = makeTrack({
          path,
          absolutePath: path,
          title: `${workTitle}: ${movements[m]}`,
          artist: ensemble,
          artists: soloist ? [ensemble, soloist] : [ensemble],
          album: albumTitle,
          albumArtist: albumConductor,
          albumArtists: [albumConductor],
          genre: 'Classical',
          date: year,
          discNumber,
          trackNumber: m + 1,
          duration: 300 + ((r + m) % 420),
          sampleRate: isHiRes ? 96000 : 44100,
          codec: 'FLAC',
        });

        out[idx++] = {
          track: tr,
          trackKey: path,
          composerId: comp.id,
          composerName: comp.canonicalName,
          composerSortName: comp.sortName,
          composerBirthYear: comp.birthYear,
          composerDeathYear: comp.deathYear,
          composerLifespan: `${comp.birthYear}–${comp.deathYear ?? ''}`,
          composerAliases: [...comp.aliases],
          composerInferred: false,
          period: comp.period,
          nationality: comp.nationality,
          workKey,
          workTitle,
          workInferred: false,
          movementTitle: movements[m],
          movementIndex: m + 1,
          catalogNumber,
          catalogNormalized,
          form,
          conductors: [conductor],
          ensembles: [ensemble],
          soloists: soloist ? [soloist] : [],
          discNumber,
          trackNumber: m + 1,
          discSubtitle: `Disc ${discNumber}`,
          year,
          bitDepth: isHiRes ? 24 : 16,
          encoding: 'lossless',
        };
      }
    }

    return out;
  }

  it('indexes 10,000 tracks and runs 10 faceted queries with exact counts under 2000ms', () => {
    const syntheticTracks = generateSyntheticTracks(10_000);
    expect(syntheticTracks).toHaveLength(10_000);

    const t0 = performance.now();
    const index = buildClassicalIndex(syntheticTracks);
    const tBuild = performance.now() - t0;

    expect(index.trackCount).toBe(10_000);
    expect(index.byTrackKey.size).toBe(10_000);
    expect(index.composerCount).toBe(50);
    expect(index.workCount).toBe(500);
    expect(index.recordingCount).toBe(2_500);
    expect(index.albums.length).toBe(1_250);

    const queries = [
      'Bach Karajan',
      'baroque suite',
      'Op 10 Bernstein',
      'symphony 1',
      'Berliner Philharmoniker',
      'Martha Argerich concerto',
      'Vivaldi 1962',
      'sinfonia Karajan',
      'Op 21 Abbado',
      'sonata Wiener',
    ];

    const tSearchStart = performance.now();
    let totalMatchedAcrossQueries = 0;
    for (let i = 0; i < queries.length; i++) {
      const res = searchClassicalIndex(index, queries[i], { limit: 25 });
      expect(res.query).toBe(queries[i]);
      expect(res.recordings.length).toBeLessThanOrEqual(25);
      totalMatchedAcrossQueries += res.totalMatches;
    }
    const tSearch = performance.now() - tSearchStart;
    const totalMs = tBuild + tSearch;

    expect(totalMatchedAcrossQueries).toBeGreaterThan(0);
    expect(totalMs).toBeLessThan(2000);
  });
});
