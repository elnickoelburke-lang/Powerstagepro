/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Automated Test Suite for UDP, QUIC, SCTP & DCCP Transport Protocols
 */

import assert from 'node:assert/strict';
import {
  buildSctpCookieAckChunk,
  buildSctpCookieEchoChunk,
  buildSctpDataChunk,
  buildSctpInitAckChunk,
  buildSctpInitChunk,
  buildSctpSackChunk,
  computeCrc32c,
  computeInternetChecksum,
  DCCP_SERVICE_CODE_PSTG,
  DCCP_TYPE,
  decodeDccpPacket,
  decodeQuicPacket,
  decodeQuicVarInt,
  decodeSctpPacket,
  decodeUdpRpcPacket,
  encodeDccpPacket,
  encodeQuicInitialPacket,
  encodeQuicShortMuxPacket,
  encodeQuicVarInt,
  encodeSctpPacket,
  encodeUdpRpcPacket,
  NETWORK_TRANSPORT_LIST,
  parseTransportCommandTarget,
  PS_UDP_FLAGS,
  QUIC_VERSION_1,
  QUIC_VERSION_2,
  QUIC_VERSION_NEGOTIATION,
  SCTP_CHUNK,
} from '../src/utils/networkTransportProtocols';
import {
  networkTransportGateway,
  validateTransportTarget,
} from '../server/networkTransportGateway';
import {
  generateTermuxTransportListenerCommand,
  resolveCommandInput,
} from '../src/utils/dualPlaneCommandBus';
import {
  CHANNEL_CATALOG,
  resolveUnifiedCommandRoute,
} from '../src/utils/unifiedConsoleBridge';

