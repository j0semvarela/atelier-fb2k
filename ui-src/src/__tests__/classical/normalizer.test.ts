import { describe, expect, it } from 'vitest';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import type { ClassicalRawTags } from '@/classical/types';
import {
  buildCanonicalWorkKey,
  extractCatalogNumber,
  inferClassicalForm,
  inferClassicalPeriod,
  normalizeClassicalTrack,
  normalizeClassicalTracks,
  parseMovementInfo,
} from '@/classical/normalizer';

describe('classical/normalizer — catalog extraction', () => {
  it('extracts Op., Op. posth., Op. 27 No. 2, BWV, K./KV, RV, Hob., D., WoO, S., L., HWV, TWV, Sz., Wq., MWV', () => {
    expect(extractCatalogNumber('Symphony No. 9 in D minor, Op. 125')).toMatchObject({
      catalogNumber: 'Op. 125',
      catalogNormalized: 'op-125',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Piano Sonata No. 14, Op. 27, No. 2')).toMatchObject({
      catalogNumber: 'Op. 27, No. 2',
      catalogNormalized: 'op-27-no-2',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('String Quartet Op. 18/4')).toMatchObject({
      catalogNormalized: 'op-18-no-4',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Nocturne in C-sharp minor, Op. posth.')).toMatchObject({
      catalogNumber: 'Op. posth.',
      catalogNormalized: 'op-posth',
      isUnivocal: false,
    });
    expect(extractCatalogNumber('Fantaisie-Impromptu, Op. posth. 66')).toMatchObject({
      catalogNormalized: 'op-posth-66',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Cello Suite No. 1 in G major, BWV 1007')).toMatchObject({
      catalogNumber: 'BWV 1007',
      catalogNormalized: 'bwv-1007',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Minuet in G major, BWV Anh. 114')).toMatchObject({
      catalogNormalized: 'bwv-anh-114',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Symphony No. 40 in G minor, K. 550')).toMatchObject({
      catalogNormalized: 'k-550',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Requiem in D minor, KV 626')).toMatchObject({
      catalogNormalized: 'k-626',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('The Four Seasons: Spring, RV 269')).toMatchObject({
      catalogNormalized: 'rv-269',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Symphony No. 94 in G major, Hob. I:94')).toMatchObject({
      catalogNumber: 'Hob. I:94',
      catalogNormalized: 'hob-i-94',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Symphony No. 8 in B minor, D. 759')).toMatchObject({
      catalogNormalized: 'd-759',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Für Elise, WoO 59')).toMatchObject({
      catalogNormalized: 'woo-59',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Piano Sonata in B minor, S. 178')).toMatchObject({
      catalogNormalized: 's-178',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Clair de lune, L. 75')).toMatchObject({
      catalogNormalized: 'l-75',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Messiah, HWV 56')).toMatchObject({
      catalogNormalized: 'hwv-56',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Overture-Suite in D major, TWV 55:D1')).toMatchObject({
      catalogNormalized: 'twv-55-d1',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Concerto for Orchestra, Sz. 116')).toMatchObject({
      catalogNormalized: 'sz-116',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Symphony in D major, Wq. 183/1')).toMatchObject({
      catalogNormalized: 'wq-183-1',
      isUnivocal: true,
    });
    expect(extractCatalogNumber('Symphony No. 4, MWV N 16')).toMatchObject({
      catalogNormalized: 'mwv-n-16',
      isUnivocal: true,
    });
  });

  it('does not falsely match key signatures like "in D minor" as Deutsch catalog numbers', () => {
    expect(extractCatalogNumber('Symphony in D minor')).toBeNull();
    expect(extractCatalogNumber('Adagio in G minor')).toBeNull();
  });
});

describe('classical/normalizer — period, form, and movement parsing', () => {
  it('infers classical forms across English, Spanish, German, French, and Italian with FORM tag priority', () => {
    expect(inferClassicalForm('Sinfonía n.º 9 en re menor, Op. 125')).toBe('symphony');
    expect(inferClassicalForm('Klavierkonzert Nr. 2 in c-Moll')).toBe('concerto');
    expect(inferClassicalForm('Klaviersonate Nr. 14 "Mondschein"')).toBe('sonata');
    expect(inferClassicalForm('Streichquartett Nr. 14 d-Moll')).toBe('quartet');
    expect(inferClassicalForm('Ópera Carmen: Acto I')).toBe('opera');
    expect(inferClassicalForm('Requiem in D minor, KV 626')).toBe('choral');
    expect(inferClassicalForm('Piano Trio in B-flat major, Op. 97')).toBe('chamber');
    expect(inferClassicalForm('Cello Suite No. 1 in G major, BWV 1007')).toBe('suite');
    expect(inferClassicalForm('Nocturne in E-flat major, Op. 9, No. 2')).toBe('solo');
    expect(inferClassicalForm('Also sprach Zarathustra')).toBe('other');

    // Explicit FORM tag overrides title inference
    expect(inferClassicalForm('Untitled Piece', '', 'Cuarteto')).toBe('quartet');
    expect(inferClassicalForm('Symphony No. 9', '', 'Choral')).toBe('choral');
  });

  it('resolves period with priority PERIOD -> STYLE -> composer dictionary -> unknown', () => {
    expect(inferClassicalPeriod('Barroco', 'Romantic', 'classical')).toBe('baroque');
    expect(inferClassicalPeriod('', 'Impressionism', 'romantic')).toBe('20th-century');
    expect(inferClassicalPeriod('', 'Keyboard Music', 'baroque')).toBe('baroque');
    expect(inferClassicalPeriod('', '', undefined)).toBe('unknown');
  });

  it('parses movement indices and tempo/structural patterns', () => {
    expect(parseMovementInfo('I. Allegro ma non troppo')).toEqual({
      movementTitle: 'I. Allegro ma non troppo',
      movementIndex: 1,
      isLikelyMovement: true,
    });
    expect(parseMovementInfo('IV. Presto - Allegro assai')).toEqual({
      movementTitle: 'IV. Presto - Allegro assai',
      movementIndex: 4,
      isLikelyMovement: true,
    });
    expect(parseMovementInfo('Mov. 3 - Adagio')).toEqual({
      movementTitle: 'Mov. 3 - Adagio',
      movementIndex: 3,
      isLikelyMovement: true,
    });
    expect(parseMovementInfo('Variation 12')).toEqual({
      movementTitle: 'Variation 12',
      movementIndex: 12,
      isLikelyMovement: true,
    });
    expect(parseMovementInfo('Scherzo: Molto vivace')).toEqual({
      movementTitle: 'Scherzo: Molto vivace',
      movementIndex: null,
      isLikelyMovement: true,
    });
  });
});

describe('classical/normalizer — hostile real-world fixtures', () => {
  it('groups consecutive untagged album tracks sharing a ":" prefix into workTitle + movementTitle', () => {
    const tracks = [
      makeTrack({
        path: 'C:\\Classical\\Beethoven9\\01.flac',
        album: 'Beethoven: Symphony No. 9',
        artist: 'Herbert von Karajan; Berliner Philharmoniker',
        artists: [],
        albumArtist: 'Ludwig van Beethoven',
        trackNumber: 1,
        discNumber: 1,
        title: 'Symphony No. 9 in D minor, Op. 125: I. Allegro ma non troppo',
        date: '1963',
      }),
      makeTrack({
        path: 'C:\\Classical\\Beethoven9\\02.flac',
        album: 'Beethoven: Symphony No. 9',
        artist: 'Herbert von Karajan; Berliner Philharmoniker',
        artists: [],
        albumArtist: 'Ludwig van Beethoven',
        trackNumber: 2,
        discNumber: 1,
        title: 'Symphony No. 9 in D minor, Op. 125: II. Molto vivace',
        date: '1963',
      }),
      makeTrack({
        path: 'C:\\Classical\\Beethoven9\\03.flac',
        album: 'Beethoven: Symphony No. 9',
        artist: 'Herbert von Karajan; Berliner Philharmoniker',
        artists: [],
        albumArtist: 'Ludwig van Beethoven',
        trackNumber: 3,
        discNumber: 1,
        title: 'Symphony No. 9 in D minor, Op. 125: III. Adagio molto e cantabile',
        date: '1963',
      }),
      makeTrack({
        path: 'C:\\Classical\\Beethoven9\\04.flac',
        album: 'Beethoven: Symphony No. 9',
        artist: 'Herbert von Karajan; Berliner Philharmoniker',
        artists: [],
        albumArtist: 'Ludwig van Beethoven',
        trackNumber: 4,
        discNumber: 1,
        title: 'Symphony No. 9 in D minor, Op. 125: IV. Presto - Allegro assai',
        date: '1963',
      }),
    ];

    const frozen = Object.freeze([...tracks]);
    const normalized = normalizeClassicalTracks(frozen);

    expect(normalized).toHaveLength(4);
    for (let i = 0; i < normalized.length; i++) {
      expect(normalized[i].composerId).toBe('ludwig-van-beethoven');
      expect(normalized[i].composerName).toBe('Ludwig van Beethoven');
      expect(normalized[i].composerLifespan).toBe('1770–1827');
      expect(normalized[i].composerInferred).toBe(true);
      expect(normalized[i].period).toBe('classical');
      expect(normalized[i].nationality).toBe('German');
      expect(normalized[i].workTitle).toBe('Symphony No. 9 in D minor, Op. 125');
      expect(normalized[i].workInferred).toBe(true);
      expect(normalized[i].catalogNumber).toBe('Op. 125');
      expect(normalized[i].workKey).toBe('ludwig-van-beethoven::op-125');
      expect(normalized[i].form).toBe('symphony');
      expect(normalized[i].movementIndex).toBe(i + 1);
      expect(normalized[i].ensembles).toEqual(['Berliner Philharmoniker']);
      // Beethoven must NOT leak into performers
      expect(normalized[i].soloists).not.toContain('Ludwig van Beethoven');
    }

    expect(normalized[0].movementTitle).toBe('I. Allegro ma non troppo');
    expect(normalized[3].movementTitle).toBe('IV. Presto - Allegro assai');
  });

  it('groups consecutive untagged album tracks sharing a " - " prefix without losing standalone tracks', () => {
    const tracks = [
      makeTrack({
        path: 'C:\\Classical\\Rach2\\01.flac',
        album: 'Rachmaninoff Piano Concerto No. 2',
        albumArtist: 'Sergei Rachmaninoff',
        trackNumber: 1,
        title: 'Piano Concerto No. 2 in C minor, Op. 18 - I. Moderato',
        artist: 'Sviatoslav Richter; Warsaw Philharmonic Orchestra',
        artists: ['Sviatoslav Richter', 'Warsaw Philharmonic Orchestra'],
      }),
      makeTrack({
        path: 'C:\\Classical\\Rach2\\02.flac',
        album: 'Rachmaninoff Piano Concerto No. 2',
        albumArtist: 'Sergei Rachmaninoff',
        trackNumber: 2,
        title: 'Piano Concerto No. 2 in C minor, Op. 18 - II. Adagio sostenuto',
        artist: 'Sviatoslav Richter; Warsaw Philharmonic Orchestra',
        artists: ['Sviatoslav Richter', 'Warsaw Philharmonic Orchestra'],
      }),
      makeTrack({
        path: 'C:\\Classical\\Rach2\\03.flac',
        album: 'Rachmaninoff Piano Concerto No. 2',
        albumArtist: 'Sergei Rachmaninoff',
        trackNumber: 3,
        title: 'Piano Concerto No. 2 in C minor, Op. 18 - III. Allegro scherzando',
        artist: 'Sviatoslav Richter; Warsaw Philharmonic Orchestra',
        artists: ['Sviatoslav Richter', 'Warsaw Philharmonic Orchestra'],
      }),
      makeTrack({
        path: 'C:\\Classical\\Rach2\\04.flac',
        album: 'Rachmaninoff Piano Concerto No. 2',
        albumArtist: 'Sergei Rachmaninoff',
        trackNumber: 4,
        title: 'Prelude in G minor, Op. 23, No. 5',
        artist: 'Sviatoslav Richter',
        artists: ['Sviatoslav Richter'],
      }),
    ];

    const rawTagsByKey = new Map<string, ClassicalRawTags>(
      tracks.map((t) => [t.path, { composer: 'Rachmaninov' }]),
    );

    const normalized = normalizeClassicalTracks(tracks, rawTagsByKey);
    expect(normalized[0].composerId).toBe('sergei-rachmaninoff');
    expect(normalized[0].composerInferred).toBe(false);
    expect(normalized[0].workTitle).toBe('Piano Concerto No. 2 in C minor, Op. 18');
    expect(normalized[0].movementTitle).toBe('I. Moderato');
    expect(normalized[1].movementTitle).toBe('II. Adagio sostenuto');
    expect(normalized[2].movementTitle).toBe('III. Allegro scherzando');
    expect(normalized[0].form).toBe('concerto');
    expect(normalized[0].ensembles).toEqual(['Warsaw Philharmonic Orchestra']);
    expect(normalized[0].soloists).toEqual(['Sviatoslav Richter']);

    // Standalone track keeps its full title as workTitle
    expect(normalized[3].workTitle).toBe('Prelude in G minor, Op. 23, No. 5');
    expect(normalized[3].movementTitle).toBe('');
    expect(normalized[3].catalogNormalized).toBe('op-23-no-5');
    expect(normalized[3].form).toBe('solo');
  });

  it('excludes duplicated COMPOSER and its aliases from ARTIST/ALBUM ARTIST and handles "Bach, Johann Sebastian"', () => {
    const track = makeTrack({
      path: 'C:\\Classical\\Bach\\01.flac',
      title: 'Goldberg Variations, BWV 988: Aria',
      artist: 'J.S. Bach; Glenn Gould',
      artists: ['J.S. Bach', 'Glenn Gould'],
      albumArtist: 'Bach, Johann Sebastian',
    });

    const normalized = normalizeClassicalTrack(track, {
      composer: 'Bach, Johann Sebastian',
      contentGroup: 'Goldberg Variations, BWV 988',
      movementName: 'Aria',
      movement: '1/32',
    });

    expect(normalized.composerId).toBe('johann-sebastian-bach');
    expect(normalized.composerName).toBe('Johann Sebastian Bach');
    expect(normalized.composerSortName).toBe('Bach, Johann Sebastian');
    expect(normalized.composerLifespan).toBe('1685–1750');
    expect(normalized.period).toBe('baroque');
    expect(normalized.nationality).toBe('German');
    expect(normalized.composerInferred).toBe(false);
    expect(normalized.workTitle).toBe('Goldberg Variations, BWV 988');
    expect(normalized.workInferred).toBe(false);
    expect(normalized.movementTitle).toBe('Aria');
    expect(normalized.movementIndex).toBe(1);
    expect(normalized.catalogNumber).toBe('BWV 988');
    expect(normalized.soloists).toEqual(['Glenn Gould']);
    expect(normalized.ensembles).toEqual([]);
    expect(normalized.conductors).toEqual([]);
  });

  it('classifies ensembles vs soloists cleanly and respects explicit CONDUCTOR / ORCHESTRA / PERFORMER tags', () => {
    const track = makeTrack({
      path: 'C:\\Classical\\Mozart\\01.flac',
      title: 'I. Allegro',
      artist: 'W.A. Mozart; Wiener Philharmoniker; Karl Böhm; Alfred Brendel',
      artists: ['W.A. Mozart', 'Wiener Philharmoniker', 'Karl Böhm', 'Alfred Brendel'],
      albumArtist: 'Mozart',
    });

    const normalized = normalizeClassicalTrack(track, {
      composer: 'Mozart',
      work: 'Piano Concerto No. 20 in D minor, K. 466',
      conductor: 'Karl Böhm',
      orchestra: 'Wiener Philharmoniker',
      performer: 'Alfred Brendel (piano)',
    });

    expect(normalized.conductors).toEqual(['Karl Böhm']);
    expect(normalized.ensembles).toEqual(['Wiener Philharmoniker']);
    expect(normalized.soloists).toEqual(['Alfred Brendel']);

    // Heuristic classification when coming only from ARTIST
    const artistOnlyTrack = makeTrack({
      path: 'C:\\Classical\\Spanish\\01.flac',
      title: 'Concierto de Aranjuez: II. Adagio',
      artist: 'Orquesta Nacional de España; Narciso Yepes; Academy of St. Martin in the Fields',
      artists: [
        'Orquesta Nacional de España',
        'Narciso Yepes',
        'Academy of St. Martin in the Fields',
      ],
      albumArtist: 'Joaquín Rodrigo',
    });

    const artistOnly = normalizeClassicalTrack(artistOnlyTrack, {
      composer: 'Joaquín Rodrigo',
    });
    expect(artistOnly.ensembles).toEqual([
      'Orquesta Nacional de España',
      'Academy of St. Martin in the Fields',
    ]);
    expect(artistOnly.soloists).toEqual(['Narciso Yepes']);
  });

  it('handles a multi-composer compilation album without cross-contaminating composers or prefixes', () => {
    const tracks = [
      makeTrack({
        path: 'C:\\Classical\\Comp\\01.flac',
        album: 'Essential Classical Adagios',
        albumArtist: 'Various Artists',
        trackNumber: 1,
        artist: 'New York Philharmonic; Leonard Bernstein',
        artists: ['New York Philharmonic', 'Leonard Bernstein'],
        title: 'Beethoven: Symphony No. 5 in C minor, Op. 67 - I. Allegro con brio',
      }),
      makeTrack({
        path: 'C:\\Classical\\Comp\\02.flac',
        album: 'Essential Classical Adagios',
        albumArtist: 'Various Artists',
        trackNumber: 2,
        artist: 'New York Philharmonic; Leonard Bernstein',
        artists: ['New York Philharmonic', 'Leonard Bernstein'],
        title: 'Beethoven: Symphony No. 5 in C minor, Op. 67 - II. Andante con moto',
      }),
      makeTrack({
        path: 'C:\\Classical\\Comp\\03.flac',
        album: 'Essential Classical Adagios',
        albumArtist: 'Various Artists',
        trackNumber: 3,
        artist: 'Wolfgang Amadeus Mozart; Academy of St. Martin in the Fields',
        artists: ['Wolfgang Amadeus Mozart', 'Academy of St. Martin in the Fields'],
        title: 'Clarinet Concerto in A major, K. 622: II. Adagio',
      }),
      makeTrack({
        path: 'C:\\Classical\\Comp\\04.flac',
        album: 'Essential Classical Adagios',
        albumArtist: 'Various Artists',
        trackNumber: 4,
        artist: 'I Musici',
        artists: ['I Musici'],
        title: 'Adagio in G minor',
      }),
    ];

    const rawTagsByKey = new Map<string, ClassicalRawTags>([
      ['C:\\Classical\\Comp\\01.flac', { composer: 'Beethoven', conductor: 'Leonard Bernstein' }],
      ['C:\\Classical\\Comp\\02.flac', { composer: 'Beethoven', conductor: 'Leonard Bernstein' }],
      // Track 3 intentionally has NO COMPOSER tag -> must skip "Various Artists" and infer Mozart from artist
      ['C:\\Classical\\Comp\\04.flac', { composer: 'Albinoni' }],
    ]);

    const normalized = normalizeClassicalTracks(tracks, rawTagsByKey);

    expect(normalized[0].composerId).toBe('ludwig-van-beethoven');
    expect(normalized[0].workTitle).toBe('Symphony No. 5 in C minor, Op. 67');
    expect(normalized[0].movementTitle).toBe('I. Allegro con brio');
    expect(normalized[1].workTitle).toBe('Symphony No. 5 in C minor, Op. 67');
    expect(normalized[1].movementTitle).toBe('II. Andante con moto');
    expect(normalized[0].workKey).toBe(normalized[1].workKey);

    expect(normalized[2].composerId).toBe('wolfgang-amadeus-mozart');
    expect(normalized[2].composerInferred).toBe(true);
    expect(normalized[2].workTitle).toBe('Clarinet Concerto in A major, K. 622');
    expect(normalized[2].movementTitle).toBe('II. Adagio');
    expect(normalized[2].ensembles).toEqual(['Academy of St. Martin in the Fields']);
    expect(normalized[2].soloists).toEqual([]);

    expect(normalized[3].composerId).toBe('tomaso-albinoni');
    expect(normalized[3].workTitle).toBe('Adagio in G minor');
    expect(normalized[3].ensembles).toEqual(['I Musici']);
  });

  it('converges workKey across distinct recordings of Beethoven Op. 125 and Mozart K. 550 without colliding Op. posth.', () => {
    const karajan = normalizeClassicalTrack(
      makeTrack({
        path: 'C:\\Classical\\Karajan1963\\01.flac',
        title: 'I. Allegro ma non troppo',
        date: '1963',
      }),
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
      },
    );

    const bernstein = normalizeClassicalTrack(
      makeTrack({
        path: 'C:\\Classical\\Bernstein1989\\01.flac',
        title: 'Sinfonía n.º 9 en re menor, Op. 125 "Coral": I. Allegro ma non troppo',
        date: '1989',
      }),
      {
        composer: 'Beethoven, Ludwig van',
        grouping: 'Sinfonía n.º 9 en re menor, Op. 125 "Coral"',
        conductor: 'Leonard Bernstein',
        orchestra: 'Bavarian Radio Symphony Orchestra',
      },
    );

    expect(karajan.workKey).toBe('ludwig-van-beethoven::op-125');
    expect(bernstein.workKey).toBe('ludwig-van-beethoven::op-125');
    expect(karajan.workKey).toBe(bernstein.workKey);

    // K. 550 and KV 550 converge
    const mozartK = normalizeClassicalTrack(
      makeTrack({ title: 'Symphony No. 40 in G minor, K. 550' }),
      { composer: 'Mozart' },
    );
    const mozartKV = normalizeClassicalTrack(
      makeTrack({ title: 'Sinfonie Nr. 40 g-Moll, KV 550' }),
      { composer: 'W.A. Mozart' },
    );
    expect(mozartK.workKey).toBe('wolfgang-amadeus-mozart::k-550');
    expect(mozartKV.workKey).toBe(mozartK.workKey);

    // Non-catalog works converge regardless of diacritics/punctuation
    const debussy1 = buildCanonicalWorkKey('claude-debussy', "Prélude à l'après-midi d'un faune");
    const debussy2 = buildCanonicalWorkKey('claude-debussy', "Prelude a l'apres-midi d'un faune");
    expect(debussy1).toBe(debussy2);

    // Distinct Chopin Op. posth. works without opus number MUST NOT collide
    const chopinNocturne = normalizeClassicalTrack(
      makeTrack({ title: 'Nocturne in C-sharp minor, Op. posth.' }),
      { composer: 'Chopin' },
    );
    const chopinWaltz = normalizeClassicalTrack(
      makeTrack({ title: 'Waltz in A minor, Op. posth.' }),
      { composer: 'Frédéric Chopin' },
    );
    expect(chopinNocturne.catalogNumber).toBe('Op. posth.');
    expect(chopinWaltz.catalogNumber).toBe('Op. posth.');
    expect(chopinNocturne.workKey).not.toBe(chopinWaltz.workKey);
  });

  it('respects CATALOGNUMBER tag priority and preserves release-catalog work separation', () => {
    const t1 = normalizeClassicalTrack(
      makeTrack({
        path: 'C:\\Classical\\DG\\01.flac',
        title: 'Symphony No. 5 in C minor, Op. 67: I. Allegro con brio',
      }),
      {
        composer: 'Beethoven',
        catalogNumber: 'DG 447 401-2',
      },
    );
    const t2 = normalizeClassicalTrack(
      makeTrack({
        path: 'C:\\Classical\\DG\\02.flac',
        title: 'Symphony No. 7 in A major, Op. 92: I. Poco sostenuto',
      }),
      {
        composer: 'Beethoven',
        catalogNumber: 'DG 447 401-2',
      },
    );

    expect(t1.catalogNumber).toBe('DG 447 401-2');
    expect(t1.workKey).toBe('ludwig-van-beethoven::op-67');
    expect(t2.workKey).toBe('ludwig-van-beethoven::op-92');
    expect(t1.workKey).not.toBe(t2.workKey);

    const explicitWorkCatalog = normalizeClassicalTrack(makeTrack({ title: 'Cello Suite No. 1' }), {
      composer: 'Bach',
      catalogNumber: 'BWV 1007',
    });
    expect(explicitWorkCatalog.catalogNumber).toBe('BWV 1007');
    expect(explicitWorkCatalog.workKey).toBe('johann-sebastian-bach::bwv-1007');
  });

  it('handles unknown composers, missing metadata, and subsong rawTagsByKey gracefully', () => {
    const track = makeTrack({
      path: 'C:\\Classical\\Rare\\Album.flac',
      subsong: 2,
      title: 'Fantasia in E minor',
      artist: 'Unknown Ensemble',
      artists: ['Unknown Ensemble'],
      albumArtist: '',
      date: '',
    });

    const rawTagsByKey = new Map<string, ClassicalRawTags>([
      [
        'C:\\Classical\\Rare\\Album.flac|subsong:2',
        {
          composer: 'Valderrábano, Enríquez de',
          discSubtitle: 'Disc 1 — Vihuela Works',
          bitDepth: 24,
          encoding: 'lossless',
        },
      ],
    ]);

    const [normalized] = normalizeClassicalTracks([track], rawTagsByKey);
    expect(normalized.trackKey).toBe('C:\\Classical\\Rare\\Album.flac|subsong:2');
    expect(normalized.composerName).toBe('Enríquez de Valderrábano');
    expect(normalized.composerSortName).toBe('Valderrábano, Enríquez de');
    expect(normalized.composerLifespan).toBe('');
    expect(normalized.period).toBe('unknown');
    expect(normalized.discSubtitle).toBe('Disc 1 — Vihuela Works');
    expect(normalized.bitDepth).toBe(24);
    expect(normalized.encoding).toBe('lossless');
    expect(normalized.ensembles).toEqual(['Unknown Ensemble']);
  });
});
