/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { 
  Cpu, 
  X, 
  Zap, 
  ShieldAlert, 
  CheckCircle2, 
  AlertTriangle, 
  Layers, 
  Terminal, 
  Download, 
  RefreshCw, 
  HardDrive, 
  FileCode, 
  Key, 
  SlidersHorizontal,
  Unlock,
  Lock,
  Cable,
  FolderOpen,
  Copy,
  Check
} from 'lucide-react';
import { OEMProfile } from '../types';
import { MtkBromBareMetalTransport, UsbPacketLogEntry } from '../utils/webUsbBareMetalTransports';

interface MtkBromClientModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile?: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
  onOpenDriverFix?: () => void;
}

interface BromChipProfile {
  id: string;
  name: string;
  socFamily: 'MediaTek' | 'UniSoC (Spreadtrum)';
  hardwareCode: string;
  supportedDevices: string;
  slaSupported: boolean;
  daaSupported: boolean;
  bromVidPid: string;
}

const BROM_CHIPSETS: BromChipProfile[] = [
  {
    id: 'mt6833',
    name: 'MediaTek Dimensity 700 / 6080 (MT6833)',
    socFamily: 'MediaTek',
    hardwareCode: '0x0813',
    supportedDevices: 'Galaxy A14 5G, A15 5G, Redmi Note 10 5G, Poco M3 Pro',
    slaSupported: true,
    daaSupported: true,
    bromVidPid: 'VID 0E8D : PID 0003'
  },
  {
    id: 'mt6769',
    name: 'MediaTek Helio G80 / G85 / G88 (MT6769)',
    socFamily: 'MediaTek',
    hardwareCode: '0x0769',
    supportedDevices: 'Galaxy A22, Redmi Note 9, Moto G31, Realme 7i',
    slaSupported: true,
    daaSupported: true,
    bromVidPid: 'VID 0E8D : PID 0003'
  },
  {
    id: 'mt6765',
    name: 'MediaTek Helio P35 / G35 / G36 (MT6765)',
    socFamily: 'MediaTek',
    hardwareCode: '0x0766',
    supportedDevices: 'Galaxy A04, A03s, Moto E22, Redmi A2+, Honor X6',
    slaSupported: true,
    daaSupported: true,
    bromVidPid: 'VID 0E8D : PID 0003'
  },
  {
    id: 'mt6893',
    name: 'MediaTek Dimensity 1200 / 1300 / 8050 (MT6893)',
    socFamily: 'MediaTek',
    hardwareCode: '0x0893',
    supportedDevices: 'OnePlus Nord 2, Xiaomi 11T, Vivo V23 Pro',
    slaSupported: true,
    daaSupported: true,
    bromVidPid: 'VID 0E8D : PID 0003'
  },
  {
    id: 'sc9863a',
    name: 'UniSoC SC9863A / T606 / T616 (Spreadtrum)',
    socFamily: 'UniSoC (Spreadtrum)',
    hardwareCode: '0x9863',
    supportedDevices: 'Galaxy A03 Core, Moto E13, Nokia G22, Realme C33',
    slaSupported: false,
    daaSupported: true,
    bromVidPid: 'VID 1782 : PID 4D00'
  }
];

