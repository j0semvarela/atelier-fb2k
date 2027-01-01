import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Track } from 'foo-webview-sdk';
import { Settings, Trash2, X } from 'lucide-react';
import { PlayIcon, QueueIcon } from '@/components/PlaybackIcons';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDismissable } from '@/hooks/useDismissable';
import { useQueueData } from '@/hooks/useQueueData';
import { CoverArt } from '@/components/CoverArt';
import { PlaybackScrubber } from '@/components/PlaybackScrubber';
import { OutputDevicePopover } from '@/components/OutputDevicePopover';
import { SignalPathPopover } from '@/components/SignalPathPopover';
import { TransportControls } from '@/components/TransportControls';
import { VolumeIcon, VolumeInlineTray } from '@/components/VolumeControls';
import { isUnityVolume, stepVolume, useVolumeState } from '@/services/volumeStore';
import type { ClassicalPlaybackMeta } from '@/classical';
import { formatDuration, trackKey } from '@/utils/format';
import {
  fetchTrackExplicit,
  isHostAvailable,
  openPreferences,
  playPlaylistTrack,
  playQueueItemNow,
  showNativeContextMenu,
  showNowPlayingContextMenu,
} from '@/services/fbActions';

export interface PlayerBarProps {
  player: PlaybackHookResult;
  cacheVersion: number;
  audioConsoleOpen: boolean;
  onToggleAudioConsole: () => void;
  onPreloadAudioConsole?: () => void;
  outputPopoverRequest: number | null;
  onConsumeOutputPopoverRequest: () => void;
  onOpenNowPlaying: () => void;
  onPreloadNowPlaying?: () => void;
  onOpenSettings: () => void;
  onToast?: (msg: string) => void;
  classicalMeta?: ClassicalPlaybackMeta | null;
  hasUnseenUpdate?: boolean;
  availableUpdateVersion?: string | null;
}

