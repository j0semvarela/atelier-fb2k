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
