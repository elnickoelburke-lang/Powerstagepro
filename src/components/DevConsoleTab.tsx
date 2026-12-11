/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  KeyRound,
  Play,
  Radio,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  Terminal,
  Trash2,
  Usb,
  Wifi,
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  hotspotControlService,
  type HotspotApiMode,
  type HotspotControlState,
} from '../utils/hotspotControlService';
import {
  sharedHostWsClient,
  type HostWsSnapshot,
  loadSavedBridgeAesKey,
} from '../utils/hostWebSocketClient';
import {
  loadHostBridgeConfig,
  generateHostBridgeNodeScript,
  generateTermuxSelfLoopbackCommand,
} from '../utils/dualPlaneCommandBus';
import {
  executeLiveAdbShell,
  probeSameDeviceExecutionPathway,
  refreshConnectedTargets,
  setTargetSerial,
  type SameDeviceExecutionProbe,
} from '../utils/hardwareAdbBridge';
import { sharedSwitchboardRoom } from '../utils/switchboardRoomClient';
import { generateAes256KeyHex } from '../utils/aes256GcmEnvelope';
import {
  computeApkSha256Checksums,
  generateCompanionProjectBundleScript,
  generatePowerStageAgentBundle,
  loadSavedCompanionApkSha256,
  saveCompanionApkSha256,
} from '../data/powerstageAgentCode';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { WorkbenchIllustrationCard } from './WorkbenchIllustrationCard';

