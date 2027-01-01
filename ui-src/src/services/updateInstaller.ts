import fb from 'foo-webview-sdk';
import { logDiag } from '@/services/diagLog';
import {
  extractDigestSha256,
  isTrustedReleaseUrl,
  type AppReleaseInfo,
} from '@/services/updateChecker';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const THEME_SLOT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const RESERVED_WINDOWS_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const WINDOWS_ABS_PATH_RE = /^[a-zA-Z]:\\/;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
const WINDOWS_DRIVE_ROOT_RE = /^[a-zA-Z]:\\*$/;
const LOCAL_TEMPLATE_SOURCES = new Set(['panelTemplate', 'activeTemplate', 'defaultTemplate']);

export type UpdateInstallMode = 'native' | 'assisted';
export type NativeInstallStage = 'downloading' | 'verifying' | 'installing';

export interface UpdateCapabilities {
  mode: UpdateInstallMode;
  canInstallNatively: boolean;
  canOpenThemeFolder: boolean;
  themeDirectory: string | null;
  themeSlot: string;
  source: string;
}

export interface BuildPowerShellCommandOptions {
  themeSlot?: string;
  expectedSha256?: string | null;
  targetDirectory?: string | null;
}

export interface NativeInstallOptions {
  themeDirectory?: string;
  reload?: () => void;
  onProgress?: (stage: NativeInstallStage) => void;
}

export interface NativeInstallResult {
  ok: boolean;
  reloaded: boolean;
  backupDirectory?: string;
  error?: string;
}

export function isValidSha256(hash: string | null | undefined): hash is string {
  return typeof hash === 'string' && SHA256_HEX_RE.test(hash.trim());
}

export function isValidThemeSlot(slot: string): boolean {
  if (typeof slot !== 'string') return false;
  if (!THEME_SLOT_RE.test(slot) || slot.includes('..') || slot.endsWith('.')) {
    return false;
  }
  const baseName = slot.split('.')[0] ?? '';
  return !RESERVED_WINDOWS_NAME_RE.test(baseName);
}

export function sanitizeThemeSlot(slot: string | null | undefined): string {
  if (typeof slot !== 'string') return 'atelier';
  const trimmed = slot.trim();
  return isValidThemeSlot(trimmed) ? trimmed : 'atelier';
}

