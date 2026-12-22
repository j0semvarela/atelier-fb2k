import fb from 'foo-webview-sdk';
import {
  idbClearAll,
  idbDeleteKeys,
  idbGetArtworkBlob,
  idbGetArtworkKeys,
  idbPruneOldEntries,
  idbPutArtworkBlob,
} from '@/services/artworkDb';
import { logDiag } from '@/services/diagLog';
import { clearAmbientThumbCache, invalidateAmbientThumb } from '@/utils/ambientThumb';

type ArtworkListener = (url: string | null) => void;

/**
 * Single canonical resolution shared across Sidebar, Library Grid, Album Page,
 * Playlists, and Queue Popover. 720px delivers crisp 2x Retina detail for cards
 * and heroes while staying compact (~70–130 KB) and ~1ms to load from IndexedDB.
 */
export const CANONICAL_COVER_SIZE = 720;
export const NOW_PLAYING_COVER_SIZE = 1400;

const BATCH_DELAY_MS = 22;
const BATCH_CHUNK_SIZE = 24;
const MAX_MEM_ENTRIES = 600;
const MAX_HIRES_MEM_ENTRIES = 20;
const MAX_CONCURRENT_BLOB_FETCHES = 6;
const MAX_DELIVERIES_PER_FRAME = 4;
const PREWARM_CHUNK_SIZE = 10;
const PREWARM_INTERVAL_MS = 320;
const MAX_PREWARM_PER_SESSION = 180;

export interface HighResArtworkResult {
  url: string | null;
  isHiRes: boolean;
}

interface PendingRequest {
  path: string;
  key: string;
  listeners: Set<ArtworkListener>;
}

interface DeliverySubscription {
  isActive: () => boolean;
  queued: Set<QueuedDelivery>;
}

interface QueuedDelivery {
  deliver: ArtworkListener;
  url: string | null;
  subscription: DeliverySubscription | undefined;
  release: () => void;
  settled: boolean;
}

export function normalizeArtworkKey(path: string): string {
  return path
    .trim()
    .replace(/^file:\/\/\/?(?=[a-zA-Z]:)/i, '')
    .replace(/\//g, '\\')
    .toLowerCase();
}

type FetchBlobResult = { kind: 'ok'; blob: Blob } | { kind: 'missing' } | { kind: 'error' };

async function fetchUrlAsBlob(url: string): Promise<FetchBlobResult> {
  // Fast path: direct CORS fetch of the host-served image bytes (zero re-encoding!)
  try {
    const resp = await fetch(url, { mode: 'cors' });
    if (resp.ok) {
      if (resp.status === 204) return { kind: 'missing' };
      const blob = await resp.blob();
      if (blob.size >= 4_500_000) {
        logDiag(
          'artwork',
          'Artwork blob exceeded maximum size limit',
          `${blob.size} bytes for ${url}`,
        );
        return { kind: 'error' };
      }
      if (blob.size > 0) return { kind: 'ok', blob };
      logDiag('artwork', 'Artwork fetch returned empty body', url);
      return { kind: 'error' };
    }
    if (resp.status === 404) {
      return { kind: 'missing' };
    }
    logDiag('artwork', `Artwork fetch returned HTTP ${resp.status}`, url);
    return { kind: 'error' };
  } catch (err) {
    // Fallback to offscreen canvas encode below (e.g., CORS restriction)
    logDiag('artwork', 'Artwork fetch failed; attempting canvas fallback', err);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || CANONICAL_COVER_SIZE;
        const natH = img.naturalHeight || CANONICAL_COVER_SIZE;
        const scale = Math.min(1, CANONICAL_COVER_SIZE / Math.max(natW, natH));
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve({ kind: 'error' });
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob(
          (blob) => resolve(blob && blob.size > 0 ? { kind: 'ok', blob } : { kind: 'error' }),
          'image/webp',
          0.92,
        );
      } catch (err) {
        logDiag('artwork', 'Artwork canvas fallback failed', err);
        resolve({ kind: 'error' });
      }
    };
    img.onerror = () => resolve({ kind: 'error' });
    img.src = url;
  });
}

class ArtworkCacheService {
  // Ref-counted LRU session memory map: canonicalKey -> objectUrl (or hostUrl fallback) | null
  private memCache = new Map<string, string | null>();
  private hiResCache = new Map<string, string>();
  private refCounts = new Map<string, number>();
  private urlRefCounts = new Map<string, number>();
  private objectUrls = new Set<string>();
  private blobByUrl = new Map<string, Blob>();
  private deferredRevocations = new Map<string, string>();
  private deferredUrlPinCounts = new Map<string, number>();
  private deferredUrlRevocations = new Set<string>();
  private pendingRevokeUrls = new Set<string>();
  private revokeScheduled = false;
  private evictScheduled = false;
  private cleanupIdleId: number | null = null;
  private cleanupTimerId: number | null = null;
  private deliveryQueue: QueuedDelivery[] = [];
  private deliverySubscriptions = new WeakMap<ArtworkListener, DeliverySubscription>();
  private deliveryRafId: number | null = null;
  private deliveryTimerId: number | null = null;
  private decodedUrls = new Set<string>();

