import packageJson from '../../package.json';
import { logDiag } from '@/services/diagLog';
import { httpGetText, isHostAvailable } from '@/services/fbActions';
import { readJson, readStorage, writeJson, writeStorage } from '@/utils/storage';

export const UPDATE_REPO = 'j0semvarela/atelier-fb2k';
export const GITHUB_LATEST_RELEASE_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const GITHUB_RELEASES_PAGE_URL = `https://github.com/${UPDATE_REPO}/releases/latest`;
export const UPDATE_CACHE_KEY = 'atelier.updateCheck.v1';
export const AUTO_CHECK_UPDATES_KEY = 'atelier.autoCheckUpdates.v1';
export const DISMISSED_UPDATE_TAG_KEY = 'atelier.dismissedUpdateTag.v1';
export const UPDATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const UPDATE_REQUEST_TIMEOUT_MS = 10_000;
export const MAX_RELEASE_HIGHLIGHTS = 8;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const THEME_ZIP_PRIMARY_RE = /^atelier-v[\d.]+(?:-[\w.]+)?-theme\.zip$/i;
const TRUSTED_REPO_PATH_PREFIX = `/${UPDATE_REPO.toLowerCase()}/`;
const TRUSTED_ASSET_HOSTS = new Set([
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export interface ReleaseAssetInfo {
  name: string;
  downloadUrl: string;
  size: number;
  contentType?: string;
  digest?: string;
}

export interface AppReleaseInfo {
  tagName: string;
  version: string;
  name: string;
  htmlUrl: string;
  publishedAt: string;
  prerelease: boolean;
  highlights: string[];
  themeZip: ReleaseAssetInfo | null;
  installerZip: ReleaseAssetInfo | null;
  checksumsFile: ReleaseAssetInfo | null;
  expectedSha256?: string | null;
}

export interface UpdateCheckResult {
  status: 'up-to-date' | 'available' | 'error';
  currentVersion: string;
  release: AppReleaseInfo | null;
  expectedSha256: string | null;
  checkedAt: number;
  fromCache: boolean;
  errorMessage?: string;
}

export interface CheckForUpdatesOptions {
  force?: boolean;
  signal?: AbortSignal;
  currentVersion?: string;
  now?: number;
}

interface CachedUpdateEntry {
  checkedAt: number;
  currentVersion: string;
  release: AppReleaseInfo;
  expectedSha256: string | null;
}

interface GitHubAssetPayload {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
  content_type?: unknown;
  digest?: unknown;
}

interface GitHubReleasePayload {
  tag_name?: unknown;
  name?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  prerelease?: unknown;
  draft?: unknown;
  body?: unknown;
  assets?: unknown;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export const APP_VERSION: string =
  typeof packageJson.version === 'string' && packageJson.version.trim().length > 0
    ? packageJson.version.trim()
    : '0.0.0';

export function getCurrentAppVersion(): string {
  return APP_VERSION;
}

function normalizeVersionString(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = normalizeVersionString(raw);
  if (!cleaned) return null;

  const withoutBuild = cleaned.split('+', 1)[0];
  const dashIndex = withoutBuild.indexOf('-');
  const corePart = dashIndex >= 0 ? withoutBuild.slice(0, dashIndex) : withoutBuild;
  const prePart = dashIndex >= 0 ? withoutBuild.slice(dashIndex + 1) : '';

  const coreSegments = corePart.split('.');
  if (coreSegments.length === 0 || coreSegments.length > 3) return null;
  if (!coreSegments.every((seg) => /^\d+$/.test(seg))) return null;

  const major = Number.parseInt(coreSegments[0] ?? '0', 10);
  const minor = Number.parseInt(coreSegments[1] ?? '0', 10);
  const patch = Number.parseInt(coreSegments[2] ?? '0', 10);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }

  const prerelease = prePart
    ? prePart
        .split('.')
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
    : [];

  return { major, minor, patch, prerelease };
}

export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  const aHasPre = pa.prerelease.length > 0;
  const bHasPre = pb.prerelease.length > 0;
  if (!aHasPre && !bHasPre) return 0;
  if (aHasPre && !bHasPre) return -1;
  if (!aHasPre && bHasPre) return 1;

  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i++) {
    const idA = pa.prerelease[i];
    const idB = pb.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    if (idA === idB) continue;

    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) {
      const nA = Number.parseInt(idA, 10);
      const nB = Number.parseInt(idB, 10);
      if (nA !== nB) return nA < nB ? -1 : 1;
      continue;
    }
    if (numA && !numB) return -1;
    if (!numA && numB) return 1;
    return idA < idB ? -1 : 1;
  }

  return 0;
}

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return /\s/.test(value);
}

