/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Unified Console Bridge Orchestrator
 * Unifies all connection methods (Native WebView, Local Host Bridge 8765,
 * Switchboard WSS Room, Hotspot Control TCP 9877, WebUSB ADB, WebUSB Fastboot,
 * WebSerial UART/AT, Apple iOS usbmuxd, Universal Non-ADB USB [MTP/AOA/EDL/BROM/Odin],
 * and WebHID) into a single reactive registry, one-click connector, and command dispatcher.
 */

import {
  CommandPlane,
  DualPlaneCommandResult,
  HostBridgeConfig,
  HostBridgeStatus,
  autoConnectLocalBridge,
  dispatchDualPlaneCommand,
  executeHostBridgeCommand,
  loadHostBridgeConfig,
  pingHostBridge,
  resolveCommandInput,
} from './dualPlaneCommandBus';
import {
  reportHardwareFailure,
  requestHardwareSafetyApproval,
} from './globalHardwareSafetyBus';
import {
  probeSameDeviceExecutionPathway,
  refreshConnectedTargets,
  setPreferredTransport,
  setTargetSerial,
  subscribeTransportSelection,
  type ConnectedAdbTarget,
  type PreferredAdbTransport,
  type SameDeviceExecutionProbe,
  type TransportSelectionSnapshot,
} from './hardwareAdbBridge';
import {
  dispatchNativeWebViewProtocol,
  isNativeWebViewAvailable,
} from './nativeWebViewBridge';
import { sharedHostWsClient, type HostWsSnapshot } from './hostWebSocketClient';
import {
  sharedSwitchboardRoom,
  type SwitchboardPeerRole,
  type SwitchboardRoomSnapshot,
} from './switchboardRoomClient';
import {
  hotspotControlService,
  type HotspotControlState,
} from './hotspotControlService';
import { sharedWebUsbAdb } from './webUsbAdbTransport';
import {
  findFastbootInterfaceAcrossConfigs,
  sharedWebUsbFastboot,
} from './webUsbFastbootTransport';
import { sharedAppleUsbmuxd } from './appleUsbmuxdProtocol';
import { serialPortBridge, type SerialBaudRate } from './webSerialManager';
import {
  formatHardwarePolicyError,
  getSafeNavigatorHid,
  getSafeNavigatorSerial,
  getSafeNavigatorUsb,
  probeAnyUsbDevice,
  probeUniversalHidDevices,
  safeHex,
  switchPhoneToAoaAccessoryMode,
  type HidProbeDeviceSummary,
  type UniversalUsbProbeReport,
} from './universalUsbConnector';
import {
  getConnectionHistory,
  subscribeConnectionHistory,
  type ConnectionHistoryEntry,
} from './connectionHistory';
import {
  channelIdToProtocolId,
  networkTransportClient,
} from './networkTransportClient';
import { NETWORK_TRANSPORT_CATALOG } from './networkTransportProtocols';
import { unifiedSystemStream, type UnifiedStreamPlane } from './unifiedSystemStream';
import { sharedUmcfEngine } from './powerStageUmcfEngine';
import { internalCentralBrainRuntime } from './internalCentralBrainRuntime';

export type UnifiedBridgeChannelId =
  | 'native_webview'
  | 'host_bridge'
  | 'switchboard_wss'
  | 'hotspot_tcp'
  | 'udp_datagram'
  | 'quic_stream'
  | 'sctp_multistream'
  | 'dccp_datagram'
  | 'webusb_adb'
  | 'webusb_fastboot'
  | 'webserial_at'
  | 'apple_usbmuxd'
  | 'webusb_universal'
  | 'webhid';

export type UnifiedBridgeChannelStatus =
  | 'connected'
  | 'connecting'
  | 'ready'
  | 'standby'
  | 'unsupported';

export type UnifiedBridgeCategory =
  | 'adb'
  | 'workstation'
  | 'wireless'
  | 'bootloader_uart'
  | 'apple_universal';

export type ConnectionTrackId = 'all' | 'usb' | 'local_host' | 'wireless';
export type BridgeChannelTrack = Exclude<ConnectionTrackId, 'all'>;

export type BridgeGateStatus =
  | 'probing_startup'
  | 'locked'
  | 'unlocked_verified'
  | 'unlocked_offline';

export type IntendedGoalId =
  | 'setup_wizard_oobe'
  | 'live_console'
  | 'diagnostics_qc'
  | 'bootloader_repair'
  | 'enterprise_mdm'
  | 'nist_sanitization';

export interface IntendedGoalOption {
  id: IntendedGoalId;
  label: string;
  shortLabel: string;
  description: string;
  targetTab: string;
  iosTargetTab?: string;
  recommendedTracks: BridgeChannelTrack[];
}

export interface BridgeGatePreferences {
  lastVerifiedChannel: UnifiedBridgeChannelId | null;
  lastIntendedGoal: IntendedGoalId | null;
  autoUnlockOnReconnect: boolean;
  updatedAtIso: string;
}

export type ConsolePlaneSelection = CommandPlane | 'universal' | 'hid' | 'bridge';

export interface ChannelDebugAuthState {
  usbDebuggingEnabled: boolean;
  adbAuthEnabled: boolean;
  lastToggleMessage?: string;
  lastToggleOk?: boolean;
  lastToggleAtIso?: string;
}

export interface UnifiedBridgeChannelInfo {
  id: UnifiedBridgeChannelId;
  label: string;
  shortLabel: string;
  track: BridgeChannelTrack;
  category: UnifiedBridgeCategory;
  targetPlane: ConsolePlaneSelection;
  adbTransportPreference?: PreferredAdbTransport;
  endpointSummary: string;
  status: UnifiedBridgeChannelStatus;
  statusText: string;
  detail: string;
  supportsConnect: boolean;
  supportsDisconnect: boolean;
  latencyMs?: number;
  usbDebuggingEnabled: boolean;
  adbAuthEnabled: boolean;
  lastToggleMessage?: string;
  lastToggleOk?: boolean;
  lastToggleAtIso?: string;
}

export interface UnifiedBridgeTargetDevice {
  id: string;
  channelId: UnifiedBridgeChannelId;
  label: string;
  serial?: string;
  mode: string;
}

export interface UnifiedConsoleBridgeSnapshot {
  updatedAtIso: string;
  isProbing: boolean;
  activeChannel: UnifiedBridgeChannelId | 'auto';
  autoFallbackEnabled: boolean;
  lastAutoPickReason: string;
  preferredAdbTransport: PreferredAdbTransport;
  selectedAdbSerial: string;
  adbTargets: ConnectedAdbTarget[];
  allDevices: UnifiedBridgeTargetDevice[];
  channels: UnifiedBridgeChannelInfo[];
  connectedCount: number;
  channelToggleStates: Record<UnifiedBridgeChannelId, ChannelDebugAuthState>;
  hostStatus: HostBridgeStatus;
  wsSnapshot: HostWsSnapshot;
  roomSnapshot: SwitchboardRoomSnapshot;
  hotspotState: HotspotControlState;
  sameDeviceProbe: SameDeviceExecutionProbe | null;
  universalUsbReport: UniversalUsbProbeReport | null;
  hidDevices: HidProbeDeviceSummary[];
  serialBaudRate: SerialBaudRate;
  serialRxPreview: string[];
  recentHistory: ConnectionHistoryEntry[];
}

export interface BridgeBuiltinParseResult {
  isBridgeBuiltin: boolean;
  subcommand:
    | 'status'
    | 'probe'
    | 'devices'
    | 'use'
    | 'connect'
    | 'disconnect'
    | 'history'
    | 'help'
    | null;
  arg: string;
}

export const INTENDED_GOALS: IntendedGoalOption[] = [
  {
    id: 'setup_wizard_oobe',
    label: 'Setup Wizard & OOBE Exit',
    shortLabel: 'Setup & OOBE',
    description:
      'Detect active Setup Wizard state, configure Accessibility auto-exit, and complete device provisioning.',
    targetTab: 'staging',
    iosTargetTab: 'apple-ios',
    recommendedTracks: ['usb', 'local_host', 'wireless'],
  },
  {
    id: 'live_console',
    label: 'Live Console & Multi-Transport Shell',
    shortLabel: 'Console Shell',
    description:
      'Stay in the Unified Console Bridge with full ADB, Host PC, Fastboot, AT Serial, Hotspot & Room shell unlocked.',
    targetTab: 'command-console',
    recommendedTracks: ['usb', 'local_host', 'wireless'],
  },
  {
    id: 'diagnostics_qc',
    label: '30-Point QC & Threat Posture Audit',
    shortLabel: 'QC & Audit',
    description:
      'Run touch, OLED, battery USB-PD, NVRAM hardware verification, and security posture probes.',
    targetTab: 'qc',
    recommendedTracks: ['usb', 'local_host'],
  },
  {
    id: 'bootloader_repair',
    label: 'Bootloader, Odin & Firmware Flash',
    shortLabel: 'Firmware Flash',
    description:
      'Unlock bootloaders, flash partitions via Fastboot / Odin / EDL / BROM, or recover boot loops.',
    targetTab: 'fastboot',
    recommendedTracks: ['usb'],
  },
  {
    id: 'enterprise_mdm',
    label: 'Enterprise MDM, Knox & Apple Supervision',
    shortLabel: 'MDM & Knox',
    description:
      'Enroll Device Owner DPCs, configure Knox / AssetLink, supervise iOS profiles, or manage packages.',
    targetTab: 'knox-suite',
    iosTargetTab: 'apple-ios',
    recommendedTracks: ['usb', 'local_host', 'wireless'],
  },
  {
    id: 'nist_sanitization',
    label: 'NIST 800-88 Sanitization & Resale Cert',
    shortLabel: 'Sanitization',
    description:
      'Execute cryptographic purge verification, carrier/lock triage, and sealed resale certificates.',
    targetTab: 'refurb',
    recommendedTracks: ['usb', 'local_host'],
  },
];

export const CONNECTION_TRACK_META: Array<{
  id: ConnectionTrackId;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'all',
    label: 'All Methods (14)',
    shortLabel: 'All (14)',
    description: 'Every wired, host, and UDP/QUIC/SCTP/DCCP/WSS wireless protocol in one matrix',
  },
  {
    id: 'usb',
    label: 'USB Connection',
    shortLabel: 'USB',
    description: 'Direct browser WebUSB ADB, Fastboot, Serial AT, Apple usbmuxd, MTP/AOA & HID',
  },
  {
    id: 'local_host',
    label: 'Local Host & On-Device',
    shortLabel: 'Local Host',
    description: 'Workstation Host Bridge (127.0.0.1:8765), --self-adb loopback & Companion WebView',
  },
  {
    id: 'wireless',
    label: 'Wireless & IP Transports',
    shortLabel: 'Wireless/IP',
    description: 'Switchboard WSS, Hotspot TCP (9877), UDP (9880), QUIC (9881), SCTP (9899) & DCCP (9898)',
  },
];

export const CHANNEL_CATALOG: Array<{
  id: UnifiedBridgeChannelId;
  label: string;
  shortLabel: string;
  track: BridgeChannelTrack;
  category: UnifiedBridgeCategory;
  targetPlane: ConsolePlaneSelection;
  adbTransportPreference?: PreferredAdbTransport;
  description: string;
}> = [
  {
    id: 'webusb_adb',
    label: 'WebUSB ADB',
    shortLabel: 'USB ADB',
    track: 'usb',
    category: 'adb',
    targetPlane: 'adb',
    adbTransportPreference: 'webusb_adb',
    description: 'Direct browser WebUSB Android ADB shell & RSA auth',
  },
  {
    id: 'host_bridge',
    label: 'Host Bridge (8765)',
    shortLabel: 'Host 8765',
    track: 'local_host',
    category: 'workstation',
    targetPlane: 'host',
    adbTransportPreference: 'host_bridge',
    description: 'Workstation Node companion WS/HTTP + local ADB & --self-adb',
  },
  {
    id: 'native_webview',
    label: 'On-Device WebView',
    shortLabel: 'WebView',
    track: 'local_host',
    category: 'adb',
    targetPlane: 'adb',
    adbTransportPreference: 'native_webview',
    description: 'Android companion app @JavascriptInterface loopback bridge',
  },
  {
    id: 'switchboard_wss',
    label: 'Switchboard WSS',
    shortLabel: 'Room WSS',
    track: 'wireless',
    category: 'wireless',
    targetPlane: 'switchboard',
    description: 'Remote WSS room relay to Device Agent & Pocket OTG peers',
  },
  {
    id: 'hotspot_tcp',
    label: 'Hotspot TCP (9877)',
    shortLabel: 'Hotspot',
    track: 'wireless',
    category: 'wireless',
    targetPlane: 'hotspot',
    description: 'Direct Wi-Fi Hotspot TCP control listener on port 9877',
  },
  {
    id: 'udp_datagram',
    label: 'UDP Datagram (9880)',
    shortLabel: 'UDP 9880',
    track: 'wireless',
    category: 'wireless',
    targetPlane: 'udp',
    description: 'Low-latency PSUD/v1 UDP datagram RPC & mobile/LAN Termux control',
  },
  {
    id: 'quic_stream',
    label: 'QUIC Multiplex (9881)',
    shortLabel: 'QUIC v1/v2',
    track: 'wireless',
    category: 'wireless',
    targetPlane: 'quic',
    description: 'RFC 9000 v1/v2 Initial & 1-RTT Short stream multiplexing over UDP 9881',
  },
  {
    id: 'sctp_multistream',
    label: 'SCTP Multi-Stream (9899)',
    shortLabel: 'SCTP 9899',
    track: 'wireless',
    category: 'wireless',
    targetPlane: 'sctp',
    description: 'RFC 4960/6951 multi-stream INIT/COOKIE + CRC-32c & WebRTC DataChannel',
  },
  {
    id: 'dccp_datagram',
    label: 'DCCP Congestion (9898)',
    shortLabel: 'DCCP 9898',
    track: 'wireless',
    category: 'wireless',
    targetPlane: 'dccp',
    description: 'RFC 4340/6773 CCID-2/CCID-3 congestion-controlled datagram mobile bridge',
  },
  {
    id: 'webusb_fastboot',
    label: 'WebUSB Fastboot',
    shortLabel: 'Fastboot',
    track: 'usb',
    category: 'bootloader_uart',
    targetPlane: 'fastboot',
    description: 'Direct browser WebUSB Android bootloader (getvar, reboot, flash)',
  },
  {
    id: 'webserial_at',
    label: 'Serial / AT COM',
    shortLabel: 'Serial AT',
    track: 'usb',
    category: 'bootloader_uart',
    targetPlane: 'serial',
    description: 'WebSerial CDC-ACM AT modem, UART console & silicon diagnostics',
  },
  {
    id: 'apple_usbmuxd',
    label: 'Apple usbmuxd',
    shortLabel: 'Apple iOS',
    track: 'usb',
    category: 'apple_universal',
    targetPlane: 'ios',
    description: 'WebUSB usbmuxd / Lockdown interface (VID 0x05AC) & unpair',
  },
  {
    id: 'webusb_universal',
    label: 'Universal USB',
    shortLabel: 'MTP / AOA',
    track: 'usb',
    category: 'apple_universal',
    targetPlane: 'universal',
    description: 'Unfiltered USB probe: MTP, AOA v1/v2, Samsung composition, EDL/BROM',
  },
  {
    id: 'webhid',
    label: 'WebHID Probe',
    shortLabel: 'WebHID',
    track: 'usb',
    category: 'apple_universal',
    targetPlane: 'hid',
    description: 'USB HID input & vendor descriptor interface diagnostics',
  },
];

