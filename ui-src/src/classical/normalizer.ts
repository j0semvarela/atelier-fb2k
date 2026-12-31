import type { Track } from '@/types/models';
import { extractYear, getParentDir, trackKey } from '@/utils/format';
import {
  formatComposerLifespan,
  matchesComposerName,
  normalizeLookupText,
  resolveComposer,
} from './composerDictionary';
import type {
  ClassicalForm,
  ClassicalPeriod,
  ClassicalRawTags,
  ComposerEntry,
  KnownClassicalPeriod,
  NormalizedClassicalTrack,
} from './types';

export type {
  ClassicalForm,
  ClassicalPeriod,
  ComposerEntry,
  KnownClassicalPeriod,
  NormalizedClassicalTrack,
};

export interface CatalogExtraction {
  catalogNumber: string;
  catalogNormalized: string;
  isMusicological: boolean;
  isUnivocal: boolean;
}

export interface ParsedMovementInfo {
  movementTitle: string;
  movementIndex: number | null;
  isLikelyMovement: boolean;
}

export interface ExtractedPerformers {
  conductors: string[];
  ensembles: string[];
  soloists: string[];
}

const GENERIC_PLACEHOLDER_SET = new Set([
  'various',
  'various artists',
  'va',
  'v a',
  'compilation',
  'unknown',
  'unknown artist',
  'unknown composer',
  'traditional',
  'anonymous',
  'anon',
]);

const PRIMARY_MULTI_SPLIT_RE = /[;|•·\n]+|\s+\/\s+/;
const LIFESPAN_STRIP_RE = /\s*(?:\([^)]*\d{3,4}[^)]*\)|\[[^\]]*\d{3,4}[^\]]*\])/g;
const ROLE_ANNOTATION_RE = /\s*\(([^()]+)\)\s*$/;

const CONDUCTOR_ROLE_RE = /\b(?:conductor|dir\.?|director|direction|leiters?|leitung|chef)\b/i;
const ENSEMBLE_ROLE_RE =
  /\b(?:orchestra|orquesta|orchester|orchestre|ensemble|choir|chorus|chor|quartet|quintet|trio|band|consort)\b/i;

const ENSEMBLE_NAME_RE =
  /\b(?:philharmonic|philharmoniker|philharmonia|filarmonica|filarmónica|philharmonique|orchestra|orquesta|orchester|orchestre|sinfonieorchester|symphonieorchester|kammerorchester|staatskapelle|gewandhausorchester|concertgebouw|konzerthausorchester|tonhalle|rundfunk|symphony|sinfonica|sinfónica|sinfonietta|sinfonia|quartet|quartett|quatuor|cuarteto|quartetto|quintet|quintett|quintette|quinteto|sextet|sextett|septet|octet|octett|trio|duo|ensemble|consort|collegium|camerata|capella|cappella|kapelle|academy\s+of|academia\s+de|academie|académie|solisti|soloists|musici|virtuosi|players|brass|winds|strings|choir|chorus|chor|choeur|chœur|coro|singers|cantores|schola|voces|vocal\s+ensemble|opera|opéra|oper|teatro|staatsoper|covent\s+garden|la\s+scala|tallis\s+scholars|the\s+sixteen|les\s+arts\s+florissants|il\s+giardino\s+armonico|baroque\s+band)\b/i;

// ── Period Normalization ────────────────────────────────────────────────────

const PERIOD_RULES: ReadonlyArray<{ period: KnownClassicalPeriod; re: RegExp }> = [
  {
    period: 'medieval',
    re: /\b(?:medieval|middle\s+ages|ars\s+nova|gregorian|early\s+medieval|edad\s+media)\b/i,
  },
  {
    period: 'renaissance',
    re: /\b(?:renaissance|renacimiento|rinascimento|tudor|polyphony)\b/i,
  },
  {
    period: 'baroque',
    re: /\b(?:baroque|barroco|barock|barocco)\b/i,
  },
  {
    period: 'contemporary',
    re: /\b(?:contemporary|contemporaneo|21st\s+century|siglo\s+xxi|postmodern)\b/i,
  },
  {
    period: '20th-century',
    re: /\b(?:20th\s+century|twentieth\s+century|siglo\s+xx|modern|modernist|impressionis[mt]|expressionis[mt]|neoclassical|serialis[mt]|minimalis[mt]|avant\s+garde)\b/i,
  },
  {
    period: 'romantic',
    re: /\b(?:romantic|romantico|romantik|late\s+romantic|post\s+romantic|early\s+romantic)\b/i,
  },
  {
    period: 'classical',
    re: /\b(?:classical|clasico|klassik|classicism|galant|viennese\s+classical)\b/i,
  },
];

function matchPeriodText(raw: string | undefined): KnownClassicalPeriod | undefined {
  if (!raw) return undefined;
  const norm = normalizeLookupText(raw);
  if (!norm) return undefined;
  for (let i = 0; i < PERIOD_RULES.length; i++) {
    if (PERIOD_RULES[i].re.test(norm)) {
      return PERIOD_RULES[i].period;
    }
  }
  return undefined;
}

/**
 * Resolves historical period prioritizing explicit `PERIOD`, then `STYLE`,
 * then the static composer dictionary's period, defaulting to `'unknown'`.
 */
export function inferClassicalPeriod(
  rawPeriod?: string,
  rawStyle?: string,
  composerPeriod?: ClassicalPeriod,
): ClassicalPeriod {
  return (
    matchPeriodText(rawPeriod) ??
    matchPeriodText(rawStyle) ??
    (composerPeriod && composerPeriod !== 'unknown' ? composerPeriod : 'unknown')
  );
}

// ── Form / Instrumentation Inference ────────────────────────────────────────

