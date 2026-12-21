import type { DynamicPalette } from '@/types/models';
import { logDiag } from '@/services/diagLog';

const DB_NAME = 'atelier-cache-v1';
const DB_VERSION = 4;
const STORE_ARTWORK = 'artworks';
const STORE_PALETTES = 'palettes';
const STORE_WAVEFORMS = 'waveforms';

interface ArtworkRecord {
  key: string;
  blob: Blob;
  ts: number;
}

interface PaletteRecord {
  key: string;
  palette: DynamicPalette;
  ts?: number;
}

interface WaveformRecord {
  key: string;
  peaks: number[];
  ts: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  let thisPromise: Promise<IDBDatabase | null> | null = null;
  let failedSync = false;
  const resetIfCurrent = () => {
    if (dbPromise === thisPromise) {
      dbPromise = null;
    }
  };

  thisPromise = new Promise((resolve) => {
    let settled = false;
    const settle = (value: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      if (!value) {
        failedSync = true;
        resetIfCurrent();
      }
      resolve(value);
    };

    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_ARTWORK)) {
          db.createObjectStore(STORE_ARTWORK, { keyPath: 'key' });
        } else if (event.oldVersion > 0 && event.oldVersion < 4) {
          // One-time upgrade: flush legacy 480px covers so crisp 720px artwork populates cleanly
          // while preserving 100% of cached palettes and waveforms.
          req.transaction?.objectStore(STORE_ARTWORK).clear();
        }
        if (!db.objectStoreNames.contains(STORE_PALETTES)) {
          db.createObjectStore(STORE_PALETTES, { keyPath: 'key' });
        } else if (event.oldVersion > 0 && event.oldVersion < 3) {
          // One-time heal: clear any palette entries poisoned by the pre-fix stale-URL race
          // while preserving 100% of cached album covers and waveforms on disk.
          req.transaction?.objectStore(STORE_PALETTES).clear();
        }
        if (!db.objectStoreNames.contains(STORE_WAVEFORMS)) {
          db.createObjectStore(STORE_WAVEFORMS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) {
          try {
            db.close();
          } catch (err) {
            logDiag('artwork', 'Failed to close late IndexedDB connection', err);
          }
          return;
        }
        db.onversionchange = () => {
          resetIfCurrent();
          try {
            db.close();
          } catch (err) {
            logDiag('artwork', 'Failed to close IndexedDB on versionchange', err);
          }
        };
        db.onclose = () => {
          resetIfCurrent();
        };
        settle(db);
      };
      req.onerror = () => {
        logDiag('artwork', 'Failed to open IndexedDB cache', req.error);
        settle(null);
      };
      req.onblocked = () => {
        logDiag('artwork', 'IndexedDB open request blocked', req.error);
        settle(null);
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB open threw synchronously', err);
      settle(null);
    }
  });

  if (!failedSync) {
    dbPromise = thisPromise;
  }

  return thisPromise;
}

function deleteWaveformPrefixFromStore(waveStore: IDBObjectStore, exactKey: string): void {
  waveStore.delete(exactKey);
  const subPrefix = `${exactKey}|subsong:`;
  if (typeof IDBKeyRange !== 'undefined' && typeof IDBKeyRange.bound === 'function') {
    const range = IDBKeyRange.bound(subPrefix, `${subPrefix}\uffff`, false, false);
    if (typeof waveStore.openCursor === 'function') {
      const req = waveStore.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
    } else {
      waveStore.delete(range);
    }
  } else if (typeof waveStore.openCursor === 'function') {
    const req = waveStore.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        if (String(cursor.key).startsWith(subPrefix)) {
          cursor.delete();
        }
        cursor.continue();
      }
    };
  }
}

export async function idbGetArtworkKeys(): Promise<Set<string>> {
  const db = await openDb();
  if (!db) return new Set();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_ARTWORK, 'readonly');
      const req = tx.objectStore(STORE_ARTWORK).getAllKeys();
      req.onsuccess = () => {
        const keys = Array.isArray(req.result) ? req.result.map(String) : [];
        resolve(new Set(keys));
      };
      req.onerror = () => {
        logDiag('artwork', 'IndexedDB getAllKeys failed', req.error);
        resolve(new Set());
      };
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB getAllKeys transaction failed', tx.error);
        resolve(new Set());
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB getAllKeys transaction aborted', tx.error);
        resolve(new Set());
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB getAllKeys threw', err);
      resolve(new Set());
    }
  });
}

