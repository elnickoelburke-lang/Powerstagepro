/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Enterprise Fleet Exporters & Policy Builders
 * Covers:
 *  - Gap #2: Android Management API (AMAPI v1) Day-2 Policy JSON & Kiosk Builder
 *  - Gap #3: Signed DPC APK Release Verification & Certificate Checksum Commands
 *  - Gap #4: Bulk OEM Portal CSV Generators (Android Zero-Touch, Samsung KME, Apple ABM)
 */

import type { FleetDeviceInventoryRecord } from '../services/firestoreSyncService';

export interface AmapiPolicyDraft {
  policyName: string;
  kioskMode: 'none' | 'single_app' | 'multi_app_launcher';
  kioskPackageName: string;
  forceInstallPackages: string[];
  blockedPackages: string[];
  systemUpdateType: 'AUTOMATIC' | 'WINDOWED' | 'POSTPONED';
  usbFileTransferDisabled: boolean;
  debuggingFeaturesAllowed: boolean;
  factoryResetDisabled: boolean;
  safeBootDisabled: boolean;
  cameraDisabled: boolean;
  statusBarDisabled: boolean;
  keyguardDisabled: boolean;
  stayOnPluggedIn: boolean;
  minimumApiLevel: number;
  wifiSsid?: string;
}

export function buildAmapiPolicyJson(draft: AmapiPolicyDraft): Record<string, unknown> {
  const applications: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();

  if (draft.kioskMode === 'single_app' && draft.kioskPackageName.trim()) {
    const pkg = draft.kioskPackageName.trim();
    seen.add(pkg);
    applications.push({
      packageName: pkg,
      installType: 'KIOSK',
      defaultPermissionPolicy: 'GRANT',
      lockTaskAllowed: true,
    });
  }

  for (const raw of draft.forceInstallPackages) {
    const pkg = raw.trim();
    if (!pkg || seen.has(pkg)) continue;
    seen.add(pkg);
    applications.push({
      packageName: pkg,
      installType: 'FORCE_INSTALLED',
      defaultPermissionPolicy: 'GRANT',
      ...(draft.kioskMode === 'multi_app_launcher' ? { lockTaskAllowed: true } : {}),
    });
  }

  for (const raw of draft.blockedPackages) {
    const pkg = raw.trim();
    if (!pkg || seen.has(pkg)) continue;
    seen.add(pkg);
    applications.push({
      packageName: pkg,
      installType: 'BLOCKED',
    });
  }

  const policy: Record<string, unknown> = {
    name: `enterprises/YOUR_ENTERPRISE_ID/policies/${draft.policyName.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'powerstage_fleet_v1'}`,
    applications,
    kioskCustomLauncherEnabled: draft.kioskMode === 'multi_app_launcher',
    statusBarDisabled: draft.statusBarDisabled,
    keyguardDisabled: draft.keyguardDisabled,
    cameraDisabled: draft.cameraDisabled,
    factoryResetDisabled: draft.factoryResetDisabled,
    safeBootDisabled: draft.safeBootDisabled,
    debuggingFeaturesAllowed: draft.debuggingFeaturesAllowed,
    usbFileTransferDisabled: draft.usbFileTransferDisabled,
    statusReportingSettings: {
      applicationReportsEnabled: true,
      deviceSettingsEnabled: true,
      softwareInfoEnabled: true,
      memoryInfoEnabled: true,
      networkInfoEnabled: true,
      displayInfoEnabled: true,
      powerManagementEventsEnabled: true,
      hardwareStatusEnabled: true,
      systemPropertiesEnabled: true,
    },
    systemUpdate:
      draft.systemUpdateType === 'WINDOWED'
        ? { type: 'WINDOWED', startMinutes: 120, endMinutes: 300 }
        : { type: draft.systemUpdateType },
    minimumApiLevel: Math.max(24, Math.min(36, Number(draft.minimumApiLevel) || 29)),
  };

  if (draft.stayOnPluggedIn) {
    policy.stayOnPluggedModes = ['AC', 'USB', 'WIRELESS'];
  }

  if (draft.wifiSsid?.trim()) {
    policy.openNetworkConfiguration = {
      NetworkConfigurations: [
        {
          GUID: '{powerstage-fleet-wifi}',
          Name: draft.wifiSsid.trim(),
          Type: 'WiFi',
          WiFi: {
            SSID: draft.wifiSsid.trim(),
            AutoConnect: true,
            Security: 'WPA-PSK',
          },
        },
      ],
    };
  }

  return policy;
}

