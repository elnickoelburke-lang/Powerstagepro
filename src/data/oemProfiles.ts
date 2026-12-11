/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { OEMProfile } from '../types';

export const OEM_PROFILES: OEMProfile[] = [
  {
    id: 'samsung-oneui-85',
    name: 'Samsung Galaxy S25 / S26 Ultra (One UI 8.5 · Android 17 / 16)',
    manufacturer: 'Samsung',
    setupPackage: 'com.sec.android.app.SecSetupWizard',
    secondaryPackages: [
      'com.sec.android.app.setupwizardlegalprovider',
      'com.samsung.android.knox.kpu',
      'com.samsung.android.knox.kpe',
      'com.google.android.setupwizard'
    ],
    launcherPackage: 'com.sec.android.app.launcher',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' },
      { namespace: 'secure', key: 'sec_setupwizard_complete', value: '1' },
      { namespace: 'global', key: 'knox_provisioning_completed', value: '1' },
      { namespace: 'secure', key: 'oneui_setup_finished', value: '1' }
    ],
    customNotes: 'One UI 8.5 (Android 16/17 Baklava). Employs unified Knox Protected Unit (KPU) and SecSetupWizard. Committing sec_setupwizard_complete=1 and knox_provisioning_completed=1 immediately releases Knox kiosk containment.'
  },
  {
    id: 'samsung-zfold-80',
    name: 'Samsung Galaxy Z Fold6 / Z Flip6 (One UI 8.0 · Android 16 / 15)',
    manufacturer: 'Samsung',
    setupPackage: 'com.sec.android.app.SecSetupWizard',
    secondaryPackages: [
      'com.sec.android.app.setupwizardlegalprovider',
      'com.samsung.android.app.foldingstate',
      'com.google.android.setupwizard'
    ],
    launcherPackage: 'com.sec.android.app.launcher',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' },
      { namespace: 'secure', key: 'sec_setupwizard_complete', value: '1' }
    ],
    customNotes: 'Samsung Foldable dual-display setup wizard. Handles cover-screen and main inner folding canvas transitions seamlessly.'
  },
  {
    id: 'google-pixel-10',
    name: 'Google Pixel 9 / 10 Pro (Stock Android 16 / 17 · Tensor G4/G5)',
    manufacturer: 'Google',
    setupPackage: 'com.google.android.setupwizard',
    secondaryPackages: [
      'com.android.provision',
      'com.google.android.apps.restore',
      'com.google.android.apps.pixelmigrate'
    ],
    launcherPackage: 'com.google.android.apps.nexuslauncher',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' },
      { namespace: 'global', key: 'setup_wizard_has_run', value: '1' },
      { namespace: 'secure', key: 'backup_enabled', value: '1' }
    ],
    customNotes: 'Bleeding-edge Android 16 (Baklava API 36) and Android 17 (API 37). Disabling user 0 package unbinds Titan M2 security enclave lock.'
  },
  {
    id: 'xiaomi-hyperos-30',
    name: 'Xiaomi 15 / 14 Ultra (HyperOS 2.5 / 3.0 · Android 16 / 15)',
    manufacturer: 'Xiaomi',
    setupPackage: 'com.miui.setupwizard',
    secondaryPackages: [
      'com.xiaomi.hyperos.provision',
      'com.xiaomi.discover',
      'com.miui.provision',
      'com.google.android.setupwizard'
    ],
    launcherPackage: 'com.mi.android.globallauncher',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' },
      { namespace: 'secure', key: 'miui_provisioned', value: '1' },
      { namespace: 'secure', key: 'hyperos_oobe_complete', value: '1' }
    ],
    customNotes: 'Xiaomi HyperOS 3.0 ecosystem. Sets miui_provisioned=1 and hyperos_oobe_complete=1 to prevent recurring boot redirects.'
  },
  {
    id: 'oneplus-oxygenos-16',
    name: 'OnePlus 12 / 13 (OxygenOS 15 / 16 · Android 16 / 15)',
    manufacturer: 'OnePlus/Oppo',
    setupPackage: 'com.coloros.setupwizard',
    secondaryPackages: [
      'com.oplus.oobe',
      'com.oplus.engineermode',
      'com.google.android.setupwizard'
    ],
    launcherPackage: 'com.oppo.launcher',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' },
      { namespace: 'secure', key: 'coloros_oobe_complete', value: '1' }
    ],
    customNotes: 'OxygenOS / ColorOS unified framework. Disables both ColorOS OOBE shell and Google setup companion.'
  },
  {
    id: 'motorola-hello-ui',
    name: 'Motorola Edge 50 Ultra / Razr 50 (Hello UI 2.0 · Android 16 / 15)',
    manufacturer: 'Motorola',
    setupPackage: 'com.motorola.setup',
    secondaryPackages: [
      'com.motorola.setupwizard',
      'com.motorola.blur.setup',
      'com.motorola.helloui.oobe',
      'com.google.android.setupwizard'
    ],
    launcherPackage: 'com.motorola.launcher3',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' }
    ],
    customNotes: 'Motorola Hello UI on MediaTek Dimensity 9300+ / Snapdragon 8 Gen 3. Near-stock AOSP stack with Moto gestures.'
  },
  {
    id: 'motorola-moto-e13-go',
    name: 'Motorola Moto E13 / Moto E14 (Unisoc T606 · Android 13 / 14 Go Edition)',
    manufacturer: 'Motorola',
    setupPackage: 'com.google.android.setupwizard',
    secondaryPackages: [
      'com.motorola.setup',
      'com.motorola.setupwizard',
      'com.android.provision',
      'com.google.android.partnersetup'
    ],
    launcherPackage: 'com.android.launcher3',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' },
      { namespace: 'global', key: 'setup_wizard_has_run', value: '1' }
    ],
    customNotes: 'Moto E13 (XT2345, Unisoc T606, VID 0x22b8 / 0x1782). Android Go Edition disables Device Owner QR provisioning and keeps adbd off on factory Welcome screen unless USB Debugging or TestHarness mode is enabled first.'
  },
  {
    id: 'nothing-os-35',
    name: 'Nothing Phone (3) / (2) (Nothing OS 3.5 / 4.0 · Android 16 / 15)',
    manufacturer: 'Nothing',
    setupPackage: 'com.nothing.setupwizard',
    secondaryPackages: [
      'com.nothing.oobe',
      'com.nothing.glyph',
      'com.google.android.setupwizard'
    ],
    launcherPackage: 'com.nothing.launcher',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' },
      { namespace: 'secure', key: 'nothing_setup_complete', value: '1' }
    ],
    customNotes: 'Nothing OS custom monochrome dot-matrix setup wizard with Glyph interface calibration.'
  },
  {
    id: 'sony-xperia-1vi',
    name: 'Sony Xperia 1 VI / VII (Xperia Clean AOSP · Android 16 / 15)',
    manufacturer: 'Sony',
    setupPackage: 'com.sonymobile.setupwizard',
    secondaryPackages: [
      'com.google.android.setupwizard',
      'com.sonymobile.camera.setup'
    ],
    launcherPackage: 'com.sonymobile.home',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' }
    ],
    customNotes: 'Sony Xperia clean vanilla framework with creator mode cinema display calibration.'
  },
  {
    id: 'honor-magicos-85',
    name: 'Honor Magic6 / 7 Pro (MagicOS 8.5 / 9.0 · Android 16 / 15)',
    manufacturer: 'Honor',
    setupPackage: 'com.hihonor.setupwizard',
    secondaryPackages: [
      'com.hihonor.oobe',
      'com.hihonor.cloudservice',
      'com.google.android.setupwizard'
    ],
    launcherPackage: 'com.hihonor.android.launcher',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' },
      { namespace: 'secure', key: 'magicos_provisioned', value: '1' }
    ],
    customNotes: 'Honor MagicOS 8.5/9.0 with on-device LLM agent and Falcon camera calibration setup.'
  },
  {
    id: 'vivo-origin-os-5',
    name: 'Vivo X100 Ultra / X200 Pro (OriginOS 5 / FuntouchOS 15 · Android 16)',
    manufacturer: 'Vivo',
    setupPackage: 'com.vivo.setupwizard',
    secondaryPackages: [
      'com.vivo.oobe',
      'com.vivo.account',
      'com.google.android.setupwizard'
    ],
    launcherPackage: 'com.bbk.launcher2',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' },
      { namespace: 'secure', key: 'vivo_provision_finished', value: '1' }
    ],
    customNotes: 'Vivo OriginOS 5 / FuntouchOS 15 BlueLM AI core integration.'
  },
  {
    id: 'enterprise-zebra-tc58',
    name: 'Zebra TC58 / Honeywell CT47 (Enterprise Rugged · Android 15 / 16)',
    manufacturer: 'Zebra Enterprise',
    setupPackage: 'com.symbol.setupwizard',
    secondaryPackages: [
      'com.symbol.emdk.emdkservice',
      'com.symbol.mxmf',
      'com.google.android.setupwizard'
    ],
    launcherPackage: 'com.symbol.enterprisehome',
    provisionSettings: [
      { namespace: 'global', key: 'device_provisioned', value: '1' },
      { namespace: 'secure', key: 'user_setup_complete', value: '1' }
    ],
    customNotes: 'High-security Zebra Mobility Extensions (MX) barcode scan engine staging.'
  }
];

export const generateAdbCommands = (profile: OEMProfile): string[] => {
  const commands: string[] = [
    `# 1. Flag device as fully provisioned (Android 15 / 16 / 17 & One UI 8.5 Compatible)`,
    ...profile.provisionSettings.map(
      s => `adb shell settings put ${s.namespace} ${s.key} ${s.value}`
    ),
    `# 2. Disable setup wizard packages for user 0`,
    `adb shell pm disable-user --user 0 ${profile.setupPackage}`,
    ...profile.secondaryPackages.map(
      pkg => `adb shell pm disable-user --user 0 ${pkg}`
    ),
    `# 3. Launch default home launcher to dismiss active setup task`,
    `adb shell am start -a android.intent.action.MAIN -c android.intent.category.HOME`,
    `# 4. Remove active keyguard lock and wake screen`,
    `adb shell wm dismiss-keyguard`,
    `adb shell input keyevent 82`
  ];
  return commands;
};
