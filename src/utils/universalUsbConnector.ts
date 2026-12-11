/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Universal Alternative USB & Non-ADB Hardware Connector
 * Safe, non-invasive browser-to-USB communication protocols for unlocked phones where WebADB
 * cannot be confirmed or USB Debugging is unavailable:
 *  1. Unfiltered WebUSB Device & Interface Descriptor Probe (filters: [])
 *  2. Android Open Accessory (AOA v1/v2) EP0 Handshake (Req 51 / 52 / 53)
 *  3. Real PTP / MTP GetDeviceInfo (0x1001) over USB Class 0x06/0x01 (on-demand)
 *  4. WebHID Universal Device Probe (navigator.hid)
 */

import { recordConnectionEvent } from './connectionHistory';
import { notifyUsbPlatformDetected } from './usbPlatformDetector';
import {
  formatHardwarePolicyError,
  requestHidDevicesSafe,
  requestUsbDeviceSafe,
} from './hardwarePolicyGuard';
import {
  inferSamsungUsbComposition,
  type DetectedSamsungUsbComposition,
} from './samsungUsbCompositionProtocols';

export { formatHardwarePolicyError };

export interface UsbInterfaceDescriptorSummary {
  interfaceNumber: number;
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  interfaceName?: string;
  classification: string;
  hasBulkInOut: boolean;
  bulkInEndpoint?: number;
  bulkOutEndpoint?: number;
  isAdb: boolean;
  isFastboot: boolean;
  isMtpOrPtp: boolean;
  isCdcModemOrSerial: boolean;
  isAppleUsbmux: boolean;
  isHid: boolean;
  isDiagMonitor?: boolean;
  isRmnetQmi?: boolean;
  isRndis?: boolean;
  isAdpl?: boolean;
  isQdss?: boolean;
  claimStatus: 'untested' | 'claimable' | 'os_locked' | 'os_managed' | 'error';
  claimError?: string;
}

export interface MtpStorageSummary {
  storageId: number;
  storageIdHex: string;
  description: string;
  volumeLabel: string;
  maxCapacityBytes: number;
  freeSpaceBytes: number;
  readOnly: boolean;
}

export interface MtpObjectSummary {
  handle: number;
  filename: string;
  isFolder: boolean;
  sizeBytes: number;
  objectFormatHex: string;
}

export interface MtpDeviceInfoResult {
  ok: boolean;
  claimBlockedByOs?: boolean;
  standardVersion?: number;
  vendorExtensionId?: number;
  vendorExtensionDesc?: string;
  manufacturer?: string;
  model?: string;
  deviceVersion?: string;
  serialNumber?: string;
  supportedOpsCount?: number;
  batteryPercent?: number;
  friendlyName?: string;
  storages?: MtpStorageSummary[];
  rootObjects?: MtpObjectSummary[];
  error?: string;
}

export interface MtpFilePushResult {
  ok: boolean;
  claimBlockedByOs?: boolean;
  fileName: string;
  bytesSent: number;
  objectHandle?: number;
  error?: string;
}

export function isUsbInterfaceClaimBlockedError(err: unknown): boolean {
  const anyErr = err as { name?: string; message?: string } | null | undefined;
  const name = String(anyErr?.name || '');
  const msg = String(anyErr?.message || anyErr || '').toLowerCase();
  return (
    name === 'SecurityError' ||
    msg.includes('unable to claim interface') ||
    msg.includes('access denied') ||
    msg.includes('claimed by') ||
    msg.includes('protected interface')
  );
}

export function formatMtpClaimBlockedMessage(
  interfaceNumber: number,
  productName?: string
): string {
  const label = productName ? ` on ${productName}` : '';
  return (
    `USB interface #${interfaceNumber} (MTP)${label} is locked by the host OS file transfer driver ` +
    `(Windows WPD, macOS Android File Transfer, or Android USB Host). ` +
    `Switch the target phone USB mode to "Charging Only / No Data Transfer" and tap "Switch to AOA Accessory Mode" (uses EP0 without claiming #${interfaceNumber}), ` +
    `use WinUSB/Zadig on Windows, or run via Workstation Host Bridge (:8765).`
  );
}

export interface AoaProbeResult {
  supported: boolean;
  protocolVersion?: number;
  switchedToAccessory?: boolean;
  error?: string;
}

export interface UniversalUsbProbeReport {
  timestamp: string;
  vendorId: number;
  productId: number;
  vidHex: string;
  pidHex: string;
  manufacturerName: string;
  productName: string;
  serialNumber: string;
  usbVersion: string;
  openOk: boolean;
  openError?: string;
  isAoaAccessoryPid: boolean;
  interfaces: UsbInterfaceDescriptorSummary[];
  detectedModes: string[];
  aoaProbe: AoaProbeResult;
  mtpProbe?: MtpDeviceInfoResult;
  samsungComposition?: DetectedSamsungUsbComposition;
  diagnosisSummary: string;
}

export interface HidCollectionSummary {
  usagePage: number;
  usage: number;
  label: string;
  isProtected: boolean;
  reportCount: number;
}

export interface HidProbeDeviceSummary {
  vendorId: number;
  productId: number;
  productName: string;
  opened: boolean;
  collectionsCount: number;
  collections: HidCollectionSummary[];
  hasProtectedCollection: boolean;
  canTestOpen: boolean;
  statusNote: string;
}

export function safeHex(value: unknown, width = 2): string {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return num.toString(16).padStart(width, '0').toUpperCase();
}

export function getSafeNavigatorUsb(): any {
  try {
    if (typeof navigator === 'undefined') return null;
    return (navigator as any).usb ?? null;
  } catch {
    return null;
  }
}

export function getSafeNavigatorSerial(): any {
  try {
    if (typeof navigator === 'undefined') return null;
    return (navigator as any).serial ?? null;
  } catch {
    return null;
  }
}

export function getSafeNavigatorHid(): any {
  try {
    if (typeof navigator === 'undefined') return null;
    return (navigator as any).hid ?? null;
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    Promise.resolve(promise)
      .then((val) => {
        if (timer !== undefined) clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        if (timer !== undefined) clearTimeout(timer);
        reject(err);
      });
  });
}

export async function closeUsbDeviceSafe(device: any): Promise<void> {
  if (!device) return;
  try {
    if (device.opened && typeof device.close === 'function') {
      await withTimeout(device.close(), 1000, 'USB close');
    }
  } catch {
    // Ignore close errors if device already unplugged or closed
  }
}

