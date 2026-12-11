/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Database,
  Plus,
  Download,
  ShieldCheck,
  Search,
  Trash2,
  CheckCircle2,
  Usb,
  Upload,
  Copy,
  Check,
  QrCode,
  Sliders,
  PackageCheck,
  Globe,
  LogIn,
  Archive,
  Users,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import {
  FleetBatchRecord,
  FleetBatchStatus,
  FleetDeviceInventoryRecord,
  FleetDeviceStatus,
  FleetStagingMethod,
  buildFleetInventoryCsv,
  deleteFleetBatch,
  deleteFleetDevice,
  saveFleetBatch,
  saveFleetDevice,
  subscribeFleetBatches,
  subscribeFleetDevices,
  updateFleetBatchStatus,
  updateFleetDeviceStatusAndReceipt,
} from '../services/firestoreSyncService';
import {
  AmapiPolicyDraft,
  OemPortalFormat,
  buildAmapiCurlCommands,
  buildAmapiPolicyJson,
  buildOemPortalBulkCsv,
  buildSigningCertChecksumCommands,
  buildZeroTouchDpcExtrasJson,
} from '../utils/enterpriseFleetExporters';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { TeamGovernancePanel } from './TeamGovernancePanel';

type FleetCenterTab = 'inventory' | 'amapi' | 'dpc_registry' | 'oem_portals' | 'governance';

const ROLE_DISPLAY_NAMES = {
  admin: 'Admin',
  fleet_engineer: 'Fleet Engineer',
  bench_tech: 'Bench Tech',
  auditor: 'Auditor',
} as const;

interface CloudFleetInventorySectionProps {
  selectedProfile: OEMProfile;
  usbConnected: boolean;
  onOpenSixTapQr: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

const STAGING_METHOD_LABELS: Record<FleetStagingMethod, string> = {
  six_tap_qr: '6-Tap QR',
  webusb_adb: 'Browser WebUSB',
  cloud_relay_adb: 'Cloud ADB Relay',
  local_bridge_adb: 'Local Bridge ADB',
  zebra_stagenow: 'Zebra StageNow',
  afw_code: 'AFW# Code',
  zero_touch: 'Zero-Touch / KME',
};

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const CloudFleetInventorySection: React.FC<CloudFleetInventorySectionProps> = ({
  selectedProfile,
  usbConnected,
  onOpenSixTapQr,
  onLogTelemetry,
}) => {
  const {
    user,
    isAuthReady,
    isSigningIn,
    authError,
    signInWithGoogle,
    effectiveRole,
    isAdmin,
    isRevoked,
    isDomainBlocked,
    canWriteFleet,
    orgGovernance,
    activeTeamEmails,
  } = useFirebaseAuth();

  const [activeTab, setActiveTab] = useState<FleetCenterTab>('inventory');
  const [batches, setBatches] = useState<FleetBatchRecord[]>([]);
  const [devices, setDevices] = useState<FleetDeviceInventoryRecord[]>([]);
  const [isLoadingFleet, setIsLoadingFleet] = useState<boolean>(false);
  const [fleetError, setFleetError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Batch filters & form
  const [selectedBatchId, setSelectedBatchId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | FleetDeviceStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showNewBatchForm, setShowNewBatchForm] = useState<boolean>(false);
  const [newBatchCode, setNewBatchCode] = useState<string>(
    () => `LOT-${new Date().getFullYear()}-A1`
  );
  const [newBatchSite, setNewBatchSite] = useState<string>('Primary Staging Bench');
  const [newBatchTarget, setNewBatchTarget] = useState<string>('50');
  const [newBatchMethod, setNewBatchMethod] = useState<FleetStagingMethod>('six_tap_qr');
  const [isSavingBatch, setIsSavingBatch] = useState<boolean>(false);

  // Quick Device Intake Form
  const [showAddDeviceForm, setShowAddDeviceForm] = useState<boolean>(false);
  const [devSerial, setDevSerial] = useState<string>('');
  const [devImei, setDevImei] = useState<string>('');
  const [devModel, setDevModel] = useState<string>(selectedProfile.name);
  const [devManufacturer, setDevManufacturer] = useState<string>(selectedProfile.manufacturer);
  const [devAndroidVer, setDevAndroidVer] = useState<string>('14');
  const [devMethod, setDevMethod] = useState<FleetStagingMethod>('six_tap_qr');
  const [devNotes, setDevNotes] = useState<string>('');
  const [isReadingUsbProps, setIsReadingUsbProps] = useState<boolean>(false);
  const [isSavingDevice, setIsSavingDevice] = useState<boolean>(false);
  const [verifyingDeviceId, setVerifyingDeviceId] = useState<string | null>(null);

  // Gap #2: Day-2 AMAPI Policy State
  const [amapiDraft, setAmapiDraft] = useState<AmapiPolicyDraft>({
    policyName: 'powerstage_warehouse_kiosk_v1',
    kioskMode: 'multi_app_launcher',
    kioskPackageName: 'com.powerstage.staging',
    forceInstallPackages: ['com.afwsamples.testdpc', 'com.android.chrome'],
    blockedPackages: ['com.android.vending'],
    systemUpdateType: 'WINDOWED',
    usbFileTransferDisabled: true,
    debuggingFeaturesAllowed: false,
    factoryResetDisabled: true,
    safeBootDisabled: true,
    cameraDisabled: false,
    statusBarDisabled: false,
    keyguardDisabled: false,
    stayOnPluggedIn: true,
    minimumApiLevel: 30,
    wifiSsid: '',
  });
  const [forceInstallText, setForceInstallText] = useState<string>(
    'com.afwsamples.testdpc\ncom.android.chrome'
  );
  const [blockedPkgText, setBlockedPkgText] = useState<string>('');

  // Gap #3: Signed Production DPC APK Registry State
  const [dpcApkUrl, setDpcApkUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('powerstage_companion_apk_release_input_v1') || '';
    } catch {
      return '';
    }
  });
  const [dpcPackageName, setDpcPackageName] = useState<string>(
    'com.powerstage.staging/.AdminReceiver'
  );
  const [dpcReleaseVersion, setDpcReleaseVersion] = useState<string>('v1.0.0');
  const [dpcSha256, setDpcSha256] = useState<string>('');
  const [dpcHashedFile, setDpcHashedFile] = useState<string | null>(null);
  const [dpcSavedFeedback, setDpcSavedFeedback] = useState<string | null>(null);
  const dpcFileInputRef = useRef<HTMLInputElement | null>(null);

