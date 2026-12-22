import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useArtwork } from '@/hooks/useArtwork';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';

export interface LibrarySpotlightHandle {
  setCoverPath: (path: string | null) => void;
}

interface LibrarySpotlightWashProps {
  cacheVersion: number;
  ref?: React.Ref<LibrarySpotlightHandle>;
}

type SlotIndex = 0 | 1;
type SlotStatus = 'empty' | 'loading' | 'loaded' | 'error';

interface SlotMeta {
  url: string | null;
  status: SlotStatus;
}

interface PendingAttempt {
  slot: SlotIndex;
  url: string;
  path: string;
  seq: number;
}

const ENTER_DEBOUNCE_MS = 55;
const EXIT_GRACE_MS = 160;

function isDataUrl(url: string | null | undefined): url is string {
  return typeof url === 'string' && url.startsWith('data:');
}

/**
 * Isolated ambient hover spotlight wash for LibraryView.
 * Implements a true A/B double-buffered opacity crossfade backed exclusively by `data:` URLs
 * from `useAmbientThumbUrl` (never `blob:`), with a short exit grace window to prevent dark flashes.
 */
export const LibrarySpotlightWash: React.FC<LibrarySpotlightWashProps> = React.memo(
  ({ cacheVersion, ref }) => {
    const [targetPath, setTargetPath] = useState<string | null>(null);
    const [slots, setSlots] = useState<[string | null, string | null]>([null, null]);
    const [activeSlot, setActiveSlot] = useState<SlotIndex | null>(null);

    const enterTimerRef = useRef<number | null>(null);
    const exitTimerRef = useRef<number | null>(null);
    const requestSeqRef = useRef(0);
    const targetPathRef = useRef<string | null>(null);
    const activeSlotRef = useRef<SlotIndex | null>(null);
    const activePathRef = useRef<string | null>(null);
    const slotsRef = useRef<[string | null, string | null]>([null, null]);
    const slotMetaRef = useRef<[SlotMeta, SlotMeta]>([
      { url: null, status: 'empty' },
      { url: null, status: 'empty' },
    ]);
    const pendingAttemptRef = useRef<PendingAttempt | null>(null);
    const imgRefs = useRef<[HTMLImageElement | null, HTMLImageElement | null]>([null, null]);

    const clearEnterTimer = useCallback(() => {
      if (enterTimerRef.current !== null) {
        window.clearTimeout(enterTimerRef.current);
        enterTimerRef.current = null;
      }
    }, []);

    const clearExitTimer = useCallback(() => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        setCoverPath(path: string | null) {
          clearEnterTimer();

          if (path === null) {
            if (activeSlotRef.current !== null || targetPathRef.current !== null) {
              if (exitTimerRef.current === null) {
                exitTimerRef.current = window.setTimeout(() => {
                  exitTimerRef.current = null;
                  requestSeqRef.current += 1;
                  pendingAttemptRef.current = null;
                  targetPathRef.current = null;
                  activeSlotRef.current = null;
                  activePathRef.current = null;
                  setTargetPath(null);
                  setActiveSlot(null);
                }, EXIT_GRACE_MS);
              }
            }
            return;
          }

          clearExitTimer();
          requestSeqRef.current += 1;

          // Returning to the currently displayed cover keeps it active with zero reload flicker.
          if (activeSlotRef.current !== null && activePathRef.current === path) {
            pendingAttemptRef.current = null;
            if (targetPathRef.current !== path) {
              targetPathRef.current = path;
              setTargetPath(path);
            }
            return;
          }

          const seq = requestSeqRef.current;
          enterTimerRef.current = window.setTimeout(() => {
            enterTimerRef.current = null;
            if (seq !== requestSeqRef.current) return;
            targetPathRef.current = path;
            setTargetPath(path);
          }, ENTER_DEBOUNCE_MS);
        },
      }),
      [clearEnterTimer, clearExitTimer],
    );

    useEffect(() => {
      return () => {
        clearEnterTimer();
        clearExitTimer();
        pendingAttemptRef.current = null;
      };
    }, [clearEnterTimer, clearExitTimer]);

    const rawCoverUrl = useArtwork(targetPath ?? undefined, cacheVersion);
    const thumbUrl = useAmbientThumbUrl(rawCoverUrl);

    useEffect(() => {
      if (!targetPath || !isDataUrl(thumbUrl)) return;

      const currentActive = activeSlotRef.current;
      if (
        currentActive !== null &&
        slotsRef.current[currentActive] === thumbUrl &&
        slotMetaRef.current[currentActive].status === 'loaded'
      ) {
        pendingAttemptRef.current = null;
        activePathRef.current = targetPath;
        return;
      }

      // If either persistent slot already holds this loaded data URL (e.g. A -> B -> A),
      // activate it immediately without blocking on a browser onLoad that may not re-fire.
      for (const idx of [0, 1] as const) {
        const meta = slotMetaRef.current[idx];
        const imgEl = imgRefs.current[idx];
        const isDomReady =
          imgEl !== null &&
          imgEl.getAttribute('src') === thumbUrl &&
          imgEl.complete &&
          imgEl.naturalWidth > 0;
        if (slotsRef.current[idx] === thumbUrl && (meta.status === 'loaded' || isDomReady)) {
          meta.status = 'loaded';
          pendingAttemptRef.current = null;
          activeSlotRef.current = idx;
          activePathRef.current = targetPath;
          setActiveSlot(idx);
          return;
        }
      }

      const targetSlot: SlotIndex = currentActive === 0 ? 1 : currentActive === 1 ? 0 : 0;
      const existingPending = pendingAttemptRef.current;
      if (
        existingPending &&
        existingPending.slot === targetSlot &&
        existingPending.url === thumbUrl &&
        existingPending.seq === requestSeqRef.current
      ) {
        return;
      }

      slotMetaRef.current[targetSlot] = { url: thumbUrl, status: 'loading' };
      pendingAttemptRef.current = {
        slot: targetSlot,
        url: thumbUrl,
        path: targetPath,
        seq: requestSeqRef.current,
      };

      setSlots((prev) => {
        if (prev[targetSlot] === thumbUrl) return prev;
        const next: [string | null, string | null] = [prev[0], prev[1]];
        next[targetSlot] = thumbUrl;
        slotsRef.current = next;
        return next;
      });
    }, [targetPath, thumbUrl]);

    const handleSlotLoad = useCallback((slotIndex: SlotIndex, expectedUrl: string | null) => {
      if (!expectedUrl) return;
      const meta = slotMetaRef.current[slotIndex];
      if (meta.url !== expectedUrl) return;
      meta.status = 'loaded';

      const pending = pendingAttemptRef.current;
      if (
        pending &&
        pending.slot === slotIndex &&
        pending.url === expectedUrl &&
        pending.seq === requestSeqRef.current
      ) {
        pendingAttemptRef.current = null;
        activeSlotRef.current = slotIndex;
        activePathRef.current = pending.path;
        setActiveSlot(slotIndex);
      }
    }, []);

    const handleSlotError = useCallback((slotIndex: SlotIndex, expectedUrl: string | null) => {
      if (!expectedUrl) return;
      const meta = slotMetaRef.current[slotIndex];
      if (meta.url === expectedUrl) {
        meta.status = 'error';
      }
      const pending = pendingAttemptRef.current;
      if (pending && pending.slot === slotIndex && pending.url === expectedUrl) {
        pendingAttemptRef.current = null;
      }
    }, []);

    const slotAUrl = isDataUrl(slots[0]) ? slots[0] : undefined;
    const slotBUrl = isDataUrl(slots[1]) ? slots[1] : undefined;

    return (
      <div
        className={`library-spotlight-wash ${activeSlot !== null ? 'is-active' : ''}`}
        aria-hidden="true"
      >
        <img
          ref={(el) => {
            imgRefs.current[0] = el;
          }}
          src={slotAUrl}
          alt=""
          className={`library-spotlight-img ${activeSlot === 0 ? 'is-active' : ''}`}
          decoding="async"
          onLoad={() => handleSlotLoad(0, slotAUrl ?? null)}
          onError={() => handleSlotError(0, slotAUrl ?? null)}
        />
        <img
          ref={(el) => {
            imgRefs.current[1] = el;
          }}
          src={slotBUrl}
          alt=""
          className={`library-spotlight-img ${activeSlot === 1 ? 'is-active' : ''}`}
          decoding="async"
          onLoad={() => handleSlotLoad(1, slotBUrl ?? null)}
          onError={() => handleSlotError(1, slotBUrl ?? null)}
        />
      </div>
    );
  },
);

LibrarySpotlightWash.displayName = 'LibrarySpotlightWash';
