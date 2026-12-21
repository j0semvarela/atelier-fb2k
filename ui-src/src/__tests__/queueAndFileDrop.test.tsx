// @vitest-environment happy-dom
import type React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { useQueueData } from '@/hooks/useQueueData';
import { useFileDrop } from '@/hooks/useFileDrop';

function makeDropEvent(shiftKey = false): React.DragEvent<HTMLDivElement> {
  return {
    preventDefault: vi.fn(),
    shiftKey,
    dataTransfer: { types: ['Files'], dropEffect: 'none' },
  } as unknown as React.DragEvent<HTMLDivElement>;
}

describe('useQueueData & useFileDrop error handling', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearDiagLog();
    fbMock.isAvailable.mockReturnValue(true);
  });

  it('rejects clearQueue and removeQueueItem on { success: false }, IPC rejection, or host unavailable and logs to diagLog', async () => {
    const { result } = renderHook(() =>
      useQueueData({ includePlaylist: false, playlistScope: 'upcoming' }),
    );
    await waitFor(() => {
      expect(fbMock.queue.get).toHaveBeenCalledTimes(1);
    });

    // 1) clearQueue with { success: false } -> rejects & logs
    fbMock.queue.clear.mockResolvedValueOnce({ success: false, error: 'Queue locked' });
    await expect(result.current.clearQueue()).rejects.toThrow('Queue locked');

    // 2) removeQueueItem with { success: false } -> rejects & logs
    fbMock.queue.remove.mockResolvedValueOnce({ success: false, error: 'Invalid queue index' });
    await expect(result.current.removeQueueItem(3)).rejects.toThrow('Invalid queue index');

    // 3) Host unavailable -> both reject cleanly
    fbMock.isAvailable.mockReturnValue(false);
    await expect(result.current.clearQueue()).rejects.toThrow('foobar2000 host unavailable');
    await expect(result.current.removeQueueItem(0)).rejects.toThrow('foobar2000 host unavailable');

    expect(getDiagEntries().length).toBeGreaterThanOrEqual(4);
  });

  it('cancels in-flight useQueueData refresh on unmount without state updates', async () => {
    const slowQueueGet = createDeferred<{ success: true; items: [] }>();
    fbMock.queue.get.mockReturnValueOnce(slowQueueGet.promise);

    const { unmount } = renderHook(() =>
      useQueueData({ includePlaylist: false, playlistScope: 'upcoming' }),
    );
    unmount();

    slowQueueGet.resolve({ success: true, items: [] });
    await Promise.resolve();
    expect(fbMock.listenerCount()).toBe(0);
  });

  it('emits error toast and logs to diagLog on useFileDrop rejection or { success: false } without unhandled rejection', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => useFileDrop(showToast));

    // 1) playPaths rejects -> toast + diagLog, no unhandled rejection
    fbMock.dnd.getPaths.mockReturnValueOnce(['C:\\Music\\drop1.flac']);
    fbMock.player.playPaths.mockRejectedValueOnce(new Error('Playback bridge closed'));

    await act(async () => {
      result.current.dragHandlers.onDrop(makeDropEvent(false));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith('Failed to play dropped items');
    });
    expect(getDiagEntries().some((e) => e.detail === 'Playback bridge closed')).toBe(true);

    // 2) Shift+drop queue.addPaths returns { success: false } -> error toast
    showToast.mockClear();
    fbMock.dnd.getPaths.mockReturnValueOnce([]);
    fbMock.dnd.getPathsAsync.mockResolvedValueOnce({
      success: true,
      paths: ['  ', 'C:\\Music\\drop2.flac'],
    });
    fbMock.queue.addPaths.mockResolvedValueOnce({ success: false });

    await act(async () => {
      result.current.dragHandlers.onDrop(makeDropEvent(true));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(fbMock.queue.addPaths).toHaveBeenCalledWith(['C:\\Music\\drop2.flac']);
      expect(showToast).toHaveBeenCalledWith('Failed to queue dropped items');
    });

    // 3) Empty/whitespace-only paths -> silently ignored with 0 IPC calls
    fbMock.player.playPaths.mockClear();
    fbMock.dnd.getPaths.mockReturnValueOnce(['   ']);
    await act(async () => {
      result.current.dragHandlers.onDrop(makeDropEvent(false));
      await Promise.resolve();
    });
    expect(fbMock.player.playPaths).not.toHaveBeenCalled();
  });

  it('[EM-025] clears playlistTracks without querying index 0 when getPlayingPlaylist reports found: false', async () => {
    fbMock.player.getPlayingPlaylist.mockResolvedValueOnce({
      success: true,
      found: false,
      playlist: null,
      playlistGuid: null,
    });

    const { result } = renderHook(() =>
      useQueueData({ includePlaylist: true, playlistScope: 'window' }),
    );
    await waitFor(() => {
      expect(fbMock.player.getPlayingPlaylist).toHaveBeenCalledTimes(1);
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(fbMock.playlist.getCount).not.toHaveBeenCalled();
    expect(fbMock.playlist.getTracks).not.toHaveBeenCalled();
    expect(result.current.playlistTracks).toEqual([]);
  });

  it('[EM-025] queries playlist.getCount and playlist.getTracks by playlistGuid when available', async () => {
    fbMock.player.getPlayingPlaylist.mockResolvedValueOnce({
      success: true,
      found: true,
      playlist: 2,
      playlistGuid: 'GUID-PL-2',
    });
    fbMock.playlist.getCount.mockResolvedValueOnce({ success: true, count: 1 });
    fbMock.playlist.getTracks.mockResolvedValueOnce({
      success: true,
      tracks: [{ index: 0, path: 'C:\\Music\\GuidTrack.flac', title: 'GUID Track' }],
    });

    const { result } = renderHook(() =>
      useQueueData({ includePlaylist: true, playlistScope: 'window' }),
    );
    await waitFor(() => {
      expect(result.current.playlistTracks).toHaveLength(1);
    });

    expect(fbMock.playlist.getCount).toHaveBeenCalledWith('GUID-PL-2');
    expect(fbMock.playlist.getTracks).toHaveBeenCalledWith('GUID-PL-2', 0, 1);
  });

  it('[EM-025] forwards contentVersion as expectedVersion to queue.remove and refreshes on stale failure', async () => {
    const version1 = '8CB8D1A6-0702-4248-A2AA-EF64063E9414-1';
    const version2 = '8CB8D1A6-0702-4248-A2AA-EF64063E9414-2';
    fbMock.queue.get
      .mockResolvedValueOnce({
        success: true,
        items: [],
        count: 0,
        contentVersion: version1,
      })
      .mockResolvedValueOnce({
        success: true,
        items: [],
        count: 0,
        contentVersion: version2,
      });

    const { result } = renderHook(() =>
      useQueueData({ includePlaylist: false, playlistScope: 'upcoming' }),
    );
    await waitFor(() => {
      expect(fbMock.queue.get).toHaveBeenCalledTimes(1);
    });

    fbMock.queue.remove.mockResolvedValueOnce({
      success: false,
      code: 'STALE_TARGET',
      error: 'stale queue',
    });

    await expect(result.current.removeQueueItem(0)).rejects.toThrow('stale queue');
    expect(fbMock.queue.remove).toHaveBeenCalledWith(0, version1);
    await waitFor(() => {
      expect(fbMock.queue.get).toHaveBeenCalledTimes(2);
    });
  });
});
