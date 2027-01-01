// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import type { AppReleaseInfo } from '@/services/updateChecker';
import {
  buildPowerShellUpdateCommand,
  detectUpdateCapabilities,
  installReleaseUpdate,
  openThemeFolder,
  openTrustedUrl,
} from '@/services/updateInstaller';

const VALID_SHA256 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0';

function makeRelease(overrides: Partial<AppReleaseInfo> = {}): AppReleaseInfo {
  return {
    tagName: 'v1.9.0',
    version: '1.9.0',
    name: 'Atelier v1.9.0',
    htmlUrl: 'https://github.com/j0semvarela/atelier-fb2k/releases/tag/v1.9.0',
    publishedAt: '2026-12-31T12:00:00Z',
    prerelease: false,
    highlights: ['Added Opus classical mode'],
    themeZip: {
      name: 'atelier-v1.9.0-theme.zip',
      downloadUrl:
        'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/atelier-v1.9.0-theme.zip',
      size: 1_250_000,
    },
    installerZip: {
      name: 'atelier-ui.zip',
      downloadUrl:
        'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/atelier-ui.zip',
      size: 1_500_000,
    },
    checksumsFile: {
      name: 'SHA256SUMS.txt',
      downloadUrl:
        'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/SHA256SUMS.txt',
      size: 256,
    },
    expectedSha256: VALID_SHA256,
    ...overrides,
  };
}

