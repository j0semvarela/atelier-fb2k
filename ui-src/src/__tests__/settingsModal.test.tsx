// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred, settleAsync } from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

const { idbMock } = vi.hoisted(() => ({
  idbMock: {
    idbClearAll: vi.fn(async (_includeWaveforms?: boolean) => {}),
    idbClearWaveforms: vi.fn(async () => {}),
    idbDeleteKeys: vi.fn(async () => {}),
    idbDeleteWaveformPrefixes: vi.fn(async () => {}),
    idbGetAllPalettes: vi.fn(async () => new Map()),
    idbGetArtworkBlob: vi.fn(async () => null as Blob | null),
    idbGetArtworkKeys: vi.fn(async () => new Set<string>()),
    idbGetWaveform: vi.fn(async () => null as number[] | null),
    idbPruneOldEntries: vi.fn(async () => ({ evictedArtworks: [] as string[] })),
    idbPutArtworkBlob: vi.fn(async () => true),
    idbPutPalette: vi.fn(async () => true),
    idbPutWaveform: vi.fn(async () => true),
  },
}));

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});
vi.mock('@/services/artworkDb', () => idbMock);

import { MetadataModal } from '@/components/MetadataModal';
import { ModalShell } from '@/components/ModalShell';
import { SettingsModal } from '@/components/SettingsModal';
import { useLibrary } from '@/hooks/useLibrary';
import { useLibraryDerived } from '@/hooks/useLibraryDerived';
import { artworkCache } from '@/services/artworkCache';
import { clearDiagLog, getDiagEntries, logDiag } from '@/services/diagLog';
import * as fbActions from '@/services/fbActions';
import { clearWaveformCache } from '@/services/waveformCache';
import { setScrubberMode } from '@/services/scrubberPrefs';
import * as windowsIntegration from '@/services/windowsIntegration';
import type { AlbumGroup, Track } from '@/types/models';
import { clearAmbientThumbCache } from '@/utils/ambientThumb';
import { clearPaletteCache } from '@/utils/colorExtract';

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

function resetIdbMocks() {
  idbMock.idbClearAll.mockReset().mockResolvedValue(undefined);
  idbMock.idbClearWaveforms.mockReset().mockResolvedValue(undefined);
  idbMock.idbDeleteKeys.mockReset().mockResolvedValue(undefined);
  idbMock.idbDeleteWaveformPrefixes.mockReset().mockResolvedValue(undefined);
  idbMock.idbGetAllPalettes.mockReset().mockResolvedValue(new Map());
  idbMock.idbGetArtworkBlob.mockReset().mockResolvedValue(null);
  idbMock.idbGetArtworkKeys.mockReset().mockResolvedValue(new Set());
  idbMock.idbGetWaveform.mockReset().mockResolvedValue(null);
  idbMock.idbPruneOldEntries.mockReset().mockResolvedValue({ evictedArtworks: [] });
  idbMock.idbPutArtworkBlob.mockReset().mockResolvedValue(true);
  idbMock.idbPutPalette.mockReset().mockResolvedValue(true);
  idbMock.idbPutWaveform.mockReset().mockResolvedValue(true);
}

function openToolsTab() {
  fireEvent.click(screen.getByRole('tab', { name: /Tools & System/i }));
}

function makeAlbum(overrides: Partial<AlbumGroup> & { id: string; title: string }): AlbumGroup {
  const tracks: Track[] = overrides.tracks ?? [
    makeTrack({
      handle: `h-${overrides.id}`,
      path: `C:\\Music\\${overrides.id}\\01.flac`,
      title: `${overrides.title} Track`,
      artist: overrides.artist ?? 'Artist A',
      album: overrides.title,
      albumArtist: overrides.artist ?? 'Artist A',
      genre: overrides.genre ?? 'Jazz',
      date: overrides.year ?? '2020',
      sampleRate: overrides.maxSampleRate ?? 44100,
      codec: overrides.codecSummary ?? 'FLAC',
      rating: 0,
    }),
  ];
  return {
    artist: 'Artist A',
    year: '2020',
    yearNum: 2020,
    genre: 'Jazz',
    coverTrackPath: tracks[0].path,
    coverTrackSubsong: 0,
    tracks,
    trackCount: tracks.length,
    discCount: 1,
    totalDuration: tracks.reduce((sum, t) => sum + (t.duration || 0), 0),
    codecSummary: 'FLAC',
    maxSampleRate: 44100,
    bitDepth: 16,
    isLossless: true,
    isHiRes: false,
    isDsd: false,
    searchBlob: `${overrides.title} ${overrides.artist ?? 'Artist A'} ${overrides.genre ?? 'Jazz'}`,
    ...overrides,
  };
}

