/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Extended Samsung Protocols Engine
 * Covers:
 *  1. Samsung Accessory Protocol (SAP) — companion frame builder/parser, accessoryservices.xml, ADB probe
 *  2. Multiple Display Controller (MDC) — binary 0xAA framing, modulo-256 checksum, WebSerial RS-232C & Linux TCP:1515
 *  3. GlobalPlatform Secure Channel (SCP03 AES-CMAC KDF & SCP11 ECDH P-256) — WebCrypto + ISO 7816-4 APDU + WebUSB CCID + OMAPI ADB
 *  4. ACME Protocol (RFC 8555) — WebCrypto ES256 JWS signer, live directory metadata & Knox UCM/Keystore ADB probe
 *  5. Samsung IR32 Protocol — 38 kHz pulse-distance encoder, Pronto Hex, Flipper Zero .ir, Linux ir-ctl & ADB ConsumerIR probe
 *  6. Smart Home & IoT — Matter QR (MT:) Base-38 decoder, Zigbee ZNP/EZSP & Z-Wave SerialAPI WebSerial probes, SmartThings ADB
 */

import { executeLiveAdbShell } from './hardwareAdbBridge';
import { getSafeNavigatorSerial, getSafeNavigatorUsb } from './universalUsbConnector';
import { requestSerialPortSafe, requestUsbDeviceSafe } from './hardwarePolicyGuard';
import { toHexString } from './webUsbBareMetalTransports';

/* =========================================================================
   1. SAMSUNG ACCESSORY PROTOCOL (SAP)
   ========================================================================= */

export interface SapFrameSummary {
  version: number;
  channelId: number;
  isControl: boolean;
  payloadLength: number;
  payloadText: string;
  rawHex: string;
}

export function buildSapSessionFrame(channelId: number, payloadText: string, isControl = false): Uint8Array {
  const payload = new TextEncoder().encode(payloadText);
  // Compact SAP transport framing: [1B version|flags] [2B BE channelId] [2B BE payloadLen] [payload...]
  const frame = new Uint8Array(5 + payload.length);
  const dv = new DataView(frame.buffer);
  frame[0] = isControl ? 0x11 : 0x10; // v1 + control/data flag
  dv.setUint16(1, channelId & 0xffff, false);
  dv.setUint16(3, payload.length & 0xffff, false);
  frame.set(payload, 5);
  return frame;
}

export function decodeSapSessionFrame(bytes: Uint8Array): SapFrameSummary | null {
  if (bytes.length < 5) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = bytes[0];
  const channelId = dv.getUint16(1, false);
  const payloadLength = dv.getUint16(3, false);
  const slice = bytes.slice(5, 5 + payloadLength);
  return {
    version: (header >> 4) & 0x0f,
    channelId,
    isControl: (header & 0x01) === 1,
    payloadLength,
    payloadText: new TextDecoder().decode(slice),
    rawHex: toHexString(bytes, 48),
  };
}

export function buildSapAccessoryServicesXml(serviceName: string, channelId: number): string {
  const safeName = serviceName.trim() || 'PowerStageCompanionService';
  return `<resources>
  <application name="PowerStageCompanion">
    <serviceProfile
      id="/system/${safeName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}"
      name="${safeName}"
      role="provider"
      version="2.0"
      serviceLimit="ANY"
      serviceTimeout="10">
      <supportedTransports>
        <transport type="TRANSPORT_BT" />
        <transport type="TRANSPORT_BLE" />
        <transport type="TRANSPORT_WIFI" />
      </supportedTransports>
      <serviceChannel
        id="${channelId}"
        dataRate="high"
        priority="high"
        reliability="enable" />
    </serviceProfile>
  </application>
</resources>`;
}

export async function probeSamsungSapViaAdb(): Promise<{ ok: boolean; output: string }> {
  const cmd = [
    'pm list packages | grep -iE "samsung.accessory|watchmanager|gearoplugin|wearable"',
    'dumpsys activity service com.samsung.accessory 2>/dev/null | head -n 30',
  ].join(' ; ');
  const res = await executeLiveAdbShell(cmd);
  return {
    ok: res.ok,
    output: res.stdout || res.stderr || res.error || 'No ADB response',
  };
}

/* =========================================================================
   2. SAMSUNG MULTIPLE DISPLAY CONTROLLER (MDC — RS-232C & TCP 1515)
   ========================================================================= */

export interface MdcCommandSpec {
  id: string;
  cmdByte: number;
  label: string;
  defaultDataHex: string;
  description: string;
}