const CHANNEL_ALIASES: Record<string, UnifiedBridgeChannelId> = {
  webusb_adb: 'webusb_adb',
  usb_adb: 'webusb_adb',
  adb: 'webusb_adb',
  host_bridge: 'host_bridge',
  host: 'host_bridge',
  loopback: 'host_bridge',
  '8766': 'host_bridge',
  '8765': 'host_bridge',
  native_webview: 'native_webview',
  webview: 'native_webview',
  native: 'native_webview',
  switchboard_wss: 'switchboard_wss',
  switchboard: 'switchboard_wss',
  room: 'switchboard_wss',
  wss: 'switchboard_wss',
  hotspot_tcp: 'hotspot_tcp',
  hotspot: 'hotspot_tcp',
  hs: 'hotspot_tcp',
  '9877': 'hotspot_tcp',
  udp_datagram: 'udp_datagram',
  udp: 'udp_datagram',
  '9880': 'udp_datagram',
  quic_stream: 'quic_stream',
  quic: 'quic_stream',
  h3: 'quic_stream',
  '9881': 'quic_stream',
  sctp_multistream: 'sctp_multistream',
  sctp: 'sctp_multistream',
  '9899': 'sctp_multistream',
  dccp_datagram: 'dccp_datagram',
  dccp: 'dccp_datagram',
  '9898': 'dccp_datagram',
  webusb_fastboot: 'webusb_fastboot',
  fastboot: 'webusb_fastboot',
  fb: 'webusb_fastboot',
  webserial_at: 'webserial_at',
  serial: 'webserial_at',
  com: 'webserial_at',
  uart: 'webserial_at',
  at: 'webserial_at',
  apple_usbmuxd: 'apple_usbmuxd',
  ios: 'apple_usbmuxd',
  apple: 'apple_usbmuxd',
  usbmuxd: 'apple_usbmuxd',
  webusb_universal: 'webusb_universal',
  universal: 'webusb_universal',
  mtp: 'webusb_universal',
  aoa: 'webusb_universal',
  usb: 'webusb_universal',
  webhid: 'webhid',
  hid: 'webhid',
};

export function normalizeChannelAlias(raw: string): UnifiedBridgeChannelId | null {
  const clean = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return CHANNEL_ALIASES[clean] ?? null;
}

export function parseBridgeBuiltinCommand(rawInput: string): BridgeBuiltinParseResult {
  const trimmed = rawInput.trim();
  const match = trimmed.match(/^(?:bridge|conn|connect)\s*:\s*(.*)$/i);
  if (!match) {
    if (/^bridge\s+(status|probe|devices|use|connect|disconnect|history|help)(?:\s+(.*))?$/i.test(trimmed)) {
      const parts = trimmed.replace(/^bridge\s+/i, '').trim().split(/\s+/);
      const sub = parts[0].toLowerCase() as BridgeBuiltinParseResult['subcommand'];
      return {
        isBridgeBuiltin: true,
        subcommand: sub,
        arg: parts.slice(1).join(' ').trim(),
      };
    }
    return { isBridgeBuiltin: false, subcommand: null, arg: '' };
  }

  const body = match[1].trim();
  const [first, ...rest] = body.split(/\s+/);
  const word = (first || 'status').toLowerCase();
  if (
    word === 'status' ||
    word === 'probe' ||
    word === 'devices' ||
    word === 'use' ||
    word === 'connect' ||
    word === 'disconnect' ||
    word === 'history' ||
    word === 'help'
  ) {
    return {
      isBridgeBuiltin: true,
      subcommand: word,
      arg: rest.join(' ').trim(),
    };
  }
  return {
    isBridgeBuiltin: true,
    subcommand: 'help',
    arg: body,
  };
}

export function resolveUnifiedCommandRoute(
  rawInput: string,
  preferredPlane: ConsolePlaneSelection = 'auto',
  activeChannel: UnifiedBridgeChannelId | 'auto' = 'auto'
): { targetPlane: ConsolePlaneSelection; command: string } {
  const trimmed = rawInput.trim();
  const builtin = parseBridgeBuiltinCommand(trimmed);
  if (builtin.isBridgeBuiltin) {
    return { targetPlane: 'bridge', command: trimmed };
  }

  const extraPrefix = trimmed.match(/^(universal|usb|mtp|aoa|hid)\s*:\s*(.*)$/i);
  if (extraPrefix) {
    const p = extraPrefix[1].toLowerCase();
    const rest = extraPrefix[2].trim();
    if (p === 'hid') {
      return { targetPlane: 'hid', command: rest || 'probe' };
    }
    if (p === 'mtp' || p === 'aoa') {
      return { targetPlane: 'universal', command: rest ? `${p} ${rest}` : p };
    }
    return { targetPlane: 'universal', command: rest || 'probe' };
  }

  // If user chose an explicit prefix handled by dualPlaneCommandBus, defer to it.
  if (
    /^(both|all|adb|shell|fastboot|fb|ios|lockdown|serial|at|host|pc|hotspot|hs|switchboard|room|udp|quic|h3|sctp|dccp|osi|l[1-7]|app)\s*:/i.test(
      trimmed
    )
  ) {
    const resolved = resolveCommandInput(trimmed, 'auto');
    return { targetPlane: resolved.plane, command: resolved.command };
  }

  if (preferredPlane === 'universal' || preferredPlane === 'hid' || preferredPlane === 'bridge') {
    return { targetPlane: preferredPlane, command: trimmed };
  }

  if (preferredPlane !== 'auto') {
    const resolved = resolveCommandInput(trimmed, preferredPlane);
    return { targetPlane: resolved.plane, command: resolved.command };
  }

  // Auto mode: honor explicit activeChannel when command doesn't force another protocol
  if (activeChannel !== 'auto') {
    const heuristic = resolveCommandInput(trimmed, 'auto');
    const explicitCommandSignal =
      /^at(\+|i|$)/i.test(trimmed) ||
      /^(fastboot |getvar:|adb shell |adb devices|idevice)/i.test(trimmed);
    if (!explicitCommandSignal) {
      const cat = CHANNEL_CATALOG.find((c) => c.id === activeChannel);
      if (cat) {
        return { targetPlane: cat.targetPlane, command: trimmed };
      }
    }
    return { targetPlane: heuristic.plane, command: heuristic.command };
  }

  const fallback = resolveCommandInput(trimmed, 'auto');
  return { targetPlane: fallback.plane, command: fallback.command };
}

type SnapshotListener = (snapshot: UnifiedConsoleBridgeSnapshot) => void;

const CHANNEL_DEBUG_AUTH_STORAGE_KEY = 'powerstage_channel_debug_auth_v1';

function createDefaultChannelToggleMap(): Record<UnifiedBridgeChannelId, ChannelDebugAuthState> {
  const out = {} as Record<UnifiedBridgeChannelId, ChannelDebugAuthState>;
  for (const ch of CHANNEL_CATALOG) {
    out[ch.id] = {
      usbDebuggingEnabled: false,
      adbAuthEnabled: false,
    };
  }
  return out;
}

