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
  clearAlbumBookletsCache,
  normalizeClassicalTracks,
  searchClassicalIndex,
  type ClassicalRawTags,
} from '@/classical';
import * as fbActions from '@/services/fbActions';

function buildAlbumsAndBoxSetFixture() {
  const tracks = [];
  const rawTags = new Map<string, ClassicalRawTags>();

  // Album 1 (Single-disc, 2 works: one 2-movement work + one standalone piece)
  const a1t1 = makeTrack({
    path: 'D:\\Classical\\Beethoven_Sonatas\\01.flac',
    absolutePath: 'D:\\Classical\\Beethoven_Sonatas\\01.flac',
    title: 'I. Adagio sostenuto',
    artist: 'Maurizio Pollini',
    album: 'Beethoven: Late Piano Sonatas',
    albumArtist: 'Maurizio Pollini',
    genre: 'Classical',
    date: '1977',
    trackNumber: 1,
    discNumber: 1,
    duration: 360,
    sampleRate: 96000,
    codec: 'FLAC',
  });
  const a1t2 = makeTrack({
    path: 'D:\\Classical\\Beethoven_Sonatas\\02.flac',
    absolutePath: 'D:\\Classical\\Beethoven_Sonatas\\02.flac',
    title: 'II. Allegretto',
    artist: 'Maurizio Pollini',
    album: 'Beethoven: Late Piano Sonatas',
    albumArtist: 'Maurizio Pollini',
    genre: 'Classical',
    date: '1977',
    trackNumber: 2,
    discNumber: 1,
    duration: 145,
    sampleRate: 96000,
    codec: 'FLAC',
  });
  const a1t3 = makeTrack({
    path: 'D:\\Classical\\Beethoven_Sonatas\\03.flac',
    absolutePath: 'D:\\Classical\\Beethoven_Sonatas\\03.flac',
    title: 'Bagatelle in A minor, WoO 59',
    artist: 'Maurizio Pollini',
    album: 'Beethoven: Late Piano Sonatas',
    albumArtist: 'Maurizio Pollini',
    genre: 'Classical',
    date: '1977',
    trackNumber: 3,
    discNumber: 1,
    duration: 185,
    sampleRate: 96000,
    codec: 'FLAC',
  });
  tracks.push(a1t1, a1t2, a1t3);
  rawTags.set(a1t1.path, {
    composer: 'Ludwig van Beethoven',
    work: 'Piano Sonata No. 14 in C-sharp minor, Op. 27 No. 2',
    movementName: 'I. Adagio sostenuto',
    performer: 'Maurizio Pollini',
    bitDepth: 24,
    encoding: 'lossless',
  });
  rawTags.set(a1t2.path, {
    composer: 'Ludwig van Beethoven',
    work: 'Piano Sonata No. 14 in C-sharp minor, Op. 27 No. 2',
    movementName: 'II. Allegretto',
    performer: 'Maurizio Pollini',
    bitDepth: 24,
    encoding: 'lossless',
  });
  rawTags.set(a1t3.path, {
    composer: 'Ludwig van Beethoven',
    work: 'Bagatelle in A minor, WoO 59',
    performer: 'Maurizio Pollini',
    bitDepth: 24,
    encoding: 'lossless',
  });

  // Album 2 (Single-disc, newer year 2012, different composer)
  const a2t1 = makeTrack({
    path: 'D:\\Classical\\Bach_Goldberg\\01.flac',
    absolutePath: 'D:\\Classical\\Bach_Goldberg\\01.flac',
    title: 'Aria',
    artist: 'András Schiff',
    album: 'Bach: Goldberg Variations',
    albumArtist: 'András Schiff',
    genre: 'Baroque',
    date: '2012',
    trackNumber: 1,
    discNumber: 1,
    duration: 240,
    sampleRate: 44100,
    codec: 'FLAC',
  });
  tracks.push(a2t1);
  rawTags.set(a2t1.path, {
    composer: 'Johann Sebastian Bach',
    work: 'Goldberg Variations, BWV 988',
    movementName: 'Aria',
    performer: 'András Schiff',
    bitDepth: 16,
    encoding: 'lossless',
  });

  // Album 3 (12-disc Box Set -> collapseDiscsByDefault = true, 2 tracks per disc)
  const boxTracksByDisc = new Map<number, typeof tracks>();
  for (let d = 1; d <= 12; d++) {
    const discPad = String(d).padStart(2, '0');
    const t1 = makeTrack({
      path: `D:\\Classical\\Mahler_Complete_Box\\CD${discPad}\\01.flac`,
      absolutePath: `D:\\Classical\\Mahler_Complete_Box\\CD${discPad}\\01.flac`,
      title: `I. Opening Movement (Disc ${d})`,
      artist: 'Berliner Philharmoniker',
      album: 'Mahler: Complete Symphonies (Collector Box)',
      albumArtist: 'Claudio Abbado',
      genre: 'Romantic',
      date: '2005',
      trackNumber: 1,
      discNumber: d,
      duration: 600 + d * 10,
      sampleRate: 96000,
      codec: 'FLAC',
    });
    const t2 = makeTrack({
      path: `D:\\Classical\\Mahler_Complete_Box\\CD${discPad}\\02.flac`,
      absolutePath: `D:\\Classical\\Mahler_Complete_Box\\CD${discPad}\\02.flac`,
      title: `II. Finale (Disc ${d})`,
      artist: 'Berliner Philharmoniker',
      album: 'Mahler: Complete Symphonies (Collector Box)',
      albumArtist: 'Claudio Abbado',
      genre: 'Romantic',
      date: '2005',
      trackNumber: 2,
      discNumber: d,
      duration: 500 + d * 10,
      sampleRate: 96000,
      codec: 'FLAC',
    });
    tracks.push(t1, t2);
    boxTracksByDisc.set(d, [t1, t2]);
    const workTitle = `Symphony No. ${d}`;
    const discSubtitle = `Symphony No. ${d} — Live Edition`;
    rawTags.set(t1.path, {
      composer: 'Gustav Mahler',
      work: workTitle,
      movementName: `I. Opening Movement (Disc ${d})`,
      conductor: 'Claudio Abbado',
      orchestra: 'Berliner Philharmoniker',
      discSubtitle,
      bitDepth: 24,
      encoding: 'lossless',
    });
    rawTags.set(t2.path, {
      composer: 'Gustav Mahler',
      work: workTitle,
      movementName: `II. Finale (Disc ${d})`,
      conductor: 'Claudio Abbado',
      orchestra: 'Berliner Philharmoniker',
      discSubtitle,
      bitDepth: 24,
      encoding: 'lossless',
    });
  }

  const normalized = normalizeClassicalTracks(tracks, rawTags);
  return {
    singleAlbumTracks: [a1t1, a1t2, a1t3],
    boxTracksByDisc,
    allBoxTracks: Array.from(boxTracksByDisc.values()).flat(),
    index: buildClassicalIndex(normalized),
  };
}

