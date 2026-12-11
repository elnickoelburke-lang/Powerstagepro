/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import {
  Terminal,
  Usb,
  Wifi,
  Globe,
  Code,
  Play,
  Copy,
  Check,
  Download,
  RefreshCw,
  Trash2,
  ShieldCheck,
  Radio,
  Laptop,
  Zap,
  ShieldAlert,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import {
  OEMProfile,
  DeviceHardwareSpecs,
  CompatibilityReport,
  DeviceAdminState,
  DeviceDeveloperState,
  DeviceBootState,
  ConnectedUsbDevice,
} from '../types';
import { WebAdbConsole } from './WebAdbConsole';
import { AdbTerminal } from './AdbTerminal';
import { WebUsbBridge } from './WebUsbBridge';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';
import {
  SECURITY_POSTURE_PROBES,
  evaluatePostureOutputs,
  type MobileThreatPostureReport,
  type ThreatCategoryId,
} from '../utils/mobileThreatPostureEngine';
import {
  executeHostBridgeCommand,
  loadHostBridgeConfig,
  pingHostBridge,
} from '../utils/dualPlaneCommandBus';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import {
  subscribePostureAudits,
  savePostureAuditReport,
  deletePostureAuditReport,
  type StoredPostureAudit,
} from '../services/firestoreSyncService';
import {
  unifiedConsoleBridge,
  type UnifiedBridgeChannelId,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';
import { unifiedLifecycleTrigger } from '../utils/transportLiaisonLifecycle';

export type UnifiedAdbMode =
  | 'web_adb'
  | 'local_adb'
  | 'usb_adb'
  | 'live_pair'
  | 'local_shell'
  | 'web_shell'
  | 'shell_adb'
  | 'threat_audit';

interface UnifiedAdbStudioProps {
  initialMode?: UnifiedAdbMode;
  onModeChange?: (mode: UnifiedAdbMode) => void;
  selectedProfile: OEMProfile;
  isDeviceProvisioned: boolean;
  onExecuteSetupExit: () => void;
  adminState?: DeviceAdminState;
  onGrantAdmin?: (isOwner?: boolean) => void;
  developerState?: DeviceDeveloperState;
  onToggleAdbDebugging?: (enabled?: boolean) => void;
  onToggleOemUnlock?: (enabled?: boolean) => void;
  onFlashPartition?: (partition: string, filename: string) => void;
  onPhysicalBootDetected: (device: ConnectedUsbDevice) => void;
  onEnterRecovery?: () => void;
  onEnterFastboot?: () => void;
  onRepairBootPartition?: () => void;
  onReboot?: () => void;
  bootState?: DeviceBootState;
  isBootCorrupted?: boolean;
  deviceSpecs?: DeviceHardwareSpecs;
  compatibilityReport?: CompatibilityReport;
  onOpenDiagnostics?: () => void;
  onOpenCrashTriage?: () => void;
  onOpenWirelessModal?: () => void;
  onNavigateTab?: (tab: any) => void;
  onLogTelemetry: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

interface ShellEntry {
  id: string;
  cmd: string;
  output: string;
  timestamp: string;
  transport: 'LIVE_USB_ADB' | 'LIVE_HOST_ADB' | 'HARDWARE_REQUIRED';
  isError?: boolean;
}

const DEFAULT_SHELLADB_RECIPE = `# ShellADB Unanimous Automation Recipe
getprop ro.product.manufacturer
getprop ro.product.model
getprop ro.serialno
getprop ro.frp.pst
getprop ro.boot.flash.locked
dpm list-owners
settings get global device_provisioned
settings get secure user_setup_complete`;

export const UnifiedAdbStudio: React.FC<UnifiedAdbStudioProps> = ({
  initialMode = 'web_adb',
  onModeChange,
  selectedProfile,
  isDeviceProvisioned,
  onExecuteSetupExit,
  adminState,
  onGrantAdmin,
  developerState,
  onToggleAdbDebugging,
  onToggleOemUnlock,
  onFlashPartition,
  onPhysicalBootDetected,
  onEnterRecovery,
  onEnterFastboot,
  onRepairBootPartition,
  onReboot,
  bootState,
  isBootCorrupted,
  deviceSpecs,
  compatibilityReport,
  onOpenDiagnostics,
  onOpenCrashTriage,
  onOpenWirelessModal,
  onNavigateTab,
  onLogTelemetry,
}) => {
  const [mode, setMode] = useState<UnifiedAdbMode>(initialMode);
  const [usbStatusMsg, setUsbStatusMsg] = useState<string>('');
  const [isPairingUsb, setIsPairingUsb] = useState<boolean>(false);
  const [usbSessionTick, setUsbSessionTick] = useState<number>(0);
  const [bridgeSnap, setBridgeSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [togglingModeControl, setTogglingModeControl] = useState<'usb' | 'auth' | null>(null);

  useEffect(() => {
    return unifiedConsoleBridge.subscribe(setBridgeSnap);
  }, []);

  // Sync external navigation triggers (e.g. 'terminal' -> local_adb, 'usb' -> usb_adb, 'webadb' -> web_adb)
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const handleSelectMode = (next: UnifiedAdbMode) => {
    setMode(next);
    onModeChange?.(next);
  };

  const resolveChannelForMode = (activeMode: UnifiedAdbMode): UnifiedBridgeChannelId => {
    switch (activeMode) {
      case 'web_adb':
      case 'usb_adb':
      case 'web_shell':
        return 'webusb_adb';
      case 'local_adb':
      case 'local_shell':
      case 'shell_adb':
        return 'host_bridge';
      case 'live_pair':
        return 'switchboard_wss';
      case 'threat_audit':
      default:
        return bridgeSnap.activeChannel === 'auto' ? 'webusb_adb' : bridgeSnap.activeChannel;
    }
  };

  const activeStudioChannelId = resolveChannelForMode(mode);
  const activeStudioToggle = bridgeSnap.channelToggleStates[activeStudioChannelId] || {
    usbDebuggingEnabled: Boolean(developerState?.isAdbEnabled),
    adbAuthEnabled: Boolean(developerState?.isAdbAuthorized),
  };

  const handleToggleStudioUsbDebugging = async () => {
    setTogglingModeControl('usb');
    try {
      const res = await unifiedConsoleBridge.toggleChannelUsbDebugging(activeStudioChannelId);
      setUsbStatusMsg(res.message);
      onToggleAdbDebugging?.(res.enabled);
      onLogTelemetry(res.ok ? 'success' : 'info', res.message);
    } finally {
      setTogglingModeControl(null);
    }
  };

  const handleToggleStudioAdbAuth = async () => {
    setTogglingModeControl('auth');
    try {
      const res = await unifiedConsoleBridge.toggleChannelAdbAuth(activeStudioChannelId);
      setUsbStatusMsg(res.message);
      onLogTelemetry(res.ok ? 'success' : 'info', res.message);
    } finally {
      setTogglingModeControl(null);
    }
  };

  // Live Pair state
  const [pairIp, setPairIp] = useState<string>('192.168.1.104');
  const [pairPort, setPairPort] = useState<string>('39481');
  const [pairCode, setPairCode] = useState<string>('482910');
  const [connectPort, setConnectPort] = useState<string>('5555');
  const [livePairStatus, setLivePairStatus] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Local Host / Pass-Through Shell state
  const [localCmd, setLocalCmd] = useState<string>('');
  const [localHistory, setLocalHistory] = useState<string[]>([]);
  const [localHistIdx, setLocalHistIdx] = useState<number>(-1);
  const [localLogs, setLocalLogs] = useState<ShellEntry[]>([]);

  // Web Shell (WebUSB direct TTY) state
  const [webShellCmd, setWebShellCmd] = useState<string>('');
  const [webShellRunning, setWebShellRunning] = useState<boolean>(false);
  const [webShellLogs, setWebShellLogs] = useState<ShellEntry[]>([]);
  const [webShellHistory, setWebShellHistory] = useState<string[]>([]);
  const [webShellHistIdx, setWebShellHistIdx] = useState<number>(-1);
  const webShellEndRef = useRef<HTMLDivElement | null>(null);

  // ShellADB batch runner state
  const [shellAdbScript, setShellAdbScript] = useState<string>(DEFAULT_SHELLADB_RECIPE);
  const [shellAdbLogs, setShellAdbLogs] = useState<Array<{ cmd: string; output: string; mode: string }>>([]);
  const [isRunningShellAdb, setIsRunningShellAdb] = useState<boolean>(false);
  const [shellAdbReceipt, setShellAdbReceipt] = useState<string>('');

  // Threat Posture Auditor state
  const { user, isAuthReady } = useFirebaseAuth();
  const [threatReport, setThreatReport] = useState<MobileThreatPostureReport | null>(null);
  const [savedPostureAudits, setSavedPostureAudits] = useState<StoredPostureAudit[]>([]);
  const [isRunningThreatAudit, setIsRunningThreatAudit] = useState<boolean>(false);
  const [threatAuditStatus, setThreatAuditStatus] = useState<string>('');

  useEffect(() => {
    if (!isAuthReady || !user || !user.emailVerified) {
      setSavedPostureAudits([]);
      return;
    }
    const unsub = subscribePostureAudits(user.uid, (audits) => {
      setSavedPostureAudits(audits);
    });
    return () => unsub();
  }, [isAuthReady, user]);

  const handleRunThreatPostureAudit = async () => {
    setIsRunningThreatAudit(true);
    setThreatAuditStatus('');
    try {
      const hostCfg = loadHostBridgeConfig();
      let useHostAdb = false;
      if (!sharedWebUsbAdb.isConnected()) {
        const hostStatus = await pingHostBridge(hostCfg);
        if (hostStatus.online) {
          useHostAdb = true;
        } else {
          await sharedWebUsbAdb.connectAndAuthenticate((m) => setThreatAuditStatus(m), true);
        }
      }
      if (!sharedWebUsbAdb.isConnected() && !useHostAdb) {
        setThreatAuditStatus(
          'Hardware Required: Pair a physical USB Debugging Android handset or start the Host Companion (127.0.0.1:8765) to run a live Threat Posture Audit.'
        );
        return;
      }

      const rawOutputs: Record<string, string> = {};
      for (let i = 0; i < SECURITY_POSTURE_PROBES.length; i++) {
        const probe = SECURITY_POSTURE_PROBES[i];
        setThreatAuditStatus(
          `Probing [${i + 1}/${SECURITY_POSTURE_PROBES.length}] ${probe.title}...`
        );
        try {
          if (sharedWebUsbAdb.isConnected()) {
            rawOutputs[probe.id] = await sharedWebUsbAdb.shell(probe.command);
          } else {
            const hostRes = await executeHostBridgeCommand(hostCfg, `adb shell "${probe.command.replace(/"/g, '\\"')}"`);
            rawOutputs[probe.id] = hostRes.ok ? hostRes.stdout : (hostRes.stderr || hostRes.error || '');
          }
        } catch (err: any) {
          rawOutputs[probe.id] = err?.message || '';
        }
      }
      const sessionInfo = sharedWebUsbAdb.getSessionInfo();
      const report = await evaluatePostureOutputs({
        deviceModel: sessionInfo?.productName || selectedProfile.name,
        executionMode: 'LIVE_USB_SILICON',
        rawOutputs,
      });
      setThreatReport(report);
      if (user) {
        void savePostureAuditReport(user.uid, report);
      }
      setThreatAuditStatus(
        `Live Hardware Posture Audit Complete · Score ${report.overallScore}/100`
      );
      onLogTelemetry(
        report.overallScore >= 85 ? 'success' : 'warn',
        `Live Hardware Security Posture Audit (${report.deviceModel}): ${report.overallScore}/100`
      );
    } catch (err: any) {
      setThreatAuditStatus(err?.message || 'Threat posture scan failed.');
    } finally {
      setIsRunningThreatAudit(false);
    }
  };

  const handleCopyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handlePairWebUsbAdb = async () => {
    setIsPairingUsb(true);
    setUsbStatusMsg('');
    try {
      const info = await sharedWebUsbAdb.connectAndAuthenticate((m) => setUsbStatusMsg(m));
      setUsbStatusMsg(`USB ADB Connected: ${info.productName} (${info.serialNumber})`);
      setUsbSessionTick((t) => t + 1);
      onLogTelemetry('success', `Unified ADB connected via WebUSB: ${info.productName} (${info.serialNumber})`);
    } catch (err: any) {
      setUsbStatusMsg(err?.message || 'WebUSB ADB pairing cancelled or claimed by host adb.');
    } finally {
      setIsPairingUsb(false);
    }
  };

  const handleEnableTcpIpOverUsb = async () => {
    setLivePairStatus('');
    try {
      if (!sharedWebUsbAdb.isConnected()) {
        await sharedWebUsbAdb.connectAndAuthenticate((m) => setLivePairStatus(m), true);
      }
      if (!sharedWebUsbAdb.isConnected()) {
        setLivePairStatus('No live USB ADB phone paired yet. Click "Pair USB ADB" in the header first.');
        return;
      }
      const ipOut = await sharedWebUsbAdb.shell("ip addr show wlan0 | grep 'inet ' | awk '{print $2}' | cut -d/ -f1");
      const detectedIp = ipOut.trim().split(/\s+/)[0];
      if (detectedIp && /^\d+\.\d+\.\d+\.\d+$/.test(detectedIp)) {
        setPairIp(detectedIp);
      }
      const propOut = await sharedWebUsbAdb.shell(`setprop service.adb.tcp.port ${connectPort}`);
      setLivePairStatus(
        `Detected wlan0 IP: ${detectedIp || pairIp} · Set service.adb.tcp.port=${connectPort} (${propOut.trim() || 'OK'}). Run: adb connect ${detectedIp || pairIp}:${connectPort}`
      );
      onLogTelemetry('action', `Enabled TCP/IP ${connectPort} over USB for ${detectedIp || pairIp}`);
    } catch (err: any) {
      setLivePairStatus(err?.message || 'Could not query wlan0 IP over USB.');
    }
  };

  const executeLocalShellCommand = async (raw: string) => {
    const cmd = raw.trim();
    if (!cmd) return;
    setLocalHistory((prev) => [cmd, ...prev.slice(0, 49)]);
    setLocalHistIdx(-1);
    setLocalCmd('');

    if (cmd === 'clear') {
      setLocalLogs([]);
      return;
    }

    // 1. Forward to physical WebUSB ADB handset when paired
    if (sharedWebUsbAdb.isConnected()) {
      try {
        const cleanCmd = cmd.startsWith('adb shell ') ? cmd.slice(10) : cmd;
        const out = await sharedWebUsbAdb.shell(cleanCmd);
        setLocalLogs((prev) => [
          ...prev,
          {
            id: `${Date.now()}`,
            cmd,
            output: out.trim() || '(Command executed cleanly; empty stdout)',
            timestamp: new Date().toLocaleTimeString(),
            transport: 'LIVE_USB_ADB',
          },
        ]);
        onLogTelemetry('action', `Local Shell executed via WebUSB ADB: ${cleanCmd}`, cleanCmd);
        return;
      } catch (err: any) {
        setLocalLogs((prev) => [
          ...prev,
          {
            id: `${Date.now()}`,
            cmd,
            output: `USB ADB Error: ${err?.message || 'Execution failed'}`,
            timestamp: new Date().toLocaleTimeString(),
            transport: 'LIVE_USB_ADB',
            isError: true,
          },
        ]);
        return;
      }
    }

    // 2. Otherwise dispatch through Host Workstation Companion (127.0.0.1:8765)
    const hostCfg = loadHostBridgeConfig();
    const hostCmd = cmd.startsWith('adb ') ? cmd : `adb shell ${cmd}`;
    const hostRes = await executeHostBridgeCommand(hostCfg, hostCmd);
    if (hostRes.error && hostRes.exitCode === -1) {
      setLocalLogs((prev) => [
        ...prev,
        {
          id: `${Date.now()}`,
          cmd,
          output: `Hardware Required: No WebUSB Android device paired and Host Companion (${hostCfg.url}) is offline.\nPair a physical phone via USB ADB or start powerstage-host-bridge.mjs.`,
          timestamp: new Date().toLocaleTimeString(),
          transport: 'HARDWARE_REQUIRED',
          isError: true,
        },
      ]);
      return;
    }

    const combined = [hostRes.stdout.trim(), hostRes.stderr.trim()].filter(Boolean).join('\n');
    setLocalLogs((prev) => [
      ...prev,
      {
        id: `${Date.now()}`,
        cmd,
        output: combined || `(Host ADB exit code ${hostRes.exitCode})`,
        timestamp: new Date().toLocaleTimeString(),
        transport: 'LIVE_HOST_ADB',
        isError: !hostRes.ok,
      },
    ]);
    onLogTelemetry(hostRes.ok ? 'action' : 'warn', `Host ADB executed: ${hostCmd}`, hostCmd);
  };

  const executeWebShellCommand = async (raw: string) => {
    const clean = raw.trim().replace(/^adb\s+shell\s+/i, '');
    if (!clean) return;
    setWebShellHistory((prev) => [clean, ...prev.slice(0, 49)]);
    setWebShellHistIdx(-1);
    setWebShellCmd('');

    if (clean === 'clear') {
      setWebShellLogs([]);
      return;
    }

    setWebShellRunning(true);
    try {
      if (!sharedWebUsbAdb.isConnected()) {
        await sharedWebUsbAdb.connectAndAuthenticate((m) => setUsbStatusMsg(m), true);
      }
      if (!sharedWebUsbAdb.isConnected()) {
        setWebShellLogs((prev) => [
          ...prev,
          {
            id: `${Date.now()}`,
            cmd: clean,
            output: 'Hardware Required: No WebUSB ADB phone attached. Click "Pair USB ADB" in the header bar first.',
            timestamp: new Date().toLocaleTimeString(),
            transport: 'HARDWARE_REQUIRED',
            isError: true,
          },
        ]);
        return;
      }

      const stdout = await sharedWebUsbAdb.shell(clean);
      setWebShellLogs((prev) => [
        ...prev,
        {
          id: `${Date.now()}`,
          cmd: clean,
          output: stdout.trim() || '(Empty stdout)',
          timestamp: new Date().toLocaleTimeString(),
          transport: 'LIVE_USB_ADB',
        },
      ]);
      onLogTelemetry('action', `Web Shell executed: ${clean}`, clean);
      setTimeout(() => webShellEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    } catch (err: any) {
      setWebShellLogs((prev) => [
        ...prev,
        {
          id: `${Date.now()}`,
          cmd: clean,
          output: err?.message || 'WebUSB shell error.',
          timestamp: new Date().toLocaleTimeString(),
          transport: 'LIVE_USB_ADB',
          isError: true,
        },
      ]);
    } finally {
      setWebShellRunning(false);
    }
  };

  const handleRunShellAdbBatch = async () => {
    const lines = shellAdbScript
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'))
      .map((l) => l.replace(/^adb\s+shell\s+/i, '').replace(/^shelladb\s+/i, ''));

    if (lines.length === 0) return;
    setIsRunningShellAdb(true);
    setShellAdbLogs([]);
    setShellAdbReceipt('');

    const hostCfg = loadHostBridgeConfig();
    let liveConnected = sharedWebUsbAdb.isConnected();
    let useHostAdb = false;
    if (!liveConnected) {
      const hostStatus = await pingHostBridge(hostCfg);
      useHostAdb = hostStatus.online;
    }

    if (!liveConnected && !useHostAdb) {
      setShellAdbLogs([
        {
          cmd: 'transport_check',
          output: 'Hardware Required: No WebUSB ADB handset paired and Host Companion (127.0.0.1:8765) is offline. Pair a USB device or start powerstage-host-bridge.mjs.',
          mode: 'HARDWARE_REQUIRED',
        },
      ]);
      onLogTelemetry('warn', 'ShellADB batch blocked: no live USB ADB or Host Companion connected.');
      setIsRunningShellAdb(false);
      return;
    }

    const results: Array<{ cmd: string; output: string; mode: string }> = [];
    for (const cmd of lines) {
      if (liveConnected) {
        try {
          const out = await sharedWebUsbAdb.shell(cmd);
          results.push({ cmd, output: out.trim() || '(OK / empty stdout)', mode: 'LIVE_USB' });
        } catch (err: any) {
          results.push({ cmd, output: `ERR: ${err?.message || 'Failed'}`, mode: 'LIVE_USB' });
        }
      } else {
        const res = await executeHostBridgeCommand(hostCfg, `adb shell "${cmd.replace(/"/g, '\\"')}"`);
        const out = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n');
        results.push({
          cmd,
          output: res.ok ? (out || '(OK / empty stdout)') : `ERR (${res.exitCode}): ${out || res.error || 'Failed'}`,
          mode: 'LIVE_HOST_ADB',
        });
      }
      setShellAdbLogs([...results]);
    }

    const receiptSha = await computeSha256Hex(
      new TextEncoder().encode(JSON.stringify({ timestamp: new Date().toISOString(), results }))
    );
    setShellAdbReceipt(receiptSha);
    onLogTelemetry(
      'success',
      `ShellADB batch (${results.length} commands) completed over ${liveConnected ? 'LIVE_USB' : 'LIVE_HOST_ADB'}`
    );
    setIsRunningShellAdb(false);
  };

  const customOrDefaultSerial = () =>
    sharedWebUsbAdb.getSessionInfo()?.serialNumber || `USB-${selectedProfile.id.toUpperCase()}`;

  const handleDownloadTranscript = (title: string, entries: ShellEntry[]) => {
    const text = entries
      .map((e) => `[${e.timestamp}] [${e.transport}] $ ${e.cmd}\n${e.output}\n`)
      .join('\n');
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title}_${Date.now()}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const adbConnected = sharedWebUsbAdb.isConnected();
  const adbSession = sharedWebUsbAdb.getSessionInfo();
  const fbConnected = sharedWebUsbFastboot.isConnected();

  // Force unused tick into key calculations cleanly
  void usbSessionTick;

  const tabs: Array<{ id: UnifiedAdbMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'web_adb', label: 'Web ADB', icon: Globe },
    { id: 'local_adb', label: 'Local ADB', icon: Laptop },
    { id: 'usb_adb', label: 'USB ADB', icon: Usb },
    { id: 'live_pair', label: 'Live Pair', icon: Wifi },
    { id: 'local_shell', label: 'Local Shell', icon: Terminal },
    { id: 'web_shell', label: 'Web Shell', icon: Zap },
    { id: 'shell_adb', label: 'ShellADB', icon: Code },
    { id: 'threat_audit', label: 'Threat Posture', icon: ShieldAlert },
  ];

  return (
    <div className="space-y-5">
      {/* Unanimous ADB & Shell Control Bar */}
      <div className="p-5 rounded-2xl border space-y-4 bg-white border-slate-200 text-slate-900 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>Unanimous ADB &amp; Shell Studio</span>
              <span aria-hidden="true">·</span>
              <span>Target: {selectedProfile.name}</span>
              <span aria-hidden="true">·</span>
              <span className={adbConnected ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                {adbConnected
                  ? `USB ADB Active (${adbSession?.productName || 'Handset'} · ${adbSession?.serialNumber})`
                  : fbConnected
                  ? 'Bootloader Fastboot Active'
                  : 'No Physical USB ADB Paired'}
              </span>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Web ADB · Local ADB · USB ADB · Live Pair · Local Shell · Web Shell · ShellADB
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
            <button
              type="button"
              aria-pressed={activeStudioToggle.usbDebuggingEnabled}
              disabled={togglingModeControl === 'usb'}
              onClick={() => void handleToggleStudioUsbDebugging()}
              title={`Toggle USB Debugging for ${mode} (${activeStudioChannelId})`}
              className={`px-3 py-2 rounded-lg border font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors disabled:opacity-50 ${
                activeStudioToggle.usbDebuggingEnabled
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <span>USB Debug: {togglingModeControl === 'usb' ? '…' : activeStudioToggle.usbDebuggingEnabled ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              aria-pressed={activeStudioToggle.adbAuthEnabled}
              disabled={togglingModeControl === 'auth'}
              onClick={() => void handleToggleStudioAdbAuth()}
              title={`Toggle ADB Auth / RSA Trust for ${mode} (${activeStudioChannelId})`}
              className={`px-3 py-2 rounded-lg border font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors disabled:opacity-50 ${
                activeStudioToggle.adbAuthEnabled
                  ? 'border-blue-300 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <span>ADB Auth: {togglingModeControl === 'auth' ? '…' : activeStudioToggle.adbAuthEnabled ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              disabled={isPairingUsb}
              onClick={handlePairWebUsbAdb}
              className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>{isPairingUsb ? 'Pairing...' : adbConnected ? 'Reconnect USB ADB' : 'Pair USB ADB'}</span>
            </button>
            {onOpenWirelessModal && (
              <button
                type="button"
                onClick={onOpenWirelessModal}
                className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Radio className="w-3.5 h-3.5 text-cyan-600" />
                <span>mDNS Scanner</span>
              </button>
            )}
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('hackerschoice')}
                className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>THC / gsocket</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => unifiedLifecycleTrigger.openForChannel(activeStudioChannelId)}
              title={`1-Click Connect, Pair, Elevate, Reset & Provision using ${activeStudioChannelId}`}
              className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Reset &amp; Provision</span>
            </button>
          </div>
        </div>

        {usbStatusMsg && (
          <div className="px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 font-mono text-[11px] text-blue-800">
            {usbStatusMsg}
          </div>
        )}

        {/* 7-in-1 Unanimous Segmented Bar */}
        <div className="p-1 rounded-xl flex flex-wrap gap-1 bg-slate-100 border border-slate-200">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = mode === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => handleSelectMode(t.id)}
                className={`flex-1 min-w-[105px] py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* PANEL 1: WEB ADB */}
      {mode === 'web_adb' && (
        <WebAdbConsole
          selectedProfile={selectedProfile}
          isDeviceProvisioned={isDeviceProvisioned}
          onExecuteSetupExit={onExecuteSetupExit}
          adminState={adminState}
          onGrantAdmin={onGrantAdmin}
          developerState={developerState}
          onToggleAdbDebugging={onToggleAdbDebugging}
          onToggleOemUnlock={onToggleOemUnlock}
          onFlashPartition={onFlashPartition}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {/* PANEL 2: LOCAL ADB */}
      {mode === 'local_adb' && (
        <AdbTerminal
          selectedProfile={selectedProfile}
          isDeviceProvisioned={isDeviceProvisioned}
          onExecuteSetupExit={onExecuteSetupExit}
          onEnterRecovery={onEnterRecovery}
          onEnterFastboot={onEnterFastboot}
          onRepairBootPartition={onRepairBootPartition}
          onReboot={onReboot}
          bootState={bootState}
          isBootCorrupted={isBootCorrupted}
          deviceSpecs={deviceSpecs}
          compatibilityReport={compatibilityReport}
          onOpenDiagnostics={onOpenDiagnostics}
          adminState={adminState}
          developerState={developerState}
          onToggleAdbDebugging={onToggleAdbDebugging}
          onToggleOemUnlock={onToggleOemUnlock}
          onFlashPartition={onFlashPartition}
          onLogTelemetry={onLogTelemetry}
          onOpenCrashTriage={onOpenCrashTriage}
        />
      )}

      {/* PANEL 3: USB ADB */}
      {mode === 'usb_adb' && (
        <WebUsbBridge
          onPhysicalBootDetected={onPhysicalBootDetected}
          selectedProfile={selectedProfile}
          onNavigateTab={onNavigateTab}
        />
      )}

      {/* PANEL 4: LIVE PAIR (ANDROID 11+ WIRELESS PAIRING & USB-TO-WIFI BRIDGE) */}
      {mode === 'live_pair' && (
        <div className="p-6 rounded-2xl border space-y-6 bg-white border-slate-200 text-slate-900 shadow-sm">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <h2 className="text-base font-bold text-slate-900">Android 11+ Wireless Live Pair &amp; TCP/IP 5555 Bridge</h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Generates exact TLS 6-digit wireless pairing &amp; connect directives (`_adb-tls-pairing._tcp`), or probes an attached USB handset via WebUSB to read its live `wlan0` IP and arm `adb tcpip 5555` for cable-free staging.
              </p>
            </div>
            <button
              type="button"
              onClick={handleEnableTcpIpOverUsb}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>Auto-Read IP &amp; Arm TCP/IP over USB</span>
            </button>
          </div>

          {livePairStatus && (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 font-mono text-xs text-blue-800">
              {livePairStatus}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
            <div>
              <label className="text-slate-600 font-sans font-semibold block mb-1">Device LAN IP</label>
              <input
                type="text"
                value={pairIp}
                onChange={(e) => setPairIp(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border bg-slate-50 border-slate-300 text-slate-900"
              />
            </div>
            <div>
              <label className="text-slate-600 font-sans font-semibold block mb-1">Pairing Port</label>
              <input
                type="text"
                value={pairPort}
                onChange={(e) => setPairPort(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border bg-slate-50 border-slate-300 text-slate-900"
              />
            </div>
            <div>
              <label className="text-slate-600 font-sans font-semibold block mb-1">6-Digit Pairing Code</label>
              <input
                type="text"
                maxLength={6}
                value={pairCode}
                onChange={(e) => setPairCode(e.target.value.replace(/\D/g, ''))}
                className="w-full px-3 py-2 rounded-lg border bg-slate-50 border-slate-300 text-slate-900"
              />
            </div>
            <div>
              <label className="text-slate-600 font-sans font-semibold block mb-1">ADB Connect Port</label>
              <input
                type="text"
                value={connectPort}
                onChange={(e) => setConnectPort(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border bg-slate-50 border-slate-300 text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">Step 1 · Wireless TLS Pairing Sequence</span>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText(`adb pair ${pairIp}:${pairPort} ${pairCode}`, 'pair_cmd')
                  }
                  className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-medium flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'pair_cmd' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>Copy</span>
                </button>
              </div>
              <pre className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-slate-800 overflow-x-auto">
{`adb pair ${pairIp}:${pairPort} ${pairCode}
adb connect ${pairIp}:${connectPort}
adb devices -l`}
              </pre>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">Step 2 · Classic USB-to-Wireless Bridge</span>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText(`adb tcpip ${connectPort}\nadb connect ${pairIp}:${connectPort}`, 'tcpip_cmd')
                  }
                  className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-medium flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'tcpip_cmd' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>Copy</span>
                </button>
              </div>
              <pre className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-emerald-700 overflow-x-auto">
{`adb tcpip ${connectPort}
adb connect ${pairIp}:${connectPort}
# Unplug USB cable after "connected to ${pairIp}:${connectPort}"`}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* PANEL 5: LOCAL SHELL */}
      {mode === 'local_shell' && (
        <div className="p-5 rounded-2xl border space-y-4 bg-white border-slate-200 text-slate-900 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Hardware Shell (WebUSB ADB + Host Companion Pass-Through)</h2>
              <p className="text-xs text-slate-600">
                Dispatches commands directly to attached WebUSB ADB silicon or through your Host Companion ADB server (`127.0.0.1:8765`).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-xs">
              <button
                type="button"
                onClick={() => handleDownloadTranscript('local_shell', localLogs)}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Save Log</span>
              </button>
              <button
                type="button"
                onClick={() => setLocalLogs([])}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 text-xs">
            {['help', 'adb devices -l', 'uname -a', 'id', 'getprop ro.serialno', 'settings list global'].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => executeLocalShellCommand(q)}
                className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-blue-50 border border-slate-200 font-mono text-[11px] text-blue-700 cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs space-y-3 max-h-80 overflow-y-auto">
            {localLogs.map((entry) => (
              <div key={entry.id} className="space-y-1">
                <div className="flex items-center gap-2 text-emerald-700 font-semibold">
                  <span className="text-slate-500">[{entry.transport}]</span>
                  <span>$ {entry.cmd}</span>
                </div>
                <pre className={`whitespace-pre-wrap pl-3 ${entry.isError ? 'text-rose-700' : 'text-slate-800'}`}>
                  {entry.output}
                </pre>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              executeLocalShellCommand(localCmd);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={localCmd}
              onChange={(e) => setLocalCmd(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp' && localHistory.length > 0) {
                  e.preventDefault();
                  const next = Math.min(localHistIdx + 1, localHistory.length - 1);
                  setLocalHistIdx(next);
                  setLocalCmd(localHistory[next]);
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  const next = localHistIdx - 1;
                  if (next < 0) {
                    setLocalHistIdx(-1);
                    setLocalCmd('');
                  } else {
                    setLocalHistIdx(next);
                    setLocalCmd(localHistory[next]);
                  }
                }
              }}
              placeholder="Enter local shell or Android command (e.g. adb devices -l, getprop ro.frp.pst)..."
              className="flex-1 px-3.5 py-2 rounded-lg bg-slate-50 border border-slate-300 font-mono text-xs text-slate-900 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Run
            </button>
          </form>
        </div>
      )}

      {/* PANEL 6: WEB SHELL (DIRECT BROWSER WEBUSB ADB TTY) */}
      {mode === 'web_shell' && (
        <div className="p-5 rounded-2xl border space-y-4 bg-white border-slate-200 text-slate-900 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Web Shell (Direct Browser WebUSB `adb shell` TTY)</h2>
              <p className="text-xs text-slate-600">
                Streams raw shell commands straight from Chrome/Edge into the plugged Android handset&apos;s `adbd` socket over USB 2.0/3.0 without any local host binaries.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-xs">
              <button
                type="button"
                onClick={handlePairWebUsbAdb}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Usb className="w-3.5 h-3.5" />
                <span>{adbConnected ? 'USB Ready' : 'Pair USB'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadTranscript('web_shell_usb', webShellLogs)}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export</span>
              </button>
            </div>
          </div>

          {/* 1-Click Live Silicon Probes */}
          <div className="flex flex-wrap gap-1.5 text-xs">
            {[
              'getprop ro.serialno',
              'getprop ro.product.model',
              'getprop ro.frp.pst',
              'getprop ro.boot.flash.locked',
              'dpm list-owners',
              'dumpsys persistent_data_block | head -n 20',
              'pm list packages -3',
              'dumpsys battery',
              'ip addr show wlan0',
              'logcat -d -t 40',
            ].map((cmd) => (
              <button
                key={cmd}
                type="button"
                disabled={webShellRunning}
                onClick={() => executeWebShellCommand(cmd)}
                className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-emerald-50 border border-slate-200 font-mono text-[11px] text-emerald-700 cursor-pointer disabled:opacity-50"
              >
                {cmd}
              </button>
            ))}
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs space-y-3 min-h-[220px] max-h-96 overflow-y-auto">
            {webShellLogs.length === 0 ? (
              <div className="text-slate-500">
                Web Shell ready. Pair a USB Debugging handset above and click any probe chip or enter an `adb shell` command below.
              </div>
            ) : (
              webShellLogs.map((entry) => (
                <div key={entry.id} className="space-y-1">
                  <div className="text-blue-700 font-semibold">
                    [{entry.timestamp}] $ adb shell {entry.cmd}
                  </div>
                  <pre className={`whitespace-pre-wrap pl-3 ${entry.isError ? 'text-rose-700' : 'text-slate-800'}`}>
                    {entry.output}
                  </pre>
                </div>
              ))
            )}
            <div ref={webShellEndRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              executeWebShellCommand(webShellCmd);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={webShellCmd}
              onChange={(e) => setWebShellCmd(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp' && webShellHistory.length > 0) {
                  e.preventDefault();
                  const next = Math.min(webShellHistIdx + 1, webShellHistory.length - 1);
                  setWebShellHistIdx(next);
                  setWebShellCmd(webShellHistory[next]);
                }
              }}
              placeholder="Enter Android shell command (e.g. dumpsys device_policy | head -n 40)..."
              className="flex-1 px-3.5 py-2 rounded-lg bg-slate-50 border border-slate-300 font-mono text-xs text-slate-900 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={webShellRunning}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {webShellRunning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>Execute</span>
            </button>
          </form>
        </div>
      )}

      {/* PANEL 7: SHELLADB (SCRIPTED MULTI-COMMAND AUTOMATION RUNNER) */}
      {mode === 'shell_adb' && (
        <div className="p-5 rounded-2xl border space-y-4 bg-white border-slate-200 text-slate-900 shadow-sm">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">ShellADB Multi-Command Pipeline &amp; Script Runner</h2>
              <p className="text-xs text-slate-600">
                Author and sequentially execute multi-line `shelladb` scripts over live WebUSB ADB (with automatic host `.sh` script export and SHA-256 execution seal).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
              <button
                type="button"
                onClick={() => {
                  const sh = `#!/usr/bin/env bash\nTARGET="${customOrDefaultSerial()}"\n${shellAdbScript
                    .split(/\r?\n/)
                    .map((l) => l.trim())
                    .filter((l) => l && !l.startsWith('#'))
                    .map((l) => `adb -s "$TARGET" shell ${l.replace(/^adb\s+shell\s+/i, '')}`)
                    .join('\n')}\n`;
                  const blob = new Blob([sh], { type: 'text/x-shellscript' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `shelladb_${selectedProfile.id}.sh`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export .SH</span>
              </button>
              <button
                type="button"
                disabled={isRunningShellAdb}
                onClick={handleRunShellAdbBatch}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {isRunningShellAdb ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                <span>{adbConnected ? 'Execute ShellADB on USB' : 'Execute ShellADB on Hardware'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-slate-600 font-semibold">
                <span>ShellADB Script Buffer</span>
                <button
                  type="button"
                  onClick={() =>
                    setShellAdbScript(
                      `# Full OOBE Exit & FRP Telemetry Audit\nsvc power stayon true\nsettings put global device_provisioned 1\nsettings put secure user_setup_complete 1\nam force-stop ${selectedProfile.setupPackage}\ngetprop ro.frp.pst\ndpm list-owners`
                    )
                  }
                  className="text-blue-600 hover:underline cursor-pointer"
                >
                  Load OOBE + FRP Preset
                </button>
              </div>
              <textarea
                rows={11}
                value={shellAdbScript}
                onChange={(e) => setShellAdbScript(e.target.value)}
                className="w-full p-3.5 rounded-xl bg-slate-50 border border-slate-300 font-mono text-[11px] text-slate-900 leading-relaxed focus:outline-none focus:border-emerald-600"
              />
            </div>

            <div className="space-y-2">
              <span className="text-slate-600 font-semibold block">Sequential Pipeline Output</span>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] space-y-2.5 h-[230px] overflow-y-auto">
                {shellAdbLogs.length === 0 ? (
                  <div className="text-slate-500">
                    Pair a WebUSB ADB phone or start Host Companion, then click Execute ShellADB to run every line sequentially.
                  </div>
                ) : (
                  shellAdbLogs.map((r, i) => (
                    <div key={i} className="space-y-0.5">
                      <div className="text-blue-700 font-semibold">
                        [{r.mode}] $ {r.cmd}
                      </div>
                      <pre className="text-slate-800 whitespace-pre-wrap pl-3">{r.output}</pre>
                    </div>
                  ))
                )}
              </div>
              {shellAdbReceipt && (
                <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 font-mono text-[10px] text-emerald-700 break-all flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>SHA-256 Transcript Seal: {shellAdbReceipt}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PANEL 8: MOBILE THREAT POSTURE AUDITOR (OVERLAY, USB/PHYSICAL, ZERO-CLICK READINESS) */}
      {mode === 'threat_audit' && (
        <div className="p-5 rounded-2xl border space-y-5 bg-white border-slate-200 text-slate-900 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">
                Mobile Threat Posture Auditor — Overlay · USB/Physical · Zero-Click Readiness
              </h2>
              <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
                Runs read-only WebUSB ADB probes against Android silicon to detect active <code>SYSTEM_ALERT_WINDOW</code> / Accessibility overlay risks, left-open ADB &amp; AOAP USB exposure, and stale OS security patches / unlocked Verified Boot states.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
              <button
                type="button"
                disabled={isRunningThreatAudit}
                onClick={() => handleRunThreatPostureAudit()}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isRunningThreatAudit ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5" />
                )}
                <span>Run Live Hardware Audit</span>
              </button>
            </div>
          </div>

          {threatAuditStatus && (
            <div className="px-3.5 py-2 rounded-lg bg-blue-50 border border-blue-200 font-mono text-xs text-blue-800">
              {threatAuditStatus}
            </div>
          )}

          {threatReport ? (
            <div className="space-y-4">
              {/* Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <span className="text-[11px] text-slate-500 block">Overall Posture Score</span>
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`text-2xl font-extrabold ${
                        threatReport.overallScore >= 85
                          ? 'text-emerald-700'
                          : threatReport.overallScore >= 60
                          ? 'text-amber-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {threatReport.overallScore}/100
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {threatReport.executionMode === 'LIVE_USB_SILICON' ? 'LIVE USB SILICON' : 'OFFLINE BASELINE'}
                    </span>
                  </div>
                </div>

                {(
                  [
                    { key: 'overlay' as ThreatCategoryId, title: '1. Overlay & Accessibility' },
                    { key: 'usb_physical' as ThreatCategoryId, title: '2. USB & Physical Access' },
                    { key: 'zero_click' as ThreatCategoryId, title: '3. Remote Zero-Click & Patch' },
                  ] as const
                ).map((cat) => {
                  const st = threatReport.categoryStatus[cat.key];
                  return (
                    <div key={cat.key} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                      <span className="text-[11px] text-slate-500 block">{cat.title}</span>
                      <div
                        className={`text-lg font-extrabold ${
                          st === 'PASS' ? 'text-emerald-700' : st === 'WARN' ? 'text-amber-700' : 'text-rose-700'
                        }`}
                      >
                        {st}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Remediation & Export Bar */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs font-mono">
                <div className="text-[11px] text-slate-600 break-all">
                  SHA-256 Posture Digest: <span className="text-emerald-700 font-semibold">{threatReport.reportSha256}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setShellAdbScript(
                        `# Mobile Threat Hardening Remediation (${threatReport.deviceModel})\n${threatReport.remediationScript}`
                      );
                      handleSelectMode('shell_adb');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Open Remediation in ShellADB</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(threatReport, null, 2)], {
                        type: 'application/json',
                      });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `Mobile_Threat_Posture_${Date.now()}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Audit JSON</span>
                  </button>
                </div>
              </div>

              {/* Detailed Findings */}
              <div className="space-y-2.5">
                {threatReport.findings.map((f) => (
                  <div
                    key={f.id}
                    className={`p-4 rounded-xl border text-xs space-y-1.5 ${
                      f.severity === 'CRITICAL'
                        ? 'bg-rose-50 border-rose-200'
                        : f.severity === 'WARN'
                        ? 'bg-amber-50 border-amber-200'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        {f.severity === 'PASS' ? (
                          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <AlertTriangle
                            className={`w-4 h-4 shrink-0 ${
                              f.severity === 'CRITICAL' ? 'text-rose-600' : 'text-amber-600'
                            }`}
                          />
                        )}
                        <span>{f.title}</span>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-bold ${
                          f.severity === 'PASS'
                            ? 'text-emerald-700'
                            : f.severity === 'CRITICAL'
                            ? 'text-rose-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {f.severity}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-blue-700">
                      Observed: {f.observedValue}
                    </div>
                    <p className="text-slate-600 leading-relaxed">{f.explanation}</p>
                    {f.remediationCmd && (
                      <div className="pt-1 flex items-center justify-between gap-2 font-mono text-[11px] bg-white px-3 py-1.5 rounded-lg border border-slate-200">
                        <span className="text-emerald-700 truncate">$ adb shell {f.remediationCmd}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyText(`adb shell ${f.remediationCmd}`, f.id)}
                          className="text-slate-700 hover:text-slate-900 shrink-0 cursor-pointer flex items-center gap-1"
                        >
                          {copiedId === f.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                          <span>Copy</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-8 rounded-xl bg-slate-50 border border-slate-200 text-center space-y-2 text-xs text-slate-600">
              <ShieldAlert className="w-8 h-8 mx-auto text-slate-400" />
              <div className="font-semibold text-slate-900">
                Ready to Audit Overlay, USB/Physical, and Zero-Click Threat Posture
              </div>
              <p className="max-w-lg mx-auto">
                Pair a physical Android phone via WebUSB or Host Companion ADB and click &ldquo;Run Live Hardware Audit&rdquo; to inspect real silicon security state.
              </p>
            </div>
          )}

          {/* Saved Threat Posture Audit History (Signed-in Cloud Persistence) */}
          {user && savedPostureAudits.length > 0 && (
            <div className="pt-3 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-900">
                  Saved Device Threat Posture Audits ({savedPostureAudits.length})
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {savedPostureAudits.slice(0, 6).map((audit) => (
                  <div
                    key={audit.id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => setThreatReport(audit)}
                      className="text-left min-w-0 flex-1 cursor-pointer hover:text-blue-600 transition-colors"
                    >
                      <div className="font-semibold text-slate-900 truncate">
                        {audit.deviceModel}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        Score {audit.overallScore}/100 · {audit.auditedAtIso.slice(0, 10)}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void deletePostureAuditReport(audit.id)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                      title="Delete saved audit"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
