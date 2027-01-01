import { describe, expect, it } from 'vitest';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import {
  KNOWN_SOLOIST_INSTRUMENTS,
  buildClassicalIndex,
  isKnownConductor,
  normalizeClassicalTracks,
  resolvePerformerInstrument,
  type ClassicalRawTags,
} from '@/classical';
import { trackKey } from '@/utils/format';

describe('classical/performerRoles — expanded conductors & real soloist instruments', () => {
  it('recognizes newly added and standard conductors including Andrés Orozco-Estrada, Manfred Honeck, and Kurt Masur', () => {
    const requiredConductors = [
      'Andrés Orozco-Estrada',
      'Andres Orozco-Estrada',
      'Manfred Honeck',
      'Kurt Masur',
      'Semyon Bychkov',
      'Antonio Pappano',
      'Fabio Luisi',
      'Gianandrea Noseda',
      'Christoph Eschenbach',
      'Alan Gilbert',
      'Kent Nagano',
      'Jakub Hrůša',
      'Santtu-Matias Rouvali',
      'Mirga Gražinytė-Tyla',
      'Elim Chan',
      'Susanna Mälkki',
      'Lahav Shani',
      'Tugan Sokhiev',
      'Daniele Gatti',
      'Robin Ticciati',
      'Vladimir Jurowski',
      'Marek Janowski',
      'Rafael Kubelík',
      'Antal Doráti',
      'Neville Marriner',
      'André Previn',
      'Charles Dutoit',
      'Michael Tilson Thomas',
      'Esa-Pekka Salonen',
      'Paavo Järvi',
      'Gustavo Dudamel',
    ];

    for (const name of requiredConductors) {
      expect(isKnownConductor(name), `Expected conductor "${name}" to be recognized`).toBe(true);
    }

    expect(isKnownConductor('Hilary Hahn')).toBe(false);
    expect(isKnownConductor('María Dueñas')).toBe(false);
  });

  it('resolves Conductor, Ensemble subtypes, curated Soloist instruments (~120+), explicit hints, contextual works, and Soloist fallback', () => {
    expect(Object.keys(KNOWN_SOLOIST_INSTRUMENTS).length).toBeGreaterThanOrEqual(120);

    // Conductors
    expect(resolvePerformerInstrument('Andrés Orozco-Estrada', 'conductor')).toBe('Conductor');
    expect(resolvePerformerInstrument('Unknown Maestro', 'conductor')).toBe('Conductor');

    // Ensembles & subtypes
    expect(resolvePerformerInstrument('Berliner Philharmoniker', 'ensemble')).toBe(
      'Orchestra / Ensemble',
    );
    expect(resolvePerformerInstrument('Emerson String Quartet', 'ensemble')).toBe('String Quartet');
    expect(resolvePerformerInstrument('Tallis Scholars', 'ensemble')).toBe('Choir');
    expect(resolvePerformerInstrument('Wiener Singverein', 'ensemble')).toBe('Choir');
    expect(resolvePerformerInstrument('Beaux Arts Trio', 'ensemble')).toBe('Chamber Ensemble');

    // Curated soloists
    expect(resolvePerformerInstrument('Hilary Hahn', 'soloist')).toBe('Violin');
    expect(resolvePerformerInstrument('María Dueñas', 'soloist')).toBe('Violin');
    expect(resolvePerformerInstrument('Martha Argerich', 'soloist')).toBe('Piano');
    expect(resolvePerformerInstrument('Khatia Buniatishvili', 'soloist')).toBe('Piano');
    expect(resolvePerformerInstrument('Yo-Yo Ma', 'soloist')).toBe('Cello');
    expect(resolvePerformerInstrument('Jacqueline du Pré', 'soloist')).toBe('Cello');
    expect(resolvePerformerInstrument('Emmanuel Pahud', 'soloist')).toBe('Flute');
    expect(resolvePerformerInstrument('Albrecht Mayer', 'soloist')).toBe('Oboe');
    expect(resolvePerformerInstrument('Sabina Meyer', 'soloist')).toBe('Clarinet');
    expect(resolvePerformerInstrument('Martin Fröst', 'soloist')).toBe('Clarinet');
    expect(resolvePerformerInstrument('Maria Callas', 'soloist')).toBe('Soprano');
    expect(resolvePerformerInstrument('Cecilia Bartoli', 'soloist')).toBe('Mezzo-Soprano');
    expect(resolvePerformerInstrument('Luciano Pavarotti', 'soloist')).toBe('Tenor');
    expect(resolvePerformerInstrument('Dietrich Fischer-Dieskau', 'soloist')).toBe('Baritone');
    expect(resolvePerformerInstrument('Rubinstein, Arthur', 'soloist')).toBe('Piano');

    // Explicit tag hint overrides or resolves unknown soloist
    expect(resolvePerformerInstrument('Jane Doe', 'soloist', undefined, 'Jane Doe (violin)')).toBe(
      'Violin',
    );
    expect(resolvePerformerInstrument('John Roe (cello)', 'soloist')).toBe('Cello');
    expect(
      resolvePerformerInstrument('Elena Vance', 'soloist', undefined, 'Elena Vance, harp'),
    ).toBe('Harp');

    // Contextual inference from work titles
    expect(
      resolvePerformerInstrument('Unknown Soloist', 'soloist', [
        'Violin Concerto in D Major, Op. 35',
        'Sonata for Violin in G Minor',
      ]),
    ).toBe('Violin');
    expect(
      resolvePerformerInstrument('Unknown Pianist', 'soloist', [
        'Piano Concerto No. 2, Op. 18',
        'Piano Sonata No. 14',
      ]),
    ).toBe('Piano');
    expect(
      resolvePerformerInstrument('Unknown Cellist', 'soloist', ['Cello Suite No. 1, BWV 1007']),
    ).toBe('Cello');
    expect(
      resolvePerformerInstrument('Unknown Clarinetist', 'soloist', ['Clarinet Concerto, K. 622']),
    ).toBe('Clarinet');

    // Genuine ambiguity falls back cleanly to 'Soloist'
    expect(resolvePerformerInstrument('Mystery Artist', 'soloist', ['Symphony No. 5'])).toBe(
      'Soloist',
    );
    expect(
      resolvePerformerInstrument('Multi Artist', 'soloist', ['Violin Concerto', 'Cello Concerto']),
    ).toBe('Soloist');
  });

  it('stores resolved instrumentLabel on ClassicalPerformerEntry inside buildClassicalIndex', () => {
    const tracks = [
      makeTrack({
        path: 'D:\\Classical\\Instruments\\01.flac',
        album: 'Recital',
        artist: 'Hilary Hahn; Andrés Orozco-Estrada; Frankfurt Radio Symphony',
        artists: ['Hilary Hahn', 'Andrés Orozco-Estrada', 'Frankfurt Radio Symphony'],
        title: 'Violin Concerto in D minor, Op. 47: I. Allegro moderato',
        trackNumber: 1,
      }),
      makeTrack({
        path: 'D:\\Classical\\Instruments\\02.flac',
        album: 'Quartets',
        artist: 'Takács Quartet',
        artists: ['Takács Quartet'],
        title: 'String Quartet No. 14, D. 810: I. Allegro',
        trackNumber: 1,
      }),
      makeTrack({
        path: 'D:\\Classical\\Instruments\\03.flac',
        album: 'Flute Concertos',
        artist: 'Unlisted Flutist',
        artists: ['Unlisted Flutist'],
        title: 'Flute Concerto in G Major, K. 313: I. Allegro maestoso',
        trackNumber: 1,
      }),
    ];

    const rawTags = new Map<string, ClassicalRawTags>([
      [trackKey(tracks[0]), { composer: 'Jean Sibelius' }],
      [trackKey(tracks[1]), { composer: 'Franz Schubert' }],
      [trackKey(tracks[2]), { composer: 'Wolfgang Amadeus Mozart' }],
    ]);

    const index = buildClassicalIndex(normalizeClassicalTracks(tracks, rawTags));

    expect(index.performers.conductors.get('andres orozco estrada')?.instrumentLabel).toBe(
      'Conductor',
    );
    expect(index.performers.soloists.get('hilary hahn')?.instrumentLabel).toBe('Violin');
    expect(index.performers.ensembles.get('frankfurt radio symphony')?.instrumentLabel).toBe(
      'Orchestra / Ensemble',
    );
    expect(index.performers.ensembles.get('takacs quartet')?.instrumentLabel).toBe(
      'String Quartet',
    );
    expect(index.performers.soloists.get('unlisted flutist')?.instrumentLabel).toBe('Flute');
  });
});