export function isTrustedReleaseUrl(url: string): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || hasControlOrWhitespace(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port !== '') return false;

  const host = parsed.hostname.toLowerCase();
  const rawLowerPath = parsed.pathname.toLowerCase();
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawLowerPath);
  } catch {
    return false;
  }

  if (decodedPath.includes('..') || decodedPath.includes('\\')) return false;

  if (host === 'github.com') {
    return (
      rawLowerPath.startsWith(TRUSTED_REPO_PATH_PREFIX) &&
      decodedPath.startsWith(TRUSTED_REPO_PATH_PREFIX)
    );
  }

  if (TRUSTED_ASSET_HOSTS.has(host)) {
    return parsed.pathname.length > 1;
  }

  return false;
}

function normalizeAssetFilename(raw: string): string {
  return raw.trim().replace(/^\*/, '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

function getAssetBasename(normalized: string): string {
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function parseSha256ForAsset(content: string, filename: string): string | null {
  if (typeof content !== 'string' || typeof filename !== 'string') return null;
  const targetNorm = normalizeAssetFilename(filename);
  const targetBase = getAssetBasename(targetNorm);
  if (!targetBase) return null;

  const lines = content.split(/\r?\n/);
  let basenameMatch: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (!match) continue;

    const hash = match[1].toLowerCase();
    if (!SHA256_HEX_RE.test(hash)) continue;

    const entryNorm = normalizeAssetFilename(match[2]);
    if (entryNorm === targetNorm) {
      return hash;
    }
    if (!basenameMatch && getAssetBasename(entryNorm) === targetBase) {
      basenameMatch = hash;
    }
  }

  return basenameMatch;
}

export function extractDigestSha256(digest: string | null | undefined): string | null {
  if (typeof digest !== 'string') return null;
  const match = digest.trim().match(/^sha256:([0-9a-fA-F]{64})$/i);
  return match ? match[1].toLowerCase() : null;
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s*/, '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseReleaseHighlights(body: string): string[] {
  if (typeof body !== 'string' || !body.trim()) return [];

  // Strip fenced code blocks and HTML comments/scripts/styles before line parsing
  const withoutBlocks = body
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/~~~[\s\S]*?~~~/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  const lines = withoutBlocks.split(/\r?\n/);
  const bulletItems: string[] = [];
  const proseItems: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^([-*_])\1{2,}$/.test(trimmed)) continue;
    if (trimmed.startsWith('|')) continue;
    if (/^[0-9a-f]{64}\s+/i.test(trimmed)) continue;
    if (/^#{1,6}\s+/.test(trimmed)) continue;

    const bulletMatch = trimmed.match(/^(?:[-*+]|\d+[.)])\s+(.+)$/);
    if (bulletMatch) {
      const cleaned = stripInlineMarkdown(bulletMatch[1]);
      if (cleaned.length >= 3) {
        bulletItems.push(cleaned);
      }
      continue;
    }

    const cleanedProse = stripInlineMarkdown(trimmed);
    if (cleanedProse.length >= 8 && !/^https?:\/\//i.test(cleanedProse)) {
      proseItems.push(cleanedProse);
    }
  }

  const source = bulletItems.length > 0 ? bulletItems : proseItems;
  const deduped: string[] = [];
  const seen = new Set<string>();

  for (const item of source) {
    const capped = item.length > 180 ? `${item.slice(0, 179).trimEnd()}…` : item;
    const key = capped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(capped);
    if (deduped.length >= MAX_RELEASE_HIGHLIGHTS) break;
  }

  return deduped;
}

