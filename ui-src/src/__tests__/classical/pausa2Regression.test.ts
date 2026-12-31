import { describe, expect, it } from 'vitest';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import {
  buildClassicalIndex,
  getKnownConductorCount,
  isKnownConductor,
  normalizeClassicalTrack,
  normalizeClassicalTracks,
  parseConductorHint,
  stripStructuralDivisionSuffix,
  type ClassicalRawTags,
} from '@/classical';
import { trackKey } from '@/utils/format';

function buildPause2RealAlbumsFixture() {
  // Album 1: Mahler Symphony No. 5 (Dudamel / Berliner Philharmoniker)
  // Real-world FLAC quirk: WORK splits movements into Erste Abteilung, bare work title, and Dritte Abteilung,
  // and Gustavo Dudamel is only in ARTIST (no CONDUCTOR tag).
  const mahlerTracks = [
    makeTrack({
      path: 'D:\\Classical\\Mahler5\\01.flac',
      absolutePath: 'D:\\Classical\\Mahler5\\01.flac',
      album: 'Mahler: Symphony No. 5',
      artist: 'Gustavo Dudamel; Berliner Philharmoniker',
      artists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      albumArtist: 'Gustavo Dudamel; Berliner Philharmoniker',
      albumArtists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      title: 'I. Trauermarsch. In gemessenem Schritt. Streng. Wie ein Kondukt',
      genre: 'Classical',
      date: '2018',
      discNumber: 1,
      trackNumber: 1,
      duration: 745,
    }),
    makeTrack({
      path: 'D:\\Classical\\Mahler5\\02.flac',
      absolutePath: 'D:\\Classical\\Mahler5\\02.flac',
      album: 'Mahler: Symphony No. 5',
      artist: 'Gustavo Dudamel; Berliner Philharmoniker',
      artists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      albumArtist: 'Gustavo Dudamel; Berliner Philharmoniker',
      albumArtists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      title: 'II. Stürmisch bewegt, mit größter Vehemenz',
      genre: 'Classical',
      date: '2018',
      discNumber: 1,
      trackNumber: 2,
      duration: 870,
    }),
    makeTrack({
      path: 'D:\\Classical\\Mahler5\\03.flac',
      absolutePath: 'D:\\Classical\\Mahler5\\03.flac',
      album: 'Mahler: Symphony No. 5',
      artist: 'Gustavo Dudamel; Berliner Philharmoniker',
      artists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      albumArtist: 'Gustavo Dudamel; Berliner Philharmoniker',
      albumArtists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      title: 'III. Scherzo. Kräftig, nicht zu schnell',
      genre: 'Classical',
      date: '2018',
      discNumber: 1,
      trackNumber: 3,
      duration: 1055,
    }),
    makeTrack({
      path: 'D:\\Classical\\Mahler5\\04.flac',
      absolutePath: 'D:\\Classical\\Mahler5\\04.flac',
      album: 'Mahler: Symphony No. 5',
      artist: 'Gustavo Dudamel; Berliner Philharmoniker',
      artists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      albumArtist: 'Gustavo Dudamel; Berliner Philharmoniker',
      albumArtists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      title: 'IV. Adagietto. Sehr langsam',
      genre: 'Classical',
      date: '2018',
      discNumber: 1,
      trackNumber: 4,
      duration: 610,
    }),
    makeTrack({
      path: 'D:\\Classical\\Mahler5\\05.flac',
      absolutePath: 'D:\\Classical\\Mahler5\\05.flac',
      album: 'Mahler: Symphony No. 5',
      artist: 'Gustavo Dudamel; Berliner Philharmoniker',
      artists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      albumArtist: 'Gustavo Dudamel; Berliner Philharmoniker',
      albumArtists: ['Gustavo Dudamel', 'Berliner Philharmoniker'],
      title: 'V. Rondo-Finale. Allegro - Allegro giocoso. Frisch',
      genre: 'Classical',
      date: '2018',
      discNumber: 1,
      trackNumber: 5,
      duration: 920,
    }),
  ];

  // Album 2: Rachmaninoff Piano Concertos Nos. 2 & 3 (Buniatishvili / Paavo Järvi / Czech Philharmonic Orchestra)
  // Real-world FLAC quirk: NO WORK tag, TITLE contains ONLY bare movements (I..III, I..III),
  // and Paavo Järvi is in ARTIST without a CONDUCTOR tag.
  const rachAlbumTitle =
    'Rachmaninoff: Piano Concerto No. 2 in C Minor, Op. 18 & Piano Concerto No. 3 in D Minor, Op. 30 (Remastered 2022) [Hi-Res]';
  const rachTitles = [
    'I. Moderato',
    'II. Adagio sostenuto',
    'III. Allegro scherzando',
    'I. Allegro ma non tanto',
    'II. Intermezzo',
    'III. Finale - alla breve',
  ];
  const rachTracks = rachTitles.map((title, idx) =>
    makeTrack({
      path: `D:\\Classical\\Rachmaninoff23\\0${idx + 1}.flac`,
      absolutePath: `D:\\Classical\\Rachmaninoff23\\0${idx + 1}.flac`,
      album: rachAlbumTitle,
      artist: 'Khatia Buniatishvili; Paavo Järvi; Czech Philharmonic Orchestra',
      artists: ['Khatia Buniatishvili', 'Paavo Järvi', 'Czech Philharmonic Orchestra'],
      albumArtist: 'Khatia Buniatishvili; Paavo Järvi; Czech Philharmonic Orchestra',
      albumArtists: ['Khatia Buniatishvili', 'Paavo Järvi', 'Czech Philharmonic Orchestra'],
      title,
      genre: 'Classical',
      date: '2017',
      discNumber: 1,
      trackNumber: idx + 1,
      duration: 620 + idx * 35,
    }),
  );

  // Album 3: Chopin Piano Concertos Nos. 1 & 2 (Rubinstein with 2 different orchestras & conductors)
  // Real-world FLAC quirk: ALBUM ARTIST aggregates both orchestras/conductors, while each track's ARTIST
  // has only its own orchestra and conductor (without CONDUCTOR tag).
  const chopinAlbumArtist =
    'Arthur Rubinstein; New Symphony Orchestra of London; Stanislaw Skrowaczewski; Symphony of the Air; Alfred Wallenstein';
  const chopinTracks = [
    ...['I. Allegro maestoso', 'II. Romance: Larghetto', 'III. Rondo: Vivace'].map((title, idx) =>
      makeTrack({
        path: `D:\\Classical\\Chopin12\\0${idx + 1}.flac`,
        absolutePath: `D:\\Classical\\Chopin12\\0${idx + 1}.flac`,
        album: 'Chopin: Piano Concertos Nos. 1 & 2',
        artist: 'Arthur Rubinstein; New Symphony Orchestra of London; Stanislaw Skrowaczewski',
        artists: [
          'Arthur Rubinstein',
          'New Symphony Orchestra of London',
          'Stanislaw Skrowaczewski',
        ],
        albumArtist: chopinAlbumArtist,
        albumArtists: [
          'Arthur Rubinstein',
          'New Symphony Orchestra of London',
          'Stanislaw Skrowaczewski',
          'Symphony of the Air',
          'Alfred Wallenstein',
        ],
        title,
        genre: 'Classical',
        date: '1961',
        discNumber: 1,
        trackNumber: idx + 1,
        duration: 580 + idx * 40,
      }),
    ),
    ...['I. Maestoso', 'II. Larghetto', 'III. Allegro vivace'].map((title, idx) =>
      makeTrack({
        path: `D:\\Classical\\Chopin12\\0${idx + 4}.flac`,
        absolutePath: `D:\\Classical\\Chopin12\\0${idx + 4}.flac`,
        album: 'Chopin: Piano Concertos Nos. 1 & 2',
        artist: 'Arthur Rubinstein; Symphony of the Air; Alfred Wallenstein',
        artists: ['Arthur Rubinstein', 'Symphony of the Air', 'Alfred Wallenstein'],
        albumArtist: chopinAlbumArtist,
        albumArtists: [
          'Arthur Rubinstein',
          'New Symphony Orchestra of London',
          'Stanislaw Skrowaczewski',
          'Symphony of the Air',
          'Alfred Wallenstein',
        ],
        title,
        genre: 'Classical',
        date: '1958',
        discNumber: 1,
        trackNumber: idx + 4,
        duration: 540 + idx * 30,
      }),
    ),
  ];

  // Album 4: Schoenberg & Sibelius Violin Concertos (Hilary Hahn / Esa-Pekka Salonen / Swedish Radio Symphony Orchestra)
  const hahnTracks = [
    ...['I. Poco allegro', 'II. Andante grazioso', 'III. Finale: Allegro'].map((title, idx) =>
      makeTrack({
        path: `D:\\Classical\\SchoenbergSibelius\\0${idx + 1}.flac`,
        absolutePath: `D:\\Classical\\SchoenbergSibelius\\0${idx + 1}.flac`,
        album: 'Schoenberg & Sibelius: Violin Concertos',
        artist: 'Hilary Hahn; Esa-Pekka Salonen; Swedish Radio Symphony Orchestra',
        artists: ['Hilary Hahn', 'Esa-Pekka Salonen', 'Swedish Radio Symphony Orchestra'],
        albumArtist: 'Hilary Hahn; Esa-Pekka Salonen; Swedish Radio Symphony Orchestra',
        albumArtists: ['Hilary Hahn', 'Esa-Pekka Salonen', 'Swedish Radio Symphony Orchestra'],
        title,
        genre: 'Classical',
        date: '2008',
        discNumber: 1,
        trackNumber: idx + 1,
        duration: 690 + idx * 20,
      }),
    ),
    ...['I. Allegro moderato', 'II. Adagio di molto', 'III. Allegro, ma non tanto'].map(
      (title, idx) =>
        makeTrack({
          path: `D:\\Classical\\SchoenbergSibelius\\0${idx + 4}.flac`,
          absolutePath: `D:\\Classical\\SchoenbergSibelius\\0${idx + 4}.flac`,
          album: 'Schoenberg & Sibelius: Violin Concertos',
          artist: 'Hilary Hahn; Esa-Pekka Salonen; Swedish Radio Symphony Orchestra',
          artists: ['Hilary Hahn', 'Esa-Pekka Salonen', 'Swedish Radio Symphony Orchestra'],
          albumArtist: 'Hilary Hahn; Esa-Pekka Salonen; Swedish Radio Symphony Orchestra',
          albumArtists: ['Hilary Hahn', 'Esa-Pekka Salonen', 'Swedish Radio Symphony Orchestra'],
          title,
          genre: 'Classical',
          date: '2008',
          discNumber: 1,
          trackNumber: idx + 4,
          duration: 610 + idx * 25,
        }),
    ),
  ];

  const rawTags = new Map<string, ClassicalRawTags>([
    // Mahler 5 with Erste Abteilung / bare / Dritte Abteilung
    [
      trackKey(mahlerTracks[0]),
      { composer: 'Gustav Mahler', work: 'Symphony No. 5 in C-Sharp Minor, Erste Abteilung' },
    ],
    [
      trackKey(mahlerTracks[1]),
      { composer: 'Gustav Mahler', work: 'Symphony No. 5 in C-Sharp Minor, Erste Abteilung' },
    ],
    [
      trackKey(mahlerTracks[2]),
      { composer: 'Gustav Mahler', work: 'Symphony No. 5 in C-Sharp Minor' },
    ],
    [
      trackKey(mahlerTracks[3]),
      { composer: 'Gustav Mahler', work: 'Symphony No. 5 in C-Sharp Minor, Dritte Abteilung' },
    ],
    [
      trackKey(mahlerTracks[4]),
      { composer: 'Gustav Mahler', work: 'Symphony No. 5 in C-Sharp Minor, Dritte Abteilung' },
    ],

    // Rachmaninoff: only COMPOSER tag, NO WORK tag at all
    ...rachTracks.map((tr): [string, ClassicalRawTags] => [
      trackKey(tr),
      { composer: 'Sergei Rachmaninoff' },
    ]),

    // Chopin Concertos 1 & 2
    ...chopinTracks
      .slice(0, 3)
      .map((tr): [string, ClassicalRawTags] => [
        trackKey(tr),
        { composer: 'Frédéric Chopin', work: 'Piano Concerto No. 1 in E Minor, Op. 11' },
      ]),
    ...chopinTracks
      .slice(3, 6)
      .map((tr): [string, ClassicalRawTags] => [
        trackKey(tr),
        { composer: 'Frédéric Chopin', work: 'Piano Concerto No. 2 in F Minor, Op. 21' },
      ]),

    // Schoenberg & Sibelius Violin Concertos
    ...hahnTracks
      .slice(0, 3)
      .map((tr): [string, ClassicalRawTags] => [
        trackKey(tr),
        { composer: 'Arnold Schoenberg', work: 'Violin Concerto, Op. 36' },
      ]),
    ...hahnTracks
      .slice(3, 6)
      .map((tr): [string, ClassicalRawTags] => [
        trackKey(tr),
        { composer: 'Jean Sibelius', work: 'Violin Concerto in D Minor, Op. 47' },
      ]),
  ]);

  const allTracks = [...mahlerTracks, ...rachTracks, ...chopinTracks, ...hahnTracks];
  const normalized = normalizeClassicalTracks(allTracks, rawTags);
  const index = buildClassicalIndex(normalized);
  return { mahlerTracks, rachTracks, chopinTracks, hahnTracks, normalized, index };
}

