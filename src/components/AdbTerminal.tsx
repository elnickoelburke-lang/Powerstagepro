/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { 
  OEMProfile, 
  DeviceBootState, 
  DeviceHardwareSpecs, 
  CompatibilityReport, 
  DeviceAdminState, 
  DeviceDeveloperState 
} from '../types';
import {
  reportHardwareFailure,
  requestHardwareSafetyApproval,
} from '../utils/globalHardwareSafetyBus';
import { 
  Terminal, 
  Send, 
  Play, 
  Pause,
  Check, 
  Shield, 
  Bug, 
  Wrench, 
  Cpu, 
  RotateCcw, 
  AlertTriangle, 
  ShieldCheck, 
  XCircle,
  Wifi,
  Copy,
  Download,
  Trash2,
  Maximize2,
  Minimize2,
  Sliders,
  Layers,
  Sparkles,
  Smartphone,
  CheckCircle2,
  Lock,
  Unlock,
  Radio,
  ExternalLink,
  ChevronRight,
  HelpCircle,
  Activity,
  Zap,
  Info,
  Filter,
  Search,
  ArrowDown,
  RefreshCw,
  SlidersHorizontal,
  Key,
  ShieldAlert,
  X
} from 'lucide-react';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import { sharedHostWsClient } from '../utils/hostWebSocketClient';
import {
  executeHostBridgeCommand,
  loadHostBridgeConfig,
  pingHostBridge,
} from '../utils/dualPlaneCommandBus';

export interface AdbTerminalProps {
  selectedProfile: OEMProfile;
  isDeviceProvisioned: boolean;
  onExecuteSetupExit: () => void;
  onEnterRecovery?: () => void;
  onEnterFastboot?: () => void;
  onRepairBootPartition?: () => void;
  onReboot?: () => void;
  bootState?: DeviceBootState;
  isBootCorrupted?: boolean;
  deviceSpecs?: DeviceHardwareSpecs;
  compatibilityReport?: CompatibilityReport;
  onOpenDiagnostics?: () => void;
  adminState?: DeviceAdminState;
  developerState?: DeviceDeveloperState;
  onToggleAdbDebugging?: (enabled?: boolean) => void;
  onToggleOemUnlock?: (enabled?: boolean) => void;
  onFlashPartition?: (partition: string, filename: string) => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
  onOpenCrashTriage?: () => void;
}

export type LocalAdbMode = 'wireless_loopback' | 'shizuku' | 'root_su' | 'local_shell';
export type AdbTerminalView = 'shell' | 'logcat' | 'permissions';
export type LogcatLevel = 'ALL' | 'V' | 'D' | 'I' | 'W' | 'E' | 'F';

export interface LogcatEntry {
  id: string;
  timestamp: string;
  pid: number;
  tid: number;
  level: 'V' | 'D' | 'I' | 'W' | 'E' | 'F';
  tag: string;
  message: string;
}

export interface StagingPermissionItem {
  id: string;
  name: string;
  permissionString: string;
  type: 'pm_grant' | 'appops' | 'dumpsys';
  opName?: string;
  description: string;
  category: 'core' | 'enterprise' | 'diagnostics';
  status: 'idle' | 'granting' | 'granted' | 'declined' | 'dual_enforced' | 'error';
  commandPreview: string;
}

interface TerminalTab {
  id: string;
  title: string;
  mode: LocalAdbMode;
  history: { cmd: string; output: string; timestamp: string; isError?: boolean }[];
}

