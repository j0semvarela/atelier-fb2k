import { readJson, writeJson } from '@/utils/storage';
import { normalizeLookupText } from './composerDictionary';
import type { KnownClassicalPeriod } from './types';

export const WIKIMEDIA_MEDIA_STORAGE_KEY = 'atelier.wikimediaMedia.v1';
export const WIKIMEDIA_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const NETWORK_ERROR_MEMORY_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_PERSISTED_ENTRIES = 600;
const DEFAULT_THUMB_WIDTH = 640;
const WIKIPEDIA_API_BASE = 'https://en.wikipedia.org/w/api.php';

/**
 * Curated mapping from classical eras to iconic public-domain artworks on Wikipedia/Commons.
 * Contemporary era intentionally uses a dark CSS architectural texture without a photograph.
 */
export const PERIOD_ART_PAGES: Readonly<Partial<Record<KnownClassicalPeriod, string>>> = {
  medieval: 'Ognissanti Madonna',
  renaissance: 'The School of Athens',
  baroque: 'The Music Lesson',
  classical: 'Oath of the Horatii',
  romantic: 'Wanderer above the Sea of Fog',
  '20th-century': 'Water Lilies (Monet series)',
};

/**
 * Curated mapping from normalized performer instrument/role labels to standard Wikipedia
 * articles whose main image is license-verified before display (rendered monochrome B&W).
 */
export const INSTRUMENT_PHOTO_PAGES: Readonly<Record<string, string>> = {
  Violin: 'Violin',
  Piano: 'Grand piano',
  Cello: 'Cello',
  Viola: 'Viola',
  'Double Bass': 'Double bass',
  Flute: 'Flute',
  Clarinet: 'Clarinet',
  Oboe: 'Oboe',
  Bassoon: 'Bassoon',
  Trumpet: 'Trumpet',
  Horn: 'French horn',
  Trombone: 'Trombone',
  Harp: 'Harp',
  Organ: 'Pipe organ',
  Harpsichord: 'Harpsichord',
  Guitar: 'Classical guitar',
  Lute: 'Lute',
  Percussion: 'Timpani',
  Soprano: 'Opera',
  'Mezzo-Soprano': 'Opera',
  Contralto: 'Opera',
  Countertenor: 'Opera',
  Tenor: 'Opera',
  Baritone: 'Opera',
  'Bass-Baritone': 'Opera',
  Bass: 'Opera',
  Voice: 'Opera',
  Conductor: 'Conducting',
  'Orchestra / Ensemble': 'Symphony orchestra',
  'Chamber Ensemble': 'Chamber music',
  'String Quartet': 'String quartet',
  Choir: 'Choir',
  Soloist: 'Concert hall',
};

const INSTRUMENT_PAGE_BY_KEY = new Map<string, string>(
  Object.entries(INSTRUMENT_PHOTO_PAGES).map(([label, page]) => [normalizeLookupText(label), page]),
);

const DISALLOWED_LICENSE_RE =
  /(?:all\s+rights\s+reserved|fair\s*use|non[-\s]?free|cc[\s-]?by(?:[\s-]?sa)?[\s-]?(?:nc|nd)|no\s+derivatives|non[-\s]?commercial|restricted|permission\s+required)/i;

const FREE_LICENSE_RE =
  /(?:\bpublic\s+domain\b|^pd(?:$|[\s/-])|\bpd[-\s](?:old|us|art|self|user|author|1923|1996|soviet|russia|argentina|uk|eu|ineligible|textlogo|simple)|\bcc[\s-]?0\b|\bcc[\s-]?by(?:[\s-]?sa)?(?:\s*\d+(?:\.\d+)?)?\b)/i;

export interface FetchVerifiedWikimediaOptions {
  allowLiveFallbackForPublicDomain?: boolean;
  signal?: AbortSignal;
  thumbWidth?: number;
}

interface CachedMediaEntry {
  url: string | null;
  expiresAt: number;
}

interface InFlightMediaRequest {
  promise: Promise<string | null>;
  controller: AbortController;
  waiters: number;
}

interface MediaWikiExtMetadataField {
  value?: unknown;
}

interface MediaWikiImageInfo {
  url?: unknown;
  thumburl?: unknown;
  extmetadata?: Record<string, MediaWikiExtMetadataField | undefined> | null;
}

