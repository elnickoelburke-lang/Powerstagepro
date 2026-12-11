/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Breakthrough 1: Zero-Install Browser-to-Silicon Hardware Abstraction Layer (HAL)
 *
 * Audits live browser hardware APIs (WebUSB, WebSerial, WebHID, WebBluetooth, WebCrypto),
 * enumerates zero-open already-authorized USB/Serial/HID devices without fighting OS
 * kernel drivers, classifies raw USB descriptors into silicon transport modes (ADB,
 * Fastboot/fastbootd, Qualcomm EDL 9008, MediaTek BROM, Samsung Odin/LOKE, Apple
 * usbmuxd/DFU, AT Serial/UART), and builds copy-ready OS driver/udev remediation bundles.
 */

import { detectUsbDevicePlatform, type UsbDetectedPlatform } from './usbPlatformDetector';
import { getSafeNavigatorUsb, getSafeNavigatorHid } from './universalUsbConnector';
import { unifiedConsoleBridge, type UnifiedBridgeChannelId } from './unifiedConsoleBridge';

export type SiliconProtocolClass =
  | 'adb'
  | 'fastboot'
  | 'qualcomm_edl_9008'
  | 'mediatek_brom'
  | 'samsung_odin_loke'
  | 'apple_usbmuxd'
  | 'apple_dfu_recovery'
  | 'serial_uart_at'
  | 'hid_interface'
  | 'mtp_ptp'
  | 'unknown';

export interface BrowserHalCapability {
  api: 'WebUSB' | 'WebSerial' | 'WebHID' | 'WebBluetooth' | 'WebCrypto' | 'HostBridge';
  available: boolean;
  secureContext: boolean;
  detail: string;
}

export interface HalEnumeratedDevice {
  id: string;
  bus: 'usb' | 'serial' | 'hid';
  vendorId: number;
  productId: number;
  vidHex: string;
  pidHex: string;
  manufacturerName: string;
  productName: string;
  serialNumber: string;
  platform: UsbDetectedPlatform;
  siliconProtocol: SiliconProtocolClass;
  recommendedChannel: UnifiedBridgeChannelId;
  interfaceSummary: string;
  driverHint: string;
}

export interface SiliconHalSnapshot {
  scannedAt: string;
  userAgentPlatform: 'windows' | 'linux' | 'macos' | 'android' | 'unknown';
  secureContext: boolean;
  capabilities: BrowserHalCapability[];
  devices: HalEnumeratedDevice[];
  hostBridgeOnline: boolean;
  hostBridgeDetail: string;
}

function toHex(val: unknown): string {
  const n = typeof val === 'number' && Number.isFinite(val) ? Math.max(0, Math.floor(val)) : 0;
  return `0x${n.toString(16).padStart(4, '0').toUpperCase()}`;
}

export function detectOperatorHostOs(): SiliconHalSnapshot['userAgentPlatform'] {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = (navigator.userAgent || '').toLowerCase();
  if (ua.includes('win')) return 'windows';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'macos';
  if (ua.includes('android')) return 'android';
  if (ua.includes('linux')) return 'linux';
  return 'unknown';
}

