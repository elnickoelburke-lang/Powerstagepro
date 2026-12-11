/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Authorized Enterprise MDM Policy & Enrollment Workflow Engine
 *
 * Generates standards-compliant Android Management API (AMAPI) JSON policies,
 * Android 6-Tap Zero-Touch QR provisioning payloads, Apple Supervised
 * .mobileconfig XML property lists, and ordered step-by-step enrollment
 * workflows with real-time readiness validation.
 */

export type MdmPolicyPlatform = 'android_enterprise' | 'apple_supervised';

export type AndroidManagementMode =
  | 'FULLY_MANAGED'
  | 'DEDICATED_KIOSK'
  | 'COPE_WORK_PROFILE';

export type PasswordQualityRule =
  | 'NUMERIC'
  | 'NUMERIC_COMPLEX'
  | 'ALPHABETIC'
  | 'ALPHANUMERIC'
  | 'COMPLEX';

export type AppInstallType =
  | 'FORCE_INSTALLED'
  | 'KIOSK'
  | 'PREINSTALLED'
  | 'AVAILABLE'
  | 'BLOCKED';

export type AppPermissionPolicy = 'GRANT' | 'PROMPT' | 'DENY';

export type AutoUpdateMode =
  | 'AUTO_UPDATE_DEFAULT'
  | 'AUTO_UPDATE_POSTPONED'
  | 'AUTO_UPDATE_HIGH_PRIORITY';

export type WorkflowPhaseId =
  | 'preflight'
  | 'network'
  | 'enrollment'
  | 'policy'
  | 'attestation';

export interface ManagedAppPolicyEntry {
  id: string;
  packageName: string;
  displayName: string;
  installType: AppInstallType;
  defaultPermissionPolicy: AppPermissionPolicy;
  autoUpdateMode: AutoUpdateMode;
}

export interface EnrollmentWorkflowStep {
  id: string;
  phase: WorkflowPhaseId;
  title: string;
  description: string;
  verificationCheck: string;
  targetCommand: string;
  enabled: boolean;
}

export interface MdmPolicyWorkflowConfig {
  id: string;
  presetId: MdmPresetId;
  name: string;
  platform: MdmPolicyPlatform;
  organizationName: string;
  organizationDomain: string;
  policyId: string;
  managementMode: AndroidManagementMode;

  // Android Enrollment Payload
  dpcPackageComponent: string;
  dpcDownloadUrl: string;
  dpcSignatureChecksum: string;
  enrollmentToken: string;
  leaveAllSystemAppsEnabled: boolean;
  skipEncryption: boolean;

  // Passcode & Lockscreen Compliance
  passcodeEnabled: boolean;
  passwordQuality: PasswordQualityRule;
  passwordMinimumLength: number;
  maxFailedPasswordsForWipe: number;

  // Hardware & System Controls
  cameraDisabled: boolean;
  bluetoothDisabled: boolean;
  usbFileTransferDisabled: boolean;
  safeBootDisabled: boolean;
  factoryResetDisabled: boolean;
  screenCaptureDisabled: boolean;
  stayOnPluggedMode: 'BATTERY_PLUGGED_MODE_UNSPECIFIED' | 'AC_USB' | 'NEVER';
  systemUpdateType: 'AUTOMATIC' | 'WINDOWED' | 'POSTPONED';

  // Authorized Enterprise Recovery Accounts (applied while enrolled/managed)
  recoveryAdminEmails: string[];

  // Corporate Wi-Fi Configuration
  wifiEnabled: boolean;
  wifiSsid: string;
  wifiSecurity: 'WPA_PSK' | 'WPA_EAP' | 'OPEN';
  wifiPassword: string;
  wifiHidden: boolean;
  wifiAutoJoin: boolean;

  // Apple Supervised Specific Flags
  applePayloadUuid: string;
  appleAllowAirDrop: boolean;
  appleAllowEraseContentAndSettings: boolean;
  appleForceEncryptedBackup: boolean;
  appleSupervisedEscrowEnabled: boolean;

  // Managed Apps & Ordered Enrollment Steps
  managedApps: ManagedAppPolicyEntry[];
  workflowSteps: EnrollmentWorkflowStep[];
  updatedAtIso: string;
}

export type MdmPresetId =
  | 'corp_fully_managed'
  | 'warehouse_kiosk'
  | 'field_cope'
  | 'apple_supervised_fleet';

export interface PolicyValidationFinding {
  id: string;
  severity: 'error' | 'warning' | 'pass';
  section: 'Identity' | 'Network' | 'Security' | 'Applications' | 'Workflow';
  title: string;
  detail: string;
}

export const WORKFLOW_PHASE_LABELS: Record<WorkflowPhaseId, string> = {
  preflight: '01 · Pre-Flight & Ownership',
  network: '02 · Network & Provisioning',
  enrollment: '03 · DPC / Profile Enrollment',
  policy: '04 · Security & App Policy',
  attestation: '05 · Compliance Attestation',
};

const STORAGE_KEY_DRAFTS = 'powerstage_mdm_policy_studio_drafts_v1';

const GOOGLE_CLOUD_DPC_COMPONENT =
  'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver';
const GOOGLE_CLOUD_DPC_URL =
  'https://play.google.com/managed/downloadManagingApp?identifier=setup';
const GOOGLE_CLOUD_DPC_CHECKSUM =
  'I5YvS0O5hXY46mb01BlRjq4oJJGs2kuUcHvVkAPEXlg';