function classifyUsbInterface(
  cls: number,
  sub: number,
  proto: number,
  vid: number,
  pid: number,
  ifaceName = ''
): {
  classification: string;
  isAdb: boolean;
  isFastboot: boolean;
  isMtpOrPtp: boolean;
  isCdcModemOrSerial: boolean;
  isAppleUsbmux: boolean;
  isHid: boolean;
  isDiagMonitor: boolean;
  isRmnetQmi: boolean;
  isRndis: boolean;
  isAdpl: boolean;
  isQdss: boolean;
  isKernelManaged: boolean;
} {
  const lowerName = ifaceName.toLowerCase();
  const isAdb = cls === 0xff && sub === 0x42 && proto === 0x01;
  const isFastboot = cls === 0xff && sub === 0x42 && proto === 0x03;
  const isAppleUsbmux = cls === 0xff && sub === 0xfe && proto === 0x02;
  const isMtpOrPtp =
    (cls === 0x06 && sub === 0x01 && proto === 0x01) ||
    (cls === 0xff && sub === 0xff && proto === 0x00 && vid !== 0x18d1);
  const isCdcModemOrSerial = cls === 0x02 || cls === 0x0a;
  const isHid = cls === 0x03;
  const isRndis = (cls === 0xe0 && sub === 0x01 && proto === 0x03) || lowerName.includes('rndis');
  const isQdss = lowerName.includes('qdss') || lowerName.includes('coresight') || (cls === 0xff && sub === 0x70);
  const isAdpl = lowerName.includes('adpl') || lowerName.includes('ipa');
  const isRmnetQmi =
    lowerName.includes('rmnet') ||
    lowerName.includes('qmi') ||
    (cls === 0x02 && sub === 0x0d) ||
    (cls === 0xff && sub === 0xff && proto === 0xff);
  const isDiagMonitor =
    lowerName.includes('diag') ||
    lowerName.includes('dm') ||
    (cls === 0xff && ((sub === 0x00 && proto === 0x00) || (sub === 0x10 && proto === 0x01)) && (vid === 0x05c6 || vid === 0x04e8));
  // Standard OS-managed or protected interfaces that should NOT be force-claimed during initial scan
  const isKernelManaged =
    cls === 0x01 || // Audio
    cls === 0x02 || // CDC Control (use WebSerial)
    cls === 0x03 || // HID (use WebHID)
    cls === 0x08 || // Mass Storage
    cls === 0x0a || // CDC Data (use WebSerial)
    cls === 0x0e || // Video
    cls === 0xe0;   // Wireless / RNDIS

  let classification = `USB Class 0x${safeHex(cls)}/0x${safeHex(sub)}/0x${safeHex(proto)}`;

  if (vid === 0x18d1 && pid >= 0x2d00 && pid <= 0x2d05 && cls === 0xff && sub === 0xff) {
    classification = 'Android Open Accessory (AOA Bulk I/O)';
  } else if (isAdb) {
    classification = 'Android ADB (0xFF/0x42/0x01)';
  } else if (isFastboot) {
    classification = 'Android Fastboot Bootloader (0xFF/0x42/0x03)';
  } else if (isAppleUsbmux) {
    classification = 'Apple usbmuxd / Lockdown (0xFF/0xFE/0x02)';
  } else if (cls === 0x06 && sub === 0x01) {
    classification = lowerName.includes('ptp') ? 'PTP Still Image Transfer (0x06/0x01)' : 'MTP / PTP File Transfer (0x06/0x01)';
  } else if (cls === 0x02 && sub === 0x02) {
    classification = 'CDC-ACM Modem / AT Serial COM Port (0x02/0x02)';
  } else if (isRmnetQmi) {
    classification = 'Qualcomm RMNET / QMI WWAN Interface';
  } else if (isQdss) {
    classification = 'Qualcomm QDSS CoreSight Trace Sink';
  } else if (isAdpl) {
    classification = lowerName.includes('mdm')
      ? 'Qualcomm ADPL(MDM) Accelerated Data Path'
      : 'Qualcomm IPA ADPL Accelerated Data Path';
  } else if (isDiagMonitor) {
    classification = 'Diagnostic Monitor (DM / QCDM HDLC)';
  } else if (cls === 0x02) {
    classification = `CDC Communication Interface (0x02/0x${safeHex(sub)})`;
  } else if (cls === 0x0a) {
    classification = 'CDC Serial Data Stream (0x0A)';
  } else if (cls === 0x03) {
    classification = 'USB HID Interface (0x03)';
  } else if (isRndis) {
    classification = 'RNDIS / USB Ethernet Tethering';
  } else if (cls === 0x08) {
    classification = 'USB Mass Storage (0x08)';
  } else if (cls === 0xff) {
    if (vid === 0x05c6) classification = 'Qualcomm Vendor / Diag / EDL (0xFF)';
    else if (vid === 0x0e8d) classification = 'MediaTek BROM / Preloader / VCOM (0xFF)';
    else if (vid === 0x04e8) classification = 'Samsung Vendor / Odin / DM / Modem (0xFF)';
    else classification = `Vendor-Specific Interface (0xFF/0x${safeHex(sub)}/0x${safeHex(proto)})`;
  }

  return {
    classification,
    isAdb,
    isFastboot,
    isMtpOrPtp,
    isCdcModemOrSerial,
    isAppleUsbmux,
    isHid,
    isDiagMonitor,
    isRmnetQmi,
    isRndis,
    isAdpl,
    isQdss,
    isKernelManaged,
  };
}

function readPtpString(view: DataView, offset: number): { value: string; nextOffset: number } {
  if (offset >= view.byteLength) return { value: '', nextOffset: offset };
  const numChars = view.getUint8(offset);
  let pos = offset + 1;
  if (numChars === 0) return { value: '', nextOffset: pos };
  const chars: string[] = [];
  for (let i = 0; i < numChars && pos + 1 < view.byteLength; i++) {
    const code = view.getUint16(pos, true);
    pos += 2;
    if (code !== 0) chars.push(String.fromCharCode(code));
  }
  return { value: chars.join(''), nextOffset: pos };
}

function skipPtpU16Array(view: DataView, offset: number): number {
  if (offset + 4 > view.byteLength) return view.byteLength;
  const count = view.getUint32(offset, true);
  return Math.min(view.byteLength, offset + 4 + count * 2);
}

function parsePtpDeviceInfoPayload(payloadBytes: Uint8Array): MtpDeviceInfoResult {
  if (payloadBytes.byteLength < 10) {
    return { ok: false, error: 'Short MTP DeviceInfo response.' };
  }
  const view = new DataView(payloadBytes.buffer, payloadBytes.byteOffset, payloadBytes.byteLength);
  let offset = 0;
  const standardVersion = view.getUint16(offset, true);
  offset += 2;
  const vendorExtensionId = view.getUint32(offset, true);
  offset += 4;
  offset += 2; // VendorExtensionVersion
  const extDesc = readPtpString(view, offset);
  offset = extDesc.nextOffset;
  offset += 2; // FunctionalMode
  const opsCount = offset + 4 <= view.byteLength ? view.getUint32(offset, true) : 0;
  offset = skipPtpU16Array(view, offset); // OperationsSupported
  offset = skipPtpU16Array(view, offset); // EventsSupported
  offset = skipPtpU16Array(view, offset); // DevicePropertiesSupported
  offset = skipPtpU16Array(view, offset); // CaptureFormats
  offset = skipPtpU16Array(view, offset); // ImageFormats
  const mfg = readPtpString(view, offset);
  offset = mfg.nextOffset;
  const model = readPtpString(view, offset);
  offset = model.nextOffset;
  const devVer = readPtpString(view, offset);
  offset = devVer.nextOffset;
  const serial = readPtpString(view, offset);

  return {
    ok: true,
    standardVersion,
    vendorExtensionId,
    vendorExtensionDesc: extDesc.value,
    manufacturer: mfg.value || undefined,
    model: model.value || undefined,
    deviceVersion: devVer.value || undefined,
    serialNumber: serial.value || undefined,
    supportedOpsCount: opsCount,
  };
}

/**
 * Sends Android Open Accessory (AOA) GET_PROTOCOL (control request 51) on EP0.
 * Does NOT require ADB USB Debugging, RSA approval, or claiming any interface.
 */
export async function probeAndroidAoa(device: any): Promise<AoaProbeResult> {
  if (!device) {
    return { supported: false, error: 'No USB device selected.' };
  }
  let openedHere = false;
  try {
    if (!device.opened) {
      await withTimeout(device.open(), 2000, 'USB open');
      openedHere = true;
    }
    const res = await withTimeout<any>(
      device.controlTransferIn(
        {
          requestType: 'vendor',
          recipient: 'device',
          request: 51,
          value: 0,
          index: 0,
        },
        2
      ),
      1500,
      'AOA GET_PROTOCOL'
    );
    if (res?.status === 'ok' && res.data && res.data.byteLength >= 2) {
      const protocolVersion = res.data.getUint16(0, true);
      return {
        supported: protocolVersion >= 1,
        protocolVersion,
      };
    }
    return {
      supported: false,
      error: `Device returned status "${res?.status || 'empty'}" for AOA GET_PROTOCOL (51).`,
    };
  } catch (err: any) {
    return {
      supported: false,
      error: err?.message || 'EP0 AOA control transfer rejected by phone or host USB driver.',
    };
  } finally {
    if (openedHere) {
      await closeUsbDeviceSafe(device);
    }
  }
}

/**
 * Switches an unlocked Android phone into AOA Accessory Mode (VID 0x18D1 / PID 0x2D00 or 0x2D01).
 */
export async function switchPhoneToAoaAccessoryMode(device: any): Promise<AoaProbeResult> {
  if (!device) {
    return {
      supported: false,
      switchedToAccessory: false,
      error: 'No probed USB device available. Run Scan Any USB Phone first.',
    };
  }
  let openedHere = false;
  try {
    if (!device.opened) {
      await withTimeout(device.open(), 2500, 'USB open');
      openedHere = true;
    }

    const probe = await probeAndroidAoa(device);
    if (!probe.supported) {
      return probe;
    }

    const sendString = async (index: number, str: string) => {
      const encoder = new TextEncoder();
      const strBytes = encoder.encode(`${str}\0`);
      const buf = new ArrayBuffer(strBytes.byteLength);
      new Uint8Array(buf).set(strBytes);
      await withTimeout(
        device.controlTransferOut(
          {
            requestType: 'vendor',
            recipient: 'device',
            request: 52,
            value: 0,
            index,
          },
          buf
        ),
        1500,
        `AOA SEND_STRING(${index})`
      );
    };

    await sendString(0, 'PowerStage');
    await sendString(1, 'USB Hardware Bridge');
    await sendString(2, 'PowerStage Direct Non-ADB Accessory Link');
    await sendString(3, '2.0');
    await sendString(4, 'https://powerstage.local');
    await sendString(5, 'PSPRO-AOA-001');

    await withTimeout(
      device.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 53,
        value: 0,
        index: 0,
      }),
      1500,
      'AOA START'
    );

    return {
      supported: true,
      protocolVersion: probe.protocolVersion,
      switchedToAccessory: true,
    };
  } catch (err: any) {
    return {
      supported: true,
      switchedToAccessory: false,
      error: err?.message || 'Failed sending AOA accessory startup sequence.',
    };
  } finally {
    if (openedHere) {
      await closeUsbDeviceSafe(device);
    }
  }
}

