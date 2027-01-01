import { normalizeLookupText } from './composerDictionary';
import type { ClassicalPerformerRole } from './types';

/**
 * Curated static dictionary of recognized classical orchestra conductors (248 entries)
 * used to classify conductors accurately when they appear in `ARTIST` without an explicit
 * `CONDUCTOR` tag.
 */
export const KNOWN_CONDUCTORS: readonly string[] = [
  // Required & major modern / contemporary conductors
  'Andrés Orozco-Estrada',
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
  'Ferdinand Leitner',
  'Joseph Keilberth',
  'Lovro von Matačić',
  'Jascha Horenstein',
  'Hermann Scherchen',
  'Hans Rosbaud',
  'Ernest Bour',
  'Paul Sacher',
  'Eliahu Inbal',
  'Stanisław Wisłocki',
  'Dmitri Kitayenko',
  'Vassily Sinaisky',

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
  'Mikko Franck',
  'Ádám Fischer',
  'Zoltán Kocsis',
  'Péter Eötvös',
  'Gábor Takács-Nagy',
  'Marek Janowski',
  'Ingo Metzmacher',
  'Thomas Hengelbrock',
  'Christoph Eschenbach',
  'Semyon Bychkov',
  'Vladimir Jurowski',
  'Michail Jurowski',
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
  'Joana Mallwitz',
  'Alondra de la Parra',
  'Gemma New',
  'Keri-Lynn Wilson',
  'Jakub Hrůša',
  'Jiří Bělohlávek',
  'Tomáš Netopil',
  'Lahav Shani',
  'Omer Meir Wellber',
  'Ilan Volkov',
  'Jaap van Zweden',
  'Edo de Waart',
  'David Zinman',
  'David Robertson',
  'Robert Spano',
  'Gerard Schwarz',
  'Giancarlo Guerrero',
  'Kazushi Ono',
  'Tadaaki Otaka',
  'Kazuki Yamada',
  'Jun Märkl',
  'Long Yu',
  'Xian Zhang',
  'Alain Altinoglu',
  'Philippe Jordan',
  'Pietari Inkinen',
  'Cristian Măcelaru',
  'Stéphane Denève',
  'Ludovic Morlot',
  'Bertrand de Billy',
  'Krzysztof Urbański',
  'Jacek Kaspszyk',
  'Thomas Søndergård',
  'Jonathan Nott',
  'Sylvain Cambreling',
  'Fabien Gabel',
  'Lionel Bringuier',
  'John Wilson',
  'Andrew Manze',
  'Ryan Bancroft',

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
  'Sigiswald Kuijken',
  'Richard Egarr',
  'Lars Ulrik Mortensen',
  'Jean-Claude Malgoire',
];

const CONDUCTOR_ALIASES: readonly string[] = [
  'Andres Orozco-Estrada',
  'Andres Orozco Estrada',
  'Orozco-Estrada',
  'Stanislaw Skrowaczewski',
  'Stanislaw Wislocki',
  'Karl Boehm',
  'Wilhelm Furtwaengler',
  'Yevgeny Mravinsky',
  'Yevgeny Svetlanov',
  'Kyrill Kondrashin',
  'Valeri Gergiev',
  'Gennadi Rozhdestvensky',
  'Gennadiy Rozhdestvensky',
  'Mikhail Jurowski',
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
  'Gabor Takacs-Nagy',
  'Francois Xavier Roth',
  'Yannick Nezet Seguin',
  'Jiri Belohlavek',
  'Jakub Hrusa',
  'Tomas Netopil',
  'Mirga Grazinyte Tyla',
  'Emmanuelle Haim',
  'Rene Jacobs',
  'Raphael Pichon',
  'Frans Bruggen',
  'Herve Niquet',
  'Ataulfo Argenta',
  'Rafael Fruhbeck de Burgos',
  'Jesus Lopez Cobos',
  'Jesus Lopez-Cobos',
  'Peter Eotvos',
  'Zoltan Kocsis',
  'Cristian Macelaru',
  'Stephane Deneve',
  'Krzysztof Urbanski',
  'Thomas Sondergard',
  'Lovro von Matacic',
  'Jun Markl',
  'Karajan',
  'Furtwangler',
  'Furtwaengler',
  'Toscanini',
  'Klemperer',
  'Mravinsky',
  'Celibidache',
];

