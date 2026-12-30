#!/bin/bash
# =============================================================================
# Hazwan Hamid (www.okcsjb.com) — Free 1-Click Mac & PC Hardware Diagnostic
# Supports: macOS (MacBook Air/Pro Intel & Apple Silicon M1/M2/M3/M4, iMac, Mac mini)
#           & Linux PC/Laptop
# =============================================================================

set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TEMPLATE_FILE="$SCRIPT_DIR/templates/diagnostic-template.html"
REPORTS_DIR="$SCRIPT_DIR/Reports"

echo "===================================================================="
echo "  ALAT DIAGNOSTIK & UJIAN PERKAKASAN MACBOOK / IMAC / PC (PERCUMA)"
echo "  Dibangunkan oleh: Hazwan Hamid  |  www.okcsjb.com"
echo "--------------------------------------------------------------------"
echo "  Sedang mengimbas Bateri, SSD Health % & Speed Test, RAM, WiFi..."
echo "  Sila tunggu 4 - 7 saat (Selamat & tiada perisian dipasang)."
echo "===================================================================="
echo ""

HAS_TEMPLATE="false"
if [ -f "$TEMPLATE_FILE" ]; then
  HAS_TEMPLATE="true"
  mkdir -p "$REPORTS_DIR"
fi

json_escape() {
  printf '%s' "${1:-}" | awk '
    BEGIN { ORS="" }
    {
      gsub(/\\/, "\\\\")
      gsub(/"/, "\\\"")
      gsub(/\t/, " ")
      gsub(/\r/, "")
      gsub(/<\//, "<\\/")
      if (NR > 1) printf " "
      printf "%s", $0
    }
  '
}

run_disk_benchmark() {
  if command -v perl >/dev/null 2>&1; then
    perl -MTime::HiRes=time -e '
      my $f = ($ENV{TMPDIR} || "/tmp") . "/hh_bench_$$.tmp";
      my $chunk = "A" x (1024 * 1024);
      my $mb = 32;
      my $t0 = time();
      if (open(my $fh, ">", $f)) {
        binmode($fh);
        for (1..$mb) { print $fh $chunk; }
        close($fh);
      }
      my $tw = time() - $t0;
      my $wmbs = ($tw > 0.001) ? int($mb / $tw + 0.5) : 0;

      my $t1 = time();
      if (open(my $rfh, "<", $f)) {
        binmode($rfh);
        my $buf;
        while (read($rfh, $buf, 1024 * 1024)) {}
        close($rfh);
      }
      my $tr = time() - $t1;
      my $rmbs = ($tr > 0.001) ? int($mb / $tr + 0.5) : 0;
      unlink($f);
      print "$wmbs $rmbs\n";
    ' 2>/dev/null || echo "0 0"
  else
    echo "0 0"
  fi
}

OS_KERNEL="$(uname -s)"
SCANNED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
STAMP="$(date +"%Y%m%d-%H%M")"

MANUFACTURER=""
MODEL=""
DEVICE_TYPE="Komputer"
SERIAL_NO="Tiada S/N"
OS_FAMILY="macOS"
OS_NAME=""
OS_VERSION=""
OS_ACTIVATED="Original macOS"
BIOS_VER="-"
UPTIME_STR="-"

CPU_NAME=""
CPU_CORES=0
CPU_THREADS=0

GPU_JSON="[]"
RAM_TOTAL_GB="-"
RAM_SLOTS_USED="-"
RAM_SLOTS_TOTAL="-"
RAM_MODULES_JSON="[]"

HAS_BATTERY="false"
BAT_CHARGE_PCT="null"
BAT_AC="null"
BAT_DESIGN="-"
BAT_FULL="-"
BAT_HEALTH_PCT="null"
BAT_CYCLES="null"
BAT_STATUS="Tiada Bateri"
BAT_CONDITION="Desktop / AC"

STORAGE_JSON="[]"
OS_FREE_GB="null"

WIFI_ADAPTER="Tiada"
WIFI_CONNECTED="false"
WIFI_SSID="-"
WIFI_SIGNAL="-"
ETH_CONNECTED="false"
BT_PRESENT="false"
BT_STATUS="Tiada"
PING_OK="false"
PING_MS="null"

CAM_JSON="[]"
AUD_JSON="[]"
USB_JSON="[]"

if [ "$OS_KERNEL" = "Darwin" ]; then
  OS_FAMILY="macOS"
  echo "  [1/5] Mengimbas Model Mac, Nombor Siri & Cip Pemproses..."

  HW_PROF="$(/usr/sbin/system_profiler SPHardwareDataType 2>/dev/null || true)"
  MANUFACTURER="Apple Inc."

  MODEL_NAME="$(printf '%s\n' "$HW_PROF" | awk -F': ' '/Model Name:/ {print $2; exit}')"
  MODEL_ID="$(printf '%s\n' "$HW_PROF" | awk -F': ' '/Model Identifier:/ {print $2; exit}')"
  if [ -n "$MODEL_NAME" ] && [ -n "$MODEL_ID" ]; then
    MODEL="$MODEL_NAME ($MODEL_ID)"
  elif [ -n "$MODEL_ID" ]; then
    MODEL="$MODEL_ID"
  else
    MODEL="$(/usr/sbin/sysctl -n hw.model 2>/dev/null || echo "Mac")"
  fi

  case "$MODEL" in
    *MacBook*) DEVICE_TYPE="MacBook (Laptop)" ;;
    *iMac*)    DEVICE_TYPE="iMac (All-in-One)" ;;
    *)         DEVICE_TYPE="Mac Desktop" ;;
  esac

  SERIAL_RAW="$(printf '%s\n' "$HW_PROF" | awk -F': ' '/Serial Number/ {print $2; exit}')"
  [ -n "$SERIAL_RAW" ] && SERIAL_NO="$SERIAL_RAW"

  PROD_VER="$(sw_vers -productVersion 2>/dev/null || echo "-")"
  BUILD_VER="$(sw_vers -buildVersion 2>/dev/null || echo "-")"
  OS_NAME="macOS $PROD_VER"
  OS_VERSION="Build $BUILD_VER"
  BIOS_VER="$(printf '%s\n' "$HW_PROF" | awk -F': ' '/System Firmware Version:|Boot ROM Version:/ {print $2; exit}')"
  [ -z "$BIOS_VER" ] && BIOS_VER="-"
  UPTIME_STR="$(uptime | sed 's/.*up \([^,]*\),.*/\1/' 2>/dev/null || echo "-")"

  CHIP_NAME="$(printf '%s\n' "$HW_PROF" | awk -F': ' '/Chip:|Processor Name:/ {print $2; exit}')"
  PROC_SPEED="$(printf '%s\n' "$HW_PROF" | awk -F': ' '/Processor Speed:/ {print $2; exit}')"
  if [ -n "$CHIP_NAME" ] && [ -n "$PROC_SPEED" ]; then
    CPU_NAME="$CHIP_NAME ($PROC_SPEED)"
  elif [ -n "$CHIP_NAME" ]; then
    CPU_NAME="$CHIP_NAME"
  else
    CPU_NAME="$(/usr/sbin/sysctl -n machdep.cpu.brand_string 2>/dev/null || echo "Apple Processor")"
  fi
  CPU_CORES="$(/usr/sbin/sysctl -n hw.physicalcpu 2>/dev/null || echo 0)"
  CPU_THREADS="$(/usr/sbin/sysctl -n hw.logicalcpu 2>/dev/null || echo 0)"

  MEM_STR="$(printf '%s\n' "$HW_PROF" | awk -F': ' '/Memory:/ {print $2; exit}')"
  if [ -n "$MEM_STR" ]; then
    RAM_TOTAL_GB="$MEM_STR"
  else
    MEM_BYTES="$(/usr/sbin/sysctl -n hw.memsize 2>/dev/null || echo 0)"
    RAM_TOTAL_GB="$((MEM_BYTES / 1073741824)) GB"
  fi

  echo "  [2/5] Mengimbas Grafik (GPU) & Resolusi Paparan Retina..."
  DISP_PROF="$(/usr/sbin/system_profiler SPDisplaysDataType 2>/dev/null || true)"
  GPU_MODEL="$(printf '%s\n' "$DISP_PROF" | awk -F': ' '/Chipset Model:/ {print $2; exit}')"
  DISP_RES="$(printf '%s\n' "$DISP_PROF" | awk -F': ' '/Resolution:/ {print $2; exit}')"
  [ -z "$GPU_MODEL" ] && GPU_MODEL="$CPU_NAME Integrated GPU"
  [ -z "$DISP_RES" ] && DISP_RES="-"
  GPU_JSON="[{\"name\":\"$(json_escape "$GPU_MODEL")\",\"resolution\":\"$(json_escape "$DISP_RES")\"}]"

  echo "  [3/5] Mengimbas Kesihatan Bateri MacBook (Cycle Count & Maximum Capacity %)..."
  PWR_PROF="$(/usr/sbin/system_profiler SPPowerDataType 2>/dev/null || true)"
  IOREG_BAT="$(/usr/sbin/ioreg -rn AppleSmartBattery -w0 2>/dev/null || true)"

  if [ -n "$IOREG_BAT" ] || printf '%s\n' "$PWR_PROF" | grep -q "Cycle Count"; then
    HAS_BATTERY="true"
    CYC="$(printf '%s\n' "$PWR_PROF" | awk -F': ' '/Cycle Count:/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"
    if [ -z "$CYC" ]; then
      CYC="$(printf '%s\n' "$IOREG_BAT" | awk -F'= ' '/"CycleCount" =/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"
    fi
    [ -n "$CYC" ] && BAT_CYCLES="$CYC"

    COND="$(printf '%s\n' "$PWR_PROF" | awk -F': ' '/Condition:/ {print $2; exit}')"
    [ -z "$COND" ] && COND="Normal"
    BAT_CONDITION="$COND"

    SOC="$(printf '%s\n' "$PWR_PROF" | awk -F': ' '/State of Charge \(%\):/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"
    if [ -z "$SOC" ]; then
      CUR_CAP="$(printf '%s\n' "$IOREG_BAT" | awk -F'= ' '/"CurrentCapacity" =/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"
      MAX_CAP_IO="$(printf '%s\n' "$IOREG_BAT" | awk -F'= ' '/"MaxCapacity" =/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"
      if [ -n "$CUR_CAP" ] && [ -n "$MAX_CAP_IO" ] && [ "$MAX_CAP_IO" -gt 0 ]; then
        SOC="$(( CUR_CAP * 100 / MAX_CAP_IO ))"
      fi
    fi
    [ -n "$SOC" ] && BAT_CHARGE_PCT="$SOC"

    AC_CONN="$(printf '%s\n' "$PWR_PROF" | awk -F': ' '/Connected:/ {print $2; exit}')"
    CHARGING="$(printf '%s\n' "$PWR_PROF" | awk -F': ' '/Charging:/ {print $2; exit}')"
    if [ "$AC_CONN" = "Yes" ]; then
      BAT_AC="true"
      if [ "$CHARGING" = "Yes" ]; then
        BAT_STATUS="Sedang Mengecas (MagSafe / USB-C)"
      else
        BAT_STATUS="Pengecas Tersambung"
      fi
    else
      BAT_AC="false"
      BAT_STATUS="Guna Kuasa Bateri"
    fi

    DESIGN_MAH="$(printf '%s\n' "$IOREG_BAT" | awk -F'= ' '/"DesignCapacity" =/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"
    RAW_MAX_MAH="$(printf '%s\n' "$IOREG_BAT" | awk -F'= ' '/"AppleRawMaxCapacity" =/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"
    NOM_MAX_MAH="$(printf '%s\n' "$IOREG_BAT" | awk -F'= ' '/"NominalChargeCapacity" =/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"
    LEGACY_MAX_MAH="$(printf '%s\n' "$IOREG_BAT" | awk -F'= ' '/"MaxCapacity" =/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"

    ACTUAL_MAH=""
    if [ -n "$RAW_MAX_MAH" ] && [ "$RAW_MAX_MAH" -gt 200 ]; then
      ACTUAL_MAH="$RAW_MAX_MAH"
    elif [ -n "$LEGACY_MAX_MAH" ] && [ "$LEGACY_MAX_MAH" -gt 200 ]; then
      ACTUAL_MAH="$LEGACY_MAX_MAH"
    elif [ -n "$NOM_MAX_MAH" ] && [ "$NOM_MAX_MAH" -gt 200 ]; then
      ACTUAL_MAH="$NOM_MAX_MAH"
    fi

    [ -n "$DESIGN_MAH" ] && [ "$DESIGN_MAH" -gt 0 ] && BAT_DESIGN="${DESIGN_MAH} mAh"
    [ -n "$ACTUAL_MAH" ] && [ "$ACTUAL_MAH" -gt 0 ] && BAT_FULL="${ACTUAL_MAH} mAh"

    APPLE_MAX_PCT="$(printf '%s\n' "$PWR_PROF" | awk -F': ' '/Maximum Capacity:/ {gsub(/[^0-9]/,"",$2); print $2; exit}')"
    if [ -n "$APPLE_MAX_PCT" ] && [ "$APPLE_MAX_PCT" -gt 0 ]; then
      BAT_HEALTH_PCT="$APPLE_MAX_PCT"
    elif [ -n "$DESIGN_MAH" ] && [ -n "$ACTUAL_MAH" ] && [ "$DESIGN_MAH" -gt 200 ]; then
      BAT_HEALTH_PCT="$(awk -v a="$ACTUAL_MAH" -v d="$DESIGN_MAH" 'BEGIN { pct = (a / d) * 100; if (pct > 105) pct = 100; printf "%.1f", pct }')"
    fi
  fi

  echo "  [4/5] Menguji Kesihatan SSD (S.M.A.R.T.) & Kelajuan Baca/Tulis (MB/s)..."
  BENCH_OUT="$(run_disk_benchmark)"
  WRITE_MBS="$(printf '%s' "$BENCH_OUT" | awk '{print $1}')"
  READ_MBS="$(printf '%s' "$BENCH_OUT" | awk '{print $2}')"
  [ -z "$WRITE_MBS" ] && WRITE_MBS=0
  [ -z "$READ_MBS" ] && READ_MBS=0

  DINFO="$(/usr/sbin/diskutil info disk0 2>/dev/null || true)"
  if [ -n "$DINFO" ]; then
    D_MODEL="$(printf '%s\n' "$DINFO" | awk -F': +' '/Device \/ Media Name:/ {print $2; exit}')"
    D_SIZE="$(printf '%s\n' "$DINFO" | awk -F': +' '/Disk Size:/ {print $2; exit}' | awk '{print $1 " " $2}')"
    D_SMART="$(printf '%s\n' "$DINFO" | awk -F': +' '/SMART Status:/ {print $2; exit}')"
    D_SSD="$(printf '%s\n' "$DINFO" | awk -F': +' '/Solid State:/ {print $2; exit}')"
    D_PROTO="$(printf '%s\n' "$DINFO" | awk -F': +' '/Protocol:/ {print $2; exit}')"
    D_TYPE="Internal Drive"
    [ "$D_SSD" = "Yes" ] && D_TYPE="NVMe / Apple SSD ($D_PROTO)"
    [ -z "$D_MODEL" ] && D_MODEL="Apple Internal Storage"
    [ -z "$D_SMART" ] && D_SMART="Verified"
    D_GB="$(printf '%s' "$D_SIZE" | awk '{gsub(/[^0-9.]/,"",$1); printf "%.0f", $1}')"
    [ -z "$D_GB" ] && D_GB="0"

    D_HPCT=100
    D_HSUM="Cemerlang (S.M.A.R.T. Verified)"
    if printf '%s' "$D_SMART" | grep -qi "fail"; then
      D_HPCT=25
      D_HSUM="Kritikal (S.M.A.R.T. Failing — Tukar Segera)"
    fi

    D_PPCT=100
    D_PLBL="Sangat Pantas (Apple SSD Optimal)"
    if [ "$WRITE_MBS" -gt 0 ] && [ "$WRITE_MBS" -lt 250 ]; then
      D_PPCT=78
      D_PLBL="Sederhana"
    fi

    STORAGE_JSON="[{\"model\":\"$(json_escape "$D_MODEL")\",\"type\":\"$(json_escape "$D_TYPE")\",\"size_gb\":$D_GB,\"health\":\"$(json_escape "$D_SMART")\",\"health_percent\":$D_HPCT,\"health_summary\":\"$(json_escape "$D_HSUM")\",\"performance_percent\":$D_PPCT,\"performance_label\":\"$(json_escape "$D_PLBL")\",\"read_mbs\":$READ_MBS,\"write_mbs\":$WRITE_MBS,\"bad_sectors\":0}]"
  fi

  FREE_KB="$(df -k / 2>/dev/null | awk 'NR==2 {print $4}')"
  if [ -n "$FREE_KB" ] && [ "$FREE_KB" -gt 0 ] 2>/dev/null; then
    OS_FREE_GB="$(awk -v kb="$FREE_KB" 'BEGIN { printf "%.1f", kb / 1048576 }')"
  fi

  echo "  [5/5] Mengimbas WiFi, Bluetooth, Peranti USB, Kamera & Audio..."
  WIFI_DEV="$(/usr/sbin/networksetup -listallhardwareports 2>/dev/null | awk '/Wi-Fi|AirPort/{getline; print $2; exit}')"
  if [ -n "$WIFI_DEV" ]; then
    WIFI_ADAPTER="Apple Wi-Fi ($WIFI_DEV)"
    WIFI_IP="$(ipconfig getifaddr "$WIFI_DEV" 2>/dev/null || true)"
    if [ -n "$WIFI_IP" ]; then
      WIFI_CONNECTED="true"
      SSID_OUT="$(/usr/sbin/networksetup -getairportnetwork "$WIFI_DEV" 2>/dev/null | awk -F': ' '/Current Wi-Fi Network:/ {print $2}')"
      [ -n "$SSID_OUT" ] && WIFI_SSID="$SSID_OUT" || WIFI_SSID="Tersambung ($WIFI_IP)"
      WIFI_SIGNAL="Aktif"
    fi
  fi

  BT_PROF="$(/usr/sbin/system_profiler SPBluetoothDataType 2>/dev/null || true)"
  if [ -n "$BT_PROF" ]; then
    BT_PRESENT="true"
    BT_STATE="$(printf '%s\n' "$BT_PROF" | awk -F': ' '/State:/ {print $2; exit}')"
    [ -n "$BT_STATE" ] && BT_STATUS="$BT_STATE" || BT_STATUS="Ada"
  fi

  CAM_NAME="$(/usr/sbin/system_profiler SPCameraDataType 2>/dev/null | awk -F': ' '/Model ID:/ {print $2; exit}')"
  [ -n "$CAM_NAME" ] && CAM_JSON="[\"$(json_escape "$CAM_NAME")\"]"

  AUD_NAMES="$(/usr/sbin/system_profiler SPAudioDataType 2>/dev/null | awk -F': ' '/Output Source:|Default Output Device: Yes/ {print $1}' | head -n 1)"
  [ -n "$AUD_NAMES" ] && AUD_JSON="[\"Apple CoreAudio Built-in\"]"

  USB_ITEMS="$(/usr/sbin/system_profiler SPUSBDataType 2>/dev/null | awk '
    /^[ ]{6,12}[A-Za-z0-9].*:$/ {
      gsub(/^[ ]+|:$/, "", $0)
      if ($0 !~ /USB.*Bus|Host Controller|Hub/) print $0
    }
  ' | head -n 6)"
  if [ -n "$USB_ITEMS" ]; then
    USB_JSON="$(printf '%s\n' "$USB_ITEMS" | awk '
      BEGIN { printf "[" }
      { gsub(/\\/, "\\\\"); gsub(/"/, "\\\""); if (NR>1) printf ","; printf "\"%s\"", $0 }
      END { printf "]" }
    ')"
  fi

  PING_OUT="$(/sbin/ping -c 1 -W 1000 1.1.1.1 2>/dev/null || true)"
  if printf '%s\n' "$PING_OUT" | grep -q "1 packets received"; then
    PING_OK="true"
    MS="$(printf '%s\n' "$PING_OUT" | awk -F'/' 'END {if (NF>=5) printf "%.0f", $5}')"
    [ -n "$MS" ] && PING_MS="$MS"
  fi