export const MDC_COMMAND_CATALOG: MdcCommandSpec[] = [
  { id: 'status', cmdByte: 0x00, label: 'Get Display Status', defaultDataHex: '', description: 'Reads power, volume, mute, input source, and aspect mode.' },
  { id: 'power_on', cmdByte: 0x11, label: 'Power ON', defaultDataHex: '01', description: 'Powers on Samsung commercial display / video wall.' },
  { id: 'power_off', cmdByte: 0x11, label: 'Power OFF (Standby)', defaultDataHex: '00', description: 'Places display into standby mode.' },
  { id: 'volume_25', cmdByte: 0x12, label: 'Set Volume (25)', defaultDataHex: '19', description: 'Sets speaker level (0x00–0x64).' },
  { id: 'mute_toggle', cmdByte: 0x13, label: 'Audio Mute ON', defaultDataHex: '01', description: 'Mutes audio output (01=ON, 00=OFF).' },
  { id: 'input_hdmi1', cmdByte: 0x14, label: 'Input Source: HDMI 1', defaultDataHex: '21', description: 'Switches active video input (0x21=HDMI1, 0x23=HDMI2, 0x25=DP).' },
  { id: 'input_dp', cmdByte: 0x14, label: 'Input Source: DisplayPort', defaultDataHex: '25', description: 'Switches active input to DisplayPort (0x25).' },
  { id: 'serial_num', cmdByte: 0x0b, label: 'Read Serial Number', defaultDataHex: '', description: 'Queries signage hardware serial number.' },
  { id: 'sw_version', cmdByte: 0x0e, label: 'Read Firmware Version', defaultDataHex: '', description: 'Queries SoC / Tizen Signage firmware revision.' },
  { id: 'videowall_on', cmdByte: 0x84, label: 'Video Wall Mode ON', defaultDataHex: '01', description: 'Enables multi-panel video wall matrix mode.' },
  { id: 'panel_off', cmdByte: 0xf9, label: 'Panel Backlight Mute', defaultDataHex: '01', description: 'Blanks display panel while keeping MDC controller alive.' },
];

export function parseHexInputToBytes(hexStr: string): Uint8Array {
  const cleaned = hexStr.replace(/[^0-9a-fA-F]/g, '');
  if (!cleaned) return new Uint8Array(0);
  const out = new Uint8Array(Math.floor(cleaned.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16) & 0xff;
  }
  return out;
}

/**
 * Encodes a Samsung MDC binary packet:
 * [0xAA] [cmd] [displayId] [dataLen] [data...] [checksum = sum(cmd..data) & 0xFF]
 */
export function encodeMdcPacket(cmdByte: number, displayId: number, data: Uint8Array): {
  bytes: Uint8Array;
  hex: string;
  checksumHex: string;
} {
  const pkt = new Uint8Array(5 + data.length);
  pkt[0] = 0xaa;
  pkt[1] = cmdByte & 0xff;
  pkt[2] = displayId & 0xff;
  pkt[3] = data.length & 0xff;
  pkt.set(data, 4);

  let sum = 0;
  for (let i = 1; i < 4 + data.length; i++) {
    sum = (sum + pkt[i]) & 0xff;
  }
  pkt[4 + data.length] = sum;

  return {
    bytes: pkt,
    hex: toHexString(pkt, 64),
    checksumHex: `0x${sum.toString(16).padStart(2, '0').toUpperCase()}`,
  };
}

export interface DecodedMdcResponse {
  valid: boolean;
  displayId?: number;
  ackNak?: 'A' | 'N' | string;
  rCmdHex?: string;
  payloadHex?: string;
  payloadAscii?: string;
  note: string;
}

export function decodeMdcResponse(bytes: Uint8Array): DecodedMdcResponse {
  if (bytes.length < 7 || bytes[0] !== 0xaa) {
    return {
      valid: false,
      note: bytes.length === 0 ? 'No reply bytes received.' : `Non-MDC header (${toHexString(bytes, 16)}).`,
    };
  }
  const displayId = bytes[2];
  const dataLen = bytes[3];
  const expectedTotal = 5 + dataLen;
  if (bytes.length < expectedTotal) {
    return { valid: false, note: `Truncated MDC frame (${bytes.length}/${expectedTotal} bytes).` };
  }
  let sum = 0;
  for (let i = 1; i < 4 + dataLen; i++) sum = (sum + bytes[i]) & 0xff;
  const rxChecksum = bytes[4 + dataLen];
  const ackChar = String.fromCharCode(bytes[4]);
  const rCmd = bytes[5];
  const payload = bytes.slice(6, 4 + dataLen);
  const ascii = Array.from(payload)
    .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
    .join('');

  return {
    valid: sum === rxChecksum,
    displayId,
    ackNak: ackChar,
    rCmdHex: `0x${rCmd.toString(16).padStart(2, '0').toUpperCase()}`,
    payloadHex: toHexString(payload, 32),
    payloadAscii: ascii,
    note:
      sum === rxChecksum
        ? `MDC ${ackChar === 'A' ? 'ACK' : ackChar === 'N' ? 'NAK' : ackChar} for ID ${displayId} (rCMD 0x${rCmd.toString(16).toUpperCase()})`
        : `Checksum mismatch (expected 0x${sum.toString(16).toUpperCase()}, got 0x${rxChecksum.toString(16).toUpperCase()})`,
  };
}

