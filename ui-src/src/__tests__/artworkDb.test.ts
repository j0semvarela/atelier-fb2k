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

  let openMode: 'ok' | 'error' | 'blocked' | 'blocked-then-late-ok' = 'ok';
  let upgradeFromVersion: number | null = null;
  let abortNextTx = false;
  let nextPutError: Error | null = null;
  let openCalls = 0;
  let closeCalls = 0;
  const transactionCalls: Array<{ storeNames: string | string[]; mode: string }> = [];
  let activeDb: {
    objectStoreNames: { contains: (n: string) => boolean };
    createObjectStore: (n: string, opts?: unknown) => void;
    onversionchange: (() => void) | null;
    onclose: (() => void) | null;
    close: () => void;
    transaction: (storeNames: string | string[], mode: string) => unknown;
  } | null = null;

  const createdObjectStores = new Set<string>();

  const makeStore = (name: string, tx: { error: Error | null; onabort: (() => void) | null }) => {
    const map = stores[name] ?? (stores[name] = new Map());
    return {
      get: (key: string) => {
        const req: {
          result?: unknown;
          error: Error | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          error: null,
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
          error: Error | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          error: null,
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
          error: Error | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          error: null,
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
        if (nextPutError) {
          const err = nextPutError;
          nextPutError = null;
          tx.error = err;
          throw err;
        }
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
          error: Error | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          result: null,
          error: null,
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
          error: Error | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          error: null,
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
        error: Error | null;
        transaction: { objectStore: (n: string) => ReturnType<typeof makeStore> } | null;
        onupgradeneeded: ((e: { oldVersion: number }) => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: null,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };

      const modeSnapshot = openMode;
      const oldVer = upgradeFromVersion;
      upgradeFromVersion = null;

      queueMicrotask(() => {
        if (modeSnapshot === 'error') {
          req.error = new Error('open failed');
          req.onerror?.();
          return;
        }
        if (modeSnapshot === 'blocked') {
          req.onblocked?.();
          return;
        }
        activeDb = {
          objectStoreNames: { contains: (n: string) => createdObjectStores.has(n) },
          createObjectStore: (n: string) => {
            createdObjectStores.add(n);
            if (!stores[n]) stores[n] = new Map();
          },
          onversionchange: null,
          onclose: null,
          close: () => {
            closeCalls++;
          },
          transaction: (storeNames: string | string[], mode: string) => {
            transactionCalls.push({ storeNames, mode });
            const shouldAbort = abortNextTx;
            abortNextTx = false;
            const tx: {
              error: Error | null;
              objectStore: (n: string) => ReturnType<typeof makeStore>;
              oncomplete: (() => void) | null;
              onerror: (() => void) | null;
              onabort: (() => void) | null;
            } = {
              error: null,
              objectStore: (n: string) => makeStore(n, tx),
              oncomplete: null,
              onerror: null,
              onabort: null,
            };
            // Deterministic microtask drain (TM-029: no setTimeout(..., 0))
            const flush = (remaining: number) => {
              if (remaining > 0) {
                queueMicrotask(() => flush(remaining - 1));
                return;
              }
              if (shouldAbort) {
                tx.error = tx.error ?? new Error('tx aborted');
                tx.onabort?.();
              } else {
                tx.oncomplete?.();
              }
            };
            queueMicrotask(() => flush(10));
            return tx;
          },
        };
        req.result = activeDb;
        if (modeSnapshot === 'blocked-then-late-ok') {
          req.onblocked?.();
          queueMicrotask(() => req.onsuccess?.());
          return;
        }
        if (oldVer !== null) {
          createdObjectStores.add('artworks');
          createdObjectStores.add('palettes');
          createdObjectStores.add('waveforms');
          const fakeTx = { error: null, onabort: null };
          req.transaction = { objectStore: (n: string) => makeStore(n, fakeTx) };
          req.onupgradeneeded?.({ oldVersion: oldVer });
        }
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
    setOpenMode: (m: 'ok' | 'error' | 'blocked' | 'blocked-then-late-ok') => {
      openMode = m;
    },
    setUpgradeFromVersion: (v: number) => {
      upgradeFromVersion = v;
    },
    abortNextTransaction: () => {
      abortNextTx = true;
    },
    failNextPutWithQuota: () => {
      const err = new Error('Storage quota exceeded');
      err.name = 'QuotaExceededError';
      nextPutError = err;
    },
    getOpenCalls: () => openCalls,
    getCloseCalls: () => closeCalls,
    getTransactionCalls: () => transactionCalls,
    clearTransactionCalls: () => {
      transactionCalls.length = 0;
    },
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
    const diagMod = await import('@/services/diagLog');
    diagMod.clearDiagLog();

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
    const diagMod = await import('@/services/diagLog');
    diagMod.clearDiagLog();

    env.abortNextTransaction();
    await expect(dbMod.idbPutWaveform('rms600:aborted.flac', [0.2])).resolves.toBe(false);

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
    const diagMod = await import('@/services/diagLog');
    diagMod.clearDiagLog();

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

  it('[EM-029, EM-038, TM-029] covers artwork/palette/prune exports, QuotaExceededError logging, v2->v4 migration, atomic prune & late onsuccess close', async () => {
    vi.resetModules();
    const env = createMockIndexedDb();
    vi.stubGlobal('indexedDB', env.indexedDBMock);
    vi.stubGlobal('IDBKeyRange', env.idbKeyRangeMock);

    // Pre-populate legacy entries before v2 -> v4 migration
    env.stores.artworks.set('legacy-art', { key: 'legacy-art', blob: new Blob(['old']), ts: 1 });
    env.stores.palettes.set('legacy-pal', {
      key: 'legacy-pal',
      palette: {
        accent: '#fa2d48',
        accentBright: '#ff4f67',
        accentRgb: '250, 45, 72',
        canvasTop: '#242428',
        canvasMid: '#1a1a1e',
        canvasBottom: '#121215',
        glow1: 'rgba(1,1,1,0.1)',
        glow2: 'rgba(1,1,1,0.1)',
        glow3: 'rgba(1,1,1,0.1)',
        surfaceTint: 'rgba(1,1,1,0.1)',
      },
      ts: 1,
    });
    env.stores.waveforms.set('rms600:legacy', { key: 'rms600:legacy', peaks: [0.4], ts: 1 });
    env.setUpgradeFromVersion(2);

    const dbMod = await import('@/services/artworkDb');
    const diagMod = await import('@/services/diagLog');
    diagMod.clearDiagLog();
    // 1) v2 -> v4 migration clears artworks & palettes while preserving waveforms
    expect(await dbMod.idbGetArtworkKeys()).toEqual(new Set());
    expect((await dbMod.idbGetAllPalettes()).size).toBe(0);
    expect(await dbMod.idbGetWaveform('rms600:legacy')).toEqual([0.4]);

    // 2) Put & get artwork blobs and palettes return true on completion
    const artBlob = new Blob(['jpeg-bytes'], { type: 'image/jpeg' });
    expect(await dbMod.idbPutArtworkBlob('art-1', artBlob)).toBe(true);
    expect(await dbMod.idbGetArtworkBlob('art-1')).toBe(artBlob);
    expect(await dbMod.idbGetArtworkKeys()).toEqual(new Set(['art-1']));

    const pal = {
      accent: '#ff8080',
      accentBright: '#ffb0b0',
      accentRgb: '255, 128, 128',
      canvasTop: '#242428',
      canvasMid: '#1a1a1e',
      canvasBottom: '#121215',
      glow1: 'rgba(1,1,1,0.1)',
      glow2: 'rgba(1,1,1,0.1)',
      glow3: 'rgba(1,1,1,0.1)',
      surfaceTint: 'rgba(1,1,1,0.1)',
    };
    expect(await dbMod.idbPutPalette('pal-1', pal)).toBe(true);
    expect((await dbMod.idbGetAllPalettes()).get('pal-1')).toEqual(pal);

    // 3) QuotaExceededError returns false and logs exact diagLog entry
    diagMod.clearDiagLog();
    env.failNextPutWithQuota();
    expect(await dbMod.idbPutArtworkBlob('art-quota', new Blob(['x']))).toBe(false);
    expect(diagMod.getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'artwork',
          level: 'warn',
          detail: expect.stringMatching(/QuotaExceededError/),
        }),
      ]),
    );

    // 4) Atomic prune runs in ONE readwrite transaction per store (not 3 transactions)
    env.stores.artworks.set('art-old', { key: 'art-old', blob: new Blob(['1']), ts: 10 });
    env.stores.artworks.set('art-mid', { key: 'art-mid', blob: new Blob(['2']), ts: 20 });
    env.stores.artworks.set('art-new', { key: 'art-new', blob: new Blob(['3']), ts: 30 });
    env.stores.artworks.delete('art-1');
    env.clearTransactionCalls();

    const { evictedArtworks } = await dbMod.idbPruneOldEntries({
      maxArtworks: 2,
      maxPalettes: 10,
      maxWaveforms: 10,
    });
    expect(evictedArtworks).toEqual(['art-old']);
    const artworkTxs = env.getTransactionCalls().filter((t) => t.storeNames === 'artworks');
    expect(artworkTxs).toHaveLength(1);
    expect(artworkTxs[0].mode).toBe('readwrite');

    // 5) Late req.onsuccess after req.onblocked must call db.close()
    vi.resetModules();
    const env2 = createMockIndexedDb();
    vi.stubGlobal('indexedDB', env2.indexedDBMock);
    vi.stubGlobal('IDBKeyRange', env2.idbKeyRangeMock);
    env2.setOpenMode('blocked-then-late-ok');
    const dbMod2 = await import('@/services/artworkDb');
    expect(await dbMod2.idbGetArtworkKeys()).toEqual(new Set());
    await Promise.resolve();
    await Promise.resolve();
    expect(env2.getCloseCalls()).toBe(1);
  });
});
