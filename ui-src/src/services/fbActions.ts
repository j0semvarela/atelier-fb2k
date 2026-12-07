import fb from 'foo-webview-sdk';
import type { Track } from 'foo-webview-sdk';
import type { AlbumExtraMeta, TrackTechBadge } from '@/types/models';
import { trackKey, trackToContextHandle } from '@/utils/format';

export const LIBRARY_PLAYBACK_PLAYLIST = 'Library Playback';
export const WEBVIEW_QUEUE_PLAYLIST = '[WebView Queue]';

export function isInternalPlaylist(name: string): boolean {
  return name.trim().toLowerCase() === WEBVIEW_QUEUE_PLAYLIST.toLowerCase();
}

interface ResolvedPlaylist {
  index: number;
  guid: string;
  trackCount: number;
}

let lastLibraryPlaylistGuid: string | null = null;
let lastLibrarySignature: string | null = null;

/**
 * Finds or creates a dedicated playlist by name so Library playback and Queueing
 * NEVER overwrite or destroy the user's own playlists.
 */
async function ensureNamedPlaylist(name: string): Promise<ResolvedPlaylist | null> {
  const lower = name.toLowerCase();
  const listRes = await fb.playlist.getAll();
  if (listRes.success && Array.isArray(listRes.playlists)) {
    const existing = listRes.playlists.find(
      (p) => !p.isLocked && !p.isAutoplaylist && p.name.toLowerCase() === lower,
    );
    if (existing) {
      return { index: existing.index, guid: existing.guid, trackCount: existing.trackCount };
    }
  }

  const created = await fb.playlist.create(name);
  if (created.success && created.guid) {
    return { index: created.index, guid: created.guid, trackCount: 0 };
  }

  // Fallback: re-query in case it was created concurrently
  const retry = await fb.playlist.getAll();
  if (retry.success && Array.isArray(retry.playlists)) {
    const found = retry.playlists.find((p) => p.name.toLowerCase() === lower);
    if (found) {
      return { index: found.index, guid: found.guid, trackCount: found.trackCount };
    }
  }

  return null;
}

/**
 * Plays a list of Library tracks instantaneously using `playlist.addHandles`
 * (direct in-memory metadb_handle lookup) instead of `replaceAllAndPlay` /
 * `addPaths`, which trigger foobar2000's native "Processing files..." dialog.
 */
export async function playAlbumTracks(tracks: Track[], startIndex = 0): Promise<boolean> {
  if (!tracks.length || !fb.isAvailable()) return false;
  const clampedStart = Math.max(0, Math.min(startIndex, tracks.length - 1));
  const handles = tracks.map(trackToContextHandle);
  const signature = tracks.map(trackKey).join('\n');

  try {
    const target = await ensureNamedPlaylist(LIBRARY_PLAYBACK_PLAYLIST);
    if (target) {
      // Fast path: if this exact album is already loaded in Library Playback, just jump & play!
      if (
        target.guid === lastLibraryPlaylistGuid &&
        signature === lastLibrarySignature &&
        target.trackCount === tracks.length
      ) {
        const probe = await fb.playlist.getTracksAt(
          target.guid,
          [clampedStart],
          undefined,
          ['path', 'subsong'],
        );
        const row = probe.success ? probe.tracks[0] : undefined;
        const expected = tracks[clampedStart];
        if (row && row.path === expected.path && (row.subsong ?? 0) === (expected.subsong ?? 0)) {
          await fb.playlist.setActive(target.guid);
          const playRes = await fb.playlist.playTrack(target.guid, clampedStart);
          if (playRes.success) return true;
        }
      }

      // Direct handle insertion (0ms metadb lookup, NO "Processing files..." popup)
      await fb.playlist.clear(target.guid);
      const addRes = await fb.playlist.addHandles(target.guid, handles);
      if (addRes.success && addRes.addedCount > 0) {
        lastLibraryPlaylistGuid = target.guid;
        lastLibrarySignature = signature;
        await fb.playlist.setActive(target.guid);
        const playRes = await fb.playlist.playTrack(
          target.guid,
          Math.min(clampedStart, addRes.addedCount - 1),
        );
        if (playRes.success) return true;
      }
    }
  } catch {
    // Fallback below if any handle wasn't yet in metadb
  }

  try {
    const paths = tracks.map(trackKey);
    const target = await ensureNamedPlaylist(LIBRARY_PLAYBACK_PLAYLIST);
    const res = await fb.playlist.replaceAllAndPlay({
      playlist: target ? target.index : 0,
      paths,
      playIndex: clampedStart,
    });
    if (res.success && target) {
      lastLibraryPlaylistGuid = target.guid;
      lastLibrarySignature = signature;
    }
    return res.success;
  } catch {
    return false;
  }
}

