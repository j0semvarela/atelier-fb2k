import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import {
  AuditAccumulator,
  MAX_FULL_CHUNK_BYTES,
  __setAuditWorkerFactoryForTest,
  allocateSpecCols,
  buildFullTrackWindows,
  buildQuickWindows,
  clearHiResAuditCache,
  getCachedHiResAudit,
  runHiResAudit,
  type AuditProgress,
  type AuditWorkerLike,
} from '@/utils/hiresAudit';
import { FULL_TRACK_TARGET_COLS, SPEC_ROWS } from '@/utils/hiresAuditCore';
import type { AuditWorkerRequest, AuditWorkerResponse } from '@/utils/hiresAudit.worker';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';

function makeSinePcm(
  sampleRate: number,
  seconds: number,
  freqHz = 1000,
  flags: { truncated?: boolean; resampled?: boolean } = {},
) {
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
    truncated: flags.truncated ?? false,
    resampled: flags.resampled ?? false,
    getChannelView: (c: number) => (c === 0 ? left : right),
    release,
  };
}

describe('runHiResAudit — zero-copy lifecycle, abort safety & LRU cache', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearHiResAuditCache();
    clearDiagLog();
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
  }, 30_000);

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

  it('separates quick/full cache keys and evicts oldest entries past the 10-track LRU cap', async () => {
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
  }, 30_000);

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

  it('caps DSD full-track chunk planning to DXD PCM rates and keeps allocateSpecCols bounded to FULL_TRACK_TARGET_COLS', () => {
    // DSD64 (2.82 MHz) and DSD256 (11.29 MHz) stereo 4-min tracks -> 6 s chunks (40 windows, NOT 240 x 1 s bursts)
    for (const dsdRate of [2_822_400, 5_644_800, 11_289_600]) {
      const dsdWins = buildFullTrackWindows(240, dsdRate, 2);
      expect(dsdWins).toHaveLength(40);
      for (let i = 0; i < dsdWins.length; i++) {
        const span = dsdWins[i].endSec - dsdWins[i].startSec;
        expect(span).toBe(6);
        // Strictly <= 20 MiB even at max 352.8 kHz DXD float32 decode
        expect(span * 352800 * 2 * 4).toBeLessThanOrEqual(MAX_FULL_CHUNK_BYTES);
      }

      const dsdCols = allocateSpecCols('full', dsdWins);
      expect(dsdCols).toHaveLength(40);
      expect(dsdCols.reduce((a, b) => a + b, 0)).toBe(FULL_TRACK_TARGET_COLS);
      expect(Math.min(...dsdCols)).toBeGreaterThanOrEqual(1);
    }

    // Long 30-min 192 kHz stereo track (150 windows) stays at exact 420 cols instead of exploding to 150 * 8 = 1200
    const long192Wins = buildFullTrackWindows(1800, 192000, 2);
    expect(long192Wins).toHaveLength(150);
    const long192Cols = allocateSpecCols('full', long192Wins);
    expect(long192Cols.reduce((a, b) => a + b, 0)).toBe(FULL_TRACK_TARGET_COLS);
    expect(Math.min(...long192Cols)).toBeGreaterThanOrEqual(1);

    // Extreme window count (> FULL_TRACK_TARGET_COLS) stays strictly bounded to <= 420 cols (merging intermediates by max)
    const manyWins = buildFullTrackWindows(1000, 384000, 6);
    expect(manyWins.length).toBeGreaterThan(FULL_TRACK_TARGET_COLS);
    const manyCols = allocateSpecCols('full', manyWins);
    expect(manyCols).toHaveLength(manyWins.length);
    expect(manyCols.reduce((a, b) => a + b, 0)).toBe(FULL_TRACK_TARGET_COLS);
    expect(manyCols[0]).toBe(1);
    expect(manyCols.every((c) => c === 0 || c === 1)).toBe(true);

    // 2-hour 5.1 DSD64 track (3600 windows) still caps specCols <= 420 and merges peaks by max
    const dsd2hWins = buildFullTrackWindows(7200, 2_822_400, 6);
    expect(dsd2hWins.length).toBeGreaterThan(FULL_TRACK_TARGET_COLS);
    const dsd2hCols = allocateSpecCols('full', dsd2hWins);
    expect(dsd2hCols.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(FULL_TRACK_TARGET_COLS);

    // Quick mode honors MAX_FULL_CHUNK_BYTES even for short 20 s 5.1 DXD tracks
    const quickDxd = buildQuickWindows(20, 352800, 6);
    expect(quickDxd.length).toBeGreaterThan(1);
    for (const w of quickDxd) {
      const chunkBytes = (w.endSec - w.startSec) * 352800 * 6 * 4;
      expect(chunkBytes).toBeLessThanOrEqual(MAX_FULL_CHUNK_BYTES);
    }

    // Verify AuditAccumulator merges 0-col intermediate windows by max into <= 420 specCols
    const sr = 48000;
    const silent = new Float32Array(4096);
    const loud = new Float32Array(4096);
    for (let i = 0; i < loud.length; i++) {
      loud[i] = 0.8 * Math.sin((2 * Math.PI * 6000 * i) / sr);
    }
    const mergedWins = Array.from({ length: 440 }, (_, i) => ({
      label: `Seg ${i + 1}`,
      startSec: i,
      endSec: i + 1,
    }));
    const mergedCols = allocateSpecCols('full', mergedWins);
    const totalCols = mergedCols.reduce((a, b) => a + b, 0);
    expect(totalCols).toBe(FULL_TRACK_TARGET_COLS);
    const acc = new AuditAccumulator({ mode: 'full', codec: 'FLAC', totalSpecCols: totalCols });
    const zeroColIdx = mergedCols.findIndex((c) => c === 0);
    expect(zeroColIdx).toBeGreaterThan(0);
    for (let i = 0; i < mergedWins.length; i++) {
      const buf = i === zeroColIdx ? loud : silent;
      acc.addWindow({ ...mergedWins[i], sampleRate: sr, channels: [buf, buf] }, mergedCols[i]);
    }
    const mergedReport = acc.finalize(440);
    expect(mergedReport.specCols).toBeLessThanOrEqual(FULL_TRACK_TARGET_COLS);
    // The 6 kHz tone from the merged (0-col) window must survive in specData via max reduction!
    const targetRow = Math.floor((6000 / (sr / 2)) * SPEC_ROWS);
    let maxInRow = -120;
    for (let col = 0; col < mergedReport.specCols; col++) {
      const v = mergedReport.specData[col * SPEC_ROWS + targetRow];
      if (v > maxInRow) maxInRow = v;
    }
    expect(maxInRow).toBeGreaterThan(-10);

    // Edge cases: empty list and single window
    expect(allocateSpecCols('full', [])).toEqual([]);
    expect(allocateSpecCols('full', [{ startSec: 0, endSec: 20 }])).toEqual([
      FULL_TRACK_TARGET_COLS,
    ]);
  }, 30_000);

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
  }, 30_000);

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
              worker.onmessage?.({
                data: { type: 'ack', seq: msg.seq },
              } as MessageEvent<AuditWorkerResponse>);
            });
          } else if (msg.type === 'addWindow') {
            transferCounts.push(transfer?.length ?? 0);
            releasedBeforeWorker.push((currentRelease?.mock.calls.length ?? 0) === 1);
            acc!.addWindow(msg.window, msg.numCols);
            queueMicrotask(() => {
              worker.onmessage?.({
                data: { type: 'ack', seq: msg.seq },
              } as MessageEvent<AuditWorkerResponse>);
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
  }, 30_000);

  it('invalidates incomplete bitDepth-less cache hits once authoritative bitDepth is supplied and logs worker crashes', async () => {
    fbMock.isAvailable.mockReturnValue(true);

    // Synthesize 16-bit quantized PCM inside a 24-bit container
    const makeZeroPadded16In24 = () => {
      const sr = 44100;
      const frames = 8192;
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        const q = Math.round(0.4 * Math.sin((2 * Math.PI * 1000 * i) / sr) * 32768);
        left[i] = q / 32768;
        right[i] = q / 32768;
      }
      return {
        sampleRate: sr,
        channels: 2,
        getChannelView: (c: number) => (c === 0 ? left : right),
        release: vi.fn(),
      };
    };
    fbMock.audio.decodePcm.mockImplementation(async () => makeZeroPadded16In24());

    // 1) First audit runs before tech.bitDepth resolved -> effectiveBitDepth is null
    const withoutBitDepth = await runHiResAudit('C:\\Music\\padded24.flac', 0, 15, 'FLAC', {
      mode: 'quick',
    });
    expect(withoutBitDepth.effectiveBitDepth).toBeNull();
    expect(fbMock.audio.decodePcm).toHaveBeenCalledTimes(1);

    // 2) Second audit supplies authoritative bitDepth: 24 -> bypasses incomplete cache entry!
    expect(getCachedHiResAudit('C:\\Music\\padded24.flac', 0, 'quick', 24)).toBeNull();
    const withBitDepth = await runHiResAudit('C:\\Music\\padded24.flac', 0, 15, 'FLAC', {
      mode: 'quick',
      bitDepth: 24,
    });
    expect(withBitDepth.effectiveBitDepth).toBe(16);
    expect(withBitDepth.isZeroPaddedBitDepth).toBe(true);
    expect(fbMock.audio.decodePcm).toHaveBeenCalledTimes(2);

    // 3) Third audit with matching bitDepth: 24 (or omitted) hits the updated LRU cache at 0 IPC
    const hit24 = await runHiResAudit('C:\\Music\\padded24.flac', 0, 15, 'FLAC', {
      mode: 'quick',
      bitDepth: 24,
    });
    const hitGeneric = await runHiResAudit('C:\\Music\\padded24.flac', 0, 15, 'FLAC', {
      mode: 'quick',
    });
    expect(hit24).toBe(withBitDepth);
    expect(hitGeneric).toBe(withBitDepth);
    expect(fbMock.audio.decodePcm).toHaveBeenCalledTimes(2);

    // 4) Worker crash logs error to diagLog
    __setAuditWorkerFactoryForTest(() => {
      const worker: AuditWorkerLike = {
        onmessage: null,
        onerror: null,
        terminate: vi.fn(),
        postMessage() {
          queueMicrotask(() => {
            worker.onerror?.({ message: 'OOM in DSP worker' } as ErrorEvent);
          });
        },
      };
      return worker;
    });

    await expect(
      runHiResAudit('C:\\Music\\crash.flac', 0, 15, 'FLAC', { mode: 'quick' }),
    ).rejects.toThrow('OOM in DSP worker');
    expect(
      getDiagEntries().some(
        (e) =>
          e.scope === 'spectral-audit' && e.level === 'error' && e.detail === 'OOM in DSP worker',
      ),
    ).toBe(true);
  }, 30_000);

  it('pipelines next decodePcm in parallel with Worker DSP, preserves strict order, and releases pre-fetched PCM on error', async () => {
    fbMock.isAvailable.mockReturnValue(true);

    // 1) Verify true decode/worker overlap & exact parity with in-process fallback
    const orderLog: string[] = [];
    const pendingAcks: Array<() => void> = [];
    const allReleases: Array<ReturnType<typeof vi.fn>> = [];
    let decodeIdx = 0;
    const decode1Started = createDeferred<void>();
    const workerStart0 = createDeferred<void>();
    let nextWorkerMsg: ReturnType<typeof createDeferred<void>> | null = null;

    fbMock.audio.decodePcm.mockImplementation(async () => {
      const idx = decodeIdx++;
      orderLog.push(`decode:${idx}`);
      if (idx === 1) decode1Started.resolve();
      const pcm = makeSinePcm(44100, 0.25, 1000 + idx * 100);
      allReleases.push(pcm.release);
      return pcm;
    });

    const createDelayedAckWorker = (): AuditWorkerLike => {
      let acc: AuditAccumulator | null = null;
      let winSeq = 0;
      const worker: AuditWorkerLike = {
        onmessage: null,
        onerror: null,
        terminate: vi.fn(),
        postMessage(msg: AuditWorkerRequest) {
          if (msg.type === 'init') {
            acc = new AuditAccumulator(msg.options);
            queueMicrotask(() => {
              worker.onmessage?.({
                data: { type: 'ack', seq: msg.seq },
              } as MessageEvent<AuditWorkerResponse>);
            });
          } else if (msg.type === 'addWindow') {
            const w = winSeq++;
            orderLog.push(`worker-start:${w}`);
            acc!.addWindow(msg.window, msg.numCols);
            pendingAcks.push(() => {
              orderLog.push(`worker-ack:${w}`);
              worker.onmessage?.({
                data: { type: 'ack', seq: msg.seq },
              } as MessageEvent<AuditWorkerResponse>);
            });
            if (w === 0) workerStart0.resolve();
            nextWorkerMsg?.resolve();
          } else if (msg.type === 'finalize') {
            const report = acc!.finalize(msg.durationSec);
            nextWorkerMsg?.resolve();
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

    __setAuditWorkerFactoryForTest(createDelayedAckWorker);
    const auditPromise = runHiResAudit('C:\\Music\\pipelined.flac', 0, 200, 'FLAC', {
      mode: 'quick',
    });

    // Wait deterministically until window 0 enters worker AND window 1 decode has started
    await Promise.all([workerStart0.promise, decode1Started.promise]);
    expect(orderLog).toContain('worker-start:0');
    expect(orderLog).toContain('decode:1');
    // Strict sequential order: worker-start:1 must NOT run before worker-ack:0!
    expect(orderLog).not.toContain('worker-start:1');

    // Drain remaining acks step-by-step, awaiting each subsequent worker message deterministically
    while (pendingAcks.length > 0) {
      nextWorkerMsg = createDeferred<void>();
      const ack = pendingAcks.shift()!;
      ack();
      await nextWorkerMsg.promise;
    }

    const pipelinedReport = await auditPromise;
    expect(allReleases).toHaveLength(5);
    for (const rel of allReleases) expect(rel).toHaveBeenCalledTimes(1);

    // Compare against sequential in-process fallback with identical PCM
    decodeIdx = 0;
    __setAuditWorkerFactoryForTest(() => null);
    const fallbackReport = await runHiResAudit('C:\\Music\\pipelined-ref.flac', 0, 200, 'FLAC', {
      mode: 'quick',
    });
    expect(pipelinedReport.truePeakDb).toBeCloseTo(fallbackReport.truePeakDb, 8);
    expect(pipelinedReport.drExact).toBeCloseTo(fallbackReport.drExact, 8);
    expect(pipelinedReport.integratedLufs).toBeCloseTo(fallbackReport.integratedLufs!, 8);

    // 2) Verify dangling pre-fetched PCM is released cleanly if Worker fails mid-pipeline
    const secondDecode = createDeferred<ReturnType<typeof makeSinePcm>>();
    const secondDecodeStarted = createDeferred<void>();
    const workerErrorPosted = createDeferred<void>();
    const secondPcm = makeSinePcm(44100, 0.2);
    let call = 0;
    fbMock.audio.decodePcm.mockImplementation(() => {
      call++;
      if (call === 1) return Promise.resolve(makeSinePcm(44100, 0.2));
      secondDecodeStarted.resolve();
      return secondDecode.promise;
    });

    __setAuditWorkerFactoryForTest(() => {
      const worker: AuditWorkerLike = {
        onmessage: null,
        onerror: null,
        terminate: vi.fn(),
        postMessage(msg: AuditWorkerRequest) {
          if (msg.type === 'init') {
            queueMicrotask(() => {
              worker.onmessage?.({
                data: { type: 'ack', seq: msg.seq },
              } as MessageEvent<AuditWorkerResponse>);
            });
          } else if (msg.type === 'addWindow') {
            // Fail window 0 in Worker right after decodePcm(1) starts
            queueMicrotask(() => {
              worker.onmessage?.({
                data: { type: 'error', seq: msg.seq, message: 'DSP failure on window 0' },
              } as MessageEvent<AuditWorkerResponse>);
              workerErrorPosted.resolve();
            });
          }
        },
      };
      return worker;
    });

    const failPromise = runHiResAudit('C:\\Music\\pipeline-err.flac', 0, 200, 'FLAC', {
      mode: 'quick',
    });
    await Promise.all([secondDecodeStarted.promise, workerErrorPosted.promise]);
    // Resolve window 1 decode -> triggers await of failed workerInFlight -> rejects, and secondPcm MUST be released
    secondDecode.resolve(secondPcm);
    await expect(failPromise).rejects.toThrow('DSP failure on window 0');
    await vi.waitFor(() => {
      expect(secondPcm.release).toHaveBeenCalledTimes(1);
    });
  }, 30_000);

  it('propagates pcm.truncated & pcm.resampled, covers final 250 ms in buildFullTrackWindows, and refuses fabricated 44100/60 fallbacks', async () => {
    // 1) Final 250 ms coverage: 33.15 s & 33.24 s at 44.1 kHz stereo (chunkSec = 33 s) must cover exact end!
    for (const dur of [33.1, 33.24, 66.05]) {
      const wins = buildFullTrackWindows(dur, 44100, 2);
      expect(wins.length).toBeGreaterThanOrEqual(2);
      expect(wins[0].startSec).toBe(0);
      expect(wins[wins.length - 1].endSec).toBeCloseTo(dur, 6);
    }

    // 2) Zero fabricated 60 s fallback when duration is 0 / NaN / negative
    expect(buildFullTrackWindows(0, 44100, 2)).toEqual([]);
    expect(buildFullTrackWindows(Number.NaN, 44100, 2)).toEqual([]);
    expect(buildQuickWindows(0, 44100, 2)).toEqual([]);
    expect(buildQuickWindows(-5, 44100, 2)).toEqual([]);

    fbMock.isAvailable.mockReturnValue(true);
    await expect(runHiResAudit('C:\\Music\\unknown-dur.flac', 0, 0, 'FLAC')).rejects.toThrow(
      /duration is unknown/i,
    );
    expect(fbMock.audio.decodePcm).not.toHaveBeenCalled();

    // 3) Zero fabricated 44100 Hz fallback when host reports sampleRate: 0 (still releases PCM!)
    const zeroSrRelease = vi.fn();
    fbMock.audio.decodePcm.mockResolvedValueOnce({
      sampleRate: 0,
      channels: 2,
      truncated: false,
      resampled: false,
      getChannelView: () => new Float32Array(4096),
      release: zeroSrRelease,
    });
    await expect(runHiResAudit('C:\\Music\\bad-sr.flac', 0, 12, 'FLAC')).rejects.toThrow(
      /unknown sample rate/i,
    );
    expect(zeroSrRelease).toHaveBeenCalledTimes(1);

    // 4) Propagate pcm.truncated & pcm.resampled in fallback path AND honor encoding
    fbMock.audio.decodePcm.mockImplementation(async () =>
      makeSinePcm(48000, 0.2, 1000, { truncated: true, resampled: true }),
    );
    const fallbackFlagged = await runHiResAudit('C:\\Music\\flagged-fb.wv', 0, 15, 'WavPack', {
      mode: 'quick',
      encoding: 'lossy',
    });
    expect(fallbackFlagged.decodeTruncated).toBe(true);
    expect(fallbackFlagged.decodeResampled).toBe(true);
    expect(fallbackFlagged.specHasTimeGaps).toBe(true);
    expect(fallbackFlagged.verdict).toBe('lossy-source');
    expect(fallbackFlagged.verdictTitle).toBe('Lossy Codec Container');

    // 5) Propagate pcm.truncated & pcm.resampled in Worker path as well
    __setAuditWorkerFactoryForTest(() => {
      let acc: AuditAccumulator | null = null;
      const worker: AuditWorkerLike = {
        onmessage: null,
        onerror: null,
        terminate: vi.fn(),
        postMessage(msg: AuditWorkerRequest) {
          if (msg.type === 'init') {
            acc = new AuditAccumulator(msg.options);
            queueMicrotask(() => {
              worker.onmessage?.({
                data: { type: 'ack', seq: msg.seq },
              } as MessageEvent<AuditWorkerResponse>);
            });
          } else if (msg.type === 'addWindow') {
            acc!.addWindow(msg.window, msg.numCols);
            queueMicrotask(() => {
              worker.onmessage?.({
                data: { type: 'ack', seq: msg.seq },
              } as MessageEvent<AuditWorkerResponse>);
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
    });

    fbMock.audio.decodePcm.mockImplementation(async () =>
      makeSinePcm(192000, 0.1, 1000, { truncated: true, resampled: true }),
    );
    const workerFlagged = await runHiResAudit('C:\\Music\\flagged-wk.flac', 0, 15, 'FLAC', {
      mode: 'quick',
      encoding: 'lossless',
    });
    expect(workerFlagged.decodeTruncated).toBe(true);
    expect(workerFlagged.decodeResampled).toBe(true);
    expect(workerFlagged.truePeakOversample).toBe(2);
  }, 30_000);
});
