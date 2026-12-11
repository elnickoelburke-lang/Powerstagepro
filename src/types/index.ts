export type DeviceBootState = 
  | 'powered_off' 
  | 'bootloader' 
  | 'boot_animating' 
  | 'boot_detected' 
  | 'setup_wizard' 
  | 'staging' 
  | 'home_screen'
  | 'boot_loop'
  | 'recovery'
  | 'fastboot';

export type SetupWizardStep = 
  | 'welcome' 
  | 'language' 
  | 'wifi' 
  | 'updates' 
  | 'copy_data' 
  | 'google_account' 
  | 'pin_biometrics' 
  | 'google_services' 
  | 'carrier_setup' 
  | 'finishing';

export type WizardExitTriggerType = 'startup_immediate' | 'time_interval' | 'app_launch';

export interface WizardExitTriggerConfig {
  type: WizardExitTriggerType;
  intervalSeconds: number; // e.g. 300 for 5 minutes
  triggerAppPackage: string; // e.g. 'com.android.chrome'
  triggerAppName?: string; // e.g. 'Google Chrome'
  autoHomeOnExit: boolean;
  notifyOnExit: boolean;
}

export interface CustomWizardTarget {
  id: string;
  packageName: string;
  friendlyName: string;
  manufacturer: string;
  isEnabled: boolean;
  isDefault?: boolean;
  description?: string;
  secondaryPackages?: string[];
  addedAt: string;
}

export interface OEMProfile {
  id: string;
  name: string;
  manufacturer: string;
  setupPackage: string;
  secondaryPackages: string[];
  launcherPackage: string;
  provisionSettings: {
    namespace: 'global' | 'secure' | 'system';
    key: string;
    value: string;
  }[];
  customNotes: string;
}

export type OEMProfileCategory = 
  | 'Enterprise Rugged & POS' 
  | 'Flagship Consumer' 
  | 'Automotive & Kiosk' 
  | 'Gaming & Specialized' 
  | 'Regional & Carrier' 
  | 'Legacy & Embedded';

export interface ExpandedOEMProfile extends OEMProfile {
  category?: OEMProfileCategory;
  targetRegions?: string[];
  androidVersions?: string[];
  versionTag?: string;
  verifiedCompatibility?: 'VERIFIED_GOLD' | 'COMMUNITY_TESTED' | 'EXPERIMENTAL';
  packageFingerprint?: string;
  downloadCount?: number;
  lastUpdated?: string;
  isCustom?: boolean;
}

export interface OEMProfileRegistryManifest {
  registryVersion: string;
  registryName: string;
  maintainer: string;
  lastUpdated: string;
  schemaVersion: string;
  signatureAlgorithm: string;
  registrySha256: string;
  totalProfiles: number;
  categories: OEMProfileCategory[];
  profiles: ExpandedOEMProfile[];
}

export interface TelemetryEvent {
  id: string;
  timestamp: string;
  elapsedMs: number;
  level: 'info' | 'success' | 'warn' | 'action';
  source: 'Device' | 'BootWatcher' | 'WebUSB' | 'UserDecision';
  message: string;
  command?: string;
}

export interface USBEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
  packetSize?: number;
}

export interface USBAlternateInterface {
  alternateSetting: number;
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  endpoints: USBEndpoint[];
}

export interface USBInterface {
  interfaceNumber: number;
  claimed: boolean;
  alternates: USBAlternateInterface[];
}

export interface USBConfiguration {
  configurationValue: number;
  interfaces: USBInterface[];
}

export interface USBInTransferResult {
  data?: DataView;
  status: 'ok' | 'stall' | 'babble';
}

export interface USBOutTransferResult {
  bytesWritten: number;
  status: 'ok' | 'stall';
}

export interface USBDevice {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  serialNumber?: string;
  configuration?: USBConfiguration | null;
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (configurationValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  releaseInterface: (interfaceNumber: number) => Promise<void>;
  transferIn: (endpointNumber: number, length: number) => Promise<USBInTransferResult>;
  transferOut: (endpointNumber: number, data: Uint8Array | ArrayBuffer | any) => Promise<USBOutTransferResult>;
}

export interface USBConnectionEvent extends Event {
  device: USBDevice;
}

declare global {
  interface Navigator {
    usb?: {
      getDevices(): Promise<USBDevice[]>;
      requestDevice(options: { filters: Array<{ vendorId?: number; productId?: number; classCode?: number; subclassCode?: number; protocolCode?: number }> }): Promise<USBDevice>;
      addEventListener(type: string, listener: (event: any) => void): void;
      removeEventListener(type: string, listener: (event: any) => void): void;
    };
  }
}

export interface ConnectedUsbDevice {
  device: USBDevice | null;
  productName: string;
  manufacturerName: string;
  vendorId: number;
  productId: number;
  serialNumber?: string;
  status: 'connected' | 'listening' | 'boot_detected' | 'idle' | 'paired_unclaimed' | 'interface_locked' | 'unauthorized';
  diagnosticNote?: string;
}

export interface ConfirmationDialogState {
  isOpen: boolean;
  deviceName: string;
  bootTimestamp: string;
  source: 'physical_webusb' | 'daemon';
  oemProfile: OEMProfile;
  autoExitCountdown?: number | null;
  compatibilityReport?: import('./compatibility').CompatibilityReport;
}

export interface DeviceAdminState {
  isActive: boolean;
  isDeviceOwner: boolean;
  componentName: string;
  grantedAt?: string;
  hiddenPackages: string[];
  autoDismissOnBoot: boolean;
}

export interface DeviceDeveloperState {
  isAdbEnabled: boolean;
  isAdbAuthorized: boolean;
  isOemUnlockAllowed: boolean;
  isBootloaderUnlocked: boolean;
  lastFlashedPartition?: string;
  lastFlashTimestamp?: string;
}

export * from './compatibility';
export * from './iap';
export * from './bulk';
export * from './security';


