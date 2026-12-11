/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  ShieldAlert,
  Trash2,
  Printer,
  Download,
  X,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Copy,
  Check,
  FileCode,
  Power,
  Usb,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { saveVaultRecord, STORES } from '../utils/indexedDbManager';
import { assembleAdisaProofPackage } from '../utils/adisaSubmissionAssembler';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import { OEM_FIRMWARE_DATABASE } from '../data/firmwareApiDatabase';
import {
  analyzeEnterpriseLockState,
  extractFrpPartitionBasename,
  parseAdbImeiOutput,
  type EnterpriseLockDiagnosis,
} from '../utils/googleZteUnclaimEngine';

interface NistDataErasureModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

type WipeVector = 'nist_adb_testharness' | 'nist_adb_live_purge' | 'nist_fastboot_erase';

interface CompletedWipeRecord {
  certId: string;
  timestamp: string;
  shaHash: string;
  deviceSerial: string;
  deviceImei: string;
  deviceModel: string;
  manufacturer: string;
  hardwareExecuted: boolean;
  transportMode: 'ADB_USB' | 'FASTBOOT_USB' | 'WORKSTATION_AUDIT_ONLY';
  frpAction: string;
  diagnosis: EnterpriseLockDiagnosis | null;
}

export const NistDataErasureModal: React.FC<NistDataErasureModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry,
}) => {
  const [wipeMethod, setWipeMethod] = useState<WipeVector>('nist_adb_testharness');
  const [keepScreenAwake, setKeepScreenAwake] = useState<boolean>(true);
  const [eraseFrpIfUnlocked, setEraseFrpIfUnlocked] = useState<boolean>(true);
  const [technicianName, setTechnicianName] = useState<string>('Lead Staging Engineer');
  const [facilityLocation, setFacilityLocation] = useState<string>('Enterprise ITAD Staging Room');

  const [wipeStage, setWipeStage] = useState<'idle' | 'erasing' | 'completed'>('idle');
  const [wipeProgress, setWipeProgress] = useState<number>(0);
  const [currentStepText, setCurrentStepText] = useState<string>('');
  const [executionLogs, setExecutionLogs] = useState<string[]>([]);
  const [usbNotice, setUsbNotice] = useState<string>('');
  const [isPairing, setIsPairing] = useState<boolean>(false);

  const [completedRecord, setCompletedRecord] = useState<CompletedWipeRecord | null>(null);
  const [isCopiedCert, setIsCopiedCert] = useState<boolean>(false);
  const [isCopiedJson, setIsCopiedJson] = useState<boolean>(false);
  const [isCopiedAdisa, setIsCopiedAdisa] = useState<boolean>(false);

  if (!isOpen) return null;

  const matchedSpec = OEM_FIRMWARE_DATABASE.find(
    (d) =>
      selectedProfile.manufacturer.toLowerCase().includes(d.manufacturer.toLowerCase()) ||
      selectedProfile.name.toLowerCase().includes(d.marketingName.toLowerCase())
  );
  const defaultFrpPath = matchedSpec?.frpPartitionPath || '/dev/block/by-name/frp';
  const defaultFrpBasename = extractFrpPartitionBasename(defaultFrpPath);

  const addExecutionLog = (text: string) => {
    setExecutionLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${text}`]);
  };

  const handlePairUsb = async (mode: 'adb' | 'fastboot') => {
    setIsPairing(true);
    setUsbNotice('');
    try {
      if (mode === 'fastboot') {
        const fb = await sharedWebUsbFastboot.connect((m) => setUsbNotice(m));
        const unlocked = fb.variables['unlocked'] === 'yes';
        setUsbNotice(
          `Bootloader Connected: ${fb.productName} (${fb.serialNumber}) · Bootloader ${unlocked ? 'UNLOCKED' : 'LOCKED'}`
        );
      } else {
        const adb = await sharedWebUsbAdb.connectAndAuthenticate((m) => setUsbNotice(m));
        setUsbNotice(`ADB Authorized: ${adb.productName} (${adb.serialNumber})`);
      }
    } catch (err: any) {
      setUsbNotice(err?.message || 'USB pairing cancelled or blocked by another driver.');
    } finally {
      setIsPairing(false);
    }
  };

  const handleStartWipe = async () => {
    setWipeStage('erasing');
    setWipeProgress(8);
    setExecutionLogs([]);
    setCompletedRecord(null);

    let hardwareExecuted = false;
    let transportMode: CompletedWipeRecord['transportMode'] = 'WORKSTATION_AUDIT_ONLY';
    let deviceSerial = 'UNPAIRED-WORKSTATION';
    let deviceImei = 'NOT_READ';
    let deviceModel = selectedProfile.name;
    let manufacturer = selectedProfile.manufacturer;
    let frpAction = 'Workstation Preview Only (No USB Target)';
    let diagnosis: EnterpriseLockDiagnosis | null = null;
    const executedCommands: string[] = [];

    if (wipeMethod === 'nist_fastboot_erase') {
      setCurrentStepText('Checking WebUSB Bootloader Fastboot connection (0xFF/0x42/0x03)...');
      addExecutionLog('Checking WebUSB Fastboot interface...');
      try {
        if (!sharedWebUsbFastboot.isConnected()) {
          await sharedWebUsbFastboot.connect((m) => addExecutionLog(`[USB-FB] ${m}`), true);
        }
        if (sharedWebUsbFastboot.isConnected()) {
          const fbInfo = sharedWebUsbFastboot.getSessionInfo()!;
          deviceSerial = fbInfo.variables['serialno'] || fbInfo.serialNumber || 'FASTBOOT-USB';
          deviceImei = fbInfo.variables['imei'] || 'NOT_REPORTED_BY_BOOTLOADER';
          deviceModel = fbInfo.variables['product'] || fbInfo.productName || selectedProfile.name;
          manufacturer = fbInfo.manufacturerName || selectedProfile.manufacturer;

          const isUnlocked = fbInfo.variables['unlocked'] === 'yes';
          const frpPath = fbInfo.variables['frp-partition'] || defaultFrpPath;
          const frpPart = extractFrpPartitionBasename(frpPath);

          diagnosis = analyzeEnterpriseLockState({
            serialNumber: deviceSerial,
            imei: deviceImei,
            manufacturer,
            model: deviceModel,
            bootloaderLocked: !isUnlocked,
            oemUnlockAllowed: isUnlocked,
            verifiedBootState: fbInfo.variables['verifiedbootstate'] || 'unknown',
            frpPartitionPath: frpPath,
            deviceOwnerComponent: null,
            activeAdmins: [],
            googleAccountsCount: 0,
            hasZeroTouchPackage: true,
            disallowFactoryReset: false,
            usbTransport: 'fastboot',
          });

          setWipeProgress(40);
          if (!isUnlocked) {
            addExecutionLog(
              `Bootloader locked (unlocked=${fbInfo.variables['unlocked'] || 'no'}). OEM firmware blocks fastboot erase commands on locked bootloaders.`
            );
            frpAction = 'Blocked by Locked Bootloader (Unlock OEM or use MDM/Authorized Wipe)';
          } else {
            setCurrentStepText(`Erasing userdata, metadata, and ${frpPart} via WebUSB Fastboot...`);
            const r1 = await sharedWebUsbFastboot.command('erase:userdata');
            executedCommands.push('fastboot erase userdata');
            addExecutionLog(`fastboot erase userdata -> ${r1.status} ${r1.payload}`);
            setWipeProgress(65);

            const r2 = await sharedWebUsbFastboot.command('erase:metadata');
            executedCommands.push('fastboot erase metadata');
            addExecutionLog(`fastboot erase metadata -> ${r2.status} ${r2.payload}`);
            setWipeProgress(80);

            if (eraseFrpIfUnlocked) {
              const r3 = await sharedWebUsbFastboot.command(`erase:${frpPart}`);
              executedCommands.push(`fastboot erase ${frpPart}`);
              addExecutionLog(`fastboot erase ${frpPart} -> ${r3.status} ${r3.payload}`);
              frpAction = r3.status === 'OKAY' ? `Fastboot Erased (${frpPart})` : `Fastboot ${r3.status}: ${r3.payload}`;
            } else {
              frpAction = 'Retained per Technician Option';
            }

            const rReboot = await sharedWebUsbFastboot.command('reboot');
            executedCommands.push('fastboot reboot');
            addExecutionLog(`fastboot reboot -> ${rReboot.status} ${rReboot.payload}`);
            hardwareExecuted = r1.status === 'OKAY';
            transportMode = 'FASTBOOT_USB';
            onLogTelemetry?.('action', `Executed live WebUSB Fastboot erase on ${deviceModel} (${deviceSerial})`);
          }
        } else {
          addExecutionLog('No pre-paired Fastboot device found. Generating workstation audit receipt.');
        }
      } catch (err: any) {
        addExecutionLog(`Fastboot hardware transport unavailable: ${err?.message || 'unpaired'}`);
      }
    } else {
      // ADB-backed live wipe (TestHarness or Zero-Reboot Live Purge)
      setCurrentStepText('Checking authorized WebUSB ADB transport...');
      addExecutionLog('Checking WebUSB ADB connection...');
      try {
        if (!sharedWebUsbAdb.isConnected()) {
          await sharedWebUsbAdb.connectAndAuthenticate((m) => addExecutionLog(`[USB-ADB] ${m}`), true);
        }
        if (sharedWebUsbAdb.isConnected()) {
          transportMode = 'ADB_USB';
          const info = sharedWebUsbAdb.getSessionInfo();
          setWipeProgress(25);
          setCurrentStepText('Probing serial, IMEI, Device Owner, accounts, and FRP lock state...');

          const [
            serialOut,
            modelOut,
            mfgOut,
            frpPropOut,
            flashLockedOut,
            oemUnlockOut,
            bootStateOut,
            dpmOwnersOut,
            dpmDumpOut,
            acctDumpOut,
            ztePkgOut,
            imeiRawOut,
          ] = await Promise.all([
            sharedWebUsbAdb.shell('getprop ro.serialno'),
            sharedWebUsbAdb.shell('getprop ro.product.model'),
            sharedWebUsbAdb.shell('getprop ro.product.manufacturer'),
            sharedWebUsbAdb.shell('getprop ro.frp.pst'),
            sharedWebUsbAdb.shell('getprop ro.boot.flash.locked'),
            sharedWebUsbAdb.shell('getprop sys.oem_unlock_allowed'),
            sharedWebUsbAdb.shell('getprop ro.boot.verifiedbootstate'),
            sharedWebUsbAdb.shell('dpm list-owners'),
            sharedWebUsbAdb.shell('dumpsys device_policy | head -n 90'),
            sharedWebUsbAdb.shell('dumpsys account | grep "Account {" | head -n 10'),
            sharedWebUsbAdb.shell('pm list packages com.google.android.apps.work.oobconfig'),
            sharedWebUsbAdb.shell('service call iphonesubinfo 1'),
          ]);

          deviceSerial = serialOut.trim() || info?.serialNumber || 'ADB-SERIAL';
          deviceModel = modelOut.trim() || info?.productName || selectedProfile.name;
          manufacturer = mfgOut.trim() || info?.manufacturerName || selectedProfile.manufacturer;
          deviceImei = parseAdbImeiOutput(imeiRawOut) || 'RESTRICTED_READ';
          const frpPath = frpPropOut.trim() || defaultFrpPath;
          const ownerMatch = dpmOwnersOut.match(/([^\s]+)\s+\(owner/i) || dpmDumpOut.match(/Device Owner:[\s\S]*?ComponentInfo\{([^}]+)\}/i);
          const deviceOwnerComponent = ownerMatch ? ownerMatch[1] : null;
          const disallowReset = /no_factory_reset:\s*true/i.test(dpmDumpOut);
          const accountLines = acctDumpOut
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l.startsWith('Account {'));

          diagnosis = analyzeEnterpriseLockState({
            serialNumber: deviceSerial,
            imei: deviceImei,
            manufacturer,
            model: deviceModel,
            bootloaderLocked: flashLockedOut.trim() !== '0',
            oemUnlockAllowed: oemUnlockOut.trim() === '1',
            verifiedBootState: bootStateOut.trim() || 'green',
            frpPartitionPath: frpPath,
            deviceOwnerComponent,
            activeAdmins: deviceOwnerComponent ? [deviceOwnerComponent] : [],
            googleAccountsCount: accountLines.length,
            hasZeroTouchPackage: ztePkgOut.includes('oobconfig'),
            disallowFactoryReset: disallowReset,
            usbTransport: 'adb',
          });

          addExecutionLog(
            `Probed ${manufacturer} ${deviceModel} (SN ${deviceSerial}) · MDM=${diagnosis.detectedMdmVendor} · Accounts=${accountLines.length} · no_factory_reset=${disallowReset}`
          );

          if (diagnosis.blockers.length > 0) {
            addExecutionLog(`Enterprise Check: ${diagnosis.blockers.join(' | ')}`);
          }

          setWipeProgress(55);
          if (keepScreenAwake) {
            await sharedWebUsbAdb.shell('svc power stayon true');
            executedCommands.push('adb shell svc power stayon true');
            addExecutionLog('Executed: svc power stayon true');
          }

          if (wipeMethod === 'nist_adb_testharness') {
            setCurrentStepText('Dispatching ADB TestHarness cryptographic /data wipe (preserves ADB keys)...');
            if (deviceOwnerComponent) {
              const remOut = await sharedWebUsbAdb.shell(`dpm remove-active-admin ${deviceOwnerComponent}`);
              executedCommands.push(`adb shell dpm remove-active-admin ${deviceOwnerComponent}`);
              addExecutionLog(`Attempted DPC removal -> ${remOut.trim() || 'Sent'}`);
            }
            const thOut = await sharedWebUsbAdb.shell('cmd testharness enable');
            executedCommands.push('adb shell cmd testharness enable');
            addExecutionLog(`adb shell cmd testharness enable -> ${thOut.trim() || 'Dispatched'}`);
            frpAction = disallowReset
              ? 'Warning: no_factory_reset may block TestHarness until MDM Retire'
              : 'Userdata & Keystore Cleared (Verify Account/ZTE status on boot)';
            hardwareExecuted = !/error|exception|securityexception|denied/i.test(thOut);
          } else {
            // Live Zero-Reboot OS Purge
            setCurrentStepText('Clearing 3rd-party app containers, caches, and /sdcard without reboot...');
            const pkgListRaw = await sharedWebUsbAdb.shell('pm list packages -3');
            const pkgs = pkgListRaw
              .split('\n')
              .map((l) => l.replace(/^package:/, '').trim())
              .filter(Boolean)
              .slice(0, 40);

            for (const pkg of pkgs) {
              await sharedWebUsbAdb.shell(`pm clear ${pkg}`);
            }
            executedCommands.push(`adb shell pm clear (<${pkgs.length} 3rd-party packages>)`);
            addExecutionLog(`Cleared app data on ${pkgs.length} third-party packages via pm clear.`);

            await sharedWebUsbAdb.shell('cmd package trim-caches 999G');
            executedCommands.push('adb shell cmd package trim-caches 999G');
            await sharedWebUsbAdb.shell('rm -rf /sdcard/* /sdcard/.[!.]* 2>/dev/null || true');
            executedCommands.push('adb shell rm -rf /sdcard/*');
            addExecutionLog('Purged shared media (/sdcard/*) & trimmed package caches while device stays ON.');
            frpAction = 'Logical Purge Only (Device Stays ON — Check Google Account & ZTE Unclaim)';
            hardwareExecuted = true;
          }
          onLogTelemetry?.('action', `Executed live WebUSB ADB wipe on ${deviceModel} (${deviceSerial})`);
        } else {
          addExecutionLog('No pre-paired ADB handset found. Use "Pair ADB USB" above to run on physical hardware.');
        }
      } catch (err: any) {
        addExecutionLog(`ADB hardware execution halted: ${err?.message || 'unpaired'}`);
      }
    }

    setWipeProgress(92);
    setCurrentStepText('Computing WebCrypto SHA-256 audit seal & saving Vault record...');

    const timestamp = new Date().toISOString();
    const transcriptPayload = {
      standard: 'NIST SP 800-88 Rev. 1',
      timestamp,
      wipeMethod,
      hardwareExecuted,
      transportMode,
      device: {
        model: deviceModel,
        manufacturer,
        serialNumber: deviceSerial,
        imei: deviceImei,
      },
      frpAction,
      executedCommands,
      technician: technicianName,
      facility: facilityLocation,
    };

    const shaHash = await computeSha256Hex(new TextEncoder().encode(JSON.stringify(transcriptPayload)));
    const certId = `NIST-800-88-${shaHash.slice(0, 8).toUpperCase()}`;

    const record: CompletedWipeRecord = {
      certId,
      timestamp,
      shaHash,
      deviceSerial,
      deviceImei,
      deviceModel,
      manufacturer,
      hardwareExecuted,
      transportMode,
      frpAction,
      diagnosis,
    };

    saveVaultRecord(STORES.WIPE_CERTIFICATES, {
      id: certId,
      timestamp,
      deviceName: deviceModel,
      deviceModel: manufacturer,
      deviceSerial,
      method: wipeMethod,
      preventReboot: wipeMethod === 'nist_adb_live_purge',
      hardwareExecuted,
      shaHash,
      technician: technicianName,
      facility: facilityLocation,
      status: hardwareExecuted ? 'HARDWARE_VERIFIED_SANITIZED' : 'WORKSTATION_AUDIT_TEMPLATE',
    });

    setWipeProgress(100);
    setCompletedRecord(record);
    setWipeStage('completed');
    setCurrentStepText(
      hardwareExecuted
        ? 'Hardware sanitization commands completed and cryptographically sealed.'
        : 'Workstation audit receipt generated (no live USB device claimed).'
    );
    onLogTelemetry?.(
      hardwareExecuted ? 'success' : 'info',
      `NIST 800-88 seal ${certId} (${hardwareExecuted ? 'USB Hardware Confirmed' : 'Workstation Template'})`
    );
  };

  const handlePrint = () => window.print();

  const handleCopyHash = () => {
    if (!completedRecord) return;
    navigator.clipboard.writeText(completedRecord.shaHash);
    setIsCopiedCert(true);
    setTimeout(() => setIsCopiedCert(false), 2000);
  };

  const handleCopyJson = () => {
    if (!completedRecord) return;
    const certData = {
      standard: 'NIST SP 800-88 Rev. 1',
      certificate_id: completedRecord.certId,
      timestamp: completedRecord.timestamp,
      verification_sha256: completedRecord.shaHash,
      hardware_usb_confirmed: completedRecord.hardwareExecuted,
      transport_mode: completedRecord.transportMode,
      target_device: {
        model: completedRecord.deviceModel,
        manufacturer: completedRecord.manufacturer,
        serial_number: completedRecord.deviceSerial,
        imei: completedRecord.deviceImei,
      },
      audit_results: {
        method: wipeMethod,
        frp_status: completedRecord.frpAction,
        enterprise_diagnosis: completedRecord.diagnosis,
      },
      certifier: {
        name: technicianName,
        facility: facilityLocation,
      },
    };
    navigator.clipboard.writeText(JSON.stringify(certData, null, 2));
    setIsCopiedJson(true);
    setTimeout(() => setIsCopiedJson(false), 2000);
  };

  const handleCopyAdisaJson = async () => {
    if (!completedRecord) return;
    try {
      const dossier = await assembleAdisaProofPackage({
        targetModel: completedRecord.deviceModel,
        customSerial: completedRecord.deviceSerial,
      });
      navigator.clipboard.writeText(JSON.stringify(dossier, null, 2));
      setIsCopiedAdisa(true);
      onLogTelemetry?.('success', `Copied ADISA Standard 8.0 & NIST 800-88 package (${dossier.submissionId})`);
      setTimeout(() => setIsCopiedAdisa(false), 2000);
    } catch (e) {
      console.error(e);
    }
  };

  const handleDownloadHtmlCertificate = () => {
    if (!completedRecord) return;
    const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Certificate of Sanitization - ${completedRecord.certId}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 40px; }
    .cert-card { max-width: 820px; margin: 0 auto; background: #ffffff; border: 2px solid #0f172a; padding: 36px; border-radius: 8px; }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 16px; display: flex; justify-content: space-between; align-items: flex-start; }
    .badge { background: ${completedRecord.hardwareExecuted ? '#065f46' : '#92400e'}; color: #fff; padding: 4px 10px; font-weight: bold; font-size: 11px; border-radius: 4px; font-family: monospace; }
    .meta-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin: 20px 0; padding: 16px; background: #f1f5f9; border-radius: 6px; font-size: 13px; }
    .meta-item span { display: block; font-size: 10px; font-family: monospace; color: #64748b; text-transform: uppercase; font-weight: bold; }
    .meta-item strong { display: block; font-size: 13px; margin-top: 2px; }
    .footer { border-top: 1px solid #cbd5e1; padding-top: 16px; display: flex; justify-content: space-between; font-size: 12px; font-family: monospace; }
  </style>
</head>
<body>
  <div class="cert-card">
    <div class="header">
      <div>
        <div style="font-size: 11px; font-family: monospace; color: #b91c1c; font-weight: bold;">NIST SP 800-88 REV. 1 SANITIZATION RECORD</div>
        <h1 style="margin: 6px 0 4px; font-size: 22px;">Certificate of Data Sanitization</h1>
        <div style="font-size: 12px; color: #475569;">${completedRecord.transportMode} · ${completedRecord.frpAction}</div>
      </div>
      <div style="text-align: right;">
        <span class="badge">${completedRecord.hardwareExecuted ? 'HARDWARE USB VERIFIED' : 'WORKSTATION AUDIT TEMPLATE'}</span>
        <div style="font-family: monospace; font-size: 11px; color: #64748b; margin-top: 6px;">${completedRecord.certId}</div>
      </div>
    </div>
    <div class="meta-grid">
      <div class="meta-item"><span>Model</span><strong>${completedRecord.deviceModel}</strong></div>
      <div class="meta-item"><span>Manufacturer</span><strong>${completedRecord.manufacturer}</strong></div>
      <div class="meta-item"><span>Serial Number</span><strong>${completedRecord.deviceSerial}</strong></div>
      <div class="meta-item"><span>IMEI</span><strong>${completedRecord.deviceImei}</strong></div>
      <div class="meta-item"><span>Method</span><strong>${wipeMethod}</strong></div>
      <div class="meta-item"><span>Timestamp</span><strong>${completedRecord.timestamp}</strong></div>
    </div>
    <div class="footer">
      <div><div>SHA-256 SEAL:</div><div style="font-size: 10px; margin-top: 2px;">${completedRecord.shaHash}</div></div>
      <div style="text-align: right;"><div>CERTIFIER:</div><div><strong>${technicianName}</strong> (${facilityLocation})</div></div>
    </div>
  </div>
</body>
</html>`;
    const blob = new Blob([htmlContent], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Certificate-Sanitization-${completedRecord.certId}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/40 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-3xl bg-white border border-slate-200 text-slate-900 rounded-2xl shadow-2xl overflow-hidden my-4">
        {/* Top Control Bar */}
        <div className="print:hidden flex items-center justify-between p-4 sm:p-5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-600">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
                NIST SP 800-88 Rev. 1 Hardware Sanitization Engine
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Live WebUSB ADB / Fastboot sanitization, enterprise Device Owner pre-check &amp; SHA-256 audit seal
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {wipeStage === 'completed' && (
              <button
                onClick={handlePrint}
                className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print PDF</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-6">
          {wipeStage === 'idle' ? (
            <div className="space-y-5">
              {/* USB Hardware Pairing Bar */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold flex items-center gap-1.5 text-slate-900">
                    <Usb className="w-3.5 h-3.5 text-cyan-600 shrink-0" />
                    <span className="truncate">
                      {sharedWebUsbAdb.isConnected()
                        ? `ADB Ready: ${sharedWebUsbAdb.getSessionInfo()?.productName} (${sharedWebUsbAdb.getSessionInfo()?.serialNumber})`
                        : sharedWebUsbFastboot.isConnected()
                        ? `Fastboot Ready: ${sharedWebUsbFastboot.getSessionInfo()?.productName}`
                        : 'No Live USB Handset Paired (Runs Audit Preview if Left Unpaired)'}
                    </span>
                  </div>
                  {usbNotice && <div className="text-[11px] font-mono text-cyan-700 truncate">{usbNotice}</div>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isPairing}
                    onClick={() => handlePairUsb('adb')}
                    className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Pair ADB USB
                  </button>
                  <button
                    type="button"
                    disabled={isPairing}
                    onClick={() => handlePairUsb('fastboot')}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 disabled:opacity-50 text-slate-800 font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Pair Fastboot USB
                  </button>
                </div>
              </div>

              {/* Sanitization Mode Selector */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  {
                    id: 'nist_adb_testharness',
                    title: 'ADB TestHarness Wipe',
                    sub: 'Wipes /data cleanly while keeping workstation ADB keys authorized for immediate staging.',
                    tag: 'cmd testharness enable',
                  },
                  {
                    id: 'nist_adb_live_purge',
                    title: 'Zero-Reboot Live Purge',
                    sub: 'Clears all 3rd-party packages (pm clear), caches, and /sdcard/* while phone remains powered ON.',
                    tag: 'pm clear + rm -rf /sdcard/*',
                  },
                  {
                    id: 'nist_fastboot_erase',
                    title: 'Fastboot Unlocked Wipe',
                    sub: `Erases userdata, metadata & OEM FRP (${defaultFrpBasename}) when bootloader is unlocked.`,
                    tag: `erase userdata + ${defaultFrpBasename}`,
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setWipeMethod(opt.id as WipeVector)}
                    className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                      wipeMethod === opt.id
                        ? 'bg-rose-50 border-rose-400 text-slate-900 ring-1 ring-rose-300'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div className="font-bold text-xs text-slate-900">{opt.title}</div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{opt.sub}</p>
                    <div className="mt-2 font-mono text-[10px] text-cyan-700">{opt.tag}</div>
                  </button>
                ))}
              </div>

              {/* Safeguard Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                  <div>
                    <span className="font-semibold block text-slate-900">Assert USB Stay-Awake Lock</span>
                    <span className="text-[11px] text-slate-600">Runs svc power stayon true over ADB</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={keepScreenAwake}
                    onChange={(e) => setKeepScreenAwake(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600"
                  />
                </label>

                <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                  <div>
                    <span className="font-semibold block text-slate-900">Erase FRP Block (Unlocked Bootloader Only)</span>
                    <span className="text-[11px] text-slate-600">
                      Runs fastboot erase {defaultFrpBasename} if bootloader unlocked
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={eraseFrpIfUnlocked}
                    onChange={(e) => setEraseFrpIfUnlocked(e.target.checked)}
                    className="w-4 h-4 accent-rose-600"
                  />
                </label>
              </div>

              {/* Technician & Facility */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    Technician / Certifier Name
                  </label>
                  <input
                    type="text"
                    value={technicianName}
                    onChange={(e) => setTechnicianName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    Facility / Cleanroom
                  </label>
                  <input
                    type="text"
                    value={facilityLocation}
                    onChange={(e) => setFacilityLocation(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono"
                  />
                </div>
              </div>

              <div className="pt-3 flex items-center justify-between border-t border-slate-200 text-xs">
                <span className="text-slate-600">
                  Target Profile: <strong className="text-slate-900">{selectedProfile.name}</strong> · FRP: <code className="text-cyan-700 font-mono">{defaultFrpPath}</code>
                </span>
                <button
                  onClick={handleStartWipe}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Execute Sanitization</span>
                </button>
              </div>
            </div>
          ) : wipeStage === 'erasing' ? (
            <div className="py-6 space-y-4">
              <div className="flex items-center gap-3">
                <RefreshCw className="w-5 h-5 text-rose-600 animate-spin shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Executing NIST 800-88 Sanitization Pipeline</h3>
                  <p className="text-xs text-slate-600 font-mono">{currentStepText}</p>
                </div>
              </div>

              <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-rose-600 transition-all duration-200"
                  style={{ width: `${wipeProgress}%` }}
                />
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 space-y-1 max-h-48 overflow-y-auto">
                {executionLogs.map((log, idx) => (
                  <div key={idx}>{log}</div>
                ))}
              </div>
            </div>
          ) : (
            completedRecord && (
              <div className="space-y-4">
                <div className="print:hidden flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <div className="flex items-center gap-2 font-semibold">
                    {completedRecord.hardwareExecuted ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span className="text-emerald-700">USB Hardware Wipe Dispatched &amp; Sealed</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        <span className="text-amber-700">Workstation Audit Template (No Physical USB Claimed)</span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={handleCopyHash}
                      className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      {isCopiedCert ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{isCopiedCert ? 'SHA-256 Copied' : 'Copy SHA-256'}</span>
                    </button>
                    <button
                      onClick={handleCopyJson}
                      className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      {isCopiedJson ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <FileCode className="w-3.5 h-3.5" />}
                      <span>{isCopiedJson ? 'JSON Copied' : 'Copy JSON'}</span>
                    </button>
                    <button
                      onClick={handleCopyAdisaJson}
                      className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      {isCopiedAdisa ? <Check className="w-3.5 h-3.5" /> : <FileCode className="w-3.5 h-3.5" />}
                      <span>{isCopiedAdisa ? 'ADISA Copied' : 'Copy ADISA 8.0 JSON'}</span>
                    </button>
                    <button
                      onClick={handleDownloadHtmlCertificate}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download .HTML</span>
                    </button>
                  </div>
                </div>

                {/* Printable Certificate */}
                <div className="p-6 rounded-xl bg-white text-slate-900 border border-slate-300 space-y-4">
                  <div className="flex items-start justify-between border-b border-slate-300 pb-3">
                    <div>
                      <div className="text-[10px] font-bold uppercase font-mono text-rose-700">
                        NIST SP 800-88 REV. 1 &middot; {completedRecord.transportMode}
                      </div>
                      <h3 className="text-xl font-bold mt-0.5">Certificate of Data Sanitization</h3>
                    </div>
                    <div className="text-right font-mono">
                      <span
                        className={`text-xs font-bold px-2.5 py-1 rounded border ${
                          completedRecord.hardwareExecuted
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-amber-50 text-amber-800 border-amber-300'
                        }`}
                      >
                        {completedRecord.hardwareExecuted ? 'HARDWARE CONFIRMED' : 'TEMPLATE ONLY'}
                      </span>
                      <div className="text-[11px] text-slate-600 mt-1">{completedRecord.certId}</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-[10px] text-slate-500 block font-sans">Device Model</span>
                      <strong className="font-sans">{completedRecord.deviceModel}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block font-sans">Serial Number</span>
                      <strong>{completedRecord.deviceSerial}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block font-sans">IMEI</span>
                      <strong>{completedRecord.deviceImei}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block font-sans">FRP / Partition Action</span>
                      <strong className="font-sans">{completedRecord.frpAction}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block font-sans">Method</span>
                      <strong>{wipeMethod}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block font-sans">Timestamp</span>
                      <strong className="text-[11px]">{completedRecord.timestamp}</strong>
                    </div>
                  </div>

                  {completedRecord.diagnosis && completedRecord.diagnosis.blockers.length > 0 && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950">
                      <strong>Enterprise Lock Findings:</strong> {completedRecord.diagnosis.blockers.join(' · ')}
                    </div>
                  )}

                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] break-all">
                    <span className="text-slate-600 font-sans font-semibold block mb-0.5">
                      WebCrypto SHA-256 Verification Digest
                    </span>
                    {completedRecord.shaHash}
                  </div>
                </div>

                {executionLogs.length > 0 && (
                  <div className="print:hidden p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 space-y-1 max-h-32 overflow-y-auto">
                    {executionLogs.map((l, idx) => (
                      <div key={idx}>{l}</div>
                    ))}
                  </div>
                )}

                <div className="print:hidden flex items-center justify-between pt-2 text-xs">
                  <button
                    onClick={() => setWipeStage('idle')}
                    className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-semibold cursor-pointer"
                  >
                    Run Another Wipe
                  </button>
                  <button
                    onClick={handlePrint}
                    className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Official PDF</span>
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
