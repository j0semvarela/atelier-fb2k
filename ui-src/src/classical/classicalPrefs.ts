import { useSyncExternalStore } from 'react';
import type fbSdk from 'foo-webview-sdk';
import { logDiag } from '@/services/diagLog';
import { readJson, writeJson } from '@/utils/storage';
import { normalizeWindowsPath } from './partition';
import {
  DEFAULT_CLASSICAL_GENRES,
  DEFAULT_CLASSICAL_PARTITION_CONFIG,
  type ClassicalPartitionConfig,
  type LibraryMode,
  type PartitionPriority,
} from './types';

type FbSdk = typeof fbSdk;

async function loadSdk(): Promise<FbSdk> {
  const mod = await import('foo-webview-sdk');
  return mod.default;
}

export type ClassicalSection = 'explore' | 'composers' | 'works' | 'performers' | 'albums';

export interface ClassicalPreferences {
  libraryMode: LibraryMode;
  activeSection: ClassicalSection;
  partition: ClassicalPartitionConfig;
}

const STORAGE_KEY = 'atelier.classicalPrefs.v1';
const HOST_CONFIG_KEY = 'atelier.classicalPrefs';
const STORAGE_HANDLER_KEY = Symbol.for('atelier.classicalPrefs.storageHandler');

const VALID_SECTIONS: ReadonlySet<ClassicalSection> = new Set<ClassicalSection>([
  'explore',
  'composers',
  'works',
  'performers',
  'albums',
]);

const listeners = new Set<() => void>();

function createDefaultPartition(): ClassicalPartitionConfig {
  return {
    folderRoots: [...DEFAULT_CLASSICAL_PARTITION_CONFIG.folderRoots],
    classicalGenres: [...DEFAULT_CLASSICAL_GENRES],
    priority: DEFAULT_CLASSICAL_PARTITION_CONFIG.priority,
    excludedFolders: [...DEFAULT_CLASSICAL_PARTITION_CONFIG.excludedFolders],
    excludedGenres: [...DEFAULT_CLASSICAL_PARTITION_CONFIG.excludedGenres],
  };
}

function createDefaultPrefs(): ClassicalPreferences {
  return {
    libraryMode: 'standard',
    activeSection: 'explore',
    partition: createDefaultPartition(),
  };
}

function sanitizeLibraryMode(raw: unknown): LibraryMode {
  return raw === 'classical' ? 'classical' : 'standard';
}

function sanitizeClassicalSection(raw: unknown): ClassicalSection {
  return typeof raw === 'string' && VALID_SECTIONS.has(raw as ClassicalSection)
    ? (raw as ClassicalSection)
    : 'explore';
}

function sanitizePriority(raw: unknown): PartitionPriority {
  return raw === 'metadata-first' ? 'metadata-first' : 'folder-first';
}

function sanitizeFolderList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = normalizeWindowsPath(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function sanitizeGenreList(raw: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function sanitizePartition(raw: unknown): ClassicalPartitionConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultPartition();
  }
  const candidate = raw as Record<string, unknown>;
  return {
    folderRoots: sanitizeFolderList(candidate.folderRoots),
    classicalGenres: sanitizeGenreList(candidate.classicalGenres, DEFAULT_CLASSICAL_GENRES),
    priority: sanitizePriority(candidate.priority),
    excludedFolders: sanitizeFolderList(candidate.excludedFolders),
    excludedGenres: sanitizeGenreList(candidate.excludedGenres, []),
  };
}

function sanitizePrefs(raw: unknown): ClassicalPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultPrefs();
  }
  const candidate = raw as Record<string, unknown>;
  return {
    libraryMode: sanitizeLibraryMode(candidate.libraryMode),
    activeSection: sanitizeClassicalSection(candidate.activeSection),
    partition: sanitizePartition(candidate.partition),
  };
}

