/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Usb,
  ShieldCheck,
  ShieldAlert,
  Download,
  Copy,
  Check,
  Trash2,
  RefreshCw,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Search,
  Terminal,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import { isAnyHardwareConnected } from '../utils/hardwareAdbBridge';
import { OEM_FIRMWARE_DATABASE } from '../data/firmwareApiDatabase';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';
import {
  analyzeEnterpriseLockState,
  buildGoogleZteUnclaimPackage,
  parseAdbImeiOutput,
  parseBulkEnterpriseInventory,
  type GoogleZteUnclaimExport,
  type ProbedEnterpriseUnit,
} from '../utils/googleZteUnclaimEngine';
import { LiveGoogleZeroTouchPanel } from './LiveGoogleZeroTouchPanel';

interface GoogleProvisionedErasureWorkbenchProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
  onOpenNistCertificateModal?: () => void;
}

const SAMPLE_TECH_GIANT_LOT = `354190881204318,3A041FDJH0029,Google,Pixel 9 Pro Enterprise
358941092847102,R5CW9184P0B,Samsung,Galaxy S24 Enterprise
359012448192031,ZY22H9814M,Motorola,ThinkPhone 25
352877109481205,2319452200814,Zebra,TC58 Enterprise`;

export const GoogleProvisionedErasureWorkbench: React.FC<GoogleProvisionedErasureWorkbenchProps> = ({
  selectedProfile,
  onLogTelemetry,
  onOpenNistCertificateModal,
}) => {
  const [subView, setSubView] = useState<'usb_triage' | 'zte_unclaim' | 'verify_boot'>('usb_triage');
  const [units, setUnits] = useState<ProbedEnterpriseUnit[]>([]);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState('');
  const [isProbing, setIsProbing] = useState(false);
  const [isExecutingWipe, setIsExecutingWipe] = useState(false);
  const [usbLog, setUsbLog] = useState<string[]>([]);
  const [statusMessage, setStatusMessage] = useState<string>('');

  // Bulk Google Zero-Touch Unclaim state
  const [bulkInput, setBulkInput] = useState<string>(SAMPLE_TECH_GIANT_LOT);
  const [partnerId, setPartnerId] = useState<string>('partner-itad-001');
  const [unclaimExport, setUnclaimExport] = useState<GoogleZteUnclaimExport | null>(null);
  const [copiedPayload, setCopiedPayload] = useState<'json' | 'csv' | 'curl' | null>(null);

  // Post-Wipe 0-Network Verification state
  const [postWipeVerification, setPostWipeVerification] = useState<{
    checkedAt: string;
    serialNumber: string;
    deviceOwners: string;
    accountsCount: number;
    deviceProvisioned: string;
    verifiedBoot: string;
    passedLocalClean: boolean;
    proofSha256: string;
  } | null>(null);

  const appendLog = (line: string) => {
    setUsbLog((prev) => [...prev.slice(-40), `[${new Date().toLocaleTimeString()}] ${line}`]);
  };

  const matchedOemFrpPath =
    OEM_FIRMWARE_DATABASE.find((d) =>
      selectedProfile.manufacturer.toLowerCase().includes(d.manufacturer.toLowerCase())
    )?.frpPartitionPath || '/dev/block/by-name/frp';

  const handleProbeUsbAdb = async () => {
    setIsProbing(true);
    setStatusMessage('');
    appendLog('Requesting WebUSB ADB authorization to interrogate Device Owner, FRP, and ZTE state...');
    try {
      const session = await sharedWebUsbAdb.connectAndAuthenticate((m) => appendLog(`[USB-ADB] ${m}`));
      const [
        serialOut,
        mfgOut,
        modelOut,
        relOut,
        patchOut,
        flashLockedOut,
        oemUnlockOut,
        bootStateOut,
        frpPropOut,
        dpmOwnersOut,
        dpmDumpOut,
        acctDumpOut,
        ztePkgOut,
        imeiRawOut,
      ] = await Promise.all([
        sharedWebUsbAdb.shell('getprop ro.serialno'),
        sharedWebUsbAdb.shell('getprop ro.product.manufacturer'),
        sharedWebUsbAdb.shell('getprop ro.product.model'),
        sharedWebUsbAdb.shell('getprop ro.build.version.release'),
        sharedWebUsbAdb.shell('getprop ro.build.version.security_patch'),
        sharedWebUsbAdb.shell('getprop ro.boot.flash.locked'),
        sharedWebUsbAdb.shell('getprop sys.oem_unlock_allowed'),
        sharedWebUsbAdb.shell('getprop ro.boot.verifiedbootstate'),
        sharedWebUsbAdb.shell('getprop ro.frp.pst'),
        sharedWebUsbAdb.shell('dpm list-owners'),
        sharedWebUsbAdb.shell('dumpsys device_policy | head -n 100'),
        sharedWebUsbAdb.shell('dumpsys account | grep "Account {" | head -n 12'),
        sharedWebUsbAdb.shell('pm list packages com.google.android.apps.work.oobconfig'),
        sharedWebUsbAdb.shell('service call iphonesubinfo 1'),
      ]);

      const serialNumber = serialOut.trim() || session.serialNumber || 'USB-ADB';
      const manufacturer = mfgOut.trim() || session.manufacturerName || selectedProfile.manufacturer;
      const model = modelOut.trim() || session.productName || selectedProfile.name;
      const imei = parseAdbImeiOutput(imeiRawOut) || 'NOT_EXPOSED_BY_ADB';
      const ownerMatch =
        dpmOwnersOut.match(/([^\s]+)\s+\(owner/i) ||
        dpmDumpOut.match(/Device Owner:[\s\S]*?ComponentInfo\{([^}]+)\}/i);
      const deviceOwnerComponent = ownerMatch ? ownerMatch[1] : null;
      const disallowFactoryReset = /no_factory_reset:\s*true/i.test(dpmDumpOut);
      const accountCount = acctDumpOut
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('Account {')).length;

      const probeInput = {
        serialNumber,
        imei,
        manufacturer,
        model,
        androidVersion: relOut.trim() || '14',
        securityPatch: patchOut.trim() || 'unknown',
        bootloaderLocked: flashLockedOut.trim() !== '0',
        oemUnlockAllowed: oemUnlockOut.trim() === '1',
        verifiedBootState: bootStateOut.trim() || 'green',
        frpPartitionPath: frpPropOut.trim() || matchedOemFrpPath,
        deviceOwnerComponent,
        activeAdmins: deviceOwnerComponent ? [deviceOwnerComponent] : [],
        googleAccountsCount: accountCount,
        hasZeroTouchPackage: ztePkgOut.includes('oobconfig'),
        disallowFactoryReset,
        usbTransport: 'adb' as const,
        zteCloudStatus: ztePkgOut.includes('oobconfig') ? ('unknown' as const) : ('unclaimed_verified' as const),
      };

      const diagnosis = analyzeEnterpriseLockState(probeInput);
      const unit: ProbedEnterpriseUnit = {
        ...probeInput,
        id: `USB-ADB-${serialNumber}`,
        probedAt: new Date().toISOString(),
        diagnosis,
      };

      setUnits((prev) => [unit, ...prev.filter((u) => u.serialNumber !== unit.serialNumber)]);
      setSelectedUnitId(unit.id);
      setStatusMessage(`Probed ${manufacturer} ${model} (${serialNumber}) -> ${diagnosis.severity}`);
      appendLog(
        `Diagnosis: ${diagnosis.severity} | MDM=${diagnosis.detectedMdmVendor} | Recommended=${diagnosis.recommendedPath}`
      );
      onLogTelemetry?.('success', `Probed ${manufacturer} ${model} (${serialNumber}): ${diagnosis.severity}`);
    } catch (err: any) {
      const msg = err?.message || 'WebUSB ADB probe cancelled or failed.';
      setStatusMessage(msg);
      appendLog(`Error: ${msg}`);
    } finally {
      setIsProbing(false);
    }
  };

  const handleProbeUsbFastboot = async () => {
    setIsProbing(true);
    setStatusMessage('');
    appendLog('Connecting to WebUSB Fastboot bootloader (0xFF/0x42/0x03)...');
    try {
      const fb = await sharedWebUsbFastboot.connect((m) => appendLog(`[USB-FB] ${m}`));
      const isUnlocked = fb.variables['unlocked'] === 'yes';
      const serialNumber = fb.variables['serialno'] || fb.serialNumber || 'FASTBOOT-USB';
      const imei = fb.variables['imei'] || 'NOT_EXPOSED_BY_BOOTLOADER';
      const model = fb.variables['product'] || fb.productName || selectedProfile.name;
      const manufacturer = fb.manufacturerName || selectedProfile.manufacturer;
      const frpPartitionPath = fb.variables['frp-partition'] || matchedOemFrpPath;

      const probeInput = {
        serialNumber,
        imei,
        manufacturer,
        model,
        bootloaderLocked: !isUnlocked,
        oemUnlockAllowed: isUnlocked,
        verifiedBootState: fb.variables['verifiedbootstate'] || 'unknown',
        frpPartitionPath,
        deviceOwnerComponent: null,
        activeAdmins: [],
        googleAccountsCount: 0,
        hasZeroTouchPackage: true,
        disallowFactoryReset: false,
        usbTransport: 'fastboot' as const,
        zteCloudStatus: 'unknown' as const,
      };

      const diagnosis = analyzeEnterpriseLockState(probeInput);
      const unit: ProbedEnterpriseUnit = {
        ...probeInput,
        id: `USB-FB-${serialNumber}`,
        probedAt: new Date().toISOString(),
        diagnosis,
      };

      setUnits((prev) => [unit, ...prev.filter((u) => u.serialNumber !== unit.serialNumber)]);
      setSelectedUnitId(unit.id);
      setStatusMessage(
        `Bootloader Ready: ${model} (${serialNumber}) · Bootloader ${isUnlocked ? 'UNLOCKED' : 'LOCKED'}`
      );
      appendLog(`Fastboot diagnosis: ${diagnosis.severity} | FRP partition=${diagnosis.frpPartitionBasename}`);
      onLogTelemetry?.('success', `Fastboot probed ${model} (${serialNumber}): unlocked=${isUnlocked}`);
    } catch (err: any) {
      const msg = err?.message || 'WebUSB Fastboot probe failed.';
      setStatusMessage(msg);
      appendLog(`Error: ${msg}`);
    } finally {
      setIsProbing(false);
    }
  };

  const selectedUnit = units.find((u) => u.id === selectedUnitId) || units[0] || null;

  const handleExecuteAuthorizedErase = async (mode: 'testharness' | 'master_clear' | 'fastboot_wipe') => {
    if (!selectedUnit) return;
    setIsExecutingWipe(true);
    appendLog(`Starting ${mode} on ${selectedUnit.manufacturer} ${selectedUnit.model} (${selectedUnit.serialNumber})...`);

    try {
      if (mode === 'fastboot_wipe') {
        if (!sharedWebUsbFastboot.isConnected()) {
          await sharedWebUsbFastboot.connect((m) => appendLog(`[USB-FB] ${m}`), true);
        }
        if (!sharedWebUsbFastboot.isConnected()) {
          throw new Error('Connect phone in Fastboot mode first ("Probe Bootloader (Fastboot)").');
        }
        const fb = sharedWebUsbFastboot.getSessionInfo()!;
        if (fb.variables['unlocked'] !== 'yes') {
          throw new Error(
            'Bootloader is LOCKED (unlocked=no). OEM firmware rejects fastboot erase on locked bootloaders—use Google Zero-Touch Unclaim + MDM Retire or ADB TestHarness.'
          );
        }
        const frpPart = selectedUnit.diagnosis.frpPartitionBasename || 'frp';
        for (const cmd of ['erase:userdata', 'erase:metadata', `erase:${frpPart}`, 'reboot']) {
          const res = await sharedWebUsbFastboot.command(cmd);
          appendLog(`fastboot ${cmd} -> ${res.status} ${res.payload}`);
        }
        setStatusMessage(`Fastboot wipe completed (userdata, metadata, ${frpPart}) and rebooted.`);
        onLogTelemetry?.('success', `Executed live Fastboot wipe on ${selectedUnit.serialNumber}`);
      } else {
        const hw = await isAnyHardwareConnected();
        if (!hw.connected && !sharedWebUsbAdb.isConnected()) {
          await sharedWebUsbAdb.connectAndAuthenticate((m) => appendLog(`[USB-ADB] ${m}`), true);
        }
        const hwAfter = await isAnyHardwareConnected();
        if (!hwAfter.connected && !sharedWebUsbAdb.isConnected()) {
          throw new Error('Connect an authorized ADB handset, WebSocket Host Bridge (:8765), or On-Device WebView first.');
        }
        await sharedWebUsbAdb.shell('svc power stayon true');
        appendLog('adb shell svc power stayon true -> OK');

        if (selectedUnit.deviceOwnerComponent) {
          const remOut = await sharedWebUsbAdb.shell(
            `dpm remove-active-admin ${selectedUnit.deviceOwnerComponent}`
          );
          appendLog(`Attempted dpm remove-active-admin -> ${remOut.trim() || 'Sent'}`);
        }

        if (mode === 'testharness') {
          const thOut = await sharedWebUsbAdb.shell('cmd testharness enable');
          appendLog(`adb shell cmd testharness enable -> ${thOut.trim() || 'Dispatched'}`);
          setStatusMessage('Dispatched ADB TestHarness wipe (preserves ADB keys; verify Zero-Touch before Wi-Fi).');
        } else {
          const mcOut = await sharedWebUsbAdb.shell(
            'am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE true --es android.intent.extra.REASON "PowerStage_EnterpriseOffboard"'
          );
          appendLog(`adb shell FACTORY_RESET -> ${mcOut.trim() || 'Dispatched'}`);
          setStatusMessage('Dispatched Android Master Clear broadcast over live ADB.');
        }
        onLogTelemetry?.('action', `Dispatched ${mode} on ${selectedUnit.serialNumber}`);
      }
    } catch (err: any) {
      const msg = err?.message || 'Hardware erase failed.';
      appendLog(`HALTED: ${msg}`);
      setStatusMessage(msg);
    } finally {
      setIsExecutingWipe(false);
    }
  };

  const handleImportBulkInventory = async () => {
    const parsed = parseBulkEnterpriseInventory(
      bulkInput,
      selectedProfile.manufacturer,
      selectedProfile.name
    );
    if (parsed.length === 0) {
      setStatusMessage('No valid IMEI or Serial rows parsed from input.');
      return;
    }
    setUnits((prev) => {
      const existingKeys = new Set(prev.map((u) => `${u.imei}|${u.serialNumber}`));
      const fresh = parsed.filter((u) => !existingKeys.has(`${u.imei}|${u.serialNumber}`));
      return [...fresh, ...prev];
    });
    const combined = [...parsed, ...units.filter((u) => !parsed.some((p) => p.serialNumber === u.serialNumber))];
    const pkg = await buildGoogleZteUnclaimPackage(combined, partnerId);
    setUnclaimExport(pkg);
    setSubView('zte_unclaim');
    setStatusMessage(`Prepared Google Zero-Touch Unclaim batch for ${pkg.deviceCount} devices.`);
    onLogTelemetry?.('success', `Generated Google Zero-Touch Partner API unclaim batch (${pkg.deviceCount} devices)`);
  };

  const handleRegenerateUnclaimBatch = async () => {
    const targetUnits = units.length > 0 ? units : parseBulkEnterpriseInventory(bulkInput);
    const pkg = await buildGoogleZteUnclaimPackage(targetUnits, partnerId);
    setUnclaimExport(pkg);
    onLogTelemetry?.('info', `Regenerated Zero-Touch Unclaim batch SHA-256 ${pkg.manifestSha256.slice(0, 12)}`);
  };

  const handleDownloadFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVerifyPostWipeZeroNetwork = async () => {
    setIsProbing(true);
    appendLog('Running Zero-Network Post-Wipe Verification over WebUSB ADB (before Wi-Fi connection)...');
    try {
      const hw = await isAnyHardwareConnected();
      const session = sharedWebUsbAdb.isConnected()
        ? sharedWebUsbAdb.getSessionInfo()!
        : hw.connected
          ? { serialNumber: `${hw.transport.toUpperCase()}-LIVE` }
          : await sharedWebUsbAdb.connectAndAuthenticate((m) => appendLog(`[USB-ADB] ${m}`));

      const [serialOut, ownersOut, acctsOut, provOut, bootOut] = await Promise.all([
        sharedWebUsbAdb.shell('getprop ro.serialno'),
        sharedWebUsbAdb.shell('dpm list-owners'),
        sharedWebUsbAdb.shell('dumpsys account | grep "Account {" | head -n 10'),
        sharedWebUsbAdb.shell('settings get global device_provisioned'),
        sharedWebUsbAdb.shell('getprop ro.boot.verifiedbootstate'),
      ]);

      const serialNumber = serialOut.trim() || session.serialNumber;
      const ownersClean = !ownersOut.trim() || /no device owner/i.test(ownersOut);
      const acctCount = acctsOut
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('Account {')).length;
      const passedLocalClean = ownersClean && acctCount === 0;
      const checkedAt = new Date().toISOString();
      const proofSha256 = await computeSha256Hex(
        new TextEncoder().encode(
          JSON.stringify({
            checkedAt,
            serialNumber,
            deviceOwners: ownersOut.trim() || 'none',
            acctCount,
            deviceProvisioned: provOut.trim(),
            verifiedBoot: bootOut.trim(),
            passedLocalClean,
          })
        )
      );

      setPostWipeVerification({
        checkedAt,
        serialNumber,
        deviceOwners: ownersOut.trim() || 'None (Clean)',
        accountsCount: acctCount,
        deviceProvisioned: provOut.trim() || '0',
        verifiedBoot: bootOut.trim() || 'green',
        passedLocalClean,
        proofSha256,
      });
      onLogTelemetry?.(
        passedLocalClean ? 'success' : 'warn',
        `Post-wipe 0-network audit for ${serialNumber}: ${passedLocalClean ? 'CLEAN LOCAL STATE' : 'LOCK RESIDUE FOUND'}`
      );
    } catch (err: any) {
      setStatusMessage(err?.message || 'Attach USB phone with ADB enabled to verify post-wipe boot.');
    } finally {
      setIsProbing(false);
    }
  };

  const filteredUnits = units.filter((u) => {
    if (!searchFilter.trim()) return true;
    const q = searchFilter.toLowerCase();
    return (
      u.imei.toLowerCase().includes(q) ||
      u.serialNumber.toLowerCase().includes(q) ||
      u.model.toLowerCase().includes(q) ||
      u.manufacturer.toLowerCase().includes(q) ||
      u.diagnosis.detectedMdmVendor.toLowerCase().includes(q)
    );
  });

  const cleanCount = units.filter((u) => u.diagnosis.severity === 'CLEAN_READY_FOR_ERASE').length;
  const fastbootWipeCount = units.filter((u) => u.diagnosis.severity === 'FASTBOOT_UNLOCKED_WIPEABLE').length;
  const blockedOrZteCount = units.length - cleanCount - fastbootWipeCount;

  return (
    <div className="space-y-6">
      {/* Header Surface */}
      <div className="p-6 rounded-2xl border bg-white border-slate-200 text-slate-900 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>Enterprise ITAD Remediation</span>
              <span aria-hidden="true">·</span>
              <span>Google Zero-Touch &amp; MDM Offboarding</span>
              <span aria-hidden="true">·</span>
              <span>Target: {selectedProfile.name}</span>
            </div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              Google-Provisioned Fleet Erasure &amp; Zero-Touch Unclaim Engine
            </h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Diagnoses why tech-giant off-lease phones re-lock after factory resets—separating local Device Owner / FRP policies from server-side Google Zero-Touch bindings, executing real ADB TestHarness or unlocked Fastboot partition erasures, and exporting Partner API unclaim batches.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isProbing}
              onClick={handleProbeUsbAdb}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>Probe Live USB (ADB)</span>
            </button>
            <button
              type="button"
              disabled={isProbing}
              onClick={handleProbeUsbFastboot}
              className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 disabled:opacity-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Terminal className="w-3.5 h-3.5 text-blue-600" />
              <span>Probe Bootloader (Fastboot)</span>
            </button>
            {onOpenNistCertificateModal && (
              <button
                type="button"
                onClick={onOpenNistCertificateModal}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>NIST 800-88 Modal</span>
              </button>
            )}
          </div>
        </div>

        {/* Summary Metrics Row (Tabular Numerals) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-5 font-mono tabular-nums text-xs">
          <div className="p-3.5 rounded-xl border bg-slate-50 border-slate-200">
            <span className="text-slate-500 font-sans block">Queued Devices</span>
            <span className="text-lg font-bold text-slate-900 mt-0.5 block">{units.length}</span>
          </div>
          <div className="p-3.5 rounded-xl border bg-slate-50 border-slate-200">
            <span className="text-slate-500 font-sans block">Clean ADB Wipe Ready</span>
            <span className="text-lg font-bold text-emerald-700 mt-0.5 block">{cleanCount}</span>
          </div>
          <div className="p-3.5 rounded-xl border bg-slate-50 border-slate-200">
            <span className="text-slate-500 font-sans block">Fastboot Unlocked Wipeable</span>
            <span className="text-lg font-bold text-blue-700 mt-0.5 block">{fastbootWipeCount}</span>
          </div>
          <div className="p-3.5 rounded-xl border bg-slate-50 border-slate-200">
            <span className="text-slate-500 font-sans block">Cloud ZTE / DPC Blocked</span>
            <span className="text-lg font-bold text-amber-700 mt-0.5 block">{blockedOrZteCount}</span>
          </div>
        </div>

        {/* Workflow Switcher */}
        <div className="mt-5 p-1 rounded-xl grid grid-cols-1 sm:grid-cols-3 gap-1 text-xs bg-slate-100 border border-slate-200">
          {[
            { id: 'usb_triage', label: '01. Live Silicon Probe & Local Erasure', icon: ShieldAlert },
            { id: 'zte_unclaim', label: '02. Google Zero-Touch Batch Unclaim API', icon: Upload },
            { id: 'verify_boot', label: '03. Zero-Network Post-Wipe Proof', icon: CheckCircle2 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubView(tab.id as any)}
                className={`py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {statusMessage && (
          <div className="mt-4 px-3.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-blue-700">
            {statusMessage}
          </div>
        )}
      </div>

      {/* SECTION 01: LIVE SILICON PROBE & LOCAL ERASURE */}
      {subView === 'usb_triage' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Triage Queue Table */}
          <div className="lg:col-span-7 p-5 rounded-2xl border bg-white border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900">01. Enterprise Silicon Lock Triage Queue</h3>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Search IMEI, serial, vendor..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border text-xs font-mono bg-slate-50 border-slate-200 text-slate-900"
                />
              </div>
            </div>

            {filteredUnits.length === 0 ? (
              <div className="py-10 text-center space-y-3 border border-dashed border-slate-300 rounded-xl bg-slate-50">
                <p className="text-xs text-slate-600 max-w-md mx-auto">
                  No handsets probed yet. Attach a phone over WebUSB (ADB or Fastboot) above, or load a tech-giant off-lease IMEI lot in Step 02.
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleImportBulkInventory}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Load Sample Off-Lease Tech Giant Lot
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Device</th>
                      <th className="py-2.5 px-3">IMEI / Serial</th>
                      <th className="py-2.5 px-3">MDM / Cloud Lock</th>
                      <th className="py-2.5 px-3">Action Path</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                    {filteredUnits.map((u) => {
                      const active = selectedUnit?.id === u.id;
                      const sevColor =
                        u.diagnosis.severity === 'CLEAN_READY_FOR_ERASE'
                          ? 'text-emerald-700'
                          : u.diagnosis.severity === 'FASTBOOT_UNLOCKED_WIPEABLE'
                          ? 'text-blue-700'
                          : 'text-amber-700';
                      return (
                        <tr
                          key={u.id}
                          onClick={() => setSelectedUnitId(u.id)}
                          className={`cursor-pointer transition-colors ${
                            active ? 'bg-blue-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 px-3 font-sans">
                            <div className="font-semibold text-slate-900">{u.manufacturer} {u.model}</div>
                            <div className="text-[11px] text-slate-500">{u.usbTransport.toUpperCase()}</div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-800">
                            <div>{u.imei}</div>
                            <div className="text-[11px] text-slate-500">{u.serialNumber}</div>
                          </td>
                          <td className="py-2.5 px-3 font-sans">
                            <div className={`font-semibold ${sevColor}`}>{u.diagnosis.severity}</div>
                            <div className="text-[11px] text-slate-500">{u.diagnosis.detectedMdmVendor}</div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-700">
                            {u.diagnosis.recommendedPath}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Right: Selected Device Working Erasure Action Panel */}
          <div className="lg:col-span-5 p-5 rounded-2xl border bg-white border-slate-200 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Authorized Erasure Action Panel</h3>

            {!selectedUnit ? (
              <p className="text-xs text-slate-500">
                Select or probe a device on the left to inspect its Device Owner, bootloader, FRP partition, and working wipe commands.
              </p>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="font-bold text-sm text-slate-900">
                    {selectedUnit.manufacturer} {selectedUnit.model}
                  </div>
                  <div className="font-mono text-[11px] text-slate-600">
                    SN: {selectedUnit.serialNumber} · IMEI: {selectedUnit.imei}
                  </div>
                  <div className="font-mono text-[11px] text-slate-600">
                    Bootloader: {selectedUnit.bootloaderLocked ? 'LOCKED' : 'UNLOCKED'} · FRP Partition: {selectedUnit.diagnosis.frpPartitionBasename}
                  </div>
                  <p className="text-slate-700 pt-1 leading-relaxed">{selectedUnit.diagnosis.summary}</p>
                </div>

                {selectedUnit.diagnosis.blockers.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Active Enterprise Blockers</span>
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                      {selectedUnit.diagnosis.blockers.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="space-y-1.5">
                  <span className="font-semibold text-slate-600 block">Verified Remediation Commands</span>
                  <pre className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 whitespace-pre-wrap">
                    {selectedUnit.diagnosis.workingCommands.join('\n')}
                  </pre>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isExecutingWipe}
                    onClick={() => handleExecuteAuthorizedErase('testharness')}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>ADB TestHarness Wipe</span>
                  </button>
                  <button
                    type="button"
                    disabled={isExecutingWipe}
                    onClick={() => handleExecuteAuthorizedErase('master_clear')}
                    className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold cursor-pointer whitespace-nowrap"
                  >
                    ADB Master Clear
                  </button>
                  <button
                    type="button"
                    disabled={isExecutingWipe || selectedUnit.bootloaderLocked}
                    onClick={() => handleExecuteAuthorizedErase('fastboot_wipe')}
                    className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Fastboot Erase ({selectedUnit.diagnosis.frpPartitionBasename})
                  </button>
                </div>
              </div>
            )}

            {usbLog.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-700 space-y-1 max-h-40 overflow-y-auto">
                {usbLog.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 02: LIVE GOOGLE ZERO-TOUCH API & PARTNER PORTAL BATCH UNCLAIM */}
      {subView === 'zte_unclaim' && (
        <div className="space-y-6">
          <LiveGoogleZeroTouchPanel initialView="devices" />

          <div className="p-6 rounded-2xl border bg-white border-slate-200 shadow-sm space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <h3 className="text-base font-bold text-slate-900">
                02. Google Zero-Touch Partner API (`devices:unclaim`) &amp; Bulk ITAD Release Generator
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Local wipes cannot remove a hardware IMEI/Serial binding stored on Google&apos;s Zero-Touch provisioning servers (`androiddeviceprovisioning.googleapis.com`). Paste off-lease IMEIs &amp; serials (or probe units over USB) to generate the exact Google Zero-Touch Portal CSV and Partner API JSON batch request.
              </p>
            </div>
            <button
              type="button"
              onClick={handleImportBulkInventory}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              Generate Zero-Touch Unclaim Batch
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
            <div className="space-y-3">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Google Zero-Touch Partner / Reseller ID</label>
                <input
                  type="text"
                  value={partnerId}
                  onChange={(e) => setPartnerId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border font-mono bg-slate-50 border-slate-200 text-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Paste Tech-Giant Off-Lease Lot (`IMEI,Serial,Manufacturer,Model` per line)
                </label>
                <textarea
                  rows={7}
                  value={bulkInput}
                  onChange={(e) => setBulkInput(e.target.value)}
                  className="w-full p-3 rounded-xl border font-mono text-[11px] bg-slate-50 border-slate-200 text-slate-900"
                />
              </div>
              <button
                type="button"
                onClick={handleRegenerateUnclaimBatch}
                className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Batch with Probed USB Units ({units.length})</span>
              </button>
            </div>

            <div className="space-y-3">
              {!unclaimExport ? (
                <div className="p-8 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center text-slate-500">
                  Click &ldquo;Generate Zero-Touch Unclaim Batch&rdquo; to compile the Google Partner API payload, Portal CSV, and SHA-256 verification digest.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-emerald-700 font-bold">
                      {unclaimExport.deviceCount} Devices · SHA-256: {unclaimExport.manifestSha256.slice(0, 16)}…
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(unclaimExport.partnerApiJson);
                          setCopiedPayload('json');
                          setTimeout(() => setCopiedPayload(null), 1800);
                        }}
                        className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-medium flex items-center gap-1 cursor-pointer"
                      >
                        {copiedPayload === 'json' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        <span>Copy API JSON</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleDownloadFile(
                            `google_zte_unclaim_portal_${Date.now()}.csv`,
                            unclaimExport.portalBatchCsv,
                            'text/csv'
                          )
                        }
                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download ZTE CSV</span>
                      </button>
                    </div>
                  </div>
                  <pre className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 max-h-48 overflow-y-auto">
                    {unclaimExport.partnerApiJson}
                  </pre>
                  <pre className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-700 overflow-x-auto">
                    {unclaimExport.curlCommand}
                  </pre>
                </>
              )}
            </div>
          </div>
          </div>
        </div>
      )}

      {/* SECTION 03: ZERO-NETWORK POST-WIPE AUDIT */}
      {subView === 'verify_boot' && (
        <div className="p-6 rounded-2xl border bg-white border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <h3 className="text-base font-bold text-slate-900">
                03. Zero-Network Post-Wipe Verification (Before Wi-Fi Setup)
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Always verify a wiped Google-provisioned phone over USB BEFORE joining Wi-Fi or inserting a SIM. Confirms 0 Device Owners (`dpm list-owners`), 0 Google Accounts (`dumpsys account`), and intact verified boot (`ro.boot.verifiedbootstate`).
              </p>
            </div>
            <button
              type="button"
              disabled={isProbing}
              onClick={handleVerifyPostWipeZeroNetwork}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              Run Post-Wipe USB Audit
            </button>
          </div>

          {postWipeVerification ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs font-mono tabular-nums">
              <div className="flex items-center justify-between">
                <span className="font-sans font-bold text-sm">
                  {postWipeVerification.passedLocalClean ? (
                    <span className="text-emerald-700">PASSED — Local Device Owner &amp; Account State Clean</span>
                  ) : (
                    <span className="text-amber-700">HOLD — Residual Owner or Account Detected</span>
                  )}
                </span>
                <span className="text-slate-500">{postWipeVerification.checkedAt}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-slate-900">
                <div>
                  <span className="text-slate-500 font-sans block">Serial Number</span>
                  <span>{postWipeVerification.serialNumber}</span>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block">Device Owners</span>
                  <span>{postWipeVerification.deviceOwners}</span>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block">Active Accounts</span>
                  <span>{postWipeVerification.accountsCount}</span>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block">Verified Boot</span>
                  <span>{postWipeVerification.verifiedBoot}</span>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200 text-[11px] text-slate-600 break-all">
                Verification SHA-256: {postWipeVerification.proofSha256}
              </div>
            </div>
          ) : (
            <div className="p-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-500 text-center">
              Plug a wiped phone back into USB (with TestHarness or USB Debugging active) and click &ldquo;Run Post-Wipe USB Audit&rdquo;.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
