// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

const CONCERTO_META: ClassicalPlaybackMeta = {
  composerName: 'Sergei Rachmaninoff',
  workTitle: 'Piano Concerto No. 2 in C Minor, Op. 18',
  movementTitle: 'II. Adagio sostenuto',
  movementPosition: 2,
  movementTotal: 3,
  movementProgressLabel: 'II. Adagio sostenuto',
  creditsList: ['Khatia Buniatishvili', 'Paavo Järvi', 'Czech Philharmonic Orchestra'],
  primaryCredits: ['Khatia Buniatishvili', 'Paavo Järvi', 'Czech Philharmonic Orchestra'],
  overflowCreditsCount: 0,
  creditsLine: 'Khatia Buniatishvili · Paavo Järvi · Czech Philharmonic Orchestra',
  albumDir: 'D:\\Classical\\Rachmaninoff',
};

const STANDALONE_META: ClassicalPlaybackMeta = {
  composerName: 'Samuel Barber',
  workTitle: 'Adagio for Strings, Op. 11',
  movementTitle: 'Adagio for Strings, Op. 11',
  movementPosition: 1,
  movementTotal: 1,
  movementProgressLabel: '',
  creditsList: ['Leonard Bernstein', 'New York Philharmonic'],
  primaryCredits: ['Leonard Bernstein', 'New York Philharmonic'],
  overflowCreditsCount: 0,
  creditsLine: 'Leonard Bernstein · New York Philharmonic',
  albumDir: 'D:\\Classical\\Barber',
};

const LARGE_ENSEMBLE_LONG_TITLE_META: ClassicalPlaybackMeta = {
  composerName: 'Ludwig van Beethoven',
  workTitle:
    'Symphony No. 9 in D Minor, Op. 125 "Choral" (Complete 1963 Berlin Philharmonic Recording)',
  movementTitle: 'IV. Presto – Allegro assai',
  movementPosition: 4,
  movementTotal: 4,
  movementProgressLabel: 'IV. Presto – Allegro assai',
  creditsList: [
    'Gundula Janowitz',
    'Hilde Rössl-Majdan',
    'Waldemar Kmentt',
    'Walter Berry',
    'Herbert von Karajan',
    'Berliner Philharmoniker',
  ],
  primaryCredits: ['Gundula Janowitz', 'Hilde Rössl-Majdan', 'Waldemar Kmentt'],
  overflowCreditsCount: 3,
  creditsLine:
    'Gundula Janowitz · Hilde Rössl-Majdan · Waldemar Kmentt · Walter Berry · Herbert von Karajan · Berliner Philharmoniker',
  albumDir: 'D:\\Classical\\Beethoven9',
};

