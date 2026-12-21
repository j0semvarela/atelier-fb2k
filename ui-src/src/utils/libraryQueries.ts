import type { AlbumGroup, SidebarFilter, Track } from '@/types/models';

/**
 * Pure, testable library query helpers. They used to live inline inside `App.tsx`
 * (and the quality-tier rules were duplicated between `App.tsx` and `Sidebar.tsx`).
 */

export type QualityTier = 'hires' | '24bit' | '16bit' | 'dsd' | 'mixed' | 'lossy';

/**
 * Mutually-exclusive resolution tier of an album:
 *  - `mixed`  : contains both lossless and lossy tracks
 *  - `lossy`  : compressed formats
 *  - `dsd`    : lossless 1-bit DSD / SACD
 *  - `hires`  : lossless PCM > 48 kHz (≥ 24-bit when known)
 *  - `24bit`  : lossless ≤ 48 kHz with a probed bit depth ≥ 24
 *  - `16bit`  : any other lossless ("CD quality")
 */
export function getAlbumQualityTier(album: AlbumGroup): QualityTier {
  if (album.isMixedQuality) return 'mixed';
  if (!album.isLossless) return 'lossy';
  if (album.isDsd) return 'dsd';
  if (album.isHiRes) return 'hires';
  return album.bitDepth && album.bitDepth >= 24 ? '24bit' : '16bit';
}

export function albumMatchesQuality(album: AlbumGroup, value: string): boolean {
  switch (value) {
    case 'dsd':
    case 'hires':
    case '24bit':
    case '16bit':
    case 'mixed':
    case 'lossy':
      return getAlbumQualityTier(album) === value;
    default:
      return true;
  }
}

export function getAlbumSampleRates(album: AlbumGroup): number[] {
  const rates = new Set<number>();
  for (let i = 0; i < album.tracks.length; i++) {
    const sr = album.tracks[i].sampleRate;
    if (typeof sr === 'number' && Number.isFinite(sr) && sr > 0) {
      rates.add(sr);
    }
  }
  if (
    typeof album.maxSampleRate === 'number' &&
    Number.isFinite(album.maxSampleRate) &&
    album.maxSampleRate > 0
  ) {
    rates.add(album.maxSampleRate);
  }
  if (
    typeof album.minSampleRate === 'number' &&
    Number.isFinite(album.minSampleRate) &&
    album.minSampleRate > 0
  ) {
    rates.add(album.minSampleRate);
  }
  return Array.from(rates);
}

export function getAlbumCodecs(album: AlbumGroup): string[] {
  const codecs = new Set<string>();
  for (let i = 0; i < album.tracks.length; i++) {
    const c = album.tracks[i].codec?.trim().toUpperCase();
    if (c) codecs.add(c);
  }
  if (album.codecSummary) {
    const parts = album.codecSummary.split(/\s*\/\s*/);
    for (let i = 0; i < parts.length; i++) {
      const c = parts[i].trim().toUpperCase();
      if (c) codecs.add(c);
    }
  }
  return Array.from(codecs);
}

