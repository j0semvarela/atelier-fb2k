// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

async function prepareFreshEnv(): Promise<{
  fbMock: MockFbSdk;
  diagMod: typeof import('@/services/diagLog');
}> {
  vi.resetModules();
  const { mockFbSdk: fbMock, resetMockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  const diagMod = await import('@/services/diagLog');
  resetMockFbSdk(fbMock);
  fbMock.isAvailable.mockReturnValue(true);
  diagMod.clearDiagLog();
  vi.doMock('foo-webview-sdk', () => ({ default: fbMock }));
  return { fbMock, diagMod };
}

describe('uiPrefs — boot hydration epoch guard & persistence error handling', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.className = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('preserves a local user mutation when deferred fb.config.get hydration resolves later', async () => {
    const { fbMock } = await prepareFreshEnv();
    let resolveHostGet!: (val: {
      success: true;
      found: boolean;
      value: {
        themeMode: string;
        startupView: string;
        showRatings: boolean;
        taskbarProgress: boolean;
      };
    }) => void;
    fbMock.config.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHostGet = resolve;
        }),
    );
    fbMock.config.set.mockResolvedValue({ success: true });

    const prefsMod = await import('@/services/uiPrefs');

    // User mutates ratings locally before host hydration returns (legacy themeMode coerced to liquid-dark)
    prefsMod.updateUiPrefs({
      themeMode: 'oled-black' as unknown as 'liquid-dark',
      showRatings: true,
    });
    expect(fbMock.ui.setMica).toHaveBeenCalledWith({
      enabled: false,
      variant: 'mica-alt',
      darkMode: true,
    });
    expect(document.documentElement.classList.contains('theme-oled')).toBe(false);
    expect(document.documentElement.classList.contains('theme-mica')).toBe(false);

    // Deferred host hydration resolves with stale legacy values -> must be ignored!
    resolveHostGet({
      success: true,
      found: true,
      value: {
        themeMode: 'mica',
        startupView: 'playlists',
        showRatings: false,
        taskbarProgress: false,
      },
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(document.documentElement.classList.contains('theme-oled')).toBe(false);
    expect(document.documentElement.classList.contains('theme-mica')).toBe(false);
    expect(prefsMod.getInitialStartupView()).toBe('library');
  });

  it('catches fb.config.set rejection and logs it to diagLog("settings") without unhandled rejection', async () => {
    const { fbMock, diagMod } = await prepareFreshEnv();
    fbMock.config.get.mockResolvedValueOnce({ success: true, found: false });
    fbMock.config.set.mockRejectedValueOnce(new Error('host config write denied'));

    const prefsMod = await import('@/services/uiPrefs');
    prefsMod.setShowRatings(true);

    expect(fbMock.config.set).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      const entries = diagMod.getDiagEntries();
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            scope: 'settings',
            detail: 'host config write denied',
          }),
        ]),
      );
    });
  });

  it('[EM-079/TM-027] logs ApiFailure envelopes from fb.config.set and fb.ui.setMica to diagLog("settings")', async () => {
    const { fbMock, diagMod } = await prepareFreshEnv();
    fbMock.config.get.mockResolvedValueOnce({ success: true, found: false });
    fbMock.ui.setMica.mockResolvedValue({
      success: false,
      code: 'PERMISSION_DENIED',
      error: 'mica denied',
    });
    fbMock.config.set.mockResolvedValueOnce({
      success: false,
      code: 'PERMISSION_DENIED',
      error: 'denied',
    });

    const prefsMod = await import('@/services/uiPrefs');
    prefsMod.setShowRatings(true);

    expect(fbMock.ui.setMica).toHaveBeenCalledWith({
      enabled: false,
      variant: 'mica-alt',
      darkMode: true,
    });
    expect(fbMock.config.set).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      const entries = diagMod.getDiagEntries();
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            scope: 'settings',
            level: 'warn',
            message: 'Failed to persist UI preferences to host config',
            detail: 'denied',
          }),
          expect.objectContaining({
            scope: 'settings',
            level: 'warn',
            message: 'Failed to apply Mica backdrop setting',
            detail: 'mica denied',
          }),
        ]),
      );
    });
  });

  it('[EM-079] coerces legacy localStorage theme values silently, rejects string booleans/arrays, and isolates throwing listeners', async () => {
    document.documentElement.classList.add('theme-oled', 'theme-mica');
    window.localStorage.setItem(
      'atelier.uiPrefs.v1',
      JSON.stringify({
        themeMode: 'oled-black',
        startupView: 'playlists',
        showRatings: 'false',
        taskbarProgress: 'false',
      }),
    );
    const { fbMock } = await prepareFreshEnv();
    const prefsMod = await import('@/services/uiPrefs');
    const { renderHook, act } = await import('@testing-library/react');
    const { result } = renderHook(() => prefsMod.useUiPrefs());
    expect(result.current.themeMode).toBe('liquid-dark');
    expect(result.current.showRatings).toBe(false);
    expect(result.current.taskbarProgress).toBe(true);
    expect(document.documentElement.classList.contains('theme-oled')).toBe(false);
    expect(document.documentElement.classList.contains('theme-mica')).toBe(false);
    expect(fbMock.ui.setMica).toHaveBeenCalledWith({
      enabled: false,
      variant: 'mica-alt',
      darkMode: true,
    });

    // Array payload falls back to defaults
    window.localStorage.setItem('atelier.uiPrefs.v1', JSON.stringify(['bad']));
    await prepareFreshEnv();
    const prefsArrayMod = await import('@/services/uiPrefs');
    expect(prefsArrayMod.getInitialStartupView()).toBe('library');

    // Throwing listener registered via subscribe must not block subsequent subscribers
    await prepareFreshEnv();
    const capturedSubscribes: Array<(listener: () => void) => () => void> = [];
    vi.doMock('react', async (importOriginal) => {
      const actual = await importOriginal<typeof import('react')>();
      return {
        ...actual,
        useSyncExternalStore: (
          subscribe: (listener: () => void) => () => void,
          getSnapshot: () => unknown,
          getServerSnapshot?: () => unknown,
        ) => {
          capturedSubscribes.push(subscribe);
          return actual.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
        },
      };
    });
    const prefsIsolatedMod = await import('@/services/uiPrefs');
    const hook = renderHook(() => prefsIsolatedMod.useUiPrefs());
    expect(capturedSubscribes.length).toBeGreaterThanOrEqual(1);
    const subscribe = capturedSubscribes[0];
    const goodListener = vi.fn();
    const unsubBad = subscribe(() => {
      throw new Error('subscriber boom');
    });
    const unsubGood = subscribe(goodListener);
    try {
      expect(() => {
        act(() => {
          prefsIsolatedMod.setShowRatings(!hook.result.current.showRatings);
        });
      }).not.toThrow();
      expect(goodListener).toHaveBeenCalledTimes(1);
    } finally {
      unsubBad();
      unsubGood();
      vi.doUnmock('react');
    }
  });

  it('[EM-028] syncs uiPrefs and scrubberPrefs on window storage events without echoing writes, and avoids duplicate listeners across resets', async () => {
    const { fbMock } = await prepareFreshEnv();
    fbMock.config.get.mockResolvedValue({ success: true, found: false });
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    await import('@/services/uiPrefs');
    await import('@/services/scrubberPrefs');
    const initialUiAdds = addSpy.mock.calls.filter(([t]) => t === 'storage').length;
    expect(initialUiAdds).toBe(2);

    // Re-importing after resetModules must clean up previous listeners
    const { fbMock: fbMock2 } = await prepareFreshEnv();
    fbMock2.config.get.mockResolvedValue({ success: true, found: false });
    const prefsMod2 = await import('@/services/uiPrefs');
    const scrubMod2 = await import('@/services/scrubberPrefs');
    const removals = removeSpy.mock.calls.filter(([t]) => t === 'storage').length;
    expect(removals).toBeGreaterThanOrEqual(2);

    fbMock2.config.set.mockClear();
    setItemSpy.mockClear();

    const { renderHook, act } = await import('@testing-library/react');
    const uiHook = renderHook(() => prefsMod2.useUiPrefs());
    const barScrubHook = renderHook(() => scrubMod2.useScrubberMode('bar'));
    const npScrubHook = renderHook(() => scrubMod2.useScrubberMode('now-playing'));

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'atelier.uiPrefs.v1',
          newValue: JSON.stringify({
            themeMode: 'oled-black',
            startupView: 'now-playing',
            showRatings: true,
            taskbarProgress: false,
          }),
        }),
      );
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'atelier.scrubberMode.bar',
          newValue: 'waveform',
        }),
      );
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'atelier.scrubberMode.nowPlaying',
          newValue: 'minimal',
        }),
      );
    });

    expect(uiHook.result.current.themeMode).toBe('liquid-dark');
    expect(uiHook.result.current.startupView).toBe('now-playing');
    expect(uiHook.result.current.showRatings).toBe(true);
    expect(uiHook.result.current.taskbarProgress).toBe(false);
    expect(document.documentElement.classList.contains('theme-oled')).toBe(false);
    expect(document.documentElement.classList.contains('theme-mica')).toBe(false);
    expect(barScrubHook.result.current).toBe('waveform');
    expect(npScrubHook.result.current).toBe('minimal');

    // Remote hydration must NOT echo back to localStorage or fb.config
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(fbMock2.config.set).not.toHaveBeenCalled();
  });

  it('[Bloque 18] scrubberPrefs defaults bar to minimal and now-playing to waveform, ignores legacy atelier.scrubberMode="waveform", sanitizes corrupt values, and isolates variants', async () => {
    await prepareFreshEnv();
    const { renderHook, act } = await import('@testing-library/react');

    // 1. Clean localStorage defaults
    const cleanMod = await import('@/services/scrubberPrefs');
    expect(renderHook(() => cleanMod.useScrubberMode('bar')).result.current).toBe('minimal');
    expect(renderHook(() => cleanMod.useScrubberMode('now-playing')).result.current).toBe(
      'waveform',
    );

    // 2. Seeding legacy key with 'waveform' must NOT overwrite bar default ('minimal')
    window.localStorage.setItem('atelier.scrubberMode', 'waveform');
    await prepareFreshEnv();
    const legacyMod = await import('@/services/scrubberPrefs');
    const legacyBarHook = renderHook(() => legacyMod.useScrubberMode('bar'));
    const legacyNpHook = renderHook(() => legacyMod.useScrubberMode('now-playing'));
    expect(legacyBarHook.result.current).toBe('minimal');
    expect(legacyNpHook.result.current).toBe('waveform');

    // Legacy storage event must also be ignored
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'atelier.scrubberMode',
          newValue: 'waveform',
        }),
      );
    });
    expect(legacyBarHook.result.current).toBe('minimal');
    expect(legacyNpHook.result.current).toBe('waveform');

    // 3. Invalid / corrupt values fall back safely to each variant's respective default
    window.localStorage.setItem('atelier.scrubberMode.bar', 'corrupt-mode');
    window.localStorage.setItem('atelier.scrubberMode.nowPlaying', 'invalid-value');
    await prepareFreshEnv();
    const corruptMod = await import('@/services/scrubberPrefs');
    const barHook = renderHook(() => corruptMod.useScrubberMode('bar'));
    const npHook = renderHook(() => corruptMod.useScrubberMode('now-playing'));
    expect(barHook.result.current).toBe('minimal');
    expect(npHook.result.current).toBe('waveform');

    // 4. Independent mutations and persistence keys
    window.localStorage.clear();

    act(() => {
      corruptMod.setScrubberMode('bar', 'waveform');
    });
    expect(barHook.result.current).toBe('waveform');
    expect(npHook.result.current).toBe('waveform');
    expect(window.localStorage.getItem('atelier.scrubberMode.bar')).toBe('waveform');
    expect(window.localStorage.getItem('atelier.scrubberMode.nowPlaying')).toBeNull();

    act(() => {
      corruptMod.setScrubberMode('now-playing', 'minimal');
    });
    expect(barHook.result.current).toBe('waveform');
    expect(npHook.result.current).toBe('minimal');
    expect(window.localStorage.getItem('atelier.scrubberMode.bar')).toBe('waveform');
    expect(window.localStorage.getItem('atelier.scrubberMode.nowPlaying')).toBe('minimal');

    act(() => {
      expect(corruptMod.toggleScrubberMode('bar')).toBe('minimal');
    });
    expect(barHook.result.current).toBe('minimal');
    expect(npHook.result.current).toBe('minimal');

    // 5. StorageEvent with key: null (clear) resets both variants to their own defaults
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }));
    });
    expect(barHook.result.current).toBe('minimal');
    expect(npHook.result.current).toBe('waveform');
  });

  it('[TM-054] directly exercises setThemeMode, setStartupView, setTaskbarProgress, useUiPrefs, and useShowRatings', async () => {
    const { fbMock } = await prepareFreshEnv();
    fbMock.config.get.mockResolvedValueOnce({ success: true, found: false });
    fbMock.config.set.mockResolvedValue({ success: true });
    fbMock.ui.setMica.mockResolvedValue({ success: true });

    const { renderHook, act } = await import('@testing-library/react');
    const prefsMod = await import('@/services/uiPrefs');

    const prefsHook = renderHook(() => prefsMod.useUiPrefs());
    const ratingsHook = renderHook(() => prefsMod.useShowRatings());

    expect(prefsHook.result.current).toEqual({
      themeMode: 'liquid-dark',
      startupView: 'library',
      showRatings: false,
      taskbarProgress: true,
    });
    expect(ratingsHook.result.current).toBe(false);

    act(() => {
      prefsMod.setThemeMode('oled-black' as unknown as 'liquid-dark');
    });
    expect(prefsHook.result.current.themeMode).toBe('liquid-dark');
    expect(document.documentElement.classList.contains('theme-oled')).toBe(false);
    expect(document.documentElement.classList.contains('theme-mica')).toBe(false);

    act(() => {
      prefsMod.setStartupView('now-playing');
    });
    expect(prefsHook.result.current.startupView).toBe('now-playing');
    expect(prefsMod.getInitialStartupView()).toBe('now-playing');

    act(() => {
      prefsMod.setTaskbarProgress(false);
    });
    expect(prefsHook.result.current.taskbarProgress).toBe(false);

    act(() => {
      prefsMod.setShowRatings(true);
    });
    expect(ratingsHook.result.current).toBe(true);
    expect(prefsHook.result.current.showRatings).toBe(true);
  });
});
