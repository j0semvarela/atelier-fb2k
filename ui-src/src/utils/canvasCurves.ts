export interface CurvePoint {
  x: number;
  y: number;
}

function smoothWeighted2(a: number, wa: number, b: number, wb: number): number {
  let sum = 0;
  let wSum = 0;
  if (Number.isFinite(a)) {
    sum += a * wa;
    wSum += wa;
  }
  if (Number.isFinite(b)) {
    sum += b * wb;
    wSum += wb;
  }
  return wSum > 0 ? sum / wSum : 0;
}

function smoothWeighted3(
  a: number,
  wa: number,
  b: number,
  wb: number,
  c: number,
  wc: number,
): number {
  if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c)) {
    return a * wa + b * wb + c * wc;
  }
  let sum = 0;
  let wSum = 0;
  if (Number.isFinite(a)) {
    sum += a * wa;
    wSum += wa;
  }
  if (Number.isFinite(b)) {
    sum += b * wb;
    wSum += wb;
  }
  if (Number.isFinite(c)) {
    sum += c * wc;
    wSum += wc;
  }
  return wSum > 0 ? sum / wSum : 0;
}

/**
 * Zero-allocation 3-tap binomial smoothing that writes into caller-owned `out` and `scratch`
 * buffers (`length >= values.length`). The final smoothed envelope is always written into `out`.
 */
export function smoothEnvelopeInto(
  values: ArrayLike<number>,
  out: Float32Array,
  scratch: Float32Array,
  passes = 1,
): Float32Array {
  const n = values.length;
  if (n === 0) return out;
  if (passes <= 0 || n <= 2) {
    for (let i = 0; i < n; i++) {
      const v = values[i];
      out[i] = Number.isFinite(v) ? v : 0;
    }
    return out;
  }

  let src: ArrayLike<number> = values;
  let dst: Float32Array = passes % 2 === 1 ? out : scratch;

  for (let p = 0; p < passes; p++) {
    dst[0] = smoothWeighted2(src[0], 0.72, src[1], 0.28);
    dst[n - 1] = smoothWeighted2(src[n - 1], 0.72, src[n - 2], 0.28);
    for (let i = 1; i < n - 1; i++) {
      dst[i] = smoothWeighted3(src[i - 1], 0.24, src[i], 0.52, src[i + 1], 0.24);
    }
    src = dst;
    dst = dst === out ? scratch : out;
  }

  return out;
}

/**
 * Light 3-tap binomial smoothing that removes raw FFT bin jitter without erasing
 * real acoustic features or steep brickwall transcode cutoffs.
 */
export function smoothEnvelope(values: ArrayLike<number>, passes = 1): Float32Array {
  const n = values.length;
  const out = new Float32Array(n);
  if (n <= 2 || passes <= 0) {
    for (let i = 0; i < n; i++) {
      const v = values[i];
      out[i] = Number.isFinite(v) ? v : 0;
    }
    return out;
  }
  const scratch = new Float32Array(n);
  return smoothEnvelopeInto(values, out, scratch, passes);
}

let pchipH = new Float64Array(256);
let pchipDelta = new Float64Array(256);
let pchipSlopes = new Float64Array(256);

function ensurePchipScratch(n: number): void {
  if (pchipSlopes.length < n) {
    const nextCap = Math.max(n, pchipSlopes.length * 2);
    pchipH = new Float64Array(nextCap);
    pchipDelta = new Float64Array(nextCap);
    pchipSlopes = new Float64Array(nextCap);
  }
}

/**
 * Computes Fritsch-Carlson monotonic cubic Hermite (PCHIP) tangents into caller-owned
 * `outSlopes` using pre-allocated `scratchH` and `scratchDelta` (zero heap allocations).
 * Guarantees strict monotonicity on every interval (zero overshoot, zero undershoot) for
 * both ascending and descending `x` sequences.
 */
