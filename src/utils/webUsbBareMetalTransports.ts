/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * PowerStage Pro - Bare-Metal WebUSB Protocol Transports
 * Direct endpoint communication with silicon bootROMs and hardware protocols:
 * 1. MediaTek BootROM (BROM & Preloader) Protocol
 * 2. Qualcomm Emergency Download 9008 (Sahara & Firehose XML)
 * 3. Samsung Download Mode (ODIN / LOKE Protocol)
 * 4. Android ADB / Fastboot Raw Bulk Stream
 */

import { USBDevice, USBInterface } from '../types';
import { requestUsbDeviceSafe } from './hardwarePolicyGuard';

export interface UsbPacketLogEntry {
  timestamp: string;
  direction: 'TX' | 'RX' | 'INFO' | 'ERROR';
  bytesHex: string;
  description: string;
  endpoint?: number;
}

export interface WebUsbEndpoints {
  interfaceNumber: number;
  bulkIn: number;
  bulkOut: number;
  packetSize: number;
}

/**
 * Helper to locate Bulk IN and Bulk OUT endpoints for a claimed USB interface
 */
export function findBulkEndpoints(usbInterface: USBInterface): WebUsbEndpoints | null {
  const alternate = usbInterface.alternates[0];
  if (!alternate) return null;

  let bulkIn: number | null = null;
  let bulkOut: number | null = null;
  let packetSize = 64;

  for (const ep of alternate.endpoints) {
    if (ep.type === 'bulk') {
      if (ep.direction === 'in' && bulkIn === null) {
        bulkIn = ep.endpointNumber;
        packetSize = ep.packetSize || 64;
      } else if (ep.direction === 'out' && bulkOut === null) {
        bulkOut = ep.endpointNumber;
      }
    }
  }

  if (bulkIn !== null && bulkOut !== null) {
    return {
      interfaceNumber: usbInterface.interfaceNumber,
      bulkIn,
      bulkOut,
      packetSize
    };
  }

  return null;
}

/**
 * Converts a Uint8Array to formatted uppercase hex string
 */
export function toHexString(bytes: Uint8Array, maxBytes = 32): string {
  const slice = bytes.slice(0, maxBytes);
  const hex = Array.from(slice).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
  return bytes.length > maxBytes ? `${hex} ... (+${bytes.length - maxBytes} bytes)` : hex;
}

/* =========================================================================
   1. MEDIATEK BOOTROM (BROM) BARE-METAL TRANSPORT
   ========================================================================= */

export const MTK_BROM_CONSTANTS = {
  VID: 0x0E8D,
  PID_BROM: 0x0003,
  PID_PRELOADER: 0x2000,
  UNISOC_VID: 0x1782,
  UNISOC_PID: 0x4D00,

  // BROM Sync sequence: Host sends byte, Device echoes inverted byte
  SYNC_HOST: [0xA0, 0x0A, 0x50, 0x05],
  SYNC_DEV_ACK: [0x5F, 0xF5, 0xAF, 0xFA],

  // BROM Commands
  CMD_GET_HW_CODE: 0xFD,
  CMD_GET_HW_SUB_CODE: 0xFC,
  CMD_GET_HW_VER: 0xFB,
  CMD_GET_SW_VER: 0xFA,
  CMD_GET_ME_ID: 0xE1,
  CMD_GET_SOC_ID: 0xE7,
  CMD_DISABLE_WDT: 0xD4,
  CMD_SEND_DA: 0xD7,
  CMD_JUMP_DA: 0xD5,
};

