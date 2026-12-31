// @vitest-environment happy-dom
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeAlbum, makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import type { PlaybackHookResult } from '@/hooks/usePlayback';
import type { PlaybackSnapshot } from '@/types/models';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';
import {
  __resetClassicalPrefsForTest,
  clearAlbumBookletsCache,
  clearClassicalTagCache,
  type ClassicalPlaybackMeta,
} from '@/classical';
import { App } from '@/App';
import { PlayerBar } from '@/components/PlayerBar';
import { NowPlayingView } from '@/components/NowPlayingView';
import { AlbumDetailPanel } from '@/components/AlbumDetailPanel';
import { clearAlbumExtraMetaCache } from '@/services/fbActions';
import { playbackClock } from '@/services/playbackClock';
import { syncVolumeState } from '@/services/volumeStore';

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

const SAMPLE_CLASSICAL_META: ClassicalPlaybackMeta = {
  composerName: 'Ludwig van Beethoven',
  workTitle: 'Symphony No. 9 in D minor, Op. 125',
  movementTitle: 'II. Molto vivace',
  movementPosition: 2,
  movementTotal: 4,
  movementProgressLabel: 'II. Molto vivace · Mov. 2 de 4',
  creditsLine: 'Berliner Philharmoniker · Herbert von Karajan',
  albumDir: 'D:\\Classical\\Beethoven9',
};