export function computePchipSlopesInto(
  points: ArrayLike<CurvePoint>,
  count: number,
  outSlopes: Float64Array,
  scratchH: Float64Array,
  scratchDelta: Float64Array,
): void {
  if (count <= 0) return;
  if (count === 1) {
    outSlopes[0] = 0;
    return;
  }

  const segCount = count - 1;
  for (let i = 0; i < segCount; i++) {
    const rawH = points[i + 1].x - points[i].x;
    const h = Number.isFinite(rawH) ? rawH : 0;
    scratchH[i] = h;
    const rawDy = points[i + 1].y - points[i].y;
    const rawDelta = Math.abs(h) > 1e-12 && Number.isFinite(rawDy) ? rawDy / h : 0;
    scratchDelta[i] = Number.isFinite(rawDelta) ? rawDelta : 0;
  }

  if (count === 2) {
    outSlopes[0] = scratchDelta[0];
    outSlopes[1] = scratchDelta[0];
    return;
  }

  // Interior tangents via Brodlie weighted harmonic mean (preserves monotonicity on non-uniform grids)
  for (let i = 1; i < segCount; i++) {
    const dPrev = scratchDelta[i - 1];
    const dCurr = scratchDelta[i];
    if (
      !Number.isFinite(dPrev) ||
      !Number.isFinite(dCurr) ||
      dPrev === 0 ||
      dCurr === 0 ||
      dPrev * dCurr <= 0
    ) {
      outSlopes[i] = 0;
    } else {
      const ahPrev = Math.abs(scratchH[i - 1]);
      const ahCurr = Math.abs(scratchH[i]);
      const w1 = 2 * ahCurr + ahPrev;
      const w2 = ahCurr + 2 * ahPrev;
      const slope = (w1 + w2) / (w1 / dPrev + w2 / dCurr);
      outSlopes[i] = Number.isFinite(slope) ? slope : 0;
    }
  }

  // Shape-preserving non-centered endpoint tangents
  const ah0 = Math.abs(scratchH[0]);
  const ah1 = Math.abs(scratchH[1]);
  let m0 = ((2 * ah0 + ah1) * scratchDelta[0] - ah0 * scratchDelta[1]) / Math.max(1e-12, ah0 + ah1);
  if (!Number.isFinite(m0) || m0 * scratchDelta[0] <= 0) {
    m0 = 0;
  } else if (Math.abs(m0) > 3 * Math.abs(scratchDelta[0])) {
    m0 = 3 * scratchDelta[0];
  }
  outSlopes[0] = Number.isFinite(m0) ? m0 : 0;

  const ahLast = Math.abs(scratchH[segCount - 1]);
  const ahPenult = Math.abs(scratchH[segCount - 2]);
  let mLast =
    ((2 * ahLast + ahPenult) * scratchDelta[segCount - 1] - ahLast * scratchDelta[segCount - 2]) /
    Math.max(1e-12, ahLast + ahPenult);
  if (!Number.isFinite(mLast) || mLast * scratchDelta[segCount - 1] <= 0) {
    mLast = 0;
  } else if (Math.abs(mLast) > 3 * Math.abs(scratchDelta[segCount - 1])) {
    mLast = 3 * scratchDelta[segCount - 1];
  }
  outSlopes[segCount] = Number.isFinite(mLast) ? mLast : 0;

  // Fritsch-Carlson alpha^2 + beta^2 <= 9 sufficient monotonicity condition on every segment
  for (let i = 0; i < segCount; i++) {
    const d = scratchDelta[i];
    if (!Number.isFinite(d) || d === 0) {
      outSlopes[i] = 0;
      outSlopes[i + 1] = 0;
      continue;
    }
    let alpha = outSlopes[i] / d;
    let beta = outSlopes[i + 1] / d;
    if (!Number.isFinite(alpha) || alpha < 0) {
      alpha = 0;
      outSlopes[i] = 0;
    }
    if (!Number.isFinite(beta) || beta < 0) {
      beta = 0;
      outSlopes[i + 1] = 0;
    }
    const r2 = alpha * alpha + beta * beta;
    if (!Number.isFinite(r2)) {
      outSlopes[i] = 0;
      outSlopes[i + 1] = 0;
    } else if (r2 > 9) {
      const tau = 3 / Math.sqrt(r2);
      outSlopes[i] = tau * alpha * d;
      outSlopes[i + 1] = tau * beta * d;
    }
  }
}

/** Allocates and returns Fritsch-Carlson PCHIP slopes for `points` (for analysis & testing). */
export function computePchipSlopes(
  points: ArrayLike<CurvePoint>,
  count = points.length,
): Float64Array {
  const n = Math.max(0, Math.min(count, points.length));
  const slopes = new Float64Array(n);
  if (n === 0) return slopes;
  const h = new Float64Array(Math.max(1, n - 1));
  const delta = new Float64Array(Math.max(1, n - 1));
  computePchipSlopesInto(points, n, slopes, h, delta);
  return slopes;
}

