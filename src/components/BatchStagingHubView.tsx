/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { 
  Layers, 
  Play, 
  CheckCircle2, 
  AlertTriangle, 
  RefreshCw, 
  FileSpreadsheet, 
  Zap, 
  Usb,
  Check
} from 'lucide-react';
import { OEMProfile } from '../types';
import { WebUsbAdbTransport } from '../utils/webUsbAdbTransport';
import { ANDROID_VENDOR_IDS } from '../utils/webAdbProtocol';
import {
  formatHardwarePolicyError,
  requestUsbDeviceSafe,
} from '../utils/hardwarePolicyGuard';

export interface HubSlotDevice {
  id: string;
  hubPort: number;
  serial: string;
  model: string;
  manufacturer: string;
  cscCurrent: string;
  cscTarget: string;
  batteryLevel: number | null;
  batteryHealth: number | null;
  authStatus: 'authorized' | 'unauthorized' | 'offline';
  knoxStatus: string;
  stagingStatus: 'idle' | 'in_progress' | 'completed' | 'failed';
  currentStep: string;
  progressPercent: number;
}

interface BatchStagingHubViewProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
  onOpenLabelModal?: (device: HubSlotDevice) => void;
}

export const BatchStagingHubView: React.FC<BatchStagingHubViewProps> = ({
  selectedProfile,
  onLogTelemetry,
  onOpenLabelModal
}) => {
  const [devices, setDevices] = useState<HubSlotDevice[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState<boolean>(false);
  const [isRepairingRack, setIsRepairingRack] = useState<boolean>(false);
  const [batchActionType, setBatchActionType] = useState<'csc' | 'debloat' | 'full'>('full');
  const [batchGlobalCsc, setBatchGlobalCsc] = useState<string>('XAA');
  const [csvCopied, setCsvCopied] = useState<boolean>(false);
  const [hubError, setHubError] = useState<string | null>(null);
  const transportsRef = useRef<Map<string, { transport: WebUsbAdbTransport; rawDevice: any }>>(new Map());

  const scanAndBindUsbDevices = async (promptUser: boolean) => {
    setHubError(null);
    const usb = (navigator as any).usb;
    if (!usb) {
      setHubError('WebUSB API is unavailable in this browser. Use Chromium (Chrome/Edge) over HTTPS/localhost.');
      return;
    }

    try {
      let rawDevices: any[] = await usb.getDevices();
      if (promptUser) {
        const vendorFilters = ANDROID_VENDOR_IDS.map((v) => ({ vendorId: v.vendorId }));
        const picked = await requestUsbDeviceSafe(usb, {
          filters: [
            { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 },
            ...vendorFilters,
          ],
        });
        if (picked && !rawDevices.some((d) => d === picked)) {
          rawDevices = [picked, ...rawDevices];
        }
      }

      if (rawDevices.length === 0) {
        setDevices([]);
        transportsRef.current.clear();
        return;
      }

      const nextSlots: HubSlotDevice[] = [];
      transportsRef.current.clear();

      for (let i = 0; i < Math.min(16, rawDevices.length); i++) {
        const rawDev = rawDevices[i];
        const slotId = `usb-${rawDev.serialNumber || i + 1}`;
        const transport = new WebUsbAdbTransport();
        transportsRef.current.set(slotId, { transport, rawDevice: rawDev });
        const vidHex = typeof rawDev?.vendorId === 'number' ? rawDev.vendorId.toString(16) : '0000';
        nextSlots.push({
          id: slotId,
          hubPort: i + 1,
          serial: rawDev?.serialNumber || `VID:${vidHex}`,
          model: rawDev?.productName || 'USB Android Device',
          manufacturer: rawDev?.manufacturerName || `0x${vidHex}`,
          cscCurrent: 'UNKNOWN',
          cscTarget: batchGlobalCsc,
          batteryLevel: null,
          batteryHealth: null,
          authStatus: 'unauthorized',
          knoxStatus: 'UNPROBED',
          stagingStatus: 'idle',
          currentStep: 'Click "Authorize & Probe" to establish WebUSB ADB RSA session',
          progressPercent: 0,
        });
      }

      setDevices(nextSlots);
      onLogTelemetry?.('info', `Detected ${nextSlots.length} paired WebUSB handset(s) across hub ports.`);
    } catch (err: any) {
      setHubError(formatHardwarePolicyError(err, 'WebUSB'));
    }
  };

  useEffect(() => {
    scanAndBindUsbDevices(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Authorize single physical device and query real properties via ADB shell
  const handleAuthorizeDevice = async (id: string) => {
    const entry = transportsRef.current.get(id);
    if (!entry) {
      setHubError('HARDWARE REQUIRED: No physical WebUSB transport found for this slot.');
      return;
    }

    setHubError(null);
    setDevices(prev => prev.map(d => d.id === id ? { ...d, currentStep: 'Requesting RSA ADB authorization on handset...' } : d));

    try {
      if (!entry.transport.isConnected()) {
        await entry.transport.connectAndAuthenticate(
          (msg) => onLogTelemetry?.('info', `[${id}] ${msg}`),
          false,
          entry.rawDevice
        );
      }

      const out = await entry.transport.shell(
        'echo "M=$(getprop ro.product.model)"; echo "MF=$(getprop ro.product.manufacturer)"; echo "CSC=$(getprop ro.csc.sales_code)"; echo "KNOX=$(getprop ro.boot.warranty_bit)"; dumpsys battery | grep level'
      );

      const model = out.match(/M=(.+)/)?.[1]?.trim() || 'Android Device';
      const manufacturer = out.match(/MF=(.+)/)?.[1]?.trim() || 'OEM';
      const csc = out.match(/CSC=(.+)/)?.[1]?.trim() || 'N/A';
      const knoxBit = out.match(/KNOX=(.+)/)?.[1]?.trim();
      const battMatch = out.match(/level:\s*(\d+)/i);
      const batteryLevel = battMatch ? parseInt(battMatch[1], 10) : null;

      setDevices(prev => prev.map(d => d.id === id ? {
        ...d,
        model,
        manufacturer,
        cscCurrent: csc,
        knoxStatus: knoxBit === '1' ? '0x1' : knoxBit === '0' ? '0x0' : 'N/A',
        batteryLevel,
        authStatus: 'authorized',
        currentStep: 'ADB Authorized · Live hardware telemetry verified',
      } : d));
      onLogTelemetry?.('success', `Authorized & probed physical device ${id} (${model})`);
    } catch (err: any) {
      setDevices(prev => prev.map(d => d.id === id ? {
        ...d,
        authStatus: 'unauthorized',
        currentStep: `Auth failed: ${err?.message || 'Accept USB debugging prompt on phone'}`,
      } : d));
      onLogTelemetry?.('warn', `ADB authorization failed on ${id}: ${err?.message || 'Rejected'}`);
    }
  };

  // Re-connect and verify all bound USB slots cleanly
  const handleBatchAutoRepairAll = async () => {
    if (devices.length === 0) {
      setHubError('HARDWARE REQUIRED: Bind at least one physical WebUSB device first.');
      return;
    }
    setIsRepairingRack(true);
    setHubError(null);
    onLogTelemetry?.('action', `Re-authenticating ${devices.length} bound WebUSB ADB hub slot(s)...`);

    await Promise.all(devices.map(d => handleAuthorizeDevice(d.id)));

    setIsRepairingRack(false);
  };

  // Trigger real batch ADB execution across all authorized devices
  const handleRunBatch = async () => {
    const authorizedDevices = devices.filter(d => d.authStatus === 'authorized');
    if (authorizedDevices.length === 0) {
      setHubError('HARDWARE REQUIRED: Authorize at least one physical USB device before running batch staging.');
      return;
    }

    setIsBatchRunning(true);
    setHubError(null);
    onLogTelemetry?.(
      'action',
      `Executing live WebUSB batch staging (${batchActionType.toUpperCase()}) on ${authorizedDevices.length} authorized handset(s)`
    );

    setDevices(prev => prev.map(d => ({
      ...d,
      stagingStatus: d.authStatus === 'authorized' ? 'in_progress' : 'failed',
      currentStep: d.authStatus === 'authorized' ? 'Opening ADB shell stream...' : 'Blocked: Unauthorized USB device',
      progressPercent: d.authStatus === 'authorized' ? 15 : 0
    })));

    await Promise.all(authorizedDevices.map(async (dev) => {
      const entry = transportsRef.current.get(dev.id);
      if (!entry || !entry.transport.isConnected()) {
        setDevices(prev => prev.map(d => d.id === dev.id ? {
          ...d,
          stagingStatus: 'failed',
          progressPercent: 0,
          currentStep: 'USB transport disconnected',
        } : d));
        return;
      }

      try {
        setDevices(prev => prev.map(d => d.id === dev.id ? {
          ...d,
          progressPercent: 50,
          currentStep: batchActionType === 'debloat'
            ? 'Checking carrier packages via pm...'
            : `Executing setup completion & ${batchGlobalCsc} alignment...`,
        } : d));

        if (batchActionType === 'debloat') {
          await entry.transport.shell('pm list packages -e | head -n 5');
        } else {
          await entry.transport.runProvisioningCompletionSequence([selectedProfile.setupPackage]);
          if (batchActionType === 'full' || batchActionType === 'csc') {
            await entry.transport.shell(`settings put global powerstage_target_csc ${batchGlobalCsc}`);
          }
        }

        setDevices(prev => prev.map(d => d.id === dev.id ? {
          ...d,
          stagingStatus: 'completed',
          cscTarget: batchGlobalCsc,
          currentStep: 'Live USB staging sequence executed cleanly',
          progressPercent: 100
        } : d));
      } catch (err: any) {
        setDevices(prev => prev.map(d => d.id === dev.id ? {
          ...d,
          stagingStatus: 'failed',
          currentStep: `Failed: ${err?.message || 'ADB shell command failed'}`,
          progressPercent: 0
        } : d));
      }
    }));

    setIsBatchRunning(false);
    onLogTelemetry?.('success', `Batch execution pass finished for ${authorizedDevices.length} live device(s).`);
  };

  // Export CSV
  const handleExportCsv = () => {
    const headers = 'HubPort,Serial,Model,CurrentCSC,TargetCSC,BatteryLevel,KnoxStatus,AuthStatus,StagingStatus\n';
    const rows = devices.map(d => 
      `${d.hubPort},${d.serial},${d.model},${d.cscCurrent},${d.cscTarget},${d.batteryLevel ?? 'N/A'},${d.knoxStatus},${d.authStatus},${d.stagingStatus}`
    ).join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `powerstage-batch-hub-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setCsvCopied(true);
    setTimeout(() => setCsvCopied(false), 2000);
  };

  const totalCompleted = devices.filter(d => d.stagingStatus === 'completed').length;
  const totalAuthorized = devices.filter(d => d.authStatus === 'authorized').length;

  return (
    <div className="space-y-6">
      
      {/* Top Controller Bar */}
      <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-2xl border bg-indigo-50 text-indigo-600 border-indigo-200">
              <Layers className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono uppercase bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Live WebUSB Hub Rack
                </span>
                <span className="text-xs font-semibold text-emerald-700">
                  {devices.length} Physical Handset(s) Bound
                </span>
              </div>
              <h3 className="text-lg font-bold mt-1 text-slate-900">
                Industrial Batch Staging Hub (Live Hardware Only)
              </h3>
              <p className="text-xs mt-0.5 text-slate-600">
                Pair physical Android devices connected to your USB hub to run live parallel WebUSB ADB commands.
              </p>
            </div>
          </div>

          {/* Staging Metrics */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="px-3.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono">
              <span className="text-slate-500">Bound:</span>{' '}
              <strong className="text-slate-900">{devices.length} Slots</strong>
            </div>
            <div className="px-3.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono">
              <span className="text-slate-500">Authorized:</span>{' '}
              <strong className="text-emerald-700">{totalAuthorized}/{devices.length}</strong>
            </div>
            <div className="px-3.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono">
              <span className="text-slate-500">Completed:</span>{' '}
              <strong className="text-blue-700">{totalCompleted}/{devices.length}</strong>
            </div>
          </div>
        </div>

        {/* Global Batch Controls */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-700">Action:</span>
              <select
                value={batchActionType}
                onChange={e => setBatchActionType(e.target.value as any)}
                disabled={isBatchRunning}
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
              >
                <option value="full">Full Staging (Setup + Target CSC Tag)</option>
                <option value="csc">Zero-Wipe Target CSC Tagging Only</option>
                <option value="debloat">Query Active Packages via pm</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-700">Target CSC:</span>
              <select
                value={batchGlobalCsc}
                onChange={e => setBatchGlobalCsc(e.target.value)}
                disabled={isBatchRunning}
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs text-blue-700 font-mono font-bold focus:outline-none focus:border-blue-600 cursor-pointer"
              >
                <option value="XAA">XAA (Factory Unlocked)</option>
                <option value="VZW">VZW (Verizon)</option>
                <option value="ATT">ATT (AT&amp;T)</option>
                <option value="TMB">TMB (T-Mobile)</option>
                <option value="EUX">EUX (European Union)</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => scanAndBindUsbDevices(true)}
              disabled={isBatchRunning}
              className="px-3.5 py-1.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs text-blue-700 font-mono font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>Bind Live USB Phone</span>
            </button>

            <button
              onClick={handleBatchAutoRepairAll}
              disabled={isBatchRunning || isRepairingRack || devices.length === 0}
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-xs text-amber-700 font-mono font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRepairingRack ? 'animate-spin text-amber-600' : 'text-slate-600'}`} />
              <span>{isRepairingRack ? 'Authenticating USB...' : 'Authorize & Probe All'}</span>
            </button>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={handleExportCsv}
              disabled={devices.length === 0}
              className="px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-xs text-slate-800 font-mono flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {csvCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />}
              <span>{csvCopied ? 'Report Exported' : 'Export Batch CSV'}</span>
            </button>

            <button
              onClick={handleRunBatch}
              disabled={isBatchRunning || totalAuthorized === 0}
              className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-50"
            >
              {isBatchRunning ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin text-white" />
                  <span>Staging {totalAuthorized} Live Devices...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-white text-white" />
                  <span>Execute Batch on Connected ({totalAuthorized} Ready)</span>
                </>
              )}
            </button>
          </div>
        </div>

        {hubError && (
          <div className="mt-4 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2 font-mono">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{hubError}</span>
          </div>
        )}
      </div>

      {/* Concurrent Device Grid or Honest Empty State */}
      {devices.length === 0 ? (
        <div className="p-8 rounded-3xl border text-center space-y-3 bg-white border-slate-200 text-slate-700 shadow-sm">
          <Usb className="w-8 h-8 mx-auto text-blue-600" />
          <div className="text-sm font-bold text-slate-900">No Physical USB Devices Bound</div>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            Connect one or more physical Android phones with USB Debugging enabled and click &ldquo;Bind Live USB Phone&rdquo; to establish real parallel WebUSB channels.
          </p>
          <button
            type="button"
            onClick={() => scanAndBindUsbDevices(true)}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            <Usb className="w-3.5 h-3.5" />
            <span>Bind Live USB Phone</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {devices.map((dev) => {
            const isAuthed = dev.authStatus === 'authorized';
            const isDone = dev.stagingStatus === 'completed';
            const isBusy = dev.stagingStatus === 'in_progress';

            return (
              <div 
                key={dev.id}
                className={`p-4 rounded-2xl border transition-all flex flex-col justify-between space-y-3 shadow-sm ${
                  isDone 
                    ? 'bg-white border-emerald-300'
                    : isBusy
                    ? 'bg-white border-blue-400 ring-1 ring-blue-200'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                    <div className="flex items-center gap-1.5 font-mono">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-[10px] font-bold text-slate-700">
                        PORT #{dev.hubPort}
                      </span>
                      <span className="text-[11px] font-bold text-slate-900 truncate max-w-[110px]">{dev.serial}</span>
                    </div>

                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-mono font-bold uppercase tracking-wider border ${
                      isAuthed 
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}>
                      {dev.authStatus}
                    </span>
                  </div>

                  <div className="mt-2 space-y-1 font-mono text-[11px]">
                    <div className="flex justify-between text-slate-500">
                      <span>Model:</span>
                      <span className="font-semibold text-slate-900 truncate max-w-[140px]">{dev.model}</span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>CSC Switch:</span>
                      <span className="text-slate-800">
                        <span className="text-rose-700 font-bold">{dev.cscCurrent}</span>
                        {' → '}
                        <span className="text-emerald-700 font-bold">{dev.cscTarget}</span>
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Battery Level:</span>
                      <span className="text-slate-900">{dev.batteryLevel !== null ? `${dev.batteryLevel}%` : 'Pending Probe'}</span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Knox Bit:</span>
                      <span className="text-emerald-700 font-bold">{dev.knoxStatus}</span>
                    </div>
                  </div>

                  <div className="mt-3 space-y-1">
                    <div className="flex justify-between text-[10px] font-mono">
                      <span className="text-slate-500 truncate max-w-[170px]">{dev.currentStep}</span>
                      <span className="font-bold text-slate-700">{dev.progressPercent}%</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div 
                        className={`h-full transition-all duration-300 rounded-full ${
                          isDone 
                            ? 'bg-emerald-500' 
                            : isBusy 
                            ? 'bg-blue-600 animate-pulse' 
                            : 'bg-slate-400'
                        }`}
                        style={{ width: `${dev.progressPercent}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
                  {!isAuthed ? (
                    <button
                      onClick={() => handleAuthorizeDevice(dev.id)}
                      className="w-full py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-mono text-[10px] font-bold border border-amber-200 flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Zap className="w-3 h-3" />
                      <span>Authorize &amp; Probe RSA</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => onOpenLabelModal && onOpenLabelModal(dev)}
                      className="w-full py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-mono text-[10px] font-semibold border border-slate-200 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      <span>Print Asset Sticker</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

    </div>
  );
};