export function formatMdcLinuxCommands(ipAddress: string, bytes: Uint8Array): string {
  const escaped = Array.from(bytes)
    .map((b) => `\\x${b.toString(16).padStart(2, '0')}`)
    .join('');
  const targetIp = ipAddress.trim() || '192.168.1.50';
  return `#!/usr/bin/env bash
# Samsung MDC over Ethernet (TCP 1515) on Linux
printf '${escaped}' | nc -w 2 ${targetIp} 1515 | xxd

# Or over RS-232C Serial (/dev/ttyUSB0 at 9600 8N1)
# stty -F /dev/ttyUSB0 9600 cs8 -cstopb -parenb raw -echo
# printf '${escaped}' > /dev/ttyUSB0 && timeout 1 cat /dev/ttyUSB0 | xxd`;
}

export async function sendMdcOverWebSerial(packet: Uint8Array, baudRate = 9600): Promise<{
  ok: boolean;
  rxHex?: string;
  decoded?: DecodedMdcResponse;
  error?: string;
}> {
  const serial = getSafeNavigatorSerial();
  if (!serial) {
    return { ok: false, error: 'WebSerial API is unavailable in this browser.' };
  }

  let port: any = null;
  try {
    port = await requestSerialPortSafe(serial);
    await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none' });
    const writer = port.writable.getWriter();
    const reader = port.readable.getReader();
    await writer.write(packet);

    const chunks: number[] = [];
    const deadline = Date.now() + 900;
    while (Date.now() < deadline) {
      const res = await Promise.race([
        reader.read(),
        new Promise<{ value?: Uint8Array; done: boolean }>((resolve) =>
          setTimeout(() => resolve({ done: true }), Math.max(40, deadline - Date.now()))
        ),
      ]);
      if (res.value && res.value.length > 0) {
        res.value.forEach((b: number) => chunks.push(b));
        if (chunks.length >= 7) break;
      } else {
        break;
      }
    }

    try {
      reader.releaseLock();
      writer.releaseLock();
      await port.close();
    } catch {
      // ignore
    }

    const rxBytes = new Uint8Array(chunks);
    return {
      ok: rxBytes.length > 0,
      rxHex: rxBytes.length > 0 ? toHexString(rxBytes, 48) : undefined,
      decoded: decodeMdcResponse(rxBytes),
      error: rxBytes.length === 0 ? 'No MDC response bytes received within 900ms.' : undefined,
    };
  } catch (err: any) {
    try {
      if (port?.readable || port?.writable) await port.close();
    } catch {
      // ignore
    }
    return { ok: false, error: err?.message || 'MDC WebSerial session cancelled or failed.' };
  }
}

/* =========================================================================
   3. GLOBALPLATFORM SECURE CHANNEL PROTOCOLS (SCP03 & SCP11)
   ========================================================================= */

export const GP_AID_PRESETS = [
  { label: 'GlobalPlatform ISD (eSE Root)', aidHex: 'A000000151000000' },
  { label: 'GSMA eSIM ISD-R (SGP.22)', aidHex: 'A0000005591010FFFFFFFF8900000100' },
  { label: 'Samsung eSE Card Manager', aidHex: 'A0000001510000' },
  { label: 'OMAPI StrongBox / KeyMint Applet', aidHex: 'A000000476416E64726F696443545331' },
];

export function buildIsoSelectAidApdu(aidHex: string): Uint8Array {
  const aid = parseHexInputToBytes(aidHex);
  const apdu = new Uint8Array(6 + aid.length);
  apdu[0] = 0x00;
  apdu[1] = 0xa4;
  apdu[2] = 0x04;
  apdu[3] = 0x00;
  apdu[4] = aid.length & 0xff;
  apdu.set(aid, 5);
  apdu[5 + aid.length] = 0x00;
  return apdu;
}

export function buildScp03InitUpdateApdu(keyVersion = 0x00, hostChallengeHex?: string): {
  apdu: Uint8Array;
  hostChallengeHex: string;
} {
  let challenge = hostChallengeHex ? parseHexInputToBytes(hostChallengeHex) : new Uint8Array(0);
  if (challenge.length !== 8) {
    challenge = crypto.getRandomValues(new Uint8Array(8));
  }
  const apdu = new Uint8Array(14);
  apdu[0] = 0x80;
  apdu[1] = 0x50;
  apdu[2] = keyVersion & 0xff;
  apdu[3] = 0x00;
  apdu[4] = 0x08;
  apdu.set(challenge, 5);
  apdu[13] = 0x00;
  return {
    apdu,
    hostChallengeHex: toHexString(challenge, 8).replace(/\s+/g, ''),
  };
}

function xorBlock16(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = a[i] ^ b[i];
  return out;
}

function shiftLeft16(input: Uint8Array): Uint8Array {
  const out = new Uint8Array(16);
  let carry = 0;
  for (let i = 15; i >= 0; i--) {
    const val = input[i];
    out[i] = ((val << 1) | carry) & 0xff;
    carry = (val & 0x80) !== 0 ? 1 : 0;
  }
  return out;
}

async function aesEcbEncryptBlock(keyBytes: Uint8Array, block16: Uint8Array): Promise<Uint8Array> {
  // WebCrypto AES-CBC with zero IV on a single 16-byte block yields exact AES-ECB(block16)
  const key = await crypto.subtle.importKey('raw', keyBytes.slice().buffer, { name: 'AES-CBC' }, false, ['encrypt']);
  const enc = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: new Uint8Array(16).buffer },
    key,
    block16.slice().buffer
  );
  return new Uint8Array(enc).slice(0, 16);
}

