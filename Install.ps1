<#
.SYNOPSIS
  Installs Atelier UI into your foobar2000 WebView2 themes directory in one step.
  Auto-detects standard (%APPDATA%\foobar2000-v2) and portable foobar2000 installations.
  Optionally downloads or extracts foo_ui_webview2 (.fb2k-component) directly into user-components-x64.
  Works from either a GitHub clone (builds via Node.js) or a prebuilt Release archive (no Node.js required).
.EXAMPLE
  .\Install.ps1
  .\Install.ps1 -Gui
  .\Install.ps1 -TargetDir "D:\Portable\foobar2000"
  .\Install.ps1 -TargetDir "D:\Portable\foobar2000" -InstallWebView2
  .\Install.ps1 -TargetDir "D:\Portable\foobar2000" -ComponentPath "C:\Downloads\foo_ui_webview2.fb2k-component"
  .\Install.ps1 -TargetDir "$env:APPDATA\foobar2000-v2" -ThemeName "atelier"
#>
[CmdletBinding()]
param(
    [string]$TargetDir = '',
    [string]$ThemeName = '',
    [switch]$UsePrebuilt,
    [switch]$Interactive,
    [switch]$NonInteractive,
    [switch]$Gui,
    [switch]$InstallWebView2,
    [string]$ComponentPath = '',
    [switch]$LoadFunctionsOnly
)

$ErrorActionPreference = 'Stop'
$script:RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$script:InstallScriptPath = $MyInvocation.MyCommand.Path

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

function Get-AtelierVersion {
    param([string]$BaseDir = $script:RootDir)

    $candidates = @(
        (Join-Path $BaseDir 'ui-src\package.json'),
        (Join-Path $BaseDir 'atelier-meta.json')
    )
    foreach ($metaPath in $candidates) {
        if (Test-Path -LiteralPath $metaPath -PathType Leaf) {
            try {
                $json = Get-Content -LiteralPath $metaPath -Raw | ConvertFrom-Json
                if ($json -and -not [string]::IsNullOrWhiteSpace([string]$json.version)) {
                    return [string]$json.version
                }
            } catch {
                # Ignore malformed metadata and fall through
            }
        }
    }
    return ''
}

function Get-DetectedStandardProfile {
    if ($env:APPDATA) {
        $v2Profile = Join-Path $env:APPDATA 'foobar2000-v2'
        $v1Profile = Join-Path $env:APPDATA 'foobar2000'
        if (Test-Path -LiteralPath $v2Profile -PathType Container) {
            return $v2Profile
        }
        if (Test-Path -LiteralPath $v1Profile -PathType Container) {
            return $v1Profile
        }
    }
    return $null
}

