// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_DIAG_ENTRIES,
  clearDiagLog,
  formatDiagReport,
  getDiagEntries,
  logDiag,
  normalizeDiagDetail,
  subscribeDiagLog,
  useDiagEntries,
} from '@/services/diagLog';

describe('diagLog — bounded diagnostic ring buffer & React store', () => {
  beforeEach(() => {
    clearDiagLog();
  });

  afterEach(() => {
    clearDiagLog();
  });

  it('normalizes Error instances, primitives, objects, circular refs, and long strings safely', () => {
    expect(normalizeDiagDetail(undefined)).toBeUndefined();
    expect(normalizeDiagDetail(null)).toBeUndefined();
    expect(normalizeDiagDetail('   ')).toBeUndefined();
    expect(normalizeDiagDetail(new Error('IPC timeout'))).toBe('IPC timeout');
    expect(normalizeDiagDetail(new TypeError('bad arg'))).toBe('TypeError: bad arg');
    expect(normalizeDiagDetail('host disconnected')).toBe('host disconnected');
    expect(normalizeDiagDetail(503)).toBe('503');
    expect(normalizeDiagDetail(false)).toBe('false');
    expect(normalizeDiagDetail({ code: 'E_PIPE' })).toBe('{"code":"E_PIPE"}');
    expect(normalizeDiagDetail({})).toBe('[object Object]');

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(normalizeDiagDetail(circular)).toContain('[Circular]');
    expect(normalizeDiagDetail(circular)).not.toBe('[object Object]');

    const longText = 'x'.repeat(300);
    const truncated = normalizeDiagDetail(longText);
    expect(truncated).toBeDefined();
    expect(truncated?.length ?? Infinity).toBeLessThanOrEqual(240);
    expect(truncated?.endsWith('…')).toBe(true);
  });

  it('records entries with monotonic IDs, caps at MAX_DIAG_ENTRIES, and preserves snapshot stability', () => {
    const empty1 = getDiagEntries();
    const empty2 = getDiagEntries();
    expect(empty1).toBe(empty2);
    expect(empty1).toHaveLength(0);

    const first = logDiag('playback', 'Failed to seek', new Error('channel closed'), 'error');
    expect(first.level).toBe('error');
    expect(first.scope).toBe('playback');
    expect(first.detail).toBe('channel closed');
    expect(first.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const snapAfterOne = getDiagEntries();
    expect(snapAfterOne).toHaveLength(1);
    expect(getDiagEntries()).toBe(snapAfterOne);

    // Push past MAX_DIAG_ENTRIES to verify FIFO eviction
    for (let i = 0; i < MAX_DIAG_ENTRIES + 15; i++) {
      logDiag('library', `Page ${i} failed`);
    }

    const fullSnap = getDiagEntries();
    expect(fullSnap).toHaveLength(MAX_DIAG_ENTRIES);
    // 1 initial entry + (MAX_DIAG_ENTRIES + 15) loop entries -> oldest 16 evicted (initial + Page 0..14)
    expect(fullSnap[0].message).toBe('Page 15 failed');
    expect(fullSnap[fullSnap.length - 1].message).toBe(`Page ${MAX_DIAG_ENTRIES + 14} failed`);
    expect(fullSnap[fullSnap.length - 1].id).toBeGreaterThan(fullSnap[0].id);
  });

  it('notifies subscribers on mutation, skips redundant clear notifications, and drives useDiagEntries()', () => {
    const spy = vi.fn();
    const unsub = subscribeDiagLog(spy);

    clearDiagLog();
    expect(spy).not.toHaveBeenCalled();

    const { result, unmount } = renderHook(() => useDiagEntries());
    expect(result.current).toHaveLength(0);

    act(() => {
      logDiag('artwork', 'IDB read failed', 'QuotaExceeded');
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.current).toHaveLength(1);
    expect(result.current[0].message).toBe('IDB read failed');

    act(() => {
      clearDiagLog();
    });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(result.current).toHaveLength(0);

    unmount();
    unsub();
    logDiag('settings', 'After unsub');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('formats clean diagnostic reports both when empty and when populated', () => {
    const emptyReport = formatDiagReport({
      version: '1.3.0',
      hostConnected: true,
      userAgent: 'WebView2/130',
    });
    expect(emptyReport).toContain('Version: 1.3.0');
    expect(emptyReport).toContain('Host: foobar2000 Connected');
    expect(emptyReport).toContain('Runtime: WebView2/130');
    expect(emptyReport).toContain('Events: 0');
    expect(emptyReport).toContain('No warnings or errors recorded in this session.');

    logDiag('audio-console', 'DSP chain refresh failed', new Error('timeout'), 'error');
    logDiag('spectral-audit', 'PNG export fallback');

    const populated = formatDiagReport({ hostConnected: false });
    expect(populated).toContain('Host: Standalone / Disconnected');
    expect(populated).toContain('Events: 2');
    expect(populated).toContain('[ERROR] [audio-console] DSP chain refresh failed — timeout');
    expect(populated).toContain('[WARN ] [spectral-audit] PNG export fallback');
  });

  // --- Ola 1B: EM-022 ---
  it('[EM-022] isolates throwing subscribers in notify() and never throws in normalizeDiagDetail on null-prototype, Symbol, or broken toString()', () => {
    const healthyBefore = vi.fn();
    const throwingSub = vi.fn(() => {
      throw new Error('subscriber crash');
    });
    const healthyAfter = vi.fn();

    const u1 = subscribeDiagLog(healthyBefore);
    const u2 = subscribeDiagLog(throwingSub);
    const u3 = subscribeDiagLog(healthyAfter);

    try {
      expect(() => logDiag('settings', 'Survives broken subscriber')).not.toThrow();
      expect(healthyBefore).toHaveBeenCalledTimes(1);
      expect(throwingSub).toHaveBeenCalledTimes(1);
      expect(healthyAfter).toHaveBeenCalledTimes(1);
    } finally {
      u1();
      u2();
      u3();
    }

    const nullProto = Object.create(null) as Record<string, unknown>;
    expect(() => normalizeDiagDetail(nullProto)).not.toThrow();
    expect(normalizeDiagDetail(nullProto)).toBe('[Unserializable error]');

    const brokenToString = {
      toString() {
        throw new TypeError('cannot stringify');
      },
    };
    expect(() => normalizeDiagDetail(brokenToString)).not.toThrow();
    expect(normalizeDiagDetail(brokenToString)).toBe('[Unserializable error]');

    const sym = Symbol('diag-sym');
    expect(() => normalizeDiagDetail(sym)).not.toThrow();
    expect(normalizeDiagDetail(sym)).toBe('Symbol(diag-sym)');
  });

  // --- Ola 1B: EM-077 ---
  it('[EM-077] preserves ApiCallError .code/.details and serializes circular objects without collapsing to [object Object]', () => {
    const apiErr = Object.assign(new Error('Height must be between 24 and 100'), {
      name: 'ApiCallError',
      code: 'INVALID_PARAMS',
      details: { method: 'window.setTitlebarHeight', height: 0 },
    });
    const detail = normalizeDiagDetail(apiErr);
    expect(detail).toBeDefined();
    expect(detail).toContain('INVALID_PARAMS');
    expect(detail).toContain('Height must be between 24 and 100');
    expect(detail).toContain('window.setTitlebarHeight');

    const circPayload: Record<string, unknown> = { code: 'E_LOOP', phase: 'sync' };
    circPayload.self = circPayload;
    const circDetail = normalizeDiagDetail(circPayload);
    expect(circDetail).toContain('E_LOOP');
    expect(circDetail).toContain('[Circular]');
    expect(circDetail).not.toBe('[object Object]');
  });

  // --- Ola 7B: uncovered branches in diagLog.ts (lines 60, 86, 100, 118) ---
  it('[Ola 7B] handles throwing toJSON, numeric Error.code, string/unserializable details, throwing Error getters, bigint, and function values', () => {
    const throwingJsonObj = {
      toJSON() {
        throw new Error('toJSON boom');
      },
      toString() {
        return 'custom-fallback';
      },
    };
    expect(normalizeDiagDetail(throwingJsonObj)).toBe('custom-fallback');

    const undefinedJsonObj = {
      toJSON() {
        return undefined;
      },
      toString() {
        return 'undefined-json-fallback';
      },
    };
    expect(normalizeDiagDetail(undefinedJsonObj)).toBe('undefined-json-fallback');

    const richPayload = { count: 9007199254740993n, tag: Symbol('meta') };
    expect(normalizeDiagDetail(richPayload)).toBe(
      '{"count":"9007199254740993","tag":"Symbol(meta)"}',
    );
    expect(normalizeDiagDetail(42n)).toBe('42');

    const numericCodeErr = Object.assign(new Error('Request failed'), {
      code: -32602,
      details: '  invalid param  ',
    });
    expect(normalizeDiagDetail(numericCodeErr)).toBe('Request failed [-32602] (invalid param)');

    const unserializableDetailsErr = Object.assign(new Error('Host fault'), {
      code: 500,
      details: throwingJsonObj,
    });
    expect(normalizeDiagDetail(unserializableDetailsErr)).toBe(
      'Host fault [500] (custom-fallback)',
    );

    const throwingGetterErr = new Error('hidden');
    Object.defineProperty(throwingGetterErr, 'code', {
      enumerable: true,
      get() {
        throw new Error('getter crash');
      },
    });
    expect(normalizeDiagDetail(throwingGetterErr)).toBe('[Unserializable error]');

    const handler = function diagCallback() {
      return 'ok';
    };
    expect(normalizeDiagDetail(handler)).toBe(handler.toString());

    const entry = logDiag('settings', 'Callback rejected', handler, 'error');
    expect(entry.detail).toBe(handler.toString());
    const stored = getDiagEntries();
    expect(stored).toHaveLength(1);
    expect(stored[0].detail).toBe(handler.toString());

    const report = formatDiagReport({ hostConnected: false });
    expect(report).toContain('Events: 1');
    expect(report).toContain(`[ERROR] [settings] Callback rejected — ${handler.toString()}`);
  });
});
