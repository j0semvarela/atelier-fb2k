import { getComposerMatchKeys, normalizeLookupText } from './composerDictionary';
import type {
  ClassicalAlbumEntry,
  ClassicalComposerEntry,
  ClassicalForm,
  ClassicalLibraryIndex,
  ClassicalPerformerEntry,
  ClassicalPerformerRole,
  ClassicalPeriod,
  ClassicalRecordingEntry,
  ClassicalSearchOptions,
  ClassicalSearchResult,
  ClassicalWorkEntry,
} from './types';

export type { ClassicalSearchOptions, ClassicalSearchResult };

const PERIOD_SYNONYMS: Readonly<Record<ClassicalPeriod, string>> = {
  medieval: 'medieval middle ages edad media',
  renaissance: 'renaissance renacimiento rinascimento',
  baroque: 'baroque barroco barock barocco',
  classical: 'classical clasico klassik classicism',
  romantic: 'romantic romantico romantik',
  '20th-century': '20th century twentieth century siglo xx modern',
  contemporary: 'contemporary contemporaneo 21st century siglo xxi',
  unknown: '',
};

const FORM_SYNONYMS: Readonly<Record<ClassicalForm, string>> = {
  symphony: 'symphony sinfonia symphonie sinfonie',
  concerto: 'concerto concierto konzert',
  sonata: 'sonata sonate',
  quartet: 'quartet cuarteto quartett quatuor',
  chamber: 'chamber camara kammermusik',
  opera: 'opera oper',
  choral: 'choral coral choir coro mass requiem cantata',
  solo: 'solo',
  suite: 'suite partita',
  other: '',
};

const ROLE_SYNONYMS: Readonly<Record<ClassicalPerformerRole, string>> = {
  conductor: 'conductor director',
  ensemble: 'ensemble orchestra orquesta orchester orchestre choir chorus quartet',
  soloist: 'soloist solista performer',
};

const NUMERIC_TOKEN_RE = /^\d+$/;

interface SearchFieldBucket {
  weight: number;
  text: string;
  tokens: string[];
  tokenSet: Set<string>;
}

interface SearchableDocument<T> {
  item: T;
  fields: SearchFieldBucket[];
  allTokenSet: Set<string>;
  allTokens: string[];
  tieScore: number;
  tieLabel: string;
}

interface PreparedSearchCache {
  composers: SearchableDocument<ClassicalComposerEntry>[];
  works: SearchableDocument<ClassicalWorkEntry>[];
  recordings: SearchableDocument<ClassicalRecordingEntry>[];
  performers: SearchableDocument<ClassicalPerformerEntry>[];
  albums: SearchableDocument<ClassicalAlbumEntry>[];
}

const searchCacheByIndex = new WeakMap<ClassicalLibraryIndex, PreparedSearchCache>();

function buildCatalogSearchText(catalogNumber: string, catalogNormalized?: string): string {
  const parts: string[] = [];
  if (catalogNumber) {
    const norm = normalizeLookupText(catalogNumber);
    if (norm) {
      parts.push(norm);
      const compact = norm.replace(/\s+/g, '');
      if (compact !== norm) parts.push(compact);
    }
  }
  if (catalogNormalized) {
    const norm = normalizeLookupText(catalogNormalized);
    if (norm) {
      parts.push(norm);
      const compact = norm.replace(/\s+/g, '');
      if (compact !== norm) parts.push(compact);
    }
    if (catalogNormalized.startsWith('k-')) {
      const numPart = catalogNormalized.slice(2).replace(/-/g, ' ');
      parts.push(`kv ${numPart}`, `kv${numPart.replace(/\s+/g, '')}`);
    } else if (catalogNormalized.startsWith('op-')) {
      const numPart = catalogNormalized.slice(3).replace(/-/g, ' ');
      parts.push(`opus ${numPart}`);
    }
  }
  return parts.join(' ');
}

