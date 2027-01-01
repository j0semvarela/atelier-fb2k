import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { Track } from 'foo-webview-sdk';
import { Disc3, Star } from 'lucide-react';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import type { PresencePhase } from '@/hooks/useAnimatedPresence';
import { useDismissable } from '@/hooks/useDismissable';
import { useQueueData } from '@/hooks/useQueueData';
import { CoverArt } from '@/components/CoverArt';
import { PlaybackScrubber } from '@/components/PlaybackScrubber';
import { OutputDevicePopover } from '@/components/OutputDevicePopover';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { LyricsIcon, MoreIcon, QueueIcon } from '@/components/PlaybackIcons';
import { TransportControls } from '@/components/TransportControls';
import { VolumeIcon, VolumePopoverContent } from '@/components/VolumeControls';
import { isUnityVolume, stepVolume, useVolumeState } from '@/services/volumeStore';
import {
  computeBackdropStageStyle,
  NowPlayingBackdrop,
  useAmbientBackdrop,
} from '@/components/now-playing/NowPlayingBackdrop';
import { NowPlayingSidePanel } from '@/components/now-playing/NowPlayingSidePanel';
import type { ClassicalPlaybackMeta } from '@/classical';
import { BookletButton } from '@/components/classical/BookletButton';
import { getParentDir, getTrackQualityInfo, trackKey } from '@/utils/format';
import {
  fetchTrackExplicit,
  getTrackRating,
  isHostAvailable,
  setTrackRating as persistTrackRating,
  showNowPlayingContextMenu,
} from '@/services/fbActions';
import { useShowRatings } from '@/services/uiPrefs';

const ArtworkLightbox = lazy(() =>
  import('@/components/ArtworkLightbox').then((m) => ({ default: m.ArtworkLightbox })),
);

function getWorkTitleDensity(workTitle: string): 'short' | 'medium' | 'long' {
  const len = workTitle.trim().length;
  if (len <= 32) return 'short';
  if (len <= 58) return 'medium';
  return 'long';
}

export interface NowPlayingViewProps {
  player: PlaybackHookResult;
  cacheVersion: number;
  audioConsoleOpen: boolean;
  onToggleAudioConsole: () => void;
  onCloseAudioConsole?: () => void;
  outputPopoverRequest: number | null;
  onConsumeOutputPopoverRequest: () => void;
  onNavigateToArtist?: (artistName: string) => void;
  onNavigateToTrackAlbum?: (track: Track) => void;
  onToast?: (msg: string) => void;
  presencePhase?: PresencePhase;
  classicalMeta?: ClassicalPlaybackMeta | null;
}

