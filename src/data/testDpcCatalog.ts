/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type TestDpcOwnerMode = 'device_owner' | 'profile_owner';
export type TestDpcPermissionPolicy = 'PROMPT' | 'AUTO_GRANT' | 'AUTO_DENY';
export type TestDpcPasswordQuality =
  | 'PASSWORD_QUALITY_UNSPECIFIED'
  | 'PASSWORD_QUALITY_SOMETHING'
  | 'PASSWORD_QUALITY_NUMERIC'
  | 'PASSWORD_QUALITY_NUMERIC_COMPLEX'
  | 'PASSWORD_QUALITY_ALPHABETIC'
  | 'PASSWORD_QUALITY_ALPHANUMERIC'
  | 'PASSWORD_QUALITY_COMPLEX';
export type TestDpcSystemUpdatePolicyType = 'NONE' | 'AUTOMATIC' | 'WINDOWED' | 'POSTPONED';

export interface UserRestrictionDefinition {
  key: string;
  label: string;
  category: 'Hardware & USB' | 'Apps & Install' | 'Accounts & Users' | 'Connectivity & Radios' | 'System & Security';
  description: string;
  deviceOwnerOnly?: boolean;
}

export interface ManagedConfigEntry {
  key: string;
  type: 'STRING' | 'BOOL' | 'INT' | 'STRING_ARRAY';
  value: string;
}

export interface TestDpcPolicyState {
  ownerMode: TestDpcOwnerMode;
  adminComponent: string;
  organizationName: string;
  affiliationIds: string[];
  skipEncryption: boolean;
  leaveAllSystemAppsEnabled: boolean;
  workProfileName: string;
  allowCrossProfileCallerId: boolean;
  allowCrossProfileContacts: boolean;
  transferTargetComponent: string;
  activeRestrictions: string[];
  targetPackage: string;
  hiddenPackages: string[];
  suspendedPackages: string[];
  uninstallBlockedPackages: string[];
  userControlDisabledPackages: string[];
  permissionPolicy: TestDpcPermissionPolicy;
  runtimePermissionTarget: string;
  runtimePermissionName: string;
  runtimePermissionState: 'GRANT' | 'DENY' | 'DEFAULT';
  permittedInputMethods: string[];
  permittedAccessibilityServices: string[];
  lockTaskPackages: string[];
  lockTaskFeatures: string[];
  statusBarDisabled: boolean;
  screenCaptureDisabled: boolean;
  keyguardDisabled: boolean;
  keyguardDisabledFeatures: string[];
  stayOnWhilePluggedIn: boolean;
  passwordQuality: TestDpcPasswordQuality;
  passwordMinLength: number;
  passwordMinLetters: number;
  passwordMinUpperCase: number;
  passwordMinLowerCase: number;
  passwordMinNumeric: number;
  passwordMinSymbols: number;
  passwordHistoryLength: number;
  passwordExpirationDays: number;
  maxFailedPasswordsForWipe: number;
  maxTimeToLockMs: number;
  requireStorageEncryption: boolean;
  wipeExternalStorage: boolean;
  wipeResetProtectionData: boolean;
  wipeSilently: boolean;
  wipeEuicc: boolean;
  systemUpdatePolicy: TestDpcSystemUpdatePolicyType;
  updateWindowStartMinutes: number;
  updateWindowEndMinutes: number;
  autoTimeEnabled: boolean;
  autoTimeZoneEnabled: boolean;
  alwaysOnVpnPackage: string;
  alwaysOnVpnLockdown: boolean;
  networkLoggingEnabled: boolean;
  securityLoggingEnabled: boolean;
  settingNamespace: 'global' | 'secure' | 'system';
  settingKey: string;
  settingValue: string;
  managedConfigPackage: string;
  managedConfigEntries: ManagedConfigEntry[];
  delegatedPackage: string;
  delegatedScopes: string[];
  caCertAlias: string;
  caCertPemSnippet: string;
  keyPairAlias: string;
  keyPairAlgorithm: 'RSA' | 'EC';
  keyPairStrongBox: boolean;
  keyPairAttestationFlags: string[];
}