function buildPtpContainer(
  type: number,
  code: number,
  txId: number,
  paramsOrPayload: number[] | Uint8Array = []
): ArrayBuffer {
  const payload =
    paramsOrPayload instanceof Uint8Array
      ? paramsOrPayload
      : (() => {
          const buf = new Uint8Array(paramsOrPayload.length * 4);
          const dv = new DataView(buf.buffer);
          paramsOrPayload.forEach((p, idx) => dv.setUint32(idx * 4, p >>> 0, true));
          return buf;
        })();

  const totalLen = 12 + payload.byteLength;
  const out = new ArrayBuffer(totalLen);
  const view = new DataView(out);
  view.setUint32(0, totalLen, true);
  view.setUint16(4, type, true);
  view.setUint16(6, code, true);
  view.setUint32(8, txId >>> 0, true);
  if (payload.byteLength > 0) {
    new Uint8Array(out, 12).set(payload);
  }
  return out;
}

function encodePtpString(text: string): Uint8Array {
  if (!text) return new Uint8Array([0]);
  const charsWithNull = text.length + 1;
  const buf = new Uint8Array(1 + charsWithNull * 2);
  const dv = new DataView(buf.buffer);
  buf[0] = Math.min(255, charsWithNull);
  for (let i = 0; i < text.length; i++) {
    dv.setUint16(1 + i * 2, text.charCodeAt(i), true);
  }
  dv.setUint16(1 + text.length * 2, 0, true);
  return buf;
}

async function mtpTransaction(
  device: any,
  bulkIn: number,
  bulkOut: number,
  opCode: number,
  txId: number,
  params: number[] = [],
  outDataPayload?: Uint8Array
): Promise<{ responseCode: number; responseParams: number[]; dataPayload: Uint8Array }> {
  const cmdBuf = buildPtpContainer(1, opCode, txId, params);
  await withTimeout(device.transferOut(bulkOut, cmdBuf), 2000, `MTP CMD 0x${safeHex(opCode, 4)}`);

  if (outDataPayload) {
    const dataBuf = buildPtpContainer(2, opCode, txId, outDataPayload);
    await withTimeout(device.transferOut(bulkOut, dataBuf), 4000, `MTP DATA OUT 0x${safeHex(opCode, 4)}`);
  }

  let dataBytes: Uint8Array = new Uint8Array(0);
  let dataExpected: number | null = null;
  let dataCollected: Uint8Array[] = [];
  let dataBytesLen = 0;

  for (let iter = 0; iter < 32; iter++) {
    const rx = await withTimeout<any>(device.transferIn(bulkIn, 8192), 2000, `MTP IN 0x${safeHex(opCode, 4)}`);
    if (!rx?.data || rx.data.byteLength === 0) break;
    const part = new Uint8Array(rx.data.buffer, rx.data.byteOffset, rx.data.byteLength);

    if (dataExpected === null && part.byteLength >= 12) {
      const dv = new DataView(part.buffer, part.byteOffset, part.byteLength);
      const containerLen = dv.getUint32(0, true);
      const containerType = dv.getUint16(4, true);
      const containerCode = dv.getUint16(6, true);

      if (containerType === 3) {
        const respParams: number[] = [];
        for (let off = 12; off + 4 <= Math.min(containerLen, part.byteLength); off += 4) {
          respParams.push(dv.getUint32(off, true));
        }
        return { responseCode: containerCode, responseParams: respParams, dataPayload: dataBytes };
      }

      if (containerType === 2) {
        dataExpected = containerLen;
        dataCollected.push(part);
        dataBytesLen += part.byteLength;
        if (dataBytesLen >= dataExpected) {
          const merged = new Uint8Array(dataBytesLen);
          let cur = 0;
          for (const c of dataCollected) {
            merged.set(c, cur);
            cur += c.byteLength;
          }
          dataBytes = merged.subarray(12, Math.min(merged.byteLength, dataExpected));
          // Check if Response Container (Type=3) was coalesced after Data container
          if (merged.byteLength >= dataExpected + 12) {
            const rView = new DataView(merged.buffer, merged.byteOffset + dataExpected, merged.byteLength - dataExpected);
            if (rView.getUint16(4, true) === 3) {
              const rLen = rView.getUint32(0, true);
              const rCode = rView.getUint16(6, true);
              const respParams: number[] = [];
              for (let off = 12; off + 4 <= Math.min(rLen, rView.byteLength); off += 4) {
                respParams.push(rView.getUint32(off, true));
              }
              return { responseCode: rCode, responseParams: respParams, dataPayload: dataBytes };
            }
          }
          dataExpected = null;
          dataCollected = [];
          dataBytesLen = 0;
        }
        continue;
      }
    } else if (dataExpected !== null) {
      dataCollected.push(part);
      dataBytesLen += part.byteLength;
      if (dataBytesLen >= dataExpected) {
        const merged = new Uint8Array(dataBytesLen);
        let cur = 0;
        for (const c of dataCollected) {
          merged.set(c, cur);
          cur += c.byteLength;
        }
        dataBytes = merged.subarray(12, Math.min(merged.byteLength, dataExpected));
        if (merged.byteLength >= dataExpected + 12) {
          const rView = new DataView(merged.buffer, merged.byteOffset + dataExpected, merged.byteLength - dataExpected);
          if (rView.getUint16(4, true) === 3) {
            const rLen = rView.getUint32(0, true);
            const rCode = rView.getUint16(6, true);
            const respParams: number[] = [];
            for (let off = 12; off + 4 <= Math.min(rLen, rView.byteLength); off += 4) {
              respParams.push(rView.getUint32(off, true));
            }
            return { responseCode: rCode, responseParams: respParams, dataPayload: dataBytes };
          }
        }
        dataExpected = null;
        dataCollected = [];
        dataBytesLen = 0;
      }
    }
  }

  return { responseCode: 0, responseParams: [], dataPayload: dataBytes };
}

function readUint64AsNumber(view: DataView, offset: number): number {
  if (offset + 8 > view.byteLength) return 0;
  const low = view.getUint32(offset, true);
  const high = view.getUint32(offset + 4, true);
  return high * 0x100000000 + low;
}

/**
 * Runs a full real MTP inspection session over USB Class 0x06/0x01:
 *  - GetDeviceInfo (0x1001)
 *  - OpenSession (0x1002)
 *  - GetDevicePropValue 0x5001 (Battery %) & 0xD402 (Friendly Name)
 *  - GetStorageIDs (0x1004) + GetStorageInfo (0x1005)
 *  - GetObjectHandles (0x1007) + GetObjectInfo (0x1008) for root folders/files
 *  - CloseSession (0x1003)
 */