function Test-IsStandardAppDataProfile {
    param([string]$DirPath)

    if ([string]::IsNullOrWhiteSpace($DirPath) -or (-not $env:APPDATA)) {
        return $false
    }

    $normalized = [System.IO.Path]::GetFullPath($DirPath).TrimEnd('\', '/')
    $stdProfiles = @(
        [System.IO.Path]::GetFullPath((Join-Path $env:APPDATA 'foobar2000-v2')).TrimEnd('\', '/'),
        [System.IO.Path]::GetFullPath((Join-Path $env:APPDATA 'foobar2000')).TrimEnd('\', '/')
    )
    foreach ($sp in $stdProfiles) {
        if ($normalized.Equals($sp, [System.StringComparison]::OrdinalIgnoreCase)) {
            return $true
        }
    }
    return $false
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

    if (Test-IsStandardAppDataProfile -DirPath $DirPath) {
        return $true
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

    $portableRoot = Join-Path $script:RootDir 'foobar2000-portable'
    $portableProfile = Join-Path $portableRoot 'profile'
    if (
        (Test-Path -LiteralPath $portableProfile -PathType Container) -or
        (Test-Path -LiteralPath (Join-Path $portableRoot 'portable_mode_enabled'))
    ) {
        return $portableProfile
    }

    $stdProfile = Get-DetectedStandardProfile
    if ($stdProfile) {
        return $stdProfile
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

function Get-PeBinaryArchitecture {
    param([Parameter(Mandatory = $true)][string]$ExePath)

    if (-not (Test-Path -LiteralPath $ExePath -PathType Leaf)) {
        return 'Missing'
    }

    $stream = [System.IO.File]::Open($ExePath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        if ($stream.Length -lt 64) {
            return 'Invalid'
        }

        $dosHeader = New-Object byte[] 64
        $readDos = $stream.Read($dosHeader, 0, 64)
        if ($readDos -lt 64) {
            return 'Invalid'
        }
        # MZ signature
        if ($dosHeader[0] -ne 0x4D -or $dosHeader[1] -ne 0x5A) {
            return 'Invalid'
        }

        $peOffset = [System.BitConverter]::ToUInt32($dosHeader, 0x3C)
        if ($peOffset -lt 64 -or ([int64]$peOffset + 6) -gt $stream.Length) {
            return 'Invalid'
        }

        $stream.Seek([int64]$peOffset, [System.IO.SeekOrigin]::Begin) | Out-Null
        $peHeader = New-Object byte[] 6
        $readPe = $stream.Read($peHeader, 0, 6)
        if ($readPe -lt 6) {
            return 'Invalid'
        }
        # PE\0\0 signature
        if ($peHeader[0] -ne 0x50 -or $peHeader[1] -ne 0x45 -or $peHeader[2] -ne 0x00 -or $peHeader[3] -ne 0x00) {
            return 'Invalid'
        }

        $machine = [System.BitConverter]::ToUInt16($peHeader, 4)
        if ($machine -eq 0x8664) {
            return 'x64'
        } elseif ($machine -eq 0x014C) {
            return 'x86'
        } elseif ($machine -eq 0xAA64) {
            return 'ARM64'
        } else {
            return ('Unknown(0x{0:X4})' -f $machine)
        }
    } finally {
        $stream.Dispose()
    }
}

function Find-FoobarExecutableForTarget {
    param(
        [string]$ProfileRoot,
        [string]$FoobarDir = ''
    )

    if (-not [string]::IsNullOrWhiteSpace($FoobarDir)) {
        $explicitExe = Join-Path $FoobarDir 'foobar2000.exe'
        if (Test-Path -LiteralPath $explicitExe -PathType Leaf) {
            return $explicitExe
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($ProfileRoot)) {
        $parentDir = Split-Path -Parent $ProfileRoot
        if ($parentDir) {
            $portableExe = Join-Path $parentDir 'foobar2000.exe'
            if (Test-Path -LiteralPath $portableExe -PathType Leaf) {
                return $portableExe
            }
        }
    }

    # Only check Program Files when targeting a standard %APPDATA% profile
    if (Test-IsStandardAppDataProfile -DirPath $ProfileRoot) {
        $stdCandidates = @()
        if ($env:ProgramFiles) {
            $stdCandidates += (Join-Path $env:ProgramFiles 'foobar2000\foobar2000.exe')
        }
        if (${env:ProgramFiles(x86)}) {
            $stdCandidates += (Join-Path ${env:ProgramFiles(x86)} 'foobar2000\foobar2000.exe')
        }
        foreach ($exe in $stdCandidates) {
            if ($exe -and (Test-Path -LiteralPath $exe -PathType Leaf)) {
                return $exe
            }
        }
    }

    return $null
}

function Find-FoobarExecutable {
    param(
        [string]$ProfileRoot,
        [string]$FoobarDir = ''
    )

    $direct = Find-FoobarExecutableForTarget -ProfileRoot $ProfileRoot -FoobarDir $FoobarDir
    if ($direct) {
        return $direct
    }

    $candidates = @()
    if ($env:ProgramFiles) {
        $candidates += (Join-Path $env:ProgramFiles 'foobar2000\foobar2000.exe')
    }
    if (${env:ProgramFiles(x86)}) {
        $candidates += (Join-Path ${env:ProgramFiles(x86)} 'foobar2000\foobar2000.exe')
    }
    foreach ($exe in $candidates) {
        if ($exe -and (Test-Path -LiteralPath $exe -PathType Leaf)) {
            return $exe
        }
    }

    $cmd = Get-Command 'foobar2000.exe' -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source -PathType Leaf)) {
        return $cmd.Source
    }

    return $null
}

function Get-RunningFoobarProcessForTarget {
    param(
        [Parameter(Mandatory = $true)][string]$ProfileRoot,
        [string]$FoobarDir = ''
    )

    $procs = @(Get-Process -Name 'foobar2000' -ErrorAction SilentlyContinue)
    if ($procs.Count -eq 0) {
        return $null
    }

    $isStandard = Test-IsStandardAppDataProfile -DirPath $ProfileRoot
    $targetAppDir = $null
    if (-not [string]::IsNullOrWhiteSpace($FoobarDir)) {
        $targetAppDir = [System.IO.Path]::GetFullPath($FoobarDir).TrimEnd('\', '/')
    } elseif (-not $isStandard) {
        $parentDir = Split-Path -Parent $ProfileRoot
        if ($parentDir) {
            $targetAppDir = [System.IO.Path]::GetFullPath($parentDir).TrimEnd('\', '/')
        }
    }

    foreach ($proc in $procs) {
        $procPath = $null
        try {
            $procPath = $proc.Path
        } catch {
            $procPath = $null
        }
        if ([string]::IsNullOrWhiteSpace($procPath)) {
            try {
                $cim = Get-CimInstance -ClassName Win32_Process -Filter ("ProcessId=" + $proc.Id) -ErrorAction SilentlyContinue
                if ($cim -and $cim.ExecutablePath) {
                    $procPath = $cim.ExecutablePath
                }
            } catch {
                $procPath = $null
            }
        }

        if (-not [string]::IsNullOrWhiteSpace($procPath)) {
            $procDir = [System.IO.Path]::GetFullPath((Split-Path -Parent $procPath)).TrimEnd('\', '/')
            if ($targetAppDir) {
                if ($procDir.Equals($targetAppDir, [System.StringComparison]::OrdinalIgnoreCase)) {
                    return $procPath
                }
            } elseif ($isStandard) {
                if (-not (Test-Path -LiteralPath (Join-Path $procDir 'portable_mode_enabled'))) {
                    return $procPath
                }
            }
        } else {
            # Process path unreadable (e.g. elevated); conservatively treat as active when standard install
            if ($isStandard) {
                return ("foobar2000.exe (PID {0})" -f $proc.Id)
            }
        }
    }

    return $null
}

function Test-WebView2Installed {
    param([string]$ProfileRoot)

    if ([string]::IsNullOrWhiteSpace($ProfileRoot)) {
        return $false
    }

    $x64Dll = Join-Path $ProfileRoot 'user-components-x64\foo_ui_webview2\foo_ui_webview2.dll'
    $legacyDll = Join-Path $ProfileRoot 'user-components\foo_ui_webview2\foo_ui_webview2.dll'
    if (
        (Test-Path -LiteralPath $x64Dll -PathType Leaf) -or
        (Test-Path -LiteralPath $legacyDll -PathType Leaf)
    ) {
        return $true
    }
    return $false
}

function Install-WebView2Component {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$ProfileRoot,
        [string]$ComponentPath = '',
        [string]$FoobarDir = '',
        [scriptblock]$OnLog = $null
    )

    $log = {
        param([string]$Message)
        if ($null -ne $OnLog) {
            & $OnLog $Message
        } else {
            Write-Host $Message -ForegroundColor Cyan
        }
    }

    $resolvedProfileRoot = [System.IO.Path]::GetFullPath($ProfileRoot)

    # 1. Verify foobar2000.exe is not running from the target folder
    $runningProc = Get-RunningFoobarProcessForTarget -ProfileRoot $resolvedProfileRoot -FoobarDir $FoobarDir
    if ($runningProc) {
        throw "foobar2000 is currently running ($runningProc). Please close foobar2000 cleanly before installing foo_ui_webview2 so DLL files are not locked."
    }

    # 2. Verify target foobar2000.exe is 64-bit x64 (PE Machine 0x8664), if present
    $targetExe = Find-FoobarExecutableForTarget -ProfileRoot $resolvedProfileRoot -FoobarDir $FoobarDir
    if ($targetExe) {
        $arch = Get-PeBinaryArchitecture -ExePath $targetExe
        if ($arch -ne 'x64') {
            if ($arch -eq 'x86') {
                throw "Detected 32-bit (x86) foobar2000.exe at '$targetExe'. foo_ui_webview2 requires foobar2000 v2.x 64-bit (x64)."
            }
            throw "Target foobar2000.exe at '$targetExe' is not a valid 64-bit x64 PE binary (detected: $arch). foo_ui_webview2 requires foobar2000 v2.x 64-bit (x64)."
        }
        & $log 'Verified 64-bit (x64) foobar2000 binary.'
    }

    # 3. Resolve local .fb2k-component or download latest release from GitHub
    $archivePath = $null
    $tempDownloadPath = $null
    $sourceLabel = ''

    try {
        if (-not [string]::IsNullOrWhiteSpace($ComponentPath)) {
            $psComp = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ComponentPath)
            $fullComp = [System.IO.Path]::GetFullPath($psComp)
            if (-not (Test-Path -LiteralPath $fullComp -PathType Leaf)) {
                throw "Component file not found: $fullComp"
            }
            if (-not $fullComp.EndsWith('.fb2k-component', [System.StringComparison]::OrdinalIgnoreCase)) {
                throw "Invalid component file '$fullComp'. Expected a .fb2k-component archive."
            }
            $archivePath = $fullComp
            $sourceLabel = Split-Path -Leaf $fullComp
            & $log ("Using local component: {0}" -f $sourceLabel)
        } else {
            & $log 'Fetching latest foo_ui_webview2 release from GitHub...'
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

            $apiUrl = 'https://api.github.com/repos/NereaFantasia/foo_ui_webview2/releases/latest'
            $headers = @{
                'User-Agent' = 'Atelier-foobar2000-Installer'
                'Accept'     = 'application/vnd.github+json'
            }

            try {
                $release = Invoke-RestMethod -Uri $apiUrl -Headers $headers -TimeoutSec 20
            } catch {
                throw ("Could not reach GitHub Releases to download foo_ui_webview2 ({0}). Download the latest .fb2k-component manually from https://github.com/NereaFantasia/foo_ui_webview2/releases and use -ComponentPath (or 'Use local .fb2k-component...' in the installer)." -f $_.Exception.Message)
            }

            $asset = $null
            if ($release -and $release.assets) {
                $asset = @($release.assets | Where-Object { $_.name -like '*.fb2k-component' }) | Select-Object -First 1
            }
            if (-not $asset -or [string]::IsNullOrWhiteSpace([string]$asset.browser_download_url)) {
                throw 'No .fb2k-component asset was found in the latest foo_ui_webview2 GitHub release. Please download it manually from https://github.com/NereaFantasia/foo_ui_webview2/releases.'
            }

            $dlId = [System.Guid]::NewGuid().ToString('N').Substring(0, 8)
            $tempDownloadPath = Join-Path ([System.IO.Path]::GetTempPath()) ("atelier-webview2-$dlId.fb2k-component")
            $sourceLabel = [string]$asset.name
            & $log ("Downloading {0}..." -f $sourceLabel)

            $prevProgress = $ProgressPreference
            $ProgressPreference = 'SilentlyContinue'
            try {
                Invoke-WebRequest -Uri ([string]$asset.browser_download_url) -OutFile $tempDownloadPath -UseBasicParsing -Headers @{ 'User-Agent' = 'Atelier-foobar2000-Installer' } -TimeoutSec 60
            } catch {
                throw ("Failed to download {0} from GitHub ({1}). Download it manually from https://github.com/NereaFantasia/foo_ui_webview2/releases and use a local .fb2k-component file." -f $sourceLabel, $_.Exception.Message)
            } finally {
                $ProgressPreference = $prevProgress
            }

            if (-not (Test-Path -LiteralPath $tempDownloadPath -PathType Leaf)) {
                throw "Download completed but component file was not saved to '$tempDownloadPath'."
            }
            $archivePath = $tempDownloadPath
        }

        # 4. Extract .fb2k-component as ZIP into staging dir, validate foo_ui_webview2.dll, atomic swap
        Add-Type -AssemblyName System.IO.Compression.FileSystem

        $componentsRoot = Join-Path $resolvedProfileRoot 'user-components-x64'
        New-Item -ItemType Directory -Force -Path $componentsRoot | Out-Null
        $resolvedComponentsRoot = [System.IO.Path]::GetFullPath($componentsRoot)
        $resolvedCompDest = [System.IO.Path]::GetFullPath((Join-Path $resolvedComponentsRoot 'foo_ui_webview2'))

        $runId = [System.Guid]::NewGuid().ToString('N').Substring(0, 8)
        $stagingDir = Join-Path $resolvedComponentsRoot (".foo_ui_webview2.staging-$runId")
        $backupDir = Join-Path $resolvedComponentsRoot (".foo_ui_webview2.backup-$runId")
        New-Item -ItemType Directory -Force -Path $stagingDir | Out-Null
        $resolvedStagingDir = [System.IO.Path]::GetFullPath($stagingDir)
        $stagingPrefix = $resolvedStagingDir.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar

        $layout = $null
        try {
            & $log 'Extracting foo_ui_webview2 component...'
            $zip = [System.IO.Compression.ZipFile]::OpenRead($archivePath)
            try {
                $fileEntries = @()
                foreach ($entry in $zip.Entries) {
                    $norm = ($entry.FullName -replace '\\', '/').TrimStart('/')
                    if ([string]::IsNullOrWhiteSpace($norm) -or $norm.EndsWith('/') -or [string]::IsNullOrEmpty($entry.Name)) {
                        continue
                    }
                    $fileEntries += [PSCustomObject]@{
                        Entry = $entry
                        Norm  = $norm
                    }
                }

                $hasX64Dll = $false
                $hasRootDll = $false
                foreach ($item in $fileEntries) {
                    if ($item.Norm -ieq 'x64/foo_ui_webview2.dll') {
                        $hasX64Dll = $true
                    } elseif ($item.Norm -ieq 'foo_ui_webview2.dll') {
                        $hasRootDll = $true
                    }
                }

                if ($hasX64Dll) {
                    $layout = 'x64'
                } elseif ($hasRootDll) {
                    $layout = 'root'
                } else {
                    throw "Invalid .fb2k-component archive '$sourceLabel': 'foo_ui_webview2.dll' was not found under 'x64/' or at the archive root."
                }

                $selectedCount = 0
                foreach ($item in $fileEntries) {
                    $relPath = $null
                    if ($layout -eq 'x64') {
                        if ($item.Norm -imatch '^x64/(.+)$') {
                            $relPath = $Matches[1]
                        } else {
                            continue
                        }
                    } else {
                        # Root layout: exclude unrelated architecture folders if present
                        if ($item.Norm -imatch '^(x86|arm64)/') {
                            continue
                        }
                        $relPath = $item.Norm
                    }

                    # Zip-Slip guard
                    if (
                        [string]::IsNullOrWhiteSpace($relPath) -or
                        $relPath.Contains(':') -or
                        $relPath.StartsWith('/') -or
                        ($relPath -split '/') -contains '..'
                    ) {
                        throw "Refusing to extract unsafe archive path: '$($item.Norm)'"
                    }

                    $destFile = [System.IO.Path]::GetFullPath((Join-Path $resolvedStagingDir ($relPath -replace '/', '\')))
                    if (-not $destFile.StartsWith($stagingPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
                        throw "Refusing to extract entry outside staging directory: '$($item.Norm)'"
                    }

                    $destParent = Split-Path -Parent $destFile
                    if (-not (Test-Path -LiteralPath $destParent -PathType Container)) {
                        New-Item -ItemType Directory -Force -Path $destParent | Out-Null
                    }

                    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($item.Entry, $destFile, $true)
                    $selectedCount++
                }

                if ($selectedCount -eq 0) {
                    throw "No extractable files found in component archive '$sourceLabel'."
                }
            } finally {
                $zip.Dispose()
            }

            $stagedDll = Join-Path $resolvedStagingDir 'foo_ui_webview2.dll'
            if (-not (Test-Path -LiteralPath $stagedDll -PathType Leaf)) {
                throw "Component extraction validation failed: 'foo_ui_webview2.dll' missing in staging directory."
            }

            # Atomic swap into user-components-x64\foo_ui_webview2
            $hadExisting = Test-Path -LiteralPath $resolvedCompDest
            $movedToBackup = $false
            $movedStagingIn = $false
            try {
                if ($hadExisting) {
                    Move-Item -LiteralPath $resolvedCompDest -Destination $backupDir -Force
                    $movedToBackup = $true
                }
                Move-Item -LiteralPath $resolvedStagingDir -Destination $resolvedCompDest -Force
                $movedStagingIn = $true
            } catch {
                if (
                    -not $movedStagingIn -and
                    $movedToBackup -and
                    (Test-Path -LiteralPath $backupDir) -and
                    -not (Test-Path -LiteralPath $resolvedCompDest)
                ) {
                    try {
                        Move-Item -LiteralPath $backupDir -Destination $resolvedCompDest -Force
                    } catch {
                        Write-Warning "Component rollback failed; previous foo_ui_webview2 preserved at: $backupDir"
                    }
                }
                throw
            }

            if ($movedToBackup -and (Test-Path -LiteralPath $backupDir)) {
                Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
            }

            & $log 'Installed foo_ui_webview2 into user-components-x64\foo_ui_webview2.'
            return [PSCustomObject]@{
                ComponentDir = $resolvedCompDest
                DllPath      = (Join-Path $resolvedCompDest 'foo_ui_webview2.dll')
                Layout       = $layout
                Source       = $sourceLabel
            }
        } finally {
            if (Test-Path -LiteralPath $resolvedStagingDir) {
                Remove-Item -LiteralPath $resolvedStagingDir -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    } finally {
        if ($tempDownloadPath -and (Test-Path -LiteralPath $tempDownloadPath)) {
            Remove-Item -LiteralPath $tempDownloadPath -Force -ErrorAction SilentlyContinue
        }
    }
}

function Inspect-FoobarTarget {
    param(
        [string]$InputPath,
        [string]$ExplicitThemeName = '',
        [string]$FoobarDirHint = ''
    )

    $result = [PSCustomObject]@{
        IsValid            = $false
        ErrorMessage       = ''
        InstallType        = 'Unknown'
        ProfileRoot        = ''
        WebViewRoot        = ''
        ThemeSlot          = ''
        ThemeSelectionMode = ''
        DestDir            = ''
        WebView2Installed  = $false
        FoobarExePath      = $null
        Architecture       = 'Unknown'
        IsFoobarRunning    = $false
    }

    if ([string]::IsNullOrWhiteSpace($InputPath)) {
        $result.ErrorMessage = 'Select a foobar2000 portable folder or profile directory.'
        return $result
    }

    try {
        $profileDir = Resolve-FoobarProfileDir -InputPath $InputPath
        if ((Split-Path -Leaf $profileDir) -ieq 'webview-ui') {
            $webViewRoot = $profileDir
            $profileRoot = Split-Path -Parent $profileDir
            $result.InstallType = 'Direct webview-ui'
        } else {
            $webViewRoot = Join-Path $profileDir 'webview-ui'
            $profileRoot = $profileDir
            if (Test-IsStandardAppDataProfile -DirPath $profileRoot) {
                $result.InstallType = 'Standard'
            } elseif (
                (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $profileRoot) 'portable_mode_enabled')) -or
                ((Split-Path -Leaf $profileRoot) -ieq 'profile')
            ) {
                $result.InstallType = 'Portable'
            } else {
                $result.InstallType = 'Profile'
            }
        }

        if (-not [string]::IsNullOrWhiteSpace($ExplicitThemeName)) {
            Assert-ValidThemeName -Name $ExplicitThemeName
            $themeSlot = $ExplicitThemeName
            $selectionMode = 'explicit'
        } else {
            $defaultIndex = Join-Path (Join-Path $webViewRoot 'default') 'index.html'
            if (-not (Test-Path -LiteralPath $defaultIndex -PathType Leaf)) {
                $themeSlot = 'default'
                $selectionMode = 'auto-default'
            } else {
                $themeSlot = 'atelier'
                $selectionMode = 'auto-atelier'
            }
        }

        $destDir = [System.IO.Path]::GetFullPath((Join-Path $webViewRoot $themeSlot))
        $exePath = Find-FoobarExecutableForTarget -ProfileRoot $profileRoot -FoobarDir $FoobarDirHint
        $arch = 'Unknown'
        if ($exePath) {
            $arch = Get-PeBinaryArchitecture -ExePath $exePath
        }
        $running = Get-RunningFoobarProcessForTarget -ProfileRoot $profileRoot -FoobarDir $FoobarDirHint

        $result.IsValid = $true
        $result.ProfileRoot = $profileRoot
        $result.WebViewRoot = $webViewRoot
        $result.ThemeSlot = $themeSlot
        $result.ThemeSelectionMode = $selectionMode
        $result.DestDir = $destDir
        $result.WebView2Installed = (Test-WebView2Installed -ProfileRoot $profileRoot)
        $result.FoobarExePath = $exePath
        $result.Architecture = $arch
        $result.IsFoobarRunning = (-not [string]::IsNullOrWhiteSpace($running))
    } catch {
        $result.IsValid = $false
        $result.ErrorMessage = $_.Exception.Message
    }

    return $result
}

function Invoke-AtelierInstallation {
    [CmdletBinding()]
    param(
        [string]$TargetDir = '',
        [string]$ThemeName = '',
        [switch]$UsePrebuilt,
        [switch]$InstallWebView2,
        [string]$ComponentPath = '',
        [string]$FoobarDir = '',
        [scriptblock]$OnProgress = $null
    )

    $report = {
        param([int]$Percent, [string]$Message)
        if ($null -ne $OnProgress) {
            & $OnProgress $Percent $Message
        } else {
            Write-Host $Message -ForegroundColor Gray
        }
    }

    $explicitTheme = -not [string]::IsNullOrWhiteSpace($ThemeName)
    if ($explicitTheme) {
        Assert-ValidThemeName -Name $ThemeName
    }

    & $report 5 'Validating target foobar2000 directory...'
    $profileDir = Resolve-FoobarProfileDir -InputPath $TargetDir
    if ((Split-Path -Leaf $profileDir) -ieq 'webview-ui') {
        $webViewRoot = $profileDir
        $profileRoot = Split-Path -Parent $profileDir
    } else {
        $webViewRoot = Join-Path $profileDir 'webview-ui'
        $profileRoot = $profileDir
    }

    $themeSelectionMode = 'explicit'
    $resolvedThemeName = $ThemeName
    if (-not $explicitTheme) {
        $defaultIndexPath = Join-Path (Join-Path $webViewRoot 'default') 'index.html'
        if (-not (Test-Path -LiteralPath $defaultIndexPath -PathType Leaf)) {
            $resolvedThemeName = 'default'
            $themeSelectionMode = 'auto-default'
        } else {
            $resolvedThemeName = 'atelier'
            $themeSelectionMode = 'auto-atelier'
        }
        Assert-ValidThemeName -Name $resolvedThemeName
    }

    $destDir = Join-Path $webViewRoot $resolvedThemeName
    $resolvedWebViewRoot = [System.IO.Path]::GetFullPath($webViewRoot)
    $resolvedDestDir = [System.IO.Path]::GetFullPath($destDir)
    $webViewPrefix = $resolvedWebViewRoot.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
    if (
        -not $resolvedDestDir.StartsWith($webViewPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
        $resolvedDestDir.Equals($resolvedWebViewRoot, [System.StringComparison]::OrdinalIgnoreCase)
    ) {
        throw "Refusing to install outside webview-ui directory: $resolvedDestDir"
    }

    & $report 15 ("Target theme folder: {0}" -f $resolvedDestDir)

    $uiSrcDir = Join-Path $script:RootDir 'ui-src'
    $buildScriptPath = Join-Path $script:RootDir 'Build_UI.ps1'
    $prebuiltCandidates = @(
        (Join-Path $script:RootDir 'dist'),
        (Join-Path $uiSrcDir 'dist'),
        $script:RootDir
    )

    $shouldBuildFromSource = (-not $UsePrebuilt.IsPresent) -and (Test-Path -LiteralPath (Join-Path $uiSrcDir 'package.json') -PathType Leaf)
    $destPrefix = $resolvedDestDir.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
    $resolvedPrebuiltDir = $null

    if ($shouldBuildFromSource) {
        $resolvedUiSrcDir = [System.IO.Path]::GetFullPath($uiSrcDir)
        if (
            $resolvedUiSrcDir.Equals($resolvedDestDir, [System.StringComparison]::OrdinalIgnoreCase) -or
            $resolvedUiSrcDir.StartsWith($destPrefix, [System.StringComparison]::OrdinalIgnoreCase)
        ) {
            throw "Refusing to install: source directory '$resolvedUiSrcDir' is identical to or inside destination '$resolvedDestDir'."
        }
        if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
            throw 'Node.js / npm is required to build from source. Install Node.js 20.19+ or download a prebuilt Atelier release .zip from GitHub Releases.'
        }
        if (-not (Test-Path -LiteralPath $buildScriptPath -PathType Leaf)) {
            throw "Build_UI.ps1 was not found at: $buildScriptPath"
        }
    } else {
        $prebuiltDir = $null
        foreach ($dir in $prebuiltCandidates) {
            if (
                (Test-Path -LiteralPath (Join-Path $dir 'index.html') -PathType Leaf) -and
                (Test-Path -LiteralPath (Join-Path $dir 'assets') -PathType Container)
            ) {
                $prebuiltDir = $dir
                break
            }
        }
        if (-not $prebuiltDir) {
            throw 'No prebuilt assets (index.html + assets/) or ui-src/ source folder found.'
        }

        $resolvedPrebuiltDir = [System.IO.Path]::GetFullPath($prebuiltDir)
        if (
            $resolvedPrebuiltDir.Equals($resolvedDestDir, [System.StringComparison]::OrdinalIgnoreCase) -or
            $resolvedPrebuiltDir.StartsWith($destPrefix, [System.StringComparison]::OrdinalIgnoreCase)
        ) {
            throw "Refusing to install: prebuilt source '$resolvedPrebuiltDir' is identical to or inside destination '$resolvedDestDir'."
        }
    }

    # Optional real foo_ui_webview2 component installation (runs before theme swap so locked/32-bit targets fail fast)
    $webView2JustInstalled = $false
    if ($InstallWebView2.IsPresent -or (-not [string]::IsNullOrWhiteSpace($ComponentPath))) {
        & $report 25 'Preparing foo_ui_webview2 component installation...'
        $compLog = {
            param([string]$Msg)
            & $report 40 $Msg
        }
        $null = Install-WebView2Component -ProfileRoot $profileRoot -ComponentPath $ComponentPath -FoobarDir $FoobarDir -OnLog $compLog
        $webView2JustInstalled = $true
    }

    New-Item -ItemType Directory -Force -Path $resolvedWebViewRoot | Out-Null

    $runId = [System.Guid]::NewGuid().ToString('N').Substring(0, 8)
    $stagingDir = Join-Path $resolvedWebViewRoot (".$resolvedThemeName.staging-$runId")
    $backupDir = Join-Path $resolvedWebViewRoot (".$resolvedThemeName.backup-$runId")

    try {
        if ($shouldBuildFromSource) {
            & $report 55 'Building Atelier UI from source...'
            $global:LASTEXITCODE = 0
            & $buildScriptPath -OutDir $stagingDir
            if ($LASTEXITCODE -ne 0) {
                throw "Build_UI.ps1 failed with exit code $LASTEXITCODE."
            }
        } else {
            & $report 65 ("Staging prebuilt Atelier files from {0}..." -f $resolvedPrebuiltDir)
            New-Item -ItemType Directory -Force -Path $stagingDir | Out-Null
            Copy-Item -LiteralPath (Join-Path $resolvedPrebuiltDir 'index.html') -Destination (Join-Path $stagingDir 'index.html') -Force
            Copy-Item -LiteralPath (Join-Path $resolvedPrebuiltDir 'assets') -Destination (Join-Path $stagingDir 'assets') -Recurse -Force
        }

        & $report 82 'Validating staged Atelier bundle...'
        Assert-ValidBuiltBundle -BundleDir $stagingDir

        & $report 90 ("Activating theme slot '{0}' (atomic swap)..." -f $resolvedThemeName)
        $hadExisting = Test-Path -LiteralPath $resolvedDestDir
        $movedToBackup = $false
        $movedStagingIn = $false

        try {
            if ($hadExisting) {
                Move-Item -LiteralPath $resolvedDestDir -Destination $backupDir -Force
                $movedToBackup = $true
            }
            Move-Item -LiteralPath $stagingDir -Destination $resolvedDestDir -Force
            $movedStagingIn = $true
        } catch {
            if (
                -not $movedStagingIn -and
                $movedToBackup -and
                (Test-Path -LiteralPath $backupDir) -and
                -not (Test-Path -LiteralPath $resolvedDestDir)
            ) {
                try {
                    Move-Item -LiteralPath $backupDir -Destination $resolvedDestDir -Force
                } catch {
                    Write-Warning "Rollback failed; previous installation preserved at: $backupDir"
                }
            }
            throw
        }

        if ($movedToBackup -and (Test-Path -LiteralPath $backupDir)) {
            Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    } finally {
        if (Test-Path -LiteralPath $stagingDir) {
            Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    $webViewInstalled = Test-WebView2Installed -ProfileRoot $profileRoot
    $foobarExe = Find-FoobarExecutable -ProfileRoot $profileRoot -FoobarDir $FoobarDir

    & $report 100 'Atelier installation completed.'

    return [PSCustomObject]@{
        DestDir               = $resolvedDestDir
        ProfileRoot           = $profileRoot
        WebViewRoot           = $resolvedWebViewRoot
        ThemeName             = $resolvedThemeName
        ThemeSelectionMode    = $themeSelectionMode
        WebViewInstalled      = $webViewInstalled
        WebView2JustInstalled = $webView2JustInstalled
        FoobarExePath         = $foobarExe
    }
}

function Select-FolderInteractive {
    param(
        [string]$Description = 'Select your foobar2000 portable folder (or profile folder)',
        [string]$InitialDirectory = ''
    )

    $selectedPath = $null
    $usedGui = $false

    try {
        if ([System.Threading.Thread]::CurrentThread.ApartmentState -eq [System.Threading.ApartmentState]::STA) {
            Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
            [System.Windows.Forms.Application]::EnableVisualStyles()

            $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
            try {
                $dialog.Description = $Description
                $dialog.ShowNewFolderButton = $false
                if ($InitialDirectory -and (Test-Path -LiteralPath $InitialDirectory -PathType Container)) {
                    $dialog.SelectedPath = $InitialDirectory
                }

                $owner = New-Object System.Windows.Forms.Form
                try {
                    $owner.TopMost = $true
                    $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
                    $owner.Width = 0
                    $owner.Height = 0
                    $owner.ShowInTaskbar = $false
                    $result = $dialog.ShowDialog($owner)
                } finally {
                    $owner.Dispose()
                }

                $usedGui = $true
                if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
                    $selectedPath = $dialog.SelectedPath
                } else {
                    return $null
                }
            } finally {
                $dialog.Dispose()
            }
        }
    } catch {
        $usedGui = $false
    }

    if (-not $usedGui) {
        Write-Host 'Visual folder picker is unavailable in this environment.' -ForegroundColor Yellow
        $typed = Read-Host 'Enter the path to your foobar2000 folder (portable root or profile folder)'
        if (-not [string]::IsNullOrWhiteSpace($typed)) {
            $selectedPath = $typed.Trim().Trim('"')
        }
    }

    return $selectedPath
}

function Select-ComponentFileInteractive {
    $selectedFile = $null
    $usedGui = $false

    try {
        if ([System.Threading.Thread]::CurrentThread.ApartmentState -eq [System.Threading.ApartmentState]::STA) {
            Add-Type -AssemblyName PresentationFramework -ErrorAction Stop
            $dialog = New-Object Microsoft.Win32.OpenFileDialog
            $dialog.Title = 'Select foo_ui_webview2 (.fb2k-component)'
            $dialog.Filter = 'foobar2000 Component (*.fb2k-component)|*.fb2k-component|All Files (*.*)|*.*'
            $dialog.CheckFileExists = $true
            $dialog.Multiselect = $false
            if ($env:USERPROFILE) {
                $downloadsDir = Join-Path $env:USERPROFILE 'Downloads'
                if (Test-Path -LiteralPath $downloadsDir -PathType Container) {
                    $dialog.InitialDirectory = $downloadsDir
                }
            }

            $usedGui = $true
            if ($dialog.ShowDialog() -eq $true) {
                $selectedFile = $dialog.FileName
            } else {
                return $null
            }
        }
    } catch {
        $usedGui = $false
    }

    if (-not $usedGui) {
        Write-Host 'Visual file picker is unavailable in this environment.' -ForegroundColor Yellow
        $typed = Read-Host 'Enter full path to the .fb2k-component file (or press Enter to skip)'
        if (-not [string]::IsNullOrWhiteSpace($typed)) {
            $selectedFile = $typed.Trim().Trim('"')
        }
    }

    return $selectedFile
}

function Resolve-InteractiveTargetDir {
    $standardProfile = Get-DetectedStandardProfile

    if ($standardProfile) {
        Write-Host ''
        Write-Host 'Detected standard foobar2000 profile:' -ForegroundColor Cyan
        Write-Host "  $standardProfile"
        Write-Host ''
        Write-Host '  [1] Install into the detected standard profile (Recommended)'
        Write-Host '  [2] Choose another folder (e.g. portable foobar2000)'
        $choice = Read-Host 'Select an option [1/2] (press Enter for 1)'
        if ([string]::IsNullOrWhiteSpace($choice) -or $choice.Trim() -eq '1') {
            return $standardProfile
        }
        if ($choice.Trim() -ne '2') {
            throw "Invalid selection '$choice'. Please enter 1 or 2."
        }
    } else {
        Write-Host ''
        Write-Host 'No standard foobar2000 profile was detected in %APPDATA%.' -ForegroundColor Yellow
        Write-Host 'Please select your portable foobar2000 folder (or profile folder)...' -ForegroundColor Cyan
    }

    $picked = Select-FolderInteractive -Description 'Select your foobar2000 portable folder (containing foobar2000.exe) or profile folder'
    if ([string]::IsNullOrWhiteSpace($picked)) {
        throw 'Installation cancelled: no foobar2000 folder was selected.'
    }

    return $picked
}

# Stop here when dot-sourced as a library by the WPF GUI or background runspace
if ($LoadFunctionsOnly.IsPresent) {
    return
}

# Determine execution mode (CLI/CI never opens a GUI or interactive prompt)
$CanOpenUi = (
    (-not $NonInteractive.IsPresent) -and
    ([string]::IsNullOrWhiteSpace($TargetDir)) -and
    ($env:CI -ne 'true') -and
    ([Environment]::UserInteractive)
)

$IsGuiMode = $Gui.IsPresent -and $CanOpenUi
$IsInteractiveMode = $Interactive.IsPresent -and (-not $IsGuiMode) -and $CanOpenUi

if ($IsGuiMode) {
    $guiScript = Join-Path $script:RootDir 'scripts\InstallGui.ps1'
    if (-not (Test-Path -LiteralPath $guiScript -PathType Leaf)) {
        throw "GUI module not found at: $guiScript"
    }
    if ([System.Threading.Thread]::CurrentThread.ApartmentState -ne [System.Threading.ApartmentState]::STA) {
        throw 'WPF installer requires STA mode. Launch Install.cmd or run: powershell.exe -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File Install.ps1 -Gui'
    }
    . $guiScript
    Show-AtelierInstallerGui -InstallScriptPath $script:InstallScriptPath -RootDir $script:RootDir -UsePrebuilt:$UsePrebuilt
    return
}

Write-Host '=== Atelier for foobar2000 - Installer ===' -ForegroundColor Cyan

$EffectiveTargetDir = $TargetDir
$EffectiveInstallWebView2 = $InstallWebView2.IsPresent
$EffectiveComponentPath = $ComponentPath

if ($IsInteractiveMode) {
    $EffectiveTargetDir = Resolve-InteractiveTargetDir
    $preview = Inspect-FoobarTarget -InputPath $EffectiveTargetDir -ExplicitThemeName $ThemeName
    if ($preview.IsValid -and (-not $preview.WebView2Installed) -and (-not $EffectiveInstallWebView2) -and [string]::IsNullOrWhiteSpace($EffectiveComponentPath)) {
        Write-Host ''
        Write-Host 'foo_ui_webview2 was not detected in this profile.' -ForegroundColor Yellow
        Write-Host '  [1] Download & install latest foo_ui_webview2 from GitHub (Recommended)'
        Write-Host '  [2] Install from a local .fb2k-component file'
        Write-Host '  [3] Skip for now (install Atelier theme only)'
        $wvChoice = Read-Host 'Select an option [1/2/3] (press Enter for 1)'
        if ([string]::IsNullOrWhiteSpace($wvChoice) -or $wvChoice.Trim() -eq '1') {
            $EffectiveInstallWebView2 = $true
        } elseif ($wvChoice.Trim() -eq '2') {
            $pickedComp = Select-ComponentFileInteractive
            if (-not [string]::IsNullOrWhiteSpace($pickedComp)) {
                $EffectiveComponentPath = $pickedComp
            }
        }
    }
}

$installResult = Invoke-AtelierInstallation `
    -TargetDir $EffectiveTargetDir `
    -ThemeName $ThemeName `
    -UsePrebuilt:$UsePrebuilt `
    -InstallWebView2:$EffectiveInstallWebView2 `
    -ComponentPath $EffectiveComponentPath

Write-Host ''
Write-Host 'Atelier installed successfully into:' -ForegroundColor Green
Write-Host "  $($installResult.DestDir)"
Write-Host ''

if ($installResult.WebView2JustInstalled) {
    Write-Host 'foo_ui_webview2 was installed into user-components-x64\foo_ui_webview2.' -ForegroundColor Green
    Write-Host ''
} elseif (-not $installResult.WebViewInstalled) {
    Write-Host 'Note: foo_ui_webview2 was not detected in this profile.' -ForegroundColor Yellow
    Write-Host 'Download the latest release from: https://github.com/NereaFantasia/foo_ui_webview2/releases' -ForegroundColor Yellow
    Write-Host 'Or re-run with -InstallWebView2 (or -ComponentPath "<file>.fb2k-component").' -ForegroundColor Yellow
    Write-Host ''
}

Write-Host 'Next steps in foobar2000:' -ForegroundColor Cyan
if ($installResult.ThemeSelectionMode -eq 'auto-default') {
    Write-Host '  Atelier was installed as the default WebView2 UI theme (no prior default theme detected).' -ForegroundColor Gray
    Write-Host '  1. Choose WebView2 UI when foobar2000 prompts (or Preferences -> Display -> User Interface Module -> WebView2 UI).'
    Write-Host '  2. Restart foobar2000 - Atelier will open automatically (or press F5 if already active).'
} elseif ($installResult.ThemeSelectionMode -eq 'auto-atelier') {
    Write-Host '  An existing "default" theme was detected and left untouched.' -ForegroundColor Yellow
    Write-Host '  1. Choose WebView2 UI when foobar2000 prompts (or Preferences -> Display -> User Interface Module -> WebView2 UI).'
    Write-Host '  2. Press Ctrl + P -> Display -> WebView2 UI -> select "atelier".' -ForegroundColor Green
    Write-Host '  3. Restart foobar2000 (or press F5 if already active).'
} else {
    Write-Host '  1. Choose WebView2 UI when foobar2000 prompts (or Preferences -> Display -> User Interface Module -> WebView2 UI).'
    Write-Host ("  2. Press Ctrl + P -> Display -> WebView2 UI -> select `"{0}`"." -f $installResult.ThemeName)
    Write-Host '  3. Restart foobar2000 (or press F5 if already active).'
}

if ($IsInteractiveMode) {
    Write-Host ''
    Read-Host 'Press Enter to close...' | Out-Null
}
