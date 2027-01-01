// @vitest-environment happy-dom
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { PlayerBar } from '@/components/PlayerBar';
import { SettingsModal } from '@/components/SettingsModal';
import {
  STARTUP_UPDATE_CHECK_DELAY_MS,
  useAppUpdates,
  type AppUpdatesState,
} from '@/hooks/useAppUpdates';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import {
  GITHUB_LATEST_RELEASE_URL,
  clearUpdateCheckCache,
  setAutoCheckUpdates,
  type AppReleaseInfo,
} from '@/services/updateChecker';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';

const SAMPLE_SHA256 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0';

let originalClipboardDescriptor: PropertyDescriptor | undefined;

function setMockClipboard(clipboard: { writeText?: (text: string) => Promise<void> } | undefined) {
  Object.defineProperty(navigator, 'clipboard', {
    value: clipboard,
    configurable: true,
    writable: true,
  });
}

function restoreClipboard() {
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
  } else {
    Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'clipboard');
  }
}

function makeRelease(overrides: Partial<AppReleaseInfo> = {}): AppReleaseInfo {
  return {
    tagName: 'v1.9.0',
    version: '1.9.0',
    name: 'Atelier v1.9.0',
    htmlUrl: 'https://github.com/j0semvarela/atelier-fb2k/releases/tag/v1.9.0',
    publishedAt: '2026-12-31T12:00:00Z',
    prerelease: false,
    highlights: [
      'Added Opus classical library mode',
      'Plain text highlight with <img src=x onerror=alert(1)> safely escaped',
    ],
    themeZip: {
      name: 'atelier-v1.9.0-theme.zip',
      downloadUrl:
        'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/atelier-v1.9.0-theme.zip',
      size: 1_200_000,
    },
    installerZip: {
      name: 'atelier-ui.zip',
      downloadUrl:
        'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/atelier-ui.zip',
      size: 1_400_000,
    },
    checksumsFile: {
      name: 'SHA256SUMS.txt',
      downloadUrl:
        'https://github.com/j0semvarela/atelier-fb2k/releases/download/v1.9.0/SHA256SUMS.txt',
      size: 256,
    },
    expectedSha256: SAMPLE_SHA256,
    ...overrides,
  };
}

function makeUpdatesState(overrides: Partial<AppUpdatesState> = {}): AppUpdatesState {
  return {
    currentVersion: '1.8.0',
    status: 'up-to-date',
    release: null,
    expectedSha256: null,
    errorMessage: null,
    lastCheckedAt: Date.UTC(2026, 11, 31, 18, 30, 0),
    autoCheckEnabled: true,
    setAutoCheckEnabled: vi.fn(),
    hasUnseenUpdate: false,
    checkForUpdates: vi.fn(async () => {}),
    markUpdateSeen: vi.fn(),
    ...overrides,
  };
}

function makePlaybackHook(): PlaybackHookResult {
  const track = makeTrack({
    path: 'C:\\Music\\Test\\01.flac',
    title: 'So What',
    artist: 'Miles Davis',
    album: 'Kind of Blue',
    date: '1959',
  });
  return {
    playback: {
      state: 'playing',
      track,
      position: 12,
      duration: 240,
      volume: 100,
      volumeDb: 0,
      isMuted: false,
      order: 'default',
      stopAfterCurrent: false,
      tech: {
        codec: 'FLAC',
        bitDepth: 24,
        sampleRate: 96000,
        bitrate: 2800,
        channels: 2,
        encoding: 'lossless',
        profile: '',
      },
    },
    coverUrl: null,
    palette: DEFAULT_PALETTE,
    outputState: {
      devices: [],
      currentOutputName: 'Default',
      currentDeviceName: 'Speakers',
      currentOutputModule: 'Default',
      bufferLength: 250,
      bitDepth: 24,
      useDither: false,
      useFades: false,
    },
    togglePlayPause: vi.fn(async () => {}),
    nextTrack: vi.fn(async () => {}),
    prevTrack: vi.fn(async () => {}),
    stopPlayback: vi.fn(async () => {}),
    seekTo: vi.fn(async () => {}),
    setVolume: vi.fn(async () => {}),
    setBitPerfectVolume: vi.fn(async () => true),
    toggleMute: vi.fn(async () => {}),
    toggleShuffle: vi.fn(async () => {}),
    cycleRepeat: vi.fn(async () => {}),
    setPlaybackOrder: vi.fn(async () => true),
    toggleStopAfterCurrent: vi.fn(async () => ({ ok: true as const, enabled: false })),
    refreshOutputDevices: vi.fn(async () => {}),
    selectOutputDevice: vi.fn(async () => true),
    setOutputBufferMs: vi.fn(async () => true),
  };
}