  // Album track-path alias map so every track of a known album hits the same cached cover at 0ms
  private aliasToCanonicalKey = new Map<string, string>();
  private canonicalPathByKey = new Map<string, string>();

  // IndexedDB readiness & known persisted keys (initialized lazily on first access)
  private idbReadyPromise: Promise<void> | null = null;
  private persistedKeys = new Set<string>();
  private idbReadInFlight = new Map<string, Promise<string | null>>();
  private blobFetchInFlight = new Map<string, Promise<string | null>>();
  private keyInvalidationEpoch = new Map<string, number>();
  private pruneScheduled = false;
  private pruneTimer: number | null = null;

  // Pending & in-flight host IPC fetches
  private pending = new Map<string, PendingRequest>();
  private inFlightRequests = new Map<string, PendingRequest>();
  private flushTimer: number | null = null;
  private prewarmTimer: number | null = null;
  private generation = 0;

  private getKeyEpoch(key: string): number {
    return this.keyInvalidationEpoch.get(key) ?? 0;
  }

  private ensureIdbReady(): Promise<void> {
    if (this.idbReadyPromise) {
      if (!this.pruneScheduled) this.scheduleIdbPruneOnce();
      return this.idbReadyPromise;
    }
    const gen = this.generation;
    this.idbReadyPromise = idbGetArtworkKeys()
      .then((keys) => {
        if (gen === this.generation) {
          this.persistedKeys = keys;
        }
        this.scheduleIdbPruneOnce();
      })
      .catch((err) => {
        logDiag('artwork', 'Failed to read persisted artwork keys from IndexedDB', err);
        this.persistedKeys = new Set();
      });
    return this.idbReadyPromise;
  }

  private scheduleIdbPruneOnce(): void {
    if (this.pruneScheduled || typeof window === 'undefined') return;
    this.pruneScheduled = true;
    this.pruneTimer = window.setTimeout(() => {
      this.pruneTimer = null;
      const gen = this.generation;
      void idbPruneOldEntries().then(({ evictedArtworks }) => {
        if (gen !== this.generation) return;
        for (let i = 0; i < evictedArtworks.length; i++) {
          this.persistedKeys.delete(evictedArtworks[i]);
        }
      });
    }, 9000);
  }

  private touchLru(key: string, value: string | null): void {
    const prevUrl = this.memCache.get(key);
    if (this.memCache.has(key)) {
      this.memCache.delete(key);
    }
    this.memCache.set(key, value);
    if (prevUrl && prevUrl !== value) {
      this.decodedUrls.delete(prevUrl);
      this.revokeOrDefer(key, prevUrl);
    }
    this.evictIfNeeded(key);
  }

  private evictIfNeeded(protectedKey?: string): void {
    if (this.memCache.size <= MAX_MEM_ENTRIES) return;
    for (const [key, url] of this.memCache.entries()) {
      if (this.memCache.size <= MAX_MEM_ENTRIES) break;
      if (key === protectedKey) continue;
      if ((this.refCounts.get(key) ?? 0) > 0) continue;
      if (url && (this.urlRefCounts.get(url) ?? 0) > 0) continue;
      this.memCache.delete(key);
      if (url) {
        this.decodedUrls.delete(url);
        this.revokeOrDefer(key, url);
      }
    }
  }

  registerAlbumAliases(
    albums: ReadonlyArray<{
      title: string;
      coverTrackPath: string;
      tracks: ReadonlyArray<{ path: string }>;
    }>,
  ): void {
    const nextAliases = new Map<string, string>();
    const nextPaths = new Map<string, string>();
    for (let i = 0; i < albums.length; i++) {
      const album = albums[i];
      if (!album.coverTrackPath || album.tracks.length <= 1) continue;
      const titleLower = (album.title || '').trim().toLowerCase();
      if (!titleLower || titleLower === 'unknown album') continue;

      const canonKey = normalizeArtworkKey(album.coverTrackPath);
      nextPaths.set(canonKey, album.coverTrackPath);
      for (let j = 0; j < album.tracks.length; j++) {
        const tp = album.tracks[j]?.path;
        if (!tp) continue;
        nextAliases.set(normalizeArtworkKey(tp), canonKey);
      }
    }
    this.aliasToCanonicalKey = nextAliases;
    this.canonicalPathByKey = nextPaths;
  }

  resolveCanonicalKey(path: string): string {
    const norm = normalizeArtworkKey(path);
    return this.aliasToCanonicalKey.get(norm) ?? norm;
  }

  private resolveCanonicalPath(path: string): string {
    const canonKey = this.resolveCanonicalKey(path);
    return this.canonicalPathByKey.get(canonKey) ?? path;
  }

  private touchHiResLru(key: string, url: string): void {
    const prevUrl = this.hiResCache.get(key);
    if (this.hiResCache.has(key)) {
      this.hiResCache.delete(key);
    }
    this.hiResCache.set(key, url);
    if (prevUrl && prevUrl !== url) {
      this.decodedUrls.delete(prevUrl);
      this.revokeOrDefer(key, prevUrl);
    }
    while (this.hiResCache.size > MAX_HIRES_MEM_ENTRIES) {
      const oldestKey = this.hiResCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldUrl = this.hiResCache.get(oldestKey);
      this.hiResCache.delete(oldestKey);
      if (oldUrl) {
        this.decodedUrls.delete(oldUrl);
        this.revokeOrDefer(oldestKey, oldUrl);
      }
    }
  }

