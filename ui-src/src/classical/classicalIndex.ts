import {
  getParentDir,
  isDsdCodec,
  isEffectiveLossless,
  isHiResQuality,
  trackKey,
} from '@/utils/format';
import { normalizeLookupText } from './composerDictionary';
import { resolvePerformerInstrument } from './performerRoles';
import type {
  BuildClassicalIndexOptions,
  ClassicalAlbumDisc,
  ClassicalAlbumEntry,
  ClassicalComposerEntry,
  ClassicalForm,
  ClassicalLibraryIndex,
  ClassicalMovementEntry,
  ClassicalPerformerEntry,
  ClassicalPerformerRole,
  ClassicalPeriod,
  ClassicalRecordingEntry,
  ClassicalTrackLookupEntry,
  ClassicalWorkEntry,
  NormalizedClassicalTrack,
} from './types';

export type {
  BuildClassicalIndexOptions,
  ClassicalAlbumDisc,
  ClassicalAlbumEntry,
  ClassicalComposerEntry,
  ClassicalLibraryIndex,
  ClassicalMovementEntry,
  ClassicalPerformerEntry,
  ClassicalPerformerRole,
  ClassicalRecordingEntry,
  ClassicalTrackLookupEntry,
  ClassicalWorkEntry,
};

const DISC_SUBFOLDER_RE =
  /^(?:cd|disc|disk|d|side|part|vol(?:ume)?|lp)[\s._-]*(?:\d+[a-z]?|[a-d])$/i;
const DEFAULT_RECENT_LIMIT = 24;

function isAllCaps(value: string): boolean {
  return value.length > 1 && value === value.toUpperCase() && value !== value.toLowerCase();
}

function preferDisplayCase(current: string, candidate: string): string {
  if (!current) return candidate;
  if (!candidate) return current;
  if (isAllCaps(current) && !isAllCaps(candidate)) return candidate;
  return current;
}

function getAlbumRootDir(rawPath: string | undefined): string {
  const parent = getParentDir(rawPath);
  if (!parent) return '';
  const sepIdx = Math.max(parent.lastIndexOf('\\'), parent.lastIndexOf('/'));
  if (sepIdx <= 0) return parent;
  const lastSeg = parent.slice(sepIdx + 1).trim();
  if (DISC_SUBFOLDER_RE.test(lastSeg)) {
    const up = parent.slice(0, sepIdx);
    // Keep drive root slash if stripping left e.g. "C:"
    if (/^[a-zA-Z]:$/.test(up)) return `${up}${parent[sepIdx]}`;
    return up;
  }
  return parent;
}

