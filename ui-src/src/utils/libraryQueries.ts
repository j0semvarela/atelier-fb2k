import type { AlbumGroup, SidebarFilter, Track } from '@/types/models';

/**
 * Pure, testable library query helpers. They used to live inline inside `App.tsx`
 * (and the quality-tier rules were duplicated between `App.tsx` and `Sidebar.tsx`).
 */

export type QualityTier = 'hires' | '24bit' | '16bit' | 'lossy';

/**
 * Mutually-exclusive resolution tier of an album:
 *  - `hires`  : lossless > 48 kHz, or any DSD
 *  - `24bit`  : lossless ≤ 48 kHz with a probed bit depth ≥ 24
 *  - `16bit`  : any other lossless ("CD quality")
 *  - `lossy`  : compressed formats
 */
export function getAlbumQualityTier(album: AlbumGroup): QualityTier {
  if (album.isHiRes) return 'hires';
  if (!album.isLossless) return 'lossy';
  return album.bitDepth && album.bitDepth >= 24 ? '24bit' : '16bit';
}

export function albumMatchesQuality(album: AlbumGroup, value: string): boolean {
  switch (value) {
    case 'dsd':
      return album.isDsd;
    case 'hires':
    case '24bit':
    case '16bit':
    case 'lossy':
      return getAlbumQualityTier(album) === value;
    default:
      return true;
  }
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
        .filter((a) => (a.artist || 'Unknown Artist').toLowerCase() === filter.value)
        .sort((a, b) => b.yearNum - a.yearNum || a.title.localeCompare(b.title));
    case 'genre':
      return albums.filter(
        (a) => ((a.genre || '').trim() || 'Uncategorized').toLowerCase() === filter.value,
      );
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
      return albums.filter((a) => a.maxSampleRate === target);
    }
    case 'codec':
      return albums.filter((a) =>
        a.codecSummary
          .toLowerCase()
          .split(/\s*\/\s*/)
          .includes(filter.value),
      );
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
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

export function searchAlbums(albums: AlbumGroup[], query: string): AlbumGroup[] {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return albums;
  return albums.filter((a) => tokens.every((tok) => a.searchBlob.includes(tok)));
}

/** Lowercase haystack per track, built once per library revision. */
export function buildTrackSearchIndex(tracks: readonly Track[]): string[] {
  const idx = new Array<string>(tracks.length);
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    idx[i] =
      `${t.title || ''} ${t.artist || ''} ${t.album || ''} ${t.albumArtist || ''}`.toLowerCase();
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