export async function probeMtpDeviceInfo(
  device: any,
  interfaceNumber: number,
  bulkIn: number,
  bulkOut: number
): Promise<MtpDeviceInfoResult> {
  if (!device) {
    return { ok: false, error: 'No USB device available for MTP probe.' };
  }
  let openedHere = false;
  let txId = 1;
  try {
    if (!device.opened) {
      await withTimeout(device.open(), 2000, 'USB open');
      openedHere = true;
    }
    if (device.configuration === null && device.configurations?.length > 0) {
      await withTimeout(
        device.selectConfiguration(device.configurations[0].configurationValue || 1),
        1500,
        'Select configuration'
      ).catch(() => {});
    }
    try {
      await withTimeout(device.claimInterface(interfaceNumber), 1500, 'Claim MTP');
    } catch (claimErr: any) {
      if (claimErr?.name === 'InvalidStateError' && device.configurations?.length > 0) {
        await withTimeout(
          device.selectConfiguration(device.configurations[0].configurationValue || 1),
          1500,
          'Select configuration'
        ).catch(() => {});
        await withTimeout(device.claimInterface(interfaceNumber), 1500, 'Claim MTP');
      } else {
        throw claimErr;
      }
    }

    try {
      const infoRes = await mtpTransaction(device, bulkIn, bulkOut, 0x1001, txId++);
      if (infoRes.dataPayload.byteLength < 10) {
        return { ok: false, error: 'MTP endpoint did not return a valid GetDeviceInfo container.' };
      }
      const baseInfo = parsePtpDeviceInfoPayload(infoRes.dataPayload);
      if (!baseInfo.ok) return baseInfo;

      // OpenSession (0x1002) — Response 0x2001 (OK) or 0x201E (SessionAlreadyOpen)
      const openSess = await mtpTransaction(device, bulkIn, bulkOut, 0x1002, txId++, [1]);
      if (openSess.responseCode !== 0x2001 && openSess.responseCode !== 0x201e) {
        return baseInfo;
      }

      let batteryPercent: number | undefined;
      let friendlyName: string | undefined;
      const storages: MtpStorageSummary[] = [];
      const rootObjects: MtpObjectSummary[] = [];

      try {
        // Battery Level (0x5001)
        const batRes = await mtpTransaction(device, bulkIn, bulkOut, 0x1015, txId++, [0x5001]).catch(() => null);
        if (batRes?.responseCode === 0x2001 && batRes.dataPayload.byteLength >= 1) {
          const val = batRes.dataPayload[0];
          if (val <= 100) batteryPercent = val;
        }

        // Device Friendly Name (0xD402)
        const nameRes = await mtpTransaction(device, bulkIn, bulkOut, 0x1015, txId++, [0xd402]).catch(() => null);
        if (nameRes?.responseCode === 0x2001 && nameRes.dataPayload.byteLength >= 2) {
          const nv = new DataView(nameRes.dataPayload.buffer, nameRes.dataPayload.byteOffset, nameRes.dataPayload.byteLength);
          const parsedName = readPtpString(nv, 0).value.trim();
          if (parsedName) friendlyName = parsedName;
        }

        // Storage IDs (0x1004)
        const stIdsRes = await mtpTransaction(device, bulkIn, bulkOut, 0x1004, txId++).catch(() => null);
        if (stIdsRes?.responseCode === 0x2001 && stIdsRes.dataPayload.byteLength >= 4) {
          const sv = new DataView(stIdsRes.dataPayload.buffer, stIdsRes.dataPayload.byteOffset, stIdsRes.dataPayload.byteLength);
          const count = Math.min(8, sv.getUint32(0, true));
          for (let i = 0; i < count && 4 + i * 4 + 4 <= sv.byteLength; i++) {
            const storageId = sv.getUint32(4 + i * 4, true);
            const stInfo = await mtpTransaction(device, bulkIn, bulkOut, 0x1005, txId++, [storageId]).catch(() => null);
            if (stInfo?.responseCode === 0x2001 && stInfo.dataPayload.byteLength >= 26) {
              const iv = new DataView(stInfo.dataPayload.buffer, stInfo.dataPayload.byteOffset, stInfo.dataPayload.byteLength);
              const accessCap = iv.getUint16(4, true);
              const maxCapacityBytes = readUint64AsNumber(iv, 6);
              const freeSpaceBytes = readUint64AsNumber(iv, 14);
              const desc = readPtpString(iv, 26);
              const vol = readPtpString(iv, desc.nextOffset);
              storages.push({
                storageId,
                storageIdHex: `0x${safeHex(storageId, 8)}`,
                description: desc.value || 'Internal Storage',
                volumeLabel: vol.value || 'Phone',
                maxCapacityBytes,
                freeSpaceBytes,
                readOnly: accessCap !== 0,
              });
            }
          }
        }

        // Root Object Handles (0x1007) for primary storage
        if (storages.length > 0) {
          const handlesRes = await mtpTransaction(device, bulkIn, bulkOut, 0x1007, txId++, [
            storages[0].storageId,
            0x00000000,
            0xffffffff,
          ]).catch(() => null);
          if (handlesRes?.responseCode === 0x2001 && handlesRes.dataPayload.byteLength >= 4) {
            const hv = new DataView(handlesRes.dataPayload.buffer, handlesRes.dataPayload.byteOffset, handlesRes.dataPayload.byteLength);
            const totalHandles = Math.min(16, hv.getUint32(0, true));
            for (let i = 0; i < totalHandles && 4 + i * 4 + 4 <= hv.byteLength; i++) {
              const handle = hv.getUint32(4 + i * 4, true);
              const objInfo = await mtpTransaction(device, bulkIn, bulkOut, 0x1008, txId++, [handle]).catch(() => null);
              if (objInfo?.responseCode === 0x2001 && objInfo.dataPayload.byteLength >= 53) {
                const ov = new DataView(objInfo.dataPayload.buffer, objInfo.dataPayload.byteOffset, objInfo.dataPayload.byteLength);
                const objectFormat = ov.getUint16(4, true);
                const sizeBytes = ov.getUint32(8, true);
                const filename = readPtpString(ov, 52).value;
                if (filename) {
                  rootObjects.push({
                    handle,
                    filename,
                    isFolder: objectFormat === 0x3001,
                    sizeBytes,
                    objectFormatHex: `0x${safeHex(objectFormat, 4)}`,
                  });
                }
              }
            }
          }
        }
      } finally {
        await mtpTransaction(device, bulkIn, bulkOut, 0x1003, txId++).catch(() => {});
      }

      recordConnectionEvent({
        plane: 'mtp',
        action: 'MTP Probe DeviceInfo',
        outcome: 'success',
        target: friendlyName || baseInfo.model || 'MTP Device',
        message: `Read MTP DeviceInfo (${storages.length} storage(s), ${rootObjects.length} root item(s))`,
      });
      return {
        ...baseInfo,
        batteryPercent,
        friendlyName,
        storages,
        rootObjects,
      };
    } finally {
      try {
        await withTimeout(device.releaseInterface(interfaceNumber), 800, 'Release MTP');
      } catch {
        // ignore release errors
      }
    }
  } catch (err: any) {
    const blocked = isUsbInterfaceClaimBlockedError(err);
    const errMsg = blocked
      ? formatMtpClaimBlockedMessage(interfaceNumber, device?.productName)
      : err?.message || 'Unable to claim MTP interface (likely mounted by host OS file manager).';
    recordConnectionEvent({
      plane: 'mtp',
      action: 'MTP Probe DeviceInfo',
      outcome: blocked ? 'blocked' : 'error',
      target: device?.productName || 'MTP Device',
      errorName: err?.name || 'MtpError',
      message: errMsg,
    });
    return {
      ok: false,
      claimBlockedByOs: blocked,
      error: errMsg,
    };
  } finally {
    if (openedHere) {
      await closeUsbDeviceSafe(device);
    }
  }
}

/**
 * Sends a file directly to the attached unlocked phone's MTP storage (no ADB/RSA required)
 * using SendObjectInfo (0x100C) + SendObject (0x100D).
 */
export async function sendFileViaMtp(
  device: any,
  interfaceNumber: number,
  bulkIn: number,
  bulkOut: number,
  fileName: string,
  fileBytes: Uint8Array,
  storageId = 0x00010001
): Promise<MtpFilePushResult> {
  if (!device) {
    return { ok: false, fileName, bytesSent: 0, error: 'No USB device selected.' };
  }
  let openedHere = false;
  let txId = 100;
  try {
    if (!device.opened) {
      await withTimeout(device.open(), 2000, 'USB open');
      openedHere = true;
    }
    if (device.configuration === null && device.configurations?.length > 0) {
      await withTimeout(
        device.selectConfiguration(device.configurations[0].configurationValue || 1),
        1500,
        'Select configuration'
      ).catch(() => {});
    }
    await withTimeout(device.claimInterface(interfaceNumber), 1500, 'Claim MTP');

    try {
      const openSess = await mtpTransaction(device, bulkIn, bulkOut, 0x1002, txId++, [1]);
      if (openSess.responseCode !== 0x2001 && openSess.responseCode !== 0x201e) {
        return {
          ok: false,
          fileName,
          bytesSent: 0,
          error: `MTP OpenSession rejected (code 0x${safeHex(openSess.responseCode, 4)}).`,
        };
      }

      try {
        const cleanName = fileName.split(/[\\/]/).pop() || 'powerstage-file.bin';
        const nameEncoded = encodePtpString(cleanName);
        const objInfo = new Uint8Array(52 + nameEncoded.byteLength + 3);
        const dv = new DataView(objInfo.buffer);
        dv.setUint16(4, 0x3000, true); // ObjectFormat: Undefined/Generic file
        dv.setUint32(8, fileBytes.byteLength >>> 0, true);
        objInfo.set(nameEncoded, 52);

        const infoTx = await mtpTransaction(
          device,
          bulkIn,
          bulkOut,
          0x100c,
          txId++,
          [storageId, 0x00000000],
          objInfo
        );
        if (infoTx.responseCode !== 0x2001) {
          return {
            ok: false,
            fileName: cleanName,
            bytesSent: 0,
            error: `MTP SendObjectInfo rejected (code 0x${safeHex(infoTx.responseCode, 4)}). Phone storage may be locked or read-only.`,
          };
        }

        const objectHandle = infoTx.responseParams[2];
        const sendTx = await mtpTransaction(device, bulkIn, bulkOut, 0x100d, txId++, [], fileBytes);
        if (sendTx.responseCode !== 0x2001) {
          return {
            ok: false,
            fileName: cleanName,
            bytesSent: 0,
            error: `MTP SendObject rejected (code 0x${safeHex(sendTx.responseCode, 4)}).`,
          };
        }

        return {
          ok: true,
          fileName: cleanName,
          bytesSent: fileBytes.byteLength,
          objectHandle,
        };
      } finally {
        await mtpTransaction(device, bulkIn, bulkOut, 0x1003, txId++).catch(() => {});
      }
    } finally {
      try {
        await withTimeout(device.releaseInterface(interfaceNumber), 800, 'Release MTP');
      } catch {
        // ignore
      }
    }
  } catch (err: any) {
    const blocked = isUsbInterfaceClaimBlockedError(err);
    return {
      ok: false,
      claimBlockedByOs: blocked,
      fileName,
      bytesSent: 0,
      error: blocked
        ? formatMtpClaimBlockedMessage(interfaceNumber, device?.productName)
        : err?.message || 'Unable to push file over MTP USB.',
    };
  } finally {
    if (openedHere) {
      await closeUsbDeviceSafe(device);
    }
  }
}

