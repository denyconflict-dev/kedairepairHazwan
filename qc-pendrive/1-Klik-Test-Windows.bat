@echo off
title Hazwan Hamid (www.okcsjb.com) - 1-Klik PC ^& Laptop Diagnostic
color 0A

set "SCRIPT_DIR=%~dp0"
set "HH_SELF=%~f0"

:: Semak jika sudah berjalan sebagai Administrator
net session >nul 2>&1
if %ERRORLEVEL% EQU 0 goto :RUN_SCAN

:: Cuba minta akses Administrator sekali supaya bacaan S.M.A.R.T. SSD (Health %, Suhu, Jam Guna) penuh.
:: Jika pengguna klik "No", skrip automatik teruskan dalam mod biasa tanpa gagal.
if /I "%~1"=="--elevated" goto :RUN_SCAN
if /I "%~1"=="--no-elevate" goto :RUN_SCAN

set "HH_RUNNER=%~f0"
if not exist "%SCRIPT_DIR%scripts\scan-windows.ps1" (
    copy /Y "%~f0" "%TEMP%\HazwanHamid-1Klik-Diagnostic.bat" >nul 2>&1
    if exist "%TEMP%\HazwanHamid-1Klik-Diagnostic.bat" set "HH_RUNNER=%TEMP%\HazwanHamid-1Klik-Diagnostic.bat"
)

echo Meminta kebenaran bacaan sensor penuh S.M.A.R.T. SSD (Sila klik Yes pada tetingkap UAC)...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { Start-Process -FilePath $env:HH_RUNNER -ArgumentList '--elevated' -Verb RunAs -ErrorAction Stop; exit 0 } catch { exit 1 }"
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

if exist "%SCRIPT_DIR%scripts\scan-windows.ps1" goto :RUN_EXTERNAL_PS1

:RUN_EMBEDDED_PS1
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$raw = [System.IO.File]::ReadAllText($env:HH_SELF, [System.Text.Encoding]::UTF8); $m = ':: === ' + '__HH_EMBEDDED_PS1__' + ' ==='; $idx = $raw.LastIndexOf($m); if ($idx -lt 0) { exit 2 }; $ps = $raw.Substring($idx + $m.Length).TrimStart([char]0xFEFF, [char]13, [char]10); [System.IO.File]::WriteAllText((Join-Path $env:TEMP 'hh_scan_windows.ps1'), $ps, (New-Object System.Text.UTF8Encoding($true)))"
if %ERRORLEVEL% NEQ 0 goto :SCAN_ERR
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\hh_scan_windows.ps1"
if %ERRORLEVEL% NEQ 0 goto :SCAN_ERR
exit /b 0

:RUN_EXTERNAL_PS1
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "if (Get-Command Unblock-File -ErrorAction SilentlyContinue) { Get-ChildItem -Path $env:SCRIPT_DIR -Recurse -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue }"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%scripts\scan-windows.ps1"
if %ERRORLEVEL% NEQ 0 goto :SCAN_ERR
exit /b 0

:SCAN_ERR
color 0C
echo.
echo [RALAT] Imbasan menghadapi masalah. Sila semak mesej di atas.
pause
exit /b 1

:: === __HH_EMBEDDED_PS1__ ===
# =============================================================================
# Hazwan Hamid (www.okcsjb.com) — Free 1-Click PC & Laptop Hardware Diagnostic
# Compatible with Windows 7, 8, 8.1, 10 & 11 (PowerShell 2.0 - 7+)
# =============================================================================

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$HasCim = ($env:HH_FORCE_PS2 -ne "1") -and ($null -ne (Get-Command Get-CimInstance -ErrorAction SilentlyContinue))
$HasNativeJson = ($env:HH_FORCE_PS2 -ne "1") -and ($null -ne (Get-Command ConvertTo-Json -ErrorAction SilentlyContinue))

function Get-HwQuery {
    param([string]$ClassName, [string]$Namespace = "root\cimv2", [string]$Filter = "")
    try {
        if ($HasCim) {
            if ($Filter) { return Get-CimInstance -Namespace $Namespace -ClassName $ClassName -Filter $Filter -ErrorAction Stop }
            return Get-CimInstance -Namespace $Namespace -ClassName $ClassName -ErrorAction Stop
        } else {
            if ($Filter) { return Get-WmiObject -Namespace $Namespace -Class $ClassName -Filter $Filter -ErrorAction Stop }
            return Get-WmiObject -Namespace $Namespace -Class $ClassName -ErrorAction Stop
        }
    } catch { return $null }
}

function ConvertTo-JsonPS2 {
    param($Obj)
    if ($null -eq $Obj) { return "null" }
    if ($Obj -is [bool]) { if ($Obj) { return "true" } else { return "false" } }
    if ($Obj -is [int] -or $Obj -is [long] -or $Obj -is [double] -or $Obj -is [decimal] -or $Obj -is [byte] -or $Obj -is [single]) {
        return ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0}", $Obj))
    }
    if ($Obj -is [string] -or $Obj -is [char]) {
        $str = ([string]$Obj).Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n').Replace("`t", '\t')
        return '"' + $str + '"'
    }
    if ($Obj -is [System.Collections.IDictionary]) {
        $pairs = @()
        foreach ($k in $Obj.Keys) {
            $ks = ([string]$k).Replace('\', '\\').Replace('"', '\"')
            $pairs += ('"' + $ks + '":' + (ConvertTo-JsonPS2 $Obj[$k]))
        }
        return '{' + ($pairs -join ',') + '}'
    }
    if ($Obj -is [System.Collections.IEnumerable]) {
        $items = @()
        foreach ($el in $Obj) { $items += (ConvertTo-JsonPS2 $el) }
        return '[' + ($items -join ',') + ']'
    }
    $s2 = ([string]$Obj).Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n').Replace("`t", '\t')
    return '"' + $s2 + '"'
}

