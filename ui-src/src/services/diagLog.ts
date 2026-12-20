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
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // Isolate throwing diagnostic subscribers so logging never disrupts callers
    }
  }
}

function truncate(text: string): string {
  return text.length > MAX_DETAIL_LEN ? `${text.slice(0, MAX_DETAIL_LEN - 1)}…` : text;
}

function safeJsonStringify(value: unknown): string | null {
  const seen = new WeakSet<object>();
  try {
    const json = JSON.stringify(value, (_key, val: unknown) => {
      if (typeof val === 'bigint') return val.toString();
      if (typeof val === 'symbol') return String(val);
      if (val !== null && typeof val === 'object') {
        if (seen.has(val)) return '[Circular]';
        seen.add(val);
      }
      return val;
    });
    return typeof json === 'string' ? json : null;
  } catch {
    return null;
  }
}

function safeToString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return '[Unserializable error]';
  }
}

export function normalizeDiagDetail(err: unknown): string | undefined {
  if (err === undefined || err === null) return undefined;
  if (err instanceof Error) {
    try {
      const label = err.name && err.name !== 'Error' ? `${err.name}: ${err.message}` : err.message;
      let cleaned = (label || err.name || 'Error').trim();
      const errWithMeta = err as Error & { code?: unknown; details?: unknown };
      const code = errWithMeta.code;
      if (typeof code === 'string' && code.trim()) {
        const codeTag = code.trim();
        if (!cleaned.includes(codeTag)) {
          cleaned = cleaned ? `${cleaned} [${codeTag}]` : `[${codeTag}]`;
        }
      } else if (typeof code === 'number' && Number.isFinite(code)) {
        cleaned = cleaned ? `${cleaned} [${code}]` : `[${code}]`;
      }
      const details = errWithMeta.details;
      if (details !== undefined && details !== null) {
        const detailText =
          typeof details === 'string'
            ? details.trim()
            : (safeJsonStringify(details) ?? safeToString(details));
        if (detailText && detailText !== '{}') {
          cleaned = cleaned ? `${cleaned} (${detailText})` : detailText;
        }
      }
      return cleaned ? truncate(cleaned) : undefined;
    } catch {
      return '[Unserializable error]';
    }
  }
  if (typeof err === 'string') {
    const cleaned = err.trim();
    return cleaned ? truncate(cleaned) : undefined;
  }
  if (typeof err === 'number' || typeof err === 'boolean' || typeof err === 'bigint') {
    return String(err);
  }
  if (typeof err === 'symbol') {
    return truncate(safeToString(err));
  }
  if (typeof err === 'object') {
    const json = safeJsonStringify(err);
    if (json && json !== '{}') return truncate(json);
    return truncate(safeToString(err));
  }
  return truncate(safeToString(err));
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
