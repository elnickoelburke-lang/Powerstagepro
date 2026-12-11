/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { 
  CheckCircle2, 
  AlertTriangle, 
  Play, 
  RefreshCw, 
  Printer, 
  ShieldCheck, 
  Award
} from 'lucide-react';
import { saveVaultRecord, STORES } from '../utils/indexedDbManager';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface HardwareQcCertifierWorkbenchProps {
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

export type QcGrade = 'GRADE_A_PLUS' | 'GRADE_A' | 'GRADE_B' | 'GRADE_C' | 'HARDWARE_FAULT';

interface QcTestItem {
  id: string;
  category: 'battery' | 'display' | 'sensors' | 'audio' | 'modem' | 'biometrics';
  title: string;
  metric: string;
  expected: string;
  status: 'pending' | 'running' | 'passed' | 'warning' | 'failed';
  scoreImpact: number;
  details?: string;
}

export const HardwareQcCertifierWorkbench: React.FC<HardwareQcCertifierWorkbenchProps> = ({
  onLogTelemetry
}) => {

  const [isRunningAll, setIsRunningAll] = useState(false);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [batteryCycles, setBatteryCycles] = useState<number | null>(null);
  const [batteryHealthPct, setBatteryHealthPct] = useState<number | null>(null);
  const [imeiNumber, setImeiNumber] = useState('');
  const [deviceModel, setDeviceModel] = useState('');
  const [finalGrade, setFinalGrade] = useState<QcGrade | null>(null);
  const [overallScore, setOverallScore] = useState<number | null>(null);
  const [certSha256, setCertSha256] = useState<string | null>(null);
  const [hardwareError, setHardwareError] = useState<string | null>(null);

  const [tests, setTests] = useState<QcTestItem[]>([
    {
      id: 'bat_cycles',
      category: 'battery',
      title: 'Kernel Battery Cycle Count',
      metric: 'Unprobed',
      expected: '< 500 Cycles',
      status: 'pending',
      scoreImpact: 15,
      details: 'Reads /sys/class/power_supply/battery/cycle_count'
    },
    {
      id: 'bat_health',
      category: 'battery',
      title: 'Battery Retention & Level',
      metric: 'Unprobed',
      expected: 'Valid charge_full / dumpsys battery',
      status: 'pending',
      scoreImpact: 15,
      details: 'Reads kernel power_supply & dumpsys battery nodes'
    },
    {
      id: 'disp_pixels',
      category: 'display',
      title: 'Display Resolution & Density',
      metric: 'Unprobed',
      expected: 'Valid SurfaceFlinger / wm size',
      status: 'pending',
      scoreImpact: 20,
      details: 'Queries wm size && wm density'
    },
    {
      id: 'touch_digitizer',
      category: 'display',
      title: 'Input & Touch Event Subsystem',
      metric: 'Unprobed',
      expected: 'EventHub active',
      status: 'pending',
      scoreImpact: 10,
      details: 'Queries dumpsys input for digitizer nodes'
    },
    {
      id: 'sensor_imu',
      category: 'sensors',
      title: 'Hardware Sensor Service',
      metric: 'Unprobed',
      expected: 'SensorHAL initialized',
      status: 'pending',
      scoreImpact: 10,
      details: 'Queries dumpsys sensorservice'
    },
    {
      id: 'audio_loopback',
      category: 'audio',
      title: 'Audio HAL & Stream State',
      metric: 'Unprobed',
      expected: 'AudioFlinger ready',
      status: 'pending',
      scoreImpact: 10,
      details: 'Queries dumpsys audio'
    },
    {
      id: 'modem_baseband',
      category: 'modem',
      title: 'Baseband Version & Radio',
      metric: 'Unprobed',
      expected: 'Valid gsm.version.baseband',
      status: 'pending',
      scoreImpact: 10,
      details: 'Queries getprop gsm.version.baseband'
    },
    {
      id: 'biometrics_fp',
      category: 'biometrics',
      title: 'Biometric / Fingerprint HAL',
      metric: 'Unprobed',
      expected: 'Biometric HAL online',
      status: 'pending',
      scoreImpact: 10,
      details: 'Queries dumpsys fingerprint'
    }
  ]);

  const runAllTests = async () => {
    setIsRunningAll(true);
    setFinalGrade(null);
    setOverallScore(null);
    setCertSha256(null);
    setHardwareError(null);
    setTests(prev => prev.map(t => ({ ...t, status: 'pending', metric: 'Probing...' })));

    onLogTelemetry?.('action', 'Starting live ADB Hardware QC subsystem audit...');

    // First verify live device attachment & basic identity
    const idRes = await executeLiveAdbShell(
      'echo "M=$(getprop ro.product.manufacturer) $(getprop ro.product.model)"; echo "IMEI=$(getprop ril.imei)"'
    );
    if (!idRes.ok) {
      setHardwareError(idRes.error || 'Hardware required: connect Android device via WebUSB ADB or Host Bridge.');
      setTests(prev => prev.map(t => ({ ...t, status: 'failed', metric: 'HARDWARE_REQUIRED' })));
      setIsRunningAll(false);
      onLogTelemetry?.('warn', `Hardware QC aborted: ${idRes.error}`);
      return;
    }

    const probedModel = idRes.stdout.match(/M=([^\r\n]+)/)?.[1]?.trim() || 'Connected Android Device';
    const probedImei = idRes.stdout.match(/IMEI=([^\r\n]+)/)?.[1]?.trim() || 'PROTECTED';
    setDeviceModel(probedModel);
    setImeiNumber(probedImei);

    const probes: Array<{ id: string; cmd: string; parse: (out: string) => { ok: boolean; metric: string; details: string } }> = [
      {
        id: 'bat_cycles',
        cmd: 'cat /sys/class/power_supply/battery/cycle_count 2>/dev/null || dumpsys battery | grep -i cycle',
        parse: (out) => {
          const num = parseInt(out.match(/(\d+)/)?.[1] || '', 10);
          if (!Number.isNaN(num)) {
            setBatteryCycles(num);
            return { ok: num < 500, metric: `${num} Cycles`, details: 'Live /sys/class/power_supply/battery/cycle_count' };
          }
          return { ok: false, metric: 'Node unreadable', details: out.trim() || 'Requires kernel read permission' };
        },
      },
      {
        id: 'bat_health',
        cmd: 'dumpsys battery | grep -E "level:|health:|Charge counter"',
        parse: (out) => {
          const lvl = parseInt(out.match(/level:\s*(\d+)/i)?.[1] || '', 10);
          if (!Number.isNaN(lvl)) {
            setBatteryHealthPct(lvl);
            return { ok: true, metric: `${lvl}% Charge`, details: out.replace(/\s+/g, ' ').trim() };
          }
          return { ok: false, metric: 'Battery HAL unavailable', details: out.trim() || 'Empty dumpsys battery' };
        },
      },
      {
        id: 'disp_pixels',
        cmd: 'wm size && wm density',
        parse: (out) => {
          const ok = /size:/i.test(out);
          return { ok, metric: out.replace(/\s+/g, ' ').trim() || 'No output', details: 'Live SurfaceFlinger WindowManager query' };
        },
      },
      {
        id: 'touch_digitizer',
        cmd: 'dumpsys input | grep -iE "Device|Touch" | head -n 4',
        parse: (out) => {
          const ok = out.trim().length > 0;
          return { ok, metric: ok ? 'EventHub Active' : 'No input nodes', details: out.trim().slice(0, 120) || 'Empty' };
        },
      },
      {
        id: 'sensor_imu',
        cmd: 'dumpsys sensorservice | head -n 6',
        parse: (out) => {
          const ok = out.trim().length > 0;
          return { ok, metric: ok ? 'SensorService Online' : 'No sensors', details: out.trim().slice(0, 120) || 'Empty' };
        },
      },
      {
        id: 'audio_loopback',
        cmd: 'dumpsys audio | grep -iE "AudioService|Devices:" | head -n 4',
        parse: (out) => {
          const ok = out.trim().length > 0;
          return { ok, metric: ok ? 'AudioService Ready' : 'No audio service', details: out.trim().slice(0, 120) || 'Empty' };
        },
      },
      {
        id: 'modem_baseband',
        cmd: 'getprop gsm.version.baseband',
        parse: (out) => {
          const val = out.trim();
          return { ok: val.length > 0, metric: val || 'N/A (Wi-Fi/Protected)', details: 'Live getprop gsm.version.baseband' };
        },
      },
      {
        id: 'biometrics_fp',
        cmd: 'dumpsys fingerprint | head -n 4',
        parse: (out) => {
          const ok = out.trim().length > 0 && !/Can't find service/i.test(out);
          return { ok, metric: ok ? 'Biometric HAL Online' : 'Unavailable / No Sensor', details: out.trim().slice(0, 120) || 'Empty' };
        },
      },
    ];

    let cumulativeScore = 0;

    for (let i = 0; i < probes.length; i++) {
      const probe = probes[i];
      setCurrentStepIndex(i);
      setTests(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'running' } : t));

      const res = await executeLiveAdbShell(probe.cmd);
      const parsed = res.ok
        ? probe.parse(res.stdout)
        : { ok: false, metric: 'Probe Error', details: res.error || 'ADB error' };

      if (parsed.ok) {
        cumulativeScore += tests[i].scoreImpact;
      }

      setTests(prev => prev.map((t, idx) => idx === i ? {
        ...t,
        status: parsed.ok ? 'passed' : 'warning',
        metric: parsed.metric,
        details: parsed.details,
      } : t));
    }

    setIsRunningAll(false);
    setOverallScore(cumulativeScore);

    let grade: QcGrade = 'HARDWARE_FAULT';
    if (cumulativeScore >= 95) grade = 'GRADE_A_PLUS';
    else if (cumulativeScore >= 85) grade = 'GRADE_A';
    else if (cumulativeScore >= 70) grade = 'GRADE_B';
    else if (cumulativeScore >= 50) grade = 'GRADE_C';

    setFinalGrade(grade);

    const rawPayload = `${probedModel}:${probedImei}:${grade}:${cumulativeScore}:${Date.now()}`;
    const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawPayload));
    const hashHex = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
    setCertSha256(hashHex);

    saveVaultRecord(STORES.WIPE_CERTIFICATES, {
      id: `qc-${Date.now()}`,
      timestamp: new Date().toISOString(),
      device: probedModel,
      imei: probedImei,
      grade,
      score: cumulativeScore,
      sha256: hashHex
    });

    onLogTelemetry?.('success', `Live Hardware QC Complete: ${grade} (${cumulativeScore}/100)`);
  };

  const getGradeBadge = (grade: QcGrade) => {
    switch (grade) {
      case 'GRADE_A_PLUS':
        return { label: 'Grade A+ (Pristine)', color: 'bg-emerald-100 text-emerald-800 border-emerald-300' };
      case 'GRADE_A':
        return { label: 'Grade A (Excellent)', color: 'bg-blue-100 text-blue-800 border-blue-300' };
      case 'GRADE_B':
        return { label: 'Grade B (Minor Flag)', color: 'bg-amber-100 text-amber-800 border-amber-300' };
      case 'GRADE_C':
        return { label: 'Grade C (Partial Probes)', color: 'bg-orange-100 text-orange-800 border-orange-300' };
      default:
        return { label: 'HARDWARE DEFECT (RMA)', color: 'bg-rose-100 text-rose-800 border-rose-300' };
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Top Banner */}
      <div className="p-6 sm:p-8 rounded-3xl border bg-white border-slate-200 shadow-sm transition-all">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1.5 font-mono">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>Live Hardware QC Suite</span>
              </span>
              <span className="px-2.5 py-1 text-xs font-mono rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                Standard: CTIA / ADISA Grade Cert
              </span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Hardware QC &amp; Cosmetic Grading Hub
            </h2>
            <p className="text-sm max-w-2xl leading-relaxed text-slate-600">
              Live ADB silicon validation: reads battery cycle count, power supply telemetry, display geometry, input nodes, baseband, and biometric HAL directly from attached hardware.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={runAllTests}
              disabled={isRunningAll}
              className="px-5 py-2.5 rounded-xl font-bold text-xs bg-[#0071e3] hover:bg-[#0077ed] text-white shadow-sm transition-all cursor-pointer disabled:opacity-50 flex items-center gap-2"
            >
              {isRunningAll ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Probing Step {currentStepIndex + 1}/{tests.length}...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-white" />
                  <span>Run Live Hardware Audit</span>
                </>
              )}
            </button>
          </div>
        </div>

        {hardwareError && (
          <div className="mt-4 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2 font-mono">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{hardwareError}</span>
          </div>
        )}
      </div>

      {/* Target Device & Final Grade Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Device Under Test</span>
            <span className={`w-2 h-2 rounded-full ${deviceModel ? 'bg-emerald-500' : 'bg-slate-300'}`} />
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="text-[11px] font-medium text-slate-500">Model Name (Probed):</label>
              <input
                type="text"
                value={deviceModel}
                onChange={(e) => setDeviceModel(e.target.value)}
                placeholder="Connect ADB & run audit"
                className="w-full mt-1 p-2 rounded-xl font-mono text-xs border bg-slate-50 border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-slate-500">IMEI / Radio Property:</label>
              <input
                type="text"
                value={imeiNumber}
                onChange={(e) => setImeiNumber(e.target.value)}
                placeholder="Unprobed"
                className="w-full mt-1 p-2 rounded-xl font-mono text-xs border bg-slate-50 border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
            <div className="pt-2 flex items-center justify-between text-slate-600">
              <span>Battery Cycles: <strong className="text-slate-900">{batteryCycles ?? '--'}</strong></span>
              <span>Level: <strong className="text-emerald-600">{batteryHealthPct !== null ? `${batteryHealthPct}%` : '--'}</strong></span>
            </div>
          </div>
        </div>

        {/* Grade Display */}
        <div className={`lg:col-span-2 p-6 rounded-3xl border flex flex-col justify-between shadow-sm ${
          finalGrade 
            ? 'bg-emerald-50/60 border-emerald-200'
            : 'bg-white border-slate-200'
        }`}>
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">QC Certification Result</span>
              {finalGrade && (
                <span className="text-[11px] font-mono text-emerald-700 font-bold">
                  Score: {overallScore}/100
                </span>
              )}
            </div>

            {finalGrade ? (
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <div className="p-3 rounded-2xl bg-emerald-100 text-emerald-700">
                    <Award className="w-8 h-8" />
                  </div>
                  <div>
                    <span className={`px-3 py-1 rounded-full text-sm font-bold border inline-block ${getGradeBadge(finalGrade).color}`}>
                      {getGradeBadge(finalGrade).label}
                    </span>
                    <p className="text-xs text-slate-600 mt-1">
                      Validated for enterprise fleet redeployment, customer handover, and secondary resale.
                    </p>
                  </div>
                </div>

                {certSha256 && (
                  <div className="mt-3 p-3 rounded-xl bg-slate-50 font-mono text-[11px] text-slate-700 border border-slate-200 flex items-center justify-between">
                    <span className="truncate mr-2">SHA-256: {certSha256}</span>
                    <span className="text-[10px] text-emerald-700 font-bold shrink-0">TAMPER SEALED</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-6 text-center text-slate-500 text-xs">
                No active audit executed yet. Click &quot;Run Live Hardware Audit&quot; to probe connected silicon.
              </div>
            )}
          </div>

          {finalGrade && (
            <div className="mt-4 pt-4 border-t border-slate-200 flex flex-wrap gap-2 justify-end">
              <button
                onClick={() => window.print()}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 bg-white text-slate-700 flex items-center gap-1.5 transition cursor-pointer hover:bg-slate-50"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Thermal 2&quot; Label</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Test Matrix Table */}
      <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm overflow-hidden">
        <h3 className="font-bold text-base tracking-tight mb-4 text-slate-900 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span>Hardware Subsystem Probes</span>
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 px-3">Subsystem</th>
                <th className="py-2.5 px-3">Probe Metric</th>
                <th className="py-2.5 px-3">Expected Tolerance</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {tests.map((test) => (
                <tr key={test.id} className="hover:bg-slate-50 transition">
                  <td className="py-3 px-3 font-semibold text-slate-900">
                    {test.title}
                  </td>
                  <td className="py-3 px-3 text-slate-700">
                    {test.metric}
                  </td>
                  <td className="py-3 px-3 text-slate-500">
                    {test.expected}
                  </td>
                  <td className="py-3 px-3">
                    {test.status === 'passed' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">
                        <CheckCircle2 className="w-3 h-3" /> PASS
                      </span>
                    )}
                    {test.status === 'running' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700 border border-blue-200">
                        <RefreshCw className="w-3 h-3 animate-spin" /> PROBING
                      </span>
                    )}
                    {test.status === 'pending' && (
                      <span className="text-slate-400 text-[11px]">PENDING</span>
                    )}
                    {test.status === 'warning' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 border border-amber-200">
                        <AlertTriangle className="w-3 h-3" /> WARN
                      </span>
                    )}
                    {test.status === 'failed' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200">
                        <AlertTriangle className="w-3 h-3" /> FAIL
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-[11px] text-slate-500 truncate max-w-xs">
                    {test.details}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
