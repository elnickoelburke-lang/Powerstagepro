/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Passive Zero-Open USB OS Classifier (Apple iOS/iPadOS vs Android)
 * Inspects standard WebUSB device & interface descriptors immediately when a USB
 * device is selected, enumerated from paired devices, or hot-plugged—without
 * calling device.open() or fighting OS drivers (usbmuxd / adb).
 */

import { ANDROID_VENDOR_IDS } from './webAdbProtocol';
import { recordConnectionEvent } from './connectionHistory';
import { classifySamsungPid, SAMSUNG_VENDOR_ID } from './samsungProtocolEngine';
import { classifyGooglePid, GOOGLE_VENDOR_ID } from './googleMobileProtocolEngine';

export type UsbDetectedPlatform = 'ios' | 'android' | 'unknown';

export interface UsbPlatformDetectionResult {
  platform: UsbDetectedPlatform;
  confidence: 'high' | 'medium' | 'low';
  deviceLabel: string;
  vendorId: number;
  productId: number;
  vidHex: string;
  pidHex: string;
  serialNumber?: string;
  usbModeHint: string;
  matchedReason: string;
  matchedOemName?: string;
}

export interface UsbPlatformDetectedEventDetail extends UsbPlatformDetectionResult {
  source: string;
  device?: any;
}

export const USB_PLATFORM_DETECTED_EVENT = 'powerstage:usb-platform-detected';

const APPLE_VENDOR_ID = 0x05ac;

const ANDROID_OEM_NAMES: Record<number, string> = {
  0x18d1: 'Google',
  0x04e8: 'Samsung',
  0x22b8: 'Motorola',
  0x1782: 'Unisoc',
  0x17ef: 'Lenovo',
  0x2717: 'Xiaomi',
  0x2a70: 'OnePlus',
  0x22d9: 'OnePlus/Oppo',
  0x0fce: 'Sony',
  0x1004: 'LG',
  0x0bb4: 'HTC',
  0x12d1: 'Huawei',
  0x05e0: 'Zebra',
  0x0a5f: 'Zebra',
  0x2b4c: 'Vivo',
  0x0e8d: 'MediaTek',
  0x05c6: 'Qualcomm',
  0x0b05: 'ASUS',
  0x19d2: 'ZTE',
  0x0489: 'Foxconn / Nokia',
  0x2ae5: 'Fairphone',
  0x2916: 'Android OEM',
};

function toHex(val: unknown, width = 4): string {
  const num = typeof val === 'number' && Number.isFinite(val) ? Math.max(0, Math.floor(val)) : 0;
  return `0x${num.toString(16).padStart(width, '0').toUpperCase()}`;
}

function collectDescriptorInterfaces(device: any): Array<{
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
}> {
  const results: Array<{
    interfaceClass: number;
    interfaceSubclass: number;
    interfaceProtocol: number;
  }> = [];

  if (!device) return results;

  const configs: any[] = [];
  try {
    if (device.configuration) configs.push(device.configuration);
    if (device.configurations) {
      for (const cfg of Array.from(device.configurations as Iterable<any>)) {
        if (cfg && !configs.some((c) => c?.configurationValue === cfg?.configurationValue)) {
          configs.push(cfg);
        }
      }
    }
  } catch {
    // Ignore partially populated FrozenArray getters on disconnected devices
  }

  for (const cfg of configs) {
    try {
      for (const iface of Array.from((cfg?.interfaces || []) as Iterable<any>)) {
        for (const alt of Array.from((iface?.alternates || []) as Iterable<any>)) {
          results.push({
            interfaceClass: typeof alt?.interfaceClass === 'number' ? alt.interfaceClass : 0,
            interfaceSubclass: typeof alt?.interfaceSubclass === 'number' ? alt.interfaceSubclass : 0,
            interfaceProtocol: typeof alt?.interfaceProtocol === 'number' ? alt.interfaceProtocol : 0,
          });
        }
      }
    } catch {
      // Ignore malformed descriptor entries
    }
  }

  return results;
}