function deterministicUuid(seed: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const hex = (n: number, len: number) =>
    (n >>> 0).toString(16).padStart(len, '0').toUpperCase();
  const a = hex(h1, 8);
  const b = hex(h2, 4).slice(0, 4);
  const c = `4${hex(h1 ^ h2, 3).slice(0, 3)}`;
  const d = `8${hex(h2 ^ 0xa5a5, 3).slice(0, 3)}`;
  const e = `${hex(h1, 8)}${hex(h2, 4)}`.slice(0, 12);
  return `${a}-${b}-${c}-${d}-${e}`;
}

export const MDM_PRESET_SUMMARIES: Array<{
  id: MdmPresetId;
  label: string;
  platform: MdmPolicyPlatform;
  summary: string;
}> = [
  {
    id: 'corp_fully_managed',
    label: 'Corporate Fully Managed (Android)',
    platform: 'android_enterprise',
    summary:
      'Company-owned handset with enforced passcode, corporate Wi-Fi, managed browser & authenticator, and enterprise recovery admin.',
  },
  {
    id: 'warehouse_kiosk',
    label: 'Dedicated Warehouse Kiosk (Android)',
    platform: 'android_enterprise',
    summary:
      'Single-purpose scanner/terminal locked into a kiosk app with camera/USB transfer restricted and screen kept awake on dock.',
  },
  {
    id: 'field_cope',
    label: 'Field COPE Work Profile (Android)',
    platform: 'android_enterprise',
    summary:
      'Company-owned personally enabled configuration separating managed corporate apps from personal space.',
  },
  {
    id: 'apple_supervised_fleet',
    label: 'Apple Supervised Fleet (.mobileconfig)',
    platform: 'apple_supervised',
    summary:
      'Supervised iPhone/iPad configuration profile bundling Wi-Fi, passcode complexity, restrictions, and MDM recovery escrow.',
  },
];

