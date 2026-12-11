/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface StagingHardeningFlags {
  blockOverlayWindows?: boolean;
  disableUnknownSources?: boolean;
  disableAdbOnExit?: boolean;
  restrictUsbDataSignaling?: boolean;
  enforceHideOverlayFlag?: boolean;
}

export interface StagingRecipeConfig {
  profileName: string;
  manufacturer: string;
  targetPackage: string;
  launcherPackage?: string;
  isKioskMode: boolean;
  kioskPackage?: string;
  lockTaskPackages: string[];
  grantedPermissions: string[];
  disableKeyguard: boolean;
  disableStatusBar: boolean;
  deviceOwnerComponent: string;
  wifiSsid?: string;
  wifiPassword?: string;
  hardening?: StagingHardeningFlags;
}

export function generateAndroidEnterpriseQrPayload(config: StagingRecipeConfig): string {
  const hardening = config.hardening;
  const payload = {
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": config.deviceOwnerComponent,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": "4d8eb31a89c20f17e33527bba120405106ce607df43e936b",
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": "https://powerstage.cloud/dpc/powerstage-agent-v2.apk",
    "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
    "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true,
    "android.app.extra.PROVISIONING_WIFI_SSID": config.wifiSsid || "STAGING_WIFI_5G",
    "android.app.extra.PROVISIONING_WIFI_PASSWORD": config.wifiPassword || "StagingKey2026!",
    "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
      "kioskMode": config.isKioskMode,
      "kioskPackage": config.kioskPackage || config.targetPackage,
      "lockTaskPackages": config.lockTaskPackages,
      "permissions": config.grantedPermissions,
      "disableKeyguard": config.disableKeyguard,
      "disableStatusBar": config.disableStatusBar,
      ...(hardening ? {
        "threatHardening": {
          "blockOverlayWindows": Boolean(hardening.blockOverlayWindows),
          "disableUnknownSources": Boolean(hardening.disableUnknownSources),
          "disableAdbOnExit": Boolean(hardening.disableAdbOnExit),
          "restrictUsbDataSignaling": Boolean(hardening.restrictUsbDataSignaling),
          "enforceHideOverlayFlag": Boolean(hardening.enforceHideOverlayFlag)
        }
      } : {}),
      "stagedAt": new Date().toISOString()
    }
  };
  return JSON.stringify(payload, null, 2);
}

export function generateMultiDeviceShellScript(config: StagingRecipeConfig): string {
  const permCommands = config.grantedPermissions.map(p => {
    if (p.includes('appops') || p.includes('USAGE_STATS') || p.includes('ALERT_WINDOW')) {
      return `  adb -s "$DEV" shell appops set ${config.targetPackage} ${p.replace('android.permission.', '')} allow`;
    }
    return `  adb -s "$DEV" shell pm grant ${config.targetPackage} ${p}`;
  }).join('\n');

  const lockTaskCommands = config.lockTaskPackages.map(pkg => 
    `  adb -s "$DEV" shell dpm set-lock-task-packages ${config.deviceOwnerComponent} ${pkg}`
  ).join('\n');

  const h = config.hardening;
  const hardeningCommands: string[] = [];
  if (h?.disableUnknownSources) {
    hardeningCommands.push(`  adb -s "$DEV" shell settings put secure install_non_market_apps 0 || true`);
  }
  if (h?.blockOverlayWindows) {
    hardeningCommands.push(`  # Restrict risky third-party SYSTEM_ALERT_WINDOW overlay grants on user-installed apps`);
    hardeningCommands.push(`  for PKG in $(adb -s "$DEV" shell cmd appops query-op --op SYSTEM_ALERT_WINDOW allow 2>/dev/null | grep -vE 'com\\.android\\.|com\\.google\\.|${config.kioskPackage || config.targetPackage}'); do adb -s "$DEV" shell appops set "$PKG" SYSTEM_ALERT_WINDOW ignore || true; done`);
  }
  if (h?.restrictUsbDataSignaling) {
    hardeningCommands.push(`  adb -s "$DEV" shell setprop persist.sys.usb.config none || true`);
  }
  if (h?.disableAdbOnExit) {
    hardeningCommands.push(`  # Disable ADB debugging upon production staging completion to mitigate physical cable attacks`);
    hardeningCommands.push(`  adb -s "$DEV" shell settings put global adb_enabled 0 || true`);
  }

  return `#!/usr/bin/env bash
# ==============================================================================
# PowerStage Pro - Multi-Device Automated Staging & OOBE Exit Script
# Profile: ${config.profileName} (${config.manufacturer})
# Generated: ${new Date().toISOString()}
# ==============================================================================

set -euo pipefail

echo "======================================================="
echo " PowerStage Pro Batch Staging Engine - Multi-Device"
echo " Target Profile: ${config.profileName}"
echo "======================================================="

DEVICES=$(adb devices | grep -w "device" | awk '{print $1}')

if [ -z "$DEVICES" ]; then
  echo "[ERROR] No attached ADB devices found. Ensure USB debugging is authorized."
  exit 1
fi

COUNT=$(echo "$DEVICES" | wc -l)
echo "[INFO] Found $COUNT connected Android device(s)."

for DEV in $DEVICES; do
  echo ""
  echo ">>> [STAGING] Starting pipeline on serial: $DEV"
  
  # 1. Dismiss Setup Wizard & Commit Global Provisioning
  echo "  [1/6] Committing settings: global.device_provisioned=1 & secure.user_setup_complete=1"
  adb -s "$DEV" shell settings put global device_provisioned 1
  adb -s "$DEV" shell settings put secure user_setup_complete 1

  # 2. Disable Setup Wizard OEM package
  echo "  [2/6] Disabling setup wizard package: ${config.targetPackage}"
  adb -s "$DEV" shell pm disable-user --user 0 "${config.targetPackage}" || true

  # 3. Grant Privileged Permissions
  echo "  [3/6] Injecting privileged staging permissions..."
${permCommands}

  # 4. Configure DPC Device Owner (if specified)
  if [ -n "${config.deviceOwnerComponent}" ]; then
    echo "  [4/6] Setting Device Owner: ${config.deviceOwnerComponent}"
    adb -s "$DEV" shell dpm set-device-owner "${config.deviceOwnerComponent}" || true
${lockTaskCommands}
  fi

  # 5. Apply Mobile Threat Hardening (Overlay / Sideload / USB Lock)
  echo "  [5/6] Applying threat hardening policies..."
${hardeningCommands.length > 0 ? hardeningCommands.join('\n') : '  echo "  (No extra hardening policies toggled)"'}

  # 6. Launch Home Screen / Kiosk Launcher
  echo "  [6/6] Launching default Home Launcher..."
  adb -s "$DEV" shell am start -c android.intent.category.HOME -a android.intent.action.MAIN

  echo ">>> [SUCCESS] Device $DEV staged successfully."
done

echo ""
echo "======================================================="
echo " All $COUNT devices staged successfully by PowerStage Pro."
echo "======================================================="
`;
}

export function downloadBlob(content: string | Blob, filename: string, mimeType: string) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
