import { normalizeLookupText } from './composerDictionary';

/**
 * Curated static dictionary of recognized classical orchestra conductors (~165 entries)
 * used to classify conductors accurately when they appear in `ARTIST` without an explicit
 * `CONDUCTOR` tag.
 */
export const KNOWN_CONDUCTORS: readonly string[] = [
  // Required & major modern / contemporary conductors
  'Paavo Järvi',
  'Neeme Järvi',
  'Kristjan Järvi',
  'Gustavo Dudamel',
  'Esa-Pekka Salonen',
  'Stanisław Skrowaczewski',
  'Alfred Wallenstein',
  'Herbert von Karajan',
  'Leonard Bernstein',
  'Claudio Abbado',
  'Simon Rattle',
  'Pierre Boulez',
  'Georg Solti',
  'Karl Böhm',
  'Carlos Kleiber',
  'Bernard Haitink',
  'Seiji Ozawa',
  'Daniel Barenboim',
  'Riccardo Muti',
  'Zubin Mehta',
  'John Eliot Gardiner',
  'Nikolaus Harnoncourt',
  'Jordi Savall',
  'Neville Marriner',
  'Riccardo Chailly',
  'Mariss Jansons',
  'Christian Thielemann',
  'Andris Nelsons',
  'Kirill Petrenko',
  'Teodor Currentzis',
  'Yannick Nézet-Séguin',
  'Marin Alsop',
  'Wilhelm Furtwängler',
  'Arturo Toscanini',
  'Bruno Walter',
  'Otto Klemperer',
  'Fritz Reiner',
  'George Szell',
  'Eugene Ormandy',
  'Evgeny Mravinsky',
  'Valery Gergiev',
  'Vladimir Ashkenazy',
  'Colin Davis',
  'Charles Munch',
  'Lorin Maazel',
  'Iván Fischer',
  'Herbert Blomstedt',
  'François-Xavier Roth',
  'Klaus Mäkelä',

  // Historical & golden-age legends
  'Willem Mengelberg',
  'Erich Kleiber',
  'Hans Knappertsbusch',
  'Clemens Krauss',
  'Sergiu Celibidache',
  'Eugen Jochum',
  'Rudolf Kempe',
  'Rafael Kubelík',
  'Karel Ančerl',
  'Václav Neumann',
  'Václav Talich',
  'Ferenc Fricsay',
  'Antal Doráti',
  'István Kertész',
  'Christoph von Dohnányi',
  'Günter Wand',
  'Klaus Tennstedt',
  'Kurt Masur',
  'Kurt Sanderling',
  'Wolfgang Sawallisch',
  'Carlo Maria Giulini',
  'Guido Cantelli',
  'Tullio Serafin',
  'Victor de Sabata',
  'Giuseppe Sinopoli',
  'Pierre Monteux',
  'Ernest Ansermet',
  'André Cluytens',
  'Paul Paray',
  'Jean Martinon',
  'Georges Prêtre',
  'Michel Plasson',
  'Igor Markevitch',
  'Thomas Beecham',
  'Adrian Boult',
  'John Barbirolli',
  'Malcolm Sargent',
  'Charles Mackerras',
  'Andrew Davis',
  'Vernon Handley',
  'Leopold Stokowski',
  'Serge Koussevitzky',
  'Dimitri Mitropoulos',
  'Leonard Slatkin',
  'Michael Tilson Thomas',
  'James Levine',
  'André Previn',
  'Erich Leinsdorf',
  'William Steinberg',
  'Thomas Schippers',
  'Kirill Kondrashin',
  'Evgeny Svetlanov',
  'Gennady Rozhdestvensky',
  'Yuri Temirkanov',
  'Nikolai Golovanov',
  'Alexander Gauk',
  'Eduardo Mata',
  'Ataúlfo Argenta',
  'Rafael Frühbeck de Burgos',
  'Jesús López Cobos',
  'Antoni Wit',
  'Jerzy Semkow',
  'Witold Rowicki',

  // Late 20th-century & contemporary masters
  'Franz Welser-Möst',
  'Alan Gilbert',
  'Manfred Honeck',
  'Antonio Pappano',
  'Daniele Gatti',
  'Gianandrea Noseda',
  'Fabio Luisi',
  'Lorenzo Viotti',
  'Michele Mariotti',
  'Daniel Harding',
  'Robin Ticciati',
  'Edward Gardner',
  'Mark Elder',
  'Sakari Oramo',
  'Jukka-Pekka Saraste',
  'Osmo Vänskä',
  'Hannu Lintu',
  'Susanna Mälkki',
  'Santtu-Matias Rouvali',
  'Dalia Stasevska',
  'Tarmo Peltokoski',
  'Ádám Fischer',
  'Zoltán Kocsis',
  'Péter Eötvös',
  'Marek Janowski',
  'Ingo Metzmacher',
  'Thomas Hengelbrock',
  'Christoph Eschenbach',
  'Semyon Bychkov',
  'Vladimir Jurowski',
  'Vasily Petrenko',
  'Tugan Sokhiev',
  'Mikhail Pletnev',
  'Maxim Shostakovich',
  'Charles Dutoit',
  'Kent Nagano',
  'Myung-Whun Chung',
  'Gustavo Gimeno',
  'Pablo Heras-Casado',
  'Juanjo Mena',
  'Mirga Gražinytė-Tyla',
  'JoAnn Falletta',
  'Simone Young',
  'Karina Canellakis',
  'Elim Chan',
  'Nathalie Stutzmann',
  'Emmanuelle Haïm',
  'Laurence Equilbey',
  'Jakub Hrůša',
  'Jiří Bělohlávek',
  'Tomáš Netopil',
  'Lahav Shani',
  'Omer Meir Wellber',
  'Jaap van Zweden',
  'Edo de Waart',
  'David Zinman',
  'David Robertson',
  'Robert Spano',
  'Gerard Schwarz',
  'Kazushi Ono',
  'Tadaaki Otaka',
  'Long Yu',
  'Xian Zhang',

  // Period-instrument & HIP directors
  'Christopher Hogwood',
  'Trevor Pinnock',
  'Frans Brüggen',
  'Philippe Herreweghe',
  'William Christie',
  'René Jacobs',
  'Roger Norrington',
  'Ton Koopman',
  'Masaaki Suzuki',
  'Marc Minkowski',
  'Hervé Niquet',
  'Christophe Rousset',
  'Raphaël Pichon',
  'Giovanni Antonini',
  'Fabio Biondi',
  'Rinaldo Alessandrini',
  'Harry Christophers',
  'Paul McCreesh',
  'Robert King',
  'Andrew Parrott',
  'Richard Hickox',
  'Ivor Bolton',
  'Jane Glover',
  'Nicholas McGegan',
  'Helmuth Rilling',
  'Karl Richter',
  'Gustav Leonhardt',
  'Reinhard Goebel',
];

