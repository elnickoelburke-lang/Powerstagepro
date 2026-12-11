/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  Cable,
  Check,
  Copy,
  HardDrive,
  Keyboard,
  Play,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Terminal,
  Usb,
  Wifi,
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  probeAnyUsbDevice,
  probeMtpDeviceInfo,
  registerAoaHidKeyboard,
  runAoaSettingsUsbDebugStep,
  sendAoaHidKeyPress,
  sendAoaHidText,
  switchPhoneToAoaAccessoryMode,
  unregisterAoaHidKeyboard,
  HID_KEY,
  type UniversalUsbProbeReport,
} from '../utils/universalUsbConnector';
import { serialPortBridge, type SerialBaudRate } from '../utils/webSerialManager';
import { sharedHostWsClient, type HostWsSnapshot } from '../utils/hostWebSocketClient';
import {
  sharedSwitchboardRoom,
  type SwitchboardRoomSnapshot,
} from '../utils/switchboardRoomClient';
import {
  hotspotControlService,
  type HotspotControlState,
} from '../utils/hotspotControlService';
import { loadHostBridgeConfig, pingHostBridge } from '../utils/dualPlaneCommandBus';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import {
  SAMSUNG_USB_SETTINGS_MODES,
  probeQcdmViaWebUsb,
  probeQmiRmnetViaWebUsb,
  probeRndisViaWebUsb,
  probeQdssViaWebUsb,
  type SamsungUsbSettingsModeId,
} from '../utils/samsungUsbCompositionProtocols';