function normalizeFolderKey(dirPath: string): string {
  return dirPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function getLogicalAlbumKey(item: NormalizedClassicalTrack): {
  key: string;
  isSingles: boolean;
  hasExplicitId: boolean;
} {
  const tr = item.track;
  if (tr.albumId && tr.albumId.trim()) {
    return { key: `id:${tr.albumId.trim()}`, isSingles: false, hasExplicitId: true };
  }
  const albumTitle = (tr.album || '').trim();
  if (!albumTitle) {
    return {
      key: `${((tr.albumArtist || tr.artist || '').trim() || 'Unknown Artist').toLowerCase()}|||singles & uncategorized`,
      isSingles: true,
      hasExplicitId: false,
    };
  }
  const albumArtist = (tr.albumArtist || tr.artist || '').trim() || 'Unknown Artist';
  return {
    key: `${albumArtist.toLowerCase()}|||${albumTitle.toLowerCase()}`,
    isSingles: false,
    hasExplicitId: false,
  };
}

function compareClassicalTracks(a: NormalizedClassicalTrack, b: NormalizedClassicalTrack): number {
  if (a.discNumber !== b.discNumber) return a.discNumber - b.discNumber;
  if (a.trackNumber !== b.trackNumber) {
    if (a.trackNumber > 0 && b.trackNumber > 0) return a.trackNumber - b.trackNumber;
    if (a.trackNumber > 0) return -1;
    if (b.trackNumber > 0) return 1;
  }
  if (a.movementIndex !== null && b.movementIndex !== null && a.movementIndex !== b.movementIndex) {
    return a.movementIndex - b.movementIndex;
  }
  if (a.movementIndex !== null && b.movementIndex === null) return -1;
  if (a.movementIndex === null && b.movementIndex !== null) return 1;
  if (a.track.subsong !== b.track.subsong) return a.track.subsong - b.track.subsong;
  if (a.track.path === b.track.path) return 0;
  return a.track.path < b.track.path ? -1 : 1;
}

interface ComputedQuality {
  totalDuration: number;
  codecSummary: string;
  maxSampleRate: number;
  bitDepth: number | null;
  isLossless: boolean;
  isHiRes: boolean;
  isDsd: boolean;
}

function computeAudioQuality(items: readonly NormalizedClassicalTrack[]): ComputedQuality {
  let totalDuration = 0;
  let maxSampleRate = 0;
  let losslessCount = 0;
  let dsdCount = 0;
  const codecs = new Set<string>();
  const sampleRates = new Set<number>();
  const bitDepths = new Set<number>();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const tr = item.track;
    if (Number.isFinite(tr.duration) && tr.duration > 0) {
      totalDuration += tr.duration;
    }
    if (tr.sampleRate && tr.sampleRate > 0) {
      sampleRates.add(tr.sampleRate);
      if (tr.sampleRate > maxSampleRate) maxSampleRate = tr.sampleRate;
    }
    if (item.bitDepth !== null && Number.isFinite(item.bitDepth) && item.bitDepth > 0) {
      bitDepths.add(item.bitDepth);
    }
    if (tr.codec) {
      codecs.add(tr.codec.trim().toUpperCase());
    }
    const trIsDsd = isDsdCodec(tr.codec) || (tr.sampleRate ?? 0) >= 2_000_000;
    const trIsLossless = isEffectiveLossless(tr.codec, item.encoding || undefined, trIsDsd);
    if (trIsDsd) dsdCount++;
    if (trIsLossless) losslessCount++;
  }

  const count = items.length;
  const isLossless = count > 0 && losslessCount === count;
  const isDsd = isLossless && dsdCount === count;
  const hasMixedSampleRates = sampleRates.size > 1;
  const bitDepth = !hasMixedSampleRates && bitDepths.size === 1 ? [...bitDepths][0] : null;

  let isHiRes = false;
  if (isLossless) {
    if (isDsd) {
      isHiRes = true;
    } else if (maxSampleRate > 48000) {
      if (!hasMixedSampleRates) {
        isHiRes = isHiResQuality(true, false, maxSampleRate, bitDepth);
      } else {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const tr = item.track;
          const trIsDsd = isDsdCodec(tr.codec) || (tr.sampleRate ?? 0) >= 2_000_000;
          const sr = tr.sampleRate || 0;
          if (!trIsDsd && sr <= 48000) continue;
          if (isHiResQuality(true, trIsDsd, sr, item.bitDepth)) {
            isHiRes = true;
            break;
          }
        }
      }
    }
  }

  return {
    totalDuration,
    codecSummary: Array.from(codecs).join(' / '),
    maxSampleRate,
    bitDepth,
    isLossless,
    isHiRes,
    isDsd,
  };
}

function collectUniqueNames(
  items: readonly NormalizedClassicalTrack[],
  selector: (item: NormalizedClassicalTrack) => readonly string[],
): string[] {
  const byNorm = new Map<string, string>();
  for (let i = 0; i < items.length; i++) {
    const names = selector(items[i]);
    for (let j = 0; j < names.length; j++) {
      const name = names[j].trim();
      if (!name) continue;
      const key = normalizeLookupText(name);
      if (!key) continue;
      const existing = byNorm.get(key);
      if (existing === undefined) {
        byNorm.set(key, name);
      } else {
        const preferred = preferDisplayCase(existing, name);
        if (preferred !== existing) byNorm.set(key, preferred);
      }
    }
  }
  return Array.from(byNorm.values());
}

interface AlbumBucket {
  albumId: string;
  items: NormalizedClassicalTrack[];
}

