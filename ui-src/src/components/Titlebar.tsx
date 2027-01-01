import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  Copy,
  Minus,
  PanelLeftOpen,
  PictureInPicture2,
  Square,
  X,
} from 'lucide-react';
import type { ViewTab } from '@/types/models';
import type { ClassicalSection } from '@/classical/classicalPrefs';
import type { LibraryMode } from '@/classical/types';
import { ModeSwitcher } from '@/components/ModeSwitcher';
import { isHostAvailable } from '@/services/fbActions';

const OpusTopBar = lazy(() =>
  import('@/components/classical/OpusTopBar').then((m) => ({ default: m.OpusTopBar })),
);
import {
  clearNativeTitlebarRegions,
  closeWindow,
  getWindowMaximized,
  minimizeWindow,
  openMiniPlayerPopup,
  setWindowDarkMode,
  startWindowDrag,
  subscribeWindowChromeEvents,
  syncNativeTitlebarRegions,
  toggleMaximizeWindow,
} from '@/services/windowsIntegration';

interface TitlebarProps {
  activeTab: ViewTab;
  onTabChange: (tab: ViewTab) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  libraryMode?: LibraryMode;
  onLibraryModeChange?: (mode: LibraryMode) => void;
  classicalSection?: ClassicalSection;
  onClassicalSectionChange?: (section: ClassicalSection) => void;
  opusSearchQuery?: string;
  onOpusSearchChange?: (value: string) => void;
  opusSearchInputRef?: React.RefObject<HTMLInputElement | null>;
  opusSearchOpenRequest?: boolean;
  onConsumeOpusSearchOpenRequest?: () => void;
  opusMatchBadge?: string;
}

