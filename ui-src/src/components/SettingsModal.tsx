import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Keyboard,
  Palette,
  PictureInPicture2,
  RefreshCw,
  RotateCw,
  Settings,
  Tag,
  Trash2,
  Wrench,
} from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { SegmentedControl, ToggleSwitch } from '@/components/FloatingControls';
import type { ClassicalSummary } from '@/components/classical/ClassicalSettingsSection';
import type { AppUpdatesState } from '@/hooks/useAppUpdates';

const ClassicalSettingsSection = lazy(() =>
  import('@/components/classical/ClassicalSettingsSection').then((m) => ({
    default: m.ClassicalSettingsSection,
  })),
);
import {
  setShowRatings,
  setStartupView,
  setTaskbarProgress,
  useUiPrefs,
  type StartupView,
} from '@/services/uiPrefs';
import { setScrubberMode, useScrubberMode, type ScrubberMode } from '@/services/scrubberPrefs';
import { clearAlbumExtraMetaCache, isHostAvailable, openPreferences } from '@/services/fbActions';
import { openMiniPlayerPopup } from '@/services/windowsIntegration';
import { artworkCache } from '@/services/artworkCache';
import { formatDiagReport, getDiagEntries, logDiag, useDiagEntries } from '@/services/diagLog';
import {
  buildPowerShellUpdateCommand,
  detectUpdateCapabilities,
  installReleaseUpdate,
  openThemeFolder,
  openTrustedUrl,
  type NativeInstallStage,
  type UpdateCapabilities,
} from '@/services/updateInstaller';
import { clearPaletteCache } from '@/utils/colorExtract';
import { clearWaveformCache } from '@/services/waveformCache';

export type SettingsTab = 'interface' | 'opus' | 'tools' | 'shortcuts';

interface SettingsModalProps {
  isOpen: boolean;
  hasActiveTrack: boolean;
  initialTab?: SettingsTab;
  classicalSummary?: ClassicalSummary;
  updates?: AppUpdatesState;
  onClose: () => void;
  onOpenMetadata: () => void;
  onClearCaches?: () => void | Promise<void>;
  onToast?: (msg: string) => void;
}

const SETTINGS_TAB_ORDER: readonly SettingsTab[] = ['interface', 'opus', 'tools', 'shortcuts'];

const STARTUP_VIEW_OPTIONS: ReadonlyArray<{ value: StartupView; label: string }> = [
  { value: 'library', label: 'Library' },
  { value: 'playlists', label: 'Playlists' },
  { value: 'now-playing', label: 'Now Playing' },
];

const SCRUBBER_OPTIONS = [
  { value: 'minimal', label: 'Minimal' },
  { value: 'waveform', label: 'Waveform' },
] as const;

const setPlayerBarScrubberMode = (mode: ScrubberMode) => setScrubberMode('bar', mode);
const setNowPlayingScrubberMode = (mode: ScrubberMode) => setScrubberMode('now-playing', mode);

const DEFAULT_UPDATE_CAPABILITIES: UpdateCapabilities = {
  mode: 'assisted',
  canInstallNatively: false,
  canOpenThemeFolder: false,
  themeDirectory: null,
  themeSlot: 'atelier',
  source: 'standalone',
};

function formatReleaseDate(raw: string): string {
  if (!raw) return '';
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(dt);
}

function formatLastCheckedTime(ts: number): string {
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(dt);
}

