// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { useRef, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';

const { ambientThumbUrlOverride, artworkOverride, waveformOverride, showRatingsOverride } =
  vi.hoisted(() => ({
    ambientThumbUrlOverride: vi.fn<(src: string | null | undefined) => string | null>(),
    artworkOverride: vi.fn<(path: string | undefined, cacheVersion?: number) => string | null>(),
    waveformOverride: vi.fn<(path: string | undefined, subsong?: number) => number[] | null>(),
    showRatingsOverride: vi.fn<() => boolean>(() => true),
  }));

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

vi.mock('@/utils/ambientThumb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/ambientThumb')>();
  return {
    ...actual,
    useAmbientThumbUrl: (src: string | null | undefined) => {
      const actualVal = actual.useAmbientThumbUrl(src);
      return ambientThumbUrlOverride.getMockImplementation()
        ? ambientThumbUrlOverride(src)
        : actualVal;
    },
  };
});

vi.mock('@/hooks/useArtwork', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useArtwork')>();
  return {
    ...actual,
    useArtwork: (p: string | undefined, v?: number) => {
      const actualVal = actual.useArtwork(p, v);
      return artworkOverride.getMockImplementation() ? artworkOverride(p, v) : actualVal;
    },
  };
});

vi.mock('@/services/waveformCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/waveformCache')>();
  return {
    ...actual,
    getCachedWaveform: (p: string | undefined, s?: number) =>
      waveformOverride.getMockImplementation()
        ? waveformOverride(p, s)
        : actual.getCachedWaveform(p, s),
    loadTrackWaveform: (p: string, s?: number, sig?: AbortSignal) =>
      waveformOverride.getMockImplementation()
        ? Promise.resolve(waveformOverride(p, s))
        : actual.loadTrackWaveform(p, s, sig),
  };
});

vi.mock('@/services/uiPrefs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/uiPrefs')>();
  return {
    ...actual,
    useShowRatings: () => showRatingsOverride(),
  };
});

import type { PlaylistInfo, PlaylistTrackPartial, QueueItem } from 'foo-webview-sdk';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import type { AlbumGroup, PlaybackSnapshot, Track } from '@/types/models';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';
import { artworkCache } from '@/services/artworkCache';
import { clearAlbumExtraMetaCache } from '@/services/fbActions';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { playbackClock } from '@/services/playbackClock';
import {
  getVolumeSnapshot,
  isUnityVolume,
  stepVolume,
  syncVolumeState,
} from '@/services/volumeStore';
import { PlaylistsView } from '@/components/PlaylistsView';
import { MetadataModal } from '@/components/MetadataModal';
import { ArtworkLightbox } from '@/components/ArtworkLightbox';
import { NowPlayingView } from '@/components/NowPlayingView';
import { PlayerBar } from '@/components/PlayerBar';
import { SettingsModal } from '@/components/SettingsModal';
import { AlbumDetailPanel } from '@/components/AlbumDetailPanel';
import { NowPlayingSidePanel } from '@/components/now-playing/NowPlayingSidePanel';
import { SyncedLyricsPanel } from '@/components/SyncedLyricsPanel';
import { PlaybackScrubber } from '@/components/PlaybackScrubber';
import { ThinSlider } from '@/components/ThinSlider';
import { AlbumShowcaseCarousel } from '@/components/AlbumShowcaseCarousel';
import { ModalShell } from '@/components/ModalShell';
import { Sidebar } from '@/components/Sidebar';
import { MiniPlayerView } from '@/components/MiniPlayerView';
import { Titlebar } from '@/components/Titlebar';
import { AlbumCard } from '@/components/library/AlbumCard';
import { LibraryHeroStage } from '@/components/library/LibraryHeroStage';
import { LibraryView } from '@/components/LibraryView';
import { App } from '@/App';
import { PlaylistHero } from '@/components/playlists/PlaylistHero';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { trackKey } from '@/utils/format';
import { setScrubberMode } from '@/services/scrubberPrefs';
import { clearWaveformCache } from '@/services/waveformCache';

const readStyleSheet = (name: string): string =>
  readFileSync(path.resolve(__dirname, '../styles', name), 'utf8');

function normalizeCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCssRuleBody(css: string, selector: string, mediaQuery?: string): string {
  const normalized = normalizeCss(css);
  const scope = (() => {
    if (!mediaQuery) return normalized;
    const normMedia = normalizeCss(mediaQuery);
    const idx = normalized.indexOf(normMedia);
    expect(idx, `Expected ${normMedia} block`).toBeGreaterThanOrEqual(0);
    const open = normalized.indexOf('{', idx + normMedia.length);
    expect(open, `Expected opening brace for ${normMedia}`).toBeGreaterThanOrEqual(0);
    let depth = 1;
    let cursor = open + 1;
    while (cursor < normalized.length && depth > 0) {
      if (normalized[cursor] === '{') depth++;
      else if (normalized[cursor] === '}') depth--;
      cursor++;
    }
    expect(depth, `Unbalanced braces in ${normMedia}`).toBe(0);
    return normalized.slice(open + 1, cursor - 1).trim();
  })();

  const normSel = normalizeCss(selector);
  let start = 0;
  while (start < scope.length) {
    const idx = scope.indexOf(normSel, start);
    if (idx === -1) break;
    const before = idx === 0 ? '' : scope[idx - 1];
    const afterIdx = idx + normSel.length;
    const rest = scope.slice(afterIdx).trimStart();
    if (
      (before === '' || before === '}' || before === ' ' || before === ';') &&
      rest.startsWith('{')
    ) {
      const open = scope.indexOf('{', afterIdx);
      const close = scope.indexOf('}', open + 1);
      if (open !== -1 && close !== -1) {
        return scope.slice(open + 1, close).trim();
      }
    }
    start = idx + 1;
  }
  throw new Error(
    `Expected CSS rule for "${selector}"${mediaQuery ? ` inside ${mediaQuery}` : ''}`,
  );
}

function getCssDeclaration(body: string, property: string): string | null {
  const propPrefix = `${property.toLowerCase()}:`;
  const parts = body.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    const colon = trimmed.indexOf(':');
    if (colon === -1) continue;
    const name = trimmed.slice(0, colon).trim().toLowerCase();
    if (`${name}:` === propPrefix) {
      return trimmed.slice(colon + 1).trim();
    }
  }
  return null;
}

function makePlaylist(overrides: Partial<PlaylistInfo> = {}): PlaylistInfo {
  return {
    index: 0,
    guid: 'pl-guid-0',
    name: 'Jazz Essentials',
    trackCount: 2,
    isActive: true,
    isPlaying: false,
    isLocked: false,
    isAutoplaylist: false,
    ...overrides,
  };
}

function makePlaylistTrack(overrides: Partial<PlaylistTrackPartial> = {}): PlaylistTrackPartial {
  return {
    index: 0,
    path: 'C:\\Music\\Jazz\\01 So What.flac',
    subsong: 0,
    title: 'So What',
    artist: 'Miles Davis',
    album: 'Kind of Blue',
    duration: 562,
    codec: 'FLAC',
    sampleRate: 96000,
    ...overrides,
  };
}

function makePlayer(overrides: Partial<PlaybackSnapshot> = {}): PlaybackHookResult {
  const playback = makePlayback(overrides);
  return {
    playback,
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
    toggleStopAfterCurrent: vi.fn(async () => ({ ok: true as const, enabled: true })),
    refreshOutputDevices: vi.fn(async () => {}),
    selectOutputDevice: vi.fn(async () => true),
    setOutputBufferMs: vi.fn(async () => true),
  };
}

function makeAlbum(id: string, tracks: Track[]): AlbumGroup {
  const first = tracks[0];
  return {
    id,
    title: first.album,
    artist: first.artist,
    year: first.date,
    yearNum: parseInt(first.date, 10) || 2024,
    genre: first.genre,
    coverTrackPath: first.path,
    coverTrackSubsong: first.subsong,
    tracks,
    trackCount: tracks.length,
    discCount: 1,
    totalDuration: tracks.reduce((s, t) => s + t.duration, 0),
    codecSummary: first.codec,
    maxSampleRate: first.sampleRate,
    bitDepth: 16,
    isLossless: true,
    isHiRes: false,
    isDsd: false,
    searchBlob: `${first.album} ${first.artist}`.toLowerCase(),
  };
}

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  clearDiagLog();
  clearAlbumExtraMetaCache();
  await artworkCache.clear(false, false);
});

