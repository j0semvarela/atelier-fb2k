import { useCallback, useRef, useState } from 'react';
import type React from 'react';
import fb from 'foo-webview-sdk';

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
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      if (!fb.isAvailable()) return;

      let paths = fb.dnd.getPaths();
      if (!paths || paths.length === 0) {
        try {
          const asyncRes = await fb.dnd.getPathsAsync();
          if (asyncRes.success && Array.isArray(asyncRes.paths)) {
            paths = asyncRes.paths;
          }
        } catch {
          // Ignore
        }
      }

      if (!paths || paths.length === 0) return;

      if (e.shiftKey) {
        const res = await fb.queue.addPaths(paths);
        if (res.success) {
          showToast(`Queued ${paths.length} dropped item${paths.length > 1 ? 's' : ''}`);
        }
      } else {
        const res = await fb.player.playPaths(paths, { startIndex: 0, replace: false });
        if (res.success) {
          showToast(`Playing ${paths.length} dropped item${paths.length > 1 ? 's' : ''}`);
        }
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