export function classifyUsbSiliconDescriptor(input: {
  vendorId?: number;
  productId?: number;
  productName?: string;
  manufacturerName?: string;
  serialNumber?: string;
  interfaces?: Array<{
    interfaceClass: number;
    interfaceSubclass: number;
    interfaceProtocol: number;
  }>;
}): {
  platform: UsbDetectedPlatform;
  siliconProtocol: SiliconProtocolClass;
  recommendedChannel: UnifiedBridgeChannelId;
  driverHint: string;
} {
  const vid = typeof input.vendorId === 'number' ? input.vendorId : 0;
  const pid = typeof input.productId === 'number' ? input.productId : 0;
  const ifaces = Array.isArray(input.interfaces) ? input.interfaces : [];

  const det = detectUsbDevicePlatform({
    vendorId: vid,
    productId: pid,
    productName: input.productName,
    manufacturerName: input.manufacturerName,
    serialNumber: input.serialNumber,
  });

  if (vid === 0x05c6 && (pid === 0x9008 || pid === 0x900e)) {
    return {
      platform: 'android',
      siliconProtocol: 'qualcomm_edl_9008',
      recommendedChannel: 'webserial_at',
      driverHint: 'Qualcomm HS-USB QDLoader 9008: bind WinUSB (Zadig) or Firehose Sahara over WebSerial/WebUSB.',
    };
  }

  if (vid === 0x0e8d && (pid === 0x0003 || pid === 0x2000 || pid === 0x2001)) {
    return {
      platform: 'android',
      siliconProtocol: 'mediatek_brom',
      recommendedChannel: 'webserial_at',
      driverHint: 'MediaTek BootROM / Preloader VCOM: ensure ModemManager is paused on Linux or WinUSB/VCOM on Windows.',
    };
  }

  if (vid === 0x04e8 && (pid === 0x685d || pid === 0x6860)) {
    const hasAdb = ifaces.some(
      (i) => i.interfaceClass === 0xff && i.interfaceSubclass === 0x42 && i.interfaceProtocol === 0x01
    );
    if (pid === 0x685d && !hasAdb) {
      return {
        platform: 'android',
        siliconProtocol: 'samsung_odin_loke',
        recommendedChannel: 'webusb_universal',
        driverHint: 'Samsung Download Mode (LOKE): requires WinUSB interface claim in browser or Host Bridge.',
      };
    }
  }

  if (vid === 0x05ac) {
    const isDfuOrRecovery = pid === 0x1227 || pid === 0x1281;
    return {
      platform: 'ios',
      siliconProtocol: isDfuOrRecovery ? 'apple_dfu_recovery' : 'apple_usbmuxd',
      recommendedChannel: 'apple_usbmuxd',
      driverHint: isDfuOrRecovery
        ? 'Apple Recovery / DFU endpoint: ready for direct WebUSB/checkm8 control.'
        : 'Apple usbmuxd endpoint: requires WebUSB interface release or Host usbmuxd bridge.',
    };
  }

  const hasAdb = ifaces.some(
    (i) => i.interfaceClass === 0xff && i.interfaceSubclass === 0x42 && i.interfaceProtocol === 0x01
  );
  if (hasAdb) {
    return {
      platform: 'android',
      siliconProtocol: 'adb',
      recommendedChannel: 'webusb_adb',
      driverHint: 'Native ADB Bulk Interface (0xFF/0x42/0x01): if claimed by host adb.exe, run "adb kill-server" or route via Host Bridge 8765.',
    };
  }

  const hasFastboot = ifaces.some(
    (i) => i.interfaceClass === 0xff && i.interfaceSubclass === 0x42 && i.interfaceProtocol === 0x03
  );
  if (hasFastboot) {
    return {
      platform: 'android',
      siliconProtocol: 'fastboot',
      recommendedChannel: 'webusb_fastboot',
      driverHint: 'Bootloader Fastboot / fastbootd (0xFF/0x42/0x03): ready for WebUSB partition & erase commands.',
    };
  }

  const hasMtp = ifaces.some((i) => i.interfaceClass === 0x06 && i.interfaceSubclass === 0x01);
  if (hasMtp) {
    return {
      platform: det.platform === 'unknown' ? 'android' : det.platform,
      siliconProtocol: 'mtp_ptp',
      recommendedChannel: 'webusb_universal',
      driverHint: 'MTP/PTP interface active without ADB: enable USB Debugging (*#0808# DM+MODEM+ADB or Developer Options) or recruit Companion.',
    };
  }

  return {
    platform: det.platform,
    siliconProtocol: 'unknown',
    recommendedChannel: det.platform === 'ios' ? 'apple_usbmuxd' : 'webusb_universal',
    driverHint: det.usbModeHint || 'Inspect raw USB interface descriptors or attach via Host Bridge 8765.',
  };
}

function extractInterfacesFromUsbDevice(device: any): Array<{
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
}> {
  const out: Array<{
    interfaceClass: number;
    interfaceSubclass: number;
    interfaceProtocol: number;
  }> = [];
  if (!device) return out;
  const cfgs: any[] = [];
  try {
    if (device.configuration) cfgs.push(device.configuration);
    if (device.configurations) {
      for (const c of Array.from(device.configurations as Iterable<any>)) {
        if (c && !cfgs.some((x) => x?.configurationValue === c?.configurationValue)) cfgs.push(c);
      }
    }
    for (const c of cfgs) {
      for (const iface of Array.from((c?.interfaces || []) as Iterable<any>)) {
        for (const alt of Array.from((iface?.alternates || []) as Iterable<any>)) {
          out.push({
            interfaceClass: typeof alt?.interfaceClass === 'number' ? alt.interfaceClass : 0,
            interfaceSubclass: typeof alt?.interfaceSubclass === 'number' ? alt.interfaceSubclass : 0,
            interfaceProtocol: typeof alt?.interfaceProtocol === 'number' ? alt.interfaceProtocol : 0,
          });
        }
      }
    }
  } catch {
    // ignore partial descriptors
  }
  return out;
}