describe('Bloque 5 hardening regressions', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    clearAlbumExtraMetaCache();
    clearDiagLog();
    playbackClock.sync({ playing: false, position: 0, duration: 240 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // (a) PlaylistsView
  describe('PlaylistsView', () => {
    it('shows role="alert" with Retry instead of false empty state on IPC failure and recovers on Retry', async () => {
      const user = userEvent.setup();
      fbMock.playlist.getAll.mockResolvedValueOnce({
        success: false,
        error: 'Playlist store unavailable',
      });

      render(
        <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
      );

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Unable to load playlists');
      expect(alert).toHaveTextContent('Playlist store unavailable');
      expect(screen.queryByText('No playlists yet')).not.toBeInTheDocument();

      const pl = makePlaylist();
      fbMock.playlist.getAll.mockResolvedValueOnce({ success: true, playlists: [pl] });
      fbMock.playlist.getCount.mockResolvedValueOnce({
        success: false,
        error: 'Track index timeout',
      });

      await user.click(screen.getByRole('button', { name: 'Retry' }));

      const trackAlert = await screen.findByRole('alert');
      expect(trackAlert).toHaveTextContent('Unable to load playlist tracks');
      expect(trackAlert).toHaveTextContent('Track index timeout');
      expect(screen.queryByText('This playlist is empty.')).not.toBeInTheDocument();
    });

    it('discards out-of-order track responses on rapid playlist switches and reports delete failure toast', async () => {
      const user = userEvent.setup();
      const onToast = vi.fn();
      const plA = makePlaylist({ index: 0, guid: 'guid-a', name: 'Playlist A', isActive: true });
      const plB = makePlaylist({ index: 1, guid: 'guid-b', name: 'Playlist B', isActive: false });

      const deferredCountA = createDeferred<{ success: boolean; count: number }>();
      const deferredCountB = createDeferred<{ success: boolean; count: number }>();

      fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [plA, plB] });
      fbMock.playlist.getCount.mockImplementation((target: string | number) => {
        if (target === 'guid-a') return deferredCountA.promise;
        return deferredCountB.promise;
      });
      fbMock.playlist.getTracks.mockImplementation(async (target: string | number) => {
        if (target === 'guid-a') {
          return {
            success: true,
            tracks: [makePlaylistTrack({ title: 'Track From A', path: 'C:\\A.flac' })],
          };
        }
        return {
          success: true,
          tracks: [makePlaylistTrack({ title: 'Track From B', path: 'C:\\B.flac' })],
        };
      });
      fbMock.playlist.remove.mockResolvedValueOnce({ success: false, error: 'Locked' });

      render(
        <PlaylistsView
          currentTrack={null}
          isPlaying={false}
          cacheVersion={0}
          searchQuery=""
          onToast={onToast}
        />,
      );

      const tabB = await screen.findByRole('tab', { name: 'Playlist B' });
      await user.click(tabB);

      // Resolve B first, then stale A afterwards — UI must remain on B's tracks
      deferredCountB.resolve({ success: true, count: 1 });
      await waitFor(() => {
        expect(screen.getByText('1 track')).toBeInTheDocument();
      });

      deferredCountA.resolve({ success: true, count: 1 });
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Playlist B' })).toBeInTheDocument();
      });
      expect(fbMock.playlist.getTracks).toHaveBeenCalledWith('guid-b', 0, 1500);
      expect(fbMock.playlist.getTracks).not.toHaveBeenCalledWith('guid-a', 0, 1500);

      // [TM-013 / EM-124] Destructive delete requires declarative DOM confirmation (0 window.confirm)
      const confirmSpy = vi.fn(() => true);
      vi.stubGlobal('confirm', confirmSpy);
      await user.click(screen.getByRole('button', { name: 'Playlist options' }));
      await user.click(screen.getByRole('menuitem', { name: 'Delete Playlist' }));

      expect(confirmSpy).not.toHaveBeenCalled();
      expect(fbMock.playlist.remove).not.toHaveBeenCalled();
      const deleteConfirmDialog = await screen.findByRole('alertdialog', {
        name: /Delete playlist/i,
      });
      expect(deleteConfirmDialog).toHaveTextContent('Playlist B');
      expect(deleteConfirmDialog).toHaveTextContent('1 track');

      // Canceling preserves the playlist with 0 IPC calls
      await user.click(screen.getByRole('button', { name: 'Cancel delete' }));
      expect(fbMock.playlist.remove).not.toHaveBeenCalled();
      expect(
        screen.queryByRole('alertdialog', { name: /Delete playlist/i }),
      ).not.toBeInTheDocument();

      // Confirming executes remove once and emits failure toast on { success: false }
      await user.click(screen.getByRole('button', { name: 'Playlist options' }));
      await user.click(screen.getByRole('menuitem', { name: 'Delete Playlist' }));
      await user.click(await screen.findByRole('button', { name: 'Confirm delete' }));

      await waitFor(() => {
        expect(fbMock.playlist.remove).toHaveBeenCalledTimes(1);
        expect(fbMock.playlist.remove).toHaveBeenCalledWith('guid-b');
        expect(onToast).toHaveBeenCalledWith('Failed to delete playlist “Playlist B”');
      });
      expect(onToast).not.toHaveBeenCalledWith('Deleted playlist “Playlist B”');
    });

    it('observes header resizes via ResizeObserver to synchronize tracksOffsetTop and disconnects on unmount', async () => {
      const observed = new Map<Element, ResizeObserverCallback>();
      const OrigRO = globalThis.ResizeObserver;
      class MockRO {
        private cb: ResizeObserverCallback;
        constructor(cb: ResizeObserverCallback) {
          this.cb = cb;
        }
        observe(el: Element) {
          observed.set(el, this.cb);
        }
        unobserve(el: Element) {
          observed.delete(el);
        }
        disconnect() {
          for (const [el, cb] of observed.entries()) {
            if (cb === this.cb) observed.delete(el);
          }
        }
      }
      vi.stubGlobal('ResizeObserver', MockRO);

      try {
        const pl = makePlaylist();
        fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
        fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 1 });
        fbMock.playlist.getTracks.mockResolvedValue({
          success: true,
          tracks: [makePlaylistTrack()],
        });

        const { container, unmount } = render(
          <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
        );

        await screen.findByRole('heading', { name: 'Jazz Essentials' });

        const heroEl = container.querySelector('.pl-hero');
        const sectionEl = container.querySelector<HTMLDivElement>('.pl-tracklist-section');
        expect(heroEl).not.toBeNull();
        expect(sectionEl).not.toBeNull();
        expect(observed.has(heroEl!)).toBe(true);

        Object.defineProperty(sectionEl!, 'offsetTop', { value: 340, configurable: true });
        act(() => {
          observed.get(heroEl!)?.([], {} as ResizeObserver);
        });
        await act(async () => {
          await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
        });

        unmount();
        expect(observed.size).toBe(0);
      } finally {
        vi.stubGlobal('ResizeObserver', OrigRO);
      }
    });

    it('shows filtered track count against total and active query in PlaylistHero when searchQuery is set', async () => {
      const pl = makePlaylist({ name: 'Latin & Jazz', trackCount: 3 });
      const tracks = [
        makePlaylistTrack({
          index: 0,
          path: 'C:\\Music\\Jazz\\01 So What.flac',
          title: 'So What',
          artist: 'Miles Davis',
          album: 'Kind of Blue',
          duration: 562,
        }),
        makePlaylistTrack({
          index: 1,
          path: 'C:\\Music\\Latin\\02 Lagrimas Negras.flac',
          title: 'Lagrimas Negras',
          artist: 'Diego el Cigala',
          album: 'Lagrimas Negras',
          duration: 315,
        }),
        makePlaylistTrack({
          index: 2,
          path: 'C:\\Music\\Jazz\\03 Blue in Green.flac',
          title: 'Blue in Green',
          artist: 'Miles Davis',
          album: 'Kind of Blue',
          duration: 337,
        }),
      ];

      fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
      fbMock.playlist.getCount.mockResolvedValue({ success: true, count: tracks.length });
      fbMock.playlist.getTracks.mockResolvedValue({ success: true, tracks });

      const { container, rerender } = render(
        <PlaylistsView
          currentTrack={null}
          isPlaying={false}
          cacheVersion={0}
          searchQuery="diego"
        />,
      );

      await screen.findByRole('heading', { name: 'Latin & Jazz' });
      await waitFor(() => {
        expect(screen.getByText('1 of 3 tracks')).toBeInTheDocument();
      });

      const statsEl = container.querySelector('.pl-hero-stats');
      expect(statsEl).not.toBeNull();
      expect(statsEl).toHaveTextContent('1 of 3 tracks');
      expect(statsEl).toHaveTextContent('Filtered by "diego"');

      // Clearing search restores the default unfiltered stats format
      rerender(
        <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
      );

      await waitFor(() => {
        expect(screen.getByText('3 tracks')).toBeInTheDocument();
      });
      expect(statsEl).not.toHaveTextContent('Filtered by');
    });

    it('[EM-124] requires declarative DOM confirmation before removePlaylistTracks without window.confirm', async () => {
      const user = userEvent.setup();
      const confirmSpy = vi.fn(() => true);
      vi.stubGlobal('confirm', confirmSpy);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);

      const pl = makePlaylist({ guid: 'guid-rm', name: 'Remove Test', trackCount: 2 });
      fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
      fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 2 });
      fbMock.playlist.getTracks.mockResolvedValue({
        success: true,
        tracks: [
          makePlaylistTrack({ index: 0, title: 'First Track', path: 'C:\\Music\\1.flac' }),
          makePlaylistTrack({ index: 1, title: 'Second Track', path: 'C:\\Music\\2.flac' }),
        ],
        contentVersion: 'cv-1',
      });

      render(
        <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
      );

      const removeBtns = await screen.findAllByRole('button', { name: 'Remove track' });
      await user.click(removeBtns[0]);

      expect(confirmSpy).not.toHaveBeenCalled();
      expect(fbMock.playlist.removeTracks).not.toHaveBeenCalled();

      const dialog = await screen.findByRole('alertdialog', { name: /Remove track/i });
      expect(dialog).toHaveTextContent('First Track');

      // Cancel preserves track
      await user.click(screen.getByRole('button', { name: 'Cancel remove' }));
      expect(fbMock.playlist.removeTracks).not.toHaveBeenCalled();

      // Confirm removes track once
      await user.click(removeBtns[0]);
      await user.click(await screen.findByRole('button', { name: 'Confirm remove' }));
      await waitFor(() => {
        expect(fbMock.playlist.removeTracks).toHaveBeenCalledTimes(1);
        expect(fbMock.playlist.removeTracks).toHaveBeenCalledWith('guid-rm', [0], 'cv-1');
      });
    });

    it('[EM-125] discards divergent contentVersion pages, retries up to 2 times, aborts honestly, locks row controls, and handles STALE_TARGET', async () => {
      const user = userEvent.setup();
      const onToast = vi.fn();
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);

      // 1) Persistent contentVersion mismatch across pages -> 1 initial + 2 retries = 3 count calls, then error alert
      const plDiv = makePlaylist({ guid: 'guid-div', name: 'Divergent', trackCount: 3000 });
      fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [plDiv] });
      fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 3000 });
      fbMock.playlist.getTracks.mockImplementation(async (_target, start = 0) => ({
        success: true,
        tracks: [
          makePlaylistTrack({ index: start, title: `Track ${start}`, path: `C:\\${start}.flac` }),
        ],
        contentVersion: start === 0 ? 'ver-A' : 'ver-B',
      }));

      const first = render(
        <PlaylistsView
          currentTrack={null}
          isPlaying={false}
          cacheVersion={0}
          searchQuery=""
          onToast={onToast}
        />,
      );

      const divAlert = await screen.findByRole('alert');
      expect(divAlert).toHaveTextContent(/changed|diverg/i);
      expect(fbMock.playlist.getCount).toHaveBeenCalledTimes(3);
      expect(screen.queryByText('Track 0')).not.toBeInTheDocument();
      first.unmount();

      // 2) expectedVersion + disabled row controls + sync ref double-click guard + STALE_TARGET recovery
      onToast.mockClear();
      fbMock.playlist.getCount.mockClear();
      fbMock.playlist.getTracks.mockClear();
      const pl = makePlaylist({ guid: 'guid-ver', name: 'Versioned', trackCount: 2 });
      const moveDeferred = createDeferred<{
        success: false;
        code: 'STALE_TARGET';
        error: string;
      }>();

      fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
      fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 2 });
      fbMock.playlist.getTracks.mockResolvedValue({
        success: true,
        tracks: [
          makePlaylistTrack({ index: 0, title: 'Row 0', path: 'C:\\r0.flac' }),
          makePlaylistTrack({ index: 1, title: 'Row 1', path: 'C:\\r1.flac' }),
        ],
        contentVersion: 'cv-42',
      });
      fbMock.playlist.moveTracks.mockReturnValueOnce(moveDeferred.promise);

      render(
        <PlaylistsView
          currentTrack={null}
          isPlaying={false}
          cacheVersion={0}
          searchQuery=""
          onToast={onToast}
        />,
      );

      const downBtns = await screen.findAllByRole('button', { name: 'Move track down' });
      const upBtns = screen.getAllByRole('button', { name: 'Move track up' });
      const rmBtns = screen.getAllByRole('button', { name: 'Remove track' });

      // Fire two clicks synchronously -> ref guard must dispatch only once with expectedVersion
      fireEvent.click(downBtns[0]);
      fireEvent.click(downBtns[0]);

      expect(fbMock.playlist.moveTracks).toHaveBeenCalledTimes(1);
      expect(fbMock.playlist.moveTracks).toHaveBeenCalledWith('guid-ver', [0], 1, 'cv-42');
      await waitFor(() => {
        expect(downBtns[0]).toBeDisabled();
        expect(upBtns[1]).toBeDisabled();
        expect(rmBtns[0]).toBeDisabled();
      });

      const loadsBeforeStale = fbMock.playlist.getTracks.mock.calls.length;
      moveDeferred.resolve({
        success: false,
        code: 'STALE_TARGET',
        error: 'Playlist changed',
      });

      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/changed|reload/i));
        expect(fbMock.playlist.getTracks.mock.calls.length).toBeGreaterThan(loadsBeforeStale);
      });
      // Silence unused user warning when checking pointer interactions later
      expect(user).toBeDefined();
    });

    it('[EM-134] does not reload Playlist A over Playlist B when user switches during pending removeTracks', async () => {
      const user = userEvent.setup();
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);

      const plA = makePlaylist({
        index: 0,
        guid: 'guid-a',
        name: 'Playlist A',
        isActive: true,
        trackCount: 1,
      });
      const plB = makePlaylist({
        index: 1,
        guid: 'guid-b',
        name: 'Playlist B',
        isActive: false,
        trackCount: 1,
      });
      const removeDeferred = createDeferred<{ success: true; contentVersion: string }>();

      fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [plA, plB] });
      fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 1 });
      fbMock.playlist.getTracks.mockImplementation(async (target: string | number) => ({
        success: true,
        tracks: [
          makePlaylistTrack({
            index: 0,
            title: target === 'guid-a' ? 'Song In A' : 'Song In B',
            path: target === 'guid-a' ? 'C:\\A.flac' : 'C:\\B.flac',
          }),
        ],
        contentVersion: target === 'guid-a' ? 'va-1' : 'vb-1',
      }));
      fbMock.playlist.removeTracks.mockReturnValueOnce(removeDeferred.promise);

      render(
        <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
      );

      await screen.findByText('Song In A');
      await user.click(screen.getByRole('button', { name: 'Remove track' }));
      await user.click(await screen.findByRole('button', { name: 'Confirm remove' }));

      // Switch to Playlist B while A's removal is still in flight
      await user.click(screen.getByRole('tab', { name: 'Playlist B' }));
      await screen.findByText('Song In B');
      const aCallsBeforeResolve = fbMock.playlist.getTracks.mock.calls.filter(
        (c) => c[0] === 'guid-a',
      ).length;

      removeDeferred.resolve({ success: true, contentVersion: 'va-2' });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const aCallsAfterResolve = fbMock.playlist.getTracks.mock.calls.filter(
        (c) => c[0] === 'guid-a',
      ).length;
      expect(aCallsAfterResolve).toBe(aCallsBeforeResolve);
      expect(screen.getByRole('heading', { name: 'Playlist B' })).toBeInTheDocument();
      expect(screen.getByText('Song In B')).toBeInTheDocument();
    });

    it('[EM-135] hides Delete Playlist for Library Playback, reacts to playlist:lockChanged, and refuses index fallback when guid is empty', async () => {
      const user = userEvent.setup();
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);

      const libPl = makePlaylist({
        index: 0,
        guid: 'guid-lib',
        name: 'Library Playback',
        trackCount: 1,
        isActive: true,
      });
      const userPl = makePlaylist({
        index: 1,
        guid: 'guid-user',
        name: 'User Mix',
        trackCount: 1,
        isActive: false,
      });
      const noGuidPl = makePlaylist({
        index: 2,
        guid: '',
        name: 'No Guid List',
        trackCount: 1,
        isActive: false,
      });

      let playlistsState = [libPl, userPl, noGuidPl];
      fbMock.playlist.getAll.mockImplementation(async () => ({
        success: true,
        playlists: playlistsState,
      }));
      fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 1 });
      fbMock.playlist.getTracks.mockResolvedValue({
        success: true,
        tracks: [makePlaylistTrack({ index: 0, title: 'Editable Track' })],
      });

      render(
        <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
      );

      // 1) Library Playback hides Delete Playlist and row edit controls
      await screen.findByRole('heading', { name: 'Library Playback' });
      expect(screen.queryByRole('button', { name: 'Remove track' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Playlist options' }));
      expect(screen.queryByRole('menuitem', { name: 'Delete Playlist' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Rename' })).not.toBeInTheDocument();

      // 2) Switch to User Mix -> editable, then lock via playlist:lockChanged
      await user.click(screen.getByRole('tab', { name: 'User Mix' }));
      expect(await screen.findByRole('button', { name: 'Remove track' })).toBeInTheDocument();

      playlistsState = [libPl, { ...userPl, isLocked: true }, noGuidPl];
      act(() => {
        fbMock.emit('playlist:lockChanged', {
          playlist: 1,
          playlistGuid: 'guid-user',
          locked: true,
        });
      });

      await waitFor(() => {
        expect(screen.queryByRole('button', { name: 'Remove track' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Playlist options' })).not.toBeInTheDocument();
      });

      // 3) Playlist without guid exposes no row mutation controls (never falls back to numeric index)
      await user.click(screen.getByRole('tab', { name: 'No Guid List' }));
      await screen.findByRole('heading', { name: 'No Guid List' });
      expect(screen.queryByRole('button', { name: 'Remove track' })).not.toBeInTheDocument();
      expect(fbMock.playlist.removeTracks).not.toHaveBeenCalled();
    });

    it('[EM-139] prevents duplicatePlaylist double-click, selects new guid, sequences setActivePlaylist, and reloads tracks on activation change', async () => {
      const user = userEvent.setup();
      const onToast = vi.fn();
      const plA = makePlaylist({
        index: 0,
        guid: 'guid-a',
        name: 'Alpha',
        isActive: true,
        trackCount: 1,
      });
      const plB = makePlaylist({
        index: 1,
        guid: 'guid-b',
        name: 'Beta',
        isActive: false,
        trackCount: 1,
      });
      const plCopy = makePlaylist({
        index: 2,
        guid: 'guid-copy',
        name: 'Alpha (Copy)',
        isActive: false,
        trackCount: 1,
      });

      const dupDeferred = createDeferred<{ success: true; index: number; guid: string }>();
      let playlistsState = [plA, plB];

      fbMock.playlist.getAll.mockImplementation(async () => ({
        success: true,
        playlists: playlistsState,
      }));
      fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 1 });
      fbMock.playlist.getTracks.mockImplementation(async (target: string | number) => ({
        success: true,
        tracks: [
          makePlaylistTrack({
            index: 0,
            title: `Track-${String(target)}`,
            path: `C:\\${String(target)}.flac`,
          }),
        ],
      }));
      fbMock.playlist.duplicate.mockImplementationOnce(() => {
        playlistsState = [plA, plB, plCopy];
        return dupDeferred.promise;
      });

      render(
        <PlaylistsView
          currentTrack={null}
          isPlaying={false}
          cacheVersion={0}
          searchQuery=""
          onToast={onToast}
        />,
      );

      await screen.findByRole('heading', { name: 'Alpha' });
      await user.click(screen.getByRole('button', { name: 'Playlist options' }));
      const dupItem = screen.getByRole('menuitem', { name: 'Duplicate' });
      fireEvent.click(dupItem);
      fireEvent.click(dupItem);

      expect(fbMock.playlist.duplicate).toHaveBeenCalledTimes(1);
      dupDeferred.resolve({ success: true, index: 2, guid: 'guid-copy' });

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Alpha (Copy)' })).toBeInTheDocument();
      });

      // Out-of-order setActivePlaylist: click Alpha (slow false), then Beta (fast true) -> no false error for Alpha
      const setActiveA = createDeferred<{ success: false; error: string }>();
      fbMock.playlist.setActive.mockImplementation((target: string | number) => {
        if (target === 'guid-a') return setActiveA.promise;
        return Promise.resolve({ success: true });
      });

      await user.click(screen.getByRole('tab', { name: 'Alpha' }));
      await user.click(screen.getByRole('tab', { name: 'Beta' }));
      setActiveA.resolve({ success: false, error: 'Stale switch' });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByRole('heading', { name: 'Beta' })).toBeInTheDocument();
      expect(onToast).not.toHaveBeenCalledWith(expect.stringMatching(/Stale switch|activate/i));

      // onActivated when active guid changed (e.g. previous selected playlist removed externally) reloads tracks
      const loadsBeforeAct = fbMock.playlist.getTracks.mock.calls.filter(
        (c) => c[0] === 'guid-a',
      ).length;
      playlistsState = [{ ...plA, isActive: true }];
      act(() => {
        fbMock.emit('playlist:activated', { oldIndex: 1, newIndex: 0, newGuid: 'guid-a' });
      });
      await waitFor(() => {
        const loadsAfterAct = fbMock.playlist.getTracks.mock.calls.filter(
          (c) => c[0] === 'guid-a',
        ).length;
        expect(loadsAfterAct).toBeGreaterThan(loadsBeforeAct);
      });
    });

    it('[EM-151] emits error toast when setActivePlaylist, playPlaylistTrack, playPlaylistShuffled, or showNativeContextMenu returns false', async () => {
      const user = userEvent.setup();
      const onToast = vi.fn();
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);

      const plA = makePlaylist({
        index: 0,
        guid: 'guid-a',
        name: 'List A',
        isActive: true,
        trackCount: 1,
      });
      const plB = makePlaylist({
        index: 1,
        guid: 'guid-b',
        name: 'List B',
        isActive: false,
        trackCount: 1,
      });
      fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [plA, plB] });
      fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 1 });
      fbMock.playlist.getTracks.mockResolvedValue({
        success: true,
        tracks: [makePlaylistTrack({ index: 0, title: 'Demo Song' })],
      });
      fbMock.playlist.setActive.mockResolvedValue({ success: false, error: 'Cannot activate' });
      fbMock.playlist.playTrack.mockResolvedValue({ success: false, error: 'Cannot play' });
      fbMock.player.setOrder.mockResolvedValue({ success: false, error: 'Order locked' });
      fbMock.menu.showNativePopup.mockResolvedValue({ success: false, error: 'Menu blocked' });

      const { container } = render(
        <PlaylistsView
          currentTrack={null}
          isPlaying={false}
          cacheVersion={0}
          searchQuery=""
          onToast={onToast}
        />,
      );

      await screen.findByRole('heading', { name: 'List A' });

      await user.click(screen.getByRole('button', { name: 'Play' }));
      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/play/i));
      });

      onToast.mockClear();
      await user.click(screen.getByRole('button', { name: 'Shuffle Playlist' }));
      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/shuffle|play/i));
      });

      onToast.mockClear();
      const row = container.querySelector<HTMLElement>('.pl-track-row')!;
      fireEvent.contextMenu(row);
      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/context menu|menu/i));
      });

      onToast.mockClear();
      await user.click(screen.getByRole('tab', { name: 'List B' }));
      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/activate|switch/i));
      });
    });

    it('[EM-153] validates duplicate names and paren depth client-side, allows valid smart query, propagates res.error, and preserves popover on failure', async () => {
      const user = userEvent.setup();
      const onToast = vi.fn();
      const pl = makePlaylist({ guid: 'guid-existing', name: 'Jazz Essentials' });
      fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
      fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 0 });

      render(
        <PlaylistsView
          currentTrack={null}
          isPlaying={false}
          cacheVersion={0}
          searchQuery=""
          onToast={onToast}
        />,
      );

      await screen.findByRole('heading', { name: 'Jazz Essentials' });

      // 1) Duplicate normal playlist name (case-insensitive) -> rejected client-side, 0 IPC calls
      await user.click(screen.getByRole('button', { name: 'New Playlist' }));
      const normalInput = screen.getByRole('textbox', { name: 'Playlist name' });
      await user.type(normalInput, 'jazz essentials');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      expect(fbMock.playlist.create).not.toHaveBeenCalled();
      expect(await screen.findByRole('alert')).toHaveTextContent(/already exists|duplicate/i);
      expect(normalInput).toHaveValue('jazz essentials');

      // 2) Smart playlist invalid paren depth ')(' -> rejected client-side
      await user.click(screen.getByRole('button', { name: 'New Smart Autoplaylist' }));
      const smartName = screen.getByRole('textbox', { name: 'Smart playlist name' });
      const smartQuery = screen.getByRole('textbox', { name: 'Smart playlist query' });
      await user.clear(smartName);
      await user.type(smartName, 'Bad Depth');
      await user.type(smartQuery, ')(');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      expect(fbMock.playlist.createManagedAutoplaylist).not.toHaveBeenCalled();
      expect(await screen.findByRole('alert')).toHaveTextContent(/parenthes/i);
      expect(smartQuery).toHaveValue(')(');

      // 3) Valid nested query passes client validation, host returns error -> toast propagates res.error & popover stays open
      const validQuery = '(%rating% GREATER 3) AND NOT %genre% IS Live';
      fbMock.playlist.createManagedAutoplaylist.mockResolvedValueOnce({
        success: false,
        error: 'Syntax error near %%%',
      });
      await user.clear(smartQuery);
      fireEvent.change(smartQuery, { target: { value: validQuery } });
      await user.click(screen.getByRole('button', { name: 'Create' }));

      await waitFor(() => {
        expect(fbMock.playlist.createManagedAutoplaylist).toHaveBeenCalledWith(
          'Bad Depth',
          validQuery,
          expect.any(String),
          true,
        );
        expect(onToast).toHaveBeenCalledWith(expect.stringContaining('Syntax error near %%%'));
      });
      expect(screen.getByRole('textbox', { name: 'Smart playlist query' })).toHaveValue(validQuery);
    });

    it('[EM-155] breaks pagination immediately on empty page and clears localEncodings when switching playlists', async () => {
      const user = userEvent.setup();
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);

      const plA = makePlaylist({
        index: 0,
        guid: 'guid-p1',
        name: 'Paged A',
        isActive: true,
        trackCount: 4500,
      });
      const plB = makePlaylist({
        index: 1,
        guid: 'guid-p2',
        name: 'Paged B',
        isActive: false,
        trackCount: 1,
      });
      const sharedWvPath = 'C:\\Music\\Shared.wv';
      const sharedWv = makePlaylistTrack({
        index: 0,
        path: sharedWvPath,
        codec: 'WavPack',
        sampleRate: 44100,
      });

      fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [plA, plB] });
      fbMock.playlist.getCount.mockImplementation(async (target: string | number) => ({
        success: true,
        count: target === 'guid-p1' ? 4500 : 1,
      }));
      fbMock.playlist.getTracks.mockImplementation(async (target: string | number, start = 0) => {
        if (target === 'guid-p1') {
          if (start === 0) return { success: true, tracks: [sharedWv] };
          return { success: true, tracks: [] };
        }
        return { success: true, tracks: [sharedWv] };
      });
      fbMock.titleformat.evalFieldsBatch
        .mockResolvedValueOnce({
          success: true,
          results: [{ path: sharedWvPath, success: true, encoding: 'lossy' }],
        })
        .mockResolvedValue({ success: true, results: [] });

      const { container } = render(
        <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
      );

      await waitFor(() => {
        expect(fbMock.playlist.getTracks).toHaveBeenCalledWith('guid-p1', 1500, 1500);
        // With encoding 'lossy' fetched for Paged A, WavPack must NOT show the lossless wave glyph
        expect(container.querySelector('.pl-track-row')).not.toBeNull();
        expect(container.querySelector('.pl-lossless-wave')).toBeNull();
      });
      expect(fbMock.playlist.getTracks).not.toHaveBeenCalledWith('guid-p1', 3000, 1500);

      // Switch to Paged B where evalFieldsBatch returns {} -> stale 'lossy' encoding from A must be cleared
      // so WavPack falls back to its default lossless classification and renders .pl-lossless-wave
      await user.click(screen.getByRole('tab', { name: 'Paged B' }));
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Paged B' })).toBeInTheDocument();
        expect(container.querySelector('.pl-lossless-wave')).not.toBeNull();
      });
    });
  });

  // (b) MetadataModal
  describe('MetadataModal', () => {
    it('resets dirty state and disables Write Tags while loading after a track change', async () => {
      const user = userEvent.setup();
      const trackA = makeTrack({ path: 'C:\\Music\\A.flac', title: 'Track A' });
      const trackB = makeTrack({ path: 'C:\\Music\\B.flac', title: 'Track B' });
      const readB = createDeferred<{
        success: true;
        tags: Record<string, string>;
        info: {
          codec: string;
          sampleRate: number;
          channels: number;
          duration: number;
          bitrate: number;
        };
      }>();

      fbMock.metadata.read.mockImplementation((key: string) => {
        if (key === trackA.path) {
          return Promise.resolve({
            success: true,
            tags: { TITLE: 'Track A', ARTIST: 'Artist A', ALBUM: 'Album A' },
            info: { codec: 'FLAC', sampleRate: 44100, channels: 2, duration: 200, bitrate: 1000 },
          });
        }
        return readB.promise;
      });

      const { rerender } = render(
        <MetadataModal isOpen track={trackA} onClose={vi.fn()} onToast={vi.fn()} />,
      );

      const titleInput = await screen.findByDisplayValue('Track A');
      await user.clear(titleInput);
      await user.type(titleInput, 'Edited Title A');

      expect(screen.getByText('1 unsaved change')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Write Tags' })).toBeEnabled();

      // Switch to Track B while metadata.read is still pending
      rerender(<MetadataModal isOpen track={trackB} onClose={vi.fn()} onToast={vi.fn()} />);

      expect(screen.getByText('Reading file tags…')).toBeInTheDocument();
      expect(screen.getByText('No unsaved changes')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Write Tags' })).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Revert' })).not.toBeInTheDocument();

      readB.resolve({
        success: true,
        tags: { TITLE: 'Track B', ARTIST: 'Artist B', ALBUM: 'Album B' },
        info: { codec: 'FLAC', sampleRate: 96000, channels: 2, duration: 240, bitrate: 2800 },
      });

      expect(await screen.findByDisplayValue('Track B')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Write Tags' })).toBeDisabled();
    });

    it('[EM-123] round-trips multivalue tags as string[], keeps scalar semicolon strings as string, and clears multivalue with []', async () => {
      const user = userEvent.setup();
      const tr = makeTrack({
        path: 'C:\\Music\\Multi.flac',
        title: 'Act I; Scene 2',
        artist: 'Artist A; Artist B',
        genre: 'Jazz; Modal Jazz',
      });

      fbMock.metadata.read.mockResolvedValueOnce({
        success: true,
        tags: {
          TITLE: 'Act I; Scene 2',
          ARTIST: ['Artist A', 'Artist B'],
          GENRE: ['Jazz', 'Modal Jazz'],
        },
        info: { codec: 'FLAC', sampleRate: 44100, channels: 2, duration: 200, bitrate: 900 },
      });

      render(<MetadataModal isOpen track={tr} onClose={vi.fn()} onToast={vi.fn()} />);

      const artistInput = await screen.findByLabelText('Artist');
      const genreInput = screen.getByLabelText('Genre');
      const titleInput = screen.getByLabelText('Title');

      await user.clear(artistInput);
      await user.type(artistInput, 'Artist A; Artist C');
      await user.clear(genreInput);
      await user.clear(titleInput);
      await user.type(titleInput, 'Act I; Scene 3');

      await user.click(screen.getByRole('button', { name: 'Write Tags' }));

      await waitFor(() => {
        expect(fbMock.metadata.write).toHaveBeenCalledTimes(1);
      });
      expect(fbMock.metadata.write).toHaveBeenCalledWith(
        tr.path,
        {
          ARTIST: ['Artist A', 'Artist C'],
          GENRE: [],
          TITLE: 'Act I; Scene 3',
        },
        undefined,
      );
    });

    it('[EM-136] trusts res.tags exclusively on success and enters read-only alert state on read failure', async () => {
      const tr = makeTrack({
        path: 'C:\\Music\\ReadHonest.flac',
        title: 'Stale Title',
        artist: 'Stale Artist',
      });

      fbMock.metadata.read.mockResolvedValueOnce({
        success: true,
        tags: { TITLE: 'Disk Title' },
        info: { codec: 'FLAC', sampleRate: 44100, channels: 2, duration: 100, bitrate: 800 },
      });

      const first = render(<MetadataModal isOpen track={tr} onClose={vi.fn()} onToast={vi.fn()} />);
      expect(await screen.findByDisplayValue('Disk Title')).toBeInTheDocument();
      expect(screen.getByLabelText('Artist')).toHaveValue('');
      first.unmount();

      fbMock.metadata.read.mockResolvedValueOnce({
        success: false,
        code: 'OPERATION_FAILED',
        error: 'Failed to get track info',
      });

      render(<MetadataModal isOpen track={tr} onClose={vi.fn()} onToast={vi.fn()} />);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Failed to get track info');
      expect(screen.getByRole('button', { name: 'Write Tags' })).toBeDisabled();
      expect(screen.getByLabelText('Title')).toBeDisabled();
    });

    it('[EM-137] prevents save reentrancy, blocks inputs/close during save, requires declarative discard confirm, and emits toast after track switch', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onToast = vi.fn();
      const confirmSpy = vi.fn(() => true);
      vi.stubGlobal('confirm', confirmSpy);
      const trackA = makeTrack({ path: 'C:\\Music\\SaveA.flac', title: 'Track A' });
      const trackB = makeTrack({ path: 'C:\\Music\\SaveB.flac', title: 'Track B' });
      const writeDeferred = createDeferred<{
        success: true;
        path: string;
        dispatched: true;
      }>();

      fbMock.metadata.read.mockImplementation(async (key: string) => ({
        success: true,
        tags: { TITLE: key === trackA.path ? 'Track A' : 'Track B' },
        info: { codec: 'FLAC', sampleRate: 44100, channels: 2, duration: 120, bitrate: 900 },
      }));
      fbMock.metadata.write.mockReturnValueOnce(writeDeferred.promise);

      const { rerender } = render(
        <MetadataModal isOpen track={trackA} onClose={onClose} onToast={onToast} />,
      );

      const titleInput = await screen.findByLabelText('Title');
      await user.clear(titleInput);
      await user.type(titleInput, 'Track A Edited');

      // 1) Closing with unsaved edits requires declarative DOM confirmation (0 window.confirm)
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(
        await screen.findByRole('alertdialog', { name: /Discard unsaved/i }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Keep editing' }));
      expect(onClose).not.toHaveBeenCalled();

      // 2) Save blocks reentrancy, disables inputs, blocks Escape/Cancel
      const saveBtn = screen.getByRole('button', { name: 'Write Tags' });
      fireEvent.click(saveBtn);
      fireEvent.submit(titleInput.closest('form')!);
      expect(fbMock.metadata.write).toHaveBeenCalledTimes(1);
      expect(titleInput).toBeDisabled();

      fireEvent.keyDown(window, { key: 'Escape' });
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onClose).not.toHaveBeenCalled();

      // 3) Switching track while write is in flight must NOT silence completion toast
      rerender(<MetadataModal isOpen track={trackB} onClose={onClose} onToast={onToast} />);
      await screen.findByDisplayValue('Track B');

      writeDeferred.resolve({ success: true, path: trackA.path, dispatched: true });
      await Promise.resolve();
      act(() => {
        fbMock.emit('metadata:writeComplete', {
          operation: 'write',
          path: trackA.path,
          subsong: 0,
          code: 0,
          success: true,
          status: 'ok',
        });
      });

      await waitFor(() => {
        expect(onToast).toHaveBeenCalledWith('Updated 1 metadata tag');
      });
    });

    it('[EM-151] logs read, clipboard (NotAllowedError & missing), and save failures to diagLog and toasts on Explorer false', async () => {
      const user = userEvent.setup();
      const onToast = vi.fn();
      const tr = makeTrack({ path: 'C:\\Music\\Diag.flac', title: 'Diag Track' });

      // 1) Read rejection logged to diagLog
      fbMock.metadata.read.mockRejectedValueOnce(new Error('Read disk error'));
      const r1 = render(<MetadataModal isOpen track={tr} onClose={vi.fn()} onToast={onToast} />);
      await screen.findByRole('alert');
      expect(getDiagEntries()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            scope: 'playback',
            level: 'warn',
            message: 'MetadataModal readTrackMetadata failed',
            detail: expect.stringContaining('Read disk error'),
          }),
        ]),
      );
      r1.unmount();

      // 2) Clipboard NotAllowedError + missing clipboard + Explorer false + Save rejection
      clearDiagLog();
      onToast.mockClear();
      const origClipboard = navigator.clipboard;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: vi
            .fn()
            .mockRejectedValueOnce(new DOMException('Document is not focused.', 'NotAllowedError')),
        },
      });
      try {
        fbMock.metadata.read.mockResolvedValueOnce({
          success: true,
          tags: { TITLE: 'Diag Track' },
          info: { codec: 'FLAC', sampleRate: 44100, channels: 2, duration: 100, bitrate: 900 },
        });
        fbMock.shell.showInExplorer.mockResolvedValueOnce({ success: false, error: 'Not found' });
        fbMock.metadata.write.mockRejectedValueOnce(new Error('Write I/O failed'));

        render(<MetadataModal isOpen track={tr} onClose={vi.fn()} onToast={onToast} />);
        await screen.findByDisplayValue('Diag Track');

        await user.click(screen.getByRole('button', { name: 'Copy file path' }));
        await waitFor(() => {
          expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/clipboard|copy/i));
          expect(getDiagEntries()).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                scope: 'playback',
                level: 'warn',
                message: 'MetadataModal copy path failed',
                detail: expect.stringContaining('NotAllowedError'),
              }),
            ]),
          );
        });

        // Missing navigator.clipboard.writeText
        clearDiagLog();
        onToast.mockClear();
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: undefined,
        });
        await user.click(screen.getByRole('button', { name: 'Copy file path' }));
        expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/clipboard|copy/i));
        expect(getDiagEntries()).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              scope: 'playback',
              level: 'warn',
              message: 'MetadataModal clipboard API unavailable',
            }),
          ]),
        );

        // showFileInExplorer returning false emits error toast
        onToast.mockClear();
        await user.click(screen.getByRole('button', { name: 'Explorer' }));
        await waitFor(() => {
          expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/explorer/i));
        });

        // Save failure logged to diagLog
        clearDiagLog();
        const titleInput = screen.getByLabelText('Title');
        await user.type(titleInput, ' X');
        await user.click(screen.getByRole('button', { name: 'Write Tags' }));
        await waitFor(() => {
          expect(getDiagEntries()).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                scope: 'playback',
                level: 'warn',
                message: 'metadata.write IPC failed',
                detail: expect.stringContaining('Write I/O failed'),
              }),
            ]),
          );
        });
      } finally {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: origClipboard,
        });
      }
    });

    it('[EM-152] disables Explorer and Write Tags for http:// streams and unavailable host, and validates TRACKNUMBER/DISCNUMBER/DATE inline', async () => {
      const user = userEvent.setup();
      const streamTrack = makeTrack({
        path: 'http://example.invalid/stream',
        title: 'Live Radio',
      });
      const rStream = render(
        <MetadataModal isOpen track={streamTrack} onClose={vi.fn()} onToast={vi.fn()} />,
      );
      expect(screen.getByRole('button', { name: 'Explorer' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Write Tags' })).toBeDisabled();
      rStream.unmount();

      const localTrack = makeTrack({ path: 'C:\\Music\\Val.flac', title: 'Val' });
      fbMock.isAvailable.mockReturnValue(false);
      const rOffline = render(
        <MetadataModal isOpen track={localTrack} onClose={vi.fn()} onToast={vi.fn()} />,
      );
      expect(screen.getByRole('button', { name: 'Explorer' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Write Tags' })).toBeDisabled();
      rOffline.unmount();

      fbMock.isAvailable.mockReturnValue(true);
      fbMock.metadata.read.mockResolvedValueOnce({
        success: true,
        tags: { TITLE: 'Val', TRACKNUMBER: '1', DATE: '2024' },
        info: { codec: 'FLAC', sampleRate: 44100, channels: 2, duration: 100, bitrate: 900 },
      });

      render(<MetadataModal isOpen track={localTrack} onClose={vi.fn()} onToast={vi.fn()} />);
      const trackNum = await screen.findByLabelText('Track #');
      const dateInput = screen.getByLabelText('Date / Year');
      await user.clear(trackNum);
      await user.type(trackNum, 'abc');
      await user.clear(dateInput);
      await user.type(dateInput, 'not-a-year');
      await user.click(screen.getByRole('button', { name: 'Write Tags' }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/track|date/i);
      expect(trackNum).toHaveAttribute('aria-invalid', 'true');
      expect(dateInput).toHaveAttribute('aria-invalid', 'true');
      expect(fbMock.metadata.write).not.toHaveBeenCalled();
    });

    it('uses full-width layout for Composer/Comment, inline footer discard confirm, explicit field ids, and non-save Write Tags glyph', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const tr = makeTrack({ path: 'C:\\Music\\Editorial.flac', title: 'Editorial' });
      fbMock.metadata.read.mockResolvedValueOnce({
        success: true,
        tags: { TITLE: 'Editorial', COMPOSER: 'Johann Sebastian Bach', COMMENT: 'Remaster' },
        info: { codec: 'FLAC', sampleRate: 96000, channels: 2, duration: 180, bitrate: 2400 },
      });

      render(<MetadataModal isOpen track={tr} onClose={onClose} onToast={vi.fn()} />);

      const composerInput = await screen.findByLabelText('Composer');
      const commentInput = screen.getByLabelText('Comment');
      expect(composerInput.id).toBeTruthy();
      expect(composerInput.closest('label')).toHaveAttribute('for', composerInput.id);
      expect(composerInput.closest('.metadata-field')).toHaveClass('is-full');
      expect(commentInput.closest('.metadata-field')).toHaveClass('is-full');

      const writeBtn = screen.getByRole('button', { name: 'Write Tags' });
      const writeSvg = writeBtn.querySelector('svg');
      expect(writeSvg).toHaveAttribute('aria-hidden', 'true');
      expect(writeSvg).not.toHaveClass('lucide-save');

      await user.type(composerInput, ' (arr.)');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      const confirmDialog = await screen.findByRole('alertdialog', { name: /Discard unsaved/i });
      expect(confirmDialog.closest('footer.metadata-footer')).not.toBeNull();
      expect(confirmDialog).not.toHaveClass('engine-confirm-bar');
      await user.click(screen.getByRole('button', { name: 'Discard' }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  // (c) ArtworkLightbox
  describe('ArtworkLightbox', () => {
    it('survives >12 folder images with cache eviction, handles file.read rejection, and keeps activeIdx across initialCoverUrl upgrades', async () => {
      const user = userEvent.setup();
      let blobCounter = 0;
      const revoked: string[] = [];
      vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:lightbox-${++blobCounter}`);
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => {
        revoked.push(u);
      });

      const folderImages = Array.from({ length: 14 }, (_, i) => ({
        name: `page_${String(i + 1).padStart(2, '0')}.jpg`,
        path: `C:\\Music\\BookletAlbum\\page_${String(i + 1).padStart(2, '0')}.jpg`,
        size: 120_000,
      }));

      fbMock.artwork.getFb2kUrlByPath.mockResolvedValue({
        success: true,
        available: true,
        dataUrl: 'fb2k://front-original',
      });
      fbMock.artwork.getAvailableArtwork.mockResolvedValue({ success: true, artworks: [] });
      fbMock.artwork.getFolderImages.mockResolvedValue({ success: true, images: folderImages });
      fbMock.file.read.mockImplementation(async (filePath: string) => {
        if (filePath.endsWith('page_02.jpg')) {
          throw new Error('Disk read denied');
        }
        return { success: true, content: btoa('img-bytes') };
      });

      const { rerender } = render(
        <ArtworkLightbox
          isOpen
          trackPath="C:\\Music\\BookletAlbum\\01.flac"
          absolutePath="C:\\Music\\BookletAlbum\\01.flac"
          initialCoverUrl="blob:cover-720"
          albumTitle="Deluxe Booklet"
          artistName="Miles Davis"
          onClose={vi.fn()}
        />,
      );

      // Wait for all 15 tabs (1 front + 14 booklet pages)
      await waitFor(() => {
        expect(screen.getAllByRole('tab')).toHaveLength(15);
      });

      // Click page_01 (index 1) -> loads blob:lightbox-1
      await user.click(screen.getByRole('tab', { name: 'page 01' }));
      await waitFor(() => {
        const img = screen.getByRole('img', { name: 'Deluxe Booklet — page 01' });
        expect(img).toHaveAttribute('src', 'blob:lightbox-1');
      });

      // Upgrade initialCoverUrl (720 -> 1400) while viewing page 01: activeIdx must NOT reset to 0
      rerender(
        <ArtworkLightbox
          isOpen
          trackPath="C:\\Music\\BookletAlbum\\01.flac"
          absolutePath="C:\\Music\\BookletAlbum\\01.flac"
          initialCoverUrl="blob:cover-1400"
          albumTitle="Deluxe Booklet"
          artistName="Miles Davis"
          onClose={vi.fn()}
        />,
      );
      expect(screen.getByRole('tab', { name: 'page 01' })).toHaveAttribute('aria-selected', 'true');

      // Visit page_02 which rejects fb.file.read -> survives gracefully without stuck loading
      clearDiagLog();
      await user.click(screen.getByRole('tab', { name: 'page 02' }));
      await waitFor(() => {
        expect(screen.getByText('No artwork available')).toBeInTheDocument();
      });
      const diagEntries = getDiagEntries();
      expect(diagEntries).toHaveLength(1);
      expect(diagEntries[0].scope).toBe('playback');
      expect(diagEntries[0].level).toBe('warn');
      expect(diagEntries[0].message).toBe('file.read binary IPC failed');
      expect(diagEntries[0].detail).toBe('Disk read denied');

      // Visit pages 03..14 (12 more valid images) so page_01 (blob:lightbox-1) is evicted from 12-entry LRU
      for (let i = 3; i <= 14; i++) {
        const label = `page ${String(i).padStart(2, '0')}`;
        await user.click(screen.getByRole('tab', { name: label }));
        await waitFor(() => {
          expect(
            screen.getByRole('img', { name: `Deluxe Booklet — ${label}` }),
          ).toBeInTheDocument();
        });
      }
      expect(revoked).toContain('blob:lightbox-1');

      // Revisiting page_01 must re-fetch a fresh blob URL instead of showing revoked blob:lightbox-1
      await user.click(screen.getByRole('tab', { name: 'page 01' }));
      await waitFor(() => {
        const img = screen.getByRole('img', { name: 'Deluxe Booklet — page 01' });
        const src = img.getAttribute('src');
        expect(src).toBeTruthy();
        expect(src).not.toBe('blob:lightbox-1');
      });
    });
  });

  // (d) Ratings race & album cache invalidation
  describe('Track ratings race safety and cache invalidation', () => {
    it('prevents failed rating rollback on Track A from corrupting Track B in NowPlayingView', async () => {
      const user = userEvent.setup();
      const trackA = makeTrack({ path: 'C:\\Music\\RateA.flac', title: 'Track A', rating: 0 });
      const trackB = makeTrack({ path: 'C:\\Music\\RateB.flac', title: 'Track B', rating: 3 });

      const rateDeferred = createDeferred<{ success: boolean }>();
      fbMock.rating.get.mockImplementation(async (path: string) => ({
        success: true,
        rating: path === trackB.path ? 3 : 0,
      }));
      fbMock.rating.set.mockReturnValueOnce(rateDeferred.promise);

      const playerA = makePlayer({ track: trackA });
      const playerB = makePlayer({ track: trackB });

      const { container, rerender } = render(
        <NowPlayingView
          player={playerA}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />,
      );

      await user.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }));
      expect(container.querySelectorAll('.np-star-btn.is-filled')).toHaveLength(5);

      // Switch to Track B while Track A's rating.set is still pending
      rerender(
        <NowPlayingView
          player={playerB}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(container.querySelectorAll('.np-star-btn.is-filled')).toHaveLength(3);
      });

      // Now Track A's write fails -> Track B must keep its 3-star rating
      await act(async () => {
        rateDeferred.resolve({ success: false });
        await Promise.resolve();
      });

      expect(container.querySelectorAll('.np-star-btn.is-filled')).toHaveLength(3);
    });

    it('invalidates albumMetaCache on rating write so the new rating persists when reopening the album', async () => {
      const user = userEvent.setup();
      const track = makeTrack({
        path: 'C:\\Music\\Persist\\01.mp3',
        title: 'Persist Song',
        codec: 'MP3',
        rating: 0,
      });
      const album = makeAlbum('alb-persist', [track]);

      let storedRating = '';
      fbMock.titleformat.evalFieldsBatch.mockImplementation(async () => ({
        success: true,
        results: [
          {
            success: true,
            path: track.path,
            advisory: '',
            bitDepth: '',
            rating: storedRating,
          },
        ],
      }));
      fbMock.rating.set.mockImplementation(async (_p: string, nextRating: number) => {
        storedRating = String(nextRating);
        return { success: true };
      });

      const first = render(
        <AlbumDetailPanel
          album={album}
          currentTrack={null}
          isPlaying={false}
          cacheVersion={0}
          onClose={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);
      });

      await user.click(screen.getByRole('button', { name: 'Rate Persist Song 4 stars' }));
      await waitFor(() => {
        expect(fbMock.rating.set).toHaveBeenCalledWith(track.path, 4, undefined);
      });
      first.unmount();

      // Reopen the same album: albumMetaCache was invalidated, so evalFieldsBatch runs again and shows 4 stars
      const second = render(
        <AlbumDetailPanel
          album={album}
          currentTrack={null}
          isPlaying={false}
          cacheVersion={0}
          onClose={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);
        expect(second.container.querySelectorAll('.row-star-btn.is-filled')).toHaveLength(4);
      });
    });
  });

  // (e) Lyrics caching & online fetch reset
  describe('NowPlayingSidePanel & SyncedLyricsPanel', () => {
    it('does not cache empty lyrics when fb.lyrics.get returns { success: false }', async () => {
      const track = makeTrack({ path: 'C:\\Music\\LyricsErr\\01.flac', title: 'Error Track' });

      fbMock.lyrics.get.mockResolvedValueOnce({ success: false, error: 'IPC timeout' });
      fbMock.artwork.getLyrics.mockResolvedValueOnce({ success: true, available: false });

      const first = render(
        <NowPlayingSidePanel
          mode="lyrics"
          track={track}
          currentKey={track.path}
          queueItems={[]}
          playingListTracks={[]}
          playingPlaylistIndex={0}
          cacheVersion={0}
          onClearQueue={vi.fn(async () => {})}
          onSeek={vi.fn(async () => {})}
        />,
      );

      await screen.findByText(/No embedded or sidecar/);
      expect(fbMock.lyrics.get).toHaveBeenCalledTimes(1);
      first.unmount();

      // Second mount must retry fb.lyrics.get because the failed attempt was NOT cached
      fbMock.lyrics.get.mockResolvedValueOnce({
        success: true,
        available: true,
        source: 'file',
        lyrics: '[00:01.00]Recovered lyric line',
      });

      render(
        <NowPlayingSidePanel
          mode="lyrics"
          track={track}
          currentKey={track.path}
          queueItems={[]}
          playingListTracks={[]}
          playingPlaylistIndex={0}
          cacheVersion={0}
          onClearQueue={vi.fn(async () => {})}
          onSeek={vi.fn(async () => {})}
        />,
      );

      expect(await screen.findByText('Recovered lyric line')).toBeInTheDocument();
      expect(fbMock.lyrics.get).toHaveBeenCalledTimes(2);
    });

    it('resets fetchingOnline immediately on track change and ignores stale LRCLIB responses', async () => {
      const user = userEvent.setup();
      const trackA = makeTrack({ path: 'C:\\Music\\LrcA.flac', title: 'Song A' });
      const trackB = makeTrack({ path: 'C:\\Music\\LrcB.flac', title: 'Song B' });
      const onLyricsFetched = vi.fn();
      const pendingHttp = createDeferred<{ success: boolean; status: number; body: string }>();

      fbMock.http.get.mockReturnValueOnce(pendingHttp.promise);

      const { rerender } = render(
        <SyncedLyricsPanel
          track={trackA}
          lyricsText=""
          onSeek={vi.fn(async () => {})}
          onLyricsFetched={onLyricsFetched}
        />,
      );

      await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
      expect(screen.getByRole('button', { name: 'Searching LRCLIB…' })).toBeDisabled();

      // Switch to Track B while Track A's HTTP call is still pending
      rerender(
        <SyncedLyricsPanel
          track={trackB}
          lyricsText=""
          onSeek={vi.fn(async () => {})}
          onLyricsFetched={onLyricsFetched}
        />,
      );

      const fetchBtnB = screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' });
      expect(fetchBtnB).toBeEnabled();

      // Resolve Track A's stale HTTP response -> must be ignored
      await act(async () => {
        pendingHttp.resolve({
          success: true,
          status: 200,
          body: JSON.stringify({ syncedLyrics: '[00:05.00]Stale Song A lyric' }),
        });
        await Promise.resolve();
      });

      expect(onLyricsFetched).not.toHaveBeenCalled();
    });
  });

  // (f) Scrubber & sliders pointer safety
  describe('PlaybackScrubber, ThinSlider, and AlbumShowcaseCarousel pointer safety', () => {
    it('cancels PlaybackScrubber scrub on track change, ignores button:2, and clears on lostPointerCapture', () => {
      const onSeek = vi.fn(async () => {});
      const { rerender } = render(
        <PlaybackScrubber
          variant="bar"
          trackPath="C:\\Music\\S1.flac"
          trackSubsong={0}
          fallbackDuration={200}
          onSeek={onSeek}
        />,
      );

      const slider = screen.getByRole('slider', { name: 'Playback position' });
      vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        right: 200,
        bottom: 20,
        width: 200,
        height: 20,
        x: 0,
        y: 0,
        toJSON: () => {},
      });
      const setCapture = vi.fn();
      const releaseCapture = vi.fn();
      slider.setPointerCapture = setCapture;
      slider.hasPointerCapture = vi.fn(() => true);
      slider.releasePointerCapture = releaseCapture;

      // Secondary mouse button must be ignored
      fireEvent.pointerDown(slider, { button: 2, pointerId: 1, clientX: 100 });
      expect(slider).not.toHaveClass('is-scrubbing');
      expect(setCapture).not.toHaveBeenCalled();

      // Primary button begins scrub
      fireEvent.pointerDown(slider, { button: 0, pointerId: 2, clientX: 100 });
      expect(slider).toHaveClass('is-scrubbing');
      expect(setCapture).toHaveBeenCalledWith(2);

      // Track changes mid-scrub -> cancels scrub and releases capture; pointerUp must NOT call onSeek
      rerender(
        <PlaybackScrubber
          variant="bar"
          trackPath="C:\\Music\\S2.flac"
          trackSubsong={0}
          fallbackDuration={200}
          onSeek={onSeek}
        />,
      );
      expect(slider).not.toHaveClass('is-scrubbing');
      expect(releaseCapture).toHaveBeenCalledWith(2);
      fireEvent.pointerUp(slider, { button: 0, pointerId: 2, clientX: 150 });
      expect(onSeek).not.toHaveBeenCalled();

      // lostPointerCapture clears scrubbing state cleanly
      fireEvent.pointerDown(slider, { button: 0, pointerId: 3, clientX: 50 });
      expect(slider).toHaveClass('is-scrubbing');
      fireEvent.lostPointerCapture(slider);
      expect(slider).not.toHaveClass('is-scrubbing');
    });

    it('guards ThinSlider and AlbumShowcaseCarousel against button:2 and releases state on lostPointerCapture', () => {
      const onChange = vi.fn();
      render(<ThinSlider min={0} max={100} value={50} onChange={onChange} ariaLabel="Volume" />);
      const thinSlider = screen.getByRole('slider', { name: 'Volume' });
      vi.spyOn(thinSlider, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        right: 100,
        bottom: 10,
        width: 100,
        height: 10,
        x: 0,
        y: 0,
        toJSON: () => {},
      });
      thinSlider.setPointerCapture = vi.fn();
      thinSlider.hasPointerCapture = vi.fn(() => true);
      thinSlider.releasePointerCapture = vi.fn();

      fireEvent.pointerDown(thinSlider, { button: 2, pointerId: 1, clientX: 90 });
      expect(onChange).not.toHaveBeenCalled();
      expect(thinSlider).not.toHaveClass('is-dragging');

      fireEvent.pointerDown(thinSlider, { button: 0, pointerId: 2, clientX: 80 });
      expect(thinSlider).toHaveClass('is-dragging');
      expect(onChange).toHaveBeenCalledWith(80);
      fireEvent.lostPointerCapture(thinSlider);
      expect(thinSlider).not.toHaveClass('is-dragging');

      const albums = [
        makeAlbum('a1', [makeTrack({ path: 'C:\\1.flac', album: 'Alpha' })]),
        makeAlbum('a2', [makeTrack({ path: 'C:\\2.flac', album: 'Beta' })]),
      ];
      const { container } = render(
        <AlbumShowcaseCarousel
          albums={albums}
          sortMode="album-asc"
          playingAlbumKey={null}
          isPlaying={false}
          cacheVersion={0}
          onSelectAlbum={vi.fn()}
        />,
      );
      const track = container.querySelector<HTMLDivElement>('.showcase-scrub-track')!;
      track.setPointerCapture = vi.fn();
      track.hasPointerCapture = vi.fn(() => true);
      track.releasePointerCapture = vi.fn();

      fireEvent.pointerDown(track, { button: 2, pointerId: 1, clientX: 100 });
      expect(track).not.toHaveClass('is-dragging');

      fireEvent.pointerDown(track, { button: 0, pointerId: 2, clientX: 100 });
      expect(track).toHaveClass('is-dragging');
      fireEvent.lostPointerCapture(track);
      expect(track).not.toHaveClass('is-dragging');
    });
  });

  // (g) Focus trap & global shortcuts
  describe('Focus trap (ModalShell & ArtworkLightbox) and useGlobalShortcuts guards', () => {
    it('traps cyclic Tab/Shift+Tab inside ModalShell, preserves focus across onClose re-renders, and restores focus on close', async () => {
      const user = userEvent.setup();

      function ModalHarness() {
        const [open, setOpen] = useState(false);
        const [tick, setTick] = useState(0);
        return (
          <div>
            <button type="button" onClick={() => setOpen(true)}>
              Open Modal
            </button>
            <ModalShell
              isOpen={open}
              onClose={() => setOpen(false)}
              ariaLabel="Test Modal"
              cardClassName="test-card"
              kickerIcon={<span />}
              kickerText="Kicker"
              title="Test Title"
              closeAriaLabel="Close Test Modal"
            >
              <input aria-label="First input" />
              <button type="button" onClick={() => setTick((t) => t + 1)}>
                Rerender {tick}
              </button>
            </ModalShell>
          </div>
        );
      }

      render(<ModalHarness />);
      const trigger = screen.getByRole('button', { name: 'Open Modal' });
      trigger.focus();
      await user.click(trigger);

      const closeBtn = screen.getByRole('button', { name: 'Close Test Modal' });
      const firstInput = screen.getByLabelText('First input');
      const rerenderBtn = screen.getByRole('button', { name: /Rerender/ });

      // Focus input and trigger parent re-render with a fresh inline onClose: focus must NOT be stolen back to card
      firstInput.focus();
      expect(document.activeElement).toBe(firstInput);
      await user.click(rerenderBtn);
      expect(document.activeElement).toBe(rerenderBtn);

      // Tab from last focusable wraps to first focusable (closeBtn)
      fireEvent.keyDown(window, { key: 'Tab' });
      expect(document.activeElement).toBe(closeBtn);

      // Shift+Tab from first focusable wraps to last focusable (rerenderBtn)
      fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(rerenderBtn);

      // Escape closes modal and restores focus to trigger
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(document.activeElement).toBe(trigger);
    });

    it('traps Tab/Shift+Tab inside ArtworkLightbox and restores trigger focus on close', async () => {
      const user = userEvent.setup();
      fbMock.artwork.getFb2kUrlByPath.mockResolvedValue({
        success: true,
        available: true,
        dataUrl: 'fb2k://front',
      });
      fbMock.artwork.getAvailableArtwork.mockResolvedValue({ success: true, artworks: [] });
      fbMock.artwork.getFolderImages.mockResolvedValue({
        success: true,
        images: [{ name: 'back.jpg', path: 'C:\\Album\\back.jpg', size: 1000 }],
      });

      function LightboxHarness() {
        const [open, setOpen] = useState(false);
        return (
          <div>
            <button type="button" onClick={() => setOpen(true)}>
              Open Artwork
            </button>
            <ArtworkLightbox
              isOpen={open}
              trackPath="C:\\Album\\01.flac"
              initialCoverUrl="blob:front"
              albumTitle="Kind of Blue"
              onClose={() => setOpen(false)}
            />
          </div>
        );
      }

      render(<LightboxHarness />);
      const trigger = screen.getByRole('button', { name: 'Open Artwork' });
      trigger.focus();
      await user.click(trigger);

      await waitFor(() => {
        expect(screen.getAllByRole('tab')).toHaveLength(2);
      });

      const closeBtn = screen.getByRole('button', { name: 'Close artwork viewer' });
      const tabs = screen.getAllByRole('tab');
      const lastFocusable = tabs[tabs.length - 1];

      lastFocusable.focus();
      fireEvent.keyDown(window, { key: 'Tab' });
      expect(document.activeElement).toBe(closeBtn);

      fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(lastFocusable);

      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(document.activeElement).toBe(trigger);
    });

    it('ignores Ctrl+F when a modal is open, guards Space on interactive controls, and stops Space propagation in Sidebar', () => {
      const player = makePlayer();
      const triggerSearch = vi.fn();
      const setSidebarOpen = vi.fn();
      const onSelectFilter = vi.fn();
      const album = makeAlbum('a1', [makeTrack({ genre: 'Jazz' })]);

      function ShortcutHarness({ anyModalOpen }: { anyModalOpen: boolean }) {
        const inputRef = useRef<HTMLInputElement>(null);
        useGlobalShortcuts({
          player,
          activeTab: 'library',
          setActiveTab: vi.fn(),
          setSidebarOpen,
          triggerSidebarSearch: triggerSearch,
          searchInputRef: inputRef,
          searchInput: '',
          setSearchInput: vi.fn(),
          selectedAlbumId: null,
          setSelectedAlbumId: vi.fn(),
          activeFilter: null,
          setActiveFilter: vi.fn(),
          audioConsoleOpen: false,
          setAudioConsoleOpen: vi.fn(),
          anyModalOpen,
        });

        return (
          <div>
            <button type="button">Native Button</button>
            <div role="switch" aria-checked="false" tabIndex={0}>
              Toggle Switch
            </div>
            <div data-testid="neutral-surface" tabIndex={0}>
              Canvas
            </div>
            <Sidebar
              isOpen
              activeTab="library"
              onTabChange={vi.fn()}
              onToggleSidebar={vi.fn()}
              mode="audio"
              onModeChange={vi.fn()}
              rawAlbums={[album]}
              albums={[album]}
              selectedAlbumId={null}
              activeFilter={null}
              playingAlbumKey={null}
              playingArtistKey={null}
              isPlayingNow={false}
              cacheVersion={0}
              searchQuery=""
              onSearchChange={vi.fn()}
              searchInputRef={inputRef}
              searchOpenRequest={false}
              onConsumeSearchOpenRequest={vi.fn()}
              onSelectAll={vi.fn()}
              onSelectAlbum={vi.fn()}
              onSelectFilter={onSelectFilter}
            />
          </div>
        );
      }

      const { rerender } = render(<ShortcutHarness anyModalOpen />);

      // Ctrl+F must be ignored when anyModalOpen === true
      fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
      expect(triggerSearch).not.toHaveBeenCalled();
      expect(setSidebarOpen).not.toHaveBeenCalled();

      // Close modal -> Ctrl+F works
      rerender(<ShortcutHarness anyModalOpen={false} />);
      fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
      expect(triggerSearch).toHaveBeenCalledTimes(1);
      expect(setSidebarOpen).toHaveBeenCalledWith(true);

      // Space on native button or role="switch" or with Ctrl modifier must NOT toggle play/pause
      fireEvent.keyDown(screen.getByRole('button', { name: 'Native Button' }), {
        key: ' ',
        code: 'Space',
      });
      fireEvent.keyDown(screen.getByRole('switch'), { key: ' ', code: 'Space' });
      fireEvent.keyDown(screen.getByTestId('neutral-surface'), {
        key: ' ',
        code: 'Space',
        ctrlKey: true,
      });
      expect(player.togglePlayPause).not.toHaveBeenCalled();

      // Space on a Sidebar role="button" item selects filter AND stops propagation (no global togglePlayPause)
      const audioFacetRow = screen.getByText('CD Quality').closest('[role="button"]')!;
      fireEvent.keyDown(audioFacetRow, { key: ' ', code: 'Space' });
      expect(onSelectFilter).toHaveBeenCalledTimes(1);
      expect(player.togglePlayPause).not.toHaveBeenCalled();

      // TM-041 / kill 11.7E:M11: real click on Sidebar filter row invokes onSelectFilter with exact filter object
      onSelectFilter.mockClear();
      fireEvent.click(audioFacetRow);
      expect(onSelectFilter).toHaveBeenCalledTimes(1);
      expect(onSelectFilter).toHaveBeenCalledWith({
        type: 'quality',
        value: '16bit',
        label: 'CD Quality',
      });

      // Plain Space on non-interactive surface toggles play/pause
      fireEvent.keyDown(screen.getByTestId('neutral-surface'), { key: ' ', code: 'Space' });
      expect(player.togglePlayPause).toHaveBeenCalledTimes(1);
    });

    it.each(['input', 'textarea', 'select', 'contenteditable'] as const)(
      '[EM-085/TM-063] suppresses mute and Escape view-dismissal when focused inside %s',
      (kind) => {
        const player = makePlayer();
        const setActiveTab = vi.fn();
        const setSidebarOpen = vi.fn();
        const triggerSidebarSearch = vi.fn();
        const setSearchInput = vi.fn();
        const setSelectedAlbumId = vi.fn();
        const setActiveFilter = vi.fn();
        const setAudioConsoleOpen = vi.fn();

        function TypingGuardHarness() {
          const searchRef = useRef<HTMLInputElement>(null);
          useGlobalShortcuts({
            player,
            activeTab: 'now-playing',
            setActiveTab,
            setSidebarOpen,
            triggerSidebarSearch,
            searchInputRef: searchRef,
            searchInput: 'miles',
            setSearchInput,
            selectedAlbumId: 'alb-1',
            setSelectedAlbumId,
            activeFilter: { type: 'genre', value: 'jazz', label: 'Jazz' },
            setActiveFilter,
            audioConsoleOpen: true,
            setAudioConsoleOpen,
            anyModalOpen: false,
          });
          return (
            <div>
              <input ref={searchRef} data-testid="guard-search" />
              {kind === 'input' && <input data-testid="guard-target" />}
              {kind === 'textarea' && <textarea data-testid="guard-target" />}
              {kind === 'select' && (
                <select data-testid="guard-target">
                  <option value="a">A</option>
                </select>
              )}
              {kind === 'contenteditable' && (
                <div contentEditable suppressContentEditableWarning data-testid="guard-target" />
              )}
            </div>
          );
        }

        render(<TypingGuardHarness />);
        const target = screen.getByTestId('guard-target');
        target.focus();
        fireEvent.keyDown(target, { key: 'm' });
        fireEvent.keyDown(target, { key: 'Escape' });

        expect(player.toggleMute).not.toHaveBeenCalled();
        expect(setAudioConsoleOpen).not.toHaveBeenCalled();
        expect(setActiveTab).not.toHaveBeenCalled();
        expect(setSelectedAlbumId).not.toHaveBeenCalled();
        expect(setActiveFilter).not.toHaveBeenCalled();

        // Positive control: Escape inside searchInputRef still clears & blurs
        const searchEl = screen.getByTestId('guard-search') as HTMLInputElement;
        searchEl.focus();
        fireEvent.keyDown(searchEl, { key: 'Escape' });
        expect(setSearchInput).toHaveBeenCalledWith('');
      },
    );

    it('[EM-081] uses trackKey(player.playback.track) on all 3 App.tsx ErrorBoundary resetKeys and resets across CUE subsongs', () => {
      const appSrc = readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');
      const trackLabels = ['Now Playing', 'Spectral Audit', 'Metadata Editor'];
      for (const label of trackLabels) {
        const match = appSrc.match(
          new RegExp(`<ErrorBoundary\\b[^>]*label="${label}"[^>]*resetKey=\\{([^}]+)\\}`),
        );
        expect(match, `Expected ErrorBoundary for "${label}" with resetKey`).not.toBeNull();
        expect(match![1].trim()).toContain('trackKey(player.playback.track)');
        expect(match![1].trim()).not.toContain('player.playback.track?.path');
      }

      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      function Bomb({ shouldThrow }: { shouldThrow: boolean }): React.ReactElement {
        if (shouldThrow) throw new Error('Subsong render boom');
        return <div>Recovered</div>;
      }

      const { rerender } = render(
        <ErrorBoundary
          label="Now Playing"
          resetKey={trackKey({ path: 'C:\\Music\\Album.cue', subsong: 1 })}
        >
          <Bomb shouldThrow />
        </ErrorBoundary>,
      );
      expect(screen.getByRole('alert')).toBeInTheDocument();

      rerender(
        <ErrorBoundary
          label="Now Playing"
          resetKey={trackKey({ path: 'C:\\Music\\Album.cue', subsong: 2 })}
        >
          <Bomb shouldThrow={false} />
        </ErrorBoundary>,
      );
      expect(screen.getByText('Recovered')).toBeInTheDocument();
      spy.mockRestore();
    });

    it('handles transport/tab/escape/mouse-back shortcuts, typing/slider guards, and volumeStore helpers', async () => {
      const player = makePlayer();
      const setActiveTab = vi.fn();
      const setSidebarOpen = vi.fn();
      const triggerSidebarSearch = vi.fn();
      const setSearchInput = vi.fn();
      const setSelectedAlbumId = vi.fn();
      const setActiveFilter = vi.fn();
      const setAudioConsoleOpen = vi.fn();

      playbackClock.sync({ position: 30, duration: 200, playing: false });
      syncVolumeState({ volume: 80, volumeDb: -4, isMuted: false });
      expect(isUnityVolume(getVolumeSnapshot())).toBe(false);
      // Non-finite values preserve previous snapshot cleanly
      syncVolumeState({ volume: Number.NaN, volumeDb: Number.POSITIVE_INFINITY });
      expect(getVolumeSnapshot()).toEqual({ volume: 80, volumeDb: -4, isMuted: false });
      expect(stepVolume({ volume: 50, isMuted: true }, player.setVolume, 2)).toBe(2);
      expect(isUnityVolume({ volume: 100, volumeDb: 0, isMuted: false })).toBe(true);

      interface HarnessProps {
        activeTab: 'library' | 'playlists' | 'now-playing';
        audioConsoleOpen: boolean;
        selectedAlbumId: string | null;
        activeFilter: { type: 'genre'; value: string; label: string } | null;
        searchInput: string;
        anyModalOpen: boolean;
      }

      function FullShortcutHarness(props: HarnessProps) {
        const searchRef = useRef<HTMLInputElement>(null);
        useGlobalShortcuts({
          player,
          activeTab: props.activeTab,
          setActiveTab,
          setSidebarOpen,
          triggerSidebarSearch,
          searchInputRef: searchRef,
          searchInput: props.searchInput,
          setSearchInput,
          selectedAlbumId: props.selectedAlbumId,
          setSelectedAlbumId,
          activeFilter: props.activeFilter,
          setActiveFilter,
          audioConsoleOpen: props.audioConsoleOpen,
          setAudioConsoleOpen,
          anyModalOpen: props.anyModalOpen,
        });
        return (
          <div>
            <input ref={searchRef} data-testid="shortcut-search" />
            <div role="slider" tabIndex={0} data-testid="shortcut-slider" />
            <div tabIndex={0} data-testid="shortcut-body" />
          </div>
        );
      }

      const baseProps: HarnessProps = {
        activeTab: 'library',
        audioConsoleOpen: false,
        selectedAlbumId: null,
        activeFilter: null,
        searchInput: 'miles',
        anyModalOpen: false,
      };
      const { rerender } = render(<FullShortcutHarness {...baseProps} />);
      const body = screen.getByTestId('shortcut-body');

      // Transport, volume, mute, tabs, mini-player, fullscreen
      fireEvent.keyDown(body, { key: 'ArrowRight', ctrlKey: true });
      fireEvent.keyDown(body, { key: 'ArrowLeft', ctrlKey: true });
      fireEvent.keyDown(body, { key: 'ArrowRight' });
      fireEvent.keyDown(body, { key: 'ArrowLeft' });
      fireEvent.keyDown(body, { key: 'ArrowUp' });
      fireEvent.keyDown(body, { key: 'ArrowDown' });
      fireEvent.keyDown(body, { key: 'm' });
      fireEvent.keyDown(body, { key: '1' });
      fireEvent.keyDown(body, { key: '2' });
      fireEvent.keyDown(body, { key: '3' });
      fireEvent.keyDown(body, { key: 'F11' });
      fireEvent.keyDown(body, { key: 'm', ctrlKey: true, shiftKey: true });

      expect(fbMock.ui.toggleFullscreen).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(fbMock.ui.createPopup).toHaveBeenCalledTimes(1);
      });

      expect(player.nextTrack).toHaveBeenCalledTimes(1);
      expect(player.prevTrack).toHaveBeenCalledTimes(1);
      expect(player.seekTo).toHaveBeenCalledWith(35);
      expect(player.seekTo).toHaveBeenCalledWith(25);
      expect(player.setVolume).toHaveBeenCalledWith(82);
      expect(player.setVolume).toHaveBeenCalledWith(78);
      expect(player.toggleMute).toHaveBeenCalledTimes(1);
      expect(setActiveTab).toHaveBeenCalledWith('library');
      expect(setActiveTab).toHaveBeenCalledWith('playlists');
      expect(setActiveTab).toHaveBeenCalledWith('now-playing');

      // Typing in input or focusing slider suppresses arrow/mute shortcuts
      vi.mocked(player.toggleMute).mockClear();
      vi.mocked(player.seekTo).mockClear();
      fireEvent.keyDown(screen.getByTestId('shortcut-search'), { key: 'm' });
      fireEvent.keyDown(screen.getByTestId('shortcut-slider'), { key: 'ArrowRight' });
      expect(player.toggleMute).not.toHaveBeenCalled();
      expect(player.seekTo).not.toHaveBeenCalled();

      // Escape cascade: search focus -> audioConsole -> now-playing -> selectedAlbum -> activeFilter
      const searchEl = screen.getByTestId('shortcut-search') as HTMLInputElement;
      searchEl.focus();
      fireEvent.keyDown(searchEl, { key: 'Escape' });
      expect(setSearchInput).toHaveBeenCalledWith('');

      rerender(<FullShortcutHarness {...baseProps} audioConsoleOpen />);
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(setAudioConsoleOpen).toHaveBeenCalledWith(false);

      setActiveTab.mockClear();
      rerender(<FullShortcutHarness {...baseProps} activeTab="now-playing" />);
      fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
      expect(setActiveTab).toHaveBeenCalledWith('library');
      setActiveTab.mockClear();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(setActiveTab).toHaveBeenCalledWith('library');

      rerender(<FullShortcutHarness {...baseProps} selectedAlbumId="alb-1" />);
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(setSelectedAlbumId).toHaveBeenCalledWith(null);

      rerender(
        <FullShortcutHarness
          {...baseProps}
          activeFilter={{ type: 'genre', value: 'jazz', label: 'Jazz' }}
        />,
      );
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(setActiveFilter).toHaveBeenCalledWith(null);

      // Mouse back button (button === 3) cascade and modal guard
      setActiveTab.mockClear();
      setSelectedAlbumId.mockClear();
      setActiveFilter.mockClear();
      rerender(<FullShortcutHarness {...baseProps} activeTab="playlists" />);
      fireEvent.mouseUp(window, { button: 3 });
      expect(setActiveTab).toHaveBeenCalledWith('library');

      rerender(<FullShortcutHarness {...baseProps} selectedAlbumId="alb-2" />);
      fireEvent.mouseUp(window, { button: 3 });
      expect(setSelectedAlbumId).toHaveBeenCalledWith(null);

      rerender(
        <FullShortcutHarness
          {...baseProps}
          activeFilter={{ type: 'genre', value: 'jazz', label: 'Jazz' }}
        />,
      );
      fireEvent.mouseUp(window, { button: 3 });
      expect(setActiveFilter).toHaveBeenCalledWith(null);

      setSelectedAlbumId.mockClear();
      rerender(<FullShortcutHarness {...baseProps} selectedAlbumId="alb-3" anyModalOpen />);
      fireEvent.mouseUp(window, { button: 3 });
      expect(setSelectedAlbumId).not.toHaveBeenCalled();
    });
  });
});

function parseZTokens(css: string): Map<string, number> {
  const tokens = new Map<string, number>();
  const re = /(--z-[a-z-]+)\s*:\s*(\d+)\s*;/g;
  for (const match of css.matchAll(re)) {
    tokens.set(match[1], Number(match[2]));
  }
  return tokens;
}

function resolveSelectorZIndex(css: string, selector: string, tokens: Map<string, number>): number {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ruleRe = new RegExp(`(^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'm');
  const match = css.match(ruleRe);
  expect(match, `Expected CSS rule for ${selector}`).not.toBeNull();
  const body = match![2];
  const zMatch = body.match(/z-index\s*:\s*([^;]+);/);
  expect(zMatch, `Expected z-index declaration in ${selector}`).not.toBeNull();
  const raw = zMatch![1].trim();
  const varMatch = raw.match(/^var\((--z-[a-z-]+)\)$/);
  expect(varMatch, `Expected z-index token var(--z-*) in ${selector}, got "${raw}"`).not.toBeNull();
  const val = tokens.get(varMatch![1]);
  expect(val, `Expected token ${varMatch![1]} in base.css`).toBeTypeOf('number');
  return val!;
}

describe('Bloque 6 CSS architecture & NowPlaying popover stacking regressions', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    playbackClock.sync({ playing: false, position: 0, duration: 240 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('closes audioConsoleOpen when opening Volume or Output popovers in NowPlayingView and preserves useDismissable', async () => {
    const user = userEvent.setup();
    const onCloseAudioConsole = vi.fn();
    const player = makePlayer({ track: makeTrack({ title: 'Stacking Track' }) });

    function NowPlayingHarness() {
      const [consoleOpen, setConsoleOpen] = useState(true);
      return (
        <div>
          <span data-testid="console-state">{consoleOpen ? 'open' : 'closed'}</span>
          <button type="button" onClick={() => setConsoleOpen(true)}>
            Reopen Console
          </button>
          <NowPlayingView
            player={player}
            cacheVersion={0}
            audioConsoleOpen={consoleOpen}
            onToggleAudioConsole={() => setConsoleOpen((v) => !v)}
            onCloseAudioConsole={() => {
              onCloseAudioConsole();
              setConsoleOpen(false);
            }}
            outputPopoverRequest={null}
            onConsumeOutputPopoverRequest={vi.fn()}
          />
        </div>
      );
    }

    const { container } = render(<NowPlayingHarness />);
    expect(screen.getByTestId('console-state')).toHaveTextContent('open');

    // Opening Volume popover must close AudioConsole
    await user.click(screen.getByRole('button', { name: 'Volume control' }));
    expect(container.querySelector('.np-vol-popover')).not.toBeNull();
    expect(screen.getByTestId('console-state')).toHaveTextContent('closed');
    expect(onCloseAudioConsole).toHaveBeenCalledTimes(1);

    // Escape dismisses Volume popover via useDismissable
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(container.querySelector('.np-vol-popover')).toBeNull();

    // Reopen AudioConsole, then open Output Device popover -> closes AudioConsole
    await user.click(screen.getByRole('button', { name: 'Reopen Console' }));
    expect(screen.getByTestId('console-state')).toHaveTextContent('open');

    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    expect(container.querySelector('.output-popover')).not.toBeNull();
    expect(screen.getByTestId('console-state')).toHaveTextContent('closed');
    expect(onCloseAudioConsole).toHaveBeenCalledTimes(2);

    // Escape dismisses Output popover via useDismissable
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(container.querySelector('.output-popover')).toBeNull();
  });

  it('preserves data-no-drag="true" on .mini-win-actions in MiniPlayerView horizontal and square modes', async () => {
    const user = userEvent.setup();
    window.localStorage.removeItem('atelier.miniMode');

    const { container } = render(<MiniPlayerView />);
    const horizActions = container.querySelector('.mini-win-actions');
    expect(horizActions).not.toBeNull();
    expect(horizActions).toHaveAttribute('data-no-drag', 'true');

    await user.click(screen.getByRole('button', { name: 'Toggle Mini Player layout' }));
    const squareActions = container.querySelector('.mini-win-actions');
    expect(squareActions).not.toBeNull();
    expect(squareActions).toHaveAttribute('data-no-drag', 'true');
  });

  it('defines global --z-* tokens and keeps .toast-pill strictly above modals, studio overlay, lightbox, and DnD overlay', () => {
    const baseCss = readStyleSheet('base.css');
    const playerbarCss = readStyleSheet('playerbar.css');
    const modalsCss = readStyleSheet('modals.css');
    const lyricsLightboxCss = readStyleSheet('lyrics-lightbox.css');
    const analyzerCss = readStyleSheet('analyzer.css');
    const signalPathCss = readStyleSheet('signal-path.css');
    const libraryCss = readStyleSheet('library.css');
    const desktopExtensionsCss = readStyleSheet('desktop-extensions.css');

    const tokens = parseZTokens(baseCss);
    expect(Object.fromEntries(tokens)).toEqual({
      '--z-stage': 1,
      '--z-sidebar': 15,
      '--z-now-playing': 30,
      '--z-overlay-console': 45,
      '--z-playerbar': 45,
      '--z-titlebar': 60,
      '--z-popover': 120,
      '--z-studio': 260,
      '--z-modal': 300,
      '--z-dnd': 400,
      '--z-toast': 500,
    });

    const toastZ = resolveSelectorZIndex(playerbarCss, '.toast-pill', tokens);
    const dndZ = resolveSelectorZIndex(modalsCss, '.dnd-overlay', tokens);
    const modalZ = resolveSelectorZIndex(modalsCss, '.modal-backdrop', tokens);
    const lightboxZ = resolveSelectorZIndex(lyricsLightboxCss, '.lightbox-backdrop', tokens);
    const studioZ = resolveSelectorZIndex(analyzerCss, '.studio-stage-overlay', tokens);
    const playerBarZ = resolveSelectorZIndex(playerbarCss, '.player-bar', tokens);
    const overlayConsoleZ = resolveSelectorZIndex(
      signalPathCss,
      '.audio-console.is-overlay',
      tokens,
    );
    const dockedConsoleZ = resolveSelectorZIndex(signalPathCss, '.audio-console.is-docked', tokens);
    const titlebarZ = resolveSelectorZIndex(baseCss, '.titlebar', tokens);
    const npOverlayZ = resolveSelectorZIndex(baseCss, '.now-playing-overlay', tokens);
    const sortMenuZ = resolveSelectorZIndex(libraryCss, '.sort-dropdown-menu', tokens);
    const viewOptsZ = resolveSelectorZIndex(libraryCss, '.view-options-menu', tokens);
    const npVolPopZ = resolveSelectorZIndex(desktopExtensionsCss, '.np-vol-popover', tokens);

    expect(toastZ).toBe(500);
    expect(toastZ).toBeGreaterThan(dndZ);
    expect(toastZ).toBeGreaterThan(modalZ);
    expect(toastZ).toBeGreaterThan(lightboxZ);
    expect(toastZ).toBeGreaterThan(studioZ);
    expect(playerBarZ).toBe(45);
    expect(overlayConsoleZ).toBe(45);
    expect(dockedConsoleZ).toBe(15);
    expect(titlebarZ).toBe(60);
    expect(npOverlayZ).toBe(30);
    expect(sortMenuZ).toBe(120);
    expect(viewOptsZ).toBe(120);
    expect(npVolPopZ).toBe(120);
  });

  it('removes colliding playlist rules from desktop-extensions.css and enforces minmax(0, ...) tracks in playlists.css', () => {
    const desktopExtensionsCss = readStyleSheet('desktop-extensions.css');
    const playlistsCss = readStyleSheet('playlists.css');

    expect(desktopExtensionsCss).not.toMatch(/\.pl-track-row\.is-editable\b/);
    expect(desktopExtensionsCss).not.toMatch(/\.pl-row-controls\b/);

    const rowRule = getCssRuleBody(playlistsCss, '.pl-track-row');
    expect(getCssDeclaration(rowRule, 'grid-template-columns')).toBe(
      '36px 38px minmax(0, 1.8fr) minmax(0, 1.1fr) auto 52px',
    );
    const editableRowRule = getCssRuleBody(playlistsCss, '.pl-track-row.is-editable');
    expect(getCssDeclaration(editableRowRule, 'grid-template-columns')).toBe(
      '36px 38px minmax(0, 1.8fr) minmax(0, 1.1fr) auto 50px 76px',
    );
  });

  it('defines compact MiniPlayer positioning/breakpoints, NowPlaying side-panel responsiveness, and bounded Library popovers', () => {
    const miniPlayerCss = readStyleSheet('mini-player.css');
    const nowPlayingCss = readStyleSheet('now-playing.css');
    const libraryCss = readStyleSheet('library.css');

    const miniActionsRule = getCssRuleBody(
      miniPlayerCss,
      '.mini-player-shell.is-horizontal .mini-win-actions',
    );
    expect(getCssDeclaration(miniActionsRule, 'position')).toBe('absolute');
    expect(getCssDeclaration(miniActionsRule, 'top')).toBe('8px');
    expect(getCssDeclaration(miniActionsRule, 'right')).toBe('8px');
    expect(getCssDeclaration(miniActionsRule, 'z-index')).toBe('5');
    expect(miniPlayerCss).toContain('@media (max-width: 340px)');
    expect(miniPlayerCss).toContain('@media (max-width: 280px)');
    expect(miniPlayerCss).toContain('@media (max-height: 180px)');

    expect(nowPlayingCss).toMatch(/\.np-side-panel\s*\{[^}]*min-width:\s*0;/s);
    expect(nowPlayingCss).toMatch(/@media \(max-width:\s*960px\)[\s\S]*?\.np-content\.has-side/);
    expect(nowPlayingCss).toMatch(/@media \(max-width:\s*720px\)[\s\S]*?\.np-content\.has-side/);

    expect(libraryCss).toMatch(
      /\.sort-dropdown-menu-scroll\s*\{[^}]*max-height:\s*calc\(100vh - var\(--playerbar-offset\) - 120px\);[^}]*overflow-y:\s*auto;/s,
    );
    expect(libraryCss).toMatch(
      /\.view-options-menu-scroll\s*\{[^}]*max-height:\s*calc\(100vh - var\(--playerbar-offset\) - 120px\);[^}]*overflow-y:\s*auto;/s,
    );
  });
});

describe('Bloque 7 GPU compositor, scrubber transforms, A11y & reduced-motion regressions', () => {
  beforeEach(async () => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    clearAlbumExtraMetaCache();
    await clearWaveformCache();
    setScrubberMode('bar', 'minimal');
    setScrubberMode('now-playing', 'minimal');
    playbackClock.sync({ playing: false, position: 60, duration: 240 });
    ambientThumbUrlOverride.mockReset();
    artworkOverride.mockReset();
    waveformOverride.mockReset();
  });

  afterEach(async () => {
    ambientThumbUrlOverride.mockReset();
    artworkOverride.mockReset();
    waveformOverride.mockReset();
    setScrubberMode('bar', 'minimal');
    setScrubberMode('now-playing', 'waveform');
    await clearWaveformCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // (a) Mock of useAmbientThumbUrl confirming the 4 remaining blurred backdrop/glow views never render raw 720/1400px URLs and AlbumDetailPanel omits .album-hero-glow
  it('routes the 4 blurred backdrop/glow views through useAmbientThumbUrl, omits .album-hero-glow in AlbumDetailPanel, and clears Showcase bgPair when cover becomes null', async () => {
    const RAW_COVER = 'blob:raw-1400px-cover';
    const THUMB_COVER = 'data:image/jpeg;base64,preblurred-96px';

    artworkOverride.mockImplementation((p) => (p ? RAW_COVER : null));
    ambientThumbUrlOverride.mockImplementation((src) => (src ? THUMB_COVER : null));

    // 1. MiniPlayerView (horizontal backdrop)
    window.localStorage.removeItem('atelier.miniMode');
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: true,
      track: makeTrack({ path: 'C:\\Music\\Mini.flac', title: 'Mini Track' }),
    });
    vi.spyOn(artworkCache, 'getCurrentHighResInfo').mockResolvedValue({
      url: RAW_COVER,
      isHiRes: true,
    });
    const miniRender = render(<MiniPlayerView />);
    await waitFor(() => {
      const miniBg = miniRender.container.querySelector<HTMLImageElement>('.mini-bg-art');
      expect(miniBg).not.toBeNull();
      expect(miniBg?.getAttribute('src')).toBe(THUMB_COVER);
      expect(miniBg?.getAttribute('src')).not.toBe(RAW_COVER);
    });
    miniRender.unmount();

    // 2. AlbumShowcaseCarousel (backdrop + center glow + clearing bgPair.curr on focusedCoverUrl === null)
    const albums = [
      makeAlbum('sc-1', [makeTrack({ path: 'C:\\Music\\SC1.flac', album: 'Showcase One' })]),
    ];
    const showcaseRender = render(
      <AlbumShowcaseCarousel
        albums={albums}
        sortMode="album-asc"
        playingAlbumKey={null}
        isPlaying={false}
        cacheVersion={0}
        onSelectAlbum={vi.fn()}
      />,
    );
    await waitFor(() => {
      const bgCurr = showcaseRender.container.querySelector<HTMLImageElement>(
        '.showcase-bg-img.is-curr',
      );
      const glow =
        showcaseRender.container.querySelector<HTMLImageElement>('.showcase-center-glow');
      expect(bgCurr?.getAttribute('src')).toBe(THUMB_COVER);
      expect(glow?.getAttribute('src')).toBe(THUMB_COVER);
      expect(bgCurr?.getAttribute('src')).not.toBe(RAW_COVER);
      expect(glow?.getAttribute('src')).not.toBe(RAW_COVER);
    });

    // When focusedCoverUrl becomes null, bgPair.curr must clear
    artworkOverride.mockImplementation(() => null);
    showcaseRender.rerender(
      <AlbumShowcaseCarousel
        albums={albums}
        sortMode="album-asc"
        playingAlbumKey={null}
        isPlaying={false}
        cacheVersion={1}
        onSelectAlbum={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(showcaseRender.container.querySelector('.showcase-bg-img.is-curr')).toBeNull();
      expect(showcaseRender.container.querySelector('.showcase-center-glow')).toBeNull();
    });
    showcaseRender.unmount();

    // Restore artwork mock for remaining 3 views
    artworkOverride.mockImplementation((p) => (p ? RAW_COVER : null));

    // 3. PlaylistsView (.pl-backdrop-img) + 4. PlaylistHero (.pl-hero-art-glow)
    const pl = makePlaylist();
    fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
    fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 1 });
    fbMock.playlist.getTracks.mockResolvedValue({
      success: true,
      tracks: [makePlaylistTrack({ path: 'C:\\Music\\PL1.flac' })],
    });
    const plRender = render(
      <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
    );
    await waitFor(() => {
      const plBg = plRender.container.querySelector<HTMLImageElement>('.pl-backdrop-img');
      const plGlow = plRender.container.querySelector<HTMLImageElement>('.pl-hero-art-glow');
      expect(plBg?.getAttribute('src')).toBe(THUMB_COVER);
      expect(plGlow?.getAttribute('src')).toBe(THUMB_COVER);
      expect(plBg?.getAttribute('src')).not.toBe(RAW_COVER);
      expect(plGlow?.getAttribute('src')).not.toBe(RAW_COVER);
    });
    plRender.unmount();

    // Standalone PlaylistHero check as well
    const heroRender = render(
      <PlaylistHero
        playlist={pl}
        isLibAuto={false}
        trackCount={1}
        totalSec={300}
        collagePaths={['C:\\Music\\PL1.flac']}
        leadCoverUrl={RAW_COVER}
        cacheVersion={0}
        onPlay={vi.fn()}
        onShuffle={vi.fn()}
        onRename={vi.fn(async () => {})}
        onDuplicate={vi.fn(async () => {})}
        onDelete={vi.fn(async () => {})}
      />,
    );
    const standaloneGlow =
      heroRender.container.querySelector<HTMLImageElement>('.pl-hero-art-glow');
    expect(standaloneGlow?.getAttribute('src')).toBe(THUMB_COVER);
    expect(standaloneGlow?.getAttribute('src')).not.toBe(RAW_COVER);
    heroRender.unmount();

    // 5. AlbumDetailPanel omits the shifted .album-hero-glow halo (Ola 1C.5)
    const detailAlbum = makeAlbum('ad-1', [
      makeTrack({ path: 'C:\\Music\\AD1.flac', album: 'Detail Album' }),
    ]);
    const detailRender = render(
      <AlbumDetailPanel
        album={detailAlbum}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onClose={vi.fn()}
      />,
    );
    const detailGlow = detailRender.container.querySelector<HTMLImageElement>('.album-hero-glow');
    expect(detailGlow).toBeNull();
    detailRender.unmount();
  });

  // (b) PlaybackScrubber applies transform: scaleX(...) and translate3d(...) instead of width/left
  it('renders PlaybackScrubber fills with transform: scaleX(...) and playhead/thumb with translate3d(...) in minimal and waveform modes', async () => {
    const observed = new Map<Element, ResizeObserverCallback>();
    class MockRO {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        observed.set(el, this.cb);
      }
      unobserve(el: Element) {
        observed.delete(el);
      }
      disconnect() {
        observed.clear();
      }
    }
    vi.stubGlobal('ResizeObserver', MockRO);

    // 1. Minimal bar mode at 25% progress (60 / 240)
    playbackClock.sync({ playing: false, position: 60, duration: 240 });
    const barRender = render(
      <PlaybackScrubber
        variant="bar"
        trackPath="C:\\Music\\GPU.flac"
        trackSubsong={0}
        fallbackDuration={240}
        onSeek={vi.fn(async () => {})}
      />,
    );
    const barProgress = barRender.container.querySelector<HTMLDivElement>('.pb-progress')!;
    const barFill = barRender.container.querySelector<HTMLDivElement>('.pb-progress-fill')!;
    const barThumb = barRender.container.querySelector<HTMLDivElement>('.pb-progress-thumb')!;

    // When trackWidth === 0, fill still uses scaleX and thumb falls back to left
    expect(barFill.style.transform).toBe('scaleX(0.25000)');
    expect(barFill.style.width).toBe('');
    expect(barThumb.style.left).toBe('25.000%');

    // Measure width = 400px via ResizeObserver -> thumb switches to translate3d(100.00px, ...)
    Object.defineProperty(barProgress, 'clientWidth', { value: 400, configurable: true });
    act(() => {
      observed.get(barProgress)?.([], {} as ResizeObserver);
    });
    expect(barThumb.style.transform).toContain('translate3d(100.00px, -50%, 0)');
    expect(barThumb.style.left).toBe('');
    barRender.unmount();

    // 2. Minimal now-playing mode at 50% progress (120 / 240)
    playbackClock.sync({ playing: false, position: 120, duration: 240 });
    const npRender = render(
      <PlaybackScrubber
        variant="now-playing"
        trackPath="C:\\Music\\GPU.flac"
        trackSubsong={0}
        fallbackDuration={240}
        onSeek={vi.fn(async () => {})}
      />,
    );
    const npFill = npRender.container.querySelector<HTMLDivElement>('.np-progress-fill')!;
    expect(npFill.style.transform).toBe('scaleX(0.50000)');
    expect(npFill.style.width).toBe('');
    npRender.unmount();

    // 3. Waveform mode at 50% progress with measured width = 300px -> .wave-playhead uses translate3d(150.00px, 0, 0)
    waveformOverride.mockImplementation(() => Array.from({ length: 60 }, () => 0.5));
    setScrubberMode('now-playing', 'waveform');
    const waveRender = render(
      <PlaybackScrubber
        variant="now-playing"
        trackPath="C:\\Music\\Wave.flac"
        trackSubsong={0}
        fallbackDuration={240}
        onSeek={vi.fn(async () => {})}
      />,
    );
    const waveProgress = waveRender.container.querySelector<HTMLDivElement>('.np-progress')!;
    Object.defineProperty(waveProgress, 'clientWidth', { value: 300, configurable: true });
    act(() => {
      observed.get(waveProgress)?.([], {} as ResizeObserver);
    });
    const playhead = waveRender.container.querySelector<HTMLSpanElement>('.wave-playhead')!;
    expect(playhead.style.transform).toContain('translate3d(150.00px, 0, 0)');
    expect(playhead.style.left).toBe('');
    waveRender.unmount();
  });

  // (c) Keyboard A11y suite across AlbumCard, Lightbox triggers, 4 track lists, Showcase slider & Titlebar
  it('supports keyboard navigation (Tab/Enter/Space/Arrows) across AlbumCard, Lightbox triggers, 4 track lists, Showcase slider, and Titlebar without nested buttons', async () => {
    const user = userEvent.setup();
    const track1 = makeTrack({
      path: 'C:\\Music\\KB\\01.flac',
      title: 'Blue in Green',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
    });
    const track2 = makeTrack({
      path: 'C:\\Music\\KB\\02.flac',
      title: 'Flamenco Sketches',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
    });
    const album1 = makeAlbum('kb-1', [track1, track2]);
    const album2 = makeAlbum('kb-2', [
      makeTrack({
        path: 'C:\\Music\\KB2\\01.flac',
        title: 'Take Five',
        artist: 'Dave Brubeck',
        album: 'Time Out',
      }),
    ]);

    // 1. AlbumCard: Tab/Enter/Space selects album, inner Play button does not double-select, no nested <button>
    const onSelect = vi.fn();
    const cardRender = render(
      <AlbumCard
        album={album1}
        cardWidth={200}
        cacheVersion={0}
        isSelected={false}
        isCurrAlbum={false}
        isPlaying={false}
        pureArt={false}
        onSelect={onSelect}
        onHoverStart={vi.fn()}
      />,
    );
    const cardEl = cardRender.container.querySelector<HTMLElement>('.album-card')!;
    expect(cardEl.tagName).toBe('ARTICLE');
    expect(cardEl).toHaveAttribute('role', 'button');
    expect(cardEl).toHaveAttribute('tabindex', '0');
    expect(cardEl.querySelectorAll('button button')).toHaveLength(0);

    cardEl.focus();
    expect(document.activeElement).toBe(cardEl);
    fireEvent.keyDown(cardEl, { key: 'Enter' });
    fireEvent.keyDown(cardEl, { key: ' ' });
    expect(onSelect).toHaveBeenCalledTimes(2);

    // Pressing Enter/Space on nested play button must NOT trigger card onSelect
    const cardPlayBtn = cardRender.container.querySelector<HTMLButtonElement>('.album-card-play')!;
    await user.tab();
    expect(document.activeElement).toBe(cardPlayBtn);
    fireEvent.keyDown(cardPlayBtn, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);
    cardRender.unmount();

    // 2. Lightbox triggers + AlbumDetailPanel track row
    fbMock.artwork.getFb2kUrlByPath.mockResolvedValue({
      success: true,
      available: true,
      dataUrl: 'fb2k://front',
    });
    fbMock.artwork.getAvailableArtwork.mockResolvedValue({ success: true, artworks: [] });
    fbMock.artwork.getFolderImages.mockResolvedValue({ success: true, images: [] });
    fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [] });
    fbMock.playlist.create.mockResolvedValue({ success: true, index: 0, guid: 'lib-pb' });
    fbMock.playlist.add.mockResolvedValue({ success: true });
    fbMock.playlist.replaceAllAndPlay.mockResolvedValue({ success: true });
    fbMock.playlist.playTrack.mockResolvedValue({ success: true });

    const detailRender = render(
      <AlbumDetailPanel
        album={album1}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onClose={vi.fn()}
      />,
    );
    const detailTrigger =
      detailRender.container.querySelector<HTMLElement>('.album-hero-art-wrap')!;
    expect(detailTrigger).toHaveAttribute('role', 'button');
    expect(detailTrigger).toHaveAttribute('tabindex', '0');
    detailTrigger.focus();
    fireEvent.keyDown(detailTrigger, { key: 'Enter' });
    await waitFor(() => {
      const dialog = screen.getByRole('dialog', { name: /Artwork viewer/i });
      expect(dialog).toBeInTheDocument();
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Artwork viewer/i })).not.toBeInTheDocument();
    });

    const albumRow = detailRender.container.querySelector<HTMLElement>('.apple-track-row')!;
    expect(albumRow).toHaveAttribute('role', 'button');
    expect(albumRow).toHaveAttribute('tabindex', '0');
    expect(albumRow.querySelectorAll('button button')).toHaveLength(0);
    albumRow.focus();
    fireEvent.keyDown(albumRow, { key: ' ' });
    await waitFor(() => {
      expect(fbMock.playlist.replaceAllAndPlay).toHaveBeenCalled();
    });
    detailRender.unmount();

    // NowPlayingView lightbox trigger
    const npRender = render(
      <NowPlayingView
        player={makePlayer({ track: track1 })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
      />,
    );
    const npCoverTrigger = npRender.container.querySelector<HTMLElement>('.np-cover-frame')!;
    expect(npCoverTrigger).toHaveAttribute('role', 'button');
    expect(npCoverTrigger).toHaveAttribute('tabindex', '0');
    npCoverTrigger.focus();
    fireEvent.keyDown(npCoverTrigger, { key: ' ' });
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: /Artwork viewer/i })).toBeInTheDocument();
    });
    npRender.unmount();

    // 3. Remaining 3 track lists: LibraryView search tracks, PlaylistsView, NowPlayingSidePanel
    fbMock.playlist.replaceAllAndPlay.mockClear();
    const libRender = render(
      <LibraryView
        albums={[album1]}
        totalTracks={2}
        matchingTracks={[track1]}
        searchQuery="Blue"
        activeFilter={null}
        onClearFilter={vi.fn()}
        sortMode="album-asc"
        onSortModeChange={vi.fn()}
        coverSize={200}
        onCoverSizeChange={vi.fn()}
        selectedAlbumId={null}
        playingAlbumKey={null}
        currentTrack={null}
        isPlaying={false}
        isLoading={false}
        isReloading={false}
        libraryEnabled
        cacheVersion={0}
        onSelectAlbum={vi.fn()}
        onReloadLibrary={vi.fn()}
      />,
    );
    const searchRow = libRender.container.querySelector<HTMLElement>('.search-track-row')!;
    expect(searchRow).toHaveAttribute('role', 'button');
    expect(searchRow).toHaveAttribute('tabindex', '0');
    searchRow.focus();
    fireEvent.keyDown(searchRow, { key: 'Enter' });
    await waitFor(() => {
      expect(fbMock.playlist.replaceAllAndPlay).toHaveBeenCalled();
    });
    libRender.unmount();

    fbMock.playlist.playTrack.mockClear();
    const pl = makePlaylist({ guid: 'kb-pl' });
    fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
    fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 1 });
    fbMock.playlist.getTracks.mockResolvedValue({
      success: true,
      tracks: [makePlaylistTrack({ index: 0, title: 'Playlist Song' })],
    });
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockReturnValue(600);
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(900);
    const plRender = render(
      <PlaylistsView currentTrack={null} isPlaying={false} cacheVersion={0} searchQuery="" />,
    );
    await screen.findByRole('heading', { name: 'Jazz Essentials' });
    const plRow = await waitFor(() => {
      const row = plRender.container.querySelector<HTMLElement>('.pl-track-row');
      expect(row).not.toBeNull();
      return row!;
    });
    expect(plRow).toHaveAttribute('role', 'button');
    expect(plRow).toHaveAttribute('tabindex', '0');
    expect(plRow.querySelectorAll('button button')).toHaveLength(0);
    plRow.focus();
    fireEvent.keyDown(plRow, { key: 'Enter' });
    await waitFor(() => {
      expect(fbMock.playlist.playTrack).toHaveBeenCalledWith('kb-pl', 0);
    });
    plRender.unmount();

    fbMock.queue.playNow.mockResolvedValue({ success: true });
    fbMock.playlist.playTrack.mockClear();
    const queuedItem: QueueItem = {
      ...track2,
      queueIndex: 0,
      playlist: 0,
      playlistGuid: 'kb-pl',
      playlistItem: 1,
    };
    const sideRender = render(
      <NowPlayingSidePanel
        mode="queue"
        track={track1}
        currentKey={null}
        queueItems={[queuedItem]}
        playingListTracks={[makePlaylistTrack({ index: 0, title: 'Side Track' })]}
        playingPlaylistIndex={0}
        cacheVersion={0}
        onClearQueue={vi.fn(async () => {})}
        onSeek={vi.fn(async () => {})}
      />,
    );
    const queuedRow = sideRender.container.querySelector<HTMLElement>('.np-track-row.is-queued')!;
    expect(queuedRow).toHaveAttribute('role', 'button');
    expect(queuedRow).toHaveAttribute('tabindex', '0');
    queuedRow.focus();
    fireEvent.keyDown(queuedRow, { key: 'Enter' });
    await waitFor(() => {
      expect(fbMock.queue.playNow).toHaveBeenCalledWith(0);
    });
    const sidePlaylistRow = await waitFor(() => {
      const row = sideRender.container.querySelector<HTMLElement>('.np-track-row:not(.is-queued)');
      expect(row).not.toBeNull();
      return row!;
    });
    expect(sidePlaylistRow).toHaveAttribute('role', 'button');
    expect(sidePlaylistRow).toHaveAttribute('tabindex', '0');
    sidePlaylistRow.focus();
    fireEvent.keyDown(sidePlaylistRow, { key: ' ' });
    await waitFor(() => {
      expect(fbMock.playlist.playTrack).toHaveBeenCalledWith(0, 0);
    });
    sideRender.unmount();
    clientHeightSpy.mockRestore();
    clientWidthSpy.mockRestore();

    // 4. Showcase slider keyboard navigation (ArrowRight / ArrowLeft)
    const showcaseRender = render(
      <AlbumShowcaseCarousel
        albums={[album1, album2]}
        sortMode="album-asc"
        playingAlbumKey={null}
        isPlaying={false}
        cacheVersion={0}
        onSelectAlbum={vi.fn()}
      />,
    );
    const slider = screen.getByRole('slider', { name: 'Browse albums' });
    expect(slider).toHaveAttribute('aria-valuenow', '1');
    expect(slider).toHaveAttribute('aria-valuemax', '2');
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider).toHaveAttribute('aria-valuenow', '2');
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(slider).toHaveAttribute('aria-valuenow', '1');
    showcaseRender.unmount();

    // 5. Titlebar reveals on keyboard focus when auto-hidden in Now Playing
    vi.useFakeTimers();
    let titleRender: ReturnType<typeof render> | null = null;
    try {
      titleRender = render(
        <Titlebar
          activeTab="now-playing"
          onTabChange={vi.fn()}
          sidebarOpen={false}
          onToggleSidebar={vi.fn()}
        />,
      );
      const header = titleRender.container.querySelector('header.titlebar')!;
      act(() => {
        vi.advanceTimersByTime(700);
      });
      expect(header).toHaveClass('is-auto-hidden');
      fireEvent.focus(screen.getByRole('button', { name: 'Back to Library' }));
      expect(header).not.toHaveClass('is-auto-hidden');
    } finally {
      vi.useRealTimers();
      titleRender?.unmount();
    }
  });

  // (d) LibraryHeroStage uses behavior: 'auto' when prefers-reduced-motion: reduce
  it('uses behavior: "auto" in LibraryHeroStage when prefers-reduced-motion: reduce matches and "smooth" otherwise', async () => {
    const user = userEvent.setup();
    const albums = Array.from({ length: 4 }, (_, i) =>
      makeAlbum(`hero-${i}`, [
        makeTrack({
          path: `C:\\Music\\Hero\\${i}.flac`,
          album: `Hero Album ${i}`,
          artist: `Artist ${i}`,
        }),
      ]),
    );

    let reducedMotion = true;
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query.includes('prefers-reduced-motion: reduce') ? reducedMotion : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );

    const { container } = render(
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
      />,
    );

    const rail = container.querySelector<HTMLDivElement>('.lib-recent-rail')!;
    const scrollBySpy = vi.fn();
    rail.scrollBy = scrollBySpy;

    await user.click(screen.getByRole('button', { name: 'Scroll Recently Added right' }));
    expect(scrollBySpy).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }));

    reducedMotion = false;
    await user.click(screen.getByRole('button', { name: 'Scroll Recently Added left' }));
    expect(scrollBySpy).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'smooth' }));
  });

  // Static CSS invariants for P1-17, P1-20, P1-21, P1-22, P1-25
  it('enforces Bloque 7 GPU blur/grain budgets, hidden-pane pausing, transform scrubber transitions, focus-visible contrast, and reduced-motion CSS', () => {
    const baseCss = readStyleSheet('base.css');
    const libraryCss = readStyleSheet('library.css');
    const showcaseCss = readStyleSheet('showcase.css');
    const playlistsCss = readStyleSheet('playlists.css');
    const nowPlayingCss = readStyleSheet('now-playing.css');
    const analyzerCss = readStyleSheet('analyzer.css');
    const miniPlayerCss = readStyleSheet('mini-player.css');
    const albumCss = readStyleSheet('album.css');
    const playerbarCss = readStyleSheet('playerbar.css');
    const desktopExtensionsCss = readStyleSheet('desktop-extensions.css');

    // P1-17: no SVG feTurbulence, no mix-blend-mode: overlay, no transition: filter on backdrops, no saturate on :has(.album-card:hover), blur radii <= 24px
    for (const css of [baseCss, nowPlayingCss, showcaseCss]) {
      expect(css).not.toContain('feTurbulence');
      expect(css).not.toContain('mix-blend-mode: overlay');
    }
    expect(baseCss).not.toMatch(/\.app-ambient-art\s*\{[^}]*filter\s+0\./s);
    expect(nowPlayingCss).not.toMatch(/\.np-art-backdrop\s*\{[^}]*transition:\s*filter/s);
    expect(libraryCss).not.toContain('filter: saturate(0.84)');

    // Micro-Fix 8.2-A: 128x128 1:1 fine grain tile, low opacity (0.012-0.016), hidden when no artwork is active
    const grainTileMatch = baseCss.match(/--grain-tile:\s*url\('data:image\/png;base64,([^']+)'\)/);
    expect(grainTileMatch).not.toBeNull();
    const grainPng = Buffer.from(grainTileMatch![1], 'base64');
    expect(grainPng.readUInt32BE(16)).toBe(128);
    expect(grainPng.readUInt32BE(20)).toBe(128);

    const grainRules = [
      baseCss.match(/\.app-ambient-grain\s*\{([^}]*)\}/),
      nowPlayingCss.match(/\.np-ambient-grain\s*\{([^}]*)\}/),
      showcaseCss.match(/\.showcase-bg-grain\s*\{([^}]*)\}/),
    ];
    for (const rule of grainRules) {
      expect(rule).not.toBeNull();
      expect(rule![1]).toContain('background-size: 128px 128px;');
      expect(rule![1]).toContain('mix-blend-mode: normal;');
      const opacityMatch = rule![1].match(/opacity:\s*([0-9.]+);/);
      expect(opacityMatch).not.toBeNull();
      const grainOpacity = Number(opacityMatch![1]);
      expect(grainOpacity).toBeGreaterThanOrEqual(0.012);
      expect(grainOpacity).toBeLessThanOrEqual(0.016);
    }
    expect(baseCss).toMatch(
      /\.app-ambient-backdrop:not\(\.has-art\)\s+\.app-ambient-grain\s*\{[^}]*opacity:\s*0;/s,
    );

    for (const css of [
      baseCss,
      libraryCss,
      showcaseCss,
      playlistsCss,
      nowPlayingCss,
      analyzerCss,
      miniPlayerCss,
      albumCss,
    ]) {
      for (const m of css.matchAll(/filter:\s*blur\((\d+)px\)/g)) {
        expect(Number(m[1])).toBeLessThanOrEqual(24);
      }
    }

    // P1-21: paused animations & will-change: auto on hidden panes
    expect(baseCss).toMatch(
      /\.stage-pane\.is-hidden \*[\s\S]*?animation-play-state:\s*paused !important;[\s\S]*?will-change:\s*auto !important;/,
    );
    expect(albumCss).toMatch(
      /\.library-stage\.is-album-open \.library-container \*[\s\S]*?animation-play-state:\s*paused !important;[\s\S]*?will-change:\s*auto !important;/,
    );

    // P1-22: playerbar.css & now-playing.css transition transform instead of width/left on gliding scrubber elements
    expect(
      getCssDeclaration(getCssRuleBody(playerbarCss, '.wave-playhead.is-gliding'), 'transition'),
    ).toContain('transform');
    expect(
      getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-progress-fill.is-gliding'), 'transition'),
    ).toContain('transform');
    expect(
      getCssDeclaration(
        getCssRuleBody(playerbarCss, '.pb-progress-thumb.is-gliding'),
        'transition',
      ),
    ).toContain('transform');
    expect(
      getCssDeclaration(
        getCssRuleBody(nowPlayingCss, '.np-progress-fill.is-gliding'),
        'transition',
      ),
    ).toContain('transform');
    expect(playerbarCss).not.toMatch(/\.is-gliding\s*\{[^}]*transition:\s*(width|left)/s);
    expect(nowPlayingCss).not.toMatch(/\.is-gliding\s*\{[^}]*transition:\s*(width|left)/s);

    // P1-20: .apple-track-play-btn uses opacity (not display: none), high-contrast :focus-visible, .pl-hero-rename-input:focus-visible, hover-only reveal
    expect(albumCss).not.toMatch(/\.apple-track-play-btn\s*\{[^}]*display:\s*none/s);
    expect(albumCss).toContain('.apple-track-row:focus-within .apple-track-play-btn');
    expect(albumCss).toContain('.apple-track-row:focus-within .apple-track-more');
    expect(desktopExtensionsCss).toContain('.apple-track-row:focus-within .apple-track-stars');
    expect(libraryCss).toContain('.album-card:focus-within .album-card-play');
    expect(playlistsCss).toContain('.pl-track-row:focus-within .pl-row-controls');
    expect(showcaseCss).toContain('.showcase-stage:focus-within .showcase-nav-arrow');
    expect(playlistsCss).toContain('.pl-hero-rename-input:focus-visible');
    expect(baseCss).toContain('outline: 2px solid rgba(255, 255, 255, 0.72)');

    // P1-25: global reduced-motion media query in base.css
    expect(baseCss).toContain('@media (prefers-reduced-motion: reduce)');
  });
});

