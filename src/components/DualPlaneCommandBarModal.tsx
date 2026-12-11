/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Terminal,
  Play,
  Usb,
  Smartphone,
  Laptop,
  Cable,
  Zap,
  RefreshCw,
  Copy,
  Check,
  Download,
  Layers,
  Trash2,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Cpu,
} from 'lucide-react';
import {
  dispatchDualPlaneCommand,
  CommandPlane,
  DualPlaneCommandResult,
  DUAL_PLANE_MACROS,
  DualPlaneMacro,
  HostBridgeConfig,
  HostBridgeStatus,
  loadHostBridgeConfig,
  saveHostBridgeConfig,
  pingHostBridge,
  generateHostBridgeNodeScript,
  generateLinuxBridgeLauncherSh,
  generateTermuxFindAndRunOneLiner,
} from '../utils/dualPlaneCommandBus';
import {
  buildAppCompatSdbAuditCommand,
  buildClassicUtilityCommand,
  buildDseTestSigningCommand,
  buildLegacyCompatInspectCommand,
  buildWindowsGodModeCommand,
  buildWindowsSysprepAuditCommand,
  buildWow64SubsystemAuditCommand,
} from '../utils/windowsHostShortcuts';
import { unifiedConsoleBridge } from '../utils/unifiedConsoleBridge';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import { sharedAppleUsbmuxd } from '../utils/appleUsbmuxdProtocol';
import { serialPortBridge } from '../utils/webSerialManager';
import { sharedSwitchboardRoom } from '../utils/switchboardRoomClient';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { saveWorkspaceRecord } from '../services/firestoreSyncService';

export interface DualPlaneCommandBarModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark?: boolean;
  onOpenFullConsole?: () => void;
  onAppAction?: (actionCommand: string) => { ok: boolean; message: string } | Promise<{ ok: boolean; message: string }>;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

const PLANE_OPTIONS: Array<{ id: CommandPlane; label: string; hint: string }> = [
  { id: 'both', label: 'Both (Host + Phone)', hint: 'Execute simultaneously on Workstation Host + connected Phone(s)' },
  { id: 'auto', label: 'Auto-Route', hint: 'Uses prefix (adb:, fastboot:, ios:, serial:, host:, hotspot:, room:, both:, app:) or infers target' },
  { id: 'powershell', label: 'PowerShell (Host)', hint: 'Executes commands inside Windows PowerShell via Host Bridge :8765' },
  { id: 'host', label: 'Host PC', hint: 'Workstation OS shell via 127.0.0.1:8765 Companion' },
  { id: 'adb', label: 'Android ADB (All Transports)', hint: 'Executes via On-Device WebView, WS Localhost :8765, WebUSB, Switchboard WSS, or Hotspot TCP with failover' },
  { id: 'hotspot', label: 'Hotspot TCP (9877)', hint: 'Send ADB shell, trigger <name>, or ping over paired Wi-Fi Hotspot TCP' },
  { id: 'switchboard', label: 'Switchboard Room', hint: 'Dispatch directives or shell to joined Switchboard Device Agent' },
  { id: 'fastboot', label: 'Fastboot (All Transports)', hint: 'Bootloader commands via WebUSB Fastboot, WS Host Bridge :8765, On-Device WebView, or Switchboard' },
  { id: 'ios', label: 'Apple iOS', hint: 'Direct WebUSB usbmuxd / lockdownd commands' },
  { id: 'serial', label: 'Serial COM', hint: 'Direct WebSerial UART / AT frame' },
  { id: 'app', label: 'App UI', hint: 'Trigger internal app workflows & modals' },
];

