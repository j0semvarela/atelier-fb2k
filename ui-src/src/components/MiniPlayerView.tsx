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
import { fetchTrackExplicit } from '@/services/fbActions';
import { stepVolume, useVolumeState } from '@/services/volumeStore';
import {
  getStoredMiniMode,
  getStoredMiniSquareRestText,
  MINI_MIN_SIZE,
  MINI_MODE_DIMS,
  resolveHostDpiScale,
  saveMiniMode,
  saveMiniSquareRestText,
  type MiniMode,
} from '@/services/miniPlayerLayout';
import { formatDuration, formatSampleRate, isDsdCodec, isLosslessCodec } from '@/utils/format';
import { clamp, clamp01 } from '@/utils/math';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';

const MiniMuteIcon: React.FC<{ isMuted: boolean; volume: number }> = ({ isMuted, volume }) => {
  const silent = isMuted || volume === 0;
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M11 5.6L6.8 9.1H4.5A1.2 1.2 0 0 0 3.3 10.3V13.7A1.2 1.2 0 0 0 4.5 14.9H6.8L11 18.4V5.6Z" />
      {silent ? (
        <>
          <path d="M15.2 9.4L20.4 14.6" />
          <path d="M20.4 9.4L15.2 14.6" />
        </>
      ) : volume < 50 ? (
        <path d="M14.8 9.2A4.2 4.2 0 0 1 14.8 14.8" />
      ) : (
        <>
          <path d="M14.8 9.2A4.2 4.2 0 0 1 14.8 14.8" />
          <path d="M17.8 6.4A8 8 0 0 1 17.8 17.6" />
        </>
      )}
    </svg>
  );
};

const MiniQualityWaveIcon: React.FC = () => (
  <svg
    className="mini-quality-wave"
    width={14}
    height={14}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M2 12C3.8 7.4 6.2 7.4 8 12C9.8 16.6 12.2 16.6 14 12C15.8 7.4 18.2 7.4 20 12" />
    <path
      d="M4.2 12C6 16.6 8.4 16.6 10.2 12C12 7.4 14.4 7.4 16.2 12C18 16.6 20.4 16.6 22.2 12"
      opacity="0.6"
    />
  </svg>
);

const MiniSquareTextIcon: React.FC<{ visible: boolean }> = ({ visible }) => (
  <svg
    width={13}
    height={13}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {visible ? (
      <>
        <path d="M4 7h8" />
        <path d="M4 12h16" />
        <path d="M4 17h12" />
      </>
    ) : (
      <>
        <path d="M4 7h4" />
        <path d="M4 12h6" />
        <path d="M15 12h5" />
        <path d="M4 17h10" />
        <path d="M3 3l18 18" />
      </>
    )}
  </svg>
);