export interface ProbeAnyUsbOptions {
  useAlreadyPairedOnly?: boolean;
  previousDevice?: any;
  verifyInterfaceClaims?: boolean;
}

/**
 * Unfiltered WebUSB Device & Interface Descriptor Probe.
 * Safely inspects descriptors & EP0 AOA WITHOUT aggressively claiming OS-managed
 * composite interfaces unless explicitly requested, and closes its temporary handle afterward.
 */
export async function probeAnyUsbDevice(
  optionsOrPairedOnly: boolean | ProbeAnyUsbOptions = false
): Promise<{
  report: UniversalUsbProbeReport;
  rawDevice: any;
}> {
  const options: ProbeAnyUsbOptions =
    typeof optionsOrPairedOnly === 'boolean'
      ? { useAlreadyPairedOnly: optionsOrPairedOnly }
      : optionsOrPairedOnly;

  const usb = getSafeNavigatorUsb();
  if (!usb) {
    throw new Error(
      'WebUSB is not available in this browser context. Open in Chrome or Edge over HTTPS (standalone tab).'
    );
  }

  // Close any stale temporary handle from a prior scan before requesting/opening again
  if (options.previousDevice) {
    await closeUsbDeviceSafe(options.previousDevice);
  }

  let device: any = null;
  try {
    if (options.useAlreadyPairedOnly) {
      const existing: any[] = (await usb.getDevices?.()) || [];
      if (!existing.length) {
        throw new Error('No previously authorized USB devices found in browser permissions.');
      }
      device = existing[0];
    } else {
      device = await requestUsbDeviceSafe(usb, { filters: [] });
    }
  } catch (err: any) {
    const friendly = formatHardwarePolicyError(err, 'WebUSB');
    recordConnectionEvent({
      plane: 'adb',
      action: options.useAlreadyPairedOnly ? 'WebUSB Paired Scan' : 'WebUSB Device Picker',
      outcome: err?.name === 'SecurityError' ? 'blocked' : 'error',
      target: 'navigator.usb',
      errorName: err?.name || 'UsbError',
      message: friendly,
    });
    throw new Error(friendly);
  }

  if (!device) {
    throw new Error('No USB device returned by browser.');
  }

  // Classify OS (iOS vs Android) passively from descriptors before opening or claiming any interface
  notifyUsbPlatformDetected(device, options.useAlreadyPairedOnly ? 'universal_paired' : 'universal_probe');

  const vid = typeof device.vendorId === 'number' ? device.vendorId : 0;
  const pid = typeof device.productId === 'number' ? device.productId : 0;

  let openOk = Boolean(device.opened);
  let openedHere = false;
  let openTimedOut = false;
  let openError: string | undefined;

  try {
    if (!openOk && typeof device.open === 'function') {
      const openPromise = Promise.resolve(device.open()).then(
        () => {
          if (openTimedOut) {
            void closeUsbDeviceSafe(device);
          }
        },
        () => {
          // Swallow late rejection after timeout
        }
      );
      try {
        await withTimeout(openPromise, 2500, 'USB open');
        openOk = Boolean(device.opened);
        openedHere = true;
      } catch (err: any) {
        openTimedOut = true;
        openOk = false;
        openError = err?.message || 'Host OS driver prevented exclusive USB device open.';
      }
    }

    if (openOk && device.configuration === null && device.configurations?.length > 0) {
      try {
        await withTimeout(
          device.selectConfiguration(device.configurations[0].configurationValue || 1),
          1500,
          'Select configuration'
        );
      } catch {
        // Fallback to inspecting raw configurations[0] below
      }
    }

    const activeConfig = device.configuration || device.configurations?.[0] || null;
    const interfaces: UsbInterfaceDescriptorSummary[] = [];
    const detectedModesSet = new Set<string>();

    for (const iface of activeConfig?.interfaces || []) {
      const alt = iface?.alternates?.[0];
      if (!alt) continue;

      const ifaceClass = typeof alt.interfaceClass === 'number' ? alt.interfaceClass : 0;
      const ifaceSubclass = typeof alt.interfaceSubclass === 'number' ? alt.interfaceSubclass : 0;
      const ifaceProto = typeof alt.interfaceProtocol === 'number' ? alt.interfaceProtocol : 0;
      const ifaceNum = typeof iface.interfaceNumber === 'number' ? iface.interfaceNumber : interfaces.length;

      let bulkIn: number | undefined;
      let bulkOut: number | undefined;
      for (const ep of alt.endpoints || []) {
        if (ep?.type === 'bulk' && ep?.direction === 'in' && bulkIn === undefined) {
          bulkIn = ep.endpointNumber;
        } else if (ep?.type === 'bulk' && ep?.direction === 'out' && bulkOut === undefined) {
          bulkOut = ep.endpointNumber;
        }
      }

      const meta = classifyUsbInterface(
        ifaceClass,
        ifaceSubclass,
        ifaceProto,
        vid,
        pid,
        alt.interfaceName || ''
      );
      detectedModesSet.add(meta.classification);

      let claimStatus: UsbInterfaceDescriptorSummary['claimStatus'] = !openOk
        ? 'os_locked'
        : meta.isKernelManaged
        ? 'os_managed'
        : 'untested';
      let claimError: string | undefined = openError;

      // Only claim-test safe ADB / Fastboot / Vendor interfaces when explicitly opted in,
      // avoiding kernel-driver resets on composite Android OTG phones.
      if (openOk && options.verifyInterfaceClaims && !meta.isKernelManaged) {
        try {
          await withTimeout(device.claimInterface(ifaceNum), 1000, 'Claim interface');
          claimStatus = 'claimable';
          await withTimeout(device.releaseInterface(ifaceNum), 800, 'Release interface').catch(() => {});
        } catch (err: any) {
          const msg = String(err?.message || '');
          const lower = msg.toLowerCase();
          claimStatus =
            err?.name === 'SecurityError' ||
            lower.includes('claim') ||
            lower.includes('access') ||
            lower.includes('protected')
              ? 'os_locked'
              : 'error';
          claimError = msg || 'Claim rejected';
        }
      }

      interfaces.push({
        interfaceNumber: ifaceNum,
        interfaceClass: ifaceClass,
        interfaceSubclass: ifaceSubclass,
        interfaceProtocol: ifaceProto,
        interfaceName: alt.interfaceName || undefined,
        classification: meta.classification,
        hasBulkInOut: bulkIn !== undefined && bulkOut !== undefined,
        bulkInEndpoint: bulkIn,
        bulkOutEndpoint: bulkOut,
        isAdb: meta.isAdb,
        isFastboot: meta.isFastboot,
        isMtpOrPtp: meta.isMtpOrPtp,
        isCdcModemOrSerial: meta.isCdcModemOrSerial,
        isAppleUsbmux: meta.isAppleUsbmux,
        isHid: meta.isHid,
        isDiagMonitor: meta.isDiagMonitor,
        isRmnetQmi: meta.isRmnetQmi,
        isRndis: meta.isRndis,
        isAdpl: meta.isAdpl,
        isQdss: meta.isQdss,
        claimStatus,
        claimError,
      });
    }

    const aoaProbe: AoaProbeResult = openOk
      ? await probeAndroidAoa(device)
      : { supported: false, error: openError || 'Device could not be opened for EP0 AOA query.' };
    if (aoaProbe.supported) {
      detectedModesSet.add(`AOA v${aoaProbe.protocolVersion} Ready`);
    }

    const isAoaAccessoryPid = vid === 0x18d1 && pid >= 0x2d00 && pid <= 0x2d05;
    const hasAdb = interfaces.some((i) => i.isAdb);
    const hasFastboot = interfaces.some((i) => i.isFastboot);
    const hasCdcModem = interfaces.some((i) => i.isCdcModemOrSerial);
    const hasMtp = interfaces.some((i) => i.isMtpOrPtp);
    const hasHid = interfaces.some((i) => i.isHid);

    let diagnosisSummary = '';
    if (!openOk) {
      diagnosisSummary = `USB device detected (${device.productName || 'Phone'}), but the host OS driver blocked exclusive WebUSB open(): "${openError}". Descriptors were still read cleanly. Try Serial / AT Modem COM (no WebUSB open needed), or on Android use Termux + Wireless ADB Hub.`;
    } else if (hasCdcModem) {
      diagnosisSummary =
        'Phone exposes a CDC Modem/Serial interface (0x02/0x0A) — works with NO ADB! Open the Serial / AT Modem tab to communicate directly via COM port.';
    } else if (hasFastboot) {
      diagnosisSummary =
        'Bootloader Fastboot interface (0xFF/0x42/0x03) detected — works without RSA keys in the Fastboot Bootloader tab.';
    } else if (aoaProbe.supported) {
      diagnosisSummary = `Phone responded to Android Open Accessory (AOA v${aoaProbe.protocolVersion}) over EP0 without needing ADB RSA confirmation.`;
    } else if (hasMtp) {
      diagnosisSummary =
        'Phone is in MTP / PTP File Transfer mode. Tap "Probe MTP DeviceInfo" below to test live non-ADB MTP read, or switch to Serial AT Modem / AOA.';
    } else if (hasAdb) {
      diagnosisSummary =
        'ADB interface (0xFF/0x42/0x01) detected. If WebADB RSA confirmation fails, use AOA EP0, Serial AT Modem, or Local Companion Hub.';
    } else if (hasHid) {
      diagnosisSummary =
        'Device exposes USB HID (0x03). Use the WebHID / Wireless tab to inspect HID collections.';
    } else {
      diagnosisSummary =
        'USB device descriptors inspected cleanly with no active ADB interface. Check Serial COM Port, AOA, or Bootloader/Fastboot modes.';
    }

    const samsungComposition = inferSamsungUsbComposition(interfaces);

    const report: UniversalUsbProbeReport = {
      timestamp: new Date().toLocaleTimeString(),
      vendorId: vid,
      productId: pid,
      vidHex: `0x${safeHex(vid, 4)}`,
      pidHex: `0x${safeHex(pid, 4)}`,
      manufacturerName: device.manufacturerName || 'Unknown Vendor',
      productName: device.productName || 'USB Device',
      serialNumber: device.serialNumber || 'Unavailable',
      usbVersion: `${device.usbVersionMajor ?? 2}.${device.usbVersionMinor ?? 0}`,
      openOk,
      openError,
      isAoaAccessoryPid,
      interfaces,
      detectedModes: Array.from(detectedModesSet),
      aoaProbe,
      samsungComposition,
      diagnosisSummary,
    };

    recordConnectionEvent({
      plane: hasAdb ? 'adb' : hasFastboot ? 'fastboot' : aoaProbe.supported ? 'aoa' : hasMtp ? 'mtp' : 'adb',
      action: 'Universal WebUSB Descriptor Probe',
      outcome: openOk ? 'success' : 'blocked',
      target: `${report.productName} (${report.vidHex}:${report.pidHex})`,
      message: report.diagnosisSummary,
    });

    return { report, rawDevice: device };
  } catch (probeErr: any) {
    recordConnectionEvent({
      plane: 'adb',
      action: 'Universal WebUSB Descriptor Probe',
      target: `${device?.productName || 'USB Device'} (0x${safeHex(vid, 4)}:0x${safeHex(pid, 4)})`,
      errorName: probeErr?.name || 'WebUsbProbeError',
      message: probeErr?.message || 'Universal USB descriptor scan failed',
    });
    throw probeErr;
  } finally {
    // Always release the temporary USB handle so the phone isn't locked or reset when switching tabs
    if (openedHere) {
      await closeUsbDeviceSafe(device);
    }
  }
}