/**
 * Curated static dictionary (235 entries) mapping recognized classical soloists
 * to their primary instrument or vocal fach.
 */
export const KNOWN_SOLOIST_INSTRUMENTS: Readonly<Record<string, string>> = {
  // Violinists
  'Hilary Hahn': 'Violin',
  'María Dueñas': 'Violin',
  'Maria Duenas': 'Violin',
  'Maxim Vengerov': 'Violin',
  'Jascha Heifetz': 'Violin',
  'Itzhak Perlman': 'Violin',
  'Anne-Sophie Mutter': 'Violin',
  'David Oistrakh': 'Violin',
  'Igor Oistrakh': 'Violin',
  'Janine Jansen': 'Violin',
  'Augustin Hadelich': 'Violin',
  'Joshua Bell': 'Violin',
  'Leonidas Kavakos': 'Violin',
  'Gil Shaham': 'Violin',
  'Pinchas Zukerman': 'Violin',
  'Yehudi Menuhin': 'Violin',
  'Nathan Milstein': 'Violin',
  'Henryk Szeryng': 'Violin',
  'Arthur Grumiaux': 'Violin',
  'Isaac Stern': 'Violin',
  'Fritz Kreisler': 'Violin',
  'Ginette Neveu': 'Violin',
  'Leonid Kogan': 'Violin',
  'Christian Ferras': 'Violin',
  'Gidon Kremer': 'Violin',
  'Viktoria Mullova': 'Violin',
  'Frank Peter Zimmermann': 'Violin',
  Midori: 'Violin',
  'Sarah Chang': 'Violin',
  'Julia Fischer': 'Violin',
  'Isabelle Faust': 'Violin',
  'Patricia Kopatchinskaja': 'Violin',
  'Lisa Batiashvili': 'Violin',
  'Renaud Capuçon': 'Violin',
  'Ray Chen': 'Violin',
  'James Ehnes': 'Violin',
  'Vilde Frang': 'Violin',
  'Bomsori Kim': 'Violin',
  'Christian Tetzlaff': 'Violin',
  'Nicola Benedetti': 'Violin',
  'Rachel Podger': 'Violin',
  'Alina Ibragimova': 'Violin',
  'Randall Goosby': 'Violin',

  // Pianists
  'Arthur Rubinstein': 'Piano',
  'Artur Rubinstein': 'Piano',
  'Martha Argerich': 'Piano',
  'Khatia Buniatishvili': 'Piano',
  'Vladimir Horowitz': 'Piano',
  'Sviatoslav Richter': 'Piano',
  'Glenn Gould': 'Piano',
  'Maurizio Pollini': 'Piano',
  'Krystian Zimerman': 'Piano',
  'Alfred Brendel': 'Piano',
  'Murray Perahia': 'Piano',
  'Mitsuko Uchida': 'Piano',
  'Daniil Trifonov': 'Piano',
  'Yuja Wang': 'Piano',
  'Lang Lang': 'Piano',
  'Evgeny Kissin': 'Piano',
  'Grigory Sokolov': 'Piano',
  'Itamar Golan': 'Piano',
  'Nicolas Economou': 'Piano',
  'Leif Ove Andsnes': 'Piano',
  'Víkingur Ólafsson': 'Piano',
  'Seong-Jin Cho': 'Piano',
  'Yunchan Lim': 'Piano',
  'Emil Gilels': 'Piano',
  'Claudio Arrau': 'Piano',
  'Wilhelm Kempff': 'Piano',
  'Wilhelm Backhaus': 'Piano',
  'Edwin Fischer': 'Piano',
  'Artur Schnabel': 'Piano',
  'Alfred Cortot': 'Piano',
  'Dinu Lipatti': 'Piano',
  'Arturo Benedetti Michelangeli': 'Piano',
  'Clara Haskil': 'Piano',
  'Maria João Pires': 'Piano',
  'Radu Lupu': 'Piano',
  'András Schiff': 'Piano',
  'Emanuel Ax': 'Piano',
  'Richard Goode': 'Piano',
  'Stephen Kovacevich': 'Piano',
  'Stephen Hough': 'Piano',
  'Marc-André Hamelin': 'Piano',
  'Hélène Grimaud': 'Piano',
  'Nelson Freire': 'Piano',
  'Arcadi Volodos': 'Piano',
  'Igor Levit': 'Piano',
  'Alexandre Tharaud': 'Piano',
  'Bertrand Chamayou': 'Piano',
  'Beatrice Rana': 'Piano',
  'Jan Lisiecki': 'Piano',
  'Benjamin Grosvenor': 'Piano',
  'Lucas Debargue': 'Piano',
  'Jean-Yves Thibaudet': 'Piano',
  'Yefim Bronfman': 'Piano',
  'Ivo Pogorelich': 'Piano',
  'Garrick Ohlsson': 'Piano',
  'Pierre-Laurent Aimard': 'Piano',
  'Rudolf Serkin': 'Piano',
  'Leon Fleisher': 'Piano',
  'Byron Janis': 'Piano',
  'Alexis Weissenberg': 'Piano',
  'Aldo Ciccolini': 'Piano',
  'Samson François': 'Piano',
  'Nikolai Lugansky': 'Piano',
  'Denis Matsuev': 'Piano',
  'Bruce Liu': 'Piano',

  // Cellists
  'Yo-Yo Ma': 'Cello',
  'Mstislav Rostropovich': 'Cello',
  'Jacqueline du Pré': 'Cello',
  'Gautier Capuçon': 'Cello',
  'Sheku Kanneh-Mason': 'Cello',
  'Pablo Casals': 'Cello',
  'Mischa Maisky': 'Cello',
  'Sol Gabetta': 'Cello',
  'Pierre Fournier': 'Cello',
  'János Starker': 'Cello',
  'Gregor Piatigorsky': 'Cello',
  'Emanuel Feuermann': 'Cello',
  'Paul Tortelier': 'Cello',
  'Lynn Harrell': 'Cello',
  'Heinrich Schiff': 'Cello',
  'Steven Isserlis': 'Cello',
  'Truls Mørk': 'Cello',
  'Jean-Guihen Queyras': 'Cello',
  'Alisa Weilerstein': 'Cello',
  'Johannes Moser': 'Cello',
  'Kian Soltani': 'Cello',
  'Anastasia Kobekina': 'Cello',
  'Daniil Shafran': 'Cello',
  'Natalia Gutman': 'Cello',
  'Pieter Wispelwey': 'Cello',
  'Anner Bylsma': 'Cello',

  // Violists
  'Yuri Bashmet': 'Viola',
  'Nobuko Imai': 'Viola',
  'Tabea Zimmermann': 'Viola',
  'Antoine Tamestit': 'Viola',
  'Kim Kashkashian': 'Viola',
  'William Primrose': 'Viola',
  'Lawrence Power': 'Viola',
  'Nils Mönkemeyer': 'Viola',
  'Timothy Ridout': 'Viola',

  // Flutists, Oboists & Clarinetists
  'Emmanuel Pahud': 'Flute',
  'James Galway': 'Flute',
  'Jean-Pierre Rampal': 'Flute',
  'Aurèle Nicolet': 'Flute',
  'Patrick Gallois': 'Flute',
  'Albrecht Mayer': 'Oboe',
  'Heinz Holliger': 'Oboe',
  'François Leleux': 'Oboe',
  'Sabine Meyer': 'Clarinet',
  'Sabina Meyer': 'Clarinet',
  'Martin Fröst': 'Clarinet',
  'Karl Leister': 'Clarinet',
  'Andreas Ottensamer': 'Clarinet',
  'Sharon Kam': 'Clarinet',
  'Richard Stoltzman': 'Clarinet',

  // Brass, Harp, Guitar, Organ & Harpsichord
  'Maurice André': 'Trumpet',
  'Wynton Marsalis': 'Trumpet',
  'Alison Balsom': 'Trumpet',
  'Håkan Hardenberger': 'Trumpet',
  'Sergei Nakariakov': 'Trumpet',
  'Dennis Brain': 'Horn',
  'Hermann Baumann': 'Horn',
  'Radovan Vlatković': 'Horn',
  'Stefan Dohr': 'Horn',
  'Sarah Willis': 'Horn',
  'Xavier de Maistre': 'Harp',
  'Nicanor Zabaleta': 'Harp',
  'Andrés Segovia': 'Guitar',
  'John Williams': 'Guitar',
  'Julian Bream': 'Guitar',
  'Narciso Yepes': 'Guitar',
  'Pepe Romero': 'Guitar',
  'Miloš Karadaglić': 'Guitar',
  'Pablo Sáinz-Villegas': 'Guitar',
  'Marie-Claire Alain': 'Organ',
  'Simon Preston': 'Organ',
  'Olivier Latry': 'Organ',
  'E. Power Biggs': 'Organ',
  'Wanda Landowska': 'Harpsichord',
  'Scott Ross': 'Harpsichord',
  'Mahan Esfahani': 'Harpsichord',
  'Jean Rondeau': 'Harpsichord',

  // Vocalists
  'Luciano Pavarotti': 'Tenor',
  'Plácido Domingo': 'Tenor',
  'José Carreras': 'Tenor',
  'Jonas Kaufmann': 'Tenor',
  'Fritz Wunderlich': 'Tenor',
  'Franco Corelli': 'Tenor',
  'Jussi Björling': 'Tenor',
  'Nicolai Gedda': 'Tenor',
  'Juan Diego Flórez': 'Tenor',
  'Piotr Beczała': 'Tenor',
  'Maria Callas': 'Soprano',
  'Jessye Norman': 'Soprano',
  'Joan Sutherland': 'Soprano',
  'Renata Tebaldi': 'Soprano',
  'Montserrat Caballé': 'Soprano',
  'Mirella Freni': 'Soprano',
  'Birgit Nilsson': 'Soprano',
  'Elisabeth Schwarzkopf': 'Soprano',
  'Gundula Janowitz': 'Soprano',
  'Kiri Te Kanawa': 'Soprano',
  'Renée Fleming': 'Soprano',
  'Anna Netrebko': 'Soprano',
  'Diana Damrau': 'Soprano',
  'Sonya Yoncheva': 'Soprano',
  'Kathleen Battle': 'Soprano',
  'Leontyne Price': 'Soprano',
  'Cecilia Bartoli': 'Mezzo-Soprano',
  'Elīna Garanča': 'Mezzo-Soprano',
  'Joyce DiDonato': 'Mezzo-Soprano',
  'Janet Baker': 'Mezzo-Soprano',
  'Christa Ludwig': 'Mezzo-Soprano',
  'Anne Sofie von Otter': 'Mezzo-Soprano',
  'Magdalena Kožená': 'Mezzo-Soprano',
  'Marilyn Horne': 'Mezzo-Soprano',
  'Teresa Berganza': 'Mezzo-Soprano',
  'Philippe Jaroussky': 'Countertenor',
  'Andreas Scholl': 'Countertenor',
  'Jakub Józef Orliński': 'Countertenor',
  'Dietrich Fischer-Dieskau': 'Baritone',
  'Hermann Prey': 'Baritone',
  'Thomas Hampson': 'Baritone',
  'Dmitri Hvorostovsky': 'Baritone',
  'Matthias Goerne': 'Baritone',
  'Christian Gerhaher': 'Baritone',
  'Bryn Terfel': 'Bass-Baritone',
  'Walter Berry': 'Bass-Baritone',
  'Cesare Siepi': 'Bass',
  'Nicolai Ghiaurov': 'Bass',
  'René Pape': 'Bass',
  'Martti Talvela': 'Bass',
};

