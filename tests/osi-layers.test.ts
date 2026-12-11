/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Automated Test Suite for All 7 OSI Layers (L1-L7)
 */

import assert from 'node:assert/strict';
import {
  computeCrc32Ieee,
  decodeArpPacket,
  decodeAsn1DerTlv,
  decodeDnsPacket,
  decodeEthernetFrame,
  decodeIcmpEchoPacket,
  decodeIpv4Packet,
  decodeOsiSessionPdu,
  decodePhysicalPreamble,
  decodeTcpSegment,
  decodeTlsRecordHeader,
  decapsulateOsiFrame,
  describeTransportProtocolOsiMapping,
  DNS_QTYPE,
  encapsulateOsiStack,
  encodeArpPacket,
  encodeAsn1DerTlv,
  encodeDnsQueryPacket,
  encodeEthernetFrame,
  encodeIcmpEchoPacket,
  encodeIpv4Packet,
  encodeOsiSessionPdu,
  encodePhysicalBitStream,
  encodeTcpSegment,
  encodeTlsClientHelloRecord,
  ETHERTYPE,
  IP_PROTOCOL,
  OSI_LAYER_CATALOG,
  SESSION_OP,
  TCP_FLAG,
} from '../src/utils/osiLayerStack';
import { hexToBytes } from '../src/utils/networkTransportProtocols';
import {
  collectOsiRuntimeInspection,
  probeDnsLayer7,
  probeTlsLayer6,
  validatePublicProbeHost,
} from '../server/osiStackGateway';
import { resolveCommandInput } from '../src/utils/dualPlaneCommandBus';
import { resolveUnifiedCommandRoute } from '../src/utils/unifiedConsoleBridge';

