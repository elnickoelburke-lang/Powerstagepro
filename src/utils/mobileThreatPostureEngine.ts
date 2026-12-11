/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { computeSha256Hex } from './ufdStreamVerifier';

export type ThreatCategoryId = 'overlay' | 'usb_physical' | 'zero_click';
export type PostureSeverity = 'PASS' | 'WARN' | 'CRITICAL';

export interface ThreatCheckFinding {
  id: string;
  category: ThreatCategoryId;
  title: string;
  command: string;
  observedValue: string;
  severity: PostureSeverity;
  explanation: string;
  remediationCmd?: string;
}

export interface MobileThreatPostureReport {
  auditedAtIso: string;
  deviceModel: string;
  executionMode: 'LIVE_USB_SILICON';
  overallScore: number;
  categoryStatus: Record<ThreatCategoryId, PostureSeverity>;
  findings: ThreatCheckFinding[];
  remediationScript: string;
  reportSha256: string;
}

export const SECURITY_POSTURE_PROBES: Array<{
  id: string;
  category: ThreatCategoryId;
  title: string;
  command: string;
}> = [
  {
    id: 'overlay_appops',
    category: 'overlay',
    title: 'SYSTEM_ALERT_WINDOW Overlay Permissions',
    command: 'cmd appops query-op --op SYSTEM_ALERT_WINDOW allow 2>/dev/null || dumpsys package | grep -i SYSTEM_ALERT_WINDOW | head -n 8',
  },
  {
    id: 'overlay_accessibility',
    category: 'overlay',
    title: 'Active Accessibility Services (Cloak & Dagger Surface)',
    command: 'settings get secure enabled_accessibility_services',
  },
  {
    id: 'overlay_sideload',
    category: 'overlay',
    title: 'Non-Store Sideload Setting (install_non_market_apps)',
    command: 'settings get secure install_non_market_apps',
  },
  {
    id: 'usb_adb_enabled',
    category: 'usb_physical',
    title: 'Persistent ADB Debugging Flag (adb_enabled)',
    command: 'settings get global adb_enabled',
  },
  {
    id: 'usb_config_mode',
    category: 'usb_physical',
    title: 'Active USB Function Config (AOAP / MTP / ADB)',
    command: 'getprop persist.sys.usb.config',
  },
  {
    id: 'usb_adb_keys',
    category: 'usb_physical',
    title: 'Authorized Workstation ADB Keys Count',
    command: 'wc -l /data/misc/adb/adb_keys 2>/dev/null || echo "protected_or_0"',
  },
  {
    id: 'zeroclick_patch',
    category: 'zero_click',
    title: 'Android OS Security Patch Level',
    command: 'getprop ro.build.version.security_patch',
  },
  {
    id: 'zeroclick_avb',
    category: 'zero_click',
    title: 'Verified Boot (AVB 2.0) & Bootloader Lock State',
    command: 'getprop ro.boot.verifiedbootstate && getprop ro.boot.flash.locked',
  },
  {
    id: 'zeroclick_crashes',
    category: 'zero_click',
    title: 'Parser Crash / Tombstone Loop Indicators',
    command: 'ls /data/tombstones 2>/dev/null | head -n 5 || dumpsys dropbox --print 2>/dev/null | grep -iE "tombstone|native_crash" | head -n 5',
  },
];

const ALLOWLISTED_OVERLAY_PREFIXES = [
  'com.android.',
  'com.google.android.',
  'com.samsung.android.',
  'com.sec.android.',
  'com.powerstage.',
];