describe('Phase 4 surgical hardening regressions (C1)', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    clearAlbumExtraMetaCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('guards AlbumShowcaseCarousel capture keydown so Enter on interactive buttons and ArrowRight on external sliders are not hijacked', async () => {
    const user = userEvent.setup();
    const onSelectAlbum = vi.fn();
    const onExternalClick = vi.fn();
    const albums = [
      makeAlbum('sc-guard-1', [makeTrack({ path: 'C:\\Music\\G1.flac', album: 'Alpha Guard' })]),
      makeAlbum('sc-guard-2', [makeTrack({ path: 'C:\\Music\\G2.flac', album: 'Beta Guard' })]),
    ];

    const { container } = render(
      <div>
        <button type="button" onClick={onExternalClick}>
          External Action
        </button>
        <div role="slider" tabIndex={0} aria-label="External Volume" aria-valuenow={50} />
        <div data-testid="neutral-showcase-surface" tabIndex={0}>
          Neutral
        </div>
        <AlbumShowcaseCarousel
          albums={albums}
          sortMode="album-asc"
          playingAlbumKey={null}
          isPlaying={false}
          cacheVersion={0}
          onSelectAlbum={onSelectAlbum}
        />
      </div>,
    );

    const stage = container.querySelector<HTMLDivElement>('.showcase-stage')!;
    Object.defineProperty(stage, 'offsetParent', { value: document.body, configurable: true });

    // Enter while focused on external button triggers the button click and must NOT invoke onSelectAlbum
    const externalBtn = screen.getByRole('button', { name: 'External Action' });
    externalBtn.focus();
    await user.keyboard('{Enter}');
    expect(onExternalClick).toHaveBeenCalledTimes(1);
    expect(onSelectAlbum).not.toHaveBeenCalled();

    // ArrowRight while focused on external role="slider" must NOT advance the centered album
    const externalSlider = screen.getByRole('slider', { name: 'External Volume' });
    externalSlider.focus();
    fireEvent.keyDown(externalSlider, { key: 'ArrowRight' });
    expect(screen.getByText('1 / 2')).toBeInTheDocument();

    // Sanity check: ArrowRight and Enter on a neutral surface still control the showcase
    const neutral = screen.getByTestId('neutral-showcase-surface');
    neutral.focus();
    fireEvent.keyDown(neutral, { key: 'ArrowRight' });
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    fireEvent.keyDown(neutral, { key: 'Enter' });
    expect(onSelectAlbum).toHaveBeenCalledWith(albums[1]);
  });

  it('supports keyboard activation on LibraryHeroStage artwork/title, sibling Scroll to top button in AlbumDetailPanel, and center Showcase sleeve/title', async () => {
    const user = userEvent.setup();
    const album1 = makeAlbum('a11y-1', [
      makeTrack({ path: 'C:\\Music\\A11y\\01.flac', album: 'Blue Train', artist: 'John Coltrane' }),
    ]);
    const album2 = makeAlbum('a11y-2', [
      makeTrack({
        path: 'C:\\Music\\A11y\\02.flac',
        album: 'A Love Supreme',
        artist: 'John Coltrane',
      }),
    ]);

    // 1. LibraryHeroStage: .lib-hero-art-wrap responds to Enter and Space; .lib-hero-title-btn is inside h1
    const onSelectHero = vi.fn();
    const heroRender = render(
      <LibraryHeroStage
        heroAlbum={album1}
        isHeroPlaying={false}
        canShuffleHero={false}
        recentAlbums={[]}
        showRecentShelf={false}
        cardWidth={200}
        cacheVersion={0}
        selectedAlbumId={null}
        playingAlbumKey={null}
        isPlaying={false}
        pureArt={false}
        onSelectAlbum={onSelectHero}
        onShuffleHeroPick={vi.fn()}
        onCardHoverStart={vi.fn()}
        onRailMouseLeave={vi.fn()}
      />,
    );
    const heroArtWrap = heroRender.container.querySelector<HTMLElement>('.lib-hero-art-wrap')!;
    expect(heroArtWrap).toHaveAttribute('role', 'button');
    expect(heroArtWrap).toHaveAttribute('tabindex', '0');
    expect(heroArtWrap).toHaveAttribute('aria-label', 'Open album Blue Train');

    heroArtWrap.focus();
    fireEvent.keyDown(heroArtWrap, { key: 'Enter' });
    fireEvent.keyDown(heroArtWrap, { key: ' ' });
    expect(onSelectHero).toHaveBeenCalledTimes(2);
    expect(onSelectHero).toHaveBeenLastCalledWith(album1);

    const heroTitleBtn = heroRender.container.querySelector<HTMLButtonElement>(
      'h1.lib-hero-title > button.lib-hero-title-btn',
    )!;
    expect(heroTitleBtn).not.toBeNull();
    await user.click(heroTitleBtn);
    expect(onSelectHero).toHaveBeenCalledTimes(3);
    heroRender.unmount();

    // 2. AlbumDetailPanel: Scroll to top button is a sibling (not ancestor) of .album-sticky-play and calls scrollTo
    const detailRender = render(
      <AlbumDetailPanel
        album={album1}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onClose={vi.fn()}
      />,
    );
    const scrollContainer =
      detailRender.container.querySelector<HTMLDivElement>('.album-page-scroll')!;
    const scrollToSpy = vi.fn();
    scrollContainer.scrollTo = scrollToSpy;

    const scrollTopBtn = screen.getByRole('button', { name: 'Scroll to top' });
    const stickyPlayBtn =
      detailRender.container.querySelector<HTMLButtonElement>('.album-sticky-play')!;
    expect(scrollTopBtn).toHaveClass('album-sticky-top-btn');
    expect(scrollTopBtn.contains(stickyPlayBtn)).toBe(false);
    expect(stickyPlayBtn.contains(scrollTopBtn)).toBe(false);
    expect(scrollTopBtn.parentElement).toBe(stickyPlayBtn.parentElement);

    await user.click(scrollTopBtn);
    expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
    detailRender.unmount();

    // 3. AlbumShowcaseCarousel: center .showcase-sleeve responds to Enter/Space and .showcase-plaque-title-btn sits inside h3
    const onSelectShowcase = vi.fn();
    const showcaseRender = render(
      <AlbumShowcaseCarousel
        albums={[album1, album2]}
        sortMode="album-asc"
        playingAlbumKey={null}
        isPlaying={false}
        cacheVersion={0}
        onSelectAlbum={onSelectShowcase}
      />,
    );
    const stage = showcaseRender.container.querySelector<HTMLDivElement>('.showcase-stage')!;
    Object.defineProperty(stage, 'offsetParent', { value: document.body, configurable: true });

    const centerSleeve = showcaseRender.container.querySelector<HTMLElement>(
      '.showcase-sleeve.is-center',
    )!;
    const sideSleeve = showcaseRender.container.querySelector<HTMLElement>(
      '.showcase-sleeve:not(.is-center)',
    )!;
    expect(centerSleeve).toHaveAttribute('role', 'button');
    expect(centerSleeve).toHaveAttribute('tabindex', '0');
    expect(centerSleeve).toHaveAttribute('aria-label', 'Open Blue Train');
    expect(sideSleeve).toHaveAttribute('role', 'button');
    expect(sideSleeve).toHaveAttribute('tabindex', '-1');
    expect(sideSleeve).toHaveAttribute('aria-label', 'Focus A Love Supreme');

    centerSleeve.focus();
    fireEvent.keyDown(centerSleeve, { key: 'Enter' });
    fireEvent.keyDown(centerSleeve, { key: ' ' });
    expect(onSelectShowcase).toHaveBeenCalledTimes(2);
    expect(onSelectShowcase).toHaveBeenLastCalledWith(album1);

    const plaqueTitleBtn = showcaseRender.container.querySelector<HTMLButtonElement>(
      'h3.showcase-plaque-title > button.showcase-plaque-title-btn',
    )!;
    expect(plaqueTitleBtn).not.toBeNull();
    await user.click(plaqueTitleBtn);
    expect(onSelectShowcase).toHaveBeenCalledTimes(3);
    showcaseRender.unmount();
  });

  it('restores :focus-visible on .metadata-input without outline: none in modals.css', () => {
    const modalsCss = readStyleSheet('modals.css');
    const metadataInputRule = modalsCss.match(/\.metadata-input\s*\{([^}]*)\}/);
    expect(metadataInputRule).not.toBeNull();
    expect(metadataInputRule![1]).not.toMatch(/outline\s*:\s*none/);
    expect(
      getCssDeclaration(getCssRuleBody(modalsCss, '.metadata-input:focus-visible'), 'outline'),
    ).toBe('2px solid color-mix(in srgb, var(--text-primary) 82%, transparent)');
  });
});

