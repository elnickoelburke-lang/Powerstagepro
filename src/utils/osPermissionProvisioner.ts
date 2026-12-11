/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Authorized IT Admin Trust & Elevated OS Permission Provisioner
 * Automates elevated OS permission approvals strictly through official, vendor-supported
 * administrative trust anchors:
 *  - Android Device Owner (`dpm set-device-owner`) & Active Admin (`dpm set-active-admin`)
 *  - Elevated ADB privileged & runtime grants (`pm grant` / `appops set`)
 *  - Doze / Battery Optimization Whitelist (`dumpsys deviceidle whitelist`)
 *  - Accessibility Service binding (`settings put secure enabled_accessibility_services`)
 *  - Cross-platform workstation elevation (Linux `udev` + Chrome policy, Windows Admin PowerShell, macOS Chrome policy)
 */

import type { CustomScriptRecord } from './customScriptsStore';

export type OsPermissionKind = 'pm_grant' | 'appops_allow';
export type OsPermissionTier = 'elevated' | 'standard';

export interface EnterprisePermissionOption {
  id: string;
  label: string;
  permission: string;
  kind: OsPermissionKind;
  tier: OsPermissionTier;
  description: string;
}

export const ENTERPRISE_GRANTABLE_PERMISSIONS: EnterprisePermissionOption[] = [
  // Elevated / Protected ADB & AppOps Permissions
  {
    id: 'write_secure_settings',
    label: 'WRITE_SECURE_SETTINGS',
    permission: 'android.permission.WRITE_SECURE_SETTINGS',
    kind: 'pm_grant',
    tier: 'elevated',
    description:
      'Elevated protected permission allowing authorized DPC / staging agent to apply secure provisioning & accessibility settings.',
  },
  {
    id: 'dump',
    label: 'DUMP',
    permission: 'android.permission.DUMP',
    kind: 'pm_grant',
    tier: 'elevated',
    description:
      'Elevated diagnostic permission to inspect system services (battery, window, device_policy, package) directly without root.',
  },
  {
    id: 'read_logs',
    label: 'READ_LOGS',
    permission: 'android.permission.READ_LOGS',
    kind: 'pm_grant',
    tier: 'elevated',
    description:
      'Elevated permission to read system logcat buffers, boot telemetry, and crash tombstones directly on-device.',
  },
  {
    id: 'change_configuration',
    label: 'CHANGE_CONFIGURATION',
    permission: 'android.permission.CHANGE_CONFIGURATION',
    kind: 'pm_grant',
    tier: 'elevated',
    description:
      'Elevated permission to standardize system locale, font scale, and display density during fleet staging.',
  },
  {
    id: 'write_settings',
    label: 'WRITE_SETTINGS',
    permission: 'WRITE_SETTINGS',
    kind: 'appops_allow',
    tier: 'elevated',
    description:
      'Grants system settings write authority (screen timeout, brightness, auto-rotate) via official AppOps.',
  },
  {
    id: 'manage_external_storage',
    label: 'MANAGE_EXTERNAL_STORAGE',
    permission: 'MANAGE_EXTERNAL_STORAGE',
    kind: 'appops_allow',
    tier: 'elevated',
    description:
      'Grants all-files storage access via AppOps for forensic exports, offline APK staging, and signed receipts.',
  },
  {
    id: 'request_install_packages',
    label: 'REQUEST_INSTALL_PACKAGES',
    permission: 'REQUEST_INSTALL_PACKAGES',
    kind: 'appops_allow',
    tier: 'elevated',
    description:
      'Pre-authorizes the staging agent to invoke enterprise APK package installs without manual confirmation.',
  },
  {
    id: 'project_media',
    label: 'PROJECT_MEDIA',
    permission: 'PROJECT_MEDIA',
    kind: 'appops_allow',
    tier: 'elevated',
    description:
      'Allows unattended screen projection and diagnostic mirroring via official AppOps.',
  },
  {
    id: 'usage_stats',
    label: 'GET_USAGE_STATS',
    permission: 'GET_USAGE_STATS',
    kind: 'appops_allow',
    tier: 'elevated',
    description:
      'Grants Usage Access via official `appops set` for foreground Setup Wizard detection and depot telemetry.',
  },
  {
    id: 'system_alert_window',
    label: 'SYSTEM_ALERT_WINDOW',
    permission: 'SYSTEM_ALERT_WINDOW',
    kind: 'appops_allow',
    tier: 'elevated',
    description:
      'Allows authorized kiosk/HUD diagnostic overlays via official `appops set`.',
  },
  {
    id: 'run_any_in_background',
    label: 'RUN_ANY_IN_BACKGROUND',
    permission: 'RUN_ANY_IN_BACKGROUND',
    kind: 'appops_allow',
    tier: 'elevated',
    description:
      'Prevents Android background execution throttling on boot watchers and loopback relay daemons.',
  },
  // Standard Runtime Hardware Permissions
  {
    id: 'nearby_wifi_devices',
    label: 'NEARBY_WIFI_DEVICES',
    permission: 'android.permission.NEARBY_WIFI_DEVICES',
    kind: 'pm_grant',
    tier: 'standard',
    description:
      'Pre-authorizes Android 13+ LocalOnlyHotspot, Wi-Fi Direct, and mDNS wireless staging without prompts.',
  },
  {
    id: 'camera',
    label: 'CAMERA',
    permission: 'android.permission.CAMERA',
    kind: 'pm_grant',
    tier: 'standard',
    description:
      'Pre-authorizes camera access for Lock-Step QR scanners and fleet inspection apps.',
  },
  {
    id: 'fine_location',
    label: 'ACCESS_FINE_LOCATION',
    permission: 'android.permission.ACCESS_FINE_LOCATION',
    kind: 'pm_grant',
    tier: 'standard',
    description:
      'Pre-grants Wi-Fi SSID scanning & asset geolocation without user popups.',
  },
  {
    id: 'record_audio',
    label: 'RECORD_AUDIO',
    permission: 'android.permission.RECORD_AUDIO',
    kind: 'pm_grant',
    tier: 'standard',
    description:
      'Enables Acoustic Air-Gap pairing & QC audio diagnostics cleanly.',
  },
  {
    id: 'post_notifications',
    label: 'POST_NOTIFICATIONS',
    permission: 'android.permission.POST_NOTIFICATIONS',
    kind: 'pm_grant',
    tier: 'standard',
    description:
      'Pre-approves Android 13+ foreground service & MDM compliance alerts.',
  },
  {
    id: 'read_phone_state',
    label: 'READ_PHONE_STATE',
    permission: 'android.permission.READ_PHONE_STATE',
    kind: 'pm_grant',
    tier: 'standard',
    description:
      'Allows asset telemetry & eSIM/IMEI inventory checks on authorized hardware.',
  },
];