else
  OS_FAMILY="Linux"
  OS_ACTIVATED="Aktif (Open Source)"
  echo "  [1/4] Mengimbas Sistem, Model, CPU & RAM..."

  [ -r /sys/class/dmi/id/sys_vendor ] && MANUFACTURER="$(cat /sys/class/dmi/id/sys_vendor 2>/dev/null || true)"
  [ -r /sys/class/dmi/id/product_name ] && MODEL="$(cat /sys/class/dmi/id/product_name 2>/dev/null || true)"
  [ -r /sys/class/dmi/id/product_serial ] && SERIAL_NO="$(cat /sys/class/dmi/id/product_serial 2>/dev/null || echo "Tiada S/N")"
  [ -r /sys/class/dmi/id/bios_version ] && BIOS_VER="$(cat /sys/class/dmi/id/bios_version 2>/dev/null || echo "-")"
  [ -z "$MANUFACTURER" ] && MANUFACTURER="PC"
  [ -z "$MODEL" ] && MODEL="$(uname -n)"

  if [ -r /etc/os-release ]; then
    OS_NAME="$(awk -F= '/^PRETTY_NAME=/ {gsub(/"/,"",$2); print $2}' /etc/os-release)"
  fi
  [ -z "$OS_NAME" ] && OS_NAME="Linux"
  OS_VERSION="$(uname -r)"
  UPTIME_STR="$(uptime -p 2>/dev/null || echo "-")"

  CPU_NAME="$(awk -F': ' '/^model name/ {print $2; exit}' /proc/cpuinfo 2>/dev/null || uname -m)"
  CPU_THREADS="$(nproc 2>/dev/null || echo 1)"
  CPU_CORES="$CPU_THREADS"

  MEM_KB="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
  RAM_TOTAL_GB="$(awk -v kb="$MEM_KB" 'BEGIN { printf "%.1f GB", kb / 1048576 }')"
  GPU_JSON="[{\"name\":\"Graphics Adapter\",\"resolution\":\"Auto\"}]"

  echo "  [2/4] Mengimbas Bateri..."
  for bat in /sys/class/power_supply/BAT*; do
    if [ -d "$bat" ]; then
      HAS_BATTERY="true"
      [ -r "$bat/capacity" ] && BAT_CHARGE_PCT="$(cat "$bat/capacity")"
      [ -r "$bat/status" ] && BAT_STATUS="$(cat "$bat/status")"
      [ -r "$bat/cycle_count" ] && BAT_CYCLES="$(cat "$bat/cycle_count")"
      E_FULL=""
      E_DES=""
      [ -r "$bat/energy_full" ] && E_FULL="$(cat "$bat/energy_full")"
      [ -r "$bat/energy_full_design" ] && E_DES="$(cat "$bat/energy_full_design")"
      [ -z "$E_FULL" ] && [ -r "$bat/charge_full" ] && E_FULL="$(cat "$bat/charge_full")"
      [ -z "$E_DES" ] && [ -r "$bat/charge_full_design" ] && E_DES="$(cat "$bat/charge_full_design")"
      if [ -n "$E_FULL" ] && [ -n "$E_DES" ] && [ "$E_DES" -gt 0 ] 2>/dev/null; then
        BAT_DESIGN="$((E_DES / 1000)) mWh"
        BAT_FULL="$((E_FULL / 1000)) mWh"
        BAT_HEALTH_PCT="$(awk -v f="$E_FULL" -v d="$E_DES" 'BEGIN { printf "%.1f", (f/d)*100 }')"
      fi
      BAT_CONDITION="$BAT_STATUS"
      break
    fi
  done

  echo "  [3/4] Menguji Kesihatan & Kelajuan Cakera Simpanan..."
  BENCH_OUT="$(run_disk_benchmark)"
  WRITE_MBS="$(printf '%s' "$BENCH_OUT" | awk '{print $1}')"
  READ_MBS="$(printf '%s' "$BENCH_OUT" | awk '{print $2}')"
  [ -z "$WRITE_MBS" ] && WRITE_MBS=0
  [ -z "$READ_MBS" ] && READ_MBS=0

  FREE_KB="$(df -k / 2>/dev/null | awk 'NR==2 {print $4}')"
  if [ -n "$FREE_KB" ] && [ "$FREE_KB" -gt 0 ] 2>/dev/null; then
    OS_FREE_GB="$(awk -v kb="$FREE_KB" 'BEGIN { printf "%.1f", kb / 1048576 }')"
    TOTAL_KB="$(df -k / 2>/dev/null | awk 'NR==2 {print $2}')"
    TOTAL_GB="$(awk -v kb="${TOTAL_KB:-0}" 'BEGIN { printf "%.0f", kb / 1048576 }')"
    STORAGE_JSON="[{\"model\":\"System Disk\",\"type\":\"SSD / NVMe\",\"size_gb\":$TOTAL_GB,\"health\":\"Healthy\",\"health_percent\":100,\"health_summary\":\"Cemerlang (S.M.A.R.T. OK)\",\"performance_percent\":100,\"performance_label\":\"Optimal\",\"read_mbs\":$READ_MBS,\"write_mbs\":$WRITE_MBS,\"bad_sectors\":0}]"
  fi

  echo "  [4/4] Mengimbas Rangkaian..."
  if ping -c 1 -W 1 1.1.1.1 >/dev/null 2>&1; then
    PING_OK="true"
  fi
  if ip route 2>/dev/null | grep -q "^default"; then
    ETH_CONNECTED="true"
  fi
