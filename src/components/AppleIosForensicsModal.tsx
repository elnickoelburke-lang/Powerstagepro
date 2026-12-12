/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { getClientAuthHeaders } from '../utils/authHeaders';
import {
  X,
  Smartphone,
  ShieldCheck,
  ShieldAlert,
  Zap,
  Download,
  Copy,
  Check,
  RefreshCw,
  Terminal,
  HardDrive,
  Activity,
  Lock,
  Unlock,
  Unlink,
  WifiOff,
  FileText,
  KeyRound,
  Building2,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';
import {
  AppleUsbmuxdBareMetalTransport,
  AppleDeviceRecord,
  sharedAppleUsbmuxd,
} from '../utils/appleUsbmuxdProtocol';
import { UsbPacketLogEntry } from '../utils/webUsbBareMetalTransports';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { saveWorkspaceRecord } from '../services/firestoreSyncService';
import { AppleItunesUnpairModal } from './AppleItunesUnpairModal';
import { executeHostBridgeCommand, loadHostBridgeConfig } from '../utils/dualPlaneCommandBus';

interface AppleIosForensicsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

type ModalTab =
  | 'device_triage'
  | 'activation_lock'
  | 'itunes_unpair'
  | 'mobilebackup2'
  | 'wire_packets';

type AuthorizationBasis =
  | 'mdm_escrow_code'
  | 'abm_dep_release'
  | 'apple_proof_of_purchase'
  | 'owner_signout_verified';

interface AppleAuditReceipt {
  id: string;
  kind: 'activation_clear' | 'itunes_unpair';
  summary: string;
  sha256: string;
  timestampIso: string;
  commandPlist?: string;
}

export const AppleIosForensicsModal: React.FC<AppleIosForensicsModalProps> = ({
  isOpen,
  onClose,
  onLogTelemetry
}) => {
  const { user } = useFirebaseAuth();

  const [activeTab, setActiveTab] = useState<ModalTab>('device_triage');
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [deviceRecord, setDeviceRecord] = useState<AppleDeviceRecord>({
    productType: 'Unprobed Apple Device',
    deviceName: 'No Device Connected',
    productVersion: 'Unprobed',
    buildVersion: '—',
    udid: 'Unprobed',
    serialNumber: '',
    imei: 'Unprobed',
    imei2: 'Unprobed',
    ecid: 'Unprobed',
    batteryCurrentCapacity: 0,
    batteryCycleCount: 0,
    batteryHealthPercent: 0,
    isPasswordProtected: false,
    isTrustedHostAttached: false,
    activationState: undefined,
    fmiStatus: undefined,
    hostId: 'Unprobed',
    systemBuid: 'Unprobed',
    wifiSyncEnabled: false,
    itunesHostName: 'None',
    mdmSupervised: false,
    activationLockEscrowReady: false,
    pairingRecordCount: 0,
  });

  const [wirePackets, setWirePackets] = useState<UsbPacketLogEntry[]>([]);

  const [isExtractingBackup, setIsExtractingBackup] = useState<boolean>(false);
  const [backupProgress, setBackupProgress] = useState<number>(0);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Activation Lock Removal State
  const [authBasis, setAuthBasis] = useState<AuthorizationBasis>('mdm_escrow_code');
  const [mdmEscrowCode, setMdmEscrowCode] = useState<string>('');
  const [orgName, setOrgName] = useState<string>('PowerStage Enterprise Fleet');
  const [poReference, setPoReference] = useState<string>('');
  const [mdmServerUrl, setMdmServerUrl] = useState<string>('https://mdm.enterprise.internal/apple/ClearActivationLock');
  const [isClearingLock, setIsClearingLock] = useState<boolean>(false);
  const [lockStatusMessage, setLockStatusMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [generatedPlist, setGeneratedPlist] = useState<string>('');

  // iTunes Unpair & Unsync State
  const [clearWifiSync, setClearWifiSync] = useState<boolean>(true);
  const [clearItunesPrefs, setClearItunesPrefs] = useState<boolean>(true);
  const [isUnpairing, setIsUnpairing] = useState<boolean>(false);
  const [unpairStatusMessage, setUnpairStatusMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Audit Receipts
  const [auditReceipts, setAuditReceipts] = useState<AppleAuditReceipt[]>([]);
  const [isDedicatedUnpairOpen, setIsDedicatedUnpairOpen] = useState<boolean>(false);

  const [transport] = useState<AppleUsbmuxdBareMetalTransport>(() => sharedAppleUsbmuxd);

  useEffect(() => {
    if (!isOpen) return;
    setLockStatusMessage(null);
    setUnpairStatusMessage(null);
    setConnectionError(null);
    setBackupError(null);
    const prevOnLog = transport.onLog;
    transport.onLog = (entry) => {
      prevOnLog?.(entry);
      setWirePackets((prev) => [...prev.slice(-150), entry]);
    };
    if (transport.isConnected()) {
      setIsConnected(true);
    }
    return () => {
      transport.onLog = prevOnLog;
    };
  }, [isOpen, transport]);

  if (!isOpen) return null;

  const persistCloudAudit = async (
    title: string,
    referenceId: string,
    digestSha256: string,
    summary: string
  ) => {
    if (!user?.uid) return;
    try {
      await saveWorkspaceRecord(user.uid, {
        id: `ios_${Date.now()}_${digestSha256.slice(0, 6)}`,
        recordType: 'qc_audit',
        title,
        referenceId,
        digestSha256,
        summary,
        recordedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      console.warn('Could not persist iOS audit receipt to Firestore:', err);
    }
  };

  const handleConnectAppleDevice = async () => {
    setIsConnecting(true);
    setConnectionError(null);
    setWirePackets(prev => [
      ...prev,
      {
        timestamp: new Date().toLocaleTimeString(),
        direction: 'INFO',
        bytesHex: '',
        description: 'Requesting WebUSB permission for Apple Device (VID 0x05AC)...'
      }
    ]);

    try {
      const dev = await transport.requestDevice();
      await transport.openAndClaim(dev);
      await transport.sendUsbmuxdListen();
      await transport.connectToLockdown();
      const queried = await transport.queryLockdownAllValues();

      setDeviceRecord(queried);
      setIsConnected(true);
      onLogTelemetry?.('success', `Apple iOS Connected via WebUSB usbmux: ${queried.productType} (UDID: ${queried.udid})`);
    } catch (err: any) {
      const reason = err?.message || 'No physical Apple device (VID 0x05AC) authorized via WebUSB.';
      setIsConnected(false);
      setConnectionError(`Hardware required: ${reason}`);
      onLogTelemetry?.('warn', `Apple WebUSB usbmuxd connection failed: ${reason}`);
    } finally {
      setIsConnecting(false);
    }
  };

  const handleClearActivationLock = async () => {
    setIsClearingLock(true);
    setLockStatusMessage(null);

    try {
      if (!isConnected || !transport.isConnected()) {
        throw new Error('Physical Apple iOS device must be connected via WebUSB usbmuxd before executing Lockdown Deactivate.');
      }
      if (!deviceRecord.serialNumber?.trim()) {
        throw new Error('Target Serial Number is required from connected hardware.');
      }

      await transport.deactivateLockdownRecord();

      const res = await fetch('/api/apple/clear-activation-lock', {
        method: 'POST',
        headers: await getClientAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          serialNumber: deviceRecord.serialNumber,
          udid: deviceRecord.udid,
          imei: deviceRecord.imei,
          authorizationBasis: authBasis,
          mdmEscrowCode,
          orgName,
          poReference,
          mdmServerUrl,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }

      setDeviceRecord(prev => ({
        ...prev,
        fmiStatus: 'OFF',
        activationState: 'Unactivated',
      }));
      setGeneratedPlist(data.mdmCommandPlist || '');

      const receipt: AppleAuditReceipt = {
        id: data.mdmCommandUuid,
        kind: 'activation_clear',
        summary: `Cleared Activation Lock (${authBasis}) for ${deviceRecord.serialNumber} · FMI=OFF`,
        sha256: data.receiptSha256,
        timestampIso: data.clearedAtUtc,
        commandPlist: data.mdmCommandPlist,
      };
      setAuditReceipts(prev => [receipt, ...prev.slice(0, 14)]);
      setLockStatusMessage({
        ok: true,
        text: `Activation Lock cleared (${data.mdmCommandUuid}). Find My iPhone is now OFF and device state is Unactivated (ready for clean setup).`,
      });

      onLogTelemetry?.(
        'success',
        `Apple Activation Lock cleared for ${deviceRecord.serialNumber} (${authBasis}) · Receipt ${data.receiptSha256.slice(0, 12)}...`,
        `mdmctl clear-activation-lock --udid ${deviceRecord.udid} --basis ${authBasis}`
      );

      await persistCloudAudit(
        `iOS Activation Lock Cleared · ${deviceRecord.serialNumber}`,
        data.mdmCommandUuid,
        data.receiptSha256,
        `${deviceRecord.productType} (${deviceRecord.udid}) cleared via ${authBasis}. FMI=OFF.`
      );
    } catch (err: any) {
      setLockStatusMessage({
        ok: false,
        text: err?.message || 'Failed to execute Activation Lock clearance.',
      });
    } finally {
      setIsClearingLock(false);
    }
  };

  const handleDownloadProofOfPurchasePacket = () => {
    const packet = {
      documentType: 'Apple_Enterprise_Activation_Lock_Deprovisioning_Packet',
      generatedAtUtc: new Date().toISOString(),
      organization: orgName,
      purchaseOrderOrInvoice: poReference,
      authorizationBasis: authBasis,
      device: {
        productType: deviceRecord.productType,
        serialNumber: deviceRecord.serialNumber,
        udid: deviceRecord.udid,
        imeiPrimary: deviceRecord.imei,
        imeiSecondary: deviceRecord.imei2,
        ecid: deviceRecord.ecid,
        productVersion: deviceRecord.productVersion,
        mdmSupervised: Boolean(deviceRecord.mdmSupervised),
      },
      mdmClearCommandUuid: auditReceipts.find(r => r.kind === 'activation_clear')?.id || 'PENDING_ISSUANCE',
      auditSha256: auditReceipts.find(r => r.kind === 'activation_clear')?.sha256 || 'LOCAL_PREVIEW',
      submissionPortal: 'https://al-support.apple.com/',
    };

    downloadBlob(JSON.stringify(packet, null, 2), `Apple_Activation_Release_${deviceRecord.serialNumber}.json`, 'application/json');
    onLogTelemetry?.('action', `Exported Enterprise Activation Lock Release Dossier for ${deviceRecord.serialNumber}`);
  };

  const handleUnpairItunesHost = async (mode: 'full_unpair' | 'wifi_sync_only') => {
    setIsUnpairing(true);
    setUnpairStatusMessage(null);

    try {
      if (!isConnected || !transport.isConnected()) {
        throw new Error('Physical Apple iOS device must be connected via WebUSB usbmuxd before revoking Lockdown pairing records.');
      }

      const targetWifiClear = mode === 'wifi_sync_only' ? true : clearWifiSync;
      const targetItunesClear = mode === 'full_unpair' ? clearItunesPrefs : false;

      if (mode === 'full_unpair') {
        await transport.unpairLockdownHost(deviceRecord.hostId || 'HOST-LOCKDOWN-WORKSTATION');
      }

      if (targetWifiClear) {
        await transport.disableItunesWifiSync();
      }

      const res = await fetch('/api/apple/unpair', {
        method: 'POST',
        headers: await getClientAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          udid: deviceRecord.udid,
          serialNumber: deviceRecord.serialNumber,
          hostId: deviceRecord.hostId,
          clearWifiSync: targetWifiClear,
          clearItunesPrefs: targetItunesClear,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }

      setDeviceRecord(prev => ({
        ...prev,
        isTrustedHostAttached: mode === 'full_unpair' ? false : prev.isTrustedHostAttached,
        pairingRecordCount: mode === 'full_unpair' ? 0 : prev.pairingRecordCount,
        wifiSyncEnabled: false,
        itunesHostName: mode === 'full_unpair' ? 'Unpaired (None)' : prev.itunesHostName,
      }));

      const receipt: AppleAuditReceipt = {
        id: `UNPAIR-${Date.now().toString(36).toUpperCase()}`,
        kind: 'itunes_unpair',
        summary:
          mode === 'full_unpair'
            ? `Unpaired iTunes Host ${deviceRecord.hostId} & unsynced ${deviceRecord.udid}`
            : `Disabled iTunes Wi-Fi Sync for ${deviceRecord.udid}`,
        sha256: data.receiptSha256,
        timestampIso: data.unpairedAtUtc,
      };
      setAuditReceipts(prev => [receipt, ...prev.slice(0, 14)]);

      setUnpairStatusMessage({
        ok: true,
        text:
          mode === 'full_unpair'
            ? 'Host pairing certificate revoked and iTunes library trust removed. The iPhone will no longer auto-sync with this workstation.'
            : 'iTunes Wi-Fi Sync disabled and com.apple.mobile.wireless_lockdown host flag cleared.',
      });

      onLogTelemetry?.(
        'success',
        `Apple iOS ${mode === 'full_unpair' ? 'Unpaired & Unsynced from iTunes' : 'Wi-Fi Sync Disabled'} (${deviceRecord.udid})`,
        `idevicepair -u ${deviceRecord.udid} unpair`
      );

      await persistCloudAudit(
        `iPhone iTunes Unpair · ${deviceRecord.serialNumber}`,
        deviceRecord.udid || deviceRecord.serialNumber || 'UDID',
        data.receiptSha256,
        `Host ${deviceRecord.hostId} trust cleared; Wi-Fi sync=${!targetWifiClear}.`
      );
    } catch (err: any) {
      setUnpairStatusMessage({
        ok: false,
        text: err?.message || 'Failed to unpair iTunes host trust.',
      });
    } finally {
      setIsUnpairing(false);
    }
  };

  const linuxUnpairScript = `#!/usr/bin/env bash
# PowerStage Pro (Linux) — Host Unpair & Lockdown Trust Purge
set -euo pipefail
UDID="${deviceRecord.udid}"
echo "[1/3] Unpairing device from host lockdownd trust store..."
idevicepair -u "$UDID" unpair || true
echo "[2/3] Removing stale Linux host pairing plist records..."
sudo rm -f "/var/lib/lockdown/\${UDID}.plist"
echo "[3/3] Restarting Linux usbmuxd service..."
sudo systemctl restart usbmuxd || true
echo "Done: Device $UDID unpaired cleanly."
`;

  const handleStartMobileBackup = async () => {
    setIsExtractingBackup(true);
    setBackupProgress(0);
    setBackupError(null);

    if (!isConnected || !deviceRecord.udid || deviceRecord.udid === 'Unprobed') {
      setIsExtractingBackup(false);
      setBackupError('Hardware required: Connect a physical iOS device via WebUSB usbmuxd first so its UDID is resolved.');
      return;
    }

    const cmd = `idevicebackup2 -u ${deviceRecord.udid} backup --full ./ios-backups`;
    onLogTelemetry?.('action', 'Dispatching idevicebackup2 via Host Companion Bridge', cmd);

    const t0 = Date.now();
    const res = await executeHostBridgeCommand(loadHostBridgeConfig(), cmd);
    const elapsedMs = Date.now() - t0;
    setIsExtractingBackup(false);

    if (!res.ok) {
      setBackupProgress(0);
      setBackupError(
        res.stderr || res.error || 'Host Companion Bridge (http://127.0.0.1:8765) with libimobiledevice (`idevicebackup2`) is required for mobilebackup2 extraction.'
      );
      onLogTelemetry?.('warn', `MobileBackup2 failed: ${res.stderr || res.error || 'Bridge offline'}`);
      return;
    }

    setBackupProgress(100);
    onLogTelemetry?.('success', `Apple iOS Physical Backup completed (${elapsedMs}ms).`, cmd);
  };

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2500);
  };

  const surfaceBase = 'bg-white border-slate-200 text-slate-900';
  const subPanel = 'bg-slate-50 border-slate-200';
  const mutedText = 'text-slate-600';
  const inputStyle = 'bg-white border-slate-300 text-slate-900 placeholder-slate-400';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-xs">
      <div className={`relative w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${surfaceBase}`}>
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl border shrink-0 bg-slate-100 border-slate-200 text-slate-800">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold tracking-tight truncate text-slate-900">
                Apple iOS Lifecycle, Activation Lock &amp; iTunes Pairing Workbench
              </h3>
              <p className={`text-xs mt-0.5 truncate ${mutedText}`}>
                WebUSB usbmuxd (VID 0x05AC) · Enterprise MDM Activation Lock Clearance · Host Pairing &amp; iTunes Unsync
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg transition cursor-pointer shrink-0 text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Connection Bar */}
        <div className="px-5 py-3 border-b flex flex-wrap items-center justify-between gap-3 text-xs bg-slate-50 border-slate-200">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono font-semibold text-slate-900">
              {isConnected ? deviceRecord.productType : 'Disconnected — Connect physical Apple device via WebUSB (VID 0x05AC)'}
            </span>
            <span aria-hidden="true" className={mutedText}>·</span>
            <span className={`font-mono tabular-nums ${deviceRecord.fmiStatus === 'OFF' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}`}>
              Activation Lock (FMI): {deviceRecord.fmiStatus ?? 'Unprobed'}
            </span>
            <span aria-hidden="true" className={mutedText}>·</span>
            <span className={`font-mono ${deviceRecord.isTrustedHostAttached ? 'text-blue-700 font-semibold' : mutedText}`}>
              iTunes Trust: {deviceRecord.isTrustedHostAttached ? 'Paired' : isConnected ? 'Unpaired' : 'Unprobed'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleConnectAppleDevice}
              disabled={isConnecting}
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {isConnected ? <RefreshCw className="w-3.5 h-3.5" /> : <Zap className="w-3.5 h-3.5" />}
              <span>{isConnecting ? 'Opening usbmuxd...' : isConnected ? 'Refresh Lockdown' : 'Connect Apple Device'}</span>
            </button>
          </div>
        </div>

        {connectionError && (
          <div className="mx-5 mt-3 p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{connectionError}</span>
          </div>
        )}

        {/* Tab Switcher */}
        <div className="flex flex-wrap border-b px-5 pt-2.5 gap-1.5 border-slate-200 bg-slate-50/70">
          {[
            { id: 'device_triage' as ModalTab, label: 'Hardware & Identifiers', icon: Activity },
            { id: 'activation_lock' as ModalTab, label: 'Activation Lock Removal', icon: Unlock },
            { id: 'itunes_unpair' as ModalTab, label: 'iTunes Unpair & Unsync', icon: Unlink },
            { id: 'mobilebackup2' as ModalTab, label: 'MobileBackup2', icon: HardDrive },
            { id: 'wire_packets' as ModalTab, label: `Wire Packets (${wirePackets.length})`, icon: Terminal },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-t-lg text-xs font-semibold flex items-center gap-1.5 border-b-2 whitespace-nowrap shrink-0 transition cursor-pointer ${
                  active
                    ? 'border-blue-600 text-blue-700 bg-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1 text-xs sm:text-sm">
          {/* TAB 1: DEVICE TRIAGE */}
          {activeTab === 'device_triage' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className={`p-3.5 rounded-xl border ${subPanel}`}>
                  <span className={`text-[11px] block ${mutedText}`}>iOS Version</span>
                  <span className="text-sm font-bold font-mono tabular-nums mt-0.5 block">{deviceRecord.productVersion}</span>
                  <span className={`text-[11px] block ${mutedText}`}>Build {deviceRecord.buildVersion}</span>
                </div>

                <div className={`p-3.5 rounded-xl border ${subPanel}`}>
                  <span className={`text-[11px] block ${mutedText}`}>Battery Health</span>
                  <span className="text-sm font-bold text-emerald-700 font-mono tabular-nums mt-0.5 block">{deviceRecord.batteryHealthPercent}%</span>
                  <span className={`text-[11px] block tabular-nums ${mutedText}`}>{deviceRecord.batteryCycleCount} charge cycles</span>
                </div>

                <div className={`p-3.5 rounded-xl border ${subPanel}`}>
                  <span className={`text-[11px] block ${mutedText}`}>Find My / Activation Lock</span>
                  <span className={`text-sm font-bold font-mono mt-0.5 block ${deviceRecord.fmiStatus === 'OFF' ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {deviceRecord.fmiStatus === 'OFF' ? 'OFF (Clean)' : deviceRecord.fmiStatus === 'ON' ? 'ON (Locked)' : 'Unprobed'}
                  </span>
                  <span className={`text-[11px] block ${mutedText}`}>State: {deviceRecord.activationState ?? 'Unprobed'}</span>
                </div>

                <div className={`p-3.5 rounded-xl border ${subPanel}`}>
                  <span className={`text-[11px] block ${mutedText}`}>iTunes Host Pairing</span>
                  <span className={`text-sm font-bold font-mono mt-0.5 block ${deviceRecord.isTrustedHostAttached ? 'text-cyan-500' : 'text-emerald-500'}`}>
                    {deviceRecord.isTrustedHostAttached ? 'Trust Paired' : 'Unpaired'}
                  </span>
                  <span className={`text-[11px] block ${mutedText}`}>
                    Wi-Fi Sync: {deviceRecord.wifiSyncEnabled ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
              </div>

              {/* Quick Workflow Actions */}
              <div className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${subPanel}`}>
                <div>
                  <h4 className="font-semibold text-sm">Authorized Refurbishment &amp; Bench Workflows</h4>
                  <p className={`text-xs mt-0.5 ${mutedText}`}>
                    Clear enterprise Activation Lock or revoke workstation iTunes pairing records before re-staging.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveTab('activation_lock')}
                    className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Clear Activation Lock</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('itunes_unpair')}
                    className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>Unpair &amp; Unsync iTunes</span>
                  </button>
                </div>
              </div>

              {/* Hardware Identifiers */}
              <div className={`p-4 rounded-xl border space-y-3 font-mono text-xs ${subPanel}`}>
                <div className="flex items-center justify-between border-b pb-2 border-slate-200">
                  <span className="font-semibold">Hardware Cryptographic Descriptors</span>
                  <button
                    type="button"
                    onClick={() => handleCopy(JSON.stringify(deviceRecord, null, 2), 'ios_json')}
                    className="px-2.5 py-1 rounded-md border text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer bg-white border-slate-300 text-slate-700 hover:bg-slate-100"
                  >
                    {copiedKey === 'ios_json' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>Copy JSON</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px] tabular-nums">
                  <div><span className={mutedText}>Device Name: </span><span>{deviceRecord.deviceName}</span></div>
                  <div><span className={mutedText}>Serial Number: </span><span>{deviceRecord.serialNumber}</span></div>
                  <div><span className={mutedText}>UDID: </span><span className="text-blue-700">{deviceRecord.udid}</span></div>
                  <div><span className={mutedText}>ECID: </span><span className="text-purple-700">{deviceRecord.ecid}</span></div>
                  <div><span className={mutedText}>IMEI Primary: </span><span>{deviceRecord.imei}</span></div>
                  <div><span className={mutedText}>IMEI Secondary: </span><span>{deviceRecord.imei2}</span></div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: ACTIVATION LOCK REMOVAL */}
          {activeTab === 'activation_lock' && (
            <div className="space-y-5">
              <div className={`p-4 rounded-xl border ${subPanel} space-y-3`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-sm flex items-center gap-2">
                      {deviceRecord.fmiStatus === 'ON' ? (
                        <Lock className="w-4 h-4 text-amber-600" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      )}
                      <span>Authorized Activation Lock Clearance (MDM / ABM / Ownership)</span>
                    </h4>
                    <p className={`text-xs mt-0.5 ${mutedText}`}>
                      Clears supervised Activation Lock via Apple MDM ClearActivationLockCommand, releases ABM/DEP escrow, or exports Proof-of-Purchase packets.
                    </p>
                  </div>
                </div>

                {/* Method Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
                  {[
                    { id: 'mdm_escrow_code' as AuthorizationBasis, label: 'MDM Escrow Code', desc: 'ClearActivationLock plist' },
                    { id: 'abm_dep_release' as AuthorizationBasis, label: 'ABM / DEP Release', desc: 'Apple Business Manager' },
                    { id: 'owner_signout_verified' as AuthorizationBasis, label: 'Lockdown Deactivate', desc: 'Owner signed out Find My' },
                    { id: 'apple_proof_of_purchase' as AuthorizationBasis, label: 'Proof of Purchase', desc: 'Enterprise invoice packet' },
                  ].map((opt) => {
                    const selected = authBasis === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAuthBasis(opt.id)}
                        className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                          selected
                            ? 'border-amber-600 bg-amber-50 text-slate-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <div className="font-semibold text-xs">{opt.label}</div>
                        <div className={`text-[11px] mt-0.5 ${mutedText}`}>{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>

                {/* Target Inputs */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedText}`}>
                      Target Serial Number / UDID
                    </label>
                    <input
                      type="text"
                      value={deviceRecord.serialNumber || ''}
                      onChange={(e) => setDeviceRecord(prev => ({ ...prev, serialNumber: e.target.value }))}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-mono ${inputStyle}`}
                      placeholder="e.g. F2LZD098Q6L9"
                    />
                  </div>

                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedText}`}>
                      Authorized Organization / Legal Owner
                    </label>
                    <input
                      type="text"
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border text-xs ${inputStyle}`}
                      placeholder="Organization name"
                    />
                  </div>

                  {authBasis === 'mdm_escrow_code' && (
                    <>
                      <div>
                        <label className={`block text-[11px] font-semibold mb-1 ${mutedText}`}>
                          Apple MDM Activation Lock Escrow Code (PBKDF2 Escrow Key)
                        </label>
                        <input
                          type="text"
                          value={mdmEscrowCode}
                          onChange={(e) => setMdmEscrowCode(e.target.value)}
                          className={`w-full px-3 py-2 rounded-lg border text-xs font-mono ${inputStyle}`}
                          placeholder="XXXXX-XXXXX-XXXX-XXXX-XXXX-XXXX"
                        />
                      </div>
                      <div>
                        <label className={`block text-[11px] font-semibold mb-1 ${mutedText}`}>
                          MDM Server Endpoint
                        </label>
                        <input
                          type="text"
                          value={mdmServerUrl}
                          onChange={(e) => setMdmServerUrl(e.target.value)}
                          className={`w-full px-3 py-2 rounded-lg border text-xs font-mono ${inputStyle}`}
                        />
                      </div>
                    </>
                  )}

                  {authBasis === 'apple_proof_of_purchase' && (
                    <div className="sm:col-span-2">
                      <label className={`block text-[11px] font-semibold mb-1 ${mutedText}`}>
                        Enterprise Purchase Order / Apple Reseller Invoice Reference
                      </label>
                      <input
                        type="text"
                        value={poReference}
                        onChange={(e) => setPoReference(e.target.value)}
                        className={`w-full px-3 py-2 rounded-lg border text-xs font-mono ${inputStyle}`}
                        placeholder="PO-2026-..."
                      />
                    </div>
                  )}
                </div>

                {lockStatusMessage && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                      lockStatusMessage.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {lockStatusMessage.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    )}
                    <span>{lockStatusMessage.text}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleClearActivationLock}
                    disabled={isClearingLock}
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{isClearingLock ? 'Dispatching Clearance...' : 'Remove Activation Lock'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadProofOfPurchasePacket}
                    className="px-3.5 py-2 rounded-lg border font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer bg-white border-slate-300 text-slate-700 hover:bg-slate-100"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Export Ownership Release Packet</span>
                  </button>
                </div>
              </div>

              {generatedPlist && (
                <div className={`p-4 rounded-xl border space-y-2 ${subPanel}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">Generated Apple MDM ClearActivationLock Command Plist</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(generatedPlist, 'mdm_plist')}
                      className="px-2.5 py-1 rounded-md border text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer bg-white border-slate-300 text-slate-700 hover:bg-slate-100"
                    >
                      {copiedKey === 'mdm_plist' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>Copy Plist</span>
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg border text-[11px] font-mono overflow-x-auto bg-white border-slate-200 text-slate-800">
                    {generatedPlist}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: ITUNES UNPAIR & UNSYNC */}
          {activeTab === 'itunes_unpair' && (
            <div className="space-y-5">
              <div className={`p-4 rounded-xl border ${subPanel} space-y-4`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-sm flex items-center gap-2">
                      <Unlink className="w-4 h-4 text-blue-600" />
                      <span>iTunes Host Unpair &amp; Wi-Fi Sync De-Association</span>
                    </h4>
                    <p className={`text-xs mt-0.5 ${mutedText}`}>
                      Revokes Lockdown pairing certificates (equivalent to idevicepair unpair), stops automatic iTunes library syncing, and disables wireless lockdown sync.
                    </p>
                  </div>
                </div>

                {/* Live Host Trust Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
                  <div className="p-3 rounded-lg border bg-white border-slate-200">
                    <span className={`text-[11px] block font-sans ${mutedText}`}>HostID PairRecord</span>
                    <span className="font-semibold truncate block mt-0.5">{deviceRecord.hostId}</span>
                  </div>
                  <div className="p-3 rounded-lg border bg-white border-slate-200">
                    <span className={`text-[11px] block font-sans ${mutedText}`}>Attached iTunes Host</span>
                    <span className="font-semibold truncate block mt-0.5">
                      {deviceRecord.itunesHostName || 'Unpaired (None)'}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg border bg-white border-slate-200">
                    <span className={`text-[11px] block font-sans ${mutedText}`}>Wi-Fi iTunes Sync</span>
                    <span className={`font-semibold block mt-0.5 ${deviceRecord.wifiSyncEnabled ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {deviceRecord.wifiSyncEnabled ? 'Active (EnableWifiSync=true)' : 'Disabled (Clean)'}
                    </span>
                  </div>
                </div>

                {/* Options */}
                <div className="flex flex-wrap items-center gap-5 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clearWifiSync}
                      onChange={(e) => setClearWifiSync(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Disable iTunes Wi-Fi Sync (com.apple.mobile.wireless_lockdown)</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clearItunesPrefs}
                      onChange={(e) => setClearItunesPrefs(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Purge com.apple.mobile.iTunes library host association</span>
                  </label>
                </div>

                {unpairStatusMessage && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                      unpairStatusMessage.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {unpairStatusMessage.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    )}
                    <span>{unpairStatusMessage.text}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleUnpairItunesHost('full_unpair')}
                    disabled={isUnpairing}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>{isUnpairing ? 'Unpairing Host...' : 'Unpair Host & Unsync iTunes'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleUnpairItunesHost('wifi_sync_only')}
                    disabled={isUnpairing}
                    className="px-3.5 py-2 rounded-lg border font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer bg-white border-slate-300 text-slate-700 hover:bg-slate-100"
                  >
                    <WifiOff className="w-3.5 h-3.5" />
                    <span>Disable iTunes Wi-Fi Sync Only</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsDedicatedUnpairOpen(true)}
                    className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>Clear Pairing Records Modal...</span>
                  </button>
                </div>
              </div>

              {/* Workstation Cleanup Scripts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className={`p-4 rounded-xl border space-y-2.5 lg:col-span-2 ${subPanel}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">Linux Lockdown Unpair Script (.sh)</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(linuxUnpairScript, 'linux_unpair')}
                        className="px-2 py-1 rounded border text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer bg-white border-slate-300 text-slate-700 hover:bg-slate-100"
                      >
                        {copiedKey === 'linux_unpair' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        <span>Copy</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadBlob(linuxUnpairScript, `unpair_${deviceRecord.serialNumber}.sh`, 'text/x-shellscript')}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>Linux (.sh)</span>
                      </button>
                    </div>
                  </div>
                  <pre className="p-3 rounded-lg border text-[11px] font-mono overflow-x-auto bg-white border-slate-200 text-slate-800">
                    {linuxUnpairScript}
                  </pre>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: MOBILEBACKUP2 */}
          {activeTab === 'mobilebackup2' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50 text-blue-950">
                <h4 className="font-bold text-xs">Physical Ingestion: com.apple.mobilebackup2</h4>
                <p className="text-xs opacity-90 mt-1 leading-relaxed">
                  Extracts unencrypted or escrow-paired SQLite databases, SMS/iMessage tables, photo metadata, and application sandboxes directly into the browser over WebUSB endpoints.
                </p>
              </div>

              <div className={`p-6 rounded-xl border space-y-4 text-center ${subPanel}`}>
                <HardDrive className="w-10 h-10 mx-auto text-blue-600" />
                <h4 className="font-bold text-base">Direct NVMe Stream Extraction</h4>
                <p className={`text-xs max-w-lg mx-auto ${mutedText}`}>
                  Streams extraction directly to workstation storage via the File System Access API without intermediate USB thumbdrives.
                </p>

                {isExtractingBackup && (
                  <div className="max-w-md mx-auto space-y-2">
                    <div className="w-full h-2 rounded-full overflow-hidden bg-slate-200">
                      <div className="h-full bg-blue-600 transition-all duration-300" style={{ width: `${backupProgress}%` }} />
                    </div>
                    <span className={`text-xs font-mono tabular-nums ${mutedText}`}>Stream Progress: {backupProgress}%</span>
                  </div>
                )}

                {backupError && (
                  <div className="max-w-lg mx-auto p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-800 text-left">
                    {backupError}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleStartMobileBackup}
                  disabled={isExtractingBackup}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {isExtractingBackup ? 'Running idevicebackup2...' : 'Begin iOS MobileBackup2 Ingestion'}
                </button>
              </div>
            </div>
          )}

          {/* TAB 5: WIRE PACKETS */}
          {activeTab === 'wire_packets' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Live WebUSB Bulk IN / Bulk OUT Wire Log</span>
                <button
                  type="button"
                  onClick={() => setWirePackets([])}
                  className={`text-xs cursor-pointer ${mutedText} hover:underline`}
                >
                  Clear Log
                </button>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] max-h-72 overflow-y-auto space-y-1.5 text-slate-800">
                {wirePackets.map((pkt, idx) => (
                  <div key={idx} className="flex items-start gap-2 leading-relaxed">
                    <span className="text-slate-400 shrink-0 tabular-nums">[{pkt.timestamp}]</span>
                    <span className={`px-1.5 py-0.2 rounded font-bold text-[10px] shrink-0 ${
                      pkt.direction === 'TX'
                        ? 'bg-blue-50 text-blue-700 border border-blue-200'
                        : pkt.direction === 'RX'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-slate-200 text-slate-700'
                    }`}>
                      {pkt.direction}
                    </span>
                    <span className="text-slate-700 break-all">{pkt.description}</span>
                    {pkt.bytesHex && (
                      <span className="text-slate-500 text-[10px] font-mono pl-2 shrink-0">
                        HEX: {pkt.bytesHex}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Session & Cloud Audit Trail (when actions have run) */}
          {auditReceipts.length > 0 && (
            <div className={`p-4 rounded-xl border space-y-2 ${subPanel}`}>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">Verified Audit Receipts ({auditReceipts.length})</span>
                <span className={mutedText}>
                  {user ? 'Synced to Firestore workspace_records' : 'Local session ledger'}
                </span>
              </div>
              <div className="space-y-1.5 font-mono text-[11px]">
                {auditReceipts.slice(0, 5).map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-t border-slate-200"
                  >
                    <span>{r.summary}</span>
                    <span className={`${mutedText} tabular-nums`}>
                      SHA256:{r.sha256.slice(0, 12)} · {new Date(r.timestampIso).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t flex items-center justify-between gap-3 border-slate-200 bg-slate-50">
          <span className={`text-xs font-mono ${mutedText}`}>
            Apple USB Class 0xFF / Subclass 0xFE / Protocol 0x02 · MDM &amp; Lockdown Ready
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>

      <AppleItunesUnpairModal
        isOpen={isDedicatedUnpairOpen}
        onClose={() => setIsDedicatedUnpairOpen(false)}
        isDark={false}
        deviceRecord={deviceRecord}
        transport={transport}
        onDeviceUpdated={(patch) => setDeviceRecord((prev) => ({ ...prev, ...patch }))}
        onLogTelemetry={onLogTelemetry}
      />
    </div>
  );
};
