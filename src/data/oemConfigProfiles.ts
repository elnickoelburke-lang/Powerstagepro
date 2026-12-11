/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { OEMProfile } from '../types';

export type OemConfigVendorId =
  | 'samsung_ksp'
  | 'zebra_mx'
  | 'honeywell_uem'
  | 'motorola_oemconfig';

export type OemConfigPresetId =
  | 'staging_adb'
  | 'field_diagnostics'
  | 'production_hardened';

export type OemConfigMdmFormat = 'amapi' | 'intune' | 'raw_managed_config';

export interface OemConfigPolicyFlags {
  allowUsbDebugging: boolean;
  allowDeveloperOptions: boolean;
  allowFactoryReset: boolean;
  stayAwakeOnUsb: boolean;
  usbMode: 'adb' | 'mtp' | 'charging_only';
}

export interface OemConfigVendorSpec {
  id: OemConfigVendorId;
  vendorName: string;
  appName: string;
  packageName: string;
  minAndroidVersion: string;
  supportedOems: string[];
  notes: string;
}

export interface OemConfigPresetMeta {
  id: OemConfigPresetId;
  label: string;
  shortLabel: string;
  summary: string;
  riskLevel: 'staging' | 'maintenance' | 'hardened';
  defaults: OemConfigPolicyFlags;
}

export const OEM_CONFIG_VENDORS: OemConfigVendorSpec[] = [
  {
    id: 'samsung_ksp',
    vendorName: 'Samsung',
    appName: 'Knox Service Plugin (KSP)',
    packageName: 'com.samsung.android.knox.kpu',
    minAndroidVersion: 'Android 9+ (Knox 3.2+)',
    supportedOems: ['Samsung Galaxy S / A / XCover / Tab Active'],
    notes:
      'Controls Samsung Knox Device-Wide Policies including remote USB debugging, Developer Mode, USB host storage, and factory reset lockdown without wiping the device.',
  },
  {
    id: 'zebra_mx',
    vendorName: 'Zebra',
    appName: 'Zebra OEMConfig (Powered by MX)',
    packageName: 'com.zebra.oemconfig.release',
    minAndroidVersion: 'Android 10+ (MX 10.0+)',
    supportedOems: ['Zebra TC5x / TC7x / MC9x / ET4x'],
    notes:
      'Executes Zebra Mobility Extensions (MX) DevAdmin & UsbMgr transaction steps to toggle ADB state and USB client modes dynamically via MDM.',
  },
  {
    id: 'honeywell_uem',
    vendorName: 'Honeywell',
    appName: 'Honeywell UEMConnect',
    packageName: 'com.honeywell.tools.oemconfig',
    minAndroidVersion: 'Android 10+',
    supportedOems: ['Honeywell CT47 / CT60 / CN80 / EDA52'],
    notes:
      'Manages Honeywell System Config keys for USB debugging, default USB configuration, stay-awake staging behavior, and developer options.',
  },
  {
    id: 'motorola_oemconfig',
    vendorName: 'Motorola',
    appName: 'Moto OEMConfig',
    packageName: 'com.motorola.oemconfig',
    minAndroidVersion: 'Android 11+',
    supportedOems: ['Motorola Edge / ThinkPhone / Moto G Enterprise'],
    notes:
      'Applies Motorola enterprise system policies for USB debugging enablement, USB default transport, and factory reset / bootloader restrictions.',
  },
];

export const OEM_CONFIG_PRESETS: OemConfigPresetMeta[] = [
  {
    id: 'staging_adb',
    label: 'Staging & ADB Enabled',
    shortLabel: 'Staging / ADB',
    summary:
      'Unblocks Developer Options, enables USB Debugging & Stay Awake on USB for rapid depot staging and provisioning.',
    riskLevel: 'staging',
    defaults: {
      allowUsbDebugging: true,
      allowDeveloperOptions: true,
      allowFactoryReset: true,
      stayAwakeOnUsb: true,
      usbMode: 'adb',
    },
  },
  {
    id: 'field_diagnostics',
    label: 'Field Support Maintenance',
    shortLabel: 'Field Diagnostics',
    summary:
      'Temporarily opens USB Debugging for IT support log collection while keeping factory reset locked down.',
    riskLevel: 'maintenance',
    defaults: {
      allowUsbDebugging: true,
      allowDeveloperOptions: true,
      allowFactoryReset: false,
      stayAwakeOnUsb: false,
      usbMode: 'adb',
    },
  },
  {
    id: 'production_hardened',
    label: 'Production Hardened',
    shortLabel: 'Production Locked',
    summary:
      'Disables USB Debugging & Developer Options, forces charging-only USB, and locks factory reset for deployed fleet devices.',
    riskLevel: 'hardened',
    defaults: {
      allowUsbDebugging: false,
      allowDeveloperOptions: false,
      allowFactoryReset: false,
      stayAwakeOnUsb: false,
      usbMode: 'charging_only',
    },
  },
];

export function resolveOemConfigVendorFromProfile(profile: OEMProfile): OemConfigVendorId {
  const m = `${profile.manufacturer} ${profile.name} ${profile.setupPackage}`.toLowerCase();
  if (m.includes('samsung') || m.includes('knox')) return 'samsung_ksp';
  if (m.includes('zebra') || m.includes('symbol')) return 'zebra_mx';
  if (m.includes('honeywell')) return 'honeywell_uem';
  if (m.includes('motorola') || m.includes('moto')) return 'motorola_oemconfig';
  return 'samsung_ksp';
}

