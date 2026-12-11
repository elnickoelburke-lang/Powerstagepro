import { 
  DeviceHardwareSpecs, 
  CompatibilityCheckItem, 
  CompatibilityReport, 
  DeviceSpecPreset,
  CheckStatus 
} from '../types';

export const MIN_SUPPORTED_API_LEVEL = 28; // Android 9.0 (Pie)
export const RECOMMENDED_API_LEVEL = 29;   // Android 10.0+
export const MIN_REQUIRED_RAM_MB = 2048;    // 2 GB
export const RECOMMENDED_RAM_MB = 3072;     // 3 GB
export const MIN_FREE_STORAGE_MB = 2048;    // 2 GB
export const RECOMMENDED_FREE_STORAGE_MB = 4096; // 4 GB
export const MIN_BATTERY_UNPLUGGED = 15;    // 15%

export const DEVICE_SPEC_PRESETS: DeviceSpecPreset[] = [
  {
    id: 'samsung-s25-ultra-flagship',
    name: 'Samsung Galaxy S25 Ultra (One UI 8.5 · Flagship)',
    description: 'Android 16 / 17 (Baklava API 36/37) · 16GB RAM · Snapdragon 8 Elite · Knox KPU 4.0',
    statusExpected: 'pass',
    specs: {
      osName: 'Android (One UI 8.5)',
      osVersion: '16.0 / 17.0',
      apiLevel: 36,
      ramMb: 16384,
      storageFreeMb: 245760,
      storageTotalMb: 524288,
      cpuArch: 'arm64-v8a',
      cpuCores: 8,
      batteryLevel: 94,
      isPluggedIn: true,
      securityPatch: '2026-03-01',
      teeAvailable: true,
    }
  },
  {
    id: 'pixel-10-pro-flagship',
    name: 'Google Pixel 10 Pro (Android 17 · Tensor G5)',
    description: 'Android 17 (API 37) · 16GB RAM · 512GB UFS 4.0 · Titan M3 Enclave',
    statusExpected: 'pass',
    specs: {
      osName: 'Android (Stock AOSP)',
      osVersion: '17.0',
      apiLevel: 37,
      ramMb: 16384,
      storageFreeMb: 368640,
      storageTotalMb: 524288,
      cpuArch: 'arm64-v8a',
      cpuCores: 8,
      batteryLevel: 91,
      isPluggedIn: true,
      securityPatch: '2026-04-05',
      teeAvailable: true,
    }
  },
  {
    id: 'pixel-flagship',
    name: 'Google Pixel 9 Pro XL / 8 Pro (Supported Flagship)',
    description: 'Android 15 / 16 · 16GB RAM · 128GB Free · arm64 · High Battery',
    statusExpected: 'pass',
    specs: {
      osName: 'Android',
      osVersion: '15.0',
      apiLevel: 35,
      ramMb: 16384,
      storageFreeMb: 131072,
      storageTotalMb: 262144,
      cpuArch: 'arm64-v8a',
      cpuCores: 8,
      batteryLevel: 88,
      isPluggedIn: true,
      securityPatch: '2026-02-05',
      teeAvailable: true,
    }
  },
  {
    id: 'samsung-midrange',
    name: 'Samsung Galaxy A-Series (Supported Mid-range)',
    description: 'Android 12 · 4GB RAM · 18GB Free · arm64 · 65% Battery',
    statusExpected: 'pass',
    specs: {
      osName: 'Android',
      osVersion: '12.0',
      apiLevel: 31,
      ramMb: 4096,
      storageFreeMb: 18432,
      storageTotalMb: 65536,
      cpuArch: 'arm64-v8a',
      cpuCores: 8,
      batteryLevel: 65,
      isPluggedIn: false,
      securityPatch: '2024-06-01',
      teeAvailable: true,
    }
  },
  {
    id: 'legacy-os-fail',
    name: 'Legacy Device (Fail: Unsupported OS Version)',
    description: 'Android 8.0 Oreo (API 26) · Incompatible framework package manager',
    statusExpected: 'fail',
    specs: {
      osName: 'Android',
      osVersion: '8.0.0',
      apiLevel: 26,
      ramMb: 4096,
      storageFreeMb: 24576,
      storageTotalMb: 65536,
      cpuArch: 'arm64-v8a',
      cpuCores: 8,
      batteryLevel: 72,
      isPluggedIn: true,
      securityPatch: '2019-02-05',
      teeAvailable: false,
    }
  },
  {
    id: 'low-ram-fail',
    name: 'Android Go Device (Fail: Low RAM < 2GB)',
    description: 'Android 13 · 1024 MB (1GB) RAM · Exceeds memory pressure threshold',
    statusExpected: 'fail',
    specs: {
      osName: 'Android',
      osVersion: '13.0',
      apiLevel: 33,
      ramMb: 1024,
      storageFreeMb: 12288,
      storageTotalMb: 32768,
      cpuArch: 'arm64-v8a',
      cpuCores: 4,
      batteryLevel: 80,
      isPluggedIn: true,
      securityPatch: '2024-01-05',
      teeAvailable: true,
    }
  },
  {
    id: 'low-storage-fail',
    name: 'Storage Exhausted (Fail: Free Storage < 2GB)',
    description: 'Android 14 · 6GB RAM · Only 1.1 GB Free internal disk space',
    statusExpected: 'fail',
    specs: {
      osName: 'Android',
      osVersion: '14.0',
      apiLevel: 34,
      ramMb: 6144,
      storageFreeMb: 1120,
      storageTotalMb: 65536,
      cpuArch: 'arm64-v8a',
      cpuCores: 8,
      batteryLevel: 92,
      isPluggedIn: true,
      securityPatch: '2024-09-01',
      teeAvailable: true,
    }
  },
  {
    id: 'critical-battery-fail',
    name: 'Critically Low Battery (Fail: < 15% Unplugged)',
    description: 'Android 14 · 8GB RAM · 11% Battery without charger connection',
    statusExpected: 'fail',
    specs: {
      osName: 'Android',
      osVersion: '14.0',
      apiLevel: 34,
      ramMb: 8192,
      storageFreeMb: 40960,
      storageTotalMb: 131072,
      cpuArch: 'arm64-v8a',
      cpuCores: 8,
      batteryLevel: 11,
      isPluggedIn: false,
      securityPatch: '2024-10-01',
      teeAvailable: true,
    }
  },
  {
    id: 'warning-specs',
    name: 'Tight Constraints (Warning: 2GB RAM & 32-bit)',
    description: 'Android 10 · 2048 MB RAM · 32-bit armeabi-v7a · 18% Battery',
    statusExpected: 'warning',
    specs: {
      osName: 'Android',
      osVersion: '10.0',
      apiLevel: 29,
      ramMb: 2048,
      storageFreeMb: 2800,
      storageTotalMb: 32768,
      cpuArch: 'armeabi-v7a',
      cpuCores: 4,
      batteryLevel: 18,
      isPluggedIn: false,
      securityPatch: '2021-08-01',
      teeAvailable: false,
    }
  }
];

