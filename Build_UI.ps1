<#
.SYNOPSIS
  Compiles the Atelier React/TypeScript UI (./ui-src).
  Deploys automatically into ./foobar2000-portable/profile/webview-ui/atelier when present,
  or outputs to ./ui-src/dist for standalone/GitHub builds.
.EXAMPLE
  .\Build_UI.ps1
  .\Build_UI.ps1 -Install
  .\Build_UI.ps1 -DistOnly
  .\Build_UI.ps1 -PackageZip
  .\Build_UI.ps1 -OutDir "$env:APPDATA\foobar2000-v2\webview-ui\atelier"
#>
[CmdletBinding()]
param(
    [switch]$Install,
    [switch]$DistOnly,
    [switch]$PackageZip,
    [string]$OutDir = '',
    [string]$ThemeName = 'atelier'
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$UiSrcDir = Join-Path $RootDir 'ui-src'
$PortableProfile = Join-Path $RootDir 'foobar2000-portable\profile'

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

Assert-ValidThemeName -Name $ThemeName

$ResolvedRootDir = [System.IO.Path]::GetFullPath($RootDir).TrimEnd('\', '/')
$ResolvedUiSrcDir = [System.IO.Path]::GetFullPath($UiSrcDir).TrimEnd('\', '/')

if ($DistOnly) {
    $ResolvedOutDir = [System.IO.Path]::GetFullPath((Join-Path $UiSrcDir 'dist'))
} elseif ($OutDir) {
    $psOutDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
    $ResolvedOutDir = [System.IO.Path]::GetFullPath($psOutDir)

    $pathRoot = [System.IO.Path]::GetPathRoot($ResolvedOutDir)
    $trimmedOut = $ResolvedOutDir.TrimEnd('\', '/')
    if (
        [string]::IsNullOrWhiteSpace($pathRoot) -or
        $trimmedOut.Equals($pathRoot.TrimEnd('\', '/'), [System.StringComparison]::OrdinalIgnoreCase)
    ) {
        throw "Refusing to use filesystem root as -OutDir: $ResolvedOutDir"
    }
    if (
        $trimmedOut.Equals($ResolvedRootDir, [System.StringComparison]::OrdinalIgnoreCase) -or
        $trimmedOut.Equals($ResolvedUiSrcDir, [System.StringComparison]::OrdinalIgnoreCase)
    ) {
        throw "Refusing to use repository root or ui-src directory as -OutDir: $ResolvedOutDir"
    }
} elseif ($PackageZip) {
    $ResolvedOutDir = [System.IO.Path]::GetFullPath((Join-Path $UiSrcDir 'dist'))
} elseif (Test-Path -LiteralPath $PortableProfile -PathType Container) {
    $WebViewRoot = [System.IO.Path]::GetFullPath((Join-Path $PortableProfile 'webview-ui'))
    $ResolvedOutDir = [System.IO.Path]::GetFullPath((Join-Path $WebViewRoot $ThemeName))
    $WebViewPrefix = $WebViewRoot.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
    if (
        -not $ResolvedOutDir.StartsWith($WebViewPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
        $ResolvedOutDir.Equals($WebViewRoot, [System.StringComparison]::OrdinalIgnoreCase)
    ) {
        throw "Refusing to build outside webview-ui directory: $ResolvedOutDir"
    }
} else {
    $ResolvedOutDir = [System.IO.Path]::GetFullPath((Join-Path $UiSrcDir 'dist'))
}

Write-Host '=== Atelier UI Build ===' -ForegroundColor Cyan

if ($Install -or -not (Test-Path -LiteralPath (Join-Path $UiSrcDir 'node_modules') -PathType Container)) {
    Write-Host '[1/2] Installing dependencies in ui-src...' -ForegroundColor Yellow
    if (Test-Path -LiteralPath (Join-Path $UiSrcDir 'package-lock.json') -PathType Leaf) {
        npm --prefix $UiSrcDir ci
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE." }
    } else {
        npm --prefix $UiSrcDir install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE." }
    }
}

Write-Host '[2/2] Running TypeScript check and Vite production build...' -ForegroundColor Yellow

$ParentDir = Split-Path -Parent $ResolvedOutDir
$LeafName = Split-Path -Leaf $ResolvedOutDir
New-Item -ItemType Directory -Force -Path $ParentDir | Out-Null

$RunId = [System.Guid]::NewGuid().ToString('N').Substring(0, 8)
$StagingDir = Join-Path $ParentDir ".$LeafName.staging-$RunId"
$BackupDir = Join-Path $ParentDir ".$LeafName.backup-$RunId"
New-Item -ItemType Directory -Force -Path $StagingDir | Out-Null

$prevOutDir = $env:ATELIER_OUT_DIR
$prevStagingDir = $env:ATELIER_STAGING_DIR
$env:ATELIER_OUT_DIR = $StagingDir
$env:ATELIER_STAGING_DIR = '1'
try {
    try {
        npm --prefix $UiSrcDir run build
        if ($LASTEXITCODE -ne 0) { throw "UI build failed with exit code $LASTEXITCODE." }
    } finally {
        if ($null -eq $prevOutDir) {
            Remove-Item Env:ATELIER_OUT_DIR -ErrorAction SilentlyContinue
        } else {
            $env:ATELIER_OUT_DIR = $prevOutDir
        }
        if ($null -eq $prevStagingDir) {
            Remove-Item Env:ATELIER_STAGING_DIR -ErrorAction SilentlyContinue
        } else {
            $env:ATELIER_STAGING_DIR = $prevStagingDir
        }
    }

    $IndexHtml = Join-Path $StagingDir 'index.html'
    $AssetsDir = Join-Path $StagingDir 'assets'
    $FirstAsset = Get-ChildItem -LiteralPath $AssetsDir -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if (
        -not (Test-Path -LiteralPath $IndexHtml -PathType Leaf) -or
        -not (Test-Path -LiteralPath $AssetsDir -PathType Container) -or
        -not $FirstAsset
    ) {
        throw "Built output validation failed in staging directory: $StagingDir (expected index.html and non-empty assets/)."
    }

    $HadExisting = Test-Path -LiteralPath $ResolvedOutDir
    $MovedToBackup = $false
    $MovedStagingIn = $false
    try {
        if ($HadExisting) {
            Move-Item -LiteralPath $ResolvedOutDir -Destination $BackupDir -Force
            $MovedToBackup = $true
        }
        Move-Item -LiteralPath $StagingDir -Destination $ResolvedOutDir -Force
        $MovedStagingIn = $true
    } catch {
        if (
            -not $MovedStagingIn -and
            $MovedToBackup -and
            (Test-Path -LiteralPath $BackupDir) -and
            -not (Test-Path -LiteralPath $ResolvedOutDir)
        ) {
            try {
                Move-Item -LiteralPath $BackupDir -Destination $ResolvedOutDir -Force
            } catch {
                Write-Warning "Rollback failed; previous build preserved at: $BackupDir"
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

$PackagedZipPath = $null
if ($PackageZip) {
    $PackageJsonPath = Join-Path $UiSrcDir 'package.json'
    if (-not (Test-Path -LiteralPath $PackageJsonPath -PathType Leaf)) {
        throw "Cannot package theme zip: missing $PackageJsonPath"
    }
    $PackageMeta = Get-Content -LiteralPath $PackageJsonPath -Raw | ConvertFrom-Json
    $Version = [string]$PackageMeta.version
    if ([string]::IsNullOrWhiteSpace($Version) -or $Version -notmatch '^[0-9A-Za-z._-]+$') {
        throw "Invalid version '$Version' in $PackageJsonPath"
    }

    $LicensePath = Join-Path $RootDir 'LICENSE'
    $ThirdPartyLicensesPath = Join-Path $RootDir 'THIRD_PARTY_LICENSES.txt'
    if (-not (Test-Path -LiteralPath $LicensePath -PathType Leaf)) {
        throw "Cannot package theme zip: missing $LicensePath"
    }
    if (-not (Test-Path -LiteralPath $ThirdPartyLicensesPath -PathType Leaf)) {
        throw "Cannot package theme zip: missing $ThirdPartyLicensesPath"
    }

    $ReleaseDir = Join-Path $RootDir 'dist-release'
    New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null

    $PackagedZipPath = Join-Path $ReleaseDir ("atelier-v$Version-theme.zip")
    $ZipStageDir = Join-Path $ReleaseDir (".zip-stage-$RunId")
    New-Item -ItemType Directory -Force -Path $ZipStageDir | Out-Null
    try {
        Copy-Item -LiteralPath (Join-Path $ResolvedOutDir 'index.html') -Destination (Join-Path $ZipStageDir 'index.html') -Force
        Copy-Item -LiteralPath (Join-Path $ResolvedOutDir 'assets') -Destination (Join-Path $ZipStageDir 'assets') -Recurse -Force
        Copy-Item -LiteralPath $LicensePath -Destination (Join-Path $ZipStageDir 'LICENSE') -Force
        Copy-Item -LiteralPath $ThirdPartyLicensesPath -Destination (Join-Path $ZipStageDir 'THIRD_PARTY_LICENSES.txt') -Force

        if (Test-Path -LiteralPath $PackagedZipPath) {
            Remove-Item -LiteralPath $PackagedZipPath -Force
        }
        $prevProgress = $ProgressPreference
        $ProgressPreference = 'SilentlyContinue'
        try {
            Compress-Archive -Path @(
                (Join-Path $ZipStageDir 'index.html'),
                (Join-Path $ZipStageDir 'assets'),
                (Join-Path $ZipStageDir 'LICENSE'),
                (Join-Path $ZipStageDir 'THIRD_PARTY_LICENSES.txt')
            ) -DestinationPath $PackagedZipPath -CompressionLevel Optimal -Force
        } finally {
            $ProgressPreference = $prevProgress
        }
    } finally {
        if (Test-Path -LiteralPath $ZipStageDir) {
            Remove-Item -LiteralPath $ZipStageDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    if (-not (Test-Path -LiteralPath $PackagedZipPath -PathType Leaf)) {
        throw "Failed to create theme zip archive at: $PackagedZipPath"
    }
}

Write-Host ''
Write-Host 'Atelier UI built successfully:' -ForegroundColor Green
Write-Host "  $ResolvedOutDir"
if ($PackagedZipPath) {
    Write-Host 'Pure theme zip packaged at:' -ForegroundColor Green
    Write-Host "  $PackagedZipPath"
}
if ($ResolvedOutDir -like '*webview-ui*') {
    Write-Host 'Tip: If foobar2000 is already running, press F5 to reload.' -ForegroundColor DarkGray
} else {
    Write-Host 'Tip: Run .\Install.cmd or .\Install.ps1 to install Atelier into your foobar2000 profile.' -ForegroundColor DarkGray
}