export class MtkBromBareMetalTransport {
  private device: USBDevice | null = null;
  private endpoints: WebUsbEndpoints | null = null;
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
      endpoint: ep
    };
    if (this.onLog) this.onLog(entry);
  }

  /**
   * Request physical MediaTek/UniSoC device via WebUSB
   */
  async requestDevice(): Promise<USBDevice> {
    if (!navigator.usb) {
      throw new Error('WebUSB is not supported in this browser engine.');
    }

    this.log('INFO', 'Opening native WebUSB device selector for MediaTek BROM / Preloader...');
    
    const device = await requestUsbDeviceSafe(navigator.usb, {
      filters: [
        { vendorId: MTK_BROM_CONSTANTS.VID, productId: MTK_BROM_CONSTANTS.PID_BROM },
        { vendorId: MTK_BROM_CONSTANTS.VID, productId: MTK_BROM_CONSTANTS.PID_PRELOADER },
        { vendorId: MTK_BROM_CONSTANTS.UNISOC_VID, productId: MTK_BROM_CONSTANTS.UNISOC_PID },
        // Fallback filter for generic CDC serial / vendor class in BootROM mode
        { vendorId: MTK_BROM_CONSTANTS.VID }
      ]
    });

    this.device = device;
    this.log('INFO', `Paired with hardware device: ${device.productName || 'MediaTek BootROM'} (VID 0x${device.vendorId.toString(16).padStart(4, '0')} : PID 0x${device.productId.toString(16).padStart(4, '0')})`);
    return device;
  }

  /**
   * Open USB device and claim interface for raw endpoint transfers
   */
  async openAndClaim(device?: USBDevice): Promise<WebUsbEndpoints> {
    const target = device || this.device;
    if (!target) throw new Error('No device selected');

    this.device = target;
    await target.open();

    if (target.configuration === null) {
      await target.selectConfiguration(1);
    }

    // Locate bulk interface
    let epMatch: WebUsbEndpoints | null = null;
    for (const iface of target.configuration?.interfaces || []) {
      const match = findBulkEndpoints(iface);
      if (match) {
        epMatch = match;
        break;
      }
    }

    if (!epMatch) {
      throw new Error('Could not find Bulk IN/OUT endpoints on MediaTek interface.');
    }

    try {
      await target.claimInterface(epMatch.interfaceNumber);
      this.endpoints = epMatch;
      this.log('INFO', `Claimed USB Interface ${epMatch.interfaceNumber} (Bulk IN: EP${epMatch.bulkIn}, Bulk OUT: EP${epMatch.bulkOut})`);
      return epMatch;
    } catch (err: any) {
      if (err.name === 'SecurityError' || err.message?.includes('claim')) {
        this.log('ERROR', `Linux Kernel Driver Lock: Interface ${epMatch.interfaceNumber} claimed by host kernel or missing udev permissions (run sudo modprobe -r cdc_acm and check /etc/udev/rules.d).`);
      }
      throw err;
    }
  }

  /**
   * Perform bare-metal 4-step BROM sync handshake
   */
  async executeBromSync(): Promise<boolean> {
    if (!this.device || !this.endpoints) {
      throw new Error('Device not claimed');
    }

    this.log('INFO', 'Initiating bare-metal BROM sync handshake sequence (0xA0, 0x0A, 0x50, 0x05)...');

    for (let i = 0; i < MTK_BROM_CONSTANTS.SYNC_HOST.length; i++) {
      const txByte = new Uint8Array([MTK_BROM_CONSTANTS.SYNC_HOST[i]]);
      const expectedAck = MTK_BROM_CONSTANTS.SYNC_DEV_ACK[i];

      // Send 1 byte over bulk OUT
      await this.device.transferOut(this.endpoints.bulkOut, txByte);
      this.log('TX', `BROM_SYNC_STEP_${i + 1}: Sent 0x${txByte[0].toString(16).toUpperCase()}`, txByte, this.endpoints.bulkOut);

      // Read 1 byte echo over bulk IN
      const rxResult = await this.device.transferIn(this.endpoints.bulkIn, 1);
      const rxByte = rxResult.data?.getUint8(0) || 0;
      this.log('RX', `BROM_ECHO_STEP_${i + 1}: Received 0x${rxByte.toString(16).toUpperCase()} (Expected: 0x${expectedAck.toString(16).toUpperCase()})`, new Uint8Array([rxByte]), this.endpoints.bulkIn);

      if (rxByte !== expectedAck) {
        this.log('ERROR', `Handshake mismatch at step ${i + 1}. Expected 0x${expectedAck.toString(16)}, got 0x${rxByte.toString(16)}`);
        return false;
      }
    }

    this.log('INFO', 'BROM 4-step sync confirmed! Hardware BootROM state machine is in command mode.');
    return true;
  }

  /**
   * Read hardware silicon code (e.g. 0x0813 for MT6833 Dimensity 700)
   */
  async readHardwareCode(): Promise<number> {
    if (!this.device || !this.endpoints) throw new Error('Device not claimed');

    const cmd = new Uint8Array([MTK_BROM_CONSTANTS.CMD_GET_HW_CODE]);
    await this.device.transferOut(this.endpoints.bulkOut, cmd);
    this.log('TX', 'CMD_GET_HW_CODE (0xFD)', cmd, this.endpoints.bulkOut);

    const rx = await this.device.transferIn(this.endpoints.bulkIn, 4);
    if (!rx.data || rx.data.byteLength < 2) throw new Error('Failed to read HW code');

    const hwCode = rx.data.getUint16(0, false); // Big endian
    const raw = new Uint8Array(rx.data.buffer);
    this.log('RX', `Target HW_CODE: 0x${hwCode.toString(16).toUpperCase().padStart(4, '0')}`, raw, this.endpoints.bulkIn);
    return hwCode;
  }

  /**
   * Read hardware & BootROM sub-version registers (0xFC / 0xFB / 0xFA) over live USB
   */
  async readChipVersions(): Promise<{ hwSubCode: number; hwVer: number; swVer: number }> {
    if (!this.device || !this.endpoints) throw new Error('Device not claimed');

    const readU16 = async (cmdByte: number, label: string): Promise<number> => {
      const cmd = new Uint8Array([cmdByte]);
      await this.device!.transferOut(this.endpoints!.bulkOut, cmd);
      this.log('TX', `${label} (0x${cmdByte.toString(16).toUpperCase()})`, cmd, this.endpoints!.bulkOut);
      const rx = await this.device!.transferIn(this.endpoints!.bulkIn, 4);
      const val = rx.data && rx.data.byteLength >= 2 ? rx.data.getUint16(0, false) : 0;
      const raw = rx.data ? new Uint8Array(rx.data.buffer) : new Uint8Array();
      this.log('RX', `${label}: 0x${val.toString(16).toUpperCase().padStart(4, '0')}`, raw, this.endpoints!.bulkIn);
      return val;
    };

    const hwSubCode = await readU16(MTK_BROM_CONSTANTS.CMD_GET_HW_SUB_CODE, 'CMD_GET_HW_SUB_CODE');
    const hwVer = await readU16(MTK_BROM_CONSTANTS.CMD_GET_HW_VER, 'CMD_GET_HW_VER');
    const swVer = await readU16(MTK_BROM_CONSTANTS.CMD_GET_SW_VER, 'CMD_GET_SW_VER');
    return { hwSubCode, hwVer, swVer };
  }

  /**
   * Issue genuine BROM write32 command to disable MediaTek RGU Watchdog Timer (0x10007000 = 0x22000000)
   */
  async disableWatchdog(): Promise<boolean> {
    if (!this.device || !this.endpoints) throw new Error('Device not claimed');

    // MTK BROM CMD_WRITE32 (0xD4) + address (0x10007000) + count (1) + value (0x22000000)
    const cmd = new Uint8Array([MTK_BROM_CONSTANTS.CMD_DISABLE_WDT]);
    await this.device.transferOut(this.endpoints.bulkOut, cmd);
    this.log('TX', 'CMD_WRITE32 (0xD4) initiate WDT disable', cmd, this.endpoints.bulkOut);

    const echo = await this.device.transferIn(this.endpoints.bulkIn, 1);
    const echoByte = echo.data?.getUint8(0) ?? -1;
    if (echoByte !== MTK_BROM_CONSTANTS.CMD_DISABLE_WDT) {
      this.log('ERROR', `Unexpected WDT echo byte: 0x${echoByte.toString(16)}`);
      return false;
    }

    const args = new Uint8Array(12);
    const view = new DataView(args.buffer);
    view.setUint32(0, 0x10007000, false); // WDT_MODE register
    view.setUint32(4, 1, false);          // 1 word
    view.setUint32(8, 0x22000000, false); // Disable watchdog key + bit0=0
    await this.device.transferOut(this.endpoints.bulkOut, args);
    this.log('TX', 'WDT_MODE (0x10007000) <- 0x22000000', args, this.endpoints.bulkOut);

    const statusRx = await this.device.transferIn(this.endpoints.bulkIn, 4);
    const raw = statusRx.data ? new Uint8Array(statusRx.data.buffer) : new Uint8Array();
    this.log('RX', 'WDT write status response', raw, this.endpoints.bulkIn);
    return raw.length >= 2;
  }

  /**
   * Close and release interface
   */
  async close() {
    if (this.device) {
      try {
        if (this.endpoints) {
          await this.device.releaseInterface(this.endpoints.interfaceNumber);
        }
        await this.device.close();
      } catch (e) {
        console.warn('Error closing MTK device:', e);
      }
      this.device = null;
      this.endpoints = null;
      this.log('INFO', 'BROM USB transport session closed and interface released.');
    }
  }
}

