/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback } from 'react';
import { OEMProfile, DeviceHardwareSpecs } from '../types';
import {
  Activity,
  Check,
  Copy,
  RefreshCw,
  Usb,
  AlertTriangle,
} from 'lucide-react';
import { executeLiveAdbShell, isAnyHardwareConnected } from '../utils/hardwareAdbBridge';

interface HardwareTelemetryWorkbenchProps {
  selectedProfile: OEMProfile;
  deviceSpecs?: DeviceHardwareSpecs;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

interface ThermalDataPoint {
  time: string;
  temp: number; // °C
  current: number; // mA
  voltage: number; // mV
  level: number; // %
}

interface AvcDenialEntry {
  id: string;
  timestamp: string;
  scontext: string;
  tcontext: string;
  tclass: string;
  permission: string;
  comm: string;
  audit2allowRule: string;
}

interface SocketEntry {
  proto: string;
  localAddress: string;
  foreignAddress: string;
  state: string;
  process: string;
}

interface ManifestInfo {
  packageName: string;
  versionCode: string;
  versionName: string;
  minSdk: string;
  targetSdk: string;
  codePath: string;
}

export const HardwareTelemetryWorkbench: React.FC<HardwareTelemetryWorkbenchProps> = ({
  selectedProfile,
  onLogTelemetry,
}) => {
  const [subTab, setSubTab] = useState<'battery' | 'selinux' | 'network' | 'manifest'>('battery');
  const [isProbing, setIsProbing] = useState<boolean>(false);
  const [autoPoll, setAutoPoll] = useState<boolean>(false);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [transportLabel, setTransportLabel] = useState<string>('Hardware Disconnected');

  const [thermalHistory, setThermalHistory] = useState<ThermalDataPoint[]>([]);
  const [avcDenials, setAvcDenials] = useState<AvcDenialEntry[]>([]);
  const [sockets, setSockets] = useState<SocketEntry[]>([]);
  const [manifestData, setManifestData] = useState<ManifestInfo | null>(null);
  const [copiedRuleId, setCopiedRuleId] = useState<string | null>(null);

  const probeLiveHardware = useCallback(async () => {
    setIsProbing(true);
    setHardwareError(null);
    try {
      const conn = await isAnyHardwareConnected();
      if (!conn.connected) {
        setTransportLabel('Hardware Disconnected');
        setHardwareError(
          'HARDWARE REQUIRED: Pair a physical Android device via WebUSB ADB or start Host Companion Bridge (127.0.0.1:8765).'
        );
        return;
      }

      setTransportLabel(`Live Hardware (${conn.transport.toUpperCase()})`);

      // 1. Battery telemetry via dumpsys battery
      const batRes = await executeLiveAdbShell('dumpsys battery');
      if (batRes.ok && batRes.stdout) {
        const out = batRes.stdout;
        const level = parseInt(out.match(/level:\s*(\d+)/i)?.[1] || '0', 10);
        const voltage = parseInt(out.match(/voltage:\s*(\d+)/i)?.[1] || '0', 10);
        const tempTenths = parseInt(out.match(/temperature:\s*(-?\d+)/i)?.[1] || '0', 10);
        const currentRaw = parseInt(
          out.match(/current\s*now:\s*(-?\d+)/i)?.[1] ||
            out.match(/Max charging current:\s*(-?\d+)/i)?.[1] ||
            '0',
          10
        );
        const currentMa = Math.abs(currentRaw) > 10000 ? Math.round(currentRaw / 1000) : currentRaw;
        const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        setThermalHistory((prev) => [
          ...prev.slice(-19),
          {
            time: nowStr,
            temp: Number((tempTenths / 10).toFixed(1)),
            current: currentMa,
            voltage,
            level,
          },
        ]);
      }

      // 2. SELinux AVC denials from live logcat / dmesg
      const avcRes = await executeLiveAdbShell('logcat -d -t 200 | grep "avc: denied" | tail -n 25');
      if (avcRes.ok) {
        const entries: AvcDenialEntry[] = [];
        for (const [idx, line] of avcRes.stdout.split(/\r?\n/).entries()) {
          if (!line.includes('avc: denied')) continue;
          const perm = line.match(/\{\s*([^}]+)\s*\}/)?.[1]?.trim() || 'read';
          const comm = line.match(/comm="([^"]+)"/)?.[1] || 'unknown';
          const scontext = line.match(/scontext=([^\s]+)/)?.[1] || 'u:r:unknown:s0';
          const tcontext = line.match(/tcontext=([^\s]+)/)?.[1] || 'u:object_r:unknown:s0';
          const tclass = line.match(/tclass=([^\s]+)/)?.[1] || 'file';
          const ts = line.match(/^(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})/)?.[1] || 'live';
          const sType = scontext.split(':')[2] || 'domain';
          const tType = tcontext.split(':')[2] || 'target';
          entries.push({
            id: `avc-${idx}-${ts}`,
            timestamp: ts,
            scontext,
            tcontext,
            tclass,
            permission: perm,
            comm,
            audit2allowRule: `allow ${sType} ${tType}:${tclass} { ${perm} };`,
          });
        }
        setAvcDenials(entries);
      }

      // 3. Active network sockets via ss / netstat
      const netRes = await executeLiveAdbShell('ss -tunp 2>/dev/null || netstat -tun 2>/dev/null');
      if (netRes.ok) {
        const parsed: SocketEntry[] = [];
        for (const rawLine of netRes.stdout.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line || line.startsWith('Netid') || line.startsWith('Proto')) continue;
          const m = line.match(/^(\S+)\s+\S+\s+\d+\s+\d+\s+(\S+)\s+(\S+)\s*(\S*)/);
          if (m) {
            parsed.push({
              proto: m[1].toUpperCase(),
              localAddress: m[2],
              foreignAddress: m[3],
              state: line.includes('LISTEN') ? 'LISTEN' : line.includes('TIME-WAIT') ? 'TIME_WAIT' : 'ESTABLISHED',
              process: line.match(/users:\(\("([^"]+)"/)?.[1] || 'kernel',
            });
          }
        }
        setSockets(parsed.slice(0, 60));
      }

      // 4. Target package manifest dump
      const pkgRes = await executeLiveAdbShell(`dumpsys package ${selectedProfile.setupPackage} | head -n 45`);
      if (pkgRes.ok && pkgRes.stdout) {
        const out = pkgRes.stdout;
        setManifestData({
          packageName: selectedProfile.setupPackage,
          versionCode: out.match(/versionCode=(\S+)/)?.[1] || 'N/A',
          versionName: out.match(/versionName=(\S+)/)?.[1] || 'N/A',
          minSdk: out.match(/minSdk=(\d+)/)?.[1] || 'N/A',
          targetSdk: out.match(/targetSdk=(\d+)/)?.[1] || 'N/A',
          codePath: out.match(/codePath=([^\s]+)/)?.[1] || 'N/A',
        });
      }

      onLogTelemetry?.('success', `Probed live hardware telemetry for ${selectedProfile.name}`, 'dumpsys battery');
    } finally {
      setIsProbing(false);
    }
  }, [selectedProfile, onLogTelemetry]);

  useEffect(() => {
    if (!autoPoll) return;
    const timer = setInterval(() => {
      void probeLiveHardware();
    }, 3000);
    return () => clearInterval(timer);
  }, [autoPoll, probeLiveHardware]);

  const latestThermal = thermalHistory[thermalHistory.length - 1];

  const handleCopyPolicyRule = (rule: string, id: string) => {
    void navigator.clipboard.writeText(rule);
    setCopiedRuleId(id);
    setTimeout(() => setCopiedRuleId(null), 2000);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Top Banner */}
      <div className="p-6 rounded-2xl border bg-white border-slate-200 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5" />
                <span>{transportLabel}</span>
              </span>
              {latestThermal && (
                <>
                  <span className="px-2.5 py-0.5 text-xs font-semibold font-mono rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                    Temp: {latestThermal.temp}°C
                  </span>
                  <span className="px-2.5 py-0.5 text-xs font-semibold font-mono rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                    Current: {latestThermal.current} mA
                  </span>
                </>
              )}
            </div>

            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Hardware Diagnostics &amp; SELinux Triage Bench
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-2xl leading-relaxed">
              Live hardware queries against AOSP BatteryService, kernel SELinux AVC logs, socket tables, and target APK manifests.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void probeLiveHardware()}
              disabled={isProbing}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition shadow-sm"
            >
              <Usb className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`} />
              <span>{isProbing ? 'Probing Hardware...' : 'Probe Live Hardware'}</span>
            </button>
            <button
              type="button"
              onClick={() => setAutoPoll((p) => !p)}
              className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                autoPoll
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${autoPoll ? 'animate-spin' : ''}`} />
              <span>{autoPoll ? 'Auto-Poll: ON' : 'Auto-Poll: OFF'}</span>
            </button>
          </div>
        </div>

        {/* SubTab Switcher */}
        <div className="mt-4 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-1.5 text-xs font-semibold">
          {[
            { id: 'battery' as const, label: 'Battery & Thermal' },
            { id: 'selinux' as const, label: `SELinux AVC Log (${avcDenials.length})` },
            { id: 'network' as const, label: `Sockets & Ports (${sockets.length})` },
            { id: 'manifest' as const, label: 'APK Manifest' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 rounded-xl transition cursor-pointer ${
                subTab === tab.id
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {hardwareError && (
          <div className="mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{hardwareError}</span>
          </div>
        )}
      </div>

      {/* TAB 1: BATTERY & THERMAL */}
      {subTab === 'battery' && (
        <div className="space-y-4">
          {!latestThermal ? (
            <div className="p-8 rounded-2xl border border-slate-200 bg-white text-center space-y-2">
              <p className="text-sm font-bold text-slate-900">HARDWARE REQUIRED — No Battery Sample Captured</p>
              <p className="text-xs text-slate-500">
                Attach a physical phone over WebUSB ADB or Host Companion and click &ldquo;Probe Live Hardware&rdquo; to query dumpsys battery.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {[
                  { label: 'Battery Level', value: `${latestThermal.level}%`, note: 'AOSP BatteryService' },
                  { label: 'Charge Current', value: `${latestThermal.current} mA`, note: 'Live USB-PD sample' },
                  { label: 'Battery Voltage', value: `${latestThermal.voltage} mV`, note: 'Kernel fuel gauge' },
                  { label: 'Battery Thermal', value: `${latestThermal.temp} °C`, note: `Sampled ${latestThermal.time}` },
                ].map((m, idx) => (
                  <div key={idx} className="p-4 rounded-2xl border bg-white border-slate-200 shadow-sm">
                    <span className="text-xs text-slate-500 block">{m.label}</span>
                    <div className="text-xl font-bold font-mono text-blue-600 mt-1 tabular-nums">{m.value}</div>
                    <span className="text-[10px] text-slate-500 font-mono">{m.note}</span>
                  </div>
                ))}
              </div>

              <div className="p-6 rounded-2xl border bg-white border-slate-200 shadow-sm space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Live Thermal &amp; Current History</h3>
                    <p className="text-xs text-slate-500">Samples pulled directly from connected handset ({thermalHistory.length} points)</p>
                  </div>
                </div>
                <div className="h-44 w-full">
                  <svg className="w-full h-full overflow-visible" viewBox="0 0 500 150" preserveAspectRatio="none">
                    <line x1="0" y1="37" x2="500" y2="37" stroke="#e2e8f0" strokeDasharray="4 4" />
                    <line x1="0" y1="75" x2="500" y2="75" stroke="#e2e8f0" strokeDasharray="4 4" />
                    <line x1="0" y1="112" x2="500" y2="112" stroke="#e2e8f0" strokeDasharray="4 4" />
                    {thermalHistory.length > 1 && (
                      <path
                        d={thermalHistory
                          .map((p, i) => {
                            const x = (i / (thermalHistory.length - 1)) * 500;
                            const y = 150 - Math.max(0, Math.min(1, (p.temp - 15) / 35)) * 150;
                            return `${i === 0 ? 'M' : 'L'} ${x} ${y}`;
                          })
                          .join(' ')}
                        fill="none"
                        stroke="#e11d48"
                        strokeWidth="2.5"
                      />
                    )}
                  </svg>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: SELINUX AVC LOG */}
      {subTab === 'selinux' && (
        <div className="p-6 rounded-2xl border bg-white border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900">SELinux AVC Denial Log &amp; audit2allow Generator</h3>
              <p className="text-xs text-slate-500">Parsed from device logcat avc: denied kernel lines</p>
            </div>
            <span className="text-xs font-mono px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
              {avcDenials.length} Denials
            </span>
          </div>

          {avcDenials.length === 0 ? (
            <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
              No SELinux AVC denials captured yet. Connect a device and click &ldquo;Probe Live Hardware&rdquo;.
            </div>
          ) : (
            <div className="space-y-3">
              {avcDenials.map((entry) => (
                <div key={entry.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-rose-500" />
                      <span className="text-xs font-bold font-mono text-rose-700">
                        avc: denied &#123; {entry.permission} &#125;
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">
                        comm=&quot;{entry.comm}&quot; tclass={entry.tclass}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-500">{entry.timestamp}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-slate-600">
                    <div>scontext: <span className="text-slate-900">{entry.scontext}</span></div>
                    <div>tcontext: <span className="text-slate-900">{entry.tcontext}</span></div>
                  </div>
                  <div className="pt-2 flex items-center justify-between bg-white border border-slate-200 text-emerald-700 p-2.5 rounded-xl">
                    <code className="text-xs font-mono font-semibold">{entry.audit2allowRule}</code>
                    <button
                      type="button"
                      onClick={() => handleCopyPolicyRule(entry.audit2allowRule, entry.id)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-mono flex items-center gap-1 cursor-pointer"
                    >
                      {copiedRuleId === entry.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedRuleId === entry.id ? 'Copied' : 'Copy Rule'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SOCKETS & PORTS */}
      {subTab === 'network' && (
        <div className="p-6 rounded-2xl border bg-white border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900">Active Network Sockets &amp; Port Inspector</h3>
              <p className="text-xs text-slate-500">Live output from Toybox ss -tunp / netstat -tun</p>
            </div>
            <span className="text-xs font-mono text-slate-500">{sockets.length} sockets</span>
          </div>

          {sockets.length === 0 ? (
            <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
              No socket telemetry loaded. Probe a live ADB device to populate active connections.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2">Proto</th>
                    <th className="pb-2">Local Address</th>
                    <th className="pb-2">Foreign Address</th>
                    <th className="pb-2">State</th>
                    <th className="pb-2">Process</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {sockets.map((s, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="py-2 font-bold text-blue-600">{s.proto}</td>
                      <td className="py-2 font-bold">{s.localAddress}</td>
                      <td className="py-2 text-slate-600">{s.foreignAddress}</td>
                      <td className="py-2">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                          {s.state}
                        </span>
                      </td>
                      <td className="py-2 text-slate-600">{s.process}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: APK MANIFEST */}
      {subTab === 'manifest' && (
        <div className="p-6 rounded-2xl border bg-white border-slate-200 shadow-sm space-y-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Target APK Manifest &amp; Signature Auditor</h3>
            <p className="text-xs text-slate-500">
              Package: <code className="text-blue-600 font-mono">{selectedProfile.setupPackage}</code>
            </p>
          </div>

          {!manifestData ? (
            <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
              Click &ldquo;Probe Live Hardware&rdquo; to inspect package versionCode, minSdk, targetSdk, and codePath on device.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-mono">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block">Target / Min SDK</span>
                <span className="text-base font-bold text-emerald-700">
                  API {manifestData.targetSdk} / min {manifestData.minSdk}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block">Version</span>
                <span className="text-base font-bold text-slate-900">
                  {manifestData.versionName} ({manifestData.versionCode})
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block">Install Path</span>
                <span className="text-xs font-bold text-blue-700 break-all">{manifestData.codePath}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
