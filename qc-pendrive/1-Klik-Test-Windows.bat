@echo off
title Hazwan Hamid (www.okcsjb.com) - 1-Klik PC ^& Laptop Diagnostic
color 0A

set "SCRIPT_DIR=%~dp0"

:: Semak jika sudah berjalan sebagai Administrator
net session >nul 2>&1
if %ERRORLEVEL% EQU 0 goto :RUN_SCAN

:: Cuba minta akses Administrator sekali supaya bacaan S.M.A.R.T. SSD (Health %, Suhu, Jam Guna) penuh.
:: Jika pengguna klik "No", skrip automatik teruskan dalam mod biasa tanpa gagal.
if /I "%~1"=="--elevated" goto :RUN_SCAN
if /I "%~1"=="--no-elevate" goto :RUN_SCAN

echo Meminta kebenaran bacaan sensor penuh S.M.A.R.T. SSD (Sila klik Yes pada tetingkap UAC)...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { Start-Process -FilePath '%~f0' -ArgumentList '--elevated' -Verb RunAs -ErrorAction Stop; exit 0 } catch { exit 1 }"
if %ERRORLEVEL% EQU 0 exit /b 0

echo.
echo [INFO] Meneruskan imbasan dalam mod pengguna biasa (Tanpa Admin)...

:RUN_SCAN
cls
echo ====================================================================
echo   ALAT DIAGNOSTIK ^& UJIAN PERKAKASAN KOMPUTER / LAPTOP (PERCUMA)
echo   Dibangunkan oleh: Hazwan Hamid  ^|  www.okcsjb.com
echo --------------------------------------------------------------------
echo   Sedang mengimbas Bateri, SSD Health %% ^& Speed Test, RAM, WiFi...
echo   Sila tunggu 4 - 7 saat (Selamat ^& tiada perisian dipasang).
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
