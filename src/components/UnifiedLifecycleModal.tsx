/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Single Safety Confirm & 5-Stage Lifecycle Orchestration Modal
 * (Connect -> Pair -> Elevate -> Factory Reset -> Full Provision)
 *
 * Displays the pre-flight Cross-Transport Liaison plan, confirms destructive wipe ONCE,
 * renders the offline 6-Tap QR Code & Host APK Handoff script before wipe, and bridges
 * reboot back into full post-reset provisioning.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import {
  CHANNEL_CATALOG,
  unifiedConsoleBridge,
  type UnifiedBridgeChannelId,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';
import {
  TRANSPORT_CAPABILITY_MATRIX,
  buildPreWipeProvisionHandoffBundle,
  resolveTransportLiaisonPlan,
  runPostResetProvisionStage,
  runPreWipeLifecycleStages,
  type LifecycleStageState,
  type LifecycleWipeVector,
  type UnifiedLifecycleConfig,
} from '../utils/transportLiaisonLifecycle';
import type { StagedProvisionHandoff } from '../utils/unifiedBenchSession';
import { rebootResilientWatchdog } from '../utils/rebootResilientWatchdog';
import { sharedHostWsClient } from '../utils/hostWebSocketClient';

export interface UnifiedLifecycleModalProps {
  isOpen: boolean;
  onClose: () => void;
  originChannelId: UnifiedBridgeChannelId;
  selectedOem: OEMProfile;
  defaultPackageName: string;
  defaultAdminComponent: string;
  onTriggerOobeExit: () => void;
  onGrantAdmin: (isOwner?: boolean) => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'error' | 'command',
    message: string,
    command?: string
  ) => void;
}

const WIPE_VECTOR_OPTIONS: Array<{
  id: LifecycleWipeVector;
  label: string;
  helper: string;
}> = [
  {
    id: 'adb_testharness',
    label: 'TestHarness Wipe (Keeps ADB Keys)',
    helper: 'Resets /data while preserving workstation RSA trust so Stage 5 reconnects zero-click.',
  },
  {
    id: 'adb_master_clear',
    label: 'OS Master Clear Broadcast',
    helper: 'Standard Android FACTORY_RESET broadcast across all OS / wireless transports.',
  },
  {
    id: 'webusb_fastboot_erase',
    label: 'Bootloader Fastboot Erase (-w)',
    helper: 'Direct Fastboot erase:userdata + erase:metadata when device is in Bootloader.',
  },
  {
    id: 'modem_at_factorst',
    label: 'Serial COM / Modem AT+FACTORST',
    helper: 'Uses AT factory-reset command over UART/COM before Stage 5 liaison provisioning.',
  },
];

