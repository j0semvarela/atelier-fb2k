import { describe, expect, it } from 'vitest';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import {
  buildClassicalIndex,
  normalizeClassicalTracks,
  partitionLibrary,
  resolveComposer,
  searchClassicalIndex,
} from '@/classical';
import type { ClassicalRawTags } from '@/classical/types';
import { trackKey } from '@/utils/format';

function buildBeethoven9Fixtures() {
  const karajanPaths = [
    'C:\\Music\\Classical\\Beethoven - Sym 9 (Karajan 1963)\\01 Allegro.flac',
    'C:\\Music\\Classical\\Beethoven - Sym 9 (Karajan 1963)\\02 Molto vivace.flac',
    'C:\\Music\\Classical\\Beethoven - Sym 9 (Karajan 1963)\\03 Adagio.flac',
    'C:\\Music\\Classical\\Beethoven - Sym 9 (Karajan 1963)\\04 Presto.flac',
  ];
  const bernsteinPaths = [
    'C:\\Music\\Classical\\Beethoven - Sym 9 (Bernstein 1989)\\01 Allegro.flac',
    'C:\\Music\\Classical\\Beethoven - Sym 9 (Bernstein 1989)\\02 Molto vivace.flac',
    'C:\\Music\\Classical\\Beethoven - Sym 9 (Bernstein 1989)\\03 Adagio.flac',
    'C:\\Music\\Classical\\Beethoven - Sym 9 (Bernstein 1989)\\04 Presto.flac',
  ];

  const movementNames = [
    'I. Allegro ma non troppo, un poco maestoso',
    'II. Molto vivace',
    'III. Adagio molto e cantabile',
    'IV. Presto – Allegro assai',
  ];
  const karajanDurations = [910, 620, 945, 1460];
  const bernsteinDurations = [990, 710, 1120, 1680];

  const tracks = [
    // Deliberately supply Karajan movements out of order to test strict sorting
    makeTrack({
      path: karajanPaths[2],
      title: movementNames[2],
      artist: 'Berliner Philharmoniker',
      albumArtist: 'Herbert von Karajan; Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9 (1963)',
      genre: 'Classical',
      date: '1963',
      discNumber: 1,
      trackNumber: 3,
      duration: karajanDurations[2],
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    makeTrack({
      path: karajanPaths[0],
      title: movementNames[0],
      artist: 'Berliner Philharmoniker',
      albumArtist: 'Herbert von Karajan; Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9 (1963)',
      genre: 'Classical',
      date: '1963',
      discNumber: 1,
      trackNumber: 1,
      duration: karajanDurations[0],
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    makeTrack({
      path: karajanPaths[3],
      title: movementNames[3],
      artist: 'Berliner Philharmoniker',
      albumArtist: 'Herbert von Karajan; Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9 (1963)',
      genre: 'Classical',
      date: '1963',
      discNumber: 1,
      trackNumber: 4,
      duration: karajanDurations[3],
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    makeTrack({
      path: karajanPaths[1],
      title: movementNames[1],
      artist: 'Berliner Philharmoniker',
      albumArtist: 'Herbert von Karajan; Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9 (1963)',
      genre: 'Classical',
      date: '1963',
      discNumber: 1,
      trackNumber: 2,
      duration: karajanDurations[1],
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    // Bernstein 1989 16-bit / 44.1 kHz
    ...bernsteinPaths.map((p, idx) =>
      makeTrack({
        path: p,
        title: movementNames[idx],
        artist: 'Bavarian Radio Symphony Orchestra',
        albumArtist: 'Leonard Bernstein',
        album: 'Ode to Freedom: Symphony No. 9',
        genre: 'Classical',
        date: '1989-12-25',
        discNumber: 1,
        trackNumber: idx + 1,
        duration: bernsteinDurations[idx],
        sampleRate: 44100,
        codec: 'FLAC',
      }),
    ),
  ];

  const rawTags = new Map<string, ClassicalRawTags>();
  karajanPaths.forEach((p, idx) => {
    rawTags.set(p, {
      composer: 'Ludwig van Beethoven',
      work: 'Symphony No. 9 in D minor, Op. 125',
      movementName: movementNames[idx],
      movement: `${idx + 1}/4`,
      conductor: idx === 0 ? 'HERBERT VON KARAJAN' : 'Herbert von Karajan',
      orchestra: 'Berliner Philharmoniker',
      performer: idx === 3 ? 'Gundula Janowitz; Wiener Singverein' : undefined,
      bitDepth: 24,
      encoding: 'lossless',
    });
  });

  bernsteinPaths.forEach((p, idx) => {
    rawTags.set(p, {
      composer: 'Beethoven, Ludwig van',
      work: 'Sinfonía nº 9, Op. 125',
      movementName: movementNames[idx],
      movement: `${idx + 1}/4`,
      conductor: 'Leonard Bernstein',
      orchestra: 'Bavarian Radio Symphony Orchestra',
      bitDepth: 16,
      encoding: 'lossless',
    });
  });

  return {
    normalized: normalizeClassicalTracks(tracks, rawTags),
    karajanPaths,
    bernsteinPaths,
    karajanTotal: karajanDurations.reduce((a, b) => a + b, 0),
    bernsteinTotal: bernsteinDurations.reduce((a, b) => a + b, 0),
  };
}

describe('classical/classicalIndex — buildClassicalIndex', () => {
  it('returns an empty index cleanly when given no tracks', () => {
    const index = buildClassicalIndex([]);
    expect(index.trackCount).toBe(0);
    expect(index.workCount).toBe(0);
    expect(index.composerCount).toBe(0);
    expect(index.recordingCount).toBe(0);
    expect(index.byComposer.size).toBe(0);
    expect(index.byWork.size).toBe(0);
    expect(index.recordingsById.size).toBe(0);
    expect(index.byTrackKey.size).toBe(0);
    expect(index.albums).toEqual([]);
    expect(index.recentRecordings).toEqual([]);
  });

  it('groups Karajan 1963 (24/96) and Bernstein 1989 (16/44.1) under the same work with strict movement order', () => {
    const { normalized, karajanPaths, karajanTotal, bernsteinTotal } = buildBeethoven9Fixtures();
    const index = buildClassicalIndex(normalized);

    expect(index.composerCount).toBe(1);
    expect(index.workCount).toBe(1);
    expect(index.recordingCount).toBe(2);
    expect(index.trackCount).toBe(8);

    const composer = index.byComposer.get('ludwig-van-beethoven');
    expect(composer).toBeDefined();
    expect(composer).toMatchObject({
      id: 'ludwig-van-beethoven',
      name: 'Ludwig van Beethoven',
      sortName: 'Beethoven, Ludwig van',
      birthYear: 1770,
      deathYear: 1827,
      period: 'classical',
      nationality: 'German',
      workCount: 1,
      recordingCount: 2,
      trackCount: 8,
    });

    const work = index.byWork.get('ludwig-van-beethoven::op-125');
    expect(work).toBeDefined();
    expect(work?.title).toBe('Symphony No. 9 in D minor, Op. 125');
    expect(work?.catalogNumber).toBe('Op. 125');
    expect(work?.form).toBe('symphony');
    expect(work?.period).toBe('classical');
    expect(work?.recordings).toHaveLength(2);

    // Sorted by year desc -> Bernstein 1989 first, Karajan 1963 second
    const bernsteinRec = work?.recordings.find((r) => r.conductors.includes('Leonard Bernstein'));
    const karajanRec = work?.recordings.find((r) => r.conductors.includes('Herbert von Karajan'));

    expect(karajanRec).toBeDefined();
    expect(karajanRec).toMatchObject({
      year: '1963',
      totalDuration: karajanTotal,
      codecSummary: 'FLAC',
      maxSampleRate: 96000,
      bitDepth: 24,
      isLossless: true,
      isHiRes: true,
      coverTrackPath: karajanPaths[0],
      coverTrackSubsong: 0,
      albumDir: 'C:\\Music\\Classical\\Beethoven - Sym 9 (Karajan 1963)',
    });
    expect(karajanRec?.conductors).toEqual(['Herbert von Karajan']);
    expect(karajanRec?.ensembles).toContain('Berliner Philharmoniker');
    expect(karajanRec?.soloists).toContain('Gundula Janowitz');

    // Movements must be strictly ordered 1..4 despite out-of-order input
    expect(karajanRec?.movements.map((m) => m.trackNumber)).toEqual([1, 2, 3, 4]);
    expect(karajanRec?.movements.map((m) => m.movementPosition)).toEqual([1, 2, 3, 4]);
    expect(karajanRec?.movements.every((m) => m.movementTotal === 4)).toBe(true);

    expect(bernsteinRec).toBeDefined();
    expect(bernsteinRec).toMatchObject({
      year: '1989',
      totalDuration: bernsteinTotal,
      codecSummary: 'FLAC',
      maxSampleRate: 44100,
      bitDepth: 16,
      isLossless: true,
      isHiRes: false,
    });
    expect(bernsteinRec?.movements.map((m) => m.movementPosition)).toEqual([1, 2, 3, 4]);

    // Period & form maps
    expect(index.byPeriod.get('classical')).toEqual(['ludwig-van-beethoven::op-125']);
    expect(index.byForm.get('symphony')).toEqual(['ludwig-van-beethoven::op-125']);

    // Performers index (case-merged Karajan)
    const karajanPerf = index.performers.conductors.get('herbert von karajan');
    expect(karajanPerf).toMatchObject({
      name: 'Herbert von Karajan',
      role: 'conductor',
      recordingCount: 1,
      workCount: 1,
      trackCount: 4,
    });
    expect(index.performers.conductors.get('leonard bernstein')?.recordingCount).toBe(1);
    expect(index.performers.ensembles.get('berliner philharmoniker')?.recordingCount).toBe(1);
    expect(index.performers.soloists.get('gundula janowitz')?.recordingCount).toBe(1);
  });

  it('resolves playing track in O(1) via byTrackKey with movementPosition/movementTotal and subsong support', () => {
    const { normalized, karajanPaths } = buildBeethoven9Fixtures();
    const cueTracks = [
      makeTrack({
        path: 'C:\\Music\\Classical\\Bach\\Suites.flac',
        subsong: 1,
        title: 'Cello Suite No. 1 in G major, BWV 1007: I. Prélude',
        artist: 'Pablo Casals',
        album: 'Bach: Cello Suites',
        genre: 'Baroque',
        date: '1936',
        discNumber: 1,
        trackNumber: 1,
        duration: 155,
      }),
      makeTrack({
        path: 'C:\\Music\\Classical\\Bach\\Suites.flac',
        subsong: 2,
        title: 'Cello Suite No. 1 in G major, BWV 1007: II. Allemande',
        artist: 'Pablo Casals',
        album: 'Bach: Cello Suites',
        genre: 'Baroque',
        date: '1936',
        discNumber: 1,
        trackNumber: 2,
        duration: 210,
      }),
    ];
    const cueRaw = new Map<string, ClassicalRawTags>([
      [trackKey(cueTracks[0]), { composer: 'J.S. Bach', bitDepth: 16, encoding: 'lossless' }],
      [trackKey(cueTracks[1]), { composer: 'J.S. Bach', bitDepth: 16, encoding: 'lossless' }],
    ]);

    const index = buildClassicalIndex([
      ...normalized,
      ...normalizeClassicalTracks(cueTracks, cueRaw),
    ]);

    const mov2 = index.byTrackKey.get(karajanPaths[1]);
    expect(mov2).toBeDefined();
    expect(mov2?.workKey).toBe('ludwig-van-beethoven::op-125');
    expect(mov2?.movementPosition).toBe(2);
    expect(mov2?.movementTotal).toBe(4);
    expect(index.recordingsById.get(mov2?.recordingId ?? '')?.conductors).toEqual([
      'Herbert von Karajan',
    ]);

    const subsong2 = index.byTrackKey.get('C:\\Music\\Classical\\Bach\\Suites.flac|subsong:2');
    expect(subsong2).toBeDefined();
    expect(subsong2?.workKey).toBe('johann-sebastian-bach::bwv-1007');
    expect(subsong2?.movementPosition).toBe(2);
    expect(subsong2?.movementTotal).toBe(2);
  });

  it('merges a 12-disc box set with per-disc subtitles, isBoxSet, and collapseDiscsByDefault', () => {
    const boxTracks = [];
    const rawTags = new Map<string, ClassicalRawTags>();

    for (let disc = 1; disc <= 12; disc++) {
      const discLabel = `CD${String(disc).padStart(2, '0')}`;
      const subtitle = `Disc ${disc}: Symphonies & Overtures Vol. ${disc}`;
      for (let trk = 1; trk <= 2; trk++) {
        const path = `C:\\Music\\Classical\\Complete Box Set\\${discLabel}\\0${trk} Track.flac`;
        boxTracks.push(
          makeTrack({
            path,
            title: `Symphony No. ${disc}: ${trk === 1 ? 'I. Allegro' : 'II. Adagio'}`,
            artist: 'Berliner Philharmoniker',
            albumArtist: 'Herbert von Karajan',
            album: 'Beethoven: Complete Orchestral Edition',
            genre: 'Classical',
            date: '1977',
            discNumber: disc,
            trackNumber: trk,
            duration: 420,
            sampleRate: 44100,
            codec: 'FLAC',
          }),
        );
        rawTags.set(path, {
          composer: 'Ludwig van Beethoven',
          work: `Symphony No. ${disc}`,
          movementName: trk === 1 ? 'I. Allegro' : 'II. Adagio',
          conductor: 'Herbert von Karajan',
          orchestra: 'Berliner Philharmoniker',
          discSubtitle: subtitle,
          bitDepth: 16,
          encoding: 'lossless',
        });
      }
    }

    // Add a 2-disc album and a 4-disc set to verify threshold boundaries
    const twoDiscTracks = [1, 2].map((d) =>
      makeTrack({
        path: `C:\\Music\\Classical\\TwoDisc\\Disc ${d}\\01.flac`,
        title: `Act ${d}`,
        album: 'Two-Disc Opera',
        albumArtist: 'Georg Solti',
        discNumber: d,
        trackNumber: 1,
        duration: 1800,
      }),
    );
    const fourDiscTracks = [1, 2, 3, 4].map((d) =>
      makeTrack({
        path: `C:\\Music\\Classical\\FourDisc\\CD${d}\\01.flac`,
        title: `Part ${d}`,
        album: 'Four-Disc Ring Cycle',
        albumArtist: 'Georg Solti',
        discNumber: d,
        trackNumber: 1,
        duration: 2400,
      }),
    );

    const normalized = normalizeClassicalTracks(
      [...boxTracks, ...twoDiscTracks, ...fourDiscTracks],
      rawTags,
    );
    const index = buildClassicalIndex(normalized);

    expect(index.albums).toHaveLength(3);

    const box = index.albums.find((a) => a.title === 'Beethoven: Complete Orchestral Edition');
    expect(box).toBeDefined();
    expect(box?.discCount).toBe(12);
    expect(box?.isBoxSet).toBe(true);
    expect(box?.collapseDiscsByDefault).toBe(true);
    expect(box?.albumDir).toBe('C:\\Music\\Classical\\Complete Box Set');
    expect(box?.discs).toHaveLength(12);
    expect(box?.discs[0]).toMatchObject({
      discNumber: 1,
      subtitle: 'Disc 1: Symphonies & Overtures Vol. 1',
      trackCount: 2,
      totalDuration: 840,
    });
    expect(box?.discs[11]).toMatchObject({
      discNumber: 12,
      subtitle: 'Disc 12: Symphonies & Overtures Vol. 12',
      trackCount: 2,
    });
    expect(index.albumsById.get(box?.id ?? '')).toBe(box);

    const twoDisc = index.albums.find((a) => a.title === 'Two-Disc Opera');
    expect(twoDisc?.discCount).toBe(2);
    expect(twoDisc?.isBoxSet).toBe(false);
    expect(twoDisc?.collapseDiscsByDefault).toBe(false);

    const fourDisc = index.albums.find((a) => a.title === 'Four-Disc Ring Cycle');
    expect(fourDisc?.discCount).toBe(4);
    expect(fourDisc?.isBoxSet).toBe(true);
    expect(fourDisc?.collapseDiscsByDefault).toBe(false);
  });

  it('orders recentRecordings by recentTrackKeys when provided and falls back to date descending', () => {
    const { normalized, karajanPaths } = buildBeethoven9Fixtures();

    // Without recentTrackKeys -> Bernstein (1989-12-25) comes before Karajan (1963)
    const fallbackIndex = buildClassicalIndex(normalized);
    expect(fallbackIndex.recentRecordings).toHaveLength(2);
    expect(fallbackIndex.recentRecordings[0].year).toBe('1989');
    expect(fallbackIndex.recentRecordings[1].year).toBe('1963');

    // With explicit recentTrackKeys -> Karajan marked recent and returned first
    const recentIndex = buildClassicalIndex(normalized, {
      recentTrackKeys: new Set([karajanPaths[2]]),
    });
    expect(recentIndex.recentRecordings).toHaveLength(1);
    expect(recentIndex.recentRecordings[0].conductors).toEqual(['Herbert von Karajan']);
    expect(recentIndex.recentRecordings[0].isRecent).toBe(true);
  });

  it('separates colliding edition folders with identical album and artist metadata', () => {
    const tracks = [
      makeTrack({
        path: 'C:\\Music\\Classical\\Master 24-96\\01.flac',
        title: 'I. Allegro',
        album: 'Symphony No. 5',
        albumArtist: 'Carlos Kleiber',
        discNumber: 1,
        trackNumber: 1,
        sampleRate: 96000,
      }),
      makeTrack({
        path: 'C:\\Music\\Classical\\Master 16-44\\01.flac',
        title: 'I. Allegro',
        album: 'Symphony No. 5',
        albumArtist: 'Carlos Kleiber',
        discNumber: 1,
        trackNumber: 1,
        sampleRate: 44100,
      }),
    ];
    const rawTags = new Map<string, ClassicalRawTags>([
      [tracks[0].path, { composer: 'Beethoven', work: 'Symphony No. 5, Op. 67', bitDepth: 24 }],
      [tracks[1].path, { composer: 'Beethoven', work: 'Symphony No. 5, Op. 67', bitDepth: 16 }],
    ]);

    const index = buildClassicalIndex(normalizeClassicalTracks(tracks, rawTags));
    expect(index.albums).toHaveLength(2);
    expect(index.recordingCount).toBe(2);
    expect(index.workCount).toBe(1);
  });

  it('orders movements across multiple discs and falls back to movementIndex when trackNumber is 0', () => {
    const tracks = [
      makeTrack({
        path: 'C:\\Music\\Classical\\Opera\\CD2\\01.flac',
        title: 'Act II, Scene 1',
        album: 'Don Giovanni',
        albumArtist: 'Carlo Maria Giulini',
        discNumber: 2,
        trackNumber: 1,
        duration: 400,
      }),
      makeTrack({
        path: 'C:\\Music\\Classical\\Opera\\CD1\\02.flac',
        title: 'Act I, Scene 2',
        album: 'Don Giovanni',
        albumArtist: 'Carlo Maria Giulini',
        discNumber: 1,
        trackNumber: 2,
        duration: 380,
      }),
      makeTrack({
        path: 'C:\\Music\\Classical\\Opera\\CD1\\01.flac',
        title: 'Act I, Scene 1',
        album: 'Don Giovanni',
        albumArtist: 'Carlo Maria Giulini',
        discNumber: 1,
        trackNumber: 1,
        duration: 350,
      }),
      // Untagged trackNumber=0 tracks ordered via movementIndex (path order intentionally inverted)
      makeTrack({
        path: 'C:\\Music\\Classical\\Sonata\\a-presto.flac',
        title: 'III. Presto agitato',
        album: 'Moonlight Sonata',
        albumArtist: 'Maurizio Pollini',
        discNumber: 1,
        trackNumber: 0,
        duration: 430,
      }),
      makeTrack({
        path: 'C:\\Music\\Classical\\Sonata\\z-adagio.flac',
        title: 'I. Adagio sostenuto',
        album: 'Moonlight Sonata',
        albumArtist: 'Maurizio Pollini',
        discNumber: 1,
        trackNumber: 0,
        duration: 360,
      }),
    ];
    const rawTags = new Map<string, ClassicalRawTags>([
      [tracks[0].path, { composer: 'Mozart', work: 'Don Giovanni, K. 527', movement: '3' }],
      [tracks[1].path, { composer: 'Mozart', work: 'Don Giovanni, K. 527', movement: '2' }],
      [tracks[2].path, { composer: 'Mozart', work: 'Don Giovanni, K. 527', movement: '1' }],
      [
        tracks[3].path,
        {
          composer: 'Beethoven',
          work: 'Piano Sonata No. 14, Op. 27, No. 2',
          movementName: 'III. Presto agitato',
        },
      ],
      [
        tracks[4].path,
        {
          composer: 'Beethoven',
          work: 'Piano Sonata No. 14, Op. 27, No. 2',
          movementName: 'I. Adagio sostenuto',
        },
      ],
    ]);

    const index = buildClassicalIndex(normalizeClassicalTracks(tracks, rawTags));

    const operaWork = index.byWork.get('wolfgang-amadeus-mozart::k-527');
    expect(operaWork?.recordings).toHaveLength(1);
    expect(
      operaWork?.recordings[0].movements.map((m) => `${m.discNumber}:${m.trackNumber}`),
    ).toEqual(['1:1', '1:2', '2:1']);
    expect(operaWork?.recordings[0].movements.map((m) => m.movementPosition)).toEqual([1, 2, 3]);

    const sonataWork = index.byWork.get('ludwig-van-beethoven::op-27-no-2');
    expect(sonataWork?.recordings).toHaveLength(1);
    expect(sonataWork?.recordings[0].movements.map((m) => m.movementIndex)).toEqual([1, 3]);
    expect(sonataWork?.recordings[0].movements.map((m) => m.movementPosition)).toEqual([1, 2]);
  });

  it('exports the clean classical module barrel API', () => {
    expect(typeof buildClassicalIndex).toBe('function');
    expect(typeof searchClassicalIndex).toBe('function');
    expect(typeof normalizeClassicalTracks).toBe('function');
    expect(typeof partitionLibrary).toBe('function');
    expect(resolveComposer('Beethoven')?.id).toBe('ludwig-van-beethoven');
  });
});
