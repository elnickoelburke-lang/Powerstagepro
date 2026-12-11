/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Google Zero-Touch Enrollment (ZTE) & Enterprise Provisioned Device
 * Diagnostic, Local Erasure Routing, and Authorized Cloud Unclaim Engine.
 */

import { computeSha256Hex } from './ufdStreamVerifier';

export type EnterpriseLockSeverity =
  | 'CLEAN_READY_FOR_ERASE'
  | 'FASTBOOT_UNLOCKED_WIPEABLE'
  | 'DPC_OR_FRP_LOCAL_BLOCKED'
  | 'CLOUD_ZTE_REBIND_RISK';

export type RecommendedErasePath =
  | 'ADB_TESTHARNESS_WIPE'
  | 'ADB_MASTER_CLEAR'
  | 'FASTBOOT_UNLOCKED_WIPE'
  | 'ZTE_UNCLAIM_AND_MDM_RETIRE_FIRST';

export interface EnterpriseSiliconProbeInput {
  id?: string;
  serialNumber: string;
  imei: string;
  manufacturer: string;
  model: string;
  androidVersion?: string;
  securityPatch?: string;
  bootloaderLocked: boolean;
  oemUnlockAllowed: boolean;
  verifiedBootState: string;
  frpPartitionPath: string;
  deviceOwnerComponent: string | null;
  activeAdmins: string[];
  googleAccountsCount: number;
  hasZeroTouchPackage: boolean;
  disallowFactoryReset: boolean;
  usbTransport: 'adb' | 'fastboot' | 'csv_import';
  zteCloudStatus?: 'unknown' | 'claimed_in_zte' | 'unclaimed_verified';
}

export interface EnterpriseLockDiagnosis {
  severity: EnterpriseLockSeverity;
  detectedMdmVendor: string;
  recommendedPath: RecommendedErasePath;
  frpPartitionBasename: string;
  blockers: string[];
  workingCommands: string[];
  summary: string;
}

export interface ProbedEnterpriseUnit extends EnterpriseSiliconProbeInput {
  id: string;
  probedAt: string;
  diagnosis: EnterpriseLockDiagnosis;
}

/**
 * Extracts the 15-digit IMEI from Android's `service call iphonesubinfo 1` Parcel hex dump.
 * Standard AOSP Parcel returns ASCII inside `'...'` with dots replacing null UTF-16 bytes.
 */
export function parseAdbImeiOutput(rawOutput: string): string {
  if (!rawOutput) return '';
  const quotedChunks = Array.from(rawOutput.matchAll(/'([^']+)'/g)).map((m) => m[1]);
  const combined = quotedChunks.join('').replace(/[^0-9]/g, '');
  const imeiMatch = combined.match(/\d{14,16}/);
  if (imeiMatch) return imeiMatch[0];

  const fallbackMatch = rawOutput.match(/\b35\d{13}\b|\b86\d{13}\b|\b01\d{13}\b/);
  return fallbackMatch ? fallbackMatch[0] : '';
}

/**
 * Maps an Android Device Policy Controller (DPC) package or component name to its MDM vendor.
 */
export function detectMdmVendorFromDpc(dpcComponentOrList: string | null | undefined): string {
  const raw = (dpcComponentOrList || '').toLowerCase();
  if (!raw || raw === 'none') return 'None Detected';
  if (raw.includes('windowsintune') || raw.includes('microsoft')) return 'Microsoft Intune';
  if (raw.includes('clouddpc') || raw.includes('google.android.apps.work') || raw.includes('dmagent')) {
    return 'Google Endpoint Management / CloudDPC';
  }
  if (raw.includes('airwatch')) return 'Omnissa Workspace ONE (AirWatch)';
  if (raw.includes('soti.mobicontrol')) return 'SOTI MobiControl';
  if (raw.includes('kgclient') || raw.includes('knox')) return 'Samsung Knox Guard / KME';
  if (raw.includes('mobileiron') || raw.includes('ivanti')) return 'Ivanti / MobileIron';
  if (raw.includes('jamf')) return 'Jamf Pro';
  if (raw.includes('manageengine')) return 'ManageEngine MDM';
  if (raw.includes('meraki')) return 'Cisco Meraki Systems Manager';
  return 'Custom Enterprise DPC';
}