describe('App Updates UI & Hook', () => {
  beforeEach(() => {
    originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    localStorage.clear();
    clearUpdateCheckCache();
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(false);
  });

  afterEach(() => {
    localStorage.clear();
    clearUpdateCheckCache();
    restoreClipboard();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe('SettingsModal Updates section', () => {
    it('renders up-to-date state, triggers manual check, and toggles Check for updates on startup', () => {
      const checkForUpdates = vi.fn(async () => {});
      const setAutoCheckEnabled = vi.fn();
      const updates = makeUpdatesState({
        status: 'up-to-date',
        checkForUpdates,
        setAutoCheckEnabled,
      });

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          initialTab="tools"
          updates={updates}
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={vi.fn()}
        />,
      );

      expect(screen.getByText('Atelier v1.8.0')).toBeInTheDocument();
      expect(screen.getByText('Up to date')).toBeInTheDocument();
      expect(screen.getByText(/Last checked/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Check for Updates/i }));
      expect(checkForUpdates).toHaveBeenCalledWith(true);

      const startupSwitch = screen.getByRole('switch', { name: /Check for updates on startup/i });
      expect(startupSwitch).toHaveAttribute('aria-checked', 'true');
      fireEvent.click(startupSwitch);
      expect(setAutoCheckEnabled).toHaveBeenCalledWith(false);
    });

    it('renders available update in assisted mode with plain-text highlights (no raw HTML), SHA-256 tooltip, and Copy PowerShell Updater', async () => {
      const writeText = vi.fn(async () => {});
      setMockClipboard({ writeText });
      const onToast = vi.fn();
      const markUpdateSeen = vi.fn();
      const release = makeRelease();
      const updates = makeUpdatesState({
        status: 'available',
        release,
        expectedSha256: SAMPLE_SHA256,
        hasUnseenUpdate: true,
        markUpdateSeen,
      });

      const { container } = render(
        <SettingsModal
          isOpen
          hasActiveTrack
          initialTab="tools"
          updates={updates}
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={onToast}
        />,
      );

      // Opening Tools & System marks the update badge as seen without hiding the release details
      await waitFor(() => {
        expect(markUpdateSeen).toHaveBeenCalledTimes(1);
      });
      expect(screen.getByText('Update available: v1.9.0')).toBeInTheDocument();
      expect(screen.getByText('Added Opus classical library mode')).toBeInTheDocument();
      // Raw HTML tags must NEVER be injected as DOM nodes
      expect(container.querySelector('.settings-updates-highlights img')).toBeNull();
      expect(screen.getByTitle(`SHA-256: ${SAMPLE_SHA256}`)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Download Theme \(\.zip\)/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Release Notes/i })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Copy PowerShell Updater/i }));
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(1);
      });
      const copiedCommand = (writeText.mock.calls[0] as unknown as [string])[0];
      expect(copiedCommand).toContain('Get-FileHash -LiteralPath $zip -Algorithm SHA256');
      expect(copiedCommand).toContain(SAMPLE_SHA256);
      expect(screen.getByText('Copied')).toBeInTheDocument();
      expect(onToast).toHaveBeenCalledWith('PowerShell updater command copied');
    });

    it('renders Install Update and Open Theme Folder when native mode is supported by the host', async () => {
      fbMock.isAvailable.mockReturnValue(true);
      fbMock.webview.getSource.mockResolvedValue({
        success: true,
        source: 'activeTemplate',
        directory: 'C:\\Portable\\foobar2000\\profile\\webview-ui\\atelier',
        templateName: 'atelier',
        activeTemplateName: 'atelier',
        templatesDirectory: 'C:\\Portable\\foobar2000\\profile\\webview-ui',
      });

      const updates = makeUpdatesState({
        status: 'available',
        release: makeRelease(),
        expectedSha256: SAMPLE_SHA256,
      });

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          initialTab="tools"
          updates={updates}
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Install Update/i })).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /View on GitHub/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Open Theme Folder/i })).toBeInTheDocument();
    });

    it('renders error state cleanly', () => {
      const updates = makeUpdatesState({
        status: 'error',
        errorMessage: 'GitHub API rate limit reached. Try again later.',
      });

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          initialTab="tools"
          updates={updates}
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={vi.fn()}
        />,
      );

      expect(
        screen.getByText('GitHub API rate limit reached. Try again later.'),
      ).toBeInTheDocument();
    });
  });

  describe('PlayerBar update indicator', () => {
    it('shows subtle dot and accessible update label when hasUnseenUpdate is true, and hides them when false', () => {
      const player = makePlaybackHook();
      const { container, rerender } = render(
        <PlayerBar
          player={player}
          cacheVersion={1}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={vi.fn()}
          onOpenSettings={vi.fn()}
          hasUnseenUpdate
          availableUpdateVersion="1.9.0"
        />,
      );

      const settingsBtn = screen.getByRole('button', {
        name: 'Settings (Update v1.9.0 available)',
      });
      expect(settingsBtn).toHaveAttribute('title', 'Settings (Update v1.9.0 available)');
      expect(container.querySelector('.pb-update-dot')).not.toBeNull();

      rerender(
        <PlayerBar
          player={player}
          cacheVersion={1}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={vi.fn()}
          onOpenSettings={vi.fn()}
          hasUnseenUpdate={false}
          availableUpdateVersion="1.9.0"
        />,
      );

      expect(screen.getByRole('button', { name: 'Open Settings' })).toBeInTheDocument();
      expect(container.querySelector('.pb-update-dot')).toBeNull();
    });
  });

  describe('useAppUpdates hook', () => {
    it('schedules deferred startup check and clears unseen badge via markUpdateSeen', async () => {
      vi.useFakeTimers();
      const fetchMock = vi.fn(async (url: string) => {
        if (url === GITHUB_LATEST_RELEASE_URL) {
          return new Response(
            JSON.stringify({
              tag_name: 'v9.9.0',
              name: 'Atelier v9.9.0',
              html_url: 'https://github.com/j0semvarela/atelier-fb2k/releases/tag/v9.9.0',
              published_at: '2026-12-31T12:00:00Z',
              prerelease: false,
              draft: false,
              body: '- Huge update',
              assets: [],
            }),
            { status: 200 },
          );
        }
        return new Response('', { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const { result } = renderHook(() => useAppUpdates());
      expect(fetchMock).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(STARTUP_UPDATE_CHECK_DELAY_MS);
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe('available');
      expect(result.current.hasUnseenUpdate).toBe(true);

      act(() => {
        result.current.markUpdateSeen();
      });

      expect(result.current.hasUnseenUpdate).toBe(false);
      expect(result.current.status).toBe('available');
    });

    it('skips startup check when autoCheckEnabled is disabled', async () => {
      vi.useFakeTimers();
      setAutoCheckUpdates(false);
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      const { result } = renderHook(() => useAppUpdates());
      expect(result.current.autoCheckEnabled).toBe(false);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(STARTUP_UPDATE_CHECK_DELAY_MS + 1000);
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.current.status).toBe('idle');
    });
  });
});
