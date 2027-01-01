import type fbSdk from 'foo-webview-sdk';
import type { LibraryRootInfo, MetadataWriteCompletePayload, Track } from 'foo-webview-sdk';
import { logDiag } from '@/services/diagLog';
import { invalidateAlbumExtraMetaPaths, writeTrackMetadata } from '@/services/fbActions';
import { trackKey } from '@/utils/format';
import { normalizeWindowsPath } from './partition';
import type { ClassicalRawTags } from './types';

type FbSdk = typeof fbSdk;
type MetadataWriteBatchItem = Parameters<FbSdk['metadata']['writeBatch']>[0][number];
type EvalFieldsBatchResultRow = Extract<
  Awaited<ReturnType<FbSdk['titleformat']['evalFieldsBatch']>>,
  { success: true }
>['results'][number];

export const CLASSICAL_TITLEFORMAT_FIELDS = {
  composer: '[%composer%]',
  work: '[%work%]',
  contentGroup: '[%contentgroup%]',
  grouping: '[%grouping%]',
  movementName: '[%movementname%]',
  movement: '[%movement%]',
  catalogNumber: '$if2(%catalognumber%,$if2(%catalog%,%catalog #%))',
  conductor: '[%conductor%]',
  orchestra: '[%orchestra%]',
  ensemble: '[%ensemble%]',
  performer: '[%performer%]',
  period: '[%period%]',
  style: '[%style%]',
  form: '[%form%]',
  atelierMode: '[%atelier_mode%]',
  discSubtitle: '[%discsubtitle%]',
  bitDepth: '$info(bitspersample)',
  encoding: '$info(encoding)',
} as const satisfies Record<keyof ClassicalRawTags, string>;

export const DEFAULT_HYDRATE_CHUNK_SIZE = 300;
export const EXPLICIT_MODE_QUERY = '%atelier_mode% PRESENT';

const EXPLICIT_MODE_QUERY_LIMIT = 100_000;
const SUBSONG_SUFFIX_RE = /\|subsong:(\d+)$/i;
const CONTROL_CHAR_RE = /[\0\r\n]/;
const PDF_EXT_RE = /\.pdf$/i;
const NON_FILE_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]{1,}:/;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/;
const BOOKLET_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export interface HydrateClassicalTagsOptions {
  chunkSize?: number;
  force?: boolean;
  signal?: AbortSignal;
}

export interface PickClassicalFolderOptions {
  title?: string;
  defaultPath?: string;
}

export interface WriteWorkTagBatchOptions {
  composer?: string;
  movementNames?: string[];
}

export interface WriteWorkTagBatchResult {
  ok: boolean;
  updatedCount: number;
  error?: string;
}

let classicalTagCacheGen = 0;
const classicalTagCache = new Map<string, ClassicalRawTags>();

async function loadSdk(): Promise<FbSdk> {
  const mod = await import('foo-webview-sdk');
  return mod.default;
}

function cleanTag(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '?') return undefined;
  return trimmed;
}