export function createDefaultConfigFromPreset(
  presetId: MdmPresetId
): MdmPolicyWorkflowConfig {
  const now = new Date().toISOString();

  if (presetId === 'warehouse_kiosk') {
    return {
      id: `cfg_${presetId}`,
      presetId,
      name: 'Warehouse Scanner Kiosk Policy',
      platform: 'android_enterprise',
      organizationName: 'Acme Logistics Depot',
      organizationDomain: 'com.acmelogistics.mdm',
      policyId: 'warehouse_kiosk_v1',
      managementMode: 'DEDICATED_KIOSK',
      dpcPackageComponent: GOOGLE_CLOUD_DPC_COMPONENT,
      dpcDownloadUrl: GOOGLE_CLOUD_DPC_URL,
      dpcSignatureChecksum: GOOGLE_CLOUD_DPC_CHECKSUM,
      enrollmentToken: 'ENROLL-KIOSK-TOKEN-SAMPLE',
      leaveAllSystemAppsEnabled: false,
      skipEncryption: false,
      passcodeEnabled: true,
      passwordQuality: 'NUMERIC_COMPLEX',
      passwordMinimumLength: 6,
      maxFailedPasswordsForWipe: 10,
      cameraDisabled: false,
      bluetoothDisabled: false,
      usbFileTransferDisabled: true,
      safeBootDisabled: true,
      factoryResetDisabled: true,
      screenCaptureDisabled: true,
      stayOnPluggedMode: 'AC_USB',
      systemUpdateType: 'WINDOWED',
      recoveryAdminEmails: ['mdm-recovery@acmelogistics.example'],
      wifiEnabled: true,
      wifiSsid: 'Depot-Scanners-5G',
      wifiSecurity: 'WPA_PSK',
      wifiPassword: 'ChangeMe-Depot-WPA2!',
      wifiHidden: true,
      wifiAutoJoin: true,
      applePayloadUuid: deterministicUuid('warehouse_kiosk'),
      appleAllowAirDrop: false,
      appleAllowEraseContentAndSettings: false,
      appleForceEncryptedBackup: true,
      appleSupervisedEscrowEnabled: true,
      managedApps: [
        {
          id: 'app_kiosk_1',
          packageName: 'com.acmelogistics.scanner',
          displayName: 'Depot Barcode Scanner',
          installType: 'KIOSK',
          defaultPermissionPolicy: 'GRANT',
          autoUpdateMode: 'AUTO_UPDATE_POSTPONED',
        },
        {
          id: 'app_kiosk_2',
          packageName: 'com.android.chrome',
          displayName: 'Managed Chrome',
          installType: 'AVAILABLE',
          defaultPermissionPolicy: 'PROMPT',
          autoUpdateMode: 'AUTO_UPDATE_DEFAULT',
        },
      ],
      workflowSteps: [
        {
          id: 'wk_1',
          phase: 'preflight',
          title: 'Confirm Factory-Clean & Zero-Touch Registration',
          description:
            'Verify IMEI/serial is assigned to the organization Zero-Touch portal and device is factory-reset with no prior personal accounts.',
          verificationCheck: 'Device boots to clean Welcome screen & IMEI matches Zero-Touch manifest',
          targetCommand: 'adb shell getprop ro.serialno',
          enabled: true,
        },
        {
          id: 'wk_2',
          phase: 'network',
          title: 'Provision Hidden Depot Wi-Fi via 6-Tap QR',
          description:
            'Tap Welcome screen 6 times to open the QR scanner and supply Depot-Scanners-5G credentials automatically.',
          verificationCheck: 'WLAN interface obtains DHCP lease and reaches Google CloudDPC endpoint',
          targetCommand: '6-Tap Welcome QR -> PROVISIONING_WIFI_SSID',
          enabled: true,
        },
        {
          id: 'wk_3',
          phase: 'enrollment',
          title: 'Bind Device Owner & Apply Enrollment Token',
          description:
            'CloudDPC verifies package signature checksum, binds Device Owner privileges, and registers device under warehouse_kiosk_v1.',
          verificationCheck: 'dpm list-owners confirms active Device Owner component',
          targetCommand: 'adb shell dumpsys device_policy',
          enabled: true,
        },
        {
          id: 'wk_4',
          phase: 'policy',
          title: 'Deploy Kiosk App & Hardware Restrictions',
          description:
            'Force-install Depot Barcode Scanner with runtime camera/storage permissions granted, lock USB MTP transfer, and pin kiosk LockTask.',
          verificationCheck: 'Scanner launches in LockTask mode with safeBootDisabled=true',
          targetCommand: 'AMAPI policy -> warehouse_kiosk_v1',
          enabled: true,
        },
        {
          id: 'wk_5',
          phase: 'attestation',
          title: 'Verify Enterprise Recovery ID & Sign Audit Receipt',
          description:
            'Confirm authorized recovery admin ID is persisted in policy and archive enrollment checksum for fleet inventory.',
          verificationCheck: 'frpAdminIds synced & device reports compliant in MDM console',
          targetCommand: 'GET /v1/enterprises/{id}/devices/{deviceId}',
          enabled: true,
        },
      ],
      updatedAtIso: now,
    };
  }

  if (presetId === 'field_cope') {
    return {
      id: `cfg_${presetId}`,
      presetId,
      name: 'Field Technician COPE Work Profile',
      platform: 'android_enterprise',
      organizationName: 'Acme Field Services',
      organizationDomain: 'com.acmefield.mdm',
      policyId: 'field_cope_work_v1',
      managementMode: 'COPE_WORK_PROFILE',
      dpcPackageComponent: GOOGLE_CLOUD_DPC_COMPONENT,
      dpcDownloadUrl: GOOGLE_CLOUD_DPC_URL,
      dpcSignatureChecksum: GOOGLE_CLOUD_DPC_CHECKSUM,
      enrollmentToken: 'ENROLL-COPE-TOKEN-SAMPLE',
      leaveAllSystemAppsEnabled: true,
      skipEncryption: false,
      passcodeEnabled: true,
      passwordQuality: 'ALPHANUMERIC',
      passwordMinimumLength: 8,
      maxFailedPasswordsForWipe: 8,
      cameraDisabled: false,
      bluetoothDisabled: false,
      usbFileTransferDisabled: false,
      safeBootDisabled: false,
      factoryResetDisabled: false,
      screenCaptureDisabled: false,
      stayOnPluggedMode: 'NEVER',
      systemUpdateType: 'AUTOMATIC',
      recoveryAdminEmails: ['it-sec@acmefield.example'],
      wifiEnabled: true,
      wifiSsid: 'Acme-Corp-WiFi',
      wifiSecurity: 'WPA_PSK',
      wifiPassword: 'ChangeMe-Corp-WPA2!',
      wifiHidden: false,
      wifiAutoJoin: true,
      applePayloadUuid: deterministicUuid('field_cope'),
      appleAllowAirDrop: true,
      appleAllowEraseContentAndSettings: false,
      appleForceEncryptedBackup: true,
      appleSupervisedEscrowEnabled: true,
      managedApps: [
        {
          id: 'app_cope_1',
          packageName: 'com.azure.authenticator',
          displayName: 'Microsoft Authenticator',
          installType: 'FORCE_INSTALLED',
          defaultPermissionPolicy: 'PROMPT',
          autoUpdateMode: 'AUTO_UPDATE_HIGH_PRIORITY',
        },
        {
          id: 'app_cope_2',
          packageName: 'com.slack',
          displayName: 'Slack Enterprise',
          installType: 'FORCE_INSTALLED',
          defaultPermissionPolicy: 'PROMPT',
          autoUpdateMode: 'AUTO_UPDATE_DEFAULT',
        },
      ],
      workflowSteps: [
        {
          id: 'cp_1',
          phase: 'preflight',
          title: 'Assign COPE Profile in Enterprise Directory',
          description:
            'Link employee corporate identity to the field_cope_work_v1 policy group prior to handing off hardware.',
          verificationCheck: 'User SSO credential active & enrollment token generated',
          targetCommand: 'POST /v1/enterprises/{id}/enrollmentTokens',
          enabled: true,
        },
        {
          id: 'cp_2',
          phase: 'network',
          title: 'Join Corporate Onboarding Wi-Fi',
          description:
            'Connect device via Zero-Touch QR or manual SSID selection to pull the CloudDPC management agent.',
          verificationCheck: 'HTTPS connectivity to play.google.com verified',
          targetCommand: '6-Tap Welcome QR -> PROVISIONING_WIFI_SSID',
          enabled: true,
        },
        {
          id: 'cp_3',
          phase: 'enrollment',
          title: 'Provision Organization-Owned Work Profile',
          description:
            'Create isolated Android Work Profile container while leaving personal apps separated under user control.',
          verificationCheck: 'Work Profile badge visible in launcher & Play Store',
          targetCommand: 'AMAPI COPE provisioning flow',
          enabled: true,
        },
        {
          id: 'cp_4',
          phase: 'policy',
          title: 'Enforce 8-Char Alphanumeric Work Lock & Core Apps',
          description:
            'Apply corporate passcode standard and install Microsoft Authenticator + Slack inside the work container.',
          verificationCheck: 'Work container apps installed with automatic updates active',
          targetCommand: 'AMAPI policy -> field_cope_work_v1',
          enabled: true,
        },
        {
          id: 'cp_5',
          phase: 'attestation',
          title: 'Confirm SSO Sign-In & Compliance Heartbeat',
          description:
            'Have technician complete SSO inside Authenticator and verify device compliance status turns Green.',
          verificationCheck: 'MDM heartbeat received with compliant=true',
          targetCommand: 'GET /v1/enterprises/{id}/devices/{deviceId}',
          enabled: true,
        },
      ],
      updatedAtIso: now,
    };
  }

  if (presetId === 'apple_supervised_fleet') {
    return {
      id: `cfg_${presetId}`,
      presetId,
      name: 'Apple Supervised iOS / iPadOS Profile',
      platform: 'apple_supervised',
      organizationName: 'Acme Enterprise IT',
      organizationDomain: 'com.acme.apple.mdm',
      policyId: 'apple_supervised_baseline_v1',
      managementMode: 'FULLY_MANAGED',
      dpcPackageComponent: '',
      dpcDownloadUrl: '',
      dpcSignatureChecksum: '',
      enrollmentToken: '',
      leaveAllSystemAppsEnabled: true,
      skipEncryption: false,
      passcodeEnabled: true,
      passwordQuality: 'ALPHANUMERIC',
      passwordMinimumLength: 6,
      maxFailedPasswordsForWipe: 10,
      cameraDisabled: false,
      bluetoothDisabled: false,
      usbFileTransferDisabled: false,
      safeBootDisabled: false,
      factoryResetDisabled: false,
      screenCaptureDisabled: false,
      stayOnPluggedMode: 'NEVER',
      systemUpdateType: 'AUTOMATIC',
      recoveryAdminEmails: ['apple-abm@acme.example'],
      wifiEnabled: true,
      wifiSsid: 'Acme-Corp-5G',
      wifiSecurity: 'WPA_PSK',
      wifiPassword: 'ChangeMe-Apple-WPA2!',
      wifiHidden: false,
      wifiAutoJoin: true,
      applePayloadUuid: deterministicUuid('apple_supervised_fleet'),
      appleAllowAirDrop: false,
      appleAllowEraseContentAndSettings: false,
      appleForceEncryptedBackup: true,
      appleSupervisedEscrowEnabled: true,
      managedApps: [
        {
          id: 'app_ios_1',
          packageName: 'com.microsoft.intune.companyportal',
          displayName: 'Intune Company Portal',
          installType: 'FORCE_INSTALLED',
          defaultPermissionPolicy: 'PROMPT',
          autoUpdateMode: 'AUTO_UPDATE_DEFAULT',
        },
      ],
      workflowSteps: [
        {
          id: 'ap_1',
          phase: 'preflight',
          title: 'Verify Apple Business Manager (ABM) Assignment',
          description:
            'Confirm serial number is assigned to your MDM server in Apple Business Manager so Supervision & Escrow apply cleanly.',
          verificationCheck: 'Device listed as Assigned in ABM & paired with MDM push cert',
          targetCommand: 'ABM Automated Device Enrollment Sync',
          enabled: true,
        },
        {
          id: 'ap_2',
          phase: 'network',
          title: 'Attach Pre-Staged Wi-Fi & Trust Host Certificate',
          description:
            'Connect iPhone/iPad via USB or onboarding Wi-Fi so Setup Assistant reaches Automated Device Enrollment servers.',
          verificationCheck: 'usbmuxd pair record accepted & device reaches albert.apple.com',
          targetCommand: 'iOS Staging Hub -> Pair via usbmuxd',
          enabled: true,
        },
        {
          id: 'ap_3',
          phase: 'enrollment',
          title: 'Push Supervised MDM Enrollment & .mobileconfig',
          description:
            'Install the signed .mobileconfig payload establishing MDM server trust and supervised restriction controls.',
          verificationCheck: 'Settings -> General -> VPN & Device Management shows Supervised',
          targetCommand: 'Push .mobileconfig via Apple Configurator / MDM',
          enabled: true,
        },
        {
          id: 'ap_4',
          phase: 'policy',
          title: 'Apply Passcode, Backup Encryption & AirDrop Policy',
          description:
            'Enforce minimum passcode length, encrypted backups, and disable Erase All Content & Settings for end users.',
          verificationCheck: 'Restrictions payload verified on device',
          targetCommand: 'com.apple.mobiledevice.passwordpolicy + applicationaccess',
          enabled: true,
        },
        {
          id: 'ap_5',
          phase: 'attestation',
          title: 'Escrow Supervised Activation Lock Code in MDM',
          description:
            'Confirm MDM server stored the authorized Activation Lock escrow token for legitimate IT recovery upon turnover.',
          verificationCheck: 'Escrow token archived in MDM inventory record',
          targetCommand: 'MDM Escrow Verification',
          enabled: true,
        },
      ],
      updatedAtIso: now,
    };
  }

  // Default: corp_fully_managed
  return {
    id: `cfg_${presetId}`,
    presetId: 'corp_fully_managed',
    name: 'Corporate Fully Managed Baseline',
    platform: 'android_enterprise',
    organizationName: 'Acme Enterprise IT',
    organizationDomain: 'com.acme.enterprise.mdm',
    policyId: 'corp_fully_managed_v1',
    managementMode: 'FULLY_MANAGED',
    dpcPackageComponent: GOOGLE_CLOUD_DPC_COMPONENT,
    dpcDownloadUrl: GOOGLE_CLOUD_DPC_URL,
    dpcSignatureChecksum: GOOGLE_CLOUD_DPC_CHECKSUM,
    enrollmentToken: 'ENROLL-CORP-MANAGED-SAMPLE',
    leaveAllSystemAppsEnabled: true,
    skipEncryption: false,
    passcodeEnabled: true,
    passwordQuality: 'ALPHANUMERIC',
    passwordMinimumLength: 8,
    maxFailedPasswordsForWipe: 10,
    cameraDisabled: false,
    bluetoothDisabled: false,
    usbFileTransferDisabled: true,
    safeBootDisabled: true,
    factoryResetDisabled: false,
    screenCaptureDisabled: false,
    stayOnPluggedMode: 'NEVER',
    systemUpdateType: 'AUTOMATIC',
    recoveryAdminEmails: ['mdm-admins@acme.example'],
    wifiEnabled: true,
    wifiSsid: 'Acme-Corp-5G',
    wifiSecurity: 'WPA_PSK',
    wifiPassword: 'ChangeMe-Corp-WPA2!',
    wifiHidden: false,
    wifiAutoJoin: true,
    applePayloadUuid: deterministicUuid('corp_fully_managed'),
    appleAllowAirDrop: false,
    appleAllowEraseContentAndSettings: false,
    appleForceEncryptedBackup: true,
    appleSupervisedEscrowEnabled: true,
    managedApps: [
      {
        id: 'app_corp_1',
        packageName: 'com.android.chrome',
        displayName: 'Managed Chrome',
        installType: 'FORCE_INSTALLED',
        defaultPermissionPolicy: 'GRANT',
        autoUpdateMode: 'AUTO_UPDATE_DEFAULT',
      },
      {
        id: 'app_corp_2',
        packageName: 'com.azure.authenticator',
        displayName: 'Microsoft Authenticator',
        installType: 'FORCE_INSTALLED',
        defaultPermissionPolicy: 'PROMPT',
        autoUpdateMode: 'AUTO_UPDATE_HIGH_PRIORITY',
      },
    ],
    workflowSteps: [
      {
        id: 'cf_1',
        phase: 'preflight',
        title: 'Verify Device Ownership & Clean Reset Posture',
        description:
          'Confirm device is authorized inventory on a clean Welcome screen with no residual personal Google account.',
        verificationCheck: 'Device boots cleanly to OOBE Welcome & serial matches asset sheet',
        targetCommand: 'adb shell getprop ro.serialno',
        enabled: true,
      },
      {
        id: 'cf_2',
        phase: 'network',
        title: 'Inject Corporate Wi-Fi & CloudDPC Payload via 6-Tap QR',
        description:
          'Scan the generated 6-Tap provisioning QR code on the Welcome screen to join Acme-Corp-5G automatically.',
        verificationCheck: 'Wi-Fi connected & CloudDPC agent download completes',
        targetCommand: '6-Tap Welcome QR -> PROVISIONING_WIFI_SSID',
        enabled: true,
      },
      {
        id: 'cf_3',
        phase: 'enrollment',
        title: 'Enroll Device Owner & Link Policy Profile',
        description:
          'Apply the enrollment token so CloudDPC activates Device Owner and binds corp_fully_managed_v1.',
        verificationCheck: 'Device Owner bound without manual account errors',
        targetCommand: 'adb shell dpm list-owners',
        enabled: true,
      },
      {
        id: 'cf_4',
        phase: 'policy',
        title: 'Apply Passcode Policy, Restrictions & Managed Apps',
        description:
          'Enforce 8-character alphanumeric lockscreen, disable USB file transfer, and install Managed Chrome + Authenticator.',
        verificationCheck: 'All FORCE_INSTALLED apps present & policy compliance reported',
        targetCommand: 'AMAPI policy -> corp_fully_managed_v1',
        enabled: true,
      },
      {
        id: 'cf_5',
        phase: 'attestation',
        title: 'Register Authorized Recovery Admins & Archive Proof',
        description:
          'Sync enterprise frpAdminIds for authorized IT reassignment and save signed enrollment completion record.',
        verificationCheck: 'Compliance state verified & audit bundle exported',
        targetCommand: 'GET /v1/enterprises/{id}/devices/{deviceId}',
        enabled: true,
      },
    ],
    updatedAtIso: now,
  };
}

