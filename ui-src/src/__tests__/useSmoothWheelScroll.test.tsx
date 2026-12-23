// @vitest-environment happy-dom
import React, { useState } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import { SyncedLyricsPanel } from '@/components/SyncedLyricsPanel';
import { playbackClock } from '@/services/playbackClock';

interface RafDriver {
  pendingCount: () => number;
  step: (dtMs: number) => void;
  flushUntilIdle: (dtMs?: number, maxSteps?: number) => number;
  requestSpy: ReturnType<typeof vi.spyOn>;
  cancelSpy: ReturnType<typeof vi.spyOn>;
}

function installRafDriver(): RafDriver {
  let now = 1000;
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();

  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const requestSpy = vi
    .spyOn(window, 'requestAnimationFrame')
    .mockImplementation((cb: FrameRequestCallback) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    });
  const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
    callbacks.delete(id);
  });

  const step = (dtMs: number) => {
    now += dtMs;
    const entries = Array.from(callbacks.entries());
    callbacks.clear();
    for (const [, cb] of entries) {
      cb(now);
    }
  };

  return {
    pendingCount: () => callbacks.size,
    step,
    flushUntilIdle: (dtMs = 16, maxSteps = 240) => {
      let count = 0;
      while (callbacks.size > 0 && count < maxSteps) {
        step(dtMs);
        count++;
      }
      return count;
    },
    requestSpy,
    cancelSpy,
  };
}

function installMatchMedia(initialReduced = false) {
  let reduced = initialReduced;
  const listeners = new Set<(e: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return reduced;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      if (type === 'change' && typeof cb === 'function') {
        listeners.add(cb as (e: MediaQueryListEvent) => void);
      }
    }),
    removeEventListener: vi.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      if (type === 'change' && typeof cb === 'function') {
        listeners.delete(cb as (e: MediaQueryListEvent) => void);
      }
    }),
    dispatchEvent: vi.fn(),
  };

  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) =>
      query.includes('prefers-reduced-motion: reduce')
        ? mql
        : {
            matches: false,
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
          },
    ),
  );

  return {
    mql,
    listenerCount: () => listeners.size,
    setReduced: (next: boolean) => {
      reduced = next;
      const evt = {
        matches: next,
        media: '(prefers-reduced-motion: reduce)',
      } as MediaQueryListEvent;
      for (const cb of listeners) cb(evt);
    },
  };
}

function defineScrollGeometry(
  el: HTMLElement,
  opts: { scrollHeight: number; clientHeight: number; initialScrollTop?: number },
) {
  let sHeight = opts.scrollHeight;
  let cHeight = opts.clientHeight;
  let sTop = opts.initialScrollTop ?? 0;

  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    get: () => sHeight,
  });
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    get: () => cHeight,
  });
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => sTop,
    set: (v: number) => {
      const max = Math.max(0, sHeight - cHeight);
      sTop = Math.max(0, Math.min(max, Number(v)));
    },
  });

  return {
    setScrollHeight: (next: number) => {
      sHeight = next;
    },
    setClientHeight: (next: number) => {
      cHeight = next;
    },
    setRawScrollTop: (next: number) => {
      sTop = next;
    },
    getScrollTop: () => sTop,
  };
}

interface HarnessProps {
  omega?: number;
  enabled?: boolean;
  children?: React.ReactNode;
}

const ScrollHarness: React.FC<HarnessProps> = ({ omega, enabled, children }) => {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useSmoothWheelScroll(el, { omega, enabled });
  return (
    <div ref={setEl} data-testid="scroller" style={{ overflowY: 'auto' }}>
      {children}
    </div>
  );
};

