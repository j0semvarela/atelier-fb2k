import { useEffect } from 'react';

export interface SmoothWheelScrollOptions {
  omega?: number;
  enabled?: boolean;
}

const DEFAULT_OMEGA = 14.5;
const LINE_HEIGHT_PX = 34;
const PAGE_HEIGHT_RATIO = 0.85;
const MAX_DT_S = 0.05;
const MIN_DT_S = 0.001;
const SETTLE_POS_EPS_PX = 0.35;
const SETTLE_VEL_EPS = 5;
const EXTERNAL_SCROLL_EPS_PX = 2;

const SCROLL_CANCEL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  if (target.isContentEditable) return true;
  const ce = target.getAttribute('contenteditable');
  return ce === '' || ce === 'true';
}

function hasScrollableAncestorRoom(
  target: EventTarget | null,
  boundary: HTMLElement,
  deltaY: number,
): boolean {
  let node: Element | null = target instanceof Element ? target : null;
  while (node && node !== boundary) {
    if (node instanceof HTMLElement) {
      const overflowY = window.getComputedStyle(node).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        const childMax = node.scrollHeight - node.clientHeight;
        if (childMax > 0.5) {
          if (deltaY > 0 && node.scrollTop < childMax - 0.5) return true;
          if (deltaY < 0 && node.scrollTop > 0.5) return true;
        }
      }
    }
    node = node.parentElement;
  }
  return false;
}

function normalizeWheelDeltaY(e: WheelEvent, clientHeight: number): number {
  if (e.deltaMode === 1) return e.deltaY * LINE_HEIGHT_PX;
  if (e.deltaMode === 2) return e.deltaY * clientHeight * PAGE_HEIGHT_RATIO;
  return e.deltaY;
}

/**
 * Attaches a critically damped mass-spring-damper (MSD) smooth wheel scroller
 * directly to a real scrollable element without causing React re-renders.
 */
export function useSmoothWheelScroll(
  element: HTMLElement | null,
  options?: SmoothWheelScrollOptions,
): void {
  const omega = options?.omega ?? DEFAULT_OMEGA;
  const enabled = options?.enabled ?? true;

  useEffect(() => {
    if (!element || !enabled) return;

    const mql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let reducedMotion = mql ? mql.matches : false;

    let rafId: number | null = null;
    let pos = 0;
    let target = 0;
    let vel = 0;
    let lastT = 0;
    let lastApplied = 0;

    const stop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      vel = 0;
    };

    const tick = (now: number) => {
      rafId = null;
      if (Math.abs(element.scrollTop - lastApplied) > EXTERNAL_SCROLL_EPS_PX) {
        vel = 0;
        return;
      }

      const maxScroll = Math.max(0, element.scrollHeight - element.clientHeight);
      target = Math.max(0, Math.min(maxScroll, target));

      const dt = Math.min(MAX_DT_S, Math.max(MIN_DT_S, (now - lastT) / 1000));
      lastT = now;

      const x = pos - target;
      const exp = Math.exp(-omega * dt);
      const vPlus = vel + omega * x;
      pos = target + (x + vPlus * dt) * exp;
      vel = (vel - omega * vPlus * dt) * exp;

      element.scrollTop = pos;
      lastApplied = element.scrollTop;

      if (Math.abs(pos - target) < SETTLE_POS_EPS_PX && Math.abs(vel) < SETTLE_VEL_EPS) {
        element.scrollTop = target;
        lastApplied = element.scrollTop;
        vel = 0;
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onWheel = (e: WheelEvent) => {
      if (reducedMotion) return;
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.deltaY === 0) return;
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;

      const dy = normalizeWheelDeltaY(e, element.clientHeight);
      if (dy === 0) return;

      if (hasScrollableAncestorRoom(e.target, element, dy)) return;

      const maxScroll = Math.max(0, element.scrollHeight - element.clientHeight);
      if (maxScroll <= 0) return;

      const isIdle = rafId === null;
      if (
        isIdle &&
        ((element.scrollTop <= 0 && dy < 0) || (element.scrollTop >= maxScroll && dy > 0))
      ) {
        return;
      }

      if (isIdle) {
        if (typeof element.scrollTo === 'function') {
          element.scrollTo({ top: element.scrollTop, behavior: 'instant' });
        }
        pos = element.scrollTop;
        target = pos;
        lastApplied = pos;
        vel = 0;
        lastT = performance.now();
      }

      target = Math.max(0, Math.min(maxScroll, target + dy));
      e.preventDefault();

      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onPointerOrTouch = () => {
      stop();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (rafId === null) return;
      if (isEditableTarget(e.target)) return;
      if (SCROLL_CANCEL_KEYS.has(e.key)) {
        stop();
      }
    };

    const onReducedMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      if (reducedMotion) {
        stop();
      }
    };

    element.addEventListener('wheel', onWheel, { passive: false });
    element.addEventListener('pointerdown', onPointerOrTouch, { passive: true });
    element.addEventListener('touchstart', onPointerOrTouch, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });
    if (mql && typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onReducedMotionChange);
    }

    return () => {
      stop();
      element.removeEventListener('wheel', onWheel);
      element.removeEventListener('pointerdown', onPointerOrTouch);
      element.removeEventListener('touchstart', onPointerOrTouch);
      window.removeEventListener('keydown', onKeyDown);
      if (mql && typeof mql.removeEventListener === 'function') {
        mql.removeEventListener('change', onReducedMotionChange);
      }
    };
  }, [element, omega, enabled]);
}