export function buildAndroidManagementPolicyJson(
  config: MdmPolicyWorkflowConfig
): Record<string, unknown> {
  const applications = config.managedApps.map((app) => ({
    packageName: app.packageName.trim(),
    installType: app.installType,
    defaultPermissionPolicy: app.defaultPermissionPolicy,
    autoUpdateMode: app.autoUpdateMode,
  }));

  const policy: Record<string, unknown> = {
    name: `enterprises/${config.organizationDomain.replace(/[^a-zA-Z0-9_-]/g, '_')}/policies/${config.policyId || 'default_policy'}`,
    applications,
    cameraDisabled: config.cameraDisabled,
    bluetoothDisabled: config.bluetoothDisabled,
    usbFileTransferDisabled: config.usbFileTransferDisabled,
    safeBootDisabled: config.safeBootDisabled,
    factoryResetDisabled: config.factoryResetDisabled,
    screenCaptureDisabled: config.screenCaptureDisabled,
    systemUpdate: {
      type: config.systemUpdateType,
    },
    statusReportingSettings: {
      applicationReportsEnabled: true,
      deviceSettingsEnabled: true,
      softwareInfoEnabled: true,
      memoryInfoEnabled: true,
      networkInfoEnabled: true,
    },
  };

  if (config.passcodeEnabled) {
    const minLen = Math.max(4, Math.min(16, Math.round(config.passwordMinimumLength)));
    const maxWipe = Math.max(3, Math.min(30, Math.round(config.maxFailedPasswordsForWipe)));
    if (config.managementMode === 'COPE_WORK_PROFILE') {
      policy.passwordPolicies = [
        {
          passwordScope: 'SCOPE_PROFILE',
          passwordQuality: config.passwordQuality,
          passwordMinimumLength: minLen,
          maximumFailedPasswordsForWipe: maxWipe,
        },
      ];
    } else {
      policy.passwordRequirements = {
        passwordQuality: config.passwordQuality,
        passwordMinimumLength: minLen,
        maximumFailedPasswordsForWipe: maxWipe,
      };
    }
  }

  if (config.stayOnPluggedMode !== 'NEVER') {
    policy.stayOnPluggedModes =
      config.stayOnPluggedMode === 'AC_USB' ? ['AC', 'USB'] : [];
  }

  if (config.managementMode === 'DEDICATED_KIOSK') {
    policy.kioskCustomLauncherEnabled = true;
    policy.keyguardDisabled = false;
  }

  const cleanAdmins = config.recoveryAdminEmails
    .map((e) => e.trim())
    .filter(Boolean);
  if (cleanAdmins.length > 0) {
    policy.frpAdminIds = cleanAdmins;
  }

  if (config.wifiEnabled && config.wifiSsid.trim()) {
    const wifiPayload: Record<string, unknown> = {
      GUID: `{${deterministicUuid(config.wifiSsid.trim())}}`,
      Name: config.wifiSsid.trim(),
      Type: 'WiFi',
      WiFi: {
        SSID: config.wifiSsid.trim(),
        AutoConnect: config.wifiAutoJoin,
        HiddenSSID: config.wifiHidden,
        Security:
          config.wifiSecurity === 'OPEN'
            ? 'None'
            : config.wifiSecurity === 'WPA_EAP'
              ? 'WPA-EAP'
              : 'WPA-PSK',
        ...(config.wifiSecurity === 'WPA_PSK' && config.wifiPassword
          ? { Passphrase: config.wifiPassword }
          : {}),
      },
    };
    policy.openNetworkConfiguration = {
      NetworkConfigurations: [wifiPayload],
    };
  }

  return policy;
}

