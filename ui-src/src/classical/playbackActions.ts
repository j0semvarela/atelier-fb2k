import type { PlaybackOrder } from 'foo-webview-sdk';
import {
  getPlaybackOrder,
  isHostAvailable,
  playAlbumTracks,
  playTracksNext,
  queueTracks,
  setPlaybackOrder,
} from '@/services/fbActions';
import type { ClassicalRecordingEntry } from './types';

export const SHUFFLE_PAUSED_TOAST = 'Shuffle paused for work playback';

export interface PlayClassicalWorkResult {
  ok: boolean;
  shuffleDisabled: boolean;
}

const SHUFFLE_ORDERS: ReadonlySet<PlaybackOrder> = new Set<PlaybackOrder>([
  'random',
  'shuffle-tracks',
  'shuffle-albums',
  'shuffle-folders',
]);

/**
 * Returns true when the given foobar2000 playback order shuffles or randomizes tracks,
 * which would break strict sequential movement continuity inside a classical work.
 */
export function isShuffleOrder(order: PlaybackOrder): boolean {
  return SHUFFLE_ORDERS.has(order);
}

/**
 * Plays all movements of a classical recording in strict precalculated sequential order
 * (gapless, without overwriting user playlists). If foobar2000 currently has a shuffle
 * or random playback order enabled, switches it to `'default'` before starting playback.
 */
export async function playClassicalWork(
  recording: ClassicalRecordingEntry,
  startMovementIndex = 0,
): Promise<PlayClassicalWorkResult> {
  const tracks = recording.movements.map((m) => m.track.track);
  if (tracks.length === 0 || !isHostAvailable()) {
    return { ok: false, shuffleDisabled: false };
  }

  const safeStart = Number.isFinite(startMovementIndex)
    ? Math.max(0, Math.min(Math.trunc(startMovementIndex), tracks.length - 1))
    : 0;

  let shuffleDisabled = false;
  const currentOrder = await getPlaybackOrder();
  if (currentOrder && isShuffleOrder(currentOrder)) {
    shuffleDisabled = await setPlaybackOrder('default');
  }

  const ok = await playAlbumTracks(tracks, safeStart);
  return { ok, shuffleDisabled };
}

/**
 * Appends all movements of a classical recording to the playback queue in strict order.
 */
export async function queueClassicalWork(recording: ClassicalRecordingEntry): Promise<boolean> {
  const tracks = recording.movements.map((m) => m.track.track);
  if (tracks.length === 0 || !isHostAvailable()) return false;
  return queueTracks(tracks);
}

/**
 * Inserts all movements of a classical recording at the front of the playback queue
 * in strict order so the work plays next.
 */
export async function playClassicalWorkNext(recording: ClassicalRecordingEntry): Promise<boolean> {
  const tracks = recording.movements.map((m) => m.track.track);
  if (tracks.length === 0 || !isHostAvailable()) return false;
  return playTracksNext(tracks);
}