/* =========================================================================
   2. QUALCOMM EMERGENCY DOWNLOAD (EDL 9008 / SAHARA) BARE-METAL TRANSPORT
   ========================================================================= */

export const QUALCOMM_CONSTANTS = {
  VID: 0x05C6,
  PID_EDL: 0x9008,

  // Sahara protocol commands
  SAHARA_CMD_HELLO: 0x01,
  SAHARA_CMD_HELLO_RESP: 0x02,
  SAHARA_CMD_READ_DATA: 0x03,
  SAHARA_CMD_END: 0x04,
  SAHARA_CMD_DONE: 0x05,
  SAHARA_CMD_RESET: 0x07,
  SAHARA_MODE_IMAGE_TX: 0x00,
  SAHARA_MODE_MEMORY_DEBUG: 0x03,
};

export class QualcommSaharaBareMetalTransport {
  private device: USBDevice | null = null;
  private endpoints: WebUsbEndpoints | null = null;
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
      endpoint: ep
    };
    if (this.onLog) this.onLog(entry);
  }

  async requestDevice(): Promise<USBDevice> {
    if (!navigator.usb) throw new Error('WebUSB is not supported in this browser engine.');

    this.log('INFO', 'Requesting Qualcomm HS-USB QDLoader 9008 hardware device (VID 0x05C6, PID 0x9008)...');
    const device = await requestUsbDeviceSafe(navigator.usb, {
      filters: [{ vendorId: QUALCOMM_CONSTANTS.VID, productId: QUALCOMM_CONSTANTS.PID_EDL }]
    });

    this.device = device;
    this.log('INFO', `Paired with Qualcomm EDL 9008 port: ${device.productName || 'Qualcomm QDLoader'}`);
    return device;
  }

  async openAndClaim(device?: USBDevice): Promise<WebUsbEndpoints> {
    const target = device || this.device;
    if (!target) throw new Error('No Qualcomm device paired');

    this.device = target;
    await target.open();

    if (target.configuration === null) {
      await target.selectConfiguration(1);
    }

    const iface = target.configuration?.interfaces[0];
    if (!iface) throw new Error('No interface found on Qualcomm device');

    const epMatch = findBulkEndpoints(iface);
    if (!epMatch) throw new Error('No bulk endpoints on Qualcomm 9008 interface');

    await target.claimInterface(epMatch.interfaceNumber);
    this.endpoints = epMatch;
    this.log('INFO', `Claimed Qualcomm EDL Interface ${epMatch.interfaceNumber} (IN: EP${epMatch.bulkIn}, OUT: EP${epMatch.bulkOut})`);
    return epMatch;
  }

  /**
   * Execute Sahara Hello Packet handshake
   */
  async executeSaharaHandshake(): Promise<{ version: number; mode: number }> {
    if (!this.device || !this.endpoints) throw new Error('Device not connected');

    this.log('INFO', 'Waiting for initial SAHARA_CMD_HELLO packet from silicon ROM...');
    const rx = await this.device.transferIn(this.endpoints.bulkIn, 48);

    if (!rx.data || rx.data.byteLength < 48) {
      throw new Error('Invalid or short Sahara Hello packet received');
    }

    const raw = new Uint8Array(rx.data.buffer);
    const cmd = rx.data.getUint32(0, true);
    const length = rx.data.getUint32(4, true);
    const version = rx.data.getUint32(8, true);
    const mode = rx.data.getUint32(16, true);

    this.log('RX', `SAHARA_HELLO: cmd=0x${cmd.toString(16)}, len=${length}, ver=${version}, mode=${mode}`, raw, this.endpoints.bulkIn);

    // Build SAHARA_CMD_HELLO_RESP packet (48 bytes)
    const resp = new Uint8Array(48);
    const view = new DataView(resp.buffer);
    view.setUint32(0, QUALCOMM_CONSTANTS.SAHARA_CMD_HELLO_RESP, true); // command
    view.setUint32(4, 48, true); // length
    view.setUint32(8, version, true); // protocol version
    view.setUint32(12, 0, true); // status (0 = success)
    view.setUint32(16, mode, true); // target mode
    view.setUint32(20, 0, true); // reserved
    view.setUint32(24, 0, true); // reserved

    await this.device.transferOut(this.endpoints.bulkOut, resp);
    this.log('TX', 'SAHARA_CMD_HELLO_RESP: Handshake response committed', resp, this.endpoints.bulkOut);

    return { version, mode };
  }

  /**
   * Send Firehose XML command frame
   */
  async sendFirehoseXml(xmlString: string): Promise<string> {
    if (!this.device || !this.endpoints) throw new Error('Device not claimed');

    const encoder = new TextEncoder();
    const payload = encoder.encode(xmlString);

    await this.device.transferOut(this.endpoints.bulkOut, payload);
    this.log('TX', `FIREHOSE_XML_TX: ${xmlString.slice(0, 80)}...`, payload, this.endpoints.bulkOut);

    const rx = await this.device.transferIn(this.endpoints.bulkIn, 4096);
    const decoder = new TextDecoder();
    const responseXml = rx.data ? decoder.decode(rx.data.buffer) : '';
    const raw = rx.data ? new Uint8Array(rx.data.buffer) : new Uint8Array();

    this.log('RX', `FIREHOSE_XML_RX: ${responseXml.slice(0, 80)}...`, raw, this.endpoints.bulkIn);
    return responseXml;
  }

  async close() {
    if (this.device) {
      try {
        if (this.endpoints) await this.device.releaseInterface(this.endpoints.interfaceNumber);
        await this.device.close();
      } catch (e) {
        console.warn('Error closing Qualcomm device:', e);
      }
      this.device = null;
      this.endpoints = null;
      this.log('INFO', 'Qualcomm 9008 session closed.');
    }
  }
}

