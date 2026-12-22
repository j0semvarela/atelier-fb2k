import type { DynamicPalette } from '@/types/models';
import { idbGetAllPalettes, idbPutPalette } from '@/services/artworkDb';
import { artworkCache, normalizeArtworkKey } from '@/services/artworkCache';
import { logDiag } from '@/services/diagLog';

export const DEFAULT_PALETTE: DynamicPalette = {
  accent: '#fa2d48',
  accentBright: '#ff4f67',
  accentRgb: '250, 45, 72',
  canvasTop: '#242428',
  canvasMid: '#1a1a1e',
  canvasBottom: '#121215',
  glow1: 'rgba(120, 120, 128, 0.2)',
  glow2: 'rgba(84, 84, 92, 0.16)',
  glow3: 'rgba(56, 56, 62, 0.12)',
  surfaceTint: 'rgba(255, 255, 255, 0.06)',
};

const MAX_PALETTE_URL_ENTRIES = 120;
const MAX_PALETTE_PATH_ENTRIES = 600;

const paletteByUrl = new Map<string, DynamicPalette>();
const paletteByPath = new Map<string, DynamicPalette>();
const urlsByPathKey = new Map<string, Set<string>>();
const pathInvalidationEpoch = new Map<string, number>();
const activeInFlightPathCounts = new Map<string, number>();
const inFlightUrlDecodes = new Map<string, Promise<DynamicPalette | null>>();
let paletteGen = 0;

function pruneInactiveEpochs(): void {
  if (pathInvalidationEpoch.size <= MAX_PALETTE_PATH_ENTRIES) return;
  for (const key of pathInvalidationEpoch.keys()) {
    if (pathInvalidationEpoch.size <= MAX_PALETTE_PATH_ENTRIES) break;
    if ((activeInFlightPathCounts.get(key) ?? 0) === 0) {
      pathInvalidationEpoch.delete(key);
    }
  }
}

function storePaletteByUrl(url: string, palette: DynamicPalette): void {
  if (paletteByUrl.has(url)) paletteByUrl.delete(url);
  paletteByUrl.set(url, palette);
  if (paletteByUrl.size > MAX_PALETTE_URL_ENTRIES) {
    const oldest = paletteByUrl.keys().next().value;
    if (oldest !== undefined) {
      paletteByUrl.delete(oldest);
      for (const [pathKey, urls] of urlsByPathKey.entries()) {
        urls.delete(oldest);
        if (urls.size === 0) {
          urlsByPathKey.delete(pathKey);
        }
      }
    }
  }
}

function storePaletteByPath(pathKey: string, palette: DynamicPalette): void {
  if (paletteByPath.has(pathKey)) {
    paletteByPath.delete(pathKey);
  } else if (paletteByPath.size >= MAX_PALETTE_PATH_ENTRIES) {
    const oldest = paletteByPath.keys().next().value;
    if (oldest !== undefined) {
      paletteByPath.delete(oldest);
      urlsByPathKey.delete(oldest);
    }
  }
  paletteByPath.set(pathKey, palette);
}

function linkUrlToPathKey(pathKey: string, url: string): void {
  let set = urlsByPathKey.get(pathKey);
  if (set) {
    urlsByPathKey.delete(pathKey);
  } else {
    if (urlsByPathKey.size >= MAX_PALETTE_PATH_ENTRIES) {
      const oldest = urlsByPathKey.keys().next().value;
      if (oldest !== undefined) urlsByPathKey.delete(oldest);
    }
    set = new Set<string>();
  }
  set.add(url);
  urlsByPathKey.set(pathKey, set);
}

// Hydrate all persisted album palettes from IndexedDB once at startup (<2ms!)
const hydrationGen = paletteGen;
const paletteDbReady = idbGetAllPalettes()
  .then((loaded) => {
    if (hydrationGen !== paletteGen) return;
    for (const [k, v] of loaded.entries()) {
      if (!paletteByPath.has(k) && !pathInvalidationEpoch.has(k)) {
        storePaletteByPath(k, v);
      }
    }
  })
  .catch((err) => {
    logDiag('artwork', 'Failed to hydrate persisted palettes from IndexedDB', err);
  });