function parseBitDepth(raw: string | undefined): number | null {
  const cleaned = cleanTag(raw);
  if (!cleaned) return null;
  const parsed = parseInt(cleaned, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseClassicalTagRow(row: EvalFieldsBatchResultRow): ClassicalRawTags {
  const tags: ClassicalRawTags = {};

  const composer = cleanTag(row.composer);
  if (composer) tags.composer = composer;

  const work = cleanTag(row.work);
  if (work) tags.work = work;

  const contentGroup = cleanTag(row.contentGroup);
  if (contentGroup) tags.contentGroup = contentGroup;

  const grouping = cleanTag(row.grouping);
  if (grouping) tags.grouping = grouping;

  const movementName = cleanTag(row.movementName);
  if (movementName) tags.movementName = movementName;

  const movement = cleanTag(row.movement);
  if (movement) tags.movement = movement;

  const catalogNumber = cleanTag(row.catalogNumber);
  if (catalogNumber) tags.catalogNumber = catalogNumber;

  const conductor = cleanTag(row.conductor);
  if (conductor) tags.conductor = conductor;

  const orchestra = cleanTag(row.orchestra);
  if (orchestra) tags.orchestra = orchestra;

  const ensemble = cleanTag(row.ensemble);
  if (ensemble) tags.ensemble = ensemble;

  const performer = cleanTag(row.performer);
  if (performer) tags.performer = performer;

  const period = cleanTag(row.period);
  if (period) tags.period = period;

  const style = cleanTag(row.style);
  if (style) tags.style = style;

  const form = cleanTag(row.form);
  if (form) tags.form = form;

  const atelierMode = cleanTag(row.atelierMode);
  if (atelierMode) tags.atelierMode = atelierMode;

  const discSubtitle = cleanTag(row.discSubtitle);
  if (discSubtitle) tags.discSubtitle = discSubtitle;

  tags.bitDepth = parseBitDepth(row.bitDepth);

  const encoding = cleanTag(row.encoding)?.toLowerCase();
  if (encoding) tags.encoding = encoding;

  return tags;
}

function splitKeyBaseAndSubsong(key: string): { baseNorm: string; subsong: string | null } {
  const match = key.match(SUBSONG_SUFFIX_RE);
  const subsong = match ? match[1] : null;
  const rawBase = match ? key.slice(0, match.index) : key;
  return { baseNorm: normalizeWindowsPath(rawBase), subsong };
}

function stripFileSchemeToLocal(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!/^file:\/\//i.test(trimmed)) return trimmed;
  const afterScheme = trimmed.replace(/^file:\/\//i, '');
  let decoded: string;
  try {
    decoded = decodeURIComponent(afterScheme);
  } catch {
    decoded = afterScheme;
  }
  if (/^localhost\//i.test(decoded)) {
    const rest = decoded.replace(/^localhost/i, '');
    return /^\/+[a-zA-Z]:/.test(rest) ? rest.replace(/^\/+/, '') : rest;
  }
  if (/^\/+[a-zA-Z]:/.test(decoded)) {
    return decoded.replace(/^\/+/, '');
  }
  if (/^[a-zA-Z]:/.test(decoded) || decoded.startsWith('/')) {
    return decoded;
  }
  return `\\\\${decoded.replace(/\//g, '\\')}`;
}

function isAbsoluteFilePath(filePath: string): boolean {
  return WINDOWS_DRIVE_RE.test(filePath) || filePath.startsWith('\\\\') || filePath.startsWith('/');
}

function joinDirAndFile(dirPath: string, entry: string): string {
  const cleanEntry = entry.trim();
  if (isAbsoluteFilePath(cleanEntry)) return cleanEntry;
  const useBackslash = dirPath.includes('\\') || WINDOWS_DRIVE_RE.test(dirPath);
  const sep = useBackslash ? '\\' : '/';
  const trimmedDir = dirPath.replace(/[\\/]+$/, '');
  const trimmedEntry = cleanEntry.replace(/^[\\/]+/, '');
  return trimmedDir ? `${trimmedDir}${sep}${trimmedEntry}` : trimmedEntry;
}

function sanitizeLocalPdfPath(filePath: string): string | null {
  if (typeof filePath !== 'string') return null;
  const trimmed = filePath.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return null;

  // Reject non-file URI schemes (http:, https:, javascript:, ms-msdt:, etc.)
  if (
    !WINDOWS_DRIVE_RE.test(trimmed) &&
    !/^file:\/\//i.test(trimmed) &&
    NON_FILE_SCHEME_RE.test(trimmed)
  ) {
    return null;
  }

  const localPath = stripFileSchemeToLocal(trimmed);
  if (!localPath || CONTROL_CHAR_RE.test(localPath)) return null;
  if (!PDF_EXT_RE.test(localPath)) return null;

  // Ensure a non-empty filename stem before ".pdf"
  const lastSep = Math.max(localPath.lastIndexOf('\\'), localPath.lastIndexOf('/'));
  const fileName = lastSep >= 0 ? localPath.slice(lastSep + 1) : localPath;
  if (fileName.length <= 4) return null;

  return localPath;
}

/**
 * Clears the entire in-memory classical tag hydration cache and advances the cache generation
 * so any in-flight IPC batches cannot repopulate stale entries.
 */
export function clearClassicalTagCache(): void {
  classicalTagCacheGen++;
  classicalTagCache.clear();
}

/**
 * Invalidates cached classical tags for the specified paths (or clears the entire cache when
 * `paths` is omitted). Passing a file path without a `|subsong:N` suffix invalidates all
 * subsongs belonging to that file.
 */
export function invalidateClassicalTagCache(paths?: string[]): void {
  if (paths === undefined) {
    clearClassicalTagCache();
    return;
  }
  if (paths.length === 0) return;

  classicalTagCacheGen++;
  const baseTargets = new Set<string>();
  const exactTargets = new Set<string>();

  for (let i = 0; i < paths.length; i++) {
    const raw = paths[i];
    if (!raw || !raw.trim()) continue;
    const { baseNorm, subsong } = splitKeyBaseAndSubsong(raw);
    if (!baseNorm) continue;
    if (subsong !== null) {
      exactTargets.add(`${baseNorm}|subsong:${subsong}`);
    } else {
      baseTargets.add(baseNorm);
    }
  }

  if (baseTargets.size === 0 && exactTargets.size === 0) return;

  for (const cachedKey of classicalTagCache.keys()) {
    const { baseNorm, subsong } = splitKeyBaseAndSubsong(cachedKey);
    if (baseTargets.has(baseNorm)) {
      classicalTagCache.delete(cachedKey);
      continue;
    }
    if (subsong !== null && exactTargets.has(`${baseNorm}|subsong:${subsong}`)) {
      classicalTagCache.delete(cachedKey);
    }
  }
}

/**
 * Queries the foobar2000 Media Library in a single native IPC call for all tracks defining
 * `%ATELIER_MODE%`. Returns an empty array if the host is unavailable or the query fails.
 */
export async function queryExplicitModePaths(limit = EXPLICIT_MODE_QUERY_LIMIT): Promise<string[]> {
  try {
    const fb = await loadSdk();
    if (!fb.isAvailable()) return [];

    const safeLimit =
      typeof limit === 'number' && Number.isFinite(limit) && limit > 0
        ? Math.trunc(limit)
        : EXPLICIT_MODE_QUERY_LIMIT;

    const res = await fb.library.query(EXPLICIT_MODE_QUERY, '', safeLimit, ['path', 'subsong']);
    if (!res.success || !Array.isArray(res.tracks)) {
      if (!res.success) {
        logDiag(
          'library',
          'queryExplicitModePaths library.query failed',
          'error' in res ? res.error : 'Unknown error',
        );
      }
      return [];
    }

    const seen = new Set<string>();
    const out: string[] = [];
    for (let i = 0; i < res.tracks.length; i++) {
      const row = res.tracks[i];
      const rawPath = row.path || row.absolutePath || row.handle || '';
      if (!rawPath) continue;
      const key = trackKey({ path: rawPath, subsong: row.subsong ?? 0 });
      if (!seen.has(key)) {
        seen.add(key);
        out.push(key);
      }
    }
    return out;
  } catch (err) {
    logDiag('library', 'queryExplicitModePaths IPC failed', err);
    return [];
  }
}

/**
 * Hydrates classical metadata tags in chunked `fb.titleformat.evalFieldsBatch` IPC batches,
 * backed by an in-memory cache keyed by `trackKey(track)`.
 */
export async function hydrateClassicalTags(
  tracks: readonly Pick<Track, 'path' | 'subsong'>[],
  opts?: HydrateClassicalTagsOptions,
): Promise<Map<string, ClassicalRawTags>> {
  const result = new Map<string, ClassicalRawTags>();
  if (tracks.length === 0 || opts?.signal?.aborted) return result;

  const force = Boolean(opts?.force);
  const gen = classicalTagCacheGen;
  const rawChunkSize = opts?.chunkSize ?? DEFAULT_HYDRATE_CHUNK_SIZE;
  const chunkSize =
    typeof rawChunkSize === 'number' && Number.isFinite(rawChunkSize) && rawChunkSize >= 1
      ? Math.trunc(rawChunkSize)
      : DEFAULT_HYDRATE_CHUNK_SIZE;

  const keysToFetch: string[] = [];
  const queued = new Set<string>();

  for (let i = 0; i < tracks.length; i++) {
    const tr = tracks[i];
    if (!tr.path) continue;
    const key = trackKey(tr);
    if (!force && classicalTagCache.has(key)) {
      const cached = classicalTagCache.get(key);
      if (cached) result.set(key, cached);
      continue;
    }
    if (!queued.has(key)) {
      queued.add(key);
      keysToFetch.push(key);
    }
  }

  if (keysToFetch.length === 0) return result;

  try {
    const fb = await loadSdk();
    if (!fb.isAvailable()) return result;

    for (let offset = 0; offset < keysToFetch.length; offset += chunkSize) {
      if (opts?.signal?.aborted) break;

      const chunk = keysToFetch.slice(offset, offset + chunkSize);
      const res = await fb.titleformat.evalFieldsBatch(chunk, CLASSICAL_TITLEFORMAT_FIELDS);

      if (opts?.signal?.aborted) break;

      if (!res.success || !Array.isArray(res.results)) {
        if (!res.success) {
          logDiag(
            'library',
            'hydrateClassicalTags evalFieldsBatch failed',
            'error' in res ? res.error : 'Unknown error',
          );
        }
        continue;
      }

      for (let i = 0; i < res.results.length; i++) {
        const row = res.results[i];
        const key = chunk[i] || row.path;
        if (!key || !row.success || row.infoAvailable === false) continue;

        const parsed = parseClassicalTagRow(row);
        result.set(key, parsed);
        if (gen === classicalTagCacheGen) {
          classicalTagCache.set(key, parsed);
        }
      }
    }
  } catch (err) {
    logDiag('library', 'hydrateClassicalTags IPC failed', err);
  }

  return result;
}

/**
 * Lists `.pdf` booklet files inside an album directory using `fb.file.list`.
 */
export async function listAlbumPdfBooklets(dirPath: string): Promise<string[]> {
  if (!dirPath || !dirPath.trim()) return [];
  try {
    const fb = await loadSdk();
    if (!fb.isAvailable()) return [];

    const cleanDir = stripFileSchemeToLocal(dirPath);
    if (!cleanDir) return [];

    const res = await fb.file.list(cleanDir, { pattern: '*.pdf' });
    if (!res.success) {
      logDiag(
        'library',
        'listAlbumPdfBooklets file.list failed',
        'error' in res ? res.error : 'Unknown error',
      );
      return [];
    }

    const rawFiles = Array.isArray(res.files) ? res.files : [];
    const seen = new Set<string>();
    const booklets: string[] = [];

    for (let i = 0; i < rawFiles.length; i++) {
      const entry = rawFiles[i];
      if (typeof entry !== 'string') continue;
      const trimmed = entry.trim();
      if (!trimmed || CONTROL_CHAR_RE.test(trimmed) || !PDF_EXT_RE.test(trimmed)) continue;

      const resolved = joinDirAndFile(cleanDir, trimmed);
      const norm = normalizeWindowsPath(resolved);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        booklets.push(resolved);
      }
    }

    booklets.sort((a, b) => BOOKLET_COLLATOR.compare(a, b));
    return booklets;
  } catch (err) {
    logDiag('library', 'listAlbumPdfBooklets IPC failed', err);
    return [];
  }
}

/**
 * Opens a local `.pdf` booklet file with the system default viewer via `fb.shell.openWith`.
 * Strictly rejects any non-`.pdf` file path (such as `.exe`, `.bat`, scripts, or URLs)
 * before issuing an IPC call.
 */
export async function openBookletPdf(filePath: string): Promise<boolean> {
  const safePath = sanitizeLocalPdfPath(filePath);
  if (!safePath) return false;

  try {
    const fb = await loadSdk();
    if (!fb.isAvailable()) return false;

    const res = await fb.shell.openWith(safePath);
    if (!res.success) {
      logDiag(
        'library',
        'openBookletPdf shell.openWith failed',
        'error' in res ? res.error : 'Unknown error',
      );
      return false;
    }
    return true;
  } catch (err) {
    logDiag('library', 'openBookletPdf IPC failed', err);
    return false;
  }
}

/**
 * Prompts the user to pick a local classical library folder via `fb.dialog.openFolder`.
 */
export async function pickClassicalFolder(
  opts?: PickClassicalFolderOptions,
): Promise<string | null> {
  try {
    const fb = await loadSdk();
    if (!fb.isAvailable()) return null;

    const res = await fb.dialog.openFolder(opts);
    if (!res.success || res.canceled) return null;
    const chosen = res.folderPath?.trim();
    return chosen ? chosen : null;
  } catch (err) {
    logDiag('settings', 'pickClassicalFolder IPC failed', err);
    return null;
  }
}

/**
 * Retrieves configured foobar2000 Media Library root folders via `fb.library.getRoots`.
 */
export async function getLibraryRoots(): Promise<LibraryRootInfo[]> {
  try {
    const fb = await loadSdk();
    if (!fb.isAvailable()) return [];

    const res = await fb.library.getRoots();
    if (!res.success || !res.enabled || !Array.isArray(res.roots)) {
      if (!res.success) {
        logDiag(
          'library',
          'getLibraryRoots library.getRoots failed',
          'error' in res ? res.error : 'Unknown error',
        );
      }
      return [];
    }
    return res.roots;
  } catch (err) {
    logDiag('library', 'getLibraryRoots IPC failed', err);
    return [];
  }
}

const METADATA_WRITE_TIMEOUT_MS = 15_000;
const METADATA_WRITE_MAX_TIMEOUT_MS = 60_000;

function normalizeMetadataPath(rawPath: string): string {
  return rawPath
    .trim()
    .replace(/^file:\/\/+/i, '')
    .replace(/\//g, '\\')
    .replace(/\|subsong:\d+$/i, '')
    .toLowerCase();
}

function extractSubsongFromPath(rawPath: string): number {
  const m = rawPath.match(SUBSONG_SUFFIX_RE);
  return m ? parseInt(m[1], 10) : 0;
}

function makeMetadataEventKey(rawPath: string, subsong?: number): string {
  const norm = normalizeMetadataPath(rawPath);
  const resolvedSubsong =
    typeof subsong === 'number' && Number.isFinite(subsong) && subsong >= 0
      ? Math.trunc(subsong)
      : extractSubsongFromPath(rawPath);
  return `${norm}|subsong:${resolvedSubsong}`;
}

function formatWriteCompleteFailure(ev: MetadataWriteCompletePayload): string {
  if (ev.status === 'aborted') return 'Metadata write aborted';
  return `Metadata write failed (${ev.status || 'error'}, code ${ev.code})`;
}

interface PendingBatchEntry {
  targetKey: string;
  path: string;
  normPath: string;
  settled: boolean;
}

/**
 * Writes the canonical `WORK` tag (and optional `COMPOSER` / `MOVEMENTNAME` tags)
 * to a batch of tracks via `fb.metadata.writeBatch` (falling back sequentially to
 * `writeTrackMetadata` if the host does not support batch writes), awaits the
 * host's asynchronous `metadata:writeComplete` outcomes before confirming success,
 * and invalidates the classical tag cache for tracks that succeeded on disk.
 */
export async function writeWorkTagBatch(
  tracks: readonly Pick<Track, 'path' | 'subsong'>[],
  workTitle: string,
  opts?: WriteWorkTagBatchOptions,
): Promise<WriteWorkTagBatchResult> {
  const cleanWork = workTitle.trim();
  if (!cleanWork) {
    return { ok: false, updatedCount: 0, error: 'Work title is required' };
  }
  const validTracks = tracks.filter((tr) =>
    Boolean(tr && typeof tr.path === 'string' && tr.path.trim()),
  );
  if (validTracks.length === 0) {
    return { ok: false, updatedCount: 0, error: 'At least one track must be selected' };
  }

  try {
    const fb = await loadSdk();
    if (!fb.isAvailable()) {
      return { ok: false, updatedCount: 0, error: 'Host unavailable' };
    }

    const cleanComposer = opts?.composer?.trim() || '';
    const movementNames = opts?.movementNames;

    const items: MetadataWriteBatchItem[] = [];
    const targetKeys: string[] = [];
    const itemSubsongs: number[] = [];

    for (let i = 0; i < validTracks.length; i++) {
      const tr = validTracks[i];
      const tags: Record<string, string> = { WORK: cleanWork };
      if (cleanComposer) {
        tags.COMPOSER = cleanComposer;
      }
      const movName = movementNames?.[i]?.trim();
      if (movName) {
        tags.MOVEMENTNAME = movName;
      }
      const subsong =
        typeof tr.subsong === 'number' && Number.isFinite(tr.subsong) && tr.subsong > 0
          ? Math.trunc(tr.subsong)
          : extractSubsongFromPath(tr.path);
      items.push(
        subsong > 0 ? { path: tr.path, tags, cueIndex: subsong } : { path: tr.path, tags },
      );
      targetKeys.push(trackKey({ path: tr.path, subsong }));
      itemSubsongs.push(subsong);
    }

    let shouldFallbackToSingle = typeof fb.metadata?.writeBatch !== 'function';

    if (!shouldFallbackToSingle) {
      const pendingByKey = new Map<string, PendingBatchEntry[]>();
      const allPending: PendingBatchEntry[] = [];

      for (let i = 0; i < items.length; i++) {
        const entry: PendingBatchEntry = {
          targetKey: targetKeys[i],
          path: items[i].path,
          normPath: normalizeMetadataPath(items[i].path),
          settled: false,
        };
        allPending.push(entry);
        const evKey = makeMetadataEventKey(items[i].path, itemSubsongs[i]);
        const bucket = pendingByKey.get(evKey);
        if (bucket) {
          bucket.push(entry);
        } else {
          pendingByKey.set(evKey, [entry]);
        }
      }

      let remaining = allPending.length;
      const succeededKeys: string[] = [];
      const succeededPaths: string[] = [];
      let firstFailureMsg = '';
      let resolveAllDone: (() => void) | null = null;

      // Subscribe BEFORE invoking fb.metadata.writeBatch so fast completions are never missed
      const unsub = fb.on('metadata:writeComplete', (ev) => {
        if (!ev || ev.operation !== 'write' || typeof ev.path !== 'string') return;
        const evKey = makeMetadataEventKey(ev.path, ev.subsong);
        const bucket = pendingByKey.get(evKey);
        if (!bucket) return;
        const match = bucket.find((entry) => !entry.settled);
        if (!match) return;

        match.settled = true;
        remaining = Math.max(0, remaining - 1);

        if (ev.success === true) {
          succeededKeys.push(match.targetKey);
          succeededPaths.push(match.path);
        } else if (!firstFailureMsg) {
          firstFailureMsg = formatWriteCompleteFailure(ev);
        }

        if (remaining === 0 && resolveAllDone) {
          const cb = resolveAllDone;
          resolveAllDone = null;
          cb();
        }
      });

      let timerId: ReturnType<typeof setTimeout> | null = null;
      const waitForPending = async (): Promise<boolean> => {
        if (remaining === 0) return false;
        const timeoutMs = Math.min(
          METADATA_WRITE_MAX_TIMEOUT_MS,
          Math.max(METADATA_WRITE_TIMEOUT_MS, items.length * 1000),
        );
        return await new Promise<boolean>((resolve) => {
          resolveAllDone = () => {
            if (timerId !== null) {
              clearTimeout(timerId);
              timerId = null;
            }
            resolve(false);
          };
          timerId = setTimeout(() => {
            resolveAllDone = null;
            timerId = null;
            resolve(true);
          }, timeoutMs);
        });
      };

      try {
        const res = await fb.metadata.writeBatch(items);

        if (!res.success) {
          const code = 'code' in res && typeof res.code === 'string' ? res.code : '';
          if (code === 'NOT_SUPPORTED' || code === 'METHOD_NOT_FOUND') {
            shouldFallbackToSingle = true;
          } else {
            const errMsg =
              'error' in res && typeof res.error === 'string' && res.error
                ? res.error
                : 'Failed to write WORK tags';

            // Handle partial dispatch envelope when some entries were dispatched despite errors
            const dispatchedCount =
              'successCount' in res &&
              typeof (res as { successCount?: unknown }).successCount === 'number'
                ? (res as { successCount: number }).successCount
                : 0;
            const batchErrors =
              'errors' in res && Array.isArray((res as { errors?: unknown }).errors)
                ? (res as { errors: Array<{ path?: string; error?: string }> }).errors
                : [];

            if (dispatchedCount > 0 && batchErrors.length > 0) {
              for (let i = 0; i < batchErrors.length; i++) {
                const errItem = batchErrors[i];
                const errNorm =
                  typeof errItem?.path === 'string' ? normalizeMetadataPath(errItem.path) : '';
                if (!errNorm) continue;
                const match = allPending.find((e) => !e.settled && e.normPath === errNorm);
                if (match) {
                  match.settled = true;
                  remaining = Math.max(0, remaining - 1);
                }
                if (!firstFailureMsg && typeof errItem?.error === 'string' && errItem.error) {
                  firstFailureMsg = errItem.error;
                }
              }
              if (remaining > 0) {
                await waitForPending();
              }
              if (succeededKeys.length > 0) {
                invalidateClassicalTagCache(succeededKeys);
                invalidateAlbumExtraMetaPaths(succeededPaths);
              }
              const partialMsg = firstFailureMsg || errMsg;
              logDiag(
                'library',
                'writeWorkTagBatch metadata.writeBatch partial failure',
                partialMsg,
              );
              return { ok: false, updatedCount: succeededKeys.length, error: partialMsg };
            }

            logDiag('library', 'writeWorkTagBatch metadata.writeBatch failed', errMsg);
            return { ok: false, updatedCount: 0, error: errMsg };
          }
        } else {
          if (typeof res.successCount === 'number' && res.successCount === 0) {
            return { ok: true, updatedCount: 0 };
          }

          const timedOut = await waitForPending();

          if (succeededKeys.length > 0) {
            invalidateClassicalTagCache(succeededKeys);
            invalidateAlbumExtraMetaPaths(succeededPaths);
          }

          if (timedOut) {
            const errMsg = 'Metadata write timed out awaiting metadata:writeComplete';
            logDiag(
              'library',
              'writeWorkTagBatch timed out awaiting metadata:writeComplete',
              errMsg,
            );
            return { ok: false, updatedCount: succeededKeys.length, error: errMsg };
          }

          if (succeededKeys.length === items.length && !firstFailureMsg) {
            return { ok: true, updatedCount: succeededKeys.length };
          }

          const errMsg =
            firstFailureMsg || `Updated ${succeededKeys.length} of ${items.length} tracks`;
          logDiag('library', 'writeWorkTagBatch metadata:writeComplete reported failure', errMsg);
          return { ok: false, updatedCount: succeededKeys.length, error: errMsg };
        }
      } finally {
        resolveAllDone = null;
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        unsub();
      }
    }

    // Sequential fallback reusing writeTrackMetadata (awaits metadata:writeComplete per track)
    let updatedCount = 0;
    const succeededKeys: string[] = [];
    let lastError = '';

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const tags = item.tags as Record<string, string>;
      const subsong = itemSubsongs[i];
      const res = await writeTrackMetadata(item.path, tags, subsong > 0 ? subsong : undefined);
      if (res.success) {
        updatedCount++;
        succeededKeys.push(targetKeys[i]);
      } else {
        lastError = res.error || 'Failed to write track metadata';
      }
    }

    if (succeededKeys.length > 0) {
      invalidateClassicalTagCache(succeededKeys);
    }

    if (updatedCount === items.length) {
      return { ok: true, updatedCount };
    }

    const errMsg = lastError || `Updated ${updatedCount} of ${items.length} tracks`;
    logDiag('library', 'writeWorkTagBatch sequential fallback reported errors', errMsg);
    return { ok: false, updatedCount, error: errMsg };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Failed to write WORK tags';
    logDiag('library', 'writeWorkTagBatch IPC failed', err);
    return { ok: false, updatedCount: 0, error: errMsg };
  }
}