  getCachedHighRes(trackPath: string | undefined): string | undefined {
    if (!trackPath) return undefined;
    const key = this.resolveCanonicalKey(trackPath);
    const hit = this.hiResCache.get(key);
    if (!hit) return undefined;
    this.hiResCache.delete(key);
    this.hiResCache.set(key, hit);
    return hit;
  }

  /**
   * Retains the artwork entry currently mapped to `path` and returns an idempotent disposer
   * pinned to the exact canonical key that was incremented, so later `registerAlbumAliases()`
   * updates can never leak `refCounts`.
   */
  retain(path: string | undefined): () => void {
    if (!path) return () => {};
    const key = this.resolveCanonicalKey(path);
    this.refCounts.set(key, (this.refCounts.get(key) ?? 0) + 1);
    if (this.memCache.has(key)) {
      const val = this.memCache.get(key) ?? null;
      this.memCache.delete(key);
      this.memCache.set(key, val);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.releaseKey(key);
    };
  }

  /**
   * Retains a specific rendered artwork URL (e.g. a crossfade `.cover-art-prev` frame
   * in either `path` or `src` mode) so it cannot be revoked while still mounted in DOM.
   */
  retainUrl(url: string | null | undefined): () => void {
    if (!url) return () => {};
    this.urlRefCounts.set(url, (this.urlRefCounts.get(url) ?? 0) + 1);
    if (this.pendingRevokeUrls.delete(url) && this.objectUrls.has(url)) {
      this.deferredUrlRevocations.add(url);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.releaseUrl(url);
    };
  }

  private releaseUrl(url: string): void {
    const next = (this.urlRefCounts.get(url) ?? 0) - 1;
    if (next <= 0) {
      this.urlRefCounts.delete(url);
      const needsRevoke = this.deferredUrlRevocations.delete(url);
      if (needsRevoke && this.objectUrls.has(url)) {
        this.pendingRevokeUrls.add(url);
        this.scheduleDeferredCleanup(this.memCache.size > MAX_MEM_ENTRIES);
      } else if (this.memCache.size > MAX_MEM_ENTRIES) {
        this.scheduleDeferredCleanup(true);
      }
    } else {
      this.urlRefCounts.set(url, next);
    }
  }

  private releaseKey(key: string): void {
    const next = (this.refCounts.get(key) ?? 0) - 1;
    if (next <= 0) {
      this.refCounts.delete(key);
      this.flushDeferredRevocations(key);
      if (this.memCache.size > MAX_MEM_ENTRIES) {
        this.scheduleDeferredCleanup(true);
      }
    } else {
      this.refCounts.set(key, next);
    }
  }

  private decrementDeferredUrlPin(url: string): void {
    const next = (this.deferredUrlPinCounts.get(url) ?? 0) - 1;
    if (next <= 0) {
      this.deferredUrlPinCounts.delete(url);
    } else {
      this.deferredUrlPinCounts.set(url, next);
    }
  }

  private setDeferredPin(key: string, url: string): void {
    const prevUrl = this.deferredRevocations.get(key);
    if (prevUrl === url) return;
    if (prevUrl !== undefined) {
      this.decrementDeferredUrlPin(prevUrl);
      if ((this.urlRefCounts.get(prevUrl) ?? 0) > 0) {
        if (this.objectUrls.has(prevUrl)) {
          this.deferredUrlRevocations.add(prevUrl);
        }
      } else if (this.objectUrls.has(prevUrl) && !this.isUrlPinnedByDeferredKey(prevUrl)) {
        this.pendingRevokeUrls.add(prevUrl);
        this.scheduleDeferredCleanup(false);
      }
    }
    this.deferredRevocations.set(key, url);
    this.deferredUrlPinCounts.set(url, (this.deferredUrlPinCounts.get(url) ?? 0) + 1);
  }

  private isUrlPinnedByDeferredKey(url: string): boolean {
    return (this.deferredUrlPinCounts.get(url) ?? 0) > 0;
  }

  private cancelDeferredCleanup(): void {
    if (this.cleanupIdleId !== null) {
      if (typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(this.cleanupIdleId);
      }
      this.cleanupIdleId = null;
    }
    if (this.cleanupTimerId !== null) {
      window.clearTimeout(this.cleanupTimerId);
      this.cleanupTimerId = null;
    }
    this.revokeScheduled = false;
  }

