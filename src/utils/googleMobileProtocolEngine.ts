/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Google Mobile Phone Protocols Engine (Pixel / Tensor / AOSP / Android)
 * Covers:
 *  - Google VID 0x18D1 complete USB PID catalog (ADB, Fastboot, fastbootd, Sideload, MTP, PTP, RNDIS, MIDI, AOA v1/v2, Pixel Diag)
 *  - Live WebUSB Fastboot & fastbootd protocol runner (reusing sharedWebUsbFastboot)
 *  - Live WebUSB Android Open Accessory (AOA v1 & v2) EP0 handshake & HID frame builders (Requests 51–57)
 *  - Live WebUSB ADB Pixel / Tensor hardware & AVB / Titan M2 / A/B slot telemetry collector
 *  - Live WebSerial Pixel Modem (Samsung Shannon 5123/5300/5400 & Qualcomm) AT console
 *  - Live WebBluetooth Google Fast Pair Service (GFPS UUID 0xFE2C) scanner
 *  - Linux-only host commands for AVB 2.0, ADB Sideload, Wireless mDNS TLS, Cast, Matter, Nearby/Quick Share, Android Auto & Zero-Touch
 */

import { getSafeNavigatorSerial, getSafeNavigatorUsb } from './universalUsbConnector';
import {
  requestBluetoothDeviceSafe,
  requestSerialPortSafe,
  requestUsbDeviceSafe,
} from './hardwarePolicyGuard';
import { sharedWebUsbFastboot } from './webUsbFastbootTransport';
import { executeLiveAdbShell } from './hardwareAdbBridge';
import { toHexString } from './webUsbBareMetalTransports';

export const GOOGLE_VENDOR_ID = 0x18d1;
export const GOOGLE_FAST_PAIR_SERVICE_UUID = 0xfe2c;

export interface GoogleUsbPidDescriptor {
  pid: number;
  pidHex: string;
  modeName: string;
  protocolStack: string;
  linuxDrivers: string[];
  description: string;
}

