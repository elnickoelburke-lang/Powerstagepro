/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — 7-Layer OSI Device Scanner & Contextual Settings Planner
 * Probes all 7 OSI layers (L1 Physical -> L7 Application) using live OS inspection,
 * browser hardware capabilities, 14-channel bridge transports, and binary L1-L7 codecs,
 * discovers reachable devices/endpoints, and builds executable device settings actions.
 */

import type { OEMProfile } from '../types';
import type { TabKey } from '../components/TopNav';
import type { CentralModalActionId } from '../constants/centralUiRegistry';
import {
  OSI_LAYER_CATALOG,
  type OsiLayerNumber,
} from './osiLayerStack';
import {
  osiLayerClient,
  type OsiRuntimeInspectionSnapshot,
} from './osiLayerClient';
import {
  getVerifiedLiveChannels,
  unifiedConsoleBridge,
  type UnifiedBridgeChannelId,
  type UnifiedConsoleBridgeSnapshot,
} from './unifiedConsoleBridge';
import { setTargetSerial } from './hardwareAdbBridge';
import { sharedHostWsClient } from './hostWebSocketClient';
import { unifiedSystemStream } from './unifiedSystemStream';

export type OsiLayerDetectionStatus = 'detected' | 'ready' | 'standby';

export interface OsiDetectedLayer {
  layer: OsiLayerNumber;
  code: `L${OsiLayerNumber}`;
  name: string;
  group: 'Media / Lower' | 'Host / Upper';
  status: OsiLayerDetectionStatus;
  statusLabel: string;
  summary: string;
  detectedItems: string[];
  protocols: string[];
  latencyMs: number;
}

export interface DetectedOsiDevice {
  id: string;
  label: string;
  subtitle: string;
  platform: 'android' | 'ios' | 'network' | 'workstation';
  serial?: string;
  ipAddress?: string;
  macAddress?: string;
  channelId?: UnifiedBridgeChannelId;
  detectedLayers: OsiLayerNumber[];
  connectionState: 'connected' | 'detected_lan' | 'ready_profile';
  transportLabel: string;
}

export type DeviceSettingCategory =
  | 'connection_osi'
  | 'device_settings'
  | 'diagnostics_security'
  | 'lifecycle_stations';

export type DeviceSettingActionKind =
  | 'adb_shell'
  | 'host_cmd'
  | 'osi_probe'
  | 'auto_mdns'
  | 'detect_usb'
  | 'open_lifecycle'
  | 'open_station'
  | 'open_modal';

export interface DeviceSettingOption {
  id: string;
  category: DeviceSettingCategory;
  label: string;
  description: string;
  requiredLayer: OsiLayerNumber;
  kind: DeviceSettingActionKind;
  commandPreview?: string;
  payload?: string;
  stationTab?: TabKey;
  modalId?: CentralModalActionId;
  dangerLevel?: 'safe' | 'elevated' | 'destructive';
}

export interface OsiSevenLayerScanReport {
  scannedAtIso: string;
  totalDurationMs: number;
  detectedLayerCount: number;
  readyLayerCount: number;
  layers: OsiDetectedLayer[];
  devices: DetectedOsiDevice[];
  recommendedDeviceId: string;
  inspectionAvailable: boolean;
}

export interface DeviceSettingExecutionResult {
  ok: boolean;
  optionId: string;
  label: string;
  output: string;
  durationMs: number;
  transportUsed?: string;
}