async function runAll() {
  // 1. OSI Catalog completeness & IEEE 802.3 CRC-32 vector
  assert.equal(OSI_LAYER_CATALOG.length, 7, 'OSI catalog must cover all 7 layers');
  assert.deepEqual(
    OSI_LAYER_CATALOG.map((l) => l.layer),
    [7, 6, 5, 4, 3, 2, 1],
    'OSI catalog must contain layers 7 down to 1'
  );
  const ieeeCrc = computeCrc32Ieee(new TextEncoder().encode('123456789'));
  assert.equal(ieeeCrc, 0xcbf43926, 'IEEE 802.3 CRC-32 for "123456789" must equal 0xcbf43926');
  console.log('✓ Test 1: 7-layer OSI catalog & IEEE 802.3 CRC-32 vector verified');

  // 2. Layer 1 Physical: Ethernet 802.3 preamble/SFD & USB NRZI SYNC
  const sampleL2 = new TextEncoder().encode('L2_FRAME_PAYLOAD');
  const phyEth = encodePhysicalBitStream(sampleL2, 'ethernet_802_3');
  assert.equal(phyEth[0], 0x55);
  assert.equal(phyEth[7], 0xd5);
  const decPhyEth = decodePhysicalPreamble(phyEth);
  assert.equal(decPhyEth.ok, true);
  assert.equal(decPhyEth.medium, 'ethernet_802_3');
  assert.equal(decPhyEth.sfdByteHex, '0xd5');
  assert.deepEqual(decPhyEth.payload, sampleL2);

  const phyUsb = encodePhysicalBitStream(sampleL2, 'usb_nrzi');
  const decPhyUsb = decodePhysicalPreamble(phyUsb);
  assert.equal(decPhyUsb.ok, true);
  assert.equal(decPhyUsb.medium, 'usb_nrzi');
  assert.equal(decPhyUsb.sfdByteHex, '0x80');

  const phyBad = decodePhysicalPreamble(new Uint8Array([0x11, 0x22, 0x33, 0x44]));
  assert.equal(phyBad.ok, false);
  console.log('✓ Test 2: Layer 1 Physical IEEE 802.3 SFD & USB NRZI SYNC verified');

  // 3. Layer 2 Data Link: Ethernet II + 802.1Q VLAN + CRC-32 FCS + ARP RFC 826
  const l2Frame = encodeEthernetFrame({
    srcMac: '02:50:53:0a:00:01',
    dstMac: '02:50:53:0a:00:02',
    vlanId: 42,
    etherType: ETHERTYPE.IPV4,
    payload: new TextEncoder().encode('HELLO_L2'),
    padMin60Bytes: true,
    includeFcs: true,
  });
  assert.ok(l2Frame.length >= 64, 'Ethernet II padded frame + FCS must be >= 64 bytes');
  const decL2 = decodeEthernetFrame(l2Frame, true);
  assert.equal(decL2.ok, true);
  assert.equal(decL2.vlanId, 42);
  assert.equal(decL2.fcsValid, true);
  assert.equal(decL2.srcMac, '02:50:53:0a:00:01');
  assert.equal(decL2.dstMac, '02:50:53:0a:00:02');

  const tamperedL2 = new Uint8Array(l2Frame);
  tamperedL2[20] ^= 0xff;
  const badL2 = decodeEthernetFrame(tamperedL2, true);
  assert.equal(badL2.ok, false);
  assert.equal(badL2.fcsValid, false);

  const arpReq = encodeArpPacket({
    opcode: 1,
    senderMac: '02:50:53:0a:00:01',
    senderIp: '192.168.43.10',
    targetIp: '192.168.43.1',
  });
  const decArp = decodeArpPacket(arpReq);
  assert.equal(decArp.ok, true);
  assert.equal(decArp.opcodeName, 'REQUEST');
  assert.equal(decArp.senderIp, '192.168.43.10');
  assert.equal(decArp.targetIp, '192.168.43.1');
  console.log('✓ Test 3: Layer 2 Ethernet II + 802.1Q + FCS tamper & ARP RFC 826 verified');

  // 4. Layer 3 Network: IPv4 RFC 791 header checksum + ICMPv4 Echo
  const icmp = encodeIcmpEchoPacket({
    type: 8,
    identifier: 0x5053,
    sequence: 7,
    payload: 'ADB_PING',
  });
  const decIcmp = decodeIcmpEchoPacket(icmp);
  assert.equal(decIcmp.ok, true);
  assert.equal(decIcmp.type, 8);
  assert.equal(decIcmp.sequence, 7);
  assert.equal(decIcmp.payloadText, 'ADB_PING');

  const ipPkt = encodeIpv4Packet({
    srcIp: '10.42.0.10',
    dstIp: '10.42.0.1',
    protocol: IP_PROTOCOL.ICMP,
    ttl: 64,
    payload: icmp,
  });
  const decIp = decodeIpv4Packet(ipPkt);
  assert.equal(decIp.ok, true);
  assert.equal(decIp.checksumValid, true);
  assert.equal(decIp.srcIp, '10.42.0.10');
  assert.equal(decIp.dstIp, '10.42.0.1');
  assert.equal(decIp.protocolName, 'ICMPv4');

  const tamperedIp = new Uint8Array(ipPkt);
  tamperedIp[8] ^= 0x01; // corrupt TTL
  const badIp = decodeIpv4Packet(tamperedIp);
  assert.equal(badIp.ok, false);
  assert.equal(badIp.checksumValid, false);
  console.log('✓ Test 4: Layer 3 IPv4 RFC 791 checksum & ICMPv4 Echo verified');

  // 5. Layer 4 TCP segment pseudo-header checksum + tamper check
  const tcpSeg = encodeTcpSegment({
    srcPort: 55000,
    dstPort: 5555,
    srcIp: '192.168.43.10',
    dstIp: '192.168.43.1',
    seq: 1001,
    ack: 2002,
    flags: TCP_FLAG.PSH | TCP_FLAG.ACK,
    payload: new TextEncoder().encode('TCP_ADB_FRAME'),
  });
  const decTcp = decodeTcpSegment(tcpSeg, '192.168.43.10', '192.168.43.1');
  assert.equal(decTcp.ok, true);
  assert.equal(decTcp.checksumValid, true);
  assert.equal(decTcp.srcPort, 55000);
  assert.equal(decTcp.dstPort, 5555);
  assert.ok(decTcp.flagNames.includes('PSH') && decTcp.flagNames.includes('ACK'));

  const wrongIpTcp = decodeTcpSegment(tcpSeg, '192.168.43.99', '192.168.43.1');
  assert.equal(wrongIpTcp.checksumValid, false, 'TCP pseudo-header checksum must fail on wrong source IP');
  console.log('✓ Test 5: Layer 4 TCP pseudo-header RFC 1071 checksum & tamper rejection verified');

  // 6. Layer 5 Session, Layer 6 TLS 1.3 ClientHello + ASN.1 DER, Layer 7 DNS RFC 1035
  const dnsQuery = encodeDnsQueryPacket({
    id: 0x1234,
    hostname: '_adb-tls-connect._tcp.local',
    qtype: DNS_QTYPE.PTR,
  });
  const decDns = decodeDnsPacket(dnsQuery);
  assert.equal(decDns.ok, true);
  assert.equal(decDns.id, 0x1234);
  assert.equal(decDns.qname, '_adb-tls-connect._tcp.local');
  assert.equal(decDns.qtype, DNS_QTYPE.PTR);

  const tlsRecord = encodeTlsClientHelloRecord({
    sniHost: 'device.powerstage.local',
    alpnProtocols: ['h2', 'http/1.1'],
    embeddedPayload: dnsQuery,
  });
  const decTls = decodeTlsRecordHeader(tlsRecord);
  assert.equal(decTls.ok, true);
  assert.equal(decTls.handshakeType, 'ClientHello');
  assert.equal(decTls.sniHost, 'device.powerstage.local');
  const decEmbeddedDns = decodeDnsPacket(decTls.payload);
  assert.equal(decEmbeddedDns.ok, true);
  assert.equal(decEmbeddedDns.qname, '_adb-tls-connect._tcp.local');

  const derBytes = encodeAsn1DerTlv(0x04, new TextEncoder().encode('X509_OCTET_STRING'));
  const decDer = decodeAsn1DerTlv(derBytes);
  assert.equal(decDer.ok, true);
  assert.equal(decDer.tag, 0x04);
  assert.equal(new TextDecoder().decode(decDer.value), 'X509_OCTET_STRING');

  const sessPdu = encodeOsiSessionPdu({
    opcode: SESSION_OP.DATA,
    sessionId: 0x50530009,
    channelTag: 'PSLAB01',
    checkpointSeq: 4,
    payload: tlsRecord,
  });
  const decSess = decodeOsiSessionPdu(sessPdu);
  assert.equal(decSess.ok, true);
  assert.equal(decSess.sessionId, 0x50530009);
  assert.equal(decSess.channelTag, 'PSLAB01');
  console.log('✓ Test 6: L5 PSSS Session, L6 TLS 1.3/ASN.1 DER & L7 DNS RFC 1035 verified');

  // 7. Full Cross-Layer L7->L1 Encapsulation & L1->L7 Decapsulation across ALL L4 protocols
  const transports = ['sctp', 'quic', 'udp', 'dccp', 'tcp'] as const;
  for (const proto of transports) {
    const stack = encapsulateOsiStack({
      appKind: proto === 'quic' ? 'dns_query' : 'adb_json',
      payloadText: proto === 'quic' ? 'adb.powerstage.example' : 'getprop ro.product.model',
      presentationMode: proto === 'dccp' ? 'asn1_der' : proto === 'udp' ? 'plain_utf8' : 'tls_client_hello',
      sniHost: 'bench.powerstage.local',
      sessionRoom: 'STAGE1',
      l4Protocol: proto,
      vlanId: proto === 'sctp' ? 100 : undefined,
      physicalMedium: proto === 'tcp' ? 'usb_nrzi' : 'ethernet_802_3',
    });
    assert.equal(stack.ok, true);
    assert.equal(stack.layers.length, 7, `${proto} stack must report all 7 OSI layers`);

    const dec = decapsulateOsiFrame(hexToBytes(stack.wireHex));
    assert.equal(dec.ok, true, `${proto} full frame decapsulation must succeed`);
    assert.equal(dec.l2?.fcsValid, true);
    assert.equal(dec.l3?.checksumValid, true);
    assert.equal(dec.l4ChecksumOk, true, `${proto} L4 verification must succeed`);
    assert.ok(dec.l7Text && dec.l7Text.length > 0);
  }
  assert.ok(describeTransportProtocolOsiMapping('sctp').includes('L7'));
  console.log('✓ Test 7: Full L7->L1->L7 roundtrip across SCTP, QUIC, UDP, DCCP & TCP verified');

  // 8. Command bus & Unified Console OSI routing
  const rOsi = resolveCommandInput('osi: inspect', 'auto');
  assert.equal(rOsi.plane, 'osi');
  assert.equal(rOsi.command, 'inspect');

  const rL2 = resolveCommandInput('l2: arp', 'auto');
  assert.equal(rL2.plane, 'osi');
  assert.equal(rL2.command, 'layer:2 arp');

  const rL6 = resolveCommandInput('l6: google.com', 'auto');
  assert.equal(rL6.plane, 'osi');
  assert.equal(rL6.command, 'layer:6 google.com');

  const routeOsi = resolveUnifiedCommandRoute('osi: encap test');
  assert.equal(routeOsi.targetPlane, 'osi');
  assert.equal(routeOsi.command, 'encap test');

  const routeL3 = resolveUnifiedCommandRoute('l3: routes');
  assert.equal(routeL3.targetPlane, 'osi');
  console.log('✓ Test 8: OSI & L1-L7 command routing verified');

  // 9. Server inspection & SSRF guardrails on external probes
  const inspection = collectOsiRuntimeInspection();
  assert.equal(inspection.ok, true);
  assert.ok(inspection.layers.l1_physical.interfaceCount >= 1);
  assert.equal(inspection.layers.l2_datalink.ieee8023CodecReady, true);
  assert.equal(inspection.layers.l6_presentation.asn1AndTlsCodecReady, true);
  assert.ok(inspection.layers.l6_presentation.supportedCipherSuitesCount > 0);

  const restrictedTargets = [
    ['localhost', 443],
    ['127.0.0.1', 443],
    ['169.254.169.254', 80],
    ['10.0.0.1', 443],
    ['192.168.1.1', 443],
    ['172.16.0.5', 443],
    ['metadata.google.internal', 80],
    ['device.local', 443],
    ['example.com', 99999],
  ] as const;

  for (const [host, port] of restrictedTargets) {
    const check = await validatePublicProbeHost(host, port);
    assert.equal(check.ok, false, `Expected restricted host/port ${host}:${port} to be blocked`);
  }

  const dnsBlocked = await probeDnsLayer7('169.254.169.254');
  assert.equal(dnsBlocked.ok, false);
  const dnsBlockedLocal = await probeDnsLayer7('adb-device.local');
  assert.equal(dnsBlockedLocal.ok, false);
  const tlsBlocked = await probeTlsLayer6('127.0.0.1', 443);
  assert.equal(tlsBlocked.ok, false);
  console.log('✓ Test 9: Server OSI runtime inspection & SSRF probe guardrails verified');

  console.log('\nALL 9 OSI 7-LAYER TEST SUITES PASSED.');
}

runAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
