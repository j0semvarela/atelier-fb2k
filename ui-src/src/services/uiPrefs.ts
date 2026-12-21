import { useSyncExternalStore } from 'react';
import fb from 'foo-webview-sdk';
import { logDiag } from '@/services/diagLog';
import { readJson, readStorage, writeJson } from '@/utils/storage';

import type { ViewTab } from '@/types/models';

export type ThemeMode = 'liquid-dark' | 'oled-black' | 'mica';
export type StartupView = ViewTab;

export interface UiPreferences {
  themeMode: ThemeMode;
  startupView: StartupView;
  showRatings: boolean;
  taskbarProgress: boolean;
}

const STORAGE_KEY = 'atelier.uiPrefs.v1';
const LEGACY_RATINGS_KEY = 'atelier.showRatings';
const HOST_CONFIG_KEY = 'atelier.uiPrefs';
const STORAGE_HANDLER_KEY = Symbol.for('atelier.uiPrefs.storageHandler');

const DEFAULT_PREFS: UiPreferences = {
  themeMode: 'liquid-dark',
  startupView: 'library',
  showRatings: false,
  taskbarProgress: true,
};

const listeners = new Set<() => void>();

function sanitizeStartupView(raw: unknown): StartupView {
  return raw === 'playlists' || raw === 'now-playing' ? raw : 'library';
}

function sanitizePrefs(raw: unknown, legacyRatings = false): UiPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_PREFS, showRatings: legacyRatings };
  }
  const candidate = raw as Record<string, unknown>;
  return {
    themeMode:
      candidate.themeMode === 'oled-black' || candidate.themeMode === 'mica'
        ? candidate.themeMode
        : 'liquid-dark',
    startupView: sanitizeStartupView(candidate.startupView),
    showRatings: typeof candidate.showRatings === 'boolean' ? candidate.showRatings : legacyRatings,
    taskbarProgress:
      typeof candidate.taskbarProgress === 'boolean'
        ? candidate.taskbarProgress
        : DEFAULT_PREFS.taskbarProgress,
  };
}

function readLocalPrefs(): UiPreferences {
  const stored = readJson<Partial<UiPreferences> | null>(STORAGE_KEY, null);
  const legacyRatings = readStorage(LEGACY_RATINGS_KEY) === 'true';
  return sanitizePrefs(stored, legacyRatings);
}

let currentPrefs: UiPreferences = readLocalPrefs();
let localMutationEpoch = 0;

function applyThemeToDom(mode: ThemeMode): void {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('theme-oled', mode === 'oled-black');
    root.classList.toggle('theme-mica', mode === 'mica');
  }
}

function applyThemeToDomAndHost(mode: ThemeMode): void {
  applyThemeToDom(mode);
  if (fb.isAvailable()) {
    void fb.ui
      .setMica({ enabled: mode === 'mica', variant: 'mica-alt', darkMode: true })
      .then((res) => {
        if (!res.success) {
          logDiag(
            'settings',
            'Failed to apply Mica backdrop setting',
            'error' in res ? res.error : undefined,
          );
        }
      })
      .catch((err) => {
        logDiag('settings', 'Failed to apply Mica backdrop setting', err);
      });
  }
}

function persistPrefs(next: UiPreferences): void {
  writeJson(STORAGE_KEY, next);
  if (fb.isAvailable()) {
    void fb.config
      .set(HOST_CONFIG_KEY, {
        themeMode: next.themeMode,
        startupView: next.startupView,
        showRatings: next.showRatings,
        taskbarProgress: next.taskbarProgress,
      })
      .then((res) => {
        if (!res.success) {
          logDiag(
            'settings',
            'Failed to persist UI preferences to host config',
            'error' in res ? res.error : undefined,
          );
        }
      })
      .catch((err) => {
        logDiag('settings', 'Failed to persist UI preferences to host config', err);
      });
  }
}

