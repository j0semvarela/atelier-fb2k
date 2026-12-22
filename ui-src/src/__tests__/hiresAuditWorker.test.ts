import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditAccumulatorOptions, PcmAuditWindow } from '@/utils/hiresAuditCore';
import type { AuditWorkerRequest, AuditWorkerResponse } from '@/utils/hiresAudit.worker';

interface FakeWorkerScope {
  onmessage: ((event: MessageEvent<AuditWorkerRequest>) => void) | null;
  postMessage: ReturnType<
    typeof vi.fn<(message: AuditWorkerResponse, transfer?: Transferable[]) => void>
  >;
}

function makeSineWindow(
  sampleRate: number,
  durationSec: number,
  freqHz: number,
  channelCount = 2,
): PcmAuditWindow {
  const frames = Math.round(sampleRate * durationSec);
  const channels: Float32Array[] = [];
  for (let c = 0; c < channelCount; c++) {
    const ch = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      ch[i] = 0.5 * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
    }
    channels.push(ch);
  }
  return {
    label: 'Passage 1',
    startSec: 0,
    endSec: durationSec,
    sampleRate,
    channels,
  };
}

function makeOptions(overrides: Partial<AuditAccumulatorOptions> = {}): AuditAccumulatorOptions {
  return {
    mode: 'quick',
    codec: 'FLAC',
    totalSpecCols: 16,
    containerBitDepth: 16,
    ...overrides,
  };
}

describe('hiresAudit.worker — direct worker protocol, Transferable buffers & error guards', () => {
  let scope: FakeWorkerScope;
  let CoreMod: typeof import('@/utils/hiresAuditCore');

  beforeEach(async () => {
    vi.resetModules();
    scope = {
      onmessage: null,
      postMessage: vi.fn(),
    };
    vi.stubGlobal('self', scope);
    CoreMod = await import('@/utils/hiresAuditCore');
    await import('@/utils/hiresAudit.worker');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function dispatch(msg: AuditWorkerRequest): void {
    expect(scope.onmessage).not.toBeNull();
    scope.onmessage!({ data: msg } as MessageEvent<AuditWorkerRequest>);
  }

  it('rejects addWindow and finalize with an honest error before init', () => {
    dispatch({
      type: 'addWindow',
      seq: 1,
      window: makeSineWindow(44100, 0.2, 1000),
      numCols: 8,
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({
      type: 'error',
      seq: 1,
      message: 'Audit worker not initialized',
    });

    dispatch({
      type: 'finalize',
      seq: 2,
      durationSec: 120,
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({
      type: 'error',
      seq: 2,
      message: 'Audit worker not initialized',
    });
  });

  it('runs init -> addWindow -> finalize, transfers all 5 typed-array buffers, and resets accumulator state', () => {
    dispatch({
      type: 'init',
      seq: 10,
      options: makeOptions({ totalSpecCols: 12, containerBitDepth: 24 }),
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({ type: 'ack', seq: 10 });

    const win: PcmAuditWindow = {
      ...makeSineWindow(192000, 0.25, 1000),
      truncated: true,
      resampled: true,
    };
    dispatch({
      type: 'addWindow',
      seq: 11,
      window: win,
      numCols: 12,
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({ type: 'ack', seq: 11 });

    dispatch({
      type: 'finalize',
      seq: 12,
      durationSec: 180,
    });

    expect(scope.postMessage).toHaveBeenCalledTimes(3);
    const [response, transfers] = scope.postMessage.mock.calls[2]!;
    expect(response.type).toBe('result');
    expect(response.seq).toBe(12);
    if (response.type !== 'result') {
      throw new Error('Expected result message from worker');
    }

    expect(response.report.sampleRate).toBe(192000);
    expect(response.report.truePeakOversample).toBe(2);
    expect(response.report.decodeTruncated).toBe(true);
    expect(response.report.decodeResampled).toBe(true);
    expect(response.report.isSampled).toBe(true);
    expect(response.report.specCols).toBe(12);
    expect(response.report.truePeakDb).toBeCloseTo(-6.0206, 3);
    expect(transfers).toEqual([
      response.report.specData.buffer,
      response.report.peakEnvelopeDb.buffer,
      response.report.avgEnvelopeDb.buffer,
      response.report.fullPeakBinsDb.buffer,
      response.report.fullAvgBinsDb.buffer,
    ]);

    // Accumulator must be cleared after finalize so subsequent addWindow/finalize fail cleanly
    dispatch({
      type: 'addWindow',
      seq: 13,
      window: win,
      numCols: 4,
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({
      type: 'error',
      seq: 13,
      message: 'Audit worker not initialized',
    });

    // Re-initializing starts a fresh independent session cleanly
    dispatch({
      type: 'init',
      seq: 14,
      options: makeOptions({ totalSpecCols: 8 }),
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({ type: 'ack', seq: 14 });
  });

  it('catches both Error instances and non-Error throws and reports them on postMessage', () => {
    dispatch({
      type: 'init',
      seq: 20,
      options: makeOptions(),
    });

    vi.spyOn(CoreMod.AuditAccumulator.prototype, 'addWindow').mockImplementationOnce(() => {
      throw new Error('FFT scratch overflow');
    });
    dispatch({
      type: 'addWindow',
      seq: 21,
      window: makeSineWindow(44100, 0.1, 1000),
      numCols: 4,
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({
      type: 'error',
      seq: 21,
      message: 'FFT scratch overflow',
    });

    // Re-initialize before testing non-Error throw on finalize
    dispatch({
      type: 'init',
      seq: 210,
      options: makeOptions(),
    });
    vi.spyOn(CoreMod.AuditAccumulator.prototype, 'finalize').mockImplementationOnce(() => {
      throw 'non-error failure';
    });
    dispatch({
      type: 'finalize',
      seq: 22,
      durationSec: 60,
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({
      type: 'error',
      seq: 22,
      message: 'Spectral audit worker failed',
    });
  });

  // --- Ola 3A: EM-108 ---
  it('[EM-108] resets accumulator to null after an addWindow or finalize failure so subsequent finalize cannot emit a partial report', () => {
    dispatch({
      type: 'init',
      seq: 30,
      options: makeOptions({ totalSpecCols: 8 }),
    });
    dispatch({
      type: 'addWindow',
      seq: 31,
      window: makeSineWindow(44100, 0.2, 1000),
      numCols: 4,
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({ type: 'ack', seq: 31 });

    // Trigger failure on second addWindow
    vi.spyOn(CoreMod.AuditAccumulator.prototype, 'addWindow').mockImplementationOnce(() => {
      throw new Error('Window decode corrupted');
    });
    dispatch({
      type: 'addWindow',
      seq: 32,
      window: makeSineWindow(44100, 0.2, 1000),
      numCols: 4,
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({
      type: 'error',
      seq: 32,
      message: 'Window decode corrupted',
    });

    // A subsequent finalize MUST fail with "Audit worker not initialized", NOT return a partial report!
    dispatch({
      type: 'finalize',
      seq: 33,
      durationSec: 60,
    });
    expect(scope.postMessage).toHaveBeenLastCalledWith({
      type: 'error',
      seq: 33,
      message: 'Audit worker not initialized',
    });
  });
});
