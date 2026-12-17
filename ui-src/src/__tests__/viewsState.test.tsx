// @vitest-environment happy-dom
import { useCallback, useEffect, useRef, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceTimersAndFlush } from '@/__tests__/helpers/asyncTestUtils';
import {
  mockFbSdk as fbMock,
  resetMockFbSdk,
  type MockPcmStream,
} from '@/__tests__/helpers/mockFbSdk';
import type { PcmStreamFormat } from 'foo-webview-sdk';
import type { PostDspFormat } from '@/services/signalPath';
import {
  makeOutput as makeBaseOutput,
  makeTrack as makeBaseTrack,
} from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

vi.mock('@/components/now-playing/NowPlayingBackdrop', () => ({
  useAmbientBackdrop: () => ({ current: null, previous: null, epoch: 0 }),
  computeBackdropStageStyle: () => ({}),
  NowPlayingBackdrop: () => <div data-testid="mock-backdrop" />,
}));

vi.mock('@/components/PlaybackScrubber', () => ({
  PlaybackScrubber: ({ centerSlot }: { centerSlot?: React.ReactNode }) => (
    <div data-testid="mock-scrubber">{centerSlot}</div>
  ),
}));

vi.mock('@/services/uiPrefs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/uiPrefs')>();
  return {
    ...actual,
    useShowRatings: () => true,
  };
});

import type { PlaybackHookResult, OutputDeviceState } from '@/hooks/usePlayback';
import type { AlbumGroup, PlaybackSnapshot, Track, ViewTab } from '@/types/models';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';
import { LibraryView } from '@/components/LibraryView';
import { NowPlayingView } from '@/components/NowPlayingView';
import { PlayerBar } from '@/components/PlayerBar';
import { Sidebar } from '@/components/Sidebar';
import { SpectrumAnalyzer } from '@/components/SpectrumAnalyzer';
import { SignalOutputMeter } from '@/components/signal-path/SignalOutputMeter';
import { StudioAuditDossier } from '@/components/studio/StudioAuditDossier';
import type { HiResAuditReport } from '@/utils/hiresAudit';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return makeBaseTrack({
    title: 'Nude',
    artist: 'Radiohead',
    artists: ['Radiohead'],
    album: 'In Rainbows',
    albumArtist: 'Radiohead',
    albumArtists: ['Radiohead'],
    genre: 'Alternative Rock',
    date: '2007',
    trackNumber: 3,
    duration: 255,
    fileSize: 32_000_000,
    bitrate: 960,
    sampleRate: 44100,
    ...overrides,
  });
}

function makeOutputState(overrides: Partial<OutputDeviceState> = {}): OutputDeviceState {
  return makeBaseOutput({
    devices: [
      {
        id: 'wasapi:dac',
        outputId: 'wasapi',
        deviceId: 'dac',
        name: 'Topping E30 II',
        isCurrent: true,
      },
    ],
    ...overrides,
  });
}

