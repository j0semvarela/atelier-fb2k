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
type SlotPhase = 'idle' | 'outgoing' | 'active';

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

const EXIT_GRACE_MS = 160;
const CROSSFADE_CLEANUP_MS = 640;

function isDataUrl(url: string | null | undefined): url is string {
  return typeof url === 'string' && url.startsWith('data:');
}

/**
 * Isolated ambient hover spotlight wash for LibraryView.
 * Uses group-level isolated opacity (`data-visible`) with a 3-phase slot model
 * (`idle` | `outgoing` | `active`) backed exclusively by `data:` URLs from
 * `useAmbientThumbUrl` (never `blob:`), guaranteeing constant internal coverage of 1.0
 * during crossfades with zero brightness dips or peaks.
 *
 * All non-null callers (`LibraryView` via `AlbumCard`) already apply a 100 ms hover-intent
 * debounce cancelled on scroll, so entry reacts immediately while preserving the 160 ms exit grace.
 */
export const LibrarySpotlightWash: React.FC<LibrarySpotlightWashProps> = React.memo(
  ({ cacheVersion, ref }) => {
    const [targetPath, setTargetPath] = useState<string | null>(null);
    const [slots, setSlots] = useState<[string | null, string | null]>([null, null]);
    const [phases, setPhases] = useState<[SlotPhase, SlotPhase]>(['idle', 'idle']);
    const [visible, setVisible] = useState(false);

    const exitTimerRef = useRef<number | null>(null);
    const crossfadeTimerRef = useRef<number | null>(null);
    const hideCleanupTimerRef = useRef<number | null>(null);
    const raf1Ref = useRef<number | null>(null);
    const raf2Ref = useRef<number | null>(null);

    const requestSeqRef = useRef(0);
    const targetPathRef = useRef<string | null>(null);
    const visibleRef = useRef(false);
    const phasesRef = useRef<[SlotPhase, SlotPhase]>(['idle', 'idle']);
    const activeSlotRef = useRef<SlotIndex | null>(null);
    const activePathRef = useRef<string | null>(null);
    const slotsRef = useRef<[string | null, string | null]>([null, null]);
    const slotMetaRef = useRef<[SlotMeta, SlotMeta]>([
      { url: null, status: 'empty' },
      { url: null, status: 'empty' },
    ]);
    const pendingAttemptRef = useRef<PendingAttempt | null>(null);
    const imgRefs = useRef<[HTMLImageElement | null, HTMLImageElement | null]>([null, null]);

    const clearExitTimer = useCallback(() => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    }, []);

    const clearCrossfadeTimer = useCallback(() => {
      if (crossfadeTimerRef.current !== null) {
        window.clearTimeout(crossfadeTimerRef.current);
        crossfadeTimerRef.current = null;
      }
    }, []);

    const clearHideCleanupTimer = useCallback(() => {
      if (hideCleanupTimerRef.current !== null) {
        window.clearTimeout(hideCleanupTimerRef.current);
        hideCleanupTimerRef.current = null;
      }
    }, []);

    const cancelPendingRaf = useCallback(() => {
      if (raf1Ref.current !== null) {
        window.cancelAnimationFrame(raf1Ref.current);
        raf1Ref.current = null;
      }
      if (raf2Ref.current !== null) {
        window.cancelAnimationFrame(raf2Ref.current);
        raf2Ref.current = null;
      }
    }, []);

    const commitPhases = useCallback((next: [SlotPhase, SlotPhase]) => {
      phasesRef.current = next;
      setPhases((prev) => (prev[0] === next[0] && prev[1] === next[1] ? prev : next));
    }, []);

    const commitVisible = useCallback((next: boolean) => {
      visibleRef.current = next;
      setVisible(next);
    }, []);

    const scheduleCrossfadeCleanup = useCallback(
      (expectedSeq: number) => {
        clearCrossfadeTimer();
        crossfadeTimerRef.current = window.setTimeout(() => {
          crossfadeTimerRef.current = null;
          if (expectedSeq !== requestSeqRef.current || !visibleRef.current) return;
          const [p0, p1] = phasesRef.current;
          const next0: SlotPhase = p0 === 'outgoing' ? 'idle' : p0;
          const next1: SlotPhase = p1 === 'outgoing' ? 'idle' : p1;
          if (next0 !== p0 || next1 !== p1) {
            commitPhases([next0, next1]);
          }
        }, CROSSFADE_CLEANUP_MS);
      },
      [clearCrossfadeTimer, commitPhases],
    );

    const promoteSlotToActive = useCallback(
      (slotIndex: SlotIndex, path: string, expectedSeq: number) => {
        cancelPendingRaf();
        clearCrossfadeTimer();
        clearHideCleanupTimer();

        const other: SlotIndex = slotIndex === 0 ? 1 : 0;

        // Cold entry from hidden state: reveal parent only now with zero outgoing layers.
        if (!visibleRef.current) {
          activeSlotRef.current = slotIndex;
          activePathRef.current = path;
          commitPhases(slotIndex === 0 ? ['active', 'idle'] : ['idle', 'active']);
          commitVisible(true);
          return;
        }

        const currentPhase = phasesRef.current[slotIndex];
        if (currentPhase === 'active' && activeSlotRef.current === slotIndex) {
          activePathRef.current = path;
          return;
        }

        // If the target slot is still held in outgoing (opacity: 1), demote it to idle
        // and wait two nested rAF ticks so the browser commits opacity: 0 before fading in.
        if (currentPhase === 'outgoing') {
          commitPhases(slotIndex === 0 ? ['idle', 'outgoing'] : ['outgoing', 'idle']);
          raf1Ref.current = window.requestAnimationFrame(() => {
            raf1Ref.current = null;
            if (expectedSeq !== requestSeqRef.current || !visibleRef.current) return;
            raf2Ref.current = window.requestAnimationFrame(() => {
              raf2Ref.current = null;
              if (expectedSeq !== requestSeqRef.current || !visibleRef.current) return;
              activeSlotRef.current = slotIndex;
              activePathRef.current = path;
              commitPhases(slotIndex === 0 ? ['active', 'outgoing'] : ['outgoing', 'active']);
              scheduleCrossfadeCleanup(expectedSeq);
            });
          });
          return;
        }

        const otherPhase = phasesRef.current[other];
        const nextOther: SlotPhase =
          otherPhase === 'active' || otherPhase === 'outgoing' ? 'outgoing' : 'idle';
        activeSlotRef.current = slotIndex;
        activePathRef.current = path;
        commitPhases(slotIndex === 0 ? ['active', nextOther] : [nextOther, 'active']);
        scheduleCrossfadeCleanup(expectedSeq);
      },
      [
        cancelPendingRaf,
        clearCrossfadeTimer,
        clearHideCleanupTimer,
        commitPhases,
        commitVisible,
        scheduleCrossfadeCleanup,
      ],
    );

    useImperativeHandle(
      ref,
      () => ({
        setCoverPath(path: string | null) {
          if (path === null) {
            if (
              activeSlotRef.current !== null ||
              targetPathRef.current !== null ||
              visibleRef.current
            ) {
              if (exitTimerRef.current === null) {
                exitTimerRef.current = window.setTimeout(() => {
                  exitTimerRef.current = null;
                  requestSeqRef.current += 1;
                  cancelPendingRaf();
                  clearCrossfadeTimer();
                  pendingAttemptRef.current = null;
                  targetPathRef.current = null;
                  activeSlotRef.current = null;
                  activePathRef.current = null;
                  setTargetPath(null);
                  commitVisible(false);

                  clearHideCleanupTimer();
                  hideCleanupTimerRef.current = window.setTimeout(() => {
                    hideCleanupTimerRef.current = null;
                    if (!visibleRef.current) {
                      commitPhases(['idle', 'idle']);
                    }
                  }, CROSSFADE_CLEANUP_MS);
                }, EXIT_GRACE_MS);
              }
            }
            return;
          }

          clearExitTimer();
          clearHideCleanupTimer();
          cancelPendingRaf();

          // Returning to the currently displayed cover keeps it active with zero reload flicker.
          if (
            visibleRef.current &&
            activeSlotRef.current !== null &&
            activePathRef.current === path
          ) {
            requestSeqRef.current += 1;
            pendingAttemptRef.current = null;
            const currentSlot = activeSlotRef.current;
            if (phasesRef.current[currentSlot] !== 'active') {
              commitPhases(currentSlot === 0 ? ['active', 'idle'] : ['idle', 'active']);
            }
            if (targetPathRef.current !== path) {
              targetPathRef.current = path;
              setTargetPath(path);
            }
            return;
          }

          if (
            activeSlotRef.current === null &&
            targetPathRef.current === path &&
            pendingAttemptRef.current?.path === path
          ) {
            return;
          }

          requestSeqRef.current += 1;
          targetPathRef.current = path;
          setTargetPath(path);
        },
      }),
      [
        cancelPendingRaf,
        clearCrossfadeTimer,
        clearExitTimer,
        clearHideCleanupTimer,
        commitPhases,
        commitVisible,
      ],
    );

    useEffect(() => {
      return () => {
        clearExitTimer();
        clearCrossfadeTimer();
        clearHideCleanupTimer();
        cancelPendingRaf();
        pendingAttemptRef.current = null;
      };
    }, [cancelPendingRaf, clearCrossfadeTimer, clearExitTimer, clearHideCleanupTimer]);

    const rawCoverUrl = useArtwork(targetPath ?? undefined, cacheVersion);
    const thumbUrl = useAmbientThumbUrl(rawCoverUrl);

    useEffect(() => {
      // Never mutate any slot's src (especially an outgoing fallback layer) until a data: URL is ready.
      if (!targetPath || !isDataUrl(thumbUrl)) return;

      const currentActive = activeSlotRef.current;
      const seq = requestSeqRef.current;
      if (
        visibleRef.current &&
        currentActive !== null &&
        slotsRef.current[currentActive] === thumbUrl &&
        slotMetaRef.current[currentActive].status === 'loaded'
      ) {
        pendingAttemptRef.current = null;
        activePathRef.current = targetPath;
        if (phasesRef.current[currentActive] !== 'active') {
          promoteSlotToActive(currentActive, targetPath, seq);
        }
        return;
      }

      // If either persistent slot already holds this loaded data URL (e.g. A -> B -> A),
      // promote it directly without blocking on an onLoad event that may not re-fire.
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
          promoteSlotToActive(idx, targetPath, seq);
          return;
        }
      }

      const targetSlot: SlotIndex = currentActive === 0 ? 1 : currentActive === 1 ? 0 : 0;
      const existingPending = pendingAttemptRef.current;
      if (
        existingPending &&
        existingPending.slot === targetSlot &&
        existingPending.url === thumbUrl &&
        existingPending.seq === seq
      ) {
        return;
      }

      slotMetaRef.current[targetSlot] = { url: thumbUrl, status: 'loading' };
      pendingAttemptRef.current = {
        slot: targetSlot,
        url: thumbUrl,
        path: targetPath,
        seq,
      };

      setSlots((prev) => {
        if (prev[targetSlot] === thumbUrl) return prev;
        const next: [string | null, string | null] = [prev[0], prev[1]];
        next[targetSlot] = thumbUrl;
        slotsRef.current = next;
        return next;
      });
    }, [promoteSlotToActive, targetPath, thumbUrl]);

    const handleSlotLoad = useCallback(
      (slotIndex: SlotIndex, expectedUrl: string | null) => {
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
          promoteSlotToActive(slotIndex, pending.path, pending.seq);
        }
      },
      [promoteSlotToActive],
    );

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
        className={`library-spotlight-wash ${visible ? 'is-visible' : ''}`}
        data-visible={visible ? 'true' : 'false'}
        aria-hidden="true"
      >
        <img
          ref={(el) => {
            imgRefs.current[0] = el;
          }}
          src={slotAUrl}
          alt=""
          className="library-spotlight-img"
          data-phase={phases[0]}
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
          className="library-spotlight-img"
          data-phase={phases[1]}
          decoding="async"
          onLoad={() => handleSlotLoad(1, slotBUrl ?? null)}
          onError={() => handleSlotError(1, slotBUrl ?? null)}
        />
      </div>
    );
  },
);

LibrarySpotlightWash.displayName = 'LibrarySpotlightWash';