export const Titlebar: React.FC<TitlebarProps> = React.memo(
  ({
    activeTab,
    onTabChange,
    sidebarOpen,
    onToggleSidebar,
    libraryMode = 'standard',
    onLibraryModeChange,
    classicalSection = 'explore',
    onClassicalSectionChange,
    opusSearchQuery = '',
    onOpusSearchChange,
    opusSearchInputRef,
    opusSearchOpenRequest = false,
    onConsumeOpusSearchOpenRequest,
    opusMatchBadge,
  }) => {
    const barRef = useRef<HTMLElement>(null);
    const maxBtnRef = useRef<HTMLButtonElement>(null);
    const lastRegionSigRef = useRef<string>('');
    const syncRafRef = useRef<number | null>(null);
    const hideTimerRef = useRef<number | null>(null);
    const [isMaximized, setIsMaximized] = useState(false);
    const [barRevealed, setBarRevealed] = useState(true);
    const [opusLayoutRev, setOpusLayoutRev] = useState(0);

    const isNowPlaying = activeTab === 'now-playing';
    const isClassicalBar = !isNowPlaying && libraryMode === 'classical';
    const isBarVisible = !isNowPlaying || barRevealed;
    const isNowPlayingRef = useRef(isNowPlaying);
    const isBarVisibleRef = useRef(isBarVisible);
    isNowPlayingRef.current = isNowPlaying;
    isBarVisibleRef.current = isBarVisible;

    const syncTitlebarRegions = useCallback(() => {
      if (!isHostAvailable() || !barRef.current) return;
      if (syncRafRef.current !== null) return;

      syncRafRef.current = window.requestAnimationFrame(() => {
        syncRafRef.current = null;
        if (!barRef.current) return;

        // In Now Playing auto-hidden mode, clear native HTCAPTION drag regions so
        // WebView2 receives mousemove reliably across the top reveal trigger zone.
        if (isNowPlayingRef.current && !isBarVisibleRef.current) {
          if (lastRegionSigRef.current === 'HIDDEN') return;
          lastRegionSigRef.current = 'HIDDEN';
          void clearNativeTitlebarRegions();
          return;
        }

        const barRect = barRef.current.getBoundingClientRect();
        if (barRect.width <= 0 || barRect.height <= 0) return;

        const dragRect = {
          x: 0,
          y: Math.round(barRect.top),
          width: Math.round(window.innerWidth),
          height: Math.round(barRect.height),
        };

        const titlebarInteractive = Array.from(
          barRef.current.querySelectorAll<HTMLElement>('[data-no-drag="true"]'),
        );
        const sidebarTopInteractive = Array.from(
          document.querySelectorAll<HTMLElement>('[data-titlebar-no-drag="true"]'),
        );
        const interactiveEls = Array.from(
          new Set([...titlebarInteractive, ...sidebarTopInteractive]),
        );
        const noDragRects = interactiveEls
          .filter((el) => !el.classList.contains('is-np-quiet'))
          .map((el) => {
            const r = el.getBoundingClientRect();
            return {
              x: Math.floor(r.left),
              y: Math.floor(r.top),
              width: Math.ceil(r.width),
              height: Math.ceil(r.height),
            };
          })
          .filter((r) => r.width > 0 && r.height > 0);

        const mr = maxBtnRef.current?.getBoundingClientRect();
        const maxRect =
          mr && mr.width > 0 && mr.height > 0
            ? {
                x: Math.floor(mr.left),
                y: Math.floor(mr.top),
                width: Math.ceil(mr.width),
                height: Math.ceil(mr.height),
              }
            : null;

        const dpr = window.devicePixelRatio || 1;
        const sig = JSON.stringify([dpr, dragRect, noDragRects, maxRect]);
        if (sig === lastRegionSigRef.current) return;
        lastRegionSigRef.current = sig;

        // Pass CSS pixel height; syncNativeTitlebarRegions performs the single CSS -> physical conversion.
        void syncNativeTitlebarRegions({
          titlebarHeight: dragRect.height,
          dragRegions: [dragRect],
          noDragRegions: noDragRects,
          maximizeButtonRegion: maxRect,
        });
      });
    }, []);

    // Mount-only host setup & window event listeners
    useEffect(() => {
      if (!isHostAvailable()) return;
      let active = true;

      void setWindowDarkMode(true);
      void getWindowMaximized().then((maximized) => {
        if (active && maximized !== null) setIsMaximized(maximized);
      });

      const unsubChrome = subscribeWindowChromeEvents({
        onStateChanged: (maximized) => setIsMaximized(maximized),
        onDpiChanged: () => {
          lastRegionSigRef.current = '';
          syncTitlebarRegions();
        },
      });

      const ro = new ResizeObserver(() => syncTitlebarRegions());
      if (barRef.current) ro.observe(barRef.current);
      syncTitlebarRegions();

      return () => {
        active = false;
        if (syncRafRef.current !== null) {
          window.cancelAnimationFrame(syncRafRef.current);
          syncRafRef.current = null;
        }
        ro.disconnect();
        unsubChrome();
      };
    }, [syncTitlebarRegions]);

    // Auto-hide floating titlebar in Now Playing: reveal when cursor approaches top edge
    useEffect(() => {
      const clearTimer = () => {
        if (hideTimerRef.current !== null) {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
      };

      if (!isNowPlaying) {
        clearTimer();
        setBarRevealed(true);
        return;
      }

      // Gently fade away shortly after entering Now Playing unless cursor stays in top zone
      clearTimer();
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = null;
        setBarRevealed(false);
      }, 650);

      const scheduleHide = (delayMs = 450) => {
        clearTimer();
        hideTimerRef.current = window.setTimeout(() => {
          hideTimerRef.current = null;
          setBarRevealed(false);
        }, delayMs);
      };

      const onMouseMove = (e: MouseEvent) => {
        if (e.clientY <= 54) {
          clearTimer();
          setBarRevealed(true);
        } else if (e.clientY > 84) {
          if (hideTimerRef.current === null) {
            scheduleHide(420);
          }
        }
      };

      const onMouseLeave = () => {
        scheduleHide(360);
      };

      window.addEventListener('mousemove', onMouseMove, { passive: true });
      document.documentElement.addEventListener('mouseleave', onMouseLeave);

      return () => {
        clearTimer();
        window.removeEventListener('mousemove', onMouseMove);
        document.documentElement.removeEventListener('mouseleave', onMouseLeave);
      };
    }, [isNowPlaying]);

    const handleOpusBarLayoutChange = useCallback(() => {
      setOpusLayoutRev((v) => v + 1);
    }, []);

    // Re-sync hit-test regions when sidebar state, library mode, Opus search, or bar reveal state changes
    useEffect(() => {
      lastRegionSigRef.current = '';
      syncTitlebarRegions();
    }, [
      activeTab,
      sidebarOpen,
      isBarVisible,
      libraryMode,
      classicalSection,
      opusLayoutRev,
      syncTitlebarRegions,
    ]);

    const handleMouseDown = (e: React.MouseEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('[data-no-drag="true"]:not(.is-np-quiet)')) return;
      void startWindowDrag();
    };

    const handleDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-no-drag="true"]:not(.is-np-quiet)')) return;
      void toggleMaximizeWindow();
    };

    const windowControlsNode = (
      <div className="window-controls" data-no-drag="true">
        <button
          type="button"
          className="win-btn"
          data-no-drag="true"
          onClick={() => void openMiniPlayerPopup()}
          title="Open Floating Mini Player (Ctrl+Shift+M)"
          aria-label="Open Floating Mini Player"
        >
          <PictureInPicture2 size={14} />
        </button>
        <button
          type="button"
          className="win-btn"
          data-no-drag="true"
          onClick={() => void minimizeWindow()}
          title="Minimize"
          aria-label="Minimize"
        >
          <Minus size={14} />
        </button>
        <button
          ref={maxBtnRef}
          type="button"
          className="win-btn"
          data-no-drag="true"
          onClick={() => void toggleMaximizeWindow()}
          title={isMaximized ? 'Restore' : 'Maximize'}
          aria-label={isMaximized ? 'Restore' : 'Maximize'}
        >
          {isMaximized ? <Copy size={12} /> : <Square size={12} />}
        </button>
        <button
          type="button"
          className="win-btn win-btn-close"
          data-no-drag="true"
          onClick={() => void closeWindow()}
          title="Close"
          aria-label="Close"
        >
          <X size={15} />
        </button>
      </div>
    );

    return (
      <header
        ref={barRef}
        className={`titlebar ${isNowPlaying ? 'is-np-floating' : ''} ${!isBarVisible ? 'is-auto-hidden' : ''} ${isClassicalBar ? 'is-opus-mode' : ''}`}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
        onMouseEnter={() => {
          if (!isNowPlaying) return;
          if (hideTimerRef.current !== null) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
          }
          setBarRevealed(true);
        }}
        onFocus={() => {
          if (!isNowPlaying) return;
          if (hideTimerRef.current !== null) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
          }
          setBarRevealed(true);
        }}
        onBlur={(e) => {
          if (!isNowPlaying) return;
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          if (hideTimerRef.current !== null) {
            window.clearTimeout(hideTimerRef.current);
          }
          hideTimerRef.current = window.setTimeout(() => {
            hideTimerRef.current = null;
            setBarRevealed(false);
          }, 450);
        }}
      >
        {isClassicalBar && onLibraryModeChange && onClassicalSectionChange && onOpusSearchChange ? (
          <Suspense fallback={null}>
            <OpusTopBar
              libraryMode={libraryMode}
              onLibraryModeChange={onLibraryModeChange}
              activeSection={classicalSection}
              onSectionChange={onClassicalSectionChange}
              searchQuery={opusSearchQuery}
              onSearchChange={onOpusSearchChange}
              searchInputRef={opusSearchInputRef}
              searchOpenRequest={opusSearchOpenRequest}
              onConsumeSearchOpenRequest={onConsumeOpusSearchOpenRequest}
              matchBadge={opusMatchBadge}
              onLayoutChange={handleOpusBarLayoutChange}
              windowControls={windowControlsNode}
            />
          </Suspense>
        ) : (
          <>
            <div className="titlebar-left">
              {isNowPlaying && (
                <button
                  type="button"
                  className="np-back-arrow"
                  data-no-drag="true"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onTabChange('library')}
                  title="Back to Library (Esc)"
                  aria-label="Back to Library"
                >
                  <ChevronLeft size={20} strokeWidth={1.75} />
                </button>
              )}

              {!isNowPlaying && !sidebarOpen && (
                <button
                  type="button"
                  className="icon-btn titlebar-sidebar-btn"
                  data-no-drag="true"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onToggleSidebar}
                  title="Show Sidebar"
                  aria-label="Show Sidebar"
                >
                  <PanelLeftOpen size={16} strokeWidth={1.75} />
                </button>
              )}

              {!isNowPlaying && onLibraryModeChange && (
                <ModeSwitcher
                  mode={libraryMode}
                  onChange={onLibraryModeChange}
                  className={sidebarOpen ? 'is-sidebar-open-offset' : undefined}
                />
              )}
            </div>

            <div className="titlebar-right">{windowControlsNode}</div>
          </>
        )}
      </header>
    );
  },
);

Titlebar.displayName = 'Titlebar';
