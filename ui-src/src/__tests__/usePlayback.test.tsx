// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advanceTimersAndFlush,
  createDeferred,
  settleAsync,
} from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack as makeBaseTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

const extractPaletteMock = vi.fn();
const getCachedPaletteMock = vi.fn();

vi.mock('@/utils/colorExtract', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/colorExtract')>();
  return {
    ...actual,
    extractPaletteFromUrl: (...args: unknown[]) => extractPaletteMock(...args),
    getCachedPaletteForPath: (...args: unknown[]) => getCachedPaletteMock(...args),
  };
});

import type { DynamicPalette, Track } from '@/types/models';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';
import { artworkCache } from '@/services/artworkCache';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { TRACK_TECH_FIELD_SEP } from '@/services/fbActions';
import { playbackClock } from '@/services/playbackClock';
import {
  getVolumeSnapshot,
  isUnityVolume,
  resetVolumeState,
  syncVolumeState,
  volumeStore,
} from '@/services/volumeStore';
import { usePlayback } from '@/hooks/usePlayback';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return makeBaseTrack({
    handle: 'C:\\Music\\RAM\\01 Give Life.flac',
    path: 'C:\\Music\\RAM\\01 Give Life.flac',
    absolutePath: 'C:\\Music\\RAM\\01 Give Life.flac',
    title: 'Give Life Back to Music',
    artist: 'Daft Punk',
    artists: ['Daft Punk'],
    album: 'Random Access Memories',
    albumArtist: 'Daft Punk',
    albumArtists: ['Daft Punk'],
    genre: 'Electronic',
    date: '2013',
    duration: 274,
    fileSize: 90_000_000,
    bitrate: 2742,
    sampleRate: 88200,
    rating: 5,
    ...overrides,
  });
}

const WARM_PALETTE: DynamicPalette = {
  ...DEFAULT_PALETTE,
  accent: '#d4a35a',
  canvasTop: '#2b2218',
};

async function flushAct(): Promise<void> {
  await act(async () => {
    await settleAsync();
  });
}

