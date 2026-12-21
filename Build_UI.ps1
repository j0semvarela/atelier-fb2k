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
    [switch]$SkipBuild,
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
            if (-not $rootIsReparse -and (($rootAttrs -band [System.IO.FileAttributes]::ReadOnly) -ne 0)) {
                [System.IO.File]::SetAttributes($Path, ($rootAttrs -band (-bnot [System.IO.FileAttributes]::ReadOnly)))
            }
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
                if (-not $entry.IsReparse) {
                    $dirAttrs = [System.IO.File]::GetAttributes($entry.Path)
                    if ((($dirAttrs -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) -and (($dirAttrs -band [System.IO.FileAttributes]::ReadOnly) -ne 0)) {
                        [System.IO.File]::SetAttributes($entry.Path, ($dirAttrs -band (-bnot [System.IO.FileAttributes]::ReadOnly)))
                    }
                }
                [System.IO.Directory]::Delete($entry.Path, $false)
            } else {
                if (-not $entry.IsReparse) {
                    $fileAttrs = [System.IO.File]::GetAttributes($entry.Path)
                    if ((($fileAttrs -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) -and (($fileAttrs -band [System.IO.FileAttributes]::ReadOnly) -ne 0)) {
                        [System.IO.File]::SetAttributes($entry.Path, ($fileAttrs -band (-bnot [System.IO.FileAttributes]::ReadOnly)))
                    }
                }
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

function New-NormalizedZipFromDirectory {
    param(
        [Parameter(Mandatory = $true)][string]$SourceDir,
        [Parameter(Mandatory = $true)][string]$DestinationZip
    )

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem

    $resolvedSource = [System.IO.Path]::GetFullPath($SourceDir).TrimEnd('\', '/')
    if (-not (Test-Path -LiteralPath $resolvedSource -PathType Container)) {
        throw "ZIP source directory not found: $resolvedSource"
    }
    $sourcePrefix = $resolvedSource + [System.IO.Path]::DirectorySeparatorChar

    $destParent = Split-Path -Parent $DestinationZip
    if (-not [string]::IsNullOrWhiteSpace($destParent) -and (-not (Test-Path -LiteralPath $destParent -PathType Container))) {
        New-Item -ItemType Directory -Force -Path $destParent | Out-Null
    }
    if (Test-Path -LiteralPath $DestinationZip) {
        Remove-Item -LiteralPath $DestinationZip -Force
    }

    $files = @(Get-ChildItem -LiteralPath $resolvedSource -File -Recurse | Sort-Object FullName)
    if ($files.Count -eq 0) {
        throw "Refusing to create empty ZIP archive from: $resolvedSource"
    }

    $zip = [System.IO.Compression.ZipFile]::Open($DestinationZip, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in $files) {
            $fullPath = [System.IO.Path]::GetFullPath($file.FullName)
            if (-not $fullPath.StartsWith($sourcePrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
                throw "Refusing to archive file outside source directory: $fullPath"
            }
            $entryKey = $fullPath.Substring($sourcePrefix.Length).Replace('\', '/')
            if ([string]::IsNullOrWhiteSpace($entryKey) -or $entryKey.StartsWith('/') -or $entryKey.Contains('\')) {
                throw "Invalid normalized ZIP entry name: '$entryKey'"
            }
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $zip,
                $fullPath,
                $entryKey,
                [System.IO.Compression.CompressionLevel]::Optimal
            )
        }
    } finally {
        $zip.Dispose()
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
    $portableWebviewUiRoot = [System.IO.Path]::GetFullPath((Join-Path $ResolvedRootDir 'foobar2000-portable\profile\webview-ui')).TrimEnd('\', '/')
    $isStrictlyInsidePortableWebViewUi = (
        $trimmedOut.StartsWith($portableWebviewUiRoot + $sep, [System.StringComparison]::OrdinalIgnoreCase) -and
        (-not $trimmedOut.Equals($portableWebviewUiRoot, [System.StringComparison]::OrdinalIgnoreCase))
    )
    $isInsideRepo = $trimmedOut.StartsWith($repoRootPrefix, [System.StringComparison]::OrdinalIgnoreCase)
    if ($isInsideRepo -and (-not $isInsideUiSrcDist) -and (-not $isInsideDistRelease) -and (-not $isStrictlyInsidePortableWebViewUi)) {
        throw "Refusing to use repository subpath outside ui-src\dist, dist-release, or foobar2000-portable\profile\webview-ui\<slot> as -OutDir: $ResolvedOutDir"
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

$RunId = [System.Guid]::NewGuid().ToString('N').Substring(0, 8)

if ($SkipBuild) {
    Write-Host '[SkipBuild] Reusing existing built output...' -ForegroundColor Yellow
    $ExistingIndex = Join-Path $ResolvedOutDir 'index.html'
    $ExistingAssets = Join-Path $ResolvedOutDir 'assets'
    $ExistingAssetFile = Get-ChildItem -LiteralPath $ExistingAssets -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if (
        -not (Test-Path -LiteralPath $ExistingIndex -PathType Leaf) -or
        -not (Test-Path -LiteralPath $ExistingAssets -PathType Container) -or
        -not $ExistingAssetFile
    ) {
        throw "SkipBuild validation failed in output directory: $ResolvedOutDir (expected index.html and non-empty assets/)."
    }
} else {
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
}

$PackagedZipPath = $null
$ReleaseUiZipPath = $null
$ShaSumsPath = $null
if ($PackageZip) {
    $PackageJsonPath = Join-Path $UiSrcDir 'package.json'
    if (-not (Test-Path -LiteralPath $PackageJsonPath -PathType Leaf)) {
        throw "Cannot package release archives: missing $PackageJsonPath"
    }
    $PackageMeta = Get-Content -LiteralPath $PackageJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $Version = [string]$PackageMeta.version
    if ([string]::IsNullOrWhiteSpace($Version) -or $Version -notmatch '^[0-9A-Za-z._-]+$') {
        throw "Invalid version '$Version' in $PackageJsonPath"
    }

    $LicensePath = Join-Path $RootDir 'LICENSE'
    $ThirdPartyLicensesPath = Join-Path $RootDir 'THIRD_PARTY_LICENSES.txt'
    $InstallCmdPath = Join-Path $RootDir 'Install.cmd'
    $InstallPs1Path = Join-Path $RootDir 'Install.ps1'
    $InstallGuiPs1Path = Join-Path $RootDir 'scripts\InstallGui.ps1'
    $ReleaseInstallMdPath = Join-Path $RootDir 'docs\RELEASE_INSTALL.md'
    foreach ($reqFile in @($LicensePath, $ThirdPartyLicensesPath, $InstallCmdPath, $InstallPs1Path, $InstallGuiPs1Path, $ReleaseInstallMdPath)) {
        if (-not (Test-Path -LiteralPath $reqFile -PathType Leaf)) {
            throw "Cannot package release archives: missing $reqFile"
        }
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

        New-NormalizedZipFromDirectory -SourceDir $ZipStageDir -DestinationZip $PackagedZipPath
    } finally {
        if (Test-Path -LiteralPath $ZipStageDir) {
            Remove-SafeDirectoryTree -Path $ZipStageDir -WarningLabel 'Zip staging directory'
        }
    }

    if (-not (Test-Path -LiteralPath $PackagedZipPath -PathType Leaf)) {
        throw "Failed to create theme zip archive at: $PackagedZipPath"
    }

    $ReleasePkgDir = Join-Path $RootDir 'release-pkg'
    if (Test-Path -LiteralPath $ReleasePkgDir) {
        Remove-SafeDirectoryTree -Path $ReleasePkgDir -WarningLabel 'release-pkg directory' -ThrowOnError
    }
    New-Item -ItemType Directory -Force -Path $ReleasePkgDir | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $ReleasePkgDir 'scripts') | Out-Null

    Copy-Item -LiteralPath (Join-Path $ResolvedOutDir 'index.html') -Destination (Join-Path $ReleasePkgDir 'index.html') -Force
    Copy-Item -LiteralPath (Join-Path $ResolvedOutDir 'assets') -Destination (Join-Path $ReleasePkgDir 'assets') -Recurse -Force
    Copy-Item -LiteralPath $InstallCmdPath -Destination (Join-Path $ReleasePkgDir 'Install.cmd') -Force
    Copy-Item -LiteralPath $InstallPs1Path -Destination (Join-Path $ReleasePkgDir 'Install.ps1') -Force
    Copy-Item -LiteralPath $InstallGuiPs1Path -Destination (Join-Path $ReleasePkgDir 'scripts\InstallGui.ps1') -Force
    Copy-Item -LiteralPath $LicensePath -Destination (Join-Path $ReleasePkgDir 'LICENSE') -Force
    Copy-Item -LiteralPath $ThirdPartyLicensesPath -Destination (Join-Path $ReleasePkgDir 'THIRD_PARTY_LICENSES.txt') -Force
    Copy-Item -LiteralPath $ReleaseInstallMdPath -Destination (Join-Path $ReleasePkgDir 'INSTALL.md') -Force

    $MetaJson = (@{ name = [string]$PackageMeta.name; version = $Version } | ConvertTo-Json)
    $Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText((Join-Path $ReleasePkgDir 'atelier-meta.json'), $MetaJson, $Utf8NoBom)

    $ReleaseUiZipPath = Join-Path $RootDir 'atelier-ui.zip'
    New-NormalizedZipFromDirectory -SourceDir $ReleasePkgDir -DestinationZip $ReleaseUiZipPath
    if (-not (Test-Path -LiteralPath $ReleaseUiZipPath -PathType Leaf)) {
        throw "Failed to create release zip archive at: $ReleaseUiZipPath"
    }

    $ShaSumsPath = Join-Path $RootDir 'SHA256SUMS.txt'
    $uiHash = (Get-FileHash -LiteralPath $ReleaseUiZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $themeHash = (Get-FileHash -LiteralPath $PackagedZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $themeRel = "dist-release/atelier-v$Version-theme.zip"
    $shaContent = "$uiHash  atelier-ui.zip`n$themeHash  $themeRel`n"
    [System.IO.File]::WriteAllText($ShaSumsPath, $shaContent, $Utf8NoBom)
}

Write-Host ''
Write-Host 'Atelier UI built successfully:' -ForegroundColor Green
Write-Host "  $ResolvedOutDir"
if ($PackagedZipPath) {
    Write-Host 'Pure theme zip packaged at:' -ForegroundColor Green
    Write-Host "  $PackagedZipPath"
}
if ($ReleaseUiZipPath) {
    Write-Host 'Release installer zip packaged at:' -ForegroundColor Green
    Write-Host "  $ReleaseUiZipPath"
}
if ($ShaSumsPath) {
    Write-Host 'SHA-256 checksums written to:' -ForegroundColor Green
    Write-Host "  $ShaSumsPath"
}
if ($ResolvedOutDir -like '*webview-ui*') {
    Write-Host 'Tip: If foobar2000 is already running, press F5 to reload.' -ForegroundColor DarkGray
} else {
    Write-Host 'Tip: Run .\Install.cmd or .\Install.ps1 to install Atelier into your foobar2000 profile.' -ForegroundColor DarkGray
}