export const USER_RESTRICTION_CATALOG: UserRestrictionDefinition[] = [
  // Hardware & USB
  { key: 'no_usb_file_transfer', label: 'DISALLOW_USB_FILE_TRANSFER', category: 'Hardware & USB', description: 'Blocks MTP/PTP file transfer over USB.', deviceOwnerOnly: true },
  { key: 'no_physical_media', label: 'DISALLOW_MOUNT_PHYSICAL_MEDIA', category: 'Hardware & USB', description: 'Prevents mounting external SD cards and USB OTG drives.', deviceOwnerOnly: true },
  { key: 'no_camera', label: 'DISALLOW_CAMERA', category: 'Hardware & USB', description: 'Disables all hardware camera sensors across the user/device.' },
  { key: 'no_record_audio', label: 'DISALLOW_RECORD_AUDIO', category: 'Hardware & USB', description: 'Blocks microphone audio recording.' },
  { key: 'no_unmute_microphone', label: 'DISALLOW_UNMUTE_MICROPHONE', category: 'Hardware & USB', description: 'Keeps the device microphone muted globally.' },
  { key: 'no_microphone_toggle', label: 'DISALLOW_MICROPHONE_TOGGLE', category: 'Hardware & USB', description: 'Prevents toggling microphone privacy switch (Android 12+).' },
  { key: 'no_adjust_volume', label: 'DISALLOW_ADJUST_VOLUME', category: 'Hardware & USB', description: 'Locks master media/ring volume adjustment.' },
  { key: 'no_printing', label: 'DISALLOW_PRINTING', category: 'Hardware & USB', description: 'Disables Android print spooler services.' },

  // Apps & Install
  { key: 'no_install_apps', label: 'DISALLOW_INSTALL_APPS', category: 'Apps & Install', description: 'Blocks all user-initiated APK installations.' },
  { key: 'no_install_unknown_sources', label: 'DISALLOW_INSTALL_UNKNOWN_SOURCES', category: 'Apps & Install', description: 'Blocks sideloading APKs from unknown sources.' },
  { key: 'no_install_unknown_sources_globally', label: 'DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY', category: 'Apps & Install', description: 'Blocks unknown sources across all users on the device.', deviceOwnerOnly: true },
  { key: 'no_uninstall_apps', label: 'DISALLOW_UNINSTALL_APPS', category: 'Apps & Install', description: 'Prevents uninstalling any installed application.' },
  { key: 'no_control_apps', label: 'DISALLOW_APPS_CONTROL', category: 'Apps & Install', description: 'Disables App Info force-stop, clear data, and disable controls.' },
  { key: 'ensure_verify_apps', label: 'ENSURE_VERIFY_APPS', category: 'Apps & Install', description: 'Forces Google Play Protect package verification enabled.' },
  { key: 'no_fun', label: 'DISALLOW_FUN', category: 'Apps & Install', description: 'Disables Android version Easter egg mini-games.' },

  // Accounts & Users
  { key: 'no_modify_accounts', label: 'DISALLOW_MODIFY_ACCOUNTS', category: 'Accounts & Users', description: 'Prevents adding or removing Google/Exchange/OEM accounts.' },
  { key: 'no_add_user', label: 'DISALLOW_ADD_USER', category: 'Accounts & Users', description: 'Blocks creating secondary Android users or guest profiles.', deviceOwnerOnly: true },
  { key: 'no_remove_user', label: 'DISALLOW_REMOVE_USER', category: 'Accounts & Users', description: 'Prevents removing existing secondary users.', deviceOwnerOnly: true },
  { key: 'no_user_switch', label: 'DISALLOW_USER_SWITCH', category: 'Accounts & Users', description: 'Locks active user switching in multi-user setups.', deviceOwnerOnly: true },
  { key: 'no_set_user_icon', label: 'DISALLOW_SET_USER_ICON', category: 'Accounts & Users', description: 'Prevents changing the user profile avatar icon.' },
  { key: 'no_autofill', label: 'DISALLOW_AUTOFILL', category: 'Accounts & Users', description: 'Disables Android Autofill password/form frameworks.' },
  { key: 'no_content_capture', label: 'DISALLOW_CONTENT_CAPTURE', category: 'Accounts & Users', description: 'Disables system content capture / Smart Reply indexing.' },
  { key: 'no_content_suggestions', label: 'DISALLOW_CONTENT_SUGGESTIONS', category: 'Accounts & Users', description: 'Disables launcher/recents app content suggestions.' },

  // Connectivity & Radios
  { key: 'no_config_wifi', label: 'DISALLOW_CONFIG_WIFI', category: 'Connectivity & Radios', description: 'Prevents editing or forgetting Wi-Fi networks.' },
  { key: 'no_change_wifi_state', label: 'DISALLOW_CHANGE_WIFI_STATE', category: 'Connectivity & Radios', description: 'Prevents turning Wi-Fi radio on or off.', deviceOwnerOnly: true },
  { key: 'no_config_bluetooth', label: 'DISALLOW_CONFIG_BLUETOOTH', category: 'Connectivity & Radios', description: 'Prevents pairing or changing Bluetooth devices.' },
  { key: 'no_bluetooth', label: 'DISALLOW_BLUETOOTH', category: 'Connectivity & Radios', description: 'Disables Bluetooth radio entirely.' },
  { key: 'no_bluetooth_sharing', label: 'DISALLOW_BLUETOOTH_SHARING', category: 'Connectivity & Radios', description: 'Blocks Bluetooth OBEX file sharing.' },
  { key: 'no_config_mobile_networks', label: 'DISALLOW_CONFIG_MOBILE_NETWORKS', category: 'Connectivity & Radios', description: 'Locks cellular APN and preferred network settings.', deviceOwnerOnly: true },
  { key: 'no_config_cell_broadcasts', label: 'DISALLOW_CONFIG_CELL_BROADCASTS', category: 'Connectivity & Radios', description: 'Prevents modifying emergency broadcast alerts.', deviceOwnerOnly: true },
  { key: 'no_data_roaming', label: 'DISALLOW_DATA_ROAMING', category: 'Connectivity & Radios', description: 'Disables cellular data roaming.', deviceOwnerOnly: true },
  { key: 'no_config_vpn', label: 'DISALLOW_CONFIG_VPN', category: 'Connectivity & Radios', description: 'Prevents users from adding or changing VPN profiles.' },
  { key: 'no_config_tethering', label: 'DISALLOW_CONFIG_TETHERING', category: 'Connectivity & Radios', description: 'Disables Wi-Fi hotspot, USB, and BT tethering.', deviceOwnerOnly: true },
  { key: 'no_airplane_mode', label: 'DISALLOW_AIRPLANE_MODE', category: 'Connectivity & Radios', description: 'Prevents enabling Airplane Mode.', deviceOwnerOnly: true },
  { key: 'no_network_reset', label: 'DISALLOW_NETWORK_RESET', category: 'Connectivity & Radios', description: 'Blocks Reset Wi-Fi, mobile & Bluetooth option.', deviceOwnerOnly: true },
  { key: 'no_sms', label: 'DISALLOW_SMS', category: 'Connectivity & Radios', description: 'Disables sending and receiving SMS/MMS.', deviceOwnerOnly: true },
  { key: 'no_outgoing_calls', label: 'DISALLOW_OUTGOING_CALLS', category: 'Connectivity & Radios', description: 'Blocks outgoing cellular voice calls.', deviceOwnerOnly: true },
  { key: 'no_share_location', label: 'DISALLOW_SHARE_LOCATION', category: 'Connectivity & Radios', description: 'Prevents apps and users from accessing location services.' },
  { key: 'no_config_location', label: 'DISALLOW_CONFIG_LOCATION', category: 'Connectivity & Radios', description: 'Locks Location master toggle.' },

  // System & Security
  { key: 'no_factory_reset', label: 'DISALLOW_FACTORY_RESET', category: 'System & Security', description: 'Blocks Erase All Data (factory reset) from Settings.', deviceOwnerOnly: true },
  { key: 'no_safe_boot', label: 'DISALLOW_SAFE_BOOT', category: 'System & Security', description: 'Blocks booting Android into Safe Mode.', deviceOwnerOnly: true },
  { key: 'no_debugging_features', label: 'DISALLOW_DEBUGGING_FEATURES', category: 'System & Security', description: 'Locks ADB debugging and Developer Options.' },
  { key: 'no_create_windows', label: 'DISALLOW_CREATE_WINDOWS', category: 'System & Security', description: 'Blocks non-app overlay windows (SYSTEM_ALERT_WINDOW).', deviceOwnerOnly: true },
  { key: 'no_system_error_dialogs', label: 'DISALLOW_SYSTEM_ERROR_DIALOGS', category: 'System & Security', description: 'Suppresses ANR and crash dialogs in Kiosk mode.' },
  { key: 'no_set_wallpaper', label: 'DISALLOW_SET_WALLPAPER', category: 'System & Security', description: 'Prevents changing the device wallpaper.' },
  { key: 'no_config_date_time', label: 'DISALLOW_CONFIG_DATE_TIME', category: 'System & Security', description: 'Prevents manual date, time, and timezone edits.' },
  { key: 'no_config_credentials', label: 'DISALLOW_CONFIG_CREDENTIALS', category: 'System & Security', description: 'Blocks modifying user-installed certificates and VPN credentials.' },
];

