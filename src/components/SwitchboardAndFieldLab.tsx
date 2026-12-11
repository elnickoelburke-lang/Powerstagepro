/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Bluetooth,
  Cable,
  Camera,
  Check,
  Copy,
  Download,
  FolderOpen,
  HardDrive,
  Laptop,
  Lock,
  Nfc,
  Play,
  Radar,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Usb,
  Wifi,
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  generateHostBridgeNodeScript,
  generateLinuxBridgeLauncherSh,
  generateTermuxBridgeLauncherSh,
  generateTermuxFindAndRunOneLiner,
  loadHostBridgeConfig,
  saveHostBridgeConfig,
} from '../utils/dualPlaneCommandBus';
import {
  HostWsSnapshot,
  sharedHostWsClient,
} from '../utils/hostWebSocketClient';
import {
  SwitchboardPeerRole,
  SwitchboardRoomSnapshot,
  sharedSwitchboardRoom,
} from '../utils/switchboardRoomClient';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { generatePowerStageAgentBundle } from '../data/powerstageAgentCode';
import { generatePocketSwitchboardBundle } from '../data/pocketSwitchboardCode';
import { SAVED_HARDWARE_PROTOTYPES } from '../data/hardwarePrototypesVault';
import { OpticalTwoWayBridgePanel } from './OpticalTwoWayBridgePanel';
import { NetworkRadarAndWolPanel } from './NetworkRadarAndWolPanel';
import { TwoWayFileExplorerPanel } from './TwoWayFileExplorerPanel';
import { BleAndHidPanel } from './BleAndHidPanel';
import { SafeScriptCliAndSecurityPanel } from './SafeScriptCliAndSecurityPanel';
import { NonAdbDebugEnablerPanel } from './NonAdbDebugEnablerPanel';
import { AnimatedSuccessCheckmark } from './AnimatedSuccessCheckmark';
import { WorkbenchIllustrationCard } from './WorkbenchIllustrationCard';

export type FieldLabSubTab =
  | 'switchboard'
  | 'radar_wol'
  | 'files'
  | 'ble_hid'
  | 'safe_cli'
  | 'agent'
  | 'pocket'
  | 'optical'
  | 'hardware_vault'
  | 'usb_debug_alt';

