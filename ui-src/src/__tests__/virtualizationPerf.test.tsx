// @vitest-environment happy-dom
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaylistInfo, PlaylistTrackPartial } from 'foo-webview-sdk';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import type { AlbumGroup } from '@/types/models';

const renderCounters = vi.hoisted(() => ({
  libraryHeroStageRenders: 0,
  librarySubbarRenders: 0,
  playlistHeroRenders: 0,
}));

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

// Plain unmemoized wrappers (NO useMemo / NO React.memo) so every real parent shell render is counted.
vi.mock('@/components/library/LibraryHeroStage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/library/LibraryHeroStage')>();
  function LibraryHeroStageSpy(props: React.ComponentProps<typeof actual.LibraryHeroStage>) {
    renderCounters.libraryHeroStageRenders++;
    return <actual.LibraryHeroStage {...props} />;
  }
  return { LibraryHeroStage: LibraryHeroStageSpy };
});

vi.mock('@/components/library/LibrarySubbar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/library/LibrarySubbar')>();
  function LibrarySubbarSpy(props: React.ComponentProps<typeof actual.LibrarySubbar>) {
    renderCounters.librarySubbarRenders++;
    return <actual.LibrarySubbar {...props} />;
  }
  return { LibrarySubbar: LibrarySubbarSpy };
});

vi.mock('@/components/playlists/PlaylistHero', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/playlists/PlaylistHero')>();
  function PlaylistHeroSpy(props: React.ComponentProps<typeof actual.PlaylistHero>) {
    renderCounters.playlistHeroRenders++;
    return <actual.PlaylistHero {...props} />;
  }
  return { PlaylistHero: PlaylistHeroSpy };
});

// NOTE: @tanstack/react-virtual is intentionally NOT mocked — all assertions run against the real virtualizer.
import { LibraryView } from '@/components/LibraryView';
import { PlaylistsView } from '@/components/PlaylistsView';
import { Sidebar } from '@/components/Sidebar';

function makeAlbums(count: number): AlbumGroup[] {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return Array.from({ length: count }, (_, i) => {
    const letter = letters[Math.floor((i / count) * letters.length)] ?? 'Z';
    const title = `${letter} Album ${String(i + 1).padStart(3, '0')}`;
    const artist = `Artist ${String(i + 1).padStart(3, '0')}`;
    const tr = makeTrack({
      path: `C:\\Music\\${title}\\01.flac`,
      title: `Track ${i + 1}`,
      album: title,
      artist,
      duration: 210,
      sampleRate: 44100,
    });
    return {
      id: `alb-${i + 1}`,
      title,
      artist,
      year: '2024',
      yearNum: 2024,
      genre: 'Jazz',
      coverTrackPath: tr.path,
      coverTrackSubsong: 0,
      tracks: [tr],
      trackCount: 1,
      discCount: 1,
      totalDuration: 210,
      codecSummary: 'FLAC',
      maxSampleRate: 44100,
      bitDepth: 16,
      isLossless: true,
      isHiRes: false,
      isDsd: false,
      searchBlob: `${title} ${artist}`.toLowerCase(),
    };
  });
}

function makePlaylist(overrides: Partial<PlaylistInfo> = {}): PlaylistInfo {
  return {
    index: 0,
    guid: 'pl-perf-0',
    name: 'Long Perf Playlist',
    trackCount: 60,
    isActive: true,
    isPlaying: false,
    isLocked: false,
    isAutoplaylist: false,
    ...overrides,
  };
}

function makePlaylistTracks(count: number): PlaylistTrackPartial[] {
  return Array.from({ length: count }, (_, i) => ({
    index: i,
    path: `C:\\Music\\PL\\${String(i + 1).padStart(3, '0')}.flac`,
    subsong: 0,
    title: `Track ${String(i + 1).padStart(3, '0')}`,
    artist: `Artist ${i + 1}`,
    album: `Album ${i + 1}`,
    duration: 200,
    codec: 'FLAC',
    sampleRate: 44100,
  }));
}

