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
  __resetComposerPortraitCacheForTest,
  __resetWikimediaMediaCacheForTest,
  buildClassicalIndex,
  normalizeClassicalTracks,
  searchClassicalIndex,
  type ClassicalRawTags,
} from '@/classical';
import * as fbActions from '@/services/fbActions';

interface FixtureOptions {
  includeSecondRecording?: boolean;
  includeLivingComposer?: boolean;
}

function buildExploreAndComposersFixture(opts: FixtureOptions = {}) {
  const { includeSecondRecording = false, includeLivingComposer = true } = opts;

  const tracks = [
    // Short work (< 20 min): Bach Cello Suite No. 1 (480s = 8 min) — Baroque, Suite
    makeTrack({
      path: 'D:\\Classical\\BachSuites\\01.flac',
      absolutePath: 'D:\\Classical\\BachSuites\\01.flac',
      title: 'I. Prélude',
      artist: 'Yo-Yo Ma',
      album: 'Bach: Cello Suites',
      albumArtist: 'Yo-Yo Ma',
      genre: 'Baroque',
      date: '1983',
      trackNumber: 1,
      discNumber: 1,
      duration: 480,
      sampleRate: 44100,
      codec: 'FLAC',
    }),
    // Medium work (20–45 min): Chopin Piano Concerto No. 1 (2400s = 40 min) — Romantic, Concerto (Hi-Res)
    makeTrack({
      path: 'D:\\Classical\\ChopinConcertos\\01.flac',
      absolutePath: 'D:\\Classical\\ChopinConcertos\\01.flac',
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
    makeTrack({
      path: 'D:\\Classical\\ChopinConcertos\\02.flac',
      absolutePath: 'D:\\Classical\\ChopinConcertos\\02.flac',
      title: 'II. Romanze - Larghetto',
      artist: 'Krystian Zimerman',
      album: 'Chopin: Piano Concertos',
      albumArtist: 'Krystian Zimerman',
      genre: 'Classical',
      date: '1999',
      trackNumber: 2,
      discNumber: 1,
      duration: 1200,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    // Long work (45+ min): Mahler Symphony No. 5 (4200s = 70 min) — Romantic, Symphony (Hi-Res)
    makeTrack({
      path: 'D:\\Classical\\Mahler5_Abbado\\01.flac',
      absolutePath: 'D:\\Classical\\Mahler5_Abbado\\01.flac',
      title: 'I. Trauermarsch',
      artist: 'Berliner Philharmoniker',
      album: 'Mahler: Symphony No. 5 (Abbado)',
      albumArtist: 'Claudio Abbado',
      genre: 'Classical',
      date: '1993',
      trackNumber: 1,
      discNumber: 1,
      duration: 2100,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
    makeTrack({
      path: 'D:\\Classical\\Mahler5_Abbado\\02.flac',
      absolutePath: 'D:\\Classical\\Mahler5_Abbado\\02.flac',
      title: 'II. Stürmisch bewegt',
      artist: 'Berliner Philharmoniker',
      album: 'Mahler: Symphony No. 5 (Abbado)',
      albumArtist: 'Claudio Abbado',
      genre: 'Classical',
      date: '1993',
      trackNumber: 2,
      discNumber: 1,
      duration: 2100,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
  ];

  const rawTags = new Map<string, ClassicalRawTags>([
    [
      tracks[0].path,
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
      tracks[1].path,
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
    [
      tracks[2].path,
      {
        composer: 'Frédéric Chopin',
        work: 'Piano Concerto No. 1 in E minor, Op. 11',
        movementName: 'II. Romanze - Larghetto',
        performer: 'Krystian Zimerman',
        orchestra: 'Polish Festival Orchestra',
        bitDepth: 24,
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
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
    [
      tracks[4].path,
      {
        composer: 'Gustav Mahler',
        work: 'Symphony No. 5 in C-sharp minor',
        movementName: 'II. Stürmisch bewegt',
        conductor: 'Claudio Abbado',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
  ]);

  if (includeSecondRecording) {
    const rec2Track = makeTrack({
      path: 'D:\\Classical\\Mahler5_Karajan\\01.flac',
      absolutePath: 'D:\\Classical\\Mahler5_Karajan\\01.flac',
      title: 'I. Trauermarsch',
      artist: 'Berliner Philharmoniker',
      album: 'Mahler: Symphony No. 5 (Karajan)',
      albumArtist: 'Herbert von Karajan',
      genre: 'Classical',
      date: '1973',
      trackNumber: 1,
      discNumber: 1,
      duration: 4100,
      sampleRate: 44100,
      codec: 'FLAC',
    });
    tracks.push(rec2Track);
    rawTags.set(rec2Track.path, {
      composer: 'Gustav Mahler',
      work: 'Symphony No. 5 in C-sharp minor',
      movementName: 'I. Trauermarsch',
      conductor: 'Herbert von Karajan',
      orchestra: 'Berliner Philharmoniker',
      bitDepth: 16,
      encoding: 'lossless',
    });
  }

  if (includeLivingComposer) {
    const partTrack = makeTrack({
      path: 'D:\\Classical\\Part\\01.flac',
      absolutePath: 'D:\\Classical\\Part\\01.flac',
      title: 'Spiegel im Spiegel',
      artist: 'Tasmin Little',
      album: 'Arvo Pärt: Spiegel im Spiegel',
      albumArtist: 'Tasmin Little',
      genre: 'Contemporary',
      date: '2001',
      trackNumber: 1,
      discNumber: 1,
      duration: 540,
      sampleRate: 44100,
      codec: 'FLAC',
    });
    tracks.push(partTrack);
    rawTags.set(partTrack.path, {
      composer: 'Arvo Pärt',
      work: 'Spiegel im Spiegel',
      performer: 'Tasmin Little',
      bitDepth: 16,
      encoding: 'lossless',
    });
  }

  const normalized = normalizeClassicalTracks(tracks, rawTags);
  return {
    tracks,
    index: buildClassicalIndex(normalized),
  };
}

describe('Opus Explore & Composers Views', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    __resetComposerPortraitCacheForTest();
    __resetWikimediaMediaCacheForTest();
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 404 }) as unknown as typeof fetch;
  });

  afterEach(() => {
    __resetComposerPortraitCacheForTest();
    __resetWikimediaMediaCacheForTest();
    window.localStorage.clear();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('renders Album-based Hero with Play Album, View Album, icon-only dice button, ambient callback, Recently Added Albums, Composer in Focus, Hi-Res Masterworks, By Scale, and open By Listening Time tabs', async () => {
    const { index } = buildExploreAndComposersFixture({ includeSecondRecording: false });
    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);
    const onHeroAmbientChange = vi.fn();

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
        onHeroAmbientChange={onHeroAmbientChange}
      />,
    );

    // Global workspace ambient callback receives snapshot from OpusExploreView
    await waitFor(() => {
      expect(onHeroAmbientChange).toHaveBeenCalledWith(
        expect.objectContaining({
          hasRecentShelf: false,
          slots: expect.any(Array),
          phases: expect.any(Array),
        }),
      );
    });

    // No redundant top heading or Configure Opus button in populated state
    expect(screen.queryByRole('heading', { name: /^Explore$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Configure Opus/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open Opus Settings/i })).not.toBeInTheDocument();

    // Hero dice button is strictly icon-only (no visible text) with aria-label and title for album rotation
    const diceBtn = screen.getByRole('button', { name: 'Another album' });
    expect(diceBtn).toHaveAttribute('title', 'Another album');
    expect(diceBtn.textContent?.trim()).toBe('');

    const heroHeadingBefore = screen.getByRole('heading', { level: 1 }).textContent;
    expect(heroHeadingBefore).toBeTruthy();
    expect(heroHeadingBefore).not.toMatch(/Untitled Work/i);

    fireEvent.click(screen.getByRole('button', { name: /Play Album/i }));
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });

    // Clicking dice icon rotates to a different album
    fireEvent.click(diceBtn);
    const heroHeadingAfter = screen.getByRole('heading', { level: 1 }).textContent;
    expect(heroHeadingAfter).toBeTruthy();
    expect(heroHeadingAfter).not.toBe(heroHeadingBefore);

    // Editorial Periods & Forms cards display ONLY populated eras and forms
    const periodsGroup = screen.getByRole('group', { name: 'Periods' });
    expect(within(periodsGroup).getByRole('button', { name: /Baroque/i })).toBeInTheDocument();
    expect(within(periodsGroup).getByRole('button', { name: /Romantic/i })).toBeInTheDocument();
    expect(
      within(periodsGroup).queryByRole('button', { name: /Medieval/i }),
    ).not.toBeInTheDocument();

    const formsGroup = screen.getByRole('group', { name: 'Forms' });
    expect(within(formsGroup).getByRole('button', { name: /Symphony/i })).toBeInTheDocument();
    expect(within(formsGroup).getByRole('button', { name: /Concerto/i })).toBeInTheDocument();
    expect(within(formsGroup).queryByRole('button', { name: /Opera/i })).not.toBeInTheDocument();

    // Recently Added Albums (unique albums, not repeated works)
    const recentAlbumsShelf = screen.getByRole('region', { name: 'Recently Added Albums' });
    expect(within(recentAlbumsShelf).getByText('Bach: Cello Suites')).toBeInTheDocument();
    expect(within(recentAlbumsShelf).getByText('Chopin: Piano Concertos')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Recently Added Works' })).not.toBeInTheDocument();

    // Composer in Focus spotlight strip with dice rotation
    const focusSection = screen.getByRole('region', { name: 'Composer in Focus' });
    expect(within(focusSection).getByRole('button', { name: 'Another composer' })).toBeVisible();

    // Hi-Res Masterworks shelf shows 24-bit/96kHz works with unified card order (Title -> Composer -> Meta)
    const hiResShelf = screen.getByRole('region', { name: 'Hi-Res Masterworks' });
    expect(
      within(hiResShelf).getByText('Piano Concerto No. 1 in E minor, Op. 11'),
    ).toBeInTheDocument();
    expect(within(hiResShelf).getByText('Symphony No. 5 in C-sharp minor')).toBeInTheDocument();
    const firstHiResMeta = hiResShelf.querySelector('.opus-work-card-meta');
    expect(Array.from(firstHiResMeta?.children ?? []).map((el) => el.className)).toEqual([
      'opus-work-card-title',
      'opus-work-card-composer',
      'opus-work-card-sub is-hires',
    ]);

    // By Scale shelf switches between Chamber & Solo and Orchestral & Concertos
    const scaleShelf = screen.getByRole('region', { name: 'By Scale' });
    const scaleTabs = within(scaleShelf).getByRole('radiogroup', {
      name: 'Filter works by scale',
    });
    fireEvent.click(within(scaleTabs).getByRole('radio', { name: 'Chamber & Solo' }));
    expect(
      within(scaleShelf).getByText('Cello Suite No. 1 in G major, BWV 1007'),
    ).toBeInTheDocument();
    fireEvent.click(within(scaleTabs).getByRole('radio', { name: 'Orchestral & Concertos' }));
    expect(within(scaleShelf).getByText('Symphony No. 5 in C-sharp minor')).toBeInTheDocument();

    // By Listening Time filters accurately across Under 20 min / 20–45 min / 45+ min
    const timeShelf = screen.getByRole('region', { name: 'By Listening Time' });
    const timeTabs = within(timeShelf).getByRole('radiogroup', {
      name: 'Filter works by listening time',
    });

    fireEvent.click(within(timeTabs).getByRole('radio', { name: 'Under 20 min' }));
    expect(
      within(timeShelf).getByText('Cello Suite No. 1 in G major, BWV 1007'),
    ).toBeInTheDocument();
    expect(
      within(timeShelf).queryByText('Symphony No. 5 in C-sharp minor'),
    ).not.toBeInTheDocument();

    fireEvent.click(within(timeTabs).getByRole('radio', { name: '20–45 min' }));
    expect(
      within(timeShelf).getByText('Piano Concerto No. 1 in E minor, Op. 11'),
    ).toBeInTheDocument();
    expect(
      within(timeShelf).queryByText('Cello Suite No. 1 in G major, BWV 1007'),
    ).not.toBeInTheDocument();

    fireEvent.click(within(timeTabs).getByRole('radio', { name: '45+ min' }));
    expect(within(timeShelf).getByText('Symphony No. 5 in C-sharp minor')).toBeInTheDocument();
    expect(
      within(timeShelf).queryByText('Piano Concerto No. 1 in E minor, Op. 11'),
    ).not.toBeInTheDocument();

    // Compare Interpretations is NOT rendered when no work has >= 2 recordings
    expect(
      screen.queryByRole('region', { name: 'Compare Interpretations' }),
    ).not.toBeInTheDocument();

    // Clicking View Album in Hero opens OpusAlbumDetailView for the featured album
    fireEvent.click(screen.getByRole('button', { name: 'View Album' }));
    expect(await screen.findByRole('button', { name: /Back to Albums/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: heroHeadingAfter! })).toBeInTheDocument();
  });

  it('renders Compare Interpretations only when a work has >= 2 recordings and opens comparator on click', async () => {
    const { index } = buildExploreAndComposersFixture({ includeSecondRecording: true });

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

    const compareShelf = await screen.findByRole('region', { name: 'Compare Interpretations' });
    expect(within(compareShelf).getByText('Symphony No. 5 in C-sharp minor')).toBeInTheDocument();
    expect(within(compareShelf).getByText('2 recordings')).toBeInTheDocument();

    fireEvent.click(
      within(compareShelf).getByRole('button', {
        name: /View Symphony No\. 5 in C-sharp minor by Gustav Mahler/i,
      }),
    );

    // Navigated to focused work detail with horizontal interpretations selector
    expect(await screen.findByRole('button', { name: /Back to Works/i })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Compare interpretations' })).toBeInTheDocument();
    expect(screen.getAllByText(/Claudio Abbado/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Herbert von Karajan/).length).toBeGreaterThan(0);
  });

  it('navigates from Explore period card into Works pre-filtered by that period', async () => {
    const { index } = buildExploreAndComposersFixture();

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

    const periodsGroup = await screen.findByRole('group', { name: 'Periods' });
    fireEvent.click(within(periodsGroup).getByRole('button', { name: /Baroque/i }));

    expect(await screen.findByText('Period: Baroque')).toBeInTheDocument();
    expect(screen.getByText('Cello Suite No. 1 in G major, BWV 1007')).toBeInTheDocument();
    expect(screen.queryByText('Symphony No. 5 in C-sharp minor')).not.toBeInTheDocument();
  });

  it('renders Composers grid with B&W portraits, sorting, period filter, and enriched Composer Detail with Play All, Grid/List toggle, and related albums', async () => {
    const mahlerThumb = 'https://upload.wikimedia.org/wikipedia/commons/thumb/mahler.jpg';
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('Gustav%20Mahler')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ thumbnail: { source: mahlerThumb } }),
        };
      }
      return { ok: false, status: 404 };
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { index } = buildExploreAndComposersFixture({
      includeSecondRecording: true,
      includeLivingComposer: true,
    });
    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);

    render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="composers"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
      />,
    );

    // No redundant Composers H1 or Configure Opus button
    expect(screen.queryByRole('heading', { name: /^Composers$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Configure Opus/i })).not.toBeInTheDocument();

    // Historical composer receives portrait fetch, living composer (Arvo Pärt) renders monogram only without fetch
    await waitFor(() => {
      const mahlerImg = screen.getByAltText('Gustav Mahler');
      expect(mahlerImg).toHaveAttribute('src', mahlerThumb);
    });
    const calledUrls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calledUrls.some((u) => u.includes('Arvo'))).toBe(false);
    expect(screen.getByText('AP')).toBeInTheDocument();

    // Lifespan, period, and work/recording counts displayed cleanly
    expect(screen.getByText('1860–1911 · Romantic')).toBeInTheDocument();
    expect(screen.getByText('1 work · 2 recordings')).toBeInTheDocument();

    // Sort chronologically: Bach (1685) appears before Chopin (1810), Mahler (1860), Pärt (1935)
    const sortGroup = screen.getByRole('radiogroup', { name: 'Sort composers' });
    fireEvent.click(within(sortGroup).getByRole('radio', { name: 'Chronological' }));
    const tiles = screen.getAllByRole('listitem');
    expect(tiles[0]).toHaveTextContent('Johann Sebastian Bach');
    expect(tiles[tiles.length - 1]).toHaveTextContent('Arvo Pärt');

    // Filter by Romantic period
    const periodGroup = screen.getByRole('group', { name: 'Filter composers by period' });
    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Romantic' }));
    expect(screen.queryByText('Johann Sebastian Bach')).not.toBeInTheDocument();
    expect(screen.getByText('Gustav Mahler')).toBeInTheDocument();

    // Click Mahler -> opens enriched OpusComposerDetailView
    fireEvent.click(screen.getByRole('listitem', { name: /Gustav Mahler/i }));

    expect(await screen.findByRole('button', { name: /Back to Composers/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Gustav Mahler' })).toBeInTheDocument();
    expect(screen.getByText(/1860–1911/)).toBeInTheDocument();
    expect(screen.getByText(/Romantic · Austrian/)).toBeInTheDocument();

    // Play All button plays composer works in order
    fireEvent.click(screen.getByRole('button', { name: 'Play All' }));
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    playSpy.mockClear();

    const worksSection = screen.getByRole('region', { name: 'Composer works' });
    expect(within(worksSection).getAllByText('Symphony No. 5 in C-sharp minor')).toHaveLength(1);
    expect(within(worksSection).getByText('2 recordings')).toBeInTheDocument();

    // Toggle List -> Grid inside Composer Detail
    const viewModeGroup = within(worksSection).getByRole('radiogroup', {
      name: 'Composer works view mode',
    });
    expect(within(viewModeGroup).getByRole('radio', { name: 'List' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    fireEvent.click(within(viewModeGroup).getByRole('radio', { name: 'Grid' }));
    expect(
      within(worksSection).getByRole('list', { name: 'Composer works grid' }),
    ).toBeInTheDocument();

    // Switch back to List and trigger direct play
    fireEvent.click(within(viewModeGroup).getByRole('radio', { name: 'List' }));
    fireEvent.click(
      within(worksSection).getByRole('button', {
        name: /Play Symphony No\. 5 in C-sharp minor/i,
      }),
    );
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });

    // Related Albums strip is rendered and interactive (no dead Performers link strip)
    const relatedAlbums = screen.getByRole('region', { name: 'Related albums' });
    expect(within(relatedAlbums).getByText('Mahler: Symphony No. 5 (Abbado)')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Related performers' })).not.toBeInTheDocument();

    // Back to Composers returns to the grid
    fireEvent.click(screen.getByRole('button', { name: /Back to Composers/i }));
    expect(screen.getByRole('list', { name: 'Composers' })).toBeInTheDocument();
  });

  it('opens composer detail when clicking an interactive search result and notifies onClearSearch', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { index } = buildExploreAndComposersFixture({ includeSecondRecording: true });
    const searchResult = searchClassicalIndex(index, 'Mahler');
    const onClearSearch = vi.fn();

    const { rerender } = render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="explore"
        searchQuery="Mahler"
        searchResult={searchResult}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
        onClearSearch={onClearSearch}
      />,
    );

    const composersSection = screen.getByRole('region', { name: 'Matching composers' });
    fireEvent.click(within(composersSection).getByRole('button', { name: /Gustav Mahler/i }));
    expect(onClearSearch).toHaveBeenCalledTimes(1);

    // Simulating parent clearing searchQuery after onClearSearch
    rerender(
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
        onClearSearch={onClearSearch}
      />,
    );

    expect(await screen.findByRole('button', { name: /Back to Composers/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Gustav Mahler' })).toBeInTheDocument();
  });
});
