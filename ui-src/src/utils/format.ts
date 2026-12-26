import type { Track } from 'foo-webview-sdk';
import type { AlbumGroup, AlbumSortMode } from '@/types/models';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function formatDuration(seconds: number | undefined | null): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function formatTotalDuration(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '0 min';
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return m > 0 ? `${h} hr ${m} min` : `${h} hr`;
  return `${m} min`;
}

export function formatLongDuration(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '0 minutes';
  const totalMin = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0 && m > 0)
    return `${h} ${h === 1 ? 'hour' : 'hours'}, ${m} ${m === 1 ? 'minute' : 'minutes'}`;
  if (h > 0) return `${h} ${h === 1 ? 'hour' : 'hours'}`;
  return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
}

export function formatSignedDb(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return `${(0).toFixed(decimals)} dB`;
  const sign = val > 0.004 ? '+' : '';
  return `${sign}${val.toFixed(decimals)} dB`;
}

export function formatSampleRate(hz: number | undefined): string {
  if (hz === undefined || !Number.isFinite(hz) || hz <= 0) return '';
  // Native DSD rates (64x..1024x 44.1 kHz / 48 kHz)
  if (hz >= 2_800_000) {
    const mhz = (hz / 1_000_000).toFixed(2);
    if (hz >= 45_000_000) return `${mhz} MHz (DSD1024)`;
    if (hz >= 22_000_000) return `${mhz} MHz (DSD512)`;
    if (hz >= 11_000_000) return `${mhz} MHz (DSD256)`;
    if (hz >= 5_600_000) return `${mhz} MHz (DSD128)`;
    return `${mhz} MHz (DSD64)`;
  }
  const khz = hz / 1000;
  return Number.isInteger(khz) ? `${khz} kHz` : `${khz.toFixed(1)} kHz`;
}

export function formatBitrate(kbps: number | undefined): string {
  if (kbps === undefined || !Number.isFinite(kbps) || kbps <= 0) return '';
  return `${Math.round(kbps)} kbps`;
}

export function formatChannels(channels: number | undefined): string {
  if (
    channels === undefined ||
    !Number.isFinite(channels) ||
    !Number.isInteger(channels) ||
    channels <= 0
  ) {
    return '';
  }
  if (channels === 1) return 'Mono';
  if (channels === 2) return 'Stereo';
  if (channels === 6) return '5.1';
  if (channels === 8) return '7.1';
  return `${channels}ch`;
}

export function extractYear(dateStr: string | undefined): string {
  if (!dateStr) return '';
  const m = dateStr.match(/\b([12]\d{3})\b/);
  return m ? m[1] : '';
}

const SUBSONG_SUFFIX_RE = /\|subsong:\d+$/i;

export function trackKey(track: Pick<Track, 'path' | 'subsong'>): string {
  if (SUBSONG_SUFFIX_RE.test(track.path)) return track.path;
  const subsong = track.subsong;
  return typeof subsong === 'number' && Number.isInteger(subsong) && subsong > 0
    ? `${track.path}|subsong:${subsong}`
    : track.path;
}

export function trackToContextHandle(track: Pick<Track, 'path' | 'subsong'>): {
  path: string;
  subsong: number;
} {
  const subsong =
    typeof track.subsong === 'number' && Number.isInteger(track.subsong) && track.subsong > 0
      ? track.subsong
      : 0;
  return { path: track.path, subsong };
}

/** Normalizes foobar2000 output buffer values (seconds when ≤ 10, milliseconds otherwise) to integer ms. */
export function normalizeBufferMs(raw: number | undefined | null): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw) || raw <= 0) return 0;
  return raw <= 10 ? Math.round(raw * 1000) : Math.round(raw);
}

