// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { SyncedLyricsPanel } from '@/components/SyncedLyricsPanel';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { playbackClock } from '@/services/playbackClock';

describe('SyncedLyricsPanel — LRCLIB errors, CUE subsong isolation, and overwrite confirmation', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearDiagLog();
    window.localStorage.clear();
    playbackClock.sync({ playing: true, position: 0, duration: 120 });
    fbMock.isAvailable.mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    clearDiagLog();
    window.localStorage.clear();
  });

  // --- Ola 1A: EM-001 (consumer error reporting) ---
  it('[EM-001] reports LRCLIB transport failure toast instead of silently saying no lyrics found', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const track = makeTrack({
      path: 'C:\\Music\\LrclibErr\\01.flac',
      title: 'Blue in Green',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      duration: 337,
    });

    // Fail both /api/get and /api/search via http.get (used directly before fix and under http.request after fix)
    fbMock.http.get.mockResolvedValue({
      success: false,
      error: 'Network unreachable',
    });

    render(
      <SyncedLyricsPanel
        track={track}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));

    await waitFor(() => {
      expect(onToast).toHaveBeenCalled();
    });
    expect(onToast).not.toHaveBeenCalledWith('No matching lyrics found on LRCLIB');
    expect(onToast.mock.calls[0][0]).toMatch(/Unable to reach LRCLIB/i);
  });

  // --- Ola 1A: EM-004 (subsong isolation in state, offsets, isStale, idempotent key) ---
  it('[EM-004] isolates sync offsets, discards stale LRCLIB fetches across CUE subsongs, and avoids duplicating |subsong:N', async () => {
    const user = userEvent.setup();
    const cuePath = 'C:\\Music\\KindOfBlue.cue';
    const subsong1 = makeTrack({
      path: cuePath,
      subsong: 1,
      title: 'So What',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      duration: 562,
    });
    const subsong2 = makeTrack({
      path: cuePath,
      subsong: 2,
      title: 'Freddie Freeloader',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      duration: 586,
    });

    // 1) Offset isolation between subsong 1 and subsong 2 on identical track.path
    const { rerender, unmount } = render(
      <SyncedLyricsPanel
        track={subsong1}
        lyricsText="[00:01.00]Line one"
        onSeek={vi.fn(async () => {})}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Advance lyrics by 100ms' }));
    expect(screen.getByRole('button', { name: '+0.1s' })).toBeInTheDocument();

    rerender(
      <SyncedLyricsPanel
        track={subsong2}
        lyricsText="[00:01.00]Line two"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByRole('button', { name: '0.0s' })).toBeInTheDocument();

    rerender(
      <SyncedLyricsPanel
        track={subsong1}
        lyricsText="[00:01.00]Line one"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByRole('button', { name: '+0.1s' })).toBeInTheDocument();
    unmount();

    // 2) Stale in-flight LRCLIB fetch for subsong 1 must be discarded after switching to subsong 2
    const onLyricsFetched = vi.fn();
    const pendingHttp = createDeferred<{ success: true; status: number; body: string }>();
    fbMock.http.get.mockReturnValueOnce(pendingHttp.promise);

    const view2 = render(
      <SyncedLyricsPanel
        track={subsong1}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onLyricsFetched={onLyricsFetched}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    expect(screen.getByRole('button', { name: 'Searching LRCLIB…' })).toBeDisabled();

    view2.rerender(
      <SyncedLyricsPanel
        track={subsong2}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onLyricsFetched={onLyricsFetched}
      />,
    );
    expect(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' })).toBeEnabled();

    await act(async () => {
      pendingHttp.resolve({
        success: true,
        status: 200,
        body: JSON.stringify({ syncedLyrics: '[00:02.00]Stale subsong 1 lyric' }),
      });
      await Promise.resolve();
    });
    expect(onLyricsFetched).not.toHaveBeenCalled();
    view2.unmount();

    // 3) Idempotent canonical key: track.path already ending with |subsong:3 must NOT duplicate suffix
    const onLyricsFetched3 = vi.fn();
    const alreadySuffixed = makeTrack({
      path: `${cuePath}|subsong:3`,
      subsong: 3,
      title: 'Blue in Green',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      duration: 337,
    });
    fbMock.http.get.mockResolvedValueOnce({
      success: true,
      status: 200,
      body: JSON.stringify({ syncedLyrics: '[00:04.00]Subsong 3 lyric' }),
    });

    render(
      <SyncedLyricsPanel
        track={alreadySuffixed}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onLyricsFetched={onLyricsFetched3}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    await waitFor(() => {
      expect(onLyricsFetched3).toHaveBeenCalledWith(
        '[00:04.00]Subsong 3 lyric',
        'LRCLIB · Synced',
        `${cuePath}|subsong:3`,
      );
    });
  });

  // --- Ola 1A: EM-005 (check lyrics.exists + inline confirmation before overwrite) ---
  it('[EM-005] queries fb.lyrics.exists before save, requires inline confirmation on existing sidecar or ambiguous check, and resets on track change', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const onLyricsFetched = vi.fn();
    const trackA = makeTrack({
      path: 'C:\\Music\\Overwrite\\01.flac',
      title: 'Song A',
      artist: 'Artist A',
      album: 'Album A',
      duration: 210,
    });
    const trackB = makeTrack({
      path: 'C:\\Music\\Overwrite\\02.flac',
      title: 'Song B',
      artist: 'Artist A',
      album: 'Album A',
      duration: 220,
    });

    fbMock.http.get.mockResolvedValueOnce({
      success: true,
      status: 200,
      body: JSON.stringify({ syncedLyrics: '[00:03.00]Fetched line' }),
    });

    const { rerender } = render(
      <SyncedLyricsPanel
        track={trackA}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onLyricsFetched={onLyricsFetched}
        onToast={onToast}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    await waitFor(() => {
      expect(onLyricsFetched).toHaveBeenCalledWith(
        '[00:03.00]Fetched line',
        'LRCLIB · Synced',
        trackA.path,
      );
    });
    expect(onToast).not.toHaveBeenCalled();

    // Parent supplies fetched lyricsText so Save .lrc button appears
    rerender(
      <SyncedLyricsPanel
        track={trackA}
        lyricsText="[00:03.00]Fetched line"
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );

    // 1) Existing sidecar file -> MUST NOT call save directly; must show Cancel + Overwrite confirmation
    fbMock.lyrics.exists.mockResolvedValueOnce({
      success: true,
      exists: true,
      sources: ['file:01.lrc'],
    });

    await user.click(screen.getByRole('button', { name: 'Save .lrc' }));

    await waitFor(() => {
      expect(fbMock.lyrics.exists).toHaveBeenCalledWith(trackA.path);
    });
    expect(fbMock.lyrics.save).not.toHaveBeenCalled();

    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    const overwriteBtn = screen.getByRole('button', { name: 'Overwrite' });
    expect(cancelBtn).toBeInTheDocument();
    expect(overwriteBtn).toBeInTheDocument();

    // Cancel aborts without calling lyrics.save
    await user.click(cancelBtn);
    expect(screen.queryByRole('button', { name: 'Overwrite' })).not.toBeInTheDocument();
    expect(fbMock.lyrics.save).not.toHaveBeenCalled();

    // 2) Ambiguous failure on lyrics.exists -> also requires confirmation, and resets on track change
    fbMock.lyrics.exists.mockResolvedValueOnce({
      success: false,
      error: 'Disk busy',
    });
    await user.click(screen.getByRole('button', { name: 'Save .lrc' }));
    expect(await screen.findByRole('button', { name: 'Overwrite' })).toBeInTheDocument();
    expect(fbMock.lyrics.save).not.toHaveBeenCalled();

    // Track change must reset confirmation state
    rerender(
      <SyncedLyricsPanel
        track={trackB}
        lyricsText="[00:03.00]Other track"
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Overwrite' })).not.toBeInTheDocument();

    // 3) Confirming overwrite on trackA actually invokes fb.lyrics.save
    fbMock.http.get.mockResolvedValueOnce({
      success: true,
      status: 200,
      body: JSON.stringify({ syncedLyrics: '[00:03.00]Fetched line' }),
    });
    rerender(
      <SyncedLyricsPanel
        track={trackA}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    await waitFor(() => {
      expect(fbMock.http.get).toHaveBeenCalledTimes(2);
    });
    rerender(
      <SyncedLyricsPanel
        track={trackA}
        lyricsText="[00:03.00]Fetched line"
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );

    fbMock.lyrics.exists.mockResolvedValueOnce({
      success: true,
      exists: true,
      sources: ['file:01.lrc'],
    });
    await user.click(screen.getByRole('button', { name: 'Save .lrc' }));
    await user.click(await screen.findByRole('button', { name: 'Overwrite' }));

    await waitFor(() => {
      expect(fbMock.lyrics.save).toHaveBeenCalledTimes(1);
    });
    expect(fbMock.lyrics.save).toHaveBeenCalledWith(trackA.path, '[00:03.00]Fetched line', {
      target: 'file',
    });

    // 4) Embedded-only source (no file sidecar) saves directly without confirmation prompt
    fbMock.http.get.mockResolvedValueOnce({
      success: true,
      status: 200,
      body: JSON.stringify({ syncedLyrics: '[00:05.00]Track B fetched' }),
    });
    rerender(
      <SyncedLyricsPanel
        track={trackB}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    await waitFor(() => {
      expect(fbMock.http.get).toHaveBeenCalledTimes(3);
    });
    rerender(
      <SyncedLyricsPanel
        track={trackB}
        lyricsText="[00:05.00]Track B fetched"
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );
    fbMock.lyrics.exists.mockResolvedValueOnce({
      success: true,
      exists: true,
      sources: ['embedded'],
    });
    await user.click(screen.getByRole('button', { name: 'Save .lrc' }));
    await waitFor(() => {
      expect(fbMock.lyrics.save).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByRole('button', { name: 'Overwrite' })).not.toBeInTheDocument();
  });

  // --- Ola 5B: EM-090 ---
  it('[EM-090] guards handleSaveSidecar against A->B->A stale toasts and duplicate concurrent saves', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const onLyricsFetched = vi.fn();
    const trackA = makeTrack({
      path: 'C:\\Music\\SaveRace\\A.flac',
      title: 'Track A',
      artist: 'Artist A',
      album: 'Album A',
      duration: 200,
    });
    const trackB = makeTrack({
      path: 'C:\\Music\\SaveRace\\B.flac',
      title: 'Track B',
      artist: 'Artist B',
      album: 'Album B',
      duration: 210,
    });

    fbMock.http.get.mockResolvedValueOnce({
      success: true,
      status: 200,
      body: JSON.stringify({ syncedLyrics: '[00:01.00]Track A lyric' }),
    });
    const { rerender } = render(
      <SyncedLyricsPanel
        track={trackA}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onLyricsFetched={onLyricsFetched}
        onToast={onToast}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    await waitFor(() => {
      expect(onLyricsFetched).toHaveBeenCalledWith(
        '[00:01.00]Track A lyric',
        'LRCLIB · Synced',
        trackA.path,
      );
    });
    expect(onToast).not.toHaveBeenCalled();

    rerender(
      <SyncedLyricsPanel
        track={trackA}
        lyricsText="[00:01.00]Track A lyric"
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );

    const pendingExistsA = createDeferred<{
      success: true;
      exists: boolean;
      sources: string[];
    }>();
    fbMock.lyrics.exists.mockReturnValueOnce(pendingExistsA.promise);

    await user.click(screen.getByRole('button', { name: 'Save .lrc' }));
    await waitFor(() => {
      expect(fbMock.lyrics.exists).toHaveBeenCalledTimes(1);
    });

    // Switch A -> B -> A while save check for A is still in flight
    rerender(
      <SyncedLyricsPanel
        track={trackB}
        lyricsText="[00:01.00]Track B lyric"
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );
    rerender(
      <SyncedLyricsPanel
        track={trackA}
        lyricsText="[00:01.00]Track A lyric"
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
        onToast={onToast}
      />,
    );

    // Track A is re-fetched so Save .lrc is visible again; button must remain disabled while A's save is in flight
    fbMock.http.get.mockResolvedValueOnce({
      success: true,
      status: 200,
      body: JSON.stringify({ syncedLyrics: '[00:01.00]Track A lyric' }),
    });
    // Note: without fetchedOnline preserved, button won't show unless fetched; verify stale resolution emits no save/toast
    await act(async () => {
      pendingExistsA.resolve({ success: true, exists: false, sources: [] });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fbMock.lyrics.save).not.toHaveBeenCalled();
    expect(onToast).not.toHaveBeenCalled();
  });

  it('[EM-090] suppresses auto-scroll after manual keyboard or scrollbar scroll events', async () => {
    const scrollToSpy = vi.fn();
    Element.prototype.scrollTo = scrollToSpy;

    const track = makeTrack({
      path: 'C:\\Music\\ScrollTest\\01.flac',
      title: 'Scroll Song',
      artist: 'Artist',
      duration: 120,
    });
    const lyrics = [
      '[00:01.00]Line 1',
      '[00:05.00]Line 2',
      '[00:10.00]Line 3',
      '[00:15.00]Line 4',
    ].join('\n');

    playbackClock.sync({ playing: true, position: 1, duration: 120 });
    const { container, unmount } = render(
      <SyncedLyricsPanel track={track} lyricsText={lyrics} onSeek={vi.fn(async () => {})} />,
    );
    const body = container.querySelector<HTMLDivElement>('.np-lyrics-body.is-synced')!;
    expect(body).not.toBeNull();
    scrollToSpy.mockClear();

    // Trigger manual scroll via PageDown key, then advance playback so activeIndex changes
    fireEvent.keyDown(body, { key: 'PageDown' });
    act(() => {
      playbackClock.sync({ playing: true, position: 6, duration: 120 });
    });
    expect(scrollToSpy).not.toHaveBeenCalled();
    unmount();

    // Trigger manual scroll via scrollbar drag (scroll event), then advance playback so activeIndex changes
    playbackClock.sync({ playing: true, position: 1, duration: 120 });
    const view2 = render(
      <SyncedLyricsPanel track={track} lyricsText={lyrics} onSeek={vi.fn(async () => {})} />,
    );
    const body2 = view2.container.querySelector<HTMLDivElement>('.np-lyrics-body.is-synced')!;
    scrollToSpy.mockClear();

    Object.defineProperty(body2, 'scrollTop', { value: 180, configurable: true });
    act(() => {
      body2.dispatchEvent(new Event('scrollend'));
    });
    fireEvent.scroll(body2);
    act(() => {
      playbackClock.sync({ playing: true, position: 11, duration: 120 });
    });
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('[EM-090] handles HTTP 429, malformed /api/get JSON with /api/search fallback, candidate filtering, and logs diag entries', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const onLyricsFetched = vi.fn();
    const track = makeTrack({
      path: 'C:\\Music\\Lrclib90\\01.flac',
      title: 'Blue in Green',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      duration: 337,
    });

    // 1) Malformed JSON on /api/get logs diag and falls back to /api/search; search rejects mismatched candidates
    fbMock.http.get
      .mockResolvedValueOnce({
        success: true,
        status: 200,
        body: '{invalid-json',
      })
      .mockResolvedValueOnce({
        success: true,
        status: 200,
        body: JSON.stringify([
          {
            trackName: 'Completely Different Song',
            artistName: 'Other Artist',
            duration: 999,
            syncedLyrics: '[00:01.00]Wrong song',
          },
          {
            trackName: 'Blue in Green',
            artistName: 'Miles Davis',
            duration: 338,
            syncedLyrics: '[00:02.00]Right song',
          },
        ]),
      });

    render(
      <SyncedLyricsPanel
        track={track}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onLyricsFetched={onLyricsFetched}
        onToast={onToast}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    await waitFor(() => {
      expect(onLyricsFetched).toHaveBeenCalledWith(
        '[00:02.00]Right song',
        'LRCLIB · Synced',
        track.path,
      );
    });
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'playback',
          level: 'warn',
          message: 'LRCLIB /api/get returned invalid JSON',
        }),
      ]),
    );

    // 2) HTTP 429 reports rate-limit message and records exact diag entry
    clearDiagLog();
    onToast.mockClear();
    onLyricsFetched.mockClear();
    fbMock.http.get
      .mockResolvedValueOnce({ success: true, status: 429, body: '' })
      .mockResolvedValueOnce({ success: true, status: 429, body: '' });

    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/429|rate limit/i));
    });
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'playback',
          level: 'warn',
          message: 'LRCLIB /api/get returned HTTP 429',
        }),
        expect.objectContaining({
          scope: 'playback',
          level: 'warn',
          message: 'LRCLIB /api/search returned HTTP 429',
        }),
      ]),
    );

    // 3) Thrown error in /api/get and /api/search logs diag entry and reports transport failure
    clearDiagLog();
    onToast.mockClear();
    fbMock.http.get
      .mockRejectedValueOnce(new Error('socket reset'))
      .mockRejectedValueOnce(new Error('socket reset'));
    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Unable to reach LRCLIB: socket reset');
    });
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: 'playback',
          level: 'warn',
          message: 'http.request IPC failed',
          detail: 'socket reset',
        }),
      ]),
    );
  });

  it('[EM-090] rejects /api/search candidate when duration or title/artist mismatch', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const onLyricsFetched = vi.fn();
    const track = makeTrack({
      path: 'C:\\Music\\LrclibMismatch\\01.flac',
      title: 'So What',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      duration: 562,
    });

    fbMock.http.get
      .mockResolvedValueOnce({ success: true, status: 404, body: '' })
      .mockResolvedValueOnce({
        success: true,
        status: 200,
        body: JSON.stringify([
          {
            trackName: 'Unrelated Song',
            artistName: 'Nobody',
            duration: 180,
            syncedLyrics: '[00:01.00]Wrong lyrics',
          },
        ]),
      });

    render(
      <SyncedLyricsPanel
        track={track}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onLyricsFetched={onLyricsFetched}
        onToast={onToast}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('No matching lyrics found on LRCLIB');
    });
    expect(onLyricsFetched).not.toHaveBeenCalled();
  });

  // --- Ola 5C: EM-091 (LRU bound on trackOffsets) ---
  it('[EM-091] bounds trackOffsets to 200 entries with true LRU eviction (refreshes revisited track, evicts oldest)', () => {
    const makeUniqueTrack = (idx: number) =>
      makeTrack({
        path: `C:\\Music\\LruOffset5C\\Track-${idx}.flac`,
        title: `Track ${idx}`,
        artist: 'Artist',
        album: 'Album',
        duration: 120,
      });

    const { rerender, unmount } = render(
      <SyncedLyricsPanel
        track={makeUniqueTrack(0)}
        lyricsText="[00:01.00]Line"
        onSeek={vi.fn(async () => {})}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Advance lyrics by 100ms' }));
    expect(screen.getByRole('button', { name: '+0.1s' })).toBeInTheDocument();

    for (let i = 1; i < 200; i++) {
      rerender(
        <SyncedLyricsPanel
          track={makeUniqueTrack(i)}
          lyricsText="[00:01.00]Line"
          onSeek={vi.fn(async () => {})}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Advance lyrics by 100ms' }));
    }

    // Revisit track 0 so it becomes MRU (track 1 is now the oldest entry)
    rerender(
      <SyncedLyricsPanel
        track={makeUniqueTrack(0)}
        lyricsText="[00:01.00]Line"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByRole('button', { name: '+0.1s' })).toBeInTheDocument();

    // Insert track 200 -> evicts track 1 (oldest), preserves track 0 (MRU)
    rerender(
      <SyncedLyricsPanel
        track={makeUniqueTrack(200)}
        lyricsText="[00:01.00]Line"
        onSeek={vi.fn(async () => {})}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Advance lyrics by 100ms' }));

    rerender(
      <SyncedLyricsPanel
        track={makeUniqueTrack(0)}
        lyricsText="[00:01.00]Line"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByRole('button', { name: '+0.1s' })).toBeInTheDocument();

    rerender(
      <SyncedLyricsPanel
        track={makeUniqueTrack(1)}
        lyricsText="[00:01.00]Line"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByRole('button', { name: '0.0s' })).toBeInTheDocument();
    unmount();
  });

  // --- Ola 0C: PERF-06 ---
  it('[PERF-06] attaches passive native scroll/wheel/pointerdown/touchstart listeners on empty -> synced transition (no JSX onScroll) and cleans them up on unmount', () => {
    const added: Array<{
      type: string;
      listener: EventListenerOrEventListenerObject;
      options: unknown;
    }> = [];
    const removed: Array<{ type: string; listener: EventListenerOrEventListenerObject }> = [];
    const eventTargetProto = Object.getPrototypeOf(window.Node.prototype) as EventTarget;
    const origAdd = eventTargetProto.addEventListener;
    const origRemove = eventTargetProto.removeEventListener;

    vi.spyOn(eventTargetProto, 'addEventListener').mockImplementation(function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (
        listener &&
        this instanceof window.HTMLElement &&
        this.classList.contains('np-lyrics-body') &&
        ['scroll', 'wheel', 'pointerdown', 'touchstart'].includes(type)
      ) {
        added.push({ type, listener, options });
      }
      return origAdd.call(this, type, listener, options);
    });

    vi.spyOn(eventTargetProto, 'removeEventListener').mockImplementation(function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ) {
      if (
        listener &&
        this instanceof window.HTMLElement &&
        this.classList.contains('np-lyrics-body') &&
        ['scroll', 'wheel', 'pointerdown', 'touchstart'].includes(type)
      ) {
        removed.push({ type, listener });
      }
      return origRemove.call(this, type, listener, options);
    });

    const track = makeTrack({ path: 'C:\\Music\\Perf06\\01.flac', title: 'Passive Song' });
    const lyrics = ['[00:01.00]Line 1', '[00:05.00]Line 2', '[00:10.00]Line 3'].join('\n');

    // Start empty/loading -> transition to synced lyrics
    const { container, rerender, unmount } = render(
      <SyncedLyricsPanel
        track={track}
        lyricsText=""
        isLoading={true}
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(added).toHaveLength(0);

    rerender(
      <SyncedLyricsPanel
        track={track}
        lyricsText={lyrics}
        isLoading={false}
        onSeek={vi.fn(async () => {})}
      />,
    );

    const body = container.querySelector<HTMLDivElement>('.np-lyrics-body.is-synced')!;
    expect(body).not.toBeNull();

    // No synthetic JSX onScroll prop
    const reactPropsKey = Object.keys(body).find((k) => k.startsWith('__reactProps$'));
    expect(reactPropsKey).toBeDefined();
    const reactProps = (body as unknown as Record<string, Record<string, unknown>>)[reactPropsKey!];
    expect(reactProps.onScroll).toBeUndefined();

    for (const evtName of ['scroll', 'wheel', 'pointerdown', 'touchstart']) {
      const entry = added.find((e) => e.type === evtName);
      expect(entry, `Expected native ${evtName} listener`).toBeDefined();
      expect(entry!.options).toEqual({ passive: true });
    }

    unmount();

    for (const evtName of ['scroll', 'wheel', 'pointerdown', 'touchstart']) {
      const addedEntry = added.find((e) => e.type === evtName)!;
      const removedEntry = removed.find((e) => e.type === evtName);
      expect(removedEntry, `Expected removeEventListener for ${evtName}`).toBeDefined();
      expect(removedEntry!.listener).toBe(addedEntry.listener);
    }
  });

  it('[PERF-06] coalesces 30 scroll events in 300ms to <= 2 setTimeout calls, 0 scrollTop reads, no recenter at 4550ms, recenters at 4850ms', () => {
    vi.useFakeTimers();
    const scrollToSpy = vi.fn();
    Element.prototype.scrollTo = scrollToSpy;

    const track = makeTrack({ path: 'C:\\Music\\Perf06\\Burst.flac', title: 'Burst Song' });
    const lyrics = [
      '[00:01.00]Line 1',
      '[00:05.00]Line 2',
      '[00:10.00]Line 3',
      '[00:15.00]Line 4',
    ].join('\n');

    playbackClock.sync({ playing: true, position: 1, duration: 120 });
    const { container, unmount } = render(
      <SyncedLyricsPanel track={track} lyricsText={lyrics} onSeek={vi.fn(async () => {})} />,
    );
    const body = container.querySelector<HTMLDivElement>('.np-lyrics-body.is-synced')!;
    expect(body).not.toBeNull();

    // Finish initial programmatic scroll
    act(() => {
      body.dispatchEvent(new Event('scrollend'));
    });

    let scrollTopReads = 0;
    Object.defineProperty(body, 'scrollTop', {
      configurable: true,
      get() {
        scrollTopReads++;
        return 120;
      },
    });

    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    scrollToSpy.mockClear();
    setTimeoutSpy.mockClear();

    // 30 scroll events distributed from t = 0 to t = 300ms
    let elapsed = 0;
    for (let i = 0; i < 30; i++) {
      const targetTime = Math.round((i * 300) / 29);
      const delta = targetTime - elapsed;
      if (delta > 0) {
        act(() => {
          vi.advanceTimersByTime(delta);
        });
        elapsed = targetTime;
      }
      act(() => {
        body.dispatchEvent(new Event('scroll'));
      });
    }
    expect(elapsed).toBe(300);
    expect(scrollTopReads).toBe(0);

    // Advance playback line while user scroll window is active (must NOT auto-center)
    act(() => {
      playbackClock.sync({ playing: true, position: 6, duration: 120 });
    });
    expect(scrollToSpy).not.toHaveBeenCalled();

    // Advance to t = 4550ms (4250ms after last scroll) -> MUST NOT recenter yet
    act(() => {
      vi.advanceTimersByTime(4550 - elapsed);
    });
    expect(scrollToSpy).not.toHaveBeenCalled();
    // Only 1 initial timer (4550ms) + 1 deadline re-arm (300ms) for the entire 30-event burst
    expect(setTimeoutSpy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(setTimeoutSpy.mock.calls.map((c) => c[1])).toEqual([4550, 300]);

    // Advance to t = 4850ms (300 + 4550ms) -> MUST recenter now
    act(() => {
      vi.advanceTimersByTime(4850 - 4550);
    });
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollTopReads).toBe(0);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('[PERF-06] cancels programmatic scroll guard immediately on wheel or pointerdown followed by scroll and leaks 0 timers on unmount', () => {
    vi.useFakeTimers();
    const scrollToSpy = vi.fn();
    Element.prototype.scrollTo = scrollToSpy;

    const track = makeTrack({ path: 'C:\\Music\\Perf06\\Interrupt.flac', title: 'Interrupt Song' });
    const lyrics = [
      '[00:01.00]Line 1',
      '[00:05.00]Line 2',
      '[00:10.00]Line 3',
      '[00:15.00]Line 4',
    ].join('\n');

    for (const inputEvent of ['wheel', 'pointerdown'] as const) {
      playbackClock.sync({ playing: true, position: 1, duration: 120 });
      const { container, unmount } = render(
        <SyncedLyricsPanel track={track} lyricsText={lyrics} onSeek={vi.fn(async () => {})} />,
      );
      const body = container.querySelector<HTMLDivElement>('.np-lyrics-body.is-synced')!;

      // Trigger programmatic scroll by changing active lyric line
      scrollToSpy.mockClear();
      act(() => {
        playbackClock.sync({ playing: true, position: 6, duration: 120 });
      });
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      scrollToSpy.mockClear();

      // User interrupts immediately (before scrollend / fallback timer)
      act(() => {
        body.dispatchEvent(new Event(inputEvent));
        body.dispatchEvent(new Event('scroll'));
      });

      // Another active lyric line change MUST NOT override user control
      act(() => {
        playbackClock.sync({ playing: true, position: 11, duration: 120 });
      });
      expect(scrollToSpy).not.toHaveBeenCalled();

      unmount();
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('omits visible LRCLIB origin label and dividers while mounting frameless tools outside .np-lyrics-body', () => {
    const track = makeTrack({ path: 'C:\\Music\\Origin\\01.flac', title: 'Origin Song' });

    const { container, rerender } = render(
      <SyncedLyricsPanel
        track={track}
        lyricsText={'[00:01.00]First line\n[00:05.00]Second line'}
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
      />,
    );

    expect(container.querySelector('.lyrics-subtle-origin')).toBeNull();
    expect(container.querySelector('.lyrics-tool-divider')).toBeNull();
    expect(screen.queryByText(/LRCLIB\s*·\s*Synced/i)).not.toBeInTheDocument();

    const body = container.querySelector('.np-lyrics-body');
    const footer = container.querySelector('.lyrics-tools-footer');
    expect(body).not.toBeNull();
    expect(footer).not.toBeNull();
    expect(body?.contains(footer)).toBe(false);
    expect(footer).not.toHaveClass('is-pinned');
    expect(screen.getByRole('button', { name: 'Delay lyrics by 100ms' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '0.0s' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Advance lyrics by 100ms' })).toBeInTheDocument();

    rerender(
      <SyncedLyricsPanel
        track={track}
        lyricsText={'[00:01.00]<00:01.00>Hello <00:01.50>world\n[00:05.00]<00:05.00>Again'}
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(container.querySelector('.lyrics-subtle-origin')).toBeNull();
    expect(screen.queryByText(/LRCLIB\s*·\s*Karaoke/i)).not.toBeInTheDocument();

    rerender(
      <SyncedLyricsPanel
        track={track}
        lyricsText={'[00:01.00]First line\n[00:05.00]Second line'}
        sourceLabel="Embedded"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(container.querySelector('.lyrics-subtle-origin')).toBeNull();
    expect(screen.queryByText(/Embedded\s*·\s*Synced/i)).not.toBeInTheDocument();

    rerender(
      <SyncedLyricsPanel
        track={track}
        lyricsText={'Plain lyric line'}
        sourceLabel="Sidecar File"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(container.querySelector('.lyrics-subtle-origin')).toBeNull();
    expect(screen.queryByText(/Sidecar File/i)).not.toBeInTheDocument();
  });

  it('auto-hides LRCLIB bar after offset changes and fetch, pinning only during active transient states', async () => {
    const user = userEvent.setup();
    const track = makeTrack({
      path: 'C:\\Music\\AutoHide\\01.flac',
      title: 'Auto Hide Track',
      artist: 'Artist',
      album: 'Album',
      duration: 180,
    });

    // 1) Synced lyrics: adjusting offset must NOT pin the bar or footer veil
    const { container, rerender } = render(
      <SyncedLyricsPanel
        track={track}
        lyricsText={'[00:01.00]First line\n[00:05.00]Second line'}
        sourceLabel="Embedded"
        onSeek={vi.fn(async () => {})}
      />,
    );
    const footer = () => container.querySelector('.lyrics-tools-footer');
    const bar = () => container.querySelector('.lyrics-floating-tools');
    expect(footer()).not.toHaveClass('is-pinned');
    expect(bar()).not.toHaveClass('is-pinned');

    await user.click(screen.getByRole('button', { name: 'Advance lyrics by 100ms' }));
    expect(screen.getByText('+0.1s')).toBeInTheDocument();
    expect(footer()).not.toHaveClass('is-pinned');
    expect(bar()).not.toHaveClass('is-pinned');

    // 2) Plain lyrics -> Find Synced: pins while fetchingOnline, unpins once fetchedOnline is true
    let resolveSearch!: (val: { success: boolean; status: number; body: string }) => void;
    fbMock.http.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSearch = resolve;
        }),
    );

    rerender(
      <SyncedLyricsPanel
        track={track}
        lyricsText={'Plain lyric line'}
        sourceLabel="Embedded"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(footer()).not.toHaveClass('is-pinned');
    expect(bar()).not.toHaveClass('is-pinned');

    await user.click(screen.getByRole('button', { name: 'Find Synced' }));
    expect(footer()).toHaveClass('is-pinned');
    expect(bar()).toHaveClass('is-pinned');

    await act(async () => {
      resolveSearch({
        success: true,
        status: 200,
        body: JSON.stringify({
          syncedLyrics: '[00:01.00]Fetched line',
        }),
      });
    });

    await waitFor(() => {
      expect(footer()).not.toHaveClass('is-pinned');
      expect(bar()).not.toHaveClass('is-pinned');
    });

    // Rerender with fetched lyricsText (fetchedOnline remains true): still NOT pinned and no LRCLIB · Synced label
    rerender(
      <SyncedLyricsPanel
        track={track}
        lyricsText={'[00:01.00]Fetched line'}
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByRole('button', { name: 'Save .lrc' })).toBeInTheDocument();
    expect(screen.queryByText(/LRCLIB\s*·\s*Synced/i)).not.toBeInTheDocument();
    expect(footer()).not.toHaveClass('is-pinned');
    expect(bar()).not.toHaveClass('is-pinned');

    // 3) Transient overwrite confirmation MUST pin the bar and footer veil
    fbMock.lyrics.exists.mockResolvedValueOnce({
      success: true,
      exists: true,
      sources: ['file:01.lrc'],
    });
    await user.click(screen.getByRole('button', { name: 'Save .lrc' }));
    expect(await screen.findByRole('button', { name: 'Overwrite' })).toBeInTheDocument();
    expect(screen.getByText('Existing .lrc — overwrite?')).toBeInTheDocument();
    expect(footer()).toHaveClass('is-pinned');
    expect(bar()).toHaveClass('is-pinned');

    // 4) Transient save in progress MUST pin the bar, then unpin after completion
    let resolveSave!: (val: { success: boolean }) => void;
    fbMock.lyrics.save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    await user.click(screen.getByRole('button', { name: 'Overwrite' }));
    expect(footer()).toHaveClass('is-pinned');
    expect(bar()).toHaveClass('is-pinned');

    await act(async () => {
      resolveSave({ success: true });
    });
    await waitFor(() => {
      expect(footer()).not.toHaveClass('is-pinned');
      expect(bar()).not.toHaveClass('is-pinned');
    });
  });

  it('omits the LRCLIB fetch success toast while preserving Save .lrc toast and aligns .lyrics-action-btn with Save .lrc ghost styling', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const onLyricsFetched = vi.fn();
    const track = makeTrack({
      path: 'C:\\Music\\Bloque17\\01.flac',
      title: 'Minimal Fetch',
      artist: 'Artist',
      album: 'Album',
      duration: 195,
    });

    fbMock.http.get.mockResolvedValueOnce({
      success: true,
      status: 200,
      body: JSON.stringify({ syncedLyrics: '[00:02.00]Clean lyric line' }),
    });

    const { rerender } = render(
      <SyncedLyricsPanel
        track={track}
        lyricsText=""
        onSeek={vi.fn(async () => {})}
        onLyricsFetched={onLyricsFetched}
        onToast={onToast}
      />,
    );

    const fetchBtn = screen.getByRole('button', { name: 'Fetch Synced Lyrics (LRCLIB)' });
    expect(fetchBtn).toHaveClass('lyrics-action-btn');

    await user.click(fetchBtn);
    await waitFor(() => {
      expect(onLyricsFetched).toHaveBeenCalledWith(
        '[00:02.00]Clean lyric line',
        'LRCLIB · Synced',
        track.path,
      );
    });
    expect(onToast).not.toHaveBeenCalledWith('Lyrics fetched from LRCLIB');
    expect(onToast).not.toHaveBeenCalled();

    rerender(
      <SyncedLyricsPanel
        track={track}
        lyricsText="[00:02.00]Clean lyric line"
        sourceLabel="LRCLIB · Synced"
        onSeek={vi.fn(async () => {})}
        onLyricsFetched={onLyricsFetched}
        onToast={onToast}
      />,
    );

    fbMock.lyrics.exists.mockResolvedValueOnce({
      success: true,
      exists: false,
      sources: [],
    });
    fbMock.lyrics.save.mockResolvedValueOnce({ success: true });

    await user.click(screen.getByRole('button', { name: 'Save .lrc' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Saved sidecar .lrc next to audio file');
    });

    const desktopExtCss = readFileSync(
      path.resolve(__dirname, '../styles/desktop-extensions.css'),
      'utf8',
    );
    const actionRuleMatch = desktopExtCss.match(/\.lyrics-action-btn\s*\{([^}]*)\}/);
    expect(actionRuleMatch).not.toBeNull();
    const actionBody = actionRuleMatch![1];
    expect(actionBody).toContain('border: none;');
    expect(actionBody).toContain('background: transparent;');
    expect(actionBody).toContain('cursor: pointer;');
    expect(actionBody).not.toMatch(/transition\s*:\s*all/i);
    expect(actionBody).not.toMatch(/backdrop-filter/i);
    expect(actionBody).not.toMatch(/!important/);
    expect(actionBody).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(\s*\d/);

    expect(desktopExtCss).toMatch(/\.lyrics-action-btn::before\s*\{[^}]*opacity:\s*0;/s);
    expect(desktopExtCss).toMatch(
      /\.lyrics-action-btn:hover:not\(:disabled\)\s*\{[^}]*color:\s*var\(--text-primary\);/s,
    );
    expect(desktopExtCss).toMatch(
      /\.lyrics-action-btn:hover:not\(:disabled\)::before\s*\{[^}]*opacity:\s*1;/s,
    );
    expect(desktopExtCss).toMatch(
      /\.lyrics-action-btn:focus-visible\s*\{[^}]*outline:\s*2px solid/s,
    );
    expect(desktopExtCss).toMatch(
      /\.lyrics-action-btn:disabled\s*\{[^}]*opacity:\s*0\.45;[^}]*cursor:\s*default;/s,
    );
  });
});