interface NonAdbDebugEnablerPanelProps {
  selectedProfile: OEMProfile;
  onOpenAgentTab?: () => void;
  onOpenBleHidTab?: () => void;
  onOpenDevHotspotTab?: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

const DIALER_USB_CODES: Array<{
  vendor: string;
  code: string;
  target: string;
  notes: string;
}> = [
  {
    vendor: 'Samsung Galaxy',
    code: '*#0808#',
    target: 'USB Settings (MTP+ADB / DM+MODEM+ADB)',
    notes: 'Opens SysScope USB composite selector on many Samsung firmware builds.',
  },
  {
    vendor: 'Xiaomi / Redmi / POCO',
    code: '*#*#717717#*#*',
    target: 'MIUI USB Diag / Debug Mode',
    notes: 'Toggles diagnostic USB port on unlocked MIUI/HyperOS builds.',
  },
  {
    vendor: 'OnePlus / OPPO / Realme',
    code: '*#8011#',
    target: 'Rndis + Diag + ADB Engineering Switch',
    notes: 'Opens ColorOS/OxygenOS engineer USB port toggle where enabled by carrier.',
  },
  {
    vendor: 'Huawei / Honor',
    code: '*#*#2846579#*#*',
    target: 'ProjectMenu -> Background Settings -> USB Port',
    notes: 'Allows switching USB mode to Manufacture / HiSuite / Google Mode.',
  },
];

export const NonAdbDebugEnablerPanel: React.FC<NonAdbDebugEnablerPanelProps> = ({
  selectedProfile,
  onOpenAgentTab,
  onOpenBleHidTab,
  onOpenDevHotspotTab,
  onLogTelemetry,
}) => {
  // 1. AOA v2 HID + MTP USB State
  const [rawUsbDevice, setRawUsbDevice] = useState<any>(null);
  const [usbReport, setUsbReport] = useState<UniversalUsbProbeReport | null>(null);
  const [isScanningUsb, setIsScanningUsb] = useState(false);
  const [hidRegistered, setHidRegistered] = useState(false);
  const [customHidText, setCustomHidText] = useState('usb debugging');
  const [usbLogLines, setUsbLogLines] = useState<string[]>([]);

  // 2. WebSerial AT Modem State
  const [baudRate, setBaudRate] = useState<SerialBaudRate>(115200);
  const [serialConnected, setSerialConnected] = useState(() => serialPortBridge.isConnected());
  const [customAtCmd, setCustomAtCmd] = useState('ATI');
  const [isRunningAt, setIsRunningAt] = useState(false);
  const [atOutputLines, setAtOutputLines] = useState<string[]>([]);

  // 3. Wireless Debugging Pairing State (Android 11+)
  const [wsSnap, setWsSnap] = useState<HostWsSnapshot>(() => sharedHostWsClient.getSnapshot());
  const [pairAddr, setPairAddr] = useState('192.168.43.10:37123');
  const [pairingCode, setPairingCode] = useState('');
  const [connectAddr, setConnectAddr] = useState('');
  const [isPairingWifi, setIsPairingWifi] = useState(false);
  const [wifiPairResult, setWifiPairResult] = useState<string | null>(null);

  // 4. Hotspot TCP + Switchboard Room State
  const [roomSnap, setRoomSnap] = useState<SwitchboardRoomSnapshot>(() =>
    sharedSwitchboardRoom.getSnapshot()
  );
  const [hsState, setHsState] = useState<HotspotControlState>(() =>
    hotspotControlService.getState()
  );
  const [dpmResult, setDpmResult] = useState<string | null>(null);
  const [isSendingDpm, setIsSendingDpm] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // 5. Samsung *#0808# USBSettings Composition & Live DM/RMNET/RNDIS/QDSS Probes
  const [selectedUsb0808Mode, setSelectedUsb0808Mode] = useState<SamsungUsbSettingsModeId>('RMNET_DM_MODEM_ADPL_QDSS');
  const [usb0808Log, setUsb0808Log] = useState<string[]>([]);
  const [isProbing0808, setIsProbing0808] = useState(false);

  useEffect(() => {
    const unsubWs = sharedHostWsClient.subscribe(setWsSnap);
    const unsubRoom = sharedSwitchboardRoom.subscribe(setRoomSnap);
    const unsubHs = hotspotControlService.subscribe(setHsState);
    const unsubSerialStatus = serialPortBridge.onStatus((status) => {
      setSerialConnected(status === 'connected');
    });
    const unsubSerialData = serialPortBridge.onData((_bytes, text) => {
      const cleaned = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (cleaned.length > 0) {
        setAtOutputLines((prev) => [...prev, ...cleaned].slice(-80));
      }
    });
    return () => {
      unsubWs();
      unsubRoom();
      unsubHs();
      unsubSerialStatus();
      unsubSerialData();
    };
  }, []);

  const pushUsbLog = (msg: string) => {
    const stamp = new Date().toLocaleTimeString();
    setUsbLogLines((prev) => [`[${stamp}] ${msg}`, ...prev].slice(0, 30));
  };

  // --- Method 1 Handlers: USB + AOA v2 EP0 HID ---
  const handleScanUsb = async (reusePaired = false) => {
    setIsScanningUsb(true);
    try {
      const res = await probeAnyUsbDevice({
        useAlreadyPairedOnly: reusePaired,
        previousDevice: rawUsbDevice,
      });
      setRawUsbDevice(res.rawDevice);
      setUsbReport(res.report);
      setHidRegistered(false);
      pushUsbLog(
        `Scanned ${res.report.productName} (${res.report.vidHex}:${res.report.pidHex}) — AOA: ${
          res.report.aoaProbe.supported ? `v${res.report.aoaProbe.protocolVersion}` : 'No'
        } | ${res.report.diagnosisSummary}`
      );
      onLogTelemetry?.(
        res.report.openOk ? 'success' : 'warn',
        `Non-ADB USB Probe: ${res.report.productName} (${res.report.detectedModes.join(', ')})`
      );
    } catch (err: any) {
      pushUsbLog(err?.message || 'USB scan cancelled or failed.');
    } finally {
      setIsScanningUsb(false);
    }
  };

  const handleSwitchToAoa = async () => {
    if (!rawUsbDevice) {
      pushUsbLog('Click "Scan Any USB Phone" first.');
      return;
    }
    const res = await switchPhoneToAoaAccessoryMode(rawUsbDevice);
    if (res.switchedToAccessory) {
      pushUsbLog(
        `Sent AOA Startup (Req 52/53, protocol v${res.protocolVersion}). Phone will re-enumerate as Google Accessory (0x18D1:0x2D00) — click "Scan Any USB Phone" once reconnected, then Register HID Keyboard.`
      );
      onLogTelemetry?.('action', 'Phone switched to AOA Accessory Mode over EP0.');
    } else {
      pushUsbLog(res.error || 'AOA mode switch rejected.');
    }
  };

  const handleRegisterAoaHid = async () => {
    if (!rawUsbDevice) {
      pushUsbLog('Select or scan a USB device first.');
      return;
    }
    const res = await registerAoaHidKeyboard(rawUsbDevice, 1);
    setHidRegistered(res.ok);
    pushUsbLog(res.message);
    onLogTelemetry?.(res.ok ? 'success' : 'warn', res.message);
  };

  const handleAoaHidStep = async (
    step: 'open_settings' | 'search_usb_debugging' | 'navigate_enter' | 'back_esc'
  ) => {
    if (!rawUsbDevice) return;
    const res = await runAoaSettingsUsbDebugStep(rawUsbDevice, step, 1);
    pushUsbLog(res.message);
    onLogTelemetry?.(res.ok ? 'action' : 'warn', res.message);
  };

  const handleMtpProbe = async () => {
    if (!rawUsbDevice || !usbReport) return;
    const mtpIf = usbReport.interfaces.find((i) => i.isMtpOrPtp && i.hasBulkInOut);
    if (!mtpIf || mtpIf.bulkInEndpoint === undefined || mtpIf.bulkOutEndpoint === undefined) {
      pushUsbLog('No MTP/PTP Bulk interface detected on current USB descriptor.');
      return;
    }
    const res = await probeMtpDeviceInfo(
      rawUsbDevice,
      mtpIf.interfaceNumber,
      mtpIf.bulkInEndpoint,
      mtpIf.bulkOutEndpoint
    );
    pushUsbLog(
      res.ok
        ? `MTP GetDeviceInfo OK: ${res.manufacturer || ''} ${res.model || ''} (Battery ${res.batteryPercent ?? '?'}%, Storages: ${res.storages?.length ?? 0})`
        : res.error || 'MTP interface claimed by OS file manager.'
    );
  };

  // --- Method 2 Handlers: WebSerial AT Modem ---
  const handleOpenSerial = async () => {
    const res = await serialPortBridge.requestAndOpenPort(baudRate, true);
    if (res.success) {
      setSerialConnected(true);
      const vid = res.info?.usbVendorId?.toString(16).padStart(4, '0') || '0000';
      const pid = res.info?.usbProductId?.toString(16).padStart(4, '0') || '0000';
      setAtOutputLines((prev) => [
        ...prev,
        `[OPEN] COM 0x${vid}:0x${pid} @ ${baudRate} bps`,
      ]);
      onLogTelemetry?.('success', `Opened Serial COM 0x${vid}:0x${pid} @ ${baudRate} bps`);
    } else if (res.error) {
      setAtOutputLines((prev) => [...prev, `[ERR] ${res.error}`]);
    }
  };

  const handleRunAtSequence = async (
    mode: 'probe_identity' | 'samsung_at' | 'generic_at' | 'qualcomm_diag'
  ) => {
    if (isRunningAt) return;
    setIsRunningAt(true);
    try {
      setAtOutputLines((prev) => [...prev, `[TX] Running AT sequence: ${mode}...`]);
      const res = await serialPortBridge.runAtUsbDebugSequence(mode);
      setAtOutputLines((prev) => [...prev, `[SUMMARY] ${res.summary}`].slice(-80));
      onLogTelemetry?.(res.ok ? 'success' : 'warn', res.summary);
    } finally {
      setIsRunningAt(false);
    }
  };

  const handleSendCustomAt = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = customAtCmd.trim();
    if (!cmd) return;
    setAtOutputLines((prev) => [...prev, `> ${cmd}`]);
    const ok = await serialPortBridge.write(cmd.endsWith('\r\n') ? cmd : `${cmd}\r\n`);
    if (!ok) {
      setAtOutputLines((prev) => [...prev, '[ERR] Serial port not open or write failed.']);
    }
  };

