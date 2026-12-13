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
    idbPutWaveform: vi.fn(async () => {}),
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
  beforeEach(() => {
    clearWaveformCache();
    clearDiagLog();
    fbWaveformMock.isAvailable.mockReset().mockReturnValue(true);
    fbWaveformMock.audio.generateFullWaveform.mockReset();
    idbWaveformMock.idbGetWaveform.mockReset().mockResolvedValue(null);
    idbWaveformMock.idbPutWaveform.mockReset().mockResolvedValue(undefined);
    idbWaveformMock.idbDeleteWaveformPrefixes.mockReset().mockResolvedValue(undefined);
    idbWaveformMock.idbClearWaveforms.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forwards invalidateWaveformPaths and clearWaveformCache to IDB helpers and evicts RAM subsongs', async () => {
    const path = 'C:\\Music\\Live.cue';
    fbWaveformMock.audio.generateFullWaveform.mockResolvedValue({
      success: true,
      waveform: [0.2, 0.6, 1.0],
    });

    const p0 = await loadTrackWaveform(path, 0);
    const p2 = await loadTrackWaveform(path, 2);
    expect(p0).not.toBeNull();
    expect(p2).not.toBeNull();
    expect(getCachedWaveform(path, 0)).toEqual(p0);
    expect(getCachedWaveform(path, 2)).toEqual(p2);

    invalidateWaveformPaths([path]);
    expect(getCachedWaveform(path, 0)).toBeNull();
    expect(getCachedWaveform(path, 2)).toBeNull();
    expect(idbWaveformMock.idbDeleteWaveformPrefixes).toHaveBeenCalledWith([
      'rms600:c:\\music\\live.cue',
    ]);

    clearWaveformCache();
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
});
