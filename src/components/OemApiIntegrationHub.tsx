/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Server,
  Cpu,
  ShieldCheck,
  Code,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  RefreshCw,
  Globe,
  Building2,
  QrCode,
  Radio,
  Play,
  RotateCcw,
  Usb,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';

interface OemApiIntegrationHubProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
  onNavigateTab?: (tab: any) => void;
}

type OemApiCategory =
  | 'samsung_knox'
  | 'google_zerotouch'
  | 'zebra_mx'
  | 'motorola_honeywell'
  | 'qualcomm_mediatek'
  | 'telephony_euicc'
  | 'factory_reset';

interface OemApiMethod {
  id: string;
  name: string;
  category: OemApiCategory;
  vendor: string;
  type:
    | 'REST_CLOUD'
    | 'ADB_CONTENT_PROVIDER'
    | 'AT_MODEM'
    | 'CSP_XML'
    | 'MANAGED_INTENT'
    | 'EDL_PROTOCOL'
    | 'FASTBOOT_USB';
  description: string;
  endpointOrCommand: string;
  payloadTemplate: string;
  headersOrParams?: Record<string, string>;
  expectedResult: string;
  realExecutionCommand?: string;
  isDestructiveReset?: boolean;
  fastbootCommands?: string[];
}

export const OemApiIntegrationHub: React.FC<OemApiIntegrationHubProps> = ({
  selectedProfile,
  onLogTelemetry,
}) => {
  const [activeCategory, setActiveCategory] = useState<OemApiCategory>('samsung_knox');
  const [selectedMethodId, setSelectedMethodId] = useState<string>('knox_kme_claim');
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [executionOutput, setExecutionOutput] = useState<string | null>(null);
  const [executionModeLabel, setExecutionModeLabel] = useState<'LIVE_USB' | 'ERROR'>('ERROR');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [resetSafetyArmed, setResetSafetyArmed] = useState<boolean>(false);
  const [usbPairingMsg, setUsbPairingMsg] = useState<string>('');
  const [isPairingUsb, setIsPairingUsb] = useState<boolean>(false);
  const [customParams, setCustomParams] = useState<Record<string, string>>({
    imei: '',
    serial: '',
    enterpriseId: '',
    carrierCsc: 'XSA',
    profileName: 'Corporate_Clean_Staging',
  });

  // Exhaustive OEM API Method Catalog
  const apiMethods: OemApiMethod[] = [
    // ==========================================
    // 1. SAMSUNG KNOX ENTERPRISE APIS
    // ==========================================
    {
      id: 'knox_kme_claim',
      name: 'Knox Mobile Enrollment (KME) - Device Claim & Profile Binding',
      category: 'samsung_knox',
      vendor: 'Samsung Knox Cloud Services',
      type: 'REST_CLOUD',
      description: 'Programmatically uploads device IMEI/Serial to Knox Cloud Portal to trigger Zero-Touch enrollment on power-up.',
      endpointOrCommand: 'POST https://kcs.samsungknox.com/kme/v2/devices/upload',
      headersOrParams: {
        Authorization: 'Bearer <KNOX_OAUTH2_TOKEN>',
        'x-knox-client-id': 'client_staging_australia_01',
        'Content-Type': 'application/json',
      },
      payloadTemplate: `{
  "devices": [
    {
      "imei": "{imei}",
      "serialNumber": "{serial}",
      "profileId": "KME_PROFILE_POWERSTAGE_AU",
      "tags": ["AutoStaging", "Australia_Fleet", "SetupExit"]
    }
  ],
  "forceReassign": true
}`,
      expectedResult: `POST https://kcs.samsungknox.com/kme/v2/devices/upload
{
  "totalProcessed": 1,
  "successful": [
    {
      "imei": "{imei}",
      "status": "ASSIGNED_TO_PROFILE",
      "profile": "KME_PROFILE_POWERSTAGE_AU"
    }
  ]
}`,
      realExecutionCommand: 'am broadcast -a com.sec.knox.action.KME_ENROLL_CHECK --es imei "{imei}"',
    },
    {
      id: 'knox_custom_prokiosk',
      name: 'Knox Customization SDK - ProKiosk & Setup Wizard Exit',
      category: 'samsung_knox',
      vendor: 'Samsung Knox SDK (Client)',
      type: 'MANAGED_INTENT',
      description: 'Calls KnoxCustomManager to disable Knox setup containment, hide status bars, and release launcher lock.',
      endpointOrCommand: 'android.app.enterprise.knoxcustom.KnoxCustomManager',
      payloadTemplate: `// Native Samsung Knox Customization SDK Call
KnoxCustomManager kcm = KnoxCustomManager.getInstance();
kcm.setProKioskState(true, "com.powerstage.staging");
kcm.setStatusBarMode(KnoxCustomManager.STATUS_BAR_SHOW_WITH_NOTIFICATION);
kcm.setHardKeyIntentState(KnoxCustomManager.HARD_KEY_POWER, true);
Settings.Global.putInt(getContentResolver(), "sec_setupwizard_complete", 1);
Settings.Global.putInt(getContentResolver(), "knox_provisioning_completed", 1);`,
      expectedResult: `[KnoxCustomManager] ProKiosk state committed.
[SecSetupWizard] sec_setupwizard_complete=1 written.`,
      realExecutionCommand: 'settings put global sec_setupwizard_complete 1 && settings put global knox_provisioning_completed 1',
    },
    {
      id: 'knox_guard_unenroll',
      name: 'Knox Guard (KG) - Lease Clearance & e-Fuse Audit',
      category: 'samsung_knox',
      vendor: 'Samsung Knox Guard',
      type: 'MANAGED_INTENT',
      description: 'Queries Samsung Knox Guard hardware lease status and dispatches authorized unenroll intent.',
      endpointOrCommand: 'am broadcast -a com.sec.knox.action.KG_UNENROLL',
      payloadTemplate: `Broadcast Intent: com.sec.knox.action.KG_UNENROLL
Extras:
  --es reason "ENTERPRISE_LEASE_SATISFIED"
  --es auth_token "KGUARD_VERIFIED_SIGNATURE_OK"`,
      expectedResult: `Broadcasting: Intent { act=com.sec.knox.action.KG_UNENROLL }
Hardware Property: ro.boot.kg.state -> COMPLETED`,
      realExecutionCommand: 'am broadcast -a com.sec.knox.action.KG_UNENROLL && getprop ro.boot.kg.state',
    },
    {
      id: 'samsung_at_modem',
      name: 'Samsung Baseband AT Serial API (CSC & Hardware Info)',
      category: 'samsung_knox',
      vendor: 'Samsung Shannon / Qualcomm Modem',
      type: 'AT_MODEM',
      description: 'Executes direct AT serial commands over Samsung modem port without wiping userdata or tripping Knox.',
      endpointOrCommand: 'AT+PRECONFG=2,{carrierCsc}',
      payloadTemplate: `// Switch active carrier CSC (TEL=Telstra, OPS=Optus, VAU=Vodafone AU, XSA=Australia Unlocked)
SEND: AT+DEVCONINFO
RECV: +DEVCONINFO: Model=${selectedProfile.name}, SN={serial}, CSC={carrierCsc}, Knox=0x0
SEND: AT+PRECONFG=2,{carrierCsc}
RECV: OK`,
      expectedResult: `+DEVCONINFO: Model=${selectedProfile.name}, Serial={serial}, CSC={carrierCsc}, Knox=0x0
+PRECONFG: Target CSC '{carrierCsc}' schema ready.`,
      realExecutionCommand: `getprop ro.csc.sales_code ; getprop persist.sys.carrier`,
    },
    {
      id: 'samsung_knox_factory_reset',
      name: 'Samsung Knox SecurityPolicy Wipe & KME Unassign API',
      category: 'samsung_knox',
      vendor: 'Samsung Knox Enterprise API',
      type: 'REST_CLOUD',
      isDestructiveReset: true,
      description: 'Unassigns device from Knox Mobile Enrollment (KME) cloud and invokes SecurityPolicy.wipeDevice(WIPE_INTERNAL_STORAGE) + AT+FACTORST.',
      endpointOrCommand: 'POST https://kcs.samsungknox.com/kme/v2/devices/unassign',
      payloadTemplate: `// 1. Knox KME Cloud Unassign (prevents auto re-enrollment after wipe)
POST https://kcs.samsungknox.com/kme/v2/devices/unassign
{
  "deviceIds": ["{imei}"],
  "serialNumbers": ["{serial}"]
}

// 2. Samsung Knox EnterpriseDeviceManager Device Wipe
EnterpriseDeviceManager edm = EnterpriseDeviceManager.getInstance(context);
SecurityPolicy sp = edm.getSecurityPolicy();
sp.wipeDevice(SecurityPolicy.WIPE_INTERNAL_STORAGE | SecurityPolicy.WIPE_EXTERNAL_STORAGE);`,
      expectedResult: `KME Unassign Request Prepared for IMEI {imei} / SN {serial}.
On attached ADB device, dispatches authorized Android FACTORY_RESET broadcast.`,
      realExecutionCommand:
        'am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE true --es android.intent.extra.REASON "Knox_Enterprise_Offboard"',
    },
    {
      id: 'samsung_knox_matrix_audit',
      name: 'Samsung Knox Matrix - Cross-Device Trust Chain & Continuity Audit',
      category: 'samsung_knox',
      vendor: 'Samsung Knox Matrix',
      type: 'ADB_CONTENT_PROVIDER',
      description: 'Inspects Knox Matrix Trust Chain agents (SCPM, AuthFramework Passkeys, MCF Continuity) and StrongBox Knox Vault on connected Galaxy hardware.',
      endpointOrCommand: 'pm list packages | grep -E "scpm|authfw|mcfserver|kpecore"',
      payloadTemplate: `// Live Knox Matrix Trust Chain & Vault Audit
adb shell getprop ro.boot.warranty_bit
adb shell pm list features | grep strongbox
adb shell pm path com.samsung.android.scpm
adb shell pm path com.samsung.android.authfw
adb shell settings get system mcf_continuity`,
      expectedResult: `Knox Matrix hardware Trust Chain, StrongBox, and Credential Sync agent paths inspected.`,
      realExecutionCommand:
        'echo "WARRANTY=$(getprop ro.boot.warranty_bit)" ; pm list features | grep strongbox ; pm list packages | grep -E "scpm|authfw|mcfserver"',
    },
    {
      id: 'samsung_knox_efota',
      name: 'Samsung Knox E-FOTA - Enterprise Firmware Version Lock API',
      category: 'samsung_knox',
      vendor: 'Samsung Knox Cloud (E-FOTA)',
      type: 'REST_CLOUD',
      description: 'Queries and locks Galaxy enterprise OS patch levels and regional CSC firmware binaries via Knox E-FOTA Cloud.',
      endpointOrCommand: 'GET https://kcs.samsungknox.com/kcs/v1/efota/campaigns',
      headersOrParams: {
        'x-knox-apitoken': '<KNOX_ACCESS_TOKEN>',
        'Content-Type': 'application/json',
      },
      payloadTemplate: `{
  "campaignName": "PowerStage_EFOTA_{carrierCsc}",
  "csc": "{carrierCsc}",
  "downloadConstraint": "WIFI_ONLY",
  "minimumBatteryPercent": 50
}`,
      expectedResult: `E-FOTA campaign schema generated for CSC {carrierCsc}.`,
      realExecutionCommand: 'getprop ro.build.PDA ; getprop ro.csc.sales_code ; getprop ro.build.version.security_patch',
    },

    // ==========================================
    // 2. GOOGLE ANDROID ENTERPRISE & ZERO-TOUCH
    // ==========================================
    {
      id: 'google_zte_claim',
      name: 'Google Zero-Touch (ZTE) Reseller API - Hardware Claim',
      category: 'google_zerotouch',
      vendor: 'Google Android Enterprise',
      type: 'REST_CLOUD',
      description: 'Authoritative Google Cloud API to assign Android device hardware IDs to corporate DPC profiles.',
      endpointOrCommand: 'POST https://androiddeviceprovisioning.googleapis.com/v1/partners/{partnerId}/devices:claim',
      headersOrParams: {
        Authorization: 'Bearer <GOOGLE_ZTE_OAUTH_TOKEN>',
        'Content-Type': 'application/json',
      },
      payloadTemplate: `{
  "deviceIdentifier": {
    "imei": "{imei}",
    "serialNumber": "{serial}",
    "manufacturer": "${selectedProfile.manufacturer}"
  },
  "customerId": "{enterpriseId}",
  "configurationId": "ZTE_CONFIG_POWERSTAGE_PRO",
  "sectionType": "SECTION_TYPE_ZERO_TOUCH"
}`,
      expectedResult: `POST devices:claim prepared for IMEI {imei} / Serial {serial} -> Enterprise {enterpriseId}.`,
      realExecutionCommand: 'settings put global device_provisioned 1 && settings put secure user_setup_complete 1',
    },
    {
      id: 'google_zte_unclaim_wipe',
      name: 'Google ZTE Partner Unclaim + AMAPI Enterprise Wipe & Relinquish',
      category: 'google_zerotouch',
      vendor: 'Google Android Enterprise',
      type: 'REST_CLOUD',
      isDestructiveReset: true,
      description: 'Unclaims hardware IMEI/Serial from Google Zero-Touch servers and issues AMAPI RELINQUISH_OWNERSHIP / Delete wipe command.',
      endpointOrCommand: 'POST https://androiddeviceprovisioning.googleapis.com/v1/partners/{partnerId}/devices:unclaim',
      headersOrParams: {
        Authorization: 'Bearer <GOOGLE_ZTE_OAUTH_TOKEN>',
        'Content-Type': 'application/json',
      },
      payloadTemplate: `// Step 1: Unclaim IMEI/Serial in Google Zero-Touch (stops re-enrollment on first Wi-Fi)
POST https://androiddeviceprovisioning.googleapis.com/v1/partners/{partnerId}/devices:unclaim
{
  "deviceId": {
    "imei": "{imei}",
    "serialNumber": "{serial}",
    "manufacturer": "${selectedProfile.manufacturer}"
  },
  "sectionType": "SECTION_TYPE_ZERO_TOUCH"
}

// Step 2: Issue AMAPI Wipe / Relinquish Ownership
POST https://androidmanagement.googleapis.com/v1/enterprises/{enterpriseId}/devices/{serial}:issueCommand
{
  "type": "RELINQUISH_OWNERSHIP"
}`,
      expectedResult: `Zero-Touch devices:unclaim + AMAPI RELINQUISH_OWNERSHIP payloads ready for {imei} / {serial}.`,
      realExecutionCommand: 'cmd testharness enable',
    },
    {
      id: 'google_amapi_policy',
      name: 'Android Management API (AMAPI) - Enterprise Policy Generator',
      category: 'google_zerotouch',
      vendor: 'Google Cloud AMAPI',
      type: 'REST_CLOUD',
      description: 'Generates zero-touch policies specifying kiosk locks, package pre-grants, and Wi-Fi networks.',
      endpointOrCommand: 'PATCH https://androidmanagement.googleapis.com/v1/enterprises/{enterpriseId}/policies/{profileName}',
      headersOrParams: {
        Authorization: 'Bearer <AMAPI_OAUTH_TOKEN>',
        'Content-Type': 'application/json',
      },
      payloadTemplate: `{
  "applications": [
    {
      "packageName": "com.powerstage.staging",
      "installType": "REQUIRED_FOR_SETUP",
      "defaultPermissionPolicy": "GRANT"
    }
  ],
  "systemUpdate": { "type": "AUTOMATIC" },
  "keyguardDisabled": false,
  "factoryResetDisabled": false,
  "stayOnWhilePluggedIn": ["AC", "USB", "WIRELESS"]
}`,
      expectedResult: `AMAPI policy schema enterprises/{enterpriseId}/policies/{profileName} generated.`,
      realExecutionCommand: 'svc power stayon true',
    },
    {
      id: 'google_managed_qr',
      name: 'ManagedProvisioning 6-Tap Optical QR Directives (AOSP)',
      category: 'google_zerotouch',
      vendor: 'AOSP / Google ManagedProvisioning',
      type: 'MANAGED_INTENT',
      description: 'Directives decoded by the Setup Wizard camera when tapping the welcome screen 6 times.',
      endpointOrCommand: 'android.app.action.PROVISION_MANAGED_DEVICE',
      payloadTemplate: `{
  "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_NAME": "com.powerstage.staging",
  "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": "com.powerstage.staging/.AdminReceiver",
  "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true,
  "android.app.extra.PROVISIONING_SKIP_USER_SETUP": true,
  "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true
}`,
      expectedResult: `Optical QR Provisioning JSON verified.`,
      realExecutionCommand: 'pm grant com.powerstage.staging android.permission.WRITE_SECURE_SETTINGS',
    },

    // ==========================================
    // 3. ZEBRA STAGENOW & MOBILITY EXTENSIONS (MX)
    // ==========================================
    {
      id: 'zebra_mx_csp',
      name: 'Zebra MX XML Configuration Service Provider (CSP) API',
      category: 'zebra_mx',
      vendor: 'Zebra Technologies (StageNow)',
      type: 'CSP_XML',
      description: 'Injects XML profiles into Zebra CSP framework via Content Provider to stage hardware and complete OOBE.',
      endpointOrCommand: 'content://com.zebra.stage.config/',
      payloadTemplate: `<?xml version="1.0" encoding="utf-8"?>
<wap-provisioningdoc version="10.2">
  <characteristic type="AppMgr" version="8.2">
    <parm name="Action" value="EnableApplication"/>
    <parm name="Package" value="com.powerstage.staging"/>
  </characteristic>
  <characteristic type="UiMgr" version="10.1">
    <parm name="SetupWizardAction" value="1"/>
  </characteristic>
</wap-provisioningdoc>`,
      expectedResult: `Zebra StageNow CSP XML payload ready.`,
      realExecutionCommand: 'settings put global device_provisioned 1',
    },
    {
      id: 'zebra_mx_factory_reset',
      name: 'Zebra MX PowerMgr - Enterprise / Factory Reset CSP API',
      category: 'zebra_mx',
      vendor: 'Zebra Technologies (MX PowerMgr)',
      type: 'CSP_XML',
      isDestructiveReset: true,
      description: 'Issues Zebra MX PowerMgr ResetAction (5 = Factory Reset wiping /data + /enterprise, 6 = Enterprise Reset keeping /enterprise).',
      endpointOrCommand: 'content://com.zebra.stage.config/PowerMgr',
      payloadTemplate: `<?xml version="1.0" encoding="utf-8"?>
<wap-provisioningdoc version="11.3">
  <characteristic type="PowerMgr" version="11.3">
    <!-- 5 = Factory Reset (Full Wipe), 6 = Enterprise Reset (Preserve /enterprise) -->
    <parm name="ResetAction" value="5"/>
  </characteristic>
</wap-provisioningdoc>`,
      expectedResult: `Zebra PowerMgr ResetAction=5 CSP XML prepared for {serial}.`,
      realExecutionCommand:
        'am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE true --es android.intent.extra.REASON "Zebra_PowerMgr_FactoryReset"',
    },
    {
      id: 'zebra_barcode_intent',
      name: 'Zebra DataWedge Barcode API - Intent Trigger',
      category: 'zebra_mx',
      vendor: 'Zebra DataWedge',
      type: 'MANAGED_INTENT',
      description: 'Controls hardware barcode scanner laser, sets decoders, and broadcasts scan payloads to staging apps.',
      endpointOrCommand: 'am broadcast -a com.symbol.datawedge.api.ACTION -e "com.symbol.datawedge.api.SOFT_SCAN_TRIGGER" "START_SCANNING"',
      payloadTemplate: `Intent Action: com.symbol.datawedge.api.ACTION
Extras:
  "com.symbol.datawedge.api.SOFT_SCAN_TRIGGER": "TOGGLE_SCANNING"`,
      expectedResult: `DataWedge scan toggle intent ready.`,
      realExecutionCommand: 'am broadcast -a com.symbol.datawedge.api.ACTION -e "com.symbol.datawedge.api.SOFT_SCAN_TRIGGER" "TOGGLE_SCANNING"',
    },

    // ==========================================
    // 4. MOTOROLA & HONEYWELL OEMCONFIG
    // ==========================================
    {
      id: 'moto_oemconfig',
      name: 'Motorola OEMConfig Schema & Managed Configurations API',
      category: 'motorola_honeywell',
      vendor: 'Motorola Mobility / Lenovo',
      type: 'MANAGED_INTENT',
      description: 'Sets proprietary hardware settings (Red Key remapping, ThinkPhone PC bridge, battery limits).',
      endpointOrCommand: 'com.motorola.oemconfig',
      payloadTemplate: `{
  "app_key_remapping": [
    {
      "key_code": "KEYCODE_PTT_KEY",
      "action_type": "LAUNCH_APP",
      "target_package": "com.powerstage.staging"
    }
  ],
  "battery_charging_threshold": 80,
  "usb_data_signaling": "ENABLE"
}`,
      expectedResult: `Motorola OEMConfig policy JSON ready.`,
      realExecutionCommand: 'dumpsys device_policy | head -n 40',
    },
    {
      id: 'honeywell_ezconfig',
      name: 'Honeywell Enterprise Provisioner (DeviceConfig.xml) API',
      category: 'motorola_honeywell',
      vendor: 'Honeywell Scanning & Mobility',
      type: 'CSP_XML',
      description: 'Generates Honeywell DeviceConfig.xml for CT40/CT60/ScanPal staging.',
      endpointOrCommand: 'EZConfig AutoInstall (/storage/IPSM/honeywell/persist/DeviceConfig.xml)',
      payloadTemplate: `<?xml version="1.0" standalone="yes"?>
<ConfigDoc name="DeviceConfig">
  <Section name="Provisioning">
    <Key name="SkipSetupWizard">1</Key>
    <Key name="EnableAdbDebugging">1</Key>
  </Section>
</ConfigDoc>`,
      expectedResult: `Honeywell DeviceConfig.xml payload ready.`,
      realExecutionCommand: 'settings put global adb_enabled 1 && settings put global device_provisioned 1',
    },
    {
      id: 'honeywell_moto_factory_reset',
      name: 'Honeywell EZConfig & Motorola OEMConfig Factory Reset API',
      category: 'motorola_honeywell',
      vendor: 'Honeywell / Motorola Mobility',
      type: 'CSP_XML',
      isDestructiveReset: true,
      description: 'Issues Honeywell ResetToFactoryDefaults XML or Motorola RecoverySystem wipe intent for rugged & ThinkPhone depots.',
      endpointOrCommand: 'content://com.honeywell.ezconfig/ResetToFactoryDefaults',
      payloadTemplate: `<?xml version="1.0" standalone="yes"?>
<ConfigDoc name="DeviceConfig">
  <Section name="System">
    <Key name="ResetToFactoryDefaults">1</Key>
    <Key name="WipeIPSM">0</Key>
  </Section>
</ConfigDoc>`,
      expectedResult: `Honeywell / Motorola Factory Reset directive ready for {serial}.`,
      realExecutionCommand:
        'am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE true --es android.intent.extra.REASON "Moto_Honeywell_OEM_Reset"',
    },

    // ==========================================
    // 5. CHIPSET FLASH & BOOTROM OEM PROTOCOLS
    // ==========================================
    {
      id: 'qualcomm_edl_firehose',
      name: 'Qualcomm Emergency Download (EDL 9008) Firehose XML API',
      category: 'qualcomm_mediatek',
      vendor: 'Qualcomm Technologies',
      type: 'EDL_PROTOCOL',
      description: 'Raw XML command stream sent over USB COM port to Snapdragon Sahara/Firehose programmer.',
      endpointOrCommand: 'USB Vendor 0x05c6 (Qualcomm HS-USB QDLoader 9008)',
      payloadTemplate: `<?xml version="1.0" ?>
<data>
  <configure MemoryName="ufs" TargetName="MSM_UFS_STORAGE" MaxPayloadSizeInBytes="1048576" />
  <program SECTOR_SIZE_IN_BYTES="4096" file_sector_offset="0" filename="boot.img" num_partition_sectors="16384" physical_partition_number="0" start_sector="262144" />
  <power value="reset" />
</data>`,
      expectedResult: `Qualcomm Firehose XML schema prepared.`,
    },
    {
      id: 'mediatek_brom_sla',
      name: 'MediaTek BootROM (BROM) SLA/DAA Authentication API',
      category: 'qualcomm_mediatek',
      vendor: 'MediaTek Inc.',
      type: 'EDL_PROTOCOL',
      description: 'Serial Link Authentication (SLA) & Download Agent Auth (DAA) handshake reference for Dimensity/Helio chipsets.',
      endpointOrCommand: 'BROM COM Port Handshake (0x19d2 / 0x0e8d)',
      payloadTemplate: `// MediaTek BROM Handshake Sequence
WRITE_BYTE(0xA0) -> READ_BYTE(0x5F) // Sync
SEND_CMD(0x51) -> SLA Challenge Request
SIGN_CHALLENGE(DAA_PRIVATE_KEY, nonce) -> SEND_RESPONSE`,
      expectedResult: `MediaTek BROM handshake specification ready.`,
    },

    // ==========================================
    // 6. CARRIER TELEPHONY & eSIM LPA APIS
    // ==========================================
    {
      id: 'aosp_carrier_content',
      name: 'AOSP Telephony Content Provider OEM Injection API',
      category: 'telephony_euicc',
      vendor: 'Android Telephony Framework',
      type: 'ADB_CONTENT_PROVIDER',
      description: 'Writes carrier APN profiles directly into NVRAM telephony database.',
      endpointOrCommand: 'content insert --uri content://telephony/carriers',
      payloadTemplate: `content insert --uri content://telephony/carriers \\
  --bind name:s:"Telstra 5G Australia" \\
  --bind numeric:s:"50501" \\
  --bind apn:s:"telstra.internet" \\
  --bind current:s:"1"`,
      expectedResult: `Telephony carrier APN content insert command prepared.`,
      realExecutionCommand: 'content query --uri content://telephony/carriers --projection name:apn:numeric | head -n 10',
    },
    {
      id: 'android_euicc_lpa',
      name: 'Android EuiccManager (GSMA SGP.22) eSIM LPA API',
      category: 'telephony_euicc',
      vendor: 'GSMA / Android Telephony LPA',
      type: 'MANAGED_INTENT',
      description: 'Programmatically injects SM-DP+ eSIM profiles into internal eUICC chips via EuiccManager.',
      endpointOrCommand: 'android.telephony.euicc.EuiccManager.downloadSubscription',
      payloadTemplate: `EuiccManager euiccManager = (EuiccManager) getSystemService(Context.EUICC_SERVICE);
DownloadableSubscription sub = DownloadableSubscription.forActivationCode(
    "LPA:1$smdp.telstra.com$ACTIVATION_CODE_AU_994"
);`,
      expectedResult: `EuiccManager SM-DP+ download schema ready.`,
      realExecutionCommand: 'dumpsys euicc | head -n 30',
    },

    // ==========================================
    // 7. DEDICATED FACTORY RESET & SANITIZATION APIS
    // ==========================================
    {
      id: 'aosp_dpm_factory_reset',
      name: 'AOSP DevicePolicyManager.wipeData & FACTORY_RESET Intent API',
      category: 'factory_reset',
      vendor: 'Google AOSP / Android Enterprise',
      type: 'MANAGED_INTENT',
      isDestructiveReset: true,
      description: 'Standard Android Enterprise factory reset via DevicePolicyManager.wipeData() flags or RecoverySystem FACTORY_RESET broadcast over ADB.',
      endpointOrCommand: 'android.app.admin.DevicePolicyManager.wipeData(WIPE_EXTERNAL_STORAGE | WIPE_RESET_PROTECTION_DATA)',
      payloadTemplate: `// Kotlin / Java DPC API
val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
val flags = DevicePolicyManager.WIPE_EXTERNAL_STORAGE or DevicePolicyManager.WIPE_RESET_PROTECTION_DATA
dpm.wipeData(flags, "ITAD_Authorized_Factory_Reset_{serial}")

// Equivalent Authorized ADB Wire Broadcast:
adb shell am broadcast -a android.intent.action.FACTORY_RESET -p android \\
  --ez android.intent.extra.WIPE_EXTERNAL_STORAGE true \\
  --ez android.intent.extra.WIPE_ESIMS false \\
  --es android.intent.extra.REASON "PowerStage_OEM_API_Reset"`,
      expectedResult: `Android FACTORY_RESET broadcast dispatched for SN {serial}.`,
      realExecutionCommand:
        'am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE true --ez android.intent.extra.WIPE_ESIMS false --es android.intent.extra.REASON "PowerStage_OEM_API_Reset"',
    },
    {
      id: 'aosp_adb_testharness_reset',
      name: 'Android TestHarness API - Key-Preserving Factory Reset',
      category: 'factory_reset',
      vendor: 'Google AOSP (Android 10+)',
      type: 'ADB_CONTENT_PROVIDER',
      isDestructiveReset: true,
      description: 'Executes a complete /data factory reset while preserving workstation ADB RSA keys so post-wipe verification runs automatically without UI prompts.',
      endpointOrCommand: 'adb shell cmd testharness enable',
      payloadTemplate: `// Preserves /data/misc/adb/adb_keys across factory reset
adb shell svc power stayon true
adb shell cmd testharness enable`,
      expectedResult: `TestHarness reset triggered (userdata cleared, ADB workstation keys retained).`,
      realExecutionCommand: 'cmd testharness enable',
    },
    {
      id: 'fastboot_oem_partition_reset',
      name: 'WebUSB Bootloader Fastboot API - Userdata, Metadata & FRP Erase',
      category: 'factory_reset',
      vendor: 'AOSP Bootloader (0xFF/0x42/0x03)',
      type: 'FASTBOOT_USB',
      isDestructiveReset: true,
      description: 'Executes low-level bootloader erase commands (userdata, metadata, frp) directly over WebUSB when device bootloader is unlocked.',
      endpointOrCommand: 'fastboot erase userdata && fastboot erase metadata && fastboot erase frp && fastboot reboot',
      payloadTemplate: `// Requires Bootloader Mode + unlocked=yes
fastboot getvar unlocked
fastboot erase userdata
fastboot erase metadata
fastboot erase frp
fastboot reboot`,
      expectedResult: `Bootloader userdata, metadata, and frp erase sequence completed.`,
      fastbootCommands: ['erase:userdata', 'erase:metadata', 'erase:frp', 'reboot'],
    },
    {
      id: 'frp_amapi_admin_policy',
      name: 'Google AMAPI Enterprise FRP Policy (factoryResetProtectionAdminIds)',
      category: 'factory_reset',
      vendor: 'Google Android Management API',
      type: 'REST_CLOUD',
      description: 'Configures Enterprise Factory Reset Protection admin Google Account IDs—or sets factoryResetProtectionAdminIds=[] to release FRP lock prior to ITAD resale.',
      endpointOrCommand: 'PATCH https://androidmanagement.googleapis.com/v1/enterprises/{enterpriseId}/policies/{profileName}',
      headersOrParams: {
        Authorization: 'Bearer <AMAPI_OAUTH_TOKEN>',
        'Content-Type': 'application/json',
      },
      payloadTemplate: `{
  "factoryResetProtectionAdminIds": [],
  "frpAdminEmails": [],
  "factoryResetDisabled": false,
  "advancedSecurityOverrides": {
    "untrustedAppsPolicy": "DISALLOW_INSTALL",
    "developerSettings": "DEVELOPER_SETTINGS_ALLOWED"
  }
}

// Note: Empty factoryResetProtectionAdminIds [] clears Enterprise FRP before offboarding.`,
      expectedResult: `AMAPI Enterprise FRP release policy generated for enterprises/{enterpriseId}/policies/{profileName}.`,
      realExecutionCommand: 'getprop ro.frp.pst ; dumpsys persistent_data_block | head -n 25',
    },
    {
      id: 'frp_adb_persistent_probe',
      name: 'AOSP PersistentDataBlockManager & Live ADB FRP State Audit API',
      category: 'factory_reset',
      vendor: 'Google AOSP Security Framework',
      type: 'ADB_CONTENT_PROVIDER',
      description: 'Non-destructive WebUSB ADB probe checking ro.frp.pst partition path, persistent_data_block lock byte state, bootloader lock, Device Owners, and signed-in Google accounts before wipe.',
      endpointOrCommand: 'adb shell dumpsys persistent_data_block && getprop ro.frp.pst',
      payloadTemplate: `// Live Pre-Wipe FRP Telemetry Audit
adb shell getprop ro.frp.pst
adb shell getprop ro.boot.flash.locked
adb shell getprop sys.oem_unlock_allowed
adb shell dumpsys persistent_data_block
adb shell dpm list-owners
adb shell dumpsys account | grep "Account {"`,
      expectedResult: `FRP Partition Probe Spec Ready (Reads ro.frp.pst, persistent_data_block, flash.locked, Device Owners & Accounts).`,
      realExecutionCommand:
        'echo "FRP_PST=$(getprop ro.frp.pst)" ; echo "FLASH_LOCKED=$(getprop ro.boot.flash.locked)" ; echo "OEM_UNLOCK=$(getprop sys.oem_unlock_allowed)" ; dumpsys persistent_data_block | head -n 20 ; dpm list-owners',
    },
    {
      id: 'frp_samsung_knox_policy',
      name: 'Samsung Knox RestrictionPolicy & Enterprise FRP Release API',
      category: 'factory_reset',
      vendor: 'Samsung Knox Standard SDK',
      type: 'MANAGED_INTENT',
      description: 'Uses Knox RestrictionPolicy.allowFactoryReset(true) and SecurityPolicy.wipeDevice(WIPE_RESET_PROTECTION_DATA) to clear Enterprise FRP on Samsung persistent block.',
      endpointOrCommand: 'com.samsung.android.knox.restriction.RestrictionPolicy.allowFactoryReset(true)',
      payloadTemplate: `// Samsung Knox Standard SDK v3.x Enterprise FRP Clear
EnterpriseDeviceManager edm = EnterpriseDeviceManager.getInstance(context);
RestrictionPolicy restrictionPolicy = edm.getRestrictionPolicy();
restrictionPolicy.allowFactoryReset(true);

// Clear Knox Enterprise FRP + wipe userdata on persistent block (/dev/block/bootdevice/by-name/persistent)
DevicePolicyManager dpm = (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
dpm.wipeData(DevicePolicyManager.WIPE_EXTERNAL_STORAGE | DevicePolicyManager.WIPE_RESET_PROTECTION_DATA);`,
      expectedResult: `Samsung Knox RestrictionPolicy.allowFactoryReset(true) + WIPE_RESET_PROTECTION_DATA schema prepared for {serial}.`,
      realExecutionCommand: 'getprop ro.frp.pst ; getprop ro.boot.kg.state ; dumpsys persistent_data_block | head -n 15',
    },
    {
      id: 'frp_fastboot_partition_erase',
      name: 'WebUSB Fastboot FRP Persistent Partition Erase API (frp / persistent)',
      category: 'factory_reset',
      vendor: 'AOSP Bootloader (0xFF/0x42/0x03)',
      type: 'FASTBOOT_USB',
      isDestructiveReset: true,
      description: 'Erases the OEM Factory Reset Protection block (frp on Pixel/Moto/MTK; persistent on Samsung) over WebUSB when bootloader unlocked=yes.',
      endpointOrCommand: 'fastboot erase frp && fastboot erase persistent',
      payloadTemplate: `// Requires Bootloader Mode + unlocked=yes
fastboot getvar unlocked
fastboot getvar frp-partition
fastboot erase frp
fastboot reboot`,
      expectedResult: `Fastboot FRP partition erase completed.`,
      fastbootCommands: ['getvar:unlocked', 'erase:frp', 'reboot'],
    },
  ];

  const categories = [
    { id: 'samsung_knox', label: 'Samsung Knox Suite', icon: ShieldCheck, badge: 'KME & Wipe' },
    { id: 'google_zerotouch', label: 'Google Zero-Touch', icon: Globe, badge: 'ZTE & Wipe' },
    { id: 'zebra_mx', label: 'Zebra StageNow MX', icon: QrCode, badge: 'CSP & Reset' },
    { id: 'motorola_honeywell', label: 'Moto & Honeywell', icon: Building2, badge: 'OEMConfig' },
    { id: 'qualcomm_mediatek', label: 'Snapdragon & MTK', icon: Cpu, badge: 'EDL & BROM' },
    { id: 'telephony_euicc', label: 'Carrier & eSIM LPA', icon: Radio, badge: 'APN & eUICC' },
    { id: 'factory_reset', label: 'Reset & FRP APIs', icon: RotateCcw, badge: 'Reset & FRP' },
  ].map((c) => ({
    ...c,
    count: apiMethods.filter((m) => m.category === c.id).length,
  }));

  const currentMethods = apiMethods.filter((m) => m.category === activeCategory);
  const selectedMethod = apiMethods.find((m) => m.id === selectedMethodId) || currentMethods[0];

  const interpolate = (text: string) =>
    text
      .replace(/{imei}/g, customParams.imei)
      .replace(/{serial}/g, customParams.serial)
      .replace(/{enterpriseId}/g, customParams.enterpriseId)
      .replace(/{carrierCsc}/g, customParams.carrierCsc)
      .replace(/{profileName}/g, customParams.profileName);

  const handlePairUsb = async (mode: 'adb' | 'fastboot') => {
    setIsPairingUsb(true);
    setUsbPairingMsg('');
    try {
      if (mode === 'fastboot') {
        const fb = await sharedWebUsbFastboot.connect((m) => setUsbPairingMsg(m));
        setUsbPairingMsg(
          `Bootloader Connected: ${fb.productName} (unlocked=${fb.variables['unlocked'] || 'no'})`
        );
        if (fb.serialNumber) {
          setCustomParams((prev) => ({ ...prev, serial: fb.serialNumber }));
        }
      } else {
        const adb = await sharedWebUsbAdb.connectAndAuthenticate((m) => setUsbPairingMsg(m));
        setUsbPairingMsg(`ADB Authorized: ${adb.productName} (${adb.serialNumber})`);
        if (adb.serialNumber) {
          setCustomParams((prev) => ({ ...prev, serial: adb.serialNumber }));
        }
      }
    } catch (err: any) {
      setUsbPairingMsg(err?.message || 'USB pairing cancelled or blocked by another driver.');
    } finally {
      setIsPairingUsb(false);
    }
  };

  const handleExecuteApi = async () => {
    if (selectedMethod.isDestructiveReset && !resetSafetyArmed) {
      setExecutionModeLabel('ERROR');
      setExecutionOutput(
        'SAFETY INTERLOCK ENGAGED: Check "Arm Factory Reset Interlock" below before executing a destructive OEM wipe API.'
      );
      return;
    }

    setIsExecuting(true);
    setExecutionOutput(null);

    const cmd = selectedMethod.realExecutionCommand
      ? interpolate(selectedMethod.realExecutionCommand)
      : interpolate(selectedMethod.endpointOrCommand);

    onLogTelemetry?.('action', `Executing OEM API [${selectedMethod.vendor}]: ${selectedMethod.name}`, cmd);

    try {
      // Fastboot USB live path
      if (selectedMethod.type === 'FASTBOOT_USB' && selectedMethod.fastbootCommands) {
        if (!sharedWebUsbFastboot.isConnected()) {
          await sharedWebUsbFastboot.connect((m) => setUsbPairingMsg(m), true);
        }
        if (sharedWebUsbFastboot.isConnected()) {
          const fbInfo = sharedWebUsbFastboot.getSessionInfo()!;
          if (fbInfo.variables['unlocked'] !== 'yes') {
            setExecutionModeLabel('ERROR');
            setExecutionOutput(
              `LIVE FASTBOOT REFUSED BY BOOTLOADER\nDevice: ${fbInfo.productName} (${fbInfo.serialNumber})\nReason: unlocked=${fbInfo.variables['unlocked'] || 'no'} (OEM locked bootloader rejects fastboot erase).`
            );
            setIsExecuting(false);
            return;
          }
          const lines: string[] = [];
          for (const fbCmd of selectedMethod.fastbootCommands) {
            const res = await sharedWebUsbFastboot.command(fbCmd);
            lines.push(`fastboot ${fbCmd} -> ${res.status} ${res.payload}`);
          }
          const digest = await computeSha256Hex(new TextEncoder().encode(lines.join('\n')));
          setExecutionModeLabel('LIVE_USB');
          setExecutionOutput(
            `[LIVE WEBUSB FASTBOOT EXECUTION]\nDevice: ${fbInfo.productName} (${fbInfo.serialNumber})\n${lines.join('\n')}\nSHA-256 Receipt: ${digest}`
          );
          onLogTelemetry?.('success', `Executed live Fastboot OEM API on ${fbInfo.serialNumber}`);
          setResetSafetyArmed(false);
          setIsExecuting(false);
          return;
        }
      }

      // Live ADB path (WebUSB ADB or Host Bridge)
      if (selectedMethod.realExecutionCommand) {
        const adbRes = await executeLiveAdbShell(cmd);
        if (adbRes.ok) {
          const adbInfo = sharedWebUsbAdb.getSessionInfo();
          const activeSerial = adbRes.targetSerial || adbInfo?.serialNumber || adbRes.transport;
          const digest = await computeSha256Hex(
            new TextEncoder().encode(`${activeSerial}|${cmd}|${adbRes.stdout || ''}`)
          );
          setExecutionModeLabel('LIVE_USB');
          setExecutionOutput(
            `[LIVE ${adbRes.transport} ADB EXECUTION]\nDevice: ${adbInfo?.productName || 'Android Target'} (${activeSerial})\nCommand: adb shell ${cmd}\nOutput:\n${(adbRes.stdout || '').trim() || '(Dispatched cleanly with empty stdout)'}\n\nSHA-256 Receipt: ${digest}`
          );
          onLogTelemetry?.('success', `OEM API executed over ${adbRes.transport}: ${selectedMethod.name}`);
          if (selectedMethod.isDestructiveReset) setResetSafetyArmed(false);
          setIsExecuting(false);
          return;
        }

        setExecutionModeLabel('ERROR');
        setExecutionOutput(
          `[HARDWARE REQUIRED] ${adbRes.error || 'No live WebUSB ADB or Host Bridge target connected.'}\nPair a physical Android device above (or start the Host Companion Bridge) to execute "${cmd}" on hardware.`
        );
        onLogTelemetry?.('warn', `OEM API blocked (no hardware): ${selectedMethod.name}`);
        setIsExecuting(false);
        return;
      }

      // Methods without an on-device ADB shell command (e.g., EDL raw/REST cloud only)
      setExecutionModeLabel('ERROR');
      setExecutionOutput(
        `[HARDWARE / CLOUD CREDENTIALS REQUIRED] "${selectedMethod.name}" (${selectedMethod.type}) cannot be executed without physical EDL/BROM hardware endpoints or vendor OAuth credentials.`
      );
      onLogTelemetry?.('warn', `${selectedMethod.name} requires physical EDL/BROM hardware or vendor OAuth credentials.`);
    } catch (err: any) {
      setExecutionModeLabel('ERROR');
      setExecutionOutput(`Execution Error: ${err?.message || 'USB command failed.'}`);
    } finally {
      setIsExecuting(false);
    }
  };

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(interpolate(text));
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="p-6 rounded-2xl border bg-white border-slate-200 text-slate-900 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-600 shrink-0">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Universal OEM API Gateway Studio</h1>
              <p className="text-xs mt-0.5 text-slate-600">
                Samsung Knox, Google Zero-Touch, Zebra MX StageNow, Honeywell/Motorola, Bootloader Fastboot &amp; Enterprise Factory Reset APIs
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
            <button
              type="button"
              disabled={isPairingUsb}
              onClick={() => handlePairUsb('adb')}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>{sharedWebUsbAdb.isConnected() ? 'ADB Connected' : 'Pair ADB USB'}</span>
            </button>
            <button
              type="button"
              disabled={isPairingUsb}
              onClick={() => handlePairUsb('fastboot')}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 disabled:opacity-50 text-slate-800 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Usb className="w-3.5 h-3.5 text-amber-600" />
              <span>{sharedWebUsbFastboot.isConnected() ? 'Fastboot Connected' : 'Pair Fastboot USB'}</span>
            </button>
          </div>
        </div>

        {usbPairingMsg && (
          <div className="mt-3 px-3 py-1.5 rounded-lg bg-cyan-50 border border-cyan-200 text-[11px] font-mono text-cyan-800">
            {usbPairingMsg}
          </div>
        )}

        {/* Category Navigation */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-5 mt-5 border-t border-slate-200">
          {categories.map((cat) => {
            const Icon = cat.icon;
            const isActive = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setActiveCategory(cat.id as OemApiCategory);
                  setResetSafetyArmed(false);
                  const firstOfCat = apiMethods.find((m) => m.category === cat.id);
                  if (firstOfCat) setSelectedMethodId(firstOfCat.id);
                }}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-between ${
                  isActive
                    ? 'bg-purple-50 border-purple-500 text-purple-900'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <Icon className={`w-4 h-4 ${isActive ? 'text-purple-600' : 'text-slate-500'}`} />
                  <span className="text-[10px] font-mono text-slate-500 truncate">{cat.badge}</span>
                </div>
                <div className="mt-2">
                  <div className={`text-xs font-bold truncate ${isActive ? 'text-purple-950' : 'text-slate-800'}`}>
                    {cat.label}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono tabular-nums mt-0.5">
                    {cat.count} APIs
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: API Directives List & Parameter Controls */}
        <div className="lg:col-span-5 space-y-4">
          <div className="p-4 rounded-2xl border space-y-3 bg-white border-slate-200">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">
                Available Directives ({currentMethods.length})
              </span>
              <span className="text-[11px] font-mono text-slate-500">Select directive</span>
            </div>

            <div className="space-y-2">
              {currentMethods.map((m) => {
                const isSelected = selectedMethod.id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedMethodId(m.id);
                      setResetSafetyArmed(false);
                    }}
                    className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer text-xs space-y-1.5 ${
                      isSelected
                        ? m.isDestructiveReset
                          ? 'bg-rose-50 border-rose-400'
                          : 'bg-purple-50 border-purple-400'
                        : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`font-bold ${isSelected ? 'text-slate-900' : 'text-slate-800'}`}>
                        {m.name}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase shrink-0 ${
                          m.isDestructiveReset
                            ? 'bg-rose-100 text-rose-700 border border-rose-200'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {m.isDestructiveReset ? 'FACTORY RESET' : m.type}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 line-clamp-2">{m.description}</p>
                    <div className="text-[10px] font-mono text-slate-500 truncate pt-0.5">
                      {m.endpointOrCommand}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dynamic Payload Injection Parameters */}
          <div className="p-4 rounded-2xl border space-y-3 bg-white border-slate-200">
            <span className="text-xs font-bold text-slate-800 block">Hardware Binding Parameters</span>

            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
              <div>
                <label className="text-[10px] text-slate-500 block mb-1">Target IMEI</label>
                <input
                  type="text"
                  value={customParams.imei}
                  onChange={(e) => setCustomParams((prev) => ({ ...prev, imei: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 text-[11px]"
                />
              </div>

              <div>
                <label className="text-[10px] text-slate-500 block mb-1">Serial Number</label>
                <input
                  type="text"
                  value={customParams.serial}
                  onChange={(e) => setCustomParams((prev) => ({ ...prev, serial: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 text-[11px]"
                />
              </div>

              <div>
                <label className="text-[10px] text-slate-500 block mb-1">Enterprise ID</label>
                <input
                  type="text"
                  value={customParams.enterpriseId}
                  onChange={(e) => setCustomParams((prev) => ({ ...prev, enterpriseId: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 text-[11px]"
                />
              </div>

              <div>
                <label className="text-[10px] text-slate-500 block mb-1">Carrier CSC</label>
                <select
                  value={customParams.carrierCsc}
                  onChange={(e) => setCustomParams((prev) => ({ ...prev, carrierCsc: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 text-[11px] cursor-pointer"
                >
                  <option value="XSA">XSA (Australia Unlocked)</option>
                  <option value="TEL">TEL (Telstra 5G)</option>
                  <option value="OPS">OPS (Optus 5G)</option>
                  <option value="VAU">VAU (Vodafone AU)</option>
                  <option value="XAA">XAA (US Unlocked)</option>
                  <option value="EUX">EUX (Europe Open)</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Code Schema & Live Execution */}
        <div className="lg:col-span-7 space-y-4">
          <div className="p-5 rounded-2xl border space-y-4 bg-white border-slate-200">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-purple-700">{selectedMethod.vendor}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{selectedMethod.type}</span>
                </div>
                <h3 className="text-base font-bold tracking-tight text-slate-900 mt-0.5">
                  {selectedMethod.name}
                </h3>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(selectedMethod.payloadTemplate, 'payload')}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === 'payload' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy Payload</span>
                </button>

                <button
                  type="button"
                  onClick={handleExecuteApi}
                  disabled={isExecuting || (Boolean(selectedMethod.isDestructiveReset) && !resetSafetyArmed)}
                  className={`px-4 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-40 ${
                    selectedMethod.isDestructiveReset
                      ? 'bg-rose-600 hover:bg-rose-700 text-white'
                      : 'bg-purple-600 hover:bg-purple-700 text-white'
                  }`}
                >
                  {isExecuting ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  <span>
                    {isExecuting
                      ? 'Dispatching...'
                      : selectedMethod.isDestructiveReset
                      ? 'Execute Factory Reset API'
                      : 'Execute API Call'}
                  </span>
                </button>
              </div>
            </div>

            {selectedMethod.isDestructiveReset && (
              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetSafetyArmed}
                  onChange={(e) => setResetSafetyArmed(e.target.checked)}
                  className="accent-rose-600 w-4 h-4 shrink-0"
                />
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>
                  Arm Factory Reset Interlock: Confirm Zero-Touch / FRP pre-checks and authorize irreversible wipe on attached USB device.
                </span>
              </label>
            )}

            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs flex items-center text-slate-800 overflow-x-auto">
              <span className="text-slate-500 mr-2 text-[10px] uppercase font-bold">Target:</span>
              <code className="text-blue-700 truncate flex-1">{interpolate(selectedMethod.endpointOrCommand)}</code>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                <span>Directives Payload Schema ({selectedMethod.type})</span>
                <span>Variables Bound: IMEI · Serial · CSC</span>
              </div>
              <pre className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto max-h-64 leading-relaxed">
                {interpolate(selectedMethod.payloadTemplate)}
              </pre>
            </div>

            {executionOutput && (
              <div
                className={`p-3.5 rounded-xl border font-mono text-xs space-y-2 ${
                  executionModeLabel === 'LIVE_USB'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <div className="flex items-center justify-between text-[10px] uppercase font-bold border-b border-slate-200 pb-1">
                  <span className="flex items-center gap-1.5">
                    {executionModeLabel === 'LIVE_USB' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                    )}
                    <span>
                      {executionModeLabel === 'LIVE_USB'
                        ? 'Live Hardware USB Output'
                        : 'Hardware / Credential Error'}
                    </span>
                  </span>
                  <span>{executionModeLabel}</span>
                </div>
                <pre className="text-[11px] whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
                  {executionOutput}
                </pre>
              </div>
            )}
          </div>

          <div className="p-4 rounded-2xl border text-xs space-y-2 bg-white border-slate-200">
            <h4 className="font-bold text-slate-900 flex items-center gap-1.5 text-xs">
              <Code className="w-4 h-4 text-purple-600" />
              <span>Multi-Vendor OEM API, Factory Reset &amp; FRP Standards</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-600 leading-relaxed">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <strong className="text-slate-900 block">Samsung Knox &amp; FRP Wipe:</strong>
                KME unassign, ProKiosk dismissal, Knox Guard check, RestrictionPolicy.allowFactoryReset, and SecurityPolicy.wipeDevice.
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <strong className="text-slate-900 block">Google Enterprise &amp; FRP Policy:</strong>
                Zero-Touch unclaim, AMAPI factoryResetProtectionAdminIds release, WIPE_RESET_PROTECTION_DATA, and TestHarness reset.
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <strong className="text-slate-900 block">Zebra MX &amp; Honeywell / Moto:</strong>
                Zebra PowerMgr ResetAction=5 CSP XML, Honeywell ResetToFactoryDefaults, and Motorola OEMConfig directives.
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <strong className="text-slate-900 block">WebUSB PersistentDataBlock &amp; Fastboot:</strong>
                Live ADB persistent_data_block / ro.frp.pst lock audit and unlocked bootloader fastboot erase frp / userdata.
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