const HONORIFIC_PREFIX_RE = /^(?:sir|dame|maestro|dr\.?)\s+/i;
const LIFESPAN_STRIP_RE = /\s*(?:\([^)]*\d{3,4}[^)]*\)|\[[^\]]*\d{3,4}[^\]]*\])/g;
const PAREN_CONDUCTOR_ROLE_RE =
  /\s*\(([^()]*\b(?:cond\.?|conductor|dir\.?|director|direction|leiters?|leitung|chef)\b[^()]*)\)\s*$/i;
const TRAILING_CONDUCTOR_SUFFIX_RE =
  /(?:,\s*|\s+[-–—]\s+|\s+)(?:cond\.|conductor|dir\.|director|direction|leitung)\s*$/i;
const LEADING_CONDUCTOR_PREFIX_RE =
  /^(?:cond\.|conductor|dir\.|director|direction|conducted\s+by|directed\s+by)\s*[:\-–—]?\s+/i;

const EXPLICIT_PAREN_HINT_RE = /\(([^()]+)\)\s*$/;
const EXPLICIT_COMMA_HINT_RE = /,\s*([^,]+)$/;

const STRING_QUARTET_RE = /\b(?:quartet|quartett|quatuor|cuarteto|quartetto|streichquartett)\b/i;
const NON_STRING_QUARTET_RE = /\b(?:piano|wind|brass|sax(?:ophone)?|flute|vocal|guitar)\b/i;
const CHOIR_ENSEMBLE_RE =
  /\b(?:choir|chorus|chor|ch[oœ]eur|coro|singers|cantores|schola|voces|vocal\s+ensemble|tallis\s+scholars|the\s+sixteen|chorale|singverein)\b/i;
