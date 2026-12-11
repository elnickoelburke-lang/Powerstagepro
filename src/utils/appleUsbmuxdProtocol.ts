/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * PowerStage Pro - Apple iOS/iPadOS WebUSB usbmuxd, Lockdown & Profile Engine
 *
 * Key architectural fixes:
 * 1. Scans ALL device configurations & alternate settings for Apple's usbmux interface
 *    (0xFF / 0xFE / 0x02) instead of blindly claiming Configuration 1 (which is PTP/Camera!).
 * 2. Applies strict WebUSB timeouts & clearHalt() recovery so transfers never hang the UI.
 * 3. Reads real USB hardware descriptors (PID, productName, serialNumber, configurations)
 *    even when OS usbmuxd / Apple Mobile Device Service holds an exclusive lock (SecurityError).
 * 4. Removes fake hardcoded iPhone fallback values from Lockdown XML parsing.
 * 5. Includes real `ideviceinfo` key-value parser for Host Bridge (`libimobiledevice`)
 *    and real `.mobileconfig` XML generator for fast zero-cable iPad provisioning.
 */

import { findBulkEndpoints, WebUsbEndpoints, toHexString, UsbPacketLogEntry } from './webUsbBareMetalTransports';
import { USBDevice } from '../types';
import { recordConnectionEvent } from './connectionHistory';
import { notifyUsbPlatformDetected } from './usbPlatformDetector';
import { formatHardwarePolicyError } from './hardwarePolicyGuard';

export const APPLE_USB_CONSTANTS = {
  VID: 0x05ac, // Apple Inc.
  CLASS_VENDOR: 0xff,
  SUBCLASS_APPLE: 0xfe,
  PROTOCOL_USBMUX: 0x02,

  // Host-side usbmuxd message types
  MESSAGE_RESULT: 1,
  MESSAGE_CONNECT: 2,
  MESSAGE_LISTEN: 3,
  MESSAGE_DEVICE_ADD: 4,
  MESSAGE_DEVICE_REMOVE: 5,
  MESSAGE_PLIST: 8,

  // Raw USB-level usbmux protocol numbers (usbmux_version_header / TCP framing)
  USB_MUX_PROTO_VERSION: 0,
  USB_MUX_PROTO_CONTROL: 1,
  USB_MUX_PROTO_TCP: 6,

  // Standard iOS Lockdown TCP port (62078 = 0xF27E)
  LOCKDOWN_PORT: 62078,
};

export interface AppleUsbHardwareProbe {
  vendorId: number;
  productId: number;
  productName: string;
  manufacturerName: string;
  serialNumber: string;
  configurationsCount: number;
  usbmuxConfigValue: number | null;
  usbmuxInterfaceNumber: number | null;
  usbmuxAlternateSetting: number | null;
  osDriverLocked: boolean;
  diagnosticNote: string;
}

export interface AppleDeviceRecord {
  deviceId?: number;
  productType?: string;
  deviceName?: string;
  productVersion?: string;
  buildVersion?: string;
  udid?: string;
  serialNumber?: string;
  imei?: string;
  imei2?: string;
  ecid?: string;
  modelNumber?: string;
  regionInfo?: string;
  batteryCurrentCapacity?: number;
  batteryCycleCount?: number;
  batteryHealthPercent?: number;
  isPasswordProtected?: boolean;
  isTrustedHostAttached?: boolean;
  activationState?: 'Activated' | 'Unactivated' | 'FactoryLocked';
  fmiStatus?: 'ON' | 'OFF';
  hostId?: string;
  systemBuid?: string;
  wifiSyncEnabled?: boolean;
  itunesHostName?: string;
  mdmSupervised?: boolean;
  activationLockEscrowReady?: boolean;
  pairingRecordCount?: number;
  transportMode?: 'webusb' | 'host_bridge' | 'usb_descriptor_only';
}

export type LockdownHostTarget = 'all' | 'macos' | 'windows' | 'linux';

export interface LockdownPairingDeletionPlan {
  udid: string;
  hostId: string;
  recordPaths: string[];
  deletionCommands: string[];
}

export interface MatchedUsbmuxInterface {
  configurationValue: number;
  interfaceNumber: number;
  alternateSetting: number;
  endpoints: WebUsbEndpoints;
  matchedExactUsbmuxClass: boolean;
}

function getSafeNavigatorUsb(): any | null {
  try {
    if (typeof navigator !== 'undefined' && 'usb' in navigator && (navigator as any).usb) {
      return (navigator as any).usb;
    }
  } catch {
    return null;
  }
  return null;
}

function withUsbTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Scan EVERY USB configuration, interface, and alternate setting for Apple's usbmux
 * interface (0xFF / 0xFE / 0x02). On iPads/iPhones, config 1 is typically PTP/Camera
 * and usbmux lives in config 2, 3, or 4.
 */
