<#
.SYNOPSIS
  Installs Atelier UI into your foobar2000 WebView2 themes directory in one command.
  Auto-detects standard (%APPDATA%\foobar2000-v2) and portable foobar2000 installations.
  Works from either a GitHub clone (builds via Node.js) or a prebuilt Release archive (no Node.js required).
.EXAMPLE
  .\Install.ps1
  .\Install.ps1 -TargetDir "D:\Portable\foobar2000"
  .\Install.ps1 -TargetDir "$env:APPDATA\foobar2000-v2"
#>
[CmdletBinding()]
param(
    [string]$TargetDir = '',
    [string]$ThemeName = 'atelier',
    [switch]$UsePrebuilt
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path

function Assert-ValidThemeName {
    param([string]$Name)

    if (
        [string]::IsNullOrWhiteSpace($Name) -or
        $Name -notmatch '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$' -or
        $Name -match '\.\.' -or
        $Name.EndsWith('.')
    ) {
        throw "Invalid -ThemeName '$Name'. Use 1-64 alphanumeric, dot, dash, or underscore characters (no path separators, '..', or trailing '.')."
    }

    $baseName = ($Name -split '\.')[0]
    if ($baseName -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$') {
        throw "Invalid -ThemeName '$Name'. Reserved Windows device names are not allowed."
    }
}

function Test-FoobarProfileDir {
    param([string]$DirPath)

    $knownProfileMarkers = @(
        'config.sqlite',
        'configuration',
        'user-components-x64',
        'user-components',
        'webview-ui',
        'library-v2.0',
        'playlists-v2.0',
        'playlists-v1.4',
        'index-data',
        'foobar2000.cfg',
        'theme.fth'
    )

    foreach ($marker in $knownProfileMarkers) {
        if (Test-Path -LiteralPath (Join-Path $DirPath $marker)) {
            return $true
        }
    }

    if ($env:APPDATA) {
        $normalized = $DirPath.TrimEnd('\', '/')
        $stdProfiles = @(
            (Join-Path $env:APPDATA 'foobar2000-v2').TrimEnd('\', '/'),
            (Join-Path $env:APPDATA 'foobar2000').TrimEnd('\', '/')
        )
        foreach ($sp in $stdProfiles) {
            if ($normalized.Equals($sp, [System.StringComparison]::OrdinalIgnoreCase)) {
                return $true
            }
        }
    }

    return $false
}

function Resolve-FoobarProfileDir {
    param([string]$InputPath)

    if ($InputPath) {
        $psPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($InputPath)
        $full = [System.IO.Path]::GetFullPath($psPath)
        if (-not (Test-Path -LiteralPath $full -PathType Container)) {
            throw "Target directory does not exist (or is not a directory): $full"
        }

        # Case 1: Direct webview-ui directory
        if ((Split-Path -Leaf $full) -ieq 'webview-ui') {
            return $full
        }

        # Case 2: Portable foobar2000 root (existing profile/ or virgin portable_mode_enabled)
        $profileChild = Join-Path $full 'profile'
        if (
            (Test-Path -LiteralPath $profileChild -PathType Container) -or
            (Test-Path -LiteralPath (Join-Path $full 'portable_mode_enabled'))
        ) {
            return $profileChild
        }

        # Reject standard (non-portable) foobar2000 program directory with clear guidance
        if (Test-Path -LiteralPath (Join-Path $full 'foobar2000.exe') -PathType Leaf) {
            throw @"
Target directory appears to be a standard (non-portable) foobar2000 program folder: $full
Standard foobar2000 installations store WebView2 themes in your user profile directory, not next to foobar2000.exe.
Re-run without -TargetDir for auto-detection, or pass your profile directory explicitly:
  .\Install.ps1 -TargetDir "$env:APPDATA\foobar2000-v2"
"@
        }

        # Case 3: Valid foobar2000 profile directory
        if (Test-FoobarProfileDir -DirPath $full) {
            return $full
        }

        # Reject unrelated or unrecognized directories
        throw @"
Target directory does not appear to be a valid foobar2000 portable folder, profile directory, or webview-ui folder: $full
Expected one of:
  - A portable foobar2000 folder containing 'portable_mode_enabled' or 'profile\'
  - A foobar2000 profile folder (e.g. "$env:APPDATA\foobar2000-v2" or "<portable>\profile")
  - A 'webview-ui' directory directly
"@
    }

    $portableRoot = Join-Path $RootDir 'foobar2000-portable'
    $portableProfile = Join-Path $portableRoot 'profile'
    if (
        (Test-Path -LiteralPath $portableProfile -PathType Container) -or
        (Test-Path -LiteralPath (Join-Path $portableRoot 'portable_mode_enabled'))
    ) {
        return $portableProfile
    }

    $candidates = @(
        (Join-Path $env:APPDATA 'foobar2000-v2'),
        (Join-Path $env:APPDATA 'foobar2000')
    )

    foreach ($c in $candidates) {
        if ($c -and (Test-Path -LiteralPath $c -PathType Container)) {
            return $c
        }
    }

    throw @"
Could not auto-detect a foobar2000 profile folder.
Please pass your foobar2000 folder explicitly, for example:
  .\Install.ps1 -TargetDir "C:\Path\To\foobar2000"
"@
}

function Assert-ValidBuiltBundle {
    param([string]$BundleDir)

    $indexFile = Join-Path $BundleDir 'index.html'
    $assetsDir = Join-Path $BundleDir 'assets'
    if (-not (Test-Path -LiteralPath $indexFile -PathType Leaf)) {
        throw "Installation validation failed: missing index.html in '$BundleDir'."
    }
    if (-not (Test-Path -LiteralPath $assetsDir -PathType Container)) {
        throw "Installation validation failed: missing assets/ directory in '$BundleDir'."
    }
    $firstAsset = Get-ChildItem -LiteralPath $assetsDir -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $firstAsset) {
        throw "Installation validation failed: assets/ directory is empty in '$BundleDir'."
    }
}

Assert-ValidThemeName -Name $ThemeName

Write-Host '=== Atelier for foobar2000 — Installer ===' -ForegroundColor Cyan

$ProfileDir = Resolve-FoobarProfileDir -InputPath $TargetDir
if ((Split-Path -Leaf $ProfileDir) -ieq 'webview-ui') {
    $WebViewRoot = $ProfileDir
    $DestDir = Join-Path $WebViewRoot $ThemeName
    $ProfileRoot = Split-Path -Parent $ProfileDir
} else {
    $WebViewRoot = Join-Path $ProfileDir 'webview-ui'
    $DestDir = Join-Path $WebViewRoot $ThemeName
    $ProfileRoot = $ProfileDir
}

$ResolvedWebViewRoot = [System.IO.Path]::GetFullPath($WebViewRoot)
$ResolvedDestDir = [System.IO.Path]::GetFullPath($DestDir)
$WebViewPrefix = $ResolvedWebViewRoot.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
if (
    -not $ResolvedDestDir.StartsWith($WebViewPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
    $ResolvedDestDir.Equals($ResolvedWebViewRoot, [System.StringComparison]::OrdinalIgnoreCase)
) {
    throw "Refusing to install outside webview-ui directory: $ResolvedDestDir"
}

Write-Host "Target theme folder: $ResolvedDestDir" -ForegroundColor Gray

$UiSrcDir = Join-Path $RootDir 'ui-src'
$BuildScriptPath = Join-Path $RootDir 'Build_UI.ps1'
$PrebuiltCandidates = @(
    (Join-Path $RootDir 'dist'),
    (Join-Path $UiSrcDir 'dist'),
    $RootDir
)

$ShouldBuildFromSource = (-not $UsePrebuilt) -and (Test-Path -LiteralPath (Join-Path $UiSrcDir 'package.json') -PathType Leaf)
$DestPrefix = $ResolvedDestDir.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar

if ($ShouldBuildFromSource) {
    $ResolvedUiSrcDir = [System.IO.Path]::GetFullPath($UiSrcDir)
    if (
        $ResolvedUiSrcDir.Equals($ResolvedDestDir, [System.StringComparison]::OrdinalIgnoreCase) -or
        $ResolvedUiSrcDir.StartsWith($DestPrefix, [System.StringComparison]::OrdinalIgnoreCase)
    ) {
        throw "Refusing to install: source directory '$ResolvedUiSrcDir' is identical to or inside destination '$ResolvedDestDir'."
    }
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        throw 'Node.js / npm is required to build from source. Install Node.js 20.19+ or download a prebuilt Atelier release .zip from GitHub Releases.'
    }
    if (-not (Test-Path -LiteralPath $BuildScriptPath -PathType Leaf)) {
        throw "Build_UI.ps1 was not found at: $BuildScriptPath"
    }
} else {
    $PrebuiltDir = $null
    foreach ($dir in $PrebuiltCandidates) {
        if (
            (Test-Path -LiteralPath (Join-Path $dir 'index.html') -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $dir 'assets') -PathType Container)
        ) {
            $PrebuiltDir = $dir
            break
        }
    }
    if (-not $PrebuiltDir) {
        throw 'No prebuilt assets (index.html + assets/) or ui-src/ source folder found.'
    }

    $ResolvedPrebuiltDir = [System.IO.Path]::GetFullPath($PrebuiltDir)
    if (
        $ResolvedPrebuiltDir.Equals($ResolvedDestDir, [System.StringComparison]::OrdinalIgnoreCase) -or
        $ResolvedPrebuiltDir.StartsWith($DestPrefix, [System.StringComparison]::OrdinalIgnoreCase)
    ) {
        throw "Refusing to install: prebuilt source '$ResolvedPrebuiltDir' is identical to or inside destination '$ResolvedDestDir'."
    }
}

New-Item -ItemType Directory -Force -Path $ResolvedWebViewRoot | Out-Null

$RunId = [System.Guid]::NewGuid().ToString('N').Substring(0, 8)
$StagingDir = Join-Path $ResolvedWebViewRoot ".$ThemeName.staging-$RunId"
$BackupDir = Join-Path $ResolvedWebViewRoot ".$ThemeName.backup-$RunId"

try {
    if ($ShouldBuildFromSource) {
        $global:LASTEXITCODE = 0
        & $BuildScriptPath -OutDir $StagingDir
        if ($LASTEXITCODE -ne 0) {
            throw "Build_UI.ps1 failed with exit code $LASTEXITCODE."
        }
    } else {
        Write-Host "Installing prebuilt files from: $ResolvedPrebuiltDir" -ForegroundColor Yellow
        New-Item -ItemType Directory -Force -Path $StagingDir | Out-Null
        Copy-Item -LiteralPath (Join-Path $ResolvedPrebuiltDir 'index.html') -Destination (Join-Path $StagingDir 'index.html') -Force
        Copy-Item -LiteralPath (Join-Path $ResolvedPrebuiltDir 'assets') -Destination (Join-Path $StagingDir 'assets') -Recurse -Force
    }

    Assert-ValidBuiltBundle -BundleDir $StagingDir

    $HadExisting = Test-Path -LiteralPath $ResolvedDestDir
    $MovedToBackup = $false
    $MovedStagingIn = $false

    try {
        if ($HadExisting) {
            Move-Item -LiteralPath $ResolvedDestDir -Destination $BackupDir -Force
            $MovedToBackup = $true
        }
        Move-Item -LiteralPath $StagingDir -Destination $ResolvedDestDir -Force
        $MovedStagingIn = $true
    } catch {
        if (
            -not $MovedStagingIn -and
            $MovedToBackup -and
            (Test-Path -LiteralPath $BackupDir) -and
            -not (Test-Path -LiteralPath $ResolvedDestDir)
        ) {
            try {
                Move-Item -LiteralPath $BackupDir -Destination $ResolvedDestDir -Force
            } catch {
                Write-Warning "Rollback failed; previous installation preserved at: $BackupDir"
            }
        }
        throw
    }

    if ($MovedToBackup -and (Test-Path -LiteralPath $BackupDir)) {
        Remove-Item -LiteralPath $BackupDir -Recurse -Force -ErrorAction SilentlyContinue
    }
} finally {
    if (Test-Path -LiteralPath $StagingDir) {
        Remove-Item -LiteralPath $StagingDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# Check whether foo_ui_webview2 component is installed
$WebViewInstalled = (Test-Path -LiteralPath (Join-Path $ProfileRoot 'user-components-x64\foo_ui_webview2')) -or
                    (Test-Path -LiteralPath (Join-Path $ProfileRoot 'user-components\foo_ui_webview2'))

Write-Host ''
Write-Host 'Atelier installed successfully into:' -ForegroundColor Green
Write-Host "  $ResolvedDestDir"
Write-Host ''

if (-not $WebViewInstalled) {
    Write-Host 'Note: foo_ui_webview2 was not detected in this profile.' -ForegroundColor Yellow
    Write-Host 'Download the latest release from: https://github.com/NereaFantasia/foo_ui_webview2/releases' -ForegroundColor Yellow
    Write-Host 'Install it via foobar2000 -> Preferences -> Components -> Install...' -ForegroundColor Yellow
    Write-Host ''
}

Write-Host 'Next steps in foobar2000:' -ForegroundColor Cyan
Write-Host '  1. Open Preferences -> Display -> User Interface Module -> WebView2 UI'
Write-Host "  2. In Preferences -> Display -> WebView2 UI, select theme folder: $ThemeName"
Write-Host '  3. Restart foobar2000 (or press F5 if already active).'