describe('Classical Playback UI (PlayerBar, NowPlayingView, AlbumDetailPanel & App continuity)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    __resetClassicalPrefsForTest();
    clearAlbumBookletsCache();
    clearClassicalTagCache();
    clearAlbumExtraMetaCache();
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    playbackClock.sync({ playing: false, position: 0, duration: 0 });
    syncVolumeState({ volume: 100, volumeDb: 0, isMuted: false });
  });

  afterEach(() => {
    __resetClassicalPrefsForTest();
    clearAlbumBookletsCache();
    clearClassicalTagCache();
    clearAlbumExtraMetaCache();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('renders classical hierarchy in PlayerBar when classicalMeta is provided and preserves exact standard DOM when null', () => {
    const standardTrack = makeTrack({
      path: 'C:\\Music\\InRainbows\\03.flac',
      title: 'Nude',
      artist: 'Radiohead',
      album: 'In Rainbows',
      date: '2007',
    });
    const player = makePlayer({ track: standardTrack });

    const { container, rerender } = render(
      <PlayerBar
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
        classicalMeta={null}
      />,
    );

    const meta = container.querySelector('.pb-track-meta')!;
    expect(Array.from(meta.children).map((el) => el.className)).toEqual([
      'pb-album-kicker',
      'pb-track-title-row',
      'pb-track-artist',
    ]);
    expect(meta.querySelector('.pb-track-title')?.textContent).toBe('Nude');
    expect(meta.querySelector('.pb-classical-composer')).toBeNull();

    // Now supply classicalMeta while staying in Standard Mode context
    const classicalTrack = makeTrack({
      path: 'D:\\Classical\\Beethoven9\\02.flac',
      title: 'II. Molto vivace',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9',
      genre: 'Classical',
    });

    rerender(
      <PlayerBar
        player={makePlayer({ track: classicalTrack })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
        classicalMeta={SAMPLE_CLASSICAL_META}
      />,
    );

    expect(container.querySelector('.pb-classical-composer')?.textContent).toBe(
      'Ludwig van Beethoven',
    );
    expect(container.querySelector('.pb-track-title.pb-classical-work')?.textContent).toBe(
      'Symphony No. 9 in D minor, Op. 125',
    );
    const subEl = container.querySelector('.pb-classical-sub');
    expect(subEl?.textContent).toBe(
      'II. Molto vivace · Mov. 2 de 4 · Berliner Philharmoniker · Herbert von Karajan',
    );
    expect(subEl?.getAttribute('title')).toBe(
      'II. Molto vivace · Mov. 2 de 4 · Berliner Philharmoniker · Herbert von Karajan',
    );
    expect(container.querySelector('.pb-album-kicker')).toBeNull();
  });

  it('inverts typography hierarchy in NowPlayingView for classicalMeta, integrates BookletButton, and keeps standard layout when null', async () => {
    const standardTrack = makeTrack({
      path: 'C:\\Music\\InRainbows\\03.flac',
      title: 'Nude',
      artist: 'Radiohead',
      album: 'In Rainbows',
      date: '2007',
    });

    const { container, rerender } = render(
      <NowPlayingView
        player={makePlayer({ track: standardTrack })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        classicalMeta={null}
      />,
    );

    expect(container.querySelector('.np-album-kicker-name')?.textContent).toBe('In Rainbows');
    expect(container.querySelector('h1.np-title')?.textContent).toBe('Nude');
    expect(container.querySelector('.np-artist')?.textContent).toBe('Radiohead');
    expect(container.querySelector('.np-classical-composer')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Booklet / Notas' })).not.toBeInTheDocument();

    // Classical track + PDF booklet present in album folder
    fbMock.file.list.mockImplementation(async (dir: string) => {
      if (dir === 'D:\\Classical\\Beethoven9') {
        return {
          success: true,
          files: ['Programme Notes.pdf'],
          directories: [],
          items: ['Programme Notes.pdf'],
        };
      }
      return { success: true, files: [], directories: [], items: [] };
    });
    const classicalTrack = makeTrack({
      path: 'D:\\Classical\\Beethoven9\\02.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\02.flac',
      title: 'II. Molto vivace',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9',
      genre: 'Classical',
    });

    rerender(
      <NowPlayingView
        player={makePlayer({ track: classicalTrack })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        classicalMeta={SAMPLE_CLASSICAL_META}
      />,
    );

    expect(container.querySelector('.np-classical-composer')?.textContent).toBe(
      'Ludwig van Beethoven',
    );
    expect(container.querySelector('h1.np-title.np-classical-work')?.textContent).toBe(
      'Symphony No. 9 in D minor, Op. 125',
    );
    expect(container.querySelector('.np-classical-movement')?.textContent).toBe(
      'II. Molto vivace · Mov. 2 de 4',
    );
    expect(container.querySelector('.np-classical-credits')?.textContent).toBe(
      'Berliner Philharmoniker · Herbert von Karajan',
    );
    expect(container.querySelector('.np-album-kicker')).toBeNull();

    expect(await screen.findByRole('button', { name: 'Booklet / Notas' })).toBeInTheDocument();
  });

  it('renders BookletButton discreetly inside AlbumDetailPanel header only when PDFs exist', async () => {
    const album = makeAlbum({
      id: 'alb-booklet',
      title: 'Symphony No. 9',
      artist: 'Berliner Philharmoniker',
      tracks: [
        makeTrack({
          path: 'D:\\Classical\\Beethoven9\\01.flac',
          album: 'Symphony No. 9',
          artist: 'Berliner Philharmoniker',
        }),
      ],
    });

    fbMock.file.list.mockResolvedValueOnce({
      success: true,
      files: ['Booklet.pdf'],
      directories: [],
      items: ['Booklet.pdf'],
    });

    const { container } = render(
      <AlbumDetailPanel
        album={album}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onClose={vi.fn()}
      />,
    );

    const btn = await screen.findByRole('button', { name: 'Booklet / Notas' });
    expect(btn.closest('.album-hero-actions')).not.toBeNull();
    expect(container.querySelector('.booklet-btn--header')).toBe(btn);
  });

  it('automatically applies classical PlayerBar typography in App even while browsing Atelier (standard mode)', async () => {
    const beethovenTrack = makeTrack({
      path: 'D:\\Classical\\Beethoven9\\02.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\02.flac',
      title: 'Symphony No. 9 in D minor, Op. 125: II. Molto vivace',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9',
      albumArtist: 'Ludwig van Beethoven',
      genre: 'Classical',
      trackNumber: 2,
      duration: 645,
    });
    const jazzTrack = makeTrack({
      path: 'C:\\Music\\Jazz\\01.flac',
      absolutePath: 'C:\\Music\\Jazz\\01.flac',
      title: 'So What',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      albumArtist: 'Miles Davis',
      genre: 'Jazz',
      trackNumber: 1,
      duration: 560,
    });

    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 2 });
    fbMock.library.getAll.mockResolvedValue({
      success: true,
      tracks: [
        { ...beethovenTrack, index: 0 },
        { ...jazzTrack, index: 1 },
      ],
    });
    fbMock.titleformat.evalFieldsBatch.mockResolvedValue({
      success: true,
      results: [
        {
          path: beethovenTrack.path,
          success: true,
          infoAvailable: true,
          composer: 'Ludwig van Beethoven',
          work: 'Symphony No. 9 in D minor, Op. 125',
          movementName: 'II. Molto vivace',
          orchestra: 'Berliner Philharmoniker',
          conductor: 'Herbert von Karajan',
        },
      ],
    });
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: true,
      track: beethovenTrack,
    });
    fbMock.player.getPosition.mockResolvedValue({ success: true, position: 30, duration: 645 });

    const { container } = render(<App />);

    // Stays in Atelier (standard) mode while classical track is playing
    await waitFor(() => {
      expect(container.querySelector('.app-shell')).toHaveAttribute(
        'data-library-mode',
        'standard',
      );
      expect(container.querySelector('.pb-classical-composer')?.textContent).toBe(
        'Ludwig van Beethoven',
      );
      expect(container.querySelector('.pb-track-title.pb-classical-work')?.textContent).toBe(
        'Symphony No. 9 in D minor, Op. 125',
      );
    });
  });
});
