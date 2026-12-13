// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { useRef, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

vi.mock('@/components/now-playing/NowPlayingBackdrop', () => ({
  useAmbientBackdrop: () => ({ current: null, previous: null, epoch: 0 }),
  computeBackdropStageStyle: () => ({}),
  NowPlayingBackdrop: () => <div data-testid="mock-backdrop" />,
}));

vi.mock('@/services/uiPrefs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/uiPrefs')>();
  return {
    ...actual,
    useShowRatings: () => true,
  };
});

import type { PlaylistInfo, PlaylistTrackPartial } from 'foo-webview-sdk';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import type { AlbumGroup, PlaybackSnapshot, Track } from '@/types/models';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';
import { clearAlbumExtraMetaCache } from '@/services/fbActions';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { playbackClock } from '@/services/playbackClock';
import { PlaylistsView } from '@/components/PlaylistsView';
import { MetadataModal } from '@/components/MetadataModal';
import { ArtworkLightbox } from '@/components/ArtworkLightbox';
import { NowPlayingView } from '@/components/NowPlayingView';
import { AlbumDetailPanel } from '@/components/AlbumDetailPanel';
import { NowPlayingSidePanel } from '@/components/now-playing/NowPlayingSidePanel';
import { SyncedLyricsPanel } from '@/components/SyncedLyricsPanel';
import { PlaybackScrubber } from '@/components/PlaybackScrubber';
import { ThinSlider } from '@/components/ThinSlider';
import { AlbumShowcaseCarousel } from '@/components/AlbumShowcaseCarousel';
import { ModalShell } from '@/components/ModalShell';
import { Sidebar } from '@/components/Sidebar';
import { MiniPlayerView } from '@/components/MiniPlayerView';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';

const readStyleSheet = (name: string): string =>
  readFileSync(path.resolve(__dirname, '../styles', name), 'utf8');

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

      // Failed delete must emit failure toast, never false "Deleted" toast
      await user.click(screen.getByRole('button', { name: 'Playlist options' }));
      await user.click(screen.getByRole('menuitem', { name: 'Delete Playlist' }));

      await waitFor(() => {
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
  });

  // (b) MetadataModal
  describe('MetadataModal', () => {
    it('resets dirty state and disables Write Tags while loading after a track change', async () => {
      const user = userEvent.setup();
      const trackA = makeTrack({ path: 'C:\\Music\\A.flac', title: 'Track A' });
      const trackB = makeTrack({ path: 'C:\\Music\\B.flac', title: 'Track B' });
      const readB = createDeferred<{
        success: boolean;
        tags: Record<string, string>;
        info: Record<string, unknown>;
      }>();

      fbMock.metadata.read.mockImplementation((key: string) => {
        if (key === trackA.path) {
          return Promise.resolve({
            success: true,
            tags: { TITLE: 'Track A', ARTIST: 'Artist A', ALBUM: 'Album A' },
            info: { codec: 'FLAC', sampleRate: 44100, channels: 2, duration: 200 },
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
        info: { codec: 'FLAC', sampleRate: 96000, channels: 2, duration: 240 },
      });

      expect(await screen.findByDisplayValue('Track B')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Write Tags' })).toBeDisabled();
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
      await user.click(screen.getByRole('tab', { name: 'page 02' }));
      await waitFor(() => {
        expect(screen.getByText('No artwork available')).toBeInTheDocument();
      });
      expect(getDiagEntries().length).toBeGreaterThan(0);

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

      // Plain Space on non-interactive surface toggles play/pause
      fireEvent.keyDown(screen.getByTestId('neutral-surface'), { key: ' ', code: 'Space' });
      expect(player.togglePlayPause).toHaveBeenCalledTimes(1);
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
  if (varMatch) {
    const val = tokens.get(varMatch[1]);
    expect(val, `Expected token ${varMatch[1]} in base.css`).toBeTypeOf('number');
    return val!;
  }
  return Number(raw);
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

    expect(playlistsCss).toMatch(
      /\.pl-track-row\s*\{[^}]*grid-template-columns:\s*36px 38px minmax\(0,\s*1\.8fr\) minmax\(0,\s*1\.1fr\) auto 52px;/,
    );
    expect(playlistsCss).toMatch(
      /\.pl-track-row\.is-editable\s*\{[^}]*grid-template-columns:\s*36px 38px minmax\(0,\s*1\.8fr\) minmax\(0,\s*1\.1fr\) auto 50px 76px;/,
    );
  });

  it('defines compact MiniPlayer positioning/breakpoints, NowPlaying side-panel responsiveness, and bounded Library popovers', () => {
    const miniPlayerCss = readStyleSheet('mini-player.css');
    const nowPlayingCss = readStyleSheet('now-playing.css');
    const libraryCss = readStyleSheet('library.css');

    expect(miniPlayerCss).toMatch(
      /\.mini-player-shell\.is-horizontal \.mini-win-actions\s*\{[^}]*position:\s*absolute;[^}]*top:\s*8px;[^}]*right:\s*8px;[^}]*z-index:\s*5;/s,
    );
    expect(miniPlayerCss).toContain('@media (max-width: 340px)');
    expect(miniPlayerCss).toContain('@media (max-width: 280px)');
    expect(miniPlayerCss).toContain('@media (max-height: 180px)');

    expect(nowPlayingCss).toMatch(/\.np-side-panel\s*\{[^}]*min-width:\s*0;/s);
    expect(nowPlayingCss).toMatch(/@media \(max-width:\s*960px\)[\s\S]*?\.np-content\.has-side/);
    expect(nowPlayingCss).toMatch(/@media \(max-width:\s*720px\)[\s\S]*?\.np-content\.has-side/);

    expect(libraryCss).toMatch(
      /\.sort-dropdown-menu\s*\{[^}]*max-height:\s*calc\(100vh - var\(--playerbar-offset\) - 120px\);[^}]*overflow-y:\s*auto;/s,
    );
    expect(libraryCss).toMatch(
      /\.view-options-menu\s*\{[^}]*max-height:\s*calc\(100vh - var\(--playerbar-offset\) - 120px\);[^}]*overflow-y:\s*auto;/s,
    );
  });
});
