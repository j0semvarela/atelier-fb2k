import { useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from '@/utils/storage';

export type ScrubberMode = 'waveform' | 'minimal';

const STORAGE_KEY = 'atelier.scrubberMode';
const listeners = new Set<() => void>();

function readInitialMode(): ScrubberMode {
  return readStorage(STORAGE_KEY) === 'minimal' ? 'minimal' : 'waveform';
}

let currentMode: ScrubberMode = readInitialMode();

export function setScrubberMode(mode: ScrubberMode): void {
  if (mode === currentMode) return;
  currentMode = mode;
  writeStorage(STORAGE_KEY, mode);
  for (const l of listeners) l();
}

export function toggleScrubberMode(): ScrubberMode {
  const next: ScrubberMode = currentMode === 'waveform' ? 'minimal' : 'waveform';
  setScrubberMode(next);
  return next;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): ScrubberMode {
  return currentMode;
}

export function useScrubberMode(): ScrubberMode {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
