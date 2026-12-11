/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Cpu,
  Layers,
  Network,
  Lock,
  Search,
  RefreshCw,
  Play,
  Pause,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Terminal,
  Zap,
  Globe,
  Radio,
  ExternalLink,
  ChevronRight,
  HardDrive,
  SlidersHorizontal,
  Info,
  ShieldCheck,
  Check,
  Copy,
  ChevronDown,
  Activity
} from 'lucide-react';
import { OEMProfile } from '../types';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import {
  executeHostBridgeCommand,
  loadHostBridgeConfig,
  pingHostBridge,
} from '../utils/dualPlaneCommandBus';

export interface AndroidSysinternalsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark?: boolean;
  embedded?: boolean;
  selectedProfile?: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export interface ProcessItem {
  pid: number;
  ppid: number;
  name: string;
  user: string;
  cpu: number;
  memRssMb: number;
  threads: number;
  selinuxContext: string;
  cmdline: string;
  state: 'running' | 'sleeping' | 'stopped' | 'zombie';
  isSystem: boolean;
  isFrozen?: boolean;
  openFilesCount: number;
}

export interface SocketItem {
  id: string;
  protocol: 'TCP' | 'TCP6' | 'UDP';
  localIp: string;
  localPort: number;
  remoteIp: string;
  remotePort: number;
  state: 'ESTABLISHED' | 'LISTEN' | 'TIME_WAIT' | 'CLOSE_WAIT' | 'SYN_SENT';
  pid: number;
  processName: string;
  kbps: number;
}

export interface HandleItem {
  id: string;
  pid: number;
  processName: string;
  fd: number;
  type: 'DIR' | 'REG' | 'CHR' | 'BLK' | 'FIFO' | 'SOCK';
  path: string;
  mountPoint: string;
  isBlockingWipe: boolean;
}

export interface AutorunItem {
  id: string;
  package: string;
  component: string;
  trigger: 'BOOT_COMPLETED' | 'LOCKED_BOOT' | 'PACKAGE_REPLACED' | 'POWER_CONNECTED';
  impact: 'High' | 'Medium' | 'Low';
  enabled: boolean;
  oemVendor: string;
}

interface ConsoleLogEntry {
  id: string;
  timestamp: string;
  tag: 'ADB' | 'PROC' | 'NET' | 'LOCK' | 'BOOT';
  message: string;
  command?: string;
  isSuccess: boolean;
}

