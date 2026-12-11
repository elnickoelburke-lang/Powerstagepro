/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Samsung Mobile Protocols Engine
 * Covers:
 *  - USB VID 0x04E8 PID & mode catalog (Odin/LOKE, Composite ADB/MTP/PTP/RNDIS/DM/RMNET, Kies/Smart Switch, Exynos EUB)
 *  - Odin / LOKE v3/v4 binary session packet builders & PIT (0x12349876) binary table parser
 *  - Exynos USB Boot (EUB) WebUSB probe & DNW binary framing
 *  - Samsung CDC-ACM AT Modem WebSerial live transport & +DEVCONINFO parser
 *  - Samsung *#0808# USBSettings 10 compositions (via samsungUsbCompositionProtocols.ts)
 *  - Linux-only host commands for Heimdall, Smart Switch MTP, DeX/USB-PD PPS, Knox, SysDump & Quick Share
 */

import { getSafeNavigatorSerial, getSafeNavigatorUsb } from './universalUsbConnector';
import { requestSerialPortSafe, requestUsbDeviceSafe } from './hardwarePolicyGuard';
import {
  SAMSUNG_LOKE_CONSTANTS,
  SamsungLokeBareMetalTransport,
  findBulkEndpoints,
  toHexString,
} from './webUsbBareMetalTransports';

export const SAMSUNG_VENDOR_ID = 0x04e8;

export interface SamsungUsbPidDescriptor {
  pid: number;
  pidHex: string;
  modeName: string;
  protocolStack: string;
  linuxDrivers: string[];
  description: string;
}

export const SAMSUNG_USB_PID_CATALOG: SamsungUsbPidDescriptor[] = [
  {
    pid: 0x685d,
    pidHex: '0x685D',
    modeName: 'Download Mode (Odin / LOKE)',
    protocolStack: 'LOKE v3/v4 Bulk ("ODIN" -> "LOKE")',
    linuxDrivers: ['usbfs (detach cdc_acm)', 'heimdall'],
    description: 'Samsung SBL/LK bootloader flashing interface accepting PIT and tar.md5 partition streams.',
  },
  {
    pid: 0x6860,
    pidHex: '0x6860',
    modeName: 'MTP + ADB + CDC Modem',
    protocolStack: 'MTP (0x06/0x01) + ADB (0xFF/0x42/0x01) + CDC-ACM AT',
    linuxDrivers: ['cdc_acm', 'usbfs (adb / libmtp)'],
    description: 'Default Galaxy composite mode when USB Debugging is enabled.',
  },
  {
    pid: 0x6861,
    pidHex: '0x6861',
    modeName: 'DM + MODEM (Diag Composite)',
    protocolStack: 'QCDM HDLC Diag + CDC-ACM AT Modem',
    linuxDrivers: ['qcserial', 'option', 'cdc_acm'],
    description: 'Service diagnostics and modem AT channel (*#0808# DM + MODEM).',
  },
  {
    pid: 0x6862,
    pidHex: '0x6862',
    modeName: 'MTP Only (File Transfer)',
    protocolStack: 'MTP / PTP v1.1 (Vendor Ext 0x00000006)',
    linuxDrivers: ['usbfs (libmtp / gvfs-mtp)'],
    description: 'Media Transfer Protocol with Samsung Smart Switch / Kies vendor extensions.',
  },
  {
    pid: 0x6863,
    pidHex: '0x6863',
    modeName: 'RNDIS USB Tethering',
    protocolStack: 'RNDIS (0xE0/0x01/0x03) Ethernet over USB',
    linuxDrivers: ['rndis_host', 'cdc_ether'],
    description: 'Host USB Ethernet bridge for cellular/Wi-Fi tethering and local TCP links.',
  },
  {
    pid: 0x6864,
    pidHex: '0x6864',
    modeName: 'RNDIS + ADB',
    protocolStack: 'RNDIS + ADB (0xFF/0x42/0x01)',
    linuxDrivers: ['rndis_host', 'usbfs (adb)'],
    description: 'Simultaneous USB Ethernet interface and Android Debug Bridge.',
  },
  {
    pid: 0x6865,
    pidHex: '0x6865',
    modeName: 'PTP (Camera / Still Image)',
    protocolStack: 'PTP Still Image Class (0x06/0x01/0x01)',
    linuxDrivers: ['usbfs (libgphoto2)'],
    description: 'Standard Still Image Transfer protocol for DCIM capture and camera access.',
  },
  {
    pid: 0x6866,
    pidHex: '0x6866',
    modeName: 'PTP + ADB',
    protocolStack: 'PTP + ADB (0xFF/0x42/0x01)',
    linuxDrivers: ['usbfs (libgphoto2 / adb)'],
    description: 'Still Image Transfer combined with ADB debugging endpoints.',
  },
  {
    pid: 0x686c,
    pidHex: '0x686C',
    modeName: 'RMNET / RNDIS + DM + MODEM (+ ADPL / QDSS)',
    protocolStack: 'QMI/RMNET + QCDM + CDC-ACM + IPA ADPL + CoreSight QDSS',
    linuxDrivers: ['qmi_wwan', 'cdc_wdm', 'qcserial', 'cdc_acm', 'rndis_host'],
    description: 'Qualcomm Snapdragon Galaxy *#0808# full modem/radio engineering composition.',
  },
  {
    pid: 0x6877,
    pidHex: '0x6877',
    modeName: 'Samsung Accessory / Smart Switch',
    protocolStack: 'Samsung Kies / Smart Switch Control',
    linuxDrivers: ['usbfs', 'cdc_acm'],
    description: 'Samsung backup, restore, and companion transfer USB profile.',
  },
  {
    pid: 0x685e,
    pidHex: '0x685E',
    modeName: 'Recovery Sideload / Factory Boot',
    protocolStack: 'ADB Sideload (minadbd)',
    linuxDrivers: ['usbfs (adb sideload)'],
    description: 'Samsung stock recovery ADB sideload endpoint for signed OTA update.zip.',
  },
  {
    pid: 0x1234,
    pidHex: '0x1234',
    modeName: 'Exynos USB Boot (EUB / BootROM)',
    protocolStack: 'Exynos S5E / Exynos BootROM DNW Bulk',
    linuxDrivers: ['usbfs (exynos-usbdl / dnw)'],
    description: 'Low-level Exynos SoC BootROM USB download mode (BL1/BL2/EL3 recovery).',
  },
];