const CHAMBER_ENSEMBLE_RE =
  /\b(?:trio|duo|quintet|quintett|quintette|quinteto|sextet|sextett|septet|octet|octett|nonet|chamber|consort|camerata|collegium|solisti|musici|virtuosi|players|baroque\s+band)\b/i;

const EXPLICIT_INSTRUMENT_RULES: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'Mezzo-Soprano', re: /\b(?:mezzo[-\s]?soprano|mezzo)\b/i },
  { label: 'Bass-Baritone', re: /\bbass[-\s]?baritone\b/i },
  { label: 'Countertenor', re: /\b(?:counter[-\s]?tenor|haute[-\s]?contre|contratenor)\b/i },
  { label: 'Soprano', re: /\bsoprano\b/i },
  { label: 'Contralto', re: /\b(?:contralto|alto)\b/i },
  { label: 'Tenor', re: /\b(?:tenor|ténor|tenore)\b/i },
  { label: 'Baritone', re: /\b(?:baritone|baryton|baritono|barítono)\b/i },
  { label: 'Double Bass', re: /\b(?:double\s+bass|contrabass|kontrabass|contrebasse)\b/i },
  { label: 'Bass', re: /\b(?:bass|basse|basso|bajo)\b/i },
  { label: 'Cello', re: /\b(?:violoncello|cello|violoncelle|violonchelo)\b/i },
  { label: 'Violin', re: /\b(?:violin|violon|violino|violín|violine|geige)\b/i },
  { label: 'Viola', re: /\b(?:viola|bratsche)\b/i },
  { label: 'Harpsichord', re: /\b(?:harpsichord|cembalo|clavecin|clavecín)\b/i },
  { label: 'Piano', re: /\b(?:piano|klavier|pianoforte|fortepiano)\b/i },
  { label: 'Flute', re: /\b(?:flute|fl[oö]te|fl[uû]te|flauta)\b/i },
  { label: 'Clarinet', re: /\b(?:clarinet|klarinette|clarinette|clarinete)\b/i },
  { label: 'Oboe', re: /\b(?:oboe|hautbois)\b/i },
  { label: 'Bassoon', re: /\b(?:bassoon|fagott|basson|fagot)\b/i },
  { label: 'Trumpet', re: /\b(?:trumpet|trompete|trompette|trompeta)\b/i },
  { label: 'Horn', re: /\b(?:french\s+horn|waldhorn|horn|corno)\b/i },
  { label: 'Trombone', re: /\b(?:trombone|posaune|trombón)\b/i },
  { label: 'Harp', re: /\b(?:harp|harfe|harpe|arpa)\b/i },
  { label: 'Organ', re: /\b(?:organ|orgel|orgue|[oó]rgano)\b/i },
  { label: 'Guitar', re: /\b(?:guitar|gitarre|guitare|guitarra)\b/i },
  { label: 'Lute', re: /\b(?:lute|laute|luth|laúd)\b/i },
  { label: 'Percussion', re: /\b(?:percussion|timpani|marimba)\b/i },
  { label: 'Voice', re: /\b(?:voice|vocals?|singer|gesang|chant)\b/i },
];

