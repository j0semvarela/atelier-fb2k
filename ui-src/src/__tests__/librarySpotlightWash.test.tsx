// @vitest-environment happy-dom
import { createRef } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { useArtworkMock, useAmbientThumbUrlMock } = vi.hoisted(() => ({
  useArtworkMock: vi.fn<(path: string | undefined, cacheVersion?: number) => string | null>(),
  useAmbientThumbUrlMock: vi.fn<(src: string | null | undefined) => string | null>(),
}));

vi.mock('@/hooks/useArtwork', () => ({
  useArtwork: (path: string | undefined, cacheVersion?: number) =>
    useArtworkMock(path, cacheVersion),
}));

vi.mock('@/utils/ambientThumb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/ambientThumb')>();
  return {
    ...actual,
    useAmbientThumbUrl: (src: string | null | undefined) => useAmbientThumbUrlMock(src),
  };
});

import {
  LibrarySpotlightWash,
  type LibrarySpotlightHandle,
} from '@/components/library/LibrarySpotlightWash';

const DATA_A = 'data:image/webp;base64,thumb-A';
const DATA_B = 'data:image/webp;base64,thumb-B';
const DATA_C = 'data:image/webp;base64,thumb-C';

const PATH_A = 'C:\\Music\\A\\01.flac';
const PATH_B = 'C:\\Music\\B\\01.flac';
const PATH_C = 'C:\\Music\\C\\01.flac';

function mapThumb(src: string | null | undefined): string | null {
  if (!src) return null;
  if (src.includes('\\A\\')) return DATA_A;
  if (src.includes('\\B\\')) return DATA_B;
  if (src.includes('\\C\\')) return DATA_C;
  return null;
}

function getWash(container: HTMLElement): HTMLDivElement {
  const wash = container.querySelector<HTMLDivElement>('.library-spotlight-wash');
  expect(wash).not.toBeNull();
  return wash!;
}

function getSlots(container: HTMLElement): [HTMLImageElement, HTMLImageElement] {
  const imgs = Array.from(container.querySelectorAll<HTMLImageElement>('.library-spotlight-img'));
  expect(imgs).toHaveLength(2);
  return [imgs[0], imgs[1]];
}

function assertNoBlobSrc(container: HTMLElement): void {
  const imgs = Array.from(container.querySelectorAll<HTMLImageElement>('img'));
  for (const img of imgs) {
    const src = img.getAttribute('src');
    if (src !== null) {
      expect(src.startsWith('blob:')).toBe(false);
    }
  }
}

interface RafController {
  pendingCount: () => number;
  flushOne: () => void;
  cancelSpy: ReturnType<typeof vi.spyOn>;
  requestSpy: ReturnType<typeof vi.spyOn>;
}

function installManualRaf(): RafController {
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();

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

  return {
    pendingCount: () => callbacks.size,
    flushOne: () => {
      const first = callbacks.entries().next();
      if (first.done) return;
      const [id, cb] = first.value;
      callbacks.delete(id);
      cb(performance.now());
    },
    cancelSpy,
    requestSpy,
  };
}

