import fb from 'foo-webview-sdk';
import type {
  AlbumArtType,
  MetadataWriteCompletePayload,
  PlaybackOrder,
  PlaylistInfo,
  PlaylistTrackPartial,
  Track,
} from 'foo-webview-sdk';
import type { AlbumExtraMeta, TrackTechBadge } from '@/types/models';
import { logDiag } from '@/services/diagLog';
import { trackKey, trackToContextHandle } from '@/utils/format';

export const LIBRARY_PLAYBACK_PLAYLIST = 'Library Playback';
export const WEBVIEW_QUEUE_PLAYLIST = '[WebView Queue]';

export function isHostAvailable(): boolean {
  return fb.isAvailable();
}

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
let playAlbumSeq = 0;
let libraryPlaylistLock: Promise<void> = Promise.resolve();

/** Test-only helper to clear module-level session state between Vitest cases. */
export function __resetFbActionsStateForTest(): void {
  lastLibraryPlaylistGuid = null;
  lastLibrarySignature = null;
  playAlbumSeq = 0;
  libraryPlaylistLock = Promise.resolve();
  queuePlaylistLock = Promise.resolve();
  activeQueueStageOps = 0;
}

function withLibraryPlaylistLock<T>(task: () => Promise<T>): Promise<T> {
  const run = libraryPlaylistLock.then(task, task);
  libraryPlaylistLock = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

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

  // Fallback: re-query in case it was created concurrently (still refusing locked/autoplaylists)
  const retry = await fb.playlist.getAll();
  if (retry.success && Array.isArray(retry.playlists)) {
    const found = retry.playlists.find(
      (p) => !p.isLocked && !p.isAutoplaylist && p.name.toLowerCase() === lower,
    );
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
 * Cancels superseded concurrent invocations via `playAlbumSeq` and serializes
 * mutations on `LIBRARY_PLAYBACK_PLAYLIST` via `withLibraryPlaylistLock`.
 */
export async function playAlbumTracks(tracks: Track[], startIndex = 0): Promise<boolean> {
  if (!tracks.length || !fb.isAvailable()) return false;
  const seq = ++playAlbumSeq;
  const isStale = () => seq !== playAlbumSeq;
  const safeStart = Number.isFinite(startIndex) ? Math.trunc(startIndex) : 0;
  const clampedStart = Math.max(0, Math.min(safeStart, tracks.length - 1));
  const handles = tracks.map(trackToContextHandle);
  const signature = tracks.map(trackKey).join('\n');

  let target: ResolvedPlaylist | null = null;
  let initialLookupFailed = false;
  try {
    target = await ensureNamedPlaylist(LIBRARY_PLAYBACK_PLAYLIST);
  } catch (err) {
    if (isStale()) return false;
    initialLookupFailed = true;
    logDiag('playback', 'ensureNamedPlaylist failed; retrying before fallback', err);
  }
  if (isStale()) return false;

  if (!target && initialLookupFailed) {
    try {
      target = await ensureNamedPlaylist(LIBRARY_PLAYBACK_PLAYLIST);
    } catch (err) {
      if (isStale()) return false;
      logDiag('playback', 'Retry ensureNamedPlaylist failed', err);
      return false;
    }
    if (isStale()) return false;
  }

  // Never fall back to playlist #0 (would destroy the user's own playlist)
  if (!target) return false;
  const resolvedTarget = target;

  return withLibraryPlaylistLock(async () => {
    if (isStale()) return false;

    try {
      // Fast path: if this exact album is already loaded in Library Playback, just jump & play!
      if (
        resolvedTarget.guid === lastLibraryPlaylistGuid &&
        signature === lastLibrarySignature &&
        resolvedTarget.trackCount === tracks.length
      ) {
        const probe = await fb.playlist.getTracksAt(
          resolvedTarget.guid,
          [clampedStart],
          undefined,
          ['path', 'subsong'],
        );
        if (isStale()) return false;
        const row = probe.success ? probe.tracks[0] : undefined;
        const expected = tracks[clampedStart];
        if (row && row.path === expected.path && (row.subsong ?? 0) === (expected.subsong ?? 0)) {
          await fb.playlist.setActive(resolvedTarget.guid);
          if (isStale()) return false;
          const playRes = await fb.playlist.playTrack(resolvedTarget.guid, clampedStart);
          if (isStale()) return false;
          if (playRes.success) return true;
        }
      }

      // Direct handle insertion (0ms metadb lookup, NO "Processing files..." popup)
      lastLibraryPlaylistGuid = null;
      lastLibrarySignature = null;
      await fb.playlist.clear(resolvedTarget.guid);
      if (isStale()) return false;
      const addRes = await fb.playlist.addHandles(resolvedTarget.guid, handles);
      if (isStale()) return false;
      if (addRes.success && addRes.addedCount > 0) {
        lastLibraryPlaylistGuid = resolvedTarget.guid;
        lastLibrarySignature = signature;
        await fb.playlist.setActive(resolvedTarget.guid);
        if (isStale()) return false;
        const playRes = await fb.playlist.playTrack(
          resolvedTarget.guid,
          Math.min(clampedStart, addRes.addedCount - 1),
        );
        if (isStale()) return false;
        if (playRes.success) return true;
        lastLibraryPlaylistGuid = null;
        lastLibrarySignature = null;
      }
    } catch (err) {
      lastLibraryPlaylistGuid = null;
      lastLibrarySignature = null;
      if (isStale()) return false;
      logDiag(
        'playback',
        'Fast-path playAlbumTracks failed; falling back to replaceAllAndPlay',
        err,
      );
    }

    if (isStale()) return false;

    try {
      lastLibraryPlaylistGuid = null;
      lastLibrarySignature = null;
      const paths = tracks.map(trackKey);
      const res = await fb.playlist.replaceAllAndPlay({
        playlistGuid: resolvedTarget.guid,
        paths,
        playIndex: clampedStart,
      });
      if (isStale()) return false;
      if (res.success) {
        lastLibraryPlaylistGuid = resolvedTarget.guid;
        lastLibrarySignature = signature;
      }
      return res.success;
    } catch (err) {
      lastLibraryPlaylistGuid = null;
      lastLibrarySignature = null;
      logDiag('playback', 'Fallback replaceAllAndPlay failed', err);
      return false;
    }
  });
}

let queuePlaylistLock: Promise<void> = Promise.resolve();
let activeQueueStageOps = 0;

function withQueuePlaylistLock<T>(task: () => Promise<T>): Promise<T> {
  const run = queuePlaylistLock.then(task, task);
  queuePlaylistLock = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function pruneInternalQueuePlaylistUnlocked(): Promise<void> {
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
  } catch (err) {
    logDiag('playback', 'Failed to prune idle [WebView Queue] playlist', err);
  }
}

/**
 * Clears the internal `[WebView Queue]` staging playlist whenever foobar2000's native
 * playback queue is empty so old queued tracks never accumulate indefinitely.
 * Serialized with `queueTracks` / `playTracksNext` so staging is never wiped mid-enqueue.
 */
export async function pruneInternalQueuePlaylistIfIdle(): Promise<void> {
  if (!fb.isAvailable() || activeQueueStageOps > 0) return;
  await withQueuePlaylistLock(async () => {
    if (activeQueueStageOps > 0) return;
    await pruneInternalQueuePlaylistUnlocked();
  });
}

async function stageTracksInQueuePlaylistUnlocked(
  tracks: Track[],
): Promise<{ playlistGuid: string; indices: number[] } | null> {
  await pruneInternalQueuePlaylistUnlocked();
  const queuePl = await ensureNamedPlaylist(WEBVIEW_QUEUE_PLAYLIST);
  if (!queuePl) return null;
  const addRes = await fb.playlist.addHandles(queuePl.guid, tracks.map(trackToContextHandle));
  if (!addRes.success || addRes.addedCount <= 0) return null;
  const indices = Array.from({ length: addRes.addedCount }, (_, i) => addRes.countBefore + i);
  return { playlistGuid: queuePl.guid, indices };
}

export async function queueTracks(tracks: Track[]): Promise<boolean> {
  if (!tracks.length || !fb.isAvailable()) return false;
  activeQueueStageOps++;

  return withQueuePlaylistLock(async () => {
    try {
      // Fast path: add via in-memory handles to [WebView Queue] to avoid "Processing files..." dialog
      try {
        const staged = await stageTracksInQueuePlaylistUnlocked(tracks);
        if (staged) {
          const qRes = await fb.queue.add({
            playlistGuid: staged.playlistGuid,
            tracks: staged.indices,
          });
          if (qRes.success) return true;
        }
      } catch (err) {
        logDiag('playback', 'Fast-path queueTracks failed; falling back to addPaths', err);
      }

      try {
        const res = await fb.queue.addPaths(tracks.map(trackKey));
        return res.success;
      } catch (err) {
        logDiag('playback', 'Fallback queue.addPaths failed', err);
        return false;
      }
    } finally {
      activeQueueStageOps = Math.max(0, activeQueueStageOps - 1);
    }
  });
}

export async function playTracksNext(tracks: Track[]): Promise<boolean> {
  if (!tracks.length || !fb.isAvailable()) return false;
  activeQueueStageOps++;

  return withQueuePlaylistLock(async () => {
    try {
      // Fast path: stage via in-memory handles so insertNext NEVER pops up "Processing files..."
      try {
        const staged = await stageTracksInQueuePlaylistUnlocked(tracks);
        if (staged) {
          const refs = staged.indices.map((item) => ({ playlistGuid: staged.playlistGuid, item }));
          const qRes = await fb.queue.insertNext(refs, 0);
          if (qRes.success) return true;
        }
      } catch (err) {
        logDiag(
          'playback',
          'Fast-path playTracksNext failed; falling back to insertNext paths',
          err,
        );
      }

      try {
        const res = await fb.queue.insertNext(tracks.map(trackKey), 0);
        return res.success;
      } catch (err) {
        logDiag('playback', 'Fallback queue.insertNext failed', err);
        return false;
      }
    } finally {
      activeQueueStageOps = Math.max(0, activeQueueStageOps - 1);
    }
  });
}

export async function playQueueItemNow(queueIndex: number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.queue.playNow(queueIndex);
    return Boolean(res.success);
  } catch (err) {
    logDiag('playback', 'Play queue item IPC failed', err);
    return false;
  }
}

export async function addTracksToPlaylist(playlistGuid: string, tracks: Track[]): Promise<boolean> {
  if (!playlistGuid || !tracks.length || !fb.isAvailable()) return false;
  try {
    const res = await fb.playlist.addHandles(playlistGuid, tracks.map(trackToContextHandle));
    if (res.success && res.addedCount > 0) return true;
  } catch (err) {
    logDiag('playback', 'playlist.addHandles failed; falling back to playlist.add', err);
  }
  try {
    const res = await fb.playlist.add(playlistGuid, tracks.map(trackKey));
    return res.success;
  } catch (err) {
    logDiag('playback', 'Fallback playlist.add failed', err);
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
  } catch (err) {
    logDiag('playback', 'createPlaylistWithTracks IPC failed', err);
    return false;
  }
}

export async function getAllPlaylists(): Promise<{
  success: boolean;
  playlists: PlaylistInfo[];
  error?: string;
}> {
  if (!fb.isAvailable()) return { success: false, playlists: [], error: 'Host unavailable' };
  try {
    const res = await fb.playlist.getAll();
    if (res.success && Array.isArray(res.playlists)) {
      return { success: true, playlists: res.playlists };
    }
    return {
      success: false,
      playlists: [],
      error: !res.success && 'error' in res ? res.error : 'Failed to load playlists',
    };
  } catch (err) {
    logDiag('playback', 'getAllPlaylists IPC failed', err);
    return {
      success: false,
      playlists: [],
      error: err instanceof Error ? err.message : 'Failed to load playlists',
    };
  }
}

export async function getPlaylistTrackCount(
  playlist: string | number,
): Promise<{ success: boolean; count: number; error?: string }> {
  if (!fb.isAvailable()) return { success: false, count: 0, error: 'Host unavailable' };
  try {
    const res = await fb.playlist.getCount(playlist);
    if (res.success) {
      return { success: true, count: res.count };
    }
    return {
      success: false,
      count: 0,
      error: 'error' in res ? res.error : 'Failed to query playlist count',
    };
  } catch (err) {
    logDiag('playback', 'getPlaylistTrackCount IPC failed', err);
    return {
      success: false,
      count: 0,
      error: err instanceof Error ? err.message : 'Failed to query playlist count',
    };
  }
}

export async function getPlaylistTracks(
  playlist: string | number,
  start: number,
  count: number,
): Promise<{
  success: boolean;
  tracks: PlaylistTrackPartial[];
  contentVersion?: string;
  error?: string;
}> {
  if (!fb.isAvailable()) return { success: false, tracks: [], error: 'Host unavailable' };
  try {
    const res = await fb.playlist.getTracks(playlist, start, count);
    if (res.success && Array.isArray(res.tracks)) {
      return {
        success: true,
        tracks: res.tracks,
        ...(typeof res.contentVersion === 'string' && res.contentVersion.length > 0
          ? { contentVersion: res.contentVersion }
          : {}),
      };
    }
    return {
      success: false,
      tracks: [],
      error: !res.success && 'error' in res ? res.error : 'Failed to load playlist tracks',
    };
  } catch (err) {
    logDiag('playback', 'getPlaylistTracks IPC failed', err);
    return {
      success: false,
      tracks: [],
      error: err instanceof Error ? err.message : 'Failed to load playlist tracks',
    };
  }
}

export async function setActivePlaylist(playlist: string | number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.playlist.setActive(playlist);
    return Boolean(res.success);
  } catch (err) {
    logDiag('playback', 'setActivePlaylist IPC failed', err);
    return false;
  }
}