function partitionAlbumBuckets(tracks: readonly NormalizedClassicalTrack[]): AlbumBucket[] {
  const byLogical = new Map<
    string,
    { isSingles: boolean; hasExplicitId: boolean; items: NormalizedClassicalTrack[] }
  >();

  for (let i = 0; i < tracks.length; i++) {
    const item = tracks[i];
    const info = getLogicalAlbumKey(item);
    let bucket = byLogical.get(info.key);
    if (!bucket) {
      bucket = { isSingles: info.isSingles, hasExplicitId: info.hasExplicitId, items: [] };
      byLogical.set(info.key, bucket);
    }
    bucket.items.push(item);
  }

  const resolved: AlbumBucket[] = [];

  for (const [baseId, bucket] of byLogical.entries()) {
    if (bucket.isSingles || bucket.hasExplicitId || bucket.items.length <= 1) {
      resolved.push({ albumId: baseId, items: bucket.items });
      continue;
    }

    const byFolder = new Map<string, NormalizedClassicalTrack[]>();
    for (let i = 0; i < bucket.items.length; i++) {
      const item = bucket.items[i];
      const rootDir = getAlbumRootDir(item.track.absolutePath || item.track.path);
      const folderKey = normalizeFolderKey(rootDir);
      let list = byFolder.get(folderKey);
      if (!list) {
        list = [];
        byFolder.set(folderKey, list);
      }
      list.push(item);
    }

    if (byFolder.size <= 1) {
      resolved.push({ albumId: baseId, items: bucket.items });
      continue;
    }

    // Split into distinct edition albums only when different folders share colliding
    // (discNumber, trackNumber) slots; disjoint disc folders stay merged as one box set.
    const seenSlots = new Set<string>();
    let hasCollision = false;
    for (const subItems of byFolder.values()) {
      const folderSlots = new Set<string>();
      for (let i = 0; i < subItems.length; i++) {
        const it = subItems[i];
        if (it.trackNumber <= 0) continue;
        folderSlots.add(`${it.discNumber}:${it.trackNumber}`);
      }
      for (const slot of folderSlots) {
        if (seenSlots.has(slot)) {
          hasCollision = true;
          break;
        }
      }
      if (hasCollision) break;
      for (const slot of folderSlots) seenSlots.add(slot);
    }

    if (!hasCollision) {
      resolved.push({ albumId: baseId, items: bucket.items });
      continue;
    }

    for (const [folderKey, subItems] of byFolder.entries()) {
      resolved.push({ albumId: `${baseId}|||${folderKey}`, items: subItems });
    }
  }

  return resolved;
}

interface PerformerAccumulator {
  id: string;
  name: string;
  role: ClassicalPerformerRole;
  recordingIds: Set<string>;
  workKeys: Set<string>;
  trackCount: number;
  rawTagHint?: string;
}

function findRawTagHintForPerformer(
  item: NormalizedClassicalTrack,
  performerId: string,
): string | undefined {
  const sources: string[] = [];
  if (Array.isArray(item.track.artists) && item.track.artists.length > 0) {
    for (let i = 0; i < item.track.artists.length; i++) {
      sources.push(item.track.artists[i]);
    }
  } else if (item.track.artist) {
    sources.push(item.track.artist);
  }
  for (let i = 0; i < sources.length; i++) {
    const segs = sources[i].split(/[;|•·\n]+/);
    for (let j = 0; j < segs.length; j++) {
      const seg = segs[j].trim();
      if (!seg.includes('(') && !seg.includes(',')) continue;
      const base = seg
        .replace(/\s*\([^()]+\)\s*$/, '')
        .replace(/,\s*[^,]+$/, '')
        .trim();
      if (normalizeLookupText(base) === performerId) {
        return seg;
      }
    }
  }
  return undefined;
}

function registerPerformer(
  target: Map<string, PerformerAccumulator>,
  rawName: string,
  role: ClassicalPerformerRole,
  recordingId: string,
  workKey: string,
  tracksCredited: number,
  rawTagHint?: string,
): void {
  const trimmed = rawName.trim();
  if (!trimmed) return;
  const id = normalizeLookupText(trimmed);
  if (!id) return;

  let acc = target.get(id);
  if (!acc) {
    acc = {
      id,
      name: trimmed,
      role,
      recordingIds: new Set<string>(),
      workKeys: new Set<string>(),
      trackCount: 0,
      ...(rawTagHint ? { rawTagHint } : {}),
    };
    target.set(id, acc);
  } else {
    acc.name = preferDisplayCase(acc.name, trimmed);
    if (!acc.rawTagHint && rawTagHint) {
      acc.rawTagHint = rawTagHint;
    }
  }
  acc.recordingIds.add(recordingId);
  acc.workKeys.add(workKey);
  acc.trackCount += tracksCredited;
}