/**
 * Extracts partition leaf name (e.g. `frp`, `persistent`, `config`) from `/dev/block/.../by-name/<part>`.
 */
export function extractFrpPartitionBasename(frpPartitionPath: string | undefined): string {
  const clean = (frpPartitionPath || '').trim();
  if (!clean) return 'frp';
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || 'frp';
}

/**
 * Evaluates a probed device's exact physical & cloud lock state and emits the real working erasure path.
 */
export function analyzeEnterpriseLockState(input: EnterpriseSiliconProbeInput): EnterpriseLockDiagnosis {
  const frpPartitionBasename = extractFrpPartitionBasename(input.frpPartitionPath);
  const allAdminText = [input.deviceOwnerComponent || '', ...input.activeAdmins].join(' ');
  const detectedMdmVendor = detectMdmVendorFromDpc(allAdminText);
  const blockers: string[] = [];

  if (input.deviceOwnerComponent) {
    blockers.push(`Active Device Owner: ${input.deviceOwnerComponent}`);
  }
  if (input.disallowFactoryReset) {
    blockers.push('DISALLOW_FACTORY_RESET (no_factory_reset) enforced by policy');
  }
  if (input.googleAccountsCount > 0) {
    blockers.push(`${input.googleAccountsCount} active Google/Work Account(s) bound to FRP`);
  }
  if (input.bootloaderLocked) {
    blockers.push('Bootloader locked (Fastboot partition erase blocked by OEM security)');
  }
  if (input.zteCloudStatus === 'claimed_in_zte') {
    blockers.push('IMEI/Serial claimed in Google Zero-Touch portal (will auto-re-enroll on Wi-Fi)');
  } else if (input.hasZeroTouchPackage && input.zteCloudStatus !== 'unclaimed_verified') {
    blockers.push('Zero-Touch client package present (verify IMEI unclaim before first-boot Wi-Fi)');
  }

  // Determine exact working remediation path
  if (!input.bootloaderLocked && input.usbTransport === 'fastboot') {
    return {
      severity: 'FASTBOOT_UNLOCKED_WIPEABLE',
      detectedMdmVendor,
      recommendedPath: 'FASTBOOT_UNLOCKED_WIPE',
      frpPartitionBasename,
      blockers,
      workingCommands: [
        'fastboot erase userdata',
        'fastboot erase metadata',
        `fastboot erase ${frpPartitionBasename}`,
        'fastboot reboot',
      ],
      summary: `Bootloader unlocked: direct WebUSB Fastboot erase of userdata, metadata, and '${frpPartitionBasename}' is permitted on silicon. Unclaim IMEI in Zero-Touch portal before connecting Wi-Fi.`,
    };
  }

  if (
    input.deviceOwnerComponent ||
    input.disallowFactoryReset ||
    input.zteCloudStatus === 'claimed_in_zte'
  ) {
    return {
      severity: input.zteCloudStatus === 'claimed_in_zte' && !input.deviceOwnerComponent
        ? 'CLOUD_ZTE_REBIND_RISK'
        : 'DPC_OR_FRP_LOCAL_BLOCKED',
      detectedMdmVendor,
      recommendedPath: 'ZTE_UNCLAIM_AND_MDM_RETIRE_FIRST',
      frpPartitionBasename,
      blockers,
      workingCommands: [
        '# 1. Unclaim IMEI/Serial via Google Zero-Touch Partner API or Customer Portal',
        `# 2. Issue Retire / Wipe command from ${detectedMdmVendor !== 'None Detected' ? detectedMdmVendor : 'MDM Console'}`,
        input.deviceOwnerComponent
          ? `adb shell dpm remove-active-admin ${input.deviceOwnerComponent} # (succeeds only if test-only/unpinned)`
          : '# 3. After MDM retire clears Device Owner, run authorized TestHarness wipe:',
        'adb shell cmd testharness enable',
      ],
      summary: `Protected by ${detectedMdmVendor !== 'None Detected' ? detectedMdmVendor : 'Enterprise Policy'}${input.bootloaderLocked ? ' + locked bootloader' : ''}. Standard local wipes either abort or re-enroll on boot unless Google Zero-Touch unclaim & MDM retire execute.`,
    };
  }

  if (!input.bootloaderLocked) {
    return {
      severity: 'FASTBOOT_UNLOCKED_WIPEABLE',
      detectedMdmVendor,
      recommendedPath: 'FASTBOOT_UNLOCKED_WIPE',
      frpPartitionBasename,
      blockers,
      workingCommands: [
        'adb reboot bootloader',
        'fastboot erase userdata',
        'fastboot erase metadata',
        `fastboot erase ${frpPartitionBasename}`,
        'fastboot reboot',
      ],
      summary: `Clean & bootloader-unlocked: supports full Fastboot partition erasure (${frpPartitionBasename} + userdata + metadata) or ADB TestHarness wipe.`,
    };
  }

  if (input.googleAccountsCount > 0) {
    return {
      severity: 'DPC_OR_FRP_LOCAL_BLOCKED',
      detectedMdmVendor,
      recommendedPath: 'ADB_MASTER_CLEAR',
      frpPartitionBasename,
      blockers,
      workingCommands: [
        'adb shell settings put global device_provisioned 1',
        'adb shell am start -a android.settings.SYNC_SETTINGS # Remove signed-in Google accounts cleanly',
        'adb shell am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE true --es android.intent.extra.REASON "PowerStage_CleanOffboard"',
      ],
      summary: 'Active Google account detected without Device Owner lock: remove accounts cleanly via Android Settings / Intent before Master Clear so FRP does not trigger on resale boot.',
    };
  }

  return {
    severity: 'CLEAN_READY_FOR_ERASE',
    detectedMdmVendor,
    recommendedPath: 'ADB_TESTHARNESS_WIPE',
    frpPartitionBasename,
    blockers: [],
    workingCommands: [
      'adb shell svc power stayon true',
      'adb shell cmd testharness enable',
    ],
    summary: 'Clean state (0 Device Owners, 0 Google Accounts, Reset Allowed): ADB TestHarness wipes /data cleanly while keeping workstation ADB authorization intact.',
  };
}

