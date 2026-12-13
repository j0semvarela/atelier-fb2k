import { useCallback, useRef, useState } from 'react';
import type React from 'react';
import fb from 'foo-webview-sdk';
import { logDiag } from '@/services/diagLog';

export function useFileDrop(showToast: (msg: string) => void) {
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);

  const onDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  }, []);

  const onDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.shiftKey ? 'copy' : 'move';
  }, []);

  const onDragLeave = useCallback(() => {
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingFiles(false);
  }, []);

  const onDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      const queueMode = e.shiftKey;
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      if (!fb.isAvailable()) return;

      try {
        let paths = fb.dnd.getPaths();
        if (!paths || paths.length === 0) {
          try {
            const asyncRes = await fb.dnd.getPathsAsync();
            if (asyncRes.success && Array.isArray(asyncRes.paths)) {
              paths = asyncRes.paths;
            }
          } catch (asyncErr) {
            logDiag('playback', 'Failed to read async dropped file paths', asyncErr);
          }
        }

        const validPaths = (paths ?? []).filter(
          (p): p is string => typeof p === 'string' && p.trim().length > 0,
        );
        if (validPaths.length === 0) return;

        if (queueMode) {
          const res = await fb.queue.addPaths(validPaths);
          if (res.success) {
            showToast(
              `Queued ${validPaths.length} dropped item${validPaths.length > 1 ? 's' : ''}`,
            );
          } else {
            logDiag('playback', 'Queue dropped paths returned unsuccessful response');
            showToast('Failed to queue dropped items');
          }
        } else {
          const res = await fb.player.playPaths(validPaths, { startIndex: 0, replace: false });
          if (res.success) {
            showToast(
              `Playing ${validPaths.length} dropped item${validPaths.length > 1 ? 's' : ''}`,
            );
          } else {
            logDiag('playback', 'Play dropped paths returned unsuccessful response');
            showToast('Failed to play dropped items');
          }
        }
      } catch (err) {
        logDiag('playback', 'Dropped files action failed', err);
        showToast(queueMode ? 'Failed to queue dropped items' : 'Failed to play dropped items');
      }
    },
    [showToast],
  );

  return {
    isDraggingFiles,
    dragHandlers: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop: (e: React.DragEvent<HTMLDivElement>) => void onDrop(e),
    },
  };
}