export async function createPlaylist(
  name: string,
): Promise<{ success: boolean; index?: number; guid?: string; error?: string }> {
  if (!fb.isAvailable()) return { success: false, error: 'Host unavailable' };
  try {
    const res = await fb.playlist.create(name);
    if (res.success) {
      return { success: true, index: res.index, guid: res.guid };
    }
    return { success: false, error: 'error' in res ? res.error : 'Failed to create playlist' };
  } catch (err) {
    logDiag('playback', 'createPlaylist IPC failed', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to create playlist',
    };
  }
}

export async function createManagedAutoplaylist(
  name: string,
  query: string,
  sort?: string,
  keepSorted = true,
): Promise<{ success: boolean; playlistGuid?: string; error?: string }> {
  if (!fb.isAvailable()) return { success: false, error: 'Host unavailable' };
  try {
    const res = await fb.playlist.createManagedAutoplaylist(name, query, sort, keepSorted);
    if (res.success) {
      return { success: true, playlistGuid: res.playlistGuid };
    }
    return {
      success: false,
      error: 'error' in res ? res.error : 'Failed to create smart playlist',
    };
  } catch (err) {
    logDiag('playback', 'createManagedAutoplaylist IPC failed', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to create smart playlist',
    };
  }
}

export interface PlaylistMutationResult {
  success: boolean;
  contentVersion?: string;
  code?: string;
  error?: string;
}

