// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMPOSER_PORTRAIT_STORAGE_KEY,
  MAX_PUBLIC_DOMAIN_DEATH_YEAR,
  __resetComposerPortraitCacheForTest,
  clearComposerPortraitCache,
  fetchComposerPortrait,
  getCachedComposerPortrait,
  getComposerMonogram,
  isHistoricalPublicDomainComposer,
  isPortraitEligible,
} from '@/classical/composerPortraits';
import { __resetWikimediaMediaCacheForTest } from '@/classical/wikimediaMedia';

describe('composerPortraits — Legal Guardrails, Verified Free Licenses & Caching', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    __resetComposerPortraitCacheForTest();
    __resetWikimediaMediaCacheForTest();
  });

  afterEach(() => {
    __resetComposerPortraitCacheForTest();
    __resetWikimediaMediaCacheForTest();
    window.localStorage.clear();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('strictly blocks living composers while routing historical (<= 1965) and post-1965 deceased composers safely', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    expect(MAX_PUBLIC_DOMAIN_DEATH_YEAR).toBe(1965);
    expect(isPortraitEligible(null)).toBe(false);
    expect(isPortraitEligible(undefined)).toBe(false);
    expect(isPortraitEligible(1983)).toBe(true);
    expect(isPortraitEligible(1965)).toBe(true);

    expect(isHistoricalPublicDomainComposer(null)).toBe(false);
    expect(isHistoricalPublicDomainComposer(1983)).toBe(false);
    expect(isHistoricalPublicDomainComposer(1966)).toBe(false);
    expect(isHistoricalPublicDomainComposer(1965)).toBe(true);
    expect(isHistoricalPublicDomainComposer(1911)).toBe(true);

    // Living composer (Arvo Pärt, deathYear === null) -> strictly blocked, zero requests
    await expect(fetchComposerPortrait('Arvo Pärt', null)).resolves.toBeNull();
    await expect(fetchComposerPortrait('Thomas Adès', undefined)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('verifies free license on Wikimedia Commons for post-1965 deceased composers (e.g. Alberto Ginastera) and rejects non-free images', async () => {
    const ginasteraUrl = 'https://upload.wikimedia.org/wikipedia/commons/thumb/ginastera-pd.jpg';
    const copyrightedUrl = 'https://upload.wikimedia.org/wikipedia/en/thumb/copyrighted.jpg';

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('titles=Alberto+Ginastera')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '10': {
                  pageimage: 'Alberto_Ginastera.jpg',
                  thumbnail: { source: ginasteraUrl },
                },
              },
            },
          }),
        };
      }
      if (url.includes('File%3AAlberto_Ginastera.jpg')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '11': {
                  imageinfo: [
                    {
                      url: ginasteraUrl,
                      extmetadata: {
                        LicenseShortName: { value: 'Public domain' },
                      },
                    },
                  ],
                },
              },
            },
          }),
        };
      }
      if (url.includes('titles=Dmitri+Shostakovich')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '20': {
                  pageimage: 'Shostakovich_FairUse.jpg',
                  thumbnail: { source: copyrightedUrl },
                },
              },
            },
          }),
        };
      }
      if (url.includes('File%3AShostakovich_FairUse.jpg')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '21': {
                  imageinfo: [
                    {
                      url: copyrightedUrl,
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
      return { ok: false, status: 404 };
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // Post-1965 composer with verified Public domain license -> allowed
    await expect(fetchComposerPortrait('Alberto Ginastera', 1983)).resolves.toBe(ginasteraUrl);
    // Post-1965 composer with All rights reserved -> strictly blocked (falls back to monogram)
    await expect(fetchComposerPortrait('Dmitri Shostakovich', 1975)).resolves.toBeNull();
  });

  it('fetches thumbnail.source from Wikipedia REST summary for historical composers, caches in memory and localStorage, and ignores biographies', async () => {
    const portraitUrl = 'https://upload.wikimedia.org/wikipedia/commons/thumb/mahler-portrait.jpg';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        title: 'Gustav Mahler',
        extract: 'Third-party biography text that must never be stored or displayed.',
        thumbnail: {
          source: portraitUrl,
          width: 320,
          height: 400,
        },
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await fetchComposerPortrait('Gustav Mahler', 1911);
    expect(first).toBe(portraitUrl);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://en.wikipedia.org/api/rest_v1/page/summary/Gustav%20Mahler',
      expect.objectContaining({
        method: 'GET',
        signal: expect.any(AbortSignal),
      }),
    );

    // Memory cache hit — zero additional network calls
    const second = await fetchComposerPortrait('Gustav Mahler', 1911);
    expect(second).toBe(portraitUrl);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Verify localStorage persistence (stores only url + expiresAt, never extract/bio)
    const persistedRaw = window.localStorage.getItem(COMPOSER_PORTRAIT_STORAGE_KEY);
    expect(persistedRaw).toBeTruthy();
    expect(persistedRaw).toContain(portraitUrl);
    expect(persistedRaw).not.toContain('Third-party biography');

    // Reset memory cache only -> should hydrate cleanly from localStorage without fetching
    __resetComposerPortraitCacheForTest();
    expect(getCachedComposerPortrait('Gustav Mahler', 1911)).toEqual({
      hit: true,
      url: portraitUrl,
    });
    const third = await fetchComposerPortrait('Gustav Mahler', 1911);
    expect(third).toBe(portraitUrl);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('caches definitive negative responses (404 / missing thumbnail) so they are not retried indefinitely', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ title: 'No Image Composer' }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(fetchComposerPortrait('Unknown Historical Composer', 1800)).resolves.toBeNull();
    await expect(fetchComposerPortrait('Unknown Historical Composer', 1800)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(fetchComposerPortrait('No Image Composer', 1750)).resolves.toBeNull();
    await expect(fetchComposerPortrait('No Image Composer', 1750)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back cleanly to null on network errors and aborted signals', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(fetchComposerPortrait('Ludwig van Beethoven', 1827)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Pre-aborted signal returns null immediately without hitting fetch
    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchComposerPortrait('Johann Sebastian Bach', 1750, controller.signal),
    ).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('builds refined editorial monograms and clears cache cleanly', () => {
    expect(getComposerMonogram('Ludwig van Beethoven')).toBe('LB');
    expect(getComposerMonogram('Johann Sebastian Bach')).toBe('JB');
    expect(getComposerMonogram('Gustav Mahler')).toBe('GM');
    expect(getComposerMonogram('Frédéric Chopin')).toBe('FC');
    expect(getComposerMonogram('Vivaldi')).toBe('VI');
    expect(getComposerMonogram('')).toBe('·');

    window.localStorage.setItem(
      COMPOSER_PORTRAIT_STORAGE_KEY,
      '{"test":{"url":null,"expiresAt":9999999999999}}',
    );
    clearComposerPortraitCache();
    expect(window.localStorage.getItem(COMPOSER_PORTRAIT_STORAGE_KEY)).toBeNull();
  });
});
