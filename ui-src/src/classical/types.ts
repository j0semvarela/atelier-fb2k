import type { Track } from '@/types/models';

export type LibraryMode = 'standard' | 'classical';

export type PartitionPriority = 'folder-first' | 'metadata-first';

export interface ClassicalPartitionConfig {
  folderRoots: string[];
  classicalGenres: string[];
  priority: PartitionPriority;
  excludedFolders: string[];
  excludedGenres: string[];
}

export const DEFAULT_CLASSICAL_GENRES: readonly string[] = [
  'Classical',
  'Baroque',
  'Romantic',
  'Chamber',
  'Opera',
  'Orchestral',
  'Choral',
  'Symphonic',
  'Early Music',
  'Renaissance',
  'Medieval',
  'Contemporary Classical',
  'Solo Instrumental',
];

export const DEFAULT_CLASSICAL_PARTITION_CONFIG: ClassicalPartitionConfig = {
  folderRoots: [],
  classicalGenres: [...DEFAULT_CLASSICAL_GENRES],
  priority: 'folder-first',
  excludedFolders: [],
  excludedGenres: [],
};

export interface ClassicalRawTags {
  composer?: string;
  work?: string;
  contentGroup?: string;
  grouping?: string;
  movementName?: string;
  movement?: string;
  catalogNumber?: string;
  conductor?: string;
  orchestra?: string;
  ensemble?: string;
  performer?: string;
  period?: string;
  style?: string;
  form?: string;
  atelierMode?: string;
  discSubtitle?: string;
  bitDepth?: number | null;
  encoding?: string;
}

export type PartitionReason =
  | 'explicit-tag-exclude'
  | 'excluded-folder'
  | 'explicit-tag-classical'
  | 'folder-root'
  | 'excluded-genre'
  | 'classical-genre'
  | 'default-standard';

export interface PartitionDecision {
  mode: LibraryMode;
  reason: PartitionReason;
}

export interface PartitionLibraryResult {
  classicalTracks: Track[];
  standardTracks: Track[];
  decisions: Map<string, PartitionDecision>;
}

export type KnownClassicalPeriod =
  | 'medieval'
  | 'renaissance'
  | 'baroque'
  | 'classical'
  | 'romantic'
  | '20th-century'
  | 'contemporary';

export type ClassicalPeriod = KnownClassicalPeriod | 'unknown';

export type ClassicalForm =
  | 'symphony'
  | 'concerto'
  | 'sonata'
  | 'quartet'
  | 'chamber'
  | 'opera'
  | 'choral'
  | 'solo'
  | 'suite'
  | 'other';

export interface ComposerEntry {
  id: string;
  canonicalName: string;
  sortName: string;
  aliases: readonly string[];
  birthYear: number;
  deathYear: number | null;
  period: KnownClassicalPeriod;
  nationality: string;
}

export interface NormalizedClassicalTrack {
  track: Track;
  trackKey: string;
  composerId: string;
  composerName: string;
  composerSortName: string;
  composerBirthYear: number | null;
  composerDeathYear: number | null;
  composerLifespan: string;
  composerAliases: string[];
  composerInferred: boolean;
  period: ClassicalPeriod;
  nationality: string;
  workKey: string;
  workTitle: string;
  workInferred: boolean;
  movementTitle: string;
  movementIndex: number | null;
  arrangementNote?: string;
  editorialNote?: string;
  catalogNumber: string;
  catalogNormalized: string;
  form: ClassicalForm;
  conductors: string[];
  ensembles: string[];
  soloists: string[];
  discNumber: number;
  trackNumber: number;
  discSubtitle: string;
  year: string;
  bitDepth: number | null;
  encoding: string;
}

export type ClassicalPerformerRole = 'conductor' | 'ensemble' | 'soloist';

export interface ClassicalMovementEntry {
  track: NormalizedClassicalTrack;
  trackKey: string;
  movementTitle: string;
  movementIndex: number | null;
  movementPosition: number;
  movementTotal: number;
  discNumber: number;
  trackNumber: number;
  duration: number;
}

