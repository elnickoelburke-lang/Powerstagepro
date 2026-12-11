/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  RotateCcw,
  X,
  AlertTriangle,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Cpu,
  Usb,
  CheckCircle2,
  Copy,
  Check,
  Download,
  RefreshCw,
  Trash2
} from 'lucide-react';
import { OEMProfile } from '../types';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';

export type FactoryResetExecutionVector = 'adb_master_clear' | 'adb_testharness' | 'webusb_fastboot_erase';

interface PowerCoreFactoryResetModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
  onResetPowerCoreState: (options: {
    vector: FactoryResetExecutionVector;
    preserveEsim: boolean;
    wipeExternalMedia: boolean;
    resetLocalWorkstationCache: boolean;
    commandExecuted: string;
    receiptSha256: string;
  }) => void;
}

export const PowerCoreFactoryResetModal: React.FC<PowerCoreFactoryResetModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onResetPowerCoreState
}) => {
  const [vector, setVector] = useState<FactoryResetExecutionVector>('adb_master_clear');
  const [preserveEsim, setPreserveEsim] = useState<boolean>(true);
  const [wipeExternalMedia, setWipeExternalMedia] = useState<boolean>(true);
  const [resetLocalWorkstationCache, setResetLocalWorkstationCache] = useState<boolean>(false);
  const [safetyArmed, setSafetyArmed] = useState<boolean>(false);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [executionLogs, setExecutionLogs] = useState<string[]>([]);
  const [completedReceipt, setCompletedReceipt] = useState<{
    timestamp: string;
    sha256: string;
    usbTransportNote: string;
    hardwareExecuted: boolean;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<boolean>(false);
  const [usbStatusMsg, setUsbStatusMsg] = useState<string>('');
  const [isPairingUsb, setIsPairingUsb] = useState<boolean>(false);

  if (!isOpen) return null;

  const generatedWireCommand = (() => {
    if (vector === 'adb_master_clear') {
      return `adb shell am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE ${wipeExternalMedia ? 'true' : 'false'} --ez android.intent.extra.WIPE_ESIMS ${preserveEsim ? 'false' : 'true'} --es android.intent.extra.REASON "PowerCore_MasterClear"`;
    }
    if (vector === 'adb_testharness') {
      return `adb shell cmd testharness enable`;
    }
    return `fastboot erase userdata && fastboot erase metadata${wipeExternalMedia ? ' && fastboot erase cache' : ''} && fastboot reboot`;
  })();

  const handlePairLiveUsb = async () => {
    setIsPairingUsb(true);
    setUsbStatusMsg('');
    try {
      if (vector === 'webusb_fastboot_erase') {
        const fbInfo = await sharedWebUsbFastboot.connect((msg) => setUsbStatusMsg(msg));
        setUsbStatusMsg(`Bootloader Ready: ${fbInfo.productName} (slot _${fbInfo.variables['current-slot'] || 'a'})`);
      } else {
        const adbInfo = await sharedWebUsbAdb.connectAndAuthenticate((msg) => setUsbStatusMsg(msg));
        setUsbStatusMsg(`ADB Authorized: ${adbInfo.productName} (${adbInfo.serialNumber})`);
      }
    } catch (err: any) {
      setUsbStatusMsg(err?.message || 'USB pairing cancelled or blocked by another driver.');
    } finally {
      setIsPairingUsb(false);
    }
  };

  const handleExecuteFactoryReset = async () => {
    if (!safetyArmed || isExecuting) return;
    setIsExecuting(true);
    setCompletedReceipt(null);
    const logs: string[] = [];
    const pushLog = (line: string) => {
      logs.push(line);
      setExecutionLogs([...logs]);
    };

    pushLog(`[INIT] Factory Reset requested for ${selectedProfile.name} (${selectedProfile.manufacturer}) via ${vector}`);
    pushLog(`[SCOPE] eSIM Preservation = ${preserveEsim ? 'PROTECTED' : 'WIPE_ALL_ESIMS'} | Wipe Media = ${wipeExternalMedia}`);

    let usbNote = 'Workstation state & wire payload prepared (No physical USB handset claimed)';
    let hardwareExecuted = false;

    if (vector === 'webusb_fastboot_erase') {
      try {
        if (!sharedWebUsbFastboot.isConnected()) {
          await sharedWebUsbFastboot.connect((m) => pushLog(`[USB-FB] ${m}`), true);
        }
        if (sharedWebUsbFastboot.isConnected()) {
          const eraseUser = await sharedWebUsbFastboot.command('erase:userdata');
          pushLog(`[USB-FB] erase:userdata -> ${eraseUser.status} ${eraseUser.payload}`);
          const eraseMeta = await sharedWebUsbFastboot.command('erase:metadata');
          pushLog(`[USB-FB] erase:metadata -> ${eraseMeta.status} ${eraseMeta.payload}`);
          if (wipeExternalMedia) {
            const eraseCache = await sharedWebUsbFastboot.command('erase:cache');
            pushLog(`[USB-FB] erase:cache -> ${eraseCache.status} ${eraseCache.payload}`);
          }
          const rebootRes = await sharedWebUsbFastboot.command('reboot');
          pushLog(`[USB-FB] reboot -> ${rebootRes.status} ${rebootRes.payload}`);
          const fbInfo = sharedWebUsbFastboot.getSessionInfo();
          usbNote = `Executed live WebUSB Fastboot wipe on ${fbInfo?.productName || 'Bootloader Target'} (Interface #${fbInfo?.interfaceNumber})`;
          hardwareExecuted = true;
        }
      } catch (err: any) {
        pushLog(`[USB-FB] Hardware Fastboot unavailable (${err?.message || 'not in bootloader mode'}). Resetting PowerCore workstation state only.`);
      }
    } else {
      try {
        if (!sharedWebUsbAdb.isConnected()) {
          await sharedWebUsbAdb.connectAndAuthenticate((m) => pushLog(`[USB-ADB] ${m}`), true);
        }
        if (sharedWebUsbAdb.isConnected()) {
          const shellCmd = vector === 'adb_testharness'
            ? 'cmd testharness enable'
            : `am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE ${wipeExternalMedia ? 'true' : 'false'} --ez android.intent.extra.WIPE_ESIMS ${preserveEsim ? 'false' : 'true'} --es android.intent.extra.REASON "PowerCore_MasterClear"`;
          pushLog(`[USB-ADB] Dispatching live wire command: ${shellCmd}`);
          const stdout = await sharedWebUsbAdb.shell(shellCmd);
          pushLog(`[USB-ADB] Handset response: ${stdout || '(Intent broadcast dispatched cleanly)'}`);
          const adbInfo = sharedWebUsbAdb.getSessionInfo();
          usbNote = `Executed live WebUSB ADB reset on ${adbInfo?.productName || 'Android Handset'} (SN ${adbInfo?.serialNumber || 'USB'})`;
          hardwareExecuted = true;
        } else {
          pushLog(`[INFO] No pre-paired ADB handset active. Click "Pair Live USB Device" above to send directly to physical silicon.`);
        }
      } catch (err: any) {
        pushLog(`[USB-ADB] No active ADB connection (${err?.message || 'unpaired'}). Resetting PowerCore workstation state only.`);
      }
    }

    if (resetLocalWorkstationCache) {
      try {
        localStorage.removeItem('powerstage_custom_wizards');
        localStorage.removeItem('powerstage_expanded_oem_profiles');
        pushLog(`[CACHE] Cleared PowerCore local custom wizard & expanded OEM cache in browser storage.`);
      } catch {
        // ignore storage restrictions
      }
    }

    const timestamp = new Date().toISOString();
    const receiptJson = JSON.stringify({
      event: 'POWERCORE_FACTORY_RESET',
      timestamp,
      targetModel: selectedProfile.name,
      vector,
      hardwareExecuted,
      preserveEsim,
      wipeExternalMedia,
      resetLocalWorkstationCache,
      wireCommand: generatedWireCommand
    });
    const sha256 = await computeSha256Hex(new TextEncoder().encode(receiptJson));

    pushLog(`[SEAL] Audit Receipt SHA-256: ${sha256.slice(0, 24)}… (${hardwareExecuted ? 'HARDWARE_CONFIRMED' : 'WORKSTATION_ONLY'})`);

    setCompletedReceipt({
      timestamp,
      sha256,
      usbTransportNote: usbNote,
      hardwareExecuted
    });

    onResetPowerCoreState({
      vector,
      preserveEsim,
      wipeExternalMedia,
      resetLocalWorkstationCache,
      commandExecuted: generatedWireCommand,
      receiptSha256: sha256
    });

    setSafetyArmed(false);
    setIsExecuting(false);
  };

  const handleDownloadResetReceipt = () => {
    if (!completedReceipt) return;
    const payload = {
      certificate: 'PowerCore Factory Reset & Master Clear Audit Receipt',
      timestamp: completedReceipt.timestamp,
      targetProfile: selectedProfile.name,
      manufacturer: selectedProfile.manufacturer,
      executionVector: vector,
      eSimProtected: preserveEsim,
      externalStorageWiped: wipeExternalMedia,
      workstationCacheCleared: resetLocalWorkstationCache,
      commandDispatched: generatedWireCommand,
      transportStatus: completedReceipt.usbTransportNote,
      sha256Seal: completedReceipt.sha256
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `powercore_factory_reset_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
      <div className="relative w-full max-w-2xl rounded-2xl border border-rose-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-rose-200 bg-rose-50/70">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-rose-100 text-rose-600 border border-rose-200">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
                  PowerCore Factory Reset &amp; Master Clear
                </h2>
                <span className="text-[10px] font-mono font-bold uppercase text-rose-600">
                  DESTRUCTIVE WIPE GATE
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Target: <strong className="text-slate-900">{selectedProfile.name}</strong> · Wipes <code>/data</code> &amp; returns device + PowerCore state to factory OOBE
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-rose-100/80 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs bg-white">
          {/* Execution Vector Selector */}
          <div className="space-y-2">
            <label className="font-bold uppercase tracking-wider text-[11px] text-slate-600 block">
              1. Select Hardware Factory Reset Vector
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setVector('adb_master_clear')}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  vector === 'adb_master_clear'
                    ? 'bg-rose-50 border-rose-500 text-rose-950 ring-1 ring-rose-500/30'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center justify-between font-bold text-slate-900">
                  <span>OS Master Clear</span>
                  <Terminal className="w-3.5 h-3.5 text-rose-600" />
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Standard Android <code>FACTORY_RESET</code> broadcast via RecoverySystem.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setVector('adb_testharness')}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  vector === 'adb_testharness'
                    ? 'bg-rose-50 border-rose-500 text-rose-950 ring-1 ring-rose-500/30'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center justify-between font-bold text-slate-900">
                  <span>TestHarness Wipe</span>
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Factory resets <code>/data</code> while keeping workstation ADB RSA keys authorized!
                </p>
              </button>

              <button
                type="button"
                onClick={() => setVector('webusb_fastboot_erase')}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  vector === 'webusb_fastboot_erase'
                    ? 'bg-rose-50 border-rose-500 text-rose-950 ring-1 ring-rose-500/30'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center justify-between font-bold text-slate-900">
                  <span>Fastboot Erase (`-w`)</span>
                  <Usb className="w-3.5 h-3.5 text-cyan-600" />
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Bootloader WebUSB bulk-OUT <code>erase:userdata</code> + <code>erase:metadata</code>.
                </p>
              </button>
            </div>
          </div>

          {/* Wipe Protection & Scope Toggles */}
          <div className="space-y-2">
            <label className="font-bold uppercase tracking-wider text-[11px] text-slate-600 block">
              2. Partition &amp; Workstation Reset Scope
            </label>

            <label className="flex items-center justify-between p-3 rounded-xl border bg-slate-50 border-slate-200 cursor-pointer hover:bg-slate-100/70 transition">
              <div>
                <span className="font-bold text-slate-900 block">Preserve Provisioned Corporate eSIM (`eUICC`) Profiles</span>
                <span className="text-[11px] text-slate-600">Prevents erasing carrier LPA subscriptions on soldered eUICC chip</span>
              </div>
              <input
                type="checkbox"
                checked={preserveEsim}
                onChange={e => setPreserveEsim(e.target.checked)}
                className="accent-emerald-600 w-4 h-4"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-xl border bg-slate-50 border-slate-200 cursor-pointer hover:bg-slate-100/70 transition">
              <div>
                <span className="font-bold text-slate-900 block">Wipe Shared Internal Media (`/data/media/0` / `/sdcard`)</span>
                <span className="text-[11px] text-slate-600">Destroys all user photos, downloads, and residual APK staging files</span>
              </div>
              <input
                type="checkbox"
                checked={wipeExternalMedia}
                onChange={e => setWipeExternalMedia(e.target.checked)}
                className="accent-rose-600 w-4 h-4"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-xl border bg-slate-50 border-slate-200 cursor-pointer hover:bg-slate-100/70 transition">
              <div>
                <span className="font-bold text-slate-900 block">Also Clear PowerCore Workstation Custom Cache</span>
                <span className="text-[11px] text-slate-600">Resets saved custom wizard package lists &amp; expanded profiles to factory defaults</span>
              </div>
              <input
                type="checkbox"
                checked={resetLocalWorkstationCache}
                onChange={e => setResetLocalWorkstationCache(e.target.checked)}
                className="accent-rose-600 w-4 h-4"
              />
            </label>
          </div>

          {/* Live Hardware Connection & Wire Command Preview */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="space-y-0.5 min-w-0">
                <div className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Usb className="w-3.5 h-3.5 text-cyan-600" />
                  <span>
                    {vector === 'webusb_fastboot_erase'
                      ? sharedWebUsbFastboot.isConnected()
                        ? `Fastboot Connected: ${sharedWebUsbFastboot.getSessionInfo()?.productName}`
                        : 'No Bootloader Fastboot Device Paired'
                      : sharedWebUsbAdb.isConnected()
                        ? `ADB Connected: ${sharedWebUsbAdb.getSessionInfo()?.productName} (${sharedWebUsbAdb.getSessionInfo()?.serialNumber})`
                        : 'No Live ADB Phone Paired (Workstation Fallback Ready)'}
                  </span>
                </div>
                {usbStatusMsg && (
                  <div className="text-[11px] font-mono text-cyan-700 truncate">{usbStatusMsg}</div>
                )}
              </div>
              <button
                type="button"
                disabled={isPairingUsb}
                onClick={handlePairLiveUsb}
                className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 text-white font-bold text-[11px] flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Usb className="w-3.5 h-3.5" />
                <span>{isPairingUsb ? 'Pairing USB...' : 'Pair Live USB Device'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono text-slate-600">
              <span>Wire Protocol Payload</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(generatedWireCommand);
                  setCopiedCmd(true);
                  setTimeout(() => setCopiedCmd(false), 2000);
                }}
                className="text-cyan-700 hover:underline flex items-center gap-1 cursor-pointer font-semibold"
              >
                {copiedCmd ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCmd ? 'Copied' : 'Copy Command'}</span>
              </button>
            </div>
            <pre className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-rose-700 whitespace-pre-wrap break-all">
              {generatedWireCommand}
            </pre>
          </div>

          {/* Live Execution Console */}
          {executionLogs.length > 0 && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] space-y-1 max-h-36 overflow-y-auto">
              {executionLogs.map((line, i) => (
                <div key={i} className="text-slate-700">
                  {line}
                </div>
              ))}
            </div>
          )}

          {/* Completed Receipt Banner */}
          {completedReceipt && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="font-bold text-emerald-700 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {completedReceipt.hardwareExecuted
                      ? 'Hardware Wipe Dispatched over USB — Receipt Sealed'
                      : 'Workstation Target Reset Complete (No Physical USB Claimed)'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-700">{completedReceipt.usbTransportNote}</div>
                <div className="text-[11px] font-mono text-slate-600 break-all">
                  SHA-256 Audit Seal: {completedReceipt.sha256.slice(0, 32)}…
                </div>
              </div>
              <button
                type="button"
                onClick={handleDownloadResetReceipt}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Receipt</span>
              </button>
            </div>
          )}

          {/* Safety Interlock Arming */}
          <label className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
            safetyArmed
              ? 'bg-rose-50 border-rose-500 text-rose-900'
              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-rose-50/40'
          }`}>
            <input
              type="checkbox"
              checked={safetyArmed}
              onChange={e => setSafetyArmed(e.target.checked)}
              className="accent-rose-600 w-4 h-4"
            />
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-semibold">
              Arm Destructive Safety Interlock: I confirm FRP/Knox pre-checks are clear and authorize irreversible user-data wipe.
            </span>
          </label>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer transition"
          >
            Close
          </button>

          <button
            type="button"
            disabled={!safetyArmed || isExecuting}
            onClick={handleExecuteFactoryReset}
            className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer transition shadow-sm"
          >
            {isExecuting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Executing Master Clear...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4" />
                <span>Execute PowerCore Factory Reset</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