export const LOCK_TASK_FEATURE_OPTIONS = [
  { key: 'LOCK_TASK_FEATURE_NONE', label: 'None (Strict Single-App Kiosk)' },
  { key: 'LOCK_TASK_FEATURE_SYSTEM_INFO', label: 'System Info (Clock/Battery)' },
  { key: 'LOCK_TASK_FEATURE_NOTIFICATIONS', label: 'Notifications Shade' },
  { key: 'LOCK_TASK_FEATURE_HOME', label: 'Home Button' },
  { key: 'LOCK_TASK_FEATURE_OVERVIEW', label: 'Recents / Overview' },
  { key: 'LOCK_TASK_FEATURE_GLOBAL_ACTIONS', label: 'Power Menu (Global Actions)' },
  { key: 'LOCK_TASK_FEATURE_KEYGUARD', label: 'Lockscreen / Keyguard' },
];

export const KEYGUARD_DISABLED_FEATURE_OPTIONS = [
  { key: 'KEYGUARD_DISABLE_TRUST_AGENTS', label: 'Disable Smart Lock / Trust Agents' },
  { key: 'KEYGUARD_DISABLE_FINGERPRINT', label: 'Disable Fingerprint Unlock' },
  { key: 'KEYGUARD_DISABLE_FACE', label: 'Disable Face Unlock' },
  { key: 'KEYGUARD_DISABLE_IRIS', label: 'Disable Iris Unlock' },
  { key: 'KEYGUARD_DISABLE_SECURE_CAMERA', label: 'Disable Lockscreen Camera' },
  { key: 'KEYGUARD_DISABLE_SECURE_NOTIFICATIONS', label: 'Hide Lockscreen Notifications' },
  { key: 'KEYGUARD_DISABLE_UNREDACTED_NOTIFICATIONS', label: 'Redact Sensitive Notifications' },
  { key: 'KEYGUARD_DISABLE_WIDGETS_ALL', label: 'Disable Keyguard Widgets' },
];

