import { COMPOSERS_DATA } from './composersData';
import type { ClassicalPeriod, ComposerEntry, KnownClassicalPeriod } from './types';

export type { ClassicalPeriod, ComposerEntry, KnownClassicalPeriod };

const SPECIAL_LATIN_MAP: Readonly<Record<string, string>> = {
  ł: 'l',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  đ: 'd',
  ð: 'd',
  þ: 'th',
};

const SPECIAL_LATIN_RE = /[łøæœßđðþ]/g;
const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const LIFESPAN_PAREN_RE = /\s*(?:\([^)]*\d{3,4}[^)]*\)|\[[^\]]*\d{3,4}[^\]]*\])/g;
const ROLE_SUFFIX_RE = /\s*\((?:composer|compositor|komponist|compositeur)\)\s*$/i;
const PUNCTUATION_RE = /[^\p{L}\p{N}]+/gu;
const ADJACENT_INITIALS_RE = /\b([a-z])\s+(?=[a-z]\b)/g;

/**
 * Strips diacritics, maps special Latin characters, lowercases, and normalizes
 * punctuation to single ASCII spaces for accent/case/punctuation-insensitive matching.
 */
export function normalizeLookupText(raw: string): string {
  if (!raw) return '';
  const stripped = raw
    .trim()
    .toLowerCase()
    .replace(SPECIAL_LATIN_RE, (ch) => SPECIAL_LATIN_MAP[ch] ?? ch)
    .normalize('NFD')
    .replace(COMBINING_MARKS_RE, '')
    .replace(PUNCTUATION_RE, ' ')
    .trim();
  return stripped;
}

function compactInitials(normalized: string): string {
  let prev = normalized;
  let next = prev.replace(ADJACENT_INITIALS_RE, '$1');
  while (next !== prev) {
    prev = next;
    next = prev.replace(ADJACENT_INITIALS_RE, '$1');
  }
  return next;
}

function cleanComposerRawName(raw: string): string {
  return raw.replace(LIFESPAN_PAREN_RE, '').replace(ROLE_SUFFIX_RE, '').trim();
}

function buildLookupVariants(raw: string): string[] {
  const cleaned = cleanComposerRawName(raw);
  if (!cleaned) return [];

  const variants = new Set<string>();
  const addKey = (candidate: string): void => {
    const norm = normalizeLookupText(candidate);
    if (!norm) return;
    variants.add(norm);
    const compact = compactInitials(norm);
    if (compact !== norm) variants.add(compact);
  };

  addKey(cleaned);

  // Support "Last, First" format (e.g. "Bach, Johann Sebastian" or "Beethoven, Ludwig van")
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx > 0 && cleaned.indexOf(',', commaIdx + 1) === -1) {
    const last = cleaned.slice(0, commaIdx).trim();
    const first = cleaned.slice(commaIdx + 1).trim();
    if (last && first) {
      addKey(`${first} ${last}`);
    }
  }

  return Array.from(variants);
}

/**
 * Formats birth and death years into a concise factual lifespan string
 * (e.g. `"1770–1827"` or `"1935–"`).
 */
export function formatComposerLifespan(birthYear: number | null, deathYear: number | null): string {
  if (birthYear === null || !Number.isFinite(birthYear)) return '';
  if (deathYear === null || !Number.isFinite(deathYear)) return `${birthYear}–`;
  return `${birthYear}–${deathYear}`;
}

export const COMPOSER_DICTIONARY: readonly ComposerEntry[] = COMPOSERS_DATA;

const composerById = new Map<string, ComposerEntry>();
const composerByLookupKey = new Map<string, ComposerEntry>();
const matchKeysByComposerId = new Map<string, ReadonlySet<string>>();

function initDictionaryIndex(): void {
  for (let i = 0; i < COMPOSERS_DATA.length; i++) {
    const entry = COMPOSERS_DATA[i];
    composerById.set(entry.id, entry);

    const keysForEntry = new Set<string>();
    const registerRaw = (name: string): void => {
      const variants = buildLookupVariants(name);
      for (let j = 0; j < variants.length; j++) {
        const key = variants[j];
        keysForEntry.add(key);
        if (!composerByLookupKey.has(key)) {
          composerByLookupKey.set(key, entry);
        }
      }
    };

    registerRaw(entry.canonicalName);
    registerRaw(entry.sortName);
    for (let j = 0; j < entry.aliases.length; j++) {
      registerRaw(entry.aliases[j]);
    }

    matchKeysByComposerId.set(entry.id, keysForEntry);
  }
}

initDictionaryIndex();

/** Returns the number of composers in the local static dictionary. */
export function getComposerCount(): number {
  return COMPOSERS_DATA.length;
}

/** Looks up a composer entry by its canonical kebab-case `id`. */
export function getComposerById(id: string): ComposerEntry | undefined {
  return composerById.get(id);
}

/**
 * Resolves a raw composer tag string against the static local dictionary.
 * Insensitive to diacritics, case, punctuation, lifespan annotations, initials spacing,
 * and `"Last, First"` ordering.
 */
export function resolveComposer(rawName: string): ComposerEntry | undefined {
  if (!rawName) return undefined;
  const variants = buildLookupVariants(rawName);
  for (let i = 0; i < variants.length; i++) {
    const hit = composerByLookupKey.get(variants[i]);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Returns the precomputed set of normalized lookup keys (canonical name, sort name,
 * and all aliases) for a dictionary composer entry.
 */
export function getComposerMatchKeys(composerId: string): ReadonlySet<string> | undefined {
  return matchKeysByComposerId.get(composerId);
}

/**
 * Checks whether a candidate name string refers to the same composer (matching canonical name,
 * raw composer name, sort name, or any known alias in the dictionary).
 */
export function matchesComposerName(
  candidate: string,
  composerEntry?: ComposerEntry,
  rawComposerName?: string,
): boolean {
  if (!candidate) return false;
  const candidateVariants = buildLookupVariants(candidate);
  if (candidateVariants.length === 0) return false;

  if (composerEntry) {
    const entryKeys = matchKeysByComposerId.get(composerEntry.id);
    if (entryKeys) {
      for (let i = 0; i < candidateVariants.length; i++) {
        if (entryKeys.has(candidateVariants[i])) return true;
      }
    }
  }

  if (rawComposerName) {
    const rawVariants = buildLookupVariants(rawComposerName);
    if (rawVariants.length > 0) {
      const rawSet = new Set(rawVariants);
      for (let i = 0; i < candidateVariants.length; i++) {
        if (rawSet.has(candidateVariants[i])) return true;
      }
    }
  }

  return false;
}
