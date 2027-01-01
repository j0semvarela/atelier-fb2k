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
  searchClassicalIndex,
  type ClassicalRawTags,
} from '@/classical';
import * as fbActions from '@/services/fbActions';

function buildPerformersFixture() {
  const tracks = [
    // Rec 1: Beethoven Symphony No. 9 — Karajan + Berliner Philharmoniker (2 movements)
    makeTrack({
      path: 'D:\\Classical\\Karajan_Beethoven9\\01.flac',
      absolutePath: 'D:\\Classical\\Karajan_Beethoven9\\01.flac',
      title: 'I. Allegro ma non troppo',
      artist: 'Berliner Philharmoniker',
      artists: ['Berliner Philharmoniker'],
      album: 'Beethoven: Symphony No. 9',
      albumArtist: 'Herbert von Karajan',
      albumArtists: ['Herbert von Karajan'],
      genre: 'Classical',
      date: '1963',
      trackNumber: 1,
      discNumber: 1,
      duration: 940,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    makeTrack({
      path: 'D:\\Classical\\Karajan_Beethoven9\\02.flac',
      absolutePath: 'D:\\Classical\\Karajan_Beethoven9\\02.flac',
      title: 'II. Molto vivace',
      artist: 'Berliner Philharmoniker',
      artists: ['Berliner Philharmoniker'],
      album: 'Beethoven: Symphony No. 9',
      albumArtist: 'Herbert von Karajan',
      albumArtists: ['Herbert von Karajan'],
      genre: 'Classical',
      date: '1963',
      trackNumber: 2,
      discNumber: 1,
      duration: 645,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    // Rec 2: Brahms Symphony No. 1 — Karajan + Berliner Philharmoniker (1 movement)
    makeTrack({
      path: 'D:\\Classical\\Karajan_Brahms1\\01.flac',
      absolutePath: 'D:\\Classical\\Karajan_Brahms1\\01.flac',
      title: 'I. Un poco sostenuto',
      artist: 'Berliner Philharmoniker',
      artists: ['Berliner Philharmoniker'],
      album: 'Brahms: Symphony No. 1',
      albumArtist: 'Herbert von Karajan',
      albumArtists: ['Herbert von Karajan'],
      genre: 'Romantic',
      date: '1978',
      trackNumber: 1,
      discNumber: 1,
      duration: 840,
      sampleRate: 44100,
      codec: 'FLAC',
    }),
    // Rec 3: Mahler Symphony No. 5 — Claudio Abbado + Wiener Philharmoniker
    makeTrack({
      path: 'D:\\Classical\\Abbado_Mahler5\\01.flac',
      absolutePath: 'D:\\Classical\\Abbado_Mahler5\\01.flac',
      title: 'I. Trauermarsch',
      artist: 'Wiener Philharmoniker',
      artists: ['Wiener Philharmoniker'],
      album: 'Mahler: Symphony No. 5',
      albumArtist: 'Claudio Abbado',
      albumArtists: ['Claudio Abbado'],
      genre: 'Romantic',
      date: '1993',
      trackNumber: 1,
      discNumber: 1,
      duration: 780,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    // Rec 4: Bach Cello Suite No. 1 — Yo-Yo Ma (Soloist -> Cello)
    makeTrack({
      path: 'D:\\Classical\\BachSuites\\01.flac',
      absolutePath: 'D:\\Classical\\BachSuites\\01.flac',
      title: 'I. Prélude',
      artist: 'Yo-Yo Ma',
      artists: ['Yo-Yo Ma'],
      album: 'Bach: Six Cello Suites',
      albumArtist: 'Yo-Yo Ma',
      albumArtists: ['Yo-Yo Ma'],
      genre: 'Baroque',
      date: '1983',
      trackNumber: 1,
      discNumber: 1,
      duration: 162,
      sampleRate: 44100,
      codec: 'FLAC',
    }),
    // Rec 5: Chopin Ballade No. 1 — Krystian Zimerman (Soloist -> Piano)
    makeTrack({
      path: 'D:\\Classical\\ChopinBallades\\01.flac',
      absolutePath: 'D:\\Classical\\ChopinBallades\\01.flac',
      title: 'Ballade No. 1 in G minor, Op. 23',
      artist: 'Krystian Zimerman',
      artists: ['Krystian Zimerman'],
      album: 'Chopin: 4 Ballades',
      albumArtist: 'Krystian Zimerman',
      albumArtists: ['Krystian Zimerman'],
      genre: 'Romantic',
      date: '1988',
      trackNumber: 1,
      discNumber: 1,
      duration: 540,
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
        composer: 'Johannes Brahms',
        work: 'Symphony No. 1 in C minor, Op. 68',
        movementName: 'I. Un poco sostenuto',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 16,
        encoding: 'lossless',
      },
    ],
    [
      tracks[3].path,
      {
        composer: 'Gustav Mahler',
        work: 'Symphony No. 5 in C-sharp minor',
        movementName: 'I. Trauermarsch',
        conductor: 'Claudio Abbado',
        orchestra: 'Wiener Philharmoniker',
        bitDepth: 24,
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
        composer: 'Frédéric Chopin',
        work: 'Ballade No. 1 in G minor, Op. 23',
        performer: 'Krystian Zimerman',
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

describe('Opus Performers Directory & Detail View', () => {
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

  it('displays real instrument labels, B&W Wikimedia instrument photography (zero cover mosaics), open role filters, and sorting', async () => {
    const celloPhoto = 'https://upload.wikimedia.org/wikipedia/commons/thumb/cello-bw.jpg';
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('titles=Cello')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '1': {
                  pageimage: 'Cello_Photo.jpg',
                  thumbnail: { source: celloPhoto },
                },
              },
            },
          }),
        };
      }
      if (url.includes('File%3ACello_Photo.jpg')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                '2': {
                  imageinfo: [
                    {
                      url: celloPhoto,
                      extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' } },
                    },
                  ],
                },
              },
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    }) as unknown as typeof fetch;

    const { index } = buildPerformersFixture();

    const { container } = render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="performers"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
      />,
    );

    // No redundant section H1 or Configure Opus button, and ZERO cover mosaics
    expect(screen.queryByRole('heading', { name: /^Performers$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Configure Opus/i })).not.toBeInTheDocument();
    expect(container.querySelector('.opus-performer-mosaic')).toBeNull();

    // Verified B&W instrument photo loads for Yo-Yo Ma (Cello)
    await waitFor(() => {
      const celloImg = screen.getByAltText('Yo-Yo Ma — Cello');
      expect(celloImg).toHaveAttribute('src', celloPhoto);
      expect(celloImg).toHaveClass('opus-portrait-img--instrument');
    });

    const roleGroup = screen.getByRole('radiogroup', { name: 'Filter performers by role' });
    const allTab = within(roleGroup).getByRole('radio', { name: 'All (6)' });
    const conductorsTab = within(roleGroup).getByRole('radio', { name: 'Conductors (2)' });
    const ensemblesTab = within(roleGroup).getByRole('radio', {
      name: 'Orchestras & Ensembles (2)',
    });
    const soloistsTab = within(roleGroup).getByRole('radio', { name: 'Soloists (2)' });

    expect(allTab).toHaveAttribute('aria-checked', 'true');
    const grid = screen.getByRole('list', { name: 'Performers' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(6);

    // Filter: Conductors
    fireEvent.click(conductorsTab);
    expect(conductorsTab).toHaveAttribute('aria-checked', 'true');
    const conductorTiles = within(grid).getAllByRole('listitem');
    expect(conductorTiles).toHaveLength(2);
    expect(conductorTiles[0]).toHaveTextContent('Herbert von Karajan');
    expect(conductorTiles[0]).toHaveTextContent('Conductor');
    expect(conductorTiles[0]).toHaveTextContent('2 recordings · 2 works');
    expect(conductorTiles[1]).toHaveTextContent('Claudio Abbado');

    // Sort by Name puts Claudio Abbado before Herbert von Karajan
    const sortGroup = screen.getByRole('radiogroup', { name: 'Sort performers' });
    fireEvent.click(within(sortGroup).getByRole('radio', { name: 'Name' }));
    const sortedConductors = within(grid).getAllByRole('listitem');
    expect(sortedConductors[0]).toHaveTextContent('Claudio Abbado');
    expect(sortedConductors[1]).toHaveTextContent('Herbert von Karajan');

    // Filter: Orchestras & Ensembles
    fireEvent.click(ensemblesTab);
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
    expect(within(grid).getByText('Berliner Philharmoniker')).toBeInTheDocument();
    expect(within(grid).getByText('Wiener Philharmoniker')).toBeInTheDocument();
    expect(within(grid).getAllByText('Orchestra / Ensemble')).toHaveLength(2);

    // Filter: Soloists -> shows real instrumentLabel ("Cello", "Piano") instead of "Soloist"
    fireEvent.click(soloistsTab);
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
    expect(within(grid).getByText('Yo-Yo Ma')).toBeInTheDocument();
    expect(within(grid).getByText('Cello')).toBeInTheDocument();
    expect(within(grid).getByText('Krystian Zimerman')).toBeInTheDocument();
    expect(within(grid).getByText('Piano')).toBeInTheDocument();
    expect(within(grid).queryByText(/^Soloist$/i)).not.toBeInTheDocument();
  });

  it('opens OpusPerformerDetailView with instrument portrait, triggers Play Work with shuffle pause, and navigates to OpusWorkDetailView and back', async () => {
    const { tracks, index } = buildPerformersFixture();
    fbMock.player.getOrder.mockResolvedValue({
      success: true,
      order: 4,
      orderName: 'shuffle-tracks',
    });
    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);
    const onToast = vi.fn();

    const { container } = render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="performers"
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

    // Click Herbert von Karajan tile
    fireEvent.click(screen.getByRole('listitem', { name: 'Herbert von Karajan, Conductor' }));

    expect(screen.getByRole('button', { name: /Back to Performers/i })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Herbert von Karajan' }),
    ).toBeInTheDocument();
    expect(screen.getByText('2 recordings · 2 works')).toBeInTheDocument();
    expect(container.querySelector('.opus-portrait--instrument')).not.toBeNull();
    expect(container.querySelector('.opus-performer-mosaic')).toBeNull();

    const recordingsRegion = screen.getByRole('region', { name: 'Performer recordings' });
    expect(
      within(recordingsRegion).getByText('Symphony No. 9 in D minor, Op. 125'),
    ).toBeInTheDocument();
    expect(
      within(recordingsRegion).getByText('Symphony No. 1 in C minor, Op. 68'),
    ).toBeInTheDocument();
    expect(within(recordingsRegion).getByText('FLAC · 24-bit / 96 kHz')).toBeInTheDocument();

    // Trigger Play Work on Beethoven 9 from Performer Detail
    fireEvent.click(
      within(recordingsRegion).getByRole('button', {
        name: /Play Work: Symphony No\. 9 in D minor, Op\. 125/i,
      }),
    );

    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(fbMock.player.setOrder).toHaveBeenCalledWith('default');
    expect(playSpy).toHaveBeenCalledWith([tracks[0], tracks[1]], 0);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(SHUFFLE_PAUSED_TOAST);
    });

    // Click the work title -> opens OpusWorkDetailView with contextual return to Herbert von Karajan
    fireEvent.click(
      within(recordingsRegion).getByRole('button', {
        name: /^Symphony No\. 9 in D minor, Op\. 125$/i,
      }),
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Symphony No. 9 in D minor, Op. 125' }),
    ).toBeInTheDocument();
    const backBtn = screen.getByRole('button', { name: /Back to Herbert von Karajan/i });
    fireEvent.click(backBtn);

    // Back returns to Performer Detail, then Back to Performers returns to the directory
    expect(
      screen.getByRole('heading', { level: 1, name: 'Herbert von Karajan' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back to Performers/i }));
    expect(screen.getByRole('list', { name: 'Performers' })).toBeInTheDocument();
  });

  it('supports cross-navigation: clicking composer from Works Catalog opens Composer Detail and clicking performer from Search opens Performer Detail', () => {
    const { index } = buildPerformersFixture();
    const onClearSearch = vi.fn();

    const { rerender } = render(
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
        onClearSearch={onClearSearch}
      />,
    );

    // Clicking a composer header directly from Works Catalog opens OpusComposerDetailView
    const catalog = screen.getByRole('list', { name: 'Works catalog' });
    fireEvent.click(within(catalog).getByRole('button', { name: 'Ludwig van Beethoven' }));

    expect(screen.getByRole('button', { name: /Back to Composers/i })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Ludwig van Beethoven' }),
    ).toBeInTheDocument();

    // Clicking a performer from Search opens OpusPerformerDetailView
    const searchRes = searchClassicalIndex(index, 'Yo-Yo Ma');
    rerender(
      <OpusStageShell
        classicalIndex={index}
        activeSection="works"
        searchQuery="Yo-Yo Ma"
        searchResult={searchRes}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
        onClearSearch={onClearSearch}
      />,
    );

    const perfSection = screen.getByRole('region', { name: 'Matching performers' });
    fireEvent.click(within(perfSection).getByRole('button', { name: /Yo-Yo Ma/i }));
    expect(onClearSearch).toHaveBeenCalled();

    rerender(
      <OpusStageShell
        classicalIndex={index}
        activeSection="performers"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
        onClearSearch={onClearSearch}
      />,
    );

    expect(screen.getByRole('button', { name: /Back to Performers/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Yo-Yo Ma' })).toBeInTheDocument();
  });
});