export const DELEGATED_SCOPE_OPTIONS = [
  { key: 'DELEGATION_CERT_INSTALL', label: 'Cert Install (installCaCert / KeyPair)' },
  { key: 'DELEGATION_APP_RESTRICTIONS', label: 'Managed App Restrictions' },
  { key: 'DELEGATION_BLOCK_UNINSTALL', label: 'Block App Uninstall' },
  { key: 'DELEGATION_PERMISSION_GRANT', label: 'Runtime Permission Grant' },
  { key: 'DELEGATION_PACKAGE_ACCESS', label: 'Hide & Suspend Packages' },
  { key: 'DELEGATION_ENABLE_SYSTEM_APP', label: 'Enable System Apps' },
  { key: 'DELEGATION_NETWORK_LOGGING', label: 'Network Activity Logging' },
  { key: 'DELEGATION_SECURITY_LOGGING', label: 'Enterprise Security Logging' },
  { key: 'DELEGATION_CERT_SELECTION', label: 'Client Cert Selection' },
];

export const COMMON_RUNTIME_PERMISSIONS = [
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.READ_PHONE_STATE',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WRITE_SECURE_SETTINGS',
];

export function createDefaultTestDpcState(setupPackage = 'com.google.android.setupwizard'): TestDpcPolicyState {
  return {
    ownerMode: 'device_owner',
    adminComponent: 'com.afwsamples.testdpc/.DeviceAdminReceiver',
    organizationName: 'PowerStage Enterprise Lab',
    affiliationIds: ['fleet-staging-01'],
    skipEncryption: true,
    leaveAllSystemAppsEnabled: true,
    workProfileName: 'PowerStage Work Profile',
    allowCrossProfileCallerId: true,
    allowCrossProfileContacts: false,
    transferTargetComponent: 'com.powerstage.staging/.PowerStageAdminReceiver',
    activeRestrictions: ['no_factory_reset', 'no_safe_boot'],
    targetPackage: setupPackage,
    hiddenPackages: [setupPackage],
    suspendedPackages: [],
    uninstallBlockedPackages: ['com.afwsamples.testdpc'],
    userControlDisabledPackages: ['com.powerstage.staging'],
    permissionPolicy: 'AUTO_GRANT',
    runtimePermissionTarget: 'com.android.chrome',
    runtimePermissionName: 'android.permission.POST_NOTIFICATIONS',
    runtimePermissionState: 'GRANT',
    permittedInputMethods: ['com.google.android.inputmethod.latin'],
    permittedAccessibilityServices: ['com.powerstage.staging'],
    lockTaskPackages: ['com.afwsamples.testdpc', 'com.android.chrome'],
    lockTaskFeatures: ['LOCK_TASK_FEATURE_SYSTEM_INFO', 'LOCK_TASK_FEATURE_HOME'],
    statusBarDisabled: false,
    screenCaptureDisabled: false,
    keyguardDisabled: true,
    keyguardDisabledFeatures: ['KEYGUARD_DISABLE_TRUST_AGENTS', 'KEYGUARD_DISABLE_SECURE_CAMERA'],
    stayOnWhilePluggedIn: true,
    passwordQuality: 'PASSWORD_QUALITY_ALPHANUMERIC',
    passwordMinLength: 8,
    passwordMinLetters: 2,
    passwordMinUpperCase: 1,
    passwordMinLowerCase: 1,
    passwordMinNumeric: 2,
    passwordMinSymbols: 1,
    passwordHistoryLength: 5,
    passwordExpirationDays: 90,
    maxFailedPasswordsForWipe: 10,
    maxTimeToLockMs: 300000,
    requireStorageEncryption: true,
    wipeExternalStorage: true,
    wipeResetProtectionData: false,
    wipeSilently: false,
    wipeEuicc: false,
    systemUpdatePolicy: 'WINDOWED',
    updateWindowStartMinutes: 120,
    updateWindowEndMinutes: 240,
    autoTimeEnabled: true,
    autoTimeZoneEnabled: true,
    alwaysOnVpnPackage: '',
    alwaysOnVpnLockdown: false,
    networkLoggingEnabled: true,
    securityLoggingEnabled: true,
    settingNamespace: 'secure',
    settingKey: 'user_setup_complete',
    settingValue: '1',
    managedConfigPackage: 'com.android.chrome',
    managedConfigEntries: [
      { key: 'HomepageLocation', type: 'STRING', value: 'https://portal.enterprise.internal' },
      { key: 'IncognitoModeAvailability', type: 'INT', value: '1' },
      { key: 'SyncDisabled', type: 'BOOL', value: 'true' },
    ],
    delegatedPackage: 'com.powerstage.staging',
    delegatedScopes: ['DELEGATION_PACKAGE_ACCESS', 'DELEGATION_PERMISSION_GRANT'],
    caCertAlias: 'Enterprise-Root-CA-2026',
    caCertPemSnippet: '-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A...\n-----END CERTIFICATE-----',
    keyPairAlias: 'device-mtls-identity',
    keyPairAlgorithm: 'EC',
    keyPairStrongBox: true,
    keyPairAttestationFlags: ['ID_TYPE_BASE_INFO', 'ID_TYPE_SERIAL'],
  };
}