describe('Micro-Fix 8.2-B layout and inline favicon regressions', () => {
  it('clamps .lib-recent-item and .album-card widths in Recently Added and enforces min-width: 0 truncation CSS', () => {
    const longTitle = 'Si mañana me muero me voy contento';
    const albums = Array.from({ length: 4 }, (_, i) =>
      makeAlbum(`recent-clamp-${i}`, [
        makeTrack({
          path: `C:\\Music\\Recent\\${i}.flac`,
          album: i === 0 ? longTitle : `Short Album ${i}`,
          artist: `Artist ${i}`,
        }),
      ]),
    );

    const { container } = render(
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
      />,
    );

    // shelfCardSize = clamp(Math.round(200 * 0.92), 176, 220) = 184
    const recentItems = container.querySelectorAll<HTMLElement>('.lib-recent-item');
    expect(recentItems).toHaveLength(4);
    for (const item of recentItems) {
      expect(item.style.width).toBe('184px');
      const card = item.querySelector<HTMLElement>('.album-card');
      expect(card).not.toBeNull();
      expect(card!.style.width).toBe('184px');
    }

    const longTitleEl = container.querySelector<HTMLElement>('.lib-recent-item .album-card-title');
    expect(longTitleEl).toHaveTextContent(longTitle);

    const libraryCss = readStyleSheet('library.css');
    expect(getCssDeclaration(getCssRuleBody(libraryCss, '.lib-recent-item'), 'min-width')).toBe(
      '0',
    );
    expect(getCssDeclaration(getCssRuleBody(libraryCss, '.album-card'), 'min-width')).toBe('0');
    expect(getCssDeclaration(getCssRuleBody(libraryCss, '.album-card-meta'), 'min-width')).toBe(
      '0',
    );
    expect(getCssDeclaration(getCssRuleBody(libraryCss, '.lib-recent-rail'), 'margin')).toBe(
      '0 var(--lib-right-pad, 40px) 0 34px',
    );
    expect(getCssDeclaration(getCssRuleBody(libraryCss, '.lib-recent-rail'), 'padding-block')).toBe(
      '14px 20px',
    );
    expect(
      getCssDeclaration(getCssRuleBody(libraryCss, '.lib-recent-rail'), 'padding-inline'),
    ).toBe('6px');
  });

  it('removes the frameless lyrics border and clamps Now Playing vertical layout across compact heights', () => {
    const nowPlayingCss = readStyleSheet('now-playing.css');

    expect(nowPlayingCss).toMatch(/\.np-side-panel\s*\{[^}]*min-width:\s*0;/s);
    expect(nowPlayingCss).toMatch(/\.np-side-panel\.is-frameless-lyrics\s*\{[^}]*border:\s*none;/s);

    expect(nowPlayingCss).toMatch(
      /\.np-content\.has-side \.np-cover-frame\s*\{[^}]*calc\(100vh - 390px\)/s,
    );
    expect(nowPlayingCss).toMatch(
      /@media \(max-width:\s*960px\)[\s\S]*?\.np-content\.has-side \.np-cover-frame\s*\{[^}]*calc\(100vh - 360px\)/s,
    );
    expect(nowPlayingCss).toMatch(/@media \(max-width:\s*720px\)[\s\S]*?\.np-content\.has-side/);

    for (const mq of ['@media (max-height: 700px)', '@media (max-height: 580px)']) {
      const sideRule = getCssRuleBody(nowPlayingCss, '.np-content.has-side', mq);
      expect(getCssDeclaration(sideRule, 'padding-top')).not.toBeNull();
      expect(getCssDeclaration(sideRule, 'padding-bottom')).not.toBeNull();
      expect(
        getCssDeclaration(
          getCssRuleBody(nowPlayingCss, '.np-content.has-side .np-player-column', mq),
          'gap',
        ),
      ).not.toBeNull();
      expect(
        getCssDeclaration(
          getCssRuleBody(nowPlayingCss, '.np-content.has-side .np-controls-stage', mq),
          'gap',
        ),
      ).not.toBeNull();
    }
  });

  it('declares an inline data URI favicon in ui-src/index.html to prevent WebView2 favicon 404s', () => {
    const indexHtml = readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
    const headMatch = indexHtml.match(/<head>([\s\S]*?)<\/head>/i);
    expect(headMatch).not.toBeNull();
    expect(headMatch![1]).toContain('<link rel="icon" href="data:," />');
  });

  it('[TM-043] hides rating stars in NowPlayingView and Favorites in Sidebar when useShowRatings is false, and mounts real NowPlayingBackdrop', async () => {
    const user = userEvent.setup();
    showRatingsOverride.mockReturnValue(false);
    try {
      const track = makeTrack({ rating: 4 });
      const { container } = render(
        <NowPlayingView
          player={makePlayer({ track })}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />,
      );
      expect(container.querySelector('.np-ambient-mesh')).not.toBeNull();
      expect(container.querySelector('.np-stars')).toBeNull();

      const album = makeAlbum('a-ratings', [track]);
      const inputRef = { current: null };
      render(
        <Sidebar
          isOpen
          activeTab="library"
          onTabChange={vi.fn()}
          onToggleSidebar={vi.fn()}
          mode="albums"
          onModeChange={vi.fn()}
          rawAlbums={[album]}
          albums={[album]}
          selectedAlbumId={null}
          activeFilter={null}
          playingAlbumKey={null}
          playingArtistKey={null}
          isPlayingNow={false}
          cacheVersion={0}
          searchQuery=""
          onSearchChange={vi.fn()}
          searchInputRef={inputRef}
          searchOpenRequest={false}
          onConsumeSearchOpenRequest={vi.fn()}
          onSelectAll={vi.fn()}
          onSelectAlbum={vi.fn()}
          onSelectFilter={vi.fn()}
        />,
      );

      await user.click(screen.getByRole('button', { name: /Albums/i }));
      expect(screen.queryByText('Favorites')).not.toBeInTheDocument();
    } finally {
      showRatingsOverride.mockReturnValue(true);
    }
  });
});