function parseTrustedAssets(rawAssets: unknown): ReleaseAssetInfo[] {
  if (!Array.isArray(rawAssets)) return [];
  const parsed: ReleaseAssetInfo[] = [];

  for (const item of rawAssets) {
    if (!item || typeof item !== 'object') continue;
    const asset = item as GitHubAssetPayload;
    const name = typeof asset.name === 'string' ? asset.name.trim() : '';
    const downloadUrl =
      typeof asset.browser_download_url === 'string' ? asset.browser_download_url.trim() : '';
    if (!name || !downloadUrl || !isTrustedReleaseUrl(downloadUrl)) continue;

    const size =
      typeof asset.size === 'number' && Number.isFinite(asset.size) && asset.size >= 0
        ? asset.size
        : 0;
    const contentType =
      typeof asset.content_type === 'string' ? asset.content_type.trim() : undefined;
    const digest = typeof asset.digest === 'string' ? asset.digest.trim() : undefined;
    parsed.push({
      name,
      downloadUrl,
      size,
      ...(contentType ? { contentType } : {}),
      ...(digest ? { digest } : {}),
    });
  }

  return parsed;
}

export function resolveReleaseAssets(assets: readonly ReleaseAssetInfo[]): {
  themeZip: ReleaseAssetInfo | null;
  installerZip: ReleaseAssetInfo | null;
  checksumsFile: ReleaseAssetInfo | null;
} {
  const themeZip =
    assets.find((a) => THEME_ZIP_PRIMARY_RE.test(a.name)) ??
    assets.find((a) => /\.zip$/i.test(a.name) && /theme/i.test(a.name)) ??
    null;

  const installerZip = assets.find((a) => a.name.toLowerCase() === 'atelier-ui.zip') ?? null;
  const checksumsFile = assets.find((a) => a.name.toLowerCase() === 'sha256sums.txt') ?? null;

  return { themeZip, installerZip, checksumsFile };
}

function parseGitHubRelease(raw: unknown): AppReleaseInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const payload = raw as GitHubReleasePayload;

  if (payload.draft === true) return null;

  const tagName = typeof payload.tag_name === 'string' ? payload.tag_name.trim() : '';
  const version = normalizeVersionString(tagName);
  if (!tagName || !parseSemver(version)) return null;

  const htmlUrl = typeof payload.html_url === 'string' ? payload.html_url.trim() : '';
  if (!isTrustedReleaseUrl(htmlUrl)) return null;

  const name =
    typeof payload.name === 'string' && payload.name.trim().length > 0
      ? payload.name.trim()
      : `Atelier v${version}`;
  const publishedAt = typeof payload.published_at === 'string' ? payload.published_at.trim() : '';
  const prerelease = payload.prerelease === true;
  const body = typeof payload.body === 'string' ? payload.body : '';
  const highlights = parseReleaseHighlights(body);
  const assets = parseTrustedAssets(payload.assets);
  const { themeZip, installerZip, checksumsFile } = resolveReleaseAssets(assets);

  return {
    tagName,
    version,
    name,
    htmlUrl,
    publishedAt,
    prerelease,
    highlights,
    themeZip,
    installerZip,
    checksumsFile,
  };
}

interface HttpTextResponse {
  ok: boolean;
  status?: number;
  body?: string;
  aborted?: boolean;
  timedOut?: boolean;
  error?: string;
}

