/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Standard WebUSB ADB Client Transport for Authorized Developer & IT Staging
 * Implements the AOSP ADB USB transport specification (CNXN, AUTH, OPEN, WRTE, OKAY, CLSE)
 * for devices where the owner/administrator has enabled USB Debugging in Developer Options.
 */

import { ANDROID_VENDOR_IDS } from './webAdbProtocol';
import { recordConnectionEvent } from './connectionHistory';
import { notifyUsbPlatformDetected } from './usbPlatformDetector';
import { requestUsbDeviceSafe } from './hardwarePolicyGuard';

import {
  getUniversalAdbShellDelegate,
  setUniversalAdbShellDelegate,
  type UniversalAdbShellDelegate,
} from './universalDelegateRegistry';
import {
  encodeSyncPathCommand,
  encodeSyncSendPackets,
  SyncStreamReader,
  type AdbSyncEntry,
} from './adbSyncProtocol';

export type { UniversalAdbShellDelegate };

export function registerUniversalAdbShellDelegate(fn: UniversalAdbShellDelegate): void {
  setUniversalAdbShellDelegate(fn);
}

export interface AdbUsbEndpointMatch {
  configurationValue: number;
  interfaceNumber: number;
  alternateSetting: number;
  bulkIn: number;
  bulkOut: number;
  bulkOutPacketSize: number;
}