describe('Bloque 13.1 — Hero ambient tint across side panels, Recently Added containment & Playlists 2nd in dropdown', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    clearAlbumExtraMetaCache();
    clearDiagLog();
  });

  it('places Playlists in 2nd position (index 1, right below Recently Added) in Sidebar dropdown and preserves keyboard navigation', async () => {
    const user = userEvent.setup();
    const album = makeAlbum('ord-1', [makeTrack({ path: 'C:\\Music\\Ord\\01.flac' })]);
    const pl = makePlaylist({ index: 0, guid: 'pl-ord', name: 'Morning Coffee', trackCount: 5 });
    const onTabChange = vi.fn();

    const renderSidebar = () =>
      render(
        <Sidebar
          isOpen
          activeTab="library"
          onTabChange={onTabChange}
          onToggleSidebar={vi.fn()}
          mode="albums"
          onModeChange={vi.fn()}
          rawAlbums={[album]}
          albums={[album]}
          playlists={[pl]}
          selectedPlaylistKey="pl-ord"
          onSelectPlaylist={vi.fn()}
          selectedAlbumId={null}
          activeFilter={null}
          playingAlbumKey={null}
          playingArtistKey={null}
          isPlayingNow={false}
          cacheVersion={0}
          searchQuery=""
          onSearchChange={vi.fn()}
          searchInputRef={{ current: null }}
          searchOpenRequest={false}
          onConsumeSearchOpenRequest={vi.fn()}
          onSelectAll={vi.fn()}
          onSelectAlbum={vi.fn()}
          onSelectFilter={vi.fn()}
        />,
      );

    // 1) Default ratings-off order: Recently Added, Playlists, Artists, Albums, Genres, Audio Quality
    showRatingsOverride.mockReturnValue(false);
    const first = renderSidebar();
    const trigger = first.container.querySelector<HTMLButtonElement>('.sidebar-cat-trigger')!;
    await user.click(trigger);

    const labelsWithoutRatings = Array.from(
      first.container.querySelectorAll<HTMLElement>('.sidebar-cat-option-label'),
    ).map((el) => el.textContent);
    expect(labelsWithoutRatings).toEqual([
      'Recently Added',
      'Playlists',
      'Artists',
      'Albums',
      'Genres',
      'Audio Quality',
    ]);

    // ArrowDown from Recently Added focuses Playlists (index 1) and Enter activates Playlists
    const options = Array.from(
      first.container.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    );
    options[0].focus();
    fireEvent.keyDown(first.container.querySelector('.sidebar-cat-menu')!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(options[1]);
    await user.click(options[1]);
    expect(onTabChange).toHaveBeenCalledWith('playlists');
    first.unmount();

    // 2) With ratings enabled, Playlists remains at index 1 right after Recently Added
    showRatingsOverride.mockReturnValue(true);
    const second = renderSidebar();
    await user.click(second.container.querySelector<HTMLButtonElement>('.sidebar-cat-trigger')!);
    const labelsWithRatings = Array.from(
      second.container.querySelectorAll<HTMLElement>('.sidebar-cat-option-label'),
    ).map((el) => el.textContent);
    expect(labelsWithRatings).toEqual([
      'Recently Added',
      'Playlists',
      'Favorites',
      'Artists',
      'Albums',
      'Genres',
      'Audio Quality',
    ]);
    second.unmount();
  });

  it('propagates hero ambient tint across Sidebar and Audio Console without position: fixed or backdrop-filter, scrolls away cleanly over All Albums, and leaves 0 residual tint in PlaylistsView or AlbumDetailPanel', async () => {
    const user = userEvent.setup();
    const tracks = Array.from({ length: 5 }, (_, i) =>
      makeTrack({
        path: `C:\\Music\\HeroEnv\\${i}\\01.flac`,
        handle: `C:\\Music\\HeroEnv\\${i}\\01.flac`,
        absolutePath: `C:\\Music\\HeroEnv\\${i}\\01.flac`,
        title: `Track ${i}`,
        artist: `Artist ${i}`,
        album: `Hero Album ${i}`,
      }),
    );
    const pl = makePlaylist({ index: 0, guid: 'pl-env', name: 'Studio Mix', trackCount: 1 });

    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 5 });
    fbMock.library.getAll.mockResolvedValue({
      success: true,
      tracks: tracks.map((t, index) => ({ ...t, index })),
    });
    fbMock.library.getTracks.mockResolvedValue({ success: true, tracks });
    fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
    fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 1 });
    fbMock.playlist.getTracks.mockResolvedValue({
      success: true,
      tracks: [makePlaylistTrack()],
    });

    const { container } = render(<App />);

    await waitFor(() => {
      expect(container.querySelector('.workspace-body > .lib-hero-ambient')).not.toBeNull();
    });

    const appShell = container.querySelector<HTMLElement>('.app-shell')!;
    const workspaceBody = container.querySelector<HTMLElement>('.workspace-body')!;
    const ambient = workspaceBody.querySelector<HTMLElement>(':scope > .lib-hero-ambient')!;
    const ambientStage = ambient.querySelector<HTMLElement>('.lib-hero-ambient-stage')!;
    const sidebar = workspaceBody.querySelector<HTMLElement>(':scope > aside.sidebar')!;

    expect(appShell).toHaveClass('has-hero-ambient');
    // Ambient backdrop sits as first sibling inside .workspace-body behind Sidebar, Library & AudioConsole
    expect(workspaceBody.firstElementChild).toBe(ambient);
    expect(sidebar).not.toBeNull();

    // Scrolling Library down toward All Albums moves & fades the shared ambient band via GPU transform/opacity only
    const pendingRaf: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      pendingRaf.push(cb);
      return pendingRaf.length;
    });
    const libraryScroll = container.querySelector<HTMLDivElement>('.library-scroll')!;
    Object.defineProperty(libraryScroll, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 540,
    });
    fireEvent.scroll(libraryScroll);
    while (pendingRaf.length > 0) pendingRaf.shift()!(16);
    rafSpy.mockRestore();
    expect(ambientStage.style.transform).toBe('translate3d(0, -360px, 0)');
    expect(ambientStage.style.opacity).toBe('0.000');

    // Switching to PlaylistsView removes the workspace hero ambient immediately (zero residual tint)
    await user.click(container.querySelector<HTMLButtonElement>('.sidebar-cat-trigger')!);
    await user.click(screen.getByRole('option', { name: /Playlists/i }));
    await waitFor(() => {
      expect(container.querySelector('.playlists-stage')).not.toBeNull();
      expect(container.querySelector('.lib-hero-ambient')).toBeNull();
      expect(appShell).not.toHaveClass('has-hero-ambient');
    });

    // Return to Library -> ambient returns; opening AlbumDetailPanel immediately clears it (zero residual tint)
    await user.click(container.querySelector<HTMLButtonElement>('.sidebar-cat-trigger')!);
    await user.click(screen.getByRole('option', { name: /Albums/i }));
    await waitFor(() => {
      expect(container.querySelector('.lib-hero-ambient')).not.toBeNull();
    });

    await user.click(screen.getByRole('button', { name: 'Open Album' }));
    await waitFor(() => {
      expect(container.querySelector('.album-page')).not.toBeNull();
      expect(container.querySelector('.lib-hero-ambient')).toBeNull();
      expect(appShell).not.toHaveClass('has-hero-ambient');
    });

    // CSS contract: no position: fixed, no backdrop-filter on hero ambient or side panels
    const libraryCss = readStyleSheet('library.css');
    const sidebarCss = readStyleSheet('sidebar.css');
    const signalPathCss = readStyleSheet('signal-path.css');
    const heroAmbientBody = getCssRuleBody(libraryCss, '.lib-hero-ambient');
    expect(getCssDeclaration(heroAmbientBody, 'position')).toBe('absolute');
    expect(heroAmbientBody).not.toContain('backdrop-filter');
    expect(getCssRuleBody(sidebarCss, '.sidebar')).not.toContain('backdrop-filter');
    expect(getCssRuleBody(signalPathCss, '.audio-console.is-docked')).not.toContain(
      'backdrop-filter',
    );
  });

  it('contains Recently Added within All Albums right margin (including # A-Z), preserves vertical headroom, and updates < > arrows when side panels resize the rail', () => {
    const observers = new Set<{
      cb: ResizeObserverCallback;
      targets: Set<Element>;
      observedTargets: Set<Element>;
      disconnected: boolean;
    }>();
    class MockRO {
      entry: {
        cb: ResizeObserverCallback;
        targets: Set<Element>;
        observedTargets: Set<Element>;
        disconnected: boolean;
      };
      constructor(cb: ResizeObserverCallback) {
        this.entry = {
          cb,
          targets: new Set(),
          observedTargets: new Set(),
          disconnected: false,
        };
        observers.add(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.add(target);
        this.entry.observedTargets.add(target);
      }
      unobserve(target: Element) {
        this.entry.targets.delete(target);
      }
      disconnect() {
        this.entry.disconnected = true;
        this.entry.targets.clear();
      }
    }
    vi.stubGlobal('ResizeObserver', MockRO);

    const sixteenAlbums = Array.from({ length: 16 }, (_, i) =>
      makeAlbum(`cont-${i}`, [
        makeTrack({
          path: `C:\\Music\\Cont\\${i}.flac`,
          album: `${String.fromCharCode(65 + i)} Album`,
          artist: `Artist ${i}`,
        }),
      ]),
    );

    const { container, rerender, unmount } = render(
      <LibraryView
        albums={sixteenAlbums}
        recentAlbums={sixteenAlbums.slice(0, 6)}
        totalTracks={16}
        matchingTracks={[]}
        searchQuery=""
        activeFilter={null}
        onClearFilter={vi.fn()}
        sortMode="album-asc"
        onSortModeChange={vi.fn()}
        coverSize={200}
        onCoverSizeChange={vi.fn()}
        selectedAlbumId={null}
        playingAlbumKey={null}
        currentTrack={null}
        isPlaying={false}
        isLoading={false}
        isReloading={false}
        libraryEnabled
        cacheVersion={0}
        onSelectAlbum={vi.fn()}
        onReloadLibrary={vi.fn()}
      />,
    );

    // 16 alphabetical albums -> # A-Z is shown -> --lib-right-pad reserves 58px matching All Albums
    const bodyWrap = container.querySelector<HTMLDivElement>('.library-body-wrap')!;
    expect(bodyWrap.style.getPropertyValue('--lib-right-pad')).toBe('58px');

    const rail = container.querySelector<HTMLDivElement>('.lib-recent-rail')!;
    const leftArrow = screen.getByRole('button', { name: 'Scroll Recently Added left' });
    const rightArrow = screen.getByRole('button', { name: 'Scroll Recently Added right' });

    let cWidth = 1000;
    const sWidth = 900;
    let sLeft = 0;
    Object.defineProperty(rail, 'clientWidth', { configurable: true, get: () => cWidth });
    Object.defineProperty(rail, 'scrollWidth', { configurable: true, get: () => sWidth });
    Object.defineProperty(rail, 'scrollLeft', { configurable: true, get: () => sLeft });

    const triggerResize = () => {
      act(() => {
        for (const o of observers) {
          if (!o.disconnected) o.cb([] as ResizeObserverEntry[], {} as ResizeObserver);
        }
      });
    };

    // Both panels closed -> fits without overflow -> both arrows disabled
    triggerResize();
    expect(leftArrow).toHaveAttribute('aria-disabled', 'true');
    expect(rightArrow).toHaveAttribute('aria-disabled', 'true');

    // Opening a side panel shrinks rail to 600px -> right arrow enables
    cWidth = 600;
    triggerResize();
    expect(leftArrow).toHaveAttribute('aria-disabled', 'true');
    expect(rightArrow).toHaveAttribute('aria-disabled', 'false');

    // Mid-scroll -> both arrows enabled
    const pendingRaf: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      pendingRaf.push(cb);
      return pendingRaf.length;
    });
    sLeft = 150;
    fireEvent.scroll(rail);
    while (pendingRaf.length > 0) pendingRaf.shift()!(16);
    expect(leftArrow).toHaveAttribute('aria-disabled', 'false');
    expect(rightArrow).toHaveAttribute('aria-disabled', 'false');

    // End-scroll -> right arrow disabled, left stays enabled
    sLeft = 300;
    fireEvent.scroll(rail);
    while (pendingRaf.length > 0) pendingRaf.shift()!(16);
    rafSpy.mockRestore();
    expect(leftArrow).toHaveAttribute('aria-disabled', 'false');
    expect(rightArrow).toHaveAttribute('aria-disabled', 'true');

    // Closing side panels restores full width -> both arrows return to disabled
    cWidth = 1000;
    sLeft = 0;
    triggerResize();
    expect(leftArrow).toHaveAttribute('aria-disabled', 'true');
    expect(rightArrow).toHaveAttribute('aria-disabled', 'true');

    // Fewer than 16 albums -> # A-Z hidden -> --lib-right-pad collapses back to 40px
    rerender(
      <LibraryView
        albums={sixteenAlbums.slice(0, 6)}
        recentAlbums={sixteenAlbums.slice(0, 6)}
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
        playingAlbumKey={null}
        currentTrack={null}
        isPlaying={false}
        isLoading={false}
        isReloading={false}
        libraryEnabled
        cacheVersion={0}
        onSelectAlbum={vi.fn()}
        onReloadLibrary={vi.fn()}
      />,
    );
    expect(bodyWrap.style.getPropertyValue('--lib-right-pad')).toBe('40px');

    // CSS containment & vertical headroom invariants (hover v1.7.0 + :focus-visible v1.6.0)
    const libraryCss = readStyleSheet('library.css');
    const shelfBody = getCssRuleBody(libraryCss, '.lib-recent-shelf');
    expect(getCssDeclaration(shelfBody, 'overflow-x')).toBe('clip');
    expect(getCssDeclaration(shelfBody, 'overflow-y')).toBe('visible');
    const railBody = getCssRuleBody(libraryCss, '.lib-recent-rail');
    expect(getCssDeclaration(railBody, 'max-width')).toBe(
      'calc(100% - 34px - var(--lib-right-pad, 40px))',
    );
    expect(getCssDeclaration(railBody, 'margin')).toBe('0 var(--lib-right-pad, 40px) 0 34px');
    expect(getCssDeclaration(railBody, 'padding-block')).toBe('14px 20px');

    const railObservers = Array.from(observers).filter((o) => o.observedTargets.has(rail));
    expect(railObservers.length).toBeGreaterThan(0);

    unmount();
    expect(railObservers.every((o) => o.disconnected)).toBe(true);
    expect(Array.from(observers).every((o) => o.targets.size === 0)).toBe(true);
  });
});

