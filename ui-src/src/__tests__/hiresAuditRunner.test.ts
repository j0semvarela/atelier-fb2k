import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import {
  AuditAccumulator,
  MAX_FULL_CHUNK_BYTES,
  __setAuditWorkerFactoryForTest,
  buildFullTrackWindows,
  clearHiResAuditCache,
  getCachedHiResAudit,
  runHiResAudit,
  type AuditProgress,
  type AuditWorkerLike,
} from '@/utils/hiresAudit';
import type { AuditWorkerRequest, AuditWorkerResponse } from '@/utils/hiresAudit.worker';

function makeSinePcm(sampleRate: number, seconds: number, freqHz = 1000) {
  const frames = Math.max(4096, Math.round(sampleRate * seconds));
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const s = 0.25 * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
    left[i] = s;
    right[i] = s;
  }
  const release = vi.fn();
  return {
    sampleRate,
    channels: 2,
    getChannelView: (c: number) => (c === 0 ? left : right),
    release,
  };
}

describe('runHiResAudit — zero-copy lifecycle, abort safety & LRU cache', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearHiResAuditCache();
    __setAuditWorkerFactoryForTest(null);
  });

  afterEach(() => {
    __setAuditWorkerFactoryForTest(null);
  });

  it('throws cleanly when foobar2000 host is unavailable', async () => {
    fbMock.isAvailable.mockReturnValue(false);
    await expect(runHiResAudit('C:\\Music\\a.flac', 0, 180, 'FLAC')).rejects.toThrow(
      /unavailable/i,
    );
  });

  it('always releases decoded PCM buffers, reports monotonic progress, and serves LRU hits at 0 IPC', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    const releases: Array<ReturnType<typeof vi.fn>> = [];
    fbMock.audio.decodePcm.mockImplementation(async () => {
      const pcm = makeSinePcm(44100, 0.2);
      releases.push(pcm.release);
      return pcm;
    });

    const progressEvents: AuditProgress[] = [];
    const report1 = await runHiResAudit('C:\\Music\\track1.flac', 0, 200, 'FLAC', {
      mode: 'quick',
      bitDepth: 16,
      onProgress: (p) => progressEvents.push(p),
    });

    expect(report1.mode).toBe('quick');
    expect(report1.passageCount).toBe(5);
    expect(releases).toHaveLength(5);
    for (const rel of releases) {
      expect(rel).toHaveBeenCalledTimes(1);
    }

    // Progress must be monotonic and terminate at fraction === 1
    expect(progressEvents.length).toBeGreaterThanOrEqual(5);
    expect(progressEvents[progressEvents.length - 1].fraction).toBe(1);
    for (let i = 1; i < progressEvents.length; i++) {
      expect(progressEvents[i].fraction).toBeGreaterThanOrEqual(progressEvents[i - 1].fraction);
    }

    // Second call hits LRU cache with 0 additional decodePcm calls
    const report2 = await runHiResAudit('C:\\Music\\track1.flac', 0, 200, 'FLAC', {
      mode: 'quick',
    });
    expect(report2).toBe(report1);
    expect(fbMock.audio.decodePcm).toHaveBeenCalledTimes(5);

    // bypassCache forces a fresh decode
    const report3 = await runHiResAudit('C:\\Music\\track1.flac', 0, 200, 'FLAC', {
      mode: 'quick',
      bypassCache: true,
    });
    expect(report3).not.toBe(report1);
    expect(fbMock.audio.decodePcm).toHaveBeenCalledTimes(10);
  });

  it('releases PCM handle even if getChannelView throws mid-window', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    const release = vi.fn();
    fbMock.audio.decodePcm.mockResolvedValueOnce({
      sampleRate: 44100,
      channels: 2,
      getChannelView: () => {
        throw new Error('corrupt shared buffer');
      },
      release,
    });

    await expect(runHiResAudit('C:\\Music\\broken.flac', 0, 120, 'FLAC')).rejects.toThrow(
      'corrupt shared buffer',
    );
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('aborts cleanly mid-scan without populating cache', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    const ctrl = new AbortController();
    let callCount = 0;

    fbMock.audio.decodePcm.mockImplementation(async () => {
      callCount++;
      if (callCount === 2) {
        ctrl.abort();
      }
      return makeSinePcm(44100, 0.2);
    });

    await expect(
      runHiResAudit('C:\\Music\\cancel.flac', 0, 200, 'FLAC', {
        mode: 'quick',
        signal: ctrl.signal,
      }),
    ).rejects.toThrow(/aborted/i);

    expect(callCount).toBe(2);
    expect(getCachedHiResAudit('C:\\Music\\cancel.flac', 0, 'quick')).toBeNull();
  });

  it(
    'separates quick/full cache keys and evicts oldest entries past the 10-track LRU cap',
    async () => {
      fbMock.isAvailable.mockReturnValue(true);
      fbMock.audio.decodePcm.mockImplementation(async () => makeSinePcm(44100, 0.09));

      for (let i = 0; i < 11; i++) {
        await runHiResAudit(`C:\\Music\\lru-${i}.flac`, 0, 15, 'FLAC', { mode: 'quick' });
      }

      // Track 0 was evicted by track 10; tracks 1..10 remain cached
      expect(getCachedHiResAudit('C:\\Music\\lru-0.flac', 0, 'quick')).toBeNull();
      expect(getCachedHiResAudit('C:\\Music\\lru-1.flac', 0, 'quick')).not.toBeNull();
      expect(getCachedHiResAudit('C:\\Music\\lru-10.flac', 0, 'quick')).not.toBeNull();

      // Full mode uses a distinct cache key from quick mode
      expect(getCachedHiResAudit('C:\\Music\\lru-10.flac', 0, 'full')).toBeNull();
    },
    15_000,
  );

  it('bounds buildFullTrackWindows strictly to <= 20 MiB and aligns intermediate chunks to 3 s multiples', () => {
    const cases = [
      { sr: 44100, ch: 2, dur: 240 },
      { sr: 96000, ch: 2, dur: 240 },
      { sr: 192000, ch: 2, dur: 180 },
      { sr: 384000, ch: 2, dur: 90 },
      { sr: 96000, ch: 6, dur: 90 },
      { sr: 192000, ch: 6, dur: 45 },
    ];

    for (const c of cases) {
      const windows = buildFullTrackWindows(c.dur, c.sr, c.ch);
      expect(windows.length).toBeGreaterThan(0);
      expect(windows[0].startSec).toBe(0);
      expect(windows[windows.length - 1].endSec).toBeCloseTo(c.dur, 3);

      for (let i = 0; i < windows.length; i++) {
        const span = windows[i].endSec - windows[i].startSec;
        const chunkBytes = span * c.sr * c.ch * 4;
        expect(chunkBytes).toBeLessThanOrEqual(MAX_FULL_CHUNK_BYTES);
        if (i < windows.length - 1) {
          expect(span % 3).toBe(0);
          expect(windows[i + 1].startSec).toBeCloseTo(windows[i].endSec, 6);
        }
      }
    }
  });

  it('flags drIsEstimated accurately for Quick multi-passage vs Full Track and short tracks', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.audio.decodePcm.mockImplementation(async () => makeSinePcm(44100, 0.2));

    const quickLong = await runHiResAudit('C:\\Music\\dr-long.flac', 0, 240, 'FLAC', {
      mode: 'quick',
    });
    expect(quickLong.drIsEstimated).toBe(true);

    const quickShort = await runHiResAudit('C:\\Music\\dr-short.flac', 0, 15, 'FLAC', {
      mode: 'quick',
    });
    expect(quickShort.drIsEstimated).toBe(false);

    const fullLong = await runHiResAudit('C:\\Music\\dr-full.flac', 0, 48, 'FLAC', {
      mode: 'full',
      sampleRate: 44100,
      channels: 2,
    });
    expect(fullLong.drIsEstimated).toBe(false);
  });

  it('offloads DSP to Worker with Transferables, releases host PCM before worker runs, and terminates on abort', async () => {
    fbMock.isAvailable.mockReturnValue(true);

    const transferCounts: number[] = [];
    const releasedBeforeWorker: boolean[] = [];
    let currentRelease: ReturnType<typeof vi.fn> | null = null;
    const terminateSpy = vi.fn();

    fbMock.audio.decodePcm.mockImplementation(async () => {
      const pcm = makeSinePcm(44100, 0.2);
      currentRelease = pcm.release;
      return pcm;
    });

    const createFakeWorker = (): AuditWorkerLike => {
      let acc: AuditAccumulator | null = null;
      const worker: AuditWorkerLike = {
        onmessage: null,
        onerror: null,
        terminate: terminateSpy,
        postMessage(msg: AuditWorkerRequest, transfer?: Transferable[]) {
          if (msg.type === 'init') {
            acc = new AuditAccumulator(msg.options);
            queueMicrotask(() => {
              worker.onmessage?.({ data: { type: 'ack', seq: msg.seq } } as MessageEvent<AuditWorkerResponse>);
            });
          } else if (msg.type === 'addWindow') {
            transferCounts.push(transfer?.length ?? 0);
            releasedBeforeWorker.push((currentRelease?.mock.calls.length ?? 0) === 1);
            acc!.addWindow(msg.window, msg.numCols);
            queueMicrotask(() => {
              worker.onmessage?.({ data: { type: 'ack', seq: msg.seq } } as MessageEvent<AuditWorkerResponse>);
            });
          } else if (msg.type === 'finalize') {
            const report = acc!.finalize(msg.durationSec);
            queueMicrotask(() => {
              worker.onmessage?.({
                data: { type: 'result', seq: msg.seq, report },
              } as MessageEvent<AuditWorkerResponse>);
            });
          }
        },
      };
      return worker;
    };

    __setAuditWorkerFactoryForTest(createFakeWorker);

    const report = await runHiResAudit('C:\\Music\\worker-ok.flac', 0, 15, 'FLAC', {
      mode: 'quick',
    });
    expect(report.verdict).toBe('clean-lossless');
    expect(transferCounts).toEqual([2]);
    expect(releasedBeforeWorker).toEqual([true]);
    expect(terminateSpy).toHaveBeenCalledTimes(1);

    // Abort mid-flight while worker never replies -> terminates worker immediately
    const hangTerminate = vi.fn();
    const ctrl = new AbortController();
    __setAuditWorkerFactoryForTest(() => ({
      onmessage: null,
      onerror: null,
      terminate: hangTerminate,
      postMessage(msg: AuditWorkerRequest) {
        if (msg.type === 'init') {
          queueMicrotask(() => {
            ctrl.abort();
          });
        }
      },
    }));

    await expect(
      runHiResAudit('C:\\Music\\worker-abort.flac', 0, 180, 'FLAC', {
        mode: 'full',
        sampleRate: 192000,
        channels: 2,
        signal: ctrl.signal,
      }),
    ).rejects.toThrow(/aborted/i);
    expect(hangTerminate).toHaveBeenCalledTimes(1);
  });
});
