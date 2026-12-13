import { useEffect, useRef } from 'react';
import fb from 'foo-webview-sdk';
import type { WindowRegion } from 'foo-webview-sdk';
import type { PlaybackSnapshot } from '@/types/models';
import { logDiag } from '@/services/diagLog';
import { playbackClock } from '@/services/playbackClock';
import {
  getStoredMiniMode,
  MINI_MIN_SIZE,
  MINI_MODE_DIMS,
  resolveHostDpiScale,
} from '@/services/miniPlayerLayout';
import { clamp01 } from '@/utils/math';

let miniPopupWindowId: string | null = null;
let miniPopupOpenInFlight: Promise<boolean> | null = null;

export async function setReservedKeys(keys: string[]): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.keyboard.setReservedKeys(keys);
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to register reserved host shortcuts', err);
    return false;
  }
}

export async function toggleFullscreen(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.toggleFullscreen();
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to toggle fullscreen', err);
    return false;
  }
}

export async function startWindowDrag(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.startDrag();
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to start native window drag', err);
    return false;
  }
}

export async function minimizeWindow(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.minimize();
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to minimize window', err);
    return false;
  }
}

export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.toggleMaximize();
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to toggle maximize window', err);
    return false;
  }
}

export async function closeWindow(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.close();
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to close window', err);
    return false;
  }
}

export async function focusWindow(windowId: string): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.focus(windowId);
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to focus window', err);
    return false;
  }
}

export async function setWindowDarkMode(dark: boolean): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.setDarkMode(dark);
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to set window dark mode', err);
    return false;
  }
}

export async function setWindowCornerPreference(mode: string): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.setCornerPreference(mode);
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to set window corner preference', err);
    return false;
  }
}

export async function setWindowSize(width: number, height: number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.setSize(width, height);
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to resize window', err);
    return false;
  }
}

export async function setWindowMinSize(width: number, height: number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.ui.setMinSize(width, height);
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to set window min size', err);
    return false;
  }
}

export async function getWindowMaximized(): Promise<boolean | null> {
  if (!fb.isAvailable()) return null;
  try {
    const res = await fb.ui.isMaximized();
    return res.success ? Boolean(res.isMaximized) : null;
  } catch (err) {
    logDiag('settings', 'Failed to query window maximized state', err);
    return null;
  }
}

export async function syncNativeTitlebarRegions(opts: {
  titlebarHeight: number;
  dragRegions: WindowRegion[];
  noDragRegions: WindowRegion[];
  maximizeButtonRegion?: WindowRegion | null;
}): Promise<void> {
  if (!fb.isAvailable()) return;
  try {
    const tasks: Array<Promise<unknown>> = [
      fb.ui.setTitlebarHeight(opts.titlebarHeight),
      fb.ui.setDragRegions(opts.dragRegions),
      fb.ui.setNoDragRegions(opts.noDragRegions),
    ];
    if (opts.maximizeButtonRegion) {
      tasks.push(fb.ui.setMaximizeButtonRegion(opts.maximizeButtonRegion));
    }
    await Promise.all(tasks);
  } catch (err) {
    logDiag('settings', 'Failed to sync native titlebar regions', err);
  }
}

export async function clearNativeTitlebarRegions(): Promise<void> {
  if (!fb.isAvailable()) return;
  try {
    await Promise.all([
      fb.ui.clearDragRegions(),
      fb.ui.clearNoDragRegions(),
      fb.ui.setTitlebarHeight(0),
    ]);
  } catch (err) {
    logDiag('settings', 'Failed to clear native titlebar regions', err);
  }
}