export function classifySamsungPid(pid: number): SamsungUsbPidDescriptor | null {
  return SAMSUNG_USB_PID_CATALOG.find((item) => item.pid === pid) || null;
}

/* =========================================================================
   1. ODIN / LOKE v3/v4 BINARY PACKETS & PIT PARSER
   ========================================================================= */

export const ODIN_PIT_MAGIC = 0x12349876;

export interface ParsedPitEntry {
  binaryType: number;
  deviceType: number;
  identifier: number;
  attributes: number;
  updateAttributes: number;
  blockSizeOrOffset: number;
  blockCount: number;
  partitionName: string;
  flashFilename: string;
  fotaFilename: string;
}

export interface ParsedPitTable {
  valid: boolean;
  magicHex: string;
  entryCount: number;
  cpuOrComTar2: string;
  entries: ParsedPitEntry[];
  rawByteLength: number;
  note?: string;
}

function readAsciiZ(bytes: Uint8Array, offset: number, maxLen: number): string {
  let end = offset;
  const limit = Math.min(bytes.length, offset + maxLen);
  while (end < limit && bytes[end] !== 0) {
    end++;
  }
  return new TextDecoder().decode(bytes.slice(offset, end)).trim();
}

/**
 * Parses a real Samsung PIT (Partition Information Table) binary buffer.
 * Header: 28 bytes (magic 0x12349876 LE at offset 0, entryCount uint32 LE at offset 4).
 * Entries: 132 bytes each starting at offset 28.
 */
