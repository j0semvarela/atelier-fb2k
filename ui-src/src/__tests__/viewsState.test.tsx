// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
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

const { showRatingsOverride } = vi.hoisted(() => ({
  showRatingsOverride: vi.fn<() => boolean>(() => true),
}));

vi.mock('@/services/uiPrefs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/uiPrefs')>();
  return {
    ...actual,
    useShowRatings: () => showRatingsOverride(),
  };
});

import type { PlaybackHookResult, OutputDeviceState } from '@/hooks/usePlayback';
import type { AlbumGroup, PlaybackSnapshot, PlaylistInfo, Track, ViewTab } from '@/types/models';
import { setStartupView } from '@/services/uiPrefs';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';
import { artworkCache } from '@/services/artworkCache';
import { clearDiagLog } from '@/services/diagLog';
import { clearAlbumExtraMetaCache } from '@/services/fbActions';
import { LibraryView } from '@/components/LibraryView';
import { App } from '@/App';
import { NowPlayingView } from '@/components/NowPlayingView';
import { PlayerBar } from '@/components/PlayerBar';
import { VolumePopoverContent } from '@/components/VolumeControls';
import { Sidebar } from '@/components/Sidebar';
import { syncVolumeState, volumeStore } from '@/services/volumeStore';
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

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  clearDiagLog();
  clearAlbumExtraMetaCache();
  await artworkCache.clear(false, false);
});

