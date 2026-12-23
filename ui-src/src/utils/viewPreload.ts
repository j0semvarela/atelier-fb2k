/**
 * Wraps a dynamic import factory so the underlying chunk loader runs at most once
 * across idle preloads, pointer/focus intents, and React.lazy invocations.
 */
export function createIdempotentLoader<T>(loader: () => Promise<T>): () => Promise<T> {
  let cachedPromise: Promise<T> | null = null;
  return () => {
    if (cachedPromise === null) {
      cachedPromise = loader();
    }
    return cachedPromise;
  };
}

/**
 * Schedules a non-blocking preload task during browser idle time with a
 * cancelable setTimeout fallback when requestIdleCallback is unavailable.
 */
export function scheduleIdlePreload(task: () => void, fallbackDelayMs = 1200): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  if (typeof window.requestIdleCallback === 'function') {
    const idleId = window.requestIdleCallback(
      () => {
        task();
      },
      { timeout: fallbackDelayMs },
    );
    return () => {
      if (typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }

  const timerId = window.setTimeout(() => {
    task();
  }, fallbackDelayMs);

  return () => {
    window.clearTimeout(timerId);
  };
}