export function buildAmapiCurlCommands(policyName: string, policyJson: string): string {
  const safeName = policyName.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'powerstage_fleet_v1';
  const compact = policyJson.replace(/'/g, "'\\''");
  return `# 1. Upsert Day-2 Policy into Google Android Management API (AMAPI v1)
curl -s -X PATCH \\
  "https://androidmanagement.googleapis.com/v1/enterprises/$AMAPI_ENTERPRISE_ID/policies/${safeName}" \\
  -H "Authorization: Bearer $GOOGLE_AMAPI_ACCESS_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '${compact}'

# 2. Mint a 7-Day Enrollment Token (returns QR payload for factory-sealed phones)
curl -s -X POST \\
  "https://androidmanagement.googleapis.com/v1/enterprises/$AMAPI_ENTERPRISE_ID/enrollmentTokens" \\
  -H "Authorization: Bearer $GOOGLE_AMAPI_ACCESS_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"policyName":"enterprises/'"$AMAPI_ENTERPRISE_ID"'/policies/${safeName}","duration":"604800s","allowPersonalUsage":"PERSONAL_USAGE_DISALLOWED"}'`;
}

export function buildSigningCertChecksumCommands(apkFilename = 'powerstage-companion-release.apk'): string {
  const safeFile = apkFilename.replace(/[^a-zA-Z0-9._\-/]/g, '') || 'powerstage-companion-release.apk';
  return `# Option A: Signing Certificate SHA-256 (RECOMMENDED — survives APK version updates)
apksigner verify --print-certs "${safeFile}" \\
  | grep "Signer #1 certificate SHA-256 digest" \\
  | awk '{print $NF}' \\
  | xxd -r -p | openssl base64 | tr '+/' '-_' | tr -d '='

# Option B: Exact APK File SHA-256 (PACKAGE_CHECKSUM)
openssl dgst -binary -sha256 "${safeFile}" | openssl base64 | tr '+/' '-_' | tr -d '='`;
}

function escapeCsvCellSafe(raw: unknown): string {
  let str = String(raw ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export type OemPortalFormat = 'android_zte' | 'samsung_kme' | 'apple_abm';

export function buildOemPortalBulkCsv(
  devices: FleetDeviceInventoryRecord[],
  format: OemPortalFormat,
  configName: string
): { filename: string; csv: string; portalLabel: string } {
  const safeConfig = configName.trim() || 'PowerStage-Fleet-Default';
  const dateStamp = new Date().toISOString().slice(0, 10);

  if (format === 'android_zte') {
    const headers = [
      'IMEI',
      'MEID',
      'Serial Number',
      'Manufacturer',
      'Model',
      'Configuration',
      'Batch Code',
    ];
    const rows = devices.map((d) =>
      [
        d.imei,
        '',
        d.serialNumber,
        d.manufacturer,
        d.deviceModel,
        safeConfig,
        d.batchCode || 'UNBATCHED',
      ]
        .map(escapeCsvCellSafe)
        .join(',')
    );
    return {
      portalLabel: 'Google Android Zero-Touch Enrollment (ZTE)',
      filename: `android-zero-touch-bulk-${dateStamp}.csv`,
      csv: [headers.map(escapeCsvCellSafe).join(','), ...rows].join('\r\n'),
    };
  }

  if (format === 'samsung_kme') {
    const headers = ['IMEI', 'Serial Number', 'Model', 'Profile Name', 'Tags'];
    const rows = devices.map((d) =>
      [
        d.imei,
        d.serialNumber,
        d.deviceModel,
        safeConfig,
        [d.batchCode, d.stagingMethod].filter(Boolean).join(';'),
      ]
        .map(escapeCsvCellSafe)
        .join(',')
    );
    return {
      portalLabel: 'Samsung Knox Mobile Enrollment (KME)',
      filename: `samsung-kme-bulk-${dateStamp}.csv`,
      csv: [headers.map(escapeCsvCellSafe).join(','), ...rows].join('\r\n'),
    };
  }

  const headers = ['Serial Number', 'Order Number', 'Device Model', 'Profile Assignment'];
  const rows = devices.map((d) =>
    [
      d.serialNumber,
      d.batchCode || `ORD-${dateStamp}`,
      d.deviceModel,
      safeConfig,
    ]
      .map(escapeCsvCellSafe)
      .join(',')
  );
  return {
    portalLabel: 'Apple Business Manager (ABM / DEP)',
    filename: `apple-abm-bulk-${dateStamp}.csv`,
    csv: [headers.map(escapeCsvCellSafe).join(','), ...rows].join('\r\n'),
  };
}

export function buildZeroTouchDpcExtrasJson(opts: {
  policyName: string;
  siteName: string;
  batchCode: string;
  leaveSystemApps: boolean;
  skipUserSetup: boolean;
}): string {
  return JSON.stringify(
    {
      'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': opts.leaveSystemApps,
      'android.app.extra.PROVISIONING_SKIP_USER_SETUP': opts.skipUserSetup,
      'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
        powerstage_policy: opts.policyName.trim() || 'powerstage_fleet_v1',
        powerstage_site: opts.siteName.trim() || 'Primary Bench',
        powerstage_batch: opts.batchCode.trim() || 'LOT-DEFAULT',
      },
    },
    null,
    2
  );
}
