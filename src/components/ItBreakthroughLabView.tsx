/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Unified IT Breakthrough Core Workbench ('it-breakthrough')
 *
 * Houses all 5 core systems-engineering capabilities in a single flat operational view:
 *   01. Zero-Install Browser-to-Silicon HAL (WebUSB / WebSerial / WebHID / Host Bridge)
 *   02. Reboot-Resilient Cross-Transport Liaison & Checkpoint Watchdog
 *   03. Deterministic State Convergence & UMCF-5 Drift Guard (with Rollback)
 *   04. Cryptographic Bus-to-Compliance Attestation Ledger (ECDSA P-256 + Verifier)
 *   05. Closed-Loop Hardware & Crash Telemetry Diagnostician (1-Click Remediation)
 */

import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Wrench,
  Zap,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import {
  buildZeroInstallDriverScript,
  inspectSiliconHalSnapshot,
  type SiliconHalSnapshot,
} from '../utils/siliconHalEngine';
import {
  rebootResilientWatchdog,
  type RebootCheckpoint,
} from '../utils/rebootResilientWatchdog';
import {
  convergeDesiredDeviceState,
  runStateDriftAudit,
  type DesiredDevicePolicyState,
  type StateConvergenceReport,
} from '../utils/stateConvergenceEngine';
import {
  issueSignedComplianceDossier,
  loadStoredComplianceLedger,
  verifyComplianceDossier,
  type AttestationVerificationResult,
  type SignedComplianceDossier,
} from '../utils/cryptographicAttestationLedger';
import {
  executeClosedLoopRemediation,
  runClosedLoopHardwareTriage,
  type ClosedLoopFinding,
  type ClosedLoopTriageReport,
} from '../utils/closedLoopDiagnostician';
import { unifiedLifecycleTrigger } from '../utils/transportLiaisonLifecycle';
import { sharedUmcfEngine } from '../utils/powerStageUmcfEngine';

type BreakthroughPanelId =
  | 'silicon_hal'
  | 'reboot_liaison'
  | 'state_convergence'
  | 'crypto_attestation'
  | 'closed_loop';

export interface ItBreakthroughLabViewProps {
  selectedProfile: OEMProfile;
  defaultPackageName: string;
  defaultAdminComponent: string;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    message: string,
    command?: string
  ) => void;
}

const PANEL_TABS: Array<{ id: BreakthroughPanelId; label: string }> = [
  { id: 'silicon_hal', label: '01. Silicon HAL' },
  { id: 'reboot_liaison', label: '02. Reboot Watchdog' },
  { id: 'state_convergence', label: '03. State Convergence' },
  { id: 'crypto_attestation', label: '04. Crypto Attestation' },
  { id: 'closed_loop', label: '05. Closed-Loop Triage' },
];

