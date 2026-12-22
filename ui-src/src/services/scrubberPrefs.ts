import { useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from '@/utils/storage';

export type ScrubberMode = 'waveform' | 'minimal';

const STORAGE_KEY = 'atelier.scrubberMode';
const STORAGE_HANDLER_KEY = Symbol.for('atelier.scrubberPrefs.storageHandler');
const listeners = new Set<() => void>();

function sanitizeMode(raw: string | null): ScrubberMode {
  return raw === 'minimal' ? 'minimal' : 'waveform';
}

function readInitialMode(): ScrubberMode {
  return sanitizeMode(readStorage(STORAGE_KEY));
}

let currentMode: ScrubberMode = readInitialMode();

function emit(): void {
  for (const l of Array.from(listeners)) {
    try {
      l();
    } catch {
      // Isolate throwing scrubber preference subscribers
    }
  }
}

if (typeof window !== 'undefined') {
  const host = globalThis as Record<symbol, ((event: StorageEvent) => void) | undefined>;
  const prevHandler = host[STORAGE_HANDLER_KEY];
  if (prevHandler) {
    window.removeEventListener('storage', prevHandler);
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    const next = sanitizeMode(event.newValue);
    if (next === currentMode) return;
    currentMode = next;
    emit();
  };
  host[STORAGE_HANDLER_KEY] = onStorage;
  window.addEventListener('storage', onStorage);
}

export function setScrubberMode(mode: ScrubberMode): void {
  if (mode === currentMode) return;
  currentMode = mode;
  writeStorage(STORAGE_KEY, mode);
  emit();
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
