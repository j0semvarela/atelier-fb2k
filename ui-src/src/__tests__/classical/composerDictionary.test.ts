import { describe, expect, it } from 'vitest';
import {
  COMPOSER_DICTIONARY,
  formatComposerLifespan,
  getComposerById,
  getComposerCount,
  getComposerMatchKeys,
  matchesComposerName,
  normalizeLookupText,
  resolveComposer,
} from '@/classical/composerDictionary';
import type { KnownClassicalPeriod } from '@/classical/types';

const REQUIRED_PERIODS: readonly KnownClassicalPeriod[] = [
  'medieval',
  'renaissance',
  'baroque',
  'classical',
  'romantic',
  '20th-century',
  'contemporary',
];

describe('classical/composerDictionary — integrity & SPEC §6 compliance', () => {
  it('contains at least 150 real classical composers covering all 7 historical periods', () => {
    expect(getComposerCount()).toBeGreaterThanOrEqual(150);
    expect(COMPOSER_DICTIONARY.length).toBe(getComposerCount());

    const periodCounts = new Map<KnownClassicalPeriod, number>();
    for (const entry of COMPOSER_DICTIONARY) {
      periodCounts.set(entry.period, (periodCounts.get(entry.period) ?? 0) + 1);
    }

    for (const period of REQUIRED_PERIODS) {
      expect(periodCounts.get(period) ?? 0).toBeGreaterThanOrEqual(5);
    }
  });

  it('enforces unique kebab-case IDs, coherent life years, and strictly factual metadata (SPEC §6)', () => {
    const seenIds = new Set<string>();
    const urlPattern = /https?:\/\/|www\./i;
    const htmlPattern = /<[^>]+>/;

    for (const entry of COMPOSER_DICTIONARY) {
      // Unique kebab-case ID
      expect(entry.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(seenIds.has(entry.id)).toBe(false);
      seenIds.add(entry.id);
      expect(getComposerById(entry.id)).toBe(entry);

      // Non-empty factual fields without long editorial texts or URLs
      expect(entry.canonicalName.trim().length).toBeGreaterThan(2);
      expect(entry.canonicalName.length).toBeLessThan(60);
      expect(entry.sortName.trim().length).toBeGreaterThan(2);
      expect(entry.sortName.length).toBeLessThan(60);
      expect(entry.nationality.trim().length).toBeGreaterThan(2);
      expect(entry.nationality.length).toBeLessThan(40);
      expect(entry.aliases.length).toBeGreaterThan(0);

      expect(urlPattern.test(entry.canonicalName)).toBe(false);
      expect(htmlPattern.test(entry.canonicalName)).toBe(false);
      for (const alias of entry.aliases) {
        expect(alias.trim().length).toBeGreaterThan(1);
        expect(alias.length).toBeLessThan(60);
        expect(urlPattern.test(alias)).toBe(false);
        expect(htmlPattern.test(alias)).toBe(false);
      }

      // Coherent birthYear / deathYear
      expect(Number.isInteger(entry.birthYear)).toBe(true);
      expect(entry.birthYear).toBeGreaterThanOrEqual(1050);
      expect(entry.birthYear).toBeLessThanOrEqual(2000);
      if (entry.deathYear !== null) {
        expect(Number.isInteger(entry.deathYear)).toBe(true);
        expect(entry.deathYear).toBeGreaterThan(entry.birthYear);
        expect(entry.deathYear - entry.birthYear).toBeLessThanOrEqual(115);
        expect(entry.deathYear).toBeLessThanOrEqual(2026);
      }
    }
  });

  it('has zero ambiguous key collisions across distinct composers in the dictionary', () => {
    const ownerByKey = new Map<string, string>();
    const collisions: string[] = [];

    for (const entry of COMPOSER_DICTIONARY) {
      const keys = getComposerMatchKeys(entry.id);
      expect(keys).toBeDefined();
      for (const key of keys ?? []) {
        const existingOwner = ownerByKey.get(key);
        if (existingOwner && existingOwner !== entry.id) {
          collisions.push(`${key}: ${existingOwner} vs ${entry.id}`);
        } else {
          ownerByKey.set(key, entry.id);
        }
      }
    }

    expect(collisions).toEqual([]);
  });
});

describe('classical/composerDictionary — resolveComposer & helpers', () => {
  it('resolves diacritics, case, punctuation, initials spacing, and Last, First ordering', () => {
    expect(resolveComposer('Bach, Johann Sebastian')?.id).toBe('johann-sebastian-bach');
    expect(resolveComposer('J.S. Bach')?.id).toBe('johann-sebastian-bach');
    expect(resolveComposer('J. S. Bach')?.id).toBe('johann-sebastian-bach');
    expect(resolveComposer('js bach')?.id).toBe('johann-sebastian-bach');
    expect(resolveComposer('Bach, J.S.')?.id).toBe('johann-sebastian-bach');

    expect(resolveComposer('Beethoven, Ludwig van')?.id).toBe('ludwig-van-beethoven');
    expect(resolveComposer('LUDWIG VAN BEETHOVEN (1770-1827)')?.id).toBe('ludwig-van-beethoven');
    expect(resolveComposer('L. v. Beethoven')?.id).toBe('ludwig-van-beethoven');

    expect(resolveComposer('Dvorak')?.id).toBe('antonin-dvorak');
    expect(resolveComposer('Dvořák, Antonín')?.id).toBe('antonin-dvorak');
    expect(resolveComposer('Faure')?.id).toBe('gabriel-faure');
    expect(resolveComposer('Saint-Saens')?.id).toBe('camille-saint-saens');
    expect(resolveComposer('Witold Lutoslawski')?.id).toBe('witold-lutoslawski');
    expect(resolveComposer('Arvo Part')?.id).toBe('arvo-part');
    expect(resolveComposer('Henryk Gorecki')?.id).toBe('henryk-gorecki');
  });

  it('resolves common transliterations across languages', () => {
    expect(resolveComposer('Tchaikovsky')?.id).toBe('pyotr-ilyich-tchaikovsky');
    expect(resolveComposer('Chaikovski')?.id).toBe('pyotr-ilyich-tchaikovsky');
    expect(resolveComposer('Tschaikowsky')?.id).toBe('pyotr-ilyich-tchaikovsky');
    expect(resolveComposer('Piotr Ilitch Tchaïkovski')?.id).toBe('pyotr-ilyich-tchaikovsky');

    expect(resolveComposer('Rachmaninoff')?.id).toBe('sergei-rachmaninoff');
    expect(resolveComposer('Rachmaninov')?.id).toBe('sergei-rachmaninoff');
    expect(resolveComposer('Rajmáninov')?.id).toBe('sergei-rachmaninoff');

    expect(resolveComposer('Shostakovich')?.id).toBe('dmitri-shostakovich');
    expect(resolveComposer('Chostakovitch')?.id).toBe('dmitri-shostakovich');
    expect(resolveComposer('Schostakowitsch')?.id).toBe('dmitri-shostakovich');

    expect(resolveComposer('Georg Friedrich Händel')?.id).toBe('george-frideric-handel');
    expect(resolveComposer('Haendel')?.id).toBe('george-frideric-handel');
    expect(resolveComposer('Stravinski')?.id).toBe('igor-stravinsky');
    expect(resolveComposer('Strawinsky')?.id).toBe('igor-stravinsky');
  });

  it('disambiguates family members sharing a surname without collisions', () => {
    expect(resolveComposer('Bach')?.id).toBe('johann-sebastian-bach');
    expect(resolveComposer('C.P.E. Bach')?.id).toBe('carl-philipp-emanuel-bach');
    expect(resolveComposer('J.C. Bach')?.id).toBe('johann-christian-bach');
    expect(resolveComposer('W.F. Bach')?.id).toBe('wilhelm-friedemann-bach');

    expect(resolveComposer('Richard Strauss')?.id).toBe('richard-strauss');
    expect(resolveComposer('R. Strauss')?.id).toBe('richard-strauss');
    expect(resolveComposer('Johann Strauss II')?.id).toBe('johann-strauss-ii');
    expect(resolveComposer('Johann Strauss Sr.')?.id).toBe('johann-strauss-i');

    expect(resolveComposer('Schumann')?.id).toBe('robert-schumann');
    expect(resolveComposer('Clara Schumann')?.id).toBe('clara-schumann');
    expect(resolveComposer('Mendelssohn')?.id).toBe('felix-mendelssohn');
    expect(resolveComposer('Fanny Mendelssohn')?.id).toBe('fanny-mendelssohn');
  });

  it('formats lifespans and matches composer aliases cleanly', () => {
    expect(formatComposerLifespan(1770, 1827)).toBe('1770–1827');
    expect(formatComposerLifespan(1935, null)).toBe('1935–');
    expect(formatComposerLifespan(null, null)).toBe('');

    const bach = getComposerById('johann-sebastian-bach');
    expect(matchesComposerName('J.S. Bach', bach)).toBe(true);
    expect(matchesComposerName('Bach, Johann Sebastian', bach)).toBe(true);
    expect(matchesComposerName('Glenn Gould', bach)).toBe(false);
    expect(normalizeLookupText('  Lutosławski, Witold! ')).toBe('lutoslawski witold');
    expect(resolveComposer('')).toBeUndefined();
    expect(resolveComposer('Nonexistent Composer XYZ')).toBeUndefined();
  });
});
