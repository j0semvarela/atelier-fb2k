import fb from 'foo-webview-sdk';
import HiResAuditWorker from '@/utils/hiresAudit.worker?worker&inline';
import type { AuditWorkerRequest, AuditWorkerResponse } from '@/utils/hiresAudit.worker';
import { logDiag } from '@/services/diagLog';
import {
  AuditAccumulator,
  allocateSpecCols,
  buildFullTrackWindows,
  buildQuickWindows,
  type AuditAccumulatorOptions,
  type AuditMode,
  type HiResAuditOptions,
  type HiResAuditReport,
  type PcmAuditWindow,
} from '@/utils/hiresAuditCore';

export {
  AuditAccumulator,
  MAX_FULL_CHUNK_BYTES,
  allocateSpecCols,
  auditPcmWindows,
  buildFullTrackWindows,
  buildQuickWindows,
  type AuditAccumulatorOptions,
  type AuditMode,
  type AuditPassageMeta,
  type AuditProgress,
  type HiResAuditOptions,
  type HiResAuditReport,
  type HiResAuditVerdict,
  type PcmAuditWindow,
  type ScheduledWindow,
  type TonalBand,
} from '@/utils/hiresAuditCore';

// In-memory LRU cache (last 10 audited tracks by path|subsong|mode)
const MAX_CACHE_ENTRIES = 10;

interface CachedAuditEntry {
  report: HiResAuditReport;
  bitDepth: number | null;
}

const auditCache = new Map<string, CachedAuditEntry>();

function normalizeBitDepth(bitDepth?: number | null): number | null {
  return typeof bitDepth === 'number' && Number.isFinite(bitDepth) && bitDepth > 0
    ? bitDepth
    : null;
}

const SUBSONG_SUFFIX_RE = /\|subsong:\d+$/i;

function normalizeSubsongPath(path: string, subsong: number): string {
  if (SUBSONG_SUFFIX_RE.test(path)) {
    return path;
  }
  const safeSubsong = Number.isInteger(subsong) && subsong > 0 ? subsong : 0;
  return safeSubsong > 0 ? `${path}|subsong:${safeSubsong}` : path;
}

function makeCacheKey(path: string, subsong: number, mode: AuditMode): string {
  return `${normalizeSubsongPath(path, subsong)}::${mode}`;
}

export function getCachedHiResAudit(
  path: string,
  subsong: number,
  mode: AuditMode = 'quick',
  expectedBitDepth?: number | null,
): HiResAuditReport | null {
  const key = makeCacheKey(path, subsong, mode);
  const hit = auditCache.get(key);
  if (!hit) return null;

  const expected = normalizeBitDepth(expectedBitDepth);
  if (expected !== null && hit.bitDepth !== expected) {
    return null;
  }

  auditCache.delete(key);
  auditCache.set(key, hit);
  return hit.report;
}

export function clearHiResAuditCache(): void {
  auditCache.clear();
}

function storeCachedAudit(key: string, report: HiResAuditReport, bitDepth?: number | null): void {
  if (auditCache.has(key)) auditCache.delete(key);
  auditCache.set(key, { report, bitDepth: normalizeBitDepth(bitDepth) });
  if (auditCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = auditCache.keys().next().value;
    if (oldestKey !== undefined) auditCache.delete(oldestKey);
  }
}

// ============================================================================
// Worker Session Management (Zero-Blocking Main Thread + Instant Termination)
// ============================================================================

export interface AuditWorkerLike {
  onmessage: ((event: MessageEvent<AuditWorkerResponse>) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage: (message: AuditWorkerRequest, transfer?: Transferable[]) => void;
  terminate: () => void;
}

type WorkerFactory = () => AuditWorkerLike | null;

let workerFactoryOverride: WorkerFactory | null = null;

/** Test-only hook to inject a mock Worker or force in-process fallback deterministically. */
export function __setAuditWorkerFactoryForTest(factory: WorkerFactory | null): void {
  workerFactoryOverride = factory;
}

function createAuditWorker(): AuditWorkerLike | null {
  if (workerFactoryOverride) {
    return workerFactoryOverride();
  }
  if (typeof Worker === 'undefined') {
    return null;
  }
  try {
    return new HiResAuditWorker() as unknown as AuditWorkerLike;
  } catch (err) {
    logDiag('spectral-audit', 'Spectral audit Worker unavailable; using in-process fallback', err);
    return null;
  }
}

class WorkerAuditSession {
  private readonly worker: AuditWorkerLike;
  private readonly signal?: AbortSignal;
  private seq = 0;
  private disposed = false;
  private pending: {
    seq: number;
    resolve: (res: AuditWorkerResponse) => void;
    reject: (err: unknown) => void;
  } | null = null;