function finalizePerformerMap(
  accMap: Map<string, PerformerAccumulator>,
  byWork: ReadonlyMap<string, ClassicalWorkEntry>,
): Map<string, ClassicalPerformerEntry> {
  const entries = Array.from(accMap.values()).sort((a, b) => {
    if (b.recordingIds.size !== a.recordingIds.size) {
      return b.recordingIds.size - a.recordingIds.size;
    }
    return a.name.localeCompare(b.name);
  });

  const out = new Map<string, ClassicalPerformerEntry>();
  for (let i = 0; i < entries.length; i++) {
    const acc = entries[i];
    const recordingIds = Array.from(acc.recordingIds);
    const workTitles: string[] = [];
    for (const workKey of acc.workKeys) {
      const work = byWork.get(workKey);
      if (work?.title) workTitles.push(work.title);
    }
    const instrumentLabel = resolvePerformerInstrument(
      acc.name,
      acc.role,
      workTitles,
      acc.rawTagHint,
    );
    out.set(acc.id, {
      id: acc.id,
      name: acc.name,
      role: acc.role,
      instrumentLabel,
      recordingIds,
      recordingCount: recordingIds.length,
      workCount: acc.workKeys.size,
      trackCount: acc.trackCount,
    });
  }
  return out;
}

function pickCanonicalWorkTitle(items: readonly NormalizedClassicalTrack[]): string {
  let best = '';
  let bestNonInferred = false;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const title = item.workTitle.trim();
    if (!title) continue;
    const isExplicit = !item.workInferred;
    if (!best) {
      best = title;
      bestNonInferred = isExplicit;
      continue;
    }
    if (isExplicit && !bestNonInferred) {
      best = title;
      bestNonInferred = true;
      continue;
    }
    if (isExplicit === bestNonInferred && title.length > best.length) {
      best = title;
    }
  }
  if (best) return best;
  const first = items[0];
  return (
    first?.track.album?.trim() ||
    first?.track.title?.trim() ||
    first?.composerName?.trim() ||
    'Classical Work'
  );
}

function pickMajorityNonDefault<T extends string>(values: readonly T[], defaultValue: T): T {
  let counts: Map<T, number> | null = null;
  let firstNonDefault: T | null = null;
  let bestVal: T = defaultValue;
  let bestCount = 0;

  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === defaultValue) continue;
    if (firstNonDefault === null) {
      firstNonDefault = v;
      bestVal = v;
      bestCount = 1;
      continue;
    }
    if (counts === null) {
      if (v === firstNonDefault) {
        bestCount++;
        continue;
      }
      counts = new Map<T, number>();
      counts.set(firstNonDefault, bestCount);
    }
    const next = (counts.get(v) ?? 0) + 1;
    counts.set(v, next);
    if (next > bestCount) {
      bestCount = next;
      bestVal = v;
    }
  }

  return bestVal;
}