function makeField(weight: number, rawParts: readonly string[]): SearchFieldBucket | null {
  let joined = '';
  for (let i = 0; i < rawParts.length; i++) {
    const part = rawParts[i];
    if (!part) continue;
    const norm = normalizeLookupText(part);
    if (!norm) continue;
    joined = joined ? `${joined} ${norm}` : norm;
  }
  if (!joined) return null;

  const rawTokens = joined.split(' ');
  const tokenSet = new Set<string>();
  const tokens: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    if (!tok || tokenSet.has(tok)) continue;
    tokenSet.add(tok);
    tokens.push(tok);
  }

  return { weight, text: joined, tokens, tokenSet };
}

function makeDocument<T>(
  item: T,
  rawFields: Array<SearchFieldBucket | null>,
  tieScore: number,
  tieLabel: string,
): SearchableDocument<T> {
  const fields: SearchFieldBucket[] = [];
  const allTokenSet = new Set<string>();
  const allTokens: string[] = [];

  for (let i = 0; i < rawFields.length; i++) {
    const f = rawFields[i];
    if (!f) continue;
    fields.push(f);
    for (let j = 0; j < f.tokens.length; j++) {
      const tok = f.tokens[j];
      if (!allTokenSet.has(tok)) {
        allTokenSet.add(tok);
        allTokens.push(tok);
      }
    }
  }

  return { item, fields, allTokenSet, allTokens, tieScore, tieLabel };
}

function getComposerAliasTerms(composer: ClassicalComposerEntry | undefined): string[] {
  if (!composer) return [];
  const dictKeys = getComposerMatchKeys(composer.id);
  if (!dictKeys || dictKeys.size === 0) return composer.aliases;
  const out: string[] = [...composer.aliases];
  for (const key of dictKeys) {
    out.push(key);
  }
  return out;
}