function normalizeWindowsDir(dir: string): string {
  return dir.trim().replace(/\//g, '\\').replace(/\\+$/, '');
}

export function isSafeThemeDirectory(
  dir: string | null | undefined,
  templatesDir?: string | null,
): dir is string {
  if (typeof dir !== 'string') return false;
  const trimmed = dir.trim();
  if (!trimmed || hasControlChar(trimmed)) return false;

  const normalized = normalizeWindowsDir(trimmed);
  if (!WINDOWS_ABS_PATH_RE.test(normalized) || WINDOWS_DRIVE_ROOT_RE.test(normalized)) {
    return false;
  }

  const segments = normalized.split('\\').slice(1);
  if (segments.length === 0 || segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return false;
  }

  if (templatesDir && templatesDir.trim()) {
    const normTemplates = normalizeWindowsDir(templatesDir);
    if (!WINDOWS_ABS_PATH_RE.test(normTemplates)) return false;
    const prefix = `${normTemplates.toLowerCase()}\\`;
    if (!normalized.toLowerCase().startsWith(prefix)) {
      return false;
    }
  }

  return true;
}

function escapePowerShellSingleQuoted(value: string): string {
  if (hasControlChar(value)) {
    throw new Error('Unsafe control character detected in PowerShell parameter');
  }
  return `'${value.replace(/'/g, "''")}'`;
}

function encodePowerShellCommand(script: string): string {
  const bytes = new Uint8Array(script.length * 2);
  for (let i = 0; i < script.length; i++) {
    const code = script.charCodeAt(i);
    bytes[i * 2] = code & 0xff;
    bytes[i * 2 + 1] = (code >>> 8) & 0xff;
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function getParentDirectory(winDir: string): string | null {
  const normalized = normalizeWindowsDir(winDir);
  const idx = normalized.lastIndexOf('\\');
  if (idx <= 2) return null;
  return normalized.slice(0, idx);
}

function getLeafName(winDir: string): string {
  const normalized = normalizeWindowsDir(winDir);
  const idx = normalized.lastIndexOf('\\');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function createNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
}

export async function detectUpdateCapabilities(): Promise<UpdateCapabilities> {
  const fallback: UpdateCapabilities = {
    mode: 'assisted',
    canInstallNatively: false,
    canOpenThemeFolder: false,
    themeDirectory: null,
    themeSlot: 'atelier',
    source: 'standalone',
  };

  if (!fb.isAvailable()) {
    return fallback;
  }

  const hasExplorer = typeof fb.shell?.showInExplorer === 'function';
  const hasDownload = typeof fb.http?.download === 'function';
  const hasSpawn = typeof fb.shell?.spawn === 'function';

  if (typeof fb.webview?.getSource === 'function') {
    try {
      const src = await fb.webview.getSource();
      if (src.success) {
        const slot = sanitizeThemeSlot(src.templateName || src.activeTemplateName);
        const isLocalTemplate = LOCAL_TEMPLATE_SOURCES.has(src.source);

        if (src.directory && isSafeThemeDirectory(src.directory, src.templatesDirectory)) {
          const normalizedDir = normalizeWindowsDir(src.directory);
          const canInstallNatively = isLocalTemplate && hasDownload && hasSpawn;
          return {
            mode: canInstallNatively ? 'native' : 'assisted',
            canInstallNatively,
            canOpenThemeFolder: hasExplorer,
            themeDirectory: normalizedDir,
            themeSlot: slot,
            source: src.source,
          };
        }

        if (src.templatesDirectory && isSafeThemeDirectory(src.templatesDirectory)) {
          const candidateDir = `${normalizeWindowsDir(src.templatesDirectory)}\\${slot}`;
          return {
            mode: 'assisted',
            canInstallNatively: false,
            canOpenThemeFolder: hasExplorer,
            themeDirectory: candidateDir,
            themeSlot: slot,
            source: src.source,
          };
        }
      }
    } catch (err) {
      logDiag('settings', 'webview.getSource probe failed during update capability check', err);
    }
  }

  if (typeof fb.misc?.getProfilePath === 'function') {
    try {
      const profileRes = await fb.misc.getProfilePath();
      if (profileRes.success && profileRes.path && isSafeThemeDirectory(profileRes.path)) {
        const themeDir = `${normalizeWindowsDir(profileRes.path)}\\webview-ui\\atelier`;
        return {
          mode: 'assisted',
          canInstallNatively: false,
          canOpenThemeFolder: hasExplorer,
          themeDirectory: themeDir,
          themeSlot: 'atelier',
          source: 'profile',
        };
      }
    } catch (err) {
      logDiag('settings', 'misc.getProfilePath probe failed during update capability check', err);
    }
  }

  return {
    ...fallback,
    source: 'host-restricted',
  };
}

export async function openTrustedUrl(url: string): Promise<boolean> {
  if (!isTrustedReleaseUrl(url)) {
    logDiag('settings', 'Blocked attempt to open untrusted release URL', url);
    return false;
  }

  if (fb.isAvailable() && typeof fb.shell?.openExternal === 'function') {
    try {
      const res = await fb.shell.openExternal(url);
      if (res.success) return true;
    } catch (err) {
      logDiag('settings', 'shell.openExternal failed; falling back to window.open', err);
    }
  }

  try {
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    return opened !== null;
  } catch (err) {
    logDiag('settings', 'window.open failed for release URL', err);
    return false;
  }
}

export async function openThemeFolder(themeDirectory?: string | null): Promise<boolean> {
  if (!fb.isAvailable() || typeof fb.shell?.showInExplorer !== 'function') {
    return false;
  }

  let resolvedDir = themeDirectory ?? null;
  if (!resolvedDir) {
    const caps = await detectUpdateCapabilities();
    resolvedDir = caps.themeDirectory;
  }

  if (!resolvedDir || !isSafeThemeDirectory(resolvedDir)) {
    return false;
  }

  try {
    const res = await fb.shell.showInExplorer(normalizeWindowsDir(resolvedDir));
    return Boolean(res.success);
  } catch (err) {
    logDiag('settings', 'Failed to open theme folder in Explorer', err);
    return false;
  }
}

export function buildPowerShellUpdateCommand(
  release: AppReleaseInfo,
  themeSlotOrOptions?: string | BuildPowerShellCommandOptions,
): string {
  const options: BuildPowerShellCommandOptions =
    typeof themeSlotOrOptions === 'string'
      ? { themeSlot: themeSlotOrOptions }
      : (themeSlotOrOptions ?? {});

  const themeZip = release.themeZip;
  if (!themeZip || !isTrustedReleaseUrl(themeZip.downloadUrl)) {
    throw new Error('Release is missing a trusted theme zip download URL');
  }

  if (hasControlChar(themeZip.name) || /[\\/]/.test(themeZip.name)) {
    throw new Error('Invalid theme zip asset filename');
  }

  const checksumsUrl = release.checksumsFile?.downloadUrl ?? null;
  if (checksumsUrl !== null && !isTrustedReleaseUrl(checksumsUrl)) {
    throw new Error('Release checksums URL failed allowlist validation');
  }

  const rawExplicitHash =
    options.expectedSha256 !== undefined ? options.expectedSha256 : release.expectedSha256;
  if (
    rawExplicitHash !== undefined &&
    rawExplicitHash !== null &&
    rawExplicitHash !== '' &&
    !isValidSha256(rawExplicitHash)
  ) {
    throw new Error('Invalid SHA-256 checksum format');
  }

  const resolvedHash = isValidSha256(rawExplicitHash)
    ? rawExplicitHash.trim().toLowerCase()
    : extractDigestSha256(themeZip.digest);

  if (!resolvedHash && !checksumsUrl) {
    throw new Error('Cannot build verified update command without a SHA-256 checksum');
  }

  const slot = options.themeSlot !== undefined ? options.themeSlot.trim() : 'atelier';
  if (!isValidThemeSlot(slot)) {
    throw new Error('Invalid theme slot name');
  }

  const targetDirectory = options.targetDirectory ?? null;
  if (
    targetDirectory !== null &&
    targetDirectory !== '' &&
    !isSafeThemeDirectory(targetDirectory)
  ) {
    throw new Error('Unsafe target theme directory');
  }

  const psZipUrl = escapePowerShellSingleQuoted(themeZip.downloadUrl);
  const psZipName = escapePowerShellSingleQuoted(themeZip.name);
  const psSlot = escapePowerShellSingleQuoted(slot);
  const psExpectedHash = escapePowerShellSingleQuoted(resolvedHash ?? '');
  const psSumsUrl = escapePowerShellSingleQuoted(checksumsUrl ?? '');
  const psExplicitDest = escapePowerShellSingleQuoted(
    targetDirectory ? normalizeWindowsDir(targetDirectory) : '',
  );

  const hashResolutionStep = resolvedHash
    ? `$exp=${psExpectedHash}`
    : `$sums=Join-Path $env:TEMP ("atelier-sums-$id.txt"); Invoke-WebRequest -Uri ${psSumsUrl} -OutFile $sums -UseBasicParsing; $exp=$null; foreach($ln in Get-Content -LiteralPath $sums){ if($ln -match '^\\s*([0-9a-fA-F]{64})\\s+\\*?(.+)$'){ $n=($Matches[2].Trim() -replace '\\\\','/' -replace '^\\./',''); if($n -ieq ${psZipName} -or ($n -split '/')[-1] -ieq ${psZipName}){ $exp=$Matches[1].ToLowerInvariant(); break } } }; Remove-Item -LiteralPath $sums -Force -ErrorAction SilentlyContinue; if(-not $exp){ throw 'Expected SHA-256 entry not found in SHA256SUMS.txt' }`;

  const destResolutionStep = targetDirectory
    ? `$dest=${psExplicitDest}`
    : `$prof=if(Test-Path (Join-Path $env:APPDATA 'foobar2000-v2')){ Join-Path $env:APPDATA 'foobar2000-v2' } elseif(Test-Path (Join-Path $env:APPDATA 'foobar2000')){ Join-Path $env:APPDATA 'foobar2000' } else { Join-Path $env:APPDATA 'foobar2000-v2' }; $dest=Join-Path (Join-Path $prof 'webview-ui') ${psSlot}`;

  return [
    "$ErrorActionPreference='Stop'",
    '[Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12',
    "$id=[guid]::NewGuid().ToString('N').Substring(0,8)",
    '$zip=Join-Path $env:TEMP ("atelier-update-$id.zip")',
    `Invoke-WebRequest -Uri ${psZipUrl} -OutFile $zip -UseBasicParsing`,
    hashResolutionStep,
    '$act=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()',
    'if($act -ne $exp){ Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue; throw "SHA-256 mismatch: expected $exp, got $act" }',
    destResolutionStep,
    '$parent=Split-Path -Parent $dest; New-Item -ItemType Directory -Force -Path $parent | Out-Null',
    '$stage=Join-Path $parent (".atelier-stage-$id"); $bak="$dest.bak-$id"',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem; New-Item -ItemType Directory -Force -Path $stage | Out-Null',
    "$prefix=[IO.Path]::GetFullPath($stage).TrimEnd('\\','/')+[IO.Path]::DirectorySeparatorChar",
    "$arc=[IO.Compression.ZipFile]::OpenRead($zip); try{ foreach($e in $arc.Entries){ $rel=($e.FullName -replace '\\\\','/').TrimStart('/'); if([string]::IsNullOrWhiteSpace($rel) -or $rel.EndsWith('/') -or [string]::IsNullOrEmpty($e.Name)){ continue }; if($rel.Contains(':') -or ($rel -split '/') -contains '..'){ throw 'Unsafe archive path' }; $out=[IO.Path]::GetFullPath((Join-Path $stage ($rel -replace '/','\\'))); if(-not $out.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){ throw 'Archive path traversal blocked' }; New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null; [IO.Compression.ZipFileExtensions]::ExtractToFile($e,$out,$true) } } finally { $arc.Dispose() }",
    "if(-not (Test-Path -LiteralPath (Join-Path $stage 'index.html') -PathType Leaf) -or -not (Test-Path -LiteralPath (Join-Path $stage 'assets') -PathType Container)){ Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue; throw 'Invalid Atelier theme archive' }",
    '$moved=$false; try{ if(Test-Path -LiteralPath $dest){ Move-Item -LiteralPath $dest -Destination $bak -Force; $moved=$true }; Move-Item -LiteralPath $stage -Destination $dest -Force } catch { if($moved -and (Test-Path -LiteralPath $bak) -and -not (Test-Path -LiteralPath $dest)){ Move-Item -LiteralPath $bak -Destination $dest -Force }; throw } finally { Remove-Item -LiteralPath $zip,$stage -Recurse -Force -ErrorAction SilentlyContinue }',
    "Write-Host 'Atelier updated! Press F5 in foobar2000 to reload.' -ForegroundColor Green",
  ].join('; ');
}

function buildNativeInstallScript(
  zipPath: string,
  expectedSha256: string,
  themeDir: string,
  stagingDir: string,
  backupDir: string,
): string {
  const psZip = escapePowerShellSingleQuoted(zipPath);
  const psHash = escapePowerShellSingleQuoted(expectedSha256.toLowerCase());
  const psDest = escapePowerShellSingleQuoted(themeDir);
  const psStage = escapePowerShellSingleQuoted(stagingDir);
  const psBak = escapePowerShellSingleQuoted(backupDir);

  return [
    "$ErrorActionPreference = 'Stop'",
    `$zip = ${psZip}`,
    `$exp = ${psHash}`,
    `$dest = ${psDest}`,
    `$stage = ${psStage}`,
    `$bak = ${psBak}`,
    'try {',
    '  $act = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()',
    '  if ($act -ne $exp) { throw "SHA-256 verification failed" }',
    '  Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }',
    '  New-Item -ItemType Directory -Force -Path $stage | Out-Null',
    "  $prefix = [System.IO.Path]::GetFullPath($stage).TrimEnd('\\', '/') + [System.IO.Path]::DirectorySeparatorChar",
    '  $arc = [System.IO.Compression.ZipFile]::OpenRead($zip)',
    '  try {',
    '    foreach ($entry in $arc.Entries) {',
    "      $rel = ($entry.FullName -replace '\\\\', '/').TrimStart('/')",
    "      if ([string]::IsNullOrWhiteSpace($rel) -or $rel.EndsWith('/') -or [string]::IsNullOrEmpty($entry.Name)) { continue }",
    "      if ($rel.Contains(':') -or ($rel -split '/') -contains '..') { throw 'Unsafe archive path' }",
    "      $outFile = [System.IO.Path]::GetFullPath((Join-Path $stage ($rel -replace '/', '\\')))",
    '      if (-not $outFile.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { throw "Path traversal blocked" }',
    '      $outParent = Split-Path -Parent $outFile',
    '      if (-not (Test-Path -LiteralPath $outParent -PathType Container)) { New-Item -ItemType Directory -Force -Path $outParent | Out-Null }',
    '      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $outFile, $true)',
    '    }',
    '  } finally {',
    '    $arc.Dispose()',
    '  }',
    "  if (-not (Test-Path -LiteralPath (Join-Path $stage 'index.html') -PathType Leaf) -or -not (Test-Path -LiteralPath (Join-Path $stage 'assets') -PathType Container)) {",
    "    throw 'Archive is missing index.html or assets/'",
    '  }',
    '  $movedBackup = $false',
    '  try {',
    '    if (Test-Path -LiteralPath $bak) { Remove-Item -LiteralPath $bak -Recurse -Force }',
    '    if (Test-Path -LiteralPath $dest) { Move-Item -LiteralPath $dest -Destination $bak -Force; $movedBackup = $true }',
    '    Move-Item -LiteralPath $stage -Destination $dest -Force',
    '  } catch {',
    '    if ($movedBackup -and (Test-Path -LiteralPath $bak) -and -not (Test-Path -LiteralPath $dest)) {',
    '      Move-Item -LiteralPath $bak -Destination $dest -Force',
    '    }',
    '    throw',
    '  }',
    '} finally {',
    '  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue }',
    '  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }',
    '}',
  ].join('\n');
}

export async function installReleaseUpdate(
  release: AppReleaseInfo,
  expectedSha256: string | null,
  opts: NativeInstallOptions = {},
): Promise<NativeInstallResult> {
  if (!fb.isAvailable()) {
    return { ok: false, reloaded: false, error: 'foobar2000 host is not connected.' };
  }

  const themeZip = release.themeZip;
  if (!themeZip || !isTrustedReleaseUrl(themeZip.downloadUrl)) {
    return {
      ok: false,
      reloaded: false,
      error: 'Release does not contain a trusted theme archive.',
    };
  }

  const resolvedHash = isValidSha256(expectedSha256)
    ? expectedSha256.trim().toLowerCase()
    : isValidSha256(release.expectedSha256)
      ? release.expectedSha256.trim().toLowerCase()
      : extractDigestSha256(themeZip.digest);

  if (!resolvedHash) {
    return {
      ok: false,
      reloaded: false,
      error: 'SHA-256 checksum unavailable. Use manual download or PowerShell updater.',
    };
  }

  let themeDir = opts.themeDirectory ? normalizeWindowsDir(opts.themeDirectory) : null;
  if (!themeDir) {
    const caps = await detectUpdateCapabilities();
    if (!caps.canInstallNatively || !caps.themeDirectory) {
      return {
        ok: false,
        reloaded: false,
        error: 'Automatic installation is unavailable in this environment.',
      };
    }
    themeDir = caps.themeDirectory;
  }

  if (!isSafeThemeDirectory(themeDir)) {
    return { ok: false, reloaded: false, error: 'Resolved theme directory is unsafe.' };
  }

  const parentDir = getParentDirectory(themeDir);
  if (!parentDir) {
    return { ok: false, reloaded: false, error: 'Unable to determine theme parent directory.' };
  }

  const slotLeaf = getLeafName(themeDir);
  const nonce = createNonce();
  const tempZipPath = `${parentDir}\\.atelier-update-${nonce}.zip`;
  const stagingDir = `${parentDir}\\.${slotLeaf}.staging-${nonce}`;
  const backupDir = `${parentDir}\\${slotLeaf}.bak`;

  opts.onProgress?.('downloading');
  let downloadedPath = tempZipPath;
  try {
    const dlRes = await fb.http.download(themeZip.downloadUrl, tempZipPath, {
      timeout: 60_000,
      async: false,
    });
    if (!dlRes.success) {
      const msg =
        'error' in dlRes && dlRes.error ? dlRes.error : 'Failed to download theme archive';
      logDiag('settings', 'Native update download failed', msg);
      return { ok: false, reloaded: false, error: msg };
    }
    if (typeof dlRes.status === 'number' && (dlRes.status < 200 || dlRes.status >= 300)) {
      logDiag('settings', 'Native update download returned HTTP error', `HTTP ${dlRes.status}`);
      if (typeof fb.file?.delete === 'function') {
        void fb.file.delete(dlRes.path || tempZipPath, { moveToTrash: false }).catch(() => {});
      }
      return {
        ok: false,
        reloaded: false,
        error: `Download failed with HTTP ${dlRes.status}.`,
      };
    }
    if (dlRes.path && isSafeThemeDirectory(dlRes.path)) {
      downloadedPath = normalizeWindowsDir(dlRes.path);
    }
  } catch (err) {
    logDiag('settings', 'Native update download threw', err);
    return {
      ok: false,
      reloaded: false,
      error: err instanceof Error ? err.message : 'Download failed.',
    };
  }

  opts.onProgress?.('verifying');
  const script = buildNativeInstallScript(
    downloadedPath,
    resolvedHash,
    themeDir,
    stagingDir,
    backupDir,
  );
  const encoded = encodePowerShellCommand(script);

  opts.onProgress?.('installing');
  try {
    const spawnRes = await fb.shell.spawn('powershell.exe', {
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        encoded,
      ],
      hidden: true,
      waitForExitMs: 30_000,
    });

    if (!spawnRes.success || spawnRes.exited !== true || spawnRes.exitCode !== 0) {
      const errMsg =
        !spawnRes.success && 'error' in spawnRes && spawnRes.error
          ? spawnRes.error
          : 'Update verification or extraction failed. Previous version was preserved.';
      logDiag('settings', 'Native update installation script failed', errMsg);
      if (typeof fb.file?.delete === 'function') {
        void fb.file.delete(downloadedPath, { moveToTrash: false }).catch(() => {});
      }
      return { ok: false, reloaded: false, error: errMsg };
    }
  } catch (err) {
    logDiag('settings', 'Native update spawn threw', err);
    if (typeof fb.file?.delete === 'function') {
      void fb.file.delete(downloadedPath, { moveToTrash: false }).catch(() => {});
    }
    return {
      ok: false,
      reloaded: false,
      error: err instanceof Error ? err.message : 'Update installation failed.',
    };
  }

  const reloadFn = opts.reload ?? (() => window.location.reload());
  reloadFn();
  return {
    ok: true,
    reloaded: true,
    backupDirectory: backupDir,
  };
}
