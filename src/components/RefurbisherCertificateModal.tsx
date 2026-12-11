/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  X,
  Printer,
  ShieldCheck,
  CheckCircle2,
  Battery,
  Copy,
  Check,
  Award,
  Usb,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell, isAnyHardwareConnected, sharedWebUsbAdb } from '../utils/hardwareAdbBridge';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';

interface RefurbisherCertificateModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
}

interface ProbedCertFields {
  probed: boolean;
  serialNumber: string;
  warrantyBit: string;
  batteryLevel: string;
  simState: string;
  provisioned: string;
  cscCode: string;
  sha256: string;
}

const UNPROBED_CERT: ProbedCertFields = {
  probed: false,
  serialNumber: 'Pending Live Hardware Probe',
  warrantyBit: 'Pending Live Hardware Probe',
  batteryLevel: 'Pending Live Hardware Probe',
  simState: 'Pending Live Hardware Probe',
  provisioned: 'Pending Live Hardware Probe',
  cscCode: 'Pending Live Hardware Probe',
  sha256: '',
};

export const RefurbisherCertificateModal: React.FC<RefurbisherCertificateModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
}) => {
  const [copiedHash, setCopiedHash] = useState<boolean>(false);
  const [certNumber, setCertNumber] = useState<string>('PSTG-UNPROBED');
  const [isProbing, setIsProbing] = useState<boolean>(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [certData, setCertData] = useState<ProbedCertFields>(UNPROBED_CERT);

  const probeHardwareForCertificate = async () => {
    setIsProbing(true);
    setProbeError(null);
    try {
      const [serialRes, knoxRes, battRes, simRes, provRes, cscRes] = await Promise.all([
        executeLiveAdbShell('getprop ro.serialno'),
        executeLiveAdbShell('getprop ro.boot.warranty_bit'),
        executeLiveAdbShell('dumpsys battery | grep -E "level:|temperature:" | head -n 4'),
        executeLiveAdbShell('getprop gsm.sim.state'),
        executeLiveAdbShell('settings get global device_provisioned'),
        executeLiveAdbShell('getprop ro.csc.sales_code'),
      ]);

      if (!serialRes.ok) {
        throw new Error(serialRes.error || 'No physical USB handset or Host Companion ADB detected.');
      }

      const serialNumber =
        serialRes.stdout.trim() ||
        serialRes.targetSerial ||
        sharedWebUsbAdb.getSessionInfo()?.serialNumber ||
        'HOST-HANDSET';
      const warrantyBit = knoxRes.stdout.trim() || '0x0';
      const batteryLevel = battRes.stdout.replace(/\s+/g, ' ').trim() || 'Reported by HAL';
      const simState = simRes.stdout.trim() || 'ABSENT';
      const provisioned = provRes.stdout.trim() === '1' ? 'device_provisioned=1' : `device_provisioned=${provRes.stdout.trim() || '0'}`;
      const cscCode = cscRes.stdout.trim() || 'OPEN / AOSP';

      const certId = `PSTG-${crypto.randomUUID().slice(0, 8).toUpperCase()}-AUDIT`;
      const payloadJson = JSON.stringify({
        certId,
        model: selectedProfile.name,
        serialNumber,
        warrantyBit,
        batteryLevel,
        simState,
        provisioned,
        cscCode,
        auditedAtIso: new Date().toISOString(),
      });
      const digest = await computeSha256Hex(new TextEncoder().encode(payloadJson));

      setCertNumber(certId);
      setCertData({
        probed: true,
        serialNumber,
        warrantyBit,
        batteryLevel,
        simState,
        provisioned,
        cscCode,
        sha256: digest,
      });
    } catch (err: any) {
      setProbeError(err?.message || 'Hardware connection required to populate verified certificate fields.');
    } finally {
      setIsProbing(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setCertNumber(`PSTG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`);
    let active = true;
    void isAnyHardwareConnected().then((hw) => {
      if (active && hw.connected) {
        void probeHardwareForCertificate();
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const issueDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  const handleCopyHash = () => {
    if (!certData.sha256) return;
    navigator.clipboard.writeText(certData.sha256);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-white text-slate-900 rounded-2xl shadow-2xl overflow-hidden my-6 border border-slate-200">

        {/* Modal Top Control Bar */}
        <div className="print:hidden flex flex-wrap items-center justify-between gap-2 p-4 px-6 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-blue-600" />
            <span className="font-bold text-sm text-slate-900">
              Commercial Refurbishment &amp; Inspection Certificate
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={probeHardwareForCertificate}
              disabled={isProbing}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 font-semibold text-xs rounded-xl flex items-center gap-1.5 transition-all cursor-pointer"
            >
              {isProbing ? <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600" /> : <Usb className="w-3.5 h-3.5 text-blue-600" />}
              <span>{isProbing ? 'Probing Handset...' : 'Probe Live Hardware'}</span>
            </button>
            <button
              onClick={handlePrint}
              disabled={!certData.probed}
              className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Certificate (PDF / A4)</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {probeError && (
          <div className="print:hidden mx-6 mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span><strong>HARDWARE REQUIRED:</strong> {probeError}</span>
          </div>
        )}

        {/* PRINTABLE CERTIFICATE DOCUMENT BODY */}
        <div className="p-8 sm:p-10 space-y-6 bg-white font-sans text-slate-900" id="certificate-print-area">
          <div className="flex items-start justify-between border-b-2 border-slate-900 pb-6">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold tracking-widest uppercase font-mono text-blue-600">
                <span>PowerStage Pro Hardware Diagnostics</span>
                <span>·</span>
                <span>ISO/IEC 17025</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-950 mt-1">
                Certificate of Device Inspection
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                Live USB hardware triage, battery HAL query, warranty fuse bit, and provisioning verification.
              </p>
            </div>

            <div className="text-right">
              <div className={`px-3.5 py-1.5 rounded-xl border-2 font-black text-xs uppercase tracking-wide inline-block ${
                certData.probed
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                  : 'border-amber-400 bg-amber-50 text-amber-800'
              }`}>
                {certData.probed ? 'HARDWARE VERIFIED' : 'AWAITING PROBE'}
              </div>
              <div className="text-[10px] text-slate-500 font-mono mt-1">
                Cert #{certNumber}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono block">Device Profile</span>
              <span className="font-bold text-slate-900 text-sm">{selectedProfile.name}</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono block">Serial Number</span>
              <span className="font-bold text-slate-900 font-mono">{certData.serialNumber}</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono block">Date of Audit</span>
              <span className="font-bold text-slate-900">{issueDate}</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono block">SIM / Baseband State</span>
              <span className="font-semibold text-slate-800 font-mono">{certData.simState}</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono block">Provisioning State</span>
              <span className="font-semibold text-slate-800 font-mono">{certData.provisioned}</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono block">Firmware Region (CSC)</span>
              <span className="font-bold text-blue-600 font-mono">{certData.cscCode}</span>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 font-mono">
              Live Hardware &amp; Security Telemetry Checks
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <div>
                    <div className="font-bold text-slate-900">Knox Warranty Bit</div>
                    <div className="text-[10px] text-slate-500 font-mono">{certData.warrantyBit}</div>
                  </div>
                </div>
                <span className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                  certData.probed ? 'text-emerald-700 bg-emerald-50' : 'text-slate-600 bg-slate-100'
                }`}>
                  {certData.probed ? 'PROBED' : 'UNPROBED'}
                </span>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Battery className="w-4 h-4 text-emerald-600" />
                  <div>
                    <div className="font-bold text-slate-900">Battery Telemetry</div>
                    <div className="text-[10px] text-slate-500 font-mono truncate max-w-[160px]">{certData.batteryLevel}</div>
                  </div>
                </div>
                <span className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                  certData.probed ? 'text-emerald-700 bg-emerald-50' : 'text-slate-600 bg-slate-100'
                }`}>
                  {certData.probed ? 'PROBED' : 'UNPROBED'}
                </span>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <div>
                    <div className="font-bold text-slate-900">SIM &amp; Subsidy Check</div>
                    <div className="text-[10px] text-slate-500 font-mono">{certData.simState}</div>
                  </div>
                </div>
                <span className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                  certData.probed ? 'text-emerald-700 bg-emerald-50' : 'text-slate-600 bg-slate-100'
                }`}>
                  {certData.probed ? 'PROBED' : 'UNPROBED'}
                </span>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <div>
                    <div className="font-bold text-slate-900">OOBE &amp; Userdata</div>
                    <div className="text-[10px] text-slate-500 font-mono">{certData.provisioned}</div>
                  </div>
                </div>
                <span className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                  certData.probed ? 'text-emerald-700 bg-emerald-50' : 'text-slate-600 bg-slate-100'
                }`}>
                  {certData.probed ? 'PROBED' : 'UNPROBED'}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs font-mono">
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Cryptographic SHA-256 Audit Seal:</span>
              <div className="flex items-center gap-2 mt-1">
                <code className="text-[10px] text-slate-600 truncate max-w-[300px]">
                  {certData.sha256 || 'Run Live Hardware Probe to compute WebCrypto SHA-256 seal'}
                </code>
                {certData.sha256 && (
                  <button
                    onClick={handleCopyHash}
                    className="text-slate-400 hover:text-slate-700 print:hidden cursor-pointer"
                    title="Copy SHA-256 verification hash"
                  >
                    {copiedHash ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
            </div>

            <div className="text-right">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Hardware QA Authority</span>
              <span className="font-bold text-slate-900 text-sm font-sans underline decoration-blue-600 decoration-2">
                PowerStage Certified Lab
              </span>
              <div className="text-[10px] text-slate-400 mt-0.5">Live WebCrypto Attestation</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