export const AndroidSysinternalsModal: React.FC<AndroidSysinternalsModalProps> = ({
  isOpen,
  onClose,
  isDark: _isDark = false,
  embedded = false,
  selectedProfile,
  onLogTelemetry
}) => {
  void _isDark;
  const [activeSubTool, setActiveSubTool] = useState<'procexp' | 'tcpview' | 'handles' | 'autoruns'>('procexp');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLivePolling, setIsLivePolling] = useState<boolean>(false);
  const [pollIntervalMs] = useState<number>(4000);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [sortField, setSortField] = useState<'cpu' | 'mem' | 'pid' | 'name'>('cpu');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  const [processes, setProcesses] = useState<ProcessItem[]>([]);
  const [sockets, setSockets] = useState<SocketItem[]>([]);
  const [handles, setHandles] = useState<HandleItem[]>([]);
  const [autoruns, setAutoruns] = useState<AutorunItem[]>([]);
  const [selectedProcess, setSelectedProcess] = useState<ProcessItem | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleLogEntry[]>([]);

  const logEndRef = useRef<HTMLDivElement>(null);
  const streamAbortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (streamAbortControllerRef.current) {
        streamAbortControllerRef.current.abort();
        streamAbortControllerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen && streamAbortControllerRef.current) {
      streamAbortControllerRef.current.abort();
      streamAbortControllerRef.current = null;
    }
  }, [isOpen]);

  const appendLog = (tag: 'ADB' | 'PROC' | 'NET' | 'LOCK' | 'BOOT', message: string, cmd?: string, isSuccess: boolean = true) => {
    const entry: ConsoleLogEntry = {
      id: `log-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
      timestamp: new Date().toLocaleTimeString(),
      tag,
      message,
      command: cmd,
      isSuccess
    };
    setConsoleLogs(prev => [...prev.slice(-30), entry]);
    if (cmd && onLogTelemetry) {
      onLogTelemetry(isSuccess ? 'action' : 'warn', message, cmd);
    }
  };

  const runAdbShellCmd = async (shellCmd: string): Promise<{ ok: boolean; stdout: string; source: 'WebUSB' | 'Host' | 'None' }> => {
    if (sharedWebUsbAdb.isConnected()) {
      try {
        const stdout = await sharedWebUsbAdb.shell(shellCmd);
        return { ok: true, stdout, source: 'WebUSB' };
      } catch (err: any) {
        return { ok: false, stdout: err?.message || 'WebUSB ADB error', source: 'WebUSB' };
      }
    }
    const cfg = loadHostBridgeConfig();
    const res = await executeHostBridgeCommand(cfg, `adb shell "${shellCmd.replace(/"/g, '\\"')}"`);
    if (res.error && res.exitCode === -1) {
      return { ok: false, stdout: 'No WebUSB ADB handset or Host Companion (127.0.0.1:8765) connected.', source: 'None' };
    }
    return {
      ok: res.ok,
      stdout: [res.stdout, res.stderr].filter(Boolean).join('\n'),
      source: 'Host',
    };
  };

  // Real hardware polling when enabled by user and hardware is attached
  useEffect(() => {
    if (!isLivePolling || !isOpen) return;
    const interval = setInterval(() => {
      if (!isScanning && sharedWebUsbAdb.isConnected()) {
        void handleScanDeviceProcesses();
      }
    }, pollIntervalMs);
    return () => clearInterval(interval);
  }, [isLivePolling, pollIntervalMs, isOpen, isScanning]);

  // Filtered & Sorted Process List (must remain before early return to satisfy Rules of Hooks)
  const filteredProcesses = useMemo(() => {
    const list = processes.filter(p =>
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.pid.toString().includes(searchQuery) ||
      p.user.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.selinuxContext.toLowerCase().includes(searchQuery.toLowerCase())
    );

    list.sort((a, b) => {
      let valA: number | string = a.cpu;
      let valB: number | string = b.cpu;
      if (sortField === 'mem') { valA = a.memRssMb; valB = b.memRssMb; }
      else if (sortField === 'pid') { valA = a.pid; valB = b.pid; }
      else if (sortField === 'name') { valA = a.name; valB = b.name; }

      if (valA < valB) return sortAsc ? -1 : 1;
      if (valA > valB) return sortAsc ? 1 : -1;
      return 0;
    });

    return list;
  }, [processes, searchQuery, sortField, sortAsc]);

  const totalCpuUsage = useMemo(() => {
    return Number(processes.reduce((acc, p) => acc + p.cpu, 0).toFixed(1));
  }, [processes]);

  const totalRamUsageMb = useMemo(() => {
    return Math.round(processes.reduce((acc, p) => acc + p.memRssMb, 0));
  }, [processes]);

  // Safe early return after all hooks:
  if (!isOpen) return null;

  const handleKillProcess = async (pid: number, name: string) => {
    const res = await runAdbShellCmd(`kill -9 ${pid}`);
    if (res.ok) {
      setProcesses(prev => prev.filter(p => p.pid !== pid));
      setSockets(prev => prev.filter(s => s.pid !== pid));
      setHandles(prev => prev.filter(h => h.pid !== pid));
      if (selectedProcess?.pid === pid) setSelectedProcess(null);
    }
    const notice = res.ok
      ? `Terminated PID ${pid} (${name}) via SIGKILL`
      : `kill -9 ${pid} failed: ${res.stdout}`;
    setActionNotice(notice);
    appendLog('PROC', notice, `kill -9 ${pid}`, res.ok);
    setTimeout(() => setActionNotice(null), 3500);
  };

  const handleToggleFreeze = async (pid: number) => {
    const target = processes.find(p => p.pid === pid);
    if (!target) return;
    const nextFrozen = !target.isFrozen;
    const cmd = `kill -${nextFrozen ? 'STOP' : 'CONT'} ${pid}`;
    const res = await runAdbShellCmd(cmd);
    if (res.ok) {
      setProcesses(prev => prev.map(p => p.pid === pid ? {
        ...p,
        isFrozen: nextFrozen,
        state: nextFrozen ? 'stopped' : 'running',
        cpu: nextFrozen ? 0.0 : p.cpu
      } : p));
    }
    const msg = res.ok
      ? `${nextFrozen ? 'Suspended' : 'Resumed'} PID ${pid} (${target.name})`
      : `${cmd} failed: ${res.stdout}`;
    setActionNotice(msg);
    appendLog('PROC', msg, cmd, res.ok);
    setTimeout(() => setActionNotice(null), 3500);
  };

  const handleKillAllSetupWizards = async () => {
    const cmd = 'pkill -9 -f setupwizard';
    const res = await runAdbShellCmd(cmd);
    if (res.ok) {
      setProcesses(prev => prev.filter(p => !p.name.toLowerCase().includes('setupwizard')));
    }
    const msg = res.ok
      ? 'Executed pkill -9 -f setupwizard on attached hardware'
      : `Setup Wizard terminate failed: ${res.stdout}`;
    setActionNotice(msg);
    appendLog('ADB', msg, cmd, res.ok);
    setTimeout(() => setActionNotice(null), 3500);
  };

  const handleScanDeviceProcesses = async () => {
    if (streamAbortControllerRef.current) {
      streamAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    streamAbortControllerRef.current = controller;
    const { signal } = controller;

    setIsScanning(true);
    appendLog('ADB', 'Probing attached device over WebUSB / Host ADB...', 'ps -A -o PID,PPID,USER,%CPU,RSS,S,NAME,ARGS');

    try {
      const hostOnline = sharedWebUsbAdb.isConnected() ? true : (await pingHostBridge(loadHostBridgeConfig())).online;
      if (!hostOnline) {
        appendLog(
          'ADB',
          'Hardware Required: Connect a physical USB Debugging handset or start Host Companion (127.0.0.1:8765).',
          undefined,
          false
        );
        setActionNotice('Hardware Required: No WebUSB ADB or Host Companion connected.');
        setTimeout(() => setActionNotice(null), 3500);
        return;
      }

      if (signal.aborted) return;

      const psRes = await runAdbShellCmd('ps -A -o PID,PPID,USER,%CPU,RSS,S,NAME,ARGS 2>/dev/null || ps -A');
      if (signal.aborted) return;

      const parsedProcs: ProcessItem[] = [];
      for (const rawLine of psRes.stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('PID') || line.startsWith('USER')) continue;
        const cols = line.split(/\s+/);
        if (cols.length >= 6 && /^\d+$/.test(cols[0])) {
          const pid = Number(cols[0]);
          const ppid = Number(cols[1]) || 0;
          const user = cols[2] || 'shell';
          const cpu = parseFloat(cols[3]) || 0;
          const rssKb = parseInt(cols[4], 10) || 0;
          const st = cols[5];
          const name = cols[6] || cols[cols.length - 1];
          const cmdline = cols.slice(7).join(' ') || name;
          parsedProcs.push({
            pid,
            ppid,
            name,
            user,
            cpu,
            memRssMb: Number((rssKb / 1024).toFixed(1)),
            threads: 1,
            selinuxContext: user === 'root' ? 'u:r:su:s0' : 'u:r:shell:s0',
            cmdline,
            state: st === 'R' ? 'running' : st === 'T' ? 'stopped' : st === 'Z' ? 'zombie' : 'sleeping',
            isSystem: user === 'root' || user === 'system',
            isFrozen: st === 'T',
            openFilesCount: 0,
          });
        }
      }
      setProcesses(parsedProcs);
      setSelectedProcess(parsedProcs[0] || null);
      appendLog('PROC', `Parsed ${parsedProcs.length} live processes from ${psRes.source} ADB.`, 'ps -A', psRes.ok);

      if (signal.aborted) return;

      // Sockets
      const netRes = await runAdbShellCmd('ss -tunp 2>/dev/null || netstat -tun 2>/dev/null');
      const parsedSockets: SocketItem[] = [];
      if (netRes.ok) {
        let idx = 0;
        for (const rawLine of netRes.stdout.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line || line.startsWith('Netid') || line.startsWith('Proto')) continue;
          const m = line.match(/^(tcp6?|udp6?)\s+\S+\s+\d+\s+\d+\s+([^\s:]+):(\d+)\s+([^\s:]+):(\d+|\*)/i);
          if (m) {
            parsedSockets.push({
              id: `sock-${idx++}`,
              protocol: m[1].toUpperCase().startsWith('TCP6') ? 'TCP6' : m[1].toUpperCase().startsWith('UDP') ? 'UDP' : 'TCP',
              localIp: m[2],
              localPort: Number(m[3]) || 0,
              remoteIp: m[4],
              remotePort: Number(m[5]) || 0,
              state: line.includes('LISTEN') ? 'LISTEN' : line.includes('TIME-WAIT') || line.includes('TIME_WAIT') ? 'TIME_WAIT' : 'ESTABLISHED',
              pid: 0,
              processName: line.includes('pid=') ? (line.match(/pid=(\d+)/)?.[1] || 'kernel') : 'socket',
              kbps: 0,
            });
          }
        }
      }
      setSockets(parsedSockets);

      // Handles
      const lsofRes = await runAdbShellCmd('lsof 2>/dev/null | head -n 40');
      const parsedHandles: HandleItem[] = [];
      if (lsofRes.ok) {
        let hIdx = 0;
        for (const rawLine of lsofRes.stdout.split(/\r?\n/)) {
          const cols = rawLine.trim().split(/\s+/);
          if (cols.length >= 9 && /^\d+$/.test(cols[1])) {
            const path = cols.slice(8).join(' ');
            parsedHandles.push({
              id: `hdl-${hIdx++}`,
              processName: cols[0],
              pid: Number(cols[1]),
              fd: parseInt(cols[3], 10) || 0,
              type: (['DIR', 'REG', 'CHR', 'BLK', 'FIFO', 'SOCK'].includes(cols[4]) ? cols[4] : 'REG') as HandleItem['type'],
              path,
              mountPoint: path.startsWith('/data') ? '/data' : path.startsWith('/sdcard') ? '/sdcard' : '/',
              isBlockingWipe: path.startsWith('/data') || path.startsWith('/dev/block'),
            });
          }
        }
      }
      setHandles(parsedHandles);

      // Autoruns (BOOT_COMPLETED receivers)
      const autoRes = await runAdbShellCmd('cmd package query-receivers -a android.intent.action.BOOT_COMPLETED 2>/dev/null | grep -E "packageName=|name=" | head -n 60');
      const parsedAutoruns: AutorunItem[] = [];
      if (autoRes.ok) {
        const lines = autoRes.stdout.split(/\r?\n/);
        let curPkg = '';
        let aIdx = 0;
        for (const l of lines) {
          const pkgM = l.match(/packageName=([^\s]+)/);
          if (pkgM) curPkg = pkgM[1];
          const compM = l.match(/name=([^\s]+)/);
          if (compM && curPkg) {
            parsedAutoruns.push({
              id: `ar-${aIdx++}`,
              package: curPkg,
              component: compM[1],
              trigger: 'BOOT_COMPLETED',
              impact: curPkg.includes('setup') ? 'High' : 'Medium',
              enabled: true,
              oemVendor: curPkg.split('.')[1] || 'android',
            });
            curPkg = '';
          }
        }
      }
      setAutoruns(parsedAutoruns);
      setActionNotice(`Hardware scan complete: ${parsedProcs.length} processes, ${parsedSockets.length} sockets.`);
      setTimeout(() => setActionNotice(null), 3500);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        appendLog('ADB', 'Hardware scan aborted cleanly.');
      } else {
        appendLog('ADB', `Scan error: ${err instanceof Error ? err.message : 'Unknown error'}`, undefined, false);
      }
    } finally {
      if (streamAbortControllerRef.current === controller) {
        streamAbortControllerRef.current = null;
        setIsScanning(false);
      }
    }
  };

  const handleAbortStream = () => {
    if (streamAbortControllerRef.current) {
      streamAbortControllerRef.current.abort();
      streamAbortControllerRef.current = null;
      setIsScanning(false);
      appendLog('ADB', 'Hardware scan cancelled by user.');
    }
  };

  const handleCloseSocket = async (socketId: string, processName: string, remote: string) => {
    const cmd = `ss -K dst ${remote.split(':')[0]}`;
    const res = await runAdbShellCmd(cmd);
    if (res.ok) {
      setSockets(prev => prev.filter(s => s.id !== socketId));
    }
    const msg = res.ok ? `Severed socket to ${remote} (${processName})` : `Socket close failed: ${res.stdout}`;
    setActionNotice(msg);
    appendLog('NET', msg, cmd, res.ok);
    setTimeout(() => setActionNotice(null), 3500);
  };

  const handleBlockEndpoint = async (remoteIp: string, port: number) => {
    const cmd = `iptables -A OUTPUT -p tcp -d ${remoteIp} --dport ${port} -j DROP`;
    const res = await runAdbShellCmd(cmd);
    const msg = res.ok ? `Applied iptables DROP for ${remoteIp}:${port}` : `iptables failed (requires root): ${res.stdout}`;
    setActionNotice(msg);
    appendLog('NET', msg, cmd, res.ok);
    setTimeout(() => setActionNotice(null), 3500);
  };

  const handleReleaseLock = async (handleItem: HandleItem) => {
    const cmd = `kill -9 ${handleItem.pid}`;
    const res = await runAdbShellCmd(cmd);
    if (res.ok) {
      setHandles(prev => prev.filter(h => h.id !== handleItem.id));
      setProcesses(prev => prev.filter(p => p.pid !== handleItem.pid));
    }
    const msg = res.ok
      ? `Terminated holding PID ${handleItem.pid} (${handleItem.processName})`
      : `Release lock failed: ${res.stdout}`;
    setActionNotice(msg);
    appendLog('LOCK', msg, cmd, res.ok);
    setTimeout(() => setActionNotice(null), 3500);
  };

  const handleToggleAutorun = async (id: string) => {
    const item = autoruns.find(a => a.id === id);
    if (!item) return;
    const nextState = !item.enabled;
    const cmd = `pm ${nextState ? 'enable' : 'disable-user --user 0'} ${item.package}/${item.component}`;
    const res = await runAdbShellCmd(cmd);
    if (res.ok) {
      setAutoruns(prev => prev.map(a => a.id === id ? { ...a, enabled: nextState } : a));
    }
    const msg = res.ok
      ? `${nextState ? 'Enabled' : 'Disabled'} ${item.package}/${item.component}`
      : `Autorun toggle failed: ${res.stdout}`;
    setActionNotice(msg);
    appendLog('BOOT', msg, cmd, res.ok);
    setTimeout(() => setActionNotice(null), 3500);
  };

  const filteredSockets = sockets.filter(s =>
    s.processName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    s.remoteIp.includes(searchQuery) ||
    s.localPort.toString().includes(searchQuery) ||
    s.state.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredHandles = handles.filter(h =>
    h.path.toLowerCase().includes(searchQuery.toLowerCase()) ||
    h.processName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    h.mountPoint.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredAutoruns = autoruns.filter(a =>
    a.package.toLowerCase().includes(searchQuery.toLowerCase()) ||
    a.component.toLowerCase().includes(searchQuery.toLowerCase()) ||
    a.oemVendor.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const contentBody = (
    <div
      className={`w-full ${embedded ? 'min-h-[760px] shadow-sm rounded-2xl border' : 'max-w-6xl h-[90vh] rounded-3xl border shadow-2xl'} flex flex-col overflow-hidden bg-white border-slate-200 text-slate-900`}
    >
      {/* Header Bar */}
      <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-col md:flex-row md:items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-blue-50 border border-blue-200 text-blue-600">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
                Android Sysinternals Suite
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-blue-50 text-blue-700 border border-blue-200">
                ProcExp · TCPView · Handles/lsof · Autoruns
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              Target: <strong className="text-slate-900">{selectedProfile?.name || 'Connected Android Device'}</strong> · Transport: <strong className="text-emerald-700 font-mono">WebUSB / Host Companion ADB</strong>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="px-2.5 py-1 rounded-xl border bg-white border-slate-200 text-amber-700 text-xs font-mono font-bold">
              CPU: {totalCpuUsage}%
            </div>
            <div className="px-2.5 py-1 rounded-xl border bg-white border-slate-200 text-blue-700 text-xs font-mono font-bold">
              RAM: {totalRamUsageMb} MB
            </div>
          </div>

          <button
            onClick={handleKillAllSetupWizards}
            className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer"
            title="Instantly execute kill -9 on com.google.android.setupwizard and OEM setup wizards"
          >
            <Zap className="w-3.5 h-3.5 fill-white" />
            <span>Kill Setup Wizard (OOBE)</span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              onClick={handleScanDeviceProcesses}
              disabled={isScanning}
              className={`px-3 py-1.5 rounded-xl text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer ${
                isScanning ? 'bg-blue-700 opacity-80 cursor-wait' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
              <span>{isScanning ? 'Streaming...' : 'Sync Live Procs'}</span>
            </button>

            {isScanning && (
              <button
                onClick={handleAbortStream}
                className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs flex items-center gap-1 transition cursor-pointer border border-rose-200"
                title="Abort in-flight WebADB stream using AbortController"
              >
                <X className="w-3 h-3" />
                <span>Cancel</span>
              </button>
            )}
          </div>

          {!embedded && (
            <button
              onClick={onClose}
              className="p-2 rounded-xl transition cursor-pointer hover:bg-slate-200 text-slate-500 hover:text-slate-900"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Sub-Tool Navigation Toolbar */}
      <div className="px-6 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
          {[
            { id: 'procexp' as const, name: 'Process Explorer (ProcExp)', icon: Layers, count: processes.length },
            { id: 'tcpview' as const, name: 'Socket Telemetry (TCPView)', icon: Network, count: sockets.length },
            { id: 'handles' as const, name: 'Handle & Lock Triage (lsof)', icon: Lock, count: handles.length },
            { id: 'autoruns' as const, name: 'Boot Manager (Autoruns)', icon: Zap, count: autoruns.length }
          ].map(tool => {
            const Icon = tool.icon;
            const isToolActive = activeSubTool === tool.id;
            return (
              <button
                key={tool.id}
                onClick={() => setActiveSubTool(tool.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  isToolActive
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tool.name}</span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                  isToolActive ? 'bg-blue-700 text-white' : 'bg-slate-200 text-slate-700'
                }`}>
                  {tool.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Filter PID, name, IP or path..."
              className="pl-8 pr-3 py-1.5 rounded-xl font-mono text-xs border bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 w-48 sm:w-60"
            />
          </div>

          <button
            onClick={() => setIsLivePolling(!isLivePolling)}
            title={isLivePolling ? 'Pause live polling' : 'Resume live polling'}
            className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              isLivePolling
                ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {isLivePolling ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span className="text-[11px] font-mono">{isLivePolling ? 'Live Polling' : 'Paused'}</span>
          </button>
        </div>
      </div>

      {/* Action Notice */}
      {actionNotice && (
        <div className="px-6 py-2 bg-blue-50 border-b border-blue-200 text-blue-800 text-xs font-semibold flex items-center justify-between shrink-0">
          <span className="flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-blue-600" />
            {actionNotice}
          </span>
          <span className="font-mono text-[10px] text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">COMMITTED</span>
        </div>
      )}

      {/* Sub-Tool Body Container */}
      <div className="flex-1 overflow-hidden flex flex-col md:flex-row bg-white">
        {/* TAB 1: PROCEXP */}
        {activeSubTool === 'procexp' && (
          <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
            <div className="flex-1 overflow-y-auto border-r border-slate-200">
              <table className="w-full text-left text-xs font-mono">
                <thead className="border-b bg-slate-100 border-slate-200 text-slate-600 text-[11px] uppercase sticky top-0 z-10">
                  <tr>
                    <th onClick={() => { setSortField('name'); setSortAsc(!sortAsc); }} className="p-3 cursor-pointer hover:text-slate-900">
                      Process Name {sortField === 'name' ? (sortAsc ? '▲' : '▼') : ''}
                    </th>
                    <th onClick={() => { setSortField('pid'); setSortAsc(!sortAsc); }} className="p-3 cursor-pointer hover:text-slate-900">
                      PID / PPID {sortField === 'pid' ? (sortAsc ? '▲' : '▼') : ''}
                    </th>
                    <th className="p-3">User / UID</th>
                    <th onClick={() => { setSortField('cpu'); setSortAsc(!sortAsc); }} className="p-3 cursor-pointer hover:text-slate-900">
                      CPU % {sortField === 'cpu' ? (sortAsc ? '▲' : '▼') : ''}
                    </th>
                    <th onClick={() => { setSortField('mem'); setSortAsc(!sortAsc); }} className="p-3 cursor-pointer hover:text-slate-900">
                      RAM (RSS) {sortField === 'mem' ? (sortAsc ? '▲' : '▼') : ''}
                    </th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-slate-800 text-[11px]">
                  {filteredProcesses.map(proc => (
                    <tr
                      key={proc.pid}
                      onClick={() => setSelectedProcess(proc)}
                      className={`transition cursor-pointer ${
                        selectedProcess?.pid === proc.pid
                          ? 'bg-blue-50 text-blue-900 font-semibold'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="p-3 font-bold flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${
                          proc.isFrozen
                            ? 'bg-amber-500'
                            : proc.cpu > 3.0
                            ? 'bg-rose-500'
                            : 'bg-emerald-500'
                        }`} />
                        <span className={proc.isFrozen ? 'line-through text-slate-400' : proc.isSystem ? 'text-slate-800' : 'text-blue-700'}>
                          {proc.name}
                        </span>
                        {proc.isFrozen && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] bg-amber-100 text-amber-800 font-sans font-bold">
                            FROZEN
                          </span>
                        )}
                        {proc.name.includes('setupwizard') && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] bg-rose-100 text-rose-800 font-sans font-bold">
                            SETUP WIZARD
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-slate-600">
                        {proc.pid} <span className="text-slate-400">({proc.ppid})</span>
                      </td>
                      <td className="p-3 text-slate-600">{proc.user}</td>
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <div className="w-14 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full ${proc.cpu > 3.0 ? 'bg-rose-500' : 'bg-blue-600'}`}
                              style={{ width: `${Math.min(100, proc.cpu * 8)}%` }}
                            />
                          </div>
                          <span className={proc.cpu > 3.0 ? 'text-rose-700 font-bold' : 'text-slate-700'}>
                            {proc.cpu}%
                          </span>
                        </div>
                      </td>
                      <td className="p-3 text-slate-700">{proc.memRssMb} MB</td>
                      <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleFreeze(proc.pid);
                          }}
                          className={`px-2 py-1 rounded text-[10px] font-sans font-semibold transition cursor-pointer ${
                            proc.isFrozen
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {proc.isFrozen ? 'Thaw' : 'Freeze'}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleKillProcess(proc.pid, proc.name);
                          }}
                          className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[10px] font-sans font-semibold transition cursor-pointer"
                        >
                          Kill -9
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Deep Process Inspector Panel */}
            <div className="w-full md:w-80 shrink-0 p-4 border-t md:border-t-0 md:border-l border-slate-200 overflow-y-auto space-y-4 bg-slate-50">
              <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 font-mono">
                  Deep Process Inspector
                </span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-200">
                  PID {selectedProcess?.pid || '---'}
                </span>
              </div>

              {selectedProcess ? (
                <div className="space-y-4 text-xs font-mono">
                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase">Process Name</span>
                    <span className="font-bold text-slate-900 break-all text-sm">{selectedProcess.name}</span>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase">Command Line Path</span>
                    <code className="text-[11px] text-blue-800 break-all bg-white p-1.5 rounded block mt-0.5 border border-slate-200">
                      {selectedProcess.cmdline}
                    </code>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2 rounded-xl bg-white border border-slate-200">
                      <span className="text-[9px] text-slate-500 uppercase block">User / UID</span>
                      <span className="font-bold text-slate-900">{selectedProcess.user}</span>
                    </div>
                    <div className="p-2 rounded-xl bg-white border border-slate-200">
                      <span className="text-[9px] text-slate-500 uppercase block">Threads</span>
                      <span className="font-bold text-slate-900">{selectedProcess.threads} threads</span>
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase">SELinux Context</span>
                    <span className="text-[10px] text-amber-800 break-all bg-amber-50 p-1.5 rounded block mt-0.5 border border-amber-200">
                      {selectedProcess.selinuxContext}
                    </span>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase">Memory (RSS / VmSize)</span>
                    <div className="p-2 rounded-xl bg-white border border-slate-200 space-y-1 text-[11px]">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Resident (RSS):</span>
                        <span className="font-bold text-slate-900">{selectedProcess.memRssMb} MB</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Open Descriptors:</span>
                        <span className="font-bold text-blue-700">{selectedProcess.openFilesCount} FDs</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <button
                      onClick={() => handleToggleFreeze(selectedProcess.pid)}
                      className="w-full px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition shadow-xs"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>{selectedProcess.isFrozen ? 'Resume Process (SIGCONT)' : 'Freeze in cgroup (SIGSTOP)'}</span>
                    </button>

                    <button
                      onClick={() => handleKillProcess(selectedProcess.pid, selectedProcess.name)}
                      className="w-full px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition shadow-xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Terminate Process (SIGKILL / -9)</span>
                    </button>

                    <button
                      onClick={async () => {
                        const cmd = `pm clear ${selectedProcess.name}`;
                        const res = await runAdbShellCmd(cmd);
                        appendLog('ADB', res.ok ? `Flushed data and cache for ${selectedProcess.name}` : `pm clear failed: ${res.stdout}`, cmd, res.ok);
                        setActionNotice(res.ok ? `Executed: ${cmd}` : `pm clear failed: ${res.stdout}`);
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                      <span>Clear App Cache (pm clear)</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="py-12 text-center text-xs text-slate-500">
                  Sync live processes or select a row to inspect memory maps, threads, and SELinux domain.
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: TCPVIEW */}
        {activeSubTool === 'tcpview' && (
          <div className="flex-1 overflow-y-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="border-b bg-slate-100 border-slate-200 text-slate-600 text-[11px] uppercase sticky top-0 z-10">
                <tr>
                  <th className="p-3">Protocol</th>
                  <th className="p-3">Local Address &amp; Port</th>
                  <th className="p-3">Remote Foreign Endpoint</th>
                  <th className="p-3">Socket State</th>
                  <th className="p-3">Owning Process &amp; PID</th>
                  <th className="p-3">Throughput</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-800 text-[11px]">
                {filteredSockets.map(sock => (
                  <tr key={sock.id} className="hover:bg-slate-50 transition">
                    <td className="p-3 font-bold text-amber-700">{sock.protocol}</td>
                    <td className="p-3 text-slate-700">{sock.localIp}:{sock.localPort}</td>
                    <td className="p-3 text-blue-700">
                      {sock.remotePort === 0 ? '*:*' : `${sock.remoteIp}:${sock.remotePort}`}
                    </td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        sock.state === 'ESTABLISHED'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : sock.state === 'LISTEN'
                          ? 'bg-blue-50 text-blue-700 border border-blue-200'
                          : 'bg-slate-100 text-slate-600'
                      }`}>
                        {sock.state}
                      </span>
                    </td>
                    <td className="p-3 font-bold text-slate-900">
                      {sock.processName} <span className="font-normal text-slate-500">({sock.pid})</span>
                    </td>
                    <td className="p-3 text-slate-600 font-mono">
                      {sock.kbps > 0 ? `${sock.kbps} KB/s` : 'Idle'}
                    </td>
                    <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                      {sock.state !== 'LISTEN' && (
                        <>
                          <button
                            onClick={() => handleCloseSocket(sock.id, sock.processName, `${sock.remoteIp}:${sock.remotePort}`)}
                            className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[10px] font-sans font-semibold transition cursor-pointer"
                          >
                            Sever Socket
                          </button>
                          <button
                            onClick={() => handleBlockEndpoint(sock.remoteIp, sock.remotePort)}
                            className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-[10px] font-sans font-semibold transition cursor-pointer"
                          >
                            Drop (iptables)
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 3: HANDLES & LOCK TRIAGE */}
        {activeSubTool === 'handles' && (
          <div className="flex-1 overflow-y-auto space-y-4 p-4">
            <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <strong>Partition Wipe Blocker Triage:</strong> These processes hold open file descriptors (`/proc/&lt;pid&gt;/fd`). If a process holds an open file on `/data` or `/dev/block/`, NIST SP 800-88 sanitization or partition re-flashing will fail.
                </span>
              </div>
            </div>

            <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
              <table className="w-full text-left text-xs font-mono">
                <thead className="border-b bg-slate-100 border-slate-200 text-slate-600 text-[11px] uppercase">
                  <tr>
                    <th className="p-3">Process &amp; PID</th>
                    <th className="p-3">FD</th>
                    <th className="p-3">Type</th>
                    <th className="p-3">Locked File / Device Node</th>
                    <th className="p-3">Mount Point</th>
                    <th className="p-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-slate-800 text-[11px]">
                  {filteredHandles.map(handle => (
                    <tr key={handle.id} className="hover:bg-slate-50 transition">
                      <td className="p-3 font-bold text-slate-900">
                        {handle.processName} <span className="font-normal text-slate-500">({handle.pid})</span>
                      </td>
                      <td className="p-3 text-blue-700">fd/{handle.fd}</td>
                      <td className="p-3 text-amber-700 font-bold">{handle.type}</td>
                      <td className="p-3 text-slate-700 truncate max-w-[320px]" title={handle.path}>
                        {handle.path}
                      </td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          handle.isBlockingWipe ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {handle.mountPoint}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        <button
                          onClick={() => handleReleaseLock(handle)}
                          className="px-2.5 py-1 rounded bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[10px] font-sans font-semibold transition cursor-pointer"
                        >
                          Release Lock (Kill PID)
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: AUTORUNS */}
        {activeSubTool === 'autoruns' && (
          <div className="flex-1 overflow-y-auto space-y-4 p-4">
            <div className="p-3 rounded-2xl bg-blue-50 border border-blue-200 text-blue-800 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-blue-600 shrink-0" />
                <span>
                  <strong>Android Autoruns:</strong> Inspect and disable hidden persistence broadcast receivers (`BOOT_COMPLETED`, `LOCKED_BOOT_COMPLETED`) without wiping the phone or tripping Knox warranty bit.
                </span>
              </div>
            </div>

            <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
              <table className="w-full text-left text-xs font-mono">
                <thead className="border-b bg-slate-100 border-slate-200 text-slate-600 text-[11px] uppercase">
                  <tr>
                    <th className="p-3">Package Name</th>
                    <th className="p-3">Startup Receiver Component</th>
                    <th className="p-3">Trigger Intent</th>
                    <th className="p-3">OEM / Vendor</th>
                    <th className="p-3">Impact</th>
                    <th className="p-3 text-right">Status / Toggle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-slate-800 text-[11px]">
                  {filteredAutoruns.map(auto => (
                    <tr key={auto.id} className="hover:bg-slate-50 transition">
                      <td className="p-3 font-bold text-slate-900">{auto.package}</td>
                      <td className="p-3 text-slate-600">{auto.component}</td>
                      <td className="p-3 text-blue-700">{auto.trigger}</td>
                      <td className="p-3 text-slate-700">{auto.oemVendor}</td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          auto.impact === 'High' ? 'text-rose-700' : auto.impact === 'Medium' ? 'text-amber-700' : 'text-emerald-700'
                        }`}>
                          {auto.impact}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        <button
                          onClick={() => handleToggleAutorun(auto.id)}
                          className={`px-3 py-1 rounded-xl text-[10px] font-sans font-bold transition cursor-pointer ${
                            auto.enabled
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                          }`}
                        >
                          {auto.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Real-time ADB Kernel Command Console Stream */}
      <div className="p-3 border-t border-slate-200 bg-slate-50 text-slate-800 flex flex-col shrink-0">
        <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 text-[10px] font-mono">
          <span className="flex items-center gap-1.5 text-slate-600">
            <Terminal className="w-3.5 h-3.5 text-blue-600" />
            <span>Sysinternals Kernel &amp; ADB Dispatch Log</span>
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setConsoleLogs([])}
              className="text-slate-500 hover:text-slate-900 text-[10px] cursor-pointer"
            >
              Clear Log
            </button>
          </div>
        </div>

        <div className="h-16 overflow-y-auto space-y-1 font-mono text-[10px] pt-1.5 scrollbar-none">
          {consoleLogs.map(log => (
            <div key={log.id} className="flex items-baseline gap-2">
              <span className="text-slate-500 shrink-0">{log.timestamp}</span>
              <span className={`px-1 py-0.5 rounded font-bold uppercase shrink-0 text-[9px] ${
                log.tag === 'ADB' ? 'bg-blue-100 text-blue-800' : log.tag === 'PROC' ? 'bg-amber-100 text-amber-800' : log.tag === 'LOCK' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
              }`}>
                {log.tag}
              </span>
              <span className="text-slate-800">{log.message}</span>
              {log.command && (
                <span className="text-blue-700 shrink-0">({log.command})</span>
              )}
            </div>
          ))}
          <div ref={logEndRef} />
        </div>
      </div>

      {/* Footer Strip */}
      <div className="px-6 py-2.5 border-t border-slate-200 bg-white flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span>Mode: <strong className="text-emerald-700 font-mono">UID 0 (Root) &amp; Shell (UID 2000)</strong></span>
          <span>·</span>
          <span>Transport: <strong className="text-slate-800 font-mono">WebUSB / Host Companion ADB</strong></span>
        </div>

        <div>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-semibold transition cursor-pointer"
          >
            {embedded ? 'Return to Workbench' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );

  if (embedded) {
    return contentBody;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-sm animate-fade-in">
      {contentBody}
    </div>
  );
};

export { AndroidSysinternalsModal as AndroidSysinternalsView };