export const ItBreakthroughLabView: React.FC<ItBreakthroughLabViewProps> = ({
  selectedProfile,
  defaultPackageName,
  defaultAdminComponent,
  onLogTelemetry,
}) => {
  const [activePanel, setActivePanel] = useState<BreakthroughPanelId>('silicon_hal');

  // 1. Silicon HAL State
  const [halSnap, setHalSnap] = useState<SiliconHalSnapshot | null>(null);
  const [scanningHal, setScanningHal] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // 2. Reboot Watchdog State
  const [checkpoint, setCheckpoint] = useState<RebootCheckpoint | null>(() =>
    rebootResilientWatchdog.getCheckpoint()
  );
  const [probingWatchdog, setProbingWatchdog] = useState(false);

  // 3. State Convergence State
  const [desiredPolicy, setDesiredPolicy] = useState<DesiredDevicePolicyState>({
    packageName: defaultPackageName || 'com.powerstage.staging',
    adminComponent:
      defaultAdminComponent || 'com.powerstage.staging/.PowerStageAdminReceiver',
    requireAdbEnabled: true,
    requireDeviceProvisioned: true,
    requireUserSetupComplete: true,
    requireStayAwakePlugged: true,
    requireDeviceOwner: true,
    requirePackageInstalled: true,
  });
  const [convergenceReport, setConvergenceReport] = useState<StateConvergenceReport | null>(
    null
  );
  const [runningConvergence, setRunningConvergence] = useState(false);

  // 4. Cryptographic Attestation Ledger State
  const [operatorLabel, setOperatorLabel] = useState('Authorized Depot Engineer');
  const [ledger, setLedger] = useState<SignedComplianceDossier[]>(() =>
    loadStoredComplianceLedger()
  );
  const [issuingDossier, setIssuingDossier] = useState(false);
  const [verificationMap, setVerificationMap] = useState<
    Record<string, AttestationVerificationResult>
  >({});

  // 5. Closed-Loop Diagnostician State
  const [pastedLogs, setPastedLogs] = useState('');
  const [triageReport, setTriageReport] = useState<ClosedLoopTriageReport | null>(null);
  const [runningTriage, setRunningTriage] = useState(false);
  const [remediatingId, setRemediatingId] = useState<string | null>(null);

  useEffect(() => {
    void handleScanHal();
    return rebootResilientWatchdog.subscribe(setCheckpoint);
  }, []);

  const handleCopy = (text: string, key: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleScanHal = async () => {
    setScanningHal(true);
    try {
      const snap = await inspectSiliconHalSnapshot();
      setHalSnap(snap);
    } finally {
      setScanningHal(false);
    }
  };

  const handleArmSampleWatchdog = () => {
    const cp = rebootResilientWatchdog.armCheckpoint({
      originChannelId: 'auto',
      wipeVector: 'adb_testharness',
      deviceLabel: `${selectedProfile.manufacturer} · ${selectedProfile.name}`,
    });
    setCheckpoint(cp);
    onLogTelemetry?.('action', `Armed reboot-resilient watchdog checkpoint ${cp.id}`);
  };

  const handleProbeWatchdog = async () => {
    setProbingWatchdog(true);
    try {
      const res = await rebootResilientWatchdog.probeRecoveryOnce();
      onLogTelemetry?.(res.recovered ? 'success' : 'info', res.detail);
    } finally {
      setProbingWatchdog(false);
    }
  };

  const handleObserveDrift = async () => {
    setRunningConvergence(true);
    try {
      const rep = await runStateDriftAudit(desiredPolicy);
      setConvergenceReport(rep);
      onLogTelemetry?.(
        'info',
        `State drift audit: ${rep.convergedCount} converged, ${rep.driftedCount} drifted, ${rep.unreachableCount} unreachable.`
      );
    } finally {
      setRunningConvergence(false);
    }
  };

  const handleConvergeNow = async () => {
    setRunningConvergence(true);
    try {
      const rep = await convergeDesiredDeviceState(desiredPolicy);
      setConvergenceReport(rep);
      onLogTelemetry?.(
        rep.allConverged ? 'success' : 'warn',
        `Converged ${rep.convergedCount} invariants (${rep.remediatedCount} healed).`
      );
    } finally {
      setRunningConvergence(false);
    }
  };

  const handleIssueDossier = async () => {
    setIssuingDossier(true);
    try {
      const rawBusEvidence = halSnap
        ? JSON.stringify({
            scannedAt: halSnap.scannedAt,
            devices: halSnap.devices.map((d) => ({
              vidPid: `${d.vidHex}:${d.pidHex}`,
              serial: d.serialNumber,
              protocol: d.siliconProtocol,
            })),
          })
        : undefined;
      const dossier = await issueSignedComplianceDossier({
        operatorLabel,
        usbVidPid:
          halSnap && halSnap.devices[0]
            ? `${halSnap.devices[0].vidHex}:${halSnap.devices[0].pidHex}`
            : null,
        rawBusEvidence,
      });
      setLedger(loadStoredComplianceLedger());
      const verified = await verifyComplianceDossier(dossier);
      setVerificationMap((prev) => ({
        ...prev,
        [dossier.payload.dossierId]: verified,
      }));
      onLogTelemetry?.(
        'success',
        `Issued ECDSA-P256 attestation dossier ${dossier.payload.dossierId}`
      );
    } finally {
      setIssuingDossier(false);
    }
  };

  const handleVerifyDossier = async (dossier: SignedComplianceDossier) => {
    const res = await verifyComplianceDossier(dossier);
    setVerificationMap((prev) => ({
      ...prev,
      [dossier.payload.dossierId]: res,
    }));
  };

  const handleDownloadDossier = (dossier: SignedComplianceDossier) => {
    const blob = new Blob([JSON.stringify(dossier, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${dossier.payload.dossierId}.attestation.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunTriage = async () => {
    setRunningTriage(true);
    try {
      const rep = await runClosedLoopHardwareTriage({
        pastedLogText: pastedLogs,
        packageName: desiredPolicy.packageName,
      });
      setTriageReport(rep);
      onLogTelemetry?.(
        rep.findings.length > 0 ? 'warn' : 'success',
        `Closed-loop triage found ${rep.findings.length} actionable issue(s).`
      );
    } finally {
      setRunningTriage(false);
    }
  };

  const handleRemediateFinding = async (finding: ClosedLoopFinding) => {
    setRemediatingId(finding.id);
    try {
      const res = await executeClosedLoopRemediation(finding);
      setTriageReport((prev) =>
        prev
          ? {
              ...prev,
              findings: prev.findings.map((f) =>
                f.id === finding.id
                  ? {
                      ...f,
                      remediated: res.ok,
                      postVerifyOutput: `${res.remediationOutput} | Verify: ${res.verifyOutput}`,
                    }
                  : f
              ),
            }
          : prev
      );
      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `Remediation for "${finding.title}": ${res.verifyOutput}`,
        finding.remediationCommand
      );
    } finally {
      setRemediatingId(null);
    }
  };

  const driverBundle = buildZeroInstallDriverScript(
    halSnap?.userAgentPlatform || 'windows'
  );

  return (
    <div className="space-y-6">
      {/* Header & Single Navigation Selector */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>IT Breakthrough Core</span>
              <span aria-hidden="true">·</span>
              <span>Target: {selectedProfile.manufacturer} {selectedProfile.name}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                UMCF Checkpoints: {sharedUmcfEngine.getHistoryDepth()}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Unified Hardware, Liaison, State Convergence &amp; Attestation Core
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Five integrated systems replacing OS-locked tools, brittle shell scripts, and manual compliance audits with zero-install silicon HAL discovery, reboot-resilient liaison, idempotent convergence, ECDSA attestation, and closed-loop telemetry repair.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => unifiedLifecycleTrigger.openForChannel('auto')}
              className="h-9 px-3.5 rounded-lg border border-rose-300/90 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/30 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:hover:bg-rose-600 dark:hover:border-rose-600 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>1-Click Reset &amp; Provision</span>
            </button>
          </div>
        </div>

        {/* Clean Segmented Switcher */}
        <div className="p-1 rounded-lg bg-slate-100/80 dark:bg-slate-950/80 border border-slate-200/80 dark:border-slate-800/80 flex flex-wrap gap-1">
          {PANEL_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActivePanel(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activePanel === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {/* =================================================================== */}
      {/* 01. ZERO-INSTALL BROWSER-TO-SILICON HAL                             */}
      {/* =================================================================== */}
      {activePanel === 'silicon_hal' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                01. Zero-Install Browser-to-Silicon Hardware Abstraction Layer
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Probes browser USB, Serial, HID, Bluetooth, and Host Bridge descriptors directly without OS vendor drivers or exclusive lock conflicts.
              </p>
            </div>
            <button
              type="button"
              disabled={scanningHal}
              onClick={() => void handleScanHal()}
              className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanningHal ? 'animate-spin' : ''}`} />
              <span>{scanningHal ? 'Scanning Bus…' : 'Scan Hardware Bus'}</span>
            </button>
          </div>

          {halSnap && (
            <>
              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-slate-200/80 dark:bg-slate-800/80">
                {halSnap.capabilities.map((cap) => (
                  <div
                    key={cap.api}
                    className="p-3.5 bg-slate-50/60 dark:bg-slate-950/70 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {cap.api}
                      </span>
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          cap.available
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {cap.available ? 'Ready' : 'Unavailable'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      {cap.detail}
                    </p>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Authorized &amp; Paired Bus Endpoints
                  </span>
                  <span className="font-mono tabular-nums">
                    {halSnap.devices.length} endpoint(s) · Host OS: {halSnap.userAgentPlatform}
                  </span>
                </div>

                {halSnap.devices.length === 0 ? (
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 text-xs text-slate-600 dark:text-slate-400">
                    No previously authorized WebUSB, WebSerial, or WebHID devices detected yet. Pair a handset via Unified Console Bridge or ADB &amp; Shell Hub to classify live silicon interfaces here.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
                    {halSnap.devices.map((dev) => (
                      <div key={dev.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {dev.productName}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400">
                              {dev.vidHex}:{dev.pidHex}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="font-mono text-slate-600 dark:text-slate-300">
                              {dev.siliconProtocol}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">
                            {dev.driverHint}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => unifiedLifecycleTrigger.openForChannel(dev.recommendedChannel)}
                          className="min-h-[32px] px-3 py-1 rounded-md border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Launch via {dev.recommendedChannel}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {driverBundle.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {driverBundle.filename}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(driverBundle.script, 'driver')}
                    className="min-h-[32px] px-3 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedKey === 'driver' ? 'Copied' : 'Copy Helper Script'}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-md bg-slate-950 text-slate-200 text-[11px] font-mono overflow-x-auto leading-relaxed">
                  {driverBundle.script}
                </pre>
              </div>
            </>
          )}
        </section>
      )}

      {/* =================================================================== */}
      {/* 02. REBOOT-RESILIENT CROSS-TRANSPORT LIAISON WATCHDOG               */}
      {/* =================================================================== */}
      {activePanel === 'reboot_liaison' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                02. Reboot-Resilient Cross-Transport Liaison Watchdog
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Persists reboot checkpoints across USB disconnects and recruits helper channels automatically the instant the handset finishes booting.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleArmSampleWatchdog}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>Arm Reboot Checkpoint</span>
              </button>
              {checkpoint && (
                <>
                  <button
                    type="button"
                    disabled={probingWatchdog}
                    onClick={() => void handleProbeWatchdog()}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${probingWatchdog ? 'animate-spin' : ''}`} />
                    <span>Probe Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => rebootResilientWatchdog.clearCheckpoint()}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Clear
                  </button>
                </>
              )}
            </div>
          </div>

          {!checkpoint ? (
            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
              No reboot checkpoint is currently armed. Click &ldquo;Arm Reboot Checkpoint&rdquo; or run the 1-Click Reset &amp; Provision workflow to persist recovery across USB resets.
            </div>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 overflow-hidden grid grid-cols-1 sm:grid-cols-4 gap-px bg-slate-200/80 dark:bg-slate-800/80">
                <div className="p-3.5 bg-slate-50/60 dark:bg-slate-950/70">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Phase</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {checkpoint.phase}
                  </div>
                </div>
                <div className="p-3.5 bg-slate-50/60 dark:bg-slate-950/70">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Probe Counter</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {checkpoint.attemptCount} / {checkpoint.maxAttempts}
                  </div>
                </div>
                <div className="p-3.5 bg-slate-50/60 dark:bg-slate-950/70">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Recruited Liaison</div>
                  <div className="font-mono font-semibold text-blue-600 dark:text-blue-400 mt-0.5 truncate">
                    {checkpoint.liaisonPlan.recruitedHelpers.join(' + ') || 'solo'}
                  </div>
                </div>
                <div className="p-3.5 bg-slate-50/60 dark:bg-slate-950/70">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Boot Prop</div>
                  <div className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {checkpoint.bootCompletedProp ? `sys.boot_completed=${checkpoint.bootCompletedProp}` : 'Awaiting'}
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Status: {checkpoint.statusDetail}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* =================================================================== */}
      {/* 03. DETERMINISTIC STATE CONVERGENCE & UMCF-5 DRIFT GUARD            */}
      {/* =================================================================== */}
      {activePanel === 'state_convergence' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                03. Deterministic State Convergence &amp; UMCF-5 Drift Guard
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Observes live device invariants read-only, snapshots UMCF-5 P4 state before mutations, heals only drifted flags, and supports instant rollback.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={runningConvergence}
                onClick={() => void handleObserveDrift()}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                Inspect Drift
              </button>
              <button
                type="button"
                disabled={runningConvergence}
                onClick={() => void handleConvergeNow()}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{runningConvergence ? 'Converging…' : 'Converge & Verify'}</span>
              </button>
              {sharedUmcfEngine.getHistoryDepth() > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    sharedUmcfEngine.rollbackToLastStable();
                    onLogTelemetry?.('info', 'Rolled back UMCF-5 P4 state snapshot.');
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>UMCF Rollback</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Target DPC / Agent Package</span>
              <input
                type="text"
                value={desiredPolicy.packageName}
                onChange={(e) =>
                  setDesiredPolicy((p) => ({ ...p, packageName: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Device Admin Receiver Component</span>
              <input
                type="text"
                value={desiredPolicy.adminComponent}
                onChange={(e) =>
                  setDesiredPolicy((p) => ({ ...p, adminComponent: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
              />
            </label>
          </div>

          {convergenceReport && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
              {convergenceReport.invariants.map((inv) => (
                <div
                  key={inv.id}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      {inv.label}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      Expected: {inv.expectedValue} · Observed: {inv.observedValue}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                    <span className="text-slate-400">{inv.durationMs}ms</span>
                    <span
                      className={`font-semibold ${
                        inv.status === 'converged'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : inv.status === 'drifted'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {inv.status.toUpperCase()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* =================================================================== */}
      {/* 04. CRYPTOGRAPHIC BUS-TO-COMPLIANCE ATTESTATION LEDGER              */}
      {/* =================================================================== */}
      {activePanel === 'crypto_attestation' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                04. Cryptographic Bus-to-Compliance Attestation Ledger
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Binds USB descriptors, wipe SHA-256 receipts, QC grades, and Device Owner enrollment into an ECDSA P-256 signed JSON dossier with live mathematical verification.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={operatorLabel}
                onChange={(e) => setOperatorLabel(e.target.value)}
                aria-label="Signing Operator Name"
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <button
                type="button"
                disabled={issuingDossier}
                onClick={() => void handleIssueDossier()}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{issuingDossier ? 'Signing…' : 'Sign & Issue Dossier'}</span>
              </button>
            </div>
          </div>

          {ledger.length === 0 ? (
            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
              No signed dossiers issued yet. Click &ldquo;Sign &amp; Issue Dossier&rdquo; to mint an ECDSA P-256 provenance certificate from the live session state.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
              {ledger.map((item) => {
                const ver = verificationMap[item.payload.dossierId];
                return (
                  <div key={item.payload.dossierId} className="p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          {item.payload.dossierId}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span>{item.payload.deviceIdentity.deviceLabel}</span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          Key {item.publicKeyFingerprint}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleVerifyDossier(item)}
                          className="min-h-[30px] px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-semibold whitespace-nowrap cursor-pointer"
                        >
                          Verify Seal
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadDossier(item)}
                          className="min-h-[30px] px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>Export JSON</span>
                        </button>
                      </div>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all">
                      SHA-256: {item.payloadSha256}
                    </div>
                    {ver && (
                      <div
                        className={`text-[11px] font-semibold flex items-center gap-1.5 ${
                          ver.valid
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{ver.reason}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* =================================================================== */}
      {/* 05. CLOSED-LOOP HARDWARE & CRASH TELEMETRY DIAGNOSTICIAN            */}
      {/* =================================================================== */}
      {activePanel === 'closed_loop' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                05. Closed-Loop Hardware &amp; Crash Telemetry Diagnostician
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Probes live bus/pstore/OOBE/battery state or analyzes pasted logcat/dmesg traces, maps deterministic root causes, executes 1-click fixes, and verifies closure.
              </p>
            </div>
            <button
              type="button"
              disabled={runningTriage}
              onClick={() => void handleRunTriage()}
              className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{runningTriage ? 'Analyzing…' : 'Run Live & Log Triage'}</span>
            </button>
          </div>

          <label className="block space-y-1.5 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Optional Logcat / dmesg / USB Error Paste (augmented automatically with live probes when connected)
            </span>
            <textarea
              rows={4}
              value={pastedLogs}
              onChange={(e) => setPastedLogs(e.target.value)}
              placeholder="Paste kernel ramoops, USB claimInterface error, logcat SecurityException, or leave blank to probe live hardware..."
              className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
            />
          </label>

          {triageReport && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Mode: <strong className="text-slate-900 dark:text-slate-100">{triageReport.sourceMode}</strong>
                </span>
                <span className="font-mono tabular-nums">
                  {triageReport.findings.length} finding(s) · {triageReport.healthySignals.length} healthy signal(s)
                </span>
              </div>

              {triageReport.findings.length === 0 ? (
                <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 text-xs text-emerald-800 dark:text-emerald-300">
                  No critical failure signatures matched in the captured telemetry or log input.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                  {triageReport.findings.map((finding) => (
                    <div key={finding.id} className="p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-mono font-bold ${
                              finding.severity === 'critical'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {finding.severity.toUpperCase()}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            {finding.title}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={remediatingId === finding.id}
                          onClick={() => void handleRemediateFinding(finding)}
                          className="min-h-[30px] px-3 py-1 rounded-md bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <Wrench className="w-3 h-3" />
                          <span>
                            {remediatingId === finding.id
                              ? 'Applying Fix…'
                              : finding.remediationLabel}
                          </span>
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        {finding.evidence} — {finding.rootCause}
                      </p>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <Terminal className="w-3 h-3 shrink-0" />
                        <span>{finding.remediationCommand}</span>
                      </div>
                      {finding.postVerifyOutput && (
                        <div className="p-2 rounded bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                          Post-Fix Verification: {finding.postVerifyOutput}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