const FORM_RULES: ReadonlyArray<{ form: ClassicalForm; re: RegExp }> = [
  {
    form: 'concerto',
    re: /\b(?:sinfonia\s+concertante|concerto|concierto|konzert|concertino|klavierkonzert|violinkonzert|cellokonzert|flotenkonzert|hornkonzert)\b/i,
  },
  {
    form: 'symphony',
    re: /\b(?:symphony|symphonie|sinfonia|sinfonie|symphonies|sinfonietta|symphonic)\b/i,
  },
  {
    form: 'sonata',
    re: /\b(?:sonata|sonate|sonatina|sonatine|klaviersonate|violinsonate|cellosonate|orgelsonate)\b/i,
  },
  {
    form: 'quartet',
    re: /\b(?:quartet|quartett|quatuor|cuarteto|quartetto|streichquartett|klavierquartett)\b/i,
  },
  {
    form: 'opera',
    re: /\b(?:opera|oper|operetta|singspiel|zarzuela|overture|ouverture|ouvertuere|aria|act\s+[ivx\d]+|die\s+zauberflote|don\s+giovanni|le\s+nozze\s+di\s+figaro|la\s+traviata|la\s+boheme|madama\s+butterfly|tosca|turandot|aida|rigoletto|carmen|tristan\s+und\s+isolde|parsifal|die\s+walkure|il\s+barbiere)\b/i,
  },
  {
    form: 'choral',
    re: /\b(?:requiem|mass|missa|messe|misa|cantata|kantate|oratorio|oratorium|passion|stabat\s+mater|te\s+deum|magnificat|motet|motette|madrigal|choral|choir|chorus|vespers|vesperae|messiah|psalm|psalms|gloria|kyrie|agnus\s+dei)\b/i,
  },
  {
    form: 'chamber',
    re: /\b(?:chamber|kammermusik|musica\s+de\s+camara|musique\s+de\s+chambre|quintet|quintett|quintette|quinteto|sextet|sextett|septet|octet|octett|nonet|trio|klaviertrio|streichtrio|duo|duet|divertimento|serenade|serenata)\b/i,
  },
  {
    form: 'suite',
    re: /\b(?:suite|suites|partita|partitas|water\s+music|wassermusik)\b/i,
  },
  {
    form: 'solo',
    re: /\b(?:solo|etude|etudes|nocturne|nocturnes|notturno|prelude|preludes|praludium|fugue|fuga|fuge|toccata|ballade|mazurka|polonaise|waltz|valse|walzer|impromptu|intermezzo|rhapsody|rhapsodie|fantasia|fantasie|fantasy|variations|variationen|variaciones|goldberg|caprice|capriccio|scherzo|bagatelle|barcarolle|arabesque|chaconne|passacaglia|invention|well\s+tempered|wohltemperierte|klavierstuck|piano\s+piece|clavierubung|lute|guitar|harpsichord|organ|solo\s+violin|solo\s+cello|solo\s+piano)\b/i,
  },
];

function matchFormText(raw: string | undefined): ClassicalForm | undefined {
  if (!raw) return undefined;
  const norm = normalizeLookupText(raw);
  if (!norm) return undefined;
  if (norm === 'other') return 'other';
  for (let i = 0; i < FORM_RULES.length; i++) {
    if (FORM_RULES[i].re.test(norm)) {
      return FORM_RULES[i].form;
    }
  }
  return undefined;
}

/**
 * Infers classical form/instrumentation prioritizing explicit `FORM`, then keywords
 * in `workTitle` and `trackTitle` across English, Spanish, German, French, and Italian.
 */
export function inferClassicalForm(
  workTitle: string,
  trackTitle?: string,
  rawForm?: string,
): ClassicalForm {
  const fromTag = matchFormText(rawForm);
  if (fromTag) return fromTag;

  const fromWork = matchFormText(workTitle);
  if (fromWork) return fromWork;

  const fromTrack = matchFormText(trackTitle);
  if (fromTrack) return fromTrack;

  return 'other';
}

// ── Catalog Number Extraction ───────────────────────────────────────────────

interface CatalogPattern {
  re: RegExp;
  normalize: (m: RegExpMatchArray) => string;
}