  private readonly onAbort = () => {
    this.failAndDispose(new DOMException('Aborted', 'AbortError'));
  };

  constructor(worker: AuditWorkerLike, signal?: AbortSignal) {
    this.worker = worker;
    this.signal = signal;

    this.worker.onmessage = (event: MessageEvent<AuditWorkerResponse>) => {
      const raw: unknown = event?.data;
      const cur = this.pending;
      if (
        raw === null ||
        typeof raw !== 'object' ||
        typeof (raw as { seq?: unknown }).seq !== 'number'
      ) {
        logDiag(
          'spectral-audit',
          'Spectral audit Web Worker sent a malformed message',
          raw,
          'error',
        );
        this.failAndDispose(new Error('Malformed spectral audit worker message'));
        return;
      }
      const msg = raw as AuditWorkerResponse;
      if (!cur || msg.seq !== cur.seq) return;
      this.pending = null;
      if (msg.type === 'error') {
        cur.reject(new Error(msg.message));
      } else {
        cur.resolve(msg);
      }
    };

    this.worker.onmessageerror = () => {
      const msg = 'Spectral audit worker message deserialization failed';
      logDiag('spectral-audit', msg, undefined, 'error');
      this.failAndDispose(new Error(msg));
    };

    this.worker.onerror = (event: ErrorEvent) => {
      const msg = event.message || 'Spectral audit worker crashed';
      logDiag('spectral-audit', 'Spectral audit Web Worker crashed', msg, 'error');
      this.failAndDispose(new Error(msg));
    };

    if (this.signal) {
      if (this.signal.aborted) {
        this.dispose();
      } else {
        this.signal.addEventListener('abort', this.onAbort, { once: true });
      }
    }
  }

  private failAndDispose(err: unknown): void {
    const cur = this.pending;
    this.pending = null;
    this.dispose();
    cur?.reject(err);
  }

  private send(msg: AuditWorkerRequest, transfer?: Transferable[]): Promise<AuditWorkerResponse> {
    if (this.signal?.aborted) {
      this.dispose();
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }
    if (this.disposed) {
      return Promise.reject(new Error('Audit worker session is closed'));
    }

    return new Promise<AuditWorkerResponse>((resolve, reject) => {
      this.pending = { seq: msg.seq, resolve, reject };
      try {
        if (transfer && transfer.length > 0) {
          this.worker.postMessage(msg, transfer);
        } else {
          this.worker.postMessage(msg);
        }
      } catch (err) {
        this.pending = null;
        reject(err);
      }
    });
  }

  async init(options: AuditAccumulatorOptions): Promise<void> {
    await this.send({ type: 'init', seq: ++this.seq, options });
  }

  async addWindow(window: PcmAuditWindow, numCols: number): Promise<void> {
    const seen = new Set<ArrayBufferLike>();
    const transfers: Transferable[] = [];
    for (let i = 0; i < window.channels.length; i++) {
      const buf = window.channels[i].buffer;
      if (!seen.has(buf)) {
        seen.add(buf);
        transfers.push(buf as ArrayBuffer);
      }
    }
    await this.send({ type: 'addWindow', seq: ++this.seq, window, numCols }, transfers);
  }

  async finalize(durationSec: number): Promise<HiResAuditReport> {
    const res = await this.send({ type: 'finalize', seq: ++this.seq, durationSec });
    if (res.type !== 'result') {
      throw new Error('Unexpected worker response during finalize');
    }
    return res.report;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.signal?.removeEventListener('abort', this.onAbort);
    this.worker.onmessage = null;
    this.worker.onmessageerror = null;
    this.worker.onerror = null;
    try {
      this.worker.terminate();
    } catch (err) {
      logDiag('spectral-audit', 'Failed to terminate spectral audit worker', err, 'warn');
    }
  }
}

// ============================================================================
// foobar2000 Zero-Copy Stereo PCM Decoder + Off-Main-Thread Runner
// ============================================================================

/**
 * Decodes representative passages (5 × 3.2 s in `quick` mode, or memory-bounded chunked
 * full-track decode in `full` mode) via `fb.audio.decodePcm()`, then offloads the adaptive
 * Blackman-Harris FFT, 2×/4× BS.1770 overlap-save True Peak, streaming AES17 TT-DR,
 * 100%-sample Q23 PCM bit-plane occupancy, Octave Energy Distribution, and spectral profile
 * classification to a dedicated Web Worker (with automatic in-process fallback).
 */
export async function runHiResAudit(
  path: string,
  subsong: number,
  durationSec: number,
  codec: string,
  signalOrOptions?: AbortSignal | HiResAuditOptions,
): Promise<HiResAuditReport> {
  const options: HiResAuditOptions =
    signalOrOptions && 'aborted' in signalOrOptions
      ? { signal: signalOrOptions }
      : (signalOrOptions ?? {});

  const mode: AuditMode = options.mode ?? 'quick';
  const cacheKey = makeCacheKey(path, subsong, mode);

  if (!options.bypassCache) {
    const cached = getCachedHiResAudit(path, subsong, mode, options.bitDepth);
    if (cached) return cached;
  }

  if (!fb.isAvailable()) {
    throw new Error('foobar2000 host unavailable');
  }

  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('Track duration is unknown; offline spectral audit requires a known duration.');
  }