export const GOOGLE_USB_PID_CATALOG: GoogleUsbPidDescriptor[] = [
  {
    pid: 0x4ee0,
    pidHex: '0x4EE0',
    modeName: 'Fastboot Bootloader (Pixel / Nexus ABL)',
    protocolStack: 'AOSP Fastboot Bulk (0xFF/0x42/0x03)',
    linuxDrivers: ['usbfs (fastboot)'],
    description: 'Hardware bootloader Fastboot mode for getvar, slot switching, flashing, and OEM unlock.',
  },
  {
    pid: 0x4ee1,
    pidHex: '0x4EE1',
    modeName: 'MTP (File Transfer)',
    protocolStack: 'MTP / PTP v1.1 (0x06/0x01)',
    linuxDrivers: ['usbfs (libmtp / gvfs-mtp)'],
    description: 'Android Media Transfer Protocol file transfer interface.',
  },
  {
    pid: 0x4ee2,
    pidHex: '0x4EE2',
    modeName: 'MTP + ADB',
    protocolStack: 'MTP + ADB (0xFF/0x42/0x01)',
    linuxDrivers: ['usbfs (adb / libmtp)'],
    description: 'Standard Pixel composite mode with File Transfer and USB Debugging enabled.',
  },
  {
    pid: 0x4ee3,
    pidHex: '0x4EE3',
    modeName: 'RNDIS (USB Tethering)',
    protocolStack: 'RNDIS (0xE0/0x01/0x03) / NCM Ethernet',
    linuxDrivers: ['rndis_host', 'cdc_ncm'],
    description: 'USB Ethernet tethering exposing a local host-to-Pixel IPv4/IPv6 network interface.',
  },
  {
    pid: 0x4ee4,
    pidHex: '0x4EE4',
    modeName: 'RNDIS + ADB',
    protocolStack: 'RNDIS + ADB (0xFF/0x42/0x01)',
    linuxDrivers: ['rndis_host', 'usbfs (adb)'],
    description: 'USB Ethernet tethering combined with Android Debug Bridge.',
  },
  {
    pid: 0x4ee5,
    pidHex: '0x4EE5',
    modeName: 'PTP (Camera / Still Image)',
    protocolStack: 'PTP Still Image Class (0x06/0x01/0x01)',
    linuxDrivers: ['usbfs (libgphoto2)'],
    description: 'Picture Transfer Protocol interface for DCIM and camera capture.',
  },
  {
    pid: 0x4ee6,
    pidHex: '0x4EE6',
    modeName: 'PTP + ADB',
    protocolStack: 'PTP + ADB (0xFF/0x42/0x01)',
    linuxDrivers: ['usbfs (libgphoto2 / adb)'],
    description: 'Picture Transfer Protocol paired with USB Debugging.',
  },
  {
    pid: 0x4ee7,
    pidHex: '0x4EE7',
    modeName: 'ADB Only (Charge + Debug)',
    protocolStack: 'ADB CNXN/AUTH/OPEN/WRTE (0xFF/0x42/0x01)',
    linuxDrivers: ['usbfs (adb)'],
    description: 'Minimal charging + Android Debug Bridge USB configuration.',
  },
  {
    pid: 0x4ee8,
    pidHex: '0x4EE8',
    modeName: 'USB MIDI',
    protocolStack: 'USB Audio/MIDI Class (0x01/0x03)',
    linuxDrivers: ['snd_usb_audio'],
    description: 'Low-latency USB-MIDI instrument and controller bridge.',
  },
  {
    pid: 0x4ee9,
    pidHex: '0x4EE9',
    modeName: 'USB MIDI + ADB',
    protocolStack: 'USB MIDI + ADB',
    linuxDrivers: ['snd_usb_audio', 'usbfs (adb)'],
    description: 'USB-MIDI class audio paired with Android Debug Bridge.',
  },
  {
    pid: 0x4eea,
    pidHex: '0x4EEA',
    modeName: 'Pixel Tensor Diagnostic / Modem Composite',
    protocolStack: 'Shannon DM / RMNET / AT Serial + ADB',
    linuxDrivers: ['cdc_acm', 'option', 'usbfs'],
    description: 'Google Tensor (GS101/GS201/Zuma/ZumaPro) engineering diagnostic composition.',
  },
  {
    pid: 0x2d00,
    pidHex: '0x2D00',
    modeName: 'AOA v1 (Android Open Accessory)',
    protocolStack: 'AOA Bulk Stream (EP0 Req 51/52/53)',
    linuxDrivers: ['usbfs (aoa / android-auto)'],
    description: 'Accessory mode active (used by Android Auto wired projection and USB accessories).',
  },
  {
    pid: 0x2d01,
    pidHex: '0x2D01',
    modeName: 'AOA v1 + ADB',
    protocolStack: 'AOA Bulk + ADB (0xFF/0x42/0x01)',
    linuxDrivers: ['usbfs (aoa + adb)'],
    description: 'Android Open Accessory mode with concurrent ADB debugging interface.',
  },
  {
    pid: 0x2d02,
    pidHex: '0x2D02',
    modeName: 'AOA v2 Audio',
    protocolStack: 'AOA v2 USB Audio Class (Req 58)',
    linuxDrivers: ['snd_usb_audio'],
    description: 'Android Open Accessory v2 PCM audio routing mode.',
  },
  {
    pid: 0x2d04,
    pidHex: '0x2D04',
    modeName: 'AOA v2 Accessory + Audio',
    protocolStack: 'AOA v2 Bulk + Audio + HID (Req 54–58)',
    linuxDrivers: ['usbfs', 'snd_usb_audio'],
    description: 'Combined AOA v2 bulk projection, PCM audio, and virtual HID input.',
  },
  {
    pid: 0x2d05,
    pidHex: '0x2D05',
    modeName: 'AOA v2 Accessory + Audio + ADB',
    protocolStack: 'AOA v2 Bulk + Audio + ADB',
    linuxDrivers: ['usbfs', 'snd_usb_audio'],
    description: 'Full AOA v2 engineering mode with USB Debugging enabled.',
  },
  {
    pid: 0xd001,
    pidHex: '0xD001',
    modeName: 'Recovery ADB Sideload (minadbd)',
    protocolStack: 'ADB Sideload Protocol (sideload-host:)',
    linuxDrivers: ['usbfs (adb sideload)'],
    description: 'Android Recovery sideload transport for signed OTA zip verification and flashing.',
  },
  {
    pid: 0xd00d,
    pidHex: '0xD00D',
    modeName: 'Fastboot / fastbootd (Userspace Dynamic Partitions)',
    protocolStack: 'AOSP Fastboot Bulk (0xFF/0x42/0x03)',
    linuxDrivers: ['usbfs (fastboot)'],
    description: 'Userspace fastbootd (recovery) or bootloader fastboot supporting logical super partitions.',
  },
];

