/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Hardware Safety Guard & Device Failure Recovery Playbooks
 *
 * Classifies hardware / firmware commands by operational risk level so destructive
 * commands require explicit technician confirmation, and maps real USB / ADB /
 * Fastboot / Odin / EDL / Apple Lockdown error signatures to concrete step-by-step
 * recovery instructions so a failed run never leaves a device in an unknown state.
 */

export type HardwareRiskLevel = 'safe' | 'elevated' | 'destructive';

export interface HardwareCommandRiskAssessment {
  riskLevel: HardwareRiskLevel;
  category: string;
  title: string;
  impactSummary: string;
  requiresConfirmation: boolean;
  preflightChecks: string[];
  rollbackCommand?: string;
}

export interface SafeRecoveryCommand {
  label: string;
  command: string;
  plane: 'adb' | 'fastboot' | 'host';
}

export interface HardwareRecoveryPlaybook {
  matched: boolean;
  errorClass: string;
  headline: string;
  likelyCause: string;
  deviceStateAssessment: string;
  recoverySteps: string[];
  safeRecoveryCommands: SafeRecoveryCommand[];
}

interface DestructiveRule {
  pattern: RegExp;
  category: string;
  title: string;
  impactSummary: string;
  preflightChecks: string[];
  rollbackCommand?: string;
}

const DESTRUCTIVE_RULES: DestructiveRule[] = [
  {
    pattern: /\bfastboot\b.*\b(flash|flashall|update)\b/i,
    category: 'Firmware Flash',
    title: 'Partition Firmware Write (Fastboot Flash)',
    impactSummary:
      'Overwrites flash partition contents directly on device storage. Flashing a mismatched image or losing USB power mid-write can leave the active slot unbootable.',
    preflightChecks: [
      'Confirm target device model, codename, and active A/B slot match the firmware image.',
      'Ensure battery level is above 30% and use a direct USB data cable (avoid loose hubs).',
      'Verify SHA-256 checksum of the partition image before executing.',
    ],
    rollbackCommand: 'fastboot getvar current-slot',
  },
  {
    pattern: /\bfastboot\b.*(?:\b(?:erase|format)\b|(?:\s|^)-w\b)/i,
    category: 'Partition Erase',
    title: 'Fastboot Partition Erase / Format',
    impactSummary:
      'Permanently erases target partition or userdata storage. Erasing critical boot/modem/persist partitions can break cellular radio or boot.',
    preflightChecks: [
      'Confirm owner authorization and verify the exact partition name.',
      'Never erase persist, efs, or modemst partitions unless restoring from a verified backup.',
    ],
    rollbackCommand: 'fastboot reboot',
  },
  {
    pattern: /\bfastboot\b.*\b(flashing|oem)\s+(unlock|lock|unlock_critical|lock_critical)\b/i,
    category: 'Bootloader State',
    title: 'Bootloader Lock / Unlock State Change',
    impactSummary:
      'Changing bootloader lock state triggers an automatic factory data wipe on most Android devices and can block boot if custom partitions are unsigned.',
    preflightChecks: [
      'Confirm signed stock firmware is installed before re-locking a bootloader.',
      'Back up required technician data before unlocking.',
    ],
    rollbackCommand: 'fastboot getvar unlocked',
  },
  {
    pattern: /\b(wipe_data|master_clear|factory.?reset|cmd\s+testharness\s+enable|recovery\s+--wipe)\b/i,
    category: 'Data Sanitization',
    title: 'Factory Wipe / Data Sanitization',
    impactSummary:
      'Irreversibly erases user data and installed apps on the target device.',
    preflightChecks: [
      'Confirm signed owner consent or work-order authorization.',
      'Verify any corporate accounts / MDM locks are properly released before wiping.',
    ],
  },
  {
    pattern: /(?:\bdd\s+if=|\bmkfs\.[a-z0-9_]+|\brm\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\s+\/|\bblkdiscard\b|\bsgdisk\s+--zap\b)/i,
    category: 'Raw Block Write',
    title: 'Raw Block Device / Filesystem Destruction',
    impactSummary:
      'Performs raw low-level block write or recursive deletion that can permanently corrupt storage or host files.',
    preflightChecks: [
      'Double-check exact target device path (of=) before running.',
      'Prefer partition-aware fastboot or OEM tools over raw dd writes.',
    ],
  },
  {
    pattern: /\badb\b.*\breboot\s+(edl|download|bootloader)\b/i,
    category: 'Boot Mode Transition',
    title: 'Reboot Into Low-Level Bootloader / EDL / Download Mode',
    impactSummary:
      'Transitions the handset out of Android OS into Bootloader, Odin Download, or Qualcomm EDL (9008) mode where normal ADB commands will disconnect.',
    preflightChecks: [
      'Confirm you have the matching Fastboot / Odin / EDL recovery path ready.',
      'Know the hardware key exit combo (usually Volume Down + Power held 10–15s).',
    ],
    rollbackCommand: 'fastboot reboot',
  },
  {
    pattern: /\b(pm\s+uninstall|dpm\s+remove-active-admin|fastboot\s+(--set-active|set_active))\b/i,
    category: 'System State Modification',
    title: 'Package Removal / Active Slot / Device Owner Change',
    impactSummary:
      'Modifies installed packages, active boot slot, or enterprise Device Owner state.',
    preflightChecks: [
      'Verify exact package name or target slot before executing.',
      'Confirm the alternate slot is bootable before switching A/B slots.',
    ],
    rollbackCommand: 'fastboot getvar all',
  },
];

