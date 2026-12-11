/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { 
  Printer, 
  X, 
  Copy, 
  Check, 
  QrCode, 
  Download, 
  Tag, 
  ShieldCheck, 
  Battery, 
  Smartphone, 
  Cpu, 
  SlidersHorizontal,
  Barcode,
  Layers,
  FileSpreadsheet,
  CheckCircle2,
  RefreshCw,
  ExternalLink
} from 'lucide-react';
import { OEMProfile } from '../types';

export interface AssetLabelDeviceData {
  serial?: string;
  imei1?: string;
  imei2?: string;
  assetId?: string;
  model?: string;
  csc?: string;
  batteryHealth?: number;
  batteryCycles?: number;
  grade?: string;
  knox?: string;
  simLock?: string;
}

interface AssetLabelGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: OEMProfile;
  batteryStats?: {
    healthPercent: number;
    cycleCount: number;
    grade: string;
  };
  currentCsc?: string;
  isDark?: boolean;
  batchDevices?: AssetLabelDeviceData[];
}

export const AssetLabelGeneratorModal: React.FC<AssetLabelGeneratorModalProps> = ({
  isOpen,
  onClose,
  profile,
  batteryStats = { healthPercent: 96.8, cycleCount: 142, grade: 'Grade A+ (Excellent)' },
  currentCsc = 'XAA',
  batchDevices
}) => {
  // Label Form State
  const [serialNumber, setSerialNumber] = useState<string>('R5CW80Q9ZLA');
  const [imei1, setImei1] = useState<string>('358941209841285');
  const [imei2, setImei2] = useState<string>('358941209841293');
  const [assetId, setAssetId] = useState<string>('AST-2026-9481');
  const [technicianName, setTechnicianName] = useState<string>('TECH-04');
  const [mdmTenant, setMdmTenant] = useState<string>('CORP-FLEET-GLOBAL');
  const [labelFormat, setLabelFormat] = useState<'thermal_2x1' | 'thermal_4x3' | 'thermal_4x6' | 'sheet_8up'>('thermal_2x1');
  const [barcodeStyle, setBarcodeStyle] = useState<'qr' | 'code128' | 'both'>('both');
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [knoxStatus, setKnoxStatus] = useState<'0x0 (Valid)' | '0x1 (Tripped)'>('0x0 (Valid)');
  const [lockStatus, setLockStatus] = useState<'FACTORY UNLOCKED' | 'NETWORK LOCKED'>('FACTORY UNLOCKED');

  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);

  // Generate QR Code data URL dynamically
  useEffect(() => {
    const qrPayload = `PWRSTAGE:${assetId}|SN:${serialNumber}|IMEI1:${imei1}|IMEI2:${imei2}|CSC:${currentCsc}|BAT:${batteryStats.healthPercent}%|KNX:${knoxStatus.slice(0, 3)}|LOCK:${lockStatus === 'FACTORY UNLOCKED' ? 'UNL' : 'LCK'}`;
    QRCode.toDataURL(qrPayload, {
      margin: 1,
      width: labelFormat === 'thermal_4x3' || labelFormat === 'thermal_4x6' ? 240 : 180,
      color: {
        dark: '#000000',
        light: '#ffffff'
      }
    }).then(url => setQrDataUrl(url)).catch(() => {});
  }, [assetId, serialNumber, imei1, imei2, currentCsc, batteryStats.healthPercent, knoxStatus, lockStatus, labelFormat]);

  if (!isOpen) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleCopyJson = () => {
    const payload = {
      assetId,
      serial: serialNumber,
      model: profile.name,
      manufacturer: profile.manufacturer,
      imei1,
      imei2,
      csc: currentCsc,
      battery: {
        healthPercent: batteryStats.healthPercent,
        cycles: batteryStats.cycleCount,
        grade: batteryStats.grade
      },
      knoxStatus,
      simSubsidyLock: lockStatus,
      mdmTenant,
      technician: technicianName,
      stagedAt: timestamp
    };
    navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Download Zebra ZPL-II script
  const handleDownloadZpl = () => {
    const zpl = `^XA
^PW450
^LL250
^PON
^FO20,20^BQN,2,4^FDQA,PWRSTAGE:${assetId}|SN:${serialNumber}|IMEI:${imei1}|CSC:${currentCsc}^FS
^FO160,20^A0N,24,24^FDPOWERSTAGE PRO · ${profile.name}^FS
^FO160,50^A0N,18,18^FDASSET: ${assetId}  TECH: ${technicianName}^FS
^FO160,75^A0N,18,18^FDS/N: ${serialNumber}^FS
^FO160,100^A0N,16,16^FDIMEI 1: ${imei1}^FS
^FO160,125^A0N,16,16^FDIMEI 2: ${imei2}^FS
^FO160,150^A0N,16,16^FDCSC: ${currentCsc} | ${lockStatus}^FS
^FO160,175^A0N,16,16^FDBAT: ${batteryStats.healthPercent}% (${batteryStats.cycleCount} cyc) | KNOX: ${knoxStatus.slice(0, 3)}^FS
^FO20,205^GB410,2,2^FS
^FO20,215^A0N,14,14^FDQC PASSED · ${timestamp} · MDM: ${mdmTenant}^FS
^XZ`;
    const blob = new Blob([zpl], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${assetId}-zebra-zpl.zpl`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Download TSPL / TSC Thermal Printer Script
  const handleDownloadTspl = () => {
    const tspl = `SIZE 2,1
GAP 0.12,0
DIRECTION 1
CLS
QRCODE 20,20,L,4,A,0,"PWRSTAGE:${assetId}|SN:${serialNumber}|IMEI:${imei1}"
TEXT 160,20,"3",0,1,1,"${profile.name}"
TEXT 160,50,"2",0,1,1,"S/N: ${serialNumber}"
TEXT 160,75,"2",0,1,1,"IMEI: ${imei1}"
TEXT 160,100,"2",0,1,1,"CSC: ${currentCsc} | ${lockStatus}"
TEXT 160,125,"2",0,1,1,"BAT: ${batteryStats.healthPercent}% (${batteryStats.cycleCount} cyc)"
TEXT 20,180,"1",0,1,1,"QC PASSED · ${timestamp} · TECH: ${technicianName}"
PRINT 1
`;
    const blob = new Blob([tspl], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${assetId}-tsc-tspl.prn`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      
      {/* Print-specific style tag injected for pixel-perfect thermal output */}
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #printable-thermal-area, #printable-thermal-area * {
            visibility: visible !important;
          }
          #printable-thermal-area {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
          }
        }
      `}</style>

      <div className="w-full max-w-4xl rounded-3xl border shadow-2xl overflow-hidden flex flex-col max-h-[92vh] bg-white border-slate-200 text-slate-900">
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-blue-50 text-blue-600 border border-blue-200">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base sm:text-lg text-slate-900">Industrial Thermal Asset Label &amp; Barcode Studio</h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Zebra · Brother · TSC · Dymo
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Generate high-density adhesive barcode labels with verified Knox fuse, battery health grade, and dual-IMEI tracking.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-xl bg-slate-100 p-1 border border-slate-200 text-xs font-mono">
              <button
                onClick={() => setMode('single')}
                className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  mode === 'single' ? 'bg-blue-600 text-white shadow' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Single Unit
              </button>
              <button
                onClick={() => setMode('batch')}
                className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  mode === 'batch' ? 'bg-blue-600 text-white shadow' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                16-Unit Hub Sheet
              </button>
            </div>

            <button
              onClick={onClose}
              className="p-2 rounded-xl hover:bg-slate-200/70 text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 bg-white">
          
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            
            {/* Left: Configuration Form (5 cols) */}
            <div className="lg:col-span-5 space-y-4 font-mono text-xs">
              <div className="flex items-center justify-between pb-1 border-b border-slate-200">
                <span className="font-bold uppercase text-slate-700 text-[11px] flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
                  Equipment &amp; Barcode Parameters
                </span>
                <span className="text-[10px] text-slate-500">Auto-populated</span>
              </div>

              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">Asset ID / Tracking #</label>
                    <input
                      type="text"
                      value={assetId}
                      onChange={e => setAssetId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">Serial Number</label>
                    <input
                      type="text"
                      value={serialNumber}
                      onChange={e => setSerialNumber(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">Primary IMEI (Slot 1)</label>
                    <input
                      type="text"
                      value={imei1}
                      onChange={e => setImei1(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">eSIM IMEI (Slot 2)</label>
                    <input
                      type="text"
                      value={imei2}
                      onChange={e => setImei2(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">Carrier CSC</label>
                    <input
                      type="text"
                      value={currentCsc}
                      readOnly
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-slate-50 text-cyan-700 font-mono font-bold text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">SIM Subsidy State</label>
                    <select
                      value={lockStatus}
                      onChange={e => setLockStatus(e.target.value as any)}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-emerald-700 font-mono text-xs cursor-pointer focus:outline-none focus:border-blue-500"
                    >
                      <option value="FACTORY UNLOCKED">FACTORY UNLOCKED</option>
                      <option value="NETWORK LOCKED">NETWORK LOCKED</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">Knox Warranty Fuse</label>
                    <select
                      value={knoxStatus}
                      onChange={e => setKnoxStatus(e.target.value as any)}
                      className={`w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs cursor-pointer focus:outline-none ${
                        knoxStatus.includes('0x0') ? 'text-emerald-700' : 'text-rose-700 font-bold'
                      }`}
                    >
                      <option value="0x0 (Valid)">0x0 (Untripped / Valid)</option>
                      <option value="0x1 (Tripped)">0x1 (Tripped / Void)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">QA Technician ID</label>
                    <input
                      type="text"
                      value={technicianName}
                      onChange={e => setTechnicianName(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">Label Size Dimension</label>
                    <select
                      value={labelFormat}
                      onChange={e => setLabelFormat(e.target.value as any)}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-sans text-xs cursor-pointer focus:outline-none focus:border-blue-500"
                    >
                      <option value="thermal_2x1">2&quot; x 1&quot; Standard Device Sticker</option>
                      <option value="thermal_4x3">4&quot; x 3&quot; Shipping Box / Depot</option>
                      <option value="thermal_4x6">4&quot; x 6&quot; Pallet &amp; Master Carton</option>
                      <option value="sheet_8up">8.5&quot; x 11&quot; Office Sheet (8-up)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-600 mb-1">Barcode Format</label>
                    <select
                      value={barcodeStyle}
                      onChange={e => setBarcodeStyle(e.target.value as any)}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-sans text-xs cursor-pointer focus:outline-none focus:border-blue-500"
                    >
                      <option value="both">Dual (2D QR + 1D Code 128)</option>
                      <option value="qr">2D QR Code Only</option>
                      <option value="code128">1D Code 128 Linear Only</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] text-slate-600 mb-1">MDM Enrollment Tenant</label>
                  <input
                    type="text"
                    value={mdmTenant}
                    onChange={e => setMdmTenant(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-mono text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            </div>

            {/* Right: Live WYSIWYG Print Preview (7 cols) */}
            <div className="lg:col-span-7 flex flex-col items-center justify-center p-5 rounded-3xl bg-slate-50 border border-slate-200">
              <div className="w-full flex items-center justify-between pb-2 mb-3 border-b border-slate-200 text-[11px] font-mono text-slate-600">
                <span className="flex items-center gap-1.5">
                  <Barcode className="w-4 h-4 text-cyan-600" />
                  Live WYSIWYG Render ({labelFormat.replace('_', ' ').toUpperCase()})
                </span>
                <span className="text-[10px] text-emerald-700 font-bold">203 / 300 DPI Ready</span>
              </div>

              {/* Printable Wrapper Area for Window.print() */}
              <div id="printable-thermal-area" className="w-full flex items-center justify-center py-2">
                
                {mode === 'single' ? (
                  /* Single Industrial Sticker */
                  <div 
                    className="w-full max-w-[380px] bg-white text-black p-4 rounded-xl border-2 border-dashed border-zinc-400 shadow-xl flex flex-col justify-between font-mono select-all"
                    style={{ minHeight: labelFormat === 'thermal_4x3' ? '240px' : '190px' }}
                  >
                    {/* Header Strip */}
                    <div className="flex items-start justify-between border-b-2 border-black pb-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-extrabold text-sm tracking-tight text-black">POWERSTAGE</span>
                        <span className="px-1 py-0.2 bg-black text-white text-[8px] font-black">PRO</span>
                      </div>
                      <div className="text-right">
                        <span className="font-black text-xs block text-black">{assetId}</span>
                        <span className="text-[8px] font-bold text-zinc-700 block">{profile.name}</span>
                      </div>
                    </div>

                    {/* Middle Strip: Barcodes + Detailed Metrics */}
                    <div className="flex items-center gap-3 my-2.5">
                      {(barcodeStyle === 'qr' || barcodeStyle === 'both') && qrDataUrl && (
                        <div className="shrink-0 flex flex-col items-center">
                          <img 
                            src={qrDataUrl} 
                            alt="Asset QR Barcode" 
                            className="w-20 h-20 border border-black p-0.5" 
                          />
                          <span className="text-[7px] text-black font-bold mt-0.5">SCAN ME</span>
                        </div>
                      )}

                      <div className="text-[9px] leading-tight space-y-0.5 text-zinc-950 font-bold flex-1">
                        <p><span className="text-zinc-600 font-normal">S/N:</span> <strong className="text-black">{serialNumber}</strong></p>
                        <p><span className="text-zinc-600 font-normal">IMEI 1:</span> {imei1}</p>
                        <p><span className="text-zinc-600 font-normal">IMEI 2:</span> {imei2}</p>
                        <p><span className="text-zinc-600 font-normal">CSC:</span> <strong className="text-black">{currentCsc}</strong> · {lockStatus}</p>
                        <p><span className="text-zinc-600 font-normal">BATTERY:</span> {batteryStats.healthPercent}% ({batteryStats.cycleCount} cyc)</p>
                        <p><span className="text-zinc-600 font-normal">GRADE:</span> <span className="underline">{batteryStats.grade}</span></p>
                        <p><span className="text-zinc-600 font-normal">KNOX FUSE:</span> <strong className={knoxStatus.includes('0x0') ? 'text-black' : 'text-red-600'}>{knoxStatus}</strong></p>
                      </div>
                    </div>

                    {/* 1D Linear Barcode Simulation for legacy warehouse laser guns */}
                    {(barcodeStyle === 'code128' || barcodeStyle === 'both') && (
                      <div className="my-1 py-1 border-t border-b border-black flex flex-col items-center">
                        <div className="h-6 w-full flex items-end justify-center gap-0.5 overflow-hidden">
                          {[3,1,2,4,1,3,2,1,4,2,3,1,2,1,4,3,2,1,3,4,1,2,3,1,4,2,1,3,2,4,1,2,4,1,3,2,1,4].map((w, idx) => (
                            <div key={idx} className="bg-black h-full" style={{ width: `${w * 1.5}px` }} />
                          ))}
                        </div>
                        <span className="text-[8px] font-bold text-black tracking-widest mt-0.5 font-mono">*{serialNumber}*</span>
                      </div>
                    )}

                    {/* Footer Row */}
                    <div className="border-t-2 border-black pt-1 flex items-center justify-between text-[8px] text-zinc-900 font-bold">
                      <span>STAGED BY: {technicianName} ({mdmTenant})</span>
                      <span>{timestamp.slice(0, 10)}</span>
                    </div>
                  </div>
                ) : (
                  /* 16-Unit Hub Sheet Batch Grid */
                  <div className="w-full grid grid-cols-2 gap-2 p-3 bg-white text-black rounded-xl border-2 border-dashed border-slate-400">
                    {(batchDevices && batchDevices.length > 0
                      ? batchDevices
                      : Array.from({ length: 6 }).map((_, idx) => ({
                          assetId: `AST-2026-948${idx + 1}`,
                          model: profile.name,
                          serial: `R5CW80Q9Z${idx}A`,
                          csc: currentCsc,
                          simLock: lockStatus,
                          batteryHealth: 97.4,
                          knox: '0x0',
                        }))
                    ).map((slot, idx) => (
                      <div key={idx} className="p-2 border border-black rounded text-[8px] font-mono leading-tight">
                        <div className="flex justify-between font-bold border-b border-black pb-0.5">
                          <span>SLOT #{idx + 1}</span>
                          <span>{slot.assetId || `AST-2026-948${idx + 1}`}</span>
                        </div>
                        <div className="flex gap-1.5 items-center my-1">
                          {qrDataUrl && <img src={qrDataUrl} alt="QR" className="w-10 h-10 border border-black" />}
                          <div>
                            <p><strong>{slot.model || profile.name}</strong></p>
                            <p>S/N: {slot.serial || `R5CW80Q9Z${idx}A`}</p>
                            <p>CSC: {slot.csc || currentCsc} · {slot.simLock || lockStatus}</p>
                            <p>BAT: {slot.batteryHealth ?? 97.4}% · KNX: {slot.knox || '0x0'}</p>
                          </div>
                        </div>
                        <div className="text-[7px] text-slate-700">QC PASSED · {technicianName}</div>
                      </div>
                    ))}
                  </div>
                )}

              </div>

              {/* Supported Hardware Callout */}
              <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-[10px] text-slate-500">
                <span className="flex items-center gap-1 text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Zebra ZD421 / GX420d
                </span>
                <span>·</span>
                <span className="flex items-center gap-1 text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Brother QL-800 / QL-1100
                </span>
                <span>·</span>
                <span className="flex items-center gap-1 text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  TSC TE200 / Citizen
                </span>
              </div>
            </div>

          </div>

        </div>

        {/* Modal Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleCopyJson}
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs text-slate-700 font-mono flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy JSON'}</span>
            </button>
            <button
              onClick={handleDownloadZpl}
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs text-cyan-700 font-mono flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Download Zebra ZPL-II thermal printer command code (.zpl)"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Zebra ZPL-II</span>
            </button>
            <button
              onClick={handleDownloadTspl}
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs text-indigo-700 font-mono flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Download TSC / Citizen TSPL command code (.prn)"
            >
              <Download className="w-3.5 h-3.5" />
              <span>TSC TSPL</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Close
            </button>
            <button
              onClick={handlePrint}
              className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white flex items-center gap-2 shadow-lg shadow-blue-500/20 transition-all cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print Thermal Label Now</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