describe('Views state & signal regressions (NowPlayingView, PlayerBar, Sidebar)', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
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
    try {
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
    } finally {
      vi.useRealTimers();
    }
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

  it('consumes Sidebar searchOpenRequest only when open, prevents replay on remount, and clears/blurs on Escape while keeping top search visible', async () => {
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

    await user.type(input, 'Rainbows');
    expect(input).toHaveValue('Rainbows');

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveValue('');
    expect(document.activeElement).not.toBe(input);
    expect(screen.getByPlaceholderText('Search library…')).toBeInTheDocument();
    first.unmount();

    render(<SidebarHarness initialOpen initialSearchReq={false} />);
    expect(onConsume).toHaveBeenCalledTimes(1);
    expect(screen.getByPlaceholderText('Search library…')).toBeInTheDocument();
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
        flushFrame(136.67);
        flushFrame(153.33);
        flushFrame(170);
        flushFrame(186.67);
        flushFrame(220);
      });
      const readout = container.querySelector('.signal-meter-readout');
      const dbMatch = readout?.textContent?.match(/^(-?\d+(?:\.\d+)?)\s*dB$/);
      expect(dbMatch, `Expected numeric dB readout, got "${readout?.textContent}"`).not.toBeNull();
      const dbVal = Number(dbMatch![1]);
      expect(dbVal).toBeGreaterThanOrEqual(-7.0);
      expect(dbVal).toBeLessThanOrEqual(-5.0);

      // TM-014 (kills 11.7E:M06): unmount with pending rAF cancels it and unsubscribes PCM stream
      expect(rafQueue.size).toBeGreaterThan(0);
      cancelRafSpy.mockClear();
      unmountMulti();
      expect(cancelRafSpy).toHaveBeenCalledTimes(1);
      expect(rafQueue.size).toBe(0);
      expect(multiStream.unsubscribe).toHaveBeenCalledTimes(1);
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

    expect(screen.getByText('Post-DSP Level')).toBeInTheDocument();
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

  // --- Ola 3B: EM-070 (SignalOutputMeter drains backlog on trackPath change) ---
  it('[EM-070] drains residual pcmStream backlog on trackPath change in SignalOutputMeter', () => {
    const stale = new Float32Array(128).fill(0.9);
    let queued: {
      frames: number;
      planes: Float32Array[];
      dropped: number;
      hostTimeMs: number;
      segments: never[];
    } | null = {
      frames: 128,
      planes: [stale, stale],
      dropped: 0,
      hostTimeMs: 10,
      segments: [],
    };
    const drainStream: MockPcmStream = {
      subscriptionId: 'stream-drain',
      ready: Promise.resolve({ ok: true as const, subscriptionId: 'stream-drain' }),
      format: { sampleRate: 48000, channels: 2, capacityFrames: 16384, epoch: 1 },
      ended: false,
      onFormat: vi.fn(() => () => {}),
      onEnded: vi.fn(() => () => {}),
      read: vi.fn(() => {
        const out = queued;
        queued = null;
        return out;
      }),
      unsubscribe: vi.fn(),
    };
    fbMock.audio.subscribeStream.mockReturnValueOnce(drainStream);

    const { rerender, unmount } = render(
      <SignalOutputMeter trackPath="C:\\Music\\A.flac" sampleRate={48000} isPlaying={false} />,
    );
    expect(drainStream.read).not.toHaveBeenCalled();

    rerender(
      <SignalOutputMeter trackPath="C:\\Music\\B.flac" sampleRate={48000} isPlaying={false} />,
    );
    expect(drainStream.read).toHaveBeenCalled();

    // Changing only trackSubsong on a .cue track also drains backlog and resets meter state
    queued = { frames: 128, planes: [stale, stale], dropped: 0, hostTimeMs: 20, segments: [] };
    rerender(
      <SignalOutputMeter
        trackPath="C:\\Music\\Album.cue"
        trackSubsong={1}
        sampleRate={48000}
        isPlaying={false}
      />,
    );
    vi.mocked(drainStream.read).mockClear();
    queued = { frames: 128, planes: [stale, stale], dropped: 0, hostTimeMs: 30, segments: [] };
    rerender(
      <SignalOutputMeter
        trackPath="C:\\Music\\Album.cue"
        trackSubsong={2}
        sampleRate={48000}
        isPlaying={false}
      />,
    );
    expect(drainStream.read).toHaveBeenCalled();

    // Idempotency: path already ending with |subsong:2 ignores redundant trackSubsong={2}
    rerender(
      <SignalOutputMeter
        trackPath="C:\\Music\\Album.cue|subsong:2"
        trackSubsong={2}
        sampleRate={48000}
        isPlaying={false}
      />,
    );
    vi.mocked(drainStream.read).mockClear();
    rerender(
      <SignalOutputMeter
        trackPath="C:\\Music\\Album.cue|subsong:2"
        trackSubsong={2}
        sampleRate={48000}
        isPlaying={false}
      />,
    );
    expect(drainStream.read).not.toHaveBeenCalled();
    unmount();
  });

  // --- Ola 3B: EM-121(a) ---
  it('[EM-121] normalizes negative or non-finite devicePixelRatio in SignalOutputMeter', () => {
    const origDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: -1 });
    try {
      const { container, unmount } = render(
        <SignalOutputMeter
          trackPath="C:\\Music\\NegDpr.flac"
          sampleRate={48000}
          isPlaying={false}
        />,
      );
      const canvas = container.querySelector('canvas')!;
      expect(canvas.width).toBeGreaterThan(0);
      expect(canvas.height).toBeGreaterThan(0);
      unmount();
    } finally {
      if (origDpr) Object.defineProperty(window, 'devicePixelRatio', origDpr);
    }
  });

  // --- Ola 3B: EM-074 (LFE exclusion + dt-normalized ballistics) ---
  it('[EM-074] excludes LFE from L/R peak bars and normalizes ballistics by dt (clamped <= 0.1s)', async () => {
    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafQueue.delete(id);
    });
    const flushAt = (nowMs: number) => {
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of pending) cb(nowMs);
    };

    // 1) EM-074(a): 6ch LFE-only = 1.0 stays silent without .is-clip
    const zeros = new Float32Array(128);
    const lfeHot = new Float32Array(128).fill(1.0);
    const lfeStream: MockPcmStream = {
      subscriptionId: 'stream-lfe',
      ready: Promise.resolve({ ok: true as const, subscriptionId: 'stream-lfe' }),
      format: { sampleRate: 48000, channels: 6, capacityFrames: 16384, epoch: 1 },
      ended: false,
      onFormat: vi.fn(() => () => {}),
      onEnded: vi.fn(() => () => {}),
      read: vi.fn(() => ({
        frames: 128,
        planes: [zeros, zeros, zeros, lfeHot, zeros, zeros],
        dropped: 0,
        hostTimeMs: 100,
        segments: [],
      })),
      unsubscribe: vi.fn(),
    };
    fbMock.audio.subscribeStream.mockReturnValueOnce(lfeStream);
    const { container: lfeContainer, unmount: unmountLfe } = render(
      <SignalOutputMeter trackPath="C:\\Music\\LfeOnly.flac" sampleRate={48000} isPlaying={true} />,
    );
    await act(async () => {
      await lfeStream.ready;
    });
    act(() => {
      flushAt(100);
      flushAt(200);
    });
    const lfeReadout = lfeContainer.querySelector('.signal-meter-readout')!;
    expect(lfeReadout.textContent).toBe('−∞ dB');
    expect(lfeReadout.classList.contains('is-clip')).toBe(false);
    unmountLfe();

    // 2) EM-074(b): dt-normalized ballistics (60 Hz vs 120 Hz divergence <= 0.5 dB) + dt clamp <= 0.1 s
    const runDecay = async (stepsMs: number[]) => {
      let sendTone = true;
      const tone = new Float32Array(128).fill(1.0);
      const s: MockPcmStream = {
        subscriptionId: `stream-dt-${stepsMs.length}`,
        ready: Promise.resolve({
          ok: true as const,
          subscriptionId: `stream-dt-${stepsMs.length}`,
        }),
        format: { sampleRate: 48000, channels: 2, capacityFrames: 16384, epoch: 1 },
        ended: false,
        onFormat: vi.fn(() => () => {}),
        onEnded: vi.fn(() => () => {}),
        read: vi.fn(() =>
          sendTone
            ? {
                frames: 128,
                planes: [tone, tone],
                dropped: 0,
                hostTimeMs: 10,
                segments: [],
              }
            : null,
        ),
        unsubscribe: vi.fn(),
      };
      fbMock.audio.subscribeStream.mockReturnValueOnce(s);
      const { container, unmount } = render(
        <SignalOutputMeter trackPath="C:\\Music\\Dt.flac" sampleRate={48000} isPlaying={true} />,
      );
      await act(async () => {
        await s.ready;
      });
      act(() => {
        for (let i = 1; i <= 10; i++) flushAt(i * 16.6667);
      });
      sendTone = false;
      act(() => {
        for (const t of stepsMs) flushAt(t);
      });
      const text = container.querySelector('.signal-meter-readout')?.textContent ?? '';
      unmount();
      const m = text.match(/^(-?\d+(?:\.\d+)?)\s*dB$/);
      return m ? Number(m[1]) : -60;
    };

    const baseT = 10 * 16.6667;
    const steps60 = Array.from({ length: 6 }, (_, i) => baseT + (i + 1) * (100 / 6));
    const steps120 = Array.from({ length: 12 }, (_, i) => baseT + (i + 1) * (100 / 12));
    const db60 = await runDecay(steps60);
    const db120 = await runDecay(steps120);
    expect(Math.abs(db60 - db120)).toBeLessThanOrEqual(0.5);

    const dbClamped = await runDecay([baseT + 5000]);
    expect(dbClamped).toBeGreaterThan(-10);
  });

  // --- Ola 3B: EM-071, EM-072, EM-073, EM-121(b) in StudioAuditDossier ---
  const makeDossierReport = (overrides: Partial<HiResAuditReport> = {}): HiResAuditReport =>
    ({
      mode: 'full',
      sampleRate: 192000,
      channels: 2,
      durationSec: 180,
      nyquist: 96000,
      fftSize: 16384,
      codec: 'FLAC',
      ceilingHz: 48000,
      ultrasonicDb: -80,
      farUltrasonicDb: -95,
      midBandDb: -40,
      noiseFloorDb: -108,
      truePeakDb: -0.5,
      truePeakOversample: 2,
      integratedLufs: -14.0,
      loudnessRangeLu: 7.5,
      loudnessIsEstimated: false,
      loudnessLayoutAssumption: null,
      estimatedDr: 12,
      drExact: 12.1,
      drIsEstimated: false,
      analyzedSec: 180,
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
      verdictDetail: 'Clean',
      specCols: 10,
      specRows: 16,
      passageCount: 1,
      passages: [],
      specData: new Float32Array(160),
      peakEnvelopeDb: new Float32Array(16),
      avgEnvelopeDb: new Float32Array(16),
      fullPeakBinsDb: new Float32Array(4096),
      fullAvgBinsDb: new Float32Array(4096),
      tonalBands: [{ label: 'Mid', range: '250–2 kHz', db: -40, tiltDb: 0, norm: 0.5 }],
      ...overrides,
    }) as HiResAuditReport;

  const dossierBaseProps = () => ({
    track: makeTrack(),
    specSummary: 'FLAC · 24-bit/192 kHz',
    auditMode: 'full' as const,
    auditing: false,
    auditProgress: null,
    exportState: 'idle' as const,
    onRetryAudit: vi.fn(),
    onSwitchAuditMode: vi.fn(),
    onCancelAudit: vi.fn(),
    onReaudit: vi.fn(),
    onExportPng: vi.fn(),
  });

  it('[EM-071] sanitizes NaN and Infinity across all numeric fields in StudioAuditDossier', () => {
    const corruptReport = makeDossierReport({
      ceilingHz: Number.NaN,
      nyquist: 48000,
      estimatedDr: Number.NaN,
      drExact: Number.NaN,
      truePeakDb: Number.NaN,
      integratedLufs: Number.NaN,
      loudnessRangeLu: Number.NaN,
      ultrasonicDb: Number.POSITIVE_INFINITY,
      brickwallCutoffHz: Number.NaN,
      spuriousToneHz: Number.POSITIVE_INFINITY,
      tonalBands: [
        { label: 'Mid', range: '250–2 kHz', db: Number.NaN, tiltDb: Number.NaN, norm: 0.5 },
      ],
    });
    const { container } = render(
      <StudioAuditDossier {...dossierBaseProps()} auditError={null} auditReport={corruptReport} />,
    );
    expect(container.textContent).not.toContain('NaN');
    expect(container.textContent).not.toContain('Infinity');
    const allTitles = Array.from(container.querySelectorAll('[title]'))
      .map((el) => el.getAttribute('title') ?? '')
      .join('\n');
    expect(allTitles).not.toContain('NaN');
    expect(allTitles).not.toContain('Infinity');
  });

  it('[EM-072] aligns Ultrasonic band label with [22500, min(nyquist * 0.94, 30000)] in StudioAuditDossier', () => {
    const { rerender } = render(
      <StudioAuditDossier
        {...dossierBaseProps()}
        auditError={null}
        auditReport={makeDossierReport({ nyquist: 48000 })}
      />,
    );
    expect(screen.getByText('Ultrasonic (22.5–30k)')).toBeInTheDocument();
    rerender(
      <StudioAuditDossier
        {...dossierBaseProps()}
        auditError={null}
        auditReport={makeDossierReport({ nyquist: 30000, ceilingHz: 28000 })}
      />,
    );
    expect(screen.getByText('Ultrasonic (22.5–28.2k)')).toBeInTheDocument();
  });

  it('[EM-073] renders non-destructive auditError alert while preserving previous auditReport in StudioAuditDossier', () => {
    render(
      <StudioAuditDossier
        {...dossierBaseProps()}
        auditError="Re-audit failed: timeout"
        auditReport={makeDossierReport()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Re-audit failed: timeout');
    expect(screen.getByText('Ultrasonic Content Observed')).toBeInTheDocument();
  });

  it('[EM-121] discloses 48 kHz display cap in StudioAuditDossier spectral gauge when nyquist > 48000', () => {
    const { container } = render(
      <StudioAuditDossier
        {...dossierBaseProps()}
        auditError={null}
        auditReport={makeDossierReport({ nyquist: 96000, ceilingHz: 48000 })}
      />,
    );
    expect(container.textContent).toContain('48 kHz');
  });

  it('[TM-043] renders real PlaybackScrubber in PlayerBar and real NowPlayingBackdrop in NowPlayingView', () => {
    const player = makePlayer();
    const bar = render(
      <PlayerBar
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
        onToast={vi.fn()}
      />,
    );
    expect(bar.container.querySelector('[data-testid="mock-scrubber"]')).toBeNull();
    expect(bar.container.querySelector('[role="slider"]')).not.toBeNull();

    const np = render(
      <NowPlayingView
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
      />,
    );
    expect(np.container.querySelector('[data-testid="mock-backdrop"]')).toBeNull();
    expect(np.container.querySelector('.np-ambient-mesh')).not.toBeNull();
  });

  // --- Ola 8: TM-041 (kill 11.7E:M08, 11.7E:M09, 11.7E:M10) ---
  it('[TM-041 / kill 11.7E:M08] forwards PlaybackScrubber seeks inside PlayerBar to player.seekTo', () => {
    const player = makePlayer({ duration: 255, position: 15 });
    const { container } = render(
      <PlayerBar
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    const slider = container.querySelector<HTMLDivElement>(
      '[role="slider"][aria-label="Playback position"]',
    );
    expect(slider).not.toBeNull();

    vi.spyOn(slider!, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 20,
      right: 200,
      bottom: 20,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.pointerDown(slider!, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(slider!, { button: 0, clientX: 100, pointerId: 1 });
    expect(player.seekTo).toHaveBeenCalledWith(127.5);
  });

  it('[TM-041 / kill 11.7E:M09] mounts NowPlayingSidePanel on Toggle Lyrics and Toggle Playing Next clicks', async () => {
    const user = userEvent.setup();
    const player = makePlayer();
    const { container } = render(
      <NowPlayingView
        player={player}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
      />,
    );

    const lyricsBtn = screen.getByRole('button', { name: 'Toggle Lyrics' });
    const queueBtn = screen.getByRole('button', { name: 'Toggle Playing Next' });

    await user.click(lyricsBtn);
    expect(lyricsBtn).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelector('.np-side-panel')).not.toBeNull();

    await user.click(queueBtn);
    expect(queueBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Current Playlist \(/i)).toBeInTheDocument();
  });

  it('[TM-041 / kill 11.7E:M10] invokes onSelectAlbum when clicking an album card in LibraryView', async () => {
    const user = userEvent.setup();
    const album = makeAlbum();
    const onSelectAlbum = vi.fn();

    const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 800,
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => 800,
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 1000,
      height: 800,
      right: 1000,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      const { container } = render(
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
          onSelectAlbum={onSelectAlbum}
          onReloadLibrary={vi.fn()}
        />,
      );

      const card = container.querySelector<HTMLElement>('.album-card');
      expect(card).not.toBeNull();
      await user.click(card!);
      expect(onSelectAlbum).toHaveBeenCalledTimes(1);
      expect(onSelectAlbum).toHaveBeenCalledWith(album);
    } finally {
      if (origClientHeight) {
        Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
      } else {
        delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      }
      if (origOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
      } else {
        delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
      }
    }
  });

  describe('Ola 1C visual polish regressions', () => {
    it('renders Lossless / Hi-Res badge as a static non-interactive element in NowPlayingView without calling onToggleAudioConsole', async () => {
      const user = userEvent.setup();
      const onToggleAudioConsole = vi.fn();
      const player = makePlayer({
        track: makeTrack({ sampleRate: 96000, codec: 'FLAC' }),
        tech: {
          codec: 'FLAC',
          bitDepth: 24,
          sampleRate: 96000,
          bitrate: 2800,
          channels: 2,
          encoding: 'lossless',
          profile: '',
        },
      });

      const { container } = render(
        <NowPlayingView
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={onToggleAudioConsole}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />,
      );

      const badge = container.querySelector<HTMLElement>('.np-lossless-inline');
      expect(badge).not.toBeNull();
      expect(badge!.tagName).not.toBe('BUTTON');
      expect(badge!.getAttribute('role')).not.toBe('button');
      expect(badge!.getAttribute('tabindex')).toBeNull();
      expect(badge!.textContent).toContain('Hi-Res Lossless');
      expect(badge!.textContent).toContain('24-bit/96 kHz');
      expect(container.querySelector('.np-signal-trigger')).toBeNull();

      await user.click(badge!);
      expect(onToggleAudioConsole).not.toHaveBeenCalled();
    });

    it('renders Explicit badge inline inside h1.np-title in NowPlayingView', async () => {
      const track = makeTrack({
        title: 'An Extraordinarily Long Track Title That Wraps Across Two Lines',
      });
      fbMock.titleformat.eval.mockResolvedValue({
        success: true,
        result: '1',
      });

      const { container } = render(
        <NowPlayingView
          player={makePlayer({ track })}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(container.querySelector('.explicit-badge.np-explicit')).not.toBeNull();
      });

      const titleHeading = container.querySelector('h1.np-title');
      expect(titleHeading).not.toBeNull();
      const explicitBadge = titleHeading!.querySelector('.explicit-badge.np-explicit');
      expect(explicitBadge).not.toBeNull();
      expect(explicitBadge!.textContent).toBe('E');
    });

    it('renders ambient backdrop image when coverUrl is present and omits .np-cover-glow', async () => {
      const player = makePlayer();
      player.coverUrl =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

      const { container } = render(
        <NowPlayingView
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(container.querySelector('img.np-art-backdrop.is-curr')).not.toBeNull();
      });
      expect(container.querySelector('.np-cover-glow')).toBeNull();
    });

    it('omits .sidebar-playing-dot from Now Playing, artist, and album rows in Sidebar and defaults App sidebarMode to albums', () => {
      const album = makeAlbum();
      const origClientHeight = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        'clientHeight',
      );
      const origOffsetHeight = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        'offsetHeight',
      );
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get: () => 600,
      });
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
        configurable: true,
        get: () => 600,
      });

      try {
        const inputRef = { current: null };
        const baseProps = {
          isOpen: true,
          activeTab: 'library' as ViewTab,
          onTabChange: vi.fn(),
          onToggleSidebar: vi.fn(),
          onModeChange: vi.fn(),
          rawAlbums: [album],
          albums: [album],
          selectedAlbumId: null,
          activeFilter: null,
          playingAlbumKey: album.id,
          playingArtistKey: album.artist.toLowerCase(),
          isPlayingNow: true,
          cacheVersion: 0,
          searchQuery: '',
          onSearchChange: vi.fn(),
          searchInputRef: inputRef,
          searchOpenRequest: false,
          onConsumeSearchOpenRequest: vi.fn(),
          onSelectAll: vi.fn(),
          onSelectAlbum: vi.fn(),
          onSelectFilter: vi.fn(),
        };

        const { container, rerender } = render(<Sidebar {...baseProps} mode="albums" />);
        expect(container.querySelector('.sidebar-cat-label')?.textContent).toBe('Albums');
        expect(container.querySelector('.sidebar-playing-dot')).toBeNull();

        rerender(<Sidebar {...baseProps} mode="artists" />);
        expect(container.querySelector('.sidebar-playing-dot')).toBeNull();
        expect(
          container.querySelector('.sidebar-item.is-artist-row .sidebar-item-count'),
        ).not.toBeNull();

        const appSource = readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');
        expect(appSource).toMatch(
          /usePersistedState<SidebarMode>\(\s*'atelier\.sidebarMode',\s*'albums',/,
        );
      } finally {
        if (origClientHeight) {
          Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
        } else {
          delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
        }
        if (origOffsetHeight) {
          Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
        } else {
          delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
        }
      }
    });
  });

  describe('Bloque 10 tactile spring choreography & active controls', () => {
    it('stays silent on initial mount for both NowPlayingView and PlayerBar transport controls', () => {
      const player = makePlayer({ state: 'playing', order: 'shuffle-tracks' });

      const { container: npContainer, unmount } = render(
        <NowPlayingView
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />,
      );

      expect(npContainer.querySelector('.pb-ctl-play-glyph.is-animating')).toBeNull();
      expect(npContainer.querySelector('.pb-ctl-glyph.is-kicking')).toBeNull();
      expect(npContainer.querySelector('.pb-ctl-aux-glyph.is-popping')).toBeNull();
      unmount();

      const { container: pbContainer } = render(
        <PlayerBar
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );

      expect(pbContainer.querySelector('.pb-ctl-play-glyph.is-animating')).toBeNull();
      expect(pbContainer.querySelector('.pb-ctl-glyph.is-kicking')).toBeNull();
      expect(pbContainer.querySelector('.pb-ctl-aux-glyph.is-popping')).toBeNull();
    });

    it('re-triggers one-shot inner <span aria-hidden="true"> wrappers on rapid transport actions without unmounting buttons or losing focus', async () => {
      const user = userEvent.setup();

      function TransportHarness() {
        const [playState, setPlayState] = useState<PlaybackSnapshot['state']>('paused');
        const [order, setOrder] = useState<PlaybackSnapshot['order']>('default');

        const base = makePlayer({ state: playState, order });
        const player: PlaybackHookResult = {
          ...base,
          togglePlayPause: vi.fn(async () => {
            setPlayState((s) => (s === 'playing' ? 'paused' : 'playing'));
          }),
          toggleShuffle: vi.fn(async () => {
            setOrder((o) => (o.startsWith('shuffle') ? 'default' : 'shuffle-tracks'));
          }),
          cycleRepeat: vi.fn(async () => {
            setOrder((o) =>
              o === 'repeat-playlist'
                ? 'repeat-track'
                : o === 'repeat-track'
                  ? 'default'
                  : 'repeat-playlist',
            );
          }),
        };

        return (
          <NowPlayingView
            player={player}
            cacheVersion={0}
            audioConsoleOpen={false}
            onToggleAudioConsole={vi.fn()}
            outputPopoverRequest={null}
            onConsumeOutputPopoverRequest={vi.fn()}
          />
        );
      }

      render(<TransportHarness />);

      // Play/Pause via keyboard Space + rapid re-toggle
      const playBtn = screen.getByRole('button', { name: 'Play' });
      playBtn.focus();
      const initialPlayWrapper = playBtn.querySelector('.pb-ctl-play-glyph');
      expect(initialPlayWrapper).not.toBeNull();
      expect(initialPlayWrapper).toHaveAttribute('aria-hidden', 'true');
      expect(initialPlayWrapper).not.toHaveClass('is-animating');

      await user.keyboard(' ');
      const firstPlayWrapper = playBtn.querySelector('.pb-ctl-play-glyph');
      expect(firstPlayWrapper).toHaveClass('is-animating');
      expect(firstPlayWrapper).not.toBe(initialPlayWrapper);
      expect(document.activeElement).toBe(playBtn);
      expect(playBtn).toHaveAttribute('aria-label', 'Pause');

      await user.keyboard('{Enter}');
      const secondPlayWrapper = playBtn.querySelector('.pb-ctl-play-glyph');
      expect(secondPlayWrapper).toHaveClass('is-animating');
      expect(secondPlayWrapper).not.toBe(firstPlayWrapper);
      expect(document.activeElement).toBe(playBtn);
      expect(playBtn).toHaveAttribute('aria-label', 'Play');

      // Previous rapid consecutive activations preserve button identity & focus
      const prevBtn = screen.getByRole('button', { name: 'Previous track' });
      prevBtn.focus();
      const prevW0 = prevBtn.querySelector('.pb-ctl-glyph');
      expect(prevW0).not.toHaveClass('is-kicking');
      await user.keyboard('{Enter}');
      const prevW1 = prevBtn.querySelector('.pb-ctl-glyph');
      expect(prevW1).toHaveClass('is-kicking');
      expect(prevW1).not.toBe(prevW0);
      expect(document.activeElement).toBe(prevBtn);
      await user.click(prevBtn);
      const prevW2 = prevBtn.querySelector('.pb-ctl-glyph');
      expect(prevW2).toHaveClass('is-kicking');
      expect(prevW2).not.toBe(prevW1);
      expect(document.activeElement).toBe(prevBtn);

      // Next rapid consecutive activations preserve button identity & focus
      const nextBtn = screen.getByRole('button', { name: 'Next track' });
      nextBtn.focus();
      const nextW0 = nextBtn.querySelector('.pb-ctl-glyph');
      expect(nextW0).not.toHaveClass('is-kicking');
      await user.keyboard(' ');
      const nextW1 = nextBtn.querySelector('.pb-ctl-glyph');
      expect(nextW1).toHaveClass('is-kicking');
      expect(nextW1).not.toBe(nextW0);
      expect(document.activeElement).toBe(nextBtn);
      await user.click(nextBtn);
      const nextW2 = nextBtn.querySelector('.pb-ctl-glyph');
      expect(nextW2).toHaveClass('is-kicking');
      expect(nextW2).not.toBe(nextW1);
      expect(document.activeElement).toBe(nextBtn);

      // Shuffle toggle
      const shuffleBtn = screen.getByRole('button', { name: 'Shuffle' });
      shuffleBtn.focus();
      const shufW0 = shuffleBtn.querySelector('.pb-ctl-aux-glyph');
      expect(shufW0).not.toHaveClass('is-popping');
      await user.keyboard('{Enter}');
      const shufW1 = shuffleBtn.querySelector('.pb-ctl-aux-glyph');
      expect(shufW1).toHaveClass('is-popping');
      expect(shufW1).not.toBe(shufW0);
      expect(shuffleBtn).toHaveClass('is-active');
      expect(document.activeElement).toBe(shuffleBtn);

      // Repeat cycle: Off -> Playlist -> Track -> Off
      const repeatBtn = screen.getByRole('button', { name: 'Repeat' });
      repeatBtn.focus();
      const repW0 = repeatBtn.querySelector('.pb-ctl-aux-glyph');
      expect(repW0).not.toHaveClass('is-popping');
      await user.keyboard('{Enter}');
      const repW1 = repeatBtn.querySelector('.pb-ctl-aux-glyph');
      expect(repW1).toHaveClass('is-popping');
      expect(repW1).not.toBe(repW0);
      expect(repeatBtn).toHaveAttribute('title', 'Repeat: Playlist');
      expect(document.activeElement).toBe(repeatBtn);

      await user.keyboard('{Enter}');
      const repW2 = repeatBtn.querySelector('.pb-ctl-aux-glyph');
      expect(repW2).toHaveClass('is-popping');
      expect(repW2).not.toBe(repW1);
      expect(repeatBtn).toHaveAttribute('title', 'Repeat: Track');
      expect(document.activeElement).toBe(repeatBtn);

      await user.keyboard('{Enter}');
      const repW3 = repeatBtn.querySelector('.pb-ctl-aux-glyph');
      expect(repW3).toHaveClass('is-popping');
      expect(repW3).not.toBe(repW2);
      expect(repeatBtn).toHaveAttribute('title', 'Repeat: Off');
      expect(document.activeElement).toBe(repeatBtn);
    });

    it('keeps a single exclusive indicator dot on Audio Output trigger when open and enforces zero spin & reduced-motion CSS contracts', async () => {
      const user = userEvent.setup();
      const baseOutput = makeOutputState({
        currentOutputModule: 'WASAPI (exclusive)',
        currentOutputName: 'WASAPI (exclusive)',
        currentDeviceName: 'Topping E30 II',
        devices: [
          {
            id: 'wasapi-exc:dac',
            outputId: 'wasapi-exc',
            deviceId: 'dac',
            name: 'WASAPI (exclusive) : Topping E30 II',
            isCurrent: true,
          },
        ],
      });
      const player: PlaybackHookResult = {
        ...makePlayer(),
        outputState: baseOutput,
      };

      const { unmount } = render(
        <NowPlayingView
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />,
      );
      const npOutputBtn = screen.getByRole('button', { name: 'Audio Output Device' });
      await user.click(npOutputBtn);
      expect(npOutputBtn).toHaveClass('is-exclusive', 'is-active');
      expect(npOutputBtn.querySelectorAll('.exclusive-dot')).toHaveLength(1);
      unmount();

      render(
        <PlayerBar
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );
      const pbOutputBtn = screen.getByRole('button', { name: 'Audio Output Device' });
      await user.click(pbOutputBtn);
      expect(pbOutputBtn).toHaveClass('is-exclusive', 'is-open');
      expect(pbOutputBtn.querySelectorAll('.exclusive-dot')).toHaveLength(1);

      const baseCss = readFileSync(path.resolve(__dirname, '../styles/base.css'), 'utf8');
      const nowPlayingCss = readFileSync(
        path.resolve(__dirname, '../styles/now-playing.css'),
        'utf8',
      );
      const playerbarCss = readFileSync(path.resolve(__dirname, '../styles/playerbar.css'), 'utf8');
      const desktopExtCss = readFileSync(
        path.resolve(__dirname, '../styles/desktop-extensions.css'),
        'utf8',
      );

      // Zero rotate() in Play/Pause morph or spring keyframes
      const playMorphSlice = baseCss.slice(baseCss.indexOf('@keyframes pbPlaySpringScale'));
      expect(playMorphSlice.slice(0, playMorphSlice.indexOf('@media'))).not.toMatch(/rotate\(/);
      expect(baseCss).toContain('--ease-spring:');

      // Exclusive dot suppression prevents duplicate active dots when open
      expect(nowPlayingCss).toMatch(/\.np-util-btn\.is-exclusive::after\s*\{\s*content:\s*none;/);
      expect(playerbarCss).toMatch(/\.pb-output-btn\.is-exclusive::after\s*\{\s*content:\s*none;/);

      // Resting volume rail contrast >= 3:1 over obsidian surface
      expect(playerbarCss).toContain(
        'background: color-mix(in srgb, var(--text-primary) 38%, transparent);',
      );

      // Reduced motion coverage across all touched stylesheets
      for (const sheet of [baseCss, nowPlayingCss, playerbarCss, desktopExtCss]) {
        expect(sheet).toContain('@media (prefers-reduced-motion: reduce)');
      }
      expect(baseCss).toContain('.pb-ctl-play-glyph.is-animating');
      expect(nowPlayingCss).toContain('.np-util-btn::after');
      expect(playerbarCss).toContain('.queue-popover');
      expect(desktopExtCss).toContain('.np-vol-popover');
    });
  });

  describe('Bloque 12 Now Playing Audio Console auto-close & Audio Output downward positioning', () => {
    it('auto-closes Audio Console when opening Now Playing from PlayerBar cover, Sidebar, or key 3, keeps it closed on exit, and keeps Now Playing audio badge non-interactive', async () => {
      const user = userEvent.setup();
      const track = makeTrack();
      fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
      fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track });
      fbMock.player.getPosition.mockResolvedValue({ success: true, position: 15, duration: 255 });
      fbMock.config.getOutputDevices.mockResolvedValue({
        success: true,
        devices: [
          {
            id: 'wasapi:dac',
            outputId: 'wasapi',
            deviceId: 'dac',
            name: 'Topping E30 II',
            isCurrent: true,
          },
        ],
      });

      const { container } = render(<App />);

      const consoleTrigger = await screen.findByRole('button', { name: 'Audio Console' });

      // 1) Open Audio Console, then enter Now Playing via PlayerBar cover click -> Audio Console closes immediately
      await user.click(consoleTrigger);
      await waitFor(() => {
        expect(container.querySelector('.audio-console')).not.toBeNull();
      });

      await user.click(screen.getByRole('button', { name: 'Open Now Playing view' }));
      await waitFor(() => {
        expect(container.querySelector('.now-playing-stage')).not.toBeNull();
      });
      expect(container.querySelector('.audio-console')).toBeNull();

      // Verify Lossless badge inside Now Playing is static (not an Audio Console trigger)
      const losslessBadge = container.querySelector('.np-lossless-inline');
      expect(losslessBadge).not.toBeNull();
      expect(losslessBadge!.tagName).toBe('SPAN');
      await user.click(losslessBadge!);
      expect(container.querySelector('.audio-console')).toBeNull();

      // Verify Output Preferences inside Now Playing's OutputDevicePopover opens native preferences (never Audio Console)
      await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
      await user.click(await screen.findByRole('button', { name: /Output Preferences/i }));
      expect(fbMock.misc.showPreferences).toHaveBeenCalledTimes(1);
      expect(container.querySelector('.audio-console')).toBeNull();

      // Exit Now Playing via Escape -> Audio Console MUST remain closed (never unexpectedly reopens)
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(container.querySelector('.player-bar')).not.toBeNull();
      });
      expect(container.querySelector('.audio-console')).toBeNull();

      // 2) Standalone Now Playing button is removed from Sidebar; Now Playing remains accessible from PlayerBar cover and key 3
      expect(container.querySelector('.sidebar .sidebar-nav-list')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Now Playing' })).toBeNull();

      // Reopen Audio Console, then enter Now Playing via PlayerBar cover again and exit via Back to Library button
      await user.click(screen.getByRole('button', { name: 'Audio Console' }));
      await waitFor(() => {
        expect(container.querySelector('.audio-console')).not.toBeNull();
      });

      await user.click(screen.getByRole('button', { name: 'Open Now Playing view' }));
      await waitFor(() => {
        expect(container.querySelector('.now-playing-stage')).not.toBeNull();
      });
      expect(container.querySelector('.audio-console')).toBeNull();

      // Exit via Back to Library button -> Audio Console remains closed
      await user.click(screen.getByRole('button', { name: 'Back to Library' }));
      await waitFor(() => {
        expect(container.querySelector('.player-bar')).not.toBeNull();
      });
      expect(container.querySelector('.audio-console')).toBeNull();

      // 3) Reopen Audio Console, then enter Now Playing via global keyboard shortcut '3' -> Audio Console closes immediately
      await user.click(screen.getByRole('button', { name: 'Audio Console' }));
      await waitFor(() => {
        expect(container.querySelector('.audio-console')).not.toBeNull();
      });

      fireEvent.keyDown(window, { key: '3' });
      await waitFor(() => {
        expect(container.querySelector('.now-playing-stage')).not.toBeNull();
      });
      expect(container.querySelector('.audio-console')).toBeNull();

      // Exit via key '1' -> Audio Console stays closed
      fireEvent.keyDown(window, { key: '1' });
      await waitFor(() => {
        expect(container.querySelector('.player-bar')).not.toBeNull();
      });
      expect(container.querySelector('.audio-console')).toBeNull();
    });

    it('enforces downward Audio Output popover anchor, proportional windowed CSS scale, upward fallback inversion, flex-shrink: 0 chrome, clean cascade without !important, and reduced-motion CSS in now-playing.css', () => {
      const nowPlayingCss = readFileSync(
        path.resolve(__dirname, '../styles/now-playing.css'),
        'utf8',
      );
      const playerbarCss = readFileSync(path.resolve(__dirname, '../styles/playerbar.css'), 'utf8');

      expect(nowPlayingCss).toMatch(
        /\.audio-output-popover\.np-output-popover\s*\{[^}]*--np-out-gap:\s*10px;[^}]*width:\s*var\(--np-out-width\);[^}]*top:\s*calc\(100%\s*\+\s*var\(--np-out-gap\)\);[^}]*bottom:\s*auto;[^}]*left:\s*calc\(50%\s*-\s*var\(--np-out-width\)\s*\/\s*2\s*\+\s*var\(--np-output-shift-x\)\);[^}]*transform-origin:\s*top center;/s,
      );
      expect(nowPlayingCss).toMatch(
        /\.audio-output-popover\.np-output-popover\.is-flipped-up\s*\{[^}]*--pop-enter-y:\s*6px;[^}]*top:\s*auto;[^}]*bottom:\s*calc\(100%\s*\+\s*var\(--np-out-gap\)\);[^}]*transform-origin:\s*bottom center;/s,
      );
      expect(nowPlayingCss).toMatch(
        /\.audio-output-popover\.np-output-popover\s+\.audio-output-header[\s\S]*?\.audio-output-popover\.np-output-popover\s+\.output-popover-footer\s*\{[^}]*flex-shrink:\s*0;/s,
      );
      expect(nowPlayingCss).toMatch(
        /\.audio-output-popover\.np-output-popover\s+\.audio-output-device-list\s*\{[^}]*min-height:\s*0;[^}]*max-height:\s*var\(--np-out-list-max-h\);/s,
      );
      expect(nowPlayingCss).toMatch(
        /@media \(max-height:\s*900px\),\s*\(max-width:\s*1180px\)\s*\{\s*\.audio-output-popover\.np-output-popover\s*\{[^}]*--np-out-width:\s*min\(clamp\(/s,
      );
      expect(nowPlayingCss).toMatch(
        /@media \(max-height:\s*720px\),\s*\(max-width:\s*820px\)\s*\{\s*\.audio-output-popover\.np-output-popover\s*\{[^}]*--np-out-width:\s*min\(clamp\(/s,
      );
      expect(nowPlayingCss).toMatch(
        /@media \(max-width:\s*520px\)\s*\{\s*\.audio-output-popover\.np-output-popover\s*\{[^}]*width:\s*min\(var\(--np-out-width\),\s*calc\(100vw - 20px\)\);/s,
      );

      // Local proportional variables must be consumed explicitly in scoped descendant selectors
      for (const selectorPattern of [
        /\.audio-output-popover\.np-output-popover\s+\.audio-output-header\s*\{[^}]*var\(--np-out-header-pad\)/s,
        /\.audio-output-popover\.np-output-popover\s+\.output-mode-tabs\s*\{[^}]*var\(--np-out-tabs-pad\)/s,
        /\.audio-output-popover\.np-output-popover\s+\.output-mode-tab\s*\{[^}]*var\(--np-out-tab-h\)/s,
        /\.audio-output-popover\.np-output-popover\s+\.output-mode-note\s*\{[^}]*var\(--np-out-note-size\)/s,
        /\.audio-output-popover\.np-output-popover\s+\.output-device-row\s*\{[^}]*var\(--np-out-row-pad\)/s,
        /\.audio-output-popover\.np-output-popover\s+\.output-device-icon\s*\{[^}]*var\(--np-out-icon-box\)/s,
        /\.audio-output-popover\.np-output-popover\s+\.output-device-primary\s*\{[^}]*var\(--np-out-primary-size\)/s,
        /\.audio-output-popover\.np-output-popover\s+\.output-device-secondary\s*\{[^}]*var\(--np-out-secondary-size\)/s,
        /\.audio-output-popover\.np-output-popover\s+\.output-prefs-link\s*\{[^}]*var\(--np-out-prefs-h\)/s,
      ]) {
        expect(nowPlayingCss).toMatch(selectorPattern);
      }

      // Clean cascade & crispness invariants on the Now Playing Audio Output slice
      const popoverSliceStart = nowPlayingCss.indexOf('.audio-output-popover.np-output-popover {');
      const popoverSliceEnd = nowPlayingCss.indexOf('.np-meta.empty {');
      const popoverSlice = nowPlayingCss.slice(popoverSliceStart, popoverSliceEnd);
      expect(popoverSlice).not.toContain('!important');
      expect(popoverSlice).not.toContain('output-popover-title');
      expect(popoverSlice).not.toContain('--np-out-title-size');
      expect(popoverSlice).not.toContain('--np-out-tabs-margin');
      expect(popoverSlice).not.toMatch(/\bzoom\s*:/);
      expect(popoverSlice).not.toMatch(/transform\s*:\s*scale\(/);

      // PlayerBar stylesheet remains untouched and decoupled from Now Playing scaling tokens
      expect(playerbarCss).not.toContain('--np-out-');
      expect(playerbarCss).not.toContain('.audio-output-header .output-popover-title');
      expect(playerbarCss).toMatch(
        /\.audio-output-header\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*center;/s,
      );
      expect(playerbarCss).toMatch(
        /\.output-mode-tabs\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-width:\s*0;[^}]*display:\s*flex;/s,
      );
      expect(playerbarCss).toMatch(
        /\.output-mode-tab\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-width:\s*0;[^}]*white-space:\s*nowrap;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;/s,
      );
      expect(playerbarCss).toMatch(
        /\.audio-output-popover\s+\.output-refresh-btn\s*\{[^}]*flex-shrink:\s*0;/s,
      );

      expect(nowPlayingCss).toMatch(
        /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.audio-output-popover\.np-output-popover\s*\{[^}]*animation:\s*none;/s,
      );
    });
  });

  describe('Bloque 13 transparent Sidebar, top search & integrated Playlists dropdown', () => {
    const makePlaylist = (
      index: number,
      guid: string,
      name: string,
      trackCount: number,
      isActive = false,
    ): PlaylistInfo => ({
      index,
      guid,
      name,
      trackCount,
      isActive,
      isPlaying: false,
      isLocked: false,
      isAutoplaylist: false,
    });

    const withVirtualViewport = (fn: () => Promise<void> | void) => async () => {
      const origClientHeight = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        'clientHeight',
      );
      const origOffsetHeight = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        'offsetHeight',
      );
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get: () => 600,
      });
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
        configurable: true,
        get: () => 600,
      });
      try {
        await fn();
      } finally {
        if (origClientHeight) {
          Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
        } else {
          delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
        }
        if (origOffsetHeight) {
          Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
        } else {
          delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
        }
      }
    };

    it(
      'removes standalone Now Playing / Playlists buttons and duplicate search toggle, and enforces exact vertical DOM order: top-bar -> search -> dropdown -> list',
      withVirtualViewport(() => {
        const album = makeAlbum();
        const pl = makePlaylist(0, 'pl-1', 'Late Night Jazz', 12, true);
        const inputRef = { current: null };

        const { container } = render(
          <Sidebar
            isOpen
            activeTab="library"
            onTabChange={vi.fn()}
            onToggleSidebar={vi.fn()}
            mode="albums"
            onModeChange={vi.fn()}
            rawAlbums={[album]}
            albums={[album]}
            playlists={[pl]}
            selectedPlaylistKey="pl-1"
            onSelectPlaylist={vi.fn()}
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
            onSelectFilter={vi.fn()}
          />,
        );

        const sidebar = container.querySelector('aside.sidebar');
        expect(sidebar).not.toBeNull();
        expect(container.querySelector('.sidebar-primary-section')).toBeNull();
        expect(container.querySelector('.sidebar-nav-list')).toBeNull();
        expect(container.querySelector('.sidebar-search-toggle')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Now Playing' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Playlists' })).toBeNull();

        const directChildren = Array.from(sidebar!.children).map((el) => el.className);
        expect(directChildren).toEqual([
          'sidebar-top-bar',
          'sidebar-search-wrap',
          'sidebar-cat-bar',
          'sidebar-list',
        ]);
      }),
    );

    it(
      'integrates Playlists inside the dropdown, synchronizes bidirectionally with PlaylistsView, renders only playlists under Playlists, filters coherently, and returns cleanly to Library on Albums',
      withVirtualViewport(async () => {
        const user = userEvent.setup();
        const albumA = makeTrack({
          path: 'C:\\Music\\Radiohead\\In Rainbows\\01.flac',
          handle: 'C:\\Music\\Radiohead\\In Rainbows\\01.flac',
          absolutePath: 'C:\\Music\\Radiohead\\In Rainbows\\01.flac',
          title: '15 Step',
          artist: 'Radiohead',
          album: 'In Rainbows',
        });
        const albumB = makeTrack({
          path: 'C:\\Music\\Miles\\Kind of Blue\\01.flac',
          handle: 'C:\\Music\\Miles\\Kind of Blue\\01.flac',
          absolutePath: 'C:\\Music\\Miles\\Kind of Blue\\01.flac',
          title: 'So What',
          artist: 'Miles Davis',
          album: 'Kind of Blue',
        });
        const plA = makePlaylist(0, 'pl-a', 'Late Night Jazz', 1, true);
        const plB = makePlaylist(1, 'pl-b', 'Acoustic Reference', 1, false);
        let activeGuid = 'pl-a';

        fbMock.library.getStatus.mockResolvedValue({
          success: true,
          enabled: true,
          count: 2,
        });
        fbMock.library.getAll.mockResolvedValue({
          success: true,
          tracks: [
            { ...albumA, index: 0 },
            { ...albumB, index: 1 },
          ],
        });
        fbMock.library.getTracks.mockResolvedValue({
          success: true,
          tracks: [albumA, albumB],
        });
        fbMock.playlist.getAll.mockImplementation(async () => ({
          success: true,
          playlists: [
            { ...plA, isActive: activeGuid === 'pl-a' },
            { ...plB, isActive: activeGuid === 'pl-b' },
          ],
        }));
        fbMock.playlist.setActive.mockImplementation(async (target: string | number) => {
          activeGuid = target === 'pl-b' || target === 1 ? 'pl-b' : 'pl-a';
          return { success: true };
        });
        fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 1 });
        fbMock.playlist.getTracks.mockImplementation(async (target: string | number) => ({
          success: true,
          tracks: [
            target === 'pl-b' || target === 1
              ? { ...albumA, index: 0, title: 'Acoustic Study' }
              : { ...albumB, index: 0, title: 'Midnight Trumpet' },
          ],
        }));

        const { container } = render(<App />);

        // Wait for library + playlists to load in Albums mode
        await waitFor(() => {
          expect(container.querySelector('.sidebar-cat-label')?.textContent).toBe('Albums');
          expect(container.querySelector('.sidebar-cat-count')?.textContent).toBe('2');
        });

        // Search coherently filters albums in Albums mode
        const searchInput = screen.getByRole('textbox', { name: 'Search library' });
        await user.type(searchInput, 'Kind');
        await waitFor(() => {
          const titles = Array.from(
            container.querySelectorAll('.sidebar-list .sidebar-item-title'),
          ).map((el) => el.textContent);
          expect(titles).toEqual(['Kind of Blue']);
        });
        await user.click(screen.getByRole('button', { name: 'Clear search' }));
        expect(searchInput).toHaveValue('');
        expect(document.activeElement).toBe(searchInput);

        // Open dropdown via click and verify Playlists option with real count
        const trigger = container.querySelector<HTMLButtonElement>('.sidebar-cat-trigger')!;
        await user.click(trigger);
        const playlistsOption = screen.getByRole('option', { name: /Playlists/i });
        expect(playlistsOption).toHaveTextContent('2');

        // Select Playlists -> dropdown shows Playlists 2, list below renders ONLY real playlists (never albums)
        await user.click(playlistsOption);
        await waitFor(() => {
          expect(container.querySelector('.sidebar-cat-label')?.textContent).toBe('Playlists');
          expect(container.querySelector('.sidebar-cat-count')?.textContent).toBe('2');
          expect(container.querySelector('.playlists-stage')).not.toBeNull();
        });

        const sidebarTitlesUnderPlaylists = Array.from(
          container.querySelectorAll('.sidebar-list .sidebar-item-title'),
        ).map((el) => el.textContent);
        expect(sidebarTitlesUnderPlaylists).toEqual(['Late Night Jazz', 'Acoustic Reference']);
        expect(sidebarTitlesUnderPlaylists).not.toContain('In Rainbows');
        expect(sidebarTitlesUnderPlaylists).not.toContain('Kind of Blue');

        // Click second playlist in Sidebar -> activates it and syncs PlaylistsView
        const acousticRow = Array.from(
          container.querySelectorAll<HTMLElement>('.sidebar-list .sidebar-item.is-playlist-row'),
        ).find((el) => el.textContent?.includes('Acoustic Reference'))!;
        await user.click(acousticRow);
        await waitFor(() => {
          expect(fbMock.playlist.setActive).toHaveBeenCalledWith('pl-b');
          expect(container.querySelector('.pl-hero-title')?.textContent).toBe('Acoustic Reference');
        });
        expect(acousticRow).toHaveClass('is-selected');

        // External activation from PlaylistsView syncs back to Sidebar
        activeGuid = 'pl-a';
        act(() => {
          fbMock.emit('playlist:activated', { index: 0, guid: 'pl-a' });
        });
        await waitFor(() => {
          const jazzRow = Array.from(
            container.querySelectorAll<HTMLElement>('.sidebar-list .sidebar-item.is-playlist-row'),
          ).find((el) => el.textContent?.includes('Late Night Jazz'));
          expect(jazzRow).toHaveClass('is-selected');
        });

        // Search coherently filters playlists when Playlists mode is active
        const plSearch = screen.getByRole('textbox', { name: 'Search playlists' });
        await user.type(plSearch, 'Acoustic');
        await waitFor(() => {
          const filtered = Array.from(
            container.querySelectorAll('.sidebar-list .sidebar-item-title'),
          ).map((el) => el.textContent);
          expect(filtered).toEqual(['Acoustic Reference']);
        });
        fireEvent.keyDown(plSearch, { key: 'Escape' });
        expect(plSearch).toHaveValue('');

        // Return to Albums via dropdown -> switches back cleanly to Library showing albums
        await user.click(container.querySelector<HTMLButtonElement>('.sidebar-cat-trigger')!);
        await user.click(screen.getByRole('option', { name: /Albums/i }));
        await waitFor(() => {
          expect(container.querySelector('.sidebar-cat-label')?.textContent).toBe('Albums');
          expect(container.querySelector('.stage-pane.is-visible .library-stage')).not.toBeNull();
        });
        const returnedAlbums = Array.from(
          container.querySelectorAll('.sidebar-list .sidebar-item-title'),
        ).map((el) => el.textContent);
        expect(returnedAlbums).toContain('In Rainbows');
        expect(returnedAlbums).toContain('Kind of Blue');
        expect(returnedAlbums).not.toContain('Late Night Jazz');
      }),
    );

    it(
      'initializes dropdown to Playlists with real playlists list when Startup View is Playlists and preserves Ctrl+F focus shortcut when sidebar is collapsed',
      withVirtualViewport(async () => {
        const user = userEvent.setup();
        setStartupView('playlists');
        try {
          const pl = makePlaylist(0, 'pl-boot', 'Startup Showcase', 4, true);
          fbMock.playlist.getAll.mockResolvedValue({ success: true, playlists: [pl] });
          fbMock.playlist.getCount.mockResolvedValue({ success: true, count: 0 });

          const { container } = render(<App />);

          await waitFor(() => {
            expect(container.querySelector('.sidebar-cat-label')?.textContent).toBe('Playlists');
            expect(container.querySelector('.playlists-stage')).not.toBeNull();
            expect(container.querySelector('.sidebar-list .sidebar-item-title')?.textContent).toBe(
              'Startup Showcase',
            );
          });

          // Collapse sidebar, then press Ctrl+F -> expands sidebar and focuses top search input
          await user.click(screen.getByRole('button', { name: 'Hide Sidebar' }));
          expect(container.querySelector('aside.sidebar')).toBeNull();

          fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
          const searchInput = await screen.findByRole('textbox', { name: 'Search playlists' });
          await waitFor(() => {
            expect(document.activeElement).toBe(searchInput);
          });

          // Keyboard navigation on dropdown (ArrowDown -> Escape restores trigger focus)
          const trigger = container.querySelector<HTMLButtonElement>('.sidebar-cat-trigger')!;
          trigger.focus();
          fireEvent.keyDown(trigger, { key: 'ArrowDown' });
          const listbox = await screen.findByRole('listbox', { name: 'Sidebar view' });
          expect(listbox).toBeInTheDocument();
          fireEvent.keyDown(listbox, { key: 'Escape' });
          expect(screen.queryByRole('listbox', { name: 'Sidebar view' })).toBeNull();
          expect(document.activeElement).toBe(trigger);
        } finally {
          setStartupView('library');
        }
      }),
    );

    it('enforces transparent sidebar parity with Audio Console (0 backdrop-filter), ellipsis truncation on names & counts, non-clipped dropdown z-index, and clean base/desktop CSS', () => {
      const sidebarCss = readFileSync(path.resolve(__dirname, '../styles/sidebar.css'), 'utf8');
      const signalPathCss = readFileSync(
        path.resolve(__dirname, '../styles/signal-path.css'),
        'utf8',
      );
      const baseCss = readFileSync(path.resolve(__dirname, '../styles/base.css'), 'utf8');
      const desktopExtCss = readFileSync(
        path.resolve(__dirname, '../styles/desktop-extensions.css'),
        'utf8',
      );

      // Zero backdrop-filter on both left and right docked root panels (only .sidebar-cat-menu uses smoked glass)
      expect(sidebarCss).not.toMatch(/^\.sidebar\s*\{[^}]*backdrop-filter/ms);
      expect(sidebarCss).not.toMatch(/\.sidebar-cat-menu-scroll\s*\{[^}]*backdrop-filter/s);
      expect(signalPathCss).not.toMatch(/\.audio-console\.is-docked\s*\{[^}]*backdrop-filter/s);

      // Transparent parity: 14% default / 10% album-theme + dissolved 1px hairline separator
      expect(sidebarCss).toMatch(
        /\.sidebar\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--bg-base\)\s*14%,\s*transparent\);[^}]*border-right:\s*none;/s,
      );
      expect(sidebarCss).toMatch(
        /\.app-shell\.has-album-theme\s+\.sidebar\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--bg-base\)\s*10%,\s*transparent\);/s,
      );
      expect(sidebarCss).toMatch(/\.sidebar::after\s*\{[^}]*width:\s*1px;/s);

      // No stale opaque .sidebar override in base.css or desktop-extensions.css
      expect(baseCss).not.toMatch(/\.sidebar\s*\{/);
      expect(desktopExtCss).not.toMatch(/\.sidebar\b/);

      // Ellipsis truncation on dropdown label, counts, and list item names/counts
      for (const selector of [
        /\.sidebar-cat-label\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;/s,
        /\.sidebar-cat-count\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;/s,
        /\.sidebar-cat-option-count\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;/s,
        /\.sidebar-item-title\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;/s,
        /\.sidebar-item-count\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;/s,
      ]) {
        expect(sidebarCss).toMatch(selector);
      }

      // Non-clipped dropdown container + menu stacking above list + reduced motion coverage
      expect(sidebarCss).toMatch(
        /\.sidebar-cat-bar\s*\{[^}]*z-index:\s*20;[^}]*overflow:\s*visible;/s,
      );
      expect(sidebarCss).toMatch(/\.sidebar-cat-menu\s*\{[^}]*z-index:\s*50;/s);
      expect(sidebarCss).toMatch(
        /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.sidebar-cat-menu\s*\{[^}]*animation:\s*none;/s,
      );
    });
  });

  describe('Bloque 14 smoked obsidian glass popovers & strict backdrop-filter allowlist', () => {
    function extractRuleBlocks(css: string): Array<{ selector: string; body: string }> {
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
      const blocks: Array<{ selector: string; body: string }> = [];
      const re = /([^{}@]+)\{([^{}]+)\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(stripped)) !== null) {
        blocks.push({
          selector: m[1].trim().replace(/\s+/g, ' '),
          body: m[2].trim(),
        });
      }
      return blocks;
    }

    it('centralizes smoked glass tokens (PlayerBar/Sidebar & Now Playing) and @supports not / prefers-reduced-transparency fallbacks in :root of base.css', () => {
      const baseCss = readFileSync(path.resolve(__dirname, '../styles/base.css'), 'utf8');

      // PlayerBar & Sidebar tokens remain intact
      expect(baseCss).toMatch(
        /--popover-glass-bg:\s*color-mix\(in srgb,\s*var\(--bg-base\)\s*84%,\s*transparent\);/,
      );
      expect(baseCss).toMatch(
        /--popover-glass-bg-solid:\s*color-mix\(in srgb,\s*var\(--bg-base\)\s*96%,\s*var\(--surface-popover\)\);/,
      );
      expect(baseCss).toMatch(/--popover-glass-blur:\s*blur\(16px\)\s+saturate\(130%\);/);
      expect(baseCss).toMatch(
        /--popover-glass-border:\s*color-mix\(in srgb,\s*var\(--text-primary\)\s*12%,\s*transparent\);/,
      );
      expect(baseCss).toMatch(
        /--popover-glass-shadow:\s*var\(--shadow-popover\),\s*inset 0 1px 0 color-mix\(in srgb,\s*var\(--text-primary\)\s*9%,\s*transparent\);/s,
      );

      // Now Playing tokens (same pure obsidian --bg-base as PlayerBar, never elevated grey --surface-popover; blur+saturate only without brightness)
      expect(baseCss).toMatch(
        /--np-popover-glass-bg:\s*color-mix\(in srgb,\s*var\(--bg-base\)\s*76%,\s*transparent\);/,
      );
      expect(baseCss).not.toMatch(/--np-popover-glass-bg:\s*[^;]*var\(--surface-popover\)/);
      const npBlurMatch = baseCss.match(/--np-popover-glass-blur:\s*([^;]+);/);
      expect(npBlurMatch).not.toBeNull();
      expect(npBlurMatch![1].trim()).toMatch(/^blur\(\d+px\)\s+saturate\(\d+%\)$/);
      expect(npBlurMatch![1]).not.toMatch(/brightness\s*\(/i);
      expect(baseCss).toMatch(
        /--np-popover-glass-border:\s*color-mix\(in srgb,\s*var\(--text-primary\)\s*16%,\s*transparent\);/,
      );
      expect(baseCss).toMatch(
        /--np-popover-glass-shadow:\s*var\(--shadow-popover\),\s*inset 0 1px 0 color-mix\(in srgb,\s*var\(--text-primary\)\s*14%,\s*transparent\);/s,
      );

      // Dedicated --playerbar-glass-* tokens removed in Bloque 16.3: PlayerBar shares --popover-glass-* 1:1 with Up Next / Audio Output
      expect(baseCss).not.toMatch(/--playerbar-glass-/);

      expect(baseCss).toMatch(
        /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)\s*\{\s*:root\s*\{[^}]*--popover-glass-bg:\s*var\(--popover-glass-bg-solid\);[^}]*--popover-glass-blur:\s*none;[^}]*--np-popover-glass-bg:\s*var\(--popover-glass-bg-solid\);[^}]*--np-popover-glass-blur:\s*none;/s,
      );
      expect(baseCss).toMatch(
        /@media \(prefers-reduced-transparency: reduce\)\s*\{\s*:root\s*\{[^}]*--popover-glass-bg:\s*var\(--popover-glass-bg-solid\);[^}]*--popover-glass-blur:\s*none;[^}]*--np-popover-glass-bg:\s*var\(--popover-glass-bg-solid\);[^}]*--np-popover-glass-blur:\s*none;/s,
      );
    });

    it('restricts backdrop-filter strictly to allowlisted floating popover roots, keeps scroll & backdrop-filter decoupled, calibrates Now Playing popovers without blocking Backdrop Roots, and keeps 0 backdrop-filter on docked/root panels', () => {
      const baseCss = readFileSync(path.resolve(__dirname, '../styles/base.css'), 'utf8');
      const playerbarCss = readFileSync(path.resolve(__dirname, '../styles/playerbar.css'), 'utf8');
      const desktopExtCss = readFileSync(
        path.resolve(__dirname, '../styles/desktop-extensions.css'),
        'utf8',
      );
      const nowPlayingCss = readFileSync(
        path.resolve(__dirname, '../styles/now-playing.css'),
        'utf8',
      );
      const sidebarCss = readFileSync(path.resolve(__dirname, '../styles/sidebar.css'), 'utf8');
      const signalPathCss = readFileSync(
        path.resolve(__dirname, '../styles/signal-path.css'),
        'utf8',
      );
      const libraryCss = readFileSync(path.resolve(__dirname, '../styles/library.css'), 'utf8');

      // Allowlisted glass surfaces in playerbar.css (PlayerBar sibling pseudo-element + 2 floating popover roots; 0 on .player-bar root and 0 on inline volume tray)
      const pbBackdropRules = extractRuleBlocks(playerbarCss).filter((b) =>
        /(?:-webkit-)?backdrop-filter\s*:/i.test(b.body),
      );
      expect(pbBackdropRules.map((b) => b.selector)).toEqual([
        '.player-bar::before',
        '.output-popover',
        '.audio-output-popover',
      ]);

      const pbGlassLayer = pbBackdropRules[0];
      expect(playerbarCss).not.toMatch(/--playerbar-glass-/);
      expect(pbGlassLayer.body).toContain("content: '';");
      expect(pbGlassLayer.body).toContain('position: absolute;');
      expect(pbGlassLayer.body).toContain('inset: 0;');
      expect(pbGlassLayer.body).toContain('z-index: -1;');
      expect(pbGlassLayer.body).toContain('pointer-events: none;');
      expect(pbGlassLayer.body).toContain('background: var(--popover-glass-bg);');
      expect(pbGlassLayer.body).toContain('backdrop-filter: var(--popover-glass-blur);');
      expect(pbGlassLayer.body).toContain('-webkit-backdrop-filter: var(--popover-glass-blur);');
      expect(pbGlassLayer.body).toContain('border-top: 1px solid var(--popover-glass-border);');
      expect(pbGlassLayer.body).toContain(
        'box-shadow: inset 0 1px 0 color-mix(in srgb, var(--text-primary) 9%, transparent);',
      );
      expect(pbGlassLayer.body).not.toMatch(/var\(--shadow-popover\)/);
      expect(pbGlassLayer.body).not.toMatch(/mask-image\s*:/i);
      expect(pbGlassLayer.body).not.toMatch(/\btop\s*:\s*-/);
      expect(pbGlassLayer.body).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(\s*\d/);
      expect(pbGlassLayer.body).not.toMatch(/\d(?:\.\d+)?(?:vw|vh|dvh)\b/);
      expect(
        extractRuleBlocks(playerbarCss).find((b) => b.selector === '.player-bar::after'),
      ).toBeUndefined();

      // Reduced-transparency degradation is inherited directly from :root --popover-glass-* in base.css (no redundant .player-bar::before override)
      expect(playerbarCss).not.toMatch(/@media \(prefers-reduced-transparency: reduce\)/);
      // Center scrubber vertical calibration from Bloque 16.2 remains intact below the crisp top rim
      const pbCenterRule = extractRuleBlocks(playerbarCss).find((b) => b.selector === '.pb-center');
      expect(pbCenterRule).toBeDefined();
      expect(pbCenterRule!.body).toContain('gap: 0;');
      expect(pbCenterRule!.body).toContain('padding-top: 7px;');
      const pbTransportRule = extractRuleBlocks(playerbarCss).find(
        (b) => b.selector === '.pb-transport',
      );
      expect(pbTransportRule).toBeDefined();
      expect(pbTransportRule!.body).toContain('margin-top: -1px;');
      // Scrollable containers behind PlayerBar: 0 bottom fade over --playerbar-offset while preserving padding-bottom, .sidebar-list intentional top fade, and .lib-recent-rail horizontal fades
      const libraryScrollRule = extractRuleBlocks(libraryCss).find(
        (b) => b.selector === '.library-scroll',
      );
      expect(libraryScrollRule).toBeDefined();
      expect(libraryScrollRule!.body).toContain(
        'padding-bottom: calc(var(--playerbar-offset) + 34px);',
      );
      expect(libraryScrollRule!.body).not.toMatch(/mask-image\s*:/i);
      expect(libraryCss).toMatch(
        /\.lib-recent-rail\[data-fade-right='true'\]\s*\{[^}]*mask-image:/s,
      );

      const sidebarListRule = extractRuleBlocks(sidebarCss).find(
        (b) => b.selector === '.sidebar-list',
      );
      expect(sidebarListRule).toBeDefined();
      expect(sidebarListRule!.body).toContain(
        'padding: 4px 12px calc(var(--playerbar-offset) + 22px);',
      );
      expect(sidebarListRule!.body).toMatch(
        /-webkit-mask-image:\s*linear-gradient\(\s*180deg,\s*transparent 0%,\s*var\(--bg-base\) 10px,\s*var\(--bg-base\) 100%\s*\);/s,
      );
      expect(sidebarListRule!.body).toMatch(
        /(?:^|[\s;])mask-image:\s*linear-gradient\(\s*180deg,\s*transparent 0%,\s*var\(--bg-base\) 10px,\s*var\(--bg-base\) 100%\s*\);/s,
      );
      expect(sidebarListRule!.body).not.toMatch(/mask-image:[^;]*--playerbar-offset/s);
      // Geometry guard: popovers & docked .signal-footer remain uninvaded above .player-bar (inset: 0)
      expect(playerbarCss).not.toMatch(/\.pb-volume-popover\b/);
      expect(playerbarCss).toMatch(
        /\.output-popover\s*\{[^}]*bottom:\s*calc\(50% \+ var\(--playerbar-h\) \/ 2 \+ 8px\);/s,
      );
      expect(signalPathCss).toMatch(
        /\.audio-console\.is-docked\s*\{[^}]*padding-bottom:\s*var\(--playerbar-offset\);/s,
      );

      for (const rule of pbBackdropRules.slice(1)) {
        expect(rule.body).toContain('background: var(--popover-glass-bg);');
        expect(rule.body).toContain('backdrop-filter: var(--popover-glass-blur);');
        expect(rule.body).toContain('-webkit-backdrop-filter: var(--popover-glass-blur);');
        expect(rule.body).toContain('border: 1px solid var(--popover-glass-border);');
        expect(rule.body).toContain('box-shadow: var(--popover-glass-shadow);');
        expect(rule.body).not.toMatch(/overflow-y\s*:\s*auto/);
      }

      // Allowlisted popover root in desktop-extensions.css (.np-vol-popover only; Lyrics untouched)
      const deBackdropRules = extractRuleBlocks(desktopExtCss).filter((b) =>
        /(?:-webkit-)?backdrop-filter\s*:/i.test(b.body),
      );
      expect(deBackdropRules.map((b) => b.selector)).toEqual(['.np-vol-popover']);
      expect(deBackdropRules[0].body).toContain('background: var(--np-popover-glass-bg);');
      expect(deBackdropRules[0].body).toContain('backdrop-filter: var(--np-popover-glass-blur);');
      expect(deBackdropRules[0].body).toContain(
        '-webkit-backdrop-filter: var(--np-popover-glass-blur);',
      );
      expect(deBackdropRules[0].body).toContain(
        'border: 1px solid var(--np-popover-glass-border);',
      );
      expect(deBackdropRules[0].body).toContain('box-shadow: var(--np-popover-glass-shadow);');
      expect(deBackdropRules[0].body).not.toMatch(/\btransform\s*:/);
      expect(deBackdropRules[0].body).not.toMatch(/overflow-y\s*:\s*auto/);
      expect(deBackdropRules[0].body).not.toMatch(/!important/);

      // Allowlisted popover root in now-playing.css (.audio-output-popover.np-output-popover only; 0 on persistent NP surfaces)
      const npBackdropRules = extractRuleBlocks(nowPlayingCss).filter((b) =>
        /(?:-webkit-)?backdrop-filter\s*:/i.test(b.body),
      );
      expect(npBackdropRules.map((b) => b.selector)).toEqual([
        '.audio-output-popover.np-output-popover',
      ]);
      const npOutputRule = npBackdropRules[0];
      expect(npOutputRule.body).toContain('background: var(--np-popover-glass-bg);');
      expect(npOutputRule.body).toContain('backdrop-filter: var(--np-popover-glass-blur);');
      expect(npOutputRule.body).toContain('-webkit-backdrop-filter: var(--np-popover-glass-blur);');
      expect(npOutputRule.body).toContain('border-color: var(--np-popover-glass-border);');
      expect(npOutputRule.body).toContain('box-shadow: var(--np-popover-glass-shadow);');
      expect(npOutputRule.body).not.toMatch(/\btransform\s*:/);
      expect(npOutputRule.body).not.toMatch(/overflow-y\s*:\s*auto/);
      expect(npOutputRule.body).not.toMatch(/!important/);

      // Upward fallback (Bloque 12) inherits calibrated obsidian --np-popover-glass-bg without opaque override or geometry changes
      const npOutputFlippedRule = extractRuleBlocks(nowPlayingCss).find(
        (b) => b.selector === '.audio-output-popover.np-output-popover.is-flipped-up',
      );
      expect(npOutputFlippedRule).toBeDefined();
      expect(npOutputFlippedRule!.body).not.toMatch(/\bbackground(?:-color)?\s*:/i);
      expect(npOutputFlippedRule!.body).not.toMatch(/!important/);

      // Resting state of useAnimatedPresence & Now Playing ancestor chain leave 0 blocking Chromium Backdrop Roots or permanent 3D layers
      const npEnteredRule = extractRuleBlocks(baseCss).find(
        (b) => b.selector === ".now-playing-overlay[data-presence='entered']",
      );
      expect(npEnteredRule).toBeDefined();
      expect(npEnteredRule!.body).toContain('opacity: 1;');
      expect(npEnteredRule!.body).toContain('transform: none;');
      expect(npEnteredRule!.body).not.toMatch(/translate3d\s*\(/i);
      expect(npEnteredRule!.body).not.toMatch(/will-change\s*:/i);
      expect(npEnteredRule!.body).not.toMatch(
        /\b(?:filter|backdrop-filter|mask-image|clip-path|mix-blend-mode|contain)\s*:/i,
      );

      for (const ancSel of [
        '.now-playing-stage',
        '.np-content',
        '.np-showcase',
        '.np-controls-stage',
        '.np-bottom-strip',
      ]) {
        const ancRule = extractRuleBlocks(nowPlayingCss).find((b) => b.selector === ancSel);
        expect(ancRule, `Expected ancestor rule ${ancSel}`).toBeDefined();
        expect(ancRule!.body).not.toMatch(
          /\b(?:opacity|filter|backdrop-filter|mask-image|clip-path|mix-blend-mode|will-change)\s*:/i,
        );
        expect(ancRule!.body).not.toMatch(/\bcontain\s*:\s*(?:paint|strict|content)/i);
      }

      // .np-content leaves overflow unclipped and .np-bottom-strip never carries opacity transitions or Zen Idle dimming
      const npContentRule = extractRuleBlocks(nowPlayingCss).find(
        (b) => b.selector === '.np-content',
      );
      expect(npContentRule!.body).not.toMatch(/\boverflow\s*:\s*hidden/i);
      const npBottomStripRule = extractRuleBlocks(nowPlayingCss).find(
        (b) => b.selector === '.np-bottom-strip',
      );
      expect(npBottomStripRule!.body).not.toMatch(/\btransition\s*:[^;]*opacity/i);
      expect(
        extractRuleBlocks(nowPlayingCss).find(
          (b) => b.selector === '.now-playing-stage.is-zen-idle .np-bottom-strip',
        ),
      ).toBeUndefined();
      const zenUtilBtnRule = extractRuleBlocks(nowPlayingCss).find(
        (b) => b.selector === '.now-playing-stage.is-zen-idle .np-util-btn',
      );
      expect(zenUtilBtnRule).toBeDefined();
      expect(zenUtilBtnRule!.body).toContain('opacity: 0.22;');

      // Sidebar dropdown enables smoked obsidian glass exclusively on .sidebar-cat-menu while isolating scroll in .sidebar-cat-menu-scroll
      const sidebarBackdropRules = extractRuleBlocks(sidebarCss).filter((b) =>
        /(?:-webkit-)?backdrop-filter\s*:/i.test(b.body),
      );
      expect(sidebarBackdropRules.map((b) => b.selector)).toEqual(['.sidebar-cat-menu']);
      const sidebarMenuRule = sidebarBackdropRules[0];
      expect(sidebarMenuRule.body).toContain('overflow: hidden;');
      expect(sidebarMenuRule.body).toContain('isolation: isolate;');
      expect(sidebarMenuRule.body).toContain('background: var(--popover-glass-bg);');
      expect(sidebarMenuRule.body).toContain('backdrop-filter: var(--popover-glass-blur);');
      expect(sidebarMenuRule.body).toContain('-webkit-backdrop-filter: var(--popover-glass-blur);');
      expect(sidebarMenuRule.body).toContain('border: 1px solid var(--popover-glass-border);');
      expect(sidebarMenuRule.body).toContain('box-shadow: var(--popover-glass-shadow);');
      expect(sidebarMenuRule.body).not.toMatch(/overflow-y\s*:\s*auto/);
      expect(sidebarMenuRule.body).not.toMatch(/max-height\s*:/);

      const sidebarMenuScrollRule = extractRuleBlocks(sidebarCss).find(
        (b) => b.selector === '.sidebar-cat-menu-scroll',
      );
      expect(sidebarMenuScrollRule).toBeDefined();
      expect(sidebarMenuScrollRule!.body).toMatch(/max-height\s*:/);
      expect(sidebarMenuScrollRule!.body).toContain('overflow-y: auto;');
      expect(sidebarMenuScrollRule!.body).toContain('display: flex;');
      expect(sidebarMenuScrollRule!.body).toContain('flex-direction: column;');
      expect(sidebarMenuScrollRule!.body).toContain('gap: 2px;');
      expect(sidebarMenuScrollRule!.body).toContain('padding: 6px;');
      expect(sidebarMenuScrollRule!.body).not.toMatch(/backdrop-filter/i);
      expect(sidebarMenuScrollRule!.body).not.toMatch(/background\s*:/i);

      const sidebarRootRule = extractRuleBlocks(sidebarCss).find((b) => b.selector === '.sidebar');
      expect(sidebarRootRule).toBeDefined();
      expect(sidebarRootRule!.body).not.toMatch(/backdrop-filter/i);

      // Internal segmented track & active tab in Audio Output stay translucent over smoked glass
      expect(playerbarCss).toMatch(
        /\.output-mode-tabs\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--bg-base\)\s*38%,\s*transparent\);/s,
      );
      expect(playerbarCss).toMatch(
        /\.output-mode-tab::before\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--text-primary\)\s*14%,\s*transparent\);/s,
      );

      // Volume inactive rail contrast 38% / 48% remains intact
      expect(playerbarCss).toContain(
        'background: color-mix(in srgb, var(--text-primary) 38%, transparent);',
      );
      expect(playerbarCss).toContain(
        'background: color-mix(in srgb, var(--text-primary) 48%, transparent);',
      );

      // Negative verification: 0 backdrop-filter on signal-path.css, persistent Now Playing containers, .player-bar root, .sidebar root, and Library surfaces
      expect(signalPathCss).not.toMatch(/backdrop-filter\s*:/i);
      const pbRoot = extractRuleBlocks(playerbarCss).find((b) => b.selector === '.player-bar');
      expect(pbRoot).toBeDefined();
      expect(pbRoot!.body).toContain('position: fixed;');
      expect(pbRoot!.body).toContain('isolation: isolate;');
      expect(pbRoot!.body).toContain('background: transparent;');
      expect(pbRoot!.body).toContain('border-top: none;');
      expect(pbRoot!.body).toContain('box-shadow: none;');
      expect(pbRoot!.body).not.toMatch(/overflow\s*:\s*hidden/i);
      expect(pbRoot!.body).not.toMatch(
        /\b(?:opacity|filter|backdrop-filter|-webkit-backdrop-filter|mask-image|-webkit-mask-image|clip-path|mix-blend-mode|will-change)\s*:/i,
      );
      expect(pbRoot!.body).not.toMatch(/\bcontain\s*:\s*(?:paint|strict|content)/i);

      const pbAlbumThemeOverride = extractRuleBlocks(playerbarCss).find(
        (b) => b.selector === '.app-shell.has-album-theme .player-bar',
      );
      expect(pbAlbumThemeOverride?.body).toContain('background: transparent;');

      // WCAG AA contrast tokens on PlayerBar timestamps (>= 4.5:1) & minimal scrubber rail (>= 3:1) over #ffffff
      const pbTimeRule = extractRuleBlocks(playerbarCss).find((b) => b.selector === '.pb-time');
      expect(pbTimeRule?.body).toContain(
        'color: color-mix(in srgb, var(--text-primary) 58%, transparent);',
      );
      const pbTrackRule = extractRuleBlocks(playerbarCss).find(
        (b) => b.selector === '.pb-progress-track',
      );
      expect(pbTrackRule?.body).toContain(
        'background: color-mix(in srgb, var(--text-primary) 38%, transparent);',
      );

      for (const libSel of ['.library-container', '.library-stage', '.lib-hero-ambient']) {
        const libRule = extractRuleBlocks(libraryCss).find((b) => b.selector === libSel);
        if (libRule) {
          expect(libRule.body).not.toMatch(/backdrop-filter/i);
        }
      }
    });

    it('renders .sidebar-cat-menu > .sidebar-cat-menu-scroll with valid ARIA listbox hierarchy, Playlists in 2nd position, and full click & keyboard selection', async () => {
      const user = userEvent.setup();
      showRatingsOverride.mockReturnValue(true);
      const album = makeAlbum();
      const onTabChange = vi.fn();
      const onModeChange = vi.fn();
      const onSelectAll = vi.fn();
      const onSelectFilter = vi.fn();
      const playlists: PlaylistInfo[] = [
        {
          index: 0,
          guid: 'pl-1',
          name: 'Late Night Jazz',
          trackCount: 12,
          isActive: true,
          isPlaying: false,
          isLocked: false,
          isAutoplaylist: false,
        },
      ];

      const { container } = render(
        <Sidebar
          isOpen
          activeTab="library"
          onTabChange={onTabChange}
          onToggleSidebar={vi.fn()}
          mode="albums"
          onModeChange={onModeChange}
          rawAlbums={[album]}
          albums={[album]}
          playlists={playlists}
          selectedPlaylistKey="pl-1"
          onSelectPlaylist={vi.fn()}
          selectedAlbumId={null}
          activeFilter={null}
          playingAlbumKey={null}
          playingArtistKey={null}
          isPlayingNow={false}
          cacheVersion={0}
          searchQuery=""
          onSearchChange={vi.fn()}
          searchInputRef={{ current: null }}
          searchOpenRequest={false}
          onConsumeSearchOpenRequest={vi.fn()}
          onSelectAll={onSelectAll}
          onSelectAlbum={vi.fn()}
          onSelectFilter={onSelectFilter}
        />,
      );

      const trigger = container.querySelector<HTMLButtonElement>('.sidebar-cat-trigger')!;
      trigger.focus();

      // Open via ArrowDown -> renders glass shell wrapping scrollable ARIA listbox
      fireEvent.keyDown(trigger, { key: 'ArrowDown' });
      const menuShell = container.querySelector<HTMLDivElement>('.sidebar-cat-menu');
      expect(menuShell).not.toBeNull();
      expect(menuShell).not.toHaveAttribute('role');

      const scrollListbox = menuShell!.querySelector<HTMLDivElement>(
        ':scope > .sidebar-cat-menu-scroll',
      );
      expect(scrollListbox).not.toBeNull();
      expect(scrollListbox).toHaveAttribute('role', 'listbox');
      expect(scrollListbox).toHaveAttribute('aria-label', 'Sidebar view');
      expect(trigger.getAttribute('aria-controls')).toBe(scrollListbox!.id);

      // Direct children of role="listbox" are role="option" buttons with Playlists at index 1
      const directOptions = Array.from(scrollListbox!.children) as HTMLButtonElement[];
      expect(directOptions.length).toBe(7);
      for (const opt of directOptions) {
        expect(opt.tagName).toBe('BUTTON');
        expect(opt).toHaveAttribute('role', 'option');
      }
      const labels = directOptions.map(
        (opt) => opt.querySelector('.sidebar-cat-option-label')?.textContent,
      );
      expect(labels).toEqual([
        'Recently Added',
        'Playlists',
        'Favorites',
        'Artists',
        'Albums',
        'Genres',
        'Audio Quality',
      ]);

      // Currently selected option (Albums, index 4) receives focus on ArrowDown from trigger
      expect(document.activeElement).toBe(directOptions[4]);

      // Home -> ArrowDown -> focuses Playlists (index 1), Enter activates it and restores focus to trigger
      fireEvent.keyDown(directOptions[4], { key: 'Home' });
      expect(document.activeElement).toBe(directOptions[0]);
      fireEvent.keyDown(directOptions[0], { key: 'ArrowDown' });
      expect(document.activeElement).toBe(directOptions[1]);
      await user.keyboard('{Enter}');
      expect(onTabChange).toHaveBeenCalledWith('playlists');
      expect(container.querySelector('.sidebar-cat-menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);

      // Re-open via click, navigate with End / ArrowUp, click Genres, then test Escape
      await user.click(trigger);
      const reopenedOptions = Array.from(
        container.querySelectorAll<HTMLButtonElement>(
          '.sidebar-cat-menu > .sidebar-cat-menu-scroll > [role="option"]',
        ),
      );
      reopenedOptions[0].focus();
      fireEvent.keyDown(reopenedOptions[0], { key: 'End' });
      expect(document.activeElement).toBe(reopenedOptions[6]);
      fireEvent.keyDown(reopenedOptions[6], { key: 'ArrowUp' });
      expect(document.activeElement).toBe(reopenedOptions[5]);
      await user.click(reopenedOptions[5]);
      expect(onModeChange).toHaveBeenCalledWith('genres');
      expect(document.activeElement).toBe(trigger);

      // Escape closes menu and returns focus to trigger
      await user.click(trigger);
      const listboxForEsc = screen.getByRole('listbox', { name: 'Sidebar view' });
      fireEvent.keyDown(listboxForEsc, { key: 'Escape' });
      expect(container.querySelector('.sidebar-cat-menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
  });

  describe('Bloque 15 Now Playing split metadata brightness parity', () => {
    it('enforces full token-based metadata luminance parity between normal and split (Lyrics & Queue) modes in now-playing.css without opacity dimming or ellipsis/descender regressions', () => {
      const nowPlayingCss = readFileSync(
        path.resolve(__dirname, '../styles/now-playing.css'),
        'utf8',
      );
      const stripped = nowPlayingCss.replace(/\/\*[\s\S]*?\*\//g, '');
      const blocks: Array<{ selector: string; body: string }> = [];
      const re = /([^{}@]+)\{([^{}]+)\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(stripped)) !== null) {
        blocks.push({
          selector: m[1].trim().replace(/\s+/g, ' '),
          body: m[2].trim(),
        });
      }

      const findRule = (sel: string) => blocks.find((b) => b.selector === sel);

      // Shared base metadata rules use base.css tokens (zero numeric color literals, zero non-GPU color transitions, opacity: 1)
      const kickerRule = findRule('.np-album-kicker');
      const kickerHoverRule = findRule('.np-album-kicker:hover');
      const kickerYearRule = findRule('.np-album-kicker-year');
      const titleRule = findRule('.np-title');
      const explicitRule = findRule('.np-explicit');
      const artistRule = findRule('.np-artist');
      const artistLinkRule = findRule('.np-artist.np-link-btn');

      expect(kickerRule).toBeDefined();
      expect(kickerHoverRule).toBeDefined();
      expect(kickerYearRule).toBeDefined();
      expect(titleRule).toBeDefined();
      expect(explicitRule).toBeDefined();
      expect(artistRule).toBeDefined();
      expect(artistLinkRule).toBeDefined();

      expect(kickerRule!.body).toContain(
        'color: color-mix(in srgb, var(--text-primary) 72%, transparent);',
      );
      expect(kickerRule!.body).toContain('opacity: 1;');
      expect(kickerRule!.body).not.toMatch(/transition\s*:\s*color/i);
      expect(kickerHoverRule!.body).toContain('color: var(--bitperfect);');
      expect(kickerYearRule!.body).toContain('opacity: 0.85;');

      expect(titleRule!.body).toContain('color: var(--bitperfect);');
      expect(titleRule!.body).toContain('opacity: 1;');
      expect(titleRule!.body).toContain('padding-bottom: 0.18em;');
      expect(titleRule!.body).toContain('line-height: 1.28;');

      expect(explicitRule!.body).toContain(
        'background: color-mix(in srgb, var(--bitperfect) 82%, transparent);',
      );
      expect(explicitRule!.body).toContain('color: var(--bg-base);');
      expect(explicitRule!.body).toContain('opacity: 1;');

      expect(artistRule!.body).toContain(
        'color: color-mix(in srgb, var(--text-primary) 82%, transparent);',
      );
      expect(artistRule!.body).toContain('opacity: 1;');
      expect(artistRule!.body).toContain('text-overflow: ellipsis;');
      expect(artistRule!.body).toContain('padding-bottom: 0.14em;');
      expect(artistLinkRule!.body).toContain('padding-bottom: 0.14em;');

      for (const rule of [kickerRule!, kickerHoverRule!, titleRule!, explicitRule!, artistRule!]) {
        expect(rule.body).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(\s*\d/);
        expect(rule.body).not.toContain('!important');
      }

      // Split mode (.np-content.has-side) never dims metadata via color or opacity overrides, while preserving optical centering
      const hasSideMetaRules = blocks.filter((b) => /\.np-content\.has-side\b/.test(b.selector));
      expect(hasSideMetaRules.length).toBeGreaterThan(0);
      for (const rule of hasSideMetaRules) {
        expect(rule.body).not.toMatch(/\bcolor\s*:/i);
        expect(rule.body).not.toMatch(/\bopacity\s*:/i);
      }
      expect(findRule('.np-content.has-side .np-track-headings')?.body).toContain(
        'text-align: center;',
      );
      expect(findRule('.np-content.has-side .np-album-kicker-name')?.body).toContain(
        'padding-bottom: 0.08em;',
      );
    });

    it('renders identical metadata elements without inline brightness dimming across centered, Lyrics, and Queue NowPlayingView states', async () => {
      const user = userEvent.setup();
      fbMock.titleformat.eval.mockResolvedValue({
        success: true,
        result: '1',
      });
      fbMock.lyrics.get.mockResolvedValue({ success: true, lyrics: '[00:01.00] Hello world' });

      const player = makePlayer({
        track: makeTrack({
          title: 'Pyramids & Gypsies',
          artist: 'Jiggy Artist',
          album: 'Typography Play',
          date: '2024',
        }),
      });

      const { container } = render(
        <NowPlayingView
          player={player}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(container.querySelector('.explicit-badge.np-explicit')).not.toBeNull();
      });

      const assertFullMetadata = (expectedModeClass: 'is-centered' | 'has-side') => {
        const content = container.querySelector('.np-content')!;
        expect(content).toHaveClass(expectedModeClass);
        for (const sel of [
          '.np-album-kicker',
          '.np-album-kicker-name',
          '.np-album-kicker-year',
          '.np-title',
          '.explicit-badge.np-explicit',
          '.np-artist.np-link-btn',
        ]) {
          const el = container.querySelector<HTMLElement>(sel);
          expect(el, `Missing ${sel} in ${expectedModeClass}`).not.toBeNull();
          expect(el!.style.opacity).toBe('');
          expect(el!.style.color).toBe('');
        }
      };

      // Centered mode
      assertFullMetadata('is-centered');

      // Lyrics split mode
      await user.click(screen.getByRole('button', { name: 'Toggle Lyrics' }));
      await waitFor(() => {
        expect(container.querySelector('.np-side-panel.is-frameless-lyrics')).not.toBeNull();
      });
      assertFullMetadata('has-side');

      // Queue (Playing Next) split mode
      await user.click(screen.getByRole('button', { name: 'Toggle Playing Next' }));
      await waitFor(() => {
        expect(container.querySelector('.np-side-panel.is-queue-panel')).not.toBeNull();
      });
      assertFullMetadata('has-side');
    });
  });

  describe('Bloque 19 PlayerBar metadata layout and typography parity with Now Playing', () => {
    it('renders the exact 3-line Now Playing hierarchy (Album · Year, Title + inline [E], Artist without — Album) and clears [E] on track change', async () => {
      fbMock.titleformat.eval.mockResolvedValueOnce({
        success: true,
        result: '1',
      });

      const explicitTrack = makeTrack({
        path: 'C:\\Music\\Paris Texas\\Red Hand Akimbo\\01 girls like drugs.flac',
        title: 'girls like drugs',
        artist: 'Paris Texas',
        album: 'Red Hand Akimbo',
        date: '2021-10-06',
      });

      const { container, rerender } = render(
        <PlayerBar
          player={makePlayer({ track: explicitTrack })}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(container.querySelector('.explicit-badge.pb-explicit')).not.toBeNull();
      });

      const meta = container.querySelector<HTMLDivElement>('.pb-track-meta')!;
      expect(meta).not.toBeNull();
      const children = Array.from(meta.children);
      expect(children.map((el) => el.className)).toEqual([
        'pb-album-kicker',
        'pb-track-title-row',
        'pb-track-artist',
      ]);

      // Line 1: Album · Year
      expect(meta.querySelector('.pb-album-kicker-name')?.textContent).toBe('Red Hand Akimbo');
      expect(meta.querySelector('.pb-album-kicker-year')?.textContent).toBe('· 2021');
      expect(meta.querySelector('.pb-album-kicker')?.getAttribute('title')).toBe(
        'Red Hand Akimbo · 2021',
      );

      // Line 2: Title + inline [E] badge right beside title text
      const titleRow = meta.querySelector('.pb-track-title-row')!;
      expect(Array.from(titleRow.children).map((el) => el.className)).toEqual([
        'pb-track-title',
        'explicit-badge pb-explicit',
      ]);
      expect(titleRow.querySelector('.pb-track-title')?.textContent).toBe('girls like drugs');
      const badge = titleRow.querySelector('.explicit-badge.pb-explicit')!;
      expect(badge.textContent).toBe('E');
      expect(badge.getAttribute('title')).toBe('Explicit');

      // Line 3: Artist only (no "— Album" separator)
      const artistEl = meta.querySelector('.pb-track-artist')!;
      expect(artistEl.textContent).toBe('Paris Texas');
      expect(artistEl.textContent).not.toContain('—');
      expect(artistEl.textContent).not.toContain('Red Hand Akimbo');

      // Switch to clean track -> [E] clears cleanly
      fbMock.titleformat.eval.mockResolvedValueOnce({
        success: true,
        result: '',
      });
      const cleanTrack = makeTrack({
        path: 'C:\\Music\\Radiohead\\In Rainbows\\03 Nude.flac',
        title: 'Nude',
        artist: 'Radiohead',
        album: 'In Rainbows',
        date: '2007',
      });
      rerender(
        <PlayerBar
          player={makePlayer({ track: cleanTrack })}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(container.querySelector('.explicit-badge.pb-explicit')).toBeNull();
      });
      expect(meta.querySelector('.pb-album-kicker-name')?.textContent).toBe('In Rainbows');
      expect(meta.querySelector('.pb-album-kicker-year')?.textContent).toBe('· 2007');
      expect(meta.querySelector('.pb-track-title')?.textContent).toBe('Nude');
      expect(meta.querySelector('.pb-track-artist')?.textContent).toBe('Radiohead');
    });

    it('handles partial metadata without orphan separators, keeps empty/stopped state intact, and preserves all left-zone actions without nested buttons', async () => {
      const user = userEvent.setup();
      fbMock.titleformat.eval.mockResolvedValue({ success: true, result: '' });

      const onOpenNowPlaying = vi.fn();
      const onPreloadNowPlaying = vi.fn();

      // 1) Album without year -> album only, no orphan "·", no [E]
      const { container, rerender } = render(
        <PlayerBar
          player={makePlayer({
            track: makeTrack({
              path: 'C:\\Music\\Partial\\NoYear.flac',
              album: 'Untitled Sessions',
              date: '',
              title: 'PASIEMPRE (feat. Myke Towers, Omar Courtz & Arca)',
              artist: 'Tainy',
            }),
          })}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={onOpenNowPlaying}
          onPreloadNowPlaying={onPreloadNowPlaying}
          onOpenSettings={vi.fn()}
        />,
      );

      expect(container.querySelector('.pb-album-kicker-name')?.textContent).toBe(
        'Untitled Sessions',
      );
      expect(container.querySelector('.pb-album-kicker-year')).toBeNull();
      expect(container.querySelector('.pb-album-kicker')?.textContent).not.toContain('·');
      expect(container.querySelector('.explicit-badge.pb-explicit')).toBeNull();
      expect(container.querySelector('.pb-track-artist')?.textContent).toBe('Tainy');

      // Left-zone interactive actions preserved & zero nested <button>
      const leftZone = container.querySelector<HTMLDivElement>('.pb-left')!;
      expect(leftZone.querySelectorAll('button button')).toHaveLength(0);
      const coverBtn = leftZone.querySelector<HTMLButtonElement>('.pb-cover-btn')!;
      fireEvent.pointerEnter(coverBtn);
      fireEvent.focus(coverBtn);
      expect(onPreloadNowPlaying).toHaveBeenCalledTimes(2);
      await user.click(coverBtn);
      expect(onOpenNowPlaying).toHaveBeenCalledTimes(1);
      fireEvent.contextMenu(leftZone);
      expect(fbMock.menu.showNativePopup).toHaveBeenCalledWith({ mode: 'nowPlaying' });

      // 2) Year without album -> year only, no orphan "·"
      rerender(
        <PlayerBar
          player={makePlayer({
            track: makeTrack({
              path: 'C:\\Music\\Partial\\YearOnly.flac',
              album: '',
              date: '2024',
              title: 'Loose Single',
              artist: 'Solo Artist',
            }),
          })}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={onOpenNowPlaying}
          onPreloadNowPlaying={onPreloadNowPlaying}
          onOpenSettings={vi.fn()}
        />,
      );
      expect(container.querySelector('.pb-album-kicker-name')).toBeNull();
      expect(container.querySelector('.pb-album-kicker-year')?.textContent).toBe('2024');
      expect(container.querySelector('.pb-album-kicker')?.textContent).not.toContain('·');

      // 3) Neither album nor year -> no kicker rendered
      rerender(
        <PlayerBar
          player={makePlayer({
            track: makeTrack({
              path: 'C:\\Music\\Partial\\NoKicker.flac',
              album: '',
              date: '',
              title: 'Demo Track',
              artist: 'Demo Artist',
            }),
          })}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={onOpenNowPlaying}
          onPreloadNowPlaying={onPreloadNowPlaying}
          onOpenSettings={vi.fn()}
        />,
      );
      expect(container.querySelector('.pb-album-kicker')).toBeNull();

      // 4) Empty/stopped state (track: null) preserved intact
      rerender(
        <PlayerBar
          player={makePlayer({ state: 'stopped', track: null })}
          cacheVersion={0}
          audioConsoleOpen={false}
          onToggleAudioConsole={vi.fn()}
          outputPopoverRequest={null}
          onConsumeOutputPopoverRequest={vi.fn()}
          onOpenNowPlaying={onOpenNowPlaying}
          onPreloadNowPlaying={onPreloadNowPlaying}
          onOpenSettings={vi.fn()}
        />,
      );
      expect(container.querySelector('.pb-album-kicker')).toBeNull();
      expect(container.querySelector('.explicit-badge.pb-explicit')).toBeNull();
      expect(container.querySelector('.pb-track-title')?.textContent).toBe('Ready to play');
      expect(container.querySelector('.pb-track-artist')?.textContent).toBe(
        'foobar2000 Portable x64',
      );
    });

    it('enforces Now Playing typographic & WCAG AA token parity, integer-px compact scale & micro [E] badge, narrow-breakpoint hierarchy coherence, ellipsis/badge flex guards, zero hover underline, and intact .player-bar glass in playerbar.css', () => {
      const playerbarCss = readFileSync(path.resolve(__dirname, '../styles/playerbar.css'), 'utf8');
      const nowPlayingCss = readFileSync(
        path.resolve(__dirname, '../styles/now-playing.css'),
        'utf8',
      );
      const albumCss = readFileSync(path.resolve(__dirname, '../styles/album.css'), 'utf8');
      const parseRules = (css: string) => {
        const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
        const out: Array<{ selector: string; body: string }> = [];
        const re = /([^{}@]+)\{([^{}]+)\}/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(stripped)) !== null) {
          out.push({
            selector: m[1].trim().replace(/\s+/g, ' '),
            body: m[2].trim(),
          });
        }
        return out;
      };
      const parsePx = (body: string, prop: string): number => {
        const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9.]+)px\\b`, 'i').exec(body);
        expect(m, `Expected ${prop} in px within "${body}"`).not.toBeNull();
        return Number(m![1]);
      };
      const parseNum = (body: string, prop: string): number => {
        const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9.]+)\\s*(?:;|$)`, 'i').exec(body);
        expect(m, `Expected numeric ${prop} within "${body}"`).not.toBeNull();
        return Number(m![1]);
      };

      const pbBlocks = parseRules(playerbarCss);
      const npBlocks = parseRules(nowPlayingCss);
      const albumBlocks = parseRules(albumCss);
      const pbRule = (sel: string) => pbBlocks.find((b) => b.selector === sel);
      const npRule = (sel: string) => npBlocks.find((b) => b.selector === sel);

      const pbLeft = pbRule('.pb-left')!;
      const pbCover = pbRule('.pb-cover')!;
      const pbMeta = pbRule('.pb-track-meta')!;
      const pbKicker = pbRule('.pb-album-kicker')!;
      const pbKickerName = pbRule('.pb-album-kicker-name')!;
      const pbKickerYear = pbRule('.pb-album-kicker-year')!;
      const pbTitleRow = pbRule('.pb-track-title-row')!;
      const pbTitle = pbRule('.pb-track-title')!;
      const pbExplicit = pbRule('.pb-explicit')!;
      const pbArtist = pbRule('.pb-track-artist')!;

      for (const r of [
        pbLeft,
        pbCover,
        pbMeta,
        pbKicker,
        pbKickerName,
        pbKickerYear,
        pbTitleRow,
        pbTitle,
        pbExplicit,
        pbArtist,
      ]) {
        expect(r).toBeDefined();
      }

      // Bloque 19.2: Integer-px downscaled typography (9/10/12), strict kicker < artist < title with title - artist >= 2px,
      // open vertical breathing room (gap >= 2px), and stack strictly shorter than .pb-cover (46px) & Bloque 19.1 (44px)
      for (const r of [pbMeta, pbKicker, pbTitleRow, pbTitle, pbExplicit, pbArtist]) {
        expect(r.body, `Fractional px found in ${r.selector}`).not.toMatch(/\d+\.\d+px\b/);
      }

      const coverH = parsePx(pbCover.body, 'height');
      const metaGap = parsePx(pbMeta.body, 'gap');
      const kickerFs = parsePx(pbKicker.body, 'font-size');
      const kickerLh = parseNum(pbKicker.body, 'line-height');
      const titleFs = parsePx(pbTitle.body, 'font-size');
      const titleLh = parseNum(pbTitle.body, 'line-height');
      const artistFs = parsePx(pbArtist.body, 'font-size');
      const artistLh = parseNum(pbArtist.body, 'line-height');

      expect(Number.isInteger(kickerFs)).toBe(true);
      expect(Number.isInteger(artistFs)).toBe(true);
      expect(Number.isInteger(titleFs)).toBe(true);
      expect(Number.isInteger(metaGap)).toBe(true);
      expect(kickerFs).toBeGreaterThanOrEqual(9);
      expect(kickerFs).toBe(9);
      expect(artistFs).toBe(10);
      expect(titleFs).toBe(12);
      expect(kickerFs).toBeLessThan(artistFs);
      expect(artistFs).toBeLessThan(titleFs);
      expect(titleFs - artistFs).toBeGreaterThanOrEqual(2);
      expect(metaGap).toBeGreaterThanOrEqual(2);

      // Descender-safe line-heights (>= 1.2 + padding-block: 1px) and total stack height strictly below .pb-cover (46px)
      expect(kickerLh).toBeGreaterThanOrEqual(1.2);
      expect(titleLh).toBeGreaterThanOrEqual(1.2);
      expect(artistLh).toBeGreaterThanOrEqual(1.2);
      const totalStackH =
        kickerFs * kickerLh + titleFs * titleLh + artistFs * artistLh + 2 * metaGap;
      expect(totalStackH).toBeLessThan(44);
      expect(totalStackH).toBeLessThan(coverH);

      // Bloque 19.2: Integer-px micro [E] badge respecting 100% DPI floors (box >= 11px, glyph >= 8px)
      const baseExplicit = albumBlocks.find((b) => b.selector === '.explicit-badge')!;
      expect(baseExplicit).toBeDefined();
      const baseBadgeW = parsePx(baseExplicit.body, 'width');
      const baseBadgeH = parsePx(baseExplicit.body, 'height');
      const baseBadgeFs = parsePx(baseExplicit.body, 'font-size');

      const pbBadgeW = parsePx(pbExplicit.body, 'width');
      const pbBadgeH = parsePx(pbExplicit.body, 'height');
      const pbBadgeFs = parsePx(pbExplicit.body, 'font-size');
      const pbBadgeRadius = parsePx(pbExplicit.body, 'border-radius');
      const titleRowGap = parsePx(pbTitleRow.body, 'gap');

      expect(Number.isInteger(pbBadgeW)).toBe(true);
      expect(Number.isInteger(pbBadgeH)).toBe(true);
      expect(Number.isInteger(pbBadgeFs)).toBe(true);
      expect(Number.isInteger(pbBadgeRadius)).toBe(true);
      expect(Number.isInteger(titleRowGap)).toBe(true);
      expect(pbBadgeW).toBeGreaterThanOrEqual(11);
      expect(pbBadgeH).toBeGreaterThanOrEqual(11);
      expect(pbBadgeFs).toBeGreaterThanOrEqual(8);
      expect(pbBadgeW).toBe(11);
      expect(pbBadgeH).toBe(11);
      expect(pbBadgeFs).toBe(8);
      expect(pbBadgeRadius).toBe(2);
      expect(titleRowGap).toBe(4);
      expect(pbBadgeW).toBeLessThan(baseBadgeW);
      expect(pbBadgeH).toBeLessThan(baseBadgeH);
      expect(pbBadgeFs).toBeLessThan(baseBadgeFs);
      expect(pbBadgeH).toBeLessThan(titleFs);
      expect(pbBadgeH).toBeLessThan(titleFs * titleLh);

      // Narrow breakpoint audit: any @media (max-width: ...) in playerbar.css must preserve integer px,
      // kicker < artist < title, descender-safe line-heights, and clean fit (with <= 42px cover safety clause)
      const strippedPb = playerbarCss.replace(/\/\*[\s\S]*?\*\//g, '');
      const mediaRe = /@media\s*\([^)]*max-width\s*:[^)]*\)\s*\{/gi;
      let mm: RegExpExecArray | null;
      while ((mm = mediaRe.exec(strippedPb)) !== null) {
        const open = mm.index + mm[0].length - 1;
        let depth = 1;
        let cursor = open + 1;
        while (cursor < strippedPb.length && depth > 0) {
          if (strippedPb[cursor] === '{') depth++;
          else if (strippedPb[cursor] === '}') depth--;
          cursor++;
        }
        const mediaInner = strippedPb.slice(open + 1, cursor - 1);
        const mediaRules = parseRules(mediaInner);
        const getEffectivePx = (sel: string, prop: string, fallback: number): number => {
          const hit = mediaRules.find((r) => r.selector === sel);
          if (!hit) return fallback;
          expect(hit.body, `Fractional px in ${mm![0]} ${sel}`).not.toMatch(/\d+\.\d+px\b/);
          const found = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9.]+)px\\b`, 'i').exec(hit.body);
          return found ? Number(found[1]) : fallback;
        };
        const getEffectiveNum = (sel: string, prop: string, fallback: number): number => {
          const hit = mediaRules.find((r) => r.selector === sel);
          if (!hit) return fallback;
          const found = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9.]+)\\s*(?:;|$)`, 'i').exec(
            hit.body,
          );
          return found ? Number(found[1]) : fallback;
        };
        const effCoverH = getEffectivePx('.pb-cover', 'height', coverH);
        const effGap = getEffectivePx('.pb-track-meta', 'gap', metaGap);
        const effKickerFs = getEffectivePx('.pb-album-kicker', 'font-size', kickerFs);
        const effArtistFs = getEffectivePx('.pb-track-artist', 'font-size', artistFs);
        const effTitleFs = getEffectivePx('.pb-track-title', 'font-size', titleFs);
        const effKickerLh = getEffectiveNum('.pb-album-kicker', 'line-height', kickerLh);
        const effTitleLh = getEffectiveNum('.pb-track-title', 'line-height', titleLh);
        const effArtistLh = getEffectiveNum('.pb-track-artist', 'line-height', artistLh);
        const effStackH =
          effKickerFs * effKickerLh +
          effTitleFs * effTitleLh +
          effArtistFs * effArtistLh +
          2 * effGap;
        expect(effKickerFs).toBeGreaterThanOrEqual(9);
        expect(effKickerFs).toBeLessThan(effArtistFs);
        expect(effArtistFs).toBeLessThan(effTitleFs);
        expect(effKickerLh).toBeGreaterThanOrEqual(1.2);
        expect(effTitleLh).toBeGreaterThanOrEqual(1.2);
        expect(effArtistLh).toBeGreaterThanOrEqual(1.2);
        if (effCoverH <= 42) {
          expect(effGap).toBeGreaterThanOrEqual(1);
          expect(effStackH).toBeLessThanOrEqual(72);
        } else {
          expect(effGap).toBeGreaterThanOrEqual(2);
          expect(effStackH).toBeLessThan(effCoverH);
        }
      }

      // Compact PlayerBar typographic calibration & WCAG AA monochrome hierarchy (>= 4.5:1 over var(--popover-glass-bg) atop #ffffff)
      const npTitle = npRule('.np-title')!;
      const npExplicit = npRule('.np-explicit')!;

      for (const prop of [
        'font-family: inherit;',
        'font-weight: 500;',
        'letter-spacing: 0;',
        'color: var(--text-secondary);',
        'opacity: 1;',
      ]) {
        expect(pbKicker.body).toContain(prop);
      }
      expect(pbKickerYear.body).toContain('opacity: 0.85;');
      expect(pbKickerYear.body).toContain('flex-shrink: 0;');

      for (const prop of [
        'font-family: inherit;',
        'font-weight: 700;',
        'color: var(--bitperfect);',
        'opacity: 1;',
      ]) {
        expect(npTitle.body).toContain(prop);
        expect(pbTitle.body).toContain(prop);
      }
      expect(pbTitle.body).toContain('letter-spacing: -0.005em;');

      for (const prop of [
        'background: color-mix(in srgb, var(--bitperfect) 82%, transparent);',
        'color: var(--bg-base);',
        'opacity: 1;',
      ]) {
        expect(npExplicit.body).toContain(prop);
        expect(pbExplicit.body).toContain(prop);
      }
      expect(pbExplicit.body).toContain('flex-shrink: 0;');

      for (const prop of [
        'font-family: inherit;',
        'font-weight: 400;',
        'letter-spacing: 0;',
        'color: color-mix(in srgb, var(--text-primary) 70%, transparent);',
        'opacity: 1;',
      ]) {
        expect(pbArtist.body).toContain(prop);
      }

      // Ellipsis, flex shrink/truncation safety, and descender protection
      expect(pbTitleRow.body).toContain('display: flex;');
      expect(pbTitleRow.body).toContain('min-width: 0;');
      expect(pbTitle.body).toContain('flex: 0 1 auto;');
      expect(pbKickerName.body).toContain('flex: 0 1 auto;');
      for (const r of [pbKickerName, pbTitle, pbArtist]) {
        expect(r.body).toContain('min-width: 0;');
        expect(r.body).toContain('overflow: hidden;');
        expect(r.body).toContain('text-overflow: ellipsis;');
        expect(r.body).toContain('white-space: nowrap;');
        expect(r.body).toContain('padding-block: 1px;');
      }

      // Focus-visible protection: .pb-left & .player-bar never clip outlines with overflow: hidden
      expect(pbLeft.body).not.toMatch(/overflow\s*:\s*hidden/i);
      expect(pbMeta.body).not.toMatch(/overflow\s*:\s*hidden/i);
      const pbRoot = pbRule('.player-bar')!;
      const pbBefore = pbRule('.player-bar::before')!;
      expect(pbRoot.body).not.toMatch(/overflow\s*:\s*hidden/i);
      expect(pbBefore.body).toContain('background: var(--popover-glass-bg);');
      expect(pbBefore.body).toContain('backdrop-filter: var(--popover-glass-blur);');

      // Zero hover underline in playerbar.css & zero numeric color literals / !important in new metadata rules
      expect(playerbarCss).not.toMatch(/text-decoration\s*:\s*underline/i);
      for (const r of [
        pbMeta,
        pbKicker,
        pbKickerName,
        pbKickerYear,
        pbTitleRow,
        pbTitle,
        pbExplicit,
        pbArtist,
      ]) {
        expect(r.body).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(\s*\d/);
        expect(r.body).not.toContain('!important');
      }
    });
  });

  describe('Bloque 21 / 21.1 Library dropdown smoked glass, AlbumDetail sticky glass & Settings divider isolation', () => {
    function extractRuleBlocks(css: string): Array<{ selector: string; body: string }> {
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
      const blocks: Array<{ selector: string; body: string }> = [];
      const re = /([^{}@]+)\{([^{}]+)\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(stripped)) !== null) {
        blocks.push({
          selector: m[1].trim().replace(/\s+/g, ' '),
          body: m[2].trim(),
        });
      }
      return blocks;
    }

    it('enables real smoked obsidian glass on Library Sort & Display Options outer shells decoupled from inner -scroll wrappers, preserves Sidebar 1:1 glass parity and WCAG AA contrast on white covers, and keeps 0 Backdrop Roots', () => {
      const libraryCss = readFileSync(path.resolve(__dirname, '../styles/library.css'), 'utf8');
      const sidebarCss = readFileSync(path.resolve(__dirname, '../styles/sidebar.css'), 'utf8');
      const desktopExtCss = readFileSync(
        path.resolve(__dirname, '../styles/desktop-extensions.css'),
        'utf8',
      );
      const baseCss = readFileSync(path.resolve(__dirname, '../styles/base.css'), 'utf8');
      const playerbarCss = readFileSync(path.resolve(__dirname, '../styles/playerbar.css'), 'utf8');

      const libBlocks = extractRuleBlocks(libraryCss);
      const sbBlocks = extractRuleBlocks(sidebarCss);
      const libRule = (sel: string) => libBlocks.find((b) => b.selector === sel);
      const sbRule = (sel: string) => sbBlocks.find((b) => b.selector === sel);

      // 1) Outer shells declare real smoked obsidian glass with overflow: hidden; isolation: isolate and 0 overflow-y: auto
      for (const sel of ['.sort-dropdown-menu', '.view-options-menu']) {
        const rule = libRule(sel);
        expect(rule, `Expected ${sel} in library.css`).toBeDefined();
        expect(rule!.body).toContain('overflow: hidden;');
        expect(rule!.body).toContain('isolation: isolate;');
        expect(rule!.body).toContain('background: var(--popover-glass-bg);');
        expect(rule!.body).toContain('backdrop-filter: var(--popover-glass-blur);');
        expect(rule!.body).toContain('-webkit-backdrop-filter: var(--popover-glass-blur);');
        expect(rule!.body).toContain('border: 1px solid var(--popover-glass-border);');
        expect(rule!.body).toContain('box-shadow: var(--popover-glass-shadow);');
        expect(rule!.body).not.toMatch(/overflow-y\s*:\s*(?:auto|scroll)/i);
        expect(rule!.body).not.toMatch(/max-height\s*:/i);
        expect(rule!.body).not.toMatch(/var\(--surface-menu\)/);
        expect(rule!.body).not.toMatch(/will-change\s*:/i);
        expect(rule!.body).not.toContain('!important');
      }

      // Inner scroll wrappers own max-height, overflow-y: auto, flex column layout, gap, focus-safe padding, and transparent background (0 backdrop-filter)
      const sortScroll = libRule('.sort-dropdown-menu-scroll');
      const viewScroll = libRule('.view-options-menu-scroll');
      expect(sortScroll).toBeDefined();
      expect(viewScroll).toBeDefined();
      for (const rule of [sortScroll!, viewScroll!]) {
        expect(rule.body).toContain('max-height: calc(100vh - var(--playerbar-offset) - 120px);');
        expect(rule.body).toContain('overflow-y: auto;');
        expect(rule.body).toContain('display: flex;');
        expect(rule.body).toContain('flex-direction: column;');
        expect(rule.body).toContain('background: transparent;');
        expect(rule.body).not.toMatch(/(?:-webkit-)?backdrop-filter\s*:/i);
      }
      expect(sortScroll!.body).toContain('gap: 2px;');
      expect(sortScroll!.body).toContain('padding: 6px;');
      expect(viewScroll!.body).toContain('gap: 10px;');
      expect(viewScroll!.body).toContain('padding: 12px;');
      expect(libRule('.sort-dropdown-option')!.body).toContain('flex-shrink: 0;');

      // Zero backdrop-filter + overflow-y: auto co-located in any selector in library.css & zero cascade overrides in desktop-extensions.css
      for (const block of libBlocks) {
        if (/(?:-webkit-)?backdrop-filter\s*:/i.test(block.body)) {
          expect(block.body, `backdrop-filter + scroll on ${block.selector}`).not.toMatch(
            /overflow-y\s*:\s*(?:auto|scroll)/i,
          );
        }
      }
      expect(desktopExtCss).not.toMatch(
        /\.(?:sort-dropdown-menu|view-options-menu|sidebar-cat-menu)\b/,
      );

      // 2) Zero blocking Chromium Backdrop Roots in resting Library & Sidebar ancestor chains
      for (const ancSel of [
        '.library-stage',
        '.library-container',
        '.library-body-wrap',
        '.library-scroll',
        '.library-grid-header',
        '.library-subbar',
        '.library-subbar-right',
        '.sort-dropdown',
        '.view-options-wrap',
      ]) {
        const anc = libRule(ancSel);
        expect(anc, `Expected Library ancestor ${ancSel}`).toBeDefined();
        expect(anc!.body).not.toMatch(
          /\b(?:opacity|filter|backdrop-filter|-webkit-backdrop-filter|mask-image|-webkit-mask-image|clip-path|mix-blend-mode|will-change)\s*:/i,
        );
        expect(anc!.body).not.toMatch(/\bcontain\s*:\s*(?:paint|strict|content)/i);
      }

      // 3) WCAG AA contrast tokens (>= 4.5:1 text & >= 3:1 Artwork Scale rail / Pure Art switch) over #ffffff
      expect(libRule('.view-opt-label')!.body).toContain('color: var(--text-secondary);');
      expect(libRule('.view-opt-val')!.body).toContain(
        'color: color-mix(in srgb, var(--text-primary) 78%, transparent);',
      );
      expect(libRule('.view-opt-segment')!.body).toContain(
        'background: color-mix(in srgb, var(--bg-base) 38%, transparent);',
      );
      expect(libRule('.view-opt-seg-btn')!.body).toContain('color: var(--text-secondary);');
      expect(libRule('.view-opt-seg-btn.is-active')!.body).toContain(
        'background: color-mix(in srgb, var(--text-primary) 14%, transparent);',
      );
      expect(libRule('.view-opt-seg-btn.is-active')!.body).toContain('color: var(--bitperfect);');
      expect(libRule('.view-opt-slider .thin-slider-rail')!.body).toContain(
        'background: color-mix(in srgb, var(--text-primary) 38%, transparent);',
      );
      expect(
        libRule(
          '.view-opt-slider:hover .thin-slider-rail, .view-opt-slider.is-dragging .thin-slider-rail, .view-opt-slider:focus-visible .thin-slider-rail',
        )!.body,
      ).toContain('background: color-mix(in srgb, var(--text-primary) 48%, transparent);');
      expect(libRule('.view-opt-slider .thin-slider-fill')!.body).toContain(
        'background: var(--bitperfect);',
      );
      expect(libRule('.view-opt-toggle-sub')!.body).toContain('color: var(--text-secondary);');
      expect(libRule('.view-switch')!.body).toContain(
        'background: color-mix(in srgb, var(--text-primary) 40%, transparent);',
      );
      expect(libRule('.view-switch.is-on')!.body).toContain(
        'background: color-mix(in srgb, var(--text-primary) 88%, transparent);',
      );
      expect(libRule('.view-switch-thumb')!.body).toContain('background: var(--bitperfect);');
      expect(libRule('.view-switch.is-on .view-switch-thumb')!.body).toContain(
        'background: var(--bg-base);',
      );

      // 4) Sidebar .sidebar-cat-menu keeps 1:1 glass parity, 0 backdrop-filter on .sidebar / .sidebar::before, and WCAG AA counters
      const sbBackdrop = sbBlocks.filter((b) => /(?:-webkit-)?backdrop-filter\s*:/i.test(b.body));
      expect(sbBackdrop.map((b) => b.selector)).toEqual(['.sidebar-cat-menu']);
      expect(sbRule('.sidebar')!.body).not.toMatch(/backdrop-filter/i);
      expect(sbRule('.sidebar::before')).toBeUndefined();
      expect(sbRule('.sidebar-cat-menu-scroll')!.body).not.toMatch(/background|backdrop-filter/i);
      expect(sbRule('.sidebar-cat-option-count')!.body).toContain('color: var(--text-secondary);');
      expect(
        sbRule(
          '.sidebar-cat-option:hover .sidebar-cat-option-count, .sidebar-cat-option.is-selected .sidebar-cat-option-count',
        )!.body,
      ).toContain('color: color-mix(in srgb, var(--text-primary) 78%, transparent);');

      // 5) Base tokens, PlayerBar glass, Recently Added fades, and zero bottom masks stay intact
      expect(baseCss).toContain(
        '--popover-glass-bg: color-mix(in srgb, var(--bg-base) 84%, transparent);',
      );
      expect(playerbarCss).toContain('backdrop-filter: var(--popover-glass-blur);');
      expect(libRule('.library-scroll')!.body).not.toMatch(/mask-image\s*:/i);
      expect(sbRule('.sidebar-list')!.body).not.toMatch(/mask-image:[^;]*--playerbar-offset/s);
      expect(libraryCss).toMatch(
        /\.lib-recent-rail\[data-fade-right='true'\]\s*\{[^}]*mask-image:/s,
      );
    });

    it('renders .sort-dropdown-menu > .sort-dropdown-menu-scroll with valid listbox->option ARIA hierarchy and .view-options-menu > .view-options-menu-scroll in LibrarySubbar', async () => {
      const user = userEvent.setup();
      const onSortModeChange = vi.fn();
      const onReloadLibrary = vi.fn();
      const album = makeAlbum();

      const { container } = render(
        <LibraryView
          albums={[album]}
          recentAlbums={[]}
          totalTracks={1}
          matchingTracks={[]}
          searchQuery=""
          activeFilter={null}
          onClearFilter={vi.fn()}
          sortMode="album-asc"
          onSortModeChange={onSortModeChange}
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
          onReloadLibrary={onReloadLibrary}
        />,
      );

      // 1) Sort dropdown: outer glass shell + inner scroll listbox directly owning option buttons
      await user.click(screen.getByRole('button', { name: /Album \(A–Z\)/i }));
      const sortShell = container.querySelector('.sort-dropdown-menu')!;
      expect(sortShell).not.toBeNull();
      expect(sortShell.getAttribute('role')).toBeNull();

      const sortScroll = sortShell.querySelector(':scope > .sort-dropdown-menu-scroll')!;
      expect(sortScroll).not.toBeNull();
      expect(sortScroll).toHaveAttribute('role', 'listbox');
      expect(sortScroll).toHaveAttribute('aria-label', 'Sort albums');

      const directOptions = Array.from(sortScroll.querySelectorAll(':scope > [role="option"]'));
      expect(directOptions).toHaveLength(4);
      expect(directOptions[0]).toHaveAttribute('aria-selected', 'true');

      await user.click(screen.getByRole('option', { name: 'Year (Newest)' }));
      expect(onSortModeChange).toHaveBeenCalledWith('year-desc');
      expect(container.querySelector('.sort-dropdown-menu')).toBeNull();

      // 2) Display Options popover: outer glass dialog shell + inner scroll wrapper
      await user.click(screen.getByRole('button', { name: 'View options' }));
      const viewShell = container.querySelector('.view-options-menu')!;
      expect(viewShell).not.toBeNull();
      expect(viewShell).toHaveAttribute('role', 'dialog');
      expect(viewShell).toHaveAttribute('aria-label', 'View options');

      const viewScroll = viewShell.querySelector(':scope > .view-options-menu-scroll')!;
      expect(viewScroll).not.toBeNull();
      expect(viewScroll.querySelector('[role="switch"]')).not.toBeNull();

      await user.click(screen.getByRole('button', { name: 'Reload Library' }));
      expect(onReloadLibrary).toHaveBeenCalledTimes(1);
      expect(container.querySelector('.view-options-menu')).toBeNull();
    });

    it('applies 1:1 smoked glass via sibling ::before on AlbumDetailPanel sticky bar above track rows with 0 root Backdrop Roots, and removes duplicate Settings top divider without touching shared modal selectors', () => {
      const albumCss = readFileSync(path.resolve(__dirname, '../styles/album.css'), 'utf8');
      const modalsCss = readFileSync(path.resolve(__dirname, '../styles/modals.css'), 'utf8');

      const albumBlocks = extractRuleBlocks(albumCss);
      const modalBlocks = extractRuleBlocks(modalsCss);
      const albumRule = (sel: string) => albumBlocks.find((b) => b.selector === sel);
      const modalRule = (sel: string) => modalBlocks.find((b) => b.selector === sel);

      // 1) AlbumDetailPanel sticky bar: transparent isolated root strictly above track rows, 0 Backdrop Roots / overflow: hidden
      const barRoot = albumRule('.album-page-bar')!;
      const barBefore = albumRule('.album-page-bar::before')!;
      const barScrolledBefore = albumRule('.album-page-bar.is-scrolled::before')!;
      const albumEntered = albumRule(".album-page[data-presence='entered']")!;
      const albumScroll = albumRule('.album-page-scroll')!;
      const trackRow = albumRule('.apple-track-row')!;

      expect(barRoot).toBeDefined();
      expect(barBefore).toBeDefined();
      expect(barScrolledBefore).toBeDefined();
      expect(albumEntered).toBeDefined();

      expect(barRoot.body).toContain('background: transparent;');
      expect(barRoot.body).toContain('isolation: isolate;');
      expect(barRoot.body).toContain('z-index: 15;');
      expect(barRoot.body).not.toMatch(
        /\b(?:backdrop-filter|-webkit-backdrop-filter|overflow\s*:\s*hidden|filter|mask-image|clip-path|mix-blend-mode|will-change)\s*:/i,
      );
      expect(trackRow.body).not.toMatch(/z-index\s*:/i);
      expect(albumScroll.body).toContain(
        'padding: 104px 40px calc(var(--playerbar-offset) + 48px);',
      );
      expect(albumEntered.body).toContain('transform: none;');

      // Sibling ::before holds 1:1 --popover-glass-* parity, hairline inner glow only (0 outer shadow), GPU-only opacity transition
      expect(barBefore.body).toContain("content: '';");
      expect(barBefore.body).toContain('position: absolute;');
      expect(barBefore.body).toContain('inset: 0;');
      expect(barBefore.body).toContain('z-index: -1;');
      expect(barBefore.body).toContain('pointer-events: none;');
      expect(barBefore.body).toContain('background: var(--popover-glass-bg);');
      expect(barBefore.body).toContain('backdrop-filter: var(--popover-glass-blur);');
      expect(barBefore.body).toContain('-webkit-backdrop-filter: var(--popover-glass-blur);');
      expect(barBefore.body).toContain('border-bottom: 1px solid var(--popover-glass-border);');
      expect(barBefore.body).toContain(
        'box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--text-primary) 9%, transparent);',
      );
      expect(barBefore.body).toContain('opacity: 0;');
      expect(barBefore.body).toContain(
        'transition: opacity var(--motion-silky) var(--ease-silky);',
      );
      expect(barBefore.body).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(\s*\d/);
      expect(barScrolledBefore.body).toContain('opacity: 1;');
      expect(albumRule('.album-page-bar.is-scrolled')).toBeUndefined();
      expect(albumCss).toMatch(
        /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\.album-page-bar::before\s*\{[^}]*transition:\s*none;/s,
      );

      // 2) Settings isolated single divider: keep tab bar hairline, remove duplicate border-top on Settings lists only, preserve row dividers & shared modal selectors
      const settingsHeader = modalRule('.settings-modal-card .modal-header--compact')!;
      const settingsBody = modalRule('.settings-modal-body')!;
      const settingsRows = modalRule('.settings-modal-card .settings-rows')!;
      const settingsTools = modalRule('.settings-modal-card .settings-tool-list')!;
      const shortcutsGroups = modalRule('.settings-modal-card .shortcuts-groups')!;
      const settingsRow = modalRule('.settings-row')!;
      const settingsToolRow = modalRule('.settings-tool-row')!;
      const sharedHeader = modalRule('.modal-header')!;
      const metadataHeader = modalRule('.metadata-modal-card .modal-header')!;

      expect(settingsHeader.body).toContain('padding: 6px 14px 0 22px;');
      expect(settingsHeader.body).toContain('border-bottom: 1px solid var(--border-hairline);');
      expect(settingsBody.body).toContain('padding: 6px 22px 22px;');
      expect(settingsRows.body).toContain('border-top: none;');
      expect(settingsTools.body).toContain('border-top: none;');
      expect(shortcutsGroups.body).toContain('padding-top: 10px;');
      expect(settingsRow.body).toContain('border-bottom: 1px solid var(--border-hairline);');
      expect(settingsToolRow.body).toContain('border-bottom: 1px solid var(--border-hairline);');

      // Shared .modal-header & Track Tag Editor (.metadata-modal-card .modal-header) stay untouched
      expect(sharedHeader.body).toContain('padding: 20px 22px 16px;');
      expect(sharedHeader.body).toContain(
        'border-bottom: 1px solid var(--border-floating-subtle);',
      );
      expect(metadataHeader.body).toContain('border-bottom-color: var(--border-hairline);');
    });
  });

  describe('Bloque 22: Up Next / Audio Output clearance above PlayerBar & inline YouTube-style PlayerBar volume tray', () => {
    function extractRuleBlocks(css: string): Array<{ selector: string; body: string }> {
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
      const blocks: Array<{ selector: string; body: string }> = [];
      const re = /([^{}@]+)\{([^{}]+)\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(stripped)) !== null) {
        blocks.push({
          selector: m[1].trim().replace(/\s+/g, ' '),
          body: m[2].trim(),
        });
      }
      return blocks;
    }

    it('expands PlayerBar volume inline on speaker click, toggles Mute/Unmute without closing, dismisses on second click / outside click / Escape, and enforces mutual exclusion with Up Next & Audio Output', async () => {
      const user = userEvent.setup();
      syncVolumeState({ volume: 72, volumeDb: -6.5, isMuted: false });

      const setVolume = vi.fn(async (next: number) => {
        syncVolumeState({ volume: next, volumeDb: next === 100 ? 0 : -5.0, isMuted: false });
      });
      const toggleMute = vi.fn(async () => {
        const prev =
          document.querySelector('.pb-vol-mute-btn')?.getAttribute('aria-pressed') === 'true';
        syncVolumeState({ volume: 72, volumeDb: -6.5, isMuted: !prev });
      });
      const setBitPerfectVolume = vi.fn(async () => {
        syncVolumeState({ volume: 100, volumeDb: 0, isMuted: false });
        return true;
      });

      const player: PlaybackHookResult = {
        ...makePlayer(),
        setVolume,
        toggleMute,
        setBitPerfectVolume,
      };

      const { container } = render(
        <div>
          <button type="button" data-testid="outside-target">
            Outside
          </button>
          <PlayerBar
            player={player}
            cacheVersion={0}
            audioConsoleOpen={false}
            onToggleAudioConsole={vi.fn()}
            outputPopoverRequest={null}
            onConsumeOutputPopoverRequest={vi.fn()}
            onOpenNowPlaying={vi.fn()}
            onOpenSettings={vi.fn()}
          />
        </div>,
      );

      const speakerBtn = screen.getByRole('button', { name: 'Volume' });
      expect(speakerBtn).toHaveAttribute('type', 'button');
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'false');
      expect(container.querySelector('.pb-volume-tray')).toBeNull();
      expect(container.querySelector('.pb-volume-popover')).toBeNull();

      // 1) Click speaker -> opens inline tray with Mute, slider, and dB readout
      await user.click(speakerBtn);
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'true');
      const tray = container.querySelector<HTMLDivElement>('.pb-volume-tray');
      expect(tray).not.toBeNull();
      expect(tray).toHaveAttribute('role', 'group');
      expect(container.querySelector('.pb-volume-popover')).toBeNull();

      const slider = screen.getByRole('slider', { name: 'Volume' });
      expect(slider).toHaveAttribute('aria-valuenow', '72');
      fireEvent.keyDown(slider, { key: 'ArrowRight' });
      expect(setVolume).toHaveBeenCalledWith(73);

      // Mouse wheel on volume wrap steps volume
      fireEvent.wheel(container.querySelector('.pb-volume-wrap')!, { deltaY: -100 });
      expect(setVolume).toHaveBeenCalled();

      // 2) Clicking Mute/Unmute inside the inline tray toggles mute WITHOUT closing the tray
      const muteBtn = screen.getByRole('button', { name: 'Mute' });
      expect(muteBtn).toHaveAttribute('type', 'button');
      await user.click(muteBtn);
      expect(toggleMute).toHaveBeenCalledTimes(1);
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'true');
      expect(container.querySelector('.pb-volume-tray')).not.toBeNull();
      expect(screen.getByRole('button', { name: 'Unmute' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );

      await user.click(screen.getByRole('button', { name: 'Unmute' }));
      expect(toggleMute).toHaveBeenCalledTimes(2);
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'true');
      expect(container.querySelector('.pb-volume-tray')).not.toBeNull();

      // Clicking dB readout locks bit-perfect 0.00 dB without closing
      await user.click(screen.getByRole('button', { name: '-6.5 dB' }));
      expect(setBitPerfectVolume).toHaveBeenCalledTimes(1);
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'true');

      // 3) Second click on speaker closes inline tray (transitions to exiting then unmounts)
      await user.click(speakerBtn);
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'false');
      await waitFor(() => {
        expect(container.querySelector('.pb-volume-tray')).toBeNull();
      });

      // 4) Escape closes inline tray
      await user.click(speakerBtn);
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'true');
      expect(container.querySelector('.pb-volume-tray')).not.toBeNull();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'false');
      await waitFor(() => {
        expect(container.querySelector('.pb-volume-tray')).toBeNull();
      });

      // 5) Outside click closes inline tray
      await user.click(speakerBtn);
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'true');
      await user.click(screen.getByTestId('outside-target'));
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'false');
      await waitFor(() => {
        expect(container.querySelector('.pb-volume-tray')).toBeNull();
      });

      // 6) Mutual exclusion with Up Next and Audio Output
      await user.click(speakerBtn);
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'true');
      await user.click(screen.getByRole('button', { name: 'Up Next & Playback Queue' }));
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'false');
      expect(container.querySelector('.queue-popover')).not.toBeNull();

      await user.click(speakerBtn);
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'true');
      expect(container.querySelector('.queue-popover')).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
      expect(speakerBtn).toHaveAttribute('aria-expanded', 'false');
      expect(container.querySelector('.audio-output-popover')).not.toBeNull();
    });

    it('keeps default VolumePopoverContent popover mode (.np-vol-popover) 100% intact for Now Playing', async () => {
      const user = userEvent.setup();
      syncVolumeState({ volume: 80, volumeDb: -4.2, isMuted: false });
      const toggleMute = vi.fn(async () => {});
      const setBitPerfectVolume = vi.fn(async () => true);
      const player: PlaybackHookResult = {
        ...makePlayer(),
        toggleMute,
        setBitPerfectVolume,
      };

      const { container } = render(
        <VolumePopoverContent
          player={player}
          popoverClassName="np-vol-popover"
          muteBtnClassName="np-vol-icon"
          sliderClassName="np-vol-slider"
          pillAttenuatedClass="is-attenuated"
        />,
      );

      expect(container.querySelector('.np-vol-popover')).not.toBeNull();
      expect(screen.getByRole('dialog', { name: 'Volume control' })).toBeInTheDocument();
      expect(screen.getByRole('slider', { name: 'Volume' })).toHaveAttribute('aria-valuenow', '80');
      await user.click(screen.getByRole('button', { name: 'Mute' }));
      expect(toggleMute).toHaveBeenCalledTimes(1);
      await user.click(screen.getByRole('button', { name: '-4.2 dB' }));
      expect(setBitPerfectVolume).toHaveBeenCalledTimes(1);
    });

    it('anchors Up Next and Audio Output cleanly above PlayerBar with 0px overlap across all breakpoints and enforces GPU-only inline volume tray without altering shared .np-vol-popover CSS', () => {
      const playerbarCss = readFileSync(path.resolve(__dirname, '../styles/playerbar.css'), 'utf8');
      const desktopExtCss = readFileSync(
        path.resolve(__dirname, '../styles/desktop-extensions.css'),
        'utf8',
      );
      const pbBlocks = extractRuleBlocks(playerbarCss);
      const pbRule = (sel: string) => pbBlocks.find((b) => b.selector === sel);

      // 1) Up Next & Audio Output anchoring: 0px overlap over .player-bar (8px clearance in base & @media)
      const popoverWrap = pbRule('.pb-popover-wrap')!;
      const outputPopover = pbRule('.output-popover')!;
      const audioOutputPopover = pbRule('.audio-output-popover')!;
      const outputList = pbRule('.audio-output-device-list')!;
      const queueScroll = pbRule('.queue-popover-scroll')!;

      expect(popoverWrap.body).toContain('display: flex;');
      expect(popoverWrap.body).toContain('align-items: center;');
      expect(outputPopover.body).toContain('bottom: calc(50% + var(--playerbar-h) / 2 + 8px);');
      expect(outputPopover.body).toContain('background: var(--popover-glass-bg);');
      expect(outputPopover.body).toContain('backdrop-filter: var(--popover-glass-blur);');
      expect(audioOutputPopover.body).toContain('background: var(--popover-glass-bg);');
      expect(audioOutputPopover.body).toContain('backdrop-filter: var(--popover-glass-blur);');
      expect(outputList.body).toContain('max-height: min(296px, calc(100vh - 264px));');
      expect(queueScroll.body).toContain('max-height: min(320px, calc(100vh - 248px));');

      expect(playerbarCss).toMatch(
        /@media \(max-width: 520px\)\s*\{\s*\.audio-output-popover:not\(\.np-output-popover\),\s*\.queue-popover\s*\{[^}]*position:\s*fixed;[^}]*bottom:\s*calc\(var\(--playerbar-h\) \+ 8px\);/s,
      );

      // 2) Inline volume tray: GPU-only translate3d + opacity + pointer-events: none on exiting, 0 scaleX, 0 backdrop-filter, integer px
      const trayBase = pbRule('.pb-volume-tray')!;
      const trayEntering = pbRule(".pb-volume-tray[data-presence='entering']")!;
      const trayEntered = pbRule(".pb-volume-tray[data-presence='entered']")!;
      const trayExiting = pbRule(".pb-volume-tray[data-presence='exiting']")!;
      const muteBtn = pbRule('.pb-vol-mute-btn')!;
      const inlineSlider = pbRule('.pb-vol-inline-slider')!;
      const dbPill = pbRule('.pb-vol-db-pill')!;

      for (const r of [
        trayBase,
        trayEntering,
        trayEntered,
        trayExiting,
        muteBtn,
        inlineSlider,
        dbPill,
      ]) {
        expect(r).toBeDefined();
        expect(r.body).not.toMatch(/scaleX\s*\(/i);
        expect(r.body).not.toMatch(/backdrop-filter\s*:/i);
        expect(r.body).not.toMatch(/\d+\.\d+px\b/);
        expect(r.body).not.toMatch(
          /transition:\s*[^;]*\b(?:all|width|max-width|padding|margin)\b/i,
        );
      }

      expect(trayBase.body).toContain('right: calc(100% + 6px);');
      expect(trayBase.body).toContain('transform: translate3d(0, 0, 0);');
      expect(trayEntering.body).toContain('transform: translate3d(12px, 0, 0);');
      expect(trayEntering.body).toContain('opacity: 0;');
      expect(trayEntered.body).toContain('transform: translate3d(0, 0, 0);');
      expect(trayEntered.body).toContain('opacity: 1;');
      expect(trayExiting.body).toContain('transform: translate3d(12px, 0, 0);');
      expect(trayExiting.body).toContain('opacity: 0;');
      expect(trayExiting.body).toContain('pointer-events: none;');
      expect(dbPill.body).toContain('font-size: 10px;');

      // Narrow width guards: hide dB before invading scrubber timestamp, opaque token-only backing on narrow cross
      expect(playerbarCss).toMatch(
        /@media \(max-width: 1220px\)\s*\{[^}]*\.pb-vol-db-pill\s*\{[^}]*display:\s*none;/s,
      );
      expect(playerbarCss).toMatch(
        /@media \(max-width: 1120px\)\s*\{[^}]*\.pb-volume-tray\s*\{[^}]*background:\s*var\(--popover-glass-bg-solid\);[^}]*border-color:\s*var\(--popover-glass-border\);/s,
      );

      // 3) Shared CSS consumed by .np-vol-popover remains 100% intact
      const volRail = pbRule('.vol-precision-slider .thin-slider-rail')!;
      const volRailHover = pbRule(
        '.vol-precision-slider:hover .thin-slider-rail, .vol-precision-slider.is-dragging .thin-slider-rail, .vol-precision-slider:focus-visible .thin-slider-rail',
      )!;
      expect(volRail.body).toContain(
        'background: color-mix(in srgb, var(--text-primary) 38%, transparent);',
      );
      expect(volRailHover.body).toContain(
        'background: color-mix(in srgb, var(--text-primary) 48%, transparent);',
      );
      expect(desktopExtCss).toContain('.np-vol-popover {');
    });
  });

  describe('Ola C1: Lazy-split AudioConsole, AlbumDetailPanel, AlbumShowcaseCarousel & volume isolation', () => {
    it('[AUD-023][AUD-026] keeps AudioConsole unmounted while closed (0 volume subscribers/IPC), preloads on hover/focus, and mounts lazily on toggle', async () => {
      const user = userEvent.setup();
      const track = makeTrack();
      fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
      fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track });
      fbMock.player.getPosition.mockResolvedValue({ success: true, position: 15, duration: 255 });
      fbMock.config.getOutputDevices.mockResolvedValue({
        success: true,
        devices: [
          {
            id: 'wasapi:dac',
            outputId: 'wasapi',
            deviceId: 'dac',
            name: 'Topping E30 II',
            isCurrent: true,
          },
        ],
      });

      const subscribeSpy = vi.spyOn(volumeStore, 'subscribe');
      const { container } = render(<App />);

      const consoleTrigger = await screen.findByRole('button', { name: 'Audio Console' });
      expect(container.querySelector('.audio-console')).toBeNull();
      expect(fbMock.dsp.getChain).not.toHaveBeenCalled();

      // Only PlayerBar subscribes to volumeStore while AudioConsole is unmounted (SignalPathPopover bar = 0)
      const subsBeforeOpen = subscribeSpy.mock.calls.length;
      expect(subsBeforeOpen).toBe(1);

      act(() => {
        syncVolumeState({ volume: 60, volumeDb: -14, isMuted: false });
      });
      expect(container.querySelector('.audio-console')).toBeNull();
      expect(fbMock.dsp.getChain).not.toHaveBeenCalled();

      // Preload by intent on hover/focus then mount lazily on click
      fireEvent.mouseEnter(consoleTrigger);
      fireEvent.focus(consoleTrigger);
      await user.click(consoleTrigger);

      const consoleAside = await screen.findByRole('complementary', { name: 'Audio Console' });
      expect(consoleAside).toBeInTheDocument();
      expect(subscribeSpy.mock.calls.length).toBeGreaterThan(subsBeforeOpen);

      // Closing unmounts AudioConsole cleanly
      await user.click(consoleTrigger);
      await waitFor(() => {
        expect(container.querySelector('.audio-console')).toBeNull();
      });
    });

    it('[AUD-025] preloads AlbumDetailPanel on intent and mounts/exits lazily via useAnimatedPresence in App', async () => {
      const user = userEvent.setup();
      const track = makeTrack();
      fbMock.library.getStatus.mockResolvedValue({
        success: true,
        enabled: true,
        count: 1,
      });
      fbMock.library.getAll.mockResolvedValue({
        success: true,
        tracks: [{ ...track, index: 0 }],
      });
      fbMock.library.getTracks.mockResolvedValue({
        success: true,
        tracks: [track],
      });

      const { container } = render(<App />);

      const openAlbumBtn = await screen.findByRole('button', { name: 'Open Album' });
      expect(container.querySelector('.album-page')).toBeNull();

      // Intent preload via delegated LibraryView hover/focus
      fireEvent.mouseOver(openAlbumBtn);
      fireEvent.focus(openAlbumBtn);

      await user.click(openAlbumBtn);
      await waitFor(() => {
        expect(container.querySelector('.album-page')).not.toBeNull();
      });
      await waitFor(() => {
        expect(container.querySelector('.album-page')).toHaveAttribute('data-presence', 'entered');
      });

      const backBtn = await screen.findByRole('button', { name: 'Back to Albums' });
      await user.click(backBtn);
      await waitFor(() => {
        expect(container.querySelector('.album-page')).toBeNull();
      });
    });

    it('[AUD-025] preloads AlbumShowcaseCarousel and AlbumDetailPanel on intent and lazy-mounts Showcase mode in LibraryView', async () => {
      const user = userEvent.setup();
      const album = makeAlbum();
      const onPreloadAlbumDetail = vi.fn();

      const { container } = render(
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
          onPreloadAlbumDetail={onPreloadAlbumDetail}
          onReloadLibrary={vi.fn()}
        />,
      );

      expect(container.querySelector('.showcase-stage')).toBeNull();

      // Non-matching target inside .library-container does not trigger preload
      fireEvent.mouseOver(container.querySelector('.library-container')!);
      expect(onPreloadAlbumDetail).not.toHaveBeenCalled();

      // Hovering/focusing album intent triggers onPreloadAlbumDetail
      const openHeroBtn = screen.getByRole('button', { name: 'Open Album' });
      fireEvent.mouseOver(openHeroBtn);
      fireEvent.focus(openHeroBtn);
      expect(onPreloadAlbumDetail).toHaveBeenCalled();

      // Hovering/focusing View options preloads Showcase chunk before opening mode
      const viewOptsBtn = screen.getByRole('button', { name: 'View options' });
      fireEvent.mouseOver(viewOptsBtn);
      fireEvent.focus(viewOptsBtn);

      await user.click(viewOptsBtn);
      const showcaseBtn = screen.getByRole('button', { name: 'Showcase' });
      fireEvent.mouseOver(showcaseBtn);
      await user.click(showcaseBtn);

      await waitFor(() => {
        expect(container.querySelector('.showcase-stage')).not.toBeNull();
      });
    });
  });
});