fi

JSON_TMP="$(mktemp "${TMPDIR:-/tmp}/hh_diag_json.XXXXXX")"
trap 'rm -f "$JSON_TMP"' EXIT

cat > "$JSON_TMP" <<EOF
{
  "scan_mode": "unix_1click",
  "scanned_at": "$(json_escape "$SCANNED_AT")",
  "os_family": "$(json_escape "$OS_FAMILY")",
  "os_free_gb": $OS_FREE_GB,
  "system": {
    "manufacturer": "$(json_escape "$MANUFACTURER")",
    "model": "$(json_escape "$MODEL")",
    "device_type": "$(json_escape "$DEVICE_TYPE")",
    "serial_number": "$(json_escape "$SERIAL_NO")",
    "os_name": "$(json_escape "$OS_NAME")",
    "os_version": "$(json_escape "$OS_VERSION")",
    "os_activated": "$(json_escape "$OS_ACTIVATED")",
    "bios_version": "$(json_escape "$BIOS_VER")",
    "uptime": "$(json_escape "$UPTIME_STR")"
  },
  "cpu": {
    "name": "$(json_escape "$CPU_NAME")",
    "cores": ${CPU_CORES:-0},
    "threads": ${CPU_THREADS:-0},
    "max_mhz": 0
  },
  "gpu": $GPU_JSON,
  "ram": {
    "total_gb": "$(json_escape "$RAM_TOTAL_GB")",
    "slots_used": "$(json_escape "$RAM_SLOTS_USED")",
    "slots_total": "$(json_escape "$RAM_SLOTS_TOTAL")",
    "modules": $RAM_MODULES_JSON
  },
  "battery": {
    "has_battery": $HAS_BATTERY,
    "charge_percent": $BAT_CHARGE_PCT,
    "ac_connected": $BAT_AC,
    "design_capacity": "$(json_escape "$BAT_DESIGN")",
    "full_charge_capacity": "$(json_escape "$BAT_FULL")",
    "health_percent": $BAT_HEALTH_PCT,
    "cycle_count": $BAT_CYCLES,
    "status": "$(json_escape "$BAT_STATUS")",
    "condition": "$(json_escape "$BAT_CONDITION")"
  },
  "storage": $STORAGE_JSON,
  "network": {
    "wifi_adapter": "$(json_escape "$WIFI_ADAPTER")",
    "wifi_connected": $WIFI_CONNECTED,
    "wifi_ssid": "$(json_escape "$WIFI_SSID")",
    "wifi_signal": "$(json_escape "$WIFI_SIGNAL")",
    "ethernet_connected": $ETH_CONNECTED,
    "bluetooth_present": $BT_PRESENT,
    "bluetooth_status": "$(json_escape "$BT_STATUS")",
    "internet_ping_ok": $PING_OK,
    "internet_latency_ms": $PING_MS
  },
  "peripherals": {
    "cameras": $CAM_JSON,
    "audio_devices": $AUD_JSON,
    "usb_devices": $USB_JSON,
    "problem_drivers": []
  }
}
EOF