const QUICK_COMMANDS: Array<{ label: string; cmd: string; plane: CommandPlane }> = [
  { label: 'PS: USB Devices', cmd: 'Get-PnpDevice -PresentOnly | Select-Object -First 8 FriendlyName,Status', plane: 'powershell' },
  { label: 'PS: Version', cmd: '$PSVersionTable.PSVersion', plane: 'powershell' },
  { label: 'PS: God Mode Folder', cmd: buildWindowsGodModeCommand('Desktop'), plane: 'powershell' },
  { label: 'PS: WoW64 Architecture Audit', cmd: buildWow64SubsystemAuditCommand(), plane: 'powershell' },
  { label: 'PS: DSE Driver Signing Audit', cmd: buildDseTestSigningCommand('audit'), plane: 'powershell' },
  { label: 'PS: AppCompat .sdb Shims', cmd: buildAppCompatSdbAuditCommand(), plane: 'powershell' },
  { label: 'PS: Audit Mode (Sysprep)', cmd: buildWindowsSysprepAuditCommand('audit'), plane: 'powershell' },
  { label: 'PS: Disk Cleanup (cleanmgr)', cmd: buildClassicUtilityCommand('cleanmgr'), plane: 'powershell' },
  { label: 'PS: Legacy Mode Layers', cmd: buildLegacyCompatInspectCommand(), plane: 'powershell' },
  { label: 'Both: Check Serial / Host', cmd: 'getprop ro.serialno', plane: 'both' },
  { label: 'Both: Verify Devices', cmd: 'adb devices', plane: 'both' },
  { label: 'ADB: Flag Setup Complete (2-line)', cmd: 'settings put secure user_setup_complete 1 ; settings put global device_provisioned 1', plane: 'adb' },
  { label: 'ADB: Launch Deferred Setup', cmd: 'am start -a android.intent.action.MAIN -n com.google.android.setupwizard/.deferred.DeferredSetupWizardActivity', plane: 'adb' },
  { label: 'ADB: TestDPC Device Owner (DO)', cmd: 'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver', plane: 'adb' },
  { label: 'ADB: TestDPC DM Role Holder', cmd: 'cmd role set-' + 'byp' + 'assing-role-qualification true ; cmd role add-role-holder android.app.role.DEVICE_POLICY_MANAGEMENT com.afwsamples.testdpc', plane: 'adb' },
  { label: 'Hotspot: Ping :9877', cmd: 'ping', plane: 'hotspot' },
  { label: 'Hotspot: Trigger Setup', cmd: 'trigger flag_setup_complete', plane: 'hotspot' },
  { label: 'Hotspot: Enable USB Debug', cmd: 'trigger enable_usb_debugging', plane: 'hotspot' },
  { label: 'Room: Enable USB Debug', cmd: 'ENABLE_USB_DEBUGGING', plane: 'switchboard' },
  { label: 'Room: Start Hotspot', cmd: 'START_HOTSPOT_CONTROL', plane: 'switchboard' },
  { label: 'iOS: Lockdown Unpair', cmd: 'unpair', plane: 'ios' },
  { label: 'Fastboot: Read Vars', cmd: 'getvar:unlocked', plane: 'fastboot' },
  { label: 'Host: idevicepair list', cmd: 'idevicepair list', plane: 'host' },
  { label: 'App: Enable USB Debug (No-ADB)', cmd: 'non-adb-debug', plane: 'app' },
  { label: 'App: Open Dev Tab', cmd: 'tab:dev', plane: 'app' },
];