const ELEVATED_PATTERNS: Array<{ pattern: RegExp; category: string; title: string; impact: string }> = [
  {
    pattern: /\b(pm\s+install|adb\s+install|adb\s+push|adb\s+sideload)\b/i,
    category: 'App / File Staging',
    title: 'Install APK or Push File to Device',
    impact: 'Writes packages or files onto the target handset.',
  },
  {
    pattern: /\b(pm\s+grant|pm\s+revoke|appops\s+set|dpm\s+set-device-owner|settings\s+put)\b/i,
    category: 'Policy & Permissions',
    title: 'Modify Device Settings or OS Permissions',
    impact: 'Changes runtime permissions, device settings, or MDM policy state.',
  },
  {
    pattern: /\b(adb\s+reboot|svc\s+(wifi|data|bluetooth|usb)|wm\s+(size|density))\b/i,
    category: 'Device Control',
    title: 'Device Service or Reboot Action',
    impact: 'Changes active radio/display services or restarts the device.',
  },
];

export function classifyHardwareCommand(
  rawCommand: string,
  plane?: string
): HardwareCommandRiskAssessment {
  const cmd = String(rawCommand || '').trim();
  if (!cmd) {
    return {
      riskLevel: 'safe',
      category: 'Diagnostic',
      title: 'Empty Command',
      impactSummary: 'No command entered.',
      requiresConfirmation: false,
      preflightChecks: [],
    };
  }

  for (const rule of DESTRUCTIVE_RULES) {
    if (rule.pattern.test(cmd)) {
      return {
        riskLevel: 'destructive',
        category: rule.category,
        title: rule.title,
        impactSummary: rule.impactSummary,
        requiresConfirmation: true,
        preflightChecks: rule.preflightChecks,
        rollbackCommand: rule.rollbackCommand,
      };
    }
  }

  for (const rule of ELEVATED_PATTERNS) {
    if (rule.pattern.test(cmd)) {
      return {
        riskLevel: 'elevated',
        category: rule.category,
        title: rule.title,
        impactSummary: rule.impact,
        requiresConfirmation: false,
        preflightChecks: ['Confirm target serial matches the intended handset on your bench.'],
      };
    }
  }

  return {
    riskLevel: 'safe',
    category: plane ? `${plane.toUpperCase()} Diagnostic` : 'Read-Only Diagnostic',
    title: 'Read-Only Inspection / Query',
    impactSummary: 'Non-destructive query or status check; safe to execute repeatedly.',
    requiresConfirmation: false,
    preflightChecks: [],
  };
}