export function generateTestDpcKotlinGateway(state: TestDpcPolicyState): string {
  const pkgPrefix = state.adminComponent.split('/')[0] || 'com.afwsamples.testdpc';
  const restrictionsBlock = state.activeRestrictions.length
    ? state.activeRestrictions
        .map((r) => `        dpm.addUserRestriction(admin, "${r}")`)
        .join('\n')
    : '        // No user restrictions selected';

  const lockTaskFeaturesExpr =
    state.lockTaskFeatures.length === 0 || state.lockTaskFeatures.includes('LOCK_TASK_FEATURE_NONE')
      ? 'DevicePolicyManager.LOCK_TASK_FEATURE_NONE'
      : state.lockTaskFeatures.map((f) => `DevicePolicyManager.${f}`).join(' or\n            ');

  const keyguardDisabledExpr =
    state.keyguardDisabledFeatures.length === 0
      ? 'DevicePolicyManager.KEYGUARD_DISABLE_FEATURES_NONE'
      : state.keyguardDisabledFeatures.map((f) => `DevicePolicyManager.${f}`).join(' or\n            ');

  const permPolicyConst =
    state.permissionPolicy === 'AUTO_GRANT'
      ? 'DevicePolicyManager.PERMISSION_POLICY_AUTO_GRANT'
      : state.permissionPolicy === 'AUTO_DENY'
      ? 'DevicePolicyManager.PERMISSION_POLICY_AUTO_DENY'
      : 'DevicePolicyManager.PERMISSION_POLICY_PROMPT';

  const permGrantConst =
    state.runtimePermissionState === 'GRANT'
      ? 'DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED'
      : state.runtimePermissionState === 'DENY'
      ? 'DevicePolicyManager.PERMISSION_GRANT_STATE_DENIED'
      : 'DevicePolicyManager.PERMISSION_GRANT_STATE_DEFAULT';

  const updatePolicySnippet =
    state.systemUpdatePolicy === 'AUTOMATIC'
      ? 'dpm.setSystemUpdatePolicy(admin, SystemUpdatePolicy.createAutomaticInstallPolicy())'
      : state.systemUpdatePolicy === 'POSTPONED'
      ? 'dpm.setSystemUpdatePolicy(admin, SystemUpdatePolicy.createPostponeInstallPolicy())'
      : state.systemUpdatePolicy === 'WINDOWED'
      ? `dpm.setSystemUpdatePolicy(admin, SystemUpdatePolicy.createWindowedInstallPolicy(${state.updateWindowStartMinutes}, ${state.updateWindowEndMinutes}))`
      : 'dpm.setSystemUpdatePolicy(admin, null)';

  const wipeFlags = [
    state.wipeExternalStorage ? 'DevicePolicyManager.WIPE_EXTERNAL_STORAGE' : null,
    state.wipeResetProtectionData ? 'DevicePolicyManager.WIPE_RESET_PROTECTION_DATA' : null,
    state.wipeSilently ? 'DevicePolicyManager.WIPE_SILENTLY' : null,
    state.wipeEuicc ? 'DevicePolicyManager.WIPE_EUICC' : null,
  ].filter(Boolean);
  const wipeFlagsExpr = wipeFlags.length ? wipeFlags.join(' or ') : '0';

  const bundleBuilder = state.managedConfigEntries
    .map((e) => {
      if (e.type === 'BOOL') {
        return `            putBoolean("${e.key}", ${e.value.toLowerCase() === 'true'})`;
      }
      if (e.type === 'INT') {
        const parsed = parseInt(e.value, 10);
        return `            putInt("${e.key}", ${Number.isNaN(parsed) ? 0 : parsed})`;
      }
      if (e.type === 'STRING_ARRAY') {
        const items = e.value
          .split(',')
          .map((s) => `"${s.trim().replace(/"/g, '\\"')}"`)
          .join(', ');
        return `            putStringArray("${e.key}", arrayOf(${items}))`;
      }
      return `            putString("${e.key}", "${e.value.replace(/"/g, '\\"')}")`;
    })
    .join('\n');

  return `package ${pkgPrefix}

import android.app.admin.DevicePolicyManager
import android.app.admin.SystemUpdatePolicy
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties

/**
 * Generated TestDPC Policy Gateway (DevicePolicyManagerGateway equivalent)
 * Mode: ${state.ownerMode === 'device_owner' ? 'Device Owner (DO)' : 'Profile Owner (PO)'}
 * Receiver: ${state.adminComponent}
 */
class TestDpcPolicyGateway(private val context: Context) {

    private val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private val admin: ComponentName = ComponentName.unflattenFromString("${state.adminComponent}")!!

    fun applyAllConfiguredPolicies() {
        // 1. Organization & Provisioning Metadata
        dpm.setOrganizationName(admin, "${state.organizationName.replace(/"/g, '\\"')}")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            dpm.setAffiliationIds(admin, setOf(${state.affiliationIds.map((id) => `"${id}"`).join(', ')}))
        }
        dpm.setSecureSetting(admin, Settings.Secure.USER_SETUP_COMPLETE, "1")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && dpm.isDeviceOwnerApp(context.packageName)) {
            dpm.setGlobalSetting(admin, Settings.Global.DEVICE_PROVISIONED, "1")
        }

        // 2. User Restrictions (${state.activeRestrictions.length} active)
${restrictionsBlock}

        // 3. Application Visibility, Suspension & Uninstall Protection
        listOf(${state.hiddenPackages.map((p) => `"${p}"`).join(', ')}).forEach {
            dpm.setApplicationHidden(admin, it, true)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            dpm.setPackagesSuspended(admin, arrayOf(${state.suspendedPackages.map((p) => `"${p}"`).join(', ')}), true)
        }
        listOf(${state.uninstallBlockedPackages.map((p) => `"${p}"`).join(', ')}).forEach {
            dpm.setUninstallBlocked(admin, it, true)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            dpm.setUserControlDisabledPackages(admin, listOf(${state.userControlDisabledPackages.map((p) => `"${p}"`).join(', ')}))
        }

        // 4. Runtime Permission Policy & Explicit Grant
        dpm.setPermissionPolicy(admin, ${permPolicyConst})
        dpm.setPermissionGrantState(
            admin,
            "${state.runtimePermissionTarget}",
            "${state.runtimePermissionName}",
            ${permGrantConst}
        )
        dpm.setPermittedInputMethods(admin, listOf(${state.permittedInputMethods.map((p) => `"${p}"`).join(', ')}))
        dpm.setPermittedAccessibilityServices(admin, listOf(${state.permittedAccessibilityServices.map((p) => `"${p}"`).join(', ')}))

        // 5. Kiosk / COSU Lock Task & Keyguard Hardening
        dpm.setLockTaskPackages(admin, arrayOf(${state.lockTaskPackages.map((p) => `"${p}"`).join(', ')}))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            dpm.setLockTaskFeatures(admin, ${lockTaskFeaturesExpr})
        }
        dpm.setStatusBarDisabled(admin, ${state.statusBarDisabled})
        dpm.setScreenCaptureDisabled(admin, ${state.screenCaptureDisabled})
        dpm.setKeyguardDisabled(admin, ${state.keyguardDisabled})
        dpm.setKeyguardDisabledFeatures(admin, ${keyguardDisabledExpr})

        // 6. Password Complexity & Security Policies
        dpm.setPasswordQuality(admin, DevicePolicyManager.${state.passwordQuality})
        dpm.setPasswordMinimumLength(admin, ${state.passwordMinLength})
        dpm.setPasswordMinimumLetters(admin, ${state.passwordMinLetters})
        dpm.setPasswordMinimumUpperCase(admin, ${state.passwordMinUpperCase})
        dpm.setPasswordMinimumLowerCase(admin, ${state.passwordMinLowerCase})
        dpm.setPasswordMinimumNumeric(admin, ${state.passwordMinNumeric})
        dpm.setPasswordMinimumSymbols(admin, ${state.passwordMinSymbols})
        dpm.setPasswordHistoryLength(admin, ${state.passwordHistoryLength})
        dpm.setPasswordExpirationTimeout(admin, ${state.passwordExpirationDays}L * 86_400_000L)
        dpm.setMaximumFailedPasswordsForWipe(admin, ${state.maxFailedPasswordsForWipe})
        dpm.setMaximumTimeToLock(admin, ${state.maxTimeToLockMs}L)
        dpm.setStorageEncryption(admin, ${state.requireStorageEncryption})

        // 7. System Updates, Time, VPN & Telemetry Logging
        ${updatePolicySnippet}
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            dpm.setAutoTimeEnabled(admin, ${state.autoTimeEnabled})
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                dpm.setAutoTimeZoneEnabled(admin, ${state.autoTimeZoneEnabled})
            }
        }
        ${state.alwaysOnVpnPackage ? `dpm.setAlwaysOnVpnPackage(admin, "${state.alwaysOnVpnPackage}", ${state.alwaysOnVpnLockdown})` : '// Always-On VPN disabled'}
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            dpm.setNetworkLoggingEnabled(admin, ${state.networkLoggingEnabled})
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            dpm.setSecurityLoggingEnabled(admin, ${state.securityLoggingEnabled})
        }

        // 8. Managed App Configurations & Delegated Scopes
        val managedConfig = Bundle().apply {
${bundleBuilder || '            // Empty bundle'}
        }
        dpm.setApplicationRestrictions(admin, "${state.managedConfigPackage}", managedConfig)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && "${state.delegatedPackage}".isNotBlank()) {
            dpm.setDelegatedScopes(
                admin,
                "${state.delegatedPackage}",
                listOf(${state.delegatedScopes.map((s) => `DevicePolicyManager.${s}`).join(', ')})
            )
        }
    }

    fun generateEnterpriseKeyPair(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
        val spec = KeyGenParameterSpec.Builder(
            "${state.keyPairAlias}",
            KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
        )
            .setDigests(KeyProperties.DIGEST_SHA256)
            ${state.keyPairStrongBox ? '.setIsStrongBoxBacked(true)' : ''}
            .build()
        val idFlags = ${state.keyPairAttestationFlags.length ? state.keyPairAttestationFlags.map((f) => `DevicePolicyManager.${f}`).join(' or ') : '0'}
        return dpm.generateKeyPair(admin, "${state.keyPairAlgorithm}", spec, idFlags) != null
    }

    fun executeConfiguredWipe() {
        dpm.wipeData(${wipeFlagsExpr})
    }
}
`;
}

