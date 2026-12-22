// @vitest-environment happy-dom
import type React from 'react';
import { useRef } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { TransportControls, getPlaybackOrderFlags } from '@/components/TransportControls';
import { useArtwork } from '@/hooks/useArtwork';
import { useDismissable } from '@/hooks/useDismissable';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import { artworkCache } from '@/services/artworkCache';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { resolveHostDpiScale } from '@/services/miniPlayerLayout';
import { openMiniPlayerPopup, useWindowsIntegration } from '@/services/windowsIntegration';
import type { PlaybackOrder, PlaybackSnapshot } from '@/types/models';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';

beforeEach(async () => {
  resetMockFbSdk(fbMock);
  fbMock.isAvailable.mockReturnValue(true);
  clearDiagLog();
  await artworkCache.clear(false, false);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearDiagLog();
  await artworkCache.clear(false, false);
});

function Boom({ getShouldThrow }: { getShouldThrow: () => boolean }) {
  if (getShouldThrow()) {
    throw new Error('Synthetic rendering explosion');
  }
  return <div data-testid="healthy">Recovered UI</div>;
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    clearDiagLog();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('catches render errors, shows fallback with label & dismiss, and recovers on Retry', async () => {
    const user = userEvent.setup();
    let shouldThrow = true;
    const onDismiss = vi.fn();

    render(
      <ErrorBoundary label="Spectral Audit" onDismiss={onDismiss}>
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/Spectral Audit encountered an unexpected error/i)).toBeInTheDocument();
    expect(screen.getByText('Synthetic rendering explosion')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Close/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    shouldThrow = false;
    await user.click(screen.getByRole('button', { name: /Retry/i }));

    expect(screen.getByTestId('healthy')).toHaveTextContent('Recovered UI');
  });

  it('resets automatically when resetKey changes', () => {
    let shouldThrow = true;

    const { rerender } = render(
      <ErrorBoundary label="Now Playing" resetKey="track-1">
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Now Playing encountered an unexpected error/i)).toBeInTheDocument();

    shouldThrow = false;
    rerender(
      <ErrorBoundary label="Now Playing" resetKey="track-2">
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId('healthy')).toHaveTextContent('Recovered UI');
  });

  it('clears state.error inside Close handler without unmounting and logs crash to diagLog', async () => {
    const user = userEvent.setup();
    let shouldThrow = true;
    const onDismiss = vi.fn(() => {
      shouldThrow = false;
    });

    render(
      <ErrorBoundary label="Audio Console" onDismiss={onDismiss}>
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/Audio Console encountered an unexpected error/i)).toBeInTheDocument();
    expect(
      getDiagEntries().some(
        (e) =>
          e.scope === 'audio-console' &&
          e.level === 'error' &&
          e.detail === 'Synthetic rendering explosion',
      ),
    ).toBe(true);

    // Closing clears state.error without unmounting the boundary so healthy content renders directly
    await user.click(screen.getByRole('button', { name: /Close/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('healthy')).toHaveTextContent('Recovered UI');
  });

  it('resolves playlists and default diag scopes, compact mode, and fallback message when error.message is empty', () => {
    function EmptyMessageBoom(): React.ReactElement {
      throw new Error('');
    }

    const { container, unmount } = render(
      <ErrorBoundary label="Playlists" compact>
        <EmptyMessageBoom />
      </ErrorBoundary>,
    );
    expect(container.querySelector('.error-boundary-stage')).toHaveClass('is-compact');
    expect(screen.getByText('An unexpected rendering failure occurred.')).toBeInTheDocument();
    expect(getDiagEntries().some((e) => e.scope === 'library')).toBe(true);
    unmount();

    clearDiagLog();
    render(
      <ErrorBoundary>
        <EmptyMessageBoom />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/This view encountered an unexpected error/i)).toBeInTheDocument();
    expect(getDiagEntries().some((e) => e.scope === 'settings')).toBe(true);
  });

  it('[TM-064] resets on CUE subsong resetKey change and omits Close button when onDismiss is omitted', () => {
    let shouldThrow = true;
    const { rerender } = render(
      <ErrorBoundary label="CUE View" resetKey="C:\\Music\\Live.cue|subsong:1">
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/CUE View encountered an unexpected error/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Close/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();

    shouldThrow = false;
    rerender(
      <ErrorBoundary label="CUE View" resetKey="C:\\Music\\Live.cue|subsong:2">
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId('healthy')).toHaveTextContent('Recovered UI');
  });
});

