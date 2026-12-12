/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef } from 'react';
import {
  Zap,
  Cpu,
  Terminal,
  Play,
  HardDrive,
  Usb,
  Upload,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { computeSha256InWorker } from '../utils/usbWorkerClient';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import {
  reportHardwareFailure,
  requestHardwareSafetyApproval,
} from '../utils/globalHardwareSafetyBus';

interface FastbootFlasherViewProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const FastbootFlasherView: React.FC<FastbootFlasherViewProps> = ({
  selectedProfile,
  onLogTelemetry,
}) => {
  const [connectedName, setConnectedName] = useState<string | null>(() =>
    sharedWebUsbFastboot.isConnected() ? sharedWebUsbFastboot.getSessionInfo()?.productName || 'Fastboot Device' : null
  );
  const [fastbootVars, setFastbootVars] = useState<Record<string, string>>(() =>
    sharedWebUsbFastboot.getSessionInfo()?.variables || {}
  );
  const [activeSlot, setActiveSlot] = useState<'a' | 'b'>(() => {
    const slot = sharedWebUsbFastboot.getSessionInfo()?.variables?.['current-slot'] || 'a';
    return slot.includes('b') ? 'b' : 'a';
  });
  const [targetPartition, setTargetPartition] = useState<string>('boot');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileSha256, setFileSha256] = useState<string | null>(null);
  const [isFlashing, setIsFlashing] = useState<boolean>(false);
  const [flashProgress, setFlashProgress] = useState<number | null>(null);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [statusLog, setStatusLog] = useState<string[]>([
    '[Fastboot Subsystem] WebUSB Fastboot Engine Ready (Class 0xFF / Subclass 0x42 / Protocol 0x03).',
    `[Target Profile] ${selectedProfile.name} (${selectedProfile.manufacturer}) — Awaiting live bootloader connection.`,
  ]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const appendLog = (line: string) => {
    setStatusLog((prev) => [...prev, line]);
  };

  const handleConnectFastboot = async () => {
    setHardwareError(null);
    try {
      const session = await sharedWebUsbFastboot.connect((msg) => appendLog(`[WebUSB] ${msg}`));
      setConnectedName(`${session.productName} (${session.serialNumber})`);
      setFastbootVars(session.variables || {});
      if (session.variables['current-slot']?.includes('b')) {
        setActiveSlot('b');
      } else {
        setActiveSlot('a');
      }
      onLogTelemetry?.('success', `Connected WebUSB Fastboot bootloader: ${session.productName} (${session.serialNumber})`);
    } catch (err: any) {
      if (err?.name === 'NotFoundError') return;
      const msg = err?.message || 'Failed to claim WebUSB Fastboot interface.';
      setHardwareError(`[HARDWARE REQUIRED] ${msg}`);
      appendLog(`[ERROR] ${msg}`);
    }
  };

  const handleSwitchSlot = async (targetSlot: 'a' | 'b') => {
    setHardwareError(null);
    if (!sharedWebUsbFastboot.isConnected()) {
      setHardwareError('[HARDWARE REQUIRED] Connect a handset in Fastboot bootloader mode before switching slots.');
      return;
    }
    const cmd = `set_active:${targetSlot}`;
    const gate = await requestHardwareSafetyApproval(
      `fastboot --set-active=${targetSlot}`,
      'fastboot',
      'FastbootFlasherView'
    );
    if (!gate.approved) {
      setHardwareError(gate.reason || 'Active slot change cancelled by technician.');
      appendLog(`[SAFETY GATE] Aborted fastboot --set-active=${targetSlot}`);
      return;
    }
    try {
      const res = await sharedWebUsbFastboot.command(cmd);
      if (res.status === 'FAIL') {
        throw new Error(res.payload || 'Bootloader rejected set_active');
      }
      setActiveSlot(targetSlot);
      appendLog(`[Slot Manager] fastboot --set-active=${targetSlot} -> ${res.status} ${res.payload}`);
      onLogTelemetry?.('action', `Fastboot active slot switched to _${targetSlot}`, `fastboot --set-active=${targetSlot}`);
    } catch (err: any) {
      const msg = err?.message || 'Slot switch failed';
      setHardwareError(msg);
      appendLog(`[ERROR] ${msg}`);
      reportHardwareFailure(msg, `fastboot --set-active=${targetSlot}`, 'FastbootFlasherView');
    }
  };

  const handleRebootMode = async (mode: 'bootloader' | 'fastboot') => {
    setHardwareError(null);
    if (!sharedWebUsbFastboot.isConnected()) {
      setHardwareError('[HARDWARE REQUIRED] Connect a WebUSB Fastboot device before issuing reboot commands.');
      return;
    }
    const cmd = mode === 'fastboot' ? 'reboot-fastboot' : 'reboot-bootloader';
    try {
      const res = await sharedWebUsbFastboot.command(cmd);
      appendLog(`[Reboot] fastboot ${cmd} -> ${res.status} ${res.payload}`);
      onLogTelemetry?.('action', `Dispatched fastboot ${cmd}`, `fastboot ${cmd}`);
    } catch (err: any) {
      const msg = err?.message || 'Reboot command failed';
      setHardwareError(msg);
      appendLog(`[ERROR] ${msg}`);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    setFileSha256('Computing SHA-256...');
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const hash = await computeSha256InWorker(buf);
      setFileSha256(hash);
      appendLog(`[Image Loaded] ${file.name} (${file.size.toLocaleString()} B) · SHA-256 ${hash.slice(0, 16)}…`);
    } catch (err: any) {
      setFileSha256(null);
      setHardwareError(err?.message || 'Failed to read image file.');
    }
  };

  const handleExecuteFlash = async () => {
    setHardwareError(null);
    if (!sharedWebUsbFastboot.isConnected()) {
      setHardwareError('[HARDWARE REQUIRED] Pair a physical Android device in Fastboot mode first.');
      return;
    }
    if (!selectedFile) {
      setHardwareError('Select a local .img firmware image file before flashing.');
      return;
    }

    const fullPartition = `${targetPartition}_${activeSlot}`;
    const flashCmdLabel = `fastboot flash ${fullPartition} ${selectedFile.name}`;
    const gate = await requestHardwareSafetyApproval(flashCmdLabel, 'fastboot', 'FastbootFlasherView');
    if (!gate.approved) {
      setHardwareError(gate.reason || 'Firmware flash cancelled by technician.');
      appendLog(`[SAFETY GATE] Aborted ${flashCmdLabel}`);
      return;
    }

    setIsFlashing(true);
    setFlashProgress(2);
    try {
      const bytes = new Uint8Array(await selectedFile.arrayBuffer());
      appendLog(`[Flash Pipeline] Flashing ${selectedFile.name} (${bytes.byteLength.toLocaleString()} B) -> ${fullPartition}...`);
      const { flashRes } = await sharedWebUsbFastboot.flashImage(fullPartition, bytes, (pct, stage) => {
        setFlashProgress(pct);
        if (pct === 5 || pct === 100) {
          appendLog(`[USB Transfer] ${stage}`);
        }
      });
      setFlashProgress(100);
      appendLog(`[Flash Complete] ${fullPartition} -> ${flashRes.status} ${flashRes.payload}`);
      if (flashRes.status === 'FAIL') {
        reportHardwareFailure(flashRes.payload || 'Fastboot flash rejected by bootloader', flashCmdLabel, 'FastbootFlasherView');
      }
      onLogTelemetry?.('success', `Flashed ${selectedFile.name} to ${fullPartition}`, flashCmdLabel);
    } catch (err: any) {
      const msg = err?.message || 'Fastboot flash failed.';
      setHardwareError(msg);
      appendLog(`[ERROR] ${msg}`);
      reportHardwareFailure(msg, flashCmdLabel, 'FastbootFlasherView');
    } finally {
      setIsFlashing(false);
    }
  };

  const varEntries = Object.entries(fastbootVars);

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".img,.bin,.mbn"
        onChange={handleFileSelected}
        className="hidden"
      />

      {/* Top Controller Bar */}
      <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm text-slate-900 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-2xl border bg-amber-50 text-amber-600 border-amber-200">
              <Zap className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono uppercase bg-amber-50 text-amber-800 border border-amber-200">
                  WebUSB Fastboot Flasher
                </span>
                <span className={`text-xs font-semibold ${connectedName ? 'text-emerald-700' : 'text-slate-500'}`}>
                  {connectedName ? `Connected: ${connectedName}` : 'Bootloader Disconnected'}
                </span>
              </div>
              <h3 className="text-lg font-bold text-slate-900 mt-1">
                Fastboot Partition &amp; ROM Recovery Hub
              </h3>
              <p className="text-xs mt-0.5 text-slate-600">
                Inspect live bootloader <code className="font-mono">getvar</code> registers, switch A/B slots, and stream verified local <code className="font-mono">.img</code> firmware directly over WebUSB.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleConnectFastboot}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>{connectedName ? 'Reconnect Bootloader' : 'Connect WebUSB Fastboot'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRebootMode('fastboot')}
              className="px-3 py-2 rounded-xl text-xs font-mono font-semibold border bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5 text-blue-600" />
              <span>FastbootD</span>
            </button>

            <div className="flex items-center rounded-xl bg-slate-100 border border-slate-200 p-0.5 text-xs font-mono">
              <span className="px-2 text-slate-500 text-[10px] uppercase font-bold">Slot:</span>
              <button
                type="button"
                onClick={() => void handleSwitchSlot('a')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  activeSlot === 'a' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                _a
              </button>
              <button
                type="button"
                onClick={() => void handleSwitchSlot('b')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  activeSlot === 'b' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                _b
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleExecuteFlash()}
              disabled={isFlashing || !selectedFile}
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
            >
              {isFlashing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              <span>{isFlashing ? 'Flashing USB...' : 'Flash Local .img'}</span>
            </button>
          </div>
        </div>

        {hardwareError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{hardwareError}</span>
          </div>
        )}

        {flashProgress !== null && (
          <div className="space-y-1.5 font-mono text-xs">
            <div className="flex justify-between text-amber-700">
              <span>Writing {selectedFile?.name} to {targetPartition}_{activeSlot}...</span>
              <span className="font-bold">{flashProgress}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full bg-amber-600 transition-all duration-200"
                style={{ width: `${flashProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Main Grid: Live GetVar Registers + Real File Selection */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-blue-600" />
                <span className="font-bold text-slate-900">Live Bootloader Registers (getvar:all)</span>
              </div>
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                connectedName ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}>
                {varEntries.length} vars
              </span>
            </div>

            {varEntries.length === 0 ? (
              <div className="p-6 text-center text-slate-500 font-mono text-[11px]">
                No bootloader variables loaded. Connect a device in Fastboot mode to read hardware registers.
              </div>
            ) : (
              <div className="space-y-1.5 font-mono text-[11px] max-h-60 overflow-y-auto pr-1">
                {varEntries.slice(0, 40).map(([k, v]) => (
                  <div key={k} className="p-2 rounded-lg bg-white border border-slate-200 flex items-center justify-between gap-2">
                    <span className="text-slate-600 font-bold truncate">(bootloader) {k}:</span>
                    <span className="text-blue-700 font-semibold truncate">{v}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-amber-600" />
                <span className="font-bold text-slate-900">Target Partition &amp; Signed Firmware File</span>
              </div>
              <span className="text-[10px] text-slate-600 font-mono">
                Target Slot: <strong className="text-amber-700">_{activeSlot}</strong>
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {['boot', 'init_boot', 'vbmeta', 'recovery', 'dtbo', 'vendor_boot'].map((part) => (
                <button
                  key={part}
                  type="button"
                  onClick={() => setTargetPartition(part)}
                  className={`p-2 rounded-xl border font-mono text-xs font-bold cursor-pointer transition-colors ${
                    targetPartition === part
                      ? 'bg-amber-50 border-amber-300 text-amber-800'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {part}_{activeSlot}
                </button>
              ))}
            </div>

            <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-bold text-slate-900 truncate">
                  {selectedFile ? selectedFile.name : 'No .img firmware file selected'}
                </div>
                <div className="text-[10px] font-mono text-slate-500 truncate">
                  {selectedFile
                    ? `${selectedFile.size.toLocaleString()} bytes${fileSha256 ? ` · SHA-256 ${fileSha256.slice(0, 16)}…` : ''}`
                    : 'Choose a stock or patched .img file from local disk'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-semibold text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Select .img</span>
              </button>
            </div>
          </div>
        </div>

        {/* Live Terminal Log */}
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-mono text-[11px] space-y-1 max-h-40 overflow-y-auto">
          <div className="text-[10px] text-slate-500 uppercase font-bold pb-1 border-b border-slate-200 flex items-center justify-between">
            <span>Fastboot Subsystem Log Stream</span>
            <span className="text-emerald-700">{connectedName ? 'ONLINE' : 'STANDBY'}</span>
          </div>
          {statusLog.map((log, i) => (
            <div key={i} className="text-slate-700 leading-tight">
              {log}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