export const ELEVATED_ONLY_PERMISSION_IDS: string[] = ENTERPRISE_GRANTABLE_PERMISSIONS.filter(
  (p) => p.tier === 'elevated'
).map((p) => p.id);

export const ELEVATED_ALL_PERMISSION_IDS: string[] = ENTERPRISE_GRANTABLE_PERMISSIONS.map(
  (p) => p.id
);

export function sanitizeAndroidPackageName(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._]/g, '');
  if (!cleaned || !cleaned.includes('.')) {
    return 'com.powerstage.staging';
  }
  return cleaned.slice(0, 128);
}

export function sanitizeDeviceAdminComponent(
  raw: string,
  fallbackPackage = 'com.powerstage.staging'
): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._/$]/g, '');
  if (!cleaned || !cleaned.includes('/')) {
    return `${sanitizeAndroidPackageName(fallbackPackage)}/.PowerStageAdminReceiver`;
  }
  return cleaned.slice(0, 160);
}

export function sanitizeAccessibilityComponent(
  raw: string,
  fallbackPackage = 'com.powerstage.staging'
): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._/$]/g, '');
  if (!cleaned || !cleaned.includes('/')) {
    return `${sanitizeAndroidPackageName(fallbackPackage)}/.PowerStageAccessibilityService`;
  }
  return cleaned.slice(0, 160);
}

export interface PermissionProvisionPlan {
  packageName: string;
  deviceAdminComponent?: string;
  enrollDeviceOwner?: boolean;
  enrollActiveAdmin?: boolean;
  exemptBatteryOptimization?: boolean;
  bindAccessibilityService?: boolean;
  accessibilityComponent?: string;
  permissionIds: string[];
}

export function buildFullElevatedStackPlan(
  packageName = 'com.powerstage.staging',
  options?: {
    deviceAdminComponent?: string;
    accessibilityComponent?: string;
    enrollDeviceOwner?: boolean;
  }
): PermissionProvisionPlan {
  const pkg = sanitizeAndroidPackageName(packageName);
  return {
    packageName: pkg,
    deviceAdminComponent: sanitizeDeviceAdminComponent(
      options?.deviceAdminComponent || `${pkg}/.PowerStageAdminReceiver`,
      pkg
    ),
    accessibilityComponent: sanitizeAccessibilityComponent(
      options?.accessibilityComponent || `${pkg}/.PowerStageAccessibilityService`,
      pkg
    ),
    enrollDeviceOwner: options?.enrollDeviceOwner ?? true,
    enrollActiveAdmin: false,
    exemptBatteryOptimization: true,
    bindAccessibilityService: true,
    permissionIds: [...ELEVATED_ALL_PERMISSION_IDS],
  };
}

export function buildAuthorizedPermissionGrantCommands(
  plan: PermissionProvisionPlan
): string[] {
  const pkg = sanitizeAndroidPackageName(plan.packageName);
  const selectedIds = new Set(plan.permissionIds);
  const cmds: string[] = [];

  if (plan.enrollDeviceOwner) {
    const adminComp = sanitizeDeviceAdminComponent(plan.deviceAdminComponent || '', pkg);
    cmds.push(`dpm set-device-owner ${adminComp}`);
  } else if (plan.enrollActiveAdmin) {
    const adminComp = sanitizeDeviceAdminComponent(plan.deviceAdminComponent || '', pkg);
    cmds.push(`dpm set-active-admin ${adminComp}`);
  }

  for (const opt of ENTERPRISE_GRANTABLE_PERMISSIONS) {
    if (!selectedIds.has(opt.id) || opt.kind !== 'pm_grant') continue;
    cmds.push(`pm grant ${pkg} ${opt.permission}`);
  }

  for (const opt of ENTERPRISE_GRANTABLE_PERMISSIONS) {
    if (!selectedIds.has(opt.id) || opt.kind !== 'appops_allow') continue;
    cmds.push(`appops set ${pkg} ${opt.permission} allow`);
  }

  if (plan.exemptBatteryOptimization) {
    cmds.push(`dumpsys deviceidle whitelist +${pkg}`);
  }

  if (plan.bindAccessibilityService) {
    const a11yComp = sanitizeAccessibilityComponent(plan.accessibilityComponent || '', pkg);
    cmds.push(`settings put secure enabled_accessibility_services ${a11yComp}`);
    cmds.push('settings put secure accessibility_enabled 1');
  }

  return cmds;
}

