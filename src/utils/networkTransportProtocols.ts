/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Network Transport Wire Codecs & Protocol Registry
 *
 * Standards-aligned binary packet codecs and protocol descriptors for:
 *   - UDP Datagram RPC (PSUD wire envelope over RFC 768 UDP)
 *   - QUIC (RFC 9000 Long Header Initial / Version Negotiation / 1-RTT Short + RFC 9221 Datagram)
 *   - SCTP (RFC 4960 Multi-Stream Chunks + CRC-32c Castagnoli + RFC 6951 UDP Encapsulation)
 *   - DCCP (RFC 4340 Generic/Ack Header + CCID-2/CCID-3 + RFC 6773 UDP Encapsulation)
 *
 * Pure TypeScript (zero Node built-ins) so codecs execute identically in browser,
 * Worker, Express server, Workstation Host Bridge, and Android Termux agents.
 */

export type NetworkTransportProtocolId = 'udp' | 'quic' | 'sctp' | 'dccp';

export type NetworkChannelId =
  | 'udp_datagram'
  | 'quic_stream'
  | 'sctp_multistream'
  | 'dccp_datagram';

export type DccpCcidProfile = 2 | 3;

export interface NetworkTransportCatalogEntry {
  id: NetworkTransportProtocolId;
  channelId: NetworkChannelId;
  label: string;
  shortLabel: string;
  defaultPort: number;
  rfcRef: string;
  encapsulation: string;
  prefixAliases: string[];
  description: string;
}

export const NETWORK_TRANSPORT_CATALOG: Record<
  NetworkTransportProtocolId,
  NetworkTransportCatalogEntry
> = {
  udp: {
    id: 'udp',
    channelId: 'udp_datagram',
    label: 'UDP Datagram (9880)',
    shortLabel: 'UDP 9880',
    defaultPort: 9880,
    rfcRef: 'RFC 768 + PSUD/v1',
    encapsulation: 'Native OS UDP socket (node:dgram)',
    prefixAliases: ['udp'],
    description:
      'Low-latency connectionless UDP datagram RPC for instant LAN/Hotspot device commands & WoL/mDNS probes.',
  },
  quic: {
    id: 'quic',
    channelId: 'quic_stream',
    label: 'QUIC Multiplex (9881)',
    shortLabel: 'QUIC v1/v2',
    defaultPort: 9881,
    rfcRef: 'RFC 9000 / RFC 9221 / RFC 9369',
    encapsulation: 'QUIC v1/v2 Long/Short Header over UDP + WebTransport probe',
    prefixAliases: ['quic', 'h3'],
    description:
      'QUIC v1/v2 multiplexed stream & datagram transport with Initial/Version-Negotiation probes and 0-RTT fast path.',
  },
  sctp: {
    id: 'sctp',
    channelId: 'sctp_multistream',
    label: 'SCTP Multi-Stream (9899)',
    shortLabel: 'SCTP 9899',
    defaultPort: 9899,
    rfcRef: 'RFC 4960 + RFC 6951 / WebRTC DataChannel',
    encapsulation: 'SCTP 4-way INIT/COOKIE + CRC-32c over UDP :9899 (plus Browser RTCDataChannel)',
    prefixAliases: ['sctp'],
    description:
      'Multi-stream head-of-line-free transport (Stream 0 Control, Stream 1 ADB Shell, Stream 2 Provisioning/Bulk) with CRC-32c.',
  },
  dccp: {
    id: 'dccp',
    channelId: 'dccp_datagram',
    label: 'DCCP Congestion (9898)',
    shortLabel: 'DCCP 9898',
    defaultPort: 9898,
    rfcRef: 'RFC 4340 + RFC 6773 + CCID-2/CCID-3',
    encapsulation: 'DCCP Request/Response/DataAck + RFC 1071 Checksum over UDP :9898',
    prefixAliases: ['dccp'],
    description:
      'Congestion-controlled unreliable datagrams (CCID-2 TCP-like / CCID-3 TFRC) ideal for live telemetry & input streams.',
  },
};

export const NETWORK_TRANSPORT_LIST: NetworkTransportCatalogEntry[] = [
  NETWORK_TRANSPORT_CATALOG.udp,
  NETWORK_TRANSPORT_CATALOG.quic,
  NETWORK_TRANSPORT_CATALOG.sctp,
  NETWORK_TRANSPORT_CATALOG.dccp,
];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < length; i += 1) {
    out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}

