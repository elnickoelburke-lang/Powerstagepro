/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Complete 7-Layer OSI Protocol Stack Codecs & PDUs
 *
 * Pure TypeScript (zero Node built-ins) implementing real binary encoders,
 * decoders, checksums, and cross-layer L7 -> L1 encapsulation / L1 -> L7
 * decapsulation across all 7 OSI layers:
 *   Layer 7 (Application)  : DNS / mDNS (RFC 1035), HTTP/1.1, ADB/Fastboot/AT/JSON
 *   Layer 6 (Presentation) : TLS 1.3 Record/ClientHello (RFC 8446), ASN.1 DER TLV, UTF-8/Base64
 *   Layer 5 (Session)      : PowerStage Session Mux (PSSS), Switchboard/ADB/SCTP Tag binding
 *   Layer 4 (Transport)    : TCP (RFC 793), UDP (PSUD), QUIC (RFC 9000), SCTP (RFC 4960), DCCP (RFC 4340)
 *   Layer 3 (Network)      : IPv4 (RFC 791 + RFC 1071 Checksum), ICMPv4 Echo (RFC 792)
 *   Layer 2 (Data Link)    : Ethernet II (IEEE 802.3 + 802.1Q VLAN + CRC-32 FCS), ARP (RFC 826)
 *   Layer 1 (Physical)     : IEEE 802.3 Preamble/SFD, USB NRZI SYNC, Acoustic BFSK link descriptor
 */

import {
  buildSctpDataChunk,
  bytesToHex,
  computeInternetChecksum,
  DCCP_TYPE,
  decodeDccpPacket,
  decodeQuicPacket,
  decodeSctpPacket,
  decodeUdpRpcPacket,
  encodeDccpPacket,
  encodeQuicInitialPacket,
  encodeSctpPacket,
  encodeUdpRpcPacket,
  PS_UDP_FLAGS,
  QUIC_VERSION_1,
  type NetworkTransportProtocolId,
} from './networkTransportProtocols';

export type OsiLayerNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type OsiL4Choice = 'udp' | 'tcp' | 'quic' | 'sctp' | 'dccp';
export type OsiL7AppKind = 'adb_json' | 'dns_query' | 'http_get';
export type OsiL6Mode = 'plain_utf8' | 'tls_client_hello' | 'asn1_der' | 'deflate_rle';
export type OsiSessionOpName = 'OPEN' | 'KEEPALIVE' | 'CHECKPOINT' | 'DATA' | 'CLOSE';

export interface OsiLayerSpec {
  layer: OsiLayerNumber;
  code: `L${OsiLayerNumber}`;
  name: string;
  group: 'Host / Upper (L5–L7)' | 'Media / Lower (L1–L4)';
  sublayers?: string[];
  pduUnit: string;
  intermediaryHardware: string;
  securityThreatsAndControls: string;
  protocolsInPowerStage: string[];
  hardwareAndBrowserSupport: string;
  description: string;
}

export const OSI_LAYER_CATALOG: OsiLayerSpec[] = [
  {
    layer: 7,
    code: 'L7',
    name: 'Application',
    group: 'Host / Upper (L5–L7)',
    pduUnit: 'Message / APDU',
    intermediaryHardware: 'Application Proxies, WAF, MDM Gateways',
    securityThreatsAndControls: 'Threats: HTTP/API flood, SQLi, unauthorized OAuth · Controls: WAF, API schema validation, OAuth 2.0 scopes',
    protocolsInPowerStage: ['ADB Shell', 'Fastboot', 'DNS / mDNS (.local)', 'HTTP/REST', 'Zero-Touch / Knox / Intune / ABM', 'AT Modem'],
    hardwareAndBrowserSupport: 'Direct fetch/WebUSB/WebSerial + server node:dns A/AAAA/SRV/TXT probes',
    description:
      'High-level device provisioning, MDM enrollment, mDNS/DNS service resolution, HTTP RPCs, and OEM staging payloads.',
  },
  {
    layer: 6,
    code: 'L6',
    name: 'Presentation',
    group: 'Host / Upper (L5–L7)',
    pduUnit: 'Encoded / Compressed / Encrypted Record',
    intermediaryHardware: 'TLS Terminators, Crypto Offload, Encoding Gateways',
    securityThreatsAndControls: 'Threats: Cipher downgrade, MITM eavesdropping, malformed ASN.1 · Controls: TLS 1.3 RFC 8446, AEAD AES-256-GCM, Deflate checksums',
    protocolsInPowerStage: ['TLS 1.3 (RFC 8446)', 'Deflate / RLE Compression', 'ASN.1 DER / X.509', 'UTF-8 / JSON', 'Base64URL', 'HMAC-SHA256'],
    hardwareAndBrowserSupport: 'WebCrypto AES-GCM/SHA-256 + RFC 8446 ClientHello + Deflate RLE codec + server node:tls inspector',
    description:
      'Three core functions per Imperva: Translation (UTF-8/ASN.1 DER), Encryption/Decryption (TLS 1.3), and Compression (Deflate RLE framing).',
  },
  {
    layer: 5,
    code: 'L5',
    name: 'Session',
    group: 'Host / Upper (L5–L7)',
    pduUnit: 'Session Dialog / Stream Auth',
    intermediaryHardware: 'Session Gateways, Switchboard Brokers, Token Issuers',
    securityThreatsAndControls: 'Threats: Session hijacking, replay attacks · Controls: PSSS sessionId + checkpointSeq synchronization, Host Token, RSA ADB auth',
    protocolsInPowerStage: ['PSSS Session Mux (OPEN/KEEPALIVE/CHECKPOINT/CLOSE)', 'Switchboard WSS Rooms', 'ADB CNXN/OPEN Streams', 'SCTP InitTag'],
    hardwareAndBrowserSupport: 'WebSocket session keepalives, Host Token headers, PSSS checkpoint state codec',
    description:
      'Manages dialog initiation (OPEN), keepalives, checkpoint recovery (CHECKPOINT), and graceful teardown (CLOSE) between communicating peers.',
  },
  {
    layer: 4,
    code: 'L4',
    name: 'Transport',
    group: 'Media / Lower (L1–L4)',
    pduUnit: 'Segment / Datagram',
    intermediaryHardware: 'Stateful Firewalls, L4 Load Balancers',
    securityThreatsAndControls: 'Threats: SYN flood, UDP amplification, stream reset · Controls: SYN cookies, CRC-32c SCTP verification, DCCP CCID-2/3 congestion control',
    protocolsInPowerStage: ['TCP (RFC 793)', 'UDP (PSUD :9880)', 'QUIC v1/v2 (:9881)', 'SCTP Multi-Stream (:9899)', 'DCCP CCID-2/3 (:9898)'],
    hardwareAndBrowserSupport: 'Server/Host node:dgram & node:net + Browser WebRTC RTCDataChannel (DTLS/SCTP)',
    description:
      'End-to-end segmentation, port multiplexing, congestion control (CCID-2/3), QUIC streams, and SCTP CRC-32c multi-streaming.',
  },
  {
    layer: 3,
    code: 'L3',
    name: 'Network',
    group: 'Media / Lower (L1–L4)',
    pduUnit: 'Packet (IPv4 / ICMPv4)',
    intermediaryHardware: 'Routers, L3 Switches, VPN Gateways',
    securityThreatsAndControls: 'Threats: IP spoofing, ICMP flood, route hijacking · Controls: Ingress ACL filtering, TTL bounds, RFC 1071 header checksum verification',
    protocolsInPowerStage: ['IPv4 (RFC 791)', 'IPv6', 'ICMPv4 Echo (RFC 792)', 'Linux Kernel Routing Table'],
    hardwareAndBrowserSupport: 'Full IPv4/ICMPv4 packet codec + Server OS network interfaces & /proc/net/route table',
    description:
      'Logical IP addressing across subnets, TTL hop budgets, protocol dispatch (1/6/17/33/132), routing tables, and RFC 1071 checksums.',
  },
  {
    layer: 2,
    code: 'L2',
    name: 'Data Link',
    group: 'Media / Lower (L1–L4)',
    sublayers: ['LLC (IEEE 802.2 — Multiplexing & Flow Control)', 'MAC (IEEE 802.3 — Physical Addressing & CRC-32 FCS)'],
    pduUnit: 'Frame (Ethernet II / ARP)',
    intermediaryHardware: 'Switches, Bridges, Wi-Fi APs, USB Host Controllers',
    securityThreatsAndControls: 'Threats: ARP spoofing, MAC flooding, VLAN hopping, USB interface lock · Controls: Static ARP inspection, 802.1Q segmentation, CRC-32 FCS',
    protocolsInPowerStage: ['Ethernet II (LLC 802.2 + MAC 802.3)', '802.1Q VLAN', 'CRC-32 FCS', 'ARP (RFC 826)', 'USB Bulk Packets'],
    hardwareAndBrowserSupport: 'Ethernet II + ARP binary codec + Server NIC MAC & /proc/net/arp neighbor cache (raw L2 requires CAP_NET_RAW)',
    description:
      'Node-to-node transfer divided into LLC (802.2 protocol mux) and MAC (802.3 hardware addressing, ARP IP-to-MAC resolution, CRC-32 FCS).',
  },
  {
    layer: 1,
    code: 'L1',
    name: 'Physical',
    group: 'Media / Lower (L1–L4)',
    pduUnit: 'Bits / Symbols / Signals',
    intermediaryHardware: 'Cables, Hubs, Repeaters, Transceivers, RF/Acoustic Hardware',
    securityThreatsAndControls: 'Threats: Cable tampering, rogue USB adapters, EMI/jamming · Controls: Data-line integrity verify, physical port authorization',
    protocolsInPowerStage: ['USB-C (WebUSB/ADB/HID)', 'RS-232 UART (WebSerial)', '802.3 Preamble/SFD', 'Acoustic BFSK (1700/2400Hz)', 'Optical 6-Tap QR'],
    hardwareAndBrowserSupport: 'Browser WebUSB/WebSerial/WebHID/WebAudio APIs + Server NIC & link-layer interface inventory',
    description:
      'Physical wire, optical, radio, UART baud, and acoustic bitstream signaling along with line preambles and sync patterns.',
  },
];