interface RecoveryRule {
  pattern: RegExp;
  errorClass: string;
  headline: string;
  likelyCause: string;
  deviceStateAssessment: string;
  recoverySteps: string[];
  safeRecoveryCommands: SafeRecoveryCommand[];
}

const RECOVERY_RULES: RecoveryRule[] = [
  {
    pattern: /unauthorized|device\s+unauthorized|allow\s+usb\s+debugging/i,
    errorClass: 'ADB_UNAUTHORIZED',
    headline: 'ADB Authorization Pending on Target Phone',
    likelyCause: 'The target Android device has not yet accepted the host RSA debugging key prompt.',
    deviceStateAssessment: 'Device is healthy and booted normally; no firmware changes occurred.',
    recoverySteps: [
      'Unlock the target phone screen and tap "Always allow from this computer" -> "Allow" on the USB Debugging popup.',
      'If no popup appears, unplug the USB cable, tap "Revoke USB debugging authorizations" in Developer Options, and reconnect.',
      'Switch USB mode from "Charging only" to "File Transfer (MTP)" to re-trigger the prompt.',
    ],
    safeRecoveryCommands: [
      { label: 'Restart ADB Server', command: 'adb kill-server && adb start-server && adb devices -l', plane: 'host' },
      { label: 'List ADB Targets', command: 'adb devices -l', plane: 'host' },
    ],
  },
  {
    pattern: /device\s+offline|transport\s+error|protocol\s+fault|broken\s+pipe/i,
    errorClass: 'ADB_OFFLINE_OR_TRANSPORT_DROP',
    headline: 'USB / ADB Transport Dropped Mid-Session',
    likelyCause: 'Loose USB cable, OTG power dip, competing host ADB daemon, or stale TCP wireless socket.',
    deviceStateAssessment: 'If this happened during a read or APK install, the device is safe. If during flashing, do NOT disconnect power until bootloader status is checked.',
    recoverySteps: [
      'Restart the local ADB daemon and re-seat the USB-C data cable directly into a reliable port.',
      'On Android-to-Android Termux OTG setups, verify OTG power delivery and re-grant Termux USB permission.',
      'Run `adb devices -l` (or `fastboot devices`) to confirm the current device state before retrying.',
    ],
    safeRecoveryCommands: [
      { label: 'Reset ADB Transport', command: 'adb reconnect offline && adb devices -l', plane: 'host' },
      { label: 'Check Fastboot State', command: 'fastboot devices', plane: 'host' },
    ],
  },
  {
    pattern: /no\s+devices|device\s+not\s+found|no\s+emulators|waiting\s+for\s+any\s+device/i,
    errorClass: 'NO_DEVICE_DETECTED',
    headline: 'No Target Device Detected Over USB or Wireless ADB',
    likelyCause: 'Charge-only USB cable, USB Debugging disabled, missing Windows ADB/Fastboot driver, or device booted into Fastboot/Download mode.',
    deviceStateAssessment: 'No commands were sent to the phone; handset state is untouched.',
    recoverySteps: [
      'Swap to a known-good USB data cable (many USB-C cables are charge-only).',
      'Check if the device is actually in Fastboot or Download mode instead of Android OS.',
      'On Windows, install Google USB / Samsung USB drivers; on Termux, check `termux-usb -l`.',
    ],
    safeRecoveryCommands: [
      { label: 'Scan ADB Devices', command: 'adb devices -l', plane: 'host' },
      { label: 'Scan Fastboot Devices', command: 'fastboot devices', plane: 'host' },
    ],
  },
  {
    pattern: /not\s+allowed\s+in\s+locked\s+state|flashing\s+is\s+not\s+allowed|oem\s+unlock\s+is\s+not\s+allowed/i,
    errorClass: 'BOOTLOADER_LOCKED',
    headline: 'Bootloader Rejected Flash (Locked State)',
    likelyCause: 'The device bootloader is locked, blocking unsigned or direct Fastboot partition writes.',
    deviceStateAssessment: 'Device safely rejected the write; existing partitions were NOT modified.',
    recoverySteps: [
      'Confirm whether the device is supposed to receive official signed OTA/recovery packages instead of Fastboot flashing.',
      'To safely exit Bootloader back to Android OS immediately, run `fastboot reboot`.',
      'Only unlock bootloaders on authorized dev/test hardware where OEM Unlocking is permitted.',
    ],
    safeRecoveryCommands: [
      { label: 'Inspect Bootloader Variables', command: 'fastboot getvar unlocked', plane: 'fastboot' },
      { label: 'Safe Reboot to Android OS', command: 'fastboot reboot', plane: 'fastboot' },
    ],
  },
  {
    pattern: /slot\s+unbootable|no\s+valid\s+slot|bootloop|failed\s+to\s+load\/authenticate\s+boot/i,
    errorClass: 'SLOT_UNBOOTABLE',
    headline: 'A/B Boot Slot Failed Verification or Unbootable',
    likelyCause: 'Active A/B partition slot has an incomplete or mismatched boot/vbmeta image.',
    deviceStateAssessment: 'Device is still recoverable in Fastboot mode; the alternate A/B slot usually holds the last known-good OS.',
    recoverySteps: [
      'Check the current active slot (`fastboot getvar current-slot`).',
      'Switch to the alternate slot (`a` <-> `b`) if the previous OS was intact there, then reboot.',
      'If both slots fail, flash matching signed factory boot + vbmeta images for the exact model codename.',
    ],
    safeRecoveryCommands: [
      { label: 'Check Active Slot', command: 'fastboot getvar current-slot', plane: 'fastboot' },
      { label: 'Inspect All Slot Vars', command: 'fastboot getvar all', plane: 'fastboot' },
      { label: 'Reboot Device', command: 'fastboot reboot', plane: 'fastboot' },
    ],
  },
  {
    pattern: /access\s+denied|unable\s+to\s+claim\s+interface|claiminterface|securityerror/i,
    errorClass: 'USB_INTERFACE_BUSY',
    headline: 'USB Interface Claimed by Another Process (ADB/WebUSB Conflict)',
    likelyCause: 'The host OS `adb` server or another browser tab already holds exclusive control of the USB ADB interface.',
    deviceStateAssessment: 'Device is healthy; only the workstation USB handle is contested.',
    recoverySteps: [
      'If using the Local Host Bridge (:8765), route commands through the Host Bridge instead of raw WebUSB.',
      'If using browser WebUSB directly, run `adb kill-server` on the workstation and close duplicate PowerStage tabs.',
      'On Linux, ensure udev rules grant user read/write access to the USB vendor ID.',
    ],
    safeRecoveryCommands: [
      { label: 'Check Host ADB Ownership', command: 'adb devices -l', plane: 'host' },
      { label: 'Release Host ADB Server', command: 'adb kill-server', plane: 'host' },
    ],
  },
  {
    pattern: /econnrefused|failed\s+to\s+fetch|networkerror|8765|host\s+bridge\s+(offline|unreachable)/i,
    errorClass: 'HOST_BRIDGE_OFFLINE',
    headline: 'Local Companion Host Bridge (:8765) Is Not Running',
    likelyCause: 'The offline Companion Bundle has not been started in Termux / Windows / macOS / Linux, or Android put Termux to sleep.',
    deviceStateAssessment: 'Target phone is untouched; only the local bridge daemon needs to be started.',
    recoverySteps: [
      'Open Commercial Launch -> 01. Installers -> tap "1. Download Bundle" and run the Step 2 command in Termux/Terminal.',
      'On Android Termux, ensure `termux-wake-lock` is active and battery optimization is disabled for Termux.',
      'Return to the browser and tap "Verify Live Bridge" to confirm 127.0.0.1:8765 is reachable.',
    ],
    safeRecoveryCommands: [
      { label: 'Check Bridge Health', command: 'bridge:status', plane: 'host' },
    ],
  },
  {
    pattern: /usbmuxd|lockdown|passwordprotected|pairing\s+dialog|trust\s+this\s+computer/i,
    errorClass: 'APPLE_LOCKDOWN_TRUST',
    headline: 'Apple iOS Trust / Passcode Required for Lockdown Session',
    likelyCause: 'The connected iPhone/iPad is locked or has not trusted this workstation yet, or `usbmuxd` is not running.',
    deviceStateAssessment: 'iOS device is untouched and safe.',
    recoverySteps: [
      'Unlock the iPhone/iPad screen, tap "Trust This Computer", and enter the device passcode.',
      'On macOS/Linux, confirm `usbmuxd` and `libimobiledevice` (`idevice_id -l`) are running.',
      'On Windows, confirm Apple Mobile Device Support (iTunes / Apple Devices) service is running.',
    ],
    safeRecoveryCommands: [
      { label: 'List iOS Devices (libimobiledevice)', command: 'idevice_id -l', plane: 'host' },
    ],
  },
  {
    pattern: /9008|qdloader|sahara|firehose|odin|download\s+mode|pit\s+mapping/i,
    errorClass: 'LOW_LEVEL_DOWNLOAD_MODE',
    headline: 'Device in Low-Level Download / Qualcomm EDL (9008) Mode',
    likelyCause: 'Handset is in Samsung Odin Download Mode or Qualcomm Emergency Download Mode waiting for signed firmware or a hard exit.',
    deviceStateAssessment: 'Screen may appear black (EDL 9008) or show Download warning (Odin). If flashing did not overwrite critical bootloaders, a hard-key reboot safely exits.',
    recoverySteps: [
      'Samsung Download Mode safe exit: Hold Volume Down + Power together for 7–10 seconds until the screen turns black and reboots normally.',
      'Qualcomm EDL (9008) safe exit: Disconnect USB, hold Power (or Volume Down + Power) for 15–20 seconds until vibration/logo appears.',
      'If a flash failed partway, do NOT unplug until you have the exact signed factory firmware package ready to re-flash cleanly.',
    ],
    safeRecoveryCommands: [
      { label: 'Check ADB After Reboot', command: 'adb devices -l', plane: 'host' },
      { label: 'Check Fastboot After Reboot', command: 'fastboot devices', plane: 'host' },
    ],
  },
];

