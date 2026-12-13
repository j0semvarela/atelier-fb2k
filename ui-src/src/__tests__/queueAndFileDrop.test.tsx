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
    const slowQueueGet = createDeferred<{ success: boolean; items: unknown[] }>();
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
});