interface MediaWikiPage {
  missing?: unknown;
  pageimage?: unknown;
  thumbnail?: { source?: unknown } | null;
  imageinfo?: MediaWikiImageInfo[];
}

interface MediaWikiQueryPayload {
  query?: {
    pages?: Record<string, MediaWikiPage> | MediaWikiPage[];
  } | null;
}

const memoryCache = new Map<string, CachedMediaEntry>();
const inFlightRequests = new Map<string, InFlightMediaRequest>();
let storageHydrated = false;

function buildCacheKey(pageTitle: string): string {
  return normalizeLookupText(pageTitle);
}

function isValidImageUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return /^https?:\/\/\S+/i.test(trimmed);
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted'))
  );
}

function hydrateStorageOnce(): void {
  if (storageHydrated) return;
  storageHydrated = true;
  if (typeof window === 'undefined') return;

  const raw = readJson<Record<string, unknown> | null>(WIKIMEDIA_MEDIA_STORAGE_KEY, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;

  const now = Date.now();
  for (const [key, entry] of Object.entries(raw)) {
    if (!key || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const candidate = entry as Record<string, unknown>;
    const expiresAt = typeof candidate.expiresAt === 'number' ? candidate.expiresAt : 0;
    if (!Number.isFinite(expiresAt) || expiresAt <= now) continue;

    const url =
      candidate.url === null ? null : isValidImageUrl(candidate.url) ? candidate.url.trim() : null;
    if (candidate.url !== null && url === null) continue;

    memoryCache.set(key, { url, expiresAt });
  }
}

function persistCacheEntry(key: string, entry: CachedMediaEntry): void {
  if (typeof window === 'undefined') return;
  const existing = readJson<Record<string, unknown> | null>(WIKIMEDIA_MEDIA_STORAGE_KEY, null);
  const next: Record<string, CachedMediaEntry> = {};
  const now = Date.now();

  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    for (const [k, rawVal] of Object.entries(existing)) {
      if (!k || !rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) continue;
      const val = rawVal as Record<string, unknown>;
      const exp = typeof val.expiresAt === 'number' ? val.expiresAt : 0;
      if (!Number.isFinite(exp) || exp <= now) continue;
      if (val.url !== null && !isValidImageUrl(val.url)) continue;
      next[k] = {
        url: val.url === null ? null : val.url.trim(),
        expiresAt: exp,
      };
    }
  }

  next[key] = entry;

  const keys = Object.keys(next);
  if (keys.length > MAX_PERSISTED_ENTRIES) {
    keys.sort((a, b) => next[a].expiresAt - next[b].expiresAt);
    const excess = keys.length - MAX_PERSISTED_ENTRIES;
    for (let i = 0; i < excess; i++) {
      delete next[keys[i]];
    }
  }

  writeJson(WIKIMEDIA_MEDIA_STORAGE_KEY, next);
}

/**
 * Strictly verifies that a Wikimedia Commons `extmetadata.LicenseShortName`
 * represents a free license (`Public domain`, `PD`, `CC0`, `CC BY`, `CC BY-SA`, `CC-BY`).
 * Rejects missing licenses, `All rights reserved`, `Fair use`, and NC/ND restrictions.
 */
export function isVerifiedFreeLicense(licenseShortName: unknown): boolean {
  if (typeof licenseShortName !== 'string') return false;
  const cleaned = licenseShortName.replace(/<[^>]+>/g, ' ').trim();
  if (!cleaned) return false;
  if (DISALLOWED_LICENSE_RE.test(cleaned)) return false;
  return FREE_LICENSE_RE.test(cleaned);
}

function extractFirstPage(payload: MediaWikiQueryPayload | null): MediaWikiPage | null {
  const pages = payload?.query?.pages;
  if (!pages) return null;
  if (Array.isArray(pages)) {
    return pages[0] ?? null;
  }
  const values = Object.values(pages);
  return values[0] ?? null;
}

function getLicenseShortNameFromInfo(info: MediaWikiImageInfo | undefined): string | null {
  const raw = info?.extmetadata?.LicenseShortName?.value;
  return typeof raw === 'string' ? raw : null;
}

function buildMediaWikiQueryUrl(params: Record<string, string>): string {
  const qs = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    redirects: '1',
    ...params,
  });
  return `${WIKIPEDIA_API_BASE}?${qs.toString()}`;
}

