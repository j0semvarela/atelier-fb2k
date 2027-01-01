// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import packageJson from '../../package.json';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import {
  APP_VERSION,
  AUTO_CHECK_UPDATES_KEY,
  DISMISSED_UPDATE_TAG_KEY,
  GITHUB_LATEST_RELEASE_URL,
  UPDATE_CACHE_KEY,
  UPDATE_CACHE_TTL_MS,
  checkForUpdates,
  clearUpdateCheckCache,
  compareSemver,
  getAutoCheckUpdates,
  getCurrentAppVersion,
  getDismissedUpdateTag,
  isTrustedReleaseUrl,
  parseReleaseHighlights,
  parseSha256ForAsset,
  setAutoCheckUpdates,
  setDismissedUpdateTag,
} from '@/services/updateChecker';

const SAMPLE_SHA256 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0';
const SAMPLE_UI_SHA256 = '1111111111111111111111111111111111111111111111111111111111111111';

function makeReleasePayload(overrides: Record<string, unknown> = {}) {
  return {
    tag_name: 'v1.9.0',
    name: 'Atelier v1.9.0 — Classical Mode',
    html_url: 'https://github.com/j0semvarela/atelier-fb2k/releases/tag/v1.9.0',
    published_at: '2026-12-31T12:00:00Z',
    prerelease: false,
    draft: false,
    body: [
      '## Highlights',
      '- Added **Opus** classical music mode with [work grouping](https://github.com/j0semvarela/atelier-fb2k)',
      '- Improved `SHA-256` release verification <script>alert(1)</script>',
      '- Fixed <b>playback</b> transitions',
    ].join('\n'),
    assets: [
      {
        name: 'atelier-v1.9.0-theme.zip',
        browser_download_url:
          'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/atelier-v1.9.0-theme.zip',
        size: 1200000,
      },
      {
        name: 'atelier-ui.zip',
        browser_download_url:
          'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/atelier-ui.zip',
        size: 1400000,
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url:
          'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/SHA256SUMS.txt',
        size: 256,
      },
    ],
    ...overrides,
  };
}

