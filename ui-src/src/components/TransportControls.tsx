import React, { useState } from 'react';
import type { PlaybackOrder } from '@/types/models';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import {
  NextIcon,
  PlayPauseGlyph,
  PrevIcon,
  RepeatIcon,
  RepeatOneIcon,
  ShuffleIcon,
} from '@/components/PlaybackIcons';

export function getPlaybackOrderFlags(order: PlaybackOrder) {
  const isShuffled = order.startsWith('shuffle') || order === 'random';
  const isRepeatAll = order === 'repeat-playlist';
  const isRepeatOne = order === 'repeat-track';
  const repeatTitle = isRepeatOne
    ? 'Repeat: Track'
    : isRepeatAll
      ? 'Repeat: Playlist'
      : 'Repeat: Off';
  return { isShuffled, isRepeatAll, isRepeatOne, repeatTitle };
}

interface TransportControlsProps {
  player: PlaybackHookResult;
  variant: 'bar' | 'now-playing';
}

export const TransportControls: React.FC<TransportControlsProps> = React.memo(
  ({ player, variant }) => {
    const { playback } = player;
    const isNowPlaying = variant === 'now-playing';
    const isPlaying = playback.state === 'playing';
    const { isShuffled, isRepeatAll, isRepeatOne, repeatTitle } = getPlaybackOrderFlags(
      playback.order,
    );
    const repeatMode = isRepeatOne ? 2 : isRepeatAll ? 1 : 0;

    // Mount-safe one-shot counters (> 0 triggers replay strictly on inner <span aria-hidden="true">).
    const [prevIsPlaying, setPrevIsPlaying] = useState(isPlaying);
    const [playTrigger, setPlayTrigger] = useState(0);
    const [prevShuffled, setPrevShuffled] = useState(isShuffled);
    const [shuffleTrigger, setShuffleTrigger] = useState(0);
    const [prevRepeatMode, setPrevRepeatMode] = useState(repeatMode);
    const [repeatTrigger, setRepeatTrigger] = useState(0);
    const [prevKickCount, setPrevKickCount] = useState(0);
    const [nextKickCount, setNextKickCount] = useState(0);

    if (isPlaying !== prevIsPlaying) {
      setPrevIsPlaying(isPlaying);
      setPlayTrigger((n) => n + 1);
    }

    if (isShuffled !== prevShuffled) {
      setPrevShuffled(isShuffled);
      setShuffleTrigger((n) => n + 1);
    }

    if (repeatMode !== prevRepeatMode) {
      setPrevRepeatMode(repeatMode);
      setRepeatTrigger((n) => n + 1);
    }

    const containerClass = isNowPlaying ? 'np-transport' : 'pb-transport';
    const subClass = isNowPlaying ? 'np-trans-sub' : 'pb-ctrl-btn sm';
    const mainClass = isNowPlaying ? 'np-trans-main' : 'pb-ctrl-btn';
    const playClass = isNowPlaying ? 'np-trans-play' : 'pb-play-btn';

    const subSize = isNowPlaying ? 17 : 15;
    const skipSize = isNowPlaying ? 25 : 18;
    const playSize = isNowPlaying ? 31 : 21;

    return (
      <div className={containerClass}>
        <button
          type="button"
          className={`${subClass} pb-ctl pb-ctl--aux ${isShuffled ? 'is-active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.toggleShuffle()}
          title={isShuffled ? 'Shuffle: On' : 'Shuffle: Off'}
          aria-label="Shuffle"
        >
          <span
            key={shuffleTrigger > 0 ? shuffleTrigger : undefined}
            className={`pb-ctl-aux-glyph${shuffleTrigger > 0 ? ' is-popping' : ''}`}
            aria-hidden="true"
          >
            <ShuffleIcon size={subSize} />
          </span>
        </button>

        <button
          type="button"
          className={`${mainClass} pb-ctl pb-ctl--skip pb-ctl--prev`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setPrevKickCount((n) => n + 1);
            void player.prevTrack();
          }}
          title="Previous track"
          aria-label="Previous track"
        >
          <span
            key={prevKickCount > 0 ? prevKickCount : undefined}
            className={`pb-ctl-glyph${prevKickCount > 0 ? ' is-kicking' : ''}`}
            aria-hidden="true"
          >
            <PrevIcon size={skipSize} />
          </span>
        </button>

        <button
          type="button"
          className={`${playClass} pb-ctl pb-ctl--play`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.togglePlayPause()}
          title={isPlaying ? 'Pause' : 'Play'}
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          <span
            key={playTrigger > 0 ? playTrigger : undefined}
            className={`pb-ctl-play-glyph${playTrigger > 0 ? ' is-animating' : ''}`}
            aria-hidden="true"
          >
            <PlayPauseGlyph isPlaying={isPlaying} size={playSize} />
          </span>
        </button>

        <button
          type="button"
          className={`${mainClass} pb-ctl pb-ctl--skip pb-ctl--next`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setNextKickCount((n) => n + 1);
            void player.nextTrack();
          }}
          title="Next track"
          aria-label="Next track"
        >
          <span
            key={nextKickCount > 0 ? nextKickCount : undefined}
            className={`pb-ctl-glyph${nextKickCount > 0 ? ' is-kicking' : ''}`}
            aria-hidden="true"
          >
            <NextIcon size={skipSize} />
          </span>
        </button>

        <button
          type="button"
          className={`${subClass} pb-ctl pb-ctl--aux ${isRepeatAll || isRepeatOne ? 'is-active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.cycleRepeat()}
          title={repeatTitle}
          aria-label="Repeat"
        >
          <span
            key={repeatTrigger > 0 ? repeatTrigger : undefined}
            className={`pb-ctl-aux-glyph${repeatTrigger > 0 ? ' is-popping' : ''}`}
            aria-hidden="true"
          >
            {isRepeatOne ? <RepeatOneIcon size={subSize} /> : <RepeatIcon size={subSize} />}
          </span>
        </button>
      </div>
    );
  },
);

TransportControls.displayName = 'TransportControls';
