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

function Invoke-NativeCommand {
    param(
        [Parameter(Mandatory = $true)][string]$Command,
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [Parameter(Mandatory = $true)][string]$Description
    )

    $prevNativeEap = $ErrorActionPreference
    $exitCode = 0
    try {
        $ErrorActionPreference = 'Continue'
        $global:LASTEXITCODE = 0
        $outputLines = @(& $Command @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
        foreach ($line in $outputLines) {
            if ($line -is [System.Management.Automation.ErrorRecord]) {
                Write-Host ([string]$line.Exception.Message)
            } else {
                Write-Host ([string]$line)
            }
        }
    } finally {
        $ErrorActionPreference = $prevNativeEap
    }

    if ($exitCode -ne 0) {
        throw "$Description failed with exit code $exitCode."
    }
}

function Remove-SafeDirectoryTree {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [string]$WarningLabel = '',
        [switch]$ThrowOnError
    )

    if ([string]::IsNullOrWhiteSpace($Path) -or (-not (Test-Path -LiteralPath $Path))) {
        return
    }

    $label = if ([string]::IsNullOrWhiteSpace($WarningLabel)) { $Path } else { $WarningLabel }
    $itemsToDelete = New-Object 'System.Collections.Generic.List[PSObject]'
    $stack = New-Object 'System.Collections.Generic.Stack[string]'

    try {
        $rootAttrs = [System.IO.File]::GetAttributes($Path)
        $rootIsDir = (($rootAttrs -band [System.IO.FileAttributes]::Directory) -ne 0)
        $rootIsReparse = (($rootAttrs -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)

        if (-not $rootIsDir) {
            [System.IO.File]::Delete($Path)
            return
        }
        if ($rootIsReparse) {
            # Unlink directory reparse point itself without traversing into its target
            [System.IO.Directory]::Delete($Path, $false)
            return
        }

        $stack.Push($Path)
        while ($stack.Count -gt 0) {
            $currentDir = $stack.Pop()
            $dirInfo = New-Object System.IO.DirectoryInfo($currentDir)
            if (($dirInfo.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
                $itemsToDelete.Add([PSCustomObject]@{ Path = $currentDir; IsDir = $true; IsReparse = $true })
                continue
            }

            $itemsToDelete.Add([PSCustomObject]@{ Path = $currentDir; IsDir = $true; IsReparse = $false })
            $children = $dirInfo.GetFileSystemInfos()
            foreach ($child in $children) {
                $isChildDir = (($child.Attributes -band [System.IO.FileAttributes]::Directory) -ne 0)
                $isChildReparse = (($child.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
                if ($isChildDir) {
                    if ($isChildReparse) {
                        # Never traverse into junctions or directory symlinks
                        $itemsToDelete.Add([PSCustomObject]@{ Path = $child.FullName; IsDir = $true; IsReparse = $true })
                    } else {
                        $stack.Push($child.FullName)
                    }
                } else {
                    $itemsToDelete.Add([PSCustomObject]@{ Path = $child.FullName; IsDir = $false; IsReparse = $isChildReparse })
                }
            }
        }

        for ($i = $itemsToDelete.Count - 1; $i -ge 0; $i--) {
            $entry = $itemsToDelete[$i]
            if ($entry.IsDir) {
                [System.IO.Directory]::Delete($entry.Path, $false)
            } else {
                [System.IO.File]::Delete($entry.Path)
            }
        }
    } catch {
        $msg = "Failed to safely remove '$label': $($_.Exception.Message)"
        if ($ThrowOnError.IsPresent) {
            throw $msg
        }
        Write-Warning $msg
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

    $sep = [System.IO.Path]::DirectorySeparatorChar
    $repoRootPrefix = $ResolvedRootDir + $sep
    $allowedUiSrcDist = [System.IO.Path]::GetFullPath((Join-Path $ResolvedUiSrcDir 'dist')).TrimEnd('\', '/')
    $allowedDistRelease = [System.IO.Path]::GetFullPath((Join-Path $ResolvedRootDir 'dist-release')).TrimEnd('\', '/')
    $isInsideUiSrcDist = (
        $trimmedOut.Equals($allowedUiSrcDist, [System.StringComparison]::OrdinalIgnoreCase) -or
        $trimmedOut.StartsWith($allowedUiSrcDist + $sep, [System.StringComparison]::OrdinalIgnoreCase)
    )
    $isInsideDistRelease = (
        $trimmedOut.Equals($allowedDistRelease, [System.StringComparison]::OrdinalIgnoreCase) -or
        $trimmedOut.StartsWith($allowedDistRelease + $sep, [System.StringComparison]::OrdinalIgnoreCase)
    )
    $isInsideRepo = $trimmedOut.StartsWith($repoRootPrefix, [System.StringComparison]::OrdinalIgnoreCase)
    if ($isInsideRepo -and (-not $isInsideUiSrcDist) -and (-not $isInsideDistRelease)) {
        throw "Refusing to use repository subpath outside ui-src\dist or dist-release as -OutDir: $ResolvedOutDir"
    }

    if (Test-Path -LiteralPath $ResolvedOutDir -PathType Leaf) {
        throw "Refusing to use an existing file as -OutDir: $ResolvedOutDir"
    }

    if (Test-Path -LiteralPath $ResolvedOutDir -PathType Container) {
        $foobarMarkers = @(
            'config.sqlite',
            'library-v2.0',
            'playlists-v2.0',
            'foobar2000.exe',
            'user-components-x64',
            'portable_mode_enabled'
        )
        foreach ($marker in $foobarMarkers) {
            if (Test-Path -LiteralPath (Join-Path $ResolvedOutDir $marker)) {
                throw "Refusing to use directory containing foobar2000 marker '$marker' as -OutDir: $ResolvedOutDir"
            }
        }

        $existingEntries = @(Get-ChildItem -LiteralPath $ResolvedOutDir -Force -ErrorAction Stop)
        if ($existingEntries.Count -gt 0) {
            $parentDirCheck = Split-Path -Parent $trimmedOut
            $parentLeaf = if ($parentDirCheck) { Split-Path -Leaf $parentDirCheck } else { '' }
            $isUnderWebViewUi = ($parentLeaf -ieq 'webview-ui')
            $hasThemeMarker = (
                (Test-Path -LiteralPath (Join-Path $ResolvedOutDir 'index.html') -PathType Leaf) -or
                (Test-Path -LiteralPath (Join-Path $ResolvedOutDir 'atelier-meta.json') -PathType Leaf)
            )
            $isAllowedRepoOut = $isInsideUiSrcDist -or $isInsideDistRelease
            if (-not (($isUnderWebViewUi -and $hasThemeMarker) -or ($isAllowedRepoOut -and $hasThemeMarker))) {
                throw "Refusing to overwrite non-empty directory that is not a previous Atelier theme under webview-ui: $ResolvedOutDir"
            }
        }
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
        Invoke-NativeCommand -Command 'npm' -Arguments @('--prefix', $UiSrcDir, 'ci') -Description 'npm ci'
    } else {
        Invoke-NativeCommand -Command 'npm' -Arguments @('--prefix', $UiSrcDir, 'install') -Description 'npm install'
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
        Invoke-NativeCommand -Command 'npm' -Arguments @('--prefix', $UiSrcDir, 'run', 'build') -Description 'UI build'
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
        Remove-SafeDirectoryTree -Path $BackupDir -WarningLabel 'Build backup directory'
    }
} finally {
    if (Test-Path -LiteralPath $StagingDir) {
        Remove-SafeDirectoryTree -Path $StagingDir -WarningLabel 'Build staging directory'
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
            Remove-SafeDirectoryTree -Path $ZipStageDir -WarningLabel 'Zip staging directory'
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