const CATALOG_PATTERNS: readonly CatalogPattern[] = [
  // Op. posth. (with optional number/sub-number)
  {
    re: /\b(?:Op\.?|Opus)\s*posth\b\.?(?:\s*(?:No\.?|Nr\.?|N°)\s*(\d+[a-z]?)|\s*(\d+[a-z]?)(?:\s*(?:,?\s*(?:No\.?|Nr\.?|N°)\s*|\/)(\d+[a-z]?))?)?/i,
    normalize: (m) => {
      const noOnly = m[1]?.toLowerCase();
      const main = m[2]?.toLowerCase();
      const sub = m[3]?.toLowerCase();
      if (main && sub) return `op-posth-${main}-no-${sub}`;
      if (main) return `op-posth-${main}`;
      if (noOnly) return `op-posth-no-${noOnly}`;
      return 'op-posth';
    },
  },
  // Standard Op. / Opus (e.g. Op. 125, Op. 27, No. 2, Op. 18/4)
  {
    re: /\b(?:Op\.?|Opus)\s*(\d+[a-z]?)(?:\s*(?:,?\s*(?:No\.?|Nr\.?|N°)\s*|\/)(\d+[a-z]?))?/i,
    normalize: (m) => {
      const main = m[1].toLowerCase();
      const sub = m[2]?.toLowerCase();
      return sub ? `op-${main}-no-${sub}` : `op-${main}`;
    },
  },
  // BWV (J.S. Bach)
  {
    re: /\bBWV\.?\s*(Anh\.?\s*)?(\d+[a-z]?)(?:\s*(?:\/|,?\s*(?:No\.?|Nr\.?)\s*)(\d+[a-z]?))?/i,
    normalize: (m) => {
      const anh = m[1] ? 'anh-' : '';
      const main = m[2].toLowerCase();
      const sub = m[3]?.toLowerCase();
      return sub ? `bwv-${anh}${main}-${sub}` : `bwv-${anh}${main}`;
    },
  },
  // Hob. (Haydn)
  {
    re: /\bHob\.?\s*([IVXL]+)\s*[:/.]\s*(\d+[a-z]?)(?:\s*\/\s*(\d+[a-z]?))?/i,
    normalize: (m) => {
      const grp = m[1].toLowerCase();
      const num = m[2].toLowerCase();
      const sub = m[3]?.toLowerCase();
      return sub ? `hob-${grp}-${num}-${sub}` : `hob-${grp}-${num}`;
    },
  },
  // K. / KV (Mozart / Scarlatti)
  {
    re: /\b(?:KV\.?\s*|K\.\s*|K(?=\d))(\d+[a-z]?)(?:\s*\/\s*(\d+[a-z]?))?/i,
    normalize: (m) => `k-${m[1].toLowerCase()}`,
  },
  // RV (Vivaldi)
  {
    re: /\bRV\.?\s*(\d+[a-z]?)\b/i,
    normalize: (m) => `rv-${m[1].toLowerCase()}`,
  },
  // WoO (Beethoven / Brahms)
  {
    re: /\bWoO\.?\s*(\d+[a-z]?)(?:\s*(?:,?\s*(?:No\.?|Nr\.?|N°)\s*|\/)(\d+[a-z]?))?/i,
    normalize: (m) => {
      const main = m[1].toLowerCase();
      const sub = m[2]?.toLowerCase();
      return sub ? `woo-${main}-no-${sub}` : `woo-${main}`;
    },
  },
  // HWV (Handel)
  {
    re: /\bHWV\.?\s*(\d+[a-z]?)\b/i,
    normalize: (m) => `hwv-${m[1].toLowerCase()}`,
  },
  // TWV (Telemann)
  {
    re: /\bTWV\.?\s*(\d+)\s*:\s*([A-Za-z]+\d+[a-z]?)|\bTWV\.?\s*(\d+[a-z]?)\b/i,
    normalize: (m) => {
      if (m[1] && m[2]) return `twv-${m[1].toLowerCase()}-${m[2].toLowerCase()}`;
      return `twv-${(m[3] ?? '').toLowerCase()}`;
    },
  },
  // MWV (Mendelssohn)
  {
    re: /\bMWV\.?\s*([A-Z])\s*(\d+[a-z]?)\b|\bMWV\.?\s*(\d+[a-z]?)\b/i,
    normalize: (m) => {
      if (m[1] && m[2]) return `mwv-${m[1].toLowerCase()}-${m[2].toLowerCase()}`;
      return `mwv-${(m[3] ?? '').toLowerCase()}`;
    },
  },
  // Sz. (Bartók)
  {
    re: /\bSz\.?\s*(\d+[a-z]?)\b/i,
    normalize: (m) => `sz-${m[1].toLowerCase()}`,
  },
  // Wq. (C.P.E. Bach)
  {
    re: /\bWq\.?\s*(\d+[a-z]?)(?:\s*\/\s*(\d+[a-z]?))?/i,
    normalize: (m) => {
      const main = m[1].toLowerCase();
      const sub = m[2]?.toLowerCase();
      return sub ? `wq-${main}-${sub}` : `wq-${main}`;
    },
  },
  // D. (Schubert Deutsch — case-sensitive D to avoid matching "d-Moll")
  {
    re: /\bD\.?\s*(\d+[a-z]?)\b/,
    normalize: (m) => `d-${m[1].toLowerCase()}`,
  },
  // S. (Liszt Searle — case-sensitive S.)
  {
    re: /\bS\.\s*(\d+[a-z]?)(?:\s*\/\s*(\d+[a-z]?))?\b/,
    normalize: (m) => {
      const main = m[1].toLowerCase();
      const sub = m[2]?.toLowerCase();
      return sub ? `s-${main}-${sub}` : `s-${main}`;
    },
  },
  // L. (Debussy Lesure / Scarlatti Longo — case-sensitive L.)
  {
    re: /\bL\.\s*(\d+[a-z]?)\b/,
    normalize: (m) => `l-${m[1].toLowerCase()}`,
  },
];

/**
 * Extracts a musicological catalog number (`Op.`, `BWV`, `K.`/`KV`, `RV`, `Hob.`,
 * `D.`, `WoO`, `S.`, `L.`, `HWV`, `TWV`, `Sz.`, `Wq.`, `MWV`) from text.
 */
export function extractCatalogNumber(text: string): CatalogExtraction | null {
  if (!text) return null;
  for (let i = 0; i < CATALOG_PATTERNS.length; i++) {
    const pattern = CATALOG_PATTERNS[i];
    const match = text.match(pattern.re);
    if (match) {
      const catalogNumber = match[0].replace(/\s+/g, ' ').trim();
      const catalogNormalized = pattern.normalize(match);
      return {
        catalogNumber,
        catalogNormalized,
        isMusicological: true,
        isUnivocal: /\d/.test(catalogNormalized),
      };
    }
  }
  return null;
}

function slugify(value: string): string {
  const norm = normalizeLookupText(value);
  return norm ? norm.replace(/\s+/g, '-') : '';
}

function resolveCatalog(
  rawCatalog: string | undefined,
  workTitle: string,
  trackTitle: string,
): { catalogNumber: string; catalogNormalized: string; univocalCatalogKey: string } {
  const trimmedTag = rawCatalog?.trim() ?? '';
  if (trimmedTag) {
    const parsedFromTag = extractCatalogNumber(trimmedTag);
    if (parsedFromTag) {
      return {
        catalogNumber: trimmedTag,
        catalogNormalized: parsedFromTag.catalogNormalized,
        univocalCatalogKey: parsedFromTag.isUnivocal ? parsedFromTag.catalogNormalized : '',
      };
    }
    // Tag exists (may be a release catalog or non-standard work catalog).
    // Still check workTitle/trackTitle for a musicological catalog for canonical workKey convergence.
    const fromWork = extractCatalogNumber(workTitle) ?? extractCatalogNumber(trackTitle);
    return {
      catalogNumber: trimmedTag,
      catalogNormalized: slugify(trimmedTag),
      univocalCatalogKey: fromWork?.isUnivocal ? fromWork.catalogNormalized : '',
    };
  }

  const extracted = extractCatalogNumber(workTitle) ?? extractCatalogNumber(trackTitle);
  if (extracted) {
    return {
      catalogNumber: extracted.catalogNumber,
      catalogNormalized: extracted.catalogNormalized,
      univocalCatalogKey: extracted.isUnivocal ? extracted.catalogNormalized : '',
    };
  }

  return { catalogNumber: '', catalogNormalized: '', univocalCatalogKey: '' };
}

// ── Movement Parsing & Title Splitting ──────────────────────────────────────

const ROMAN_VALUES: Readonly<Record<string, number>> = {
  I: 1,
  V: 5,
  X: 10,
  L: 50,
};

function parseRomanNumeral(token: string): number | null {
  const upper = token.toUpperCase();
  if (!/^[IVXL]{1,6}$/.test(upper)) return null;
  let total = 0;
  for (let i = 0; i < upper.length; i++) {
    const curr = ROMAN_VALUES[upper[i]] ?? 0;
    const next = ROMAN_VALUES[upper[i + 1]] ?? 0;
    if (curr === 0) return null;
    if (curr < next) {
      total -= curr;
    } else {
      total += curr;
    }
  }
  return total > 0 && total <= 50 ? total : null;
}

