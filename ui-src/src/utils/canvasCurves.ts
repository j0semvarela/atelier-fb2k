export interface CurvePoint {
  x: number;
  y: number;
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
    for (let i = 0; i < n; i++) out[i] = values[i];
    return out;
  }

  let src: ArrayLike<number> = values;
  let dst: Float32Array = passes % 2 === 1 ? out : scratch;

  for (let p = 0; p < passes; p++) {
    dst[0] = src[0] * 0.72 + src[1] * 0.28;
    dst[n - 1] = src[n - 1] * 0.72 + src[n - 2] * 0.28;
    for (let i = 1; i < n - 1; i++) {
      dst[i] = src[i - 1] * 0.24 + src[i] * 0.52 + src[i + 1] * 0.24;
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
    for (let i = 0; i < n; i++) out[i] = values[i];
    return out;
  }
  const scratch = new Float32Array(n);
  return smoothEnvelopeInto(values, out, scratch, passes);
}

/**
 * Traces a silky Catmull-Rom cubic Bezier spline through `points` (FabFilter Pro-Q aesthetic).
 * Assumes caller has already called `ctx.beginPath()` (or passes `moveToFirst = false` when continuing a closed fill path).
 */
export function traceSmoothSpline(
  ctx: CanvasRenderingContext2D,
  points: CurvePoint[],
  moveToFirst = true,
  tension = 0.22,
): void {
  const n = points.length;
  if (n === 0) return;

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

  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(n - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = p1.y + (p2.y - p0.y) * tension;
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = p2.y - (p3.y - p1.y) * tension;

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
  let w = cssWidth ?? 0;
  let h = cssHeight ?? 0;
  if (w <= 0 || h <= 0) {
    const rect = canvas.getBoundingClientRect();
    w = Math.floor(rect.width);
    h = Math.floor(rect.height);
  }
  if (w <= 0 || h <= 0) return null;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const tw = Math.round(w * dpr);
  const th = Math.round(h * dpr);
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