export function classifyGooglePid(pid: number): GoogleUsbPidDescriptor | null {
  return GOOGLE_USB_PID_CATALOG.find((item) => item.pid === pid) || null;
}

/* =========================================================================
   1. ANDROID OPEN ACCESSORY (AOA v1 & v2) LIVE WEBUSB ENGINE
   ========================================================================= */

export const AOA_CONTROL_REQUESTS = {
  GET_PROTOCOL: 51,
  SEND_STRING: 52,
  START_ACCESSORY: 53,
  REGISTER_HID: 54,
  UNREGISTER_HID: 55,
  SET_HID_REPORT_DESC: 56,
  SEND_HID_EVENT: 57,
  SET_AUDIO_MODE: 58,
} as const;

export interface AoaIdentityStrings {
  manufacturer: string;
  model: string;
  description: string;
  version: string;
  uri: string;
  serial: string;
}

export const DEFAULT_AOA_IDENTITY: AoaIdentityStrings = {
  manufacturer: 'Google',
  model: 'Android Auto / PowerStage Host',
  description: 'AOSP Accessory & Projection Probe',
  version: '2.0',
  uri: 'https://source.android.com/docs/core/interaction/accessories/aoa2',
  serial: 'PS-AOA-0001',
};

export interface GoogleAoaLiveResult {
  ok: boolean;
  deviceLabel?: string;
  vidHex?: string;
  pidHex?: string;
  aoaProtocolVersion?: number;
  switchedToAccessory?: boolean;
  logs: string[];
  error?: string;
}

/**
 * Probes any connected Android/Google phone via WebUSB EP0 for AOA v1/v2 support (Req 51).
 * Optionally sends AOA identity strings (Req 52) and triggers accessory re-enumeration (Req 53).
 */
export async function probeGoogleAoaLive(
  switchToAccessory = false,
  identity: AoaIdentityStrings = DEFAULT_AOA_IDENTITY
): Promise<GoogleAoaLiveResult> {
  const usb = getSafeNavigatorUsb();
  const logs: string[] = [];

  if (!usb) {
    return { ok: false, logs, error: 'WebUSB API is unavailable in this browser.' };
  }

  let dev: any = null;
  try {
    logs.push('Opening WebUSB picker for Google / Android device (AOA EP0 probe)...');
    dev = await requestUsbDeviceSafe(usb, {
      filters: [{ vendorId: GOOGLE_VENDOR_ID }, { classCode: 0xff }, { classCode: 0x06 }],
    });

    const vidHex = `0x${dev.vendorId.toString(16).padStart(4, '0').toUpperCase()}`;
    const pidHex = `0x${dev.productId.toString(16).padStart(4, '0').toUpperCase()}`;
    const deviceLabel = `${dev.manufacturerName || 'Google/Android'} ${dev.productName || 'Handset'}`.trim();
    logs.push(`Selected ${deviceLabel} (${vidHex}:${pidHex}).`);

    await dev.open();
    logs.push('EP0 TX: AOA_GET_PROTOCOL (bmRequestType=0xC0, bRequest=51, wLength=2)');

    const res = await dev.controlTransferIn(
      {
        requestType: 'vendor',
        recipient: 'device',
        request: AOA_CONTROL_REQUESTS.GET_PROTOCOL,
        value: 0,
        index: 0,
      },
      2
    );

    if (res.status !== 'ok' || !res.data || res.data.byteLength < 2) {
      await dev.close();
      return {
        ok: false,
        deviceLabel,
        vidHex,
        pidHex,
        logs,
        error: `AOA_GET_PROTOCOL returned status=${res.status}. Device may be in bootloader or locked state.`,
      };
    }

    const version = res.data.getUint16(0, true);
    logs.push(`EP0 RX: AOA protocol version = v${version} (${version >= 2 ? 'AOA v2: Bulk + Audio + HID' : version === 1 ? 'AOA v1: Bulk' : 'Unsupported'})`);

    let switched = false;
    if (version >= 1 && switchToAccessory) {
      const encoder = new TextEncoder();
      const strings = [
        identity.manufacturer,
        identity.model,
        identity.description,
        identity.version,
        identity.uri,
        identity.serial,
      ];
      for (let idx = 0; idx < strings.length; idx++) {
        const bytes = encoder.encode(`${strings[idx]}\0`);
        await dev.controlTransferOut(
          {
            requestType: 'vendor',
            recipient: 'device',
            request: AOA_CONTROL_REQUESTS.SEND_STRING,
            value: 0,
            index: idx,
          },
          bytes
        );
        logs.push(`EP0 TX: AOA_SEND_STRING[${idx}] = "${strings[idx]}"`);
      }

      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: AOA_CONTROL_REQUESTS.START_ACCESSORY,
        value: 0,
        index: 0,
      });
      switched = true;
      logs.push('EP0 TX: AOA_START_ACCESSORY (bRequest=53) sent. Device will re-enumerate as 0x18D1:0x2D00/0x2D01.');
    }

    await dev.close();
    return {
      ok: version >= 1,
      deviceLabel,
      vidHex,
      pidHex,
      aoaProtocolVersion: version,
      switchedToAccessory: switched,
      logs,
    };
  } catch (err: any) {
    try {
      if (dev?.opened) await dev.close();
    } catch {
      // ignore
    }
    return {
      ok: false,
      logs,
      error: err?.message || 'Google AOA WebUSB probe cancelled or failed.',
    };
  }
}

