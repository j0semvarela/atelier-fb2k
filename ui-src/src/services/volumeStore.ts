import { useSyncExternalStore } from 'react';
import type { VolumeSnapshot } from '@/types/models';
import { clamp } from '@/utils/math';

export type { VolumeSnapshot };

const INITIAL_VOLUME: VolumeSnapshot = {
  volume: 100,
  volumeDb: 0,
  isMuted: false,
};

type VolumeListener = () => void;

class VolumeStore {
  private snapshot: VolumeSnapshot = INITIAL_VOLUME;
  private listeners = new Set<VolumeListener>();

  getSnapshot = (): VolumeSnapshot => this.snapshot;

  subscribe = (listener: VolumeListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  sync(next: Partial<VolumeSnapshot>): void {
    const volume =
      typeof next.volume === 'number' && Number.isFinite(next.volume)
        ? next.volume
        : this.snapshot.volume;
    const volumeDb =
      typeof next.volumeDb === 'number' && Number.isFinite(next.volumeDb)
        ? next.volumeDb
        : this.snapshot.volumeDb;
    const isMuted = typeof next.isMuted === 'boolean' ? next.isMuted : this.snapshot.isMuted;

    if (
      this.snapshot.volume === volume &&
      this.snapshot.volumeDb === volumeDb &&
      this.snapshot.isMuted === isMuted
    ) {
      return;
    }

    this.snapshot = { volume, volumeDb, isMuted };
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  reset(): void {
    this.sync(INITIAL_VOLUME);
  }
}

export const volumeStore = new VolumeStore();

export function getVolumeSnapshot(): VolumeSnapshot {
  return volumeStore.getSnapshot();
}

export function syncVolumeState(next: Partial<VolumeSnapshot>): void {
  volumeStore.sync(next);
}

export function resetVolumeState(): void {
  volumeStore.reset();
}

export function useVolumeState(): VolumeSnapshot {
  return useSyncExternalStore(
    volumeStore.subscribe,
    volumeStore.getSnapshot,
    volumeStore.getSnapshot,
  );
}

export function isUnityVolume(
  vol: Pick<VolumeSnapshot, 'isMuted' | 'volume' | 'volumeDb'>,
): boolean {
  return !vol.isMuted && (vol.volume >= 100 || Math.abs(vol.volumeDb) < 0.05);
}

export function stepVolume(
  vol: Pick<VolumeSnapshot, 'isMuted' | 'volume'>,
  setVolume: (percent: number) => Promise<void>,
  delta: number,
): number {
  const base = vol.isMuted ? 0 : Math.round(vol.volume);
  const next = clamp(base + delta, 0, 100);
  void setVolume(next);
  return next;
}