const CONTEXT_WORK_INSTRUMENT_RULES: ReadonlyArray<{ label: string; re: RegExp }> = [
  {
    label: 'Cello',
    re: /\b(?:violoncello|cello|cellokonzert|cellosonate|violoncelle|violonchelo)\b/i,
  },
  {
    label: 'Violin',
    re: /\b(?:violin|violinkonzert|violinsonate|violon|violino|violín|violine)\b/i,
  },
  {
    label: 'Piano',
    re: /\b(?:piano|klavier|klavierkonzert|klaviersonate|pianoforte|fortepiano)\b/i,
  },
  { label: 'Viola', re: /\b(?:viola|bratsche)\b/i },
  { label: 'Flute', re: /\b(?:flute|fl[oö]te|fl[oö]tenkonzert|fl[uû]te|flauta)\b/i },
  { label: 'Clarinet', re: /\b(?:clarinet|klarinette|clarinette|clarinete)\b/i },
  { label: 'Oboe', re: /\b(?:oboe|hautbois)\b/i },
  { label: 'Bassoon', re: /\b(?:bassoon|fagott|basson|fagot)\b/i },
  { label: 'Trumpet', re: /\b(?:trumpet|trompete|trompette|trompeta)\b/i },
  { label: 'Horn', re: /\b(?:french\s+horn|waldhorn|hornkonzert|horn|corno)\b/i },
  { label: 'Harp', re: /\b(?:harp|harfe|harpe|arpa)\b/i },
  { label: 'Organ', re: /\b(?:organ|orgel|orgelsonate|orgue|[oó]rgano)\b/i },
  { label: 'Guitar', re: /\b(?:guitar|gitarre|guitare|guitarra)\b/i },
  { label: 'Harpsichord', re: /\b(?:harpsichord|cembalo|clavecin|clavecín)\b/i },
];

