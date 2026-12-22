import { useEffect, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import type { WindowRegion } from 'foo-webview-sdk';
import type { PlaybackSnapshot } from '@/types/models';
import { logDiag } from '@/services/diagLog';
import { playbackClock } from '@/services/playbackClock';
import {
  getStoredMiniMode,
  MAX_HOST_DPI_SCALE,
  MINI_MIN_SIZE,
  MINI_MODE_DIMS,
  MIN_HOST_DPI_SCALE,
  resolveHostDpiScale,
} from '@/services/miniPlayerLayout';
import { clamp, clamp01 } from '@/utils/math';

const MIN_NATIVE_TITLEBAR_PX = 24;
const MAX_NATIVE_TITLEBAR_PX = 100;
const DEFAULT_TITLEBAR_CSS_PX = 32;

let miniPopupWindowId: string | null = null;
let miniPopupOpenInFlight: Promise<boolean> | null = null;

function formatHostApiFailure(
  res: { success?: boolean; code?: string; error?: string } | null | undefined,
): string {
  if (!res) return 'Empty host response';
  const code = typeof res.code === 'string' && res.code.trim() ? res.code.trim() : '';
  const error = typeof res.error === 'string' && res.error.trim() ? res.error.trim() : '';
  if (code && error) return `${code}: ${error}`;
  return error || code || 'success=false';
}

function getEffectiveTitlebarDpr(): number {
  const raw = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return 1;
  }
  return clamp(raw, MIN_HOST_DPI_SCALE, MAX_HOST_DPI_SCALE);
}

export async function setReservedKeys(keys: string[]): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.keyboard.setReservedKeys(keys);
    if (!res.success) {
      logDiag('settings', 'Failed to register reserved host shortcuts', formatHostApiFailure(res));
    }
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to register reserved host shortcuts', err);
    return false;
  }
}

/**
 * Registers reserved shortcuts immediately when the native bridge is available,
 * or defers registration via `fb.ready()` on late WebView2 host injection.
 * Returns a cleanup callback that cancels any pending deferred registration.
 */
