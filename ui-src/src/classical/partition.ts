import type { Track } from '@/types/models';
import { trackKey } from '@/utils/format';
import type {
  ClassicalPartitionConfig,
  ClassicalRawTags,
  PartitionDecision,
  PartitionLibraryResult,
} from './types';

const GENRE_SPLIT_RE = /[;,/|]+/;
const EXPLICIT_EXCLUDE_MODES = new Set(['standard', 'exclude', 'none']);

function safeDecodePercent(value: string): string {
  if (!value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value.replace(/(?:%[0-9a-fA-F]{2})+/g, (seq) => {
      try {
        return decodeURIComponent(seq);
      } catch {
        return seq;
      }
    });
  }
}

/**
 * Normalizes Windows / file:// / UNC paths to a canonical lowercase `/`-separated form
 * suitable for case-insensitive segment-safe prefix matching.
 */
export function normalizeWindowsPath(rawPath: string): string {
  if (!rawPath) return '';
  let value = rawPath.trim();
  if (!value) return '';

  let isUnc = false;

  if (/^file:\/\//i.test(value)) {
    const afterScheme = value.replace(/^file:\/\//i, '');
    if (/^localhost\//i.test(afterScheme)) {
      value = afterScheme.replace(/^localhost/i, '');
    } else if (/^\/+[a-zA-Z]:/.test(afterScheme)) {
      value = afterScheme.replace(/^\/+/, '');
    } else if (/^[a-zA-Z]:/.test(afterScheme)) {
      value = afterScheme;
    } else if (afterScheme.startsWith('/')) {
      value = afterScheme;
    } else {
      // file://server/share/... UNC URI form
      isUnc = true;
      value = `//${afterScheme}`;
    }
    value = safeDecodePercent(value);
  } else {
    value = safeDecodePercent(value);
  }

  value = value.replace(/\\/g, '/');

  if (!isUnc && /^\/\/+/.test(value) && !/^\/\/+[a-zA-Z]:/.test(value)) {
    isUnc = true;
  }

  // Strip accidental leading slash before Windows drive letter (e.g. /C:/Music)
  if (/^\/+[a-zA-Z]:/.test(value)) {
    value = value.replace(/^\/+/, '');
  }

  // Collapse repeated slashes
  value = value.replace(/\/+/g, '/');

  if (isUnc) {
    value = `/${value}`;
  }

  // Remove trailing slash unless it is a Windows drive root (e.g. c:/) or POSIX root (/)
  if (value.length > 1 && value.endsWith('/') && !/^[a-zA-Z]:\/$/.test(value)) {
    value = value.replace(/\/+$/, '');
  }

  // Normalize bare drive letter (e.g. "C:") to "c:/" so it matches "C:\"
  if (/^[a-zA-Z]:$/.test(value)) {
    value = `${value}/`;
  }

  return value.normalize('NFC').toLowerCase();
}

function isNormalizedPathInsideRoot(normTrack: string, normRoot: string): boolean {
  if (!normTrack || !normRoot) return false;
  if (normTrack === normRoot) return true;
  if (normRoot.endsWith('/')) {
    return normTrack.startsWith(normRoot);
  }
  return normTrack.startsWith(`${normRoot}/`);
}

/**
 * Checks whether `trackPath` is located inside `rootPath` with strict segment boundary
 * matching so `C:\Music\Classical` never matches `C:\Music\ClassicalRock\track.flac`.
 */
export function isPathInsideRoot(trackPath: string, rootPath: string): boolean {
  const normTrack = normalizeWindowsPath(trackPath);
  const normRoot = normalizeWindowsPath(rootPath);
  return isNormalizedPathInsideRoot(normTrack, normRoot);
}

function splitGenres(rawGenre: string | undefined): string[] {
  if (!rawGenre) return [];
  const parts = rawGenre.split(GENRE_SPLIT_RE);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const token = parts[i].trim().normalize('NFC').toLowerCase();
    if (token) out.push(token);
  }
  return out;
}

interface CompiledPartitionConfig {
  priority: ClassicalPartitionConfig['priority'];
  folderRoots: string[];
  excludedFolders: string[];
  classicalGenres: Set<string>;
  excludedGenres: Set<string>;
}

function compilePartitionConfig(config: ClassicalPartitionConfig): CompiledPartitionConfig {
  const folderRoots: string[] = [];
  for (let i = 0; i < config.folderRoots.length; i++) {
    const norm = normalizeWindowsPath(config.folderRoots[i]);
    if (norm) folderRoots.push(norm);
  }

  const excludedFolders: string[] = [];
  for (let i = 0; i < config.excludedFolders.length; i++) {
    const norm = normalizeWindowsPath(config.excludedFolders[i]);
    if (norm) excludedFolders.push(norm);
  }

  const classicalGenres = new Set<string>();
  for (let i = 0; i < config.classicalGenres.length; i++) {
    const tokens = splitGenres(config.classicalGenres[i]);
    for (let j = 0; j < tokens.length; j++) {
      classicalGenres.add(tokens[j]);
    }
  }

  const excludedGenres = new Set<string>();
  for (let i = 0; i < config.excludedGenres.length; i++) {
    const tokens = splitGenres(config.excludedGenres[i]);
    for (let j = 0; j < tokens.length; j++) {
      excludedGenres.add(tokens[j]);
    }
  }

  return {
    priority: config.priority,
    folderRoots,
    excludedFolders,
    classicalGenres,
    excludedGenres,
  };
}

