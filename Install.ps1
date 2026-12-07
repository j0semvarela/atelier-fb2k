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

if ($ThemeName -notmatch '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$' -or $ThemeName -match '\.\.') {
    throw "Invalid -ThemeName '$ThemeName'. Use 1-64 alphanumeric, dot, dash, or underscore characters (no path separators or '..')."
}

function Resolve-FoobarProfileDir {
    param([string]$InputPath)

    if ($InputPath) {
        $full = [System.IO.Path]::GetFullPath($InputPath)
        if (-not (Test-Path $full)) {
            throw "Target path does not exist: $full"
        }
        # Accept foobar2000 root (contains 'profile'), profile dir directly, or webview-ui dir
        if (Test-Path (Join-Path $full 'profile')) {
            return (Join-Path $full 'profile')
        }
        return $full
    }

    $candidates = @(
        (Join-Path $RootDir 'foobar2000-portable\profile'),
        (Join-Path $env:APPDATA 'foobar2000-v2'),
        (Join-Path $env:APPDATA 'foobar2000')
    )

    foreach ($c in $candidates) {
        if ($c -and (Test-Path $c)) {
            return $c
        }
    }

    throw @"
Could not auto-detect a foobar2000 profile folder.
Please pass your foobar2000 folder explicitly, for example:
  .\Install.ps1 -TargetDir "C:\Path\To\foobar2000"
"@
}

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
if (
    -not $ResolvedDestDir.StartsWith(($ResolvedWebViewRoot.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar), [System.StringComparison]::OrdinalIgnoreCase) -or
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

$ShouldBuildFromSource = (-not $UsePrebuilt) -and (Test-Path (Join-Path $UiSrcDir 'package.json'))

if ($ShouldBuildFromSource) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        throw 'Node.js / npm is required to build from source. Install Node.js 20.19+ or download a prebuilt Atelier release .zip from GitHub Releases.'
    }
    if (-not (Test-Path $BuildScriptPath)) {
        throw "Build_UI.ps1 was not found at: $BuildScriptPath"
    }
    New-Item -ItemType Directory -Force -Path $ResolvedDestDir | Out-Null
    & $BuildScriptPath -OutDir $ResolvedDestDir
    if ($LASTEXITCODE -ne 0) {
        throw "Build_UI.ps1 failed with exit code $LASTEXITCODE."
    }
} else {
    $PrebuiltDir = $null
    foreach ($dir in $PrebuiltCandidates) {
        if ((Test-Path (Join-Path $dir 'index.html')) -and (Test-Path (Join-Path $dir 'assets'))) {
            $PrebuiltDir = $dir
            break
        }
    }
    if (-not $PrebuiltDir) {
        throw 'No prebuilt assets (index.html + assets/) or ui-src/ source folder found.'
    }

    Write-Host "Installing prebuilt files from: $PrebuiltDir" -ForegroundColor Yellow
    if (Test-Path $ResolvedDestDir) {
        Remove-Item -Recurse -Force $ResolvedDestDir
    }
    New-Item -ItemType Directory -Force -Path $ResolvedDestDir | Out-Null
    Copy-Item -Force (Join-Path $PrebuiltDir 'index.html') (Join-Path $ResolvedDestDir 'index.html')
    Copy-Item -Recurse -Force (Join-Path $PrebuiltDir 'assets') (Join-Path $ResolvedDestDir 'assets')
}

# Check whether foo_ui_webview2 component is installed
$WebViewInstalled = (Test-Path (Join-Path $ProfileRoot 'user-components-x64\foo_ui_webview2')) -or
                    (Test-Path (Join-Path $ProfileRoot 'user-components\foo_ui_webview2'))

Write-Host ''
Write-Host "Atelier installed successfully into:" -ForegroundColor Green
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