function classifyHidCollection(usagePage: number, usage: number): {
  label: string;
  isProtected: boolean;
} {
  // W3C WebHID blocks top-level Keyboard/Mouse/Joystick (0x01) and FIDO (0xF1D0)
  if (usagePage === 0x01) {
    const devType =
      usage === 0x02
        ? 'Mouse'
        : usage === 0x06
        ? 'Keyboard'
        : usage === 0x04 || usage === 0x05
        ? 'Gamepad'
        : 'Generic Desktop';
    return { label: `Generic Desktop (${devType})`, isProtected: usage === 0x02 || usage === 0x06 };
  }
  if (usagePage === 0x0b) return { label: 'Telephony / Headset', isProtected: false };
  if (usagePage === 0x0c) return { label: 'Consumer Media Control', isProtected: false };
  if (usagePage === 0x0d) return { label: 'Digitizer / Touch', isProtected: true };
  if (usagePage === 0xf1d0) return { label: 'FIDO / U2F Security Key', isProtected: true };
  if (usagePage >= 0xff00) return { label: `Vendor-Defined (0x${safeHex(usagePage, 4)})`, isProtected: false };
  return { label: `UsagePage 0x${safeHex(usagePage, 4)} / 0x${safeHex(usage, 2)}`, isProtected: false };
}

function summarizeHidDevice(dev: any): HidProbeDeviceSummary {
  const vid = typeof dev?.vendorId === 'number' ? dev.vendorId : 0;
  const pid = typeof dev?.productId === 'number' ? dev.productId : 0;
  let productName = `HID 0x${safeHex(vid, 4)}:0x${safeHex(pid, 4)}`;
  try {
    if (typeof dev?.productName === 'string' && dev.productName.trim()) {
      productName = dev.productName.trim();
    }
  } catch {
    // ignore getter errors on disconnected device
  }

  let opened = false;
  try {
    opened = Boolean(dev?.opened);
  } catch {
    opened = false;
  }

  const collections: HidCollectionSummary[] = [];
  try {
    const rawCols = dev?.collections ? Array.from(dev.collections as Iterable<any>) : [];
    for (const col of rawCols) {
      if (!col) continue;
      const usagePage = typeof col.usagePage === 'number' ? col.usagePage : 0;
      const usage = typeof col.usage === 'number' ? col.usage : 0;
      const { label, isProtected } = classifyHidCollection(usagePage, usage);
      const inCount = Array.isArray(col.inputReports) ? col.inputReports.length : 0;
      const outCount = Array.isArray(col.outputReports) ? col.outputReports.length : 0;
      const featCount = Array.isArray(col.featureReports) ? col.featureReports.length : 0;
      collections.push({
        usagePage,
        usage,
        label,
        isProtected,
        reportCount: inCount + outCount + featCount,
      });
    }
  } catch {
    // Ignore malformed FrozenArray collection access
  }

  const hasProtectedCollection = collections.some((c) => c.isProtected);
  const canTestOpen =
    collections.length === 0 || collections.some((c) => !c.isProtected);

  const statusNote = hasProtectedCollection && !canTestOpen
    ? 'OS-protected top-level HID collection (descriptor inspected safely without forced open).'
    : collections.length > 0
    ? `${collections.length} HID collection(s) enumerated passively (safe mode).`
    : 'HID interface enumerated passively.';

  return {
    vendorId: vid,
    productId: pid,
    productName,
    opened,
    collectionsCount: collections.length,
    collections,
    hasProtectedCollection,
    canTestOpen,
    statusNote,
  };
}

/**
 * Passive, crash-safe WebHID probe for USB HID interfaces (Class 0x03).
 * Inspects collections & descriptors without blindly calling open()/close() on OS-protected HID handles.
 */