export function subscribeWindowChromeEvents(handlers: {
  onStateChanged?: (isMaximized: boolean) => void;
  onDpiChanged?: () => void;
}): () => void {
  if (!fb.isAvailable()) return () => {};
  const unsubs: Array<() => void> = [];
  if (handlers.onStateChanged) {
    const cb = handlers.onStateChanged;
    unsubs.push(
      fb.on('window:stateChanged', (data) => {
        if (typeof data?.isMaximized === 'boolean') {
          cb(data.isMaximized);
        }
      }),
    );
  }
  if (handlers.onDpiChanged) {
    unsubs.push(fb.on('window:dpiChanged', handlers.onDpiChanged));
  }
  return () => {
    for (const u of unsubs) u();
  };
}

/**
 * Opens or focuses the frameless always-on-top floating Mini-Player popup.
 * Uses DPI-aware logical sizing so layout never clips at 125%–200% Windows scaling.
 */
export async function openMiniPlayerPopup(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  if (miniPopupOpenInFlight) return miniPopupOpenInFlight;

  miniPopupOpenInFlight = (async () => {
    try {
      const list = await fb.ui.getAllWindows().catch((err) => {
        logDiag('settings', 'Failed to enumerate existing windows', err);
        return null;
      });
      if (list?.success) {
        const existing =
          (miniPopupWindowId && list.items.find((w) => w.windowId === miniPopupWindowId)) ||
          list.items.find((w) => !w.isMain && w.profile === 'miniPlayer');
        if (existing) {
          miniPopupWindowId = existing.windowId;
          await fb.ui.focus(existing.windowId);
          return true;
        }
        miniPopupWindowId = null;
      }

      const scale = await resolveHostDpiScale();
      const { w: cssW, h: cssH } = MINI_MODE_DIMS[getStoredMiniMode()];

      const res = await fb.ui.createPopup({
        url: 'mini',
        title: 'foobar2000 Mini Player',
        profile: 'miniPlayer',
        width: Math.round(cssW * scale),
        height: Math.round(cssH * scale),
        minWidth: Math.round(MINI_MIN_SIZE.w * scale),
        minHeight: Math.round(MINI_MIN_SIZE.h * scale),
        frame: false,
        resizable: false,
        alwaysOnTop: true,
      });
      if (res.success && res.windowId) {
        miniPopupWindowId = res.windowId;
        return true;
      }
      return false;
    } catch (err) {
      logDiag('settings', 'Failed to open Mini-Player popup', err);
      return false;
    } finally {
      miniPopupOpenInFlight = null;
    }
  })();

  return miniPopupOpenInFlight;
}

/**
 * Integrates foobar2000 with Windows 11 native shell chrome:
 * - Dynamic window title (`Title — Artist · foobar2000`)
 * - Taskbar progress bar (`normal` / `paused` / `none`, continues updating even when minimized/hidden)
 * - Rich WebView2 system tray menu with native `playbackAction` controls (work even when suspended!)
 */
