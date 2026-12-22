// @vitest-environment happy-dom
import { Profiler } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlbumGroup } from '@/types/models';
import { makeTrack } from './helpers/testFixtures';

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

vi.mock('@/components/CoverArt', () => ({
  CoverArt: ({ alt, className }: { alt: string; className?: string }) => (
    <div className={className} data-testid="cover-art" aria-label={alt} />
  ),
}));

vi.mock('@/services/fbActions', () => ({
  playAlbumTracks: vi.fn(async () => {}),
  showNativeContextMenu: vi.fn(async () => {}),
}));

import { AlbumCard } from '@/components/library/AlbumCard';

function makeAlbum(id: string, title = `Album ${id}`): AlbumGroup {
  const track = makeTrack({
    path: `C:\\Music\\${id}\\01.flac`,
    album: title,
    artist: 'Artist',
    genre: 'Electronic',
    date: '2024',
    sampleRate: 44100,
    codec: 'FLAC',
    duration: 200,
  });
  return {
    id,
    title,
    artist: 'Artist',
    year: '2024',
    yearNum: 2024,
    genre: 'Electronic',
    coverTrackPath: track.path,
    coverTrackSubsong: track.subsong,
    tracks: [track],
    trackCount: 1,
    discCount: 1,
    totalDuration: 200,
    codecSummary: 'FLAC',
    maxSampleRate: 44100,
    bitDepth: 16,
    isLossless: true,
    isHiRes: false,
    isDsd: false,
    searchBlob: `${title} Artist Electronic`.toLowerCase(),
  };
}