const LEADING_ROMAN_RE = /^([IVXL]{1,5})(?:\.|\)|:|\s*[-–—]|\s+(?=[A-ZÁÉÍÓÚÜÑÄÖ]))/;
const LEADING_ARABIC_RE = /^0?(\d{1,3})(?:\.|\)|:|\s*[-–—]\s*)/;
const LABELED_INDEX_RE =
  /\b(?:No\.?|Nr\.?|N°|Movement|Mov\.?|Mvt\.?|Part|Partie|Act|Acte|Atto|Scene|Scène|Scena|Variation|Var\.?)\s*(?:(\d{1,3})|([IVXL]{1,5})\b)/i;

const MOVEMENT_KEYWORD_RE =
  /\b(?:allegro|allegretto|adagio|andante|andantino|presto|prestissimo|largo|larghetto|lento|moderato|vivace|vivo|scherzo|finale|menuetto|minuet|menuet|rondo|rondeau|grave|maestoso|agitato|molto|assai|con\s+moto|con\s+brio|tempo|marcia|marche|sarabande|allemande|courante|gigue|bourree|gavotte|passepied|polonaise|waltz|valse|aria|overture|ouverture|prelude|fugue|fuga|recitative|chorus|intermezzo|epilogue|prologue|cadenza|variation|variations|var|act|scene|movement|mov|mvt|kyrie|gloria|credo|sanctus|benedictus|agnus\s+dei|dies\s+irae|lacrimosa|confutatis|introitus|offertorium|lux\s+aeterna|romanze|romance|cantabile|sostenuto|appassionato|pesante|spiritoso|giocoso|grazioso|espressivo|tranquillo|feroce|energico)\b/i;

/**
 * Parses a movement text string to extract a cleaned `movementTitle`, optional
 * 1-based `movementIndex`, and whether it matches common classical movement patterns.
 */
export function parseMovementInfo(text: string): ParsedMovementInfo {
  const cleaned = text.trim();
  if (!cleaned) {
    return { movementTitle: '', movementIndex: null, isLikelyMovement: false };
  }

  let movementIndex: number | null = null;
  let patternMatched = false;

  const romanMatch = cleaned.match(LEADING_ROMAN_RE);
  if (romanMatch) {
    const val = parseRomanNumeral(romanMatch[1]);
    if (val !== null) {
      movementIndex = val;
      patternMatched = true;
    }
  }

  if (movementIndex === null) {
    const arabicMatch = cleaned.match(LEADING_ARABIC_RE);
    if (arabicMatch) {
      const val = Number.parseInt(arabicMatch[1], 10);
      if (Number.isInteger(val) && val > 0) {
        movementIndex = val;
        patternMatched = true;
      }
    }
  }

  if (movementIndex === null) {
    const labeledMatch = cleaned.match(LABELED_INDEX_RE);
    if (labeledMatch) {
      if (labeledMatch[1]) {
        const val = Number.parseInt(labeledMatch[1], 10);
        if (Number.isInteger(val) && val > 0) {
          movementIndex = val;
          patternMatched = true;
        }
      } else if (labeledMatch[2]) {
        const val = parseRomanNumeral(labeledMatch[2]);
        if (val !== null) {
          movementIndex = val;
          patternMatched = true;
        }
      }
    }
  }

  const norm = normalizeLookupText(cleaned);
  if (!patternMatched && MOVEMENT_KEYWORD_RE.test(norm)) {
    patternMatched = true;
  }

  return {
    movementTitle: cleaned,
    movementIndex,
    isLikelyMovement: patternMatched,
  };
}

function parseExplicitMovementNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const numericOnly = trimmed.match(/^0?(\d{1,3})(?:\s*\/\s*\d{1,3})?$/);
  if (numericOnly) {
    const val = Number.parseInt(numericOnly[1], 10);
    return Number.isInteger(val) && val > 0 ? val : null;
  }
  const romanOnly = trimmed.match(/^([IVXL]{1,5})$/i);
  if (romanOnly) {
    return parseRomanNumeral(romanOnly[1]);
  }
  return null;
}

interface TitleSplitCandidate {
  prefix: string;
  normPrefix: string;
  suffix: string;
}

const CATALOG_COLON_MASK_RE = /\b(?:Hob\.?\s*[IVXL]+|TWV\.?\s*\d+)\s*:/gi;

function findTitleSplitCandidates(title: string): TitleSplitCandidate[] {
  if (!title) return [];

  // Mask colons that are integral to catalog identifiers (e.g. Hob. I:94, TWV 55:D1)
  const maskedChars = title.split('');
  CATALOG_COLON_MASK_RE.lastIndex = 0;
  let maskMatch = CATALOG_COLON_MASK_RE.exec(title);
  while (maskMatch !== null) {
    const colonOffset = maskMatch.index + maskMatch[0].length - 1;
    if (colonOffset >= 0 && colonOffset < maskedChars.length) {
      maskedChars[colonOffset] = '_';
    }
    maskMatch = CATALOG_COLON_MASK_RE.exec(title);
  }
  const masked = maskedChars.join('');

  const candidates: TitleSplitCandidate[] = [];
  const seenPrefixes = new Set<string>();
  const sepRe = /:\s+|\s+[-–—]\s+/g;
  let m = sepRe.exec(masked);
  while (m !== null) {
    const prefix = title.slice(0, m.index).trim();
    const suffix = title.slice(m.index + m[0].length).trim();
    if (prefix.length >= 2 && suffix.length >= 1) {
      const normPrefix = normalizeLookupText(prefix);
      if (normPrefix && !seenPrefixes.has(normPrefix)) {
        seenPrefixes.add(normPrefix);
        candidates.push({ prefix, normPrefix, suffix });
      }
    }
    m = sepRe.exec(masked);
  }

  return candidates;
}

function stripLeadingComposerPrefix(
  workTitle: string,
  composerEntry: ComposerEntry | undefined,
  rawComposerName: string,
): string {
  if (!workTitle) return workTitle;
  const candidates = findTitleSplitCandidates(workTitle);
  for (let i = 0; i < candidates.length; i++) {
    const { prefix, suffix } = candidates[i];
    if (suffix && matchesComposerName(prefix, composerEntry, rawComposerName)) {
      return suffix;
    }
  }
  return workTitle;
}