describe('Bloque 13.2 — Dynamic alpha edge fades on Recently Added rail', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
  });

  it('syncs data-fade-left / data-fade-right across all 4 scroll states, reacts automatically to ResizeObserver width changes without manual scroll, and keeps < > outside the masked rail', () => {
    const observers = new Set<{
      cb: ResizeObserverCallback;
      targets: Set<Element>;
      observedTargets: Set<Element>;
      disconnected: boolean;
    }>();

    class MockRO {
      entry: {
        cb: ResizeObserverCallback;
        targets: Set<Element>;
        observedTargets: Set<Element>;
        disconnected: boolean;
      };
      constructor(cb: ResizeObserverCallback) {
        this.entry = {
          cb,
          targets: new Set(),
          observedTargets: new Set(),
          disconnected: false,
        };
        observers.add(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.add(target);
        this.entry.observedTargets.add(target);
      }
      unobserve(target: Element) {
        this.entry.targets.delete(target);
      }
      disconnect() {
        this.entry.disconnected = true;
        this.entry.targets.clear();
      }
    }
    vi.stubGlobal('ResizeObserver', MockRO);

    const albums = Array.from({ length: 6 }, (_, i) =>
      makeAlbum(`fade-${i}`, [
        makeTrack({
          path: `C:\\Music\\Fade\\${i}.flac`,
          album: `Fade Album ${i}`,
          artist: `Fade Artist ${i}`,
        }),
      ]),
    );

    const { container, unmount } = render(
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
      />,
    );

    const rail = container.querySelector<HTMLDivElement>('.lib-recent-rail')!;
    const leftArrow = screen.getByRole('button', { name: 'Scroll Recently Added left' });
    const rightArrow = screen.getByRole('button', { name: 'Scroll Recently Added right' });

    // Structural invariant: < > arrow buttons must NEVER be descendants of the masked rail
    expect(rail.contains(leftArrow)).toBe(false);
    expect(rail.contains(rightArrow)).toBe(false);

    let cWidth = 1000;
    const sWidth = 900;
    let sLeft = 0;
    Object.defineProperty(rail, 'clientWidth', { configurable: true, get: () => cWidth });
    Object.defineProperty(rail, 'scrollWidth', { configurable: true, get: () => sWidth });
    Object.defineProperty(rail, 'scrollLeft', { configurable: true, get: () => sLeft });

    const triggerResize = () => {
      act(() => {
        for (const o of observers) {
          if (!o.disconnected) o.cb([] as ResizeObserverEntry[], {} as ResizeObserver);
        }
      });
    };

    // 1) No overflow (both side panels collapsed) -> neither edge fades
    triggerResize();
    expect(rail.hasAttribute('data-fade-left')).toBe(false);
    expect(rail.hasAttribute('data-fade-right')).toBe(false);
    expect(leftArrow.closest('[data-fade-left], [data-fade-right]')).toBeNull();
    expect(rightArrow.closest('[data-fade-left], [data-fade-right]')).toBeNull();

    // 2) Side panels open -> rail shrinks via ResizeObserver WITHOUT manual scroll -> right edge only
    cWidth = 600;
    triggerResize();
    expect(rail.hasAttribute('data-fade-left')).toBe(false);
    expect(rail.getAttribute('data-fade-right')).toBe('true');
    expect(leftArrow.closest('[data-fade-left], [data-fade-right]')).toBeNull();
    expect(rightArrow.closest('[data-fade-left], [data-fade-right]')).toBeNull();

    // 3) Mid-scroll -> both edges fade symmetrically
    const pendingRaf: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      pendingRaf.push(cb);
      return pendingRaf.length;
    });
    sLeft = 150;
    fireEvent.scroll(rail);
    while (pendingRaf.length > 0) pendingRaf.shift()!(16);
    expect(rail.getAttribute('data-fade-left')).toBe('true');
    expect(rail.getAttribute('data-fade-right')).toBe('true');

    // 4) End-scroll -> left edge only (last cover stays crisp)
    sLeft = 300;
    fireEvent.scroll(rail);
    while (pendingRaf.length > 0) pendingRaf.shift()!(16);
    rafSpy.mockRestore();
    expect(rail.getAttribute('data-fade-left')).toBe('true');
    expect(rail.hasAttribute('data-fade-right')).toBe(false);

    // 5) Opening another panel at sLeft=300 shrinks clientWidth further -> right fade re-appears via ResizeObserver without scroll
    cWidth = 500;
    triggerResize();
    expect(rail.getAttribute('data-fade-left')).toBe('true');
    expect(rail.getAttribute('data-fade-right')).toBe('true');

    // 6) Closing side panels restores full width -> clears both fades via ResizeObserver without scroll
    cWidth = 1000;
    sLeft = 0;
    triggerResize();
    expect(rail.hasAttribute('data-fade-left')).toBe(false);
    expect(rail.hasAttribute('data-fade-right')).toBe(false);

    const railObservers = Array.from(observers).filter((o) => o.observedTargets.has(rail));
    expect(railObservers.length).toBeGreaterThan(0);

    unmount();
    expect(railObservers.every((o) => o.disconnected)).toBe(true);
  });

  it('enforces 4-state multi-stop alpha mask-image, conditional scroll-padding-inline on overflow-x: auto, zero dark overlays, and zero vw/vh in library.css', () => {
    const libraryCss = readStyleSheet('library.css');

    // Base .lib-recent-rail: scrollable container, local --recent-edge-fade, mask-image: none, no unconditional scroll-padding-inline
    const railBody = getCssRuleBody(libraryCss, '.lib-recent-rail');
    expect(getCssDeclaration(railBody, '--recent-edge-fade')).toBe('48px');
    expect(getCssDeclaration(railBody, 'overflow-x')).toBe('auto');
    expect(getCssDeclaration(railBody, 'overflow-y')).toBe('visible');
    expect(getCssDeclaration(railBody, 'mask-image')).toBe('none');
    expect(getCssDeclaration(railBody, '-webkit-mask-image')).toBe('none');
    expect(getCssDeclaration(railBody, 'scroll-padding-inline')).toBeNull();
    expect(getCssDeclaration(railBody, 'scroll-padding-inline-start')).toBeNull();
    expect(getCssDeclaration(railBody, 'scroll-padding-inline-end')).toBeNull();
    expect(getCssDeclaration(railBody, 'padding-block')).toBe('14px 20px');
    expect(getCssDeclaration(railBody, 'max-width')).toBe(
      'calc(100% - 34px - var(--lib-right-pad, 40px))',
    );

    // Narrow viewport responsive fade width (zero vw/vh)
    const narrowRailBody = getCssRuleBody(
      libraryCss,
      '.lib-recent-rail',
      '@media (max-width: 760px)',
    );
    expect(getCssDeclaration(narrowRailBody, '--recent-edge-fade')).toBe('32px');

    // Right-only state
    const rightBody = getCssRuleBody(libraryCss, ".lib-recent-rail[data-fade-right='true']");
    expect(getCssDeclaration(rightBody, 'scroll-padding-inline-end')).toBe(
      'var(--recent-edge-fade)',
    );
    expect(getCssDeclaration(rightBody, 'scroll-padding-inline-start')).toBeNull();
    const rightMask = getCssDeclaration(rightBody, 'mask-image')!;
    const rightWebkitMask = getCssDeclaration(rightBody, '-webkit-mask-image')!;
    expect(rightMask).toContain('linear-gradient(');
    expect(rightMask).toContain('color-mix(in srgb, black 82%, transparent)');
    expect(rightMask).toContain('color-mix(in srgb, black 35%, transparent)');
    expect(rightMask).toContain('transparent 100%');
    expect(rightWebkitMask).toBe(rightMask);

    // Left-only state
    const leftBody = getCssRuleBody(libraryCss, ".lib-recent-rail[data-fade-left='true']");
    expect(getCssDeclaration(leftBody, 'scroll-padding-inline-start')).toBe(
      'var(--recent-edge-fade)',
    );
    expect(getCssDeclaration(leftBody, 'scroll-padding-inline-end')).toBeNull();
    const leftMask = getCssDeclaration(leftBody, 'mask-image')!;
    const leftWebkitMask = getCssDeclaration(leftBody, '-webkit-mask-image')!;
    expect(leftMask).toContain('transparent 0');
    expect(leftMask).toContain('color-mix(in srgb, black 35%, transparent)');
    expect(leftMask).toContain('color-mix(in srgb, black 82%, transparent)');
    expect(leftMask).toContain('black var(--recent-edge-fade)');
    expect(leftWebkitMask).toBe(leftMask);

    // Both-edges state
    const bothBody = getCssRuleBody(
      libraryCss,
      ".lib-recent-rail[data-fade-left='true'][data-fade-right='true']",
    );
    const bothMask = getCssDeclaration(bothBody, 'mask-image')!;
    const bothWebkitMask = getCssDeclaration(bothBody, '-webkit-mask-image')!;
    expect(bothMask).toContain('transparent 0');
    expect(bothMask).toContain('black var(--recent-edge-fade)');
    expect(bothMask).toContain('black calc(100% - var(--recent-edge-fade))');
    expect(bothMask).toContain('transparent 100%');
    expect(bothWebkitMask).toBe(bothMask);

    // Zero dark pseudo-element linear-gradient veils on .lib-recent-rail or .lib-recent-shelf
    expect(libraryCss).not.toMatch(/\.lib-recent-(?:rail|shelf)::(?:before|after)\b/);

    // Zero transitions on mask-image, zero numeric color literals, zero vw/vh in the recent rail rules
    const recentSlice = libraryCss.slice(
      libraryCss.indexOf('.lib-recent-rail {'),
      libraryCss.indexOf('.lib-recent-rail::-webkit-scrollbar'),
    );
    expect(recentSlice).not.toMatch(/transition\s*:/);
    expect(recentSlice).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(recentSlice).not.toMatch(/\b(?:rgba?|hsla?)\s*\(\s*\d/);
    expect(recentSlice).not.toMatch(/\d(?:\.\d+)?(?:vw|vh|dvh)\b/);
  });
});