export function evaluatePostureOutputs(params: {
  deviceModel: string;
  executionMode: 'LIVE_USB_SILICON';
  rawOutputs: Record<string, string>;
}): Promise<MobileThreatPostureReport> {
  const { deviceModel, executionMode, rawOutputs } = params;
  const findings: ThreatCheckFinding[] = [];
  const remediationLines: string[] = [];

  // 1. Overlay: SYSTEM_ALERT_WINDOW
  const overlayRaw = (rawOutputs['overlay_appops'] || '').trim();
  const overlayPackages = overlayRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && /^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+/.test(l));
  const riskyOverlays = overlayPackages.filter(
    (pkg) => !ALLOWLISTED_OVERLAY_PREFIXES.some((prefix) => pkg.startsWith(prefix))
  );

  if (riskyOverlays.length > 0) {
    const revokes = riskyOverlays.map((p) => `appops set ${p} SYSTEM_ALERT_WINDOW ignore`);
    remediationLines.push(...revokes);
    findings.push({
      id: 'overlay_appops',
      category: 'overlay',
      title: 'SYSTEM_ALERT_WINDOW Overlay Permissions',
      command: SECURITY_POSTURE_PROBES[0].command,
      observedValue: riskyOverlays.join(', '),
      severity: 'CRITICAL',
      explanation: `Third-party package(s) hold active overlay permission and could render deceptive UI layers or capture credentials (${riskyOverlays.length} flagged).`,
      remediationCmd: revokes.join(' && '),
    });
  } else {
    findings.push({
      id: 'overlay_appops',
      category: 'overlay',
      title: 'SYSTEM_ALERT_WINDOW Overlay Permissions',
      command: SECURITY_POSTURE_PROBES[0].command,
      observedValue: overlayPackages.length > 0 ? `${overlayPackages.length} system packages only` : overlayRaw || 'None detected',
      severity: 'PASS',
      explanation: 'No unverified third-party apps hold SYSTEM_ALERT_WINDOW overlay privileges.',
    });
  }

  // 2. Overlay: Accessibility Services
  const accRaw = (rawOutputs['overlay_accessibility'] || '').trim();
  const hasAccessibility = accRaw !== '' && accRaw !== 'null' && accRaw !== 'none';
  if (hasAccessibility) {
    findings.push({
      id: 'overlay_accessibility',
      category: 'overlay',
      title: 'Active Accessibility Services (Cloak & Dagger Surface)',
      command: SECURITY_POSTURE_PROBES[1].command,
      observedValue: accRaw,
      severity: 'WARN',
      explanation:
        'Accessibility services can inspect screen content and synthesize clicks. Confirm every listed component belongs to an approved enterprise accessibility/MDM tool.',
      remediationCmd: 'settings put secure enabled_accessibility_services null',
    });
    remediationLines.push('# Review Accessibility: settings get secure enabled_accessibility_services');
  } else {
    findings.push({
      id: 'overlay_accessibility',
      category: 'overlay',
      title: 'Active Accessibility Services (Cloak & Dagger Surface)',
      command: SECURITY_POSTURE_PROBES[1].command,
      observedValue: accRaw || 'null (Disabled)',
      severity: 'PASS',
      explanation: 'No third-party Accessibility services are enabled.',
    });
  }

  // 3. Overlay: Sideloading
  const sideloadRaw = (rawOutputs['overlay_sideload'] || '').trim();
  if (sideloadRaw === '1') {
    remediationLines.push('settings put secure install_non_market_apps 0');
    findings.push({
      id: 'overlay_sideload',
      category: 'overlay',
      title: 'Non-Store Sideload Setting (install_non_market_apps)',
      command: SECURITY_POSTURE_PROBES[2].command,
      observedValue: '1 (Allowed)',
      severity: 'WARN',
      explanation: 'Legacy non-market APK installation flag is enabled, widening overlay malware delivery risk.',
      remediationCmd: 'settings put secure install_non_market_apps 0',
    });
  } else {
    findings.push({
      id: 'overlay_sideload',
      category: 'overlay',
      title: 'Non-Store Sideload Setting (install_non_market_apps)',
      command: SECURITY_POSTURE_PROBES[2].command,
      observedValue: sideloadRaw || '0 (Blocked)',
      severity: 'PASS',
      explanation: 'Sideloading restriction flag is hardened.',
    });
  }

  // 4. USB: adb_enabled
  const adbEnabledRaw = (rawOutputs['usb_adb_enabled'] || '').trim();
  if (adbEnabledRaw === '1') {
    remediationLines.push('settings put global adb_enabled 0');
    findings.push({
      id: 'usb_adb_enabled',
      category: 'usb_physical',
      title: 'Persistent ADB Debugging Flag (adb_enabled)',
      command: SECURITY_POSTURE_PROBES[3].command,
      observedValue: '1 (Active — Disable before Handover)',
      severity: 'WARN',
      explanation:
        'USB Debugging is active (required during bench staging/audit). Disable adb_enabled=0 prior to end-user or warehouse shipment to prevent rogue-cable/physical USB exploitation.',
      remediationCmd: 'settings put global adb_enabled 0',
    });
  } else {
    findings.push({
      id: 'usb_adb_enabled',
      category: 'usb_physical',
      title: 'Persistent ADB Debugging Flag (adb_enabled)',
      command: SECURITY_POSTURE_PROBES[3].command,
      observedValue: adbEnabledRaw || '0 (Locked Down)',
      severity: 'PASS',
      explanation: 'USB debugging is disabled on production handover.',
    });
  }

  // 5. USB Config Mode
  const usbCfg = (rawOutputs['usb_config_mode'] || '').trim();
  const hasPermissiveUsb = /adb|accessory|rndis|diag/i.test(usbCfg);
  if (hasPermissiveUsb) {
    remediationLines.push('setprop persist.sys.usb.config none');
    findings.push({
      id: 'usb_config_mode',
      category: 'usb_physical',
      title: 'Active USB Function Config (AOAP / MTP / ADB)',
      command: SECURITY_POSTURE_PROBES[4].command,
      observedValue: usbCfg,
      severity: /accessory/i.test(usbCfg) ? 'CRITICAL' : 'WARN',
      explanation: /accessory/i.test(usbCfg)
        ? 'USB Open Accessory (AOAP) or diagnostic enumeration active — inspect attached cable/dock immediately.'
        : 'USB composite interface exposes ADB/diagnostic endpoints; switch to charge-only (`none`) or MTP-with-lock after staging.',
      remediationCmd: 'setprop persist.sys.usb.config none',
    });
  } else {
    findings.push({
      id: 'usb_config_mode',
      category: 'usb_physical',
      title: 'Active USB Function Config (AOAP / MTP / ADB)',
      command: SECURITY_POSTURE_PROBES[4].command,
      observedValue: usbCfg || 'none (Charge-Only / Locked)',
      severity: 'PASS',
      explanation: 'USB function configuration exposes no debugging or AOAP surfaces.',
    });
  }

  // 6. Authorized ADB keys hygiene
  const keysRaw = (rawOutputs['usb_adb_keys'] || '').trim();
  const keyMatch = keysRaw.match(/^(\d+)/);
  const keyCount = keyMatch ? Number(keyMatch[1]) : 0;
  if (keyCount > 1) {
    findings.push({
      id: 'usb_adb_keys',
      category: 'usb_physical',
      title: 'Authorized Workstation ADB Keys Count',
      command: SECURITY_POSTURE_PROBES[5].command,
      observedValue: `${keyCount} RSA key entries`,
      severity: 'WARN',
      explanation:
        'Multiple host RSA keys are authorized in adb_keys. Revoke USB Debugging Authorizations in Developer Options before issuing to field personnel.',
      remediationCmd: 'settings put global adb_enabled 0',
    });
  } else {
    findings.push({
      id: 'usb_adb_keys',
      category: 'usb_physical',
      title: 'Authorized Workstation ADB Keys Count',
      command: SECURITY_POSTURE_PROBES[5].command,
      observedValue: keysRaw || '0 / SELinux Enforced',
      severity: 'PASS',
      explanation: 'No extra unauthorized workstation RSA keys persisted.',
    });
  }

  // 7. Zero-Click: Security Patch Level
  const patchRaw = (rawOutputs['zeroclick_patch'] || '').trim();
  let patchSeverity: PostureSeverity = 'WARN';
  let patchNote = 'Verify patch date against carrier/OEM bulletin.';
  const dateMatch = patchRaw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateMatch) {
    const patchTime = Date.UTC(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]));
    const ageDays = Math.floor((Date.now() - patchTime) / (1000 * 60 * 60 * 24));
    if (ageDays <= 90) {
      patchSeverity = 'PASS';
      patchNote = `Current Android Security Patch (${Math.max(0, ageDays)} days since release). Low exposure to public N-day zero-click parsers.`;
    } else if (ageDays <= 180) {
      patchSeverity = 'WARN';
      patchNote = `Security patch is ${ageDays} days old. Queue OTA update & verify Advanced Protection / Lockdown policy.`;
    } else {
      patchSeverity = 'CRITICAL';
      patchNote = `Security patch (${patchRaw}) is ${ageDays}+ days stale. High zero-click MMS/WebKit/media parser risk — apply OTA immediately or enable Lockdown Mode.`;
    }
  } else {
    patchNote = patchRaw ? `Reported patch string "${patchRaw}"` : 'Unable to parse ro.build.version.security_patch.';
  }
  findings.push({
    id: 'zeroclick_patch',
    category: 'zero_click',
    title: 'Android OS Security Patch Level',
    command: SECURITY_POSTURE_PROBES[6].command,
    observedValue: patchRaw || 'Unknown',
    severity: patchSeverity,
    explanation: patchNote,
  });

  // 8. Zero-Click: Verified Boot / Bootloader Lock
  const avbRaw = (rawOutputs['zeroclick_avb'] || '').trim().toLowerCase();
  const isGreen = avbRaw.includes('green') && (avbRaw.includes('1') || !avbRaw.includes('0'));
  if (!avbRaw) {
    findings.push({
      id: 'zeroclick_avb',
      category: 'zero_click',
      title: 'Verified Boot (AVB 2.0) & Bootloader Lock State',
      command: SECURITY_POSTURE_PROBES[7].command,
      observedValue: 'Unavailable / Unprobed',
      severity: 'WARN',
      explanation: 'Verify `ro.boot.verifiedbootstate=green` and `ro.boot.flash.locked=1` on hardware.',
    });
  } else if (avbRaw.includes('orange') || avbRaw.includes('red') || avbRaw.endsWith('0')) {
    findings.push({
      id: 'zeroclick_avb',
      category: 'zero_click',
      title: 'Verified Boot (AVB 2.0) & Bootloader Lock State',
      command: SECURITY_POSTURE_PROBES[7].command,
      observedValue: avbRaw.replace(/\s+/g, ' / '),
      severity: 'CRITICAL',
      explanation: 'Unlocked bootloader or non-green Verified Boot weakens kernel integrity guarantees against persistent implants.',
    });
  } else {
    findings.push({
      id: 'zeroclick_avb',
      category: 'zero_click',
      title: 'Verified Boot (AVB 2.0) & Bootloader Lock State',
      command: SECURITY_POSTURE_PROBES[7].command,
      observedValue: isGreen ? 'green / bootloader locked (1)' : avbRaw.replace(/\s+/g, ' / '),
      severity: 'PASS',
      explanation: 'Android Verified Boot 2.0 integrity chain is enforced and locked.',
    });
  }

  // 9. Zero-Click: Crash / Tombstone Indicators
  const crashRaw = (rawOutputs['zeroclick_crashes'] || '').trim();
  const crashHits = crashRaw ? crashRaw.split(/\r?\n/).filter((l) => /tombstone|crash/i.test(l)) : [];
  if (crashHits.length >= 3) {
    findings.push({
      id: 'zeroclick_crashes',
      category: 'zero_click',
      title: 'Parser Crash / Tombstone Loop Indicators',
      command: SECURITY_POSTURE_PROBES[8].command,
      observedValue: `${crashHits.length} recent crash/tombstone artifact(s)`,
      severity: 'WARN',
      explanation:
        'Multiple daemon/parser tombstones present. Repeated native crashes can indicate malformed zero-click payloads; capture forensic logs and enforce full reboot.',
      remediationCmd: 'reboot',
    });
  } else {
    findings.push({
      id: 'zeroclick_crashes',
      category: 'zero_click',
      title: 'Parser Crash / Tombstone Loop Indicators',
      command: SECURITY_POSTURE_PROBES[8].command,
      observedValue: crashHits.length === 0 ? '0 native parser crashes' : `${crashHits.length} entry`,
      severity: 'PASS',
      explanation: 'No abnormal native crash or reboot-loop signatures found.',
    });
  }

  const worstFor = (cat: ThreatCategoryId): PostureSeverity => {
    const subset = findings.filter((f) => f.category === cat);
    if (subset.some((f) => f.severity === 'CRITICAL')) return 'CRITICAL';
    if (subset.some((f) => f.severity === 'WARN')) return 'WARN';
    return 'PASS';
  };

  const categoryStatus: Record<ThreatCategoryId, PostureSeverity> = {
    overlay: worstFor('overlay'),
    usb_physical: worstFor('usb_physical'),
    zero_click: worstFor('zero_click'),
  };

  const penalty = findings.reduce(
    (acc, f) => acc + (f.severity === 'CRITICAL' ? 22 : f.severity === 'WARN' ? 9 : 0),
    0
  );
  const overallScore = Math.max(0, 100 - penalty);

  const uniqueRemediation = Array.from(new Set(remediationLines)).join('\n') || '# Device passed automated checks; no forced remediation needed.';
  const auditedAtIso = new Date().toISOString();

  return computeSha256Hex(
    new TextEncoder().encode(JSON.stringify({ deviceModel, executionMode, auditedAtIso, overallScore, findings }))
  ).then((reportSha256) => ({
    auditedAtIso,
    deviceModel,
    executionMode,
    overallScore,
    categoryStatus,
    findings,
    remediationScript: uniqueRemediation,
    reportSha256,
  }));
}
