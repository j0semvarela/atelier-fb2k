import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Pause,
  Play,
  RectangleHorizontal,
  SkipBack,
  SkipForward,
  Square,
  X,
} from 'lucide-react';
import { usePlayback } from '@/hooks/usePlayback';
import { usePlaybackTime } from '@/services/playbackClock';
import { isHostAvailable } from '@/services/fbActions';
import {
  closeWindow,
  focusWindow,
  setWindowCornerPreference,
  setWindowDarkMode,
  setWindowMinSize,
  setWindowSize,
  startWindowDrag,
} from '@/services/windowsIntegration';
import { CoverArt } from '@/components/CoverArt';
import { VolumeIcon } from '@/components/VolumeControls';
import { stepVolume, useVolumeState } from '@/services/volumeStore';
import {
  getStoredMiniMode,
  MINI_MIN_SIZE,
  MINI_MODE_DIMS,
  resolveHostDpiScale,
  saveMiniMode,
  type MiniMode,
} from '@/services/miniPlayerLayout';
import { formatDuration } from '@/utils/format';
import { clamp, clamp01 } from '@/utils/math';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';

export const MiniPlayerView: React.FC = () => {
  const player = usePlayback(0);
  const { position, duration } = usePlaybackTime();
  const { playback, coverUrl } = player;
  const volumeState = useVolumeState();

  const [mode, setMode] = useState<MiniMode>(getStoredMiniMode);
  const bgThumbUrl = useAmbientThumbUrl(mode === 'horizontal' ? coverUrl : null);
  const [volToast, setVolToast] = useState<string | null>(null);
  const volTimerRef = useRef<number | null>(null);
  const resizeSeqRef = useRef(0);

  const applyWindowSizeForMode = useCallback(async (targetMode: MiniMode) => {
    if (!isHostAvailable()) return;
    const seq = ++resizeSeqRef.current;
    const scale = await resolveHostDpiScale();
    if (seq !== resizeSeqRef.current) return;

    const { w, h } = MINI_MODE_DIMS[targetMode];
    await setWindowMinSize(
      Math.round(MINI_MIN_SIZE.w * scale),
      Math.round(MINI_MIN_SIZE.h * scale),
    );
    if (seq !== resizeSeqRef.current) return;
    await setWindowSize(Math.round(w * scale), Math.round(h * scale));
  }, []);

  useEffect(() => {
    if (!isHostAvailable()) return;
    void setWindowDarkMode(true);
    void setWindowCornerPreference('round');
    void applyWindowSizeForMode(mode);
  }, [applyWindowSizeForMode, mode]);

  useEffect(() => {
    return () => {
      if (volTimerRef.current !== null) window.clearTimeout(volTimerRef.current);
    };
  }, []);

  const toggleMode = () => {
    const next: MiniMode = mode === 'horizontal' ? 'square' : 'horizontal';
    setMode(next);
    saveMiniMode(next);
  };

  const totalDur = duration || playback.duration || playback.track?.duration || 0;
  const pct = totalDur > 0 ? clamp((position / totalDur) * 100, 0, 100) : 0;

  const handleDragMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('[data-no-drag="true"]')) return;
    void startWindowDrag();
  };

  const handleWheelVolume = (e: React.WheelEvent<HTMLDivElement>) => {
    const next = stepVolume(volumeState, player.setVolume, e.deltaY < 0 ? 2 : -2);

    setVolToast(next === 0 ? 'Muted' : next >= 100 ? '0.00 dB' : `${next}%`);
    if (volTimerRef.current !== null) window.clearTimeout(volTimerRef.current);
    volTimerRef.current = window.setTimeout(() => {
      volTimerRef.current = null;
      setVolToast(null);
    }, 1250);
  };

  const handleSeekClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (totalDur <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clamp01((e.clientX - rect.left) / rect.width);
    void player.seekTo(ratio * totalDur);
  };

  const handleSeekKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (totalDur <= 0) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      void player.seekTo(Math.min(totalDur, position + 5));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      void player.seekTo(Math.max(0, position - 5));
    }
  };

  const track = playback.track;
  const isPlaying = playback.state === 'playing';
  const titleText = track?.title || 'Ready to play';
  const artistText = track?.artist || 'foobar2000 Portable';

  const windowActions = (
    <div className="mini-win-actions" data-no-drag="true">
      <button
        type="button"
        className="mini-icon-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggleMode}
        title={
          mode === 'horizontal'
            ? 'Switch to Square Cover Mode'
            : 'Switch to Compact Horizontal Mode'
        }
        aria-label="Toggle Mini Player layout"
      >
        {mode === 'horizontal' ? (
          <Square size={12} strokeWidth={1.8} />
        ) : (
          <RectangleHorizontal size={13} strokeWidth={1.8} />
        )}
      </button>
      <button
        type="button"
        className="mini-icon-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void focusWindow('main')}
        title="Return to main window"
        aria-label="Open main window"
      >
        <Maximize2 size={12} strokeWidth={1.8} />
      </button>
      <button
        type="button"
        className="mini-icon-btn is-close"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void closeWindow()}
        title="Close Mini Player"
        aria-label="Close Mini Player"
      >
        <X size={13} strokeWidth={1.8} />
      </button>
    </div>
  );

  const volPill = (
    <div aria-live="polite">
      {volToast && (
        <div className="mini-vol-toast">
          <VolumeIcon isMuted={volumeState.isMuted} volume={volumeState.volume} size={12} />
          <span>{volToast}</span>
        </div>
      )}
    </div>
  );

  /* ==================== MODE B: Square "Album Jewel" (Full-Bleed Floating Cover) ==================== */
  if (mode === 'square') {
    return (
      <div
        className="mini-player-shell is-square"
        onMouseDown={handleDragMouseDown}
        onWheel={handleWheelVolume}
      >
        <CoverArt
          src={coverUrl}
          alt={track?.album || 'Now Playing'}
          className="mini-square-cover"
          iconSize={64}
        />

        {/* Rest state: whisper-subtle bottom gradient + pure title + 2.5px edge progress */}
        <div className="mini-square-rest-caption">
          <div className="mini-square-rest-title">{titleText}</div>
        </div>

        {/* Hover overlay: matte cinema controls */}
        <div className="mini-square-overlay">
          <div className="mini-square-top">{windowActions}</div>

          <div className="mini-square-transport" data-no-drag="true">
            <button
              type="button"
              className="mini-trans-btn lg"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void player.prevTrack()}
              aria-label="Previous track"
            >
              <SkipBack size={20} fill="currentColor" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className="mini-play-ghost lg"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void player.togglePlayPause()}
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? (
                <Pause size={26} fill="currentColor" strokeWidth={1.5} />
              ) : (
                <Play size={26} fill="currentColor" strokeWidth={1.5} style={{ marginLeft: 2 }} />
              )}
            </button>
            <button
              type="button"
              className="mini-trans-btn lg"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void player.nextTrack()}
              aria-label="Next track"
            >
              <SkipForward size={20} fill="currentColor" strokeWidth={1.5} />
            </button>
          </div>

          <div className="mini-square-bottom">
            <div className="mini-square-meta">
              <div className="mini-title" title={titleText}>
                {titleText}
              </div>
              <div className="mini-artist" title={artistText}>
                {artistText}
              </div>
            </div>
            <span className="mini-time">
              {formatDuration(position)} / {formatDuration(totalDur)}
            </span>
          </div>
        </div>

        {volPill}

        {/* Edge-integrated seekable progress bar */}
        <div
          className="mini-edge-progress"
          data-no-drag="true"
          role="slider"
          tabIndex={0}
          aria-label="Playback position"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDur)}
          aria-valuenow={Math.round(position)}
          onClick={handleSeekClick}
          onKeyDown={handleSeekKeyDown}
          title="Click to seek"
        >
          <div className="mini-edge-progress-fill" style={{ width: `${pct.toFixed(2)}%` }} />
        </div>
      </div>
    );
  }

  /* ==================== MODE A (Default): Horizontal "Liquid Cinema" ==================== */
  return (
    <div
      className="mini-player-shell is-horizontal"
      onMouseDown={handleDragMouseDown}
      onWheel={handleWheelVolume}
    >
      {/* Pre-blurred 96x96 ambient artwork backdrop matching Now Playing */}
      {bgThumbUrl && (
        <img src={bgThumbUrl} alt="" aria-hidden="true" className="mini-bg-art" decoding="async" />
      )}
      <div className="mini-bg-scrim" aria-hidden="true" />

      <div className="mini-horiz-inner">
        <button
          type="button"
          className="mini-cover-btn"
          data-no-drag="true"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void focusWindow('main')}
          title="Open main window"
          aria-label="Open main window"
        >
          <CoverArt
            src={coverUrl}
            alt={track?.album || 'Now Playing'}
            className="mini-cover"
            iconSize={28}
          />
        </button>

        <div className="mini-body">
          <div className="mini-top-row">
            <div className="mini-meta">
              <div className="mini-title" title={titleText}>
                {titleText}
              </div>
              <div className="mini-artist" title={artistText}>
                {artistText}
              </div>
            </div>

            {windowActions}
          </div>

          <div className="mini-controls-row" data-no-drag="true">
            <div className="mini-transport-group">
              <button
                type="button"
                className="mini-trans-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void player.prevTrack()}
                aria-label="Previous track"
              >
                <SkipBack size={16} fill="currentColor" strokeWidth={1.5} />
              </button>
              <button
                type="button"
                className="mini-play-ghost"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void player.togglePlayPause()}
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? (
                  <Pause size={21} fill="currentColor" strokeWidth={1.5} />
                ) : (
                  <Play size={21} fill="currentColor" strokeWidth={1.5} style={{ marginLeft: 2 }} />
                )}
              </button>
              <button
                type="button"
                className="mini-trans-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void player.nextTrack()}
                aria-label="Next track"
              >
                <SkipForward size={16} fill="currentColor" strokeWidth={1.5} />
              </button>
            </div>

            <span className="mini-time">
              {formatDuration(position)} / {formatDuration(totalDur)}
            </span>
          </div>
        </div>
      </div>

      {volPill}

      {/* Sleek bottom-edge seekable progress line */}
      <div
        className="mini-edge-progress"
        data-no-drag="true"
        role="slider"
        tabIndex={0}
        aria-label="Playback position"
        aria-valuemin={0}
        aria-valuemax={Math.round(totalDur)}
        aria-valuenow={Math.round(position)}
        onClick={handleSeekClick}
        onKeyDown={handleSeekKeyDown}
        title="Click to seek"
      >
        <div className="mini-edge-progress-fill" style={{ width: `${pct.toFixed(2)}%` }} />
      </div>
    </div>
  );
};