/**
 * Parses technician-pasted batch inventory text (`IMEI,Serial,Manufacturer,Model` or raw lines).
 */
export function parseBulkEnterpriseInventory(
  rawText: string,
  defaultManufacturer = 'Google',
  defaultModel = 'Pixel Enterprise'
): ProbedEnterpriseUnit[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#') && !/^imei[,;\t]/i.test(l));

  const out: ProbedEnterpriseUnit[] = [];
  const now = new Date().toISOString();

  lines.forEach((line, idx) => {
    const cols = line.split(/[,;\t]+/).map((c) => c.trim()).filter(Boolean);
    if (cols.length === 0) return;

    const first = cols[0];
    const isFirstImei = /^\d{14,16}$/.test(first);
    const imei = isFirstImei ? first : (cols.find((c) => /^\d{14,16}$/.test(c)) || '');
    const serialNumber = isFirstImei
      ? (cols[1] || `SN-${first.slice(-8)}`)
      : first;
    const manufacturer = cols[2] || defaultManufacturer;
    const model = cols[3] || defaultModel;

    const baseInput: EnterpriseSiliconProbeInput = {
      serialNumber,
      imei: imei || `UNREAD-${idx + 1}`,
      manufacturer,
      model,
      bootloaderLocked: true,
      oemUnlockAllowed: false,
      verifiedBootState: 'green',
      frpPartitionPath: manufacturer.toLowerCase().includes('pixel') || manufacturer.toLowerCase().includes('google')
        ? '/dev/block/bootdevice/by-name/frp'
        : '/dev/block/by-name/frp',
      deviceOwnerComponent: null,
      activeAdmins: [],
      googleAccountsCount: 0,
      hasZeroTouchPackage: true,
      disallowFactoryReset: false,
      usbTransport: 'csv_import',
      zteCloudStatus: 'claimed_in_zte',
    };

    out.push({
      ...baseInput,
      id: `ZTE-${Date.now().toString(36)}-${idx + 1}`,
      probedAt: now,
      diagnosis: analyzeEnterpriseLockState(baseInput),
    });
  });

  return out;
}