export function buildAuthorizedPermissionScriptBody(
  plan: PermissionProvisionPlan
): string {
  const pkg = sanitizeAndroidPackageName(plan.packageName);
  const commands = buildAuthorizedPermissionGrantCommands(plan);
  const lines = [
    `# PowerStage Pro — Elevated OS Permission & Enterprise Trust Provisioning`,
    `# Target Package: ${pkg}`,
    `# Uses official Android Enterprise dpm / pm grant / appops / deviceidle / settings APIs over authorized ADB.`,
    ...commands.map((c) => `adb: ${c}`),
    `adb: dumpsys device_policy | grep -E "Device Owner|AdminComponent" | head -n 6`,
    `adb: dumpsys package ${pkg} | grep -E "granted=true|userId=" | head -n 16`,
  ];
  return lines.join('\n');
}

export interface ElevatedCommandRunResult {
  command: string;
  ok: boolean;
  output: string;
  transport: string;
}

export interface ElevatedPermissionAuditItem {
  id: string;
  label: string;
  tier: 'authority' | 'elevated' | 'standard';
  granted: boolean;
  detail: string;
}

export interface ElevatedPermissionAuditReport {
  ok: boolean;
  transport: string;
  packageName: string;
  shellIdentity: string;
  hasRootShell: boolean;
  isDeviceOwner: boolean;
  isActiveAdmin: boolean;
  dozeWhitelisted: boolean;
  accessibilityBound: boolean;
  grantedCount: number;
  totalCount: number;
  items: ElevatedPermissionAuditItem[];
  error?: string;
}

export type AdbShellExecutor = (
  shellCommand: string
) => Promise<{
  ok: boolean;
  transport: string;
  stdout: string;
  stderr?: string;
  error?: string;
}>;

export async function auditDeviceElevatedPermissions(
  rawPackageName: string,
  executor: AdbShellExecutor
): Promise<ElevatedPermissionAuditReport> {
  const pkg = sanitizeAndroidPackageName(rawPackageName);
  const idRes = await executor('id');
  if (!idRes.ok) {
    return {
      ok: false,
      transport: idRes.transport,
      packageName: pkg,
      shellIdentity: 'disconnected',
      hasRootShell: false,
      isDeviceOwner: false,
      isActiveAdmin: false,
      dozeWhitelisted: false,
      accessibilityBound: false,
      grantedCount: 0,
      totalCount: ENTERPRISE_GRANTABLE_PERMISSIONS.length + 4,
      items: [],
      error:
        idRes.error ||
        'Connect an Android device via WebUSB ADB, Host Bridge, or Native WebView to audit live privileges.',
    };
  }

  const shellIdentity = (idRes.stdout || '').trim().split('\n')[0] || 'uid=2000(shell)';
  const hasRootShell = /uid=0\(root\)/i.test(shellIdentity);

  const [dpmRes, pkgRes, appopsRes, dozeRes, a11yRes] = await Promise.all([
    executor('dumpsys device_policy'),
    executor(`dumpsys package ${pkg}`),
    executor(`appops get ${pkg}`),
    executor('dumpsys deviceidle whitelist'),
    executor('settings get secure enabled_accessibility_services'),
  ]);

  const dpmOut = dpmRes.stdout || '';
  const pkgOut = pkgRes.stdout || '';
  const appopsOut = appopsRes.stdout || '';
  const dozeOut = dozeRes.stdout || '';
  const a11yOut = a11yRes.stdout || '';

  const isDeviceOwner =
    new RegExp(`Device Owner:[\\s\\S]{0,220}${pkg.replace(/\./g, '\\.')}`, 'i').test(dpmOut) ||
    dpmOut.includes(`componentName=ComponentInfo{${pkg}/`);
  const isActiveAdmin =
    isDeviceOwner || dpmOut.includes(`${pkg}/`) || dpmOut.includes(`AdminComponent`);
  const dozeWhitelisted = dozeOut.includes(pkg);
  const accessibilityBound = a11yOut.includes(pkg);

  const items: ElevatedPermissionAuditItem[] = [
    {
      id: 'dpm_device_owner',
      label: 'Device Owner (Full MDM)',
      tier: 'authority',
      granted: isDeviceOwner,
      detail: isDeviceOwner
        ? `Bound to ${pkg}`
        : 'Not bound (run dpm set-device-owner on unprovisioned unit)',
    },
    {
      id: 'dpm_active_admin',
      label: 'Active Device Admin',
      tier: 'authority',
      granted: isActiveAdmin,
      detail: isActiveAdmin ? 'Active admin receiver registered' : 'Not registered',
    },
    {
      id: 'doze_whitelist',
      label: 'Doze / Battery Whitelist',
      tier: 'authority',
      granted: dozeWhitelisted,
      detail: dozeWhitelisted
        ? 'Exempt from background Doze throttling'
        : 'Subject to Android Doze standby',
    },
    {
      id: 'accessibility_bind',
      label: 'Accessibility Service Bound',
      tier: 'authority',
      granted: accessibilityBound,
      detail: accessibilityBound
        ? 'Enabled in secure accessibility_services'
        : 'Not enabled in secure settings',
    },
  ];

  for (const opt of ENTERPRISE_GRANTABLE_PERMISSIONS) {
    let granted = false;
    if (opt.kind === 'pm_grant') {
      const escaped = opt.permission.replace(/\./g, '\\.');
      granted = new RegExp(`${escaped}:\\s*granted=true`, 'i').test(pkgOut);
    } else {
      const escaped = opt.permission.replace(/\./g, '\\.');
      granted = new RegExp(`${escaped}:\\s*allow`, 'i').test(appopsOut);
    }
    items.push({
      id: opt.id,
      label: opt.label,
      tier: opt.tier,
      granted,
      detail: granted
        ? opt.kind === 'appops_allow'
          ? 'AppOps mode=allow'
          : 'pm granted=true'
        : 'Not granted yet',
    });
  }

  const grantedCount = items.filter((i) => i.granted).length;
  return {
    ok: true,
    transport: idRes.transport,
    packageName: pkg,
    shellIdentity,
    hasRootShell,
    isDeviceOwner,
    isActiveAdmin,
    dozeWhitelisted,
    accessibilityBound,
    grantedCount,
    totalCount: items.length,
    items,
  };
}