interface DevConsoleTabProps {
  selectedProfile: OEMProfile;
  onOpenApiStudio?: () => void;
  onOpenCommandConsole?: () => void;
  onOpenNonAdbDebugEnabler?: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

const HOTSPOT_GATEWAY_PRESETS = [
  { label: 'Android Hotspot', ip: '192.168.43.1' },
  { label: 'Windows Mobile Hotspot', ip: '192.168.137.1' },
  { label: 'iPhone Personal Hotspot', ip: '172.20.10.1' },
  { label: 'Loopback Test', ip: '127.0.0.1' },
];

const PROVISION_TRIGGERS = [
  { id: 'flag_setup_complete', label: 'Flag Setup Complete' },
  { id: 'enable_usb_debugging', label: 'Enable USB Debugging (adb_enabled=1)' },
  { id: 'testdpc_do', label: 'Set TestDPC Device Owner' },
  { id: 'enable_wireless_adb_5555', label: 'Enable Wireless ADB :5555' },
  { id: 'launch_home', label: 'Launch Android Home' },
];

export const DevConsoleTab: React.FC<DevConsoleTabProps> = ({
  selectedProfile,
  onOpenApiStudio,
  onOpenCommandConsole,
  onOpenNonAdbDebugEnabler,
  onLogTelemetry,
}) => {
  const [hsState, setHsState] = useState<HotspotControlState>(() =>
    hotspotControlService.getState()
  );
  const [wsSnap, setWsSnap] = useState<HostWsSnapshot>(() => sharedHostWsClient.getSnapshot());

  // TCP client state
  const [cmdType, setCmdType] = useState<'ping' | 'adb_shell' | 'provision_trigger'>('adb_shell');
  const [shellInput, setShellInput] = useState<string>(
    'echo "MODEL=$(getprop ro.product.model) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned)"'
  );
  const [triggerInput, setTriggerInput] = useState<string>('flag_setup_complete');
  const [isDispatching, setIsDispatching] = useState<boolean>(false);

  // Dev Server health & AES key state
  const [apiHealthJson, setApiHealthJson] = useState<string | null>(null);
  const [isProbingApi, setIsProbingApi] = useState<boolean>(false);
  const [aesKeyHex, setAesKeyHex] = useState<string>(() => loadSavedBridgeAesKey());
  const [kotlinFileIdx, setKotlinFileIdx] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Same-Device Protocol (powerstage-rpc/1.0) state
  const [selfPathMode, setSelfPathMode] = useState<'webview' | 'termux_adb' | 'desktop_loopback'>('termux_adb');
  const [selfProbe, setSelfProbe] = useState<SameDeviceExecutionProbe | null>(null);
  const [isProbingSelf, setIsProbingSelf] = useState<boolean>(false);
  const [selfTestResult, setSelfTestResult] = useState<{ ok: boolean; transport: string; output: string; latencyMs?: number } | null>(null);
  const [isRunningSelfTest, setIsRunningSelfTest] = useState<boolean>(false);
  const [termuxAdbPort, setTermuxAdbPort] = useState<string>('5555');
  const [termuxPairPort, setTermuxPairPort] = useState<string>('');
  const [termuxPairCode, setTermuxPairCode] = useState<string>('');

  // Guided Wireless Debugging Auto-Pair state
  const [guidePairHostPort, setGuidePairHostPort] = useState<string>('127.0.0.1:');
  const [guidePairCode, setGuidePairCode] = useState<string>('');
  const [guideConnectAddr, setGuideConnectAddr] = useState<string>('127.0.0.1:5555');
  const [isPairingWireless, setIsPairingWireless] = useState<boolean>(false);
  const [wirelessPairStatus, setWirelessPairStatus] = useState<{ ok: boolean; msg: string } | null>(null);

  // Companion APK SHA-256 checksum & project bundle state
  const [savedApkChecksum, setSavedApkChecksum] = useState<string>(() => loadSavedCompanionApkSha256());
  const [computedApkInfo, setComputedApkInfo] = useState<{
    filename: string;
    base64Url: string;
    hex: string;
    sizeMb: string;
  } | null>(null);

  useEffect(() => {
    const unsubHs = hotspotControlService.subscribe(setHsState);
    const unsubWs = sharedHostWsClient.subscribe(setWsSnap);
    void probeSameDeviceExecutionPathway(false).then(setSelfProbe);
    return () => {
      unsubHs();
      unsubWs();
    };
  }, []);

  useEffect(() => {
    if (wsSnap.connected && wsSnap.authenticated) {
      void hotspotControlService.refreshBridgeHotspotStatus();
    }
  }, [wsSnap.connected, wsSnap.authenticated]);

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';
  const switchboardWsUrl = `${origin.replace(/^http/, 'ws')}/ws/switchboard`;
  const activeRoom = sharedSwitchboardRoom.getSnapshot().room;

  const agentFiles = useMemo(
    () =>
      generatePowerStageAgentBundle({
        roomCode: activeRoom,
        switchboardWsUrl,
        targetWizardPackage: selectedProfile.setupPackage,
      }),
    [activeRoom, switchboardWsUrl, selectedProfile.setupPackage]
  );

  const activeKotlinFile = agentFiles[kotlinFileIdx] || agentFiles[0];
  const hostCfg = loadHostBridgeConfig();

  const handleToggleHotspotMode = async () => {
    const next = !hsState.enabled;
    const updated = await hotspotControlService.setControlHotspotEnabled(next);
    onLogTelemetry?.(
      'action',
      `Control Hotspot mode ${next ? 'ENABLED' : 'DISABLED'} (TCP :${updated.port}) — ${updated.lastActionResult || ''}`
    );
  };

  const handleDispatchTcp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isDispatching) return;
    setIsDispatching(true);
    try {
      const res = await hotspotControlService.sendTcpCommand({
        hostIp: hsState.targetGatewayIp,
        port: hsState.targetGatewayPort,
        type: cmdType,
        command: shellInput,
        trigger: triggerInput,
        useAes: hsState.requireAes256,
      });
      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `Hotspot TCP (${hsState.targetGatewayIp}:${hsState.targetGatewayPort}) ${cmdType}: ${res.output.slice(0, 120)}`,
        cmdType === 'adb_shell' ? shellInput : triggerInput
      );
    } finally {
      setIsDispatching(false);
    }
  };

  const handleProbeDevApi = async () => {
    setIsProbingApi(true);
    try {
      const res = await fetch('/api/v1/health', { cache: 'no-store' });
      const text = await res.text();
      setApiHealthJson(text);
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Dev API /api/v1/health -> HTTP ${res.status}`);
    } catch (err: any) {
      setApiHealthJson(err?.message || 'Failed to reach /api/v1/health');
    } finally {
      setIsProbingApi(false);
    }
  };

  const handleCopy = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleProbeSelfPathway = async () => {
    setIsProbingSelf(true);
    try {
      const res = await probeSameDeviceExecutionPathway(true);
      setSelfProbe(res);
      onLogTelemetry?.(
        res.isSameDeviceCapable ? 'success' : 'info',
        `Same-device pathway (${res.protocol}): active=${res.activeChannel}`
      );
    } finally {
      setIsProbingSelf(false);
    }
  };

  const handleConnectLoopback = async () => {
    setIsProbingSelf(true);
    try {
      await sharedHostWsClient.connect(hostCfg.url, hostCfg.token, 3500);
      const res = await probeSameDeviceExecutionPathway(true);
      setSelfProbe(res);
      onLogTelemetry?.(
        res.loopbackBridge.online ? 'success' : 'warn',
        res.loopbackBridge.online
          ? `Loopback bridge connected on ${res.loopbackBridge.url} (${res.loopbackBridge.hostname || 'localhost'})`
          : res.loopbackBridge.error || 'Loopback bridge offline at 127.0.0.1:8765'
      );
    } finally {
      setIsProbingSelf(false);
    }
  };

  const handleRunSelfHostTest = async () => {
    setIsRunningSelfTest(true);
    try {
      const cmd = 'echo "SELF_HOST_OK model=$(getprop ro.product.model 2>/dev/null || uname -n) sdk=$(getprop ro.build.version.sdk 2>/dev/null || uname -r)"';
      const res = await executeLiveAdbShell(cmd);
      setSelfTestResult({
        ok: res.ok,
        transport: res.transport,
        output: res.ok ? (res.stdout || 'Executed cleanly') : (res.error || res.stderr || 'Hardware required'),
        latencyMs: res.latencyMs,
      });
      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `Self-host probe [${res.transport}]: ${res.ok ? res.stdout.trim() : res.error || 'offline'}`,
        cmd
      );
    } finally {
      setIsRunningSelfTest(false);
    }
  };

  const termuxSelfCmd = generateTermuxSelfLoopbackCommand(
    hostCfg.token,
    Number(termuxAdbPort) || 5555,
    termuxPairPort.trim() && termuxPairCode.trim()
      ? { pairPort: termuxPairPort.trim(), pairCode: termuxPairCode.trim() }
      : undefined
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Header & Live Dev Strip */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5 transition-colors">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-center">
          <div className="xl:col-span-7 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              Developer Tab · Android Wi-Fi Hotspot API &amp; TCP Control
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Dev Tab &amp; Control Hotspot Service
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
              Manage the local <code className="font-mono text-slate-800 dark:text-slate-200">HotspotControlService</code> (Android <code className="font-mono text-slate-800 dark:text-slate-200">WifiManager.startLocalOnlyHotspot</code> + authenticated TCP listener), dispatch remote ADB shell and provisioning triggers across a paired hotspot subnet, and inspect runtime endpoints.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {onOpenNonAdbDebugEnabler && (
                <button
                  type="button"
                  onClick={onOpenNonAdbDebugEnabler}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Usb className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Enable USB Debug (No-ADB)</span>
                </button>
              )}
              {onOpenCommandConsole && (
                <button
                  type="button"
                  onClick={onOpenCommandConsole}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Terminal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Unified Command Console</span>
                </button>
              )}
              {onOpenApiStudio && (
                <button
                  type="button"
                  onClick={onOpenApiStudio}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5" />
                  <span>Open REST API Studio</span>
                </button>
              )}
            </div>
          </div>

          <div className="xl:col-span-5">
            <WorkbenchIllustrationCard illustrationId="loopback_bridge" compact={true} />
          </div>
        </div>

        {/* Crisp Telemetry Metrics Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Control Hotspot Mode</div>
            <div className={`mt-0.5 font-mono font-bold tabular-nums ${hsState.enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-200'}`}>
              {hsState.enabled ? 'ENABLED' : 'DISABLED'}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">TCP Command Listener</div>
            <div className={`mt-0.5 font-mono font-bold tabular-nums ${hsState.tcpListenerActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300'}`}>
              {hsState.tcpListenerActive ? `LISTENING :${hsState.port}` : `STANDBY :${hsState.port}`}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Target Hotspot Gateway</div>
            <div className="mt-0.5 font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {hsState.targetGatewayIp}:{hsState.targetGatewayPort}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Host Bridge Transport</div>
            <div className={`mt-0.5 font-mono font-bold tabular-nums ${wsSnap.connected && wsSnap.authenticated ? 'text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-400'}`}>
              {wsSnap.connected && wsSnap.authenticated
                ? `${wsSnap.hostname || 'Online'} (${wsSnap.devices.length} USB)`
                : 'Offline'}
            </div>
          </div>
        </div>
      </section>

      {/* CARD 0: SAME-DEVICE HOST EXECUTION PROTOCOL (powerstage-rpc/1.0) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 transition-colors">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="space-y-1">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Protocol {selfProbe?.protocol || 'powerstage-rpc/1.0'}</span>
              <span aria-hidden="true"> · </span>
              <span>Native WebView Bridge + Loopback 127.0.0.1:8765</span>
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Same-Device Host Execution Pathway
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-3xl">
              Execute PowerStage Pro buttons directly on the exact device opening the UI using either our embedded Android WebView bridge (<code className="font-mono text-slate-800 dark:text-slate-200">window.PowerStageNative</code>) or Chrome HTTPS to local loopback (<code className="font-mono text-slate-800 dark:text-slate-200">127.0.0.1:8765</code>) with origin validation and token authentication.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isProbingSelf}
              onClick={() => void handleProbeSelfPathway()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${isProbingSelf ? 'animate-spin' : ''}`} />
              <span>Probe This Device</span>
            </button>
            <button
              type="button"
              disabled={isProbingSelf}
              onClick={() => void handleConnectLoopback()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Connect 127.0.0.1:8765</span>
            </button>
            <button
              type="button"
              disabled={isRunningSelfTest}
              onClick={() => void handleRunSelfHostTest()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isRunningSelfTest ? 'Testing...' : 'Run Self-Host Test'}</span>
            </button>
          </div>
        </div>

        {/* Live Transport Matrix */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Tier 1 · Android WebView Bridge</div>
            <div className={`font-mono font-bold ${selfProbe?.nativeWebView.available ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300'}`}>
              {selfProbe?.nativeWebView.available ? 'ACTIVE (window.PowerStageNative)' : 'Standby (Open in APK WebView)'}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono truncate">
              {selfProbe?.nativeWebView.available
                ? `${selfProbe.nativeWebView.model || 'Android'} · DPM=${selfProbe.nativeWebView.isDeviceOwner ? 'Owner' : 'Standard'}`
                : 'Uses PowerStageWebViewActivity.kt'}
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Tier 2 · Loopback Server (127.0.0.1:8765)</div>
            <div className={`font-mono font-bold tabular-nums ${selfProbe?.loopbackBridge.online ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300'}`}>
              {selfProbe?.loopbackBridge.online
                ? `CONNECTED (${selfProbe.loopbackBridge.transport.toUpperCase()} · ${selfProbe.loopbackBridge.latencyMs ?? 1}ms)`
                : 'Offline (Awaiting Local Agent)'}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono truncate">
              {selfProbe?.loopbackBridge.online
                ? `${selfProbe.loopbackBridge.hostname || 'localhost'} · ${selfProbe.loopbackBridge.deviceCount} ADB target(s)`
                : 'Origin-checked + X-PowerStage-Token'}
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Dispatch Route</div>
            <div className={`font-mono font-bold ${selfProbe?.isSameDeviceCapable ? 'text-blue-700 dark:text-blue-400' : 'text-slate-800 dark:text-slate-200'}`}>
              {selfProbe?.activeChannel ? selfProbe.activeChannel.toUpperCase() : 'PROBING...'}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono truncate">
              {selfProbe?.isSameDeviceCapable
                ? 'Same-device button execution ready'
                : 'Select a setup pathway below'}
            </div>
          </div>
        </div>

        {/* Pathway Mode Selector */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 rounded-xl w-fit max-w-full">
          {(
            [
              { id: 'termux_adb', label: 'Android Chrome + Termux Self-ADB' },
              { id: 'webview', label: 'Android Companion WebView APK' },
              { id: 'desktop_loopback', label: 'Workstation Host Loopback' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSelfPathMode(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selfPathMode === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {selfPathMode === 'termux_adb' && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Self Wireless ADB Port
                </label>
                <input
                  type="text"
                  value={termuxAdbPort}
                  onChange={(e) => setTermuxAdbPort(e.target.value)}
                  placeholder="5555 or Wireless Debug port"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Optional Pairing Port (Android 11+)
                </label>
                <input
                  type="text"
                  value={termuxPairPort}
                  onChange={(e) => setTermuxPairPort(e.target.value)}
                  placeholder="e.g. 37123"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Optional 6-Digit Pairing Code
                </label>
                <input
                  type="text"
                  value={termuxPairCode}
                  onChange={(e) => setTermuxPairCode(e.target.value)}
                  placeholder="e.g. 482910"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
              <pre className="flex-1 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre-wrap break-all">
                {termuxSelfCmd}
              </pre>
              <div className="flex sm:flex-col gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(termuxSelfCmd, 'termux_self_cmd')}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'termux_self_cmd' ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copy Termux Command</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      generateHostBridgeNodeScript(hostCfg.token),
                      'powerstage-host-bridge.mjs',
                      'text/javascript'
                    )
                  }
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                  <span>Download Bridge (.mjs)</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {selfPathMode === 'webview' && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-300 space-y-2">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Native Android Companion Bundle (PowerStageWebViewActivity.kt + PowerStageLoopbackBridgeServer.kt)
            </div>
            <p className="leading-relaxed">
              Compile the Kotlin agent files below into your Android Companion APK. Launching <code className="font-mono text-slate-900 dark:text-slate-100">PowerStageWebViewActivity</code> loads this UI directly inside an origin-allowlisted WebView with <code className="font-mono text-slate-900 dark:text-slate-100">window.PowerStageNative</code> enabled and starts the <code className="font-mono text-slate-900 dark:text-slate-100">127.0.0.1:8765</code> loopback server so Chrome tabs on the same phone also work.
            </p>
          </div>
        )}

        {selfPathMode === 'desktop_loopback' && (
          <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center text-xs">
            <pre className="flex-1 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre-wrap break-all">
              {`POWERSTAGE_BRIDGE_TOKEN="${hostCfg.token}" node powerstage-host-bridge.mjs`}
            </pre>
            <button
              type="button"
              onClick={() =>
                handleCopy(
                  `POWERSTAGE_BRIDGE_TOKEN="${hostCfg.token}" node powerstage-host-bridge.mjs`,
                  'desktop_loopback_cmd'
                )
              }
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedKey === 'desktop_loopback_cmd' ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copy Desktop Command</span>
            </button>
          </div>
        )}

        {selfTestResult && (
          <div
            className={`p-3 rounded-xl border font-mono text-xs whitespace-pre-wrap break-words ${
              selfTestResult.ok
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-200'
                : 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200'
            }`}
          >
            <div className="font-semibold mb-1 tabular-nums">
              {selfTestResult.ok ? 'PASS' : 'OFFLINE'} · {selfTestResult.transport} · {selfTestResult.latencyMs ?? 0}ms
            </div>
            {selfTestResult.output}
          </div>
        )}
      </section>

      {/* CARD 1: CONTROL HOTSPOT MODE TOGGLE & HARDWARE CONFIGURATION */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Wifi className={`w-4 h-4 shrink-0 ${hsState.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`} />
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Control Hotspot Mode (Android Wi-Fi Hotspot API + TCP Listener)
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Creates a local hotspot network on the host Android device and binds an authenticated TCP socket on port{' '}
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{hsState.port}</span> so paired devices on the hotspot can send ADB shell commands and provisioning triggers.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
              {hsState.enabled ? 'Hotspot Control On' : 'Hotspot Control Off'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={hsState.enabled}
              aria-label="Enable or disable Control Hotspot mode"
              disabled={hsState.isBusy}
              onClick={() => void handleToggleHotspotMode()}
              className={`relative inline-flex h-7 w-13 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 shrink-0 ${
                hsState.enabled
                  ? 'bg-blue-600 border-blue-600'
                  : 'bg-slate-200 dark:bg-slate-800 border-slate-300 dark:border-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  hsState.enabled ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Settings Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Android Wi-Fi Hotspot API Mode
            </label>
            <select
              value={hsState.apiMode}
              onChange={(e) =>
                hotspotControlService.updateConfig({
                  apiMode: e.target.value as HotspotApiMode,
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="local_only_hotspot">
                WifiManager.startLocalOnlyHotspot (API 26+)
              </option>
              <option value="system_tether_ap">
                System SoftAP / Tether Gateway (192.168.43.1)
              </option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              TCP Listener Port
            </label>
            <input
              type="number"
              value={hsState.port}
              onChange={(e) =>
                hotspotControlService.updateConfig({
                  port: Number(e.target.value) || 9877,
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Default Peer Target IP
            </label>
            <input
              type="text"
              value={hsState.targetGatewayIp}
              onChange={(e) =>
                hotspotControlService.updateConfig({
                  targetGatewayIp: e.target.value,
                })
              }
              placeholder="192.168.43.1"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Capability Checkboxes */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <label className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer">
            <span className="font-medium text-slate-800 dark:text-slate-200">Allow ADB Shell via TCP</span>
            <input
              type="checkbox"
              checked={hsState.allowAdbShell}
              onChange={(e) =>
                hotspotControlService.updateConfig({ allowAdbShell: e.target.checked })
              }
              className="h-4 w-4 accent-blue-600 cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer">
            <span className="font-medium text-slate-800 dark:text-slate-200">Allow Provisioning Triggers</span>
            <input
              type="checkbox"
              checked={hsState.allowProvisioningTriggers}
              onChange={(e) =>
                hotspotControlService.updateConfig({
                  allowProvisioningTriggers: e.target.checked,
                })
              }
              className="h-4 w-4 accent-blue-600 cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer">
            <span className="font-medium text-slate-800 dark:text-slate-200">Require AES-256-GCM Frames</span>
            <input
              type="checkbox"
              checked={hsState.requireAes256}
              onChange={(e) =>
                hotspotControlService.updateConfig({ requireAes256: e.target.checked })
              }
              className="h-4 w-4 accent-blue-600 cursor-pointer"
            />
          </label>
        </div>

        {/* Hardware & Bridge Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={hsState.isBusy}
            onClick={() => void hotspotControlService.probeAndroidHotspotHardware()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${hsState.isBusy ? 'animate-spin' : ''}`} />
            <span>Probe Android Hotspot Hardware</span>
          </button>

          <button
            type="button"
            onClick={() => void hotspotControlService.refreshBridgeHotspotStatus()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Radio className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Sync Bridge Listener Status</span>
          </button>

          <button
            type="button"
            onClick={() => void hotspotControlService.openAndroidTetherSettings()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Smartphone className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
            <span>Open Phone Tether Settings</span>
          </button>

          <button
            type="button"
            onClick={() =>
              downloadBlob(
                generateHostBridgeNodeScript(hostCfg.token),
                'powerstage-host-bridge.mjs',
                'text/javascript'
              )
            }
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
            <span>Download Bridge (.mjs)</span>
          </button>
        </div>

        {/* Status / Hardware Readout */}
        {(hsState.lastActionResult || hsState.lastError) && (
          <div
            className={`p-3 rounded-xl border font-mono text-xs whitespace-pre-wrap break-words ${
              hsState.lastError
                ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200'
            }`}
          >
            {hsState.lastError || hsState.lastActionResult}
          </div>
        )}

        {(hsState.detectedInterfaces.length > 0 || hsState.androidHardware) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs pt-1">
            {hsState.detectedInterfaces.length > 0 && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Detected Hotspot / LAN Interfaces ({hsState.detectedInterfaces.length})
                </div>
                <div className="space-y-1 font-mono tabular-nums">
                  {hsState.detectedInterfaces.map((ifc) => (
                    <div
                      key={`${ifc.iface}-${ifc.ip}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    >
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{ifc.iface}</span>
                      <span className="text-blue-700 dark:text-blue-400">{ifc.ip}:{hsState.port}</span>
                      <span className="text-slate-500 dark:text-slate-400">{ifc.kind}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {hsState.androidHardware && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-1.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Android Hardware Hotspot Capability ({hsState.androidHardware.model})
                </div>
                <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300 space-y-1">
                  <div>
                    SDK: <span className="tabular-nums font-semibold">API {hsState.androidHardware.sdkVersion}</span> ·{' '}
                    LocalOnlyHotspot:{' '}
                    <span className="font-semibold">
                      {hsState.androidHardware.supportsLocalOnlyHotspot ? 'Supported' : 'Unsupported'}
                    </span>
                  </div>
                  <div className="break-words">DPM: {hsState.androidHardware.deviceOwnerSummary}</div>
                  <pre className="mt-1 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] whitespace-pre-wrap break-words max-h-28 overflow-y-auto">
                    {hsState.androidHardware.wifiApStateSummary}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* CARD 2: HOTSPOT TCP REMOTE COMMAND DISPATCHER */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Hotspot TCP Command Dispatcher (Port {hsState.targetGatewayPort})
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Send authenticated JSON commands over TCP to a paired device or workstation listening on the hotspot subnet.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {HOTSPOT_GATEWAY_PRESETS.map((preset) => (
              <button
                key={preset.ip}
                type="button"
                onClick={() =>
                  hotspotControlService.updateConfig({ targetGatewayIp: preset.ip })
                }
                className={`px-2.5 py-1 rounded-lg border font-mono text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
                  hsState.targetGatewayIp === preset.ip
                    ? 'bg-blue-600 border-blue-600 text-white font-semibold'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {preset.label} ({preset.ip})
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleDispatchTcp} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Hotspot Host IP
              </label>
              <input
                type="text"
                value={hsState.targetGatewayIp}
                onChange={(e) =>
                  hotspotControlService.updateConfig({ targetGatewayIp: e.target.value })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                TCP Port
              </label>
              <input
                type="number"
                value={hsState.targetGatewayPort}
                onChange={(e) =>
                  hotspotControlService.updateConfig({
                    targetGatewayPort: Number(e.target.value) || 9877,
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Command Payload Type
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'adb_shell', label: 'ADB Shell' },
                    { id: 'provision_trigger', label: 'Provision Trigger' },
                    { id: 'ping', label: 'Ping / Status' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setCmdType(t.id)}
                    className={`py-2 px-2 rounded-xl border text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      cmdType === t.id
                        ? 'bg-slate-900 dark:bg-blue-600 border-slate-900 dark:border-blue-600 text-white'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {cmdType === 'adb_shell' && (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={shellInput}
                onChange={(e) => setShellInput(e.target.value)}
                placeholder="Enter ADB shell command (e.g. getprop ro.serialno)"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={isDispatching}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isDispatching ? 'Sending...' : 'Send TCP ADB Command'}</span>
              </button>
            </div>
          )}

          {cmdType === 'provision_trigger' && (
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={triggerInput}
                onChange={(e) => setTriggerInput(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
              >
                {PROVISION_TRIGGERS.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.label} ({pt.id})
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={isDispatching}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isDispatching ? 'Triggering...' : 'Send Provisioning Trigger'}</span>
              </button>
            </div>
          )}

          {cmdType === 'ping' && (
            <div>
              <button
                type="submit"
                disabled={isDispatching}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{isDispatching ? 'Pinging...' : `Ping ${hsState.targetGatewayIp}:${hsState.targetGatewayPort}`}</span>
              </button>
            </div>
          )}
        </form>

        {/* Recent TCP Command Log */}
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              Hotspot TCP Activity Log ({hsState.recentTcpLogs.length})
            </span>
            {hsState.recentTcpLogs.length > 0 && (
              <button
                type="button"
                onClick={() => hotspotControlService.clearTcpLogs()}
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear Log</span>
              </button>
            )}
          </div>

          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] max-h-56 overflow-y-auto space-y-2.5">
            {hsState.recentTcpLogs.length === 0 ? (
              <div className="text-slate-500 dark:text-slate-400 py-3 text-center">
                No Hotspot TCP packets sent yet. Toggle Control Hotspot Mode above or dispatch a test command.
              </div>
            ) : (
              hsState.recentTcpLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {entry.hostIp}:{entry.port} · {entry.commandLabel}
                    </span>
                    <span className={`tabular-nums ${entry.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                      {entry.ok ? 'OK' : 'ERROR'} · {entry.latencyMs}ms ·{' '}
                      {new Date(entry.timestampIso).toLocaleTimeString()}
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300 leading-relaxed">
                    {entry.output}
                  </pre>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* CARD 3: DEV SERVER HEALTH, AES-256 KEY & KOTLIN HOTSPOT SOURCE */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 transition-colors">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Dev Server Probe &amp; AES-256-GCM Transport Key
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Check backend <code className="font-mono text-slate-800 dark:text-slate-200">/api/v1/health</code> availability and rotate the 256-bit bridge session key.
              </p>
            </div>
            <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isProbingApi}
              onClick={() => void handleProbeDevApi()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Server className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{isProbingApi ? 'Probing...' : 'Probe /api/v1/health'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const nextKey = generateAes256KeyHex();
                setAesKeyHex(nextKey);
                sharedHostWsClient.setEncryptionConfig(true, nextKey);
                hotspotControlService.updateConfig({ requireAes256: true });
                onLogTelemetry?.('info', 'Generated new 256-bit AES-GCM bridge key');
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Generate AES-256 Key</span>
            </button>
          </div>

          <div className="space-y-1.5 text-xs">
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
              Active 64-Hex AES-256-GCM Key (Stored locally for Bridge WS/TCP)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={aesKeyHex}
                onChange={(e) => {
                  const val = e.target.value;
                  setAesKeyHex(val);
                  sharedHostWsClient.setEncryptionConfig(/^[0-9a-fA-F]{64}$/.test(val.trim()), val);
                }}
                placeholder="64 hex characters (click Generate AES-256 Key)"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
              {aesKeyHex && (
                <button
                  type="button"
                  onClick={() => handleCopy(aesKeyHex, 'aes_hex')}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'aes_hex' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy</span>
                </button>
              )}
            </div>
          </div>

          {apiHealthJson && (
            <pre className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
              {apiHealthJson}
            </pre>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 transition-colors">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Android Agent Kotlin Source ({activeKotlinFile.filename})
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {activeKotlinFile.summary}
              </p>
            </div>
            <Code2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {agentFiles.map((file, idx) => (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setKotlinFileIdx(idx)}
                  className={`px-2.5 py-1 rounded-lg border font-mono text-[11px] whitespace-nowrap cursor-pointer ${
                    kotlinFileIdx === idx
                      ? 'bg-slate-900 dark:bg-blue-600 border-slate-900 dark:border-blue-600 text-white font-semibold'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {file.filename}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  downloadBlob(
                    generateCompanionProjectBundleScript(agentFiles),
                    'export-powerstage-companion.sh',
                    'text/x-shellscript'
                  )
                }
                className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                <span>Full Gradle Bundle (.sh)</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopy(activeKotlinFile.content, activeKotlinFile.id)}
                className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                {copiedKey === activeKotlinFile.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>Copy</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadBlob(activeKotlinFile.content, activeKotlinFile.filename, 'text/plain')
                }
                className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            </div>
          </div>

          <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-100 border border-slate-800 font-mono text-[11px] overflow-x-auto max-h-60 leading-relaxed">
            {activeKotlinFile.content}
          </pre>
        </section>
      </div>

      {/* CARD 4: GUIDED WIRELESS DEBUGGING AUTO-PAIR & APK SHA-256 CALCULATOR */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 transition-colors">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Guided Wireless Debugging Auto-Pair
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Pair Android 11+ Wireless Debugging over Host Bridge WS (<code className="font-mono text-slate-800 dark:text-slate-200">adb_pair</code>) and bind <code className="font-mono text-slate-800 dark:text-slate-200">ADB -s</code> immediately.
              </p>
            </div>
            <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Pair Host IP:Port
              </label>
              <input
                type="text"
                value={guidePairHostPort}
                onChange={(e) => setGuidePairHostPort(e.target.value)}
                placeholder="127.0.0.1:37123"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                6-Digit Pairing Code
              </label>
              <input
                type="text"
                value={guidePairCode}
                onChange={(e) => setGuidePairCode(e.target.value)}
                placeholder="482910"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Connect IP:Port
              </label>
              <input
                type="text"
                value={guideConnectAddr}
                onChange={(e) => setGuideConnectAddr(e.target.value)}
                placeholder="127.0.0.1:5555"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Bridge WS status: {wsSnap.connected && wsSnap.authenticated ? 'Online' : 'Offline (start 127.0.0.1:8765)'}
            </span>
            <button
              type="button"
              disabled={isPairingWireless || !guidePairHostPort.trim() || !guidePairCode.trim()}
              onClick={async () => {
                setIsPairingWireless(true);
                setWirelessPairStatus(null);
                try {
                  if (!sharedHostWsClient.isReady()) {
                    await sharedHostWsClient.connect(hostCfg.url, hostCfg.token, 3500);
                  }
                  const res = await sharedHostWsClient.pairWirelessAdb(
                    guidePairHostPort,
                    guidePairCode,
                    guideConnectAddr
                  );
                  await refreshConnectedTargets(true);
                  if (res.ok && guideConnectAddr.trim()) {
                    setTargetSerial(guideConnectAddr.trim());
                  }
                  const msg =
                    [res.stdout, res.stderr, res.error].filter(Boolean).join('\n') ||
                    (res.ok ? `Paired & connected ${guideConnectAddr}` : 'Wireless ADB pairing failed.');
                  setWirelessPairStatus({ ok: res.ok, msg });
                  onLogTelemetry?.(
                    res.ok ? 'success' : 'warn',
                    `Wireless ADB Pair (${guidePairHostPort}): ${msg}`
                  );
                } finally {
                  setIsPairingWireless(false);
                }
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>{isPairingWireless ? 'Pairing...' : 'Pair & Connect Target'}</span>
            </button>
          </div>

          {wirelessPairStatus && (
            <div
              className={`p-3 rounded-xl border font-mono text-xs whitespace-pre-wrap break-words ${
                wirelessPairStatus.ok
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-200'
                  : 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-950 dark:text-rose-200'
              }`}
            >
              {wirelessPairStatus.msg}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 transition-colors">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Companion APK SHA-256 &amp; 6-Tap QR Checksum Sync
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Drop your built <code className="font-mono text-slate-800 dark:text-slate-200">.apk</code> to compute its URL-safe Base64 SHA-256 signature and auto-sync <code className="font-mono text-slate-800 dark:text-slate-200">PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM</code>.
              </p>
            </div>
            <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer">
              <Usb className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Select Built Companion .apk</span>
              <input
                type="file"
                accept=".apk,application/vnd.android.package-archive"
                className="sr-only"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const buf = await file.arrayBuffer();
                  const calc = await computeApkSha256Checksums(buf);
                  saveCompanionApkSha256(calc.base64Url);
                  setSavedApkChecksum(calc.base64Url);
                  setComputedApkInfo({
                    filename: file.name,
                    base64Url: calc.base64Url,
                    hex: calc.hex,
                    sizeMb: calc.sizeMb,
                  });
                  onLogTelemetry?.(
                    'success',
                    `Synced Companion APK 6-Tap SHA-256 (${file.name}, ${calc.sizeMb} MB)`
                  );
                }}
              />
            </label>

            {savedApkChecksum && (
              <button
                type="button"
                onClick={() => {
                  saveCompanionApkSha256('');
                  setSavedApkChecksum('');
                  setComputedApkInfo(null);
                }}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Saved Checksum</span>
              </button>
            )}
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                Active 6-Tap PACKAGE_CHECKSUM (Base64URL SHA-256)
              </span>
              {savedApkChecksum && (
                <button
                  type="button"
                  onClick={() => handleCopy(savedApkChecksum, 'apk_b64_sha')}
                  className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'apk_b64_sha' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>Copy Checksum</span>
                </button>
              )}
            </div>
            <div className="font-mono text-[11px] text-slate-900 dark:text-slate-100 break-all">
              {savedApkChecksum || 'No local APK checksum synced yet — upload a release/debug APK above.'}
            </div>
            {computedApkInfo && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 font-mono space-y-1">
                <div>File: {computedApkInfo.filename} ({computedApkInfo.sizeMb} MB)</div>
                <div className="break-all">HEX: {computedApkInfo.hex}</div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