function finiteOr(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r = finiteOr(r) / 255;
  g = finiteOr(g) / 255;
  b = finiteOr(b) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [finiteOr(h * 360), finiteOr(s), finiteOr(l)];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = (((finiteOr(h) % 360) + 360) % 360) / 360;
  s = Math.max(0, Math.min(1, finiteOr(s)));
  l = Math.max(0, Math.min(1, finiteOr(l)));
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((x) =>
        Math.max(0, Math.min(255, Math.round(finiteOr(x))))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function srgbToLinear(channel: number): number {
  const c = Math.max(0, Math.min(255, finiteOr(channel))) / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(lum1: number, lum2: number): number {
  const lighter = Math.max(lum1, lum2);
  const darker = Math.min(lum1, lum2);
  return (lighter + 0.05) / (darker + 0.05);
}

function ensureAccentContrast(
  h: number,
  s: number,
  l: number,
  isNeutral: boolean,
  canvasLums: readonly number[],
  minRatio = 4.5,
): [number, number, number] {
  const maxBgLum = Math.max(...canvasLums);
  let curL = Math.max(0, Math.min(0.96, finiteOr(l, 0.6)));
  let curS = isNeutral ? 0 : Math.max(0, Math.min(1, finiteOr(s, 0.5)));
  let rgb = hslToRgb(h, curS, curL);
  while (
    contrastRatio(relativeLuminance(rgb[0], rgb[1], rgb[2]), maxBgLum) < minRatio &&
    curL < 0.96
  ) {
    curL = Math.min(0.96, curL + 0.02);
    if (!isNeutral && curL > 0.88) {
      curS = Math.max(0.25, curS - 0.02);
    }
    rgb = hslToRgb(h, curS, curL);
  }
  return rgb;
}

interface HueCluster {
  rSum: number;
  gSum: number;
  bSum: number;
  weight: number;
  h: number;
  s: number;
  l: number;
  score: number;
}

export function clearPaletteCache(): void {
  paletteGen++;
  paletteByUrl.clear();
  paletteByPath.clear();
  urlsByPathKey.clear();
  pathInvalidationEpoch.clear();
  inFlightUrlDecodes.clear();
}

export function invalidatePalettePaths(paths: string[]): void {
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    if (!p) continue;
    const rawKey = normalizeArtworkKey(p);
    const canonKey = artworkCache.resolveCanonicalKey(p);
    const keysToClear = rawKey === canonKey ? [rawKey] : [rawKey, canonKey];
    for (let j = 0; j < keysToClear.length; j++) {
      const k = keysToClear[j];
      pathInvalidationEpoch.set(k, (pathInvalidationEpoch.get(k) ?? 0) + 1);
      paletteByPath.delete(k);
      const linkedUrls = urlsByPathKey.get(k);
      if (linkedUrls) {
        for (const u of linkedUrls) {
          paletteByUrl.delete(u);
        }
        urlsByPathKey.delete(k);
      }
    }
    const cachedUrl = artworkCache.getCached(p);
    if (cachedUrl) paletteByUrl.delete(cachedUrl);
    const cachedHiRes = artworkCache.getCachedHighRes(p);
    if (cachedHiRes) paletteByUrl.delete(cachedHiRes);
  }
  pruneInactiveEpochs();
}

export function getCachedPaletteForPath(path: string | undefined): DynamicPalette | null {
  if (!path) return null;
  const canonKey = artworkCache.resolveCanonicalKey(path);
  return paletteByPath.get(canonKey) ?? paletteByPath.get(normalizeArtworkKey(path)) ?? null;
}

function scheduleDeferredWork(cb: () => void): void {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(cb, { timeout: 80 });
  } else {
    window.setTimeout(cb, 0);
  }
}

function extractPaletteFromDrawable(
  drawable: CanvasImageSource,
  width: number,
  height: number,
): DynamicPalette | null {
  if ((width !== undefined && width <= 0) || (height !== undefined && height <= 0)) {
    return null;
  }
  try {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(drawable, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    const hueBins = new Map<number, { rSum: number; gSum: number; bSum: number; weight: number }>();
    let totalWeight = 0;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const a = data[idx + 3];
        if (a < 180) continue;

        const r = finiteOr(data[idx]);
        const g = finiteOr(data[idx + 1]);
        const b = finiteOr(data[idx + 2]);
        const [h, s, l] = rgbToHsl(r, g, b);

        if (l > 0.94 || l < 0.05) continue;

        const isEdge = x < 10 || x >= size - 10 || y < 10 || y >= size - 10;
        const pixelWeight = isEdge ? 1.8 : 1.0;
        totalWeight += pixelWeight;

        const binKey = s < 0.06 ? -1 : Math.floor(((h + 7.5) % 360) / 15);
        const entry = hueBins.get(binKey);
        if (entry) {
          entry.rSum += r * pixelWeight;
          entry.gSum += g * pixelWeight;
          entry.bSum += b * pixelWeight;
          entry.weight += pixelWeight;
        } else {
          hueBins.set(binKey, {
            rSum: r * pixelWeight,
            gSum: g * pixelWeight,
            bSum: b * pixelWeight,
            weight: pixelWeight,
          });
        }
      }
    }

    if (totalWeight <= 0 || hueBins.size === 0) {
      return null;
    }

    const clusters: HueCluster[] = [];
    for (const [binKey, bin] of hueBins.entries()) {
      let rSum = bin.rSum;
      let gSum = bin.gSum;
      let bSum = bin.bSum;
      let weight = bin.weight;

      if (binKey >= 0) {
        const prev = hueBins.get((binKey + 23) % 24);
        const next = hueBins.get((binKey + 1) % 24);
        if (prev) {
          rSum += prev.rSum * 0.45;
          gSum += prev.gSum * 0.45;
          bSum += prev.bSum * 0.45;
          weight += prev.weight * 0.45;
        }
        if (next) {
          rSum += next.rSum * 0.45;
          gSum += next.gSum * 0.45;
          bSum += next.bSum * 0.45;
          weight += next.weight * 0.45;
        }
      }

      const avgR = rSum / weight;
      const avgG = gSum / weight;
      const avgB = bSum / weight;
      const [h, s, l] = rgbToHsl(avgR, avgG, avgB);
      const areaFraction = bin.weight / totalWeight;
      const chromaFactor = binKey === -1 ? 0.55 : 0.78 + Math.min(0.65, s * 0.95);
      const score = areaFraction * chromaFactor;

      clusters.push({ rSum, gSum, bSum, weight, h, s, l, score });
    }

    clusters.sort((a, b) => b.score - a.score);
    const primary = clusters[0];
    if (!primary) return null;

    const secondary =
      clusters.find((c) => {
        const diff = Math.abs(c.h - primary.h);
        const dist = Math.min(diff, 360 - diff);
        return dist >= 30 && c.s >= 0.1;
      }) ||
      clusters[1] ||
      primary;

    const tertiary =
      clusters.find((c) => {
        const d1 = Math.min(Math.abs(c.h - primary.h), 360 - Math.abs(c.h - primary.h));
        const d2 = Math.min(Math.abs(c.h - secondary.h), 360 - Math.abs(c.h - secondary.h));
        return d1 >= 42 && d2 >= 30;
      }) || secondary;

    const isNeutral = primary.s < 0.065;
    const canvasSat = isNeutral ? 0.03 : Math.min(0.7, Math.max(0.14, primary.s * 0.92));
    const topL = isNeutral ? 0.2 : primary.l > 0.65 ? 0.26 : 0.24;
    const midL = isNeutral ? 0.15 : 0.18;
    const botL = isNeutral ? 0.1 : 0.125;

    const [ctR, ctG, ctB] = hslToRgb(primary.h, canvasSat, topL);
    const [cmR, cmG, cmB] = hslToRgb(primary.h, Math.min(0.74, canvasSat * 1.04), midL);
    const [cbR, cbG, cbB] = hslToRgb(primary.h, Math.min(0.78, canvasSat * 1.06), botL);
    const canvasLums = [
      relativeLuminance(ctR, ctG, ctB),
      relativeLuminance(cmR, cmG, cmB),
      relativeLuminance(cbR, cbG, cbB),
    ];

    const accentS = isNeutral ? 0.0 : Math.min(0.82, Math.max(0.32, primary.s * 1.08));
    const accentL = isNeutral ? 0.84 : Math.min(0.7, Math.max(0.58, primary.l));
    const [ar, ag, ab] = ensureAccentContrast(primary.h, accentS, accentL, isNeutral, canvasLums);
    const [br, bg, bb] = ensureAccentContrast(
      primary.h,
      isNeutral ? 0.0 : Math.min(0.88, accentS + 0.05),
      isNeutral ? 0.92 : Math.min(0.78, accentL + 0.08),
      isNeutral,
      canvasLums,
    );

    const [g1r, g1g, g1b] = hslToRgb(
      primary.h,
      isNeutral ? 0.05 : Math.min(0.8, canvasSat * 1.15),
      0.34,
    );
    const [g2r, g2g, g2b] = hslToRgb(
      secondary.h,
      isNeutral ? 0.04 : Math.min(0.72, Math.max(0.14, secondary.s)),
      0.28,
    );
    const [g3r, g3g, g3b] = hslToRgb(
      tertiary.h,
      isNeutral ? 0.03 : Math.min(0.65, Math.max(0.12, tertiary.s)),
      0.24,
    );

    return {
      accent: rgbToHex(ar, ag, ab),
      accentBright: rgbToHex(br, bg, bb),
      accentRgb: `${ar}, ${ag}, ${ab}`,
      canvasTop: rgbToHex(ctR, ctG, ctB),
      canvasMid: rgbToHex(cmR, cmG, cmB),
      canvasBottom: rgbToHex(cbR, cbG, cbB),
      glow1: `rgba(${g1r}, ${g1g}, ${g1b}, 0.54)`,
      glow2: `rgba(${g2r}, ${g2g}, ${g2b}, 0.4)`,
      glow3: `rgba(${g3r}, ${g3g}, ${g3b}, 0.28)`,
      surfaceTint: `rgba(${ar}, ${ag}, ${ab}, 0.1)`,
    };
  } catch (err) {
    logDiag('artwork', 'Failed to extract palette from artwork', err);
    return null;
  }
}

