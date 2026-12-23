import { useEffect, useRef, useState } from 'react';

export type PresencePhase = 'unmounted' | 'entering' | 'entered' | 'exiting';

export interface UseAnimatedPresenceOptions {
  /**
   * For React.lazy views wrapped in <Suspense>, pass `false` while the fallback
   * is showing and `true` once the real component has mounted. The double-rAF
   * (`entering -> entered`) only runs after `ready !== false`.
   */
  ready?: boolean;
}

export interface AnimatedPresenceState {
  mounted: boolean;
  phase: PresencePhase;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function getPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(getPrefersReducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(REDUCED_MOTION_QUERY);
    setReduced(mql.matches);

    const onChange = (event: MediaQueryListEvent) => {
      setReduced(event.matches);
    };

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => {
        mql.removeEventListener('change', onChange);
      };
    }

    // Legacy fallback for older WebView engines
    mql.addListener(onChange);
    return () => {
      mql.removeListener(onChange);
    };
  }, []);

  return reduced;
}

/**
 * 4-state animated presence machine (`unmounted -> entering -> entered -> exiting`)
 * using double requestAnimationFrame on enter (gated by `ready`) and a cancelable
 * timer on exit. Never relies on `transitionend`.
 */
export function useAnimatedPresence(
  open: boolean,
  exitDurationMs: number,
  options?: UseAnimatedPresenceOptions,
): AnimatedPresenceState {
  const ready = options?.ready !== false;
  const reducedMotion = usePrefersReducedMotion();

  const [prevOpen, setPrevOpen] = useState(open);
  const [phase, setPhase] = useState<PresencePhase>(() => {
    if (!open) return 'unmounted';
    if (reducedMotion) return 'entered';
    return ready ? 'entered' : 'entering';
  });

  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Synchronous phase adjustment when `open` flips so aria-hidden/inert/focus-trap
  // react on the exact same commit without an extra interactive frame.
  if (open !== prevOpen) {
    setPrevOpen(open);
    const liveReduced = getPrefersReducedMotion();
    if (open) {
      if (liveReduced) {
        setPhase('entered');
      } else if (phase === 'exiting') {
        // Re-opening mid-exit cancels unmount and smoothly returns to entered.
        setPhase(ready ? 'entered' : 'entering');
      } else if (phase === 'unmounted') {
        setPhase('entering');
      }
    } else if (liveReduced || phase === 'unmounted') {
      setPhase('unmounted');
    } else {
      setPhase('exiting');
    }
  }

  useEffect(() => {
    const cancelAll = () => {
      if (raf1Ref.current !== null) {
        window.cancelAnimationFrame(raf1Ref.current);
        raf1Ref.current = null;
      }
      if (raf2Ref.current !== null) {
        window.cancelAnimationFrame(raf2Ref.current);
        raf2Ref.current = null;
      }
      if (exitTimerRef.current !== null) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };

    cancelAll();

    const liveReduced = reducedMotion || getPrefersReducedMotion();

    if (open) {
      if (liveReduced) {
        if (phase !== 'entered') {
          setPhase('entered');
        }
        return cancelAll;
      }

      if (phase === 'entering' && ready) {
        raf1Ref.current = window.requestAnimationFrame(() => {
          raf1Ref.current = null;
          raf2Ref.current = window.requestAnimationFrame(() => {
            raf2Ref.current = null;
            setPhase('entered');
          });
        });
      } else if (phase === 'exiting') {
        setPhase(ready ? 'entered' : 'entering');
      }
      return cancelAll;
    }

    // open === false
    if (liveReduced) {
      if (phase !== 'unmounted') {
        setPhase('unmounted');
      }
      return cancelAll;
    }

    if (phase === 'exiting') {
      exitTimerRef.current = setTimeout(() => {
        exitTimerRef.current = null;
        setPhase('unmounted');
      }, exitDurationMs);
    }

    return cancelAll;
  }, [open, phase, ready, reducedMotion, exitDurationMs]);

  return {
    mounted: phase !== 'unmounted',
    phase,
  };
}

/**
 * Retains the last non-null payload while `active === true` (entering/entered/exiting),
 * updates immediately when a new non-null value arrives (avoiding mid-exit null flashes),
 * and clears only when `active` becomes `false` (unmounted).
 */
export function useRetainedValue<T>(value: T | null, active: boolean): T | null {
  const retainedRef = useRef<T | null>(value);
  if (value !== null) {
    retainedRef.current = value;
  } else if (!active) {
    retainedRef.current = null;
  }
  return value !== null ? value : active ? retainedRef.current : null;
}
