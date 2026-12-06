import { useCallback, useEffect, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import type { PlaylistTrackPartial, QueueItem } from 'foo-webview-sdk';
import { pruneInternalQueuePlaylistIfIdle } from '@/services/fbActions';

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

  const includeRef = useRef(includePlaylist);
  includeRef.current = includePlaylist;
  const seqRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  const refresh = useCallback(
    async (withPlaylist = includeRef.current) => {
      if (!fb.isAvailable()) return;
      const seq = ++seqRef.current;
      try {
        const qRes = await fb.queue.get();
        if (seq !== seqRef.current) return;
        if (qRes.success) {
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
        if (seq !== seqRef.current) return;

        const plIdx =
          plRes.success && plRes.found && typeof plRes.playlist === 'number' && plRes.playlist >= 0
            ? plRes.playlist
            : 0;
        setPlayingPlaylistIndex(plIdx);

        const curIdx =
          idxRes.success && idxRes.found && typeof idxRes.index === 'number' && idxRes.index >= 0
            ? idxRes.index
            : -1;

        if (playlistScope === 'upcoming') {
          const startFrom = curIdx >= 0 ? curIdx + 1 : 0;
          const tracksRes = await fb.playlist.getTracks(plIdx, startFrom, 20);
          if (seq !== seqRef.current) return;
          setPlaylistTracks(
            tracksRes.success && Array.isArray(tracksRes.tracks) ? tracksRes.tracks : [],
          );
          return;
        }

        const countRes = await fb.playlist.getCount(plIdx);
        if (seq !== seqRef.current) return;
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
        const tracksRes = await fb.playlist.getTracks(plIdx, start, count);
        if (seq !== seqRef.current) return;
        setPlaylistTracks(
          tracksRes.success && Array.isArray(tracksRes.tracks) ? tracksRes.tracks : [],
        );
      } catch {
        // Non-fatal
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
        void refresh(includeRef.current);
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
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      for (const u of unsubs) u();
    };
  }, [refresh]);

  const removeQueueItem = useCallback(
    async (queueIndex: number) => {
      if (!fb.isAvailable()) return;
      await fb.queue.remove(queueIndex);
      await refresh(includeRef.current);
    },
    [refresh],
  );

  const clearQueue = useCallback(async () => {
    if (!fb.isAvailable()) return;
    await fb.queue.clear();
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