interface SwitchboardAndFieldLabProps {
  selectedProfile: OEMProfile;
  initialSubTab?: FieldLabSubTab;
  initialRoomRole?: SwitchboardPeerRole;
  initialRoomCode?: string;
  onOpenDevHotspotTab?: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

export const SwitchboardAndFieldLab: React.FC<SwitchboardAndFieldLabProps> = ({
  selectedProfile,
  initialSubTab = 'switchboard',
  initialRoomRole,
  initialRoomCode,
  onOpenDevHotspotTab,
  onLogTelemetry,
}) => {
  const [subTab, setSubTab] = useState<FieldLabSubTab>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  // 1. Local Host WebSocket Bridge state (ws://127.0.0.1:8765)
  const [hostConfig, setHostConfig] = useState(() => loadHostBridgeConfig());
  const [wsSnap, setWsSnap] = useState<HostWsSnapshot>(() => sharedHostWsClient.getSnapshot());
  const [selectedHostSerial, setSelectedHostSerial] = useState<string>('');
  const [hostTestCmd, setHostTestCmd] = useState<string>(
    'echo "MODEL=$(getprop ro.product.model) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned)"'
  );
  const [hostTestOutput, setHostTestOutput] = useState<string | null>(null);
  const [isRunningHostTest, setIsRunningHostTest] = useState<boolean>(false);

  // 2. Multi-Device WebSocket Room Switchboard (/ws/switchboard)
  const [roomSnap, setRoomSnap] = useState<SwitchboardRoomSnapshot>(() =>
    sharedSwitchboardRoom.getSnapshot()
  );
  const [roomCodeInput, setRoomCodeInput] = useState<string>(
    () => initialRoomCode || sharedSwitchboardRoom.getSnapshot().room
  );
  const [roleInput, setRoleInput] = useState<SwitchboardPeerRole>(
    () => initialRoomRole || 'browser_console'
  );
  const [deviceNameInput, setDeviceNameInput] = useState<string>(() =>
    initialRoomRole === 'pocket_controller'
      ? 'Pocket Switchboard Phone'
      : initialRoomRole === 'device_agent'
      ? `Target Phone (${selectedProfile.manufacturer})`
      : 'PowerStage Bench Console'
  );
  const [pocketQrDataUrl, setPocketQrDataUrl] = useState<string>('');
  const [agentQrDataUrl, setAgentQrDataUrl] = useState<string>('');

  // 3. Inside Device Agent (#2) state
  const [agentFileIdx, setAgentFileIdx] = useState<number>(0);
  const [agentDirectiveResult, setAgentDirectiveResult] = useState<string | null>(null);
  const [isSendingDirective, setIsSendingDirective] = useState<boolean>(false);

  // 4. Pocket Switchboard (#3) state
  const [pocketFileIdx, setPocketFileIdx] = useState<number>(0);
  const [otgConnected, setOtgConnected] = useState<boolean>(() => sharedWebUsbAdb.isConnected());
  const [otgStatusMsg, setOtgStatusMsg] = useState<string | null>(null);
  const [nfcWifiSsid, setNfcWifiSsid] = useState<string>('StagingBenchWiFi');
  const [nfcWifiPass, setNfcWifiPass] = useState<string>('');
  const [nfcStatusMsg, setNfcStatusMsg] = useState<string | null>(null);

  // 5. Saved Hardware Prototypes Vault
  const [protoIdx, setProtoIdx] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    const unsubHost = sharedHostWsClient.subscribe(setWsSnap);
    const unsubRoom = sharedSwitchboardRoom.subscribe(setRoomSnap);
    return () => {
      unsubHost();
      unsubRoom();
    };
  }, []);

  // Auto-select first attached USB device from Host WebSocket Companion
  useEffect(() => {
    if (wsSnap.devices.length > 0 && !selectedHostSerial) {
      setSelectedHostSerial(wsSnap.devices[0].serial);
    }
  }, [wsSnap.devices, selectedHostSerial]);

  // Register live directive handler if this browser/phone joins as device_agent or pocket_controller
  useEffect(() => {
    sharedSwitchboardRoom.setDirectiveHandler(async ({ action, payload }) => {
      if (roleInput === 'device_agent') {
        if (action === 'DEVICE_HEALTH') {
          return {
            ok: true,
            output: JSON.stringify({
              agentMode: 'Web Companion Agent',
              userAgent: navigator.userAgent.slice(0, 90),
              online: navigator.onLine,
              screen: `${window.screen.width}x${window.screen.height}`,
              profile: selectedProfile.id,
            }),
          };
        }
        return {
          ok: true,
          output: `Web Agent acknowledged "${action}" (${JSON.stringify(payload)}). For silent DPM system actions, install PowerStageAgent.apk.`,
        };
      }

      if (roleInput === 'pocket_controller') {
        if (action === 'RUN_OTG_ADB') {
          const shell = String(payload?.command || 'getprop ro.product.model');
          const res = await executeLiveAdbShell(shell);
          return {
            ok: res.ok,
            output: res.ok
              ? res.stdout || '(empty stdout)'
              : res.error || 'No live ADB transport available on Pocket Controller.',
          };
        }
        return {
          ok: true,
          output: `Pocket Controller received "${action}".`,
        };
      }

      return { ok: true, output: `Console received ${action}` };
    });

    return () => {
      sharedSwitchboardRoom.setDirectiveHandler(null);
    };
  }, [roleInput, selectedProfile.id]);

  // Auto-join switchboard room on initial load or QR scan deep-link
  useEffect(() => {
    if (initialRoomCode && initialRoomRole) {
      sharedSwitchboardRoom.connect({
        room: initialRoomCode,
        role: initialRoomRole,
        deviceName:
          initialRoomRole === 'pocket_controller'
            ? 'Pocket Controller Phone'
            : 'Target Device Web Agent',
        transports:
          initialRoomRole === 'pocket_controller'
            ? ['wifi_ws', 'webusb_otg', 'web_nfc']
            : ['wifi_ws', 'optical_qr'],
      });
    }
  }, [initialRoomCode, initialRoomRole]);

  // Generate QR codes for 1-scan phone joining
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';
  const switchboardWsUrl = `${origin.replace(/^http/, 'ws')}/ws/switchboard`;
  const activeRoomCode = (roomSnap.room || roomCodeInput || 'PSLAB01').trim().toUpperCase();

  useEffect(() => {
    const cleanRoom = roomCodeInput.trim().toUpperCase() || 'PSLAB01';
    const pocketUrl = `${origin}/?tab=switchboard&sub=pocket&role=pocket_controller&room=${encodeURIComponent(cleanRoom)}`;
    const agentUrl = `${origin}/?tab=switchboard&sub=agent&role=device_agent&room=${encodeURIComponent(cleanRoom)}`;
    void QRCode.toDataURL(pocketUrl, { width: 170, margin: 1 }).then(setPocketQrDataUrl);
    void QRCode.toDataURL(agentUrl, { width: 170, margin: 1 }).then(setAgentQrDataUrl);
  }, [origin, roomCodeInput]);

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

  const agentFiles = useMemo(
    () =>
      generatePowerStageAgentBundle({
        roomCode: activeRoomCode,
        switchboardWsUrl,
        targetWizardPackage: selectedProfile.setupPackage,
      }),
    [activeRoomCode, switchboardWsUrl, selectedProfile.setupPackage]
  );

  const pocketFiles = useMemo(() => generatePocketSwitchboardBundle(), []);

  const handleCopy = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleConnectHostWs = async () => {
    saveHostBridgeConfig(hostConfig);
    const snap = await sharedHostWsClient.connect(hostConfig.url, hostConfig.token);
    if (snap.connected && snap.authenticated) {
      onLogTelemetry?.(
        'success',
        `Host WebSocket Bridge connected (${snap.hostname} · ${snap.devices.length} USB device(s))`
      );
    } else {
      onLogTelemetry?.('warn', snap.error || 'Host WebSocket Bridge connection failed.');
    }
  };

  const handleRunHostWsTest = async () => {
    if (!hostTestCmd.trim() || isRunningHostTest) return;
    setIsRunningHostTest(true);
    try {
      const res = await sharedHostWsClient.execAdbShell(hostTestCmd, selectedHostSerial || undefined);
      const out = [res.stdout.trim(), res.stderr.trim(), res.error].filter(Boolean).join('\n');
      setHostTestOutput(out || (res.ok ? '(empty output)' : 'Failed'));
      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `Host WS ADB (${res.durationMs ?? 0}ms): ${out.slice(0, 90)}`,
        `adb shell ${hostTestCmd}`
      );
    } finally {
      setIsRunningHostTest(false);
    }
  };

  const handleSendAgentDirective = async (
    action: string,
    payload: Record<string, any> = {}
  ) => {
    setIsSendingDirective(true);
    setAgentDirectiveResult(null);
    try {
      // If a remote device_agent or pocket_controller is in the Switchboard Room, route via WebSocket Room
      const targetPeer = roomSnap.peers.find(
        (p) => p.peerId !== roomSnap.selfPeerId && (p.role === 'device_agent' || p.role === 'pocket_controller')
      );
      if (roomSnap.connected && targetPeer) {
        const res = await sharedSwitchboardRoom.sendDirective(action, payload, targetPeer.peerId);
        setAgentDirectiveResult(`[WebSocket Room -> ${targetPeer.deviceName}] ${res.output}`);
        onLogTelemetry?.(res.ok ? 'success' : 'warn', `${action} -> ${targetPeer.deviceName}: ${res.output}`);
        return;
      }

      // Otherwise map directly to local Host WS / WebUSB ADB if a phone is plugged in
      const adbMapped =
        action === 'DISMISS_SETUP'
          ? `pm disable-user --user 0 ${selectedProfile.setupPackage} 2>/dev/null || true; settings put global device_provisioned 1 && settings put secure user_setup_complete 1 && am start -a android.intent.action.MAIN -c android.intent.category.HOME`
          : action === 'LAUNCH_HOME'
          ? 'am start -a android.intent.action.MAIN -c android.intent.category.HOME'
          : action === 'APPLY_TESTDPC_POLICIES'
          ? 'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver 2>&1 || true'
          : action === 'START_HOTSPOT_CONTROL'
          ? 'am start-foreground-service -n com.powerstage.agent/.PowerStageAgentService -a com.powerstage.agent.START_HOTSPOT_CONTROL --ei port 9877 2>&1 || true'
          : action === 'HOTSPOT_STATUS'
          ? 'ip -4 -o addr show | grep -E "ap|swlan|wlan"; dumpsys wifi | grep -E "mWifiApState|SoftAp|LocalOnly" | head -n 6'
          : action === 'ENABLE_USB_DEBUGGING'
          ? 'settings put global development_settings_enabled 1 && settings put global adb_enabled 1 && echo "DEV=$(settings get global development_settings_enabled) ADB=$(settings get global adb_enabled)"'
          : action === 'REBOOT_SAFE'
          ? 'svc power reboot || reboot'
          : 'echo "MODEL=$(getprop ro.product.model) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"';

      const adbRes = await executeLiveAdbShell(adbMapped);
      if (adbRes.ok) {
        setAgentDirectiveResult(`[${adbRes.transport}] ${adbRes.stdout || 'Directive executed cleanly.'}`);
        onLogTelemetry?.('success', `${action} via ${adbRes.transport}`, adbMapped);
      } else {
        setAgentDirectiveResult(
          `No remote Device Agent joined in Room "${roomSnap.room}" yet, and no USB ADB bridge is connected. Scan the Agent QR on a second phone OR start the Host WebSocket Bridge.`
        );
      }
    } finally {
      setIsSendingDirective(false);
    }
  };

  const handlePairPocketOtg = async () => {
    setOtgStatusMsg('Opening browser USB-C OTG picker...');
    try {
      const info = await sharedWebUsbAdb.connectAndAuthenticate((m) => setOtgStatusMsg(m), true);
      setOtgConnected(true);
      const summary = `Pocket OTG paired: ${info.productName || 'Android Phone'}`;
      setOtgStatusMsg(summary);
      sharedSwitchboardRoom.updateTransports(['wifi_ws', 'webusb_otg', 'adb_live'], deviceNameInput);
      sharedSwitchboardRoom.sendTelemetry(summary, undefined, true);
      onLogTelemetry?.('success', summary);
    } catch (err: any) {
      setOtgStatusMsg(err?.message || 'USB-C OTG pairing cancelled or unsupported.');
    }
  };

  const handleWriteWebNfcTag = async () => {
    const NdefReaderCtor = (window as any).NDEFReader;
    if (!NdefReaderCtor) {
      setNfcStatusMsg(
        'Web NFC is available on Chrome for Android phones (HTTPS). On desktop, use the Kotlin NfcProvisioningBeam.kt module.'
      );
      return;
    }
    try {
      setNfcStatusMsg('Hold a blank NFC tag or factory-reset phone near the back of this phone...');
      const ndef = new NdefReaderCtor();
      const lines = [
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME=com.afwsamples.testdpc/.DeviceAdminReceiver',
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION=https://testdpc-hosted-apk.appspot.com',
        'android.app.extra.PROVISIONING_SKIP_ENCRYPTION=true',
        'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED=true',
      ];
      if (nfcWifiSsid.trim()) {
        lines.push(`android.app.extra.PROVISIONING_WIFI_SSID=${nfcWifiSsid.trim()}`);
        if (nfcWifiPass.trim()) {
          lines.push('android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE=WPA');
          lines.push(`android.app.extra.PROVISIONING_WIFI_PASSWORD=${nfcWifiPass.trim()}`);
        }
      }
      await ndef.write({
        records: [
          {
            recordType: 'mime',
            mediaType: 'application/com.android.managedprovisioning',
            data: new TextEncoder().encode(lines.join('\n') + '\n'),
          },
        ],
      });
      setNfcStatusMsg('NFC tag written! Tap it onto any factory-reset phone on the Welcome screen.');
      sharedSwitchboardRoom.sendTelemetry('NFC Provisioning Tag written cleanly', nfcWifiSsid, true);
    } catch (err: any) {
      setNfcStatusMsg(err?.message || 'NFC write cancelled.');
    }
  };

  const activeAgentFile = agentFiles[agentFileIdx] || agentFiles[0];
  const activePocketFile = pocketFiles[pocketFileIdx] || pocketFiles[0];
  const activeProto = SAVED_HARDWARE_PROTOTYPES[protoIdx] || SAVED_HARDWARE_PROTOTYPES[0];

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Header + Isometric Switchboard Schematic */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-5">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          <div className="xl:col-span-7 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                Unified Multi-Transport Communication Suite
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                WebSocket Switchboard, Device Agents &amp; Optical Bridge
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                Connect your browser directly to your computer&apos;s USB ports via WebSocket (no WebUSB limits), link two phones over Wi-Fi or USB-C OTG, beam data screen-to-camera with zero cables, and keep hardware prototypes archived for later production.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <div
                className={`px-3 py-2 rounded-xl border flex items-center gap-2 ${
                  wsSnap.connected && wsSnap.authenticated
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Laptop className="w-3.5 h-3.5" />
                <span>
                  Host WS:{' '}
                  {wsSnap.connected && wsSnap.authenticated
                    ? `${wsSnap.transportMode === 'wss_switchboard_relay' ? 'WSS Tunnel' : 'Direct WS'} (${wsSnap.devices.length} USB)`
                    : 'Offline'}
                </span>
              </div>
              <div
                className={`px-3 py-2 rounded-xl border flex items-center gap-2 ${
                  roomSnap.connected
                    ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-300'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>
                  Room: {roomSnap.connected ? `${roomSnap.room} (${roomSnap.peers.length})` : 'Not Joined'}
                </span>
              </div>
            </div>
          </div>

          <div className="xl:col-span-5">
            <WorkbenchIllustrationCard illustrationId="loopback_bridge" compact={true} className="h-full" />
          </div>
        </div>

        {/* 10 Clean Sub-Tabs */}
        <div className="flex flex-wrap gap-1.5 pt-3 border-t border-slate-100 dark:border-slate-800">
          {(
            [
              { id: 'switchboard', label: '1. WebSocket Switchboard', icon: Cable },
              { id: 'radar_wol', label: '2. Wi-Fi Radar, WOL & Nexus', icon: Radar },
              { id: 'files', label: '3. Two-Way File Explorer', icon: FolderOpen },
              { id: 'ble_hid', label: '4. Bluetooth BLE & HID Remote', icon: Bluetooth },
              { id: 'safe_cli', label: '5. Safe Script CLI & AES-256', icon: Lock },
              { id: 'agent', label: '6. Inside Device Agent (#2)', icon: ShieldCheck },
              { id: 'pocket', label: '7. Pocket Switchboard (#3)', icon: Smartphone },
              { id: 'optical', label: '8. Optical Screen-Camera (#5)', icon: Camera },
              { id: 'hardware_vault', label: '9. Saved Hardware (#1 & #4)', icon: HardDrive },
              { id: 'usb_debug_alt', label: '10. Enable USB Debug (No-ADB)', icon: Usb },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-2 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* ================================================================ */}
      {/* TAB 1: UNIFIED WEBSOCKET SWITCHBOARD + SAME-WI-FI GUIDE          */}
      {/* ================================================================ */}
      {subTab === 'switchboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* LEFT: LOCAL HOST WEBSOCKET COMPANION (ws://127.0.0.1:8765) */}
            <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    Direct Computer USB Bridge (No WebUSB Limits)
                  </div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Node.js CLI WebSocket Companion (Port {parsedPort})
                  </h2>
                </div>
                {wsSnap.connected && wsSnap.authenticated ? (
                  <button
                    type="button"
                    onClick={() => sharedHostWsClient.disconnect()}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    Disconnect WS
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleConnectHostWs()}
                    disabled={wsSnap.connecting}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${wsSnap.connecting ? 'animate-spin' : ''}`} />
                    <span>{wsSnap.connecting ? 'Connecting WS...' : 'Connect WebSocket Bridge'}</span>
                  </button>
                )}
              </div>

              {/* Plain-English 3-Step Launcher */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3 text-xs">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  3 Simple Steps (Linux Workstation OR Android Termux):
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-700 dark:text-slate-300">
                  <li>
                    Download the Linux shell launcher below (or raw <code className="font-mono">powerstage-host-bridge.mjs</code>).
                  </li>
                  <li>
                    On Linux run <code className="font-mono">chmod +x launch-powerstage-bridge.sh &amp;&amp; ./launch-powerstage-bridge.sh</code>; on <strong>Android Termux</strong>, tap <strong className="text-slate-900 dark:text-slate-100">Copy Termux Auto-Fix &amp; Run</strong> and paste in Termux.
                  </li>
                  <li>
                    Click <strong>Connect WebSocket Bridge</strong> above — plugged-in phones appear live below!
                  </li>
                </ol>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        generateLinuxBridgeLauncherSh(hostConfig.token, parsedPort),
                        'launch-powerstage-bridge.sh',
                        'text/x-shellscript'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Linux (.sh)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        generateTermuxBridgeLauncherSh(
                          hostConfig.token,
                          parsedPort,
                          switchboardWsUrl,
                          activeRoomCode
                        ),
                        'launch-powerstage-termux.sh',
                        'text/x-shellscript'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Android Termux (.sh)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(bridgeScript, 'powerstage-host-bridge.mjs', 'text/javascript')
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>powerstage-host-bridge.mjs</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        generateTermuxFindAndRunOneLiner(
                          hostConfig.token,
                          switchboardWsUrl,
                          activeRoomCode
                        ),
                        'termux_fix'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-950 text-emerald-900 dark:text-emerald-200 font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'termux_fix' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    )}
                    <span>
                      {copiedKey === 'termux_fix'
                        ? 'Copied Termux Command!'
                        : 'Copy Termux Auto-Fix & Run'}
                    </span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  <strong>Using Termux on Android?</strong> Chrome saves downloaded files in <code className="font-mono text-slate-800 dark:text-slate-200">/sdcard/Download</code>. Download <code className="font-mono text-slate-800 dark:text-slate-200">powerstage-host-bridge.mjs</code> above, then paste <strong>Copy Termux Auto-Fix &amp; Run</strong> into Termux — it enables Wake-Lock, binds <code className="font-mono text-slate-800 dark:text-slate-200">0.0.0.0:{parsedPort}</code>, and opens an encrypted <code className="font-mono text-slate-800 dark:text-slate-200">wss://</code> tunnel into Room <code className="font-mono text-slate-800 dark:text-slate-200 font-semibold">{activeRoomCode}</code>.
                </p>
              </div>

              {/* Bridge URL & Token Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Bridge Address (auto-converts http to ws://)
                  </label>
                  <input
                    type="text"
                    value={hostConfig.url}
                    onChange={(e) => {
                      const next = { ...hostConfig, url: e.target.value };
                      setHostConfig(next);
                      saveHostBridgeConfig(next);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Bridge Security Token
                  </label>
                  <input
                    type="text"
                    value={hostConfig.token}
                    onChange={(e) => {
                      const next = { ...hostConfig, token: e.target.value };
                      setHostConfig(next);
                      saveHostBridgeConfig(next);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Live WebSocket Status & Attached USB Devices */}
              {wsSnap.error && (
                <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-xs text-amber-950 dark:text-amber-200 space-y-2">
                  <div>{wsSnap.error}</div>
                  {roomSnap.peers.some((p) => p.role === 'host_bridge') && (
                    <button
                      type="button"
                      onClick={() => void handleConnectHostWs()}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Connect via Encrypted Switchboard WSS Tunnel ({activeRoomCode})
                    </button>
                  )}
                </div>
              )}

              {/* Connection Refused or Blocked by Chrome? Quick Fix Helper */}
              <details className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 text-xs">
                <summary className="font-semibold text-slate-900 dark:text-slate-100 cursor-pointer select-none">
                  Connection Refused on Port {parsedPort} or Blocked by Chrome HTTPS?
                </summary>
                <div className="mt-2.5 space-y-2 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  <div>
                    <strong className="text-slate-900 dark:text-slate-100">1. Android background sleep (Connection refused):</strong>{' '}
                    Termux automatically enables <code className="font-mono text-slate-900 dark:text-slate-100">termux-wake-lock</code> in the command above so Android does not pause port {parsedPort} when you switch to Chrome.
                  </div>
                  <div>
                    <strong className="text-slate-900 dark:text-slate-100">2. Fails across two devices (<code className="font-mono">127.0.0.1</code> vs <code className="font-mono">0.0.0.0</code>):</strong>{' '}
                    All launchers include <code className="font-mono text-slate-900 dark:text-slate-100">--lan</code> so the bridge listens on <code className="font-mono text-slate-900 dark:text-slate-100">0.0.0.0:{parsedPort}</code> across your Wi-Fi network.
                  </div>
                  <div>
                    <strong className="text-slate-900 dark:text-slate-100">3. Chrome HTTPS blocks <code className="font-mono">ws://</code> (Mixed Content):</strong>{' '}
                    Join Room <code className="font-mono font-semibold text-slate-900 dark:text-slate-100">{activeRoomCode}</code> on the right so the Termux/PC bridge tunnels securely over <code className="font-mono text-slate-900 dark:text-slate-100">wss://</code>, or run{' '}
                    <code className="font-mono text-slate-900 dark:text-slate-100">cloudflared tunnel --url http://127.0.0.1:{parsedPort}</code> and paste the <code className="font-mono">https://*.trycloudflare.com</code> address above.
                  </div>
                </div>
              </details>

              {wsSnap.connected && wsSnap.authenticated && (
                <div className="space-y-3 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/40 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
                      <AnimatedSuccessCheckmark sizeClass="w-4 h-4" />
                      <span>
                        Connected ({wsSnap.transportMode === 'wss_switchboard_relay' ? 'Encrypted Switchboard WSS Tunnel' : 'Direct Local WS'}) to {wsSnap.hostname} ({wsSnap.platform}) · {wsSnap.latencyMs}ms
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void sharedHostWsClient.refreshDevices()}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 font-semibold cursor-pointer"
                    >
                      Refresh USB List
                    </button>
                  </div>

                  {wsSnap.devices.length === 0 ? (
                    <div className="text-slate-700 dark:text-slate-300">
                      No phones detected on host USB yet. Plug in an Android phone with USB Debugging enabled and accept the RSA prompt.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Live Host USB Phones ({wsSnap.devices.length}):
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {wsSnap.devices.map((dev) => (
                          <button
                            key={dev.serial}
                            type="button"
                            onClick={() => setSelectedHostSerial(dev.serial)}
                            className={`px-3 py-1.5 rounded-xl border font-mono text-xs cursor-pointer ${
                              selectedHostSerial === dev.serial
                                ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                                : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {dev.serial} · {dev.model || dev.device || dev.state}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Quick Test ADB over WebSocket */}
                  <div className="flex flex-col sm:flex-row gap-2 pt-2">
                    <input
                      type="text"
                      value={hostTestCmd}
                      onChange={(e) => setHostTestCmd(e.target.value)}
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={isRunningHostTest}
                      onClick={() => void handleRunHostWsTest()}
                      className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{isRunningHostTest ? 'Running...' : 'Run via WS'}</span>
                    </button>
                  </div>
                  {hostTestOutput && (
                    <pre className="p-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-900 dark:text-slate-100 whitespace-pre-wrap break-words">
                      {hostTestOutput}
                    </pre>
                  )}
                </div>
              )}
            </section>

            {/* RIGHT: REAL-TIME MULTI-PHONE WEBSOCKET ROOM + SAME-WI-FI GUIDE */}
            <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-5 transition-colors">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    Phone-to-Phone &amp; Browser Live Room
                  </div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Multi-Device WebSocket Switchboard (/ws/switchboard)
                  </h2>
                </div>
                {roomSnap.connected ? (
                  <button
                    type="button"
                    onClick={() => sharedSwitchboardRoom.disconnect()}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                  >
                    Leave Room
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      sharedSwitchboardRoom.connect({
                        room: roomCodeInput,
                        role: roleInput,
                        deviceName: deviceNameInput,
                        transports:
                          roleInput === 'pocket_controller'
                            ? ['wifi_ws', 'webusb_otg', 'web_nfc']
                            : roleInput === 'device_agent'
                            ? ['wifi_ws', 'optical_qr']
                            : ['wifi_ws', wsSnap.connected ? 'host_ws_adb' : 'webusb_adb'],
                      })
                    }
                    className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Radio className="w-3.5 h-3.5" />
                    <span>Join Switchboard Room</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Room Pairing Code
                  </label>
                  <input
                    type="text"
                    value={roomCodeInput}
                    onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    This Device&apos;s Role
                  </label>
                  <select
                    value={roleInput}
                    onChange={(e) => setRoleInput(e.target.value as SwitchboardPeerRole)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="browser_console">Bench Browser Console</option>
                    <option value="pocket_controller">Pocket Controller (Phone A)</option>
                    <option value="device_agent">Target Device Agent (Phone B)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Device Label
                  </label>
                  <input
                    type="text"
                    value={deviceNameInput}
                    onChange={(e) => setDeviceNameInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Scan QR to Join from Phones */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 flex items-center gap-3">
                  {pocketQrDataUrl && (
                    <img
                      src={pocketQrDataUrl}
                      alt="Pocket Controller Join QR"
                      className="w-20 h-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-0.5 shrink-0"
                    />
                  )}
                  <div className="space-y-1 text-xs">
                    <div className="font-bold text-slate-900 dark:text-slate-100">Phone A · Pocket Controller</div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Scan on a spare Android phone to turn it into an OTG + NFC Switchboard.
                    </p>
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 flex items-center gap-3">
                  {agentQrDataUrl && (
                    <img
                      src={agentQrDataUrl}
                      alt="Target Device Agent Join QR"
                      className="w-20 h-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-0.5 shrink-0"
                    />
                  )}
                  <div className="space-y-1 text-xs">
                    <div className="font-bold text-slate-900 dark:text-slate-100">Phone B · Target Agent</div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Scan on a second phone to link it live into Room <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{roomCodeInput}</span>.
                    </p>
                  </div>
                </div>
              </div>

              {/* Live Connected Peers & Message Feed */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    Connected Devices in Room ({roomSnap.peers.length}):
                  </span>
                  {roomSnap.connected && (
                    <button
                      type="button"
                      onClick={() =>
                        sharedSwitchboardRoom.sendTelemetry(
                          `Ping from ${deviceNameInput}`,
                          'Alive on Switchboard WebSocket',
                          true
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold whitespace-nowrap cursor-pointer"
                    >
                      Send Test Ping
                    </button>
                  )}
                </div>

                {roomSnap.peers.length === 0 ? (
                  <p className="text-slate-600 dark:text-slate-400">
                    Click <strong className="text-slate-900 dark:text-slate-200">Join Switchboard Room</strong>, then scan one of the QR codes on your phone (or open a second browser tab) to see live two-way communication.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {roomSnap.peers.map((p) => (
                      <div
                        key={p.peerId}
                        className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">{p.deviceName}</span>
                          <span className="ml-2 font-mono text-[11px] text-blue-700 dark:text-blue-400">{p.role}</span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {p.transports.join(' · ') || 'ws'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {roomSnap.feed.length > 0 && (
                  <div className="space-y-1 max-h-36 overflow-y-auto pt-2 border-t border-slate-200 dark:border-slate-800 font-mono text-[11px]">
                    {roomSnap.feed.slice(0, 8).map((item) => (
                      <div key={item.id} className="text-slate-700 dark:text-slate-300">
                        <span className="text-slate-400 dark:text-slate-500">[{item.timestamp}]</span>{' '}
                        <strong className="text-slate-900 dark:text-slate-100">{item.fromDeviceName}:</strong> {item.summary}
                        {item.detail ? ` — ${item.detail}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Plain-English Teacher Explanation: Same-Wi-Fi Phone Communication */}
          <section className="rounded-3xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 p-5 sm:p-6 space-y-2 text-xs sm:text-sm text-slate-800 dark:text-slate-200">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-slate-100">
              <Wifi className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>How Two Phones on the Same Wi-Fi Communicate (and the 1 Hidden Catch)</span>
            </div>
            <p className="leading-relaxed text-slate-700 dark:text-slate-300">
              <strong className="text-slate-900 dark:text-slate-100">Yes!</strong> Two phones on the same Wi-Fi router or mobile hotspot can talk directly to each other in two ways: (1) our <strong className="text-slate-900 dark:text-slate-100">Inside Device Agent</strong> announces itself on local Wi-Fi (<code className="font-mono text-slate-900 dark:text-slate-100">port 8766</code>) so a second phone finds it automatically with no internet needed, or (2) Android 11+ can run <strong className="text-slate-900 dark:text-slate-100">Wireless ADB</strong> directly over the Wi-Fi IP address.
            </p>
            <p className="leading-relaxed text-slate-700 dark:text-slate-300">
              <strong className="text-slate-900 dark:text-slate-100">The one catch:</strong> Many office, school, or guest Wi-Fi networks turn on a safety lock called <em>&ldquo;AP Isolation&rdquo;</em> (or <em>&ldquo;Client Isolation&rdquo;</em>) that blocks phones from seeing each other directly. Whenever that happens, this <strong className="text-slate-900 dark:text-slate-100">WebSocket Switchboard Room</strong> above automatically acts as the bridge so both phones can still talk cleanly!
            </p>
          </section>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 2: WI-FI RADAR SCANNER, WAKE-ON-LAN & NEXUS BRIDGE           */}
      {/* ================================================================ */}
      {subTab === 'radar_wol' && (
        <NetworkRadarAndWolPanel
          wsConnected={wsSnap.connected && wsSnap.authenticated}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {/* ================================================================ */}
      {/* TAB 3: TWO-WAY FILE EXPLORER (PC BENCH <-> PHONE)                */}
      {/* ================================================================ */}
      {subTab === 'files' && (
        <TwoWayFileExplorerPanel
          wsConnected={wsSnap.connected && wsSnap.authenticated}
          devices={wsSnap.devices}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {/* ================================================================ */}
      {/* TAB 4: BLUETOOTH LOW ENERGY (BLE) & HID REMOTE                   */}
      {/* ================================================================ */}
      {subTab === 'ble_hid' && (
        <BleAndHidPanel onLogTelemetry={onLogTelemetry} />
      )}

      {/* ================================================================ */}
      {/* TAB 5: SAFE SCRIPT CLI & AES-256-GCM SECURITY                    */}
      {/* ================================================================ */}
      {subTab === 'safe_cli' && (
        <SafeScriptCliAndSecurityPanel
          wsConnected={wsSnap.connected && wsSnap.authenticated}
          encryptionActive={wsSnap.encryptionEnabled}
          devices={wsSnap.devices}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {/* ================================================================ */}
      {/* TAB 2: INSIDE DEVICE AGENT (#2)                                  */}
      {/* ================================================================ */}
      {subTab === 'agent' && (
        <div className="space-y-6">
          <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-5 transition-colors">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Method #2 · Custom Inside Contact App &amp; Private Protocol
                </div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  PowerStage Device Agent (Remote Directives + Kotlin APK Source)
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Send 1-click private commands over WebSocket Room (or fallback to attached USB ADB). Export all 4 Kotlin files to compile your permanent Device Owner APK.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { action: 'DEVICE_HEALTH', label: 'Read Health' },
                    { action: 'ENABLE_USB_DEBUGGING', label: 'Enable USB Debug (DPM)' },
                    { action: 'HOTSPOT_STATUS', label: 'Hotspot Status' },
                    { action: 'START_HOTSPOT_CONTROL', label: 'Start Control Hotspot' },
                    { action: 'DISMISS_SETUP', label: 'Dismiss Setup Wizard' },
                    { action: 'APPLY_TESTDPC_POLICIES', label: 'Apply DPC Policies' },
                    { action: 'LAUNCH_HOME', label: 'Go to Home' },
                    { action: 'REBOOT_SAFE', label: 'Safe Reboot' },
                  ] as const
                ).map((btn) => (
                  <button
                    key={btn.action}
                    type="button"
                    disabled={isSendingDirective}
                    onClick={() => void handleSendAgentDirective(btn.action)}
                    className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-blue-50 dark:hover:bg-slate-800 hover:border-blue-300 dark:hover:border-blue-700 text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    <span>{btn.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {agentDirectiveResult && (
              <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 whitespace-pre-wrap break-words">
                {agentDirectiveResult}
              </div>
            )}

            {/* Kotlin Source Viewer */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {agentFiles.map((f, idx) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setAgentFileIdx(idx)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-mono border whitespace-nowrap cursor-pointer ${
                        agentFileIdx === idx
                          ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                          : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {f.filename}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(activeAgentFile.content, activeAgentFile.id)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {copiedKey === activeAgentFile.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>Copy File</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(activeAgentFile.content, activeAgentFile.filename, 'text/plain')
                    }
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download {activeAgentFile.filename}</span>
                  </button>
                </div>
              </div>

              <div className="text-xs text-slate-600 dark:text-slate-400">
                <strong className="text-slate-900 dark:text-slate-200">{activeAgentFile.path}:</strong> {activeAgentFile.summary}
              </div>

              <pre className="p-4 rounded-2xl bg-slate-950 text-slate-100 border border-slate-800 font-mono text-xs overflow-x-auto max-h-[420px] leading-relaxed">
                {activeAgentFile.content}
              </pre>
            </div>
          </section>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 3: POCKET SWITCHBOARD (#3 — PHONE-TO-PHONE)                  */}
      {/* ================================================================ */}
      {subTab === 'pocket' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Browser USB-C OTG Controller */}
            <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-4 transition-colors">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    Method #3 · Phone-to-Phone Controller
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Live USB-C OTG Switchboard (No Laptop Needed)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePairPocketOtg()}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Usb className="w-3.5 h-3.5" />
                  <span>{otgConnected ? 'OTG Phone Paired' : 'Pair USB-C OTG Phone'}</span>
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Open this page on an Android phone in Chrome, plug a USB-C cable into a second Android phone, tap <strong className="text-slate-900 dark:text-slate-200">Pair USB-C OTG Phone</strong>, and stream live results straight back to your main PowerStage room.
              </p>
              {otgStatusMsg && (
                <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/30 text-xs font-mono text-blue-900 dark:text-blue-200">
                  {otgStatusMsg}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await executeLiveAdbShell(
                      'echo "MODEL=$(getprop ro.product.model) SERIAL=$(getprop ro.serialno) SETUP=$(settings get secure user_setup_complete)"'
                    );
                    if (!res.ok) {
                      setOtgStatusMsg(res.error || 'Pair USB-C OTG, WebView Native, or Loopback 127.0.0.1:8765 first.');
                      return;
                    }
                    setOtgStatusMsg(`[${res.transport}] ${res.stdout || '(empty)'}`);
                    sharedSwitchboardRoom.sendTelemetry('Pocket ADB Probe', res.stdout || 'OK', true);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                >
                  Read Target Info &amp; Stream to Room
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await executeLiveAdbShell(
                      'settings put global device_provisioned 1 && settings put secure user_setup_complete 1 && am start -a android.intent.action.MAIN -c android.intent.category.HOME'
                    );
                    if (!res.ok) {
                      setOtgStatusMsg(res.error || 'Pair USB-C OTG, WebView Native, or Loopback 127.0.0.1:8765 first.');
                      return;
                    }
                    setOtgStatusMsg(res.stdout || `Setup dismissed & Home launched via ${res.transport}.`);
                    sharedSwitchboardRoom.sendTelemetry('Pocket Dismissed Setup', res.stdout || 'OK', true);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  Dismiss Setup via Active Transport
                </button>
              </div>
            </section>

            {/* Web NFC Tap-to-Provision Writer */}
            <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-4 transition-colors">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    Tap-to-Provision Bridge
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    NFC Tag Writer (Tap Factory-Reset Welcome Screen)
                  </h3>
                </div>
                <Nfc className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Bench Wi-Fi Name (SSID)
                  </label>
                  <input
                    type="text"
                    value={nfcWifiSsid}
                    onChange={(e) => setNfcWifiSsid(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Wi-Fi Password (optional)
                  </label>
                  <input
                    type="password"
                    value={nfcWifiPass}
                    onChange={(e) => setNfcWifiPass(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleWriteWebNfcTag()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Nfc className="w-3.5 h-3.5" />
                <span>Write Android Provisioning NFC Tag</span>
              </button>
              {nfcStatusMsg && (
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200">
                  {nfcStatusMsg}
                </div>
              )}
            </section>
          </div>

          {/* Native Kotlin Pocket Switchboard Code */}
          <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-4 transition-colors">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {pocketFiles.map((f, idx) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setPocketFileIdx(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono border whitespace-nowrap cursor-pointer ${
                      pocketFileIdx === idx
                        ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {f.filename}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(activePocketFile.content, activePocketFile.id)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === activePocketFile.id ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy File</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(activePocketFile.content, activePocketFile.filename, 'text/plain')
                  }
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download {activePocketFile.filename}</span>
                </button>
              </div>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400">
              <strong className="text-slate-900 dark:text-slate-200">{activePocketFile.path}:</strong> {activePocketFile.summary}
            </div>
            <pre className="p-4 rounded-2xl bg-slate-950 text-slate-100 border border-slate-800 font-mono text-xs overflow-x-auto max-h-[400px] leading-relaxed">
              {activePocketFile.content}
            </pre>
          </section>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 4: OPTICAL SCREEN-CAMERA LINK (#5)                           */}
      {/* ================================================================ */}
      {subTab === 'optical' && (
        <OpticalTwoWayBridgePanel
          selectedProfile={selectedProfile}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {/* ================================================================ */}
      {/* TAB 5: SAVED HARDWARE PROTOTYPES (#1 & #4 FOR FUTURE PRODUCTION) */}
      {/* ================================================================ */}
      {subTab === 'hardware_vault' && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            {SAVED_HARDWARE_PROTOTYPES.map((proto, idx) => (
              <button
                key={proto.id}
                type="button"
                onClick={() => setProtoIdx(idx)}
                className={`px-4 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  protoIdx === idx
                    ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {proto.prototypeNumber}: {proto.title}
              </button>
            ))}
          </div>

          <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-sm space-y-5 transition-colors">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Saved for Future Production · {activeProto.prototypeNumber} ({activeProto.estimatedCost})
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">{activeProto.title}</h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
                  {activeProto.plainSummary}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(activeProto.firmwareCode, activeProto.id)}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === activeProto.id ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy Firmware</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      activeProto.firmwareCode,
                      activeProto.firmwareFilename,
                      'text/plain'
                    )
                  }
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download {activeProto.firmwareFilename}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
                <div className="font-bold text-slate-900 dark:text-slate-100">What This Hardware Enables:</div>
                <ul className="list-disc list-inside space-y-1 text-slate-700 dark:text-slate-300">
                  {activeProto.capabilities.map((cap, i) => (
                    <li key={i}>{cap}</li>
                  ))}
                </ul>
              </div>

              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  Parts List ({activeProto.targetHardware}):
                </div>
                <div className="space-y-1.5">
                  {activeProto.bomParts.map((b, i) => (
                    <div key={i} className="text-slate-700 dark:text-slate-300">
                      <strong className="text-slate-900 dark:text-slate-100">
                        {b.qty}x {b.part}:
                      </strong>{' '}
                      {b.notes}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300">
                Archived Firmware / Controller Source ({activeProto.firmwareFilename})
              </div>
              <pre className="p-4 rounded-2xl bg-slate-950 text-slate-100 border border-slate-800 font-mono text-xs overflow-x-auto max-h-[420px] leading-relaxed">
                {activeProto.firmwareCode}
              </pre>
            </div>
          </section>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 10: ENABLE USB DEBUGGING VIA NON-ADB PROTOCOLS               */}
      {/* ================================================================ */}
      {subTab === 'usb_debug_alt' && (
        <NonAdbDebugEnablerPanel
          selectedProfile={selectedProfile}
          onOpenAgentTab={() => setSubTab('agent')}
          onOpenBleHidTab={() => setSubTab('ble_hid')}
          onOpenDevHotspotTab={onOpenDevHotspotTab}
          onLogTelemetry={onLogTelemetry}
        />
      )}
    </div>
  );
};