/**
 * RFC 4493 AES-CMAC implemented on top of WebCrypto.
 */
export async function computeAesCmac(keyBytes: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const l = await aesEcbEncryptBlock(keyBytes, new Uint8Array(16));
  const rb = new Uint8Array(16);
  rb[15] = 0x87;

  let k1 = shiftLeft16(l);
  if ((l[0] & 0x80) !== 0) k1 = xorBlock16(k1, rb);
  let k2 = shiftLeft16(k1);
  if ((k1[0] & 0x80) !== 0) k2 = xorBlock16(k2, rb);

  const blockCount = message.length === 0 ? 1 : Math.ceil(message.length / 16);
  const complete = message.length > 0 && message.length % 16 === 0;

  let x: Uint8Array = new Uint8Array(16);
  for (let i = 0; i < blockCount - 1; i++) {
    const chunk = message.slice(i * 16, (i + 1) * 16);
    x = await aesEcbEncryptBlock(keyBytes, xorBlock16(x, chunk));
  }

  const lastStart = (blockCount - 1) * 16;
  const lastSlice = message.slice(lastStart);
  const lastBlock = new Uint8Array(16);
  if (complete) {
    lastBlock.set(xorBlock16(lastSlice, k1));
  } else {
    lastBlock.set(lastSlice);
    lastBlock[lastSlice.length] = 0x80;
    lastBlock.set(xorBlock16(lastBlock, k2));
  }

  return aesEcbEncryptBlock(keyBytes, xorBlock16(x, lastBlock));
}

/**
 * GlobalPlatform SCP03 NIST SP 800-108 KDF using AES-CMAC:
 * derives S-ENC, S-MAC, S-RMAC and Host Cryptogram (0x01) from static keys and challenges.
 */
export async function deriveScp03SessionKeys(params: {
  staticEncHex: string;
  staticMacHex: string;
  hostChallengeHex: string;
  cardChallengeHex: string;
}): Promise<{
  sEncHex: string;
  sMacHex: string;
  sRmacHex: string;
  hostCryptogramHex: string;
  externalAuthApduHex: string;
}> {
  const staticEnc = parseHexInputToBytes(params.staticEncHex);
  const staticMac = parseHexInputToBytes(params.staticMacHex);
  const hostCh = parseHexInputToBytes(params.hostChallengeHex);
  const cardCh = parseHexInputToBytes(params.cardChallengeHex);

  if (staticEnc.length !== 16 || staticMac.length !== 16) {
    throw new Error('Static ENC and MAC keys must be 16 bytes (32 hex chars) for AES-128 SCP03.');
  }
  if (hostCh.length !== 8 || cardCh.length !== 8) {
    throw new Error('Host and Card challenges must each be 8 bytes (16 hex chars).');
  }

  const context = new Uint8Array(16);
  context.set(hostCh, 0);
  context.set(cardCh, 8);

  const kdf = async (key: Uint8Array, derivationConst: number, bitLen = 0x0080): Promise<Uint8Array> => {
    const input = new Uint8Array(16 + context.length);
    input[11] = derivationConst & 0xff;
    input[12] = 0x00; // separator
    input[13] = (bitLen >> 8) & 0xff;
    input[14] = bitLen & 0xff;
    input[15] = 0x01; // counter
    input.set(context, 16);
    return computeAesCmac(key, input);
  };

  const sEnc = await kdf(staticEnc, 0x04);
  const sMac = await kdf(staticMac, 0x06);
  const sRmac = await kdf(staticMac, 0x07);
  const hostCryptogram = (await kdf(sMac, 0x01, 0x0040)).slice(0, 8);

  // Build EXTERNAL AUTHENTICATE header (84 82 33 00 10 <8B cryptogram> <8B C-MAC>)
  const extDataPreMac = new Uint8Array(13);
  extDataPreMac.set([0x84, 0x82, 0x33, 0x00, 0x10], 0);
  extDataPreMac.set(hostCryptogram, 5);
  const macInput = new Uint8Array(16 + extDataPreMac.length); // MAC chaining IV = 16x00
  macInput.set(extDataPreMac, 16);
  const fullMac = await computeAesCmac(sMac, macInput);
  const cmac8 = fullMac.slice(0, 8);

  const extApdu = new Uint8Array(21);
  extApdu.set(extDataPreMac, 0);
  extApdu.set(cmac8, 13);

  return {
    sEncHex: toHexString(sEnc, 16).replace(/\s+/g, ''),
    sMacHex: toHexString(sMac, 16).replace(/\s+/g, ''),
    sRmacHex: toHexString(sRmac, 16).replace(/\s+/g, ''),
    hostCryptogramHex: toHexString(hostCryptogram, 8).replace(/\s+/g, ''),
    externalAuthApduHex: toHexString(extApdu, 32),
  };
}

/**
 * Generates an ephemeral ECDH P-256 keypair for GlobalPlatform SCP11a/b/c
 * and encodes a MUTUAL AUTHENTICATE APDU (80 82) carrying tag 5F49 public key.
 */