export function buildAndroidProvisioningQrPayload(
  config: MdmPolicyWorkflowConfig
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME':
      config.dpcPackageComponent.trim() || GOOGLE_CLOUD_DPC_COMPONENT,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION':
      config.dpcDownloadUrl.trim() || GOOGLE_CLOUD_DPC_URL,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM':
      config.dpcSignatureChecksum.trim() || GOOGLE_CLOUD_DPC_CHECKSUM,
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED':
      config.leaveAllSystemAppsEnabled,
    'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': config.skipEncryption,
  };

  if (config.wifiEnabled && config.wifiSsid.trim()) {
    payload['android.app.extra.PROVISIONING_WIFI_SSID'] = config.wifiSsid.trim();
    payload['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] =
      config.wifiSecurity === 'OPEN'
        ? 'NONE'
        : config.wifiSecurity === 'WPA_EAP'
          ? 'EAP'
          : 'WPA';
    payload['android.app.extra.PROVISIONING_WIFI_HIDDEN'] = config.wifiHidden;
    if (config.wifiSecurity !== 'OPEN' && config.wifiPassword) {
      payload['android.app.extra.PROVISIONING_WIFI_PASSWORD'] =
        config.wifiPassword;
    }
  }

  const adminExtras: Record<string, string> = {};
  if (config.enrollmentToken.trim()) {
    adminExtras['com.google.android.apps.work.clouddpc.EXTRA_ENROLLMENT_TOKEN'] =
      config.enrollmentToken.trim();
  }
  if (config.policyId.trim()) {
    adminExtras['policy_id'] = config.policyId.trim();
  }
  if (Object.keys(adminExtras).length > 0) {
    payload['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'] = adminExtras;
  }

  return payload;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildAppleMobileConfigXml(
  config: MdmPolicyWorkflowConfig
): string {
  const baseId = config.organizationDomain.trim() || 'com.enterprise.mdm';
  const org = config.organizationName.trim() || 'Enterprise IT';
  const rootUuid = config.applePayloadUuid || deterministicUuid(baseId);
  const subPayloads: string[] = [];

  if (config.wifiEnabled && config.wifiSsid.trim()) {
    const wifiUuid = deterministicUuid(`${rootUuid}:wifi`);
    const encType =
      config.wifiSecurity === 'OPEN'
        ? 'None'
        : config.wifiSecurity === 'WPA_EAP'
          ? 'WPA2'
          : 'WPA2';
    subPayloads.push(`    <dict>
      <key>AutoJoin</key>
      <${config.wifiAutoJoin ? 'true' : 'false'}/>
      <key>EncryptionType</key>
      <string>${escapeXml(encType)}</string>
      <key>HIDDEN_NETWORK</key>
      <${config.wifiHidden ? 'true' : 'false'}/>
      <key>PayloadDisplayName</key>
      <string>Corporate Wi-Fi (${escapeXml(config.wifiSsid.trim())})</string>
      <key>PayloadIdentifier</key>
      <string>${escapeXml(baseId)}.wifi</string>
      <key>PayloadType</key>
      <string>com.apple.wifi.managed</string>
      <key>PayloadUUID</key>
      <string>${wifiUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>${
        config.wifiSecurity !== 'OPEN' && config.wifiPassword
          ? `\n      <key>Password</key>\n      <string>${escapeXml(config.wifiPassword)}</string>`
          : ''
      }
      <key>SSID_STR</key>
      <string>${escapeXml(config.wifiSsid.trim())}</string>
    </dict>`);
  }

  if (config.passcodeEnabled) {
    const passUuid = deterministicUuid(`${rootUuid}:passcode`);
    const minLen = Math.max(4, Math.min(16, Math.round(config.passwordMinimumLength)));
    const maxFailed = Math.max(3, Math.min(30, Math.round(config.maxFailedPasswordsForWipe)));
    const requireAlpha =
      config.passwordQuality === 'ALPHANUMERIC' ||
      config.passwordQuality === 'ALPHABETIC' ||
      config.passwordQuality === 'COMPLEX';
    subPayloads.push(`    <dict>
      <key>allowSimple</key>
      <${config.passwordQuality === 'NUMERIC' ? 'true' : 'false'}/>
      <key>forcePIN</key>
      <true/>
      <key>maxFailedAttempts</key>
      <integer>${maxFailed}</integer>
      <key>minLength</key>
      <integer>${minLen}</integer>
      <key>requireAlphanumeric</key>
      <${requireAlpha ? 'true' : 'false'}/>
      <key>PayloadDisplayName</key>
      <string>Corporate Passcode Policy</string>
      <key>PayloadIdentifier</key>
      <string>${escapeXml(baseId)}.passcode</string>
      <key>PayloadType</key>
      <string>com.apple.mobiledevice.passwordpolicy</string>
      <key>PayloadUUID</key>
      <string>${passUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>`);
  }

  const restrictUuid = deterministicUuid(`${rootUuid}:restrictions`);
  subPayloads.push(`    <dict>
      <key>allowAirDrop</key>
      <${config.appleAllowAirDrop ? 'true' : 'false'}/>
      <key>allowCamera</key>
      <${!config.cameraDisabled ? 'true' : 'false'}/>
      <key>allowEraseContentAndSettings</key>
      <${config.appleAllowEraseContentAndSettings ? 'true' : 'false'}/>
      <key>allowScreenShot</key>
      <${!config.screenCaptureDisabled ? 'true' : 'false'}/>
      <key>forceEncryptedBackup</key>
      <${config.appleForceEncryptedBackup ? 'true' : 'false'}/>
      <key>PayloadDisplayName</key>
      <string>Supervised Device Restrictions</string>
      <key>PayloadIdentifier</key>
      <string>${escapeXml(baseId)}.restrictions</string>
      <key>PayloadType</key>
      <string>com.apple.applicationaccess</string>
      <key>PayloadUUID</key>
      <string>${restrictUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>`);

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
${subPayloads.join('\n')}
  </array>
  <key>PayloadDescription</key>
  <string>Authorized Enterprise MDM configuration generated for ${escapeXml(org)} (${escapeXml(config.policyId)}).</string>
  <key>PayloadDisplayName</key>
  <string>${escapeXml(config.name)}</string>
  <key>PayloadIdentifier</key>
  <string>${escapeXml(baseId)}.${escapeXml(config.policyId || 'profile')}</string>
  <key>PayloadOrganization</key>
  <string>${escapeXml(org)}</string>
  <key>PayloadRemovalDisallowed</key>
  <true/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${escapeXml(rootUuid)}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>`;
}

export function validateMdmPolicyWorkflow(
  config: MdmPolicyWorkflowConfig
): PolicyValidationFinding[] {
  const findings: PolicyValidationFinding[] = [];

  // 1. Identity
  if (!config.organizationName.trim()) {
    findings.push({
      id: 'id_org_missing',
      severity: 'error',
      section: 'Identity',
      title: 'Organization name is empty',
      detail: 'Provide the organization name displayed on managed lockscreens and .mobileconfig metadata.',
    });
  } else if (!/^[a-zA-Z0-9.-]+\.[a-zA-Z0-9.-]+$/.test(config.organizationDomain.trim())) {
    findings.push({
      id: 'id_domain_format',
      severity: 'warning',
      section: 'Identity',
      title: 'Organization identifier should follow reverse-DNS format',
      detail: 'Use reverse-DNS notation such as com.company.mdm for policy and Apple PayloadIdentifier stability.',
    });
  } else {
    findings.push({
      id: 'id_ok',
      severity: 'pass',
      section: 'Identity',
      title: 'Enterprise identity & policy identifier verified',
      detail: `${config.organizationName.trim()} (${config.organizationDomain.trim()}) -> ${config.policyId}`,
    });
  }

  // 2. Network
  if (config.wifiEnabled) {
    if (!config.wifiSsid.trim()) {
      findings.push({
        id: 'net_ssid_missing',
        severity: 'error',
        section: 'Network',
        title: 'Wi-Fi payload enabled without an SSID',
        detail: 'Enter a corporate SSID or disable the Wi-Fi configuration payload before exporting.',
      });
    } else if (config.wifiSecurity === 'WPA_PSK' && config.wifiPassword.length < 8) {
      findings.push({
        id: 'net_pass_short',
        severity: 'error',
        section: 'Network',
        title: 'WPA-PSK Wi-Fi passphrase must be at least 8 characters',
        detail: 'Android and Apple provisioning agents reject WPA2/WPA3 passphrases shorter than 8 characters.',
      });
    } else {
      findings.push({
        id: 'net_ok',
        severity: 'pass',
        section: 'Network',
        title: `Corporate Wi-Fi "${config.wifiSsid.trim()}" configured`,
        detail: `${config.wifiSecurity} · Auto-join ${config.wifiAutoJoin ? 'enabled' : 'disabled'}`,
      });
    }
  } else {
    findings.push({
      id: 'net_manual',
      severity: 'warning',
      section: 'Network',
      title: 'Pre-staged Wi-Fi payload disabled',
      detail: 'Technicians will need to join a network manually or via Ethernet during initial enrollment.',
    });
  }

  // 3. Security & Recovery
  if (!config.passcodeEnabled) {
    findings.push({
      id: 'sec_pass_off',
      severity: 'warning',
      section: 'Security',
      title: 'Passcode enforcement disabled',
      detail: 'Most enterprise compliance baselines require at least a 6-character device passcode.',
    });
  } else if (config.passwordMinimumLength < 6) {
    findings.push({
      id: 'sec_pass_weak',
      severity: 'warning',
      section: 'Security',
      title: `Minimum passcode length (${config.passwordMinimumLength}) is below 6`,
      detail: 'Consider raising minimum passcode length to 6 or 8 characters for corporate compliance.',
    });
  } else {
    findings.push({
      id: 'sec_pass_ok',
      severity: 'pass',
      section: 'Security',
      title: `Passcode compliance active (${config.passwordMinimumLength}+ chars)`,
      detail: `${config.passwordQuality} · Wipe threshold ${config.maxFailedPasswordsForWipe} failed attempts`,
    });
  }

  if (config.platform === 'android_enterprise') {
    const cleanAdmins = config.recoveryAdminEmails.filter((e) => e.trim().length > 0);
    if (cleanAdmins.length === 0) {
      findings.push({
        id: 'sec_frp_admin',
        severity: 'warning',
        section: 'Security',
        title: 'No authorized enterprise recovery ID configured (frpAdminIds)',
        detail: 'Add at least one organization Google Workspace account ID so IT can reassign factory-reset devices cleanly.',
      });
    } else {
      findings.push({
        id: 'sec_frp_ok',
        severity: 'pass',
        section: 'Security',
        title: `${cleanAdmins.length} authorized enterprise recovery ID(s) attached`,
        detail: cleanAdmins.join(', '),
      });
    }
  }

  // 4. Applications
  if (config.platform === 'android_enterprise' && config.managementMode === 'DEDICATED_KIOSK') {
    const hasKioskApp = config.managedApps.some(
      (a) => a.installType === 'KIOSK' && a.packageName.trim().length > 0
    );
    if (!hasKioskApp) {
      findings.push({
        id: 'app_kiosk_missing',
        severity: 'error',
        section: 'Applications',
        title: 'Dedicated Kiosk mode requires at least one app set to KIOSK',
        detail: 'Assign installType = KIOSK to your primary line-of-business package in the Apps tab.',
      });
    } else {
      findings.push({
        id: 'app_kiosk_ok',
        severity: 'pass',
        section: 'Applications',
        title: 'Kiosk LockTask target application assigned',
        detail: `${config.managedApps.filter((a) => a.installType === 'KIOSK').map((a) => a.packageName).join(', ')}`,
      });
    }
  } else if (config.managedApps.some((a) => !/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(a.packageName.trim()))) {
    findings.push({
      id: 'app_pkg_invalid',
      severity: 'error',
      section: 'Applications',
      title: 'One or more managed apps have an invalid bundle / package ID',
      detail: 'Use valid reverse-domain package IDs such as com.android.chrome.',
    });
  } else {
    findings.push({
      id: 'app_ok',
      severity: 'pass',
      section: 'Applications',
      title: `${config.managedApps.length} managed application(s) validated`,
      detail: 'All package identifiers and permission policies conform to schema.',
    });
  }

  // 5. Workflow Steps
  const enabledSteps = config.workflowSteps.filter((s) => s.enabled);
  if (enabledSteps.length === 0) {
    findings.push({
      id: 'wf_empty',
      severity: 'error',
      section: 'Workflow',
      title: 'No enrollment workflow steps are enabled',
      detail: 'Enable or add at least one pre-flight, enrollment, and attestation step.',
    });
  } else {
    findings.push({
      id: 'wf_ok',
      severity: 'pass',
      section: 'Workflow',
      title: `${enabledSteps.length} ordered enrollment step(s) ready`,
      detail: `Covers ${new Set(enabledSteps.map((s) => s.phase)).size} lifecycle phase(s)`,
    });
  }

  return findings;
}

export function buildWorkflowRunbookMarkdown(
  config: MdmPolicyWorkflowConfig
): string {
  const findings = validateMdmPolicyWorkflow(config);
  const errors = findings.filter((f) => f.severity === 'error').length;
  const enabledSteps = config.workflowSteps.filter((s) => s.enabled);

  const lines: string[] = [
    `# ${config.name} — Authorized Enrollment Runbook`,
    '',
    `- **Organization**: ${config.organizationName} (${config.organizationDomain})`,
    `- **Platform**: ${config.platform === 'android_enterprise' ? `Android Enterprise (${config.managementMode})` : 'Apple Supervised MDM (.mobileconfig)'}`,
    `- **Policy ID**: \`${config.policyId}\``,
    `- **Readiness Status**: ${errors === 0 ? 'READY FOR DEPLOYMENT' : `${errors} BLOCKING ISSUE(S)`}`,
    '',
    '## Ordered Enrollment Workflow Steps',
    '',
  ];

  enabledSteps.forEach((step, index) => {
    lines.push(
      `### ${index + 1}. ${step.title} (${WORKFLOW_PHASE_LABELS[step.phase]})`
    );
    lines.push(`${step.description}`);
    lines.push(`- **Command / Action**: \`${step.targetCommand}\``);
    lines.push(`- **Verification Check**: ${step.verificationCheck}`);
    lines.push('');
  });

  lines.push('## Managed Applications');
  lines.push('');
  if (config.managedApps.length === 0) {
    lines.push('- None configured');
  } else {
    config.managedApps.forEach((app) => {
      lines.push(
        `- **${app.displayName}** (\`${app.packageName}\`) — ${app.installType}, permissions: ${app.defaultPermissionPolicy}`
      );
    });
  }

  return lines.join('\n');
}

export function loadSavedMdmPolicyDrafts(): MdmPolicyWorkflowConfig[] {
  if (typeof window === 'undefined') {
    return [createDefaultConfigFromPreset('corp_fully_managed')];
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_DRAFTS);
    if (!raw) {
      return [createDefaultConfigFromPreset('corp_fully_managed')];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as MdmPolicyWorkflowConfig[];
    }
  } catch {
    // ignore corrupted local storage
  }
  return [createDefaultConfigFromPreset('corp_fully_managed')];
}

export function saveMdmPolicyDrafts(
  drafts: MdmPolicyWorkflowConfig[]
): MdmPolicyWorkflowConfig[] {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY_DRAFTS, JSON.stringify(drafts));
    } catch {
      // ignore storage quota failures
    }
  }
  return drafts;
}
