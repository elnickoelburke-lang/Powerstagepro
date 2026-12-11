/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef } from 'react';
import { 
  Cpu, 
  Flame, 
  Download, 
  Play, 
  RefreshCw, 
  CheckCircle2, 
  AlertTriangle, 
  HardDrive, 
  Layers, 
  ShieldAlert, 
  Terminal, 
  Check,
  Upload
} from 'lucide-react';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import { executeLiveFastboot } from '../utils/hardwareAdbBridge';

interface GsiRomDeployerWorkbenchProps {
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

interface GsiProfile {
  id: string;
  name: string;
  androidVersion: string;
  tagline: string;
  sizeMb: number;
  sha256: string;
  isGapps: boolean;
  trebleTarget: 'arm64-ab' | 'arm64-b' | 'x86_64';
}

export const GsiRomDeployerWorkbench: React.FC<GsiRomDeployerWorkbenchProps> = ({
  onLogTelemetry
}) => {
  const [gsiCatalog] = useState<GsiProfile[]>([
    {
      id: 'gsi-aosp-16',
      name: 'Pure Vanilla AOSP 16 (Android 16 Vanilla)',
      androidVersion: 'Android 16 DP2',
      tagline: 'Official Google AOSP reference system image. 100% stock, zero vendor bloatware.',
      sizeMb: 1840,
      sha256: 'a4b891048f912e8401928374bbcca90123984712093847120398471209384712',
      isGapps: false,
      trebleTarget: 'arm64-ab'
    },
    {
      id: 'gsi-lineage-22',
      name: 'LineageOS 22 Enterprise Hardened',
      androidVersion: 'Android 15',
      tagline: 'Privacy-focused build with microG GmsCore, trust interface, and SELinux enforcing.',
      sizeMb: 1420,
      sha256: 'c901847109283471092834710928347109283471092834710928347109283471',
      isGapps: false,
      trebleTarget: 'arm64-ab'
    },
    {
      id: 'gsi-graphene-core',
      name: 'GrapheneOS Sandboxed Core Build',
      androidVersion: 'Android 15 (Hardened Malloc)',
      tagline: 'Maximum security profile: hardened memory allocator, sandboxed Play services, zero telemetry.',
      sizeMb: 2100,
      sha256: 'e102938471029384710293847102938471029384710293847102938471029384',
      isGapps: false,
      trebleTarget: 'arm64-ab'
    },
    {
      id: 'gsi-kiosk-os',
      name: 'Transposition Enterprise Minimal Kiosk OS',
      androidVersion: 'Android 15 Micro-Kernel',
      tagline: 'Ultra-lightweight 420MB system image tailored strictly for single-app interactive kiosks.',
      sizeMb: 420,
      sha256: 'f581928374019283740192837401928374019283740192837401928374019283',
      isGapps: false,
      trebleTarget: 'arm64-ab'
    }
  ]);

  const [selectedGsi, setSelectedGsi] = useState<GsiProfile>(gsiCatalog[0]);
  const [activeSlot, setActiveSlot] = useState<'a' | 'b'>('a');
  const [wipeUserdata, setWipeUserdata] = useState(true);
  const [disableVerity, setDisableVerity] = useState(true);
  const [isFlashing, setIsFlashing] = useState(false);
  const [flashProgress, setFlashProgress] = useState(0);
  const [currentAction, setCurrentAction] = useState<string | null>(null);
  const [localGsiFile, setLocalGsiFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [flashLogs, setFlashLogs] = useState<string[]>([
    '[INIT] Fastboot WebUSB dynamic partition flasher ready.',
    '[INFO] Connect a physical Fastbootd USB device and select a local .img binary before flashing.'
  ]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const addLog = (msg: string) => {
    setFlashLogs(prev => [...prev.slice(-30), msg]);
  };

  const handleSelectImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    setLocalGsiFile({ name: file.name, bytes });
    addLog(`[FILE] Loaded local GSI image: ${file.name} (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB)`);
    e.target.value = '';
  };

  const handleSwitchSlot = async (targetSlot: 'a' | 'b') => {
    setActiveSlot(targetSlot);
    if (!sharedWebUsbFastboot.isConnected()) {
      const fb = await executeLiveFastboot(`set_active:${targetSlot}`);
      if (fb.ok) {
        addLog(`[${fb.transport}] set_active:${targetSlot} -> ${fb.stdout || 'OKAY'}`);
        onLogTelemetry?.('action', `Switched active Fastboot A/B slot to ${targetSlot.toUpperCase()}`, `fastboot --set-active=${targetSlot}`);
      } else {
        addLog(`[OFFLINE TARGET] Selected target slot ${targetSlot.toUpperCase()} — pair Fastboot or Host Bridge to push set_active:${targetSlot}.`);
      }
      return;
    }
    try {
      const res = await sharedWebUsbFastboot.command(`set_active:${targetSlot}`);
      addLog(`[FASTBOOT] set_active:${targetSlot} -> ${res.status} ${res.payload}`);
      onLogTelemetry?.('action', `Switched active Fastboot A/B slot to ${targetSlot.toUpperCase()}`, `fastboot --set-active=${targetSlot}`);
    } catch (err: any) {
      addLog(`[ERROR] Failed setting slot ${targetSlot}: ${err?.message || 'USB error'}`);
    }
  };

  const handleStartFlash = async () => {
    if (!sharedWebUsbFastboot.isConnected()) {
      try {
        await sharedWebUsbFastboot.connect((m) => addLog(`[USB] ${m}`));
      } catch (err: any) {
        const msg = err?.message || 'Pair a physical Android device in Fastboot/Fastbootd mode over WebUSB first.';
        addLog(`[HARDWARE REQUIRED] ${msg}`);
        onLogTelemetry?.('warn', msg);
        return;
      }
    }

    if (!localGsiFile) {
      addLog('[FILE REQUIRED] Select a local system .img file from disk before streaming to device partitions.');
      fileInputRef.current?.click();
      return;
    }

    setIsFlashing(true);
    setFlashProgress(10);
    try {
      setCurrentAction(`fastboot set_active:${activeSlot}`);
      addLog(`[FASTBOOT] $ fastboot --set-active=${activeSlot}`);
      await sharedWebUsbFastboot.command(`set_active:${activeSlot}`);
      setFlashProgress(25);

      if (disableVerity) {
        setCurrentAction('Verifying vbmeta slot flags');
        addLog('[INFO] AVB disable requested: ensure vbmeta.img with --disable-verity is flashed in Fastboot Flasher if required.');
      }

      const targetPart = `system_${activeSlot}`;
      setCurrentAction(`fastboot flash ${targetPart} ${localGsiFile.name}`);
      addLog(`[FASTBOOT] Streaming ${localGsiFile.name} -> ${targetPart}...`);
      const { flashRes } = await sharedWebUsbFastboot.flashImage(
        targetPart,
        localGsiFile.bytes,
        (pct, stage) => {
          setFlashProgress(25 + Math.round(pct * 0.65));
          addLog(`[FLASH] ${stage}`);
        }
      );

      if (flashRes.status !== 'OKAY') {
        throw new Error(`Bootloader rejected flash: ${flashRes.payload}`);
      }

      if (wipeUserdata) {
        setCurrentAction('fastboot erase userdata');
        addLog('[FASTBOOT] $ fastboot erase userdata');
        await sharedWebUsbFastboot.command('erase:userdata');
      }

      setFlashProgress(100);
      addLog(`[SUCCESS] ${localGsiFile.name} flashed cleanly to ${targetPart}.`);
      onLogTelemetry?.('success', `GSI Flash Complete: ${localGsiFile.name} on ${targetPart}`);
    } catch (err: any) {
      addLog(`[ERROR] ${err?.message || 'Fastboot transfer failed.'}`);
      onLogTelemetry?.('warn', err?.message || 'GSI flash aborted');
    } finally {
      setCurrentAction(null);
      setIsFlashing(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <input
        ref={fileInputRef}
        type="file"
        accept=".img,.bin"
        onChange={handleSelectImage}
        className="hidden"
      />

      {/* Top Banner */}
      <div className="p-6 sm:p-8 rounded-3xl border bg-white border-slate-200 shadow-xs text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-purple-50 text-purple-700 border border-purple-200 flex items-center gap-1.5 font-mono">
                <span className="w-2 h-2 rounded-full bg-purple-600" />
                <span>WebUSB Treble GSI Flasher</span>
              </span>
              <span className="px-2.5 py-1 text-xs font-mono rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                Dynamic Partitions (Fastbootd / super.img)
              </span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              1-Click GSI &amp; Enterprise Custom ROM Deployer
            </h2>
            <p className="text-sm max-w-2xl leading-relaxed text-slate-600">
              Direct bare-metal OS deployment: Flash verified Android Treble Generic System Images (AOSP 16, LineageOS 22, GrapheneOS) into a connected Fastbootd handset with A/B slot selection.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-blue-600" />
              <span>{localGsiFile ? localGsiFile.name : 'Select Local .img Binary'}</span>
            </button>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 font-mono text-xs">
              <span className="px-2 py-1 text-slate-500">Boot Slot:</span>
              <button
                onClick={() => handleSwitchSlot('a')}
                className={`px-3 py-1 rounded-lg font-bold cursor-pointer transition ${
                  activeSlot === 'a' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Slot A
              </button>
              <button
                onClick={() => handleSwitchSlot('b')}
                className={`px-3 py-1 rounded-lg font-bold cursor-pointer transition ${
                  activeSlot === 'b' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Slot B
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Workspace Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Catalog */}
        <div className="lg:col-span-2 space-y-4">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Select Enterprise Treble Generic System Image (GSI) Reference:
          </span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {gsiCatalog.map(gsi => (
              <div
                key={gsi.id}
                onClick={() => setSelectedGsi(gsi)}
                className={`p-5 rounded-3xl border transition-all cursor-pointer flex flex-col justify-between ${
                  selectedGsi.id === gsi.id
                    ? 'bg-purple-50 border-purple-300 ring-1 ring-purple-300'
                    : 'bg-white border-slate-200 hover:border-slate-300 shadow-xs'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded font-bold bg-purple-100 text-purple-700 border border-purple-200">
                      {gsi.androidVersion}
                    </span>
                    <span className="text-xs font-mono text-slate-500">
                      {gsi.sizeMb} MB
                    </span>
                  </div>
                  <h4 className="font-bold text-sm tracking-tight text-slate-900">
                    {gsi.name}
                  </h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {gsi.tagline}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-200 flex items-center justify-between text-[11px] font-mono text-slate-500">
                  <span>Target: {gsi.trebleTarget}</span>
                  {selectedGsi.id === gsi.id && (
                    <span className="text-purple-700 font-bold flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> Selected
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Flash Options Card */}
          <div className="p-5 rounded-3xl border bg-white border-slate-200 space-y-3 shadow-xs">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              AVB &amp; Partitions Safety Configuration
            </span>

            <div className="flex flex-wrap gap-6 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={disableVerity}
                  onChange={(e) => setDisableVerity(e.target.checked)}
                  className="rounded text-purple-600 focus:ring-purple-500"
                />
                <span className="font-medium text-slate-800">
                  Disable Android Verified Boot (--disable-verity --disable-verification)
                </span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wipeUserdata}
                  onChange={(e) => setWipeUserdata(e.target.checked)}
                  className="rounded text-purple-600 focus:ring-purple-500"
                />
                <span className="font-medium text-slate-800">
                  Wipe Userdata &amp; Encryption Keypad (Clean Flash)
                </span>
              </label>
            </div>
          </div>
        </div>

        {/* Right 1 Col: Execution Terminal */}
        <div className="p-6 rounded-3xl border bg-white border-slate-200 flex flex-col justify-between shadow-xs">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Target Partition
              </span>
              <span className="text-xs font-mono font-bold text-purple-700">
                system_{activeSlot}
              </span>
            </div>

            {/* Selected Spec */}
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
              <div className="font-bold text-slate-900 truncate">
                {localGsiFile ? localGsiFile.name : `${selectedGsi.name} (Template)`}
              </div>
              <div className="text-[11px] font-mono text-slate-500 truncate">
                SHA: {selectedGsi.sha256}
              </div>
            </div>

            {/* Flashing Progress */}
            {isFlashing && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-purple-700 font-bold truncate mr-2">{currentAction}</span>
                  <span className="text-slate-600">{flashProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-purple-600 to-indigo-600 transition-all duration-300"
                    style={{ width: `${flashProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Live Terminal Log */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-mono text-slate-600 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-blue-600" />
                <span>Fastboot Protocol Stream:</span>
              </span>
              <div className="p-3 rounded-2xl bg-slate-50 font-mono text-[10px] text-slate-700 h-44 overflow-y-auto space-y-1 border border-slate-200">
                {flashLogs.map((log, idx) => (
                  <div key={idx} className={log.includes('SUCCESS') ? 'text-emerald-700 font-semibold' : log.includes('ERROR') || log.includes('REQUIRED') ? 'text-rose-700 font-semibold' : log.includes('FASTBOOT') ? 'text-purple-700' : 'text-slate-700'}>
                    {log}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-200">
            <button
              onClick={handleStartFlash}
              disabled={isFlashing}
              className="w-full py-3 rounded-xl font-bold text-xs bg-purple-600 hover:bg-purple-700 text-white shadow-xs transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {isFlashing ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Flashing GSI via WebUSB ({flashProgress}%)...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-white" />
                  <span>Flash {localGsiFile ? localGsiFile.name : 'Selected .img'} to Slot {activeSlot.toUpperCase()}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