function buildSearchCache(index: ClassicalLibraryIndex): PreparedSearchCache {
  const aliasTermsByComposerId = new Map<string, string[]>();
  const getAliases = (composerId: string): string[] => {
    let cached = aliasTermsByComposerId.get(composerId);
    if (!cached) {
      cached = getComposerAliasTerms(index.byComposer.get(composerId));
      aliasTermsByComposerId.set(composerId, cached);
    }
    return cached;
  };

  const composers: SearchableDocument<ClassicalComposerEntry>[] = [];
  for (const composer of index.byComposer.values()) {
    const years: string[] = [];
    if (composer.birthYear !== null) years.push(String(composer.birthYear));
    if (composer.deathYear !== null) years.push(String(composer.deathYear));

    composers.push(
      makeDocument(
        composer,
        [
          makeField(12, [composer.name, composer.sortName]),
          makeField(9, getAliases(composer.id)),
          makeField(5, [PERIOD_SYNONYMS[composer.period], composer.nationality, ...years]),
        ],
        composer.workCount * 10 + composer.recordingCount,
        composer.sortName,
      ),
    );
  }

  const works: SearchableDocument<ClassicalWorkEntry>[] = [];
  for (const work of index.byWork.values()) {
    const composer = index.byComposer.get(work.composerId);
    const catalogText = buildCatalogSearchText(work.catalogNumber, work.catalogNormalized);
    works.push(
      makeDocument(
        work,
        [
          makeField(12, [work.title]),
          makeField(11, [catalogText]),
          makeField(10, [work.composerName, composer?.sortName ?? '']),
          makeField(8, getAliases(work.composerId)),
          makeField(6, [FORM_SYNONYMS[work.form], PERIOD_SYNONYMS[work.period]]),
        ],
        work.recordingCount * 10 + work.trackCount,
        work.title,
      ),
    );
  }

  const recordings: SearchableDocument<ClassicalRecordingEntry>[] = [];
  for (const rec of index.recordingsById.values()) {
    const work = index.byWork.get(rec.workKey);
    const composer = index.byComposer.get(rec.composerId);
    const catalogText = buildCatalogSearchText(
      rec.catalogNumber || work?.catalogNumber || '',
      work?.catalogNormalized,
    );
    const movementTitles = rec.movements.map((m) => m.movementTitle);

    recordings.push(
      makeDocument(
        rec,
        [
          makeField(12, [work?.title ?? rec.workTitle, rec.workTitle]),
          makeField(11, [catalogText]),
          makeField(10, [rec.composerName, composer?.sortName ?? '']),
          makeField(10, [...rec.conductors, ...rec.ensembles, ...rec.soloists]),
          makeField(8, getAliases(rec.composerId)),
          makeField(6, [FORM_SYNONYMS[rec.form], PERIOD_SYNONYMS[rec.period], rec.year]),
          makeField(5, [rec.albumTitle, rec.codecSummary]),
          makeField(4, movementTitles),
        ],
        (rec.isHiRes ? 20 : rec.isLossless ? 10 : 0) + (rec.yearNum > 0 ? 5 : 0),
        rec.workTitle,
      ),
    );
  }

  const performers: SearchableDocument<ClassicalPerformerEntry>[] = [];
  const addPerformerMap = (map: Map<string, ClassicalPerformerEntry>): void => {
    for (const perf of map.values()) {
      performers.push(
        makeDocument(
          perf,
          [makeField(12, [perf.name]), makeField(5, [ROLE_SYNONYMS[perf.role]])],
          perf.recordingCount * 10 + perf.workCount,
          perf.name,
        ),
      );
    }
  };
  addPerformerMap(index.performers.conductors);
  addPerformerMap(index.performers.ensembles);
  addPerformerMap(index.performers.soloists);

  const albums: SearchableDocument<ClassicalAlbumEntry>[] = [];
  for (let i = 0; i < index.albums.length; i++) {
    const album = index.albums[i];
    const composerAliases: string[] = [];
    for (let c = 0; c < album.composerIds.length; c++) {
      const terms = getAliases(album.composerIds[c]);
      for (let a = 0; a < terms.length; a++) {
        composerAliases.push(terms[a]);
      }
    }

    const workTitles: string[] = [];
    const catalogTexts: string[] = [];
    const formPeriodTexts: string[] = [];
    for (let w = 0; w < album.workKeys.length; w++) {
      const wk = index.byWork.get(album.workKeys[w]);
      if (!wk) continue;
      workTitles.push(wk.title);
      const cat = buildCatalogSearchText(wk.catalogNumber, wk.catalogNormalized);
      if (cat) catalogTexts.push(cat);
      formPeriodTexts.push(FORM_SYNONYMS[wk.form], PERIOD_SYNONYMS[wk.period]);
    }

    const discSubtitles = album.discs.map((d) => d.subtitle);

    albums.push(
      makeDocument(
        album,
        [
          makeField(12, [album.title]),
          makeField(10, [album.albumArtist, ...album.composerNames]),
          makeField(9, [...album.conductors, ...album.ensembles, ...album.soloists]),
          makeField(8, [...workTitles, ...catalogTexts]),
          makeField(7, composerAliases),
          makeField(5, [...formPeriodTexts, album.year, ...discSubtitles]),
        ],
        album.trackCount + (album.isHiRes ? 20 : 0),
        album.title,
      ),
    );
  }

  return { composers, works, recordings, performers, albums };
}

function getSearchCache(index: ClassicalLibraryIndex): PreparedSearchCache {
  let cached = searchCacheByIndex.get(index);
  if (!cached) {
    cached = buildSearchCache(index);
    searchCacheByIndex.set(index, cached);
  }
  return cached;
}

function tokenMatchesField(
  queryToken: string,
  isNumeric: boolean,
  allowSubstring: boolean,
  field: SearchFieldBucket,
): number {
  if (field.tokenSet.has(queryToken)) {
    return field.weight * 3;
  }
  if (isNumeric || queryToken.length <= 1) {
    return 0;
  }
  for (let i = 0; i < field.tokens.length; i++) {
    const tok = field.tokens[i];
    if (tok.startsWith(queryToken)) {
      return field.weight * 2;
    }
  }
  if (allowSubstring && field.text.includes(queryToken)) {
    return field.weight;
  }
  return 0;
}