function emit(): void {
  for (const l of Array.from(listeners)) {
    try {
      l();
    } catch {
      // Isolate throwing preference subscribers so all other consumers keep updating
    }
  }
}

function prefsEqual(a: UiPreferences, b: UiPreferences): boolean {
  return (
    a.themeMode === b.themeMode &&
    a.startupView === b.startupView &&
    a.showRatings === b.showRatings &&
    a.taskbarProgress === b.taskbarProgress
  );
}

if (typeof window !== 'undefined') {
  const host = globalThis as Record<symbol, ((event: StorageEvent) => void) | undefined>;
  const prevHandler = host[STORAGE_HANDLER_KEY];
  if (prevHandler) {
    window.removeEventListener('storage', prevHandler);
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    let parsed: unknown = null;
    if (event.newValue !== null) {
      try {
        parsed = JSON.parse(event.newValue);
      } catch (err) {
        logDiag('settings', 'Failed to parse remote UI preferences storage event', err);
        return;
      }
    }
    const next = sanitizePrefs(parsed);
    if (prefsEqual(next, currentPrefs)) return;
    localMutationEpoch++;
    const themeChanged = next.themeMode !== currentPrefs.themeMode;
    currentPrefs = next;
    if (themeChanged) {
      applyThemeToDom(next.themeMode);
    }
    emit();
  };
  host[STORAGE_HANDLER_KEY] = onStorage;
  window.addEventListener('storage', onStorage);
}

// Apply initial theme immediately on boot + hydrate portable fb.config if present
applyThemeToDomAndHost(currentPrefs.themeMode);

if (typeof window !== 'undefined' && fb.isAvailable()) {
  const bootEpoch = localMutationEpoch;
  void fb.config
    .get(HOST_CONFIG_KEY)
    .then((res) => {
      if (localMutationEpoch !== bootEpoch) return;
      if (!res.success || !res.found || !res.value || typeof res.value !== 'object') return;
      const hydrated = sanitizePrefs(res.value as Partial<UiPreferences>);
      if (
        hydrated.themeMode !== currentPrefs.themeMode ||
        hydrated.startupView !== currentPrefs.startupView ||
        hydrated.showRatings !== currentPrefs.showRatings ||
        hydrated.taskbarProgress !== currentPrefs.taskbarProgress
      ) {
        currentPrefs = hydrated;
        applyThemeToDomAndHost(hydrated.themeMode);
        writeJson(STORAGE_KEY, hydrated);
        emit();
      }
    })
    .catch((err) => {
      logDiag('settings', 'Failed to hydrate UI preferences from host config', err);
    });
}

export function updateUiPrefs(patch: Partial<UiPreferences>): void {
  const next: UiPreferences = { ...currentPrefs, ...patch };
  if (
    next.themeMode === currentPrefs.themeMode &&
    next.startupView === currentPrefs.startupView &&
    next.showRatings === currentPrefs.showRatings &&
    next.taskbarProgress === currentPrefs.taskbarProgress
  ) {
    return;
  }
  localMutationEpoch++;
  const themeChanged = next.themeMode !== currentPrefs.themeMode;
  currentPrefs = next;
  if (themeChanged) {
    applyThemeToDomAndHost(next.themeMode);
  }
  persistPrefs(next);
  emit();
}

export function setShowRatings(enabled: boolean): void {
  updateUiPrefs({ showRatings: enabled });
}

export function setThemeMode(mode: ThemeMode): void {
  updateUiPrefs({ themeMode: mode });
}

export function setStartupView(view: StartupView): void {
  updateUiPrefs({ startupView: view });
}

export function setTaskbarProgress(enabled: boolean): void {
  updateUiPrefs({ taskbarProgress: enabled });
}

export function getInitialStartupView(): StartupView {
  return currentPrefs.startupView;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): UiPreferences {
  return currentPrefs;
}

export function useUiPrefs(): UiPreferences {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useShowRatings(): boolean {
  return useUiPrefs().showRatings;
}