function ConvertTo-JsonSafe {
    param($InputObj, [switch]$Compress)
    if ($HasNativeJson) {
        if ($Compress) { return ($InputObj | ConvertTo-Json -Depth 8 -Compress) }
        return ($InputObj | ConvertTo-Json -Depth 8)
    }
    return (ConvertTo-JsonPS2 $InputObj)
}

$ScriptDir          = Split-Path -Parent $MyInvocation.MyCommand.Definition
$RootDir            = Split-Path -Parent $ScriptDir
$TemplateFile       = Join-Path $RootDir "templates\diagnostic-template.html"
$HasOfflineTemplate = Test-Path $TemplateFile
$ReportsDir         = Join-Path $RootDir "Reports"

if ($HasOfflineTemplate -and -not (Test-Path $ReportsDir)) {
    New-Item -ItemType Directory -Path $ReportsDir -Force | Out-Null
}

$isAdmin = $false
try {
    $currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    $isAdmin = $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch {}

Write-Host "  [1/6] Mengimbas Sistem, Model, Motherboard & Lesen Windows..." -ForegroundColor Cyan
$cs    = Get-HwQuery -ClassName "Win32_ComputerSystem"
$bios  = Get-HwQuery -ClassName "Win32_BIOS"
$board = Get-HwQuery -ClassName "Win32_BaseBoard" | Select-Object -First 1
$os    = Get-HwQuery -ClassName "Win32_OperatingSystem"
$enc   = Get-HwQuery -ClassName "Win32_SystemEnclosure" | Select-Object -First 1

$invalidStrings = @("Default string", "To be filled by O.E.M.", "System Product Name", "System Serial Number", "System Manufacturer", "None", "N/A", "OEM", "0")

function Test-ValidHwString {
    param([string]$Val)
    if ($null -eq $Val -or ([string]$Val).Trim().Length -eq 0) { return $false }
    $t = $Val.Trim()
    foreach ($bad in $invalidStrings) {
        if ($t -ieq $bad) { return $false }
    }
    return $true
}

$manufacturer = if (Test-ValidHwString $cs.Manufacturer) { $cs.Manufacturer.Trim() } elseif ($board -and (Test-ValidHwString $board.Manufacturer)) { $board.Manufacturer.Trim() } else { "Custom PC" }
$model        = if (Test-ValidHwString $cs.Model) { $cs.Model.Trim() } elseif ($board -and (Test-ValidHwString $board.Product)) { $board.Product.Trim() } else { "Windows PC" }
$serialNo     = if (Test-ValidHwString $bios.SerialNumber) { $bios.SerialNumber.Trim() } elseif ($board -and (Test-ValidHwString $board.SerialNumber)) { $board.SerialNumber.Trim() } else { "Custom PC (Tiada S/N OEM)" }
$biosVer      = if ($bios.SMBIOSBIOSVersion) { ($bios.SMBIOSBIOSVersion).Trim() } else { "-" }

$deviceType  = "PC / Komputer"
$laptopTypes = @(8, 9, 10, 11, 14, 30, 31, 32)
$aioTypes    = @(13)
if ($enc -and $enc.ChassisTypes) {
    foreach ($ct in $enc.ChassisTypes) {
        if ($laptopTypes -contains [int]$ct) { $deviceType = "Laptop / Notebook"; break }
        if ($aioTypes -contains [int]$ct)    { $deviceType = "All-in-One PC"; break }
        $deviceType = "Desktop PC"
    }
}

$osActivated = "Tidak Diketahui"
try {
    $lic = Get-HwQuery -ClassName "SoftwareLicensingProduct" -Filter "ApplicationID='55c92734-d682-4d71-983e-d6ec3f16059f' AND PartialProductKey IS NOT NULL" |
           Where-Object { $_.LicenseStatus -eq 1 } | Select-Object -First 1
    if ($lic) { $osActivated = "Aktif (Original / Activated)" } else { $osActivated = "Belum Aktif (Not Activated)" }
} catch {}

$uptimeStr = "-"
if ($os -and $os.LastBootUpTime) {
    try {
        $bootDt = if ($os.LastBootUpTime -is [DateTime]) { $os.LastBootUpTime } else { [Management.ManagementDateTimeConverter]::ToDateTime([string]$os.LastBootUpTime) }
        $span = (Get-Date) - $bootDt
        $uptimeStr = "{0} hari, {1} jam, {2} min" -f [int]$span.Days, [int]$span.Hours, [int]$span.Minutes
    } catch {}
}

Write-Host "  [2/6] Mengimbas CPU, Grafik (GPU) & Memori RAM..." -ForegroundColor Cyan
$cpuObj  = Get-HwQuery -ClassName "Win32_Processor" | Select-Object -First 1
$cpuName = if ($cpuObj.Name) { ($cpuObj.Name -replace '\s+', ' ').Trim() } else { "Processor" }

$gpuList = @()
$gpus = Get-HwQuery -ClassName "Win32_VideoController"
foreach ($g in $gpus) {
    $res = "-"
    if ($g.CurrentHorizontalResolution -and $g.CurrentVerticalResolution) {
        $hz  = if ($g.CurrentRefreshRate) { " @ $($g.CurrentRefreshRate)Hz" } else { "" }
        $res = "$($g.CurrentHorizontalResolution) x $($g.CurrentVerticalResolution)$hz"
    }
    $vramGb = $null
    if ($g.AdapterRAM -and [double]$g.AdapterRAM -gt 0) {
        $vramGb = [math]::Round(([double]$g.AdapterRAM / 1GB), 1)
    }
    $gpuList += @{
        name           = if ($g.Name) { ($g.Name).Trim() } else { "Display Adapter" }
        driver_version = if ($g.DriverVersion) { $g.DriverVersion } else { "-" }
        vram_gb        = $vramGb
        resolution     = $res
    }
}

$memArray      = Get-HwQuery -ClassName "Win32_PhysicalMemoryArray" | Select-Object -First 1
$memSticks     = @(Get-HwQuery -ClassName "Win32_PhysicalMemory")
$totalRamBytes = if ($cs.TotalPhysicalMemory) { [double]$cs.TotalPhysicalMemory } else { 0 }
$ramModules    = @()
$stickSumBytes = 0

foreach ($m in $memSticks) {
    $capBytes = if ($m.Capacity) { [double]$m.Capacity } else { 0 }
    $stickSumBytes += $capBytes
    $capGb = if ($capBytes -gt 0) { [math]::Round($capBytes / 1GB, 1) } else { 0 }
    $spd   = if ($m.ConfiguredClockSpeed) { "$($m.ConfiguredClockSpeed)MHz" } elseif ($m.Speed) { "$($m.Speed)MHz" } else { "" }

    $ramType = ""
    $memCode = if ($m.SMBIOSMemoryType) { [int]$m.SMBIOSMemoryType } elseif ($m.MemoryType) { [int]$m.MemoryType } else { 0 }
    switch ($memCode) {
        20 { $ramType = "DDR" }
        21 { $ramType = "DDR2" }
        22 { $ramType = "DDR2" }
        24 { $ramType = "DDR3" }
        26 { $ramType = "DDR4" }
        34 { $ramType = "DDR5" }
        30 { $ramType = "LPDDR4" }
        35 { $ramType = "LPDDR5" }
    }
    $ramModules += @{
        capacity_gb  = $capGb
        type         = $ramType
        speed        = $spd
        manufacturer = if ($m.Manufacturer) { ($m.Manufacturer).Trim() } else { "" }
    }
}

$bestTotalGb = if ($stickSumBytes -gt 0) { [math]::Round($stickSumBytes / 1GB, 0) } elseif ($totalRamBytes -gt 0) { [math]::Round($totalRamBytes / 1GB, 0) } else { 0 }
$slotsTotal  = if ($memArray -and $memArray.MemoryDevices) { [int]$memArray.MemoryDevices } else { "-" }
$slotsUsed   = if ($memSticks.Count -gt 0) { $memSticks.Count } else { "-" }

Write-Host "  [3/6] Mengimbas Kesihatan Bateri (Design vs Full Capacity & Cycle Count)..." -ForegroundColor Cyan
$winBat       = Get-HwQuery -ClassName "Win32_Battery" | Select-Object -First 1
$hasBattery   = $false
$designCapMwh = 0
$fullCapMwh   = 0
$cycleCount   = $null
$chargePct    = $null
$acConnected  = $null
$batStatusTxt = "Tiada Bateri"

$tempXml = Join-Path $env:TEMP ("hh_bat_" + [guid]::NewGuid().ToString("N") + ".xml")
try {
    & powercfg.exe /batteryreport /xml /output "$tempXml" 2>&1 | Out-Null
    if (Test-Path $tempXml) {
        [xml]$bxml = [System.IO.File]::ReadAllText($tempXml)
        $bNode = $bxml.BatteryReport.Batteries.Battery | Select-Object -First 1
        if ($bNode) {
            $hasBattery = $true
            if ($bNode.DesignCapacity)     { $designCapMwh = [double]$bNode.DesignCapacity }
            if ($bNode.FullChargeCapacity) { $fullCapMwh   = [double]$bNode.FullChargeCapacity }
            if ($bNode.CycleCount -and [int]$bNode.CycleCount -gt 0) { $cycleCount = [int]$bNode.CycleCount }
        }
        Remove-Item -Path $tempXml -Force -ErrorAction SilentlyContinue
    }
} catch {
    if (Test-Path $tempXml) { Remove-Item -Path $tempXml -Force -ErrorAction SilentlyContinue }
}

if ($winBat) {
    $hasBattery = $true
    if ($null -ne $winBat.EstimatedChargeRemaining) { $chargePct = [int]$winBat.EstimatedChargeRemaining }
    if ($winBat.BatteryStatus) {
        $acConnected = ($winBat.BatteryStatus -ne 1)
        switch ([int]$winBat.BatteryStatus) {
            1 { $batStatusTxt = "Sedang Guna Bateri (Discharging)" }
            2 { $batStatusTxt = "Pengecas Tersambung (AC / Charging)" }
            3 { $batStatusTxt = "Penuh (Fully Charged)" }
            default { $batStatusTxt = "Normal" }
        }
    }
}

try {
    $wmiStatic = Get-HwQuery -Namespace "root\WMI" -ClassName "BatteryStaticData" | Select-Object -First 1
    $wmiFull   = Get-HwQuery -Namespace "root\WMI" -ClassName "BatteryFullChargedCapacity" | Select-Object -First 1
    $wmiCycle  = Get-HwQuery -Namespace "root\WMI" -ClassName "BatteryCycleCount" | Select-Object -First 1
    $wmiStat   = Get-HwQuery -Namespace "root\WMI" -ClassName "BatteryStatus" | Select-Object -First 1

    if ($wmiStatic -and $designCapMwh -le 0 -and $wmiStatic.DesignedCapacity) {
        $hasBattery   = $true
        $designCapMwh = [double]$wmiStatic.DesignedCapacity
    }
    if ($wmiFull -and $fullCapMwh -le 0 -and $wmiFull.FullChargedCapacity) {
        $fullCapMwh = [double]$wmiFull.FullChargedCapacity
    }
    if ($wmiCycle -and $null -eq $cycleCount -and $wmiCycle.CycleCount -gt 0) {
        $cycleCount = [int]$wmiCycle.CycleCount
    }
    if ($wmiStat) {
        $acConnected = [bool]$wmiStat.PowerOnline
        if ($wmiStat.Charging) { $batStatusTxt = "Sedang Mengecas (Charging)" }
        elseif ($wmiStat.PowerOnline) { $batStatusTxt = "Pengecas AC Tersambung" }
        elseif ($wmiStat.Discharging) { $batStatusTxt = "Guna Kuasa Bateri" }
    }
} catch {}

$healthPct = $null
if ($hasBattery -and $designCapMwh -gt 0 -and $fullCapMwh -gt 0) {
    $healthPct = [math]::Round(($fullCapMwh / $designCapMwh) * 100, 1)
    if ($healthPct -gt 105) { $healthPct = 100 }
}

$batteryObj = @{
    has_battery          = $hasBattery
    charge_percent       = $chargePct
    ac_connected         = $acConnected
    design_capacity      = if ($designCapMwh -gt 0) { "$([math]::Round($designCapMwh)) mWh" } else { "-" }
    full_charge_capacity = if ($fullCapMwh -gt 0)   { "$([math]::Round($fullCapMwh)) mWh" }   else { "-" }
    health_percent       = $healthPct
    cycle_count          = $cycleCount
    status               = $batStatusTxt
    condition            = if ($healthPct -ge 78) { "Normal / Baik" } elseif ($healthPct -ge 55) { "Sederhana (Haus)" } elseif ($null -ne $healthPct) { "Lemah (Disaran Tukar)" } else { $batStatusTxt }
}

Write-Host "  [4/6] Menguji Kesihatan SSD/HDD (Health %) & Kelajuan Baca/Tulis (Performance %)..." -ForegroundColor Cyan

function Invoke-DiskSpeedBenchmark {
    param([string]$TargetFolder)
    $res = @{ read_mbs = 0; write_mbs = 0 }
    $benchFile  = Join-Path $TargetFolder ("hh_diskbench_" + [guid]::NewGuid().ToString("N") + ".tmp")
    $chunkSize  = 4194304
    $chunks     = 8
    $totalBytes = [double]($chunkSize * $chunks)
    $buffer     = New-Object byte[] $chunkSize
    (New-Object System.Random).NextBytes($buffer)

    try {
        $swWrite = [System.Diagnostics.Stopwatch]::StartNew()
        $fsW = New-Object System.IO.FileStream($benchFile, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None, $chunkSize, [System.IO.FileOptions]::WriteThrough)
        for ($i = 0; $i -lt $chunks; $i++) {
            $fsW.Write($buffer, 0, $chunkSize)
        }
        $fsW.Flush($true)
        $fsW.Close()
        $swWrite.Stop()
        if ($swWrite.Elapsed.TotalSeconds -gt 0) {
            $res.write_mbs = [int][math]::Round(($totalBytes / 1MB) / $swWrite.Elapsed.TotalSeconds, 0)
        }

        $readBuf = New-Object byte[] $chunkSize
        $noBufOpts = [System.IO.FileOptions]0x20000000
        try {
            $swRead = [System.Diagnostics.Stopwatch]::StartNew()
            $fsR = New-Object System.IO.FileStream($benchFile, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read, $chunkSize, $noBufOpts)
            while ($fsR.Read($readBuf, 0, $chunkSize) -gt 0) {}
            $fsR.Close()
            $swRead.Stop()
            if ($swRead.Elapsed.TotalSeconds -gt 0) {
                $res.read_mbs = [int][math]::Round(($totalBytes / 1MB) / $swRead.Elapsed.TotalSeconds, 0)
            }
        } catch {
            $swRead = [System.Diagnostics.Stopwatch]::StartNew()
            $fsR = New-Object System.IO.FileStream($benchFile, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read, $chunkSize, [System.IO.FileOptions]::SequentialScan)
            while ($fsR.Read($readBuf, 0, $chunkSize) -gt 0) {}
            $fsR.Close()
            $swRead.Stop()
            if ($swRead.Elapsed.TotalSeconds -gt 0) {
                $res.read_mbs = [int][math]::Round(($totalBytes / 1MB) / $swRead.Elapsed.TotalSeconds, 0)
            }
        }
    } catch {} finally {
        if (Test-Path $benchFile) { Remove-Item -Path $benchFile -Force -ErrorAction SilentlyContinue }
    }
    return $res
}

$sysBench = Invoke-DiskSpeedBenchmark -TargetFolder $env:TEMP

$rawSmartHealthMap = @{}
try {
    $smartDataList = @(Get-HwQuery -Namespace "root\WMI" -ClassName "MSStorageDriver_FailurePredictData")
    foreach ($sd in $smartDataList) {
        $bytes = $sd.VendorSpecific
        if ($bytes -and $bytes.Length -ge 362) {
            $lifePct = $null
            $realloc = 0
            for ($offset = 2; $offset -le 350; $offset += 12) {
                $attrId  = [int]$bytes[$offset]
                if ($attrId -eq 0) { continue }
                $normVal = [int]$bytes[$offset + 3]
                $rawLow  = [int]$bytes[$offset + 5] + ([int]$bytes[$offset + 6] * 256)
                if ((@(177, 231, 233) -contains $attrId) -and $normVal -gt 0 -and $normVal -le 100) {
                    $lifePct = $normVal
                } elseif ($attrId -eq 202 -and $rawLow -ge 0 -and $rawLow -le 100 -and $null -eq $lifePct) {
                    $lifePct = 100 - $rawLow
                }
                if (@(5, 197, 198) -contains $attrId) {
                    $realloc += $rawLow
                }
            }
            if ($null -eq $lifePct) {
                $lifePct = if ($realloc -eq 0) { 100 } elseif ($realloc -lt 10) { 80 } else { 45 }
            } elseif ($realloc -gt 0 -and $lifePct -gt 75) {
                $lifePct = 75
            }
            $rawSmartHealthMap[$sd.InstanceName] = @{ health_pct = $lifePct; bad_sectors = $realloc }
        }
    }
} catch {}

function Get-PerformanceScore {
    param([string]$DriveType, [int]$ReadMbs, [int]$WriteMbs)
    $peak = [math]::Max($ReadMbs, $WriteMbs)
    if ($peak -le 0) { return @{ pct = 100; label = "Normal" } }
    if ($DriveType -match "NVMe") {
        if ($peak -ge 900)  { return @{ pct = 100; label = "Sangat Pantas (NVMe Optimal)" } }
        if ($peak -ge 500)  { return @{ pct = 94;  label = "Pantas (NVMe Baik)" } }
        if ($peak -ge 250)  { return @{ pct = 80;  label = "Sederhana" } }
        return @{ pct = 55; label = "Perlahan (Semak Suhu / Slot PCIe)" }
    } elseif ($DriveType -match "SSD") {
        if ($peak -ge 340)  { return @{ pct = 100; label = "Optimal (SATA SSD Penuh)" } }
        if ($peak -ge 220)  { return @{ pct = 92;  label = "Baik" } }
        if ($peak -ge 110)  { return @{ pct = 76;  label = "Sederhana" } }
        return @{ pct = 52; label = "Perlahan (Degraded)" }
    } else {
        if ($peak -ge 100)  { return @{ pct = 100; label = "Optimal (HDD Normal)" } }
        if ($peak -ge 65)   { return @{ pct = 86;  label = "Normal (HDD)" } }
        if ($peak -ge 35)   { return @{ pct = 65;  label = "Perlahan (Disaran Naik Taraf SSD)" } }
        return @{ pct = 40; label = "Sangat Perlahan / Lagging" }
    }
}

$storageList = @()
$physDisks   = if (($env:HH_FORCE_PS2 -ne '1') -and (Get-Command Get-PhysicalDisk -ErrorAction SilentlyContinue)) { @(Get-PhysicalDisk) } else { @() }
$diskIdx     = 0

if ($physDisks.Count -gt 0) {
    foreach ($pd in $physDisks) {
        if ($pd.BusType -eq "USB") { continue }
        $sizeGb = if ($pd.Size) { [math]::Round(([double]$pd.Size / 1GB), 0) } else { 0 }
        $mType  = if ($pd.BusType -eq "NVMe") { "NVMe SSD" } elseif ($pd.MediaType -and $pd.MediaType -ne "Unspecified") { "$($pd.MediaType) ($($pd.BusType))" } else { "$($pd.BusType) Drive" }
        $hStat  = if ($pd.HealthStatus) { "$($pd.HealthStatus)" } else { "Healthy" }

        $tempC       = $null
        $wearPct     = $null
        $powerHours  = $null
        $mediaErrors = 0

        try {
            $rel = $pd | Get-StorageReliabilityCounter
            if ($rel) {
                if ($rel.Temperature -and [int]$rel.Temperature -gt 0) { $tempC = [int]$rel.Temperature }
                if ($null -ne $rel.Wear) { $wearPct = [int]$rel.Wear }
                if ($rel.PowerOnHours -and [int]$rel.PowerOnHours -gt 0) { $powerHours = [int]$rel.PowerOnHours }
                if ($rel.ReadErrorsUncorrected)  { $mediaErrors += [int]$rel.ReadErrorsUncorrected }
                if ($rel.WriteErrorsUncorrected) { $mediaErrors += [int]$rel.WriteErrorsUncorrected }
            }
        } catch {}

        $diskHealthPct = $null
        if ($null -ne $wearPct -and $wearPct -ge 0 -and $wearPct -le 100) {
            $diskHealthPct = 100 - $wearPct
            if ($diskHealthPct -le 0 -and $hStat -eq "Healthy") { $diskHealthPct = 100 }
        }
        if ($null -eq $diskHealthPct -and $rawSmartHealthMap.Count -gt $diskIdx) {
            $smartEntry = @($rawSmartHealthMap.Values)[$diskIdx]
            if ($smartEntry) {
                $diskHealthPct = $smartEntry.health_pct
                $mediaErrors  += $smartEntry.bad_sectors
            }
        }
        if ($null -eq $diskHealthPct) {
            if ($hStat -match "Healthy|OK") { $diskHealthPct = if ($mediaErrors -eq 0) { 100 } else { 80 } }
            elseif ($hStat -match "Warning") { $diskHealthPct = 65 }
            else { $diskHealthPct = 25 }
        }
        if ($mediaErrors -gt 0 -and $diskHealthPct -gt 78) { $diskHealthPct = 78 }

        $rMbs = if ($diskIdx -eq 0) { $sysBench.read_mbs } else { 0 }
        $wMbs = if ($diskIdx -eq 0) { $sysBench.write_mbs } else { 0 }
        $perf = Get-PerformanceScore -DriveType $mType -ReadMbs $rMbs -WriteMbs $wMbs

        $healthSummary = if ($diskHealthPct -ge 90) { "Cemerlang (Tiada Bad Sector / Ralat)" } elseif ($diskHealthPct -ge 75) { "Baik (Normal Wear)" } elseif ($diskHealthPct -ge 50) { "Sederhana (Perlu Pantau / Backup)" } else { "Kritikal (Disaran Tukar Segera)" }

        $storageList += @{
            model               = if ($pd.FriendlyName) { ($pd.FriendlyName).Trim() } else { "Internal Disk" }
            type                = $mType
            size_gb             = $sizeGb
            health              = $hStat
            health_percent      = $diskHealthPct
            health_summary      = $healthSummary
            performance_percent = $perf.pct
            performance_label   = $perf.label
            read_mbs            = if ($rMbs -gt 0) { $rMbs } else { $null }
            write_mbs           = if ($wMbs -gt 0) { $wMbs } else { $null }
            temp_c              = $tempC
            power_on_hours      = $powerHours
            bad_sectors         = $mediaErrors
        }
        $diskIdx++
    }
}

if ($storageList.Count -eq 0) {
    $wmiDisks = @(Get-HwQuery -ClassName "Win32_DiskDrive" | Where-Object { $_.InterfaceType -ne "USB" })
    $wIdx = 0
    foreach ($wd in $wmiDisks) {
        $st   = if ($wd.Status) { $wd.Status } else { "OK" }
        $hpct = if ($st -eq "OK") { 100 } else { 40 }
        $badSec = 0
        if ($rawSmartHealthMap.Count -gt $wIdx) {
            $sm = @($rawSmartHealthMap.Values)[$wIdx]
            if ($sm) { $hpct = $sm.health_pct; $badSec = $sm.bad_sectors }
        }
        $dGuess = if ($wd.Model -match "NVMe") { "NVMe SSD" } elseif ($wd.Model -match "SSD" -or $sysBench.read_mbs -ge 190) { "SSD" } else { "HDD" }
        $rM = if ($wIdx -eq 0 -and $sysBench.read_mbs -gt 0) { $sysBench.read_mbs } else { $null }
        $wM = if ($wIdx -eq 0 -and $sysBench.write_mbs -gt 0) { $sysBench.write_mbs } else { $null }
        $perf = Get-PerformanceScore -DriveType $dGuess -ReadMbs ([int]$rM) -WriteMbs ([int]$wM)
        $storageList += @{
            model               = if ($wd.Model) { ($wd.Model).Trim() } else { "Disk Drive" }
            type                = $dGuess
            size_gb             = if ($wd.Size) { [math]::Round(([double]$wd.Size / 1GB), 0) } else { 0 }
            health              = $st
            health_percent      = $hpct
            health_summary      = if ($hpct -ge 90) { "Cemerlang (Tiada Bad Sector / Ralat)" } elseif ($hpct -ge 75) { "Baik (Normal Wear)" } elseif ($hpct -ge 50) { "Sederhana (Perlu Pantau / Backup)" } else { "Kritikal (Disaran Tukar Segera)" }
            performance_percent = $perf.pct
            performance_label   = $perf.label
            read_mbs            = $rM
            write_mbs           = $wM
            temp_c              = $null
            power_on_hours      = $null
            bad_sectors         = $badSec
        }
        $wIdx++
    }
}

$osFreeGb = $null
try {
    $sysDrive = Get-HwQuery -ClassName "Win32_LogicalDisk" -Filter "DeviceID='C:'"
    if ($sysDrive -and $sysDrive.FreeSpace) {
        $osFreeGb = [math]::Round(([double]$sysDrive.FreeSpace / 1GB), 1)
    }
} catch {}

Write-Host "  [5/6] Mengimbas Adapter WiFi, Kekuatan Signal, Bluetooth & Ping..." -ForegroundColor Cyan
$wifiAdapterName = "Tiada"
$wifiConnected   = $false
$wifiSsid        = "-"
$wifiSignal      = "-"

try {
    $wlanOut = & netsh.exe wlan show interfaces 2>&1
    if ($wlanOut) {
        foreach ($line in $wlanOut) {
            if ($line -match '^\s*Description\s*:\s*(.+)$') { $wifiAdapterName = $Matches[1].Trim() }
            if ($line -match '^\s*State\s*:\s*(.+)$') {
                if ($Matches[1].Trim() -match '^connected') { $wifiConnected = $true }
            }
            if ($line -match '^\s*SSID\s*:\s*(.+)$' -and $line -notmatch 'BSSID') { $wifiSsid = $Matches[1].Trim() }
            if ($line -match '^\s*Signal\s*:\s*(.+)$') { $wifiSignal = $Matches[1].Trim() }
        }
    }
} catch {}

if ($wifiAdapterName -eq "Tiada") {
    $wAdapter = Get-HwQuery -ClassName "Win32_NetworkAdapter" |
                Where-Object { $_.Name -match 'Wi-Fi|Wireless|WLAN|802\.11' -and $_.Name -notmatch 'Virtual|Direct' } |
                Select-Object -First 1
    if ($wAdapter) { $wifiAdapterName = ($wAdapter.Name).Trim() }
}

$ethConnected = $false
try {
    $eth = Get-HwQuery -ClassName "Win32_NetworkAdapter" |
           Where-Object { $_.NetConnectionStatus -eq 2 -and $_.Name -notmatch 'Wi-Fi|Wireless|WLAN|Bluetooth' } |
           Select-Object -First 1
    if ($eth) { $ethConnected = $true }
} catch {}

$pingOk = $false
$pingMs = $null
try {
    $pSender = New-Object System.Net.NetworkInformation.Ping
    $pReply  = $pSender.Send("1.1.1.1", 1000)
    if ($pReply -and $pReply.Status -eq "Success") {
        $pingOk = $true
        $pingMs = [int]$pReply.RoundtripTime
    }
} catch {}

Write-Host "  [6/6] Menyemak Peranti USB, Bluetooth, Kamera, Audio & Driver..." -ForegroundColor Cyan
$allPnp = @(Get-HwQuery -ClassName "Win32_PnPEntity")

$btDevices = @($allPnp | Where-Object { $_.PNPClass -eq "Bluetooth" -or $_.Service -match "BTH" -or $_.Name -match "Bluetooth" })
$btPresent = ($btDevices.Count -gt 0)
$btStatus  = if ($btPresent) { "Driver Aktif" } else { "Tiada" }

$camDevices = @($allPnp | Where-Object { ($_.PNPClass -eq "Camera" -or $_.PNPClass -eq "Image" -or $_.Service -eq "usbvideo" -or $_.Name -match "Webcam|Camera") -and $_.Name -notmatch 'Scanner|Print' } | Select-Object -ExpandProperty Name -Unique)
$audDevices = @($allPnp | Where-Object { ($_.PNPClass -eq "MEDIA" -or $_.ClassGuid -eq "{4d36e96c-e325-11ce-bfc1-08002be10318}") -and $_.Name -notmatch 'Virtual' } | Select-Object -ExpandProperty Name -Unique)

$usbConnectedList = @()
$usbDisks = @(Get-HwQuery -ClassName "Win32_DiskDrive" | Where-Object { $_.InterfaceType -eq "USB" })
foreach ($ud in $usbDisks) {
    $uGb = if ($ud.Size) { " ($([math]::Round([double]$ud.Size / 1GB, 0))GB)" } else { "" }
    $usbConnectedList += "USB Storage: $($ud.Model)$uGb"
}
$usbPeriphs = @($allPnp | Where-Object {
    $_.DeviceID -match '^USB\\' -and
    $_.Name -notmatch 'Root Hub|Generic USB Hub|Composite Device|Host Controller|Bluetooth|Camera|Webcam|Integrated' -and
    $_.Status -eq "OK"
} | Select-Object -ExpandProperty Name -Unique)
foreach ($up in $usbPeriphs) {
    if ($up -and $usbConnectedList.Count -lt 8) { $usbConnectedList += $up }
}

$problemDrivers = @()
foreach ($dev in $allPnp) {
    if ($null -ne $dev.ConfigManagerErrorCode -and [int]$dev.ConfigManagerErrorCode -ne 0 -and [int]$dev.ConfigManagerErrorCode -ne 22) {
        $problemDrivers += @{
            name       = if ($dev.Name) { $dev.Name } else { "Unknown Device" }
            error_code = [int]$dev.ConfigManagerErrorCode
        }
    }
}

$payload = @{
    scan_mode  = if ($isAdmin) { "windows_1click_admin" } else { "windows_1click" }
    scanned_at = (Get-Date).ToString("o")
    os_family  = "Windows"
    os_free_gb = $osFreeGb
    system     = @{
        manufacturer  = $manufacturer
        model         = $model
        device_type   = $deviceType
        serial_number = $serialNo
        os_name       = if ($os.Caption) { ($os.Caption).Trim() } else { "Windows" }
        os_version    = if ($os.Version) { "Build $($os.BuildNumber)" } else { "-" }
        os_activated  = $osActivated
        bios_version  = $biosVer
        uptime        = $uptimeStr
    }
    cpu        = @{
        name    = $cpuName
        cores   = if ($cpuObj.NumberOfCores) { [int]$cpuObj.NumberOfCores } else { 0 }
        threads = if ($cpuObj.NumberOfLogicalProcessors) { [int]$cpuObj.NumberOfLogicalProcessors } else { 0 }
        max_mhz = if ($cpuObj.MaxClockSpeed) { [int]$cpuObj.MaxClockSpeed } else { 0 }
    }
    gpu        = $gpuList
    ram        = @{
        total_gb    = "$bestTotalGb GB"
        slots_used  = $slotsUsed
        slots_total = $slotsTotal
        modules     = $ramModules
    }
    battery    = $batteryObj
    storage    = $storageList
    network    = @{
        wifi_adapter        = $wifiAdapterName
        wifi_connected      = $wifiConnected
        wifi_ssid           = $wifiSsid
        wifi_signal         = $wifiSignal
        ethernet_connected  = $ethConnected
        bluetooth_present   = $btPresent
        bluetooth_status    = $btStatus
        internet_ping_ok    = $pingOk
        internet_latency_ms = $pingMs
    }
    peripherals = @{
        cameras         = $camDevices
        audio_devices   = $audDevices
        usb_devices     = $usbConnectedList
        problem_drivers = $problemDrivers
    }
}

$outPath = $null
if ($HasOfflineTemplate) {
    $jsonString   = (ConvertTo-JsonSafe -InputObj $payload)
    $jsonSafe     = $jsonString.Replace("</", "<\/")
    $templateHtml = [System.IO.File]::ReadAllText($TemplateFile, [System.Text.Encoding]::UTF8)
    $finalHtml    = $templateHtml.Replace("__QC_JSON_PAYLOAD__", $jsonSafe)

    $safeModel = ($model -replace '[^a-zA-Z0-9_-]', '_').Trim('_')
    $stamp     = (Get-Date).ToString("yyyyMMdd-HHmm")
    $outName   = "Laporan-Diagnostik-$safeModel-$stamp.html"
    $outPath   = Join-Path $ReportsDir $outName

    [System.IO.File]::WriteAllText($outPath, $finalHtml, (New-Object System.Text.UTF8Encoding($false)))
}

# Encode compact JSON payload to Base64URL and open directly on https://www.okcsjb.com/p/testlaptop.html when online (or standalone mode)!
$OnlineUrl       = "https://www.okcsjb.com/p/testlaptop.html"
$compactJson     = (ConvertTo-JsonSafe -InputObj $payload -Compress)
$b64             = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($compactJson))
$b64Url          = $b64.TrimEnd('=').Replace('+', '-').Replace('/', '_')
$targetWebUrl    = "$OnlineUrl#scan=$b64Url"
$launchedWeb     = $false
$onlineReachable = $false

