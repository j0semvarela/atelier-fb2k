// @vitest-environment happy-dom
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeAlbum, makeTrack } from '@/__tests__/helpers/testFixtures';
import type { DynamicPalette } from '@/types/models';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

const {
  useArtworkMock,
  useAmbientThumbUrlMock,
  extractPaletteFromUrlMock,
  getCachedPaletteForPathMock,
  retainUrlMock,
  releaseUrlMock,
  clearPaletteCacheCalls,
} = vi.hoisted(() => ({
  useArtworkMock: vi.fn<(path: string | undefined, cacheVersion?: number) => string | null>(),
  useAmbientThumbUrlMock: vi.fn<(src: string | null | undefined) => string | null>(),
  extractPaletteFromUrlMock:
    vi.fn<(imageUrl: string, persistPath?: string) => Promise<DynamicPalette>>(),
  getCachedPaletteForPathMock: vi.fn<(path: string | undefined) => DynamicPalette | null>(),
  retainUrlMock: vi.fn<(url: string | null | undefined) => () => void>(),
  releaseUrlMock: vi.fn<(url: string) => void>(),
  clearPaletteCacheCalls: { count: 0 },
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

vi.mock('@/services/artworkCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/artworkCache')>();
  return {
    ...actual,
    artworkCache: Object.assign(
      Object.create(Object.getPrototypeOf(actual.artworkCache)),
      actual.artworkCache,
      {
        retainUrl: (url: string | null | undefined) => retainUrlMock(url),
      },
    ),
  };
});

vi.mock('@/utils/colorExtract', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/colorExtract')>();
  return {
    ...actual,
    getCachedPaletteForPath: (path: string | undefined) => getCachedPaletteForPathMock(path),
    extractPaletteFromUrl: (imageUrl: string, persistPath?: string) =>
      extractPaletteFromUrlMock(imageUrl, persistPath),
  };
});

import { LibraryHeroStage } from '@/components/library/LibraryHeroStage';
import { LibraryView } from '@/components/LibraryView';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';

function makePalette(hex: string, rgb: string): DynamicPalette {
  return {
    ...DEFAULT_PALETTE,
    accent: hex,
    accentBright: hex,
    accentRgb: rgb,
    canvasTop: hex,
    canvasMid: hex,
    canvasBottom: '#0d0d10',
    glow1: `rgba(${rgb}, 0.28)`,
    glow2: `rgba(${rgb}, 0.20)`,
    glow3: `rgba(${rgb}, 0.14)`,
  };
}

function installControlledResizeObserver() {
  const observers = new Set<{
    cb: ResizeObserverCallback;
    targets: Set<Element>;
    disconnected: boolean;
  }>();

  class MockResizeObserver {
    entry: { cb: ResizeObserverCallback; targets: Set<Element>; disconnected: boolean };
    constructor(cb: ResizeObserverCallback) {
      this.entry = { cb, targets: new Set(), disconnected: false };
      observers.add(this.entry);
    }
    observe(target: Element) {
      this.entry.targets.add(target);
    }
    unobserve(target: Element) {
      this.entry.targets.delete(target);
    }
    disconnect() {
      this.entry.disconnected = true;
      this.entry.targets.clear();
    }
  }

  vi.stubGlobal('ResizeObserver', MockResizeObserver);

  return {
    observers,
    activeCount: () => Array.from(observers).filter((o) => !o.disconnected).length,
    triggerAll: () => {
      for (const o of observers) {
        if (!o.disconnected) {
          o.cb([] as ResizeObserverEntry[], {} as ResizeObserver);
        }
      }
    },
  };
}

