import { afterEach, describe, expect, it, vi } from 'vitest';

interface FakeRange {
  lower: string;
  upper: string;
}

function createMockIndexedDb() {
  const stores: Record<string, Map<string, unknown>> = {
    artworks: new Map(),
    palettes: new Map(),
    waveforms: new Map(),
  };

  let openMode: 'ok' | 'error' | 'blocked' = 'ok';
  let abortNextTx = false;
  let openCalls = 0;
  let closeCalls = 0;
  let activeDb: {
    onversionchange: (() => void) | null;
    onclose: (() => void) | null;
    close: () => void;
    transaction: (storeNames: string | string[], mode: string) => unknown;
  } | null = null;

  const makeStore = (name: string) => {
    const map = stores[name] ?? (stores[name] = new Map());
    return {
      get: (key: string) => {
        const req: {
          result?: unknown;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => {
          req.result = map.get(key);
          req.onsuccess?.();
        });
        return req;
      },
      getAll: () => {
        const req: {
          result?: unknown[];
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => {
          req.result = Array.from(map.values());
          req.onsuccess?.();
        });
        return req;
      },
      getAllKeys: () => {
        const req: {
          result?: string[];
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => {
          req.result = Array.from(map.keys());
          req.onsuccess?.();
        });
        return req;
      },
      put: (val: { key: string }) => {
        map.set(val.key, val);
      },
      delete: (keyOrRange: string | FakeRange) => {
        if (typeof keyOrRange === 'string') {
          map.delete(keyOrRange);
        } else {
          for (const k of Array.from(map.keys())) {
            if (k >= keyOrRange.lower && k <= keyOrRange.upper) {
              map.delete(k);
            }
          }
        }
      },
      clear: () => {
        map.clear();
      },
      openCursor: (range?: FakeRange) => {
        const req: {
          result: { key: string; value: unknown; delete: () => void; continue: () => void } | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          result: null,
          onsuccess: null,
          onerror: null,
        };
        const entries = Array.from(map.entries()).filter(([k]) =>
          range ? k >= range.lower && k <= range.upper : true,
        );
        let idx = 0;
        const step = () => {
          if (idx >= entries.length) {
            req.result = null;
            req.onsuccess?.();
            return;
          }
          const [key, value] = entries[idx++];
          req.result = {
            key,
            value,
            delete: () => {
              map.delete(key);
            },
            continue: () => {
              queueMicrotask(step);
            },
          };
          req.onsuccess?.();
        };
        queueMicrotask(step);
        return req;
      },
      count: () => {
        const req: {
          result?: number;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => {
          req.result = map.size;
          req.onsuccess?.();
        });
        return req;
      },
    };
  };

  const indexedDBMock = {
    open: vi.fn(() => {
      openCalls++;
      const req: {
        result: typeof activeDb;
        onupgradeneeded: ((e: { oldVersion: number }) => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };

      const modeSnapshot = openMode;
      queueMicrotask(() => {
        if (modeSnapshot === 'error') {
          req.onerror?.();
          return;
        }
        if (modeSnapshot === 'blocked') {
          req.onblocked?.();
          return;
        }
        activeDb = {
          onversionchange: null,
          onclose: null,
          close: () => {
            closeCalls++;
          },
          transaction: () => {
            const shouldAbort = abortNextTx;
            abortNextTx = false;
            const tx: {
              objectStore: (n: string) => ReturnType<typeof makeStore>;
              oncomplete: (() => void) | null;
              onerror: (() => void) | null;
              onabort: (() => void) | null;
            } = {
              objectStore: (n: string) => makeStore(n),
              oncomplete: null,
              onerror: null,
              onabort: null,
            };
            // Let cursor microtasks settle before completing/aborting the transaction
            setTimeout(() => {
              if (shouldAbort) {
                tx.onabort?.();
              } else {
                tx.oncomplete?.();
              }
            }, 0);
            return tx;
          },
        };
        req.result = activeDb;
        req.onsuccess?.();
      });
      return req;
    }),
  };

  const idbKeyRangeMock = {
    bound: (lower: string, upper: string): FakeRange => ({ lower, upper }),
  };

  return {
    stores,
    indexedDBMock,
    idbKeyRangeMock,
    setOpenMode: (m: 'ok' | 'error' | 'blocked') => {
      openMode = m;
    },
    abortNextTransaction: () => {
      abortNextTx = true;
    },
    getOpenCalls: () => openCalls,
    getCloseCalls: () => closeCalls,
    getActiveDb: () => activeDb,
  };
}

describe('artworkDb — IDB lifecycle, abort safety & subsong waveform invalidation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('retries openDb after onerror, onblocked, onversionchange (closing db), and onclose', async () => {
    vi.resetModules();
    const env = createMockIndexedDb();
    vi.stubGlobal('indexedDB', env.indexedDBMock);
    vi.stubGlobal('IDBKeyRange', env.idbKeyRangeMock);

    const dbMod = await import('@/services/artworkDb');

    // 1) Initial open fails with onerror -> returns null and resets cached dbPromise
    env.setOpenMode('error');
    expect(await dbMod.idbGetWaveform('rms600:a.flac')).toBeNull();
    expect(env.getOpenCalls()).toBe(1);

    // 2) Next open is blocked -> returns null and resets cached dbPromise
    env.setOpenMode('blocked');
    expect(await dbMod.idbGetWaveform('rms600:a.flac')).toBeNull();
    expect(env.getOpenCalls()).toBe(2);

    // 3) Third open succeeds -> subsequent call reuses cached connection
    env.setOpenMode('ok');
    await dbMod.idbPutWaveform('rms600:a.flac', [0.5, 0.8]);
    expect(await dbMod.idbGetWaveform('rms600:a.flac')).toEqual([0.5, 0.8]);
    expect(env.getOpenCalls()).toBe(3);

    // 4) onversionchange closes DB and forces fresh open on next call
    env.getActiveDb()?.onversionchange?.();
    expect(env.getCloseCalls()).toBe(1);
    expect(await dbMod.idbGetWaveform('rms600:a.flac')).toEqual([0.5, 0.8]);
    expect(env.getOpenCalls()).toBe(4);

    // 5) onclose resets cached dbPromise so next call reopens cleanly
    env.getActiveDb()?.onclose?.();
    expect(await dbMod.idbGetWaveform('rms600:a.flac')).toEqual([0.5, 0.8]);
    expect(env.getOpenCalls()).toBe(5);
  });

  it('resolves cleanly on tx.onabort instead of hanging forever', async () => {
    vi.resetModules();
    const env = createMockIndexedDb();
    vi.stubGlobal('indexedDB', env.indexedDBMock);
    vi.stubGlobal('IDBKeyRange', env.idbKeyRangeMock);

    const dbMod = await import('@/services/artworkDb');

    env.abortNextTransaction();
    await expect(dbMod.idbPutWaveform('rms600:aborted.flac', [0.2])).resolves.toBeUndefined();

    env.abortNextTransaction();
    await expect(dbMod.idbDeleteKeys(['aborted.flac'])).resolves.toBeUndefined();

    env.abortNextTransaction();
    await expect(dbMod.idbDeleteWaveformPrefixes(['rms600:aborted.flac'])).resolves.toBeUndefined();

    env.abortNextTransaction();
    await expect(dbMod.idbClearWaveforms()).resolves.toBeUndefined();

    env.abortNextTransaction();
    await expect(dbMod.idbClearAll(true)).resolves.toBeUndefined();
  });

  it('deletes exact and |subsong:N waveform entries in idbDeleteKeys and idbDeleteWaveformPrefixes', async () => {
    vi.resetModules();
    const env = createMockIndexedDb();
    vi.stubGlobal('indexedDB', env.indexedDBMock);
    vi.stubGlobal('IDBKeyRange', env.idbKeyRangeMock);

    const dbMod = await import('@/services/artworkDb');

    const cuePath = 'c:\\music\\album.cue';
    const otherPath = 'c:\\music\\other.flac';
    await dbMod.idbPutWaveform(`rms600:${cuePath}`, [0.1, 0.2]);
    await dbMod.idbPutWaveform(`rms600:${cuePath}|subsong:1`, [0.3, 0.4]);
    await dbMod.idbPutWaveform(`rms600:${cuePath}|subsong:2`, [0.5, 0.6]);
    await dbMod.idbPutWaveform(`rms600:${otherPath}`, [0.9, 0.9]);

    await dbMod.idbDeleteWaveformPrefixes([`rms600:${cuePath}`]);

    expect(await dbMod.idbGetWaveform(`rms600:${cuePath}`)).toBeNull();
    expect(await dbMod.idbGetWaveform(`rms600:${cuePath}|subsong:1`)).toBeNull();
    expect(await dbMod.idbGetWaveform(`rms600:${cuePath}|subsong:2`)).toBeNull();
    expect(await dbMod.idbGetWaveform(`rms600:${otherPath}`)).toEqual([0.9, 0.9]);

    // Also verify idbDeleteKeys clears subsong waveform entries along with artwork/palette
    const key2 = 'c:\\music\\multi.flac';
    await dbMod.idbPutWaveform(`rms600:${key2}`, [0.1]);
    await dbMod.idbPutWaveform(`rms600:${key2}|subsong:2`, [0.2]);
    await dbMod.idbDeleteKeys([key2]);
    expect(await dbMod.idbGetWaveform(`rms600:${key2}`)).toBeNull();
    expect(await dbMod.idbGetWaveform(`rms600:${key2}|subsong:2`)).toBeNull();

    // idbClearWaveforms wipes remaining waveform entries without throwing
    await dbMod.idbClearWaveforms();
    expect(await dbMod.idbGetWaveform(`rms600:${otherPath}`)).toBeNull();
  });
});
