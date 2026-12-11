/**
 * WebADB Protocol Definitions & USB Hardware Filters
 * Implements ADB (Android Debug Bridge) packet structures and protocol constants
 * for WebUSB client connections directly within Chromium browsers.
 */

// Standard ADB USB Class, Subclass, and Protocol
export const ADB_USB_CLASS = 0xff; // Vendor Specific
export const ADB_USB_SUBCLASS = 0x42; // Android ADB Subclass
export const ADB_USB_PROTOCOL = 0x01; // ADB Protocol

// Common Android Manufacturer Vendor IDs for WebUSB Filtering
export const ANDROID_VENDOR_IDS = [
  { vendorId: 0x18d1, name: 'Google (Pixel / Nexus / AOSP)' },
  { vendorId: 0x04e8, name: 'Samsung Electronics' },
  { vendorId: 0x22b8, name: 'Motorola Mobility' },
  { vendorId: 0x1782, name: 'Unisoc / Spreadtrum (Moto E13 / T606 ODM)' },
  { vendorId: 0x17ef, name: 'Lenovo / Motorola ODM' },
  { vendorId: 0x2717, name: 'Xiaomi / Redmi / POCO' },
  { vendorId: 0x2a70, name: 'OnePlus' },
  { vendorId: 0x22d9, name: 'OPPO / Realme' },
  { vendorId: 0x0fce, name: 'Sony Mobile' },
  { vendorId: 0x1004, name: 'LG Electronics' },
  { vendorId: 0x0bb4, name: 'HTC' },
  { vendorId: 0x12d1, name: 'Huawei / Honor' },
  { vendorId: 0x05e0, name: 'Zebra / Symbol Technologies (TC51/TC56/TC7x)' },
  { vendorId: 0x0a5f, name: 'Zebra Technologies Corp.' },
  { vendorId: 0x2b4c, name: 'Vivo' },
  { vendorId: 0x0e8d, name: 'MediaTek Device' },
  { vendorId: 0x05c6, name: 'Qualcomm Reference Device' },
];

export const WEB_ADB_USB_FILTERS = [
  { classCode: ADB_USB_CLASS, subclassCode: ADB_USB_SUBCLASS, protocolCode: ADB_USB_PROTOCOL },
  ...ANDROID_VENDOR_IDS.map((v) => ({
    vendorId: v.vendorId,
  })),
];

// ADB Packet Command Constants (ASCII 4-byte integers)
export const ADB_COMMANDS = {
  SYNC: 0x434e5953, // "SYNC"
  CNXN: 0x4e584e43, // "CNXN" - Connection Handshake
  AUTH: 0x48545541, // "AUTH" - RSA Authentication
  OPEN: 0x4e45504f, // "OPEN" - Open Stream Service (shell, sync, etc.)
  OKAY: 0x59414b4f, // "OKAY" - Acknowledge
  CLSE: 0x45534c43, // "CLSE" - Close Stream
  WRTE: 0x45545257, // "WRTE" - Write Payload
};

export const ADB_AUTH_TYPES = {
  TOKEN: 1,
  SIGNATURE: 2,
  RSAPUBLICKEY: 3,
};

export interface WebAdbDeviceInfo {
  productName: string;
  manufacturerName: string;
  serialNumber: string;
  model: string;
  androidVersion: string;
  apiLevel: number;
  buildId: string;
  selinuxStatus: 'Enforcing' | 'Permissive';
  batteryLevel: number;
  isProvisioned: boolean;
  setupPackage: string;
}

export interface AdbLogcatEntry {
  id: string;
  timestamp: string;
  pid: number;
  tid: number;
  level: 'V' | 'D' | 'I' | 'W' | 'E' | 'F';
  tag: string;
  message: string;
}

export interface AdbPackageInfo {
  packageName: string;
  isSystem: boolean;
  isEnabled: boolean;
  installer?: string;
  versionCode?: number;
}

/**
 * Host ADB Server Daemon Conflict Helper
 * When a local host adb server daemon (127.0.0.1:5037) has claimed the USB interface,
 * WebUSB cannot claimInterface(). This utility diagnoses and produces resolution commands.
 */
export function checkAdbInterfaceClaimError(error: any): { isConflict: boolean; resolutionCmd: string; advice: string } {
  const msg = (error?.message || '').toLowerCase();
  const isConflict = msg.includes('claiminterface') || msg.includes('access denied') || msg.includes('busy') || msg.includes('unable to claim') || msg.includes('transferout');
  return {
    isConflict,
    resolutionCmd: 'adb kill-server',
    advice: isConflict
      ? 'A local host ADB daemon (or another software process) is holding the USB interface. Run "adb kill-server" in your terminal to release the device for WebUSB.'
      : 'Device connection error: Ensure USB debugging is enabled and the RSA prompt is approved on the phone screen.'
  };
}
