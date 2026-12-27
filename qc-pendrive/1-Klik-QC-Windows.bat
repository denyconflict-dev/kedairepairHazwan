@echo off
title KiraKedai - 1-Klik Auto QC Diagnostic (Windows)
color 0A
echo ====================================================================
echo   KIRAKEDAI - SISTEM UJIAN KUALITI (QC) ^& DIAGNOSTIK PERKAKASAN
echo   Sedang mengimbas Bateri, SSD SMART, RAM, CPU, GPU, WiFi ^& Driver...
echo   Sila tunggu 3 - 6 saat (Tidak mengubah sebarang fail pelanggan).
echo ====================================================================
echo.

set "SCRIPT_DIR=%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%SCRIPT_DIR%' -Recurse -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%scripts\scan-windows.ps1"

if %ERRORLEVEL% NEQ 0 (
    color 0C
    echo.
    echo [RALAT] Imbasan menghadapi masalah. Sila semak mesej di atas.
    pause
)
exit /b 0
