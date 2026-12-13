import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaylistTrackPartial, QueueItem, Track } from 'foo-webview-sdk';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Trash2 } from 'lucide-react';
import { CoverArt } from '@/components/CoverArt';
import { SyncedLyricsPanel } from '@/components/SyncedLyricsPanel';
import { formatDuration, trackKey } from '@/utils/format';
import {
  fetchTrackLyrics,
  isHostAvailable,
  playPlaylistTrack,
  playQueueItemNow,
  showNativeContextMenu,
} from '@/services/fbActions';

interface CachedLyricsEntry {
  text: string;
  sourceLabel: string;
}

const MAX_LYRICS_CACHE = 150;
const lyricsCache = new Map<string, CachedLyricsEntry>();

function setLyricsCached(path: string, entry: CachedLyricsEntry): void {
  if (lyricsCache.has(path)) {
    lyricsCache.delete(path);
  } else if (lyricsCache.size >= MAX_LYRICS_CACHE) {
    const oldest = lyricsCache.keys().next().value;
    if (oldest !== undefined) lyricsCache.delete(oldest);
  }
  lyricsCache.set(path, entry);
}

interface NowPlayingSidePanelProps {
  mode: 'queue' | 'lyrics';
  track: Track | null;
  currentKey: string | null;
  queueItems: QueueItem[];
  playingListTracks: PlaylistTrackPartial[];
  playingPlaylistIndex: number;
  cacheVersion: number;
  onClearQueue: () => Promise<void>;
  onSeek: (sec: number) => Promise<void>;
  onToast?: (msg: string) => void;
}

