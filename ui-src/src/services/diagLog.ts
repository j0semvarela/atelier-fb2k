import { useSyncExternalStore } from 'react';

export type DiagLevel = 'warn' | 'error';

export type DiagScope =
  'playback' | 'library' | 'artwork' | 'audio-console' | 'spectral-audit' | 'settings';

export interface DiagEntry {
  id: number;
  ts: string;
  level: DiagLevel;
  scope: DiagScope;
  message: string;
  detail?: string;
}

export interface DiagReportMeta {
  version?: string;
  hostConnected?: boolean;
  userAgent?: string;
}

export const MAX_DIAG_ENTRIES = 120;

const MAX_DETAIL_LEN = 240;
const EMPTY_ENTRIES: readonly DiagEntry[] = Object.freeze([]);

let nextId = 1;
let entries: readonly DiagEntry[] = EMPTY_ENTRIES;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function truncate(text: string): string {
  return text.length > MAX_DETAIL_LEN ? `${text.slice(0, MAX_DETAIL_LEN - 1)}…` : text;
}

export function normalizeDiagDetail(err: unknown): string | undefined {
  if (err === undefined || err === null) return undefined;
  if (err instanceof Error) {
    const label = err.name && err.name !== 'Error' ? `${err.name}: ${err.message}` : err.message;
    const cleaned = (label || err.name || 'Error').trim();
    return cleaned ? truncate(cleaned) : undefined;
  }
  if (typeof err === 'string') {
    const cleaned = err.trim();
    return cleaned ? truncate(cleaned) : undefined;
  }
  if (typeof err === 'number' || typeof err === 'boolean') {
    return String(err);
  }
  if (typeof err === 'object') {
    try {
      const json = JSON.stringify(err);
      if (json && json !== '{}') return truncate(json);
    } catch {
      // Fallback below for circular objects
    }
    return truncate(String(err));
  }
  return truncate(String(err));
}

export function logDiag(
  scope: DiagScope,
  message: string,
  err?: unknown,
  level: DiagLevel = 'warn',
): DiagEntry {
  const detail = normalizeDiagDetail(err);
  const entry: DiagEntry = {
    id: nextId++,
    ts: new Date().toISOString(),
    level,
    scope,
    message,
    ...(detail !== undefined ? { detail } : {}),
  };

  const next =
    entries.length >= MAX_DIAG_ENTRIES
      ? [...entries.slice(entries.length - MAX_DIAG_ENTRIES + 1), entry]
      : [...entries, entry];

  entries = Object.freeze(next);
  notify();
  return entry;
}

export function getDiagEntries(): readonly DiagEntry[] {
  return entries;
}

export function subscribeDiagLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDiagEntries(): readonly DiagEntry[] {
  return useSyncExternalStore(subscribeDiagLog, getDiagEntries, getDiagEntries);
}

export function clearDiagLog(): void {
  if (entries.length === 0) return;
  entries = EMPTY_ENTRIES;
  notify();
}

export function formatDiagReport(meta: DiagReportMeta = {}): string {
  const headerLines = [
    `Atelier Diagnostic Log (${new Date().toISOString()})`,
    meta.version ? `Version: ${meta.version}` : null,
    meta.hostConnected !== undefined
      ? `Host: ${meta.hostConnected ? 'foobar2000 Connected' : 'Standalone / Disconnected'}`
      : null,
    meta.userAgent ? `Runtime: ${meta.userAgent}` : null,
    `Events: ${entries.length} (ring buffer max ${MAX_DIAG_ENTRIES})`,
  ].filter((line): line is string => line !== null);

  if (entries.length === 0) {
    return `${headerLines.join('\n')}\n\nNo warnings or errors recorded in this session.`;
  }

  const bodyLines = entries.map((e) => {
    const levelTag = e.level.toUpperCase().padEnd(5, ' ');
    const suffix = e.detail ? ` — ${e.detail}` : '';
    return `[${e.ts}] [${levelTag}] [${e.scope}] ${e.message}${suffix}`;
  });

  return `${headerLines.join('\n')}\n\n${bodyLines.join('\n')}`;
}