export async function probeUniversalHidDevices(
  useAlreadyPairedOnly = false
): Promise<HidProbeDeviceSummary[]> {
  const hid = getSafeNavigatorHid();
  if (!hid || typeof hid.requestDevice !== 'function') {
    const err = new Error(
      'WebHID API is not supported in this browser (Android Chrome does not expose navigator.hid; use Desktop Chrome/Edge).'
    );
    recordConnectionEvent({
      plane: 'hid',
      action: 'WebHID Scan',
      outcome: 'blocked',
      target: 'navigator.hid',
      errorName: 'UnsupportedError',
      message: err.message,
    });
    throw err;
  }

  try {
    const devices: any[] = useAlreadyPairedOnly
      ? ((await hid.getDevices?.()) || [])
      : await requestHidDevicesSafe(hid, { filters: [] });

    const results: HidProbeDeviceSummary[] = [];
    for (const dev of Array.from(devices || [])) {
      if (!dev) continue;
      results.push(summarizeHidDevice(dev));
    }
    recordConnectionEvent({
      plane: 'hid',
      action: 'WebHID Passive Enumeration',
      outcome: 'success',
      target: `${results.length} HID device(s)`,
      message: `Enumerated ${results.length} WebHID interface(s) safely without claiming protected OS collections.`,
    });
    return results;
  } catch (err: any) {
    const friendly = formatHardwarePolicyError(err, 'WebHID');
    recordConnectionEvent({
      plane: 'hid',
      action: 'WebHID Passive Enumeration',
      outcome: err?.name === 'SecurityError' ? 'blocked' : 'error',
      target: 'WebHID',
      errorName: err?.name || 'HidError',
      message: friendly,
    });
    throw new Error(friendly);
  }
}

/**
 * Safely tests opening a single already-paired, non-protected HID device with strict timeouts.
 */
export async function testOpenHidDeviceSafe(
  vendorId: number,
  productId: number
): Promise<{ ok: boolean; message: string }> {
  const hid = getSafeNavigatorHid();
  const targetId = `0x${safeHex(vendorId, 4)}:0x${safeHex(productId, 4)}`;
  if (!hid || typeof hid.getDevices !== 'function') {
    return { ok: false, message: 'WebHID API is not available in this browser.' };
  }
  const paired: any[] = (await hid.getDevices()) || [];
  const target = paired.find(
    (d) => d && d.vendorId === vendorId && d.productId === productId
  );
  if (!target) {
    return {
      ok: false,
      message: 'Paired HID device handle not found. Re-scan WebHID interfaces first.',
    };
  }

  const summary = summarizeHidDevice(target);
  if (summary.hasProtectedCollection && !summary.canTestOpen) {
    const msg =
      'Blocked safely: Chrome/OS protects Keyboard, Mouse, Digitizer, and FIDO HID collections from raw open().';
    recordConnectionEvent({
      plane: 'hid',
      action: 'WebHID Safe Open Test',
      outcome: 'blocked',
      target: `${summary.productName} (${targetId})`,
      errorName: 'ProtectedHidCollection',
      message: msg,
    });
    return { ok: false, message: msg };
  }

  let openedHere = false;
  let openTimedOut = false;
  try {
    if (!target.opened && typeof target.open === 'function') {
      const openPromise = Promise.resolve(target.open()).then(
        () => {
          if (openTimedOut && typeof target.close === 'function') {
            void Promise.resolve(target.close()).catch(() => {});
          }
        },
        () => {}
      );
      try {
        await withTimeout(openPromise, 1500, 'WebHID open');
        openedHere = Boolean(target.opened);
      } catch (err: any) {
        openTimedOut = true;
        const errMsg = err?.message || 'HID device open timed out or rejected by OS driver.';
        recordConnectionEvent({
          plane: 'hid',
          action: 'WebHID Safe Open Test',
          target: `${summary.productName} (${targetId})`,
          errorName: err?.name || 'HidTimeoutError',
          message: errMsg,
        });
        return { ok: false, message: errMsg };
      }
    }

    const okMsg = `Opened ${summary.productName} (${summary.collectionsCount} collection(s)) cleanly without driver fault.`;
    recordConnectionEvent({
      plane: 'hid',
      action: 'WebHID Safe Open Test',
      outcome: 'success',
      target: `${summary.productName} (${targetId})`,
      message: okMsg,
    });
    return { ok: true, message: okMsg };
  } catch (err: any) {
    const errMsg = err?.message || 'OS driver blocked raw HID open().';
    recordConnectionEvent({
      plane: 'hid',
      action: 'WebHID Safe Open Test',
      target: `${summary.productName} (${targetId})`,
      errorName: err?.name || 'SecurityError',
      message: errMsg,
    });
    return { ok: false, message: errMsg };
  } finally {
    if (openedHere && typeof target.close === 'function') {
      await withTimeout(Promise.resolve(target.close()), 1000, 'WebHID close').catch(() => {});
    }
  }
}

// ============================================================================
// Android Open Accessory (AOA v2) EP0 Virtual USB HID Keyboard (bRequest 54-57)
// Works over USB EP0 without USB Debugging (ADB) enabled on Android 4.1+ kernels
// ============================================================================

export const AOA_BOOT_KEYBOARD_HID_DESCRIPTOR = new Uint8Array([
  0x05, 0x01, // Usage Page (Generic Desktop)
  0x09, 0x06, // Usage (Keyboard)
  0xa1, 0x01, // Collection (Application)
  0x05, 0x07, //   Usage Page (Keyboard/Keypad)
  0x19, 0xe0, //   Usage Minimum (224 - Left Control)
  0x29, 0xe7, //   Usage Maximum (231 - Right GUI)
  0x15, 0x00, //   Logical Minimum (0)
  0x25, 0x01, //   Logical Maximum (1)
  0x75, 0x01, //   Report Size (1)
  0x95, 0x08, //   Report Count (8)
  0x81, 0x02, //   Input (Data, Variable, Absolute) - Modifier byte
  0x95, 0x01, //   Report Count (1)
  0x75, 0x08, //   Report Size (8)
  0x81, 0x01, //   Input (Constant) - Reserved byte
  0x95, 0x05, //   Report Count (5)
  0x75, 0x01, //   Report Size (1)
  0x05, 0x08, //   Usage Page (LEDs)
  0x19, 0x01, //   Usage Minimum (1)
  0x29, 0x05, //   Usage Maximum (5)
  0x91, 0x02, //   Output (Data, Variable, Absolute) - LED report
  0x95, 0x01, //   Report Count (1)
  0x75, 0x03, //   Report Size (3)
  0x91, 0x01, //   Output (Constant) - LED padding
  0x95, 0x06, //   Report Count (6)
  0x75, 0x08, //   Report Size (8)
  0x15, 0x00, //   Logical Minimum (0)
  0x25, 0x65, //   Logical Maximum (101)
  0x05, 0x07, //   Usage Page (Keyboard/Keypad)
  0x19, 0x00, //   Usage Minimum (0)
  0x29, 0x65, //   Usage Maximum (101)
  0x81, 0x00, //   Input (Data, Array) - 6 Key codes
  0xc0,       // End Collection
]);

export const HID_KEY = {
  ENTER: 0x28,
  ESC: 0x29,
  BACKSPACE: 0x2a,
  TAB: 0x2b,
  SPACE: 0x2c,
  HOME: 0x4a,
  RIGHT: 0x4f,
  LEFT: 0x50,
  DOWN: 0x51,
  UP: 0x52,
  KEY_B: 0x05,
  KEY_I: 0x0c,
  KEY_S: 0x16,
  MOD_NONE: 0x00,
  MOD_LSHIFT: 0x02,
  MOD_LALT: 0x04,
  MOD_LGUI: 0x08,
} as const;

function asciiCharToHidKey(ch: string): { usage: number; modifier: number } | null {
  if (ch >= 'a' && ch <= 'z') {
    return { usage: 0x04 + (ch.charCodeAt(0) - 97), modifier: 0 };
  }
  if (ch >= 'A' && ch <= 'Z') {
    return { usage: 0x04 + (ch.charCodeAt(0) - 65), modifier: HID_KEY.MOD_LSHIFT };
  }
  if (ch >= '1' && ch <= '9') {
    return { usage: 0x1e + (ch.charCodeAt(0) - 49), modifier: 0 };
  }
  if (ch === '0') return { usage: 0x27, modifier: 0 };
  const map: Record<string, { usage: number; modifier: number }> = {
    ' ': { usage: HID_KEY.SPACE, modifier: 0 },
    '\n': { usage: HID_KEY.ENTER, modifier: 0 },
    '\t': { usage: HID_KEY.TAB, modifier: 0 },
    '-': { usage: 0x2d, modifier: 0 },
    '_': { usage: 0x2d, modifier: HID_KEY.MOD_LSHIFT },
    '=': { usage: 0x2e, modifier: 0 },
    '+': { usage: 0x2e, modifier: HID_KEY.MOD_LSHIFT },
    '.': { usage: 0x37, modifier: 0 },
    '/': { usage: 0x38, modifier: 0 },
    ';': { usage: 0x33, modifier: 0 },
    ':': { usage: 0x33, modifier: HID_KEY.MOD_LSHIFT },
    '*': { usage: 0x25, modifier: HID_KEY.MOD_LSHIFT },
    '#': { usage: 0x20, modifier: HID_KEY.MOD_LSHIFT },
  };
  return map[ch] || null;
}

