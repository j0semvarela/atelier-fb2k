// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INSTRUMENT_PHOTO_PAGES,
  PERIOD_ART_PAGES,
  WIKIMEDIA_CACHE_TTL_MS,
  WIKIMEDIA_MEDIA_STORAGE_KEY,
  __resetWikimediaMediaCacheForTest,
  clearWikimediaMediaCache,
  fetchVerifiedWikimediaThumbnail,
  getCachedWikimediaThumbnail,
  getInstrumentPhotoPage,
  getPeriodArtPage,
  isVerifiedFreeLicense,
} from '@/classical/wikimediaMedia';

describe('wikimediaMedia — Verified Free-License Wikimedia Commons Lookup & TTL Cache', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    __resetWikimediaMediaCacheForTest();
  });

  afterEach(() => {
    __resetWikimediaMediaCacheForTest();
    window.localStorage.clear();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('strictly accepts free licenses and rejects non-free, copyrighted, or missing licenses', () => {
    // Accepted free licenses
    expect(isVerifiedFreeLicense('Public domain')).toBe(true);
    expect(isVerifiedFreeLicense('PD')).toBe(true);
    expect(isVerifiedFreeLicense('PD-old-70')).toBe(true);
    expect(isVerifiedFreeLicense('CC0')).toBe(true);
    expect(isVerifiedFreeLicense('CC0 1.0')).toBe(true);
    expect(isVerifiedFreeLicense('CC BY 4.0')).toBe(true);
    expect(isVerifiedFreeLicense('CC BY-SA 4.0')).toBe(true);
    expect(isVerifiedFreeLicense('CC-BY-3.0')).toBe(true);

    // Strictly rejected licenses
    expect(isVerifiedFreeLicense('All rights reserved')).toBe(false);
    expect(isVerifiedFreeLicense('Fair use')).toBe(false);
    expect(isVerifiedFreeLicense('Non-free promotional')).toBe(false);
    expect(isVerifiedFreeLicense('CC BY-NC 4.0')).toBe(false);
    expect(isVerifiedFreeLicense('CC BY-ND 3.0')).toBe(false);
    expect(isVerifiedFreeLicense('Copyrighted')).toBe(false);
    expect(isVerifiedFreeLicense('')).toBe(false);
    expect(isVerifiedFreeLicense(null)).toBe(false);
    expect(isVerifiedFreeLicense(undefined)).toBe(false);
  });

  it('verifies two-step pageimage -> File extmetadata license and caches positive results for 30 days', async () => {
    const verifiedThumb = 'https://upload.wikimedia.org/wikipedia/commons/thumb/violin-bw.jpg';
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('titles=Violin')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '100': {
                  pageimage: 'Violin_VL100.png',
                  thumbnail: { source: verifiedThumb },
                },
              },
            },
          }),
        };
      }
      if (url.includes('File%3AViolin_VL100.png')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '200': {
                  imageinfo: [
                    {
                      url: verifiedThumb,
                      extmetadata: {
                        LicenseShortName: { value: 'CC BY-SA 4.0' },
                      },
                    },
                  ],
                },
              },
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await fetchVerifiedWikimediaThumbnail('Violin');
    expect(first).toBe(verifiedThumb);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Memory cache hit -> zero additional network requests
    const second = await fetchVerifiedWikimediaThumbnail('Violin');
    expect(second).toBe(verifiedThumb);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Hydrates from localStorage after memory reset
    const persistedRaw = window.localStorage.getItem(WIKIMEDIA_MEDIA_STORAGE_KEY);
    expect(persistedRaw).toContain(verifiedThumb);

    __resetWikimediaMediaCacheForTest();
    expect(getCachedWikimediaThumbnail('Violin')).toEqual({ hit: true, url: verifiedThumb });
    const third = await fetchVerifiedWikimediaThumbnail('Violin');
    expect(third).toBe(verifiedThumb);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects images with All rights reserved or missing license and caches negative result', async () => {
    const blockedThumb = 'https://upload.wikimedia.org/wikipedia/en/thumb/fair-use.jpg';
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('titles=Copyrighted+Subject')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '301': {
                  pageimage: 'Copyrighted_Photo.jpg',
                  thumbnail: { source: blockedThumb },
                },
              },
            },
          }),
        };
      }
      if (url.includes('File%3ACopyrighted_Photo.jpg')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '302': {
                  imageinfo: [
                    {
                      url: blockedThumb,
                      extmetadata: {
                        LicenseShortName: { value: 'All rights reserved' },
                      },
                    },
                  ],
                },
              },
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          query: {
            pages: {
              '401': {
                imageinfo: [
                  {
                    url: blockedThumb,
                    extmetadata: {},
                  },
                ],
              },
            },
          },
        }),
      };
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(fetchVerifiedWikimediaThumbnail('Copyrighted Subject')).resolves.toBeNull();
    // Negative result cached -> no re-fetch
    await expect(fetchVerifiedWikimediaThumbnail('Copyrighted Subject')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Missing license field -> strictly rejected
    await expect(fetchVerifiedWikimediaThumbnail('File:NoLicense.jpg')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('expires cached entries after TTL and falls back cleanly on network errors or abort', async () => {
    const expiredEntry = {
      'grand piano': {
        url: 'https://upload.wikimedia.org/wikipedia/commons/old.jpg',
        expiresAt: Date.now() - 1000,
      },
    };
    window.localStorage.setItem(WIKIMEDIA_MEDIA_STORAGE_KEY, JSON.stringify(expiredEntry));

    expect(getCachedWikimediaThumbnail('Grand piano')).toEqual({ hit: false, url: null });
    expect(WIKIMEDIA_CACHE_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);

    // Network failure returns null without throwing
    const failingFetch = vi.fn().mockRejectedValue(new TypeError('Offline'));
    globalThis.fetch = failingFetch as unknown as typeof fetch;
    await expect(fetchVerifiedWikimediaThumbnail('Grand piano')).resolves.toBeNull();

    // Aborted signal returns null immediately without calling fetch
    failingFetch.mockClear();
    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchVerifiedWikimediaThumbnail('Cello', { signal: controller.signal }),
    ).resolves.toBeNull();
    expect(failingFetch).not.toHaveBeenCalled();

    clearWikimediaMediaCache();
    expect(window.localStorage.getItem(WIKIMEDIA_MEDIA_STORAGE_KEY)).toBeNull();
  });

  it('maps classical periods and performer instruments cleanly (omitting photo for contemporary)', () => {
    expect(PERIOD_ART_PAGES.baroque).toBe('The Music Lesson');
    expect(PERIOD_ART_PAGES.romantic).toBe('Wanderer above the Sea of Fog');
    expect(getPeriodArtPage('contemporary')).toBeNull();
    expect(getPeriodArtPage('unknown')).toBeNull();
    expect(getPeriodArtPage('baroque')).toBe('The Music Lesson');

    expect(INSTRUMENT_PHOTO_PAGES.Violin).toBe('Violin');
    expect(INSTRUMENT_PHOTO_PAGES.Piano).toBe('Grand piano');
    expect(getInstrumentPhotoPage('Orchestra / Ensemble')).toBe('Symphony orchestra');
    expect(getInstrumentPhotoPage('Conductor')).toBe('Conducting');
    expect(getInstrumentPhotoPage('violin')).toBe('Violin');
  });
});
