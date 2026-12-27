# =============================================================================
# KiraKedai Offline 1-Click Hardware Diagnostic & QC Scanner (Windows 10 / 11)
# Compatible with built-in Windows PowerShell 5.1+ (No Admin Rights Required)
# =============================================================================

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ScriptDir   = Split-Path -Parent $MyInvocation.MyCommand.Definition
$RootDir     = Split-Path -Parent $ScriptDir
$TemplateFile = Join-Path $RootDir "templates\qc-template.html"
$ReportsDir  = Join-Path $RootDir "Reports"

if (-not (Test-Path $TemplateFile)) {
    Write-Host "[RALAT] Fail template tidak dijumpai: $TemplateFile" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $ReportsDir)) {
    New-Item -ItemType Directory -Path $ReportsDir -Force | Out-Null
}

Write-Host "  [1/6] Mengimbas Sistem, Model, BIOS & Lesen Windows..." -ForegroundColor Cyan
$cs   = Get-CimInstance Win32_ComputerSystem
$bios = Get-CimInstance Win32_BIOS
$os   = Get-CimInstance Win32_OperatingSystem
$enc  = Get-CimInstance Win32_SystemEnclosure | Select-Object -First 1

$manufacturer = if ($cs.Manufacturer) { ($cs.Manufacturer).Trim() } else { "PC" }
$model        = if ($cs.Model) { ($cs.Model).Trim() } else { "Windows PC" }
$serialNo     = if ($bios.SerialNumber) { ($bios.SerialNumber).Trim() } else { "Tiada S/N" }
$biosVer      = if ($bios.SMBIOSBIOSVersion) { ($bios.SMBIOSBIOSVersion).Trim() } else { "-" }

# Determine Device Type from SMBIOS ChassisTypes
$deviceType = "PC / Komputer"
$laptopTypes = @(8, 9, 10, 11, 14, 30, 31, 32)
$aioTypes    = @(13)
if ($enc -and $enc.ChassisTypes) {
    foreach ($ct in $enc.ChassisTypes) {
        if ($laptopTypes -contains [int]$ct) { $deviceType = "Laptop / Notebook"; break }
        if ($aioTypes -contains [int]$ct)    { $deviceType = "All-in-One PC"; break }
        $deviceType = "Desktop PC"
    }
}

# Fast Windows Activation check
$osActivated = "Tidak Diketahui"
try {
    $lic = Get-CimInstance SoftwareLicensingProduct -Filter "ApplicationID='55c92734-d682-4d71-983e-d6ec3f16059f' AND PartialProductKey IS NOT NULL" |
           Where-Object { $_.LicenseStatus -eq 1 } | Select-Object -First 1
    if ($lic) {
        $osActivated = "Aktif (Activated)"
    } else {
        $osActivated = "Belum Aktif (Not Activated)"
    }
} catch {}

$uptimeStr = "-"
if ($os -and $os.LastBootUpTime) {
    $span = (Get-Date) - $os.LastBootUpTime
    $uptimeStr = "{0} hari, {1} jam, {2} min" -f [int]$span.Days, [int]$span.Hours, [int]$span.Minutes
}

Write-Host "  [2/6] Mengimbas CPU, Grafik (GPU) & Memori RAM..." -ForegroundColor Cyan
$cpuObj = Get-CimInstance Win32_Processor | Select-Object -First 1
$cpuName = if ($cpuObj.Name) { ($cpuObj.Name -replace '\s+', ' ').Trim() } else { "Processor" }

$gpuList = @()
$gpus = Get-CimInstance Win32_VideoController
foreach ($g in $gpus) {
    $res = "-"
    if ($g.CurrentHorizontalResolution -and $g.CurrentVerticalResolution) {
        $hz = if ($g.CurrentRefreshRate) { " @ $($g.CurrentRefreshRate)Hz" } else { "" }
        $res = "$($g.CurrentHorizontalResolution) x $($g.CurrentVerticalResolution)$hz"
    }
    $vramGb = $null
    if ($g.AdapterRAM -and [double]$g.AdapterRAM -gt 0) {
        $vramGb = [math]::Round(([double]$g.AdapterRAM / 1GB), 1)
    }
    $gpuList += [ordered]@{
        name           = if ($g.Name) { ($g.Name).Trim() } else { "Display Adapter" }
        driver_version = if ($g.DriverVersion) { $g.DriverVersion } else { "-" }
        vram_gb        = $vramGb
        resolution     = $res
    }
}

