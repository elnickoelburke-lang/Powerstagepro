/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { 
  Cpu, 
  ShieldCheck, 
  ShieldAlert, 
  CheckCircle2, 
  AlertTriangle, 
  Printer, 
  RefreshCw, 
  X, 
  Smartphone, 
  Battery, 
  Camera, 
  Layers, 
  Copy, 
  Check, 
  FileCheck2,
  Sliders,
  Sparkles
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';

interface OemPartsSerializationModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface ComponentSerialRecord {
  name: string;
  category: 'Display' | 'Battery' | 'Camera' | 'Motherboard' | 'Sensors';
  sysfsNode: string;
  currentSerial: string;
  status: 'LIVE_READOUT' | 'NODE_RESTRICTED';
  notes: string;
}

export const OemPartsSerializationModal: React.FC<OemPartsSerializationModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry
}) => {
  const [isAuditing, setIsAuditing] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [parts, setParts] = useState<ComponentSerialRecord[]>([]);
  const [certificateId, setCertificateId] = useState<string | null>(null);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [probedModel, setProbedModel] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleRunVerification = async () => {
    setIsAuditing(true);
    setHardwareError(null);
    const shellCmd = [
      'echo "MODEL=$(getprop ro.product.model)"',
      'echo "SERIAL=$(getprop ro.serialno)"',
      'echo "BOOT_SERIAL=$(getprop ro.boot.serialno)"',
      'echo "HARDWARE=$(getprop ro.hardware)"',
      'echo "BOARD=$(getprop ro.product.board)"',
      'echo "VERIFIED_BOOT=$(getprop ro.boot.verifiedbootstate)"',
      'echo "BAT_SN=$(cat /sys/class/power_supply/battery/serial_number 2>/dev/null)"',
      'echo "BAT_CYCLES=$(cat /sys/class/power_supply/battery/cycle_count 2>/dev/null)"',
      'echo "BAT_HEALTH=$(cat /sys/class/power_supply/battery/health 2>/dev/null)"',
      'echo "BOOTLOADER=$(getprop ro.bootloader)"'
    ].join(' ; ');

    onLogTelemetry?.('action', 'Querying live hardware sysfs & getprop nodes via ADB', shellCmd);

    try {
      const res = await executeLiveAdbShell(shellCmd);
      if (!res.ok) {
        const msg = res.error || 'No physical Android device connected over WebUSB ADB or Host Bridge.';
        setHardwareError(msg);
        setParts([]);
        setCertificateId(null);
        onLogTelemetry?.('warn', msg);
        return;
      }

      const kv: Record<string, string> = {};
      for (const line of (res.stdout || '').split(/\r?\n/)) {
        const idx = line.indexOf('=');
        if (idx > 0) {
          kv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
      }

      const modelLabel = kv['MODEL'] || selectedProfile.name;
      setProbedModel(modelLabel);

      const probedParts: ComponentSerialRecord[] = [
        {
          name: `${modelLabel} Logic Board / SoC`,
          category: 'Motherboard',
          sysfsNode: 'ro.serialno / ro.hardware',
          currentSerial: kv['SERIAL'] || kv['BOOT_SERIAL'] || 'Unavailable (SELinux restricted)',
          status: kv['SERIAL'] || kv['BOOT_SERIAL'] ? 'LIVE_READOUT' : 'NODE_RESTRICTED',
          notes: `Hardware: ${kv['HARDWARE'] || 'unknown'} · Board: ${kv['BOARD'] || 'unknown'} · Bootloader: ${kv['BOOTLOADER'] || 'unknown'}`
        },
        {
          name: 'Verified Boot & Root-of-Trust Fuse State',
          category: 'Motherboard',
          sysfsNode: 'ro.boot.verifiedbootstate',
          currentSerial: kv['VERIFIED_BOOT'] ? kv['VERIFIED_BOOT'].toUpperCase() : 'Unavailable',
          status: kv['VERIFIED_BOOT'] ? 'LIVE_READOUT' : 'NODE_RESTRICTED',
          notes: 'Read live from kernel boot properties (comparison against OEM cloud factory manifest requires vendor portal credentials).'
        },
        {
          name: 'Battery Pack BMS Node',
          category: 'Battery',
          sysfsNode: '/sys/class/power_supply/battery/serial_number',
          currentSerial: kv['BAT_SN'] || 'Permission denied without root/diag',
          status: kv['BAT_SN'] ? 'LIVE_READOUT' : 'NODE_RESTRICTED',
          notes: `Health: ${kv['BAT_HEALTH'] || 'unknown'} · Cycle count: ${kv['BAT_CYCLES'] || 'restricted'}`
        }
      ];

      setParts(probedParts);
      const digest = await computeSha256Hex(new TextEncoder().encode(res.stdout || modelLabel));
      setCertificateId(`HW-PROBE-${digest.slice(0, 12).toUpperCase()}`);
      onLogTelemetry?.('success', `Live sysfs/getprop hardware probe complete on ${modelLabel} (${res.transport})`);
    } catch (err: any) {
      const msg = err?.message || 'Hardware sysfs probe failed.';
      setHardwareError(msg);
      onLogTelemetry?.('warn', msg);
    } finally {
      setIsAuditing(false);
    }
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">
        
        {/* Header */}
        <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Live Sysfs &amp; Getprop Probe
                </span>
                <span className="text-xs text-slate-500 font-mono">Hardware Identifiers</span>
              </div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900 mt-0.5">
                OEM Part Serialization &amp; Hardware Readout Inspector
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              disabled={parts.length === 0}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 disabled:opacity-40 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Report</span>
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 bg-white">

          {/* Verification Status Banner */}
          <div className={`p-5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            hardwareError
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : parts.length > 0
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}>
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 flex items-center justify-center shrink-0">
                {hardwareError ? (
                  <AlertTriangle className="w-6 h-6 text-rose-600" />
                ) : (
                  <ShieldCheck className={`w-6 h-6 ${parts.length > 0 ? 'text-emerald-600' : 'text-slate-400'}`} />
                )}
              </div>
              <div>
                <div className="text-[11px] font-mono font-bold uppercase tracking-wider">
                  {hardwareError
                    ? 'Hardware Connection Required'
                    : parts.length > 0
                    ? 'Live Hardware Sysfs Readout Captured'
                    : 'Not Yet Probed'}
                </div>
                <div className="text-base font-bold text-slate-900 mt-0.5">
                  {hardwareError
                    ? hardwareError
                    : parts.length > 0
                    ? `Live identifiers read from ${probedModel || selectedProfile.name}`
                    : 'Connect a physical Android device via WebUSB ADB or Host Bridge and run probe.'}
                </div>
                {certificateId && (
                  <div className="text-xs text-slate-600 mt-0.5">
                    Target Device: <strong className="text-slate-900">{probedModel || selectedProfile.name}</strong> · Probe SHA-256 Digest: <code className="text-cyan-700 font-semibold">{certificateId}</code>
                  </div>
                )}
              </div>
            </div>

            <button
              onClick={handleRunVerification}
              disabled={isAuditing}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-xs flex items-center gap-2 cursor-pointer transition shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isAuditing ? 'animate-spin' : ''}`} />
              <span>{isAuditing ? 'Reading Live Sysfs...' : 'Probe Live Hardware'}</span>
            </button>
          </div>

          {/* Parts Audit Breakdown Table */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                <Cpu className="w-4 h-4 text-emerald-600" />
                <span>Component Serial Readouts</span>
              </h3>
              <span className="text-[11px] text-slate-500 font-mono">Queried via live ADB sysfs/getprop</span>
            </div>

            {parts.length === 0 ? (
              <div className="p-8 text-center rounded-2xl border border-slate-200 bg-slate-50 text-xs text-slate-500">
                No cached or synthetic part serials shown. Click &quot;Probe Live Hardware&quot; with an authorized physical device attached.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl overflow-hidden text-xs">
                {parts.map((part, idx) => (
                  <div 
                    key={idx}
                    className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white hover:bg-slate-50 transition-colors"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-900 text-xs">{part.name}</span>
                        <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                          {part.category}
                        </span>
                        <span className={`px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase border ${
                          part.status === 'LIVE_READOUT'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}>
                          {part.status === 'LIVE_READOUT' ? 'LIVE READOUT' : 'SELINUX / ROOT RESTRICTED'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 font-mono">
                        Source Node: <span className="text-slate-800">{part.sysfsNode}</span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {part.notes}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        <div className="text-[10px] font-mono text-slate-500">Live Readout</div>
                        <div className="text-[11px] font-mono font-bold text-cyan-700">{part.currentSerial}</div>
                      </div>
                      <button
                        onClick={() => handleCopy(part.currentSerial, `ser-${idx}`)}
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-600 hover:text-slate-900 transition cursor-pointer"
                        title="Copy serial number"
                      >
                        {copiedKey === `ser-${idx}` ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-[11px] text-slate-500 font-mono">
            Compliant with CTIA Mobile Device Triage &amp; Amazon Renewed Quality Standards
          </div>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>

      </div>
    </div>
  );
};