  // --- Method 3 Handlers: Wireless Debugging Pairing ---
  const handleWirelessPair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPairingWifi) return;
    setIsPairingWifi(true);
    setWifiPairResult(null);
    try {
      if (!sharedHostWsClient.isReady()) {
        const cfg = loadHostBridgeConfig();
        await pingHostBridge(cfg);
      }
      if (!sharedHostWsClient.isReady()) {
        setWifiPairResult(
          'Host Bridge is offline. Start powerstage-host-bridge.mjs (on Linux or Termux) so PowerStage can run "adb pair".'
        );
        return;
      }
      const res = await sharedHostWsClient.pairWirelessAdb(pairAddr, pairingCode, connectAddr);
      const out = [res.stdout.trim(), res.stderr.trim(), res.error].filter(Boolean).join('\n');
      setWifiPairResult(out || (res.ok ? 'Wireless ADB paired cleanly.' : 'Pairing failed.'));
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Wireless ADB pair (${pairAddr}): ${out}`);
    } finally {
      setIsPairingWifi(false);
    }
  };

  const handleToggleDevOptionsAndAdb = async (
    devOptionsOn: boolean,
    adbOn: boolean,
    readOnly = false
  ) => {
    const cmd = readOnly
      ? 'echo "DEV_OPTS=$(settings get global development_settings_enabled) ADB=$(settings get global adb_enabled) USB=$(getprop persist.sys.usb.config)"'
      : `settings put global development_settings_enabled ${devOptionsOn ? '1' : '0'} && settings put global adb_enabled ${adbOn ? '1' : '0'}${adbOn ? ' && setprop persist.sys.usb.config mtp,adb' : ''} ; echo "DEV_OPTS=$(settings get global development_settings_enabled) ADB=$(settings get global adb_enabled) USB=$(getprop sys.usb.config)"`;
    const explicitSerial = connectAddr.trim() || wsSnap.devices[0]?.serial || '';
    let ok = false;
    let out = '';
    if (explicitSerial && sharedHostWsClient.isReady()) {
      const wsRes = await sharedHostWsClient.execAdbShell(cmd, explicitSerial);
      ok = wsRes.ok;
      out = [wsRes.stdout?.trim(), wsRes.stderr?.trim(), wsRes.error].filter(Boolean).join('\n');
    } else {
      const res = await executeLiveAdbShell(cmd);
      ok = res.ok;
      out = [res.stdout?.trim(), res.stderr?.trim(), res.error].filter(Boolean).join('\n');
    }
    setWifiPairResult(
      out ||
        (ok
          ? `Applied development_settings_enabled=${devOptionsOn ? 1 : 0}, adb_enabled=${adbOn ? 1 : 0}.`
          : 'No authorized WebUSB or Wireless/Host ADB device connected yet. Pair Wireless ADB above or connect via AOA HID/DPM first.')
    );
    onLogTelemetry?.(
      ok ? 'success' : 'warn',
      readOnly
        ? `ADB & Developer Options check: ${out}`
        : `Toggled DevOpts=${devOptionsOn ? 1 : 0}, ADB=${adbOn ? 1 : 0}: ${out}`
    );
  };

  const handleEnableUsbDebugOverWifiAdb = async () => {
    await handleToggleDevOptionsAndAdb(true, true, false);
  };

  // --- Method 4 Handlers: Switchboard Room / Hotspot TCP / Device Owner ---
  const handleTriggerViaSwitchboardRoom = async () => {
    const targetPeer = roomSnap.peers.find(
      (p) =>
        p.peerId !== roomSnap.selfPeerId &&
        (p.role === 'device_agent' || p.role === 'pocket_controller')
    );
    if (!roomSnap.connected || !targetPeer) {
      setDpmResult(
        `No Device Agent joined in Switchboard Room "${roomSnap.room}". Join the room on the target phone (or scan the Agent QR) to push ENABLE_USB_DEBUGGING via DevicePolicyManager.`
      );
      return;
    }
    setIsSendingDpm(true);
    try {
      const res = await sharedSwitchboardRoom.sendDirective(
        'ENABLE_USB_DEBUGGING',
        {},
        targetPeer.peerId
      );
      setDpmResult(`[Switchboard -> ${targetPeer.deviceName}] ${res.output}`);
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Room ENABLE_USB_DEBUGGING: ${res.output}`);
    } finally {
      setIsSendingDpm(false);
    }
  };

  const handleTriggerViaHotspotTcp = async () => {
    setIsSendingDpm(true);
    try {
      const res = await hotspotControlService.sendTcpCommand({
        hostIp: hsState.targetGatewayIp,
        port: hsState.targetGatewayPort,
        type: 'provision_trigger',
        trigger: 'enable_usb_debugging',
        useAes: hsState.requireAes256,
      });
      setDpmResult(`[Hotspot TCP ${hsState.targetGatewayIp}:${hsState.targetGatewayPort}] ${res.output}`);
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Hotspot TCP enable_usb_debugging: ${res.output}`);
    } finally {
      setIsSendingDpm(false);
    }
  };

  const copyText = (text: string, id: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedCode(id);
    setTimeout(() => setCopiedCode(null), 1600);
  };

  const push0808Log = (msg: string) => {
    const stamp = new Date().toLocaleTimeString();
    setUsb0808Log((prev) => [`[${stamp}] ${msg}`, ...prev].slice(0, 24));
  };

  const handleRun0808ProtocolProbe = async (proto: 'dm' | 'rmnet' | 'rndis' | 'qdss') => {
    let targetDev = rawUsbDevice;
    if (!targetDev) {
      try {
        const res = await probeAnyUsbDevice({ useAlreadyPairedOnly: false });
        targetDev = res.rawDevice;
        setRawUsbDevice(res.rawDevice);
        setUsbReport(res.report);
        if (res.report.samsungComposition?.matchedMode?.id) {
          setSelectedUsb0808Mode(res.report.samsungComposition.matchedMode.id);
        }
      } catch (err: any) {
        push0808Log(err?.message || 'USB device selection cancelled.');
        return;
      }
    }
    setIsProbing0808(true);
    try {
      if (proto === 'dm') {
        const r = await probeQcdmViaWebUsb(targetDev);
        push0808Log(
          r.ok
            ? `DM/QCDM IF#${r.interfaceNumber} OK (Diag v${r.diagVersion ?? '?'}) | Build: ${r.buildStrings.join(' · ') || 'Binary ACK'} | RX: ${r.rawResponsesHex[0] || ''}`
            : `DM/QCDM IF#${r.interfaceNumber}: ${r.error}`
        );
      } else if (proto === 'rmnet') {
        const r = await probeQmiRmnetViaWebUsb(targetDev);
        push0808Log(
          r.ok
            ? `RMNET/QMI IF#${r.interfaceNumber} OK | Services: ${r.services.map((s) => `${s.serviceName} v${s.major}.${s.minor}`).join(', ') || r.rawHex}`
            : `RMNET/QMI IF#${r.interfaceNumber}: ${r.error}`
        );
      } else if (proto === 'rndis') {
        const r = await probeRndisViaWebUsb(targetDev);
        push0808Log(
          r.ok
            ? `RNDIS IF#${r.interfaceNumber} OK (RNDIS v${r.majorVersion}.${r.minorVersion}, maxPkt=${r.maxPacketsPerTransfer})`
            : `RNDIS IF#${r.interfaceNumber}: ${r.error}`
        );
      } else {
        const r = await probeQdssViaWebUsb(targetDev);
        push0808Log(
          r.ok
            ? `QDSS IF#${r.interfaceNumber}: captured ${r.bytesCaptured}B${r.sampleHex ? ` (${r.sampleHex})` : ` — ${r.error}`}`
            : `QDSS IF#${r.interfaceNumber}: ${r.error}`
        );
      }
    } finally {
      setIsProbing0808(false);
    }
  };

  const adbPresent = usbReport?.interfaces.some((i) => i.isAdb) ?? false;

  return (
    <div className="space-y-6">
      {/* HEADER SUMMARY */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
              Non-ADB Protocols &amp; Alternate Communication Paths · {selectedProfile.manufacturer}
            </div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              Enable USB Debugging Without Active USB ADB
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-3xl">
              Use real hardware &amp; OS protocols that operate when <code className="font-mono text-slate-800">adb_enabled=0</code> or USB RSA debugging is unavailable: AOA v2 EP0 Virtual HID Keyboard, CDC-ACM AT Modem COM, Android 11+ Wireless Debugging (<code className="font-mono text-slate-800">adb pair</code>), Device Owner DPM (<code className="font-mono text-slate-800">Hotspot :9877</code> / <code className="font-mono text-slate-800">Switchboard</code>), and OEM Hardware Dialer Codes.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {onOpenBleHidTab && (
              <button
                type="button"
                onClick={onOpenBleHidTab}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Bluetooth HID Keyboard
              </button>
            )}
            {onOpenDevHotspotTab && (
              <button
                type="button"
                onClick={onOpenDevHotspotTab}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Dev Tab · Control Hotspot
              </button>
            )}
            {onOpenAgentTab && (
              <button
                type="button"
                onClick={onOpenAgentTab}
                className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Device Agent Kotlin APK
              </button>
            )}
          </div>
        </div>

        {/* Status Matrix Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">USB Protocol Detected</div>
            <div className="mt-0.5 font-mono font-bold text-slate-900 truncate">
              {usbReport
                ? `${usbReport.vidHex}:${usbReport.pidHex} (${adbPresent ? 'ADB ON' : 'No ADB'})`
                : 'Not Scanned'}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">AOA v2 EP0 HID Keyboard</div>
            <div className={`mt-0.5 font-mono font-bold ${hidRegistered ? 'text-emerald-700' : 'text-slate-800'}`}>
              {hidRegistered
                ? 'HID KEYBOARD ACTIVE'
                : usbReport?.aoaProbe.supported
                ? `AOA v${usbReport.aoaProbe.protocolVersion} Ready`
                : 'Standby'}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">CDC-ACM AT Serial COM</div>
            <div className={`mt-0.5 font-mono font-bold ${serialConnected ? 'text-emerald-700' : 'text-slate-800'}`}>
              {serialConnected ? `OPEN @ ${baudRate} bps` : 'Disconnected'}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">Host Bridge / Switchboard</div>
            <div className="mt-0.5 font-mono font-bold text-slate-900">
              {wsSnap.connected && wsSnap.authenticated ? 'Bridge Online' : 'Bridge Offline'} ·{' '}
              {roomSnap.connected ? `${roomSnap.peers.length} Peer` : 'Room Off'}
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* PROTOCOL 1: AOA v2 VIRTUAL USB HID KEYBOARD OVER EP0 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="space-y-1">
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Protocol 1 · USB Control Pipe EP0 (Zero ADB Required)
              </div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-blue-600" />
                <span>Android Open Accessory (AOA v2) Virtual USB Keyboard</span>
              </h3>
              <p className="text-xs text-slate-600">
                Android kernels expose AOA (<code className="font-mono">bRequest 51–57</code>) even with USB Debugging OFF. Register a Boot Keyboard over EP0 to open Settings and toggle USB Debugging directly via simulated keystrokes.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isScanningUsb}
              onClick={() => void handleScanUsb(false)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>{isScanningUsb ? 'Scanning USB...' : '1. Scan Any USB Phone'}</span>
            </button>

            <button
              type="button"
              disabled={!rawUsbDevice}
              onClick={() => void handleSwitchToAoa()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              2. Switch to AOA (Req 52/53)
            </button>

            <button
              type="button"
              disabled={!rawUsbDevice}
              onClick={() => void handleRegisterAoaHid()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              3. Register EP0 HID Keyboard (Req 54/55)
            </button>
          </div>

          {usbReport && (
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs space-y-1.5">
              <div className="font-mono font-semibold text-slate-900">
                {usbReport.manufacturerName} {usbReport.productName} ({usbReport.vidHex}:{usbReport.pidHex})
              </div>
              <div className="text-slate-700">{usbReport.diagnosisSummary}</div>
              <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px] text-slate-600">
                <span>Modes: {usbReport.detectedModes.join(', ')}</span>
                {usbReport.interfaces.some((i) => i.isMtpOrPtp) && (
                  <button
                    type="button"
                    onClick={() => void handleMtpProbe()}
                    className="underline text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    Probe MTP DeviceInfo (0x1001)
                  </button>
                )}
              </div>
            </div>
          )}

          {/* HID Keystroke Automation Controls */}
          <div className="space-y-2.5 pt-1">
            <div className="text-[11px] font-semibold text-slate-700">
              Send Keystrokes via AOA v2 EP0 (<code className="font-mono">bRequest 56</code>):
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={!rawUsbDevice}
                onClick={() => void handleAoaHidStep('open_settings')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
              >
                Open Settings (Meta+I)
              </button>
              <button
                type="button"
                disabled={!rawUsbDevice}
                onClick={() => void handleAoaHidStep('search_usb_debugging')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
              >
                Type &ldquo;usb debugging&rdquo; + Enter
              </button>
              <button
                type="button"
                disabled={!rawUsbDevice}
                onClick={() =>
                  rawUsbDevice && void sendAoaHidKeyPress(rawUsbDevice, HID_KEY.DOWN, 0, 1).then((r) => pushUsbLog(r.message))
                }
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 cursor-pointer"
              >
                Arrow Down
              </button>
              <button
                type="button"
                disabled={!rawUsbDevice}
                onClick={() => void handleAoaHidStep('navigate_enter')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 cursor-pointer"
              >
                Enter / Toggle
              </button>
              <button
                type="button"
                disabled={!rawUsbDevice}
                onClick={() =>
                  rawUsbDevice && void unregisterAoaHidKeyboard(rawUsbDevice, 1).then((r) => {
                    if (r.ok) setHidRegistered(false);
                    pushUsbLog(r.message);
                  })
                }
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-xs text-slate-600 cursor-pointer"
              >
                Unregister HID
              </button>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={customHidText}
                onChange={(e) => setCustomHidText(e.target.value)}
                placeholder="Text to type via AOA HID keyboard..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
              />
              <button
                type="button"
                disabled={!rawUsbDevice || !customHidText}
                onClick={() =>
                  rawUsbDevice &&
                  void sendAoaHidText(rawUsbDevice, customHidText, 1, true).then((r) =>
                    pushUsbLog(r.message)
                  )
                }
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Type Text
              </button>
            </div>
          </div>

          {usbLogLines.length > 0 && (
            <pre className="p-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800 whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
              {usbLogLines.join('\n')}
            </pre>
          )}
        </section>

        {/* PROTOCOL 2: CDC-ACM MODEM / AT SERIAL PORT (WEBSERIAL) */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="space-y-1">
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Protocol 2 · CDC-ACM Modem / Diagnostic AT COM Port
              </div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Cable className="w-4 h-4 text-blue-600" />
                <span>AT Serial Modem USB-Mode Switcher (WebSerial)</span>
              </h3>
              <p className="text-xs text-slate-600">
                Many phones expose a USB CDC-ACM Modem interface (<code className="font-mono">0x02/0x02</code>) before ADB is enabled. Probe hardware identity or send genuine OEM AT diagnostic sequences and observe real firmware <code className="font-mono">OK</code> vs <code className="font-mono">ERROR</code> replies.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={baudRate}
              onChange={(e) => setBaudRate(Number(e.target.value) as SerialBaudRate)}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
            >
              <option value={115200}>115200 bps</option>
              <option value={9600}>9600 bps</option>
              <option value={921600}>921600 bps</option>
            </select>

            <button
              type="button"
              onClick={() => void handleOpenSerial()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{serialConnected ? 'Switch COM Port' : 'Open COM / AT Modem Port'}</span>
            </button>

            {serialConnected && (
              <button
                type="button"
                onClick={() => void serialPortBridge.disconnect()}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
              >
                Close Port
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              disabled={!serialConnected || isRunningAt}
              onClick={() => void handleRunAtSequence('probe_identity')}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 font-semibold text-slate-800 cursor-pointer"
            >
              Probe AT Identity (ATI / CGMM)
            </button>
            <button
              type="button"
              disabled={!serialConnected || isRunningAt}
              onClick={() => void handleRunAtSequence('samsung_at')}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 font-semibold text-white cursor-pointer"
            >
              Send Samsung AT Debug Sequence
            </button>
            <button
              type="button"
              disabled={!serialConnected || isRunningAt}
              onClick={() => void handleRunAtSequence('generic_at')}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 font-semibold text-slate-800 cursor-pointer"
            >
              Probe Generic AT+USBDEBUG / SETPORT
            </button>
            <button
              type="button"
              disabled={!serialConnected || isRunningAt}
              onClick={() => void handleRunAtSequence('qualcomm_diag')}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 font-semibold text-slate-800 cursor-pointer"
            >
              List Supported AT Commands (+CLAC)
            </button>
          </div>

          <form onSubmit={handleSendCustomAt} className="flex gap-2">
            <input
              type="text"
              value={customAtCmd}
              onChange={(e) => setCustomAtCmd(e.target.value)}
              placeholder="Custom AT command (e.g. AT+DEVCONINFO)"
              className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
            />
            <button
              type="submit"
              disabled={!serialConnected}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Send AT
            </button>
          </form>

          <pre className="p-3 rounded-xl border border-slate-200 bg-slate-950 text-slate-100 font-mono text-[11px] whitespace-pre-wrap break-words h-36 overflow-y-auto">
            {atOutputLines.length > 0
              ? atOutputLines.join('\n')
              : '// Open a CDC-ACM Modem COM port to view genuine modem RX lines (OK / ERROR).'}
          </pre>
        </section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* PROTOCOL 3: WIRELESS DEBUGGING PAIRING OVER WI-FI / HOTSPOT */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="space-y-1 pb-3 border-b border-slate-100">
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
              Protocol 3 · Wi-Fi / Hotspot TLS Pairing (No USB Cable Needed)
            </div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Wifi className="w-4 h-4 text-blue-600" />
              <span>Android 11+ Wireless Debugging Pair &rarr; Flip USB Debugging ON</span>
            </h3>
            <p className="text-xs text-slate-600">
              Works when the USB port is charge-only or USB Debugging is off: enable <strong>Wireless debugging</strong> on the phone over Wi-Fi or Control Hotspot, enter the 6-digit pairing code (<code className="font-mono">adb pair</code>), then set <code className="font-mono">adb_enabled=1</code> remotely.
            </p>
          </div>

          <form onSubmit={handleWirelessPair} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Pairing IP:Port
                </label>
                <input
                  type="text"
                  value={pairAddr}
                  onChange={(e) => setPairAddr(e.target.value)}
                  placeholder="192.168.43.10:37123"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono tabular-nums text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  6-Digit Pairing Code
                </label>
                <input
                  type="text"
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value)}
                  placeholder="123456"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono tabular-nums text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Connect IP:Port (Optional)
                </label>
                <input
                  type="text"
                  value={connectAddr}
                  onChange={(e) => setConnectAddr(e.target.value)}
                  placeholder="192.168.43.10:41234"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono tabular-nums text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={isPairingWifi}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isPairingWifi ? 'Pairing...' : 'Run adb pair + connect'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleEnableUsbDebugOverWifiAdb()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>Dev Options ON + adb_enabled=1</span>
              </button>
              <button
                type="button"
                onClick={() => void handleToggleDevOptionsAndAdb(false, false, false)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Disable Dev Options &amp; ADB</span>
              </button>
              <button
                type="button"
                onClick={() => void handleToggleDevOptionsAndAdb(true, true, true)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Verify Auth &amp; Status</span>
              </button>
            </div>
          </form>

          {wifiPairResult && (
            <pre className="p-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800 whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
              {wifiPairResult}
            </pre>
          )}
        </section>

        {/* PROTOCOL 4 & 5: DEVICE OWNER DPM (HOTSPOT / SWITCHBOARD / NFC) + OEM DIALER CODES */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="space-y-1 pb-3 border-b border-slate-100">
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
              Protocol 4 &amp; 5 · Device Owner DPM, Hotspot TCP (:9877) &amp; Hardware Dialer Codes
            </div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-600" />
              <span>Managed Provisioning (DPM) &amp; OEM Dialer Switchers</span>
            </h3>
            <p className="text-xs text-slate-600">
              When provisioned via NFC NDEF or 6-Tap QR with <code className="font-mono">PowerStageAgent</code> as Device Owner, <code className="font-mono">DevicePolicyManager.setGlobalSetting(ADB_ENABLED, &quot;1&quot;)</code> enables USB Debugging silently over Wi-Fi, Hotspot TCP (:9877), or Switchboard Room.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isSendingDpm}
              onClick={() => void handleTriggerViaSwitchboardRoom()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Room: ENABLE_USB_DEBUGGING</span>
            </button>
            <button
              type="button"
              disabled={isSendingDpm}
              onClick={() => void handleTriggerViaHotspotTcp()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5 text-blue-600" />
              <span>Hotspot :9877 Trigger</span>
            </button>
          </div>

          {dpmResult && (
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800 whitespace-pre-wrap break-words">
              {dpmResult}
            </div>
          )}

          {/* OEM Hardware Dialer Matrix */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Smartphone className="w-3.5 h-3.5 text-blue-600" />
              <span>Hardware Phone-App Dialer Codes (No PC Required)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {DIALER_USB_CODES.map((item) => (
                <div
                  key={item.code}
                  className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{item.vendor}</span>
                    <button
                      type="button"
                      onClick={() => copyText(item.code, item.code)}
                      className="px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 font-mono text-[11px] font-bold text-blue-700 flex items-center gap-1 cursor-pointer"
                    >
                      <span>{item.code}</span>
                      {copiedCode === item.code ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                  <div className="text-[11px] font-medium text-slate-700">{item.target}</div>
                  <div className="text-[11px] text-slate-500">{item.notes}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-[11px] text-slate-600 flex items-start gap-2">
            <HardDrive className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <span>
              <strong>Hardware Truth Note:</strong> Unauthenticated USB/AT toggles are blocked by Android 12–15 and One UI 6+ security patches when the screen is locked. Use <strong>AOA v2 HID Keyboard</strong>, <strong>Wireless Debugging Pairing</strong>, <strong>Bluetooth HID</strong>, or <strong>Device Owner Provisioning</strong> on unlocked or enterprise-enrolled devices.
            </span>
          </div>
        </section>
      </div>

      {/* PROTOCOL 6: SAMSUNG *#0808# USBSETTINGS COMPOSITIONS (DM / RMNET / RNDIS / ADPL / QDSS) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
              Protocol 6 · Samsung *#0808# USBSettings Composition &amp; Live Qualcomm / Diag Probes
            </div>
            <h3 className="text-base font-bold text-slate-900">
              DM (QCDM), RMNET (QMI), RNDIS, ADPL / ADPL(MDM) &amp; QDSS Trace Stack
            </h3>
            <p className="text-xs text-slate-600">
              Full coverage for all 10 Samsung <code className="font-mono">*#0808#</code> compositions—live WebUSB QCDM HDLC, QMI CTL/DMS, RNDIS control, QDSS CoreSight Bulk IN sampling, and Linux kernel (<code className="font-mono">qmi_wwan</code>, <code className="font-mono">qcserial</code>, <code className="font-mono">rndis_host</code>, <code className="font-mono">usbmon</code>) scripts.
            </p>
          </div>
          {usbReport?.samsungComposition && (
            <div className="px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-mono shrink-0">
              Detected: {usbReport.samsungComposition.matchedMode.label}
            </div>
          )}
        </div>

        {/* 10-Mode *#0808# Selector */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {SAMSUNG_USB_SETTINGS_MODES.map((m) => {
            const active = selectedUsb0808Mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelectedUsb0808Mode(m.id)}
                className={`px-2.5 py-2 rounded-xl border text-left text-[11px] font-mono transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 font-bold'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Live WebUSB Probes for DM, RMNET, RNDIS, QDSS */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isProbing0808}
            onClick={() => void handleRun0808ProtocolProbe('dm')}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            Probe DM / QCDM (HDLC 0x00 / 0x7C)
          </button>
          <button
            type="button"
            disabled={isProbing0808}
            onClick={() => void handleRun0808ProtocolProbe('rmnet')}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            Probe RMNET / QMI (QMUX CTL)
          </button>
          <button
            type="button"
            disabled={isProbing0808}
            onClick={() => void handleRun0808ProtocolProbe('rndis')}
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold cursor-pointer"
          >
            Probe RNDIS (0xE0/0x01/0x03)
          </button>
          <button
            type="button"
            disabled={isProbing0808}
            onClick={() => void handleRun0808ProtocolProbe('qdss')}
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold cursor-pointer"
          >
            Sample QDSS CoreSight Trace
          </button>
        </div>

        {/* Selected Mode Details & Linux Script */}
        {(() => {
          const modeObj =
            SAMSUNG_USB_SETTINGS_MODES.find((m) => m.id === selectedUsb0808Mode) ||
            SAMSUNG_USB_SETTINGS_MODES[0];
          return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 font-mono">{modeObj.label}</span>
                  <button
                    type="button"
                    onClick={() => copyText(modeObj.linuxSetupScript, `0808-${modeObj.id}`)}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedCode === `0808-${modeObj.id}` ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>Copy Linux Script</span>
                  </button>
                </div>
                <p className="text-slate-600">{modeObj.summary}</p>
                <div className="text-[11px] font-mono text-slate-500">
                  Linux Modules: {modeObj.linuxKernelModules.join(' · ')}
                </div>
                <pre className="p-2.5 rounded-lg bg-slate-950 text-slate-100 font-mono text-[11px] whitespace-pre-wrap break-words overflow-x-auto">
                  {modeObj.linuxSetupScript}
                </pre>
              </div>

              <pre className="p-3.5 rounded-xl border border-slate-200 bg-slate-950 text-slate-100 font-mono text-[11px] whitespace-pre-wrap break-words min-h-[180px] max-h-64 overflow-y-auto">
                {usb0808Log.length > 0
                  ? usb0808Log.join('\n')
                  : '// Click DM/QCDM, RMNET/QMI, RNDIS, or QDSS above to execute live WebUSB composition probes.'}
              </pre>
            </div>
          );
        })()}
      </section>
    </div>
  );
};
