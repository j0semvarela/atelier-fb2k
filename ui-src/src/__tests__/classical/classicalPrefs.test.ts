// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { DEFAULT_CLASSICAL_GENRES } from '@/classical/types';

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

describe('classicalPrefs — persistence, sanitization & fb.config synchronization', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('loads safe defaults when localStorage is empty or corrupt and sanitizes invalid shapes', async () => {
    window.localStorage.setItem(
      'atelier.classicalPrefs.v1',
      JSON.stringify({
        libraryMode: 'invalid-mode',
        activeSection: 'nonexistent',
        partition: {
          priority: 'bad-priority',
          folderRoots: ['  D:\\Classical\\  ', 'd:/classical', '', 123],
          classicalGenres: ['Baroque', 'baroque', '  Opera ', null],
          excludedFolders: ['D:\\OST\\', 'd:\\ost'],
          excludedGenres: ['Soundtrack', 'SOUNDTRACK', ''],
        },
      }),
    );

    await prepareFreshEnv();
    const prefsMod = await import('@/classical/classicalPrefs');
    const prefs = prefsMod.getClassicalPrefs();

    expect(prefs.libraryMode).toBe('standard');
    expect(prefs.activeSection).toBe('explore');
    expect(prefs.partition.priority).toBe('folder-first');
    expect(prefs.partition.folderRoots).toEqual(['D:\\Classical\\']);
    expect(prefs.partition.classicalGenres).toEqual(['Baroque', 'Opera']);
    expect(prefs.partition.excludedFolders).toEqual(['D:\\OST\\']);
    expect(prefs.partition.excludedGenres).toEqual(['Soundtrack']);

    // Legacy removed 'performers' section migrates safely and silently to 'explore'
    window.localStorage.setItem(
      'atelier.classicalPrefs.v1',
      JSON.stringify({
        libraryMode: 'classical',
        activeSection: 'performers',
      }),
    );
    await prepareFreshEnv();
    const migratedMod = await import('@/classical/classicalPrefs');
    expect(migratedMod.getClassicalPrefs().libraryMode).toBe('classical');
    expect(migratedMod.getClassicalPrefs().activeSection).toBe('explore');

    // Array or primitive payload falls back cleanly to defaults
    window.localStorage.setItem('atelier.classicalPrefs.v1', JSON.stringify(['corrupt']));
    await prepareFreshEnv();
    const arrayMod = await import('@/classical/classicalPrefs');
    expect(arrayMod.getClassicalPrefs()).toEqual({
      libraryMode: 'standard',
      activeSection: 'explore',
      partition: {
        folderRoots: [],
        classicalGenres: [...DEFAULT_CLASSICAL_GENRES],
        priority: 'folder-first',
        excludedFolders: [],
        excludedGenres: [],
      },
    });
  });

  it('persists updates to localStorage and fb.config, supports hooks and resetPartitionConfig', async () => {
    const { fbMock } = await prepareFreshEnv();
    fbMock.config.get.mockResolvedValueOnce({ success: true, found: false });
    fbMock.config.set.mockResolvedValue({ success: true });

    const prefsMod = await import('@/classical/classicalPrefs');
    const prefsHook = renderHook(() => prefsMod.useClassicalPrefs());
    const modeHook = renderHook(() => prefsMod.useLibraryMode());

    expect(modeHook.result.current).toBe('standard');

    act(() => {
      prefsMod.setLibraryMode('classical');
      prefsMod.setClassicalSection('works');
      prefsMod.updatePartitionConfig({
        folderRoots: ['D:\\Music\\Classical'],
        priority: 'metadata-first',
        excludedGenres: ['OST'],
      });
    });

    expect(modeHook.result.current).toBe('classical');
    expect(prefsHook.result.current.activeSection).toBe('works');
    expect(prefsHook.result.current.partition.folderRoots).toEqual(['D:\\Music\\Classical']);
    expect(prefsHook.result.current.partition.priority).toBe('metadata-first');
    expect(prefsHook.result.current.partition.excludedGenres).toEqual(['OST']);

    const storedRaw = window.localStorage.getItem('atelier.classicalPrefs.v1');
    expect(storedRaw).not.toBeNull();
    const parsed = JSON.parse(storedRaw!);
    expect(parsed.libraryMode).toBe('classical');
    expect(parsed.activeSection).toBe('works');
    expect(parsed.partition.folderRoots).toEqual(['D:\\Music\\Classical']);

    await vi.waitFor(() => {
      expect(fbMock.config.set).toHaveBeenCalledWith(
        'atelier.classicalPrefs',
        expect.objectContaining({
          libraryMode: 'classical',
          activeSection: 'works',
          partition: expect.objectContaining({
            priority: 'metadata-first',
            folderRoots: ['D:\\Music\\Classical'],
            excludedGenres: ['OST'],
          }),
        }),
      );
    });

    act(() => {
      prefsMod.resetPartitionConfig();
    });
    expect(prefsHook.result.current.partition).toEqual({
      folderRoots: [],
      classicalGenres: [...DEFAULT_CLASSICAL_GENRES],
      priority: 'folder-first',
      excludedFolders: [],
      excludedGenres: [],
    });

    act(() => {
      prefsMod.__resetClassicalPrefsForTest();
    });
    expect(modeHook.result.current).toBe('standard');
    expect(prefsHook.result.current.activeSection).toBe('explore');
  });

  it('hydrates from fb.config on boot unless superseded by a local mutation, and syncs remote storage events without echoing', async () => {
    const { fbMock } = await prepareFreshEnv();
    let resolveHostGet!: (val: {
      success: true;
      found: boolean;
      value: {
        libraryMode: string;
        activeSection: string;
        partition: { folderRoots: string[]; priority: string };
      };
    }) => void;
    fbMock.config.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHostGet = resolve;
        }),
    );

    const prefsMod = await import('@/classical/classicalPrefs');
    const hook = renderHook(() => prefsMod.useClassicalPrefs());

    await vi.waitFor(() => {
      expect(fbMock.config.get).toHaveBeenCalledTimes(1);
    });

    // Local mutation before deferred host hydration finishes must win
    act(() => {
      prefsMod.setLibraryMode('classical');
    });

    await act(async () => {
      resolveHostGet({
        success: true,
        found: true,
        value: {
          libraryMode: 'standard',
          activeSection: 'albums',
          partition: { folderRoots: ['E:\\Stale'], priority: 'metadata-first' },
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(hook.result.current.libraryMode).toBe('classical');
    expect(hook.result.current.partition.folderRoots).toEqual([]);

    // Remote storage event updates subscribers without echoing back to fb.config.set
    fbMock.config.set.mockClear();
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'atelier.classicalPrefs.v1',
          newValue: JSON.stringify({
            libraryMode: 'classical',
            activeSection: 'composers',
            partition: {
              folderRoots: ['F:\\Classical'],
              classicalGenres: ['Classical'],
              priority: 'folder-first',
              excludedFolders: [],
              excludedGenres: ['OST'],
            },
          }),
        }),
      );
    });

    expect(hook.result.current.activeSection).toBe('composers');
    expect(hook.result.current.partition.folderRoots).toEqual(['F:\\Classical']);
    expect(fbMock.config.set).not.toHaveBeenCalled();
  });

  it('logs fb.config.set failures to diagLog("settings") without throwing', async () => {
    const { fbMock, diagMod } = await prepareFreshEnv();
    fbMock.config.get.mockResolvedValueOnce({ success: true, found: false });
    fbMock.config.set.mockResolvedValueOnce({
      success: false,
      code: 'PERMISSION_DENIED',
      error: 'host config denied',
    });

    const prefsMod = await import('@/classical/classicalPrefs');
    prefsMod.setLibraryMode('classical');

    await vi.waitFor(() => {
      expect(diagMod.getDiagEntries()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            scope: 'settings',
            message: 'Failed to persist classical preferences to host config',
            detail: 'host config denied',
          }),
        ]),
      );
    });
  });
});