const knownConductorKeys = new Set<string>();
const soloistInstrumentByKey = new Map<string, string>();

function addConductorKey(raw: string): void {
  const norm = normalizeLookupText(raw);
  if (norm) knownConductorKeys.add(norm);
}

function initPerformerIndices(): void {
  for (let i = 0; i < KNOWN_CONDUCTORS.length; i++) {
    addConductorKey(KNOWN_CONDUCTORS[i]);
  }
  for (let i = 0; i < CONDUCTOR_ALIASES.length; i++) {
    addConductorKey(CONDUCTOR_ALIASES[i]);
  }
  for (const [soloistName, instrument] of Object.entries(KNOWN_SOLOIST_INSTRUMENTS)) {
    const norm = normalizeLookupText(soloistName);
    if (norm && !soloistInstrumentByKey.has(norm)) {
      soloistInstrumentByKey.set(norm, instrument);
    }
  }
}

initPerformerIndices();

function stripHonorificsAndDates(raw: string): string {
  return raw.replace(LIFESPAN_STRIP_RE, '').trim().replace(HONORIFIC_PREFIX_RE, '').trim();
}

function matchExplicitInstrument(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const parenMatch = trimmed.match(EXPLICIT_PAREN_HINT_RE);
  if (parenMatch) {
    const roleText = parenMatch[1];
    for (let i = 0; i < EXPLICIT_INSTRUMENT_RULES.length; i++) {
      if (EXPLICIT_INSTRUMENT_RULES[i].re.test(roleText)) {
        return EXPLICIT_INSTRUMENT_RULES[i].label;
      }
    }
  }

  const commaMatch = trimmed.match(EXPLICIT_COMMA_HINT_RE);
  if (commaMatch) {
    const trailing = commaMatch[1].trim();
    if (trailing.split(/\s+/).length <= 3) {
      for (let i = 0; i < EXPLICIT_INSTRUMENT_RULES.length; i++) {
        if (EXPLICIT_INSTRUMENT_RULES[i].re.test(trailing)) {
          return EXPLICIT_INSTRUMENT_RULES[i].label;
        }
      }
    }
  }

  return null;
}