function inferAppleDeviceName(pid: number, productName?: string): string {
  if (productName && productName.trim()) return productName.trim();
  switch (pid) {
    case 0x12ab:
      return 'Apple iPad';
    case 0x12a8:
      return 'Apple iPhone';
    case 0x12a2:
      return 'Apple iPad';
    case 0x1281:
      return 'Apple Device (Recovery Mode)';
    case 0x1227:
      return 'Apple Device (DFU Mode)';
    default:
      return 'Apple Mobile Device';
  }
}

/**
 * Passively classifies any WebUSB USBDevice object into 'ios', 'android', or 'unknown'
 * purely from hardware descriptors without calling open() or claimInterface().
 */
export function detectUsbDevicePlatform(device: any): UsbPlatformDetectionResult {
  const vid = typeof device?.vendorId === 'number' ? device.vendorId : 0;
  const pid = typeof device?.productId === 'number' ? device.productId : 0;
  const vidHex = toHex(vid, 4);
  const pidHex = toHex(pid, 4);
  const rawProduct = typeof device?.productName === 'string' ? device.productName.trim() : '';
  const rawMfg = typeof device?.manufacturerName === 'string' ? device.manufacturerName.trim() : '';
  const serialNumber = typeof device?.serialNumber === 'string' && device.serialNumber.trim()
    ? device.serialNumber.trim()
    : undefined;

  const textCue = `${rawMfg} ${rawProduct}`.toLowerCase();
  const ifaces = collectDescriptorInterfaces(device);

  let hasAppleUsbmux = false;
  let hasAppleDfu = false;
  let hasAdb = false;
  let hasFastboot = false;
  let hasMtp = false;
  let hasCdc = false;
  let hasRndis = false;
  let hasVendorSpecific = false;
  let hasNonPeripheralInterface = false;

  for (const alt of ifaces) {
    const cls = alt.interfaceClass;
    const sub = alt.interfaceSubclass;
    const proto = alt.interfaceProtocol;

    if (cls === 0xff && sub === 0xfe && proto === 0x02) hasAppleUsbmux = true;
    if (cls === 0xfe && sub === 0x01) hasAppleDfu = true;
    if (cls === 0xff && sub === 0x42 && proto === 0x01) hasAdb = true;
    if (cls === 0xff && sub === 0x42 && proto === 0x03) hasFastboot = true;
    if (
      (cls === 0x06 && sub === 0x01) ||
      (cls === 0xff && sub === 0xff && proto === 0x00 && vid !== APPLE_VENDOR_ID && vid !== 0x18d1)
    ) {
      hasMtp = true;
    }
    if (cls === 0x02 || cls === 0x0a) hasCdc = true;
    if (cls === 0xe0 && sub === 0x01 && proto === 0x03) hasRndis = true;
    if (cls === 0xff) hasVendorSpecific = true;

    // Desktop HID (0x03), Audio (0x01), Hub (0x09), Mass Storage (0x08) are typical PC peripherals
    if (cls !== 0x01 && cls !== 0x03 && cls !== 0x08 && cls !== 0x09) {
      hasNonPeripheralInterface = true;
    }
  }

  const isPureDesktopPeripheral = ifaces.length > 0 && !hasNonPeripheralInterface;
  const hasAoa = vid === 0x18d1 && pid >= 0x2d00 && pid <= 0x2d05;
  const isAppleStringCue = /\b(iphone|ipad|ipod|apple mobile)\b/i.test(textCue);
  const isAndroidStringCue =
    /\b(android|adb|fastboot|pixel|galaxy|sm-[a-z0-9]+|oneplus|xiaomi|redmi|poco|moto|motorola|oppo|realme|zebra|unisoc|mtk|preloader|qualcomm|9008)\b/i.test(
      textCue
    );

  // 1. Apple iOS / iPadOS detection
  if (vid === APPLE_VENDOR_ID || hasAppleUsbmux) {
    let usbModeHint = 'Apple Mobile USB';
    if (pid === 0x1227 || hasAppleDfu) {
      usbModeHint = 'Apple DFU Mode';
    } else if (pid === 0x1281 || pid === 0x1280) {
      usbModeHint = 'Apple Recovery Mode (iBoot)';
    } else if (hasAppleUsbmux) {
      usbModeHint = 'Apple usbmuxd / Lockdown';
    } else if (hasMtp) {
      usbModeHint = 'Apple PTP / Tap Trust on Screen';
    }

    const deviceLabel = `${inferAppleDeviceName(pid, rawProduct)} (${vidHex}:${pidHex})`;
    const reasonParts: string[] = [];
    if (vid === APPLE_VENDOR_ID) reasonParts.push(`Apple VID ${vidHex}`);
    if (hasAppleUsbmux) reasonParts.push('usbmux interface 0xFF/0xFE/0x02');
    if (pid === 0x1227 || hasAppleDfu) reasonParts.push('DFU descriptor');
    if (pid === 0x1281) reasonParts.push('Recovery iBoot PID 0x1281');

    return {
      platform: 'ios',
      confidence: vid === APPLE_VENDOR_ID || hasAppleUsbmux ? 'high' : 'medium',
      deviceLabel,
      vendorId: vid,
      productId: pid,
      vidHex,
      pidHex,
      serialNumber,
      usbModeHint,
      matchedReason: reasonParts.join(' + ') || `Apple descriptor (${vidHex})`,
      matchedOemName: 'Apple',
    };
  }

  // 2. High-confidence Android USB interface classes (work even on unlisted ODM vendor IDs)
  const oemName = ANDROID_OEM_NAMES[vid];
  if (hasAdb || hasFastboot || hasAoa) {
    const modeParts: string[] = [];
    if (hasAdb) modeParts.push('ADB (0xFF/0x42/0x01)');
    if (hasFastboot) modeParts.push('Fastboot (0xFF/0x42/0x03)');
    if (hasAoa) modeParts.push('AOA Accessory');
    if (hasMtp) modeParts.push('MTP');

    return {
      platform: 'android',
      confidence: 'high',
      deviceLabel: `${rawProduct || `${oemName || 'Android'} Device`} (${vidHex}:${pidHex})`,
      vendorId: vid,
      productId: pid,
      vidHex,
      pidHex,
      serialNumber,
      usbModeHint: hasFastboot
        ? 'Android Fastboot Bootloader'
        : hasAoa
          ? 'Android Open Accessory (AOA)'
          : hasMtp
            ? 'Android ADB + MTP'
            : 'Android ADB Debugging',
      matchedReason: modeParts.join(' + '),
      matchedOemName: oemName || (rawMfg || undefined),
    };
  }

  // 3. Silicon BootROM / Recovery VIDs (Qualcomm EDL 9008 / MediaTek BROM / Unisoc)
  if (vid === 0x05c6 || vid === 0x0e8d || vid === 0x1782) {
    if (!isPureDesktopPeripheral || isAndroidStringCue || (vid === 0x05c6 && pid === 0x9008)) {
      const siliconHint =
        vid === 0x05c6 && pid === 0x9008
          ? 'Qualcomm EDL 9008'
          : vid === 0x0e8d
            ? 'MediaTek BROM / VCOM'
            : vid === 0x1782
              ? 'Unisoc BootROM / Diag'
              : `${oemName} Vendor USB`;

      return {
        platform: 'android',
        confidence: hasMtp || hasCdc || hasVendorSpecific || (vid === 0x05c6 && pid === 0x9008) ? 'high' : 'medium',
        deviceLabel: `${rawProduct || siliconHint} (${vidHex}:${pidHex})`,
        vendorId: vid,
        productId: pid,
        vidHex,
        pidHex,
        serialNumber,
        usbModeHint: siliconHint,
        matchedReason: `Android SoC Vendor ID ${vidHex}${hasMtp ? ' + MTP' : hasCdc ? ' + CDC Serial' : ''}`,
        matchedOemName: oemName,
      };
    }
  }

  // 4. Known Android Phone/Tablet OEM Vendor IDs (with guard against PC keyboards/mice like Lenovo/Samsung HID)
  if (oemName && (!isPureDesktopPeripheral || isAndroidStringCue)) {
    const samsungPidMatch = vid === SAMSUNG_VENDOR_ID ? classifySamsungPid(pid) : null;
    const googlePidMatch = vid === GOOGLE_VENDOR_ID ? classifyGooglePid(pid) : null;
    const hasRmnetHint = ifaces.some((a) => (a.interfaceClass === 0x02 && a.interfaceSubclass === 0x0d) || (a.interfaceClass === 0xff && a.interfaceSubclass === 0xff && a.interfaceProtocol === 0xff));
    const hasQdssHint = ifaces.some((a) => a.interfaceClass === 0xff && a.interfaceSubclass === 0x70);
    const modeHint =
      samsungPidMatch
        ? `Samsung ${samsungPidMatch.modeName}`
        : googlePidMatch
          ? `Google ${googlePidMatch.modeName}`
          : hasRmnetHint && hasCdc
            ? 'RMNET + DM + MODEM (QMI / Diag)'
            : hasRndis && hasCdc
              ? 'RNDIS + DM + MODEM'
              : hasCdc && hasQdssHint
                ? 'DM + QDSS CoreSight'
                : hasMtp
                  ? 'Android MTP / PTP Transfer'
                  : hasCdc
                    ? 'DM + MODEM (CDC Serial / AT)'
                    : hasRndis
                      ? 'Android USB Tethering (RNDIS)'
                      : `${oemName} Android USB`;

    return {
      platform: 'android',
      confidence: samsungPidMatch || googlePidMatch || hasMtp || hasCdc || hasVendorSpecific || isAndroidStringCue ? 'high' : 'medium',
      deviceLabel: `${rawProduct || `${oemName} Android Device`} (${vidHex}:${pidHex})`,
      vendorId: vid,
      productId: pid,
      vidHex,
      pidHex,
      serialNumber,
      usbModeHint: modeHint,
      matchedReason: samsungPidMatch
        ? `Samsung PID ${samsungPidMatch.pidHex}: ${samsungPidMatch.protocolStack}`
        : googlePidMatch
          ? `Google PID ${googlePidMatch.pidHex}: ${googlePidMatch.protocolStack}`
          : `Known Android OEM ${oemName} (${vidHex})${hasMtp ? ' + MTP (0x06/0x01)' : hasRmnetHint ? ' + RMNET/QMI' : hasCdc ? ' + CDC COM' : ''}`,
      matchedOemName: oemName,
    };
  }

  // 5. Fallback string cues when an unlisted Android or Apple product name is present
  if (!isPureDesktopPeripheral && isAppleStringCue) {
    return {
      platform: 'ios',
      confidence: 'medium',
      deviceLabel: `${rawProduct || 'Apple Device'} (${vidHex}:${pidHex})`,
      vendorId: vid,
      productId: pid,
      vidHex,
      pidHex,
      serialNumber,
      usbModeHint: 'Apple Mobile USB',
      matchedReason: `Product descriptor matched "${rawProduct}"`,
      matchedOemName: 'Apple',
    };
  }

  if (!isPureDesktopPeripheral && isAndroidStringCue) {
    return {
      platform: 'android',
      confidence: 'medium',
      deviceLabel: `${rawProduct || 'Android Device'} (${vidHex}:${pidHex})`,
      vendorId: vid,
      productId: pid,
      vidHex,
      pidHex,
      serialNumber,
      usbModeHint: hasMtp ? 'Android MTP / File Transfer' : 'Android Mobile USB',
      matchedReason: `Product descriptor matched "${rawProduct || rawMfg}"`,
      matchedOemName: rawMfg || undefined,
    };
  }

  return {
    platform: 'unknown',
    confidence: 'low',
    deviceLabel: `${rawProduct || rawMfg || 'USB Device'} (${vidHex}:${pidHex})`,
    vendorId: vid,
    productId: pid,
    vidHex,
    pidHex,
    serialNumber,
    usbModeHint: isPureDesktopPeripheral ? 'Host Peripheral (HID/Audio/Hub)' : 'Unrecognized USB Device',
    matchedReason: `No Apple (0x05AC / usbmux) or Android (ADB/Fastboot/OEM VID) descriptor matched (${vidHex}:${pidHex}).`,
  };
}