export async function renamePlaylist(
  playlist: string | number,
  newName: string,
): Promise<{ success: boolean; error?: string }> {
  if (!fb.isAvailable()) return { success: false, error: 'Host unavailable' };
  try {
    const res = await fb.playlist.rename(playlist, newName);
    if (res.success) return { success: true };
    const errMsg = 'error' in res && res.error ? res.error : undefined;
    if (errMsg) logDiag('playback', 'renamePlaylist failed', errMsg);
    return { success: false, error: errMsg };
  } catch (err) {
    logDiag('playback', 'renamePlaylist IPC failed', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to rename playlist',
    };
  }
}

export async function duplicatePlaylist(
  playlist: string | number,
  newName?: string,
): Promise<{ success: boolean; index?: number; guid?: string; error?: string }> {
  if (!fb.isAvailable()) return { success: false, error: 'Host unavailable' };
  try {
    const res = await fb.playlist.duplicate(playlist, newName);
    if (res.success) {
      return { success: true, index: res.index, guid: res.guid };
    }
    const errMsg = 'error' in res && res.error ? res.error : undefined;
    if (errMsg) logDiag('playback', 'duplicatePlaylist failed', errMsg);
    return { success: false, error: errMsg };
  } catch (err) {
    logDiag('playback', 'duplicatePlaylist IPC failed', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to duplicate playlist',
    };
  }
}

export async function removePlaylist(playlist: string | number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.playlist.remove(playlist);
    return Boolean(res.success);
  } catch (err) {
    logDiag('playback', 'removePlaylist IPC failed', err);
    return false;
  }
}

export async function movePlaylistTracks(
  playlist: string | number,
  indices: number[],
  delta: number,
  expectedVersion?: string,
): Promise<PlaylistMutationResult> {
  if (!fb.isAvailable()) return { success: false, error: 'Host unavailable' };
  try {
    const res =
      expectedVersion !== undefined
        ? await fb.playlist.moveTracks(playlist, indices, delta, expectedVersion)
        : await fb.playlist.moveTracks(playlist, indices, delta);
    if (res.success) {
      return {
        success: true,
        ...(typeof res.contentVersion === 'string' && res.contentVersion.length > 0
          ? { contentVersion: res.contentVersion }
          : {}),
      };
    }
    const code = 'code' in res && typeof res.code === 'string' ? res.code : undefined;
    const error = 'error' in res && typeof res.error === 'string' ? res.error : undefined;
    logDiag('playback', 'movePlaylistTracks failed', formatApiFailureDetail({ code, error }));
    return { success: false, ...(code ? { code } : {}), ...(error ? { error } : {}) };
  } catch (err) {
    logDiag('playback', 'movePlaylistTracks IPC failed', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to move playlist tracks',
    };
  }
}

