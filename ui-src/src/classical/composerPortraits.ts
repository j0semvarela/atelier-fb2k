import { readJson, writeJson } from '@/utils/storage';
import { normalizeLookupText } from './composerDictionary';
import {
  clearWikimediaMediaCache,
  fetchVerifiedWikimediaThumbnail,
  getCachedWikimediaThumbnail,
} from './wikimediaMedia';

export const COMPOSER_PORTRAIT_STORAGE_KEY = 'atelier.composerPortraits.v1';
export const MAX_PUBLIC_DOMAIN_DEATH_YEAR = 1965;
export const PORTRAIT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const NETWORK_ERROR_MEMORY_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_PERSISTED_ENTRIES = 500;
const WIKIPEDIA_SUMMARY_BASE = 'https://en.wikipedia.org/api/rest_v1/page/summary/';

const NAME_PARTICLES = new Set([
  'van',
  'von',
  'de',
  'del',
  'della',
  'di',
  'da',
  'du',
  'la',
  'le',
  'der',
  'den',
  'ter',
  'ten',
  'af',
  'zu',
  'd',
  'al',
]);

interface CachedPortraitEntry {
  url: string | null;
  expiresAt: number;
}

interface WikipediaSummaryThumbnail {
  source?: unknown;
}

interface WikipediaSummaryPayload {
  thumbnail?: WikipediaSummaryThumbnail | null;
}

interface InFlightRequest {
  promise: Promise<string | null>;
  controller: AbortController;
  waiters: number;
}

const memoryCache = new Map<string, CachedPortraitEntry>();
const inFlightRequests = new Map<string, InFlightRequest>();
let storageHydrated = false;

function buildCacheKey(canonicalName: string): string {
  return normalizeLookupText(canonicalName);
}

function isValidImageUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return /^https?:\/\/\S+/i.test(trimmed);
}

function hydrateStorageOnce(): void {
  if (storageHydrated) return;
  storageHydrated = true;
  if (typeof window === 'undefined') return;

  const raw = readJson<Record<string, unknown> | null>(COMPOSER_PORTRAIT_STORAGE_KEY, null);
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

function persistCacheEntry(key: string, entry: CachedPortraitEntry): void {
  if (typeof window === 'undefined') return;
  const existing = readJson<Record<string, unknown> | null>(COMPOSER_PORTRAIT_STORAGE_KEY, null);
  const next: Record<string, CachedPortraitEntry> = {};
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

  writeJson(COMPOSER_PORTRAIT_STORAGE_KEY, next);
}

/**
 * Returns true for historical composers who passed away on or before 1965,
 * eligible for direct public-domain Wikipedia REST summary portrait lookup.
 */
export function isHistoricalPublicDomainComposer(deathYear: number | null | undefined): boolean {
  return (
    typeof deathYear === 'number' &&
    Number.isFinite(deathYear) &&
    deathYear <= MAX_PUBLIC_DOMAIN_DEATH_YEAR
  );
}

/**
 * Legal / IP guardrail (SPEC §6):
 * - Living composers (`deathYear === null | undefined`) are strictly blocked (monogram only).
 * - Historical composers (`deathYear <= 1965`) use direct public-domain summary lookup.
 * - Deceased post-1965 composers (`deathYear > 1965`, e.g. Ginastera, Shostakovich, Britten)
 *   are eligible ONLY via strict Wikimedia Commons free-license verification.
 */
export function isPortraitEligible(deathYear: number | null | undefined): boolean {
  return typeof deathYear === 'number' && Number.isFinite(deathYear);
}

/**
 * Derives a crisp 1–2 letter editorial monogram from a composer's display name
 * (e.g. "Ludwig van Beethoven" -> "LB", "Johann Sebastian Bach" -> "JB").
 */
export function getComposerMonogram(name: string | null | undefined): string {
  const cleaned = (name ?? '').trim();
  if (!cleaned) return '·';

  const tokens = cleaned
    .replace(/\([^)]*\)/g, ' ')
    .split(/[\s,]+/)
    .map((part) => part.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
    .filter(Boolean);

  if (tokens.length === 0) return '·';
  if (tokens.length === 1) {
    const chars = Array.from(tokens[0]);
    return chars.slice(0, 2).join('').toUpperCase();
  }

  const firstToken = tokens[0];
  let lastToken = tokens[tokens.length - 1];
  for (let i = tokens.length - 1; i >= 1; i--) {
    if (!NAME_PARTICLES.has(tokens[i].toLowerCase())) {
      lastToken = tokens[i];
      break;
    }
  }

  const firstInitial = Array.from(firstToken)[0] ?? '';
  const lastInitial = Array.from(lastToken)[0] ?? '';
  return `${firstInitial}${lastInitial}`.toUpperCase() || '·';
}

/**
 * Synchronously checks the in-memory and persisted localStorage cache for a composer portrait.
 */
export function getCachedComposerPortrait(
  canonicalName: string | null | undefined,
  deathYear: number | null | undefined,
): { hit: boolean; url: string | null } {
  if (!canonicalName || !isPortraitEligible(deathYear)) {
    return { hit: true, url: null };
  }

  if (!isHistoricalPublicDomainComposer(deathYear)) {
    return getCachedWikimediaThumbnail(canonicalName);
  }

  hydrateStorageOnce();
  const key = buildCacheKey(canonicalName);
  if (!key) return { hit: true, url: null };

  const cached = memoryCache.get(key);
  if (!cached) return { hit: false, url: null };

  if (cached.expiresAt <= Date.now()) {
    memoryCache.delete(key);
    return { hit: false, url: null };
  }

  return { hit: true, url: cached.url };
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted'))
  );
}