/* =========================================================================
   2. AOSP FASTBOOT & FASTBOOTD LIVE WEBUSB ENGINE
   ========================================================================= */

export interface GoogleFastbootLiveResult {
  ok: boolean;
  productName?: string;
  serialNumber?: string;
  vidHex?: string;
  pidHex?: string;
  isUserspaceFastbootd?: boolean;
  variables: Record<string, string>;
  logs: string[];
  error?: string;
}

export async function probeGoogleFastbootLive(): Promise<GoogleFastbootLiveResult> {
  const logs: string[] = [];
  try {
    const info = await sharedWebUsbFastboot.connect((status) => logs.push(status), false);
    const extraVars = [
      'product',
      'variant',
      'version-bootloader',
      'version-baseband',
      'serialno',
      'secure',
      'unlocked',
      'current-slot',
      'slot-count',
      'is-userspace',
      'max-download-size',
      'battery-voltage',
    ];
    const vars: Record<string, string> = { ...info.variables };
    for (const key of extraVars) {
      if (vars[key]) continue;
      try {
        const res = await sharedWebUsbFastboot.command(`getvar:${key}`);
        if (res.status === 'OKAY' && res.payload) {
          vars[key] = res.payload;
        }
      } catch {
        // ignore unsupported vars
      }
    }
    logs.push(`Collected ${Object.keys(vars).length} Fastboot bootloader variables.`);
    return {
      ok: true,
      productName: info.productName,
      serialNumber: info.serialNumber || vars.serialno,
      vidHex: `0x${info.vendorId.toString(16).padStart(4, '0').toUpperCase()}`,
      pidHex: `0x${info.productId.toString(16).padStart(4, '0').toUpperCase()}`,
      isUserspaceFastbootd: vars['is-userspace'] === 'yes',
      variables: vars,
      logs,
    };
  } catch (err: any) {
    return {
      ok: false,
      variables: {},
      logs,
      error: err?.message || 'Fastboot WebUSB connect failed.',
    };
  }
}

export async function sendGoogleFastbootRawCommand(
  command: string
): Promise<{ ok: boolean; status: string; payload: string; infoMessages: string[] }> {
  const trimmed = command.trim();
  if (!trimmed) {
    return { ok: false, status: 'FAIL', payload: 'Empty command', infoMessages: [] };
  }
  if (sharedWebUsbFastboot.isConnected()) {
    const res = await sharedWebUsbFastboot.command(trimmed);
    return {
      ok: res.status === 'OKAY' || res.status === 'DATA',
      status: res.status,
      payload: res.payload,
      infoMessages: res.infoMessages,
    };
  }
  // Uses registered universal Fastboot delegate (Native WebView -> Host Bridge -> Switchboard WSS) or connects WebUSB
  try {
    const res = await sharedWebUsbFastboot.command(trimmed);
    return {
      ok: res.status === 'OKAY' || res.status === 'DATA',
      status: res.status,
      payload: res.payload,
      infoMessages: res.infoMessages,
    };
  } catch {
    await sharedWebUsbFastboot.connect(undefined, true);
    const res = await sharedWebUsbFastboot.command(trimmed);
    return {
      ok: res.status === 'OKAY' || res.status === 'DATA',
      status: res.status,
      payload: res.payload,
      infoMessages: res.infoMessages,
    };
  }
}

/* =========================================================================
   3. GOOGLE PIXEL / AOSP ADB TELEMETRY COLLECTOR
   ========================================================================= */

export interface GoogleAdbTelemetrySnapshot {
  ok: boolean;
  transport: string;
  fields: Record<string, string>;
  rawOutput: string;
  error?: string;
}