export const NowPlayingSidePanel: React.FC<NowPlayingSidePanelProps> = React.memo(
  ({
    mode,
    track,
    currentKey,
    queueItems,
    playingListTracks,
    playingPlaylistIndex,
    cacheVersion,
    onClearQueue,
    onSeek,
    onToast,
  }) => {
    const listRef = useRef<HTMLDivElement>(null);
    const [lyricsText, setLyricsText] = useState<string>('');
    const [lyricsSource, setLyricsSource] = useState<string>('');
    const [lyricsLoading, setLyricsLoading] = useState(false);

    // Clear stale lyrics immediately whenever the active track changes
    useEffect(() => {
      setLyricsText('');
      setLyricsSource('');
    }, [track?.path]);

    // Lazy-load Lyrics (embedded tags + sidecar .lrc/.txt files) when Lyrics tab is active
    useEffect(() => {
      let active = true;
      const path = track?.path;
      if (!path || mode !== 'lyrics' || !isHostAvailable()) {
        setLyricsLoading(false);
        return;
      }

      const cached = lyricsCache.get(path);
      if (cached !== undefined) {
        lyricsCache.delete(path);
        lyricsCache.set(path, cached);
        setLyricsText(cached.text);
        setLyricsSource(cached.sourceLabel);
        setLyricsLoading(false);
        return;
      }

      setLyricsLoading(true);
      void (async () => {
        const { text, sourceLabel, hadError } = await fetchTrackLyrics(path);
        if (text || !hadError) {
          setLyricsCached(path, { text, sourceLabel });
        }
        if (active) {
          setLyricsText(text);
          setLyricsSource(sourceLabel);
          setLyricsLoading(false);
        }
      })();

      return () => {
        active = false;
      };
    }, [track?.path, mode]);

    const handleLyricsFetched = useCallback(
      (text: string, source: string, fetchedPath: string) => {
        if (fetchedPath) {
          setLyricsCached(fetchedPath, { text, sourceLabel: source });
        }
        if (track?.path === fetchedPath) {
          setLyricsText(text);
          setLyricsSource(source);
        }
      },
      [track?.path],
    );

    const rowVirtualizer = useVirtualizer({
      count: mode === 'queue' ? playingListTracks.length : 0,
      getScrollElement: () => listRef.current,
      estimateSize: () => 52,
      overscan: 8,
    });

    return (
      <aside
        className={`np-side-panel ${mode === 'lyrics' ? 'is-frameless-lyrics' : 'is-queue-panel'}`}
      >
        {mode === 'queue' && (
          <div className="np-side-header">
            <span>Playing Next</span>
            {queueItems.length > 0 && (
              <button
                type="button"
                className="np-text-btn"
                onClick={() => {
                  void Promise.resolve(onClearQueue()).catch(() => {
                    onToast?.('Failed to clear playback queue');
                  });
                }}
              >
                <Trash2 size={12} />
                <span>Clear ({queueItems.length})</span>
              </button>
            )}
          </div>
        )}

        {mode === 'queue' ? (
          <div className="np-queue-body">
            {queueItems.length > 0 && (
              <div className="np-queue-block">
                <div className="np-block-header">
                  <span>Queued ({queueItems.length})</span>
                </div>
                <div className="np-queued-items">
                  {queueItems.map((item) => (
                    <div
                      key={`q-${item.queueIndex}-${item.path}`}
                      className="np-track-row is-queued"
                      role="button"
                      tabIndex={0}
                      aria-label={`Play queued track ${item.title}`}
                      onDoubleClick={() => void playQueueItemNow(item.queueIndex)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          void playQueueItemNow(item.queueIndex);
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        void showNativeContextMenu([item]);
                      }}
                    >
                      <CoverArt
                        path={item.path}
                        cacheVersion={cacheVersion}
                        alt={item.title}
                        className="np-row-thumb"
                        iconSize={14}
                      />
                      <div className="np-row-meta">
                        <div className="np-row-title">{item.title}</div>
                        <div className="np-row-sub">{item.artist}</div>
                      </div>
                      <span className="np-row-dur">{formatDuration(item.duration)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="np-block-header">
              <span>Current Playlist ({playingListTracks.length})</span>
            </div>

            <div ref={listRef} className="np-playlist-scroll">
              {playingListTracks.length === 0 ? (
                <div className="np-empty-list">No tracks in current playlist</div>
              ) : (
                <div
                  style={{
                    height: `${rowVirtualizer.getTotalSize()}px`,
                    width: '100%',
                    position: 'relative',
                  }}
                >
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const item = playingListTracks[vRow.index];
                    const rowIdx = typeof item.index === 'number' ? item.index : vRow.index;
                    const key = item.path
                      ? trackKey({ path: item.path, subsong: item.subsong ?? 0 })
                      : '';
                    const isCurr = Boolean(currentKey && key === currentKey);

                    return (
                      <div
                        key={`${key}-${rowIdx}`}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          height: `${vRow.size}px`,
                          transform: `translate3d(0, ${vRow.start}px, 0)`,
                        }}
                      >
                        <div
                          className={`np-track-row ${isCurr ? 'is-current' : ''}`}
                          role="button"
                          tabIndex={0}
                          aria-label={`Play ${item.title || item.path || 'track'}`}
                          onDoubleClick={() => {
                            void playPlaylistTrack(playingPlaylistIndex, rowIdx);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              e.stopPropagation();
                              void playPlaylistTrack(playingPlaylistIndex, rowIdx);
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (item.path) void showNativeContextMenu([item as Track]);
                          }}
                        >
                          <CoverArt
                            path={item.path}
                            cacheVersion={cacheVersion}
                            alt={item.title || ''}
                            className="np-row-thumb"
                            iconSize={14}
                          />
                          <div className="np-row-meta">
                            <div className="np-row-title">{item.title || item.path}</div>
                            <div className="np-row-sub">
                              {item.artist || 'Unknown Artist'}
                              {item.album ? ` · ${item.album}` : ''}
                            </div>
                          </div>
                          <span className="np-row-dur">{formatDuration(item.duration)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <SyncedLyricsPanel
            track={track}
            lyricsText={lyricsText}
            sourceLabel={lyricsSource}
            isLoading={lyricsLoading}
            onSeek={onSeek}
            onLyricsFetched={handleLyricsFetched}
            onToast={onToast}
          />
        )}
      </aside>
    );
  },
);

NowPlayingSidePanel.displayName = 'NowPlayingSidePanel';