export function splitTaxonomyValues(
  raw: string | undefined,
  separator: RegExp,
  fallback: string,
): string[] {
  const trimmed = (raw || '').trim();
  if (!trimmed) return [fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  const parts = trimmed.split(separator);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    if (!part) continue;
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out.length > 0 ? out : [fallback];
}

function normalizeSearchText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Albums in "recently added" order, deduplicated, optionally truncated. */
export function orderRecentAlbums(
  recentTrackKeys: readonly string[],
  trackToAlbumId: ReadonlyMap<string, string>,
  albumById: ReadonlyMap<string, AlbumGroup>,
  limit = Infinity,
): AlbumGroup[] {
  const ordered: AlbumGroup[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < recentTrackKeys.length && ordered.length < limit; i++) {
    const albId = trackToAlbumId.get(recentTrackKeys[i]);
    if (!albId || seen.has(albId)) continue;
    const alb = albumById.get(albId);
    if (!alb) continue;
    seen.add(albId);
    ordered.push(alb);
  }
  return ordered;
}

function favoriteStats(album: AlbumGroup): { max: number; count: number } {
  let max = 0;
  let count = 0;
  for (let i = 0; i < album.tracks.length; i++) {
    const r = album.tracks[i].rating || 0;
    if (r > max) max = r;
    if (r >= 4) count++;
  }
  return { max, count };
}

/**
 * Applies a sidebar facet to an (already sorted) album list.
 * `recentAlbums` must be the full recently-added ordering (used by the `recent` facet).
 */
export function applySidebarFilter(
  albums: AlbumGroup[],
  filter: SidebarFilter | null,
  recentAlbums: AlbumGroup[],
): AlbumGroup[] {
  if (!filter) return albums;
  switch (filter.type) {
    case 'artist':
      return albums
        .filter((a) => {
          const target = filter.value.trim().toLowerCase();
          const full = (a.artist || '').trim().toLowerCase();
          if (full === target) return true;
          return splitTaxonomyValues(a.artist, /\s*;\s*/, 'Unknown Artist').some(
            (name) => name.toLowerCase() === target,
          );
        })
        .sort((a, b) => b.yearNum - a.yearNum || a.title.localeCompare(b.title));
    case 'genre':
      return albums.filter((a) => {
        const target = filter.value.trim().toLowerCase();
        const full = ((a.genre || '').trim() || 'Uncategorized').toLowerCase();
        if (full === target) return true;
        return splitTaxonomyValues(a.genre, /\s*[;,]\s*/, 'Uncategorized').some(
          (name) => name.toLowerCase() === target,
        );
      });
    case 'recent':
      return recentAlbums;
    case 'favorites': {
      const stats = new Map<string, { max: number; count: number }>();
      const favs: AlbumGroup[] = [];
      for (let i = 0; i < albums.length; i++) {
        const s = favoriteStats(albums[i]);
        if (s.max >= 4) {
          stats.set(albums[i].id, s);
          favs.push(albums[i]);
        }
      }
      return favs.sort((a, b) => {
        const sa = stats.get(a.id)!;
        const sb = stats.get(b.id)!;
        return sb.max - sa.max || sb.count - sa.count;
      });
    }
    case 'quality':
      return albums.filter((a) => albumMatchesQuality(a, filter.value));
    case 'samplerate': {
      const target = parseInt(filter.value, 10);
      return albums.filter((a) => getAlbumSampleRates(a).includes(target));
    }
    case 'codec': {
      const target = filter.value.trim().toUpperCase();
      return albums.filter((a) => getAlbumCodecs(a).includes(target));
    }
    case 'editions':
      return albums.filter((a) => Boolean(a.editionLabel));
    default:
      return albums;
  }
}

export const ALPHABET: readonly string[] = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')];

/** Maps a title/artist string to its A–Z jump bucket (diacritic-stripped, fallback `#`). */
export function getBucketLetter(text: string): string {
  const trimmed = (text || '').trim();
  if (!trimmed) return '#';
  const normalized = trimmed.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const first = normalized.charAt(0).toUpperCase();
  return first >= 'A' && first <= 'Z' ? first : '#';
}

export function tokenizeQuery(query: string): string[] {
  return normalizeSearchText(query).trim().split(/\s+/).filter(Boolean);
}

export function searchAlbums(albums: AlbumGroup[], query: string): AlbumGroup[] {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return albums;
  return albums.filter((a) => {
    const hay = normalizeSearchText(a.searchBlob);
    return tokens.every((tok) => hay.includes(tok));
  });
}

/** Normalized diacritic-insensitive haystack per track, built once per library revision. */
export function buildTrackSearchIndex(tracks: readonly Track[]): string[] {
  const idx = new Array<string>(tracks.length);
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    idx[i] = normalizeSearchText(
      `${t.title || ''} ${t.artist || ''} ${t.album || ''} ${t.albumArtist || ''}`,
    );
  }
  return idx;
}

export function searchTracks(
  tracks: readonly Track[],
  index: readonly string[],
  query: string,
  limit = 80,
): Track[] {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return [];
  const matches: Track[] = [];
  for (let i = 0; i < index.length && matches.length < limit; i++) {
    const hay = index[i];
    let all = true;
    for (let j = 0; j < tokens.length; j++) {
      if (!hay.includes(tokens[j])) {
        all = false;
        break;
      }
    }
    if (all) matches.push(tracks[i]);
  }
  return matches;
}