/**
 * Classifies a WebUSB device passively and broadcasts an immediate event so the app
 * can switch straight into iOS or Android mode without blocking on device.open().
 */
export function notifyUsbPlatformDetected(
  device: any,
  source = 'usb'
): UsbPlatformDetectionResult {
  const result = detectUsbDevicePlatform(device);
  if (result.platform !== 'unknown') {
    recordConnectionEvent({
      plane: result.platform === 'ios' ? 'ios_usbmux' : 'adb',
      action: 'Instant USB OS Detection',
      outcome: 'success',
      target: result.deviceLabel,
      message: `Auto-detected ${result.platform === 'ios' ? 'Apple iOS' : 'Android'} (${result.usbModeHint}) via ${result.matchedReason} [${source}]`,
    });
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<UsbPlatformDetectedEventDetail>(USB_PLATFORM_DETECTED_EVENT, {
        detail: { ...result, source, device },
      })
    );
  }
  return result;
}

/**
 * Builds combined WebUSB picker filters that show both Apple iOS/iPadOS devices (0x05AC)
 * and Android phones/tablets (OEM VIDs + ADB + Fastboot) in one universal prompt.
 */
export function getCombinedMobileUsbFilters(): Array<Record<string, number>> {
  const seenVid = new Set<number>([APPLE_VENDOR_ID]);
  const filters: Array<Record<string, number>> = [
    { vendorId: APPLE_VENDOR_ID },
    { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 }, // ADB
    { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x03 }, // Fastboot
    { classCode: 0xff, subclassCode: 0xfe, protocolCode: 0x02 }, // Apple usbmux
    { classCode: 0xfe, subclassCode: 0x01 }, // DFU
    { classCode: 0x06, subclassCode: 0x01 }, // MTP / PTP (catches unlisted OEM phones in File Transfer)
  ];

  for (const item of ANDROID_VENDOR_IDS) {
    if (!seenVid.has(item.vendorId)) {
      seenVid.add(item.vendorId);
      filters.push({ vendorId: item.vendorId });
    }
  }
  for (const vidStr of Object.keys(ANDROID_OEM_NAMES)) {
    const vid = Number(vidStr);
    if (!seenVid.has(vid)) {
      seenVid.add(vid);
      filters.push({ vendorId: vid });
    }
  }
  return filters;
}

/**
 * Prompts once for any attached iOS or Android USB device, passively detects its OS
 * from USB descriptors (zero open/claim needed), and triggers instant OS mode switching.
 */
export async function requestAndDetectAnyMobileUsbDevice(options?: {
  unfiltered?: boolean;
}): Promise<{ device: any; detection: UsbPlatformDetectionResult }> {
  let usb: any = null;
  try {
    usb = typeof navigator !== 'undefined' ? (navigator as any).usb : null;
  } catch {
    usb = null;
  }
  if (!usb || typeof usb.requestDevice !== 'function') {
    throw new Error('WebUSB is unavailable in this browser. Open PowerStage Pro in Chrome or Edge over HTTPS.');
  }

  const requestOpts = options?.unfiltered
    ? { filters: [] }
    : { filters: getCombinedMobileUsbFilters() };

  const { requestUsbDeviceSafe } = await import('./hardwarePolicyGuard');
  const device = await requestUsbDeviceSafe(usb, requestOpts);
  const detection = notifyUsbPlatformDetected(device, 'auto_detect_picker');
  return { device, detection };
}