export async function removePlaylistTracks(
  playlist: string | number,
  indices: number[],
  expectedVersion?: string,
): Promise<PlaylistMutationResult> {
  if (!fb.isAvailable()) return { success: false, error: 'Host unavailable' };
  try {
    const res =
      expectedVersion !== undefined
        ? await fb.playlist.removeTracks(playlist, indices, expectedVersion)
        : await fb.playlist.removeTracks(playlist, indices);
    if (res.success) {
      return {
        success: true,
        ...(typeof res.contentVersion === 'string' && res.contentVersion.length > 0
          ? { contentVersion: res.contentVersion }
          : {}),
      };
    }
    const code = 'code' in res && typeof res.code === 'string' ? res.code : undefined;
    const error = 'error' in res && typeof res.error === 'string' ? res.error : undefined;
    logDiag('playback', 'removePlaylistTracks failed', formatApiFailureDetail({ code, error }));
    return { success: false, ...(code ? { code } : {}), ...(error ? { error } : {}) };
  } catch (err) {
    logDiag('playback', 'removePlaylistTracks IPC failed', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to remove playlist tracks',
    };
  }
}

export async function playPlaylistTrack(
  playlist: string | number,
  trackIndex: number,
): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.playlist.playTrack(playlist, trackIndex);
    return Boolean(res.success);
  } catch (err) {
    logDiag('playback', 'playPlaylistTrack IPC failed', err);
    return false;
  }
}

export async function getPlaybackOrder(): Promise<PlaybackOrder | null> {
  if (!fb.isAvailable()) return null;
  try {
    const res = await fb.player.getOrder();
    return res.success ? res.orderName : null;
  } catch (err) {
    logDiag('playback', 'getPlaybackOrder IPC failed', err);
    return null;
  }
}

export async function setPlaybackOrder(order: PlaybackOrder): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.player.setOrder(order);
    if (!res.success) {
      logDiag('playback', 'setPlaybackOrder returned unsuccessful response', res);
      return false;
    }
    return true;
  } catch (err) {
    logDiag('playback', 'setPlaybackOrder IPC failed', err);
    return false;
  }
}

export async function playPlaylistShuffled(
  playlist: string | number,
  trackIndex: number,
): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const orderRes = await fb.player.setOrder('shuffle-tracks');
    if (!orderRes.success) {
      logDiag('playback', 'playPlaylistShuffled failed to set shuffle order', orderRes);
      return false;
    }
    const res = await fb.playlist.playTrack(playlist, trackIndex);
    if (!res.success) {
      logDiag('playback', 'playPlaylistShuffled failed to start playback', res);
      return false;
    }
    return true;
  } catch (err) {
    logDiag('playback', 'playPlaylistShuffled IPC failed', err);
    return false;
  }
}

export function subscribePlaylistEvents(handlers: {
  onChange: () => void;
  onActivated?: () => void;
  onLockChanged?: () => void;
  onReordered?: () => void;
  onAutoplaylistConfigChanged?: () => void;
}): () => void {
  const attach = (): Array<() => void> => {
    const attached = [
      fb.on('playlist:created', handlers.onChange),
      fb.on('playlist:removed', handlers.onChange),
      fb.on('playlist:renamed', handlers.onChange),
      fb.on('playlist:itemsAdded', handlers.onChange),
      fb.on('playlist:itemsRemoved', handlers.onChange),
      fb.on('playlist:itemsReordered', handlers.onChange),
      fb.on('playlist:itemsReplaced', handlers.onChange),
      fb.on('playlist:lockChanged', handlers.onLockChanged ?? handlers.onChange),
      fb.on('playlist:reordered', handlers.onReordered ?? handlers.onChange),
      fb.on(
        'playlist:autoplaylistConfigChanged',
        handlers.onAutoplaylistConfigChanged ?? handlers.onChange,
      ),
    ];
    if (handlers.onActivated) {
      attached.push(fb.on('playlist:activated', handlers.onActivated));
    }
    return attached;
  };

  if (fb.isAvailable()) {
    const unsubs = attach();
    return () => {
      for (const u of unsubs) u();
    };
  }

  if (typeof fb.ready !== 'function') return () => {};
  let disposed = false;
  let unsubs: Array<() => void> = [];
  const readyPromise: Promise<unknown> = fb.ready();
  void readyPromise
    .then((readyResult) => {
      if (disposed || readyResult === false || !fb.isAvailable()) return;
      unsubs = attach();
    })
    .catch((err) => {
      if (!disposed) {
        logDiag('playback', 'Deferred playlist event subscription failed', err);
      }
    });

  return () => {
    disposed = true;
    for (const u of unsubs) u();
    unsubs = [];
  };
}

export async function getTrackRating(
  trackPath: string,
  subsong?: number,
): Promise<{ success: boolean; rating: number }> {
  if (!trackPath || !fb.isAvailable()) return { success: false, rating: 0 };
  try {
    const res = await fb.rating.get(trackPath, subsong ? { cueIndex: subsong } : undefined);
    if (res.success) {
      return { success: true, rating: res.rating || 0 };
    }
    return { success: false, rating: 0 };
  } catch (err) {
    logDiag('playback', 'getTrackRating IPC failed', err);
    return { success: false, rating: 0 };
  }
}

export async function setTrackRating(
  trackPath: string,
  rating: number,
  subsong?: number,
): Promise<boolean> {
  if (!trackPath || !fb.isAvailable()) return false;
  try {
    const res = await fb.rating.set(trackPath, rating, subsong ? { cueIndex: subsong } : undefined);
    if (res.success) {
      invalidateAlbumExtraMetaPaths([trackPath]);
      return true;
    }
    return false;
  } catch (err) {
    logDiag('playback', 'setTrackRating IPC failed', err);
    return false;
  }
}