describe('Pause 2 real-album regression suite (Fixes A, B, C, D)', () => {
  it('produces exactly 5 composers, 7 works, 7 recordings, and 4 albums across the full 4-album fixture', () => {
    const { index } = buildPause2RealAlbumsFixture();

    expect(index.composerCount).toBe(5);
    expect(index.workCount).toBe(7);
    expect(index.recordingCount).toBe(7);
    expect(index.albums).toHaveLength(4);
    expect(index.trackCount).toBe(23);
  });

  it('Fix A: unifies Mahler Symphony No. 5 across Erste Abteilung / no suffix / Dritte Abteilung into 1 work and 1 recording of 5 movements with Dudamel as conductor', () => {
    const { index } = buildPause2RealAlbumsFixture();

    const mahler = index.byComposer.get('gustav-mahler');
    expect(mahler).toBeDefined();
    expect(mahler?.workCount).toBe(1);
    expect(mahler?.recordingCount).toBe(1);

    const work = index.byWork.get(mahler!.workIds[0]);
    expect(work?.title).toBe('Symphony No. 5 in C-Sharp Minor');
    expect(work?.form).toBe('symphony');
    expect(work?.recordings).toHaveLength(1);

    const rec = work!.recordings[0];
    expect(rec.movements).toHaveLength(5);
    expect(rec.conductors).toEqual(['Gustavo Dudamel']);
    expect(rec.ensembles).toEqual(['Berliner Philharmoniker']);
    expect(rec.soloists).toEqual([]);
  });

  it('Fix B: segments Rachmaninoff bare movement cycles (I..III, I..III) and extracts both concertos, catalog numbers, and form from album title', () => {
    const { index } = buildPause2RealAlbumsFixture();

    const rach = index.byComposer.get('sergei-rachmaninoff');
    expect(rach).toBeDefined();
    expect(rach?.workCount).toBe(2);
    expect(rach?.recordingCount).toBe(2);

    const concerto2 = index.byWork.get('sergei-rachmaninoff::op-18');
    const concerto3 = index.byWork.get('sergei-rachmaninoff::op-30');
    expect(concerto2).toBeDefined();
    expect(concerto3).toBeDefined();

    expect(concerto2?.title).toBe('Piano Concerto No. 2 in C Minor, Op. 18');
    expect(concerto2?.catalogNumber).toBe('Op. 18');
    expect(concerto2?.form).toBe('concerto');
    expect(concerto2?.recordings).toHaveLength(1);
    expect(concerto2?.recordings[0].movements).toHaveLength(3);
    expect(concerto2?.recordings[0].movements.map((m) => m.movementTitle)).toEqual([
      'I. Moderato',
      'II. Adagio sostenuto',
      'III. Allegro scherzando',
    ]);
    expect(concerto2?.recordings[0].conductors).toEqual(['Paavo Järvi']);
    expect(concerto2?.recordings[0].soloists).toEqual(['Khatia Buniatishvili']);
    expect(concerto2?.recordings[0].ensembles).toEqual(['Czech Philharmonic Orchestra']);

    expect(concerto3?.title).toBe('Piano Concerto No. 3 in D Minor, Op. 30');
    expect(concerto3?.catalogNumber).toBe('Op. 30');
    expect(concerto3?.form).toBe('concerto');
    expect(concerto3?.recordings).toHaveLength(1);
    expect(concerto3?.recordings[0].movements).toHaveLength(3);
    expect(concerto3?.recordings[0].movements.map((m) => m.movementTitle)).toEqual([
      'I. Allegro ma non tanto',
      'II. Intermezzo',
      'III. Finale - alla breve',
    ]);
    expect(concerto3?.recordings[0].conductors).toEqual(['Paavo Järvi']);
    expect(concerto3?.recordings[0].soloists).toEqual(['Khatia Buniatishvili']);
    expect(concerto3?.recordings[0].ensembles).toEqual(['Czech Philharmonic Orchestra']);
  });

  it('Fix C: prevents ALBUM ARTIST from leaking orchestras/conductors across Chopin Concertos Nos. 1 & 2', () => {
    const { index } = buildPause2RealAlbumsFixture();

    const chopin = index.byComposer.get('frederic-chopin');
    expect(chopin).toBeDefined();
    expect(chopin?.workCount).toBe(2);
    expect(chopin?.recordingCount).toBe(2);

    const rec1 = index.byWork.get('frederic-chopin::op-11')?.recordings[0];
    const rec2 = index.byWork.get('frederic-chopin::op-21')?.recordings[0];

    expect(rec1?.conductors).toEqual(['Stanislaw Skrowaczewski']);
    expect(rec1?.ensembles).toEqual(['New Symphony Orchestra of London']);
    expect(rec1?.soloists).toEqual(['Arthur Rubinstein']);
    expect(rec1?.conductors).not.toContain('Alfred Wallenstein');
    expect(rec1?.ensembles).not.toContain('Symphony of the Air');

    expect(rec2?.conductors).toEqual(['Alfred Wallenstein']);
    expect(rec2?.ensembles).toEqual(['Symphony of the Air']);
    expect(rec2?.soloists).toEqual(['Arthur Rubinstein']);
    expect(rec2?.conductors).not.toContain('Stanislaw Skrowaczewski');
    expect(rec2?.ensembles).not.toContain('New Symphony Orchestra of London');
  });

  it('Fix D: classifies Esa-Pekka Salonen as conductor and Hilary Hahn as soloist across Schoenberg & Sibelius Violin Concertos', () => {
    const { index } = buildPause2RealAlbumsFixture();

    const schoenbergRec = index.byWork.get('arnold-schoenberg::op-36')?.recordings[0];
    const sibeliusRec = index.byWork.get('jean-sibelius::op-47')?.recordings[0];

    expect(schoenbergRec).toBeDefined();
    expect(schoenbergRec?.conductors).toEqual(['Esa-Pekka Salonen']);
    expect(schoenbergRec?.soloists).toEqual(['Hilary Hahn']);
    expect(schoenbergRec?.ensembles).toEqual(['Swedish Radio Symphony Orchestra']);

    expect(sibeliusRec).toBeDefined();
    expect(sibeliusRec?.conductors).toEqual(['Esa-Pekka Salonen']);
    expect(sibeliusRec?.soloists).toEqual(['Hilary Hahn']);
    expect(sibeliusRec?.ensembles).toEqual(['Swedish Radio Symphony Orchestra']);

    expect(index.performers.conductors.has('esa pekka salonen')).toBe(true);
    expect(index.performers.soloists.has('hilary hahn')).toBe(true);
    expect(index.performers.soloists.has('esa pekka salonen')).toBe(false);
  });
});