export async function probeGoogleAdbTelemetry(): Promise<GoogleAdbTelemetrySnapshot> {
  const cmd = [
    'echo "MODEL=$(getprop ro.product.model)"',
    'echo "DEVICE=$(getprop ro.product.device)"',
    'echo "MANUFACTURER=$(getprop ro.product.manufacturer)"',
    'echo "HARDWARE=$(getprop ro.hardware) SOC=$(getprop ro.soc.model)"',
    'echo "ANDROID=$(getprop ro.build.version.release) SDK=$(getprop ro.build.version.sdk) PATCH=$(getprop ro.build.version.security_patch)"',
    'echo "BUILD=$(getprop ro.build.id)"',
    'echo "BOOTLOADER=$(getprop ro.bootloader)"',
    'echo "BASEBAND=$(getprop gsm.version.baseband)"',
    'echo "SLOT=$(getprop ro.boot.slot_suffix)"',
    'echo "AVB_STATE=$(getprop ro.boot.verifiedbootstate) VBMETA=$(getprop ro.boot.vbmeta.device_state) FLASH_LOCKED=$(getprop ro.boot.flash.locked)"',
    'echo "USB_CONFIG=$(getprop sys.usb.config) USB_STATE=$(getprop sys.usb.state)"',
    'echo "STRONGBOX=$(pm has-feature android.hardware.strongbox_keystore 2>/dev/null || echo unknown)"',
    'echo "DYNAMIC_PARTITIONS=$(getprop ro.boot.dynamic_partitions)"',
  ].join(' ; ');

  const res = await executeLiveAdbShell(cmd);
  const fields: Record<string, string> = {};
  if (res.ok && res.stdout) {
    for (const line of res.stdout.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k) fields[k] = v;
      }
    }
  }
  return {
    ok: res.ok,
    transport: res.transport,
    fields,
    rawOutput: res.stdout || res.stderr || res.error || '',
    error: res.ok ? undefined : res.error || res.stderr || 'No active ADB transport.',
  };
}

/* =========================================================================
   4. PIXEL MODEM (SHANNON / QUALCOMM) AT WEBSERIAL CONSOLE
   ========================================================================= */

export const GOOGLE_PIXEL_AT_PRESETS = [
  { command: 'ATI', label: 'Modem Identification', description: 'Queries baseband manufacturer, model, and revision.' },
  { command: 'AT+CGMI', label: 'Modem Vendor (Shannon / Qualcomm)', description: 'Returns baseband vendor string.' },
  { command: 'AT+CGMM', label: 'Baseband Chip Model', description: 'Identifies Shannon 5123/5300/5400 or Snapdragon X-series modem.' },
  { command: 'AT+CGMR', label: 'Baseband Firmware Revision', description: 'Reads active radio firmware version.' },
  { command: 'AT+CGSN', label: 'Read IMEI', description: 'Queries modem hardware IMEI.' },
  { command: 'AT+CSQ', label: 'RF Signal Quality (RSSI)', description: 'Returns cellular RSSI and bit error rate.' },
  { command: 'AT+COPS?', label: 'Registered PLMN / Carrier', description: 'Reads current cellular network operator.' },
];

export async function runGooglePixelAtWebSerial(
  commands: string[],
  baudRate = 115200
): Promise<{
  ok: boolean;
  portInfo?: string;
  transcript: Array<{ command: string; response: string }>;
  error?: string;
}> {
  const serial = getSafeNavigatorSerial();
  if (!serial) {
    return {
      ok: false,
      transcript: [],
      error: 'WebSerial API is unavailable in this browser.',
    };
  }

  let port: any = null;
  const transcript: Array<{ command: string; response: string }> = [];
  try {
    port = await requestSerialPortSafe(serial, {
      filters: [{ usbVendorId: GOOGLE_VENDOR_ID }, { usbVendorId: 0x05c6 }],
    });
    const info = port.getInfo?.() || {};
    const portInfo = info.usbVendorId
      ? `VID 0x${info.usbVendorId.toString(16).padStart(4, '0').toUpperCase()} : PID 0x${(info.usbProductId || 0).toString(16).padStart(4, '0').toUpperCase()}`
      : 'Pixel Serial Port';

    await port.open({ baudRate });
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const writer = port.writable.getWriter();
    const reader = port.readable.getReader();

    for (const rawCmd of commands) {
      const cmd = rawCmd.trim();
      if (!cmd) continue;
      await writer.write(encoder.encode(`${cmd}\r\n`));
      let collected = '';
      const deadline = Date.now() + 900;
      while (Date.now() < deadline) {
        const chunk = await Promise.race([
          reader.read(),
          new Promise<{ value?: Uint8Array; done: boolean }>((resolve) =>
            setTimeout(() => resolve({ done: true }), Math.max(40, deadline - Date.now()))
          ),
        ]);
        if (chunk.value && chunk.value.length > 0) {
          collected += decoder.decode(chunk.value, { stream: true });
          if (collected.includes('\nOK') || collected.includes('\nERROR')) break;
        } else {
          break;
        }
      }
      transcript.push({ command: cmd, response: collected.trim() || '(no response within 900ms)' });
    }

    try {
      reader.releaseLock();
      writer.releaseLock();
      await port.close();
    } catch {
      // ignore
    }

    return { ok: true, portInfo, transcript };
  } catch (err: any) {
    try {
      if (port?.readable || port?.writable) await port.close();
    } catch {
      // ignore
    }
    return {
      ok: false,
      transcript,
      error: err?.message || 'Pixel serial port request cancelled or failed.',
    };
  }
}