function readLocalPrefs(): ClassicalPreferences {
  const stored = readJson<Partial<ClassicalPreferences> | null>(STORAGE_KEY, null);
  return sanitizePrefs(stored);
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function partitionEqual(a: ClassicalPartitionConfig, b: ClassicalPartitionConfig): boolean {
  return (
    a.priority === b.priority &&
    stringArraysEqual(a.folderRoots, b.folderRoots) &&
    stringArraysEqual(a.classicalGenres, b.classicalGenres) &&
    stringArraysEqual(a.excludedFolders, b.excludedFolders) &&
    stringArraysEqual(a.excludedGenres, b.excludedGenres)
  );
}

function prefsEqual(a: ClassicalPreferences, b: ClassicalPreferences): boolean {
  return (
    a.libraryMode === b.libraryMode &&
    a.activeSection === b.activeSection &&
    partitionEqual(a.partition, b.partition)
  );
}

let currentPrefs: ClassicalPreferences = readLocalPrefs();
let localMutationEpoch = 0;

function persistPrefs(next: ClassicalPreferences): void {
  writeJson(STORAGE_KEY, next);
  void loadSdk()
    .then((fb) => {
      if (!fb.isAvailable()) return;
      return fb.config
        .set(HOST_CONFIG_KEY, {
          libraryMode: next.libraryMode,
          activeSection: next.activeSection,
          partition: {
            folderRoots: [...next.partition.folderRoots],
            classicalGenres: [...next.partition.classicalGenres],
            priority: next.partition.priority,
            excludedFolders: [...next.partition.excludedFolders],
            excludedGenres: [...next.partition.excludedGenres],
          },
        })
        .then((res) => {
          if (!res.success) {
            logDiag(
              'settings',
              'Failed to persist classical preferences to host config',
              'error' in res ? res.error : undefined,
            );
          }
        });
    })
    .catch((err) => {
      logDiag('settings', 'Failed to persist classical preferences to host config', err);
    });
}

function emit(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // Isolate throwing preference subscribers so all other consumers keep updating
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
    let parsed: unknown = null;
    if (event.newValue !== null) {
      try {
        parsed = JSON.parse(event.newValue);
      } catch (err) {
        logDiag('settings', 'Failed to parse remote classical preferences storage event', err);
        return;
      }
    }
    const next = sanitizePrefs(parsed);
    if (prefsEqual(next, currentPrefs)) return;
    localMutationEpoch++;
    currentPrefs = next;
    emit();
  };
  host[STORAGE_HANDLER_KEY] = onStorage;
  window.addEventListener('storage', onStorage);
}

if (typeof window !== 'undefined') {
  const bootEpoch = localMutationEpoch;
  void loadSdk()
    .then((fb) => {
      if (!fb.isAvailable()) return;
      return fb.config.get(HOST_CONFIG_KEY).then((res) => {
        if (localMutationEpoch !== bootEpoch) return;
        if (!res.success || !res.found || !res.value || typeof res.value !== 'object') return;
        const hydrated = sanitizePrefs(res.value);
        if (!prefsEqual(hydrated, currentPrefs)) {
          currentPrefs = hydrated;
          writeJson(STORAGE_KEY, hydrated);
          emit();
        }
      });
    })
    .catch((err) => {
      logDiag('settings', 'Failed to hydrate classical preferences from host config', err);
    });
}

function commitPrefs(next: ClassicalPreferences): void {
  if (prefsEqual(next, currentPrefs)) return;
  localMutationEpoch++;
  currentPrefs = next;
  persistPrefs(next);
  emit();
}

export function getClassicalPrefs(): ClassicalPreferences {
  return currentPrefs;
}

export function setLibraryMode(mode: LibraryMode): void {
  const sanitized = sanitizeLibraryMode(mode);
  commitPrefs({
    ...currentPrefs,
    libraryMode: sanitized,
  });
}

export function setClassicalSection(section: ClassicalSection): void {
  const sanitized = sanitizeClassicalSection(section);
  commitPrefs({
    ...currentPrefs,
    activeSection: sanitized,
  });
}

export function updatePartitionConfig(patch: Partial<ClassicalPartitionConfig>): void {
  const merged = sanitizePartition({
    ...currentPrefs.partition,
    ...patch,
  });
  commitPrefs({
    ...currentPrefs,
    partition: merged,
  });
}

export function resetPartitionConfig(): void {
  commitPrefs({
    ...currentPrefs,
    partition: createDefaultPartition(),
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): ClassicalPreferences {
  return currentPrefs;
}

export function useClassicalPrefs(): ClassicalPreferences {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useLibraryMode(): LibraryMode {
  return useClassicalPrefs().libraryMode;
}

export function __resetClassicalPrefsForTest(): void {
  localMutationEpoch++;
  currentPrefs = createDefaultPrefs();
  emit();
}