export function buildManagedConfigurationPayload(
  vendorId: OemConfigVendorId,
  presetId: OemConfigPresetId,
  flags: OemConfigPolicyFlags
): Record<string, unknown> {
  const profileLabel = `PowerStage_${vendorId}_${presetId}`;

  switch (vendorId) {
    case 'samsung_ksp':
      return {
        policyVersion: '1.4.0',
        profileName: profileLabel,
        deviceWidePolicies: {
          enableDeviceWidePolicies: true,
          deviceRestrictions: {
            allowUsbDebugging: flags.allowUsbDebugging,
            allowDeveloperMode: flags.allowDeveloperOptions,
            allowFactoryReset: flags.allowFactoryReset,
            allowUsbHostStorage: flags.usbMode !== 'charging_only',
            allowUsbMediaPlayer: flags.usbMode === 'mtp',
            allowStayAwakeWhileCharging: flags.stayAwakeOnUsb,
          },
        },
      };

    case 'zebra_mx':
      return {
        profileName: profileLabel,
        transactionSteps: [
          {
            stepName: 'DevAdmin_AdbControl',
            devAdminConfiguration: {
              adbState: flags.allowUsbDebugging ? 'enable' : 'disable',
              developerOptions: flags.allowDeveloperOptions ? 'enable' : 'disable',
              enterpriseResetAllowed: flags.allowFactoryReset ? 'enable' : 'disable',
            },
          },
          {
            stepName: 'UsbMgr_ClientMode',
            usbConfiguration: {
              usbClientMode:
                flags.usbMode === 'adb'
                  ? 'adb'
                  : flags.usbMode === 'mtp'
                  ? 'mtp'
                  : 'chargingOnly',
              usbAllModulesUsage: flags.usbMode === 'charging_only' ? 'disable' : 'enable',
            },
          },
          {
            stepName: 'DisplayMgr_StayAwake',
            displayConfiguration: {
              stayAwakeOnCharger: flags.stayAwakeOnUsb ? 'enable' : 'disable',
            },
          },
        ],
      };

    case 'honeywell_uem':
      return {
        profileName: profileLabel,
        systemConfig: {
          usbDebugging: flags.allowUsbDebugging,
          developerOptions: flags.allowDeveloperOptions,
          usbDefaultConfiguration:
            flags.usbMode === 'adb'
              ? 'adb'
              : flags.usbMode === 'mtp'
              ? 'mtp'
              : 'none',
          allowFactoryReset: flags.allowFactoryReset,
          stayAwakeWhilePluggedIn: flags.stayAwakeOnUsb,
        },
      };

    case 'motorola_oemconfig':
      return {
        profileName: profileLabel,
        systemSettings: {
          enableUsbDebugging: flags.allowUsbDebugging,
          enableDeveloperOptions: flags.allowDeveloperOptions,
          usbDefaultMode:
            flags.usbMode === 'adb'
              ? 'ADB_DEBUG'
              : flags.usbMode === 'mtp'
              ? 'FILE_TRANSFER'
              : 'CHARGING_ONLY',
          allowFactoryReset: flags.allowFactoryReset,
          stayAwakeWhenCharging: flags.stayAwakeOnUsb,
        },
      };
  }
}

export function buildMdmExportPayload(
  vendorId: OemConfigVendorId,
  presetId: OemConfigPresetId,
  flags: OemConfigPolicyFlags,
  format: OemConfigMdmFormat
): Record<string, unknown> {
  const vendor = OEM_CONFIG_VENDORS.find((v) => v.id === vendorId) ?? OEM_CONFIG_VENDORS[0];
  const managedConfig = buildManagedConfigurationPayload(vendorId, presetId, flags);

  if (format === 'raw_managed_config') {
    return managedConfig;
  }

  if (format === 'amapi') {
    return {
      name: `enterprises/{enterpriseId}/policies/powerstage-${vendorId}-${presetId}`,
      debuggingFeaturesAllowed: flags.allowUsbDebugging,
      factoryResetDisabled: !flags.allowFactoryReset,
      usbFileTransferDisabled: flags.usbMode === 'charging_only',
      stayOnPluggedModes: flags.stayAwakeOnUsb ? ['USB', 'AC'] : [],
      applications: [
        {
          packageName: vendor.packageName,
          installType: 'FORCE_INSTALLED',
          defaultPermissionPolicy: 'GRANT',
          managedConfiguration: managedConfig,
        },
      ],
    };
  }

  // Microsoft Intune Graph API App Configuration Policy shape
  return {
    '@odata.type': '#microsoft.graph.androidManagedStoreAppConfiguration',
    displayName: `PowerStage OEMConfig — ${vendor.appName} (${presetId})`,
    description: `Managed OEMConfig profile switch payload for ${vendor.vendorName} (${presetId}). Pair with Device Restriction AllowUSBDebugging=${flags.allowUsbDebugging}.`,
    packageId: `app:${vendor.packageName}`,
    payloadJson: JSON.stringify(managedConfig),
    companionDeviceRestriction: {
      debuggingFeaturesAllowed: flags.allowUsbDebugging,
      factoryResetBlocked: !flags.allowFactoryReset,
    },
  };
}
