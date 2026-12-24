import React from 'react';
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
          <ShuffleIcon size={subSize} />
        </button>

        <button
          type="button"
          className={`${mainClass} pb-ctl pb-ctl--skip pb-ctl--prev`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.prevTrack()}
          title="Previous track"
          aria-label="Previous track"
        >
          <span className="pb-ctl-glyph" aria-hidden="true">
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
          <PlayPauseGlyph isPlaying={isPlaying} size={playSize} />
        </button>

        <button
          type="button"
          className={`${mainClass} pb-ctl pb-ctl--skip pb-ctl--next`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.nextTrack()}
          title="Next track"
          aria-label="Next track"
        >
          <span className="pb-ctl-glyph" aria-hidden="true">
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
          {isRepeatOne ? <RepeatOneIcon size={subSize} /> : <RepeatIcon size={subSize} />}
        </button>
      </div>
    );
  },
);

TransportControls.displayName = 'TransportControls';