async function runAll() {
  // 1. Checksums: RFC 3309/4960 CRC-32c Castagnoli + RFC 1071 Internet Checksum
  const crcVector = computeCrc32c(new TextEncoder().encode('123456789'));
  assert.equal(crcVector, 0xe3069283, 'CRC-32c test vector "123456789" must equal 0xe3069283');

  const sampleBytes = new Uint8Array([0x45, 0x00, 0x00, 0x20, 0x12, 0x34, 0x56, 0x78]);
  const csum = computeInternetChecksum(sampleBytes);
  assert.ok(csum >= 0 && csum <= 0xffff);
  console.log('✓ Test 1: CRC-32c (Castagnoli) & RFC 1071 checksums verified');

  // 2. UDP 'PSUD' Codec
  const udpPkt = encodeUdpRpcPacket({
    flags: PS_UDP_FLAGS.REQUEST,
    seq: 42,
    payload: { action: 'adb_devices', host: 'termux' },
  });
  const udpDec = decodeUdpRpcPacket(udpPkt);
  assert.equal(udpDec.ok, true);
  assert.equal(udpDec.magic, 'PSUD');
  assert.equal(udpDec.seq, 42);
  assert.equal(udpDec.payloadJson?.action, 'adb_devices');

  const udpShort = decodeUdpRpcPacket(new Uint8Array([0x50, 0x53]));
  assert.equal(udpShort.ok, false);
  console.log('✓ Test 2: UDP PSUD frame encode/decode & malformed rejection verified');

  // 3. QUIC RFC 9000 / 9369 VarInt + Initial + Version Negotiation + 1-RTT Short
  for (const val of [0, 63, 64, 16383, 16384, 1073741823]) {
    const enc = encodeQuicVarInt(val);
    const dec = decodeQuicVarInt(enc, 0);
    assert.ok(dec, `QUIC VarInt ${val} must decode`);
    assert.equal(dec.value, val);
    assert.equal(dec.nextOffset, enc.length);
  }

  const dcid = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const scid = new Uint8Array([9, 10, 11, 12, 13, 14, 15, 16]);
  const quicInitV1 = encodeQuicInitialPacket({
    version: QUIC_VERSION_1,
    dcid,
    scid,
    streamId: 0,
    payload: { command: 'probe' },
    padTo1200: true,
  });
  assert.equal(quicInitV1.length, 1200, 'QUIC Initial padded to RFC 9000 minimum 1200B');
  const decInit = decodeQuicPacket(quicInitV1);
  assert.equal(decInit.ok, true);
  assert.equal(decInit.headerForm, 'long');
  assert.equal(decInit.packetType, 'INITIAL');
  assert.equal(decInit.versionNumber, QUIC_VERSION_1);
  assert.equal(decInit.payloadJson?.command, 'probe');

  // Construct RFC 9000 Version Negotiation Long Header (version = 0x00000000)
  const vnBuf = new Uint8Array(1 + 4 + 1 + dcid.length + 1 + scid.length + 8);
  const vnDv = new DataView(vnBuf.buffer);
  vnBuf[0] = 0x80;
  vnDv.setUint32(1, QUIC_VERSION_NEGOTIATION, false);
  vnBuf[5] = dcid.length;
  vnBuf.set(dcid, 6);
  vnBuf[6 + dcid.length] = scid.length;
  vnBuf.set(scid, 7 + dcid.length);
  vnDv.setUint32(7 + dcid.length + scid.length, QUIC_VERSION_1, false);
  vnDv.setUint32(11 + dcid.length + scid.length, QUIC_VERSION_2, false);
  const decVn = decodeQuicPacket(vnBuf);
  assert.equal(decVn.ok, true);
  assert.equal(decVn.packetType, 'VERSION_NEGOTIATION');
  assert.ok((decVn.supportedVersions || []).length >= 2);

  const quicShort = encodeQuicShortMuxPacket({
    dcid,
    packetNumber: 77,
    streamId: 4,
    payload: { command: 'getprop ro.product.model' },
  });
  const decShort = decodeQuicPacket(quicShort);
  assert.equal(decShort.ok, true);
  assert.equal(decShort.headerForm, 'short');
  assert.equal(decShort.packetType, '1-RTT_SHORT');
  assert.equal(decShort.streamId, 4);
  assert.equal(decShort.packetNumber, 77);
  assert.equal(decShort.payloadJson?.command, 'getprop ro.product.model');
  console.log('✓ Test 3: QUIC v1/v2 Initial (1200B), Version Negotiation & 1-RTT Short verified');

  // 4. SCTP RFC 4960 4-way Handshake & DATA/SACK + CRC-32c Tamper Rejection
  const initPkt = encodeSctpPacket({
    srcPort: 50000,
    dstPort: 9899,
    verificationTag: 0,
    chunks: [buildSctpInitChunk({ initTag: 0x11223344, outboundStreams: 16, inboundStreams: 16, initialTsn: 500 })],
  });
  const decSctpInit = decodeSctpPacket(initPkt);
  assert.equal(decSctpInit.ok, true);
  assert.equal(decSctpInit.checksumValid, true);
  assert.equal(decSctpInit.chunks[0].type, SCTP_CHUNK.INIT);
  assert.equal(decSctpInit.chunks[0].initTag, 0x11223344);

  const initAckPkt = encodeSctpPacket({
    srcPort: 9899,
    dstPort: 50000,
    verificationTag: 0x11223344,
    chunks: [
      buildSctpInitAckChunk({
        initTag: 0x55667788,
        stateCookie: new TextEncoder().encode('cookie_v1'),
      }),
    ],
  });
  assert.equal(decodeSctpPacket(initAckPkt).chunks[0].typeName, 'INIT-ACK');

  const cookieEchoPkt = encodeSctpPacket({
    srcPort: 50000,
    dstPort: 9899,
    verificationTag: 0x55667788,
    chunks: [buildSctpCookieEchoChunk(new TextEncoder().encode('cookie_v1'))],
  });
  assert.equal(decodeSctpPacket(cookieEchoPkt).chunks[0].typeName, 'COOKIE-ECHO');

  const cookieAckPkt = encodeSctpPacket({
    srcPort: 9899,
    dstPort: 50000,
    verificationTag: 0x11223344,
    chunks: [buildSctpCookieAckChunk()],
  });
  assert.equal(decodeSctpPacket(cookieAckPkt).chunks[0].typeName, 'COOKIE-ACK');

  const dataPkt = encodeSctpPacket({
    srcPort: 50000,
    dstPort: 9899,
    verificationTag: 0x55667788,
    chunks: [
      buildSctpDataChunk({
        tsn: 501,
        streamId: 1,
        streamSeq: 0,
        payload: { command: 'adb devices -l' },
      }),
      buildSctpSackChunk(500),
    ],
  });
  const decData = decodeSctpPacket(dataPkt);
  assert.equal(decData.ok, true);
  assert.equal(decData.chunks.length, 2);
  assert.equal(decData.chunks[0].streamId, 1);
  assert.equal(decData.chunks[0].payloadJson?.command, 'adb devices -l');
  assert.equal(decData.chunks[1].typeName, 'SACK');

  // Corrupt 1 byte of SCTP DATA packet and ensure CRC-32c check rejects it
  const tamperedSctp = new Uint8Array(dataPkt);
  tamperedSctp[tamperedSctp.length - 1] ^= 0xff;
  const decTamperedSctp = decodeSctpPacket(tamperedSctp);
  assert.equal(decTamperedSctp.checksumValid, false);
  assert.equal(decTamperedSctp.ok, false);
  console.log('✓ Test 4: SCTP 4-way handshake, multi-stream DATA/SACK & CRC-32c integrity verified');

  // 5. DCCP RFC 4340 Request / Response / DataAck (CCID-2 & CCID-3)
  const dccpReq = encodeDccpPacket({
    srcPort: 52000,
    dstPort: 9898,
    type: DCCP_TYPE.REQUEST,
    seq: 1001,
    ccid: 2,
    serviceCode: DCCP_SERVICE_CODE_PSTG,
  });
  const decDccpReq = decodeDccpPacket(dccpReq);
  assert.equal(decDccpReq.ok, true);
  assert.equal(decDccpReq.checksumValid, true);
  assert.equal(decDccpReq.packetType, DCCP_TYPE.REQUEST);
  assert.equal(decDccpReq.ccid, 2);
  assert.equal(decDccpReq.serviceCode, DCCP_SERVICE_CODE_PSTG);

  const dccpDataAck = encodeDccpPacket({
    srcPort: 52000,
    dstPort: 9898,
    type: DCCP_TYPE.DATAACK,
    seq: 1002,
    ack: 700,
    ccid: 3,
    payload: { command: 'ping' },
  });
  const decDccpDataAck = decodeDccpPacket(dccpDataAck);
  assert.equal(decDccpDataAck.ok, true);
  assert.equal(decDccpDataAck.ccid, 3);
  assert.equal(decDccpDataAck.ack, 700);
  assert.equal(decDccpDataAck.payloadJson?.command, 'ping');

  const tamperedDccp = new Uint8Array(dccpDataAck);
  tamperedDccp[tamperedDccp.length - 1] ^= 0x0f;
  const decTamperedDccp = decodeDccpPacket(tamperedDccp);
  assert.equal(decTamperedDccp.checksumValid, false);
  assert.equal(decTamperedDccp.ok, false);
  console.log('✓ Test 5: DCCP Request/DataAck (CCID-2 & CCID-3) & checksum verification passed');

  // 6. SSRF Target Validation & Command Target Parsing
  assert.equal(validateTransportTarget('169.254.169.254', 9880, 9880).ok, false, 'Metadata IP must be blocked');
  assert.equal(validateTransportTarget('0.0.0.0', 9880, 9880).ok, false, 'Unspecified IPv4 must be blocked');
  assert.equal(validateTransportTarget('127.0.0.1', 0, 9880).ok, false, 'Port 0 must be blocked');
  assert.equal(validateTransportTarget('192.168.43.1', 9899, 9899).ok, true, 'Hotspot LAN IP must be allowed');

  const targetParsed = parseTransportCommandTarget('192.168.43.1:9899 getprop ro.product.model', '127.0.0.1', 9899);
  assert.equal(targetParsed.targetHost, '192.168.43.1');
  assert.equal(targetParsed.targetPort, 9899);
  assert.equal(targetParsed.command, 'getprop ro.product.model');
  console.log('✓ Test 6: SSRF target guardrails & @host:port parsing verified');

  // 7. Command Bus Routing, 14-Channel Catalog, & Termux Listener Command Generation
  assert.equal(NETWORK_TRANSPORT_LIST.length, 4);
  assert.equal(CHANNEL_CATALOG.length, 14);
  assert.equal(resolveCommandInput('udp: ping', 'auto').plane, 'udp');
  assert.equal(resolveCommandInput('quic: probe', 'auto').plane, 'quic');
  assert.equal(resolveCommandInput('h3: probe', 'auto').plane, 'quic');
  assert.equal(resolveCommandInput('sctp: adb devices', 'auto').plane, 'sctp');
  assert.equal(resolveCommandInput('dccp: ping', 'auto').plane, 'dccp');
  assert.equal(resolveUnifiedCommandRoute('sctp: probe').targetPlane, 'sctp');
  assert.equal(resolveUnifiedCommandRoute('dccp: probe').targetPlane, 'dccp');

  const termuxCmd = generateTermuxTransportListenerCommand('TEST_TOKEN_123', 'wss://example.com/ws/switchboard', 'PSLAB01');
  assert.ok(termuxCmd.includes('--transports'), 'Termux transport command must include --transports');
  assert.ok(termuxCmd.includes('--lan'), 'Termux transport command must include --lan');
  console.log('✓ Test 7: 14-channel catalog, plane routing, and Termux listener launcher verified');

  // 8. End-to-End Live node:dgram Loopback Exchange for ALL 4 Protocols (UDP, QUIC, SCTP, DCCP)
  try {
    // Bind on high ephemeral test ports (or default 0/198xx) to avoid colliding with any running dev server
    const testPorts = { udp: 19880, quic: 19881, sctp: 19899, dccp: 19898 } as const;
    await Promise.all([
      networkTransportGateway.startListener('udp', { port: testPorts.udp, allowAdbShell: true }),
      networkTransportGateway.startListener('quic', { port: testPorts.quic, allowAdbShell: true }),
      networkTransportGateway.startListener('sctp', { port: testPorts.sctp, allowAdbShell: true }),
      networkTransportGateway.startListener('dccp', { port: testPorts.dccp, allowAdbShell: true }),
    ]);

    const udpRes = await networkTransportGateway.dispatch({
      protocol: 'udp',
      targetHost: '127.0.0.1',
      targetPort: testPorts.udp,
      command: 'probe',
      timeoutMs: 3000,
    });
    assert.equal(udpRes.ok, true, `UDP loopback failed: ${udpRes.error}`);
    assert.equal(udpRes.checksumVerified, true);
    assert.ok(udpRes.bytesSent > 0 && udpRes.bytesReceived > 0);

    const quicRes = await networkTransportGateway.dispatch({
      protocol: 'quic',
      targetHost: '127.0.0.1',
      targetPort: testPorts.quic,
      command: 'ping',
      quicVersion: 'v2',
      timeoutMs: 3000,
    });
    assert.equal(quicRes.ok, true, `QUIC v2 loopback failed: ${quicRes.error}`);
    assert.ok(quicRes.handshakeSteps.length >= 2);
    assert.ok(quicRes.stdout.includes('PONG'));

    const sctpRes = await networkTransportGateway.dispatch({
      protocol: 'sctp',
      targetHost: '127.0.0.1',
      targetPort: testPorts.sctp,
      command: 'probe',
      streamId: 1,
      timeoutMs: 3000,
    });
    assert.equal(sctpRes.ok, true, `SCTP loopback failed: ${sctpRes.error}`);
    assert.equal(sctpRes.checksumVerified, true);
    assert.ok(
      sctpRes.handshakeSteps.some((s) => s.includes('INIT-ACK')) &&
        sctpRes.handshakeSteps.some((s) => s.includes('COOKIE-ACK')),
      'SCTP must execute 4-way INIT/COOKIE-ECHO handshake'
    );

    const dccpRes = await networkTransportGateway.dispatch({
      protocol: 'dccp',
      targetHost: '127.0.0.1',
      targetPort: testPorts.dccp,
      command: 'ping',
      ccid: 3,
      timeoutMs: 3000,
    });
    assert.equal(dccpRes.ok, true, `DCCP loopback failed: ${dccpRes.error}`);
    assert.equal(dccpRes.checksumVerified, true);
    assert.ok(
      dccpRes.handshakeSteps.some((s) => s.includes('DCCP-Response')),
      'DCCP must complete Request -> Response handshake'
    );

    const status = networkTransportGateway.getStatus();
    assert.equal(status.listeners.sctp.handshakesCompleted >= 1, true);
    assert.equal(status.listeners.dccp.handshakesCompleted >= 1, true);
    assert.ok(status.recentFrames.length >= 8);
    console.log(
      `✓ Test 8: Live node:dgram roundtrips passed (UDP ${udpRes.durationMs}ms, QUIC ${quicRes.durationMs}ms, SCTP ${sctpRes.durationMs}ms, DCCP ${dccpRes.durationMs}ms)`
    );
  } finally {
    await Promise.all([
      networkTransportGateway.stopListener('udp'),
      networkTransportGateway.stopListener('quic'),
      networkTransportGateway.stopListener('sctp'),
      networkTransportGateway.stopListener('dccp'),
    ]);
  }

  console.log('\nALL NETWORK TRANSPORT PROTOCOL TESTS PASSED (8/8).');
}

runAll().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