// --- Ola 8: TM-062 — direct unit edge tests for 5 critical reused transitive modules ---
describe('[TM-062] useArtwork', () => {
  it('loads artwork, clears synchronously across track/subsong switch, and ignores stale callbacks after unmount', () => {
    const callbacks = new Map<string, (url: string | null) => void>();
    const cancels: string[] = [];
    const releases: string[] = [];

    vi.spyOn(artworkCache, 'getCached').mockReturnValue(undefined);
    vi.spyOn(artworkCache, 'retain').mockImplementation((p: string | undefined) => () => {
      if (p) releases.push(p);
    });
    vi.spyOn(artworkCache, 'request').mockImplementation(
      (p: string, cb: (url: string | null) => void) => {
        callbacks.set(p, cb);
        return () => {
          cancels.push(p);
        };
      },
    );

    const p1 = 'C:\\Music\\Live.cue|subsong:1';
    const p2 = 'C:\\Music\\Live.cue|subsong:2';
    const { result, rerender, unmount } = renderHook(
      ({ path, ver }: { path: string | undefined; ver: number }) => useArtwork(path, ver),
      { initialProps: { path: p1 as string | undefined, ver: 0 } },
    );
    expect(result.current).toBeNull();

    act(() => {
      callbacks.get(p1)?.('blob:cover-subsong-1');
    });
    expect(result.current).toBe('blob:cover-subsong-1');

    // Switching subsong immediately clears previous URL and cancels/releases p1
    rerender({ path: p2, ver: 0 });
    expect(result.current).toBeNull();
    expect(cancels).toContain(p1);
    expect(releases).toContain(p1);

    // Late callback for superseded p1 must NOT overwrite p2
    act(() => {
      callbacks.get(p1)?.('blob:stale-subsong-1');
    });
    expect(result.current).toBeNull();

    act(() => {
      callbacks.get(p2)?.('blob:cover-subsong-2');
    });
    expect(result.current).toBe('blob:cover-subsong-2');

    // Unmount cancels and releases active request
    unmount();
    expect(cancels).toContain(p2);
    expect(releases).toContain(p2);
  });
});

describe('[TM-062] useDismissable', () => {
  it('dismisses on outside click and Escape (capture), keeps inside and nested popover clicks open', () => {
    const onClose = vi.fn();
    const windowEscapeBubble = vi.fn();
    window.addEventListener('keydown', windowEscapeBubble);

    function Harness() {
      const triggerRef = useRef<HTMLButtonElement>(null);
      const panelRef = useRef<HTMLDivElement>(null);
      useDismissable(true, [triggerRef, panelRef], onClose);
      return (
        <div>
          <button ref={triggerRef} type="button">
            Trigger
          </button>
          <div ref={panelRef} data-testid="panel">
            <div data-testid="nested">Nested Content</div>
          </div>
          <div data-testid="outside">Outside</div>
        </div>
      );
    }

    try {
      render(<Harness />);
      fireEvent.mouseDown(screen.getByRole('button', { name: 'Trigger' }));
      fireEvent.mouseDown(screen.getByTestId('nested'));
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.mouseDown(screen.getByTestId('outside'));
      expect(onClose).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(2);
      // Capture-phase stopPropagation prevents bubbling listeners from collapsing underlying views
      expect(windowEscapeBubble).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', windowEscapeBubble);
    }
  });
});

describe('[TM-062] windowsIntegration', () => {
  it('logs exact diag entries for rejected and success:false IPC across title, taskbar, tray, and mini-player', async () => {
    const track = makeTrack({ title: 'Edge Track', artist: 'Edge Artist' });
    fbMock.tray.setContextMenu.mockRejectedValueOnce(new Error('tray boom'));
    fbMock.ui.setTitle.mockResolvedValueOnce({
      success: false,
      code: 'OPERATION_FAILED',
      error: 'title denied',
    });
    fbMock.taskbar.setProgress.mockRejectedValueOnce(new Error('taskbar boom'));

    const snap: PlaybackSnapshot = makePlayback({ state: 'playing', track });
    const { unmount } = renderHook(() => useWindowsIntegration(snap, true));

    await waitFor(() => {
      const entries = getDiagEntries();
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            scope: 'settings',
            level: 'warn',
            message: 'Tray context menu setup skipped or failed',
            detail: 'tray boom',
          }),
          expect.objectContaining({
            scope: 'settings',
            level: 'warn',
            message: 'Failed to update native window title',
            detail: 'OPERATION_FAILED: title denied',
          }),
          expect.objectContaining({
            scope: 'settings',
            level: 'warn',
            message: 'Failed to push taskbar progress',
            detail: 'taskbar boom',
          }),
        ]),
      );
    });

    unmount();

    // openMiniPlayerPopup logs exact entry when createPopup resolves success: false
    clearDiagLog();
    fbMock.ui.getAllWindows.mockResolvedValueOnce({ success: true, items: [] });
    fbMock.ui.getDpiScale.mockResolvedValueOnce({ success: true, scale: 1.5 });
    fbMock.ui.createPopup.mockResolvedValueOnce({
      success: false,
      code: 'NOT_SUPPORTED',
      error: 'popup disabled',
    });

    expect(await openMiniPlayerPopup()).toBe(false);
    expect(getDiagEntries()).toEqual([
      expect.objectContaining({
        scope: 'settings',
        level: 'warn',
        message: 'Failed to create Mini-Player popup',
        detail: 'NOT_SUPPORTED: popup disabled',
      }),
    ]);
  });
});

