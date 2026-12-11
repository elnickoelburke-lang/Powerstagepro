/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OEMProfile } from '../../types';
import type { SyncedMdmActivationCodeDoc } from '../../services/firestoreSyncService';

export type SdkPlaneKey =
  | 'overview'
  | 'activation_codes'
  | 'google_android'
  | 'gcp'
  | 'samsung'
  | 'apple'
  | 'local_dev';

export type MdmActivationPlatform =
  | 'intune'
  | 'android_amapi'
  | 'soti'
  | 'workspace_one'
  | 'esper'
  | 'samsung_kme'
  | 'apple_abm_mdm'
  | 'custom_dpc';

export type MdmDeployChannel =
  | 'qr_nfc_bench'
  | 'usb_adb'
  | 'android_emm_push'
  | 'samsung_kme_push'
  | 'apple_abm_assign'
  | 'mobileconfig_download';

export interface MdmActivationDeploymentLog {
  id: string;
  deployedAtIso: string;
  channel: string;
  target: string;
  ok: boolean;
  summary: string;
}

export interface CustomSettingDirective {
  namespace: 'global' | 'secure' | 'system';
  key: string;
  value: string;
}

export interface CustomPresettingsBundle {
  settings: CustomSettingDirective[];
  disablePackages: string[];
  kioskPackage?: string;
  skipSetupWizard?: boolean;
  customJson?: Record<string, unknown>;
}

export interface CarrierSimPreset {
  carrierName?: string;
  apn?: string;
  mcc?: string;
  mnc?: string;
  protocol?: 'IPV4V6' | 'IPV4' | 'IPV6';
  smdpHost?: string;
  lpaMatchingId?: string;
  lpaString?: string;
}

export interface MdmActivationCodeRecord {
  id: string;
  activationCode: string;
  afwCode: string;
  platform: MdmActivationPlatform;
  label: string;
  siteOrFleet: string;
  enterpriseName?: string;
  policyName?: string;
  dpcPackage: string;
  dpcComponent: string;
  downloadUrl: string;
  signatureChecksum: string;
  enrollmentServerUrl: string;
  groupId: string;
  wifiSsid: string;
  targetSerialOrImei: string;
  maxUses: number;
  usedCount: number;
  status: 'active' | 'deployed' | 'expired' | 'revoked';
  createdAtIso: string;
  expiresAtIso: string;
  revokedAtIso?: string;
  createdBy: string;
  signatureHex: string;
  liveAmapiTokenValue?: string;
  liveAmapiTokenName?: string;
  liveAmapiQrCode?: string;
  customPresettings?: CustomPresettingsBundle;
  carrierPreset?: CarrierSimPreset;
  qrPayload: Record<string, unknown>;
  appleMobileConfigXml: string;
  stageNowXml: string;
  adbDeployCommands: string[];
  deployments: MdmActivationDeploymentLog[];
}

export interface AmapiEnrollmentTokenItem {
  name: string;
  value: string;
  policyName?: string;
  expirationTimestamp?: string;
  oneTimeOnly?: boolean;
  allowPersonalUsage?: string;
  additionalData?: string;
  qrCode?: string;
}

export interface AmapiDeviceItem {
  name: string;
  state?: string;
  appliedState?: string;
  policyName?: string;
  appliedPolicyName?: string;
  enrollmentTime?: string;
  lastStatusReportTime?: string;
  hardwareInfo?: {
    brand?: string;
    manufacturer?: string;
    model?: string;
    serialNumber?: string;
    hardware?: string;
  };
  softwareInfo?: {
    androidVersion?: string;
    securityPatchLevel?: string;
    androidBuildNumber?: string;
  };
  networkInfo?: {
    imei?: string;
    meid?: string;
    wifiMacAddress?: string;
  };
}

export interface AmapiPrepareDpcResponse {
  ok: boolean;
  afwCode: string;
  packageName: string;
  componentName: string;
  signatureChecksum: string;
  isPlaceholderChecksum: boolean;
  androidManifestXml: string;
  sixTapQrPayload: Record<string, unknown>;
  playDpcRegistrationDossier: Record<string, unknown>;
  adbStageCommands: string[];
  durationMs: number;
  error?: string;
}