export async function generateScp11EphemeralPayload(): Promise<{
  publicKeyUncompressedHex: string;
  mutualAuthApduHex: string;
}> {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)); // 65 bytes: 04 || X || Y
  // Tag 5F49 L=41 (65 bytes), wrapped in CRT Control Reference Template A6
  const bodyLen = 3 + rawPub.length; // 5F 49 41 + 65 bytes = 68 bytes
  const apdu = new Uint8Array(5 + 2 + bodyLen + 1);
  apdu[0] = 0x80; // CLA
  apdu[1] = 0x82; // INS MUTUAL AUTHENTICATE
  apdu[2] = 0x11; // P1 Key Version (SCP11)
  apdu[3] = 0x00; // P2 Key ID
  apdu[4] = 2 + bodyLen; // Lc
  apdu[5] = 0xa6;
  apdu[6] = bodyLen;
  apdu[7] = 0x5f;
  apdu[8] = 0x49;
  apdu[9] = rawPub.length;
  apdu.set(rawPub, 10);
  apdu[apdu.length - 1] = 0x00; // Le

  return {
    publicKeyUncompressedHex: toHexString(rawPub, 70).replace(/\s+/g, ''),
    mutualAuthApduHex: toHexString(apdu, 96),
  };
}

/**
 * WebUSB CCID (USB Smart Card Class 0x0B) live probe:
 * sends PC_to_RDR_IccPowerOn (0x62) followed by PC_to_RDR_XfrBlock (0x6F) containing an ISO 7816-4 APDU.
 */
export async function probeWebUsbCcidApdu(apdu: Uint8Array): Promise<{
  ok: boolean;
  readerName?: string;
  atrHex?: string;
  apduRxHex?: string;
  error?: string;
}> {
  const usb = getSafeNavigatorUsb();
  if (!usb) return { ok: false, error: 'WebUSB API is unavailable in this browser.' };

  let dev: any = null;
  let claimedNum: number | null = null;
  try {
    dev = await requestUsbDeviceSafe(usb, { filters: [{ classCode: 0x0b }] });
    await dev.open();
    if (!dev.configuration) await dev.selectConfiguration(1);

    let ccidIface: any = null;
    let bulkIn: number | null = null;
    let bulkOut: number | null = null;

    for (const iface of dev.configuration?.interfaces || []) {
      for (const alt of iface.alternates || []) {
        if (alt.interfaceClass === 0x0b) {
          for (const ep of alt.endpoints || []) {
            if (ep.type === 'bulk' && ep.direction === 'in' && bulkIn === null) bulkIn = ep.endpointNumber;
            if (ep.type === 'bulk' && ep.direction === 'out' && bulkOut === null) bulkOut = ep.endpointNumber;
          }
          if (bulkIn !== null && bulkOut !== null) {
            ccidIface = iface;
            break;
          }
        }
      }
      if (ccidIface) break;
    }

    if (!ccidIface || bulkIn === null || bulkOut === null) {
      await dev.close();
      return { ok: false, error: 'Selected USB device has no CCID (0x0B) Smart Card bulk endpoints.' };
    }

    await dev.claimInterface(ccidIface.interfaceNumber);
    claimedNum = ccidIface.interfaceNumber;

    // 1. PC_to_RDR_IccPowerOn (10 bytes)
    const powerOn = new Uint8Array(10);
    powerOn[0] = 0x62;
    powerOn[6] = 0x01; // bSeq
    powerOn[7] = 0x00; // auto voltage
    await dev.transferOut(bulkOut, powerOn);
    const atrRx = await dev.transferIn(bulkIn, 256);
    const atrRaw = atrRx?.data ? new Uint8Array(atrRx.data.buffer) : new Uint8Array();
    const atrHex = atrRaw.length > 10 ? toHexString(atrRaw.slice(10), 32) : toHexString(atrRaw, 32);

    // 2. PC_to_RDR_XfrBlock (10-byte CCID header + APDU)
    const xfr = new Uint8Array(10 + apdu.length);
    const dv = new DataView(xfr.buffer);
    xfr[0] = 0x6f;
    dv.setUint32(1, apdu.length, true);
    xfr[6] = 0x02; // bSeq
    xfr.set(apdu, 10);

    await dev.transferOut(bulkOut, xfr);
    const apduRx = await dev.transferIn(bulkIn, 512);
    const rawResp = apduRx?.data ? new Uint8Array(apduRx.data.buffer) : new Uint8Array();
    const apduPayload = rawResp.length > 10 ? rawResp.slice(10) : rawResp;

    await dev.releaseInterface(claimedNum).catch(() => {});
    await dev.close().catch(() => {});

    return {
      ok: true,
      readerName: `${dev.manufacturerName || ''} ${dev.productName || 'CCID Smart Card Reader'}`.trim(),
      atrHex,
      apduRxHex: toHexString(apduPayload, 64),
    };
  } catch (err: any) {
    if (dev && claimedNum !== null) await dev.releaseInterface(claimedNum).catch(() => {});
    if (dev?.opened) await dev.close().catch(() => {});
    return {
      ok: false,
      error: err?.message || 'WebUSB CCID probe cancelled or locked by pcscd.',
    };
  }
}

