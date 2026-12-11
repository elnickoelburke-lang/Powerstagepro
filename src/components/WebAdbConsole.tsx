import React, { useState, useEffect, useRef } from 'react';
import { OEMProfile, DeviceAdminState, DeviceDeveloperState } from '../types';
import { AdbLogcatEntry, AdbPackageInfo } from '../utils/webAdbProtocol';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import {
  executeLiveAdbShell,
  executeLiveFastboot,
  executeLiveHostAdb,
} from '../utils/hardwareAdbBridge';
import {
  unifiedTransportMesh,
  type UnifiedMeshSnapshot,
} from '../utils/unifiedTransportMesh';
import {
  Terminal,
  Usb,
  ShieldCheck,
  Play,
  RotateCcw,
  RefreshCw,
  Send,
  Zap,
  HelpCircle,
  Layers,
  Settings,
  Bell,
  Unlock,
  SlidersHorizontal,
  Activity,
  Wrench,
} from 'lucide-react';

interface WebAdbConsoleProps {
  selectedProfile: OEMProfile;
  isDeviceProvisioned: boolean;
  onExecuteSetupExit: () => void;
  adminState?: DeviceAdminState;
  onGrantAdmin?: (isOwner?: boolean) => void;
  onLogTelemetry: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
  developerState?: DeviceDeveloperState;
  onToggleAdbDebugging?: (enabled?: boolean) => void;
  onToggleOemUnlock?: (enabled?: boolean) => void;
  onFlashPartition?: (partition: string, filename: string) => void;
}

