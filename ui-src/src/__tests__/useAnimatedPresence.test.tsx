// @vitest-environment happy-dom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import {
  useAnimatedPresence,
  useRetainedValue,
  type PresencePhase,
} from '@/hooks/useAnimatedPresence';
import { createIdempotentLoader, scheduleIdlePreload } from '@/utils/viewPreload';
import { ModalShell } from '@/components/ModalShell';
import { PlayerBar } from '@/components/PlayerBar';
import { AlbumDetailPanel } from '@/components/AlbumDetailPanel';
import { NowPlayingView } from '@/components/NowPlayingView';
import { PlaylistsView } from '@/components/PlaylistsView';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import { makeAlbum, makeOutput, makePlayback, makeTrack } from './helpers/testFixtures';

function createMatchMediaController(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql: MediaQueryList = {
    get matches() {
      return matches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: vi.fn((cb: (event: MediaQueryListEvent) => void) => {
      listeners.add(cb);
    }),
    removeListener: vi.fn((cb: (event: MediaQueryListEvent) => void) => {
      listeners.delete(cb);
    }),
    addEventListener: vi.fn((_type: string, cb: EventListenerOrEventListenerObject) => {
      if (typeof cb === 'function') listeners.add(cb as (event: MediaQueryListEvent) => void);
    }),
    removeEventListener: vi.fn((_type: string, cb: EventListenerOrEventListenerObject) => {
      if (typeof cb === 'function') listeners.delete(cb as (event: MediaQueryListEvent) => void);
    }),
    dispatchEvent: vi.fn(() => true),
  };

  const matchMediaMock = vi.fn(() => mql);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: matchMediaMock,
  });

  return {
    mql,
    matchMediaMock,
    getListenerCount: () => listeners.size,
    setMatches(next: boolean) {
      matches = next;
      const evt = { matches: next, media: mql.media } as MediaQueryListEvent;
      for (const cb of Array.from(listeners)) cb(evt);
    },
  };
}

function createRafController() {
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();

  const rafSpy = vi
    .spyOn(window, 'requestAnimationFrame')
    .mockImplementation((cb: FrameRequestCallback) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    });

  const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
    queue.delete(id);
  });

  return {
    rafSpy,
    cancelSpy,
    getPendingCount: () => queue.size,
    flushOneFrame() {
      const batch = Array.from(queue.entries());
      queue.clear();
      const now = performance.now();
      for (const [, cb] of batch) {
        cb(now);
      }
    },
  };
}

function makeMockPlayer(): PlaybackHookResult {
  const track = makeTrack({ title: 'Blue in Green', album: 'Kind of Blue', artist: 'Miles Davis' });
  return {
    playback: makePlayback({ track }),
    coverUrl: 'blob:cover-1',
    palette: {
      accent: '#fa2d48',
      accentBright: '#ff4f67',
      accentRgb: '250, 45, 72',
      canvasTop: '#242428',
      canvasMid: '#1a1a1e',
      canvasBottom: '#121215',
      glow1: 'rgba(120,120,128,0.22)',
      glow2: 'rgba(84,84,92,0.18)',
      glow3: 'rgba(56,56,62,0.14)',
      surfaceTint: 'rgba(255,255,255,0.06)',
    },
    outputState: makeOutput(),
    refreshOutputDevices: vi.fn().mockResolvedValue(undefined),
    selectOutputDevice: vi.fn().mockResolvedValue(true),
    setBitPerfectVolume: vi.fn().mockResolvedValue(true),
    setPlaybackOrder: vi.fn().mockResolvedValue(true),
    toggleStopAfterCurrent: vi.fn().mockResolvedValue(true),
    setOutputBufferMs: vi.fn().mockResolvedValue(true),
    togglePlayPause: vi.fn().mockResolvedValue(undefined),
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    nextTrack: vi.fn().mockResolvedValue(undefined),
    prevTrack: vi.fn().mockResolvedValue(undefined),
    seekTo: vi.fn().mockResolvedValue(undefined),
    setVolume: vi.fn().mockResolvedValue(undefined),
    toggleMute: vi.fn().mockResolvedValue(undefined),
    refreshNow: vi.fn().mockResolvedValue(undefined),
  } as unknown as PlaybackHookResult;
}