function defineHorizontalGeometry(
  el: HTMLElement,
  opts: { scrollWidth: number; clientWidth: number; scrollLeft?: number },
) {
  let sWidth = opts.scrollWidth;
  let cWidth = opts.clientWidth;
  let sLeft = opts.scrollLeft ?? 0;
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => sWidth });
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => cWidth });
  Object.defineProperty(el, 'scrollLeft', {
    configurable: true,
    get: () => sLeft,
    set: (v: number) => {
      sLeft = v;
    },
  });
  return {
    setScrollWidth: (v: number) => {
      sWidth = v;
    },
    setClientWidth: (v: number) => {
      cWidth = v;
    },
    setScrollLeft: (v: number) => {
      sLeft = v;
    },
  };
}

describe('LibraryHeroStage — scoped Hero chromatic backdrop & imperative rail fade', () => {
  let activeUrlRetentions = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    resetMockFbSdk(fbMock);
    activeUrlRetentions = 0;
    clearPaletteCacheCalls.count = 0;
    useArtworkMock.mockReset();
    useAmbientThumbUrlMock.mockReset();
    extractPaletteFromUrlMock.mockReset();
    getCachedPaletteForPathMock.mockReset();
    retainUrlMock.mockReset();
    releaseUrlMock.mockReset();

    useArtworkMock.mockImplementation((path) => (path ? `blob:cover:${path}` : null));
    useAmbientThumbUrlMock.mockImplementation((src) =>
      src ? 'data:image/webp;base64,hero-thumb' : null,
    );
    extractPaletteFromUrlMock.mockResolvedValue(DEFAULT_PALETTE);
    getCachedPaletteForPathMock.mockReturnValue(null);
    retainUrlMock.mockImplementation((url) => {
      if (!url) return () => {};
      activeUrlRetentions++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        activeUrlRetentions--;
        releaseUrlMock(url);
      };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('scopes chromatic backdrop to Hero + Recently Added, emits 0 blob: URLs, crossfades active over outgoing, drops stale A->B resolves, and leaks 0 timers/retentions on unmount', async () => {
    const defA = createDeferred<DynamicPalette>();
    const defB = createDeferred<DynamicPalette>();

    extractPaletteFromUrlMock.mockImplementation((url) => {
      if (url.includes('album-a')) return defA.promise;
      if (url.includes('album-b')) return defB.promise;
      return Promise.resolve(DEFAULT_PALETTE);
    });

    const albumA = makeAlbum({
      id: 'hero-a',
      title: 'Album A',
      artist: 'Artist A',
      tracks: [
        makeTrack({ path: 'C:\\Music\\album-a\\01.flac', album: 'Album A', artist: 'Artist A' }),
      ],
    });
    const albumB = makeAlbum({
      id: 'hero-b',
      title: 'Album B',
      artist: 'Artist B',
      tracks: [
        makeTrack({ path: 'C:\\Music\\album-b\\01.flac', album: 'Album B', artist: 'Artist B' }),
      ],
    });
    const recent = [
      albumA,
      albumB,
      makeAlbum({
        id: 'r-3',
        title: 'R3',
        tracks: [makeTrack({ path: 'C:\\Music\\r3\\01.flac', album: 'R3' })],
      }),
      makeAlbum({
        id: 'r-4',
        title: 'R4',
        tracks: [makeTrack({ path: 'C:\\Music\\r4\\01.flac', album: 'R4' })],
      }),
    ];

    const baseProps = {
      isHeroPlaying: false,
      canShuffleHero: true,
      recentAlbums: recent,
      showRecentShelf: true,
      cardWidth: 200,
      cacheVersion: 0,
      selectedAlbumId: null,
      playingAlbumKey: null,
      isPlaying: false,
      pureArt: false,
      onSelectAlbum: vi.fn(),
      onShuffleHeroPick: vi.fn(),
      onCardHoverStart: vi.fn(),
      onRailMouseLeave: vi.fn(),
    };

    const { container, rerender, unmount } = render(
      <LibraryHeroStage {...baseProps} heroAlbum={albumA} />,
    );

    // Scoped shell wraps BOTH Hero and Recently Added
    const shell = container.querySelector<HTMLElement>('.lib-hero-stage-shell');
    expect(shell).not.toBeNull();
    expect(shell!.querySelector('.lib-hero-stage')).not.toBeNull();
    expect(shell!.querySelector('.lib-recent-shelf')).not.toBeNull();

    // Ola 1C: shifted halo copy behind Hero artwork is removed
    expect(shell!.querySelector('.lib-hero-art-glow')).toBeNull();

    // Dual persistent gradient layers with 0 blob: URLs in backdrop
    const backdrop = shell!.querySelector<HTMLElement>('.lib-hero-backdrop');
    expect(backdrop).not.toBeNull();
    expect(backdrop!.querySelectorAll('img').length).toBe(0);
    const layers = Array.from(backdrop!.querySelectorAll<HTMLElement>('.lib-hero-backdrop-layer'));
    expect(layers).toHaveLength(2);
    for (const img of backdrop!.querySelectorAll('img')) {
      expect((img.getAttribute('src') ?? '').startsWith('blob:')).toBe(false);
    }

    // Switch Hero A -> B while A is still unresolved
    rerender(<LibraryHeroStage {...baseProps} heroAlbum={albumB} />);

    // Resolve B FIRST
    const palB = makePalette('#2255aa', '34, 85, 170');
    await act(async () => {
      defB.resolve(palB);
      await Promise.resolve();
    });

    const activeAfterB = layers.find((l) => l.dataset.phase === 'active');
    expect(activeAfterB).toBeDefined();
    expect(activeAfterB!.dataset.key).toContain('album-b');

    // Now resolve stale A AFTER B — MUST be discarded!
    const palA = makePalette('#cc3322', '204, 51, 34');
    await act(async () => {
      defA.resolve(palA);
      await Promise.resolve();
    });

    const activeAfterStaleA = layers.find((l) => l.dataset.phase === 'active');
    expect(activeAfterStaleA).toBeDefined();
    expect(activeAfterStaleA!.dataset.key).toContain('album-b');

    // Transition to C (cached) to verify outgoing -> active crossfade + >= 660ms cleanup timer
    const albumC = makeAlbum({
      id: 'hero-c',
      title: 'Album C',
      artist: 'Artist C',
      tracks: [
        makeTrack({ path: 'C:\\Music\\album-c\\01.flac', album: 'Album C', artist: 'Artist C' }),
      ],
    });
    const palC = makePalette('#22aa55', '34, 170, 85');
    getCachedPaletteForPathMock.mockImplementation((key) =>
      key && key.includes('album-c') ? palC : null,
    );

    rerender(<LibraryHeroStage {...baseProps} heroAlbum={albumC} />);
    const outgoingLayer = layers.find((l) => l.dataset.phase === 'outgoing');
    const activeLayer = layers.find((l) => l.dataset.phase === 'active');
    expect(outgoingLayer).toBeDefined();
    expect(activeLayer).toBeDefined();
    expect(outgoingLayer!.dataset.key).toContain('album-b');
    expect(activeLayer!.dataset.key).toContain('album-c');

    // Before 660ms outgoing stays opaque (not idle)
    act(() => {
      vi.advanceTimersByTime(650);
    });
    expect(outgoingLayer!.dataset.phase).toBe('outgoing');

    // After 680ms (>= 660ms cleanup timer) outgoing returns to idle
    act(() => {
      vi.advanceTimersByTime(30);
    });
    expect(outgoingLayer!.dataset.phase).toBe('idle');

    // Unmount leaves 0 pending timers and 0 leaked artwork URL retentions
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(activeUrlRetentions).toBe(0);
  });

  it('keeps Hero backdrop unchanged on AlbumCard hover in LibraryView and omits LibrarySpotlightWash', () => {
    vi.useRealTimers();
    const albums = Array.from({ length: 6 }, (_, i) =>
      makeAlbum({
        id: `lv-${i}`,
        title: `LV Album ${i}`,
        artist: `LV Artist ${i}`,
        tracks: [
          makeTrack({
            path: `C:\\Music\\LV\\${i}.flac`,
            album: `LV Album ${i}`,
            artist: `LV Artist ${i}`,
          }),
        ],
      }),
    );

    const { container } = render(
      <LibraryView
        albums={albums}
        recentAlbums={albums.slice(0, 4)}
        totalTracks={6}
        matchingTracks={[]}
        searchQuery=""
        activeFilter={null}
        onClearFilter={vi.fn()}
        sortMode="album-asc"
        onSortModeChange={vi.fn()}
        coverSize={200}
        onCoverSizeChange={vi.fn()}
        selectedAlbumId={null}
        playingAlbumKey={albums[0].id}
        currentTrack={albums[0].tracks[0]}
        isPlaying={true}
        isLoading={false}
        isReloading={false}
        libraryEnabled={true}
        cacheVersion={0}
        onSelectAlbum={vi.fn()}
        onReloadLibrary={vi.fn()}
      />,
    );

    expect(container.querySelector('.library-spotlight-wash')).toBeNull();
    const backdrop = container.querySelector<HTMLElement>('.lib-hero-backdrop');
    expect(backdrop).not.toBeNull();
    const beforeHtml = backdrop!.innerHTML;

    const card = container.querySelector<HTMLElement>('.lib-recent-rail .album-card');
    expect(card).not.toBeNull();
    fireEvent.mouseEnter(card!);

    expect(backdrop!.innerHTML).toBe(beforeHtml);
    expect(container.querySelector('.library-spotlight-wash')).toBeNull();
  });

  it('updates data-fade-left and data-fade-right imperatively on .lib-recent-rail with 0 re-renders on scroll/resize while keeping < > outside the masked rail', () => {
    const ro = installControlledResizeObserver();
    let renderCount = 0;

    const albums = Array.from({ length: 5 }, (_, i) =>
      makeAlbum({
        id: `rail-${i}`,
        title: `Rail Album ${i}`,
        artist: `Rail Artist ${i}`,
        tracks: [
          makeTrack({
            path: `C:\\Music\\Rail\\${i}.flac`,
            album: `Rail Album ${i}`,
            artist: `Rail Artist ${i}`,
          }),
        ],
      }),
    );

    const { container, getByRole, unmount } = render(
      <React.Profiler
        id="hero-rail"
        onRender={() => {
          renderCount++;
        }}
      >
        <LibraryHeroStage
          heroAlbum={albums[0]}
          isHeroPlaying={false}
          canShuffleHero
          recentAlbums={albums}
          showRecentShelf
          cardWidth={200}
          cacheVersion={0}
          selectedAlbumId={null}
          playingAlbumKey={null}
          isPlaying={false}
          pureArt={false}
          onSelectAlbum={vi.fn()}
          onShuffleHeroPick={vi.fn()}
          onCardHoverStart={vi.fn()}
          onRailMouseLeave={vi.fn()}
        />
      </React.Profiler>,
    );

    const rail = container.querySelector<HTMLDivElement>('.lib-recent-rail')!;
    const leftArrow = getByRole('button', { name: 'Scroll Recently Added left' });
    const rightArrow = getByRole('button', { name: 'Scroll Recently Added right' });
    const scrollBySpy = vi.fn();
    rail.scrollBy = scrollBySpy;
    const geo = defineHorizontalGeometry(rail, {
      scrollWidth: 600,
      clientWidth: 600,
      scrollLeft: 0,
    });

    // < > buttons must NEVER be wrapped inside the masked .lib-recent-rail container
    expect(rail.contains(leftArrow)).toBe(false);
    expect(rail.contains(rightArrow)).toBe(false);

    // No fade attributes at mount or without overflow (and legacy single data-fade stays absent)
    act(() => {
      ro.triggerAll();
    });
    expect(rail.hasAttribute('data-fade')).toBe(false);
    expect(rail.hasAttribute('data-fade-left')).toBe(false);
    expect(rail.hasAttribute('data-fade-right')).toBe(false);

    // Overflow at start via ResizeObserver (no manual scroll) => right edge only
    geo.setScrollWidth(1200);
    act(() => {
      ro.triggerAll();
    });
    expect(rail.hasAttribute('data-fade')).toBe(false);
    expect(rail.hasAttribute('data-fade-left')).toBe(false);
    expect(rail.getAttribute('data-fade-right')).toBe('true');

    const rendersBeforeScroll = renderCount;

    // Middle => both edges fade symmetrically
    geo.setScrollLeft(200);
    act(() => {
      fireEvent.scroll(rail);
      vi.advanceTimersToNextFrame();
    });
    expect(rail.getAttribute('data-fade-left')).toBe('true');
    expect(rail.getAttribute('data-fade-right')).toBe('true');

    // End => left edge only
    geo.setScrollLeft(600);
    act(() => {
      fireEvent.scroll(rail);
      vi.advanceTimersToNextFrame();
    });
    expect(rail.getAttribute('data-fade-left')).toBe('true');
    expect(rail.hasAttribute('data-fade-right')).toBe(false);

    // Widening back so content fits (via ResizeObserver, without scroll) => clears both edges
    geo.setClientWidth(1200);
    geo.setScrollLeft(0);
    act(() => {
      ro.triggerAll();
    });
    expect(rail.hasAttribute('data-fade-left')).toBe(false);
    expect(rail.hasAttribute('data-fade-right')).toBe(false);

    // 0 additional React renders during horizontal scroll and resize ticks
    expect(renderCount - rendersBeforeScroll).toBe(0);

    // Scroll arrows remain intact and scroll the rail
    fireEvent.click(rightArrow);
    expect(scrollBySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ left: expect.any(Number) }),
    );
    expect(scrollBySpy.mock.calls.at(-1)?.[0].left).toBeGreaterThan(0);

    fireEvent.click(leftArrow);
    expect(scrollBySpy.mock.calls.at(-1)?.[0].left).toBeLessThan(0);

    unmount();
    expect(ro.activeCount()).toBe(0);
  });

  it('isolates palette cache keys across CUE subsongs sharing the same coverTrackPath', async () => {
    const cuePath = 'C:\\Music\\Shared.cue';
    const palSub1 = makePalette('#aa4422', '170, 68, 34');
    const palSub2 = makePalette('#2288aa', '34, 136, 170');

    getCachedPaletteForPathMock.mockImplementation((key) => {
      if (key === `${cuePath}|subsong:1`) return palSub1;
      if (key === `${cuePath}|subsong:2`) return palSub2;
      return null;
    });

    const sub1Album = makeAlbum({
      id: 'cue-1',
      title: 'Disc 1',
      coverTrackPath: cuePath,
      coverTrackSubsong: 1,
      tracks: [makeTrack({ path: cuePath, subsong: 1, album: 'Disc 1' })],
    });
    const sub2Album = makeAlbum({
      id: 'cue-2',
      title: 'Disc 2',
      coverTrackPath: cuePath,
      coverTrackSubsong: 2,
      tracks: [makeTrack({ path: cuePath, subsong: 2, album: 'Disc 2' })],
    });

    const props = {
      isHeroPlaying: false,
      canShuffleHero: false,
      recentAlbums: [],
      showRecentShelf: false,
      cardWidth: 200,
      cacheVersion: 0,
      selectedAlbumId: null,
      playingAlbumKey: null,
      isPlaying: false,
      pureArt: false,
      onSelectAlbum: vi.fn(),
      onShuffleHeroPick: vi.fn(),
    };

    const { container, rerender, unmount } = render(
      <LibraryHeroStage {...props} heroAlbum={sub1Album} />,
    );

    const layers = Array.from(container.querySelectorAll<HTMLElement>('.lib-hero-backdrop-layer'));
    const active1 = layers.find((l) => l.dataset.phase === 'active')!;
    expect(active1.dataset.key).toContain('|subsong:1');
    expect(active1.style.backgroundImage).toContain('170, 68, 34');

    rerender(<LibraryHeroStage {...props} heroAlbum={sub2Album} />);
    const active2 = layers.find((l) => l.dataset.phase === 'active')!;
    expect(active2.dataset.key).toContain('|subsong:2');
    expect(active2.style.backgroundImage).toContain('34, 136, 170');

    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(activeUrlRetentions).toBe(0);
  });

  it('[AUD-028] coalesces rapid rail scroll events into one rAF and cancels pending rAF on resize and unmount', () => {
    const ro = installControlledResizeObserver();
    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafQueue.delete(id);
    });

    const albums = Array.from({ length: 6 }, (_, i) =>
      makeAlbum({
        id: `raf-alb-${i}`,
        title: `Album ${i}`,
        artist: `Artist ${i}`,
        coverTrackPath: `C:\\Music\\Raf\\${i}.flac`,
      }),
    );

    const { container, unmount } = render(
      <LibraryHeroStage
        heroAlbum={albums[0]}
        isHeroPlaying={false}
        canShuffleHero
        recentAlbums={albums}
        showRecentShelf
        cardWidth={180}
        cacheVersion={0}
        selectedAlbumId={null}
        playingAlbumKey={null}
        isPlaying={false}
        pureArt={false}
        onSelectAlbum={vi.fn()}
        onShuffleHeroPick={vi.fn()}
      />,
    );

    const rail = container.querySelector<HTMLDivElement>('.lib-recent-rail')!;
    const geo = defineHorizontalGeometry(rail, {
      scrollWidth: 1200,
      clientWidth: 600,
      scrollLeft: 0,
    });

    act(() => {
      ro.triggerAll();
    });
    expect(rail.hasAttribute('data-fade-left')).toBe(false);
    expect(rail.getAttribute('data-fade-right')).toBe('true');

    // 3 rapid scroll events in the same frame must schedule only 1 rAF and apply the latest scrollLeft
    rafSpy.mockClear();
    geo.setScrollLeft(80);
    fireEvent.scroll(rail);
    geo.setScrollLeft(240);
    fireEvent.scroll(rail);
    geo.setScrollLeft(600);
    fireEvent.scroll(rail);

    expect(rafSpy).toHaveBeenCalledTimes(1);
    expect(rail.hasAttribute('data-fade-left')).toBe(false);
    expect(rail.getAttribute('data-fade-right')).toBe('true');

    const [pendingId, pendingCb] = Array.from(rafQueue.entries())[0];
    rafQueue.delete(pendingId);
    act(() => {
      pendingCb(16);
    });
    expect(rail.getAttribute('data-fade-left')).toBe('true');
    expect(rail.hasAttribute('data-fade-right')).toBe(false);

    // ResizeObserver direct sync must cancel any pending scroll rAF before measuring
    cancelSpy.mockClear();
    geo.setScrollLeft(200);
    fireEvent.scroll(rail);
    expect(rafQueue.size).toBe(1);
    const resizePendingId = Array.from(rafQueue.keys())[0];

    act(() => {
      ro.triggerAll();
    });
    expect(cancelSpy).toHaveBeenCalledWith(resizePendingId);
    expect(rafQueue.size).toBe(0);
    expect(rail.getAttribute('data-fade-left')).toBe('true');
    expect(rail.getAttribute('data-fade-right')).toBe('true');

    // Unmount with a pending rAF must invoke cancelAnimationFrame and leave 0 writes pending
    cancelSpy.mockClear();
    geo.setScrollLeft(0);
    fireEvent.scroll(rail);
    expect(rafQueue.size).toBe(1);
    const unmountPendingId = Array.from(rafQueue.keys())[0];

    unmount();
    expect(cancelSpy).toHaveBeenCalledWith(unmountPendingId);
    expect(rafQueue.size).toBe(0);
    expect(rail.getAttribute('data-fade-left')).toBe('true');

    rafSpy.mockRestore();
    cancelSpy.mockRestore();
  });
});