export function parseSamsungPitBinary(bytes: Uint8Array): ParsedPitTable {
  if (bytes.length < 28) {
    return {
      valid: false,
      magicHex: '0x00000000',
      entryCount: 0,
      cpuOrComTar2: '',
      entries: [],
      rawByteLength: bytes.length,
      note: `Buffer too short (${bytes.length} bytes; PIT header requires >= 28 bytes).`,
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  const entryCount = view.getUint32(4, true);
  const cpuOrComTar2 = readAsciiZ(bytes, 8, 20);
  const magicHex = `0x${magic.toString(16).padStart(8, '0').toUpperCase()}`;

  if (magic !== ODIN_PIT_MAGIC) {
    return {
      valid: false,
      magicHex,
      entryCount,
      cpuOrComTar2,
      entries: [],
      rawByteLength: bytes.length,
      note: `Unexpected PIT magic ${magicHex} (expected 0x12349876).`,
    };
  }

  const entries: ParsedPitEntry[] = [];
  const maxEntries = Math.min(entryCount, Math.floor((bytes.length - 28) / 132));
  for (let i = 0; i < maxEntries; i++) {
    const base = 28 + i * 132;
    entries.push({
      binaryType: view.getUint32(base + 0, true),
      deviceType: view.getUint32(base + 4, true),
      identifier: view.getUint32(base + 8, true),
      attributes: view.getUint32(base + 12, true),
      updateAttributes: view.getUint32(base + 16, true),
      blockSizeOrOffset: view.getUint32(base + 20, true),
      blockCount: view.getUint32(base + 24, true),
      partitionName: readAsciiZ(bytes, base + 36, 32),
      flashFilename: readAsciiZ(bytes, base + 68, 32),
      fotaFilename: readAsciiZ(bytes, base + 100, 32),
    });
  }

  return {
    valid: true,
    magicHex,
    entryCount,
    cpuOrComTar2,
    entries,
    rawByteLength: bytes.length,
  };
}

/**
 * Builds a 1024-byte little-endian Odin/LOKE control packet (session begin, PIT request, end session).
 */
export function buildOdinControlPacket(
  commandId: number,
  subCommand = 0,
  param1 = 0,
  param2 = 0
): Uint8Array {
  const pkt = new Uint8Array(1024);
  const view = new DataView(pkt.buffer);
  view.setUint32(0, commandId >>> 0, true);
  view.setUint32(4, subCommand >>> 0, true);
  view.setUint32(8, param1 >>> 0, true);
  view.setUint32(12, param2 >>> 0, true);
  return pkt;
}

export interface OdinLiveProbeResult {
  ok: boolean;
  deviceName?: string;
  vidHex?: string;
  pidHex?: string;
  handshakeAck?: boolean;
  pitTable?: ParsedPitTable;
  logs: string[];
  error?: string;
}

/**
 * Connects to a physical Samsung device in Download Mode (0x04E8:0x685D),
 * performs the "ODIN" -> "LOKE" handshake, and optionally requests the PIT binary table.
 */
export async function probeSamsungOdinLive(requestPit = true): Promise<OdinLiveProbeResult> {
  const logs: string[] = [];
  const transport = new SamsungLokeBareMetalTransport((entry) => {
    logs.push(`[${entry.direction}] ${entry.description}${entry.bytesHex ? ` (${entry.bytesHex})` : ''}`);
  });

  try {
    const dev = await transport.requestDevice();
    await transport.openAndClaim(dev);
    const ack = await transport.executeLokeHandshake();
    let pitTable: ParsedPitTable | undefined;

    if (ack && requestPit) {
      const pitRaw = await transport.downloadPitPartitionTable();
      pitTable = parseSamsungPitBinary(pitRaw);
      logs.push(
        pitTable.valid
          ? `[PIT] Parsed ${pitTable.entries.length} partition entries (magic ${pitTable.magicHex}).`
          : `[PIT] ${pitTable.note || 'Received raw response.'}`
      );
    }

    await transport.close();
    return {
      ok: ack,
      deviceName: dev.productName || 'Samsung Download Mode',
      vidHex: `0x${dev.vendorId.toString(16).padStart(4, '0').toUpperCase()}`,
      pidHex: `0x${dev.productId.toString(16).padStart(4, '0').toUpperCase()}`,
      handshakeAck: ack,
      pitTable,
      logs,
      error: ack ? undefined : 'Device did not return LOKE handshake magic.',
    };
  } catch (err: any) {
    await transport.close().catch(() => {});
    return {
      ok: false,
      logs,
      error: err?.message || 'Samsung Odin/LOKE WebUSB connection failed.',
    };
  }
}

/* =========================================================================
   2. EXYNOS USB BOOT (EUB / DNW) PROTOCOL
   ========================================================================= */

/**
 * Builds an Exynos DNW download packet:
 * [4B LE loadAddress] [4B LE totalSize = payload + 10] [payload...] [2B LE 16-bit additive checksum]
 */
export function buildExynosDnwFrame(loadAddress: number, payload: Uint8Array): Uint8Array {
  const totalLen = payload.length + 10;
  const frame = new Uint8Array(totalLen);
  const view = new DataView(frame.buffer);
  view.setUint32(0, loadAddress >>> 0, true);
  view.setUint32(4, totalLen >>> 0, true);
  frame.set(payload, 8);

  let checksum = 0;
  for (let i = 0; i < payload.length; i++) {
    checksum = (checksum + payload[i]) & 0xffff;
  }
  view.setUint16(8 + payload.length, checksum, true);
  return frame;
}

export interface ExynosEubProbeResult {
  ok: boolean;
  deviceLabel?: string;
  vidHex?: string;
  pidHex?: string;
  interfaceNumber?: number;
  bulkIn?: number;
  bulkOut?: number;
  packetSize?: number;
  sampleDnwHeaderHex?: string;
  error?: string;
}

export async function probeSamsungExynosEub(): Promise<ExynosEubProbeResult> {
  const usb = getSafeNavigatorUsb();
  if (!usb) {
    return { ok: false, error: 'WebUSB API is not available in this browser.' };
  }

  let dev: any = null;
  try {
    dev = await requestUsbDeviceSafe(usb, {
      filters: [
        { vendorId: SAMSUNG_VENDOR_ID, productId: 0x1234 },
        { vendorId: SAMSUNG_VENDOR_ID, productId: 0x1235 },
        { vendorId: SAMSUNG_VENDOR_ID },
      ],
    });

    await dev.open();
    if (!dev.configuration) await dev.selectConfiguration(1);

    let epMatch: ReturnType<typeof findBulkEndpoints> = null;
    for (const iface of dev.configuration?.interfaces || []) {
      const m = findBulkEndpoints(iface);
      if (m) {
        epMatch = m;
        break;
      }
    }

    const sampleFrame = buildExynosDnwFrame(0x02021400, new Uint8Array([0x53, 0x35, 0x45, 0x00]));
    if (epMatch) {
      await dev.claimInterface(epMatch.interfaceNumber);
      await dev.releaseInterface(epMatch.interfaceNumber);
    }
    await dev.close();

    return {
      ok: true,
      deviceLabel: dev.productName || 'Samsung Exynos EUB BootROM',
      vidHex: `0x${dev.vendorId.toString(16).padStart(4, '0').toUpperCase()}`,
      pidHex: `0x${dev.productId.toString(16).padStart(4, '0').toUpperCase()}`,
      interfaceNumber: epMatch?.interfaceNumber,
      bulkIn: epMatch?.bulkIn,
      bulkOut: epMatch?.bulkOut,
      packetSize: epMatch?.packetSize,
      sampleDnwHeaderHex: toHexString(sampleFrame, 16),
    };
  } catch (err: any) {
    try {
      if (dev?.opened) await dev.close();
    } catch {
      // ignore
    }
    return { ok: false, error: err?.message || 'Exynos EUB probe cancelled or failed.' };
  }
}

/* =========================================================================
   3. SAMSUNG CDC-ACM AT MODEM PROTOCOL (WEBSERIAL)
   ========================================================================= */

export interface SamsungAtCommandPreset {
  command: string;
  label: string;
  category: 'Identity' | 'CSC & Region' | 'Diagnostics' | 'Power & Boot';
  description: string;
}

export const SAMSUNG_AT_COMMAND_PRESETS: SamsungAtCommandPreset[] = [
  {
    command: 'AT+DEVCONINFO',
    label: 'Device Identity & Lock Info',
    category: 'Identity',
    description: 'Returns model (MN), serial (SN), active CSC, firmware, UN, and lock flags.',
  },
  {
    command: 'AT+VERSNAME=1,0,0',
    label: 'AP / CP / CSC Firmware Versions',
    category: 'Identity',
    description: 'Reads bootloader, AP, CP modem, and CSC build strings.',
  },
  {
    command: 'AT+IMEINUM',
    label: 'Query Modem IMEI',
    category: 'Identity',
    description: 'Queries primary baseband IMEI over Samsung CDC-ACM modem port.',
  },
  {
    command: 'AT+PRECONFG=1,0',
    label: 'Read Active CSC Sales Code',
    category: 'CSC & Region',
    description: 'Reads currently provisioned regional CSC sales code (e.g., XAA, TMB, EUX).',
  },
  {
    command: 'AT+PRECONFG=2,XAA',
    label: 'Switch CSC to XAA (Unlocked)',
    category: 'CSC & Region',
    description: 'Requests CSC reconfiguration to XAA on supported multi-CSC firmware.',
  },
  {
    command: 'AT+SYSSCOPE=1,0',
    label: 'SysScope Official Status',
    category: 'Diagnostics',
    description: 'Queries Samsung system integrity status (Official vs Custom).',
  },
  {
    command: 'AT+KSTRINGB=0,3',
    label: 'Security & Reactivation Telemetry',
    category: 'Diagnostics',
    description: 'Reads modem-side security string and carrier lock flags.',
  },
  {
    command: 'AT+FUS?',
    label: 'Reboot to Download Mode (Odin)',
    category: 'Power & Boot',
    description: 'Signals Samsung baseband to trigger reboot into Odin/LOKE Download Mode.',
  },
  {
    command: 'AT+REBOOT',
    label: 'Warm Reboot',
    category: 'Power & Boot',
    description: 'Issues a controlled modem-initiated device restart.',
  },
];

export interface ParsedDevconinfo {
  model?: string;
  serial?: string;
  csc?: string;
  version?: string;
  uniqueNumber?: string;
  rawPairs: Record<string, string>;
}

/**
 * Parses Samsung +DEVCONINFO: MN(SM-S928U);BASE(...);VER(...);SN(...);CSC(XAA);...
 */
export function parseSamsungDevconinfo(rawText: string): ParsedDevconinfo {
  const pairs: Record<string, string> = {};
  const regex = /([A-Z0-9_]+)\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rawText)) !== null) {
    pairs[match[1]] = match[2];
  }
  return {
    model: pairs.MN,
    serial: pairs.SN,
    csc: pairs.CSC || pairs.SALES,
    version: pairs.VER,
    uniqueNumber: pairs.UN,
    rawPairs: pairs,
  };
}