# RAM Modules & Slots
$memArray = Get-CimInstance Win32_PhysicalMemoryArray | Select-Object -First 1
$memSticks = @(Get-CimInstance Win32_PhysicalMemory)
$totalRamBytes = if ($cs.TotalPhysicalMemory) { [double]$cs.TotalPhysicalMemory } else { 0 }
$ramModules = @()
$stickSumBytes = 0

foreach ($m in $memSticks) {
    $capBytes = if ($m.Capacity) { [double]$m.Capacity } else { 0 }
    $stickSumBytes += $capBytes
    $capGb = if ($capBytes -gt 0) { [math]::Round($capBytes / 1GB, 1) } else { 0 }
    $spd = if ($m.ConfiguredClockSpeed) { "$($m.ConfiguredClockSpeed)MHz" } elseif ($m.Speed) { "$($m.Speed)MHz" } else { "" }

    $ramType = ""
    switch ([int]$m.SMBIOSMemoryType) {
        24 { $ramType = "DDR3" }
        26 { $ramType = "DDR4" }
        34 { $ramType = "DDR5" }
        30 { $ramType = "LPDDR4" }
        35 { $ramType = "LPDDR5" }
    }
    $ramModules += [ordered]@{
        capacity_gb  = $capGb
        type         = $ramType
        speed        = $spd
        manufacturer = if ($m.Manufacturer) { ($m.Manufacturer).Trim() } else { "" }
    }
}

$bestTotalGb = if ($stickSumBytes -gt 0) { [math]::Round($stickSumBytes / 1GB, 0) } elseif ($totalRamBytes -gt 0) { [math]::Round($totalRamBytes / 1GB, 0) } else { 0 }
$slotsTotal = if ($memArray -and $memArray.MemoryDevices) { [int]$memArray.MemoryDevices } else { "-" }
$slotsUsed  = if ($memSticks.Count -gt 0) { $memSticks.Count } else { "-" }

Write-Host "  [3/6] Mengimbas Kesihatan Bateri (Design vs Full Capacity & Cycle Count)..." -ForegroundColor Cyan
$winBat = Get-CimInstance Win32_Battery | Select-Object -First 1
$hasBattery = $false
$designCapMwh = 0
$fullCapMwh   = 0
$cycleCount   = $null
$chargePct    = $null
$acConnected  = $null
$batStatusTxt = "Tiada Bateri"