function quickHasToken<T>(
  doc: SearchableDocument<T>,
  queryToken: string,
  isNumeric: boolean,
  allowSubstring: boolean,
): boolean {
  if (doc.allTokenSet.has(queryToken)) return true;
  if (isNumeric || queryToken.length <= 1) return false;
  for (let i = 0; i < doc.allTokens.length; i++) {
    const tok = doc.allTokens[i];
    if (tok.startsWith(queryToken)) return true;
    if (allowSubstring && tok.includes(queryToken)) return true;
  }
  return false;
}

function scoreDocument<T>(
  doc: SearchableDocument<T>,
  queryTokens: readonly string[],
  tokenIsNumeric: readonly boolean[],
  tokenAllowSub: readonly boolean[],
  normalizedQuery: string,
): number {
  // Fast AND rejection before detailed scoring
  for (let t = 0; t < queryTokens.length; t++) {
    if (!quickHasToken(doc, queryTokens[t], tokenIsNumeric[t], tokenAllowSub[t])) {
      return 0;
    }
  }

  let totalScore = 0;
  const matchedFieldIndices = new Set<number>();

  for (let t = 0; t < queryTokens.length; t++) {
    const qTok = queryTokens[t];
    const isNum = tokenIsNumeric[t];
    const allowSub = tokenAllowSub[t];

    let bestFieldScore = 0;
    let bestFieldIdx = -1;
    for (let f = 0; f < doc.fields.length; f++) {
      const s = tokenMatchesField(qTok, isNum, allowSub, doc.fields[f]);
      if (s > bestFieldScore) {
        bestFieldScore = s;
        bestFieldIdx = f;
      }
    }
    if (bestFieldScore <= 0) return 0;
    totalScore += bestFieldScore;
    if (bestFieldIdx >= 0) matchedFieldIndices.add(bestFieldIdx);
  }

  // Bonus for cross-facet coverage and contiguous phrase match
  totalScore += matchedFieldIndices.size * 4;
  if (queryTokens.length > 1) {
    for (let f = 0; f < doc.fields.length; f++) {
      if (doc.fields[f].text.includes(normalizedQuery)) {
        totalScore += doc.fields[f].weight * 2;
        break;
      }
    }
  }

  return totalScore;
}

interface ScoredItem<T> {
  item: T;
  score: number;
  tieScore: number;
  tieLabel: string;
}

function rankMatches<T>(
  docs: readonly SearchableDocument<T>[],
  queryTokens: readonly string[],
  tokenIsNumeric: readonly boolean[],
  tokenAllowSub: readonly boolean[],
  normalizedQuery: string,
): ScoredItem<T>[] {
  const hits: ScoredItem<T>[] = [];
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const score = scoreDocument(doc, queryTokens, tokenIsNumeric, tokenAllowSub, normalizedQuery);
    if (score > 0) {
      hits.push({
        item: doc.item,
        score,
        tieScore: doc.tieScore,
        tieLabel: doc.tieLabel,
      });
    }
  }
  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.tieScore !== a.tieScore) return b.tieScore - a.tieScore;
    return a.tieLabel < b.tieLabel ? -1 : a.tieLabel > b.tieLabel ? 1 : 0;
  });
  return hits;
}

function applyLimit<T>(items: readonly ScoredItem<T>[], limit: number | null): T[] {
  const count = limit !== null ? Math.min(items.length, limit) : items.length;
  const out: T[] = new Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = items[i].item;
  }
  return out;
}

/**
 * Executes a diacritic/case/punctuation-insensitive multi-token AND faceted search
 * across composers, works, recordings, performers, and albums.
 *
 * Returns empty collections immediately without scanning when `query.trim() === ''`.
 * `totalMatches` reflects the total matching entities across all 5 categories before
 * any per-category `opts.limit` truncation.
 */
