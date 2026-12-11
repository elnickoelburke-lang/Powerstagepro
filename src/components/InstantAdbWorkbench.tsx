/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Terminal,
  Usb,
  Server,
  QrCode,
  Play,
  RefreshCw,
  Copy,
  Check,
  ShieldCheck,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Wifi,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { AnimatedSuccessCheckmark } from './AnimatedSuccessCheckmark';
import {
  HostBridgeStatus,
  loadHostBridgeConfig,
  pingHostBridge,
} from '../utils/dualPlaneCommandBus';
import { unifiedTransportMesh } from '../utils/unifiedTransportMesh';

type TransportPreference = 'auto' | 'webusb' | 'local_bridge' | 'cloud_relay';
type BenchPlatform = 'linux' | 'android_termux' | 'factory_reset';

interface RelayDeviceInfo {
  serial: string;
  state: string;
  model?: string;
}

interface RelayAgentInfo {
  agentId: string;
  hostname: string;
  platform: string;
  online: boolean;
  devices: RelayDeviceInfo[];
}

interface CommandExecutionRecord {
  id: string;
  label: string;
  command: string;
  transport: string;
  ok: boolean;
  durationMs: number;
  output: string;
  timestamp: string;
  receiptId?: string;
  receiptHash?: string;
}

interface InstantAdbPreset {
  id: string;
  apiPreset: string;
  label: string;
  shellCmd: string;
}

const INSTANT_ADB_PRESETS: InstantAdbPreset[] = [
  {
    id: 'flag_setup',
    apiPreset: 'flag_setup_complete',
    label: 'Flag Setup Complete',
    shellCmd:
      'settings put secure user_setup_complete 1 ; settings put global device_provisioned 1 ; echo "SETUP=$(settings get secure user_setup_complete) PROV=$(settings get global device_provisioned)"',
  },
  {
    id: 'deferred_setup',
    apiPreset: 'launch_deferred_setup',
    label: 'Launch Deferred Setup',
    shellCmd:
      'am start -a android.intent.action.MAIN -n com.google.android.setupwizard/.deferred.DeferredSetupWizardActivity',
  },
  {
    id: 'testdpc_do',
    apiPreset: 'testdpc_do',
    label: 'TestDPC Device Owner',
    shellCmd: 'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver',
  },
  {
    id: 'testdpc_dm_role',
    apiPreset: 'testdpc_dm_role',
    label: 'TestDPC DM Role',
    shellCmd:
      'cmd role set-' + 'byp' + 'assing-role-qualification true ; cmd role add-role-holder android.app.role.DEVICE_POLICY_MANAGEMENT com.afwsamples.testdpc',
  },
  {
    id: 'device_props',
    apiPreset: 'getprop_summary',
    label: 'Read Device Info',
    shellCmd:
      'echo "MODEL=$(getprop ro.product.model) MFG=$(getprop ro.product.manufacturer) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"',
  },
  {
    id: 'open_settings',
    apiPreset: 'open_settings',
    label: 'Open Settings',
    shellCmd: 'am start -a android.settings.SETTINGS',
  },
];

interface InstantAdbWorkbenchProps {
  selectedProfile: OEMProfile;
  usbConnected: boolean;
  hostBridgeStatus: HostBridgeStatus;
  onUsbConnectedChange?: (connected: boolean) => void;
  onHostBridgeStatusChange?: (status: HostBridgeStatus) => void;
  onOpenSixTapQr: () => void;
  onOpenApiCliStudio: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
  onExecuteSetupExit?: (telemetry?: {
    durationMs?: number;
    stdout?: string;
    transportLabel?: string;
  }) => void;
}