function extractMovementFromTitleWithKnownWork(
  trackTitle: string,
  workTitle: string,
  composerEntry: ComposerEntry | undefined,
  rawComposerName: string,
): string {
  const cleanTitle = trackTitle.trim();
  const cleanWork = workTitle.trim();
  if (!cleanTitle) return '';

  const normTitle = normalizeLookupText(cleanTitle);
  const normWork = normalizeLookupText(cleanWork);
  if (!normTitle || normTitle === normWork) return '';

  // If title starts with workTitle (optionally prefixed by composer) + separator, extract suffix
  const candidates = findTitleSplitCandidates(cleanTitle);
  for (let i = 0; i < candidates.length; i++) {
    const strippedPrefix = stripLeadingComposerPrefix(
      candidates[i].prefix,
      composerEntry,
      rawComposerName,
    );
    if (candidates[i].normPrefix === normWork || normalizeLookupText(strippedPrefix) === normWork) {
      return candidates[i].suffix;
    }
  }

  // Also check if title begins with workTitle followed by a separator
  if (normWork && normTitle.startsWith(`${normWork} `)) {
    const sepIdx = cleanTitle.search(/:\s+|\s+[-–—]\s+/);
    if (sepIdx > 0) {
      const suffix = cleanTitle
        .slice(sepIdx)
        .replace(/^(?::\s+|\s+[-–—]\s+)/, '')
        .trim();
      if (suffix) return suffix;
    }
  }

  return cleanTitle;
}

// ── Composer Resolution Helpers ─────────────────────────────────────────────

interface ResolvedComposerInfo {
  entry: ComposerEntry | undefined;
  rawName: string;
  composerId: string;
  composerName: string;
  composerSortName: string;
  composerBirthYear: number | null;
  composerDeathYear: number | null;
  composerLifespan: string;
  composerAliases: string[];
  composerInferred: boolean;
  nationality: string;
}

function isGenericPlaceholder(value: string): boolean {
  const norm = normalizeLookupText(value);
  return !norm || GENERIC_PLACEHOLDER_SET.has(norm);
}

function formatFallbackDisplayName(raw: string): { displayName: string; sortName: string } {
  const cleaned = raw.replace(LIFESPAN_STRIP_RE, '').trim();
  if (!cleaned) return { displayName: 'Unknown Composer', sortName: 'Unknown Composer' };

  const commaIdx = cleaned.indexOf(',');
  if (
    commaIdx > 0 &&
    cleaned.indexOf(',', commaIdx + 1) === -1 &&
    !ENSEMBLE_NAME_RE.test(cleaned)
  ) {
    const last = cleaned.slice(0, commaIdx).trim();
    const first = cleaned.slice(commaIdx + 1).trim();
    if (last && first) {
      return {
        displayName: `${first} ${last}`,
        sortName: `${last}, ${first}`,
      };
    }
  }

  const tokens = cleaned.split(/\s+/);
  if (tokens.length >= 2 && !ENSEMBLE_NAME_RE.test(cleaned)) {
    const last = tokens[tokens.length - 1];
    const rest = tokens.slice(0, -1).join(' ');
    return {
      displayName: cleaned,
      sortName: `${last}, ${rest}`,
    };
  }

  return { displayName: cleaned, sortName: cleaned };
}

function tryResolveComposerFromField(rawField: string | undefined): {
  entry: ComposerEntry | undefined;
  rawMatch: string;
} | null {
  const trimmed = rawField?.trim() ?? '';
  if (!trimmed || isGenericPlaceholder(trimmed)) return null;

  const direct = resolveComposer(trimmed);
  if (direct) return { entry: direct, rawMatch: trimmed };

  // Try splitting multi-value fields (; | / • ·)
  const primarySegments = trimmed
    .split(PRIMARY_MULTI_SPLIT_RE)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !isGenericPlaceholder(s));

  for (let i = 0; i < primarySegments.length; i++) {
    const hit = resolveComposer(primarySegments[i]);
    if (hit) return { entry: hit, rawMatch: primarySegments[i] };
  }

  // If no primary delimiter split resolved, check comma-separated segments
  // (only if the whole string didn't already resolve as "Last, First")
  if (primarySegments.length === 1 && trimmed.includes(',')) {
    const commaParts = trimmed
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !isGenericPlaceholder(s));
    for (let i = 0; i < commaParts.length; i++) {
      const hit = resolveComposer(commaParts[i]);
      if (hit) return { entry: hit, rawMatch: commaParts[i] };
    }
  }

  return { entry: undefined, rawMatch: primarySegments[0] ?? trimmed };
}

function resolveTrackComposer(track: Track, rawTags?: ClassicalRawTags): ResolvedComposerInfo {
  const fromComposerTag = tryResolveComposerFromField(rawTags?.composer);
  let chosen = fromComposerTag;
  let inferred = false;

  if (!chosen) {
    inferred = true;
    const fromAlbumArtist = tryResolveComposerFromField(track.albumArtist);
    const fromArtist = tryResolveComposerFromField(track.artist);

    // If albumArtist is not in the dictionary (e.g. an orchestra or pianist) but artist
    // resolves to a known composer, prefer the dictionary match!
    if (fromAlbumArtist?.entry) {
      chosen = fromAlbumArtist;
    } else if (fromArtist?.entry) {
      chosen = fromArtist;
    } else {
      chosen = fromAlbumArtist ?? fromArtist;
    }
  }

  if (!chosen) {
    return {
      entry: undefined,
      rawName: '',
      composerId: 'unknown-composer',
      composerName: 'Unknown Composer',
      composerSortName: 'Unknown Composer',
      composerBirthYear: null,
      composerDeathYear: null,
      composerLifespan: '',
      composerAliases: [],
      composerInferred: true,
      nationality: '',
    };
  }

  if (chosen.entry) {
    const entry = chosen.entry;
    return {
      entry,
      rawName: chosen.rawMatch,
      composerId: entry.id,
      composerName: entry.canonicalName,
      composerSortName: entry.sortName,
      composerBirthYear: entry.birthYear,
      composerDeathYear: entry.deathYear,
      composerLifespan: formatComposerLifespan(entry.birthYear, entry.deathYear),
      composerAliases: [...entry.aliases],
      composerInferred: inferred,
      nationality: entry.nationality,
    };
  }

  const { displayName, sortName } = formatFallbackDisplayName(chosen.rawMatch);
  const id = slugify(displayName) || 'unknown-composer';
  return {
    entry: undefined,
    rawName: chosen.rawMatch,
    composerId: id,
    composerName: displayName,
    composerSortName: sortName,
    composerBirthYear: null,
    composerDeathYear: null,
    composerLifespan: '',
    composerAliases: [],
    composerInferred: inferred,
    nationality: '',
  };
}