  private cancelDeliverySchedule(): void {
    if (this.deliveryRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.deliveryRafId);
      }
      this.deliveryRafId = null;
    }
    if (this.deliveryTimerId !== null) {
      window.clearTimeout(this.deliveryTimerId);
      this.deliveryTimerId = null;
    }
  }

  private settleQueuedDelivery(item: QueuedDelivery): void {
    if (item.settled) return;
    item.settled = true;
    item.subscription?.queued.delete(item);
    item.release();
  }

  private flushDeliveryQueue(): void {
    let delivered = 0;
    while (this.deliveryQueue.length > 0 && delivered < MAX_DELIVERIES_PER_FRAME) {
      const item = this.deliveryQueue.shift();
      if (!item || item.settled) continue;
      if (item.subscription && !item.subscription.isActive()) {
        this.settleQueuedDelivery(item);
        continue;
      }
      const safeUrl =
        item.url && item.url.startsWith('blob:') && !this.objectUrls.has(item.url)
          ? null
          : item.url;
      item.settled = true;
      item.subscription?.queued.delete(item);
      try {
        item.deliver(safeUrl);
      } finally {
        item.release();
      }
      delivered++;
    }
    if (this.deliveryQueue.length > 0) {
      this.scheduleDeliveryFlush();
    }
  }

  private scheduleDeliveryFlush(): void {
    if (this.deliveryRafId !== null || this.deliveryTimerId !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      this.deliveryRafId = requestAnimationFrame(() => {
        this.deliveryRafId = null;
        this.flushDeliveryQueue();
      });
    } else {
      this.deliveryTimerId = window.setTimeout(() => {
        this.deliveryTimerId = null;
        this.flushDeliveryQueue();
      }, 0);
    }
  }

  private enqueueDelivery(deliver: ArtworkListener, url: string | null): void {
    const subscription = this.deliverySubscriptions.get(deliver);
    if (subscription && !subscription.isActive()) return;
    const isActiveBlob = Boolean(url && url.startsWith('blob:') && this.objectUrls.has(url));
    const safeUrl = url && url.startsWith('blob:') && !isActiveBlob ? null : url;
    const release = isActiveBlob && safeUrl ? this.retainUrl(safeUrl) : () => {};
    const item: QueuedDelivery = {
      deliver,
      url: safeUrl,
      subscription,
      release,
      settled: false,
    };
    subscription?.queued.add(item);
    this.deliveryQueue.push(item);
    this.scheduleDeliveryFlush();
  }

  private scheduleDeferredCleanup(withEvict: boolean): void {
    if (withEvict) {
      this.evictScheduled = true;
    }
    if (this.revokeScheduled) return;
    this.revokeScheduled = true;
    const run = () => {
      this.cleanupIdleId = null;
      this.cleanupTimerId = null;
      this.revokeScheduled = false;
      const urls = Array.from(this.pendingRevokeUrls);
      this.pendingRevokeUrls.clear();
      for (let i = 0; i < urls.length; i++) {
        const url = urls[i];
        if ((this.urlRefCounts.get(url) ?? 0) > 0) {
          if (this.objectUrls.has(url)) {
            this.deferredUrlRevocations.add(url);
          }
          continue;
        }
        if (this.isUrlPinnedByDeferredKey(url)) {
          continue;
        }
        this.revokeUrlNow(url);
      }
      if (this.evictScheduled) {
        this.evictScheduled = false;
        this.evictIfNeeded();
      }
    };
    if (typeof requestIdleCallback === 'function') {
      this.cleanupIdleId = requestIdleCallback(run, { timeout: 250 });
    } else {
      this.cleanupTimerId = window.setTimeout(run, 32);
    }
  }

  private revokeUrlNow(url: string): void {
    this.blobByUrl.delete(url);
    if (!this.objectUrls.has(url)) return;
    this.objectUrls.delete(url);
    this.deferredUrlRevocations.delete(url);
    this.pendingRevokeUrls.delete(url);
    invalidateAmbientThumb(url);
    try {
      URL.revokeObjectURL(url);
    } catch (err) {
      logDiag('artwork', 'Failed to revoke artwork object URL', err);
    }
  }

  private revokeOrDefer(key: string, url: string): void {
    if (!this.objectUrls.has(url)) return;
    const keyHeld = (this.refCounts.get(key) ?? 0) > 0;
    const urlHeld = (this.urlRefCounts.get(url) ?? 0) > 0;
    if (keyHeld) {
      this.setDeferredPin(key, url);
    }
    if (urlHeld) {
      this.deferredUrlRevocations.add(url);
    }
    if (!keyHeld && !urlHeld && !this.isUrlPinnedByDeferredKey(url)) {
      this.revokeUrlNow(url);
    }
  }

  private flushDeferredRevocations(key: string): void {
    const url = this.deferredRevocations.get(key);
    if (url === undefined) return;
    this.deferredRevocations.delete(key);
    this.decrementDeferredUrlPin(url);
    if ((this.urlRefCounts.get(url) ?? 0) > 0) {
      if (this.objectUrls.has(url)) {
        this.deferredUrlRevocations.add(url);
      }
      return;
    }
    if (this.objectUrls.has(url) && !this.isUrlPinnedByDeferredKey(url)) {
      this.pendingRevokeUrls.add(url);
      this.scheduleDeferredCleanup(false);
    }
  }

  release(path: string | undefined): void {
    if (!path) return;
    this.releaseKey(this.resolveCanonicalKey(path));
  }

  isDecoded(url: string | null | undefined): boolean {
    return Boolean(url && this.decodedUrls.has(url));
  }

  markDecoded(url: string): void {
    this.decodedUrls.add(url);
  }

  getBlobForUrl(url: string | null | undefined): Blob | null {
    if (!url) return null;
    return this.blobByUrl.get(url) ?? null;
  }

  /**
   * Pure read of session memory cache without mutating LRU order (safe during React render).
   * LRU recency is refreshed in `retain()` / `request()`.
   */
  getCached(path: string | undefined): string | null | undefined {
    if (!path) return undefined;
    const key = this.resolveCanonicalKey(path);
    if (!this.memCache.has(key)) return undefined;
    return this.memCache.get(key) ?? null;
  }

  request(path: string, onResult: ArtworkListener): () => void {
    if (!path) {
      onResult(null);
      return () => {};
    }

    const key = this.resolveCanonicalKey(path);
    const canonicalPath = this.resolveCanonicalPath(path);
    if (this.memCache.has(key)) {
      const hit = this.memCache.get(key) ?? null;
      this.touchLru(key, hit);
      onResult(hit);
      return () => {};
    }

    let cancelled = false;
    const gen = this.generation;
    const startEpoch = this.getKeyEpoch(key);

    const isActive = () =>
      !cancelled && gen === this.generation && startEpoch === this.getKeyEpoch(key);

    const deliver: ArtworkListener = (url: string | null) => {
      if (isActive()) {
        onResult(url);
      }
    };
    const subscription: DeliverySubscription = { isActive, queued: new Set() };
    this.deliverySubscriptions.set(deliver, subscription);

    // 1) Try persistent IndexedDB cache first (instant ~1ms, zero C++ IPC, survives foobar restarts!)
    void this.tryReadFromIdb(key).then((blobUrl) => {
      if (!isActive()) return;
      if (blobUrl) {
        this.enqueueDelivery(deliver, blobUrl);
        return;
      }

      // Re-check memCache in case another request resolved while awaiting IDB
      if (this.memCache.has(key)) {
        this.enqueueDelivery(deliver, this.memCache.get(key) ?? null);
        return;
      }

      if (!fb.isAvailable()) {
        this.enqueueDelivery(deliver, null);
        return;
      }

      // 2) Coalesce onto an already in-flight host batch request if one exists
      const inFlight = this.inFlightRequests.get(key);
      if (inFlight) {
        inFlight.listeners.add(deliver);
        return;
      }

      // 3) Cache miss -> batch-fetch from foobar2000 host once, create Blob URL & persist to IDB
      let req = this.pending.get(key);
      if (!req) {
        req = { path: canonicalPath, key, listeners: new Set() };
        this.pending.set(key, req);
      }
      req.listeners.add(deliver);

      if (this.flushTimer === null) {
        this.flushTimer = window.setTimeout(() => {
          this.flushTimer = null;
          void this.flushPending();
        }, BATCH_DELAY_MS);
      }
    });

    return () => {
      cancelled = true;
      for (const item of Array.from(subscription.queued)) {
        this.settleQueuedDelivery(item);
      }
      const existing = this.pending.get(key);
      if (existing) {
        existing.listeners.delete(deliver);
        if (existing.listeners.size === 0) {
          this.pending.delete(key);
        }
      }
      const inFlight = this.inFlightRequests.get(key);
      if (inFlight) {
        inFlight.listeners.delete(deliver);
      }
    };
  }

  private async tryReadFromIdb(key: string): Promise<string | null> {
    await this.ensureIdbReady();
    if (!this.persistedKeys.has(key)) return null;

    if (this.memCache.has(key)) return this.memCache.get(key) ?? null;

    const existing = this.idbReadInFlight.get(key);
    if (existing) return existing;

    const gen = this.generation;
    const epoch = this.getKeyEpoch(key);
    let promise: Promise<string | null> | null = null;
    promise = (async () => {
      try {
        const blob = await idbGetArtworkBlob(key);
        if (!blob || gen !== this.generation || epoch !== this.getKeyEpoch(key)) return null;
        const objUrl = URL.createObjectURL(blob);
        this.objectUrls.add(objUrl);
        this.blobByUrl.set(objUrl, blob);
        this.touchLru(key, objUrl);
        return objUrl;
      } catch (err) {
        logDiag('artwork', 'Failed to read artwork blob from IndexedDB', err);
        return null;
      } finally {
        if (this.idbReadInFlight.get(key) === promise) {
          this.idbReadInFlight.delete(key);
        }
      }
    })();

    this.idbReadInFlight.set(key, promise);
    return promise;
  }

  /**
   * Single-fetch resolution: fetches the host URL ONCE as a Blob, saves it to IndexedDB,
   * and returns a local `blob:` URL so `<img>` never triggers a second decode in foobar2000.
   */
  private resolveAndPersistOnce(
    key: string,
    hostUrl: string,
    gen: number,
    epoch: number,
  ): Promise<string | null> {
    const inFlight = this.blobFetchInFlight.get(key);
    if (inFlight) return inFlight;

    let promise: Promise<string | null> | null = null;
    promise = (async () => {
      try {
        const fetched = await fetchUrlAsBlob(hostUrl);
        if (gen !== this.generation || epoch !== this.getKeyEpoch(key)) return null;
        if (fetched.kind === 'ok') {
          const { blob } = fetched;
          void idbPutArtworkBlob(key, blob)
            .then((saved) => {
              if (saved && gen === this.generation && epoch === this.getKeyEpoch(key)) {
                this.persistedKeys.add(key);
              }
            })
            .catch((err) => {
              logDiag('artwork', 'Failed to persist artwork blob to IndexedDB', err);
            });
          const objUrl = URL.createObjectURL(blob);
          this.objectUrls.add(objUrl);
          this.blobByUrl.set(objUrl, blob);
          this.touchLru(key, objUrl);
          return objUrl;
        }
        if (fetched.kind === 'missing') {
          this.touchLru(key, null);
          return null;
        }
        // Transient network/HTTP/oversize error: never poison memCache with raw fb2k:// URL
        return null;
      } catch (err) {
        logDiag('artwork', 'Artwork blob resolution failed', err);
        return null;
      } finally {
        if (this.blobFetchInFlight.get(key) === promise) {
          this.blobFetchInFlight.delete(key);
        }
      }
    })();

    this.blobFetchInFlight.set(key, promise);
    return promise;
  }

  private async runWithConcurrency<T>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<void>,
  ): Promise<void> {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx]);
      }
    });
    await Promise.all(runners);
  }

  private async flushPending(): Promise<void> {
    if (this.pending.size === 0) return;

    const currentGen = this.generation;
    const entries = Array.from(this.pending.values()).filter((r) => r.listeners.size > 0);
    for (let i = 0; i < entries.length; i++) {
      this.inFlightRequests.set(entries[i].key, entries[i]);
    }
    this.pending.clear();

    try {
      for (let i = 0; i < entries.length; i += BATCH_CHUNK_SIZE) {
        const chunk = entries.slice(i, i + BATCH_CHUNK_SIZE).filter((r) => r.listeners.size > 0);
        if (chunk.length === 0) continue;

        const chunkEpochs = new Map<string, number>();
        for (const req of chunk) {
          chunkEpochs.set(req.key, this.getKeyEpoch(req.key));
        }

        const items = chunk.map((req) => ({
          path: req.path,
          type: 'front' as const,
          maxSize: CANONICAL_COVER_SIZE,
        }));

        try {
          const res = await fb.artwork.getFb2kUrlByPathBatch(items, {
            type: 'front',
            maxSize: CANONICAL_COVER_SIZE,
          });

          if (currentGen !== this.generation) return;

          if (res.success && Array.isArray(res.artworks)) {
            const byKey = new Map<string, string | null>();
            for (const row of res.artworks) {
              byKey.set(
                normalizeArtworkKey(row.path),
                row.available && row.dataUrl ? row.dataUrl : null,
              );
            }

            await this.runWithConcurrency(chunk, MAX_CONCURRENT_BLOB_FETCHES, async (req) => {
              const reqEpoch = chunkEpochs.get(req.key) ?? 0;
              if (
                currentGen !== this.generation ||
                reqEpoch !== this.getKeyEpoch(req.key) ||
                this.inFlightRequests.get(req.key) !== req
              ) {
                return;
              }
              const hostUrl = byKey.get(req.key) ?? null;
              if (!hostUrl) {
                this.touchLru(req.key, null);
                for (const listener of req.listeners) this.enqueueDelivery(listener, null);
                return;
              }
              const resolved = await this.resolveAndPersistOnce(
                req.key,
                hostUrl,
                currentGen,
                reqEpoch,
              );
              if (
                currentGen !== this.generation ||
                reqEpoch !== this.getKeyEpoch(req.key) ||
                this.inFlightRequests.get(req.key) !== req
              ) {
                return;
              }
              for (const listener of req.listeners) this.enqueueDelivery(listener, resolved);
            });
          } else {
            logDiag('artwork', 'Batch artwork host query returned unsuccessful response');
            for (const req of chunk) {
              for (const listener of req.listeners) this.enqueueDelivery(listener, null);
            }
          }
        } catch (err) {
          logDiag('artwork', 'Batch artwork host query failed', err);
          for (const req of chunk) {
            for (const listener of req.listeners) this.enqueueDelivery(listener, null);
          }
        } finally {
          for (const req of chunk) {
            if (this.inFlightRequests.get(req.key) === req) {
              this.inFlightRequests.delete(req.key);
            }
          }
        }
      }
    } finally {
      for (let i = 0; i < entries.length; i++) {
        const req = entries[i];
        if (this.inFlightRequests.get(req.key) === req) {
          this.inFlightRequests.delete(req.key);
        }
      }
    }
  }

  /**
   * Gently pre-warms up to MAX_PREWARM_PER_SESSION uncached covers in IndexedDB during idle time
   * without saturating disk or host CPU on massive multi-thousand-album libraries.
   */
  scheduleBackgroundPrewarm(coverPaths: string[]): void {
    if (this.prewarmTimer !== null) {
      window.clearTimeout(this.prewarmTimer);
      this.prewarmTimer = null;
    }
    if (this.pruneTimer !== null) {
      window.clearTimeout(this.pruneTimer);
      this.pruneTimer = null;
      this.pruneScheduled = false;
    }
    if (!fb.isAvailable() || coverPaths.length === 0) return;

    const gen = this.generation;
    void this.ensureIdbReady().then(() => {
      if (gen !== this.generation) return;
      const missing: Array<{ path: string; key: string }> = [];
      const seen = new Set<string>();
      for (let i = 0; i < coverPaths.length && missing.length < MAX_PREWARM_PER_SESSION; i++) {
        const p = coverPaths[i];
        if (!p) continue;
        const key = normalizeArtworkKey(p);
        if (seen.has(key) || this.persistedKeys.has(key) || this.memCache.has(key)) continue;
        seen.add(key);
        missing.push({ path: p, key });
      }

      if (missing.length === 0) return;

      let cursor = 0;
      const runNextChunk = async () => {
        if (gen !== this.generation || cursor >= missing.length) return;

        // Yield while interactive scroll requests are pending
        if (this.pending.size > 0) {
          this.prewarmTimer = window.setTimeout(() => void runNextChunk(), PREWARM_INTERVAL_MS);
          return;
        }

        const slice = missing
          .slice(cursor, cursor + PREWARM_CHUNK_SIZE)
          .filter((item) => !this.persistedKeys.has(item.key));
        cursor += PREWARM_CHUNK_SIZE;

        if (slice.length > 0) {
          const sliceEpochs = new Map<string, number>();
          for (const s of slice) {
            sliceEpochs.set(s.key, this.getKeyEpoch(s.key));
          }
          try {
            const res = await fb.artwork.getFb2kUrlByPathBatch(
              slice.map((s) => ({
                path: s.path,
                type: 'front' as const,
                maxSize: CANONICAL_COVER_SIZE,
              })),
              { type: 'front', maxSize: CANONICAL_COVER_SIZE },
            );
            if (gen !== this.generation) return;
            if (res.success && Array.isArray(res.artworks)) {
              for (const row of res.artworks) {
                if (gen !== this.generation) return;
                if (row.available && row.dataUrl) {
                  const k = normalizeArtworkKey(row.path);
                  const epoch = sliceEpochs.get(k) ?? this.getKeyEpoch(k);
                  const fetched = await fetchUrlAsBlob(row.dataUrl);
                  if (
                    fetched.kind === 'ok' &&
                    gen === this.generation &&
                    epoch === this.getKeyEpoch(k)
                  ) {
                    const saved = await idbPutArtworkBlob(k, fetched.blob).catch((err) => {
                      logDiag('artwork', 'Background artwork prewarm IDB write failed', err);
                      return false;
                    });
                    if (saved && gen === this.generation && epoch === this.getKeyEpoch(k)) {
                      this.persistedKeys.add(k);
                    }
                  }
                }
              }
            }
          } catch (err) {
            logDiag('artwork', 'Background artwork prewarm chunk failed', err);
          }
        }

        if (gen === this.generation && cursor < missing.length) {
          this.prewarmTimer = window.setTimeout(() => void runNextChunk(), PREWARM_INTERVAL_MS);
        }
      };

      // Wait briefly after initial render settles so startup feels instant
      this.prewarmTimer = window.setTimeout(() => void runNextChunk(), 1600);
    });
  }

  /**
   * Targeted invalidation for modified/re-tagged tracks without wiping the entire library cache.
   */
  invalidatePaths(paths: string[]): void {
    const keys = new Set<string>();
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i];
      if (!p) continue;
      keys.add(normalizeArtworkKey(p));
      keys.add(this.resolveCanonicalKey(p));
    }

    const evictedUrls: string[] = [];
    for (const key of keys) {
      this.keyInvalidationEpoch.set(key, this.getKeyEpoch(key) + 1);
      this.persistedKeys.delete(key);
      this.inFlightRequests.delete(key);
      this.idbReadInFlight.delete(key);
      this.blobFetchInFlight.delete(key);
      const url = this.memCache.get(key);
      this.memCache.delete(key);
      if (url) {
        evictedUrls.push(url);
        this.decodedUrls.delete(url);
        this.revokeOrDefer(key, url);
      }
      const hiUrl = this.hiResCache.get(key);
      this.hiResCache.delete(key);
      if (hiUrl) {
        evictedUrls.push(hiUrl);
        this.decodedUrls.delete(hiUrl);
        this.revokeOrDefer(key, hiUrl);
      }
    }

    if (evictedUrls.length > 0) {
      invalidateAmbientThumb(evictedUrls);
    }

    if (keys.size > 0) {
      void idbDeleteKeys(Array.from(keys));
    }
  }

  async getCurrentHighResInfo(
    trackPath?: string,
    maxSize = NOW_PLAYING_COVER_SIZE,
  ): Promise<HighResArtworkResult> {
    const canonKey = trackPath ? this.resolveCanonicalKey(trackPath) : null;
    if (canonKey) {
      const hiHit = this.getCachedHighRes(trackPath);
      if (hiHit) return { url: hiHit, isHiRes: true };
    }

    if (!fb.isAvailable()) return { url: null, isHiRes: false };
    const gen = this.generation;
    const epoch = canonKey ? this.getKeyEpoch(canonKey) : 0;
    const isStillValid = () =>
      gen === this.generation && (!canonKey || epoch === this.getKeyEpoch(canonKey));
    try {
      // Use path-bound URL when trackPath is known so hiResCache entries stay permanently pinned to this album
      const res = trackPath
        ? await fb.artwork.getFb2kUrlByPath(this.resolveCanonicalPath(trackPath), 'front', {
            maxSize,
          })
        : await fb.artwork.getFb2kUrl('front', { maxSize });
      if (res.success && res.available && res.dataUrl) {
        if (!isStillValid()) return { url: null, isHiRes: false };
        if (canonKey) {
          this.touchHiResLru(canonKey, res.dataUrl);
        }
        return { url: res.dataUrl, isHiRes: true };
      }
    } catch (err) {
      logDiag('artwork', 'High-res artwork path lookup failed', err);
    }
    if (trackPath && canonKey) {
      if (!isStillValid()) return { url: null, isHiRes: false };
      const cached = this.getCached(trackPath);
      if (cached) return { url: cached, isHiRes: false };
      const fromIdb = await this.tryReadFromIdb(canonKey);
      if (fromIdb && isStillValid()) return { url: fromIdb, isHiRes: false };
    }
    try {
      const cur = await fb.artwork.getCurrent('front');
      if (cur.success && cur.available && cur.dataUrl) {
        if (!isStillValid()) return { url: null, isHiRes: false };
        if (!trackPath || !canonKey) {
          return { url: cur.dataUrl, isHiRes: true };
        }
        let currentPath: string | null = cur.path ?? null;
        if (!currentPath) {
          try {
            const playing = await fb.player.getCurrentTrack();
            if (playing.success && playing.found && playing.track?.path) {
              currentPath = playing.track.path;
            }
          } catch (err) {
            logDiag(
              'artwork',
              'Failed to verify playing track for getCurrent artwork fallback',
              err,
            );
          }
        }
        const normRequested = normalizeArtworkKey(trackPath);
        const matchesTrack =
          currentPath !== null &&
          (normalizeArtworkKey(currentPath) === normRequested ||
            this.resolveCanonicalKey(currentPath) === canonKey);
        if (matchesTrack && isStillValid()) {
          this.touchHiResLru(canonKey, cur.dataUrl);
          return { url: cur.dataUrl, isHiRes: true };
        }
      }
    } catch (err) {
      logDiag('artwork', 'Fallback current high-res artwork lookup failed', err);
    }
    return { url: null, isHiRes: false };
  }

  async getCurrentHighRes(
    trackPath?: string,
    maxSize = NOW_PLAYING_COVER_SIZE,
  ): Promise<string | null> {
    const result = await this.getCurrentHighResInfo(trackPath, maxSize);
    return result.url;
  }

  clear(clearPersistentDisk = false, includeWaveforms = true): Promise<void> {
    this.generation++;
    if (this.flushTimer !== null) {
      window.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.prewarmTimer !== null) {
      window.clearTimeout(this.prewarmTimer);
      this.prewarmTimer = null;
    }
    if (this.pruneTimer !== null) {
      window.clearTimeout(this.pruneTimer);
      this.pruneTimer = null;
      this.pruneScheduled = false;
    }

    // Cancel pending rAF delivery queue and release temporary holds before revoking unretained URLs
    this.cancelDeliverySchedule();
    const queued = this.deliveryQueue;
    this.deliveryQueue = [];
    for (let i = 0; i < queued.length; i++) {
      this.settleQueuedDelivery(queued[i]);
    }

    // Defer revocation for any blob URL still retained by a mounted <img>; revoke all others now
    for (const [key, url] of this.memCache.entries()) {
      if (url) this.revokeOrDefer(key, url);
    }
    for (const [key, hiUrl] of this.hiResCache.entries()) {
      if (hiUrl) this.revokeOrDefer(key, hiUrl);
    }

    const protectedUrls = new Set<string>();
    for (const [key, url] of Array.from(this.deferredRevocations.entries())) {
      if ((this.refCounts.get(key) ?? 0) > 0) {
        protectedUrls.add(url);
      } else {
        this.flushDeferredRevocations(key);
      }
    }
    for (const [url, count] of this.urlRefCounts.entries()) {
      if (count > 0) {
        protectedUrls.add(url);
        if (this.objectUrls.has(url)) {
          this.deferredUrlRevocations.add(url);
        }
      }
    }
    for (const url of this.pendingRevokeUrls) {
      if (!protectedUrls.has(url)) {
        this.pendingRevokeUrls.delete(url);
      }
    }

    for (const u of Array.from(this.objectUrls)) {
      if (!protectedUrls.has(u)) {
        this.revokeUrlNow(u);
      }
    }

    this.evictScheduled = false;
    if (this.pendingRevokeUrls.size === 0) {
      this.cancelDeferredCleanup();
    }

    this.memCache.clear();
    this.hiResCache.clear();
    this.decodedUrls.clear();
    this.pending.clear();
    this.inFlightRequests.clear();
    this.idbReadInFlight.clear();
    this.blobFetchInFlight.clear();
    this.keyInvalidationEpoch.clear();
    clearAmbientThumbCache();

    if (clearPersistentDisk) {
      this.pruneScheduled = false;
      this.persistedKeys.clear();
      this.idbReadyPromise = Promise.resolve();
      return idbClearAll(includeWaveforms);
    }
    return Promise.resolve();
  }
}

export const artworkCache = new ArtworkCacheService();