try {
    try { [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]3072 } catch {}
    $req = [System.Net.HttpWebRequest]::Create($OnlineUrl)
    $req.Method  = "HEAD"
    $req.Timeout = 3000
    $resp = $req.GetResponse()
    $code = [int]$resp.StatusCode
    $resp.Close()
    if ($code -ge 200 -and $code -lt 400) { $onlineReachable = $true }
} catch {
    if ($pingOk) { $onlineReachable = $true }
}

if ($onlineReachable -or (-not $HasOfflineTemplate)) {
    $jumpFile = Join-Path $env:TEMP "hh_jump_okcsjb.html"
    $jumpHtml = "<!DOCTYPE html><html><head><meta charset='utf-8'><title>Membuka www.okcsjb.com...</title><script>window.location.replace('$targetWebUrl');</script></head><body style='font-family:sans-serif;padding:24px;'>Membuka laporan penuh di <a href='$targetWebUrl'>www.okcsjb.com/p/testlaptop.html</a>...</body></html>"
    [System.IO.File]::WriteAllText($jumpFile, $jumpHtml, (New-Object System.Text.UTF8Encoding($false)))

    Write-Host ""
    Write-Host "  [SIAP] Membuka laporan penuh terus di laman rasmi www.okcsjb.com..." -ForegroundColor Green
    if ($outPath) {
        Write-Host "  (Salinan offline turut disimpan di: $outPath)" -ForegroundColor DarkGray
    }
    if ($env:HH_TEST_NO_BROWSER -ne "1") { Start-Process $jumpFile }
    $launchedWeb = $true
}

if (-not $launchedWeb -and $outPath) {
    Write-Host ""
    Write-Host "  [SIAP] Laporan Diagnostik berjaya dijana (Mod Offline):" -ForegroundColor Green
    Write-Host "  $outPath" -ForegroundColor Yellow
    Write-Host "  Membuka laporan dalam pelayar web..." -ForegroundColor Green
    if ($env:HH_TEST_NO_BROWSER -ne "1") { Start-Process $outPath }
}