/* =========================================================================
   3. SAMSUNG ODIN / LOKE PROTOCOL BARE-METAL TRANSPORT
   ========================================================================= */

export const SAMSUNG_LOKE_CONSTANTS = {
  VID: 0x04E8,
  PID_DOWNLOAD_MODE: 0x685D,
  PID_NORMAL_ADB: 0x6860,

  // LOKE Magic Handshake
  MAGIC_ODIN: new Uint8Array([0x4F, 0x44, 0x49, 0x4E]), // "ODIN"
  MAGIC_LOKE: new Uint8Array([0x4C, 0x4F, 0x4B, 0x45]), // "LOKE"

  // Packet Commands
  CMD_INIT: 0x64,
  CMD_SESSION_SETUP: 0x65,
  CMD_PIT_REQUEST: 0x66,
  CMD_FLASH_BLOCK: 0x67,
  CMD_END_SESSION: 0x68,
};

export class SamsungLokeBareMetalTransport {
  private device: USBDevice | null = null;
  private endpoints: WebUsbEndpoints | null = null;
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
      endpoint: ep
    };
    if (this.onLog) this.onLog(entry);
  }

  async requestDevice(): Promise<USBDevice> {
    if (!navigator.usb) throw new Error('WebUSB is not supported in this browser engine.');

    this.log('INFO', 'Opening native WebUSB picker for Samsung Download Mode (VID 0x04E8 : PID 0x685D)...');
    const device = await requestUsbDeviceSafe(navigator.usb, {
      filters: [
        { vendorId: SAMSUNG_LOKE_CONSTANTS.VID, productId: SAMSUNG_LOKE_CONSTANTS.PID_DOWNLOAD_MODE },
        { vendorId: SAMSUNG_LOKE_CONSTANTS.VID, productId: SAMSUNG_LOKE_CONSTANTS.PID_NORMAL_ADB },
        { vendorId: SAMSUNG_LOKE_CONSTANTS.VID }
      ]
    });

    this.device = device;
    this.log('INFO', `Paired with Samsung device: ${device.productName || 'Samsung Mobile USB'} (VID 0x${device.vendorId.toString(16)})`);
    return device;
  }

  async openAndClaim(device?: USBDevice): Promise<WebUsbEndpoints> {
    const target = device || this.device;
    if (!target) throw new Error('No Samsung device paired');

    this.device = target;
    await target.open();

    if (target.configuration === null) {
      await target.selectConfiguration(1);
    }

    const iface = target.configuration?.interfaces[0];
    if (!iface) throw new Error('No interface found on Samsung device');

    const epMatch = findBulkEndpoints(iface);
    if (!epMatch) throw new Error('No bulk endpoints on Samsung LOKE interface');

    await target.claimInterface(epMatch.interfaceNumber);
    this.endpoints = epMatch;
    this.log('INFO', `Claimed Samsung LOKE Interface ${epMatch.interfaceNumber} (IN: EP${epMatch.bulkIn}, OUT: EP${epMatch.bulkOut})`);
    return epMatch;
  }

  /**
   * Execute "ODIN" -> "LOKE" 4-byte protocol synchronization
   */
  async executeLokeHandshake(): Promise<boolean> {
    if (!this.device || !this.endpoints) throw new Error('Device not connected');

    this.log('TX', 'LOKE_HANDSHAKE: Sending "ODIN" (0x4F 0x44 0x49 0x4E)...', SAMSUNG_LOKE_CONSTANTS.MAGIC_ODIN, this.endpoints.bulkOut);
    await this.device.transferOut(this.endpoints.bulkOut, SAMSUNG_LOKE_CONSTANTS.MAGIC_ODIN);

    const rx = await this.device.transferIn(this.endpoints.bulkIn, 4);
    if (!rx.data || rx.data.byteLength < 4) {
      this.log('ERROR', 'No response to "ODIN" handshake packet');
      return false;
    }

    const raw = new Uint8Array(rx.data.buffer);
    const magicStr = String.fromCharCode(...raw);
    this.log('RX', `LOKE_RESPONSE: Received "${magicStr}" (Expected "LOKE")`, raw, this.endpoints.bulkIn);

    if (magicStr === 'LOKE') {
      this.log('INFO', 'Samsung LOKE Bootloader handshake verified! Protocol version active.');
      return true;
    }

    return false;
  }

  /**
   * Request PIT (Partition Information Table) from device
   */
  async downloadPitPartitionTable(): Promise<Uint8Array> {
    if (!this.device || !this.endpoints) throw new Error('Device not connected');

    const req = new Uint8Array([SAMSUNG_LOKE_CONSTANTS.CMD_PIT_REQUEST, 0x00, 0x00, 0x00]);
    await this.device.transferOut(this.endpoints.bulkOut, req);
    this.log('TX', 'CMD_PIT_REQUEST: Asking device for binary partition table', req, this.endpoints.bulkOut);

    const rx = await this.device.transferIn(this.endpoints.bulkIn, 8192);
    const raw = rx.data ? new Uint8Array(rx.data.buffer) : new Uint8Array();
    this.log('RX', `Received PIT binary block (${raw.length} bytes)`, raw, this.endpoints.bulkIn);
    return raw;
  }

  async close() {
    if (this.device) {
      try {
        if (this.endpoints) await this.device.releaseInterface(this.endpoints.interfaceNumber);
        await this.device.close();
      } catch (e) {
        console.warn('Error closing Samsung device:', e);
      }
      this.device = null;
      this.endpoints = null;
      this.log('INFO', 'Samsung LOKE session terminated.');
    }
  }
}
