import { useEffect, useState } from 'react';

export interface PlaybackTimeSnapshot {
  position: number;
  duration: number;
}

type TimeListener = (snap: PlaybackTimeSnapshot) => void;

const TICK_INTERVAL_MS = 160;

/**
 * Isolated playback clock store so high-frequency progress updates NEVER re-render
 * App, LibraryView, Sidebar, AlbumDetailPanel, or Titlebar.
 * Automatically pauses ticks while the window is hidden/minimized (0% tray CPU).
 */
class PlaybackClockStore {
  private anchorPos = 0;
  private anchorTs = performance.now();
  private playing = false;
  private duration = 0;
  private listeners = new Set<TimeListener>();
  private timerId: number | null = null;

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        this.updateTimer();
        if (!document.hidden) {
          this.emit();
        }
      });
    }
  }

  getSnapshot(): PlaybackTimeSnapshot {
    if (!this.playing) {
      return { position: this.anchorPos, duration: this.duration };
    }
    const elapsed = (performance.now() - this.anchorTs) / 1000;
    const pos =
      this.duration > 0
        ? Math.min(this.duration, this.anchorPos + elapsed)
        : this.anchorPos + elapsed;
    return { position: pos, duration: this.duration };
  }

  sync(opts: { position?: number; duration?: number; playing?: boolean }): void {
    const now = performance.now();
    // Always preserve elapsed time whenever `position` is omitted while playing
    if (opts.position === undefined && this.playing) {
      const elapsed = (now - this.anchorTs) / 1000;
      this.anchorPos =
        this.duration > 0
          ? Math.min(this.duration, this.anchorPos + elapsed)
          : this.anchorPos + elapsed;
    }
    if (typeof opts.position === 'number' && Number.isFinite(opts.position)) {
      this.anchorPos = Math.max(0, opts.position);
    }
    if (typeof opts.duration === 'number' && Number.isFinite(opts.duration) && opts.duration >= 0) {
      this.duration = opts.duration;
    }
    if (typeof opts.playing === 'boolean') {
      this.playing = opts.playing;
    }
    this.anchorTs = now;
    this.updateTimer();
    this.emit();
  }

  subscribe(listener: TimeListener): () => void {
    this.listeners.add(listener);
    this.updateTimer();
    return () => {
      this.listeners.delete(listener);
      this.updateTimer();
    };
  }

  private updateTimer(): void {
    const hidden = typeof document !== 'undefined' && document.hidden;
    const shouldRun = this.playing && this.listeners.size > 0 && !hidden;
    if (shouldRun && this.timerId === null) {
      this.timerId = window.setInterval(() => {
        this.emit();
      }, TICK_INTERVAL_MS);
    } else if (!shouldRun && this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}

export const playbackClock = new PlaybackClockStore();

export function usePlaybackTime(): PlaybackTimeSnapshot {
  const [snap, setSnap] = useState<PlaybackTimeSnapshot>(() => playbackClock.getSnapshot());

  useEffect(() => {
    setSnap(playbackClock.getSnapshot());
    return playbackClock.subscribe(setSnap);
  }, []);

  return snap;
}