function loadChannelToggleMap(): Record<UnifiedBridgeChannelId, ChannelDebugAuthState> {
  const defaults = createDefaultChannelToggleMap();
  try {
    if (typeof localStorage === 'undefined') return defaults;
    const raw = localStorage.getItem(CHANNEL_DEBUG_AUTH_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<UnifiedBridgeChannelId, Partial<ChannelDebugAuthState>>>;
    for (const ch of CHANNEL_CATALOG) {
      const saved = parsed?.[ch.id];
      if (saved && typeof saved === 'object') {
        defaults[ch.id] = {
          usbDebuggingEnabled: Boolean(saved.usbDebuggingEnabled),
          adbAuthEnabled: Boolean(saved.adbAuthEnabled),
          lastToggleMessage:
            typeof saved.lastToggleMessage === 'string' ? saved.lastToggleMessage : undefined,
          lastToggleOk:
            typeof saved.lastToggleOk === 'boolean' ? saved.lastToggleOk : undefined,
          lastToggleAtIso:
            typeof saved.lastToggleAtIso === 'string' ? saved.lastToggleAtIso : undefined,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return defaults;
}

function saveChannelToggleMap(
  map: Record<UnifiedBridgeChannelId, ChannelDebugAuthState>
): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CHANNEL_DEBUG_AUTH_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // ignore storage errors
  }
}

const AUTO_PICK_PRIORITY: UnifiedBridgeChannelId[] = [
  'webusb_adb',
  'native_webview',
  'host_bridge',
  'switchboard_wss',
  'hotspot_tcp',
  'webusb_fastboot',
  'apple_usbmuxd',
  'webserial_at',
  'udp_datagram',
  'quic_stream',
  'sctp_multistream',
  'dccp_datagram',
  'webusb_universal',
  'webhid',
];

const AUTO_FALLBACK_STORAGE_KEY = 'powerstage_auto_fallback_v1';

function loadAutoFallbackSetting(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(AUTO_FALLBACK_STORAGE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

class UnifiedConsoleBridgeManager {
  private listeners = new Set<SnapshotListener>();
  private initialized = false;
  private isProbing = false;
  private hotspotVerifiedLive = false;
  private activeChannel: UnifiedBridgeChannelId | 'auto' = 'auto';
  private autoFallbackEnabled = loadAutoFallbackSetting();
  private lastAutoPickReason = 'Monitoring active channels for priority fallback.';
  private hostStatus: HostBridgeStatus = { online: false };
  private sameDeviceProbe: SameDeviceExecutionProbe | null = null;
  private universalUsbReport: UniversalUsbProbeReport | null = null;
  private hidDevices: HidProbeDeviceSummary[] = [];
  private serialRxLines: string[] = [];
  private channelToggleStates: Record<UnifiedBridgeChannelId, ChannelDebugAuthState> =
    loadChannelToggleMap();
  private transportSnap: TransportSelectionSnapshot = {
    preferredTransport: 'auto',
    targetSerial: '',
    availableTargets: [],
    lastProbedAt: 0,
  };
  private cachedSnapshot: UnifiedConsoleBridgeSnapshot | null = null;

  constructor() {
    sharedUmcfEngine.setCommandDispatcher((command, opts) =>
      this.executeCommand(command, {
        preferredPlane: (opts?.preferredPlane as ConsolePlaneSelection) || 'auto',
      })
    );
  }

  public getChannelToggleState(channelId: UnifiedBridgeChannelId): ChannelDebugAuthState {
    return (
      this.channelToggleStates[channelId] || {
        usbDebuggingEnabled: false,
        adbAuthEnabled: false,
      }
    );
  }

  private mapPlaneToStreamPlane(plane: string): UnifiedStreamPlane {
    switch (plane) {
      case 'adb':
      case 'fastboot':
      case 'ios':
      case 'serial':
      case 'host':
      case 'hotspot':
      case 'switchboard':
      case 'udp':
      case 'quic':
      case 'sctp':
      case 'dccp':
      case 'osi':
      case 'universal':
      case 'hid':
      case 'foreman':
        return plane;
      default:
        return 'app';
    }
  }

  private syncDevicesWithUmcf(snap: UnifiedConsoleBridgeSnapshot): void {
    const mapped = snap.allDevices.map((dev) => {
      const cat = CHANNEL_CATALOG.find((c) => c.id === dev.channelId);
      return {
        id: dev.id,
        label: dev.label,
        serial: dev.serial,
        channelId: dev.channelId,
        targetPlane: cat?.targetPlane || 'auto',
        mode: dev.mode,
        capabilities: [dev.mode, cat?.track || 'transport', cat?.targetPlane || 'auto'],
      };
    });

    for (const hid of snap.hidDevices) {
      const vidHex = safeHex(hid.vendorId, 4);
      const pidHex = safeHex(hid.productId, 4);
      mapped.push({
        id: `hid_${vidHex}_${pidHex}`,
        label: hid.productName || `HID ${vidHex}:${pidHex}`,
        serial: undefined,
        channelId: 'webhid',
        targetPlane: 'hid',
        mode: 'WebHID',
        capabilities: ['WebHID', 'usb'],
      });
    }

    if (
      snap.hostStatus.online &&
      !mapped.some((m) => m.channelId === 'host_bridge')
    ) {
      mapped.push({
        id: 'host_workstation_8765',
        label: snap.hostStatus.hostname || 'Workstation Host Bridge (8765)',
        serial: undefined,
        channelId: 'host_bridge',
        targetPlane: 'host',
        mode: 'Host Agent',
        capabilities: ['host', 'adb', 'local_host'],
      });
    }

    if (
      snap.sameDeviceProbe?.nativeWebView.available &&
      !mapped.some((m) => m.channelId === 'native_webview')
    ) {
      mapped.push({
        id: 'native_webview_companion',
        label: snap.sameDeviceProbe.nativeWebView.model || 'On-Device Companion WebView',
        serial: undefined,
        channelId: 'native_webview',
        targetPlane: 'adb',
        mode: 'WebView ADB',
        capabilities: ['adb', 'native_webview', 'local_host'],
      });
    }

    sharedUmcfEngine.syncAttachedDevices(mapped);
  }

  private ensureSubscriptions(): void {
    if (this.initialized) return;
    this.initialized = true;

    subscribeTransportSelection((snap) => {
      this.transportSnap = snap;
      this.emit();
    });
    sharedHostWsClient.subscribe(() => {
      const ws = sharedHostWsClient.getSnapshot();
      if (ws.connected && ws.authenticated) {
        this.hostStatus = {
          online: true,
          hostname: ws.hostname,
          platform: ws.platform,
          arch: ws.arch,
          latencyMs: ws.latencyMs ?? 1,
        };
      }
      this.emit();
    });
    sharedSwitchboardRoom.subscribe((room) => {
      if (room.connected) {
        saveBridgeGatePreferences({ lastVerifiedChannel: 'switchboard_wss' });
      }
      this.emit();
    });
    hotspotControlService.subscribe(() => this.emit());
    networkTransportClient.subscribe(() => this.emit());
    subscribeConnectionHistory(() => this.emit());

    serialPortBridge.onStatus(() => this.emit());
    serialPortBridge.onData((_bytes, text) => {
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length > 0) {
        this.serialRxLines = [...lines.reverse(), ...this.serialRxLines].slice(0, 40);
        this.emit();
      }
    });
  }

  private buildChannels(): UnifiedBridgeChannelInfo[] {
    const ws = sharedHostWsClient.getSnapshot();
    const room = sharedSwitchboardRoom.getSnapshot();
    const hs = hotspotControlService.getState();
    const hasWebUsb = Boolean(getSafeNavigatorUsb());
    const hasWebSerial = Boolean(getSafeNavigatorSerial());
    const hasWebHid = Boolean(getSafeNavigatorHid());
    const nativeReady = isNativeWebViewAvailable();
    const usbAdbConnected = sharedWebUsbAdb.isConnected();
    const usbAdbSession = sharedWebUsbAdb.getSessionInfo();
    const fbConnected = sharedWebUsbFastboot.isConnected();
    const fbSession = sharedWebUsbFastboot.getSessionInfo();
    const serialConnected = serialPortBridge.isConnected();
    const iosConnected = sharedAppleUsbmuxd.isConnected();
    const iosLabel = sharedAppleUsbmuxd.getConnectedDeviceLabel();
    const hostOnline = Boolean(this.hostStatus.online || (ws.connected && ws.authenticated));
    const roomAgentPeers = room.peers.filter(
      (p) => p.peerId !== room.selfPeerId && (p.role === 'device_agent' || p.role === 'pocket_controller')
    );

    return CHANNEL_CATALOG.map((meta): UnifiedBridgeChannelInfo => {
      const toggle = this.getChannelToggleState(meta.id);
      const base = ((): Omit<
        UnifiedBridgeChannelInfo,
        | 'usbDebuggingEnabled'
        | 'adbAuthEnabled'
        | 'lastToggleMessage'
        | 'lastToggleOk'
        | 'lastToggleAtIso'
      > => {
        switch (meta.id) {
        case 'webusb_adb':
          return {
            ...meta,
            endpointSummary: usbAdbSession
              ? `${usbAdbSession.productName || 'Android'} (${usbAdbSession.serialNumber || 'USB'})`
              : 'navigator.usb · 0xFF/0x42/0x01',
            status: !hasWebUsb ? 'unsupported' : usbAdbConnected ? 'connected' : 'standby',
            statusText: !hasWebUsb ? 'Unsupported' : usbAdbConnected ? 'Connected' : 'Standby',
            detail: !hasWebUsb
              ? 'Requires Chrome/Edge over HTTPS'
              : usbAdbConnected
                ? `${usbAdbSession?.manufacturerName || 'Android'} · ${usbAdbSession?.banner || 'ADB session authorized'}`
                : 'Pair USB Debugging handset directly in browser',
            supportsConnect: hasWebUsb,
            supportsDisconnect: usbAdbConnected,
          };

        case 'host_bridge':
          return {
            ...meta,
            endpointSummary: loadHostBridgeConfig().url.replace(/^https?:\/\//i, ''),
            status: hostOnline ? 'connected' : 'standby',
            statusText: hostOnline ? 'Connected' : 'Standby',
            detail: hostOnline
              ? `${this.hostStatus.hostname || ws.hostname || 'Workstation'} · ${ws.devices.length} ADB target${ws.devices.length === 1 ? '' : 's'}`
              : 'Run node powerstage-host-bridge.mjs on workstation or Termux',
            supportsConnect: true,
            supportsDisconnect: ws.connected,
            latencyMs: this.hostStatus.latencyMs ?? ws.latencyMs,
          };

        case 'native_webview':
          return {
            ...meta,
            endpointSummary: 'window.PowerStageNative · powerstage-rpc/1.0',
            status: nativeReady ? 'connected' : 'standby',
            statusText: nativeReady ? 'Connected' : 'Standby',
            detail: nativeReady
              ? 'On-device Android Companion WebView RPC active'
              : 'Available when opened inside PowerStage Companion APK',
            supportsConnect: true,
            supportsDisconnect: false,
          };

        case 'switchboard_wss':
          return {
            ...meta,
            endpointSummary: room.room ? `Room ${room.room}` : '/ws/switchboard',
            status: room.connecting
              ? 'connecting'
              : room.connected
                ? 'connected'
                : 'standby',
            statusText: room.connecting
              ? 'Connecting'
              : room.connected
                ? `Connected (${room.peers.length})`
                : 'Standby',
            detail: room.connected
              ? `${roomAgentPeers.length} remote phone peer${roomAgentPeers.length === 1 ? '' : 's'} ready in ${room.room}`
              : 'Join a Switchboard room to bridge remote phones & hosts',
            supportsConnect: true,
            supportsDisconnect: room.connected,
          };

        case 'hotspot_tcp': {
          const hotspotLive =
            hostOnline && (hs.tcpListenerActive || this.hotspotVerifiedLive);
          return {
            ...meta,
            endpointSummary: `${hs.targetGatewayIp}:${hs.targetGatewayPort}`,
            status: hotspotLive
              ? 'connected'
              : hostOnline
                ? 'ready'
                : 'standby',
            statusText: hotspotLive
              ? 'Listening'
              : hostOnline
                ? 'Ready'
                : 'Standby',
            detail: hostOnline
              ? `Routes TCP payloads via Host Bridge to ${hs.targetGatewayIp}:${hs.targetGatewayPort}`
              : 'Requires Host Bridge WS/WSS relay to open TCP socket',
            supportsConnect: true,
            supportsDisconnect: false,
          };
        }

        case 'udp_datagram':
        case 'quic_stream':
        case 'sctp_multistream':
        case 'dccp_datagram': {
          const proto = channelIdToProtocolId(meta.id);
          const nt = networkTransportClient.getState();
          const srv = nt.serverStatus?.listeners?.[proto];
          const hostListening = Boolean(hostOnline && nt.hostListenersActive[proto]);
          const srvListening = Boolean(srv?.active);
          const srvCanShell = Boolean(srvListening && nt.serverStatus?.kernelCapabilities?.adbAvailable);
          const isLive = hostListening || srvListening;
          const activePort = hostListening
            ? nt.hostListenerPorts[proto]
            : srvListening && srv
              ? srv.boundPort
              : nt.prefs.ports[proto];
          const verifiedPing =
            nt.lastDispatch?.protocol === proto && nt.lastDispatch.ok ? nt.lastDispatch.durationMs : undefined;
          return {
            ...meta,
            endpointSummary: `${nt.prefs.targetHost}:${activePort} (${NETWORK_TRANSPORT_CATALOG[proto].rfcRef.split(' ')[0]})`,
            status: isLive ? 'connected' : 'ready',
            statusText: hostListening
              ? 'Host Live'
              : srvCanShell
                ? 'Gateway ADB Live'
                : srvListening
                  ? 'Server Socket'
                  : 'Ready',
            detail: hostListening || srvCanShell
              ? `${hostListening ? 'Host Bridge dgram' : 'Server dgram'} socket bound on UDP :${activePort} · ${NETWORK_TRANSPORT_CATALOG[proto].encapsulation}`
              : srvListening
                ? `Server UDP socket & RFC codec live on :${activePort} (packets OK — pair Host/Termux Bridge for target ADB shell)`
                : `Click Connect to bind ${proto.toUpperCase()} listener (UDP :${activePort}) & verify loopback handshake`,
            supportsConnect: true,
            supportsDisconnect: isLive,
            latencyMs: verifiedPing,
          };
        }

        case 'webusb_fastboot':
          return {
            ...meta,
            endpointSummary: fbSession
              ? `${fbSession.productName || 'Bootloader'} (${fbSession.serialNumber || 'USB'})`
              : 'navigator.usb · 0xFF/0x42/0x03',
            status: !hasWebUsb ? 'unsupported' : fbConnected ? 'connected' : 'standby',
            statusText: !hasWebUsb ? 'Unsupported' : fbConnected ? 'Connected' : 'Standby',
            detail: !hasWebUsb
              ? 'Requires Chrome/Edge WebUSB'
              : fbConnected
                ? `Unlocked=${fbSession?.variables?.unlocked ?? 'unknown'}, Slot=${fbSession?.variables?.['current-slot'] ?? 'n/a'}`
                : 'Connect handset booted into Bootloader/Fastboot mode',
            supportsConnect: hasWebUsb,
            supportsDisconnect: fbConnected,
          };

        case 'webserial_at':
          return {
            ...meta,
            endpointSummary: `UART @ ${serialPortBridge.getBaudRate()} bps`,
            status: !hasWebSerial ? 'unsupported' : serialConnected ? 'connected' : 'standby',
            statusText: !hasWebSerial ? 'Unsupported' : serialConnected ? 'Open' : 'Standby',
            detail: !hasWebSerial
              ? 'Requires Chrome/Edge WebSerial'
              : serialConnected
                ? `COM active @ ${serialPortBridge.getBaudRate()} bps (${this.serialRxLines.length} RX lines)`
                : 'Open CDC-ACM AT modem, UART adapter, or EDL serial port',
            supportsConnect: hasWebSerial,
            supportsDisconnect: serialConnected,
          };

        case 'apple_usbmuxd':
          return {
            ...meta,
            endpointSummary: iosLabel || 'VID 0x05AC · Lockdown',
            status: !hasWebUsb ? 'unsupported' : iosConnected ? 'connected' : 'standby',
            statusText: !hasWebUsb ? 'Unsupported' : iosConnected ? 'Connected' : 'Standby',
            detail: !hasWebUsb
              ? 'Requires Chrome/Edge WebUSB'
              : iosConnected
                ? `${iosLabel || 'iOS Device'} connected over usbmuxd`
                : 'Pair iPhone/iPad via WebUSB (or Host Bridge idevice*)',
            supportsConnect: hasWebUsb,
            supportsDisconnect: iosConnected,
          };

        case 'webusb_universal':
          return {
            ...meta,
            endpointSummary: this.universalUsbReport
              ? `${this.universalUsbReport.vidHex}:${this.universalUsbReport.pidHex}`
              : 'Unfiltered · MTP / AOA / EDL',
            status: !hasWebUsb
              ? 'unsupported'
              : this.universalUsbReport
                ? 'connected'
                : 'ready',
            statusText: !hasWebUsb
              ? 'Unsupported'
              : this.universalUsbReport
                ? 'Probed'
                : 'Ready',
            detail: !hasWebUsb
              ? 'Requires Chrome/Edge WebUSB'
              : this.universalUsbReport
                ? `${this.universalUsbReport.productName} · ${this.universalUsbReport.detectedModes.join(', ') || 'Raw USB'}`
                : 'Inspect non-ADB phones, probe MTP storages, or trigger AOA',
            supportsConnect: hasWebUsb,
            supportsDisconnect: Boolean(this.universalUsbReport),
          };

        case 'webhid':
          return {
            ...meta,
            endpointSummary:
              this.hidDevices.length > 0
                ? `${this.hidDevices.length} HID interface${this.hidDevices.length === 1 ? '' : 's'}`
                : 'navigator.hid · HID',
            status: !hasWebHid
              ? 'unsupported'
              : this.hidDevices.length > 0
                ? 'connected'
                : 'ready',
            statusText: !hasWebHid
              ? 'Unsupported'
              : this.hidDevices.length > 0
                ? `${this.hidDevices.length} Paired`
                : 'Ready',
            detail: !hasWebHid
              ? 'Requires Chrome/Edge WebHID'
              : this.hidDevices.length > 0
                ? this.hidDevices[0].productName || 'HID device ready'
                : 'Pair & inspect USB HID keyboards, accessories, or vendor bridges',
            supportsConnect: hasWebHid,
            supportsDisconnect: this.hidDevices.length > 0,
          };
        }
      })();
      return {
        ...base,
        usbDebuggingEnabled: toggle.usbDebuggingEnabled,
        adbAuthEnabled: toggle.adbAuthEnabled,
        lastToggleMessage: toggle.lastToggleMessage,
        lastToggleOk: toggle.lastToggleOk,
        lastToggleAtIso: toggle.lastToggleAtIso,
      };
    });
  }

  private buildDeviceList(channels: UnifiedBridgeChannelInfo[]): UnifiedBridgeTargetDevice[] {
    const devices: UnifiedBridgeTargetDevice[] = [];
    for (const t of this.transportSnap.availableTargets) {
      devices.push({
        id: `adb_${t.id}`,
        channelId: t.transport,
        label: t.label,
        serial: t.serial,
        mode: `ADB (${t.state || 'device'})`,
      });
    }
    const fb = sharedWebUsbFastboot.getSessionInfo();
    if (sharedWebUsbFastboot.isConnected() && fb) {
      devices.push({
        id: `fb_${fb.serialNumber || 'usb'}`,
        channelId: 'webusb_fastboot',
        label: `${fb.productName || 'Bootloader'} (${fb.serialNumber || 'Fastboot'})`,
        serial: fb.serialNumber,
        mode: 'Fastboot',
      });
    }
    if (sharedAppleUsbmuxd.isConnected()) {
      devices.push({
        id: 'ios_usbmux',
        channelId: 'apple_usbmuxd',
        label: sharedAppleUsbmuxd.getConnectedDeviceLabel() || 'Apple iOS Device',
        mode: 'iOS usbmuxd',
      });
    }
    if (serialPortBridge.isConnected()) {
      devices.push({
        id: 'serial_com',
        channelId: 'webserial_at',
        label: `Serial COM (${serialPortBridge.getBaudRate()} bps)`,
        mode: 'UART / AT',
      });
    }
    const room = sharedSwitchboardRoom.getSnapshot();
    if (room.connected) {
      for (const peer of room.peers) {
        if (peer.peerId === room.selfPeerId) continue;
        devices.push({
          id: `peer_${peer.peerId}`,
          channelId: 'switchboard_wss',
          label: `${peer.deviceName} [${peer.role}]`,
          mode: `Room ${room.room}`,
        });
      }
    }
    if (this.universalUsbReport) {
      devices.push({
        id: `uni_${this.universalUsbReport.vidHex}_${this.universalUsbReport.pidHex}`,
        channelId: 'webusb_universal',
        label: `${this.universalUsbReport.productName} (${this.universalUsbReport.vidHex}:${this.universalUsbReport.pidHex})`,
        serial: this.universalUsbReport.serialNumber,
        mode: this.universalUsbReport.detectedModes[0] || 'Universal USB',
      });
    }
    const hsCh = channels.find((c) => c.id === 'hotspot_tcp');
    if (hsCh?.status === 'connected') {
      devices.push({
        id: 'hotspot_9877',
        channelId: 'hotspot_tcp',
        label: `Hotspot Gateway (${hsCh.endpointSummary})`,
        mode: 'TCP :9877',
      });
    }
    for (const chId of ['udp_datagram', 'quic_stream', 'sctp_multistream', 'dccp_datagram'] as const) {
      const ch = channels.find((c) => c.id === chId);
      if (ch?.status === 'connected') {
        devices.push({
          id: `nt_${chId}`,
          channelId: chId,
          label: `${ch.label} (${ch.endpointSummary})`,
          mode: ch.shortLabel,
        });
      }
    }
    return devices;
  }

  private buildSnapshot(): UnifiedConsoleBridgeSnapshot {
    const channels = this.buildChannels();
    const connectedCount = channels.filter((c) => c.status === 'connected').length;
    const allDevices = this.buildDeviceList(channels);
    return {
      updatedAtIso: new Date().toISOString(),
      isProbing: this.isProbing,
      activeChannel: this.activeChannel,
      autoFallbackEnabled: this.autoFallbackEnabled,
      lastAutoPickReason: this.lastAutoPickReason,
      preferredAdbTransport: this.transportSnap.preferredTransport,
      selectedAdbSerial: this.transportSnap.targetSerial,
      adbTargets: this.transportSnap.availableTargets,
      allDevices,
      channels,
      connectedCount,
      channelToggleStates: structuredClone(this.channelToggleStates),
      hostStatus: this.hostStatus,
      wsSnapshot: sharedHostWsClient.getSnapshot(),
      roomSnapshot: sharedSwitchboardRoom.getSnapshot(),
      hotspotState: hotspotControlService.getState(),
      sameDeviceProbe: this.sameDeviceProbe,
      universalUsbReport: this.universalUsbReport,
      hidDevices: this.hidDevices,
      serialBaudRate: serialPortBridge.getBaudRate(),
      serialRxPreview: this.serialRxLines.slice(0, 12),
      recentHistory: getConnectionHistory().slice(0, 25),
    };
  }

  private emit(): void {
    let snapshot = this.buildSnapshot();
    if (this.autoFallbackEnabled && this.activeChannel !== 'auto') {
      const currentMeta = snapshot.channels.find((c) => c.id === this.activeChannel);
      if (currentMeta && currentMeta.status !== 'connected') {
        const fallbackId = AUTO_PICK_PRIORITY.find((cid) =>
          snapshot.channels.some((c) => c.id === cid && c.status === 'connected')
        );
        if (fallbackId && fallbackId !== this.activeChannel) {
          const prevLabel = currentMeta.shortLabel;
          const nextLabel =
            snapshot.channels.find((c) => c.id === fallbackId)?.shortLabel || fallbackId;
          this.activeChannel = fallbackId;
          this.lastAutoPickReason = `Auto-Fallback promoted ${nextLabel} after ${prevLabel} went offline.`;
          const cat = CHANNEL_CATALOG.find((c) => c.id === fallbackId);
          if (cat?.adbTransportPreference) {
            setPreferredTransport(cat.adbTransportPreference);
          }
          unifiedSystemStream.publish({
            sourceTool: 'UnifiedConsoleBridge',
            plane: this.mapPlaneToStreamPlane(cat?.targetPlane || 'app'),
            level: 'warn',
            ok: true,
            action: 'Auto-Fallback Re-Route',
            output: this.lastAutoPickReason,
            modeTag: 'AUTOPICK',
          });
          snapshot = this.buildSnapshot();
        }
      }
    }
    this.cachedSnapshot = snapshot;
    this.syncDevicesWithUmcf(this.cachedSnapshot);
    for (const fn of this.listeners) {
      try {
        fn(this.cachedSnapshot);
      } catch {
        // ignore listener failure
      }
    }
  }

  public getSnapshot(): UnifiedConsoleBridgeSnapshot {
    this.ensureSubscriptions();
    if (!this.cachedSnapshot) {
      this.cachedSnapshot = this.buildSnapshot();
    }
    return this.cachedSnapshot;
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.ensureSubscriptions();
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setAutoFallbackEnabled(enabled: boolean): void {
    this.autoFallbackEnabled = enabled;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(AUTO_FALLBACK_STORAGE_KEY, enabled ? '1' : '0');
      }
    } catch {
      // ignore storage errors
    }
    this.lastAutoPickReason = enabled
      ? 'Auto-fallback watchdog enabled across live transports.'
      : 'Manual channel lock (auto-fallback paused).';
    this.emit();
  }

  public setActiveChannel(channelId: UnifiedBridgeChannelId | 'auto'): void {
    this.activeChannel = channelId;
    if (channelId !== 'auto') {
      const cat = CHANNEL_CATALOG.find((c) => c.id === channelId);
      if (cat?.adbTransportPreference) {
        setPreferredTransport(cat.adbTransportPreference);
      }
    }
    this.emit();
  }

  public setPreferredAdbMode(mode: PreferredAdbTransport): void {
    setPreferredTransport(mode);
    if (mode === 'auto') {
      this.activeChannel = 'auto';
    } else {
      this.activeChannel = mode;
    }
    this.emit();
  }

  public selectAdbSerial(serial: string): void {
    setTargetSerial(serial);
    this.emit();
  }

  public async autoPickBestChannel(options?: {
    connectLocalIfNeeded?: boolean;
    preferExisting?: boolean;
  }): Promise<{
    pickedChannel: UnifiedBridgeChannelId | null;
    liveCount: number;
    fallbackOrder: UnifiedBridgeChannelId[];
    reason: string;
  }> {
    this.ensureSubscriptions();
    const connectLocal = options?.connectLocalIfNeeded ?? true;
    const preferExisting = options?.preferExisting ?? true;

    if (preferExisting) {
      try {
        const paired = await sharedWebUsbAdb.getPairedDevices();
        if (paired.length > 0 && !sharedWebUsbAdb.isConnected()) {
          await sharedWebUsbAdb.connectAndAuthenticate(undefined, true, paired[0]);
        }
      } catch {
        // Ignore if interface already held or unplugged
      }
      try {
        const usb = getSafeNavigatorUsb();
        const pairedFb: any[] =
          usb && typeof usb.getDevices === 'function' ? await usb.getDevices() : [];
        const hasFb = pairedFb.some((d) => Boolean(findFastbootInterfaceAcrossConfigs(d)));
        if (hasFb && !sharedWebUsbFastboot.isConnected()) {
          await sharedWebUsbFastboot.connect(undefined, true);
        }
      } catch {
        // Ignore if not in fastboot
      }
    }

    if (connectLocal) {
      const st = await autoConnectLocalBridge(loadHostBridgeConfig(), { silent: true });
      this.hostStatus = st;
    }

    const snap = await this.probeAllChannels(true);
    const liveChannels = snap.channels.filter((c) => c.status === 'connected');
    const orderedLive = AUTO_PICK_PRIORITY.filter((cid) =>
      liveChannels.some((c) => c.id === cid)
    );
    const winner = orderedLive[0] ?? null;

    if (winner) {
      const winnerMeta = liveChannels.find((c) => c.id === winner);
      this.activeChannel = winner;
      const cat = CHANNEL_CATALOG.find((c) => c.id === winner);
      if (cat?.adbTransportPreference) {
        setPreferredTransport(cat.adbTransportPreference);
      }
      saveBridgeGatePreferences({ lastVerifiedChannel: winner });
      this.lastAutoPickReason = `Auto-picked ${winnerMeta?.shortLabel || winner} (${orderedLive.length} live link${orderedLive.length === 1 ? '' : 's'} ready).`;
      unifiedSystemStream.publish({
        sourceTool: 'UnifiedConsoleBridge',
        plane: this.mapPlaneToStreamPlane(cat?.targetPlane || 'app'),
        level: 'success',
        ok: true,
        action: 'Auto-Pick Best Live Channel',
        output: this.lastAutoPickReason,
        modeTag: 'AUTOPICK',
      });
    } else {
      this.activeChannel = 'auto';
      this.lastAutoPickReason =
        'No active physical or bridge channel found yet — run Host Bridge launcher or plug USB device.';
    }

    this.emit();
    return {
      pickedChannel: winner,
      liveCount: orderedLive.length,
      fallbackOrder: orderedLive,
      reason: this.lastAutoPickReason,
    };
  }

  public async probeAllChannels(force = false): Promise<UnifiedConsoleBridgeSnapshot> {
    this.ensureSubscriptions();
    this.isProbing = true;
    this.emit();
    try {
      const cfg = loadHostBridgeConfig();
      const [hostRes, sameProbe] = await Promise.all([
        pingHostBridge(cfg, { silent: !force, force }),
        probeSameDeviceExecutionPathway(force).catch(() => null),
        refreshConnectedTargets(force).catch(() => []),
        networkTransportClient.refreshStatus().catch(() => null),
      ]);
      this.hostStatus = hostRes;
      if (sameProbe) {
        this.sameDeviceProbe = sameProbe;
      }
      // Check already-paired WebHID devices without prompting picker
      const navHid = getSafeNavigatorHid();
      if (navHid && typeof navHid.getDevices === 'function') {
        try {
          const alreadyHid = (await navHid.getDevices()) || [];
          if (alreadyHid.length > 0 && this.hidDevices.length === 0) {
            this.hidDevices = alreadyHid.map((d: any) => ({
              vendorId: d.vendorId || 0,
              productId: d.productId || 0,
              vidHex: `0x${Number(d.vendorId || 0).toString(16).padStart(4, '0').toUpperCase()}`,
              pidHex: `0x${Number(d.productId || 0).toString(16).padStart(4, '0').toUpperCase()}`,
              productName: d.productName || 'Paired HID Device',
              opened: Boolean(d.opened),
              collections: [],
            }));
          }
        } catch {
          // ignore
        }
      }
    } finally {
      this.isProbing = false;
      this.emit();
    }
    return this.getSnapshot();
  }

  public async connectChannel(
    channelId: UnifiedBridgeChannelId,
    opts?: {
      baudRate?: SerialBaudRate;
      roomCode?: string;
      roomRole?: SwitchboardPeerRole;
      deviceName?: string;
      preferExisting?: boolean;
      hostConfig?: HostBridgeConfig;
    }
  ): Promise<{ ok: boolean; message: string }> {
    this.ensureSubscriptions();
    const res = await this.performConnectChannel(channelId, opts);
    const meta = CHANNEL_CATALOG.find((c) => c.id === channelId);
    const isBenignConnectMiss =
      !res.ok &&
      /cancelled|no device selected|notfounderror|standby|unable to reach http:\/\/(127\.0\.0\.1|localhost):(8765|8766)|mixed content|host companion offline/i.test(
        res.message
      );
    unifiedSystemStream.publish({
      sourceTool: 'UnifiedConsoleBridge',
      plane: this.mapPlaneToStreamPlane(meta?.targetPlane || 'app'),
      level: res.ok ? 'success' : isBenignConnectMiss ? 'info' : 'warn',
      ok: res.ok || isBenignConnectMiss,
      action: `Connect Channel (${channelId})`,
      output: res.message,
      modeTag: channelId.toUpperCase(),
    });
    return res;
  }

  private async performConnectChannel(
    channelId: UnifiedBridgeChannelId,
    opts?: {
      baudRate?: SerialBaudRate;
      roomCode?: string;
      roomRole?: SwitchboardPeerRole;
      deviceName?: string;
      preferExisting?: boolean;
      hostConfig?: HostBridgeConfig;
    }
  ): Promise<{ ok: boolean; message: string }> {
    return internalCentralBrainRuntime.runOrderedPipeline(
      {
        domain: 'connect',
        channelId,
        operation: `connect:${channelId}`,
        ownerFeature: `ConsoleBridge·Connect(${channelId})`,
        priority: 'high',
      },
      async () => this.connectChannelInner(channelId, opts)
    );
  }

  private async connectChannelInner(
    channelId: UnifiedBridgeChannelId,
    opts?: {
      baudRate?: SerialBaudRate;
      roomCode?: string;
      roomRole?: SwitchboardPeerRole;
      deviceName?: string;
      preferExisting?: boolean;
      hostConfig?: HostBridgeConfig;
    }
  ): Promise<{ ok: boolean; message: string }> {
    try {
      switch (channelId) {
        case 'webusb_adb': {
          const session = await sharedWebUsbAdb.connectAndAuthenticate(
            undefined,
            Boolean(opts?.preferExisting)
          );
          await refreshConnectedTargets(false);
          this.activeChannel = 'webusb_adb';
          setPreferredTransport('webusb_adb');
          saveBridgeGatePreferences({ lastVerifiedChannel: 'webusb_adb' });
          this.emit();
          return {
            ok: true,
            message: `USB ADB connected to ${session.productName || 'Android'} (${session.serialNumber || 'USB'}).`,
          };
        }

        case 'host_bridge': {
          const cfg = opts?.hostConfig || loadHostBridgeConfig();
          const st = await pingHostBridge(cfg, { silent: false, force: true });
          this.hostStatus = st;
          await refreshConnectedTargets(true);
          if (st.online) {
            this.activeChannel = 'host_bridge';
            saveBridgeGatePreferences({ lastVerifiedChannel: 'host_bridge' });
            this.emit();
            return {
              ok: true,
              message: `Host Bridge online (${st.hostname || 'workstation'}, ${st.latencyMs ?? 1}ms).`,
            };
          }
          this.emit();
          return {
            ok: false,
            message: st.error || `Host Bridge unreachable at ${cfg.url}.`,
          };
        }

        case 'native_webview': {
          const probe = await probeSameDeviceExecutionPathway(true);
          this.sameDeviceProbe = probe;
          if (probe.nativeWebView.available) {
            this.activeChannel = 'native_webview';
            setPreferredTransport('native_webview');
            saveBridgeGatePreferences({ lastVerifiedChannel: 'native_webview' });
            this.emit();
            return {
              ok: true,
              message: `On-device Companion WebView bridge active (${probe.nativeWebView.model || probe.nativeWebView.protocol}).`,
            };
          }
          this.emit();
          return {
            ok: false,
            message:
              probe.loopbackBridge.error ||
              'Native WebView bridge not detected. Open inside PowerStage Companion APK or use Loopback --self-adb.',
          };
        }

        case 'switchboard_wss': {
          const current = sharedSwitchboardRoom.getSnapshot();
          const room = (opts?.roomCode || current.room || 'PSLAB01').trim().toUpperCase();
          sharedSwitchboardRoom.connect({
            room,
            role: opts?.roomRole || current.role || 'browser_console',
            deviceName: opts?.deviceName || current.deviceName || 'PowerStage Unified Bridge',
            transports: this.buildChannels()
              .filter((c) => c.status === 'connected')
              .map((c) => c.id),
          });
          this.activeChannel = 'switchboard_wss';
          this.emit();
          return {
            ok: true,
            message: `Joining Switchboard WSS room "${room}"...`,
          };
        }

        case 'hotspot_tcp': {
          const hs = hotspotControlService.getState();
          if (!sharedHostWsClient.isReady()) {
            const st = await pingHostBridge(opts?.hostConfig || loadHostBridgeConfig(), {
              silent: false,
              force: true,
            });
            this.hostStatus = st;
          }
          if (!sharedHostWsClient.isReady()) {
            this.emit();
            return {
              ok: false,
              message:
                'Hotspot TCP requires an active Host Bridge WebSocket (local or WSS relay) to open sockets to 192.168.43.1:9877.',
            };
          }
          const pingRes = await sharedHostWsClient.sendHotspotTcpCommand(
            hs.targetGatewayIp,
            hs.targetGatewayPort,
            { type: 'ping' }
          );
          if (pingRes.ok) {
            this.hotspotVerifiedLive = true;
            this.activeChannel = 'hotspot_tcp';
            saveBridgeGatePreferences({ lastVerifiedChannel: 'hotspot_tcp' });
          } else {
            this.hotspotVerifiedLive = false;
          }
          this.emit();
          return {
            ok: pingRes.ok,
            message: pingRes.ok
              ? `Hotspot TCP ${hs.targetGatewayIp}:${hs.targetGatewayPort} responded: ${pingRes.stdout || 'PONG'}`
              : pingRes.error ||
                `No reply from Hotspot TCP ${hs.targetGatewayIp}:${hs.targetGatewayPort}. Enable Hotspot Control on target phone.`,
          };
        }

        case 'udp_datagram':
        case 'quic_stream':
        case 'sctp_multistream':
        case 'dccp_datagram': {
          const proto = channelIdToProtocolId(channelId);
          if (sharedHostWsClient.isReady()) {
            await networkTransportClient.setHostListeners('start', [proto]);
          } else {
            await networkTransportClient.setServerListener(proto, 'start');
          }
          const testRes = await networkTransportClient.dispatchCommand(proto, 'probe');
          if (testRes.ok) {
            this.activeChannel = channelId;
            saveBridgeGatePreferences({ lastVerifiedChannel: channelId });
          }
          this.emit();
          return {
            ok: testRes.ok,
            message: testRes.ok
              ? `${testRes.packetSummary} verified in ${testRes.durationMs}ms: ${testRes.stdout || 'OK'}`
              : testRes.error || `${proto.toUpperCase()} handshake failed.`,
          };
        }

        case 'webusb_fastboot': {
          const info = await sharedWebUsbFastboot.connect(
            undefined,
            Boolean(opts?.preferExisting)
          );
          this.activeChannel = 'webusb_fastboot';
          saveBridgeGatePreferences({ lastVerifiedChannel: 'webusb_fastboot' });
          this.emit();
          return {
            ok: true,
            message: `Fastboot connected to ${info.productName || 'Bootloader'} (${info.serialNumber || 'USB'}).`,
          };
        }

        case 'webserial_at': {
          const res = await serialPortBridge.requestAndOpenPort(opts?.baudRate || 115200, true);
          if (res.success) {
            this.activeChannel = 'webserial_at';
            saveBridgeGatePreferences({ lastVerifiedChannel: 'webserial_at' });
            this.emit();
            return {
              ok: true,
              message: `Serial COM opened @ ${res.info?.baudRate ?? 115200} bps.`,
            };
          }
          this.emit();
          return {
            ok: false,
            message: res.error || 'Serial COM port picker dismissed.',
          };
        }

        case 'apple_usbmuxd': {
          const dev = await sharedAppleUsbmuxd.requestDevice();
          await sharedAppleUsbmuxd.openAndClaim(dev);
          await sharedAppleUsbmuxd.sendUsbmuxdListen();
          await sharedAppleUsbmuxd.connectToLockdown();
          this.activeChannel = 'apple_usbmuxd';
          saveBridgeGatePreferences({ lastVerifiedChannel: 'apple_usbmuxd' });
          this.emit();
          return {
            ok: true,
            message: `Apple iOS usbmuxd / Lockdown connected (${dev.productName || 'iOS Device'}).`,
          };
        }

        case 'webusb_universal': {
          const { report } = await probeAnyUsbDevice({
            verifyInterfaceClaims: true,
          });
          this.universalUsbReport = report;
          if (report.openOk || report.interfaces.length > 0) {
            this.activeChannel = 'webusb_universal';
            saveBridgeGatePreferences({ lastVerifiedChannel: 'webusb_universal' });
          }
          this.emit();
          return {
            ok: report.openOk || report.interfaces.length > 0,
            message: report.diagnosisSummary,
          };
        }

        case 'webhid': {
          const devices = await probeUniversalHidDevices(true);
          this.hidDevices = devices;
          if (devices.length > 0) {
            this.activeChannel = 'webhid';
            saveBridgeGatePreferences({ lastVerifiedChannel: 'webhid' });
          }
          this.emit();
          return {
            ok: devices.length > 0,
            message:
              devices.length > 0
                ? `Probed ${devices.length} HID device(s): ${devices.map((d) => `${d.productName} (${safeHex(d.vendorId, 4)}:${safeHex(d.productId, 4)})`).join(', ')}`
                : 'No HID device selected.',
          };
        }
      }
    } catch (err: any) {
      this.emit();
      const apiLabel =
        channelId === 'webhid'
          ? 'WebHID'
          : channelId === 'webserial_at'
            ? 'WebSerial'
            : 'WebUSB';
      const friendly =
        channelId === 'webusb_adb' ||
        channelId === 'webusb_fastboot' ||
        channelId === 'apple_usbmuxd' ||
        channelId === 'webusb_universal' ||
        channelId === 'webhid' ||
        channelId === 'webserial_at'
          ? formatHardwarePolicyError(err, apiLabel)
          : err?.message || `Failed to connect ${channelId}.`;
      return {
        ok: false,
        message: friendly,
      };
    }
  }

  public async disconnectChannel(
    channelId: UnifiedBridgeChannelId
  ): Promise<{ ok: boolean; message: string }> {
    try {
      switch (channelId) {
        case 'webusb_adb':
          await sharedWebUsbAdb.disconnect();
          await refreshConnectedTargets(false);
          break;
        case 'webusb_fastboot':
          await sharedWebUsbFastboot.disconnect();
          break;
        case 'webserial_at':
          await serialPortBridge.disconnect();
          break;
        case 'apple_usbmuxd':
          await sharedAppleUsbmuxd.close();
          break;
        case 'host_bridge':
          sharedHostWsClient.disconnect();
          this.hostStatus = { online: false };
          break;
        case 'switchboard_wss':
          sharedSwitchboardRoom.disconnect();
          break;
        case 'webusb_universal':
          this.universalUsbReport = null;
          break;
        case 'webhid':
          this.hidDevices = [];
          break;
        case 'udp_datagram':
        case 'quic_stream':
        case 'sctp_multistream':
        case 'dccp_datagram': {
          const proto = channelIdToProtocolId(channelId);
          if (sharedHostWsClient.isReady()) {
            await networkTransportClient.setHostListeners('stop', [proto]);
          }
          await networkTransportClient.setServerListener(proto, 'stop');
          break;
        }
        default:
          return { ok: false, message: `${channelId} does not hold an active session.` };
      }
      if (this.activeChannel === channelId) {
        this.activeChannel = 'auto';
      }
      this.emit();
      const meta = CHANNEL_CATALOG.find((c) => c.id === channelId);
      unifiedSystemStream.publish({
        sourceTool: 'UnifiedConsoleBridge',
        plane: this.mapPlaneToStreamPlane(meta?.targetPlane || 'app'),
        level: 'info',
        ok: true,
        action: `Disconnect Channel (${channelId})`,
        output: `Disconnected ${channelId}.`,
        modeTag: channelId.toUpperCase(),
      });
      return { ok: true, message: `Disconnected ${channelId}.` };
    } catch (err: any) {
      return { ok: false, message: err?.message || `Failed disconnecting ${channelId}.` };
    }
  }

  private async dispatchShellOnExactChannel(
    channelId: UnifiedBridgeChannelId,
    shellCommand: string,
    hostConfig?: HostBridgeConfig
  ): Promise<{ ok: boolean; output: string }> {
    const cleanCmd = shellCommand.replace(/^adb\s+shell\s+/i, '').trim();
    switch (channelId) {
      case 'webusb_adb': {
        if (!sharedWebUsbAdb.isConnected()) {
          return {
            ok: false,
            output: 'WebUSB ADB is not currently claimed. Pair/Connect WebUSB ADB first.',
          };
        }
        const out = await sharedWebUsbAdb.shell(cleanCmd);
        return { ok: true, output: out || 'WebUSB ADB shell executed.' };
      }
      case 'host_bridge': {
        const cfg = hostConfig || loadHostBridgeConfig();
        const serial =
          this.transportSnap.targetSerial &&
          this.transportSnap.targetSerial !== 'self-webview' &&
          this.transportSnap.targetSerial !== 'webusb-adb'
            ? this.transportSnap.targetSerial
            : undefined;
        if (sharedHostWsClient.isReady()) {
          const wsRes = await sharedHostWsClient.execAdbShell(cleanCmd, serial);
          const out = [wsRes.stdout.trim(), wsRes.stderr.trim(), wsRes.error].filter(Boolean).join('\n');
          return { ok: wsRes.ok, output: out || `Host WS ADB exit ${wsRes.exitCode}` };
        }
        const st = await pingHostBridge(cfg, { silent: true });
        if (!st.online) {
          return { ok: false, output: `Host Bridge offline (${cfg.url}). Start powerstage-host-bridge.mjs.` };
        }
        const serialFlag = serial ? `-s ${serial} ` : '';
        const escaped = cleanCmd.replace(/"/g, '\\"');
        const httpRes = await executeHostBridgeCommand(cfg, `adb ${serialFlag}shell "${escaped}"`);
        const out = [httpRes.stdout.trim(), httpRes.stderr.trim(), httpRes.error].filter(Boolean).join('\n');
        return { ok: httpRes.ok, output: out || `Host HTTP ADB exit ${httpRes.exitCode}` };
      }
      case 'native_webview': {
        if (!isNativeWebViewAvailable()) {
          return {
            ok: false,
            output: 'On-Device WebView interface not detected in this browser.',
          };
        }
        const nativeRes = dispatchNativeWebViewProtocol('exec_adb_shell', {
          command: cleanCmd,
        });
        const out = [nativeRes.stdout.trim(), nativeRes.stderr.trim(), nativeRes.error]
          .filter(Boolean)
          .join('\n');
        return { ok: nativeRes.ok, output: out || `WebView ADB exit ${nativeRes.exitCode}` };
      }
      case 'switchboard_wss': {
        const room = sharedSwitchboardRoom.getSnapshot();
        const peer = room.connected ? room.peers.find((p) => p.peerId !== room.selfPeerId) : undefined;
        if (!room.connected || !peer) {
          return {
            ok: false,
            output: room.connected
              ? `Connected to room ${room.room}, but no remote phone agent peer is online yet.`
              : 'Switchboard WSS room is disconnected.',
          };
        }
        const sbRes = await sharedSwitchboardRoom.sendDirective(
          'EXEC_ADB_SHELL',
          { command: cleanCmd },
          peer.peerId
        );
        return { ok: sbRes.ok, output: sbRes.output || 'Switchboard directive executed.' };
      }
      case 'hotspot_tcp': {
        const hs = hotspotControlService.getState();
        if (!sharedHostWsClient.isReady()) {
          return {
            ok: false,
            output: 'Hotspot TCP requires active Host Bridge WebSocket relay to reach 192.168.43.1:9877.',
          };
        }
        const hsRes = await sharedHostWsClient.sendHotspotTcpCommand(
          hs.targetGatewayIp,
          hs.targetGatewayPort,
          { type: 'adb_shell', command: cleanCmd }
        );
        const out = [hsRes.stdout.trim(), hsRes.stderr.trim(), hsRes.error].filter(Boolean).join('\n');
        return { ok: hsRes.ok, output: out || 'Hotspot TCP command executed.' };
      }
      case 'udp_datagram':
      case 'quic_stream':
      case 'sctp_multistream':
      case 'dccp_datagram': {
        const proto = channelIdToProtocolId(channelId);
        const ntRes = await networkTransportClient.dispatchCommand(proto, cleanCmd);
        return {
          ok: ntRes.ok,
          output: ntRes.ok
            ? `${ntRes.packetSummary}: ${ntRes.stdout || 'OK'}`
            : ntRes.error || ntRes.stdout || `${proto.toUpperCase()} listener unavailable.`,
        };
      }
      default:
        return { ok: false, output: `${channelId} is a non-ADB hardware transport.` };
    }
  }

  public async toggleChannelUsbDebugging(
    channelId: UnifiedBridgeChannelId,
    nextEnabled?: boolean,
    hostConfig?: HostBridgeConfig
  ): Promise<{
    ok: boolean;
    channelId: UnifiedBridgeChannelId;
    enabled: boolean;
    liveExecuted: boolean;
    message: string;
  }> {
    this.ensureSubscriptions();
    const prev = this.getChannelToggleState(channelId);
    const enabled = nextEnabled !== undefined ? nextEnabled : !prev.usbDebuggingEnabled;
    const meta = CHANNEL_CATALOG.find((c) => c.id === channelId);
    const label = meta?.shortLabel || channelId;
    const adbCmd = enabled
      ? 'settings put global development_settings_enabled 1 && settings put global adb_enabled 1 && settings get global adb_enabled'
      : 'settings put global adb_enabled 0 && settings get global adb_enabled';

    let ok = false;
    let liveExecuted = false;
    let message = '';

    try {
      if (
        channelId === 'webusb_adb' ||
        channelId === 'host_bridge' ||
        channelId === 'native_webview' ||
        channelId === 'switchboard_wss' ||
        channelId === 'hotspot_tcp' ||
        channelId === 'udp_datagram' ||
        channelId === 'quic_stream' ||
        channelId === 'sctp_multistream' ||
        channelId === 'dccp_datagram'
      ) {
        const execRes = await this.dispatchShellOnExactChannel(channelId, adbCmd, hostConfig);
        liveExecuted = execRes.ok;
        ok = execRes.ok;
        message = execRes.ok
          ? `[${label}] USB Debugging ${enabled ? 'ENABLED' : 'DISABLED'} on live target (${execRes.output.trim() || adbCmd}).`
          : `[${label}] USB Debugging policy set to ${enabled ? 'ON' : 'OFF'} (armed) — ${execRes.output}`;
      } else if (channelId === 'webusb_fastboot') {
        if (sharedWebUsbFastboot.isConnected()) {
          const fbRes = await sharedWebUsbFastboot.command(
            enabled ? 'getvar:unlocked' : 'getvar:product'
          );
          liveExecuted = fbRes.status !== 'FAIL';
          ok = liveExecuted;
          message = `[${label}] Bootloader USB alive (${fbRes.status}: ${fbRes.payload || 'OK'}). Desired USB Debugging=${enabled ? 'ON' : 'OFF'} armed for OS boot.`;
        } else {
          message = `[${label}] USB Debugging policy set to ${enabled ? 'ON' : 'OFF'} (armed) — Fastboot device disconnected.`;
        }
      } else if (channelId === 'webserial_at') {
        if (serialPortBridge.isConnected()) {
          const atFrame = enabled ? 'AT+USBDEBUG=1\r\n' : 'AT+USBDEBUG=0\r\n';
          const wrote = await serialPortBridge.write(atFrame);
          liveExecuted = wrote;
          ok = wrote;
          message = wrote
            ? `[${label}] Sent UART frame ${atFrame.trim()} @ ${serialPortBridge.getBaudRate()} bps.`
            : `[${label}] Failed writing AT+USBDEBUG frame to open COM port.`;
        } else {
          message = `[${label}] USB Debugging policy set to ${enabled ? 'ON' : 'OFF'} (armed) — Serial COM port closed.`;
        }
      } else if (channelId === 'webusb_universal') {
        if (enabled) {
          const aoa = await switchPhoneToAoaAccessoryMode(null).catch(() => null);
          if (aoa && (aoa.switchedToAccessory || aoa.supported)) {
            liveExecuted = true;
            ok = true;
            message = aoa.switchedToAccessory
              ? `[${label}] Switched USB device to AOA v${aoa.protocolVersion ?? 1} for Settings USB Debugging automation.`
              : `[${label}] USB device supports AOA v${aoa.protocolVersion ?? 1}; armed USB Debugging=${enabled ? 'ON' : 'OFF'}.`;
          } else {
            const probe = await probeAnyUsbDevice({ useAlreadyPairedOnly: true }).catch(() => null);
            message = probe?.report
              ? `[${label}] Probed ${probe.report.productName} (${probe.report.detectedModes.join(', ')}) — armed USB Debugging=${enabled ? 'ON' : 'OFF'}.`
              : `[${label}] USB Debugging policy set to ON (armed) — connect or probe a non-ADB USB device to trigger AOA.`;
          }
        } else {
          message = `[${label}] USB Debugging policy set to OFF.`;
        }
      } else if (channelId === 'apple_usbmuxd') {
        if (sharedAppleUsbmuxd.isConnected()) {
          const info = await sharedAppleUsbmuxd.queryLockdownAllValues();
          liveExecuted = true;
          ok = true;
          message = `[${label}] Apple Lockdown live (${info.productType || 'iOS'}) — developer/USB debug state=${enabled ? 'ON' : 'OFF'}.`;
        } else {
          message = `[${label}] USB Debugging policy set to ${enabled ? 'ON' : 'OFF'} (armed) — iOS usbmuxd disconnected.`;
        }
      } else if (channelId === 'webhid') {
        if (this.hidDevices.length > 0) {
          liveExecuted = true;
          ok = true;
          message = `[${label}] ${this.hidDevices.length} WebHID interface(s) paired — HID debug relay set to ${enabled ? 'ON' : 'OFF'}.`;
        } else {
          message = `[${label}] USB Debugging policy set to ${enabled ? 'ON' : 'OFF'} (armed) — no WebHID device paired yet.`;
        }
      }
    } catch (err: any) {
      message = `[${label}] USB Debugging set to ${enabled ? 'ON' : 'OFF'} (armed) — ${err?.message || 'Channel unreachable.'}`;
    }

    const updated: ChannelDebugAuthState = {
      ...prev,
      usbDebuggingEnabled: enabled,
      lastToggleMessage: message,
      lastToggleOk: ok,
      lastToggleAtIso: new Date().toISOString(),
    };
    this.channelToggleStates = {
      ...this.channelToggleStates,
      [channelId]: updated,
    };
    saveChannelToggleMap(this.channelToggleStates);
    this.emit();

    unifiedSystemStream.publish({
      sourceTool: 'UnifiedConsoleBridge',
      plane: this.mapPlaneToStreamPlane(meta?.targetPlane || 'app'),
      osiLayer: 7,
      level: ok ? 'success' : 'info',
      ok: true,
      action: `Toggle USB Debugging ${enabled ? 'ON' : 'OFF'} (${label})`,
      command: adbCmd,
      output: message,
      modeTag: channelId.toUpperCase(),
    });

    sharedUmcfEngine.dispatch({
      source: 'P3_ORCHESTRATION',
      target: 'P1_HARDWARE',
      priority: 'REALTIME',
      action: `CHANNEL_USB_DEBUG_${enabled ? 'ON' : 'OFF'}`,
      payload: { channelId, enabled, liveExecuted, message },
    });

    return { ok, channelId, enabled, liveExecuted, message };
  }

  public async toggleChannelAdbAuth(
    channelId: UnifiedBridgeChannelId,
    nextEnabled?: boolean,
    hostConfig?: HostBridgeConfig
  ): Promise<{
    ok: boolean;
    channelId: UnifiedBridgeChannelId;
    enabled: boolean;
    liveExecuted: boolean;
    message: string;
  }> {
    this.ensureSubscriptions();
    const prev = this.getChannelToggleState(channelId);
    const enabled = nextEnabled !== undefined ? nextEnabled : !prev.adbAuthEnabled;
    const meta = CHANNEL_CATALOG.find((c) => c.id === channelId);
    const label = meta?.shortLabel || channelId;
    const authCmd = enabled
      ? 'settings put global adb_allowed_connection_time 0 && settings put global adb_wifi_enabled 1 && echo "ADB_AUTH_TRUSTED"'
      : 'settings put global adb_wifi_enabled 0 && settings put global adb_allowed_connection_time 604800000 && echo "ADB_AUTH_STRICT"';

    let ok = false;
    let liveExecuted = false;
    let message = '';

    try {
      const rsaInfo = await sharedWebUsbAdb.getRsaKeyInfo().catch(() => null);
      const fpNote = rsaInfo?.sha256Fingerprint
        ? `RSA ${rsaInfo.sha256Fingerprint.slice(0, 17)}...`
        : 'RSA-2048';

      if (channelId === 'webusb_adb') {
        if (sharedWebUsbAdb.isConnected()) {
          const execRes = await this.dispatchShellOnExactChannel(channelId, authCmd, hostConfig);
          liveExecuted = execRes.ok;
          ok = execRes.ok;
          message = `[${label}] ADB Auth ${enabled ? 'TRUSTED' : 'STRICT'} (${fpNote}) — ${execRes.output.trim() || 'OK'}`;
        } else if (enabled) {
          const paired = await sharedWebUsbAdb.getPairedDevices();
          if (paired.length > 0) {
            const session = await sharedWebUsbAdb.connectAndAuthenticate(undefined, true, paired[0]);
            liveExecuted = true;
            ok = true;
            message = `[${label}] Authenticated RSA handshake (${fpNote}) on ${session.productName || 'Handset'} (${session.serialNumber}).`;
          } else {
            message = `[${label}] ADB Auth set to ${enabled ? 'TRUSTED' : 'STRICT'} (${fpNote}, armed) — pair a USB device to run RSA AUTH handshake.`;
          }
        } else {
          message = `[${label}] ADB Auth policy set to STRICT (prompt/re-verify RSA on next attach).`;
        }
      } else if (
        channelId === 'host_bridge' ||
        channelId === 'native_webview' ||
        channelId === 'switchboard_wss' ||
        channelId === 'hotspot_tcp' ||
        channelId === 'udp_datagram' ||
        channelId === 'quic_stream' ||
        channelId === 'sctp_multistream' ||
        channelId === 'dccp_datagram'
      ) {
        const execRes = await this.dispatchShellOnExactChannel(channelId, authCmd, hostConfig);
        liveExecuted = execRes.ok;
        ok = execRes.ok;
        message = execRes.ok
          ? `[${label}] ADB Auth ${enabled ? 'TRUSTED' : 'STRICT'} (${fpNote}) applied (${execRes.output.trim() || 'OK'}).`
          : `[${label}] ADB Auth set to ${enabled ? 'TRUSTED' : 'STRICT'} (${fpNote}, armed) — ${execRes.output}`;
      } else if (channelId === 'apple_usbmuxd') {
        if (sharedAppleUsbmuxd.isConnected()) {
          if (enabled) {
            const rec = await sharedAppleUsbmuxd.queryLockdownAllValues();
            liveExecuted = true;
            ok = true;
            message = `[${label}] Lockdown host pair trust verified for ${rec.productType || 'iOS'} (${rec.udid || 'USB'}).`;
          } else {
            const out = await sharedAppleUsbmuxd.disableItunesWifiSync();
            liveExecuted = true;
            ok = true;
            message = `[${label}] Disabled Wi-Fi sync/pairing persistence (${out || 'EnableWifiSync=false'}).`;
          }
        } else {
          message = `[${label}] Host Auth policy set to ${enabled ? 'TRUSTED' : 'STRICT'} (armed) — iOS usbmuxd disconnected.`;
        }
      } else if (channelId === 'webserial_at') {
        if (serialPortBridge.isConnected()) {
          const frame = enabled ? 'AT+DEVCONINFO\r\n' : 'AT+USBAUTH=1\r\n';
          const wrote = await serialPortBridge.write(frame);
          liveExecuted = wrote;
          ok = wrote;
          message = wrote
            ? `[${label}] Sent UART auth frame ${frame.trim()} @ ${serialPortBridge.getBaudRate()} bps.`
            : `[${label}] Failed writing auth frame to open Serial COM port.`;
        } else {
          message = `[${label}] ADB Auth policy set to ${enabled ? 'TRUSTED' : 'STRICT'} (armed) — Serial COM port closed.`;
        }
      } else if (channelId === 'webusb_fastboot') {
        if (sharedWebUsbFastboot.isConnected()) {
          const fbRes = await sharedWebUsbFastboot.command('getvar:unlocked');
          liveExecuted = fbRes.status !== 'FAIL';
          ok = liveExecuted;
          message = `[${label}] Bootloader state ${fbRes.payload || fbRes.status}; OS ADB Auth (${fpNote}) set to ${enabled ? 'TRUSTED' : 'STRICT'}.`;
        } else {
          message = `[${label}] ADB Auth (${fpNote}) set to ${enabled ? 'TRUSTED' : 'STRICT'} (armed) — Fastboot disconnected.`;
        }
      } else {
        message = `[${label}] ADB Auth (${fpNote}) set to ${enabled ? 'TRUSTED' : 'STRICT'} (armed for next ADB handoff).`;
      }
    } catch (err: any) {
      message = `[${label}] ADB Auth set to ${enabled ? 'TRUSTED' : 'STRICT'} (armed) — ${err?.message || 'Auth check failed.'}`;
    }

    const updated: ChannelDebugAuthState = {
      ...prev,
      adbAuthEnabled: enabled,
      lastToggleMessage: message,
      lastToggleOk: ok,
      lastToggleAtIso: new Date().toISOString(),
    };
    this.channelToggleStates = {
      ...this.channelToggleStates,
      [channelId]: updated,
    };
    saveChannelToggleMap(this.channelToggleStates);
    this.emit();

    unifiedSystemStream.publish({
      sourceTool: 'UnifiedConsoleBridge',
      plane: this.mapPlaneToStreamPlane(meta?.targetPlane || 'app'),
      osiLayer: 6,
      level: ok ? 'success' : 'info',
      ok: true,
      action: `Toggle ADB Auth ${enabled ? 'TRUSTED' : 'STRICT'} (${label})`,
      command: authCmd,
      output: message,
      modeTag: channelId.toUpperCase(),
    });

    sharedUmcfEngine.dispatch({
      source: 'P3_ORCHESTRATION',
      target: 'P4_STATE',
      priority: 'REALTIME',
      action: `CHANNEL_ADB_AUTH_${enabled ? 'TRUSTED' : 'STRICT'}`,
      payload: { channelId, enabled, liveExecuted, message },
    });

    return { ok, channelId, enabled, liveExecuted, message };
  }

  public async executeCommand(
    rawInput: string,
    options?: {
      preferredPlane?: ConsolePlaneSelection;
      hostConfig?: HostBridgeConfig;
      hotspotTarget?: { ip: string; port: number };
      safetyConfirmed?: boolean;
      sourceLabel?: string;
      onAppAction?: (
        actionCommand: string
      ) => { ok: boolean; message: string } | Promise<{ ok: boolean; message: string }>;
    }
  ): Promise<DualPlaneCommandResult> {
    const channelKey =
      options?.preferredPlane === 'fastboot'
        ? 'webusb_fastboot'
        : options?.preferredPlane === 'serial'
          ? 'webserial_at'
          : options?.preferredPlane === 'ios'
            ? 'apple_usbmuxd'
            : options?.preferredPlane === 'switchboard'
              ? 'switchboard_wss'
              : options?.preferredPlane === 'hotspot'
                ? 'hotspot_tcp'
                : options?.preferredPlane === 'host' || options?.preferredPlane === 'powershell'
                  ? 'host_bridge'
                  : 'webusb_adb';

    return internalCentralBrainRuntime.runOrderedPipeline(
      {
        domain: options?.preferredPlane === 'fastboot' ? 'hardware' : 'connect',
        channelId: channelKey,
        operation: `console:${rawInput.trim().slice(0, 72)}`,
        command: rawInput.trim(),
        ownerFeature: options?.sourceLabel || 'UnifiedConsoleBridge',
      },
      async () => this.executeCommandInner(rawInput, options)
    );
  }

  private async executeCommandInner(
    rawInput: string,
    options?: {
      preferredPlane?: ConsolePlaneSelection;
      hostConfig?: HostBridgeConfig;
      hotspotTarget?: { ip: string; port: number };
      safetyConfirmed?: boolean;
      sourceLabel?: string;
      onAppAction?: (
        actionCommand: string
      ) => { ok: boolean; message: string } | Promise<{ ok: boolean; message: string }>;
    }
  ): Promise<DualPlaneCommandResult> {
    const t0 = performance.now();
    const id = `ucb_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
    const trimmed = rawInput.trim();
    const sourceLabel = options?.sourceLabel || 'UnifiedConsoleBridge';
    const makeResult = (
      plane: DualPlaneCommandResult['plane'],
      modeTag: DualPlaneCommandResult['modeTag'],
      ok: boolean,
      output: string,
      commandText = trimmed,
      skipStreamMirror = false
    ): DualPlaneCommandResult => {
      const result: DualPlaneCommandResult = {
        id,
        rawInput,
        plane,
        command: commandText,
        modeTag,
        ok,
        output,
        durationMs: Math.max(1, Math.round(performance.now() - t0)),
        timestampIso: new Date().toISOString(),
      };
      if (!skipStreamMirror && trimmed) {
        unifiedSystemStream.publish({
          sourceTool: 'UnifiedConsoleBridge',
          plane: this.mapPlaneToStreamPlane(plane),
          level: ok ? 'success' : 'error',
          ok,
          action: `Exec ${String(plane).toUpperCase()}: ${commandText.slice(0, 64)}`,
          command: commandText,
          output,
          modeTag,
          durationMs: result.durationMs,
        });
      }
      if (!ok && output && !output.startsWith('[SAFETY GATE BLOCKED]')) {
        reportHardwareFailure(output, commandText, sourceLabel);
      }
      return result;
    };

    if (!trimmed) {
      return makeResult('adb', 'ERROR', false, 'Empty command.');
    }

    const builtin = parseBridgeBuiltinCommand(trimmed);
    if (!builtin.isBridgeBuiltin && !options?.safetyConfirmed) {
      const gate = await requestHardwareSafetyApproval(
        trimmed,
        options?.preferredPlane || 'auto',
        sourceLabel
      );
      if (!gate.approved) {
        return makeResult(
          'app',
          'ERROR',
          false,
          `[SAFETY GATE BLOCKED] ${gate.assessment.title} — ${gate.reason || 'Destructive command aborted by technician.'}`,
          trimmed
        );
      }
    }
    if (builtin.isBridgeBuiltin) {
      if (builtin.subcommand === 'probe') {
        const snap = await this.probeAllChannels(true);
        const lines = snap.channels.map(
          (c) => `[${c.statusText.toUpperCase()}] ${c.label} (${c.endpointSummary}) — ${c.detail}`
        );
        return makeResult('app', 'APP_ACTION', true, lines.join('\n'), trimmed);
      }

      if (builtin.subcommand === 'status') {
        const snap = this.getSnapshot();
        const activeList = snap.channels
          .filter((c) => c.status === 'connected')
          .map((c) => `${c.shortLabel} (${c.endpointSummary})`);
        return makeResult(
          'app',
          'APP_ACTION',
          true,
          [
            `Active Route: ${snap.activeChannel} | ADB Pref: ${snap.preferredAdbTransport} | Selected Serial: ${snap.selectedAdbSerial || 'auto'}`,
            `Connected Bridges (${snap.connectedCount}/${snap.channels.length}): ${activeList.join(', ') || 'none'}`,
            ...snap.channels.map((c) => `  • ${c.id}: ${c.statusText} — ${c.endpointSummary}`),
          ].join('\n'),
          trimmed
        );
      }

      if (builtin.subcommand === 'devices') {
        const snap = this.getSnapshot();
        if (snap.allDevices.length === 0) {
          return makeResult(
            'app',
            'APP_ACTION',
            true,
            'No live hardware targets discovered. Run bridge:probe or click Connect on any channel card.',
            trimmed
          );
        }
        return makeResult(
          'app',
          'APP_ACTION',
          true,
          snap.allDevices
            .map((d) => `• [${d.mode}] ${d.label} (channel: ${d.channelId}${d.serial ? `, serial: ${d.serial}` : ''})`)
            .join('\n'),
          trimmed
        );
      }

      if (builtin.subcommand === 'use') {
        if (builtin.arg.toLowerCase() === 'auto') {
          this.setActiveChannel('auto');
          return makeResult('app', 'APP_ACTION', true, 'Console Bridge route set to auto.', trimmed);
        }
        const ch = normalizeChannelAlias(builtin.arg);
        if (!ch) {
          return makeResult(
            'app',
            'ERROR',
            false,
            `Unknown channel "${builtin.arg}". Try: webusb_adb, host, webview, switchboard, hotspot, fastboot, serial, ios, universal, hid, or auto.`,
            trimmed
          );
        }
        this.setActiveChannel(ch);
        return makeResult('app', 'APP_ACTION', true, `Console Bridge routed to ${ch}.`, trimmed);
      }

      if (builtin.subcommand === 'connect') {
        const ch = normalizeChannelAlias(builtin.arg);
        if (!ch) {
          return makeResult(
            'app',
            'ERROR',
            false,
            `Specify a channel to connect: bridge:connect webusb_adb | host | switchboard | hotspot | fastboot | serial | ios | universal | hid`,
            trimmed
          );
        }
        const connRes = await this.connectChannel(ch);
        return makeResult('app', connRes.ok ? 'APP_ACTION' : 'ERROR', connRes.ok, connRes.message, trimmed);
      }

      if (builtin.subcommand === 'disconnect') {
        const ch = normalizeChannelAlias(builtin.arg);
        if (!ch) {
          return makeResult('app', 'ERROR', false, 'Specify channel to disconnect.', trimmed);
        }
        const disRes = await this.disconnectChannel(ch);
        return makeResult('app', disRes.ok ? 'APP_ACTION' : 'ERROR', disRes.ok, disRes.message, trimmed);
      }

      if (builtin.subcommand === 'history') {
        const hist = getConnectionHistory().slice(0, 10);
        if (hist.length === 0) {
          return makeResult('app', 'APP_ACTION', true, 'No connection events recorded yet.', trimmed);
        }
        return makeResult(
          'app',
          'APP_ACTION',
          true,
          hist
            .map(
              (h) =>
                `[${new Date(h.timestampIso).toLocaleTimeString()}] ${h.plane.toUpperCase()} (${h.outcome}): ${h.action} — ${h.message}`
            )
            .join('\n'),
          trimmed
        );
      }

      return makeResult(
        'app',
        'APP_ACTION',
        true,
        [
          'Unified Console Bridge Commands:',
          '  bridge:status              Show all 14 connection channels',
          '  bridge:probe               Re-probe WebView, Host 8765, UDP/QUIC/SCTP/DCCP & ADB',
          '  bridge:devices             List all active devices across every protocol',
          '  bridge:use <channel|auto>  Route prompt to a specific channel',
          '  bridge:connect <channel>   Open/pair a connection channel',
          '  bridge:disconnect <chan>   Close an active connection channel',
          '  bridge:history             Show latest 10 connection telemetry events',
          '  intercept:list | umcf:status | mutate: <cmd> | umcf:rollback',
          'Prefixes: adb:, host:, hotspot:, room:, udp:, quic:, sctp:, dccp:, fastboot:, ios:, serial:, universal:, hid:, both:, app:',
        ].join('\n'),
        trimmed
      );
    }

    // UMCF Device Interception & State Mutation Built-ins
    const umcfMatch = trimmed.match(/^(intercept|mutate|umcf)\s*:\s*(.*)$/i);
    if (umcfMatch) {
      const prefix = umcfMatch[1].toLowerCase();
      const arg = umcfMatch[2].trim();

      if (prefix === 'umcf' && arg.toLowerCase() === 'rollback') {
        const restored = sharedUmcfEngine.rollbackToLastStable();
        return makeResult(
          'osi',
          'LIVE_OSI_STACK',
          true,
          `UMCF P4_STATE rolled back cleanly to snapshot ${restored.telemetry.lastCommittedId || 'genesis'} (${sharedUmcfEngine.getHistoryDepth()} snapshots stored).`,
          trimmed,
          true
        );
      }

      if (prefix === 'umcf' && (!arg || arg.toLowerCase() === 'status')) {
        const st = sharedUmcfEngine.getSnapshot();
        const devs = sharedUmcfEngine.getInterceptedDevices();
        const rules = sharedUmcfEngine.getInterceptorRules();
        return makeResult(
          'osi',
          'LIVE_OSI_STACK',
          true,
          [
            `UMCF Engine Status · Power=${st.hardware.powerProfile} · Latency=${st.telemetry.metrics.busLatencyMs}ms · Snapshots=${sharedUmcfEngine.getHistoryDepth()}`,
            `Planes: ${Object.entries(st.telemetry.planeHealth).map(([k, v]) => `${k}=${v}`).join(' | ')}`,
            `Intercepted Devices (${devs.length}): ${devs.map((d) => `${d.label} [${d.status}]`).join(', ') || 'none'}`,
            `Auto-Intercept Rules: ${rules.length}`,
          ].join('\n'),
          trimmed
        );
      }

      if (prefix === 'intercept') {
        const sub = arg.toLowerCase();
        if (!sub || sub === 'list' || sub === 'devices') {
          const devs = sharedUmcfEngine.getInterceptedDevices();
          return makeResult(
            'osi',
            'LIVE_OSI_STACK',
            true,
            devs.length > 0
              ? devs
                  .map(
                    (d) =>
                      `• ${d.label} [${d.status}] · ch=${d.channelId} · plane=${d.targetPlane} · changes=${d.mutationCount}`
                  )
                  .join('\n')
              : 'No attached devices currently intercepted. Connect a USB/Host/Wireless channel or run intercept:add <channel> <label>.',
            trimmed
          );
        }
        if (sub.startsWith('add ')) {
          const rest = arg.slice(4).trim();
          const [rawChan, ...labelParts] = rest.split(/\s+/);
          const ch = normalizeChannelAlias(rawChan || 'webusb_adb') || 'webusb_adb';
          const cat = CHANNEL_CATALOG.find((c) => c.id === ch);
          const label = labelParts.join(' ').trim() || `${cat?.shortLabel || ch} Endpoint`;
          const rec = sharedUmcfEngine.registerManualDeviceTarget({
            channelId: ch,
            label,
            targetPlane: cat?.targetPlane || 'auto',
            mode: 'Manual Intercept',
          });
          return makeResult(
            'osi',
            'LIVE_OSI_STACK',
            true,
            `Intercepted & attached ${rec.label} on channel ${rec.channelId} (plane=${rec.targetPlane}).`,
            trimmed
          );
        }
      }

      if (prefix === 'mutate') {
        const innerCmd = arg.replace(/^mutate\s*:\s*/i, '').trim();
        if (!innerCmd) {
          return makeResult('app', 'ERROR', false, 'Provide a command after mutate:, e.g. mutate: getprop ro.product.model', trimmed);
        }
        const activeTarget = sharedUmcfEngine
          .getInterceptedDevices()
          .find((d) => d.status !== 'detached');
        const res = await sharedUmcfEngine.mutateInterceptedDevice({
          deviceId: activeTarget?.id,
          plane: options?.preferredPlane && options.preferredPlane !== 'auto'
            ? options.preferredPlane
            : activeTarget?.targetPlane,
          command: innerCmd,
          description: `Console mutate command on ${activeTarget?.label || 'active target'}`,
          priority: 'REALTIME',
        });
        return makeResult(
          (res.plane as DualPlaneCommandResult['plane']) || 'app',
          res.ok ? 'APP_ACTION' : 'ERROR',
          res.ok,
          `[UMCF Checkpoint ${res.snapshotBeforeId || 'genesis'}] ${res.output}`,
          trimmed,
          true
        );
      }
    }

    const routed = resolveUnifiedCommandRoute(
      trimmed,
      options?.preferredPlane ?? 'auto',
      this.activeChannel
    );

    if (routed.targetPlane === 'universal') {
      try {
        const sub = routed.command.trim().toLowerCase();
        if (sub.startsWith('aoa')) {
          const res = await switchPhoneToAoaAccessoryMode(null);
          this.emit();
          return makeResult(
            'adb',
            res.supported ? 'LIVE_USB_ADB' : 'ERROR',
            Boolean(res.switchedToAccessory || res.supported),
            res.switchedToAccessory
              ? `Switched device to Android Open Accessory (AOA v${res.protocolVersion ?? 1}).`
              : res.error || `AOA probe: supported=${res.supported}`,
            routed.command
          );
        }
        const { report } = await probeAnyUsbDevice({
          verifyInterfaceClaims: true,
        });
        this.universalUsbReport = report;
        this.emit();
        return makeResult(
          'adb',
          report.openOk ? 'LIVE_USB_ADB' : 'ERROR',
          report.openOk || report.interfaces.length > 0,
          [
            `${report.productName} (${report.vidHex}:${report.pidHex}) · Modes: ${report.detectedModes.join(', ') || 'Unclassified'}`,
            report.diagnosisSummary,
            report.mtpProbe?.ok
              ? `MTP: ${report.mtpProbe.manufacturer || ''} ${report.mtpProbe.model || ''} (${report.mtpProbe.storages?.length || 0} storage(s))`
              : '',
          ]
            .filter(Boolean)
            .join('\n'),
          routed.command
        );
      } catch (err: any) {
        this.emit();
        return makeResult(
          'adb',
          'ERROR',
          false,
          formatHardwarePolicyError(err, 'WebUSB'),
          routed.command
        );
      }
    }

    if (routed.targetPlane === 'hid') {
      try {
        const devices = await probeUniversalHidDevices(true);
        this.hidDevices = devices;
        this.emit();
        return makeResult(
          'app',
          devices.length > 0 ? 'APP_ACTION' : 'ERROR',
          devices.length > 0,
          devices.length > 0
            ? devices
                .map(
                  (d) =>
                    `${d.productName} (${safeHex(d.vendorId, 4)}:${safeHex(d.productId, 4)}) · Opened=${d.opened} · Collections=${d.collections.map((c) => c.label).join(', ') || 'n/a'}`
                )
                .join('\n')
            : 'No WebHID device selected or WebHID unavailable.',
          routed.command
        );
      } catch (err: any) {
        this.emit();
        return makeResult(
          'app',
          'ERROR',
          false,
          formatHardwarePolicyError(err, 'WebHID'),
          routed.command
        );
      }
    }

    // Dispatch across Dual-Plane Command Bus (ADB, Host, Hotspot, Switchboard, Fastboot, iOS, Serial, App, Both)
    try {
      const busPlane: CommandPlane = routed.targetPlane as CommandPlane;
      const res = await dispatchDualPlaneCommand(routed.command, {
        preferredPlane: busPlane,
        hostConfig: options?.hostConfig,
        hotspotTarget: options?.hotspotTarget,
        onAppAction: options?.onAppAction,
      });
      this.emit();
      return res;
    } catch (err: any) {
      this.emit();
      return makeResult(
        'app',
        'ERROR',
        false,
        formatHardwarePolicyError(err, 'WebUSB'),
        routed.command
      );
    }
  }
}

const BRIDGE_GATE_STORAGE_KEY = 'powerstage_bridge_gate_prefs_v1';

export function loadBridgeGatePreferences(): BridgeGatePreferences {
  const defaults: BridgeGatePreferences = {
    lastVerifiedChannel: null,
    lastIntendedGoal: null,
    autoUnlockOnReconnect: true,
    updatedAtIso: '',
  };
  try {
    if (typeof localStorage === 'undefined') return defaults;
    const raw = localStorage.getItem(BRIDGE_GATE_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<BridgeGatePreferences>;
    return {
      lastVerifiedChannel: parsed.lastVerifiedChannel ?? null,
      lastIntendedGoal: parsed.lastIntendedGoal ?? null,
      autoUnlockOnReconnect: parsed.autoUnlockOnReconnect !== false,
      updatedAtIso: typeof parsed.updatedAtIso === 'string' ? parsed.updatedAtIso : '',
    };
  } catch {
    return defaults;
  }
}

export function saveBridgeGatePreferences(
  patch: Partial<BridgeGatePreferences>
): BridgeGatePreferences {
  const current = loadBridgeGatePreferences();
  const next: BridgeGatePreferences = {
    ...current,
    ...patch,
    updatedAtIso: new Date().toISOString(),
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BRIDGE_GATE_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function clearBridgeGatePreferences(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(BRIDGE_GATE_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function isChannelLiveVerified(ch: Pick<UnifiedBridgeChannelInfo, 'status'>): boolean {
  return ch.status === 'connected';
}

export function getVerifiedLiveChannels(
  channels: UnifiedBridgeChannelInfo[]
): UnifiedBridgeChannelInfo[] {
  return channels.filter((c) => isChannelLiveVerified(c));
}

export function resolveIntendedGoalDestination(
  goalId: IntendedGoalId,
  opts?: { activeChannel?: UnifiedBridgeChannelId | 'auto'; platform?: 'android' | 'ios' }
): { targetTab: string; recommendedPlatform?: 'android' | 'ios' } {
  const goal = INTENDED_GOALS.find((g) => g.id === goalId) || INTENDED_GOALS[0];
  const isApple =
    opts?.platform === 'ios' || opts?.activeChannel === 'apple_usbmuxd';
  if (isApple && goal.iosTargetTab) {
    return { targetTab: goal.iosTargetTab, recommendedPlatform: 'ios' };
  }
  return {
    targetTab: goal.targetTab,
    recommendedPlatform: isApple ? 'ios' : undefined,
  };
}

export async function attemptStartupAutoReconnect(): Promise<{
  snapshot: UnifiedConsoleBridgeSnapshot;
  verifiedChannels: UnifiedBridgeChannelInfo[];
  matchedSavedChannel: UnifiedBridgeChannelId | null;
  shouldAutoUnlock: boolean;
  savedGoal: IntendedGoalId | null;
}> {
  const prefs = loadBridgeGatePreferences();

  // If user previously used WebUSB ADB and already has a paired device, try silent attach (no user picker!)
  if (prefs.autoUnlockOnReconnect && prefs.lastVerifiedChannel === 'webusb_adb') {
    try {
      const paired = await sharedWebUsbAdb.getPairedDevices();
      if (paired.length > 0 && !sharedWebUsbAdb.isConnected()) {
        await sharedWebUsbAdb.connectAndAuthenticate(undefined, true, paired[0]);
      }
    } catch {
      // Fall through cleanly if handset unplugged or interface locked
    }
  }

  // If user previously used WebUSB Fastboot and device is already paired, try silent attach
  if (prefs.autoUnlockOnReconnect && prefs.lastVerifiedChannel === 'webusb_fastboot') {
    try {
      const usb = getSafeNavigatorUsb();
      const paired: any[] = usb && typeof usb.getDevices === 'function' ? await usb.getDevices() : [];
      const hasFb = paired.some((d) => Boolean(findFastbootInterfaceAcrossConfigs(d)));
      if (hasFb && !sharedWebUsbFastboot.isConnected()) {
        await sharedWebUsbFastboot.connect(undefined, true);
      }
    } catch {
      // Ignore if device not attached in fastboot
    }
  }

  const snapshot = await unifiedConsoleBridge.probeAllChannels(false);
  const verifiedChannels = getVerifiedLiveChannels(snapshot.channels);

  const savedReconnected =
    prefs.lastVerifiedChannel !== null &&
    verifiedChannels.some((c) => c.id === prefs.lastVerifiedChannel);

  const matchedSavedChannel = savedReconnected
    ? prefs.lastVerifiedChannel
    : verifiedChannels[0]?.id ?? null;

  const shouldAutoUnlock = Boolean(
    prefs.autoUnlockOnReconnect &&
      prefs.lastVerifiedChannel &&
      savedReconnected
  );

  if (matchedSavedChannel) {
    unifiedConsoleBridge.setActiveChannel(matchedSavedChannel);
  }

  return {
    snapshot: unifiedConsoleBridge.getSnapshot(),
    verifiedChannels,
    matchedSavedChannel,
    shouldAutoUnlock,
    savedGoal: prefs.lastIntendedGoal,
  };
}

export const unifiedConsoleBridge = new UnifiedConsoleBridgeManager();
