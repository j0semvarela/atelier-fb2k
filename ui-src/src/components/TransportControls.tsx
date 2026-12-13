import React from 'react';
import { Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from 'lucide-react';
import type { PlaybackOrder } from '@/types/models';
import type { PlaybackHookResult } from '@/hooks/usePlayback';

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
    const playOffset = isNowPlaying ? 3 : 2;

    return (
      <div className={containerClass}>
        <button
          type="button"
          className={`${subClass} ${isShuffled ? 'is-active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.toggleShuffle()}
          title={isShuffled ? 'Shuffle: On' : 'Shuffle: Off'}
          aria-label="Shuffle"
        >
          <Shuffle size={subSize} strokeWidth={1.7} />
        </button>

        <button
          type="button"
          className={mainClass}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.prevTrack()}
          title="Previous track"
          aria-label="Previous track"
        >
          <SkipBack size={skipSize} fill="currentColor" strokeWidth={1.5} />
        </button>

        <button
          type="button"
          className={playClass}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.togglePlayPause()}
          title={isPlaying ? 'Pause' : 'Play'}
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? (
            <Pause size={playSize} fill="currentColor" strokeWidth={1.5} />
          ) : (
            <Play
              size={playSize}
              fill="currentColor"
              strokeWidth={1.5}
              style={{ marginLeft: playOffset }}
            />
          )}
        </button>

        <button
          type="button"
          className={mainClass}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.nextTrack()}
          title="Next track"
          aria-label="Next track"
        >
          <SkipForward size={skipSize} fill="currentColor" strokeWidth={1.5} />
        </button>

        <button
          type="button"
          className={`${subClass} ${isRepeatAll || isRepeatOne ? 'is-active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.cycleRepeat()}
          title={repeatTitle}
          aria-label="Repeat"
        >
          {isRepeatOne ? (
            <Repeat1 size={subSize} strokeWidth={1.7} />
          ) : (
            <Repeat size={subSize} strokeWidth={1.7} />
          )}
        </button>
      </div>
    );
  },
);

TransportControls.displayName = 'TransportControls';