describe('AlbumCard — hover intent debounce & scroll cancellation (PERF-05)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useArtworkMock.mockReset();
    useAmbientThumbUrlMock.mockReset();
    useArtworkMock.mockImplementation((path) => (path ? `blob:cover:${path}` : null));
    useAmbientThumbUrlMock.mockImplementation((src) =>
      src ? `data:image/webp;base64,thumb-${src}` : null,
    );
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ignores rapid mouse sweeps (< 80 ms) with 0 extra renders, 0 glow artwork fetches, 0 under-glow mounts, and 0 onHoverStart calls', () => {
    const album = makeAlbum('sweep-1');
    const onHoverStart = vi.fn();
    let renderCount = 0;

    const { container, unmount } = render(
      <Profiler
        id="album-card"
        onRender={() => {
          renderCount++;
        }}
      >
        <AlbumCard
          album={album}
          cardWidth={200}
          cacheVersion={0}
          isSelected={false}
          isCurrAlbum={false}
          isPlaying={false}
          pureArt={false}
          onSelect={vi.fn()}
          onHoverStart={onHoverStart}
        />
      </Profiler>,
    );

    const initialRenders = renderCount;
    expect(initialRenders).toBe(1);
    useArtworkMock.mockClear();
    useAmbientThumbUrlMock.mockClear();

    const card = container.querySelector<HTMLElement>('.album-card')!;
    act(() => {
      fireEvent.mouseEnter(card);
      vi.advanceTimersByTime(60);
      fireEvent.mouseLeave(card);
      vi.advanceTimersByTime(200);
    });

    expect(renderCount).toBe(initialRenders);
    expect(useArtworkMock.mock.calls.filter(([p]) => p !== undefined)).toHaveLength(0);
    expect(useAmbientThumbUrlMock.mock.calls.filter(([src]) => src != null)).toHaveLength(0);
    expect(container.querySelector('.album-card-under-glow')).toBeNull();
    expect(onHoverStart).not.toHaveBeenCalled();

    unmount();
  });

  it('activates under-glow and onHoverStart after sustained hover (>= 100 ms) without scroll', () => {
    const album = makeAlbum('sustain-1');
    const onHoverStart = vi.fn();

    const { container, unmount } = render(
      <AlbumCard
        album={album}
        cardWidth={200}
        cacheVersion={0}
        isSelected={false}
        isCurrAlbum={false}
        isPlaying={false}
        pureArt={false}
        onSelect={vi.fn()}
        onHoverStart={onHoverStart}
      />,
    );

    const card = container.querySelector<HTMLElement>('.album-card')!;
    act(() => {
      fireEvent.mouseEnter(card);
      vi.advanceTimersByTime(75);
    });

    // Still inside debounce window
    expect(container.querySelector('.album-card-under-glow')).toBeNull();
    expect(onHoverStart).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(30);
    });

    const glow = container.querySelector<HTMLImageElement>('.album-card-under-glow');
    expect(glow).not.toBeNull();
    expect(glow?.getAttribute('src')).toContain('data:image/webp;base64,thumb-');
    expect(onHoverStart).toHaveBeenCalledTimes(1);
    expect(onHoverStart).toHaveBeenCalledWith(album);

    // Leaving after activation clears glow cleanly
    act(() => {
      fireEvent.mouseLeave(card);
    });
    expect(container.querySelector('.album-card-under-glow')).toBeNull();

    unmount();
  });

  it('cancels pending hover intent on capture-phase scroll and pointerDown', () => {
    const album = makeAlbum('cancel-1');
    const onHoverStart = vi.fn();

    const { container, unmount } = render(
      <div className="scroll-parent">
        <AlbumCard
          album={album}
          cardWidth={200}
          cacheVersion={0}
          isSelected={false}
          isCurrAlbum={false}
          isPlaying={false}
          pureArt={false}
          onSelect={vi.fn()}
          onHoverStart={onHoverStart}
        />
      </div>,
    );

    const scroller = container.querySelector<HTMLDivElement>('.scroll-parent')!;
    const card = container.querySelector<HTMLElement>('.album-card')!;

    // 1. Scroll on nested container (non-bubbling, caught in capture phase)
    act(() => {
      fireEvent.mouseEnter(card);
      vi.advanceTimersByTime(40);
      scroller.dispatchEvent(new Event('scroll', { bubbles: false }));
      vi.advanceTimersByTime(200);
    });
    expect(container.querySelector('.album-card-under-glow')).toBeNull();
    expect(onHoverStart).not.toHaveBeenCalled();

    // 2. pointerDown cancels pending hover intent
    act(() => {
      fireEvent.mouseEnter(card);
      vi.advanceTimersByTime(40);
      fireEvent.pointerDown(card);
      vi.advanceTimersByTime(200);
    });
    expect(container.querySelector('.album-card-under-glow')).toBeNull();
    expect(onHoverStart).not.toHaveBeenCalled();

    unmount();
  });

  it('shares at most one capture-phase passive scroll listener across 3+ AlbumCard instances and cleans it up to 0', () => {
    let activeScrollListeners = 0;
    let maxScrollListeners = 0;
    const origAdd = document.addEventListener.bind(document);
    const origRemove = document.removeEventListener.bind(document);

    const addSpy = vi
      .spyOn(document, 'addEventListener')
      .mockImplementation(
        (
          type: string,
          listener: EventListenerOrEventListenerObject,
          options?: boolean | AddEventListenerOptions,
        ) => {
          if (type === 'scroll') {
            activeScrollListeners++;
            maxScrollListeners = Math.max(maxScrollListeners, activeScrollListeners);
            expect(options).toEqual({ capture: true, passive: true });
          }
          origAdd(type, listener, options);
        },
      );

    const removeSpy = vi
      .spyOn(document, 'removeEventListener')
      .mockImplementation(
        (
          type: string,
          listener: EventListenerOrEventListenerObject,
          options?: boolean | EventListenerOptions,
        ) => {
          if (type === 'scroll') {
            activeScrollListeners--;
          }
          origRemove(type, listener, options);
        },
      );

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const albums = [makeAlbum('s-1'), makeAlbum('s-2'), makeAlbum('s-3')];
    const onHoverStart = vi.fn();

    const { container, unmount } = render(
      <div>
        {albums.map((album) => (
          <AlbumCard
            key={album.id}
            album={album}
            cardWidth={200}
            cacheVersion={0}
            isSelected={false}
            isCurrAlbum={false}
            isPlaying={false}
            pureArt={false}
            onSelect={vi.fn()}
            onHoverStart={onHoverStart}
          />
        ))}
      </div>,
    );

    const cards = Array.from(container.querySelectorAll<HTMLElement>('.album-card'));
    expect(cards).toHaveLength(3);
    // Zero scroll listeners before any pending hover intent exists
    expect(activeScrollListeners).toBe(0);

    // Trigger mouseEnter on all 3 cards simultaneously
    act(() => {
      for (const card of cards) {
        fireEvent.mouseEnter(card);
      }
    });

    expect(maxScrollListeners).toBe(1);
    expect(activeScrollListeners).toBe(1);

    // Unmount all cards while timers are still pending
    unmount();
    expect(activeScrollListeners).toBe(0);

    // Advance past debounce window: no callbacks and no React warnings
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(onHoverStart).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(addSpy.mock.calls.filter(([t]) => t === 'scroll')).toHaveLength(1);
    expect(removeSpy.mock.calls.filter(([t]) => t === 'scroll')).toHaveLength(1);
  });
});