describe('Opus Albums & Box Sets Grid & Detail View', () => {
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

  it('renders cover grid with sorting, persisted cover size slider, Box Sets filter, and disc badge', async () => {
    const { index } = buildAlbumsAndBoxSetFixture();

    render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="albums"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
      />,
    );

    const grid = await screen.findByRole('list', { name: 'Albums & Box Sets' });
    // No redundant Albums heading or Configure Opus button
    expect(screen.queryByRole('heading', { name: /^Albums/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Configure Opus/i })).not.toBeInTheDocument();
    const initialCards = within(grid).getAllByRole('listitem');
    expect(initialCards).toHaveLength(3);

    // Default Title A-Z order: Bach -> Beethoven -> Mahler
    expect(initialCards[0]).toHaveTextContent('Bach: Goldberg Variations');
    expect(initialCards[1]).toHaveTextContent('Beethoven: Late Piano Sonatas');
    expect(initialCards[2]).toHaveTextContent('Mahler: Complete Symphonies (Collector Box)');
    expect(initialCards[2]).toHaveTextContent('12 discs');
    expect(initialCards[1]).toHaveTextContent('1977 · 24-bit/96kHz');

    // Sort by Oldest -> Beethoven (1977) -> Mahler (2005) -> Bach (2012)
    fireEvent.click(screen.getByRole('button', { name: 'Sort albums' }));
    const sortMenu = screen.getByRole('listbox', { name: 'Sort albums options' });
    fireEvent.click(within(sortMenu).getByRole('option', { name: 'Oldest' }));

    const oldestCards = within(grid).getAllByRole('listitem');
    expect(oldestCards[0]).toHaveTextContent('Beethoven: Late Piano Sonatas');
    expect(oldestCards[2]).toHaveTextContent('Bach: Goldberg Variations');

    // Cover size slider updates and persists
    const slider = screen.getByRole('slider', { name: 'Album cover size' });
    expect(slider).toHaveAttribute('aria-valuenow', '216');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider).toHaveAttribute('aria-valuenow', '220');
    expect(window.localStorage.getItem('atelier.opusCoverSize')).toBe('220');

    // Quick filter All | Box Sets is present when box sets exist
    const filterGroup = screen.getByRole('radiogroup', { name: 'Filter albums' });
    fireEvent.click(within(filterGroup).getByRole('radio', { name: 'Box Sets (1)' }));
    const boxOnlyCards = within(grid).getAllByRole('listitem');
    expect(boxOnlyCards).toHaveLength(1);
    expect(boxOnlyCards[0]).toHaveTextContent('Mahler: Complete Symphonies (Collector Box)');
  });

  it('opens OpusAlbumDetailView, shows BookletButton and grouped works, plays a specific track at its flat index, and supports Add to Queue', async () => {
    const { singleAlbumTracks, index } = buildAlbumsAndBoxSetFixture();
    fbMock.file.list.mockImplementation(async (dirPath: string) => {
      if (dirPath.includes('Beethoven_Sonatas')) {
        return { success: true, files: ['Liner-Notes.pdf'], directories: [], items: [] };
      }
      return { success: true, files: [], directories: [], items: [] };
    });

    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);
    const queueSpy = vi.spyOn(fbActions, 'queueTracks').mockResolvedValue(true);
    const onToast = vi.fn();

    const { container } = render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="albums"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={singleAlbumTracks[1]}
        isPlaying
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
        onToast={onToast}
      />,
    );

    fireEvent.click(
      await screen.findByRole('listitem', { name: /Beethoven: Late Piano Sonatas/i }),
    );

    expect(await screen.findByRole('button', { name: /Back to Albums/i })).toBeInTheDocument();
    // Standard single-disc album uses airy editorial scale (NOT .is-compact-boxset)
    const detailRoot = container.querySelector('.opus-album-detail');
    expect(detailRoot).not.toBeNull();
    expect(detailRoot).not.toHaveClass('is-compact-boxset');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Beethoven: Late Piano Sonatas' }),
    ).toBeInTheDocument();

    // BookletButton detects Liner-Notes.pdf in album folder
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Booklet / Notes' })).toBeInTheDocument();
    });

    // Multi-movement work renders grouped work header + active track indicator on track 2
    expect(
      screen.getByRole('button', {
        name: /Piano Sonata No\. 14 in C-sharp minor, Op\. 27 No\. 2/i,
      }),
    ).toBeInTheDocument();
    const secondTrackBtn = screen.getByRole('button', { name: /II\. Allegretto/i });
    expect(secondTrackBtn).toHaveAttribute('aria-current', 'true');

    // Clicking track 3 (Bagatelle) plays the album from flatIndex=2
    fireEvent.click(screen.getByRole('button', { name: /Bagatelle in A minor, WoO 59/i }));
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(playSpy).toHaveBeenCalledWith(singleAlbumTracks, 2);

    // Add to Queue queues full album
    fireEvent.click(screen.getByRole('button', { name: 'Add to Queue' }));
    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(singleAlbumTracks);
    });
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Added “Beethoven: Late Piano Sonatas” to queue');
    });

    // Discreet Group as Work action opens GroupAsWorkModal preloaded with album tracks
    fireEvent.click(screen.getByRole('button', { name: 'Group as Work' }));
    expect(
      await screen.findByRole('dialog', { name: 'Group tracks as a classical work' }),
    ).toBeVisible();
    expect(screen.getByText('Tracks (3 of 3 selected)')).toBeInTheDocument();
  });

  it('renders strictly single-line track rows in OpusAlbumDetailView with zero composer subtitle below tracks on multi-composer recitals', async () => {
    const t1 = makeTrack({
      path: 'D:\\Classical\\Recital\\01.flac',
      absolutePath: 'D:\\Classical\\Recital\\01.flac',
      title: 'Estrellita',
      artist: 'Jascha Heifetz',
      album: 'Homage to Heifetz',
      albumArtist: 'Jascha Heifetz',
      genre: 'Classical',
      date: '2015',
      trackNumber: 1,
      discNumber: 1,
      duration: 215,
      sampleRate: 96000,
      codec: 'FLAC',
    });
    const t2 = makeTrack({
      path: 'D:\\Classical\\Recital\\02.flac',
      absolutePath: 'D:\\Classical\\Recital\\02.flac',
      title: 'La fille aux cheveux de lin',
      artist: 'Jascha Heifetz',
      album: 'Homage to Heifetz',
      albumArtist: 'Jascha Heifetz',
      genre: 'Classical',
      date: '2015',
      trackNumber: 2,
      discNumber: 1,
      duration: 170,
      sampleRate: 96000,
      codec: 'FLAC',
    });
    const rawTags = new Map<string, ClassicalRawTags>([
      [t1.path, { composer: 'Manuel Ponce', work: 'Estrellita' }],
      [t2.path, { composer: 'Claude Debussy', work: 'La fille aux cheveux de lin' }],
    ]);
    const index = buildClassicalIndex(normalizeClassicalTracks([t1, t2], rawTags));

    const { container } = render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="albums"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('listitem', { name: /Open album Homage to Heifetz/i }));

    await screen.findByRole('button', { name: /Back to Albums/i });
    // Every track row is strictly 1 single line (no .opus-album-track-composer subtitle)
    expect(container.querySelector('.opus-album-track-composer')).toBeNull();
    const trackRows = container.querySelectorAll('.opus-album-track-row');
    expect(trackRows).toHaveLength(2);
    expect(trackRows[0].textContent).toContain('Estrellita');
    expect(trackRows[0].textContent).not.toContain('Manuel Ponce');
    expect(trackRows[1].textContent).toContain('La fille aux cheveux de lin');
    expect(trackRows[1].textContent).not.toContain('Claude Debussy');
  });

  it('collapses 12-disc Box Set by default (except Disc 1), supports individual expansion, Expand all, Collapse all, Play Disc, and track playback', async () => {
    const { boxTracksByDisc, allBoxTracks, index } = buildAlbumsAndBoxSetFixture();
    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);

    const { container } = render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="albums"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
      />,
    );

    // Open the 12-disc Box Set
    fireEvent.click(
      await screen.findByRole('listitem', {
        name: /Mahler: Complete Symphonies \(Collector Box\)/i,
      }),
    );

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Mahler: Complete Symphonies (Collector Box)',
      }),
    ).toBeInTheDocument();

    // Large Box Set (>= 4 discs or >= 28 tracks) receives .is-compact-boxset density class
    const detailRoot = container.querySelector('.opus-album-detail');
    expect(detailRoot).not.toBeNull();
    expect(detailRoot).toHaveClass('is-compact-boxset');

    // Disc 1 is expanded by default; Discs 2..12 are collapsed
    const disc1Toggle = screen.getByRole('button', { name: /^Disc 1\b/i });
    const disc5Toggle = screen.getByRole('button', { name: /^Disc 5\b/i });
    const disc12Toggle = screen.getByRole('button', { name: /^Disc 12\b/i });

    expect(disc1Toggle).toHaveAttribute('aria-expanded', 'true');
    expect(disc5Toggle).toHaveAttribute('aria-expanded', 'false');
    expect(disc12Toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('I. Opening Movement (Disc 1)')).toBeInTheDocument();
    expect(screen.queryByText('I. Opening Movement (Disc 5)')).not.toBeInTheDocument();

    // Disc subtitle is displayed on the disc header
    expect(disc5Toggle).toHaveTextContent('Symphony No. 5 — Live Edition');

    // Individual disc expansion reveals Disc 5 tracks
    fireEvent.click(disc5Toggle);
    expect(disc5Toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('I. Opening Movement (Disc 5)')).toBeInTheDocument();

    // Clicking track 2 on Disc 5 plays full box set at exact flat index (disc 5 -> index 4*2 + 1 = 9)
    fireEvent.click(screen.getByRole('button', { name: /II\. Finale \(Disc 5\)/i }));
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(playSpy).toHaveBeenCalledWith(allBoxTracks, 9);

    // Play Disc 5 plays only Disc 5 tracks from index 0
    playSpy.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Play Disc 5' }));
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(playSpy).toHaveBeenCalledWith(boxTracksByDisc.get(5), 0);

    // Expand all opens every disc (including Disc 12)
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(disc12Toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('I. Opening Movement (Disc 12)')).toBeInTheDocument();

    // Collapse all collapses every disc (including Disc 1 and Disc 12)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(disc1Toggle).toHaveAttribute('aria-expanded', 'false');
    expect(disc12Toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('I. Opening Movement (Disc 1)')).not.toBeInTheDocument();
  });

  it('auto-expands the disc containing the currently playing track in a 12-disc Box Set and opens Album Detail from Search', async () => {
    const { boxTracksByDisc, index } = buildAlbumsAndBoxSetFixture();
    const playingTrack = boxTracksByDisc.get(8)![0];
    const searchRes = searchClassicalIndex(index, 'Collector Box');
    const onClearSearch = vi.fn();

    const { rerender } = render(
      <OpusStageShell
        classicalIndex={index}
        activeSection="explore"
        searchQuery="Collector Box"
        searchResult={searchRes}
        isHydrating={false}
        currentTrack={playingTrack}
        isPlaying
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
        onClearSearch={onClearSearch}
      />,
    );

    // Open Box Set from Search results
    const albumsSection = screen.getByRole('region', { name: 'Matching albums' });
    fireEvent.click(
      within(albumsSection).getByRole('button', {
        name: /^Mahler: Complete Symphonies \(Collector Box\)/i,
      }),
    );
    expect(onClearSearch).toHaveBeenCalledTimes(1);

    rerender(
      <OpusStageShell
        classicalIndex={index}
        activeSection="albums"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={playingTrack}
        isPlaying
        cacheVersion={0}
        onOpenOpusSettings={vi.fn()}
        onClearSearch={onClearSearch}
      />,
    );

    // Disc 8 (active playing track) is expanded while Disc 1 stays collapsed
    expect(await screen.findByRole('button', { name: /^Disc 8\b/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: /^Disc 1\b/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(
      screen.getByRole('button', { name: /I\. Opening Movement \(Disc 8\)/i }),
    ).toHaveAttribute('aria-current', 'true');
  });
});