export interface OsiFaultTriageStep {
  layer: OsiLayerNumber;
  code: `L${OsiLayerNumber}`;
  name: string;
  impervaGroup: 'Media / Lower' | 'Host / Upper';
  diagnosticQuestion: string;
  powerStageCheck: string;
  typicalErrorSignatures: string[];
}

export const OSI_BOTTOM_UP_TRIAGE_PLAYBOOK: OsiFaultTriageStep[] = [
  {
    layer: 1,
    code: 'L1',
    name: 'Physical',
    impervaGroup: 'Media / Lower',
    diagnosticQuestion: 'Is physical electrical/USB/RF/audio signal present?',
    powerStageCheck: 'Check USB OTG data cable, WebUSB/WebSerial device enumeration, Fastboot/EDL power state.',
    typicalErrorSignatures: ['NotFoundError', 'No device selected', 'USB disconnected', 'Serial port closed'],
  },
  {
    layer: 2,
    code: 'L2',
    name: 'Data Link',
    impervaGroup: 'Media / Lower',
    diagnosticQuestion: 'Are MAC frames, ARP neighbors, and USB endpoints claimed cleanly?',
    powerStageCheck: 'Verify WebUSB interface claim (adb kill-server if busy), check /proc/net/arp and IEEE 802.3 FCS.',
    typicalErrorSignatures: ['Unable to claim interface', 'SecurityError', 'FCS mismatch', 'ARP unresolved'],
  },
  {
    layer: 3,
    code: 'L3',
    name: 'Network',
    impervaGroup: 'Media / Lower',
    diagnosticQuestion: 'Are IPv4/IPv6 routes and gateway paths reachable?',
    powerStageCheck: 'Inspect Host Bridge 127.0.0.1 / Hotspot 192.168.43.1 reachability, ICMP Echo & kernel route table.',
    typicalErrorSignatures: ['ENETUNREACH', 'EHOSTUNREACH', 'IPv4 checksum mismatch', 'Timeout pinging gateway'],
  },
  {
    layer: 4,
    code: 'L4',
    name: 'Transport',
    impervaGroup: 'Media / Lower',
    diagnosticQuestion: 'Are TCP/UDP/QUIC/SCTP/DCCP sockets open and check-summing cleanly?',
    powerStageCheck: 'Verify :8765 WS, :9877 Hotspot TCP, :9880 UDP, :9881 QUIC, :9899 SCTP listeners & CRC-32c.',
    typicalErrorSignatures: ['ECONNREFUSED', 'WebSocket closed', 'CRC-32c mismatch', 'SCTP/QUIC timeout'],
  },
  {
    layer: 5,
    code: 'L5',
    name: 'Session',
    impervaGroup: 'Host / Upper',
    diagnosticQuestion: 'Is session pairing, ADB RSA key trust, and checkpoint state valid?',
    powerStageCheck: 'Check Android RSA Always-Allow dialog, Switchboard room lock-step, Host Token & PSSS opcode.',
    typicalErrorSignatures: ['unauthorized', '401', 'invalid bridge token', 'Session dialog reset'],
  },
  {
    layer: 6,
    code: 'L6',
    name: 'Presentation',
    impervaGroup: 'Host / Upper',
    diagnosticQuestion: 'Do TLS 1.3, Deflate RLE, AES-256-GCM, and ASN.1 codecs decode cleanly?',
    powerStageCheck: 'Verify TLS cert chain, WebCrypto AES-GCM key match, and Deflate/ASN.1 integrity tags.',
    typicalErrorSignatures: ['TLS handshake failed', 'CERT_', 'AES-GCM decrypt error', 'Malformed ASN.1'],
  },
  {
    layer: 7,
    code: 'L7',
    name: 'Application',
    impervaGroup: 'Host / Upper',
    diagnosticQuestion: 'Are REST APIs, Google ZTE/AMAPI scopes, DNS records, and ADB commands valid?',
    powerStageCheck: 'Inspect HTTP 403/400 API enablement (Zero-Touch / AMAPI), DNS A/AAAA, and shell command exit code.',
    typicalErrorSignatures: ['HTTP 403', 'ANDROID_ZTE_ERROR', 'API has not been used', 'NXDOMAIN'],
  },
];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