export function diagnoseHardwareFailure(
  errorText: string,
  contextCommand?: string
): HardwareRecoveryPlaybook {
  const hay = `${errorText || ''} ${contextCommand || ''}`.trim();
  for (const rule of RECOVERY_RULES) {
    if (rule.pattern.test(hay)) {
      return {
        matched: true,
        errorClass: rule.errorClass,
        headline: rule.headline,
        likelyCause: rule.likelyCause,
        deviceStateAssessment: rule.deviceStateAssessment,
        recoverySteps: rule.recoverySteps,
        safeRecoveryCommands: rule.safeRecoveryCommands,
      };
    }
  }

  return {
    matched: false,
    errorClass: 'GENERAL_HARDWARE_RECOVERY',
    headline: 'Unclassified Hardware / Transport Failure — Safe Recovery Checklist',
    likelyCause: 'An unexpected USB, driver, permission, or protocol error interrupted the operation.',
    deviceStateAssessment: 'Before retrying any write operation, verify whether the phone responds to ADB or Fastboot.',
    recoverySteps: [
      'Check the phone screen first to confirm whether it is in Android OS, Recovery, Fastboot, or Download mode.',
      'Run `adb devices -l` and `fastboot devices` to confirm current transport state.',
      'If the phone is frozen in Bootloader/Download mode, hold Volume Down + Power for 10 seconds to perform a safe reboot.',
      'Inspect the Operational Audit Log or Server Logs to capture the exact failing step before retrying.',
    ],
    safeRecoveryCommands: [
      { label: 'Check ADB State', command: 'adb devices -l', plane: 'host' },
      { label: 'Check Fastboot State', command: 'fastboot devices', plane: 'host' },
    ],
  };
}