export async function inspectSiliconHalSnapshot(): Promise<SiliconHalSnapshot> {
  const secureContext = typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;
  const nav: any = typeof navigator !== 'undefined' ? navigator : null;
  const usb = getSafeNavigatorUsb();
  const hid = getSafeNavigatorHid();
  const serial = nav?.serial ?? null;
  const bluetooth = nav?.bluetooth ?? null;
  const cryptoOk = typeof crypto !== 'undefined' && Boolean(crypto.subtle);

  const bridgeSnap = unifiedConsoleBridge.getSnapshot();
  const hostChannel = bridgeSnap.channels.find((c) => c.id === 'host_bridge');
  const hostOnline = hostChannel?.status === 'connected';

  const capabilities: BrowserHalCapability[] = [
    {
      api: 'WebUSB',
      available: Boolean(usb),
      secureContext,
      detail: usb ? 'Direct Bulk USB (ADB / Fastboot / Odin / EDL)' : 'Unavailable in current runtime/permissions',
    },
    {
      api: 'WebSerial',
      available: Boolean(serial),
      secureContext,
      detail: serial ? 'UART / COM AT Modem & Preloader access' : 'Unavailable in current browser',
    },
    {
      api: 'WebHID',
      available: Boolean(hid),
      secureContext,
      detail: hid ? 'HID & hardware keystroke/token bridge' : 'Unavailable in current browser',
    },
    {
      api: 'WebBluetooth',
      available: Boolean(bluetooth),
      secureContext,
      detail: bluetooth ? 'GATT / Fast Pair BLE beacon discovery' : 'Unavailable in current browser',
    },
    {
      api: 'WebCrypto',
      available: cryptoOk,
      secureContext,
      detail: cryptoOk ? 'Hardware-backed SHA-256 & ECDSA P-256 signing' : 'WebCrypto SubtleCrypto missing',
    },
    {
      api: 'HostBridge',
      available: hostOnline,
      secureContext: true,
      detail: hostOnline ? hostChannel?.endpointSummary || '127.0.0.1:8765 Live' : 'Optional PC relay (127.0.0.1:8765) idle',
    },
  ];

  const devices: HalEnumeratedDevice[] = [];

  if (usb && typeof usb.getDevices === 'function') {
    try {
      const usbList = (await usb.getDevices()) as any[];
      for (let idx = 0; idx < usbList.length; idx += 1) {
        const dev = usbList[idx];
        const ifaces = extractInterfacesFromUsbDevice(dev);
        const cls = classifyUsbSiliconDescriptor({
          vendorId: dev.vendorId,
          productId: dev.productId,
          productName: dev.productName,
          manufacturerName: dev.manufacturerName,
          serialNumber: dev.serialNumber,
          interfaces: ifaces,
        });
        devices.push({
          id: `usb_${toHex(dev.vendorId)}_${toHex(dev.productId)}_${dev.serialNumber || idx}`,
          bus: 'usb',
          vendorId: dev.vendorId || 0,
          productId: dev.productId || 0,
          vidHex: toHex(dev.vendorId),
          pidHex: toHex(dev.productId),
          manufacturerName: dev.manufacturerName || 'Unknown Vendor',
          productName: dev.productName || `USB Device ${toHex(dev.vendorId)}:${toHex(dev.productId)}`,
          serialNumber: dev.serialNumber || 'N/A',
          platform: cls.platform,
          siliconProtocol: cls.siliconProtocol,
          recommendedChannel: cls.recommendedChannel,
          interfaceSummary:
            ifaces.length > 0
              ? ifaces
                  .map(
                    (i) =>
                      `${i.interfaceClass.toString(16).padStart(2, '0')}/${i.interfaceSubclass.toString(16).padStart(2, '0')}/${i.interfaceProtocol.toString(16).padStart(2, '0')}`
                  )
                  .join(', ')
              : 'Zero-open descriptor',
          driverHint: cls.driverHint,
        });
      }
    } catch {
      // ignore browser permission block
    }
  }

  if (serial && typeof serial.getPorts === 'function') {
    try {
      const ports = (await serial.getPorts()) as any[];
      for (let idx = 0; idx < ports.length; idx += 1) {
        const port = ports[idx];
        const info = typeof port.getInfo === 'function' ? port.getInfo() : {};
        const vid = info?.usbVendorId || 0;
        const pid = info?.usbProductId || 0;
        devices.push({
          id: `serial_${toHex(vid)}_${toHex(pid)}_${idx}`,
          bus: 'serial',
          vendorId: vid,
          productId: pid,
          vidHex: toHex(vid),
          pidHex: toHex(pid),
          manufacturerName: 'Serial / UART',
          productName: vid ? `COM/UART Bridge (${toHex(vid)}:${toHex(pid)})` : `Serial Port #${idx + 1}`,
          serialNumber: `UART-${idx + 1}`,
          platform: 'android',
          siliconProtocol: vid === 0x05c6 ? 'qualcomm_edl_9008' : vid === 0x0e8d ? 'mediatek_brom' : 'serial_uart_at',
          recommendedChannel: 'webserial_at',
          interfaceSummary: 'CDC-ACM / VCOM AT Serial',
          driverHint: 'Ready for AT+USBDEBUG / *#0808# / Firehose streaming over WebSerial.',
        });
      }
    } catch {
      // ignore
    }
  }

  if (hid && typeof hid.getDevices === 'function') {
    try {
      const hids = (await hid.getDevices()) as any[];
      for (let idx = 0; idx < hids.length; idx += 1) {
        const h = hids[idx];
        devices.push({
          id: `hid_${toHex(h.vendorId)}_${toHex(h.productId)}_${idx}`,
          bus: 'hid',
          vendorId: h.vendorId || 0,
          productId: h.productId || 0,
          vidHex: toHex(h.vendorId),
          pidHex: toHex(h.productId),
          manufacturerName: 'USB HID',
          productName: h.productName || `HID Peripheral (${toHex(h.vendorId)}:${toHex(h.productId)})`,
          serialNumber: `HID-${idx + 1}`,
          platform: 'unknown',
          siliconProtocol: 'hid_interface',
          recommendedChannel: 'webhid',
          interfaceSummary: `HID Collections: ${Array.isArray(h.collections) ? h.collections.length : 0}`,
          driverHint: 'Read/write HID reports directly from Chrome.',
        });
      }
    } catch {
      // ignore
    }
  }

  return {
    scannedAt: new Date().toISOString(),
    userAgentPlatform: detectOperatorHostOs(),
    secureContext,
    capabilities,
    devices,
    hostBridgeOnline: hostOnline,
    hostBridgeDetail: hostChannel?.detail || 'Offline',
  };
}