function shortenSha256(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-8)}`;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string; desc: string }>;
}> = [
  {
    title: 'Playback',
    items: [
      { keys: 'Space', desc: 'Play / Pause' },
      { keys: '← / →', desc: 'Seek −5s / +5s' },
      { keys: 'Ctrl + ← / →', desc: 'Previous / Next track' },
      { keys: '↑ / ↓', desc: 'Volume +2% / −2%' },
      { keys: 'M', desc: 'Mute / Unmute' },
    ],
  },
  {
    title: 'Navigation',
    items: [
      { keys: '1 / 2 / 3', desc: 'Library / Playlists / Now Playing' },
      { keys: 'Ctrl + F', desc: 'Search library' },
      { keys: 'Esc', desc: 'Close panel / clear filter' },
    ],
  },
  {
    title: 'Window',
    items: [
      { keys: 'Ctrl + Shift + M', desc: 'Floating Mini Player' },
      { keys: 'F11', desc: 'Toggle Fullscreen' },
      { keys: 'F5', desc: 'Reload interface' },
    ],
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = React.memo(
  ({
    isOpen,
    hasActiveTrack,
    initialTab,
    classicalSummary,
    updates,
    onClose,
    onOpenMetadata,
    onClearCaches,
    onToast,
  }) => {
    const prefs = useUiPrefs();
    const playerBarScrubberMode = useScrubberMode('bar');
    const nowPlayingScrubberMode = useScrubberMode('now-playing');
    const diagEntries = useDiagEntries();
    const [tab, setTab] = useState<SettingsTab>(initialTab ?? 'interface');
    const [cacheCleared, setCacheCleared] = useState(false);
    const [clearingCaches, setClearingCaches] = useState(false);
    const [diagCopied, setDiagCopied] = useState(false);
    const [miniPlayerOpening, setMiniPlayerOpening] = useState(false);
    const [openingPreferences, setOpeningPreferences] = useState(false);
    const [updateCapabilities, setUpdateCapabilities] = useState<UpdateCapabilities>(
      DEFAULT_UPDATE_CAPABILITIES,
    );
    const [updaterCopied, setUpdaterCopied] = useState(false);
    const [installingUpdate, setInstallingUpdate] = useState(false);
    const [installStage, setInstallStage] = useState<NativeInstallStage | null>(null);
    const [installError, setInstallError] = useState<string | null>(null);

    const mountedRef = useRef(true);
    const clearingCachesRef = useRef(false);
    const miniPlayerOpeningRef = useRef(false);
    const openingPreferencesRef = useRef(false);
    const installingUpdateRef = useRef(false);
    const tabRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({});

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);

    useEffect(() => {
      if (isOpen && initialTab) {
        setTab(initialTab);
      }
      if (!isOpen) {
        setCacheCleared(false);
        setDiagCopied(false);
        setUpdaterCopied(false);
        setInstallError(null);
      }
    }, [isOpen, initialTab]);

    const markUpdateSeen = updates?.markUpdateSeen;
    const hasUnseenUpdate = Boolean(updates?.hasUnseenUpdate);
    useEffect(() => {
      if (isOpen && tab === 'tools' && hasUnseenUpdate && markUpdateSeen) {
        markUpdateSeen();
      }
    }, [isOpen, tab, hasUnseenUpdate, markUpdateSeen]);

    const hasUpdatesProp = updates !== undefined;
    useEffect(() => {
      if (!isOpen || tab !== 'tools' || !hasUpdatesProp) return;
      let cancelled = false;
      void detectUpdateCapabilities().then((caps) => {
        if (!cancelled && mountedRef.current) {
          setUpdateCapabilities(caps);
        }
      });
      return () => {
        cancelled = true;
      };
    }, [isOpen, tab, hasUpdatesProp]);

    const activeReleaseTag = updates?.release?.tagName ?? '';
    useEffect(() => {
      setUpdaterCopied(false);
      setInstallError(null);
    }, [activeReleaseTag]);

    const diagCount = diagEntries.length;
    const latestDiagId = diagCount > 0 ? diagEntries[diagCount - 1].id : 0;
    useEffect(() => {
      setDiagCopied(false);
    }, [diagCount, latestDiagId]);

    const handleClearCache = async () => {
      if (clearingCachesRef.current) return;
      clearingCachesRef.current = true;
      setClearingCaches(true);
      setCacheCleared(false);
      try {
        if (onClearCaches) {
          await onClearCaches();
        } else {
          const diskClearPromise = artworkCache.clear(true, true);
          clearPaletteCache();
          const waveClearPromise = clearWaveformCache(false);
          clearAlbumExtraMetaCache();
          await Promise.all([diskClearPromise, waveClearPromise]);
        }
        if (!mountedRef.current) return;
        setCacheCleared(true);
        onToast?.('Artwork, palette & waveform caches cleared');
      } catch (err) {
        logDiag('settings', 'Failed to clear local caches', err);
        if (mountedRef.current) {
          setCacheCleared(false);
          onToast?.('Failed to clear local caches');
        }
      } finally {
        clearingCachesRef.current = false;
        if (mountedRef.current) {
          setClearingCaches(false);
        }
      }
    };

    const hostConnected = isHostAvailable();

    const handleOpenMiniPlayer = async () => {
      if (!hostConnected || miniPlayerOpeningRef.current) return;
      miniPlayerOpeningRef.current = true;
      setMiniPlayerOpening(true);
      try {
        const ok = await openMiniPlayerPopup();
        if (!mountedRef.current) return;
        if (ok) {
          onClose();
        } else {
          onToast?.('Unable to open Floating Mini Player');
        }
      } catch (err) {
        logDiag('settings', 'Failed to open Floating Mini Player', err);
        if (mountedRef.current) {
          onToast?.('Unable to open Floating Mini Player');
        }
      } finally {
        miniPlayerOpeningRef.current = false;
        if (mountedRef.current) {
          setMiniPlayerOpening(false);
        }
      }
    };

    const handleOpenPreferences = async () => {
      if (!hostConnected || openingPreferencesRef.current) return;
      openingPreferencesRef.current = true;
      setOpeningPreferences(true);
      try {
        const ok = await openPreferences();
        if (!mountedRef.current) return;
        if (ok) {
          onClose();
        } else {
          onToast?.('Unable to open foobar2000 Preferences');
        }
      } catch (err) {
        logDiag('settings', 'Failed to open foobar2000 Preferences', err);
        if (mountedRef.current) {
          onToast?.('Unable to open foobar2000 Preferences');
        }
      } finally {
        openingPreferencesRef.current = false;
        if (mountedRef.current) {
          setOpeningPreferences(false);
        }
      }
    };

    const handleCopyDiagLog = async () => {
      const snapshotCount = getDiagEntries().length;
      const report = formatDiagReport({
        hostConnected,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
      });
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(report);
        } else {
          throw new Error('Clipboard API unavailable');
        }
        if (!mountedRef.current) return;
        setDiagCopied(true);
        onToast?.(
          snapshotCount > 0
            ? `Diagnostic log copied (${snapshotCount} ${snapshotCount === 1 ? 'event' : 'events'})`
            : 'Diagnostic report copied (0 warnings)',
        );
      } catch (err) {
        logDiag('settings', 'Failed to copy diagnostic log to clipboard', err);
        if (!mountedRef.current) return;
        setDiagCopied(false);
        onToast?.('Unable to access clipboard');
      }
    };

    const handleDownloadTheme = async () => {
      const url = updates?.release?.themeZip?.downloadUrl;
      if (!url) return;
      const ok = await openTrustedUrl(url);
      if (!mountedRef.current) return;
      if (!ok) {
        onToast?.('Unable to open download link');
      }
    };

    const handleOpenReleaseNotes = async () => {
      const url = updates?.release?.htmlUrl;
      if (!url) return;
      const ok = await openTrustedUrl(url);
      if (!mountedRef.current) return;
      if (!ok) {
        onToast?.('Unable to open GitHub Release page');
      }
    };

    const handleCopyPowerShellUpdater = async () => {
      if (!updates?.release) return;
      let command: string;
      try {
        command = buildPowerShellUpdateCommand(updates.release, {
          themeSlot: updateCapabilities.themeSlot,
          expectedSha256: updates.expectedSha256,
          targetDirectory: updateCapabilities.themeDirectory,
        });
      } catch (err) {
        logDiag('settings', 'Failed to build PowerShell update command', err);
        if (mountedRef.current) {
          onToast?.('Unable to generate verified PowerShell command');
        }
        return;
      }

      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(command);
        } else {
          throw new Error('Clipboard API unavailable');
        }
        if (!mountedRef.current) return;
        setUpdaterCopied(true);
        onToast?.('PowerShell updater command copied');
      } catch (err) {
        logDiag('settings', 'Failed to copy PowerShell updater command', err);
        if (!mountedRef.current) return;
        setUpdaterCopied(false);
        onToast?.('Unable to access clipboard');
      }
    };

    const handleOpenThemeFolder = async () => {
      const ok = await openThemeFolder(updateCapabilities.themeDirectory);
      if (!mountedRef.current) return;
      if (!ok) {
        onToast?.('Unable to open theme folder');
      }
    };

    const handleInstallUpdate = async () => {
      if (!updates?.release || installingUpdateRef.current) return;
      installingUpdateRef.current = true;
      setInstallingUpdate(true);
      setInstallStage('downloading');
      setInstallError(null);
      try {
        const res = await installReleaseUpdate(updates.release, updates.expectedSha256, {
          themeDirectory: updateCapabilities.themeDirectory ?? undefined,
          onProgress: (stage) => {
            if (mountedRef.current) setInstallStage(stage);
          },
        });
        if (!mountedRef.current) return;
        if (!res.ok) {
          const msg = res.error ?? 'Unable to install update automatically.';
          setInstallError(msg);
          onToast?.(msg);
        }
      } catch (err) {
        logDiag('settings', 'Native update installation threw unexpectedly', err);
        if (mountedRef.current) {
          const msg = 'Unable to install update automatically.';
          setInstallError(msg);
          onToast?.(msg);
        }
      } finally {
        installingUpdateRef.current = false;
        if (mountedRef.current) {
          setInstallingUpdate(false);
          setInstallStage(null);
        }
      }
    };

    const updateStatusSummary = (() => {
      if (!updates) return '';
      if (updates.status === 'checking') return 'Checking...';
      if (updates.status === 'available' && updates.release) {
        return `Update available: v${updates.release.version}`;
      }
      if (updates.status === 'up-to-date') return 'Up to date';
      if (updates.status === 'error') {
        return updates.errorMessage || 'Unable to check for updates';
      }
      return 'Not checked yet';
    })();

    const canRunNativeInstall = Boolean(
      updateCapabilities.canInstallNatively &&
      updates?.release?.themeZip &&
      updates?.expectedSha256,
    );
    const canCopyPowerShell = Boolean(
      updates?.release?.themeZip &&
      (updates.expectedSha256 || updates.release.checksumsFile || updates.release.themeZip.digest),
    );
    const installButtonLabel =
      installStage === 'downloading'
        ? 'Downloading…'
        : installStage === 'verifying'
          ? 'Verifying…'
          : installStage === 'installing'
            ? 'Installing…'
            : 'Install Update';

    const handleTabKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') {
        return;
      }
      e.preventDefault();
      const idx = SETTINGS_TAB_ORDER.indexOf(tab);
      let nextIdx: number;
      if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = SETTINGS_TAB_ORDER.length - 1;
      } else if (e.key === 'ArrowRight') {
        nextIdx = (idx + 1) % SETTINGS_TAB_ORDER.length;
      } else {
        nextIdx = (idx - 1 + SETTINGS_TAB_ORDER.length) % SETTINGS_TAB_ORDER.length;
      }
      const nextTab = SETTINGS_TAB_ORDER[nextIdx];
      setTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    };

    const tabBar = (
      <nav
        className="modal-tabs"
        role="tablist"
        aria-label="Settings sections"
        onKeyDown={handleTabKeyDown}
      >
        <button
          ref={(el) => {
            tabRefs.current.interface = el;
          }}
          type="button"
          role="tab"
          aria-selected={tab === 'interface'}
          className={`modal-tab ${tab === 'interface' ? 'is-active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setTab('interface')}
        >
          <Palette size={13} strokeWidth={1.8} aria-hidden="true" />
          <span>Interface</span>
        </button>
        <button
          ref={(el) => {
            tabRefs.current.opus = el;
          }}
          type="button"
          role="tab"
          aria-selected={tab === 'opus'}
          className={`modal-tab ${tab === 'opus' ? 'is-active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setTab('opus')}
        >
          <BookOpen size={13} strokeWidth={1.8} aria-hidden="true" />
          <span>Opus</span>
        </button>
        <button
          ref={(el) => {
            tabRefs.current.tools = el;
          }}
          type="button"
          role="tab"
          aria-selected={tab === 'tools'}
          className={`modal-tab ${tab === 'tools' ? 'is-active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setTab('tools')}
        >
          <Wrench size={13} strokeWidth={1.8} aria-hidden="true" />
          <span>Tools &amp; System</span>
          {hasUnseenUpdate && <span className="modal-tab-dot" aria-hidden="true" />}
        </button>
        <button
          ref={(el) => {
            tabRefs.current.shortcuts = el;
          }}
          type="button"
          role="tab"
          aria-selected={tab === 'shortcuts'}
          className={`modal-tab ${tab === 'shortcuts' ? 'is-active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setTab('shortcuts')}
        >
          <Keyboard size={13} strokeWidth={1.8} aria-hidden="true" />
          <span>Shortcuts</span>
        </button>
      </nav>
    );

    return (
      <ModalShell
        isOpen={isOpen}
        onClose={onClose}
        ariaLabel="Atelier Settings"
        cardClassName="settings-modal-card"
        headerContent={tabBar}
        glassSurface
        closeAriaLabel="Close Settings"
      >
        <div className="settings-modal-body">
          {tab === 'interface' && (
            <section className="settings-group">
              <div className="settings-rows">
                <div className="settings-row">
                  <div>
                    <div className="settings-row-title">Startup View</div>
                    <div className="settings-row-sub">Initial workspace when Atelier opens</div>
                  </div>
                  <SegmentedControl
                    options={STARTUP_VIEW_OPTIONS}
                    value={prefs.startupView}
                    onChange={setStartupView}
                    ariaLabel="Startup view"
                  />
                </div>

                <div className="settings-row">
                  <div>
                    <div className="settings-row-title">Player Bar Seekbar</div>
                    <div className="settings-row-sub">
                      Bottom bar: hairline rail or 600-pt RMS waveform
                    </div>
                  </div>
                  <SegmentedControl
                    options={SCRUBBER_OPTIONS}
                    value={playerBarScrubberMode}
                    onChange={setPlayerBarScrubberMode}
                    ariaLabel="Player Bar seekbar style"
                  />
                </div>

                <div className="settings-row">
                  <div>
                    <div className="settings-row-title">Now Playing Seekbar</div>
                    <div className="settings-row-sub">
                      Now Playing: hairline rail or 600-pt RMS waveform
                    </div>
                  </div>
                  <SegmentedControl
                    options={SCRUBBER_OPTIONS}
                    value={nowPlayingScrubberMode}
                    onChange={setNowPlayingScrubberMode}
                    ariaLabel="Now Playing seekbar style"
                  />
                </div>

                <div className="settings-row">
                  <div>
                    <div className="settings-row-title">Track Star Ratings</div>
                    <div className="settings-row-sub">
                      Opt-in 1–5★ controls &amp; Favorites filter
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={prefs.showRatings}
                    onChange={setShowRatings}
                    ariaLabel="Track star ratings"
                  />
                </div>

                <div className="settings-row">
                  <div>
                    <div className="settings-row-title">Windows Taskbar Progress</div>
                    <div className="settings-row-sub">
                      Show live playback progress on taskbar icon
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={prefs.taskbarProgress}
                    onChange={setTaskbarProgress}
                    ariaLabel="Windows taskbar progress"
                  />
                </div>
              </div>
            </section>
          )}

          {tab === 'opus' && (
            <Suspense fallback={null}>
              <ClassicalSettingsSection summary={classicalSummary} onToast={onToast} />
            </Suspense>
          )}

          {tab === 'tools' && (
            <>
              <div className="settings-tool-list">
                <button
                  type="button"
                  className="settings-tool-row"
                  disabled={!hostConnected || miniPlayerOpening}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleOpenMiniPlayer()}
                >
                  <span className="settings-tool-icon" aria-hidden="true">
                    <PictureInPicture2 size={15} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span className="settings-tool-copy">
                    <span className="settings-row-title">Floating Mini Player</span>
                    <span className="settings-row-sub">
                      {hostConnected
                        ? 'Compact always-on-top playback window'
                        : 'Connect to foobar2000 to open the Floating Mini Player'}
                    </span>
                  </span>
                  <ChevronRight
                    size={14}
                    strokeWidth={1.8}
                    className="settings-tool-chevron"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  className="settings-tool-row"
                  disabled={!hasActiveTrack}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onClose();
                    onOpenMetadata();
                  }}
                >
                  <span className="settings-tool-icon" aria-hidden="true">
                    <Tag size={15} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span className="settings-tool-copy">
                    <span className="settings-row-title">Track Tag Editor</span>
                    <span className="settings-row-sub">
                      {hasActiveTrack
                        ? 'Inspect and write metadata tags for the active track'
                        : 'Play a track first to edit its file tags'}
                    </span>
                  </span>
                  <ChevronRight
                    size={14}
                    strokeWidth={1.8}
                    className="settings-tool-chevron"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  className="settings-tool-row"
                  disabled={clearingCaches}
                  aria-busy={clearingCaches}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleClearCache()}
                >
                  <span className="settings-tool-icon" aria-hidden="true">
                    <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span className="settings-tool-copy">
                    <span className="settings-row-title">Clear Local Caches</span>
                    <span className="settings-row-sub">
                      Reset cached artwork, dynamic palettes &amp; waveforms
                    </span>
                  </span>
                  {cacheCleared ? (
                    <span className="settings-tool-done">
                      <Check size={13} strokeWidth={1.8} aria-hidden="true" />
                      <span>Cleared</span>
                    </span>
                  ) : (
                    <ChevronRight
                      size={14}
                      strokeWidth={1.8}
                      className="settings-tool-chevron"
                      aria-hidden="true"
                    />
                  )}
                </button>

                <button
                  type="button"
                  className="settings-tool-row"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleCopyDiagLog()}
                >
                  <span className="settings-tool-icon" aria-hidden="true">
                    <FileText size={15} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span className="settings-tool-copy">
                    <span className="settings-row-title">Copy Diagnostic Log</span>
                    <span className="settings-row-sub">
                      {diagEntries.length === 0
                        ? 'No warnings or IPC errors recorded this session'
                        : `${diagEntries.length} ${diagEntries.length === 1 ? 'event' : 'events'} recorded — copy report for troubleshooting`}
                    </span>
                  </span>
                  {diagCopied ? (
                    <span className="settings-tool-done">
                      <Check size={13} strokeWidth={1.8} aria-hidden="true" />
                      <span>Copied</span>
                    </span>
                  ) : (
                    <ChevronRight
                      size={14}
                      strokeWidth={1.8}
                      className="settings-tool-chevron"
                      aria-hidden="true"
                    />
                  )}
                </button>

                <button
                  type="button"
                  className="settings-tool-row"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => window.location.reload()}
                >
                  <span className="settings-tool-icon" aria-hidden="true">
                    <RotateCw size={15} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span className="settings-tool-copy">
                    <span className="settings-row-title">Reload Interface</span>
                    <span className="settings-row-sub">
                      Refresh WebView2 without restarting foobar2000
                    </span>
                  </span>
                  <ChevronRight
                    size={14}
                    strokeWidth={1.8}
                    className="settings-tool-chevron"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  className="settings-tool-row"
                  disabled={!hostConnected || openingPreferences}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleOpenPreferences()}
                >
                  <span className="settings-tool-icon" aria-hidden="true">
                    <Settings size={15} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span className="settings-tool-copy">
                    <span className="settings-row-title">foobar2000 Native Preferences</span>
                    <span className="settings-row-sub">
                      {hostConnected
                        ? 'Output devices, DSP manager, media library & components'
                        : 'Connect to foobar2000 to open native preferences'}
                    </span>
                  </span>
                  <ChevronRight
                    size={14}
                    strokeWidth={1.8}
                    className="settings-tool-chevron"
                    aria-hidden="true"
                  />
                </button>
              </div>

              {updates && (
                <section className="settings-updates-section" aria-label="Updates">
                  <div className="settings-updates-heading">Updates</div>

                  <div className="settings-updates-status-row">
                    <div className="settings-updates-status-copy">
                      <div className="settings-row-title">Atelier v{updates.currentVersion}</div>
                      <div
                        className={`settings-row-sub settings-updates-status-text ${
                          updates.status === 'available'
                            ? 'is-available'
                            : updates.status === 'error'
                              ? 'is-error'
                              : ''
                        }`}
                      >
                        <span>{updateStatusSummary}</span>
                        {updates.lastCheckedAt !== null && updates.status !== 'checking' && (
                          <span className="settings-updates-checked-at">
                            {' · '}Last checked {formatLastCheckedTime(updates.lastCheckedAt)}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      className="settings-update-btn-secondary"
                      disabled={updates.status === 'checking' || installingUpdate}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void updates.checkForUpdates(true)}
                    >
                      <RefreshCw
                        size={12}
                        strokeWidth={1.8}
                        className={updates.status === 'checking' ? 'is-spinning' : undefined}
                        aria-hidden="true"
                      />
                      <span>
                        {updates.status === 'checking' ? 'Checking...' : 'Check for Updates'}
                      </span>
                    </button>
                  </div>

                  <div className="settings-row settings-updates-toggle-row">
                    <div>
                      <div className="settings-row-title">Check for updates on startup</div>
                      <div className="settings-row-sub">
                        Silently check GitHub Releases every 6 hours
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={updates.autoCheckEnabled}
                      onChange={updates.setAutoCheckEnabled}
                      ariaLabel="Check for updates on startup"
                    />
                  </div>

                  {updates.status === 'available' && updates.release && (
                    <div className="settings-updates-release">
                      <div className="settings-updates-release-head">
                        <span className="settings-updates-release-title">
                          {updates.release.name || `Atelier v${updates.release.version}`}
                        </span>
                        {updates.release.publishedAt && (
                          <span className="settings-updates-release-date">
                            {formatReleaseDate(updates.release.publishedAt)}
                          </span>
                        )}
                      </div>

                      {updates.release.highlights.length > 0 && (
                        <ul className="settings-updates-highlights">
                          {updates.release.highlights.map((item, idx) => (
                            <li key={`${idx}-${item}`}>{item}</li>
                          ))}
                        </ul>
                      )}

                      {updates.expectedSha256 && (
                        <div
                          className="settings-updates-checksum"
                          title={`SHA-256: ${updates.expectedSha256}`}
                        >
                          <span className="settings-updates-checksum-label">SHA-256</span>
                          <code className="settings-updates-checksum-value">
                            {shortenSha256(updates.expectedSha256)}
                          </code>
                        </div>
                      )}

                      {installError && (
                        <div className="settings-updates-inline-error" role="status">
                          {installError}
                        </div>
                      )}

                      <div className="settings-updates-actions">
                        {canRunNativeInstall ? (
                          <>
                            <button
                              type="button"
                              className="settings-update-btn-primary"
                              disabled={installingUpdate}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => void handleInstallUpdate()}
                            >
                              <Download size={13} strokeWidth={1.8} aria-hidden="true" />
                              <span>{installButtonLabel}</span>
                            </button>

                            {canCopyPowerShell && (
                              <button
                                type="button"
                                className="settings-update-btn-secondary"
                                disabled={installingUpdate}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => void handleCopyPowerShellUpdater()}
                              >
                                {updaterCopied ? (
                                  <>
                                    <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                                    <span>Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={12} strokeWidth={1.8} aria-hidden="true" />
                                    <span>Copy PowerShell Updater</span>
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              className="settings-update-btn-link"
                              disabled={installingUpdate}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => void handleOpenReleaseNotes()}
                            >
                              <span>View on GitHub</span>
                              <ExternalLink size={11} strokeWidth={1.8} aria-hidden="true" />
                            </button>
                          </>
                        ) : (
                          <>
                            {updates.release.themeZip && (
                              <button
                                type="button"
                                className="settings-update-btn-primary"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => void handleDownloadTheme()}
                              >
                                <Download size={13} strokeWidth={1.8} aria-hidden="true" />
                                <span>Download Theme (.zip)</span>
                              </button>
                            )}

                            {canCopyPowerShell && (
                              <button
                                type="button"
                                className="settings-update-btn-secondary"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => void handleCopyPowerShellUpdater()}
                              >
                                {updaterCopied ? (
                                  <>
                                    <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                                    <span>Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={12} strokeWidth={1.8} aria-hidden="true" />
                                    <span>Copy PowerShell Updater</span>
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              className="settings-update-btn-link"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => void handleOpenReleaseNotes()}
                            >
                              <span>Release Notes</span>
                              <ExternalLink size={11} strokeWidth={1.8} aria-hidden="true" />
                            </button>
                          </>
                        )}

                        {updateCapabilities.canOpenThemeFolder && (
                          <button
                            type="button"
                            className="settings-update-btn-link"
                            disabled={installingUpdate}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => void handleOpenThemeFolder()}
                          >
                            <FolderOpen size={12} strokeWidth={1.8} aria-hidden="true" />
                            <span>Open Theme Folder</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}

              <div className="settings-system-foot">
                <span>
                  Atelier{updates ? ` v${updates.currentVersion}` : ''} · WebView2 Interface
                </span>
                <span className={`settings-host-status ${hostConnected ? 'is-live' : ''}`}>
                  {hostConnected ? 'foobar2000 Connected' : 'Standalone Preview'}
                </span>
              </div>
            </>
          )}

          {tab === 'shortcuts' && (
            <div className="shortcuts-groups">
              {SHORTCUT_GROUPS.map((group) => (
                <section key={group.title} className="shortcuts-group">
                  <div className="settings-group-title">
                    <span>{group.title}</span>
                  </div>
                  <div className="shortcuts-list">
                    {group.items.map((s) => (
                      <div key={s.keys} className="shortcut-item">
                        <span className="shortcut-desc">{s.desc}</span>
                        <kbd className="shortcut-kbd">{s.keys}</kbd>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </ModalShell>
    );
  },
);

SettingsModal.displayName = 'SettingsModal';