export function searchClassicalIndex(
  index: ClassicalLibraryIndex,
  query: string,
  opts?: ClassicalSearchOptions,
): ClassicalSearchResult {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      query,
      composers: [],
      works: [],
      recordings: [],
      performers: [],
      albums: [],
      totalMatches: 0,
    };
  }

  const normalizedQuery = normalizeLookupText(trimmed);
  if (!normalizedQuery) {
    return {
      query,
      composers: [],
      works: [],
      recordings: [],
      performers: [],
      albums: [],
      totalMatches: 0,
    };
  }

  const rawTokens = normalizedQuery.split(' ');
  const queryTokens: string[] = [];
  const seenQueryTokens = new Set<string>();
  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    if (!tok || seenQueryTokens.has(tok)) continue;
    seenQueryTokens.add(tok);
    queryTokens.push(tok);
  }

  if (queryTokens.length === 0) {
    return {
      query,
      composers: [],
      works: [],
      recordings: [],
      performers: [],
      albums: [],
      totalMatches: 0,
    };
  }

  const tokenIsNumeric = queryTokens.map((t) => NUMERIC_TOKEN_RE.test(t));
  const tokenAllowSub = queryTokens.map((t, i) => !tokenIsNumeric[i] && t.length >= 4);

  const cache = getSearchCache(index);
  const limit =
    typeof opts?.limit === 'number' && Number.isFinite(opts.limit) && opts.limit > 0
      ? Math.trunc(opts.limit)
      : null;

  const composerHits = rankMatches(
    cache.composers,
    queryTokens,
    tokenIsNumeric,
    tokenAllowSub,
    normalizedQuery,
  );
  const recordingHits = rankMatches(
    cache.recordings,
    queryTokens,
    tokenIsNumeric,
    tokenAllowSub,
    normalizedQuery,
  );
  const performerHits = rankMatches(
    cache.performers,
    queryTokens,
    tokenIsNumeric,
    tokenAllowSub,
    normalizedQuery,
  );
  const albumHits = rankMatches(
    cache.albums,
    queryTokens,
    tokenIsNumeric,
    tokenAllowSub,
    normalizedQuery,
  );

  // Works match either directly on their own facets OR via at least one matching recording
  // (e.g. "Beethoven 9 Karajan" returns Beethoven's Symphony No. 9 in `works` and only
  // Karajan's recording in `recordings`, never falsely mixing facets across distinct recordings).
  const directWorkHits = rankMatches(
    cache.works,
    queryTokens,
    tokenIsNumeric,
    tokenAllowSub,
    normalizedQuery,
  );
  const workHitByKey = new Map<string, ScoredItem<ClassicalWorkEntry>>();
  for (let i = 0; i < directWorkHits.length; i++) {
    const hit = directWorkHits[i];
    workHitByKey.set(hit.item.workKey, hit);
  }
  for (let i = 0; i < recordingHits.length; i++) {
    const recHit = recordingHits[i];
    const workKey = recHit.item.workKey;
    const existing = workHitByKey.get(workKey);
    if (existing) {
      // Boost works that also have directly matching recordings
      existing.score = Math.max(existing.score, recHit.score) + 4;
    } else {
      const work = index.byWork.get(workKey);
      if (work) {
        workHitByKey.set(workKey, {
          item: work,
          score: recHit.score,
          tieScore: work.recordingCount * 10 + work.trackCount,
          tieLabel: work.title,
        });
      }
    }
  }
  const workHits = Array.from(workHitByKey.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.tieScore !== a.tieScore) return b.tieScore - a.tieScore;
    return a.tieLabel < b.tieLabel ? -1 : a.tieLabel > b.tieLabel ? 1 : 0;
  });

  const totalMatches =
    composerHits.length +
    workHits.length +
    recordingHits.length +
    performerHits.length +
    albumHits.length;

  return {
    query,
    composers: applyLimit(composerHits, limit),
    works: applyLimit(workHits, limit),
    recordings: applyLimit(recordingHits, limit),
    performers: applyLimit(performerHits, limit),
    albums: applyLimit(albumHits, limit),
    totalMatches,
  };
}