export async function fetchTrackLyrics(
  trackPath: string,
): Promise<{ text: string; sourceLabel: string; hadError: boolean }> {
  if (!trackPath || !fb.isAvailable()) {
    return { text: '', sourceLabel: '', hadError: true };
  }

  let text = '';
  let sourceLabel = '';
  let hadError = false;

  try {
    const res = await fb.lyrics.get(trackPath);
    if (!res.success) {
      hadError = true;
    } else if (res.available && res.lyrics) {
      text = res.lyrics;
      sourceLabel = res.source === 'file' ? 'Sidecar File' : 'Embedded';
    }
  } catch (err) {
    logDiag('playback', 'lyrics.get IPC failed', err);
    hadError = true;
  }

  if (!text) {
    try {
      const fallback = await fb.artwork.getLyrics(trackPath);
      if (!fallback.success) {
        hadError = true;
      } else if (fallback.available && fallback.lyrics) {
        text = fallback.lyrics;
        sourceLabel = 'Embedded';
        hadError = false;
      }
    } catch (err) {
      logDiag('playback', 'artwork.getLyrics fallback IPC failed', err);
      hadError = true;
    }
  }

  return { text, sourceLabel, hadError };
}

export interface TrackLyricsExistsResult {
  success: boolean;
  exists: boolean;
  hasFileSidecar: boolean;
  sources: string[];
  error?: string;
}

export async function checkTrackLyricsExists(trackPath: string): Promise<TrackLyricsExistsResult> {
  if (!trackPath || !fb.isAvailable()) {
    return {
      success: false,
      exists: false,
      hasFileSidecar: false,
      sources: [],
      error: 'Host unavailable',
    };
  }
  try {
    const res = await fb.lyrics.exists(trackPath);
    if (res.success) {
      const sources = Array.isArray(res.sources) ? res.sources : [];
      const hasFileSidecar = sources.some((s) => typeof s === 'string' && s.startsWith('file:'));
      return {
        success: true,
        exists: Boolean(res.exists),
        hasFileSidecar,
        sources,
      };
    }
    const errMsg = 'error' in res && res.error ? res.error : 'Failed to check existing lyrics';
    logDiag('playback', 'lyrics.exists failed', errMsg);
    return {
      success: false,
      exists: false,
      hasFileSidecar: false,
      sources: [],
      error: errMsg,
    };
  } catch (err) {
    logDiag('playback', 'lyrics.exists IPC failed', err);
    return {
      success: false,
      exists: false,
      hasFileSidecar: false,
      sources: [],
      error: err instanceof Error ? err.message : 'Failed to check existing lyrics',
    };
  }
}

export async function saveTrackLyricsFile(trackPath: string, lyricsText: string): Promise<boolean> {
  if (!trackPath || !lyricsText.trim() || !fb.isAvailable()) return false;
  try {
    const res = await fb.lyrics.save(trackPath, lyricsText, { target: 'file' });
    return Boolean(res.success);
  } catch (err) {
    logDiag('playback', 'saveTrackLyricsFile IPC failed', err);
    return false;
  }
}

const HTTP_GET_TEXT_TIMEOUT_MS = 15_000;

export async function httpGetText(
  url: string,
  timeout = HTTP_GET_TEXT_TIMEOUT_MS,
): Promise<{ success: boolean; status?: number; body?: string; error?: string }> {
  if (!url || !fb.isAvailable()) return { success: false, error: 'Host unavailable' };
  try {
    const res = await fb.http.request(url, { timeout });
    if (
      res &&
      res.success === true &&
      typeof res.status === 'number' &&
      typeof res.body === 'string'
    ) {
      return { success: true, status: res.status, body: res.body };
    }
    const errMsg =
      res && typeof res === 'object' && 'error' in res && typeof res.error === 'string' && res.error
        ? res.error
        : 'Incomplete HTTP response';
    logDiag('playback', 'http.request returned invalid or incomplete response', errMsg);
    return { success: false, error: errMsg };
  } catch (err) {
    logDiag('playback', 'http.request IPC failed', err);
    return { success: false, error: err instanceof Error ? err.message : 'HTTP request failed' };
  }
}

export async function readTrackMetadata(trackKeyPath: string): Promise<{
  success: boolean;
  tags?: Record<string, unknown>;
  info?: {
    codec?: string;
    sampleRate?: number;
    bitrate?: number;
    channels?: number;
    duration?: number;
  };
  error?: string;
}> {
  if (!trackKeyPath || !fb.isAvailable()) return { success: false, error: 'Host unavailable' };
  try {
    const res = await fb.metadata.read(trackKeyPath);
    if (res.success) {
      return { success: true, tags: res.tags, info: res.info };
    }
    return { success: false, error: 'error' in res ? res.error : 'Failed to read metadata' };
  } catch (err) {
    logDiag('playback', 'metadata.read IPC failed', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to read metadata',
    };
  }
}

const METADATA_WRITE_TIMEOUT_MS = 15_000;