describe('useAnimatedPresence & useRetainedValue', () => {
  let originalMatchMedia: typeof window.matchMedia | undefined;
  let originalRic: typeof window.requestIdleCallback | undefined;
  let originalCic: typeof window.cancelIdleCallback | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    originalMatchMedia = window.matchMedia;
    originalRic = window.requestIdleCallback;
    originalCic = window.cancelIdleCallback;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalMatchMedia !== undefined) {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
    if (originalRic !== undefined) {
      window.requestIdleCallback = originalRic;
    } else {
      delete (window as { requestIdleCallback?: unknown }).requestIdleCallback;
    }
    if (originalCic !== undefined) {
      window.cancelIdleCallback = originalCic;
    } else {
      delete (window as { cancelIdleCallback?: unknown }).cancelIdleCallback;
    }
  });

  it('runs false -> entering -> double-rAF (gated by ready) -> entered -> exiting -> unmounted', () => {
    createMatchMediaController(false);
    const raf = createRafController();

    const { result, rerender } = renderHook(
      ({ open, ready }: { open: boolean; ready: boolean }) =>
        useAnimatedPresence(open, 220, { ready }),
      { initialProps: { open: false, ready: false } },
    );

    expect(result.current).toEqual({ mounted: false, phase: 'unmounted' });

    // Open while lazy content is NOT ready (<Suspense> fallback active)
    rerender({ open: true, ready: false });
    expect(result.current).toEqual({ mounted: true, phase: 'entering' });
    expect(raf.getPendingCount()).toBe(0);

    // Even if rAF ticks run, phase stays 'entering' until ready === true
    act(() => raf.flushOneFrame());
    act(() => raf.flushOneFrame());
    expect(result.current).toEqual({ mounted: true, phase: 'entering' });

    // Real content mounts -> ready becomes true -> schedules first rAF
    rerender({ open: true, ready: true });
    expect(result.current).toEqual({ mounted: true, phase: 'entering' });
    expect(raf.getPendingCount()).toBe(1);

    // 1st rAF keeps 'entering' and schedules 2nd rAF
    act(() => raf.flushOneFrame());
    expect(result.current).toEqual({ mounted: true, phase: 'entering' });
    expect(raf.getPendingCount()).toBe(1);

    // 2nd rAF transitions to 'entered'
    act(() => raf.flushOneFrame());
    expect(result.current).toEqual({ mounted: true, phase: 'entered' });

    // Close transitions to 'exiting' and waits exact exitDurationMs before unmount
    rerender({ open: false, ready: true });
    expect(result.current).toEqual({ mounted: true, phase: 'exiting' });

    act(() => {
      vi.advanceTimersByTime(219);
    });
    expect(result.current).toEqual({ mounted: true, phase: 'exiting' });

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toEqual({ mounted: false, phase: 'unmounted' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('handles rapid mid-exit (true -> false -> true) and mid-enter (false -> true -> false after 1 rAF) bursts', () => {
    createMatchMediaController(false);
    const raf = createRafController();

    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => useAnimatedPresence(open, 200),
      { initialProps: { open: true } },
    );

    // Initial mount open={true} starts directly in 'entered'
    expect(result.current).toEqual({ mounted: true, phase: 'entered' });

    // Start exiting, then reopen mid-exit before timer expires
    rerender({ open: false });
    expect(result.current).toEqual({ mounted: true, phase: 'exiting' });

    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(result.current).toEqual({ mounted: true, phase: 'exiting' });

    rerender({ open: true });
    expect(result.current).toEqual({ mounted: true, phase: 'entered' });

    // Advancing well past original exit duration must NOT unmount
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toEqual({ mounted: true, phase: 'entered' });

    // Full close -> unmount -> rapid enter -> close after only 1 rAF
    rerender({ open: false });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toEqual({ mounted: false, phase: 'unmounted' });

    rerender({ open: true });
    expect(result.current).toEqual({ mounted: true, phase: 'entering' });
    act(() => raf.flushOneFrame()); // 1st rAF done, 2nd rAF pending
    expect(result.current).toEqual({ mounted: true, phase: 'entering' });
    expect(raf.getPendingCount()).toBe(1);

    // Close mid-enter cancels pending 2nd rAF and exits cleanly
    rerender({ open: false });
    expect(raf.cancelSpy).toHaveBeenCalled();
    expect(raf.getPendingCount()).toBe(0);
    expect(result.current).toEqual({ mounted: true, phase: 'exiting' });

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toEqual({ mounted: false, phase: 'unmounted' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retains payload during exiting, swaps albumA -> null -> albumB with zero null flash, and clears on unmount', () => {
    const albumA = makeAlbum({ id: 'a', title: 'Album A' });
    const albumB = makeAlbum({ id: 'b', title: 'Album B' });
    const seen: Array<string | null> = [];

    const { result, rerender } = renderHook(
      ({ value, active }: { value: typeof albumA | null; active: boolean }) => {
        const retained = useRetainedValue(value, active);
        seen.push(retained?.id ?? null);
        return retained;
      },
      { initialProps: { value: albumA as typeof albumA | null, active: true } },
    );

    expect(result.current?.id).toBe('a');

    // Exiting begins: value becomes null, active stays true -> retains 'a'
    rerender({ value: null, active: true });
    expect(result.current?.id).toBe('a');

    // Mid-exit re-open with albumB: switches directly to 'b' with zero null flash
    rerender({ value: albumB, active: true });
    expect(result.current?.id).toBe('b');
    expect(seen).not.toContain(null);

    // Full exit to unmounted: clears retained payload
    rerender({ value: null, active: false });
    expect(result.current).toBeNull();
  });

  it('bypasses rAF and exit timers under prefers-reduced-motion: reduce and cleans up on unmount', () => {
    const mm = createMatchMediaController(true);
    const raf = createRafController();

    const { result, rerender, unmount } = renderHook(
      ({ open }: { open: boolean }) => useAnimatedPresence(open, 250),
      { initialProps: { open: false } },
    );

    expect(result.current).toEqual({ mounted: false, phase: 'unmounted' });

    rerender({ open: true });
    expect(result.current).toEqual({ mounted: true, phase: 'entered' });
    expect(raf.rafSpy).not.toHaveBeenCalled();

    rerender({ open: false });
    expect(result.current).toEqual({ mounted: false, phase: 'unmounted' });
    expect(vi.getTimerCount()).toBe(0);

    // Switch back to normal motion dynamically, start exit, then unmount
    act(() => mm.setMatches(false));
    rerender({ open: true });
    expect(result.current).toEqual({ mounted: true, phase: 'entering' });
    unmount();

    expect(raf.getPendingCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(mm.getListenerCount()).toBe(0);
  });

  it('cleans up pending exit timer on unmount with zero timers remaining', () => {
    createMatchMediaController(false);
    const { rerender, unmount } = renderHook(
      ({ open }: { open: boolean }) => useAnimatedPresence(open, 300),
      { initialProps: { open: true } },
    );
    rerender({ open: false });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('viewPreload idle/intent helpers and PlayerBar integration', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('invokes chunk loader at most once across repeated calls', async () => {
    const rawLoader = vi.fn(async () => ({ default: () => null }));
    const load = createIdempotentLoader(rawLoader);

    const [a, b, c] = await Promise.all([load(), load(), load()]);
    await load();

    expect(rawLoader).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it('schedules and cancels requestIdleCallback and fallback setTimeout cleanly', () => {
    vi.useFakeTimers();
    const task = vi.fn();

    // Case 1: requestIdleCallback available
    const cancelIdleMock = vi.fn();
    const requestIdleMock = vi.fn(() => 42);
    window.requestIdleCallback = requestIdleMock as unknown as typeof window.requestIdleCallback;
    window.cancelIdleCallback = cancelIdleMock as unknown as typeof window.cancelIdleCallback;

    const cancelA = scheduleIdlePreload(task, 1200);
    expect(requestIdleMock).toHaveBeenCalledTimes(1);
    cancelA();
    expect(cancelIdleMock).toHaveBeenCalledWith(42);
    expect(task).not.toHaveBeenCalled();

    // Case 2: fallback setTimeout
    delete (window as { requestIdleCallback?: unknown }).requestIdleCallback;
    delete (window as { cancelIdleCallback?: unknown }).cancelIdleCallback;

    const cancelB = scheduleIdlePreload(task, 1200);
    expect(vi.getTimerCount()).toBe(1);
    cancelB();
    expect(vi.getTimerCount()).toBe(0);
    expect(task).not.toHaveBeenCalled();

    scheduleIdlePreload(task, 1200);
    act(() => {
      vi.advanceTimersByTime(1200);
    });
    expect(task).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('triggers onPreloadNowPlaying on pointerenter and focus of .pb-cover-btn', () => {
    const onPreload = vi.fn();
    const player = makeMockPlayer();

    const { container } = render(
      <PlayerBar
        player={player}
        cacheVersion={1}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
        onPreloadNowPlaying={onPreload}
      />,
    );

    const coverBtn = container.querySelector('.pb-cover-btn') as HTMLButtonElement;
    expect(coverBtn).not.toBeNull();

    fireEvent.pointerEnter(coverBtn);
    fireEvent.focus(coverBtn);

    expect(onPreload).toHaveBeenCalledTimes(2);
  });
});

describe('ModalShell and Views exiting accessibility & presencePhase', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    createMatchMediaController(false);
    createRafController();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('marks ModalShell as exiting with aria-hidden/inert, blocks second Escape, restores focus immediately, and unmounts after exit timer', () => {
    const onClose = vi.fn();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Trigger
          </button>
          <ModalShell
            isOpen={open}
            onClose={() => {
              onClose();
              setOpen(false);
            }}
            ariaLabel="Presence Modal"
            cardClassName="presence-card"
            kickerIcon={<span />}
            kickerText="Test"
            title="Presence Modal"
          >
            <button type="button">Inside</button>
          </ModalShell>
        </div>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Trigger' });
    trigger.focus();
    fireEvent.click(trigger);

    const backdrop = document.querySelector('.modal-backdrop') as HTMLElement;
    expect(backdrop).not.toBeNull();
    expect(backdrop.getAttribute('data-presence')).toBe('entering');
    expect(backdrop.getAttribute('aria-hidden')).toBeNull();

    // First Escape closes modal -> enters exiting phase immediately
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Focus is restored immediately before exit timer elapses
    expect(document.activeElement).toBe(trigger);

    const exitingBackdrop = document.querySelector('.modal-backdrop') as HTMLElement;
    expect(exitingBackdrop).not.toBeNull();
    expect(exitingBackdrop.getAttribute('data-presence')).toBe('exiting');
    expect(exitingBackdrop.getAttribute('aria-hidden')).toBe('true');
    expect(exitingBackdrop.hasAttribute('inert')).toBe(true);

    // Second Escape during exiting must NOT call onClose again
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Unmounts only after exitDurationMs (180ms)
    act(() => {
      vi.advanceTimersByTime(179);
    });
    expect(document.querySelector('.modal-backdrop')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.querySelector('.modal-backdrop')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('propagates optional presencePhase (default entered) and exiting aria-hidden/inert to AlbumDetailPanel, NowPlayingView, and PlaylistsView', () => {
    const album = makeAlbum({
      id: 'alb-p',
      tracks: [makeTrack({ title: 'Track 1' })],
    });
    const player = makeMockPlayer();

    // AlbumDetailPanel
    const albRender = render(
      <AlbumDetailPanel
        album={album}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={1}
        onClose={vi.fn()}
      />,
    );
    const albDefault = albRender.container.querySelector('.album-page') as HTMLElement;
    expect(albDefault.getAttribute('data-presence')).toBe('entered');
    expect(albDefault.getAttribute('aria-hidden')).toBeNull();
    expect(albDefault.hasAttribute('inert')).toBe(false);

    albRender.rerender(
      <AlbumDetailPanel
        album={album}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={1}
        onClose={vi.fn()}
        presencePhase={'exiting' as PresencePhase}
      />,
    );
    expect(albDefault.getAttribute('data-presence')).toBe('exiting');
    expect(albDefault.getAttribute('aria-hidden')).toBe('true');
    expect(albDefault.hasAttribute('inert')).toBe(true);

    // NowPlayingView
    const npRender = render(
      <NowPlayingView
        player={player}
        cacheVersion={1}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
      />,
    );
    const npRoot = npRender.container.querySelector('.now-playing-stage') as HTMLElement;
    expect(npRoot.getAttribute('data-presence')).toBe('entered');
    expect(npRoot.getAttribute('aria-hidden')).toBeNull();
    expect(npRoot.hasAttribute('inert')).toBe(false);

    npRender.rerender(
      <NowPlayingView
        player={player}
        cacheVersion={1}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        presencePhase={'exiting' as PresencePhase}
      />,
    );
    expect(npRoot.getAttribute('data-presence')).toBe('exiting');
    expect(npRoot.getAttribute('aria-hidden')).toBe('true');
    expect(npRoot.hasAttribute('inert')).toBe(true);

    // PlaylistsView
    const plRender = render(
      <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={1} searchQuery="" />,
    );
    const plRoot = plRender.container.querySelector('.playlists-stage') as HTMLElement;
    expect(plRoot.getAttribute('data-presence')).toBe('entered');
    expect(plRoot.getAttribute('aria-hidden')).toBeNull();
    expect(plRoot.hasAttribute('inert')).toBe(false);

    plRender.rerender(
      <PlaylistsView
        currentTrack={null}
        isPlaying={false}
        cacheVersion={1}
        searchQuery=""
        presencePhase={'entering' as PresencePhase}
      />,
    );
    expect(plRoot.getAttribute('data-presence')).toBe('entering');

    plRender.rerender(
      <PlaylistsView
        currentTrack={null}
        isPlaying={false}
        cacheVersion={1}
        searchQuery=""
        presencePhase={'exiting' as PresencePhase}
      />,
    );
    expect(plRoot.getAttribute('data-presence')).toBe('exiting');
    expect(plRoot.getAttribute('aria-hidden')).toBe('true');
    expect(plRoot.hasAttribute('inert')).toBe(true);
  });
});