export const AdbTerminal: React.FC<AdbTerminalProps> = ({
  selectedProfile,
  isDeviceProvisioned,
  onExecuteSetupExit,
  onEnterRecovery,
  onEnterFastboot,
  onRepairBootPartition,
  onReboot,
  bootState = 'home_screen',
  isBootCorrupted = false,
  deviceSpecs,
  compatibilityReport,
  onOpenDiagnostics,
  adminState,
  developerState,
  onToggleAdbDebugging,
  onToggleOemUnlock,
  onFlashPartition,
  onLogTelemetry,
  onOpenCrashTriage,
}) => {
  void onEnterRecovery;
  void onEnterFastboot;
  void onRepairBootPartition;
  void onReboot;
  void bootState;
  void isBootCorrupted;
  void deviceSpecs;
  void compatibilityReport;
  void onOpenDiagnostics;
  void developerState;
  void onToggleAdbDebugging;
  void onToggleOemUnlock;
  void onFlashPartition;

  // Navigation View: Shell, Live Logcat Stream, Automated Permissions
  const [activeView, setActiveView] = useState<AdbTerminalView>('shell');

  // Connection & Mode States
  const [selectedMode, setSelectedMode] = useState<LocalAdbMode>('wireless_loopback');
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'connecting' | 'pairing' | 'disconnected'>('disconnected');
  const [activeTransportLabel, setActiveTransportLabel] = useState<string>('Hardware Disconnected');
  
  // Wireless ADB Pairing & Connect Inputs (dispatched via Host Companion ADB)
  const [connectHost, setConnectHost] = useState<string>('192.168.1.104');
  const [connectPort, setConnectPort] = useState<string>('5555');
  const [pairingPort, setPairingPort] = useState<string>('37199');
  const [pairingCode, setPairingCode] = useState<string>('');
  const [isPairingModalOpen, setIsPairingModalOpen] = useState<boolean>(false);

  // Terminal Sessions / Tabs (live hardware history only)
  const [tabs, setTabs] = useState<TerminalTab[]>([
    {
      id: 'session-1',
      title: 'adb-shell',
      mode: 'wireless_loopback',
      history: []
    }
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('session-1');

  // Sync live hardware availability without spamming host-bridge network probes
  useEffect(() => {
    let cancelled = false;
    const updateFromLocalState = (hostSnap = sharedHostWsClient.getSnapshot()) => {
      if (cancelled) return;
      if (sharedWebUsbAdb.isConnected()) {
        const info = sharedWebUsbAdb.getSessionInfo();
        setConnectionStatus('connected');
        setActiveTransportLabel(`WebUSB ADB (${info?.serialNumber || 'Attached'})`);
        return;
      }
      if (sharedWebUsbFastboot.isConnected()) {
        const info = sharedWebUsbFastboot.getSessionInfo();
        setConnectionStatus('connected');
        setActiveTransportLabel(`WebUSB Fastboot (${info?.serialNumber || 'Attached'})`);
        return;
      }
      if (hostSnap.connected && hostSnap.authenticated) {
        setConnectionStatus('connected');
        setActiveTransportLabel(`Host Companion ADB (${hostSnap.hostname || '127.0.0.1'})`);
      } else {
        setConnectionStatus('disconnected');
        setActiveTransportLabel('No Hardware Connected');
      }
    };

    updateFromLocalState();
    const unsubHost = sharedHostWsClient.subscribe((snap) => updateFromLocalState(snap));

    if (!sharedWebUsbAdb.isConnected() && !sharedWebUsbFastboot.isConnected()) {
      void pingHostBridge(loadHostBridgeConfig(), { silent: true }).then((hostStatus) => {
        if (!cancelled && hostStatus.online && !sharedWebUsbAdb.isConnected() && !sharedWebUsbFastboot.isConnected()) {
          setConnectionStatus('connected');
          setActiveTransportLabel(`Host Companion ADB (${hostStatus.hostname || '127.0.0.1'})`);
        }
      });
    }

    const syncUsb = () => updateFromLocalState();
    let usb: any = null;
    try {
      usb = typeof navigator !== 'undefined' ? (navigator as any).usb : null;
      usb?.addEventListener?.('connect', syncUsb);
      usb?.addEventListener?.('disconnect', syncUsb);
    } catch {
      // Ignore WebUSB listener restrictions
    }
    window.addEventListener('focus', syncUsb);

    return () => {
      cancelled = true;
      unsubHost();
      window.removeEventListener('focus', syncUsb);
      try {
        usb?.removeEventListener?.('connect', syncUsb);
        usb?.removeEventListener?.('disconnect', syncUsb);
      } catch {
        // ignore
      }
    };
  }, []);

  // Input & Command History States
  const [commandInput, setCommandInput] = useState<string>('');
  const [commandHistoryList, setCommandHistoryList] = useState<string[]>([
    'settings get global device_provisioned',
    'getprop ro.product.model',
    'pm list packages -s | grep setup',
    'settings put global device_provisioned 1',
    'am start -c android.intent.category.HOME -a android.intent.action.MAIN'
  ]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);

  // Terminal UI Controls
  const [fontSize, setFontSize] = useState<'sm' | 'base' | 'lg'>('sm');
  const [copiedKey, setCopiedKey] = useState<boolean>(false);
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [isSuperuser, setIsSuperuser] = useState<boolean>(false);

  const terminalEndRef = useRef<HTMLDivElement>(null);
  const commandInputRef = useRef<HTMLInputElement>(null);
  const logcatEndRef = useRef<HTMLDivElement>(null);

  const activeTab = tabs.find(t => t.id === activeTabId) || tabs[0];

  // =========================================================================
  // REAL-TIME LOGCAT STREAMING STATE (LIVE HARDWARE POLL)
  // =========================================================================
  const [isLogcatStreaming, setIsLogcatStreaming] = useState<boolean>(false);
  const [logcatFilterLevel, setLogcatFilterLevel] = useState<LogcatLevel>('ALL');
  const [logcatTagFilter, setLogcatTagFilter] = useState<string>('');
  const [logcatSearchQuery, setLogcatSearchQuery] = useState<string>('');
  const [logcatAutoScroll, setLogcatAutoScroll] = useState<boolean>(true);
  const [copiedLogcatId, setCopiedLogcatId] = useState<string | null>(null);

  const [logcatBuffer, setLogcatBuffer] = useState<LogcatEntry[]>([]);

  const parseLogcatLines = (raw: string): LogcatEntry[] => {
    const entries: LogcatEntry[] = [];
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('---------')) continue;
      // Match standard threadtime: MM-DD HH:MM:SS.mmm PID TID L TAG: msg
      const tt = line.match(/^(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEF])\s+([^:]+):\s*(.*)$/);
      if (tt) {
        entries.push({
          id: `lc-${tt[1]}-${tt[2]}-${i}`,
          timestamp: tt[1],
          pid: Number(tt[2]),
          tid: Number(tt[3]),
          level: tt[4] as LogcatEntry['level'],
          tag: tt[5].trim(),
          message: tt[6],
        });
        continue;
      }
      // Fallback brief: L/TAG( PID): msg
      const br = line.match(/^([VDIWEF])\/([^\(]+)\(\s*(\d+)\):\s*(.*)$/);
      if (br) {
        entries.push({
          id: `lc-b-${Date.now()}-${i}`,
          timestamp: new Date().toLocaleTimeString([], { hour12: false }),
          pid: Number(br[3]),
          tid: Number(br[3]),
          level: br[1] as LogcatEntry['level'],
          tag: br[2].trim(),
          message: br[4],
        });
      }
    }
    return entries;
  };

  useEffect(() => {
    if (!isLogcatStreaming) return;
    let active = true;

    const pullLiveLogcat = async () => {
      let raw = '';
      if (sharedWebUsbAdb.isConnected()) {
        try {
          raw = await sharedWebUsbAdb.shell('logcat -d -v threadtime -t 60');
        } catch {
          raw = '';
        }
      } else {
        const cfg = loadHostBridgeConfig();
        const status = await pingHostBridge(cfg, { silent: true });
        if (status.online) {
          const res = await executeHostBridgeCommand(cfg, 'adb logcat -d -v threadtime -t 60');
          if (res.ok) raw = res.stdout;
        }
      }
      if (!active || !raw.trim()) return;
      const parsed = parseLogcatLines(raw);
      if (parsed.length > 0) {
        setLogcatBuffer(parsed.slice(-250));
      }
    };

    void pullLiveLogcat();
    const interval = setInterval(() => void pullLiveLogcat(), 3000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [isLogcatStreaming]);

  // Logcat autoscroll
  useEffect(() => {
    if (activeView === 'logcat' && logcatAutoScroll && logcatEndRef.current) {
      logcatEndRef.current.scrollTop = logcatEndRef.current.scrollHeight;
    }
  }, [logcatBuffer, activeView, logcatAutoScroll]);

  // Shell autoscroll
  useEffect(() => {
    if (activeView === 'shell' && autoScroll && terminalEndRef.current) {
      terminalEndRef.current.scrollTop = terminalEndRef.current.scrollHeight;
    }
  }, [activeTab.history, autoScroll, activeView]);

  // =========================================================================
  // AUTOMATED PERMISSION MANAGEMENT STATE
  // =========================================================================
  const [permissionPolicyMode, setPermissionPolicyMode] = useState<'dual_policy' | 'grant_powerstage' | 'decline_setup'>('dual_policy');
  const [powerstagePackage, setPowerstagePackage] = useState<string>('com.powerstage.staging');
  const [setupWizardPackage, setSetupWizardPackage] = useState<string>(selectedProfile.setupPackage || 'com.google.android.setupwizard');
  const [targetPackage, setTargetPackage] = useState<string>('com.powerstage.staging');
  const [selectedPreset, setSelectedPreset] = useState<'core' | 'enterprise' | 'diagnostics' | 'all'>('core');
  const [isGrantingPermissions, setIsGrantingPermissions] = useState<boolean>(false);
  const [permissionExecutionLog, setPermissionExecutionLog] = useState<string[]>([]);
  const [grantProgressPercent, setGrantProgressPercent] = useState<number>(0);

  const initialPermissions: StagingPermissionItem[] = [
    {
      id: 'perm-write-secure-settings',
      name: 'Write Secure Settings',
      permissionString: 'android.permission.WRITE_SECURE_SETTINGS',
      type: 'pm_grant',
      description: 'Allows changing system settings, toggling device_provisioned and user_setup_complete without root.',
      category: 'core',
      status: 'idle',
      commandPreview: 'pm grant <pkg> android.permission.WRITE_SECURE_SETTINGS'
    },
    {
      id: 'perm-usage-stats',
      name: 'Package Usage Stats (AppOps)',
      permissionString: 'android.permission.PACKAGE_USAGE_STATS',
      type: 'appops',
      opName: 'GET_USAGE_STATS',
      description: 'Allows tracking foreground activities, app usage times, and staging telemetry metrics.',
      category: 'core',
      status: 'idle',
      commandPreview: 'appops set <pkg> GET_USAGE_STATS allow'
    },
    {
      id: 'perm-alert-window',
      name: 'System Alert Window (Overlay)',
      permissionString: 'android.permission.SYSTEM_ALERT_WINDOW',
      type: 'appops',
      opName: 'SYSTEM_ALERT_WINDOW',
      description: 'Permits staging lockscreens, custom staging overlay HUDs, and rapid triage banners.',
      category: 'core',
      status: 'idle',
      commandPreview: 'appops set <pkg> SYSTEM_ALERT_WINDOW allow'
    },
    {
      id: 'perm-read-logs',
      name: 'Read Low-Level System Logs',
      permissionString: 'android.permission.READ_LOGS',
      type: 'pm_grant',
      description: 'Authorizes on-device live logcat extraction without needing USB tethered debugger.',
      category: 'core',
      status: 'idle',
      commandPreview: 'pm grant <pkg> android.permission.READ_LOGS'
    },
    {
      id: 'perm-dump',
      name: 'Diagnostic Dumpsys Extraction',
      permissionString: 'android.permission.DUMP',
      type: 'pm_grant',
      description: 'Enables deep hardware dumpsys (battery, window, meminfo, package, device_policy).',
      category: 'diagnostics',
      status: 'idle',
      commandPreview: 'pm grant <pkg> android.permission.DUMP'
    },
    {
      id: 'perm-location',
      name: 'Fine Sensor & Location Access',
      permissionString: 'android.permission.ACCESS_FINE_LOCATION',
      type: 'pm_grant',
      description: 'Enables Wi-Fi SSID / BSSID hardware telemetry and GNSS diagnostics.',
      category: 'diagnostics',
      status: 'idle',
      commandPreview: 'pm grant <pkg> android.permission.ACCESS_FINE_LOCATION'
    },
    {
      id: 'perm-manage-storage',
      name: 'Manage All Files (All Files Access)',
      permissionString: 'android.permission.MANAGE_EXTERNAL_STORAGE',
      type: 'appops',
      opName: 'MANAGE_EXTERNAL_STORAGE',
      description: 'Authorizes direct payload flashing, unbrick image staging, and firmware package injection.',
      category: 'enterprise',
      status: 'idle',
      commandPreview: 'appops set <pkg> MANAGE_EXTERNAL_STORAGE allow'
    },
    {
      id: 'perm-post-notifications',
      name: 'Post System Notifications',
      permissionString: 'android.permission.POST_NOTIFICATIONS',
      type: 'pm_grant',
      description: 'Pre-grants notification runtime permission during automated zero-touch staging.',
      category: 'enterprise',
      status: 'idle',
      commandPreview: 'pm grant <pkg> android.permission.POST_NOTIFICATIONS'
    },
    {
      id: 'perm-doze-whitelist',
      name: 'Doze Battery Optimization Exemption',
      permissionString: 'deviceidle whitelist',
      type: 'dumpsys',
      description: 'Exempts staging daemon and DPC services from Android deep sleep and Doze restrictions.',
      category: 'enterprise',
      status: 'idle',
      commandPreview: 'dumpsys deviceidle whitelist +<pkg>'
    },
    {
      id: 'perm-run-background',
      name: 'Run in Background (AppOps)',
      permissionString: 'RUN_IN_BACKGROUND',
      type: 'appops',
      opName: 'RUN_IN_BACKGROUND',
      description: 'Ensures background staging jobs, boot watchers, and automated scripts are never killed.',
      category: 'enterprise',
      status: 'idle',
      commandPreview: 'appops set <pkg> RUN_IN_BACKGROUND allow'
    }
  ];

  const [permissionsList, setPermissionsList] = useState<StagingPermissionItem[]>(initialPermissions);
  const [selectedPermissionIds, setSelectedPermissionIds] = useState<string[]>([
    'perm-write-secure-settings',
    'perm-usage-stats',
    'perm-alert-window',
    'perm-read-logs'
  ]);

  // Sync target package when OEM changes
  useEffect(() => {
    if (selectedProfile.setupPackage) {
      setTargetPackage(selectedProfile.setupPackage);
    }
  }, [selectedProfile]);

  // Handle Preset Changes
  const applyPermissionPreset = (preset: 'core' | 'enterprise' | 'diagnostics' | 'all') => {
    setSelectedPreset(preset);
    if (preset === 'core') {
      setSelectedPermissionIds([
        'perm-write-secure-settings',
        'perm-usage-stats',
        'perm-alert-window',
        'perm-read-logs'
      ]);
    } else if (preset === 'enterprise') {
      setSelectedPermissionIds([
        'perm-write-secure-settings',
        'perm-usage-stats',
        'perm-alert-window',
        'perm-read-logs',
        'perm-manage-storage',
        'perm-post-notifications',
        'perm-doze-whitelist',
        'perm-run-background'
      ]);
    } else if (preset === 'diagnostics') {
      setSelectedPermissionIds([
        'perm-read-logs',
        'perm-dump',
        'perm-location',
        'perm-usage-stats'
      ]);
    } else {
      setSelectedPermissionIds(permissionsList.map(p => p.id));
    }
  };

  // Helper: execute real shell command against WebUSB ADB or Host Companion
  const runHardwareAdbShell = async (
    shellCmd: string
  ): Promise<{ ok: boolean; output: string; transport: 'LIVE_USB_ADB' | 'LIVE_HOST_ADB' | 'DISCONNECTED' }> => {
    if (sharedWebUsbAdb.isConnected()) {
      try {
        const out = await sharedWebUsbAdb.shell(shellCmd);
        return { ok: true, output: out.trim() || '(OK / empty stdout)', transport: 'LIVE_USB_ADB' };
      } catch (err: any) {
        return { ok: false, output: `WebUSB ADB Error: ${err?.message || 'Execution failed'}`, transport: 'LIVE_USB_ADB' };
      }
    }
    const cfg = loadHostBridgeConfig();
    const res = await executeHostBridgeCommand(cfg, `adb shell "${shellCmd.replace(/"/g, '\\"')}"`);
    if (res.error && res.exitCode === -1) {
      return {
        ok: false,
        output: `Hardware Required: No WebUSB ADB device paired and Host Companion (${cfg.url}) is offline.`,
        transport: 'DISCONNECTED',
      };
    }
    const combined = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n');
    return {
      ok: res.ok,
      output: combined || `(Host ADB exit code ${res.exitCode})`,
      transport: 'LIVE_HOST_ADB',
    };
  };

  // Automated Permission Grant & Decline Execution Engine (Hardware-Only)
  const executeAutomatedPermissionGrant = async (forcedMode?: 'dual_policy' | 'grant_powerstage' | 'decline_setup') => {
    if (selectedPermissionIds.length === 0 || isGrantingPermissions) return;

    const hostCfg = loadHostBridgeConfig();
    const hasUsb = sharedWebUsbAdb.isConnected();
    const hostStatus = hasUsb ? { online: false } : await pingHostBridge(hostCfg);
    if (!hasUsb && !hostStatus.online) {
      const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setPermissionExecutionLog([
        `[${ts}] [HARDWARE REQUIRED] No WebUSB ADB handset attached and Host Companion (${hostCfg.url}) is offline.`,
        `[${ts}] Connect a physical phone over WebUSB ADB or start powerstage-host-bridge.mjs to grant/revoke permissions.`
      ]);
      if (onLogTelemetry) {
        onLogTelemetry('warn', 'Automated permission batch aborted: no live ADB hardware connected.');
      }
      return;
    }

    const activeMode = forcedMode || permissionPolicyMode;
    setIsGrantingPermissions(true);
    setGrantProgressPercent(0);
    const logs: string[] = [];
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    if (activeMode === 'dual_policy') {
      logs.push(`[${timestamp}] Initiating DUAL PERMISSION POLICY over ${hasUsb ? 'WebUSB ADB' : 'Host Companion ADB'}:`);
      logs.push(`  -> [GRANT] Package: ${powerstagePackage}`);
      logs.push(`  -> [DECLINE] Setup Wizard: ${setupWizardPackage}`);
    } else if (activeMode === 'decline_setup') {
      logs.push(`[${timestamp}] Initiating DECLINE & REVOKE policy for ${setupWizardPackage}`);
    } else {
      logs.push(`[${timestamp}] Initiating permission grant for ${powerstagePackage}`);
    }
    setPermissionExecutionLog([...logs]);

    setPermissionsList(prev => prev.map(p =>
      selectedPermissionIds.includes(p.id) ? { ...p, status: 'idle' } : p
    ));

    const total = selectedPermissionIds.length;
    let completed = 0;

    for (const permId of selectedPermissionIds) {
      const permItem = permissionsList.find(p => p.id === permId);
      if (!permItem) continue;

      setPermissionsList(prev => prev.map(p => p.id === permId ? { ...p, status: 'granting' } : p));

      const executedCommands: string[] = [];
      const outputs: string[] = [];
      let hadError = false;

      if (activeMode === 'dual_policy' || activeMode === 'grant_powerstage') {
        let grantCmd = '';
        if (permItem.type === 'pm_grant') {
          grantCmd = `pm grant ${powerstagePackage} ${permItem.permissionString}`;
        } else if (permItem.type === 'appops') {
          grantCmd = `appops set ${powerstagePackage} ${permItem.opName || 'SYSTEM_ALERT_WINDOW'} allow`;
        } else if (permItem.type === 'dumpsys') {
          grantCmd = `dumpsys deviceidle whitelist +${powerstagePackage}`;
        }
        if (grantCmd) {
          executedCommands.push(grantCmd);
          const res = await runHardwareAdbShell(grantCmd);
          outputs.push(`[GRANT] ${res.output}`);
          logs.push(`[GRANT -> ${res.ok ? 'OK' : 'ERR'}] ${grantCmd} :: ${res.output}`);
          if (!res.ok) hadError = true;
          if (onLogTelemetry) onLogTelemetry(res.ok ? 'action' : 'warn', `${permItem.name}: ${res.output}`, grantCmd);
        }
      }

      if (activeMode === 'dual_policy' || activeMode === 'decline_setup') {
        let declineCmd = '';
        if (permItem.type === 'pm_grant') {
          declineCmd = `pm revoke ${setupWizardPackage} ${permItem.permissionString}`;
        } else if (permItem.type === 'appops') {
          declineCmd = `appops set ${setupWizardPackage} ${permItem.opName || 'SYSTEM_ALERT_WINDOW'} deny`;
        }
        if (declineCmd) {
          executedCommands.push(declineCmd);
          const res = await runHardwareAdbShell(declineCmd);
          outputs.push(`[DECLINE] ${res.output}`);
          logs.push(`[DECLINE -> ${res.ok ? 'OK' : 'ERR'}] ${declineCmd} :: ${res.output}`);
          if (!res.ok) hadError = true;
          if (onLogTelemetry) onLogTelemetry(res.ok ? 'action' : 'warn', `Revoke ${permItem.name}: ${res.output}`, declineCmd);
        }
      }

      setTabs(prev => prev.map(t => {
        if (t.id === activeTabId) {
          return {
            ...t,
            history: [...t.history, { cmd: executedCommands.join(' && '), output: outputs.join('\n') || '(No commands)', timestamp, isError: hadError }]
          };
        }
        return t;
      }));

      const nextStatus = hadError
        ? 'error'
        : activeMode === 'dual_policy'
        ? 'dual_enforced'
        : activeMode === 'decline_setup'
        ? 'declined'
        : 'granted';
      setPermissionsList(prev => prev.map(p => p.id === permId ? { ...p, status: nextStatus } : p));
      completed++;
      setGrantProgressPercent(Math.round((completed / total) * 100));
      setPermissionExecutionLog([...logs]);
    }

    logs.push(`[${new Date().toLocaleTimeString()}] Batch finished (${completed}/${total} processed on attached hardware).`);
    setPermissionExecutionLog([...logs]);
    setIsGrantingPermissions(false);
  };

  // Revoke / Reset permissions helper
  const handleRevokePermissions = () => {
    setPermissionsList(prev => prev.map(p => ({ ...p, status: 'idle' })));
    setPermissionExecutionLog(prev => [
      ...prev,
      `[${new Date().toLocaleTimeString()}] UI status cleared.`
    ]);
  };

  // =========================================================================
  // HARDWARE COMMAND EXECUTION ENGINE
  // =========================================================================
  const executeCommand = async (cmdText: string) => {
    const rawCmd = cmdText.trim();
    if (!rawCmd) return;

    setCommandHistoryList(prev => [rawCmd, ...prev.filter(c => c !== rawCmd)].slice(0, 30));
    setHistoryIndex(-1);
    setCommandInput('');

    let cmd = rawCmd;
    if (cmd.startsWith('adb shell ')) {
      cmd = cmd.substring(10).trim();
    } else if (cmd.startsWith('adb ')) {
      cmd = cmd.substring(4).trim();
    }

    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    let output = '';
    let isError = false;

    if (cmd === 'clear') {
      setTabs(prev => prev.map(t => t.id === activeTabId ? { ...t, history: [] } : t));
      return;
    }

    const gate = await requestHardwareSafetyApproval(
      rawCmd,
      rawCmd.startsWith('fastboot ') ? 'fastboot' : 'adb',
      'AdbTerminal'
    );
    if (!gate.approved) {
      setTabs(prev => prev.map(t => {
        if (t.id === activeTabId) {
          return {
            ...t,
            history: [
              ...t.history,
              {
                cmd: rawCmd,
                output: `[SAFETY GATE BLOCKED] ${gate.assessment.title} — ${gate.reason || 'Destructive command aborted by technician.'}`,
                timestamp,
                isError: true,
              },
            ],
          };
        }
        return t;
      }));
      return;
    }

    if (cmd === 'help' || cmd === '--help') {
      output = `PowerStage Pro Hardware ADB Terminal
Routes commands directly to WebUSB ADB, WebUSB Fastboot, or Host Companion ADB (127.0.0.1:8765):
  adb devices -l / adb pair <ip:port> <code> / adb connect <ip:port>
  fastboot <var|command>
  logcat [-c|*:E|*:W|-s <tag>]
  Any Android shell command (getprop, settings, pm, appops, dumpsys, dpm, am, ps)`;
    } else if (rawCmd.startsWith('fastboot ')) {
      const fbCmd = rawCmd.slice(9).trim();
      if (sharedWebUsbFastboot.isConnected()) {
        try {
          const res = await sharedWebUsbFastboot.command(fbCmd);
          output = [...res.infoMessages, `${res.status}${res.payload ? `: ${res.payload}` : ''}`].filter(Boolean).join('\n');
          isError = res.status === 'FAIL';
        } catch (err: any) {
          output = err?.message || 'WebUSB Fastboot error.';
          isError = true;
        }
      } else {
        const res = await executeHostBridgeCommand(loadHostBridgeConfig(), rawCmd);
        if (res.error && res.exitCode === -1) {
          output = 'Hardware Required: No WebUSB Fastboot device attached and Host Companion (127.0.0.1:8765) is offline.';
          isError = true;
        } else {
          output = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n') || `(Exit ${res.exitCode})`;
          isError = !res.ok;
        }
      }
    } else if (rawCmd.startsWith('adb pair') || rawCmd.startsWith('adb connect') || rawCmd.startsWith('adb devices') || rawCmd.startsWith('adb kill-server') || rawCmd.startsWith('adb start-server') || rawCmd.startsWith('adb tcpip')) {
      const res = await executeHostBridgeCommand(loadHostBridgeConfig(), rawCmd);
      if (res.error && res.exitCode === -1) {
        output = 'Host Companion Offline (127.0.0.1:8765): Start powerstage-host-bridge.mjs to run host adb daemon commands.';
        isError = true;
      } else {
        output = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n') || `(Exit ${res.exitCode})`;
        isError = !res.ok;
      }
    } else if (cmd === 'logcat -c') {
      setLogcatBuffer([]);
      const res = await runHardwareAdbShell('logcat -c');
      output = res.ok ? 'Device logcat ring buffers cleared (logcat -c).' : res.output;
      isError = !res.ok;
    } else if (cmd.startsWith('logcat *:E')) {
      setLogcatFilterLevel('E');
      setActiveView('logcat');
      setIsLogcatStreaming(true);
      output = 'Logcat view switched to live ERROR stream (*:E).';
    } else if (cmd.startsWith('logcat *:W')) {
      setLogcatFilterLevel('W');
      setActiveView('logcat');
      setIsLogcatStreaming(true);
      output = 'Logcat view switched to live WARN stream (*:W).';
    } else if (cmd.startsWith('logcat -s')) {
      const tag = cmd.split('-s')[1]?.trim() || '';
      setLogcatTagFilter(tag);
      setActiveView('logcat');
      setIsLogcatStreaming(true);
      output = `Logcat view filtered to tag "${tag}".`;
    } else if (cmd === 'logcat') {
      setActiveView('logcat');
      setIsLogcatStreaming(true);
      output = 'Switched to Real-Time Hardware Logcat Stream.';
    } else {
      const shellCmd = selectedMode === 'root_su' && !cmd.startsWith('su ') ? `su -c "${cmd.replace(/"/g, '\\"')}"` : cmd;
      const res = await runHardwareAdbShell(shellCmd);
      output = res.output;
      isError = !res.ok;
      if (res.ok && onLogTelemetry) {
        onLogTelemetry('action', `Executed on ${res.transport}: ${cmd}`, cmd);
      }
    }

    if (isError && output) {
      reportHardwareFailure(output, rawCmd, 'AdbTerminal');
    }

    setTabs(prev => prev.map(t => {
      if (t.id === activeTabId) {
        return {
          ...t,
          history: [...t.history, { cmd: rawCmd, output, timestamp, isError }]
        };
      }
      return t;
    }));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (commandHistoryList.length === 0) return;
      const nextIdx = Math.min(historyIndex + 1, commandHistoryList.length - 1);
      setHistoryIndex(nextIdx);
      setCommandInput(commandHistoryList[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex > 0) {
        const nextIdx = historyIndex - 1;
        setHistoryIndex(nextIdx);
        setCommandInput(commandHistoryList[nextIdx]);
      } else if (historyIndex === 0) {
        setHistoryIndex(-1);
        setCommandInput('');
      }
    }
  };

  const handleCopyOutput = () => {
    const text = activeTab.history.map(h => `${isSuperuser ? 'root@localhost:#' : 'shell@localhost:$'} ${h.cmd}\n${h.output}`).join('\n\n');
    navigator.clipboard.writeText(text);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const handleExportScript = () => {
    const scriptContent = `#!/bin/sh\n# PowerStage Pro On-Device Local ADB Script\n# Generated: ${new Date().toISOString()}\n\n` + 
      activeTab.history.map(h => `# ${h.timestamp}\n${h.cmd}`).join('\n\n');
    const blob = new Blob([scriptContent], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `local_adb_script_${Date.now()}.sh`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddNewTab = () => {
    const newId = `session-${tabs.length + 1}`;
    const hardwareHint =
      connectionStatus === 'connected'
        ? `Session ready on ${activeTransportLabel}.`
        : '[HARDWARE REQUIRED] No WebUSB ADB device or Host Companion connected yet.';
    setTabs(prev => [
      ...prev,
      {
        id: newId,
        title: `session-${prev.length + 1}`,
        mode: selectedMode,
        history: [
          {
            cmd: `# New ADB Session (${selectedMode})`,
            output: hardwareHint,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          }
        ]
      }
    ]);
    setActiveTabId(newId);
  };

  const closeTab = (tabId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (tabs.length === 1) return;
    const filtered = tabs.filter(t => t.id !== tabId);
    setTabs(filtered);
    if (activeTabId === tabId) {
      setActiveTabId(filtered[0].id);
    }
  };

  // Quick Action Buttons
  const quickActions = [
    {
      category: '⚡ OOBE & Setup Exit',
      items: [
        { label: 'Set Provisioned = 1', cmd: 'settings put global device_provisioned 1' },
        { label: 'Set Setup Complete = 1', cmd: 'settings put secure user_setup_complete 1' },
        { label: 'Disable Setup Wizard', cmd: `pm disable-user --user 0 ${selectedProfile.setupPackage}` },
        { label: 'Launch Home Screen', cmd: 'am start -c android.intent.category.HOME -a android.intent.action.MAIN' },
      ]
    },
    {
      category: '🛡️ Privileged Staging Permissions',
      items: [
        { label: 'Grant WRITE_SECURE_SETTINGS', cmd: `pm grant ${targetPackage} android.permission.WRITE_SECURE_SETTINGS` },
        { label: 'Grant PACKAGE_USAGE_STATS', cmd: `appops set ${targetPackage} GET_USAGE_STATS allow` },
        { label: 'Grant SYSTEM_ALERT_WINDOW', cmd: `appops set ${targetPackage} SYSTEM_ALERT_WINDOW allow` },
        { label: 'Grant READ_LOGS', cmd: `pm grant ${targetPackage} android.permission.READ_LOGS` },
      ]
    },
    {
      category: '📱 Hardware & OS',
      items: [
        { label: 'Open Android Settings', cmd: 'am start -a android.settings.SETTINGS' },
        { label: 'Expand Notifications', cmd: 'cmd statusbar expand-notifications' },
        { label: 'Expand Quick Settings', cmd: 'cmd statusbar expand-settings' },
        { label: 'Collapse Status Bar', cmd: 'cmd statusbar collapse' },
        { label: 'Check Boot Completed', cmd: 'getprop sys.boot_completed' },
        { label: 'Dump Battery Info', cmd: 'dumpsys battery' },
        { label: 'Inspect Display Density', cmd: 'wm density' },
        { label: 'Open Live Logcat Stream', cmd: 'logcat' },
      ]
    },
    {
      category: '🧹 Packages & Services',
      items: [
        { label: 'List System Setup Packages', cmd: 'pm list packages -s | grep setup' },
        { label: 'List 3rd-Party Apps', cmd: 'pm list packages -3' },
        { label: 'Clear Wizard Cache', cmd: `pm clear ${selectedProfile.setupPackage}` },
        { label: 'Whitelist from Doze Sleep', cmd: `dumpsys deviceidle whitelist +${targetPackage}` },
      ]
    }
  ];

  // Filtered logcat entries
  const filteredLogcat = logcatBuffer.filter(entry => {
    if (logcatFilterLevel !== 'ALL' && entry.level !== logcatFilterLevel) return false;
    if (logcatTagFilter.trim() && !entry.tag.toLowerCase().includes(logcatTagFilter.trim().toLowerCase())) return false;
    if (logcatSearchQuery.trim()) {
      const q = logcatSearchQuery.trim().toLowerCase();
      return entry.message.toLowerCase().includes(q) || entry.tag.toLowerCase().includes(q) || String(entry.pid).includes(q);
    }
    return true;
  });

  // Export Logcat to .log file
  const handleExportLogcat = () => {
    const content = filteredLogcat.map(e => `${e.timestamp}  ${e.pid}  ${e.tid} ${e.level} ${e.tag}: ${e.message}`).join('\n');
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `logcat_${selectedProfile.name.toLowerCase().replace(/\s+/g, '_')}_${Date.now()}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      
      {/* =========================================================================
          TOP BANNER: ON-DEVICE LOCAL ADB TERMINAL HEADER
         ========================================================================= */}
      <div className="p-6 sm:p-8 rounded-3xl border bg-white border-slate-200 shadow-sm transition-all">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className={`px-2.5 py-1 text-xs font-semibold rounded-full flex items-center gap-1.5 font-mono ${
                connectionStatus === 'connected'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}>
                <span className={`w-2 h-2 rounded-full ${connectionStatus === 'connected' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                <span>{activeTransportLabel}</span>
              </span>

              <span className="px-2.5 py-1 text-xs font-semibold font-mono rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                Mode: {selectedMode === 'wireless_loopback' ? 'Wireless ADB / WebUSB' : selectedMode === 'shizuku' ? 'Shizuku IPC Binder' : selectedMode === 'root_su' ? 'Elevated Superuser (su)' : 'Direct ADB Shell'}
              </span>

              <span className={`px-2 py-0.5 text-[11px] font-mono rounded ${
                isSuperuser 
                  ? 'bg-rose-50 text-rose-700 font-bold border border-rose-200' 
                  : 'bg-slate-100 text-slate-600'
              }`}>
                {isSuperuser ? 'UID 0 (root)' : 'UID 2000 (shell)'}
              </span>
            </div>

            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              On-Device ADB & Logcat Hub
            </h2>
            <p className="text-sm max-w-2xl leading-relaxed text-slate-600">
              Advanced command-line management for Android hardware: Interactive USB/Host ADB shell, real-time logcat streaming with severity filters, and 1-click automated permission provisioning.
            </p>
          </div>

          {/* Quick Header Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => setIsPairingModalOpen(true)}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all flex items-center gap-2 cursor-pointer bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100"
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>Pair Device (LADB)</span>
            </button>

            {onOpenCrashTriage && (
              <button
                onClick={onOpenCrashTriage}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all flex items-center gap-2 cursor-pointer bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100"
                title="Triage raw kernel panic, tombstone or SELinux denial with Gemini"
              >
                <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                <span>AI Crash Triage</span>
              </button>
            )}

            <button
              onClick={onExecuteSetupExit}
              className="px-4 py-2 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold shadow-sm transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
            >
              <Zap className="w-3.5 h-3.5 fill-white" />
              <span>Run OOBE Exit</span>
            </button>
          </div>
        </div>

        {/* View Navigation Switcher: Interactive Shell vs Live Logcat vs Automated Permissions */}
        <div className="mt-6 pt-5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 p-1 rounded-2xl border bg-slate-100 border-slate-200">
            <button
              onClick={() => setActiveView('shell')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
                activeView === 'shell'
                  ? 'bg-[#0071e3] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Terminal className="w-4 h-4" />
              <span>Interactive Shell (sh)</span>
            </button>

            <button
              onClick={() => {
                setActiveView('logcat');
                setIsLogcatStreaming(true);
              }}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
                activeView === 'logcat'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Radio className={`w-4 h-4 ${isLogcatStreaming ? 'animate-pulse text-amber-200' : ''}`} />
              <span>Real-Time Logcat Stream</span>
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping ml-1" />
            </button>

            <button
              onClick={() => setActiveView('permissions')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
                activeView === 'permissions'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Key className="w-4 h-4" />
              <span>Automated Staging Permissions</span>
            </button>
          </div>

          {/* Backend provider selector */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium mr-1 hidden sm:inline text-slate-500">
              Provider:
            </span>
            {[
              { id: 'wireless_loopback', label: 'LADB Loopback' },
              { id: 'shizuku', label: 'Shizuku' },
              { id: 'root_su', label: 'Root (su)' }
            ].map(m => (
              <button
                key={m.id}
                onClick={() => {
                  setSelectedMode(m.id as LocalAdbMode);
                  if (m.id === 'root_su') setIsSuperuser(true);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  selectedMode === m.id
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* =========================================================================
          VIEW 1: INTERACTIVE TERMINAL WINDOW (SHELL PROMPT)
         ========================================================================= */}
      {activeView === 'shell' && (
        <div className="rounded-3xl overflow-hidden border shadow-sm bg-white border-slate-200 text-slate-900 flex flex-col">
          
          {/* Terminal Header Bar */}
          <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 select-none">
            
            {/* Window Controls & Session Tabs */}
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-[#ff5f56] inline-block" />
                <span className="w-3 h-3 rounded-full bg-[#ffbd2e] inline-block" />
                <span className="w-3 h-3 rounded-full bg-[#27c93f] inline-block" />
              </div>

              {/* Session Tabs */}
              <div className="flex items-center gap-1 overflow-x-auto max-w-md scrollbar-none pl-2">
                {tabs.map(tab => (
                  <div
                    key={tab.id}
                    onClick={() => setActiveTabId(tab.id)}
                    className={`group px-3 py-1 rounded-lg text-xs font-mono font-medium flex items-center gap-2 cursor-pointer transition-colors ${
                      activeTabId === tab.id
                        ? 'bg-white text-slate-900 border border-slate-200 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <Terminal className="w-3 h-3 text-blue-600" />
                    <span>{tab.title}</span>
                    {tabs.length > 1 && (
                      <button
                        onClick={(e) => closeTab(tab.id, e)}
                        className="opacity-0 group-hover:opacity-100 hover:text-rose-600 p-0.5 text-[10px]"
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}

                <button
                  onClick={handleAddNewTab}
                  className="px-2 py-1 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 text-xs font-mono"
                  title="New Shell Session"
                >
                  +
                </button>
              </div>
            </div>

            {/* Terminal Controls: Clear, Font, Copy, Script */}
            <div className="flex items-center gap-2 text-xs">
              {/* Font scaling */}
              <div className="flex items-center bg-white rounded-lg p-0.5 border border-slate-200">
                <button
                  onClick={() => setFontSize('sm')}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono ${fontSize === 'sm' ? 'bg-blue-600 text-white font-bold' : 'text-slate-500'}`}
                >
                  A-
                </button>
                <button
                  onClick={() => setFontSize('base')}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono ${fontSize === 'base' ? 'bg-blue-600 text-white font-bold' : 'text-slate-500'}`}
                >
                  A
                </button>
                <button
                  onClick={() => setFontSize('lg')}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono ${fontSize === 'lg' ? 'bg-blue-600 text-white font-bold' : 'text-slate-500'}`}
                >
                  A+
                </button>
              </div>

              <button
                onClick={() => setTabs(prev => prev.map(t => t.id === activeTabId ? { ...t, history: [] } : t))}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                title="Clear terminal output"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={handleCopyOutput}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors flex items-center gap-1"
                title="Copy terminal session"
              >
                {copiedKey ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              </button>

              <button
                onClick={handleExportScript}
                className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-[11px] font-mono transition-colors flex items-center gap-1.5 cursor-pointer"
                title="Export session as executable .sh script"
              >
                <Download className="w-3 h-3 text-blue-600" />
                <span>Export .sh</span>
              </button>
            </div>
          </div>

          {/* Terminal Screen Canvas */}
          <div 
            ref={terminalEndRef}
            className={`p-5 font-mono overflow-y-auto space-y-3 min-h-[380px] max-h-[520px] bg-slate-50/70 ${
              fontSize === 'sm' ? 'text-xs' : fontSize === 'base' ? 'text-sm' : 'text-base'
            }`}
          >
            {/* Welcome Banner */}
            <div className="text-slate-600 pb-2 border-b border-slate-200 leading-relaxed text-[11px]">
              <span className="text-blue-700 font-bold">PowerStage Pro Live Hardware ADB Environment</span>
              <br />
              Active Transport: <span className={connectionStatus === 'connected' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>{activeTransportLabel}</span> · Target: <span className="text-slate-900 font-semibold">{selectedProfile.name}</span> ({selectedProfile.manufacturer})
              <br />
              Device Admin DPC: <span className={adminState?.isActive ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>{adminState?.isActive ? 'ACTIVE' : 'INACTIVE'}</span> · OOBE Provisioned: <span className={isDeviceProvisioned ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>{isDeviceProvisioned ? 'YES' : 'NO'}</span>
              <br />
              Tip: Type <span className="text-rose-600 font-semibold">logcat</span> to launch live hardware logcat stream, or switch to <span className="text-purple-700 font-semibold">Automated Staging Permissions</span> above.
            </div>

            {/* Render History Items */}
            {activeTab.history.map((item, idx) => (
              <div key={idx} className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className={isSuperuser ? 'text-rose-600 font-bold' : 'text-blue-700 font-semibold'}>
                    {isSuperuser ? 'root@android:#' : 'shell@android:$'}
                  </span>
                  <span className="text-slate-900 font-medium">{item.cmd}</span>
                  <span className="text-[10px] text-slate-400 ml-auto font-sans">{item.timestamp}</span>
                </div>
                <pre className={`whitespace-pre-wrap pl-4 border-l-2 text-[11px] leading-relaxed font-mono ${
                  item.isError ? 'text-rose-700 border-rose-300 bg-rose-50/50 py-1 rounded-r' : 'text-slate-700 border-slate-300'
                }`}>
                  {item.output}
                </pre>
              </div>
            ))}

            {/* Active Command Input Line */}
            <div className="flex items-center gap-2 pt-2">
              <span className={isSuperuser ? 'text-rose-600 font-bold shrink-0' : 'text-blue-700 font-semibold shrink-0'}>
                {isSuperuser ? 'root@android:#' : 'shell@android:$'}
              </span>
              <input
                ref={commandInputRef}
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    executeCommand(commandInput);
                  } else {
                    handleKeyDown(e);
                  }
                }}
                placeholder="Enter command (e.g. logcat, pm grant, appops set, settings get global device_provisioned)..."
                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono text-xs"
                autoFocus
              />
              <button
                onClick={() => executeCommand(commandInput)}
                className="px-3 py-1.5 bg-[#0071e3] hover:bg-[#0077ed] text-white rounded-lg text-[11px] font-mono flex items-center gap-1 cursor-pointer shrink-0 font-semibold"
              >
                <Send className="w-3 h-3" />
                <span>Run</span>
              </button>
            </div>
          </div>

          {/* Terminal Footer Strip */}
          <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between text-[11px] text-slate-600 font-mono">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${connectionStatus === 'connected' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <span>Transport: {activeTransportLabel}</span>
              </span>
              <span>·</span>
              <span>UID: {isSuperuser ? '0 (root)' : '2000 (shell)'}</span>
            </div>

            <div className="hidden sm:flex items-center gap-3 text-[10px] text-slate-500">
              <span>↑/↓ history</span>
              <span>·</span>
              <span>'logcat' for live log streaming</span>
              <span>·</span>
              <span>'clear' to wipe</span>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          VIEW 2: REAL-TIME LOGCAT STREAMING COMPONENT
         ========================================================================= */}
      {activeView === 'logcat' && (
        <div className="rounded-3xl overflow-hidden border shadow-sm bg-white border-slate-200 text-slate-900 flex flex-col">
          
          {/* Logcat Controls Toolbar */}
          <div className="bg-slate-50 p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 select-none">
            
            {/* Stream Status & Play/Pause */}
            <div className="flex items-center gap-3">
              <button
                onClick={() => setIsLogcatStreaming(!isLogcatStreaming)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-all ${
                  isLogcatStreaming 
                    ? 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100' 
                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                }`}
              >
                {isLogcatStreaming ? (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause Stream</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Resume Live Stream</span>
                  </>
                )}
              </button>

              <div className="flex items-center gap-2 text-xs font-mono">
                <span className={`w-2.5 h-2.5 rounded-full ${isLogcatStreaming ? 'bg-rose-500 animate-ping' : 'bg-slate-400'}`} />
                <span className="text-slate-900 font-semibold">{isLogcatStreaming ? 'LIVE' : 'PAUSED'}</span>
                <span className="text-slate-500">({filteredLogcat.length} entries)</span>
              </div>
            </div>

            {/* Severity Level Filter Pills */}
            <div className="flex flex-wrap items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 text-xs">
              {(['ALL', 'V', 'D', 'I', 'W', 'E', 'F'] as LogcatLevel[]).map(lvl => {
                const count = lvl === 'ALL' 
                  ? logcatBuffer.length 
                  : logcatBuffer.filter(e => e.level === lvl).length;
                return (
                  <button
                    key={lvl}
                    onClick={() => setLogcatFilterLevel(lvl)}
                    className={`px-2 py-1 rounded-lg font-mono text-[11px] font-semibold transition-all cursor-pointer ${
                      logcatFilterLevel === lvl
                        ? lvl === 'E' || lvl === 'F'
                          ? 'bg-rose-600 text-white shadow-xs'
                          : lvl === 'W'
                          ? 'bg-amber-500 text-white shadow-xs'
                          : lvl === 'I'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : lvl === 'D'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <span>{lvl}</span>
                    <span className="ml-1 opacity-70 text-[10px]">({count})</span>
                  </button>
                );
              })}
            </div>

            {/* Logcat Actions: Auto-scroll, Clear, Export */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => setLogcatAutoScroll(!logcatAutoScroll)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-mono border transition-all flex items-center gap-1.5 cursor-pointer ${
                  logcatAutoScroll 
                    ? 'bg-blue-50 text-blue-700 border-blue-200' 
                    : 'bg-white text-slate-600 border-slate-200'
                }`}
                title="Toggle Auto-Scroll Lock"
              >
                <ArrowDown className="w-3.5 h-3.5" />
                <span>Auto-Scroll</span>
              </button>

              <button
                onClick={() => setLogcatBuffer([])}
                className="p-1.5 rounded-xl text-slate-500 hover:text-rose-600 bg-white hover:bg-rose-50 border border-slate-200 transition-colors"
                title="Clear Logcat Buffer (logcat -c)"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={handleExportLogcat}
                className="px-3 py-1.5 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                title="Export Logcat stream as .log file"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export .log</span>
              </button>
            </div>
          </div>

          {/* Logcat Search & Tag Filter Bar */}
          <div className="bg-slate-50/60 px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 items-center gap-3 min-w-[280px]">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={logcatSearchQuery}
                  onChange={(e) => setLogcatSearchQuery(e.target.value)}
                  placeholder="Filter messages or PID (e.g. ActivityTaskManager, OOBE, crash)..."
                  className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              <div className="relative w-48">
                <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={logcatTagFilter}
                  onChange={(e) => setLogcatTagFilter(e.target.value)}
                  placeholder="Tag filter (-s)..."
                  className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>
            </div>

            {/* Quick Tag Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto text-[11px] font-mono scrollbar-none">
              <span className="text-slate-500 mr-1">Quick:</span>
              {['SetupWizard', 'ActivityTaskManager', 'PackageManager', 'KeyMint', 'DevicePolicyManager'].map(tag => (
                <button
                  key={tag}
                  onClick={() => setLogcatTagFilter(logcatTagFilter === tag ? '' : tag)}
                  className={`px-2 py-0.5 rounded-lg border transition-all cursor-pointer ${
                    logcatTagFilter === tag
                      ? 'bg-blue-50 text-blue-700 border-blue-200 font-semibold'
                      : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          {/* Logcat Stream Terminal Screen */}
          <div 
            ref={logcatEndRef}
            className="p-4 font-mono text-xs overflow-y-auto min-h-[420px] max-h-[560px] space-y-1 bg-white select-text"
          >
            {filteredLogcat.length === 0 ? (
              <div className="text-center py-16 text-slate-500 space-y-2">
                <Radio className="w-8 h-8 mx-auto opacity-60 animate-pulse text-blue-500" />
                <p>No live hardware logcat entries buffered yet.</p>
                <button
                  onClick={() => {
                    setLogcatFilterLevel('ALL');
                    setLogcatTagFilter('');
                    setLogcatSearchQuery('');
                  }}
                  className="text-blue-600 hover:underline text-xs"
                >
                  Reset all filters
                </button>
              </div>
            ) : (
              filteredLogcat.map((entry) => {
                let levelBadgeClass = 'text-slate-600 bg-slate-100';
                let messageClass = 'text-slate-700';

                if (entry.level === 'V') {
                  levelBadgeClass = 'text-slate-600 bg-slate-100';
                  messageClass = 'text-slate-500';
                } else if (entry.level === 'D') {
                  levelBadgeClass = 'text-blue-700 bg-blue-50 border border-blue-200';
                  messageClass = 'text-slate-800';
                } else if (entry.level === 'I') {
                  levelBadgeClass = 'text-emerald-700 bg-emerald-50 border border-emerald-200';
                  messageClass = 'text-emerald-900';
                } else if (entry.level === 'W') {
                  levelBadgeClass = 'text-amber-800 bg-amber-50 border border-amber-200';
                  messageClass = 'text-amber-900';
                } else if (entry.level === 'E') {
                  levelBadgeClass = 'text-rose-800 bg-rose-50 font-bold border border-rose-200';
                  messageClass = 'text-rose-800 font-semibold';
                } else if (entry.level === 'F') {
                  levelBadgeClass = 'text-white bg-rose-600 font-bold animate-pulse';
                  messageClass = 'text-rose-900 font-bold';
                }

                return (
                  <div 
                    key={entry.id} 
                    onClick={() => {
                      navigator.clipboard.writeText(`${entry.timestamp} ${entry.pid} ${entry.tid} ${entry.level} ${entry.tag}: ${entry.message}`);
                      setCopiedLogcatId(entry.id);
                      setTimeout(() => setCopiedLogcatId(null), 1500);
                    }}
                    className="flex items-start gap-2 py-0.5 px-1.5 rounded hover:bg-slate-50 transition-colors group cursor-pointer leading-relaxed"
                  >
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0 select-none">
                      {entry.timestamp}
                    </span>

                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0 hidden sm:inline select-none">
                      {entry.pid} {entry.tid}
                    </span>

                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold shrink-0 ${levelBadgeClass}`}>
                      {entry.level}
                    </span>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setLogcatTagFilter(entry.tag);
                      }}
                      className="text-blue-700 font-semibold hover:underline shrink-0 text-left max-w-[160px] truncate"
                      title={`Click to filter by tag: ${entry.tag}`}
                    >
                      {entry.tag}:
                    </button>

                    <span className={`break-all ${messageClass}`}>
                      {entry.message}
                    </span>

                    <span className="ml-auto text-[10px] text-emerald-600 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      {copiedLogcatId === entry.id ? 'Copied!' : 'Copy'}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer info strip */}
          <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between text-[11px] text-slate-600 font-mono">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${connectionStatus === 'connected' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <span>Stream Source: {activeTransportLabel}</span>
              </span>
              <span>·</span>
              <span>Buffer: main / system / events</span>
            </div>

            <div className="flex items-center gap-2 text-slate-500 text-[10px]">
              <span>Click any log row to copy line</span>
              <span>·</span>
              <span>Click tag to filter</span>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          VIEW 3: AUTOMATED STAGING PERMISSIONS ENGINE
         ========================================================================= */}
      {activeView === 'permissions' && (
        <div className="rounded-3xl p-6 sm:p-8 border shadow-sm space-y-6 transition-all bg-white border-slate-200 text-slate-900">
          {/* Header & Description */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-50 text-purple-700 text-xs font-semibold mb-2 border border-purple-200">
                <Key className="w-3.5 h-3.5" />
                <span>Automated Privileged Permission Injection</span>
              </div>
              <h3 className="text-xl sm:text-2xl font-bold tracking-tight">
                Automated Permission Management During Staging
              </h3>
              <p className="text-xs sm:text-sm mt-1 max-w-2xl leading-relaxed text-slate-600">
                Automate zero-touch permission elevation (<code className="font-mono text-purple-700">pm grant</code> and <code className="font-mono text-purple-700">appops set</code>) to immediately equip staging agents, DPCs, and diagnostic tools with full system authority without manual user prompts.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Policy Mode Selector */}
              <div className="flex rounded-xl p-0.5 border border-purple-200 bg-purple-50">
                <button
                  onClick={() => setPermissionPolicyMode('dual_policy')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-all ${
                    permissionPolicyMode === 'dual_policy'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Grant PowerStage Pro & Decline OEM Setup Wizard simultaneously"
                >
                  ⚡ Dual Policy
                </button>
                <button
                  onClick={() => setPermissionPolicyMode('grant_powerstage')}
                  className={`px-2 py-1 text-[11px] font-semibold rounded-lg transition-all ${
                    permissionPolicyMode === 'grant_powerstage'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Grant Only
                </button>
                <button
                  onClick={() => setPermissionPolicyMode('decline_setup')}
                  className={`px-2 py-1 text-[11px] font-semibold rounded-lg transition-all ${
                    permissionPolicyMode === 'decline_setup'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Decline Setup
                </button>
              </div>

              <button
                onClick={handleRevokePermissions}
                disabled={isGrantingPermissions}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 hover:bg-slate-100 text-slate-700 transition-all cursor-pointer"
              >
                Reset
              </button>

              <button
                onClick={() => executeAutomatedPermissionGrant()}
                disabled={isGrantingPermissions || selectedPermissionIds.length === 0}
                className={`px-4 py-2 rounded-xl font-bold text-xs shadow-sm transition-all flex items-center gap-2 cursor-pointer active:scale-95 ${
                  isGrantingPermissions 
                    ? 'bg-purple-700 text-white cursor-wait opacity-80' 
                    : permissionPolicyMode === 'decline_setup'
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-purple-600 hover:bg-purple-700 text-white'
                }`}
              >
                {isGrantingPermissions ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Processing ({grantProgressPercent}%)...</span>
                  </>
                ) : permissionPolicyMode === 'dual_policy' ? (
                  <>
                    <Zap className="w-4 h-4 fill-white" />
                    <span>Execute Dual Policy ({selectedPermissionIds.length})</span>
                  </>
                ) : permissionPolicyMode === 'decline_setup' ? (
                  <>
                    <ShieldAlert className="w-4 h-4" />
                    <span>Decline Setup Wizard ({selectedPermissionIds.length})</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-4 h-4 fill-white" />
                    <span>Grant PowerStage ({selectedPermissionIds.length})</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Dual Package Configuration Row */}
          <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* PowerStage Target */}
              <div className="p-3 rounded-xl border border-purple-200 bg-purple-50/60 space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
                    <label className="text-[11px] font-bold text-purple-800">
                      Grant Privileges (PowerStage)
                    </label>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 border border-purple-200 font-semibold">
                    TARGET: ELEVATED
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={powerstagePackage}
                    onChange={(e) => setPowerstagePackage(e.target.value)}
                    placeholder="com.powerstage.staging"
                    className="px-2.5 py-1.5 rounded-lg text-xs font-mono w-full border bg-white border-slate-200 text-slate-900 focus:outline-none focus:ring-1 focus:ring-purple-500"
                  />
                  <button
                    onClick={() => setPowerstagePackage('com.powerstage.staging')}
                    className="px-2 py-1 text-[10px] font-mono rounded border border-purple-200 text-purple-700 hover:bg-purple-100 whitespace-nowrap cursor-pointer"
                  >
                    Default
                  </button>
                </div>
              </div>

              {/* Setup Wizard Target */}
              <div className="p-3 rounded-xl border border-rose-200 bg-rose-50/60 space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />
                    <label className="text-[11px] font-bold text-rose-800">
                      Decline & Revoke (Setup Wizard)
                    </label>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 font-semibold">
                    TARGET: RESTRICTED
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={setupWizardPackage}
                    onChange={(e) => setSetupWizardPackage(e.target.value)}
                    placeholder={selectedProfile.setupPackage}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-mono w-full border bg-white border-slate-200 text-slate-900 focus:outline-none focus:ring-1 focus:ring-rose-500"
                  />
                  <button
                    onClick={() => setSetupWizardPackage(selectedProfile.setupPackage)}
                    className="px-2 py-1 text-[10px] font-mono rounded border border-rose-200 text-rose-700 hover:bg-rose-100 whitespace-nowrap cursor-pointer"
                  >
                    Current OEM
                  </button>
                </div>
              </div>
            </div>

            {/* Presets & Status */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200">
              <div className="flex items-center gap-1 text-[11px] text-slate-600">
                <span>Active policy:</span>
                <span className="font-semibold text-purple-700">
                  {permissionPolicyMode === 'dual_policy' ? '⚡ Dual Target (PowerStage Granted / Setup Declined)' :
                   permissionPolicyMode === 'decline_setup' ? '🚫 Decline Setup Wizard Only' : '🛡️ Grant PowerStage Only'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500">Presets:</span>
                {[
                  { id: 'core', label: '🚀 Core' },
                  { id: 'enterprise', label: '🏢 Enterprise DPC' },
                  { id: 'diagnostics', label: '🔍 Diagnostics' },
                  { id: 'all', label: '⚡ All (10)' }
                ].map(preset => (
                  <button
                    key={preset.id}
                    onClick={() => applyPermissionPreset(preset.id as any)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                      selectedPreset === preset.id
                        ? 'bg-purple-600 text-white font-semibold shadow-xs'
                        : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Progress Bar during execution */}
          {isGrantingPermissions && (
            <div className="space-y-1.5 animate-in fade-in">
              <div className="flex justify-between text-xs font-mono">
                <span className="text-purple-700 font-semibold">Automated Shell Dispatch in progress...</span>
                <span className="text-purple-700 font-bold">{grantProgressPercent}%</span>
              </div>
              <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden">
                <div 
                  className="h-full bg-gradient-to-r from-purple-600 to-indigo-600 transition-all duration-200"
                  style={{ width: `${grantProgressPercent}%` }}
                />
              </div>
            </div>
          )}

          {/* Permissions Matrix Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {permissionsList.map((perm) => {
              const isSelected = selectedPermissionIds.includes(perm.id);
              return (
                <div
                  key={perm.id}
                  onClick={() => {
                    if (isGrantingPermissions) return;
                    if (isSelected) {
                      setSelectedPermissionIds(prev => prev.filter(id => id !== perm.id));
                    } else {
                      setSelectedPermissionIds(prev => [...prev, perm.id]);
                    }
                  }}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer flex items-start gap-3.5 select-none ${
                    isSelected
                      ? 'bg-purple-50/70 border-purple-300 ring-1 ring-purple-200'
                      : 'bg-slate-50 border-slate-200 opacity-80'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => {}}
                    className="mt-1 w-4 h-4 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                  />

                  <div className="flex-1 space-y-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold truncate text-slate-900">
                        {perm.name}
                      </h4>

                      <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full font-bold flex items-center gap-1 ${
                        perm.status === 'dual_enforced'
                          ? 'bg-purple-100 text-purple-700 border border-purple-200'
                          : perm.status === 'granted'
                          ? 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                          : perm.status === 'declined'
                          ? 'bg-rose-100 text-rose-700 border border-rose-200'
                          : perm.status === 'error'
                          ? 'bg-rose-100 text-rose-700 border border-rose-200'
                          : perm.status === 'granting'
                          ? 'bg-amber-100 text-amber-800 border border-amber-200 animate-pulse'
                          : 'bg-slate-100 text-slate-600'
                      }`}>
                        {perm.status === 'dual_enforced' && <Zap className="w-3 h-3 text-purple-600" />}
                        {perm.status === 'granted' && <Check className="w-3 h-3" />}
                        {perm.status === 'declined' && <ShieldAlert className="w-3 h-3 text-rose-600" />}
                        {perm.status === 'granting' && <RefreshCw className="w-3 h-3 animate-spin" />}
                        <span>
                          {perm.status === 'dual_enforced' ? 'DUAL ENFORCED' : perm.status.toUpperCase()}
                        </span>
                      </span>
                    </div>

                    <p className="text-[11px] leading-relaxed line-clamp-2 text-slate-600">
                      {perm.description}
                    </p>

                    <div className="pt-1 flex flex-col gap-1">
                      <div className="flex items-center gap-1.5 text-[10px] font-mono">
                        <span className="text-emerald-700 font-semibold shrink-0">GRANT:</span>
                        <code className="text-purple-700 bg-purple-100/70 px-1.5 py-0.5 rounded truncate">
                          {perm.commandPreview.replace('<pkg>', powerstagePackage)}
                        </code>
                      </div>
                      {permissionPolicyMode === 'dual_policy' && (
                        <div className="flex items-center gap-1.5 text-[10px] font-mono">
                          <span className="text-rose-700 font-semibold shrink-0">DECLINE:</span>
                          <code className="text-rose-700 bg-rose-100/70 px-1.5 py-0.5 rounded truncate">
                            pm revoke {setupWizardPackage} {perm.permissionString}
                          </code>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Execution Log Console */}
          {permissionExecutionLog.length > 0 && (
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 font-mono text-xs text-slate-800 space-y-1 max-h-48 overflow-y-auto">
              <div className="text-slate-500 text-[11px] pb-1 border-b border-slate-200 flex items-center justify-between">
                <span>Staging Permission Dispatch Log</span>
                <button
                  onClick={() => setPermissionExecutionLog([])}
                  className="text-slate-500 hover:text-slate-900"
                >
                  Clear log
                </button>
              </div>
              {permissionExecutionLog.map((log, idx) => (
                <div key={idx} className="leading-relaxed">
                  {log.includes('-> OK') ? (
                    <span className="text-emerald-700 font-semibold">{log}</span>
                  ) : log.includes('[HARDWARE REQUIRED]') || log.includes('-> ERR') ? (
                    <span className="text-rose-700 font-semibold">{log}</span>
                  ) : (
                    <span>{log}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          ONE-TAP ACTION DOCK (SYSTEM MANAGER & LADB QUICK COMMAND PADS)
         ========================================================================= */}
      <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm transition-all">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Quick-Tap Action Dock
            </h3>
            <p className="text-xs text-slate-600">
              One-click standard Android provisioning, package management, and system inspection scripts.
            </p>
          </div>

          <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-600">
            Click to load or double-click to run
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {quickActions.map((group, idx) => (
            <div 
              key={idx}
              className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200"
            >
              <div className="text-xs font-semibold mb-2.5 text-[#0071e3]">
                {group.category}
              </div>

              <div className="space-y-1.5">
                {group.items.map((item, itemIdx) => (
                  <button
                    key={itemIdx}
                    onClick={() => {
                      if (item.cmd === 'logcat') {
                        setActiveView('logcat');
                        setIsLogcatStreaming(true);
                      } else {
                        setActiveView('shell');
                        setCommandInput(item.cmd);
                        if (commandInputRef.current) commandInputRef.current.focus();
                      }
                    }}
                    onDoubleClick={() => {
                      setActiveView('shell');
                      executeCommand(item.cmd);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-xl text-xs font-medium transition-all flex items-center justify-between group cursor-pointer hover:bg-white text-slate-800"
                    title={`Click to load into prompt: ${item.cmd} (Double-click to run)`}
                  >
                    <span className="truncate">{item.label}</span>
                    <ChevronRight className="w-3 h-3 text-[#0071e3] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* =========================================================================
          LADB WIRELESS PAIRING HELPER MODAL (ANDROID 11-15 SPLIT SCREEN GUIDE)
         ========================================================================= */}
      {isPairingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-xl rounded-3xl p-6 sm:p-8 border shadow-2xl space-y-6 bg-white border-slate-200 text-slate-900">
            <div className="flex items-start justify-between">
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 text-[#0071e3] text-xs font-semibold mb-2">
                  <Wifi className="w-3.5 h-3.5" />
                  <span>Android 11+ Wireless Debugging</span>
                </div>
                <h3 className="text-xl font-bold tracking-tight">
                  Pair Device with Local Loopback (LADB)
                </h3>
              </div>
              <button
                onClick={() => setIsPairingModalOpen(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                ✕
              </button>
            </div>

            <p className="text-xs sm:text-sm leading-relaxed text-slate-600">
              On Android 11 through 15, devices can pair over LAN or self-loopback. Enter the Wireless Debugging IP, 6-digit pairing code, and port to dispatch pairing via the Host Companion ADB bridge.
            </p>

            {/* Split Screen Steps */}
            <div className="space-y-3">
              {[
                { step: '1', title: 'Open Developer Options', desc: 'Go to Settings > System > Developer options > Wireless debugging (Turn ON).' },
                { step: '2', title: 'Tap "Pair device with pairing code"', desc: 'A pop-up displays a 6-digit Wi-Fi pairing code and a 5-digit port (e.g. 192.168.1.5:37199).' },
                { step: '3', title: 'Enter Pairing Information Below', desc: 'Copy the 6-digit code and ports below to establish pairing via Host ADB.' }
              ].map(s => (
                <div key={s.step} className="p-3 rounded-2xl border flex items-start gap-3 bg-slate-50 border-slate-200">
                  <span className="w-6 h-6 rounded-full bg-[#0071e3] text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {s.step}
                  </span>
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">{s.title}</h4>
                    <p className="text-[11px] text-slate-600">{s.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Target IP & Port Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="text-[11px] font-semibold block mb-1 text-slate-700">Device LAN IP</label>
                <input
                  type="text"
                  value={connectHost}
                  onChange={(e) => setConnectHost(e.target.value)}
                  placeholder="192.168.1.104"
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono border bg-white border-slate-200 text-slate-900"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold block mb-1 text-slate-700">Pairing Port</label>
                <input
                  type="text"
                  value={pairingPort}
                  onChange={(e) => setPairingPort(e.target.value)}
                  placeholder="37199"
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono border bg-white border-slate-200 text-slate-900"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold block mb-1 text-slate-700">6-Digit Pairing Code</label>
                <input
                  type="text"
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value)}
                  placeholder="849201"
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono font-bold tracking-widest border bg-white border-slate-200 text-slate-900"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold block mb-1 text-slate-700">Connect Port</label>
                <input
                  type="text"
                  value={connectPort}
                  onChange={(e) => setConnectPort(e.target.value)}
                  placeholder="5555"
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono border bg-white border-slate-200 text-slate-900"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => setIsPairingModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-medium border border-slate-200 hover:bg-slate-100 text-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setIsPairingModalOpen(false);
                  if (pairingCode.trim()) {
                    void executeCommand(`adb pair ${connectHost}:${pairingPort} ${pairingCode.trim()}`);
                  }
                  void executeCommand(`adb connect ${connectHost}:${connectPort}`);
                }}
                className="px-5 py-2 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold shadow-sm cursor-pointer"
              >
                Pair &amp; Connect Wireless ADB
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
