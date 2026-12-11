/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { 
  Cpu, 
  RotateCcw, 
  Terminal, 
  Download, 
  Upload, 
  CheckCircle2, 
  AlertTriangle, 
  RefreshCw, 
  Play, 
  FileCode, 
  HardDrive, 
  ShieldCheck, 
  Layers,
  Flame,
  Info,
  Zap,
  Cable
} from 'lucide-react';
import { OEMProfile } from '../types';
import { QualcommSaharaBareMetalTransport } from '../utils/webUsbBareMetalTransports';

interface QualcommEdlClientViewProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
  onOpenSerialBridge?: () => void;
}

export const QualcommEdlClientView: React.FC<QualcommEdlClientViewProps> = ({
  selectedProfile,
  onLogTelemetry,
  onOpenSerialBridge
}) => {
  const [edlStatus, setEdlStatus] = useState<'standby' | 'handshake' | 'firehose_active' | 'flashing' | 'rebooting'>('standby');
  const [memoryType, setMemoryType] = useState<'ufs' | 'emmc'>('ufs');
  const [selectedChipset, setSelectedChipset] = useState<string>('sm8550');
  const [programmerFileName, setProgrammerFileName] = useState<string>('prog_firehose_ufs_8550.elf (Selected)');
  const [edlProgress, setEdlProgress] = useState<number | null>(null);
  const [isPhysicalHardware, setIsPhysicalHardware] = useState<boolean>(false);
  const [hardwareError, setHardwareError] = useState<string | null>(null);

  const [transport] = useState(() => {
    return new QualcommSaharaBareMetalTransport((entry) => {
      setHexLogs(prev => [
        ...prev.slice(-100),
        {
          time: entry.timestamp,
          dir: entry.direction === 'TX' ? 'TX' : 'RX',
          data: entry.bytesHex || '00 00 00 00',
          desc: entry.description
        }
      ]);
    });
  });

  const [hexLogs, setHexLogs] = useState<{ time: string; dir: 'TX' | 'RX'; data: string; desc: string }[]>([]);

  const CHIPSET_PROFILES = [
    { id: 'sm8650', name: 'Snapdragon 8 Gen 3 (SM8650)', storage: 'UFS 4.0', loader: 'prog_firehose_ufs_8650.elf' },
    { id: 'sm8550', name: 'Snapdragon 8 Gen 2 (SM8550)', storage: 'UFS 4.0 / 3.1', loader: 'prog_firehose_ufs_8550.elf' },
    { id: 'sm8450', name: 'Snapdragon 8 Gen 1 (SM8450)', storage: 'UFS 3.1', loader: 'prog_firehose_ufs_8450.elf' },
    { id: 'sm8350', name: 'Snapdragon 888 (SM8350)', storage: 'UFS 3.1', loader: 'prog_firehose_ufs_8350.elf' },
    { id: 'sm7325', name: 'Snapdragon 778G (SM7325)', storage: 'UFS 2.2', loader: 'prog_firehose_ufs_7325.elf' },
    { id: 'sdm660', name: 'Snapdragon 660 / 636 Legacy', storage: 'eMMC 5.1', loader: 'prog_emmc_firehose_660.mbn' }
  ];

  // Start Sahara Handshake -> Live WebUSB 0x05C6:0x9008 only
  const handleStartSaharaHandshake = async () => {
    setHardwareError(null);
    if (!navigator.usb) {
      const msg = '[HARDWARE REQUIRED] WebUSB API unavailable in this browser. Open in desktop Chrome/Edge to claim Qualcomm 9008 interface.';
      setHardwareError(msg);
      setHexLogs(prev => [...prev, { time: new Date().toTimeString().slice(0, 8), dir: 'RX', data: 'NO_WEBUSB', desc: msg }]);
      onLogTelemetry?.('warn', msg);
      return;
    }

    setEdlStatus('handshake');
    setEdlProgress(20);
    onLogTelemetry?.('action', 'Opening WebUSB bulk endpoints for Qualcomm 9008 Sahara handshake');

    try {
      const dev = await transport.requestDevice();
      await transport.openAndClaim(dev);
      setIsPhysicalHardware(true);
      setEdlProgress(50);
      await transport.executeSaharaHandshake();
      setEdlProgress(100);
      setEdlStatus('firehose_active');
      onLogTelemetry?.('success', 'Physical Qualcomm 9008 Sahara Handshake completed successfully!');
      setEdlProgress(null);
    } catch (err: any) {
      const msg = err?.message || 'No physical Qualcomm HS-USB QDLoader 9008 (0x05C6:0x9008) device paired.';
      setHardwareError(`[HARDWARE REQUIRED] ${msg}`);
      setIsPhysicalHardware(false);
      setEdlStatus('standby');
      setEdlProgress(null);
      setHexLogs(prev => [
        ...prev,
        {
          time: new Date().toTimeString().slice(0, 8),
          dir: 'RX',
          data: 'ERR_NO_9008_ENDPOINT',
          desc: `[HARDWARE REQUIRED] ${msg}`
        }
      ]);
      onLogTelemetry?.('warn', `Qualcomm 9008 handshake blocked: ${msg}`);
    }
  };

  // Execute Firehose partition recovery flash (requires verified physical EDL session)
  const handleExecuteFirehoseFlash = () => {
    if (!isPhysicalHardware || edlStatus !== 'firehose_active') {
      const msg = '[HARDWARE REQUIRED] Pair a physical Qualcomm 9008 device and complete the Sahara handshake before issuing Firehose block writes.';
      setHardwareError(msg);
      setHexLogs(prev => [...prev, { time: new Date().toTimeString().slice(0, 8), dir: 'RX', data: 'ERR_OFFLINE', desc: msg }]);
      onLogTelemetry?.('warn', msg);
      return;
    }
    const msg = `Firehose physical endpoint active (${programmerFileName}). Use the WebSerial COM Bridge or supply signed firehose XML + rawprogram0 chunks directly to the claimed USB endpoint.`;
    setHardwareError(msg);
    onLogTelemetry?.('info', msg);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-xs text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-2xl border bg-rose-50 text-rose-600 border-rose-200">
              <Cpu className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono uppercase bg-rose-50 text-rose-700 border border-rose-200">
                  Emergency Download (EDL) Mode
                </span>
                <span className="text-xs font-semibold text-blue-600">
                  Qualcomm 9008 Sahara / Firehose Engine
                </span>
              </div>
              <h3 className="text-lg font-bold text-slate-900 mt-1">
                Qualcomm HS-USB QDLoader 9008 Unbrick Client ({selectedProfile.name})
              </h3>
              <p className="text-xs mt-0.5 text-slate-600">
                Hardware testpoint recovery client for hard-bricked Snapdragon devices. Speaks raw Sahara v1/v2 &amp; Firehose XML protocols over WebUSB.
              </p>
            </div>
          </div>

          {/* Connection State Badge & Actions */}
          <div className="flex flex-wrap items-center gap-3">
            <div className={`px-3 py-1.5 rounded-xl border text-xs font-mono font-bold flex items-center gap-2 ${
              edlStatus === 'firehose_active'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : edlStatus === 'handshake'
                ? 'bg-amber-50 border-amber-200 text-amber-700 animate-pulse'
                : 'bg-slate-50 border-slate-200 text-slate-600'
            }`}>
              <span className={`w-2 h-2 rounded-full ${
                edlStatus === 'firehose_active' ? 'bg-emerald-500 animate-ping' : edlStatus === 'handshake' ? 'bg-amber-500' : 'bg-slate-400'
              }`} />
              <span>
                {edlStatus === 'firehose_active' ? 'FIREHOSE ACTIVE (UFS)' : edlStatus === 'handshake' ? 'SAHARA HANDSHAKE...' : 'USB: 0x05C6:0x9008'}
              </span>
            </div>

            {edlStatus === 'standby' ? (
              <button
                onClick={handleStartSaharaHandshake}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Initialize Sahara Handshake</span>
              </button>
            ) : (
              <button
                onClick={handleExecuteFirehoseFlash}
                disabled={edlStatus === 'flashing'}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <HardDrive className={`w-3.5 h-3.5 ${edlStatus === 'flashing' ? 'animate-spin' : ''}`} />
                <span>{edlStatus === 'flashing' ? 'Writing Partitions...' : 'Unbrick Partitions via Firehose'}</span>
              </button>
            )}

            {onOpenSerialBridge && (
              <button
                type="button"
                onClick={onOpenSerialBridge}
                className="px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Cable className="w-3.5 h-3.5" />
                <span>WebSerial COM Bridge</span>
              </button>
            )}
          </div>
        </div>

        {hardwareError && (
          <div className="mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-800 font-mono">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{hardwareError}</span>
          </div>
        )}

        {/* Legal & Safety Compliance Badge */}
        <div className="my-4 p-3 rounded-xl bg-blue-50 border border-blue-200 flex items-start gap-2.5 text-xs text-blue-800">
          <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Open Client Architecture:</strong> PowerStage Pro functions strictly as an open protocol client.
            No proprietary or copyrighted OEM programmer blobs are bundled. Technicians supply their own verified device loader and connect a physical Qualcomm 9008 device over WebUSB.
          </p>
        </div>

        {/* Progress Bar */}
        {edlProgress !== null && (
          <div className="my-4 space-y-1.5 font-mono text-xs">
            <div className="flex justify-between text-rose-700">
              <span>Transmitting Sahara/Firehose data blocks...</span>
              <span className="font-bold">{edlProgress}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-rose-500 via-amber-500 to-emerald-500 transition-all duration-300"
                style={{ width: `${edlProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Hardware Configuration Matrix */}
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          {/* Card 1: Chipset Profile & Programmer Loader Selection */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <span className="font-bold text-slate-900">Qualcomm Chipset &amp; Firehose Loader</span>
              <span className="text-[10px] text-slate-500 font-mono">EDL 9008</span>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-mono text-slate-600 block">Select Target Platform:</label>
              <select
                value={selectedChipset}
                onChange={e => {
                  setSelectedChipset(e.target.value);
                  const found = CHIPSET_PROFILES.find(p => p.id === e.target.value);
                  if (found) setProgrammerFileName(found.loader);
                }}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-900 font-mono text-xs focus:ring-1 focus:ring-rose-500 focus:outline-none"
              >
                {CHIPSET_PROFILES.map(chip => (
                  <option key={chip.id} value={chip.id}>
                    {chip.name} — {chip.storage}
                  </option>
                ))}
              </select>
            </div>

            <div className="pt-2 border-t border-slate-200 space-y-2 font-mono text-[11px]">
              <div className="flex justify-between py-1">
                <span className="text-slate-500">Programmer Loader:</span>
                <span className="text-blue-700 font-bold">{programmerFileName}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500">Storage Controller:</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setMemoryType('ufs')}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                      memoryType === 'ufs' ? 'bg-rose-600 text-white' : 'bg-white border border-slate-200 text-slate-600'
                    }`}
                  >
                    UFS (Modern)
                  </button>
                  <button
                    onClick={() => setMemoryType('emmc')}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                      memoryType === 'emmc' ? 'bg-rose-600 text-white' : 'bg-white border border-slate-200 text-slate-600'
                    }`}
                  >
                    eMMC (Legacy)
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Firehose XML Action Presets */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <span className="font-bold text-slate-900">Firehose RawProgram Operations</span>
              <span className="text-[10px] text-emerald-700 font-mono font-bold">XML v1.0 Protocol</span>
            </div>

            <div className="space-y-2 font-mono text-[11px]">
              <div className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between">
                <div>
                  <div className="font-bold text-slate-900">1. Read GPT Partition Table</div>
                  <div className="text-[10px] text-slate-500">Inspect partition offsets &amp; LUN sectors</div>
                </div>
                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px]">
                  &lt;read /&gt;
                </span>
              </div>

              <div className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between">
                <div>
                  <div className="font-bold text-slate-900">2. Unbrick Boot Partition (boot.img)</div>
                  <div className="text-[10px] text-slate-500">Restore corrupted kernel block on LUN 0</div>
                </div>
                <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px]">
                  &lt;program /&gt;
                </span>
              </div>

              <div className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between">
                <div>
                  <div className="font-bold text-slate-900">3. Reset Hardware Baseband</div>
                  <div className="text-[10px] text-slate-500">Cycle PMIC power lines back to Fastboot</div>
                </div>
                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px]">
                  &lt;power reset /&gt;
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Sahara & Firehose Packet Monitor */}
        <div className="mt-5 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-mono text-[11px] space-y-1.5 max-h-48 overflow-y-auto scrollbar-thin">
          <div className="text-[10px] text-slate-500 uppercase font-bold pb-1 border-b border-slate-200 flex items-center justify-between">
            <span>Sahara / Firehose Low-Level Packet Stream</span>
            <span className="text-blue-600">USB COM BULK ENDPOINT</span>
          </div>

          {hexLogs.length === 0 ? (
            <div className="text-slate-500 py-3 text-center">
              No live 9008 packets captured yet. Pair a Qualcomm EDL device via Initialize Sahara Handshake.
            </div>
          ) : (
            hexLogs.map((log, idx) => (
              <div key={idx} className="space-y-0.5">
                <div className="flex items-center gap-2 text-slate-600 text-[10px]">
                  <span className="text-slate-400">[{log.time}]</span>
                  <span className={`font-bold px-1 rounded text-[9px] ${
                    log.dir === 'TX' ? 'bg-blue-50 text-blue-700 border border-blue-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}>
                    {log.dir}
                  </span>
                  <span className="text-slate-800">{log.desc}</span>
                </div>
                <pre className="text-rose-700 text-[10px] pl-4 font-mono truncate">
                  {log.data}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
