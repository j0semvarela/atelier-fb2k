// @vitest-environment happy-dom
import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { App } from '@/App';
import { ModeSwitcher } from '@/components/ModeSwitcher';
import { SettingsModal } from '@/components/SettingsModal';
import { OpusStageShell } from '@/components/classical/OpusStageShell';
import { OpusTopBar } from '@/components/classical/OpusTopBar';
import {
  __resetClassicalPrefsForTest,
  __resetComposerPortraitCacheForTest,
  __resetWikimediaMediaCacheForTest,
  buildClassicalIndex,
  getClassicalPrefs,
  normalizeClassicalTracks,
  searchClassicalIndex,
  type ClassicalRawTags,
} from '@/classical';
import * as fbActions from '@/services/fbActions';
import { playbackClock } from '@/services/playbackClock';
import { getVolumeSnapshot, syncVolumeState } from '@/services/volumeStore';

function buildPopulatedClassicalIndex() {
  const tracks = [
    makeTrack({
      path: 'D:\\Classical\\Beethoven9\\01.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\01.flac',
      title: 'I. Allegro ma non troppo',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9',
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
      path: 'D:\\Classical\\Beethoven9\\02.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\02.flac',
      title: 'II. Molto vivace',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9',
      albumArtist: 'Herbert von Karajan',
      genre: 'Classical',
      date: '1963',
      trackNumber: 2,
      discNumber: 1,
      duration: 645,
      sampleRate: 96000,
      codec: 'FLAC',
    }),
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
        composer: 'Johann Sebastian Bach',
        work: 'Cello Suite No. 1 in G major, BWV 1007',
        movementName: 'I. Prélude',
        performer: 'Yo-Yo Ma',
        bitDepth: 16,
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

describe('Opus Mode UI — Mode Switcher, Settings tab, OpusStageShell & Playback Continuity', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    __resetClassicalPrefsForTest();
    __resetComposerPortraitCacheForTest();
    __resetWikimediaMediaCacheForTest();
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 404 }) as unknown as typeof fetch;
    playbackClock.sync({ playing: false, position: 0, duration: 0 });
    syncVolumeState({ volume: 100, volumeDb: 0, isMuted: false });
  });

  afterEach(() => {
    __resetClassicalPrefsForTest();
    __resetComposerPortraitCacheForTest();
    __resetWikimediaMediaCacheForTest();
    window.localStorage.clear();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('renders boxless Atelier / Opus wordmark ModeSwitcher with accessibility, no-drag attributes, and two-way switching', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ModeSwitcher mode="standard" onChange={onChange} />);

    const switcher = screen.getByRole('group', { name: 'Library mode' });
    expect(switcher).toHaveAttribute('data-no-drag', 'true');
    expect(switcher).toHaveAttribute('data-active-mode', 'standard');

    const atelierBtn = within(switcher).getByRole('button', { name: 'Atelier' });
    const opusBtn = within(switcher).getByRole('button', { name: 'Opus' });

    expect(atelierBtn).toHaveAttribute('aria-pressed', 'true');
    expect(opusBtn).toHaveAttribute('aria-pressed', 'false');
    expect(switcher.querySelector('.mode-switcher-sep')).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(opusBtn);
    expect(onChange).toHaveBeenCalledWith('classical');

    rerender(<ModeSwitcher mode="classical" onChange={onChange} />);
    expect(atelierBtn).toHaveAttribute('aria-pressed', 'false');
    expect(opusBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(atelierBtn);
    expect(onChange).toHaveBeenCalledWith('standard');
  });

  it('renders transparent OpusTopBar with 4 sections, active-section root reset trigger, and expandable search with clear & Escape behavior', () => {
    const onLibraryModeChange = vi.fn();
    const onSectionChange = vi.fn();

    const Harness: React.FC<{ initialSection?: 'explore' | 'composers' | 'works' | 'albums' }> = ({
      initialSection = 'explore',
    }) => {
      const [query, setQuery] = React.useState('');
      const [section, setSection] = React.useState(initialSection);
      return (
        <OpusTopBar
          libraryMode="classical"
          onLibraryModeChange={onLibraryModeChange}
          activeSection={section}
          onSectionChange={(next) => {
            onSectionChange(next);
            setSection(next);
          }}
          searchQuery={query}
          onSearchChange={setQuery}
          matchBadge={query ? '3' : undefined}
        />
      );
    };

    render(<Harness />);

    const nav = screen.getByRole('navigation', { name: 'Opus sections' });
    expect(nav).toHaveAttribute('data-no-drag', 'true');
    const navButtons = within(nav).getAllByRole('button');
    expect(navButtons.map((b) => b.textContent)).toEqual([
      'Explore',
      'Composers',
      'Works',
      'Albums',
    ]);
    expect(within(nav).getByRole('button', { name: 'Explore' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).queryByRole('button', { name: /Performers/i })).not.toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: 'Works' }));
    expect(onSectionChange).toHaveBeenCalledWith('works');
    expect(within(nav).getByRole('button', { name: 'Works' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    // Re-clicking active section still notifies parent so drill-down resets to section root
    fireEvent.click(within(nav).getByRole('button', { name: 'Works' }));
    expect(onSectionChange).toHaveBeenCalledTimes(2);
    expect(onSectionChange).toHaveBeenLastCalledWith('works');

    // Search starts collapsed as a discreet magnifying-glass toggle
    expect(screen.queryByPlaceholderText('Search Opus…')).not.toBeInTheDocument();
    const openSearchBtn = screen.getByRole('button', { name: 'Search Opus' });
    expect(openSearchBtn).toHaveAttribute('data-no-drag', 'true');
    fireEvent.click(openSearchBtn);

    const input = screen.getByPlaceholderText('Search Opus…');
    expect(input).toHaveAttribute('data-no-drag', 'true');

    // Typing keeps input open even on blur and shows clear button
    fireEvent.change(input, { target: { value: 'Beethoven' } });
    fireEvent.blur(input);
    expect(screen.getByPlaceholderText('Search Opus…')).toHaveValue('Beethoven');

    // Clear button resets query while keeping input open
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByPlaceholderText('Search Opus…')).toHaveValue('');

    // Escape clears non-empty query first, then closes when empty
    fireEvent.change(screen.getByPlaceholderText('Search Opus…'), { target: { value: 'Bach' } });
    fireEvent.keyDown(screen.getByPlaceholderText('Search Opus…'), { key: 'Escape' });
    expect(screen.getByPlaceholderText('Search Opus…')).toHaveValue('');

    fireEvent.keyDown(screen.getByPlaceholderText('Search Opus…'), { key: 'Escape' });
    expect(screen.queryByPlaceholderText('Search Opus…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search Opus' })).toBeInTheDocument();
  });

  it('unmounts left Sidebar completely in Opus mode, resets drill-down on active top-bar click, and restores Atelier Sidebar with preserved sidebarOpen state', async () => {
    const { tracks } = buildPopulatedClassicalIndex();
    fbMock.library.getStatus.mockResolvedValue({
      success: true,
      enabled: true,
      count: tracks.length,
    });
    fbMock.library.getAll.mockResolvedValue({
      success: true,
      tracks: tracks.map((t, index) => ({ ...t, index })),
    });
    fbMock.titleformat.evalFieldsBatch.mockResolvedValue({
      success: true,
      results: [
        {
          path: tracks[0].path,
          success: true,
          infoAvailable: true,
          composer: 'Ludwig van Beethoven',
          work: 'Symphony No. 9 in D minor, Op. 125',
          movementName: 'I. Allegro ma non troppo',
        },
        {
          path: tracks[1].path,
          success: true,
          infoAvailable: true,
          composer: 'Ludwig van Beethoven',
          work: 'Symphony No. 9 in D minor, Op. 125',
          movementName: 'II. Molto vivace',
        },
        {
          path: tracks[2].path,
          success: true,
          infoAvailable: true,
          composer: 'Johann Sebastian Bach',
          work: 'Cello Suite No. 1 in G major, BWV 1007',
          movementName: 'I. Prélude',
        },
      ],
    });

    const { container } = render(<App />);

    // Standard mode starts with Sidebar mounted
    await waitFor(() => {
      expect(container.querySelector('aside.sidebar')).not.toBeNull();
    });

    // Collapse Sidebar in Atelier, then enter Opus, press Ctrl+F, and return to Atelier -> Sidebar stays collapsed!
    fireEvent.click(screen.getByRole('button', { name: 'Hide Sidebar' }));
    expect(container.querySelector('aside.sidebar')).toBeNull();

    const switcher = screen.getByRole('group', { name: 'Library mode' });
    fireEvent.click(within(switcher).getByRole('button', { name: 'Opus' }));

    await waitFor(() => {
      expect(container.querySelector('.app-shell')).toHaveAttribute(
        'data-library-mode',
        'classical',
      );
      expect(container.querySelector('.opus-topbar')).not.toBeNull();
    });

    // Zero left Sidebar and zero sidebar toggle buttons in Opus mode
    expect(container.querySelector('aside.sidebar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hide Sidebar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show Sidebar' })).not.toBeInTheDocument();

    // Ctrl+F in Opus opens top-bar search without mutating Atelier sidebarOpen
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    expect(await screen.findByPlaceholderText('Search Opus…')).toBeInTheDocument();

    // Navigate to Composers, drill into Beethoven, then re-click active Composers tab to return to root
    const nav = await screen.findByRole('navigation', { name: 'Opus sections' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Composers' }));
    const beethovenTile = await screen.findByRole('listitem', { name: /Ludwig van Beethoven/i });
    fireEvent.click(beethovenTile);
    expect(await screen.findByRole('button', { name: /Back to Composers/i })).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: 'Composers' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Back to Composers/i })).not.toBeInTheDocument();
    });

    // Return to Atelier -> sidebarOpen remained false (untouched), then re-open and verify open state also preserves across Opus
    const opusSwitcher = screen.getByRole('group', { name: 'Library mode' });
    fireEvent.click(within(opusSwitcher).getByRole('button', { name: 'Atelier' }));
    await waitFor(() => {
      expect(container.querySelector('.app-shell')).toHaveAttribute(
        'data-library-mode',
        'standard',
      );
    });
    expect(container.querySelector('aside.sidebar')).toBeNull();

    // Re-open Sidebar in Atelier, toggle to Opus and back -> Sidebar returns open
    fireEvent.click(screen.getByRole('button', { name: 'Show Sidebar' }));
    expect(container.querySelector('aside.sidebar')).not.toBeNull();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Library mode' })).getByRole('button', {
        name: 'Opus',
      }),
    );
    await waitFor(() => {
      expect(container.querySelector('aside.sidebar')).toBeNull();
    });
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Library mode' })).getByRole('button', {
        name: 'Atelier',
      }),
    );
    await waitFor(() => {
      expect(container.querySelector('aside.sidebar')).not.toBeNull();
    });
  });

  it('switches between Atelier and Opus in App without stopping playback, clearing the queue, or altering playbackClock / volumeStore', async () => {
    const activeTrack = makeTrack({
      path: 'C:\\Music\\Jazz\\01.flac',
      absolutePath: 'C:\\Music\\Jazz\\01.flac',
      title: 'So What',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      genre: 'Jazz',
      duration: 560,
    });
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValue({
      success: true,
      tracks: [{ ...activeTrack, index: 0 }],
    });
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: true,
      track: activeTrack,
    });
    fbMock.player.getPosition.mockResolvedValue({ success: true, position: 84, duration: 560 });
    fbMock.player.getVolume.mockResolvedValue({
      success: true,
      volume: 82,
      volumeDb: -3.5,
      isMuted: false,
    });

    const { container } = render(<App />);

    await waitFor(() => {
      expect(container.querySelector('.app-shell')).toHaveAttribute(
        'data-library-mode',
        'standard',
      );
    });

    playbackClock.sync({ playing: true, position: 84, duration: 560 });
    syncVolumeState({ volume: 82, volumeDb: -3.5, isMuted: false });

    fbMock.player.stop.mockClear();
    fbMock.player.toggle.mockClear();
    fbMock.queue.clear.mockClear();

    const switcher = screen.getByRole('group', { name: 'Library mode' });
    fireEvent.click(within(switcher).getByRole('button', { name: 'Opus' }));

    await waitFor(() => {
      expect(container.querySelector('.app-shell')).toHaveAttribute(
        'data-library-mode',
        'classical',
      );
    });
    expect(await screen.findByText('Your Opus library is empty')).toBeInTheDocument();

    // Audio continuity invariants: playback & queue untouched
    expect(fbMock.player.stop).not.toHaveBeenCalled();
    expect(fbMock.player.toggle).not.toHaveBeenCalled();
    expect(fbMock.queue.clear).not.toHaveBeenCalled();
    expect(playbackClock.getSnapshot().duration).toBe(560);
    expect(getVolumeSnapshot()).toEqual({ volume: 82, volumeDb: -3.5, isMuted: false });

    // Switch back to Atelier
    const opusSwitcher = screen.getByRole('group', { name: 'Library mode' });
    fireEvent.click(within(opusSwitcher).getByRole('button', { name: 'Atelier' }));
    await waitFor(() => {
      expect(container.querySelector('.app-shell')).toHaveAttribute(
        'data-library-mode',
        'standard',
      );
    });
    expect(fbMock.player.stop).not.toHaveBeenCalled();
    expect(fbMock.queue.clear).not.toHaveBeenCalled();
  });

  it('renders the Opus tab in SettingsModal and supports adding folders, genres, exclusions, and switching priority', async () => {
    fbMock.library.getRoots.mockResolvedValue({
      success: true,
      enabled: true,
      roots: [
        {
          id: 'root-1',
          displayName: 'Classical Archive',
          rawPath: 'D:\\Music\\Classical Archive',
          absolutePath: 'D:\\Music\\Classical Archive',
          trackCount: 42,
        },
      ],
    });
    fbMock.dialog.openFolder.mockResolvedValueOnce({
      success: true,
      canceled: false,
      folderPath: 'E:\\Opus\\FLAC',
    });

    render(
      <SettingsModal
        isOpen
        hasActiveTrack={false}
        initialTab="opus"
        classicalSummary={{ classicalCount: 18, standardCount: 120 }}
        onClose={vi.fn()}
        onOpenMetadata={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    expect(screen.getByRole('tab', { name: /Opus/i })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('18 tracks in Opus')).toBeInTheDocument();
    expect(screen.getByText('120 tracks in Atelier')).toBeInTheDocument();

    // Wait for suggested library roots to appear and add one
    const suggestionBtn = await screen.findByRole('button', { name: /Classical Archive/i });
    fireEvent.click(suggestionBtn);
    expect(getClassicalPrefs().partition.folderRoots).toContain('D:\\Music\\Classical Archive');

    // Add folder via native dialog
    fireEvent.click(screen.getByRole('button', { name: /Add Folder$/i }));
    await waitFor(() => {
      expect(getClassicalPrefs().partition.folderRoots).toContain('E:\\Opus\\FLAC');
    });

    // Switch partition priority to metadata-first
    const priorityGroup = screen.getByRole('radiogroup', { name: 'Partition priority' });
    fireEvent.click(within(priorityGroup).getByRole('radio', { name: 'Metadata first' }));
    expect(getClassicalPrefs().partition.priority).toBe('metadata-first');

    // Add a custom classical genre and remove an existing one
    const genreInput = screen.getByLabelText('Add classical genre');
    fireEvent.change(genreInput, { target: { value: 'Lieder' } });
    fireEvent.submit(genreInput.closest('form')!);
    expect(getClassicalPrefs().partition.classicalGenres).toContain('Lieder');

    fireEvent.click(screen.getByRole('button', { name: 'Remove genre Baroque' }));
    expect(getClassicalPrefs().partition.classicalGenres).not.toContain('Baroque');

    // Add excluded genre (OST)
    const excludedInput = screen.getByLabelText('Add excluded genre');
    fireEvent.change(excludedInput, { target: { value: 'Soundtrack' } });
    fireEvent.submit(excludedInput.closest('form')!);
    expect(getClassicalPrefs().partition.excludedGenres).toEqual(['Soundtrack']);
  });

  it('renders OpusStageShell empty state, populated playable list, and live faceted search results', async () => {
    const emptyIndex = buildClassicalIndex([]);
    const onOpenOpusSettings = vi.fn();

    const { rerender } = render(
      <OpusStageShell
        classicalIndex={emptyIndex}
        activeSection="explore"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={onOpenOpusSettings}
      />,
    );

    expect(screen.getByText('Your Opus library is empty')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open Opus Settings/i }));
    expect(onOpenOpusSettings).toHaveBeenCalledTimes(1);

    // Populated view renders Explore listening room without redundant header or Configure Opus button
    const { tracks, index } = buildPopulatedClassicalIndex();
    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);

    rerender(
      <OpusStageShell
        classicalIndex={index}
        activeSection="explore"
        searchQuery=""
        searchResult={null}
        isHydrating={false}
        currentTrack={tracks[0]}
        isPlaying
        cacheVersion={0}
        onOpenOpusSettings={onOpenOpusSettings}
      />,
    );

    expect((await screen.findAllByText('Beethoven: Symphony No. 9')).length).toBeGreaterThanOrEqual(
      1,
    );
    expect(screen.queryByRole('button', { name: /Configure Opus/i })).not.toBeInTheDocument();
    expect(screen.getAllByText('FLAC · 24-bit / 96 kHz').length).toBeGreaterThanOrEqual(1);

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /Play Album/i }));
    });
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
    });
    expect(playSpy).toHaveBeenCalledWith([tracks[0], tracks[1]], 0);

    // Active faceted search ("Beethoven 9 Karajan")
    const searchRes = searchClassicalIndex(index, 'Beethoven 9 Karajan');
    rerender(
      <OpusStageShell
        classicalIndex={index}
        activeSection="explore"
        searchQuery="Beethoven 9 Karajan"
        searchResult={searchRes}
        isHydrating={false}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onOpenOpusSettings={onOpenOpusSettings}
      />,
    );

    expect(screen.getByText('Results for “Beethoven 9 Karajan”')).toBeInTheDocument();
    expect(screen.getAllByText('Symphony No. 9 in D minor, Op. 125').length).toBeGreaterThanOrEqual(
      1,
    );
    expect(screen.queryByText('Cello Suite No. 1 in G major, BWV 1007')).not.toBeInTheDocument();
  });

  it('encapsulates parchment tokens strictly under [data-library-mode="classical"] and respects reduced motion/transparency', () => {
    const classicalCss = readFileSync(
      path.resolve(__dirname, '../../styles/classical.css'),
      'utf8',
    );
    expect(classicalCss).toContain("--font-serif: 'Newsreader Variable'");
    expect(classicalCss).toContain(".app-shell[data-library-mode='classical']");
    expect(classicalCss).toContain('--text-primary: #eae5dc;');
    expect(classicalCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(classicalCss).toContain('@media (prefers-reduced-transparency: reduce)');
    expect(classicalCss).toContain('.app-shell.has-hero-ambient .opus-hero-backdrop');
    expect(classicalCss).not.toMatch(/backdrop-filter/i);
  });

  it('propagates Opus hero ambient backdrop to workspace-level .lib-hero-ambient behind Sidebar and Audio Console in App', async () => {
    const beethovenTrack = makeTrack({
      path: 'D:\\Classical\\Beethoven9\\01.flac',
      absolutePath: 'D:\\Classical\\Beethoven9\\01.flac',
      title: 'I. Allegro ma non troppo',
      artist: 'Berliner Philharmoniker',
      album: 'Beethoven: Symphony No. 9',
      albumArtist: 'Herbert von Karajan',
      genre: 'Classical',
      date: '1963',
      duration: 940,
      sampleRate: 96000,
      codec: 'FLAC',
    });
    fbMock.library.getStatus.mockResolvedValue({ success: true, enabled: true, count: 1 });
    fbMock.library.getAll.mockResolvedValue({
      success: true,
      tracks: [{ ...beethovenTrack, index: 0 }],
    });

    const { container } = render(<App />);

    const switcher = await screen.findByRole('group', { name: 'Library mode' });
    fireEvent.click(within(switcher).getByRole('button', { name: 'Opus' }));

    await waitFor(() => {
      expect(container.querySelector('.app-shell')).toHaveAttribute(
        'data-library-mode',
        'classical',
      );
      expect(container.querySelector('.app-shell')).toHaveClass('has-hero-ambient');
      expect(container.querySelector('.workspace-body > .lib-hero-ambient')).not.toBeNull();
    });
  });
});
