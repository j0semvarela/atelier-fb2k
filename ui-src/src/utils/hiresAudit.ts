import fb from 'foo-webview-sdk';
import HiResAuditWorker from '@/utils/hiresAudit.worker?worker&inline';
import type { AuditWorkerRequest, AuditWorkerResponse } from '@/utils/hiresAudit.worker';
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
const auditCache = new Map<string, HiResAuditReport>();

function makeCacheKey(path: string, subsong: number, mode: AuditMode): string {
  const req = subsong > 0 ? `${path}|subsong:${subsong}` : path;
  return `${req}::${mode}`;
}

export function getCachedHiResAudit(
  path: string,
  subsong: number,
  mode: AuditMode = 'quick',
): HiResAuditReport | null {
  const key = makeCacheKey(path, subsong, mode);
  const hit = auditCache.get(key);
  if (!hit) return null;
  auditCache.delete(key);
  auditCache.set(key, hit);
  return hit;
}

export function clearHiResAuditCache(): void {
  auditCache.clear();
}

function storeCachedAudit(key: string, report: HiResAuditReport): void {
  if (auditCache.has(key)) auditCache.delete(key);
  auditCache.set(key, report);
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
  } catch {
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
      const msg = event.data;
      const cur = this.pending;
      if (!cur || msg.seq !== cur.seq) return;
      this.pending = null;
      if (msg.type === 'error') {
        cur.reject(new Error(msg.message));
      } else {
        cur.resolve(msg);
      }
    };

    this.worker.onerror = (event: ErrorEvent) => {
      this.failAndDispose(new Error(event.message || 'Spectral audit worker crashed'));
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
    this.worker.onerror = null;
    try {
      this.worker.terminate();
    } catch {
      // Ignore worker termination errors
    }
  }
}

// ============================================================================
// foobar2000 Zero-Copy Stereo PCM Decoder + Off-Main-Thread Runner
// ============================================================================

/**
 * Decodes representative stereo passages (5 × 3.2 s in `quick` mode, or memory-bounded
 * chunked full-track stereo decode in `full` mode) via `fb.audio.decodePcm()`, then
 * offloads the 4096-pt Float64 Blackman-Harris FFT, 4× BS.1770 overlap-save True Peak,
 * streaming AES17 TT-DR, effective bit depth, tonal balance, and forensic verdict to
 * a dedicated Web Worker (with automatic in-process fallback when Workers are unavailable).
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
    const cached = getCachedHiResAudit(path, subsong, mode);
    if (cached) return cached;
  }

  if (!fb.isAvailable()) {
    throw new Error('foobar2000 host unavailable');
  }

  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const requestPath = subsong > 0 ? `${path}|subsong:${subsong}` : path;
  const dur = Math.max(3, durationSec || 60);
  const scheduled =
    mode === 'full'
      ? buildFullTrackWindows(dur, options.sampleRate, options.channels)
      : buildQuickWindows(dur);
  const colsPerWindow = allocateSpecCols(mode, scheduled);
  const totalSpecCols = colsPerWindow.reduce((a, b) => a + b, 0);

  const accOpts: AuditAccumulatorOptions = {
    mode,
    codec,
    totalSpecCols,
    containerBitDepth: options.bitDepth,
  };

  const worker = createAuditWorker();
  const workerSession = worker ? new WorkerAuditSession(worker, options.signal) : null;
  const fallbackAcc = workerSession ? null : new AuditAccumulator(accOpts);

  try {
    if (workerSession) {
      await workerSession.init(accOpts);
    }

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

      const pcm = await fb.audio.decodePcm(requestPath, {
        start: win.startSec,
        end: win.endSec,
        mono: false,
        signal: options.signal,
        timeoutMs: 30000,
      });

      let decodedSr = 44100;
      let transferredChannels: Float32Array[] | null = null;

      try {
        const chCount = Math.max(1, pcm.channels || 1);
        decodedSr = pcm.sampleRate || 44100;

        if (workerSession) {
          // Copy out of host shared memory so pcm.release() frees C++ memory before DSP runs
          transferredChannels = [];
          for (let c = 0; c < chCount; c++) {
            transferredChannels.push(new Float32Array(pcm.getChannelView(c)));
          }
        } else {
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
            },
            colsPerWindow[wIdx],
          );
        }
      } finally {
        pcm.release();
      }

      if (workerSession && transferredChannels) {
        await workerSession.addWindow(
          {
            label: win.label,
            startSec: win.startSec,
            endSec: win.endSec,
            sampleRate: decodedSr,
            channels: transferredChannels,
          },
          colsPerWindow[wIdx],
        );
      }
    }

    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    options.onProgress?.({
      completedWindows: scheduled.length,
      totalWindows: scheduled.length,
      fraction: 1,
      stageLabel: 'Finalizing forensic dossier…',
    });

    const report = workerSession
      ? await workerSession.finalize(dur)
      : fallbackAcc!.finalize(dur);
    storeCachedAudit(cacheKey, report);
    return report;
  } finally {
    workerSession?.dispose();
  }
}
