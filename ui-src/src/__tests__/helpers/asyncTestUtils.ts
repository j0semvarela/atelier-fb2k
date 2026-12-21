import { vi } from 'vitest';

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

export function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Deterministically advances Vitest fake timers by `ms` and drains all
 * queued microtasks and chained promise continuations.
 */
export async function advanceTimersAndFlush(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

/**
 * Deterministically drains queued microtasks and chained promise continuations
 * without spawning real `setTimeout(0)` macrotasks.
 */
export async function settleAsync(): Promise<void> {
  if (vi.isFakeTimers()) {
    await vi.advanceTimersByTimeAsync(0);
    return;
  }
  await new Promise<void>((resolve) => {
    queueMicrotask(() => {
      queueMicrotask(() => {
        queueMicrotask(resolve);
      });
    });
  });
}
