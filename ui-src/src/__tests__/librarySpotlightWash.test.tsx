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

describe('LibrarySpotlightWash — Option B A/B double-buffer crossfade', () => {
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

  it('keeps 2 persistent slots, never renders blob: URLs, and crossfades only after inactive slot loads', () => {
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    // 2 persistent img slots mounted from the very first render, neither active
    let [slot0, slot1] = getSlots(container);
    expect(slot0.classList.contains('is-active')).toBe(false);
    expect(slot1.classList.contains('is-active')).toBe(false);
    assertNoBlobSrc(container);

    // Activate cover A -> loads into slot 0
    act(() => {
      ref.current!.setCoverPath(PATH_A);
      vi.advanceTimersByTime(60);
    });
    assertNoBlobSrc(container);
    [slot0, slot1] = getSlots(container);
    expect(slot0.getAttribute('src')).toBe(DATA_A);
    expect(slot0.classList.contains('is-active')).toBe(false);
    expect(slot1.classList.contains('is-active')).toBe(false);

    act(() => {
      fireEvent.load(slot0);
    });
    [slot0, slot1] = getSlots(container);
    expect(slot0.classList.contains('is-active')).toBe(true);
    expect(slot1.classList.contains('is-active')).toBe(false);
    assertNoBlobSrc(container);

    // Switch to cover B -> slot 1 receives data: URL of B while slot 0 stays active until onLoad
    act(() => {
      ref.current!.setCoverPath(PATH_B);
      vi.advanceTimersByTime(60);
    });
    assertNoBlobSrc(container);
    [slot0, slot1] = getSlots(container);
    expect(slot0.classList.contains('is-active')).toBe(true);
    expect(slot0.getAttribute('src')).toBe(DATA_A);
    expect(slot1.getAttribute('src')).toBe(DATA_B);
    expect(slot1.classList.contains('is-active')).toBe(false);

    // Confirm slot 1 load -> slot 1 becomes active and slot 0 becomes inactive
    act(() => {
      fireEvent.load(slot1);
    });
    [slot0, slot1] = getSlots(container);
    expect(slot1.classList.contains('is-active')).toBe(true);
    expect(slot0.classList.contains('is-active')).toBe(false);
    assertNoBlobSrc(container);

    unmount();
  });

  it('never renders a blob: URL even if useAmbientThumbUrl returns a blob: fallback', () => {
    useAmbientThumbUrlMock.mockImplementation((src) => (src ? `blob:bad:${src}` : null));
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    act(() => {
      ref.current!.setCoverPath(PATH_A);
      vi.advanceTimersByTime(60);
    });
    const [slot0, slot1] = getSlots(container);
    expect(slot0.getAttribute('src')).toBeNull();
    expect(slot1.getAttribute('src')).toBeNull();
    assertNoBlobSrc(container);

    unmount();
  });

  it('applies exit grace window so null -> B (< 120 ms) avoids fading to dark, and null >= 200 ms hides both slots', () => {
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    act(() => {
      ref.current!.setCoverPath(PATH_A);
      vi.advanceTimersByTime(60);
    });
    act(() => {
      fireEvent.load(getSlots(container)[0]);
    });
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(true);

    // Brief gap (< 120 ms) then move to B: slot 0 stays active until B finishes loading
    act(() => {
      ref.current!.setCoverPath(null);
      vi.advanceTimersByTime(100);
    });
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(true);

    act(() => {
      ref.current!.setCoverPath(PATH_B);
      vi.advanceTimersByTime(80);
    });
    let [slot0, slot1] = getSlots(container);
    expect(slot0.classList.contains('is-active')).toBe(true);
    expect(slot1.getAttribute('src')).toBe(DATA_B);
    expect(slot1.classList.contains('is-active')).toBe(false);

    act(() => {
      fireEvent.load(slot1);
    });
    [slot0, slot1] = getSlots(container);
    expect(slot1.classList.contains('is-active')).toBe(true);
    expect(slot0.classList.contains('is-active')).toBe(false);

    // Full exit (>= 200 ms) deactivates both layers cleanly
    act(() => {
      ref.current!.setCoverPath(null);
      vi.advanceTimersByTime(220);
    });
    [slot0, slot1] = getSlots(container);
    expect(slot0.classList.contains('is-active')).toBe(false);
    expect(slot1.classList.contains('is-active')).toBe(false);

    unmount();
  });

  it('handles re-hover A -> null (< 120 ms) -> A and A -> B -> A without stalling on onLoad', () => {
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    // Activate A in slot 0
    act(() => {
      ref.current!.setCoverPath(PATH_A);
      vi.advanceTimersByTime(60);
    });
    act(() => {
      fireEvent.load(getSlots(container)[0]);
    });

    // A -> null (< 120 ms) -> A stays active with no extra onLoad
    act(() => {
      ref.current!.setCoverPath(null);
      vi.advanceTimersByTime(100);
      ref.current!.setCoverPath(PATH_A);
      vi.advanceTimersByTime(250);
    });
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(true);
    expect(getSlots(container)[1].classList.contains('is-active')).toBe(false);

    // Transition to B in slot 1
    act(() => {
      ref.current!.setCoverPath(PATH_B);
      vi.advanceTimersByTime(60);
    });
    act(() => {
      fireEvent.load(getSlots(container)[1]);
    });
    expect(getSlots(container)[1].classList.contains('is-active')).toBe(true);
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(false);

    // Return to A (already present & loaded in inactive slot 0): activates immediately without onLoad
    act(() => {
      ref.current!.setCoverPath(PATH_A);
      vi.advanceTimersByTime(60);
    });
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(true);
    expect(getSlots(container)[1].classList.contains('is-active')).toBe(false);

    unmount();
  });

  it('recovers cleanly from onError on inactive slot and allows subsequent transitions', () => {
    const ref = createRef<LibrarySpotlightHandle>();
    const { container, unmount } = render(<LibrarySpotlightWash ref={ref} cacheVersion={0} />);

    // Activate A in slot 0
    act(() => {
      ref.current!.setCoverPath(PATH_A);
      vi.advanceTimersByTime(60);
    });
    act(() => {
      fireEvent.load(getSlots(container)[0]);
    });
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(true);

    // B fails on slot 1 -> slot 0 stays active and component does not deadlock
    act(() => {
      ref.current!.setCoverPath(PATH_B);
      vi.advanceTimersByTime(60);
    });
    act(() => {
      fireEvent.error(getSlots(container)[1]);
    });
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(true);
    expect(getSlots(container)[1].classList.contains('is-active')).toBe(false);

    // Subsequent transition to C completes cleanly
    act(() => {
      ref.current!.setCoverPath(PATH_C);
      vi.advanceTimersByTime(60);
    });
    expect(getSlots(container)[1].getAttribute('src')).toBe(DATA_C);
    act(() => {
      fireEvent.load(getSlots(container)[1]);
    });
    expect(getSlots(container)[1].classList.contains('is-active')).toBe(true);
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(false);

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

    // Activate A in slot 0
    act(() => {
      ref.current!.setCoverPath(PATH_A);
      vi.advanceTimersByTime(60);
    });
    act(() => {
      fireEvent.load(getSlots(container)[0]);
    });

    // Request B -> starts loading in slot 1
    act(() => {
      ref.current!.setCoverPath(PATH_B);
      vi.advanceTimersByTime(60);
    });
    expect(getSlots(container)[1].getAttribute('src')).toBe(DATA_B);

    // Request C (thumb still resolving) before B finishes loading
    act(() => {
      ref.current!.setCoverPath(PATH_C);
      vi.advanceTimersByTime(60);
    });

    // Late onLoad for B must NOT steal active status over pending C
    act(() => {
      fireEvent.load(getSlots(container)[1]);
    });
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(true);
    expect(getSlots(container)[1].classList.contains('is-active')).toBe(false);

    // Resolve C now -> slot 1 switches to C and activates on load
    allowC = true;
    rerender(<LibrarySpotlightWash ref={ref} cacheVersion={1} />);
    expect(getSlots(container)[1].getAttribute('src')).toBe(DATA_C);
    act(() => {
      fireEvent.load(getSlots(container)[1]);
    });
    expect(getSlots(container)[1].classList.contains('is-active')).toBe(true);
    expect(getSlots(container)[0].classList.contains('is-active')).toBe(false);

    // Queue both pending enter/exit work and unmount -> 0 timers left and 0 console errors
    act(() => {
      ref.current!.setCoverPath(null);
      ref.current!.setCoverPath(PATH_A);
    });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