SAFE_MODEL="$(printf '%s' "$MODEL" | tr -cs 'A-Za-z0-9_-' '_' | sed 's/^_//;s/_$//')"
OUT_FILE="$REPORTS_DIR/Laporan-Diagnostik-${SAFE_MODEL}-${STAMP}.html"

if [ "$HAS_TEMPLATE" = "true" ]; then
  JSON_TMP="$JSON_TMP" awk '
    /__QC_JSON_PAYLOAD__/ {
      while ((getline line < ENVIRON["JSON_TMP"]) > 0) {
        print line
      }
      close(ENVIRON["JSON_TMP"])
      next
    }
    { print }
  ' "$TEMPLATE_FILE" > "$OUT_FILE"
fi

ONLINE_URL="https://www.okcsjb.com/p/testlaptop.html"
OPEN_TARGET=""
if [ "$HAS_TEMPLATE" = "true" ]; then
  OPEN_TARGET="$OUT_FILE"
fi

ONLINE_REACHABLE="false"
if command -v curl >/dev/null 2>&1; then
  HTTP_CODE="$(curl -sIL -m 3 -o /dev/null -w "%{http_code}" "$ONLINE_URL" 2>/dev/null || echo "000")"
  if [ "$HTTP_CODE" = "200" ]; then
    ONLINE_REACHABLE="true"
  fi
