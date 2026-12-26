import { useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from '@/utils/storage';

export type ScrubberMode = 'waveform' | 'minimal';
export type ScrubberVariant = 'bar' | 'now-playing';

export const DEFAULT_SCRUBBER_MODES: Readonly<Record<ScrubberVariant, ScrubberMode>> = {
  bar: 'minimal',
  'now-playing': 'waveform',
};

const STORAGE_KEYS: Readonly<Record<ScrubberVariant, string>> = {
  bar: 'atelier.scrubberMode.bar',
  'now-playing': 'atelier.scrubberMode.nowPlaying',
};

const STORAGE_HANDLER_KEY = Symbol.for('atelier.scrubberPrefs.storageHandler');

const listeners: Record<ScrubberVariant, Set<() => void>> = {
  bar: new Set(),
  'now-playing': new Set(),
};

function sanitizeMode(raw: unknown, fallback: ScrubberMode): ScrubberMode {
  if (raw === 'minimal' || raw === 'waveform') return raw;
  return fallback;
}

function readInitialMode(variant: ScrubberVariant): ScrubberMode {
  return sanitizeMode(readStorage(STORAGE_KEYS[variant]), DEFAULT_SCRUBBER_MODES[variant]);
}

const currentModes: Record<ScrubberVariant, ScrubberMode> = {
  bar: readInitialMode('bar'),
  'now-playing': readInitialMode('now-playing'),
};

function emit(variant: ScrubberVariant): void {
  for (const l of Array.from(listeners[variant])) {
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
    if (event.key === null) {
      for (const variant of ['bar', 'now-playing'] as const) {
        const next = DEFAULT_SCRUBBER_MODES[variant];
        if (next !== currentModes[variant]) {
          currentModes[variant] = next;
          emit(variant);
        }
      }
      return;
    }
    const variant: ScrubberVariant | null =
      event.key === STORAGE_KEYS.bar
        ? 'bar'
        : event.key === STORAGE_KEYS['now-playing']
          ? 'now-playing'
          : null;
    if (!variant) return;
    const next = sanitizeMode(event.newValue, DEFAULT_SCRUBBER_MODES[variant]);
    if (next === currentModes[variant]) return;
    currentModes[variant] = next;
    emit(variant);
  };
  host[STORAGE_HANDLER_KEY] = onStorage;
  window.addEventListener('storage', onStorage);
}

export function getScrubberMode(variant: ScrubberVariant): ScrubberMode {
  return currentModes[variant];
}

export function setScrubberMode(variant: ScrubberVariant, mode: ScrubberMode): void {
  const safeMode = sanitizeMode(mode, DEFAULT_SCRUBBER_MODES[variant]);
  if (safeMode === currentModes[variant]) return;
  currentModes[variant] = safeMode;
  writeStorage(STORAGE_KEYS[variant], safeMode);
  emit(variant);
}

export function toggleScrubberMode(variant: ScrubberVariant): ScrubberMode {
  const next: ScrubberMode = currentModes[variant] === 'waveform' ? 'minimal' : 'waveform';
  setScrubberMode(variant, next);
  return next;
}

const subscribeByVariant: Record<ScrubberVariant, (listener: () => void) => () => void> = {
  bar: (listener) => {
    listeners.bar.add(listener);
    return () => listeners.bar.delete(listener);
  },
  'now-playing': (listener) => {
    listeners['now-playing'].add(listener);
    return () => listeners['now-playing'].delete(listener);
  },
};

const snapshotByVariant: Record<ScrubberVariant, () => ScrubberMode> = {
  bar: () => currentModes.bar,
  'now-playing': () => currentModes['now-playing'],
};

export function useScrubberMode(variant: ScrubberVariant): ScrubberMode {
  const subscribe = subscribeByVariant[variant];
  const getSnapshot = snapshotByVariant[variant];
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