function decodePaletteFromImageUrl(
  imageUrl: string,
  preCapturedBlob?: Blob | null,
): Promise<DynamicPalette | null> {
  const existing = inFlightUrlDecodes.get(imageUrl);
  if (existing) return existing;

  // Capture Blob synchronously BEFORE deferring work to idle/timer callbacks
  const cachedBlob =
    preCapturedBlob !== undefined ? preCapturedBlob : artworkCache.getBlobForUrl(imageUrl);

  const promise: Promise<DynamicPalette | null> = new Promise<DynamicPalette | null>((resolve) => {
    if (typeof createImageBitmap === 'function' && cachedBlob !== null) {
      scheduleDeferredWork(() => {
        void (async () => {
          try {
            const bitmap = await createImageBitmap(cachedBlob);
            try {
              resolve(extractPaletteFromDrawable(bitmap, bitmap.width, bitmap.height));
            } finally {
              bitmap.close();
            }
          } catch (err) {
            logDiag('artwork', 'Failed to decode artwork bitmap for palette extraction', err);
            resolve(null);
          }
        })();
      });
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      scheduleDeferredWork(() => {
        resolve(extractPaletteFromDrawable(img, img.naturalWidth, img.naturalHeight));
      });
    };
    img.onerror = () => resolve(null);
    img.src = imageUrl;
  }).finally(() => {
    if (inFlightUrlDecodes.get(imageUrl) === promise) {
      inFlightUrlDecodes.delete(imageUrl);
    }
  });

  inFlightUrlDecodes.set(imageUrl, promise);
  return promise;
}