function makePlayer(overrides: Partial<PlaybackSnapshot> = {}): PlaybackHookResult {
  const track = overrides.track === undefined ? makeTrack() : overrides.track;
  const playback: PlaybackSnapshot = {
    state: 'playing',
    track,
    position: 15,
    duration: 255,
    volume: 100,
    volumeDb: 0,
    isMuted: false,
    order: 'default',
    stopAfterCurrent: false,
    tech: track
      ? {
          codec: 'FLAC',
          bitDepth: 16,
          sampleRate: 44100,
          bitrate: 960,
          channels: 2,
          encoding: 'lossless',
          profile: '',
        }
      : null,
    ...overrides,
  };

  return {
    playback,
    coverUrl: null,
    palette: DEFAULT_PALETTE,
    outputState: makeOutputState(),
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

function makeAlbum(): AlbumGroup {
  const tr = makeTrack();
  return {
    id: 'alb-1',
    title: tr.album,
    artist: tr.artist,
    year: '2007',
    yearNum: 2007,
    genre: tr.genre,
    coverTrackPath: tr.path,
    coverTrackSubsong: 0,
    tracks: [tr],
    trackCount: 1,
    discCount: 1,
    totalDuration: tr.duration,
    codecSummary: 'FLAC',
    maxSampleRate: 44100,
    bitDepth: 16,
    isLossless: true,
    isHiRes: false,
    isDsd: false,
    searchBlob: 'in rainbows radiohead',
  };
}

describe('Views state & signal regressions (NowPlayingView, PlayerBar, Sidebar)', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('consumes outputPopoverRequest once and never replays it when switching between PlayerBar and NowPlayingView', async () => {
    const user = userEvent.setup();
    const player = makePlayer();

    function SwitchHarness() {
      const [tab, setTab] = useState<ViewTab>('library');
      const [outputReq, setOutputReq] = useState<number | null>(null);
      const consume = useCallback(() => setOutputReq(null), []);

      useEffect(() => {
        setOutputReq(null);
      }, [tab]);

      return (
        <div>
          <button
            type="button"
            data-testid="request-output"
            onClick={() => setOutputReq((n) => (n ?? 0) + 1)}
          >
            Request Output
          </button>
          <button type="button" data-testid="to-now-playing" onClick={() => setTab('now-playing')}>
            To Now Playing
          </button>
          <button type="button" data-testid="to-library" onClick={() => setTab('library')}>
            To Library
          </button>

          {tab === 'now-playing' ? (
            <NowPlayingView
              player={player}
              cacheVersion={0}
              audioConsoleOpen={false}
              onToggleAudioConsole={vi.fn()}
              outputPopoverRequest={outputReq}
              onConsumeOutputPopoverRequest={consume}
            />
          ) : (
            <PlayerBar
              player={player}
              cacheVersion={0}
              audioConsoleOpen={false}
              onToggleAudioConsole={vi.fn()}
              outputPopoverRequest={outputReq}
              onConsumeOutputPopoverRequest={consume}
              onOpenNowPlaying={() => setTab('now-playing')}
              onOpenSettings={vi.fn()}
            />
          )}
        </div>
      );
    }

    const { container } = render(<SwitchHarness />);
    expect(container.querySelector('.output-popover')).toBeNull();

    await user.click(screen.getByTestId('request-output'));
    await waitFor(() => {
      expect(container.querySelector('.output-popover')).not.toBeNull();
    });

    await user.click(screen.getByTestId('to-now-playing'));
    await waitFor(() => {
      expect(container.querySelector('.output-popover')).toBeNull();
    });

    await user.click(screen.getByTestId('request-output'));
    await waitFor(() => {
      expect(container.querySelector('.output-popover')).not.toBeNull();
    });

    await user.click(screen.getByTestId('to-library'));
    await waitFor(() => {
      expect(container.querySelector('.output-popover')).toBeNull();
    });
  });

  it('suspends Zen Idle in NowPlayingView whenever Audio Console or Output Device popover is open', async () => {
    vi.useFakeTimers();
    const player = makePlayer({ state: 'playing' });
    const consume = vi.fn();

    const { container, rerender } = render(
      <NowPlayingView
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={consume}
      />,
    );
    await act(async () => {
      await advanceTimersAndFlush(0);
    });

    const stage = () => container.querySelector('.now-playing-stage')!;
    expect(stage()).not.toHaveClass('is-zen-idle');

    act(() => {
      vi.advanceTimersByTime(5600);
    });
    expect(stage()).toHaveClass('is-zen-idle');

    rerender(
      <NowPlayingView
        player={player}
        cacheVersion={0}
        audioConsoleOpen
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={consume}
      />,
    );
    expect(stage()).not.toHaveClass('is-zen-idle');

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(stage()).not.toHaveClass('is-zen-idle');

    rerender(
      <NowPlayingView
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={consume}
      />,
    );

    const outputBtn = screen.getByRole('button', { name: 'Audio Output Device' });
    fireEvent.click(outputBtn);
    expect(container.querySelector('.output-popover')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(stage()).not.toHaveClass('is-zen-idle');

    fireEvent.click(outputBtn);
    expect(container.querySelector('.output-popover')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(5600);
    });
    expect(stage()).toHaveClass('is-zen-idle');
  });

  it('applies optimistic track rating, supports toggle-clear, and rolls back cleanly on IPC failure', async () => {
    const user = userEvent.setup();
    const player = makePlayer();
    const onToast = vi.fn();

    const { container } = render(
      <NowPlayingView
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onToast={onToast}
      />,
    );

    const filledCount = () => container.querySelectorAll('.np-star-btn.is-filled').length;
    expect(filledCount()).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Rate 4 out of 5' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Rated 4 ★');
    });
    expect(filledCount()).toBe(4);
    expect(fbMock.rating.set).toHaveBeenCalledWith(player.playback.track!.path, 4, undefined);

    onToast.mockClear();
    await user.click(screen.getByRole('button', { name: 'Rate 4 out of 5' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Rating cleared');
    });
    expect(filledCount()).toBe(0);
    expect(fbMock.rating.set).toHaveBeenCalledWith(player.playback.track!.path, 0, undefined);

    onToast.mockClear();
    fbMock.rating.set.mockRejectedValueOnce(new Error('Read-only file'));
    await user.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to update track rating');
    });
    expect(filledCount()).toBe(0);
  });

  it('consumes Sidebar searchOpenRequest only when open, prevents replay on remount, and closes on Escape', async () => {
    const user = userEvent.setup();
    const album = makeAlbum();
    const onConsume = vi.fn();

    function SidebarHarness({
      initialOpen,
      initialSearchReq,
    }: {
      initialOpen: boolean;
      initialSearchReq: boolean;
    }) {
      const [isOpen, setIsOpen] = useState(initialOpen);
      const [searchReq, setSearchReq] = useState(initialSearchReq);
      const [query, setQuery] = useState('');
      const inputRef = useRef<HTMLInputElement>(null);

      const handleConsume = useCallback(() => {
        onConsume();
        setSearchReq(false);
      }, []);

      return (
        <div>
          <button type="button" data-testid="open-sidebar" onClick={() => setIsOpen(true)}>
            Open Sidebar
          </button>
          <Sidebar
            isOpen={isOpen}
            activeTab="library"
            onTabChange={vi.fn()}
            onToggleSidebar={() => setIsOpen((v) => !v)}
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
            searchQuery={query}
            onSearchChange={setQuery}
            searchInputRef={inputRef}
            searchOpenRequest={searchReq}
            onConsumeSearchOpenRequest={handleConsume}
            onSelectAll={vi.fn()}
            onSelectAlbum={vi.fn()}
            onSelectFilter={vi.fn()}
          />
        </div>
      );
    }

    const first = render(<SidebarHarness initialOpen={false} initialSearchReq />);
    expect(onConsume).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('open-sidebar'));
    const input = await screen.findByPlaceholderText('Search library…');
    expect(onConsume).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByPlaceholderText('Search library…')).not.toBeInTheDocument();
    first.unmount();

    render(<SidebarHarness initialOpen initialSearchReq={false} />);
    expect(screen.queryByPlaceholderText('Search library…')).not.toBeInTheDocument();
  });

  it('surfaces error toast instead of false success when clearing queue fails in PlayerBar', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    fbMock.queue.get.mockResolvedValue({
      success: true,
      items: [
        {
          ...makeTrack({
            path: 'C:\\Music\\Test\\02 Track.flac',
            handle: 'C:\\Music\\Test\\02 Track.flac',
            absolutePath: 'C:\\Music\\Test\\02 Track.flac',
            title: 'Queued Song',
            artist: 'Radiohead',
            album: 'In Rainbows',
            duration: 210,
          }),
          queueIndex: 0,
          playlist: 0,
          playlistGuid: 'pl-0',
          playlistItem: 0,
        },
      ],
    });
    fbMock.queue.clear.mockRejectedValueOnce(new Error('Queue locked'));

    const { container } = render(
      <PlayerBar
        player={makePlayer()}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
        onToast={onToast}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Up Next & Playback Queue' }));
    await waitFor(() => {
      expect(container.querySelector('.queue-clear-btn')).not.toBeNull();
    });

    await user.click(container.querySelector<HTMLButtonElement>('.queue-clear-btn')!);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to clear playback queue');
    });
  });

  it('observes LibraryView pre-grid header resizes to keep virtualizer scrollMargin synchronized', async () => {
    const observed = new Map<Element, ResizeObserverCallback>();
    const OrigRO = globalThis.ResizeObserver;
    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        observed.set(target, this.cb);
      }
      unobserve(target: Element) {
        observed.delete(target);
      }
      disconnect() {
        for (const [el, cb] of observed.entries()) {
          if (cb === this.cb) observed.delete(el);
        }
      }
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    try {
      const album = makeAlbum();
      const { container, unmount } = render(
        <LibraryView
          albums={[album]}
          recentAlbums={[]}
          totalTracks={1}
          matchingTracks={[]}
          searchQuery=""
          activeFilter={null}
          onClearFilter={vi.fn()}
          sortMode="album-asc"
          onSortModeChange={vi.fn()}
          coverSize={216}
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

      const headerEl = container.querySelector('.library-grid-header');
      const canvasEl = container.querySelector<HTMLDivElement>('.album-grid-canvas');
      expect(headerEl).not.toBeNull();
      expect(canvasEl).not.toBeNull();
      expect(observed.has(headerEl!)).toBe(true);

      Object.defineProperty(canvasEl!, 'offsetTop', { value: 460, configurable: true });
      const headerCb = observed.get(headerEl!)!;
      act(() => {
        headerCb([], {} as ResizeObserver);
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

  it('renders EBU R128 Loudness (LUFS/LRA vs Quick Est.) cleanly in StudioAuditDossier', () => {
    const baseReport = {
      mode: 'full',
      sampleRate: 96000,
      channels: 2,
      durationSec: 240,
      nyquist: 48000,
      fftSize: 8192,
      codec: 'FLAC',
      ceilingHz: 34000,
      ultrasonicDb: -84,
      farUltrasonicDb: -98,
      midBandDb: -42,
      noiseFloorDb: -108,
      truePeakDb: -0.62,
      truePeakOversample: 4,
      integratedLufs: -13.4,
      loudnessRangeLu: 8.2,
      loudnessIsEstimated: false,
      loudnessLayoutAssumption: null,
      estimatedDr: 12,
      drExact: 12.1,
      drIsEstimated: false,
      analyzedSec: 240,
      isSampled: false,
      decodeTruncated: false,
      decodeResampled: false,
      specHasTimeGaps: false,
      effectiveBitDepth: 24,
      isZeroPaddedBitDepth: false,
      bitDepthNote: null,
      brickwallCutoffHz: null,
      spuriousToneHz: null,
      isDsdNoiseShaped: false,
      isAnalogRollOff: false,
      verdict: 'authentic-hires',
      verdictTitle: 'Ultrasonic Content Observed',
      verdictDetail: 'Broadband ultrasonic energy observed above 22.05 kHz.',
      specCols: 10,
      specRows: 16,
      passageCount: 1,
      passages: [],
      specData: new Float32Array(160),
      peakEnvelopeDb: new Float32Array(16),
      avgEnvelopeDb: new Float32Array(16),
      fullPeakBinsDb: new Float32Array(4096),
      fullAvgBinsDb: new Float32Array(4096),
      tonalBands: [
        { label: 'Sub', range: '20–60 Hz', db: -42, tiltDb: 1.0, norm: 0.54 },
        { label: 'Bass', range: '60–250 Hz', db: -38, tiltDb: 0.4, norm: 0.52 },
        { label: 'Mid', range: '250–2 kHz', db: -35, tiltDb: 0, norm: 0.5 },
        { label: 'Presence', range: '2–8 kHz', db: -40, tiltDb: -2.0, norm: 0.42 },
        { label: 'Air', range: '8–20 kHz', db: -48, tiltDb: -6.0, norm: 0.25 },
      ],
    } as HiResAuditReport;

    const { container, rerender } = render(
      <StudioAuditDossier
        track={makeTrack()}
        specSummary="FLAC · 24-bit/96 kHz"
        auditMode="full"
        auditing={false}
        auditProgress={null}
        auditError={null}
        auditReport={baseReport}
        exportState="idle"
        onRetryAudit={vi.fn()}
        onSwitchAuditMode={vi.fn()}
        onCancelAudit={vi.fn()}
        onReaudit={vi.fn()}
        onExportPng={vi.fn()}
      />,
    );
    expect(container).toHaveTextContent('-13.4 LUFS');
    expect(container).toHaveTextContent('LRA 8.2 LU');
    const zeroLine = container.querySelector<HTMLDivElement>(
      '.dossier-tonal-stage > .dossier-tonal-zero-line',
    );
    expect(zeroLine).not.toBeNull();
    expect(zeroLine?.style.top).toBe('50%');
    expect(zeroLine?.style.bottom).toBe('');

    rerender(
      <StudioAuditDossier
        track={makeTrack()}
        specSummary="FLAC · 24-bit/96 kHz"
        auditMode="quick"
        auditing={false}
        auditProgress={null}
        auditError={null}
        auditReport={{ ...baseReport, mode: 'quick', loudnessIsEstimated: true, passageCount: 5 }}
        exportState="idle"
        onRetryAudit={vi.fn()}
        onSwitchAuditMode={vi.fn()}
        onCancelAudit={vi.fn()}
        onReaudit={vi.fn()}
        onExportPng={vi.fn()}
      />,
    );
    expect(container).toHaveTextContent('~-13.4 LUFS');
    expect(container).toHaveTextContent('Est.');

    rerender(
      <StudioAuditDossier
        track={makeTrack()}
        specSummary="FLAC · 24-bit/96 kHz"
        auditMode="full"
        auditing={false}
        auditProgress={null}
        auditError={null}
        auditReport={{ ...baseReport, integratedLufs: null, loudnessRangeLu: null }}
        exportState="idle"
        onRetryAudit={vi.fn()}
        onSwitchAuditMode={vi.fn()}
        onCancelAudit={vi.fn()}
        onReaudit={vi.fn()}
        onExportPng={vi.fn()}
      />,
    );
    expect(container).not.toHaveTextContent('LUFS');
  });

  it('surfaces LibraryView error states with Retry instead of masking failures as an empty library', async () => {
    const user = userEvent.setup();
    const onReload = vi.fn();
    const baseProps = {
      recentAlbums: [],
      totalTracks: 0,
      matchingTracks: [],
      searchQuery: '',
      activeFilter: null,
      onClearFilter: vi.fn(),
      sortMode: 'album-asc' as const,
      onSortModeChange: vi.fn(),
      coverSize: 216,
      onCoverSizeChange: vi.fn(),
      selectedAlbumId: null,
      playingAlbumKey: null,
      currentTrack: null,
      isPlaying: false,
      isLoading: false,
      isReloading: false,
      libraryEnabled: true,
      cacheVersion: 0,
      onSelectAlbum: vi.fn(),
      onReloadLibrary: onReload,
    };

    // 1) Full load failure (albums empty + error) -> shows real error alert, NOT "Your music library is empty"
    const { rerender } = render(
      <LibraryView {...baseProps} albums={[]} error="Media library database busy" />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to load media library');
    expect(screen.getByText('Media library database busy')).toBeInTheDocument();
    expect(screen.queryByText('Your music library is empty')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onReload).toHaveBeenCalledTimes(1);

    // 2) Partial pagination failure (albums populated + error) -> shows non-blocking warning banner with Retry
    const album = makeAlbum();
    rerender(
      <LibraryView
        {...baseProps}
        albums={[album]}
        totalTracks={1}
        error="IPC timeout at offset 2500"
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Library load incomplete — IPC timeout at offset 2500',
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onReload).toHaveBeenCalledTimes(2);
  });

  it('keeps SpectrumAnalyzer & SignalOutputMeter IPC subscriptions stable across sampleRate changes and halts rAF when paused/hidden', async () => {
    fbMock.isAvailable.mockReturnValue(true);

    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafQueue.delete(id);
    });

    const flushFrame = (nowMs: number) => {
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of pending) cb(nowMs);
    };

    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };

    try {
      // 1) Mounted while paused -> 0 rAF ticks scheduled
      const { rerender: rerenderSpec, unmount: unmountSpec } = render(
        <SpectrumAnalyzer trackPath="C:\\Music\\A.flac" sampleRate={44100} isPlaying={false} />,
      );
      const { rerender: rerenderMeter, unmount: unmountMeter } = render(
        <SignalOutputMeter trackPath="C:\\Music\\A.flac" sampleRate={44100} isPlaying={false} />,
      );

      expect(fbMock.audio.subscribeSpectrum).toHaveBeenCalledTimes(0);
      expect(fbMock.audio.subscribeStream).toHaveBeenCalledTimes(2);
      expect(rafSpy).toHaveBeenCalledTimes(0);

      // 2) Changing sampleRate across tracks must NOT tear down or re-subscribe IPC streams
      rerenderSpec(
        <SpectrumAnalyzer trackPath="C:\\Music\\B.flac" sampleRate={96000} isPlaying={true} />,
      );
      rerenderSpec(
        <SpectrumAnalyzer trackPath="C:\\Music\\C.flac" sampleRate={192000} isPlaying={true} />,
      );
      rerenderMeter(
        <SignalOutputMeter trackPath="C:\\Music\\B.flac" sampleRate={96000} isPlaying={true} />,
      );
      rerenderMeter(
        <SignalOutputMeter trackPath="C:\\Music\\C.flac" sampleRate={192000} isPlaying={true} />,
      );

      expect(fbMock.audio.subscribeSpectrum).toHaveBeenCalledTimes(0);
      expect(fbMock.audio.subscribeStream).toHaveBeenCalledTimes(2);
      expect(rafQueue.size).toBe(2);

      // 3) Hiding the document cancels active rAF immediately and schedules 0 ticks while hidden
      act(() => {
        setHidden(true);
      });
      expect(cancelRafSpy).toHaveBeenCalled();
      expect(rafQueue.size).toBe(0);

      // Returning visible resumes rAF while playing
      act(() => {
        setHidden(false);
      });
      expect(rafQueue.size).toBe(2);

      // 4) Pausing settles both loops to idle (0 further rAF ticks)
      rerenderSpec(
        <SpectrumAnalyzer trackPath="C:\\Music\\C.flac" sampleRate={192000} isPlaying={false} />,
      );
      rerenderMeter(
        <SignalOutputMeter trackPath="C:\\Music\\C.flac" sampleRate={192000} isPlaying={false} />,
      );

      act(() => {
        flushFrame(100);
      });
      expect(rafQueue.size).toBe(0);

      const callsAfterSettled = rafSpy.mock.calls.length;
      act(() => {
        flushFrame(200);
      });
      expect(rafSpy.mock.calls.length).toBe(callsAfterSettled);

      unmountSpec();
      unmountMeter();

      // 5) Multichannel 5.1 folding: signal only on Center channel (plane 2) drives SignalOutputMeter readout
      const zeros = new Float32Array(128);
      const hotCenter = new Float32Array(128).fill(0.5);
      const multiStream = {
        subscriptionId: 'stream-51',
        ready: Promise.resolve({ ok: true as const, subscriptionId: 'stream-51' }),
        format: { sampleRate: 48000, channels: 6, capacityFrames: 16384, epoch: 1 },
        ended: false,
        onFormat: vi.fn(() => () => {}),
        onEnded: vi.fn(() => () => {}),
        read: vi.fn(() => ({
          frames: 128,
          planes: [zeros, zeros, hotCenter, zeros, zeros, zeros],
          dropped: 0,
          hostTimeMs: 120,
          segments: [],
        })),
        unsubscribe: vi.fn(),
      };
      fbMock.audio.subscribeStream.mockReturnValueOnce(multiStream);

      const { container, unmount: unmountMulti } = render(
        <SignalOutputMeter trackPath="C:\\Music\\51.flac" sampleRate={48000} isPlaying={true} />,
      );
      await act(async () => {
        await multiStream.ready;
      });
      act(() => {
        flushFrame(120);
      });
      const readout = container.querySelector('.signal-meter-readout');
      expect(readout?.textContent).not.toBe('−∞ dB');
      unmountMulti();
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    }
  });

  it('labels SignalOutputMeter as Post-DSP Level (Pre-RG / Pre-Vol), opens 1 PCM stream, and lifts postDspFormat on play/change/pause/unmount', () => {
    fbMock.isAvailable.mockReturnValue(true);
    let formatListener: ((fmt: PcmStreamFormat) => void) | null = null;
    let currentFormat: PcmStreamFormat | null = {
      sampleRate: 96000,
      channels: 2,
      capacityFrames: 16384,
      epoch: 1,
    };
    const mockStream: MockPcmStream = {
      subscriptionId: 'stream-meter-1',
      ready: Promise.resolve({ ok: true as const, subscriptionId: 'stream-meter-1' }),
      get format() {
        return currentFormat;
      },
      ended: false,
      onFormat: vi.fn((cb: (fmt: PcmStreamFormat) => void) => {
        formatListener = cb;
        return () => {
          formatListener = null;
        };
      }),
      onEnded: vi.fn(() => () => {}),
      read: vi.fn(() => null),
      unsubscribe: vi.fn(),
    };
    fbMock.audio.subscribeStream.mockReturnValue(mockStream);

    const observed: Array<PostDspFormat | null> = [];
    const onFormatChange = vi.fn((fmt: PostDspFormat | null) => {
      observed.push(fmt);
    });

    const { rerender, unmount } = render(
      <SignalOutputMeter
        isPlaying
        sampleRate={96000}
        trackPath="C:\\Music\\Test.flac"
        onPostDspFormatChange={onFormatChange}
      />,
    );

    expect(screen.getByText('Post-DSP Level (Pre-RG / Pre-Vol)')).toBeInTheDocument();
    expect(screen.getByLabelText('Post-DSP Level (Pre-RG / Pre-Vol)')).toBeInTheDocument();
    expect(fbMock.audio.subscribeStream).toHaveBeenCalledTimes(1);
    expect(observed[observed.length - 1]).toEqual({ sampleRate: 96000, channels: 2 });

    act(() => {
      formatListener?.({ sampleRate: 192000, channels: 6, capacityFrames: 32768, epoch: 2 });
    });
    expect(observed[observed.length - 1]).toEqual({ sampleRate: 192000, channels: 6 });
    expect(fbMock.audio.subscribeStream).toHaveBeenCalledTimes(1);

    rerender(
      <SignalOutputMeter
        isPlaying={false}
        sampleRate={96000}
        trackPath="C:\\Music\\Test.flac"
        onPostDspFormatChange={onFormatChange}
      />,
    );
    expect(observed[observed.length - 1]).toBeNull();

    currentFormat = { sampleRate: 192000, channels: 6, capacityFrames: 32768, epoch: 2 };
    rerender(
      <SignalOutputMeter
        isPlaying
        sampleRate={96000}
        trackPath="C:\\Music\\Test.flac"
        onPostDspFormatChange={onFormatChange}
      />,
    );
    expect(observed[observed.length - 1]).toEqual({ sampleRate: 192000, channels: 6 });
    expect(fbMock.audio.subscribeStream).toHaveBeenCalledTimes(1);

    unmount();
    expect(observed[observed.length - 1]).toBeNull();
    expect(mockStream.unsubscribe).toHaveBeenCalledTimes(1);
  });
});