// ── Performer Extraction & Heuristic Classification ─────────────────────────

function splitPerformerField(raw: string | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const primary = trimmed
    .split(PRIMARY_MULTI_SPLIT_RE)
    .map((s) => s.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (let i = 0; i < primary.length; i++) {
    const segment = primary[i];
    if (!segment.includes(',')) {
      out.push(segment);
      continue;
    }

    // Preserve single "Last, First" person names unless it's clearly a list of performers
    const commaParts = segment
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (commaParts.length === 2) {
      const [left, right] = commaParts;
      const wholeIsComposer = resolveComposer(segment) !== undefined;
      if (wholeIsComposer) {
        out.push(segment);
        continue;
      }
      const leftWords = left.split(/\s+/).length;
      const rightWords = right.split(/\s+/).length;
      const isList =
        ENSEMBLE_NAME_RE.test(left) ||
        ENSEMBLE_NAME_RE.test(right) ||
        resolveComposer(left) !== undefined ||
        resolveComposer(right) !== undefined ||
        (leftWords >= 2 && rightWords >= 2);
      if (isList) {
        out.push(left, right);
      } else {
        out.push(segment);
      }
    } else if (commaParts.length > 2) {
      for (let j = 0; j < commaParts.length; j++) {
        out.push(commaParts[j]);
      }
    } else {
      out.push(segment);
    }
  }

  return out;
}

function classifyPerformerToken(token: string): {
  bucket: 'conductors' | 'ensembles' | 'soloists';
  cleanName: string;
  hasExplicitRole: boolean;
} {
  let cleanName = token.trim();
  let hasExplicitRole = false;

  const roleMatch = cleanName.match(ROLE_ANNOTATION_RE);
  if (roleMatch) {
    const roleText = roleMatch[1];
    const withoutRole = cleanName.slice(0, roleMatch.index).trim();
    if (withoutRole) {
      cleanName = withoutRole;
      hasExplicitRole = true;
      if (CONDUCTOR_ROLE_RE.test(roleText)) {
        return { bucket: 'conductors', cleanName, hasExplicitRole };
      }
      if (ENSEMBLE_ROLE_RE.test(roleText)) {
        return { bucket: 'ensembles', cleanName, hasExplicitRole };
      }
    }
  }

  if (ENSEMBLE_NAME_RE.test(cleanName)) {
    return { bucket: 'ensembles', cleanName, hasExplicitRole };
  }

  return { bucket: 'soloists', cleanName, hasExplicitRole };
}

/**
 * Extracts and classifies performers (`conductors`, `ensembles`, `soloists`)
 * prioritizing `CONDUCTOR`, `ORCHESTRA`/`ENSEMBLE`, `PERFORMER`, and falling back
 * to `track.artists` / `track.artist` / `track.albumArtist` while excluding the
 * resolved composer and all of its known aliases.
 */
export function extractPerformers(
  track: Track,
  rawTags: ClassicalRawTags | undefined,
  composerEntry: ComposerEntry | undefined,
  composerName: string,
  rawComposerName: string,
): ExtractedPerformers {
  const conductors: string[] = [];
  const ensembles: string[] = [];
  const soloists: string[] = [];
  const seenKeys = new Set<string>();

  const isExcludedComposer = (name: string): boolean =>
    isGenericPlaceholder(name) ||
    matchesComposerName(name, composerEntry, rawComposerName) ||
    matchesComposerName(name, composerEntry, composerName);

  const pushUnique = (target: string[], name: string): void => {
    const cleaned = name.trim();
    if (!cleaned || isGenericPlaceholder(cleaned)) return;
    const key = normalizeLookupText(cleaned);
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    target.push(cleaned);
  };

  // 1. Explicit CONDUCTOR
  const explicitConductors = splitPerformerField(rawTags?.conductor);
  for (let i = 0; i < explicitConductors.length; i++) {
    const { cleanName } = classifyPerformerToken(explicitConductors[i]);
    pushUnique(conductors, cleanName);
  }

  // 2. Explicit ORCHESTRA / ENSEMBLE
  const explicitEnsembles = [
    ...splitPerformerField(rawTags?.orchestra),
    ...splitPerformerField(rawTags?.ensemble),
  ];
  for (let i = 0; i < explicitEnsembles.length; i++) {
    const { cleanName } = classifyPerformerToken(explicitEnsembles[i]);
    pushUnique(ensembles, cleanName);
  }

  // 3. Explicit PERFORMER
  const explicitPerformers = splitPerformerField(rawTags?.performer);
  for (let i = 0; i < explicitPerformers.length; i++) {
    const { bucket, cleanName, hasExplicitRole } = classifyPerformerToken(explicitPerformers[i]);
    if (!hasExplicitRole && isExcludedComposer(cleanName)) continue;
    if (bucket === 'conductors') pushUnique(conductors, cleanName);
    else if (bucket === 'ensembles') pushUnique(ensembles, cleanName);
    else pushUnique(soloists, cleanName);
  }

  // 4. Fallback from track.artists / track.artist / track.albumArtist (excluding composer & aliases)
  const fallbackCandidates: string[] = [];
  if (Array.isArray(track.artists) && track.artists.length > 0) {
    for (let i = 0; i < track.artists.length; i++) {
      fallbackCandidates.push(...splitPerformerField(track.artists[i]));
    }
  } else if (track.artist) {
    fallbackCandidates.push(...splitPerformerField(track.artist));
  }

  if (track.albumArtist) {
    fallbackCandidates.push(...splitPerformerField(track.albumArtist));
  }

  for (let i = 0; i < fallbackCandidates.length; i++) {
    const candidate = fallbackCandidates[i];
    if (isExcludedComposer(candidate)) continue;
    const { bucket, cleanName } = classifyPerformerToken(candidate);
    if (isExcludedComposer(cleanName)) continue;
    if (bucket === 'conductors') pushUnique(conductors, cleanName);
    else if (bucket === 'ensembles') pushUnique(ensembles, cleanName);
    else pushUnique(soloists, cleanName);
  }

  return { conductors, ensembles, soloists };
}

// ── Canonical Work Key ──────────────────────────────────────────────────────

/**
 * Builds a stable canonical work key (`composerId::catalogNormalized` when a univocal
 * musicological catalog number exists, otherwise `composerId::normalized-title`)
 * so distinct recordings of the same work converge on the same key.
 */
export function buildCanonicalWorkKey(
  composerId: string,
  workTitle: string,
  catalogNormalized?: string,
): string {
  const safeComposer = composerId || 'unknown-composer';
  const cleanCatalog = catalogNormalized?.trim().toLowerCase() ?? '';
  if (cleanCatalog && /\d/.test(cleanCatalog)) {
    return `${safeComposer}::${cleanCatalog}`;
  }
  const titleSlug = slugify(workTitle) || 'untitled-work';
  return `${safeComposer}::${titleSlug}`;
}

// ── Core Single-Track & Batch Normalizers ───────────────────────────────────

interface AlbumPrefixHint {
  workTitle: string;
  movementTitle: string;
}

function getExplicitWorkTag(rawTags?: ClassicalRawTags): string {
  return rawTags?.work?.trim() || rawTags?.contentGroup?.trim() || rawTags?.grouping?.trim() || '';
}

function normalizeTrackInternal(
  track: Track,
  rawTags: ClassicalRawTags | undefined,
  composerInfo: ResolvedComposerInfo,
  albumHint?: AlbumPrefixHint,
): NormalizedClassicalTrack {
  const key = trackKey(track);
  const explicitWork = getExplicitWorkTag(rawTags);
  const rawTitle = (track.title || '').trim();

  let workTitle = explicitWork;
  let workInferred = false;
  let fallbackMovementText = '';

  if (workTitle) {
    workTitle = stripLeadingComposerPrefix(workTitle, composerInfo.entry, composerInfo.rawName);
  } else if (albumHint) {
    workTitle = stripLeadingComposerPrefix(
      albumHint.workTitle,
      composerInfo.entry,
      composerInfo.rawName,
    );
    fallbackMovementText = albumHint.movementTitle;
    workInferred = true;
  } else {
    workInferred = true;
    // Single-track smart split on ":" or " - " when suffix looks like a movement
    const candidates = findTitleSplitCandidates(rawTitle);
    let splitApplied = false;
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (matchesComposerName(candidate.prefix, composerInfo.entry, composerInfo.rawName)) {
        continue;
      }
      const parsedSuffix = parseMovementInfo(candidate.suffix);
      if (parsedSuffix.isLikelyMovement) {
        workTitle = stripLeadingComposerPrefix(
          candidate.prefix,
          composerInfo.entry,
          composerInfo.rawName,
        );
        fallbackMovementText = candidate.suffix;
        splitApplied = true;
        break;
      }
    }
    if (!splitApplied) {
      workTitle = stripLeadingComposerPrefix(rawTitle, composerInfo.entry, composerInfo.rawName);
    }
  }

  if (!workTitle) {
    workTitle = rawTitle || 'Untitled Work';
  }

  // Movement resolution: MOVEMENTNAME -> MOVEMENT -> album/title split suffix
  const explicitMovementName = rawTags?.movementName?.trim() ?? '';
  const explicitMovement = rawTags?.movement?.trim() ?? '';
  const explicitMovementNum = parseExplicitMovementNumber(explicitMovement);

  let rawMovementText = '';
  if (explicitMovementName) {
    rawMovementText = explicitMovementName;
  } else if (explicitMovement && explicitMovementNum === null) {
    rawMovementText = explicitMovement;
  } else if (fallbackMovementText) {
    rawMovementText = fallbackMovementText;
  } else if (explicitWork) {
    rawMovementText = extractMovementFromTitleWithKnownWork(
      rawTitle,
      workTitle,
      composerInfo.entry,
      composerInfo.rawName,
    );
  }

  const parsedMovement = parseMovementInfo(rawMovementText);
  const movementTitle = parsedMovement.movementTitle;
  const movementIndex = explicitMovementNum ?? parsedMovement.movementIndex;

  // Catalog number & canonical work key
  const { catalogNumber, catalogNormalized, univocalCatalogKey } = resolveCatalog(
    rawTags?.catalogNumber,
    workTitle,
    rawTitle,
  );
  const workKey = buildCanonicalWorkKey(composerInfo.composerId, workTitle, univocalCatalogKey);

  // Period & form
  const period = inferClassicalPeriod(rawTags?.period, rawTags?.style, composerInfo.entry?.period);
  const form = inferClassicalForm(workTitle, rawTitle, rawTags?.form);

  // Performers
  const { conductors, ensembles, soloists } = extractPerformers(
    track,
    rawTags,
    composerInfo.entry,
    composerInfo.composerName,
    composerInfo.rawName,
  );

  const discNumber =
    typeof track.discNumber === 'number' &&
    Number.isInteger(track.discNumber) &&
    track.discNumber > 0
      ? track.discNumber
      : 1;
  const trackNumber =
    typeof track.trackNumber === 'number' &&
    Number.isInteger(track.trackNumber) &&
    track.trackNumber >= 0
      ? track.trackNumber
      : 0;

  return {
    track,
    trackKey: key,
    composerId: composerInfo.composerId,
    composerName: composerInfo.composerName,
    composerSortName: composerInfo.composerSortName,
    composerBirthYear: composerInfo.composerBirthYear,
    composerDeathYear: composerInfo.composerDeathYear,
    composerLifespan: composerInfo.composerLifespan,
    composerAliases: composerInfo.composerAliases,
    composerInferred: composerInfo.composerInferred,
    period,
    nationality: composerInfo.nationality,
    workKey,
    workTitle,
    workInferred,
    movementTitle,
    movementIndex,
    catalogNumber,
    catalogNormalized,
    form,
    conductors,
    ensembles,
    soloists,
    discNumber,
    trackNumber,
    discSubtitle: rawTags?.discSubtitle?.trim() ?? '',
    year: extractYear(track.date),
    bitDepth: rawTags?.bitDepth ?? null,
    encoding: rawTags?.encoding?.trim() ?? '',
  };
}

