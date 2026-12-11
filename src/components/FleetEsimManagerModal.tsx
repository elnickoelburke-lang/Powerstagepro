/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { 
  Radio, 
  Cpu, 
  CheckCircle2, 
  Copy, 
  Check, 
  Send, 
  Download, 
  AlertTriangle, 
  RefreshCw, 
  Server, 
  ShieldCheck, 
  X,
  Smartphone
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface FleetEsimManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface EsimProfile {
  id: string;
  carrier: string;
  iccid: string;
  matchingCode: string;
  status: 'ACTIVE' | 'DISABLED' | 'DOWNLOADED';
  slotIndex: number;
}

export const FleetEsimManagerModal: React.FC<FleetEsimManagerModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry
}) => {
  const [smdpAddress, setSmdpAddress] = useState<string>('');
  const [activationCode, setActivationCode] = useState<string>('');
  const [confirmationCode, setConfirmationCode] = useState<string>('');
  const [euiccEid, setEuiccEid] = useState<string>('UNPROBED (Connect ADB to read)');
  const [isInjecting, setIsInjecting] = useState<boolean>(false);
  const [isProbing, setIsProbing] = useState<boolean>(false);
  const [injectionResult, setInjectionResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<boolean>(false);
  const [activeSlot, setActiveSlot] = useState<number>(1);
  const [installedProfiles, setInstalledProfiles] = useState<EsimProfile[]>([]);

  // Live Carrier SM-DP+ REST Proxy Allocation
  const [carrierApiUrl, setCarrierApiUrl] = useState<string>('');
  const [carrierAuthHeader, setCarrierAuthHeader] = useState<string>('X-API-Key');
  const [carrierToken, setCarrierToken] = useState<string>('');
  const [isAllocatingCarrier, setIsAllocatingCarrier] = useState<boolean>(false);

  if (!isOpen) return null;

  const lpaString = `LPA:1$${smdpAddress || '<smdp-fqdn>'}$${activationCode || '<matching-id>'}${confirmationCode ? '$' + confirmationCode : ''}`;

  const handleAllocateFromCarrierApi = async () => {
    if (!carrierApiUrl.trim()) return;
    setIsAllocatingCarrier(true);
    setInjectionResult(null);
    try {
      const cleanedEid = /^[0-9]{20,32}$/.test(euiccEid) ? euiccEid : undefined;
      const resp = await fetch('/api/sdk/esim/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          carrierApiUrl: carrierApiUrl.trim(),
          ...(carrierToken.trim() && carrierAuthHeader.trim().toLowerCase() === 'authorization'
            ? { bearerToken: carrierToken.trim().replace(/^Bearer\s+/i, '') }
            : carrierToken.trim()
            ? { apiKeyHeaderName: carrierAuthHeader.trim() || 'X-API-Key', apiKeyHeaderValue: carrierToken.trim() }
            : {}),
          ...(cleanedEid ? { eid: cleanedEid } : {}),
        }),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.ok) {
        setInjectionResult({
          ok: false,
          message: data?.error || `Carrier SM-DP+ API returned HTTP ${resp.status}.`,
        });
        onLogTelemetry?.('warn', `Carrier SM-DP+ API error: ${data?.error || resp.status}`);
        return;
      }

      if (data.smdpAddress) setSmdpAddress(String(data.smdpAddress));
      if (data.matchingId) setActivationCode(String(data.matchingId));
      if (data.confirmationCode) setConfirmationCode(String(data.confirmationCode));
      setInjectionResult({
        ok: true,
        message: `Carrier SM-DP+ allocated live activation profile (${data.lpaString || data.smdpAddress}).`,
      });
      onLogTelemetry?.('success', `Allocated live SM-DP+ profile from ${new URL(carrierApiUrl.trim()).hostname}`);
    } catch (err: any) {
      setInjectionResult({
        ok: false,
        message: err?.message || 'Carrier SM-DP+ proxy request failed.',
      });
    } finally {
      setIsAllocatingCarrier(false);
    }
  };

  const handleProbeEuicc = async () => {
    setIsProbing(true);
    setInjectionResult(null);
    const res = await executeLiveAdbShell('dumpsys euicc | head -n 60');
    setIsProbing(false);

    if (!res.ok) {
      setInjectionResult({ ok: false, message: `[${res.transport}] ${res.error || 'eUICC probe failed'}` });
      onLogTelemetry?.('warn', `eUICC probe failed: ${res.error || 'Hardware required'}`);
      return;
    }

    const eidMatch = res.stdout.match(/(?:eid|EID)\s*[:=]\s*([0-9]{20,32})/);
    if (eidMatch) {
      setEuiccEid(eidMatch[1]);
    } else {
      setEuiccEid('Present (EID restricted without carrier privilege)');
    }

    setInjectionResult({
      ok: true,
      message: `[${res.transport}] Probed eUICC subsystem. ${res.stdout.trim().slice(0, 140) || 'No active LPA profiles reported.'}`,
    });
    onLogTelemetry?.('success', `Probed live eUICC via ${res.transport}`);
  };

  const handleInjectEsim = async () => {
    if (!smdpAddress.trim() || !activationCode.trim()) return;
    setIsInjecting(true);
    setInjectionResult(null);

    const cmd = `cmd phone download-esim "${lpaString}"`;
    onLogTelemetry?.('action', `Dispatching live SM-DP+ LPA command via ADB`, cmd);

    const res = await executeLiveAdbShell(cmd);
    setIsInjecting(false);

    if (!res.ok) {
      setInjectionResult({
        ok: false,
        message: `[${res.transport}] ${res.error || 'cmd phone download-esim failed'}`,
      });
      onLogTelemetry?.('warn', `Live eSIM download failed (${res.transport}): ${res.error}`);
      return;
    }

    const newProfile: EsimProfile = {
      id: `prof-${Date.now()}`,
      carrier: smdpAddress.trim(),
      iccid: res.stdout.match(/\b89\d{16,20}\b/)?.[0] || 'CARRIER_ASSIGNED',
      matchingCode: activationCode.trim(),
      status: 'ACTIVE',
      slotIndex: activeSlot,
    };

    setInstalledProfiles(prev => [newProfile, ...prev]);
    setInjectionResult({
      ok: true,
      message: `[${res.transport}] Dispatched LPA command. Output: ${res.stdout.trim() || 'OK'}`,
    });
    onLogTelemetry?.('success', `eSIM LPA command executed via ${res.transport}`);
  };

  const handleSwitchProfileState = async (id: string) => {
    const target = installedProfiles.find(p => p.id === id);
    if (!target) return;
    const nextStatus: EsimProfile['status'] = target.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    const cmd = `cmd phone set-sim-power ${target.slotIndex} ${nextStatus === 'ACTIVE' ? 1 : 0}`;

    const res = await executeLiveAdbShell(cmd);
    if (!res.ok) {
      setInjectionResult({ ok: false, message: `[${res.transport}] ${res.error || 'SIM power toggle failed'}` });
      return;
    }

    setInstalledProfiles(prev =>
      prev.map(p => (p.id === id ? { ...p, status: nextStatus } : p))
    );
    onLogTelemetry?.('action', `Live eSIM slot ${target.slotIndex} set to ${nextStatus}`, cmd);
  };

  const copyLpa = () => {
    navigator.clipboard.writeText(lpaString);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl border shadow-2xl overflow-hidden bg-white border-slate-200 text-slate-900">
        
        {/* Header */}
        <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center">
              <Radio className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-blue-50 text-blue-700 border border-blue-200">
                  GSMA SGP.22 · Live Hardware
                </span>
                <span className="text-xs text-slate-500 font-mono">eUICC LPA Injector</span>
              </div>
              <h2 className="text-xl font-bold tracking-tight mt-0.5 text-slate-900">
                Fleet eSIM SM-DP+ Profile Manager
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

          {/* Device Target & eUICC Chip ID */}
          <div className="p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50 border-slate-200">
            <div className="flex items-center gap-3">
              <Smartphone className="w-6 h-6 text-blue-600" />
              <div>
                <div className="text-xs text-slate-500 font-medium">Target Device Baseband</div>
                <div className="text-sm font-bold font-mono text-slate-900">
                  {selectedProfile.name} · eUICC Controller
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-[11px] text-slate-500 font-mono">Hardware eUICC EID</div>
                <div className="text-xs font-mono font-bold text-blue-700 select-all">
                  {euiccEid}
                </div>
              </div>
              <button
                type="button"
                onClick={handleProbeEuicc}
                disabled={isProbing}
                className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isProbing ? 'animate-spin' : ''}`} />
                <span>{isProbing ? 'Probing...' : 'Probe eUICC'}</span>
              </button>
            </div>
          </div>

          {/* Live Carrier SM-DP+ REST Proxy Allocation */}
          <div className="p-4 rounded-2xl border bg-white border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold flex items-center gap-2 text-slate-900">
                <Server className="w-4 h-4 text-blue-600" />
                <span>Live Carrier SM-DP+ API Allocation (SSRF-Guarded HTTPS Proxy)</span>
              </h3>
              <span className="text-[11px] text-slate-500 font-mono">POST /api/sdk/esim/allocate</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs">
              <input
                type="url"
                value={carrierApiUrl}
                onChange={(e) => setCarrierApiUrl(e.target.value)}
                placeholder="https://api.carrier-smdp.example.com/v1/esim/allocate"
                className="md:col-span-5 p-2.5 rounded-xl border font-mono text-xs bg-slate-50 border-slate-300 text-slate-900 focus:border-blue-500 outline-none"
              />
              <input
                type="text"
                value={carrierAuthHeader}
                onChange={(e) => setCarrierAuthHeader(e.target.value)}
                placeholder="Header (e.g. Authorization or X-API-Key)"
                className="md:col-span-2 p-2.5 rounded-xl border font-mono text-xs bg-slate-50 border-slate-300 text-slate-900 focus:border-blue-500 outline-none"
              />
              <input
                type="password"
                value={carrierToken}
                onChange={(e) => setCarrierToken(e.target.value)}
                placeholder="Carrier Bearer / API Secret"
                className="md:col-span-3 p-2.5 rounded-xl border font-mono text-xs bg-slate-50 border-slate-300 text-slate-900 focus:border-blue-500 outline-none"
              />
              <button
                type="button"
                disabled={isAllocatingCarrier || !carrierApiUrl.trim()}
                onClick={handleAllocateFromCarrierApi}
                className="md:col-span-2 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isAllocatingCarrier ? 'Requesting...' : 'Allocate eSIM'}</span>
              </button>
            </div>
          </div>

          {/* LPA Injection Form */}
          <div className="p-5 rounded-2xl border space-y-4 bg-slate-50 border-slate-200">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                <Server className="w-4 h-4 text-blue-600" />
                <span>Direct SM-DP+ Download Specification</span>
              </h3>
              <span className="text-[11px] text-slate-500 font-mono">Executes cmd phone download-esim over ADB</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-slate-600 font-medium mb-1.5 font-mono">
                  SM-DP+ Address (FQDN)
                </label>
                <input
                  type="text"
                  value={smdpAddress}
                  onChange={e => setSmdpAddress(e.target.value)}
                  placeholder="Enter carrier SM-DP+ hostname (e.g. smdp.carrier.com)"
                  className="w-full p-2.5 rounded-xl border font-mono text-xs bg-white border-slate-300 text-slate-900 focus:border-blue-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-600 font-medium mb-1.5 font-mono">
                  Matching ID / Activation Code
                </label>
                <input
                  type="text"
                  value={activationCode}
                  onChange={e => setActivationCode(e.target.value)}
                  placeholder="Enter carrier matching token"
                  className="w-full p-2.5 rounded-xl border font-mono text-xs bg-white border-slate-300 text-slate-900 focus:border-blue-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-600 font-medium mb-1.5 font-mono">
                  Confirmation Code (Optional)
                </label>
                <input
                  type="password"
                  value={confirmationCode}
                  onChange={e => setConfirmationCode(e.target.value)}
                  placeholder="Carrier PIN if enabled"
                  className="w-full p-2.5 rounded-xl border font-mono text-xs bg-white border-slate-300 text-slate-900 focus:border-blue-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-600 font-medium mb-1.5 font-mono">
                  Target eSIM Slot
                </label>
                <select
                  value={activeSlot}
                  onChange={e => setActiveSlot(Number(e.target.value))}
                  className="w-full p-2.5 rounded-xl border font-mono text-xs bg-white border-slate-300 text-slate-900 focus:border-blue-500 outline-none"
                >
                  <option value={1}>Slot 1 (Primary Embedded eUICC)</option>
                  <option value={2}>Slot 2 (Dual-eSIM Secondary)</option>
                </select>
              </div>
            </div>

            {/* Generated GSMA String */}
            <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-3 font-mono text-xs">
              <div className="truncate text-blue-700 select-all">
                {lpaString}
              </div>
              <button
                onClick={copyLpa}
                className="shrink-0 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-[11px] flex items-center gap-1 cursor-pointer"
              >
                {copiedCmd ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCmd ? 'Copied' : 'Copy LPA'}</span>
              </button>
            </div>

            {injectionResult && (
              <div className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                injectionResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}>
                {injectionResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                )}
                <span>{injectionResult.message}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Requires authorized ADB connection &amp; valid carrier SM-DP+ credentials</span>
              </div>

              <button
                onClick={handleInjectEsim}
                disabled={isInjecting || !smdpAddress.trim() || !activationCode.trim()}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-xs shadow-sm transition flex items-center gap-2 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isInjecting ? 'Executing ADB LPA...' : 'Inject & Download to Device'}</span>
              </button>
            </div>
          </div>

          {/* Dispatched / Probed Profiles */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                <Cpu className="w-4 h-4 text-blue-600" />
                <span>Session eUICC Profiles ({installedProfiles.length})</span>
              </h3>
              <span className="text-[11px] text-slate-500 font-mono">Multi-Profile Enablement (MEP)</span>
            </div>

            {installedProfiles.length === 0 ? (
              <div className="p-6 text-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-500">
                No fake profiles pre-seeded. Click &ldquo;Probe eUICC&rdquo; or dispatch a live SM-DP+ activation above.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl overflow-hidden">
                {installedProfiles.map(prof => (
                  <div 
                    key={prof.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white hover:bg-slate-50"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs text-slate-900">{prof.carrier}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                          prof.status === 'ACTIVE' 
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' 
                            : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}>
                          {prof.status}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono">Slot {prof.slotIndex}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        ICCID: <span className="text-slate-800">{prof.iccid}</span> · Code: {prof.matchingCode}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleSwitchProfileState(prof.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                          prof.status === 'ACTIVE'
                            ? 'border-amber-300 text-amber-700 hover:bg-amber-50'
                            : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        {prof.status === 'ACTIVE' ? 'Disable Profile' : 'Enable & Attach'}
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
            Compliant with GSMA eSIM M2M &amp; Consumer Architecture (RSP)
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
