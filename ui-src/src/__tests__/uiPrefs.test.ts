// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fbPrefsMock } = vi.hoisted(() => ({
  fbPrefsMock: {
    isAvailable: vi.fn(() => true),
    ui: {
      setMica: vi.fn(async () => ({ success: true })),
    },
    config: {
      get: vi.fn(),
      set: vi.fn(),
    },
  },
}));

vi.mock('foo-webview-sdk', () => ({ default: fbPrefsMock }));

import { clearDiagLog } from '@/services/diagLog';

describe('uiPrefs — boot hydration epoch guard & persistence error handling', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.className = '';
    clearDiagLog();
    fbPrefsMock.isAvailable.mockReset().mockReturnValue(true);
    fbPrefsMock.ui.setMica.mockReset().mockResolvedValue({ success: true });
    fbPrefsMock.config.get.mockReset();
    fbPrefsMock.config.set.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('preserves a local user mutation when deferred fb.config.get hydration resolves later', async () => {
    vi.resetModules();
    let resolveHostGet!: (val: {
      success: boolean;
      found: boolean;
      value: Record<string, unknown>;
    }) => void;
    fbPrefsMock.config.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHostGet = resolve;
        }),
    );
    fbPrefsMock.config.set.mockResolvedValue({ success: true });

    const prefsMod = await import('@/services/uiPrefs');

    // User mutates theme & ratings locally before host hydration returns
    prefsMod.updateUiPrefs({ themeMode: 'oled-black', showRatings: true });
    expect(document.documentElement.classList.contains('theme-oled')).toBe(true);

    // Deferred host hydration resolves with stale values -> must be ignored!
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

    expect(document.documentElement.classList.contains('theme-oled')).toBe(true);
    expect(document.documentElement.classList.contains('theme-mica')).toBe(false);
    expect(prefsMod.getInitialStartupView()).toBe('library');
  });

  it('catches fb.config.set rejection and logs it to diagLog("settings") without unhandled rejection', async () => {
    vi.resetModules();
    fbPrefsMock.config.get.mockResolvedValueOnce({ success: true, found: false });
    fbPrefsMock.config.set.mockRejectedValueOnce(new Error('host config write denied'));

    const diagMod = await import('@/services/diagLog');
    diagMod.clearDiagLog();
    const prefsMod = await import('@/services/uiPrefs');
    prefsMod.setShowRatings(true);

    await Promise.resolve();
    await Promise.resolve();

    const entries = diagMod.getDiagEntries();
    expect(
      entries.some((e) => e.scope === 'settings' && e.detail === 'host config write denied'),
    ).toBe(true);
  });
});