export const NowPlayingView: React.FC<NowPlayingViewProps> = React.memo(
  ({
    player,
    cacheVersion,
    audioConsoleOpen,
    onToggleAudioConsole,
    onCloseAudioConsole,
    outputPopoverRequest,
    onConsumeOutputPopoverRequest,
    onNavigateToArtist,
    onNavigateToTrackAlbum,
    onToast,
    presencePhase = 'entered',
    classicalMeta,
  }) => {
    const isExiting = presencePhase === 'exiting';
    const { playback, coverUrl, outputState, refreshOutputDevices, selectOutputDevice } = player;
    const volumeState = useVolumeState();
    const showRatings = useShowRatings();

    const [sidePanel, setSidePanel] = useState<'none' | 'queue' | 'lyrics'>('none');
    const [lightboxOpen, setLightboxOpen] = useState(false);
    const [isExplicit, setIsExplicit] = useState(false);
    const [trackRating, setTrackRating] = useState<number>(0);
    const [volOpen, setVolOpen] = useState(false);
    const [outputOpen, setOutputOpen] = useState(false);
    const [creditsPopoverOpen, setCreditsPopoverOpen] = useState(false);
    const [volHudVisible, setVolHudVisible] = useState(false);
    const [isZenIdle, setIsZenIdle] = useState(false);

    const volPopoverRef = useRef<HTMLDivElement>(null);
    const creditsPopoverRef = useRef<HTMLDivElement>(null);
    const volHudTimerRef = useRef<number | null>(null);
    const zenTimerRef = useRef<number | null>(null);
    const lastZenResetRef = useRef(0);
    const isZenIdleRef = useRef(false);
    const lastVolSigRef = useRef<string | null>(null);
    const mountedRef = useRef(true);
    const ratingSeqRef = useRef(0);

    isZenIdleRef.current = isZenIdle;

    const ambientBackdrop = useAmbientBackdrop(coverUrl);
    const trackSig = playback.track ? trackKey(playback.track) : '';
    const activeTrackSigRef = useRef(trackSig);
    activeTrackSigRef.current = trackSig;
    const {
      queueItems,
      playlistTracks: playingListTracks,
      playingPlaylistIndex,
      clearQueue,
    } = useQueueData({
      includePlaylist: sidePanel === 'queue',
      playlistScope: 'window',
      trackSignature: trackSig,
    });

    // Subtle Zen idle dim: after 5.5s without interaction in pure Cinema mode, soften secondary chrome
    useEffect(() => {
      const clearZen = () => {
        if (zenTimerRef.current !== null) {
          window.clearTimeout(zenTimerRef.current);
          zenTimerRef.current = null;
        }
      };

      if (
        isExiting ||
        sidePanel !== 'none' ||
        volOpen ||
        outputOpen ||
        creditsPopoverOpen ||
        audioConsoleOpen ||
        lightboxOpen ||
        playback.state !== 'playing'
      ) {
        clearZen();
        setIsZenIdle(false);
        return;
      }

      const scheduleZen = (force: boolean) => {
        const now = performance.now();
        if (!force && !isZenIdleRef.current && now - lastZenResetRef.current < 350) {
          return;
        }
        lastZenResetRef.current = now;
        if (isZenIdleRef.current) {
          setIsZenIdle(false);
        }
        clearZen();
        zenTimerRef.current = window.setTimeout(() => {
          zenTimerRef.current = null;
          setIsZenIdle(true);
        }, 5500);
      };

      const onMouseMove = () => scheduleZen(false);
      const onActiveInput = () => scheduleZen(true);

      scheduleZen(true);
      window.addEventListener('mousemove', onMouseMove, { passive: true });
      window.addEventListener('mousedown', onActiveInput, { passive: true });
      window.addEventListener('keydown', onActiveInput, { passive: true });

      return () => {
        clearZen();
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mousedown', onActiveInput);
        window.removeEventListener('keydown', onActiveInput);
      };
    }, [
      isExiting,
      sidePanel,
      volOpen,
      outputOpen,
      creditsPopoverOpen,
      audioConsoleOpen,
      lightboxOpen,
      playback.state,
    ]);

    useEffect(() => {
      if (!isExiting) return;
      setVolOpen(false);
      setOutputOpen(false);
      setCreditsPopoverOpen(false);
      setLightboxOpen(false);
    }, [isExiting]);

    useEffect(() => {
      setCreditsPopoverOpen(false);
    }, [trackSig]);

    useDismissable(volOpen && !isExiting, volPopoverRef, () => setVolOpen(false));
    useDismissable(creditsPopoverOpen && !isExiting, creditsPopoverRef, () =>
      setCreditsPopoverOpen(false),
    );

    const closeAudioConsoleIfOpen = useCallback(() => {
      if (!audioConsoleOpen) return;
      if (onCloseAudioConsole) {
        onCloseAudioConsole();
      } else {
        onToggleAudioConsole();
      }
    }, [audioConsoleOpen, onCloseAudioConsole, onToggleAudioConsole]);

    const handleToggleVol = () => {
      const next = !volOpen;
      if (next) {
        setOutputOpen(false);
        closeAudioConsoleIfOpen();
      }
      setVolOpen(next);
    };

    const handleOutputOpenChange = useCallback(
      (next: boolean) => {
        if (next) {
          setVolOpen(false);
          closeAudioConsoleIfOpen();
        }
        setOutputOpen(next);
      },
      [closeAudioConsoleIfOpen],
    );

    useEffect(() => {
      if (outputPopoverRequest === null) return;
      setVolOpen(false);
      closeAudioConsoleIfOpen();
      setOutputOpen(true);
      onConsumeOutputPopoverRequest();
    }, [outputPopoverRequest, onConsumeOutputPopoverRequest, closeAudioConsoleIfOpen]);

    // Show transient Volume HUD pill whenever foobar2000 volume changes (skip initial mount)
    useEffect(() => {
      const sig = `${Math.round(volumeState.volume)}:${volumeState.isMuted ? 1 : 0}`;
      if (lastVolSigRef.current === null) {
        lastVolSigRef.current = sig;
        return;
      }
      if (lastVolSigRef.current === sig) return;
      lastVolSigRef.current = sig;

      if (volOpen) return;
      setVolHudVisible(true);
      if (volHudTimerRef.current !== null) window.clearTimeout(volHudTimerRef.current);
      volHudTimerRef.current = window.setTimeout(() => {
        volHudTimerRef.current = null;
        setVolHudVisible(false);
      }, 1500);
    }, [volumeState.volume, volumeState.isMuted, volOpen]);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        if (volHudTimerRef.current !== null) window.clearTimeout(volHudTimerRef.current);
      };
    }, []);

    // Fetch Explicit badge & live rating on track change
    const trackPath = playback.track?.path;
    const trackSubsong = playback.track?.subsong ?? 0;
    const trackInitialRating = playback.track?.rating ?? 0;

    useEffect(() => {
      let active = true;
      const reqSeq = ++ratingSeqRef.current;
      if (!trackPath || !isHostAvailable()) {
        setIsExplicit(false);
        setTrackRating(trackInitialRating);
        return;
      }
      setTrackRating(trackInitialRating);
      void fetchTrackExplicit({ path: trackPath, subsong: trackSubsong }).then((ex) => {
        if (active) setIsExplicit(ex);
      });
      if (showRatings) {
        void getTrackRating(trackPath, trackSubsong).then((res) => {
          if (active && reqSeq === ratingSeqRef.current && res.success) {
            setTrackRating(res.rating || 0);
          }
        });
      }
      return () => {
        active = false;
      };
    }, [trackPath, trackSubsong, trackInitialRating, showRatings]);

    const track = playback.track;
    const tech = playback.tech;
    const currentKey = track ? trackKey(track) : null;

    const { isLossless, qualityTierLabel, qualitySpecLabel } = getTrackQualityInfo({
      codec: tech?.codec,
      fallbackCodec: track?.codec,
      encoding: tech?.encoding,
      sampleRate: tech?.sampleRate,
      fallbackSampleRate: track?.sampleRate,
      bitDepth: tech?.bitDepth,
    });

    const handleClearQueue = async () => {
      try {
        await clearQueue();
        onToast?.('Playback queue cleared');
      } catch {
        onToast?.('Failed to clear playback queue');
      }
    };

    const toggleSide = (mode: 'queue' | 'lyrics') => {
      setSidePanel((prev) => (prev === mode ? 'none' : mode));
    };

    const handleRateTrack = async (star: number) => {
      if (!track?.path || !isHostAvailable()) return;
      const reqSig = trackKey(track);
      const prevRating = trackRating;
      const next = prevRating === star ? 0 : star;
      const seq = ++ratingSeqRef.current;
      setTrackRating(next);
      const ok = await persistTrackRating(track.path, next, track.subsong);
      if (
        !mountedRef.current ||
        activeTrackSigRef.current !== reqSig ||
        ratingSeqRef.current !== seq
      ) {
        return;
      }
      if (ok) {
        onToast?.(next > 0 ? `Rated ${next} ★` : 'Rating cleared');
      } else {
        setTrackRating(prevRating);
        onToast?.('Failed to update track rating');
      }
    };

    const handleVolumeWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      stepVolume(volumeState, player.setVolume, e.deltaY < 0 ? 2 : -2);
    };

    const isBitPerfectVol = isUnityVolume(volumeState);
    const releaseYear = track?.date ? String(track.date).match(/\d{4}/)?.[0] || '' : '';
    const stageStyle = computeBackdropStageStyle(ambientBackdrop);
    const activeClassical = track && classicalMeta ? classicalMeta : null;
    const isClassicalSingleMovement = Boolean(
      activeClassical && !activeClassical.movementProgressLabel,
    );
    const classicalTitleDensity = activeClassical
      ? getWorkTitleDensity(activeClassical.workTitle)
      : 'short';
    const classicalMovementTooltip = activeClassical?.movementProgressLabel
      ? [
          activeClassical.movementProgressLabel,
          activeClassical.arrangementNote ? `(${activeClassical.arrangementNote})` : '',
          activeClassical.editorialNote ? `(${activeClassical.editorialNote})` : '',
        ]
          .filter(Boolean)
          .join(' ')
      : '';
    const classicalSingleMeta = isClassicalSingleMovement
      ? [activeClassical?.arrangementNote, releaseYear].filter(Boolean).join(' · ')
      : '';
    const classicalPrimaryCreditsText = activeClassical
      ? activeClassical.primaryCredits.length > 0
        ? activeClassical.primaryCredits.join(' · ')
        : activeClassical.creditsLine
      : '';
    const bookletAlbumDir = track
      ? activeClassical?.albumDir || getParentDir(track.absolutePath || track.path)
      : '';

    return (
      <div
        className={`now-playing-stage ${isZenIdle ? 'is-zen-idle' : ''}`}
        style={stageStyle}
        data-presence={presencePhase}
        aria-hidden={isExiting ? true : undefined}
        inert={isExiting}
      >
        <NowPlayingBackdrop ambient={ambientBackdrop} />

        {/* Transient Volume HUD (appears briefly ONLY when foobar2000 volume changes) */}
        <div
          className={`np-volume-hud ${volHudVisible ? 'is-visible' : ''}`}
          aria-hidden={!volHudVisible}
        >
          <VolumeIcon isMuted={volumeState.isMuted} volume={volumeState.volume} size={14} />
          <div className="np-volume-hud-bar">
            <div
              className="np-volume-hud-fill"
              style={{ width: `${volumeState.isMuted ? 0 : Math.round(volumeState.volume)}%` }}
            />
          </div>
          <span className="np-volume-hud-val">
            {volumeState.isMuted
              ? 'Muted'
              : isBitPerfectVol
                ? '0.00 dB'
                : `${volumeState.volumeDb.toFixed(1)} dB`}
          </span>
        </div>

        <div className={`np-content ${sidePanel === 'none' ? 'is-centered' : 'has-side'}`}>
          <div className="np-showcase">
            <div className="np-player-column">
              <div className="np-art-stage">
                <div
                  className={`np-cover-frame is-clickable ${playback.state === 'playing' ? 'is-playing' : ''}`}
                  role={track ? 'button' : undefined}
                  tabIndex={track ? 0 : undefined}
                  aria-label={
                    track ? `Inspect full artwork for ${track.album || track.title}` : undefined
                  }
                  title={track ? 'Click to inspect full artwork & booklet' : undefined}
                  onClick={() => {
                    if (track) setLightboxOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (track && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      e.stopPropagation();
                      setLightboxOpen(true);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    void showNowPlayingContextMenu();
                  }}
                >
                  <CoverArt
                    src={coverUrl}
                    cacheVersion={cacheVersion}
                    alt={track?.album || 'Now Playing'}
                    className="np-cover-art"
                    iconSize={88}
                  />
                </div>
              </div>

              <div className="np-controls-stage">
                {track ? (
                  <>
                    <div
                      className="np-track-header"
                      onContextMenu={(e) => {
                        e.preventDefault();
                        void showNowPlayingContextMenu();
                      }}
                    >
                      <div
                        className={`np-track-headings ${activeClassical ? `np-track-headings--classical${isClassicalSingleMovement ? ' is-single-movement' : ''}` : ''}`}
                      >
                        {activeClassical ? (
                          <>
                            {activeClassical.composerName && (
                              <div
                                className="np-classical-composer"
                                title={activeClassical.composerName}
                              >
                                {activeClassical.composerName}
                              </div>
                            )}

                            <div className="np-title-line">
                              <h1
                                className="np-title np-classical-work"
                                data-title-density={classicalTitleDensity}
                                title={activeClassical.workTitle}
                              >
                                {activeClassical.workTitle}
                                {isExplicit && (
                                  <span className="explicit-badge np-explicit" title="Explicit">
                                    E
                                  </span>
                                )}
                              </h1>
                            </div>

                            {activeClassical.movementProgressLabel && (
                              <div
                                className="np-classical-movement"
                                title={classicalMovementTooltip}
                              >
                                {activeClassical.movementProgressLabel}
                              </div>
                            )}

                            {classicalPrimaryCreditsText && (
                              <div className="np-classical-credits-row" ref={creditsPopoverRef}>
                                <div
                                  className="np-classical-credits"
                                  title={activeClassical.creditsLine}
                                >
                                  {classicalPrimaryCreditsText}
                                </div>
                                {activeClassical.overflowCreditsCount > 0 && (
                                  <div className="np-credits-overflow-wrap">
                                    <button
                                      type="button"
                                      className={`np-credits-overflow-btn ${creditsPopoverOpen ? 'is-open' : ''}`}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => setCreditsPopoverOpen((prev) => !prev)}
                                      title={activeClassical.creditsLine}
                                      aria-label={`Show all ${activeClassical.creditsList.length} performers`}
                                      aria-haspopup="dialog"
                                      aria-expanded={creditsPopoverOpen}
                                    >
                                      +{activeClassical.overflowCreditsCount}
                                    </button>
                                    {creditsPopoverOpen && (
                                      <div
                                        className="output-popover np-credits-popover"
                                        role="dialog"
                                        aria-label="Full performer credits"
                                      >
                                        <div className="output-popover-header np-credits-popover-header">
                                          <div className="output-popover-heading">
                                            <div className="output-popover-title">Performers</div>
                                            <div className="output-popover-sub">
                                              {activeClassical.creditsList.length} credited
                                            </div>
                                          </div>
                                        </div>
                                        <ul className="np-credits-popover-list">
                                          {activeClassical.creditsList.map((credit) => (
                                            <li key={credit} className="np-credits-popover-item">
                                              {credit}
                                            </li>
                                          ))}
                                        </ul>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                            {classicalSingleMeta && (
                              <div className="np-classical-single-meta" title={classicalSingleMeta}>
                                {classicalSingleMeta}
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            {track.album && (
                              <button
                                type="button"
                                className="np-album-kicker"
                                title={`Open album: ${track.album}`}
                                onClick={() => onNavigateToTrackAlbum?.(track)}
                              >
                                <span className="np-album-kicker-name">{track.album}</span>
                                {releaseYear && (
                                  <span className="np-album-kicker-year">· {releaseYear}</span>
                                )}
                              </button>
                            )}

                            <div className="np-title-line">
                              <h1 className="np-title" title={track.title}>
                                {track.title || 'Untitled Track'}
                                {isExplicit && (
                                  <span className="explicit-badge np-explicit" title="Explicit">
                                    E
                                  </span>
                                )}
                              </h1>
                            </div>

                            <div className="np-artist-row">
                              <button
                                type="button"
                                className="np-artist np-link-btn"
                                title={track.artist ? `View artist: ${track.artist}` : undefined}
                                onClick={() => {
                                  const artistName = track.albumArtist || track.artist;
                                  if (artistName) onNavigateToArtist?.(artistName);
                                }}
                              >
                                {track.artist || 'Unknown Artist'}
                              </button>
                            </div>
                          </>
                        )}

                        {showRatings && (
                          <div
                            className="np-stars np-stars-inline"
                            role="group"
                            aria-label="Track rating"
                          >
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                type="button"
                                className={`np-star-btn ${star <= trackRating ? 'is-filled' : ''}`}
                                onClick={() => void handleRateTrack(star)}
                                title={
                                  star === trackRating
                                    ? 'Clear rating'
                                    : `Rate ${star} star${star > 1 ? 's' : ''}`
                                }
                                aria-label={`Rate ${star} out of 5`}
                              >
                                <Star
                                  size={12}
                                  fill={star <= trackRating ? 'currentColor' : 'none'}
                                />
                              </button>
                            ))}
                          </div>
                        )}

                        <BookletButton
                          albumDir={bookletAlbumDir}
                          cacheVersion={cacheVersion}
                          variant="compact"
                          onToast={onToast}
                        />
                      </div>
                    </div>

                    <PlaybackScrubber
                      variant="now-playing"
                      trackPath={track.path}
                      trackSubsong={track.subsong}
                      fallbackDuration={playback.duration || track.duration || 0}
                      centerSlot={
                        qualityTierLabel ? (
                          <span className="np-lossless-inline np-lossless-static">
                            {isLossless && (
                              <LosslessWaveGlyph
                                className="np-lossless-glyph is-static"
                                width={18}
                                height={12}
                              />
                            )}
                            <span className="np-lossless-tier">{qualityTierLabel}</span>
                            {qualitySpecLabel && (
                              <>
                                <span className="np-lossless-sep" aria-hidden="true">
                                  ·
                                </span>
                                <span className="np-lossless-spec">{qualitySpecLabel}</span>
                              </>
                            )}
                          </span>
                        ) : undefined
                      }
                      onSeek={player.seekTo}
                    />

                    <TransportControls player={player} variant="now-playing" />

                    <div className="np-bottom-strip">
                      <button
                        type="button"
                        className={`np-util-btn pb-ctl pb-ctl--aux ${sidePanel === 'lyrics' ? 'is-active' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => toggleSide('lyrics')}
                        title="Lyrics"
                        aria-label="Toggle Lyrics"
                        aria-expanded={sidePanel === 'lyrics'}
                      >
                        <LyricsIcon size={18} />
                      </button>

                      <div
                        className="pb-popover-wrap"
                        ref={volPopoverRef}
                        onWheel={handleVolumeWheel}
                      >
                        <button
                          type="button"
                          className={`np-util-btn pb-ctl pb-ctl--aux ${volOpen ? 'is-active' : ''}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={handleToggleVol}
                          title={
                            isBitPerfectVol
                              ? 'Volume: 0.00 dB (Bit-Perfect) · Click or scroll wheel'
                              : `Volume: ${volumeState.isMuted ? 'Muted' : `${volumeState.volumeDb.toFixed(1)} dB`} · Click or scroll wheel`
                          }
                          aria-label="Volume control"
                          aria-haspopup="dialog"
                          aria-expanded={volOpen}
                        >
                          <VolumeIcon
                            isMuted={volumeState.isMuted}
                            volume={volumeState.volume}
                            size={18}
                          />
                          {!isBitPerfectVol && (
                            <span className="np-vol-attenuated-dot" aria-hidden="true" />
                          )}
                        </button>

                        {volOpen && (
                          <VolumePopoverContent
                            player={player}
                            popoverClassName="np-vol-popover"
                            muteBtnClassName="np-vol-icon"
                            sliderClassName="np-vol-slider"
                            pillAttenuatedClass="is-attenuated"
                          />
                        )}
                      </div>

                      <OutputDevicePopover
                        variant="now-playing"
                        layoutKey={sidePanel}
                        outputState={outputState}
                        refreshOutputDevices={refreshOutputDevices}
                        selectOutputDevice={selectOutputDevice}
                        isOpen={outputOpen}
                        onOpenChange={handleOutputOpenChange}
                        onToast={onToast}
                      />

                      <button
                        type="button"
                        className={`np-util-btn pb-ctl pb-ctl--aux ${sidePanel === 'queue' ? 'is-active' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => toggleSide('queue')}
                        title="Playing Next"
                        aria-label="Toggle Playing Next"
                        aria-expanded={sidePanel === 'queue'}
                      >
                        <QueueIcon size={18} />
                        {queueItems.length > 0 && (
                          <span className="np-util-dot">{queueItems.length}</span>
                        )}
                      </button>

                      <button
                        type="button"
                        className="np-util-btn pb-ctl pb-ctl--aux"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void showNowPlayingContextMenu()}
                        title="foobar2000 native menu (Convert, Properties…)"
                        aria-label="Track options"
                      >
                        <MoreIcon size={18} />
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="np-meta empty">
                    <Disc3 size={28} className="muted-icon" />
                    <h2>Not Playing</h2>
                    <p>Choose an album in Library or double-click any track to begin.</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {sidePanel !== 'none' && (
            <NowPlayingSidePanel
              mode={sidePanel}
              track={track}
              currentKey={currentKey}
              queueItems={queueItems}
              playingListTracks={playingListTracks}
              playingPlaylistIndex={playingPlaylistIndex}
              cacheVersion={cacheVersion}
              onClearQueue={handleClearQueue}
              onSeek={player.seekTo}
              onToast={onToast}
            />
          )}
        </div>

        {lightboxOpen && !isExiting && (
          <Suspense fallback={null}>
            <ArtworkLightbox
              isOpen={lightboxOpen && !isExiting}
              trackPath={track?.path}
              absolutePath={track?.absolutePath}
              initialCoverUrl={coverUrl}
              albumTitle={track?.album || track?.title || 'Artwork'}
              artistName={track?.artist}
              onClose={() => setLightboxOpen(false)}
            />
          </Suspense>
        )}
      </div>
    );
  },
);

NowPlayingView.displayName = 'NowPlayingView';
