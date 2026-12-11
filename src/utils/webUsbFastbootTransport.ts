/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Standard AOSP WebUSB Fastboot Protocol Transport
 * Dynamically discovers the Fastboot USB interface (Class 0xFF, Subclass 0x42, Protocol 0x03)
 * and bulk IN/OUT endpoints across any connected Android bootloader device.
 */

import { ANDROID_VENDOR_IDS } from './webAdbProtocol';
import { recordConnectionEvent } from './connectionHistory';
import { notifyUsbPlatformDetected } from './usbPlatformDetector';
import { formatHardwarePolicyError, requestUsbDeviceSafe } from './hardwarePolicyGuard';

import {
  getUniversalFastbootDelegate,
  setUniversalFastbootDelegate,
  type UniversalFastbootDelegate,
} from './universalDelegateRegistry';

export type { UniversalFastbootDelegate };

export function registerUniversalFastbootDelegate(fn: UniversalFastbootDelegate): void {
  setUniversalFastbootDelegate(fn);
}

export interface FastbootResponse {
  status: 'OKAY' | 'FAIL' | 'DATA' | 'INFO';
  payload: string;
  infoMessages: string[];
  dataSize?: number;
}

export interface FastbootSessionInfo {
  connected: boolean;
  productName: string;
  manufacturerName: string;
  serialNumber: string;
  vendorId: number;
  productId: number;
  interfaceNumber: number;
  bulkIn: number;
  bulkOut: number;
  variables: Record<string, string>;
}

export interface FastbootEndpointMatch {
  configurationValue: number;
  interfaceNumber: number;
  alternateSetting: number;
  bulkIn: number;
  bulkOut: number;
}

function toCleanArrayBuffer(u8: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(u8.byteLength);
  new Uint8Array(buf).set(u8);
  return buf;
}

