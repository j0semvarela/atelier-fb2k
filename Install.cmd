@echo off
setlocal

if not "%~1"=="" goto :cli

powershell.exe -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0Install.ps1" -Gui
set "ATELIER_EXIT=%ERRORLEVEL%"
if not "%ATELIER_EXIT%"=="0" (
    echo [Atelier Installer] Failed with exit code %ATELIER_EXIT%. See "%TEMP%\atelier-installer-error.log" for details. 1>&2
)
exit /b %ATELIER_EXIT%

:cli
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install.ps1" %*
exit /b %ERRORLEVEL%