# Method A: Native powercfg XML battery report (Works without Admin!)
$tempXml = Join-Path $env:TEMP ("kk_bat_" + [guid]::NewGuid().ToString("N") + ".xml")
try {
    & powercfg.exe /batteryreport /xml /output "$tempXml" 2>&1 | Out-Null
    if (Test-Path $tempXml) {
        [xml]$bxml = Get-Content -Path $tempXml -Raw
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

# Method B: Fallback / Supplement with root\WMI & Win32_Battery
if ($winBat) {
    $hasBattery = $true
    if ($null -ne $winBat.EstimatedChargeRemaining) {
        $chargePct = [int]$winBat.EstimatedChargeRemaining
    }
    # BatteryStatus: 1 = Discharging, 2 = AC Connected / Charging, 3 = Fully Charged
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
    $wmiStatic = Get-CimInstance -Namespace "root\WMI" -ClassName "BatteryStaticData" | Select-Object -First 1
    $wmiFull   = Get-CimInstance -Namespace "root\WMI" -ClassName "BatteryFullChargedCapacity" | Select-Object -First 1
    $wmiCycle  = Get-CimInstance -Namespace "root\WMI" -ClassName "BatteryCycleCount" | Select-Object -First 1
    $wmiStat   = Get-CimInstance -Namespace "root\WMI" -ClassName "BatteryStatus" | Select-Object -First 1

    if ($wmiStatic -and $designCapMwh -le 0 -and $wmiStatic.DesignedCapacity) {
        $hasBattery = $true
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

$batteryObj = [ordered]@{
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

Write-Host "  [4/6] Mengimbas Kesihatan Storage SSD / HDD (S.M.A.R.T.)..." -ForegroundColor Cyan
$storageList = @()
$physDisks = @(Get-PhysicalDisk)

if ($physDisks.Count -gt 0) {
    foreach ($pd in $physDisks) {
        # Skip removable USB pendrive itself so we don't confuse customer's internal disk with QC USB!
        if ($pd.BusType -eq "USB") { continue }
        $sizeGb = if ($pd.Size) { [math]::Round(([double]$pd.Size / 1GB), 0) } else { 0 }
        $mType  = if ($pd.BusType -eq "NVMe") { "NVMe SSD" } elseif ($pd.MediaType -and $pd.MediaType -ne "Unspecified") { "$($pd.MediaType) ($($pd.BusType))" } else { "$($pd.BusType) Drive" }
        $tempC  = $null
        try {
            $rel = $pd | Get-StorageReliabilityCounter
            if ($rel -and $rel.Temperature -and [int]$rel.Temperature -gt 0) {
                $tempC = [int]$rel.Temperature
            }
        } catch {}

        $storageList += [ordered]@{
            model   = if ($pd.FriendlyName) { ($pd.FriendlyName).Trim() } else { "Internal Disk" }
            type    = $mType
            size_gb = $sizeGb
            health  = if ($pd.HealthStatus) { "$($pd.HealthStatus)" } else { "Healthy" }
            temp_c  = $tempC
        }
    }
}

if ($storageList.Count -eq 0) {
    $wmiDisks = @(Get-CimInstance Win32_DiskDrive | Where-Object { $_.InterfaceType -ne "USB" })
    foreach ($wd in $wmiDisks) {
        $storageList += [ordered]@{
            model   = if ($wd.Model) { ($wd.Model).Trim() } else { "Disk Drive" }
            type    = if ($wd.MediaType) { $wd.MediaType } else { "Internal" }
            size_gb = if ($wd.Size) { [math]::Round(([double]$wd.Size / 1GB), 0) } else { 0 }
            health  = if ($wd.Status) { $wd.Status } else { "OK" }
            temp_c  = $null
        }
    }
}

$osFreeGb = $null
try {
    $sysDrive = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
    if ($sysDrive -and $sysDrive.FreeSpace) {
        $osFreeGb = [math]::Round(([double]$sysDrive.FreeSpace / 1GB), 1)
    }
} catch {}

Write-Host "  [5/6] Mengimbas Adapter WiFi, Kekuatan Signal, Bluetooth & Ping..." -ForegroundColor Cyan
$wifiAdapterName = "Tiada"
$wifiConnected   = $false
$wifiSsid        = "-"
$wifiSignal      = "-"

# Parse netsh wlan show interfaces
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
    $wAdapter = Get-CimInstance Win32_NetworkAdapter |
                Where-Object { $_.Name -match 'Wi-Fi|Wireless|WLAN|802\.11' -and $_.Name -notmatch 'Virtual|Direct' } |
                Select-Object -First 1
    if ($wAdapter) { $wifiAdapterName = ($wAdapter.Name).Trim() }
}

$ethConnected = $false
try {
    $eth = Get-CimInstance Win32_NetworkAdapter |
           Where-Object { $_.NetConnectionStatus -eq 2 -and $_.Name -notmatch 'Wi-Fi|Wireless|WLAN|Bluetooth' } |
           Select-Object -First 1
    if ($eth) { $ethConnected = $true }
} catch {}

# Fast offline-safe ping check (1 second max timeout)
$pingOk  = $false
$pingMs  = $null
try {
    $pSender = New-Object System.Net.NetworkInformation.Ping
    $pReply  = $pSender.Send("1.1.1.1", 1000)
    if ($pReply -and $pReply.Status -eq "Success") {
        $pingOk = $true
        $pingMs = [int]$pReply.RoundtripTime
    }
} catch {}

Write-Host "  [6/6] Menyemak Bluetooth, Kamera, Audio & Driver Bermasalah (Device Manager)..." -ForegroundColor Cyan
$allPnp = @(Get-CimInstance Win32_PnPEntity)

$btDevices = @($allPnp | Where-Object { $_.PNPClass -eq "Bluetooth" -or $_.Service -match "BTHUSB" })
$btPresent = ($btDevices.Count -gt 0)
$btStatus  = if ($btPresent) { "Driver Aktif" } else { "Tiada" }

$camDevices = @($allPnp | Where-Object { $_.PNPClass -in @("Camera", "Image") -and $_.Name -notmatch 'Scanner|Print' } | Select-Object -ExpandProperty Name -Unique)
$audDevices = @($allPnp | Where-Object { $_.PNPClass -eq "MEDIA" -and $_.Name -notmatch 'Virtual' } | Select-Object -ExpandProperty Name -Unique)

$problemDrivers = @()
foreach ($dev in $allPnp) {
    if ($null -ne $dev.ConfigManagerErrorCode -and [int]$dev.ConfigManagerErrorCode -ne 0 -and [int]$dev.ConfigManagerErrorCode -ne 22) {
        $problemDrivers += [ordered]@{
            name       = if ($dev.Name) { $dev.Name } else { "Unknown Device" }
            error_code = [int]$dev.ConfigManagerErrorCode
        }
    }
}

# Build Final Payload Object
$payload = [ordered]@{
    scan_mode  = "windows_1click"
    scanned_at = (Get-Date).ToString("o")
    os_family  = "Windows"
    os_free_gb = $osFreeGb
    system     = [ordered]@{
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
    cpu        = [ordered]@{
        name    = $cpuName
        cores   = if ($cpuObj.NumberOfCores) { [int]$cpuObj.NumberOfCores } else { 0 }
        threads = if ($cpuObj.NumberOfLogicalProcessors) { [int]$cpuObj.NumberOfLogicalProcessors } else { 0 }
        max_mhz = if ($cpuObj.MaxClockSpeed) { [int]$cpuObj.MaxClockSpeed } else { 0 }
    }
    gpu        = $gpuList
    ram        = [ordered]@{
        total_gb    = "$bestTotalGb GB"
        slots_used  = $slotsUsed
        slots_total = $slotsTotal
        modules     = $ramModules
    }
    battery    = $batteryObj
    storage    = $storageList
    network    = [ordered]@{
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
    peripherals = [ordered]@{
        cameras         = $camDevices
        audio_devices   = $audDevices
        problem_drivers = $problemDrivers
    }
}

$jsonString = ($payload | ConvertTo-Json -Depth 8)
$jsonSafe   = $jsonString.Replace("</", "<\/")

$templateHtml = [System.IO.File]::ReadAllText($TemplateFile, [System.Text.Encoding]::UTF8)
$finalHtml    = $templateHtml.Replace("__QC_JSON_PAYLOAD__", $jsonSafe)

$safeModel  = ($model -replace '[^a-zA-Z0-9_-]', '_').Trim('_')
$safeSerial = ($serialNo -replace '[^a-zA-Z0-9_-]', '_').Trim('_')
$stamp      = (Get-Date).ToString("yyyyMMdd-HHmm")
$outName    = "QC-Report-$safeModel-$safeSerial-$stamp.html"
$outPath    = Join-Path $ReportsDir $outName

[System.IO.File]::WriteAllText($outPath, $finalHtml, [System.Text.UTF8Encoding]::new($false))

Write-Host ""
Write-Host "  [SIAP] Laporan QC berjaya dijana:" -ForegroundColor Green
Write-Host "  $outPath" -ForegroundColor Yellow
Write-Host "  Membuka laporan dalam pelayar web..." -ForegroundColor Green

Start-Process $outPath