interface ControlledRoHandle {
  observed: Map<Element, Set<ResizeObserverCallback>>;
  triggerAll: () => void;
  triggerFor: (el: Element) => void;
  restore: () => void;
}

function installControlledResizeObserver(): ControlledRoHandle {
  const observed = new Map<Element, Set<ResizeObserverCallback>>();
  const OrigRO = globalThis.ResizeObserver;

  class ControlledResizeObserver {
    private cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
    }
    observe(target: Element) {
      let set = observed.get(target);
      if (!set) {
        set = new Set();
        observed.set(target, set);
      }
      set.add(this.cb);
    }
    unobserve(target: Element) {
      const set = observed.get(target);
      if (set) {
        set.delete(this.cb);
        if (set.size === 0) observed.delete(target);
      }
    }
    disconnect() {
      for (const [el, set] of observed.entries()) {
        set.delete(this.cb);
        if (set.size === 0) observed.delete(el);
      }
    }
  }

  vi.stubGlobal('ResizeObserver', ControlledResizeObserver);

  return {
    observed,
    triggerFor(el: Element) {
      const set = observed.get(el);
      if (!set) return;
      for (const cb of set) {
        cb([{ target: el } as ResizeObserverEntry], {} as ResizeObserver);
      }
    },
    triggerAll() {
      for (const [el, set] of Array.from(observed.entries())) {
        for (const cb of Array.from(set)) {
          cb([{ target: el } as ResizeObserverEntry], {} as ResizeObserver);
        }
      }
    },
    restore() {
      vi.stubGlobal('ResizeObserver', OrigRO);
    },
  };
}