function normalizeMetadataPath(rawPath: string): string {
  return rawPath
    .trim()
    .replace(/^file:\/\/+/i, '')
    .replace(/\//g, '\\')
    .replace(/\|subsong:\d+$/i, '')
    .toLowerCase();
}

function extractSubsongFromPath(rawPath: string): number {
  const m = rawPath.match(/\|subsong:(\d+)$/i);
  return m ? parseInt(m[1], 10) : 0;
}

export async function writeTrackMetadata(
  trackPath: string,
  tags: Record<string, string | string[]>,
  subsong?: number,
): Promise<{ success: boolean; error?: string }> {
  if (!trackPath || !fb.isAvailable()) return { success: false, error: 'Host unavailable' };

  const targetPaths = new Set<string>([normalizeMetadataPath(trackPath)]);
  let expectedSubsong =
    typeof subsong === 'number' && Number.isFinite(subsong) && subsong >= 0
      ? Math.trunc(subsong)
      : extractSubsongFromPath(trackPath);

  let resolveEvent: ((ev: MetadataWriteCompletePayload) => void) | null = null;
  const earlyEvents: MetadataWriteCompletePayload[] = [];

  const matchesEvent = (ev: MetadataWriteCompletePayload): boolean => {
    if (!ev || ev.operation !== 'write') return false;
    const evPathNorm = typeof ev.path === 'string' ? normalizeMetadataPath(ev.path) : '';
    if (!evPathNorm || !targetPaths.has(evPathNorm)) return false;
    const evSubsong =
      typeof ev.subsong === 'number' ? ev.subsong : extractSubsongFromPath(ev.path || '');
    return evSubsong === expectedSubsong;
  };

  // Subscribe BEFORE invoking fb.metadata.write so fast completions are never missed
  const unsub = fb.on('metadata:writeComplete', (ev) => {
    if (!ev || ev.operation !== 'write') return;
    if (resolveEvent) {
      if (matchesEvent(ev)) {
        const cb = resolveEvent;
        resolveEvent = null;
        cb(ev);
      }
    } else {
      earlyEvents.push(ev);
    }
  });

  let timerId: ReturnType<typeof setTimeout> | null = null;
  try {
    const res = await fb.metadata.write(
      trackPath,
      tags,
      subsong && subsong > 0 ? { cueIndex: subsong } : undefined,
    );

    if (!res.success) {
      const errMsg = 'error' in res && res.error ? res.error : 'Failed to write metadata';
      logDiag('playback', 'metadata.write rejected by host', errMsg);
      return { success: false, error: errMsg };
    }

    if (res.path) targetPaths.add(normalizeMetadataPath(res.path));
    if (res.handlePath) targetPaths.add(normalizeMetadataPath(res.handlePath));
    if (typeof res.subsong === 'number' && Number.isFinite(res.subsong)) {
      expectedSubsong = res.subsong;
    }

    // No host write dispatched (e.g. "No tags to update"): clean return without hanging or invalidating cache
    if (res.dispatched !== true) {
      return { success: true };
    }

    const matchedEarly = earlyEvents.find(matchesEvent);
    const completion =
      matchedEarly ??
      (await new Promise<MetadataWriteCompletePayload>((resolve, reject) => {
        resolveEvent = resolve;
        timerId = setTimeout(() => {
          resolveEvent = null;
          reject(new Error('Metadata write timed out awaiting metadata:writeComplete'));
        }, METADATA_WRITE_TIMEOUT_MS);
      }));

    if (completion.success === true) {
      invalidateAlbumExtraMetaPaths([trackPath]);
      return { success: true };
    }

    const failMsg =
      completion.status === 'aborted'
        ? 'Metadata write aborted'
        : `Metadata write failed (${completion.status || 'error'}, code ${completion.code})`;
    logDiag('playback', 'metadata:writeComplete reported failure', failMsg);
    return { success: false, error: failMsg };
  } catch (err) {
    logDiag('playback', 'metadata.write IPC failed', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to write metadata',
    };
  } finally {
    resolveEvent = null;
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    unsub();
  }
}

export async function showFileInExplorer(filePath: string): Promise<boolean> {
  if (!filePath || !fb.isAvailable()) return false;
  try {
    const res = await fb.shell.showInExplorer(filePath);
    return Boolean(res.success);
  } catch (err) {
    logDiag('playback', 'shell.showInExplorer IPC failed', err);
    return false;
  }
}

export async function getArtworkUrlByPath(
  trackPath: string,
  type: AlbumArtType = 'front',
  maxSize = 0,
): Promise<string | null> {
  if (!trackPath || !fb.isAvailable()) return null;
  try {
    const res = await fb.artwork.getFb2kUrlByPath(trackPath, type, { maxSize });
    return res.success && res.available && res.dataUrl ? res.dataUrl : null;
  } catch (err) {
    logDiag('playback', 'artwork.getFb2kUrlByPath IPC failed', err);
    return null;
  }
}

export async function getAvailableTrackArtwork(
  trackPath: string,
): Promise<Array<{ type: string; source: string }>> {
  if (!trackPath || !fb.isAvailable()) return [];
  try {
    const res = await fb.artwork.getAvailableArtwork(trackPath);
    return res.success && Array.isArray(res.artworks) ? res.artworks : [];
  } catch (err) {
    logDiag('playback', 'artwork.getAvailableArtwork IPC failed', err);
    return [];
  }
}

export async function getAlbumFolderImages(
  dirPath: string,
): Promise<Array<{ name: string; path: string; size: number }>> {
  if (!dirPath || !fb.isAvailable()) return [];
  try {
    const res = await fb.artwork.getFolderImages(dirPath);
    return res.success && Array.isArray(res.images) ? res.images : [];
  } catch (err) {
    logDiag('playback', 'artwork.getFolderImages IPC failed', err);
    return [];
  }
}

export async function readBinaryFileBase64(
  filePath: string,
): Promise<{ success: boolean; content?: string; error?: string }> {
  if (!filePath || !fb.isAvailable()) return { success: false, error: 'Host unavailable' };
  try {
    const res = await fb.file.read(filePath, { encoding: 'binary' });
    if (res.success && res.content) {
      return { success: true, content: res.content };
    }
    return { success: false, error: !res.success && 'error' in res ? res.error : 'Empty file' };
  } catch (err) {
    logDiag('playback', 'file.read binary IPC failed', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to read binary file',
    };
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
  } catch (err) {
    logDiag('playback', 'showNativeContextMenu IPC failed', err);
    return false;
  }
}

export async function showNowPlayingContextMenu(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.menu.showNativePopup({ mode: 'nowPlaying' });
    return res.success;
  } catch (err) {
    logDiag('playback', 'showNowPlayingContextMenu IPC failed', err);
    return false;
  }
}

function formatApiFailureDetail(res: { code?: string; error?: string }): string {
  const parts: string[] = [];
  if (res.code) parts.push(res.code);
  if (res.error) parts.push(res.error);
  return parts.join(': ') || 'Unknown error';
}

export async function openPreferences(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.misc.showPreferences();
    if (!res.success) {
      logDiag('playback', 'misc.showPreferences failed', formatApiFailureDetail(res));
      return false;
    }
    return true;
  } catch (err) {
    logDiag('playback', 'misc.showPreferences IPC failed', err);
    return false;
  }
}