/**
 * Evaluates a single PCHIP cubic Hermite segment in exact Bézier form at `t` in `[0, 1]`.
 */
export function evaluatePchipSegment(
  y0: number,
  y1: number,
  m0: number,
  m1: number,
  h: number,
  t: number,
): number {
  const safeY0 = Number.isFinite(y0) ? y0 : 0;
  const safeY1 = Number.isFinite(y1) ? y1 : safeY0;
  const safeT = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
  const safeH = Number.isFinite(h) ? h : 0;
  const safeM0 = Number.isFinite(m0) ? m0 : 0;
  const safeM1 = Number.isFinite(m1) ? m1 : 0;
  const u = 1 - safeT;
  const cp1y = safeY0 + (safeH * safeM0) / 3;
  const cp2y = safeY1 - (safeH * safeM1) / 3;
  const res =
    u * u * u * safeY0 +
    3 * u * u * safeT * cp1y +
    3 * u * safeT * safeT * cp2y +
    safeT * safeT * safeT * safeY1;
  return Number.isFinite(res) ? res : safeY0 + (safeY1 - safeY0) * safeT;
}

/**
 * Traces a Fritsch-Carlson monotonic cubic spline (PCHIP) through `points[0..count-1]` using
 * exact cubic Bézier segments with zero overshoot/undershoot and zero per-frame allocations.
 * Assumes caller has already called `ctx.beginPath()` (or passes `moveToFirst = false` when
 * continuing a closed fill path).
 */
export function traceMonotonicSpline(
  ctx: CanvasRenderingContext2D,
  points: ArrayLike<CurvePoint>,
  moveToFirst = true,
  count = points.length,
): void {
  const n = Math.min(count, points.length);
  if (n <= 0) return;

  if (moveToFirst) {
    ctx.moveTo(points[0].x, points[0].y);
  } else {
    ctx.lineTo(points[0].x, points[0].y);
  }

  if (n === 1) return;
  if (n === 2) {
    ctx.lineTo(points[1].x, points[1].y);
    return;
  }

  ensurePchipScratch(n);
  computePchipSlopesInto(points, n, pchipSlopes, pchipH, pchipDelta);

  for (let i = 0; i < n - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const thirdH = pchipH[i] / 3;
    const cp1x = p1.x + thirdH;
    const cp1y = p1.y + thirdH * pchipSlopes[i];
    const cp2x = p2.x - thirdH;
    const cp2y = p2.y - thirdH * pchipSlopes[i + 1];
    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
  }
}

export interface HiDpiCanvasFrame {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
}

/**
 * Resizes a `<canvas>` backing store for crisp Retina/HiDPI rendering (capped at 2×)
 * and returns a scaled, cleared 2D context wrapped in `ctx.save()`. Caller must pair with `ctx.restore()`.
 */
export function prepareHiDpiCanvas(
  canvas: HTMLCanvasElement,
  cssWidth?: number,
  cssHeight?: number,
): HiDpiCanvasFrame | null {
  let w = cssWidth !== undefined ? cssWidth : 0;
  let h = cssHeight !== undefined ? cssHeight : 0;
  if (
    (cssWidth !== undefined && !Number.isFinite(cssWidth)) ||
    (cssHeight !== undefined && !Number.isFinite(cssHeight))
  ) {
    return null;
  }
  if (w <= 0 || h <= 0) {
    const rect = canvas.getBoundingClientRect();
    w = Number.isFinite(rect.width) ? Math.floor(rect.width) : 0;
    h = Number.isFinite(rect.height) ? Math.floor(rect.height) : 0;
  }
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;

  const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
  const dpr = Number.isFinite(rawDpr) && rawDpr > 0 ? Math.min(rawDpr, 2) : 1;
  const tw = Math.round(w * dpr);
  const th = Math.round(h * dpr);
  if (tw <= 0 || th <= 0) return null;
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw;
    canvas.height = th;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  return { ctx, width: w, height: h, dpr };
}

export function describeFrequencyBand(hz: number): string {
  if (hz < 60) return 'Sub-Bass';
  if (hz < 250) return 'Bass';
  if (hz < 2000) return 'Midrange';
  if (hz < 8000) return 'Presence';
  if (hz < 22050) return 'Air';
  return 'Ultrasonic';
}