function setElementBox(
  el: HTMLElement,
  dims: { width: number; height: number; scrollHeight?: number; scrollTop?: number },
): void {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: dims.width });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: dims.height });
  Object.defineProperty(el, 'offsetWidth', { configurable: true, value: dims.width });
  Object.defineProperty(el, 'offsetHeight', { configurable: true, value: dims.height });
  if (dims.scrollHeight !== undefined) {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: dims.scrollHeight });
  }
  if (dims.scrollTop !== undefined) {
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      writable: true,
      value: dims.scrollTop,
    });
  }
  el.getBoundingClientRect = () =>
    ({
      width: dims.width,
      height: dims.height,
      top: 0,
      left: 0,
      right: dims.width,
      bottom: dims.height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

function countOutsideViewport(
  rows: HTMLElement[],
  scrollTop: number,
  viewportHeight: number,
): number {
  let outside = 0;
  for (const row of rows) {
    const match = /translate3d\([^,]+,\s*(-?\d+(?:\.\d+)?)px/.exec(row.style.transform);
    const height = parseFloat(row.style.height) || 0;
    const top = match ? parseFloat(match[1]) : 0;
    const bottom = top + height;
    if (bottom <= scrollTop || top >= scrollTop + viewportHeight) {
      outside++;
    }
  }
  return outside;
}

async function flushRaf(): Promise<void> {
  await act(async () => {
    await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
    await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
  });
}

describe('Ola 0C — Virtualization isolation & overscan budgets (real @tanstack/react-virtual)', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    window.localStorage.clear();
    renderCounters.libraryHeroStageRenders = 0;
    renderCounters.librarySubbarRenders = 0;
    renderCounters.playlistHeroRenders = 0;
    Element.prototype.scrollTo = vi.fn(function (
      this: Element,
      arg?: ScrollToOptions | number,
      y?: number,
    ) {
      if (typeof arg === 'object' && arg !== null && typeof arg.top === 'number') {
        (this as HTMLElement).scrollTop = arg.top;
      } else if (typeof y === 'number') {
        (this as HTMLElement).scrollTop = y;
      }
    }) as typeof Element.prototype.scrollTo;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  describe('LibraryView (PERF-04)', () => {
    const baseLibraryProps = {
      recentAlbums: [],
      matchingTracks: [],
      searchQuery: '',
      activeFilter: null,
      onClearFilter: vi.fn(),
      sortMode: 'album-asc' as const,
      onSortModeChange: vi.fn(),
      coverSize: 216,
      onCoverSizeChange: vi.fn(),
      selectedAlbumId: null,
      playingAlbumKey: null,
      currentTrack: null,
      isPlaying: false,
      isReloading: false,
      libraryEnabled: true,
      cacheVersion: 0,
      onSelectAlbum: vi.fn(),
      onReloadLibrary: vi.fn(),
    };

    it('re-renders 0 times in LibraryView shell on scroll ticks while updating visible virtual rows', async () => {
      const ro = installControlledResizeObserver();
      try {
        const albums = makeAlbums(80);
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(960);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(560);
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(560);
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
          width: 960,
          height: 560,
          top: 0,
          left: 0,
          right: 960,
          bottom: 560,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect);

        const { container } = render(
          <LibraryView
            {...baseLibraryProps}
            albums={albums}
            totalTracks={albums.length}
            isLoading={false}
          />,
        );

        await flushRaf();
        const scroller = container.querySelector<HTMLDivElement>('.library-scroll');
        expect(scroller).not.toBeNull();

        const getVisibleTitles = () =>
          Array.from(container.querySelectorAll('.album-grid-row .album-card-title')).map(
            (el) => el.textContent,
          );

        const initialTitles = getVisibleTitles();
        expect(initialTitles.length).toBeGreaterThan(0);

        // Snapshot shell render counts after initial mount/measure settles
        const heroBeforeScroll = renderCounters.libraryHeroStageRenders;
        const subbarBeforeScroll = renderCounters.librarySubbarRenders;

        // Scroll deep into the list across multiple ticks
        for (const nextTop of [1200, 2200, 3200]) {
          act(() => {
            Object.defineProperty(scroller!, 'scrollTop', {
              configurable: true,
              writable: true,
              value: nextTop,
            });
            fireEvent.scroll(scroller!);
          });
        }
        await flushRaf();

        const scrolledTitles = getVisibleTitles();
        expect(scrolledTitles.length).toBeGreaterThan(0);
        expect(scrolledTitles).not.toEqual(initialTitles);

        // Outer shell MUST NOT re-render during virtualizer scroll ticks
        expect(renderCounters.libraryHeroStageRenders - heroBeforeScroll).toBe(0);
        expect(renderCounters.librarySubbarRenders - subbarBeforeScroll).toBe(0);
      } finally {
        ro.restore();
      }
    });

    it('attaches virtualizer cleanly on loading/empty -> populated transition, reacts to ResizeObserver, and preserves alpha jump navigation', async () => {
      const ro = installControlledResizeObserver();
      try {
        let mockWidth = 960;
        const clientWidthSpy = vi
          .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
          .mockImplementation(() => mockWidth);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(560);
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(560);
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
          () =>
            ({
              width: mockWidth,
              height: 560,
              top: 0,
              left: 0,
              right: mockWidth,
              bottom: 560,
              x: 0,
              y: 0,
              toJSON: () => ({}),
            }) as DOMRect,
        );

        const albums = makeAlbums(80);
        const { container, rerender } = render(
          <LibraryView {...baseLibraryProps} albums={[]} totalTracks={0} isLoading={true} />,
        );
        expect(container.querySelector('.library-scroll')).toBeNull();
        expect(container.querySelectorAll('.album-grid-row').length).toBe(0);

        // Transition loading/empty -> populated
        rerender(
          <LibraryView
            {...baseLibraryProps}
            albums={albums}
            totalTracks={albums.length}
            isLoading={false}
          />,
        );
        await flushRaf();

        const scroller = container.querySelector<HTMLDivElement>('.library-scroll');
        expect(scroller).not.toBeNull();
        expect(container.querySelectorAll('.album-grid-row').length).toBeGreaterThan(0);

        const initialCols =
          container.querySelector<HTMLDivElement>('.album-grid-row')?.style.gridTemplateColumns ??
          '';

        // Trigger ResizeObserver with wider viewport
        mockWidth = 1440;
        act(() => {
          ro.triggerAll();
        });
        await flushRaf();

        const resizedCols =
          container.querySelector<HTMLDivElement>('.album-grid-row')?.style.gridTemplateColumns ??
          '';
        expect(resizedCols).not.toBe(initialCols);

        // Alpha jump button imperatively scrolls to target row
        const scrollToSpy = vi.spyOn(Element.prototype, 'scrollTo');
        const jumpZ = screen.getByTitle('Jump to Z');
        fireEvent.click(jumpZ);
        expect(scrollToSpy).toHaveBeenCalled();

        clientWidthSpy.mockRestore();
      } finally {
        ro.restore();
      }
    });
  });

  describe('PlaylistsView (PERF-07)', () => {
    it('caps off-viewport rows to overscan <= 4, isolates PlaylistHero from scroll ticks, and attaches on empty -> populated + ResizeObserver', async () => {
      const ro = installControlledResizeObserver();
      try {
        const viewportHeight = 300;
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(960);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(viewportHeight);
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(viewportHeight);
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
          width: 960,
          height: viewportHeight,
          top: 0,
          left: 0,
          right: 960,
          bottom: viewportHeight,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect);

        const pl = makePlaylist({ trackCount: 60 });
        const tracks = makePlaylistTracks(60);

        // Start empty first to exercise empty -> populated transition
        let currentTracks: PlaylistTrackPartial[] = [];
        fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
        fbMock.playlist.getCount.mockImplementation(async () => ({
          success: true,
          count: currentTracks.length,
        }));
        fbMock.playlist.getTracks.mockImplementation(async () => ({
          success: true,
          tracks: currentTracks,
        }));

        const { container } = render(
          <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
        );

        await screen.findByText('This playlist is empty.');
        expect(container.querySelectorAll('.pl-track-row').length).toBe(0);

        // Populate playlist and notify via playlist event
        currentTracks = tracks;
        act(() => {
          fbMock.emit('playlist:itemsAdded', { playlist: 0, playlistGuid: pl.guid });
        });

        await waitFor(
          () => {
            expect(container.querySelectorAll('.pl-track-row').length).toBeGreaterThan(0);
          },
          { timeout: 2000 },
        );
        await flushRaf();

        const scroller = container.querySelector<HTMLDivElement>('.pl-scroll-host');
        expect(scroller).not.toBeNull();
        setElementBox(scroller!, {
          width: 960,
          height: viewportHeight,
          scrollHeight: 60 * 56,
          scrollTop: 0,
        });

        // Trigger ResizeObserver so virtualizer re-measures with bounded viewport
        act(() => {
          ro.triggerAll();
        });
        await flushRaf();
        // Let post-population async effects (artwork / encodings / ambient thumb) settle before measuring scroll ticks
        await act(async () => {
          await new Promise((r) => setTimeout(r, 40));
        });
        await flushRaf();

        const heroBeforeScroll = renderCounters.playlistHeroRenders;

        // Scroll across multiple ticks ending in the middle so BOTH leading and trailing overscan rows are mounted
        const scrollTop = 1680; // row 30
        for (const nextTop of [900, 1300, scrollTop]) {
          act(() => {
            Object.defineProperty(scroller!, 'scrollTop', {
              configurable: true,
              writable: true,
              value: nextTop,
            });
            fireEvent.scroll(scroller!);
          });
        }
        await flushRaf();

        const rowWrappers = Array.from(
          container.querySelectorAll<HTMLDivElement>('.pl-tracklist-canvas > div'),
        );
        const outsideCount = countOutsideViewport(rowWrappers, scrollTop, viewportHeight);

        // With estimateSize=56, viewport=300 (~6 visible rows):
        // overscan=10 mounts ~20 off-viewport rows; overscan=4 mounts <= 8 off-viewport rows (>= 60% reduction)
        expect(outsideCount).toBeLessThanOrEqual(8);
        expect(rowWrappers.length).toBeLessThanOrEqual(15);

        // PlaylistHero MUST register 0 additional renders during tracklist scroll
        expect(renderCounters.playlistHeroRenders - heroBeforeScroll).toBe(0);
      } finally {
        ro.restore();
      }
    });
  });

  describe('Sidebar (PERF-07)', () => {
    it('caps off-viewport rows to overscan <= 3 and attaches cleanly on empty -> populated transition', async () => {
      const ro = installControlledResizeObserver();
      try {
        const viewportHeight = 240;
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(260);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(viewportHeight);
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(viewportHeight);
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
          width: 260,
          height: viewportHeight,
          top: 0,
          left: 0,
          right: 260,
          bottom: viewportHeight,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect);

        const onSelectAlbum = vi.fn();
        const searchInputRef = React.createRef<HTMLInputElement | null>();
        const albums = makeAlbums(40);

        const baseSidebarProps = {
          isOpen: true,
          activeTab: 'library' as const,
          onTabChange: vi.fn(),
          onToggleSidebar: vi.fn(),
          mode: 'albums' as const,
          onModeChange: vi.fn(),
          selectedAlbumId: null,
          activeFilter: null,
          playingAlbumKey: null,
          playingArtistKey: null,
          isPlayingNow: false,
          cacheVersion: 0,
          searchQuery: '',
          onSearchChange: vi.fn(),
          searchInputRef,
          searchOpenRequest: false,
          onConsumeSearchOpenRequest: vi.fn(),
          onSelectAll: vi.fn(),
          onSelectAlbum,
          onSelectFilter: vi.fn(),
        };

        // Start empty
        const { container, rerender } = render(
          <Sidebar {...baseSidebarProps} rawAlbums={[]} albums={[]} />,
        );
        expect(container.querySelectorAll('.sidebar-item').length).toBe(0);

        // Transition empty -> populated
        rerender(<Sidebar {...baseSidebarProps} rawAlbums={albums} albums={albums} />);
        await flushRaf();

        const scroller = container.querySelector<HTMLDivElement>('.sidebar-list');
        expect(scroller).not.toBeNull();
        setElementBox(scroller!, {
          width: 260,
          height: viewportHeight,
          scrollHeight: 40 * 48,
          scrollTop: 0,
        });

        // Scroll to the middle (row 20 -> 960px) so both sides have overscan
        const scrollTop = 960;
        act(() => {
          Object.defineProperty(scroller!, 'scrollTop', {
            configurable: true,
            writable: true,
            value: scrollTop,
          });
          fireEvent.scroll(scroller!);
        });
        await flushRaf();

        const rowWrappers = Array.from(
          container.querySelectorAll<HTMLDivElement>('.sidebar-list > div > div'),
        );
        const outsideCount = countOutsideViewport(rowWrappers, scrollTop, viewportHeight);

        // With rowHeight=48, viewport=240 (5 visible rows):
        // overscan=6 mounts ~12 off-viewport rows; overscan=3 mounts <= 6 off-viewport rows (50% reduction)
        expect(outsideCount).toBeLessThanOrEqual(6);
        expect(rowWrappers.length).toBeLessThanOrEqual(12);

        // Interaction preserved: clicking a visible album row selects it
        const firstVisible = container.querySelector<HTMLDivElement>('.sidebar-item');
        expect(firstVisible).not.toBeNull();
        fireEvent.click(firstVisible!);
        expect(onSelectAlbum).toHaveBeenCalledTimes(1);
      } finally {
        ro.restore();
      }
    });
  });
});