export function generateTestDpcAdbScript(state: TestDpcPolicyState): string {
  const ownerCmd =
    state.ownerMode === 'device_owner'
      ? `adb shell dpm set-device-owner "${state.adminComponent}"`
      : `adb shell dpm set-profile-owner "${state.adminComponent}"`;

  const hiddenCmds = state.hiddenPackages.map((p) => `adb shell pm hide "${p}"`).join('\n');
  const suspendCmds = state.suspendedPackages.map((p) => `adb shell pm suspend "${p}"`).join('\n');
  const permAction =
    state.runtimePermissionState === 'GRANT'
      ? `adb shell pm grant "${state.runtimePermissionTarget}" "${state.runtimePermissionName}"`
      : state.runtimePermissionState === 'DENY'
      ? `adb shell pm revoke "${state.runtimePermissionTarget}" "${state.runtimePermissionName}"`
      : `# Runtime permission state reset to DEFAULT requires DPM process`;

  return `#!/usr/bin/env bash
# PowerStage Pro — TestDPC / Enterprise ADB Provisioning Script
set -euo pipefail

# 1. Bind DPC Ownership (requires fresh unprovisioned device or TestDPC APK installed)
${ownerCmd}

# 2. Provisioning & Global/Secure Flags
adb shell settings put global device_provisioned 1
adb shell settings put secure user_setup_complete 1
adb shell settings put global stay_on_while_plugged_in ${state.stayOnWhilePluggedIn ? '3' : '0'}
adb shell settings put ${state.settingNamespace} "${state.settingKey}" "${state.settingValue}"

# 3. Package Visibility & Suspension
${hiddenCmds || '# No hidden packages configured'}
${suspendCmds || '# No suspended packages configured'}

# 4. Runtime Permission Grant / Revoke
${permAction}

# 5. Active User Restrictions Reference (${state.activeRestrictions.length} configured in Kotlin Gateway)
# Applied inside TestDpcPolicyGateway.kt -> dpm.addUserRestriction(admin, key):
# ${state.activeRestrictions.join(', ') || 'none'}
adb shell dumpsys device_policy | head -n 45
`;
}