/* =========================================================================
   5. GOOGLE FAST PAIR SERVICE (GFPS — BLE 0xFE2C) LIVE WEB BLUETOOTH PROBE
   ========================================================================= */

export interface FastPairBleProbeResult {
  ok: boolean;
  deviceName?: string;
  deviceId?: string;
  gattConnected?: boolean;
  characteristics?: Array<{ uuid: string; properties: string[]; sampleHex?: string }>;
  error?: string;
}

export async function probeGoogleFastPairBle(): Promise<FastPairBleProbeResult> {
  const bt = typeof navigator !== 'undefined' ? (navigator as any).bluetooth : null;
  if (!bt) {
    return {
      ok: false,
      error: 'Web Bluetooth API is unavailable in this browser. Open in Chromium over HTTPS.',
    };
  }

  try {
    const device = await requestBluetoothDeviceSafe(bt, {
      filters: [{ services: [GOOGLE_FAST_PAIR_SERVICE_UUID] }],
      optionalServices: [GOOGLE_FAST_PAIR_SERVICE_UUID, 'device_information'],
    });

    const characteristics: Array<{ uuid: string; properties: string[]; sampleHex?: string }> = [];
    let gattConnected = false;

    if (device.gatt) {
      const server = await device.gatt.connect();
      gattConnected = Boolean(server?.connected);
      try {
        const svc = await server.getPrimaryService(GOOGLE_FAST_PAIR_SERVICE_UUID);
        const chars = await svc.getCharacteristics();
        for (const ch of chars) {
          const props: string[] = [];
          if (ch.properties?.read) props.push('read');
          if (ch.properties?.write) props.push('write');
          if (ch.properties?.notify) props.push('notify');
          let sampleHex: string | undefined;
          if (ch.properties?.read) {
            try {
              const val = await ch.readValue();
              sampleHex = toHexString(new Uint8Array(val.buffer), 24);
            } catch {
              // some GFPS characteristics require encrypted pairing
            }
          }
          characteristics.push({ uuid: ch.uuid, properties: props, sampleHex });
        }
      } catch {
        // service not readable without pairing
      } finally {
        try {
          server.disconnect();
        } catch {
          // ignore
        }
      }
    }

    return {
      ok: true,
      deviceName: device.name || 'Google Fast Pair Accessory',
      deviceId: device.id,
      gattConnected,
      characteristics,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Fast Pair BLE scan cancelled or unsupported.',
    };
  }
}

/* =========================================================================
   6. FULL GOOGLE MOBILE PROTOCOL SUITE REFERENCE (LINUX-ONLY COMMANDS)
   ========================================================================= */

export interface GoogleProtocolSpec {
  id: string;
  name: string;
  layer: 'Bootloader & Flashing' | 'USB & Wired' | 'Wireless & Ecosystem' | 'Security & Enterprise';
  transport: string;
  summary: string;
  linuxCommand: string;
  adbCommand?: string;
}