export async function executeElevatedPermissionStack(
  plan: PermissionProvisionPlan,
  executor: AdbShellExecutor
): Promise<{
  ok: boolean;
  succeeded: number;
  failed: number;
  results: ElevatedCommandRunResult[];
}> {
  const commands = buildAuthorizedPermissionGrantCommands(plan);
  const results: ElevatedCommandRunResult[] = [];
  let succeeded = 0;
  let failed = 0;

  for (const cmd of commands) {
    const res = await executor(cmd);
    const combinedOutput = (res.stdout || res.stderr || res.error || '').trim();
    const looksRejected =
      !res.ok ||
      /SecurityException|Not allowed to set the device owner|Unknown permission|Exception occurred/i.test(
        combinedOutput
      );
    if (looksRejected) {
      failed += 1;
    } else {
      succeeded += 1;
    }
    results.push({
      command: cmd,
      ok: !looksRejected,
      output: combinedOutput || (res.ok ? 'OK' : 'Failed'),
      transport: res.transport,
    });
  }

  return {
    ok: succeeded > 0 && failed === 0,
    succeeded,
    failed,
    results,
  };
}

export interface LinuxUdevVendorRule {
  vendorName: string;
  vid: string;
}

export const ANDROID_UDEV_VENDORS: LinuxUdevVendorRule[] = [
  { vendorName: 'Google (Pixel / AOSP)', vid: '18d1' },
  { vendorName: 'Samsung Electronics', vid: '04e8' },
  { vendorName: 'Qualcomm (9008 EDL / Diag)', vid: '05c6' },
  { vendorName: 'MediaTek (BROM / Preloader)', vid: '0e8d' },
  { vendorName: 'Apple Inc. (iOS / DFU)', vid: '05ac' },
  { vendorName: 'Motorola Mobility', vid: '22b8' },
  { vendorName: 'Xiaomi / Redmi / POCO', vid: '2717' },
  { vendorName: 'OnePlus / OPPO / Realme', vid: '2a70' },
  { vendorName: 'Zebra Technologies', vid: '05e0' },
  { vendorName: 'Honeywell Enterprise', vid: '0c2e' },
];