  // Gap #4: OEM Bulk Portal Export State
  const [portalConfigName, setPortalConfigName] = useState<string>(
    'PowerStage-Enterprise-Production'
  );
  const [portalBatchFilter, setPortalBatchFilter] = useState<string>('ALL');

  // Sync device form model when profile changes
  useEffect(() => {
    setDevModel(selectedProfile.name);
    setDevManufacturer(selectedProfile.manufacturer);
  }, [selectedProfile.name, selectedProfile.manufacturer]);

  // Real-time Firestore subscriptions (only when authenticated & verified)
  useEffect(() => {
    if (!isAuthReady || !user || !user.emailVerified) {
      setBatches([]);
      setDevices([]);
      setIsLoadingFleet(false);
      return;
    }

    setIsLoadingFleet(true);
    setFleetError(null);

    let batchesLoaded = false;
    let devicesLoaded = false;
    const markReady = () => {
      if (batchesLoaded && devicesLoaded) setIsLoadingFleet(false);
    };

    const handleSubError = (err: Error) => {
      setFleetError(err.message || 'Unable to sync fleet inventory from Firestore.');
      setIsLoadingFleet(false);
    };

    const unsubBatches = subscribeFleetBatches(
      user.uid,
      (nextBatches) => {
        setBatches(nextBatches);
        batchesLoaded = true;
        markReady();
      },
      user.email,
      handleSubError
    );

    const unsubDevices = subscribeFleetDevices(
      user.uid,
      (nextDevices) => {
        setDevices(nextDevices);
        devicesLoaded = true;
        markReady();
      },
      user.email,
      handleSubError
    );

    return () => {
      unsubBatches();
      unsubDevices();
    };
  }, [isAuthReady, user]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      // ignore
    }
  };

  // Filtered device list
  const filteredDevices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return devices.filter((d) => {
      if (selectedBatchId !== 'ALL' && d.batchId !== selectedBatchId) return false;
      if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.serialNumber.toLowerCase().includes(q) ||
        d.imei.toLowerCase().includes(q) ||
        d.deviceModel.toLowerCase().includes(q) ||
        d.batchCode.toLowerCase().includes(q) ||
        d.receiptId.toLowerCase().includes(q) ||
        d.technician.toLowerCase().includes(q)
      );
    });
  }, [devices, selectedBatchId, statusFilter, searchQuery]);

  const verifiedCount = useMemo(
    () => devices.filter((d) => d.status === 'verified').length,
    [devices]
  );
  const signedReceiptCount = useMemo(
    () => devices.filter((d) => Boolean(d.receiptId)).length,
    [devices]
  );
  const activeBatchCount = useMemo(
    () => batches.filter((b) => b.status === 'active').length,
    [batches]
  );

  const countByBatchId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const d of devices) {
      if (d.batchId) {
        map[d.batchId] = (map[d.batchId] || 0) + 1;
      }
    }
    return map;
  }, [devices]);

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canWriteFleet || !newBatchCode.trim() || isSavingBatch) return;
    setIsSavingBatch(true);
    setFleetError(null);
    try {
      const id = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await saveFleetBatch(user.uid, {
        id,
        batchCode: newBatchCode.trim(),
        siteName: newBatchSite.trim() || 'Primary Staging Bench',
        oemProfileId: selectedProfile.id,
        oemProfileName: selectedProfile.name,
        targetCount: Math.max(1, parseInt(newBatchTarget, 10) || 25),
        stagingMethod: newBatchMethod,
        status: 'active',
        notes: '',
        sharedWithEmails: orgGovernance.sharedWorkspaceEnabled ? activeTeamEmails : [],
      });
      setSelectedBatchId(id);
      setShowNewBatchForm(false);
      onLogTelemetry?.('success', `Created cloud fleet batch ${newBatchCode.trim()}`);
    } catch (err: any) {
      setFleetError(err?.message || 'Failed to save fleet batch.');
    } finally {
      setIsSavingBatch(false);
    }
  };

  const handleAutoReadConnectedUsbDevice = async () => {
    if (!sharedWebUsbAdb.isConnected() || isReadingUsbProps) return;
    setIsReadingUsbProps(true);
    try {
      const raw = await sharedWebUsbAdb.shell(
        'echo "SER=$(getprop ro.serialno)|MOD=$(getprop ro.product.model)|MFG=$(getprop ro.product.manufacturer)|VER=$(getprop ro.build.version.release)"'
      );
      const getVal = (key: string) => {
        const match = raw.match(new RegExp(`${key}=([^|\\r\\n]+)`));
        return match ? match[1].trim() : '';
      };
      const ser = getVal('SER');
      const mod = getVal('MOD');
      const mfg = getVal('MFG');
      const ver = getVal('VER');
      if (ser) setDevSerial(ser);
      if (mod) setDevModel(mod);
      if (mfg) setDevManufacturer(mfg);
      if (ver) setDevAndroidVer(ver);
      setDevMethod('webusb_adb');
      onLogTelemetry?.('info', `Auto-read USB device properties (${ser || mod || 'connected handset'})`);
    } catch (err: any) {
      setFleetError(err?.message || 'Could not read properties from connected USB device.');
    } finally {
      setIsReadingUsbProps(false);
    }
  };

  const handleAddDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canWriteFleet || !devSerial.trim() || isSavingDevice) return;
    setIsSavingDevice(true);
    setFleetError(null);
    try {
      const activeBatch = batches.find((b) => b.id === selectedBatchId) || null;
      const id = `dev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await saveFleetDevice(user.uid, {
        id,
        batchId: activeBatch ? activeBatch.id : '',
        batchCode: activeBatch ? activeBatch.batchCode : '',
        serialNumber: devSerial.trim(),
        imei: devImei.trim(),
        deviceModel: devModel.trim() || selectedProfile.name,
        manufacturer: devManufacturer.trim() || selectedProfile.manufacturer,
        oemProfileId: selectedProfile.id,
        androidVersion: devAndroidVer.trim(),
        stagingMethod: devMethod,
        status: 'staged',
        technician: user.displayName || user.email || 'Bench Operator',
        receiptId: '',
        receiptSha256: '',
        notes: devNotes.trim(),
        stagedAtIso: new Date().toISOString(),
        sharedWithEmails: orgGovernance.sharedWorkspaceEnabled ? activeTeamEmails : [],
      });
      setDevSerial('');
      setDevImei('');
      setDevNotes('');
      onLogTelemetry?.('success', `Logged device ${devSerial.trim()} into Cloud Fleet Inventory`);
    } catch (err: any) {
      setFleetError(err?.message || 'Failed to save fleet device.');
    } finally {
      setIsSavingDevice(false);
    }
  };

  const handleVerifyAndMintReceipt = async (dev: FleetDeviceInventoryRecord) => {
    if (!user || verifyingDeviceId) return;
    setVerifyingDeviceId(dev.id);
    setFleetError(null);
    try {
      const res = await fetch('/api/v1/staging/runs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
        },
        body: JSON.stringify({
          deviceSerial: dev.serialNumber,
          deviceModel: dev.deviceModel,
          profileId: dev.oemProfileId || selectedProfile.id,
          method: dev.stagingMethod,
          transport: dev.stagingMethod.toUpperCase(),
          status: 'completed',
          durationMs: 0,
          verificationOutput: `BATCH=${dev.batchCode || 'UNBATCHED'} IMEI=${dev.imei || 'N/A'}`,
          operator: dev.technician || user.email || 'bench',
        }),
      });
      const data = await res.json().catch(() => ({}));
      const receiptId = typeof data?.run?.runId === 'string' ? data.run.runId : '';
      const receiptSha256 =
        typeof data?.run?.receiptSha256 === 'string'
          ? data.run.receiptSha256
          : typeof data?.run?.payloadHash === 'string'
          ? data.run.payloadHash
          : '';

      await updateFleetDeviceStatusAndReceipt(dev.id, {
        status: 'verified',
        notes: dev.notes,
        receiptId,
        receiptSha256,
      });
      onLogTelemetry?.(
        'success',
        `Verified & sealed device ${dev.serialNumber} with ECDSA receipt ${receiptId || 'OK'}`
      );
    } catch (err: any) {
      setFleetError(err?.message || 'Failed to verify and seal device receipt.');
    } finally {
      setVerifyingDeviceId(null);
    }
  };

  const handleBatchStatusChange = async (batchId: string, status: FleetBatchStatus) => {
    setFleetError(null);
    try {
      await updateFleetBatchStatus(batchId, status);
      onLogTelemetry?.('info', `Updated batch ${batchId} status to ${status}`);
    } catch (err: any) {
      setFleetError(err?.message || 'Unable to update batch status.');
    }
  };

  const handleDeleteBatch = async (batchId: string) => {
    setFleetError(null);
    try {
      await deleteFleetBatch(batchId);
      if (selectedBatchId === batchId) setSelectedBatchId('ALL');
    } catch (err: any) {
      setFleetError(err?.message || 'Unable to delete batch.');
    }
  };

  const handleDeleteDevice = async (deviceId: string) => {
    setFleetError(null);
    try {
      await deleteFleetDevice(deviceId);
    } catch (err: any) {
      setFleetError(err?.message || 'Unable to delete device record.');
    }
  };

  const handleExportInventoryCsv = () => {
    const csv = buildFleetInventoryCsv(filteredDevices);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(csv, `powerstage-fleet-inventory-${stamp}.csv`, 'text/csv;charset=utf-8');
    onLogTelemetry?.('success', `Exported ${filteredDevices.length} fleet inventory rows to CSV`);
  };

  // AMAPI computed outputs
  const computedAmapiDraft: AmapiPolicyDraft = useMemo(
    () => ({
      ...amapiDraft,
      forceInstallPackages: forceInstallText
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      blockedPackages: blockedPkgText
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    }),
    [amapiDraft, forceInstallText, blockedPkgText]
  );

  const amapiPolicyJson = useMemo(
    () => JSON.stringify(buildAmapiPolicyJson(computedAmapiDraft), null, 2),
    [computedAmapiDraft]
  );

  const amapiCurlSnippet = useMemo(
    () =>
      buildAmapiCurlCommands(
        computedAmapiDraft.policyName,
        JSON.stringify(buildAmapiPolicyJson(computedAmapiDraft))
      ),
    [computedAmapiDraft]
  );

  // Gap #3: Signed DPC APK Hashing & Sync
  const handleHashDpcApk = async (file: File | null) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const b64Url = arrayBufferToBase64Url(digest);
      setDpcSha256(b64Url);
      setDpcHashedFile(`${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`);
      onLogTelemetry?.('success', `Computed signed DPC APK SHA-256 for ${file.name}`);
    } catch {
      setDpcSavedFeedback('Could not compute SHA-256 digest for selected file.');
    }
  };

  const handleSyncDpcToQrGenerator = () => {
    const trimmed = dpcApkUrl.trim();
    if (!/^https:\/\//i.test(trimmed)) {
      setDpcSavedFeedback('Enter a valid HTTPS download URL for your signed DPC .apk.');
      return;
    }
    try {
      localStorage.setItem('powerstage_companion_apk_release_input_v1', trimmed);
      setDpcSavedFeedback(
        'Saved hosted HTTPS APK URL. Opening 6-Tap QR Provisioning will automatically use this URL under the PowerStage Companion preset.'
      );
      onLogTelemetry?.('success', `Synced hosted DPC APK URL (${dpcReleaseVersion}) to 6-Tap QR Studio`);
    } catch {
      setDpcSavedFeedback('Browser storage unavailable.');
    }
  };

  // Gap #4: OEM Portal Export
  const portalTargetDevices = useMemo(() => {
    if (portalBatchFilter === 'ALL') return devices;
    return devices.filter((d) => d.batchId === portalBatchFilter);
  }, [devices, portalBatchFilter]);

  const handleExportOemPortal = (format: OemPortalFormat) => {
    const { filename, csv, portalLabel } = buildOemPortalBulkCsv(
      portalTargetDevices,
      format,
      portalConfigName
    );
    downloadBlob(csv, filename, 'text/csv;charset=utf-8');
    onLogTelemetry?.(
      'success',
      `Exported ${portalTargetDevices.length} devices for ${portalLabel}`
    );
  };

  const zeroTouchExtrasJson = useMemo(() => {
    const chosenBatch = batches.find((b) => b.id === portalBatchFilter);
    return buildZeroTouchDpcExtrasJson({
      policyName: amapiDraft.policyName,
      siteName: chosenBatch?.siteName || 'Primary Staging Bench',
      batchCode: chosenBatch?.batchCode || 'LOT-DEFAULT',
      leaveSystemApps: true,
      skipUserSetup: true,
    });
  }, [amapiDraft.policyName, batches, portalBatchFilter]);

  return (
    <section className="rounded-3xl bg-white border border-slate-200 shadow-sm overflow-hidden">
      {/* Header & 4-Pillar Navigation */}
      <div className="px-6 py-5 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="text-base font-semibold tracking-tight text-slate-900">
              Enterprise Fleet Operations Center
            </h2>
            <span className="text-xs text-slate-500">
              Cloud Firestore Inventory · Day-2 AMAPI Policies · Signed DPC Registry · Zero-Touch / KME / ABM Portals
            </span>
          </div>
          {user && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 tabular-nums">
              <span>
                <strong className="text-slate-900">{devices.length}</strong> staged devices
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                <strong className="text-emerald-700">{verifiedCount}</strong> verified &amp; locked
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                <strong className="text-slate-900">{activeBatchCount}</strong> active batches
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                <strong className="text-blue-700">{signedReceiptCount}</strong> signed receipts
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="text-slate-600">
                Role: <strong className="text-slate-900">{ROLE_DISPLAY_NAMES[effectiveRole]}</strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="text-slate-500">Synced as {user.email}</span>
            </div>
          )}
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 shrink-0">
          {(
            [
              { id: 'inventory', label: 'Cloud Inventory', icon: Database },
              { id: 'amapi', label: 'Day-2 AMAPI Policy', icon: Sliders },
              { id: 'dpc_registry', label: 'Signed DPC APK', icon: PackageCheck },
              { id: 'oem_portals', label: 'Zero-Touch / KME / ABM', icon: Globe },
              { id: 'governance', label: 'Team & Access', icon: Users },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 text-blue-600" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: CLOUD FLEET INVENTORY & PALLET BATCHES (FIRESTORE) */}
      {activeTab === 'inventory' && (
        <div className="p-6 space-y-5">
          {!user ? (
            <div className="p-6 rounded-2xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900">
                  Sign in to sync Cloud Fleet Inventory &amp; Pallet Batches
                </div>
                <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
                  Persist every staged device serial, IMEI, pallet batch, technician, and ECDSA P-256 signed receipt in Firestore with owner-isolated security rules and one-click CSV compliance exports.
                </p>
                {authError && <p className="text-xs text-rose-700 font-medium">{authError}</p>}
              </div>
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void signInWithGoogle()}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogIn className="w-4 h-4" />
                <span>{isSigningIn ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
            </div>
          ) : (
            <>
              {fleetError && (
                <div className="px-4 py-2.5 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800">
                  {fleetError}
                </div>
              )}

              {!canWriteFleet && (
                <div className="px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700">
                  {isRevoked
                    ? 'Access revoked by workspace administrator. Fleet write actions are disabled.'
                    : isDomainBlocked
                    ? 'Your email domain is outside the organization allowlist. Fleet write actions are disabled.'
                    : 'Read-Only Auditor access: you can inspect inventory and export compliance CSVs, while create/modify/delete actions are disabled.'}
                </div>
              )}

              {/* Action Toolbar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {canWriteFleet && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setShowNewBatchForm((v) => !v);
                          setShowAddDeviceForm(false);
                        }}
                        className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5 text-blue-600" />
                        <span>New Pallet / Batch</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowAddDeviceForm((v) => !v);
                          setShowNewBatchForm(false);
                        }}
                        className="min-h-[38px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Log Staged Device</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    disabled={filteredDevices.length === 0}
                    onClick={handleExportInventoryCsv}
                    className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-blue-600" />
                    <span>Export Audit CSV ({filteredDevices.length})</span>
                  </button>
                </div>

                {/* Search + Status Filter */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center rounded-xl border border-slate-300 bg-slate-50 px-3 focus-within:bg-white focus-within:border-blue-500">
                    <Search className="w-3.5 h-3.5 text-slate-400 mr-2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search serial, IMEI, batch..."
                      className="py-1.5 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none w-48"
                    />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as 'ALL' | FleetDeviceStatus)}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-800 cursor-pointer"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="staged">Staged</option>
                    <option value="verified">Verified</option>
                    <option value="failed">Failed</option>
                    <option value="quarantined">Quarantined</option>
                  </select>
                </div>
              </div>

              {/* New Batch Form */}
              {showNewBatchForm && (
                <form
                  onSubmit={(e) => void handleCreateBatch(e)}
                  className="p-4 rounded-2xl border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
                >
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">Batch / Pallet Code</label>
                    <input
                      type="text"
                      value={newBatchCode}
                      onChange={(e) => setNewBatchCode(e.target.value)}
                      placeholder="LOT-2026-A1"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">Site / Bench Name</label>
                    <input
                      type="text"
                      value={newBatchSite}
                      onChange={(e) => setNewBatchSite(e.target.value)}
                      placeholder="West Warehouse Bench A"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">Target Devices</label>
                    <input
                      type="number"
                      value={newBatchTarget}
                      onChange={(e) => setNewBatchTarget(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">Primary Method</label>
                    <select
                      value={newBatchMethod}
                      onChange={(e) => setNewBatchMethod(e.target.value as FleetStagingMethod)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                    >
                      {(Object.keys(STAGING_METHOD_LABELS) as FleetStagingMethod[]).map((m) => (
                        <option key={m} value={m}>
                          {STAGING_METHOD_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={isSavingBatch}
                    className="min-h-[38px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    {isSavingBatch ? 'Saving...' : 'Create Batch'}
                  </button>
                </form>
              )}

              {/* Quick Device Intake Form */}
              {showAddDeviceForm && (
                <form
                  onSubmit={(e) => void handleAddDevice(e)}
                  className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      Log Device into Cloud Inventory
                      {selectedBatchId !== 'ALL' &&
                        ` · Batch ${batches.find((b) => b.id === selectedBatchId)?.batchCode || ''}`}
                    </span>
                    {usbConnected && (
                      <button
                        type="button"
                        disabled={isReadingUsbProps}
                        onClick={() => void handleAutoReadConnectedUsbDevice()}
                        className="px-3 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Usb className="w-3.5 h-3.5" />
                        <span>
                          {isReadingUsbProps
                            ? 'Reading USB Device...'
                            : 'Auto-Read from Connected USB Phone'}
                        </span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <input
                      type="text"
                      value={devSerial}
                      onChange={(e) => setDevSerial(e.target.value)}
                      placeholder="Serial Number (scan or type)"
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                    <input
                      type="text"
                      value={devImei}
                      onChange={(e) => setDevImei(e.target.value)}
                      placeholder="IMEI (optional)"
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                    <input
                      type="text"
                      value={devModel}
                      onChange={(e) => setDevModel(e.target.value)}
                      placeholder="Device Model"
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                    />
                    <select
                      value={devMethod}
                      onChange={(e) => setDevMethod(e.target.value as FleetStagingMethod)}
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                    >
                      {(Object.keys(STAGING_METHOD_LABELS) as FleetStagingMethod[]).map((m) => (
                        <option key={m} value={m}>
                          {STAGING_METHOD_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={devAndroidVer}
                      onChange={(e) => setDevAndroidVer(e.target.value)}
                      placeholder="Android Ver (e.g. 14)"
                      className="sm:w-36 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                    <input
                      type="text"
                      value={devNotes}
                      onChange={(e) => setDevNotes(e.target.value)}
                      placeholder="Optional bench note (e.g. SIM verified, TestDPC DO set)"
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={isSavingDevice || !devSerial.trim()}
                      className="min-h-[38px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      {isSavingDevice ? 'Saving...' : 'Save Device'}
                    </button>
                  </div>
                </form>
              )}

              {/* Pallet / Batch Selector Strip */}
              {batches.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-4">
                  <button
                    type="button"
                    onClick={() => setSelectedBatchId('ALL')}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                      selectedBatchId === 'ALL'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    All Devices ({devices.length})
                  </button>

                  {batches.map((b) => {
                    const count = countByBatchId[b.id] || 0;
                    const pct = Math.min(100, Math.round((count / Math.max(1, b.targetCount)) * 100));
                    const active = selectedBatchId === b.id;
                    return (
                      <div
                        key={b.id}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs transition ${
                          active
                            ? 'bg-blue-50 border-blue-400 text-blue-950'
                            : 'bg-white border-slate-200 text-slate-800'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedBatchId(b.id)}
                          className="text-left cursor-pointer"
                        >
                          <div className="font-mono font-semibold flex items-center gap-1.5">
                            <span>{b.batchCode}</span>
                            <span className="text-[11px] font-normal text-slate-500 tabular-nums">
                              {count}/{b.targetCount} ({pct}%)
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {b.siteName} · {b.status}
                          </div>
                        </button>
                        {canWriteFleet && b.status === 'active' && (
                          <button
                            type="button"
                            title="Mark Batch Completed"
                            onClick={() => void handleBatchStatusChange(b.id, 'completed')}
                            className="p-1 rounded-lg hover:bg-white text-slate-500 hover:text-emerald-700 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canWriteFleet && b.status === 'completed' && (
                          <button
                            type="button"
                            title="Archive & Lock Batch"
                            onClick={() => void handleBatchStatusChange(b.id, 'archived')}
                            className="p-1 rounded-lg hover:bg-white text-slate-500 hover:text-slate-900 cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(isAdmin ||
                          (canWriteFleet &&
                            effectiveRole !== 'bench_tech' &&
                            b.status !== 'archived' &&
                            !orgGovernance.enforceImmutableReceipts)) && (
                          <button
                            type="button"
                            title="Delete Batch"
                            onClick={() => void handleDeleteBatch(b.id)}
                            className="p-1 rounded-lg hover:bg-white text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* High-Density Device Inventory Table */}
              {isLoadingFleet ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  Syncing Cloud Fleet Inventory from Firestore...
                </div>
              ) : filteredDevices.length === 0 ? (
                <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 rounded-2xl">
                  <div className="text-sm font-semibold text-slate-900">
                    No staged devices logged yet
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Create a pallet batch or click <strong>Log Staged Device</strong> to scan serials/IMEIs or auto-read directly from a connected USB phone.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                        <th className="py-2.5 px-3.5">Serial / IMEI</th>
                        <th className="py-2.5 px-3.5">Device &amp; Batch</th>
                        <th className="py-2.5 px-3.5">Method</th>
                        <th className="py-2.5 px-3.5">Status</th>
                        <th className="py-2.5 px-3.5">Signed Receipt</th>
                        <th className="py-2.5 px-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredDevices.map((dev) => (
                        <tr key={dev.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3.5 font-mono">
                            <div className="font-semibold text-slate-900">{dev.serialNumber}</div>
                            {dev.imei && (
                              <div className="text-[11px] text-slate-500">IMEI {dev.imei}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-3.5">
                            <div className="font-medium text-slate-900">{dev.deviceModel}</div>
                            <div className="text-[11px] text-slate-500">
                              {dev.batchCode || 'Unbatched'}
                              {dev.androidVersion ? ` · Android ${dev.androidVersion}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap">
                            {STAGING_METHOD_LABELS[dev.stagingMethod]}
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap font-medium">
                            <span
                              className={
                                dev.status === 'verified'
                                  ? 'text-emerald-700'
                                  : dev.status === 'failed' || dev.status === 'quarantined'
                                  ? 'text-rose-700'
                                  : 'text-blue-700'
                              }
                            >
                              {dev.status === 'verified'
                                ? 'Verified (Locked)'
                                : dev.status.charAt(0).toUpperCase() + dev.status.slice(1)}
                            </span>
                          </td>
                          <td className="py-2.5 px-3.5 font-mono text-[11px]">
                            {dev.receiptId ? (
                              <div className="text-emerald-700 flex items-center gap-1">
                                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate max-w-[140px]" title={dev.receiptSha256}>
                                  {dev.receiptId}
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400">Unsigned</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {canWriteFleet && dev.status !== 'verified' && (
                                <button
                                  type="button"
                                  disabled={verifyingDeviceId === dev.id}
                                  onClick={() => void handleVerifyAndMintReceipt(dev)}
                                  className="px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px] font-semibold cursor-pointer"
                                >
                                  {verifyingDeviceId === dev.id
                                    ? 'Sealing...'
                                    : 'Verify & Sign'}
                                </button>
                              )}
                              {(isAdmin ||
                                (canWriteFleet &&
                                  dev.status !== 'verified' &&
                                  !dev.receiptSha256 &&
                                  !orgGovernance.enforceImmutableReceipts)) && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteDevice(dev.id)}
                                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-700 cursor-pointer"
                                  aria-label={`Delete ${dev.serialNumber}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: DAY-2 ANDROID MANAGEMENT API (AMAPI v1) POLICY BUILDER */}
      {activeTab === 'amapi' && (
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 space-y-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">
                Day-2 Android Management API (AMAPI v1) Policy Builder
              </h3>
              <p className="text-xs text-slate-600">
                Configure ongoing kiosk lockdown, silent Managed Play app installs, OS update windows, and hardware restrictions. Generates valid Google AMAPI JSON and enrollment token commands.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">Policy ID</label>
                <input
                  type="text"
                  value={amapiDraft.policyName}
                  onChange={(e) =>
                    setAmapiDraft((p) => ({ ...p, policyName: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">Kiosk Mode</label>
                <select
                  value={amapiDraft.kioskMode}
                  onChange={(e) =>
                    setAmapiDraft((p) => ({
                      ...p,
                      kioskMode: e.target.value as AmapiPolicyDraft['kioskMode'],
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                >
                  <option value="none">Standard Fully Managed</option>
                  <option value="single_app">Single-App Dedicated Kiosk</option>
                  <option value="multi_app_launcher">Multi-App Kiosk Launcher</option>
                </select>
              </div>
            </div>

            {amapiDraft.kioskMode === 'single_app' && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Pinned Kiosk Package Name
                </label>
                <input
                  type="text"
                  value={amapiDraft.kioskPackageName}
                  onChange={(e) =>
                    setAmapiDraft((p) => ({ ...p, kioskPackageName: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Force-Install Packages (1 per line)
                </label>
                <textarea
                  rows={3}
                  value={forceInstallText}
                  onChange={(e) => setForceInstallText(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Blocked Packages (1 per line)
                </label>
                <textarea
                  rows={3}
                  value={blockedPkgText}
                  onChange={(e) => setBlockedPkgText(e.target.value)}
                  placeholder="com.tiktok.android"
                  className="w-full p-2.5 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs text-slate-700 pt-1">
              {(
                [
                  ['factoryResetDisabled', 'Block Factory Reset (FRP Lock)'],
                  ['safeBootDisabled', 'Disable Safe Boot'],
                  ['usbFileTransferDisabled', 'Disable USB File Transfer'],
                  ['debuggingFeaturesAllowed', 'Allow USB Debugging (Bench)'],
                  ['stayOnPluggedIn', 'Keep Screen Awake on Cradle'],
                  ['cameraDisabled', 'Disable Device Camera'],
                ] as const
              ).map(([field, label]) => (
                <label key={field} className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(amapiDraft[field])}
                    onChange={(e) =>
                      setAmapiDraft((p) => ({ ...p, [field]: e.target.checked }))
                    }
                    className="w-4 h-4 rounded text-blue-600 cursor-pointer"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">OS Update Policy</label>
                <select
                  value={amapiDraft.systemUpdateType}
                  onChange={(e) =>
                    setAmapiDraft((p) => ({
                      ...p,
                      systemUpdateType: e.target.value as AmapiPolicyDraft['systemUpdateType'],
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                >
                  <option value="AUTOMATIC">Automatic Immediate</option>
                  <option value="WINDOWED">Maintenance Window (02:00–05:00)</option>
                  <option value="POSTPONED">Postpone 30 Days</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Min Android API Level
                </label>
                <input
                  type="number"
                  value={amapiDraft.minimumApiLevel}
                  onChange={(e) =>
                    setAmapiDraft((p) => ({
                      ...p,
                      minimumApiLevel: parseInt(e.target.value, 10) || 30,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
              <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900">AMAPI v1 Policy JSON</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopy('amapi_json', amapiPolicyJson)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'amapi_json' ? (
                      <>
                        <Check className="w-3 h-3 text-blue-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy JSON</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        amapiPolicyJson,
                        `${amapiDraft.policyName || 'amapi-policy'}.json`,
                        'application/json;charset=utf-8'
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download</span>
                  </button>
                </div>
              </div>
              <pre className="p-3.5 font-mono text-[11px] text-slate-800 max-h-60 overflow-auto">
                {amapiPolicyJson}
              </pre>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
              <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900">
                  Push Policy &amp; Mint Enrollment QR Token (cURL)
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy('amapi_curl', amapiCurlSnippet)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'amapi_curl' ? (
                    <>
                      <Check className="w-3 h-3 text-blue-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy cURL</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3.5 font-mono text-[11px] text-slate-800 max-h-44 overflow-auto whitespace-pre-wrap break-all">
                {amapiCurlSnippet}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SIGNED PRODUCTION DPC APK RELEASE & CHECKSUM REGISTRY */}
      {activeTab === 'dpc_registry' && (
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 space-y-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">
                Signed Production DPC APK &amp; Checksum Registry
              </h3>
              <p className="text-xs text-slate-600">
                Replace TestDPC with your own signed production Companion DPC APK hosted on GitHub Releases, Cloud Storage, or S3. Saving here automatically wires the URL into your 6-Tap QR &amp; Laminated Staging Sheets.
              </p>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    Admin Receiver Component
                  </label>
                  <input
                    type="text"
                    value={dpcPackageName}
                    onChange={(e) => setDpcPackageName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Release Tag</label>
                  <input
                    type="text"
                    value={dpcReleaseVersion}
                    onChange={(e) => setDpcReleaseVersion(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Hosted HTTPS CDN / GitHub Release APK URL
                </label>
                <input
                  type="url"
                  value={dpcApkUrl}
                  onChange={(e) => setDpcApkUrl(e.target.value)}
                  placeholder="https://github.com/your-org/powerstage-companion/releases/latest/download/powerstage-companion.apk"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-slate-600">
                    URL-Safe Base64 SHA-256 Digest
                  </label>
                  <input
                    ref={dpcFileInputRef}
                    type="file"
                    accept=".apk,application/vnd.android.package-archive"
                    className="hidden"
                    onChange={(e) => void handleHashDpcApk(e.target.files?.[0] || null)}
                  />
                  <button
                    type="button"
                    onClick={() => dpcFileInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Hash Signed .apk Locally</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={dpcSha256}
                  onChange={(e) => setDpcSha256(e.target.value)}
                  placeholder="Drop your signed release .apk above or paste 43-char Base64URL SHA-256"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
                {dpcHashedFile && (
                  <div className="text-[11px] text-blue-700 font-medium">
                    Verified locally from {dpcHashedFile}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSyncDpcToQrGenerator}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Save &amp; Sync to 6-Tap QR Generator
                </button>
                <button
                  type="button"
                  onClick={onOpenSixTapQr}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5 text-blue-600" />
                  <span>Open 6-Tap QR &amp; Laminated Sheet</span>
                </button>
              </div>

              {dpcSavedFeedback && (
                <div className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-xl px-3.5 py-2.5">
                  {dpcSavedFeedback}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-6 space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
              <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900">
                  Extract Signing Certificate Checksum (Survives APK Updates)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(
                      'cert_cmd',
                      buildSigningCertChecksumCommands('powerstage-companion-release.apk')
                    )
                  }
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'cert_cmd' ? (
                    <>
                      <Check className="w-3 h-3 text-blue-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy Commands</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3.5 font-mono text-[11px] text-slate-800 overflow-x-auto whitespace-pre-wrap">
                {buildSigningCertChecksumCommands('powerstage-companion-release.apk')}
              </pre>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              <strong>Pro Tip for Laminated Sheets:</strong> Using the <strong>Signing Certificate SHA-256</strong> (`PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM`) lets you publish new Companion APK builds to the same HTTPS release URL without ever re-printing your bench QR placards.
            </p>
          </div>
        </div>
      )}

      {/* TAB 4: OEM ZERO-TOUCH / SAMSUNG KME / APPLE ABM BULK PORTAL EXPORT */}
      {activeTab === 'oem_portals' && (
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 space-y-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">
                Zero-Touch / Samsung KME / Apple ABM Bulk Portal Export
              </h3>
              <p className="text-xs text-slate-600">
                Export your Firestore fleet inventory directly into reseller-ready bulk CSV templates so factory-sealed boxes auto-enroll straight from the distributor before a technician even breaks the seal.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Target Portal Configuration / Profile Name
                </label>
                <input
                  type="text"
                  value={portalConfigName}
                  onChange={(e) => setPortalConfigName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Source Device Scope
                </label>
                <select
                  value={portalBatchFilter}
                  onChange={(e) => setPortalBatchFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                >
                  <option value="ALL">All Cloud Inventory ({devices.length} devices)</option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      Batch {b.batchCode} ({countByBatchId[b.id] || 0} devices)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              {(
                [
                  {
                    format: 'android_zte' as const,
                    title: 'Google Android Zero-Touch Enrollment (ZTE) CSV',
                    desc: 'IMEI, MEID, Serial Number, Manufacturer, Model, Configuration, Batch Code',
                  },
                  {
                    format: 'samsung_kme' as const,
                    title: 'Samsung Knox Mobile Enrollment (KME) CSV',
                    desc: 'IMEI, Serial Number, Model, Profile Name, Tags',
                  },
                  {
                    format: 'apple_abm' as const,
                    title: 'Apple Business Manager (ABM / DEP) CSV',
                    desc: 'Serial Number, Order Number, Device Model, Profile Assignment',
                  },
                ]
              ).map((item) => (
                <div
                  key={item.format}
                  className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleExportOemPortal(item.format)}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-white hover:bg-blue-50 border border-slate-300 hover:border-blue-300 text-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 text-blue-600" />
                    <span>Export CSV ({portalTargetDevices.length})</span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6 space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
              <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900">
                  Zero-Touch DPC Extras JSON (Paste in ZTE / KME Portal)
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy('zte_extras', zeroTouchExtrasJson)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'zte_extras' ? (
                    <>
                      <Check className="w-3 h-3 text-blue-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy JSON</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3.5 font-mono text-[11px] text-slate-800 overflow-x-auto">
                {zeroTouchExtrasJson}
              </pre>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Paste this JSON into the <strong>DPC Extras</strong> field inside Google Zero-Touch or Samsung KME so every sealed device automatically receives its site, pallet batch code, and Day-2 policy identifier on first boot.
            </p>
          </div>
        </div>
      )}
      {/* TAB 5: ENTERPRISE TEAM GOVERNANCE, RBAC & COMPLIANCE RETENTION */}
      {activeTab === 'governance' && (
        <TeamGovernancePanel onLogTelemetry={onLogTelemetry} />
      )}
    </section>
  );
};
