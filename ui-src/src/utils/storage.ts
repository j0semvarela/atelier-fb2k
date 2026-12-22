import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { logDiag } from '@/services/diagLog';

/**
 * Single, failure-tolerant gateway to `localStorage`.
 * WebView2 can throw (quota, disabled storage, private profile) — every UI preference
 * should go through these helpers instead of repeating `try { … } catch {}` blocks.
 */

export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch (err) {
    logDiag('settings', 'Failed to read localStorage preference', err);
    return null;
  }
}

export function writeStorage(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (err) {
    logDiag('settings', 'Failed to persist localStorage preference', err);
    return false;
  }
}

export function readJson<T>(key: string, fallback: T): T {
  const raw = readStorage(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): boolean {
  try {
    return writeStorage(key, JSON.stringify(value));
  } catch (err) {
    logDiag('settings', 'Failed to serialize localStorage preference', err);
    return false;
  }
}

/**
 * `useState` whose value survives reloads. `sanitize` receives whatever was stored
 * (possibly of the wrong type/shape after an upgrade) and must return a valid value.
 */
export function usePersistedState<T>(
  key: string,
  fallback: T,
  sanitize?: (stored: unknown) => T,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const stored = readJson<unknown>(key, fallback);
    return sanitize ? sanitize(stored) : (stored as T);
  });

  useEffect(() => {
    writeJson(key, value);
  }, [key, value]);

  return [value, setValue];
}
