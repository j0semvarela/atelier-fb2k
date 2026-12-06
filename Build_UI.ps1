<#
.SYNOPSIS
  Compiles the Atelier React/TypeScript UI (./ui-src).
  Deploys automatically into ./foobar2000-portable/profile/webview-ui/atelier when present,
  or outputs to ./ui-src/dist for standalone/GitHub builds.
.EXAMPLE
  .\Build_UI.ps1
  .\Build_UI.ps1 -Install
  .\Build_UI.ps1 -DistOnly
  .\Build_UI.ps1 -OutDir "$env:APPDATA\foobar2000-v2\webview-ui\atelier"
#>
[CmdletBinding()]
param(
    [switch]$Install,
    [switch]$DistOnly,
    [string]$OutDir = '',
    [string]$ThemeName = 'atelier'
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$UiSrcDir = Join-Path $RootDir 'ui-src'
$PortableProfile = Join-Path $RootDir 'foobar2000-portable\profile'

if ($DistOnly) {
    $ResolvedOutDir = Join-Path $UiSrcDir 'dist'
} elseif ($OutDir) {
    $ResolvedOutDir = $OutDir
} elseif (Test-Path $PortableProfile) {
    $ResolvedOutDir = Join-Path $PortableProfile "webview-ui\$ThemeName"
} else {
    $ResolvedOutDir = Join-Path $UiSrcDir 'dist'
}

Write-Host '=== Atelier UI Build ===' -ForegroundColor Cyan

if ($Install -or -not (Test-Path (Join-Path $UiSrcDir 'node_modules'))) {
    Write-Host '[1/2] Installing dependencies in ui-src...' -ForegroundColor Yellow
    npm --prefix $UiSrcDir install
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
}

Write-Host '[2/2] Running TypeScript check and Vite production build...' -ForegroundColor Yellow
$prevOutDir = $env:ATELIER_OUT_DIR
$env:ATELIER_OUT_DIR = $ResolvedOutDir
try {
    npm --prefix $UiSrcDir run build
    if ($LASTEXITCODE -ne 0) { throw 'UI build failed.' }
} finally {
    if ($null -eq $prevOutDir) {
        Remove-Item Env:ATELIER_OUT_DIR -ErrorAction SilentlyContinue
    } else {
        $env:ATELIER_OUT_DIR = $prevOutDir
    }
}

$IndexHtml = Join-Path $ResolvedOutDir 'index.html'
if (-not (Test-Path $IndexHtml)) {
    throw "Built index.html not found at: $IndexHtml"
}

Write-Host ''
Write-Host 'Atelier UI built successfully:' -ForegroundColor Green
Write-Host "  $ResolvedOutDir"
if ($ResolvedOutDir -like '*webview-ui*') {
    Write-Host 'Tip: If foobar2000 is already running, press F5 to reload.' -ForegroundColor DarkGray
} else {
    Write-Host 'Tip: Run .\Install.ps1 to install Atelier into your foobar2000 profile.' -ForegroundColor DarkGray
}