describe('useSmoothWheelScroll', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    playbackClock.sync({ playing: true, position: 0, duration: 120 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('drives MSD spring across >= 3 intermediate rAF frames, normalizes deltaMode 1 & 2, and re-clamps target on shrink', () => {
    const raf = installRafDriver();
    installMatchMedia(false);

    const { getByTestId } = render(<ScrollHarness />);
    const scroller = getByTestId('scroller');
    const geo = defineScrollGeometry(scroller, { scrollHeight: 2000, clientHeight: 500 });
    const scrollToSpy = vi.fn();
    scroller.scrollTo = scrollToSpy;

    // 1. Pixel mode (deltaMode = 0)
    const wheelEv = new WheelEvent('wheel', {
      deltaY: 120,
      deltaMode: 0,
      bubbles: true,
      cancelable: true,
    });
    const dispatched = scroller.dispatchEvent(wheelEv);
    expect(dispatched).toBe(false);
    expect(wheelEv.defaultPrevented).toBe(true);
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
    expect(raf.pendingCount()).toBe(1);

    const samples: number[] = [];
    for (let i = 0; i < 6; i++) {
      raf.step(16);
      samples.push(geo.getScrollTop());
    }
    // Verify strictly progressive intermediate frames before converging to 120
    expect(samples.length).toBeGreaterThanOrEqual(3);
    expect(samples[0]).toBeGreaterThan(0);
    expect(samples[0]).toBeLessThan(120);
    expect(samples[1]).toBeGreaterThan(samples[0]);
    expect(samples[2]).toBeGreaterThan(samples[1]);
    expect(samples[2]).toBeLessThan(120);

    raf.flushUntilIdle(16);
    expect(geo.getScrollTop()).toBeCloseTo(120, 1);
    expect(raf.pendingCount()).toBe(0);

    // 2. Line mode (deltaMode = 1 => * 34)
    const lineEv = new WheelEvent('wheel', {
      deltaY: 3,
      deltaMode: 1,
      bubbles: true,
      cancelable: true,
    });
    scroller.dispatchEvent(lineEv);
    expect(lineEv.defaultPrevented).toBe(true);
    raf.flushUntilIdle(16);
    expect(geo.getScrollTop()).toBeCloseTo(120 + 3 * 34, 1);

    // 3. Page mode (deltaMode = 2 => * clientHeight * 0.85)
    const pageEv = new WheelEvent('wheel', {
      deltaY: 1,
      deltaMode: 2,
      bubbles: true,
      cancelable: true,
    });
    scroller.dispatchEvent(pageEv);
    expect(pageEv.defaultPrevented).toBe(true);
    raf.flushUntilIdle(16);
    expect(geo.getScrollTop()).toBeCloseTo(120 + 102 + 500 * 0.85, 1);

    // 4. Shrink scrollHeight mid-flight => target re-clamps to new maxScroll
    const bigWheel = new WheelEvent('wheel', {
      deltaY: 900,
      deltaMode: 0,
      bubbles: true,
      cancelable: true,
    });
    scroller.dispatchEvent(bigWheel);
    raf.step(16);
    geo.setScrollHeight(800); // maxScroll becomes 800 - 500 = 300
    raf.flushUntilIdle(16);
    expect(geo.getScrollTop()).toBe(300);
    expect(raf.pendingCount()).toBe(0);
  });

  it('bypasses wheel interception for reduced-motion (and live change), modifier keys, horizontal gestures, and idle bounds', () => {
    const raf = installRafDriver();
    const mm = installMatchMedia(true);

    const { getByTestId, unmount } = render(<ScrollHarness />);
    const scroller = getByTestId('scroller');
    const geo = defineScrollGeometry(scroller, {
      scrollHeight: 1000,
      clientHeight: 400,
      initialScrollTop: 100,
    });
    scroller.scrollTo = vi.fn();

    // Reduced motion ON
    const rmEv = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    scroller.dispatchEvent(rmEv);
    expect(rmEv.defaultPrevented).toBe(false);
    expect(raf.pendingCount()).toBe(0);

    // Disable reduced motion live
    act(() => mm.setReduced(false));

    // Modifier keys (happy-dom WheelEvent constructor drops modifier booleans, so define explicitly)
    for (const modKey of ['ctrlKey', 'metaKey', 'shiftKey'] as const) {
      const ev = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
      Object.defineProperty(ev, modKey, { value: true, configurable: true });
      expect(ev[modKey]).toBe(true);
      scroller.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }

    // Horizontal-dominant & zero deltaY
    const horizEv = new WheelEvent('wheel', {
      deltaX: 120,
      deltaY: 40,
      bubbles: true,
      cancelable: true,
    });
    scroller.dispatchEvent(horizEv);
    expect(horizEv.defaultPrevented).toBe(false);

    const zeroEv = new WheelEvent('wheel', { deltaY: 0, bubbles: true, cancelable: true });
    scroller.dispatchEvent(zeroEv);
    expect(zeroEv.defaultPrevented).toBe(false);

    // At top bound scrolling up
    geo.setRawScrollTop(0);
    const topEv = new WheelEvent('wheel', { deltaY: -80, bubbles: true, cancelable: true });
    scroller.dispatchEvent(topEv);
    expect(topEv.defaultPrevented).toBe(false);

    // At bottom bound scrolling down
    geo.setRawScrollTop(600);
    const botEv = new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true });
    scroller.dispatchEvent(botEv);
    expect(botEv.defaultPrevented).toBe(false);

    expect(raf.pendingCount()).toBe(0);

    // Re-enabling reduced-motion mid-flight stops active animation
    geo.setRawScrollTop(100);
    const validEv = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    scroller.dispatchEvent(validEv);
    expect(validEv.defaultPrevented).toBe(true);
    expect(raf.pendingCount()).toBe(1);

    act(() => mm.setReduced(true));
    expect(raf.cancelSpy).toHaveBeenCalled();
    expect(raf.pendingCount()).toBe(0);

    unmount();
    expect(mm.listenerCount()).toBe(0);
  });

  it('does not hijack nested scrollable descendants with room in deltaY direction', () => {
    const raf = installRafDriver();
    installMatchMedia(false);

    const { getByTestId } = render(
      <ScrollHarness>
        <div data-testid="nested" style={{ overflowY: 'auto' }}>
          <input data-testid="nested-input" type="text" />
        </div>
      </ScrollHarness>,
    );
    const scroller = getByTestId('scroller');
    const nested = getByTestId('nested');
    defineScrollGeometry(scroller, { scrollHeight: 2000, clientHeight: 500, initialScrollTop: 50 });
    const nestedGeo = defineScrollGeometry(nested, {
      scrollHeight: 400,
      clientHeight: 150,
      initialScrollTop: 10,
    });
    scroller.scrollTo = vi.fn();

    const evDown = new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true });
    nested.dispatchEvent(evDown);
    expect(evDown.defaultPrevented).toBe(false);
    expect(raf.pendingCount()).toBe(0);

    // Once nested reaches bottom, wheel down bubbles to outer scroller
    nestedGeo.setRawScrollTop(250);
    const evChain = new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true });
    nested.dispatchEvent(evChain);
    expect(evChain.defaultPrevented).toBe(true);
    expect(raf.pendingCount()).toBe(1);
  });

  it('interrupts immediately on external scrollTop, pointerdown, non-editable window keydown, and unmount', () => {
    const raf = installRafDriver();
    installMatchMedia(false);

    const { getByTestId, unmount } = render(
      <ScrollHarness>
        <input data-testid="field" type="text" />
        <textarea data-testid="area" />
        <div data-testid="editable" contentEditable suppressContentEditableWarning />
      </ScrollHarness>,
    );
    const scroller = getByTestId('scroller');
    const field = getByTestId('field');
    const area = getByTestId('area');
    const editable = getByTestId('editable');
    const geo = defineScrollGeometry(scroller, { scrollHeight: 2000, clientHeight: 500 });
    scroller.scrollTo = vi.fn();

    const startScroll = () => {
      scroller.dispatchEvent(
        new WheelEvent('wheel', { deltaY: 400, bubbles: true, cancelable: true }),
      );
      expect(raf.pendingCount()).toBe(1);
    };

    // 1. External scrollTop jump (> 2px from lastApplied)
    startScroll();
    raf.step(16);
    geo.setRawScrollTop(900);
    raf.step(16);
    expect(raf.pendingCount()).toBe(0);

    // 2. pointerdown on scroller
    startScroll();
    raf.cancelSpy.mockClear();
    fireEvent.pointerDown(scroller);
    expect(raf.cancelSpy).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);

    // 3. keydown on editable elements must NOT cancel
    startScroll();
    raf.cancelSpy.mockClear();
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(area, { key: 'PageDown' });
    fireEvent.keyDown(editable, { key: 'Home' });
    expect(raf.cancelSpy).not.toHaveBeenCalled();
    expect(raf.pendingCount()).toBe(1);

    // 4. keydown on window (non-editable) DOES cancel
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(raf.cancelSpy).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);

    // 5. unmount cancels rAF & removes all listeners
    const removeElSpy = vi.spyOn(scroller, 'removeEventListener');
    const removeWinSpy = vi.spyOn(window, 'removeEventListener');
    startScroll();
    raf.cancelSpy.mockClear();
    unmount();
    expect(raf.cancelSpy).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);

    const removedElEvents = removeElSpy.mock.calls.map((c) => c[0]);
    expect(removedElEvents).toEqual(expect.arrayContaining(['wheel', 'pointerdown', 'touchstart']));
    expect(removeWinSpy.mock.calls.map((c) => c[0])).toContain('keydown');
  });

  it('integrates with SyncedLyricsPanel: wheel cancels programmatic guard while preserving 4550ms recenter deadline', () => {
    vi.useFakeTimers();
    installMatchMedia(false);
    const raf = installRafDriver();

    const track = makeTrack({
      path: 'C:\\Music\\SmoothLyrics\\01.flac',
      title: 'Time',
      artist: 'Artist',
      album: 'Album',
      duration: 120,
    });
    const lrc = [
      '[00:00.00]Line 1',
      '[00:05.00]Line 2',
      '[00:10.00]Line 3',
      '[00:15.00]Line 4',
    ].join('\n');

    playbackClock.sync({ playing: true, position: 1, duration: 120 });

    const { container, unmount } = render(
      <SyncedLyricsPanel track={track} lyricsText={lrc} onSeek={vi.fn(async () => {})} />,
    );

    const body = container.querySelector<HTMLDivElement>('.np-lyrics-body.is-synced');
    expect(body).not.toBeNull();
    defineScrollGeometry(body!, { scrollHeight: 1600, clientHeight: 400, initialScrollTop: 100 });

    const scrollToSpy = vi.fn();
    body!.scrollTo = scrollToSpy;

    // Trigger programmatic scroll by advancing clock to next lyric line
    act(() => {
      playbackClock.sync({ playing: true, position: 6, duration: 120 });
    });
    expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));
    scrollToSpy.mockClear();

    // User wheels over lyrics body — must immediately cancel programmatic guard and start MSD scroll
    const wheelEv = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    act(() => {
      body!.dispatchEvent(wheelEv);
    });
    expect(wheelEv.defaultPrevented).toBe(true);
    // Clean start called scrollTo with behavior: 'instant' (NOT smooth recenter)
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'instant' }));
    scrollToSpy.mockClear();

    // Before 4550 ms deadline: MUST NOT recenter
    act(() => {
      vi.advanceTimersByTime(4549);
    });
    expect(scrollToSpy).not.toHaveBeenCalled();

    // At 4550 ms deadline: MUST recenter with smooth behavior
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));

    raf.flushUntilIdle(16);
    unmount();
  });
});
