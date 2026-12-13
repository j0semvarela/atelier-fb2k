@echo off
setlocal
title Atelier for foobar2000 - Installer

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install.ps1" -Interactive %*
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
    echo.
    echo ====================================================================
    echo  Atelier installation failed with exit code %EXIT_CODE%.
    echo  Please review the error message above before closing this window.
    echo ====================================================================
    echo.
    pause
    exit /b %EXIT_CODE%
)

exit /b 0