/**
 * Normalizes a single classical track using its optional hydrated `ClassicalRawTags`
 * and the local static composer dictionary.
 */
export function normalizeClassicalTrack(
  track: Track,
  rawTags?: ClassicalRawTags,
): NormalizedClassicalTrack {
  const composerInfo = resolveTrackComposer(track, rawTags);
  return normalizeTrackInternal(track, rawTags, composerInfo);
}

function getAlbumGroupKey(track: Track): string {
  if (track.albumId && track.albumId.trim()) {
    return `id:${track.albumId.trim()}`;
  }
  const normAlbum = normalizeLookupText(track.album || '');
  if (normAlbum) {
    return `alb:${normAlbum}`;
  }
  const parentDir = normalizeLookupText(getParentDir(track.absolutePath || track.path));
  return parentDir ? `dir:${parentDir}` : `trk:${trackKey(track)}`;
}

/**
 * Batch-normalizes classical tracks without mutating the input array.
 * Includes album-level smart fallback: consecutive tracks of the same album/disc
 * without explicit `WORK`/`CONTENTGROUP`/`GROUPING` tags that share a common prefix
 * before `:` or ` - ` in `TITLE` have that prefix extracted as `workTitle` and the
 * suffix extracted as `movementTitle`.
 */
export function normalizeClassicalTracks(
  tracks: readonly Track[],
  rawTagsByKey?: ReadonlyMap<string, ClassicalRawTags>,
): NormalizedClassicalTrack[] {
  const count = tracks.length;
  if (count === 0) return [];

  const rawTagsList: Array<ClassicalRawTags | undefined> = new Array(count);
  const composerList: ResolvedComposerInfo[] = new Array(count);
  const albumGroups = new Map<string, number[]>();

  for (let i = 0; i < count; i++) {
    const track = tracks[i];
    const key = trackKey(track);
    const rawTags =
      rawTagsByKey?.get(key) ?? (key !== track.path ? rawTagsByKey?.get(track.path) : undefined);
    rawTagsList[i] = rawTags;
    composerList[i] = resolveTrackComposer(track, rawTags);

    const albumKey = getAlbumGroupKey(track);
    const bucket = albumGroups.get(albumKey);
    if (bucket) {
      bucket.push(i);
    } else {
      albumGroups.set(albumKey, [i]);
    }
  }

  // Album-level consecutive common prefix detection for untagged tracks
  const albumHints = new Map<number, AlbumPrefixHint>();

  for (const indices of albumGroups.values()) {
    if (indices.length < 2) continue;

    // Sort a copy in disc/track order without mutating input
    const ordered = [...indices].sort((a, b) => {
      const discA = tracks[a].discNumber > 0 ? tracks[a].discNumber : 1;
      const discB = tracks[b].discNumber > 0 ? tracks[b].discNumber : 1;
      if (discA !== discB) return discA - discB;
      const trkA = tracks[a].trackNumber >= 0 ? tracks[a].trackNumber : 0;
      const trkB = tracks[b].trackNumber >= 0 ? tracks[b].trackNumber : 0;
      if (trkA !== trkB) return trkA - trkB;
      return a - b;
    });

    const splitCandidatesByPos: Array<Map<string, TitleSplitCandidate> | null> = ordered.map(
      (idx) => {
        if (getExplicitWorkTag(rawTagsList[idx])) return null;
        const candidates = findTitleSplitCandidates((tracks[idx].title || '').trim());
        if (candidates.length === 0) return null;
        const map = new Map<string, TitleSplitCandidate>();
        for (let k = 0; k < candidates.length; k++) {
          const cand = candidates[k];
          // Skip prefixes that are purely the composer's own name
          if (
            matchesComposerName(cand.prefix, composerList[idx].entry, composerList[idx].rawName)
          ) {
            continue;
          }
          map.set(cand.normPrefix, cand);
        }
        return map.size > 0 ? map : null;
      },
    );

    let pos = 0;
    while (pos < ordered.length) {
      const currMap = splitCandidatesByPos[pos];
      if (!currMap || pos + 1 >= ordered.length) {
        pos++;
        continue;
      }

      const currIdx = ordered[pos];
      const nextIdx = ordered[pos + 1];
      const nextMap = splitCandidatesByPos[pos + 1];
      const currDisc = tracks[currIdx].discNumber > 0 ? tracks[currIdx].discNumber : 1;
      const nextDisc = tracks[nextIdx].discNumber > 0 ? tracks[nextIdx].discNumber : 1;

      if (
        !nextMap ||
        currDisc !== nextDisc ||
        composerList[currIdx].composerId !== composerList[nextIdx].composerId
      ) {
        pos++;
        continue;
      }

      // Find the longest shared split prefix between pos and pos+1
      let bestNormPrefix = '';
      for (const normPrefix of currMap.keys()) {
        if (nextMap.has(normPrefix) && normPrefix.length > bestNormPrefix.length) {
          bestNormPrefix = normPrefix;
        }
      }

      if (!bestNormPrefix) {
        pos++;
        continue;
      }

      // Extend run across all consecutive tracks on the same disc/composer sharing this prefix
      let end = pos + 1;
      while (end + 1 < ordered.length) {
        const candIdx = ordered[end + 1];
        const candDisc = tracks[candIdx].discNumber > 0 ? tracks[candIdx].discNumber : 1;
        const candMap = splitCandidatesByPos[end + 1];
        if (
          candDisc === currDisc &&
          composerList[candIdx].composerId === composerList[currIdx].composerId &&
          candMap?.has(bestNormPrefix)
        ) {
          end++;
        } else {
          break;
        }
      }

      for (let p = pos; p <= end; p++) {
        const idx = ordered[p];
        const match = splitCandidatesByPos[p]?.get(bestNormPrefix);
        if (match) {
          albumHints.set(idx, {
            workTitle: match.prefix,
            movementTitle: match.suffix,
          });
        }
      }

      pos = end + 1;
    }
  }

  const out: NormalizedClassicalTrack[] = new Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = normalizeTrackInternal(tracks[i], rawTagsList[i], composerList[i], albumHints.get(i));
  }
  return out;
}