export function useWindowsIntegration(
  playback: PlaybackSnapshot,
  taskbarProgressEnabled: boolean,
): void {
  const lastTitleRef = useRef<string>('');
  const lastTaskbarPushRef = useRef<number>(0);

  // 1) One-time rich WebView2 Tray Menu setup + track popup lifecycle
  useEffect(() => {
    if (!fb.isAvailable()) return;

    void fb.tray
      .setContextMenu(
        [
          { id: 'tray-np', type: 'nowplaying' },
          { type: 'separator' },
          { id: 'tray-play', label: 'Play / Pause', playbackAction: 'play-pause' },
          { id: 'tray-prev', label: 'Previous Track', playbackAction: 'previous' },
          { id: 'tray-next', label: 'Next Track', playbackAction: 'next' },
          { id: 'tray-stop', label: 'Stop', playbackAction: 'stop' },
          { type: 'separator' },
          { id: 'tray-mini', label: 'Open Mini Player' },
          { type: 'separator' },
          { id: '_sys_show', label: 'Show foobar2000' },
          { id: '_sys_exit', label: 'Exit' },
        ],
        {
          render: 'webview',
          autoNowPlaying: true,
          showPlaybackControls: false,
          showSystemItems: false,
          backdrop: 'acrylic',
          backdropDarkMode: true,
          closeAnimationMs: 120,
        },
      )
      .catch((err) => {
        logDiag('settings', 'Tray context menu setup skipped or failed', err);
      });

    const unsubTray = fb.on('tray:menuItemClicked', (data) => {
      if (data?.id === 'tray-mini') {
        void openMiniPlayerPopup();
      }
    });

    const unsubPopupClosed = fb.on('window:popupClosed', (data) => {
      if (data?.windowId && data.windowId === miniPopupWindowId) {
        miniPopupWindowId = null;
      }
    });

    return () => {
      unsubTray();
      unsubPopupClosed();
    };
  }, []);

  const hasTrack = Boolean(playback.track);
  const trackTitle = playback.track?.title;
  const trackArtist = playback.track?.artist;
  const trackPath = playback.track?.path;
  const trackDuration = playback.track?.duration;

  // 2) Dynamic native window title
  useEffect(() => {
    if (!fb.isAvailable()) return;
    const nextTitle =
      hasTrack && playback.state !== 'stopped'
        ? `${trackTitle || 'Untitled'} — ${trackArtist || 'Unknown Artist'} · foobar2000`
        : 'Atelier — foobar2000';
    if (nextTitle === lastTitleRef.current) return;
    lastTitleRef.current = nextTitle;
    void fb.ui.setTitle(nextTitle).catch((err) => {
      logDiag('settings', 'Failed to update native window title', err);
    });
  }, [hasTrack, trackTitle, trackArtist, playback.state]);

  // 3) Throttled Windows Taskbar progress indicator (works even while window is minimized/hidden)
  useEffect(() => {
    if (!fb.isAvailable()) return;

    if (!taskbarProgressEnabled || playback.state === 'stopped' || !trackPath) {
      void fb.taskbar.setProgress({ state: 'none', value: 0 }).catch((err) => {
        logDiag('settings', 'Failed to clear taskbar progress', err);
      });
      return;
    }

    let trailingTimer: number | null = null;
    const taskState = playback.state === 'paused' ? 'paused' : 'normal';

    const pushProgress = (force: boolean) => {
      const now = performance.now();
      const elapsed = now - lastTaskbarPushRef.current;
      if (!force && elapsed < 1200) {
        if (trailingTimer === null) {
          trailingTimer = window.setTimeout(() => {
            trailingTimer = null;
            pushProgress(true);
          }, 1200 - elapsed);
        }
        return;
      }
      if (trailingTimer !== null) {
        window.clearTimeout(trailingTimer);
        trailingTimer = null;
      }
      lastTaskbarPushRef.current = now;
      const snap = playbackClock.getSnapshot();
      const dur = snap.duration || playback.duration || trackDuration || 0;
      const frac = dur > 0 ? clamp01(snap.position / dur) : 0;
      void fb.taskbar
        .setProgress({
          state: taskState,
          value: frac,
        })
        .catch((err) => {
          logDiag('settings', 'Failed to push taskbar progress', err);
        });
    };

    pushProgress(true);
    const unsubSeeked = fb.on('playback:seeked', () => pushProgress(true));
    // Maintain a gentle 1.2s timer while playing so taskbar progress still advances when minimized
    const bgTimer =
      playback.state === 'playing' ? window.setInterval(() => pushProgress(false), 1200) : null;

    return () => {
      unsubSeeked();
      if (bgTimer !== null) window.clearInterval(bgTimer);
      if (trailingTimer !== null) window.clearTimeout(trailingTimer);
      void fb.taskbar.setProgress({ state: 'none', value: 0 }).catch((err) => {
        logDiag('settings', 'Failed to reset taskbar progress on cleanup', err);
      });
    };
  }, [playback.state, trackPath, playback.duration, trackDuration, taskbarProgressEnabled]);
}