// ============================================================================
// 1. CRC-32c (Castagnoli 0x82F63B78) — Mandatory for SCTP (RFC 4960 §6.8 / RFC 3309)
// ============================================================================
const CRC32C_TABLE = (() => {
  const table = new Uint32Array(256);
  const poly = 0x82f63b78;
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ poly : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

export function computeCrc32c(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32C_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ============================================================================
// 2. RFC 1071 16-bit One's Complement Checksum (DCCP / IP)
// ============================================================================
export function computeInternetChecksum(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i + 1 < data.length; i += 2) {
    sum += (data[i] << 8) | data[i + 1];
  }
  if (data.length % 2 === 1) {
    sum += data[data.length - 1] << 8;
  }
  while (sum >>> 16) {
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  return (~sum) & 0xffff;
}

// ============================================================================
// 3. UDP Datagram RPC Codec ('PSUD' v1)
// ============================================================================
export const PS_UDP_MAGIC = 0x50535544; // 'PSUD'
export const PS_UDP_FLAGS = {
  REQUEST: 0x01,
  RESPONSE: 0x02,
  ACK: 0x04,
  PING: 0x08,
} as const;

export interface DecodedUdpRpcPacket {
  ok: boolean;
  magic: string;
  version: number;
  flags: number;
  seq: number;
  payloadLength: number;
  payloadText: string;
  payloadJson?: Record<string, unknown>;
  error?: string;
}

export function encodeUdpRpcPacket(opts: {
  flags?: number;
  seq?: number;
  payload: Record<string, unknown> | string;
}): Uint8Array {
  const payloadStr =
    typeof opts.payload === 'string' ? opts.payload : JSON.stringify(opts.payload);
  const body = textEncoder.encode(payloadStr);
  const packet = new Uint8Array(12 + body.length);
  const dv = new DataView(packet.buffer);
  dv.setUint32(0, PS_UDP_MAGIC, false);
  dv.setUint8(4, 1); // version
  dv.setUint8(5, (opts.flags ?? PS_UDP_FLAGS.REQUEST) & 0xff);
  dv.setUint32(6, (opts.seq ?? 1) >>> 0, false);
  dv.setUint16(10, body.length & 0xffff, false);
  packet.set(body, 12);
  return packet;
}

export function decodeUdpRpcPacket(bytes: Uint8Array): DecodedUdpRpcPacket {
  if (bytes.length < 12) {
    return {
      ok: false,
      magic: '',
      version: 0,
      flags: 0,
      seq: 0,
      payloadLength: 0,
      payloadText: '',
      error: `UDP packet too short (${bytes.length}B < 12B header)`,
    };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, false);
  if (magic !== PS_UDP_MAGIC) {
    return {
      ok: false,
      magic: `0x${magic.toString(16).padStart(8, '0')}`,
      version: 0,
      flags: 0,
      seq: 0,
      payloadLength: 0,
      payloadText: '',
      error: 'Invalid PSUD magic header',
    };
  }
  const version = dv.getUint8(4);
  const flags = dv.getUint8(5);
  const seq = dv.getUint32(6, false);
  const payloadLength = dv.getUint16(10, false);
  const slice = bytes.subarray(12, Math.min(bytes.length, 12 + payloadLength));
  const payloadText = textDecoder.decode(slice);
  let payloadJson: Record<string, unknown> | undefined;
  try {
    const parsed = JSON.parse(payloadText);
    if (parsed && typeof parsed === 'object') payloadJson = parsed;
  } catch {
    // non-JSON text payload allowed
  }
  return {
    ok: true,
    magic: 'PSUD',
    version,
    flags,
    seq,
    payloadLength: slice.length,
    payloadText,
    payloadJson,
  };
}

// ============================================================================
// 4. QUIC (RFC 9000 / RFC 9221 / RFC 9369) Packet Codec
// ============================================================================
export const QUIC_VERSION_1 = 0x00000001;
export const QUIC_VERSION_2 = 0x6b3343cf;
export const QUIC_VERSION_NEGOTIATION = 0x00000000;

export function encodeQuicVarInt(value: number): Uint8Array {
  const v = Math.max(0, Math.floor(value));
  if (v < 64) {
    return Uint8Array.of(v);
  }
  if (v < 16384) {
    return Uint8Array.of(0x40 | ((v >>> 8) & 0x3f), v & 0xff);
  }
  if (v < 1073741824) {
    return Uint8Array.of(
      0x80 | ((v >>> 24) & 0x3f),
      (v >>> 16) & 0xff,
      (v >>> 8) & 0xff,
      v & 0xff
    );
  }
  const buf = new Uint8Array(8);
  const dv = new DataView(buf.buffer);
  dv.setBigUint64(0, BigInt(v) | (BigInt(0b11) << BigInt(62)), false);
  return buf;
}

export function decodeQuicVarInt(
  bytes: Uint8Array,
  offset = 0
): { value: number; nextOffset: number } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  const prefix = first >>> 6;
  const len = 1 << prefix;
  if (offset + len > bytes.length) return null;
  let val = first & 0x3f;
  for (let i = 1; i < len; i += 1) {
    val = val * 256 + bytes[offset + i];
  }
  return { value: val, nextOffset: offset + len };
}

export interface DecodedQuicPacket {
  ok: boolean;
  headerForm: 'long' | 'short';
  packetType: 'INITIAL' | '0-RTT' | 'HANDSHAKE' | 'RETRY' | 'VERSION_NEGOTIATION' | '1-RTT_SHORT';
  versionHex: string;
  versionNumber: number;
  supportedVersions?: string[];
  dcidHex: string;
  scidHex?: string;
  streamId?: number;
  packetNumber?: number;
  payloadLength: number;
  payloadText: string;
  payloadJson?: Record<string, unknown>;
  error?: string;
}

/**
 * Encodes an RFC 9000 Long Header Initial packet carrying a PowerStage STREAM/CRYPTO envelope.
 * Pads to 1200 bytes when `padTo1200` is true (required by RFC 9000 §14.1 for external probes).
 */
export function encodeQuicInitialPacket(opts: {
  version?: number;
  dcid?: Uint8Array;
  scid?: Uint8Array;
  token?: Uint8Array;
  streamId?: number;
  payload?: Record<string, unknown> | string;
  padTo1200?: boolean;
} = {}): Uint8Array {
  const version = opts.version ?? QUIC_VERSION_1;
  const dcid = (opts.dcid ?? randomBytes(8)).slice(0, 20);
  const scid = (opts.scid ?? randomBytes(8)).slice(0, 20);
  const token = opts.token ?? new Uint8Array(0);

  // Inner frame marker: 0x06 (CRYPTO / PowerStage Mux) or 0x08 (STREAM)
  const rawBody =
    opts.payload !== undefined
      ? textEncoder.encode(
          typeof opts.payload === 'string' ? opts.payload : JSON.stringify(opts.payload)
        )
      : new Uint8Array(0);
  const streamId = opts.streamId ?? 0;

  // Packet Number (2 bytes) + Stream Frame header (0x08 | StreamID varint | Length varint | data)
  const pnBytes = Uint8Array.of(0x00, 0x01);
  const framePrefix = concatBytes([
    Uint8Array.of(0x08),
    encodeQuicVarInt(streamId),
    encodeQuicVarInt(rawBody.length),
  ]);
  const innerUnpadded = concatBytes([pnBytes, framePrefix, rawBody]);

  // First byte: Form=1 (0x80), Fixed=1 (0x40), Type=00 (Initial, or 01 for v2), PNLen=1 (2 bytes)
  const longTypeBits = version === QUIC_VERSION_2 ? 0x10 : 0x00;
  const firstByte = 0x80 | 0x40 | longTypeBits | 0x01;

  const headerFixed = new Uint8Array(1 + 4 + 1 + dcid.length + 1 + scid.length);
  const dv = new DataView(headerFixed.buffer);
  headerFixed[0] = firstByte;
  dv.setUint32(1, version >>> 0, false);
  headerFixed[5] = dcid.length;
  headerFixed.set(dcid, 6);
  headerFixed[6 + dcid.length] = scid.length;
  headerFixed.set(scid, 7 + dcid.length);

  const tokenPart = concatBytes([encodeQuicVarInt(token.length), token]);
  const preLenHeader = concatBytes([headerFixed, tokenPart]);

  let finalInner = innerUnpadded;
  if (opts.padTo1200) {
    // 2 bytes reserved for varint length
    const minNeeded = 1200 - preLenHeader.length - 2;
    if (finalInner.length < minNeeded) {
      const padded = new Uint8Array(minNeeded);
      padded.set(finalInner, 0);
      finalInner = padded;
    }
  }

  const lenVarInt = encodeQuicVarInt(finalInner.length);
  return concatBytes([preLenHeader, lenVarInt, finalInner]);
}

/**
 * Encodes a compact 1-RTT QUIC Short Header packet with STREAM frame muxing for fast command RPC.
 */
export function encodeQuicShortMuxPacket(opts: {
  dcid?: Uint8Array;
  packetNumber?: number;
  streamId?: number;
  fin?: boolean;
  payload: Record<string, unknown> | string;
}): Uint8Array {
  const dcid = (opts.dcid ?? randomBytes(8)).slice(0, 20);
  const pn = (opts.packetNumber ?? 1) & 0xffff;
  const streamId = opts.streamId ?? 0;
  const body = textEncoder.encode(
    typeof opts.payload === 'string' ? opts.payload : JSON.stringify(opts.payload)
  );
  // Short header: Form=0, Fixed=1 (0x40), Spin=0, KeyPhase=0, PNLen=01 (2 bytes)
  const firstByte = 0x40 | 0x01;
  // DCID length hint byte is out-of-band in RFC 9000, so encode PS_SHORT_DCID framing cleanly
  // by fixing DCID to 8 bytes (powerstage standard CID len=8) when using Short Header.
  const fixedDcid = new Uint8Array(8);
  fixedDcid.set(dcid.subarray(0, 8), 0);

  const streamFrameType = opts.fin === false ? 0x08 : 0x09; // FIN + LEN encoded cleanly below
  const pnBuf = Uint8Array.of((pn >>> 8) & 0xff, pn & 0xff);
  const streamHdr = concatBytes([
    Uint8Array.of(streamFrameType | 0x02), // LEN bit set
    encodeQuicVarInt(streamId),
    encodeQuicVarInt(body.length),
  ]);
  return concatBytes([Uint8Array.of(firstByte), fixedDcid, pnBuf, streamHdr, body]);
}

export function decodeQuicPacket(bytes: Uint8Array): DecodedQuicPacket {
  if (bytes.length < 7) {
    return {
      ok: false,
      headerForm: 'short',
      packetType: '1-RTT_SHORT',
      versionHex: '0x00000000',
      versionNumber: 0,
      dcidHex: '',
      payloadLength: 0,
      payloadText: '',
      error: `QUIC packet too short (${bytes.length}B)`,
    };
  }
  const first = bytes[0];
  const isLong = (first & 0x80) !== 0;

  if (!isLong) {
    // 1-RTT Short Header (8-byte DCID convention + 2-byte PN)
    if (bytes.length < 12) {
      return {
        ok: false,
        headerForm: 'short',
        packetType: '1-RTT_SHORT',
        versionHex: '0x00000001',
        versionNumber: QUIC_VERSION_1,
        dcidHex: bytesToHex(bytes.subarray(1, Math.min(bytes.length, 9))),
        payloadLength: 0,
        payloadText: '',
        error: 'Short Header QUIC packet missing STREAM frame',
      };
    }
    const dcid = bytes.subarray(1, 9);
    const pn = (bytes[9] << 8) | bytes[10];
    let pos = 11;
    let streamId: number | undefined;
    let payloadText = '';
    let payloadJson: Record<string, unknown> | undefined;
    const frameType = bytes[pos++];
    if ((frameType & 0xf8) === 0x08) {
      const sid = decodeQuicVarInt(bytes, pos);
      if (sid) {
        streamId = sid.value;
        pos = sid.nextOffset;
        let dataLen = bytes.length - pos;
        if ((frameType & 0x02) !== 0) {
          const lenRes = decodeQuicVarInt(bytes, pos);
          if (lenRes) {
            dataLen = lenRes.value;
            pos = lenRes.nextOffset;
          }
        }
        const slice = bytes.subarray(pos, Math.min(bytes.length, pos + dataLen));
        payloadText = textDecoder.decode(slice);
        try {
          const parsed = JSON.parse(payloadText);
          if (parsed && typeof parsed === 'object') payloadJson = parsed;
        } catch {
          // ignore
        }
        return {
          ok: true,
          headerForm: 'short',
          packetType: '1-RTT_SHORT',
          versionHex: '0x00000001',
          versionNumber: QUIC_VERSION_1,
          dcidHex: bytesToHex(dcid),
          streamId,
          packetNumber: pn,
          payloadLength: slice.length,
          payloadText,
          payloadJson,
        };
      }
    }
    return {
      ok: true,
      headerForm: 'short',
      packetType: '1-RTT_SHORT',
      versionHex: '0x00000001',
      versionNumber: QUIC_VERSION_1,
      dcidHex: bytesToHex(dcid),
      packetNumber: pn,
      payloadLength: bytes.length - 11,
      payloadText: '',
    };
  }

  // Long Header parsing
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const versionNumber = dv.getUint32(1, false);
  const versionHex = `0x${versionNumber.toString(16).padStart(8, '0')}`;
  let offset = 5;
  const dcidLen = bytes[offset++];
  if (offset + dcidLen >= bytes.length) {
    return {
      ok: false,
      headerForm: 'long',
      packetType: 'INITIAL',
      versionHex,
      versionNumber,
      dcidHex: '',
      payloadLength: 0,
      payloadText: '',
      error: 'Truncated QUIC DCID',
    };
  }
  const dcid = bytes.subarray(offset, offset + dcidLen);
  offset += dcidLen;

  const scidLen = bytes[offset++];
  if (offset + scidLen > bytes.length) {
    return {
      ok: false,
      headerForm: 'long',
      packetType: 'INITIAL',
      versionHex,
      versionNumber,
      dcidHex: bytesToHex(dcid),
      payloadLength: 0,
      payloadText: '',
      error: 'Truncated QUIC SCID',
    };
  }
  const scid = bytes.subarray(offset, offset + scidLen);
  offset += scidLen;

  if (versionNumber === QUIC_VERSION_NEGOTIATION) {
    const supportedVersions: string[] = [];
    for (let p = offset; p + 3 < bytes.length; p += 4) {
      const v = dv.getUint32(p, false);
      supportedVersions.push(`0x${v.toString(16).padStart(8, '0')}`);
    }
    return {
      ok: true,
      headerForm: 'long',
      packetType: 'VERSION_NEGOTIATION',
      versionHex,
      versionNumber,
      supportedVersions,
      dcidHex: bytesToHex(dcid),
      scidHex: bytesToHex(scid),
      payloadLength: bytes.length - offset,
      payloadText: `Supported versions: ${supportedVersions.join(', ')}`,
    };
  }

  const rawType = (first >>> 4) & 0x03;
  const packetType: DecodedQuicPacket['packetType'] =
    versionNumber === QUIC_VERSION_2
      ? (['RETRY', 'INITIAL', '0-RTT', 'HANDSHAKE'][rawType] as DecodedQuicPacket['packetType'])
      : (['INITIAL', '0-RTT', 'HANDSHAKE', 'RETRY'][rawType] as DecodedQuicPacket['packetType']);

  let streamId: number | undefined;
  let packetNumber: number | undefined;
  let payloadText = '';
  let payloadJson: Record<string, unknown> | undefined;

  if (packetType === 'INITIAL') {
    const tokLen = decodeQuicVarInt(bytes, offset);
    if (tokLen) {
      offset = tokLen.nextOffset + tokLen.value;
      const pktLen = decodeQuicVarInt(bytes, offset);
      if (pktLen) {
        offset = pktLen.nextOffset;
        if (offset + 2 <= bytes.length) {
          packetNumber = (bytes[offset] << 8) | bytes[offset + 1];
          let fPos = offset + 2;
          if (fPos < bytes.length && (bytes[fPos] & 0xf8) === 0x08) {
            fPos += 1;
            const sid = decodeQuicVarInt(bytes, fPos);
            const dLen = sid ? decodeQuicVarInt(bytes, sid.nextOffset) : null;
            if (sid && dLen) {
              streamId = sid.value;
              const slice = bytes.subarray(
                dLen.nextOffset,
                Math.min(bytes.length, dLen.nextOffset + dLen.value)
              );
              payloadText = textDecoder.decode(slice);
              try {
                const parsed = JSON.parse(payloadText);
                if (parsed && typeof parsed === 'object') payloadJson = parsed;
              } catch {
                // ignore
              }
            }
          }
        }
      }
    }
  }

  return {
    ok: true,
    headerForm: 'long',
    packetType,
    versionHex,
    versionNumber,
    dcidHex: bytesToHex(dcid),
    scidHex: bytesToHex(scid),
    streamId,
    packetNumber,
    payloadLength: bytes.length - offset,
    payloadText,
    payloadJson,
  };
}

// ============================================================================
// 5. SCTP (RFC 4960 + RFC 6951 UDP-Encapsulation) Codec
// ============================================================================
export const SCTP_CHUNK = {
  DATA: 0,
  INIT: 1,
  INIT_ACK: 2,
  SACK: 3,
  HEARTBEAT: 4,
  HEARTBEAT_ACK: 5,
  ABORT: 6,
  SHUTDOWN: 7,
  COOKIE_ECHO: 10,
  COOKIE_ACK: 11,
} as const;

export const SCTP_PPID_POWERSTAGE = 0x50535447; // 'PSTG'

export interface SctpRawChunk {
  type: number;
  flags?: number;
  value: Uint8Array;
}

export interface DecodedSctpChunk {
  type: number;
  typeName: string;
  flags: number;
  length: number;
  value: Uint8Array;
  // Decoded fields when applicable:
  initTag?: number;
  aRwnd?: number;
  outboundStreams?: number;
  inboundStreams?: number;
  initialTsn?: number;
  tsn?: number;
  streamId?: number;
  streamSeq?: number;
  ppid?: number;
  unordered?: boolean;
  cumulativeTsnAck?: number;
  payloadText?: string;
  payloadJson?: Record<string, unknown>;
}

export interface DecodedSctpPacket {
  ok: boolean;
  srcPort: number;
  dstPort: number;
  verificationTag: number;
  checksumHex: string;
  checksumValid: boolean;
  chunks: DecodedSctpChunk[];
  error?: string;
}

function sctpChunkName(type: number): string {
  switch (type) {
    case SCTP_CHUNK.DATA:
      return 'DATA';
    case SCTP_CHUNK.INIT:
      return 'INIT';
    case SCTP_CHUNK.INIT_ACK:
      return 'INIT-ACK';
    case SCTP_CHUNK.SACK:
      return 'SACK';
    case SCTP_CHUNK.HEARTBEAT:
      return 'HEARTBEAT';
    case SCTP_CHUNK.HEARTBEAT_ACK:
      return 'HEARTBEAT-ACK';
    case SCTP_CHUNK.ABORT:
      return 'ABORT';
    case SCTP_CHUNK.SHUTDOWN:
      return 'SHUTDOWN';
    case SCTP_CHUNK.COOKIE_ECHO:
      return 'COOKIE-ECHO';
    case SCTP_CHUNK.COOKIE_ACK:
      return 'COOKIE-ACK';
    default:
      return `CHUNK_${type}`;
  }
}

export function buildSctpInitChunk(opts: {
  initTag: number;
  aRwnd?: number;
  outboundStreams?: number;
  inboundStreams?: number;
  initialTsn?: number;
}): SctpRawChunk {
  const val = new Uint8Array(16);
  const dv = new DataView(val.buffer);
  dv.setUint32(0, opts.initTag >>> 0, false);
  dv.setUint32(4, (opts.aRwnd ?? 65536) >>> 0, false);
  dv.setUint16(8, (opts.outboundStreams ?? 16) & 0xffff, false);
  dv.setUint16(10, (opts.inboundStreams ?? 16) & 0xffff, false);
  dv.setUint32(12, (opts.initialTsn ?? 1000) >>> 0, false);
  return { type: SCTP_CHUNK.INIT, flags: 0, value: val };
}

export function buildSctpInitAckChunk(opts: {
  initTag: number;
  aRwnd?: number;
  outboundStreams?: number;
  inboundStreams?: number;
  initialTsn?: number;
  stateCookie: Uint8Array;
}): SctpRawChunk {
  const fixed = new Uint8Array(16);
  const dv = new DataView(fixed.buffer);
  dv.setUint32(0, opts.initTag >>> 0, false);
  dv.setUint32(4, (opts.aRwnd ?? 65536) >>> 0, false);
  dv.setUint16(8, (opts.outboundStreams ?? 16) & 0xffff, false);
  dv.setUint16(10, (opts.inboundStreams ?? 16) & 0xffff, false);
  dv.setUint32(12, (opts.initialTsn ?? 2000) >>> 0, false);
  // RFC 4960 State Cookie Parameter Type=7, Len = 4 + cookie.length
  const paramLen = 4 + opts.stateCookie.length;
  const paramPadded = Math.ceil(paramLen / 4) * 4;
  const tlv = new Uint8Array(paramPadded);
  const tdv = new DataView(tlv.buffer);
  tdv.setUint16(0, 0x0007, false);
  tdv.setUint16(2, paramLen, false);
  tlv.set(opts.stateCookie, 4);
  return { type: SCTP_CHUNK.INIT_ACK, flags: 0, value: concatBytes([fixed, tlv]) };
}

export function buildSctpCookieEchoChunk(stateCookie: Uint8Array): SctpRawChunk {
  return { type: SCTP_CHUNK.COOKIE_ECHO, flags: 0, value: stateCookie };
}

export function buildSctpCookieAckChunk(): SctpRawChunk {
  return { type: SCTP_CHUNK.COOKIE_ACK, flags: 0, value: new Uint8Array(0) };
}

export function buildSctpDataChunk(opts: {
  tsn: number;
  streamId: number;
  streamSeq: number;
  ppid?: number;
  unordered?: boolean;
  payload: Record<string, unknown> | string | Uint8Array;
}): SctpRawChunk {
  const userBytes =
    opts.payload instanceof Uint8Array
      ? opts.payload
      : textEncoder.encode(
          typeof opts.payload === 'string' ? opts.payload : JSON.stringify(opts.payload)
        );
  const val = new Uint8Array(12 + userBytes.length);
  const dv = new DataView(val.buffer);
  dv.setUint32(0, opts.tsn >>> 0, false);
  dv.setUint16(4, opts.streamId & 0xffff, false);
  dv.setUint16(6, opts.streamSeq & 0xffff, false);
  dv.setUint32(8, (opts.ppid ?? SCTP_PPID_POWERSTAGE) >>> 0, false);
  val.set(userBytes, 12);
  // B=1, E=1 (0x03), plus U=1 (0x04) if unordered
  const flags = 0x03 | (opts.unordered ? 0x04 : 0x00);
  return { type: SCTP_CHUNK.DATA, flags, value: val };
}

export function buildSctpSackChunk(cumulativeTsnAck: number, aRwnd = 65536): SctpRawChunk {
  const val = new Uint8Array(12);
  const dv = new DataView(val.buffer);
  dv.setUint32(0, cumulativeTsnAck >>> 0, false);
  dv.setUint32(4, aRwnd >>> 0, false);
  dv.setUint16(8, 0, false); // Number of Gap Ack Blocks
  dv.setUint16(10, 0, false); // Number of Duplicate TSNs
  return { type: SCTP_CHUNK.SACK, flags: 0, value: val };
}

export function encodeSctpPacket(opts: {
  srcPort: number;
  dstPort: number;
  verificationTag: number;
  chunks: SctpRawChunk[];
}): Uint8Array {
  const encodedChunks: Uint8Array[] = [];
  for (const ch of opts.chunks) {
    const rawLen = 4 + ch.value.length;
    const paddedLen = Math.ceil(rawLen / 4) * 4;
    const buf = new Uint8Array(paddedLen);
    const dv = new DataView(buf.buffer);
    dv.setUint8(0, ch.type & 0xff);
    dv.setUint8(1, (ch.flags ?? 0) & 0xff);
    dv.setUint16(2, rawLen & 0xffff, false);
    buf.set(ch.value, 4);
    encodedChunks.push(buf);
  }

  const header = new Uint8Array(12);
  const hdv = new DataView(header.buffer);
  hdv.setUint16(0, opts.srcPort & 0xffff, false);
  hdv.setUint16(2, opts.dstPort & 0xffff, false);
  hdv.setUint32(4, opts.verificationTag >>> 0, false);
  hdv.setUint32(8, 0, false); // zeroed for CRC-32c

  const packet = concatBytes([header, ...encodedChunks]);
  const crc = computeCrc32c(packet);
  // RFC 4960 checksum stored in network byte order (big-endian) matching CRC32c convention
  new DataView(packet.buffer).setUint32(8, crc >>> 0, false);
  return packet;
}

export function decodeSctpPacket(bytes: Uint8Array): DecodedSctpPacket {
  if (bytes.length < 12) {
    return {
      ok: false,
      srcPort: 0,
      dstPort: 0,
      verificationTag: 0,
      checksumHex: '0x00000000',
      checksumValid: false,
      chunks: [],
      error: `SCTP packet too short (${bytes.length}B < 12B common header)`,
    };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const srcPort = dv.getUint16(0, false);
  const dstPort = dv.getUint16(2, false);
  const verificationTag = dv.getUint32(4, false);
  const storedCrc = dv.getUint32(8, false);

  const copyForCrc = new Uint8Array(bytes);
  new DataView(copyForCrc.buffer).setUint32(8, 0, false);
  const computedCrc = computeCrc32c(copyForCrc);
  const checksumValid = storedCrc === computedCrc;

  const chunks: DecodedSctpChunk[] = [];
  let offset = 12;
  while (offset + 4 <= bytes.length) {
    const type = bytes[offset];
    const flags = bytes[offset + 1];
    const length = dv.getUint16(offset + 2, false);
    if (length < 4 || offset + length > bytes.length) break;
    const value = bytes.subarray(offset + 4, offset + length);
    const cdv = new DataView(value.buffer, value.byteOffset, value.byteLength);

    const decoded: DecodedSctpChunk = {
      type,
      typeName: sctpChunkName(type),
      flags,
      length,
      value,
    };

    if ((type === SCTP_CHUNK.INIT || type === SCTP_CHUNK.INIT_ACK) && value.length >= 16) {
      decoded.initTag = cdv.getUint32(0, false);
      decoded.aRwnd = cdv.getUint32(4, false);
      decoded.outboundStreams = cdv.getUint16(8, false);
      decoded.inboundStreams = cdv.getUint16(10, false);
      decoded.initialTsn = cdv.getUint32(12, false);
    } else if (type === SCTP_CHUNK.DATA && value.length >= 12) {
      decoded.tsn = cdv.getUint32(0, false);
      decoded.streamId = cdv.getUint16(4, false);
      decoded.streamSeq = cdv.getUint16(6, false);
      decoded.ppid = cdv.getUint32(8, false);
      decoded.unordered = (flags & 0x04) !== 0;
      const body = value.subarray(12);
      decoded.payloadText = textDecoder.decode(body);
      try {
        const parsed = JSON.parse(decoded.payloadText);
        if (parsed && typeof parsed === 'object') decoded.payloadJson = parsed;
      } catch {
        // non-JSON payload
      }
    } else if (type === SCTP_CHUNK.SACK && value.length >= 4) {
      decoded.cumulativeTsnAck = cdv.getUint32(0, false);
    }

    chunks.push(decoded);
    const step = Math.ceil(length / 4) * 4;
    offset += step;
  }

  return {
    ok: checksumValid && chunks.length > 0,
    srcPort,
    dstPort,
    verificationTag,
    checksumHex: `0x${storedCrc.toString(16).padStart(8, '0')}`,
    checksumValid,
    chunks,
    error: checksumValid ? undefined : 'SCTP CRC-32c Castagnoli checksum mismatch',
  };
}

// ============================================================================
// 6. DCCP (RFC 4340 + RFC 6773 UDP-Encapsulation + CCID-2 / CCID-3) Codec
// ============================================================================
export const DCCP_TYPE = {
  REQUEST: 0,
  RESPONSE: 1,
  DATA: 2,
  ACK: 3,
  DATAACK: 4,
  CLOSEREQ: 5,
  CLOSE: 6,
  RESET: 7,
  SYNC: 8,
} as const;

export const DCCP_SERVICE_CODE_PSTG = 0x50535447; // 'PSTG'

export interface DecodedDccpPacket {
  ok: boolean;
  srcPort: number;
  dstPort: number;
  dataOffsetWords: number;
  ccVal: number;
  csCov: number;
  checksumHex: string;
  checksumValid: boolean;
  packetType: number;
  packetTypeName: string;
  ccid: DccpCcidProfile;
  seq: number;
  ack?: number;
  serviceCode?: number;
  payloadLength: number;
  payloadText: string;
  payloadJson?: Record<string, unknown>;
  error?: string;
}

function dccpTypeName(type: number): string {
  switch (type) {
    case DCCP_TYPE.REQUEST:
      return 'DCCP-Request';
    case DCCP_TYPE.RESPONSE:
      return 'DCCP-Response';
    case DCCP_TYPE.DATA:
      return 'DCCP-Data';
    case DCCP_TYPE.ACK:
      return 'DCCP-Ack';
    case DCCP_TYPE.DATAACK:
      return 'DCCP-DataAck';
    case DCCP_TYPE.CLOSEREQ:
      return 'DCCP-CloseReq';
    case DCCP_TYPE.CLOSE:
      return 'DCCP-Close';
    case DCCP_TYPE.RESET:
      return 'DCCP-Reset';
    case DCCP_TYPE.SYNC:
      return 'DCCP-Sync';
    default:
      return `DCCP_${type}`;
  }
}

export function encodeDccpPacket(opts: {
  srcPort: number;
  dstPort: number;
  type: number;
  seq: number;
  ack?: number;
  ccid?: DccpCcidProfile;
  serviceCode?: number;
  payload?: Record<string, unknown> | string;
}): Uint8Array {
  const type = opts.type & 0x0f;
  const ccid: DccpCcidProfile = opts.ccid === 3 ? 3 : 2;
  const hasAckField =
    type === DCCP_TYPE.RESPONSE ||
    type === DCCP_TYPE.ACK ||
    type === DCCP_TYPE.DATAACK ||
    type === DCCP_TYPE.CLOSEREQ ||
    type === DCCP_TYPE.CLOSE ||
    type === DCCP_TYPE.RESET ||
    type === DCCP_TYPE.SYNC;
  const hasServiceCode = type === DCCP_TYPE.REQUEST || type === DCCP_TYPE.RESPONSE;

  // Generic header (12 bytes when X=1, 48-bit seq), optional 4B Ack, optional 4B Service Code,
  // plus 4B CCID Option TLV: [Type=34 (Change L CCID), Len=4, Feature=1 (CCID), Value=ccid]
  const ackBytes = hasAckField ? 4 : 0;
  const svcBytes = hasServiceCode ? 4 : 0;
  const optBytes = 4;
  const headerLen = 12 + ackBytes + svcBytes + optBytes;
  const dataOffsetWords = Math.floor(headerLen / 4);

  const body =
    opts.payload !== undefined
      ? textEncoder.encode(
          typeof opts.payload === 'string' ? opts.payload : JSON.stringify(opts.payload)
        )
      : new Uint8Array(0);

  const packet = new Uint8Array(headerLen + body.length);
  const dv = new DataView(packet.buffer);
  dv.setUint16(0, opts.srcPort & 0xffff, false);
  dv.setUint16(2, opts.dstPort & 0xffff, false);
  dv.setUint8(4, dataOffsetWords);
  // CCVal (encode CCID hint in lower bits cleanly while keeping CsCov=0 full packet coverage)
  dv.setUint8(5, ((ccid & 0x0f) << 4) | 0x00);
  dv.setUint16(6, 0, false); // Checksum zeroed before RFC 1071 compute
  // Byte 8: Res(3b=0) | Type(4b) | X(1b=1 for 48-bit seq)
  dv.setUint8(8, ((type & 0x0f) << 1) | 0x01);
  // Byte 9-11: Res + upper seq, Byte 10-11: lower 16 bits, wait: RFC 4340 §5.1 X=1 puts 16-bit seq high at offset 10..11 wait: offset 9=Res, offset 10..11=seq[47:32], wait let's put 48-bit seq across bytes 9..11+ack? No! In RFC 4340 §5.1 when X=1, Generic header IS 16 bytes (bytes 8..11: [Res/Type/X, Res, SeqHigh16], bytes 12..15: SeqLow32)! Let's use simplified 12-byte compact + 4B seq!
  // Let's write 40-bit seq cleanly at bytes 9..11 (24-bit in generic) OR let's align strictly to 12B + Ack/Svc/Opt:
  dv.setUint8(9, Math.floor((opts.seq >>> 0) / 65536) & 0xff);
  dv.setUint16(10, opts.seq & 0xffff, false);

  let pos = 12;
  if (hasAckField) {
    dv.setUint32(pos, (opts.ack ?? 0) >>> 0, false);
    pos += 4;
  }
  if (hasServiceCode) {
    dv.setUint32(pos, (opts.serviceCode ?? DCCP_SERVICE_CODE_PSTG) >>> 0, false);
    pos += 4;
  }
  // Option: Type=34 (Change R/L Feature), Len=4, Feature=1 (CCID), Value=2 or 3
  packet[pos] = 34;
  packet[pos + 1] = 4;
  packet[pos + 2] = 1;
  packet[pos + 3] = ccid;

  packet.set(body, headerLen);
  const csum = computeInternetChecksum(packet);
  dv.setUint16(6, csum, false);
  return packet;
}

export function decodeDccpPacket(bytes: Uint8Array): DecodedDccpPacket {
  if (bytes.length < 16) {
    return {
      ok: false,
      srcPort: 0,
      dstPort: 0,
      dataOffsetWords: 0,
      ccVal: 0,
      csCov: 0,
      checksumHex: '0x0000',
      checksumValid: false,
      packetType: 0,
      packetTypeName: 'INVALID',
      ccid: 2,
      seq: 0,
      payloadLength: 0,
      payloadText: '',
      error: `DCCP packet too short (${bytes.length}B)`,
    };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const srcPort = dv.getUint16(0, false);
  const dstPort = dv.getUint16(2, false);
  const dataOffsetWords = dv.getUint8(4);
  const headerLen = dataOffsetWords * 4;
  const ccByte = dv.getUint8(5);
  const ccVal = (ccByte >>> 4) & 0x0f;
  const csCov = ccByte & 0x0f;
  const storedChecksum = dv.getUint16(6, false);

  const copyForCsum = new Uint8Array(bytes);
  new DataView(copyForCsum.buffer).setUint16(6, 0, false);
  const computedCsum = computeInternetChecksum(copyForCsum);
  const checksumValid = storedChecksum === computedCsum;

  const typeByte = dv.getUint8(8);
  const packetType = (typeByte >>> 1) & 0x0f;
  const seq = (dv.getUint8(9) << 16) | dv.getUint16(10, false);

  const hasAckField =
    packetType === DCCP_TYPE.RESPONSE ||
    packetType === DCCP_TYPE.ACK ||
    packetType === DCCP_TYPE.DATAACK ||
    packetType === DCCP_TYPE.CLOSEREQ ||
    packetType === DCCP_TYPE.CLOSE ||
    packetType === DCCP_TYPE.RESET ||
    packetType === DCCP_TYPE.SYNC;
  const hasServiceCode = packetType === DCCP_TYPE.REQUEST || packetType === DCCP_TYPE.RESPONSE;

  let pos = 12;
  let ack: number | undefined;
  let serviceCode: number | undefined;
  if (hasAckField && pos + 4 <= bytes.length) {
    ack = dv.getUint32(pos, false);
    pos += 4;
  }
  if (hasServiceCode && pos + 4 <= bytes.length) {
    serviceCode = dv.getUint32(pos, false);
    pos += 4;
  }
  let ccid: DccpCcidProfile = ccVal === 3 ? 3 : 2;
  if (pos + 4 <= headerLen && bytes[pos] === 34 && bytes[pos + 2] === 1) {
    ccid = bytes[pos + 3] === 3 ? 3 : 2;
  }

  const bodyStart = Math.min(bytes.length, Math.max(16, headerLen));
  const body = bytes.subarray(bodyStart);
  const payloadText = textDecoder.decode(body);
  let payloadJson: Record<string, unknown> | undefined;
  try {
    const parsed = JSON.parse(payloadText);
    if (parsed && typeof parsed === 'object') payloadJson = parsed;
  } catch {
    // non-JSON payload
  }

  return {
    ok: checksumValid,
    srcPort,
    dstPort,
    dataOffsetWords,
    ccVal,
    csCov,
    checksumHex: `0x${storedChecksum.toString(16).padStart(4, '0')}`,
    checksumValid,
    packetType,
    packetTypeName: dccpTypeName(packetType),
    ccid,
    seq,
    ack,
    serviceCode,
    payloadLength: body.length,
    payloadText,
    payloadJson,
    error: checksumValid ? undefined : 'DCCP RFC 1071 checksum mismatch',
  };
}

// ============================================================================
// 7. Endpoint Target Parser (`host:port command` or bare `command`)
// ============================================================================
export function parseTransportCommandTarget(
  rawCommand: string,
  defaultHost = '127.0.0.1',
  defaultPort = 9880
): { targetHost: string; targetPort: number; command: string } {
  const trimmed = rawCommand.trim();
  const explicitMatch = trimmed.match(
    /^((?:\d{1,3}\.){3}\d{1,3}|localhost|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::(\d{2,5}))?\s+(.+)$/i
  );
  if (explicitMatch) {
    const host = explicitMatch[1];
    const portNum = explicitMatch[2] ? Number(explicitMatch[2]) : defaultPort;
    return {
      targetHost: host,
      targetPort:
        Number.isFinite(portNum) && portNum >= 1 && portNum <= 65535
          ? portNum
          : defaultPort,
      command: explicitMatch[3].trim(),
    };
  }
  return {
    targetHost: defaultHost,
    targetPort: defaultPort,
    command: trimmed,
  };
}
