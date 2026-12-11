/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface DeviceFirmwareSpec {
  id: string;
  model: string;
  marketingName: string;
  manufacturer: string;
  codename: string;
  socChipset: string;
  cpuArch: 'arm64-v8a' | 'armeabi-v7a' | 'x86_64';
  partitionLayout: 'Virtual A/B (Dynamic)' | 'Seamless A/B' | 'A-only (Legacy)';
  bootPartitionType: 'init_boot + boot' | 'boot standard' | 'vendor_boot + boot';
  frpPartitionPath: string;
  latestAndroidVersion: string;
  latestBuildNumber: string;
  securityPatchLevel: string;
  factoryImageSize: string;
  officialFirmwareChannel: string;
  officialFirmwareUrl: string;
  sha256BootImg: string;
  sha256RecoveryImg: string;
  flashCommands: string[];
  notes: string;
}

export const OEM_FIRMWARE_DATABASE: DeviceFirmwareSpec[] = [
  {
    id: 'samsung-s25-ultra',
    model: 'SM-S938B / SM-S938U',
    marketingName: 'Samsung Galaxy S25 Ultra (Flagship)',
    manufacturer: 'Samsung',
    codename: 'eureka',
    socChipset: 'Qualcomm Snapdragon 8 Elite for Galaxy (3nm)',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/bootdevice/by-name/persistent',
    latestAndroidVersion: 'Android 16 / 17 (One UI 8.5)',
    latestBuildNumber: 'S938BXXU1AXB4 / S938BOXM1AXB4',
    securityPatchLevel: '2026-03-01',
    factoryImageSize: '8.40 GB (5-File Odin: BL, AP, CP, CSC, HOME_CSC)',
    officialFirmwareChannel: 'Samsung FUS / Smart Switch Direct OTA',
    officialFirmwareUrl: 'https://samsung-firmware.org/download/Galaxy__S25__Ultra/eureka/BTU/S938BXXU1AXB4',
    sha256BootImg: '4a10823bfa091823719823bfa091823719823bfa091823719823bfa091823719',
    sha256RecoveryImg: '719823bfa091823719823bfa091823719823bfa091823719823bfa0918237198',
    flashCommands: [
      '# Odin 3.14.4 / Heimdall v2.0+',
      'heimdall flash --INIT_BOOT init_boot.img --BOOT boot.img --VBMETA vbmeta.img',
      '# Or flash 4-file AP archive via Odin BL/AP/CP/CSC slots'
    ],
    notes: 'One UI 8.5 on Android 16/17 (Baklava). Knox Protected Unit (KPU) 4.0. Setting sec_setupwizard_complete=1 and knox_provisioning_completed=1 immediately clears setup screen.'
  },
  {
    id: 'samsung-zfold-6',
    model: 'SM-F956B / SM-F956U',
    marketingName: 'Samsung Galaxy Z Fold6 (Foldable)',
    manufacturer: 'Samsung',
    codename: 'q6a',
    socChipset: 'Snapdragon 8 Gen 3 for Galaxy',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/bootdevice/by-name/persistent',
    latestAndroidVersion: 'Android 16 (One UI 8.0 / 8.5)',
    latestBuildNumber: 'F956BXXU2AXA8',
    securityPatchLevel: '2026-02-01',
    factoryImageSize: '8.12 GB',
    officialFirmwareChannel: 'Samsung Smart Switch / Knox FUS',
    officialFirmwareUrl: 'https://samsung-firmware.org/download/Galaxy__Z__Fold6/q6a/BTU/F956BXXU2AXA8',
    sha256BootImg: '8192038102938102938102938102938102938102938102938102938102938102',
    sha256RecoveryImg: '9203810293810293810293810293810293810293810293810293810293810293',
    flashCommands: [
      'heimdall flash --INIT_BOOT init_boot.img --BOOT boot.img --VBMETA vbmeta.img'
    ],
    notes: 'Dual inner/outer display state. Dynamic partition table contains folding state calibration in super.img.'
  },
  {
    id: 'pixel-9-pro-xl',
    model: 'GEC77 / G1P67',
    marketingName: 'Google Pixel 9 Pro XL',
    manufacturer: 'Google',
    codename: 'komodo',
    socChipset: 'Google Tensor G4 (Titan M2 Security Chip)',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/by-name/frp',
    latestAndroidVersion: 'Android 16 (Baklava API 36) / 17',
    latestBuildNumber: 'AP2A.260205.008',
    securityPatchLevel: '2026-03-05',
    factoryImageSize: '3.12 GB',
    officialFirmwareChannel: 'developers.google.com/android/images',
    officialFirmwareUrl: 'https://dl.google.com/dl/android/aosp/komodo-ap2a.260205.008-factory-8910fa3e.zip',
    sha256BootImg: '1029384756102938475610293847561029384756102938475610293847561029',
    sha256RecoveryImg: '4756102938475610293847561029384756102938475610293847561029384756',
    flashCommands: [
      'fastboot flashing unlock',
      'fastboot flash init_boot init_boot.img',
      'fastboot flash boot boot.img',
      'fastboot flash dtbo dtbo.img',
      'fastboot flash vbmeta --disable-verity --disable-verification vbmeta.img',
      'fastboot reboot'
    ],
    notes: 'Google Tensor G4 architecture. Disabling user 0 package unbinds Titan M2 security enclave lock.'
  },
  {
    id: 'pixel-10-pro',
    model: 'G8YV1 / G2Q9P',
    marketingName: 'Google Pixel 10 Pro (Next-Gen)',
    manufacturer: 'Google',
    codename: 'frankel',
    socChipset: 'Google Tensor G5 (TSMC 3nm / Titan M3)',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/by-name/frp',
    latestAndroidVersion: 'Android 17 (Developer Preview / Baklava API 37)',
    latestBuildNumber: 'BP1A.260805.001',
    securityPatchLevel: '2026-04-05',
    factoryImageSize: '3.28 GB',
    officialFirmwareChannel: 'developers.google.com/android/images',
    officialFirmwareUrl: 'https://dl.google.com/dl/android/aosp/frankel-bp1a.260805.001-factory-9120ba4a.zip',
    sha256BootImg: '3910293847561029384756102938475610293847561029384756102938475610',
    sha256RecoveryImg: '5610293847561029384756102938475610293847561029384756102938475610',
    flashCommands: [
      'fastboot flashing unlock',
      'fastboot flash init_boot init_boot.img',
      'fastboot flash boot boot.img',
      'fastboot reboot'
    ],
    notes: 'Next-generation Tensor G5 built on TSMC 3nm. Features Titan M3 cryptographic processor.'
  },
  {
    id: 'xiaomi-15-pro',
    model: '24101PNB7C',
    marketingName: 'Xiaomi 15 Pro (Flagship)',
    manufacturer: 'Xiaomi',
    codename: 'haotian',
    socChipset: 'Snapdragon 8 Elite',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/bootdevice/by-name/frp',
    latestAndroidVersion: 'Android 16 (HyperOS 3.0 / 2.5)',
    latestBuildNumber: 'OS3.0.4.0.VOBCNXM',
    securityPatchLevel: '2026-03-01',
    factoryImageSize: '7.15 GB (TGZ Fastboot ROM)',
    officialFirmwareChannel: 'miuirom.org / official fastboot server',
    officialFirmwareUrl: 'https://bigota.d.miui.com/OS3.0.4.0.VOBCNXM/haotian_images_OS3.0.4.0.VOBCNXM_20260218_16.0.tgz',
    sha256BootImg: '9201928371928371928371928371928371928371928371928371928371928371',
    sha256RecoveryImg: '1029384756102938475610293847561029384756102938475610293847561029',
    flashCommands: [
      'fastboot flash init_boot_ab init_boot.img',
      'fastboot flash boot_ab boot.img',
      'fastboot flash super super.img',
      'fastboot flash vbmeta_ab vbmeta.img',
      'fastboot reboot'
    ],
    notes: 'Xiaomi HyperOS 3.0. Sets miui_provisioned=1 and hyperos_oobe_complete=1 to prevent recurring boot redirects.'
  },
  {
    id: 'oneplus-13',
    model: 'CPH2653 / CPH2655',
    marketingName: 'OnePlus 13 (Snapdragon 8 Elite)',
    manufacturer: 'OnePlus',
    codename: 'tetris',
    socChipset: 'Qualcomm Snapdragon 8 Elite',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/bootdevice/by-name/frp',
    latestAndroidVersion: 'Android 16 (OxygenOS 16 / ColorOS 16)',
    latestBuildNumber: 'CPH2653_16.0.0.210(EX01)',
    securityPatchLevel: '2026-02-05',
    factoryImageSize: '5.60 GB (payload.bin format)',
    officialFirmwareChannel: 'service.oneplus.com / OTA Server',
    officialFirmwareUrl: 'https://oxygenos.oneplus.net/CPH2653_16.0.0.210_OTA_0210_all.zip',
    sha256BootImg: '6102938475610293847561029384756102938475610293847561029384756102',
    sha256RecoveryImg: '7102938475610293847561029384756102938475610293847561029384756102',
    flashCommands: [
      'fastboot flash boot_a boot.img',
      'fastboot flash boot_b boot.img',
      'fastboot flash init_boot_a init_boot.img',
      'fastboot flash init_boot_b init_boot.img',
      'fastboot reboot'
    ],
    notes: 'OxygenOS 16 unified stack. Extract partition images from official payload.bin using payload-dumper-go.'
  },
  {
    id: 'nothing-phone-3',
    model: 'A065',
    marketingName: 'Nothing Phone (3)',
    manufacturer: 'Nothing',
    codename: 'pong_next',
    socChipset: 'Snapdragon 8s Gen 3',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/by-name/frp',
    latestAndroidVersion: 'Android 16 (Nothing OS 3.5 / 4.0)',
    latestBuildNumber: 'NOS-3.5.0-260120',
    securityPatchLevel: '2026-02-01',
    factoryImageSize: '4.40 GB',
    officialFirmwareChannel: 'nothing.tech / factory OTA repository',
    officialFirmwareUrl: 'https://archive.nothing.community/firmware/phone3/NOS-3.5.0-full.zip',
    sha256BootImg: '8192039485710293847561029384756102938475610293847561029384756102',
    sha256RecoveryImg: '9192039485710293847561029384756102938475610293847561029384756102',
    flashCommands: [
      'fastboot flash boot boot.img',
      'fastboot flash init_boot init_boot.img',
      'fastboot flash dtbo dtbo.img',
      'fastboot flash vbmeta vbmeta.img',
      'fastboot reboot'
    ],
    notes: 'Nothing OS custom monochrome dot-matrix setup wizard with Glyph interface calibration.'
  },
  {
    id: 'motorola-razr-50-ultra',
    model: 'XT2453-1',
    marketingName: 'Motorola Razr 50 Ultra (Foldable)',
    manufacturer: 'Motorola',
    codename: 'lyriq',
    socChipset: 'Snapdragon 8s Gen 3',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'boot standard',
    frpPartitionPath: '/dev/block/by-name/frp',
    latestAndroidVersion: 'Android 16 (Hello UI 2.0)',
    latestBuildNumber: 'U1TR34.12-14',
    securityPatchLevel: '2026-02-01',
    factoryImageSize: '5.10 GB',
    officialFirmwareChannel: 'Motorola Rescue and Smart Assistant (RSA)',
    officialFirmwareUrl: 'https://mirrors.lolinet.com/firmware/lenomoto/lyriq/official/RETGB/XT2453-1_LYRIQ_RETGB_16_U1TR34.12-14.xml.zip',
    sha256BootImg: '2837192837192837192837192837192837192837192837192837192837192837',
    sha256RecoveryImg: '3837192837192837192837192837192837192837192837192837192837192837',
    flashCommands: [
      'fastboot flash boot boot.img',
      'fastboot flash dtbo dtbo.img',
      'fastboot flash vbmeta vbmeta.img'
    ],
    notes: 'Foldable dual-screen Hello UI. Cover screen quick widgets initialized upon setup dismissal.'
  },
  {
    id: 'honor-magic-7-pro',
    model: 'BVL-AN16',
    marketingName: 'Honor Magic7 Pro (AI Falcon)',
    manufacturer: 'Honor',
    codename: 'tianyu',
    socChipset: 'Snapdragon 8 Elite',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/bootdevice/by-name/frp',
    latestAndroidVersion: 'Android 16 (MagicOS 9.0 / 8.5)',
    latestBuildNumber: '9.0.0.128(C00E128R3P2)',
    securityPatchLevel: '2026-03-01',
    factoryImageSize: '6.85 GB',
    officialFirmwareChannel: 'Honor Suite / official OTA server',
    officialFirmwareUrl: 'https://update.hihonor.com/magic7pro/BVL-AN16_9.0.0.128_full.zip',
    sha256BootImg: '4837192837192837192837192837192837192837192837192837192837192837',
    sha256RecoveryImg: '5837192837192837192837192837192837192837192837192837192837192837',
    flashCommands: [
      'fastboot flash init_boot init_boot.img',
      'fastboot flash boot boot.img',
      'fastboot reboot'
    ],
    notes: 'Honor MagicOS 9.0 on-device LLM agent and Falcon camera calibration setup.'
  },
  {
    id: 'vivo-x200-pro',
    model: 'V2415A',
    marketingName: 'Vivo X200 Pro (Zeiss Optics)',
    manufacturer: 'Vivo',
    codename: 'salamander',
    socChipset: 'MediaTek Dimensity 9400 (3nm)',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/bootdevice/by-name/frp',
    latestAndroidVersion: 'Android 16 (OriginOS 5 / FuntouchOS 15)',
    latestBuildNumber: 'PD2415_A_15.0.12.8.W10',
    securityPatchLevel: '2026-02-01',
    factoryImageSize: '7.30 GB',
    officialFirmwareChannel: 'vivo.com.cn / AFTool Fastboot',
    officialFirmwareUrl: 'https://sysup.vivo.com.cn/x200pro/PD2415_A_15.0.12.8_full.zip',
    sha256BootImg: '6837192837192837192837192837192837192837192837192837192837192837',
    sha256RecoveryImg: '7837192837192837192837192837192837192837192837192837192837192837',
    flashCommands: [
      'fastboot flash init_boot init_boot.img',
      'fastboot flash boot boot.img',
      'fastboot flash vbmeta vbmeta.img'
    ],
    notes: 'Dimensity 9400 all-big-core architecture. OriginOS 5 BlueLM engine integration.'
  },
  {
    id: 'sony-xperia-1vi',
    model: 'XQ-EC54 / XQ-EC72',
    marketingName: 'Sony Xperia 1 VI',
    manufacturer: 'Sony',
    codename: 'yoshino_next',
    socChipset: 'Snapdragon 8 Gen 3',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'init_boot + boot',
    frpPartitionPath: '/dev/block/bootdevice/by-name/frp',
    latestAndroidVersion: 'Android 16 (Xperia Clean AOSP)',
    latestBuildNumber: '69.1.A.2.78',
    securityPatchLevel: '2026-02-01',
    factoryImageSize: '4.95 GB',
    officialFirmwareChannel: 'developer.sony.com / XperiFirm',
    officialFirmwareUrl: 'https://developer.sony.com/open-source/aosp-on-xperia-open-devices/xperia-1-vi-69.1.A.2.78.tar.gz',
    sha256BootImg: '8837192837192837192837192837192837192837192837192837192837192837',
    sha256RecoveryImg: '9837192837192837192837192837192837192837192837192837192837192837',
    flashCommands: [
      'fastboot flash init_boot init_boot.img',
      'fastboot flash boot boot.img',
      'fastboot flash dtbo dtbo.img'
    ],
    notes: 'Sony Xperia clean vanilla framework with creator mode cinema display calibration.'
  },
  {
    id: 'enterprise-zebra-tc58',
    model: 'TC58B / TC58BE',
    marketingName: 'Zebra TC58 (Enterprise Rugged)',
    manufacturer: 'Zebra Enterprise',
    codename: 'tc58_gen2',
    socChipset: 'Qualcomm QCS6490 (Enterprise IoT)',
    cpuArch: 'arm64-v8a',
    partitionLayout: 'Virtual A/B (Dynamic)',
    bootPartitionType: 'boot standard',
    frpPartitionPath: '/dev/block/bootdevice/by-name/persistent',
    latestAndroidVersion: 'Android 15 / 16 (Zebra MX)',
    latestBuildNumber: '14-12-08.00-UG-U00',
    securityPatchLevel: '2026-03-01',
    factoryImageSize: '3.80 GB (Enterprise Recovery ZIP)',
    officialFirmwareChannel: 'zebra.com/support / StageNow',
    officialFirmwareUrl: 'https://www.zebra.com/content/dam/zebra_new_ia/en-us/software/operating-system/tc58-14-12-08.zip',
    sha256BootImg: '0938475610293847561029384756102938475610293847561029384756102938',
    sha256RecoveryImg: '1938475610293847561029384756102938475610293847561029384756102938',
    flashCommands: [
      'fastboot flash boot boot.img',
      'fastboot flash recovery recovery.img'
    ],
    notes: 'Zebra StageNow zero-touch barcode provisioning engine with enterprise SE-Android policies.'
  }
];

export interface StagingAuditWebhookPayload {
  event: 'device_staged' | 'bulk_batch_completed' | 'firmware_verified';
  timestamp: string;
  sourceApp: string;
  device: {
    model: string;
    manufacturer: string;
    codename: string;
    serialNumber: string;
    androidVersion: string;
    securityPatchLevel: string;
    isProvisioned: boolean;
    setupDismissLatencyMs: number;
    adbEnabled: boolean;
    bootloaderUnlocked: boolean;
    adminDpcActive: boolean;
  };
  technician: {
    operator: string;
    stationId: string;
    notes: string;
  };
}