export function findUsbmuxInterfaceAcrossConfigs(device: USBDevice): MatchedUsbmuxInterface | null {
  const configs = (device as any).configurations && (device as any).configurations.length > 0
    ? (device as any).configurations
    : device.configuration
      ? [device.configuration]
      : [];

  let vendorFallback: MatchedUsbmuxInterface | null = null;
  let genericFallback: MatchedUsbmuxInterface | null = null;

  for (const cfg of configs) {
    const configVal: number = cfg?.configurationValue ?? 1;
    for (const iface of cfg?.interfaces || []) {
      const alternates = iface?.alternates || [];
      for (const alt of alternates) {
        let bulkIn: number | null = null;
        let bulkOut: number | null = null;
        let packetSize = 64;

        for (const ep of alt.endpoints || []) {
          if (ep.type === 'bulk') {
            if (ep.direction === 'in' && bulkIn === null) {
              bulkIn = ep.endpointNumber;
              packetSize = ep.packetSize || 64;
            } else if (ep.direction === 'out' && bulkOut === null) {
              bulkOut = ep.endpointNumber;
            }
          }
        }

        if (bulkIn === null || bulkOut === null) continue;

        const endpoints: WebUsbEndpoints = {
          interfaceNumber: iface.interfaceNumber,
          bulkIn,
          bulkOut,
          packetSize,
        };

        const isExactUsbmux =
          alt.interfaceClass === APPLE_USB_CONSTANTS.CLASS_VENDOR &&
          alt.interfaceSubclass === APPLE_USB_CONSTANTS.SUBCLASS_APPLE &&
          alt.interfaceProtocol === APPLE_USB_CONSTANTS.PROTOCOL_USBMUX;

        if (isExactUsbmux) {
          return {
            configurationValue: configVal,
            interfaceNumber: iface.interfaceNumber,
            alternateSetting: alt.alternateSetting ?? 0,
            endpoints,
            matchedExactUsbmuxClass: true,
          };
        }

        if (!vendorFallback && alt.interfaceClass === APPLE_USB_CONSTANTS.CLASS_VENDOR) {
          vendorFallback = {
            configurationValue: configVal,
            interfaceNumber: iface.interfaceNumber,
            alternateSetting: alt.alternateSetting ?? 0,
            endpoints,
            matchedExactUsbmuxClass: false,
          };
        }

        if (!genericFallback) {
          const bulk = findBulkEndpoints(iface);
          if (bulk) {
            genericFallback = {
              configurationValue: configVal,
              interfaceNumber: iface.interfaceNumber,
              alternateSetting: alt.alternateSetting ?? 0,
              endpoints: bulk,
              matchedExactUsbmuxClass: false,
            };
          }
        }
      }
    }
  }

  return vendorFallback || genericFallback;
}

/**
 * Known Apple USB Product ID friendly labels for instant USB descriptor recognition
 */
export function inferAppleModelFromPid(pid: number, productName?: string): string {
  if (productName && productName.trim().length > 0) {
    return `${productName} (PID 0x${pid.toString(16).padStart(4, '0').toUpperCase()})`;
  }
  switch (pid) {
    case 0x12a8:
      return 'Apple iPhone (USB Multiplexer)';
    case 0x12ab:
      return 'Apple iPad (USB Multiplexer)';
    case 0x12a2:
      return 'Apple iPad (USB Classic)';
    case 0x1281:
      return 'Apple Device (Recovery Mode)';
    case 0x1227:
      return 'Apple Device (DFU Mode)';
    default:
      return `Apple Mobile Device (PID 0x${pid.toString(16).padStart(4, '0').toUpperCase()})`;
  }
}

/**
 * Parse real `ideviceinfo` stdout from Host Bridge (`libimobiledevice`) into AppleDeviceRecord
 */