export interface AmapiSuperPolicyPreset {
  id: string;
  policyId: string;
  label: string;
  mode: string;
  description: string;
  policyJson: Record<string, unknown>;
}

export const AMAPI_SUPER_POLICY_PRESETS: AmapiSuperPolicyPreset[] = [
  {
    id: 'FULLY_MANAGED',
    policyId: 'fleet_fully_managed',
    label: 'Fully Managed Corporate Fleet',
    mode: 'FULLY_MANAGED',
    description: 'Corporate-owned Device Owner with Play Protect verification, strong lockscreen, and hardened USB/OTA controls.',
    policyJson: {
      cameraDisabled: false,
      screenCaptureDisabled: false,
      debuggingFeaturesAllowed: false,
      usbFileTransferDisabled: true,
      factoryResetDisabled: false,
      safeBootDisabled: true,
      installUnknownSourcesAllowed: false,
      appAutoUpdatePolicy: 'ALWAYS',
      playStoreMode: 'WHITELIST',
      passwordPolicies: [
        {
          passwordMinimumLength: 6,
          passwordQuality: 'NUMERIC_COMPLEX',
          maximumFailedPasswordsForWipe: 10,
        },
      ],
      systemUpdate: { type: 'AUTOMATIC' },
    },
  },
  {
    id: 'DEDICATED_KIOSK',
    policyId: 'kiosk_dedicated_pos',
    label: 'Dedicated Kiosk / Single-App Lock',
    mode: 'DEDICATED_KIOSK',
    description: 'Warehouse/POS dedicated lock-task mode disabling status bar, keyguard, and factory reset.',
    policyJson: {
      kioskCustomLauncherEnabled: true,
      statusBarDisabled: true,
      keyguardDisabled: true,
      factoryResetDisabled: true,
      safeBootDisabled: true,
      debuggingFeaturesAllowed: false,
      screenCaptureDisabled: true,
      usbFileTransferDisabled: true,
      systemUpdate: { type: 'WINDOWED', startMinutes: 120, endMinutes: 300 },
      applications: [
        {
          packageName: 'com.google.android.apps.work.clouddpc',
          installType: 'FORCE_INSTALLED',
          lockTaskAllowed: true,
        },
      ],
    },
  },
  {
    id: 'WORK_PROFILE',
    policyId: 'byod_work_profile',
    label: 'BYOD Work Profile Container',
    mode: 'WORK_PROFILE',
    description: 'Personal-owned Work Profile isolating corporate Play apps and enforcing work challenge passcode.',
    policyJson: {
      cameraDisabled: false,
      screenCaptureDisabled: false,
      debuggingFeaturesAllowed: false,
      crossProfilePolicies: {
        showWorkContactsInPersonalProfile: 'SHOW_WORK_CONTACTS_IN_PERSONAL_PROFILE_DISALLOWED',
        crossProfileCopyPaste: 'CROSS_PROFILE_COPY_PASTE_DISALLOWED',
        crossProfileDataSharing: 'CROSS_PROFILE_DATA_SHARING_DISALLOWED',
      },
      passwordPolicies: [
        {
          passwordScope: 'SCOPE_PROFILE',
          passwordMinimumLength: 6,
          passwordQuality: 'ALPHANUMERIC',
        },
      ],
    },
  },
  {
    id: 'DEPOT_DEBUG_ZTE',
    policyId: 'depot_staging_adb',
    label: 'Depot Staging & ADB Diagnostics',
    mode: 'DEPOT_DEBUG_ZTE',
    description: 'Factory bench staging profile enabling USB debugging and file transfer before promotion to production policy.',
    policyJson: {
      debuggingFeaturesAllowed: true,
      usbFileTransferDisabled: false,
      installUnknownSourcesAllowed: true,
      stayOnPluggedModes: ['BATTERY_PLUGGED_MODE_AC', 'BATTERY_PLUGGED_MODE_USB'],
      appAutoUpdatePolicy: 'WIFI_ONLY',
      systemUpdate: { type: 'POSTPONE' },
    },
  },
  {
    id: 'QUARANTINE',
    policyId: 'security_quarantine_lock',
    label: 'Quarantine & Compliance Lock',
    mode: 'QUARANTINE',
    description: 'Lockdown policy stripping camera, USB transfer, unknown apps, and network configuration for non-compliant units.',
    policyJson: {
      cameraDisabled: true,
      screenCaptureDisabled: true,
      usbFileTransferDisabled: true,
      debuggingFeaturesAllowed: false,
      safeBootDisabled: true,
      factoryResetDisabled: true,
      installUnknownSourcesAllowed: false,
      modifyAccountsDisabled: true,
      addUserDisabled: true,
      passwordPolicies: [
        {
          passwordMinimumLength: 8,
          passwordQuality: 'COMPLEX',
          maximumFailedPasswordsForWipe: 5,
        },
      ],
    },
  },
];