describe('[TM-062] miniPlayerLayout', () => {
  it.each([
    { raw: Number.NaN, expected: 1, logs: true },
    { raw: Number.POSITIVE_INFINITY, expected: 1, logs: true },
    { raw: -2, expected: 1, logs: true },
    { raw: 0, expected: 1, logs: true },
    { raw: 0.01, expected: 1, logs: false },
    { raw: 50, expected: 4, logs: false },
    { raw: 1.0, expected: 1, logs: false },
    { raw: 1.5, expected: 1.5, logs: false },
    { raw: 2.0, expected: 2, logs: false },
  ])('clamps host DPI scale $raw safely to $expected', async ({ raw, expected, logs }) => {
    const origDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
    try {
      fbMock.ui.getDpiScale.mockResolvedValueOnce({ success: true, scale: raw });
      clearDiagLog();

      expect(await resolveHostDpiScale()).toBe(expected);
      if (logs) {
        expect(getDiagEntries()).toEqual([
          expect.objectContaining({
            scope: 'settings',
            level: 'warn',
            message: 'Host returned invalid DPI scale',
            detail: String(raw),
          }),
        ]);
      } else {
        expect(getDiagEntries()).toHaveLength(0);
      }
    } finally {
      if (origDpr) {
        Object.defineProperty(window, 'devicePixelRatio', origDpr);
      }
    }
  });
});

describe('[TM-062] TransportControls', () => {
  function makeMockPlayer(
    order: PlaybackOrder,
    state: PlaybackSnapshot['state'] = 'paused',
  ): PlaybackHookResult {
    return {
      playback: makePlayback({ order, state }),
      coverUrl: null,
      palette: DEFAULT_PALETTE,
      outputState: makeOutput(),
      togglePlayPause: vi.fn(async () => {}),
      nextTrack: vi.fn(async () => {}),
      prevTrack: vi.fn(async () => {}),
      stopPlayback: vi.fn(async () => {}),
      seekTo: vi.fn(async () => {}),
      setVolume: vi.fn(async () => {}),
      setBitPerfectVolume: vi.fn(async () => true),
      toggleMute: vi.fn(async () => {}),
      toggleShuffle: vi.fn(async () => {}),
      cycleRepeat: vi.fn(async () => {}),
      setPlaybackOrder: vi.fn(async () => true),
      toggleStopAfterCurrent: vi.fn(async () => ({ ok: true as const, enabled: false })),
      refreshOutputDevices: vi.fn(async () => {}),
      selectOutputDevice: vi.fn(async () => true),
      setOutputBufferMs: vi.fn(async () => true),
    };
  }

  it.each([
    { order: 'random' as const, isShuffled: true, repeatTitle: 'Repeat: Off' },
    { order: 'shuffle-albums' as const, isShuffled: true, repeatTitle: 'Repeat: Off' },
    { order: 'shuffle-folders' as const, isShuffled: true, repeatTitle: 'Repeat: Off' },
    { order: 'repeat-track' as const, isShuffled: false, repeatTitle: 'Repeat: Track' },
    { order: 'default' as const, isShuffled: false, repeatTitle: 'Repeat: Off' },
  ])(
    'computes flags and active classes accurately for order=$order',
    ({ order, isShuffled, repeatTitle }) => {
      const flags = getPlaybackOrderFlags(order);
      expect(flags.isShuffled).toBe(isShuffled);
      expect(flags.repeatTitle).toBe(repeatTitle);

      const player = makeMockPlayer(order, 'playing');
      render(<TransportControls player={player} variant="bar" />);
      const shuffleBtn = screen.getByRole('button', { name: 'Shuffle' });
      const repeatBtn = screen.getByRole('button', { name: 'Repeat' });
      expect(shuffleBtn.classList.contains('is-active')).toBe(isShuffled);
      expect(repeatBtn).toHaveAttribute('title', repeatTitle);
    },
  );

  it('wires all 5 transport button callbacks cleanly', async () => {
    const user = userEvent.setup();
    const player = makeMockPlayer('default', 'paused');
    render(<TransportControls player={player} variant="now-playing" />);

    await user.click(screen.getByRole('button', { name: 'Shuffle' }));
    await user.click(screen.getByRole('button', { name: 'Previous track' }));
    await user.click(screen.getByRole('button', { name: 'Play' }));
    await user.click(screen.getByRole('button', { name: 'Next track' }));
    await user.click(screen.getByRole('button', { name: 'Repeat' }));

    expect(player.toggleShuffle).toHaveBeenCalledTimes(1);
    expect(player.prevTrack).toHaveBeenCalledTimes(1);
    expect(player.togglePlayPause).toHaveBeenCalledTimes(1);
    expect(player.nextTrack).toHaveBeenCalledTimes(1);
    expect(player.cycleRepeat).toHaveBeenCalledTimes(1);
  });
});
