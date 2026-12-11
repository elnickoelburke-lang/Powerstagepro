/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Cable,
  Check,
  CheckCircle2,
  Circle,
  Code2,
  Copy,
  Cpu,
  Download,
  Edit3,
  FileCheck2,
  FolderSearch,
  Laptop,
  Layers,
  LayoutGrid,
  Lock,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  Unlock,
  Usb,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  CommandPlane,
  DUAL_PLANE_MACROS,
  DualPlaneCommandResult,
  DualPlaneMacro,
  HostBridgeConfig,
  generateHostBridgeNodeScript,
  generateLinuxBridgeLauncherSh,
  generateTermuxFindAndRunOneLiner,
  generateTermuxTransportListenerCommand,
  loadHostBridgeConfig,
  normalizeHostBridgeUrl,
  saveHostBridgeConfig,
} from '../utils/dualPlaneCommandBus';
import {
  NETWORK_TRANSPORT_LIST,
  type DccpCcidProfile,
  type NetworkTransportProtocolId,
} from '../utils/networkTransportProtocols';
import {
  networkTransportClient,
  type NetworkTransportClientState,
} from '../utils/networkTransportClient';
import { unifiedLifecycleTrigger } from '../utils/transportLiaisonLifecycle';
import {
  CUSTOM_SCRIPT_SNIPPETS,
  CUSTOM_SCRIPT_TARGETS,
  buildExportableScriptFile,
  deleteCustomScript,
  extractRunnableCustomScriptLines,
  loadCustomScripts,
  saveCustomScript,
  type CustomScriptRecord,
  type CustomScriptTarget,
} from '../utils/customScriptsStore';
import { FRONTIER_CUSTOM_SCRIPTS } from '../utils/frontierScripts';
import {
  ELEVATED_ALL_PERMISSION_IDS,
  ENTERPRISE_ADMIN_TRUST_SCRIPTS,
  ENTERPRISE_GRANTABLE_PERMISSIONS,
  buildAuthorizedPermissionScriptBody,
  buildLinuxUdevRulesScript,
  buildWindowsUacSelfElevatingScript,
  sanitizeAndroidPackageName,
} from '../utils/osPermissionProvisioner';
import {
  PLUG_AND_FIRE_LOG_EVENT,
  PLUG_AND_FIRE_UPDATED_EVENT,
  deletePlugAndFireRule,
  loadPlugAndFireRules,
  upsertPlugAndFireRule,
  type PlugAndFireRule,
  type PlugAndFireTransportFilter,
  type PlugAndFireVendorFilter,
} from '../utils/plugAndFireRules';
import {
  RECORDABLE_DEVICE_GESTURES,
  appendRecordedStep,
  buildRecordedScriptBody,
  type RecorderCapturedStep,
} from '../utils/scriptMacroRecorder';
import {
  CHANNEL_CATALOG,
  CONNECTION_TRACK_META,
  INTENDED_GOALS,
  getVerifiedLiveChannels,
  resolveIntendedGoalDestination,
  saveBridgeGatePreferences,
  unifiedConsoleBridge,
  type BridgeGateStatus,
  type ConnectionTrackId,
  type ConsolePlaneSelection,
  type IntendedGoalId,
  type UnifiedBridgeChannelId,
  type UnifiedBridgeChannelInfo,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';
import { sharedHostWsClient } from '../utils/hostWebSocketClient';
import { sharedSwitchboardRoom, type SwitchboardPeerRole } from '../utils/switchboardRoomClient';
import { hotspotControlService } from '../utils/hotspotControlService';
import { serialPortBridge, type SerialBaudRate } from '../utils/webSerialManager';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { saveWorkspaceRecord } from '../services/firestoreSyncService';
import { FirstRunDeviceOnboardingCard } from './console/FirstRunDeviceOnboardingCard';
import { FrontierAcousticSwarmLab } from './console/FrontierAcousticSwarmLab';
import { OsiStackInspectorDrawer } from './console/OsiStackInspectorDrawer';
import { SingleStreamBrainPanel } from './console/SingleStreamBrainPanel';
import {
  unifiedSystemStream,
  type SystemStreamEvent,
  type UnifiedStreamPlane,
} from '../utils/unifiedSystemStream';
import { usePowerStageUMCF } from '../hooks/usePowerStageUMCF';

export interface UnifiedCommandConsoleProps {
  gateStatus?: BridgeGateStatus;
  selectedGoal?: IntendedGoalId | null;
  isConnectionLocked?: boolean;
  onTerminateConnection?: () => void;
  onSelectGoal?: (
    goalId: IntendedGoalId,
    targetTab: string,
    recommendedPlatform?: 'android' | 'ios'
  ) => void;
  onSkipOffline?: () => void;
  onLockWorkspace?: () => void;
  onAppAction?: (
    actionCommand: string
  ) => { ok: boolean; message: string } | Promise<{ ok: boolean; message: string }>;
  onNavigateTab?: (tab: string) => void;
  onToggleAdbDebugging?: (enabled?: boolean) => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

const PLANE_TABS: Array<{ id: ConsolePlaneSelection; label: string; hint: string }> = [
  {
    id: 'auto',
    label: 'Auto-Route',
    hint: 'Routes to active bridge or infers from prefix (adb:, host:, hotspot:, udp:, quic:, sctp:, dccp:, osi:, l1:-l7:, room:, fastboot:, ios:, serial:, universal:, hid:, bridge:, app:)',
  },
  { id: 'both', label: 'Both (Host + Phone)', hint: 'Execute simultaneously on Host PC + connected Phone(s)' },
  { id: 'adb', label: 'ADB Shell', hint: 'WebUSB ADB, On-Device WebView, or Loopback ADB' },
  { id: 'host', label: 'Host PC (8765)', hint: 'Workstation OS shell via Node Bridge' },
  { id: 'hotspot', label: 'Hotspot TCP (9877)', hint: 'Send ADB shell, trigger, or ping over Hotspot TCP' },
  { id: 'udp', label: 'UDP (9880)', hint: 'Framed UDP datagrams (PSUD) via Host Bridge / Termux / Server gateway' },
  { id: 'quic', label: 'QUIC (9881)', hint: 'QUIC RFC 9000 v1/v2 Initial & 1-RTT stream frames over UDP' },
  { id: 'sctp', label: 'SCTP (9899)', hint: 'SCTP RFC 4960 4-way handshake + CRC-32c multi-stream over RFC 6951 UDP' },
  { id: 'dccp', label: 'DCCP (9898)', hint: 'DCCP RFC 4340 Request/Response/DataAck with CCID-2 & CCID-3 over RFC 6773 UDP' },
  { id: 'osi', label: 'OSI 7 Layers', hint: 'Inspect L1–L7 stack, ARP/routes, DNS/TLS, or build full L7->L1 frames (osi:, l1:..l7:)' },
  { id: 'switchboard', label: 'Switchboard Room', hint: 'Dispatch directives or shell to joined Room Device Agent' },
  { id: 'fastboot', label: 'Fastboot', hint: 'Direct WebUSB Bootloader commands' },
  { id: 'serial', label: 'Serial / AT COM', hint: 'Direct WebSerial UART / AT modem frames' },
  { id: 'ios', label: 'Apple iOS', hint: 'Direct WebUSB usbmuxd / Lockdown commands' },
  { id: 'universal', label: 'Universal USB', hint: 'Probe MTP, AOA v1/v2, Samsung composition, EDL/BROM' },
  { id: 'hid', label: 'WebHID', hint: 'Probe USB HID vendor interfaces' },
  { id: 'bridge', label: 'Bridge Meta', hint: 'Built-in bridge:status, bridge:probe, bridge:devices' },
  { id: 'app', label: 'App UI', hint: 'Trigger internal console tabs & workflows' },
];

const QUICK_COMMANDS: Array<{ label: string; cmd: string; plane: ConsolePlaneSelection }> = [
  { label: 'Bridge: Probe All', cmd: 'bridge:probe', plane: 'bridge' },
  {
    label: 'ADB: Detect Setup Wizard',
    cmd: 'settings get global device_provisioned ; settings get secure user_setup_complete ; dumpsys window displays | grep -iE "mCurrentFocus|SetupWizard"',
    plane: 'adb',
  },
  { label: 'Host: ADB Devices', cmd: 'adb devices -l', plane: 'host' },
  { label: 'Both: Check Serial', cmd: 'getprop ro.serialno', plane: 'both' },
  {
    label: 'ADB: Flag Setup Complete',
    cmd: 'settings put global device_provisioned 1 ; settings put secure user_setup_complete 1 ; am start -a android.intent.action.MAIN -c android.intent.category.HOME',
    plane: 'adb',
  },
  { label: 'Hotspot: Ping :9877', cmd: 'ping', plane: 'hotspot' },
  { label: 'UDP: Probe :9880', cmd: 'probe', plane: 'udp' },
  { label: 'QUIC: Stream Probe', cmd: 'probe', plane: 'quic' },
  { label: 'SCTP: Multi-Stream Probe', cmd: 'probe', plane: 'sctp' },
  { label: 'DCCP: CCID Probe', cmd: 'probe', plane: 'dccp' },
  { label: 'OSI: Inspect L1–L7', cmd: 'inspect', plane: 'osi' },
  { label: 'OSI: Encap Full Frame', cmd: 'encap getprop ro.product.model', plane: 'osi' },
  { label: 'Room: Device Health', cmd: 'DEVICE_HEALTH', plane: 'switchboard' },
  { label: 'Fastboot: Unlocked?', cmd: 'getvar:unlocked', plane: 'fastboot' },
  { label: 'Serial: AT+DEVCONINFO', cmd: 'AT+DEVCONINFO', plane: 'serial' },
  { label: 'Universal: USB Probe', cmd: 'probe', plane: 'universal' },
  { label: 'UMCF: Bus Status', cmd: 'umcf:status', plane: 'bridge' },
  { label: 'UMCF: List Targets', cmd: 'intercept:list', plane: 'bridge' },
];

const SAFE_QUICK_SCRIPTS: Array<{ id: string; label: string; role: 'viewer' | 'operator' | 'admin' }> = [
  { id: 'health_summary', label: 'Host + Phone Health', role: 'viewer' },
  { id: 'adb_devices_list', label: 'List ADB Devices', role: 'viewer' },
  { id: 'net_interfaces', label: 'Network Interfaces', role: 'viewer' },
  { id: 'enable_wireless_adb_5555', label: 'Enable Wireless ADB :5555', role: 'operator' },
  { id: 'stage_flag_setup_complete', label: 'Flag Setup Complete', role: 'operator' },
];

const BAUD_RATES: SerialBaudRate[] = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

const DEFAULT_BATCH_RECIPE = `# Mixed multi-plane batch script (1 command per line)
bridge: status
host: adb devices -l
adb: getprop ro.product.model
adb: settings get global device_provisioned`;

function getChannelIcon(channelId: UnifiedBridgeChannelId) {
  switch (channelId) {
    case 'webusb_adb':
      return Usb;
    case 'host_bridge':
      return Laptop;
    case 'native_webview':
      return Smartphone;
    case 'switchboard_wss':
      return Radio;
    case 'hotspot_tcp':
      return Wifi;
    case 'webusb_fastboot':
      return Cpu;
    case 'webserial_at':
      return Cable;
    case 'apple_usbmuxd':
      return Smartphone;
    case 'webusb_universal':
      return FolderSearch;
    case 'webhid':
      return Activity;
    case 'udp_datagram':
      return Radio;
    case 'quic_stream':
      return Zap;
    case 'sctp_multistream':
      return Layers;
    case 'dccp_datagram':
      return Activity;
  }
}

function getGoalIcon(goalId: IntendedGoalId) {
  switch (goalId) {
    case 'setup_wizard_oobe':
      return Zap;
    case 'live_console':
      return Terminal;
    case 'diagnostics_qc':
      return Activity;
    case 'bootloader_repair':
      return Cpu;
    case 'enterprise_mdm':
      return ShieldCheck;
    case 'nist_sanitization':
      return FileCheck2;
  }
}

export const UnifiedCommandConsole: React.FC<UnifiedCommandConsoleProps> = ({
  gateStatus = 'unlocked_verified',
  selectedGoal = null,
  isConnectionLocked = false,
  onTerminateConnection,
  onSelectGoal,
  onSkipOffline,
  onLockWorkspace,
  onAppAction,
  onNavigateTab,
  onToggleAdbDebugging,
  onLogTelemetry,
}) => {
  const { user } = useFirebaseAuth();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [bridgeSnap, setBridgeSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [selectedTrack, setSelectedTrack] = useState<ConnectionTrackId>('all');
  const [selectedPlane, setSelectedPlane] = useState<ConsolePlaneSelection>('auto');
  const [commandInput, setCommandInput] = useState<string>('');
  const [batchMode, setBatchMode] = useState<boolean>(false);
  const [batchScript, setBatchScript] = useState<string>(DEFAULT_BATCH_RECIPE);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [connectingChannelId, setConnectingChannelId] = useState<UnifiedBridgeChannelId | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [connectionFeedback, setConnectionFeedback] = useState<{
    ok: boolean;
    message: string;
    channelId?: UnifiedBridgeChannelId;
  } | null>(null);

  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [results, setResults] = useState<DualPlaneCommandResult[]>([]);
  const [systemEvents, setSystemEvents] = useState<SystemStreamEvent[]>(() =>
    unifiedSystemStream.getEvents()
  );
  const [streamViewMode, setStreamViewMode] = useState<'all_system' | 'console_ops'>('all_system');
  const [streamFilter, setStreamFilter] = useState<UnifiedStreamPlane | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ok' | 'error'>('all');
  const { devices: interceptedDevices } = usePowerStageUMCF();

  const [hostConfig, setHostConfig] = useState<HostBridgeConfig>(() => loadHostBridgeConfig());
  const [ntState, setNtState] = useState<NetworkTransportClientState>(() =>
    networkTransportClient.getState()
  );
  const [activeConfigDrawer, setActiveConfigDrawer] = useState<
    | 'none'
    | 'host_bridge'
    | 'switchboard_wss'
    | 'hotspot_tcp'
    | 'network_transports'
    | 'osi_stack'
    | 'webserial_at'
    | 'history'
  >('none');
  const [roomInput, setRoomInput] = useState<string>(() => sharedSwitchboardRoom.getSnapshot().room || 'PSLAB01');
  const [roomRole, setRoomRole] = useState<SwitchboardPeerRole>('browser_console');
  const [serialBaud, setSerialBaud] = useState<SerialBaudRate>(() => serialPortBridge.getBaudRate());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [sealStatus, setSealStatus] = useState<string | null>(null);

  const [customScripts, setCustomScripts] = useState<CustomScriptRecord[]>(() =>
    loadCustomScripts()
  );
  const [isScriptBuilderOpen, setIsScriptBuilderOpen] = useState<boolean>(false);
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [scriptName, setScriptName] = useState<string>('');
  const [scriptTarget, setScriptTarget] = useState<CustomScriptTarget>('console_multi');
  const [scriptDescription, setScriptDescription] = useState<string>('');
  const [scriptBody, setScriptBody] = useState<string>('');
  const [scriptNotice, setScriptNotice] = useState<string | null>(null);

  // Tap-to-Record Custom Script Maker state
  const [isRecordingMacro, setIsRecordingMacro] = useState<boolean>(false);
  const [recordedSteps, setRecordedSteps] = useState<RecorderCapturedStep[]>([]);

  // Plug-and-Fire Auto Rules state
  const [plugAndFireRules, setPlugAndFireRules] = useState<PlugAndFireRule[]>(() =>
    loadPlugAndFireRules()
  );
  const [isRuleFormOpen, setIsRuleFormOpen] = useState<boolean>(false);
  const [ruleNameInput, setRuleNameInput] = useState<string>('');
  const [ruleScriptId, setRuleScriptId] = useState<string>('');
  const [ruleVendor, setRuleVendor] = useState<PlugAndFireVendorFilter>('any');
  const [ruleTransport, setRuleTransport] = useState<PlugAndFireTransportFilter>('any');
  const [ruleSetupOnly, setRuleSetupOnly] = useState<boolean>(false);
  const [ruleStatusNotice, setRuleStatusNotice] = useState<string | null>(null);

  // Official IT Admin Trust & Elevated OS Permission Provisioner state (Device Owner + pm grant + appops + Doze + A11y + host policy)
  const [isAdminTrustOpen, setIsAdminTrustOpen] = useState<boolean>(false);
  const [trustPkg, setTrustPkg] = useState<string>('com.powerstage.staging');
  const [trustAdminComp, setTrustAdminComp] = useState<string>(
    'com.powerstage.staging/.PowerStageAdminReceiver'
  );
  const [trustSetOwner, setTrustSetOwner] = useState<boolean>(true);
  const [trustExemptDoze, setTrustExemptDoze] = useState<boolean>(true);
  const [trustBindA11y, setTrustBindA11y] = useState<boolean>(true);
  const [trustSelectedPermIds, setTrustSelectedPermIds] = useState<string[]>([
    ...ELEVATED_ALL_PERMISSION_IDS,
  ]);

  useEffect(() => {
    const unsub = unifiedConsoleBridge.subscribe(setBridgeSnap);
    return unsub;
  }, []);

  useEffect(() => {
    const unsub = unifiedSystemStream.subscribe(setSystemEvents);
    return unsub;
  }, []);

  useEffect(() => {
    const unsub = networkTransportClient.subscribe(setNtState);
    void networkTransportClient.refreshStatus();
    return unsub;
  }, []);

  const verifiedChannels = useMemo(
    () => getVerifiedLiveChannels(bridgeSnap.channels),
    [bridgeSnap.channels]
  );

  const visibleChannels = useMemo(() => {
    if (selectedTrack === 'all') return bridgeSnap.channels;
    return bridgeSnap.channels.filter((c) => c.track === selectedTrack);
  }, [bridgeSnap.channels, selectedTrack]);

  const trackLiveCounts = useMemo(() => {
    const counts: Record<ConnectionTrackId, { total: number; live: number }> = {
      all: { total: bridgeSnap.channels.length, live: 0 },
      usb: { total: 0, live: 0 },
      local_host: { total: 0, live: 0 },
      wireless: { total: 0, live: 0 },
    };
    for (const ch of bridgeSnap.channels) {
      counts[ch.track].total += 1;
      if (ch.status === 'connected') {
        counts[ch.track].live += 1;
        counts.all.live += 1;
      }
    }
    return counts;
  }, [bridgeSnap.channels]);

  const isLockedGate = gateStatus === 'locked' || gateStatus === 'probing_startup';

  const handleProbeAll = async () => {
    const snap = await unifiedConsoleBridge.probeAllChannels(true);
    const live = getVerifiedLiveChannels(snap.channels);
    setConnectionFeedback({
      ok: live.length > 0,
      message:
        live.length > 0
          ? `Detected ${live.length} live connection${live.length === 1 ? '' : 's'}: ${live.map((c) => c.shortLabel).join(', ')}.`
          : 'Auto-probe finished: no live USB or Host Companion detected yet. Choose a track below to pair or skip for offline browsing.',
    });
    onLogTelemetry?.(
      live.length > 0 ? 'success' : 'info',
      `Bridge probe completed (${live.length} live).`
    );
  };

  const handleConnectChannel = async (ch: UnifiedBridgeChannelInfo) => {
    setConnectingChannelId(ch.id);
    setConnectionFeedback(null);
    try {
      const res = await unifiedConsoleBridge.connectChannel(ch.id, {
        hostConfig,
        baudRate: serialBaud,
        roomCode: roomInput,
        roomRole,
      });
      setConnectionFeedback({
        ok: res.ok,
        message: res.message,
        channelId: ch.id,
      });
      if (res.ok) {
        setSelectedPlane(ch.targetPlane);
        onLogTelemetry?.('success', res.message);
      } else {
        onLogTelemetry?.('warn', res.message);
      }
    } finally {
      setConnectingChannelId(null);
    }
  };

  const handleDisconnectChannel = async (ch: UnifiedBridgeChannelInfo) => {
    if (isConnectionLocked) {
      setConnectionFeedback({
        ok: false,
        message: 'Connection is locked until you click Terminate Connection.',
        channelId: ch.id,
      });
      return;
    }
    const res = await unifiedConsoleBridge.disconnectChannel(ch.id);
    setConnectionFeedback({
      ok: res.ok,
      message: res.message,
      channelId: ch.id,
    });
    onLogTelemetry?.('info', res.message);
  };

  const handleRouteToChannel = (ch: UnifiedBridgeChannelInfo) => {
    unifiedConsoleBridge.setActiveChannel(ch.id);
    setSelectedPlane(ch.targetPlane);
    if (
      ch.id === 'host_bridge' ||
      ch.id === 'switchboard_wss' ||
      ch.id === 'hotspot_tcp' ||
      ch.id === 'webserial_at'
    ) {
      setActiveConfigDrawer(ch.id);
    } else if (
      ch.id === 'udp_datagram' ||
      ch.id === 'quic_stream' ||
      ch.id === 'sctp_multistream' ||
      ch.id === 'dccp_datagram'
    ) {
      setActiveConfigDrawer('network_transports');
    }
    inputRef.current?.focus();
  };

  const handleToggleChannelUsbDebugging = async (ch: UnifiedBridgeChannelInfo) => {
    const key = `${ch.id}:usb`;
    setTogglingKey(key);
    try {
      const res = await unifiedConsoleBridge.toggleChannelUsbDebugging(
        ch.id,
        undefined,
        hostConfig
      );
      setConnectionFeedback({
        ok: res.ok,
        message: res.message,
        channelId: ch.id,
      });
      onToggleAdbDebugging?.(res.enabled);
      onLogTelemetry?.(res.ok ? 'success' : 'info', res.message);
    } finally {
      setTogglingKey((prev) => (prev === key ? null : prev));
    }
  };

  const handleToggleChannelAdbAuth = async (ch: UnifiedBridgeChannelInfo) => {
    const key = `${ch.id}:auth`;
    setTogglingKey(key);
    try {
      const res = await unifiedConsoleBridge.toggleChannelAdbAuth(
        ch.id,
        undefined,
        hostConfig
      );
      setConnectionFeedback({
        ok: res.ok,
        message: res.message,
        channelId: ch.id,
      });
      onLogTelemetry?.(res.ok ? 'success' : 'info', res.message);
    } finally {
      setTogglingKey((prev) => (prev === key ? null : prev));
    }
  };

  const handlePickGoal = (goalId: IntendedGoalId) => {
    const resolvedChannel: UnifiedBridgeChannelId | undefined =
      bridgeSnap.activeChannel !== 'auto'
        ? bridgeSnap.activeChannel
        : verifiedChannels[0]?.id;
    const dest = resolveIntendedGoalDestination(goalId, {
      activeChannel: resolvedChannel ?? 'auto',
    });
    saveBridgeGatePreferences({
      lastIntendedGoal: goalId,
      lastVerifiedChannel: resolvedChannel,
      autoUnlockOnReconnect: true,
    });
    if (onSelectGoal) {
      onSelectGoal(goalId, dest.targetTab, dest.recommendedPlatform);
    } else if (onNavigateTab) {
      onNavigateTab(dest.targetTab);
    }
  };

  const runSingle = async (
    raw: string,
    planeOverride?: ConsolePlaneSelection,
    stepLabel?: string
  ) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (isRecordingMacro) {
      setRecordedSteps((prev) => appendRecordedStep(prev, trimmed, Date.now(), stepLabel));
    }
    setIsRunning(true);
    setHistory((prev) => [trimmed, ...prev.filter((x) => x !== trimmed)].slice(0, 40));
    setHistoryIdx(-1);
    try {
      const hsState = bridgeSnap.hotspotState;
      const res = await unifiedConsoleBridge.executeCommand(trimmed, {
        preferredPlane: planeOverride ?? selectedPlane,
        hostConfig,
        hotspotTarget: {
          ip: hsState.targetGatewayIp,
          port: hsState.targetGatewayPort,
        },
        onAppAction,
      });
      setResults((prev) => [res, ...prev.slice(0, 99)]);
      onLogTelemetry?.(
        res.ok ? 'action' : 'warn',
        `[Bridge · ${res.plane.toUpperCase()} · ${res.modeTag}] ${res.command}`,
        res.rawInput
      );
    } catch (err: any) {
      const msg = err?.message || 'Command execution failed.';
      setResults((prev) => [
        {
          id: `err_${Date.now()}`,
          rawInput: trimmed,
          plane: 'app',
          command: trimmed,
          modeTag: 'ERROR',
          ok: false,
          output: msg,
          durationMs: 1,
          timestampIso: new Date().toISOString(),
        },
        ...prev.slice(0, 99),
      ]);
      onLogTelemetry?.('warn', msg, trimmed);
    } finally {
      setIsRunning(false);
    }
  };

  const handleSubmitSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandInput.trim() || isRunning) return;
    const toRun = commandInput;
    setCommandInput('');
    await runSingle(toRun);
  };

  const handleRunBatch = async () => {
    if (isRunning) return;
    const lines = batchScript
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    if (lines.length === 0) return;

    setIsRunning(true);
    try {
      const hsState = bridgeSnap.hotspotState;
      for (const line of lines) {
        const res = await unifiedConsoleBridge.executeCommand(line, {
          preferredPlane: selectedPlane,
          hostConfig,
          hotspotTarget: {
            ip: hsState.targetGatewayIp,
            port: hsState.targetGatewayPort,
          },
          onAppAction,
        });
        setResults((prev) => [res, ...prev.slice(0, 99)]);
      }
      onLogTelemetry?.('action', `Executed ${lines.length}-line multi-plane batch recipe.`);
    } catch (err: any) {
      const msg = err?.message || 'Batch execution failed.';
      setResults((prev) => [
        {
          id: `batch_err_${Date.now()}`,
          rawInput: 'batch',
          plane: 'app',
          command: 'batch',
          modeTag: 'ERROR',
          ok: false,
          output: msg,
          durationMs: 1,
          timestampIso: new Date().toISOString(),
        },
        ...prev.slice(0, 99),
      ]);
      onLogTelemetry?.('warn', msg);
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunMacro = async (macro: DualPlaneMacro) => {
    if (isRunning) return;
    setIsRunning(true);
    try {
      const hsState = bridgeSnap.hotspotState;
      for (const step of macro.steps) {
        const res = await unifiedConsoleBridge.executeCommand(step.command, {
          preferredPlane: step.plane,
          hostConfig,
          hotspotTarget: {
            ip: hsState.targetGatewayIp,
            port: hsState.targetGatewayPort,
          },
          onAppAction,
        });
        setResults((prev) => [res, ...prev.slice(0, 99)]);
      }
      onLogTelemetry?.('action', `Completed macro "${macro.name}".`);
    } catch (err: any) {
      const msg = err?.message || `Macro "${macro.name}" failed.`;
      setResults((prev) => [
        {
          id: `macro_err_${Date.now()}`,
          rawInput: macro.name,
          plane: 'app',
          command: macro.name,
          modeTag: 'ERROR',
          ok: false,
          output: msg,
          durationMs: 1,
          timestampIso: new Date().toISOString(),
        },
        ...prev.slice(0, 99),
      ]);
      onLogTelemetry?.('warn', msg);
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunSafeScript = async (
    scriptId: string,
    label: string,
    role: 'viewer' | 'operator' | 'admin'
  ) => {
    if (isRunning) return;
    const t0 = performance.now();
    if (!sharedHostWsClient.isReady()) {
      setResults((prev) => [
        {
          id: `safe_${Date.now()}`,
          rawInput: `safe-script:${scriptId}`,
          plane: 'host',
          command: label,
          modeTag: 'ERROR',
          ok: false,
          output: 'Host Bridge WebSocket is offline. Connect Host Bridge to execute allowlisted safe scripts.',
          durationMs: 1,
          timestampIso: new Date().toISOString(),
        },
        ...prev.slice(0, 99),
      ]);
      return;
    }
    setIsRunning(true);
    try {
      const res = await sharedHostWsClient.runSafeScript(
        scriptId,
        role,
        bridgeSnap.wsSnapshot.devices[0]?.serial
      );
      const out = [res.stdout.trim(), res.stderr.trim(), res.error].filter(Boolean).join('\n');
      setResults((prev) => [
        {
          id: `safe_${Date.now()}`,
          rawInput: `safe-script:${scriptId}`,
          plane: 'host',
          command: `${label} (${scriptId})`,
          modeTag: res.ok ? 'LIVE_HOST_AGENT' : 'ERROR',
          ok: res.ok,
          output: out || 'Safe script completed.',
          durationMs: Math.max(1, Math.round(performance.now() - t0)),
          timestampIso: new Date().toISOString(),
        },
        ...prev.slice(0, 99),
      ]);
    } finally {
      setIsRunning(false);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' && history.length > 0) {
      e.preventDefault();
      const next = Math.min(historyIdx + 1, history.length - 1);
      setHistoryIdx(next);
      setCommandInput(history[next]);
    } else if (e.key === 'ArrowDown') {
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setCommandInput('');
        return;
      }
      e.preventDefault();
      const next = historyIdx - 1;
      setHistoryIdx(next);
      setCommandInput(history[next]);
    }
  };

  const handleSealAudit = async () => {
    if (results.length === 0) return;
    const payload = JSON.stringify(results, null, 2);
    const digest = await computeSha256Hex(new TextEncoder().encode(payload));
    if (!user?.uid) {
      setSealStatus(`Local SHA-256 Digest: ${digest.slice(0, 16)}... (Sign in to sync to Firestore)`);
      return;
    }
    try {
      await saveWorkspaceRecord(user.uid, {
        id: `console_${Date.now()}_${digest.slice(0, 6)}`,
        recordType: 'qc_audit',
        title: `Unified Console Bridge Session (${results.length} ops)`,
        referenceId: `CMD-${Date.now().toString(36).toUpperCase()}`,
        digestSha256: digest,
        summary: `Ops=${results.slice(0, 3).map((r) => `${r.plane}:${r.command}`).join(' | ')}`,
        recordedAtIso: new Date().toISOString(),
      });
      setSealStatus(`Synced audit (${digest.slice(0, 14)}...) to Firestore workspace_records.`);
    } catch (err: any) {
      setSealStatus(`Firestore sync error: ${err?.message || 'Permission denied'}`);
    }
  };

  const handleCopy = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleOpenNewCustomScript = () => {
    setEditingScriptId(null);
    setScriptName('');
    setScriptTarget('console_multi');
    setScriptDescription('');
    setScriptBody('');
    setScriptNotice(null);
    setIsScriptBuilderOpen(true);
  };

  const handleEditCustomScript = (sc: CustomScriptRecord) => {
    setEditingScriptId(sc.id);
    setScriptName(sc.name);
    setScriptTarget(sc.target);
    setScriptDescription(sc.description);
    setScriptBody(sc.body);
    setScriptNotice(null);
    setIsScriptBuilderOpen(true);
  };

  const handleSaveCustomScript = () => {
    const { saved, all } = saveCustomScript({
      id: editingScriptId || undefined,
      name: scriptName,
      target: scriptTarget,
      description: scriptDescription,
      body: scriptBody,
    });
    if (!saved) {
      setScriptNotice('Enter both a script name and at least one script line.');
      return;
    }
    setCustomScripts(all);
    setEditingScriptId(saved.id);
    setScriptNotice(`Saved "${saved.name}" (${extractRunnableCustomScriptLines(saved).length} runnable lines).`);
    onLogTelemetry?.('success', `Saved custom script "${saved.name}".`);
  };

  const handleDeleteCustomScript = (id: string) => {
    const next = deleteCustomScript(id);
    setCustomScripts(next);
    if (editingScriptId === id) {
      setEditingScriptId(null);
      setScriptNotice('Deleted custom script.');
    }
  };

  const handleRunCustomScript = async (sc: CustomScriptRecord) => {
    const lines = extractRunnableCustomScriptLines(sc);
    if (lines.length === 0) {
      setScriptNotice('No runnable lines found (comments starting with # or // are skipped).');
      return;
    }
    setIsRunning(true);
    setScriptNotice(`Executing "${sc.name}" (${lines.length} steps)...`);
    try {
      for (const line of lines) {
        const res = await unifiedConsoleBridge.executeCommand(line, {
          preferredPlane: 'auto',
          hostConfig,
          hotspotTarget: {
            ip: bridgeSnap.hotspotState.targetGatewayIp,
            port: bridgeSnap.hotspotState.targetGatewayPort,
          },
          onAppAction,
        });
        setResults((prev) => [res, ...prev.slice(0, 99)]);
        if (!res.ok) {
          onLogTelemetry?.('warn', `Custom script "${sc.name}" failed on: ${line}`);
          setScriptNotice(`Stopped on error at "${line.slice(0, 48)}". See stream below.`);
          return;
        }
      }
      setScriptNotice(`Completed "${sc.name}" (${lines.length} steps passed).`);
      onLogTelemetry?.('success', `Custom script "${sc.name}" completed cleanly.`);
    } catch (err: any) {
      const msg = err?.message || `Custom script "${sc.name}" failed.`;
      setScriptNotice(msg);
      onLogTelemetry?.('warn', msg);
    } finally {
      setIsRunning(false);
    }
  };

  const handleDownloadCustomScript = (sc: CustomScriptRecord) => {
    const file = buildExportableScriptFile(sc);
    downloadBlob(file.content, file.filename, file.mimeType);
    setScriptNotice(`Downloaded ${file.filename}.`);
  };

  const handleLoadFrontierScripts = () => {
    let latest = loadCustomScripts();
    for (const f of FRONTIER_CUSTOM_SCRIPTS) {
      latest = saveCustomScript(f).all;
    }
    setCustomScripts(latest);
    setScriptNotice(
      `Imported ${FRONTIER_CUSTOM_SCRIPTS.length} Frontier scripts into Custom Script Studio.`
    );
    onLogTelemetry?.('success', 'Loaded 3 Frontier custom scripts into studio.');
  };

  const handleLoadAdminTrustScripts = () => {
    let latest = loadCustomScripts();
    for (const preset of ENTERPRISE_ADMIN_TRUST_SCRIPTS) {
      latest = saveCustomScript(preset).all;
    }
    setCustomScripts(latest);
    setScriptNotice(
      `Imported ${ENTERPRISE_ADMIN_TRUST_SCRIPTS.length} official Admin Trust & Permission scripts (Device Owner, pm grant, Linux udev).`
    );
    onLogTelemetry?.(
      'success',
      'Loaded 3 official Admin Trust & OS Permission scripts into Custom Script Studio.'
    );
  };

  const buildCurrentTrustDraft = (): CustomScriptRecord => {
    const cleanPkg = sanitizeAndroidPackageName(trustPkg);
    const body = buildAuthorizedPermissionScriptBody({
      packageName: cleanPkg,
      deviceAdminComponent: trustAdminComp,
      enrollDeviceOwner: trustSetOwner,
      enrollActiveAdmin: !trustSetOwner,
      exemptBatteryOptimization: trustExemptDoze,
      bindAccessibilityService: trustBindA11y,
      permissionIds: trustSelectedPermIds,
    });
    return {
      id: `admin_trust_${cleanPkg.replace(/\./g, '_')}`,
      name: `Elevated Admin Grants: ${cleanPkg}`,
      target: 'console_multi',
      description: trustSetOwner
        ? `Sets Device Owner + elevated pm grant/appops/Doze/A11y for ${cleanPkg}`
        : `Applies elevated pm grant/appops/Doze/A11y for ${cleanPkg}`,
      body,
      createdAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
    };
  };

  const handleSaveCustomTrustScript = () => {
    const draft = buildCurrentTrustDraft();
    const { saved, all } = saveCustomScript(draft);
    if (saved) {
      setCustomScripts(all);
      setScriptNotice(
        `Saved "${saved.name}" to Custom Script Studio. Ready to run or bind to Plug-and-Fire.`
      );
      onLogTelemetry?.('success', `Saved authorized OS grant script "${saved.name}".`);
    }
  };

  const handleRunAuthorizedTrustNow = async () => {
    const draft = buildCurrentTrustDraft();
    await handleRunCustomScript(draft);
  };

  const handleDownloadUdevScript = () => {
    const content = buildLinuxUdevRulesScript();
    downloadBlob(content, '51-powerstage-android-udev.sh', 'text/x-shellscript');
    setScriptNotice('Downloaded 51-powerstage-android-udev.sh for Linux USB host permissions.');
  };

  const handleDownloadWindowsAdminScript = () => {
    const content = buildWindowsUacSelfElevatingScript();
    downloadBlob(content, 'Install-PowerStage-UAC-SelfElevate.ps1', 'text/plain');
    setScriptNotice(
      'Downloaded Install-PowerStage-UAC-SelfElevate.ps1 (requests official Windows UAC -Verb RunAs consent automatically if non-elevated).'
    );
  };

  // Keep Plug-and-Fire rules and status synced with the global App-level attach watcher
  useEffect(() => {
    const syncRules = () => {
      setPlugAndFireRules(loadPlugAndFireRules());
    };
    const onRuleLog = (ev: Event) => {
      const notice = (ev as CustomEvent<{ notice?: string }>)?.detail?.notice;
      if (notice) setRuleStatusNotice(notice);
    };
    window.addEventListener(PLUG_AND_FIRE_UPDATED_EVENT, syncRules);
    window.addEventListener(PLUG_AND_FIRE_LOG_EVENT, onRuleLog);
    return () => {
      window.removeEventListener(PLUG_AND_FIRE_UPDATED_EVENT, syncRules);
      window.removeEventListener(PLUG_AND_FIRE_LOG_EVENT, onRuleLog);
    };
  }, []);

  const handleCreatePlugAndFireRule = () => {
    const targetId = ruleScriptId || customScripts[0]?.id || '';
    if (!targetId) {
      setRuleStatusNotice('Save or import at least one Custom Script before arming a Plug-and-Fire rule.');
      return;
    }
    const targetScript = customScripts.find((s) => s.id === targetId);
    const finalName = ruleNameInput.trim() || `Auto-Run: ${targetScript?.name || 'Custom Script'}`;
    const { saved, all } = upsertPlugAndFireRule({
      name: finalName,
      enabled: true,
      scriptId: targetId,
      matchVendor: ruleVendor,
      matchTransport: ruleTransport,
      matchSetupWizardOnly: ruleSetupOnly,
      cooldownSec: 45,
    });
    if (saved) {
      setPlugAndFireRules(all);
      setRuleNameInput('');
      setIsRuleFormOpen(false);
      setRuleStatusNotice(`Armed Plug-and-Fire rule "${saved.name}". Will fire immediately on attach.`);
      onLogTelemetry?.('success', `Armed Plug-and-Fire rule "${saved.name}".`);
    }
  };

  const handleTogglePlugAndFireRule = (rule: PlugAndFireRule) => {
    const { all } = upsertPlugAndFireRule({ ...rule, enabled: !rule.enabled });
    setPlugAndFireRules(all);
  };

  const handleDeletePlugAndFireRule = (id: string) => {
    setPlugAndFireRules(deletePlugAndFireRule(id));
  };

  // Tap-to-Record Custom Script Maker actions
  const handleToggleMacroRecorder = () => {
    if (!isRecordingMacro) {
      setRecordedSteps([]);
      setIsRecordingMacro(true);
      setScriptNotice('Recording active: tap quick phone gestures below or run console commands. Click Stop & Build Script when finished.');
      return;
    }
    setIsRecordingMacro(false);
    if (recordedSteps.length === 0) {
      setScriptNotice('Recording stopped (no commands were executed during recording).');
      return;
    }
    const builtBody = buildRecordedScriptBody(recordedSteps, scriptTarget, 'Live Tap Recording');
    setEditingScriptId(null);
    setScriptName(`Recorded Flow ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    setScriptDescription(`Recorded live (${recordedSteps.length} steps with auto wait guards)`);
    setScriptBody(builtBody);
    setIsScriptBuilderOpen(true);
    setScriptNotice(`Built ${recordedSteps.length}-step Custom Script from recording. Review and tap Save Script.`);
  };

  const filteredResults = useMemo(() => {
    return results.filter((r) => {
      if (streamFilter !== 'all' && r.plane !== streamFilter) return false;
      if (statusFilter === 'ok' && !r.ok) return false;
      if (statusFilter === 'error' && r.ok) return false;
      return true;
    });
  }, [results, streamFilter, statusFilter]);

  const filteredSystemEvents = useMemo(() => {
    return systemEvents.filter((ev) => {
      if (streamFilter !== 'all' && ev.plane !== streamFilter) return false;
      if (statusFilter === 'ok' && !ev.ok) return false;
      if (statusFilter === 'error' && (ev.ok || ev.level === 'info')) return false;
      return true;
    });
  }, [systemEvents, streamFilter, statusFilter]);

  const parsedPort = (() => {
    try {
      const p = Number(new URL(hostConfig.url || 'http://127.0.0.1:8765').port);
      return Number.isFinite(p) && p > 0 ? p : 8765;
    } catch {
      return 8765;
    }
  })();

  const bridgeScript = useMemo(
    () => generateHostBridgeNodeScript(hostConfig.token, parsedPort),
    [hostConfig.token, parsedPort]
  );

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';
  const switchboardWsUrl = `${origin.replace(/^http/, 'ws')}/ws/switchboard`;

  const activeHostChannel = bridgeSnap.channels.find((c) => c.id === 'host_bridge');
  const hostOnline = activeHostChannel?.status === 'connected';

  return (
    <div className="space-y-6">
      {/* SECTION 1: UNIFIED CONSOLE BRIDGE HEADER + STARTUP GATE CONTROLS */}
      <section className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="space-y-1.5 max-w-3xl">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-blue-600 dark:text-blue-400">
                  Unified Console Bridge
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {verifiedChannels.length} of {CHANNEL_CATALOG.length} bridges live
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {gateStatus === 'probing_startup'
                    ? 'Probing startup connections'
                    : gateStatus === 'locked'
                      ? 'Workspace gated until bridge connects'
                      : gateStatus === 'unlocked_offline'
                        ? 'Offline browsing unlocked'
                        : 'Workspace unlocked via live bridge'}
                </span>
              </div>

              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
                {isLockedGate
                  ? 'Connect a Device or Host Bridge to Unlock PowerStage'
                  : 'All-in-One Hardware, Host & Wireless Console Bridge'}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Auto-detects and unifies USB (ADB, Fastboot, Serial AT, Apple usbmuxd, MTP/AOA, WebHID), Local Host (127.0.0.1:8765, On-Device WebView), and Wireless (Switchboard WSS, Hotspot TCP 9877, UDP 9880, QUIC 9881, SCTP 9899, DCCP 9898) into one command surface.
              </p>
            </div>

            {/* Top-Right Focal Header Actions (Max 2 clean controls) */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isLockedGate && onSkipOffline && (
                <button
                  type="button"
                  onClick={onSkipOffline}
                  className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Skip for Offline Browsing</span>
                </button>
              )}

              {isConnectionLocked && onTerminateConnection && (
                <button
                  type="button"
                  onClick={onTerminateConnection}
                  className="h-9 px-3.5 rounded-lg border border-rose-300 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/40 hover:bg-rose-600 hover:text-white hover:border-rose-600 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Terminate Connection</span>
                </button>
              )}

              {!isLockedGate && !isConnectionLocked && onLockWorkspace && (
                <button
                  type="button"
                  onClick={onLockWorkspace}
                  title="Return to gated Bridge Entry & Goal Picker"
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Reset Gate</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleProbeAll()}
                disabled={bridgeSnap.isProbing}
                className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${bridgeSnap.isProbing ? 'animate-spin' : ''}`} />
                <span>{bridgeSnap.isProbing ? 'Probing Bridges…' : 'Auto-Probe All'}</span>
              </button>
            </div>
          </div>

          {/* Dedicated Bridge Setup & Protocol Inspector Toolbar */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setActiveConfigDrawer((d) => (d === 'host_bridge' ? 'none' : 'host_bridge'))
                }
                className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeConfigDrawer === 'host_bridge'
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <Laptop className="w-3.5 h-3.5" />
                <span>Host Setup</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveConfigDrawer((d) =>
                    d === 'network_transports' ? 'none' : 'network_transports'
                  )
                }
                className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeConfigDrawer === 'network_transports'
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>UDP/QUIC/SCTP/DCCP</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveConfigDrawer((d) => (d === 'osi_stack' ? 'none' : 'osi_stack'))
                }
                className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeConfigDrawer === 'osi_stack'
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>OSI 7 Layers</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveConfigDrawer((d) => (d === 'history' ? 'none' : 'history'))
                }
                className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeConfigDrawer === 'history'
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span className="tabular-nums">Events ({bridgeSnap.recentHistory.length})</span>
              </button>
            </div>

            {(onAppAction || onNavigateTab) && (
              <button
                type="button"
                onClick={() => {
                  if (onAppAction) {
                    void onAppAction('central-ui');
                  } else {
                    onNavigateTab?.('master-menu');
                  }
                }}
                className="h-8 px-3 rounded-lg border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Unified Central UI (All Functions)</span>
              </button>
            )}
          </div>
        </div>

        {/* Status / Feedback Strip */}
        {connectionFeedback && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
              connectionFeedback.ok
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {connectionFeedback.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              )}
              <span className="truncate sm:whitespace-normal">{connectionFeedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setConnectionFeedback(null)}
              className="text-[11px] font-medium underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        <FirstRunDeviceOnboardingCard
          hostConfig={hostConfig}
          verifiedChannelCount={verifiedChannels.length}
          isConnectionLocked={isConnectionLocked}
          onConnectUsbAdb={() => {
            const adbCh = bridgeSnap.channels.find((c) => c.id === 'webusb_adb');
            if (adbCh) void handleConnectChannel(adbCh);
          }}
          onOpenWirelessPair={
            onNavigateTab ? () => onNavigateTab('wireless-mdns') : undefined
          }
          onOpenHostDrawer={() => setActiveConfigDrawer('host_bridge')}
        />

        {/* 3-TRACK FILTER BAR + TARGET SERIAL SELECTOR */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            role="tablist"
            aria-label="Connection tracks"
          >
            {CONNECTION_TRACK_META.map((track) => {
              const active = selectedTrack === track.id;
              const stats = trackLiveCounts[track.id];
              return (
                <button
                  key={track.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedTrack(track.id)}
                  title={track.description}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span>{track.shortLabel}</span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                    {stats.live > 0 ? `${stats.live} live / ${stats.total}` : `${stats.total}`}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active ADB Target Selector + Route Readout */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Target Device
              </span>
              <select
                value={bridgeSnap.selectedAdbSerial}
                onChange={(e) => unifiedConsoleBridge.selectAdbSerial(e.target.value)}
                aria-label="Active Hardware Target Serial"
                className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 max-w-[230px]"
              >
                <option value="">
                  {bridgeSnap.allDevices.length === 0
                    ? 'Auto (No active device)'
                    : `Auto (${bridgeSnap.allDevices.length} target${bridgeSnap.allDevices.length === 1 ? '' : 's'})`}
                </option>
                {bridgeSnap.adbTargets.map((t) => (
                  <option key={t.id} value={t.serial}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>

            <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums whitespace-nowrap">
              Route: <strong className="text-slate-900 dark:text-slate-100">{bridgeSnap.activeChannel}</strong>
            </span>
          </div>
        </div>

        {/* 14-PROTOCOL UNIFIED CONNECTION MATRIX */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {visibleChannels.map((ch) => {
            const Icon = getChannelIcon(ch.id);
            const isBusy = connectingChannelId === ch.id;
            const isConnected = ch.status === 'connected';
            const isReady = ch.status === 'ready';
            const isUnsupported = ch.status === 'unsupported';
            const isRouted =
              bridgeSnap.activeChannel === ch.id || selectedPlane === ch.targetPlane;

            return (
              <div
                key={ch.id}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                  isConnected
                    ? 'border-emerald-300/90 dark:border-emerald-800/80 bg-white dark:bg-slate-950/70'
                    : isRouted
                      ? 'border-blue-300/90 dark:border-blue-800/80 bg-white dark:bg-slate-950/70'
                      : 'border-slate-200/90 dark:border-slate-800/90 bg-slate-50/40 dark:bg-slate-950/40'
                }`}
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isConnected
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isUnsupported
                              ? 'text-slate-400 dark:text-slate-600'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      />
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {ch.label}
                      </span>
                    </div>
                    <span
                      className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                        isConnected
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : ch.status === 'connecting'
                            ? 'text-blue-600 dark:text-blue-400'
                            : isReady
                              ? 'text-blue-700 dark:text-blue-400'
                              : isUnsupported
                                ? 'text-slate-400 dark:text-slate-600'
                                : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {ch.statusText}
                    </span>
                  </div>

                  <div className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400 truncate">
                    {ch.endpointSummary}
                    {typeof ch.latencyMs === 'number' ? ` · ${ch.latencyMs}ms` : ''}
                  </div>

                  <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-snug">
                    {ch.detail}
                  </p>
                </div>

                <div className="space-y-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      aria-pressed={ch.usbDebuggingEnabled}
                      disabled={togglingKey === `${ch.id}:usb`}
                      onClick={() => void handleToggleChannelUsbDebugging(ch)}
                      title={`Toggle USB Debugging on ${ch.label}`}
                      className={`min-h-[28px] px-2 py-1 rounded-md border text-[10px] font-semibold inline-flex items-center justify-between gap-1 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 ${
                        ch.usbDebuggingEnabled
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <span className="truncate">USB Debug</span>
                      <span className="font-mono text-[10px]">
                        {togglingKey === `${ch.id}:usb`
                          ? '…'
                          : ch.usbDebuggingEnabled
                            ? 'ON'
                            : 'OFF'}
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={ch.adbAuthEnabled}
                      disabled={togglingKey === `${ch.id}:auth`}
                      onClick={() => void handleToggleChannelAdbAuth(ch)}
                      title={`Toggle ADB Auth / RSA Trust on ${ch.label}`}
                      className={`min-h-[28px] px-2 py-1 rounded-md border text-[10px] font-semibold inline-flex items-center justify-between gap-1 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 ${
                        ch.adbAuthEnabled
                          ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <span className="truncate">ADB Auth</span>
                      <span className="font-mono text-[10px]">
                        {togglingKey === `${ch.id}:auth`
                          ? '…'
                          : ch.adbAuthEnabled
                            ? 'ON'
                            : 'OFF'}
                      </span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {ch.supportsDisconnect ? (
                      <button
                        type="button"
                        onClick={() => void handleDisconnectChannel(ch)}
                        className={`flex-1 min-h-[32px] px-2.5 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                          isConnectionLocked
                            ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {isConnectionLocked ? 'Session Locked' : 'Disconnect'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isUnsupported || isBusy}
                        onClick={() => void handleConnectChannel(ch)}
                        className={`flex-1 min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                          isConnected
                            ? 'border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white'
                        }`}
                      >
                        {isBusy
                          ? 'Connecting…'
                          : ch.id === 'webusb_universal' || ch.id === 'webhid'
                            ? 'Probe'
                            : ch.id === 'hotspot_tcp'
                              ? 'Ping :9877'
                              : 'Connect'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleRouteToChannel(ch)}
                      title={`Route console prompt & inspect ${ch.label}`}
                      className={`min-h-[32px] px-2.5 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        isRouted
                          ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Route
                    </button>
                    <button
                      type="button"
                      onClick={() => unifiedLifecycleTrigger.openForChannel(ch.id)}
                      title={`1-Click Connect, Pair, Elevate, Reset & Provision starting from ${ch.label}`}
                      className="min-h-[32px] px-2.5 py-1 rounded-md border border-rose-200/90 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/30 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:hover:bg-rose-600 dark:hover:border-rose-600 text-rose-700 dark:text-rose-300 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Reset &amp; Stage</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* CONTEXTUAL INLINE CONFIGURATION PANELS (HOST / SWITCHBOARD / HOTSPOT / SERIAL / HISTORY) */}
        {activeConfigDrawer === 'host_bridge' && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Workstation Host Bridge Launcher (127.0.0.1:{parsedPort} + --lan + Hotspot :9877)
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      generateLinuxBridgeLauncherSh(hostConfig.token, parsedPort),
                      'launch-powerstage-bridge.sh',
                      'text/x-shellscript'
                    )
                  }
                  className="px-2.5 py-1.5 rounded-md bg-slate-900 dark:bg-slate-800 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Linux (.sh)</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(bridgeScript, 'powerstage-host-bridge.mjs', 'text/javascript')
                  }
                  className="px-2.5 py-1.5 rounded-md bg-blue-600 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Host Script (.mjs)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const tunnelRoom = (
                      bridgeSnap.roomSnapshot.room ||
                      roomInput ||
                      'PSLAB01'
                    )
                      .trim()
                      .toUpperCase();
                    handleCopy(
                      generateTermuxFindAndRunOneLiner(
                        hostConfig.token,
                        switchboardWsUrl,
                        tunnelRoom,
                        parsedPort
                      ),
                      'termux_cmd'
                    );
                    if (!bridgeSnap.roomSnapshot.connected) {
                      sharedSwitchboardRoom.connect({
                        room: tunnelRoom,
                        role: 'browser_console',
                        deviceName: 'PowerStage Console Bridge',
                        transports: verifiedChannels.map((c) => c.id),
                      });
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'termux_cmd' ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>Copy Termux Cmd</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(`cloudflared tunnel --url http://127.0.0.1:${parsedPort}`, 'cf_tunnel')
                  }
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'cf_tunnel' ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>Copy HTTPS Tunnel</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400">
                    Bridge URL (http:// or https://)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...hostConfig, url: 'http://127.0.0.1:8765' };
                      setHostConfig(next);
                      saveHostBridgeConfig(next);
                    }}
                    className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Reset Local
                  </button>
                </div>
                <input
                  type="text"
                  value={hostConfig.url}
                  onChange={(e) => {
                    const next = { ...hostConfig, url: e.target.value };
                    setHostConfig(next);
                    saveHostBridgeConfig(next);
                  }}
                  onBlur={() => {
                    const cleaned = normalizeHostBridgeUrl(hostConfig.url) || 'http://127.0.0.1:8765';
                    if (cleaned !== hostConfig.url) {
                      const next = { ...hostConfig, url: cleaned };
                      setHostConfig(next);
                      saveHostBridgeConfig(next);
                    }
                  }}
                  placeholder="http://127.0.0.1:8765"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Bridge Token (X-PowerStage-Token)
                </label>
                <input
                  type="text"
                  value={hostConfig.token}
                  onChange={(e) => {
                    const next = { ...hostConfig, token: e.target.value };
                    setHostConfig(next);
                    saveHostBridgeConfig(next);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => {
                    const sanitizedUrl =
                      normalizeHostBridgeUrl(hostConfig.url) || 'http://127.0.0.1:8765';
                    if (sanitizedUrl !== hostConfig.url) {
                      const nextCfg = { ...hostConfig, url: sanitizedUrl };
                      setHostConfig(nextCfg);
                      saveHostBridgeConfig(nextCfg);
                    }
                    const hostCh = bridgeSnap.channels.find((c) => c.id === 'host_bridge');
                    if (hostCh) void handleConnectChannel(hostCh);
                  }}
                  className="w-full min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Verify Host Bridge</span>
                </button>
              </div>
            </div>

            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="space-y-0.5 text-[11px]">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Mobile Preview / WSS Tunnel Pairing (Room:{' '}
                  <span className="font-mono">{bridgeSnap.roomSnapshot.room || roomInput || 'PSLAB01'}</span>)
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {bridgeSnap.roomSnapshot.connected
                    ? bridgeSnap.roomSnapshot.peers.some((p) => p.role === 'host_bridge')
                      ? 'Termux / PC Host Bridge peer detected in WSS room — tap Verify Host Bridge above.'
                      : 'Browser connected to WSS room. Tap Copy Termux Cmd above and paste into Termux to complete pairing.'
                    : 'Inside mobile preview iframes, 127.0.0.1 is often blocked by Chrome. Use Copy Termux Cmd to pair automatically over Switchboard WSS.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const targetRoom = (bridgeSnap.roomSnapshot.room || roomInput || 'PSLAB01')
                    .trim()
                    .toUpperCase();
                  sharedSwitchboardRoom.connect({
                    room: targetRoom,
                    role: 'browser_console',
                    deviceName: 'PowerStage Console Bridge',
                    transports: verifiedChannels.map((c) => c.id),
                  });
                }}
                className="px-3 py-1.5 rounded-lg border border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {bridgeSnap.roomSnapshot.connected ? 'WSS Tunnel Active' : 'Connect WSS Tunnel'}
              </button>
            </div>
          </div>
        )}

        {activeConfigDrawer === 'switchboard_wss' && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Switchboard WSS Cloud Room Relay
              </div>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Peers: {bridgeSnap.roomSnapshot.peers.length}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Room Code
                </label>
                <input
                  type="text"
                  value={roomInput}
                  onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
                  placeholder="PSLAB01"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Console Peer Role
                </label>
                <select
                  value={roomRole}
                  onChange={(e) => setRoomRole(e.target.value as SwitchboardPeerRole)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="browser_console">Browser Console</option>
                  <option value="pocket_controller">Pocket Controller</option>
                  <option value="device_agent">Device Agent</option>
                </select>
              </div>
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const ch = bridgeSnap.channels.find((c) => c.id === 'switchboard_wss');
                    if (ch) void handleConnectChannel(ch);
                  }}
                  className="flex-1 min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold whitespace-nowrap cursor-pointer"
                >
                  {bridgeSnap.roomSnapshot.connected ? 'Rejoin Room' : 'Join Room'}
                </button>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('switchboard')}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Full Field Lab
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {activeConfigDrawer === 'hotspot_tcp' && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                Hotspot Target IP
              </label>
              <input
                type="text"
                value={bridgeSnap.hotspotState.targetGatewayIp}
                onChange={(e) =>
                  hotspotControlService.updateConfig({ targetGatewayIp: e.target.value })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                TCP Port
              </label>
              <input
                type="number"
                value={bridgeSnap.hotspotState.targetGatewayPort}
                onChange={(e) =>
                  hotspotControlService.updateConfig({
                    targetGatewayPort: Number(e.target.value) || 9877,
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const ch = bridgeSnap.channels.find((c) => c.id === 'hotspot_tcp');
                  if (ch) void handleConnectChannel(ch);
                }}
                className="flex-1 min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold whitespace-nowrap cursor-pointer"
              >
                Ping :9877
              </button>
            </div>
          </div>
        )}

        {activeConfigDrawer === 'network_transports' && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0 space-y-0.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  UDP, QUIC, SCTP &amp; DCCP Transport Sockets + Android Termux Mobile Control
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400">
                  {ntState.serverStatus?.kernelCapabilities?.encapsulationMode ||
                    'Uses native UDP datagrams, RFC 9000 QUIC v1/v2, RFC 6951 SCTP/UDP, and RFC 6773 DCCP/UDP so phones & hosts communicate reliably without custom kernel modules.'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={ntState.busy}
                  onClick={() => void networkTransportClient.refreshStatus()}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${ntState.busy ? 'animate-spin' : ''}`} />
                  <span>Refresh Sockets</span>
                </button>
                {hostOnline && (
                  <button
                    type="button"
                    disabled={ntState.busy}
                    onClick={() =>
                      void networkTransportClient.setHostListeners('start').then((r) => {
                        setConnectionFeedback({ ok: r.ok, message: r.message });
                      })
                    }
                    className="px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Start Host Sockets
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="min-w-0">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-slate-600 dark:text-slate-400">
                    Target Device IP (LAN / Loopback)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => networkTransportClient.updatePrefs({ targetHost: '127.0.0.1' })}
                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Local
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        networkTransportClient.updatePrefs({ targetHost: '192.168.43.1' })
                      }
                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Hotspot
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={ntState.prefs.targetHost}
                  onChange={(e) =>
                    networkTransportClient.updatePrefs({ targetHost: e.target.value })
                  }
                  placeholder="127.0.0.1 or phone IP"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  SCTP Multi-Stream Channel
                </label>
                <select
                  value={ntState.prefs.sctpStreamId}
                  onChange={(e) =>
                    networkTransportClient.updatePrefs({
                      sctpStreamId: Number(e.target.value),
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value={0}>Stream 0 · Control &amp; Health</option>
                  <option value={1}>Stream 1 · ADB Shell Control</option>
                  <option value={2}>Stream 2 · Provisioning</option>
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  DCCP Congestion Profile (CCID)
                </label>
                <select
                  value={ntState.prefs.dccpCcid}
                  onChange={(e) =>
                    networkTransportClient.updatePrefs({
                      dccpCcid: Number(e.target.value) === 3 ? (3 as DccpCcidProfile) : 2,
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value={2}>CCID-2 (TCP-like AIMD)</option>
                  <option value={3}>CCID-3 (TFRC Smooth Rate)</option>
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  QUIC Wire Version
                </label>
                <select
                  value={ntState.prefs.quicVersion}
                  onChange={(e) =>
                    networkTransportClient.updatePrefs({
                      quicVersion: e.target.value === 'v2' ? 'v2' : 'v1',
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="v1">QUIC v1 (RFC 9000)</option>
                  <option value="v2">QUIC v2 (RFC 9369)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {NETWORK_TRANSPORT_LIST.map((spec) => {
                const srv = ntState.serverStatus?.listeners?.[spec.id];
                const hostUp = ntState.hostListenersActive[spec.id];
                const portVal = ntState.prefs.ports[spec.id];
                return (
                  <div
                    key={spec.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-2.5 min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {spec.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {spec.rfcRef} · {spec.encapsulation}
                        </div>
                      </div>
                      <span
                        className={`font-mono tabular-nums text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                          srv?.active || hostUp
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {hostUp
                          ? `Host :${ntState.hostListenerPorts[spec.id]}`
                          : srv?.active
                            ? `Server :${srv.boundPort}`
                            : 'Listener Idle'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      <label className="inline-flex items-center gap-1.5">
                        <span>Port</span>
                        <input
                          type="number"
                          value={portVal}
                          onChange={(e) =>
                            networkTransportClient.updatePrefs({
                              ports: {
                                ...ntState.prefs.ports,
                                [spec.id]: Number(e.target.value) || spec.defaultPort,
                              },
                            })
                          }
                          className="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <span>
                        RX {srv?.packetsRx ?? 0} · TX {srv?.packetsTx ?? 0}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        disabled={ntState.busy}
                        onClick={() =>
                          void networkTransportClient
                            .setServerListener(
                              spec.id as NetworkTransportProtocolId,
                              srv?.active ? 'stop' : 'start',
                              portVal
                            )
                            .then((r) => {
                              if (!r.ok && r.error) {
                                setConnectionFeedback({ ok: false, message: r.error });
                              }
                            })
                        }
                        className={`px-2.5 py-1.5 rounded-md font-semibold whitespace-nowrap cursor-pointer ${
                          srv?.active
                            ? 'border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30'
                            : 'bg-slate-900 dark:bg-slate-800 text-white'
                        }`}
                      >
                        {srv?.active ? 'Stop Server' : 'Start Server'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void runSingle('probe', spec.id)}
                        className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Probe Packet
                      </button>
                      <button
                        type="button"
                        onClick={() => void runSingle('adb devices -l', spec.id)}
                        className="px-2.5 py-1.5 rounded-md border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-950 text-blue-700 dark:text-blue-300 font-semibold whitespace-nowrap cursor-pointer"
                      >
                        ADB Control
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          unifiedLifecycleTrigger.openForChannel(
                            spec.id === 'udp'
                              ? 'udp_datagram'
                              : spec.id === 'quic'
                                ? 'quic_stream'
                                : spec.id === 'sctp'
                                  ? 'sctp_multistream'
                                  : 'dccp_datagram'
                          )
                        }
                        title={`1-Click Connect -> Pair -> Elevate -> Reset -> Provision via ${spec.label}`}
                        className="px-2.5 py-1.5 rounded-md border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 text-rose-700 dark:text-rose-300 font-semibold whitespace-nowrap cursor-pointer inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Reset &amp; Stage</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Mobile Phone Control: Android Termux Multi-Transport Bridge + Browser WebRTC SCTP
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Run the Termux launcher on any Android handset to expose UDP :9880, QUIC :9881, SCTP :9899, DCCP :9898, and Switchboard WSS control from the mobile device itself.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const roomCode = (
                        bridgeSnap.roomSnapshot.room ||
                        roomInput ||
                        'PSLAB01'
                      )
                        .trim()
                        .toUpperCase();
                      handleCopy(
                        generateTermuxTransportListenerCommand(
                          hostConfig.token,
                          switchboardWsUrl,
                          roomCode
                        ),
                        'termux_transports_cmd'
                      );
                    }}
                    className="px-2.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    {copiedKey === 'termux_transports_cmd' ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>Copy Termux --transports Cmd</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void networkTransportClient.probeBrowserWebRtcSctpLoopback()}
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Test WebRTC SCTP
                  </button>
                  <button
                    type="button"
                    onClick={() => networkTransportClient.probeBrowserWebTransportCapability()}
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Check WebTransport
                  </button>
                </div>
              </div>

              {ntState.lastWebRtcProbe && (
                <div className="text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  WebRTC DTLS/SCTP: {ntState.lastWebRtcProbe.ok ? 'VERIFIED' : 'FAILED'} ·{' '}
                  {ntState.lastWebRtcProbe.negotiatedProtocol} ·{' '}
                  {ntState.lastWebRtcProbe.rttMs}ms · MaxMsg{' '}
                  {ntState.lastWebRtcProbe.maxMessageSize}B ·{' '}
                  {ntState.lastWebRtcProbe.echoedPayload || ntState.lastWebRtcProbe.error}
                </div>
              )}

              {ntState.lastWebTransportProbe && (
                <div className="text-[11px] text-slate-600 dark:text-slate-400">
                  WebTransport (HTTP/3 QUIC):{' '}
                  {ntState.lastWebTransportProbe.supported ? 'Browser API Present' : 'Unavailable'}{' '}
                  — {ntState.lastWebTransportProbe.note}
                </div>
              )}

              {ntState.lastDispatch && (
                <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-700 dark:text-slate-300 space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Last Exchange: {ntState.lastDispatch.protocol.toUpperCase()} -&gt;{' '}
                    {ntState.lastDispatch.targetHost}:{ntState.lastDispatch.targetPort} ·{' '}
                    {ntState.lastDispatch.bytesSent}B TX / {ntState.lastDispatch.bytesReceived}B RX ·{' '}
                    Checksum {ntState.lastDispatch.checksumVerified ? 'OK' : 'UNVERIFIED'} (
                    {ntState.lastDispatch.durationMs}ms)
                  </div>
                  {ntState.lastDispatch.handshakeSteps.length > 0 && (
                    <div className="text-slate-500 dark:text-slate-400 break-words">
                      {ntState.lastDispatch.handshakeSteps.join(' -> ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {activeConfigDrawer === 'osi_stack' && <OsiStackInspectorDrawer />}

        {activeConfigDrawer === 'webserial_at' && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label className="text-slate-600 dark:text-slate-400">Baud Rate</label>
                <select
                  value={serialBaud}
                  onChange={(e) => setSerialBaud(Number(e.target.value) as SerialBaudRate)}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                >
                  {BAUD_RATES.map((b) => (
                    <option key={b} value={b}>
                      {b} bps
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const ch = bridgeSnap.channels.find((c) => c.id === 'webserial_at');
                    if (ch) void handleConnectChannel(ch);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold whitespace-nowrap cursor-pointer"
                >
                  Open COM Port
                </button>
                <button
                  type="button"
                  onClick={() => void runSingle('ATI ; AT+CGMI ; AT+CGMM', 'serial')}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap cursor-pointer"
                >
                  Send AT Probe
                </button>
              </div>
            </div>
            {bridgeSnap.serialRxPreview.length > 0 && (
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-mono text-[11px] text-slate-700 dark:text-slate-300 max-h-24 overflow-y-auto">
                {bridgeSnap.serialRxPreview.map((line, i) => (
                  <div key={`${i}_${line.slice(0, 8)}`}>{line}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeConfigDrawer === 'history' && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2 text-xs">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Recent Bridge Connection Events
            </div>
            {bridgeSnap.recentHistory.length === 0 ? (
              <div className="text-slate-500 dark:text-slate-400">
                No connection events logged yet in this browser session.
              </div>
            ) : (
              <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                {bridgeSnap.recentHistory.slice(0, 8).map((ev) => (
                  <div key={ev.id} className="py-1.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {ev.plane.toUpperCase()} · {ev.outcome}
                      </span>{' '}
                      <span className="text-slate-600 dark:text-slate-400">{ev.message}</span>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                      {new Date(ev.timestampIso).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* SECTION 2: INTENDED GOAL SELECTOR (SHOWN WHEN CONNECTION VERIFIED OR IN BRIDGE WORKSPACE) */}
      {(verifiedChannels.length > 0 || !isLockedGate) && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                {isLockedGate
                  ? 'Connection Verified — Choose Your Intended Goal'
                  : 'Switch Intended Workflow Goal'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                {verifiedChannels.length > 0
                  ? `Ready over ${verifiedChannels.map((c) => c.label).join(', ')}. Select what you want to do next to unlock and route your workspace.`
                  : 'Offline mode active. Pick a workflow below or pair a live bridge above.'}
              </p>
            </div>
            {verifiedChannels.length > 0 && (
              <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
                {verifiedChannels.length} Verified Link{verifiedChannels.length === 1 ? '' : 's'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {INTENDED_GOALS.map((goal) => {
              const Icon = getGoalIcon(goal.id);
              const isCurrent = selectedGoal === goal.id;
              return (
                <button
                  key={goal.id}
                  type="button"
                  onClick={() => handlePickGoal(goal.id)}
                  className={`p-4 rounded-xl border text-left flex flex-col justify-between gap-3 cursor-pointer transition-colors ${
                    isCurrent
                      ? 'border-blue-600 dark:border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-blue-500 dark:hover:border-blue-500 hover:bg-white dark:hover:bg-slate-900'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span>{goal.label}</span>
                      </span>
                      <ArrowRight className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {goal.description}
                    </p>
                  </div>
                  <div className="text-[11px] font-medium text-blue-700 dark:text-blue-400">
                    {isLockedGate ? 'Unlock & Launch Workflow' : 'Open Workflow'}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* SECTION 3: UNIFIED MULTI-PROTOCOL COMMAND CONSOLE */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {PLANE_TABS.map((opt) => {
              const active = selectedPlane === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSelectedPlane(opt.id);
                    inputRef.current?.focus();
                  }}
                  title={opt.hint}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setBatchMode((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              batchMode
                ? 'bg-slate-900 dark:bg-slate-100 border-slate-900 dark:border-slate-100 text-white dark:text-slate-900'
                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {batchMode ? 'Single Prompt' : 'Multi-Line Batch'}
          </button>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-400">
          {PLANE_TABS.find((p) => p.id === selectedPlane)?.hint} · Prefixes:{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">bridge:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">adb:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">host:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">hotspot:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">udp:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">quic:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">sctp:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">dccp:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">room:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">fastboot:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">serial:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">ios:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">universal:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">hid:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">umcf:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">intercept:</code>,{' '}
          <code className="font-mono text-slate-900 dark:text-slate-200">mutate:</code>
        </p>

        {!batchMode ? (
          <form onSubmit={handleSubmitSingle} className="flex items-center gap-2">
            <div className="relative flex-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-blue-600 dark:text-blue-400 uppercase">
                {selectedPlane}&gt;
              </span>
              <input
                ref={inputRef}
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="Type any command (e.g. bridge:probe, adb: getprop ro.serialno, host: adb devices -l, AT+DEVCONINFO)..."
                className="w-full pl-28 pr-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 font-mono text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>
            <button
              type="submit"
              disabled={isRunning || !commandInput.trim()}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Play className="w-4 h-4" />
              <span>{isRunning ? 'Running…' : 'Execute'}</span>
            </button>
          </form>
        ) : (
          <div className="space-y-2">
            <textarea
              rows={5}
              value={batchScript}
              onChange={(e) => setBatchScript(e.target.value)}
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Lines starting with <code className="font-mono">#</code> are ignored.
              </span>
              <button
                type="button"
                disabled={isRunning || !batchScript.trim()}
                onClick={() => void handleRunBatch()}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isRunning ? 'Running Batch…' : 'Run Batch Script'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Quick Dispatch Row */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 mr-1">
            Quick Dispatch:
          </span>
          {QUICK_COMMANDS.map((q) => (
            <button
              key={q.label}
              type="button"
              disabled={isRunning}
              onClick={() => void runSingle(q.cmd, q.plane)}
              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-blue-500 dark:hover:border-blue-500 hover:bg-white dark:hover:bg-slate-900 text-slate-700 dark:text-slate-300 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {q.label}
            </button>
          ))}
        </div>
      </section>

      {/* SECTION 4: MACROS, SAFE SCRIPTS & EXECUTION STREAM */}
      {!isLockedGate && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <section className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Chained Multi-Plane Workflows</span>
              </h2>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                1-click sequential execution
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {DUAL_PLANE_MACROS.map((macro) => (
                <button
                  key={macro.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => void handleRunMacro(macro)}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:bg-white dark:hover:bg-slate-900 hover:border-blue-500 text-left transition-colors cursor-pointer disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-xs text-slate-900 dark:text-slate-100 truncate">
                      {macro.name}
                    </span>
                    <Zap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                    {macro.description}
                  </p>
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Allowlisted Safe Bridge Scripts</span>
              </h2>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {hostOnline ? 'Ready' : 'Bridge Offline'}
              </span>
            </div>
            <div className="space-y-1.5">
              {SAFE_QUICK_SCRIPTS.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => void handleRunSafeScript(sc.id, sc.label, sc.role)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:bg-white dark:hover:bg-slate-900 hover:border-blue-500 text-left flex items-center justify-between gap-2 text-xs cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {sc.label}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 uppercase shrink-0">
                    {sc.role}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* CUSTOM SCRIPT STUDIO — CREATE & RUN SCRIPTS FROM SCRATCH */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Code2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Custom Script Studio ({customScripts.length} Saved)</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Build your own multi-plane scripts from scratch, record phone taps live, or arm Plug-and-Fire auto rules.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleMacroRecorder}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                isRecordingMacro
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
              }`}
            >
              {isRecordingMacro ? (
                <>
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop &amp; Build Script ({recordedSteps.length})</span>
                </>
              ) : (
                <>
                  <Circle className="w-3.5 h-3.5 text-rose-600" />
                  <span>Tap-to-Record Macro</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setIsRuleFormOpen((v) => !v)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>Plug-and-Fire Rules ({plugAndFireRules.filter((r) => r.enabled).length} Armed)</span>
            </button>
            <button
              type="button"
              onClick={() => setIsAdminTrustOpen((v) => !v)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Admin Trust &amp; Permissions</span>
            </button>
            <button
              type="button"
              onClick={
                isScriptBuilderOpen
                  ? () => setIsScriptBuilderOpen(false)
                  : handleOpenNewCustomScript
              }
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isScriptBuilderOpen ? 'Close Editor' : 'New Script From Scratch'}</span>
            </button>
          </div>
        </div>

        {/* LIVE TAP-TO-RECORD DEVICE GESTURE BAR */}
        {isRecordingMacro && (
          <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/20 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-rose-900 dark:text-rose-200">
                Recording Mode Active · Every command or gesture below executes &amp; appends ({recordedSteps.length} steps)
              </div>
              <button
                type="button"
                onClick={handleToggleMacroRecorder}
                className="px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                Finish &amp; Build Script
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {RECORDABLE_DEVICE_GESTURES.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  disabled={isRunning}
                  title={g.hint}
                  onClick={() => void runSingle(g.command, 'adb', g.label)}
                  className="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 hover:border-blue-500 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer disabled:opacity-50"
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* PLUG-AND-FIRE AUTO RULES MANAGER */}
        {(isRuleFormOpen || plugAndFireRules.length > 0) && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Plug-and-Fire Auto Rules (Immediate Execution on Attach)
                </h3>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Fires armed Custom Scripts immediately when matching USB, Wi-Fi, or Host phones connect—and embeds into exported Phoenix Swarm daemons.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsRuleFormOpen((v) => !v)}
                className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                {isRuleFormOpen ? 'Hide Builder' : '+ New Auto Rule'}
              </button>
            </div>

            {ruleStatusNotice && (
              <div className="px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/30 text-xs text-blue-900 dark:text-blue-200">
                {ruleStatusNotice}
              </div>
            )}

            {isRuleFormOpen && (
              <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5 pt-1">
                <input
                  type="text"
                  value={ruleNameInput}
                  onChange={(e) => setRuleNameInput(e.target.value)}
                  placeholder="Rule name (optional)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
                <select
                  value={ruleScriptId || customScripts[0]?.id || ''}
                  onChange={(e) => setRuleScriptId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                >
                  {customScripts.length === 0 ? (
                    <option value="">Save a Custom Script first</option>
                  ) : (
                    customScripts.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.name}
                      </option>
                    ))
                  )}
                </select>
                <select
                  value={ruleVendor}
                  onChange={(e) => setRuleVendor(e.target.value as PlugAndFireVendorFilter)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="any">Any Brand / Model</option>
                  <option value="samsung">Samsung Only</option>
                  <option value="google">Google Pixel Only</option>
                  <option value="motorola">Motorola Only</option>
                  <option value="xiaomi">Xiaomi Only</option>
                </select>
                <div className="flex items-center gap-2">
                  <select
                    value={ruleTransport}
                    onChange={(e) => setRuleTransport(e.target.value as PlugAndFireTransportFilter)}
                    className="flex-1 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="any">Any Line</option>
                    <option value="usb">USB Only</option>
                    <option value="wifi">Wi-Fi Only</option>
                    <option value="host">Host Only</option>
                  </select>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleSetupOnly}
                      onChange={(e) => setRuleSetupOnly(e.target.checked)}
                    />
                    <span>OOBE Only</span>
                  </label>
                </div>
                <button
                  type="button"
                  onClick={handleCreatePlugAndFireRule}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Arm Auto Rule
                </button>
              </div>
            )}

            {plugAndFireRules.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {plugAndFireRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {rule.name}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {rule.matchVendor} · {rule.matchTransport}
                        {rule.matchSetupWizardOnly ? ' · OOBE' : ''} · {rule.runCount} runs
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTogglePlugAndFireRule(rule)}
                        className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                          rule.enabled
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {rule.enabled ? 'Armed' : 'Paused'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePlugAndFireRule(rule.id)}
                        aria-label={`Remove rule ${rule.name}`}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* OFFICIAL IT ADMIN TRUST & OS PERMISSION PROVISIONER */}
        {isAdminTrustOpen && (
          <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Authorized OS Permission &amp; Device Owner Provisioner (dpm · pm grant · appops · udev)</span>
                </h3>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  Eliminate manual permission popups using official Android Enterprise Device Owner &amp; authorized ADB grant APIs—zero OS circumvention or exploits.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleLoadAdminTrustScripts}
                  className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  Import 4 Elevated Presets
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTrustSetOwner(true);
                    setTrustExemptDoze(true);
                    setTrustBindA11y(true);
                    setTrustSelectedPermIds([...ELEVATED_ALL_PERMISSION_IDS]);
                  }}
                  className="px-2.5 py-1 rounded-md border border-emerald-600/40 bg-emerald-600 text-[11px] font-semibold text-white cursor-pointer"
                >
                  Select All Elevated ({ELEVATED_ALL_PERMISSION_IDS.length})
                </button>
                <button
                  type="button"
                  onClick={handleDownloadUdevScript}
                  className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-800 dark:text-slate-100 cursor-pointer inline-flex items-center gap-1"
                >
                  <Download className="w-3 h-3" />
                  <span>Linux udev (.sh)</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadWindowsAdminScript}
                  className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-800 dark:text-slate-100 cursor-pointer inline-flex items-center gap-1"
                >
                  <Download className="w-3 h-3" />
                  <span>Windows UAC Admin (.ps1)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Android Package
                </label>
                <input
                  type="text"
                  value={trustPkg}
                  onChange={(e) => setTrustPkg(e.target.value)}
                  placeholder="com.powerstage.staging"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Device Admin Receiver Component
                </label>
                <input
                  type="text"
                  value={trustAdminComp}
                  onChange={(e) => setTrustAdminComp(e.target.value)}
                  placeholder="com.powerstage.staging/.PowerStageAdminReceiver"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-800 dark:text-slate-200">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trustSetOwner}
                  onChange={(e) => setTrustSetOwner(e.target.checked)}
                />
                <span>Enroll as Device Owner (dpm set-device-owner)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trustExemptDoze}
                  onChange={(e) => setTrustExemptDoze(e.target.checked)}
                />
                <span>Doze / Battery Whitelist (deviceidle)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trustBindA11y}
                  onChange={(e) => setTrustBindA11y(e.target.checked)}
                />
                <span>Auto-Bind Accessibility Service</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {ENTERPRISE_GRANTABLE_PERMISSIONS.map((perm) => {
                const active = trustSelectedPermIds.includes(perm.id);
                return (
                  <button
                    key={perm.id}
                    type="button"
                    title={perm.description}
                    onClick={() =>
                      setTrustSelectedPermIds((prev) =>
                        prev.includes(perm.id)
                          ? prev.filter((id) => id !== perm.id)
                          : [...prev, perm.id]
                      )
                    }
                    className={`px-2.5 py-1 rounded-md border text-[11px] font-mono cursor-pointer transition-colors ${
                      active
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {perm.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-600 dark:text-slate-400">
                Note: `dpm set-device-owner` requires an unprovisioned device with no existing user accounts; `pm grant` works over authorized ADB.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveCustomTrustScript}
                  className="min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save as Custom Script</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void handleRunAuthorizedTrustNow()}
                  className="min-h-[32px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Run Authorized Grants Now</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {scriptNotice && (
          <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200">
            {scriptNotice}
          </div>
        )}

        {isScriptBuilderOpen && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Script Name
                </label>
                <input
                  type="text"
                  value={scriptName}
                  onChange={(e) => setScriptName(e.target.value)}
                  placeholder="e.g. Pixel OOBE + Identity Audit"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Target Runtime / Plane
                </label>
                <select
                  value={scriptTarget}
                  onChange={(e) => setScriptTarget(e.target.value as CustomScriptTarget)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                >
                  {CUSTOM_SCRIPT_TARGETS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Description (Optional)
                </label>
                <input
                  type="text"
                  value={scriptDescription}
                  onChange={(e) => setScriptDescription(e.target.value)}
                  placeholder="What this script automates..."
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 mr-1">
                  Insert Building Block:
                </span>
                {CUSTOM_SCRIPT_SNIPPETS.map((blk) => (
                  <button
                    key={blk.id}
                    type="button"
                    onClick={() =>
                      setScriptBody((prev) =>
                        prev.trim() ? `${prev.replace(/\s+$/, '')}\n${blk.line}` : blk.line
                      )
                    }
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 text-[11px] font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap cursor-pointer transition-colors"
                  >
                    + {blk.label}
                  </button>
                ))}
              </div>
              <textarea
                rows={7}
                value={scriptBody}
                onChange={(e) => setScriptBody(e.target.value)}
                placeholder={
                  CUSTOM_SCRIPT_TARGETS.find((t) => t.id === scriptTarget)?.placeholder ||
                  'Write commands line by line...'
                }
                className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {
                  extractRunnableCustomScriptLines({
                    target: scriptTarget,
                    body: scriptBody,
                  }).length
                }{' '}
                runnable lines
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleRunCustomScript({
                      id: editingScriptId || 'draft',
                      name: scriptName || 'Draft Script',
                      target: scriptTarget,
                      description: scriptDescription,
                      body: scriptBody,
                      createdAtIso: '',
                      updatedAtIso: '',
                    })
                  }
                  disabled={isRunning || !scriptBody.trim()}
                  className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Test Run Draft</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveCustomScript}
                  className="min-h-[34px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{editingScriptId ? 'Update Script' : 'Save Script'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {customScripts.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {customScripts.map((sc) => {
              const targetMeta = CUSTOM_SCRIPT_TARGETS.find((t) => t.id === sc.target);
              const lineCount = extractRunnableCustomScriptLines(sc).length;
              return (
                <div
                  key={sc.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                        {sc.name}
                      </h3>
                      <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {lineCount}L · .{targetMeta?.extension || 'txt'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                      {sc.description || targetMeta?.label}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => void handleRunCustomScript(sc)}
                      className="min-h-[30px] px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>Run</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEditCustomScript(sc)}
                      className="min-h-[30px] px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadCustomScript(sc)}
                      className="min-h-[30px] px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Export</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomScript(sc.id)}
                      aria-label={`Delete ${sc.name}`}
                      className="min-h-[30px] px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:text-rose-600 text-slate-500 text-[11px] inline-flex items-center cursor-pointer ml-auto"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          !isScriptBuilderOpen && (
            <div className="px-4 py-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-400">
              No custom scripts saved yet. Tap <span className="font-semibold text-slate-900 dark:text-slate-100">New Script From Scratch</span> above or import the 3 pre-built Frontier scripts below.
            </div>
          )
        )}
      </section>

      <FrontierAcousticSwarmLab
        roomInput={roomInput}
        activeRoom={bridgeSnap.roomSnapshot.room || roomInput}
        roomRole={roomRole}
        verifiedChannelIds={verifiedChannels.map((c) => c.id)}
        hostToken={hostConfig.token}
        switchboardWsUrl={switchboardWsUrl}
        customScripts={customScripts}
        plugAndFireRules={plugAndFireRules}
        copiedKey={copiedKey}
        onCopy={handleCopy}
        onUpdateRoomInput={setRoomInput}
        onLoadFrontierScripts={handleLoadFrontierScripts}
        onSetScriptNotice={setScriptNotice}
        onLogTelemetry={onLogTelemetry}
      />

      {/* SINGLE STREAM CENTRAL BRAIN */}
      <SingleStreamBrainPanel />

      {/* UNIFIED EXECUTION STREAM */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              Unified Execution Stream (
              {streamViewMode === 'all_system'
                ? `${filteredSystemEvents.length}/${systemEvents.length}`
                : `${filteredResults.length}/${results.length}`}
              )
            </h2>
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              · {interceptedDevices.filter((d) => d.status !== 'detached').length} UMCF intercepted
            </span>
            <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setStreamViewMode('all_system')}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                  streamViewMode === 'all_system'
                    ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Unified Stream ({systemEvents.length})
              </button>
              <button
                type="button"
                onClick={() => setStreamViewMode('console_ops')}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                  streamViewMode === 'console_ops'
                    ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Console Ops ({results.length})
              </button>
            </div>
            <select
              value={streamFilter}
              onChange={(e) => setStreamFilter(e.target.value as UnifiedStreamPlane | 'all')}
              aria-label="Filter stream by plane"
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200"
            >
              <option value="all">All Planes</option>
              <option value="adb">ADB</option>
              <option value="host">Host PC</option>
              <option value="hotspot">Hotspot TCP</option>
              <option value="udp">UDP (:9880)</option>
              <option value="quic">QUIC (:9881)</option>
              <option value="sctp">SCTP (:9899)</option>
              <option value="dccp">DCCP (:9898)</option>
              <option value="osi">OSI 7 Layers (L1–L7)</option>
              <option value="switchboard">Switchboard</option>
              <option value="fastboot">Fastboot</option>
              <option value="ios">Apple iOS</option>
              <option value="serial">Serial COM</option>
              <option value="universal">Universal USB</option>
              <option value="hid">WebHID</option>
              <option value="foreman">Foreman / Brain</option>
              <option value="firebase">Firebase</option>
              <option value="runtime">Runtime</option>
              <option value="app">Bridge / App</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'ok' | 'error')}
              aria-label="Filter stream by outcome"
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200"
            >
              <option value="all">All Outcomes</option>
              <option value="ok">Succeeded Only</option>
              <option value="error">Errors Only</option>
            </select>
          </div>

          {(results.length > 0 || systemEvents.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              {results.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleSealAudit()}
                  className="px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Seal SHA-256 Receipt</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  handleCopy(
                    JSON.stringify(
                      streamViewMode === 'all_system' ? filteredSystemEvents : filteredResults,
                      null,
                      2
                    ),
                    'stream_json'
                  )
                }
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                {copiedKey === 'stream_json' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>Copy JSON</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadBlob(
                    JSON.stringify(
                      streamViewMode === 'all_system' ? filteredSystemEvents : filteredResults,
                      null,
                      2
                    ),
                    `powerstage-bridge-${Date.now()}.json`,
                    'application/json'
                  )
                }
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (streamViewMode === 'all_system') {
                    unifiedSystemStream.clear();
                  } else {
                    setResults([]);
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>
          )}
        </div>

        {sealStatus && (
          <div className="px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 font-mono text-xs text-emerald-900 dark:text-emerald-200">
            {sealStatus}
          </div>
        )}

        <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] max-h-[340px] overflow-y-auto space-y-3 text-slate-800 dark:text-slate-200">
          {streamViewMode === 'all_system' ? (
            filteredSystemEvents.length === 0 ? (
              <div className="py-6 text-center text-slate-500 dark:text-slate-400">
                Unified system stream ready. Run{' '}
                <button
                  type="button"
                  onClick={() => void runSingle('bridge:probe', 'bridge')}
                  className="font-semibold text-blue-600 dark:text-blue-400 underline cursor-pointer"
                >
                  bridge:probe
                </button>{' '}
                or{' '}
                <button
                  type="button"
                  onClick={() => void runSingle('umcf:status', 'bridge')}
                  className="font-semibold text-blue-600 dark:text-blue-400 underline cursor-pointer"
                >
                  umcf:status
                </button>{' '}
                to inspect attached endpoints.
              </div>
            ) : (
              filteredSystemEvents.slice(0, 80).map((ev) => (
                <div
                  key={ev.id}
                  className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-blue-700 dark:text-blue-400 uppercase">
                        L{ev.osiLayer} · {ev.plane}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">|</span>
                      <span
                        className={
                          ev.ok
                            ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                            : 'font-semibold text-amber-700 dark:text-amber-400'
                        }
                      >
                        {ev.sourceTool}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">|</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {ev.action}
                      </span>
                    </div>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {typeof ev.durationMs === 'number' ? `${ev.durationMs}ms · ` : ''}
                      {new Date(ev.timestampIso).toLocaleTimeString()}
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950 p-2 rounded-md border border-slate-100 dark:border-slate-800">
                    {ev.output}
                  </pre>
                </div>
              ))
            )
          ) : filteredResults.length === 0 ? (
            <div className="py-6 text-center text-slate-500 dark:text-slate-400">
              Bridge console ready. Run{' '}
              <button
                type="button"
                onClick={() => void runSingle('bridge:probe', 'bridge')}
                className="font-semibold text-blue-600 dark:text-blue-400 underline cursor-pointer"
              >
                bridge:probe
              </button>{' '}
              or connect a transport card above to inspect hardware.
            </div>
          ) : (
            filteredResults.map((r) => (
              <div
                key={r.id}
                className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-blue-700 dark:text-blue-400 uppercase">
                      {r.plane}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <span
                      className={
                        r.ok
                          ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                          : 'font-semibold text-amber-700 dark:text-amber-400'
                      }
                    >
                      {r.modeTag}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      $ {r.command}
                    </span>
                  </div>
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {r.durationMs}ms · {new Date(r.timestampIso).toLocaleTimeString()}
                  </span>
                </div>
                <pre className="whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950 p-2 rounded-md border border-slate-100 dark:border-slate-800">
                  {r.output}
                </pre>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