describe('General normalizer & performerRoles rules (non-hardcoded)', () => {
  it('strips general internal structural division suffixes across languages and delimiters', () => {
    expect(stripStructuralDivisionSuffix('Messiah, HWV 56, Part I')).toBe('Messiah, HWV 56');
    expect(stripStructuralDivisionSuffix('Messiah, HWV 56: Part 2')).toBe('Messiah, HWV 56');
    expect(stripStructuralDivisionSuffix('St. Matthew Passion, BWV 244 - Teil II')).toBe(
      'St. Matthew Passion, BWV 244',
    );
    expect(stripStructuralDivisionSuffix('Don Giovanni, K. 527, Act I')).toBe(
      'Don Giovanni, K. 527',
    );
    expect(stripStructuralDivisionSuffix('The Well-Tempered Clavier, Book II')).toBe(
      'The Well-Tempered Clavier',
    );
    expect(stripStructuralDivisionSuffix('Préludes, Livre I')).toBe('Préludes');
    expect(stripStructuralDivisionSuffix('El amor brujo, Parte II')).toBe('El amor brujo');
    expect(stripStructuralDivisionSuffix('Orfeo, Pt. 1')).toBe('Orfeo');
    expect(stripStructuralDivisionSuffix('Symphony No. 3, Zweite Abteilung')).toBe(
      'Symphony No. 3',
    );
    expect(stripStructuralDivisionSuffix('Symphony No. 3, Vierte Abteilung')).toBe(
      'Symphony No. 3',
    );
    // Preserves Partita and opus/number suffixes
    expect(stripStructuralDivisionSuffix('Partita No. 2 in D minor, BWV 1004')).toBe(
      'Partita No. 2 in D minor, BWV 1004',
    );
  });

  it('expands plural multi-work album titles and supports single-work bare movement albums', () => {
    const pluralTracks = [
      'I. Allegro',
      'II. Andante',
      'III. Presto',
      'I. Maestoso',
      'II. Adagio',
      'III. Finale',
    ].map((title, idx) =>
      makeTrack({
        path: `D:\\Classical\\Brahms\\0${idx + 1}.flac`,
        album: 'Brahms: Piano Concertos Nos. 1 in D Minor, Op. 15 & 2 in B-Flat Major, Op. 83',
        artist: 'Krystian Zimerman; Simon Rattle; Berliner Philharmoniker',
        artists: ['Krystian Zimerman', 'Simon Rattle', 'Berliner Philharmoniker'],
        title,
        trackNumber: idx + 1,
      }),
    );
    const rawTags = new Map<string, ClassicalRawTags>(
      pluralTracks.map((tr) => [trackKey(tr), { composer: 'Johannes Brahms' }]),
    );

    const normalized = normalizeClassicalTracks(pluralTracks, rawTags);
    expect(normalized[0].workTitle).toBe('Piano Concerto No. 1 in D Minor, Op. 15');
    expect(normalized[0].catalogNormalized).toBe('op-15');
    expect(normalized[3].workTitle).toBe('Piano Concerto No. 2 in B-Flat Major, Op. 83');
    expect(normalized[3].catalogNormalized).toBe('op-83');
    expect(normalized[0].conductors).toEqual(['Simon Rattle']);
    expect(normalized[0].soloists).toEqual(['Krystian Zimerman']);

    // Single-work bare movement album
    const singleWorkTracks = ['I. Allegro', 'II. Adagio', 'III. Menuetto', 'IV. Finale'].map(
      (title, idx) =>
        makeTrack({
          path: `D:\\Classical\\Haydn\\0${idx + 1}.flac`,
          album: 'Haydn: Symphony No. 94 in G Major, Hob. I:94 [FLAC]',
          artist: 'Nikolaus Harnoncourt; Royal Concertgebouw Orchestra',
          artists: ['Nikolaus Harnoncourt', 'Royal Concertgebouw Orchestra'],
          title,
          trackNumber: idx + 1,
        }),
    );
    const haydnTags = new Map<string, ClassicalRawTags>(
      singleWorkTracks.map((tr) => [trackKey(tr), { composer: 'Joseph Haydn' }]),
    );
    const haydnNorm = normalizeClassicalTracks(singleWorkTracks, haydnTags);
    expect(haydnNorm.every((t) => t.workTitle === 'Symphony No. 94 in G Major, Hob. I:94')).toBe(
      true,
    );
    expect(haydnNorm[0].catalogNormalized).toBe('hob-i-94');
    expect(haydnNorm[0].form).toBe('symphony');
    expect(haydnNorm[0].conductors).toEqual(['Nikolaus Harnoncourt']);
  });

  it('uses albumArtist ONLY as fallback when track-level tags yield no performers', () => {
    const composerOnlyArtist = makeTrack({
      path: 'D:\\Classical\\Fallback\\01.flac',
      title: 'Symphony No. 40 in G minor, K. 550: I. Molto allegro',
      artist: 'Wolfgang Amadeus Mozart',
      artists: ['Wolfgang Amadeus Mozart'],
      albumArtist: 'Karl Böhm; Wiener Philharmoniker',
      albumArtists: ['Karl Böhm', 'Wiener Philharmoniker'],
    });
    const norm = normalizeClassicalTrack(composerOnlyArtist, { composer: 'Mozart' });
    expect(norm.conductors).toEqual(['Karl Böhm']);
    expect(norm.ensembles).toEqual(['Wiener Philharmoniker']);
  });

  it('provides curated conductor dictionary (>= 150) plus cond./conductor/dir. heuristics and honors explicit instrumental annotations', () => {
    expect(getKnownConductorCount()).toBeGreaterThanOrEqual(150);
    expect(isKnownConductor('Paavo Järvi')).toBe(true);
    expect(isKnownConductor('Sir Simon Rattle')).toBe(true);
    expect(isKnownConductor('Järvi, Neeme')).toBe(true);
    expect(isKnownConductor('Kristjan Järvi')).toBe(true);
    expect(isKnownConductor('Klaus Mäkelä')).toBe(true);
    expect(isKnownConductor('François-Xavier Roth')).toBe(true);
    expect(isKnownConductor('Hilary Hahn')).toBe(false);

    expect(parseConductorHint('Jane Doe (cond.)')).toEqual({
      isConductor: true,
      cleanName: 'Jane Doe',
      hasExplicitRole: true,
    });
    expect(parseConductorHint('John Smith, dir.')).toEqual({
      isConductor: true,
      cleanName: 'John Smith',
      hasExplicitRole: true,
    });
    expect(parseConductorHint('cond. Maria Rossi')).toEqual({
      isConductor: true,
      cleanName: 'Maria Rossi',
      hasExplicitRole: true,
    });

    // Explicit instrumental role keeps Daniel Barenboim as soloist when tagged "(piano)"
    const pianoTrack = makeTrack({
      path: 'D:\\Classical\\Barenboim\\01.flac',
      title: 'Piano Sonata No. 14 in C-sharp minor, Op. 27, No. 2: I. Adagio sostenuto',
      artist: 'Daniel Barenboim (piano)',
      artists: ['Daniel Barenboim (piano)'],
      albumArtist: 'Ludwig van Beethoven',
    });
    const pianoNorm = normalizeClassicalTrack(pianoTrack, { composer: 'Beethoven' });
    expect(pianoNorm.soloists).toEqual(['Daniel Barenboim']);
    expect(pianoNorm.conductors).toEqual([]);
  });
});