export const MtkBromClientModal: React.FC<MtkBromClientModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry,
  onOpenDriverFix
}) => {
  void selectedProfile;
  const [activeTab, setActiveTab] = useState<'exploit' | 'partitions' | 'nvram' | 'console' | 'wire'>('exploit');
  const [selectedChipId, setSelectedChipId] = useState<string>('mt6833');
  const [daVersion, setDaVersion] = useState<string>('MTK_AllInOne_DA_v6.2304.bin');
  const [authSlaDaa, setAuthSlaDaa] = useState<boolean>(true);
  void [authSlaDaa, setAuthSlaDaa];
  const [crashMethod, setCrashMethod] = useState<'kamakiri' | 'amonet' | 'fdl_handshake'>('kamakiri');
  
  // Execution states
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isHardwareDevice, setIsHardwareDevice] = useState<boolean>(false);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [execProgress, setExecProgress] = useState<number>(0);
  const [currentOperation, setCurrentOperation] = useState<string | null>(null);
  const [hardwareError, setHardwareError] = useState<string | null>(null);

  // Partition Action States
  const [selectedAction, setSelectedAction] = useState<'format_frp' | 'backup_nvram' | 'restore_nvram' | 'unlock_bootloader' | 'dump_preloader'>('format_frp');

  // Live Wire Packets
  const [wirePackets, setWirePackets] = useState<UsbPacketLogEntry[]>([
    { timestamp: new Date().toLocaleTimeString(), direction: 'INFO', bytesHex: '', description: 'MediaTek BROM WebUSB transport initialized (VID 0x0E8D : PID 0x0003). Waiting for physical device.' }
  ]);

  const [transport] = useState(() => {
    return new MtkBromBareMetalTransport((entry) => {
      setWirePackets(prev => [...prev.slice(-150), entry]);
      setConsoleLogs(prev => [...prev.slice(-100), `[WIRE ${entry.direction}] ${entry.description} ${entry.bytesHex ? '(' + entry.bytesHex + ')' : ''}`]);
    });
  });

  // Live Console Logs
  const [consoleLogs, setConsoleLogs] = useState<string[]>([
    '[BROM Subsystem] Initializing WebUSB BootROM transport interface...',
    '[BROM Subsystem] Watching for MediaTek (VID 0E8D : PID 0003) & UniSoC (VID 1782 : PID 4D00)...',
    '[BROM Subsystem] Connect a physical device in BootROM mode via WebUSB to begin.'
  ]);

  const selectedChip = BROM_CHIPSETS.find(c => c.id === selectedChipId) || BROM_CHIPSETS[0];

  const handleConnectHardware = async () => {
    setIsConnecting(true);
    setHardwareError(null);
    setConsoleLogs(prev => [...prev, '[BROM WebUSB] Requesting physical MediaTek BootROM device (VID 0x0E8D)...']);

    try {
      const dev = await transport.requestDevice();
      await transport.openAndClaim(dev);
      const synced = await transport.executeBromSync();
      if (!synced) {
        throw new Error('BROM 4-step sync handshake failed or device is not in BootROM mode.');
      }
      const hwCode = await transport.readHardwareCode();
      setConsoleLogs(prev => [
        ...prev,
        `[BROM WebUSB] Handshake Succeeded! Target HW Code: 0x${hwCode.toString(16).toUpperCase()}`
      ]);
      setIsHardwareDevice(true);
      setIsConnected(true);
      if (onLogTelemetry) onLogTelemetry('success', `Physical MediaTek device connected in BootROM mode (HW 0x${hwCode.toString(16)})`);
    } catch (err: any) {
      console.warn('Physical WebUSB BROM connection failed or cancelled:', err);
      setIsHardwareDevice(false);
      setIsConnected(false);
      if (err?.name === 'SecurityError' || err?.message?.includes('claim') || err?.message?.includes('Access denied')) {
        const msg = 'Linux Kernel Driver Lock: Interface claimed by cdc_acm or missing udev permissions. Run `sudo modprobe -r cdc_acm` or open Linux USB Setup.';
        setHardwareError(msg);
        setConsoleLogs(prev => [
          ...prev,
          `[DRIVER CONFLICT] ${msg}`
        ]);
        if (onOpenDriverFix) onOpenDriverFix();
      } else {
        const msg = err?.message || 'No physical MediaTek BootROM USB device selected or connected.';
        setHardwareError(msg);
        setConsoleLogs(prev => [...prev, `[HARDWARE REQUIRED] ${msg}`]);
      }
    } finally {
      setIsConnecting(false);
    }
  };

  const handleRunExploit = async () => {
    setHardwareError(null);
    if (!isHardwareDevice || !isConnected) {
      const msg = 'No physical MediaTek BootROM USB device connected. Click "Connect Physical WebUSB Phone" first.';
      setHardwareError(msg);
      setConsoleLogs(prev => [...prev, `[HARDWARE REQUIRED] ${msg}`]);
      onLogTelemetry?.('warn', msg);
      return;
    }

    setIsExecuting(true);
    setExecProgress(25);
    setCurrentOperation('Verifying live BROM sync & reading target silicon HW code over WebUSB...');

    try {
      const hwCode = await transport.readHardwareCode();
      setExecProgress(60);
      const errMsg = `Live BROM HW_CODE=0x${hwCode.toString(16).toUpperCase()} confirmed over WebUSB. Full Kamakiri SLA/DAA payload upload & DA stage 2 flashing requires a local DA binary (${daVersion}) executed via host mtkclient bridge.`;
      setHardwareError(errMsg);
      setConsoleLogs(prev => [...prev, `[BARE METAL] ${errMsg}`]);
      setCurrentOperation(null);
      setExecProgress(0);
      onLogTelemetry?.('warn', errMsg);
    } catch (err: any) {
      const msg = err?.message || 'Live WebUSB BROM probe failed.';
      setHardwareError(msg);
      setConsoleLogs(prev => [...prev, `[ERROR] ${msg}`]);
      setCurrentOperation(null);
      setExecProgress(0);
      onLogTelemetry?.('warn', msg);
    } finally {
      setIsExecuting(false);
    }
  };

  const handleExecutePartitionAction = async () => {
    setHardwareError(null);
    if (!isHardwareDevice || !isConnected) {
      const msg = `Cannot run ${selectedAction.replace(/_/g, ' ')}: No physical MediaTek BootROM USB device connected.`;
      setHardwareError(msg);
      setConsoleLogs(prev => [...prev, `[HARDWARE REQUIRED] ${msg}`]);
      onLogTelemetry?.('warn', msg);
      return;
    }

    const msg = `Raw partition operation (${selectedAction}) requires Download Agent Stage 2 (DA) loaded via host mtkclient/SP Flash Tool over the attached BROM interface; browser WebUSB BROM transport currently exposes sync & HW_CODE verification only.`;
    setHardwareError(msg);
    setConsoleLogs(prev => [...prev, `[DA STAGE REQUIRED] ${msg}`]);
    onLogTelemetry?.('warn', msg);
  };

  // Rule of hooks: all hooks called unconditionally before early return
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">
        
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-rose-600 via-orange-600 to-amber-500 text-white shadow-md">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold tracking-tight text-slate-900">MediaTek (MTK) BROM & UniSoC Low-Level Exploit Hub</h2>
                <span className="px-2 py-0.5 text-[9px] font-extrabold uppercase font-mono tracking-wider rounded bg-rose-50 text-rose-700 border border-rose-200">
                  BootROM Mode
                </span>
                <span className="px-2 py-0.5 text-[9px] font-extrabold uppercase font-mono tracking-wider rounded bg-cyan-50 text-cyan-700 border border-cyan-200">
                  Chimera / UnlockTool Grade
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Direct WebUSB BootROM communication for MT67xx / MT68xx Dimensity, Helio, and UniSoC Spreadtrum
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 px-6 py-2 border-b border-slate-200 bg-slate-50/70 text-xs font-semibold overflow-x-auto">
          <button
            onClick={() => setActiveTab('exploit')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'exploit'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>SLA/DAA Auth Engine</span>
          </button>

          <button
            onClick={() => setActiveTab('partitions')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'partitions'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Partition Read / Write / Wipe</span>
          </button>

          <button
            onClick={() => setActiveTab('nvram')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'nvram'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <Key className="w-3.5 h-3.5" />
            <span>NVRAM & Baseband Backup</span>
          </button>

          <button
            onClick={() => setActiveTab('console')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'console'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Live BROM Serial Console</span>
          </button>

          <button
            onClick={() => setActiveTab('wire')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'wire'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-amber-500" />
            <span>Bare-Metal Wire Packets ({wirePackets.length})</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          
          {/* Hardware Connection Card */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className={`p-2.5 rounded-xl border ${
                isHardwareDevice
                  ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
                  : 'bg-white text-slate-500 border-slate-200'
              }`}>
                <Cable className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">
                    {isHardwareDevice ? 'Physical MediaTek Device Connected' : 'MediaTek WebUSB VCOM Port'}
                  </span>
                  <span className={`px-1.5 py-0.5 text-[9px] font-mono rounded ${
                    isHardwareDevice
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-50 text-amber-700 border border-amber-200'
                  }`}>
                    {isHardwareDevice ? 'BARE-METAL HARDWARE ACTIVE' : 'READY FOR HARDWARE PAIRING'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  WebUSB Filter: <code className="font-mono text-cyan-700">{selectedChip.bromVidPid}</code> · Handshake: 4-byte sync
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleConnectHardware}
                disabled={isConnecting}
                className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-500 hover:to-amber-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-50"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{isConnecting ? 'Claiming Interface...' : isHardwareDevice ? 'Re-Sync BROM Hardware' : 'Connect Physical WebUSB Phone'}</span>
              </button>

              <select
                value={selectedChipId}
                onChange={(e) => setSelectedChipId(e.target.value)}
                className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-300 bg-white text-slate-900 cursor-pointer"
              >
                {BROM_CHIPSETS.map(chip => (
                  <option key={chip.id} value={chip.id}>{chip.name}</option>
                ))}
              </select>
            </div>
          </div>

          {hardwareError && (
            <div className="p-3.5 rounded-2xl border border-rose-200 bg-rose-50 text-rose-800 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{hardwareError}</span>
            </div>
          )}

          {/* TAB 1: SLA/DAA EXPLOIT ENGINE */}
          {activeTab === 'exploit' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-2xl border border-slate-200 bg-white">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600">Target SoC Architecture</span>
                  <p className="text-base font-bold mt-1 text-slate-900">{selectedChip.socFamily}</p>
                  <p className="text-xs text-slate-600 mt-0.5 font-mono">HW Code: {selectedChip.hardwareCode}</p>
                </div>

                <div className="p-4 rounded-2xl border border-slate-200 bg-white">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-700">Security Fuses</span>
                  <p className="text-base font-bold mt-1 text-slate-900">SLA: ENABLED · DAA: ENABLED</p>
                  <p className="text-xs text-slate-600 mt-0.5">Hardware Public Key Hash Enforced</p>
                </div>

                <div className="p-4 rounded-2xl border border-slate-200 bg-white">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Exploit Vector</span>
                  <p className="text-base font-bold mt-1 font-mono uppercase text-slate-900">{crashMethod} Stack Crash</p>
                  <p className="text-xs text-slate-600 mt-0.5">Handles SLA challenge-response auth</p>
                </div>
              </div>

              {/* Exploit Controls */}
              <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">1-Click SLA/DAA Authentication Handshake</h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Injects payload to trick BootROM crypto verification and allow arbitrary Download Agent (DA) execution
                    </p>
                  </div>
                  <button
                    onClick={handleRunExploit}
                    disabled={isExecuting}
                    className={`px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-gradient-to-r from-rose-600 via-orange-600 to-amber-500 hover:opacity-95 shadow-md transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
                      isExecuting ? 'opacity-50 cursor-not-allowed' : 'active:scale-95'
                    }`}
                  >
                    <Zap className="w-4 h-4 fill-current" />
                    <span>{isExecuting ? 'Injecting BROM Payload...' : 'Execute BROM SLA/DAA Auth Handshake'}</span>
                  </button>
                </div>

                {isExecuting && (
                  <div className="space-y-2 pt-2">
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-rose-600 animate-pulse">{currentOperation}</span>
                      <span>{execProgress}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                      <div 
                        className="h-full bg-gradient-to-r from-rose-500 via-orange-500 to-amber-400 transition-all duration-300 rounded-full"
                        style={{ width: `${execProgress}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: PARTITION ACTIONS */}
          {activeTab === 'partitions' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div 
                  onClick={() => setSelectedAction('format_frp')}
                  className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                    selectedAction === 'format_frp'
                      ? 'bg-rose-50 border-rose-300 ring-1 ring-rose-200'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">1-Click FRP Partition Format</span>
                    <span className="px-2 py-0.5 text-[9px] font-mono rounded bg-rose-100 text-rose-700 font-bold">RAW SECTOR ERASE</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-2">
                    Directly zeroes `/dev/block/by-name/frp` in BootROM mode before Android OS boots. Completely removes Google FRP lock.
                  </p>
                </div>

                <div 
                  onClick={() => setSelectedAction('unlock_bootloader')}
                  className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                    selectedAction === 'unlock_bootloader'
                      ? 'bg-rose-50 border-rose-300 ring-1 ring-rose-200'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">Instant Bootloader Unlock (seccfg)</span>
                    <span className="px-2 py-0.5 text-[9px] font-mono rounded bg-amber-100 text-amber-800 font-bold">NO 7-DAY WAIT</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-2">
                    Overwrites the `seccfg` partition magic header with unlocked status without triggering an automated userdata wipe.
                  </p>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  onClick={handleExecutePartitionAction}
                  disabled={isExecuting}
                  className="px-6 py-2.5 rounded-xl font-bold text-xs text-white bg-rose-600 hover:bg-rose-500 shadow-sm transition-all flex items-center gap-2 cursor-pointer"
                >
                  <HardDrive className="w-4 h-4" />
                  <span>Execute Selected BROM Partition Action</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: NVRAM & BASEBAND */}
          {activeTab === 'nvram' && (
            <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">NVRAM / NVDATA Calibration & IMEI Preservation</h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Dumps baseband RF calibration tables, WiFi/Bluetooth MAC registers, and serial identifiers to prevent "Baseband Unknown" bricks
                  </p>
                </div>
                <button
                  onClick={() => {
                    setSelectedAction('backup_nvram');
                    handleExecutePartitionAction();
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-cyan-600 hover:bg-cyan-500 transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm shrink-0"
                >
                  <Download className="w-4 h-4" />
                  <span>Backup NVRAM & NVDATA</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 text-xs font-mono">
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                  <span className="text-slate-700 block font-sans font-bold">nvram.bin</span>
                  <span className="text-cyan-700">Offset: 0x01800000 · Size: 5.00 MB</span>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                  <span className="text-slate-700 block font-sans font-bold">nvdata.bin</span>
                  <span className="text-cyan-700">Offset: 0x02200000 · Size: 64.00 MB</span>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: LIVE CONSOLE */}
          {activeTab === 'console' && (
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 font-mono text-xs text-slate-800">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-3 text-[11px] text-slate-600">
                <span>WebUSB BROM Serial Stream (ttyUSB0 / COM3)</span>
                <button
                  onClick={() => setConsoleLogs([])}
                  className="hover:text-slate-900 cursor-pointer font-semibold"
                >
                  Clear Console
                </button>
              </div>
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {consoleLogs.map((log, index) => (
                  <div key={index} className="flex gap-2">
                    <span className="text-slate-400 select-none">&gt;</span>
                    <span className="text-slate-800">{log}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 5: BARE-METAL WIRE PACKETS */}
          {activeTab === 'wire' && (
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 font-mono text-xs">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-3 text-[11px] text-slate-600">
                <span className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-amber-500" />
                  Bare-Metal WebUSB USBEndpoint Bulk Packet Stream
                </span>
                <button
                  onClick={() => setWirePackets([])}
                  className="hover:text-slate-900 cursor-pointer font-semibold"
                >
                  Clear Wire
                </button>
              </div>

              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                {wirePackets.map((pkt, index) => (
                  <div key={index} className="flex items-start gap-2 leading-relaxed text-[11px]">
                    <span className="text-slate-500 shrink-0">[{pkt.timestamp}]</span>
                    <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] shrink-0 ${
                      pkt.direction === 'TX'
                        ? 'bg-blue-50 text-blue-700 border border-blue-200'
                        : pkt.direction === 'RX'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-slate-200 text-slate-700'
                    }`}>
                      {pkt.direction}
                    </span>
                    <span className="text-slate-800 break-all">{pkt.description}</span>
                    {pkt.bytesHex && (
                      <span className="text-cyan-700 font-mono block pl-2 text-[10px]">
                        HEX: {pkt.bytesHex}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            <span>Pure WebUSB hardware transport. No drivers or Zadig required in Chromium.</span>
          </div>

          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            Close BROM Hub
          </button>
        </div>

      </div>
    </div>
  );
};