export async function probeSamsungOmapiAndEseViaAdb(): Promise<{ ok: boolean; output: string }> {
  const cmd = [
    'pm list features | grep -iE "omapi|ese|strongbox|keystore|uicc"',
    'dumpsys secure_element 2>/dev/null | head -n 35',
    'dumpsys euicc_service 2>/dev/null | head -n 25',
  ].join(' ; ');
  const res = await executeLiveAdbShell(cmd);
  return {
    ok: res.ok,
    output: res.stdout || res.stderr || res.error || 'No ADB response',
  };
}

/* =========================================================================
   4. SAMSUNG KNOX ACME PROTOCOL (RFC 8555)
   ========================================================================= */

export type AcmeProviderId = 'letsencrypt' | 'letsencrypt_staging' | 'google_pki';

export const ACME_PROVIDER_OPTIONS: Array<{
  id: AcmeProviderId;
  label: string;
  url: string;
}> = [
  {
    id: 'letsencrypt',
    label: "Let's Encrypt Production (RFC 8555)",
    url: 'https://acme-v02.api.letsencrypt.org/directory',
  },
  {
    id: 'letsencrypt_staging',
    label: "Let's Encrypt Staging (RFC 8555)",
    url: 'https://acme-staging-v02.api.letsencrypt.org/directory',
  },
  {
    id: 'google_pki',
    label: 'Google Trust Services DV ACME',
    url: 'https://dv.acme-v02.api.pki.goog/directory',
  },
];

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function strToBase64Url(str: string): string {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

export async function createSignedAcmeJws(params: {
  url: string;
  nonce: string;
  payloadObject: Record<string, unknown>;
}): Promise<{
  publicJwk: JsonWebKey;
  jwsJson: string;
}> {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const protectedHeader = {
    alg: 'ES256',
    jwk: {
      kty: publicJwk.kty,
      crv: publicJwk.crv,
      x: publicJwk.x,
      y: publicJwk.y,
    },
    nonce: params.nonce || 'REPLACE_WITH_ACME_REPLAY_NONCE',
    url: params.url,
  };

  const protectedB64 = strToBase64Url(JSON.stringify(protectedHeader));
  const payloadB64 = strToBase64Url(JSON.stringify(params.payloadObject));
  const signingInput = new TextEncoder().encode(`${protectedB64}.${payloadB64}`);
  const sigBuf = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, signingInput);
  const signatureB64 = bytesToBase64Url(new Uint8Array(sigBuf));

  return {
    publicJwk,
    jwsJson: JSON.stringify(
      {
        protected: protectedB64,
        payload: payloadB64,
        signature: signatureB64,
      },
      null,
      2
    ),
  };
}