/** Extracts the parent directory path (stripped of `file://` prefix) for a track or file path. */
export function getParentDir(path: string | undefined): string {
  if (!path) return '';
  const trimmed = path.trim();
  if (/^https?:\/\//i.test(trimmed)) return '';
  const cleaned = trimmed.replace(/^file:\/\/+/i, '');
  if (/^\\\\/.test(cleaned)) {
    const uncParts = cleaned.slice(2).split(/[\\/]/);
    if (uncParts.length <= 2) return cleaned;
    const shareEnd = 2 + uncParts[0].length + 1 + uncParts[1].length;
    const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
    return idx <= shareEnd ? cleaned.slice(0, shareEnd) : cleaned.slice(0, idx);
  }
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  if (idx < 0) return '';
  if (idx === 2 && /^[a-z]:[\\/]/i.test(cleaned)) return cleaned.slice(0, 3);
  if (idx === 0 && cleaned.startsWith('/')) return '/';
  return idx > 0 ? cleaned.slice(0, idx) : '';
}

export const LOSSLESS_CODEC_RE =
  /\b(?:FLAC|ALAC|WAVE64|W64|WAV|L?PCM|AIFF?|DSD\d*|DSF|DFF|SACD|DST|WV|WAVPACK|APE|MONKEY(?:'?S)?(?:\s+AUDIO)?|TAK|TTA|SHN|SHORTEN|OPTIMFROG|MLP|TRUEHD|ALS|WMA(?:\s+[\d.]+)?\s+LOSSLESS|WINDOWS\s+MEDIA\s+AUDIO(?:\s+[\d.]+)?\s+LOSSLESS|DTS[- ]?HD\s*(?:MA|MASTER\s+AUDIO))\b/i;
export const DSD_CODEC_RE = /\b(?:DSD\d*|DSF|DFF|SACD|DST)\b/i;
const DISC_SUBFOLDER_RE =
  /^(?:cd|disc|disk|d|side|part|vol(?:ume)?|lp)[\s._-]*(?:\d+[a-z]?|[a-d])$/i;

export function isLosslessCodec(
  codec: string | undefined | null,
  encoding?: string | null,
): boolean {
  const normEncoding = encoding?.trim().toLowerCase();
  if (normEncoding === 'lossless') return true;
  if (normEncoding === 'lossy') return false;
  return Boolean(codec && LOSSLESS_CODEC_RE.test(codec));
}

export function isDsdCodec(codec: string | undefined | null): boolean {
  return Boolean(codec && DSD_CODEC_RE.test(codec));
}

export function isEffectiveLossless(
  codec: string | undefined | null,
  encoding?: string | null,
  isDsd = isDsdCodec(codec),
): boolean {
  return isLosslessCodec(codec, encoding) || (isDsd && encoding?.trim().toLowerCase() !== 'lossy');
}

export interface TrackQualityInput {
  codec?: string | null;
  fallbackCodec?: string | null;
  encoding?: string | null;
  sampleRate?: number | null;
  fallbackSampleRate?: number | null;
  bitDepth?: number | null;
}

export interface TrackQualityInfo {
  isDsd: boolean;
  isLossless: boolean;
  qualityTierLabel: string;
  qualitySpecLabel: string;
}

export function getTrackQualityInfo(input: TrackQualityInput): TrackQualityInfo {
  const codec = input.codec || input.fallbackCodec?.toUpperCase() || '';
  const encoding = input.encoding;
  const sampleRate = input.sampleRate || input.fallbackSampleRate || 0;
  const bitDepth = input.bitDepth || null;
  const isDsd = isDsdCodec(codec) || sampleRate >= 2_000_000;
  const isLossless = isEffectiveLossless(codec, encoding, isDsd);
  const qualityTierLabel = codec
    ? isDsd
      ? 'DSD'
      : isLossless
        ? sampleRate > 48000
          ? 'Hi-Res Lossless'
          : 'Lossless'
        : codec
    : '';
  const qualitySpecLabel =
    codec && sampleRate > 0
      ? `${bitDepth ? `${bitDepth}-bit/` : ''}${formatSampleRate(sampleRate)}`
      : '';
  return { isDsd, isLossless, qualityTierLabel, qualitySpecLabel };
}

export type EncodingLookup = ReadonlyMap<string, string> | Readonly<Record<string, string>>;

export interface AlbumEncodingQualityOptions {
  fallbackToCoverEncoding?: boolean;
}

function isEncodingMap(value: EncodingLookup): value is ReadonlyMap<string, string> {
  return value instanceof Map;
}

export function resolveAlbumQualityWithEncodings<T extends AlbumGroup>(
  album: T,
  encodingByPath: EncodingLookup | null | undefined,
  options?: AlbumEncodingQualityOptions,
): T {
  if (!encodingByPath) return album;
  const isMap = isEncodingMap(encodingByPath);
  const hasEntries = isMap ? encodingByPath.size > 0 : Object.keys(encodingByPath).length > 0;
  if (!hasEntries) return album;

  const lookup = isMap
    ? (key: string) => encodingByPath.get(key)
    : (key: string) => encodingByPath[key];

  const useCoverFallback = Boolean(options?.fallbackToCoverEncoding);
  const coverEnc = useCoverFallback
    ? lookup(trackKey({ path: album.coverTrackPath, subsong: album.coverTrackSubsong }))
    : undefined;

  let matched = false;
  let losslessCount = 0;
  let lossyCount = 0;
  let dsdCount = 0;

  for (let i = 0; i < album.tracks.length; i++) {
    const tr = album.tracks[i];
    const key = trackKey(tr);
    let effectiveEnc: string | undefined;
    if (useCoverFallback) {
      const trEnc = lookup(key) ?? (i === 0 ? coverEnc : undefined);
      if (trEnc !== undefined) matched = true;
      effectiveEnc = trEnc ?? coverEnc;
    } else {
      effectiveEnc = lookup(key) ?? lookup(tr.path);
    }
    const trDsd = isDsdCodec(tr.codec);
    const trLossless = isEffectiveLossless(tr.codec, effectiveEnc, trDsd);
    if (trDsd) dsdCount++;
    if (trLossless) losslessCount++;
    else lossyCount++;
  }

  if (useCoverFallback && (!matched || album.tracks.length === 0)) return album;

  const nextIsLossless = album.tracks.length > 0 && losslessCount === album.tracks.length;
  const nextIsMixedQuality = losslessCount > 0 && lossyCount > 0;
  const nextIsDsd = nextIsLossless && dsdCount === album.tracks.length;
  const nextIsHiRes =
    nextIsLossless && (nextIsDsd || (album.isHiRes && album.maxSampleRate > 48000));

  return {
    ...album,
    isLossless: nextIsLossless,
    isMixedQuality: nextIsMixedQuality,
    isDsd: nextIsDsd,
    isHiRes: nextIsHiRes,
  };
}

export function isHiResQuality(
  isLossless: boolean,
  isDsd: boolean,
  sampleRate: number,
  bitDepth: number | null | undefined,
): boolean {
  if (!isLossless) return false;
  if (isDsd) return true;
  if (sampleRate <= 48000) return false;
  if (bitDepth !== null && bitDepth !== undefined && bitDepth > 0) {
    return bitDepth >= 24;
  }
  return true;
}

export interface AlbumQualityInfo {
  tier: string;
  spec: string;
  isLossless: boolean;
  isHiRes: boolean;
  isMixedQuality?: boolean;
}

export function getAlbumQualityInfo(
  album: Pick<
    AlbumGroup,
    'isDsd' | 'isHiRes' | 'isLossless' | 'bitDepth' | 'maxSampleRate' | 'codecSummary'
  > &
    Partial<Pick<AlbumGroup, 'minSampleRate' | 'isMixedQuality' | 'hasMixedSampleRates'>>,
  overrideBitDepth?: number | null,
): AlbumQualityInfo {
  const isMixedQuality = Boolean(album.isMixedQuality);
  const hasMixedSampleRates = Boolean(album.hasMixedSampleRates);
  const isLossless = !isMixedQuality && (album.isLossless || album.isDsd);
  // Never combine track 1's overrideBitDepth with another track's maxSampleRate on heterogeneous albums
  const bps = hasMixedSampleRates
    ? (album.bitDepth ?? null)
    : (album.bitDepth ?? overrideBitDepth ?? null);
  const isHiRes =
    isLossless &&
    (album.isDsd ||
      (album.isHiRes &&
        isHiResQuality(isLossless, album.isDsd, album.maxSampleRate || 96000, bps)));
  const maxRate = album.maxSampleRate > 0 ? formatSampleRate(album.maxSampleRate) : '';
  const minRate =
    hasMixedSampleRates &&
    album.minSampleRate &&
    album.minSampleRate > 0 &&
    album.minSampleRate !== album.maxSampleRate
      ? formatSampleRate(album.minSampleRate)
      : '';
  const rate = minRate && maxRate ? `${minRate} – ${maxRate}` : maxRate;
  const spec =
    !hasMixedSampleRates && bps && maxRate
      ? `${bps}-bit/${maxRate}`
      : rate || (!hasMixedSampleRates && bps ? `${bps}-bit` : '');
  const tier = isMixedQuality
    ? 'Mixed'
    : album.isDsd
      ? 'DSD'
      : isHiRes
        ? 'Hi-Res Lossless'
        : isLossless
          ? 'Lossless'
          : album.codecSummary.split('/')[0]?.trim().toUpperCase() || '';
  return isMixedQuality
    ? { tier, spec, isLossless, isHiRes, isMixedQuality: true }
    : { tier, spec, isLossless, isHiRes };
}

export function getAlbumKey(track: Pick<Track, 'album' | 'albumArtist' | 'artist'>): string {
  const albumName = (track.album || '').trim() || 'Singles & Uncategorized';
  const albumArtist = (track.albumArtist || track.artist || '').trim() || 'Unknown Artist';
  return `${albumArtist.toLowerCase()}|||${albumName.toLowerCase()}`;
}

export function getArtistKey(track: Pick<Track, 'albumArtist' | 'artist'>): string {
  return ((track.albumArtist || track.artist || '').trim() || 'Unknown Artist').toLowerCase();
}

/**
 * Normalizes a track's filesystem folder to its album root directory so multi-disc
 * subfolders (CD1 / Disc 2 / Side A) merge into one album, while distinct folders
 * containing different masters/editions of the same album remain cleanly separated.
 */
function getAlbumFolderRoot(track: Pick<Track, 'absolutePath' | 'path'>): string {
  const raw = (track.absolutePath || track.path || '')
    .replace(/^file:\/\/+/i, '')
    .replace(/\\/g, '/');
  const lastSlash = raw.lastIndexOf('/');
  if (lastSlash <= 0) return '';
  let dir = raw.slice(0, lastSlash);
  const segSlash = dir.lastIndexOf('/');
  const lastSeg = segSlash >= 0 ? dir.slice(segSlash + 1) : dir;
  if (DISC_SUBFOLDER_RE.test(lastSeg.trim()) && segSlash > 0) {
    dir = dir.slice(0, segSlash);
  }
  return dir.toLowerCase();
}

function extractFolderEditionHint(track: Pick<Track, 'absolutePath' | 'path'>): string {
  const raw = (track.absolutePath || track.path || '')
    .replace(/^file:\/\/+/i, '')
    .replace(/\\/g, '/');
  const lastSlash = raw.lastIndexOf('/');
  if (lastSlash <= 0) return '';
  let dir = raw.slice(0, lastSlash);
  const segSlash = dir.lastIndexOf('/');
  let folderName = segSlash >= 0 ? dir.slice(segSlash + 1) : dir;
  if (DISC_SUBFOLDER_RE.test(folderName.trim()) && segSlash > 0) {
    dir = dir.slice(0, segSlash);
    const prevSlash = dir.lastIndexOf('/');
    folderName = prevSlash >= 0 ? dir.slice(prevSlash + 1) : dir;
  }
  // Look for explicit edition/master tags inside [brackets] or (parentheses)
  const bracketMatches = Array.from(folderName.matchAll(/[[(]([^\]()]{2,36})[\])]/g))
    .map((m) => m[1].trim())
    .filter((tag) => !/^\d{4}$/.test(tag) && !/^explicit$/i.test(tag));
  if (bracketMatches.length > 0) {
    return bracketMatches[bracketMatches.length - 1];
  }
  return '';
}

function formatCompactSampleRate(hz: number): string {
  if (!hz || hz <= 0) return '';
  if (hz >= 45_000_000) return 'DSD1024';
  if (hz >= 22_000_000) return 'DSD512';
  if (hz >= 11_000_000) return 'DSD256';
  if (hz >= 5_600_000) return 'DSD128';
  if (hz >= 2_800_000) return 'DSD64';
  const khz = hz / 1000;
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)}k`;
}

function buildEditionRawLabel(group: AlbumGroup, yearsDiffer: boolean): string {
  if (group.editionFolderHint) return group.editionFolderHint;
  const fmtParts = [
    group.codecSummary.split(' / ')[0] || '',
    !group.hasMixedSampleRates && group.bitDepth && !group.isDsd ? `${group.bitDepth}-bit` : '',
    formatCompactSampleRate(group.maxSampleRate),
  ].filter(Boolean);
  const formatTag = fmtParts.join(' ');
  return yearsDiffer && group.year && formatTag
    ? `${group.year} · ${formatTag}`
    : formatTag || (yearsDiffer ? group.year : '') || 'Alt Edition';
}

function assignEditionLabels(editions: AlbumGroup[]): void {
  const distinctYears = new Set<string>();
  for (let i = 0; i < editions.length; i++) {
    if (editions[i].year) distinctYears.add(editions[i].year);
  }
  const yearsDiffer = distinctYears.size > 1;

  const labeled = editions.map((group) => ({
    group,
    baseLabel: buildEditionRawLabel(group, yearsDiffer),
  }));

  const labelCounts = new Map<string, number>();
  for (let i = 0; i < labeled.length; i++) {
    const k = labeled[i].baseLabel.toLowerCase();
    labelCounts.set(k, (labelCounts.get(k) ?? 0) + 1);
  }

  labeled.sort(
    (a, b) =>
      b.group.maxSampleRate - a.group.maxSampleRate ||
      (b.group.bitDepth || 0) - (a.group.bitDepth || 0) ||
      b.group.yearNum - a.group.yearNum ||
      b.group.trackCount - a.group.trackCount,
  );

  const perLabelCursor = new Map<string, number>();
  labeled.forEach(({ group, baseLabel }) => {
    const k = baseLabel.toLowerCase();
    const dupCount = labelCounts.get(k) ?? 1;
    let label = baseLabel;
    if (dupCount > 1) {
      const idx = (perLabelCursor.get(k) ?? 0) + 1;
      perLabelCursor.set(k, idx);
      label = `${baseLabel} · Ed. ${idx}`;
    }
    group.editionLabel = label;
    const lowerLabel = label.toLowerCase();
    if (!group.searchBlob.includes(lowerLabel)) {
      group.searchBlob = `${group.searchBlob} ${lowerLabel}`;
    }
  });
}

function resolveAlbumBitDepth(
  tracks: readonly Track[],
  hasMixedSampleRates: boolean,
  bitDepthByPath?: ReadonlyMap<string, number>,
  fallbackCover?: Pick<Track, 'path' | 'subsong'>,
): number | null {
  if (!bitDepthByPath || bitDepthByPath.size === 0) return null;
  if (hasMixedSampleRates) return null;

  const seen = new Set<number>();
  for (let i = 0; i < tracks.length; i++) {
    const bps = bitDepthByPath.get(trackKey(tracks[i]));
    if (bps !== undefined && Number.isFinite(bps) && bps > 0) {
      seen.add(bps);
    }
  }
  if (seen.size === 1) {
    return seen.values().next().value ?? null;
  }
  if (seen.size > 1) {
    return null;
  }
  if (fallbackCover) {
    const fallback = bitDepthByPath.get(trackKey(fallbackCover));
    if (fallback !== undefined && Number.isFinite(fallback) && fallback > 0) {
      return fallback;
    }
  }
  return null;
}

function computeAlbumIsHiRes(
  tracks: readonly Track[],
  isLossless: boolean,
  isDsd: boolean,
  maxSampleRate: number,
  resolvedBitDepth: number | null,
  hasMixedSampleRates: boolean,
  bitDepthByPath?: ReadonlyMap<string, number>,
): boolean {
  if (!isLossless) return false;
  if (isDsd) return true;
  if (maxSampleRate <= 48000) return false;
  if (!hasMixedSampleRates) {
    return isHiResQuality(true, false, maxSampleRate, resolvedBitDepth);
  }
  for (let i = 0; i < tracks.length; i++) {
    const tr = tracks[i];
    const trIsDsd = isDsdCodec(tr.codec);
    const sr = tr.sampleRate || 0;
    if (!trIsDsd && sr <= 48000) continue;
    const trBps = bitDepthByPath?.get(trackKey(tr)) ?? null;
    if (isHiResQuality(true, trIsDsd, sr, trBps)) {
      return true;
    }
  }
  return false;
}

function buildSingleAlbumGroup(
  id: string,
  list: Track[],
  bitDepthByPath?: ReadonlyMap<string, number>,
  encodingByPath?: ReadonlyMap<string, string>,
): AlbumGroup {
  list.sort((a, b) => {
    const discDiff = (a.discNumber || 1) - (b.discNumber || 1);
    if (discDiff !== 0) return discDiff;
    const numDiff = (a.trackNumber || 0) - (b.trackNumber || 0);
    if (numDiff !== 0) return numDiff;
    return collator.compare(a.path || '', b.path || '');
  });

  const first = list[0];
  const title = (first.album || '').trim() || 'Singles & Uncategorized';
  const artist = (first.albumArtist || first.artist || '').trim() || 'Unknown Artist';

  let year = '';
  let genre = '';
  let maxDisc = 1;
  let totalDuration = 0;
  let maxSampleRate = 0;
  let minSampleRate = 0;
  let losslessCount = 0;
  let lossyCount = 0;
  let dsdCount = 0;
  const distinctSampleRates = new Set<number>();
  const codecs = new Set<string>();
  const artistTokens = new Set<string>([artist.toLowerCase(), title.toLowerCase()]);

  for (let i = 0; i < list.length; i++) {
    const tr = list[i];
    if (!year && tr.date) year = extractYear(tr.date);
    if (!genre && tr.genre) genre = tr.genre;
    if (tr.discNumber && tr.discNumber > maxDisc) maxDisc = tr.discNumber;
    totalDuration += tr.duration || 0;
    if (tr.sampleRate && tr.sampleRate > 0) {
      distinctSampleRates.add(tr.sampleRate);
      if (tr.sampleRate > maxSampleRate) maxSampleRate = tr.sampleRate;
      if (minSampleRate === 0 || tr.sampleRate < minSampleRate) minSampleRate = tr.sampleRate;
    }
    const trKey = trackKey(tr);
    const trEncoding = encodingByPath?.get(trKey);
    const trIsDsd = isDsdCodec(tr.codec);
    const trIsLossless = isLosslessCodec(tr.codec, trEncoding);
    if (tr.codec) {
      codecs.add(tr.codec.toUpperCase());
    }
    if (trIsDsd) dsdCount++;
    if (trIsLossless) losslessCount++;
    else lossyCount++;
    if (tr.artist) artistTokens.add(tr.artist.toLowerCase());
    if (tr.title) artistTokens.add(tr.title.toLowerCase());
  }

  const yearNum = year ? parseInt(year, 10) || 0 : 0;
  const codecSummary = Array.from(codecs).join(' / ');
  const isLossless = list.length > 0 && losslessCount === list.length;
  const isMixedQuality = losslessCount > 0 && lossyCount > 0;
  const isDsd = isLossless && list.length > 0 && dsdCount === list.length;
  const hasMixedSampleRates = distinctSampleRates.size > 1;
  const bitDepth = resolveAlbumBitDepth(list, hasMixedSampleRates, bitDepthByPath, first);
  const isHiRes = computeAlbumIsHiRes(
    list,
    isLossless,
    isDsd,
    maxSampleRate,
    bitDepth,
    hasMixedSampleRates,
    bitDepthByPath,
  );
  const albumId = first.albumId || list.find((t) => t.albumId)?.albumId;

  if (year) artistTokens.add(year);
  if (genre) artistTokens.add(genre.toLowerCase());
  if (codecSummary) artistTokens.add(codecSummary.toLowerCase());

  return {
    id,
    ...(albumId ? { albumId } : {}),
    title,
    artist,
    year,
    yearNum,
    genre,
    coverTrackPath: first.path,
    coverTrackSubsong: first.subsong ?? 0,
    tracks: list,
    trackCount: list.length,
    discCount: maxDisc,
    totalDuration,
    codecSummary,
    maxSampleRate,
    minSampleRate,
    bitDepth,
    isLossless,
    isMixedQuality,
    hasMixedSampleRates,
    isHiRes,
    isDsd,
    searchBlob: Array.from(artistTokens).join(' '),
  };
}

export function buildAlbumGroups(
  tracks: Track[],
  bitDepthByPath?: ReadonlyMap<string, number>,
  encodingByPath?: ReadonlyMap<string, string>,
): AlbumGroup[] {
  const byLogicalAlbum = new Map<string, Track[]>();

  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    const key = getAlbumKey(t);
    let list = byLogicalAlbum.get(key);
    if (!list) {
      list = [];
      byLogicalAlbum.set(key, list);
    }
    list.push(t);
  }

  const albums: AlbumGroup[] = [];

  for (const [baseId, list] of byLogicalAlbum.entries()) {
    const isSinglesBucket = baseId.endsWith('|||singles & uncategorized');
    if (isSinglesBucket) {
      albums.push(buildSingleAlbumGroup(baseId, list, bitDepthByPath, encodingByPath));
      continue;
    }

    // Check whether this logical album spans multiple distinct edition/master folders
    const byFolder = new Map<string, Track[]>();
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      const folder = getAlbumFolderRoot(tr);
      let bucket = byFolder.get(folder);
      if (!bucket) {
        bucket = [];
        byFolder.set(folder, bucket);
      }
      bucket.push(tr);
    }

    if (byFolder.size <= 1) {
      albums.push(buildSingleAlbumGroup(baseId, list, bitDepthByPath, encodingByPath));
      continue;
    }

    // Check whether tracks across different folders actually have overlapping (disc, trackNumber)
    // slots. If slots are disjoint (e.g., Disc 1 in folder A + Disc 2 or bonus tracks in folder B),
    // they belong to ONE multi-disc / deluxe album and MUST stay merged together!
    const seenSlots = new Set<string>();
    let hasCollidingTrackSlots = false;
    for (const subTracks of byFolder.values()) {
      const folderSlots = new Set<string>();
      for (let i = 0; i < subTracks.length; i++) {
        const tr = subTracks[i];
        if (!tr.trackNumber) continue;
        const slot = `${tr.discNumber || 1}:${tr.trackNumber}`;
        folderSlots.add(slot);
      }
      for (const slot of folderSlots) {
        if (seenSlots.has(slot)) {
          hasCollidingTrackSlots = true;
          break;
        }
      }
      if (hasCollidingTrackSlots) break;
      for (const slot of folderSlots) seenSlots.add(slot);
    }

    if (!hasCollidingTrackSlots) {
      albums.push(buildSingleAlbumGroup(baseId, list, bitDepthByPath, encodingByPath));
      continue;
    }

    // Genuine alternate editions/masters (overlapping disc+track numbers in separate folders)
    const editions: AlbumGroup[] = [];
    const folderEntries = Array.from(byFolder.entries());

    for (const [folderKey, subTracks] of folderEntries) {
      const group = buildSingleAlbumGroup(
        `${baseId}|||${folderKey}`,
        subTracks,
        bitDepthByPath,
        encodingByPath,
      );
      group.logicalAlbumId = baseId;
      group.editionFolderHint = extractFolderEditionHint(group.tracks[0]) || undefined;
      editions.push(group);
    }

    assignEditionLabels(editions);
    for (let i = 0; i < editions.length; i++) {
      albums.push(editions[i]);
    }
  }

  return albums;
}

/**
 * O(albums) fast patch that attaches real $info(bitspersample) values to already-grouped
 * albums without re-grouping or re-sorting thousands of tracks, and refreshes multi-edition
 * labels + searchable bit-depth tokens so e.g. 16-bit vs 24-bit masters distinguish cleanly.
 */
export function applyBitDepthsToAlbums(
  albums: AlbumGroup[],
  bitDepthByPath: ReadonlyMap<string, number>,
  encodingByPath?: ReadonlyMap<string, string>,
): AlbumGroup[] {
  const hasBitDepths = bitDepthByPath.size > 0;
  const hasEncodings = Boolean(encodingByPath && encodingByPath.size > 0);
  if ((!hasBitDepths && !hasEncodings) || albums.length === 0) return albums;
  let changed = false;
  const multiEditionBuckets = new Map<string, AlbumGroup[]>();

  const out = albums.map((alb) => {
    const hasMixedSampleRates = Boolean(alb.hasMixedSampleRates);
    const bps = hasBitDepths
      ? resolveAlbumBitDepth(alb.tracks, hasMixedSampleRates, bitDepthByPath, {
          path: alb.coverTrackPath,
          subsong: alb.coverTrackSubsong,
        })
      : alb.bitDepth;

    let nextIsLossless = alb.isLossless;
    let nextIsMixedQuality = Boolean(alb.isMixedQuality);
    let nextIsDsd = alb.isDsd;
    if (hasEncodings && encodingByPath) {
      let losslessCount = 0;
      let lossyCount = 0;
      let dsdCount = 0;
      let matchedAnyEnc = false;
      for (let i = 0; i < alb.tracks.length; i++) {
        const tr = alb.tracks[i];
        const trEnc = encodingByPath.get(trackKey(tr));
        if (trEnc !== undefined) matchedAnyEnc = true;
        const trIsDsd = isDsdCodec(tr.codec);
        const trIsLossless = isLosslessCodec(tr.codec, trEnc);
        if (trIsDsd) dsdCount++;
        if (trIsLossless) losslessCount++;
        else lossyCount++;
      }
      if (matchedAnyEnc && alb.tracks.length > 0) {
        nextIsLossless = losslessCount === alb.tracks.length;
        nextIsMixedQuality = losslessCount > 0 && lossyCount > 0;
        nextIsDsd = nextIsLossless && dsdCount === alb.tracks.length;
      }
    }

    const nextIsHiRes = computeAlbumIsHiRes(
      alb.tracks,
      nextIsLossless,
      nextIsDsd,
      alb.maxSampleRate,
      bps,
      hasMixedSampleRates,
      bitDepthByPath,
    );
    let next = alb;
    if (
      bps !== alb.bitDepth ||
      nextIsHiRes !== alb.isHiRes ||
      nextIsLossless !== alb.isLossless ||
      nextIsMixedQuality !== Boolean(alb.isMixedQuality) ||
      nextIsDsd !== alb.isDsd
    ) {
      changed = true;
      const bitToken = bps && !nextIsDsd ? `${bps}-bit` : '';
      const nextBlob =
        bitToken && !alb.searchBlob.includes(bitToken)
          ? `${alb.searchBlob} ${bitToken}`
          : alb.searchBlob;
      next = {
        ...alb,
        bitDepth: bps,
        isLossless: nextIsLossless,
        isMixedQuality: nextIsMixedQuality,
        isDsd: nextIsDsd,
        isHiRes: nextIsHiRes,
        searchBlob: nextBlob,
      };
    }
    if (next.logicalAlbumId) {
      let bucket = multiEditionBuckets.get(next.logicalAlbumId);
      if (!bucket) {
        bucket = [];
        multiEditionBuckets.set(next.logicalAlbumId, bucket);
      }
      bucket.push(next);
    }
    return next;
  });

  if (!changed) return albums;

  // Refresh edition labels only for logical albums that have multiple masters
  for (const editions of multiEditionBuckets.values()) {
    if (editions.length > 1) {
      assignEditionLabels(editions);
    }
  }

  return out;
}

export function sortAlbums(albums: AlbumGroup[], mode: AlbumSortMode): AlbumGroup[] {
  const copy = albums.slice();
  switch (mode) {
    case 'album-asc':
      copy.sort(
        (a, b) => collator.compare(a.title, b.title) || collator.compare(a.artist, b.artist),
      );
      break;
    case 'artist-asc':
      copy.sort(
        (a, b) =>
          collator.compare(a.artist, b.artist) ||
          (Number.isFinite(b.yearNum) ? b.yearNum : 0) -
            (Number.isFinite(a.yearNum) ? a.yearNum : 0) ||
          collator.compare(a.title, b.title),
      );
      break;
    case 'year-desc':
      copy.sort(
        (a, b) =>
          (Number.isFinite(b.yearNum) ? b.yearNum : 0) -
            (Number.isFinite(a.yearNum) ? a.yearNum : 0) ||
          collator.compare(a.artist, b.artist) ||
          collator.compare(a.title, b.title),
      );
      break;
    case 'year-asc':
      copy.sort((a, b) => {
        const ay = Number.isFinite(a.yearNum) && a.yearNum > 0 ? a.yearNum : 9999;
        const by = Number.isFinite(b.yearNum) && b.yearNum > 0 ? b.yearNum : 9999;
        return (
          ay - by || collator.compare(a.artist, b.artist) || collator.compare(a.title, b.title)
        );
      });
      break;
  }
  return copy;
}
