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
  __resetWikimediaMediaCacheForTest,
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
      title: 'I. Allegro ma non troppo (Live)',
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
      title: 'II. Molto vivace (Live)',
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
        movementName: 'I. Allegro ma non troppo (Live)',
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
        movementName: 'II. Molto vivace (Live)',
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

describe('Opus Works View & Unified Work Detail View', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    clearAlbumBookletsCache();
    __resetComposerPortraitCacheForTest();
    __resetWikimediaMediaCacheForTest();
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 404 }) as unknown as typeof fetch;
  });

  afterEach(() => {
    clearAlbumBookletsCache();
    __resetComposerPortraitCacheForTest();
    __resetWikimediaMediaCacheForTest();
    window.localStorage.clear();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('defaults to Catalog view grouped by composer, supports sorting, and toggles cleanly to Gallery view', async () => {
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

    // Catalog mode is active by default (grouped by composer)
    const viewModeGroup = await screen.findByRole('radiogroup', { name: 'Works view mode' });
    // No redundant Works H1 or Configure Opus button
    expect(screen.queryByRole('heading', { name: /^Works$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Configure Opus/i })).not.toBeInTheDocument();
    expect(within(viewModeGroup).getByRole('radio', { name: 'Catalog' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const catalog = screen.getByRole('list', { name: 'Works catalog' });
    expect(within(catalog).getAllByRole('listitem')).toHaveLength(3);
    expect(within(catalog).getByText('2 recordings')).toBeInTheDocument();
    expect(within(catalog).getByText('Symphony No. 9 in D minor, Op. 125')).toBeInTheDocument();
    expect(
      within(catalog).getByRole('button', {
        name: /Play Work: Symphony No\. 9 in D minor, Op\. 125/i,
      }),
    ).toBeInTheDocument();

    // Sort by Recordings puts the 2-recording work first
    fireEvent.click(screen.getByRole('button', { name: 'Sort works' }));
    const sortMenu = screen.getByRole('listbox', { name: 'Sort works options' });
    fireEvent.click(within(sortMenu).getByRole('option', { name: 'Recordings' }));
    const sortedRows = within(catalog).getAllByRole('listitem');
    expect(sortedRows[0]).toHaveTextContent('Symphony No. 9 in D minor, Op. 125');

    // Toggle to Gallery view
    fireEvent.click(within(viewModeGroup).getByRole('radio', { name: 'Gallery' }));
    expect(screen.queryByRole('list', { name: 'Works catalog' })).not.toBeInTheDocument();
    const gallery = screen.getByRole('list', { name: 'Works gallery' });
    expect(within(gallery).getAllByRole('listitem')).toHaveLength(3);
    expect(within(gallery).getByText('Symphony No. 9 in D minor, Op. 125')).toBeInTheDocument();
  });

  it('synchronizes Period and Form filters from Explore jumps and allows refining or clearing filters', async () => {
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

    // Jump from Explore Form card ("Concerto") into Works
    const formsGroup = await screen.findByRole('group', { name: 'Forms' });
    fireEvent.click(within(formsGroup).getByRole('button', { name: /Concerto/i }));

    expect(await screen.findByText('Form: Concerto')).toBeInTheDocument();
    const catalog = screen.getByRole('list', { name: 'Works catalog' });
    expect(within(catalog).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(catalog).getByText('Piano Concerto No. 1 in E minor, Op. 11'),
    ).toBeInTheDocument();

    // Clear filter restores all 3 works
    fireEvent.click(screen.getByRole('button', { name: /Clear filter/i }));
    expect(within(catalog).getAllByRole('listitem')).toHaveLength(3);

    // Filter by Period dropdown ("Baroque")
    fireEvent.click(screen.getByRole('button', { name: 'Filter works by period' }));
    const periodMenu = screen.getByRole('listbox', { name: 'Period options' });
    fireEvent.click(within(periodMenu).getByRole('option', { name: /Baroque/i }));

    expect(screen.getByText('Period: Baroque')).toBeInTheDocument();
    expect(within(catalog).getAllByRole('listitem')).toHaveLength(1);
    expect(within(catalog).getByText('Cello Suite No. 1 in G major, BWV 1007')).toBeInTheDocument();
  });

  it('renders unified 1-recording OpusWorkDetailView (single cover, direct movements, clickable cast, no Recordings 1 or Hide movements) vs 2+ recording horizontal selector', async () => {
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

    // 1. Open single-recording work (Bach Cello Suite No. 1)
    fireEvent.click(
      await screen.findByRole('button', {
        name: /^Cello Suite No\. 1 in G major, BWV 1007/i,
      }),
    );

    // Direct movements list with active track indicator on movement 2
    const bachMovements = await screen.findByRole('list', { name: /Movements — Yo-Yo Ma/i });
    // Unified single-recording layout: NO redundant "Recordings (1)" selector and NO "Hide movements" button
    expect(screen.queryByRole('region', { name: /^Recordings$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Hide movements/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show movements/i })).not.toBeInTheDocument();
    expect(within(bachMovements).getByText('I. Prélude')).toBeInTheDocument();
    const activeMovBtn = within(bachMovements).getByRole('button', { name: /II\. Allemande/i });
    expect(activeMovBtn).toHaveAttribute('aria-current', 'true');

    // Cast member in header is rendered as clean non-navigating credit text
    const castGroup = screen.getByLabelText('Performers');
    expect(castGroup).toHaveTextContent('Yo-Yo Ma');
    expect(within(castGroup).queryByRole('button', { name: 'Yo-Yo Ma' })).not.toBeInTheDocument();

    // 2. Return to Works and open 2-recording work (Beethoven Symphony No. 9)
    fireEvent.click(screen.getByRole('button', { name: /Back to Works/i }));
    fireEvent.click(
      screen.getByRole('button', {
        name: /^Symphony No\. 9 in D minor, Op\. 125/i,
      }),
    );

    expect(screen.getByRole('button', { name: /Back to Works/i })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Symphony No. 9 in D minor, Op. 125' }),
    ).toBeInTheDocument();

    // Compact horizontal interpretations selector bar is shown with 2 recordings
    const selectorList = screen.getByRole('list', { name: 'Available interpretations' });
    expect(within(selectorList).getAllByRole('listitem')).toHaveLength(2);

    // Highest quality recording (Karajan 24-bit / 96 kHz) is active by default
    expect(screen.getByText('FLAC · 24-bit / 96 kHz')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Booklet / Notes' })).toBeInTheDocument();
    });

    // Movements of the active Karajan recording are displayed directly without needing expansion
    const karajanMovements = screen.getByRole('list', {
      name: /Movements — Herbert von Karajan/i,
    });
    expect(within(karajanMovements).getByText('I. Allegro ma non troppo')).toBeInTheDocument();
    expect(within(karajanMovements).getByText('II. Molto vivace')).toBeInTheDocument();

    // Clicking movement 2 plays Karajan recording from movementIndex=1 in strict order
    fireEvent.click(within(karajanMovements).getByRole('button', { name: /II\. Molto vivace/i }));
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(playSpy).toHaveBeenCalledWith([tracks[0], tracks[1]], 1);

    // Header actions: Play Next & Add to Queue apply to active recording (Karajan)
    fireEvent.click(screen.getByRole('button', { name: 'Play Next' }));
    await waitFor(() => {
      expect(nextSpy).toHaveBeenCalledWith([tracks[0], tracks[1]]);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add to Queue' }));
    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith([tracks[0], tracks[1]]);
    });

    // Switching to Abbado recording updates active header, tech spec, and movements immediately
    const abbadoCard = within(selectorList).getByRole('listitem', { name: 'Claudio Abbado' });
    fireEvent.click(within(abbadoCard).getByRole('button', { name: /^Claudio Abbado/i }));

    expect(screen.getByText('FLAC · 16-bit / 44.1 kHz')).toBeInTheDocument();
    const abbadoMovements = screen.getByRole('list', {
      name: /Movements — Claudio Abbado/i,
    });
    expect(
      within(abbadoMovements).getByText('I. Allegro ma non troppo (Live)'),
    ).toBeInTheDocument();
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
      await screen.findByRole('button', {
        name: /^Cello Suite No\. 1 in G major, BWV 1007/i,
      }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Play Work' }));

    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(fbMock.player.setOrder).toHaveBeenCalledWith('default');
    expect(playSpy).toHaveBeenCalledWith([tracks[4], tracks[5]], 0);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(SHUFFLE_PAUSED_TOAST);
    });
  });

  it('returns to the originating composer when opening a work from Composer Detail and pauses shuffle on Play Work from Explore shelf', async () => {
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

    // Trigger Play Work from Explore Compare Interpretations shelf while random order is active
    const compareShelf = await screen.findByRole('region', { name: 'Compare Interpretations' });
    fireEvent.click(
      within(compareShelf).getByRole('button', {
        name: /Play Symphony No\. 9 in D minor, Op\. 125/i,
      }),
    );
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
    expect(await screen.findByRole('button', { name: /Back to Composers/i })).toBeInTheDocument();

    const composerWorks = screen.getByRole('region', { name: 'Composer works' });
    fireEvent.click(
      within(composerWorks).getByRole('button', {
        name: /^Symphony No\. 9 in D minor, Op\. 125/i,
      }),
    );

    const backToComposerBtn = await screen.findByRole('button', {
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