  const requestPath = normalizeSubsongPath(path, subsong);
  const dur = durationSec;
  const scheduled =
    mode === 'full'
      ? buildFullTrackWindows(dur, options.sampleRate, options.channels)
      : buildQuickWindows(dur, options.sampleRate, options.channels);
  const colsPerWindow = allocateSpecCols(mode, scheduled);
  const totalSpecCols = colsPerWindow.reduce((a, b) => a + b, 0);

  const accOpts: AuditAccumulatorOptions = {
    mode,
    codec,
    encoding: options.encoding,
    totalSpecCols,
    containerBitDepth: options.bitDepth,
  };

  const internalController = new AbortController();
  const onExternalAbort = () => {
    internalController.abort();
  };
  if (options.signal) {
    if (options.signal.aborted) {
      internalController.abort();
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const worker = createAuditWorker();
  const workerSession = worker ? new WorkerAuditSession(worker, internalController.signal) : null;
  const fallbackAcc = workerSession ? null : new AuditAccumulator(accOpts);

  const decodeWindow = (idx: number) =>
    fb.audio.decodePcm(requestPath, {
      start: scheduled[idx].startSec,
      end: scheduled[idx].endSec,
      mono: false,
      signal: internalController.signal,
      timeoutMs: 30000,
    });

  let pendingDecode: ReturnType<typeof fb.audio.decodePcm> | null = null;
  let workerInFlight: Promise<void> | null = null;
  let unconsumedWorkerErr: unknown = null;
  let hasUnconsumedWorkerErr = false;
  let inTeardown = false;

  try {
    if (workerSession) {
      await workerSession.init(accOpts);
      if (scheduled.length > 0) {
        pendingDecode = decodeWindow(0);
      }

      // Double-buffered pipeline: decode window i+1 in C++ host while Worker runs DSP on window i
      for (let wIdx = 0; wIdx < scheduled.length; wIdx++) {
        if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const win = scheduled[wIdx];

        options.onProgress?.({
          completedWindows: wIdx,
          totalWindows: scheduled.length,
          fraction: wIdx / scheduled.length,
          stageLabel:
            mode === 'full'
              ? `Scanning full track (${wIdx + 1}/${scheduled.length})…`
              : `Auditing ${win.label.toLowerCase()} passage (${wIdx + 1}/${scheduled.length})…`,
        });

        const currentDecode = pendingDecode!;
        let pcm: Awaited<ReturnType<typeof fb.audio.decodePcm>>;
        if (workerInFlight) {
          // Race current decode against any worker failure on window i-1 so worker crashes cancel prefetch immediately
          const workerFailTrap = workerInFlight.then(
            () => new Promise<never>(() => {}),
            (err: unknown) => {
              throw err;
            },
          );
          try {
            pcm = await Promise.race([currentDecode, workerFailTrap]);
            pendingDecode = null;
          } catch (raceErr) {
            if (hasUnconsumedWorkerErr) {
              const primaryErr = unconsumedWorkerErr;
              hasUnconsumedWorkerErr = false;
              unconsumedWorkerErr = null;
              workerInFlight = null;
              throw primaryErr;
            }
            pendingDecode = null;
            throw raceErr;
          }
        } else {
          pendingDecode = null;
          pcm = await currentDecode;
        }

        let decodedSr = 0;
        let decodedTruncated = false;
        let decodedResampled = false;
        let transferredChannels: Float32Array[];

        try {
          const chCount = Math.max(1, pcm.channels || 1);
          decodedSr = Number.isFinite(pcm.sampleRate) && pcm.sampleRate > 0 ? pcm.sampleRate : 0;
          decodedTruncated = Boolean(pcm.truncated);
          decodedResampled = Boolean(pcm.resampled);
          if (decodedSr <= 0) {
            throw new Error('Decoded PCM reported an unknown sample rate.');
          }
          // Copy out of host shared memory so pcm.release() frees C++ memory before next decode
          transferredChannels = [];
          for (let c = 0; c < chCount; c++) {
            transferredChannels.push(new Float32Array(pcm.getChannelView(c)));
          }
        } finally {
          pcm.release();
        }

        if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

        // Preserve strict sequential order for streaming True Peak, TT-DR, and EBU R128 LUFS
        if (workerInFlight) {
          const inflight = workerInFlight;
          workerInFlight = null;
          hasUnconsumedWorkerErr = false;
          unconsumedWorkerErr = null;
          await inflight;
        }

        const nextWorkerJob = workerSession.addWindow(
          {
            label: win.label,
            startSec: win.startSec,
            endSec: win.endSec,
            sampleRate: decodedSr,
            channels: transferredChannels,
            truncated: decodedTruncated,
            resampled: decodedResampled,
          },
          colsPerWindow[wIdx],
        );
        workerInFlight = nextWorkerJob;
        void nextWorkerJob.catch((workerErr: unknown) => {
          if (!internalController.signal.aborted) {
            internalController.abort();
          }
          if (inTeardown) {
            logDiag(
              'spectral-audit',
              'Secondary spectral audit worker failure during teardown',
              workerErr,
              'warn',
            );
          } else if (workerInFlight === nextWorkerJob) {
            hasUnconsumedWorkerErr = true;
            unconsumedWorkerErr = workerErr;
          }
        });

        if (wIdx + 1 < scheduled.length && !options.signal?.aborted) {
          pendingDecode = decodeWindow(wIdx + 1);
        }
      }

      if (workerInFlight) {
        const inflight = workerInFlight;
        workerInFlight = null;
        hasUnconsumedWorkerErr = false;
        unconsumedWorkerErr = null;
        await inflight;
      }
    } else {
      for (let wIdx = 0; wIdx < scheduled.length; wIdx++) {
        if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const win = scheduled[wIdx];

        options.onProgress?.({
          completedWindows: wIdx,
          totalWindows: scheduled.length,
          fraction: wIdx / scheduled.length,
          stageLabel:
            mode === 'full'
              ? `Scanning full track (${wIdx + 1}/${scheduled.length})…`
              : `Auditing ${win.label.toLowerCase()} passage (${wIdx + 1}/${scheduled.length})…`,
        });

        const pcm = await decodeWindow(wIdx);
        try {
          const chCount = Math.max(1, pcm.channels || 1);
          const decodedSr =
            Number.isFinite(pcm.sampleRate) && pcm.sampleRate > 0 ? pcm.sampleRate : 0;
          if (decodedSr <= 0) {
            throw new Error('Decoded PCM reported an unknown sample rate.');
          }
          const decodedTruncated = Boolean(pcm.truncated);
          const decodedResampled = Boolean(pcm.resampled);
          const views: Float32Array[] = [];
          for (let c = 0; c < chCount; c++) {
            views.push(pcm.getChannelView(c));
          }
          fallbackAcc!.addWindow(
            {
              label: win.label,
              startSec: win.startSec,
              endSec: win.endSec,
              sampleRate: decodedSr,
              channels: views,
              truncated: decodedTruncated,
              resampled: decodedResampled,
            },
            colsPerWindow[wIdx],
          );
        } finally {
          pcm.release();
        }
      }
    }

    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    options.onProgress?.({
      completedWindows: scheduled.length,
      totalWindows: scheduled.length,
      fraction: 1,
      stageLabel: 'Finalizing forensic dossier…',
    });

    const report = workerSession ? await workerSession.finalize(dur) : fallbackAcc!.finalize(dur);
    storeCachedAudit(cacheKey, report, options.bitDepth);
    return report;
  } finally {
    inTeardown = true;
    options.signal?.removeEventListener('abort', onExternalAbort);
    if (workerInFlight !== null && hasUnconsumedWorkerErr) {
      logDiag(
        'spectral-audit',
        'Secondary spectral audit worker failure during teardown',
        unconsumedWorkerErr,
        'warn',
      );
    }
    if (pendingDecode) {
      if (!internalController.signal.aborted) {
        internalController.abort();
      }
      void pendingDecode.then(
        (pcm) => {
          try {
            pcm.release();
          } catch (releaseErr) {
            logDiag(
              'spectral-audit',
              'Failed to release pre-fetched PCM buffer during teardown',
              releaseErr,
              'warn',
            );
          }
        },
        () => {
          // Suppress expected rejection from cancelled pre-fetched window during teardown
        },
      );
    }
    workerSession?.dispose();
  }
}
