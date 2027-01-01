import { describe, expect, it } from 'vitest';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import {
  buildClassicalIndex,
  extractArrangementNote,
  extractEditorialNote,
  normalizeClassicalTrack,
  normalizeClassicalTracks,
  parseMovementInfo,
  resolveClassicalPlaybackMeta,
  type ClassicalRawTags,
} from '@/classical';
import { trackKey } from '@/utils/format';

describe('Normalizer v2 — real-world fixtures (Eclipse, Homage to Heifetz, Debussy vs Chopin)', () => {
  it('recognizes unnumbered classical openings as index 0 and groups Carmen Fantasy on Eclipse without falling back to the generic album title', () => {
    // 1. Direct parseMovementInfo checks on unnumbered openings
    expect(parseMovementInfo('Introduction. Allegro moderato')).toEqual({
      movementTitle: 'Introduction. Allegro moderato',
      movementIndex: 0,
      isLikelyMovement: true,
    });
    expect(parseMovementInfo('Introduzione: Largo')).toMatchObject({
      movementIndex: 0,
      isLikelyMovement: true,
    });
    expect(parseMovementInfo('Prélude. Lent')).toMatchObject({
      movementIndex: 0,
      isLikelyMovement: true,
    });
    expect(parseMovementInfo('Vorspiel - Langsam')).toMatchObject({
      movementIndex: 0,
      isLikelyMovement: true,
    });
    // Standalone Debussy title MUST NOT match as opening index 0
    expect(parseMovementInfo("Prélude à l'après-midi d'un faune").movementIndex).toBeNull();

    // 2. Eclipse album fixture: Dvořák Concerto + Sarasate Carmen Fantasy (piece name on opening track)
    const eclipseTracks = [
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\01.flac',
        album: 'Eclipse',
        artist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        artists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        albumArtist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        albumArtists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        title: 'Violin Concerto in A Minor, Op. 53: I. Allegro ma non troppo',
        trackNumber: 1,
        date: '2022',
      }),
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\02.flac',
        album: 'Eclipse',
        artist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        artists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        albumArtist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        albumArtists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        title: 'Violin Concerto in A Minor, Op. 53: II. Adagio ma non troppo',
        trackNumber: 2,
        date: '2022',
      }),
      // Sarasate Carmen Fantasy: opening track carries piece name; following 3 tracks are bare movements
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\03.flac',
        album: 'Eclipse',
        artist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        artists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        albumArtist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        albumArtists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        title: 'Carmen Fantasy, Op. 25: Introduction. Allegro moderato',
        trackNumber: 3,
        date: '2022',
      }),
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\04.flac',
        album: 'Eclipse',
        artist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        artists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        albumArtist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        albumArtists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        title: 'I. Moderato',
        trackNumber: 4,
        date: '2022',
      }),
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\05.flac',
        album: 'Eclipse',
        artist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        artists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        albumArtist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        albumArtists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        title: 'II. Lento assai',
        trackNumber: 5,
        date: '2022',
      }),
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\06.flac',
        album: 'Eclipse',
        artist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        artists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        albumArtist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        albumArtists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        title: 'III. Allegro moderato',
        trackNumber: 6,
        date: '2022',
      }),
    ];

    const rawTags = new Map<string, ClassicalRawTags>([
      [trackKey(eclipseTracks[0]), { composer: 'Antonín Dvořák' }],
      [trackKey(eclipseTracks[1]), { composer: 'Antonín Dvořák' }],
      [trackKey(eclipseTracks[2]), { composer: 'Pablo de Sarasate' }],
      [trackKey(eclipseTracks[3]), { composer: 'Pablo de Sarasate' }],
      [trackKey(eclipseTracks[4]), { composer: 'Pablo de Sarasate' }],
      [trackKey(eclipseTracks[5]), { composer: 'Pablo de Sarasate' }],
    ]);

    const normalized = normalizeClassicalTracks(eclipseTracks, rawTags);
    const index = buildClassicalIndex(normalized);

    const sarasate = index.byComposer.get('pablo-de-sarasate');
    expect(sarasate).toBeDefined();
    expect(sarasate?.workCount).toBe(1);

    const carmen = index.byWork.get(sarasate!.workIds[0]);
    expect(carmen?.title).toBe('Carmen Fantasy, Op. 25');
    expect(carmen?.title).not.toBe('Eclipse');
    expect(carmen?.recordings).toHaveLength(1);
    expect(carmen?.recordings[0].movements).toHaveLength(4);
    expect(carmen?.recordings[0].movements.map((m) => m.movementTitle)).toEqual([
      'Introduction. Allegro moderato',
      'I. Moderato',
      'II. Lento assai',
      'III. Allegro moderato',
    ]);
    expect(carmen?.recordings[0].movements[0].movementIndex).toBe(0);
    expect(carmen?.recordings[0].conductors).toEqual(['Andrés Orozco-Estrada']);
    expect(carmen?.recordings[0].soloists).toEqual(['Hilary Hahn']);
    expect(carmen?.recordings[0].ensembles).toEqual(['Frankfurt Radio Symphony']);
    expect(index.performers.conductors.get('andres orozco estrada')?.instrumentLabel).toBe(
      'Conductor',
    );
    expect(index.performers.soloists.get('hilary hahn')?.instrumentLabel).toBe('Violin');
  });

  it('groups 4 completely bare Carmen Fantasy tracks together on Eclipse without falling back to "Eclipse"', () => {
    const tracks = [
      makeTrack({
        path: 'D:\\Classical\\EclipseBare\\01.flac',
        album: 'Eclipse',
        title: 'Violin Concerto in A Minor, Op. 53: I. Allegro ma non troppo',
        trackNumber: 1,
      }),
      makeTrack({
        path: 'D:\\Classical\\EclipseBare\\02.flac',
        album: 'Eclipse',
        title: 'Introduction. Allegro moderato',
        trackNumber: 2,
      }),
      makeTrack({
        path: 'D:\\Classical\\EclipseBare\\03.flac',
        album: 'Eclipse',
        title: 'I. Moderato',
        trackNumber: 3,
      }),
      makeTrack({
        path: 'D:\\Classical\\EclipseBare\\04.flac',
        album: 'Eclipse',
        title: 'II. Lento assai',
        trackNumber: 4,
      }),
      makeTrack({
        path: 'D:\\Classical\\EclipseBare\\05.flac',
        album: 'Eclipse',
        title: 'III. Allegro moderato',
        trackNumber: 5,
      }),
    ];

    const rawTags = new Map<string, ClassicalRawTags>([
      [
        trackKey(tracks[0]),
        { composer: 'Antonín Dvořák', work: 'Violin Concerto in A Minor, Op. 53' },
      ],
      [trackKey(tracks[1]), { composer: 'Pablo de Sarasate' }],
      [trackKey(tracks[2]), { composer: 'Pablo de Sarasate' }],
      [trackKey(tracks[3]), { composer: 'Pablo de Sarasate' }],
      [trackKey(tracks[4]), { composer: 'Pablo de Sarasate' }],
    ]);

    const index = buildClassicalIndex(normalizeClassicalTracks(tracks, rawTags));
    const sarasate = index.byComposer.get('pablo-de-sarasate');
    expect(sarasate?.workCount).toBe(1);
    const work = index.byWork.get(sarasate!.workIds[0]);
    expect(work?.recordings[0].movements).toHaveLength(4);
    expect(work?.title).not.toBe('Eclipse');
    expect(work?.title).not.toMatch(/Untitled Work/i);
    expect(work?.title).toBe('Introduction. Allegro moderato');

    // When WORK exists on opening track, all 4 tracks adopt that WORK title
    const rawWithWork = new Map<string, ClassicalRawTags>(rawTags);
    rawWithWork.set(trackKey(tracks[1]), {
      composer: 'Pablo de Sarasate',
      work: 'Carmen Fantasy, Op. 25',
    });
    const indexWithWork = buildClassicalIndex(normalizeClassicalTracks(tracks, rawWithWork));
    const sarasateWithWork = indexWithWork.byComposer.get('pablo-de-sarasate');
    expect(sarasateWithWork?.workCount).toBe(1);
    const workWithTag = indexWithWork.byWork.get(sarasateWithWork!.workIds[0]);
    expect(workWithTag?.title).toBe('Carmen Fantasy, Op. 25');
    expect(workWithTag?.recordings[0].movements).toHaveLength(4);
  });

  it('strips duplicated composer surname/full-name prefixes and extracts (Arr. ...) / (Transcr. ...) to arrangementNote (Homage to Heifetz fixture)', () => {
    expect(
      extractArrangementNote(
        'VIII. La fille aux cheveux de lin (Arr. Spindler for Violin & Orchestra)',
      ),
    ).toEqual({
      cleanText: 'VIII. La fille aux cheveux de lin',
      arrangementNote: 'Arr. Spindler for Violin & Orchestra',
    });

    const ponceTrack = makeTrack({
      path: 'D:\\Classical\\HomageToHeifetz\\01.flac',
      album: 'Homage to Heifetz',
      artist: 'Itzhak Perlman',
      artists: ['Itzhak Perlman'],
      albumArtist: 'Itzhak Perlman',
      title: 'Ponce: Estrellita (Arr. Heifetz for Violin & Piano)',
      trackNumber: 1,
      date: '2015',
    });

    const debussyTrack = makeTrack({
      path: 'D:\\Classical\\HomageToHeifetz\\02.flac',
      album: 'Homage to Heifetz',
      artist: 'Itzhak Perlman; London Philharmonic Orchestra',
      artists: ['Itzhak Perlman', 'London Philharmonic Orchestra'],
      albumArtist: 'Itzhak Perlman',
      title:
        'Debussy: Préludes, Book 1, L. 117: VIII. La fille aux cheveux de lin (Arr. Spindler for Violin & Orchestra)',
      trackNumber: 2,
      date: '2015',
    });

    const rachTranscrTrack = makeTrack({
      path: 'D:\\Classical\\HomageToHeifetz\\03.flac',
      album: 'Homage to Heifetz',
      artist: 'Itzhak Perlman',
      artists: ['Itzhak Perlman'],
      albumArtist: 'Itzhak Perlman',
      title: 'Rachmaninoff: Vocalise, Op. 34, No. 14 (Transcr. Press for Violin & Piano)',
      trackNumber: 3,
      date: '2015',
    });

    const rawTags = new Map<string, ClassicalRawTags>([
      [trackKey(ponceTrack), { composer: 'Manuel María Ponce' }],
      [trackKey(debussyTrack), { composer: 'Claude Debussy' }],
      [trackKey(rachTranscrTrack), { composer: 'Sergei Rachmaninoff' }],
    ]);

    const normalized = normalizeClassicalTracks(
      [ponceTrack, debussyTrack, rachTranscrTrack],
      rawTags,
    );

    // Ponce (non-dictionary composer): surname prefix stripped cleanly
    expect(normalized[0].workTitle).toBe('Estrellita');
    expect(normalized[0].arrangementNote).toBe('Arr. Heifetz for Violin & Piano');

    // Debussy: composer prefix stripped + movement clean + arrangementNote populated
    expect(normalized[1].workTitle).toBe('Préludes, Book 1, L. 117');
    expect(normalized[1].movementTitle).toBe('VIII. La fille aux cheveux de lin');
    expect(normalized[1].arrangementNote).toBe('Arr. Spindler for Violin & Orchestra');

    // Rachmaninoff: composer prefix stripped + Transcr. extracted
    expect(normalized[2].workTitle).toBe('Vocalise, Op. 34, No. 14');
    expect(normalized[2].arrangementNote).toBe('Transcr. Press for Violin & Piano');

    // Playback meta propagates arrangementNote and keeps movementProgressLabel clean
    const index = buildClassicalIndex(normalized);
    const debussyMeta = resolveClassicalPlaybackMeta(debussyTrack, index);
    expect(debussyMeta?.workTitle).toBe('Préludes, Book 1, L. 117');
    expect(debussyMeta?.movementProgressLabel).toBe('VIII. La fille aux cheveux de lin');
    expect(debussyMeta?.arrangementNote).toBe('Arr. Spindler for Violin & Orchestra');
  });

  it('inherits single unambiguous orchestra from albumArtist for Abbado Debussy while keeping Rubinstein Chopin orchestras strictly isolated', () => {
    // Debussy Prélude: track ARTIST has only conductor Claudio Abbado; albumArtist carries Berliner Philharmoniker
    const debussyTrack = makeTrack({
      path: 'D:\\Classical\\DebussyAbbado\\01.flac',
      album: "Debussy: Prélude à l'après-midi d'un faune · La Mer",
      artist: 'Claudio Abbado',
      artists: ['Claudio Abbado'],
      albumArtist: 'Claudio Abbado; Berliner Philharmoniker',
      albumArtists: ['Claudio Abbado', 'Berliner Philharmoniker'],
      title: "Prélude à l'après-midi d'un faune, L. 86",
      trackNumber: 1,
      date: '1987',
    });

    const debussyNorm = normalizeClassicalTrack(debussyTrack, {
      composer: 'Claude Debussy',
      work: "Prélude à l'après-midi d'un faune, L. 86",
    });
    expect(debussyNorm.conductors).toEqual(['Claudio Abbado']);
    expect(debussyNorm.ensembles).toEqual(['Berliner Philharmoniker']);

    // Chopin 1 & 2 (Rubinstein): multi-orchestra album MUST NOT leak across concertos even if one track omits orchestra
    const chopinAlbumArtist =
      'Arthur Rubinstein; New Symphony Orchestra of London; Stanislaw Skrowaczewski; Symphony of the Air; Alfred Wallenstein';
    const chopinTracks = [
      makeTrack({
        path: 'D:\\Classical\\ChopinRubinstein\\01.flac',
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
        title: 'I. Allegro maestoso',
        trackNumber: 1,
      }),
      makeTrack({
        path: 'D:\\Classical\\ChopinRubinstein\\02.flac',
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
        title: 'I. Maestoso',
        trackNumber: 2,
      }),
      makeTrack({
        path: 'D:\\Classical\\ChopinRubinstein\\03.flac',
        album: 'Chopin: Piano Concertos Nos. 1 & 2',
        artist: 'Arthur Rubinstein',
        artists: ['Arthur Rubinstein'],
        albumArtist: chopinAlbumArtist,
        albumArtists: [
          'Arthur Rubinstein',
          'New Symphony Orchestra of London',
          'Stanislaw Skrowaczewski',
          'Symphony of the Air',
          'Alfred Wallenstein',
        ],
        title: 'Nocturne in F-sharp major, Op. 15, No. 2',
        trackNumber: 3,
      }),
    ];

    const chopinRaw = new Map<string, ClassicalRawTags>([
      [
        trackKey(chopinTracks[0]),
        { composer: 'Frédéric Chopin', work: 'Piano Concerto No. 1, Op. 11' },
      ],
      [
        trackKey(chopinTracks[1]),
        { composer: 'Frédéric Chopin', work: 'Piano Concerto No. 2, Op. 21' },
      ],
      [trackKey(chopinTracks[2]), { composer: 'Frédéric Chopin', work: 'Nocturne, Op. 15, No. 2' }],
    ]);

    const chopinNorm = normalizeClassicalTracks(chopinTracks, chopinRaw);
    expect(chopinNorm[0].ensembles).toEqual(['New Symphony Orchestra of London']);
    expect(chopinNorm[1].ensembles).toEqual(['Symphony of the Air']);
    expect(chopinNorm[2].ensembles).toEqual([]);
  });

  it('never emits "Untitled Work" even for bare movement runs with missing album titles or empty track titles, and strips editorial remaster tags', () => {
    expect(extractEditorialNote('II. Larghetto (2022 Remastered, Studio 1961)')).toEqual({
      cleanText: 'II. Larghetto',
      editorialNote: '2022 Remastered, Studio 1961',
    });
    expect(extractEditorialNote('III. Rondo (1961 Recording)')).toEqual({
      cleanText: 'III. Rondo',
      editorialNote: '1961 Recording',
    });
    expect(extractEditorialNote('IV. Finale [Remastered]')).toEqual({
      cleanText: 'IV. Finale',
      editorialNote: 'Remastered',
    });
    expect(extractEditorialNote('I. Allegro ma non troppo (Live)')).toEqual({
      cleanText: 'I. Allegro ma non troppo (Live)',
    });

    const bareNoAlbum = [
      makeTrack({
        path: 'D:\\Classical\\NoAlbum\\01.flac',
        album: '',
        title: 'I. Allegro con brio',
        trackNumber: 1,
      }),
      makeTrack({
        path: 'D:\\Classical\\NoAlbum\\02.flac',
        album: '',
        title: 'II. Adagio',
        trackNumber: 2,
      }),
    ];
    const bareNorm = normalizeClassicalTracks(bareNoAlbum);
    for (const item of bareNorm) {
      expect(item.workTitle).not.toMatch(/Untitled Work/i);
      expect(item.workTitle.length).toBeGreaterThan(0);
    }

    const emptyTitleWithAlbum = normalizeClassicalTrack(
      makeTrack({
        path: 'D:\\Classical\\EmptyTitle\\01.flac',
        album: 'Bach: Goldberg Variations (2022 Remastered)',
        title: '',
      }),
      { composer: 'Johann Sebastian Bach' },
    );
    expect(emptyTitleWithAlbum.workTitle).toBe('Goldberg Variations');
    expect(emptyTitleWithAlbum.workTitle).not.toMatch(/Untitled Work/i);

    const completelyEmpty = normalizeClassicalTrack(
      makeTrack({
        path: 'D:\\Classical\\EmptyAll\\Nocturne_Op9.flac',
        album: '',
        title: '',
      }),
      { composer: 'Frédéric Chopin' },
    );
    expect(completelyEmpty.workTitle).toBe('Nocturne_Op9');
    expect(completelyEmpty.workTitle).not.toMatch(/Untitled Work/i);
  });
});