export function sha256HexToBase64UrlClient(hexInput: string): string | null {
  const cleanHex = hexInput.replace(/[:\s-]/g, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanHex)) return null;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    bytes[i] = parseInt(cleanHex.slice(i * 2, i * 2 + 2), 16);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function escapeXmlClient(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function hydrateMdmRecordFromFirestoreDoc(doc: SyncedMdmActivationCodeDoc): MdmActivationCodeRecord {
  const rawPresettings = doc.customPresettings || {};
  const settings: CustomSettingDirective[] = Array.isArray((rawPresettings as any).settings)
    ? (rawPresettings as any).settings
    : [];
  const disablePackages: string[] = Array.isArray((rawPresettings as any).disablePackages)
    ? (rawPresettings as any).disablePackages
    : [];
  const kioskPackage = typeof (rawPresettings as any).kioskPackage === 'string' ? (rawPresettings as any).kioskPackage : undefined;
  const skipSetupWizard = Boolean((rawPresettings as any).skipSetupWizard);

  const customPresettings: CustomPresettingsBundle = {
    settings,
    disablePackages,
    ...(kioskPackage ? { kioskPackage } : {}),
    skipSetupWizard,
  };

  const carrierPreset = doc.carrierPreset && Object.keys(doc.carrierPreset).length > 0
    ? (doc.carrierPreset as unknown as CarrierSimPreset)
    : undefined;

  const qrPayload: Record<string, unknown> = {
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME':
      doc.dpcComponent || 'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver',
    ...(doc.downloadUrl
      ? { 'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': doc.downloadUrl }
      : {}),
    ...(doc.signatureChecksum
      ? { 'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': doc.signatureChecksum }
      : {}),
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
    ...(doc.wifiSsid ? { 'android.app.extra.PROVISIONING_WIFI_SSID': doc.wifiSsid } : {}),
    'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
      'com.google.android.apps.work.clouddpc.EXTRA_ENROLLMENT_TOKEN': doc.activationCode,
      activationCode: doc.activationCode,
      afwCode: doc.afwCode,
      server: doc.enrollmentServerUrl,
      gid: doc.groupId,
      site: doc.siteOrFleet,
      platform: doc.platform,
      ...(settings.length > 0 || disablePackages.length > 0 ? { customPresettings } : {}),
      ...(carrierPreset ? { carrierPreset } : {}),
    },
  };

  const checkinUrl = doc.enrollmentServerUrl?.startsWith('https://')
    ? doc.enrollmentServerUrl
    : 'https://mdm.enterprise.local/mdm/checkin';

  const appleMobileConfigXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>AccessRights</key>
      <integer>8191</integer>
      <key>CheckInURL</key>
      <string>${escapeXmlClient(checkinUrl)}</string>
      <key>ServerURL</key>
      <string>${escapeXmlClient(checkinUrl)}</string>
      <key>ActivationCode</key>
      <string>${escapeXmlClient(doc.activationCode)}</string>
      <key>PayloadDisplayName</key>
      <string>${escapeXmlClient(`${doc.label} (${doc.siteOrFleet})`)}</string>
      <key>PayloadIdentifier</key>
      <string>${escapeXmlClient(`com.powerstage.mdm.${doc.id}`)}</string>
      <key>PayloadType</key>
      <string>com.apple.mdm</string>
      <key>PayloadUUID</key>
      <string>${escapeXmlClient(doc.id.toUpperCase())}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDisplayName</key>
  <string>${escapeXmlClient(`PowerStage MDM Activation — ${doc.label}`)}</string>
  <key>PayloadIdentifier</key>
  <string>${escapeXmlClient(`com.powerstage.profile.${doc.id}`)}</string>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${escapeXmlClient(`PROFILE-${doc.id.toUpperCase()}`)}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>`;

  const stageNowXml = `<?xml version="1.0" encoding="utf-8"?>
<wap-provisioningdoc>
  <characteristic type="Profile" version="1.0">
    <parm name="ProfileName" value="${escapeXmlClient(doc.label)}" />
    <characteristic type="Intent" version="4.3">
      <parm name="Action" value="StartActivity" />
      <parm name="Package" value="${escapeXmlClient(doc.dpcPackage || 'com.google.android.apps.work.clouddpc')}" />
      <parm name="ExtraName" value="activationCode" />
      <parm name="ExtraValue" value="${escapeXmlClient(doc.activationCode)}" />
    </characteristic>
  </characteristic>
</wap-provisioningdoc>`;

  const adbDeployCommands: string[] = [
    `dpm set-device-owner --name "PowerStage MDM" ${doc.dpcComponent || 'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver'}`,
    `am broadcast -a com.powerstage.mdm.ACTION_ACTIVATE --es activation_code "${doc.activationCode}"`,
    ...settings.map((s) => `settings put ${s.namespace} ${s.key} ${s.value}`),
    ...disablePackages.map((pkg) => `pm disable-user --user 0 ${pkg}`),
  ];

  return {
    id: doc.id,
    activationCode: doc.activationCode,
    afwCode: doc.afwCode,
    platform: doc.platform,
    label: doc.label,
    siteOrFleet: doc.siteOrFleet,
    enterpriseName: doc.enterpriseName || undefined,
    policyName: doc.policyName || undefined,
    dpcPackage: doc.dpcPackage,
    dpcComponent: doc.dpcComponent,
    downloadUrl: doc.downloadUrl,
    signatureChecksum: doc.signatureChecksum,
    enrollmentServerUrl: doc.enrollmentServerUrl,
    groupId: doc.groupId,
    wifiSsid: doc.wifiSsid,
    targetSerialOrImei: doc.targetSerialOrImei,
    maxUses: doc.maxUses,
    usedCount: doc.usedCount,
    status: doc.status,
    createdAtIso: doc.createdAtIso,
    expiresAtIso: doc.expiresAtIso,
    createdBy: doc.createdBy,
    signatureHex: doc.signatureHex,
    customPresettings,
    carrierPreset,
    qrPayload,
    appleMobileConfigXml,
    stageNowXml,
    adbDeployCommands,
    deployments: doc.deployments || [],
  };
}

export interface SdkAuditEntry {
  id: string;
  timestampIso: string;
  vendor: 'google_android' | 'gcp' | 'samsung_knox' | 'apple_enterprise';
  module: string;
  action: string;
  status: number;
  ok: boolean;
  durationMs: number;
  target: string;
}

export interface SdkServerStatusResponse {
  ok: boolean;
  serverTimeIso: string;
  environmentConfig: {
    gcpProjectConfigured: boolean;
    gcpServiceAccountConfigured: boolean;
    knoxClientConfigured: boolean;
    knoxTokenConfigured: boolean;
    appleAbmConfigured: boolean;
    appleApnsConfigured: boolean;
  };
  installedSdks: Record<string, string>;
  recentAudits: SdkAuditEntry[];
}

export interface HydratedDeviceContext {
  model: string;
  manufacturer: string;
  serial: string;
  imei: string;
  udid: string;
  csc: string;
  osVersion: string;
}

export async function callSdkGateway<T = any>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: Record<string, unknown>;
    googleBearerToken?: string | null;
  } = {}
): Promise<{ ok: boolean; status: number; durationMs: number; data: T }> {
  const started = performance.now();
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.method !== 'GET') {
    headers['Content-Type'] = 'application/json';
  }
  if (options.googleBearerToken) {
    headers.Authorization = `Bearer ${options.googleBearerToken}`;
  }

  const resp = await fetch(path, {
    method: options.method || 'POST',
    headers,
    body: options.method === 'GET' ? undefined : JSON.stringify(options.body || {}),
  });

  const text = await resp.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }

  return {
    ok: resp.ok && parsed?.ok !== false,
    status: resp.status,
    durationMs: Math.round(performance.now() - started),
    data: parsed as T,
  };
}

export function buildAndroidKotlinDpcSnippet(profile: OEMProfile, ctx: HydratedDeviceContext): string {
  return `// Android Management / Device Policy & Knox / AssetLink Kotlin Client
// Target Profile: ${profile.name} (${ctx.model})
package com.powerstage.sdk.oem

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build

class PowerStageDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val admin = ComponentName(context, PowerStageDeviceAdminReceiver::class.java)

        dpm.setProfileName(admin, "PowerStage Enterprise (${ctx.model})")
        dpm.setProfileEnabled(admin)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            dpm.setPermissionPolicy(admin, DevicePolicyManager.PERMISSION_POLICY_AUTO_GRANT)
        }
    }
}