export async function idbGetArtworkBlob(key: string): Promise<Blob | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_ARTWORK, 'readonly');
      const req = tx.objectStore(STORE_ARTWORK).get(key);
      req.onsuccess = () => {
        const rec = req.result as ArtworkRecord | undefined;
        resolve(rec?.blob instanceof Blob ? rec.blob : null);
      };
      req.onerror = () => {
        logDiag('artwork', 'IndexedDB artwork read failed', req.error);
        resolve(null);
      };
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB artwork read transaction failed', tx.error);
        resolve(null);
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB artwork read transaction aborted', tx.error);
        resolve(null);
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB artwork read threw', err);
      resolve(null);
    }
  });
}

export async function idbPutArtworkBlob(key: string, blob: Blob): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const tx = db.transaction(STORE_ARTWORK, 'readwrite');
      tx.objectStore(STORE_ARTWORK).put({ key, blob, ts: Date.now() } satisfies ArtworkRecord);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB artwork write failed', tx.error);
        finish(false);
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB artwork write aborted', tx.error);
        finish(false);
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB artwork write threw', err);
      finish(false);
    }
  });
}

export async function idbGetAllPalettes(): Promise<Map<string, DynamicPalette>> {
  const db = await openDb();
  if (!db) return new Map();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PALETTES, 'readonly');
      const req = tx.objectStore(STORE_PALETTES).getAll();
      req.onsuccess = () => {
        const map = new Map<string, DynamicPalette>();
        const rows = (req.result as PaletteRecord[] | undefined) || [];
        for (let i = 0; i < rows.length; i++) {
          if (rows[i]?.key && rows[i]?.palette) {
            map.set(rows[i].key, rows[i].palette);
          }
        }
        resolve(map);
      };
      req.onerror = () => {
        logDiag('artwork', 'IndexedDB palette read failed', req.error);
        resolve(new Map());
      };
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB palette read transaction failed', tx.error);
        resolve(new Map());
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB palette read transaction aborted', tx.error);
        resolve(new Map());
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB palette read threw', err);
      resolve(new Map());
    }
  });
}

export async function idbPutPalette(key: string, palette: DynamicPalette): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const tx = db.transaction(STORE_PALETTES, 'readwrite');
      tx.objectStore(STORE_PALETTES).put({ key, palette, ts: Date.now() } satisfies PaletteRecord);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB palette write failed', tx.error);
        finish(false);
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB palette write aborted', tx.error);
        finish(false);
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB palette write threw', err);
      finish(false);
    }
  });
}

export async function idbGetWaveform(key: string): Promise<number[] | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_WAVEFORMS, 'readonly');
      const req = tx.objectStore(STORE_WAVEFORMS).get(key);
      req.onsuccess = () => {
        const rec = req.result as WaveformRecord | undefined;
        resolve(Array.isArray(rec?.peaks) && rec.peaks.length > 0 ? rec.peaks : null);
      };
      req.onerror = () => {
        logDiag('artwork', 'IndexedDB waveform read failed', req.error);
        resolve(null);
      };
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB waveform read transaction failed', tx.error);
        resolve(null);
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB waveform read transaction aborted', tx.error);
        resolve(null);
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB waveform read threw', err);
      resolve(null);
    }
  });
}

export async function idbPutWaveform(key: string, peaks: number[]): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const tx = db.transaction(STORE_WAVEFORMS, 'readwrite');
      tx.objectStore(STORE_WAVEFORMS).put({ key, peaks, ts: Date.now() } satisfies WaveformRecord);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB waveform write failed', tx.error);
        finish(false);
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB waveform write aborted', tx.error);
        finish(false);
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB waveform write threw', err);
      finish(false);
    }
  });
}

export async function idbDeleteWaveformPrefixes(prefixes: string[]): Promise<void> {
  if (prefixes.length === 0) return;
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_WAVEFORMS, 'readwrite');
      const waveStore = tx.objectStore(STORE_WAVEFORMS);
      for (let i = 0; i < prefixes.length; i++) {
        const prefix = prefixes[i];
        if (!prefix) continue;
        deleteWaveformPrefixFromStore(waveStore, prefix);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB waveform prefix delete failed', tx.error);
        resolve();
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB waveform prefix delete aborted', tx.error);
        resolve();
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB waveform prefix delete threw', err);
      resolve();
    }
  });
}

