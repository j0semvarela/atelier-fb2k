import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  FileText,
  Keyboard,
  Palette,
  PictureInPicture2,
  RotateCw,
  Settings,
  Tag,
  Trash2,
  Wrench,
} from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { SegmentedControl, ToggleSwitch } from '@/components/FloatingControls';
import {
  ClassicalSettingsSection,
  type ClassicalSummary,
} from '@/components/classical/ClassicalSettingsSection';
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
import { clearPaletteCache } from '@/utils/colorExtract';
import { clearWaveformCache } from '@/services/waveformCache';

export type SettingsTab = 'interface' | 'opus' | 'tools' | 'shortcuts';

interface SettingsModalProps {
  isOpen: boolean;
  hasActiveTrack: boolean;
  initialTab?: SettingsTab;
  classicalSummary?: ClassicalSummary;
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

    const mountedRef = useRef(true);
    const clearingCachesRef = useRef(false);
    const miniPlayerOpeningRef = useRef(false);
    const openingPreferencesRef = useRef(false);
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
      }
    }, [isOpen, initialTab]);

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
            <ClassicalSettingsSection summary={classicalSummary} onToast={onToast} />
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

              <div className="settings-system-foot">
                <span>Atelier · WebView2 Interface</span>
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