describe('LibrarySpotlightWash — isolated 3-phase A/B crossfade', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useArtworkMock.mockReset();
    useAmbientThumbUrlMock.mockReset();
    useArtworkMock.mockImplementation((path) => (path ? `blob:cover:${path}` : null));
    useAmbientThumbUrlMock.mockImplementation((src) => mapThumb(src));
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('uses isolated data-visible and idle/outgoing/active phases with immediate entry (no 55ms debounce)', () => {
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    // Initial state: hidden container, 2 persistent idle slots, no blob: URLs
    expect(getWash(container).getAttribute('data-visible')).toBe('false');
    let [slot0, slot1] = getSlots(container);
    expect(slot0.getAttribute('data-phase')).toBe('idle');
    expect(slot1.getAttribute('data-phase')).toBe('idle');
    assertNoBlobSrc(container);

    // Calling setCoverPath(PATH_A) resolves immediately without waiting 55ms
    act(() => {
      ref.current!.setCoverPath(PATH_A);
    });
    assertNoBlobSrc(container);
    [slot0, slot1] = getSlots(container);
    expect(slot0.getAttribute('src')).toBe(DATA_A);
    expect(getWash(container).getAttribute('data-visible')).toBe('false');
    expect(slot0.getAttribute('data-phase')).toBe('idle');
    expect(slot1.getAttribute('data-phase')).toBe('idle');

    // Once A loads -> cold entry activates slot0 with 0 slots in outgoing and reveals container
    act(() => {
      fireEvent.load(slot0);
    });
    expect(getWash(container).getAttribute('data-visible')).toBe('true');
    [slot0, slot1] = getSlots(container);
    expect(slot0.getAttribute('data-phase')).toBe('active');
    expect(slot1.getAttribute('data-phase')).toBe('idle');
    assertNoBlobSrc(container);

    // Switch to B immediately (no 55ms wait) -> slot1 loads while slot0 stays active
    act(() => {
      ref.current!.setCoverPath(PATH_B);
    });
    [slot0, slot1] = getSlots(container);
    expect(getWash(container).getAttribute('data-visible')).toBe('true');
    expect(slot0.getAttribute('data-phase')).toBe('active');
    expect(slot0.getAttribute('src')).toBe(DATA_A);
    expect(slot1.getAttribute('src')).toBe(DATA_B);
    expect(slot1.getAttribute('data-phase')).toBe('idle');
    assertNoBlobSrc(container);

    // Once B loads -> slot1 becomes active (top) and slot0 becomes outgoing (opaque beneath)
    act(() => {
      fireEvent.load(slot1);
    });
    [slot0, slot1] = getSlots(container);
    expect(getWash(container).getAttribute('data-visible')).toBe('true');
    expect(slot1.getAttribute('data-phase')).toBe('active');
    expect(slot0.getAttribute('data-phase')).toBe('outgoing');
    assertNoBlobSrc(container);

    // Before 640ms cleanup, outgoing remains held
    act(() => {
      vi.advanceTimersByTime(500);
    });
    [slot0, slot1] = getSlots(container);
    expect(slot0.getAttribute('data-phase')).toBe('outgoing');
    expect(slot1.getAttribute('data-phase')).toBe('active');

    // After >= 640ms cleanup, outgoing transitions to idle while preserving its src for fast re-hover
    act(() => {
      vi.advanceTimersByTime(160);
    });
    [slot0, slot1] = getSlots(container);
    expect(slot0.getAttribute('data-phase')).toBe('idle');
    expect(slot0.getAttribute('src')).toBe(DATA_A);
    expect(slot1.getAttribute('data-phase')).toBe('active');

    unmount();
  });

  it('never renders a blob: URL even if useAmbientThumbUrl returns a blob: fallback', () => {
    useAmbientThumbUrlMock.mockImplementation((src) => (src ? `blob:bad:${src}` : null));
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    act(() => {
      ref.current!.setCoverPath(PATH_A);
    });
    const [slot0, slot1] = getSlots(container);
    expect(slot0.getAttribute('src')).toBeNull();
    expect(slot1.getAttribute('src')).toBeNull();
    expect(getWash(container).getAttribute('data-visible')).toBe('false');
    assertNoBlobSrc(container);

    unmount();
  });

  it('preserves 160ms exit grace window and performs cold entry with 0 outgoing slots after >= 800ms hide cleanup', () => {
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    // Activate A in slot0
    act(() => {
      ref.current!.setCoverPath(PATH_A);
    });
    act(() => {
      fireEvent.load(getSlots(container)[0]);
    });
    expect(getWash(container).getAttribute('data-visible')).toBe('true');
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('active');

    // Brief gap (< 120ms) then B keeps container visible and slot0 active until B loads
    act(() => {
      ref.current!.setCoverPath(null);
      vi.advanceTimersByTime(100);
    });
    expect(getWash(container).getAttribute('data-visible')).toBe('true');
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('active');

    act(() => {
      ref.current!.setCoverPath(PATH_B);
    });
    let [slot0, slot1] = getSlots(container);
    expect(slot0.getAttribute('data-phase')).toBe('active');
    expect(slot1.getAttribute('src')).toBe(DATA_B);
    expect(slot1.getAttribute('data-phase')).toBe('idle');

    act(() => {
      fireEvent.load(slot1);
    });
    [slot0, slot1] = getSlots(container);
    expect(slot1.getAttribute('data-phase')).toBe('active');
    expect(slot0.getAttribute('data-phase')).toBe('outgoing');

    // Full exit: after 220ms (> 160ms grace) container is hidden
    act(() => {
      ref.current!.setCoverPath(null);
      vi.advanceTimersByTime(220);
    });
    expect(getWash(container).getAttribute('data-visible')).toBe('false');

    // After >= 800ms total since setCoverPath(null), both slots are cleaned to idle
    act(() => {
      vi.advanceTimersByTime(600);
    });
    [slot0, slot1] = getSlots(container);
    expect(getWash(container).getAttribute('data-visible')).toBe('false');
    expect(slot0.getAttribute('data-phase')).toBe('idle');
    expect(slot1.getAttribute('data-phase')).toBe('idle');

    // Cold entry to C must keep data-visible="false" until C fires onLoad, then reveal with 0 outgoing slots
    act(() => {
      ref.current!.setCoverPath(PATH_C);
    });
    expect(getWash(container).getAttribute('data-visible')).toBe('false');
    [slot0, slot1] = getSlots(container);
    const slotWithC = slot0.getAttribute('src') === DATA_C ? slot0 : slot1;
    expect(slotWithC.getAttribute('src')).toBe(DATA_C);
    expect(getWash(container).getAttribute('data-visible')).toBe('false');

    act(() => {
      fireEvent.load(slotWithC);
    });
    expect(getWash(container).getAttribute('data-visible')).toBe('true');
    const [after0, after1] = getSlots(container);
    const phases = [after0.getAttribute('data-phase'), after1.getAttribute('data-phase')];
    expect(phases.filter((p) => p === 'outgoing')).toHaveLength(0);
    expect(phases.filter((p) => p === 'active')).toHaveLength(1);
    expect(slotWithC.getAttribute('data-phase')).toBe('active');

    unmount();
  });

  it('demotes outgoing -> idle and waits two nested rAF ticks on rapid A -> B -> A re-hover, and cancels pending rAF on unmount', () => {
    const raf = installManualRaf();
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    // Activate A in slot0
    act(() => {
      ref.current!.setCoverPath(PATH_A);
    });
    act(() => {
      fireEvent.load(getSlots(container)[0]);
    });

    // A -> null (< 120ms) -> A stays active with no extra onLoad or rAF
    act(() => {
      ref.current!.setCoverPath(null);
      vi.advanceTimersByTime(100);
      ref.current!.setCoverPath(PATH_A);
      vi.advanceTimersByTime(250);
    });
    expect(getWash(container).getAttribute('data-visible')).toBe('true');
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('active');
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('idle');

    // Crossfade to B in slot1 -> slot0 becomes outgoing
    act(() => {
      ref.current!.setCoverPath(PATH_B);
    });
    act(() => {
      fireEvent.load(getSlots(container)[1]);
    });
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('active');
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('outgoing');

    // Within < 640ms, re-hover A -> slot0 must drop to idle first and schedule 1st rAF
    act(() => {
      vi.advanceTimersByTime(200);
      ref.current!.setCoverPath(PATH_A);
    });
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('idle');
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('outgoing');
    expect(raf.pendingCount()).toBe(1);

    // After 1st rAF: slot0 MUST still be idle (style commit frame) and 2nd rAF is queued
    act(() => {
      raf.flushOne();
    });
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('idle');
    expect(raf.pendingCount()).toBe(1);

    // After 2nd rAF: slot0 promotes cleanly to active over slot1 (outgoing)
    act(() => {
      raf.flushOne();
    });
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('active');
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('outgoing');
    expect(raf.pendingCount()).toBe(0);

    // Trigger another outgoing -> idle -> rAF -> rAF transition and unmount mid-flight
    act(() => {
      vi.advanceTimersByTime(100);
      ref.current!.setCoverPath(PATH_B);
    });
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('idle');
    expect(raf.pendingCount()).toBe(1);
    const cancelsBeforeUnmount = raf.cancelSpy.mock.calls.length;

    unmount();
    expect(raf.cancelSpy.mock.calls.length).toBeGreaterThan(cancelsBeforeUnmount);
    expect(raf.pendingCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('protects outgoing slot src during rapid A -> B -> C burst (< 640ms) until C resolves', () => {
    let allowC = false;
    useAmbientThumbUrlMock.mockImplementation((src) => {
      if (src && src.includes('\\C\\') && !allowC) return null;
      return mapThumb(src);
    });

    const ref = createRef<LibrarySpotlightHandle>();
    const { container, rerender, unmount } = render(
      <LibrarySpotlightWash ref={ref} cacheVersion={0} />,
    );

    // Activate A in slot0
    act(() => {
      ref.current!.setCoverPath(PATH_A);
    });
    act(() => {
      fireEvent.load(getSlots(container)[0]);
    });

    // Crossfade to B in slot1 -> slot0 is outgoing with DATA_A
    act(() => {
      ref.current!.setCoverPath(PATH_B);
    });
    act(() => {
      fireEvent.load(getSlots(container)[1]);
    });
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('outgoing');
    expect(getSlots(container)[0].getAttribute('src')).toBe(DATA_A);
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('active');

    // Request C (< 640ms) while C thumbUrl is still unresolved -> outgoing slot0 src MUST NOT mutate
    act(() => {
      vi.advanceTimersByTime(150);
      ref.current!.setCoverPath(PATH_C);
    });
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('outgoing');
    expect(getSlots(container)[0].getAttribute('src')).toBe(DATA_A);
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('active');
    expect(getSlots(container)[1].getAttribute('src')).toBe(DATA_B);

    // Resolve C now -> slot0 receives DATA_C
    allowC = true;
    rerender(<LibrarySpotlightWash ref={ref} cacheVersion={1} />);
    expect(getSlots(container)[0].getAttribute('src')).toBe(DATA_C);

    unmount();
  });

  it('recovers cleanly from onError on inactive slot and allows subsequent transitions', () => {
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    // Activate A in slot0
    act(() => {
      ref.current!.setCoverPath(PATH_A);
    });
    act(() => {
      fireEvent.load(getSlots(container)[0]);
    });
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('active');

    // B fails on slot1 -> slot0 stays active and component does not deadlock
    act(() => {
      ref.current!.setCoverPath(PATH_B);
    });
    act(() => {
      fireEvent.error(getSlots(container)[1]);
    });
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('active');
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('idle');

    // Subsequent transition to C completes cleanly
    act(() => {
      ref.current!.setCoverPath(PATH_C);
    });
    expect(getSlots(container)[1].getAttribute('src')).toBe(DATA_C);
    act(() => {
      fireEvent.load(getSlots(container)[1]);
    });
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('active');
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('outgoing');

    unmount();
  });

  it('ignores stale onLoad during rapid A -> B -> C bursts and leaves 0 pending timers on unmount', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let allowC = false;
    useAmbientThumbUrlMock.mockImplementation((src) => {
      if (src && src.includes('\\C\\') && !allowC) return null;
      return mapThumb(src);
    });

    const ref = createRef<LibrarySpotlightHandle>();
    const { container, rerender, unmount } = render(
      <LibrarySpotlightWash ref={ref} cacheVersion={0} />,
    );

    // Activate A in slot0
    act(() => {
      ref.current!.setCoverPath(PATH_A);
    });
    act(() => {
      fireEvent.load(getSlots(container)[0]);
    });

    // Request B -> starts loading in slot1
    act(() => {
      ref.current!.setCoverPath(PATH_B);
    });
    expect(getSlots(container)[1].getAttribute('src')).toBe(DATA_B);

    // Request C (thumb still resolving) before B finishes loading
    act(() => {
      ref.current!.setCoverPath(PATH_C);
    });

    // Late onLoad for B must NOT steal active status over pending C
    act(() => {
      fireEvent.load(getSlots(container)[1]);
    });
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('active');
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('idle');

    // Resolve C now -> slot1 switches to C and activates on load
    allowC = true;
    rerender(<LibrarySpotlightWash ref={ref} cacheVersion={1} />);
    expect(getSlots(container)[1].getAttribute('src')).toBe(DATA_C);
    act(() => {
      fireEvent.load(getSlots(container)[1]);
    });
    expect(getSlots(container)[1].getAttribute('data-phase')).toBe('active');
    expect(getSlots(container)[0].getAttribute('data-phase')).toBe('outgoing');

    // Queue pending exit work and unmount -> 0 timers left and 0 console errors
    act(() => {
      ref.current!.setCoverPath(null);
      ref.current!.setCoverPath(PATH_A);
    });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
