// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { OpusStageShell } from '@/components/classical/OpusStageShell';
import {
  SHUFFLE_PAUSED_TOAST,
  __resetComposerPortraitCacheForTest,
  buildClassicalIndex,
  clearAlbumBookletsCache,
  normalizeClassicalTracks,
  type ClassicalRawTags,
} from '@/classical';
import * as fbActions from '@/services/fbActions';

function buildWorksFixture() {
  const tracks = [
    // Work 1 (2 recordings): Beethoven Symphony No. 9 (Classical, Symphony)
    // Rec 1: Karajan 1963 — 24-bit / 96 kHz, 2 movements
    makeTrack({
      path: 'D:\\Classical\\Beethoven9_Karajan\\01.flac',
      absolutePath: 'D:\\Classical\\Beethoven9_Karajan\\01.flac',
      title: 'I. Allegro ma non troppo',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9 (1963)',
      albumArtist: 'Herbert von Karajan',
      genre: 'Classical',
      date: '1963',
      trackNumber: 1,
      discNumber: 1,
      duration: 940,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    makeTrack({
      path: 'D:\\Classical\\Beethoven9_Karajan\\02.flac',
      absolutePath: 'D:\\Classical\\Beethoven9_Karajan\\02.flac',
      title: 'II. Molto vivace',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9 (1963)',
      albumArtist: 'Herbert von Karajan',
      genre: 'Classical',
      date: '1963',
      trackNumber: 2,
      discNumber: 1,
      duration: 645,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    // Rec 2: Abbado 2000 — 16-bit / 44.1 kHz, 2 movements
    makeTrack({
      path: 'D:\\Classical\\Beethoven9_Abbado\\01.flac',
      absolutePath: 'D:\\Classical\\Beethoven9_Abbado\\01.flac',
      title: 'I. Allegro ma non troppo',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9 (2000)',
      albumArtist: 'Claudio Abbado',
      genre: 'Classical',
      date: '2000',
      trackNumber: 1,
      discNumber: 1,
      duration: 910,
      sampleRate: 44100,
      codec: 'FLAC',
    }),
    makeTrack({
      path: 'D:\\Classical\\Beethoven9_Abbado\\02.flac',
      absolutePath: 'D:\\Classical\\Beethoven9_Abbado\\02.flac',
      title: 'II. Molto vivace',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9 (2000)',
      albumArtist: 'Claudio Abbado',
      genre: 'Classical',
      date: '2000',
      trackNumber: 2,
      discNumber: 1,
      duration: 630,
      sampleRate: 44100,
      codec: 'FLAC',
    }),
    // Work 2 (1 recording): Bach Cello Suite No. 1 (Baroque, Suite)
    makeTrack({
      path: 'D:\\Classical\\BachSuites\\01.flac',
      absolutePath: 'D:\\Classical\\BachSuites\\01.flac',
      title: 'I. Prélude',
      artist: 'Yo-Yo Ma',
      album: 'Bach: Six Cello Suites',
      albumArtist: 'Yo-Yo Ma',
      genre: 'Baroque',
      date: '1983',
      trackNumber: 1,
      discNumber: 1,
      duration: 162,
      sampleRate: 44100,
      codec: 'FLAC',
    }),
    makeTrack({
      path: 'D:\\Classical\\BachSuites\\02.flac',
      absolutePath: 'D:\\Classical\\BachSuites\\02.flac',
      title: 'II. Allemande',
      artist: 'Yo-Yo Ma',
      album: 'Bach: Six Cello Suites',
      albumArtist: 'Yo-Yo Ma',
      genre: 'Baroque',
      date: '1983',
      trackNumber: 2,
      discNumber: 1,
      duration: 245,
      sampleRate: 44100,
      codec: 'FLAC',
    }),
    // Work 3 (1 recording): Chopin Piano Concerto No. 1 (Romantic, Concerto)
    makeTrack({
      path: 'D:\\Classical\\Chopin1\\01.flac',
      absolutePath: 'D:\\Classical\\Chopin1\\01.flac',
      title: 'I. Allegro maestoso',
      artist: 'Krystian Zimerman',
      album: 'Chopin: Piano Concertos',
      albumArtist: 'Krystian Zimerman',
      genre: 'Classical',
      date: '1999',
      trackNumber: 1,
      discNumber: 1,
      duration: 1200,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
  ];

  const rawTags = new Map<string, ClassicalRawTags>([
    [
      tracks[0].path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        movementName: 'I. Allegro ma non troppo',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
    [
      tracks[1].path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        movementName: 'II. Molto vivace',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
    [
      tracks[2].path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        movementName: 'I. Allegro ma non troppo',
        conductor: 'Claudio Abbado',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 16,
        encoding: 'lossless',
      },
    ],
    [
      tracks[3].path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        movementName: 'II. Molto vivace',
        conductor: 'Claudio Abbado',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 16,
        encoding: 'lossless',
      },
    ],
    [
      tracks[4].path,
      {
        composer: 'Johann Sebastian Bach',
        work: 'Cello Suite No. 1 in G major, BWV 1007',
        movementName: 'I. Prélude',
        performer: 'Yo-Yo Ma',
        bitDepth: 16,
        encoding: 'lossless',
      },
    ],
    [
      tracks[5].path,
      {
        composer: 'Johann Sebastian Bach',
        work: 'Cello Suite No. 1 in G major, BWV 1007',
        movementName: 'II. Allemande',
        performer: 'Yo-Yo Ma',
        bitDepth: 16,
        encoding: 'lossless',
      },
    ],
    [
      tracks[6].path,
      {
        composer: 'Frédéric Chopin',
        work: 'Piano Concerto No. 1 in E minor, Op. 11',
        movementName: 'I. Allegro maestoso',
        performer: 'Krystian Zimerman',
        orchestra: 'Polish Festival Orchestra',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
  ]);

  const normalized = normalizeClassicalTracks(tracks, rawTags);
  return {
    tracks,
    index: buildClassicalIndex(normalized),
  };
}

describe('Opus Works View & Work Detail Comparator', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    clearAlbumBookletsCache();
    __resetComposerPortraitCacheForTest();
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 404 }) as unknown as typeof fetch;
  });

  afterEach(() => {
    clearAlbumBookletsCache();
    __resetComposerPortraitCacheForTest();
    window.localStorage.clear();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('defaults to Gallery view with covers and recording badges, switches to Index view, and sorts works', () => {
    const { index } = buildWorksFixture();

    render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="works"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
      />,
    );

    // No redundant Works H1 or Configure Opus button
    expect(screen.queryByRole('heading', { name: /^Works$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Configure Opus/i })).not.toBeInTheDocument();

    // Gallery mode is active by default
    const viewModeGroup = screen.getByRole('radiogroup', { name: 'Works view mode' });
    expect(within(viewModeGroup).getByRole('radio', { name: 'Gallery' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const gallery = screen.getByRole('list', { name: 'Works gallery' });
    expect(within(gallery).getAllByRole('listitem')).toHaveLength(3);
    expect(within(gallery).getByText('2 recordings')).toBeInTheDocument();
    expect(within(gallery).getByText('Symphony No. 9 in D minor, Op. 125')).toBeInTheDocument();
    expect(
      within(gallery).getByRole('button', {
        name: /Play Work: Symphony No\. 9 in D minor, Op\. 125/i,
      }),
    ).toBeInTheDocument();

    // Sort by Recordings puts the 2-recording work first
    fireEvent.click(screen.getByRole('button', { name: 'Sort works' }));
    const sortMenu = screen.getByRole('listbox', { name: 'Sort works options' });
    fireEvent.click(within(sortMenu).getByRole('option', { name: 'Recordings' }));
    const sortedCards = within(gallery).getAllByRole('listitem');
    expect(sortedCards[0]).toHaveTextContent('Symphony No. 9 in D minor, Op. 125');

    // Toggle to Index view (compact editorial list with cover thumbnails)
    fireEvent.click(within(viewModeGroup).getByRole('radio', { name: 'Index' }));
    expect(screen.queryByRole('list', { name: 'Works gallery' })).not.toBeInTheDocument();
    const indexList = screen.getByRole('list', { name: 'Works index' });
    expect(within(indexList).getAllByRole('listitem')).toHaveLength(3);
    expect(within(indexList).getByText('Symphony No. 9 in D minor, Op. 125')).toBeInTheDocument();
  });

  it('synchronizes Period and Form filters from Explore jumps and allows refining or clearing filters', () => {
    const { index } = buildWorksFixture();

    render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="explore"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
      />,
    );

    // Jump from Explore Form chip ("Concerto") into Works
    const formsGroup = screen.getByRole('group', { name: 'Forms' });
    fireEvent.click(within(formsGroup).getByRole('button', { name: /Concerto/i }));

    expect(screen.getByText('Form: Concerto')).toBeInTheDocument();
    const gallery = screen.getByRole('list', { name: 'Works gallery' });
    expect(within(gallery).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(gallery).getByText('Piano Concerto No. 1 in E minor, Op. 11'),
    ).toBeInTheDocument();

    // Clear filter restores all 3 works
    fireEvent.click(screen.getByRole('button', { name: /Clear filter/i }));
    expect(within(gallery).getAllByRole('listitem')).toHaveLength(3);

    // Filter by Period dropdown ("Baroque")
    fireEvent.click(screen.getByRole('button', { name: 'Filter works by period' }));
    const periodMenu = screen.getByRole('listbox', { name: 'Period options' });
    fireEvent.click(within(periodMenu).getByRole('option', { name: /Baroque/i }));

    expect(screen.getByText('Period: Baroque')).toBeInTheDocument();
    expect(within(gallery).getAllByRole('listitem')).toHaveLength(1);
    expect(within(gallery).getByText('Cello Suite No. 1 in G major, BWV 1007')).toBeInTheDocument();
  });

  it('opens OpusWorkDetailView, collapses movements on multi-recording works, expands on single-recording works, and supports booklet & queue actions', async () => {
    const { tracks, index } = buildWorksFixture();
    fbMock.file.list.mockImplementation(async (dirPath: string) => {
      if (dirPath.includes('Beethoven9_Karajan')) {
        return { success: true, files: ['Digital-Booklet.pdf'], directories: [], items: [] };
      }
      return { success: true, files: [], directories: [], items: [] };
    });

    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);
    const nextSpy = vi.spyOn(fbActions, 'playTracksNext').mockResolvedValue(true);
    const queueSpy = vi.spyOn(fbActions, 'queueTracks').mockResolvedValue(true);
    const onToast = vi.fn();

    render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="works"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={tracks[5]}
        isPlaying
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
        onToast={onToast}
      />,
    );

    // Open multi-recording work (Beethoven 9: 2 recordings)
    fireEvent.click(
      screen.getByRole('listitem', {
        name: /Symphony No\. 9 in D minor, Op\. 125 by Ludwig van Beethoven/i,
      }),
    );

    expect(screen.getByRole('button', { name: /Back to Works/i })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Symphony No. 9 in D minor, Op. 125' }),
    ).toBeInTheDocument();

    // Both recordings shown with technical badges
    expect(screen.getByText('Herbert von Karajan')).toBeInTheDocument();
    expect(screen.getByText('Claudio Abbado')).toBeInTheDocument();
    expect(screen.getByText('FLAC · 24-bit / 96 kHz')).toBeInTheDocument();
    expect(screen.getByText('FLAC · 16-bit / 44.1 kHz')).toBeInTheDocument();

    // BookletButton appears for the Karajan recording with PDF
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Booklet / Notes' })).toBeInTheDocument();
    });

    // Movements are COLLAPSED by default when a work has multiple recordings
    const toggleButtons = screen.getAllByRole('button', { name: /Show movements/i });
    expect(toggleButtons).toHaveLength(2);
    expect(screen.queryByRole('list', { name: /Movements — Herbert von Karajan/i })).toBeNull();

    // Expand Karajan recording movements
    fireEvent.click(toggleButtons[0]);
    const karajanMovements = screen.getByRole('list', {
      name: /Movements — Herbert von Karajan/i,
    });
    expect(within(karajanMovements).getByText('I. Allegro ma non troppo')).toBeInTheDocument();
    expect(within(karajanMovements).getByText('II. Molto vivace')).toBeInTheDocument();

    // Clicking movement 2 plays from movementIndex=1 in strict order
    fireEvent.click(within(karajanMovements).getByRole('button', { name: /II\. Molto vivace/i }));
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(playSpy).toHaveBeenCalledWith([tracks[0], tracks[1]], 1);

    // Secondary actions: Play Next & Add to Queue on Karajan recording
    const karajanBlock = screen.getByRole('article', { name: 'Herbert von Karajan' });
    fireEvent.click(within(karajanBlock).getByRole('button', { name: 'Play Next' }));
    await waitFor(() => {
      expect(nextSpy).toHaveBeenCalledWith([tracks[0], tracks[1]]);
    });
    fireEvent.click(within(karajanBlock).getByRole('button', { name: 'Add to Queue' }));
    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith([tracks[0], tracks[1]]);
    });

    // Return to Works and open single-recording work (Bach Cello Suite No. 1)
    fireEvent.click(screen.getByRole('button', { name: /Back to Works/i }));
    fireEvent.click(
      screen.getByRole('listitem', {
        name: /Cello Suite No\. 1 in G major, BWV 1007 by Johann Sebastian Bach/i,
      }),
    );

    // Movements are EXPANDED by default for a single-recording work, showing active movement indicator
    const bachMovements = screen.getByRole('list', { name: /Movements — Yo-Yo Ma/i });
    expect(within(bachMovements).getByText('I. Prélude')).toBeInTheDocument();
    const activeMovBtn = within(bachMovements).getByRole('button', { name: /II\. Allemande/i });
    expect(activeMovBtn).toHaveAttribute('aria-current', 'true');
  });

  it('pauses shuffle and emits the Shuffle paused toast when triggering Play Work while shuffle is enabled', async () => {
    const { tracks, index } = buildWorksFixture();
    fbMock.player.getOrder.mockResolvedValue({
      success: true,
      order: 4,
      orderName: 'shuffle-tracks',
    });
    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);
    const onToast = vi.fn();

    render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="works"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
        onToast={onToast}
      />,
    );

    // Open single-recording Bach work and trigger Play Work
    fireEvent.click(
      screen.getByRole('listitem', {
        name: /Cello Suite No\. 1 in G major, BWV 1007 by Johann Sebastian Bach/i,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Play Work' }));

    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(fbMock.player.setOrder).toHaveBeenCalledWith('default');
    expect(playSpy).toHaveBeenCalledWith([tracks[4], tracks[5]], 0);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(SHUFFLE_PAUSED_TOAST);
    });
  });

  it('returns to the originating composer when opening a work from Composer Detail and pauses shuffle on Play Work from Explore', async () => {
    const { index } = buildWorksFixture();
    fbMock.player.getOrder.mockResolvedValue({
      success: true,
      order: 3,
      orderName: 'random',
    });
    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);
    const onToast = vi.fn();

    render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="explore"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
        onToast={onToast}
      />,
    );

    // Trigger Play Work from Explore Hero while random order is active
    fireEvent.click(screen.getByRole('button', { name: 'Play Work' }));
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(fbMock.player.setOrder).toHaveBeenCalledWith('default');
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(SHUFFLE_PAUSED_TOAST);
    });

    // Click composer name in Hero -> Composer Detail -> open Work -> Back returns to Composer Detail
    const heroComposerBtn = screen.getByRole('button', { name: 'Ludwig van Beethoven' });
    fireEvent.click(heroComposerBtn);
    expect(screen.getByRole('button', { name: /Back to Composers/i })).toBeInTheDocument();

    const composerWorks = screen.getByRole('region', { name: 'Composer works' });
    fireEvent.click(
      within(composerWorks).getByRole('button', {
        name: /^Symphony No\. 9 in D minor, Op\. 125/i,
      }),
    );

    const backToComposerBtn = screen.getByRole('button', {
      name: /Back to Ludwig van Beethoven/i,
    });
    expect(backToComposerBtn).toBeInTheDocument();
    fireEvent.click(backToComposerBtn);

    expect(screen.getByRole('button', { name: /Back to Composers/i })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Ludwig van Beethoven' }),
    ).toBeInTheDocument();
  });
});