export async function openLibraryPreferences(): Promise<void> {
  if (!fb.isAvailable()) return;
  try {
    const res = await fb.config.showLibraryPreferences();
    if (!res.success) {
      logDiag(
        'playback',
        'config.showLibraryPreferences failed; falling back to Preferences',
        formatApiFailureDetail(res),
      );
      await openPreferences();
    }
  } catch (err) {
    logDiag(
      'playback',
      'config.showLibraryPreferences IPC failed; falling back to Preferences',
      err,
    );
    await openPreferences();
  }
}

export const TRACK_TECH_FIELD_SEP = '<<ATELIER_SEP>>';

export interface FetchTrackTechOptions {
  /**
   * When true, evaluates `%bitrate%` against the currently playing item (with fallback
   * to `$info(bitrate)`) so VBR streams report live dynamic bitrates.
   */
  useDynamicBitrate?: boolean;
}

export async function fetchTrackTechInfo(
  track: Track,
  options?: FetchTrackTechOptions,
): Promise<TrackTechBadge> {
  const base: TrackTechBadge = {
    codec: (track.codec || '').trim().toUpperCase(),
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
    const bitrateExpr = options?.useDynamicBitrate
      ? '$if2(%bitrate%,$info(bitrate))'
      : '$info(bitrate)';
    const pattern = [
      '$info(bitspersample)',
      '$info(encoding)',
      '$info(codec_profile)',
      bitrateExpr,
      '$info(samplerate)',
      '$info(codec)',
      '$info(channels)',
    ].join(TRACK_TECH_FIELD_SEP);

    const res = options?.useDynamicBitrate
      ? await fb.titleformat.eval(pattern)
      : await fb.titleformat.eval(pattern, evalPath);

    if (res.success && res.result) {
      const [bpsStr, encoding, profile, brStr, srStr, codecStr, channelsStr] =
        res.result.split(TRACK_TECH_FIELD_SEP);
      const parsedBps = parseInt(bpsStr ?? '', 10);
      if (Number.isFinite(parsedBps) && parsedBps > 0) base.bitDepth = parsedBps;
      if (encoding && encoding.trim()) base.encoding = encoding.trim();
      if (profile && profile.trim()) base.profile = profile.trim();
      const parsedBr = parseInt(brStr ?? '', 10);
      if (Number.isFinite(parsedBr) && parsedBr > 0) base.bitrate = parsedBr;
      const parsedSr = parseInt(srStr ?? '', 10);
      if (Number.isFinite(parsedSr) && parsedSr > 0) base.sampleRate = parsedSr;
      if (codecStr && codecStr.trim()) base.codec = codecStr.trim().toUpperCase();
      const parsedCh = parseInt(channelsStr ?? '', 10);
      if (Number.isFinite(parsedCh) && parsedCh > 0) base.channels = parsedCh;
    }
  } catch (err) {
    logDiag('playback', 'fetchTrackTechInfo titleformat eval failed', err);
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
const MAX_TRACK_EXPLICIT_CACHE = 2000;
let albumMetaGen = 0;
const albumMetaCache = new Map<string, AlbumExtraMeta>();
const albumMetaTrackPaths = new Map<string, Set<string>>();
const albumMetaInFlight = new Map<string, Promise<AlbumExtraMeta>>();
const trackExplicitCache = new Map<string, boolean>();

function setTrackExplicitCached(key: string, val: boolean): void {
  if (trackExplicitCache.has(key)) {
    trackExplicitCache.delete(key);
  } else if (trackExplicitCache.size >= MAX_TRACK_EXPLICIT_CACHE) {
    const oldest = trackExplicitCache.keys().next().value;
    if (oldest !== undefined) trackExplicitCache.delete(oldest);
  }
  trackExplicitCache.set(key, val);
}

export function clearAlbumExtraMetaCache(): void {
  albumMetaGen++;
  albumMetaCache.clear();
  albumMetaTrackPaths.clear();
  albumMetaInFlight.clear();
  trackExplicitCache.clear();
}

export function invalidateAlbumExtraMetaPaths(paths: string[]): void {
  if (paths.length === 0) return;
  albumMetaGen++;
  albumMetaInFlight.clear();
  const pathSet = new Set(paths.map((p) => p.trim().toLowerCase()));
  for (const key of trackExplicitCache.keys()) {
    const base = key.split('|subsong:')[0].trim().toLowerCase();
    if (pathSet.has(base)) {
      trackExplicitCache.delete(key);
    }
  }
  // Album extra meta is cheap to re-evaluate lazily when opened; drop any cache entry whose tracks changed
  for (const [albumId, meta] of albumMetaCache.entries()) {
    const trackedPaths = albumMetaTrackPaths.get(albumId);
    const matchesTracked = trackedPaths
      ? Array.from(pathSet).some((p) => trackedPaths.has(p))
      : false;
    if (matchesTracked) {
      albumMetaCache.delete(albumId);
      albumMetaTrackPaths.delete(albumId);
      continue;
    }
    const metaKeys = [
      ...Object.keys(meta.explicitByPath),
      ...Object.keys(meta.bitDepthByPath),
      ...Object.keys(meta.encodingByPath),
      ...Object.keys(meta.ratingByPath),
    ];
    if (metaKeys.some((k) => pathSet.has(k.split('|subsong:')[0].trim().toLowerCase()))) {
      albumMetaCache.delete(albumId);
      albumMetaTrackPaths.delete(albumId);
    }
  }
}

export async function fetchAlbumExtraMeta(
  albumId: string,
  tracks: Track[],
): Promise<AlbumExtraMeta> {
  const cached = albumMetaCache.get(albumId);
  if (cached) return cached;

  const existingPromise = albumMetaInFlight.get(albumId);
  if (existingPromise) return existingPromise;

  const empty: AlbumExtraMeta = {
    explicitByPath: {},
    bitDepthByPath: {},
    encodingByPath: {},
    ratingByPath: {},
    releaseDateFormatted: formatAppleReleaseDate(tracks[0]?.date),
    copyrightLine: '',
    dynamicRange: '',
    albumGain: '',
    composerLine: '',
    catalogNumber: '',
  };

  if (!fb.isAvailable() || tracks.length === 0) return empty;

  const gen = albumMetaGen;
  const run = async (): Promise<AlbumExtraMeta> => {
    try {
      const paths = tracks.map(trackKey);
      const res = await fb.titleformat.evalFieldsBatch(paths, {
        advisory:
          '$if2(%itunesadvisory%,$if2(%explicit%,$if2(%advisory%,$if2(%contentadvisory%,%parental_advisory%))))',
        copyright: '$if2(%copyright%,%cprt%)',
        publisher: '$if2(%publisher%,$if2(%organization%,%label%))',
        releaseDate: '$if2(%release date%,$if2(%original release date%,$if2(%date%,%year%)))',
        bitDepth: '$info(bitspersample)',
        encoding: '$info(encoding)',
        dr: '$if2(%ALBUM DYNAMIC RANGE%,$if2(%DYNAMIC RANGE%,$if2(%ALBUM DR%,%DR%)))',
        albumGain: '%replaygain_album_gain%',
        composer: '%composer%',
        catalog: '$if2(%catalognumber%,$if2(%catalog%,%catalog #%))',
        rating: '$if2(%rating%,%RATING%)',
      });

      if (!res.success || !Array.isArray(res.results)) {
        if (!res.success) {
          logDiag(
            'playback',
            'fetchAlbumExtraMeta titleformat.evalFieldsBatch failed',
            'error' in res && res.error ? res.error : 'Unknown error',
          );
        }
        return empty;
      }

      const explicitByPath: Record<string, boolean> = {};
      const bitDepthByPath: Record<string, number | null> = {};
      const encodingByPath: Record<string, string> = {};
      const ratingByPath: Record<string, number> = {};
      const composers = new Set<string>();
      let bestDate = '';
      let bestCopyright = '';
      let bestPublisher = '';
      let dynamicRange = '';
      let albumGain = '';
      let catalogNumber = '';
      let hasUnavailableInfo = false;

      for (let i = 0; i < res.results.length; i++) {
        const row = res.results[i];
        const key = paths[i] || row.path;
        if (!row.success || row.infoAvailable === false) {
          if (row.infoAvailable === false) hasUnavailableInfo = true;
          continue;
        }

        const isExp = parseExplicitValue(row.advisory);
        if (gen === albumMetaGen) {
          setTrackExplicitCached(key, isExp);
        }
        if (isExp) {
          explicitByPath[key] = true;
        }

        const bps = parseInt(row.bitDepth || '', 10);
        if (Number.isFinite(bps) && bps > 0) {
          bitDepthByPath[key] = bps;
        }

        const enc = (row.encoding || '').trim().toLowerCase();
        if (enc) {
          encodingByPath[key] = enc;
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
        encodingByPath,
        ratingByPath,
        releaseDateFormatted: formatAppleReleaseDate(bestDate || tracks[0]?.date),
        copyrightLine,
        dynamicRange,
        albumGain,
        composerLine: Array.from(composers).join(', '),
        catalogNumber,
      };

      if (gen === albumMetaGen && !hasUnavailableInfo) {
        if (albumMetaCache.size >= MAX_ALBUM_META_CACHE) {
          const oldest = albumMetaCache.keys().next().value;
          if (oldest !== undefined) {
            albumMetaCache.delete(oldest);
            albumMetaTrackPaths.delete(oldest);
          }
        }
        albumMetaCache.set(albumId, meta);
        albumMetaTrackPaths.set(
          albumId,
          new Set(tracks.map((t) => t.path.trim().toLowerCase()).filter(Boolean)),
        );
      }
      return meta;
    } catch (err) {
      logDiag('playback', 'fetchAlbumExtraMeta IPC failed', err);
      return empty;
    }
  };

  const promise: Promise<AlbumExtraMeta> = run().finally(() => {
    if (albumMetaInFlight.get(albumId) === promise) {
      albumMetaInFlight.delete(albumId);
    }
  });
  albumMetaInFlight.set(albumId, promise);
  return promise;
}

export async function fetchTrackExplicit(track: Pick<Track, 'path' | 'subsong'>): Promise<boolean> {
  if (!fb.isAvailable() || !track.path) return false;
  const key = trackKey(track);
  const cached = trackExplicitCache.get(key);
  if (cached !== undefined) return cached;

  const gen = albumMetaGen;
  try {
    const res = await fb.titleformat.eval(
      '$if2(%itunesadvisory%,$if2(%explicit%,$if2(%advisory%,$if2(%contentadvisory%,%parental_advisory%))))',
      key,
    );
    if (!res.success) {
      logDiag(
        'playback',
        'fetchTrackExplicit titleformat.eval failed',
        'error' in res && res.error ? res.error : 'Unknown error',
      );
      return false;
    }
    if (res.infoAvailable === false) {
      return false;
    }
    const val = parseExplicitValue(res.result);
    if (gen === albumMetaGen) {
      setTrackExplicitCached(key, val);
    }
    return val;
  } catch (err) {
    logDiag('playback', 'fetchTrackExplicit IPC failed', err);
    return false;
  }
}

export async function fetchTrackEncodings(keys: string[]): Promise<Record<string, string>> {
  if (!fb.isAvailable() || keys.length === 0) return {};
  try {
    const res = await fb.titleformat.evalFieldsBatch(keys, { encoding: '$info(encoding)' });
    if (!res.success || !Array.isArray(res.results)) {
      if (!res.success) {
        logDiag(
          'playback',
          'fetchTrackEncodings titleformat.evalFieldsBatch failed',
          'error' in res && res.error ? res.error : 'Unknown error',
        );
      }
      return {};
    }
    const out: Record<string, string> = {};
    for (let i = 0; i < res.results.length; i++) {
      const row = res.results[i];
      if (!row.success || row.infoAvailable === false) continue;
      const k = keys[i] || row.path;
      const enc = (row.encoding || '').trim().toLowerCase();
      if (enc) {
        out[k] = enc;
      }
    }
    return out;
  } catch (err) {
    logDiag('playback', 'fetchTrackEncodings IPC failed', err);
    return {};
  }
}