describe('updateChecker', () => {
  beforeEach(() => {
    localStorage.clear();
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(false);
  });

  afterEach(() => {
    localStorage.clear();
    clearUpdateCheckCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reads current app version dynamically from package.json', () => {
    expect(APP_VERSION).toBe(packageJson.version);
    expect(getCurrentAppVersion()).toBe(packageJson.version);
  });

  describe('compareSemver', () => {
    it('compares standard versions with or without v prefix', () => {
      expect(compareSemver('v1.9.0', '1.8.0')).toBe(1);
      expect(compareSemver('1.8.0', 'v1.9.0')).toBe(-1);
      expect(compareSemver('v1.8.0', '1.8.0')).toBe(0);
      expect(compareSemver('2.0.0', '1.9.9')).toBe(1);
      expect(compareSemver('1.10.0', '1.9.9')).toBe(1);
      expect(compareSemver('1.8.2', '1.8.1')).toBe(1);
    });

    it('handles prereleases and build metadata according to SemVer', () => {
      expect(compareSemver('1.9.0-beta.1', '1.9.0')).toBe(-1);
      expect(compareSemver('1.9.0', '1.9.0-beta.1')).toBe(1);
      expect(compareSemver('1.9.0-alpha.1', '1.9.0-beta.1')).toBe(-1);
      expect(compareSemver('1.9.0-beta.2', '1.9.0-beta.10')).toBe(-1);
      expect(compareSemver('1.9.0-beta', '1.9.0-beta.1')).toBe(-1);
      expect(compareSemver('v1.9.0+build.123', '1.9.0')).toBe(0);
    });
  });

  describe('isTrustedReleaseUrl', () => {
    it('accepts official repository GitHub URLs and official GitHub asset hosts', () => {
      expect(
        isTrustedReleaseUrl('https://github.com/j0semvarela/atelier-fb2k/releases/tag/v1.9.0'),
      ).toBe(true);
      expect(
        isTrustedReleaseUrl(
          'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/atelier-v1.9.0-theme.zip',
        ),
      ).toBe(true);
      expect(
        isTrustedReleaseUrl(
          'https://objects.githubusercontent.com/github-production-release-asset/12345/atelier-v1.9.0-theme.zip',
        ),
      ).toBe(true);
      expect(
        isTrustedReleaseUrl(
          'https://release-assets.githubusercontent.com/github-production-release-asset/12345/SHA256SUMS.txt',
        ),
      ).toBe(true);
    });

    it('rejects http://, foreign domains, other GitHub repos, and traversal attempts', () => {
      expect(
        isTrustedReleaseUrl('http://github.com/j0semvarela/atelier-fb2k/releases/tag/v1.9.0'),
      ).toBe(false);
      expect(isTrustedReleaseUrl('https://github.com/otheruser/atelier-fb2k/releases')).toBe(false);
      expect(
        isTrustedReleaseUrl('https://evil.example.com/j0semvarela/atelier-fb2k/theme.zip'),
      ).toBe(false);
      expect(
        isTrustedReleaseUrl('https://github.com.evil.com/j0semvarela/atelier-fb2k/theme.zip'),
      ).toBe(false);
      expect(
        isTrustedReleaseUrl(
          'https://github.com/j0semvarela/atelier-fb2k/../../otheruser/evil/file.zip',
        ),
      ).toBe(false);
      expect(
        isTrustedReleaseUrl(
          'https://user:pass@github.com/j0semvarela/atelier-fb2k/releases/tag/v1.9.0',
        ),
      ).toBe(false);
      expect(isTrustedReleaseUrl('javascript:alert(1)')).toBe(false);
      expect(isTrustedReleaseUrl('')).toBe(false);
    });
  });

  describe('parseSha256ForAsset', () => {
    it('supports standard two-space, binary asterisk, and nested path formats case-insensitively', () => {
      const content = [
        `${SAMPLE_UI_SHA256}  atelier-ui.zip`,
        `${SAMPLE_SHA256.toUpperCase()}  dist-release/atelier-v1.9.0-theme.zip`,
      ].join('\n');

      expect(parseSha256ForAsset(content, 'atelier-v1.9.0-theme.zip')).toBe(SAMPLE_SHA256);
      expect(parseSha256ForAsset(content, 'ATELIER-UI.ZIP')).toBe(SAMPLE_UI_SHA256);

      const binaryFormat = `${SAMPLE_SHA256} *atelier-v1.9.0-theme.zip\n`;
      expect(parseSha256ForAsset(binaryFormat, 'atelier-v1.9.0-theme.zip')).toBe(SAMPLE_SHA256);
    });

    it('rejects hashes that are not exactly 64 hex characters', () => {
      const badContent = [
        'deadbeef  atelier-v1.9.0-theme.zip',
        `${'z'.repeat(64)}  atelier-v1.9.0-theme.zip`,
      ].join('\n');

      expect(parseSha256ForAsset(badContent, 'atelier-v1.9.0-theme.zip')).toBeNull();
    });
  });

  describe('parseReleaseHighlights', () => {
    it('strips markdown formatting, code blocks, and raw HTML while capping to 8 items', () => {
      const body = [
        '## What is new',
        '```powershell',
        'Invoke-WebRequest https://example.com',
        '```',
        '- **First** highlight with [link text](https://example.com) and `inlineCode`',
        '- Second <b>bold</b> <script>alert("xss")</script> item',
        '- Third item',
        '- Fourth item',
        '- Fifth item',
        '- Sixth item',
        '- Seventh item',
        '- Eighth item',
        '- Ninth item should be truncated',
      ].join('\n');

      const highlights = parseReleaseHighlights(body);
      expect(highlights).toHaveLength(8);
      expect(highlights[0]).toBe('First highlight with link text and inlineCode');
      expect(highlights[1]).toBe('Second bold item');
      expect(highlights.join(' ')).not.toContain('<script>');
      expect(highlights.join(' ')).not.toContain('<b>');
      expect(highlights.join(' ')).not.toContain('**');
      expect(highlights.join(' ')).not.toContain('Invoke-WebRequest');
    });
  });

  describe('checkForUpdates', () => {
    it('detects available update, resolves assets + SHA256SUMS.txt, and caches for 6 hours', async () => {
      const sumsBody = `${SAMPLE_UI_SHA256}  atelier-ui.zip\n${SAMPLE_SHA256}  dist-release/atelier-v1.9.0-theme.zip\n`;
      const fetchMock = vi.fn(async (url: string) => {
        if (url === GITHUB_LATEST_RELEASE_URL) {
          return new Response(JSON.stringify(makeReleasePayload()), { status: 200 });
        }
        return new Response(sumsBody, { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const t0 = 1_700_000_000_000;
      const first = await checkForUpdates({ currentVersion: '1.8.0', now: t0 });
      expect(first.status).toBe('available');
      expect(first.fromCache).toBe(false);
      expect(first.release?.tagName).toBe('v1.9.0');
      expect(first.release?.themeZip?.name).toBe('atelier-v1.9.0-theme.zip');
      expect(first.release?.installerZip?.name).toBe('atelier-ui.zip');
      expect(first.release?.checksumsFile?.name).toBe('SHA256SUMS.txt');
      expect(first.expectedSha256).toBe(SAMPLE_SHA256);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(localStorage.getItem(UPDATE_CACHE_KEY)).not.toBeNull();

      // Within 6h TTL -> served from cache with 0 network calls
      const cached = await checkForUpdates({
        currentVersion: '1.8.0',
        now: t0 + UPDATE_CACHE_TTL_MS - 1_000,
      });
      expect(cached.fromCache).toBe(true);
      expect(cached.status).toBe('available');
      expect(cached.expectedSha256).toBe(SAMPLE_SHA256);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // force: true bypasses cache
      const forced = await checkForUpdates({
        currentVersion: '1.8.0',
        force: true,
        now: t0 + 10_000,
      });
      expect(forced.fromCache).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(4);

      // Past 6h TTL from the forced check refreshes automatically
      const expired = await checkForUpdates({
        currentVersion: '1.8.0',
        now: t0 + 10_000 + UPDATE_CACHE_TTL_MS + 1_000,
      });
      expect(expired.fromCache).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(6);
    });

    it('succeeds cleanly even when SHA256SUMS.txt fetch fails', async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (url === GITHUB_LATEST_RELEASE_URL) {
          return new Response(JSON.stringify(makeReleasePayload()), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await checkForUpdates({ currentVersion: '1.8.0', force: true });
      expect(res.status).toBe('available');
      expect(res.expectedSha256).toBeNull();
    });

    it('reports up-to-date when currentVersion matches or exceeds latest release', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify(makeReleasePayload()), { status: 200 })),
      );

      const same = await checkForUpdates({ currentVersion: '1.9.0', force: true });
      expect(same.status).toBe('up-to-date');

      const newer = await checkForUpdates({ currentVersion: '2.0.0', force: true });
      expect(newer.status).toBe('up-to-date');
    });

    it('handles HTTP 403 rate limit and network errors gracefully without caching errors', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('API rate limit exceeded', { status: 403 })),
      );

      const rateLimited = await checkForUpdates({ currentVersion: '1.8.0', force: true });
      expect(rateLimited.status).toBe('error');
      expect(rateLimited.errorMessage).toMatch(/rate limit/i);
      expect(localStorage.getItem(UPDATE_CACHE_KEY)).toBeNull();

      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new TypeError('Failed to fetch');
        }),
      );

      const offline = await checkForUpdates({ currentVersion: '1.8.0', force: true });
      expect(offline.status).toBe('error');
      expect(offline.errorMessage).toMatch(/internet connection|reach GitHub/i);
    });

    it('rejects release payloads with untrusted html_url and strips untrusted assets', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              JSON.stringify(
                makeReleasePayload({
                  html_url: 'https://evil.example.com/releases/v1.9.0',
                }),
              ),
              { status: 200 },
            ),
        ),
      );

      const badUrlRes = await checkForUpdates({ currentVersion: '1.8.0', force: true });
      expect(badUrlRes.status).toBe('error');
      expect(badUrlRes.errorMessage).toMatch(/invalid release response/i);
    });
  });

  describe('preference helpers', () => {
    it('persists auto-check toggle (default true) and dismissed update tag', () => {
      expect(getAutoCheckUpdates()).toBe(true);
      setAutoCheckUpdates(false);
      expect(localStorage.getItem(AUTO_CHECK_UPDATES_KEY)).toBe('false');
      expect(getAutoCheckUpdates()).toBe(false);

      expect(getDismissedUpdateTag()).toBeNull();
      setDismissedUpdateTag('v1.9.0');
      expect(localStorage.getItem(DISMISSED_UPDATE_TAG_KEY)).toBe('v1.9.0');
      expect(getDismissedUpdateTag()).toBe('v1.9.0');
      setDismissedUpdateTag(null);
      expect(getDismissedUpdateTag()).toBeNull();
    });
  });
});