export interface ClassicalRecordingEntry {
  id: string;
  workKey: string;
  workTitle: string;
  composerId: string;
  composerName: string;
  catalogNumber: string;
  form: ClassicalForm;
  period: ClassicalPeriod;
  albumId: string;
  albumTitle: string;
  albumDir: string;
  year: string;
  yearNum: number;
  conductors: string[];
  ensembles: string[];
  soloists: string[];
  totalDuration: number;
  codecSummary: string;
  maxSampleRate: number;
  bitDepth: number | null;
  isLossless: boolean;
  isHiRes: boolean;
  isDsd: boolean;
  coverTrackPath: string;
  coverTrackSubsong: number;
  movements: ClassicalMovementEntry[];
  trackCount: number;
  discNumber: number;
  isRecent: boolean;
}

export interface ClassicalWorkEntry {
  workKey: string;
  title: string;
  composerId: string;
  composerName: string;
  catalogNumber: string;
  catalogNormalized: string;
  form: ClassicalForm;
  period: ClassicalPeriod;
  recordings: ClassicalRecordingEntry[];
  recordingCount: number;
  trackCount: number;
}

export interface ClassicalComposerEntry {
  id: string;
  name: string;
  sortName: string;
  birthYear: number | null;
  deathYear: number | null;
  lifespan: string;
  period: ClassicalPeriod;
  nationality: string;
  aliases: string[];
  workIds: string[];
  workCount: number;
  recordingCount: number;
  trackCount: number;
}

export interface ClassicalPerformerEntry {
  id: string;
  name: string;
  role: ClassicalPerformerRole;
  instrumentLabel: string;
  recordingIds: string[];
  recordingCount: number;
  workCount: number;
  trackCount: number;
}

export interface ClassicalPerformersIndex {
  conductors: Map<string, ClassicalPerformerEntry>;
  ensembles: Map<string, ClassicalPerformerEntry>;
  soloists: Map<string, ClassicalPerformerEntry>;
}

export interface ClassicalTrackLookupEntry {
  track: NormalizedClassicalTrack;
  workKey: string;
  recordingId: string;
  movementPosition: number;
  movementTotal: number;
}

export interface ClassicalAlbumDisc {
  discNumber: number;
  subtitle: string;
  tracks: NormalizedClassicalTrack[];
  totalDuration: number;
  trackCount: number;
}

export interface ClassicalAlbumEntry {
  id: string;
  title: string;
  albumArtist: string;
  albumDir: string;
  year: string;
  yearNum: number;
  coverTrackPath: string;
  coverTrackSubsong: number;
  discs: ClassicalAlbumDisc[];
  discCount: number;
  isBoxSet: boolean;
  collapseDiscsByDefault: boolean;
  tracks: NormalizedClassicalTrack[];
  trackCount: number;
  totalDuration: number;
  codecSummary: string;
  maxSampleRate: number;
  bitDepth: number | null;
  isLossless: boolean;
  isHiRes: boolean;
  isDsd: boolean;
  composerIds: string[];
  composerNames: string[];
  workKeys: string[];
  recordingIds: string[];
  conductors: string[];
  ensembles: string[];
  soloists: string[];
}

export interface ClassicalLibraryIndex {
  byComposer: Map<string, ClassicalComposerEntry>;
  byWork: Map<string, ClassicalWorkEntry>;
  recordingsById: Map<string, ClassicalRecordingEntry>;
  byTrackKey: Map<string, ClassicalTrackLookupEntry>;
  performers: ClassicalPerformersIndex;
  byPeriod: Map<ClassicalPeriod, string[]>;
  byForm: Map<ClassicalForm, string[]>;
  albums: ClassicalAlbumEntry[];
  albumsById: Map<string, ClassicalAlbumEntry>;
  recentRecordings: ClassicalRecordingEntry[];
  trackCount: number;
  workCount: number;
  composerCount: number;
  recordingCount: number;
}

export interface BuildClassicalIndexOptions {
  recentTrackKeys?: ReadonlySet<string>;
  recentLimit?: number;
}

export interface ClassicalSearchOptions {
  limit?: number;
}

export interface ClassicalSearchResult {
  query: string;
  composers: ClassicalComposerEntry[];
  works: ClassicalWorkEntry[];
  recordings: ClassicalRecordingEntry[];
  performers: ClassicalPerformerEntry[];
  albums: ClassicalAlbumEntry[];
  totalMatches: number;
}