export function registerReservedKeysWhenReady(keys: string[]): () => void {
  if (fb.isAvailable()) {
    void setReservedKeys(keys);
    return () => {};
  }
  if (typeof fb.ready !== 'function') return () => {};
  let disposed = false;
  const readyPromise: Promise<unknown> = fb.ready();
  void readyPromise
    .then((readyResult) => {
      if (disposed || readyResult === false || !fb.isAvailable()) return;
      void setReservedKeys(keys);
    })
    .catch((err) => {
      if (!disposed) {
        logDiag('settings', 'Deferred reserved shortcut registration failed', err);
      }
    });
  return () => {
    disposed = true;
  };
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

/**
 * Synchronizes native titlebar hit-test regions with the foobar2000 WebView2 host.
 *
 * Units contract:
 * - `titlebarHeight` MUST be passed in **CSS pixels**; this function is the single
 *   CSS -> physical pixel conversion point (using `window.devicePixelRatio`, clamped to
 *   the host's `[24, 100]` physical pixel bounds without calling `getDpiScale()`).
 * - `dragRegions`, `noDragRegions`, and `maximizeButtonRegion` are passed in **CSS pixels**
 *   (scaled by `devicePixelRatio` on the host side per `foo-webview-sdk`).
 * - When `maximizeButtonRegion` is `null` or `undefined`, the Snap Layouts maximize button
 *   registration is explicitly cleared.
 */
export async function syncNativeTitlebarRegions(opts: {
  titlebarHeight: number;
  dragRegions: WindowRegion[];
  noDragRegions: WindowRegion[];
  maximizeButtonRegion?: WindowRegion | null;
}): Promise<void> {
  if (!fb.isAvailable()) return;
  try {
    const cssHeight =
      Number.isFinite(opts.titlebarHeight) && opts.titlebarHeight > 0
        ? opts.titlebarHeight
        : DEFAULT_TITLEBAR_CSS_PX;
    const physicalTitlebarHeight = clamp(
      Math.round(cssHeight * getEffectiveTitlebarDpr()),
      MIN_NATIVE_TITLEBAR_PX,
      MAX_NATIVE_TITLEBAR_PX,
    );

    const ops: Array<{
      name: string;
      promise: Promise<{ success: boolean; code?: string; error?: string }>;
    }> = [
      { name: 'setTitlebarHeight', promise: fb.ui.setTitlebarHeight(physicalTitlebarHeight) },
      { name: 'setDragRegions', promise: fb.ui.setDragRegions(opts.dragRegions) },
      { name: 'setNoDragRegions', promise: fb.ui.setNoDragRegions(opts.noDragRegions) },
      {
        name: 'setMaximizeButtonRegion',
        promise: fb.ui.setMaximizeButtonRegion(opts.maximizeButtonRegion ?? undefined),
      },
    ];

    const settled = await Promise.allSettled(ops.map((op) => op.promise));
    for (let i = 0; i < settled.length; i++) {
      const result = settled[i];
      if (result.status === 'rejected') {
        logDiag('settings', `Native titlebar sync failed (${ops[i].name})`, result.reason);
      } else if (!result.value?.success) {
        logDiag(
          'settings',
          `Native titlebar sync failed (${ops[i].name})`,
          formatHostApiFailure(result.value),
        );
      }
    }
  } catch (err) {
    logDiag('settings', 'Failed to sync native titlebar regions', err);
  }
}

export async function clearNativeTitlebarRegions(): Promise<void> {
  if (!fb.isAvailable()) return;
  try {
    const ops: Array<{
      name: string;
      promise: Promise<{ success: boolean; code?: string; error?: string }>;
    }> = [
      { name: 'clearDragRegions', promise: fb.ui.clearDragRegions() },
      { name: 'clearNoDragRegions', promise: fb.ui.clearNoDragRegions() },
      { name: 'setMaximizeButtonRegion', promise: fb.ui.setMaximizeButtonRegion(undefined) },
    ];

    const settled = await Promise.allSettled(ops.map((op) => op.promise));
    for (let i = 0; i < settled.length; i++) {
      const result = settled[i];
      if (result.status === 'rejected') {
        logDiag('settings', `Native titlebar clear failed (${ops[i].name})`, result.reason);
      } else if (!result.value?.success) {
        logDiag(
          'settings',
          `Native titlebar clear failed (${ops[i].name})`,
          formatHostApiFailure(result.value),
        );
      }
    }
  } catch (err) {
    logDiag('settings', 'Failed to clear native titlebar regions', err);
  }
}

export function subscribeWindowChromeEvents(handlers: {
  onStateChanged?: (isMaximized: boolean) => void;
  onDpiChanged?: () => void;
}): () => void {
  const attach = (): Array<() => void> => {
    const attached: Array<() => void> = [];
    if (handlers.onStateChanged) {
      const cb = handlers.onStateChanged;
      attached.push(
        fb.on('window:stateChanged', (data) => {
          if (typeof data?.isMaximized === 'boolean') {
            cb(data.isMaximized);
          }
        }),
      );
    }
    if (handlers.onDpiChanged) {
      attached.push(fb.on('window:dpiChanged', handlers.onDpiChanged));
    }
    return attached;
  };

  if (fb.isAvailable()) {
    const unsubs = attach();
    return () => {
      for (const u of unsubs) u();
    };
  }

  if (typeof fb.ready !== 'function') return () => {};
  let disposed = false;
  let unsubs: Array<() => void> = [];
  const readyPromise: Promise<unknown> = fb.ready();
  void readyPromise
    .then((readyResult) => {
      if (disposed || readyResult === false || !fb.isAvailable()) return;
      unsubs = attach();
    })
    .catch((err) => {
      if (!disposed) {
        logDiag('settings', 'Deferred window chrome subscription failed', err);
      }
    });

  return () => {
    disposed = true;
    for (const u of unsubs) u();
    unsubs = [];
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
          const focusRes = await fb.ui.focus(existing.windowId).catch((err) => {
            logDiag('settings', 'Failed to focus existing Mini-Player popup', err);
            return null;
          });
          if (focusRes?.success) {
            miniPopupWindowId = existing.windowId;
            return true;
          }
          if (focusRes) {
            logDiag(
              'settings',
              'Failed to focus existing Mini-Player popup',
              formatHostApiFailure(focusRes),
            );
          }
          miniPopupWindowId = null;
        } else {
          miniPopupWindowId = null;
        }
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
      if (!res.success) {
        logDiag('settings', 'Failed to create Mini-Player popup', formatHostApiFailure(res));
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
  const [hostReady, setHostReady] = useState<boolean>(() => fb.isAvailable());

  // 0) Support late WebView2 host injection via fb.ready() when bridge isn't ready on first render
  useEffect(() => {
    if (hostReady) return;
    if (fb.isAvailable()) {
      setHostReady(true);
      return;
    }
    if (typeof fb.ready !== 'function') return;
    let disposed = false;
    const readyPromise: Promise<unknown> = fb.ready();
    void readyPromise
      .then((readyResult) => {
        if (disposed || readyResult === false || !fb.isAvailable()) return;
        setHostReady(true);
      })
      .catch((err) => {
        if (!disposed) {
          logDiag('settings', 'Host bridge readiness wait failed', err);
        }
      });
    return () => {
      disposed = true;
    };
  }, [hostReady]);

  // 1) One-time rich WebView2 Tray Menu setup + track popup lifecycle
  useEffect(() => {
    if (!hostReady || !fb.isAvailable()) return;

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
      .then((res) => {
        if (!res.success) {
          logDiag('settings', 'Tray context menu setup rejected', formatHostApiFailure(res));
        }
      })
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
  }, [hostReady]);

  const hasTrack = Boolean(playback.track);
  const trackTitle = playback.track?.title;
  const trackArtist = playback.track?.artist;
  const trackPath = playback.track?.path;
  const trackDuration = playback.track?.duration;

  // 2) Dynamic native window title
  useEffect(() => {
    if (!hostReady || !fb.isAvailable()) return;
    const nextTitle =
      hasTrack && playback.state !== 'stopped'
        ? `${trackTitle || 'Untitled'} — ${trackArtist || 'Unknown Artist'} · foobar2000`
        : 'Atelier — foobar2000';
    if (nextTitle === lastTitleRef.current) return;
    let cancelled = false;
    void fb.ui
      .setTitle(nextTitle)
      .then((res) => {
        if (cancelled) return;
        if (res.success) {
          lastTitleRef.current = nextTitle;
        } else {
          logDiag('settings', 'Failed to update native window title', formatHostApiFailure(res));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          logDiag('settings', 'Failed to update native window title', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hostReady, hasTrack, trackTitle, trackArtist, playback.state]);

  // 3) Throttled Windows Taskbar progress indicator (works even while window is minimized/hidden)
  useEffect(() => {
    if (!hostReady || !fb.isAvailable()) return;

    if (!taskbarProgressEnabled || playback.state === 'stopped' || !trackPath) {
      void fb.taskbar
        .setProgress({ state: 'none', value: 0 })
        .then((res) => {
          if (!res.success) {
            logDiag('settings', 'Failed to clear taskbar progress', formatHostApiFailure(res));
          }
        })
        .catch((err) => {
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
        .then((res) => {
          if (!res.success) {
            logDiag('settings', 'Failed to push taskbar progress', formatHostApiFailure(res));
          }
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
    };
  }, [
    hostReady,
    playback.state,
    trackPath,
    playback.duration,
    trackDuration,
    taskbarProgressEnabled,
  ]);

  // 4) Clear taskbar progress strictly on unmount (never between active track/pause transitions)
  useEffect(() => {
    return () => {
      if (!fb.isAvailable()) return;
      void fb.taskbar
        .setProgress({ state: 'none', value: 0 })
        .then((res) => {
          if (!res.success) {
            logDiag(
              'settings',
              'Failed to reset taskbar progress on unmount',
              formatHostApiFailure(res),
            );
          }
        })
        .catch((err) => {
          logDiag('settings', 'Failed to reset taskbar progress on unmount', err);
        });
    };
  }, []);
}