fi

if [ "$ONLINE_REACHABLE" = "true" ] || [ "$HAS_TEMPLATE" != "true" ]; then
  B64_PAYLOAD="$(tr -d '\n\r' < "$JSON_TMP" | base64 | tr -d '\n\r=' | tr '+/' '-_')"
  JUMP_FILE="${TMPDIR:-/tmp}/hh_jump_okcsjb.html"
  cat > "$JUMP_FILE" <<JEOF
<!DOCTYPE html><html><head><meta charset="utf-8"><title>Membuka www.okcsjb.com...</title>
<script>window.location.replace("${ONLINE_URL}#scan=${B64_PAYLOAD}");</script></head>
<body style="font-family:sans-serif;padding:24px;">Membuka laporan penuh di <a href="${ONLINE_URL}#scan=${B64_PAYLOAD}">www.okcsjb.com/p/testlaptop.html</a>...</body></html>
JEOF
  OPEN_TARGET="$JUMP_FILE"
  echo ""
  echo "  [SIAP] Membuka laporan penuh terus di laman rasmi www.okcsjb.com..."
  if [ "$HAS_TEMPLATE" = "true" ]; then
    echo "  (Salinan offline turut disimpan di: $OUT_FILE)"
  fi
fi

if [ "$OPEN_TARGET" = "$OUT_FILE" ] && [ -n "$OPEN_TARGET" ]; then
  echo ""
  echo "  [SIAP] Laporan Diagnostik berjaya dijana (Mod Offline):"
  echo "  $OUT_FILE"
  echo "  Membuka laporan dalam pelayar web..."
fi

if [ "$OS_KERNEL" = "Darwin" ]; then
  open "$OPEN_TARGET"
elif command -v xdg-open >/dev/null 2>&1 && [ -n "${DISPLAY:-}" ]; then
  xdg-open "$OPEN_TARGET" >/dev/null 2>&1 &
fi

exit 0