function lookupCuratedSoloistInstrument(rawName: string): string | null {
  const withoutParen = rawName.replace(EXPLICIT_PAREN_HINT_RE, '').trim();
  const cleaned = stripHonorificsAndDates(withoutParen);
  if (!cleaned) return null;

  const direct = normalizeLookupText(cleaned);
  if (direct) {
    const hit = soloistInstrumentByKey.get(direct);
    if (hit) return hit;
  }

  const commaIdx = cleaned.indexOf(',');
  if (commaIdx > 0 && cleaned.indexOf(',', commaIdx + 1) === -1) {
    const last = cleaned.slice(0, commaIdx).trim();
    const first = cleaned.slice(commaIdx + 1).trim();
    if (last && first) {
      const inverted = normalizeLookupText(stripHonorificsAndDates(`${first} ${last}`));
      if (inverted) {
        const hit = soloistInstrumentByKey.get(inverted);
        if (hit) return hit;
      }
    }
  }

  return null;
}

function inferInstrumentFromWorkTitles(workTitles?: readonly string[]): string | null {
  if (!workTitles || workTitles.length === 0) return null;

  const counts = new Map<string, number>();
  let matchedWorks = 0;

  for (let i = 0; i < workTitles.length; i++) {
    const title = workTitles[i];
    if (!title) continue;
    const matched = new Set<string>();
    for (let r = 0; r < CONTEXT_WORK_INSTRUMENT_RULES.length; r++) {
      if (CONTEXT_WORK_INSTRUMENT_RULES[r].re.test(title)) {
        matched.add(CONTEXT_WORK_INSTRUMENT_RULES[r].label);
      }
    }
    if (matched.size === 1) {
      const [only] = matched;
      counts.set(only, (counts.get(only) ?? 0) + 1);
      matchedWorks++;
    }
  }

  if (matchedWorks === 0 || counts.size === 0) return null;

  let bestLabel = '';
  let bestCount = 0;
  let secondCount = 0;

  for (const [label, count] of counts.entries()) {
    if (count > bestCount) {
      secondCount = bestCount;
      bestCount = count;
      bestLabel = label;
    } else if (count > secondCount) {
      secondCount = count;
    }
  }

  if (bestCount > secondCount && bestCount * 2 >= matchedWorks) {
    return bestLabel;
  }

  return null;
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

/**
 * Resolves a human-readable instrument or ensemble label for a classical performer.
 * Priority for soloists: explicit parenthetical/comma tag hint -> curated soloist dictionary ->
 * contextual inference from `contextWorkTitles` -> `'Soloist'` fallback.
 */
export function resolvePerformerInstrument(
  name: string,
  role: ClassicalPerformerRole,
  contextWorkTitles?: readonly string[],
  rawTagHint?: string,
): string {
  if (role === 'conductor') {
    return 'Conductor';
  }

  if (role === 'ensemble') {
    const sample = `${name} ${rawTagHint ?? ''}`.trim();
    if (STRING_QUARTET_RE.test(sample)) {
      return NON_STRING_QUARTET_RE.test(sample) ? 'Chamber Ensemble' : 'String Quartet';
    }
    if (CHOIR_ENSEMBLE_RE.test(sample)) {
      return 'Choir';
    }
    if (CHAMBER_ENSEMBLE_RE.test(sample)) {
      return 'Chamber Ensemble';
    }
    return 'Orchestra / Ensemble';
  }

  // role === 'soloist'
  const fromHint = matchExplicitInstrument(rawTagHint) ?? matchExplicitInstrument(name);
  if (fromHint) return fromHint;

  const fromDict = lookupCuratedSoloistInstrument(name);
  if (fromDict) return fromDict;

  const fromContext = inferInstrumentFromWorkTitles(contextWorkTitles);
  if (fromContext) return fromContext;

  return 'Soloist';
}