export interface AoaHidResult {
  ok: boolean;
  message: string;
  eventsSent?: number;
}

/**
 * Registers a virtual USB Boot Keyboard over AOA v2 EP0 (bRequest 54 & 55).
 * Note: Android kernel f_accessory requires AOA v2 protocol (>= 2). On many Android phones
 * the phone must first be switched to AOA mode (VID 0x18D1 PID 0x2D00/0x2D01) via bRequest 52/53.
 */
export async function registerAoaHidKeyboard(
  device: any,
  accessoryId = 1
): Promise<AoaHidResult> {
  if (!device) {
    return { ok: false, message: 'No USB device selected. Scan or pick an Android USB device first.' };
  }
  let openedHere = false;
  try {
    if (!device.opened) {
      await withTimeout(device.open(), 2000, 'USB open');
      openedHere = true;
    }

    await withTimeout(
      device.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 54, // ACCESSORY_REGISTER_HID
        value: accessoryId,
        index: AOA_BOOT_KEYBOARD_HID_DESCRIPTOR.byteLength,
      }),
      1500,
      'AOA REGISTER_HID (54)'
    );

    const descBuf = AOA_BOOT_KEYBOARD_HID_DESCRIPTOR.slice().buffer;
    await withTimeout(
      device.controlTransferOut(
        {
          requestType: 'vendor',
          recipient: 'device',
          request: 55, // ACCESSORY_SET_HID_REPORT_DESC
          value: accessoryId,
          index: 0,
        },
        descBuf
      ),
      1500,
      'AOA SET_HID_REPORT_DESC (55)'
    );

    const msg = `Registered AOA v2 Boot Keyboard HID descriptor (${AOA_BOOT_KEYBOARD_HID_DESCRIPTOR.byteLength}B, ID=${accessoryId}) over USB EP0.`;
    recordConnectionEvent({
      plane: 'aoa',
      action: 'AOA v2 Register HID Keyboard',
      outcome: 'success',
      target: device.productName || 'Android USB',
      message: msg,
    });
    return { ok: true, message: msg };
  } catch (err: any) {
    const errMsg =
      err?.message ||
      'Device rejected AOA HID EP0 registration (switch device to AOA accessory PID 0x2D00 first if not already in accessory mode).';
    recordConnectionEvent({
      plane: 'aoa',
      action: 'AOA v2 Register HID Keyboard',
      outcome: 'blocked',
      target: device?.productName || 'Android USB',
      errorName: err?.name || 'AoaHidError',
      message: errMsg,
    });
    return { ok: false, message: errMsg };
  } finally {
    if (openedHere) {
      await closeUsbDeviceSafe(device);
    }
  }
}

export async function unregisterAoaHidKeyboard(
  device: any,
  accessoryId = 1
): Promise<AoaHidResult> {
  if (!device) return { ok: false, message: 'No USB device selected.' };
  let openedHere = false;
  try {
    if (!device.opened) {
      await withTimeout(device.open(), 1500, 'USB open');
      openedHere = true;
    }
    await withTimeout(
      device.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 57, // ACCESSORY_UNREGISTER_HID
        value: accessoryId,
        index: 0,
      }),
      1200,
      'AOA UNREGISTER_HID (57)'
    );
    return { ok: true, message: `Unregistered AOA HID keyboard (ID=${accessoryId}).` };
  } catch (err: any) {
    return { ok: false, message: err?.message || 'Failed to unregister AOA HID.' };
  } finally {
    if (openedHere) {
      await closeUsbDeviceSafe(device);
    }
  }
}

async function sendAoaHidReportRaw(
  device: any,
  report: Uint8Array,
  accessoryId = 1
): Promise<void> {
  await withTimeout(
    device.controlTransferOut(
      {
        requestType: 'vendor',
        recipient: 'device',
        request: 56, // ACCESSORY_SEND_HID_EVENT
        value: accessoryId,
        index: 0,
      },
      report.slice().buffer
    ),
    1200,
    'AOA SEND_HID_EVENT (56)'
  );
}

/**
 * Sends one key press + release (8-byte Boot Keyboard report) via AOA v2 EP0.
 */
export async function sendAoaHidKeyPress(
  device: any,
  hidKeyCode: number,
  modifierMask = 0,
  accessoryId = 1
): Promise<AoaHidResult> {
  if (!device) return { ok: false, message: 'No USB device selected.' };
  let openedHere = false;
  try {
    if (!device.opened) {
      await withTimeout(device.open(), 2000, 'USB open');
      openedHere = true;
    }
    const down = new Uint8Array([modifierMask, 0x00, hidKeyCode, 0, 0, 0, 0, 0]);
    const up = new Uint8Array(8);
    await sendAoaHidReportRaw(device, down, accessoryId);
    await new Promise((r) => setTimeout(r, 35));
    await sendAoaHidReportRaw(device, up, accessoryId);
    return { ok: true, eventsSent: 1, message: `Sent HID keystroke 0x${safeHex(hidKeyCode)} (mod 0x${safeHex(modifierMask)}).` };
  } catch (err: any) {
    return { ok: false, message: err?.message || 'AOA HID keystroke transfer failed.' };
  } finally {
    if (openedHere) {
      await closeUsbDeviceSafe(device);
    }
  }
}

/**
 * Types a plain-text string over AOA v2 EP0 HID Keyboard (US-QWERTY mapping).
 */
export async function sendAoaHidText(
  device: any,
  text: string,
  accessoryId = 1,
  pressEnterAtEnd = false
): Promise<AoaHidResult> {
  if (!device) return { ok: false, message: 'No USB device selected.' };
  let openedHere = false;
  let sentCount = 0;
  try {
    if (!device.opened) {
      await withTimeout(device.open(), 2000, 'USB open');
      openedHere = true;
    }
    const up = new Uint8Array(8);
    for (const ch of text) {
      const mapped = asciiCharToHidKey(ch);
      if (!mapped) continue;
      await sendAoaHidReportRaw(
        device,
        new Uint8Array([mapped.modifier, 0x00, mapped.usage, 0, 0, 0, 0, 0]),
        accessoryId
      );
      await new Promise((r) => setTimeout(r, 24));
      await sendAoaHidReportRaw(device, up, accessoryId);
      await new Promise((r) => setTimeout(r, 20));
      sentCount += 1;
    }
    if (pressEnterAtEnd) {
      await sendAoaHidReportRaw(device, new Uint8Array([0, 0, HID_KEY.ENTER, 0, 0, 0, 0, 0]), accessoryId);
      await new Promise((r) => setTimeout(r, 28));
      await sendAoaHidReportRaw(device, up, accessoryId);
      sentCount += 1;
    }
    return {
      ok: true,
      eventsSent: sentCount,
      message: `Sent ${sentCount} AOA v2 HID keyboard events ("${text.slice(0, 32)}").`,
    };
  } catch (err: any) {
    return {
      ok: false,
      eventsSent: sentCount,
      message: err?.message || 'AOA HID text injection failed.',
    };
  } finally {
    if (openedHere) {
      await closeUsbDeviceSafe(device);
    }
  }
}

/**
 * Runs a pre-defined Android Settings keyboard navigation step over AOA v2 HID
 * to help an operator reach Developer Options -> USB Debugging with zero ADB.
 */
export async function runAoaSettingsUsbDebugStep(
  device: any,
  step: 'open_settings' | 'search_usb_debugging' | 'navigate_enter' | 'back_esc',
  accessoryId = 1
): Promise<AoaHidResult> {
  if (!device) return { ok: false, message: 'No USB device selected.' };
  if (step === 'open_settings') {
    return sendAoaHidKeyPress(device, HID_KEY.KEY_I, HID_KEY.MOD_LGUI, accessoryId);
  }
  if (step === 'search_usb_debugging') {
    return sendAoaHidText(device, 'usb debugging', accessoryId, true);
  }
  if (step === 'navigate_enter') {
    return sendAoaHidKeyPress(device, HID_KEY.ENTER, HID_KEY.MOD_NONE, accessoryId);
  }
  return sendAoaHidKeyPress(device, HID_KEY.ESC, HID_KEY.MOD_NONE, accessoryId);
}
