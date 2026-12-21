import type {
  Track,
  PlaylistInfo,
  ConfigOutputDevice,
  OutputGetDevicesSuccess,
  OutputGetEntriesSuccess,
  QueueItem,
  PlaybackOrder,
} from 'foo-webview-sdk';

export type HostOutputEntry = OutputGetEntriesSuccess['entries'][number];
export type HostOutputDevice = OutputGetDevicesSuccess['devices'][number];

export type ViewTab = 'library' | 'playlists' | 'now-playing';

export type AlbumSortMode = 'album-asc' | 'artist-asc' | 'year-desc' | 'year-asc';

export type SidebarMode = 'artists' | 'albums' | 'genres' | 'audio';

export interface SidebarFilter {
  type:
    'artist' | 'genre' | 'quality' | 'samplerate' | 'codec' | 'editions' | 'recent' | 'favorites';
  value: string;
  label: string;
}

export interface AlbumGroup {
  id: string;
  albumId?: string;
  title: string;
  artist: string;
  year: string;
  yearNum: number;
  genre: string;
  coverTrackPath: string;
  coverTrackSubsong: number;
  tracks: Track[];
  trackCount: number;
  discCount: number;
  totalDuration: number;
  codecSummary: string;
  maxSampleRate: number;
  minSampleRate?: number;
  bitDepth: number | null;
  isLossless: boolean;
  isMixedQuality?: boolean;
  hasMixedSampleRates?: boolean;
  isHiRes: boolean;
  isDsd: boolean;
  editionLabel?: string;
  editionFolderHint?: string;
  logicalAlbumId?: string;
  searchBlob: string;
}

export interface TrackTechBadge {
  codec: string;
  bitDepth: number | null;
  sampleRate: number;
  bitrate: number;
  channels: number;
  encoding: string;
  profile: string;
}

export interface DynamicPalette {
  accent: string;
  accentBright: string;
  accentRgb: string;
  /* Monochromatic cover-tinted canvas stops */
  canvasTop: string;
  canvasMid: string;
  canvasBottom: string;
  glow1: string;
  glow2: string;
  glow3: string;
  surfaceTint: string;
}

export interface AlbumExtraMeta {
  explicitByPath: Record<string, boolean>;
  bitDepthByPath: Record<string, number | null>;
  encodingByPath: Record<string, string>;
  ratingByPath: Record<string, number>;
  releaseDateFormatted: string;
  copyrightLine: string;
  dynamicRange: string;
  albumGain: string;
  composerLine: string;
  catalogNumber: string;
}

export interface VolumeSnapshot {
  volume: number;
  volumeDb: number;
  isMuted: boolean;
}

export interface PlaybackSnapshot {
  state: 'playing' | 'paused' | 'stopped';
  track: Track | null;
  position: number;
  duration: number;
  volume: number;
  volumeDb: number;
  isMuted: boolean;
  order: PlaybackOrder;
  stopAfterCurrent: boolean;
  tech: TrackTechBadge | null;
}

export type { Track, PlaylistInfo, ConfigOutputDevice, QueueItem, PlaybackOrder };
