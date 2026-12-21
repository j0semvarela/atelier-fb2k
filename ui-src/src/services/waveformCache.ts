import fb from 'foo-webview-sdk';
import {
  idbClearWaveforms,
  idbDeleteWaveformPrefixes,
  idbGetWaveform,
  idbPutWaveform,
} from '@/services/artworkDb';
import { logDiag } from '@/services/diagLog';

export const WAVEFORM_RESOLUTION = 600;
const CACHE_PREFIX = 'rms600:';
const MAX_MEM_WAVEFORMS = 240;

interface InFlightWaveform {
  promise: Promise<number[] | null>;
  controller: AbortController;
  activeConsumers: number;
}

const memCache = new Map<string, number[]>();
const inFlight = new Map<string, InFlightWaveform>();
let waveformGen = 0;

function normalizeWaveformPath(path: string): string {
  return path
    .trim()
    .replace(/^file:\/\/\/?(?=[a-zA-Z]:)/i, '')
    .replace(/\//g, '\\')
    .toLowerCase();
}

function normalizeWaveKey(path: string, subsong = 0): string {
  const clean = normalizeWaveformPath(path);
  const base =
    subsong > 0 && !/\|subsong:\d+$/i.test(clean) ? `${clean}|subsong:${subsong}` : clean;
  return `${CACHE_PREFIX}${base}`;
}

function storeInMemory(key: string, peaks: number[]): void {
  if (memCache.has(key)) {
    memCache.delete(key);
  } else if (memCache.size >= MAX_MEM_WAVEFORMS) {
    const oldest = memCache.keys().next().value;
    if (oldest !== undefined) memCache.delete(oldest);
  }
  memCache.set(key, peaks);
}

export function clearWaveformCache(clearDisk = true): Promise<void> {
  waveformGen++;
  memCache.clear();
  const pending = Array.from(inFlight.values());
  inFlight.clear();
  for (let i = 0; i < pending.length; i++) {
    pending[i].controller.abort();
  }
  return clearDisk ? idbClearWaveforms() : Promise.resolve();
}

export function invalidateWaveformPaths(paths: string[]): void {
  const prefixes: string[] = [];
  const toAbort: InFlightWaveform[] = [];
  for (let i = 0; i < paths.length; i++) {
    const raw = paths[i];
    if (!raw) continue;
    const clean = normalizeWaveformPath(raw);
    if (!clean) continue;
    const exactPrefix = `${CACHE_PREFIX}${clean}`;
    prefixes.push(exactPrefix);
    for (const k of memCache.keys()) {
      if (k === exactPrefix || k.startsWith(`${exactPrefix}|subsong:`)) {
        memCache.delete(k);
      }
    }
    for (const [k, entry] of inFlight.entries()) {
      if (k === exactPrefix || k.startsWith(`${exactPrefix}|subsong:`)) {
        inFlight.delete(k);
        toAbort.push(entry);
      }
    }
  }
  for (let i = 0; i < toAbort.length; i++) {
    toAbort[i].controller.abort();
  }
  if (prefixes.length > 0) {
    void idbDeleteWaveformPrefixes(prefixes);
  }
}

export function getCachedWaveform(path: string | undefined, subsong = 0): number[] | null {
  if (!path) return null;
  const key = normalizeWaveKey(path, subsong);
  const hit = memCache.get(key);
  if (!hit) return null;
  memCache.delete(key);
  memCache.set(key, hit);
  return hit;
}

function awaitWithSignal(
  key: string,
  entry: InFlightWaveform,
  signal?: AbortSignal,
): Promise<number[] | null> {
  if (signal?.aborted) return Promise.resolve(null);
  entry.activeConsumers++;
  return new Promise<number[] | null>((resolve) => {
    let settled = false;
    const finish = (value: number[] | null) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = () => {
      entry.activeConsumers = Math.max(0, entry.activeConsumers - 1);
      if (entry.activeConsumers === 0) {
        if (inFlight.get(key) === entry) {
          inFlight.delete(key);
        }
        entry.controller.abort();
      }
      finish(null);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    void entry.promise.then(
      (peaks) => {
        if (!settled) {
          entry.activeConsumers = Math.max(0, entry.activeConsumers - 1);
          finish(signal?.aborted ? null : peaks);
        }
      },
      () => {
        if (!settled) {
          entry.activeConsumers = Math.max(0, entry.activeConsumers - 1);
          finish(null);
        }
      },
    );
  });
}

export async function loadTrackWaveform(
  path: string,
  subsong = 0,
  signal?: AbortSignal,
): Promise<number[] | null> {
  if (!path || signal?.aborted) return null;
  const key = normalizeWaveKey(path, subsong);

  // 1) Instant RAM hit (refresh LRU recency)
  const ramHit = memCache.get(key);
  if (ramHit) {
    memCache.delete(key);
    memCache.set(key, ramHit);
    return ramHit;
  }

  // 2) Deduplicate concurrent IDB / host decodes while preserving per-consumer AbortSignal
  const existing = inFlight.get(key);
  if (existing && !existing.controller.signal.aborted) {
    return awaitWithSignal(key, existing, signal);
  }

  const gen = waveformGen;
  const controller = new AbortController();
  const entry: InFlightWaveform = {
    promise: Promise.resolve(null),
    controller,
    activeConsumers: 0,
  };

  entry.promise = (async (): Promise<number[] | null> => {
    try {
      // Persistent IndexedDB hit (~1ms, survives foobar2000 restarts!)
      const diskHit = await idbGetWaveform(key);
      if (controller.signal.aborted || gen !== waveformGen || inFlight.get(key) !== entry) {
        return null;
      }
      if (diskHit) {
        storeInMemory(key, diskHit);
        return diskHit;
      }

      if (!fb.isAvailable()) return null;

      // Decode once on host worker thread at Hi-Res 600-pt RMS (reveals true dynamics even on loud masters)
      // Pass native `path|subsong:N` directly (instead of 0-based `cueIndex`) so CUE sheets and multi-track
      // files always match foobar2000's exact subsong index without off-by-one shifts.
      const requestPath =
        subsong > 0 && !/\|subsong:\d+$/i.test(path.trim()) ? `${path}|subsong:${subsong}` : path;
      const res = await fb.audio.generateFullWaveform(requestPath, {
        resolution: WAVEFORM_RESOLUTION,
        method: 'rms',
        scale: 'linear',
        signed: false,
        signal: controller.signal,
        timeout: 45000,
      });

      if (controller.signal.aborted || gen !== waveformGen || inFlight.get(key) !== entry) {
        return null;
      }
      if (!res.success || !Array.isArray(res.waveform) || res.waveform.length === 0) {
        if (!res.success && 'error' in res && res.error) {
          logDiag(
            'playback',
            'Track waveform generation returned unsuccessful response',
            res.error,
          );
        }
        return null;
      }

      // Normalize against track's own 99th percentile so quiet acoustic tracks and loud masters both sculpt cleanly
      const raw = res.waveform.map((v) => Math.abs(v || 0));
      const sorted = raw.slice().sort((a, b) => a - b);
      const refMax = Math.max(0.05, sorted[Math.floor(sorted.length * 0.99)] || 1);

      const peaks = new Array<number>(raw.length);
      for (let i = 0; i < raw.length; i++) {
        const norm = Math.min(1, raw[i] / refMax);
        peaks[i] = Math.round(Math.max(0.015, norm) * 1000) / 1000;
      }

      if (gen === waveformGen && inFlight.get(key) === entry) {
        storeInMemory(key, peaks);
        void idbPutWaveform(key, peaks);
      }
      return peaks;
    } catch (err) {
      const isAbort =
        controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
      if (!isAbort) {
        logDiag('playback', 'Failed to generate track waveform', err);
      }
      return null;
    } finally {
      if (inFlight.get(key) === entry) {
        inFlight.delete(key);
      }
    }
  })();

  inFlight.set(key, entry);
  return awaitWithSignal(key, entry, signal);
}