function withUsbTimeout<T>(promise: Promise<T>, timeoutMs: number, stage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${stage} timed out after ${timeoutMs}ms (check Bootloader USB state or host fastboot process)`));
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

export function findFastbootInterfaceAcrossConfigs(rawDevice: any): FastbootEndpointMatch | null {
  if (!rawDevice) return null;
  const configs: any[] = [];
  if (Array.isArray(rawDevice.configurations) && rawDevice.configurations.length > 0) {
    configs.push(...rawDevice.configurations);
  }
  if (
    rawDevice.configuration &&
    !configs.some((c) => c?.configurationValue === rawDevice.configuration?.configurationValue)
  ) {
    configs.unshift(rawDevice.configuration);
  }

  for (const cfg of configs) {
    const cfgVal = typeof cfg?.configurationValue === 'number' ? cfg.configurationValue : 1;
    for (const iface of cfg?.interfaces || []) {
      for (const alt of iface?.alternates || []) {
        if (alt.interfaceClass === 0xff && alt.interfaceSubclass === 0x42 && alt.interfaceProtocol === 0x03) {
          let bulkIn: number | null = null;
          let bulkOut: number | null = null;
          for (const ep of alt.endpoints || []) {
            if (ep.direction === 'in' && ep.type === 'bulk') bulkIn = ep.endpointNumber;
            if (ep.direction === 'out' && ep.type === 'bulk') bulkOut = ep.endpointNumber;
          }
          if (bulkIn !== null && bulkOut !== null) {
            return {
              configurationValue: cfgVal,
              interfaceNumber: iface.interfaceNumber,
              alternateSetting: typeof alt.alternateSetting === 'number' ? alt.alternateSetting : 0,
              bulkIn,
              bulkOut,
            };
          }
        }
      }
    }
  }
  return null;
}

export class WebUsbFastbootTransport {
  private device: any = null;
  private interfaceNumber = 0;
  private bulkIn = 0;
  private bulkOut = 0;
  private sessionInfo: FastbootSessionInfo | null = null;

  public getSessionInfo(): FastbootSessionInfo | null {
    return this.sessionInfo;
  }

  public isConnected(): boolean {
    return Boolean(this.device && this.device.opened && this.sessionInfo?.connected);
  }

  /**
   * Pairs a physical bootloader device and claims the AOSP Fastboot interface (0xFF/0x42/0x03).
   */
  public async connect(
    onStatus?: (msg: string) => void,
    preferExistingDevice = false
  ): Promise<FastbootSessionInfo> {
    let usb: any = null;
    try {
      usb = typeof navigator !== 'undefined' ? (navigator as any).usb : null;
    } catch {
      usb = null;
    }
    if (!usb) {
      const err = new Error('WebUSB is not supported in this browser. Open in Chrome or Edge over HTTPS.');
      recordConnectionEvent({
        plane: 'fastboot',
        action: 'WebUSB Fastboot Connect',
        outcome: 'blocked',
        target: 'navigator.usb',
        errorName: 'UnsupportedError',
        message: err.message,
      });
      throw err;
    }

    let rawDevice: any = null;
    let targetLabel = 'Bootloader Target';
    try {
      if (preferExistingDevice) {
        const paired: any[] = (await usb.getDevices?.()) || [];
        for (const dev of paired) {
          if (this.hasFastbootInterface(dev)) {
            rawDevice = dev;
            break;
          }
        }
      }

      if (!rawDevice) {
        onStatus?.('Opening browser USB selector for Bootloader / Fastboot device...');
        const vendorFilters = ANDROID_VENDOR_IDS.map((v) => ({ vendorId: v.vendorId }));
        rawDevice = await requestUsbDeviceSafe(usb, {
          filters: [
            { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x03 },
            ...vendorFilters,
          ],
        });
      }

      notifyUsbPlatformDetected(rawDevice, 'webusb_fastboot_connect');

      const safeVid = typeof rawDevice?.vendorId === 'number' ? rawDevice.vendorId.toString(16).padStart(4, '0') : '0000';
      const safePid = typeof rawDevice?.productId === 'number' ? rawDevice.productId.toString(16).padStart(4, '0') : '0000';
      targetLabel = `${rawDevice?.productName || 'Fastboot Target'} (0x${safeVid}:0x${safePid})`;

      onStatus?.(`Opening Bootloader device: ${targetLabel}...`);
      if (!rawDevice.opened) {
        await withUsbTimeout(rawDevice.open(), 4000, 'Fastboot open()');
      }

      let match = findFastbootInterfaceAcrossConfigs(rawDevice);
      if (!match && rawDevice.configuration === null) {
        await withUsbTimeout(rawDevice.selectConfiguration(1), 3000, 'Fastboot selectConfiguration(1)').catch(() => {});
        match = findFastbootInterfaceAcrossConfigs(rawDevice);
      }

      if (!match) {
        throw new Error(
          `No Fastboot interface (Class 0xFF, Subclass 0x42, Protocol 0x03) found on ${rawDevice.productName || 'USB device'}. Boot the handset into Fastboot/Bootloader mode first.`
        );
      }

      if (rawDevice.configuration?.configurationValue !== match.configurationValue) {
        await withUsbTimeout(rawDevice.selectConfiguration(match.configurationValue), 3000, 'Fastboot selectConfiguration()');
      }

      onStatus?.(`Claiming Fastboot Interface #${match.interfaceNumber} (IN ep${match.bulkIn}, OUT ep${match.bulkOut})...`);
      await withUsbTimeout(rawDevice.claimInterface(match.interfaceNumber), 4000, 'Fastboot claimInterface()');
      if (match.alternateSetting !== 0 && typeof rawDevice.selectAlternateInterface === 'function') {
        await withUsbTimeout(
          rawDevice.selectAlternateInterface(match.interfaceNumber, match.alternateSetting),
          2500,
          'Fastboot selectAlternateInterface()'
        ).catch(() => {});
      }

      this.device = rawDevice;
      this.interfaceNumber = match.interfaceNumber;
      this.bulkIn = match.bulkIn;
      this.bulkOut = match.bulkOut;

      const variables: Record<string, string> = {};
      try {
        const allRes = await this.command('getvar:all');
        for (const line of allRes.infoMessages) {
          const idx = line.indexOf(':');
          if (idx > 0) {
            const k = line.slice(0, idx).trim();
            const v = line.slice(idx + 1).trim();
            variables[k] = v;
          }
        }
      } catch {
        for (const key of ['product', 'unlocked', 'current-slot', 'slot-count', 'version-bootloader']) {
          try {
            const res = await this.command(`getvar:${key}`);
            if (res.status === 'OKAY' && res.payload) {
              variables[key] = res.payload;
            }
          } catch {
            // ignore individual unsupported vars
          }
        }
      }

      this.sessionInfo = {
        connected: true,
        productName: variables['product'] || rawDevice.productName || 'Fastboot Bootloader',
        manufacturerName: rawDevice.manufacturerName || 'Android Bootloader',
        serialNumber: rawDevice.serialNumber || variables['serialno'] || `FB-${safeVid}`,
        vendorId: rawDevice.vendorId ?? 0,
        productId: rawDevice.productId ?? 0,
        interfaceNumber: match.interfaceNumber,
        bulkIn: match.bulkIn,
        bulkOut: match.bulkOut,
        variables,
      };

      recordConnectionEvent({
        plane: 'fastboot',
        action: 'WebUSB Fastboot Connect',
        outcome: 'success',
        target: targetLabel,
        message: `Connected to Fastboot bootloader (${this.sessionInfo.productName}, slot=${variables['current-slot'] || 'a'})`,
      });
      onStatus?.(`Fastboot connected: ${this.sessionInfo.productName} (slot=${variables['current-slot'] || 'a'}, unlocked=${variables['unlocked'] || 'unknown'})`);
      return this.sessionInfo;
    } catch (err: any) {
      const friendly = formatHardwarePolicyError(err, 'WebUSB');
      recordConnectionEvent({
        plane: 'fastboot',
        action: 'WebUSB Fastboot Connect',
        target: targetLabel,
        errorName: err?.name || 'FastbootError',
        message: friendly,
      });
      throw new Error(friendly);
    }
  }

  private hasFastbootInterface(rawDevice: any): boolean {
    return Boolean(findFastbootInterfaceAcrossConfigs(rawDevice));
  }

  /**
   * Sends a single ASCII Fastboot command (max 64 bytes per spec) and reads INFO/OKAY/FAIL/DATA packets.
   */
  public async command(cmdString: string): Promise<FastbootResponse> {
    if (!this.device || !this.device.opened) {
      const fallbackFb = getUniversalFastbootDelegate();
      if (this === sharedWebUsbFastboot && fallbackFb) {
        return fallbackFb(cmdString);
      }
      throw new Error('Fastboot USB device is not connected.');
    }

    const encoded = new TextEncoder().encode(cmdString);
    await withUsbTimeout(
      this.device.transferOut(this.bulkOut, toCleanArrayBuffer(encoded)),
      5000,
      `Fastboot TX (${cmdString})`
    );

    const infoMessages: string[] = [];
    const decoder = new TextDecoder();

    while (true) {
      const rx: any = await withUsbTimeout(
        this.device.transferIn(this.bulkIn, 256),
        8000,
        `Fastboot RX (${cmdString})`
      );
      if (!rx.data || rx.data.byteLength < 4) {
        continue;
      }
      const bytes = new Uint8Array(rx.data.buffer, rx.data.byteOffset, rx.data.byteLength);
      const rawText = decoder.decode(bytes);
      const prefix = rawText.slice(0, 4);
      const rest = rawText.slice(4).replace(/\0+$/, '').trim();

      if (prefix === 'INFO') {
        infoMessages.push(rest);
        continue;
      }
      if (prefix === 'OKAY') {
        return { status: 'OKAY', payload: rest, infoMessages };
      }
      if (prefix === 'FAIL') {
        return { status: 'FAIL', payload: rest, infoMessages };
      }
      if (prefix === 'DATA') {
        const dataSize = parseInt(rest, 16) || 0;
        return { status: 'DATA', payload: rest, infoMessages, dataSize };
      }
      throw new Error(`Unexpected Fastboot packet prefix "${prefix}" (${rawText})`);
    }
  }

  /**
   * Downloads a raw firmware .img buffer into bootloader RAM and flashes the target partition.
   */
  public async flashImage(
    partition: string,
    imageBytes: Uint8Array,
    onProgress?: (percent: number, stage: string) => void
  ): Promise<{ downloadRes: FastbootResponse; flashRes: FastbootResponse }> {
    if (!this.isConnected()) {
      throw new Error('No active Fastboot USB connection.');
    }

    const hexSize = imageBytes.byteLength.toString(16).padStart(8, '0');
    onProgress?.(5, `Sending download:${hexSize} (${imageBytes.byteLength.toLocaleString()} bytes)...`);
    const dlStart = await this.command(`download:${hexSize}`);
    if (dlStart.status !== 'DATA') {
      throw new Error(`Bootloader rejected download header: ${dlStart.status} ${dlStart.payload}`);
    }

    const chunkSize = 512 * 1024;
    let offset = 0;
    while (offset < imageBytes.byteLength) {
      const end = Math.min(offset + chunkSize, imageBytes.byteLength);
      const slice = imageBytes.subarray(offset, end);
      await this.device.transferOut(this.bulkOut, toCleanArrayBuffer(slice));
      offset = end;
      const pct = Math.min(85, Math.round((offset / imageBytes.byteLength) * 80) + 5);
      onProgress?.(pct, `Transferred ${offset.toLocaleString()} / ${imageBytes.byteLength.toLocaleString()} bytes...`);
    }

    // Read OKAY after download transfer completes
    const decoder = new TextDecoder();
    let downloadRes: FastbootResponse = { status: 'OKAY', payload: '', infoMessages: [] };
    while (true) {
      const rx = await this.device.transferIn(this.bulkIn, 256);
      if (!rx.data || rx.data.byteLength < 4) continue;
      const rawText = decoder.decode(new Uint8Array(rx.data.buffer, rx.data.byteOffset, rx.data.byteLength));
      const prefix = rawText.slice(0, 4);
      const rest = rawText.slice(4).replace(/\0+$/, '').trim();
      if (prefix === 'INFO') {
        downloadRes.infoMessages.push(rest);
        continue;
      }
      if (prefix === 'OKAY' || prefix === 'FAIL') {
        downloadRes = { status: prefix as 'OKAY' | 'FAIL', payload: rest, infoMessages: downloadRes.infoMessages };
        break;
      }
    }

    if (downloadRes.status !== 'OKAY') {
      throw new Error(`Fastboot download failed: ${downloadRes.payload}`);
    }

    onProgress?.(90, `Executing flash:${partition}...`);
    const flashRes = await this.command(`flash:${partition}`);
    onProgress?.(100, `flash:${partition} -> ${flashRes.status} ${flashRes.payload}`);
    return { downloadRes, flashRes };
  }

  public async disconnect(): Promise<void> {
    if (this.device) {
      try {
        await this.device.releaseInterface(this.interfaceNumber);
      } catch {
        // ignore
      }
      try {
        await this.device.close();
      } catch {
        // ignore
      }
    }
    this.device = null;
    this.sessionInfo = null;
  }
}

export const sharedWebUsbFastboot = new WebUsbFastbootTransport();