let queuePruneInFlight = false;

/**
 * Clears the internal `[WebView Queue]` staging playlist whenever foobar2000's native
 * playback queue is empty so old queued tracks never accumulate indefinitely.
 */
export async function pruneInternalQueuePlaylistIfIdle(): Promise<void> {
  if (!fb.isAvailable() || queuePruneInFlight) return;
  queuePruneInFlight = true;
  try {
    const qCount = await fb.queue.getCount();
    if (!qCount.success || qCount.count > 0) return;

    const listRes = await fb.playlist.getAll();
    if (!listRes.success || !Array.isArray(listRes.playlists)) return;
    const staging = listRes.playlists.find(
      (p) => !p.isLocked && !p.isAutoplaylist && isInternalPlaylist(p.name),
    );
    if (staging && staging.trackCount > 0) {
      await fb.playlist.clear(staging.guid);
    }
  } catch {
    // Non-fatal
  } finally {
    queuePruneInFlight = false;
  }
}

async function stageTracksInQueuePlaylist(
  tracks: Track[],
): Promise<{ playlistGuid: string; indices: number[] } | null> {
  await pruneInternalQueuePlaylistIfIdle();
  const queuePl = await ensureNamedPlaylist(WEBVIEW_QUEUE_PLAYLIST);
  if (!queuePl) return null;
  const addRes = await fb.playlist.addHandles(queuePl.guid, tracks.map(trackToContextHandle));
  if (!addRes.success || addRes.addedCount <= 0) return null;
  const indices = Array.from({ length: addRes.addedCount }, (_, i) => addRes.countBefore + i);
  return { playlistGuid: queuePl.guid, indices };
}