export const evaluateCompatibility = (
  specs: DeviceHardwareSpecs,
  deviceModel: string = 'Target Device'
): CompatibilityReport => {
  const checks: CompatibilityCheckItem[] = [];
  const failureReasons: string[] = [];

  // 1. Operating System Version Check
  if (specs.apiLevel < MIN_SUPPORTED_API_LEVEL) {
    const msg = `Operating system Android ${specs.osVersion} (API level ${specs.apiLevel}) is unsupported. Minimum supported version is Android 9.0 (API level 28 / Pie).`;
    checks.push({
      id: 'os_version',
      label: 'Operating System Version',
      category: 'os',
      status: 'fail',
      measured: `Android ${specs.osVersion} (API ${specs.apiLevel})`,
      required: `Android 9.0+ (API 28+)`,
      message: msg,
      remediation: 'Upgrade target device firmware to Android 9.0 or higher. Android versions below 9.0 lack per-user package manager suppression and modern enterprise provisioning intents.'
    });
    failureReasons.push(`Unsupported OS version: Android ${specs.osVersion} < Android 9.0 (API 28).`);
  } else if (specs.apiLevel === MIN_SUPPORTED_API_LEVEL) {
    checks.push({
      id: 'os_version',
      label: 'Operating System Version',
      category: 'os',
      status: 'warning',
      measured: `Android ${specs.osVersion} (API ${specs.apiLevel})`,
      required: `Android 9.0+ (Recommended Android 10+)`,
      message: 'Android 9.0 (Pie) meets baseline requirement, but modern background broadcast limits apply.',
      remediation: 'Recommended to upgrade to Android 10+ for optimal Zero-Touch automation speed.'
    });
  } else {
    checks.push({
      id: 'os_version',
      label: 'Operating System Version',
      category: 'os',
      status: 'pass',
      measured: `Android ${specs.osVersion} (API ${specs.apiLevel})`,
      required: `Android 9.0+ (API 28+)`,
      message: `Verified compatible OS. Full support for Settings.Secure provisioning keys and package management.`
    });
  }

  // 2. Hardware RAM Check
  if (specs.ramMb < MIN_REQUIRED_RAM_MB) {
    const msg = `Device has ${specs.ramMb} MB RAM, which fails the minimum hardware requirement of ${MIN_REQUIRED_RAM_MB} MB (2 GB).`;
    checks.push({
      id: 'ram',
      label: 'System Memory (RAM)',
      category: 'hardware',
      status: 'fail',
      measured: `${specs.ramMb} MB (${(specs.ramMb / 1024).toFixed(1)} GB)`,
      required: `≥ ${MIN_REQUIRED_RAM_MB} MB (2.0 GB)`,
      message: msg,
      remediation: 'Devices with less than 2 GB RAM experience kernel out-of-memory (LMK) aborts during silent setup wizard package termination. Minimum 2048 MB required.'
    });
    failureReasons.push(`Hardware RAM deficit: ${specs.ramMb} MB < minimum ${MIN_REQUIRED_RAM_MB} MB.`);
  } else if (specs.ramMb < RECOMMENDED_RAM_MB) {
    checks.push({
      id: 'ram',
      label: 'System Memory (RAM)',
      category: 'hardware',
      status: 'warning',
      measured: `${specs.ramMb} MB (${(specs.ramMb / 1024).toFixed(1)} GB)`,
      required: `≥ 2048 MB (Recommended ≥ 3072 MB)`,
      message: 'Meets minimum baseline, but OEM setup wizards (Samsung One UI, HyperOS) may experience high memory usage.',
      remediation: 'Ensure heavy background services are killed prior to setup exit.'
    });
  } else {
    checks.push({
      id: 'ram',
      label: 'System Memory (RAM)',
      category: 'hardware',
      status: 'pass',
      measured: `${specs.ramMb} MB (${(specs.ramMb / 1024).toFixed(1)} GB)`,
      required: `≥ ${MIN_REQUIRED_RAM_MB} MB`,
      message: `Adequate memory headroom for high-speed package transition.`
    });
  }

  // 3. Internal Storage Free Space Check
  if (specs.storageFreeMb < MIN_FREE_STORAGE_MB) {
    const msg = `Available internal storage is ${specs.storageFreeMb} MB, which is below the minimum required ${MIN_FREE_STORAGE_MB} MB (2.0 GB).`;
    checks.push({
      id: 'storage',
      label: 'Available Internal Storage',
      category: 'hardware',
      status: 'fail',
      measured: `${(specs.storageFreeMb / 1024).toFixed(2)} GB free of ${(specs.storageTotalMb / 1024).toFixed(0)} GB`,
      required: `≥ ${(MIN_FREE_STORAGE_MB / 1024).toFixed(1)} GB free`,
      message: msg,
      remediation: 'Wipe /cache partition in Recovery Mode or remove user data to free at least 2.0 GB of storage for Android package dexopt compilation.'
    });
    failureReasons.push(`Insufficient internal storage: ${(specs.storageFreeMb / 1024).toFixed(2)} GB free < minimum 2.0 GB.`);
  } else if (specs.storageFreeMb < RECOMMENDED_FREE_STORAGE_MB) {
    checks.push({
      id: 'storage',
      label: 'Available Internal Storage',
      category: 'hardware',
      status: 'warning',
      measured: `${(specs.storageFreeMb / 1024).toFixed(2)} GB free`,
      required: `≥ 2.0 GB free (Recommended ≥ 4.0 GB)`,
      message: 'Storage space is limited. Initial user profile indexing may be constrained.',
    });
  } else {
    checks.push({
      id: 'storage',
      label: 'Available Internal Storage',
      category: 'hardware',
      status: 'pass',
      measured: `${(specs.storageFreeMb / 1024).toFixed(1)} GB free`,
      required: `≥ ${(MIN_FREE_STORAGE_MB / 1024).toFixed(1)} GB free`,
      message: 'Sufficient storage space for user profile directories and runtime dexopt.'
    });
  }

  // 4. CPU Architecture Check
  if (specs.cpuArch === 'armeabi-v7a' || specs.cpuArch === 'x86') {
    checks.push({
      id: 'cpu_arch',
      label: 'CPU Instruction Architecture',
      category: 'hardware',
      status: 'warning',
      measured: `${specs.cpuArch} (32-bit, ${specs.cpuCores} cores)`,
      required: `64-bit arm64-v8a / x86_64 recommended`,
      message: '32-bit legacy CPU architecture detected. 64-bit-only enterprise provisioning binaries cannot be executed.',
      remediation: 'Ensure only 32-bit compliant payload modules are deployed.'
    });
  } else {
    checks.push({
      id: 'cpu_arch',
      label: 'CPU Instruction Architecture',
      category: 'hardware',
      status: 'pass',
      measured: `${specs.cpuArch} (64-bit, ${specs.cpuCores} cores)`,
      required: `64-bit (arm64-v8a / x86_64)`,
      message: 'Modern 64-bit instruction set verified.'
    });
  }

  // 5. Battery Level & Power Connection Check
  if (!specs.isPluggedIn && specs.batteryLevel < MIN_BATTERY_UNPLUGGED) {
    const msg = `Battery level is critically low at ${specs.batteryLevel}% without active USB/AC power connection.`;
    checks.push({
      id: 'battery',
      label: 'Battery & Power Supply',
      category: 'power',
      status: 'fail',
      measured: `${specs.batteryLevel}% (Unplugged)`,
      required: `≥ ${MIN_BATTERY_UNPLUGGED}% or Connected to USB Charger`,
      message: msg,
      remediation: 'Plug device into a USB charger or host port. Flashing and settings alteration with low battery risks shutdown and corrupted state.'
    });
    failureReasons.push(`Battery critically low: ${specs.batteryLevel}% < minimum 15% without charger.`);
  } else if (!specs.isPluggedIn && specs.batteryLevel < 20) {
    checks.push({
      id: 'battery',
      label: 'Battery & Power Supply',
      category: 'power',
      status: 'warning',
      measured: `${specs.batteryLevel}% (Unplugged)`,
      required: `≥ 20% recommended`,
      message: 'Battery level is low. Connecting a USB cable is advised.',
      remediation: 'Connect USB cable to maintain charging during provisioning.'
    });
  } else {
    checks.push({
      id: 'battery',
      label: 'Battery & Power Supply',
      category: 'power',
      status: 'pass',
      measured: `${specs.batteryLevel}% ${specs.isPluggedIn ? '(Connected to Power)' : '(Battery OK)'}`,
      required: `≥ ${MIN_BATTERY_UNPLUGGED}% or Charging`,
      message: specs.isPluggedIn 
        ? 'Active external power connection verified. Safe from power loss.'
        : 'Sufficient battery capacity for full setup lifecycle.'
    });
  }

  // Determine overall status
  const hasFail = checks.some(c => c.status === 'fail');
  const hasWarning = checks.some(c => c.status === 'warning');

  const overallStatus: CheckStatus = hasFail ? 'fail' : hasWarning ? 'warning' : 'pass';
  const canProceed = !hasFail;

  const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  let summary = '';
  if (overallStatus === 'pass') {
    summary = 'All compatibility requirements met. Target OS version and hardware specs are verified and ready for setup wizard actions.';
  } else if (overallStatus === 'warning') {
    summary = 'Device meets baseline minimums with warnings. Setup wizard actions can proceed, but performance or architecture limitations were noted.';
  } else {
    summary = `Compatibility verification failed with ${failureReasons.length} blocking issue(s). Setup wizard actions are locked until requirements are met.`;
  }

  return {
    overallStatus,
    canProceed,
    checks,
    timestamp,
    deviceModel,
    summary,
    failureReasons
  };
};