function uniqueNonEmpty(items: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = (raw || '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function extractIpv4FromString(input?: string): string | undefined {
  if (!input) return undefined;
  const match = input.match(/\b((?:\d{1,3}\.){3}\d{1,3})\b/);
  return match ? match[1] : undefined;
}

function inferDeviceLayersFromChannel(
  channelId: UnifiedBridgeChannelId | undefined,
  hasIp: boolean
): OsiLayerNumber[] {
  if (!channelId) return hasIp ? [2, 3, 4, 6, 7] : [1, 7];
  switch (channelId) {
    case 'webusb_adb':
      return [1, 2, 4, 5, 6, 7];
    case 'webusb_fastboot':
    case 'webusb_universal':
    case 'webserial_at':
    case 'webhid':
      return [1, 2];
    case 'apple_usbmuxd':
      return [1, 2, 4, 5, 6, 7];
    case 'host_bridge':
    case 'native_webview':
      return [1, 2, 3, 4, 5, 6, 7];
    case 'switchboard_wss':
    case 'hotspot_tcp':
      return [2, 3, 4, 5, 6, 7];
    case 'udp_datagram':
    case 'quic_stream':
    case 'sctp_multistream':
    case 'dccp_datagram':
      return [3, 4, 5, 6];
    default:
      return [1, 3, 4, 7];
  }
}

function buildLayerReport(
  inspection: OsiRuntimeInspectionSnapshot | null,
  bridgeSnap: UnifiedConsoleBridgeSnapshot,
  arpOk: boolean,
  icmpOk: boolean,
  encapLayersDecoded: number,
  dnsHostSummary: string | null,
  tlsHostSummary: string | null,
  elapsedMs: number
): OsiDetectedLayer[] {
  const browserCaps = osiLayerClient.getBrowserCapabilitiesSummary();
  const liveChannels = getVerifiedLiveChannels(bridgeSnap.channels);
  const perLayerMs = Math.max(1, Math.round(elapsedMs / 7));

  const specByNum = new Map(OSI_LAYER_CATALOG.map((s) => [s.layer, s]));
  const getSpec = (n: OsiLayerNumber) => specByNum.get(n)!;

  // L1 Physical
  const l1Items = uniqueNonEmpty([
    ...(inspection?.layers.l1_physical.physicalNics || []).map((n) => `NIC ${n}`),
    browserCaps.l1WebUsb ? 'WebUSB hardware API ready' : null,
    browserCaps.l1WebSerial ? 'WebSerial UART API ready' : null,
    browserCaps.l1WebHid ? 'WebHID controller API ready' : null,
    browserCaps.l1AudioContext ? 'Acoustic BFSK audio transceiver ready' : null,
    ...liveChannels
      .filter((c) =>
        ['webusb_adb', 'webusb_fastboot', 'webserial_at', 'apple_usbmuxd', 'webusb_universal', 'webhid'].includes(c.id)
      )
      .map((c) => `${c.shortLabel}: ${c.endpointSummary}`),
  ]);
  const l1Detected =
    (inspection?.layers.l1_physical.physicalNics.length || 0) > 0 ||
    liveChannels.some((c) => c.track === 'usb');

  // L2 Data Link
  const arpCount = inspection?.layers.l2_datalink.arpNeighbors.length || 0;
  const macCount = inspection?.layers.l2_datalink.macAddresses.length || 0;
  const l2Items = uniqueNonEmpty([
    macCount > 0 ? `${macCount} local MAC interface(s)` : null,
    ...(inspection?.layers.l2_datalink.macAddresses || []).slice(0, 3).map((m) => `MAC ${m}`),
    arpCount > 0 ? `${arpCount} ARP LAN neighbor(s)` : null,
    arpOk ? 'IEEE 802.3 / ARP RFC 826 frame FCS verified' : null,
  ]);
  const l2Detected = macCount > 0 || arpCount > 0 || arpOk;

  // L3 Network
  const ipv4Ifaces = (inspection?.layers.l3_network.interfaces || []).filter(
    (i) => !i.internal && i.address
  );
  const routesCount = inspection?.layers.l3_network.routes.length || 0;
  const dnsCount = inspection?.layers.l3_network.dnsServers.length || 0;
  const l3Items = uniqueNonEmpty([
    ...ipv4Ifaces.slice(0, 3).map((i) => `${i.name}: ${i.cidr || i.address}`),
    routesCount > 0 ? `${routesCount} active kernel route(s)` : null,
    dnsCount > 0 ? `DNS: ${inspection!.layers.l3_network.dnsServers.slice(0, 2).join(', ')}` : null,
    icmpOk ? 'ICMPv4 RFC 792 header & echo checksum verified' : null,
  ]);
  const l3Detected = ipv4Ifaces.length > 0 || routesCount > 0 || icmpOk;

  // L4 Transport
  const activeListeners = Object.entries(inspection?.layers.l4_transport.listeners || {})
    .filter(([, meta]) => meta.active)
    .map(([proto, meta]) => `${proto.toUpperCase()} :${meta.boundPort}`);
  const l4Items = uniqueNonEmpty([
    ...activeListeners,
    ...liveChannels
      .filter((c) =>
        ['host_bridge', 'hotspot_tcp', 'udp_datagram', 'quic_stream', 'sctp_multistream', 'dccp_datagram'].includes(
          c.id
        )
      )
      .map((c) => `${c.shortLabel} (${c.endpointSummary})`),
    browserCaps.l4WebRtcSctp ? 'WebRTC SCTP DataChannel ready' : null,
    browserCaps.l4WebTransport ? 'WebTransport HTTP/3 QUIC ready' : null,
  ]);
  const l4Detected =
    activeListeners.length > 0 ||
    liveChannels.some((c) =>
      ['host_bridge', 'hotspot_tcp', 'udp_datagram', 'quic_stream', 'sctp_multistream', 'dccp_datagram'].includes(c.id)
    );

  // L5 Session
  const sctpAssoc = inspection?.layers.l5_session.activeSctpAssociations || 0;
  const dccpSess = inspection?.layers.l5_session.activeDccpSessions || 0;
  const l5Items = uniqueNonEmpty([
    bridgeSnap.adbTargets.length > 0 ? `${bridgeSnap.adbTargets.length} active ADB session(s)` : null,
    bridgeSnap.roomSnapshot.connected ? `Switchboard WSS room ${bridgeSnap.roomSnapshot.room || 'active'}` : null,
    bridgeSnap.hostStatus.online ? `Host Bridge session (${bridgeSnap.hostStatus.resolvedUrl || '127.0.0.1:8765'})` : null,
    sctpAssoc > 0 ? `${sctpAssoc} SCTP association(s)` : null,
    dccpSess > 0 ? `${dccpSess} DCCP session(s)` : null,
    encapLayersDecoded === 7 ? 'PSSS binary session checkpoint codec verified' : null,
  ]);
  const l5Detected =
    bridgeSnap.adbTargets.length > 0 ||
    bridgeSnap.roomSnapshot.connected ||
    bridgeSnap.hostStatus.online ||
    sctpAssoc > 0 ||
    dccpSess > 0;

  // L6 Presentation
  const cipherCount = inspection?.layers.l6_presentation.supportedCipherSuitesCount || 0;
  const l6Items = uniqueNonEmpty([
    inspection?.layers.l6_presentation.tlsVersionRange
      ? `TLS ${inspection.layers.l6_presentation.tlsVersionRange} (${cipherCount} ciphers)`
      : null,
    browserCaps.l6WebCrypto ? 'WebCrypto SubtleCrypto (AES-GCM / RSA / ECDSA) ready' : null,
    tlsHostSummary,
    encapLayersDecoded === 7 ? 'ASN.1 DER + TLS ClientHello + Deflate codec verified' : null,
  ]);
  const l6Detected = cipherCount > 0 || browserCaps.l6WebCrypto || Boolean(tlsHostSummary);

  // L7 Application
  const l7Items = uniqueNonEmpty([
    bridgeSnap.adbTargets.length > 0
      ? `ADB devices: ${bridgeSnap.adbTargets.map((t) => t.model || t.serial).join(', ')}`
      : null,
    bridgeSnap.allDevices.length > 0
      ? `${bridgeSnap.allDevices.length} attached bridge endpoint(s)`
      : null,
    inspection?.layers.l7_application.supportedProtocols?.length
      ? `Protocols: ${inspection.layers.l7_application.supportedProtocols.slice(0, 4).join(', ')}`
      : null,
    dnsHostSummary,
    `Origin ${browserCaps.l7FetchOrigin}`,
  ]);
  const l7Detected =
    bridgeSnap.adbTargets.length > 0 ||
    bridgeSnap.allDevices.length > 0 ||
    Boolean(inspection?.layers.l7_application.supportedProtocols?.length) ||
    Boolean(dnsHostSummary);

  const makeEntry = (
    layer: OsiLayerNumber,
    detected: boolean,
    items: string[],
    fallbackSummary: string
  ): OsiDetectedLayer => {
    const spec = getSpec(layer);
    const status: OsiLayerDetectionStatus = detected
      ? 'detected'
      : items.length > 0
        ? 'ready'
        : 'standby';
    return {
      layer,
      code: spec.code,
      name: spec.name,
      group: spec.group.startsWith('Media') ? 'Media / Lower' : 'Host / Upper',
      status,
      statusLabel:
        status === 'detected' ? 'Detected' : status === 'ready' ? 'Ready' : 'Standby',
      summary: items[0] || fallbackSummary,
      detectedItems: items,
      protocols: spec.protocolsInPowerStage.slice(0, 4),
      latencyMs: perLayerMs,
    };
  };

  return [
    makeEntry(1, l1Detected, l1Items, 'Attach USB, Serial, or enable host NICs to detect physical links'),
    makeEntry(2, l2Detected, l2Items, 'IEEE 802.3 / ARP frame verification ready'),
    makeEntry(3, l3Detected, l3Items, 'IPv4/IPv6 routing & ICMP probe ready'),
    makeEntry(4, l4Detected, l4Items, 'TCP / UDP / QUIC / SCTP transport channels on standby'),
    makeEntry(5, l5Detected, l5Items, 'Pair ADB, Host Bridge, or Switchboard room to establish session'),
    makeEntry(6, l6Detected, l6Items, 'TLS & WebCrypto presentation codecs ready'),
    makeEntry(7, l7Detected, l7Items, 'Application control plane ready for Android ADB & Apple iOS'),
  ];
}

function discoverDevicesAcrossOsiLayers(
  inspection: OsiRuntimeInspectionSnapshot | null,
  bridgeSnap: UnifiedConsoleBridgeSnapshot,
  selectedOem: OEMProfile,
  targetPlatform: 'android' | 'ios'
): DetectedOsiDevice[] {
  const devices: DetectedOsiDevice[] = [];
  const seenKeys = new Set<string>();

  const pushDevice = (dev: DetectedOsiDevice) => {
    const key = `${dev.platform}:${dev.serial || dev.ipAddress || dev.id}`.toLowerCase();
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    devices.push(dev);
  };

  // 1. Live ADB Targets (USB or Wireless Debugging / mDNS / TCP)
  for (const target of bridgeSnap.adbTargets) {
    const ip = extractIpv4FromString(target.serial);
    const isWireless = Boolean(ip) || target.serial.includes('_adb-tls-connect') || target.serial.includes(':');
    pushDevice({
      id: `adb:${target.serial}`,
      label: target.model ? `${target.model} (${target.serial})` : `Android Device (${target.serial})`,
      subtitle: `${isWireless ? 'Wireless ADB / TCP-IP' : 'USB ADB'} · State: ${target.state}`,
      platform: 'android',
      serial: target.serial,
      ipAddress: ip,
      channelId: isWireless ? 'host_bridge' : 'webusb_adb',
      detectedLayers: isWireless ? [2, 3, 4, 5, 6, 7] : [1, 2, 4, 5, 6, 7],
      connectionState: 'connected',
      transportLabel: isWireless ? 'Wireless ADB (L3–L7)' : 'USB ADB (L1–L7)',
    });
  }

  // 2. Other Live Bridge Devices (Apple iOS usbmuxd, Fastboot, WebSerial, Universal USB, HID, Peers)
  for (const dev of bridgeSnap.allDevices) {
    if (dev.serial && bridgeSnap.adbTargets.some((t) => t.serial === dev.serial)) {
      continue;
    }
    const isIos = dev.channelId === 'apple_usbmuxd' || /apple|iphone|ipad|ios/i.test(`${dev.label} ${dev.mode}`);
    const ip = extractIpv4FromString(`${dev.label} ${dev.serial || ''}`);
    pushDevice({
      id: `bridge:${dev.id}`,
      label: dev.label,
      subtitle: `${dev.mode} · Channel: ${dev.channelId.replace(/_/g, ' ')}`,
      platform: isIos ? 'ios' : 'android',
      serial: dev.serial,
      ipAddress: ip,
      channelId: dev.channelId,
      detectedLayers: inferDeviceLayersFromChannel(dev.channelId, Boolean(ip)),
      connectionState: 'connected',
      transportLabel: dev.mode || dev.channelId,
    });
  }

  // 3. Live Host Bridge / Current Workstation / Termux Handset Bridge
  if (bridgeSnap.hostStatus.online) {
    pushDevice({
      id: 'workstation:host_bridge',
      label: 'Local Host Bridge (This Device / Workstation)',
      subtitle: `${bridgeSnap.hostStatus.resolvedUrl || 'http://127.0.0.1:8765'} · ${bridgeSnap.hostStatus.platform || 'local daemon'}`,
      platform: 'workstation',
      ipAddress: '127.0.0.1',
      channelId: 'host_bridge',
      detectedLayers: [1, 2, 3, 4, 5, 6, 7],
      connectionState: 'connected',
      transportLabel: 'Host Bridge (L1–L7)',
    });
  }

  // 4. L2/L3 ARP LAN Neighbors discovered during OS inspection
  const arpNeighbors = inspection?.layers.l2_datalink.arpNeighbors || [];
  for (const neighbor of arpNeighbors.slice(0, 6)) {
    if (!neighbor.ipAddress || neighbor.macAddress === '00:00:00:00:00:00') continue;
    pushDevice({
      id: `lan:${neighbor.ipAddress}`,
      label: `LAN Host ${neighbor.ipAddress}`,
      subtitle: `MAC ${neighbor.macAddress} · Interface ${neighbor.device}`,
      platform: 'network',
      ipAddress: neighbor.ipAddress,
      macAddress: neighbor.macAddress,
      detectedLayers: [1, 2, 3],
      connectionState: 'detected_lan',
      transportLabel: `L2/L3 ARP Neighbor (${neighbor.device})`,
    });
  }

  // 5. Always include the currently selected target device profile so the user can configure/pair it even in standby
  const profileLabel =
    targetPlatform === 'ios'
      ? 'Apple iPhone / iPad (Selected iOS Target)'
      : `${selectedOem.manufacturer} ${selectedOem.name} (Selected Target)`;

  pushDevice({
    id: `profile:${targetPlatform}:${selectedOem.id}`,
    label: profileLabel,
    subtitle:
      targetPlatform === 'ios'
        ? 'Apple iOS · USB usbmuxd / Lockdown / MDM Supervision Profile'
        : `Android · ${selectedOem.manufacturer} ${selectedOem.name} · Ready for USB or Wireless Debugging`,
    platform: targetPlatform,
    channelId: targetPlatform === 'ios' ? 'apple_usbmuxd' : 'webusb_adb',
    detectedLayers: targetPlatform === 'ios' ? [1, 6, 7] : [1, 4, 6, 7],
    connectionState: 'ready_profile',
    transportLabel: targetPlatform === 'ios' ? 'Apple iOS Target Profile' : 'Android Target Profile',
  });

  return devices;
}

export async function runOsiSevenLayerDeviceScan(opts: {
  selectedOem: OEMProfile;
  targetPlatform: 'android' | 'ios';
  includeLiveNetworkProbes?: boolean;
  probeHostname?: string;
}): Promise<OsiSevenLayerScanReport> {
  const startedAt = Date.now();

  // Run real inspection, 14-channel hardware probe, and L1-L7 binary codec checks in parallel
  const [inspection, bridgeSnap, encap] = await Promise.all([
    osiLayerClient.refreshInspection().catch(() => null),
    unifiedConsoleBridge.probeAllChannels(true).catch(() => unifiedConsoleBridge.getSnapshot()),
    osiLayerClient.runEncapsulateRoundtrip().catch(() => null),
  ]);

  const arpRes = osiLayerClient.runArpCheck();
  const icmpRes = osiLayerClient.runIcmpCheck();

  let dnsSummary: string | null = null;
  let tlsSummary: string | null = null;
  if (opts.includeLiveNetworkProbes) {
    const targetHost = (opts.probeHostname || 'connectivitycheck.gstatic.com').trim();
    const [dnsRes, tlsRes] = await Promise.all([
      osiLayerClient.probeDns(targetHost).catch(() => null),
      osiLayerClient.probeTls(targetHost, 443).catch(() => null),
    ]);
    if (dnsRes?.ok) {
      dnsSummary = `DNS ${dnsRes.hostname}: ${(dnsRes.aRecords || []).slice(0, 2).join(', ') || 'resolved'} (${dnsRes.durationMs}ms)`;
    }
    if (tlsRes?.ok) {
      tlsSummary = `TLS ${tlsRes.protocol || 'verified'} (${tlsRes.cipher || 'cipher ok'}, ${tlsRes.durationMs}ms)`;
    }
  }

  const totalDurationMs = Math.max(1, Date.now() - startedAt);
  const layers = buildLayerReport(
    inspection,
    bridgeSnap,
    Boolean(arpRes?.ok),
    Boolean(icmpRes?.ok),
    encap?.layersDecoded || 0,
    dnsSummary,
    tlsSummary,
    totalDurationMs
  );

  const devices = discoverDevicesAcrossOsiLayers(
    inspection,
    bridgeSnap,
    opts.selectedOem,
    opts.targetPlatform
  );

  const detectedLayerCount = layers.filter((l) => l.status === 'detected').length;
  const readyLayerCount = layers.filter((l) => l.status === 'ready').length;
  const recommendedDeviceId = devices[0]?.id || `profile:${opts.targetPlatform}:${opts.selectedOem.id}`;

  unifiedSystemStream.publish({
    sourceTool: 'OsiDeviceScanner',
    plane: 'osi',
    osiLayer: 7,
    action: '7-Layer OSI Device Scan',
    level: 'success',
    ok: true,
    durationMs: totalDurationMs,
    output: `Scanned L1–L7: ${detectedLayerCount} detected, ${readyLayerCount} ready · ${devices.length} selectable device(s)`,
  });

  return {
    scannedAtIso: new Date().toISOString(),
    totalDurationMs,
    detectedLayerCount,
    readyLayerCount,
    layers,
    devices,
    recommendedDeviceId,
    inspectionAvailable: Boolean(inspection?.ok),
  };
}

export function buildDeviceSettingsPromptOptions(
  device: DetectedOsiDevice
): DeviceSettingOption[] {
  if (device.platform === 'ios') {
    return [
      {
        id: 'ios_detect_usb',
        category: 'connection_osi',
        label: 'Attach Apple iOS USB (usbmuxd)',
        description: 'Request WebUSB permission for Lightning / USB-C iPhone or iPad lockdown pairing.',
        requiredLayer: 1,
        kind: 'detect_usb',
        dangerLevel: 'safe',
      },
      {
        id: 'ios_probe_tls',
        category: 'connection_osi',
        label: 'Verify Apple MDM TLS & DNS (L6/L7)',
        description: 'Run live TLS 1.3 handshake and DNS verification against Apple device enrollment infrastructure.',
        requiredLayer: 6,
        kind: 'osi_probe',
        payload: 'tls axm-app.apple.com',
        commandPreview: 'osi: tls axm-app.apple.com',
        dangerLevel: 'safe',
      },
      {
        id: 'ios_open_supervision',
        category: 'device_settings',
        label: 'Open Apple iOS Supervision & Lockdown',
        description: 'Inspect pairing trust, iOS version, battery, diagnostics, and supervise or bypass Setup Assistant.',
        requiredLayer: 7,
        kind: 'open_station',
        stationTab: 'apple-ios',
        dangerLevel: 'safe',
      },
      {
        id: 'ios_mdm_profile',
        category: 'device_settings',
        label: 'Build & Push .mobileconfig Profile',
        description: 'Configure Wi-Fi, VPN, Restrictions, Web Clips, and MDM enrollment payloads for this iOS device.',
        requiredLayer: 7,
        kind: 'open_station',
        stationTab: 'mdm-studio',
        dangerLevel: 'safe',
      },
      {
        id: 'ios_file_transfer',
        category: 'diagnostics_security',
        label: 'Open iOS File & Media Transfer',
        description: 'Transfer configuration profiles, logs, and media files over Apple AFC / bridge channels.',
        requiredLayer: 7,
        kind: 'open_station',
        stationTab: 'file-transfer',
        dangerLevel: 'safe',
      },
      {
        id: 'ios_unpair_trust',
        category: 'diagnostics_security',
        label: 'Reset iTunes / Lockdown Trust Record',
        description: 'Clear stale host pairing records when an iPhone fails to prompt "Trust This Computer".',
        requiredLayer: 5,
        kind: 'open_modal',
        modalId: 'itunes_unpair',
        dangerLevel: 'elevated',
      },
      {
        id: 'ios_open_lifecycle',
        category: 'lifecycle_stations',
        label: '1-Click Reset & Provision Flow',
        description: 'Launch guided factory reset, pairing, and supervised provisioning workflow.',
        requiredLayer: 7,
        kind: 'open_lifecycle',
        dangerLevel: 'elevated',
      },
    ];
  }

  if (device.platform === 'network') {
    const ip = device.ipAddress || '192.168.1.1';
    return [
      {
        id: 'net_adb_connect',
        category: 'connection_osi',
        label: `Connect Wireless ADB (${ip}:5555)`,
        description: 'Attempt TCP/IP ADB session attachment to this LAN endpoint via Host Bridge.',
        requiredLayer: 4,
        kind: 'host_cmd',
        payload: `adb connect ${ip}:5555`,
        commandPreview: `adb connect ${ip}:5555`,
        dangerLevel: 'safe',
      },
      {
        id: 'net_arp_verify',
        category: 'connection_osi',
        label: `Verify L2 ARP Frame (${ip})`,
        description: 'Build and validate RFC 826 ARP resolution frame and IEEE 802.3 FCS checksum for this host.',
        requiredLayer: 2,
        kind: 'osi_probe',
        payload: `arp ${ip}`,
        commandPreview: `osi: arp ${ip}`,
        dangerLevel: 'safe',
      },
      {
        id: 'net_icmp_verify',
        category: 'diagnostics_security',
        label: `Verify L3 ICMPv4 Echo (${ip})`,
        description: 'Build and validate RFC 792 IPv4 + ICMP echo checksum targeting this network endpoint.',
        requiredLayer: 3,
        kind: 'osi_probe',
        payload: `icmp ${ip}`,
        commandPreview: `osi: icmp ${ip}`,
        dangerLevel: 'safe',
      },
      {
        id: 'net_tls_probe',
        category: 'diagnostics_security',
        label: `Probe L6 TLS Handshake (${ip}:443)`,
        description: 'Inspect TLS protocol version, negotiated cipher suite, and certificate chain on port 443.',
        requiredLayer: 6,
        kind: 'osi_probe',
        payload: `tls ${ip}`,
        commandPreview: `osi: tls ${ip}`,
        dangerLevel: 'safe',
      },
      {
        id: 'net_open_console',
        category: 'lifecycle_stations',
        label: 'Open Multi-Transport Console & OSI Inspector',
        description: 'Switch to the live console bridge for custom L1–L7 frame encapsulation and transport routing.',
        requiredLayer: 7,
        kind: 'open_station',
        stationTab: 'command-console',
        dangerLevel: 'safe',
      },
    ];
  }

  if (device.platform === 'workstation') {
    return [
      {
        id: 'host_mdns_autoconnect',
        category: 'connection_osi',
        label: 'Auto-Connect Wireless Phones (mDNS)',
        description: 'Scan local Android Wireless Debugging mDNS services and attach paired phones automatically.',
        requiredLayer: 5,
        kind: 'auto_mdns',
        commandPreview: 'adb mdns services -> adb connect',
        dangerLevel: 'safe',
      },
      {
        id: 'host_adb_devices',
        category: 'connection_osi',
        label: 'List Connected ADB Devices',
        description: 'Query local Host Bridge for all USB and wireless Android targets currently attached.',
        requiredLayer: 7,
        kind: 'host_cmd',
        payload: 'adb devices -l',
        commandPreview: 'adb devices -l',
        dangerLevel: 'safe',
      },
      {
        id: 'host_pair_this_phone',
        category: 'device_settings',
        label: 'Pair This Phone (Wireless Debugging)',
        description: 'Enter Android Wireless Debugging 6-digit pairing code to control this handset without a cable.',
        requiredLayer: 5,
        kind: 'open_lifecycle',
        dangerLevel: 'safe',
      },
      {
        id: 'host_osi_audit',
        category: 'diagnostics_security',
        label: 'Full L1–L7 Stack Audit',
        description: 'Run full OS NIC, ARP, routing, L4 listeners, TLS cipher, and wire roundtrip verification.',
        requiredLayer: 1,
        kind: 'osi_probe',
        payload: 'inspect',
        commandPreview: 'osi: inspect',
        dangerLevel: 'safe',
      },
      {
        id: 'host_open_console',
        category: 'lifecycle_stations',
        label: 'Open Live Console Bridge',
        description: 'Open full interactive PowerShell, ADB, Serial COM, and OSI protocol workbench.',
        requiredLayer: 7,
        kind: 'open_station',
        stationTab: 'command-console',
        dangerLevel: 'safe',
      },
    ];
  }

  // Android device (connected or selected target profile)
  return [
    // Connection & OSI Layer Controls
    {
      id: 'android_mdns_connect',
      category: 'connection_osi',
      label: 'Auto-Connect via Wireless Debugging (mDNS)',
      description: 'Discover and connect paired Android phones over Wi-Fi without needing a USB cable.',
      requiredLayer: 5,
      kind: 'auto_mdns',
      commandPreview: 'adb mdns services -> auto-connect',
      dangerLevel: 'safe',
    },
    {
      id: 'android_enable_tcpip',
      category: 'connection_osi',
      label: 'Enable Wireless ADB on Port 5555',
      description: 'Switch an attached USB ADB phone to TCP/IP mode so it remains reachable over Wi-Fi.',
      requiredLayer: 4,
      kind: 'host_cmd',
      payload: device.serial ? `adb -s ${device.serial} tcpip 5555` : 'adb tcpip 5555',
      commandPreview: device.serial ? `adb -s ${device.serial} tcpip 5555` : 'adb tcpip 5555',
      dangerLevel: 'safe',
    },
    {
      id: 'android_detect_usb',
      category: 'connection_osi',
      label: 'Attach / Detect USB Handset (L1)',
      description: 'Open browser WebUSB device picker to bind ADB, Fastboot, MTP, or OEM download mode.',
      requiredLayer: 1,
      kind: 'detect_usb',
      dangerLevel: 'safe',
    },
    {
      id: 'android_pair_wireless',
      category: 'connection_osi',
      label: 'Pair This Phone (6-Digit Code / QR)',
      description: 'Open inline Wireless Debugging pairing & QR provisioning flow for this handset.',
      requiredLayer: 5,
      kind: 'open_lifecycle',
      dangerLevel: 'safe',
    },

    // Device System Settings & Toggles (Real ADB settings commands)
    {
      id: 'android_stay_awake_on',
      category: 'device_settings',
      label: 'Keep Screen Awake While Charging',
      description: 'Prevent screen sleep during bench staging and file transfers while USB/AC powered.',
      requiredLayer: 7,
      kind: 'adb_shell',
      payload: 'settings put global stay_on_while_plugged_in 3',
      commandPreview: 'settings put global stay_on_while_plugged_in 3',
      dangerLevel: 'safe',
    },
    {
      id: 'android_screen_timeout_5m',
      category: 'device_settings',
      label: 'Set Screen Timeout to 5 Minutes',
      description: 'Extend display timeout to 300 seconds for uninterrupted diagnostics and setup.',
      requiredLayer: 7,
      kind: 'adb_shell',
      payload: 'settings put system screen_off_timeout 300000',
      commandPreview: 'settings put system screen_off_timeout 300000',
      dangerLevel: 'safe',
    },
    {
      id: 'android_fast_animations',
      category: 'device_settings',
      label: 'Speed Up UI Animations (0.5x)',
      description: 'Set window, transition, and animator scales to 0.5x for snappier staging navigation.',
      requiredLayer: 7,
      kind: 'adb_shell',
      payload:
        'settings put global window_animation_scale 0.5 && settings put global transition_animation_scale 0.5 && settings put global animator_duration_scale 0.5',
      commandPreview: 'settings put global *_animation_scale 0.5',
      dangerLevel: 'safe',
    },
    {
      id: 'android_complete_oobe',
      category: 'device_settings',
      label: 'Mark Setup Wizard Complete (Exit OOBE)',
      description: 'Set Android user_setup_complete and device_provisioned flags for authorized staging.',
      requiredLayer: 7,
      kind: 'adb_shell',
      payload:
        'settings put secure user_setup_complete 1 && settings put global device_provisioned 1',
      commandPreview: 'settings put secure user_setup_complete 1',
      dangerLevel: 'elevated',
    },
    {
      id: 'android_toggle_wifi_on',
      category: 'device_settings',
      label: 'Enable Wi-Fi Radio (L2/L3)',
      description: 'Turn on the device Wi-Fi service via Android cmd wifi for wireless bridge connectivity.',
      requiredLayer: 2,
      kind: 'adb_shell',
      payload: 'svc wifi enable',
      commandPreview: 'svc wifi enable',
      dangerLevel: 'safe',
    },

    // Diagnostics & Inspection
    {
      id: 'android_device_snapshot',
      category: 'diagnostics_security',
      label: 'Read Model, OS, Battery & Wi-Fi IP',
      description: 'Query live Android build properties, battery health/level, and current WLAN IPv4 address.',
      requiredLayer: 7,
      kind: 'adb_shell',
      payload:
        'echo "Model: $(getprop ro.product.model)" && echo "Android: $(getprop ro.build.version.release) (SDK $(getprop ro.build.version.sdk))" && echo "Serial: $(getprop ro.serialno)" && dumpsys battery | head -n 10 && ip -4 addr show wlan0 2>/dev/null | grep inet || true',
      commandPreview: 'getprop + dumpsys battery + ip addr wlan0',
      dangerLevel: 'safe',
    },
    {
      id: 'android_list_user_apps',
      category: 'diagnostics_security',
      label: 'List Installed Third-Party Apps',
      description: 'Audit all user-installed packages on the selected Android handset.',
      requiredLayer: 7,
      kind: 'adb_shell',
      payload: 'pm list packages -3 | head -n 40',
      commandPreview: 'pm list packages -3',
      dangerLevel: 'safe',
    },
    {
      id: 'android_open_hardware',
      category: 'diagnostics_security',
      label: 'Open Hardware Triage, CSC & Debloat',
      description: 'Launch modem triage, Samsung CSC region tools, and carrier package debloater inline.',
      requiredLayer: 7,
      kind: 'open_station',
      stationTab: 'hardware',
      dangerLevel: 'safe',
    },
    {
      id: 'android_open_files',
      category: 'diagnostics_security',
      label: 'Open File Transfer (ADB Sync / MTP)',
      description: 'Push APKs, pull logs, or transfer media directly to and from the selected handset.',
      requiredLayer: 7,
      kind: 'open_station',
      stationTab: 'file-transfer',
      dangerLevel: 'safe',
    },

    // Power & Lifecycle Stations
    {
      id: 'android_reboot_normal',
      category: 'lifecycle_stations',
      label: 'Reboot Device (Normal)',
      description: 'Gracefully restart the selected Android device to apply system settings.',
      requiredLayer: 7,
      kind: 'adb_shell',
      payload: 'reboot',
      commandPreview: 'adb reboot',
      dangerLevel: 'destructive',
    },
    {
      id: 'android_reboot_bootloader',
      category: 'lifecycle_stations',
      label: 'Reboot to Bootloader / Fastboot',
      description: 'Restart into L1 bootloader mode for Fastboot or OEM firmware inspection.',
      requiredLayer: 1,
      kind: 'adb_shell',
      payload: 'reboot bootloader',
      commandPreview: 'adb reboot bootloader',
      dangerLevel: 'destructive',
    },
    {
      id: 'android_open_mdm',
      category: 'lifecycle_stations',
      label: 'Open Enterprise MDM & Policy Studio',
      description: 'Configure Device Owner policies, Intune / SOTI / AMAPI enrollment, and kiosk locks.',
      requiredLayer: 7,
      kind: 'open_station',
      stationTab: 'mdm-studio',
      dangerLevel: 'safe',
    },
    {
      id: 'android_open_console',
      category: 'lifecycle_stations',
      label: 'Open Live Console Shell',
      description: 'Jump directly into the interactive ADB, PowerShell, Fastboot, and OSI console.',
      requiredLayer: 7,
      kind: 'open_station',
      stationTab: 'command-console',
      dangerLevel: 'safe',
    },
  ];
}

export async function executeDeviceSettingOption(
  option: DeviceSettingOption,
  device: DetectedOsiDevice,
  callbacks: {
    onSelectTab: (tab: TabKey) => void;
    onOpenModal: (modalId: CentralModalActionId) => void;
    onAutoDetectUsb: () => void;
    onOpenLifecycle: () => void;
    onClosePrompt?: () => void;
  }
): Promise<DeviceSettingExecutionResult> {
  const startedAt = Date.now();

  if (device.serial) {
    setTargetSerial(device.serial);
  }

  if (option.kind === 'open_station' && option.stationTab) {
    callbacks.onSelectTab(option.stationTab);
    callbacks.onClosePrompt?.();
    return {
      ok: true,
      optionId: option.id,
      label: option.label,
      output: `Opened ${option.label} inline for ${device.label}.`,
      durationMs: Math.max(1, Date.now() - startedAt),
      transportUsed: 'Inline Workbench',
    };
  }

  if (option.kind === 'open_modal' && option.modalId) {
    callbacks.onOpenModal(option.modalId);
    callbacks.onClosePrompt?.();
    return {
      ok: true,
      optionId: option.id,
      label: option.label,
      output: `Opened ${option.label}.`,
      durationMs: Math.max(1, Date.now() - startedAt),
      transportUsed: 'Dialog',
    };
  }

  if (option.kind === 'open_lifecycle') {
    callbacks.onOpenLifecycle();
    callbacks.onClosePrompt?.();
    return {
      ok: true,
      optionId: option.id,
      label: option.label,
      output: `Opened 1-Click Reset, Pairing & Provisioning for ${device.label}.`,
      durationMs: Math.max(1, Date.now() - startedAt),
      transportUsed: 'Lifecycle Flow',
    };
  }

  if (option.kind === 'detect_usb') {
    callbacks.onAutoDetectUsb();
    return {
      ok: true,
      optionId: option.id,
      label: option.label,
      output: 'Launched browser USB / hardware attachment prompt.',
      durationMs: Math.max(1, Date.now() - startedAt),
      transportUsed: 'WebUSB L1',
    };
  }

  if (option.kind === 'auto_mdns') {
    const res = await sharedHostWsClient.autoConnectWirelessAdb();
    await unifiedConsoleBridge.probeAllChannels(true).catch(() => null);
    const out = res.ok
      ? res.connectedEndpoints && res.connectedEndpoints.length > 0
        ? `Connected wireless ADB: ${res.connectedEndpoints.join(', ')}`
        : res.stdout?.trim() || 'Connected to paired Wireless Debugging device.'
      : res.error ||
        res.stderr?.trim() ||
        'No paired Wireless Debugging services advertising right now. Pair once via Reset & Provision -> Pair This Phone.';
    return {
      ok: res.ok,
      optionId: option.id,
      label: option.label,
      output: out,
      durationMs: Math.max(1, Date.now() - startedAt),
      transportUsed: 'Wireless ADB mDNS (L5)',
    };
  }

  if (option.kind === 'osi_probe' && option.payload) {
    const res = await osiLayerClient.executeConsoleCommand(option.payload);
    return {
      ok: res.ok,
      optionId: option.id,
      label: option.label,
      output: res.output,
      durationMs: Math.max(1, Date.now() - startedAt),
      transportUsed: `OSI L${option.requiredLayer} Probe`,
    };
  }

  if (option.kind === 'host_cmd' && option.payload) {
    const res = await unifiedConsoleBridge.executeCommand(option.payload, {
      preferredPlane: 'powershell',
    });
    const text = (res.output || '').trim();
    return {
      ok: res.ok,
      optionId: option.id,
      label: option.label,
      output:
        text ||
        (res.ok
          ? `Executed: ${option.payload}`
          : 'Host Bridge standby — start local Host Bridge on port 8765 or pair this phone to execute host commands.'),
      durationMs: Math.max(1, Date.now() - startedAt),
      transportUsed: res.modeTag || 'Host Bridge',
    };
  }

  if (option.kind === 'adb_shell' && option.payload) {
    const res = await unifiedConsoleBridge.executeCommand(option.payload, {
      preferredPlane: 'adb',
    });
    const text = (res.output || '').trim();
    return {
      ok: res.ok,
      optionId: option.id,
      label: option.label,
      output:
        text ||
        (res.ok
          ? `Applied setting on ${device.label}: ${option.commandPreview || option.payload}`
          : 'Device not currently attached over ADB. Use "Auto-Connect via Wireless Debugging" or "Pair This Phone" above first.'),
      durationMs: Math.max(1, Date.now() - startedAt),
      transportUsed: res.modeTag || 'ADB Shell (L7)',
    };
  }

  return {
    ok: false,
    optionId: option.id,
    label: option.label,
    output: 'Unsupported setting action.',
    durationMs: Math.max(1, Date.now() - startedAt),
  };
}

export type LiveToggleKey =
  | 'stayAwake'
  | 'wifiEnabled'
  | 'bluetoothEnabled'
  | 'showTouches'
  | 'fastAnimations'
  | 'extendedTimeout'
  | 'setupComplete';

export interface DeviceLiveToggleSpec {
  key: LiveToggleKey;
  label: string;
  description: string;
  requiredLayer: OsiLayerNumber;
  onLabel: string;
  offLabel: string;
  onCommand: string;
  offCommand: string;
}

export interface LiveDeviceSettingsSnapshot {
  status: 'live' | 'standby';
  readAtIso: string;
  durationMs: number;
  sourceLabel: string;
  values: Record<LiveToggleKey, boolean | null>;
  rawDisplay: Partial<Record<LiveToggleKey, string>>;
}

export const ANDROID_LIVE_TOGGLE_SPECS: DeviceLiveToggleSpec[] = [
  {
    key: 'stayAwake',
    label: 'Stay Awake While Charging',
    description: 'Keep screen awake while connected to USB or AC power.',
    requiredLayer: 7,
    onLabel: 'ON (Charging)',
    offLabel: 'OFF',
    onCommand: 'settings put global stay_on_while_plugged_in 3',
    offCommand: 'settings put global stay_on_while_plugged_in 0',
  },
  {
    key: 'wifiEnabled',
    label: 'Wi-Fi Radio',
    description: 'Enable or disable the Android Wi-Fi adapter (L2/L3).',
    requiredLayer: 2,
    onLabel: 'ON',
    offLabel: 'OFF',
    onCommand: 'svc wifi enable',
    offCommand: 'svc wifi disable',
  },
  {
    key: 'bluetoothEnabled',
    label: 'Bluetooth Radio',
    description: 'Toggle local Bluetooth radio for peripheral pairing (L1/L2).',
    requiredLayer: 1,
    onLabel: 'ON',
    offLabel: 'OFF',
    onCommand: 'svc bluetooth enable',
    offCommand: 'svc bluetooth disable',
  },
  {
    key: 'showTouches',
    label: 'Show Visual Touches',
    description: 'Display visual tap feedback for touch digitizer QC verification.',
    requiredLayer: 7,
    onLabel: 'ON',
    offLabel: 'OFF',
    onCommand: 'settings put system show_touches 1',
    offCommand: 'settings put system show_touches 0',
  },
  {
    key: 'fastAnimations',
    label: 'Fast UI Animations (0.5x)',
    description: 'Speed up window, transition, and animator scales (0.5x vs 1.0x).',
    requiredLayer: 7,
    onLabel: '0.5x Fast',
    offLabel: '1.0x Normal',
    onCommand:
      'settings put global window_animation_scale 0.5 && settings put global transition_animation_scale 0.5 && settings put global animator_duration_scale 0.5',
    offCommand:
      'settings put global window_animation_scale 1.0 && settings put global transition_animation_scale 1.0 && settings put global animator_duration_scale 1.0',
  },
  {
    key: 'extendedTimeout',
    label: '5-Minute Screen Timeout',
    description: 'Switch between 300s bench timeout and standard 60s display sleep.',
    requiredLayer: 7,
    onLabel: '5 min',
    offLabel: '1 min',
    onCommand: 'settings put system screen_off_timeout 300000',
    offCommand: 'settings put system screen_off_timeout 60000',
  },
  {
    key: 'setupComplete',
    label: 'Setup Wizard Complete (OOBE)',
    description: 'Toggle Android user_setup_complete and device_provisioned flags.',
    requiredLayer: 7,
    onLabel: 'Complete',
    offLabel: 'Pending',
    onCommand:
      'settings put secure user_setup_complete 1 && settings put global device_provisioned 1',
    offCommand: 'settings put secure user_setup_complete 0',
  },
];

const EMPTY_TOGGLE_VALUES: Record<LiveToggleKey, boolean | null> = {
  stayAwake: null,
  wifiEnabled: null,
  bluetoothEnabled: null,
  showTouches: null,
  fastAnimations: null,
  extendedTimeout: null,
  setupComplete: null,
};

const BATCHED_ANDROID_STATE_READ_CMD =
  'printf "PS_STAY=%s\\nPS_WIFI=%s\\nPS_BT=%s\\nPS_TOUCH=%s\\nPS_ANIM=%s\\nPS_TIMEOUT=%s\\nPS_OOBE=%s\\n" "$(settings get global stay_on_while_plugged_in 2>/dev/null)" "$(settings get global wifi_on 2>/dev/null)" "$(settings get global bluetooth_on 2>/dev/null)" "$(settings get system show_touches 2>/dev/null)" "$(settings get global animator_duration_scale 2>/dev/null)" "$(settings get system screen_off_timeout 2>/dev/null)" "$(settings get secure user_setup_complete 2>/dev/null)"';

export function parseLiveAndroidSettingsOutput(rawOutput: string): {
  parsedAny: boolean;
  values: Record<LiveToggleKey, boolean | null>;
  rawDisplay: Partial<Record<LiveToggleKey, string>>;
} {
  const kv = new Map<string, string>();
  for (const line of rawOutput.split(/\r?\n/)) {
    const m = line.trim().match(/^(PS_[A-Z]+)=(.*)$/);
    if (m) {
      kv.set(m[1], m[2].trim());
    }
  }

  const values: Record<LiveToggleKey, boolean | null> = { ...EMPTY_TOGGLE_VALUES };
  const rawDisplay: Partial<Record<LiveToggleKey, string>> = {};
  let parsedAny = false;

  const isPresent = (v: string | undefined): v is string =>
    Boolean(v && v !== 'null' && v !== 'undefined');

  const stay = kv.get('PS_STAY');
  if (isPresent(stay) && !Number.isNaN(Number(stay))) {
    const n = Number(stay);
    values.stayAwake = n > 0;
    rawDisplay.stayAwake = n > 0 ? `ON (mode ${n})` : 'OFF';
    parsedAny = true;
  }

  const wifi = kv.get('PS_WIFI');
  if (isPresent(wifi) && !Number.isNaN(Number(wifi))) {
    const on = Number(wifi) >= 1;
    values.wifiEnabled = on;
    rawDisplay.wifiEnabled = on ? 'ON' : 'OFF';
    parsedAny = true;
  }

  const bt = kv.get('PS_BT');
  if (isPresent(bt) && !Number.isNaN(Number(bt))) {
    const on = Number(bt) >= 1;
    values.bluetoothEnabled = on;
    rawDisplay.bluetoothEnabled = on ? 'ON' : 'OFF';
    parsedAny = true;
  }

  const touch = kv.get('PS_TOUCH');
  if (isPresent(touch) && !Number.isNaN(Number(touch))) {
    const on = Number(touch) >= 1;
    values.showTouches = on;
    rawDisplay.showTouches = on ? 'ON' : 'OFF';
    parsedAny = true;
  }

  const anim = kv.get('PS_ANIM');
  if (isPresent(anim) && !Number.isNaN(Number(anim))) {
    const scale = Number(anim);
    values.fastAnimations = scale <= 0.5;
    rawDisplay.fastAnimations = `${scale}x`;
    parsedAny = true;
  }

  const timeout = kv.get('PS_TIMEOUT');
  if (isPresent(timeout) && !Number.isNaN(Number(timeout))) {
    const ms = Number(timeout);
    values.extendedTimeout = ms >= 300000;
    rawDisplay.extendedTimeout = ms >= 60000 ? `${Math.round(ms / 60000)}m` : `${Math.round(ms / 1000)}s`;
    parsedAny = true;
  }

  const oobe = kv.get('PS_OOBE');
  if (isPresent(oobe) && !Number.isNaN(Number(oobe))) {
    const done = Number(oobe) >= 1;
    values.setupComplete = done;
    rawDisplay.setupComplete = done ? 'Complete' : 'Pending';
    parsedAny = true;
  }

  return { parsedAny, values, rawDisplay };
}

export async function readLiveDeviceSettingsSnapshot(
  device: DetectedOsiDevice
): Promise<LiveDeviceSettingsSnapshot> {
  const startedAt = Date.now();
  const bridgeSnap = unifiedConsoleBridge.getSnapshot();
  const liveChannels = getVerifiedLiveChannels(bridgeSnap.channels);
  const hasAdbPath =
    device.connectionState === 'connected' ||
    bridgeSnap.adbTargets.length > 0 ||
    liveChannels.some((c) =>
      ['webusb_adb', 'host_bridge', 'native_webview', 'switchboard_wss', 'hotspot_tcp'].includes(c.id)
    );

  if (device.platform !== 'android' || !hasAdbPath) {
    return {
      status: 'standby',
      readAtIso: new Date().toISOString(),
      durationMs: Math.max(1, Date.now() - startedAt),
      sourceLabel:
        device.platform === 'ios'
          ? 'Apple iOS lockdown/supervision profile'
          : 'Standby — pair or connect device to read live settings',
      values: { ...EMPTY_TOGGLE_VALUES },
      rawDisplay: {},
    };
  }

  if (device.serial) {
    setTargetSerial(device.serial);
  }

  try {
    const res = await unifiedConsoleBridge.executeCommand(BATCHED_ANDROID_STATE_READ_CMD, {
      preferredPlane: 'adb',
    });
    const parsed = parseLiveAndroidSettingsOutput(res.output || '');
    if (res.ok && parsed.parsedAny) {
      return {
        status: 'live',
        readAtIso: new Date().toISOString(),
        durationMs: Math.max(1, Date.now() - startedAt),
        sourceLabel: res.modeTag || 'Live ADB Shell',
        values: parsed.values,
        rawDisplay: parsed.rawDisplay,
      };
    }
  } catch {
    // Graceful standby fallback below
  }

  return {
    status: 'standby',
    readAtIso: new Date().toISOString(),
    durationMs: Math.max(1, Date.now() - startedAt),
    sourceLabel: 'Standby — attach ADB or pair wireless debugging to read live state',
    values: { ...EMPTY_TOGGLE_VALUES },
    rawDisplay: {},
  };
}

export async function executeLiveDeviceToggle(
  spec: DeviceLiveToggleSpec,
  nextEnabled: boolean,
  device: DetectedOsiDevice
): Promise<DeviceSettingExecutionResult> {
  const startedAt = Date.now();
  if (device.serial) {
    setTargetSerial(device.serial);
  }
  const cmd = nextEnabled ? spec.onCommand : spec.offCommand;
  const res = await unifiedConsoleBridge.executeCommand(cmd, { preferredPlane: 'adb' });
  const text = (res.output || '').trim();
  const targetLabel = nextEnabled ? spec.onLabel : spec.offLabel;

  return {
    ok: res.ok,
    optionId: `toggle:${spec.key}`,
    label: `${spec.label} → ${targetLabel}`,
    output:
      text ||
      (res.ok
        ? `Set ${spec.label} to ${targetLabel} on ${device.label}.`
        : 'Device not currently attached over ADB. Use "Auto-Connect (mDNS)" or "Pair This Phone" first.'),
    durationMs: Math.max(1, Date.now() - startedAt),
    transportUsed: res.modeTag || 'ADB Shell (L7)',
  };
}

export type BatchQueueItem =
  | { kind: 'toggle'; id: string; spec: DeviceLiveToggleSpec; desiredState: boolean }
  | { kind: 'option'; id: string; option: DeviceSettingOption };

export interface BatchExecutionSummary {
  total: number;
  succeeded: number;
  failed: number;
  totalDurationMs: number;
  results: DeviceSettingExecutionResult[];
}

export async function executeBatchDeviceQueue(
  items: BatchQueueItem[],
  device: DetectedOsiDevice,
  callbacks: {
    onSelectTab: (tab: TabKey) => void;
    onOpenModal: (modalId: CentralModalActionId) => void;
    onAutoDetectUsb: () => void;
    onOpenLifecycle: () => void;
    onClosePrompt?: () => void;
  },
  onProgress?: (step: { index: number; total: number; label: string }) => void
): Promise<BatchExecutionSummary> {
  const startedAt = Date.now();
  const results: DeviceSettingExecutionResult[] = [];
  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const label =
      item.kind === 'toggle'
        ? `${item.spec.label} → ${item.desiredState ? item.spec.onLabel : item.spec.offLabel}`
        : item.option.label;
    onProgress?.({ index: i + 1, total: items.length, label });

    const res =
      item.kind === 'toggle'
        ? await executeLiveDeviceToggle(item.spec, item.desiredState, device)
        : await executeDeviceSettingOption(item.option, device, {
            ...callbacks,
            // Do not close the popup mid-batch; only close if it's the final item and navigates away
            onClosePrompt: i === items.length - 1 ? callbacks.onClosePrompt : undefined,
          });

    results.push(res);
    if (res.ok) succeeded += 1;
    else failed += 1;
  }

  const totalDurationMs = Math.max(1, Date.now() - startedAt);
  unifiedSystemStream.publish({
    sourceTool: 'OsiDeviceBatch',
    plane: 'osi',
    osiLayer: 7,
    action: `Batch Apply (${succeeded}/${items.length} OK)`,
    level: failed === 0 ? 'success' : succeeded > 0 ? 'warn' : 'info',
    ok: failed === 0,
    durationMs: totalDurationMs,
    output: `Batch applied ${succeeded}/${items.length} settings on ${device.label} in ${totalDurationMs}ms.`,
  });

  return {
    total: items.length,
    succeeded,
    failed,
    totalDurationMs,
    results,
  };
}