export async function fetchAllowlistedAcmeDirectory(provider: AcmeProviderId): Promise<{
  ok: boolean;
  providerUrl?: string;
  replayNonce?: string;
  directory?: Record<string, unknown>;
  error?: string;
}> {
  try {
    const resp = await fetch(`/api/samsung/acme-directory?provider=${encodeURIComponent(provider)}`);
    const data = await resp.json();
    if (!resp.ok) {
      return { ok: false, error: data?.error || `HTTP ${resp.status}` };
    }
    return {
      ok: true,
      providerUrl: data.providerUrl,
      replayNonce: data.replayNonce,
      directory: data.directory,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to query ACME directory.' };
  }
}

export async function probeKnoxAcmeAndUcmViaAdb(): Promise<{ ok: boolean; output: string }> {
  const cmd = [
    'pm list packages | grep -iE "knox|ucm|certinstaller|mdm|keychain"',
    'dumpsys knox_ucm 2>/dev/null | head -n 25',
    'dumpsys security_service 2>/dev/null | head -n 20',
  ].join(' ; ');
  const res = await executeLiveAdbShell(cmd);
  return {
    ok: res.ok,
    output: res.stdout || res.stderr || res.error || 'No ADB response',
  };
}

/* =========================================================================
   5. SAMSUNG IR32 PROTOCOL (38 kHz TELEVISION & SIGNAGE REMOTE)
   ========================================================================= */

export interface SamsungIrKeyPreset {
  name: string;
  addressHex: string;
  commandHex: string;
  description: string;
}

export const SAMSUNG_IR_KEYCODES: SamsungIrKeyPreset[] = [
  { name: 'KEY_POWER', addressHex: '0x07', commandHex: '0x02', description: 'Power toggle (standard Samsung TV / monitor)' },
  { name: 'KEY_POWERON', addressHex: '0x07', commandHex: '0x99', description: 'Discrete Power ON' },
  { name: 'KEY_POWEROFF', addressHex: '0x07', commandHex: '0x98', description: 'Discrete Power OFF' },
  { name: 'KEY_VOLUP', addressHex: '0x07', commandHex: '0x07', description: 'Volume Up' },
  { name: 'KEY_VOLDOWN', addressHex: '0x07', commandHex: '0x0B', description: 'Volume Down' },
  { name: 'KEY_MUTE', addressHex: '0x07', commandHex: '0x0F', description: 'Audio Mute toggle' },
  { name: 'KEY_HDMI1', addressHex: '0x07', commandHex: '0xE9', description: 'Discrete HDMI 1 input' },
  { name: 'KEY_HOME', addressHex: '0x07', commandHex: '0x79', description: 'Smart Hub / Home' },
  { name: 'KEY_MENU', addressHex: '0x07', commandHex: '0x1A', description: 'OSD Settings Menu' },
  { name: 'KEY_INFO', addressHex: '0x07', commandHex: '0x1F', description: 'Info / Diagnostics overlay' },
];

export interface EncodedSamsungIrFrame {
  frame32Hex: string;
  timingsUs: number[];
  prontoHex: string;
  flipperIrBlock: string;
  linuxIrCtlCommand: string;
}

function lsbBits8(byteVal: number): number[] {
  const bits: number[] = [];
  for (let i = 0; i < 8; i++) bits.push((byteVal >> i) & 1);
  return bits;
}

/**
 * Encodes Samsung32 (NECx2) 38 kHz IR frame:
 * AGC header 4500us mark + 4500us space, then [addr, addr, cmd, ~cmd] LSB-first, trailing 560us stop mark.
 */
export function encodeSamsung32Ir(addressHex: string, commandHex: string, name = 'KEY_CUSTOM'): EncodedSamsungIrFrame {
  const addr = parseInt(addressHex, 16) & 0xff;
  const cmd = parseInt(commandHex, 16) & 0xff;
  const invCmd = (~cmd) & 0xff;

  const bytes = [addr, addr, cmd, invCmd];
  const frame32 =
    ((addr << 24) | (addr << 16) | (cmd << 8) | invCmd) >>> 0;
  const frame32Hex = `0x${frame32.toString(16).padStart(8, '0').toUpperCase()}`;

  const timingsUs: number[] = [4500, 4500];
  for (const b of bytes) {
    for (const bit of lsbBits8(b)) {
      timingsUs.push(560);
      timingsUs.push(bit === 1 ? 1690 : 560);
    }
  }
  timingsUs.push(560);

  // Pronto Hex at 38.0 kHz (carrier divider 0x006D = 109 -> 26.32us/tick)
  const tickUs = 26.32;
  const pairsCount = Math.floor(timingsUs.length / 2);
  const prontoWords = [0x0000, 0x006d, pairsCount, 0x0000];
  for (let i = 0; i < timingsUs.length; i++) {
    prontoWords.push(Math.max(1, Math.round(timingsUs[i] / tickUs)));
  }
  if (timingsUs.length % 2 === 1) {
    prontoWords.push(Math.round(45000 / tickUs)); // trailing frame gap
  }
  const prontoHex = prontoWords.map((w) => w.toString(16).padStart(4, '0').toUpperCase()).join(' ');

  const addrStr = `${addr.toString(16).padStart(2, '0').toUpperCase()} 00 00 00`;
  const cmdStr = `${cmd.toString(16).padStart(2, '0').toUpperCase()} 00 00 00`;
  const flipperIrBlock = [
    `name: ${name}`,
    `type: parsed`,
    `protocol: Samsung32`,
    `address: ${addrStr}`,
    `command: ${cmdStr}`,
  ].join('\n');

  const linuxIrCtlCommand = `ir-ctl -d /dev/lirc0 -S samsung:${`0x${addr.toString(16).padStart(2, '0')}${cmd.toString(16).padStart(2, '0')}`}`;

  return {
    frame32Hex,
    timingsUs,
    prontoHex,
    flipperIrBlock,
    linuxIrCtlCommand,
  };
}

export async function probeConsumerIrViaAdb(): Promise<{ ok: boolean; output: string }> {
  const cmd = [
    'pm has-feature android.hardware.consumerir && echo "HAS_CONSUMER_IR=true" || echo "HAS_CONSUMER_IR=false"',
    'dumpsys consumer_ir 2>/dev/null | head -n 20',
  ].join(' ; ');
  const res = await executeLiveAdbShell(cmd);
  return {
    ok: res.ok,
    output: res.stdout || res.stderr || res.error || 'No ADB response',
  };
}

/* =========================================================================
   6. SMART HOME & IOT (SMARTTHINGS · MATTER · ZIGBEE · Z-WAVE)
   ========================================================================= */

const BASE38_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-.';

export interface DecodedMatterQr {
  ok: boolean;
  rawPayload: string;
  version?: number;
  vendorIdHex?: string;
  productIdHex?: string;
  customFlow?: number;
  discoveryCapabilities?: number;
  discriminator?: number;
  passcode?: number;
  error?: string;
}

/**
 * Decodes Matter (CSA) Base-38 onboarding QR payloads (`MT:...`) per Matter Core Spec 5.1.3.
 */
export function decodeMatterQrPayload(payload: string): DecodedMatterQr {
  const trimmed = payload.trim().toUpperCase();
  if (!trimmed.startsWith('MT:') || trimmed.length < 22) {
    return {
      ok: false,
      rawPayload: trimmed,
      error: 'Matter QR payload must start with "MT:" and contain at least 19 Base-38 characters.',
    };
  }

  const encoded = trimmed.slice(3);
  let bits = 0n;
  let bitPos = 0n;

  for (let i = 0; i < encoded.length; ) {
    const remaining = encoded.length - i;
    const chunkLen = remaining >= 5 ? 5 : remaining === 4 ? 4 : remaining >= 2 ? 2 : 1;
    let val = 0n;
    let mult = 1n;
    for (let j = 0; j < chunkLen; j++) {
      const idx = BASE38_CHARS.indexOf(encoded[i + j]);
      if (idx < 0) {
        return { ok: false, rawPayload: trimmed, error: `Invalid Base-38 character "${encoded[i + j]}"` };
      }
      val += BigInt(idx) * mult;
      mult *= 38n;
    }
    const bitsInChunk = chunkLen === 5 ? 24n : chunkLen === 4 ? 21n : chunkLen === 2 ? 11n : 6n;
    bits |= val << bitPos;
    bitPos += bitsInChunk;
    i += chunkLen;
  }

  const readBits = (offset: bigint, width: bigint): number => {
    const mask = (1n << width) - 1n;
    return Number((bits >> offset) & mask);
  };

  const version = readBits(0n, 3n);
  const vendorId = readBits(3n, 16n);
  const productId = readBits(19n, 16n);
  const customFlow = readBits(35n, 2n);
  const discoveryCapabilities = readBits(37n, 8n);
  const discriminator = readBits(45n, 12n);
  const passcode = readBits(57n, 27n);

  return {
    ok: true,
    rawPayload: trimmed,
    version,
    vendorIdHex: `0x${vendorId.toString(16).padStart(4, '0').toUpperCase()}`,
    productIdHex: `0x${productId.toString(16).padStart(4, '0').toUpperCase()}`,
    customFlow,
    discoveryCapabilities,
    discriminator,
    passcode,
  };
}

export const IOT_SERIAL_PROBES = {
  zwave_get_version: {
    label: 'Z-Wave SerialAPI · FUNC_ID_ZW_GET_VERSION',
    baudRate: 115200,
    bytes: new Uint8Array([0x01, 0x03, 0x00, 0x15, 0xe9]),
  },
  zigbee_znp_ping: {
    label: 'Zigbee TI ZNP · SYS_PING (0x2101)',
    baudRate: 115200,
    bytes: new Uint8Array([0xfe, 0x00, 0x21, 0x01, 0x20]),
  },
} as const;

export async function probeIotRadioWebSerial(mode: keyof typeof IOT_SERIAL_PROBES): Promise<{
  ok: boolean;
  txHex: string;
  rxHex?: string;
  rxAscii?: string;
  error?: string;
}> {
  const probe = IOT_SERIAL_PROBES[mode];
  const txHex = toHexString(probe.bytes, 32);
  const serial = getSafeNavigatorSerial();
  if (!serial) {
    return { ok: false, txHex, error: 'WebSerial API is unavailable in this browser.' };
  }

  let port: any = null;
  try {
    port = await requestSerialPortSafe(serial);
    await port.open({ baudRate: probe.baudRate });
    const writer = port.writable.getWriter();
    const reader = port.readable.getReader();
    await writer.write(probe.bytes);

    const chunks: number[] = [];
    const deadline = Date.now() + 900;
    while (Date.now() < deadline) {
      const res = await Promise.race([
        reader.read(),
        new Promise<{ value?: Uint8Array; done: boolean }>((resolve) =>
          setTimeout(() => resolve({ done: true }), Math.max(40, deadline - Date.now()))
        ),
      ]);
      if (res.value && res.value.length > 0) {
        res.value.forEach((b: number) => chunks.push(b));
      } else {
        break;
      }
    }

    try {
      reader.releaseLock();
      writer.releaseLock();
      await port.close();
    } catch {
      // ignore
    }

    const rx = new Uint8Array(chunks);
    const rxAscii = Array.from(rx)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');

    return {
      ok: rx.length > 0,
      txHex,
      rxHex: rx.length > 0 ? toHexString(rx, 48) : undefined,
      rxAscii: rx.length > 0 ? rxAscii : undefined,
      error: rx.length === 0 ? `No reply from controller within 900ms for ${probe.label}.` : undefined,
    };
  } catch (err: any) {
    try {
      if (port?.readable || port?.writable) await port.close();
    } catch {
      // ignore
    }
    return { ok: false, txHex, error: err?.message || 'IoT WebSerial probe cancelled or failed.' };
  }
}

export async function probeSmartThingsAndMatterViaAdb(): Promise<{ ok: boolean; output: string }> {
  const cmd = [
    'pm list packages | grep -iE "oneconnect|smartthings|matter|thread"',
    'dumpsys activity service com.samsung.android.oneconnect 2>/dev/null | head -n 25',
    'dumpsys ot_daemon 2>/dev/null | head -n 20',
  ].join(' ; ');
  const res = await executeLiveAdbShell(cmd);
  return {
    ok: res.ok,
    output: res.stdout || res.stderr || res.error || 'No ADB response',
  };
}