export interface SamsungAtExecutionResult {
  ok: boolean;
  portInfo?: string;
  transcript: Array<{ command: string; response: string }>;
  parsedDevconinfo?: ParsedDevconinfo;
  error?: string;
}

export async function runSamsungAtCommandsWebSerial(
  commands: string[],
  baudRate = 115200
): Promise<SamsungAtExecutionResult> {
  const serial = getSafeNavigatorSerial();
  if (!serial) {
    return {
      ok: false,
      transcript: [],
      error: 'WebSerial API is unavailable in this browser. Open in Chromium/Edge over HTTPS.',
    };
  }

  let port: any = null;
  const transcript: Array<{ command: string; response: string }> = [];

  try {
    port = await requestSerialPortSafe(serial, {
      filters: [{ usbVendorId: SAMSUNG_VENDOR_ID }],
    });

    const info = port.getInfo?.() || {};
    const portInfo = info.usbVendorId
      ? `VID 0x${info.usbVendorId.toString(16).padStart(4, '0').toUpperCase()} : PID 0x${(info.usbProductId || 0).toString(16).padStart(4, '0').toUpperCase()}`
      : 'Samsung Serial Port';

    await port.open({ baudRate });

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const writer = port.writable.getWriter();
    const reader = port.readable.getReader();

    const readWindow = async (ms: number): Promise<string> => {
      let collected = '';
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const remaining = Math.max(40, deadline - Date.now());
        const chunk = await Promise.race([
          reader.read(),
          new Promise<{ value?: Uint8Array; done: boolean }>((resolve) =>
            setTimeout(() => resolve({ done: true }), remaining)
          ),
        ]);
        if (chunk.value && chunk.value.length > 0) {
          collected += decoder.decode(chunk.value, { stream: true });
          if (collected.includes('\nOK') || collected.includes('\nERROR')) {
            break;
          }
        } else {
          break;
        }
      }
      return collected.trim();
    };

    let devconinfo: ParsedDevconinfo | undefined;
    for (const rawCmd of commands) {
      const cmd = rawCmd.trim();
      if (!cmd) continue;
      await writer.write(encoder.encode(`${cmd}\r\n`));
      const resp = await readWindow(900);
      transcript.push({ command: cmd, response: resp || '(no response within 900ms)' });
      if (cmd.toUpperCase().includes('DEVCONINFO') && resp.includes('(')) {
        devconinfo = parseSamsungDevconinfo(resp);
      }
    }

    try {
      reader.releaseLock();
      writer.releaseLock();
      await port.close();
    } catch {
      // ignore close errors
    }

    return {
      ok: true,
      portInfo,
      transcript,
      parsedDevconinfo: devconinfo,
    };
  } catch (err: any) {
    try {
      if (port?.readable || port?.writable) await port.close();
    } catch {
      // ignore
    }
    return {
      ok: false,
      transcript,
      error: err?.message || 'Samsung AT serial session cancelled or port busy.',
    };
  }
}

