import fb from 'foo-webview-sdk';
import { idbGetWaveform, idbPutWaveform } from '@/services/artworkDb';

export const WAVEFORM_RESOLUTION = 600;
const CACHE_PREFIX = 'rms600:';
const MAX_MEM_WAVEFORMS = 240;

const memCache = new Map<string, number[]>();

function normalizeWaveKey(path: string, subsong = 0): string {
  const clean = path.trim().toLowerCase();
  const base = subsong > 0 ? `${clean}|subsong:${subsong}` : clean;
  return `${CACHE_PREFIX}${base}`;
}

function storeInMemory(key: string, peaks: number[]): void {
  if (memCache.size >= MAX_MEM_WAVEFORMS) {
    const oldest = memCache.keys().next().value;
    if (oldest !== undefined) memCache.delete(oldest);
  }
  memCache.set(key, peaks);
}

export function clearWaveformCache(): void {
  memCache.clear();
}

export function invalidateWaveformPaths(paths: string[]): void {
  for (let i = 0; i < paths.length; i++) {
    const clean = paths[i]?.trim().toLowerCase();
    if (!clean) continue;
    const exactPrefix = `${CACHE_PREFIX}${clean}`;
    for (const k of memCache.keys()) {
      if (k === exactPrefix || k.startsWith(`${exactPrefix}|subsong:`)) {
        memCache.delete(k);
      }
    }
  }
}

export function getCachedWaveform(path: string | undefined, subsong = 0): number[] | null {
  if (!path) return null;
  return memCache.get(normalizeWaveKey(path, subsong)) ?? null;
}

export async function loadTrackWaveform(
  path: string,
  subsong = 0,
  signal?: AbortSignal,
): Promise<number[] | null> {
  if (!path) return null;
  const key = normalizeWaveKey(path, subsong);

  // 1) Instant RAM hit
  const ramHit = memCache.get(key);
  if (ramHit) return ramHit;

  // 2) Persistent IndexedDB hit (~1ms, survives foobar2000 restarts!)
  const diskHit = await idbGetWaveform(key);
  if (signal?.aborted) return null;
  if (diskHit) {
    storeInMemory(key, diskHit);
    return diskHit;
  }

  if (!fb.isAvailable()) return null;

  // 3) Decode once on host worker thread at Hi-Res 600-pt RMS (reveals true dynamics even on loud masters)
  // Pass native `path|subsong:N` directly (instead of 0-based `cueIndex`) so CUE sheets and multi-track
  // files always match foobar2000's exact subsong index without off-by-one shifts.
  const requestPath = subsong > 0 ? `${path}|subsong:${subsong}` : path;
  try {
    const res = await fb.audio.generateFullWaveform(requestPath, {
      resolution: WAVEFORM_RESOLUTION,
      method: 'rms',
      scale: 'linear',
      signed: false,
      signal,
      timeout: 45000,
    });

    if (signal?.aborted) return null;
    if (!res.success || !Array.isArray(res.waveform) || res.waveform.length === 0) {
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

    storeInMemory(key, peaks);
    void idbPutWaveform(key, peaks);
    return peaks;
  } catch {
    return null;
  }
}