function compareRecordings(a: ClassicalRecordingEntry, b: ClassicalRecordingEntry): number {
  if (a.yearNum !== b.yearNum) return b.yearNum - a.yearNum;
  if (a.isHiRes !== b.isHiRes) return a.isHiRes ? -1 : 1;
  if (a.maxSampleRate !== b.maxSampleRate) return b.maxSampleRate - a.maxSampleRate;
  if (a.albumTitle !== b.albumTitle) return a.albumTitle < b.albumTitle ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function parseDateSortKey(dateStr: string | undefined, fallbackYearNum: number): number {
  if (dateStr) {
    const iso = dateStr.match(/\b([12]\d{3})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?/);
    if (iso) {
      const y = Number.parseInt(iso[1], 10);
      const m = Number.parseInt(iso[2], 10);
      const d = iso[3] ? Number.parseInt(iso[3], 10) : 0;
      return y * 10000 + m * 100 + d;
    }
  }
  return fallbackYearNum * 10000;
}

/**
 * Builds the complete in-memory Classical Library Index (`Map`-backed) in $O(N \log N)$
 * time with precomputed composers, works with comparable recordings, movements, $O(1)$
 * `byTrackKey` playback resolution, performers, periods, forms, multi-disc albums/box sets,
 * and recent recordings.
 */
export function buildClassicalIndex(
  tracks: readonly NormalizedClassicalTrack[],
  opts?: BuildClassicalIndexOptions,
): ClassicalLibraryIndex {
  const byComposer = new Map<string, ClassicalComposerEntry>();
  const byWork = new Map<string, ClassicalWorkEntry>();
  const recordingsById = new Map<string, ClassicalRecordingEntry>();
  const byTrackKey = new Map<string, ClassicalTrackLookupEntry>();
  const byPeriod = new Map<ClassicalPeriod, string[]>();
  const byForm = new Map<ClassicalForm, string[]>();
  const albumsById = new Map<string, ClassicalAlbumEntry>();
  const albums: ClassicalAlbumEntry[] = [];

  if (tracks.length === 0) {
    return {
      byComposer,
      byWork,
      recordingsById,
      byTrackKey,
      performers: {
        conductors: new Map(),
        ensembles: new Map(),
        soloists: new Map(),
      },
      byPeriod,
      byForm,
      albums,
      albumsById,
      recentRecordings: [],
      trackCount: 0,
      workCount: 0,
      composerCount: 0,
      recordingCount: 0,
    };
  }

  // 1. Group tracks into albums (merging multi-disc subfolders, separating edition folders)
  const albumBuckets = partitionAlbumBuckets(tracks);

  // Track-to-album mapping and recording buckets keyed by `${workKey}@@@${albumId}`
  const recordingBuckets = new Map<
    string,
    {
      recordingId: string;
      workKey: string;
      albumId: string;
      albumTitle: string;
      albumDir: string;
      items: NormalizedClassicalTrack[];
    }
  >();

  // First pass over album buckets: sort tracks, build discs & album entries, collect recording buckets
  for (let b = 0; b < albumBuckets.length; b++) {
    const { albumId, items } = albumBuckets[b];
    const sortedItems = [...items].sort(compareClassicalTracks);
    const first = sortedItems[0];

    const albumTitle = (first.track.album || '').trim() || 'Singles & Uncategorized';
    const albumArtist =
      (first.track.albumArtist || first.track.artist || '').trim() || first.composerName;
    const albumDir = getAlbumRootDir(first.track.absolutePath || first.track.path);

    let year = '';
    const discMap = new Map<number, NormalizedClassicalTrack[]>();
    const composerIdSet = new Set<string>();
    const composerNameSet = new Set<string>();
    const workKeySet = new Set<string>();
    const recordingIdSet = new Set<string>();

    for (let i = 0; i < sortedItems.length; i++) {
      const item = sortedItems[i];
      if (!year && item.year) year = item.year;

      let discTracks = discMap.get(item.discNumber);
      if (!discTracks) {
        discTracks = [];
        discMap.set(item.discNumber, discTracks);
      }
      discTracks.push(item);

      composerIdSet.add(item.composerId);
      composerNameSet.add(item.composerName);
      workKeySet.add(item.workKey);

      const recId = `${item.workKey}@@@${albumId}`;
      recordingIdSet.add(recId);
      let recBucket = recordingBuckets.get(recId);
      if (!recBucket) {
        recBucket = {
          recordingId: recId,
          workKey: item.workKey,
          albumId,
          albumTitle,
          albumDir,
          items: [],
        };
        recordingBuckets.set(recId, recBucket);
      }
      recBucket.items.push(item);
    }

    const discNumbers = Array.from(discMap.keys()).sort((a, bNum) => a - bNum);
    const discs: ClassicalAlbumDisc[] = new Array(discNumbers.length);
    for (let d = 0; d < discNumbers.length; d++) {
      const discNum = discNumbers[d];
      const dTracks = discMap.get(discNum) ?? [];
      let subtitle = '';
      let dDuration = 0;
      for (let t = 0; t < dTracks.length; t++) {
        if (!subtitle && dTracks[t].discSubtitle) subtitle = dTracks[t].discSubtitle;
        const dur = dTracks[t].track.duration;
        if (Number.isFinite(dur) && dur > 0) dDuration += dur;
      }
      discs[d] = {
        discNumber: discNum,
        subtitle,
        tracks: dTracks,
        totalDuration: dDuration,
        trackCount: dTracks.length,
      };
    }

    const quality = computeAudioQuality(sortedItems);
    const yearNum = year ? Number.parseInt(year, 10) || 0 : 0;
    const discCount = discs.length;

    const albumEntry: ClassicalAlbumEntry = {
      id: albumId,
      title: albumTitle,
      albumArtist,
      albumDir,
      year,
      yearNum,
      coverTrackPath: first.track.path,
      coverTrackSubsong: first.track.subsong ?? 0,
      discs,
      discCount,
      isBoxSet: discCount >= 3,
      collapseDiscsByDefault: discCount >= 10,
      tracks: sortedItems,
      trackCount: sortedItems.length,
      totalDuration: quality.totalDuration,
      codecSummary: quality.codecSummary,
      maxSampleRate: quality.maxSampleRate,
      bitDepth: quality.bitDepth,
      isLossless: quality.isLossless,
      isHiRes: quality.isHiRes,
      isDsd: quality.isDsd,
      composerIds: Array.from(composerIdSet),
      composerNames: Array.from(composerNameSet),
      workKeys: Array.from(workKeySet),
      recordingIds: Array.from(recordingIdSet),
      conductors: collectUniqueNames(sortedItems, (it) => it.conductors),
      ensembles: collectUniqueNames(sortedItems, (it) => it.ensembles),
      soloists: collectUniqueNames(sortedItems, (it) => it.soloists),
    };

    albums.push(albumEntry);
    albumsById.set(albumId, albumEntry);
  }

  albums.sort((a, b) => {
    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) return titleCmp;
    if (a.yearNum !== b.yearNum) return b.yearNum - a.yearNum;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  // 2. Build recordings, O(1) byTrackKey lookup, performers, and group recordings by work
  const conductorAcc = new Map<string, PerformerAccumulator>();
  const ensembleAcc = new Map<string, PerformerAccumulator>();
  const soloistAcc = new Map<string, PerformerAccumulator>();
  const workRecordingsMap = new Map<string, ClassicalRecordingEntry[]>();
  const workTracksMap = new Map<string, NormalizedClassicalTrack[]>();
  const recordingDateSortKey = new Map<string, number>();

  for (const bucket of recordingBuckets.values()) {
    const sorted = [...bucket.items].sort(compareClassicalTracks);
    const first = sorted[0];
    const movementTotal = sorted.length;

    const movements: ClassicalMovementEntry[] = new Array(movementTotal);
    let year = '';
    let catalogNumber = '';
    let latestDateKey = 0;

    // Count credited tracks per performer within this recording
    const condCounts = new Map<string, { name: string; count: number }>();
    const ensCounts = new Map<string, { name: string; count: number }>();
    const solCounts = new Map<string, { name: string; count: number }>();

    const tallyPerformers = (
      list: readonly string[],
      map: Map<string, { name: string; count: number }>,
    ): void => {
      for (let j = 0; j < list.length; j++) {
        const raw = list[j].trim();
        if (!raw) continue;
        const norm = normalizeLookupText(raw);
        if (!norm) continue;
        const existing = map.get(norm);
        if (existing) {
          existing.name = preferDisplayCase(existing.name, raw);
          existing.count++;
        } else {
          map.set(norm, { name: raw, count: 1 });
        }
      }
    };

    for (let i = 0; i < movementTotal; i++) {
      const item = sorted[i];
      const position = i + 1;
      const key = item.trackKey || trackKey(item.track);

      if (!year && item.year) year = item.year;
      if (!catalogNumber && item.catalogNumber) catalogNumber = item.catalogNumber;

      const dKey = parseDateSortKey(
        item.track.date,
        item.year ? Number.parseInt(item.year, 10) || 0 : 0,
      );
      if (dKey > latestDateKey) latestDateKey = dKey;

      tallyPerformers(item.conductors, condCounts);
      tallyPerformers(item.ensembles, ensCounts);
      tallyPerformers(item.soloists, solCounts);

      movements[i] = {
        track: item,
        trackKey: key,
        movementTitle: item.movementTitle || item.track.title || '',
        movementIndex: item.movementIndex,
        movementPosition: position,
        movementTotal,
        discNumber: item.discNumber,
        trackNumber: item.trackNumber,
        duration:
          Number.isFinite(item.track.duration) && item.track.duration > 0 ? item.track.duration : 0,
      };

      byTrackKey.set(key, {
        track: item,
        workKey: bucket.workKey,
        recordingId: bucket.recordingId,
        movementPosition: position,
        movementTotal,
      });
    }

    const conductors: string[] = [];
    for (const { name, count } of condCounts.values()) {
      conductors.push(name);
      registerPerformer(conductorAcc, name, 'conductor', bucket.recordingId, bucket.workKey, count);
    }

    const ensembles: string[] = [];
    for (const { name, count } of ensCounts.values()) {
      ensembles.push(name);
      registerPerformer(ensembleAcc, name, 'ensemble', bucket.recordingId, bucket.workKey, count);
    }

    const soloists: string[] = [];
    for (const [normId, { name, count }] of solCounts.entries()) {
      soloists.push(name);
      let rawHint: string | undefined;
      for (let t = 0; t < sorted.length && !rawHint; t++) {
        rawHint = findRawTagHintForPerformer(sorted[t], normId);
      }
      registerPerformer(
        soloistAcc,
        name,
        'soloist',
        bucket.recordingId,
        bucket.workKey,
        count,
        rawHint,
      );
    }

    const quality = computeAudioQuality(sorted);
    const yearNum = year ? Number.parseInt(year, 10) || 0 : 0;
    const workTitle = pickCanonicalWorkTitle(sorted);
    const form = pickMajorityNonDefault(
      sorted.map((it) => it.form),
      'other',
    );
    const period = pickMajorityNonDefault(
      sorted.map((it) => it.period),
      'unknown',
    );

    const recording: ClassicalRecordingEntry = {
      id: bucket.recordingId,
      workKey: bucket.workKey,
      workTitle,
      composerId: first.composerId,
      composerName: first.composerName,
      catalogNumber,
      form,
      period,
      albumId: bucket.albumId,
      albumTitle: bucket.albumTitle,
      albumDir: bucket.albumDir || getParentDir(first.track.absolutePath || first.track.path),
      year,
      yearNum,
      conductors,
      ensembles,
      soloists,
      totalDuration: quality.totalDuration,
      codecSummary: quality.codecSummary,
      maxSampleRate: quality.maxSampleRate,
      bitDepth: quality.bitDepth,
      isLossless: quality.isLossless,
      isHiRes: quality.isHiRes,
      isDsd: quality.isDsd,
      coverTrackPath: first.track.path,
      coverTrackSubsong: first.track.subsong ?? 0,
      movements,
      trackCount: movementTotal,
      discNumber: first.discNumber,
      isRecent: false,
    };

    recordingsById.set(recording.id, recording);
    recordingDateSortKey.set(recording.id, latestDateKey);

    let recsForWork = workRecordingsMap.get(bucket.workKey);
    if (!recsForWork) {
      recsForWork = [];
      workRecordingsMap.set(bucket.workKey, recsForWork);
    }
    recsForWork.push(recording);

    let tracksForWork = workTracksMap.get(bucket.workKey);
    if (!tracksForWork) {
      tracksForWork = [];
      workTracksMap.set(bucket.workKey, tracksForWork);
    }
    for (let i = 0; i < sorted.length; i++) {
      tracksForWork.push(sorted[i]);
    }
  }

  // 3. Build byWork, byPeriod, byForm, and accumulate composer metadata
  const composerAcc = new Map<
    string,
    {
      sample: NormalizedClassicalTrack;
      aliases: Set<string>;
      workIds: string[];
      recordingCount: number;
      trackCount: number;
      periods: ClassicalPeriod[];
    }
  >();

  for (const [workKey, recordings] of workRecordingsMap.entries()) {
    recordings.sort(compareRecordings);
    const allWorkTracks = workTracksMap.get(workKey) ?? [];
    const sample = allWorkTracks[0];

    const title = pickCanonicalWorkTitle(allWorkTracks);
    let catalogNumber = '';
    let catalogNormalized = '';
    for (let i = 0; i < allWorkTracks.length; i++) {
      if (!catalogNumber && allWorkTracks[i].catalogNumber) {
        catalogNumber = allWorkTracks[i].catalogNumber;
      }
      if (!catalogNormalized && allWorkTracks[i].catalogNormalized) {
        catalogNormalized = allWorkTracks[i].catalogNormalized;
      }
      if (catalogNumber && catalogNormalized) break;
    }

    const form = pickMajorityNonDefault(
      recordings.map((r) => r.form),
      'other',
    );
    const period = pickMajorityNonDefault(
      recordings.map((r) => r.period),
      'unknown',
    );

    const workEntry: ClassicalWorkEntry = {
      workKey,
      title,
      composerId: sample.composerId,
      composerName: sample.composerName,
      catalogNumber,
      catalogNormalized,
      form,
      period,
      recordings,
      recordingCount: recordings.length,
      trackCount: allWorkTracks.length,
    };

    byWork.set(workKey, workEntry);

    // Sync canonical title/catalog/form/period back onto recordings if missing
    for (let i = 0; i < recordings.length; i++) {
      const rec = recordings[i];
      if (!rec.catalogNumber && catalogNumber) rec.catalogNumber = catalogNumber;
      if (rec.form === 'other' && form !== 'other') rec.form = form;
      if (rec.period === 'unknown' && period !== 'unknown') rec.period = period;
    }

    let periodList = byPeriod.get(period);
    if (!periodList) {
      periodList = [];
      byPeriod.set(period, periodList);
    }
    periodList.push(workKey);

    let formList = byForm.get(form);
    if (!formList) {
      formList = [];
      byForm.set(form, formList);
    }
    formList.push(workKey);

    let cAcc = composerAcc.get(sample.composerId);
    if (!cAcc) {
      cAcc = {
        sample,
        aliases: new Set<string>(sample.composerAliases),
        workIds: [],
        recordingCount: 0,
        trackCount: 0,
        periods: [],
      };
      composerAcc.set(sample.composerId, cAcc);
    } else {
      for (let i = 0; i < sample.composerAliases.length; i++) {
        cAcc.aliases.add(sample.composerAliases[i]);
      }
    }
    cAcc.workIds.push(workKey);
    cAcc.recordingCount += recordings.length;
    cAcc.trackCount += allWorkTracks.length;
    cAcc.periods.push(period);
  }

  // Sort workKey lists deterministically in byPeriod and byForm
  const compareWorkKeys = (aKey: string, bKey: string): number => {
    const a = byWork.get(aKey);
    const b = byWork.get(bKey);
    if (!a || !b) return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) return titleCmp;
    return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
  };

  for (const list of byPeriod.values()) {
    list.sort(compareWorkKeys);
  }
  for (const list of byForm.values()) {
    list.sort(compareWorkKeys);
  }

  // 4. Finalize composers sorted by sortName
  const sortedComposerAccs = Array.from(composerAcc.entries()).sort(([, a], [, b]) => {
    const cmp = a.sample.composerSortName.localeCompare(b.sample.composerSortName);
    if (cmp !== 0) return cmp;
    return a.sample.composerId < b.sample.composerId ? -1 : 1;
  });

  for (let i = 0; i < sortedComposerAccs.length; i++) {
    const [composerId, acc] = sortedComposerAccs[i];
    acc.workIds.sort(compareWorkKeys);
    const resolvedPeriod =
      acc.sample.period !== 'unknown'
        ? acc.sample.period
        : pickMajorityNonDefault(acc.periods, 'unknown');

    byComposer.set(composerId, {
      id: composerId,
      name: acc.sample.composerName,
      sortName: acc.sample.composerSortName,
      birthYear: acc.sample.composerBirthYear,
      deathYear: acc.sample.composerDeathYear,
      lifespan: acc.sample.composerLifespan,
      period: resolvedPeriod,
      nationality: acc.sample.nationality,
      aliases: Array.from(acc.aliases),
      workIds: acc.workIds,
      workCount: acc.workIds.length,
      recordingCount: acc.recordingCount,
      trackCount: acc.trackCount,
    });
  }

  // 5. Finalize performers
  const performers = {
    conductors: finalizePerformerMap(conductorAcc, byWork),
    ensembles: finalizePerformerMap(ensembleAcc, byWork),
    soloists: finalizePerformerMap(soloistAcc, byWork),
  };

  // 6. Compute recent recordings (prioritizing opts.recentTrackKeys, falling back to track date)
  const rawLimit = opts?.recentLimit ?? DEFAULT_RECENT_LIMIT;
  const recentLimit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.trunc(rawLimit)
      : DEFAULT_RECENT_LIMIT;

  const recentRecordings: ClassicalRecordingEntry[] = [];
  const seenRecentIds = new Set<string>();

  if (opts?.recentTrackKeys && opts.recentTrackKeys.size > 0) {
    for (const key of opts.recentTrackKeys) {
      const lookup = byTrackKey.get(key);
      if (!lookup || seenRecentIds.has(lookup.recordingId)) continue;
      const rec = recordingsById.get(lookup.recordingId);
      if (!rec) continue;
      rec.isRecent = true;
      seenRecentIds.add(rec.id);
      recentRecordings.push(rec);
      if (recentRecordings.length >= recentLimit) break;
    }
  }

  if (recentRecordings.length === 0 && recordingsById.size > 0) {
    const fallbackSorted = Array.from(recordingsById.values()).sort((a, b) => {
      const dateA = recordingDateSortKey.get(a.id) ?? 0;
      const dateB = recordingDateSortKey.get(b.id) ?? 0;
      if (dateA !== dateB) return dateB - dateA;
      return compareRecordings(a, b);
    });
    const sliceLen = Math.min(fallbackSorted.length, recentLimit);
    for (let i = 0; i < sliceLen; i++) {
      recentRecordings.push(fallbackSorted[i]);
    }
  }

  return {
    byComposer,
    byWork,
    recordingsById,
    byTrackKey,
    performers,
    byPeriod,
    byForm,
    albums,
    albumsById,
    recentRecordings,
    trackCount: byTrackKey.size,
    workCount: byWork.size,
    composerCount: byComposer.size,
    recordingCount: recordingsById.size,
  };
}