export interface GoogleZteUnclaimExport {
  generatedAt: string;
  partnerId: string;
  deviceCount: number;
  partnerApiEndpoint: string;
  partnerApiJson: string;
  portalBatchCsv: string;
  curlCommand: string;
  manifestSha256: string;
}

/**
 * Generates exact Google Android Device Provisioning Partner API (`devices:unclaim`),
 * Google Zero-Touch Customer/Reseller Portal CSV, and SHA-256 verification digest.
 */
export async function buildGoogleZteUnclaimPackage(
  units: ProbedEnterpriseUnit[],
  partnerId = 'YOUR_GOOGLE_PARTNER_ID'
): Promise<GoogleZteUnclaimExport> {
  const cleanPartnerId = partnerId.trim() || 'YOUR_GOOGLE_PARTNER_ID';
  const partnerApiEndpoint = `https://androiddeviceprovisioning.googleapis.com/v1/partners/${encodeURIComponent(
    cleanPartnerId
  )}/devices:unclaim`;

  const unclaimRequests = units.map((u) => {
    const identifier: Record<string, string> = {
      manufacturer: u.manufacturer || 'Google',
    };
    if (/^\d{14,16}$/.test(u.imei)) {
      identifier.imei = u.imei;
    }
    if (u.serialNumber && !u.serialNumber.startsWith('UNREAD')) {
      identifier.serialNumber = u.serialNumber;
    }
    return {
      deviceIdentifier: identifier,
      sectionType: 'SECTION_TYPE_ZERO_TOUCH',
    };
  });

  const apiPayload = {
    requests: unclaimRequests,
  };
  const partnerApiJson = JSON.stringify(apiPayload, null, 2);

  // Google Zero-Touch Portal CSV format
  const csvHeader = 'manufacturer,model,imei,serial_number,detected_mdm_vendor,lock_severity,action\n';
  const csvRows = units
    .map((u) => {
      const safeModel = `"${(u.model || '').replace(/"/g, '""')}"`;
      const safeMfg = `"${(u.manufacturer || '').replace(/"/g, '""')}"`;
      const safeVendor = `"${u.diagnosis.detectedMdmVendor.replace(/"/g, '""')}"`;
      return `${safeMfg},${safeModel},${u.imei},${u.serialNumber},${safeVendor},${u.diagnosis.severity},UNCLAIM`;
    })
    .join('\n');
  const portalBatchCsv = csvHeader + csvRows;

  const curlCommand = [
    `# Requires OAuth 2.0 scope: https://www.googleapis.com/auth/androidworkprovisioning`,
    `curl -X POST "${partnerApiEndpoint}" \\`,
    `  -H "Authorization: Bearer \${GOOGLE_ZTE_ACCESS_TOKEN}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d @google_zte_unclaim_batch.json`,
  ].join('\n');

  const generatedAt = new Date().toISOString();
  const manifestSha256 = await computeSha256Hex(
    new TextEncoder().encode(
      JSON.stringify({
        generatedAt,
        partnerId: cleanPartnerId,
        deviceCount: units.length,
        partnerApiJson,
      })
    )
  );

  return {
    generatedAt,
    partnerId: cleanPartnerId,
    deviceCount: units.length,
    partnerApiEndpoint,
    partnerApiJson,
    portalBatchCsv,
    curlCommand,
    manifestSha256,
  };
}
