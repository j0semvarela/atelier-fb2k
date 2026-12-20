// @vitest-environment happy-dom
import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { resolveHostDpiScale } from '@/services/miniPlayerLayout';
import {
  clearNativeTitlebarRegions,
  openMiniPlayerPopup,
  registerReservedKeysWhenReady,
  subscribeWindowChromeEvents,
  syncNativeTitlebarRegions,
  useWindowsIntegration,
} from '@/services/windowsIntegration';
import { Titlebar } from '@/components/Titlebar';

function setDevicePixelRatio(value: number): () => void {
  const original = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', {
    configurable: true,
    writable: true,
    value,
  });
  return () => {
    if (original) {
      Object.defineProperty(window, 'devicePixelRatio', original);
    } else {
      Object.defineProperty(window, 'devicePixelRatio', {
        configurable: true,
        writable: true,
        value: 1,
      });
    }
  };
}

describe('windowsIntegration, miniPlayerLayout & Titlebar native chrome', () => {
  let restoreDpr: (() => void) | null = null;

  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearDiagLog();
    fbMock.isAvailable.mockReturnValue(true);
    restoreDpr = setDevicePixelRatio(1);
  });

  afterEach(() => {
    restoreDpr?.();
    restoreDpr = null;
  });

  // --- Ola 1B: EM-018 ---
  it('[EM-018] converts 32 CSS px titlebar height to exact 48 physical px at 1.5x DPI without double scaling or getDpiScale(), clears maximize button region, and logs ApiFailure', async () => {
    restoreDpr?.();
    restoreDpr = setDevicePixelRatio(1.5);

    // 1) Direct syncNativeTitlebarRegions: 32 CSS px @ 1.5x -> exact 48 physical px, 0 getDpiScale() calls
    await syncNativeTitlebarRegions({
      titlebarHeight: 32,
      dragRegions: [{ x: 0, y: 0, width: 1200, height: 32 }],
      noDragRegions: [{ x: 1080, y: 0, width: 120, height: 32 }],
      maximizeButtonRegion: null,
    });

    expect(fbMock.ui.setTitlebarHeight).toHaveBeenCalledWith(48);
    expect(fbMock.ui.getDpiScale).not.toHaveBeenCalled();
    // Must explicitly clear Snap Layouts maximize region when null/undefined
    expect(fbMock.ui.setMaximizeButtonRegion).toHaveBeenCalledWith(undefined);

    // 2) End-to-end Titlebar mount at 1.5x DPI with 32 CSS px header -> exact 48 physical px (NEVER 72), 0 getDpiScale()
    fbMock.ui.setTitlebarHeight.mockClear();
    fbMock.ui.getDpiScale.mockClear();

    const origRaf = window.requestAnimationFrame;
    const origCancelRaf = window.cancelAnimationFrame;
    const origResizeObserver = globalThis.ResizeObserver;
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.tagName === 'HEADER') {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 1200,
            bottom: 32,
            width: 1200,
            height: 32,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          x: 1120,
          y: 0,
          top: 0,
          left: 1120,
          right: 1160,
          bottom: 32,
          width: 40,
          height: 32,
          toJSON: () => ({}),
        } as DOMRect;
      });
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = vi.fn();
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      const { unmount } = render(
        <Titlebar
          activeTab="library"
          onTabChange={vi.fn()}
          sidebarOpen={true}
          onToggleSidebar={vi.fn()}
        />,
      );
      await Promise.resolve();
      expect(fbMock.ui.setTitlebarHeight).toHaveBeenCalledWith(48);
      expect(fbMock.ui.setTitlebarHeight).not.toHaveBeenCalledWith(72);
      expect(fbMock.ui.getDpiScale).not.toHaveBeenCalled();
      unmount();
    } finally {
      rectSpy.mockRestore();
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCancelRaf;
      globalThis.ResizeObserver = origResizeObserver;
    }

    // 3) clearNativeTitlebarRegions() must NOT call illegal setTitlebarHeight(0) and MUST clear maximize button region
    fbMock.ui.setTitlebarHeight.mockClear();
    fbMock.ui.setMaximizeButtonRegion.mockClear();
    fbMock.ui.clearDragRegions.mockClear();
    fbMock.ui.clearNoDragRegions.mockClear();

    await clearNativeTitlebarRegions();
    expect(fbMock.ui.setTitlebarHeight).not.toHaveBeenCalled();
    expect(fbMock.ui.clearDragRegions).toHaveBeenCalledTimes(1);
    expect(fbMock.ui.clearNoDragRegions).toHaveBeenCalledTimes(1);
    expect(fbMock.ui.setMaximizeButtonRegion).toHaveBeenCalledWith(undefined);

    // 4) ApiFailure responses from native titlebar calls must be logged to diagLog
    clearDiagLog();
    fbMock.ui.setTitlebarHeight.mockResolvedValueOnce({
      success: false,
      code: 'INVALID_PARAMS',
      error: 'Height must be between 24 and 100',
    });
    await syncNativeTitlebarRegions({
      titlebarHeight: 32,
      dragRegions: [],
      noDragRegions: [],
    });
    expect(
      getDiagEntries().some(
        (e) =>
          e.detail?.includes('INVALID_PARAMS') &&
          e.detail?.includes('Height must be between 24 and 100'),
      ),
    ).toBe(true);

    clearDiagLog();
    fbMock.ui.clearDragRegions.mockResolvedValueOnce({
      success: false,
      code: 'NOT_FOUND',
      error: 'Window gone',
    });
    await clearNativeTitlebarRegions();
    expect(getDiagEntries().some((e) => e.detail?.includes('Window gone'))).toBe(true);
  });

  // --- Ola 1B: EM-020 ---
  it('[EM-020] falls back to createPopup when focusing a stale mini popup fails and avoids clearing taskbar progress between active playback transitions', async () => {
    // 1) openMiniPlayerPopup: focus returns { success: false } -> logs diag, clears stale ID, creates new popup
    fbMock.ui.getAllWindows.mockResolvedValueOnce({
      success: true,
      items: [
        {
          windowId: 'stale-mini-1',
          isMain: false,
          title: 'foobar2000 Mini Player',
          profile: 'miniPlayer',
          url: 'mini',
          behavior: {},
          resolvedBehavior: {
            showInTaskbar: false,
            showInAltTab: false,
            keepVisibleOnShowDesktop: true,
            allowMinimize: false,
            owner: 'none',
            noActivate: false,
          },
          backdropPolicy: {},
          resolvedBackdropPolicy: {
            activeEffect: 'none',
            inactiveEffect: 'none',
            darkMode: true,
            reapplyOnActivate: false,
          },
          capabilities: {
            supportsBackdropPolicy: false,
            supportsFrameless: true,
            supportsCornerPreference: true,
            supportsPopupBehavior: true,
            supportsMicaAlt: false,
            supportsFullscreen: false,
          },
          bounds: { x: 0, y: 0, width: 444, height: 124 },
          shell: {},
        },
      ],
    });
    fbMock.ui.focus.mockResolvedValueOnce({
      success: false,
      code: 'NOT_FOUND',
      error: 'Popup already closed',
    });
    fbMock.ui.createPopup.mockResolvedValueOnce({
      success: true,
      windowId: 'fresh-mini-2',
    });

    const opened = await openMiniPlayerPopup();
    expect(opened).toBe(true);
    expect(fbMock.ui.focus).toHaveBeenCalledWith('stale-mini-1');
    expect(fbMock.ui.createPopup).toHaveBeenCalledTimes(1);
    expect(getDiagEntries().some((e) => e.detail?.includes('Popup already closed'))).toBe(true);

    // 2) useWindowsIntegration: playing -> paused and track A -> track B MUST NOT emit intermediate state:'none'
    fbMock.taskbar.setProgress.mockClear();
    const trackA = makeTrack({
      handle: 'h-ta',
      path: 'C:\\Music\\A.flac',
      title: 'Song A',
      artist: 'Artist A',
      duration: 200,
    });
    const trackB = makeTrack({
      handle: 'h-tb',
      path: 'C:\\Music\\B.flac',
      title: 'Song B',
      artist: 'Artist B',
      duration: 180,
    });

    const { rerender, unmount } = renderHook(
      ({ playback, enabled }) => useWindowsIntegration(playback, enabled),
      {
        initialProps: {
          playback: makePlayback({ state: 'playing', track: trackA, position: 50, duration: 200 }),
          enabled: true,
        },
      },
    );

    expect(fbMock.taskbar.setProgress).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'normal' }),
    );
    fbMock.taskbar.setProgress.mockClear();

    // Transition playing -> paused: NO intermediate state:'none'
    rerender({
      playback: makePlayback({ state: 'paused', track: trackA, position: 50, duration: 200 }),
      enabled: true,
    });
    const statesOnPause = fbMock.taskbar.setProgress.mock.calls.map((c) => c[0]?.state);
    expect(statesOnPause).toEqual(['paused']);

    fbMock.taskbar.setProgress.mockClear();

    // Transition track A -> track B while playing: NO intermediate state:'none'
    rerender({
      playback: makePlayback({ state: 'playing', track: trackB, position: 0, duration: 180 }),
      enabled: true,
    });
    const statesOnTrackChange = fbMock.taskbar.setProgress.mock.calls.map((c) => c[0]?.state);
    expect(statesOnTrackChange).toEqual(['normal']);

    fbMock.taskbar.setProgress.mockClear();

    // Unmount DOES clear taskbar progress with state:'none'
    unmount();
    expect(fbMock.taskbar.setProgress).toHaveBeenCalledWith({ state: 'none', value: 0 });
  });

  // --- Ola 1B: EM-075 ---
  it('[EM-075] sanitizes non-finite and extreme DPI scales in resolveHostDpiScale() and logs catch failures to diagLog', async () => {
    // 1) Offline with Infinity devicePixelRatio -> must NOT return Infinity
    fbMock.isAvailable.mockReturnValue(false);
    restoreDpr?.();
    restoreDpr = setDevicePixelRatio(Number.POSITIVE_INFINITY);
    const offlineInf = await resolveHostDpiScale();
    expect(Number.isFinite(offlineInf)).toBe(true);
    expect(offlineInf).toBeGreaterThanOrEqual(1);
    expect(offlineInf).toBeLessThanOrEqual(4);

    // 2) Host returns extreme/non-finite scales -> clamped to [1, 4] or safe fallback
    fbMock.isAvailable.mockReturnValue(true);
    restoreDpr?.();
    restoreDpr = setDevicePixelRatio(1.25);

    fbMock.ui.getDpiScale.mockResolvedValueOnce({
      success: true,
      dpi: 9600,
      scale: Number.POSITIVE_INFINITY,
    });
    expect(await resolveHostDpiScale()).toBe(1.25);

    fbMock.ui.getDpiScale.mockResolvedValueOnce({ success: true, dpi: 4800, scale: 50 });
    expect(await resolveHostDpiScale()).toBe(4);

    fbMock.ui.getDpiScale.mockResolvedValueOnce({ success: true, dpi: 1, scale: 0.01 });
    expect(await resolveHostDpiScale()).toBe(1);

    // 3) getDpiScale() throws -> logs to diagLog and returns safe fallback
    clearDiagLog();
    fbMock.ui.getDpiScale.mockRejectedValueOnce(new Error('DPI query crashed'));
    expect(await resolveHostDpiScale()).toBe(1.25);
    expect(
      getDiagEntries().some((e) => e.scope === 'settings' && e.detail?.includes('DPI query crashed')),
    ).toBe(true);

    // 4) openMiniPlayerPopup uses bounded finite dimensions even if host returns extreme scale
    fbMock.ui.getAllWindows.mockResolvedValueOnce({ success: true, items: [] });
    fbMock.ui.getDpiScale.mockResolvedValueOnce({ success: true, dpi: 4800, scale: 50 });
    fbMock.ui.createPopup.mockResolvedValueOnce({ success: true, windowId: 'bounded-mini' });
    expect(await openMiniPlayerPopup()).toBe(true);
    const popupArgs = fbMock.ui.createPopup.mock.calls.at(-1)?.[0];
    expect(Number.isFinite(popupArgs?.width)).toBe(true);
    expect(popupArgs?.width).toBe(444 * 4);
    expect(popupArgs?.height).toBe(124 * 4);
  });

  // --- Ola 1B: EM-076 ---
  it('[EM-076] supports fb.ready() late injection, early disposal, and rejection/false guards in subscribeWindowChromeEvents and useWindowsIntegration', async () => {
    // --- A) subscribeWindowChromeEvents ---
    // A1) Late injection success
    fbMock.isAvailable.mockReturnValue(false);
    const chromeReadyOk = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(chromeReadyOk.promise);
    const onState = vi.fn();
    const onDpi = vi.fn();
    const unsubChrome = subscribeWindowChromeEvents({
      onStateChanged: onState,
      onDpiChanged: onDpi,
    });
    expect(fbMock.listenerCount('window:stateChanged')).toBe(0);

    fbMock.isAvailable.mockReturnValue(true);
    chromeReadyOk.resolve(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(fbMock.listenerCount('window:stateChanged')).toBe(1);
    expect(fbMock.listenerCount('window:dpiChanged')).toBe(1);
    fbMock.emit('window:stateChanged', { isMaximized: true });
    fbMock.emit('window:dpiChanged');
    expect(onState).toHaveBeenCalledWith(true);
    expect(onDpi).toHaveBeenCalledTimes(1);
    unsubChrome();
    expect(fbMock.listenerCount()).toBe(0);

    // A2) Unsubscribe before ready() resolves -> 0 leaked listeners
    fbMock.isAvailable.mockReturnValue(false);
    const chromeReadyCancel = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(chromeReadyCancel.promise);
    const unsubEarly = subscribeWindowChromeEvents({ onStateChanged: vi.fn() });
    unsubEarly();
    fbMock.isAvailable.mockReturnValue(true);
    chromeReadyCancel.resolve(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.listenerCount()).toBe(0);

    // A3) ready() resolves false or rejects -> 0 listeners, 0 unhandled rejections
    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockResolvedValueOnce(false);
    const uFalse = subscribeWindowChromeEvents({ onStateChanged: vi.fn() });
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.listenerCount()).toBe(0);
    uFalse();

    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockRejectedValueOnce(new Error('chrome ready timeout'));
    const uRej = subscribeWindowChromeEvents({ onStateChanged: vi.fn() });
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.listenerCount()).toBe(0);
    uRej();

    // --- B) useWindowsIntegration ---
    const track = makeTrack({
      handle: 'h-late',
      path: 'C:\\Music\\Late.flac',
      title: 'Late Track',
      artist: 'Late Artist',
      duration: 120,
    });
    const playingSnap = makePlayback({ state: 'playing', track, position: 30, duration: 120 });

    // B1) Late injection success
    fbMock.isAvailable.mockReturnValue(false);
    const hookReadyOk = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(hookReadyOk.promise);
    const hook1 = renderHook(() => useWindowsIntegration(playingSnap, true));
    expect(fbMock.tray.setContextMenu).not.toHaveBeenCalled();
    expect(fbMock.ui.setTitle).not.toHaveBeenCalled();
    expect(fbMock.taskbar.setProgress).not.toHaveBeenCalled();

    await act(async () => {
      fbMock.isAvailable.mockReturnValue(true);
      hookReadyOk.resolve(true);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fbMock.tray.setContextMenu).toHaveBeenCalledTimes(1);
    expect(fbMock.ui.setTitle).toHaveBeenCalledWith('Late Track — Late Artist · foobar2000');
    expect(fbMock.taskbar.setProgress).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'normal' }),
    );
    hook1.unmount();

    // B2) Unmount before ready() resolves -> 0 IPC, 0 leaked listeners
    fbMock.tray.setContextMenu.mockClear();
    fbMock.ui.setTitle.mockClear();
    fbMock.taskbar.setProgress.mockClear();
    fbMock.isAvailable.mockReturnValue(false);
    const hookReadyCancel = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(hookReadyCancel.promise);
    const hook2 = renderHook(() => useWindowsIntegration(playingSnap, true));
    hook2.unmount();

    await act(async () => {
      fbMock.isAvailable.mockReturnValue(true);
      hookReadyCancel.resolve(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fbMock.tray.setContextMenu).not.toHaveBeenCalled();
    expect(fbMock.ui.setTitle).not.toHaveBeenCalled();
    expect(fbMock.listenerCount()).toBe(0);

    // B3) ready() resolves false or rejects -> 0 IPC, 0 listeners, 0 unhandled rejections
    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockResolvedValueOnce(false);
    const hook3 = renderHook(() => useWindowsIntegration(playingSnap, true));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fbMock.tray.setContextMenu).not.toHaveBeenCalled();
    expect(fbMock.listenerCount()).toBe(0);
    hook3.unmount();

    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockRejectedValueOnce(new Error('hook ready timeout'));
    const hook4 = renderHook(() => useWindowsIntegration(playingSnap, true));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fbMock.tray.setContextMenu).not.toHaveBeenCalled();
    expect(fbMock.listenerCount()).toBe(0);
    hook4.unmount();
  });

  // --- Ola 1B: EM-077 ---
  it('[EM-077] updates lastTitleRef only after setTitle succeeds and logs { success: false } from tray.setContextMenu and taskbar.setProgress', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.tray.setContextMenu.mockResolvedValueOnce({
      success: false,
      code: 'NOT_SUPPORTED',
      error: 'Tray menu unavailable',
    });
    fbMock.ui.setTitle
      .mockResolvedValueOnce({
        success: false,
        code: 'OPERATION_FAILED',
        error: 'Title IPC rejected',
      })
      .mockResolvedValueOnce({ success: true });
    fbMock.taskbar.setProgress.mockResolvedValueOnce({
      success: false,
      code: 'PANEL_MODE_UNSUPPORTED',
      error: 'Taskbar API disabled',
    });

    const track = makeTrack({
      handle: 'h-77',
      path: 'C:\\Music\\77.flac',
      title: 'Retry Title',
      artist: 'Artist',
      duration: 100,
    });

    const { rerender, unmount } = renderHook(
      ({ state }) =>
        useWindowsIntegration(
          makePlayback({ state, track, position: 10, duration: 100 }),
          true,
        ),
      { initialProps: { state: 'playing' as 'playing' | 'paused' } },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const diagDetails = getDiagEntries()
      .map((e) => e.detail ?? '')
      .join(' | ');
    expect(diagDetails).toContain('Tray menu unavailable');
    expect(diagDetails).toContain('Title IPC rejected');
    expect(diagDetails).toContain('Taskbar API disabled');
    expect(fbMock.ui.setTitle).toHaveBeenCalledTimes(1);

    // Same computed title after a state change (playing -> paused) MUST retry setTitle because first attempt failed!
    rerender({ state: 'paused' });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fbMock.ui.setTitle).toHaveBeenCalledTimes(2);

    unmount();
  });

  // --- Ola 1B: EM-076 (registerReservedKeysWhenReady helper delegated from App.tsx:120) ---
  it('[EM-076] registerReservedKeysWhenReady registers immediately when ready, defers via fb.ready(), respects early cancel, and ignores rejected/false readiness', async () => {
    const keys = ['Ctrl+F', 'F11', 'Ctrl+Shift+M'];

    // 1) Synchronous fast-path when already available
    fbMock.isAvailable.mockReturnValue(true);
    const cancelSync = registerReservedKeysWhenReady(keys);
    expect(fbMock.keyboard.setReservedKeys).toHaveBeenCalledWith(keys);
    expect(fbMock.ready).not.toHaveBeenCalled();
    cancelSync();

    // 2a) Late injection success: false -> ready() -> true
    fbMock.keyboard.setReservedKeys.mockClear();
    fbMock.isAvailable.mockReturnValue(false);
    const readyOk = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(readyOk.promise);
    const cancelLate = registerReservedKeysWhenReady(keys);
    expect(fbMock.keyboard.setReservedKeys).not.toHaveBeenCalled();

    fbMock.isAvailable.mockReturnValue(true);
    readyOk.resolve(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.keyboard.setReservedKeys).toHaveBeenCalledWith(keys);
    cancelLate();

    // 2b) Cancelled before ready() resolves -> 0 IPC
    fbMock.keyboard.setReservedKeys.mockClear();
    fbMock.isAvailable.mockReturnValue(false);
    const readyCancelled = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(readyCancelled.promise);
    const cancelEarly = registerReservedKeysWhenReady(keys);
    cancelEarly();

    fbMock.isAvailable.mockReturnValue(true);
    readyCancelled.resolve(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.keyboard.setReservedKeys).not.toHaveBeenCalled();

    // 2c) ready() resolves false or rejects -> 0 IPC, 0 unhandled rejections
    fbMock.keyboard.setReservedKeys.mockClear();
    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockResolvedValueOnce(false);
    const cancelFalse = registerReservedKeysWhenReady(keys);
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.keyboard.setReservedKeys).not.toHaveBeenCalled();
    cancelFalse();

    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockRejectedValueOnce(new Error('reserved keys ready failed'));
    const cancelRej = registerReservedKeysWhenReady(keys);
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.keyboard.setReservedKeys).not.toHaveBeenCalled();
    cancelRej();
  });
});