function matchesAnyFolder(normPath: string, roots: readonly string[]): boolean {
  if (!normPath || roots.length === 0) return false;
  for (let i = 0; i < roots.length; i++) {
    if (isNormalizedPathInsideRoot(normPath, roots[i])) return true;
  }
  return false;
}

function matchesAnyGenre(trackGenres: readonly string[], targetSet: ReadonlySet<string>): boolean {
  if (trackGenres.length === 0 || targetSet.size === 0) return false;
  for (let i = 0; i < trackGenres.length; i++) {
    if (targetSet.has(trackGenres[i])) return true;
  }
  return false;
}

function classifyTrackCompiled(
  track: Pick<Track, 'path' | 'absolutePath' | 'genre'>,
  compiled: CompiledPartitionConfig,
  rawTags?: ClassicalRawTags,
): PartitionDecision {
  const explicitMode = rawTags?.atelierMode?.trim().toLowerCase() ?? '';

  // 1. Explicit exclusions always take precedence
  if (explicitMode && EXPLICIT_EXCLUDE_MODES.has(explicitMode)) {
    return { mode: 'standard', reason: 'explicit-tag-exclude' };
  }

  const effectivePath = (track.absolutePath || '').trim() || (track.path || '').trim();
  const normPath = effectivePath ? normalizeWindowsPath(effectivePath) : '';

  if (matchesAnyFolder(normPath, compiled.excludedFolders)) {
    return { mode: 'standard', reason: 'excluded-folder' };
  }

  // 2. Explicit classical tag inclusion
  if (explicitMode === 'classical') {
    return { mode: 'classical', reason: 'explicit-tag-classical' };
  }

  const trackGenres = splitGenres(track.genre);

  // 3. Priority-ordered hybrid evaluation
  if (compiled.priority === 'metadata-first') {
    if (matchesAnyGenre(trackGenres, compiled.excludedGenres)) {
      return { mode: 'standard', reason: 'excluded-genre' };
    }
    if (matchesAnyGenre(trackGenres, compiled.classicalGenres)) {
      return { mode: 'classical', reason: 'classical-genre' };
    }
    if (matchesAnyFolder(normPath, compiled.folderRoots)) {
      return { mode: 'classical', reason: 'folder-root' };
    }
    return { mode: 'standard', reason: 'default-standard' };
  }

  // Default: 'folder-first'
  if (matchesAnyFolder(normPath, compiled.folderRoots)) {
    return { mode: 'classical', reason: 'folder-root' };
  }
  if (matchesAnyGenre(trackGenres, compiled.excludedGenres)) {
    return { mode: 'standard', reason: 'excluded-genre' };
  }
  if (matchesAnyGenre(trackGenres, compiled.classicalGenres)) {
    return { mode: 'classical', reason: 'classical-genre' };
  }
  return { mode: 'standard', reason: 'default-standard' };
}

/**
 * Classifies a single track into `'classical'` or `'standard'` according to the
 * hybrid partition configuration and optional hydrated `%ATELIER_MODE%` tag.
 */
export function classifyTrack(
  track: Pick<Track, 'path' | 'absolutePath' | 'genre'>,
  config: ClassicalPartitionConfig,
  rawTags?: ClassicalRawTags,
): PartitionDecision {
  const compiled = compilePartitionConfig(config);
  return classifyTrackCompiled(track, compiled, rawTags);
}

/**
 * Partitions a library track array into `classicalTracks` and `standardTracks` in O(N)
 * without mutating the input array.
 */
export function partitionLibrary(
  tracks: readonly Track[],
  config: ClassicalPartitionConfig,
  rawTagsByKey?: ReadonlyMap<string, ClassicalRawTags>,
): PartitionLibraryResult {
  const compiled = compilePartitionConfig(config);
  const classicalTracks: Track[] = [];
  const standardTracks: Track[] = [];
  const decisions = new Map<string, PartitionDecision>();

  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    const key = trackKey(track);
    const rawTags =
      rawTagsByKey?.get(key) ?? (key !== track.path ? rawTagsByKey?.get(track.path) : undefined);
    const decision = classifyTrackCompiled(track, compiled, rawTags);
    decisions.set(key, decision);
    if (decision.mode === 'classical') {
      classicalTracks.push(track);
    } else {
      standardTracks.push(track);
    }
  }

  return { classicalTracks, standardTracks, decisions };
}