object OemSdkBridge {
    fun buildHardwareAttestationPayload(serial: String = "${ctx.serial}"): Map<String, String> = mapOf(
        "model" to Build.MODEL,
        "manufacturer" to Build.MANUFACTURER,
        "serial" to serial,
        "sdkInt" to Build.VERSION.SDK_INT.toString(),
        "setupPackage" to "${profile.setupPackage}"
    )
}`;
}

export function buildSamsungKotlinSdkSnippet(profile: OEMProfile, ctx: HydratedDeviceContext): string {
  return `// Samsung Knox Enterprise SDK (KnoxCustomManager + SecurityPolicy + AssetLink)
// Target Galaxy Model: ${ctx.model} | CSC: ${ctx.csc || 'XSA'}
package com.powerstage.sdk.samsung

import android.content.Context
import android.provider.Settings
import com.samsung.android.knox.EnterpriseDeviceManager
import com.samsung.android.knox.custom.KnoxCustomManager

class SamsungKnoxStageController(private val context: Context) {
    fun applyEnterpriseKioskAndStageFlags(): Boolean {
        val kcm = KnoxCustomManager.getInstance() ?: return false
        kcm.setProKioskState(true, "com.powerstage.staging")
        kcm.setStatusBarMode(KnoxCustomManager.STATUS_BAR_SHOW_WITH_NOTIFICATION)

        val edm = EnterpriseDeviceManager.getInstance(context)
        val restrictionPolicy = edm.restrictionPolicy
        restrictionPolicy.allowUsbDebugging(true)

        Settings.Global.putInt(context.contentResolver, "sec_setupwizard_complete", 1)
        Settings.Global.putInt(context.contentResolver, "knox_provisioning_completed", 1)
        return true
    }