function withUsbTimeout<T>(promise: Promise<T>, timeoutMs: number, stage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${stage} timed out after ${timeoutMs}ms (port may be locked by OS adb daemon)`));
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

export function findAdbInterfaceAcrossConfigs(rawDevice: any): AdbUsbEndpointMatch | null {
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
        if (alt.interfaceClass === 0xff && alt.interfaceSubclass === 0x42 && alt.interfaceProtocol === 0x01) {
          let bulkIn: number | null = null;
          let bulkOut: number | null = null;
          let bulkOutPacketSize = 512;
          for (const ep of alt.endpoints || []) {
            if (ep.direction === 'in' && ep.type === 'bulk') bulkIn = ep.endpointNumber;
            if (ep.direction === 'out' && ep.type === 'bulk') {
              bulkOut = ep.endpointNumber;
              if (typeof ep.packetSize === 'number' && ep.packetSize > 0) {
                bulkOutPacketSize = ep.packetSize;
              }
            }
          }
          if (bulkIn !== null && bulkOut !== null) {
            return {
              configurationValue: cfgVal,
              interfaceNumber: iface.interfaceNumber,
              alternateSetting: typeof alt.alternateSetting === 'number' ? alt.alternateSetting : 0,
              bulkIn,
              bulkOut,
              bulkOutPacketSize,
            };
          }
        }
      }
    }
  }
  return null;
}

function summarizeExposedUsbInterfaces(rawDevice: any): string {
  const found: string[] = [];
  const configs: any[] = [];
  if (rawDevice?.configuration) configs.push(rawDevice.configuration);
  if (Array.isArray(rawDevice?.configurations)) {
    for (const c of rawDevice.configurations) {
      if (c && !configs.some((x) => x?.configurationValue === c?.configurationValue)) configs.push(c);
    }
  }
  for (const cfg of configs) {
    for (const iface of cfg?.interfaces || []) {
      const alt = iface?.alternates?.[0];
      if (!alt) continue;
      const cls = alt.interfaceClass ?? 0;
      const sub = alt.interfaceSubclass ?? 0;
      const proto = alt.interfaceProtocol ?? 0;
      if (cls === 0x06 && sub === 0x01) found.push('MTP/PTP File Transfer');
      else if (cls === 0xff && sub === 0x42 && proto === 0x03) found.push('Fastboot Bootloader');
      else if (cls === 0xff && sub === 0xfe && proto === 0x02) found.push('Apple usbmuxd');
      else if (cls === 0x02 || cls === 0x0a) found.push('CDC Serial/Modem');
      else if (cls === 0xe0) found.push('USB Tethering (RNDIS)');
      else found.push(`Class 0x${cls.toString(16).padStart(2, '0')}/0x${sub.toString(16).padStart(2, '0')}/0x${proto.toString(16).padStart(2, '0')}`);
    }
  }
  return Array.from(new Set(found)).join(', ') || 'Charging Only (no data interfaces)';
}

const CMD_CNXN = 0x4e584e43; // "CNXN"
const CMD_AUTH = 0x48545541; // "AUTH"
const CMD_OPEN = 0x4e45504f; // "OPEN"
const CMD_OKAY = 0x59414b4f; // "OKAY"
const CMD_CLSE = 0x45534c43; // "CLSE"
const CMD_WRTE = 0x45545257; // "WRTE"

const ADB_VERSION = 0x01000000;
const ADB_MAXDATA = 256 * 1024;

const AUTH_TYPE_TOKEN = 1;
const AUTH_TYPE_SIGNATURE = 2;
const AUTH_TYPE_RSAPUBLICKEY = 3;

const STORAGE_KEY_JWK = 'powerstage_adb_rsa2048_jwk_v1';

// PKCS#1 v1.5 SHA-1 DigestInfo ASN.1 prefix (15 bytes) required by AOSP adbd token verification
const SHA1_DIGEST_INFO_PREFIX = new Uint8Array([
  0x30, 0x21, 0x30, 0x09, 0x06, 0x05, 0x2b, 0x0e,
  0x03, 0x02, 0x1a, 0x05, 0x00, 0x04, 0x14,
]);

export interface AdbPacket {
  command: number;
  arg0: number;
  arg1: number;
  data: Uint8Array;
}

export interface LiveAdbSessionInfo {
  connected: boolean;
  banner: string;
  productName: string;
  manufacturerName: string;
  serialNumber: string;
  vendorId: number;
  productId: number;
}

interface StoredRsaJwk {
  n: string;
  e: string;
  d: string;
  p: string;
  q: string;
  dp: string;
  dq: string;
  qi: string;
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
  const b64 = (b64url + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function bytesToBigIntBE(bytes: Uint8Array): bigint {
  let result = 0n;
  for (let i = 0; i < bytes.length; i++) {
    result = (result << 8n) | BigInt(bytes[i]);
  }
  return result;
}

function bigIntToBytesBE(val: bigint, byteLength: number): Uint8Array {
  const out = new Uint8Array(byteLength);
  let cur = val;
  for (let i = byteLength - 1; i >= 0; i--) {
    out[i] = Number(cur & 0xffn);
    cur >>= 8n;
  }
  return out;
}

function bigIntToBytesLE(val: bigint, byteLength: number): Uint8Array {
  const out = new Uint8Array(byteLength);
  let cur = val;
  for (let i = 0; i < byteLength; i++) {
    out[i] = Number(cur & 0xffn);
    cur >>= 8n;
  }
  return out;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % mod;
    }
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function modInverse2Pow32(a: bigint): bigint {
  const m = 0x100000000n;
  let t = 0n;
  let newT = 1n;
  let r = m;
  let newR = a % m;
  while (newR !== 0n) {
    const q = r / newR;
    [t, newT] = [newT, t - q * newT];
    [r, newR] = [newR, r - q * newR];
  }
  if (t < 0n) t += m;
  return t;
}

async function getOrCreateAdbRsaKey(): Promise<StoredRsaJwk> {
  try {
    const cached = localStorage.getItem(STORAGE_KEY_JWK);
    if (cached) {
      const parsed = JSON.parse(cached) as StoredRsaJwk;
      if (parsed.n && parsed.d && parsed.p && parsed.q) {
        return parsed;
      }
    }
  } catch {
    // Regenerate key if storage is unavailable
  }

  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );

  const jwk = (await crypto.subtle.exportKey('jwk', keyPair.privateKey)) as StoredRsaJwk;
  try {
    localStorage.setItem(STORAGE_KEY_JWK, JSON.stringify(jwk));
  } catch {
    // Ignore quota errors
  }
  return jwk;
}

/**
 * Signs the 20-byte ADB_AUTH_TOKEN using raw RSA-2048 PKCS#1 v1.5 + CRT
 */
function signAdbToken20(token: Uint8Array, jwk: StoredRsaJwk): Uint8Array {
  const k = 256;
  const padded = new Uint8Array(k);
  padded[0] = 0x00;
  padded[1] = 0x01;
  const psLen = k - 3 - SHA1_DIGEST_INFO_PREFIX.length - token.length;
  padded.fill(0xff, 2, 2 + psLen);
  padded[2 + psLen] = 0x00;
  padded.set(SHA1_DIGEST_INFO_PREFIX, 3 + psLen);
  padded.set(token, 3 + psLen + SHA1_DIGEST_INFO_PREFIX.length);

  const m = bytesToBigIntBE(padded);
  const p = bytesToBigIntBE(base64UrlToBytes(jwk.p));
  const q = bytesToBigIntBE(base64UrlToBytes(jwk.q));
  const dp = bytesToBigIntBE(base64UrlToBytes(jwk.dp));
  const dq = bytesToBigIntBE(base64UrlToBytes(jwk.dq));
  const qi = bytesToBigIntBE(base64UrlToBytes(jwk.qi));
  const n = bytesToBigIntBE(base64UrlToBytes(jwk.n));

  const m1 = modPow(m, dp, p);
  const m2 = modPow(m, dq, q);
  let h = ((m1 - m2) * qi) % p;
  if (h < 0n) h += p;
  const s = (m2 + h * q) % n;

  return bigIntToBytesBE(s, k);
}

function encodeAndroidPublicKeyStruct(jwk: StoredRsaJwk): Uint8Array {
  const nBytesBE = base64UrlToBytes(jwk.n);
  const n = bytesToBigIntBE(nBytesBE);
  const eBytesBE = base64UrlToBytes(jwk.e);
  const e = Number(bytesToBigIntBE(eBytesBE));

  const n0 = n & 0xffffffffn;
  const n0inv = (0x100000000n - modInverse2Pow32(n0)) & 0xffffffffn;
  const r = 1n << 2048n;
  const rr = (r * r) % n;

  const structBytes = new Uint8Array(524);
  const view = new DataView(structBytes.buffer);
  view.setUint32(0, 64, true); // 64 uint32 words = 2048 bits
  view.setUint32(4, Number(n0inv), true);
  structBytes.set(bigIntToBytesLE(n, 256), 8);
  structBytes.set(bigIntToBytesLE(rr, 256), 264);
  view.setUint32(520, e, true);
  return structBytes;
}

/**
 * Encodes the 524-byte AOSP RSAPublicKey binary structure + Base64 host key string
 */
function encodeAndroidPublicKeyPayload(jwk: StoredRsaJwk): Uint8Array {
  const structBytes = encodeAndroidPublicKeyStruct(jwk);
  const keyString = `${bytesToBase64(structBytes)} powerstage@workstation\0`;
  return new TextEncoder().encode(keyString);
}

export interface AdbRsaKeyInfo {
  publicKeyString: string;
  sha256Fingerprint: string;
  keyLabel: string;
}

async function computeRsaKeyInfoFromJwk(jwk: StoredRsaJwk): Promise<AdbRsaKeyInfo> {
  const structBytes = encodeAndroidPublicKeyStruct(jwk);
  const publicKeyString = `${bytesToBase64(structBytes)} powerstage@workstation`;
  let sha256Fingerprint = 'Unavailable';
  try {
    const digest = await crypto.subtle.digest('SHA-256', toCleanArrayBuffer(structBytes));
    const bytes = new Uint8Array(digest);
    sha256Fingerprint = Array.from(bytes.slice(0, 16))
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join(':');
  } catch {
    // WebCrypto digest unavailable
  }
  return {
    publicKeyString,
    sha256Fingerprint,
    keyLabel: 'powerstage@workstation',
  };
}

function computeAdbChecksum(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum = (sum + data[i]) >>> 0;
  }
  return sum;
}

function toCleanArrayBuffer(u8: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(u8.byteLength);
  new Uint8Array(buf).set(u8);
  return buf;
}

export class WebUsbAdbTransport {
  private device: any = null;
  private interfaceNumber = 0;
  private bulkIn = 0;
  private bulkOut = 0;
  private bulkOutPacketSize = 512;
  private nextLocalId = 1;
  private sessionInfo: LiveAdbSessionInfo | null = null;
  private shellQueue: Promise<unknown> = Promise.resolve();
  private rxBuffer: Uint8Array = new Uint8Array(0);
  private pendingAbortController: AbortController | null = null;
  private pendingRawDevice: any = null;
  private pendingClaimedIface: number | null = null;

  public getSessionInfo(): LiveAdbSessionInfo | null {
    return this.sessionInfo;
  }

  public async getRsaKeyInfo(): Promise<AdbRsaKeyInfo> {
    const jwk = await getOrCreateAdbRsaKey();
    return computeRsaKeyInfoFromJwk(jwk);
  }

  public async regenerateRsaKey(): Promise<AdbRsaKeyInfo> {
    try {
      localStorage.removeItem(STORAGE_KEY_JWK);
    } catch {
      // ignore storage errors
    }
    const jwk = await getOrCreateAdbRsaKey();
    return computeRsaKeyInfoFromJwk(jwk);
  }

  public async abortPendingConnect(): Promise<void> {
    if (this.pendingAbortController) {
      this.pendingAbortController.abort();
      this.pendingAbortController = null;
    }
    const dev = this.pendingRawDevice;
    const iface = this.pendingClaimedIface;
    this.pendingRawDevice = null;
    this.pendingClaimedIface = null;
    if (dev) {
      try {
        if (iface !== null) {
          await dev.releaseInterface(iface).catch(() => {});
        }
        if (dev.opened) {
          await dev.close().catch(() => {});
        }
      } catch {
        // ignore abort cleanup errors
      }
    }
    this.rxBuffer = new Uint8Array(0);
  }

  public isConnected(): boolean {
    return Boolean(this.device && this.device.opened && this.sessionInfo?.connected);
  }

  public async getPairedDevices(): Promise<any[]> {
    let usb: any = null;
    try {
      usb = typeof navigator !== 'undefined' ? (navigator as any).usb : null;
    } catch {
      return [];
    }
    if (!usb || typeof usb.getDevices !== 'function') return [];
    try {
      return (await usb.getDevices()) || [];
    } catch {
      return [];
    }
  }

  /**
   * Pairs or reuses an already-paired WebUSB Android device and performs the ADB CNXN + AUTH handshake.
   */
  public async connectAndAuthenticate(
    onStatus?: (message: string) => void,
    preferExistingDevice = false,
    targetUsbDevice?: any
  ): Promise<LiveAdbSessionInfo> {
    let usb: any = null;
    try {
      usb = typeof navigator !== 'undefined' ? (navigator as any).usb : null;
    } catch {
      usb = null;
    }
    if (!usb) {
      throw new Error('WebUSB is not supported in this browser. Open in Google Chrome or Microsoft Edge over HTTPS.');
    }

    // Abort any stalled handshake wait & release stale handle before starting a fresh handshake
    await this.abortPendingConnect();
    if (!this.isConnected() && this.device) {
      await this.disconnect();
    }
    this.rxBuffer = new Uint8Array(0);

    let rawDevice: any = targetUsbDevice || null;
    if (!rawDevice && preferExistingDevice) {
      const paired = await this.getPairedDevices();
      if (paired.length > 0) {
        rawDevice = paired[0];
      }
    }

    if (!rawDevice) {
      onStatus?.('Opening browser USB device selector...');
      const vendorFilters = ANDROID_VENDOR_IDS.map((v) => ({ vendorId: v.vendorId }));
      rawDevice = await requestUsbDeviceSafe(usb, {
        filters: [
          { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 },
          ...vendorFilters,
        ],
      });
    }

    notifyUsbPlatformDetected(rawDevice, 'webusb_adb_connect');

    const vidHex = typeof rawDevice?.vendorId === 'number' ? rawDevice.vendorId.toString(16).padStart(4, '0') : '0000';
    const pidHex = typeof rawDevice?.productId === 'number' ? rawDevice.productId.toString(16).padStart(4, '0') : '0000';
    const targetLabel = `${rawDevice?.productName || 'Android Handset'} (0x${vidHex}:0x${pidHex})`;

    // If user selected an Apple device in an Android ADB picker, fail immediately with a clear explanation
    if (rawDevice?.vendorId === 0x05ac) {
      const iosErr = new Error(
        `Selected ${targetLabel}, which is an Apple iOS/iPadOS device (not Android ADB). Use the iOS Staging Hub + Local Host Bridge (Linux usbmuxd holds the Apple USB interface).`
      );
      recordConnectionEvent({
        plane: 'ios_usbmux',
        action: 'WebUSB ADB Connect & Authenticate',
        outcome: 'blocked',
        target: targetLabel,
        errorName: 'WrongPlatformDevice',
        message: iosErr.message,
      });
      throw iosErr;
    }

    // If already cleanly connected to this exact physical device, reuse the live authenticated session
    if (
      this.isConnected() &&
      this.device &&
      this.device.vendorId === rawDevice.vendorId &&
      this.device.productId === rawDevice.productId &&
      (this.device.serialNumber || '') === (rawDevice.serialNumber || '') &&
      this.sessionInfo
    ) {
      onStatus?.(`Reusing active authenticated ADB session for ${targetLabel}.`);
      return this.sessionInfo;
    }

    // Release any prior session or stale open handle on this browser USBDevice object before claiming
    if (this.isConnected()) {
      await this.disconnect();
    } else if (rawDevice.opened) {
      await rawDevice.close().catch(() => {});
    }

    const abortController = new AbortController();
    this.pendingAbortController = abortController;
    this.pendingRawDevice = rawDevice;
    let claimedIface: number | null = null;

    try {
      onStatus?.(`Opening USB device: ${targetLabel}...`);
      if (!rawDevice.opened) {
        try {
          await withUsbTimeout(rawDevice.open(), 4500, 'USB open()');
        } catch (openErr: any) {
          const rawMsg = String(openErr?.message || openErr || '');
          if (
            openErr?.name === 'SecurityError' ||
            rawMsg.toLowerCase().includes('access denied') ||
            rawMsg.toLowerCase().includes('permission')
          ) {
            throw new Error(
              `Linux USB permissions or host daemon blocked Chromium from opening ${targetLabel} (${rawMsg || 'Access denied'}). ` +
              `Fix: (1) Run "adb kill-server" if host adb is running, (2) ensure udev rules & plugdev/dialout membership are applied, (3) confirm USB Debugging is ON, or (4) run the Local Companion Bridge (127.0.0.1:8765).`
            );
          }
          throw openErr;
        }
      }

      let match = findAdbInterfaceAcrossConfigs(rawDevice);
      if (!match && (!rawDevice.configuration || rawDevice.configuration.configurationValue === undefined)) {
        await withUsbTimeout(rawDevice.selectConfiguration(1), 3000, 'USB selectConfiguration(1)').catch(() => {});
        match = findAdbInterfaceAcrossConfigs(rawDevice);
      }

      if (!match) {
        const exposed = summarizeExposedUsbInterfaces(rawDevice);
        throw new Error(
          `${targetLabel} was selected, but it is NOT exposing an Android ADB interface (0xFF/0x42/0x01). ` +
          `Currently exposed USB mode: [${exposed}]. ` +
          `Fix: Enable Developer Options → USB Debugging on the phone and switch USB mode from Charging Only to File Transfer (MTP).`
        );
      }

      if (rawDevice.configuration?.configurationValue !== match.configurationValue) {
        onStatus?.(`Selecting USB Configuration ${match.configurationValue}...`);
        await withUsbTimeout(rawDevice.selectConfiguration(match.configurationValue), 3000, 'USB selectConfiguration()');
      }

      const matchedIface = match.interfaceNumber;
      const inEp = match.bulkIn;
      const outEp = match.bulkOut;

      onStatus?.(`Claiming ADB USB Interface #${matchedIface} (IN ep${inEp}, OUT ep${outEp})...`);
      try {
        await withUsbTimeout(rawDevice.claimInterface(matchedIface), 4000, 'USB claimInterface()');
      } catch (claimErr: any) {
        const rawMsg = String(claimErr?.message || claimErr || '');
        throw new Error(
          `Found ADB interface #${matchedIface} on ${targetLabel}, but another program on your computer locked it (${rawMsg || 'Unable to claim interface'}). ` +
          `Fix: Run "adb kill-server" in your PC terminal, close Android Studio / scrcpy / Samsung Smart Switch, or switch to the Local Host Bridge.`
        );
      }
      claimedIface = matchedIface;
      this.pendingClaimedIface = matchedIface;

      if (match.alternateSetting !== 0 && typeof rawDevice.selectAlternateInterface === 'function') {
        await withUsbTimeout(
          rawDevice.selectAlternateInterface(matchedIface, match.alternateSetting),
          2500,
          'USB selectAlternateInterface()'
        ).catch(() => {});
      }

      // Clear any leftover endpoint stalls before sending CNXN
      await withUsbTimeout(rawDevice.clearHalt('in', inEp), 1000, 'clearHalt(in)').catch(() => {});
      await withUsbTimeout(rawDevice.clearHalt('out', outEp), 1000, 'clearHalt(out)').catch(() => {});

      this.device = rawDevice;
      this.interfaceNumber = matchedIface;
      this.bulkIn = inEp;
      this.bulkOut = outEp;
      this.bulkOutPacketSize = match.bulkOutPacketSize;

      // Perform ADB CNXN + RSA-2048 AUTH handshake
      const jwk = await getOrCreateAdbRsaKey();
      const hostBanner = new TextEncoder().encode('host::features=shell_v2,cmd,stat_v2\0');
      onStatus?.('Sending ADB CNXN packet...');
      await this.sendPacket(CMD_CNXN, ADB_VERSION, ADB_MAXDATA, hostBanner);

      let sentSignatureOnce = false;
      let pubKeySendCount = 0;
      let ignoredStalePackets = 0;

      while (true) {
        if (abortController.signal.aborted) {
          throw new DOMException('USB RSA wait cancelled by user', 'AbortError');
        }
        // Use 10s timeout before RSA pubkey, 35s while user taps "Allow" on phone dialog
        const timeoutMs = pubKeySendCount > 0 ? 35000 : 10000;
        let pkt: AdbPacket;
        try {
          pkt = await this.readPacket(timeoutMs, abortController.signal);
        } catch (readErr: any) {
          if (readErr?.message?.includes('timed out') && pubKeySendCount > 0) {
            throw new Error(
              'Timed out waiting for RSA confirmation on the phone screen. Unlock the phone, tap "Allow USB debugging", and click Connect again.'
            );
          }
          throw readErr;
        }

        if (pkt.command === CMD_CNXN) {
          const bannerText = new TextDecoder().decode(pkt.data);
          this.sessionInfo = {
            connected: true,
            banner: bannerText,
            productName: rawDevice.productName || 'Android Device',
            manufacturerName: rawDevice.manufacturerName || 'Android OEM',
            serialNumber: rawDevice.serialNumber || `USB-${vidHex}`,
            vendorId: rawDevice.vendorId ?? 0,
            productId: rawDevice.productId ?? 0,
          };
          this.pendingAbortController = null;
          this.pendingRawDevice = null;
          this.pendingClaimedIface = null;
          recordConnectionEvent({
            plane: 'adb',
            action: 'WebUSB ADB Authenticate',
            outcome: 'success',
            target: targetLabel,
            message: `Authenticated WebUSB ADB (${bannerText.replace(/\0/g, '').trim()})`,
          });
          onStatus?.(`ADB Handshake Authenticated: ${bannerText}`);
          return this.sessionInfo;
        }

        if (pkt.command === CMD_AUTH && pkt.arg0 === AUTH_TYPE_TOKEN) {
          if (!sentSignatureOnce) {
            sentSignatureOnce = true;
            onStatus?.('Signing 20-byte ADB challenge token with cached RSA-2048 key...');
            const sig = signAdbToken20(pkt.data, jwk);
            await this.sendPacket(CMD_AUTH, AUTH_TYPE_SIGNATURE, 0, sig);
          } else {
            pubKeySendCount += 1;
            if (pubKeySendCount > 2) {
              throw new Error(
                'Phone rejected or ignored the WebADB RSA key. Tap "Revoke USB debugging authorizations" in Developer Options, then reconnect.'
              );
            }
            onStatus?.(
              'Action Required on Phone Screen: Unlock phone and tap "Allow" on the USB Debugging RSA dialog...'
            );
            const pubKeyPayload = encodeAndroidPublicKeyPayload(jwk);
            await this.sendPacket(CMD_AUTH, AUTH_TYPE_RSAPUBLICKEY, 0, pubKeyPayload);
          }
        } else if (
          pkt.command === CMD_OKAY ||
          pkt.command === CMD_CLSE ||
          pkt.command === CMD_WRTE ||
          pkt.command === CMD_OPEN
        ) {
          // Drain stale packets left in adbd's USB buffer from a previous unclosed connection
          ignoredStalePackets += 1;
          if (ignoredStalePackets <= 16) {
            if (ignoredStalePackets === 1) {
              onStatus?.('Flushing stale ADB session frames and re-sending CNXN...');
              await this.sendPacket(CMD_CNXN, ADB_VERSION, ADB_MAXDATA, hostBanner);
            }
            continue;
          }
          throw new Error(
            'Phone adbd kept returning stale stream packets. Unplug and replug the USB cable, or toggle USB Debugging OFF/ON.'
          );
        } else {
          throw new Error(`Unexpected ADB packet command: 0x${pkt.command.toString(16)}`);
        }
      }
    } catch (err: any) {
      this.pendingAbortController = null;
      this.pendingRawDevice = null;
      this.pendingClaimedIface = null;
      this.device = null;
      this.sessionInfo = null;
      this.rxBuffer = new Uint8Array(0);
      if (claimedIface !== null) {
        await rawDevice.releaseInterface(claimedIface).catch(() => {});
      }
      if (rawDevice.opened) {
        await rawDevice.close().catch(() => {});
      }
      recordConnectionEvent({
        plane: 'adb',
        action: 'WebUSB ADB Connect & Authenticate',
        target: targetLabel,
        errorName: err?.name || 'WebUsbError',
        message: err?.message || String(err || 'WebUSB ADB connection failed'),
      });
      throw err;
    }
  }

  /**
   * Executes a real shell command over the open WebUSB ADB transport, streaming decoded chunks as they arrive.
   * Calls are serialized through an internal FIFO queue so concurrent shell callers never interleave USB bulk packets.
   */
  public shellStream(
    command: string,
    onChunk?: (chunkText: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    const run = async (): Promise<string> => {
      if (signal?.aborted) {
        throw new DOMException('Stream aborted by user', 'AbortError');
      }
      if (!this.isConnected()) {
        const fallbackDelegate = getUniversalAdbShellDelegate();
        if (this === sharedWebUsbAdb && fallbackDelegate) {
          const fallbackOut = await fallbackDelegate(command);
          if (fallbackOut && onChunk) {
            onChunk(fallbackOut);
          }
          return fallbackOut;
        }
        throw new Error('ADB USB session is not active.');
      }

      const localId = this.nextLocalId++;
      const openPayload = new TextEncoder().encode(`shell:${command}\0`);
      await this.sendPacket(CMD_OPEN, localId, 0, openPayload);

      let remoteId = 0;
      const chunks: Uint8Array[] = [];
      const streamDecoder = new TextDecoder();

      while (true) {
        if (signal?.aborted) {
          await this.sendPacket(CMD_CLSE, localId, remoteId, new Uint8Array(0)).catch(() => {});
          throw new DOMException('Stream aborted by user', 'AbortError');
        }
        const pkt = await this.readPacket();
        if (pkt.command === CMD_OKAY && pkt.arg1 === localId) {
          remoteId = pkt.arg0;
        } else if (pkt.command === CMD_WRTE && pkt.arg1 === localId) {
          remoteId = pkt.arg0;
          if (pkt.data.byteLength > 0) {
            chunks.push(pkt.data);
            if (onChunk) {
              const textChunk = streamDecoder.decode(pkt.data, { stream: true });
              if (textChunk) onChunk(textChunk);
            }
          }
          await this.sendPacket(CMD_OKAY, localId, remoteId, new Uint8Array(0));
        } else if (pkt.command === CMD_CLSE && pkt.arg1 === localId) {
          await this.sendPacket(CMD_CLSE, localId, remoteId || pkt.arg0, new Uint8Array(0));
          break;
        }
      }

      const tail = streamDecoder.decode();
      if (tail && onChunk) onChunk(tail);

      const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
      const merged = new Uint8Array(totalLen);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      return new TextDecoder().decode(merged).trim();
    };

    const next = this.shellQueue.then(run, run);
    this.shellQueue = next.catch(() => {});
    return next;
  }

  /**
   * Executes a real shell command over the open WebUSB ADB transport and returns stdout
   * (automatically bridging to any live transport when registered).
   */
  public shell(command: string): Promise<string> {
    return this.shellStream(command);
  }

  /**
   * Executes a raw binary ADB service command (e.g. `exec:screencap -p`) without PTY CR/LF translation.
   */
  public execBytes(serviceAndCommand: string, signal?: AbortSignal): Promise<Uint8Array> {
    const run = async (): Promise<Uint8Array> => {
      if (signal?.aborted) {
        throw new DOMException('Stream aborted by user', 'AbortError');
      }
      if (!this.isConnected()) {
        throw new Error('ADB USB session is not active.');
      }

      const localId = this.nextLocalId++;
      const service = serviceAndCommand.includes(':') ? serviceAndCommand : `exec:${serviceAndCommand}`;
      const openPayload = new TextEncoder().encode(`${service}\0`);
      await this.sendPacket(CMD_OPEN, localId, 0, openPayload);

      let remoteId = 0;
      const chunks: Uint8Array[] = [];

      while (true) {
        if (signal?.aborted) {
          await this.sendPacket(CMD_CLSE, localId, remoteId, new Uint8Array(0)).catch(() => {});
          throw new DOMException('Stream aborted by user', 'AbortError');
        }
        const pkt = await this.readPacket();
        if (pkt.command === CMD_OKAY && pkt.arg1 === localId) {
          remoteId = pkt.arg0;
        } else if (pkt.command === CMD_WRTE && pkt.arg1 === localId) {
          remoteId = pkt.arg0;
          if (pkt.data.byteLength > 0) {
            chunks.push(pkt.data);
          }
          await this.sendPacket(CMD_OKAY, localId, remoteId, new Uint8Array(0));
        } else if (pkt.command === CMD_CLSE && pkt.arg1 === localId) {
          await this.sendPacket(CMD_CLSE, localId, remoteId || pkt.arg0, new Uint8Array(0));
          break;
        }
      }

      const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
      const merged = new Uint8Array(totalLen);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      return merged;
    };

    const next = this.shellQueue.then(run, run);
    this.shellQueue = next.catch(() => {});
    return next;
  }

  private async withSyncStream<T>(
    fn: (
      sendSyncData: (chunk: Uint8Array) => Promise<void>,
      reader: SyncStreamReader
    ) => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    const run = async (): Promise<T> => {
      if (signal?.aborted) {
        throw new DOMException('Transfer aborted by user', 'AbortError');
      }
      if (!this.isConnected()) {
        throw new Error('ADB USB session is not active.');
      }

      const localId = this.nextLocalId++;
      await this.sendPacket(CMD_OPEN, localId, 0, new TextEncoder().encode('sync:\0'));

      let remoteId = 0;
      let streamClosed = false;

      // Wait for initial OKAY from adbd sync daemon
      while (remoteId === 0) {
        if (signal?.aborted) {
          throw new DOMException('Transfer aborted by user', 'AbortError');
        }
        const pkt = await this.readPacket(10000, signal);
        if (pkt.command === CMD_OKAY && pkt.arg1 === localId) {
          remoteId = pkt.arg0;
        } else if (pkt.command === CMD_CLSE && pkt.arg1 === localId) {
          streamClosed = true;
          throw new Error('Device closed ADB sync service.');
        }
      }

      const sendSyncData = async (chunk: Uint8Array) => {
        if (signal?.aborted) {
          throw new DOMException('Transfer aborted by user', 'AbortError');
        }
        await this.sendPacket(CMD_WRTE, localId, remoteId, chunk);
        // Wait for adbd OKAY acknowledgement before next WRTE per ADB stream flow control
        while (true) {
          const pkt = await this.readPacket(15000, signal);
          if (pkt.command === CMD_OKAY && pkt.arg1 === localId) {
            break;
          }
          if (pkt.command === CMD_CLSE && pkt.arg1 === localId) {
            streamClosed = true;
            throw new Error('Device closed ADB sync stream unexpectedly.');
          }
        }
      };

      const readMore = async (): Promise<Uint8Array | null> => {
        if (streamClosed) return null;
        while (true) {
          if (signal?.aborted) {
            throw new DOMException('Transfer aborted by user', 'AbortError');
          }
          const pkt = await this.readPacket(20000, signal);
          if (pkt.command === CMD_WRTE && pkt.arg1 === localId) {
            remoteId = pkt.arg0;
            await this.sendPacket(CMD_OKAY, localId, remoteId, new Uint8Array(0));
            if (pkt.data.byteLength > 0) {
              return pkt.data;
            }
          } else if (pkt.command === CMD_CLSE && pkt.arg1 === localId) {
            streamClosed = true;
            await this.sendPacket(CMD_CLSE, localId, remoteId, new Uint8Array(0)).catch(() => {});
            return null;
          }
        }
      };

      const reader = new SyncStreamReader(readMore);
      try {
        return await fn(sendSyncData, reader);
      } finally {
        if (!streamClosed) {
          await this.sendPacket(CMD_CLSE, localId, remoteId, new Uint8Array(0)).catch(() => {});
        }
      }
    };

    const next = this.shellQueue.then(run, run);
    this.shellQueue = next.catch(() => {});
    return next;
  }

  /**
   * Lists a directory directly over WebUSB ADB binary `sync:` service (zero Host Bridge needed).
   */
  public syncList(remotePath: string, signal?: AbortSignal): Promise<AdbSyncEntry[]> {
    return this.withSyncStream(async (sendSyncData, reader) => {
      await sendSyncData(encodeSyncPathCommand('LIST', remotePath));
      return reader.readListEntries();
    }, signal);
  }

  /**
   * Pulls a file directly into browser memory over WebUSB ADB binary `sync:` service.
   */
  public syncPull(
    remotePath: string,
    onProgress?: (bytesReceived: number) => void,
    signal?: AbortSignal
  ): Promise<Uint8Array> {
    return this.withSyncStream(async (sendSyncData, reader) => {
      await sendSyncData(encodeSyncPathCommand('RECV', remotePath));
      return reader.readRecvBytes(onProgress);
    }, signal);
  }

  /**
   * Pushes binary bytes straight from browser memory to Android storage over WebUSB ADB `sync:`.
   */
  public syncPush(
    remotePath: string,
    fileBytes: Uint8Array,
    onProgress?: (bytesSent: number, totalBytes: number) => void,
    signal?: AbortSignal
  ): Promise<void> {
    return this.withSyncStream(async (sendSyncData, reader) => {
      const packets = encodeSyncSendPackets(remotePath, fileBytes);
      let sent = 0;
      for (let i = 0; i < packets.length; i++) {
        await sendSyncData(packets[i]);
        // DATA packets start with 'DATA' tag and 8-byte header
        if (i > 0 && i < packets.length - 1) {
          sent += Math.max(0, packets[i].byteLength - 8);
          onProgress?.(sent, fileBytes.byteLength);
        }
      }
      await reader.readSendStatus();
      onProgress?.(fileBytes.byteLength, fileBytes.byteLength);
    }, signal);
  }

  /**
   * Releases the claimed WebUSB ADB interface and closes the device handle cleanly.
   */
  public async disconnect(): Promise<void> {
    const dev = this.device;
    const iface = this.interfaceNumber;
    this.device = null;
    this.sessionInfo = null;
    this.rxBuffer = new Uint8Array(0);
    if (!dev) return;
    try {
      if (dev.opened) {
        await dev.releaseInterface(iface).catch(() => {});
        await dev.close().catch(() => {});
      }
    } catch {
      // Ignore disconnect errors if USB cable was physically pulled
    }
  }

  /**
   * Runs a single-shell POSIX provisioning sequence compatible with Android Go Edition,
   * Motorola MyUX / Moto E13, Samsung One UI, Pixel, and standard AOSP builds.
   */
  public async runProvisioningCompletionSequence(setupPackages: string[]): Promise<{
    durationMs: number;
    stdout: string;
    executedScript: string;
  }> {
    const uniquePkgs = Array.from(
      new Set([
        ...setupPackages,
        'com.google.android.setupwizard',
        'com.sec.android.app.SecSetupWizard',
        'com.motorola.setup',
        'com.motorola.setupwizard',
        'com.android.provision',
      ].filter(Boolean))
    );

    const disableLines = uniquePkgs.map(
      (pkg) =>
        `(pm disable-user --user 0 ${pkg} 2>/dev/null || appops set ${pkg} SYSTEM_ALERT_WINDOW deny 2>/dev/null || true) ; (am force-stop ${pkg} 2>/dev/null || true)`
    );

    const posixScript = [
      'settings put global device_provisioned 1',
      'settings put secure user_setup_complete 1',
      'settings put global setup_wizard_has_run 1 2>/dev/null || true',
      'settings put secure tv_user_setup_complete 1 2>/dev/null || true',
      ...disableLines,
      'am start -n com.google.android.setupwizard/.SetupWizardExitActivity 2>/dev/null || true',
      'am start -W --user 0 -a android.intent.action.MAIN -c android.intent.category.HOME 2>/dev/null || am start -a android.intent.action.MAIN -c android.intent.category.HOME',
      'wm dismiss-keyguard 2>/dev/null || true',
      'input keyevent KEYCODE_HOME 2>/dev/null || true',
      'echo "PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete) PROVISION_OK"',
    ].join(' ; ');

    const t0 = performance.now();
    const stdout = await this.shell(posixScript);
    const durationMs = performance.now() - t0;

    return {
      durationMs,
      stdout,
      executedScript: posixScript,
    };
  }

  /**
   * Executes strictly read-only forensic acquisitions over the open USB ADB bulk transport
   * (zero helper APKs pushed to /data/local/tmp), logging verbatim wire commands for Rule 702.
   */
  public async runReadOnlyForensicPull(
    mode: 'logical' | 'advanced_logical' | 'physical_bootrom',
    onStep?: (step: { index: number; total: number; partitionPath: string; label: string; command: string; bytesPulled: number }) => void
  ): Promise<{
    deviceModel: string;
    manufacturer: string;
    serialNumber: string;
    androidRelease: string;
    buildFingerprint: string;
    wireCommands: string[];
    partitions: Array<{ partitionPath: string; label: string; command: string; rawBytes: Uint8Array }>;
  }> {
    if (!this.isConnected() && !(this === sharedWebUsbAdb && getUniversalAdbShellDelegate())) {
      throw new Error('No active USB ADB session or live bridge transport. Connect a handset or local bridge first.');
    }

    const enc = new TextEncoder();
    const deviceModel = (await this.shell('getprop ro.product.model')).trim() || this.sessionInfo?.productName || 'Android Handset';
    const manufacturer = (await this.shell('getprop ro.product.manufacturer')).trim() || this.sessionInfo?.manufacturerName || 'OEM';
    const serialNumber = (await this.shell('getprop ro.serialno')).trim() || this.sessionInfo?.serialNumber || 'USB-SERIAL';
    const androidRelease = (await this.shell('getprop ro.build.version.release')).trim() || '13';
    const buildFingerprint = (await this.shell('getprop ro.build.fingerprint')).trim() || 'UNKNOWN_BUILD';

    const tasks: Array<{ partitionPath: string; label: string; command: string }> = [
      {
        partitionPath: '/system/build.prop & getprop',
        label: 'Hardware Identity, AVB & Verified Boot Props',
        command: 'getprop ; uname -a'
      },
      {
        partitionPath: '/data/system/packages.list',
        label: 'Installed Packages & APK Source Paths',
        command: 'pm list packages -f -u'
      },
      {
        partitionPath: '/data/system/users/0/settings_secure.xml',
        label: 'Global, Secure & System Settings Providers',
        command: 'settings list global ; echo "===SECURE===" ; settings list secure'
      },
      {
        partitionPath: '/data/user_de/0/telephony/content_queries',
        label: 'Read-Only Content Providers (SMS / Calls / Contacts)',
        command: 'content query --uri content://sms 2>&1 ; echo "===CALLS===" ; content query --uri content://call_log/calls 2>&1 ; echo "===CONTACTS===" ; content query --uri content://contacts/phones 2>&1'
      },
      {
        partitionPath: '/data/system/usagestats & batterystats',
        label: 'Battery, Network & App Usage Telemetry',
        command: mode === 'logical'
          ? 'dumpsys battery ; dumpsys netstats | head -n 120'
          : 'dumpsys battery ; dumpsys netstats | head -n 160 ; dumpsys usagestats | head -n 160'
      },
      {
        partitionPath: '/data/misc/wifi & accounts',
        label: 'Configured Wi-Fi SSIDs, Accounts & Device Policy',
        command: 'dumpsys wifi | head -n 120 ; echo "===ACCOUNTS===" ; dumpsys account ; echo "===DPM===" ; dumpsys device_policy'
      }
    ];

    const partitions: Array<{ partitionPath: string; label: string; command: string; rawBytes: Uint8Array }> = [];
    const wireCommands: string[] = [];

    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      wireCommands.push(`adb shell ${t.command}`);
      const stdout = await this.shell(t.command);
      const rawBytes = enc.encode(stdout || `[EMPTY_STDOUT for ${t.command}]`);
      partitions.push({
        partitionPath: t.partitionPath,
        label: t.label,
        command: t.command,
        rawBytes
      });
      onStep?.({
        index: i + 1,
        total: tasks.length,
        partitionPath: t.partitionPath,
        label: t.label,
        command: t.command,
        bytesPulled: rawBytes.byteLength
      });
    }

    return {
      deviceModel,
      manufacturer,
      serialNumber,
      androidRelease,
      buildFingerprint,
      wireCommands,
      partitions
    };
  }

  private async transferOutSafe(buf: ArrayBuffer, label: string): Promise<void> {
    const res = await withUsbTimeout<any>(
      this.device.transferOut(this.bulkOut, buf),
      5000,
      label
    );
    if (res?.status === 'stall') {
      await this.device.clearHalt('out', this.bulkOut).catch(() => {});
      const retryRes = await withUsbTimeout<any>(
        this.device.transferOut(this.bulkOut, buf),
        5000,
        `${label} (retry)`
      );
      if (retryRes?.status && retryRes.status !== 'ok') {
        throw new Error(`USB bulk OUT failed with status "${retryRes.status}" during ${label}`);
      }
    }
  }

  private async sendPacket(command: number, arg0: number, arg1: number, data: Uint8Array): Promise<void> {
    const header = new Uint8Array(24);
    const view = new DataView(header.buffer);
    view.setUint32(0, command >>> 0, true);
    view.setUint32(4, arg0 >>> 0, true);
    view.setUint32(8, arg1 >>> 0, true);
    view.setUint32(12, data.byteLength >>> 0, true);
    view.setUint32(16, computeAdbChecksum(data), true);
    view.setUint32(20, (command ^ 0xffffffff) >>> 0, true);

    await this.transferOutSafe(toCleanArrayBuffer(header), 'ADB header transferOut');
    if (data.byteLength > 0) {
      await this.transferOutSafe(toCleanArrayBuffer(data), 'ADB payload transferOut');
      // AOSP adbd USB transport requires a Zero-Length Packet when payload size is an exact multiple of endpoint packetSize
      if (this.bulkOutPacketSize > 0 && data.byteLength % this.bulkOutPacketSize === 0) {
        await this.transferOutSafe(new ArrayBuffer(0), 'ADB ZLP transferOut');
      }
    }
  }

  private async readExactBytes(
    length: number,
    timeoutMs?: number,
    signal?: AbortSignal
  ): Promise<Uint8Array> {
    while (this.rxBuffer.byteLength < length) {
      if (signal?.aborted) {
        throw new DOMException('USB read cancelled', 'AbortError');
      }
      if (!this.device || !this.device.opened) {
        throw new Error('USB ADB device disconnected during packet read.');
      }

      const transferPromise = this.device.transferIn(this.bulkIn, Math.max(4096, length - this.rxBuffer.byteLength));
      const res: any =
        timeoutMs && timeoutMs > 0
          ? await new Promise((resolve, reject) => {
              const timer = setTimeout(
                () => reject(new Error(`USB ADB transfer timed out after ${timeoutMs}ms`)),
                timeoutMs
              );
              const onAbort = () => {
                clearTimeout(timer);
                reject(new DOMException('USB read cancelled', 'AbortError'));
              };
              signal?.addEventListener('abort', onAbort, { once: true });
              Promise.resolve(transferPromise)
                .then((val) => {
                  clearTimeout(timer);
                  signal?.removeEventListener('abort', onAbort);
                  resolve(val);
                })
                .catch((err) => {
                  clearTimeout(timer);
                  signal?.removeEventListener('abort', onAbort);
                  reject(err);
                });
            })
          : await transferPromise;

      if (res?.status === 'stall') {
        await this.device.clearHalt('in', this.bulkIn).catch(() => {});
        continue;
      }
      if (res?.data && res.data.byteLength > 0) {
        const chunk = new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength);
        const combined = new Uint8Array(this.rxBuffer.byteLength + chunk.byteLength);
        combined.set(this.rxBuffer, 0);
        combined.set(chunk, this.rxBuffer.byteLength);
        this.rxBuffer = combined;
      }
    }

    const out = this.rxBuffer.slice(0, length);
    this.rxBuffer = this.rxBuffer.slice(length);
    return out;
  }

  private async readPacket(timeoutMs?: number, signal?: AbortSignal): Promise<AdbPacket> {
    const headerBytes = await this.readExactBytes(24, timeoutMs, signal);
    const hView = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
    const command = hView.getUint32(0, true);
    const arg0 = hView.getUint32(4, true);
    const arg1 = hView.getUint32(8, true);
    const dataLen = hView.getUint32(12, true);

    const payload = dataLen > 0 ? await this.readExactBytes(dataLen, timeoutMs, signal) : new Uint8Array(0);
    return { command, arg0, arg1, data: payload };
  }
}

export const sharedWebUsbAdb = new WebUsbAdbTransport();