export function buildZeroInstallDriverScript(os: SiliconHalSnapshot['userAgentPlatform']): {
  filename: string;
  title: string;
  script: string;
} {
  if (os === 'windows') {
    return {
      filename: 'powerstage-winusb-zeroinstall.ps1',
      title: 'Windows PowerShell Zero-Install ADB Claim Release & Port Audit',
      script: [
        '# PowerStage Pro — Zero-Install Windows Hardware Claim Helper',
        '# Frees exclusive USB ADB handle from local adb.exe so Chrome WebUSB claims the handset directly,',
        '# or exposes local ADB + Fastboot over the headless 127.0.0.1:8765 Host Companion.',
        'Write-Host "Checking local ADB server & USB device handles..."',
        'Get-Process adb -ErrorAction SilentlyContinue | Stop-Process -Force',
        'Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -match "VID_(18D1|04E8|22B8|05C6|0E8D|05AC)" } | Format-Table Status, FriendlyName, InstanceId -AutoSize',
        'Write-Host "Ready for browser WebUSB claim. If MTP blocks ADB, set USB Mode via Host Bridge or Zadig WinUSB."',
      ].join('\n'),
    };
  }

  return {
    filename: '99-powerstage-zeroinstall-udev.rules',
    title: 'Linux / ChromeOS Instant Non-Root udev Hardware Access',
    script: [
      '#!/usr/bin/env bash',
      '# PowerStage Pro — Zero-Install udev Rules (Google, Samsung, Motorola, Qualcomm, MediaTek, Apple, Zebra)',
      'set -euo pipefail',
      'cat << \'EOF\' | sudo tee /etc/udev/rules.d/99-powerstage-zeroinstall.rules >/dev/null',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", MODE="0666", GROUP="plugdev"',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="04e8", MODE="0666", GROUP="plugdev"',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="22b8", MODE="0666", GROUP="plugdev"',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="05c6", MODE="0666", GROUP="plugdev"',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="0e8d", MODE="0666", GROUP="plugdev"',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="05ac", MODE="0666", GROUP="plugdev"',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="0a5f", MODE="0666", GROUP="plugdev"',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="2717", MODE="0666", GROUP="plugdev"',
      'EOF',
      'sudo udevadm control --reload-rules && sudo udevadm trigger',
      'adb kill-server 2>/dev/null || true',
      'echo "PowerStage udev rules active and exclusive ADB lock released."',
    ].join('\n'),
  };
}
