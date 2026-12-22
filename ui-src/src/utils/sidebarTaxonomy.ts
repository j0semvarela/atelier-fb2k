import type { AlbumGroup, SidebarFilter } from '@/types/models';
import { formatSampleRate } from '@/utils/format';
import {
  getAlbumCodecs,
  getAlbumQualityTier,
  getAlbumSampleRates,
  splitTaxonomyValues,
} from '@/utils/libraryQueries';

export interface ArtistEntry {
  key: string;
  name: string;
  albumCount: number;
  trackCount: number;
  coverPath: string;
  albumGroups: AlbumGroup[];
}

export interface GenreEntry {
  key: string;
  name: string;
  albumCount: number;
  trackCount: number;
  albumGroups: AlbumGroup[];
}

export interface AudioFacetItem {
  id: string;
  filter: SidebarFilter;
  subtitle?: string;
  albumCount: number;
  albumGroups: AlbumGroup[];
}

export interface AudioFacetSection {
  title: string;
  items: AudioFacetItem[];
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function buildArtistEntries(rawAlbums: readonly AlbumGroup[]): ArtistEntry[] {
  const map = new Map<string, ArtistEntry>();
  for (let i = 0; i < rawAlbums.length; i++) {
    const alb = rawAlbums[i];
    const names = splitTaxonomyValues(alb.artist, /\s*;\s*/, 'Unknown Artist');
    for (let n = 0; n < names.length; n++) {
      const name = names[n];
      const key = name.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.albumCount += 1;
        existing.trackCount += alb.trackCount;
        existing.albumGroups.push(alb);
      } else {
        map.set(key, {
          key,
          name,
          albumCount: 1,
          trackCount: alb.trackCount,
          coverPath: alb.coverTrackPath,
          albumGroups: [alb],
        });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => collator.compare(a.name, b.name));
}

export function buildGenreEntries(rawAlbums: readonly AlbumGroup[]): GenreEntry[] {
  const map = new Map<string, GenreEntry>();
  for (let i = 0; i < rawAlbums.length; i++) {
    const alb = rawAlbums[i];
    const names = splitTaxonomyValues(alb.genre, /\s*[;,]\s*/, 'Uncategorized');
    for (let n = 0; n < names.length; n++) {
      const name = names[n];
      const key = name.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.albumCount += 1;
        existing.trackCount += alb.trackCount;
        existing.albumGroups.push(alb);
      } else {
        map.set(key, {
          key,
          name,
          albumCount: 1,
          trackCount: alb.trackCount,
          albumGroups: [alb],
        });
      }
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.albumCount - a.albumCount || collator.compare(a.name, b.name),
  );
}

/** Structured non-overlapping audiophile taxonomy (Resolution · Sample Rate · Codec). */
export function buildAudioFacetSections(rawAlbums: readonly AlbumGroup[]): AudioFacetSection[] {
  const hiRes: AlbumGroup[] = [];
  const bit24Std: AlbumGroup[] = [];
  const cd16: AlbumGroup[] = [];
  const dsd: AlbumGroup[] = [];
  const mixed: AlbumGroup[] = [];
  const lossy: AlbumGroup[] = [];
  const multiEditions: AlbumGroup[] = [];
  const byRate = new Map<number, AlbumGroup[]>();
  const byCodec = new Map<string, AlbumGroup[]>();

  for (let i = 0; i < rawAlbums.length; i++) {
    const a = rawAlbums[i];
    switch (getAlbumQualityTier(a)) {
      case 'hires':
        hiRes.push(a);
        break;
      case '24bit':
        bit24Std.push(a);
        break;
      case '16bit':
        cd16.push(a);
        break;
      case 'dsd':
        dsd.push(a);
        break;
      case 'mixed':
        mixed.push(a);
        break;
      default:
        lossy.push(a);
    }

    if (a.editionLabel) multiEditions.push(a);

    const rates = getAlbumSampleRates(a);
    for (let r = 0; r < rates.length; r++) {
      const rate = rates[r];
      let arr = byRate.get(rate);
      if (!arr) {
        arr = [];
        byRate.set(rate, arr);
      }
      arr.push(a);
    }

    const codecs = getAlbumCodecs(a);
    for (let c = 0; c < codecs.length; c++) {
      const label = codecs[c];
      let arr = byCodec.get(label);
      if (!arr) {
        arr = [];
        byCodec.set(label, arr);
      }
      arr.push(a);
    }
  }

  const sections: AudioFacetSection[] = [];
  const tierItems: AudioFacetItem[] = [];

  if (hiRes.length > 0) {
    tierItems.push({
      id: 'tier-hires',
      filter: { type: 'quality', value: 'hires', label: 'Hi-Res Lossless' },
      subtitle: '> 48 kHz · Master',
      albumCount: hiRes.length,
      albumGroups: hiRes,
    });
  }
  if (bit24Std.length > 0) {
    tierItems.push({
      id: 'tier-24bit',
      filter: { type: 'quality', value: '24bit', label: '24-bit Lossless' },
      subtitle: '24-bit · 44.1 / 48 kHz',
      albumCount: bit24Std.length,
      albumGroups: bit24Std,
    });
  }
  if (cd16.length > 0) {
    tierItems.push({
      id: 'tier-16bit',
      filter: { type: 'quality', value: '16bit', label: 'CD Quality' },
      subtitle: '16-bit · 44.1 / 48 kHz',
      albumCount: cd16.length,
      albumGroups: cd16,
    });
  }
  if (dsd.length > 0) {
    tierItems.push({
      id: 'tier-dsd',
      filter: { type: 'quality', value: 'dsd', label: 'DSD / SACD' },
      subtitle: '1-bit Direct Stream',
      albumCount: dsd.length,
      albumGroups: dsd,
    });
  }
  if (mixed.length > 0) {
    tierItems.push({
      id: 'tier-mixed',
      filter: { type: 'quality', value: 'mixed', label: 'Mixed Quality' },
      subtitle: 'Lossless + lossy tracks',
      albumCount: mixed.length,
      albumGroups: mixed,
    });
  }
  if (lossy.length > 0) {
    tierItems.push({
      id: 'tier-lossy',
      filter: { type: 'quality', value: 'lossy', label: 'Lossy' },
      subtitle: 'Compressed formats',
      albumCount: lossy.length,
      albumGroups: lossy,
    });
  }
  if (multiEditions.length > 0) {
    tierItems.push({
      id: 'tier-editions',
      filter: { type: 'editions', value: 'multi', label: 'Multiple Editions' },
      subtitle: 'Alternate masters',
      albumCount: multiEditions.length,
      albumGroups: multiEditions,
    });
  }
  if (tierItems.length > 0) {
    sections.push({ title: 'Resolution', items: tierItems });
  }

  const rateItems: AudioFacetItem[] = Array.from(byRate.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([rate, list]) => {
      const label = formatSampleRate(rate);
      return {
        id: `sr-${rate}`,
        filter: { type: 'samplerate', value: String(rate), label },
        albumCount: list.length,
        albumGroups: list,
      };
    });
  if (rateItems.length > 1) {
    sections.push({ title: 'Sample Rate', items: rateItems });
  }

  const codecItems: AudioFacetItem[] = Array.from(byCodec.entries())
    .sort((a, b) => b[1].length - a[1].length || collator.compare(a[0], b[0]))
    .map(([codec, list]) => ({
      id: `codec-${codec.toLowerCase()}`,
      filter: { type: 'codec', value: codec.toLowerCase(), label: codec },
      albumCount: list.length,
      albumGroups: list,
    }));
  if (codecItems.length > 0) {
    sections.push({ title: 'Codec', items: codecItems });
  }

  return sections;
}