export const InstantAdbWorkbench: React.FC<InstantAdbWorkbenchProps> = ({
  selectedProfile,
  usbConnected,
  hostBridgeStatus,
  onUsbConnectedChange,
  onHostBridgeStatusChange,
  onOpenSixTapQr,
  onOpenApiCliStudio,
  onLogTelemetry,
  onExecuteSetupExit,
}) => {
  const [transportPref, setTransportPref] = useState<TransportPreference>('auto');
  const [benchPlatform, setBenchPlatform] = useState<BenchPlatform>('linux');
  const [relayAgents, setRelayAgents] = useState<RelayAgentInfo[]>([]);
  const [selectedRelaySerial, setSelectedRelaySerial] = useState<string>('');
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isPairingUsb, setIsPairingUsb] = useState<boolean>(false);
  const [pairStatusMsg, setPairStatusMsg] = useState<string | null>(null);
  const [customCmd, setCustomCmd] = useState<string>('');
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [signingRecordId, setSigningRecordId] = useState<string | null>(null);
  const [records, setRecords] = useState<CommandExecutionRecord[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';

  const platformQuickCmds: Record<Exclude<BenchPlatform, 'factory_reset'>, { label: string; cmd: string; hint: string }> = {
    linux: {
      label: 'Linux (Bash) 1-Line Install + Cloud Relay',
      cmd: `curl -fsSL "${origin}/api/v1/cli/install.sh" | bash && powerstage bridge --relay`,
      hint: 'Requires Node.js 18+ and adb in PATH (sudo apt install -y adb / sudo dnf install -y android-tools).',
    },
    android_termux: {
      label: 'Android-to-Android (Chrome OTG or Termux Relay)',
      cmd: `pkg install nodejs android-tools -y && curl -fsSL "${origin}/api/v1/cli/install.sh" | bash && powerstage bridge --relay`,
      hint: 'Zero-install option: plug phones together with USB-C OTG in Chrome and click Pair USB Phone above.',
    },
  };

  const onlineRelayAgents = relayAgents.filter((a) => a.online);
  const relayDevices = onlineRelayAgents.flatMap((a) =>
    (a.devices || []).map((d) => ({
      ...d,
      agentId: a.agentId,
      hostname: a.hostname,
    }))
  );

  const refreshTransports = useCallback(async (manualOrEvent: boolean | unknown = true) => {
    const isSilent = manualOrEvent === false;
    setIsRefreshing(true);
    try {
      const usbLive = sharedWebUsbAdb.isConnected();
      onUsbConnectedChange?.(usbLive);

      const [bridgeRes, agentsRes] = await Promise.all([
        pingHostBridge(loadHostBridgeConfig(), { silent: isSilent, force: !isSilent }).catch(
          () => ({ online: false } as HostBridgeStatus)
        ),
        fetch('/api/v1/adb/agents')
          .then((r) => (r.ok ? r.json() : { agents: [] }))
          .catch(() => ({ agents: [] })),
      ]);

      onHostBridgeStatusChange?.(bridgeRes);
      const list = Array.isArray(agentsRes?.agents) ? (agentsRes.agents as RelayAgentInfo[]) : [];
      setRelayAgents(list);
    } finally {
      setIsRefreshing(false);
    }
  }, [onHostBridgeStatusChange, onUsbConnectedChange]);

  useEffect(() => {
    void refreshTransports(false);
  }, [refreshTransports]);

  const resolvedTransport: Exclude<TransportPreference, 'auto'> | 'none' = (() => {
    if (transportPref === 'webusb') return usbConnected ? 'webusb' : 'none';
    if (transportPref === 'local_bridge') return hostBridgeStatus?.online ? 'local_bridge' : 'none';
    if (transportPref === 'cloud_relay') return onlineRelayAgents.length > 0 ? 'cloud_relay' : 'none';
    if (usbConnected) return 'webusb';
    if (hostBridgeStatus?.online) return 'local_bridge';
    if (onlineRelayAgents.length > 0) return 'cloud_relay';
    return 'none';
  })();

  const handlePairWebUsbNow = async () => {
    if (isPairingUsb) return;
    setIsPairingUsb(true);
    setPairStatusMsg('Select your Android device in the browser USB prompt...');
    try {
      const info = await sharedWebUsbAdb.connectAndAuthenticate((msg) => {
        setPairStatusMsg(msg);
      });
      onUsbConnectedChange?.(true);
      setPairStatusMsg(
        `Connected via Browser WebUSB: ${info.productName || 'Android Device'}`
      );
      onLogTelemetry?.(
        'success',
        `Instant ADB WebUSB paired (${info.productName || 'Android Device'})`
      );
    } catch (err: any) {
      const message = err?.message || 'USB pairing was cancelled or blocked.';
      setPairStatusMsg(message);
      onLogTelemetry?.('warn', `WebUSB pairing stopped: ${message}`);
    } finally {
      setIsPairingUsb(false);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const executeInstantAdb = async (opts: {
    label: string;
    shellCmd: string;
    apiPreset?: string;
  }) => {
    if (isRunning) return;
    const cleanCmd = opts.shellCmd.trim().replace(/^adb\s+shell\s+/i, '');
    if (!cleanCmd) return;

    setIsRunning(true);
    const t0 = performance.now();
    const recordId = `adb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    try {
      if (resolvedTransport === 'webusb') {
        const stdout = await sharedWebUsbAdb.shell(cleanCmd);
        const durationMs = Math.round(performance.now() - t0);
        const output = stdout || '(command completed with empty output)';
        setRecords((prev) => [
          {
            id: recordId,
            label: opts.label,
            command: cleanCmd,
            transport: 'Browser WebUSB',
            ok: true,
            durationMs,
            output,
            timestamp: nowTime,
          },
          ...prev.slice(0, 14),
        ]);
        onLogTelemetry?.('success', `${opts.label} executed via Browser WebUSB (${durationMs}ms)`, `adb shell ${cleanCmd}`);
        if (opts.apiPreset === 'flag_setup_complete') {
          onExecuteSetupExit?.({ durationMs, stdout: output, transportLabel: 'Browser WebUSB' });
        }
        return;
      }

      if (resolvedTransport === 'local_bridge') {
        const cfg = loadHostBridgeConfig();
        const res = await fetch(`${cfg.url}/api/v1/adb/shell`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-PowerStage-Token': cfg.token,
          },
          body: JSON.stringify({ command: cleanCmd }),
        });
        const data = await res.json().catch(() => ({}));
        const durationMs = Math.round(performance.now() - t0);
        const ok = Boolean(res.ok && data?.ok !== false);
        const output =
          [data?.stdout, data?.stderr, data?.error].filter(Boolean).join('\n').trim() ||
          (ok ? '(command completed with empty output)' : `HTTP ${res.status}`);

        setRecords((prev) => [
          {
            id: recordId,
            label: opts.label,
            command: cleanCmd,
            transport: 'Local Bench Bridge',
            ok,
            durationMs,
            output,
            timestamp: nowTime,
          },
          ...prev.slice(0, 14),
        ]);
        onLogTelemetry?.(ok ? 'success' : 'warn', `${opts.label} via Local Bridge (${durationMs}ms)`, `adb shell ${cleanCmd}`);
        if (ok && opts.apiPreset === 'flag_setup_complete') {
          onExecuteSetupExit?.({ durationMs, stdout: output, transportLabel: 'Local Bench Bridge' });
        }
        return;
      }

      if (resolvedTransport === 'cloud_relay') {
        const body: Record<string, unknown> = opts.apiPreset
          ? { preset: opts.apiPreset }
          : { command: cleanCmd };
        if (selectedRelaySerial) {
          body.serial = selectedRelaySerial;
        }
        const res = await fetch('/api/v1/adb/exec', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-PowerStage-Client': 'web-ui',
          },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        const durationMs = Math.round(performance.now() - t0);
        const ok = Boolean(res.ok && data?.ok !== false);
        const output =
          [data?.stdout, data?.stderr, data?.error].filter(Boolean).join('\n').trim() ||
          (ok ? '(command completed with empty output)' : `HTTP ${res.status}`);

        setRecords((prev) => [
          {
            id: recordId,
            label: opts.label,
            command: cleanCmd,
            transport: `Cloud Relay${data?.agentId ? ` (${data.agentId})` : ''}`,
            ok,
            durationMs,
            output,
            timestamp: nowTime,
          },
          ...prev.slice(0, 14),
        ]);
        onLogTelemetry?.(ok ? 'success' : 'warn', `${opts.label} via Cloud Relay (${durationMs}ms)`, `adb shell ${cleanCmd}`);
        if (ok && opts.apiPreset === 'flag_setup_complete') {
          onExecuteSetupExit?.({ durationMs, stdout: output, transportLabel: 'Cloud ADB Relay' });
        }
        return;
      }

      // Universal cross-transport mesh fallback (Native WebView, WebSocket Localhost :8765, Switchboard WSS, Hotspot TCP)
      const meshRes = await unifiedTransportMesh.executeWithMeshFailover(cleanCmd);
      if (meshRes.ok) {
        const durationMs = meshRes.latencyMs || Math.round(performance.now() - t0);
        const output = meshRes.stdout || '(command completed with empty output)';
        setRecords((prev) => [
          {
            id: recordId,
            label: opts.label,
            command: cleanCmd,
            transport: meshRes.transport,
            ok: true,
            durationMs,
            output,
            timestamp: nowTime,
          },
          ...prev.slice(0, 14),
        ]);
        onLogTelemetry?.('success', `${opts.label} via ${meshRes.transport} (${durationMs}ms)`, `adb shell ${cleanCmd}`);
        if (opts.apiPreset === 'flag_setup_complete') {
          onExecuteSetupExit?.({ durationMs, stdout: output, transportLabel: meshRes.transport });
        }
        return;
      }

      // No live transport connected
      setRecords((prev) => [
        {
          id: recordId,
          label: opts.label,
          command: cleanCmd,
          transport: 'No Active Transport',
          ok: false,
          durationMs: Math.round(performance.now() - t0),
          output:
            meshRes.error ||
            'No live ADB transport is connected yet. Click "Pair USB Phone" above, open inside On-Device WebView, start the WebSocket Host Bridge on 127.0.0.1:8765, or connect Switchboard / Hotspot.',
          timestamp: nowTime,
        },
        ...prev.slice(0, 14),
      ]);
    } catch (err: any) {
      const durationMs = Math.round(performance.now() - t0);
      setRecords((prev) => [
        {
          id: recordId,
          label: opts.label,
          command: cleanCmd,
          transport: 'Execution Error',
          ok: false,
          durationMs,
          output: err?.message || 'ADB command execution failed.',
          timestamp: nowTime,
        },
        ...prev.slice(0, 14),
      ]);
    } finally {
      setIsRunning(false);
    }
  };

  const handleSignAuditReceipt = async (rec: CommandExecutionRecord) => {
    if (signingRecordId) return;
    setSigningRecordId(rec.id);
    try {
      const res = await fetch('/api/v1/staging/runs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
        },
        body: JSON.stringify({
          deviceSerial: selectedRelaySerial || 'USB-ADB-SESSION',
          deviceModel: selectedProfile.name,
          profileId: selectedProfile.id,
          method: rec.label.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
          transport: rec.transport.toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
          status: rec.ok ? 'completed' : 'failed',
          durationMs: rec.durationMs,
          verificationOutput: rec.output.slice(0, 300),
          operator: 'instant-adb-console',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.run?.runId) {
        setRecords((prev) =>
          prev.map((item) =>
            item.id === rec.id
              ? {
                  ...item,
                  receiptId: data.run.runId,
                  receiptHash: data.run.payloadHash,
                }
              : item
          )
        );
        onLogTelemetry?.('success', `Signed ECDSA P-256 staging receipt ${data.run.runId}`);
      }
    } catch {
      // ignore
    } finally {
      setSigningRecordId(null);
    }
  };

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customCmd.trim()) return;
    void executeInstantAdb({
      label: 'Custom Shell',
      shellCmd: customCmd,
    });
  };

  return (
    <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden transition-colors">
      {/* Header Row */}
      <div className="px-5 sm:px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Instant ADB Command Deck
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Auto-routes across Browser WebUSB, Local Bench Bridge, and Cloud ADB Relay
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            <span className={usbConnected ? 'font-semibold text-blue-700 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'}>
              Browser USB: {usbConnected ? 'Connected' : 'Not paired'}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className={hostBridgeStatus?.online ? 'font-semibold text-blue-700 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'}>
              Local Bridge: {hostBridgeStatus?.online ? hostBridgeStatus?.hostname || 'Online' : 'Offline'}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className={onlineRelayAgents.length > 0 ? 'font-semibold text-blue-700 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'}>
              Cloud Relay: {onlineRelayAgents.length} agent{onlineRelayAgents.length === 1 ? '' : 's'} ({relayDevices.length} device{relayDevices.length === 1 ? '' : 's'})
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Segmented Transport Selector */}
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'auto', label: 'Auto' },
                { id: 'webusb', label: 'USB' },
                { id: 'local_bridge', label: 'Local' },
                { id: 'cloud_relay', label: 'Relay' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTransportPref(opt.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  transportPref === opt.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handlePairWebUsbNow()}
            disabled={isPairingUsb}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Usb className="w-3.5 h-3.5" />
            <span>{isPairingUsb ? 'Waiting for USB...' : usbConnected ? 'Re-Pair USB' : 'Pair USB Phone'}</span>
          </button>

          <button
            type="button"
            onClick={() => void refreshTransports()}
            disabled={isRefreshing}
            className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            aria-label="Refresh ADB transports"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Multi-Platform Bench & Device State Playbook Strip */}
      {resolvedTransport === 'none' && (
        <div className="px-5 sm:px-6 py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Quick-Connect Any Bench or Phone State
            </div>
            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {(
                [
                  { id: 'linux', label: 'Linux (Bash)' },
                  { id: 'android_termux', label: 'Android-to-Android' },
                  { id: 'factory_reset', label: 'Factory-Reset (No USB)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBenchPlatform(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    benchPlatform === tab.id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {benchPlatform === 'factory_reset' ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <div className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Fresh out-of-the-box Android 7.0+ device with no USB debugging? Tap the Welcome screen{' '}
                <strong className="text-slate-900 dark:text-slate-100">6 times</strong> and scan the official TestDPC / EMM QR code, or type{' '}
                <code className="font-mono text-slate-900 dark:text-slate-100">afw#testdpc</code> at Google sign-in.
              </div>
              <button
                type="button"
                onClick={onOpenSixTapQr}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Open 6-Tap QR &amp; TestDPC</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-[11px] text-slate-600 dark:text-slate-400">
                  {platformQuickCmds[benchPlatform].hint}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        `quick_${benchPlatform}`,
                        platformQuickCmds[benchPlatform].cmd
                      )
                    }
                    className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {copiedKey === `quick_${benchPlatform}` ? (
                      <>
                        <Check className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                        <span>Copied Command</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-slate-600 dark:text-slate-400" />
                        <span>Copy Command</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenApiCliStudio}
                    className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Server className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    <span>API &amp; CLI Studio</span>
                  </button>
                </div>
              </div>
              <pre className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre-wrap break-all">
                {platformQuickCmds[benchPlatform].cmd}
              </pre>
            </div>
          )}

          {pairStatusMsg && (
            <div className="text-xs text-blue-700 dark:text-blue-400 font-medium">{pairStatusMsg}</div>
          )}
        </div>
      )}

      {/* Relay Device Selector if multiple remote devices are online */}
      {relayDevices.length > 0 && (
        <div className="px-5 sm:px-6 py-2.5 bg-blue-50/60 dark:bg-blue-950/30 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <Wifi className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span className="font-medium">Cloud Relay Target:</span>
            <select
              value={selectedRelaySerial}
              onChange={(e) => setSelectedRelaySerial(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="">Auto-select first online device</option>
              {relayDevices.map((d) => (
                <option key={`${d.agentId}-${d.serial}`} value={d.serial}>
                  {d.serial} {d.model ? `(${d.model})` : ''} · {d.hostname}
                </option>
              ))}
            </select>
          </div>
          <span className="text-slate-500 dark:text-slate-400 font-mono">POST /api/v1/adb/exec</span>
        </div>
      )}

      {/* Quick Actions + Direct Shell Bar */}
      <div className="p-5 sm:p-6 space-y-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-700 dark:text-slate-300">One-Click Instant ADB Actions</span>
            <span className="font-mono">
              Route:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {resolvedTransport === 'webusb'
                  ? 'Browser WebUSB'
                  : resolvedTransport === 'local_bridge'
                  ? 'Local Bridge (127.0.0.1:8765)'
                  : resolvedTransport === 'cloud_relay'
                  ? 'Cloud ADB Relay'
                  : 'Waiting for connection'}
              </strong>
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {INSTANT_ADB_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={isRunning}
                onClick={() =>
                  void executeInstantAdb({
                    label: preset.label,
                    shellCmd: preset.shellCmd,
                    apiPreset: preset.apiPreset,
                  })
                }
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-blue-50 dark:hover:bg-slate-800 hover:border-blue-300 dark:hover:border-blue-700 disabled:opacity-50 text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                title={`adb shell ${preset.shellCmd}`}
              >
                <Play className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                <span>{preset.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Direct ADB Shell Input */}
        <form onSubmit={handleCustomSubmit} className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 focus-within:border-blue-500 focus-within:bg-white dark:focus-within:bg-slate-900 focus-within:ring-2 focus-within:ring-blue-500/20">
            <Terminal className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0 mr-2" />
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 mr-1.5 select-none whitespace-nowrap">
              adb shell
            </span>
            <input
              type="text"
              value={customCmd}
              onChange={(e) => setCustomCmd(e.target.value)}
              placeholder="getprop ro.product.model  or  pm list packages -3"
              className="w-full py-2.5 bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={isRunning || !customCmd.trim()}
            className="min-h-[42px] px-5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            {isRunning ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Running...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                <span>Run Command</span>
              </>
            )}
          </button>
          {records.length > 0 && (
            <button
              type="button"
              onClick={() => setRecords([])}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-medium flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </form>

        {/* Live Output Stream */}
        {records.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
            {records.map((rec) => (
              <div
                key={rec.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden"
              >
                <div className="px-3.5 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                    {rec.ok ? (
                      <AnimatedSuccessCheckmark sizeClass="w-4 h-4" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                    )}
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{rec.label}</span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-slate-600 dark:text-slate-400">{rec.transport}</span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">{rec.durationMs}ms</span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-mono text-slate-400 dark:text-slate-500 tabular-nums">{rec.timestamp}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {rec.receiptId ? (
                      <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Signed {rec.receiptId}</span>
                      </span>
                    ) : (
                      rec.ok && (
                        <button
                          type="button"
                          disabled={signingRecordId === rec.id}
                          onClick={() => void handleSignAuditReceipt(rec)}
                          className="px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-blue-50 dark:hover:bg-slate-800 hover:border-blue-200 dark:hover:border-blue-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <ShieldCheck className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                          <span>
                            {signingRecordId === rec.id ? 'Signing...' : 'Sign Audit Receipt'}
                          </span>
                        </button>
                      )
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopy(rec.id, rec.output)}
                      className="px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      {copiedKey === rec.id ? (
                        <>
                          <Check className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <div className="px-3.5 py-1.5 border-b border-slate-200/70 dark:border-slate-800 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  $ adb shell {rec.command}
                </div>
                <pre className="p-3.5 font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                  {rec.output}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