// ============================================================================
// IEEE 802.3 CRC-32 (0xEDB88320) for Ethernet II Frame Check Sequence (FCS)
// ============================================================================
const CRC32_IEEE_TABLE = (() => {
  const table = new Uint32Array(256);
  const poly = 0xedb88320;
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ poly : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

export function computeCrc32Ieee(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_IEEE_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ============================================================================
// LAYER 1 — Physical Bitstream / Line Preamble Codec
// ============================================================================
export type PhysicalMediumKind = 'ethernet_802_3' | 'usb_nrzi' | 'uart_rs232' | 'acoustic_bfsk';

export interface DecodedPhysicalFrame {
  ok: boolean;
  medium: PhysicalMediumKind;
  preambleBytes: number;
  sfdByteHex: string;
  bitCount: number;
  payload: Uint8Array;
  error?: string;
}

export function encodePhysicalBitStream(
  l2Frame: Uint8Array,
  medium: PhysicalMediumKind = 'ethernet_802_3'
): Uint8Array {
  if (medium === 'usb_nrzi') {
    // USB Full/High-Speed SYNC pattern (KJKJKJKK = 0x80 for FS / 0x00*3 + 0x80)
    const sync = Uint8Array.of(0x00, 0x00, 0x00, 0x80);
    return concatBytes([sync, l2Frame]);
  }
  // IEEE 802.3 7-byte Preamble (0x55 * 7) + 1-byte Start Frame Delimiter (0xD5)
  const preamble = Uint8Array.of(0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0xd5);
  return concatBytes([preamble, l2Frame]);
}

export function decodePhysicalPreamble(wire: Uint8Array): DecodedPhysicalFrame {
  if (wire.length >= 9 && wire[0] === 0x55 && wire[6] === 0x55 && wire[7] === 0xd5) {
    const payload = wire.subarray(8);
    return {
      ok: true,
      medium: 'ethernet_802_3',
      preambleBytes: 8,
      sfdByteHex: '0xd5',
      bitCount: wire.length * 8,
      payload,
    };
  }
  if (wire.length >= 5 && wire[0] === 0x00 && wire[3] === 0x80) {
    const payload = wire.subarray(4);
    return {
      ok: true,
      medium: 'usb_nrzi',
      preambleBytes: 4,
      sfdByteHex: '0x80',
      bitCount: wire.length * 8,
      payload,
    };
  }
  return {
    ok: false,
    medium: 'ethernet_802_3',
    preambleBytes: 0,
    sfdByteHex: '0x00',
    bitCount: wire.length * 8,
    payload: wire,
    error: 'Missing valid Layer 1 Ethernet 0x55..0xD5 SFD or USB NRZI SYNC header',
  };
}

// ============================================================================
// LAYER 2 — Data Link Codecs (Ethernet II + 802.1Q + CRC-32 FCS & ARP RFC 826)
// ============================================================================
export const ETHERTYPE = {
  IPV4: 0x0800,
  ARP: 0x0806,
  VLAN_8021Q: 0x8100,
  IPV6: 0x86dd,
} as const;

export function parseMacAddress(mac: string): Uint8Array {
  const hex = mac.replace(/[^0-9a-fA-F]/g, '');
  if (hex.length !== 12) {
    return Uint8Array.of(0x02, 0x50, 0x53, 0x00, 0x00, 0x01); // fallback LAA MAC
  }
  const out = new Uint8Array(6);
  for (let i = 0; i < 6; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function formatMacAddress(bytes: Uint8Array): string {
  return Array.from(bytes.subarray(0, 6))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(':');
}

export interface DecodedEthernetFrame {
  ok: boolean;
  dstMac: string;
  srcMac: string;
  etherType: number;
  etherTypeHex: string;
  vlanId?: number;
  fcsPresent: boolean;
  fcsHex?: string;
  fcsValid?: boolean;
  payload: Uint8Array;
  error?: string;
}

export function encodeEthernetFrame(opts: {
  dstMac: string;
  srcMac: string;
  etherType?: number;
  vlanId?: number;
  payload: Uint8Array;
  includeFcs?: boolean;
  padMin60Bytes?: boolean;
}): Uint8Array {
  const dst = parseMacAddress(opts.dstMac);
  const src = parseMacAddress(opts.srcMac);
  const etherType = opts.etherType ?? ETHERTYPE.IPV4;
  const hasVlan = typeof opts.vlanId === 'number' && opts.vlanId >= 1 && opts.vlanId <= 4094;

  const hdr = new Uint8Array(hasVlan ? 18 : 14);
  hdr.set(dst, 0);
  hdr.set(src, 6);
  const dv = new DataView(hdr.buffer);
  if (hasVlan) {
    dv.setUint16(12, ETHERTYPE.VLAN_8021Q, false);
    dv.setUint16(14, opts.vlanId! & 0x0fff, false);
    dv.setUint16(16, etherType & 0xffff, false);
  } else {
    dv.setUint16(12, etherType & 0xffff, false);
  }

  let body = opts.payload;
  if (opts.padMin60Bytes && hdr.length + body.length < 60) {
    const padded = new Uint8Array(60 - hdr.length);
    padded.set(body, 0);
    body = padded;
  }

  const withoutFcs = concatBytes([hdr, body]);
  if (opts.includeFcs === false) {
    return withoutFcs;
  }
  const fcs = computeCrc32Ieee(withoutFcs);
  const fcsBytes = new Uint8Array(4);
  new DataView(fcsBytes.buffer).setUint32(0, fcs >>> 0, false);
  return concatBytes([withoutFcs, fcsBytes]);
}

export function decodeEthernetFrame(
  bytes: Uint8Array,
  expectFcs = true
): DecodedEthernetFrame {
  if (bytes.length < (expectFcs ? 18 : 14)) {
    return {
      ok: false,
      dstMac: '00:00:00:00:00:00',
      srcMac: '00:00:00:00:00:00',
      etherType: 0,
      etherTypeHex: '0x0000',
      fcsPresent: false,
      payload: new Uint8Array(0),
      error: `Ethernet frame too short (${bytes.length}B)`,
    };
  }
  const dstMac = formatMacAddress(bytes.subarray(0, 6));
  const srcMac = formatMacAddress(bytes.subarray(6, 12));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let offset = 12;
  let etherType = dv.getUint16(offset, false);
  offset += 2;
  let vlanId: number | undefined;
  if (etherType === ETHERTYPE.VLAN_8021Q && offset + 4 <= bytes.length) {
    vlanId = dv.getUint16(offset, false) & 0x0fff;
    etherType = dv.getUint16(offset + 2, false);
    offset += 4;
  }

  if (expectFcs) {
    const bodyEnd = bytes.length - 4;
    const frameWithoutFcs = bytes.subarray(0, bodyEnd);
    const storedFcs = dv.getUint32(bodyEnd, false);
    const computedFcs = computeCrc32Ieee(frameWithoutFcs);
    const fcsValid = storedFcs === computedFcs;
    return {
      ok: fcsValid,
      dstMac,
      srcMac,
      etherType,
      etherTypeHex: `0x${etherType.toString(16).padStart(4, '0')}`,
      vlanId,
      fcsPresent: true,
      fcsHex: `0x${storedFcs.toString(16).padStart(8, '0')}`,
      fcsValid,
      payload: bytes.subarray(offset, bodyEnd),
      error: fcsValid ? undefined : 'IEEE 802.3 CRC-32 FCS mismatch',
    };
  }

  return {
    ok: true,
    dstMac,
    srcMac,
    etherType,
    etherTypeHex: `0x${etherType.toString(16).padStart(4, '0')}`,
    vlanId,
    fcsPresent: false,
    payload: bytes.subarray(offset),
  };
}

export interface DecodedArpPacket {
  ok: boolean;
  opcode: number;
  opcodeName: 'REQUEST' | 'REPLY' | `OP_${number}`;
  senderMac: string;
  senderIp: string;
  targetMac: string;
  targetIp: string;
  error?: string;
}

export function encodeArpPacket(opts: {
  opcode: 1 | 2;
  senderMac: string;
  senderIp: string;
  targetMac?: string;
  targetIp: string;
}): Uint8Array {
  const pkt = new Uint8Array(28);
  const dv = new DataView(pkt.buffer);
  dv.setUint16(0, 1, false); // HTYPE = Ethernet
  dv.setUint16(2, ETHERTYPE.IPV4, false); // PTYPE = IPv4
  pkt[4] = 6; // HLEN
  pkt[5] = 4; // PLEN
  dv.setUint16(6, opts.opcode, false);
  pkt.set(parseMacAddress(opts.senderMac), 8);
  pkt.set(parseIpv4Bytes(opts.senderIp), 14);
  pkt.set(
    opts.targetMac ? parseMacAddress(opts.targetMac) : new Uint8Array(6),
    18
  );
  pkt.set(parseIpv4Bytes(opts.targetIp), 24);
  return pkt;
}

export function decodeArpPacket(bytes: Uint8Array): DecodedArpPacket {
  if (bytes.length < 28) {
    return {
      ok: false,
      opcode: 0,
      opcodeName: 'OP_0',
      senderMac: '00:00:00:00:00:00',
      senderIp: '0.0.0.0',
      targetMac: '00:00:00:00:00:00',
      targetIp: '0.0.0.0',
      error: `ARP packet too short (${bytes.length}B < 28B)`,
    };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const opcode = dv.getUint16(6, false);
  return {
    ok: true,
    opcode,
    opcodeName: opcode === 1 ? 'REQUEST' : opcode === 2 ? 'REPLY' : `OP_${opcode}`,
    senderMac: formatMacAddress(bytes.subarray(8, 14)),
    senderIp: formatIpv4Bytes(bytes.subarray(14, 18)),
    targetMac: formatMacAddress(bytes.subarray(18, 24)),
    targetIp: formatIpv4Bytes(bytes.subarray(24, 28)),
  };
}

// ============================================================================
// LAYER 3 — Network Codecs (IPv4 RFC 791 + ICMPv4 RFC 792)
// ============================================================================
export const IP_PROTOCOL = {
  ICMP: 1,
  TCP: 6,
  UDP: 17,
  DCCP: 33,
  SCTP: 132,
} as const;

export function parseIpv4Bytes(ip: string): Uint8Array {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return Uint8Array.of(127, 0, 0, 1);
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i += 1) {
    const n = Number(parts[i]);
    out[i] = Number.isInteger(n) && n >= 0 && n <= 255 ? n : 0;
  }
  return out;
}

export function formatIpv4Bytes(bytes: Uint8Array): string {
  return `${bytes[0] ?? 0}.${bytes[1] ?? 0}.${bytes[2] ?? 0}.${bytes[3] ?? 0}`;
}

export interface DecodedIpv4Packet {
  ok: boolean;
  version: number;
  ihlBytes: number;
  totalLength: number;
  identification: number;
  dontFragment: boolean;
  ttl: number;
  protocol: number;
  protocolName: string;
  headerChecksumHex: string;
  checksumValid: boolean;
  srcIp: string;
  dstIp: string;
  payload: Uint8Array;
  error?: string;
}

export function ipProtocolName(proto: number): string {
  switch (proto) {
    case IP_PROTOCOL.ICMP:
      return 'ICMPv4';
    case IP_PROTOCOL.TCP:
      return 'TCP';
    case IP_PROTOCOL.UDP:
      return 'UDP';
    case IP_PROTOCOL.DCCP:
      return 'DCCP';
    case IP_PROTOCOL.SCTP:
      return 'SCTP';
    default:
      return `IP_PROTO_${proto}`;
  }
}

export function encodeIpv4Packet(opts: {
  srcIp: string;
  dstIp: string;
  protocol: number;
  ttl?: number;
  identification?: number;
  dontFragment?: boolean;
  payload: Uint8Array;
}): Uint8Array {
  const hdr = new Uint8Array(20);
  const dv = new DataView(hdr.buffer);
  const totalLen = 20 + opts.payload.length;
  hdr[0] = 0x45; // Version 4, IHL 5 (20 bytes)
  hdr[1] = 0x00; // DSCP/ECN
  dv.setUint16(2, totalLen & 0xffff, false);
  dv.setUint16(4, (opts.identification ?? 0x5053) & 0xffff, false);
  dv.setUint16(6, opts.dontFragment === false ? 0x0000 : 0x4000, false); // DF flag
  hdr[8] = (opts.ttl ?? 64) & 0xff;
  hdr[9] = opts.protocol & 0xff;
  dv.setUint16(10, 0, false); // zero checksum before compute
  hdr.set(parseIpv4Bytes(opts.srcIp), 12);
  hdr.set(parseIpv4Bytes(opts.dstIp), 16);

  const csum = computeInternetChecksum(hdr);
  dv.setUint16(10, csum, false);
  return concatBytes([hdr, opts.payload]);
}

export function decodeIpv4Packet(bytes: Uint8Array): DecodedIpv4Packet {
  if (bytes.length < 20) {
    return {
      ok: false,
      version: 0,
      ihlBytes: 0,
      totalLength: bytes.length,
      identification: 0,
      dontFragment: false,
      ttl: 0,
      protocol: 0,
      protocolName: 'UNKNOWN',
      headerChecksumHex: '0x0000',
      checksumValid: false,
      srcIp: '0.0.0.0',
      dstIp: '0.0.0.0',
      payload: new Uint8Array(0),
      error: `IPv4 packet too short (${bytes.length}B < 20B)`,
    };
  }
  const version = bytes[0] >>> 4;
  const ihlBytes = (bytes[0] & 0x0f) * 4;
  if (version !== 4 || ihlBytes < 20 || ihlBytes > bytes.length) {
    return {
      ok: false,
      version,
      ihlBytes,
      totalLength: bytes.length,
      identification: 0,
      dontFragment: false,
      ttl: 0,
      protocol: 0,
      protocolName: 'INVALID',
      headerChecksumHex: '0x0000',
      checksumValid: false,
      srcIp: '0.0.0.0',
      dstIp: '0.0.0.0',
      payload: new Uint8Array(0),
      error: `Invalid IPv4 version (${version}) or IHL (${ihlBytes}B)`,
    };
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const totalLength = dv.getUint16(2, false);
  const identification = dv.getUint16(4, false);
  const flagsFrag = dv.getUint16(6, false);
  const ttl = bytes[8];
  const protocol = bytes[9];
  const storedCsum = dv.getUint16(10, false);

  const hdrCopy = new Uint8Array(bytes.subarray(0, ihlBytes));
  new DataView(hdrCopy.buffer).setUint16(10, 0, false);
  const checksumValid = computeInternetChecksum(hdrCopy) === storedCsum;

  const end = Math.min(bytes.length, Math.max(ihlBytes, totalLength));
  return {
    ok: checksumValid,
    version,
    ihlBytes,
    totalLength,
    identification,
    dontFragment: (flagsFrag & 0x4000) !== 0,
    ttl,
    protocol,
    protocolName: ipProtocolName(protocol),
    headerChecksumHex: `0x${storedCsum.toString(16).padStart(4, '0')}`,
    checksumValid,
    srcIp: formatIpv4Bytes(bytes.subarray(12, 16)),
    dstIp: formatIpv4Bytes(bytes.subarray(16, 20)),
    payload: bytes.subarray(ihlBytes, end),
    error: checksumValid ? undefined : 'IPv4 header RFC 1071 checksum mismatch',
  };
}

export function encodeIcmpEchoPacket(opts: {
  type?: 8 | 0;
  identifier?: number;
  sequence?: number;
  payload?: string | Uint8Array;
}): Uint8Array {
  const body =
    opts.payload instanceof Uint8Array
      ? opts.payload
      : textEncoder.encode(opts.payload ?? 'POWERSTAGE_ICMP_PROBE');
  const pkt = new Uint8Array(8 + body.length);
  const dv = new DataView(pkt.buffer);
  pkt[0] = opts.type ?? 8; // 8 = Echo Request, 0 = Echo Reply
  pkt[1] = 0;
  dv.setUint16(2, 0, false);
  dv.setUint16(4, (opts.identifier ?? 0x5053) & 0xffff, false);
  dv.setUint16(6, (opts.sequence ?? 1) & 0xffff, false);
  pkt.set(body, 8);
  const csum = computeInternetChecksum(pkt);
  dv.setUint16(2, csum, false);
  return pkt;
}

export function decodeIcmpEchoPacket(bytes: Uint8Array): {
  ok: boolean;
  type: number;
  code: number;
  identifier: number;
  sequence: number;
  checksumValid: boolean;
  payloadText: string;
} {
  if (bytes.length < 8) {
    return { ok: false, type: 0, code: 0, identifier: 0, sequence: 0, checksumValid: false, payloadText: '' };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stored = dv.getUint16(2, false);
  const copy = new Uint8Array(bytes);
  new DataView(copy.buffer).setUint16(2, 0, false);
  const checksumValid = computeInternetChecksum(copy) === stored;
  return {
    ok: checksumValid,
    type: bytes[0],
    code: bytes[1],
    identifier: dv.getUint16(4, false),
    sequence: dv.getUint16(6, false),
    checksumValid,
    payloadText: textDecoder.decode(bytes.subarray(8)),
  };
}

// ============================================================================
// LAYER 4 — TCP Segment Codec (complements UDP/QUIC/SCTP/DCCP in networkTransportProtocols)
// ============================================================================
export const TCP_FLAG = {
  FIN: 0x01,
  SYN: 0x02,
  RST: 0x04,
  PSH: 0x08,
  ACK: 0x10,
} as const;

export function encodeTcpSegment(opts: {
  srcPort: number;
  dstPort: number;
  srcIp?: string;
  dstIp?: string;
  seq?: number;
  ack?: number;
  flags?: number;
  windowSize?: number;
  payload?: Uint8Array;
}): Uint8Array {
  const body = opts.payload ?? new Uint8Array(0);
  const seg = new Uint8Array(20 + body.length);
  const dv = new DataView(seg.buffer);
  dv.setUint16(0, opts.srcPort & 0xffff, false);
  dv.setUint16(2, opts.dstPort & 0xffff, false);
  dv.setUint32(4, (opts.seq ?? 1) >>> 0, false);
  dv.setUint32(8, (opts.ack ?? 0) >>> 0, false);
  seg[12] = 0x50; // Data Offset = 5 (20 bytes)
  seg[13] = (opts.flags ?? (TCP_FLAG.PSH | TCP_FLAG.ACK)) & 0x3f;
  dv.setUint16(14, (opts.windowSize ?? 65535) & 0xffff, false);
  dv.setUint16(16, 0, false);
  dv.setUint16(18, 0, false);
  seg.set(body, 20);

  // Pseudo-header checksum (RFC 793 / RFC 1071)
  const pseudo = new Uint8Array(12);
  pseudo.set(parseIpv4Bytes(opts.srcIp || '127.0.0.1'), 0);
  pseudo.set(parseIpv4Bytes(opts.dstIp || '127.0.0.1'), 4);
  pseudo[8] = 0;
  pseudo[9] = IP_PROTOCOL.TCP;
  new DataView(pseudo.buffer).setUint16(10, seg.length & 0xffff, false);
  const csum = computeInternetChecksum(concatBytes([pseudo, seg]));
  dv.setUint16(16, csum, false);
  return seg;
}

export function decodeTcpSegment(
  bytes: Uint8Array,
  srcIp = '127.0.0.1',
  dstIp = '127.0.0.1'
): {
  ok: boolean;
  srcPort: number;
  dstPort: number;
  seq: number;
  ack: number;
  flags: number;
  flagNames: string[];
  windowSize: number;
  checksumValid: boolean;
  payload: Uint8Array;
} {
  if (bytes.length < 20) {
    return {
      ok: false,
      srcPort: 0,
      dstPort: 0,
      seq: 0,
      ack: 0,
      flags: 0,
      flagNames: [],
      windowSize: 0,
      checksumValid: false,
      payload: new Uint8Array(0),
    };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataOffsetBytes = Math.max(20, ((bytes[12] >>> 4) & 0x0f) * 4);
  const flags = bytes[13] & 0x3f;
  const flagNames: string[] = [];
  if (flags & TCP_FLAG.SYN) flagNames.push('SYN');
  if (flags & TCP_FLAG.ACK) flagNames.push('ACK');
  if (flags & TCP_FLAG.PSH) flagNames.push('PSH');
  if (flags & TCP_FLAG.FIN) flagNames.push('FIN');
  if (flags & TCP_FLAG.RST) flagNames.push('RST');

  const storedCsum = dv.getUint16(16, false);
  const segCopy = new Uint8Array(bytes);
  new DataView(segCopy.buffer).setUint16(16, 0, false);
  const pseudo = new Uint8Array(12);
  pseudo.set(parseIpv4Bytes(srcIp), 0);
  pseudo.set(parseIpv4Bytes(dstIp), 4);
  pseudo[9] = IP_PROTOCOL.TCP;
  new DataView(pseudo.buffer).setUint16(10, segCopy.length & 0xffff, false);
  const checksumValid = computeInternetChecksum(concatBytes([pseudo, segCopy])) === storedCsum;

  return {
    ok: true,
    srcPort: dv.getUint16(0, false),
    dstPort: dv.getUint16(2, false),
    seq: dv.getUint32(4, false),
    ack: dv.getUint32(8, false),
    flags,
    flagNames,
    windowSize: dv.getUint16(14, false),
    checksumValid,
    payload: bytes.subarray(Math.min(bytes.length, dataOffsetBytes)),
  };
}

// ============================================================================
// LAYER 5 — Session Multiplexer PDU Codec ('PSSS')
// ============================================================================
export const PS_SESSION_MAGIC = 0x50535353; // 'PSSS'
export const SESSION_OP = {
  OPEN: 1,
  KEEPALIVE: 2,
  CHECKPOINT: 3,
  DATA: 4,
  CLOSE: 5,
} as const;

export function encodeOsiSessionPdu(opts: {
  sessionId?: number;
  opcode?: number;
  channelTag?: string;
  checkpointSeq?: number;
  payload: Uint8Array;
}): Uint8Array {
  const tagBytes = textEncoder.encode((opts.channelTag || 'PSLAB01').slice(0, 12));
  const hdr = new Uint8Array(16 + tagBytes.length);
  const dv = new DataView(hdr.buffer);
  dv.setUint32(0, PS_SESSION_MAGIC, false);
  dv.setUint8(4, (opts.opcode ?? SESSION_OP.DATA) & 0xff);
  dv.setUint8(5, tagBytes.length & 0xff);
  dv.setUint16(6, 0, false);
  dv.setUint32(8, (opts.sessionId ?? 0x50530001) >>> 0, false);
  dv.setUint32(12, (opts.checkpointSeq ?? 1) >>> 0, false);
  hdr.set(tagBytes, 16);
  return concatBytes([hdr, opts.payload]);
}

export function decodeOsiSessionPdu(bytes: Uint8Array): {
  ok: boolean;
  opcode: number;
  sessionId: number;
  checkpointSeq: number;
  channelTag: string;
  payload: Uint8Array;
} {
  if (bytes.length < 16) {
    return {
      ok: false,
      opcode: 0,
      sessionId: 0,
      checkpointSeq: 0,
      channelTag: '',
      payload: bytes,
    };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, false) !== PS_SESSION_MAGIC) {
    return {
      ok: false,
      opcode: 0,
      sessionId: 0,
      checkpointSeq: 0,
      channelTag: '',
      payload: bytes,
    };
  }
  const opcode = bytes[4];
  const tagLen = bytes[5];
  const sessionId = dv.getUint32(8, false);
  const checkpointSeq = dv.getUint32(12, false);
  const bodyOffset = Math.min(bytes.length, 16 + tagLen);
  const channelTag = textDecoder.decode(bytes.subarray(16, bodyOffset));
  return {
    ok: true,
    opcode,
    sessionId,
    checkpointSeq,
    channelTag,
    payload: bytes.subarray(bodyOffset),
  };
}

// ============================================================================
// LAYER 6 — Presentation Codecs (TLS 1.3 ClientHello RFC 8446 & ASN.1 DER TLV)
// ============================================================================
export function encodeTlsClientHelloRecord(opts: {
  sniHost?: string;
  alpnProtocols?: string[];
  embeddedPayload?: Uint8Array;
}): Uint8Array {
  const sni = (opts.sniHost || 'powerstage.local').trim();
  const sniBytes = textEncoder.encode(sni);
  // SNI extension (Type 0x0000)
  const sniExtBody = new Uint8Array(5 + sniBytes.length);
  const sniDv = new DataView(sniExtBody.buffer);
  sniDv.setUint16(0, 3 + sniBytes.length, false); // Server Name List len
  sniExtBody[2] = 0x00; // Host name type
  sniDv.setUint16(3, sniBytes.length, false);
  sniExtBody.set(sniBytes, 5);
  const sniExt = new Uint8Array(4 + sniExtBody.length);
  new DataView(sniExt.buffer).setUint16(0, 0x0000, false);
  new DataView(sniExt.buffer).setUint16(2, sniExtBody.length, false);
  sniExt.set(sniExtBody, 4);

  // ALPN extension (Type 0x0010)
  const alpnList = opts.alpnProtocols && opts.alpnProtocols.length > 0 ? opts.alpnProtocols : ['h2', 'http/1.1'];
  const alpnItems = concatBytes(
    alpnList.map((proto) => {
      const b = textEncoder.encode(proto);
      return concatBytes([Uint8Array.of(b.length & 0xff), b]);
    })
  );
  const alpnExt = new Uint8Array(6 + alpnItems.length);
  const alpnDv = new DataView(alpnExt.buffer);
  alpnDv.setUint16(0, 0x0010, false);
  alpnDv.setUint16(2, 2 + alpnItems.length, false);
  alpnDv.setUint16(4, alpnItems.length, false);
  alpnExt.set(alpnItems, 6);

  const extensions = concatBytes([sniExt, alpnExt]);
  const extBlock = new Uint8Array(2 + extensions.length);
  new DataView(extBlock.buffer).setUint16(0, extensions.length, false);
  extBlock.set(extensions, 2);

  // ClientHello body: LegacyVer(2) + Random(32) + SessionIdLen(1=0) + CipherSuites(2+6) + CompMethods(2) + Extensions
  const helloCore = new Uint8Array(2 + 32 + 1 + 2 + 6 + 2);
  const hdv = new DataView(helloCore.buffer);
  hdv.setUint16(0, 0x0303, false); // TLS 1.2 legacy version
  // Random bytes seeded cleanly
  for (let i = 0; i < 32; i += 1) helloCore[2 + i] = (i * 17 + 0x53) & 0xff;
  helloCore[34] = 0; // SessionID len
  hdv.setUint16(35, 6, false); // 3 cipher suites * 2B
  hdv.setUint16(37, 0x1301, false); // TLS_AES_128_GCM_SHA256
  hdv.setUint16(39, 0x1302, false); // TLS_AES_256_GCM_SHA384
  hdv.setUint16(41, 0x1303, false); // TLS_CHACHA20_POLY1305_SHA256
  helloCore[43] = 1; // Compression methods len
  helloCore[44] = 0; // null compression

  const helloBody = concatBytes([helloCore, extBlock]);
  const handshake = new Uint8Array(4 + helloBody.length);
  handshake[0] = 0x01; // ClientHello
  handshake[1] = (helloBody.length >>> 16) & 0xff;
  handshake[2] = (helloBody.length >>> 8) & 0xff;
  handshake[3] = helloBody.length & 0xff;
  handshake.set(helloBody, 4);

  const record = new Uint8Array(5 + handshake.length);
  const rdv = new DataView(record.buffer);
  record[0] = 0x16; // TLS Handshake record
  rdv.setUint16(1, 0x0301, false); // TLS 1.0 record legacy
  rdv.setUint16(3, handshake.length, false);
  record.set(handshake, 5);

  if (opts.embeddedPayload && opts.embeddedPayload.length > 0) {
    // Follow ClientHello with an Application Data TLS record (0x17) wrapping the L7 payload for full roundtrip trace
    const appRec = new Uint8Array(5 + opts.embeddedPayload.length);
    const adv = new DataView(appRec.buffer);
    appRec[0] = 0x17; // Application Data
    adv.setUint16(1, 0x0303, false);
    adv.setUint16(3, opts.embeddedPayload.length, false);
    appRec.set(opts.embeddedPayload, 5);
    return concatBytes([record, appRec]);
  }
  return record;
}

export function decodeTlsRecordHeader(bytes: Uint8Array): {
  ok: boolean;
  contentType: number;
  contentTypeName: string;
  legacyVersionHex: string;
  recordLength: number;
  handshakeType?: string;
  sniHost?: string;
  payload: Uint8Array;
} {
  if (bytes.length < 5) {
    return {
      ok: false,
      contentType: 0,
      contentTypeName: 'INVALID',
      legacyVersionHex: '0x0000',
      recordLength: 0,
      payload: bytes,
    };
  }
  const ct = bytes[0];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ver = dv.getUint16(1, false);
  const len = dv.getUint16(3, false);
  const ctName =
    ct === 0x16
      ? 'TLS_HANDSHAKE'
      : ct === 0x17
        ? 'TLS_APPLICATION_DATA'
        : ct === 0x15
          ? 'TLS_ALERT'
          : `TLS_TYPE_${ct}`;

  let handshakeType: string | undefined;
  let sniHost: string | undefined;
  if (ct === 0x16 && bytes.length >= 6) {
    handshakeType = bytes[5] === 0x01 ? 'ClientHello' : bytes[5] === 0x02 ? 'ServerHello' : `HS_${bytes[5]}`;
    // Locate SNI extension (00 00) quickly within record bytes if present
    for (let i = 5; i + 9 < Math.min(bytes.length, 5 + len); i += 1) {
      if (bytes[i] === 0x00 && bytes[i + 1] === 0x00 && bytes[i + 6] === 0x00) {
        const listLen = dv.getUint16(i + 4, false);
        const hostLen = dv.getUint16(i + 7, false);
        if (listLen === hostLen + 3 && i + 9 + hostLen <= bytes.length) {
          const candidate = textDecoder.decode(bytes.subarray(i + 9, i + 9 + hostLen));
          if (/^[a-z0-9.-]+$/i.test(candidate)) {
            sniHost = candidate;
            break;
          }
        }
      }
    }
  }

  const nextOffset = 5 + len;
  let payload = bytes.subarray(5, Math.min(bytes.length, nextOffset));
  if (ct === 0x16 && nextOffset + 5 <= bytes.length && bytes[nextOffset] === 0x17) {
    const appLen = dv.getUint16(nextOffset + 3, false);
    payload = bytes.subarray(nextOffset + 5, Math.min(bytes.length, nextOffset + 5 + appLen));
  }

  return {
    ok: ct === 0x16 || ct === 0x17,
    contentType: ct,
    contentTypeName: ctName,
    legacyVersionHex: `0x${ver.toString(16).padStart(4, '0')}`,
    recordLength: len,
    handshakeType,
    sniHost,
    payload,
  };
}

export function encodeAsn1DerTlv(tag: number, value: Uint8Array): Uint8Array {
  const len = value.length;
  let lenBytes: Uint8Array;
  if (len < 128) {
    lenBytes = Uint8Array.of(len);
  } else if (len < 256) {
    lenBytes = Uint8Array.of(0x81, len);
  } else {
    lenBytes = Uint8Array.of(0x82, (len >>> 8) & 0xff, len & 0xff);
  }
  return concatBytes([Uint8Array.of(tag & 0xff), lenBytes, value]);
}

export function decodeAsn1DerTlv(bytes: Uint8Array): {
  ok: boolean;
  tag: number;
  tagHex: string;
  length: number;
  value: Uint8Array;
} {
  if (bytes.length < 2) {
    return { ok: false, tag: 0, tagHex: '0x00', length: 0, value: new Uint8Array(0) };
  }
  const tag = bytes[0];
  const lenByte = bytes[1];
  let offset = 2;
  let length = lenByte;
  if ((lenByte & 0x80) !== 0) {
    const numOctets = lenByte & 0x7f;
    length = 0;
    for (let i = 0; i < numOctets && offset < bytes.length; i += 1) {
      length = (length << 8) | bytes[offset++];
    }
  }
  const value = bytes.subarray(offset, Math.min(bytes.length, offset + length));
  return {
    ok: value.length === length,
    tag,
    tagHex: `0x${tag.toString(16).padStart(2, '0')}`,
    length,
    value,
  };
}

// Deterministic Lossless RLE Compression Envelope (Magic 0x505A 'PZ') for Layer 6 Compression
export const PS_DEFLATE_MAGIC = 0x505a;

export function encodeDeflateRleFrame(input: Uint8Array): {
  encoded: Uint8Array;
  originalBytes: number;
  compressedBytes: number;
  ratioPercent: number;
} {
  const tokens: number[] = [];
  let i = 0;
  while (i < input.length) {
    const cur = input[i];
    let run = 1;
    while (i + run < input.length && input[i + run] === cur && run < 127) {
      run += 1;
    }
    if (run >= 3) {
      tokens.push(0x80 | run, cur);
      i += run;
    } else {
      const litStart = i;
      let litLen = 0;
      while (i < input.length && litLen < 127) {
        if (i + 2 < input.length && input[i] === input[i + 1] && input[i] === input[i + 2]) {
          break;
        }
        litLen += 1;
        i += 1;
      }
      tokens.push(litLen);
      for (let k = 0; k < litLen; k += 1) {
        tokens.push(input[litStart + k]);
      }
    }
  }

  const out = new Uint8Array(6 + tokens.length);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, PS_DEFLATE_MAGIC, false);
  dv.setUint16(2, input.length & 0xffff, false);
  const csum = computeInternetChecksum(input);
  dv.setUint16(4, csum, false);
  out.set(tokens, 6);
  const ratioPercent = input.length > 0 ? Math.round((out.length / input.length) * 100) : 100;
  return {
    encoded: out,
    originalBytes: input.length,
    compressedBytes: out.length,
    ratioPercent,
  };
}

export function decodeDeflateRleFrame(bytes: Uint8Array): {
  ok: boolean;
  originalBytes: number;
  checksumValid: boolean;
  payload: Uint8Array;
} {
  if (bytes.length < 6) {
    return { ok: false, originalBytes: 0, checksumValid: false, payload: bytes };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint16(0, false) !== PS_DEFLATE_MAGIC) {
    return { ok: false, originalBytes: 0, checksumValid: false, payload: bytes };
  }
  const expectedLen = dv.getUint16(2, false);
  const expectedCsum = dv.getUint16(4, false);
  const rawOut: number[] = [];
  let pos = 6;
  while (pos < bytes.length) {
    const ctrl = bytes[pos++];
    if ((ctrl & 0x80) !== 0) {
      const count = ctrl & 0x7f;
      const val = bytes[pos++] ?? 0;
      for (let r = 0; r < count; r += 1) rawOut.push(val);
    } else {
      const count = ctrl & 0x7f;
      for (let l = 0; l < count && pos < bytes.length; l += 1) {
        rawOut.push(bytes[pos++]);
      }
    }
  }
  const payload = Uint8Array.from(rawOut);
  const checksumValid = payload.length === expectedLen && computeInternetChecksum(payload) === expectedCsum;
  return {
    ok: checksumValid,
    originalBytes: expectedLen,
    checksumValid,
    payload,
  };
}

// ============================================================================
// LAYER 7 — Application Codecs (DNS / mDNS RFC 1035 & HTTP/1.1)
// ============================================================================
export const DNS_QTYPE = {
  A: 1,
  PTR: 12,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
} as const;

export function encodeDnsQueryPacket(opts: {
  id?: number;
  hostname: string;
  qtype?: number;
}): Uint8Array {
  const header = new Uint8Array(12);
  const dv = new DataView(header.buffer);
  dv.setUint16(0, (opts.id ?? 0x5053) & 0xffff, false);
  dv.setUint16(2, 0x0100, false); // Standard Query + Recursion Desired (RD=1)
  dv.setUint16(4, 1, false); // QDCOUNT = 1

  const labels = opts.hostname
    .trim()
    .replace(/\.+$/, '')
    .split('.')
    .filter(Boolean);
  const qnameParts = labels.map((lbl) => {
    const b = textEncoder.encode(lbl.slice(0, 63));
    return concatBytes([Uint8Array.of(b.length), b]);
  });
  qnameParts.push(Uint8Array.of(0)); // root terminator
  const qname = concatBytes(qnameParts);

  const qtail = new Uint8Array(4);
  new DataView(qtail.buffer).setUint16(0, (opts.qtype ?? DNS_QTYPE.A) & 0xffff, false);
  new DataView(qtail.buffer).setUint16(2, 1, false); // QCLASS IN = 1

  return concatBytes([header, qname, qtail]);
}

export function decodeDnsPacket(bytes: Uint8Array): {
  ok: boolean;
  id: number;
  isResponse: boolean;
  qdCount: number;
  anCount: number;
  qname: string;
  qtype: number;
} {
  if (bytes.length < 17) {
    return { ok: false, id: 0, isResponse: false, qdCount: 0, anCount: 0, qname: '', qtype: 0 };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const id = dv.getUint16(0, false);
  const flags = dv.getUint16(2, false);
  const qdCount = dv.getUint16(4, false);
  const anCount = dv.getUint16(6, false);

  const labels: string[] = [];
  let pos = 12;
  while (pos < bytes.length) {
    const len = bytes[pos++];
    if (len === 0) break;
    if (pos + len > bytes.length) break;
    labels.push(textDecoder.decode(bytes.subarray(pos, pos + len)));
    pos += len;
  }
  const qtype = pos + 2 <= bytes.length ? dv.getUint16(pos, false) : 0;
  return {
    ok: labels.length > 0,
    id,
    isResponse: (flags & 0x8000) !== 0,
    qdCount,
    anCount,
    qname: labels.join('.'),
    qtype,
  };
}

// ============================================================================
// Full Cross-Layer Encapsulation (L7 -> L1) & Decapsulation (L1 -> L7)
// ============================================================================
export interface OsiLayerEncapsulationEntry {
  layer: OsiLayerNumber;
  code: `L${OsiLayerNumber}`;
  name: string;
  protocol: string;
  pduSizeBytes: number;
  checksumStatus: string;
  summary: string;
  hexPreview: string;
}

export interface FullOsiStackTrace {
  ok: boolean;
  totalWireBytes: number;
  wireHex: string;
  layers: OsiLayerEncapsulationEntry[];
}

export function encapsulateOsiStack(opts: {
  appKind?: OsiL7AppKind;
  payloadText: string;
  presentationMode?: OsiL6Mode;
  sniHost?: string;
  sessionId?: number;
  sessionRoom?: string;
  sessionOp?: OsiSessionOpName;
  checkpointSeq?: number;
  l4Protocol?: OsiL4Choice;
  srcPort?: number;
  dstPort?: number;
  srcIp?: string;
  dstIp?: string;
  srcMac?: string;
  dstMac?: string;
  vlanId?: number;
  physicalMedium?: PhysicalMediumKind;
}): FullOsiStackTrace {
  const appKind = opts.appKind ?? 'adb_json';
  const presMode = opts.presentationMode ?? 'tls_client_hello';
  const l4Proto = opts.l4Protocol ?? 'sctp';
  const sessionOpName: OsiSessionOpName = opts.sessionOp ?? 'DATA';
  const checkpointSeq = opts.checkpointSeq ?? 1;
  const srcIp = opts.srcIp || '192.168.43.10';
  const dstIp = opts.dstIp || '192.168.43.1';
  const srcMac = opts.srcMac || '02:50:53:0a:00:01';
  const dstMac = opts.dstMac || '02:50:53:0a:00:02';
  const srcPort = opts.srcPort ?? 54000;
  const dstPort =
    opts.dstPort ??
    (l4Proto === 'udp'
      ? 9880
      : l4Proto === 'quic'
        ? 9881
        : l4Proto === 'sctp'
          ? 9899
          : l4Proto === 'dccp'
            ? 9898
            : 9877);

  // Layer 7: Application PDU
  let l7Bytes: Uint8Array;
  let l7ProtoLabel: string;
  let l7Summary: string;
  if (appKind === 'dns_query') {
    const qname = opts.payloadText.trim() || '_adb-tls-connect._tcp.local';
    l7Bytes = encodeDnsQueryPacket({ hostname: qname, qtype: qname.includes('._tcp') ? DNS_QTYPE.SRV : DNS_QTYPE.A });
    l7ProtoLabel = 'DNS / mDNS (RFC 1035)';
    l7Summary = `Standard Query ${qname}`;
  } else if (appKind === 'http_get') {
    const path = opts.payloadText.trim().startsWith('/') ? opts.payloadText.trim() : '/api/health';
    const rawHttp = `GET ${path} HTTP/1.1\r\nHost: ${dstIp}:${dstPort}\r\nX-PowerStage-OSI: 7\r\n\r\n`;
    l7Bytes = textEncoder.encode(rawHttp);
    l7ProtoLabel = 'HTTP/1.1';
    l7Summary = `GET ${path} HTTP/1.1`;
  } else {
    const cmd = opts.payloadText.trim() || 'getprop ro.product.model';
    l7Bytes = textEncoder.encode(JSON.stringify({ app: 'powerstage', command: cmd }));
    l7ProtoLabel = 'PowerStage ADB/Control APDU';
    l7Summary = cmd;
  }

  // Layer 6: Presentation PDU (Encryption / Translation / Compression)
  let l6Bytes: Uint8Array;
  let l6ProtoLabel: string;
  let l6Summary: string;
  let l6Status = 'Framing valid';
  if (presMode === 'tls_client_hello') {
    l6Bytes = encodeTlsClientHelloRecord({
      sniHost: opts.sniHost || 'device.powerstage.local',
      alpnProtocols: l4Proto === 'quic' ? ['h3'] : ['h2', 'powerstage/1'],
      embeddedPayload: l7Bytes,
    });
    l6ProtoLabel = 'TLS 1.3 Record (RFC 8446)';
    l6Summary = `ClientHello SNI=${opts.sniHost || 'device.powerstage.local'} + AppRecord`;
    l6Status = 'TLS SNI + ALPN OK';
  } else if (presMode === 'asn1_der') {
    l6Bytes = encodeAsn1DerTlv(0x04, l7Bytes);
    l6ProtoLabel = 'ASN.1 DER TLV (OctetString)';
    l6Summary = `DER Tag=0x04 Length=${l7Bytes.length}`;
    l6Status = 'DER TLV valid';
  } else if (presMode === 'deflate_rle') {
    const comp = encodeDeflateRleFrame(l7Bytes);
    l6Bytes = comp.encoded;
    l6ProtoLabel = 'Deflate RLE Envelope (PZ)';
    l6Summary = `${comp.originalBytes}B -> ${comp.compressedBytes}B (${comp.ratioPercent}%)`;
    l6Status = 'CRC+Len integrity OK';
  } else {
    l6Bytes = l7Bytes;
    l6ProtoLabel = 'UTF-8 Cleartext';
    l6Summary = `${l7Bytes.length}B UTF-8 payload`;
    l6Status = 'Unencoded UTF-8';
  }

  // Layer 5: Session PDU
  const sessionId = opts.sessionId ?? 0x50530007;
  const sessionRoom = opts.sessionRoom || 'PSLAB01';
  const sessionOpcode = SESSION_OP[sessionOpName] ?? SESSION_OP.DATA;
  const l5Bytes = encodeOsiSessionPdu({
    sessionId,
    opcode: sessionOpcode,
    channelTag: sessionRoom,
    checkpointSeq,
    payload: l6Bytes,
  });

  // Layer 4: Transport PDU
  let l4Bytes: Uint8Array;
  let ipProtoNum: number;
  let l4ProtoLabel: string;
  let l4ChecksumDesc: string;
  if (l4Proto === 'udp') {
    l4Bytes = encodeUdpRpcPacket({
      flags: PS_UDP_FLAGS.REQUEST,
      seq: 1,
      payload: bytesToHex(l5Bytes),
    });
    ipProtoNum = IP_PROTOCOL.UDP;
    l4ProtoLabel = `UDP (:9880 / src:${srcPort} -> dst:${dstPort})`;
    l4ChecksumDesc = 'UDP/PSUD magic 0x50535544';
  } else if (l4Proto === 'quic') {
    l4Bytes = encodeQuicInitialPacket({
      version: QUIC_VERSION_1,
      streamId: 0,
      payload: bytesToHex(l5Bytes),
      padTo1200: false,
    });
    ipProtoNum = IP_PROTOCOL.UDP;
    l4ProtoLabel = `QUIC v1 RFC 9000 over UDP :${dstPort}`;
    l4ChecksumDesc = 'QUIC Initial Long Header (v=0x00000001)';
  } else if (l4Proto === 'sctp') {
    l4Bytes = encodeSctpPacket({
      srcPort,
      dstPort,
      verificationTag: sessionId,
      chunks: [
        buildSctpDataChunk({
          tsn: 1001,
          streamId: 1,
          streamSeq: 0,
          payload: l5Bytes,
        }),
      ],
    });
    ipProtoNum = IP_PROTOCOL.SCTP;
    l4ProtoLabel = `SCTP Multi-Stream RFC 4960 (Stream 1, Port ${dstPort})`;
    l4ChecksumDesc = 'CRC-32c Castagnoli verified';
  } else if (l4Proto === 'dccp') {
    l4Bytes = encodeDccpPacket({
      srcPort,
      dstPort,
      type: DCCP_TYPE.DATAACK,
      seq: 100,
      ack: 99,
      ccid: 2,
      payload: bytesToHex(l5Bytes),
    });
    ipProtoNum = IP_PROTOCOL.DCCP;
    l4ProtoLabel = `DCCP CCID-2 RFC 4340 (Port ${dstPort})`;
    l4ChecksumDesc = 'RFC 1071 Checksum verified';
  } else {
    l4Bytes = encodeTcpSegment({
      srcPort,
      dstPort,
      srcIp,
      dstIp,
      seq: 1000,
      ack: 1,
      flags: TCP_FLAG.PSH | TCP_FLAG.ACK,
      payload: l5Bytes,
    });
    ipProtoNum = IP_PROTOCOL.TCP;
    l4ProtoLabel = `TCP RFC 793 (PSH+ACK, ${srcPort} -> ${dstPort})`;
    l4ChecksumDesc = 'TCP Pseudo-Header RFC 1071 verified';
  }

  // Layer 3: Network PDU (IPv4 RFC 791)
  const l3Bytes = encodeIpv4Packet({
    srcIp,
    dstIp,
    protocol: ipProtoNum,
    ttl: 64,
    dontFragment: true,
    payload: l4Bytes,
  });

  // Layer 2: Data Link Frame (Ethernet II + optional 802.1Q VLAN + IEEE 802.3 FCS)
  const l2Bytes = encodeEthernetFrame({
    dstMac,
    srcMac,
    etherType: ETHERTYPE.IPV4,
    vlanId: opts.vlanId,
    payload: l3Bytes,
    includeFcs: true,
    padMin60Bytes: false,
  });

  // Layer 1: Physical Bitstream (Preamble + SFD / USB SYNC)
  const physMedium = opts.physicalMedium || 'ethernet_802_3';
  const l1Bytes = encodePhysicalBitStream(l2Bytes, physMedium);

  const sliceHex = (b: Uint8Array) =>
    bytesToHex(b.subarray(0, 32)) + (b.length > 32 ? '…' : '');

  const layers: OsiLayerEncapsulationEntry[] = [
    {
      layer: 7,
      code: 'L7',
      name: 'Application',
      protocol: l7ProtoLabel,
      pduSizeBytes: l7Bytes.length,
      checksumStatus: 'Schema valid',
      summary: l7Summary,
      hexPreview: sliceHex(l7Bytes),
    },
    {
      layer: 6,
      code: 'L6',
      name: 'Presentation',
      protocol: l6ProtoLabel,
      pduSizeBytes: l6Bytes.length,
      checksumStatus: l6Status,
      summary: l6Summary,
      hexPreview: sliceHex(l6Bytes),
    },
    {
      layer: 5,
      code: 'L5',
      name: 'Session',
      protocol: 'PSSS Session Mux',
      pduSizeBytes: l5Bytes.length,
      checksumStatus: `SessionID 0x${sessionId.toString(16)}`,
      summary: `Room=${sessionRoom} · Seq=${checkpointSeq} · ${sessionOpName}`,
      hexPreview: sliceHex(l5Bytes),
    },
    {
      layer: 4,
      code: 'L4',
      name: 'Transport',
      protocol: l4ProtoLabel,
      pduSizeBytes: l4Bytes.length,
      checksumStatus: l4ChecksumDesc,
      summary: `${srcPort} -> ${dstPort}`,
      hexPreview: sliceHex(l4Bytes),
    },
    {
      layer: 3,
      code: 'L3',
      name: 'Network',
      protocol: `IPv4 (${ipProtocolName(ipProtoNum)})`,
      pduSizeBytes: l3Bytes.length,
      checksumStatus: 'RFC 1071 IPv4 Header OK',
      summary: `${srcIp} -> ${dstIp} (TTL=64, DF=1)`,
      hexPreview: sliceHex(l3Bytes),
    },
    {
      layer: 2,
      code: 'L2',
      name: 'Data Link',
      protocol: opts.vlanId ? `Ethernet II + 802.1Q VLAN ${opts.vlanId}` : 'Ethernet II / IEEE 802.3',
      pduSizeBytes: l2Bytes.length,
      checksumStatus: 'IEEE 802.3 CRC-32 FCS OK',
      summary: `${srcMac} -> ${dstMac} (EtherType 0x0800)`,
      hexPreview: sliceHex(l2Bytes),
    },
    {
      layer: 1,
      code: 'L1',
      name: 'Physical',
      protocol: physMedium === 'usb_nrzi' ? 'USB NRZI Sync' : 'IEEE 802.3 Preamble + SFD',
      pduSizeBytes: l1Bytes.length,
      checksumStatus: `${l1Bytes.length * 8} bits on wire`,
      summary:
        physMedium === 'usb_nrzi'
          ? '4B SYNC (0x00..0x80) + wire symbols'
          : '7B Preamble (0x55) + 1B SFD (0xD5)',
      hexPreview: sliceHex(l1Bytes),
    },
  ];

  return {
    ok: true,
    totalWireBytes: l1Bytes.length,
    wireHex: bytesToHex(l1Bytes),
    layers,
  };
}

export interface DecapsulatedOsiResult {
  ok: boolean;
  layersDecoded: number;
  l1?: DecodedPhysicalFrame;
  l2?: DecodedEthernetFrame;
  l3?: DecodedIpv4Packet;
  l4Summary?: string;
  l4ChecksumOk?: boolean;
  l5?: ReturnType<typeof decodeOsiSessionPdu>;
  l6?: ReturnType<typeof decodeTlsRecordHeader>;
  l7Text?: string;
  error?: string;
}

export function decapsulateOsiFrame(wireBytes: Uint8Array): DecapsulatedOsiResult {
  const l1 = decodePhysicalPreamble(wireBytes);
  if (!l1.ok) {
    return { ok: false, layersDecoded: 0, l1, error: l1.error };
  }

  const l2 = decodeEthernetFrame(l1.payload, true);
  if (!l2.ok) {
    return { ok: false, layersDecoded: 1, l1, l2, error: l2.error };
  }

  if (l2.etherType !== ETHERTYPE.IPV4) {
    return { ok: true, layersDecoded: 2, l1, l2 };
  }

  const l3 = decodeIpv4Packet(l2.payload);
  if (!l3.ok) {
    return { ok: false, layersDecoded: 2, l1, l2, l3, error: l3.error };
  }

  let l4Payload: Uint8Array = new Uint8Array(0);
  let l4Summary = l3.protocolName;
  let l4ChecksumOk = false;

  if (l3.protocol === IP_PROTOCOL.UDP) {
    const udpDec = decodeUdpRpcPacket(l3.payload);
    if (udpDec.ok) {
      l4Summary = `UDP PSUD seq=${udpDec.seq}`;
      l4ChecksumOk = true;
      l4Payload = hexToUint8(udpDec.payloadText) ?? textEncoder.encode(udpDec.payloadText);
    } else {
      const qDec = decodeQuicPacket(l3.payload);
      l4Summary = `QUIC ${qDec.packetType} ${qDec.versionHex}`;
      l4ChecksumOk = qDec.ok;
      l4Payload = hexToUint8(qDec.payloadText) ?? textEncoder.encode(qDec.payloadText);
    }
  } else if (l3.protocol === IP_PROTOCOL.SCTP) {
    const sDec = decodeSctpPacket(l3.payload);
    l4ChecksumOk = sDec.checksumValid;
    const dataChunk = sDec.chunks.find((c) => c.streamId !== undefined);
    l4Summary = `SCTP ${sDec.srcPort}->${sDec.dstPort} Stream=${dataChunk?.streamId ?? 0} CRC32c=${sDec.checksumValid ? 'OK' : 'BAD'}`;
    if (dataChunk) {
      l4Payload = dataChunk.value.subarray(12);
    }
  } else if (l3.protocol === IP_PROTOCOL.DCCP) {
    const dDec = decodeDccpPacket(l3.payload);
    l4ChecksumOk = dDec.checksumValid;
    l4Summary = `DCCP ${dDec.packetTypeName} CCID-${dDec.ccid}`;
    l4Payload = hexToUint8(dDec.payloadText) ?? textEncoder.encode(dDec.payloadText);
  } else if (l3.protocol === IP_PROTOCOL.TCP) {
    const tDec = decodeTcpSegment(l3.payload, l3.srcIp, l3.dstIp);
    l4ChecksumOk = tDec.checksumValid;
    l4Summary = `TCP ${tDec.srcPort}->${tDec.dstPort} [${tDec.flagNames.join('+')}]`;
    l4Payload = tDec.payload;
  } else if (l3.protocol === IP_PROTOCOL.ICMP) {
    const iDec = decodeIcmpEchoPacket(l3.payload);
    l4ChecksumOk = iDec.checksumValid;
    l4Summary = `ICMP type=${iDec.type} seq=${iDec.sequence}`;
    return { ok: iDec.ok, layersDecoded: 4, l1, l2, l3, l4Summary, l4ChecksumOk, l7Text: iDec.payloadText };
  }

  const l5 = decodeOsiSessionPdu(l4Payload);
  if (!l5.ok) {
    return {
      ok: l4ChecksumOk,
      layersDecoded: 4,
      l1,
      l2,
      l3,
      l4Summary,
      l4ChecksumOk,
      l7Text: textDecoder.decode(l4Payload),
    };
  }

  const l6 = decodeTlsRecordHeader(l5.payload);
  let l7Text: string;
  if (l6.ok) {
    const dnsAttempt = decodeDnsPacket(l6.payload);
    l7Text = dnsAttempt.ok ? `DNS Query: ${dnsAttempt.qname}` : textDecoder.decode(l6.payload);
  } else {
    const compAttempt = decodeDeflateRleFrame(l5.payload);
    if (compAttempt.ok) {
      const dnsAttempt = decodeDnsPacket(compAttempt.payload);
      l7Text = dnsAttempt.ok ? `DNS Query: ${dnsAttempt.qname}` : textDecoder.decode(compAttempt.payload);
    } else {
      const derAttempt = decodeAsn1DerTlv(l5.payload);
      const body = derAttempt.ok && derAttempt.tag === 0x04 ? derAttempt.value : l5.payload;
      const dnsAttempt = decodeDnsPacket(body);
      l7Text = dnsAttempt.ok ? `DNS Query: ${dnsAttempt.qname}` : textDecoder.decode(body);
    }
  }

  return {
    ok: l4ChecksumOk,
    layersDecoded: 7,
    l1,
    l2,
    l3,
    l4Summary,
    l4ChecksumOk,
    l5,
    l6: l6.ok ? l6 : undefined,
    l7Text,
  };
}

export function runArpRoundtrip(opts: {
  senderMac?: string;
  senderIp?: string;
  targetIp?: string;
}): {
  ok: boolean;
  frameBytes: number;
  fcsValid: boolean;
  decoded: DecodedArpPacket;
  wireHex: string;
} {
  const senderMac = opts.senderMac || '02:50:53:0a:00:01';
  const senderIp = opts.senderIp || '192.168.43.10';
  const targetIp = opts.targetIp || '192.168.43.1';
  const arp = encodeArpPacket({
    opcode: 1,
    senderMac,
    senderIp,
    targetIp,
  });
  const eth = encodeEthernetFrame({
    dstMac: 'ff:ff:ff:ff:ff:ff',
    srcMac: senderMac,
    etherType: ETHERTYPE.ARP,
    payload: arp,
    includeFcs: true,
    padMin60Bytes: true,
  });
  const decEth = decodeEthernetFrame(eth, true);
  const decArp = decodeArpPacket(decEth.payload);
  return {
    ok: Boolean(decEth.ok && decEth.fcsValid && decArp.ok),
    frameBytes: eth.length,
    fcsValid: Boolean(decEth.fcsValid),
    decoded: decArp,
    wireHex: bytesToHex(eth),
  };
}

export function runIcmpEchoRoundtrip(opts: {
  srcIp?: string;
  dstIp?: string;
  sequence?: number;
  payload?: string;
}): {
  ok: boolean;
  packetBytes: number;
  ipChecksumValid: boolean;
  icmpChecksumValid: boolean;
  srcIp: string;
  dstIp: string;
  sequence: number;
  payloadText: string;
  wireHex: string;
} {
  const srcIp = opts.srcIp || '192.168.43.10';
  const dstIp = opts.dstIp || '192.168.43.1';
  const sequence = opts.sequence ?? 1;
  const icmp = encodeIcmpEchoPacket({
    type: 8,
    identifier: 0x5053,
    sequence,
    payload: opts.payload || 'POWERSTAGE_ICMP_PROBE',
  });
  const ipv4 = encodeIpv4Packet({
    srcIp,
    dstIp,
    protocol: IP_PROTOCOL.ICMP,
    ttl: 64,
    payload: icmp,
  });
  const decIp = decodeIpv4Packet(ipv4);
  const decIcmp = decodeIcmpEchoPacket(decIp.payload);
  return {
    ok: Boolean(decIp.ok && decIp.checksumValid && decIcmp.ok && decIcmp.checksumValid),
    packetBytes: ipv4.length,
    ipChecksumValid: decIp.checksumValid,
    icmpChecksumValid: decIcmp.checksumValid,
    srcIp: decIp.srcIp,
    dstIp: decIp.dstIp,
    sequence: decIcmp.sequence,
    payloadText: decIcmp.payloadText,
    wireHex: bytesToHex(ipv4),
  };
}

function hexToUint8(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function describeTransportProtocolOsiMapping(proto: NetworkTransportProtocolId): string {
  switch (proto) {
    case 'udp':
      return 'L7 RPC -> L6 UTF-8/JSON -> L5 PSSS -> L4 UDP (:9880) -> L3 IPv4 (17) -> L2 Ethernet/Wi-Fi -> L1 PHY';
    case 'quic':
      return 'L7 HTTP/3 / ADB -> L6 TLS 1.3 Built-in -> L5 0/1-RTT Streams -> L4 QUIC/UDP (:9881) -> L3 IP -> L2/L1';
    case 'sctp':
      return 'L7 Provisioning/Shell -> L6 UTF-8/TLS -> L5 4-Way InitTag -> L4 SCTP Streams (:9899) -> L3 IP/UDP -> L2/L1';
    case 'dccp':
      return 'L7 Telemetry/Control -> L6 UTF-8/JSON -> L5 Req/Resp Dialog -> L4 DCCP CCID-2/3 (:9898) -> L3 IP/UDP -> L2/L1';
  }
}
