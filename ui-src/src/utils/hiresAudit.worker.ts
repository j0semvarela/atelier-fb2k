import {
  AuditAccumulator,
  type AuditAccumulatorOptions,
  type HiResAuditReport,
  type PcmAuditWindow,
} from '@/utils/hiresAuditCore';

export type AuditWorkerRequest =
  | { type: 'init'; seq: number; options: AuditAccumulatorOptions }
  | { type: 'addWindow'; seq: number; window: PcmAuditWindow; numCols: number }
  | { type: 'finalize'; seq: number; durationSec: number };

export type AuditWorkerResponse =
  | { type: 'ack'; seq: number }
  | { type: 'result'; seq: number; report: HiResAuditReport }
  | { type: 'error'; seq: number; message: string };

interface MinimalWorkerScope {
  onmessage: ((event: MessageEvent<AuditWorkerRequest>) => void) | null;
  postMessage: (message: AuditWorkerResponse, transfer?: Transferable[]) => void;
}

const workerScope = self as unknown as MinimalWorkerScope;

let accumulator: AuditAccumulator | null = null;

workerScope.onmessage = (event: MessageEvent<AuditWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'init') {
      accumulator = new AuditAccumulator(msg.options);
      workerScope.postMessage({ type: 'ack', seq: msg.seq });
      return;
    }

    if (msg.type === 'addWindow') {
      if (!accumulator) {
        throw new Error('Audit worker not initialized');
      }
      accumulator.addWindow(msg.window, msg.numCols);
      workerScope.postMessage({ type: 'ack', seq: msg.seq });
      return;
    }

    if (msg.type === 'finalize') {
      if (!accumulator) {
        throw new Error('Audit worker not initialized');
      }
      const report = accumulator.finalize(msg.durationSec);
      accumulator = null;
      const transfers: Transferable[] = [
        report.specData.buffer,
        report.peakEnvelopeDb.buffer,
        report.avgEnvelopeDb.buffer,
        report.fullPeakBinsDb.buffer,
        report.fullAvgBinsDb.buffer,
      ];
      workerScope.postMessage({ type: 'result', seq: msg.seq, report }, transfers);
    }
  } catch (err) {
    accumulator = null;
    workerScope.postMessage({
      type: 'error',
      seq: msg.seq,
      message: err instanceof Error ? err.message : 'Spectral audit worker failed',
    });
  }
};