/* =========================================================================
   4. FULL SAMSUNG PROTOCOL SUITE REFERENCE (LINUX-ONLY COMMANDS)
   ========================================================================= */

export interface SamsungProtocolSpec {
  id: string;
  name: string;
  layer: 'Bootloader / Silicon' | 'USB / Serial' | 'Wireless / Companion' | 'Enterprise Security';
  transport: string;
  summary: string;
  linuxCommand: string;
  adbCommand?: string;
}

export const SAMSUNG_PROTOCOL_SPECS: SamsungProtocolSpec[] = [
  {
    id: 'odin-loke',
    name: 'Odin / LOKE v3 & v4 Download Protocol',
    layer: 'Bootloader / Silicon',
    transport: 'WebUSB Bulk (0x04E8:0x685D) · Linux Heimdall',
    summary: '4-byte "ODIN"->"LOKE" handshake, 1024-byte session framing, PIT (0x12349876) extraction, and BL/AP/CP/CSC tar flashing.',
    linuxCommand: `#!/usr/bin/env bash
# Linux Heimdall LOKE probe & PIT extraction (detach cdc_acm if needed)
sudo modprobe -r cdc_acm 2>/dev/null || true
heimdall detect
heimdall print-pit --no-reboot`,
  },
  {
    id: 'exynos-eub',
    name: 'Exynos USB Boot (EUB / DNW BootROM)',
    layer: 'Bootloader / Silicon',
    transport: 'WebUSB Bulk (0x04E8:0x1234) · DNW Checksum Frames',
    summary: 'Samsung Exynos SoC BootROM download interface for BL1/BL2/EL3 image recovery using 8-byte addr/len + 16-bit checksum frames.',
    linuxCommand: `#!/usr/bin/env bash
# Inspect Exynos EUB USB BootROM endpoints on Linux
lsusb -d 04e8:1234 -v 2>/dev/null | grep -E "idVendor|idProduct|bInterfaceClass|bEndpointAddress|wMaxPacketSize"`,
  },
  {
    id: 'samsung-at-modem',
    name: 'Samsung CDC-ACM AT Modem Protocol',
    layer: 'USB / Serial',
    transport: 'WebSerial (/dev/ttyACM*) · 115200 8N1',
    summary: 'Baseband AT channel supporting AT+DEVCONINFO, AT+PRECONFG (CSC), AT+VERSNAME, AT+SYSSCOPE, and AT+FUS? Download Mode trigger.',
    linuxCommand: `#!/usr/bin/env bash
# Send AT+DEVCONINFO to Samsung CDC-ACM modem on Linux
PORT=$(ls /dev/ttyACM* 2>/dev/null | head -n1)
[ -n "$PORT" ] && (stty -F "$PORT" 115200 raw -echo && printf 'AT+DEVCONINFO\\r\\n' > "$PORT" && timeout 2 cat "$PORT")`,
  },
  {
    id: 'usbsettings-0808',
    name: 'Samsung *#0808# USBSettings (10 Compositions)',
    layer: 'USB / Serial',
    transport: 'WebUSB QCDM HDLC · QMI RMNET · RNDIS · ADPL · QDSS',
    summary: 'Full composition matrix across CHARGING, MTP, PTP, RNDIS+DM+MODEM, RMNET+DM+MODEM, ADPL, ADPL(MDM), QDSS, and DM+QDSS.',
    linuxCommand: `#!/usr/bin/env bash
# Load Linux Samsung/Qualcomm USB composition drivers & inspect active interfaces
sudo modprobe cdc_acm qcserial qmi_wwan rndis_host
lsusb -d 04e8: -v 2>/dev/null | grep -E "idProduct|bInterfaceNumber|bInterfaceClass|bInterfaceSubClass|bInterfaceProtocol|iInterface"`,
    adbCommand: 'getprop sys.usb.config && getprop persist.sys.usb.config && getprop sys.usb.state',
  },
  {
    id: 'smart-switch-mtp',
    name: 'Samsung Smart Switch / Kies MTP Extensions',
    layer: 'USB / Serial',
    transport: 'WebUSB MTP (0x06/0x01) · Vendor Ext 0x00000006',
    summary: 'MTP v1.1 storage enumeration plus Samsung vendor opcodes for device inventory, media sync, and backup descriptors.',
    linuxCommand: `#!/usr/bin/env bash
# Linux MTP inspection for Samsung Galaxy devices
mtp-detect 2>/dev/null | grep -E "Manufacturer|Model|Serial|Vendor extension|Storage" | head -n 30`,
  },
  {
    id: 'dex-usbpd-pps',
    name: 'Samsung DeX (DP Alt-Mode) & 45W USB-PD PPS',
    layer: 'USB / Serial',
    transport: 'USB-C PD 3.0 PPS · DisplayPort Alt-Mode · ADB',
    summary: 'Monitors Super Fast Charging 2.0 (PPS PDO negotiation), Type-C DisplayPort Alt-Mode lanes, and DeX desktop session state.',
    linuxCommand: `#!/usr/bin/env bash
# Linux USB Type-C & PD partner inspection
ls -l /sys/class/typec/ 2>/dev/null || true
grep -H . /sys/class/typec/*/usb_power_delivery_revision 2>/dev/null || true`,
    adbCommand:
      'dumpsys battery | grep -E "level|voltage|temperature|status|AC|USB" && settings get global desktop_mode_enabled',
  },
  {
    id: 'knox-suite-protocols',
    name: 'Samsung Knox (KME · KG · Vault StrongBox · RKP)',
    layer: 'Enterprise Security',
    transport: 'ADB System Properties · Knox Cloud REST (KCS)',
    summary: 'Hardware e-fuse warranty bit (0x0/0x1), Knox Guard (ro.boot.kg.state), Knox Vault StrongBox EAL6+, and KME enrollment posture.',
    linuxCommand: `#!/usr/bin/env bash
# Query live Samsung Knox hardware posture over Linux ADB
adb shell 'echo "WARRANTY=$(getprop ro.boot.warranty_bit) KG=$(getprop ro.boot.kg.state) CSC=$(getprop ro.csc.sales_code) BOOTLOADER=$(getprop ro.bootloader)"'`,
    adbCommand:
      'echo "WARRANTY=$(getprop ro.boot.warranty_bit) KG=$(getprop ro.boot.kg.state) CSC=$(getprop ro.csc.sales_code) KEYSTORE=$(getprop ro.hardware.keystore)"',
  },
  {
    id: 'sysdump-quickshare',
    name: 'Samsung SysDump (*#9900#), CP Logging & Quick Share BLE',
    layer: 'Wireless / Companion',
    transport: 'ADB dumpsys · Linux btmon / avahi-browse',
    summary: 'Modem CP diagnostic log inspection (`SilentLogging` / `dm_app`) and Quick Share Wi-Fi Direct / BLE discovery beacons.',
    linuxCommand: `#!/usr/bin/env bash
# Inspect Samsung Quick Share mDNS / BLE beacons on Linux
avahi-browse -a -t 2>/dev/null | grep -iE "samsung|smart|quick|nearby" || true`,
    adbCommand:
      'dumpsys package com.samsung.android.app.sharelive | grep -E "versionName|enabled" && getprop persist.vendor.radio.adb_log_on',
  },
  {
    id: 'samsung-accessory-protocol',
    name: 'Samsung Accessory Protocol (SAP)',
    layer: 'Wireless / Companion',
    transport: 'BLE / Bluetooth RFCOMM · Wi-Fi · com.samsung.accessory',
    summary: 'Companion transport layer linking Galaxy phones with Galaxy Watch, Fit, and Buds via service channels and accessoryservices.xml profiles.',
    linuxCommand: `#!/usr/bin/env bash
# Inspect Samsung Accessory Service (SAP) & Wearable companion state over Linux ADB
adb shell pm list packages | grep -iE "samsung.accessory|watchmanager|gearoplugin"
adb shell dumpsys activity service com.samsung.accessory | head -n 30`,
    adbCommand:
      'pm list packages | grep -iE "samsung.accessory|watchmanager" && dumpsys activity service com.samsung.accessory | head -n 25',
  },
  {
    id: 'samsung-mdc-display',
    name: 'Multiple Display Controller (MDC — RS-232C & TCP 1515)',
    layer: 'USB / Serial',
    transport: 'WebSerial RS-232C (9600 8N1) · TCP Port 1515 (0xAA Framing)',
    summary: 'Application-layer binary protocol (0xAA header + CMD + Display ID + Len + Data + Modulo-256 checksum) for Samsung commercial displays and video walls.',
    linuxCommand: `#!/usr/bin/env bash
# Query display status (CMD 0x00) on Display ID 0x01 over TCP 1515 on Linux
printf '\\xaa\\x00\\x01\\x00\\x01' | nc -w 2 192.168.1.50 1515 | xxd
# Or via USB-RS232C (/dev/ttyUSB0):
# stty -F /dev/ttyUSB0 9600 cs8 -cstopb -parenb raw -echo && printf '\\xaa\\x11\\x01\\x01\\x01\\x14' > /dev/ttyUSB0`,
  },
  {
    id: 'globalplatform-scp03-scp11',
    name: 'GlobalPlatform Secure Channel (SCP03 & SCP11)',
    layer: 'Enterprise Security',
    transport: 'ISO 7816-4 APDU · WebUSB CCID (0x0B) · OMAPI eSE / eUICC',
    summary: 'SCP03 AES-CMAC / NIST SP 800-108 session keys (S-ENC, S-MAC, S-RMAC) and SCP11 ECDH P-256 mutual auth for Samsung eSE, eSIM, and Knox Vault.',
    linuxCommand: `#!/usr/bin/env bash
# Inspect OMAPI Secure Elements & eUICC over Linux ADB or PC/SC CCID readers
adb shell pm list features | grep -iE "omapi|ese|strongbox|uicc"
adb shell dumpsys secure_element 2>/dev/null | head -n 30
pcsc_scan -r 2>/dev/null || lsusb | grep -iE "smart|ccid|card" || true`,
    adbCommand:
      'pm list features | grep -iE "omapi|ese|strongbox|uicc" && dumpsys secure_element 2>/dev/null | head -n 25',
  },
  {
    id: 'samsung-knox-acme',
    name: 'ACME Protocol (RFC 8555 — Samsung Knox PKI & Attestation)',
    layer: 'Enterprise Security',
    transport: 'HTTPS RFC 8555 JWS ES256 · Knox UCM / KeyMint',
    summary: 'Automated enterprise certificate generation, hardware attestation (device-attest-01), and credential provisioning inside Samsung Knox UCM.',
    linuxCommand: `#!/usr/bin/env bash
# Query ACME directory & inspect Samsung Knox UCM / KeyChain via Linux
curl -fsS https://acme-staging-v02.api.letsencrypt.org/directory | head -n 20
adb shell dumpsys knox_ucm 2>/dev/null | head -n 25`,
    adbCommand:
      'pm list packages | grep -iE "ucm|certinstaller|knox" && dumpsys knox_ucm 2>/dev/null | head -n 20',
  },
  {
    id: 'samsung-ir32-protocol',
    name: 'Samsung IR32 Protocol (38 kHz Infrared Display Control)',
    layer: 'Wireless / Companion',
    transport: '38 kHz NECx2 Pulse-Distance · Linux LIRC · ConsumerIrManager',
    summary: '4.5ms/4.5ms AGC header + 32-bit [addr, addr, cmd, ~cmd] carrier modulation for Samsung TVs, signage, and home entertainment.',
    linuxCommand: `#!/usr/bin/env bash
# Transmit Samsung32 Power key (0x0702) over Linux LIRC ir-ctl
ir-ctl -d /dev/lirc0 -S samsung:0x0702`,
    adbCommand:
      'pm has-feature android.hardware.consumerir && echo "HAS_IR=true" || echo "HAS_IR=false" ; dumpsys consumer_ir 2>/dev/null | head -n 15',
  },
  {
    id: 'smartthings-matter-zigbee-zwave',
    name: 'SmartThings · Matter · Zigbee · Z-Wave IoT Stack',
    layer: 'Wireless / Companion',
    transport: 'Matter QR (MT:) / Thread · Zigbee ZNP/EZSP · Z-Wave SerialAPI',
    summary: 'Unified SmartThings (oneconnect) phone hub commissioning, Matter Base-38 QR & mDNS (_matter._tcp), plus Zigbee and Z-Wave USB controller serial probes.',
    linuxCommand: `#!/usr/bin/env bash
# Discover Matter / Thread devices & inspect Z-Wave/Zigbee USB sticks on Linux
avahi-browse -r -t _matter._tcp _matterc._udp _meshcop._udp 2>/dev/null || true
ls -l /dev/ttyACM* /dev/ttyUSB* /dev/serial/by-id/* 2>/dev/null || true`,
    adbCommand:
      'pm list packages | grep -iE "oneconnect|smartthings|matter|thread" && dumpsys ot_daemon 2>/dev/null | head -n 15',
  },
];

export { SAMSUNG_LOKE_CONSTANTS };
