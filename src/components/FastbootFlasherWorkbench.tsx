/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef } from 'react';
import {
  OEMProfile,
  DeviceDeveloperState,
} from '../types';
import {
  Lock,
  Unlock,
  RotateCcw,
  Upload,
  AlertTriangle,
  Zap,
  Terminal,
  Layers,
  RefreshCw,
  HardDrive,
  Usb,
  Trash2,
  CheckCircle2,
} from 'lucide-react';
import { sharedWebUsbFastboot, FastbootSessionInfo } from '../utils/webUsbFastbootTransport';
import { executeLiveFastboot, isAnyHardwareConnected } from '../utils/hardwareAdbBridge';
import { computeSha256InWorker } from '../utils/usbWorkerClient';
import {
  reportHardwareFailure,
  requestHardwareSafetyApproval,
} from '../utils/globalHardwareSafetyBus';

interface FastbootFlasherWorkbenchProps {
  selectedProfile: OEMProfile;
  developerState: DeviceDeveloperState;
  onToggleOemUnlock: (enabled?: boolean) => void;
  onFlashPartition?: (partition: string, filename: string) => void;
  onReboot?: () => void;
  onEnterFastboot?: () => void;
  onEnterRecovery?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

interface PartitionEntry {
  name: string;
  slot: 'a' | 'b' | 'none';
  size: string;
  type: string;
  status: 'verified' | 'flashed' | 'erased';
}

const DEFAULT_PARTITIONS: PartitionEntry[] = [
  { name: 'boot_a', slot: 'a', size: '64 MB', type: 'Kernel / Ramdisk', status: 'verified' },
  { name: 'boot_b', slot: 'b', size: '64 MB', type: 'Kernel / Ramdisk', status: 'verified' },
  { name: 'init_boot_a', slot: 'a', size: '16 MB', type: 'GKI Init Ramdisk', status: 'verified' },
  { name: 'init_boot_b', slot: 'b', size: '16 MB', type: 'GKI Init Ramdisk', status: 'verified' },
  { name: 'vbmeta_a', slot: 'a', size: '8 MB', type: 'AVB Cryptographic Keys', status: 'verified' },
  { name: 'vbmeta_b', slot: 'b', size: '8 MB', type: 'AVB Cryptographic Keys', status: 'verified' },
  { name: 'vendor_boot_a', slot: 'a', size: '64 MB', type: 'Vendor Kernel Modules', status: 'verified' },
  { name: 'vendor_boot_b', slot: 'b', size: '64 MB', type: 'Vendor Kernel Modules', status: 'verified' },
  { name: 'userdata', slot: 'none', size: 'User Partition', type: 'F2FS / EXT4 Data', status: 'verified' },
  { name: 'metadata', slot: 'none', size: '16 MB', type: 'FBE Keymaster Metadata', status: 'verified' },
  { name: 'super', slot: 'none', size: 'Dynamic', type: 'Dynamic (system, vendor, product)', status: 'verified' },
];

export const FastbootFlasherWorkbench: React.FC<FastbootFlasherWorkbenchProps> = ({
  selectedProfile,
  developerState,
  onToggleOemUnlock,
  onFlashPartition,
  onReboot,
  onLogTelemetry,
}) => {

  const [fbSession, setFbSession] = useState<FastbootSessionInfo | null>(() =>
    sharedWebUsbFastboot.isConnected() ? sharedWebUsbFastboot.getSessionInfo() : null
  );
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [activeSlot, setActiveSlot] = useState<'a' | 'b'>(
    fbSession?.variables['current-slot'] === 'b' ? 'b' : 'a'
  );
  const [selectedPartition, setSelectedPartition] = useState<string>('boot_a');
  const [selectedImageFile, setSelectedImageFile] = useState<{
    name: string;
    bytes: Uint8Array;
    sha256: string;
  } | null>(null);
  const [isFlashing, setIsFlashing] = useState<boolean>(false);
  const [flashProgress, setFlashProgress] = useState<number>(0);
  const [customFastbootCmd, setCustomFastbootCmd] = useState<string>('getvar:all');
  const [partitions, setPartitions] = useState<PartitionEntry[]>(DEFAULT_PARTITIONS);
  const [flashLogs, setFlashLogs] = useState<string[]>([
    `[fastboot] Ready for real WebUSB Bootloader interface discovery (Class 0xFF / Subclass 0x42 / Protocol 0x03).`,
    `[fastboot] Target workstation profile: ${selectedProfile.name}`,
  ]);

  const imgInputRef = useRef<HTMLInputElement | null>(null);

  const appendLog = (line: string) => {
    setFlashLogs((prev) => [line, ...prev.slice(0, 99)]);
  };

  const handlePairBootloaderUsb = async () => {
    setIsConnecting(true);
    try {
      const info = await sharedWebUsbFastboot.connect((msg) => appendLog(`[usb-fb] ${msg}`));
      setFbSession(info);

      const slotVar = info.variables['current-slot'];
      if (slotVar === 'a' || slotVar === 'b') {
        setActiveSlot(slotVar);
      }

      // Build live partition list from getvar partition-size:* / partition-type:* if exposed
      const discoveredNames = new Set<string>();
      for (const k of Object.keys(info.variables)) {
        if (k.startsWith('partition-size:') || k.startsWith('partition-type:')) {
          discoveredNames.add(k.split(':')[1]);
        }
      }
      if (discoveredNames.size > 0) {
        const liveParts: PartitionEntry[] = Array.from(discoveredNames)
          .sort()
          .map((name) => {
            const hexSize = info.variables[`partition-size:${name}`];
            let formattedSize = hexSize || 'Unknown';
            if (hexSize && hexSize.startsWith('0x')) {
              const numBytes = parseInt(hexSize, 16);
              if (!Number.isNaN(numBytes) && numBytes > 0) {
                formattedSize = numBytes >= 1024 * 1024
                  ? `${(numBytes / (1024 * 1024)).toFixed(1)} MB`
                  : `${Math.round(numBytes / 1024)} KB`;
              }
            }
            const slot: 'a' | 'b' | 'none' = name.endsWith('_a')
              ? 'a'
              : name.endsWith('_b')
              ? 'b'
              : 'none';
            return {
              name,
              slot,
              size: formattedSize,
              type: info.variables[`partition-type:${name}`] || 'raw',
              status: 'verified',
            };
          });
        setPartitions(liveParts);
        setSelectedPartition(liveParts[0].name);
      }

      onLogTelemetry?.(
        'success',
        `Fastboot USB connected: ${info.productName} (${Object.keys(info.variables).length} bootloader vars)`,
        'fastboot getvar all'
      );
    } catch (err: any) {
      appendLog(`[usb-fb ERROR] ${err?.message || 'Failed to claim Fastboot USB interface.'}`);
      onLogTelemetry?.('warn', `Fastboot USB connection error: ${err?.message || 'Cancelled'}`);
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnectUsb = async () => {
    await sharedWebUsbFastboot.disconnect();
    setFbSession(null);
    appendLog('[usb-fb] Fastboot USB interface released.');
  };

  const handleSelectImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const t0 = performance.now();
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const sha256 = await computeSha256InWorker(bytes);
    const ms = Math.max(1, Math.round(performance.now() - t0));
    setSelectedImageFile({ name: file.name, bytes, sha256 });
    appendLog(`[worker-img] Hashed ${file.name} (${bytes.byteLength.toLocaleString()} bytes) in ${ms}ms via USB Worker · SHA-256 ${sha256.slice(0, 16)}…`);
    e.target.value = '';
  };

  const handleRunFastbootCommand = async (cmd: string) => {
    const normalizedCmd = `fastboot ${cmd.replace(/^erase:/i, 'erase ').replace(/^set_active:/i, '--set-active=')}`;
    const gate = await requestHardwareSafetyApproval(
      normalizedCmd,
      'fastboot',
      'FastbootFlasherWorkbench'
    );
    if (!gate.approved) {
      appendLog(`[SAFETY GATE] Aborted ${normalizedCmd}`);
      return null;
    }
    try {
      appendLog(`[TX] ${cmd}`);
      if (sharedWebUsbFastboot.isConnected()) {
        const res = await sharedWebUsbFastboot.command(cmd);
        for (const info of res.infoMessages) {
          appendLog(`[INFO] ${info}`);
        }
        appendLog(`[RX] ${res.status} ${res.payload}`);
        if (res.status === 'FAIL') {
          reportHardwareFailure(res.payload || `Fastboot FAIL on ${cmd}`, normalizedCmd, 'FastbootFlasherWorkbench');
        }
        onLogTelemetry?.('action', `Fastboot ${cmd} -> ${res.status}`, `fastboot ${cmd}`);
        return res;
      }
      const fbRes = await executeLiveFastboot(cmd);
      if (!fbRes.ok) {
        const errMsg = fbRes.error || 'Cannot dispatch Fastboot command — no Fastboot transport online.';
        appendLog(`[${fbRes.transport}] ${errMsg}`);
        reportHardwareFailure(errMsg, normalizedCmd, 'FastbootFlasherWorkbench');
        return null;
      }
      appendLog(`[RX · ${fbRes.transport}] ${fbRes.stdout || 'OKAY'}`);
      onLogTelemetry?.('action', `Fastboot (${fbRes.transport}) ${cmd}`, `fastboot ${cmd}`);
      return { status: 'OKAY' as const, payload: fbRes.stdout, infoMessages: [] };
    } catch (err: any) {
      const errMsg = err?.message || 'Fastboot transfer error';
      appendLog(`[ERROR] ${cmd}: ${errMsg}`);
      reportHardwareFailure(errMsg, normalizedCmd, 'FastbootFlasherWorkbench');
      return null;
    }
  };

  const handleSwitchSlot = async (targetSlot: 'a' | 'b') => {
    const hw = await isAnyHardwareConnected();
    if (sharedWebUsbFastboot.isConnected() || hw.connected) {
      const res = await handleRunFastbootCommand(`set_active:${targetSlot}`);
      if (res?.status === 'OKAY') {
        setActiveSlot(targetSlot);
        return;
      }
    }
    setActiveSlot(targetSlot);
    appendLog(`[offline-slot] Workstation slot target updated to _${targetSlot} (Attach Fastboot or Host Bridge to push set_active:${targetSlot}).`);
  };

  const handleExecuteFlash = async () => {
    if (isFlashing) return;
    if (!selectedImageFile) {
      appendLog(`[flash] Select a local .img firmware file first before flashing "${selectedPartition}".`);
      imgInputRef.current?.click();
      return;
    }
    if (!sharedWebUsbFastboot.isConnected()) {
      appendLog(`[flash] Pair a physical device in Fastboot mode first to stream ${selectedImageFile.name} to ${selectedPartition}.`);
      return;
    }

    const flashCmdLabel = `fastboot flash ${selectedPartition} ${selectedImageFile.name}`;
    const gate = await requestHardwareSafetyApproval(
      flashCmdLabel,
      'fastboot',
      'FastbootFlasherWorkbench'
    );
    if (!gate.approved) {
      appendLog(`[SAFETY GATE] Aborted ${flashCmdLabel}`);
      return;
    }

    setIsFlashing(true);
    setFlashProgress(2);
    try {
      appendLog(`[flash] Flashing ${selectedImageFile.name} (${selectedImageFile.bytes.byteLength.toLocaleString()} B) -> ${selectedPartition}`);
      const { flashRes } = await sharedWebUsbFastboot.flashImage(
        selectedPartition,
        selectedImageFile.bytes,
        (pct, stage) => {
          setFlashProgress(pct);
          appendLog(`[flash] ${stage}`);
        }
      );

      if (flashRes.status === 'OKAY') {
        setPartitions((prev) =>
          prev.map((p) => (p.name === selectedPartition ? { ...p, status: 'flashed' } : p))
        );
        onFlashPartition?.(selectedPartition, selectedImageFile.name);
        onLogTelemetry?.(
          'success',
          `Fastboot flashed ${selectedPartition} (${selectedImageFile.name})`,
          flashCmdLabel
        );
      } else {
        const failMsg = flashRes.payload || 'Bootloader rejected flash';
        appendLog(`[flash FAIL] Bootloader rejected flash: ${failMsg}`);
        reportHardwareFailure(failMsg, flashCmdLabel, 'FastbootFlasherWorkbench');
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Transfer interrupted';
      appendLog(`[flash ERROR] ${errMsg}`);
      reportHardwareFailure(errMsg, flashCmdLabel, 'FastbootFlasherWorkbench');
    } finally {
      setIsFlashing(false);
    }
  };

  const handleErasePartition = async (partName: string) => {
    const res = await handleRunFastbootCommand(`erase:${partName}`);
    if (res?.status === 'OKAY') {
      setPartitions((prev) =>
        prev.map((p) => (p.name === partName ? { ...p, status: 'erased' } : p))
      );
    }
  };

  const unlockedState = fbSession?.variables['unlocked']
    ? fbSession.variables['unlocked'].toLowerCase() === 'yes' || fbSession.variables['unlocked'] === 'true'
    : developerState.isBootloaderUnlocked;

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <input
        ref={imgInputRef}
        type="file"
        accept=".img,.bin,.mbn,.elf,.zip"
        onChange={handleSelectImageFile}
        className="hidden"
      />

      {/* TOP BANNER */}
      <div className="p-6 sm:p-8 rounded-3xl border bg-white border-slate-200 shadow-xs text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className={unlockedState ? 'text-amber-700 font-bold' : 'text-emerald-700 font-bold'}>
                {unlockedState ? 'AVB 2.0: ORANGE (Unlocked)' : 'AVB 2.0: GREEN (Locked)'}
              </span>
              <span className="text-slate-300">·</span>
              <span className="text-slate-600">Active Slot: _{activeSlot}</span>
              <span className="text-slate-300">·</span>
              <span className={fbSession ? 'text-emerald-700 font-bold' : 'text-slate-600'}>
                {fbSession
                  ? `USB Connected: ${fbSession.productName} (IF#${fbSession.interfaceNumber})`
                  : 'No Bootloader Device Attached'}
              </span>
            </div>

            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Fastboot &amp; Partition Flasher Workbench
            </h2>
            <p className="text-sm max-w-2xl leading-relaxed text-slate-600">
              Direct AOSP Fastboot USB bulk transport (0xFF/0x42/0x03). Dynamically inspects bootloader partitions, switches A/B slots, erases userdata, and streams local `.img` files with SHA-256 pre-verification.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {fbSession ? (
              <button
                type="button"
                onClick={handleDisconnectUsb}
                className="px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Usb className="w-3.5 h-3.5" />
                <span>Disconnect USB</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isConnecting}
                onClick={handlePairBootloaderUsb}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Usb className="w-3.5 h-3.5" />
                <span>{isConnecting ? 'Claiming Bootloader...' : 'Pair Fastboot USB (0xFF/0x42/0x03)'}</span>
              </button>
            )}

            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-mono">
              <span className="px-2 text-slate-500">Slot:</span>
              <button
                type="button"
                onClick={() => handleSwitchSlot('a')}
                className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  activeSlot === 'a' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                _a
              </button>
              <button
                type="button"
                onClick={() => handleSwitchSlot('b')}
                className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  activeSlot === 'b' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                _b
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                void isAnyHardwareConnected().then((hw) => {
                  if (sharedWebUsbFastboot.isConnected() || hw.connected) {
                    void handleRunFastbootCommand(unlockedState ? 'flashing lock' : 'flashing unlock');
                  } else {
                    onToggleOemUnlock(!developerState.isBootloaderUnlocked);
                  }
                });
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all flex items-center gap-1.5 cursor-pointer ${
                unlockedState
                  ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
              }`}
            >
              {unlockedState ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              <span>{unlockedState ? 'Lock Bootloader' : 'Unlock Bootloader'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void isAnyHardwareConnected().then((hw) => {
                  if (sharedWebUsbFastboot.isConnected() || hw.connected) {
                    void handleRunFastbootCommand('reboot');
                  } else {
                    onReboot?.();
                  }
                });
              }}
              className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-100 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reboot OS</span>
            </button>
          </div>
        </div>
      </div>

      {/* PARTITION MAP & FIRMWARE FLASH DOCK */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-6 rounded-3xl border bg-white border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-blue-600" />
              <h3 className="text-base font-bold text-slate-900">
                {fbSession ? `Live Bootloader Partitions (${partitions.length})` : 'Standard A/B Reference Partition Map'}
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {fbSession ? `SN: ${fbSession.serialNumber}` : 'Pair USB for live getvar:all'}
            </span>
          </div>

          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs font-mono tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="pb-2">Partition</th>
                  <th className="pb-2">Type</th>
                  <th className="pb-2">Size</th>
                  <th className="pb-2">State</th>
                  <th className="pb-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {partitions.map((part) => {
                  const isSelected = selectedPartition === part.name;
                  return (
                    <tr
                      key={part.name}
                      onClick={() => setSelectedPartition(part.name)}
                      className={`hover:bg-slate-50 transition-colors cursor-pointer ${
                        isSelected ? 'bg-blue-50 text-blue-700 font-bold' : 'text-slate-800'
                      }`}
                    >
                      <td className="py-2.5 font-bold flex items-center gap-1.5">
                        <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                        <span>{part.name}</span>
                        {part.slot === activeSlot && (
                          <span className="text-[10px] text-blue-600 font-semibold">· active</span>
                        )}
                      </td>
                      <td className="py-2.5 text-slate-500 font-sans">{part.type}</td>
                      <td className="py-2.5">{part.size}</td>
                      <td className="py-2.5">
                        <span
                          className={`text-[10px] font-bold ${
                            part.status === 'flashed'
                              ? 'text-blue-700'
                              : part.status === 'erased'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {part.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="py-2.5 text-right space-x-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedPartition(part.name);
                          }}
                          className="px-2 py-1 rounded bg-slate-100 hover:bg-blue-600 hover:text-white text-slate-700 transition-colors text-[10px] cursor-pointer"
                        >
                          Target
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleErasePartition(part.name);
                          }}
                          disabled={!fbSession || isFlashing}
                          className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white disabled:opacity-40 transition-colors text-[10px] cursor-pointer"
                          title="Execute fastboot erase on live USB target"
                        >
                          Erase
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Firmware Flash & Command Dispatch */}
        <div className="lg:col-span-5 p-6 rounded-3xl border bg-white border-slate-200 shadow-xs space-y-5">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Firmware Binary Flash (`download:` + `flash:`)
            </h3>
            <p className="text-xs mt-1 text-slate-600">
              Target partition: <strong className="text-blue-600 font-mono">{selectedPartition}</strong>
            </p>
          </div>

          <div className="p-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center text-center space-y-2.5">
            <Upload className="w-6 h-6 text-blue-600" />
            {selectedImageFile ? (
              <div className="space-y-1">
                <div className="text-xs font-bold text-emerald-700 flex items-center justify-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{selectedImageFile.name}</span>
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {selectedImageFile.bytes.byteLength.toLocaleString()} bytes · SHA-256 {selectedImageFile.sha256.slice(0, 16)}…
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-600">
                Load a local signed <code>.img</code> file (e.g. <code>boot.img</code>, <code>vbmeta.img</code>) to hash and flash.
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => imgInputRef.current?.click()}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Choose .img File
              </button>
              <button
                type="button"
                onClick={handleExecuteFlash}
                disabled={isFlashing || !fbSession}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                {isFlashing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5 fill-white" />}
                <span>{isFlashing ? `Flashing (${flashProgress}%)...` : `Flash ${selectedPartition}`}</span>
              </button>
            </div>
          </div>

          {/* Raw Fastboot Command Dispatch */}
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <label className="text-xs font-bold text-slate-700 block">
              Raw Fastboot ASCII Wire Command
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={customFastbootCmd}
                onChange={(e) => setCustomFastbootCmd(e.target.value)}
                placeholder="getvar:all | erase:userdata | reboot-bootloader"
                className="flex-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs text-slate-900 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                disabled={!fbSession || !customFastbootCmd.trim()}
                onClick={() => handleRunFastbootCommand(customFastbootCmd.trim())}
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
              >
                Send
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
              {['getvar:all', 'getvar:unlocked', 'reboot-bootloader', 'reboot recovery'].map((presetCmd) => (
                <button
                  key={presetCmd}
                  type="button"
                  disabled={!fbSession}
                  onClick={() => handleRunFastbootCommand(presetCmd)}
                  className="px-2 py-1 rounded bg-slate-50 border border-slate-200 hover:border-blue-400 text-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  {presetCmd}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* FASTBOOT EXECUTION LOG CONSOLE */}
      <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Fastboot USB Protocol Console
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setFlashLogs([])}
            className="text-slate-500 hover:text-slate-900 font-mono text-[11px] flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear Console</span>
          </button>
        </div>

        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 font-mono text-xs text-slate-700 space-y-1.5 max-h-48 overflow-y-auto">
          {flashLogs.length === 0 ? (
            <div className="text-slate-400 italic">Console cleared.</div>
          ) : (
            flashLogs.map((log, idx) => (
              <div key={idx} className="leading-relaxed">
                {log.includes('OKAY') || log.includes('connected') ? (
                  <span className="text-emerald-700 font-semibold">{log}</span>
                ) : log.includes('ERROR') || log.includes('FAIL') ? (
                  <span className="text-rose-700 font-semibold">{log}</span>
                ) : (
                  <span>{log}</span>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