/**
 * Resolves the curated Wikipedia article title for a classical instrument or performer role.
 */
export function getInstrumentPhotoPage(instrumentLabel: string | null | undefined): string | null {
  const trimmed = (instrumentLabel ?? '').trim();
  if (!trimmed) return null;
  const direct = INSTRUMENT_PHOTO_PAGES[trimmed];
  if (direct) return direct;
  const normalized = normalizeLookupText(trimmed);
  return INSTRUMENT_PAGE_BY_KEY.get(normalized) ?? null;
}

/**
 * Resolves the curated public-domain artwork Wikipedia page title for a classical period.
 */
export function getPeriodArtPage(period: string | null | undefined): string | null {
  if (!period || period === 'unknown' || period === 'contemporary') return null;
  return PERIOD_ART_PAGES[period as KnownClassicalPeriod] ?? null;
}

/**
 * Synchronously checks the in-memory and localStorage cache for a Wikimedia media thumbnail.
 */
export function getCachedWikimediaThumbnail(pageTitle: string | null | undefined): {
  hit: boolean;
  url: string | null;
} {
  const trimmed = (pageTitle ?? '').trim();
  if (!trimmed) return { hit: true, url: null };

  hydrateStorageOnce();
  const key = buildCacheKey(trimmed);
  if (!key) return { hit: true, url: null };

  const cached = memoryCache.get(key);
  if (!cached) return { hit: false, url: null };

  if (cached.expiresAt <= Date.now()) {
    memoryCache.delete(key);
    return { hit: false, url: null };
  }

  return { hit: true, url: cached.url };
}

/**
 * Queries Wikipedia/Wikimedia Commons API for a page's lead image thumbnail and
 * strictly verifies `extmetadata.LicenseShortName` before returning or caching the URL.
 * Stores positive and definitive negative results in `localStorage` with a 30-day TTL.
 */
