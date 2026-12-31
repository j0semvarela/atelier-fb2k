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
