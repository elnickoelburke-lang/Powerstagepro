/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface AndroidActivityInfo {
  name: string;
  component: string;
  isExported: boolean;
  isEnabled: boolean;
  permission?: string;
  description?: string;
}

export interface AndroidServiceInfo {
  name: string;
  component: string;
  isExported: boolean;
  isEnabled: boolean;
  isForeground?: boolean;
  description?: string;
}

export interface AndroidReceiverInfo {
  name: string;
  component: string;
  isExported: boolean;
  intentFilters: string[];
}

export interface AllianceAppItem {
  id: string;
  appName: string;
  packageName: string;
  isSystem: boolean;
  isEnabled: boolean;
  version: string;
  uid: number;
  dataDir: string;
  activities: AndroidActivityInfo[];
  services: AndroidServiceInfo[];
  receivers: AndroidReceiverInfo[];
}

export const ALLIANCE_SAMPLE_APPS: AllianceAppItem[] = [
  {
    id: 'google-setupwizard',
    appName: 'Google Setup Wizard',
    packageName: 'com.google.android.setupwizard',
    isSystem: true,
    isEnabled: true,
    version: '14.0.0.601938',
    uid: 10024,
    dataDir: '/data/user/0/com.google.android.setupwizard',
    activities: [
      {
        name: 'SetupWizardActivity',
        component: 'com.google.android.setupwizard/.SetupWizardActivity',
        isExported: true,
        isEnabled: true,
        description: 'Primary out-of-box setup launcher activity intercepting boot.'
      },
      {
        name: 'SetupWizardTestActivity',
        component: 'com.google.android.setupwizard/.SetupWizardTestActivity',
        isExported: true,
        isEnabled: true,
        description: 'Internal diagnostic activity used by technicians to verify display configuration.'
      },
      {
        name: 'CarrierSetupActivity',
        component: 'com.google.android.setupwizard/.CarrierSetupActivity',
        isExported: true,
        isEnabled: true,
        description: 'Handles SIM insertion and carrier network provisioning.'
      },
      {
        name: 'FinalHoldActivity',
        component: 'com.google.android.setupwizard/.FinalHoldActivity',
        isExported: false,
        isEnabled: true,
        description: 'Post-setup finalizing screen while Google Play services background sync runs.'
      },
      {
        name: 'CloudRestoreActivity',
        component: 'com.google.android.setupwizard/.CloudRestoreActivity',
        isExported: true,
        isEnabled: true,
        description: 'Backup and device-to-device cable transfer migration.'
      }
    ],
    services: [
      {
        name: 'SetupWizardPreloadService',
        component: 'com.google.android.setupwizard/.SetupWizardPreloadService',
        isExported: false,
        isEnabled: true,
        description: 'Pre-caches carrier branding and locale assets.'
      },
      {
        name: 'PostSetupService',
        component: 'com.google.android.setupwizard/.PostSetupService',
        isExported: false,
        isEnabled: true,
        description: 'Executes cleanup after user setup wizard dismissal.'
      }
    ],
    receivers: [
      {
        name: 'BootCompletedReceiver',
        component: 'com.google.android.setupwizard/.BootCompletedReceiver',
        isExported: true,
        intentFilters: ['android.intent.action.BOOT_COMPLETED', 'android.intent.action.LOCKED_BOOT_COMPLETED']
      }
    ]
  },
  {
    id: 'samsung-secsetup',
    appName: 'Samsung Setup Wizard (One UI 8.5 / 8.0)',
    packageName: 'com.sec.android.app.SecSetupWizard',
    isSystem: true,
    isEnabled: true,
    version: '17.0.02.1 (One UI 8.5 · Android 17/16)',
    uid: 10038,
    dataDir: '/data/user/0/com.sec.android.app.SecSetupWizard',
    activities: [
      {
        name: 'SecSetupWizardActivity',
        component: 'com.sec.android.app.SecSetupWizard/.SecSetupWizardActivity',
        isExported: true,
        isEnabled: true,
        description: 'Samsung Knox KPU 4.0 and Galaxy S25 welcome experience activity.'
      },
      {
        name: 'GalaxyAiCompanionActivity',
        component: 'com.sec.android.app.SecSetupWizard/.GalaxyAiCompanionActivity',
        isExported: true,
        isEnabled: true,
        description: 'One UI 8.5 on-device neural processing and Galaxy AI initialization screen.'
      },
      {
        name: 'KnoxUnifiedEnrollerActivity',
        component: 'com.sec.android.app.SecSetupWizard/.KnoxUnifiedEnrollerActivity',
        isExported: true,
        isEnabled: true,
        description: 'Enterprise Knox Protected Unit (KPU) provisioning enrollment.'
      },
      {
        name: 'EulaActivity',
        component: 'com.sec.android.app.SecSetupWizard/.EulaActivity',
        isExported: true,
        isEnabled: true,
        description: 'Samsung Terms and End User License Agreement screen.'
      },
      {
        name: 'SamsungAccountActivity',
        component: 'com.sec.android.app.SecSetupWizard/.SamsungAccountActivity',
        isExported: true,
        isEnabled: true,
        description: 'Prompts user to sign into Samsung Galaxy Cloud.'
      },
      {
        name: 'SmartSwitchTransferActivity',
        component: 'com.sec.android.app.SecSetupWizard/.SmartSwitchTransferActivity',
        isExported: true,
        isEnabled: true,
        description: 'Samsung Smart Switch cable and wireless data migration.'
      }
    ],
    services: [
      {
        name: 'KnoxEnrollmentCheckService',
        component: 'com.sec.android.app.SecSetupWizard/.KnoxEnrollmentCheckService',
        isExported: false,
        isEnabled: true,
        description: 'Queries Samsung Knox Mobile Enrollment (KME) cloud servers.'
      },
      {
        name: 'KnoxProtectedUnitDaemon',
        component: 'com.sec.android.app.SecSetupWizard/.KnoxProtectedUnitDaemon',
        isExported: false,
        isEnabled: true,
        description: 'One UI 8.5 hardware crypto key enclave background verifier.'
      }
    ],
    receivers: [
      {
        name: 'SecBootReceiver',
        component: 'com.sec.android.app.SecSetupWizard/.SecBootReceiver',
        isExported: true,
        intentFilters: ['android.intent.action.BOOT_COMPLETED']
      }
    ]
  },
  {
    id: 'android-settings',
    appName: 'Settings',
    packageName: 'com.android.settings',
    isSystem: true,
    isEnabled: true,
    version: '14.0',
    uid: 1000,
    dataDir: '/data/user/0/com.android.settings',
    activities: [
      {
        name: 'Settings',
        component: 'com.android.settings/.Settings',
        isExported: true,
        isEnabled: true,
        description: 'Main Android OS configuration hub.'
      },
      {
        name: 'DevelopmentSettingsDashboardActivity',
        component: 'com.android.settings/.DevelopmentSettingsDashboardActivity',
        isExported: true,
        isEnabled: true,
        description: 'Developer Options (USB Debugging, OEM Unlock, stay awake).'
      },
      {
        name: 'DeviceAdminSettings',
        component: 'com.android.settings/.DeviceAdminSettings',
        isExported: true,
        isEnabled: true,
        description: 'Manage active Device Policy Controllers and Enterprise Admins.'
      },
      {
        name: 'ApplicationSettings',
        component: 'com.android.settings/.applications.ManageApplications',
        isExported: true,
        isEnabled: true,
        description: 'Installed apps manager, permissions, and background usage.'
      },
      {
        name: 'SecuritySettings',
        component: 'com.android.settings/.SecuritySettings',
        isExported: true,
        isEnabled: true,
        description: 'Screen lock, biometric credentials, and encryption.'
      }
    ],
    services: [
      {
        name: 'BluetoothEnablerService',
        component: 'com.android.settings/.bluetooth.BluetoothEnablerService',
        isExported: false,
        isEnabled: true
      }
    ],
    receivers: [
      {
        name: 'SettingsBootReceiver',
        component: 'com.android.settings/.SettingsBootReceiver',
        isExported: true,
        intentFilters: ['android.intent.action.BOOT_COMPLETED']
      }
    ]
  },
  {
    id: 'google-play-services',
    appName: 'Google Play services',
    packageName: 'com.google.android.gms',
    isSystem: true,
    isEnabled: true,
    version: '24.16.14',
    uid: 10015,
    dataDir: '/data/user/0/com.google.android.gms',
    activities: [
      {
        name: 'AccountPickerActivity',
        component: 'com.google.android.gms/.common.account.AccountPickerActivity',
        isExported: true,
        isEnabled: true,
        description: 'Google user account selector and authorization flow.'
      },
      {
        name: 'FindMyDeviceActivity',
        component: 'com.google.android.gms/.mdm.FindMyDeviceActivity',
        isExported: true,
        isEnabled: true,
        description: 'Device locator and remote lock coordinator.'
      },
      {
        name: 'GoogleSettingsActivity',
        component: 'com.google.android.gms/.app.settings.GoogleSettingsActivity',
        isExported: true,
        isEnabled: true,
        description: 'Google Account sync, autofill, and backup settings.'
      }
    ],
    services: [
      {
        name: 'GmsCoreService',
        component: 'com.google.android.gms/.chimera.GmsIntentOperationService',
        isExported: false,
        isEnabled: true,
        isForeground: true,
        description: 'Core Play Services background operation runner.'
      },
      {
        name: 'KnoxEnterpriseMdmService',
        component: 'com.google.android.gms/.mdm.services.MdmService',
        isExported: false,
        isEnabled: true,
        description: 'Android Enterprise MDM enrollment service.'
      }
    ],
    receivers: [
      {
        name: 'GmsBootReceiver',
        component: 'com.google.android.gms/.chimera.GmsBootReceiver',
        isExported: true,
        intentFilters: ['android.intent.action.BOOT_COMPLETED', 'android.intent.action.LOCKED_BOOT_COMPLETED']
      }
    ]
  },
  {
    id: 'powerstage-dpc',
    appName: 'PowerStage Pro Enterprise DPC',
    packageName: 'com.powerstage.staging',
    isSystem: false,
    isEnabled: true,
    version: '2.4.0',
    uid: 10098,
    dataDir: '/data/user/0/com.powerstage.staging',
    activities: [
      {
        name: 'MainActivity',
        component: 'com.powerstage.staging/.MainActivity',
        isExported: true,
        isEnabled: true,
        description: 'Main technician dashboard and real-time staging trigger.'
      },
      {
        name: 'DpcAdminPromptActivity',
        component: 'com.powerstage.staging/.DpcAdminPromptActivity',
        isExported: true,
        isEnabled: true,
        description: 'Requests Device Administration privileges from Android OS.'
      },
      {
        name: 'FastbootFlashActivity',
        component: 'com.powerstage.staging/.FastbootFlashActivity',
        isExported: true,
        isEnabled: true,
        description: 'Low-level bootloader partition flasher.'
      }
    ],
    services: [
      {
        name: 'SetupWizardTerminationService',
        component: 'com.powerstage.staging.service.SetupWizardTerminationService',
        isExported: false,
        isEnabled: true,
        description: 'JobIntentService listening for boot completion to dismiss wizards.'
      },
      {
        name: 'AdbWatcherDaemonService',
        component: 'com.powerstage.staging.service.AdbWatcherDaemonService',
        isExported: false,
        isEnabled: true,
        isForeground: true,
        description: 'Foreground monitor for hardware hotplug and ADB pairing.'
      }
    ],
    receivers: [
      {
        name: 'BootCompletedReceiver',
        component: 'com.powerstage.staging.service.BootCompletedReceiver',
        isExported: true,
        intentFilters: ['android.intent.action.BOOT_COMPLETED', 'android.intent.action.LOCKED_BOOT_COMPLETED']
      },
      {
        name: 'PowerStageAdminReceiver',
        component: 'com.powerstage.staging.PowerStageAdminReceiver',
        isExported: true,
        intentFilters: ['android.app.action.DEVICE_ADMIN_ENABLED', 'android.app.action.PROFILE_PROVISIONING_COMPLETE']
      }
    ]
  },
  {
    id: 'xiaomi-miuisetup',
    appName: 'HyperOS / MIUI Setup Wizard',
    packageName: 'com.miui.setupwizard',
    isSystem: true,
    isEnabled: true,
    version: '14.1.20',
    uid: 10041,
    dataDir: '/data/user/0/com.miui.setupwizard',
    activities: [
      {
        name: 'MiuiWelcomeActivity',
        component: 'com.miui.setupwizard/.MiuiWelcomeActivity',
        isExported: true,
        isEnabled: true,
        description: 'Xiaomi HyperOS first-boot onboarding screen.'
      },
      {
        name: 'MiAccountActivity',
        component: 'com.miui.setupwizard/.MiAccountActivity',
        isExported: true,
        isEnabled: true,
        description: 'Xiaomi Mi Account and cloud sync prompt.'
      }
    ],
    services: [
      {
        name: 'MiuiProvisionService',
        component: 'com.miui.setupwizard/.MiuiProvisionService',
        isExported: false,
        isEnabled: true
      }
    ],
    receivers: [
      {
        name: 'MiuiBootReceiver',
        component: 'com.miui.setupwizard/.MiuiBootReceiver',
        isExported: true,
        intentFilters: ['android.intent.action.BOOT_COMPLETED']
      }
    ]
  },
  {
    id: 'google-chrome',
    appName: 'Google Chrome',
    packageName: 'com.android.chrome',
    isSystem: false,
    isEnabled: true,
    version: '124.0.6367.82',
    uid: 10105,
    dataDir: '/data/user/0/com.android.chrome',
    activities: [
      {
        name: 'Main',
        component: 'com.android.chrome/com.google.android.apps.chrome.Main',
        isExported: true,
        isEnabled: true,
        description: 'Primary web browser launcher.'
      },
      {
        name: 'DevToolsActivity',
        component: 'com.android.chrome/.DevToolsActivity',
        isExported: true,
        isEnabled: true,
        description: 'Remote WebUSB debugging interface.'
      }
    ],
    services: [
      {
        name: 'ChromeBackgroundService',
        component: 'com.android.chrome/.ChromeBackgroundService',
        isExported: false,
        isEnabled: true
      }
    ],
    receivers: []
  },
  {
    id: 'android-systemui',
    appName: 'System UI',
    packageName: 'com.android.systemui',
    isSystem: true,
    isEnabled: true,
    version: '14.0',
    uid: 10006,
    dataDir: '/data/user/0/com.android.systemui',
    activities: [
      {
        name: 'KeyguardDismissActivity',
        component: 'com.android.systemui/.keyguard.KeyguardDismissActivity',
        isExported: true,
        isEnabled: true,
        description: 'Dismisses lock screen keyguard once provisioned.'
      },
      {
        name: 'UsbDebuggingActivity',
        component: 'com.android.systemui/.usb.UsbDebuggingActivity',
        isExported: true,
        isEnabled: true,
        description: 'Pops the "Allow USB debugging?" RSA fingerprint dialog.'
      }
    ],
    services: [
      {
        name: 'SystemUIService',
        component: 'com.android.systemui/.SystemUIService',
        isExported: true,
        isEnabled: true,
        isForeground: true,
        description: 'Manages navigation bar, status bar, and notifications.'
      }
    ],
    receivers: [
      {
        name: 'BootReceiver',
        component: 'com.android.systemui/.BootReceiver',
        isExported: true,
        intentFilters: ['android.intent.action.BOOT_COMPLETED']
      }
    ]
  }
];