/**
 * Fetches a composer portrait thumbnail URL:
 * - Living composers (`deathYear === null`): strictly returns `null` without network calls.
 * - Historical composers (`deathYear <= 1965`): Wikipedia REST summary `thumbnail.source`
 *   (never biographies or extracts), cached in memory and localStorage for 30 days.
 * - Deceased post-1965 composers (`deathYear > 1965`): strictly verifies free license
 *   (`Public domain`, `PD`, `CC0`, `CC BY`, `CC BY-SA`) via Wikimedia Commons API before display.
 */
export async function fetchComposerPortrait(
  canonicalName: string,
  deathYear: number | null | undefined,
  signal?: AbortSignal,
): Promise<string | null> {
  const trimmedName = canonicalName.trim();
  if (!trimmedName || !isPortraitEligible(deathYear)) {
    return null;
  }

  if (signal?.aborted) {
    return null;
  }

  if (!isHistoricalPublicDomainComposer(deathYear)) {
    return fetchVerifiedWikimediaThumbnail(trimmedName, {
      allowLiveFallbackForPublicDomain: false,
      signal,
    });
  }

  const cached = getCachedComposerPortrait(trimmedName, deathYear);
  if (cached.hit) {
    return cached.url;
  }

  const key = buildCacheKey(trimmedName);
  if (!key) return null;

  let active = inFlightRequests.get(key);
  if (!active) {
    const controller = new AbortController();
    const endpoint = `${WIKIPEDIA_SUMMARY_BASE}${encodeURIComponent(trimmedName)}`;

    const requestPromise = (async (): Promise<string | null> => {
      let timedOut = false;
      const timeoutId =
        typeof setTimeout === 'function'
          ? setTimeout(() => {
              timedOut = true;
              controller.abort();
            }, REQUEST_TIMEOUT_MS)
          : null;

      try {
        if (typeof fetch !== 'function') {
          return null;
        }
        const response = await fetch(endpoint, {
          method: 'GET',
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
          },
        });

        if (!response.ok) {
          // Definitive not-found / gone -> persist negative result so we don't retry indefinitely
          if (response.status === 404 || response.status === 410) {
            const negEntry: CachedPortraitEntry = {
              url: null,
              expiresAt: Date.now() + PORTRAIT_CACHE_TTL_MS,
            };
            memoryCache.set(key, negEntry);
            persistCacheEntry(key, negEntry);
          } else {
            memoryCache.set(key, {
              url: null,
              expiresAt: Date.now() + NETWORK_ERROR_MEMORY_TTL_MS,
            });
          }
          return null;
        }

        const payload = (await response.json()) as WikipediaSummaryPayload | null;
        const rawSource = payload?.thumbnail?.source;
        const portraitUrl = isValidImageUrl(rawSource) ? rawSource.trim() : null;

        const entry: CachedPortraitEntry = {
          url: portraitUrl,
          expiresAt: Date.now() + PORTRAIT_CACHE_TTL_MS,
        };
        memoryCache.set(key, entry);
        persistCacheEntry(key, entry);
        return portraitUrl;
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

export function clearComposerPortraitCache(): void {
  memoryCache.clear();
  storageHydrated = true;
  clearWikimediaMediaCache();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(COMPOSER_PORTRAIT_STORAGE_KEY);
    } catch {
      // Ignore storage access failures in restricted environments
    }
  }
}

export function __resetComposerPortraitCacheForTest(): void {
  for (const req of inFlightRequests.values()) {
    req.controller.abort();
  }
  inFlightRequests.clear();
  memoryCache.clear();
  storageHydrated = false;
}
