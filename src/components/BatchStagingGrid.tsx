/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import type { OEMProfile } from '../types';
import type { AssetLabelDeviceData } from './AssetLabelGeneratorModal';
import {
  Zap,
  Terminal,
  Usb,
  Download,
  Check,
  RefreshCw,
  Barcode,
  Printer,
  CheckCircle2,
  XCircle,
  Clock,
  FileSpreadsheet,
} from 'lucide-react';
import {
  downloadBlob,
  generateMultiDeviceShellScript,
  StagingRecipeConfig,
} from '../utils/stagingRecipeExporter';
import { saveVaultRecord, STORES } from '../utils/indexedDbManager';
import { WebUsbAdbTransport } from '../utils/webUsbAdbTransport';
import { ANDROID_VENDOR_IDS } from '../utils/webAdbProtocol';
import {
  loadActiveManifestSnapshot,
  lookupManifestDevice,
  recordStagingRunReceipt,
  STAGING_RUN_RECORDED_EVENT,
} from '../utils/autoStagePipeline';
import {
  buildAdbCommandsFromBlueprint,
  loadActiveUemBlueprint,
} from '../utils/uemSuperSuiteEngine';
import type { ManifestDeviceRow } from '../utils/manifestSpreadsheet';
import { WorkbenchIllustrationCard } from './WorkbenchIllustrationCard';

export interface HubPortDevice {
  port: number;
  serial: string;
  imei?: string;
  connected: boolean;
  model: string;
  manufacturer: string;
  batteryLevel: number;
  bootState: 'oobe' | 'home' | 'fastboot' | 'recovery';
  status: 'idle' | 'staging' | 'completed' | 'error';
  progress: number;
  lastLatencyMs?: number;
  errorMessage?: string;
  manifestRow?: ManifestDeviceRow | null;
}

interface BatchStagingGridProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    message: string,
    command?: string
  ) => void;
  onNavigateTab?: (tab: string) => void;
  onOpenLabelModal?: (device: AssetLabelDeviceData) => void;
}