export async function queueTracks(tracks: Track[]): Promise<boolean> {
  if (!tracks.length || !fb.isAvailable()) return false;

  // Fast path: add via in-memory handles to [WebView Queue] to avoid "Processing files..." dialog
  try {
    const staged = await stageTracksInQueuePlaylist(tracks);
    if (staged) {
      const qRes = await fb.queue.add({ playlistGuid: staged.playlistGuid, tracks: staged.indices });
      if (qRes.success) return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const res = await fb.queue.addPaths(tracks.map(trackKey));
    return res.success;
  } catch {
    return false;
  }
}

export async function playTracksNext(tracks: Track[]): Promise<boolean> {
  if (!tracks.length || !fb.isAvailable()) return false;

  // Fast path: stage via in-memory handles so insertNext NEVER pops up "Processing files..."
  try {
    const staged = await stageTracksInQueuePlaylist(tracks);
    if (staged) {
      const refs = staged.indices.map((item) => ({ playlistGuid: staged.playlistGuid, item }));
      const qRes = await fb.queue.insertNext(refs, 0);
      if (qRes.success) return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const res = await fb.queue.insertNext(tracks.map(trackKey), 0);
    return res.success;
  } catch {
    return false;
  }
}

export async function addTracksToPlaylist(
  playlistGuid: string,
  tracks: Track[],
): Promise<boolean> {
  if (!playlistGuid || !tracks.length || !fb.isAvailable()) return false;
  try {
    const res = await fb.playlist.addHandles(playlistGuid, tracks.map(trackToContextHandle));
    if (res.success && res.addedCount > 0) return true;
  } catch {
    // Fallback below
  }
  try {
    const res = await fb.playlist.add(playlistGuid, tracks.map(trackKey));
    return res.success;
  } catch {
    return false;
  }
}

export async function createPlaylistWithTracks(name: string, tracks: Track[]): Promise<boolean> {
  const trimmed = name.trim();
  if (!trimmed || !fb.isAvailable()) return false;
  try {
    const created = await fb.playlist.create(trimmed);
    if (!created.success || !created.guid) return false;
    if (tracks.length === 0) return true;
    return await addTracksToPlaylist(created.guid, tracks);
  } catch {
    return false;
  }
}

export async function showNativeContextMenu(tracks: Track[]): Promise<boolean> {
  if (!tracks.length || !fb.isAvailable()) return false;
  try {
    const handles = tracks.map(trackToContextHandle);
    const res = await fb.menu.showNativePopup({
      mode: 'handles',
      handles,
    });
    return res.success;
  } catch {
    return false;
  }
}

export async function showNowPlayingContextMenu(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.menu.showNativePopup({ mode: 'nowPlaying' });
    return res.success;
  } catch {
    return false;
  }
}

export async function openPreferences(): Promise<void> {
  if (!fb.isAvailable()) return;
  try {
    await fb.misc.showPreferences();
  } catch {
    // Ignore
  }
}

export async function openLibraryPreferences(): Promise<void> {
  if (!fb.isAvailable()) return;
  try {
    await fb.config.showLibraryPreferences();
  } catch {
    await openPreferences();
  }
}

export async function fetchTrackTechInfo(track: Track): Promise<TrackTechBadge> {
  const base: TrackTechBadge = {
    codec: (track.codec || '').toUpperCase() || 'AUDIO',
    bitDepth: null,
    sampleRate: track.sampleRate || 0,
    bitrate: track.bitrate || 0,
    channels: track.channels || 0,
    encoding: '',
    profile: '',
  };

  if (!fb.isAvailable() || !track.path) return base;

  try {
    const evalPath = trackKey(track);
    const res = await fb.titleformat.eval(
      '$info(bitspersample)|$info(encoding)|$info(codec_profile)|$info(bitrate)|$info(samplerate)|$info(codec)',
      evalPath,
    );
    if (res.success && res.result) {
      const [bpsStr, encoding, profile, brStr, srStr, codecStr] = res.result.split('|');
      const parsedBps = parseInt(bpsStr, 10);
      if (Number.isFinite(parsedBps) && parsedBps > 0) base.bitDepth = parsedBps;
      if (encoding) base.encoding = encoding.trim();
      if (profile) base.profile = profile.trim();
      const parsedBr = parseInt(brStr, 10);
      if (Number.isFinite(parsedBr) && parsedBr > 0) base.bitrate = parsedBr;
      const parsedSr = parseInt(srStr, 10);
      if (Number.isFinite(parsedSr) && parsedSr > 0) base.sampleRate = parsedSr;
      if (codecStr && codecStr.trim()) base.codec = codecStr.trim().toUpperCase();
    }
  } catch {
    // Keep base info from Track
  }

  return base;
}

function parseExplicitValue(raw: string | undefined): boolean {
  if (!raw) return false;
  const v = raw.trim().toLowerCase();
  return (
    v === '1' ||
    v === '4' ||
    v === 'yes' ||
    v === 'true' ||
    v === 'explicit' ||
    v === 'e' ||
    v === 'explicit content'
  );
}

function formatAppleReleaseDate(rawDate: string | undefined): string {
  if (!rawDate) return '';
  const cleaned = rawDate.trim();
  if (!cleaned) return '';

  const isoFull = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoFull) {
    const year = parseInt(isoFull[1], 10);
    const month = parseInt(isoFull[2], 10) - 1;
    const day = parseInt(isoFull[3], 10);
    const dt = new Date(year, month, day);
    if (!Number.isNaN(dt.getTime())) {
      return new Intl.DateTimeFormat('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }).format(dt);
    }
  }

  const isoMonth = cleaned.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (isoMonth) {
    const year = parseInt(isoMonth[1], 10);
    const month = parseInt(isoMonth[2], 10) - 1;
    const dt = new Date(year, month, 1);
    if (!Number.isNaN(dt.getTime())) {
      return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(dt);
    }
  }

  return cleaned;
}

const MAX_ALBUM_META_CACHE = 500;
const albumMetaCache = new Map<string, AlbumExtraMeta>();
const albumMetaInFlight = new Map<string, Promise<AlbumExtraMeta>>();
const trackExplicitCache = new Map<string, boolean>();

export function clearAlbumExtraMetaCache(): void {
  albumMetaCache.clear();
  albumMetaInFlight.clear();
  trackExplicitCache.clear();
}

export function invalidateAlbumExtraMetaPaths(paths: string[]): void {
  if (paths.length === 0) return;
  const pathSet = new Set(paths.map((p) => p.trim().toLowerCase()));
  for (const key of trackExplicitCache.keys()) {
    const base = key.split('|subsong:')[0].trim().toLowerCase();
    if (pathSet.has(base)) {
      trackExplicitCache.delete(key);
    }
  }
  // Album extra meta is cheap to re-evaluate lazily when opened; drop any cache entry whose tracks changed
  for (const [albumId, meta] of albumMetaCache.entries()) {
    const metaKeys = [
      ...Object.keys(meta.explicitByPath),
      ...Object.keys(meta.bitDepthByPath),
    ];
    if (
      metaKeys.some((k) => pathSet.has(k.split('|subsong:')[0].trim().toLowerCase()))
    ) {
      albumMetaCache.delete(albumId);
    }
  }
}

export async function fetchAlbumExtraMeta(albumId: string, tracks: Track[]): Promise<AlbumExtraMeta> {
  const cached = albumMetaCache.get(albumId);
  if (cached) return cached;

  const existingPromise = albumMetaInFlight.get(albumId);
  if (existingPromise) return existingPromise;

  const empty: AlbumExtraMeta = {
    explicitByPath: {},
    bitDepthByPath: {},
    ratingByPath: {},
    releaseDateFormatted: formatAppleReleaseDate(tracks[0]?.date),
    copyrightLine: '',
    dynamicRange: '',
    albumGain: '',
    composerLine: '',
    catalogNumber: '',
  };

  if (!fb.isAvailable() || tracks.length === 0) return empty;

  const promise = (async () => {
    try {
      const paths = tracks.map(trackKey);
      const res = await fb.titleformat.evalFieldsBatch(paths, {
        advisory:
          '$if2(%itunesadvisory%,$if2(%explicit%,$if2(%advisory%,$if2(%contentadvisory%,%parental_advisory%))))',
        copyright: '$if2(%copyright%,%cprt%)',
        publisher: '$if2(%publisher%,$if2(%organization%,%label%))',
        releaseDate: '$if2(%release date%,$if2(%original release date%,$if2(%date%,%year%)))',
        bitDepth: '$info(bitspersample)',
        dr: '$if2(%ALBUM DYNAMIC RANGE%,$if2(%DYNAMIC RANGE%,$if2(%ALBUM DR%,%DR%)))',
        albumGain: '%replaygain_album_gain%',
        composer: '%composer%',
        catalog: '$if2(%catalognumber%,$if2(%catalog%,%catalog #%))',
        rating: '$if2(%rating%,%RATING%)',
      });

      if (!res.success || !Array.isArray(res.results)) return empty;

      const explicitByPath: Record<string, boolean> = {};
      const bitDepthByPath: Record<string, number | null> = {};
      const ratingByPath: Record<string, number> = {};
      const composers = new Set<string>();
      let bestDate = '';
      let bestCopyright = '';
      let bestPublisher = '';
      let dynamicRange = '';
      let albumGain = '';
      let catalogNumber = '';

      for (let i = 0; i < res.results.length; i++) {
        const row = res.results[i];
        const key = paths[i] || row.path;
        if (!row.success) continue;

        const isExp = parseExplicitValue(row.advisory);
        trackExplicitCache.set(key, isExp);
        if (isExp) {
          explicitByPath[key] = true;
        }

        const bps = parseInt(row.bitDepth || '', 10);
        if (Number.isFinite(bps) && bps > 0) {
          bitDepthByPath[key] = bps;
        }

        const parsedRating = parseInt((row.rating || '').trim(), 10);
        if (Number.isFinite(parsedRating) && parsedRating >= 1 && parsedRating <= 5) {
          ratingByPath[key] = parsedRating;
        } else if (tracks[i]?.rating && tracks[i].rating > 0) {
          ratingByPath[key] = tracks[i].rating;
        }

        const rd = (row.releaseDate || '').trim();
        if (rd && rd.length > bestDate.length) bestDate = rd;

        const cp = (row.copyright || '').trim();
        if (!bestCopyright && cp) bestCopyright = cp;

        const pub = (row.publisher || '').trim();
        if (!bestPublisher && pub) bestPublisher = pub;

        if (!dynamicRange) {
          const rawDr = (row.dr || '').trim();
          if (rawDr && rawDr !== '?' && /^\d{1,2}$/.test(rawDr)) {
            dynamicRange = `DR${rawDr}`;
          } else if (rawDr && /^DR\d{1,2}$/i.test(rawDr)) {
            dynamicRange = rawDr.toUpperCase();
          }
        }

        if (!albumGain) {
          const rawRg = (row.albumGain || '').trim();
          if (rawRg && rawRg !== '?' && /[+-]?\d/.test(rawRg)) {
            albumGain = rawRg;
          }
        }

        const comp = (row.composer || '').trim();
        if (comp && comp !== '?' && composers.size < 3) {
          composers.add(comp);
        }

        if (!catalogNumber) {
          const cat = (row.catalog || '').trim();
          if (cat && cat !== '?') catalogNumber = cat;
        }
      }

      let copyrightLine = '';
      if (bestCopyright) {
        copyrightLine = /^[℗©(]/.test(bestCopyright) ? bestCopyright : `℗ ${bestCopyright}`;
      } else if (bestPublisher) {
        const yr = bestDate.match(/\b(19|20)\d{2}\b/)?.[0] || '';
        copyrightLine = yr ? `℗ ${yr} ${bestPublisher}` : `℗ ${bestPublisher}`;
      }

      const meta: AlbumExtraMeta = {
        explicitByPath,
        bitDepthByPath,
        ratingByPath,
        releaseDateFormatted: formatAppleReleaseDate(bestDate || tracks[0]?.date),
        copyrightLine,
        dynamicRange,
        albumGain,
        composerLine: Array.from(composers).join(', '),
        catalogNumber,
      };

      if (albumMetaCache.size >= MAX_ALBUM_META_CACHE) {
        const oldest = albumMetaCache.keys().next().value;
        if (oldest !== undefined) albumMetaCache.delete(oldest);
      }
      albumMetaCache.set(albumId, meta);
      return meta;
    } catch {
      return empty;
    } finally {
      albumMetaInFlight.delete(albumId);
    }
  })();

  albumMetaInFlight.set(albumId, promise);
  return promise;
}

export async function fetchTrackExplicit(
  track: Pick<Track, 'path' | 'subsong'>,
): Promise<boolean> {
  if (!fb.isAvailable() || !track.path) return false;
  const key = trackKey(track);
  const cached = trackExplicitCache.get(key);
  if (cached !== undefined) return cached;

  try {
    const res = await fb.titleformat.eval(
      '$if2(%itunesadvisory%,$if2(%explicit%,$if2(%advisory%,$if2(%contentadvisory%,%parental_advisory%))))',
      key,
    );
    const val = res.success ? parseExplicitValue(res.result) : false;
    if (trackExplicitCache.size >= 2000) {
      const oldest = trackExplicitCache.keys().next().value;
      if (oldest !== undefined) trackExplicitCache.delete(oldest);
    }
    trackExplicitCache.set(key, val);
    return val;
  } catch {
    return false;
  }
}