export const MiniPlayerView: React.FC = () => {
  const player = usePlayback(0);
  const { position, duration } = usePlaybackTime();
  const { playback, coverUrl } = player;
  const volumeState = useVolumeState();

  const [mode, setMode] = useState<MiniMode>(getStoredMiniMode);
  const [showSquareRestText, setShowSquareRestText] = useState<boolean>(
    getStoredMiniSquareRestText,
  );
  const bgThumbUrl = useAmbientThumbUrl(mode === 'horizontal' ? coverUrl : null);
  const [volToast, setVolToast] = useState<string | null>(null);
  const [isExplicit, setIsExplicit] = useState(false);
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

  const toggleSquareRestText = () => {
    setShowSquareRestText((prev) => {
      const next = !prev;
      saveMiniSquareRestText(next);
      return next;
    });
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

  const tech = playback.tech;
  const isPlaying = playback.state === 'playing';
  const isStopped = playback.state === 'stopped';
  const hasActiveTrack = Boolean(track && !isStopped);
  const albumName = track?.album?.trim() || '';
  const releaseYear = track?.date ? String(track.date).match(/\d{4}/)?.[0] || '' : '';
  const hasKicker = Boolean(track && (albumName || releaseYear));
  const kickerTooltip =
    albumName && releaseYear ? `${albumName} · ${releaseYear}` : albumName || releaseYear;
  const titleText = track ? track.title || 'Untitled Track' : 'Ready to play';
  const artistText = track ? track.artist || 'Unknown Artist' : 'foobar2000 Portable';

  const codec = tech?.codec || track?.codec?.toUpperCase() || '';
  const encoding = tech?.encoding;
  const sampleRate = tech?.sampleRate || track?.sampleRate || 0;
  const bitDepth = tech?.bitDepth || null;
  const isDsd = isDsdCodec(codec) || sampleRate >= 2_000_000;
  const isLossless =
    isLosslessCodec(codec, encoding) || (isDsd && encoding?.trim().toLowerCase() !== 'lossy');
  const qualityTierLabel = codec
    ? isDsd
      ? 'DSD'
      : isLossless
        ? sampleRate > 48000
          ? 'Hi-Res Lossless'
          : 'Lossless'
        : codec
    : '';
  const qualitySpecLabel =
    codec && sampleRate > 0
      ? `${bitDepth ? `${bitDepth}-bit/` : ''}${formatSampleRate(sampleRate)}`
      : '';
  const qualityFullLabel =
    qualityTierLabel && qualitySpecLabel
      ? `${qualityTierLabel} · ${qualitySpecLabel}`
      : qualityTierLabel;
  const showQuality = Boolean(track && !isStopped && qualityTierLabel);

  const isMuted = volumeState.isMuted;
  const isMutedVisual = isMuted || volumeState.volume === 0;
  const muteLabel = isMuted ? 'Unmute' : 'Mute';

  const editorialMetadata = (
    <>
      {hasKicker && (
        <div className="mini-kicker" title={kickerTooltip}>
          {albumName && <span className="mini-kicker-album">{albumName}</span>}
          {releaseYear && (
            <span className="mini-kicker-year">{albumName ? `· ${releaseYear}` : releaseYear}</span>
          )}
        </div>
      )}
      <div className="mini-title-row">
        <span className="mini-title" title={titleText}>
          {titleText}
        </span>
        {track && isExplicit && (
          <span className="explicit-badge mini-explicit" title="Explicit" aria-label="Explicit">
            E
          </span>
        )}
      </div>
      <div className="mini-artist" title={artistText}>
        {artistText}
      </div>
    </>
  );

  const squareRestTextLabel = showSquareRestText ? 'Hide cover text' : 'Show cover text';

  const windowActions = (
    <div className="mini-win-actions" data-no-drag="true">
      {mode === 'square' && (
        <button
          type="button"
          className={`mini-icon-btn mini-text-toggle-btn ${showSquareRestText ? 'is-active' : ''}`}
          data-no-drag="true"
          aria-pressed={showSquareRestText}
          aria-label={squareRestTextLabel}
          title={squareRestTextLabel}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onDoubleClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={toggleSquareRestText}
        >
          <MiniSquareTextIcon visible={showSquareRestText} />
        </button>
      )}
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
        className={`mini-player-shell is-square ${showSquareRestText ? 'has-rest-text' : 'is-clean-rest'}`}
        onMouseDown={handleDragMouseDown}
        onWheel={handleWheelVolume}
      >
        <CoverArt
          src={coverUrl}
          alt={track?.album || 'Now Playing'}
          className="mini-square-cover"
          iconSize={64}
        />

        {/* Rest state bottom WCAG AA scrim: only when resting text is enabled and a track is active */}
        {hasActiveTrack && showSquareRestText && (
          <div className="mini-square-rest-scrim" aria-hidden="true" />
        )}

        {/* Hover overlay: matte cinema blur + top actions + center transport */}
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
        </div>

        {/* Unified 3-line editorial metadata above the hover blur layer (zero jump on hover) */}
        <div className="mini-square-bottom">
          <div className="mini-square-meta">{editorialMetadata}</div>
          <span className="mini-time">
            {formatDuration(position)} / {formatDuration(totalDur)}
          </span>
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
            <div className="mini-meta">{editorialMetadata}</div>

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
              <button
                type="button"
                className={`mini-trans-btn mini-mute-btn ${isMutedVisual ? 'is-muted' : ''}`}
                data-no-drag="true"
                aria-pressed={isMuted}
                aria-label={muteLabel}
                title={muteLabel}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onDoubleClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={() => void player.toggleMute()}
              >
                <MiniMuteIcon isMuted={isMuted} volume={volumeState.volume} />
              </button>
            </div>

            <div className="mini-telemetry">
              {showQuality && (
                <div className="mini-quality" title={qualityFullLabel}>
                  {isLossless && <MiniQualityWaveIcon />}
                  <span className="mini-quality-text">{qualityFullLabel}</span>
                </div>
              )}
              <span className="mini-time">
                {formatDuration(position)} / {formatDuration(totalDur)}
              </span>
            </div>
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