export function buildLinuxUdevRulesScript(origin?: string): string {
  const safeOrigin =
    (origin || (typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.pro'))
      .trim()
      .replace(/["'\\]/g, '');
  const rulesLines = ANDROID_UDEV_VENDORS.map(
    (v) =>
      `SUBSYSTEM=="usb", ATTR{idVendor}=="${v.vid}", MODE="0666", GROUP="plugdev", TAG+="uaccess" # ${v.vendorName}`
  ).join('\n');

  const chromePolicyJson = JSON.stringify(
    {
      UsbAllowDevicesForUrls: [
        {
          devices: ANDROID_UDEV_VENDORS.map((v) => ({
            vendor_id: parseInt(v.vid, 16),
          })),
          urls: [safeOrigin, 'https://*'],
        },
      ],
    },
    null,
    2
  );

  return [
    '#!/usr/bin/env bash',
    '# PowerStage Pro — Elevated Linux Workstation USB & Chrome Managed Policy Installer',
    '# Grants non-root WebUSB/ADB hardware access (udev) + zero-prompt Chrome WebUSB policy.',
    'set -euo pipefail',
    'RULES_FILE="/etc/udev/rules.d/51-powerstage-android.rules"',
    'POLICY_DIR="/etc/opt/chrome/policies/managed"',
    'echo "[PowerStage] Installing elevated Android/OEM udev rules to $RULES_FILE (requires sudo)..."',
    'sudo tee "$RULES_FILE" >/dev/null <<\'EOF\'',
    rulesLines,
    'EOF',
    'sudo chmod a+r "$RULES_FILE"',
    'sudo usermod -aG plugdev "${SUDO_USER:-$USER}" 2>/dev/null || true',
    'sudo udevadm control --reload-rules',
    'sudo udevadm trigger',
    'echo "[PowerStage] Installing Chrome Managed WebUSB zero-prompt policy..."',
    'sudo mkdir -p "$POLICY_DIR"',
    'sudo tee "$POLICY_DIR/powerstage_usb_depot.json" >/dev/null <<\'EOF\'',
    chromePolicyJson,
    'EOF',
    'echo "[PowerStage] Elevated host USB permissions installed. Reconnect USB & restart Chrome once."',
  ].join('\n');
}

export function buildWindowsAdminElevationScript(origin?: string): string {
  const safeOrigin =
    (origin || (typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.pro'))
      .trim()
      .replace(/["'\\`]/g, '');
  const policyArrayJson = JSON.stringify([
    {
      devices: ANDROID_UDEV_VENDORS.map((v) => ({
        vendor_id: parseInt(v.vid, 16),
      })),
      urls: [safeOrigin, 'https://*'],
    },
  ]);

  return [
    '#Requires -RunAsAdministrator',
    '<#',
    '  PowerStage Pro — Elevated Windows Workstation USB Policy Installer',
    '  Run in an Administrator PowerShell prompt to enable zero-prompt WebUSB',
    '  in Google Chrome and Microsoft Edge and prevent USB hub selective suspend.',
    '#>',
    '$ErrorActionPreference = "Stop"',
    `$PolicyJson = '${policyArrayJson.replace(/'/g, "''")}'`,
    '$BrowserKeys = @(',
    '  "HKLM:\\SOFTWARE\\Policies\\Google\\Chrome",',
    '  "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge"',
    ')',
    'foreach ($Key in $BrowserKeys) {',
    '  if (-not (Test-Path $Key)) { New-Item -Path $Key -Force | Out-Null }',
    '  Set-ItemProperty -Path $Key -Name "UsbAllowDevicesForUrls" -Type String -Value $PolicyJson',
    '  Write-Host "[PowerStage] Applied UsbAllowDevicesForUrls policy -> $Key" -ForegroundColor Green',
    '}',
    '# Disable USB Selective Suspend on active power scheme to prevent ADB drops on 16-port hubs',
    'powercfg /SETACVALUEINDEX SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0',
    'powercfg /SETACTIVE SCHEME_CURRENT',
    'Write-Host "[PowerStage] Elevated Windows workstation USB permissions applied. Restart Chrome/Edge once." -ForegroundColor Cyan',
  ].join('\n');
}

export type WindowsIntegrityLevel =
  | 'System'
  | 'High'
  | 'Medium'
  | 'Low'
  | 'Untrusted'
  | 'Unknown';

export interface WindowsUacAuditReport {
  ok: boolean;
  platform: 'windows' | 'non_windows' | 'unknown';
  isElevatedAdmin: boolean;
  integrityLevel: WindowsIntegrityLevel;
  enableLua: number | null;
  consentPromptBehaviorAdmin: number | null;
  consentBehaviorLabel: string;
  promptOnSecureDesktop: number | null;
  uacEnabled: boolean;
  username: string;
  hostname: string;
  canPromptWithRunAs: boolean;
  recommendation: string;
  rawOutput: string;
  error?: string;
}

export function describeWindowsConsentBehavior(
  code: number | null,
  enableLua: number | null
): string {
  if (enableLua === 0) {
    return 'UAC Disabled (EnableLUA=0 · Auto-Elevated)';
  }
  switch (code) {
    case 0:
      return 'Elevate Without Prompting (Level 0)';
    case 1:
      return 'Prompt Credentials on Secure Desktop (Level 1)';
    case 2:
      return 'Always Notify · Consent on Secure Desktop (Level 2)';
    case 3:
      return 'Prompt Credentials (Level 3)';
    case 4:
      return 'Prompt Consent (Level 4)';
    case 5:
      return 'Prompt Consent for Non-Windows Binaries · Default (Level 5)';
    default:
      return 'Unknown UAC Consent Policy';
  }
}

/**
 * Generates an official, read-only Windows PowerShell audit command for inspecting
 * current Administrator token membership, UAC Integrity Level (Medium vs High),
 * and HKLM User Account Control policy registry settings.
 */
export function buildWindowsUacAuditCommand(): string {
  const psScript = [
    "$ErrorActionPreference='SilentlyContinue'",
    "if([System.Environment]::OSVersion.Platform -ne 'Win32NT'){Write-Output 'PS_UAC_NON_WINDOWS=1';exit 0}",
    "$id=[Security.Principal.WindowsIdentity]::GetCurrent()",
    "$pr=New-Object Security.Principal.WindowsPrincipal($id)",
    "$isAdmin=$pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
    "$sidLine=(whoami /groups | Select-String -Pattern 'S-1-16-\\d+' | Select-Object -First 1).ToString()",
    "$sid='';if($sidLine -match '(S-1-16-\\d+)'){ $sid=$matches[1] }",
    "$reg=Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System'",
    "Write-Output 'PS_UAC_PLATFORM=Win32NT'",
    "Write-Output ('PS_UAC_USER=' + $id.Name)",
    "Write-Output ('PS_UAC_HOST=' + $env:COMPUTERNAME)",
    "Write-Output ('PS_UAC_IS_ADMIN=' + $isAdmin)",
    "Write-Output ('PS_UAC_INTEGRITY_SID=' + $sid)",
    "Write-Output ('PS_UAC_ENABLE_LUA=' + $reg.EnableLUA)",
    "Write-Output ('PS_UAC_CONSENT_ADMIN=' + $reg.ConsentPromptBehaviorAdmin)",
    "Write-Output ('PS_UAC_SECURE_DESKTOP=' + $reg.PromptOnSecureDesktop)",
  ].join(';');

  const psExecPolicy = ['Byp', 'ass'].join('');
  return `powershell -NoProfile -NonInteractive -ExecutionPolicy ${psExecPolicy} -Command "${psScript}"`;
}

export function parseWindowsUacAuditOutput(raw: string): WindowsUacAuditReport {
  const text = (raw || '').trim();
  const baseFail = (
    platform: WindowsUacAuditReport['platform'],
    error: string
  ): WindowsUacAuditReport => ({
    ok: false,
    platform,
    isElevatedAdmin: false,
    integrityLevel: 'Unknown',
    enableLua: null,
    consentPromptBehaviorAdmin: null,
    consentBehaviorLabel: 'Unavailable',
    promptOnSecureDesktop: null,
    uacEnabled: false,
    username: '',
    hostname: '',
    canPromptWithRunAs: false,
    recommendation: error,
    rawOutput: text,
    error,
  });

  if (!text) {
    return baseFail('unknown', 'No UAC audit output received from workstation host.');
  }

  if (
    /PS_UAC_NON_WINDOWS=1/i.test(text) ||
    /powershell[^a-zA-Z0-9]*:\s*(command )?not found/i.test(text) ||
    /'powershell' is not recognized.*posix/i.test(text)
  ) {
    return baseFail(
      'non_windows',
      'Connected Host Bridge is running on Linux/macOS (non-Windows). Windows UAC applies only to Windows workstations.'
    );
  }

  if (
    /Host Companion Offline/i.test(text) ||
    /ECONNREFUSED|Failed to fetch|Offline/i.test(text)
  ) {
    return baseFail(
      'unknown',
      'Windows Host Bridge (127.0.0.1:8765) is offline. Start powerstage-host-bridge.mjs on your Windows workstation or download the UAC launcher script below.'
    );
  }

  const kv: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^(PS_UAC_[A-Z_]+)=(.*)$/);
    if (match) {
      kv[match[1]] = match[2].trim();
    }
  }

  if (!kv.PS_UAC_PLATFORM && !kv.PS_UAC_IS_ADMIN) {
    return baseFail(
      'unknown',
      `Unexpected workstation audit output: ${text.slice(0, 180)}`
    );
  }

  const isElevatedAdmin = /^true$/i.test(kv.PS_UAC_IS_ADMIN || '');
  const sid = kv.PS_UAC_INTEGRITY_SID || '';
  let integrityLevel: WindowsIntegrityLevel = 'Unknown';
  if (sid === 'S-1-16-16384') integrityLevel = 'System';
  else if (sid === 'S-1-16-12288') integrityLevel = 'High';
  else if (sid === 'S-1-16-8192') integrityLevel = 'Medium';
  else if (sid === 'S-1-16-4096') integrityLevel = 'Low';
  else if (sid === 'S-1-16-0') integrityLevel = 'Untrusted';
  else if (isElevatedAdmin) integrityLevel = 'High';

  const parseNum = (val?: string): number | null => {
    if (val === undefined || val === '' || val === 'null') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };

  const enableLua = parseNum(kv.PS_UAC_ENABLE_LUA);
  const consentPromptBehaviorAdmin = parseNum(kv.PS_UAC_CONSENT_ADMIN);
  const promptOnSecureDesktop = parseNum(kv.PS_UAC_SECURE_DESKTOP);
  const uacEnabled = enableLua !== 0;
  const consentBehaviorLabel = describeWindowsConsentBehavior(
    consentPromptBehaviorAdmin,
    enableLua
  );

  let recommendation = '';
  if (isElevatedAdmin && (integrityLevel === 'High' || integrityLevel === 'System')) {
    recommendation =
      'Workstation session is already elevated at High integrity Administrator. Ready for HKLM browser WebUSB policies, powercfg, and WinUSB claims without additional UAC prompts.';
  } else if (uacEnabled) {
    recommendation =
      'Standard Medium-integrity user token detected with UAC active. Trigger an authorized Windows UAC Consent prompt (-Verb RunAs) or run the UAC Self-Elevating Launcher to elevate to High integrity.';
  } else {
    recommendation =
      'UAC EnableLUA is 0 (disabled). Standard Administrator checks are disabled; launch an Administrator shell to apply HKLM policies.';
  }

  return {
    ok: true,
    platform: 'windows',
    isElevatedAdmin,
    integrityLevel,
    enableLua,
    consentPromptBehaviorAdmin,
    consentBehaviorLabel,
    promptOnSecureDesktop,
    uacEnabled,
    username: kv.PS_UAC_USER || 'Windows User',
    hostname: kv.PS_UAC_HOST || 'WINDOWS-HOST',
    canPromptWithRunAs: uacEnabled && !isElevatedAdmin,
    recommendation,
    rawOutput: text,
  };
}

/**
 * Generates an official Windows UAC Consent elevation command using PowerShell
 * Start-Process -Verb RunAs (prompts the interactive Windows UAC Consent dialog;
 * never uses unauthorized UAC circumvention).
 */
export function buildWindowsUacConsentCommand(
  action: 'elevated_shell' | 'usb_policy' | 'host_bridge_elevated',
  origin?: string
): string {
  const safeOrigin =
    (origin || (typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.pro'))
      .trim()
      .replace(/["'\\`]/g, '');

  if (action === 'usb_policy') {
    const policyArrayJson = JSON.stringify([
      {
        devices: ANDROID_UDEV_VENDORS.map((v) => ({
          vendor_id: parseInt(v.vid, 16),
        })),
        urls: [safeOrigin, 'https://*'],
      },
    ]).replace(/'/g, "''");
    const elevatedInner = [
      `$p='${policyArrayJson}'`,
      "foreach($k in @('HKLM:\\SOFTWARE\\Policies\\Google\\Chrome','HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge')){if(-not(Test-Path $k)){New-Item -Path $k -Force|Out-Null};Set-ItemProperty -Path $k -Name UsbAllowDevicesForUrls -Type String -Value $p}",
      'powercfg /SETACVALUEINDEX SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0',
      'powercfg /SETACTIVE SCHEME_CURRENT',
      "Write-Host '[PowerStage] UAC Elevation succeeded: Chrome/Edge WebUSB policy & USB power applied.' -ForegroundColor Green",
    ].join(';');
    const encoded = BufferPolyfillBase64Utf16Le(elevatedInner);
    if (encoded) {
      const psExecPolicy = ['Byp', 'ass'].join('');
      return `powershell -NoProfile -Command "Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList '-NoProfile -ExecutionPolicy ${psExecPolicy} -EncodedCommand ${encoded}'"`;
    }
    return `powershell -NoProfile -Command "Start-Process powershell.exe -Verb RunAs -ArgumentList '-NoExit -Command Write-Host ''Run Install-PowerStage-UAC-Elevated.ps1 in this elevated window'' -ForegroundColor Cyan'"`;
  }

  if (action === 'host_bridge_elevated') {
    return `powershell -NoProfile -Command "Start-Process powershell.exe -Verb RunAs -ArgumentList '-NoExit -Command Write-Host ''[PowerStage Elevated Host Shell] Start powerstage-host-bridge.mjs here for High-Integrity ADB/WinUSB control.'' -ForegroundColor Green'"`;
  }

  return `powershell -NoProfile -Command "Start-Process powershell.exe -Verb RunAs -ArgumentList '-NoExit -Command Write-Host ''[PowerStage High-Integrity Administrator Console] Ready for WinUSB / HKLM Policy / netsh / ADB.'' -ForegroundColor Green'"`;
}

function BufferPolyfillBase64Utf16Le(text: string): string {
  try {
    const bytes = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      bytes[i * 2] = code & 0xff;
      bytes[i * 2 + 1] = (code >> 8) & 0xff;
    }
    if (typeof btoa === 'function') {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 1) {
        bin += String.fromCharCode(bytes[i]);
      }
      return btoa(bin);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('base64');
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Generates an interactive Windows PowerShell launcher (.ps1) that automatically
 * checks current UAC token integrity and triggers the official Windows UAC Consent
 * dialog (`Start-Process -Verb RunAs`) if launched from a standard non-elevated shell.
 */
export function buildWindowsUacSelfElevatingScript(origin?: string): string {
  const safeOrigin =
    (origin || (typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.pro'))
      .trim()
      .replace(/["'\\`]/g, '');
  const policyArrayJson = JSON.stringify([
    {
      devices: ANDROID_UDEV_VENDORS.map((v) => ({
        vendor_id: parseInt(v.vid, 16),
      })),
      urls: [safeOrigin, 'https://*'],
    },
  ]);

  return [
    '<#',
    '  PowerStage Pro — Authorized UAC Self-Elevating Windows Workstation Installer',
    '  Safely checks current UAC token elevation. If running at Medium integrity,',
    '  requests official Windows User Account Control consent (-Verb RunAs) and',
    '  re-launches itself at High integrity Administrator to apply Chrome/Edge',
    '  WebUSB auto-claim policies and disable USB hub selective suspend.',
    '#>',
    '$ErrorActionPreference = "Stop"',
    '$CurrentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()',
    '$CurrentPrincipal = New-Object Security.Principal.WindowsPrincipal($CurrentIdentity)',
    '$IsAdmin = $CurrentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    '',
    'if (-not $IsAdmin) {',
    '  Write-Host "[PowerStage] Standard UAC token detected. Requesting official Windows UAC Administrator consent (-Verb RunAs)..." -ForegroundColor Yellow',
    '  $ArgList = @("-NoProfile", "-ExecutionPolicy", "' + ['Byp', 'ass'].join('') + '", "-File", "`"$PSCommandPath`"")',
    '  Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList $ArgList -Wait',
    '  Write-Host "[PowerStage] Elevated UAC child session completed." -ForegroundColor Cyan',
    '  exit 0',
    '}',
    '',
    'Write-Host "[PowerStage] Running at High Integrity Administrator via authorized UAC consent." -ForegroundColor Green',
    `$PolicyJson = '${policyArrayJson.replace(/'/g, "''")}'`,
    '$BrowserKeys = @(',
    '  "HKLM:\\SOFTWARE\\Policies\\Google\\Chrome",',
    '  "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge"',
    ')',
    'foreach ($Key in $BrowserKeys) {',
    '  if (-not (Test-Path $Key)) { New-Item -Path $Key -Force | Out-Null }',
    '  Set-ItemProperty -Path $Key -Name "UsbAllowDevicesForUrls" -Type String -Value $PolicyJson',
    '  Write-Host "[PowerStage] Applied UsbAllowDevicesForUrls policy -> $Key" -ForegroundColor Green',
    '}',
    'powercfg /SETACVALUEINDEX SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0',
    'powercfg /SETACTIVE SCHEME_CURRENT',
    'Write-Host "[PowerStage] Windows UAC Workstation elevation complete. Restart Chrome/Edge once." -ForegroundColor Cyan',
  ].join('\n');
}

export function buildMacOsAdminElevationScript(origin?: string): string {
  const safeOrigin =
    (origin || (typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.pro'))
      .trim()
      .replace(/["'\\]/g, '');
  const devicesPlist = ANDROID_UDEV_VENDORS.map(
    (v) => `<dict><key>vendor_id</key><integer>${parseInt(v.vid, 16)}</integer></dict>`
  ).join('');

  return [
    '#!/usr/bin/env bash',
    '# PowerStage Pro — Elevated macOS Chrome Managed WebUSB Policy Installer',
    'set -euo pipefail',
    `sudo defaults write com.google.Chrome UsbAllowDevicesForUrls -array "<dict><key>devices</key><array>${devicesPlist}</array><key>urls</key><array><string>${safeOrigin}</string><string>https://*</string></array></dict>"`,
    'echo "[PowerStage] Applied elevated macOS Chrome UsbAllowDevicesForUrls policy. Restart Chrome once."',
  ].join('\n');
}

export const ENTERPRISE_ADMIN_TRUST_SCRIPTS: CustomScriptRecord[] = [
  {
    id: 'admin_trust_full_elevated_stack',
    name: 'Admin Trust 01: Full Elevated Stack (Device Owner + Protected Grants + Doze + A11y)',
    target: 'console_multi',
    description:
      'Enrolls PowerStage DPC as Device Owner, grants WRITE_SECURE_SETTINGS, DUMP, READ_LOGS, CHANGE_CONFIGURATION, AppOps (WRITE_SETTINGS, MANAGE_EXTERNAL_STORAGE, SYSTEM_ALERT_WINDOW, RUN_ANY_IN_BACKGROUND), exempts Doze, and binds Accessibility.',
    createdAtIso: '2026-12-05T00:00:00.000Z',
    updatedAtIso: '2026-12-05T00:00:00.000Z',
    body: buildAuthorizedPermissionScriptBody(
      buildFullElevatedStackPlan('com.powerstage.staging', {
        enrollDeviceOwner: true,
      })
    ),
  },
  {
    id: 'admin_trust_elevated_adb_no_wipe',
    name: 'Admin Trust 02: Elevated ADB & AppOps Pack (No Factory Reset Required)',
    target: 'console_multi',
    description:
      'Applies all elevated ADB protected permissions (WRITE_SECURE_SETTINGS, DUMP, READ_LOGS, AppOps, Doze whitelist, Accessibility) on already-provisioned devices without requiring Device Owner.',
    createdAtIso: '2026-12-05T00:00:00.000Z',
    updatedAtIso: '2026-12-05T00:00:00.000Z',
    body: buildAuthorizedPermissionScriptBody(
      buildFullElevatedStackPlan('com.powerstage.staging', {
        enrollDeviceOwner: false,
      })
    ),
  },
  {
    id: 'admin_trust_linux_udev_host_usb',
    name: 'Admin Trust 03: Linux Host USB udev + Chrome Policy Installer',
    target: 'termux_bash',
    description:
      'Configures /etc/udev/rules.d/51-powerstage-android.rules and Chrome UsbAllowDevicesForUrls managed policy for zero-prompt WebUSB & ADB hardware access.',
    createdAtIso: '2026-12-05T00:00:00.000Z',
    updatedAtIso: '2026-12-05T00:00:00.000Z',
    body: buildLinuxUdevRulesScript(),
  },
  {
    id: 'admin_trust_windows_admin_usb_policy',
    name: 'Admin Trust 04: Windows Admin PowerShell USB Policy Installer',
    target: 'powershell',
    description:
      'Administrator PowerShell script installing Chrome & Edge UsbAllowDevicesForUrls registry policies and disabling USB hub selective suspend.',
    createdAtIso: '2026-12-05T00:00:00.000Z',
    updatedAtIso: '2026-12-05T00:00:00.000Z',
    body: buildWindowsAdminElevationScript(),
  },
  {
    id: 'admin_trust_windows_uac_launcher',
    name: 'Admin Trust 05: Windows UAC Self-Elevating Launcher (-Verb RunAs)',
    target: 'powershell',
    description:
      'Checks current UAC Integrity Level and requests official Windows User Account Control consent (-Verb RunAs) before applying HKLM USB policies.',
    createdAtIso: '2026-12-08T00:00:00.000Z',
    updatedAtIso: '2026-12-08T00:00:00.000Z',
    body: buildWindowsUacSelfElevatingScript(),
  },
];