describe('Bloque 18 — Independent PlayerBar / NowPlayingView seekbars & waveform request gating', () => {
  const sampleWave = Array.from({ length: 60 }, (_, idx) => 0.25 + (idx % 5) * 0.12);

  beforeEach(async () => {
    window.localStorage.clear();
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.audio.generateFullWaveform.mockResolvedValue({
      success: true,
      status: 'ready',
      waveform: sampleWave,
      taskId: 'wf-b18',
      cached: false,
      resolution: sampleWave.length,
      method: 'rms',
      scale: 'linear',
    });
    ambientThumbUrlOverride.mockReset();
    artworkOverride.mockReset();
    waveformOverride.mockReset();
    setScrubberMode('bar', 'minimal');
    setScrubberMode('now-playing', 'waveform');
    window.localStorage.clear();
    await clearWaveformCache(false);
    playbackClock.sync({ playing: true, position: 30, duration: 180 });
  });

  afterEach(async () => {
    ambientThumbUrlOverride.mockReset();
    artworkOverride.mockReset();
    waveformOverride.mockReset();
    setScrubberMode('bar', 'minimal');
    setScrubberMode('now-playing', 'waveform');
    window.localStorage.clear();
    await clearWaveformCache(false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('defaults PlayerBar to minimal (no waveform fetch) while NowPlayingView fetches and renders RMS waveform', async () => {
    const track = makeTrack({
      path: 'C:\\Music\\Bloque18\\DefaultSplit.flac',
      subsong: 0,
      duration: 180,
      title: 'Split Default',
    });
    const player = makePlayer({ state: 'playing', track, position: 30, duration: 180 });

    const barRender = render(
      <PlayerBar
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );

    expect(barRender.container.querySelector('.pb-progress-track')).not.toBeNull();
    expect(barRender.container.querySelector('.pb-progress.is-waveform')).toBeNull();
    expect(fbMock.audio.generateFullWaveform).not.toHaveBeenCalled();

    const npRender = render(
      <NowPlayingView
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(fbMock.audio.generateFullWaveform).toHaveBeenCalledTimes(1);
      expect(npRender.container.querySelector('.np-progress.is-waveform')).not.toBeNull();
      expect(npRender.container.querySelector('.wave-stack')).not.toBeNull();
    });

    // PlayerBar stays minimal even after waveform is cached in RAM
    expect(barRender.container.querySelector('.pb-progress.is-waveform')).toBeNull();
    expect(barRender.container.querySelector('.pb-progress-track')).not.toBeNull();

    barRender.unmount();
    npRender.unmount();
  });

  it('does not request waveform at all when both PlayerBar and NowPlayingView are set to minimal', async () => {
    setScrubberMode('bar', 'minimal');
    setScrubberMode('now-playing', 'minimal');

    const track = makeTrack({
      path: 'C:\\Music\\Bloque18\\BothMinimal.flac',
      subsong: 0,
      duration: 200,
      title: 'Both Minimal',
    });
    const player = makePlayer({ state: 'playing', track, position: 20, duration: 200 });

    const rendered = render(
      <>
        <PlayerBar
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={vi.fn()}
          onOpenSettings={vi.fn()}
        />
        <NowPlayingView
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />
      </>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fbMock.audio.generateFullWaveform).not.toHaveBeenCalled();
    expect(rendered.container.querySelector('.pb-progress-track')).not.toBeNull();
    expect(rendered.container.querySelector('.np-progress-track')).not.toBeNull();
    expect(rendered.container.querySelector('.is-waveform')).toBeNull();
    rendered.unmount();
  });

  it('toggles PlayerBar and NowPlayingView seekbar styles independently from Settings and scrubber context menu', async () => {
    const track = makeTrack({
      path: 'C:\\Music\\Bloque18\\Independent.flac',
      subsong: 0,
      duration: 210,
      title: 'Independent Toggle',
    });
    const player = makePlayer({ state: 'playing', track, position: 45, duration: 210 });

    const rendered = render(
      <>
        <PlayerBar
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={vi.fn()}
          onOpenSettings={vi.fn()}
        />
        <NowPlayingView
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />
        <SettingsModal isOpen hasActiveTrack onClose={vi.fn()} onOpenMetadata={vi.fn()} />
      </>,
    );

    await waitFor(() => {
      expect(rendered.container.querySelector('.np-progress.is-waveform')).not.toBeNull();
    });
    expect(rendered.container.querySelector('.pb-progress.is-waveform')).toBeNull();

    const playerBarGroup = screen.getByRole('radiogroup', { name: 'Player Bar seekbar style' });
    const nowPlayingGroup = screen.getByRole('radiogroup', { name: 'Now Playing seekbar style' });

    // Switch PlayerBar to Waveform -> only PlayerBar changes
    fireEvent.click(within(playerBarGroup).getByRole('radio', { name: 'Waveform' }));
    await waitFor(() => {
      expect(rendered.container.querySelector('.pb-progress.is-waveform')).not.toBeNull();
    });
    expect(rendered.container.querySelector('.np-progress.is-waveform')).not.toBeNull();

    // Switch Now Playing to Minimal -> only Now Playing changes
    fireEvent.click(within(nowPlayingGroup).getByRole('radio', { name: 'Minimal' }));
    await waitFor(() => {
      expect(rendered.container.querySelector('.np-progress-track')).not.toBeNull();
      expect(rendered.container.querySelector('.np-progress.is-waveform')).toBeNull();
    });
    expect(rendered.container.querySelector('.pb-progress.is-waveform')).not.toBeNull();

    // Right-click on PlayerBar scrubber toggles only PlayerBar back to minimal
    const barSlider = rendered.container.querySelector<HTMLDivElement>('.pb-progress')!;
    fireEvent.contextMenu(barSlider);
    await waitFor(() => {
      expect(rendered.container.querySelector('.pb-progress-track')).not.toBeNull();
      expect(rendered.container.querySelector('.pb-progress.is-waveform')).toBeNull();
    });
    expect(rendered.container.querySelector('.np-progress-track')).not.toBeNull();

    rendered.unmount();
  });
});

describe('Ola C3 — AUD-027 reduced-transparency CSS contract & AUD-028 LibraryView rAF scroll coalescing', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
  });

  it('[AUD-027] disables backdrop-filter with opaque backgrounds under prefers-reduced-transparency: reduce in lyrics-lightbox.css and mini-player.css', () => {
    const lightboxCss = readStyleSheet('lyrics-lightbox.css');
    const miniCss = readStyleSheet('mini-player.css');
    const media = '@media (prefers-reduced-transparency: reduce)';

    const lightboxReduced = getCssRuleBody(lightboxCss, '.lightbox-backdrop', media);
    expect(getCssDeclaration(lightboxReduced, 'backdrop-filter')).toBe('none');
    expect(getCssDeclaration(lightboxReduced, '-webkit-backdrop-filter')).toBe('none');
    expect(getCssDeclaration(lightboxReduced, 'background')).toBe('rgb(8, 8, 12)');

    const volToastReduced = getCssRuleBody(miniCss, '.mini-vol-toast', media);
    expect(getCssDeclaration(volToastReduced, 'backdrop-filter')).toBe('none');
    expect(getCssDeclaration(volToastReduced, '-webkit-backdrop-filter')).toBe('none');
    expect(getCssDeclaration(volToastReduced, 'background')).toBe('rgb(12, 12, 16)');

    const squareOverlayReduced = getCssRuleBody(miniCss, '.mini-square-overlay', media);
    expect(getCssDeclaration(squareOverlayReduced, 'backdrop-filter')).toBe('none');
    expect(getCssDeclaration(squareOverlayReduced, '-webkit-backdrop-filter')).toBe('none');
    expect(getCssDeclaration(squareOverlayReduced, 'background')).toBe('var(--bg-base)');
  });

  it('[AUD-028] coalesces rapid LibraryView scroll events for hero ambient stage into one rAF and cancels pending rAF on unmount', () => {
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

    const stageEl = document.createElement('div');
    const stageRef = { current: stageEl };

    const albums = Array.from({ length: 4 }, (_, i) =>
      makeAlbum(`raf-lib-${i}`, [
        makeTrack({
          path: `C:\\Music\\RafLib\\${i}.flac`,
          album: `Album ${i}`,
          artist: `Artist ${i}`,
        }),
      ]),
    );

    const { container, unmount } = render(
      <LibraryView
        albums={albums}
        recentAlbums={[]}
        totalTracks={4}
        matchingTracks={[]}
        searchQuery=""
        activeFilter={null}
        onClearFilter={vi.fn()}
        sortMode="album-asc"
        onSortModeChange={vi.fn()}
        coverSize={200}
        onCoverSizeChange={vi.fn()}
        selectedAlbumId={null}
        playingAlbumKey={null}
        currentTrack={null}
        isPlaying={false}
        isLoading={false}
        isReloading={false}
        libraryEnabled
        cacheVersion={0}
        onSelectAlbum={vi.fn()}
        onReloadLibrary={vi.fn()}
        heroAmbientStageRef={stageRef}
        isHeroAmbientMounted
      />,
    );

    const libraryScroll = container.querySelector<HTMLDivElement>('.library-scroll')!;
    let currentScrollTop = 0;
    Object.defineProperty(libraryScroll, 'scrollTop', {
      configurable: true,
      get: () => currentScrollTop,
      set: (v: number) => {
        currentScrollTop = v;
      },
    });

    expect(stageEl.style.transform).toBe('translate3d(0, 0px, 0)');
    expect(stageEl.style.opacity).toBe('1.000');

    // 3 rapid scroll events within a single frame coalesce into 1 rAF and apply the latest scrollTop
    rafSpy.mockClear();
    currentScrollTop = 60;
    fireEvent.scroll(libraryScroll);
    currentScrollTop = 180;
    fireEvent.scroll(libraryScroll);
    currentScrollTop = 360;
    fireEvent.scroll(libraryScroll);

    expect(rafSpy).toHaveBeenCalledTimes(1);
    expect(stageEl.style.transform).toBe('translate3d(0, 0px, 0)');

    const [pendingId, pendingCb] = Array.from(rafQueue.entries())[0];
    rafQueue.delete(pendingId);
    act(() => {
      pendingCb(16);
    });
    expect(stageEl.style.transform).toBe('translate3d(0, -360px, 0)');
    expect(stageEl.style.opacity).toBe('0.000');

    // Unmount while a rAF is still queued must invoke cancelAnimationFrame and perform 0 writes
    cancelSpy.mockClear();
    currentScrollTop = 90;
    fireEvent.scroll(libraryScroll);
    expect(rafQueue.size).toBe(1);
    const unmountRafId = Array.from(rafQueue.keys())[0];

    unmount();
    expect(cancelSpy).toHaveBeenCalledWith(unmountRafId);
    expect(rafQueue.size).toBe(0);
    expect(stageEl.style.transform).toBe('translate3d(0, -360px, 0)');
    expect(stageEl.style.opacity).toBe('0.000');

    rafSpy.mockRestore();
    cancelSpy.mockRestore();
  });
});
