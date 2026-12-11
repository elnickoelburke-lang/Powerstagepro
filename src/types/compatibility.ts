export interface DeviceHardwareSpecs {
  osName: string;
  osVersion: string;
  apiLevel: number;
  ramMb: number;
  storageFreeMb: number;
  storageTotalMb: number;
  cpuArch: 'arm64-v8a' | 'x86_64' | 'armeabi-v7a' | 'x86';
  cpuCores: number;
  batteryLevel: number;
  isPluggedIn: boolean;
  securityPatch: string;
  teeAvailable: boolean;
}

export type CheckStatus = 'pass' | 'warning' | 'fail';

export interface CompatibilityCheckItem {
  id: 'os_version' | 'ram' | 'storage' | 'cpu_arch' | 'battery' | 'security';
  label: string;
  category: 'os' | 'hardware' | 'power';
  status: CheckStatus;
  measured: string;
  required: string;
  message: string;
  remediation?: string;
}

export interface CompatibilityReport {
  overallStatus: CheckStatus;
  canProceed: boolean;
  checks: CompatibilityCheckItem[];
  timestamp: string;
  deviceModel: string;
  summary: string;
  failureReasons: string[];
}

export interface DeviceSpecPreset {
  id: string;
  name: string;
  description: string;
  statusExpected: CheckStatus;
  specs: DeviceHardwareSpecs;
}