export const WebAdbConsole: React.FC<WebAdbConsoleProps> = ({
  selectedProfile,
  isDeviceProvisioned,
  onExecuteSetupExit,
  adminState,
  onGrantAdmin,
  onLogTelemetry,
  developerState = {
    isAdbEnabled: false,
    isAdbAuthorized: false,
    isOemUnlockAllowed: false,
    isBootloaderUnlocked: false,
  },
  onToggleAdbDebugging,
  onToggleOemUnlock,
  onFlashPartition,
}) => {
  const [connectionStatus, setConnectionStatus] = useState<
    'disconnected' | 'pairing' | 'connected' | 'error'
  >(sharedWebUsbAdb.isConnected() ? 'connected' : 'disconnected');

  const initialSession = sharedWebUsbAdb.getSessionInfo();
  const [deviceInfo, setDeviceInfo] = useState({
    productName: initialSession?.productName || selectedProfile.name,
    manufacturerName: initialSession?.manufacturerName || selectedProfile.manufacturer,
    serialNumber: initialSession?.serialNumber || 'NO USB SESSION',
    model: initialSession?.productName || selectedProfile.name,
    selinuxStatus: 'Unprobed',
    isProvisioned: isDeviceProvisioned,
    setupPackage: selectedProfile.setupPackage,
  });

  const [activeTab, setActiveTab] = useState<'terminal' | 'macros' | 'logcat' | 'packages' | 'pairing_guide'>('terminal');

  const [commandInput, setCommandInput] = useState<string>('');
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [terminalOutput, setTerminalOutput] = useState<Array<{ type: 'input' | 'output' | 'error' | 'system'; text: string }>>([
    { type: 'system', text: 'WebADB Browser Console Ready [WebUSB Native + Host Companion Fallback]' },
    { type: 'system', text: `Target Profile: ${selectedProfile.name} (${selectedProfile.setupPackage})` },
    { type: 'system', text: 'Click "Connect USB Device" to claim a physical handset or enter a live command ("help" for syntax).' },
  ]);
  const terminalEndRef = useRef<HTMLDivElement>(null);

  const [isLoadingLogcat, setIsLoadingLogcat] = useState<boolean>(false);
  const [logcatFilter, setLogcatFilter] = useState<string>('ALL');
  const [logcatEntries, setLogcatEntries] = useState<AdbLogcatEntry[]>([]);

  const [packageSearch, setPackageSearch] = useState<string>('');
  const [installedPackages, setInstalledPackages] = useState<AdbPackageInfo[]>([]);
  const [isLoadingPackages, setIsLoadingPackages] = useState<boolean>(false);

  const [meshSnap, setMeshSnap] = useState<UnifiedMeshSnapshot>(() =>
    unifiedTransportMesh.getSnapshot()
  );

  useEffect(() => {
    return unifiedTransportMesh.subscribe((snap) => {
      setMeshSnap(snap);
      if (snap.liveCount > 0 || sharedWebUsbAdb.isConnected()) {
        setConnectionStatus('connected');
      } else {
        setConnectionStatus((prev) => (prev === 'pairing' ? prev : 'disconnected'));
      }
    });
  }, []);

  useEffect(() => {
    setDeviceInfo(prev => ({
      ...prev,
      isProvisioned: isDeviceProvisioned,
      setupPackage: selectedProfile.setupPackage,
    }));
  }, [isDeviceProvisioned, selectedProfile]);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [terminalOutput]);

  const appendOutput = (type: 'input' | 'output' | 'error' | 'system', text: string) => {
    setTerminalOutput(prev => [...prev, { type, text }]);
  };

  const handleConnectWebUsb = async () => {
    const usb = (navigator as any).usb;
    if (!usb) {
      appendOutput('error', '[HARDWARE REQUIRED] WebUSB is not supported in this browser. Use Chromium (Chrome/Edge) over HTTPS.');
      return;
    }

    setConnectionStatus('pairing');
    try {
      const session = await sharedWebUsbAdb.connectAndAuthenticate((statusMsg) => {
        appendOutput('system', `[WebUSB ADB] ${statusMsg}`);
      });

      const [realModel, realRelease, realSelinux] = await Promise.all([
        sharedWebUsbAdb.shell('getprop ro.product.model').catch(() => ''),
        sharedWebUsbAdb.shell('getprop ro.build.version.release').catch(() => ''),
        sharedWebUsbAdb.shell('getenforce').catch(() => 'Unprobed'),
      ]);

      const resolvedModel = realModel.trim() || session.productName || selectedProfile.name;
      setConnectionStatus('connected');
      setDeviceInfo({
        productName: resolvedModel,
        manufacturerName: session.manufacturerName || selectedProfile.manufacturer,
        serialNumber: session.serialNumber,
        model: resolvedModel,
        selinuxStatus: realSelinux.trim() || 'Enforcing',
        isProvisioned: isDeviceProvisioned,
        setupPackage: selectedProfile.setupPackage,
      });

      appendOutput('system', `[WebUSB ADB] Connected to ${resolvedModel} (Android ${realRelease.trim() || 'Unknown'}, SN ${session.serialNumber}).`);
      onLogTelemetry('success', `[WebADB] Connected physical device ${resolvedModel} (${session.serialNumber})`);
    } catch (err: any) {
      if (err?.name === 'NotFoundError') {
        setConnectionStatus(sharedWebUsbAdb.isConnected() ? 'connected' : 'disconnected');
        appendOutput('system', '[WebUSB] Device selection cancelled.');
      } else {
        setConnectionStatus('error');
        appendOutput('error', `[WebUSB Error] ${err?.message || 'Failed to complete ADB handshake'}`);
      }
    }
  };

  const handlePollHardware = async () => {
    setIsExecuting(true);
    try {
      const snap = await unifiedTransportMesh.raceAllChannels(true);
      const probe = await unifiedTransportMesh.executeWithMeshFailover(
        'getprop ro.product.model ; echo "---SELINUX---" ; getenforce ; echo "---SERIAL---" ; getprop ro.serialno'
      );
      if (probe.ok) {
        const [modelPart, restPart = ''] = probe.stdout.split('---SELINUX---');
        const [selinuxPart = 'Unprobed', serialPart = ''] = restPart.split('---SERIAL---');
        const session = sharedWebUsbAdb.getSessionInfo();
        setConnectionStatus('connected');
        setDeviceInfo((prev) => ({
          ...prev,
          model: modelPart.trim() || session?.productName || snap.convergedDeviceLabel || prev.model,
          serialNumber: serialPart.trim() || session?.serialNumber || probe.usedChannelId.toUpperCase(),
          selinuxStatus: selinuxPart.trim() || prev.selinuxStatus,
        }));
        appendOutput(
          'system',
          `[${probe.transport}] Live probe OK (${probe.latencyMs}ms): ${modelPart.trim() || snap.primaryLabel}`
        );
        return;
      }
      const hostRes = await executeLiveHostAdb('devices -l');
      if (!hostRes.ok) {
        setConnectionStatus('disconnected');
        appendOutput('error', `[HARDWARE REQUIRED] ${hostRes.error}`);
      } else {
        setConnectionStatus('connected');
        appendOutput('output', hostRes.stdout || 'No host ADB devices attached.');
      }
    } finally {
      setIsExecuting(false);
    }
  };

  const handleExecuteAdbCommand = async (cmdStr?: string) => {
    const cmd = (cmdStr || commandInput).trim();
    if (!cmd) return;

    appendOutput('input', `$ ${cmd}`);
    if (!cmdStr) {
      setCommandHistory(prev => [cmd, ...prev.slice(0, 30)]);
      setHistoryIndex(-1);
      setCommandInput('');
    }

    const lower = cmd.toLowerCase();
    if (lower === 'clear' || lower === 'cls') {
      setTerminalOutput([]);
      return;
    }

    if (lower === 'help') {
      appendOutput(
        'output',
        `Live Hardware ADB Commands:
  adb devices -l                      List host USB/ADB devices (via Host Bridge)
  adb shell <command>                 Execute shell command over WebUSB or Host Bridge
  settings put global device_provisioned 1
  settings put secure user_setup_complete 1
  pm list packages                    List installed packages from connected phone
  pm disable-user --user 0 <pkg>      Disable package on connected phone
  pm enable <pkg>                     Enable package on connected phone
  dpm set-device-owner <component>    Bind DPC on connected phone
  getprop sys.boot_completed          Query boot status on connected phone
  dumpsys battery                     Inspect live battery telemetry
  adb reboot [bootloader|recovery]    Reboot attached device
  clear                               Clear console output`
      );
      return;
    }

    setIsExecuting(true);
    try {
      if (lower.startsWith('fastboot ')) {
        const fbCmd = cmd.replace(/^fastboot\s+/i, '');
        const fbRes = await executeLiveFastboot(fbCmd);
        if (!fbRes.ok) {
          appendOutput('error', `[${fbRes.transport}] ${fbRes.error || 'Fastboot execution failed.'}`);
        } else {
          appendOutput('output', fbRes.stdout.trim() || `[${fbRes.transport}] Fastboot OK`);
        }
        onLogTelemetry(fbRes.ok ? 'action' : 'warn', `[Fastboot · ${fbRes.transport}] ${fbCmd}`, cmd);
        return;
      }

      if (lower.startsWith('adb devices') || lower.startsWith('adb reboot') || lower.startsWith('adb pair') || lower.startsWith('adb connect')) {
        const res = await executeLiveHostAdb(cmd.replace(/^adb\s+/i, ''));
        if (!res.ok) {
          appendOutput('error', `[HARDWARE REQUIRED] ${res.error || 'Execution failed'}`);
        } else {
          appendOutput('output', res.stdout.trim() || `[${res.transport}] OK`);
          onLogTelemetry('action', `[${res.transport}] ${cmd}`, cmd);
        }
        return;
      }

      const shellCmd = cmd.replace(/^adb\s+shell\s+/i, '');
      const meshRes = await unifiedTransportMesh.executeWithMeshFailover(shellCmd);
      const res = meshRes.ok
        ? meshRes
        : await executeLiveAdbShell(shellCmd);
      if (!res.ok) {
        appendOutput('error', `[HARDWARE REQUIRED] ${res.error || 'ADB execution failed'}`);
        onLogTelemetry('warn', `[WebADB Blocked] ${res.error || 'No hardware connected'}`, cmd);
        return;
      }

      appendOutput('output', res.stdout.trim() || `[${res.transport}] OK (exit 0)`);
      onLogTelemetry('action', `[${res.transport}] ${shellCmd}`, shellCmd);

      if (lower.includes('am start') && lower.includes('home')) {
        onExecuteSetupExit();
      }
      if (lower.includes('dpm set-device-owner') && onGrantAdmin) {
        onGrantAdmin(true);
      }
    } catch (err: any) {
      appendOutput('error', `[Hardware Error] ${err?.message || 'Transfer failed'}`);
    } finally {
      setIsExecuting(false);
    }
  };

  const handleRunFullProvisionMacro = async () => {
    appendOutput('system', `Executing 4-step live hardware provisioning on ${selectedProfile.name} (${selectedProfile.setupPackage})...`);
    const steps = [
      'settings put global device_provisioned 1',
      'settings put secure user_setup_complete 1',
      `pm disable-user --user 0 ${selectedProfile.setupPackage}`,
      'am start -a android.intent.action.MAIN -c android.intent.category.HOME',
    ];
    for (const step of steps) {
      appendOutput('input', `$ adb shell ${step}`);
      const res = await executeLiveAdbShell(step);
      if (!res.ok) {
        appendOutput('error', `[HARDWARE REQUIRED] Macro halted at "${step}": ${res.error}`);
        onLogTelemetry('warn', `[Macro Halted] ${res.error}`, step);
        return;
      }
      appendOutput('output', res.stdout.trim() || `[${res.transport}] OK`);
    }
    onExecuteSetupExit();
    appendOutput('system', '[OK] Live hardware provisioning sequence completed.');
  };

  const handleFetchLiveLogcat = async () => {
    setIsLoadingLogcat(true);
    try {
      const res = await executeLiveAdbShell('logcat -d -t 80 -v time');
      if (!res.ok) {
        setLogcatEntries([]);
        appendOutput('error', `[HARDWARE REQUIRED] Logcat read failed: ${res.error}`);
        return;
      }
      const parsed: AdbLogcatEntry[] = [];
      const lines = (res.stdout || '').split(/\r?\n/).filter(Boolean);
      lines.forEach((line, idx) => {
        const m = line.match(/^(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+([VDIWEF])\/([^\(]+)\(\s*(\d+)\):\s*(.*)$/);
        if (m) {
          parsed.push({
            id: `lc-${idx}-${m[1]}`,
            timestamp: m[1],
            level: m[2] as AdbLogcatEntry['level'],
            tag: m[3].trim(),
            pid: parseInt(m[4], 10) || 0,
            tid: parseInt(m[4], 10) || 0,
            message: m[5],
          });
        } else {
          parsed.push({
            id: `lc-raw-${idx}`,
            timestamp: new Date().toLocaleTimeString(),
            level: 'I',
            tag: 'logcat',
            pid: 0,
            tid: 0,
            message: line,
          });
        }
      });
      setLogcatEntries(parsed.reverse());
    } finally {
      setIsLoadingLogcat(false);
    }
  };

  const handleLoadLivePackages = async () => {
    setIsLoadingPackages(true);
    try {
      const res = await executeLiveAdbShell('pm list packages -e ; echo "---DISABLED---" ; pm list packages -d');
      if (!res.ok) {
        appendOutput('error', `[HARDWARE REQUIRED] Package enumeration failed: ${res.error}`);
        return;
      }
      const lines = (res.stdout || '').split(/\r?\n/);
      let isDisabled = false;
      const list: AdbPackageInfo[] = [];
      for (const line of lines) {
        const t = line.trim();
        if (t === '---DISABLED---') {
          isDisabled = true;
          continue;
        }
        if (t.startsWith('package:')) {
          const pkg = t.slice(8).trim();
          if (pkg) {
            list.push({
              packageName: pkg,
              isSystem: pkg.startsWith('com.android.') || pkg.startsWith('com.google.android.') || pkg.startsWith('com.sec.'),
              isEnabled: !isDisabled,
            });
          }
        }
      }
      setInstalledPackages(list);
    } finally {
      setIsLoadingPackages(false);
    }
  };

  const filteredLogcat = logcatEntries.filter(l => logcatFilter === 'ALL' || l.level === logcatFilter);

  return (
    <div className="space-y-5">
      {/* WebADB Light Station Header */}
      <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-[#0071e3] shrink-0">
              <Terminal className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 tracking-tight">
                  WebADB Live Hardware Console
                </h2>
                <span className="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-blue-50 text-[#0071e3] border border-blue-200 font-mono">
                  {meshSnap.primaryChannelId ? meshSnap.primaryLabel : 'Unified Any-Transport'}
                </span>
                <span
                  className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border font-mono ${
                    connectionStatus === 'connected' || meshSnap.liveCount > 0
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {connectionStatus === 'connected' || meshSnap.liveCount > 0
                    ? `Live Transport (${meshSnap.liveCount} active)`
                    : 'Awaiting Live Hardware'}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Dispatch any shell, package manager, logcat, or Fastboot command across WebSocket Localhost Bridge (:8765), On-Device WebView, WebUSB, Switchboard WSS, or Hotspot TCP.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleConnectWebUsb}
              className="px-3.5 py-2 bg-[#0071e3] hover:bg-[#0077ed] text-white font-semibold text-xs rounded-xl shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>{connectionStatus === 'connected' ? 'Reconnect USB Device' : 'Connect USB Device'}</span>
            </button>

            <button
              type="button"
              onClick={handlePollHardware}
              disabled={isExecuting}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs rounded-xl border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#0071e3] ${isExecuting ? 'animate-spin' : ''}`} />
              <span>Probe Hardware</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                const nextState = !developerState.isAdbEnabled;
                await handleExecuteAdbCommand(`settings put global adb_enabled ${nextState ? '1' : '0'}`);
                onToggleAdbDebugging?.(nextState);
              }}
              className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs rounded-xl border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5 text-emerald-600" />
              <span>{developerState.isAdbEnabled ? 'ADB: ON' : 'Set adb_enabled=1'}</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                const nextOem = !developerState.isBootloaderUnlocked;
                await handleExecuteAdbCommand(`fastboot ${nextOem ? 'flashing unlock' : 'flashing lock'}`);
                onToggleOemUnlock?.(nextOem);
              }}
              className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs rounded-xl border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5 text-amber-600" />
              <span>{developerState.isBootloaderUnlocked ? 'Fastboot Lock' : 'Fastboot Unlock'}</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                await handleExecuteAdbCommand('fastboot getvar current-slot');
                onFlashPartition?.('boot', 'boot_verified');
              }}
              className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs rounded-xl border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5 text-blue-600" />
              <span>Fastboot Probe</span>
            </button>
          </div>
        </div>

        {/* Live Hardware Status Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1 text-xs">
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Device Model</span>
            <span className="text-xs font-bold font-mono text-slate-900 truncate block mt-0.5">{deviceInfo.model}</span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Serial / USB</span>
            <span className="text-xs font-bold font-mono text-slate-900 truncate block mt-0.5">{deviceInfo.serialNumber}</span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">ADB Transport</span>
            <span className={`text-xs font-bold font-mono block mt-0.5 ${connectionStatus === 'connected' ? 'text-emerald-700' : 'text-slate-500'}`}>
              {connectionStatus === 'connected' ? 'LIVE USB' : 'OFFLINE'}
            </span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">SELinux Mode</span>
            <span className="text-xs font-bold font-mono text-slate-900 block mt-0.5">{deviceInfo.selinuxStatus}</span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Setup Status</span>
            <span className={`text-xs font-bold font-mono block mt-0.5 ${deviceInfo.isProvisioned ? 'text-emerald-700' : 'text-amber-700'}`}>
              {deviceInfo.isProvisioned ? 'PROVISIONED' : 'OOBE ACTIVE'}
            </span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Admin Privileges</span>
            <span className={`text-xs font-bold font-mono block mt-0.5 ${adminState?.isActive ? 'text-purple-700' : 'text-slate-500'}`}>
              {adminState?.isActive ? (adminState.isDeviceOwner ? 'Device Owner' : 'Admin Active') : 'None'}
            </span>
          </div>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap border-b border-slate-200 bg-white rounded-t-xl px-4 gap-4 text-xs font-medium">
        {[
          { id: 'terminal' as const, label: 'Interactive Shell', icon: Terminal },
          { id: 'macros' as const, label: 'Staging Macros', icon: Zap },
          { id: 'logcat' as const, label: `Live Logcat (${logcatEntries.length})`, icon: Activity },
          { id: 'packages' as const, label: `Package Manager (${installedPackages.length})`, icon: Layers },
          { id: 'pairing_guide' as const, label: 'Pairing Guide', icon: HelpCircle },
        ].map(t => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`py-3 flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                active ? 'border-[#0071e3] text-[#0071e3] font-semibold' : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Interactive Shell */}
      {activeTab === 'terminal' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm flex flex-col h-[500px]">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 font-mono text-slate-700">
              <span className={`w-2.5 h-2.5 rounded-full ${connectionStatus === 'connected' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
              <span>shell@{deviceInfo.model.toLowerCase().replace(/\s+/g, '_')}:/$</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTerminalOutput([])}
                className="text-[11px] text-slate-600 hover:text-slate-900 px-2 py-1 rounded bg-white border border-slate-200 cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => void handleExecuteAdbCommand('help')}
                className="text-[11px] text-[#0071e3] hover:underline px-2 py-1 rounded bg-blue-50 border border-blue-200 cursor-pointer"
              >
                Help
              </button>
            </div>
          </div>

          <div className="flex-1 p-4 font-mono text-xs overflow-y-auto space-y-1.5 bg-slate-50 text-slate-900 select-text">
            {terminalOutput.map((line, idx) => (
              <div key={idx} className="leading-relaxed">
                {line.type === 'input' ? (
                  <span className="text-blue-700 font-bold">{line.text}</span>
                ) : line.type === 'system' ? (
                  <span className="text-slate-600">{line.text}</span>
                ) : line.type === 'error' ? (
                  <span className="text-rose-700 font-medium">{line.text}</span>
                ) : (
                  <pre className="text-emerald-800 whitespace-pre-wrap font-mono">{line.text}</pre>
                )}
              </div>
            ))}
            <div ref={terminalEndRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleExecuteAdbCommand();
            }}
            className="p-3 bg-slate-50 border-t border-slate-200 flex items-center gap-2"
          >
            <span className="text-[#0071e3] font-mono text-xs font-bold pl-1">$</span>
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp' && commandHistory.length > 0) {
                  e.preventDefault();
                  const next = Math.min(historyIndex + 1, commandHistory.length - 1);
                  setHistoryIndex(next);
                  setCommandInput(commandHistory[next]);
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  const next = historyIndex - 1;
                  setHistoryIndex(next < 0 ? -1 : next);
                  setCommandInput(next < 0 ? '' : commandHistory[next]);
                }
              }}
              placeholder="Enter live ADB command (e.g. 'getprop ro.product.model', 'pm list packages', 'help')..."
              className="flex-1 bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-900 font-mono text-xs focus:outline-none focus:border-[#0071e3]"
            />
            <button
              type="submit"
              disabled={isExecuting}
              className="px-4 py-1.5 bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <span>{isExecuting ? 'Running...' : 'Execute'}</span>
              <Send className="w-3 h-3" />
            </button>
          </form>
        </div>
      )}

      {/* Tab 2: Live Hardware Macros */}
      {activeTab === 'macros' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="p-5 rounded-xl bg-white border border-emerald-200 space-y-3 shadow-sm">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900">1-Click Live OOBE Provisioning</h4>
              <p className="text-xs text-slate-600 mt-1">
                Sequentially commits <code>device_provisioned=1</code>, <code>user_setup_complete=1</code>, disables <code>{selectedProfile.setupPackage}</code>, and launches Home on attached hardware.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleRunFullProvisionMacro()}
              className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Execute on Attached Phone</span>
            </button>
          </div>

          <div className="p-5 rounded-xl bg-white border border-slate-200 space-y-3 shadow-sm">
            <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900">Bind Device Owner (DPC)</h4>
              <p className="text-xs text-slate-600 mt-1">
                Dispatches <code>dpm set-device-owner</code> over live ADB for enterprise policy binding.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleExecuteAdbCommand('dpm set-device-owner com.powerstage.staging/.PowerStageAdminReceiver')}
              className="w-full py-2 px-3 bg-purple-600 hover:bg-purple-500 text-white font-semibold text-xs rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>Set Device Owner via ADB</span>
            </button>
          </div>

          <div className="p-5 rounded-xl bg-white border border-slate-200 space-y-3 shadow-sm">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#0071e3] border border-blue-200 flex items-center justify-center">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900">Disable Setup Wizard Only</h4>
              <p className="text-xs text-slate-600 mt-1">
                Executes <code>pm disable-user --user 0 {selectedProfile.setupPackage}</code> over live ADB.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleExecuteAdbCommand(`pm disable-user --user 0 ${selectedProfile.setupPackage}`)}
              className="w-full py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-900 font-semibold text-xs rounded-lg border border-slate-200 transition-all cursor-pointer"
            >
              Disable {selectedProfile.setupPackage.split('.').pop()}
            </button>
          </div>

          <div className="p-5 rounded-xl bg-white border border-slate-200 space-y-3 shadow-sm">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900">Reboot to Bootloader / Recovery</h4>
              <p className="text-xs text-slate-600 mt-1">
                Transitions the attached USB device into Fastboot bootloader or Recovery partition.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleExecuteAdbCommand('adb reboot bootloader')}
                className="py-2 px-2 bg-slate-100 hover:bg-slate-200 text-slate-900 font-semibold text-xs rounded-lg border border-slate-200 cursor-pointer"
              >
                Bootloader
              </button>
              <button
                type="button"
                onClick={() => void handleExecuteAdbCommand('adb reboot recovery')}
                className="py-2 px-2 bg-slate-100 hover:bg-slate-200 text-slate-900 font-semibold text-xs rounded-lg border border-slate-200 cursor-pointer"
              >
                Recovery
              </button>
            </div>
          </div>

          <div className="p-5 rounded-xl bg-white border border-slate-200 space-y-3 shadow-sm">
            <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 flex items-center justify-center">
              <Settings className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900">Open Settings / Expand Shade</h4>
              <p className="text-xs text-slate-600 mt-1">
                Dispatches <code>android.settings.SETTINGS</code> or notification shade intents on hardware.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleExecuteAdbCommand('am start -a android.settings.SETTINGS')}
                className="py-2 px-2 bg-slate-100 hover:bg-slate-200 text-slate-900 font-semibold text-xs rounded-lg border border-slate-200 cursor-pointer"
              >
                Settings
              </button>
              <button
                type="button"
                onClick={() => void handleExecuteAdbCommand('cmd statusbar expand-notifications')}
                className="py-2 px-2 bg-slate-100 hover:bg-slate-200 text-slate-900 font-semibold text-xs rounded-lg border border-slate-200 flex items-center justify-center gap-1 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Shade</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Live Logcat Snapshot */}
      {activeTab === 'logcat' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm flex flex-col h-[500px]">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-mono text-slate-700">
              <span className="font-bold">Live Hardware Logcat (`logcat -d -t 80`)</span>
              <span className="text-slate-500">({filteredLogcat.length} lines)</span>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={logcatFilter}
                onChange={(e) => setLogcatFilter(e.target.value)}
                className="px-2 py-1 rounded-lg bg-white border border-slate-300 text-xs text-slate-800"
              >
                {['ALL', 'V', 'D', 'I', 'W', 'E', 'F'].map(lvl => (
                  <option key={lvl} value={lvl}>Level: {lvl}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleFetchLiveLogcat()}
                disabled={isLoadingLogcat}
                className="px-3 py-1 rounded-lg bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isLoadingLogcat ? 'Reading USB...' : 'Read Live Logcat'}
              </button>
              <button
                type="button"
                onClick={() => setLogcatEntries([])}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-slate-900 text-xs cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="flex-1 p-3 font-mono text-[11px] overflow-y-auto space-y-1 bg-slate-50 text-slate-900">
            {filteredLogcat.length === 0 ? (
              <div className="p-6 text-center text-slate-500">
                No logcat buffer loaded. Connect a device and click &ldquo;Read Live Logcat&rdquo;.
              </div>
            ) : (
              filteredLogcat.map((log) => (
                <div key={log.id} className="flex items-start gap-2 leading-relaxed">
                  <span className="text-slate-500 shrink-0">{log.timestamp}</span>
                  <span className={`px-1 rounded text-[10px] font-bold shrink-0 border ${
                    log.level === 'E' || log.level === 'F' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                    log.level === 'W' ? 'bg-amber-50 text-amber-800 border-amber-200' :
                    log.level === 'I' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                    'bg-slate-100 text-slate-700 border-slate-200'
                  }`}>
                    {log.level}
                  </span>
                  <span className="text-blue-700 font-semibold shrink-0 max-w-[140px] truncate" title={log.tag}>
                    {log.tag}:
                  </span>
                  <span className="text-slate-800 break-all">{log.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Live Package Manager Inspector */}
      {activeTab === 'packages' && (
        <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Package Manager Inspector (Live `pm list packages`)</h3>
              <p className="text-xs text-slate-600">Query and toggle packages directly from the attached physical handset.</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={packageSearch}
                onChange={(e) => setPackageSearch(e.target.value)}
                placeholder="Filter packages..."
                className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-[#0071e3] font-mono w-48 sm:w-56"
              />
              <button
                type="button"
                onClick={() => void handleLoadLivePackages()}
                disabled={isLoadingPackages}
                className="px-3 py-1.5 rounded-lg bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isLoadingPackages ? 'Loading...' : 'Query Phone'}
              </button>
            </div>
          </div>

          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {installedPackages.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                Click &ldquo;Query Phone&rdquo; with a device attached to inspect installed system and user packages.
              </div>
            ) : (
              installedPackages
                .filter(p => p.packageName.toLowerCase().includes(packageSearch.toLowerCase()))
                .map((pkg, idx) => (
                  <div key={`${pkg.packageName}-${idx}`} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between text-xs font-mono">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${pkg.isEnabled ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                      <div className="truncate">
                        <span className="text-slate-900 font-semibold">{pkg.packageName}</span>
                        <span className="text-slate-500 text-[10px] block">
                          {pkg.isSystem ? 'System Package' : 'User App'} • {pkg.isEnabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleExecuteAdbCommand(pkg.isEnabled ? `pm disable-user --user 0 ${pkg.packageName}` : `pm enable ${pkg.packageName}`)}
                      className={`px-3 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
                        pkg.isEnabled
                          ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
                      }`}
                    >
                      {pkg.isEnabled ? 'Disable' : 'Enable'}
                    </button>
                  </div>
                ))
            )}
          </div>
        </div>
      )}

      {/* Tab 5: Pairing Guide */}
      {activeTab === 'pairing_guide' && (
        <div className="p-6 rounded-xl bg-white border border-slate-200 shadow-sm space-y-5 text-xs text-slate-700 leading-relaxed">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <HelpCircle className="w-4 h-4 text-[#0071e3]" />
            <span>How to Connect Any Physical Android Phone to WebADB</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
              <span className="w-6 h-6 rounded-lg bg-blue-100 text-[#0071e3] flex items-center justify-center font-bold text-xs">1</span>
              <h4 className="font-bold text-slate-900">Enable Developer Options</h4>
              <p className="text-slate-600">
                Open phone <strong>Settings &gt; About phone &gt; Software information</strong>. Tap <strong>&ldquo;Build number&rdquo; 7 times</strong> until developer options activate.
              </p>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
              <span className="w-6 h-6 rounded-lg bg-blue-100 text-[#0071e3] flex items-center justify-center font-bold text-xs">2</span>
              <h4 className="font-bold text-slate-900">Turn On USB Debugging</h4>
              <p className="text-slate-600">
                Go to <strong>Settings &gt; System &gt; Developer options</strong> and toggle <strong>&ldquo;USB debugging&rdquo;</strong> to ON.
              </p>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
              <span className="w-6 h-6 rounded-lg bg-blue-100 text-[#0071e3] flex items-center justify-center font-bold text-xs">3</span>
              <h4 className="font-bold text-slate-900">Authorize WebUSB in Browser</h4>
              <p className="text-slate-600">
                Plug in USB-C cable, click <strong>&ldquo;Connect USB Device&rdquo;</strong> above, and tap <strong>&ldquo;Always allow from this computer&rdquo;</strong> on the handset.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