const CONDUCTOR_ALIASES: readonly string[] = [
  'Stanislaw Skrowaczewski',
  'Karl Boehm',
  'Wilhelm Furtwaengler',
  'Yevgeny Mravinsky',
  'Yevgeny Svetlanov',
  'Kyrill Kondrashin',
  'Valeri Gergiev',
  'Gennadi Rozhdestvensky',
  'Gennadiy Rozhdestvensky',
  'Semion Bychkov',
  'Rafael Kubelik',
  'Vaclav Neumann',
  'Vaclav Talich',
  'Karel Ancerl',
  'Istvan Kertesz',
  'Christoph von Dohnanyi',
  'Guenter Wand',
  'Gunter Wand',
  'Andre Cluytens',
  'Georges Pretre',
  'Andre Previn',
  'Franz Welser Most',
  'Franz Welser-Moest',
  'Osmo Vanska',
  'Susanna Malkki',
  'Klaus Makela',
  'Paavo Jarvi',
  'Neeme Jarvi',
  'Kristjan Jarvi',
  'Ivan Fischer',
  'Adam Fischer',
  'Francois Xavier Roth',
  'Yannick Nezet Seguin',
  'Jiri Belohlavek',
  'Jakub Hrusa',
  'Mirga Grazinyte Tyla',
  'Emmanuelle Haim',
  'Rene Jacobs',
  'Raphael Pichon',
  'Frans Bruggen',
  'Herve Niquet',
  'Ataulfo Argenta',
  'Rafael Fruhbeck de Burgos',
  'Jesus Lopez Cobos',
  'Peter Eotvos',
  'Zoltan Kocsis',
  'Karajan',
  'Furtwangler',
  'Furtwaengler',
  'Toscanini',
  'Klemperer',
  'Mravinsky',
  'Celibidache',
];

const HONORIFIC_PREFIX_RE = /^(?:sir|dame|maestro|dr\.?)\s+/i;
const LIFESPAN_STRIP_RE = /\s*(?:\([^)]*\d{3,4}[^)]*\)|\[[^\]]*\d{3,4}[^\]]*\])/g;
const PAREN_CONDUCTOR_ROLE_RE =
  /\s*\(([^()]*\b(?:cond\.?|conductor|dir\.?|director|direction|leiters?|leitung|chef)\b[^()]*)\)\s*$/i;