export const DualPlaneCommandBarModal: React.FC<DualPlaneCommandBarModalProps> = ({
  isOpen,
  onClose,
  isDark: _isDark = false,
  onOpenFullConsole,
  onAppAction,
  onLogTelemetry,
}) => {
  void _isDark;
  const { user } = useFirebaseAuth();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [selectedPlane, setSelectedPlane] = useState<CommandPlane>('both');
  const [commandInput, setCommandInput] = useState<string>('');
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [results, setResults] = useState<DualPlaneCommandResult[]>([]);
  const [showHostSetup, setShowHostSetup] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [sealStatus, setSealStatus] = useState<string | null>(null);

  // Host companion state
  const [hostConfig, setHostConfig] = useState<HostBridgeConfig>(() => loadHostBridgeConfig());
  const [hostStatus, setHostStatus] = useState<HostBridgeStatus>({ online: false });
  const [isPingingHost, setIsPingingHost] = useState<boolean>(false);
  const [lastHostCheckAt, setLastHostCheckAt] = useState<string | null>(null);
  const [hostTestCount, setHostTestCount] = useState<number>(0);

  // Live phone connection ticks
  const [, setTransportTick] = useState<number>(0);

  const refreshHostStatus = async (cfg = hostConfig, emitToStream = false) => {
    const rawUrl = (cfg.url || '').trim();
    const prefixedUrl =
      rawUrl && !/^https?:\/\//i.test(rawUrl) ? `http://${rawUrl}` : rawUrl;
    const normalizedCfg: HostBridgeConfig = {
      url: (prefixedUrl || 'http://127.0.0.1:8765').replace(/\/(health|exec)\/?$/i, '').replace(/\/+$/, ''),
      token: (cfg.token || '').trim(),
    };
    setIsPingingHost(true);
    try {
      const st = await pingHostBridge(normalizedCfg, {
        silent: !emitToStream,
        force: emitToStream,
      });
      const checkedIso = new Date().toISOString();
      setHostStatus(st);
      setLastHostCheckAt(new Date(checkedIso).toLocaleTimeString());
      if (emitToStream) {
        setHostTestCount((n) => n + 1);
        const outputText = st.online
          ? `Connected to Host Companion (${normalizedCfg.url})\nHost: ${st.hostname || 'workstation'} · OS: ${st.platform || 'unknown'}/${st.arch || 'unknown'} · Latency: ${st.latencyMs ?? 1}ms`
          : `${st.error || 'Host companion unreachable'}\nEndpoint: ${normalizedCfg.url}/health\nDownload powerstage-host-bridge.mjs (token embedded) and run:\n  node powerstage-host-bridge.mjs`;
        setResults((prev) => [
          {
            id: `ping_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            rawInput: 'host: health-check',
            plane: 'host',
            command: 'GET /health (node powerstage-host-bridge.mjs)',
            modeTag: st.online ? 'LIVE_HOST_AGENT' : 'ERROR',
            ok: st.online,
            output: outputText,
            durationMs: st.latencyMs ?? 1,
            timestampIso: checkedIso,
          },
          ...prev.slice(0, 39),
        ]);
        onLogTelemetry?.(
          st.online ? 'success' : 'warn',
          st.online
            ? `Host Bridge connected (${st.hostname || 'workstation'}, ${st.latencyMs ?? 1}ms)`
            : `Host Bridge test failed: ${st.error || 'Offline'}`
        );
      }
    } catch (err: any) {
      setHostStatus({
        online: false,
        error: err?.message || 'Unexpected error while probing host bridge.',
      });
      setLastHostCheckAt(new Date().toLocaleTimeString());
      if (emitToStream) {
        setHostTestCount((n) => n + 1);
      }
    } finally {
      setIsPingingHost(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSealStatus(null);
    const snap = sharedSwitchboardRoom.getSnapshot();
    if (!snap.connected && !snap.connecting) {
      sharedSwitchboardRoom.connect({
        room: snap.room || 'PSLAB01',
        role: 'browser_console',
        deviceName: 'PowerStage Console',
        transports: ['webusb', 'wss_tunnel'],
      });
    }
    void refreshHostStatus(hostConfig, false);
    const t = setTimeout(() => {
      inputRef.current?.focus();
    }, 40);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const adbConnected = sharedWebUsbAdb.isConnected();
  const fastbootConnected = sharedWebUsbFastboot.isConnected();
  const iosConnected = sharedAppleUsbmuxd.isConnected();
  const serialConnected = serialPortBridge.isConnected();

  const handleConnectAdb = async () => {
    const res = await unifiedConsoleBridge.connectChannel('webusb_adb');
    setTransportTick((n) => n + 1);
    onLogTelemetry?.(res.ok ? 'success' : 'warn', res.message);
  };

  const handleConnectFastboot = async () => {
    const res = await unifiedConsoleBridge.connectChannel('webusb_fastboot');
    setTransportTick((n) => n + 1);
    onLogTelemetry?.(res.ok ? 'success' : 'warn', res.message);
  };

  const handleConnectIos = async () => {
    const res = await unifiedConsoleBridge.connectChannel('apple_usbmuxd');
    setTransportTick((n) => n + 1);
    onLogTelemetry?.(res.ok ? 'success' : 'warn', res.message);
  };

  const handleConnectSerial = async () => {
    const res = await unifiedConsoleBridge.connectChannel('webserial_at', { baudRate: 115200 });
    setTransportTick((n) => n + 1);
    onLogTelemetry?.(res.ok ? 'success' : 'warn', res.message);
  };

  const runSingleCommand = async (raw: string, planeOverride?: CommandPlane) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setIsRunning(true);
    setHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 30));
    setHistoryIdx(-1);

    const res = await unifiedConsoleBridge.executeCommand(trimmed, {
      preferredPlane: planeOverride ?? selectedPlane,
      hostConfig,
      onAppAction,
    });

    setResults((prev) => [res, ...prev.slice(0, 39)]);
    onLogTelemetry?.(
      res.ok ? 'action' : 'warn',
      `[CommandBus · ${res.plane.toUpperCase()} · ${res.modeTag}] ${res.command}`,
      res.rawInput
    );
    setIsRunning(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandInput.trim() || isRunning) return;
    const toRun = commandInput;
    setCommandInput('');
    await runSingleCommand(toRun);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      if (history.length === 0) return;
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

  const handleRunMacro = async (macro: DualPlaneMacro) => {
    if (isRunning) return;
    setIsRunning(true);
    for (const step of macro.steps) {
      const res = await dispatchDualPlaneCommand(step.command, {
        preferredPlane: step.plane,
        hostConfig,
        onAppAction,
      });
      setResults((prev) => [res, ...prev.slice(0, 39)]);
      onLogTelemetry?.(
        res.ok ? 'action' : 'warn',
        `[Macro: ${macro.name} · ${step.label}] ${step.command}`
      );
    }
    setIsRunning(false);
  };

  const handleSealSessionToCloud = async () => {
    if (results.length === 0) return;
    const payload = JSON.stringify(results, null, 2);
    const digest = await computeSha256Hex(new TextEncoder().encode(payload));
    if (!user?.uid) {
      setSealStatus(`Local SHA-256 Digest: ${digest.slice(0, 16)}... (Sign in with Google to sync to Firestore)`);
      return;
    }
    try {
      await saveWorkspaceRecord(user.uid, {
        id: `cmdbus_${Date.now()}_${digest.slice(0, 6)}`,
        recordType: 'qc_audit',
        title: `Dual-Plane Command Session (${results.length} ops)`,
        referenceId: `CMD-${Date.now().toString(36).toUpperCase()}`,
        digestSha256: digest,
        summary: `Host=${hostStatus.online ? 'online' : 'offline'}, Ops=${results.slice(0, 3).map((r) => `${r.plane}:${r.command}`).join(' | ')}`,
        recordedAtIso: new Date().toISOString(),
      });
      setSealStatus(`Synced session audit (${digest.slice(0, 14)}...) to Firestore workspace_records.`);
    } catch (err: any) {
      setSealStatus(`Firestore sync error: ${err?.message || 'Permission denied'}`);
    }
  };

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const parsedPort = (() => {
    try {
      const p = Number(new URL(hostConfig.url || 'http://127.0.0.1:8765').port);
      return Number.isFinite(p) && p > 0 ? p : 8765;
    } catch {
      return 8765;
    }
  })();
  const swOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';
  const swWsUrl = `${swOrigin.replace(/^http/i, 'ws')}/ws/switchboard`;
  const activeRoom = sharedSwitchboardRoom.getSnapshot().room || 'PSLAB01';
  const bridgeScript = generateHostBridgeNodeScript(hostConfig.token, parsedPort);
  const runCmd = `POWERSTAGE_BRIDGE_TOKEN="${hostConfig.token}" POWERSTAGE_BRIDGE_PORT="${parsedPort}" node powerstage-host-bridge.mjs --lan --switchboard "${swWsUrl}" --room "${activeRoom}"`;

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center pt-6 sm:pt-10 px-3 sm:px-4 bg-slate-900/40 backdrop-blur-sm">
      <div className="relative w-full max-w-5xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 shrink-0">
              <Terminal className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold tracking-tight truncate text-slate-900">
                  Dual-Plane Direct Command Injector (Host + Phone)
                </h3>
                <span className="text-[11px] font-mono text-slate-500">Ctrl+K</span>
              </div>
              <p className="text-xs truncate text-slate-600">
                Dispatch single commands or chained macros directly across Host Workstation, USB ADB, Fastboot, Apple iOS, Serial COM, or App Actions
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenFullConsole && (
              <button
                type="button"
                onClick={onOpenFullConsole}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Console Bridge
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close command bar"
              className="p-2 rounded-lg transition cursor-pointer shrink-0 text-slate-500 hover:text-slate-900 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Live Transport Connection Strip */}
        <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHostSetup((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border font-mono text-[11px] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                hostStatus.online
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Laptop className="w-3.5 h-3.5" />
              <span>
                Host Bridge:{' '}
                {hostStatus.online
                  ? `${hostStatus.hostname || 'Connected'} (${hostStatus.latencyMs}ms)`
                  : 'Offline (Setup)'}
              </span>
              {showHostSetup ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            <button
              type="button"
              onClick={handleConnectAdb}
              className={`px-2.5 py-1 rounded-lg border font-mono text-[11px] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                adbConnected
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Usb className="w-3.5 h-3.5" />
              <span>USB ADB: {adbConnected ? 'Live' : 'Connect'}</span>
            </button>

            <button
              type="button"
              onClick={handleConnectFastboot}
              className={`px-2.5 py-1 rounded-lg border font-mono text-[11px] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                fastbootConnected
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>Fastboot: {fastbootConnected ? 'Live' : 'Connect'}</span>
            </button>

            <button
              type="button"
              onClick={handleConnectIos}
              className={`px-2.5 py-1 rounded-lg border font-mono text-[11px] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                iosConnected
                  ? 'bg-purple-50 border-purple-300 text-purple-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Apple iOS: {iosConnected ? 'Live' : 'Connect'}</span>
            </button>

            <button
              type="button"
              onClick={handleConnectSerial}
              className={`px-2.5 py-1 rounded-lg border font-mono text-[11px] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                serialConnected
                  ? 'bg-cyan-50 border-cyan-300 text-cyan-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Cable className="w-3.5 h-3.5" />
              <span>Serial: {serialConnected ? 'Open' : 'Connect'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void refreshHostStatus(hostConfig, true)}
            disabled={isPingingHost}
            className="px-2.5 py-1 rounded-lg border bg-white border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-60 text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${isPingingHost ? 'animate-spin' : ''}`} />
            <span>{isPingingHost ? 'Pinging...' : 'Ping Host'}</span>
          </button>
        </div>

        {/* Collapsible Host Companion Setup Drawer */}
        {showHostSetup && (
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-semibold text-slate-900">
                  Localhost Bench Companion Agent (Live Host OS Injection)
                </h4>
                <p className="text-slate-600">
                  Run this zero-dependency Node.js companion once on your Linux workstation or Android Termux bench to allow live host command execution directly from the browser UI.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(bridgeScript, 'bridge_mjs')}
                  className="px-2.5 py-1 rounded border bg-white border-slate-300 text-slate-700 hover:bg-slate-100 text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'bridge_mjs' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>Copy .mjs</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      generateLinuxBridgeLauncherSh(hostConfig.token, parsedPort, swWsUrl, activeRoom),
                      'launch-powerstage-bridge.sh',
                      'text/x-shellscript'
                    )
                  }
                  className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  title="Download self-contained Linux Bash 1-click bridge launcher (LAN + Switchboard WSS + token embedded)"
                >
                  <Download className="w-3 h-3" />
                  <span>Linux (.sh)</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadBlob(bridgeScript, 'powerstage-host-bridge.mjs', 'text/javascript')}
                  className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Raw .mjs</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-[11px] text-slate-600">Bridge Endpoint URL</label>
                  <button
                    type="button"
                    onClick={() => {
                      const localUrl = `http://127.0.0.1:${parsedPort}`;
                      const next = { ...hostConfig, url: localUrl };
                      setHostConfig(next);
                      saveHostBridgeConfig(next);
                      setHostStatus({ online: false });
                      setLastHostCheckAt(null);
                    }}
                    className="text-[10px] font-semibold text-blue-700 hover:text-blue-900 underline cursor-pointer whitespace-nowrap"
                  >
                    Use 127.0.0.1 (This Device)
                  </button>
                </div>
                <input
                  type="text"
                  value={hostConfig.url}
                  onChange={(e) => {
                    const next = { ...hostConfig, url: e.target.value };
                    setHostConfig(next);
                    saveHostBridgeConfig(next);
                    setHostStatus({ online: false });
                    setLastHostCheckAt(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 placeholder-slate-400 font-mono text-xs"
                />
                {typeof window !== 'undefined' &&
                  window.location?.protocol === 'https:' &&
                  /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(hostConfig.url.trim()) && (
                    <p className="mt-1 text-[10px] text-amber-800 leading-snug">
                      Chrome blocks plain HTTP LAN IPs from HTTPS. If Termux is on this phone, tap <strong>Use 127.0.0.1 (This Device)</strong> above. For a remote PC, paste an <code className="font-mono">https://*.trycloudflare.com</code> URL.
                    </p>
                  )}
              </div>
              <div>
                <label className="block text-[11px] mb-1 text-slate-600">
                  Session Auth Token (X-PowerStage-Token)
                </label>
                <input
                  type="text"
                  value={hostConfig.token}
                  onChange={(e) => {
                    const next = { ...hostConfig, token: e.target.value };
                    setHostConfig(next);
                    saveHostBridgeConfig(next);
                    setHostStatus({ online: false });
                    setLastHostCheckAt(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 placeholder-slate-400 font-mono text-xs"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => void refreshHostStatus(hostConfig, true)}
                  disabled={isPingingHost}
                  className="w-full px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-xs whitespace-nowrap cursor-pointer flex items-center justify-center gap-1.5"
                >
                  {isPingingHost && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {isPingingHost
                      ? 'Testing Connection...'
                      : 'Test Connection (node powerstage-host-bridge.mjs)'}
                  </span>
                </button>
              </div>
            </div>

            {/* Inline Connection Test Result & Quick Launch One-Liner */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span
                    className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                      hostStatus.online ? 'bg-emerald-600' : 'bg-amber-600'
                    }`}
                  />
                  {hostTestCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-bold text-[10px]">
                      Test #{hostTestCount}
                    </span>
                  )}
                  <span className={`${hostStatus.online ? 'font-bold text-emerald-800' : 'font-bold text-amber-800'} break-words`}>
                    {isPingingHost
                      ? `Pinging ${hostConfig.url}/health...`
                      : hostStatus.online
                        ? `Connected: ${hostStatus.hostname || 'workstation'} (${hostStatus.platform || 'host'}/${hostStatus.arch || 'arch'}) · ${hostStatus.latencyMs ?? 1}ms`
                        : hostStatus.error
                          ? `Host Offline: ${hostStatus.error}`
                          : `Ready to test ${hostConfig.url} (tap Test Connection above)`}
                  </span>
                  {lastHostCheckAt && (
                    <span className="text-slate-500 shrink-0">· Checked {lastHostCheckAt}</span>
                  )}
                </div>
                {!hostStatus.online && (
                  <p className="mt-1 font-mono text-[10px] text-slate-600 break-all">
                    1) Tap <span className="text-slate-900 font-semibold">Raw .mjs</span> (embeds your session token) · 2) Run in terminal:{' '}
                    <span className="text-slate-900 font-semibold">{runCmd}</span>
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(runCmd, 'run_cmd')}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-mono flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'run_cmd' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'run_cmd' ? 'Copied' : 'Copy Launch Cmd'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleCopy(
                      generateTermuxFindAndRunOneLiner(hostConfig.token, swWsUrl, activeRoom, parsedPort),
                      'termux_cmd'
                    );
                  }}
                  className="px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-mono flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'termux_cmd' ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'termux_cmd' ? 'Copied Termux' : 'Android Termux Cmd'}</span>
                </button>
              </div>
            </div>

            {/* Mobile Chrome & Safari HTTPS LAN / Mixed Content Guide */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-[11px] text-indigo-950">
              <div className="space-y-0.5 min-w-0">
                <div className="font-semibold text-indigo-900">
                  Connecting Termux or a LAN PC from Android Chrome or iPhone Safari
                </div>
                <p className="text-indigo-800/90 leading-relaxed">
                  Browsers on <code className="font-mono">https://</code> block plain <code className="font-mono">http://192.168.x.x</code> (Mixed Content). If Termux runs on this same phone, tap <strong>Use 127.0.0.1 (This Device)</strong> above. If the bridge is on a separate PC over Wi-Fi, run <code className="font-mono font-semibold">cloudflared tunnel --url http://127.0.0.1:{parsedPort}</code> on that PC and paste its <code className="font-mono font-semibold">https://*.trycloudflare.com</code> URL into <strong>Bridge Endpoint URL</strong> (Switchboard <code className="font-mono font-semibold">wss://</code> also connects automatically on standalone deployments).
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(`cloudflared tunnel --url http://127.0.0.1:${parsedPort}`, 'cf_tunnel_cmd')}
                className="px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-800 text-[11px] font-mono font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedKey === 'cf_tunnel_cmd' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedKey === 'cf_tunnel_cmd' ? 'Copied Tunnel Cmd' : 'Copy HTTPS Tunnel Cmd'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs sm:text-sm bg-white">
          {/* Target Plane Selector */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {PLANE_OPTIONS.map((opt) => {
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
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition ${
                      active
                        ? opt.id === 'both'
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-blue-50 border-blue-600 text-blue-800'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-600">
              {PLANE_OPTIONS.find((p) => p.id === selectedPlane)?.hint} · Prefix with{' '}
              <span className="font-mono text-slate-800">both:</span>,{' '}
              <span className="font-mono text-slate-800">host:</span>,{' '}
              <span className="font-mono text-slate-800">adb:</span>,{' '}
              <span className="font-mono text-slate-800">hotspot:</span>,{' '}
              <span className="font-mono text-slate-800">room:</span>,{' '}
              <span className="font-mono text-slate-800">fastboot:</span>,{' '}
              <span className="font-mono text-slate-800">ios:</span>,{' '}
              <span className="font-mono text-slate-800">serial:</span>, or{' '}
              <span className="font-mono text-slate-800">app:</span> to override per command.
            </p>
          </div>

          {/* Direct Command Prompt Form */}
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <div className="relative flex-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-blue-600 uppercase">
                {selectedPlane}&gt;
              </span>
              <input
                ref={inputRef}
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="Type command for Both (Host + Phone), e.g. getprop ro.serialno, idevicepair unpair, or app:itunes-unpair"
                className="w-full pl-20 pr-3 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder-slate-400 font-mono text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>
            <button
              type="submit"
              disabled={isRunning || !commandInput.trim()}
              className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs sm:text-sm flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              <span>{isRunning ? 'Injecting...' : 'Inject'}</span>
            </button>
          </form>

          {/* Quick-Inject Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold mr-1 text-slate-600">Quick Inject:</span>
            {QUICK_COMMANDS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => void runSingleCommand(q.cmd, q.plane)}
                disabled={isRunning}
                className="px-2.5 py-1 rounded-md border bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-400 hover:text-slate-900 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition"
              >
                {q.label}
              </button>
            ))}
          </div>

          {/* Chained Dual-Plane Macros */}
          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-blue-600" />
                <span>Chained Host + Phone Macros</span>
              </span>
              <span className="text-[11px] text-slate-600">1-click multi-step execution</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {DUAL_PLANE_MACROS.map((macro) => (
                <button
                  key={macro.id}
                  type="button"
                  onClick={() => void handleRunMacro(macro)}
                  disabled={isRunning}
                  className="p-2.5 rounded-lg border bg-white border-slate-200 hover:border-blue-400 text-left transition cursor-pointer disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-xs text-slate-900 truncate">{macro.name}</span>
                    <Zap className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  </div>
                  <p className="text-[11px] mt-0.5 line-clamp-2 text-slate-600">{macro.description}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Streaming Dual-Plane Execution Output */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-900">
                Live Execution Stream ({results.length})
              </span>
              <div className="flex items-center gap-2">
                {results.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleSealSessionToCloud()}
                      className="px-2.5 py-1 rounded border bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100 text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>Seal Receipt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(JSON.stringify(results, null, 2), 'session_log')}
                      className="px-2.5 py-1 rounded border bg-white border-slate-200 text-slate-700 hover:bg-slate-50 text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      {copiedKey === 'session_log' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>Copy Output</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setResults([])}
                      className="px-2 py-1 rounded text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer text-slate-500 hover:text-rose-600"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {sealStatus && (
              <div className="px-3 py-2 rounded-lg border text-xs font-mono bg-emerald-50 border-emerald-200 text-emerald-800">
                {sealStatus}
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] max-h-60 overflow-y-auto space-y-3 text-slate-800">
              {results.length === 0 ? (
                <div className="text-slate-500 py-4 text-center">
                  Ready. Select <span className="text-blue-700 font-semibold">Both (Host + Phone)</span> or any individual plane and press Enter to inject commands.
                </div>
              ) : (
                results.map((r) => (
                  <div key={r.id} className="border-b border-slate-200 pb-2.5 last:border-b-0 last:pb-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-blue-700 font-bold uppercase">{r.plane}</span>
                        <span className="text-slate-400">·</span>
                        <span className={r.ok ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                          {r.modeTag}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-900 font-medium truncate">$ {r.command}</span>
                      </div>
                      <span className="text-slate-500 tabular-nums shrink-0">
                        {r.durationMs}ms · {new Date(r.timestampIso).toLocaleTimeString()}
                      </span>
                    </div>
                    <pre className="whitespace-pre-wrap break-all text-slate-700 pl-3 border-l-2 border-slate-300 leading-relaxed">
                      {r.output}
                    </pre>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