describe('usePlayback', () => {
  beforeEach(async () => {
    resetMockFbSdk(fbMock);
    resetVolumeState();
    await artworkCache.clear(false, false);
    clearDiagLog();
    playbackClock.sync({ position: 0, duration: 0, playing: false });
    extractPaletteMock.mockReset().mockResolvedValue(WARM_PALETTE);
    getCachedPaletteMock.mockReset().mockReturnValue(undefined);

    class FakeImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      get src() {
        return this._src;
      }
      set src(val: string) {
        this._src = val;
        queueMicrotask(() => {
          this.onload?.();
        });
      }
      decode(): Promise<void> {
        return Promise.resolve();
      }
    }
    vi.stubGlobal('Image', FakeImage);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('hydrates playback, output devices, artwork, CSS palette variables, and playbackClock on mount', async () => {
    const track = makeTrack();
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track });
    fbMock.player.getPosition.mockResolvedValue({ success: true, position: 42.5, duration: 274 });
    fbMock.player.getVolume.mockResolvedValue({
      success: true,
      volume: 85,
      volumeDb: -3.5,
      isMuted: false,
    });
    fbMock.player.getOrder.mockResolvedValue({ success: true, orderName: 'repeat-playlist' });
    fbMock.player.getStopAfterCurrent.mockResolvedValue({ success: true, enabled: true });
    fbMock.titleformat.eval.mockResolvedValue({
      success: true,
      result: ['24', 'lossless', '', '2742', '88200', 'FLAC', '2'].join(TRACK_TECH_FIELD_SEP),
    });
    fbMock.artwork.getFb2kUrlByPath.mockResolvedValue({
      success: true,
      available: true,
      dataUrl: 'http://fb2k/art/ram.jpg',
    });
    fbMock.config.getOutputDevices.mockResolvedValue({
      success: true,
      devices: [
        {
          id: 'dac-1',
          outputId: 'wasapi',
          deviceId: 'dac-1',
          name: 'Topping E30 II',
          isCurrent: true,
        },
      ],
    });
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputName: 'WASAPI (exclusive)',
      deviceName: 'Topping E30 II',
      bitDepth: 24,
      bufferLength: 250,
      useDither: false,
      useFades: false,
    });

    const { result, unmount } = renderHook(() => usePlayback(0));

    await waitFor(() => {
      expect(result.current.palette.accent).toBe('#d4a35a');
      expect(result.current.outputState.currentOutputModule).toBe('WASAPI (exclusive)');
    });

    expect(result.current.playback.state).toBe('playing');
    expect(result.current.playback.track?.title).toBe('Give Life Back to Music');
    expect(getVolumeSnapshot().volume).toBe(85);
    expect(getVolumeSnapshot().volumeDb).toBe(-3.5);
    expect(result.current.playback.order).toBe('repeat-playlist');
    expect(result.current.playback.stopAfterCurrent).toBe(true);
    expect(result.current.playback.tech?.bitDepth).toBe(24);
    expect(result.current.coverUrl).toBe('http://fb2k/art/ram.jpg');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#d4a35a');
    expect(result.current.outputState.bitDepth).toBe(24);
    expect(playbackClock.getSnapshot().duration).toBe(274);
    expect(playbackClock.getSnapshot().position).toBeGreaterThanOrEqual(42.5);
    expect(fbMock.listenerCount()).toBeGreaterThan(0);

    unmount();
    expect(fbMock.listenerCount()).toBe(0);
  });

  it('coalesces rapid volume drags, ignores delayed host echoes during drag, and adopts final host dB', async () => {
    vi.useFakeTimers();
    fbMock.isAvailable.mockReturnValue(true);

    const { result, unmount } = renderHook(() => usePlayback(0));
    await flushAct();

    // Drag 40 -> 55 -> 72 while delayed host echoes (40, then 55) arrive mid-drag
    act(() => {
      void result.current.setVolume(40);
      fbMock.emit('playback:volumeChanged', { volume: 40, volumeDb: -19.9, muted: false });
      void result.current.setVolume(55);
      void result.current.setVolume(72);
      fbMock.emit('playback:volumeChanged', { volume: 55, volumeDb: -13.0, muted: false });
    });

    expect(getVolumeSnapshot().volume).toBe(72);
    expect(getVolumeSnapshot().isMuted).toBe(false);
    expect(fbMock.player.setVolume).not.toHaveBeenCalled();

    // Flush coalesced 45ms timer -> single IPC send with 72
    await act(async () => {
      await advanceTimersAndFlush(50);
    });
    expect(fbMock.player.setVolume).toHaveBeenCalledTimes(1);
    expect(fbMock.player.setVolume).toHaveBeenCalledWith(72);

    // Still inside settling hold window: stale 55 echo is ignored
    act(() => {
      fbMock.emit('playback:volumeChanged', { volume: 55, volumeDb: -13.0, muted: false });
    });
    expect(getVolumeSnapshot().volume).toBe(72);

    // Matching host echo adopts exact host volumeDb (-6.8) and closes hold window
    act(() => {
      fbMock.emit('playback:volumeChanged', { volume: 72, volumeDb: -6.8, muted: false });
    });
    expect(getVolumeSnapshot().volume).toBe(72);
    expect(getVolumeSnapshot().volumeDb).toBe(-6.8);

    // Subsequent external host volume change updates UI immediately
    act(() => {
      fbMock.emit('playback:volumeChanged', { volume: 35, volumeDb: -22.5, muted: false });
    });
    expect(getVolumeSnapshot().volume).toBe(35);
    expect(getVolumeSnapshot().volumeDb).toBe(-22.5);

    // Queue a volume change then immediately lock Bit-Perfect volume
    fbMock.player.setVolume.mockClear();
    let lockOk = false;
    await act(async () => {
      void result.current.setVolume(30);
      lockOk = await result.current.setBitPerfectVolume();
    });
    await act(async () => {
      vi.advanceTimersByTime(100);
    });

    expect(lockOk).toBe(true);
    expect(getVolumeSnapshot().volume).toBe(100);
    expect(getVolumeSnapshot().volumeDb).toBe(0);
    expect(fbMock.player.mute).toHaveBeenCalledWith(false);
    expect(fbMock.player.setVolume).toHaveBeenCalledTimes(1);
    expect(fbMock.player.setVolume).toHaveBeenCalledWith(100);

    // Pending volume timer must not fire after unmount
    fbMock.player.setVolume.mockClear();
    act(() => {
      void result.current.setVolume(60);
    });
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(fbMock.player.setVolume).not.toHaveBeenCalled();
  });

  it('reconciles volume from host when setVolume or setBitPerfectVolume fails, without overwriting newer drags', async () => {
    vi.useFakeTimers();
    fbMock.isAvailable.mockReturnValue(true);

    const { result } = renderHook(() => usePlayback(0));
    await flushAct();

    // 1) setVolume rejects -> reconciles with fb.player.getVolume()
    fbMock.player.setVolume.mockRejectedValueOnce(new Error('Volume IPC failed'));
    fbMock.player.getVolume.mockResolvedValueOnce({
      success: true,
      volume: 64,
      volumeDb: -9.7,
      isMuted: false,
    });

    act(() => {
      void result.current.setVolume(25);
    });
    expect(getVolumeSnapshot().volume).toBe(25);

    await act(async () => {
      await advanceTimersAndFlush(50);
    });

    expect(getVolumeSnapshot().volume).toBe(64);
    expect(getVolumeSnapshot().volumeDb).toBe(-9.7);

    // 2) Slow reconciliation from a failed setVolume must NOT overwrite a newer user drag
    const slowReconcile = createDeferred<{
      success: boolean;
      volume: number;
      volumeDb: number;
      isMuted: boolean;
    }>();
    fbMock.player.setVolume.mockResolvedValueOnce({ success: false });
    fbMock.player.getVolume.mockReturnValueOnce(slowReconcile.promise);

    act(() => {
      void result.current.setVolume(30);
    });
    await act(async () => {
      await advanceTimersAndFlush(50);
    });

    // User drags to 88 before slowReconcile resolves
    act(() => {
      void result.current.setVolume(88);
    });
    expect(getVolumeSnapshot().volume).toBe(88);

    slowReconcile.resolve({ success: true, volume: 64, volumeDb: -9.7, isMuted: false });
    await flushAct();
    expect(getVolumeSnapshot().volume).toBe(88);

    // 3) setBitPerfectVolume returns false and reconciles when host rejects
    fbMock.player.mute.mockResolvedValueOnce({ success: true });
    fbMock.player.setVolume.mockRejectedValueOnce(new Error('DAC locked'));
    fbMock.player.getVolume.mockResolvedValueOnce({
      success: true,
      volume: 74,
      volumeDb: -6.5,
      isMuted: false,
    });

    let ok = true;
    await act(async () => {
      ok = await result.current.setBitPerfectVolume();
    });
    expect(ok).toBe(false);
    expect(getVolumeSnapshot().volume).toBe(74);
    expect(getVolumeSnapshot().volumeDb).toBe(-6.5);
  });

  it('preserves coverUrl with zero artwork IPC when switching tracks within the same album', async () => {
    const track1 = makeTrack({
      path: 'C:\\Music\\RAM\\01 Give Life.flac',
      absolutePath: 'C:\\Music\\RAM\\01 Give Life.flac',
      title: 'Give Life Back to Music',
    });
    const track2 = makeTrack({
      handle: 'C:\\Music\\RAM\\08 Get Lucky.flac',
      path: 'C:\\Music\\RAM\\08 Get Lucky.flac',
      absolutePath: 'C:\\Music\\RAM\\08 Get Lucky.flac',
      title: 'Get Lucky',
      trackNumber: 8,
    });
    const trackOtherAlbum = makeTrack({
      handle: 'C:\\Music\\InRainbows\\01 15 Step.flac',
      path: 'C:\\Music\\InRainbows\\01 15 Step.flac',
      absolutePath: 'C:\\Music\\InRainbows\\01 15 Step.flac',
      title: '15 Step',
      album: 'In Rainbows',
      artist: 'Radiohead',
    });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track: track1 });
    fbMock.artwork.getFb2kUrlByPath.mockResolvedValue({
      success: true,
      available: true,
      dataUrl: 'http://fb2k/art/ram.jpg',
    });

    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(result.current.coverUrl).toBe('http://fb2k/art/ram.jpg');
    });
    expect(fbMock.artwork.getFb2kUrlByPath).toHaveBeenCalledTimes(1);

    // Switch to another track in the exact same album & folder
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track: track2 });
    fbMock.titleformat.eval.mockResolvedValue({
      success: true,
      result: ['24', 'lossless', '', '2688', '88200', 'FLAC', '2'].join(TRACK_TECH_FIELD_SEP),
    });
    act(() => {
      fbMock.emit('playback:trackChanged');
    });
    await waitFor(() => {
      expect(result.current.playback.track?.title).toBe('Get Lucky');
      expect(result.current.playback.tech?.bitrate).toBe(2688);
    });

    expect(result.current.coverUrl).toBe('http://fb2k/art/ram.jpg');
    expect(fbMock.artwork.getFb2kUrlByPath).toHaveBeenCalledTimes(1);

    // Switch to a different album -> fetches new artwork
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: true,
      track: trackOtherAlbum,
    });
    fbMock.artwork.getFb2kUrlByPath.mockResolvedValue({
      success: true,
      available: true,
      dataUrl: 'http://fb2k/art/in-rainbows.jpg',
    });
    act(() => {
      fbMock.emit('playback:trackChanged');
    });
    await waitFor(() => {
      expect(result.current.coverUrl).toBe('http://fb2k/art/in-rainbows.jpg');
    });
    expect(fbMock.artwork.getFb2kUrlByPath).toHaveBeenCalledTimes(2);
  });

  it('retains active coverUrl in artworkCache across clear() and releases it on unmount', async () => {
    const track = makeTrack();
    const retainSpy = vi.spyOn(artworkCache, 'retain');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:retained-cover-1');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
    } as Response);

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track });
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValue({
      success: true,
      artworks: [{ path: track.path, available: true, dataUrl: 'http://fb2k/art/ram.jpg' }],
    });
    fbMock.artwork.getFb2kUrlByPath.mockResolvedValue({ success: true, available: false });
    fbMock.artwork.getCurrent.mockResolvedValue({ success: true, available: false });

    // Seed blob URL in artworkCache session memCache
    const seeded = await new Promise<string | null>((resolve) => {
      artworkCache.request(track.path, resolve);
    });
    expect(seeded).toBe('blob:retained-cover-1');

    const { result, unmount } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(result.current.coverUrl).toBe('blob:retained-cover-1');
    });
    expect(retainSpy).toHaveBeenCalledWith(track.path);

    // Clearing cache while mounted must defer revoking the retained active blob URL
    await artworkCache.clear(false, false);
    expect(revokeSpy).not.toHaveBeenCalledWith('blob:retained-cover-1');

    // Unmounting releases retention and flushes deferred revocation after microtask grace
    unmount();
    await waitFor(() => {
      expect(revokeSpy).toHaveBeenCalledWith('blob:retained-cover-1');
    });
  });

  it('guards against out-of-order dynamicInfo, trackChanged, and orderChanged async races', async () => {
    const track1 = makeTrack({ title: 'Track One' });
    const track2 = makeTrack({
      handle: 'C:\\Music\\Other\\02 Two.flac',
      path: 'C:\\Music\\Other\\02 Two.flac',
      absolutePath: 'C:\\Music\\Other\\02 Two.flac',
      album: 'Other Album',
      title: 'Track Two',
    });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track: track1 });
    fbMock.titleformat.eval.mockResolvedValue({
      success: true,
      result: ['16', 'lossless', '', '900', '44100', 'FLAC', '2'].join(TRACK_TECH_FIELD_SEP),
    });

    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(result.current.playback.tech?.bitrate).toBe(900);
    });

    // 1) Out-of-order dynamicInfo: first eval resolves AFTER second eval
    const dyn1 = createDeferred<{ success: boolean; result: string }>();
    const dyn2 = createDeferred<{ success: boolean; result: string }>();
    fbMock.titleformat.eval.mockReturnValueOnce(dyn1.promise).mockReturnValueOnce(dyn2.promise);

    act(() => {
      fbMock.emit('playback:dynamicInfo', { bitrate: 128 });
      fbMock.emit('playback:dynamicInfo', { bitrate: 3200 });
    });

    dyn2.resolve({
      success: true,
      result: ['24', 'lossless', '', '3200', '96000', 'FLAC', '2'].join(TRACK_TECH_FIELD_SEP),
    });
    await waitFor(() => {
      expect(result.current.playback.tech?.bitrate).toBe(3200);
    });

    dyn1.resolve({
      success: true,
      result: ['16', 'lossless', '', '128', '44100', 'MP3', '2'].join(TRACK_TECH_FIELD_SEP),
    });
    await flushAct();
    expect(result.current.playback.tech?.bitrate).toBe(3200);
    expect(result.current.playback.tech?.codec).toBe('FLAC');

    // Verify dynamicInfo queried live %bitrate% against the playing track (no static path arg)
    const dynCalls = fbMock.titleformat.eval.mock.calls.filter(
      ([pat, p]) => typeof pat === 'string' && pat.includes('%bitrate%') && p === undefined,
    );
    expect(dynCalls.length).toBeGreaterThanOrEqual(2);

    // 2) Out-of-order trackChanged: first getCurrentTrack resolves AFTER second
    const tr1 = createDeferred<{ success: boolean; found: boolean; track: Track }>();
    const tr2 = createDeferred<{ success: boolean; found: boolean; track: Track }>();
    fbMock.player.getCurrentTrack.mockReturnValueOnce(tr1.promise).mockReturnValueOnce(tr2.promise);

    act(() => {
      fbMock.emit('playback:trackChanged');
      fbMock.emit('playback:trackChanged');
    });

    tr2.resolve({ success: true, found: true, track: track2 });
    await waitFor(() => {
      expect(result.current.playback.track?.title).toBe('Track Two');
    });

    tr1.resolve({ success: true, found: true, track: track1 });
    await flushAct();
    expect(result.current.playback.track?.title).toBe('Track Two');

    // 3) Out-of-order orderChanged: slow fallback getOrder() must not overwrite newer indexed event
    const slowOrder = createDeferred<{ success: true; orderName: 'default' }>();
    fbMock.player.getOrder.mockReturnValueOnce(slowOrder.promise);

    act(() => {
      fbMock.emit('playback:orderChanged', {}); // triggers async getOrder()
      fbMock.emit('playback:orderChanged', { orderIndex: 4 }); // 'shuffle-tracks'
    });
    expect(result.current.playback.order).toBe('shuffle-tracks');

    slowOrder.resolve({ success: true, orderName: 'default' });
    await flushAct();
    expect(result.current.playback.order).toBe('shuffle-tracks');
  });

  it('handles IPC rejections and returns discriminated results for toggleStopAfterCurrent', async () => {
    fbMock.isAvailable.mockReturnValue(true);

    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(fbMock.player.getState).toHaveBeenCalledTimes(1);
    });

    // Discriminated toggleStopAfterCurrent cases: enabled=true, enabled=false, success=false, IPC rejection
    fbMock.player.toggleStopAfterCurrent
      .mockResolvedValueOnce({ success: true, enabled: true })
      .mockResolvedValueOnce({ success: true, enabled: false })
      .mockResolvedValueOnce({ success: false })
      .mockRejectedValueOnce(new Error('IPC down'));

    await act(async () => {
      expect(await result.current.toggleStopAfterCurrent()).toEqual({ ok: true, enabled: true });
      expect(await result.current.toggleStopAfterCurrent()).toEqual({ ok: true, enabled: false });
      expect(await result.current.toggleStopAfterCurrent()).toEqual({ ok: false });
      expect(await result.current.toggleStopAfterCurrent()).toEqual({ ok: false });
    });

    fbMock.player.toggle.mockRejectedValue(new Error('IPC down'));
    fbMock.player.next.mockRejectedValue(new Error('IPC down'));
    fbMock.player.prev.mockRejectedValue(new Error('IPC down'));
    fbMock.player.stop.mockRejectedValue(new Error('IPC down'));
    fbMock.player.seek.mockRejectedValue(new Error('IPC down'));
    fbMock.player.toggleMute.mockRejectedValue(new Error('IPC down'));
    fbMock.player.setOrder.mockRejectedValue(new Error('IPC down'));
    fbMock.config.setOutputBuffer.mockRejectedValue(new Error('IPC down'));
    fbMock.config.setOutputDevice.mockRejectedValue(new Error('IPC down'));
    fbMock.player.getCurrentTrack.mockRejectedValue(new Error('IPC down'));
    fbMock.player.getOrder.mockRejectedValue(new Error('IPC down'));

    await act(async () => {
      await result.current.togglePlayPause();
      await result.current.nextTrack();
      await result.current.prevTrack();
      await result.current.stopPlayback();
      await result.current.seekTo(12);
      await result.current.toggleMute();
      await result.current.toggleShuffle();
      await result.current.cycleRepeat();
      const orderOk = await result.current.setPlaybackOrder('random');
      const bufOk = await result.current.setOutputBufferMs(500);
      const devOk = await result.current.selectOutputDevice('out', 'dev');
      expect(orderOk).toBe(false);
      expect(bufOk).toBe(false);
      expect(devOk).toBe(false);

      fbMock.emit('playback:trackChanged');
      fbMock.emit('playback:orderChanged', {});
    });
    await flushAct();

    expect(playbackClock.getSnapshot().position).toBe(12);

    const diag = getDiagEntries();
    expect(diag.length).toBeGreaterThanOrEqual(10);
    expect(diag.some((e) => e.scope === 'playback' && e.detail === 'IPC down')).toBe(true);
  });

  it('updates playbackClock on time/seeked events without mutating React playback snapshot', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(fbMock.player.getState).toHaveBeenCalledTimes(1);
    });

    const beforePlaybackRef = result.current.playback;
    act(() => {
      fbMock.emit('playback:time', { position: 33.2 });
      fbMock.emit('playback:seeked', { position: 50.0 });
    });

    expect(result.current.playback).toBe(beforePlaybackRef);
    expect(playbackClock.getSnapshot().position).toBeCloseTo(50.0, 2);

    act(() => {
      fbMock.emit('playback:paused', { paused: true });
      fbMock.emit('playback:volumeChanged', { volume: 65, volumeDb: -9.5, muted: false });
      fbMock.emit('playback:stopAfterCurrentChanged', { enabled: true });
    });

    expect(result.current.playback.state).toBe('paused');
    expect(getVolumeSnapshot().volume).toBe(65);
    expect(getVolumeSnapshot().volumeDb).toBe(-9.5);
    expect(result.current.playback.stopAfterCurrent).toBe(true);

    act(() => {
      fbMock.emit('playback:stateChanged', { state: 'playing', position: 10, duration: 200 });
      fbMock.emit('playback:stopped');
    });
    expect(result.current.playback.state).toBe('stopped');
    expect(result.current.playback.duration).toBe(200);
  });

  it('executes shuffle, repeat, order, stop-after-current, buffer, and output device actions cleanly', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputName: 'ASIO',
      deviceName: 'Chord Mojo',
      bitDepth: 32,
      bufferLength: 500,
      useDither: false,
      useFades: false,
    });

    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(result.current.outputState.currentOutputModule).toBe('ASIO');
    });

    await act(async () => {
      await result.current.toggleShuffle();
    });
    expect(result.current.playback.order).toBe('shuffle-tracks');

    await act(async () => {
      await result.current.toggleShuffle();
    });
    expect(result.current.playback.order).toBe('default');

    await act(async () => {
      await result.current.cycleRepeat();
    });
    expect(result.current.playback.order).toBe('repeat-playlist');

    await act(async () => {
      await result.current.cycleRepeat();
    });
    expect(result.current.playback.order).toBe('repeat-track');

    await act(async () => {
      await result.current.cycleRepeat();
    });
    expect(result.current.playback.order).toBe('default');

    await act(async () => {
      const okOrder = await result.current.setPlaybackOrder('shuffle-albums');
      const resSac = await result.current.toggleStopAfterCurrent();
      const okBuf = await result.current.setOutputBufferMs(500);
      const okDev = await result.current.selectOutputDevice('asio', 'mojo');
      expect(okOrder).toBe(true);
      expect(resSac).toEqual({ ok: true, enabled: true });
      expect(okBuf).toBe(true);
      expect(okDev).toBe(true);
    });

    expect(result.current.playback.order).toBe('shuffle-albums');
    expect(result.current.playback.stopAfterCurrent).toBe(true);
    expect(result.current.outputState.bufferLength).toBe(500);
    expect(result.current.outputState.currentOutputModule).toBe('ASIO');
  });

  it('upgrades 720px instant preview to 1400px on track 2 of the same album after track 1 hi-res fetch is superseded', async () => {
    const track1 = makeTrack({
      handle: 'C:\\Music\\RAM\\01 Give Life.flac',
      path: 'C:\\Music\\RAM\\01 Give Life.flac',
      absolutePath: 'C:\\Music\\RAM\\01 Give Life.flac',
      title: 'Give Life Back to Music',
    });
    const track2 = makeTrack({
      handle: 'C:\\Music\\RAM\\02 The Game of Love.flac',
      path: 'C:\\Music\\RAM\\02 The Game of Love.flac',
      absolutePath: 'C:\\Music\\RAM\\02 The Game of Love.flac',
      title: 'The Game of Love',
      trackNumber: 2,
    });
    const track3 = makeTrack({
      handle: 'C:\\Music\\RAM\\03 Giorgio.flac',
      path: 'C:\\Music\\RAM\\03 Giorgio.flac',
      absolutePath: 'C:\\Music\\RAM\\03 Giorgio.flac',
      title: 'Giorgio by Moroder',
      trackNumber: 3,
    });

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumb-720');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
    } as Response);

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValue({
      success: true,
      artworks: [{ path: track1.path, available: true, dataUrl: 'http://fb2k/art/ram-720.jpg' }],
    });

    artworkCache.registerAlbumAliases([
      {
        title: 'Random Access Memories',
        coverTrackPath: track1.path,
        tracks: [track1, track2, track3],
      },
    ]);

    // Pre-seed 720px canonical cover in session memCache (NOT hiResCache)
    const seeded720 = await new Promise<string | null>((resolve) => {
      artworkCache.request(track1.path, resolve);
    });
    expect(seeded720).toBe('blob:thumb-720');

    // Track 1 starts playing while its 1400px hi-res lookup is still pending
    const track1HiRes = createDeferred<{
      success: true;
      available: boolean;
      dataUrl?: string;
    }>();
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track: track1 });
    fbMock.artwork.getFb2kUrlByPath.mockReturnValueOnce(track1HiRes.promise).mockResolvedValueOnce({
      success: true,
      available: true,
      dataUrl: 'http://fb2k/art/ram-1400.jpg',
    });

    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(result.current.coverUrl).toBe('blob:thumb-720');
      expect(fbMock.artwork.getFb2kUrlByPath).toHaveBeenCalledTimes(1);
    });

    // Skip to Track 2 of the SAME album BEFORE Track 1's 1400px resolves
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track: track2 });
    act(() => {
      fbMock.emit('playback:trackChanged');
    });

    // Track 2 must NOT treat the 720px preview as confirmed hi-res; it must upgrade to 1400px
    await waitFor(() => {
      expect(result.current.playback.track?.title).toBe('The Game of Love');
      expect(result.current.coverUrl).toBe('http://fb2k/art/ram-1400.jpg');
    });
    expect(fbMock.artwork.getFb2kUrlByPath).toHaveBeenCalledTimes(2);

    // Resolve stale Track 1 promise -> ignored
    track1HiRes.resolve({
      success: true,
      available: true,
      dataUrl: 'http://fb2k/art/ram-stale.jpg',
    });
    await flushAct();
    expect(result.current.coverUrl).toBe('http://fb2k/art/ram-1400.jpg');

    // Track 3 of the SAME album now hits confirmed hi-res sameAlbumActive -> 0 extra artwork IPC
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track: track3 });
    act(() => {
      fbMock.emit('playback:trackChanged');
    });
    await waitFor(() => {
      expect(result.current.playback.track?.title).toBe('Giorgio by Moroder');
    });
    expect(result.current.coverUrl).toBe('http://fb2k/art/ram-1400.jpg');
    expect(fbMock.artwork.getFb2kUrlByPath).toHaveBeenCalledTimes(2);
  });

  it('does not fabricate a 1000 ms bufferLength when getOutputConfig fails', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getOutputConfig.mockResolvedValue({ success: false });

    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(fbMock.config.getOutputConfig).toHaveBeenCalledTimes(1);
    });

    expect(result.current.outputState.bufferLength).toBe(0);
    expect(result.current.outputState.bitDepth).toBe(0);
  });

  it('[EM-026] ignores non-finite setVolume(NaN), preserves muted updates during drag, and accepts ±1% echo', async () => {
    vi.useFakeTimers();
    fbMock.isAvailable.mockReturnValue(true);

    const { result } = renderHook(() => usePlayback(0));
    await flushAct();

    // Start from known 62% unmuted
    act(() => {
      fbMock.emit('playback:volumeChanged', { volume: 62, volumeDb: -10.3, muted: false });
    });
    expect(getVolumeSnapshot()).toEqual({ volume: 62, volumeDb: -10.3, isMuted: false });

    // Non-finite values must be a safe no-op (never mute/clamp to 0%)
    fbMock.player.setVolume.mockClear();
    await act(async () => {
      await result.current.setVolume(Number.NaN);
      await result.current.setVolume(Number.POSITIVE_INFINITY);
      await advanceTimersAndFlush(60);
    });
    expect(getVolumeSnapshot()).toEqual({ volume: 62, volumeDb: -10.3, isMuted: false });
    expect(fbMock.player.setVolume).not.toHaveBeenCalled();

    // Drag to 72; external muted: true arrives with stale volume 55 -> muted MUST NOT be dropped
    act(() => {
      void result.current.setVolume(72);
      fbMock.emit('playback:volumeChanged', { volume: 55, volumeDb: -13.0, muted: true });
    });
    expect(getVolumeSnapshot().volume).toBe(72);
    expect(getVolumeSnapshot().isMuted).toBe(true);

    // Flush 45ms timer -> settling hold accepts ±1% host rounding echo (73 for 72) and clears hold
    await act(async () => {
      await advanceTimersAndFlush(50);
    });
    act(() => {
      fbMock.emit('playback:volumeChanged', { volume: 73, volumeDb: -6.4, muted: false });
    });
    expect(getVolumeSnapshot().volume).toBe(73);
    expect(getVolumeSnapshot().volumeDb).toBe(-6.4);
    expect(getVolumeSnapshot().isMuted).toBe(false);
  });

  it('[EM-027] caches paused playbackClock snapshots, clamps duration shrink and monotonic clock, and isolates throwing listeners', () => {
    const nowSpy = vi.spyOn(performance, 'now');
    nowSpy.mockReturnValue(1000);
    playbackClock.sync({ position: 120, duration: 200, playing: false });

    // Referential stability when paused
    const snapA = playbackClock.getSnapshot();
    const snapB = playbackClock.getSnapshot();
    expect(snapA).toBe(snapB);

    // Shrinking duration while paused clamps anchorPos <= duration
    playbackClock.sync({ duration: 60 });
    expect(playbackClock.getSnapshot()).toEqual({ position: 60, duration: 60 });

    // Backwards performance.now() must never yield negative elapsed/position
    nowSpy.mockReturnValue(1000);
    playbackClock.sync({ position: 10, duration: 100, playing: true });
    nowSpy.mockReturnValue(400);
    expect(playbackClock.getSnapshot().position).toBe(10);

    // Throwing listener must not prevent subsequent subscribers from updating
    const goodListener = vi.fn();
    const unsubBad = playbackClock.subscribe(() => {
      throw new Error('clock listener boom');
    });
    const unsubGood = playbackClock.subscribe(goodListener);
    try {
      expect(() => playbackClock.sync({ position: 15, playing: false })).not.toThrow();
      expect(goodListener).toHaveBeenCalledWith({ position: 15, duration: 100 });
    } finally {
      unsubBad();
      unsubGood();
    }
  });

  it('[EM-083] clamps volumeStore ranges, enforces coherent isUnityVolume, and isolates throwing subscribers', () => {
    syncVolumeState({ volume: 150, volumeDb: 12, isMuted: false });
    expect(getVolumeSnapshot()).toEqual({ volume: 100, volumeDb: 0, isMuted: false });

    syncVolumeState({ volume: -20, volumeDb: -150, isMuted: false });
    expect(getVolumeSnapshot()).toEqual({ volume: 0, volumeDb: -100, isMuted: false });

    expect(isUnityVolume({ volume: 100, volumeDb: -12, isMuted: false })).toBe(false);
    expect(isUnityVolume({ volume: 100, volumeDb: 0, isMuted: false })).toBe(true);

    const goodListener = vi.fn();
    const unsubBad = volumeStore.subscribe(() => {
      throw new Error('volume listener boom');
    });
    const unsubGood = volumeStore.subscribe(goodListener);
    try {
      expect(() => syncVolumeState({ volume: 55, volumeDb: -12.5 })).not.toThrow();
      expect(goodListener).toHaveBeenCalledTimes(1);
    } finally {
      unsubBad();
      unsubGood();
    }
  });

  it('[EM-084.1] queues a pending output refresh when refreshOutputDevices is called concurrently', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    const firstOutput = createDeferred<{ success: true; devices: [] }>();
    fbMock.config.getOutputDevices.mockReturnValueOnce(firstOutput.promise).mockResolvedValueOnce({
      success: true,
      devices: [
        {
          id: 'dac-2',
          outputId: 'wasapi',
          deviceId: 'dac-2',
          name: 'Refreshed DAC',
          isCurrent: true,
        },
      ],
    });

    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(fbMock.config.getOutputDevices).toHaveBeenCalledTimes(1);
    });

    act(() => {
      void result.current.refreshOutputDevices();
    });
    firstOutput.resolve({ success: true, devices: [] });
    await flushAct();
    await waitFor(() => {
      expect(fbMock.config.getOutputDevices).toHaveBeenCalledTimes(2);
    });
    expect(result.current.outputState.currentDeviceName).toBe('Refreshed DAC');
  });

  it('[EM-084.2] ignores playback:stopped when reason is starting_another', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(fbMock.player.getState).toHaveBeenCalledTimes(1);
    });

    act(() => {
      fbMock.emit('playback:stateChanged', { state: 'playing', position: 88, duration: 180 });
      fbMock.emit('playback:stopped', { reason: 'starting_another' });
    });

    expect(result.current.playback.state).toBe('playing');
    expect(playbackClock.getSnapshot().position).toBeGreaterThanOrEqual(88);
  });

  it('[EM-084.3] falls back to stopped when getCurrentTrack and getState fail on playback:trackChanged', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(fbMock.player.getState).toHaveBeenCalledTimes(1);
    });

    fbMock.player.getCurrentTrack.mockResolvedValueOnce({
      success: false,
      code: 'INTERNAL_ERROR',
      error: 'track failed',
    });
    fbMock.player.getState.mockResolvedValueOnce({
      success: false,
      code: 'INTERNAL_ERROR',
      error: 'state failed',
    });
    act(() => {
      fbMock.emit('playback:trackChanged');
    });
    await flushAct();

    expect(result.current.playback.track).toBeNull();
    expect(result.current.playback.state).toBe('stopped');
  });

  it('[EM-084.4] preserves existing volumeStore snapshot when hydrateAll gets !volRes.success', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    syncVolumeState({ volume: 42, volumeDb: -18, isMuted: false });
    fbMock.player.getVolume.mockResolvedValueOnce({
      success: false,
      code: 'INTERNAL_ERROR',
      error: 'volume unreadable',
    });

    renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(fbMock.player.getVolume).toHaveBeenCalledTimes(1);
    });
    await flushAct();

    expect(getVolumeSnapshot()).toEqual({ volume: 42, volumeDb: -18, isMuted: false });
  });

  it('[EM-084.5] logs artwork fetch failures to diagLog instead of silently swallowing them', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    const artTrack = makeTrack({ path: 'C:\\Music\\ArtFail.flac', title: 'Art Fail' });
    fbMock.player.getState.mockResolvedValueOnce({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValueOnce({
      success: true,
      found: true,
      track: artTrack,
    });
    vi.spyOn(artworkCache, 'getCurrentHighResInfo').mockRejectedValueOnce(
      new Error('artwork bridge down'),
    );

    renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(
        getDiagEntries().some(
          (e) =>
            e.scope === 'artwork' &&
            e.level === 'warn' &&
            e.message === 'Failed to load high-resolution track artwork' &&
            e.detail === 'artwork bridge down',
        ),
      ).toBe(true);
    });
  });

  it('[EM-084.6] clears pending volume drag timer and hold state on unmount', async () => {
    vi.useFakeTimers();
    fbMock.isAvailable.mockReturnValue(true);
    const { result, unmount } = renderHook(() => usePlayback(0));
    await flushAct();

    fbMock.player.setVolume.mockClear();
    act(() => {
      void result.current.setVolume(61);
    });
    unmount();
    await act(async () => {
      await advanceTimersAndFlush(100);
    });
    expect(fbMock.player.setVolume).not.toHaveBeenCalled();
  });

  it('[TM-032] ignores stale getTrackTech response when switching subsong 1 -> 2 on the same cue path', async () => {
    const cueSub1 = makeTrack({
      handle: 'C:\\Music\\Live.cue|subsong:1',
      path: 'C:\\Music\\Live.cue',
      absolutePath: 'C:\\Music\\Live.cue',
      subsong: 1,
      title: 'Live Part 1',
      album: 'Live Set',
    });
    const cueSub2 = makeTrack({
      handle: 'C:\\Music\\Live.cue|subsong:2',
      path: 'C:\\Music\\Live.cue',
      absolutePath: 'C:\\Music\\Live.cue',
      subsong: 2,
      title: 'Live Part 2',
      album: 'Live Set',
    });

    const techSub1 = createDeferred<{ success: true; result: string }>();
    const techSub2 = createDeferred<{ success: true; result: string }>();

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValueOnce({
      success: true,
      found: true,
      track: cueSub1,
    });
    fbMock.titleformat.eval
      .mockReturnValueOnce(techSub1.promise)
      .mockReturnValueOnce(techSub2.promise);

    const { result } = renderHook(() => usePlayback(0));
    await waitFor(() => {
      expect(result.current.playback.track?.subsong).toBe(1);
    });

    // Switch to subsong 2 on the exact same cue path before subsong 1 tech resolves
    fbMock.player.getCurrentTrack.mockResolvedValueOnce({
      success: true,
      found: true,
      track: cueSub2,
    });
    act(() => {
      fbMock.emit('playback:trackChanged');
    });
    await waitFor(() => {
      expect(result.current.playback.track?.subsong).toBe(2);
    });

    // Resolve subsong 2 tech first
    techSub2.resolve({
      success: true,
      result: ['24', 'lossless', '', '2444', '96000', 'FLAC', '2'].join(TRACK_TECH_FIELD_SEP),
    });
    await waitFor(() => {
      expect(result.current.playback.tech?.bitrate).toBe(2444);
    });

    // Now resolve stale subsong 1 tech -> must NOT overwrite subsong 2 tech
    techSub1.resolve({
      success: true,
      result: ['16', 'lossless', '', '1111', '44100', 'FLAC', '2'].join(TRACK_TECH_FIELD_SEP),
    });
    await flushAct();
    expect(result.current.playback.track?.subsong).toBe(2);
    expect(result.current.playback.tech?.bitrate).toBe(2444);
    expect(result.current.playback.tech?.bitDepth).toBe(24);
  });

  it('[AUD-029] removes and re-attaches playbackClock visibilitychange listener idempotently with a stable handler reference', () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval');
    const hiddenDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    let isHidden = false;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => isHidden,
    });

    const listener = vi.fn();
    const unsub = playbackClock.subscribe(listener);

    try {
      // Idempotent attach while already attached must not register a duplicate listener
      playbackClock.attachVisibilityListener();
      expect(addSpy.mock.calls.filter(([evt]) => evt === 'visibilitychange')).toHaveLength(0);

      // Start playing so the active interval timer is running before dispose()
      playbackClock.sync({ position: 20, duration: 180, playing: true });
      listener.mockClear();

      // Visibility change while attached: hidden pauses timer, visible resumes and emits
      isHidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(listener).not.toHaveBeenCalled();

      isHidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(listener).toHaveBeenCalledTimes(1);
      listener.mockClear();

      // First dispose() clears active timer and removes visibilitychange listener once
      clearIntervalSpy.mockClear();
      playbackClock.dispose();
      const removedCalls = removeSpy.mock.calls.filter(([evt]) => evt === 'visibilitychange');
      expect(removedCalls).toHaveLength(1);
      expect(typeof removedCalls[0][1]).toBe('function');
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);

      // Second dispose() is strictly idempotent (no duplicate removeEventListener / clearInterval)
      playbackClock.dispose();
      expect(removeSpy.mock.calls.filter(([evt]) => evt === 'visibilitychange')).toHaveLength(1);
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);

      // Events fired while disposed must not emit
      document.dispatchEvent(new Event('visibilitychange'));
      expect(listener).not.toHaveBeenCalled();

      // Re-attaching uses the exact same stable handler reference and is idempotent
      playbackClock.attachVisibilityListener();
      playbackClock.attachVisibilityListener();
      const addedCalls = addSpy.mock.calls.filter(([evt]) => evt === 'visibilitychange');
      expect(addedCalls).toHaveLength(1);
      expect(addedCalls[0][1]).toBe(removedCalls[0][1]);

      // Visibility listener works again after re-attach
      document.dispatchEvent(new Event('visibilitychange'));
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
      playbackClock.sync({ position: 0, duration: 0, playing: false });
      playbackClock.attachVisibilityListener();
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        delete (document as unknown as Record<string, unknown>).hidden;
      }
      addSpy.mockRestore();
      removeSpy.mockRestore();
      clearIntervalSpy.mockRestore();
    }
  });
});
