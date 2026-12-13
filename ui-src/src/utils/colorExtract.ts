import type { DynamicPalette } from '@/types/models';
import { idbGetAllPalettes, idbPutPalette } from '@/services/artworkDb';
import { artworkCache, normalizeArtworkKey } from '@/services/artworkCache';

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

const paletteByUrl = new Map<string, DynamicPalette>();
const paletteByPath = new Map<string, DynamicPalette>();
const urlsByPathKey = new Map<string, Set<string>>();
const pathInvalidationEpoch = new Map<string, number>();
let paletteGen = 0;

function storePaletteByUrl(url: string, palette: DynamicPalette): void {
  if (paletteByUrl.has(url)) paletteByUrl.delete(url);
  paletteByUrl.set(url, palette);
  if (paletteByUrl.size > MAX_PALETTE_URL_ENTRIES) {
    const oldest = paletteByUrl.keys().next().value;
    if (oldest !== undefined) paletteByUrl.delete(oldest);
  }
}

function linkUrlToPathKey(pathKey: string, url: string): void {
  let set = urlsByPathKey.get(pathKey);
  if (!set) {
    set = new Set<string>();
    urlsByPathKey.set(pathKey, set);
  }
  set.add(url);
}

// Hydrate all persisted album palettes from IndexedDB once at startup (<2ms!)
const hydrationGen = paletteGen;
const paletteDbReady = idbGetAllPalettes()
  .then((loaded) => {
    if (hydrationGen !== paletteGen) return;
    for (const [k, v] of loaded.entries()) {
      if (!paletteByPath.has(k) && !pathInvalidationEpoch.has(k)) {
        paletteByPath.set(k, v);
      }
    }
  })
  .catch(() => {
    // Ignore IDB failure
  });

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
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
  return [h * 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = (((h % 360) + 360) % 360) / 360;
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
        Math.max(0, Math.min(255, Math.round(x)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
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
}

export function getCachedPaletteForPath(path: string | undefined): DynamicPalette | null {
  if (!path) return null;
  const canonKey = artworkCache.resolveCanonicalKey(path);
  return paletteByPath.get(canonKey) ?? paletteByPath.get(normalizeArtworkKey(path)) ?? null;
}

export async function extractPaletteFromUrl(
  imageUrl: string,
  persistPath?: string,
): Promise<DynamicPalette> {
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
      if (hit) return hit;
    }
  }

  if (!imageUrl) return DEFAULT_PALETTE;
  const urlHit = isStillCurrent() ? paletteByUrl.get(imageUrl) : undefined;
  if (urlHit) {
    storePaletteByUrl(imageUrl, urlHit);
    if (persistKey && isStillCurrent()) {
      paletteByPath.set(persistKey, urlHit);
      linkUrlToPathKey(persistKey, imageUrl);
      if (rawPersistKey && rawPersistKey !== persistKey) {
        paletteByPath.set(rawPersistKey, urlHit);
        linkUrlToPathKey(rawPersistKey, imageUrl);
      }
      void idbPutPalette(persistKey, urlHit);
    }
    return urlHit;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const finish = (palette: DynamicPalette, persist = true) => {
      if (persist && isStillCurrent()) {
        storePaletteByUrl(imageUrl, palette);
        if (persistKey) {
          paletteByPath.set(persistKey, palette);
          linkUrlToPathKey(persistKey, imageUrl);
          if (rawPersistKey && rawPersistKey !== persistKey) {
            paletteByPath.set(rawPersistKey, palette);
            linkUrlToPathKey(rawPersistKey, imageUrl);
          }
          void idbPutPalette(persistKey, palette);
        }
      }
      resolve(palette);
    };

    img.onload = () => {
      try {
        const size = 64;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return finish(DEFAULT_PALETTE, false);

        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        const hueBins = new Map<
          number,
          { rSum: number; gSum: number; bSum: number; weight: number }
        >();
        let totalWeight = 0;

        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const idx = (y * size + x) * 4;
            const a = data[idx + 3];
            if (a < 180) continue;

            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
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
          return finish(DEFAULT_PALETTE);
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
        if (!primary) return finish(DEFAULT_PALETTE);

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

        const accentS = isNeutral ? 0.0 : Math.min(0.82, Math.max(0.32, primary.s * 1.08));
        const accentL = isNeutral ? 0.84 : Math.min(0.7, Math.max(0.58, primary.l));
        const [ar, ag, ab] = hslToRgb(primary.h, accentS, accentL);
        const [br, bg, bb] = hslToRgb(
          primary.h,
          isNeutral ? 0.0 : Math.min(0.88, accentS + 0.05),
          isNeutral ? 0.92 : Math.min(0.78, accentL + 0.08),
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

        finish({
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
        });
      } catch {
        finish(DEFAULT_PALETTE, false);
      }
    };

    img.onerror = () => finish(DEFAULT_PALETTE, false);
    img.src = imageUrl;
  });
}