describe('SettingsModal (TM-012)', () => {
  beforeEach(() => {
    originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    localStorage.clear();
    clearDiagLog();
    resetMockFbSdk(fbMock);
    resetIdbMocks();
    clearPaletteCache();
    clearAmbientThumbCache();
    setScrubberMode('bar', 'minimal');
    setScrubberMode('now-playing', 'waveform');
    localStorage.clear();
    vi.spyOn(artworkCache, 'scheduleBackgroundPrewarm').mockImplementation(() => {});
  });

  afterEach(async () => {
    await artworkCache.clear(false, false);
    await clearWaveformCache(false);
    clearDiagLog();
    resetMockFbSdk(fbMock);
    clearPaletteCache();
    clearAmbientThumbCache();
    setScrubberMode('bar', 'minimal');
    setScrubberMode('now-playing', 'waveform');
    localStorage.clear();
    restoreClipboard();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe('EM-138 — Atomic cache clearing', () => {
    it('awaits deferred onClearCaches, serializes rapid double-clicks, and marks Cleared only after resolution', async () => {
      const deferred = createDeferred<void>();
      const onClearCaches = vi.fn(() => deferred.promise);
      const onToast = vi.fn();

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onClearCaches={onClearCaches}
          onToast={onToast}
        />,
      );
      openToolsTab();

      const clearBtn = screen.getByRole('button', { name: /Clear Local Caches/i });

      // Synchronous double click must only invoke onClearCaches once
      fireEvent.click(clearBtn);
      fireEvent.click(clearBtn);

      expect(onClearCaches).toHaveBeenCalledTimes(1);
      expect(clearBtn).toBeDisabled();
      expect(screen.queryByText('Cleared')).not.toBeInTheDocument();
      expect(onToast).not.toHaveBeenCalled();

      // Resolve pending cache clear -> UI marks Cleared and emits success toast
      deferred.resolve(undefined);
      await waitFor(() => {
        expect(screen.getByText('Cleared')).toBeInTheDocument();
      });
      expect(onToast).toHaveBeenCalledTimes(1);
      expect(onToast).toHaveBeenCalledWith('Artwork, palette & waveform caches cleared');
      expect(clearBtn).not.toBeDisabled();
    });

    it('logs to diagLog, emits error toast, and does not mark Cleared when onClearCaches rejects', async () => {
      const failure = new Error('IndexedDB transaction aborted');
      const onClearCaches = vi.fn(() => Promise.reject(failure));
      const onToast = vi.fn();

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onClearCaches={onClearCaches}
          onToast={onToast}
        />,
      );
      openToolsTab();

      const clearBtn = screen.getByRole('button', { name: /Clear Local Caches/i });
      fireEvent.click(clearBtn);

      await waitFor(() => {
        expect(onToast).toHaveBeenCalledTimes(1);
      });

      expect(screen.queryByText('Cleared')).not.toBeInTheDocument();
      expect(onToast).toHaveBeenCalledWith('Failed to clear local caches');
      expect(onToast).not.toHaveBeenCalledWith('Artwork, palette & waveform caches cleared');
      expect(clearBtn).not.toBeDisabled();

      expect(getDiagEntries()).toEqual([
        expect.objectContaining({
          scope: 'settings',
          level: 'warn',
          message: 'Failed to clear local caches',
          detail: 'IndexedDB transaction aborted',
        }),
      ]);
    });

    it('fallback branch clears album extra meta, awaits artworkCache.clear(true, true), and avoids redundant idbClearWaveforms', async () => {
      const idbDeferred = createDeferred<void>();
      idbMock.idbClearAll.mockImplementationOnce(() => idbDeferred.promise);
      const extraMetaSpy = vi.spyOn(fbActions, 'clearAlbumExtraMetaCache');
      const onToast = vi.fn();

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={onToast}
        />,
      );
      openToolsTab();

      const clearBtn = screen.getByRole('button', { name: /Clear Local Caches/i });
      fireEvent.click(clearBtn);

      expect(extraMetaSpy).toHaveBeenCalledTimes(1);
      expect(idbMock.idbClearAll).toHaveBeenCalledTimes(1);
      expect(idbMock.idbClearAll).toHaveBeenCalledWith(true);
      expect(idbMock.idbClearWaveforms).not.toHaveBeenCalled();

      // Must NOT show Cleared or toast before IDB promise settles
      expect(screen.queryByText('Cleared')).not.toBeInTheDocument();
      expect(onToast).not.toHaveBeenCalled();

      idbDeferred.resolve(undefined);
      await waitFor(() => {
        expect(screen.getByText('Cleared')).toBeInTheDocument();
      });
      expect(onToast).toHaveBeenCalledWith('Artwork, palette & waveform caches cleared');
    });

    it('useLibrary().clearCaches() returns a real Promise awaiting idbClearAll(true) without calling idbClearWaveforms', async () => {
      fbMock.isAvailable.mockReturnValue(false);
      const { result } = renderHook(() => useLibrary());
      await act(async () => {
        await settleAsync();
      });

      const idbDeferred = createDeferred<void>();
      idbMock.idbClearAll.mockImplementationOnce(() => idbDeferred.promise);
      idbMock.idbClearWaveforms.mockClear();

      let settled = false;
      let clearPromise: unknown;
      act(() => {
        clearPromise = result.current.clearCaches();
      });

      expect(clearPromise).toBeInstanceOf(Promise);
      void Promise.resolve(clearPromise).then(() => {
        settled = true;
      });

      await settleAsync();
      expect(idbMock.idbClearAll).toHaveBeenCalledTimes(1);
      expect(idbMock.idbClearAll).toHaveBeenCalledWith(true);
      expect(idbMock.idbClearWaveforms).not.toHaveBeenCalled();
      expect(settled).toBe(false);

      idbDeferred.resolve(undefined);
      await act(async () => {
        await Promise.resolve(clearPromise);
      });
      expect(settled).toBe(true);
    });

    it('artworkCache.clear and clearWaveformCache(false) return real Promises and prevent redundant IDB waveform deletes', async () => {
      const idbDeferred = createDeferred<void>();
      idbMock.idbClearAll.mockImplementationOnce(() => idbDeferred.promise);
      idbMock.idbClearWaveforms.mockClear();

      let artSettled = false;
      const artPromise = artworkCache.clear(true, true).then(() => {
        artSettled = true;
      });
      await clearWaveformCache(false);
      await settleAsync();

      expect(idbMock.idbClearAll).toHaveBeenCalledTimes(1);
      expect(idbMock.idbClearAll).toHaveBeenCalledWith(true);
      expect(idbMock.idbClearWaveforms).not.toHaveBeenCalled();
      expect(artSettled).toBe(false);

      idbDeferred.resolve(undefined);
      await artPromise;
      expect(artSettled).toBe(true);

      // clearPersistentDisk = false resolves immediately without touching IDB
      idbMock.idbClearAll.mockClear();
      await artworkCache.clear(false, false);
      expect(idbMock.idbClearAll).not.toHaveBeenCalled();
    });
  });

  describe('EM-150 — Diagnostic clipboard safety, snapshot consistency & reactivity', () => {
    it('does not call onToast when unmounted before clipboard.writeText resolves', async () => {
      const writeDeferred = createDeferred<void>();
      const writeText = vi.fn(() => writeDeferred.promise);
      setMockClipboard({ writeText });
      const onToast = vi.fn();

      const { unmount } = render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={onToast}
        />,
      );
      openToolsTab();

      fireEvent.click(screen.getByRole('button', { name: /Copy Diagnostic Log/i }));
      expect(writeText).toHaveBeenCalledTimes(1);

      unmount();
      writeDeferred.resolve(undefined);
      await settleAsync();

      expect(onToast).not.toHaveBeenCalled();
    });

    it('matches the toast event count to the exact report snapshot passed to writeText across pre-click and in-flight log entries', async () => {
      const writeDeferred = createDeferred<void>();
      let capturedReport = '';
      const writeText = vi.fn((text: string) => {
        capturedReport = text;
        return writeDeferred.promise;
      });
      setMockClipboard({ writeText });
      const onToast = vi.fn();

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={onToast}
        />,
      );
      openToolsTab();

      // Add an event after opening the modal and before clicking Copy
      act(() => {
        logDiag('library', 'Pre-click diagnostic event');
      });

      fireEvent.click(screen.getByRole('button', { name: /Copy Diagnostic Log/i }));
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(capturedReport).toContain('Events: 1');

      // Add a second event while clipboard.writeText is still pending
      act(() => {
        logDiag('playback', 'In-flight diagnostic event');
      });

      writeDeferred.resolve(undefined);
      await waitFor(() => {
        expect(onToast).toHaveBeenCalledTimes(1);
      });

      // Toast MUST match the report snapshot (1 event), NOT the post-await count (2 events)
      expect(onToast).toHaveBeenCalledWith('Diagnostic log copied (1 event)');
    });

    it('resets Copied badge reactively when a new diagLog entry arrives while modal stays open', async () => {
      const writeText = vi.fn(async () => {});
      setMockClipboard({ writeText });
      const onToast = vi.fn();

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={onToast}
        />,
      );
      openToolsTab();

      fireEvent.click(screen.getByRole('button', { name: /Copy Diagnostic Log/i }));
      await waitFor(() => {
        expect(screen.getByText('Copied')).toBeInTheDocument();
      });

      act(() => {
        logDiag('settings', 'Post-copy warning event');
      });

      await waitFor(() => {
        expect(screen.queryByText('Copied')).not.toBeInTheDocument();
      });
    });

    it('handles WebView2 NotAllowedError (LHP-22) and missing Clipboard API by logging exact scope:settings entries without marking Copied', async () => {
      const notAllowed = new DOMException(
        "Failed to execute 'writeText' on 'Clipboard': Document is not focused.",
        'NotAllowedError',
      );
      setMockClipboard({ writeText: vi.fn(() => Promise.reject(notAllowed)) });
      const onToast = vi.fn();

      const { rerender } = render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={onToast}
        />,
      );
      openToolsTab();

      fireEvent.click(screen.getByRole('button', { name: /Copy Diagnostic Log/i }));
      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith('Unable to access clipboard');
      });
      expect(screen.queryByText('Copied')).not.toBeInTheDocument();
      expect(getDiagEntries()).toEqual([
        expect.objectContaining({
          scope: 'settings',
          level: 'warn',
          message: 'Failed to copy diagnostic log to clipboard',
          detail:
            "NotAllowedError: Failed to execute 'writeText' on 'Clipboard': Document is not focused.",
        }),
      ]);

      // Now test absent Clipboard API
      clearDiagLog();
      onToast.mockClear();
      setMockClipboard(undefined);

      rerender(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={onToast}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /Copy Diagnostic Log/i }));
      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith('Unable to access clipboard');
      });
      expect(screen.queryByText('Copied')).not.toBeInTheDocument();
      expect(getDiagEntries()).toEqual([
        expect.objectContaining({
          scope: 'settings',
          level: 'warn',
          message: 'Failed to copy diagnostic log to clipboard',
          detail: 'Clipboard API unavailable',
        }),
      ]);
    });
  });

  describe('EM-154 — Host-gated Mini Player & Native Preferences actions', () => {
    it('disables Floating Mini Player and Native Preferences with explanatory subtitles when host is disconnected', () => {
      fbMock.isAvailable.mockReturnValue(false);

      render(
        <SettingsModal
          isOpen
          hasActiveTrack={false}
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={vi.fn()}
        />,
      );
      openToolsTab();

      const miniBtn = screen.getByRole('button', { name: /Floating Mini Player/i });
      const prefsBtn = screen.getByRole('button', { name: /foobar2000 Native Preferences/i });

      expect(miniBtn).toBeDisabled();
      expect(prefsBtn).toBeDisabled();
      expect(miniBtn).toHaveTextContent(/Connect to foobar2000/i);
      expect(prefsBtn).toHaveTextContent(/Connect to foobar2000/i);
    });

    it('awaits openMiniPlayerPopup, blocks double-clicks, keeps modal open on false with error toast, and closes only on true', async () => {
      fbMock.isAvailable.mockReturnValue(true);
      const firstDeferred = createDeferred<boolean>();
      const secondDeferred = createDeferred<boolean>();
      const miniSpy = vi
        .spyOn(windowsIntegration, 'openMiniPlayerPopup')
        .mockImplementationOnce(() => firstDeferred.promise)
        .mockImplementationOnce(() => secondDeferred.promise);
      const onClose = vi.fn();
      const onToast = vi.fn();

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={onClose}
          onOpenMetadata={vi.fn()}
          onToast={onToast}
        />,
      );
      openToolsTab();

      const miniBtn = screen.getByRole('button', { name: /Floating Mini Player/i });
      fireEvent.click(miniBtn);
      fireEvent.click(miniBtn);

      expect(miniSpy).toHaveBeenCalledTimes(1);
      expect(miniBtn).toBeDisabled();
      expect(onClose).not.toHaveBeenCalled();

      // Returning false must show error toast and NOT close modal
      firstDeferred.resolve(false);
      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith('Unable to open Floating Mini Player');
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(miniBtn).not.toBeDisabled();

      // Returning true must close modal exactly once after resolution
      fireEvent.click(miniBtn);
      expect(miniSpy).toHaveBeenCalledTimes(2);
      expect(onClose).not.toHaveBeenCalled();

      secondDeferred.resolve(true);
      await waitFor(() => {
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });

    it('awaits real openPreferences, prevents double-clicks, shows error toast without closing on { success: false }, and closes only on { success: true }', async () => {
      fbMock.isAvailable.mockReturnValue(true);
      const firstDeferred = createDeferred<{
        success: false;
        code: 'NOT_SUPPORTED';
        error: string;
      }>();
      const secondDeferred = createDeferred<{ success: true }>();
      fbMock.misc.showPreferences
        .mockImplementationOnce(() => firstDeferred.promise)
        .mockImplementationOnce(() => secondDeferred.promise);
      const onClose = vi.fn();
      const onToast = vi.fn();

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={onClose}
          onOpenMetadata={vi.fn()}
          onToast={onToast}
        />,
      );
      openToolsTab();

      const prefsBtn = screen.getByRole('button', { name: /foobar2000 Native Preferences/i });
      fireEvent.click(prefsBtn);
      fireEvent.click(prefsBtn);

      expect(fbMock.misc.showPreferences).toHaveBeenCalledTimes(1);
      expect(prefsBtn).toBeDisabled();
      expect(onClose).not.toHaveBeenCalled();

      firstDeferred.resolve({
        success: false,
        code: 'NOT_SUPPORTED',
        error: 'unavailable',
      });
      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith('Unable to open foobar2000 Preferences');
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(prefsBtn).not.toBeDisabled();
      expect(getDiagEntries()).toEqual([
        expect.objectContaining({
          scope: 'playback',
          level: 'warn',
          message: 'misc.showPreferences failed',
          detail: 'NOT_SUPPORTED: unavailable',
        }),
      ]);

      fireEvent.click(prefsBtn);
      expect(fbMock.misc.showPreferences).toHaveBeenCalledTimes(2);
      expect(onClose).not.toHaveBeenCalled();

      secondDeferred.resolve({ success: true });
      await waitFor(() => {
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('Interface & Shortcuts tabs', () => {
    it('omits Surface Theme picker, switches startup view, seekbar mode, toggles, and renders shortcut groups', () => {
      const onClose = vi.fn();
      const onOpenMetadata = vi.fn();

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={onClose}
          onOpenMetadata={onOpenMetadata}
          onToast={vi.fn()}
        />,
      );

      expect(screen.queryByText('Surface Theme')).not.toBeInTheDocument();
      expect(screen.queryByRole('radiogroup', { name: /Surface theme/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: /Obsidian Matte/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: /OLED Black/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: /Win 11 Mica/i })).not.toBeInTheDocument();
      expect(document.querySelectorAll('.theme-card-grid')).toHaveLength(0);
      expect(document.querySelectorAll('.theme-swatch')).toHaveLength(0);

      fireEvent.click(screen.getByRole('radio', { name: 'Playlists' }));
      const playerBarGroup = screen.getByRole('radiogroup', { name: 'Player Bar seekbar style' });
      const nowPlayingGroup = screen.getByRole('radiogroup', {
        name: 'Now Playing seekbar style',
      });
      fireEvent.click(within(playerBarGroup).getByRole('radio', { name: 'Waveform' }));
      fireEvent.click(within(nowPlayingGroup).getByRole('radio', { name: 'Minimal' }));
      fireEvent.click(screen.getByRole('switch', { name: /Track star ratings/i }));
      fireEvent.click(screen.getByRole('switch', { name: /Windows taskbar progress/i }));

      fireEvent.click(screen.getByRole('tab', { name: /Shortcuts/i }));
      expect(screen.getByText('Play / Pause')).toBeInTheDocument();
      expect(screen.getByText('Ctrl + Shift + M')).toBeInTheDocument();
      expect(screen.getByText('Ctrl + Shift + M').tagName).toBe('KBD');

      openToolsTab();
      const toolIcons = document.querySelectorAll('.settings-tool-row svg');
      expect(toolIcons.length).toBeGreaterThan(0);
      for (const svg of toolIcons) {
        expect(svg).toHaveAttribute('aria-hidden', 'true');
        expect(svg).toHaveAttribute('stroke-width', '1.8');
      }
      fireEvent.click(screen.getByRole('button', { name: /Track Tag Editor/i }));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onOpenMetadata).toHaveBeenCalledTimes(1);
    });
  });

  describe('Bloque 15 — Smoked glass modals & streamlined Settings header', () => {
    function extractRuleBlocks(css: string): Array<{ selector: string; body: string }> {
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
      const blocks: Array<{ selector: string; body: string }> = [];
      const re = /([^{}@]+)\{([^{}]+)\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(stripped)) !== null) {
        blocks.push({
          selector: m[1].trim().replace(/\s+/g, ' '),
          body: m[2].trim(),
        });
      }
      return blocks;
    }

    it('removes visible Preferences and Atelier Settings header text, keeps accessible dialog name, places close button as external sibling of tablist, and supports keyboard nav & Escape', () => {
      const onClose = vi.fn();

      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={onClose}
          onOpenMetadata={vi.fn()}
          onToast={vi.fn()}
        />,
      );

      const dialog = screen.getByRole('dialog', { name: 'Atelier Settings' });
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog).toHaveAttribute('aria-label', 'Atelier Settings');
      expect(dialog).not.toHaveAttribute('aria-labelledby');
      expect(dialog).toHaveClass('modal-backdrop--glass');
      expect(dialog.querySelector('.modal-glass-scrim')).not.toBeNull();

      // Visible kicker "Preferences" and heading "Atelier Settings" are removed
      expect(screen.queryByText('Preferences')).not.toBeInTheDocument();
      expect(screen.queryByText('Atelier Settings')).not.toBeInTheDocument();
      expect(dialog.querySelector('.modal-kicker')).toBeNull();
      expect(dialog.querySelector('.modal-title')).toBeNull();

      // Single compact top header row: role="tablist" + external sibling close button
      const header = dialog.querySelector('header.modal-header.modal-header--compact');
      expect(header).not.toBeNull();
      const tablist = screen.getByRole('tablist', { name: 'Settings sections' });
      const closeBtn = screen.getByRole('button', { name: 'Close Settings' });
      expect(tablist.parentElement).toBe(header);
      expect(closeBtn.parentElement).toBe(header);
      expect(tablist.contains(closeBtn)).toBe(false);
      expect(closeBtn.closest('[role="tablist"]')).toBeNull();

      // ArrowRight / ArrowLeft / Home / End keyboard navigation across all 4 tabs
      const interfaceTab = screen.getByRole('tab', { name: /Interface/i });
      const opusTab = screen.getByRole('tab', { name: /Opus/i });
      const toolsTab = screen.getByRole('tab', { name: /Tools & System/i });
      const shortcutsTab = screen.getByRole('tab', { name: /Shortcuts/i });

      interfaceTab.focus();
      expect(interfaceTab).toHaveAttribute('aria-selected', 'true');

      fireEvent.keyDown(tablist, { key: 'ArrowRight' });
      expect(opusTab).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(opusTab);

      fireEvent.keyDown(tablist, { key: 'ArrowRight' });
      expect(toolsTab).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(toolsTab);

      fireEvent.keyDown(tablist, { key: 'End' });
      expect(shortcutsTab).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(shortcutsTab);

      fireEvent.keyDown(tablist, { key: 'ArrowLeft' });
      expect(toolsTab).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(toolsTab);

      fireEvent.keyDown(tablist, { key: 'ArrowLeft' });
      expect(opusTab).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(opusTab);

      fireEvent.keyDown(tablist, { key: 'Home' });
      expect(interfaceTab).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(interfaceTab);

      // Close via × button and Escape
      fireEvent.click(closeBtn);
      expect(onClose).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('opts Track Tag Editor into glassSurface without altering its header while keeping default ModalShell untouched', () => {
      const tr = makeTrack({
        path: 'C:\\Music\\Test\\01.flac',
        title: 'Midnight Echo',
        artist: 'Test Artist',
      });

      const metaRender = render(
        <MetadataModal isOpen track={tr} onClose={vi.fn()} onToast={vi.fn()} />,
      );
      const metaDialog = screen.getByRole('dialog', { name: 'Track Metadata Inspector' });
      expect(metaDialog).toHaveClass('modal-backdrop--glass');
      expect(metaDialog.querySelector('.modal-glass-scrim')).not.toBeNull();
      expect(screen.getByText('Track Tag Editor')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Midnight Echo' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Explorer/i })).toBeInTheDocument();
      metaRender.unmount();

      // Default ModalShell (without glassSurface or headerContent) keeps standard matte markup
      const defaultRender = render(
        <ModalShell
          isOpen
          onClose={vi.fn()}
          ariaLabel="Generic Modal"
          cardClassName="generic-modal-card"
          kickerIcon={<span />}
          kickerText="Generic"
          title="Default Modal"
        >
          <div>Body</div>
        </ModalShell>,
      );
      const genericDialog = screen.getByRole('dialog', { name: 'Generic Modal' });
      expect(genericDialog).not.toHaveClass('modal-backdrop--glass');
      expect(genericDialog.querySelector('.modal-glass-scrim')).toBeNull();
      expect(genericDialog.querySelector('.modal-header--compact')).toBeNull();
      expect(screen.getByText('Generic')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Default Modal' })).toBeInTheDocument();
      defaultRender.unmount();
    });

    it('strictly scopes smoked-glass rules, decoupled scrim, and focus-visible protection in modals.css to Settings and Track Tag Editor only', () => {
      const modalsCss = readFileSync(path.resolve(__dirname, '../styles/modals.css'), 'utf8');
      const blocks = extractRuleBlocks(modalsCss);

      // 1. backdrop-filter allowlist: strictly .settings-modal-card, .metadata-modal-card only
      const backdropBlocks = blocks.filter((b) => /(?:-webkit-)?backdrop-filter\s*:/i.test(b.body));
      expect(backdropBlocks.map((b) => b.selector)).toEqual([
        '.settings-modal-card, .metadata-modal-card',
      ]);

      const glassCardRule = backdropBlocks[0];
      expect(glassCardRule.body).toContain('overflow: hidden;');
      expect(glassCardRule.body).toContain('isolation: isolate;');
      expect(glassCardRule.body).toContain('background: var(--popover-glass-bg);');
      expect(glassCardRule.body).toContain('backdrop-filter: var(--popover-glass-blur);');
      expect(glassCardRule.body).toContain('-webkit-backdrop-filter: var(--popover-glass-blur);');
      expect(glassCardRule.body).toContain('border-color: var(--popover-glass-border);');
      expect(glassCardRule.body).toContain('box-shadow: var(--popover-glass-shadow);');
      expect(glassCardRule.body).not.toMatch(/overflow-y\s*:\s*auto/);

      // 2. Generic .modal-backdrop & .modal-card stay untouched (0 impact on shared/other modals)
      const genericBackdrop = blocks.find((b) => b.selector === '.modal-backdrop');
      const genericCard = blocks.find((b) => b.selector === '.modal-card');
      expect(genericBackdrop?.body).not.toMatch(/backdrop-filter|popover-glass/i);
      expect(genericCard?.body).not.toMatch(/backdrop-filter|popover-glass/i);

      // 3. Decoupled glass scrim has 0 backdrop-filter and keeps ancestor .modal-backdrop--glass at opacity: 1
      const glassScrimRule = blocks.find(
        (b) => b.selector === '.modal-backdrop.modal-backdrop--glass .modal-glass-scrim',
      );
      expect(glassScrimRule).toBeDefined();
      expect(glassScrimRule!.body).not.toMatch(/backdrop-filter/i);
      expect(glassScrimRule!.body).toContain('pointer-events: none;');

      const glassPresenceRule = blocks.find(
        (b) =>
          b.selector.includes(".modal-backdrop.modal-backdrop--glass[data-presence='entering']") &&
          b.selector.includes(".modal-backdrop.modal-backdrop--glass[data-presence='entered']"),
      );
      expect(glassPresenceRule).toBeDefined();
      expect(glassPresenceRule!.body).toContain('opacity: 1;');

      // 4. Scroll lives exclusively in inner bodies with padding/scroll-margin protecting :focus-visible
      const settingsBody = blocks.find((b) => b.selector === '.settings-modal-body');
      const metadataForm = blocks.find((b) => b.selector === '.metadata-form');
      expect(settingsBody?.body).toContain('overflow-y: auto;');
      expect(settingsBody?.body).not.toMatch(/backdrop-filter/i);
      expect(metadataForm?.body).toContain('overflow-y: auto;');
      expect(metadataForm?.body).toContain('scroll-padding-block: 10px;');
      expect(metadataForm?.body).not.toMatch(/backdrop-filter/i);

      const metadataFooterBtns = blocks.find(
        (b) => b.selector === '.metadata-footer button, .metadata-confirm-inline button',
      );
      expect(metadataFooterBtns?.body).toContain('scroll-margin-block: 10px;');

      // 5. No duplicated @supports not / prefers-reduced-transparency in modals.css (inherited from base.css)
      expect(modalsCss).not.toMatch(/@supports\s+not/);
      expect(modalsCss).not.toMatch(/prefers-reduced-transparency/);
    });
  });

  describe('Bloque 18 — Independent Player Bar & Now Playing seekbar preferences', () => {
    it('renders independent Player Bar Seekbar (Minimal default) and Now Playing Seekbar (Waveform default) with unique ARIA radiogroup labels and external close button', () => {
      render(
        <SettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={vi.fn()}
        />,
      );

      // Single legacy Seekbar Style row is replaced by the two independent rows
      expect(screen.queryByText('Seekbar Style')).not.toBeInTheDocument();
      expect(screen.queryByRole('radiogroup', { name: 'Seekbar style' })).not.toBeInTheDocument();
      expect(screen.getByText('Player Bar Seekbar')).toBeInTheDocument();
      expect(screen.getByText('Now Playing Seekbar')).toBeInTheDocument();

      // Both radiogroups exist with unique accessible labels and replicate SegmentedControl ARIA pattern
      const playerBarGroup = screen.getByRole('radiogroup', { name: 'Player Bar seekbar style' });
      const nowPlayingGroup = screen.getByRole('radiogroup', {
        name: 'Now Playing seekbar style',
      });
      expect(playerBarGroup).not.toBe(nowPlayingGroup);

      const barMinimal = within(playerBarGroup).getByRole('radio', { name: 'Minimal' });
      const barWaveform = within(playerBarGroup).getByRole('radio', { name: 'Waveform' });
      const npMinimal = within(nowPlayingGroup).getByRole('radio', { name: 'Minimal' });
      const npWaveform = within(nowPlayingGroup).getByRole('radio', { name: 'Waveform' });

      expect(barMinimal).toHaveAttribute('aria-checked', 'true');
      expect(barWaveform).toHaveAttribute('aria-checked', 'false');
      expect(npMinimal).toHaveAttribute('aria-checked', 'false');
      expect(npWaveform).toHaveAttribute('aria-checked', 'true');

      // Compact header close button remains an external sibling of role="tablist"
      const tablist = screen.getByRole('tablist', { name: 'Settings sections' });
      const closeBtn = screen.getByRole('button', { name: 'Close Settings' });
      expect(tablist.contains(closeBtn)).toBe(false);
      expect(closeBtn.parentElement).toBe(tablist.parentElement);

      // Toggling Player Bar Seekbar persists only bar key and never modifies Now Playing
      fireEvent.click(barWaveform);
      expect(barWaveform).toHaveAttribute('aria-checked', 'true');
      expect(barMinimal).toHaveAttribute('aria-checked', 'false');
      expect(npWaveform).toHaveAttribute('aria-checked', 'true');
      expect(npMinimal).toHaveAttribute('aria-checked', 'false');
      expect(localStorage.getItem('atelier.scrubberMode.bar')).toBe('waveform');
      expect(localStorage.getItem('atelier.scrubberMode.nowPlaying')).toBeNull();

      // Toggling Now Playing Seekbar persists only nowPlaying key and never modifies Player Bar
      fireEvent.click(npMinimal);
      expect(npMinimal).toHaveAttribute('aria-checked', 'true');
      expect(npWaveform).toHaveAttribute('aria-checked', 'false');
      expect(barWaveform).toHaveAttribute('aria-checked', 'true');
      expect(localStorage.getItem('atelier.scrubberMode.bar')).toBe('waveform');
      expect(localStorage.getItem('atelier.scrubberMode.nowPlaying')).toBe('minimal');
    });

    it('keeps Player Bar Seekbar on Minimal even when legacy atelier.scrubberMode="waveform" is seeded in localStorage', async () => {
      localStorage.clear();
      localStorage.setItem('atelier.scrubberMode', 'waveform');
      vi.resetModules();

      const { SettingsModal: FreshSettingsModal } = await import('@/components/SettingsModal');
      render(
        <FreshSettingsModal
          isOpen
          hasActiveTrack
          onClose={vi.fn()}
          onOpenMetadata={vi.fn()}
          onToast={vi.fn()}
        />,
      );

      const playerBarGroup = screen.getByRole('radiogroup', { name: 'Player Bar seekbar style' });
      const nowPlayingGroup = screen.getByRole('radiogroup', {
        name: 'Now Playing seekbar style',
      });
      expect(within(playerBarGroup).getByRole('radio', { name: 'Minimal' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(within(nowPlayingGroup).getByRole('radio', { name: 'Waveform' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
    });
  });
});

describe('useLibraryDerived (TM-012)', () => {
  const trackMiles = makeTrack({
    handle: 'h-miles',
    path: 'C:\\Music\\KindOfBlue\\01.flac',
    title: 'So What',
    artist: 'Miles Davis',
    album: 'Kind of Blue',
    albumArtist: 'Miles Davis',
    genre: 'Jazz',
    date: '1959',
    sampleRate: 96000,
    codec: 'FLAC',
    rating: 5,
  });
  const trackRadiohead = makeTrack({
    handle: 'h-rh',
    path: 'C:\\Music\\OKComputer\\01.flac',
    title: 'Airbag',
    artist: 'Radiohead',
    album: 'OK Computer',
    albumArtist: 'Radiohead',
    genre: 'Alternative; Rock',
    date: '1997',
    sampleRate: 44100,
    codec: 'FLAC',
    rating: 3,
  });
  const trackBjork = makeTrack({
    handle: 'h-bjork',
    path: 'C:\\Music\\Vespertine\\01.mp3',
    title: 'Hidden Place',
    artist: 'Björk',
    album: 'Vespertine',
    albumArtist: 'Björk',
    genre: 'Electronic',
    date: '2001',
    sampleRate: 44100,
    codec: 'MP3',
    rating: 4,
  });

  const albumMiles = makeAlbum({
    id: 'alb-miles',
    title: 'Kind of Blue',
    artist: 'Miles Davis',
    year: '1959',
    yearNum: 1959,
    genre: 'Jazz',
    tracks: [trackMiles],
    maxSampleRate: 96000,
    bitDepth: 24,
    isLossless: true,
    isHiRes: true,
    codecSummary: 'FLAC',
    searchBlob: 'Kind of Blue Miles Davis Jazz',
  });
  const albumRadiohead = makeAlbum({
    id: 'alb-rh',
    title: 'OK Computer',
    artist: 'Radiohead',
    year: '1997',
    yearNum: 1997,
    genre: 'Alternative; Rock',
    tracks: [trackRadiohead],
    maxSampleRate: 44100,
    bitDepth: 16,
    isLossless: true,
    isHiRes: false,
    codecSummary: 'FLAC',
    searchBlob: 'OK Computer Radiohead Alternative Rock',
  });
  const albumBjork = makeAlbum({
    id: 'alb-bjork',
    title: 'Vespertine',
    artist: 'Björk',
    year: '2001',
    yearNum: 2001,
    genre: 'Electronic',
    tracks: [trackBjork],
    maxSampleRate: 44100,
    bitDepth: null,
    isLossless: false,
    isHiRes: false,
    codecSummary: 'MP3',
    searchBlob: 'Vespertine Björk Electronic',
  });

  const allAlbums = [albumRadiohead, albumMiles, albumBjork];
  const allTracks = [trackRadiohead, trackMiles, trackBjork];

  it('returns empty collections and null pointers for an empty library', () => {
    const { result } = renderHook(() =>
      useLibraryDerived({
        albums: [],
        tracks: [],
        recentTrackKeys: [],
        sortMode: 'album-asc',
        activeFilter: null,
        debouncedQuery: '',
        selectedAlbumId: null,
        currentTrack: null,
      }),
    );

    expect(result.current.trackToAlbumId.size).toBe(0);
    expect(result.current.albumById.size).toBe(0);
    expect(result.current.sortedAllAlbums).toEqual([]);
    expect(result.current.recentAlbums).toEqual([]);
    expect(result.current.filteredAlbums).toEqual([]);
    expect(result.current.matchingTracks).toEqual([]);
    expect(result.current.selectedAlbum).toBeNull();
    expect(result.current.playingAlbumKey).toBeNull();
    expect(result.current.playingArtistKey).toBeNull();
    expect(result.current.matchBadge).toBeUndefined();
  });

  it('sorts albums by title, artist, year-desc, and year-asc and builds track/album maps', () => {
    const { result, rerender } = renderHook(
      ({ sortMode }: { sortMode: 'album-asc' | 'artist-asc' | 'year-desc' | 'year-asc' }) =>
        useLibraryDerived({
          albums: allAlbums,
          tracks: allTracks,
          recentTrackKeys: [trackBjork.path, trackMiles.path],
          sortMode,
          activeFilter: null,
          debouncedQuery: '',
          selectedAlbumId: 'alb-miles',
          currentTrack: trackMiles,
        }),
      {
        initialProps: {
          sortMode: 'album-asc' as 'album-asc' | 'artist-asc' | 'year-desc' | 'year-asc',
        },
      },
    );

    expect(result.current.sortedAllAlbums.map((a) => a.id)).toEqual([
      'alb-miles',
      'alb-rh',
      'alb-bjork',
    ]);
    expect(result.current.recentAlbums.map((a) => a.id)).toEqual(['alb-bjork', 'alb-miles']);
    expect(result.current.selectedAlbum?.id).toBe('alb-miles');
    expect(result.current.playingAlbumKey).toBe('alb-miles');
    expect(result.current.playingArtistKey).toBe('miles davis');
    expect(result.current.matchBadge).toBeUndefined();

    rerender({ sortMode: 'artist-asc' });
    expect(result.current.sortedAllAlbums.map((a) => a.id)).toEqual([
      'alb-bjork',
      'alb-miles',
      'alb-rh',
    ]);

    rerender({ sortMode: 'year-desc' });
    expect(result.current.sortedAllAlbums.map((a) => a.id)).toEqual([
      'alb-bjork',
      'alb-rh',
      'alb-miles',
    ]);

    rerender({ sortMode: 'year-asc' });
    expect(result.current.sortedAllAlbums.map((a) => a.id)).toEqual([
      'alb-miles',
      'alb-rh',
      'alb-bjork',
    ]);
  });

  it('filters by quality, artist, genre, and diacritic-insensitive text query with exact matchBadge', () => {
    const { result, rerender } = renderHook(
      ({
        activeFilter,
        debouncedQuery,
      }: {
        activeFilter: Parameters<typeof useLibraryDerived>[0]['activeFilter'];
        debouncedQuery: string;
      }) =>
        useLibraryDerived({
          albums: allAlbums,
          tracks: allTracks,
          recentTrackKeys: [trackBjork.path],
          sortMode: 'album-asc',
          activeFilter,
          debouncedQuery,
          selectedAlbumId: 'missing-id',
          currentTrack: null,
        }),
      {
        initialProps: {
          activeFilter: { type: 'quality', value: 'hires', label: 'Hi-Res' } as Parameters<
            typeof useLibraryDerived
          >[0]['activeFilter'],
          debouncedQuery: '',
        },
      },
    );

    expect(result.current.filteredAlbums.map((a) => a.id)).toEqual(['alb-miles']);
    expect(result.current.selectedAlbum).toBeNull();

    rerender({
      activeFilter: { type: 'artist', value: 'Radiohead', label: 'Radiohead' },
      debouncedQuery: '',
    });
    expect(result.current.filteredAlbums.map((a) => a.id)).toEqual(['alb-rh']);

    rerender({
      activeFilter: { type: 'genre', value: 'Rock', label: 'Rock' },
      debouncedQuery: '',
    });
    expect(result.current.filteredAlbums.map((a) => a.id)).toEqual(['alb-rh']);

    // Diacritic-insensitive search across albums and tracks
    rerender({
      activeFilter: null,
      debouncedQuery: 'bjork',
    });
    expect(result.current.filteredAlbums.map((a) => a.id)).toEqual(['alb-bjork']);
    expect(result.current.matchingTracks.map((t) => t.handle)).toEqual(['h-bjork']);
    expect(result.current.matchBadge).toBe('1 alb · 1 trk');
  });
});