describe('updateInstaller', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('buildPowerShellUpdateCommand', () => {
    it('generates a verified PowerShell command with Get-FileHash, exact SHA-256, trusted URL, and F5 prompt', () => {
      const release = makeRelease();
      const cmd = buildPowerShellUpdateCommand(release, 'atelier');

      expect(cmd).toContain('Get-FileHash -LiteralPath $zip -Algorithm SHA256');
      expect(cmd).toContain(VALID_SHA256);
      expect(cmd).toContain(release.themeZip!.downloadUrl);
      expect(cmd).toContain("'atelier'");
      expect(cmd).toContain('Press F5 in foobar2000 to reload.');
      expect(cmd).not.toContain('\n');
    });

    it('falls back to downloading SHA256SUMS.txt when direct hash is omitted', () => {
      const release = makeRelease({ expectedSha256: null });
      const cmd = buildPowerShellUpdateCommand(release);

      expect(cmd).toContain(release.checksumsFile!.downloadUrl);
      expect(cmd).toContain('Get-FileHash -LiteralPath $zip -Algorithm SHA256');
    });

    it('escapes single quotes in explicit targetDirectory cleanly', () => {
      const release = makeRelease();
      const cmd = buildPowerShellUpdateCommand(release, {
        themeSlot: 'atelier',
        expectedSha256: VALID_SHA256,
        targetDirectory: "C:\\Users\\O'Brien\\AppData\\Roaming\\foobar2000-v2\\webview-ui\\atelier",
      });

      expect(cmd).toContain(
        "$dest='C:\\Users\\O''Brien\\AppData\\Roaming\\foobar2000-v2\\webview-ui\\atelier'",
      );
    });

    it('rejects untrusted URLs, malformed hashes, missing verification data, and unsafe theme slots', () => {
      const untrustedTheme = makeRelease({
        themeZip: {
          name: 'atelier-v1.9.0-theme.zip',
          downloadUrl: 'https://evil.example.com/atelier-v1.9.0-theme.zip',
          size: 100,
        },
      });
      expect(() => buildPowerShellUpdateCommand(untrustedTheme)).toThrow(/trusted theme zip/i);

      const httpTheme = makeRelease({
        themeZip: {
          name: 'atelier-v1.9.0-theme.zip',
          downloadUrl:
            'http://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/atelier-v1.9.0-theme.zip',
          size: 100,
        },
      });
      expect(() => buildPowerShellUpdateCommand(httpTheme)).toThrow(/trusted theme zip/i);

      const badHashRelease = makeRelease({ expectedSha256: 'not-a-valid-sha256; whoami' });
      expect(() => buildPowerShellUpdateCommand(badHashRelease)).toThrow(/SHA-256/i);

      const shortHashRelease = makeRelease({ expectedSha256: 'deadbeef' });
      expect(() => buildPowerShellUpdateCommand(shortHashRelease)).toThrow(/SHA-256/i);

      const noVerificationRelease = makeRelease({
        expectedSha256: null,
        checksumsFile: null,
      });
      expect(() => buildPowerShellUpdateCommand(noVerificationRelease)).toThrow(/SHA-256/i);

      const validRelease = makeRelease();
      expect(() => buildPowerShellUpdateCommand(validRelease, 'atelier; calc.exe')).toThrow(
        /theme slot/i,
      );
      expect(() => buildPowerShellUpdateCommand(validRelease, '../evil')).toThrow(/theme slot/i);
      expect(() => buildPowerShellUpdateCommand(validRelease, 'CON')).toThrow(/theme slot/i);
    });
  });

  describe('openTrustedUrl', () => {
    it('blocks untrusted URLs without calling shell.openExternal or window.open', async () => {
      fbMock.isAvailable.mockReturnValue(true);
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

      const ok = await openTrustedUrl('https://evil.example.com/payload.zip');
      expect(ok).toBe(false);
      expect(fbMock.shell.openExternal).not.toHaveBeenCalled();
      expect(openSpy).not.toHaveBeenCalled();
    });

    it('uses shell.openExternal when host is available and falls back to window.open standalone', async () => {
      const trusted = 'https://github.com/j0semvarela/atelier-fb2k/releases/tag/v1.9.0';
      fbMock.isAvailable.mockReturnValue(true);
      expect(await openTrustedUrl(trusted)).toBe(true);
      expect(fbMock.shell.openExternal).toHaveBeenCalledWith(trusted);

      fbMock.isAvailable.mockReturnValue(false);
      const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);
      expect(await openTrustedUrl(trusted)).toBe(true);
      expect(openSpy).toHaveBeenCalledWith(trusted, '_blank', 'noopener,noreferrer');
    });
  });

  describe('detectUpdateCapabilities & openThemeFolder', () => {
    it('reports assisted mode when standalone', async () => {
      fbMock.isAvailable.mockReturnValue(false);
      const caps = await detectUpdateCapabilities();
      expect(caps.mode).toBe('assisted');
      expect(caps.canInstallNatively).toBe(false);
      expect(caps.canOpenThemeFolder).toBe(false);
    });

    it('reports native mode when host serves a local template folder', async () => {
      fbMock.isAvailable.mockReturnValue(true);
      fbMock.webview.getSource.mockResolvedValue({
        success: true,
        source: 'activeTemplate',
        directory: 'C:\\Portable\\foobar2000\\profile\\webview-ui\\atelier',
        templateName: 'atelier',
        activeTemplateName: 'atelier',
        templatesDirectory: 'C:\\Portable\\foobar2000\\profile\\webview-ui',
      });

      const caps = await detectUpdateCapabilities();
      expect(caps.mode).toBe('native');
      expect(caps.canInstallNatively).toBe(true);
      expect(caps.canOpenThemeFolder).toBe(true);
      expect(caps.themeDirectory).toBe('C:\\Portable\\foobar2000\\profile\\webview-ui\\atelier');
      expect(caps.themeSlot).toBe('atelier');

      expect(await openThemeFolder(caps.themeDirectory)).toBe(true);
      expect(fbMock.shell.showInExplorer).toHaveBeenCalledWith(
        'C:\\Portable\\foobar2000\\profile\\webview-ui\\atelier',
      );
    });

    it('stays in assisted mode when running from devServer', async () => {
      fbMock.isAvailable.mockReturnValue(true);
      fbMock.webview.getSource.mockResolvedValue({
        success: true,
        source: 'devServer',
        url: 'http://localhost:5173',
        activeTemplateName: 'atelier',
        templatesDirectory: 'C:\\Portable\\foobar2000\\profile\\webview-ui',
      });

      const caps = await detectUpdateCapabilities();
      expect(caps.mode).toBe('assisted');
      expect(caps.canInstallNatively).toBe(false);
      expect(caps.canOpenThemeFolder).toBe(true);
    });
  });

  describe('installReleaseUpdate', () => {
    it('downloads theme zip, verifies SHA-256 via encoded PowerShell spawn, and reloads on exit 0', async () => {
      fbMock.isAvailable.mockReturnValue(true);
      fbMock.webview.getSource.mockResolvedValue({
        success: true,
        source: 'activeTemplate',
        directory: 'C:\\Portable\\foobar2000\\profile\\webview-ui\\atelier',
        templateName: 'atelier',
        activeTemplateName: 'atelier',
        templatesDirectory: 'C:\\Portable\\foobar2000\\profile\\webview-ui',
      });
      const reloadSpy = vi.fn();

      const res = await installReleaseUpdate(makeRelease(), VALID_SHA256, {
        reload: reloadSpy,
      });

      expect(res.ok).toBe(true);
      expect(res.reloaded).toBe(true);
      expect(fbMock.http.download).toHaveBeenCalledTimes(1);
      expect(fbMock.shell.spawn).toHaveBeenCalledWith(
        'powershell.exe',
        expect.objectContaining({
          hidden: true,
          waitForExitMs: 30_000,
          args: expect.arrayContaining(['-EncodedCommand']),
        }),
      );
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    });

    it('aborts without reloading if SHA-256 is missing or verification script fails', async () => {
      fbMock.isAvailable.mockReturnValue(true);
      const reloadSpy = vi.fn();

      const noHash = await installReleaseUpdate(makeRelease({ expectedSha256: null }), null, {
        themeDirectory: 'C:\\Portable\\foobar2000\\profile\\webview-ui\\atelier',
        reload: reloadSpy,
      });
      expect(noHash.ok).toBe(false);
      expect(noHash.reloaded).toBe(false);
      expect(fbMock.http.download).not.toHaveBeenCalled();

      fbMock.shell.spawn.mockResolvedValueOnce({
        success: false,
        error: 'SHA-256 verification failed',
      });
      const failedSpawn = await installReleaseUpdate(makeRelease(), VALID_SHA256, {
        themeDirectory: 'C:\\Portable\\foobar2000\\profile\\webview-ui\\atelier',
        reload: reloadSpy,
      });
      expect(failedSpawn.ok).toBe(false);
      expect(failedSpawn.reloaded).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();
    });
  });
});