export const GOOGLE_PROTOCOL_SPECS: GoogleProtocolSpec[] = [
  {
    id: 'aosp-adb-tls',
    name: 'ADB (USB CNXN/AUTH + Wireless TLS mDNS)',
    layer: 'USB & Wired',
    transport: 'WebUSB (0xFF/0x42/0x01) · TCP/TLS (_adb-tls-connect._tcp)',
    summary: 'RSA-2048 authenticated Android Debug Bridge over USB bulk pipes and Android 11+ SPAKE2+ TLS wireless pairing.',
    linuxCommand: `#!/usr/bin/env bash
# Discover Wireless ADB TLS pairing & connect services on Linux via mDNS
avahi-browse -r -t _adb-tls-pairing._tcp _adb-tls-connect._tcp 2>/dev/null || adb mdns services
adb devices -l`,
    adbCommand: 'getprop ro.product.model && getprop ro.build.fingerprint && getprop sys.usb.config',
  },
  {
    id: 'fastboot-fastbootd',
    name: 'Fastboot & Userspace fastbootd (Dynamic Partitions)',
    layer: 'Bootloader & Flashing',
    transport: 'WebUSB Bulk (0xFF/0x42/0x03) · VID 0x18D1 PID 0x4EE0/0xD00D',
    summary: 'ASCII command/response protocol (OKAY/FAIL/DATA/INFO) for A/B slot flashing, logical super partitions, and bootloader variables.',
    linuxCommand: `#!/usr/bin/env bash
# Inspect Pixel Fastboot bootloader & dynamic partition layout on Linux
fastboot devices -l
fastboot getvar all 2>&1 | grep -E "product|variant|slot|unlocked|secure|is-userspace|version-bootloader"`,
  },
  {
    id: 'adb-sideload-ota',
    name: 'Recovery ADB Sideload & Seamless A/B OTA (update_engine)',
    layer: 'Bootloader & Flashing',
    transport: 'USB 0x18D1:0xD001 (minadbd) · payload.bin Streaming',
    summary: 'Signed full/incremental OTA update streaming over Recovery minadbd and background Virtual A/B snapshot updates via update_engine.',
    linuxCommand: `#!/usr/bin/env bash
# Linux ADB Recovery sideload & live update_engine status check
adb devices -l
# To sideload a signed Google Factory/OTA zip in Recovery:
# adb sideload ./ota_image.zip
adb shell dumpsys android.os.UpdateEngineService 2>/dev/null || true`,
    adbCommand:
      'echo "ACTIVE_SLOT=$(getprop ro.boot.slot_suffix) VIRTUAL_AB=$(getprop ro.virtual_ab.enabled)" && dumpsys dropbox --print SYSTEM_BOOT 2>/dev/null | head -n 10',
  },
  {
    id: 'aoa-aap',
    name: 'Android Open Accessory (AOA v1/v2) & Android Auto (AAP)',
    layer: 'USB & Wired',
    transport: 'WebUSB EP0 Req 51–58 -> Bulk 0x18D1:0x2D00..0x2D05',
    summary: 'Host-to-Android USB accessory negotiation, virtual HID injection, PCM audio routing, and Android Auto Protocol (AAP) projection.',
    linuxCommand: `#!/usr/bin/env bash
# Inspect AOA / Android Auto USB descriptors on Linux
lsusb -d 18d1: -v 2>/dev/null | grep -E "idVendor|idProduct|iProduct|bInterfaceClass|bInterfaceSubClass|bInterfaceProtocol"`,
  },
  {
    id: 'mtp-ptp-rndis-ncm',
    name: 'USB Composite (MTP · PTP · RNDIS / CDC-NCM · MIDI · UVC)',
    layer: 'USB & Wired',
    transport: 'WebUSB 0x06/0x01 · rndis_host / cdc_ncm · USB-C UVC',
    summary: 'Standard Android USB Gadget FunctionFS profiles including Pixel USB-C Webcam (UVC), CDC-NCM Ethernet tethering, MTP, and MIDI.',
    linuxCommand: `#!/usr/bin/env bash
# Inspect active Android USB Gadget interfaces & NCM/RNDIS network links on Linux
lsusb -d 18d1:
ip -br link show | grep -E "usb|enx|rndis" || true
v4l2-ctl --list-devices 2>/dev/null | head -n 15 || true`,
    adbCommand: 'svc usb getFunctions && getprop persist.sys.usb.config',
  },
  {
    id: 'pixel-tensor-modem',
    name: 'Pixel Tensor EUB & Shannon / Qualcomm Modem Diag',
    layer: 'Bootloader & Flashing',
    transport: 'WebSerial AT/Diag · WebUSB 0x18D1:0x4EEA / Tensor BootROM',
    summary: 'Google Tensor (GS101/GS201/Zuma/ZumaPro) Shannon 5123/5300/5400 baseband AT/DM channels and Exynos-derived USB Boot recovery.',
    linuxCommand: `#!/usr/bin/env bash
# Inspect Pixel Tensor baseband & serial diag ports on Linux
ls -l /dev/ttyACM* /dev/ttyUSB* 2>/dev/null || true
lsusb -d 18d1: -v 2>/dev/null | grep -E "idProduct|iInterface|bInterfaceClass"`,
    adbCommand:
      'echo "SOC=$(getprop ro.soc.model) HARDWARE=$(getprop ro.hardware) BASEBAND=$(getprop gsm.version.baseband)"',
  },
  {
    id: 'avb-titanm2',
    name: 'Android Verified Boot (AVB 2.0) & Titan M2 StrongBox',
    layer: 'Security & Enterprise',
    transport: 'vbmeta / KeyMint / Hardware Key Attestation',
    summary: 'Cryptographic dm-verity boot chain verification, rollback index protection, and Titan M/M2 StrongBox hardware-backed key attestation.',
    linuxCommand: `#!/usr/bin/env bash
# Audit AVB 2.0 verified boot state & StrongBox KeyMint over Linux ADB
adb shell 'echo "AVB=$(getprop ro.boot.verifiedbootstate) VBMETA=$(getprop ro.boot.vbmeta.device_state) DIGEST=$(getprop ro.boot.vbmeta.digest)"'
adb shell pm list features | grep -E "strongbox|keystore|identity"`,
    adbCommand:
      'echo "AVB=$(getprop ro.boot.verifiedbootstate) VBMETA=$(getprop ro.boot.vbmeta.device_state) LOCKED=$(getprop ro.boot.flash.locked)" && pm list features | grep -E "strongbox|keystore"',
  },
  {
    id: 'gfps-nearby-cast-matter',
    name: 'Google Fast Pair (BLE 0xFE2C), Quick Share, Cast & Matter',
    layer: 'Wireless & Ecosystem',
    transport: 'BLE 0xFE2C · mDNS (_googlecast._tcp / _matter._tcp) · Wi-Fi Direct',
    summary: 'Google wireless discovery protocols covering Fast Pair BLE advertisements, Nearby/Quick Share, Google Cast, and Matter/Thread commissioning.',
    linuxCommand: `#!/usr/bin/env bash
# Browse Google Cast, Matter, and Nearby mDNS services on Linux
avahi-browse -r -t _googlecast._tcp _matter._tcp _matterc._udp 2>/dev/null || true
# Capture BLE Fast Pair (0xFE2C) beacons with btmon:
# sudo btmon | grep -i -A4 "FE2C"`,
    adbCommand:
      'dumpsys bluetooth_manager | grep -E "name:|address:|state:" | head -n 10 && dumpsys wifi | grep -m3 "mWifiInfo"',
  },
  {
    id: 'rcs-ims-esim',
    name: 'IMS / VoLTE / RCS Universal Profile & GSMA eSIM LPA',
    layer: 'Wireless & Ecosystem',
    transport: 'SIP/IMS · LPA SGP.22 (EuiccManager) · CarrierConfig',
    summary: 'Android telephony IMS registration, RCS Jibe/Universal Profile provisioning, and embedded eUICC eSIM profile management.',
    linuxCommand: `#!/usr/bin/env bash
# Query IMS registration, eSIM EuiccManager & carrier config over Linux ADB
adb shell dumpsys telephony.ims 2>/dev/null | head -n 25
adb shell dumpsys euicc_service 2>/dev/null | head -n 20`,
    adbCommand:
      'dumpsys telephony.ims 2>/dev/null | head -n 20 && getprop gsm.operator.alpha && getprop persist.radio.multisim.config',
  },
  {
    id: 'zero-touch-amapi',
    name: 'Android Zero-Touch Enrollment & AMAPI (DPC / QR)',
    layer: 'Security & Enterprise',
    transport: 'HTTPS REST · 6-Tap QR JSON · DevicePolicyManager',
    summary: 'Enterprise zero-touch hardware claiming, Managed Google Play, QR provisioning extras, and Android Management API policies.',
    linuxCommand: `#!/usr/bin/env bash
# Inspect active Device Owner / Profile Owner & provisioning state over Linux ADB
adb shell dpm list-owners 2>/dev/null || true
adb shell 'echo "PROVISIONED=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"'`,
    adbCommand:
      'dpm list-owners 2>/dev/null || true ; echo "PROVISIONED=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"',
  },
];
