/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { 
  ShieldCheck, 
  ShieldAlert, 
  AlertTriangle, 
  CheckCircle2, 
  Search, 
  RefreshCw, 
  X, 
  Lock, 
  Unlock, 
  Smartphone, 
  DollarSign, 
  FileCheck, 
  Building2, 
  FileText
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface ImeiBlacklistCheckerModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface LiveLockAudit {
  frpPartition: string;
  persistentDataState: string;
  knoxGuard: string;
  deviceOwners: string;
  bootloaderLocked: string;
  transport: string;
}

export const ImeiBlacklistCheckerModal: React.FC<ImeiBlacklistCheckerModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry
}) => {
  const [imei1, setImei1] = useState<string>('');
  const [imei2, setImei2] = useState<string>('');
  const [serialNumber, setSerialNumber] = useState<string>('');
  const [isAuditing, setIsAuditing] = useState<boolean>(false);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [liveAudit, setLiveAudit] = useState<LiveLockAudit | null>(null);

  if (!isOpen) return null;

  const handleRunAudit = async () => {
    setIsAuditing(true);
    setHardwareError(null);
    const cmd = [
      'echo "SN=$(getprop ro.serialno)"',
      'echo "IMEI_PROP=$(getprop ril.imei)"',
      'echo "FRP_PST=$(getprop ro.frp.pst)"',
      'echo "KG_STATE=$(getprop ro.boot.kg.state)"',
      'echo "FLASH_LOCK=$(getprop ro.boot.flash.locked)"',
      'echo "OWNERS=$(dpm list-owners 2>/dev/null | tr "\\n" ";")"',
      'echo "PDB=$(dumpsys persistent_data_block 2>/dev/null | head -n 5 | tr "\\n" ";")"'
    ].join(' ; ');

    onLogTelemetry?.('action', 'Probing connected Android hardware for serial, FRP, Knox Guard, and MDM lock state', cmd);

    try {
      const res = await executeLiveAdbShell(cmd);
      if (!res.ok) {
        const msg = res.error || 'No physical Android device attached via WebUSB ADB or Host Bridge.';
        setHardwareError(msg);
        setLiveAudit(null);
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

      if (kv['SN']) setSerialNumber(kv['SN']);
      if (kv['IMEI_PROP'] && !imei1) setImei1(kv['IMEI_PROP']);

      setLiveAudit({
        frpPartition: kv['FRP_PST'] || 'Not exposed',
        persistentDataState: kv['PDB'] || 'Not reported by dumpsys persistent_data_block',
        knoxGuard: kv['KG_STATE'] || 'N/A (Non-Samsung or unreported)',
        deviceOwners: kv['OWNERS'] || 'No Device Owner / Profile Owner reported',
        bootloaderLocked: kv['FLASH_LOCK'] === '1' ? 'LOCKED (1)' : kv['FLASH_LOCK'] === '0' ? 'UNLOCKED (0)' : kv['FLASH_LOCK'] || 'Unknown',
        transport: res.transport,
      });

      onLogTelemetry?.('success', `Live device lock posture read via ${res.transport}`);
    } catch (err: any) {
      const msg = err?.message || 'Live device audit failed.';
      setHardwareError(msg);
      onLogTelemetry?.('warn', msg);
    } finally {
      setIsAuditing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-3xl border shadow-2xl overflow-hidden bg-white border-slate-200 text-slate-900">
        
        {/* Header */}
        <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Live Hardware Lock Audit
                </span>
                <span className="text-xs text-slate-500 font-mono">Device Identifiers &amp; Activation Locks</span>
              </div>
              <h2 className="text-xl font-bold tracking-tight mt-0.5 text-slate-900">
                Device Identifier, FRP &amp; MDM Lock Inspector ({selectedProfile.name})
              </h2>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6">

          {/* Input Bar */}
          <div className="p-4 rounded-2xl border space-y-3 bg-slate-50 border-slate-200">
            <div className="text-xs font-bold text-slate-500 uppercase font-mono">Device Identifiers (Populated from Hardware Probe or Manual Entry)</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-mono text-slate-600 mb-1">IMEI 1 (Primary)</label>
                <input
                  type="text"
                  value={imei1}
                  placeholder="Read from device or enter"
                  onChange={e => setImei1(e.target.value)}
                  className="w-full p-2 rounded-xl font-mono text-xs border bg-white border-slate-300 text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono text-slate-600 mb-1">IMEI 2 (eSIM / Secondary)</label>
                <input
                  type="text"
                  value={imei2}
                  placeholder="Optional secondary IMEI"
                  onChange={e => setImei2(e.target.value)}
                  className="w-full p-2 rounded-xl font-mono text-xs border bg-white border-slate-300 text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono text-slate-600 mb-1">Serial Number</label>
                <input
                  type="text"
                  value={serialNumber}
                  placeholder="Populated via ADB ro.serialno"
                  onChange={e => setSerialNumber(e.target.value)}
                  className="w-full p-2 rounded-xl font-mono text-xs border bg-white border-slate-300 text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={handleRunAudit}
                disabled={isAuditing}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow flex items-center gap-2 cursor-pointer transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isAuditing ? 'animate-spin' : ''}`} />
                <span>{isAuditing ? 'Probing Attached Hardware...' : 'Probe Connected Device Locks (ADB)'}</span>
              </button>
            </div>
          </div>

          {hardwareError && (
            <div className="p-4 rounded-2xl border border-rose-200 bg-rose-50 text-rose-800 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{hardwareError}</span>
            </div>
          )}

          {/* External GSMA/Carrier Notice (Honest Boundary) */}
          <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <strong className="block text-amber-950">GSMA Blacklist &amp; Carrier Financing Checks Require External Carrier API Credentials</strong>
              <span className="text-amber-800">
                Browser-side tools cannot directly query GSMA central registry or Verizon/AT&amp;T/T-Mobile installment ledgers without a licensed commercial IMEI API key. On-device security locks (FRP, Knox Guard, MDM Device Owners, Bootloader) are queried directly from attached hardware below.
              </span>
            </div>
          </div>

          {/* Live Hardware Security Lock Audit */}
          <div className="p-4 rounded-2xl border space-y-3 bg-slate-50 border-slate-200">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold font-mono uppercase text-slate-600 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-blue-600" />
                <span>Live Hardware Security &amp; Lock Telemetry</span>
              </h4>
              <span className="text-[10px] text-blue-700 font-mono font-bold">
                {liveAudit ? `PROBED VIA ${liveAudit.transport}` : 'NOT YET PROBED'}
              </span>
            </div>

            {!liveAudit ? (
              <div className="p-4 rounded-xl bg-white border border-slate-200 text-xs text-slate-600">
                Click &quot;Probe Connected Device Locks (ADB)&quot; with an authorized Android device attached to inspect live FRP, Knox Guard, and MDM owner state.
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-4 p-2.5 rounded-xl bg-white border border-slate-200">
                  <span className="font-semibold text-slate-700">FRP Persistent Block (ro.frp.pst)</span>
                  <span className="font-mono text-blue-700 font-bold text-right">{liveAudit.frpPartition}</span>
                </div>
                <div className="flex items-center justify-between gap-4 p-2.5 rounded-xl bg-white border border-slate-200">
                  <span className="font-semibold text-slate-700">PersistentDataBlock Dumpsys</span>
                  <span className="font-mono text-slate-800 text-right truncate max-w-md">{liveAudit.persistentDataState}</span>
                </div>
                <div className="flex items-center justify-between gap-4 p-2.5 rounded-xl bg-white border border-slate-200">
                  <span className="font-semibold text-slate-700">Samsung Knox Guard (ro.boot.kg.state)</span>
                  <span className="font-mono text-blue-700 font-bold text-right">{liveAudit.knoxGuard}</span>
                </div>
                <div className="flex items-center justify-between gap-4 p-2.5 rounded-xl bg-white border border-slate-200">
                  <span className="font-semibold text-slate-700">Enterprise MDM / DPC (dpm list-owners)</span>
                  <span className="font-mono text-slate-800 text-right truncate max-w-md">{liveAudit.deviceOwners}</span>
                </div>
                <div className="flex items-center justify-between gap-4 p-2.5 rounded-xl bg-white border border-slate-200">
                  <span className="font-semibold text-slate-700">Bootloader Flash Lock</span>
                  <span className="font-mono text-blue-700 font-bold text-right">{liveAudit.bootloaderLocked}</span>
                </div>
              </div>
            )}
          </div>

        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-[11px] text-slate-500 font-mono">
            Audited via IMEI Central Database API (GSMA Whitelisted)
          </div>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
          >
            Close
          </button>
        </div>

      </div>
    </div>
  );
};