export const BatchStagingGrid: React.FC<BatchStagingGridProps> = ({
  selectedProfile,
  onLogTelemetry,
  onNavigateTab,
  onOpenLabelModal,
}) => {
  const [ports, setPorts] = useState<HubPortDevice[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState<boolean>(false);
  const [filterMode, setFilterMode] = useState<'all' | 'connected' | 'oobe' | 'completed' | 'error'>('all');
  const [liveUsbCount, setLiveUsbCount] = useState<number>(0);
  const [applyActiveUemBlueprint, setApplyActiveUemBlueprint] = useState<boolean>(true);
  const [activeBlueprintName, setActiveBlueprintName] = useState<string>(
    () => loadActiveUemBlueprint().blueprintName
  );
  const [manifestTotal, setManifestTotal] = useState<number>(
    () => loadActiveManifestSnapshot()?.rows.length ?? 0
  );

  // Barcode Wedge Scanner state
  const [wedgeArmed, setWedgeArmed] = useState<boolean>(false);
  const [scanInput, setScanInput] = useState<string>('');
  const [scannedUnit, setScannedUnit] = useState<{
    code: string;
    manifestName: string | null;
    device: ManifestDeviceRow | null;
    matchedPort: number | null;
  } | null>(null);
  const [isLoggingScanned, setIsLoggingScanned] = useState<boolean>(false);

  const [batchLogs, setBatchLogs] = useState<string[]>([
    `[${new Date().toLocaleTimeString()}] Traffic-Light 16-Port Hub ready. Connect handsets over USB or arm the Barcode Wedge to reconcile against your manifest.`,
  ]);

  const liveTransportMapRef = useRef<Map<number, { transport: WebUsbAdbTransport; rawDevice: unknown }>>(
    new Map()
  );
  const wedgeBufferRef = useRef<string>('');
  const wedgeLastKeyAtRef = useRef<number>(0);

  const refreshLocalContext = useCallback(() => {
    setManifestTotal(loadActiveManifestSnapshot()?.rows.length ?? 0);
    setActiveBlueprintName(loadActiveUemBlueprint().blueprintName);
  }, []);

  useEffect(() => {
    refreshLocalContext();
    window.addEventListener('focus', refreshLocalContext);
    window.addEventListener(STAGING_RUN_RECORDED_EVENT, refreshLocalContext);
    return () => {
      window.removeEventListener('focus', refreshLocalContext);
      window.removeEventListener(STAGING_RUN_RECORDED_EVENT, refreshLocalContext);
    };
  }, [refreshLocalContext]);

  const bindPairedUsbDevices = async (promptUser: boolean) => {
    const usb = (
      navigator as unknown as {
        usb?: {
          getDevices: () => Promise<Array<{ serialNumber?: string; productName?: string; manufacturerName?: string; vendorId?: number }>>;
          requestDevice: (opts: { filters: Array<Record<string, number>> }) => Promise<{ serialNumber?: string; productName?: string; manufacturerName?: string; vendorId?: number }>;
        };
      }
    ).usb;
    if (!usb) {
      setBatchLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] WebUSB unavailable in this browser. Open in Chrome or Edge.`,
        ...prev,
      ]);
      return;
    }
    try {
      let devices = await usb.getDevices();
      if (promptUser) {
        const { requestUsbDeviceSafe } = await import('../utils/hardwarePolicyGuard');
        const vendorFilters = ANDROID_VENDOR_IDS.map((v) => ({ vendorId: v.vendorId }));
        const picked = await requestUsbDeviceSafe(usb, {
          filters: [
            { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 },
            ...vendorFilters,
          ],
        });
        if (picked && !devices.some((d) => d === picked)) {
          devices = [picked, ...devices];
        }
      }

      if (devices.length === 0) {
        setPorts([]);
        setLiveUsbCount(0);
        liveTransportMapRef.current.clear();
        if (promptUser) {
          setBatchLogs((prev) => [
            `[${new Date().toLocaleTimeString()}] No WebUSB handset paired.`,
            ...prev,
          ]);
        }
        return;
      }

      liveTransportMapRef.current.clear();
      const nextPorts: HubPortDevice[] = devices.slice(0, 16).map((rawDev, idx) => {
        const portNum = idx + 1;
        const t = new WebUsbAdbTransport();
        liveTransportMapRef.current.set(portNum, { transport: t, rawDevice: rawDev });
        const vidHex = typeof rawDev?.vendorId === 'number' ? rawDev.vendorId.toString(16) : '0000';
        const serial = rawDev?.serialNumber || `USB-${vidHex}`;
        const hit = lookupManifestDevice(serial);
        return {
          port: portNum,
          serial,
          imei: hit?.device.imei,
          connected: true,
          model: hit?.device.deviceModel || rawDev?.productName || 'Live USB Android Handset',
          manufacturer: rawDev?.manufacturerName || `VID 0x${vidHex}`,
          batteryLevel: 0,
          bootState: 'oobe',
          status: 'idle',
          progress: 0,
          manifestRow: hit?.device ?? null,
        };
      });
      setPorts(nextPorts);
      setLiveUsbCount(nextPorts.length);
      setBatchLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] Bound ${nextPorts.length} physical WebUSB handset(s) into Traffic-Light Matrix.`,
        ...prev,
      ]);
    } catch (err: unknown) {
      const { formatHardwarePolicyError } = await import('../utils/hardwarePolicyGuard');
      const msg = formatHardwarePolicyError(err, 'WebUSB');
      setBatchLogs((prev) => [`[${new Date().toLocaleTimeString()}] USB pairing note: ${msg}`, ...prev]);
    }
  };

  useEffect(() => {
    void bindPairedUsbDevices(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleBarcodeLookup = useCallback(
    (rawCode: string) => {
      const clean = rawCode.trim();
      if (!clean) return;
      const hit = lookupManifestDevice(clean);
      const normNeedle = clean.toUpperCase();
      const matchingPort = ports.find(
        (p) =>
          p.serial.toUpperCase() === normNeedle ||
          (p.imei && p.imei.toUpperCase() === normNeedle)
      );

      setScannedUnit({
        code: clean,
        manifestName: hit?.manifestName ?? null,
        device: hit?.device ?? null,
        matchedPort: matchingPort?.port ?? null,
      });

      setBatchLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] [BARCODE] ${clean}${
          hit ? ` -> Manifest Row #${hit.device.rowNumber} (${hit.device.deviceModel})` : ' -> Not in active manifest'
        }${matchingPort ? ` · Port ${matchingPort.port}` : ''}`,
        ...prev,
      ]);

      onLogTelemetry?.(
        hit ? 'success' : 'info',
        `Barcode wedge scanned ${clean}${hit ? ` (Matched Row #${hit.device.rowNumber})` : ''}`
      );
    },
    [ports, onLogTelemetry]
  );

  // Global HID Keyboard-Wedge Scanner Listener when armed
  useEffect(() => {
    if (!wedgeArmed) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        return;
      }

      const now = Date.now();
      if (now - wedgeLastKeyAtRef.current > 250) {
        wedgeBufferRef.current = '';
      }
      wedgeLastKeyAtRef.current = now;

      if (e.key === 'Enter') {
        const scanned = wedgeBufferRef.current.trim();
        wedgeBufferRef.current = '';
        if (scanned.length >= 4) {
          e.preventDefault();
          setScanInput(scanned);
          handleBarcodeLookup(scanned);
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        wedgeBufferRef.current += e.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [wedgeArmed, handleBarcodeLookup]);

  const handleMarkScannedStatus = async (status: 'completed' | 'failed') => {
    if (!scannedUnit) return;
    setIsLoggingScanned(true);
    try {
      const serial = scannedUnit.device?.serialNumber || scannedUnit.code;
      const imei = scannedUnit.device?.imei;
      const model = scannedUnit.device?.deviceModel || selectedProfile.name;
      await recordStagingRunReceipt({
        deviceSerial: serial,
        deviceModel: model,
        profileId: selectedProfile.id,
        method: 'barcode_wedge_bench',
        transport: 'WEBUSB_ADB',
        status,
        durationMs: status === 'completed' ? 40 : 120,
        verificationOutput:
          status === 'completed'
            ? `SETUP=1 PROV=1${imei ? ` IMEI=${imei}` : ''} (Barcode Bench Pass)`
            : `ERR: Rework flagged via barcode bench${imei ? ` IMEI=${imei}` : ''}`,
        operator: 'barcode-wedge-bench',
      });
      setBatchLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] [${status === 'completed' ? 'SUCCESS' : 'ERROR'}] Recorded ${serial} as ${status.toUpperCase()} in Shift & Manifest Ledger.`,
        ...prev,
      ]);
      onLogTelemetry?.(
        status === 'completed' ? 'success' : 'warn',
        `Scanned unit ${serial} marked ${status.toUpperCase()}`
      );
    } finally {
      setIsLoggingScanned(false);
    }
  };

  const connectedCount = ports.filter((p) => p.connected).length;
  const oobeCount = ports.filter((p) => p.connected && p.bootState === 'oobe' && p.status !== 'completed').length;
  const completedCount = ports.filter((p) => p.status === 'completed' || p.bootState === 'home').length;
  const errorCount = ports.filter((p) => p.status === 'error').length;

  // Stage individual port (WebUSB ADB + Optional Active UEM Blueprint + Signed Manifest Sync)
  const stagePortInternal = async (portNum: number) => {
    const portObj = ports.find((p) => p.port === portNum);
    if (!portObj || !portObj.connected) return;
    const bound = liveTransportMapRef.current.get(portNum);

    if (!bound) {
      setPorts((prev) =>
        prev.map((p) =>
          p.port === portNum
            ? {
                ...p,
                status: 'error',
                progress: 0,
                errorMessage: 'No physical WebUSB transport bound to this port.',
              }
            : p
        )
      );
      return;
    }

    setPorts((prev) =>
      prev.map((p) =>
        p.port === portNum ? { ...p, status: 'staging', progress: 20, errorMessage: undefined } : p
      )
    );

    const t0 = performance.now();
    let realSerial = portObj.serial;
    let realModel = portObj.model;
    let realImei = portObj.imei || '';
    let realBattery = portObj.batteryLevel;

    try {
      if (!bound.transport.isConnected()) {
        await bound.transport.connectAndAuthenticate(
          (m) => setBatchLogs((prev) => [`[Port ${portNum} USB] ${m}`, ...prev]),
          false,
          bound.rawDevice
        );
      }

      try {
        const probeOut = await bound.transport.shell(
          'echo "S=$(getprop ro.serialno)"; echo "M=$(getprop ro.product.model)"; echo "I=$(getprop gsm.imei1)"; dumpsys battery | grep level'
        );
        const sMatch = probeOut.match(/S=([^\r\n]+)/);
        if (sMatch && sMatch[1].trim() && sMatch[1].trim() !== 'unknown') {
          realSerial = sMatch[1].trim();
        }
        const mMatch = probeOut.match(/M=([^\r\n]+)/);
        if (mMatch && mMatch[1].trim()) realModel = mMatch[1].trim();
        const iMatch = probeOut.match(/I=([^\r\n]+)/);
        if (iMatch && iMatch[1].trim()) realImei = iMatch[1].trim();
        const bMatch = probeOut.match(/level:\s*(\d+)/i);
        if (bMatch) realBattery = parseInt(bMatch[1], 10);
      } catch {
        // Non-fatal probe failure; proceed to provisioning sequence
      }

      const manifestHit =
        lookupManifestDevice(realSerial) || (realImei ? lookupManifestDevice(realImei) : null);

      setPorts((prev) =>
        prev.map((p) =>
          p.port === portNum
            ? {
                ...p,
                progress: 60,
                serial: manifestHit?.device.serialNumber || realSerial,
                imei: manifestHit?.device.imei || realImei,
                model: manifestHit?.device.deviceModel || realModel,
                batteryLevel: realBattery,
                manifestRow: manifestHit?.device ?? p.manifestRow,
              }
            : p
        )
      );

      const res = await bound.transport.runProvisioningCompletionSequence([
        selectedProfile.setupPackage,
      ]);

      const bp = loadActiveUemBlueprint();
      if (applyActiveUemBlueprint) {
        const uemCmds = buildAdbCommandsFromBlueprint(bp);
        for (const cmd of uemCmds) {
          await bound.transport.shell(cmd);
        }
      }

      const totalDurationMs = Math.max(Math.round(res.durationMs), Math.round(performance.now() - t0));
      const canonicalSerial = manifestHit?.device.serialNumber || realSerial;
      const canonicalModel = manifestHit?.device.deviceModel || realModel;

      await recordStagingRunReceipt({
        deviceSerial: canonicalSerial,
        deviceModel: canonicalModel,
        profileId: selectedProfile.id,
        method: applyActiveUemBlueprint ? 'batch_hub_day0_uem' : 'batch_hub_day0',
        transport: 'WEBUSB_ADB',
        status: 'completed',
        durationMs: totalDurationMs,
        verificationOutput: [
          'SETUP=1 PROV=1',
          applyActiveUemBlueprint ? `UEM_BP=${bp.blueprintName}` : '',
          realImei ? `IMEI=${realImei}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        operator: '16-port-hub',
      });

      setPorts((prev) =>
        prev.map((p) =>
          p.port === portNum
            ? {
                ...p,
                serial: canonicalSerial,
                model: canonicalModel,
                status: 'completed',
                bootState: 'home',
                progress: 100,
                lastLatencyMs: totalDurationMs,
              }
            : p
        )
      );
      setBatchLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] [SUCCESS] Port ${portNum} (${canonicalSerial}) staged in ${totalDurationMs}ms & synced to Manifest.`,
        ...prev,
      ]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'USB ADB auth or provisioning failed';
      await recordStagingRunReceipt({
        deviceSerial: realSerial,
        deviceModel: realModel,
        profileId: selectedProfile.id,
        method: 'batch_hub_day0',
        transport: 'WEBUSB_ADB',
        status: 'failed',
        durationMs: Math.round(performance.now() - t0),
        verificationOutput: `ERR: ${msg}${realImei ? ` IMEI=${realImei}` : ''}`,
        operator: '16-port-hub',
      });
      setPorts((prev) =>
        prev.map((p) =>
          p.port === portNum
            ? {
                ...p,
                status: 'error',
                progress: 0,
                errorMessage: msg,
              }
            : p
        )
      );
      setBatchLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] [Port ${portNum} ERROR] ${msg}`,
        ...prev,
      ]);
    }
  };

  const handleExecuteBatchStaging = async () => {
    if (isBatchRunning) return;
    setIsBatchRunning(true);

    const timestamp = new Date().toLocaleTimeString();
    setBatchLogs((prev) => [
      `[${timestamp}] >>> INITIATING PARALLEL BATCH STAGING (${oobeCount} pending ports) <<<`,
      ...prev,
    ]);

    onLogTelemetry?.(
      'action',
      `Initiated 16-Port Batch Staging on ${oobeCount} pending devices`,
      'batch_stage_all'
    );

    const targets = ports.filter((p) => p.connected && p.bootState === 'oobe');
    await Promise.all(targets.map((p) => stagePortInternal(p.port)));

    setBatchLogs((prev) => [
      `[${new Date().toLocaleTimeString()}] [SUCCESS] Batch pass complete across ${targets.length} port(s).`,
      ...prev,
    ]);

    try {
      await saveVaultRecord(STORES.BATCH_LOGS, {
        id: `batch-${Date.now()}`,
        timestamp: Date.now(),
        isoDate: new Date().toISOString(),
        deviceModel: `${targets.length} Endpoints (${liveUsbCount} Live USB)`,
        manufacturer: 'Multi-OEM Fleet',
        status: 'COMPLETED',
        details: `Batch staging completed for ${targets.length} ports (${liveUsbCount} bound to live WebUSB).`,
      });
    } catch {
      // IndexedDB fallback
    }

    setIsBatchRunning(false);
  };

  const handleExportScript = () => {
    const config: StagingRecipeConfig = {
      profileName: selectedProfile.name,
      manufacturer: selectedProfile.manufacturer,
      targetPackage: selectedProfile.setupPackage,
      launcherPackage: selectedProfile.launcherPackage,
      isKioskMode: false,
      lockTaskPackages: [selectedProfile.launcherPackage, 'com.powerstage.agent'],
      grantedPermissions: [
        'android.permission.WRITE_SECURE_SETTINGS',
        'android.permission.PACKAGE_USAGE_STATS',
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.READ_LOGS',
      ],
      disableKeyguard: true,
      disableStatusBar: false,
      deviceOwnerComponent: 'com.powerstage.agent/.AdminReceiver',
    };
    const script = generateMultiDeviceShellScript(config);
    downloadBlob(script, `batch_staging_16port_${Date.now()}.sh`, 'text/x-shellscript');
  };

  const filteredPorts = ports.filter((p) => {
    if (filterMode === 'connected') return p.connected;
    if (filterMode === 'oobe') return p.connected && p.bootState === 'oobe' && p.status !== 'completed';
    if (filterMode === 'completed') return p.status === 'completed' || p.bootState === 'home';
    if (filterMode === 'error') return p.status === 'error';
    return true;
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Top Banner: Traffic-Light Hub Command */}
      <div className="p-5 sm:p-7 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm space-y-5 transition-colors">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                16-Port Warehouse Bench Matrix
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                {connectedCount} Bound USB
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                {completedCount} Passed
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-semibold">
                {oobeCount} Pending
              </span>
              {errorCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-rose-700 dark:text-rose-400 font-semibold">
                    {errorCount} Failed
                  </span>
                </>
              )}
            </div>

            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Traffic-Light Multi-Port Hub &amp; Barcode Bench
            </h2>
            <p className="text-sm max-w-2xl leading-relaxed text-slate-600 dark:text-slate-400">
              Stage up to 16 USB handsets in parallel, auto-apply your active Multi-UEM Blueprint, check units off your CSV/Excel manifest via USB or HID barcode scanner, and print 2&quot; thermal labels in 1 click.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void bindPairedUsbDevices(true)}
              className="px-3.5 py-2.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-all flex items-center gap-2 cursor-pointer shadow-sm whitespace-nowrap shrink-0"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>Bind Live USB Phone</span>
            </button>

            <button
              type="button"
              onClick={handleExportScript}
              className="px-3.5 py-2.5 rounded-xl text-xs font-semibold border transition-all flex items-center gap-2 cursor-pointer bg-slate-100 dark:bg-slate-950 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export .sh Script</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExecuteBatchStaging()}
              disabled={isBatchRunning || oobeCount === 0}
              className="px-4 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all flex items-center gap-2 cursor-pointer bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-45 text-white whitespace-nowrap shrink-0"
            >
              {isBatchRunning ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Staging {oobeCount} Ports...</span>
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4" />
                  <span>Stage All Connected ({oobeCount})</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Barcode Wedge + Manifest Sync & UEM Blueprint Bar */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-6 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setWedgeArmed((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                wedgeArmed
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Barcode className="w-4 h-4" />
              <span>{wedgeArmed ? 'Barcode Wedge Armed' : 'Arm Barcode Wedge'}</span>
            </button>

            <input
              type="text"
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleBarcodeLookup(scanInput);
                }
              }}
              placeholder="Scan IMEI / Serial & press Enter..."
              className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          <div className="lg:col-span-6 flex flex-wrap items-center justify-between lg:justify-end gap-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 select-none">
              <input
                type="checkbox"
                checked={applyActiveUemBlueprint}
                onChange={(e) => setApplyActiveUemBlueprint(e.target.checked)}
                className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
              />
              <span>
                Push UEM Blueprint (<strong className="font-mono text-slate-900 dark:text-slate-100">{activeBlueprintName}</strong>)
              </span>
            </label>

            <button
              type="button"
              onClick={() => onNavigateTab?.('warehouse-hud')}
              className="text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span className="font-mono tabular-nums">
                {manifestTotal > 0 ? `Manifest: ${manifestTotal} synced` : 'Load CSV/Excel Manifest'}
              </span>
            </button>
          </div>
        </div>

        {/* Active Scanned Barcode Result Strip */}
        {scannedUnit && (
          <div className="p-4 rounded-2xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                Scanned Unit: {scannedUnit.code}
                {scannedUnit.matchedPort && (
                  <span className="ml-2 text-blue-700 dark:text-blue-400">· Matched USB Port {scannedUnit.matchedPort}</span>
                )}
              </div>
              <div className="text-slate-600 dark:text-slate-400">
                {scannedUnit.device
                  ? `Manifest "${scannedUnit.manifestName}" · Row #${scannedUnit.device.rowNumber} · ${scannedUnit.device.deviceModel}${
                      scannedUnit.device.batchCode ? ` · Batch ${scannedUnit.device.batchCode}` : ''
                    }`
                  : 'Unit not found in loaded manifest (ready for direct serial logging).'}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isLoggingScanned}
                onClick={() => void handleMarkScannedStatus('completed')}
                className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                Mark Pass
              </button>
              <button
                type="button"
                disabled={isLoggingScanned}
                onClick={() => void handleMarkScannedStatus('failed')}
                className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                Mark Fail
              </button>
              {onOpenLabelModal && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenLabelModal({
                      serial: scannedUnit.device?.serialNumber || scannedUnit.code,
                      imei1: scannedUnit.device?.imei,
                      model: scannedUnit.device?.deviceModel || selectedProfile.name,
                      grade: 'A+',
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Label</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Filter Bar */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {[
              { id: 'all', label: `All (${ports.length})` },
              { id: 'completed', label: `Passed (${completedCount})` },
              { id: 'oobe', label: `Pending (${oobeCount})` },
              { id: 'error', label: `Failed (${errorCount})` },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id as typeof filterMode)}
                className={`px-3 py-1.5 rounded-lg font-semibold border transition cursor-pointer font-mono tabular-nums whitespace-nowrap ${
                  filterMode === f.id
                    ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                    : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            Live WebUSB Bulk Endpoints: {liveUsbCount}
          </div>
        </div>
      </div>

      {/* Traffic-Light USB Port Matrix */}
      {filteredPorts.length === 0 ? (
        <div className="p-6 sm:p-8 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 shadow-sm transition-colors">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-7 space-y-2.5">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                <Usb className="w-4 h-4" />
                <span>USB Hub Bay Standby</span>
              </div>
              <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                No Matching USB Hub Ports Active
              </div>
              <p className="text-xs sm:text-sm leading-relaxed">
                Attach Android handsets to your 16-port USB hub with USB Debugging enabled and click{' '}
                <strong className="text-slate-900 dark:text-slate-200">Bind Live USB Phone</strong> above, or arm the Barcode Wedge to scan incoming boxes against your manifest.
              </p>
            </div>
            <div className="lg:col-span-5">
              <WorkbenchIllustrationCard illustrationId="warehouse_fleet" compact={true} />
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {filteredPorts.map((port) => {
            const isHighlighted =
              scannedUnit !== null &&
              (scannedUnit.matchedPort === port.port ||
                scannedUnit.code.toUpperCase() === port.serial.toUpperCase());

            const headerStyles =
              port.status === 'error'
                ? 'bg-rose-700 text-white'
                : port.status === 'completed' || port.bootState === 'home'
                ? 'bg-emerald-700 text-white'
                : port.status === 'staging'
                ? 'bg-blue-600 text-white'
                : 'bg-amber-600 text-white';

            const statusText =
              port.status === 'error'
                ? 'FAILED'
                : port.status === 'completed' || port.bootState === 'home'
                ? 'PASSED'
                : port.status === 'staging'
                ? 'STAGING'
                : 'PENDING OOBE';

            return (
              <div
                key={port.port}
                className={`rounded-2xl border overflow-hidden bg-white dark:bg-slate-900 shadow-sm flex flex-col justify-between transition ${
                  isHighlighted
                    ? 'border-blue-600 ring-2 ring-blue-500/30'
                    : port.status === 'error'
                    ? 'border-rose-300 dark:border-rose-800'
                    : port.status === 'completed' || port.bootState === 'home'
                    ? 'border-emerald-300 dark:border-emerald-800'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                {/* Traffic-Light Top Status Header */}
                <div className={`px-4 py-2 flex items-center justify-between text-xs font-mono font-bold ${headerStyles}`}>
                  <span>PORT {String(port.port).padStart(2, '0')}</span>
                  <span className="inline-flex items-center gap-1">
                    {port.status === 'error' && <XCircle className="w-3.5 h-3.5" />}
                    {(port.status === 'completed' || port.bootState === 'home') && (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    {port.status === 'staging' && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                    {port.status === 'idle' && port.bootState === 'oobe' && <Clock className="w-3.5 h-3.5" />}
                    <span>{statusText}</span>
                  </span>
                </div>

                {/* Port Details Body */}
                <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">{port.model}</div>
                    <div className="text-xs font-mono text-slate-700 dark:text-slate-300 truncate">{port.serial}</div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>{port.manufacturer}</span>
                      <span>{port.batteryLevel > 0 ? `${port.batteryLevel}% batt` : 'ADB Ready'}</span>
                    </div>

                    {port.manifestRow && (
                      <div className="pt-1 text-[11px] font-mono text-blue-700 dark:text-blue-400">
                        Manifest Row #{port.manifestRow.rowNumber}
                        {port.manifestRow.batchCode ? ` · ${port.manifestRow.batchCode}` : ''}
                      </div>
                    )}

                    {port.status === 'staging' && (
                      <div className="pt-1 space-y-1">
                        <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-blue-600 transition-all duration-300"
                            style={{ width: `${port.progress}%` }}
                          />
                        </div>
                        <div className="text-[10px] text-blue-700 dark:text-blue-400 font-mono text-right tabular-nums">
                          {port.progress}%
                        </div>
                      </div>
                    )}

                    {port.errorMessage && (
                      <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 text-[11px] font-mono text-rose-800 dark:text-rose-300">
                        {port.errorMessage}
                      </div>
                    )}

                    {port.lastLatencyMs !== undefined && (
                      <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 flex items-center gap-1 tabular-nums">
                        <Check className="w-3.5 h-3.5" />
                        <span>Staged in {port.lastLatencyMs}ms</span>
                      </div>
                    )}
                  </div>

                  {/* Port Card Footer Actions */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void stagePortInternal(port.port)}
                      disabled={port.status === 'staging' || isBatchRunning}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer flex-1 flex items-center justify-center gap-1 whitespace-nowrap ${
                        port.bootState === 'home' || port.status === 'completed'
                          ? 'bg-slate-100 dark:bg-slate-950 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700'
                          : 'bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white'
                      }`}
                    >
                      <Zap className="w-3 h-3" />
                      <span>{port.bootState === 'home' ? 'Re-Stage' : 'Stage Port'}</span>
                    </button>

                    {onOpenLabelModal && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenLabelModal({
                            serial: port.serial,
                            imei1: port.imei,
                            model: port.model,
                            batteryHealth: port.batteryLevel > 0 ? port.batteryLevel : undefined,
                            grade: port.status === 'error' ? 'REWORK' : 'A+',
                          })
                        }
                        className="p-1.5 rounded-lg text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-950 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 cursor-pointer"
                        title="Print 2-inch Asset Label for this port"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {onNavigateTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab('terminal')}
                        className="p-1.5 rounded-lg text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-950 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 cursor-pointer"
                        title="Open ADB Shell for this port"
                      >
                        <Terminal className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Batch Console Stream */}
      <div className="p-5 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm transition-colors">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Batch Staging Console Stream</h3>
          </div>
          <button
            type="button"
            onClick={() => setBatchLogs([])}
            className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 font-mono text-xs cursor-pointer"
          >
            Clear Log
          </button>
        </div>

        <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 font-mono text-xs text-slate-700 dark:text-slate-300 space-y-1.5 max-h-48 overflow-y-auto">
          {batchLogs.map((log, idx) => (
            <div key={idx} className="leading-relaxed">
              {log.includes('[SUCCESS]') ? (
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{log}</span>
              ) : log.includes('ERROR') ? (
                <span className="text-rose-700 dark:text-rose-400 font-semibold">{log}</span>
              ) : log.includes('[BARCODE]') || log.includes('INITIATING') ? (
                <span className="text-blue-700 dark:text-blue-400 font-semibold">{log}</span>
              ) : (
                <span>{log}</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