async function fetchTextResilient(
  url: string,
  timeoutMs = UPDATE_REQUEST_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<HttpTextResponse> {
  if (signal?.aborted) {
    return { ok: false, aborted: true, error: 'Request cancelled' };
  }

  if (isHostAvailable()) {
    const res = await httpGetText(url, timeoutMs);
    if (signal?.aborted) {
      return { ok: false, aborted: true, error: 'Request cancelled' };
    }
    if (res.success && typeof res.status === 'number' && typeof res.body === 'string') {
      return { ok: true, status: res.status, body: res.body };
    }
    const errText = res.error ?? 'Network error';
    return {
      ok: false,
      timedOut: /timeout/i.test(errText),
      error: errText,
    };
  }

  if (typeof fetch !== 'function') {
    return { ok: false, error: 'Network client unavailable' };
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timerId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });
    const body = await response.text();
    return { ok: true, status: response.status, body };
  } catch (err) {
    if (timedOut) {
      return { ok: false, timedOut: true, error: 'Request timed out' };
    }
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      return { ok: false, aborted: true, error: 'Request cancelled' };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network request failed',
    };
  } finally {
    clearTimeout(timerId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function describeHttpError(status: number): string {
  if (status === 403 || status === 429) {
    return 'GitHub API rate limit reached. Try again later.';
  }
  if (status === 404) {
    return 'No published releases found on GitHub.';
  }
  if (status >= 500) {
    return 'GitHub Releases is temporarily unavailable.';
  }
  return `Unable to check for updates (HTTP ${status}).`;
}

function isValidCachedEntry(raw: unknown): raw is CachedUpdateEntry {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<CachedUpdateEntry>;
  if (typeof candidate.checkedAt !== 'number' || !Number.isFinite(candidate.checkedAt)) {
    return false;
  }
  if (typeof candidate.currentVersion !== 'string' || !candidate.currentVersion.trim()) {
    return false;
  }
  if (!candidate.release || typeof candidate.release !== 'object') return false;
  if (
    typeof candidate.release.tagName !== 'string' ||
    typeof candidate.release.version !== 'string' ||
    !isTrustedReleaseUrl(candidate.release.htmlUrl)
  ) {
    return false;
  }
  if (
    candidate.expectedSha256 !== null &&
    candidate.expectedSha256 !== undefined &&
    (typeof candidate.expectedSha256 !== 'string' || !SHA256_HEX_RE.test(candidate.expectedSha256))
  ) {
    return false;
  }
  return true;
}

export function readCachedUpdateCheck(
  currentVersion = getCurrentAppVersion(),
  now = Date.now(),
): UpdateCheckResult | null {
  const cached = readJson<unknown>(UPDATE_CACHE_KEY, null);
  if (!isValidCachedEntry(cached)) return null;
  if (cached.currentVersion !== currentVersion) return null;
  if (now - cached.checkedAt >= UPDATE_CACHE_TTL_MS || now < cached.checkedAt) return null;

  const expectedSha256 = cached.expectedSha256 ?? null;
  const release: AppReleaseInfo = {
    ...cached.release,
    expectedSha256,
  };
  const status = compareSemver(release.version, currentVersion) > 0 ? 'available' : 'up-to-date';
  return {
    status,
    currentVersion,
    release,
    expectedSha256,
    checkedAt: cached.checkedAt,
    fromCache: true,
  };
}

export function clearUpdateCheckCache(): void {
  try {
    localStorage.removeItem(UPDATE_CACHE_KEY);
  } catch {
    // Ignore storage removal failures in restricted environments
  }
}

export function getAutoCheckUpdates(): boolean {
  const raw = readStorage(AUTO_CHECK_UPDATES_KEY);
  if (raw === null) return true;
  return raw !== 'false' && raw !== '0';
}

export function setAutoCheckUpdates(enabled: boolean): void {
  writeStorage(AUTO_CHECK_UPDATES_KEY, enabled ? 'true' : 'false');
}

export function getDismissedUpdateTag(): string | null {
  const raw = readStorage(DISMISSED_UPDATE_TAG_KEY);
  const trimmed = raw?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

export function setDismissedUpdateTag(tag: string | null): void {
  if (!tag || !tag.trim()) {
    try {
      localStorage.removeItem(DISMISSED_UPDATE_TAG_KEY);
    } catch {
      // Ignore storage removal failures
    }
    return;
  }
  writeStorage(DISMISSED_UPDATE_TAG_KEY, tag.trim());
}

export async function checkForUpdates(
  options: CheckForUpdatesOptions = {},
): Promise<UpdateCheckResult> {
  const currentVersion = options.currentVersion ?? getCurrentAppVersion();
  const now = options.now ?? Date.now();

  if (!options.force) {
    const cached = readCachedUpdateCheck(currentVersion, now);
    if (cached) return cached;
  }

  const response = await fetchTextResilient(
    GITHUB_LATEST_RELEASE_URL,
    UPDATE_REQUEST_TIMEOUT_MS,
    options.signal,
  );

  if (!response.ok) {
    const errorMessage = response.timedOut
      ? 'Update check timed out. Check your connection and try again.'
      : response.aborted
        ? 'Update check cancelled.'
        : 'Unable to reach GitHub. Check your internet connection.';
    if (!response.aborted) {
      logDiag('settings', 'Update check request failed', response.error);
    }
    return {
      status: 'error',
      currentVersion,
      release: null,
      expectedSha256: null,
      checkedAt: now,
      fromCache: false,
      errorMessage,
    };
  }

  const status = response.status ?? 0;
  if (status < 200 || status >= 300) {
    const errorMessage = describeHttpError(status);
    logDiag('settings', 'GitHub release check returned HTTP error', `HTTP ${status}`);
    return {
      status: 'error',
      currentVersion,
      release: null,
      expectedSha256: null,
      checkedAt: now,
      fromCache: false,
      errorMessage,
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(response.body ?? '');
  } catch (err) {
    logDiag('settings', 'Failed to parse GitHub release JSON', err);
    return {
      status: 'error',
      currentVersion,
      release: null,
      expectedSha256: null,
      checkedAt: now,
      fromCache: false,
      errorMessage: 'Received an invalid release response from GitHub.',
    };
  }

  const release = parseGitHubRelease(parsedJson);
  if (!release) {
    logDiag('settings', 'GitHub release payload missing required or trusted fields');
    return {
      status: 'error',
      currentVersion,
      release: null,
      expectedSha256: null,
      checkedAt: now,
      fromCache: false,
      errorMessage: 'Received an invalid release response from GitHub.',
    };
  }

  let expectedSha256: string | null = extractDigestSha256(release.themeZip?.digest);
  if (
    release.themeZip &&
    release.checksumsFile &&
    isTrustedReleaseUrl(release.checksumsFile.downloadUrl)
  ) {
    try {
      const sumsRes = await fetchTextResilient(
        release.checksumsFile.downloadUrl,
        UPDATE_REQUEST_TIMEOUT_MS,
        options.signal,
      );
      if (
        sumsRes.ok &&
        sumsRes.status &&
        sumsRes.status >= 200 &&
        sumsRes.status < 300 &&
        sumsRes.body
      ) {
        const parsedHash = parseSha256ForAsset(sumsRes.body, release.themeZip.name);
        if (parsedHash) {
          expectedSha256 = parsedHash;
        }
      }
    } catch (err) {
      logDiag('settings', 'Optional SHA256SUMS.txt fetch failed', err);
    }
  }

  const enrichedRelease: AppReleaseInfo = {
    ...release,
    expectedSha256,
  };

  const cacheEntry: CachedUpdateEntry = {
    checkedAt: now,
    currentVersion,
    release: enrichedRelease,
    expectedSha256,
  };
  writeJson(UPDATE_CACHE_KEY, cacheEntry);

  const updateStatus =
    compareSemver(enrichedRelease.version, currentVersion) > 0 ? 'available' : 'up-to-date';

  return {
    status: updateStatus,
    currentVersion,
    release: enrichedRelease,
    expectedSha256,
    checkedAt: now,
    fromCache: false,
  };
}