export const UnifiedLifecycleModal: React.FC<UnifiedLifecycleModalProps> = ({
  isOpen,
  onClose,
  originChannelId,
  selectedOem,
  defaultPackageName,
  defaultAdminComponent,
  onTriggerOobeExit,
  onGrantAdmin,
  onLogTelemetry,
}) => {
  const [bridgeSnap, setBridgeSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [chosenOrigin, setChosenOrigin] = useState<UnifiedBridgeChannelId>(originChannelId);
  const [wipeVector, setWipeVector] = useState<LifecycleWipeVector>(
    () => TRANSPORT_CAPABILITY_MATRIX[originChannelId]?.preferredWipeVector || 'adb_testharness'
  );
  const [preserveEsim, setPreserveEsim] = useState(true);
  const [wipeExternalMedia, setWipeExternalMedia] = useState(true);
  const [enableAdbFlags, setEnableAdbFlags] = useState(true);
  const [exitOobe, setExitOobe] = useState(true);
  const [enrollDeviceOwnerAndGrants, setEnrollDeviceOwnerAndGrants] = useState(true);
  const [applyOemProfile, setApplyOemProfile] = useState(true);
  const [deployMdmAndApkBundle, setDeployMdmAndApkBundle] = useState(true);
  const [packageName, setPackageName] = useState(defaultPackageName || 'com.powerstage.staging');
  const [adminComponent, setAdminComponent] = useState(
    defaultAdminComponent || 'com.powerstage.staging/.PowerStageAdminReceiver'
  );
  const [apkDownloadUrl, setApkDownloadUrl] = useState('');
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [safetyArmed, setSafetyArmed] = useState(false);

  const [phase, setPhase] = useState<'confirm' | 'executing' | 'awaiting_reboot' | 'done'>('confirm');
  const [stages, setStages] = useState<LifecycleStageState[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [handoffBundle, setHandoffBundle] = useState<StagedProvisionHandoff | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [receiptSha256, setReceiptSha256] = useState<string>('');
  const [finalSummary, setFinalSummary] = useState<string>('');
  const [isAutoPolling, setIsAutoPolling] = useState<boolean>(false);
  const [isResumingStage5, setIsResumingStage5] = useState<boolean>(false);
  const [copiedScript, setCopiedScript] = useState<boolean>(false);
  const [pairAddr, setPairAddr] = useState<string>('127.0.0.1:');
  const [pairCode, setPairCode] = useState<string>('');
  const [connectAddr, setConnectAddr] = useState<string>('');
  const [pairBusy, setPairBusy] = useState<boolean>(false);
  const [pairFeedback, setPairFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const activeConfigRef = useRef<UnifiedLifecycleConfig | null>(null);
  const stagesRef = useRef<LifecycleStageState[]>([]);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  stagesRef.current = stages;

  useEffect(() => {
    return unifiedConsoleBridge.subscribe(setBridgeSnap);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setChosenOrigin(originChannelId);
    setWipeVector(
      TRANSPORT_CAPABILITY_MATRIX[originChannelId]?.preferredWipeVector || 'adb_testharness'
    );
    setPackageName(defaultPackageName || 'com.powerstage.staging');
    setAdminComponent(
      defaultAdminComponent || 'com.powerstage.staging/.PowerStageAdminReceiver'
    );
    setSafetyArmed(false);
    setPhase('confirm');
    setStages([]);
    setLogs([]);
    setHandoffBundle(null);
    setQrDataUrl('');
    setReceiptSha256('');
    setFinalSummary('');
    setIsAutoPolling(false);
    setIsResumingStage5(false);
    setPairFeedback(null);
  }, [isOpen, originChannelId, defaultPackageName, defaultAdminComponent]);

  useEffect(() => {
    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = 0;
    }
  }, [phase]);

  const liaisonPlan = useMemo(
    () => resolveTransportLiaisonPlan(chosenOrigin, bridgeSnap),
    [chosenOrigin, bridgeSnap]
  );

  // Build QR DataURL whenever handoffBundle updates
  useEffect(() => {
    if (!handoffBundle?.qrPayloadJson) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(handoffBundle.qrPayloadJson, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [handoffBundle]);

  // Automatic background reconnect poll while awaiting post-wipe reboot
  useEffect(() => {
    if (!isOpen || phase !== 'awaiting_reboot' || !isAutoPolling || !activeConfigRef.current) {
      return;
    }
    const timer = window.setInterval(() => {
      if (isResumingStage5 || !activeConfigRef.current) return;
      void handleResumePostResetProvision(true);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [isOpen, phase, isAutoPolling, isResumingStage5]);

  if (!isOpen) return null;

  const buildCurrentConfig = (): UnifiedLifecycleConfig => ({
    originChannelId: chosenOrigin,
    wipeVector,
    preserveEsim,
    wipeExternalMedia,
    enableAdbFlags,
    exitOobe,
    enrollDeviceOwnerAndGrants,
    applyOemProfile,
    deployMdmAndApkBundle,
    packageName: packageName.trim() || 'com.powerstage.staging',
    adminComponent:
      adminComponent.trim() || `${packageName.trim() || 'com.powerstage.staging'}/.PowerStageAdminReceiver`,
    apkDownloadUrl: apkDownloadUrl.trim() || undefined,
    wifiSsid: wifiSsid.trim() || undefined,
    wifiPassword: wifiPassword || undefined,
    wifiSecurityType: wifiSsid.trim() ? 'WPA' : undefined,
    selectedOem,
  });

  const handleConfirmAndStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!safetyArmed || phase !== 'confirm') return;

    const cfg = buildCurrentConfig();
    activeConfigRef.current = cfg;
    const preStaged = buildPreWipeProvisionHandoffBundle(cfg);
    setHandoffBundle(preStaged);
    setPhase('executing');
    setLogs([`[${new Date().toLocaleTimeString()}] Authorized 5-stage lifecycle from ${liaisonPlan.originLabel}`]);

    const res = await runPreWipeLifecycleStages(cfg, {
      onStageUpdate: (nextStages, nextBundle) => {
        setStages(nextStages);
        if (nextBundle) setHandoffBundle(nextBundle);
      },
      onLog: (line) => {
        setLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${line}`].slice(-40));
      },
    });

    setStages(res.stages);
    setHandoffBundle(res.handoffBundle);
    setReceiptSha256(res.receiptSha256);
    setFinalSummary(res.summary);

    if (!res.ok) {
      setPhase('done');
      onLogTelemetry?.('error', res.summary);
      return;
    }

    onLogTelemetry?.(
      'warn',
      `Wipe executed (${cfg.wipeVector}) · Pre-staged 6-Tap QR & APK handoff · Waiting for reboot to complete Stage 5.`
    );
    rebootResilientWatchdog.armCheckpoint({
      originChannelId: cfg.originChannelId,
      wipeVector: cfg.wipeVector,
      deviceLabel: `${cfg.selectedOem.manufacturer} · ${cfg.selectedOem.name}`,
      stagedHandoff: res.handoffBundle,
    });
    setPhase('awaiting_reboot');
    setIsAutoPolling(true);
  };

  const handleResumePostResetProvision = async (silentAutoCheck = false) => {
    if (!activeConfigRef.current || isResumingStage5) return;
    setIsResumingStage5(true);
    try {
      const res = await runPostResetProvisionStage(activeConfigRef.current, stagesRef.current, {
        silentPoll: silentAutoCheck,
        onStageUpdate: (nextStages) => setStages(nextStages),
        onTriggerOobeExit,
        onGrantAdmin,
        onLog: (line) => {
          setLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${line}`].slice(-40));
        },
      });
      setStages(res.stages);
      setFinalSummary(res.summary);
      if (res.ok) {
        rebootResilientWatchdog.clearCheckpoint();
        setIsAutoPolling(false);
        setPhase('done');
        onLogTelemetry?.('success', res.summary);
      } else if (!silentAutoCheck) {
        onLogTelemetry?.('info', res.summary);
      }
    } finally {
      setIsResumingStage5(false);
    }
  };

  const handleSamePhonePair = async () => {
    const cleanPair = pairAddr.trim();
    const cleanCode = pairCode.trim().replace(/\s+/g, '');
    const cleanConnect = connectAddr.trim();
    if (!cleanPair || !/:\d{2,5}$/.test(cleanPair)) {
      setPairFeedback({ ok: false, text: 'Enter the IP:Port shown under "Pair device with pairing code" (e.g. 127.0.0.1:37123).' });
      return;
    }
    if (!/^\d{6}$/.test(cleanCode)) {
      setPairFeedback({ ok: false, text: 'Enter the 6-digit Wireless Debugging pairing code.' });
      return;
    }
    setPairBusy(true);
    setPairFeedback(null);
    try {
      if (!sharedHostWsClient.isReady()) {
        await unifiedConsoleBridge.connectChannel('host_bridge');
      }
      const res = await sharedHostWsClient.pairWirelessAdb(cleanPair, cleanCode, cleanConnect || undefined);
      const msg = [res.stdout?.trim(), res.stderr?.trim(), res.error].filter(Boolean).join(' · ');
      if (res.ok) {
        setPairFeedback({ ok: true, text: msg || 'Paired & connected this handset! Resuming provisioning...' });
        await unifiedConsoleBridge.probeAllChannels(true);
        void handleResumePostResetProvision(false);
      } else {
        setPairFeedback({ ok: false, text: msg || 'Pairing failed. Re-check the 6-digit code (it refreshes every time you re-open the dialog).' });
      }
    } finally {
      setPairBusy(false);
    }
  };

  const handleAutoScanWirelessAdb = async () => {
    setPairBusy(true);
    setPairFeedback(null);
    try {
      if (!sharedHostWsClient.isReady()) {
        await unifiedConsoleBridge.connectChannel('host_bridge');
      }
      const res = await sharedHostWsClient.autoConnectWirelessAdb();
      const msg = [res.stdout?.trim(), res.stderr?.trim(), res.error].filter(Boolean).join(' · ');
      if (res.ok) {
        setPairFeedback({ ok: true, text: msg || 'Connected this phone via Wireless Debugging! Resuming...' });
        await unifiedConsoleBridge.probeAllChannels(true);
        void handleResumePostResetProvision(false);
      } else {
        setPairFeedback({
          ok: false,
          text: msg || 'No paired Wireless Debugging endpoint found yet — enter the Pairing IP:Port and 6-digit code above once.',
        });
      }
    } finally {
      setPairBusy(false);
    }
  };

  const handleMarkQrProvisioned = () => {
    const doneSummary = 'Completed via Offline 6-Tap QR Provisioning handoff.';
    const nextStages = stagesRef.current.map((s, idx) =>
      idx === 4
        ? { ...s, status: 'completed' as const, detail: doneSummary }
        : s
    );
    setStages(nextStages);
    setFinalSummary(doneSummary);
    rebootResilientWatchdog.clearCheckpoint();
    setIsAutoPolling(false);
    setPhase('done');
    onLogTelemetry?.('success', doneSummary);
  };

  const handleDownloadHostScript = () => {
    if (!handoffBundle) return;
    const blob = new Blob([handoffBundle.hostScript], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `powerstage_post_reset_provision_${selectedOem.id}.sh`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadReceipt = () => {
    const receipt = {
      certificate: 'PowerStage 5-Stage Reset & Provision Receipt',
      originChannelId: chosenOrigin,
      recruitedHelpers: liaisonPlan.recruitedHelpers,
      wipeVector,
      preserveEsim,
      wipeExternalMedia,
      targetModel: selectedOem.name,
      sha256Seal: receiptSha256,
      stages,
      completedAtIso: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `powerstage_lifecycle_receipt_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unified-lifecycle-modal-title"
    >
      <div className="w-full max-w-3xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="shrink-0 px-5 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-white dark:bg-slate-900">
          <div className="min-w-0">
            <h2
              id="unified-lifecycle-modal-title"
              className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100"
            >
              1-Click Connect · Pair · Elevate · Factory Reset · Provision
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Origin: <strong className="text-slate-900 dark:text-slate-100">{liaisonPlan.originLabel}</strong>
              {' · '}
              Target: <strong className="text-slate-900 dark:text-slate-100">{selectedOem.name}</strong>
              {liaisonPlan.needsHelp && (
                <span> · Auto-recruits {liaisonPlan.recruitedHelpers.join(', ')}</span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setIsAutoPolling(false);
              onClose();
            }}
            aria-label="Close lifecycle dialog"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* CONFIRMATION FORM */}
        {phase === 'confirm' && (
          <form onSubmit={handleConfirmAndStart} className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs">
            {/* Origin & Pre-Flight Liaison Recruitment Plan */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  1. Initiating Transport &amp; Auto-Recruited Liaison Plan
                </span>
                <select
                  aria-label="Select Initiating Transport"
                  value={chosenOrigin}
                  onChange={(e) => {
                    const next = e.target.value as UnifiedBridgeChannelId;
                    setChosenOrigin(next);
                    setWipeVector(
                      TRANSPORT_CAPABILITY_MATRIX[next]?.preferredWipeVector || 'adb_testharness'
                    );
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
                >
                  {CHANNEL_CATALOG.map((ch) => {
                    const liveStatus =
                      bridgeSnap.channels.find((c) => c.id === ch.id)?.status || 'standby';
                    return (
                      <option key={ch.id} value={ch.id}>
                        {ch.label} ({liveStatus})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2">
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {TRANSPORT_CAPABILITY_MATRIX[chosenOrigin]?.liaisonSummary}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-1">
                  {liaisonPlan.steps.map((s) => (
                    <div
                      key={s.stageId}
                      className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-0.5"
                    >
                      <div className="font-semibold text-[11px] text-slate-900 dark:text-slate-100 truncate">
                        {s.stageLabel}
                      </div>
                      <div
                        className={`text-[10px] font-mono truncate ${
                          s.recruitedHelper
                            ? 'text-blue-600 dark:text-blue-400 font-semibold'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {s.recruitedHelper ? `Helper: ${s.executorLabel}` : `Solo: ${s.executorLabel}`}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Wipe Vector & Protection */}
            <div className="space-y-2.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                2. Destructive Factory Wipe Method &amp; Safeguards
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {WIPE_VECTOR_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setWipeVector(opt.id)}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      wipeVector === opt.id
                        ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/30 text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="font-semibold text-xs">{opt.label}</div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{opt.helper}</p>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-center justify-between gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 cursor-pointer">
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    Preserve Corporate eSIM Profiles
                  </span>
                  <input
                    type="checkbox"
                    checked={preserveEsim}
                    onChange={(e) => setPreserveEsim(e.target.checked)}
                    className="accent-emerald-600 w-4 h-4"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 cursor-pointer">
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    Wipe Shared Internal Media (/sdcard)
                  </span>
                  <input
                    type="checkbox"
                    checked={wipeExternalMedia}
                    onChange={(e) => setWipeExternalMedia(e.target.checked)}
                    className="accent-rose-600 w-4 h-4"
                  />
                </label>
              </div>
            </div>

            {/* Post-Reset Full Provisioning Stack */}
            <div className="space-y-2.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                3. Post-Reset Provisioning Stack &amp; Offline 6-Tap QR / APK Handoff
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableAdbFlags}
                    onChange={(e) => setEnableAdbFlags(e.target.checked)}
                    className="accent-blue-600"
                  />
                  <span>Re-Enable ADB &amp; Wi-Fi Debug</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exitOobe}
                    onChange={(e) => setExitOobe(e.target.checked)}
                    className="accent-blue-600"
                  />
                  <span>Exit Welcome Screen (OOBE)</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enrollDeviceOwnerAndGrants}
                    onChange={(e) => setEnrollDeviceOwnerAndGrants(e.target.checked)}
                    className="accent-blue-600"
                  />
                  <span>Device Owner + 17 VIP Grants</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyOemProfile}
                    onChange={(e) => setApplyOemProfile(e.target.checked)}
                    className="accent-blue-600"
                  />
                  <span>Apply {selectedOem.name} Defaults</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={deployMdmAndApkBundle}
                    onChange={(e) => setDeployMdmAndApkBundle(e.target.checked)}
                    className="accent-blue-600"
                  />
                  <span>Enroll Enterprise MDM / DPC &amp; Stage APK Bundle</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    DPC Package / Component
                  </label>
                  <input
                    type="text"
                    value={adminComponent}
                    onChange={(e) => {
                      setAdminComponent(e.target.value);
                      const pkg = e.target.value.split('/')[0]?.trim();
                      if (pkg) setPackageName(pkg);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Optional QR Wi-Fi SSID (for 6-Tap OOBE)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={wifiSsid}
                      onChange={(e) => setWifiSsid(e.target.value)}
                      placeholder="ShopWiFi_5G"
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                    />
                    <input
                      type="password"
                      value={wifiPassword}
                      onChange={(e) => setWifiPassword(e.target.value)}
                      placeholder="Wi-Fi Key"
                      className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Optional Companion / MDM APK Download URL (Embedded in Pre-Wipe 6-Tap QR)
                </label>
                <input
                  type="url"
                  value={apkDownloadUrl}
                  onChange={(e) => setApkDownloadUrl(e.target.value)}
                  placeholder="https://mdm.example.com/powerstage-dpc-release.apk"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                />
              </div>
            </div>

            {/* Single Destructive Safety Confirmation Gate */}
            <label
              className={`flex items-start gap-2.5 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                safetyArmed
                  ? 'border-rose-500 bg-rose-50/80 dark:bg-rose-950/40 text-rose-950 dark:text-rose-100'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
              }`}
            >
              <input
                type="checkbox"
                checked={safetyArmed}
                onChange={(e) => setSafetyArmed(e.target.checked)}
                className="mt-0.5 accent-rose-600 w-4 h-4 shrink-0"
              />
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="font-semibold leading-snug">
                Destructive Wipe Confirmation: I confirm FRP/ownership is authorized and approve full factory erasure followed by post-reset provisioning.
              </span>
            </label>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!safetyArmed}
                className="px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4" />
                <span>Authorize &amp; Run 5-Stage Lifecycle</span>
              </button>
            </div>
          </form>
        )}

        {/* LIVE EXECUTION / AWAITING REBOOT / COMPLETE */}
        {phase !== 'confirm' && (
          <div ref={bodyScrollRef} className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 text-xs">
            {/* 5-Stage Progress List */}
            <div className="space-y-2">
              {stages.map((st) => {
                const statusBadge =
                  st.status === 'completed'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : st.status === 'running'
                      ? 'text-blue-600 dark:text-blue-400'
                      : st.status === 'awaiting_reboot'
                        ? 'text-amber-600 dark:text-amber-400'
                        : st.status === 'failed'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500 dark:text-slate-400';

                const statusText =
                  st.status === 'completed'
                    ? 'Done'
                    : st.status === 'running'
                      ? 'Running'
                      : st.status === 'awaiting_reboot'
                        ? 'Waiting for Reboot / QR'
                        : st.status === 'skipped'
                          ? 'Deferred'
                          : st.status === 'failed'
                            ? 'Failed'
                            : 'Pending';

                return (
                  <div
                    key={st.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {st.label}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className={`font-semibold ${statusBadge}`}>{statusText}</span>
                        {st.recruitedVia && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                              Recruited {st.recruitedVia}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">{st.detail}</p>
                    </div>
                    {st.durationMs > 0 && (
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                        {st.durationMs}ms
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Same-Phone Wireless Debugging 1-Time Pair Workaround (controls THIS exact handset via Termux 8765) */}
            {phase === 'awaiting_reboot' && (
              <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/30 space-y-3">
                <div className="flex items-start gap-2.5">
                  <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      Running on This Phone? Pair Wireless Debugging (No Cable Needed)
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      Termux Bridge (8765) talks to this handset once Android Wireless Debugging is paired. Open <strong>Settings &rarr; Developer options &rarr; Wireless debugging &rarr; Pair device with pairing code</strong> (in Split Screen / Pop-up View) and enter the port + 6-digit code below:
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={pairAddr}
                    onChange={(e) => setPairAddr(e.target.value)}
                    placeholder="IP:Port (e.g. 127.0.0.1:37123)"
                    className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={pairCode}
                    onChange={(e) => setPairCode(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="6-digit pairing code"
                    className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={connectAddr}
                    onChange={(e) => setConnectAddr(e.target.value)}
                    placeholder="Connect IP:Port (optional — auto mDNS)"
                    className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={pairBusy}
                    onClick={() => void handleSamePhonePair()}
                    className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Wifi className="w-3.5 h-3.5" />
                    <span>{pairBusy ? 'Pairing...' : 'Pair & Connect This Phone'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={pairBusy}
                    onClick={() => void handleAutoScanWirelessAdb()}
                    className="px-3 py-2 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${pairBusy ? 'animate-spin' : ''}`} />
                    <span>Already Paired — Auto-Scan mDNS</span>
                  </button>
                </div>

                {pairFeedback && (
                  <div
                    className={`text-[11px] font-medium px-2.5 py-1.5 rounded-md ${
                      pairFeedback.ok
                        ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                        : 'bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300'
                    }`}
                  >
                    {pairFeedback.text}
                  </div>
                )}
              </div>
            )}

            {/* Offline 6-Tap QR & APK Script Bridge (Always visible once wiped) */}
            {handoffBundle && (phase === 'awaiting_reboot' || phase === 'done') && (
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-col sm:flex-row gap-4 items-center sm:items-start">
                <div className="p-2 rounded-lg bg-white border border-slate-200 shrink-0">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="Android Enterprise 6-Tap Post-Reset Provisioning QR Code"
                      className="w-40 h-40 object-contain"
                    />
                  ) : (
                    <div className="w-40 h-40 flex items-center justify-center text-slate-400">
                      <QrCode className="w-10 h-10" />
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-2.5">
                  <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    Offline 6-Tap Provisioning QR &amp; APK Handoff Ready
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    When the reset phone reaches the Welcome Screen: either tap the blank Welcome screen 6 times to scan this QR code, OR pair Wireless Debugging / USB above and click <strong>Device Booted — Finish Provisioning Now</strong>.
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    {phase === 'awaiting_reboot' && (
                      <>
                        <button
                          type="button"
                          disabled={isResumingStage5}
                          onClick={() => void handleResumePostResetProvision(false)}
                          className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isResumingStage5 ? 'animate-spin' : ''}`} />
                          <span>Device Booted — Finish Provisioning Now</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleMarkQrProvisioned}
                          className="px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Mark QR Provisioning Complete</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(handoffBundle.hostScript);
                        setCopiedScript(true);
                        setTimeout(() => setCopiedScript(false), 2000);
                      }}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {copiedScript ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedScript ? 'Copied Script' : 'Copy Host Provision Script'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadHostScript}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download .sh</span>
                    </button>
                  </div>

                  {phase === 'awaiting_reboot' && (
                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={isAutoPolling}
                        onChange={(e) => setIsAutoPolling(e.target.checked)}
                        className="accent-blue-600"
                      />
                      <span>Auto-watch USB / Host Bridge every 4.5s for rebooted handset</span>
                    </label>
                  )}
                </div>
              </div>
            )}

            {/* Live Trace Log */}
            {logs.length > 0 && (
              <pre className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-700 dark:text-slate-300 max-h-36 overflow-y-auto whitespace-pre-wrap">
                {logs.join('\n')}
              </pre>
            )}

            {/* Final Verdict & Footer */}
            {finalSummary && (
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                  {phase === 'done' && stages[4]?.status === 'completed' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <Zap className="w-4 h-4 text-blue-600 shrink-0" />
                  )}
                  <span>{finalSummary}</span>
                </div>
                {receiptSha256 && (
                  <button
                    type="button"
                    onClick={handleDownloadReceipt}
                    className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Audit Receipt</span>
                  </button>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setIsAutoPolling(false);
                  setPhase('confirm');
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reconfigure</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsAutoPolling(false);
                  onClose();
                }}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