    fun emitAssetLinkHeartbeat(imei: String = "${ctx.imei || '350000000000000'}"): String {
        val edm = EnterpriseDeviceManager.getInstance(context)
        val serial = "${ctx.serial}"
        return "ASSETLINK_READY|model=${profile.name}|serial=$serial|imei=$imei|sdk=\${edm.enterpriseSdkVer}"
    }
}`;
}

export function buildAppleSwiftMdmSnippet(ctx: HydratedDeviceContext): string {
  return `// Apple iOS/iPadOS Swift SDK: DeviceCheck Attestation + Declarative MDM Status Reporter
// Target Hardware: ${ctx.model} | UDID: ${ctx.udid || 'Pending USB'}
import Foundation
import DeviceCheck

@available(iOS 14.0, *)
final class PowerStageAppleEnterpriseBridge {
    static let shared = PowerStageAppleEnterpriseBridge()

    func generateAppAttestKey(completion: @escaping (Result<String, Error>) -> Void) {
        let service = DCAppAttestService.shared
        guard service.isSupported else {
            completion(.failure(NSError(domain: "PowerStage", code: 400, userInfo: [NSLocalizedDescriptionKey: "AppAttest unsupported on simulator"])))
            return
        }
        service.generateKey { keyId, error in
            if let error = error {
                completion(.failure(error))
            } else if let keyId = keyId {
                completion(.success(keyId))
            }
        }
    }

    func buildDdmStatusCheckIn(udid: String = "${ctx.udid || '00008130-001C192221D8001E'}") -> [String: Any] {
        return [
            "MessageType": "DeclarativeManagement",
            "UDID": udid,
            "Endpoint": "status",
            "StatusItems": [
                "device.operating-system.version": ProcessInfo.processInfo.operatingSystemVersionString,
                "passcode.is-compliant": true,
                "security.hardware": "SecureEnclave"
            ]
        ]
    }
}`;
}