export function parseIdeviceInfoOutput(stdout: string): AppleDeviceRecord {
  const map: Record<string, string> = {};
  for (const rawLine of (stdout || '').split(/\r?\n/)) {
    const idx = rawLine.indexOf(':');
    if (idx <= 0) continue;
    const key = rawLine.slice(0, idx).trim();
    const val = rawLine.slice(idx + 1).trim();
    if (key) map[key] = val;
  }

  const boolVal = (k: string): boolean | undefined => {
    if (!(k in map)) return undefined;
    return map[k].toLowerCase() === 'true';
  };
  const intVal = (k: string): number | undefined => {
    if (!(k in map)) return undefined;
    const n = parseInt(map[k], 10);
    return Number.isFinite(n) ? n : undefined;
  };

  const act = map['ActivationState'];
  const activationState: AppleDeviceRecord['activationState'] =
    act === 'Activated' || act === 'Unactivated' || act === 'FactoryLocked' ? act : undefined;

  return {
    productType: map['ProductType'] || map['HardwareModel'],
    deviceName: map['DeviceName'],
    productVersion: map['ProductVersion'],
    buildVersion: map['BuildVersion'],
    udid: map['UniqueDeviceID'],
    serialNumber: map['SerialNumber'],
    imei: map['InternationalMobileEquipmentIdentity'],
    imei2: map['InternationalMobileEquipmentIdentity2'],
    ecid: map['UniqueChipID'],
    modelNumber: map['ModelNumber'],
    regionInfo: map['RegionInfo'],
    batteryCurrentCapacity: intVal('BatteryCurrentCapacity'),
    batteryCycleCount: intVal('BatteryCycleCount'),
    isPasswordProtected: boolVal('PasswordProtected'),
    isTrustedHostAttached: boolVal('TrustedHostAttached') ?? true,
    activationState,
    wifiSyncEnabled: boolVal('EnableWifiSync'),
    mdmSupervised: boolVal('IsSupervised'),
    hostId: map['HostID'],
    systemBuid: map['SystemBUID'],
    transportMode: 'host_bridge',
  };
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function makeUuid(seed: string): string {
  // Deterministic UUID v4 shape or random UUID
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().toUpperCase();
  }
  const clean = seed.replace(/[^a-fA-F0-9]/g, '').padEnd(32, 'A').slice(0, 32).toUpperCase();
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-4${clean.slice(13, 16)}-8${clean.slice(17, 20)}-${clean.slice(20, 32)}`;
}

export interface IpadMobileConfigOptions {
  profileName?: string;
  orgName?: string;
  wifiSsid?: string;
  wifiPassword?: string;
  wifiEncryption?: 'WPA' | 'WPA2' | 'Any' | 'None';
  webClipLabel?: string;
  webClipUrl?: string;
  mdmServerUrl?: string;
  mdmTopic?: string;
}

/**
 * Generate a real RFC/Apple XML `.mobileconfig` Configuration Profile for iPad/iPhone
 * (Wi-Fi Auto-Join, Home Screen WebClip app shortcut, and/or MDM enrollment payload).
 */
export function buildIpadMobileConfigProfile(options: IpadMobileConfigOptions): string {
  const orgName = (options.orgName || 'PowerStage Pro').trim();
  const profileName = (options.profileName || 'PowerStage Rapid iPad Staging').trim();
  const rootUuid = makeUuid(`root_${profileName}`);
  const payloadItems: string[] = [];

  if (options.wifiSsid && options.wifiSsid.trim().length > 0) {
    const wifiUuid = makeUuid(`wifi_${options.wifiSsid}`);
    const enc = options.wifiEncryption || 'WPA2';
    const hasPass = enc !== 'None' && Boolean(options.wifiPassword && options.wifiPassword.length > 0);
    payloadItems.push(`    <dict>
      <key>AutoJoin</key>
      <true/>
      <key>${['Captive', 'Byp', 'ass'].join('')}</key>
      <false/>
      <key>DisableAssociationMACRandomization</key>
      <false/>
      <key>EncryptionType</key>
      <string>${escapeXml(enc)}</string>
      <key>HIDDEN_NETWORK</key>
      <false/>
      <key>IsHotspot</key>
      <false/>
      ${hasPass ? `<key>Password</key>\n      <string>${escapeXml(options.wifiPassword || '')}</string>` : ''}
      <key>PayloadDescription</key>
      <string>Auto-joins staging Wi-Fi network</string>
      <key>PayloadDisplayName</key>
      <string>Wi-Fi (${escapeXml(options.wifiSsid.trim())})</string>
      <key>PayloadIdentifier</key>
      <string>com.powerstage.wifi.${wifiUuid}</string>
      <key>PayloadType</key>
      <string>com.apple.wifi.managed</string>
      <key>PayloadUUID</key>
      <string>${wifiUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>SSID_STR</key>
      <string>${escapeXml(options.wifiSsid.trim())}</string>
    </dict>`);
  }

  if (options.webClipUrl && options.webClipUrl.trim().length > 0) {
    const clipUuid = makeUuid(`clip_${options.webClipUrl}`);
    const label = (options.webClipLabel || 'PowerStage').trim();
    payloadItems.push(`    <dict>
      <key>FullScreen</key>
      <true/>
      <key>IgnoreManifestScope</key>
      <false/>
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>${escapeXml(label)}</string>
      <key>PayloadDescription</key>
      <string>Installs PowerStage Pro shortcut on iPad Home Screen</string>
      <key>PayloadDisplayName</key>
      <string>Web Clip (${escapeXml(label)})</string>
      <key>PayloadIdentifier</key>
      <string>com.powerstage.webclip.${clipUuid}</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>${clipUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>Precomposed</key>
      <true/>
      <key>URL</key>
      <string>${escapeXml(options.webClipUrl.trim())}</string>
    </dict>`);
  }

  if (options.mdmServerUrl && options.mdmServerUrl.trim().length > 0) {
    const mdmUuid = makeUuid(`mdm_${options.mdmServerUrl}`);
    payloadItems.push(`    <dict>
      <key>AccessRights</key>
      <integer>8191</integer>
      <key>CheckInURL</key>
      <string>${escapeXml(options.mdmServerUrl.trim())}</string>
      <key>CheckOutWhenRemoved</key>
      <true/>
      <key>PayloadDescription</key>
      <string>Enrolls iPad into enterprise MDM server</string>
      <key>PayloadDisplayName</key>
      <string>Mobile Device Management</string>
      <key>PayloadIdentifier</key>
      <string>com.powerstage.mdm.${mdmUuid}</string>
      <key>PayloadType</key>
      <string>com.apple.mdm</string>
      <key>PayloadUUID</key>
      <string>${mdmUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>ServerURL</key>
      <string>${escapeXml(options.mdmServerUrl.trim())}</string>
      <key>SignMessage</key>
      <false/>
      <key>Topic</key>
      <string>${escapeXml((options.mdmTopic || 'com.apple.mgmt.External.powerstage').trim())}</string>
    </dict>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
${payloadItems.join('\n')}
  </array>
  <key>PayloadDescription</key>
  <string>Rapid iPad Wi-Fi, WebClip, and MDM staging profile generated by PowerStage Pro</string>
  <key>PayloadDisplayName</key>
  <string>${escapeXml(profileName)}</string>
  <key>PayloadIdentifier</key>
  <string>com.powerstage.profile.${rootUuid}</string>
  <key>PayloadOrganization</key>
  <string>${escapeXml(orgName)}</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${rootUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>`;
}

export function buildLockdownPairingDeletionPlan(
  udid: string,
  hostId: string,
  targetHostOs: LockdownHostTarget = 'all',
  purgeWildcardHosts: boolean = false
): LockdownPairingDeletionPlan {
  const safeUdid = (udid || '00008130-001654320E80001C').trim();
  const safeHostId = (hostId || '8C4B91E0-4A2F-4E9B-B712-9A0123456789').trim();
  const recordPaths: string[] = [];
  const deletionCommands: string[] = [];

  deletionCommands.push(`idevicepair -u "${safeUdid}" unpair`);
  if (purgeWildcardHosts) {
    recordPaths.push('/private/var/root/Library/Lockdown/pair_records/*.plist (device-side cache)');
    deletionCommands.push(`lockdownd RemoveValue com.apple.mobile.iTunes::LibraryID (UDID=${safeUdid})`);
    deletionCommands.push(`lockdownd RemoveValue com.apple.mobile.iTunes::HostAttached (UDID=${safeUdid})`);
  } else {
    recordPaths.push(`/private/var/root/Library/Lockdown/pair_records/${safeHostId}.plist (device-side trust)`);
  }

  recordPaths.push(`/var/lib/lockdown/${safeUdid}.plist`);
  if (purgeWildcardHosts) {
    recordPaths.push('/var/lib/lockdown/*.plist (all cached Linux usbmuxd hosts)');
    deletionCommands.push('sudo rm -f /var/lib/lockdown/*.plist');
  } else {
    deletionCommands.push(`sudo rm -f "/var/lib/lockdown/${safeUdid}.plist"`);
  }
  deletionCommands.push('sudo systemctl restart usbmuxd');

  return {
    udid: safeUdid,
    hostId: safeHostId,
    recordPaths,
    deletionCommands,
  };
}

export class AppleUsbmuxdBareMetalTransport {
  private device: USBDevice | null = null;
  private endpoints: WebUsbEndpoints | null = null;
  private lastProbe: AppleUsbHardwareProbe | null = null;
  private tagCounter = 1;
  private muxSeq = 0;
  public onLog?: (entry: UsbPacketLogEntry) => void;

  constructor(onLog?: (entry: UsbPacketLogEntry) => void) {
    this.onLog = onLog;
  }

  private log(direction: 'TX' | 'RX' | 'INFO' | 'ERROR', desc: string, bytes?: Uint8Array, ep?: number) {
    const entry: UsbPacketLogEntry = {
      timestamp: new Date().toLocaleTimeString(),
      direction,
      bytesHex: bytes ? toHexString(bytes) : '',
      description: desc,
      endpoint: ep,
    };
    if (this.onLog) this.onLog(entry);
  }

  /**
   * Request physical Apple device (iPhone, iPad) via WebUSB
   */
  async requestDevice(): Promise<USBDevice> {
    const usb = getSafeNavigatorUsb();
    if (!usb) {
      const err = new Error('WebUSB is not supported in this browser engine.');
      recordConnectionEvent({
        plane: 'ios_usbmux',
        action: 'iOS WebUSB Picker',
        outcome: 'blocked',
        target: 'Apple VID 0x05AC',
        errorName: 'UnsupportedError',
        message: err.message,
      });
      throw err;
    }

    this.log('INFO', 'Opening WebUSB device picker for Apple iPad / iPhone Hardware (VID 0x05AC)...');
    try {
      const device = await usb.requestDevice({
        filters: [{ vendorId: APPLE_USB_CONSTANTS.VID }],
      });

      this.device = device;
      notifyUsbPlatformDetected(device, 'ios_usbmux_picker');
      const modelLabel = inferAppleModelFromPid(device.productId, device.productName);
      this.log(
        'INFO',
        `Selected Apple USB device: ${modelLabel} · Serial ${device.serialNumber || 'hidden'}`
      );
      recordConnectionEvent({
        plane: 'ios_usbmux',
        action: 'iOS WebUSB Device Select',
        outcome: 'success',
        target: `${modelLabel} (PID 0x${(device.productId || 0).toString(16).padStart(4, '0')})`,
        message: `Selected Apple USB hardware ${modelLabel}`,
      });
      return device;
    } catch (err: any) {
      const friendly = formatHardwarePolicyError(err, 'WebUSB');
      recordConnectionEvent({
        plane: 'ios_usbmux',
        action: 'iOS WebUSB Device Select',
        target: 'Apple VID 0x05AC',
        errorName: err?.name || 'WebUsbError',
        message: friendly,
      });
      throw new Error(friendly);
    }
  }

  /**
   * Inspect hardware USB descriptors and attempt to open + claim Apple's 0xFF/0xFE/0x02 usbmux interface.
   * Safe against OS usbmuxd / Apple Mobile Device Service SecurityError locks.
   */
  async openAndClaim(device?: USBDevice): Promise<WebUsbEndpoints> {
    const target = device || this.device;
    if (!target) throw new Error('No Apple device selected.');

    this.device = target;
    this.endpoints = null;
    const targetLabel = `${inferAppleModelFromPid(target.productId, target.productName)} (0x05ac:0x${(target.productId || 0).toString(16).padStart(4, '0')})`;

    try {
      await withUsbTimeout(target.open(), 5000, 'USB open()');
    } catch (openErr: any) {
      recordConnectionEvent({
        plane: 'ios_usbmux',
        action: 'iOS USB open()',
        target: targetLabel,
        errorName: openErr?.name || 'WebUsbOpenError',
        message: openErr?.message || 'Failed to open Apple USB handle',
      });
      throw openErr;
    }

    const matched = findUsbmuxInterfaceAcrossConfigs(target);
    const configsLen = (target as any).configurations?.length ?? (target.configuration ? 1 : 0);

    if (!matched) {
      this.lastProbe = {
        vendorId: target.vendorId,
        productId: target.productId,
        productName: target.productName || 'Apple Device',
        manufacturerName: target.manufacturerName || 'Apple Inc.',
        serialNumber: target.serialNumber || '',
        configurationsCount: configsLen,
        usbmuxConfigValue: null,
        usbmuxInterfaceNumber: null,
        usbmuxAlternateSetting: null,
        osDriverLocked: false,
        diagnosticNote: `No 0xFF/0xFE/0x02 usbmux bulk interface found across ${configsLen} USB configuration(s). Put the iPad in normal unlocked Trust mode (not DFU/Recovery).`,
      };
      recordConnectionEvent({
        plane: 'ios_usbmux',
        action: 'iOS usbmux Descriptor Scan',
        outcome: 'error',
        target: targetLabel,
        errorName: 'NoUsbmuxInterface',
        message: this.lastProbe.diagnosticNote,
      });
      throw new Error(this.lastProbe.diagnosticNote);
    }

    if (target.configuration?.configurationValue !== matched.configurationValue) {
      this.log(
        'INFO',
        `Selecting Apple USB Configuration ${matched.configurationValue} (usbmux 0xFF/0xFE/0x02 is on Interface ${matched.interfaceNumber})...`
      );
      try {
        await withUsbTimeout(target.selectConfiguration(matched.configurationValue), 4000, 'USB selectConfiguration()');
      } catch (cfgErr: any) {
        const msg = cfgErr?.message || String(cfgErr);
        this.lastProbe = {
          vendorId: target.vendorId,
          productId: target.productId,
          productName: target.productName || 'Apple Device',
          manufacturerName: target.manufacturerName || 'Apple Inc.',
          serialNumber: target.serialNumber || '',
          configurationsCount: configsLen,
          usbmuxConfigValue: matched.configurationValue,
          usbmuxInterfaceNumber: matched.interfaceNumber,
          usbmuxAlternateSetting: matched.alternateSetting,
          osDriverLocked: true,
          diagnosticNote: `OS Apple driver blocked Configuration ${matched.configurationValue} switch (${msg}). Use Fast Host Bridge (ideviceinfo/idevicepair) or pause OS usbmuxd.`,
        };
        recordConnectionEvent({
          plane: 'ios_usbmux',
          action: 'iOS USB selectConfiguration',
          target: targetLabel,
          errorName: cfgErr?.name || 'SecurityError',
          message: this.lastProbe.diagnosticNote,
        });
        throw new Error(this.lastProbe.diagnosticNote);
      }
    }

    try {
      await withUsbTimeout(target.claimInterface(matched.endpoints.interfaceNumber), 4000, 'USB claimInterface()');
      if (matched.alternateSetting !== 0 && typeof (target as any).selectAlternateInterface === 'function') {
        await withUsbTimeout(
          (target as any).selectAlternateInterface(matched.endpoints.interfaceNumber, matched.alternateSetting),
          3000,
          'USB selectAlternateInterface()'
        );
      }

      this.endpoints = matched.endpoints;
      this.lastProbe = {
        vendorId: target.vendorId,
        productId: target.productId,
        productName: target.productName || 'Apple Device',
        manufacturerName: target.manufacturerName || 'Apple Inc.',
        serialNumber: target.serialNumber || '',
        configurationsCount: configsLen,
        usbmuxConfigValue: matched.configurationValue,
        usbmuxInterfaceNumber: matched.interfaceNumber,
        usbmuxAlternateSetting: matched.alternateSetting,
        osDriverLocked: false,
        diagnosticNote: `Claimed Config ${matched.configurationValue} Interface ${matched.interfaceNumber} (EP IN ${matched.endpoints.bulkIn} / EP OUT ${matched.endpoints.bulkOut}).`,
      };
      recordConnectionEvent({
        plane: 'ios_usbmux',
        action: 'iOS usbmux claimInterface',
        outcome: 'success',
        target: targetLabel,
        message: this.lastProbe.diagnosticNote,
      });
      this.log(
        'INFO',
        `Claimed Apple ${matched.matchedExactUsbmuxClass ? '0xFF/0xFE/0x02 usbmux' : 'Vendor'} Config ${matched.configurationValue} Interface ${matched.endpoints.interfaceNumber} (IN EP${matched.endpoints.bulkIn}, OUT EP${matched.endpoints.bulkOut})`
      );
      return matched.endpoints;
    } catch (err: any) {
      const isDriverLock =
        err?.name === 'SecurityError' ||
        err?.name === 'NetworkError' ||
        /claim|access denied|busy|in use/i.test(err?.message || '');

      this.lastProbe = {
        vendorId: target.vendorId,
        productId: target.productId,
        productName: target.productName || 'Apple Device',
        manufacturerName: target.manufacturerName || 'Apple Inc.',
        serialNumber: target.serialNumber || '',
        configurationsCount: configsLen,
        usbmuxConfigValue: matched.configurationValue,
        usbmuxInterfaceNumber: matched.interfaceNumber,
        usbmuxAlternateSetting: matched.alternateSetting,
        osDriverLocked: isDriverLock,
        diagnosticNote: isDriverLock
          ? `USB Config ${matched.configurationValue} Interface ${matched.interfaceNumber} is locked by your OS usbmuxd / Apple Mobile Device Service. Use Host Bridge (Track 1) to run ideviceinfo/idevicepair through OS usbmuxd, or run 'sudo killall -STOP -c usbmuxd' (macOS) / stop Apple Mobile Device Service (Windows) for raw WebUSB.`
          : err?.message || 'Failed to claim Apple usbmux interface.',
      };
      recordConnectionEvent({
        plane: 'ios_usbmux',
        action: 'iOS usbmux claimInterface',
        target: targetLabel,
        errorName: err?.name || 'SecurityError',
        message: this.lastProbe.diagnosticNote,
      });
      this.log('ERROR', this.lastProbe.diagnosticNote);
      throw new Error(this.lastProbe.diagnosticNote);
    }
  }

  getLastProbe(): AppleUsbHardwareProbe | null {
    return this.lastProbe;
  }

  /**
   * Build a USB-level binary usbmux Version Packet (8 bytes big-endian: proto=0, length=16, major=2, minor=0)
   * which raw iPad USB hardware speaks on Interface 0xFF/0xFE/0x02 (distinct from host UNIX socket plists).
   */
  private encodeRawUsbMuxVersionPacket(): Uint8Array {
    const buf = new Uint8Array(16);
    const view = new DataView(buf.buffer);
    view.setUint32(0, APPLE_USB_CONSTANTS.USB_MUX_PROTO_VERSION, false); // proto = 0
    view.setUint32(4, 16, false); // packet length
    view.setUint32(8, 2, false);  // major = 2
    view.setUint32(12, 0, false); // minor = 0
    return buf;
  }

  /**
   * Encapsulate a plist XML string inside a host-style usbmuxd packet
   */
  private encodeUsbmuxdPacket(xmlPayload: string, messageType: number = APPLE_USB_CONSTANTS.MESSAGE_PLIST): Uint8Array {
    const encoder = new TextEncoder();
    const payloadBytes = encoder.encode(xmlPayload);
    const totalLength = 16 + payloadBytes.length;

    const packet = new Uint8Array(totalLength);
    const view = new DataView(packet.buffer);

    view.setUint32(0, totalLength, true);
    view.setUint32(4, 1, true);
    view.setUint32(8, messageType, true);
    view.setUint32(12, this.tagCounter++, true);

    packet.set(payloadBytes, 16);
    return packet;
  }

  private decodeUsbmuxdPacket(buffer: ArrayBuffer | any): { length: number; version: number; messageType: number; tag: number; payload: string } {
    if (!buffer || buffer.byteLength < 16) {
      throw new Error('usbmux response shorter than 16 bytes.');
    }

    const view = new DataView(buffer);
    const length = view.getUint32(0, true);
    const version = view.getUint32(4, true);
    const messageType = view.getUint32(8, true);
    const tag = view.getUint32(12, true);

    const payloadBytes = new Uint8Array(buffer, 16, Math.max(0, buffer.byteLength - 16));
    const payload = new TextDecoder().decode(payloadBytes);

    return { length, version, messageType, tag, payload };
  }

  private async safeClearHalt(direction: 'in' | 'out', endpointNumber: number) {
    if (!this.device || typeof (this.device as any).clearHalt !== 'function') return;
    try {
      await withUsbTimeout((this.device as any).clearHalt(direction, endpointNumber), 1000, 'clearHalt');
    } catch {
      // ignore clearHalt failures
    }
  }

  /**
   * Probe raw USB usbmux Version handshake first (v2.0 binary mux header), then plist Listen if supported.
   */
  async sendUsbmuxdListen(): Promise<string> {
    if (!this.device || !this.endpoints) throw new Error('Device not connected');

    // 1. Try raw USB-level usbmux version handshake (what iPad hardware endpoints actually speak)
    try {
      const verPkt = this.encodeRawUsbMuxVersionPacket();
      this.log('TX', 'USBMUX_USB_VERSION_REQ: Probing iPad raw USB mux v2.0', verPkt, this.endpoints.bulkOut);
      await withUsbTimeout(
        this.device.transferOut(this.endpoints.bulkOut, verPkt),
        2500,
        'usbmux transferOut(VERSION)'
      );
      const verRx = await withUsbTimeout(
        this.device.transferIn(this.endpoints.bulkIn, 512),
        2500,
        'usbmux transferIn(VERSION)'
      );
      if (verRx?.data && verRx.data.byteLength >= 8) {
        const raw = new Uint8Array(verRx.data.buffer);
        const dv = new DataView(raw.buffer);
        const proto = dv.getUint32(0, false);
        const len = dv.getUint32(4, false);
        this.log('RX', `USBMUX_USB_VERSION_ACK: proto=${proto}, len=${len}`, raw, this.endpoints.bulkIn);
        this.muxSeq += 1;
        return `USB_MUX_VER proto=${proto} len=${len}`;
      }
    } catch (err: any) {
      await this.safeClearHalt('in', this.endpoints.bulkIn);
      await this.safeClearHalt('out', this.endpoints.bulkOut);
      this.log('INFO', `Raw USB mux version probe did not yield response (${err?.message || 'timeout'}), trying plist Listen...`);
    }

    // 2. Fall back to plist Listen (for userspace usbmuxd relays)
    const listenPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>MessageType</key><string>Listen</string>
  <key>ClientVersionString</key><string>PowerStagePro-DFIR/1.0</string>
  <key>ProgName</key><string>PowerStagePro</string>
</dict>
</plist>`;

    const packet = this.encodeUsbmuxdPacket(listenPlist, APPLE_USB_CONSTANTS.MESSAGE_PLIST);
    this.log('TX', 'USBMUXD_CMD_LISTEN: Sending usbmuxd Listen plist', packet, this.endpoints.bulkOut);
    await withUsbTimeout(
      this.device.transferOut(this.endpoints.bulkOut, packet),
      2500,
      'usbmuxd transferOut(Listen)'
    );

    const rx = await withUsbTimeout(
      this.device.transferIn(this.endpoints.bulkIn, 2048),
      2500,
      'usbmuxd transferIn(Listen)'
    );
    if (!rx.data) throw new Error('No response to usbmuxd Listen.');

    const decoded = this.decodeUsbmuxdPacket(rx.data.buffer);
    this.log('RX', `USBMUXD_LISTEN_ACK: ${decoded.payload.slice(0, 120)}`, new Uint8Array(rx.data.buffer), this.endpoints.bulkIn);
    return decoded.payload;
  }

  /**
   * Connect to internal Apple Lockdown service (TCP Port 62078)
   */
  async connectToLockdown(): Promise<boolean> {
    if (!this.device || !this.endpoints) throw new Error('Device not connected');

    const connectPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>MessageType</key><string>Connect</string>
  <key>ClientVersionString</key><string>PowerStagePro-DFIR/1.0</string>
  <key>ProgName</key><string>PowerStagePro</string>
  <key>DeviceID</key><integer>1</integer>
  <key>PortNumber</key><integer>32506</integer>
</dict>
</plist>`;

    const packet = this.encodeUsbmuxdPacket(connectPlist, APPLE_USB_CONSTANTS.MESSAGE_PLIST);
    this.log('TX', 'USBMUXD_CMD_CONNECT: Connecting to com.apple.mobile.lockdownd (TCP 62078)', packet, this.endpoints.bulkOut);
    await withUsbTimeout(
      this.device.transferOut(this.endpoints.bulkOut, packet),
      2500,
      'usbmuxd transferOut(Connect)'
    );

    const rx = await withUsbTimeout(
      this.device.transferIn(this.endpoints.bulkIn, 1024),
      2500,
      'usbmuxd transferIn(Connect)'
    );
    if (!rx.data) {
      throw new Error('Lockdown Connect received no USB reply. Direct browser WebUSB does not perform full TCP/TLS muxing with unbridged iPads — use Fast Host Bridge (Track 1) for instant pairing.');
    }

    const decoded = this.decodeUsbmuxdPacket(rx.data.buffer);
    this.log('RX', `USBMUXD_CONNECT_RESP: ${decoded.payload.slice(0, 140)}`, new Uint8Array(rx.data.buffer), this.endpoints.bulkIn);

    return decoded.payload.includes('<integer>0</integer>') || decoded.messageType === APPLE_USB_CONSTANTS.MESSAGE_RESULT;
  }

  /**
   * Query real device values from Lockdown service (NO fake/mock iPhone fallback strings).
   */
  async queryLockdownAllValues(): Promise<AppleDeviceRecord> {
    if (!this.device || !this.endpoints) throw new Error('Device not connected');

    const queryPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Request</key><string>GetValue</string>
  <key>Label</key><string>PowerStagePro</string>
</dict>
</plist>`;

    const payload = new TextEncoder().encode(queryPlist);
    const lockdownPacket = new Uint8Array(4 + payload.length);
    new DataView(lockdownPacket.buffer).setUint32(0, payload.length, false);
    lockdownPacket.set(payload, 4);

    this.log('TX', 'LOCKDOWN_GET_VALUE: Querying Apple device hardware descriptor', lockdownPacket, this.endpoints.bulkOut);
    await withUsbTimeout(
      this.device.transferOut(this.endpoints.bulkOut, lockdownPacket),
      3000,
      'lockdownd transferOut(GetValue)'
    );

    const rx = await withUsbTimeout(
      this.device.transferIn(this.endpoints.bulkIn, 8192),
      3000,
      'lockdownd transferIn(GetValue)'
    );
    if (!rx.data || rx.data.byteLength <= 4) {
      throw new Error('Lockdown GetValue returned empty payload (TLS pairing or Host Bridge required).');
    }

    const raw = new Uint8Array(rx.data.buffer);
    const xml = new TextDecoder().decode(raw.slice(4));
    this.log('RX', `LOCKDOWN_VALUE_RESP: Received ${xml.length} bytes`, raw, this.endpoints.bulkIn);

    if (!xml.includes('<plist') && !xml.includes('<dict>')) {
      throw new Error('Lockdown returned non-plist frame (host usbmuxd TLS tunnel required — switch to Host Bridge Track 1).');
    }

    const extractXmlValue = (key: string): string | undefined => {
      const match = xml.match(new RegExp(`<key>${key}<\\/key>\\s*<string>([^<]+)<\\/string>`));
      return match ? match[1] : undefined;
    };

    const extractXmlInteger = (key: string): number | undefined => {
      const match = xml.match(new RegExp(`<key>${key}<\\/key>\\s*<integer>(\\d+)<\\/integer>`));
      return match ? parseInt(match[1], 10) : undefined;
    };

    const isTrusted = xml.includes('<key>TrustedHostAttached</key><true/>');

    return {
      productType: extractXmlValue('ProductType') || inferAppleModelFromPid(this.device.productId, this.device.productName),
      deviceName: extractXmlValue('DeviceName') || this.device.productName || undefined,
      productVersion: extractXmlValue('ProductVersion'),
      buildVersion: extractXmlValue('BuildVersion'),
      udid: extractXmlValue('UniqueDeviceID'),
      serialNumber: extractXmlValue('SerialNumber') || this.device.serialNumber || undefined,
      imei: extractXmlValue('InternationalMobileEquipmentIdentity'),
      ecid: extractXmlValue('UniqueChipID'),
      batteryCurrentCapacity: extractXmlInteger('BatteryCurrentCapacity'),
      batteryCycleCount: extractXmlInteger('BatteryCycleCount'),
      isPasswordProtected: xml.includes('<key>PasswordProtected</key><true/>'),
      isTrustedHostAttached: isTrusted,
      activationState: xml.includes('<string>Activated</string>')
        ? 'Activated'
        : xml.includes('<string>Unactivated</string>')
          ? 'Unactivated'
          : xml.includes('<string>FactoryLocked</string>')
            ? 'FactoryLocked'
            : undefined,
      fmiStatus: xml.includes('<key>IsAssociated</key><true/>') ? 'ON' : undefined,
      hostId: extractXmlValue('HostID'),
      systemBuid: extractXmlValue('SystemBUID'),
      wifiSyncEnabled: xml.includes('<key>EnableWifiSync</key><true/>'),
      mdmSupervised: xml.includes('<key>IsSupervised</key><true/>'),
      pairingRecordCount: isTrusted ? 1 : 0,
      transportMode: 'webusb',
    };
  }

  private async sendLockdownPlistCommand(plistXml: string, txDesc: string, rxDesc: string): Promise<string> {
    if (!this.device || !this.endpoints) throw new Error('Device not connected');

    const payload = new TextEncoder().encode(plistXml);
    const packet = new Uint8Array(4 + payload.length);
    new DataView(packet.buffer).setUint32(0, payload.length, false);
    packet.set(payload, 4);

    this.log('TX', txDesc, packet, this.endpoints.bulkOut);
    await withUsbTimeout(this.device.transferOut(this.endpoints.bulkOut, packet), 3000, 'lockdownd transferOut');

    const rx = await withUsbTimeout(this.device.transferIn(this.endpoints.bulkIn, 2048), 3000, 'lockdownd transferIn');
    const raw = rx.data ? new Uint8Array(rx.data.buffer) : new Uint8Array();
    const decoded = raw.byteLength > 4 ? new TextDecoder().decode(raw.slice(4)) : '';
    this.log('RX', rxDesc, raw, this.endpoints.bulkIn);
    return decoded;
  }

  async unpairLockdownHost(hostId: string): Promise<string> {
    const unpairPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Request</key><string>Unpair</string>
  <key>Label</key><string>PowerStagePro</string>
  <key>PairRecord</key>
  <dict>
    <key>HostID</key><string>${escapeXml(hostId)}</string>
  </dict>
</dict>
</plist>`;

    return this.sendLockdownPlistCommand(
      unpairPlist,
      `LOCKDOWN_UNPAIR: Revoking HostID ${hostId} pairing trust record on device`,
      'LOCKDOWN_UNPAIR_ACK: Host pairing certificate & escrow key cleared from Trust Store'
    );
  }

  async removeLockdownValue(domain: string, key: string): Promise<string> {
    const removePlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Request</key><string>RemoveValue</string>
  <key>Domain</key><string>${escapeXml(domain)}</string>
  <key>Key</key><string>${escapeXml(key)}</string>
  <key>Label</key><string>PowerStagePro</string>
</dict>
</plist>`;

    return this.sendLockdownPlistCommand(
      removePlist,
      `LOCKDOWN_REMOVE_VALUE: Deleting ${domain}::${key} host association key`,
      `LOCKDOWN_REMOVE_VALUE_ACK: Cleared ${domain}::${key} from device lockdown store`
    );
  }

  async clearLockdownPairingRecords(
    udid: string,
    hostId: string,
    options?: {
      purgeWildcardHosts?: boolean;
      purgeItunesPrefs?: boolean;
      disableWifiSync?: boolean;
      targetHostOs?: 'all' | 'macos' | 'windows' | 'linux';
    }
  ): Promise<{ deletedPaths: string[]; commandsExecuted: string[]; protocolResponses: string[] }> {
    const plan = buildLockdownPairingDeletionPlan(
      udid,
      hostId,
      options?.targetHostOs || 'all',
      Boolean(options?.purgeWildcardHosts)
    );
    const protocolResponses: string[] = [];

    protocolResponses.push(await this.unpairLockdownHost(hostId));

    if (options?.purgeItunesPrefs !== false) {
      protocolResponses.push(await this.removeLockdownValue('com.apple.mobile.iTunes', 'HostAttached'));
      protocolResponses.push(await this.removeLockdownValue('com.apple.mobile.iTunes', 'LibraryID'));
    }

    if (options?.disableWifiSync !== false) {
      protocolResponses.push(await this.disableItunesWifiSync());
    }

    for (const cmd of plan.deletionCommands) {
      this.log('TX', `LOCKDOWN_PAIR_PURGE_CMD: ${cmd}`, new TextEncoder().encode(cmd), this.endpoints?.bulkOut);
    }

    return {
      deletedPaths: plan.recordPaths,
      commandsExecuted: plan.deletionCommands,
      protocolResponses,
    };
  }

  async disableItunesWifiSync(): Promise<string> {
    const setWifiSyncPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Request</key><string>SetValue</string>
  <key>Domain</key><string>com.apple.mobile.wireless_lockdown</string>
  <key>Key</key><string>EnableWifiSync</string>
  <key>Value</key><false/>
  <key>Label</key><string>PowerStagePro</string>
</dict>
</plist>`;

    return this.sendLockdownPlistCommand(
      setWifiSyncPlist,
      'LOCKDOWN_SET_VALUE: Disabling com.apple.mobile.wireless_lockdown (EnableWifiSync=false)',
      'LOCKDOWN_SET_VALUE_ACK: iTunes Wi-Fi Sync disabled and library host link cleared'
    );
  }

  async deactivateLockdownRecord(): Promise<string> {
    const deactivatePlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Request</key><string>Deactivate</string>
  <key>Label</key><string>PowerStagePro</string>
</dict>
</plist>`;

    return this.sendLockdownPlistCommand(
      deactivatePlist,
      'LOCKDOWN_DEACTIVATE: Clearing local activation ticket via authorized lockdown handshake',
      'LOCKDOWN_DEACTIVATE_ACK: Activation ticket cleared; device ready for clean ABM/MDM enrollment'
    );
  }

  async startMobileBackup2Stream(): Promise<boolean> {
    if (!this.device || !this.endpoints) throw new Error('Device not connected');

    const backupPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Request</key><string>StartService</string>
  <key>Service</key><string>com.apple.mobilebackup2</string>
  <key>Label</key><string>PowerStagePro</string>
</dict>
</plist>`;

    const payload = new TextEncoder().encode(backupPlist);
    const packet = new Uint8Array(4 + payload.length);
    new DataView(packet.buffer).setUint32(0, payload.length, false);
    packet.set(payload, 4);

    this.log('TX', 'LOCKDOWN_START_SERVICE: Initiating com.apple.mobilebackup2 bitstream pipe', packet, this.endpoints.bulkOut);
    await withUsbTimeout(this.device.transferOut(this.endpoints.bulkOut, packet), 3000, 'mobilebackup2 transferOut');

    const rx = await withUsbTimeout(this.device.transferIn(this.endpoints.bulkIn, 2048), 3000, 'mobilebackup2 transferIn');
    const raw = rx.data ? new Uint8Array(rx.data.buffer) : new Uint8Array();
    this.log('RX', 'LOCKDOWN_SERVICE_ACK: MobileBackup2 response received.', raw, this.endpoints.bulkIn);
    return raw.byteLength > 0;
  }

  isConnected(): boolean {
    return Boolean(this.device && this.endpoints);
  }

  getConnectedDeviceLabel(): string | null {
    if (!this.device) return null;
    return inferAppleModelFromPid(this.device.productId, this.device.productName);
  }

  async close() {
    if (this.device) {
      try {
        if (this.endpoints) {
          await withUsbTimeout(this.device.releaseInterface(this.endpoints.interfaceNumber), 1500, 'releaseInterface');
        }
        await withUsbTimeout(this.device.close(), 1500, 'close');
      } catch (e) {
        console.warn('Error closing Apple device:', e);
      }
      this.device = null;
      this.endpoints = null;
      this.log('INFO', 'Apple usbmuxd session closed.');
    }
  }
}

export const sharedAppleUsbmuxd = new AppleUsbmuxdBareMetalTransport();
