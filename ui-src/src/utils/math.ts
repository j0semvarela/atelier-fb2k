/**
 * Clamp `value` into `[min, max]` (normalizing inverted bounds if `min > max`).
 * `+Infinity` saturates to the upper bound; `-Infinity` and `NaN` collapse to the lower bound.
 */
export function clamp(value: number, min: number, max: number): number {
  const lo = min <= max ? min : max;
  const hi = min <= max ? max : min;
  if (Number.isNaN(value) || value <= lo) return lo;
  if (value >= hi) return hi;
  return value;
}

/** Clamp into the unit interval `[0, 1]`. */
export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/** Returns a shallow Fisher-Yates shuffled copy without mutating the input array. */
export function shuffleCopy<T>(items: readonly T[]): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