export async function extractPaletteFromUrl(
  imageUrl: string,
  persistPath?: string,
): Promise<DynamicPalette> {
  // Capture Blob synchronously at entry before any await (e.g. paletteDbReady)
  const cachedBlob = imageUrl ? artworkCache.getBlobForUrl(imageUrl) : null;
  const gen = paletteGen;
  const rawPersistKey = persistPath ? normalizeArtworkKey(persistPath) : null;
  const persistKey = persistPath ? artworkCache.resolveCanonicalKey(persistPath) : null;
  const startRawEpoch = rawPersistKey ? (pathInvalidationEpoch.get(rawPersistKey) ?? 0) : 0;
  const startCanonEpoch = persistKey ? (pathInvalidationEpoch.get(persistKey) ?? 0) : 0;

  const isStillCurrent = (): boolean => {
    if (gen !== paletteGen) return false;
    if (rawPersistKey && (pathInvalidationEpoch.get(rawPersistKey) ?? 0) !== startRawEpoch) {
      return false;
    }
    if (persistKey && (pathInvalidationEpoch.get(persistKey) ?? 0) !== startCanonEpoch) {
      return false;
    }
    return true;
  };

  if (persistKey) {
    await paletteDbReady;
    if (isStillCurrent()) {
      const hit =
        paletteByPath.get(persistKey) ??
        (rawPersistKey ? paletteByPath.get(rawPersistKey) : undefined);
      if (hit) {
        storePaletteByPath(persistKey, hit);
        return hit;
      }
    }
  }

  if (!imageUrl) return DEFAULT_PALETTE;
  const urlHit = isStillCurrent() ? paletteByUrl.get(imageUrl) : undefined;
  if (urlHit) {
    storePaletteByUrl(imageUrl, urlHit);
    if (persistKey && isStillCurrent()) {
      storePaletteByPath(persistKey, urlHit);
      linkUrlToPathKey(persistKey, imageUrl);
      if (rawPersistKey && rawPersistKey !== persistKey) {
        storePaletteByPath(rawPersistKey, urlHit);
        linkUrlToPathKey(rawPersistKey, imageUrl);
      }
      void idbPutPalette(persistKey, urlHit);
    }
    return urlHit;
  }

  const trackedKeys: string[] = [];
  if (persistKey) trackedKeys.push(persistKey);
  if (rawPersistKey && rawPersistKey !== persistKey) trackedKeys.push(rawPersistKey);
  for (let i = 0; i < trackedKeys.length; i++) {
    const k = trackedKeys[i];
    activeInFlightPathCounts.set(k, (activeInFlightPathCounts.get(k) ?? 0) + 1);
  }

  try {
    const palette = await decodePaletteFromImageUrl(imageUrl, cachedBlob);
    if (!palette) return DEFAULT_PALETTE;

    if (isStillCurrent()) {
      storePaletteByUrl(imageUrl, palette);
      if (persistKey) {
        storePaletteByPath(persistKey, palette);
        linkUrlToPathKey(persistKey, imageUrl);
        if (rawPersistKey && rawPersistKey !== persistKey) {
          storePaletteByPath(rawPersistKey, palette);
          linkUrlToPathKey(rawPersistKey, imageUrl);
        }
        void idbPutPalette(persistKey, palette);
      }
    }
    return palette;
  } finally {
    for (let i = 0; i < trackedKeys.length; i++) {
      const k = trackedKeys[i];
      const next = (activeInFlightPathCounts.get(k) ?? 1) - 1;
      if (next <= 0) {
        activeInFlightPathCounts.delete(k);
      } else {
        activeInFlightPathCounts.set(k, next);
      }
    }
    pruneInactiveEpochs();
  }
}