export async function fetchVerifiedWikimediaThumbnail(
  pageTitle: string,
  opts?: FetchVerifiedWikimediaOptions,
): Promise<string | null> {
  const trimmedTitle = pageTitle.trim();
  if (!trimmedTitle) return null;

  const signal = opts?.signal;
  if (signal?.aborted) return null;

  const cached = getCachedWikimediaThumbnail(trimmedTitle);
  if (cached.hit) return cached.url;

  const key = buildCacheKey(trimmedTitle);
  if (!key) return null;

  const thumbWidth = opts?.thumbWidth ?? DEFAULT_THUMB_WIDTH;
  const allowPdFallback = Boolean(opts?.allowLiveFallbackForPublicDomain);

  let active = inFlightRequests.get(key);
  if (!active) {
    const controller = new AbortController();

    const requestPromise = (async (): Promise<string | null> => {
      let timedOut = false;
      const timeoutId =
        typeof setTimeout === 'function'
          ? setTimeout(() => {
              timedOut = true;
              controller.abort();
            }, REQUEST_TIMEOUT_MS)
          : null;

      const cacheDefinitive = (url: string | null): string | null => {
        const entry: CachedMediaEntry = {
          url,
          expiresAt: Date.now() + WIKIMEDIA_CACHE_TTL_MS,
        };
        memoryCache.set(key, entry);
        persistCacheEntry(key, entry);
        return url;
      };

      try {
        if (typeof fetch !== 'function') {
          return null;
        }

        const primaryUrl = buildMediaWikiQueryUrl({
          titles: trimmedTitle,
          prop: 'pageimages|imageinfo',
          iiprop: 'extmetadata|url',
          piprop: 'thumbnail|name',
          pithumbsize: String(thumbWidth),
          iiurlwidth: String(thumbWidth),
        });

        const primaryRes = await fetch(primaryUrl, {
          method: 'GET',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });

        if (!primaryRes.ok) {
          if (primaryRes.status === 404 || primaryRes.status === 410) {
            return cacheDefinitive(null);
          }
          memoryCache.set(key, {
            url: null,
            expiresAt: Date.now() + NETWORK_ERROR_MEMORY_TTL_MS,
          });
          return null;
        }

        const primaryPayload = (await primaryRes.json()) as MediaWikiQueryPayload | null;
        const page = extractFirstPage(primaryPayload);

        if (!page || page.missing !== undefined) {
          return cacheDefinitive(null);
        }

        const pageThumb = isValidImageUrl(page.thumbnail?.source)
          ? page.thumbnail.source.trim()
          : null;
        const inlineInfo = Array.isArray(page.imageinfo) ? page.imageinfo[0] : undefined;

        // Path 1: Response already contains imageinfo + extmetadata (e.g. File: title or unified response)
        if (inlineInfo) {
          const license = getLicenseShortNameFromInfo(inlineInfo);
          if (!isVerifiedFreeLicense(license)) {
            return cacheDefinitive(null);
          }
          const resolvedUrl =
            pageThumb ??
            (isValidImageUrl(inlineInfo.thumburl) ? inlineInfo.thumburl.trim() : null) ??
            (isValidImageUrl(inlineInfo.url) ? inlineInfo.url.trim() : null);
          return cacheDefinitive(resolvedUrl);
        }

        // Path 2: Article page returned `pageimage` filename -> query `File:<pageimage>` for license extmetadata
        const pageImageName = typeof page.pageimage === 'string' ? page.pageimage.trim() : '';
        if (!pageImageName) {
          return cacheDefinitive(null);
        }

        const fileTitle = /^file:/i.test(pageImageName) ? pageImageName : `File:${pageImageName}`;
        const fileInfoUrl = buildMediaWikiQueryUrl({
          titles: fileTitle,
          prop: 'imageinfo',
          iiprop: 'extmetadata|url',
          iiurlwidth: String(thumbWidth),
        });

        const fileRes = await fetch(fileInfoUrl, {
          method: 'GET',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });

        if (!fileRes.ok) {
          if (allowPdFallback && pageThumb) {
            return cacheDefinitive(pageThumb);
          }
          memoryCache.set(key, {
            url: null,
            expiresAt: Date.now() + NETWORK_ERROR_MEMORY_TTL_MS,
          });
          return null;
        }

        const filePayload = (await fileRes.json()) as MediaWikiQueryPayload | null;
        const filePage = extractFirstPage(filePayload);
        const fileInfo = Array.isArray(filePage?.imageinfo) ? filePage.imageinfo[0] : undefined;

        if (!fileInfo) {
          if (allowPdFallback && pageThumb) {
            return cacheDefinitive(pageThumb);
          }
          return cacheDefinitive(null);
        }

        const license = getLicenseShortNameFromInfo(fileInfo);
        if (!isVerifiedFreeLicense(license)) {
          return cacheDefinitive(null);
        }

        const verifiedUrl =
          pageThumb ??
          (isValidImageUrl(fileInfo.thumburl) ? fileInfo.thumburl.trim() : null) ??
          (isValidImageUrl(fileInfo.url) ? fileInfo.url.trim() : null);

        return cacheDefinitive(verifiedUrl);
      } catch (err) {
        if (!timedOut && (controller.signal.aborted || isAbortError(err))) {
          return null;
        }
        memoryCache.set(key, {
          url: null,
          expiresAt: Date.now() + NETWORK_ERROR_MEMORY_TTL_MS,
        });
        return null;
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
        inFlightRequests.delete(key);
      }
    })();

    active = {
      promise: requestPromise,
      controller,
      waiters: 0,
    };
    inFlightRequests.set(key, active);
  }

  active.waiters++;

  if (!signal) {
    try {
      return await active.promise;
    } finally {
      active.waiters = Math.max(0, active.waiters - 1);
    }
  }

  return new Promise<string | null>((resolve) => {
    let settled = false;

    const onAbort = () => {
      if (settled) return;
      settled = true;
      active.waiters = Math.max(0, active.waiters - 1);
      if (active.waiters === 0) {
        active.controller.abort();
      }
      resolve(null);
    };

    signal.addEventListener('abort', onAbort, { once: true });

    void active.promise.then((url) => {
      signal.removeEventListener('abort', onAbort);
      if (settled) return;
      settled = true;
      active.waiters = Math.max(0, active.waiters - 1);
      resolve(url);
    });
  });
}

export function clearWikimediaMediaCache(): void {
  memoryCache.clear();
  storageHydrated = true;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(WIKIMEDIA_MEDIA_STORAGE_KEY);
    } catch {
      // Ignore storage access failures in restricted environments
    }
  }
}

export function __resetWikimediaMediaCacheForTest(): void {
  for (const req of inFlightRequests.values()) {
    req.controller.abort();
  }
  inFlightRequests.clear();
  memoryCache.clear();
  storageHydrated = false;
}
