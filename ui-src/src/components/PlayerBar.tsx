import React, { useCallback, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import type { Track } from 'foo-webview-sdk';
import {
  ListOrdered,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import { useDismissable } from '@/hooks/useDismissable';
import { useQueueData } from '@/hooks/useQueueData';
import { CoverArt } from '@/components/CoverArt';
import { PlaybackScrubber } from '@/components/PlaybackScrubber';
import { OutputDevicePopover } from '@/components/OutputDevicePopover';
import { SignalPathPopover } from '@/components/SignalPathPopover';
import { TransportControls } from '@/components/TransportControls';
import {
  isUnityVolume,
  stepVolume,
  VolumeIcon,
  VolumePopoverContent,
} from '@/components/VolumeControls';
import { formatDuration, trackKey } from '@/utils/format';
import {
  openPreferences,
  showNativeContextMenu,
  showNowPlayingContextMenu,
} from '@/services/fbActions';

interface PlayerBarProps {
  player: PlaybackHookResult;
  cacheVersion: number;
  onOpenNowPlaying: () => void;
  onOpenStudioAnalyzer: () => void;
  onOpenSettings: () => void;
  onOpenMetadata: () => void;
  onToast?: (msg: string) => void;
}

export const PlayerBar: React.FC<PlayerBarProps> = React.memo(({
  player,
  cacheVersion,
  onOpenNowPlaying,
  onOpenStudioAnalyzer,
  onOpenSettings,
  onOpenMetadata,
  onToast,
}) => {
  const { playback, coverUrl, outputState, refreshOutputDevices, selectOutputDevice } = player;
  const [outputOpen, setOutputOpen] = useState(false);
  const [signalOpen, setSignalOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);

  const queuePopoverRef = useRef<HTMLDivElement>(null);
  const volumePopoverRef = useRef<HTMLDivElement>(null);

  const {
    queueItems,
    playlistTracks: upcomingTracks,
    playingPlaylistIndex: playingPlaylistIdx,
    removeQueueItem,
    clearQueue,
  } = useQueueData({
    includePlaylist: queueOpen,
    playlistScope: 'upcoming',
  });

  useDismissable(queueOpen, queuePopoverRef, () => setQueueOpen(false));
  useDismissable(volumeOpen, volumePopoverRef, () => setVolumeOpen(false));

  const handleOutputOpenChange = useCallback((next: boolean) => {
    if (next) {
      setQueueOpen(false);
      setSignalOpen(false);
      setVolumeOpen(false);
    }
    setOutputOpen(next);
  }, []);

  const handleSignalOpenChange = useCallback((next: boolean) => {
    if (next) {
      setQueueOpen(false);
      setOutputOpen(false);
      setVolumeOpen(false);
    }
    setSignalOpen(next);
  }, []);

  const handleVolumeWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    stepVolume(playback, player.setVolume, e.deltaY < 0 ? 2 : -2);
  };

  const isBitPerfectVol = isUnityVolume(playback);

  const handleClearQueue = async () => {
    await clearQueue();
    onToast?.('Playback queue cleared');
  };

  return (
    <footer className="player-bar">
      {/* Left: Now Playing summary */}
      <div
        className="pb-left"
        onContextMenu={(e) => {
          e.preventDefault();
          void showNowPlayingContextMenu();
        }}
      >
        <button
          type="button"
          className="pb-cover-btn"
          onClick={onOpenNowPlaying}
          title="Open Now Playing view"
        >
          <CoverArt
            src={coverUrl}
            alt={playback.track?.album || 'No Track'}
            className="pb-cover"
            iconSize={20}
          />
        </button>

        <div className="pb-track-meta">
          <div className="pb-track-title" title={playback.track?.title || 'Ready to play'}>
            {playback.track?.title || 'Ready to play'}
          </div>
          <div
            className="pb-track-sub"
            title={playback.track ? playback.track.artist || 'Unknown Artist' : 'foobar2000 x64'}
          >
            {playback.track
              ? `${playback.track.artist || 'Unknown Artist'}${playback.track.album ? ` — ${playback.track.album}` : ''}`
              : 'foobar2000 Portable x64'}
          </div>
        </div>
      </div>

      {/* Center: Scrubber cleanly above transport controls (matches Now Playing hierarchy) */}
      <div className="pb-center">
        <PlaybackScrubber
          variant="bar"
          trackPath={playback.track?.path}
          trackSubsong={playback.track?.subsong}
          fallbackDuration={playback.duration || playback.track?.duration || 0}
          onSeek={player.seekTo}
        />

        <TransportControls player={player} variant="bar" />
      </div>

      {/* Right: Collapsible Volume Popover, Up Next Queue, Signal Path, Output & Settings */}
      <div className="pb-right">
        <div
          className="pb-popover-wrap"
          ref={volumePopoverRef}
          onWheel={handleVolumeWheel}
        >
          <button
            type="button"
            className={`pb-output-btn ${volumeOpen ? 'is-open' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQueueOpen(false);
              setOutputOpen(false);
              setSignalOpen(false);
              setVolumeOpen((v) => !v);
            }}
            title={`Volume: ${playback.isMuted ? 'Muted' : `${Math.round(playback.volume)}% (${isBitPerfectVol ? '0.00' : playback.volumeDb.toFixed(1)} dB)`} · Scroll to adjust`}
            aria-label="Volume"
          >
            <VolumeIcon isMuted={playback.isMuted} volume={playback.volume} size={15} />
          </button>

          {volumeOpen && (
            <VolumePopoverContent
              player={player}
              popoverClassName="pb-volume-popover"
              muteBtnClassName="pb-ctrl-btn sm"
              sliderClassName="pb-vol-popover-slider"
              pillAttenuatedClass="is-attenuated"
            />
          )}
        </div>

        {/* Up Next / Playback Queue Popover */}
        <div className="pb-popover-wrap" ref={queuePopoverRef}>
          <button
            type="button"
            className={`pb-output-btn ${queueOpen ? 'is-open' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setOutputOpen(false);
              setSignalOpen(false);
              setVolumeOpen(false);
              setQueueOpen((v) => !v);
            }}
            title="Up Next & Playback Queue"
            aria-label="Up Next & Playback Queue"
          >
            <ListOrdered size={15} />
            {queueItems.length > 0 && (
              <span className="queue-count-dot">{queueItems.length > 9 ? '9+' : queueItems.length}</span>
            )}
          </button>

          {queueOpen && (
            <div className="output-popover queue-popover" role="dialog" aria-label="Up Next">
              <div className="output-popover-header">
                <span>Up Next</span>
                {queueItems.length > 0 && (
                  <button
                    type="button"
                    className="np-text-btn"
                    onClick={() => void handleClearQueue()}
                  >
                    <Trash2 size={12} />
                    <span>Clear queue ({queueItems.length})</span>
                  </button>
                )}
              </div>

              <div className="queue-popover-scroll">
                {queueItems.length > 0 && (
                  <div className="queue-popover-section">
                    <div className="queue-section-label">Queued ({queueItems.length})</div>
                    {queueItems.map((item) => (
                      <div
                        key={`pq-${item.queueIndex}-${item.path}`}
                        className="queue-pop-row"
                        onDoubleClick={() => fb.isAvailable() && void fb.queue.playNow(item.queueIndex)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          void showNativeContextMenu([item]);
                        }}
                      >
                        <CoverArt
                          path={item.path}
                          cacheVersion={cacheVersion}
                          alt={item.title}
                          className="queue-pop-thumb"
                          iconSize={13}
                        />
                        <div className="queue-pop-meta">
                          <div className="queue-pop-title">{item.title}</div>
                          <div className="queue-pop-sub">{item.artist}</div>
                        </div>
                        <button
                          type="button"
                          className="queue-pop-remove"
                          title="Remove from queue"
                          onClick={(e) => {
                            e.stopPropagation();
                            void removeQueueItem(item.queueIndex);
                          }}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="queue-popover-section">
                  <div className="queue-section-label">Next in Playlist</div>
                  {upcomingTracks.length === 0 ? (
                    <div className="output-empty">No upcoming tracks in current playlist</div>
                  ) : (
                    upcomingTracks.map((tr, idx) => {
                      const rowIdx = typeof tr.index === 'number' ? tr.index : idx;
                      const key = tr.path
                        ? trackKey({ path: tr.path, subsong: tr.subsong ?? 0 })
                        : `${idx}`;
                      return (
                        <div
                          key={`up-${key}-${rowIdx}`}
                          className="queue-pop-row"
                          onDoubleClick={() => {
                            if (fb.isAvailable()) {
                              void fb.playlist.playTrack(playingPlaylistIdx, rowIdx);
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (tr.path) void showNativeContextMenu([tr as Track]);
                          }}
                        >
                          <CoverArt
                            path={tr.path}
                            cacheVersion={cacheVersion}
                            alt={tr.title || ''}
                            className="queue-pop-thumb"
                            iconSize={13}
                          />
                          <div className="queue-pop-meta">
                            <div className="queue-pop-title">{tr.title || tr.path}</div>
                            <div className="queue-pop-sub">{tr.artist || 'Unknown Artist'}</div>
                          </div>
                          <span className="queue-pop-dur">{formatDuration(tr.duration)}</span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Live Audio Signal Path Inspector (Bit-Perfect Verifier) */}
        <SignalPathPopover
          variant="bar"
          playback={playback}
          outputState={outputState}
          isOpen={signalOpen}
          onOpenChange={handleSignalOpenChange}
          onLockBitPerfectVolume={player.setBitPerfectVolume}
          onSetPlaybackOrder={player.setPlaybackOrder}
          onToggleStopAfterCurrent={player.toggleStopAfterCurrent}
          onSetOutputBufferMs={player.setOutputBufferMs}
          onOpenStudioAnalyzer={onOpenStudioAnalyzer}
          onOpenMetadata={onOpenMetadata}
          onToast={onToast}
        />

        {/* Shared Safe Audio Output Device Popover */}
        <OutputDevicePopover
          variant="bar"
          outputState={outputState}
          refreshOutputDevices={refreshOutputDevices}
          selectOutputDevice={selectOutputDevice}
          isOpen={outputOpen}
          onOpenChange={handleOutputOpenChange}
          onToast={onToast}
        />

        <button
          type="button"
          className="pb-ctrl-btn sm"
          onClick={(e) => {
            if (e.shiftKey) void openPreferences();
            else onOpenSettings();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            void openPreferences();
          }}
          title="UI Settings & Shortcuts (Right-click or Shift+Click for native foobar2000 Preferences)"
          aria-label="Open Settings"
        >
          <Settings size={15} />
        </button>
      </div>
    </footer>
  );
});

PlayerBar.displayName = 'PlayerBar';
