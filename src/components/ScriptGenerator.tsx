import React, { useState } from 'react';
import { OEMProfile, WizardExitTriggerConfig } from '../types';
import { Copy, Check, Download, Terminal, Code2, ShieldAlert, Cpu, FileCode } from 'lucide-react';
import { QrCodeGenerator } from './QrCodeGenerator';
import { TriggerPreferenceSelector } from './TriggerPreferenceSelector';
import { ANDROID_BACKGROUND_SERVICE_FILES } from '../data/androidBackgroundServiceCode';

interface ScriptGeneratorProps {
  selectedProfile: OEMProfile;
  triggerConfig?: WizardExitTriggerConfig;
  onOpenTriggerSettings?: () => void;
}

export const ScriptGenerator: React.FC<ScriptGeneratorProps> = ({ 
  selectedProfile,
  triggerConfig,
  onOpenTriggerSettings,
}) => {
  const [activeTab, setActiveTab] = useState<'bash' | 'python' | 'magisk' | 'init_rc' | 'accessibility_service' | 'qr' | 'kotlin_service'>('bash');
  const [copied, setCopied] = useState<boolean>(false);
  const [includeInteractivePrompt, setIncludeInteractivePrompt] = useState<boolean>(true);

  const getBashScript = () => {
    const settingsCmds = selectedProfile.provisionSettings
      .map(s => `  adb -s "$DEVICE" shell settings put ${s.namespace} ${s.key} ${s.value}`)
      .join('\n');

    const disableCmds = [
      `  adb -s "$DEVICE" shell pm disable-user --user 0 ${selectedProfile.setupPackage}`,
      ...selectedProfile.secondaryPackages.map(
        pkg => `  adb -s "$DEVICE" shell pm disable-user --user 0 ${pkg}`
      )
    ].join('\n');

    const triggerBashBlock = triggerConfig?.type === 'time_interval'
      ? `    echo "[i] Trigger Preference: Waiting ${triggerConfig.intervalSeconds || 300}s from startup before exiting wizard..."
    sleep ${triggerConfig.intervalSeconds || 300}`
      : triggerConfig?.type === 'app_launch'
      ? `    echo "[i] Trigger Preference: Waiting for app launch: ${triggerConfig.triggerAppPackage || 'com.android.chrome'}..."
    while ! adb -s "$DEVICE" shell dumpsys window 2>/dev/null | grep -q "${triggerConfig.triggerAppPackage || 'com.android.chrome'}"; do
      sleep 0.5
    done
    echo "[✓] App ${triggerConfig.triggerAppPackage || 'com.android.chrome'} launch detected! Proceeding..."`
      : `    echo "[+] Trigger Preference: Immediate exit on phone startup..."`;

    return `#!/usr/bin/env bash
# ==============================================================================
# PowerStage Pro: Automated Android Setup Staging & Provisioning Daemon
# Target: ${selectedProfile.name} (${selectedProfile.setupPackage})
# Trigger Policy: ${triggerConfig?.type || 'startup_immediate'}
# ==============================================================================

set -euo pipefail

INTERACTIVE=${includeInteractivePrompt ? 'true' : 'false'}

echo "=========================================================="
echo " PowerStage Pro Daemon Active"
echo " Monitoring USB ports for device power-on events..."
echo " Target Package: ${selectedProfile.setupPackage}"
echo " Exit Trigger: ${triggerConfig?.type || 'startup_immediate'}"
echo " Interactive Confirmation: $INTERACTIVE"
echo "=========================================================="

while true; do
  echo "[$(date +'%T')] Waiting for device connection..."
  adb wait-for-device

  DEVICE=$(adb devices | grep -w "device" | awk '{print $1}' | head -n 1)
  if [ -z "$DEVICE" ]; then
    sleep 1
    continue
  fi

  echo "[$(date +'%T')] Phone detected ($DEVICE). Waiting for boot completion..."

  # Spin-poll sys.boot_completed
  while [ "$(adb -s "$DEVICE" shell getprop sys.boot_completed 2>/dev/null | tr -d '\\r')" != "1" ]; do
    sleep 0.1
  done

  MODEL=$(adb -s "$DEVICE" shell getprop ro.product.model 2>/dev/null | tr -d '\\r')
  echo ""
  echo ">>> PHONE TURNED ON: $MODEL ($DEVICE) <<<"

  PROCEED="Y"
  if [ "$INTERACTIVE" = "true" ]; then
    read -r -p "Phone is turned on. Do you wish to exit the setup wizard? [Y/n]: " USER_INPUT
    USER_INPUT=\${USER_INPUT:-Y}
    if [[ ! "$USER_INPUT" =~ ^[Yy]$ ]]; then
      echo "[-] Kept Setup Wizard active. Skipping staging exit."
      PROCEED="N"
    fi
  fi

  if [ "$PROCEED" = "Y" ]; then
    START_TIME=$(date +%s%N)
${triggerBashBlock}
    echo "[+] Exiting setup wizard now..."

    # Mark device provisioned
${settingsCmds}

    # Disable Setup Wizard package
${disableCmds}

    # Dismiss keyguard and launch home screen
    adb -s "$DEVICE" shell am start -a android.intent.action.MAIN -c android.intent.category.HOME >/dev/null 2>&1
    adb -s "$DEVICE" shell wm dismiss-keyguard >/dev/null 2>&1
    adb -s "$DEVICE" shell input keyevent 82 >/dev/null 2>&1

    END_TIME=$(date +%s%N)
    ELAPSED_MS=$(( (END_TIME - START_TIME) / 1000000 ))
    echo "[✓] SUCCESS: Setup wizard exited in \${ELAPSED_MS}ms! Home screen unlocked."
  fi

  echo "----------------------------------------------------------"
  echo "Waiting for next device cycle (unplug/reboot)..."
  while adb devices | grep -q "$DEVICE"; do
    sleep 2
  done
done
`;
  };

  const getPythonScript = () => {
    const triggerPyBlock = triggerConfig?.type === 'time_interval'
      ? `    print(f"[i] Trigger Preference: Waiting ${triggerConfig.intervalSeconds || 300}s from startup...")
    time.sleep(${triggerConfig.intervalSeconds || 300})`
      : triggerConfig?.type === 'app_launch'
      ? `    print(f"[i] Trigger Preference: Waiting for app launch: ${triggerConfig.triggerAppPackage || 'com.android.chrome'}...")
    while "${triggerConfig.triggerAppPackage || 'com.android.chrome'}" not in run_adb(f"-s {serial} shell dumpsys window"):
        time.sleep(0.5)
    print("[✓] App launch detected! Proceeding with teardown...")`
      : `    print(f"[+] Immediate exit preference active on {serial}...")`;

    return `#!/usr/bin/env python3
"""
PowerStage Pro - High-Performance Python Boot Watcher
Exits Android setup wizards based on selected trigger configuration.
Trigger: ${triggerConfig?.type || 'startup_immediate'}
"""

import time
import subprocess
import sys

TARGET_PACKAGE = "${selectedProfile.setupPackage}"
INTERACTIVE = ${includeInteractivePrompt ? 'True' : 'False'}

def run_adb(cmd):
    return subprocess.run(f"adb {cmd}", shell=True, capture_output=True, text=True).stdout.strip()

def exit_setup_wizard(serial):
${triggerPyBlock}
    print(f"[+] Executing exit commands on {serial}...")
    run_adb(f"-s {serial} shell settings put global device_provisioned 1")
    run_adb(f"-s {serial} shell settings put secure user_setup_complete 1")
    run_adb(f"-s {serial} shell pm disable-user --user 0 {TARGET_PACKAGE}")
    run_adb(f"-s {serial} shell am start -a android.intent.action.MAIN -c android.intent.category.HOME")
    run_adb(f"-s {serial} shell wm dismiss-keyguard")
    print(f"[✓] Setup wizard successfully terminated on {serial}!")

def main():
    print(f"PowerStage Pro Daemon active for: {TARGET_PACKAGE}")
    while True:
        subprocess.run("adb wait-for-device", shell=True)
        devices = [line.split()[0] for line in run_adb("devices").splitlines()[1:] if "device" in line]
        
        for dev in devices:
            booted = run_adb(f"-s {dev} shell getprop sys.boot_completed")
            if booted == "1":
                model = run_adb(f"-s {dev} shell getprop ro.product.model")
                print(f"\\n[BOOT DETECTED] Phone {model} ({dev}) turned on.")
                
                proceed = True
                if INTERACTIVE:
                    ans = input("Do you wish to exit the setup wizard? [Y/n]: ").strip().lower()
                    if ans not in ('', 'y', 'yes'):
                        proceed = False
                        print("Kept setup wizard.")
                
                if proceed:
                    exit_setup_wizard(dev)
                    
        time.sleep(1)

if __name__ == "__main__":
    main()
`;
  };

  const getMagiskScript = () => {
    const triggerMagiskBlock = triggerConfig?.type === 'time_interval'
      ? `
# Trigger Preference: Sleep interval
sleep ${triggerConfig.intervalSeconds || 300}
`
      : triggerConfig?.type === 'app_launch'
      ? `
# Trigger Preference: Wait for app launch
while ! dumpsys window 2>/dev/null | grep -q "${triggerConfig.triggerAppPackage || 'com.android.chrome'}"; do
  sleep 1
done
`
      : '';

    const watchedPackages = Array.from(new Set([
      selectedProfile.setupPackage,
      'com.google.android.setupwizard',
      'com.android.setupwizard',
      'com.android.provision',
      'com.sec.android.app.SecSetupWizard',
      ...selectedProfile.secondaryPackages,
    ])).join('\n');

    const provisionCmds = selectedProfile.provisionSettings
      .map((s) => `settings put ${s.namespace} ${s.key} ${s.value} 2>/dev/null`)
      .join('\n');

    return `#!/system/bin/sh
# /data/adb/service.d/powerstage_staging.sh (chmod 0755)
# System-level root initialization monitor: detects active setup wizards,
# force-stops them immediately, and routes the user to the Home launcher.

LOG_TAG="PowerStage_ServiceGuard"
GUARD_WINDOW_SEC=60
POLL_INTERVAL_SEC=0.5

WATCHED_WIZARDS="
${watchedPackages}
"

log_msg() {
  log -p i -t "$LOG_TAG" "$1" 2>/dev/null || echo "[$LOG_TAG] $1"
}

while [ "$(getprop sys.boot_completed 2>/dev/null | tr -d '\\r')" != "1" ]; do
  sleep 0.1
done
${triggerMagiskBlock}
log_msg "Boot completed (sys.boot_completed=1). Committing provisioning flags..."
${provisionCmds}
settings put global device_provisioned 1 2>/dev/null
settings put secure user_setup_complete 1 2>/dev/null

is_wizard_active() {
  local pkg="$1"
  if command -v pidof >/dev/null 2>&1; then
    pidof "$pkg" >/dev/null 2>&1 && return 0
  fi
  ps -A -o NAME 2>/dev/null | grep -Fxq "$pkg" && return 0
  dumpsys window displays 2>/dev/null | grep -Fq "$pkg" && return 0
  return 1
}

ELAPSED_HALF_SECS=0
MAX_HALF_SECS=$((GUARD_WINDOW_SEC * 2))

while [ "$ELAPSED_HALF_SECS" -lt "$MAX_HALF_SECS" ]; do
  INTERCEPTED=0
  for PKG in $WATCHED_WIZARDS; do
    [ -z "$PKG" ] && continue
    if is_wizard_active "$PKG"; then
      log_msg "Active setup wizard detected ($PKG) — running am force-stop & routing Home."
      am force-stop "$PKG" >/dev/null 2>&1
      pm disable-user --user 0 "$PKG" >/dev/null 2>&1
      INTERCEPTED=1
    fi
  done

  if [ "$INTERCEPTED" -eq 1 ]; then
    am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000 >/dev/null 2>&1
    wm dismiss-keyguard >/dev/null 2>&1
  fi

  sleep "$POLL_INTERVAL_SEC"
  ELAPSED_HALF_SECS=$((ELAPSED_HALF_SECS + 1))
done

log_msg "Initialization monitor finished cleanly."
exit 0
`;
  };

  const getInitRcScript = () => {
    const watchedPackages = Array.from(new Set([
      selectedProfile.setupPackage,
      'com.google.android.setupwizard',
      'com.android.setupwizard',
      'com.android.provision',
      'com.sec.android.app.SecSetupWizard',
      ...selectedProfile.secondaryPackages,
    ])).join(' ');

    return `# ==============================================================================
# PART 1: /system/etc/init/init.powerstage_oobe.rc (chmod 0644)
# Android init system service definition triggered on device initialization
# ==============================================================================
on property:sys.boot_completed=1
    start powerstage_oobe_guard

service powerstage_oobe_guard /system/bin/sh /system/bin/powerstage_oobe_guard.sh
    class late_start
    user root
    group root system shell
    oneshot
    seclabel u:r:su:s0

# ==============================================================================
# PART 2: /system/bin/powerstage_oobe_guard.sh (chmod 0755)
# Monitors process table & window focus for setup wizards and force-stops them
# ==============================================================================
#!/system/bin/sh
LOG_TAG="PowerStage_InitGuard"
WATCHED_PACKAGES="${watchedPackages}"
MAX_CHECKS=120 # 60 seconds at 0.5s polling

while [ "$(getprop sys.boot_completed 2>/dev/null | tr -d '\\r')" != "1" ]; do
  sleep 0.1
done

settings put global device_provisioned 1 2>/dev/null
settings put secure user_setup_complete 1 2>/dev/null

COUNT=0
while [ "$COUNT" -lt "$MAX_CHECKS" ]; do
  HIT=0
  for PKG in $WATCHED_PACKAGES; do
    if pidof "$PKG" >/dev/null 2>&1 || dumpsys window displays 2>/dev/null | grep -Fq "$PKG"; then
      log -p i -t "$LOG_TAG" "Force-stopping setup wizard: $PKG"
      am force-stop "$PKG" >/dev/null 2>&1
      pm disable-user --user 0 "$PKG" >/dev/null 2>&1
      HIT=1
    fi
  done

  if [ "$HIT" -eq 1 ]; then
    am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000 >/dev/null 2>&1
    wm dismiss-keyguard >/dev/null 2>&1
  fi

  sleep 0.5
  COUNT=$((COUNT + 1))
done
exit 0
`;
  };

  const getAccessibilityServiceScript = () => {
    const watchedList = Array.from(new Set([
      selectedProfile.setupPackage,
      'com.google.android.setupwizard',
      'com.android.setupwizard',
      'com.android.provision',
      'com.sec.android.app.SecSetupWizard',
      'com.miui.setupwizard',
      'com.coloros.setupwizard',
      'com.motorola.setup',
      ...selectedProfile.secondaryPackages,
    ]))
      .map((pkg) => `            "${pkg}"`)
      .join(',\n');

    return `// ==============================================================================
// FILE 1: app/src/main/java/com/powerstage/staging/service/SetupWizardAccessibilityService.kt
// Detects foreground Setup Wizard packages and programmatically returns Home
// Target OEM: ${selectedProfile.name} (${selectedProfile.setupPackage})
// ==============================================================================
package com.powerstage.staging.service

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.accessibility.AccessibilityEvent

class SetupWizardAccessibilityService : AccessibilityService() {

    companion object {
        private const val TAG = "SetupWizardA11yGuard"
        private const val MIN_DISMISS_INTERVAL_MS = 400L

        private val DEFAULT_WIZARD_PACKAGES = setOf(
${watchedList}
        )

        private val WIZARD_TOKENS = listOf(
            "setupwizard",
            "oobe",
            "provision",
            "startupguide"
        )
    }

    private val watchedPackages = linkedSetOf<String>()
    private var lastActionTimeMs = 0L
    private var consecutiveHits = 0
    private var lastPackage: String? = null

    override fun onServiceConnected() {
        super.onServiceConnected()
        watchedPackages.clear()
        watchedPackages.addAll(DEFAULT_WIZARD_PACKAGES)
        discoverDynamicSetupWizards()

        serviceInfo = (serviceInfo ?: AccessibilityServiceInfo()).apply {
            eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
            feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC
            notificationTimeout = 150L
            flags = AccessibilityServiceInfo.DEFAULT
        }

        // Handle case where Setup Wizard is already foregrounded when service connects
        rootInActiveWindow?.packageName?.toString()?.let { activePkg ->
            inspectForegroundWindow(activePkg, className = "")
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null || event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkgName = event.packageName?.toString() ?: return
        val className = event.className?.toString().orEmpty()
        inspectForegroundWindow(pkgName, className)
    }

    override fun onInterrupt() {
        // Nothing to release
    }

    private fun inspectForegroundWindow(pkgName: String, className: String) {
        if (pkgName == packageName) return

        val pkgLower = pkgName.lowercase()
        val classLower = className.lowercase()
        val isWizard = watchedPackages.contains(pkgName) ||
            WIZARD_TOKENS.any { token -> pkgLower.contains(token) || classLower.contains(token) }

        if (!isWizard) {
            consecutiveHits = 0
            lastPackage = null
            return
        }

        val now = SystemClock.elapsedRealtime()
        if (now - lastActionTimeMs < MIN_DISMISS_INTERVAL_MS) return
        lastActionTimeMs = now

        consecutiveHits = if (pkgName == lastPackage) consecutiveHits + 1 else 1
        lastPackage = pkgName

        Log.i(TAG, "Detected foreground setup wizard ($pkgName / $className). Returning Home.")

        // Primary global action: return directly to Home screen
        val wentHome = performGlobalAction(GLOBAL_ACTION_HOME)

        // Fallback if Home action is rejected or wizard re-appears immediately
        if (!wentHome || consecutiveHits >= 2) {
            performGlobalAction(GLOBAL_ACTION_BACK)
            launchHomeIntent()
        }
    }

    private fun discoverDynamicSetupWizards() {
        try {
            val intent = Intent(Intent.ACTION_MAIN).apply {
                addCategory("android.intent.category.SETUP_WIZARD")
            }
            val activities = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.queryIntentActivities(
                    intent,
                    PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong())
                )
            } else {
                @Suppress("DEPRECATION")
                packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
            }
            activities.mapNotNull { it.activityInfo?.packageName }
                .filter { it != packageName }
                .forEach { watchedPackages.add(it) }
        } catch (e: Exception) {
            Log.w(TAG, "CATEGORY_SETUP_WIZARD query skipped: \${e.message}")
        }
    }

    private fun launchHomeIntent() {
        try {
            val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
            }
            startActivity(homeIntent)
        } catch (e: Exception) {
            Log.w(TAG, "CATEGORY_HOME launch failed: \${e.message}")
        }
    }
}

// ==============================================================================
// FILE 2: app/src/main/res/xml/setup_wizard_accessibility_config.xml
// ==============================================================================
/*
<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityEventTypes="typeWindowStateChanged"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagDefault"
    android:canRetrieveWindowContent="false"
    android:notificationTimeout="150" />
*/

// ==============================================================================
// FILE 3: AndroidManifest.xml (<application> service declaration)
// ==============================================================================
/*
<service
    android:name=".service.SetupWizardAccessibilityService"
    android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE"
    android:directBootAware="true"
    android:exported="false">
    <intent-filter>
        <action android:name="android.accessibilityservice.AccessibilityService" />
    </intent-filter>
    <meta-data
        android:name="android.accessibilityservice"
        android:resource="@xml/setup_wizard_accessibility_config" />
</service>
*/

// ==============================================================================
// ADB ENABLE COMMAND (Optional for automated staging benches)
// ==============================================================================
// adb shell settings put secure enabled_accessibility_services com.powerstage.staging/.service.SetupWizardAccessibilityService
// adb shell settings put secure accessibility_enabled 1
`;
  };

  const getQrJson = () => {
    return JSON.stringify({
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": "com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver",
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": "gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=",
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": "https://testdpc-latest-apk.appspot.com",
      "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
      "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true,
      "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
        "powerstage_staging_complete": true,
        "auto_exit_boot": true,
        "exit_trigger_type": triggerConfig?.type || 'startup_immediate',
        "exit_trigger_interval_seconds": triggerConfig?.intervalSeconds || 300,
        "exit_trigger_app_package": triggerConfig?.triggerAppPackage || 'com.android.chrome'
      }
    }, null, 2);
  };

  const activeContent = 
    activeTab === 'bash' ? getBashScript() :
    activeTab === 'python' ? getPythonScript() :
    activeTab === 'magisk' ? getMagiskScript() :
    activeTab === 'init_rc' ? getInitRcScript() :
    activeTab === 'accessibility_service' ? getAccessibilityServiceScript() :
    activeTab === 'kotlin_service' ? ANDROID_BACKGROUND_SERVICE_FILES[0].code :
    getQrJson();

  const handleCopy = () => {
    navigator.clipboard.writeText(activeContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const ext = 
      activeTab === 'bash' ? 'sh' :
      activeTab === 'python' ? 'py' :
      activeTab === 'magisk' ? 'sh' :
      activeTab === 'init_rc' ? 'rc' :
      activeTab === 'accessibility_service' ? 'kt' :
      activeTab === 'kotlin_service' ? 'kt' : 'json';
    const filename =
      activeTab === 'accessibility_service'
        ? 'SetupWizardAccessibilityService.kt'
        : activeTab === 'kotlin_service'
        ? 'MainActivity.kt'
        : activeTab === 'init_rc'
        ? 'init.powerstage_oobe.rc'
        : `powerstage_staging_${selectedProfile.id}.${ext}`;
    const blob = new Blob([activeContent], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4 shadow-sm">
      {/* Header & Options */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Code2 className="w-4 h-4 text-blue-600" />
            Standalone Boot Watcher Daemons &amp; Scripts
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Export ready-to-run automation scripts for host workstations, test benches, or on-device boot services.
          </p>
        </div>

        {/* Toggle Interactive Confirmation in Script */}
        <label className="flex items-center gap-2 text-xs text-slate-700 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeInteractivePrompt}
            onChange={(e) => setIncludeInteractivePrompt(e.target.checked)}
            className="rounded border-slate-300 text-blue-600 focus:ring-0"
          />
          <span>Include Yes/No confirmation prompt in script</span>
        </label>
      </div>

      {/* Active Trigger Preference Preview Card */}
      {triggerConfig && (
        <TriggerPreferenceSelector
          config={triggerConfig}
          onOpenModal={onOpenTriggerSettings}
          variant="card"
        />
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs overflow-x-auto">
        <button
          onClick={() => setActiveTab('bash')}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'bash' ? 'bg-white text-blue-700 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Linux Bash Daemon (.sh)
        </button>
        <button
          onClick={() => setActiveTab('python')}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'python' ? 'bg-white text-blue-700 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Python Multi-Device (.py)
        </button>
        <button
          onClick={() => setActiveTab('magisk')}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'magisk' ? 'bg-white text-blue-700 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          On-Device Guard (.sh)
        </button>
        <button
          onClick={() => setActiveTab('init_rc')}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'init_rc' ? 'bg-white text-blue-700 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          AOSP init.rc Service
        </button>
        <button
          onClick={() => setActiveTab('accessibility_service')}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'accessibility_service' ? 'bg-white text-blue-700 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          AccessibilityService (.kt)
        </button>
        <button
          onClick={() => setActiveTab('kotlin_service')}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
            activeTab === 'kotlin_service' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Cpu className="w-3.5 h-3.5 text-indigo-600" />
          <span>Android Boot Service (.kt)</span>
        </button>
        <button
          onClick={() => setActiveTab('qr')}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'qr' ? 'bg-white text-blue-700 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Zero-Touch DPC (JSON)
        </button>
      </div>

      {/* QR Code Graphic when QR Tab is Active */}
      {activeTab === 'qr' && (
        <div className="mb-4">
          <QrCodeGenerator
            payload={activeContent}
            title="Generated Zero-Touch Provisioning QR"
            subtitle="Scan directly with phone camera on the 6-tap Welcome screen"
            size={240}
          />
        </div>
      )}

      {/* Code Display Area */}
      <div className="relative rounded-xl bg-slate-50 border border-slate-200 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2 bg-slate-100 border-b border-slate-200 text-xs text-slate-600">
          <span className="font-mono font-medium">
            {activeTab === 'bash' && 'powerstage_staging_daemon.sh'}
            {activeTab === 'python' && 'powerstage_staging.py'}
            {activeTab === 'magisk' && 'service.sh'}
            {activeTab === 'init_rc' && 'init.powerstage_oobe.rc + powerstage_oobe_guard.sh'}
            {activeTab === 'accessibility_service' && 'SetupWizardAccessibilityService.kt'}
            {activeTab === 'kotlin_service' && 'MainActivity.kt'}
            {activeTab === 'qr' && 'zero_touch_provisioning.json'}
          </span>

          <div className="flex items-center gap-2">
            <button
              onClick={handleCopy}
              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-200 text-slate-800 border border-slate-200 text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              onClick={handleDownload}
              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-200 text-slate-800 border border-slate-200 text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>
        </div>

        <pre className="p-4 text-xs font-mono text-slate-800 overflow-x-auto max-h-[380px] leading-relaxed">
          <code>{activeContent}</code>
        </pre>
      </div>
    </div>
  );
};