export const PlayerBar: React.FC<PlayerBarProps> = React.memo(
  ({
    player,
    cacheVersion,
    audioConsoleOpen,
    onToggleAudioConsole,
    onPreloadAudioConsole,
    outputPopoverRequest,
    onConsumeOutputPopoverRequest,
    onOpenNowPlaying,
    onPreloadNowPlaying,
    onOpenSettings,
    onToast,
    classicalMeta,
    hasUnseenUpdate = false,
    availableUpdateVersion,
  }) => {
    const { playback, coverUrl, outputState, refreshOutputDevices, selectOutputDevice } = player;
    const volumeState = useVolumeState();
    const [outputOpen, setOutputOpen] = useState(false);
    const [queueOpen, setQueueOpen] = useState(false);
    const [volumeOpen, setVolumeOpen] = useState(false);
    const [isExplicit, setIsExplicit] = useState(false);
    const volumeTrayId = useId();
    const volumePresence = useAnimatedPresence(volumeOpen, 160);

    const queuePopoverRef = useRef<HTMLDivElement>(null);
    const volumePopoverRef = useRef<HTMLDivElement>(null);

    const track = playback.track;
    const trackPath = track?.path;
    const trackSubsong = track?.subsong ?? 0;

    useEffect(() => {
      let active = true;
      if (!trackPath || !isHostAvailable()) {
        setIsExplicit(false);
        return;
      }
      setIsExplicit(false);
      void fetchTrackExplicit({ path: trackPath, subsong: trackSubsong }).then((ex) => {
        if (active) setIsExplicit(ex);
      });
      return () => {
        active = false;
      };
    }, [trackPath, trackSubsong]);

    const albumName = track?.album?.trim() || '';
    const releaseYear = track?.date ? String(track.date).match(/\d{4}/)?.[0] || '' : '';
    const hasKicker = Boolean(track && (albumName || releaseYear));
    const kickerTooltip =
      albumName && releaseYear ? `${albumName} · ${releaseYear}` : albumName || releaseYear;
    const titleText = track ? track.title || 'Untitled Track' : 'Ready to play';
    const artistText = track ? track.artist || 'Unknown Artist' : 'foobar2000 Portable x64';
    const artistTooltip = track ? track.artist || 'Unknown Artist' : 'foobar2000 x64';
    const activeClassical = track && classicalMeta ? classicalMeta : null;
    const classicalThirdLine = activeClassical
      ? activeClassical.movementProgressLabel || activeClassical.creditsLine || artistText
      : '';
    const classicalFullTooltip = activeClassical
      ? [
          activeClassical.workTitle,
          activeClassical.movementProgressLabel,
          activeClassical.arrangementNote ? `(${activeClassical.arrangementNote})` : '',
          activeClassical.editorialNote ? `(${activeClassical.editorialNote})` : '',
          activeClassical.creditsLine,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';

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
        setVolumeOpen(false);
      }
      setOutputOpen(next);
    }, []);

    const handleToggleAudioConsole = useCallback(() => {
      setQueueOpen(false);
      setOutputOpen(false);
      setVolumeOpen(false);
      onToggleAudioConsole();
    }, [onToggleAudioConsole]);

    useEffect(() => {
      if (outputPopoverRequest === null) return;
      handleOutputOpenChange(true);
      onConsumeOutputPopoverRequest();
    }, [outputPopoverRequest, handleOutputOpenChange, onConsumeOutputPopoverRequest]);

    const handleVolumeWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      stepVolume(volumeState, player.setVolume, e.deltaY < 0 ? 2 : -2);
    };

    const isBitPerfectVol = isUnityVolume(volumeState);

    const handleClearQueue = async () => {
      try {
        await clearQueue();
        onToast?.('Playback queue cleared');
      } catch {
        onToast?.('Failed to clear playback queue');
      }
    };

    const handleRemoveQueueItem = async (queueIndex: number) => {
      try {
        await removeQueueItem(queueIndex);
      } catch {
        onToast?.('Failed to remove item from queue');
      }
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
            onPointerEnter={onPreloadNowPlaying}
            onFocus={onPreloadNowPlaying}
            title="Open Now Playing view"
            aria-label="Open Now Playing view"
          >
            <CoverArt
              src={coverUrl}
              cacheVersion={cacheVersion}
              alt={playback.track?.album || 'No Track'}
              className="pb-cover"
              iconSize={20}
            />
          </button>

          <div className="pb-track-meta">
            {activeClassical ? (
              <>
                {activeClassical.composerName && (
                  <div className="pb-classical-composer" title={activeClassical.composerName}>
                    {activeClassical.composerName}
                  </div>
                )}
                <div className="pb-track-title-row">
                  <span
                    className="pb-track-title pb-classical-work"
                    title={classicalFullTooltip || activeClassical.workTitle}
                  >
                    {activeClassical.workTitle}
                  </span>
                  {track && isExplicit && (
                    <span className="explicit-badge pb-explicit" title="Explicit">
                      E
                    </span>
                  )}
                </div>
                {classicalThirdLine && (
                  <div
                    className="pb-track-artist pb-classical-sub"
                    title={classicalFullTooltip || classicalThirdLine}
                  >
                    {classicalThirdLine}
                  </div>
                )}
              </>
            ) : (
              <>
                {hasKicker && (
                  <div className="pb-album-kicker" title={kickerTooltip}>
                    {albumName && <span className="pb-album-kicker-name">{albumName}</span>}
                    {releaseYear && (
                      <span className="pb-album-kicker-year">
                        {albumName ? `· ${releaseYear}` : releaseYear}
                      </span>
                    )}
                  </div>
                )}
                <div className="pb-track-title-row">
                  <span className="pb-track-title" title={titleText}>
                    {titleText}
                  </span>
                  {track && isExplicit && (
                    <span className="explicit-badge pb-explicit" title="Explicit">
                      E
                    </span>
                  )}
                </div>
                <div className="pb-track-artist" title={artistTooltip}>
                  {artistText}
                </div>
              </>
            )}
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

        {/* Right: Inline Volume Tray, Up Next Queue, Signal Path, Output & Settings */}
        <div className="pb-right">
          <div
            className="pb-popover-wrap pb-volume-wrap"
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
                setVolumeOpen((v) => !v);
              }}
              title={`Volume: ${volumeState.isMuted ? 'Muted' : `${Math.round(volumeState.volume)}% (${isBitPerfectVol ? '0.00' : volumeState.volumeDb.toFixed(1)} dB)`} · Scroll to adjust`}
              aria-label="Volume"
              aria-controls={volumePresence.mounted ? volumeTrayId : undefined}
              aria-expanded={volumeOpen}
            >
              <VolumeIcon isMuted={volumeState.isMuted} volume={volumeState.volume} size={15} />
            </button>

            {volumePresence.mounted && (
              <VolumeInlineTray
                id={volumeTrayId}
                player={player}
                isOpen={volumeOpen}
                presencePhase={volumePresence.phase}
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
                setVolumeOpen(false);
                setQueueOpen((v) => !v);
              }}
              title="Up Next & Playback Queue"
              aria-label="Up Next & Playback Queue"
              aria-haspopup="dialog"
              aria-expanded={queueOpen}
            >
              <QueueIcon size={15} />
              {queueItems.length > 0 && (
                <span className="queue-count-dot">
                  {queueItems.length > 9 ? '9+' : queueItems.length}
                </span>
              )}
            </button>

            {queueOpen && (
              <div className="output-popover queue-popover" role="dialog" aria-label="Up Next">
                <div className="output-popover-header">
                  <div className="output-popover-heading">
                    <div className="output-popover-title">Up Next</div>
                    <div className="output-popover-sub">
                      {queueItems.length > 0
                        ? `${queueItems.length} queued · ${upcomingTracks.length} upcoming`
                        : upcomingTracks.length > 0
                          ? `${upcomingTracks.length} upcoming in playlist`
                          : 'Playback queue'}
                    </div>
                  </div>
                  {queueItems.length > 0 && (
                    <button
                      type="button"
                      className="queue-clear-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void handleClearQueue()}
                    >
                      <Trash2 size={12} />
                      <span>Clear</span>
                    </button>
                  )}
                </div>

                {playback.track && (
                  <div className="queue-now-strip">
                    <CoverArt
                      src={coverUrl}
                      path={playback.track.path}
                      cacheVersion={cacheVersion}
                      alt={playback.track.title}
                      className="queue-pop-thumb"
                      iconSize={13}
                    />
                    <div className="queue-pop-meta">
                      <div className="queue-now-title">{playback.track.title}</div>
                      <div className="queue-pop-sub">
                        {playback.track.artist || 'Unknown Artist'}
                      </div>
                    </div>
                    {playback.state === 'playing' ? (
                      <span className="eq-bars" aria-label="Playing">
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      <span className="queue-now-state">Paused</span>
                    )}
                  </div>
                )}

                <div className="queue-popover-scroll">
                  {queueItems.length > 0 && (
                    <div className="queue-popover-section">
                      <div className="queue-section-label">Queued ({queueItems.length})</div>
                      {queueItems.map((item) => (
                        <div
                          key={`pq-${item.queueIndex}-${item.path}`}
                          className="queue-pop-row"
                          onDoubleClick={() => void playQueueItemNow(item.queueIndex)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            void showNativeContextMenu([item]);
                          }}
                        >
                          <button
                            type="button"
                            className="queue-thumb-play"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => void playQueueItemNow(item.queueIndex)}
                            title={`Play ${item.title}`}
                            aria-label={`Play ${item.title}`}
                          >
                            <CoverArt
                              path={item.path}
                              cacheVersion={cacheVersion}
                              alt={item.title}
                              className="queue-pop-thumb"
                              iconSize={13}
                            />
                            <span className="queue-thumb-overlay" aria-hidden="true">
                              <PlayIcon size={11} />
                            </span>
                          </button>
                          <div className="queue-pop-meta">
                            <div className="queue-pop-title">{item.title}</div>
                            <div className="queue-pop-sub">{item.artist}</div>
                          </div>
                          <button
                            type="button"
                            className="queue-pop-remove"
                            title="Remove from queue"
                            aria-label={`Remove ${item.title} from queue`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleRemoveQueueItem(item.queueIndex);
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
                        const playRow = () => {
                          void playPlaylistTrack(playingPlaylistIdx, rowIdx);
                        };
                        return (
                          <div
                            key={`up-${key}-${rowIdx}`}
                            className="queue-pop-row"
                            onDoubleClick={playRow}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              if (tr.path) void showNativeContextMenu([tr as Track]);
                            }}
                          >
                            <button
                              type="button"
                              className="queue-thumb-play"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={playRow}
                              title={`Play ${tr.title || tr.path}`}
                              aria-label={`Play ${tr.title || tr.path}`}
                            >
                              <CoverArt
                                path={tr.path}
                                cacheVersion={cacheVersion}
                                alt={tr.title || ''}
                                className="queue-pop-thumb"
                                iconSize={13}
                              />
                              <span className="queue-thumb-overlay" aria-hidden="true">
                                <PlayIcon size={11} />
                              </span>
                            </button>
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

          {/* Docked Atmospheric Audio Console Trigger */}
          <SignalPathPopover
            variant="bar"
            playback={playback}
            outputState={outputState}
            isOpen={audioConsoleOpen}
            onToggle={handleToggleAudioConsole}
            onPreload={onPreloadAudioConsole}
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
            className={`pb-ctrl-btn sm pb-settings-btn ${hasUnseenUpdate ? 'has-update' : ''}`}
            onClick={(e) => {
              if (e.shiftKey) void openPreferences();
              else onOpenSettings();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              void openPreferences();
            }}
            title={
              hasUnseenUpdate
                ? availableUpdateVersion
                  ? `Settings (Update v${availableUpdateVersion} available)`
                  : 'Settings (Update available)'
                : 'UI Settings & Shortcuts (Right-click or Shift+Click for native foobar2000 Preferences)'
            }
            aria-label={
              hasUnseenUpdate
                ? availableUpdateVersion
                  ? `Settings (Update v${availableUpdateVersion} available)`
                  : 'Settings (Update available)'
                : 'Open Settings'
            }
          >
            <Settings size={15} />
            {hasUnseenUpdate && <span className="pb-update-dot" aria-hidden="true" />}
          </button>
        </div>
      </footer>
    );
  },
);

PlayerBar.displayName = 'PlayerBar';