export async function idbClearWaveforms(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_WAVEFORMS, 'readwrite');
      tx.objectStore(STORE_WAVEFORMS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB waveform clear failed', tx.error);
        resolve();
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB waveform clear aborted', tx.error);
        resolve();
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB waveform clear threw', err);
      resolve();
    }
  });
}

export async function idbDeleteKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_ARTWORK, STORE_PALETTES, STORE_WAVEFORMS], 'readwrite');
      const artStore = tx.objectStore(STORE_ARTWORK);
      const palStore = tx.objectStore(STORE_PALETTES);
      const waveStore = tx.objectStore(STORE_WAVEFORMS);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        artStore.delete(k);
        palStore.delete(k);
        deleteWaveformPrefixFromStore(waveStore, `rms600:${k}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB delete keys failed', tx.error);
        resolve();
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB delete keys aborted', tx.error);
        resolve();
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB delete keys threw', err);
      resolve();
    }
  });
}

async function pruneStoreByTimestamp(
  db: IDBDatabase,
  storeName: string,
  maxEntries: number,
): Promise<string[]> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (keys: string[]) => {
      if (settled) return;
      settled = true;
      resolve(keys);
    };
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      let victimKeys: string[] = [];

      const countReq = store.count();
      countReq.onsuccess = () => {
        const total = countReq.result || 0;
        if (total <= maxEntries) return;
        const toRemove = total - maxEntries;
        const rows: Array<{ key: string; ts: number }> = [];
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            const val = cursor.value as { key?: string; ts?: number };
            rows.push({ key: String(cursor.key), ts: typeof val?.ts === 'number' ? val.ts : 0 });
            cursor.continue();
          } else {
            rows.sort((a, b) => a.ts - b.ts);
            const victims = rows.slice(0, toRemove).map((r) => r.key);
            for (let i = 0; i < victims.length; i++) {
              store.delete(victims[i]);
            }
            victimKeys = victims;
          }
        };
        cursorReq.onerror = () => {
          logDiag('artwork', `IndexedDB prune cursor failed on ${storeName}`, cursorReq.error);
          finish([]);
        };
      };
      countReq.onerror = () => {
        logDiag('artwork', `IndexedDB prune count failed on ${storeName}`, countReq.error);
        finish([]);
      };
      tx.oncomplete = () => finish(victimKeys);
      tx.onerror = () => {
        logDiag('artwork', `IndexedDB prune failed on ${storeName}`, tx.error);
        finish([]);
      };
      tx.onabort = () => {
        logDiag('artwork', `IndexedDB prune aborted on ${storeName}`, tx.error);
        finish([]);
      };
    } catch (err) {
      logDiag('artwork', `IndexedDB prune threw on ${storeName}`, err);
      finish([]);
    }
  });
}

export async function idbPruneOldEntries(limits?: {
  maxArtworks?: number;
  maxPalettes?: number;
  maxWaveforms?: number;
}): Promise<{ evictedArtworks: string[] }> {
  const db = await openDb();
  if (!db) return { evictedArtworks: [] };
  const maxArtworks = limits?.maxArtworks ?? 1500;
  const maxPalettes = limits?.maxPalettes ?? 1500;
  const maxWaveforms = limits?.maxWaveforms ?? 600;

  const [evictedArtworks] = await Promise.all([
    pruneStoreByTimestamp(db, STORE_ARTWORK, maxArtworks),
    pruneStoreByTimestamp(db, STORE_PALETTES, maxPalettes),
    pruneStoreByTimestamp(db, STORE_WAVEFORMS, maxWaveforms),
  ]);
  return { evictedArtworks };
}

export async function idbClearAll(includeWaveforms = true): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const stores = includeWaveforms
        ? [STORE_ARTWORK, STORE_PALETTES, STORE_WAVEFORMS]
        : [STORE_ARTWORK, STORE_PALETTES];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(STORE_ARTWORK).clear();
      tx.objectStore(STORE_PALETTES).clear();
      if (includeWaveforms) {
        tx.objectStore(STORE_WAVEFORMS).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        logDiag('artwork', 'IndexedDB clear all failed', tx.error);
        resolve();
      };
      tx.onabort = () => {
        logDiag('artwork', 'IndexedDB clear all aborted', tx.error);
        resolve();
      };
    } catch (err) {
      logDiag('artwork', 'IndexedDB clear all threw', err);
      resolve();
    }
  });
}