const SPANISH_UI_RE =
  /\b(?:Explorar|Compositores|Obras|Intérpretes|Álbumes|Buscar|Carpetas|Metadatos|Géneros|Exclusiones|Añadir|Eliminar|Restaurar|Configurar|Reproducir|Grabaciones|pistas?|libreto|Notas|Mov\.\s*\d+\s+(?:de|of)\s+\d+)\b/i;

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

  it('renders exactly 3 clean lines in PlayerBar for concertos and standalone pieces while preserving standard DOM when null', () => {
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

    // Multi-movement concerto -> 3 lines: Composer, Work Title, Movement (full tooltip with work + movement + credits)
    const concertoTrack = makeTrack({
      path: 'D:\\Classical\\Rachmaninoff\\02.flac',
      title: 'II. Adagio sostenuto',
      artist: 'Khatia Buniatishvili; Paavo Järvi; Czech Philharmonic Orchestra',
      album: 'Rachmaninoff: Piano Concertos Nos. 2 & 3',
      genre: 'Classical',
    });

    rerender(
      <PlayerBar
        player={makePlayer({ track: concertoTrack })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
        classicalMeta={CONCERTO_META}
      />,
    );

    const concertoChildren = Array.from(container.querySelector('.pb-track-meta')!.children);
    expect(concertoChildren).toHaveLength(3);
    expect(container.querySelector('.pb-classical-composer')?.textContent).toBe(
      'Sergei Rachmaninoff',
    );
    expect(container.querySelector('.pb-track-title.pb-classical-work')?.textContent).toBe(
      'Piano Concerto No. 2 in C Minor, Op. 18',
    );
    const subEl = container.querySelector('.pb-classical-sub');
    expect(subEl?.textContent).toBe('II. Adagio sostenuto');
    expect(subEl?.getAttribute('title')).toBe(
      'Piano Concerto No. 2 in C Minor, Op. 18 · II. Adagio sostenuto · Khatia Buniatishvili · Paavo Järvi · Czech Philharmonic Orchestra',
    );
    expect(container.querySelector('.pb-album-kicker')).toBeNull();

    // Standalone single-movement piece -> 3rd line shows creditsLine instead of empty movement
    const standaloneTrack = makeTrack({
      path: 'D:\\Classical\\Barber\\01.flac',
      title: 'Adagio for Strings, Op. 11',
      artist: 'New York Philharmonic',
      album: 'Barber: Adagio',
      genre: 'Classical',
    });

    rerender(
      <PlayerBar
        player={makePlayer({ track: standaloneTrack })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
        classicalMeta={STANDALONE_META}
      />,
    );

    const standaloneChildren = Array.from(container.querySelector('.pb-track-meta')!.children);
    expect(standaloneChildren).toHaveLength(3);
    expect(container.querySelector('.pb-classical-composer')?.textContent).toBe('Samuel Barber');
    expect(container.querySelector('.pb-track-title.pb-classical-work')?.textContent).toBe(
      'Adagio for Strings, Op. 11',
    );
    const standaloneSub = container.querySelector('.pb-classical-sub');
    expect(standaloneSub?.textContent).toBe('Leonard Bernstein · New York Philharmonic');
    expect(standaloneSub?.getAttribute('title')).toBe(
      'Adagio for Strings, Op. 11 · Leonard Bernstein · New York Philharmonic',
    );
  });

  it('renders NowPlayingView without Mov. X of/de Y, with adaptive data-title-density, +N overflow popover, Booklet, and zero Spanish strings', async () => {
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
    expect(screen.queryByRole('button', { name: 'Booklet' })).not.toBeInTheDocument();

    // Long work title + 6 performers (>3 credits -> +3 overflow popover) + PDF booklet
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
    const beethovenTrack = makeTrack({
      path: 'D:\\Classical\\Beethoven9\\04.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\04.flac',
      title: 'IV. Presto – Allegro assai',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9',
      genre: 'Classical',
    });

    rerender(
      <NowPlayingView
        player={makePlayer({ track: beethovenTrack })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        classicalMeta={LARGE_ENSEMBLE_LONG_TITLE_META}
      />,
    );

    expect(container.querySelector('.np-classical-composer')?.textContent).toBe(
      'Ludwig van Beethoven',
    );
    const workHeading = container.querySelector('h1.np-title.np-classical-work');
    expect(workHeading?.textContent).toBe(LARGE_ENSEMBLE_LONG_TITLE_META.workTitle);
    expect(workHeading).toHaveAttribute('data-title-density', 'long');

    const movementEl = container.querySelector('.np-classical-movement');
    expect(movementEl?.textContent).toBe('IV. Presto – Allegro assai');
    expect(movementEl?.textContent).not.toMatch(/Mov\.\s*\d+/i);

    expect(container.querySelector('.np-classical-credits')?.textContent).toBe(
      'Gundula Janowitz · Hilde Rössl-Majdan · Waldemar Kmentt',
    );

    const overflowBtn = screen.getByRole('button', { name: 'Show all 6 performers' });
    expect(overflowBtn).toHaveTextContent('+3');
    fireEvent.click(overflowBtn);

    const creditsPopover = screen.getByRole('dialog', { name: 'Full performer credits' });
    expect(creditsPopover).toHaveClass('output-popover', 'np-credits-popover');
    expect(creditsPopover).toHaveTextContent('Walter Berry');
    expect(creditsPopover).toHaveTextContent('Herbert von Karajan');
    expect(creditsPopover).toHaveTextContent('Berliner Philharmoniker');

    // Escape closes overflow popover
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      screen.queryByRole('dialog', { name: 'Full performer credits' }),
    ).not.toBeInTheDocument();

    expect(await screen.findByRole('button', { name: 'Booklet' })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(SPANISH_UI_RE);

    // Standalone piece omits movement line and uses "short" density
    rerender(
      <NowPlayingView
        player={makePlayer({
          track: makeTrack({
            path: 'D:\\Classical\\Barber\\01.flac',
            title: 'Adagio for Strings, Op. 11',
            genre: 'Classical',
          }),
        })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        classicalMeta={STANDALONE_META}
      />,
    );

    expect(container.querySelector('h1.np-title.np-classical-work')).toHaveAttribute(
      'data-title-density',
      'short',
    );
    expect(container.querySelector('.np-classical-movement')).toBeNull();
    expect(container.querySelector('.np-credits-overflow-btn')).toBeNull();
    expect(container.querySelector('.np-classical-credits')?.textContent).toBe(
      'Leonard Bernstein · New York Philharmonic',
    );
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

    const btn = await screen.findByRole('button', { name: 'Booklet / Notes' });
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
      expect(container.querySelector('.pb-classical-sub')?.textContent).toBe('II. Molto vivace');
    });
  });
});