const TRAILING_CONDUCTOR_SUFFIX_RE =
  /(?:,\s*|\s+[-–—]\s+|\s+)(?:cond\.|conductor|dir\.|director|direction|leitung)\s*$/i;
const LEADING_CONDUCTOR_PREFIX_RE =
  /^(?:cond\.|conductor|dir\.|director|direction|conducted\s+by|directed\s+by)\s*[:\-–—]?\s+/i;

const knownConductorKeys = new Set<string>();

function addConductorKey(raw: string): void {
  const norm = normalizeLookupText(raw);
  if (norm) knownConductorKeys.add(norm);
}

function initConductorIndex(): void {
  for (let i = 0; i < KNOWN_CONDUCTORS.length; i++) {
    addConductorKey(KNOWN_CONDUCTORS[i]);
  }
  for (let i = 0; i < CONDUCTOR_ALIASES.length; i++) {
    addConductorKey(CONDUCTOR_ALIASES[i]);
  }
}

initConductorIndex();

function stripHonorificsAndDates(raw: string): string {
  return raw.replace(LIFESPAN_STRIP_RE, '').trim().replace(HONORIFIC_PREFIX_RE, '').trim();
}

/**
 * Returns the number of canonical conductors in the curated static dictionary.
 */
export function getKnownConductorCount(): number {
  return KNOWN_CONDUCTORS.length;
}

/**
 * Checks whether a performer name matches the curated classical conductors dictionary,
 * tolerating accents, honorifics (`Sir`, `Dame`, `Maestro`), and `"Last, First"` ordering.
 */
export function isKnownConductor(rawName: string): boolean {
  const cleaned = stripHonorificsAndDates(rawName);
  if (!cleaned) return false;

  const direct = normalizeLookupText(cleaned);
  if (direct && knownConductorKeys.has(direct)) {
    return true;
  }

  // Support "Last, First" format (e.g. "Järvi, Paavo" or "Karajan, Herbert von")
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx > 0 && cleaned.indexOf(',', commaIdx + 1) === -1) {
    const last = cleaned.slice(0, commaIdx).trim();
    const first = cleaned.slice(commaIdx + 1).trim();
    if (last && first) {
      const inverted = normalizeLookupText(stripHonorificsAndDates(`${first} ${last}`));
      if (inverted && knownConductorKeys.has(inverted)) {
        return true;
      }
    }
  }

  return false;
}

export interface ConductorHintResult {
  isConductor: boolean;
  cleanName: string;
  hasExplicitRole: boolean;
}

/**
 * Detects conductor hints from role annotations (`(cond.)`, `(conductor)`, `(dir.)`),
 * trailing/leading abbreviations (`cond. Name`, `Name, cond.`, `dir. Name`), or
 * membership in the curated static classical conductor dictionary.
 */
export function parseConductorHint(token: string): ConductorHintResult {
  const trimmed = token.trim();
  if (!trimmed) {
    return { isConductor: false, cleanName: '', hasExplicitRole: false };
  }

  // 1. Parenthetical role annotation: "Paavo Järvi (cond.)" / "Gustavo Dudamel (conductor)"
  const parenMatch = trimmed.match(PAREN_CONDUCTOR_ROLE_RE);
  if (parenMatch && parenMatch.index !== undefined) {
    const withoutRole = trimmed.slice(0, parenMatch.index).trim();
    if (withoutRole) {
      return { isConductor: true, cleanName: withoutRole, hasExplicitRole: true };
    }
  }

  // 2. Leading conductor label: "cond. Herbert von Karajan" / "Conductor: Paavo Järvi" / "dir. Dudamel"
  if (LEADING_CONDUCTOR_PREFIX_RE.test(trimmed)) {
    const withoutPrefix = trimmed.replace(LEADING_CONDUCTOR_PREFIX_RE, '').trim();
    if (withoutPrefix) {
      return { isConductor: true, cleanName: withoutPrefix, hasExplicitRole: true };
    }
  }

  // 3. Trailing conductor label: "Paavo Järvi, cond." / "Gustavo Dudamel, dir." / "Paavo Järvi, conductor"
  if (TRAILING_CONDUCTOR_SUFFIX_RE.test(trimmed)) {
    const withoutSuffix = trimmed.replace(TRAILING_CONDUCTOR_SUFFIX_RE, '').trim();
    if (withoutSuffix) {
      return { isConductor: true, cleanName: withoutSuffix, hasExplicitRole: true };
    }
  }

  // 4. Static curated conductor dictionary lookup
  if (isKnownConductor(trimmed)) {
    return { isConductor: true, cleanName: trimmed, hasExplicitRole: false };
  }

  return { isConductor: false, cleanName: trimmed, hasExplicitRole: false };
}
