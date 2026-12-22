import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fbWaveformMock, idbWaveformMock } = vi.hoisted(() => ({
  fbWaveformMock: {
    isAvailable: vi.fn(() => true),
    audio: {
      generateFullWaveform: vi.fn(),
    },
  },
  idbWaveformMock: {
    idbGetWaveform: vi.fn(async () => null as number[] | null),
    idbPutWaveform: vi.fn(async () => true),
    idbDeleteWaveformPrefixes: vi.fn(async () => {}),
    idbClearWaveforms: vi.fn(async () => {}),
  },
}));

vi.mock('foo-webview-sdk', () => ({ default: fbWaveformMock }));
vi.mock('@/services/artworkDb', () => idbWaveformMock);

import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import {
  clearWaveformCache,
  getCachedWaveform,
  invalidateWaveformPaths,
  loadTrackWaveform,
} from '@/services/waveformCache';

describe('waveformCache — IDB invalidation, concurrent deduplication & abort safety', () => {
  beforeEach(async () => {
    await clearWaveformCache();
    clearDiagLog();
    fbWaveformMock.isAvailable.mockReset().mockReturnValue(true);
    fbWaveformMock.audio.generateFullWaveform.mockReset();
    idbWaveformMock.idbGetWaveform.mockReset().mockResolvedValue(null);
    idbWaveformMock.idbPutWaveform.mockReset().mockResolvedValue(true);
    idbWaveformMock.idbDeleteWaveformPrefixes.mockReset().mockResolvedValue(undefined);
    idbWaveformMock.idbClearWaveforms.mockReset().mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await clearWaveformCache(false);
    vi.restoreAllMocks();
  });

  it('[TM-010, kill 11.7C:M04] forwards invalidateWaveformPaths and clearWaveformCache to IDB helpers and isolates RAM subsongs', async () => {
    const path = 'C:\\Music\\Live.cue';
    fbWaveformMock.audio.generateFullWaveform.mockImplementation(async (reqPath: string) => ({
      success: true,
      status: 'ready' as const,
      cached: false,
      waveform: reqPath.endsWith('|subsong:2') ? [0.8, 0.9] : [0.1, 0.5],
    }));

    const p0 = await loadTrackWaveform(path, 0);
    const p2 = await loadTrackWaveform(path, 2);
    expect(fbWaveformMock.audio.generateFullWaveform).toHaveBeenCalledTimes(2);
    expect(p0).not.toBeNull();
    expect(p2).not.toBeNull();
    expect(getCachedWaveform(path, 0)).toEqual(p0);
    expect(getCachedWaveform(path, 2)).toEqual(p2);
    expect(getCachedWaveform(path, 0)).not.toEqual(getCachedWaveform(path, 2));

    invalidateWaveformPaths([path]);
    expect(getCachedWaveform(path, 0)).toBeNull();
    expect(getCachedWaveform(path, 2)).toBeNull();
    expect(idbWaveformMock.idbDeleteWaveformPrefixes).toHaveBeenCalledWith([
      'rms600:c:\\music\\live.cue',
    ]);

    await clearWaveformCache();
    expect(idbWaveformMock.idbClearWaveforms).toHaveBeenCalledTimes(1);
  });

  it('deduplicates two concurrent loads into a single host generateFullWaveform call', async () => {
    const path = 'C:\\Music\\Concurrent\\01.flac';
    let resolveDecode!: (res: { success: boolean; waveform: number[] }) => void;
    fbWaveformMock.audio.generateFullWaveform.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDecode = resolve;
        }),
    );

    const req1 = loadTrackWaveform(path, 0);
    const req2 = loadTrackWaveform(path, 0);

    // Allow microtask for idbGetWaveform to complete before checking host call count
    await Promise.resolve();
    await Promise.resolve();
    expect(fbWaveformMock.audio.generateFullWaveform).toHaveBeenCalledTimes(1);

    resolveDecode({ success: true, waveform: [0.1, 0.5, 1.0] });
    const [res1, res2] = await Promise.all([req1, req2]);

    expect(res1).not.toBeNull();
    expect(res2).toEqual(res1);
    expect(fbWaveformMock.audio.generateFullWaveform).toHaveBeenCalledTimes(1);
    expect(idbWaveformMock.idbPutWaveform).toHaveBeenCalledTimes(1);
  });

  it('respects individual consumer abort without cancelling sibling consumers, and logs non-abort failures', async () => {
    const path = 'C:\\Music\\Abort\\01.flac';
    let capturedSignal: AbortSignal | undefined;
    let resolveDecode!: (res: { success: boolean; waveform: number[] }) => void;
    fbWaveformMock.audio.generateFullWaveform.mockImplementationOnce(
      (_reqPath: string, opts: { signal?: AbortSignal }) => {
        capturedSignal = opts.signal;
        return new Promise((resolve) => {
          resolveDecode = resolve;
        });
      },
    );

    const acA = new AbortController();
    const acB = new AbortController();
    const pA = loadTrackWaveform(path, 0, acA.signal);
    const pB = loadTrackWaveform(path, 0, acB.signal);

    await Promise.resolve();
    await Promise.resolve();

    // Consumer A aborts -> shared host signal must stay alive for consumer B
    acA.abort();
    expect(await pA).toBeNull();
    expect(capturedSignal?.aborted).toBe(false);

    resolveDecode({ success: true, waveform: [0.3, 0.9] });
    expect(await pB).not.toBeNull();
    expect(getDiagEntries()).toHaveLength(0);

    // Non-abort error logs to diagLog('playback')
    const brokenPath = 'C:\\Music\\Abort\\broken.flac';
    fbWaveformMock.audio.generateFullWaveform.mockRejectedValueOnce(new Error('decoder failed'));
    expect(await loadTrackWaveform(brokenPath, 0)).toBeNull();
    expect(
      getDiagEntries().some((e) => e.scope === 'playback' && e.detail === 'decoder failed'),
    ).toBe(true);
  });

  it('[EM-034, TM-028] aborts host AbortSignal when last consumer aborts, on invalidateWaveformPaths(), and on clearWaveformCache()', async () => {
    const captured: AbortSignal[] = [];
    fbWaveformMock.audio.generateFullWaveform.mockImplementation(
      (_reqPath: string, opts: { signal?: AbortSignal }) => {
        if (opts.signal) captured.push(opts.signal);
        return new Promise((_resolve, reject) => {
          opts.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
    );

    // 1) Two consumers -> aborting first keeps signal alive, aborting second aborts host signal
    const acA = new AbortController();
    const acB = new AbortController();
    const pA = loadTrackWaveform('C:\\Music\\Pending\\1.flac', 0, acA.signal);
    const pB = loadTrackWaveform('C:\\Music\\Pending\\1.flac', 0, acB.signal);
    await Promise.resolve();
    await Promise.resolve();
    expect(captured).toHaveLength(1);
    acA.abort();
    expect(await pA).toBeNull();
    expect(captured[0].aborted).toBe(false);
    acB.abort();
    expect(await pB).toBeNull();
    expect(captured[0].aborted).toBe(true);

    // 2) invalidateWaveformPaths aborts matching in-flight request
    const pInv = loadTrackWaveform('C:\\Music\\Pending\\2.flac', 0);
    await Promise.resolve();
    await Promise.resolve();
    expect(captured).toHaveLength(2);
    invalidateWaveformPaths(['C:\\Music\\Pending\\2.flac']);
    expect(captured[1].aborted).toBe(true);
    expect(await pInv).toBeNull();

    // 3) clearWaveformCache aborts all in-flight requests
    const pClr = loadTrackWaveform('C:\\Music\\Pending\\3.flac', 0);
    await Promise.resolve();
    await Promise.resolve();
    expect(captured).toHaveLength(3);
    await clearWaveformCache();
    expect(captured[2].aborted).toBe(true);
    expect(await pClr).toBeNull();
  });

  it('[EM-088] normalizes file:///, forward/back slashes, and keeps |subsong:N idempotent', async () => {
    fbWaveformMock.audio.generateFullWaveform.mockImplementation(async (reqPath: string) => ({
      success: true,
      status: 'ready' as const,
      cached: true,
      waveform: [0.3, 0.7],
      path: reqPath,
    }));

    const peaks = await loadTrackWaveform('file:///C:/Music/Live.cue|subsong:2', 2);
    expect(peaks).not.toBeNull();
    // Must NOT duplicate |subsong:2
    expect(fbWaveformMock.audio.generateFullWaveform).toHaveBeenCalledWith(
      'file:///C:/Music/Live.cue|subsong:2',
      expect.any(Object),
    );
    expect(getCachedWaveform('C:\\Music\\Live.cue', 2)).toEqual(peaks);
    expect(getCachedWaveform('file://C:\\Music\\Live.cue', 2)).toEqual(peaks);
  });

  it('[EM-091] uses true LRU eviction and does not evict when overwriting an existing key', async () => {
    fbWaveformMock.audio.generateFullWaveform.mockImplementation(async (reqPath: string) => ({
      success: true,
      status: 'ready' as const,
      cached: false,
      waveform: [0.2, reqPath.length % 10 === 0 ? 0.9 : 0.5],
    }));

    for (let i = 0; i < 240; i++) {
      await loadTrackWaveform(`C:\\Music\\Lru\\${String(i).padStart(3, '0')}.flac`, 0);
    }
    // Touch entry 000 via getCachedWaveform (should promote to MRU)
    expect(getCachedWaveform('C:\\Music\\Lru\\000.flac', 0)).not.toBeNull();

    // Insert 241st entry -> entry 001 (oldest) is evicted, entry 000 stays
    await loadTrackWaveform('C:\\Music\\Lru\\240.flac', 0);
    expect(getCachedWaveform('C:\\Music\\Lru\\000.flac', 0)).not.toBeNull();
    expect(getCachedWaveform('C:\\Music\\Lru\\001.flac', 0)).toBeNull();

    // Refresh entry 002 via RAM hit in loadTrackWaveform, insert 242nd -> entry 003 evicted
    await loadTrackWaveform('C:\\Music\\Lru\\002.flac', 0);
    await loadTrackWaveform('C:\\Music\\Lru\\241.flac', 0);
    expect(getCachedWaveform('C:\\Music\\Lru\\002.flac', 0)).not.toBeNull();
    expect(getCachedWaveform('C:\\Music\\Lru\\003.flac', 0)).toBeNull();
  });
});
