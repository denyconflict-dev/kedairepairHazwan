@echo off
title KiraKedai - 1-Klik Auto QC Diagnostic (Windows)
color 0A

set "SCRIPT_DIR=%~dp0"

:: Semak jika sudah berjalan sebagai Administrator
net session >nul 2>&1
if %ERRORLEVEL% EQU 0 goto :RUN_SCAN

:: Cuba minta akses Administrator sekali supaya bacaan S.M.A.R.T. SSD (Health %, Suhu, Power-On Hours) penuh.
:: Jika staff klik "No" atau tiada password Admin, skrip automatik teruskan dalam mod biasa tanpa gagal!
if /I "%~1"=="--elevated" goto :RUN_SCAN
if /I "%~1"=="--no-elevate" goto :RUN_SCAN

echo Meminta kebenaran bacaan sensor S.M.A.R.T. SSD penuh (Klik Yes pada tetingkap UAC)...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { Start-Process -FilePath '%~f0' -ArgumentList '--elevated' -Verb RunAs -ErrorAction Stop; exit 0 } catch { exit 1 }"
if %ERRORLEVEL% EQU 0 exit /b 0

echo.
echo [INFO] Meneruskan imbasan dalam mod pengguna biasa (Tanpa Admin)...

:RUN_SCAN
cls
echo ====================================================================
echo   KIRAKEDAI - SISTEM UJIAN KUALITI (QC) ^& DIAGNOSTIK PERKAKASAN
echo   Mengimbas Bateri, SSD Health %% ^& Speed Test, RAM, WiFi ^& USB...
echo   Sila tunggu 4 - 7 saat (Tidak mengubah sebarang fail pelanggan).
echo ====================================================================
echo.

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%SCRIPT_DIR%' -Recurse -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%scripts\scan-windows.ps1"

if %ERRORLEVEL% NEQ 0 (
    color 0C
    echo.
    echo [RALAT] Imbasan menghadapi masalah. Sila semak mesej di atas.
    pause
)
exit /b 0
