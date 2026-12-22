import { useCallback, useEffect, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import type { PlaylistTrackPartial, QueueItem } from 'foo-webview-sdk';
import { pruneInternalQueuePlaylistIfIdle } from '@/services/fbActions';
import { logDiag } from '@/services/diagLog';

export interface QueueDataOptions {
  /** Whether to also fetch tracks from the currently playing playlist. */
  includePlaylist: boolean;
  /** `'upcoming'` fetches next 20 tracks after current index; `'window'` fetches full playlist (up to 1000, or a 600-track window centered around current index). */
  playlistScope: 'upcoming' | 'window';
  /** Optional key tuple to trigger re-fetch when active track changes. */
  trackSignature?: string;
}

const MAX_FULL_PLAYLIST_FETCH = 1000;
const WINDOW_BEFORE_CURRENT = 120;
const WINDOW_TOTAL_COUNT = 600;

export function useQueueData({ includePlaylist, playlistScope, trackSignature }: QueueDataOptions) {
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [playlistTracks, setPlaylistTracks] = useState<PlaylistTrackPartial[]>([]);
  const [playingPlaylistIndex, setPlayingPlaylistIndex] = useState<number>(0);

  const mountedRef = useRef(true);
  const includeRef = useRef(includePlaylist);
  includeRef.current = includePlaylist;
  const seqRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const queueVersionRef = useRef<string | undefined>(undefined);

  const bumpSeq = useCallback(() => {
    seqRef.current += 1;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      bumpSeq();
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [bumpSeq]);

  const refresh = useCallback(
    async (withPlaylist = includeRef.current) => {
      if (!fb.isAvailable()) return;
      const seq = ++seqRef.current;
      const isStale = () => !mountedRef.current || seq !== seqRef.current;
      try {
        const qRes = await fb.queue.get();
        if (isStale()) return;
        if (qRes.success) {
          queueVersionRef.current =
            typeof qRes.contentVersion === 'string' && qRes.contentVersion.length > 0
              ? qRes.contentVersion
              : undefined;
          setQueueItems(qRes.items);
          if (qRes.items.length === 0) {
            void pruneInternalQueuePlaylistIfIdle();
          }
        }

        if (!withPlaylist) return;

        const [plRes, idxRes] = await Promise.all([
          fb.player.getPlayingPlaylist(),
          fb.player.getCurrentTrackIndex(false),
        ]);
        if (isStale()) return;

        if (!plRes.success || !plRes.found || !plRes.playlistGuid) {
          setPlayingPlaylistIndex(-1);
          setPlaylistTracks([]);
          return;
        }

        const plGuid = plRes.playlistGuid;
        const plIdx =
          typeof plRes.playlist === 'number' && plRes.playlist >= 0 ? plRes.playlist : 0;
        setPlayingPlaylistIndex(plIdx);

        const curIdx =
          idxRes.success && idxRes.found && typeof idxRes.index === 'number' && idxRes.index >= 0
            ? idxRes.index
            : -1;

        if (playlistScope === 'upcoming') {
          const startFrom = curIdx >= 0 ? curIdx + 1 : 0;
          const tracksRes = await fb.playlist.getTracks(plGuid, startFrom, 20);
          if (isStale()) return;
          setPlaylistTracks(
            tracksRes.success && Array.isArray(tracksRes.tracks) ? tracksRes.tracks : [],
          );
          return;
        }

        const countRes = await fb.playlist.getCount(plGuid);
        if (isStale()) return;
        const total = countRes.success ? countRes.count : 0;
        if (total <= 0) {
          setPlaylistTracks([]);
          return;
        }

        let start = 0;
        let count = total;
        if (total > MAX_FULL_PLAYLIST_FETCH) {
          start = curIdx >= 0 ? Math.max(0, curIdx - WINDOW_BEFORE_CURRENT) : 0;
          count = Math.min(WINDOW_TOTAL_COUNT, total - start);
        }
        const tracksRes = await fb.playlist.getTracks(plGuid, start, count);
        if (isStale()) return;
        setPlaylistTracks(
          tracksRes.success && Array.isArray(tracksRes.tracks) ? tracksRes.tracks : [],
        );
      } catch (err) {
        if (!isStale()) {
          logDiag('playback', 'Failed to refresh playback queue data', err);
        }
      }
    },
    [playlistScope],
  );

  useEffect(() => {
    void refresh(includePlaylist);
  }, [refresh, includePlaylist, trackSignature]);

  useEffect(() => {
    if (!fb.isAvailable()) return;
    const schedule = () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (mountedRef.current) {
          void refresh(includeRef.current);
        }
      }, 120);
    };
    const unsubs = [
      fb.on('playback:queueChanged', schedule),
      fb.on('playback:trackChanged', schedule),
      fb.on('playlist:itemsAdded', schedule),
      fb.on('playlist:itemsRemoved', schedule),
      fb.on('playlist:itemsReordered', schedule),
      fb.on('playlist:itemsReplaced', schedule),
    ];
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      for (const u of unsubs) u();
    };
  }, [refresh]);

  const removeQueueItem = useCallback(
    async (queueIndex: number): Promise<void> => {
      if (!fb.isAvailable()) {
        const err = new Error('foobar2000 host unavailable');
        logDiag('playback', 'Remove queue item failed: host unavailable', err);
        throw err;
      }
      let res;
      try {
        const expectedVersion = queueVersionRef.current;
        res =
          expectedVersion !== undefined
            ? await fb.queue.remove(queueIndex, expectedVersion)
            : await fb.queue.remove(queueIndex);
      } catch (err) {
        logDiag('playback', 'Remove queue item IPC failed', err);
        throw err instanceof Error ? err : new Error('Failed to remove item from queue');
      }
      if (!res.success) {
        const err = new Error(
          ('error' in res && typeof res.error === 'string' && res.error) ||
            'Failed to remove item from queue',
        );
        logDiag('playback', 'Remove queue item IPC returned unsuccessful response', err);
        await refresh(includeRef.current);
        throw err;
      }
      await refresh(includeRef.current);
    },
    [refresh],
  );

  const clearQueue = useCallback(async (): Promise<void> => {
    if (!fb.isAvailable()) {
      const err = new Error('foobar2000 host unavailable');
      logDiag('playback', 'Clear queue failed: host unavailable', err);
      throw err;
    }
    let res;
    try {
      res = await fb.queue.clear();
    } catch (err) {
      logDiag('playback', 'Clear queue IPC failed', err);
      throw err instanceof Error ? err : new Error('Failed to clear playback queue');
    }
    if (!res.success) {
      const err = new Error(
        ('error' in res && typeof res.error === 'string' && res.error) ||
          'Failed to clear playback queue',
      );
      logDiag('playback', 'Clear queue IPC returned unsuccessful response', err);
      throw err;
    }
    await refresh(includeRef.current);
  }, [refresh]);

  return {
    queueItems,
    playlistTracks,
    playingPlaylistIndex,
    refreshQueueData: refresh,
    removeQueueItem,
    clearQueue,
  };
}
