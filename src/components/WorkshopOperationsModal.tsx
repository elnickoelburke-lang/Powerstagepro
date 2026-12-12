/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Workshop Operations, Core 9-System Truth Audit,
 * Hardware Safety & Recovery Triage, Chained Audit Log & Release Readiness.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  LifeBuoy,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import type { TabKey } from './TopNav';
import {
  classifyHardwareCommand,
  diagnoseHardwareFailure,
  type HardwareRecoveryPlaybook,
} from '../utils/hardwareSafetyGuard';
import {
  fetchMergedOperationalAuditEvents,
  recordDualOperationalAudit,
} from '../utils/operationalAuditSync';
import { auth, googleAuthProvider } from '../lib/firebase';
import { signInWithPopup, onAuthStateChanged, type User } from 'firebase/auth';

export type WorkshopOpsTab = 'audit' | 'recovery' | 'logs' | 'release';

interface SubsystemAuditItem {
  id: string;
  name: string;
  status: 'live' | 'ready_local' | 'config_required';
  executionMode: string;
  verifiedDetail: string;
  targetTab: TabKey;
}

interface ReleaseChecklistItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

interface SystemAuditResponse {
  ok: boolean;
  auditedAtIso: string;
  uptimeSeconds: number;
  nodeVersion: string;
  subsystems: SubsystemAuditItem[];
  releaseChecklist: ReleaseChecklistItem[];
  auditChain: { valid: boolean; checkedCount: number };
}

interface OperationalAuditEventItem {
  id: string;
  timestampIso: string;
  actorEmail: string;
  category: string;
  action: string;
  severity: 'info' | 'warn' | 'critical';
  targetDevice?: string;
  outcome: 'success' | 'blocked' | 'failed';
  detail: string;
  entryDigestSha256: string;
}

export interface WorkshopOperationsModalProps {
  isOpen: boolean;
  initialTab?: WorkshopOpsTab;
  initialRecoveryError?: string;
  onClose: () => void;
  onSelectTab: (tab: TabKey) => void;
  onOpenCommercialLaunch?: () => void;
  onRunSafeCommand?: (cmd: string) => void;
}

const QUICK_FAILURE_SAMPLES: Array<{ label: string; sample: string }> = [
  { label: 'ADB unauthorized', sample: 'error: device unauthorized. Please check the confirmation dialog on your device.' },
  { label: 'Bootloader locked', sample: "FAILED (remote: 'Flashing is not allowed in Lock State')" },
  { label: 'A/B slot unbootable', sample: 'FAILED: slot unbootable / bootloop after flash' },
  { label: 'WebUSB Access Denied', sample: 'SecurityError: Access denied / unable to claim interface' },
  { label: 'Bridge :8765 offline', sample: 'TypeError: Failed to fetch http://127.0.0.1:8765 (ECONNREFUSED)' },
  { label: 'iOS Lockdown Trust', sample: 'usbmuxd Lockdown error: PasswordProtected / Trust This Computer required' },
  { label: 'Samsung Odin / EDL 9008', sample: 'Device stuck in Qualcomm QDLoader 9008 / Odin Download Mode' },
];

export const WorkshopOperationsModal: React.FC<WorkshopOperationsModalProps> = ({
  isOpen,
  initialTab = 'audit',
  initialRecoveryError = '',
  onClose,
  onSelectTab,
  onOpenCommercialLaunch,
  onRunSafeCommand,
}) => {
  const [activeTab, setActiveTab] = useState<WorkshopOpsTab>(initialTab);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [signingIn, setSigningIn] = useState(false);

  const [auditData, setAuditData] = useState<SystemAuditResponse | null>(null);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Safety & Recovery Triage
  const [inspectCmd, setInspectCmd] = useState('fastboot flash boot boot.img');
  const [errorInput, setErrorInput] = useState(initialRecoveryError);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Chained Operational Audit Log
  const [auditEvents, setAuditEvents] = useState<OperationalAuditEventItem[]>([]);
  const [auditChainState, setAuditChainState] = useState<{ valid: boolean; checkedCount: number } | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logCategoryFilter, setLogCategoryFilter] = useState<string>('all');
  const [logSearch, setLogSearch] = useState('');

  const isMountedRef = useRef(true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    isMountedRef.current = true;
    const unsub = onAuthStateChanged(auth, (u) => {
      if (isMountedRef.current) setFirebaseUser(u);
    });
    return () => {
      isMountedRef.current = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    if (initialRecoveryError) {
      setErrorInput(initialRecoveryError);
    }
  }, [isOpen, initialTab, initialRecoveryError]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const loadSystemAudit = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await fetch('/api/system/audit');
      const data = await res.json().catch(() => null);
      if (isMountedRef.current && res.ok && data?.ok) {
        setAuditData(data as SystemAuditResponse);
      }
    } finally {
      if (isMountedRef.current) setLoadingAudit(false);
    }
  }, []);

  const loadOperationalLogs = useCallback(async () => {
    if (!auth.currentUser) {
      setAuditEvents([]);
      setLogsError('Sign in with Google to view your authenticated operational audit ledger.');
      return;
    }
    setLoadingLogs(true);
    setLogsError(null);
    try {
      const merged = await fetchMergedOperationalAuditEvents();
      if (!isMountedRef.current) return;
      if (merged.error && merged.events.length === 0) {
        setLogsError(merged.error);
        return;
      }
      setAuditEvents(merged.events);
      if (merged.chain) setAuditChainState(merged.chain);
    } catch {
      if (isMountedRef.current) {
        setLogsError('Network error while loading operational audit trail.');
      }
    } finally {
      if (isMountedRef.current) setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadSystemAudit();
    if (firebaseUser) {
      void loadOperationalLogs();
    }
  }, [isOpen, firebaseUser?.uid, loadSystemAudit, loadOperationalLogs]);

  const riskPreview = useMemo(() => classifyHardwareCommand(inspectCmd), [inspectCmd]);
  const recoveryPlaybook: HardwareRecoveryPlaybook | null = useMemo(() => {
    if (!errorInput.trim()) return null;
    return diagnoseHardwareFailure(errorInput);
  }, [errorInput]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return auditEvents.filter((ev) => {
      if (logCategoryFilter !== 'all' && ev.category !== logCategoryFilter) return false;
      if (!q) return true;
      return `${ev.action} ${ev.detail} ${ev.actorEmail} ${ev.targetDevice || ''} ${ev.category}`
        .toLowerCase()
        .includes(q);
    });
  }, [auditEvents, logCategoryFilter, logSearch]);

  const copyCommand = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        if (isMountedRef.current) setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleGoogleSignIn = async () => {
    if (signingIn) return;
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
      await loadOperationalLogs();
    } catch {
      // user closed popup
    } finally {
      if (isMountedRef.current) setSigningIn(false);
    }
  };

  const handleLogRecoveryTriage = async (playbook: HardwareRecoveryPlaybook) => {
    if (!auth.currentUser) return;
    try {
      await recordDualOperationalAudit({
        category: 'recovery_triage',
        action: playbook.errorClass,
        severity: 'warn',
        outcome: 'success',
        detail: `${playbook.headline} — ${playbook.deviceStateAssessment}`,
      });
      void loadOperationalLogs();
    } catch {
      // best-effort audit record
    }
  };

  const handleExportAuditJson = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAtIso: new Date().toISOString(),
            chain: auditChainState,
            events: filteredLogs,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `powerstage-audit-trail-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!isOpen) return null;

  const liveOrReadyCount = auditData
    ? auditData.subsystems.filter((s) => s.status === 'live' || s.status === 'ready_local').length
    : 0;
  const releasePassedCount = auditData
    ? auditData.releaseChecklist.filter((c) => c.passed).length
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="workshop-ops-title"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl h-[94dvh] sm:h-auto sm:max-h-[92dvh] rounded-t-2xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2 pb-0.5 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2
                id="workshop-ops-title"
                className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate"
              >
                Workshop Audit, Hardware Safety &amp; Release Control
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
              {auditData
                ? `${liveOrReadyCount}/${auditData.subsystems.length} Systems Operational · Chain ${auditData.auditChain.valid ? 'Verified' : 'Warning'} · Release ${releasePassedCount}/${auditData.releaseChecklist.length}`
                : 'Inspecting live backend subsystems & release readiness…'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void loadSystemAudit();
                if (firebaseUser) void loadOperationalLogs();
              }}
              className="min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer"
              aria-label="Refresh audit data"
            >
              <RefreshCw className={`w-4 h-4 ${loadingAudit || loadingLogs ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Workshop Operations"
              className="min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 4 Segmented Tabs */}
        <div className="px-4 sm:px-5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {[
            { id: 'audit' as const, label: '01. Core 9-System Audit', icon: ShieldCheck },
            { id: 'recovery' as const, label: '02. Safety & Recovery', icon: LifeBuoy },
            { id: 'logs' as const, label: '03. Chained Audit Log', icon: FileText },
            { id: 'release' as const, label: '04. Release Readiness', icon: CheckCircle2 },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`min-h-[44px] sm:min-h-[36px] px-3 sm:flex-1 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* TAB 1: CORE 9-SYSTEM TRUTH AUDIT */}
          {activeTab === 'audit' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Real-Execution Audit Across All 9 Workshop Systems
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Separates features that execute real hardware/server operations today from cloud integrations waiting on enterprise secrets.
                  </p>
                </div>
                {auditData && (
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    Node {auditData.nodeVersion} · Uptime {auditData.uptimeSeconds}s
                  </div>
                )}
              </div>

              {loadingAudit && !auditData ? (
                <div className="space-y-2">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="h-14 rounded-lg bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {(auditData?.subsystems || []).map((sys) => {
                      const statusLabel =
                        sys.status === 'live'
                          ? 'Live'
                          : sys.status === 'ready_local'
                            ? 'Local Ready'
                            : 'Config Needed';
                      const statusColor =
                        sys.status === 'live'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : sys.status === 'ready_local'
                            ? 'text-blue-700 dark:text-blue-400'
                            : 'text-amber-700 dark:text-amber-400';

                      return (
                        <div
                          key={sys.id}
                          className="p-3.5 sm:px-4 bg-white dark:bg-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-bold text-slate-900 dark:text-slate-100">
                                {sys.name}
                              </span>
                              <span className="text-slate-400" aria-hidden="true">·</span>
                              <span className={`font-mono font-semibold ${statusColor}`}>
                                {statusLabel}
                              </span>
                              <span className="text-slate-400" aria-hidden="true">·</span>
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {sys.executionMode}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              {sys.verifiedDetail}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectTab(sys.targetTab);
                              onClose();
                            }}
                            className="min-h-[44px] sm:min-h-[32px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <span>Open</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: HARDWARE SAFETY GATE & FAILURE RECOVERY TRIAGE */}
          {activeTab === 'recovery' && (
            <div className="space-y-5">
              {/* Destructive Command Pre-Flight Inspector */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-3">
                <div className="space-y-0.5">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Firmware &amp; Destructive Command Safety Inspector
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    The same safety engine guards Quick Shell automatically—destructive flash, erase, wipe, and bootloader transitions require explicit confirmation before execution.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={inspectCmd}
                    onChange={(e) => setInspectCmd(e.target.value)}
                    placeholder="Test any command (e.g. fastboot flash boot boot.img or adb getprop)"
                    className="flex-1 min-h-[44px] sm:min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                  <div className="flex items-center gap-1.5">
                    {['adb devices -l', 'pm install app.apk', 'fastboot flash boot boot.img'].map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => setInspectCmd(sample)}
                        className="min-h-[40px] sm:min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                      >
                        {sample.split(' ')[0]} {sample.split(' ')[1]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {riskPreview.riskLevel === 'destructive' ? (
                      <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    ) : riskPreview.riskLevel === 'elevated' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    )}
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {riskPreview.title}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span
                      className={`font-mono font-semibold ${
                        riskPreview.riskLevel === 'destructive'
                          ? 'text-rose-700 dark:text-rose-400'
                          : riskPreview.riskLevel === 'elevated'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {riskPreview.riskLevel === 'destructive'
                        ? 'Destructive · Confirmation Required'
                        : riskPreview.riskLevel === 'elevated'
                          ? 'Elevated · State-Changing'
                          : 'Safe · Read-Only'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {riskPreview.impactSummary}
                  </p>
                  {riskPreview.preflightChecks.length > 0 && (
                    <ul className="list-disc list-inside space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      {riskPreview.preflightChecks.map((chk, idx) => (
                        <li key={idx}>{chk}</li>
                      ))}
                    </ul>
                  )}
                  {riskPreview.rollbackCommand && (
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      Safe inspection / rollback command:{' '}
                      <code className="font-mono text-slate-900 dark:text-slate-100">
                        {riskPreview.rollbackCommand}
                      </code>
                    </div>
                  )}
                </div>
              </section>

              {/* Device Failure Recovery Playbook Triage */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-3">
                <div className="space-y-0.5">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Failed Operation Recovery Triage
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Paste any ADB, Fastboot, WebUSB, Apple Lockdown, Odin, or EDL error to get immediate device-state assessment and safe recovery commands.
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {QUICK_FAILURE_SAMPLES.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => setErrorInput(item.sample)}
                      className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={2}
                  value={errorInput}
                  onChange={(e) => setErrorInput(e.target.value)}
                  placeholder="Paste terminal error output (e.g. FAILED (remote: 'not allowed in locked state') or error: device unauthorized)…"
                  className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />

                {recoveryPlaybook ? (
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-mono text-blue-700 dark:text-blue-400 font-semibold">
                          {recoveryPlaybook.errorClass}
                        </div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {recoveryPlaybook.headline}
                        </h4>
                      </div>
                      {firebaseUser && (
                        <button
                          type="button"
                          onClick={() => void handleLogRecoveryTriage(recoveryPlaybook)}
                          className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                        >
                          Log Triage to Audit Trail
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          Likely Cause
                        </div>
                        <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                          {recoveryPlaybook.likelyCause}
                        </p>
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          Device State Assessment
                        </div>
                        <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                          {recoveryPlaybook.deviceStateAssessment}
                        </p>
                      </div>
                    </div>

                    <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                      {recoveryPlaybook.recoverySteps.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>

                    {recoveryPlaybook.safeRecoveryCommands.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
                        {recoveryPlaybook.safeRecoveryCommands.map((cmdObj, idx) => {
                          const cid = `rec-${idx}`;
                          return (
                            <div
                              key={cid}
                              className="flex items-center gap-1.5 p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                            >
                              <code className="font-mono text-[11px] text-slate-800 dark:text-slate-200 px-1.5">
                                {cmdObj.command}
                              </code>
                              <button
                                type="button"
                                onClick={() => void copyCommand(cid, cmdObj.command)}
                                className="min-h-[32px] px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                {copiedId === cid ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                <span>{copiedId === cid ? 'Copied' : 'Copy'}</span>
                              </button>
                              {onRunSafeCommand && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onRunSafeCommand(cmdObj.command);
                                    onClose();
                                  }}
                                  className="min-h-[32px] px-2.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Terminal className="w-3 h-3" />
                                  <span>Run</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Tap a common failure sample above or paste raw console error output to generate a recovery plan.
                  </p>
                )}
              </section>
            </div>
          )}

          {/* TAB 3: CHAINED OPERATIONAL AUDIT LOG */}
          {activeTab === 'logs' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Tamper-Evident SHA-256 Hash-Chained Audit Ledger
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                    {auditChainState
                      ? `${auditChainState.checkedCount} total records · Chain integrity: ${auditChainState.valid ? 'VERIFIED' : 'MISMATCH'}`
                      : 'Records signed certificates, QA sign-offs, destructive command approvals, webhooks, and Apple MDM actions.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!firebaseUser ? (
                    <button
                      type="button"
                      onClick={() => void handleGoogleSignIn()}
                      disabled={signingIn}
                      className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      {signingIn ? 'Signing in…' : 'Sign In with Google'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleExportAuditJson}
                      disabled={filteredLogs.length === 0}
                      className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 disabled:opacity-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export JSON</span>
                    </button>
                  )}
                </div>
              </div>

              {firebaseUser && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="Filter by actor, device, action, or detail…"
                      className="w-full min-h-[40px] pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex items-center gap-1 overflow-x-auto">
                    {['all', 'firmware_safety', 'certificate', 'qa_signoff', 'apple_mdm', 'recovery_triage', 'webhook'].map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setLogCategoryFilter(cat)}
                        className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                          logCategoryFilter === cat
                            ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                            : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {cat === 'all' ? 'All' : cat.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {logsError ? (
                <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-600 dark:text-slate-400">
                  {logsError}
                </div>
              ) : filteredLogs.length === 0 ? (
                <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
                  No audit events recorded yet. Sign a PDF certificate, complete a Bench QA sign-off, or confirm a hardware operation to populate the chain.
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-3">Time (UTC)</th>
                        <th className="py-2.5 px-3">Action &amp; Detail</th>
                        <th className="py-2.5 px-3">Actor / Device</th>
                        <th className="py-2.5 px-3">Outcome</th>
                        <th className="py-2.5 px-3 text-right">Digest</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {filteredLogs.map((ev) => (
                        <tr key={ev.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                            {ev.timestampIso.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td className="py-2.5 px-3 max-w-md">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {ev.action}{' '}
                              <span className="font-mono text-[10px] font-normal text-slate-500">
                                ({ev.category})
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400 break-words">
                              {ev.detail}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-600 dark:text-slate-400">
                            <div className="truncate max-w-[160px]">{ev.actorEmail}</div>
                            {ev.targetDevice && (
                              <div className="font-mono text-[10px] text-slate-500 truncate max-w-[160px]">
                                {ev.targetDevice}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] font-semibold whitespace-nowrap">
                            <span
                              className={
                                ev.outcome === 'success'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : ev.outcome === 'blocked'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-rose-700 dark:text-rose-400'
                              }
                            >
                              {ev.outcome.toUpperCase()}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[10px] text-slate-500 text-right whitespace-nowrap tabular-nums">
                            {ev.entryDigestSha256.slice(0, 12)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: STAGE 6 RELEASE READINESS & 4-OS COMPATIBILITY */}
          {activeTab === 'release' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Stage 6 Production Release Verification
                  </h3>
                  {onOpenCommercialLaunch && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenCommercialLaunch();
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Open Installers &amp; Billing Setup
                    </button>
                  )}
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(auditData?.releaseChecklist || []).map((item) => (
                    <div
                      key={item.id}
                      className="p-3.5 sm:px-4 bg-white dark:bg-slate-950 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                          {item.label}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{item.detail}</p>
                      </div>
                      <span
                        className={`font-mono text-xs font-semibold whitespace-nowrap shrink-0 ${
                          item.passed
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {item.passed ? 'PASS' : 'ACTION NEEDED'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* 4-OS Browser & Companion Compatibility Matrix */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-3">
                <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Cross-Platform Bench Compatibility Matrix
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {[
                    {
                      os: 'Android-to-Android (USB OTG + Termux)',
                      mode: 'Self-Contained Offline .sh Bundle · Port 8765',
                      detail: 'Supports Chrome / Samsung Internet + Termux F-Droid with wake-lock, USB OTG, and Wireless ADB.',
                    },
                    {
                      os: 'Windows 10 / 11 Workstation',
                      mode: 'Double-Click Offline .bat Bundle · winget Node/ADB',
                      detail: 'Unpacks embedded bridge offline with SHA-256 verification; supports Chrome/Edge WebUSB + Host Bridge.',
                    },
                    {
                      os: 'macOS (Apple Silicon & Intel)',
                      mode: 'Offline .command Bundle · Homebrew Node/ADB/usbmuxd',
                      detail: 'Native USB ADB, Fastboot, and Apple iOS Lockdown support via local Host Bridge on port 8765.',
                    },
                    {
                      os: 'Linux Bench Workstation',
                      mode: 'Offline .sh Daemon Bundle · Zero Root Runtime',
                      detail: 'Direct ADB, Fastboot, and serial UART workflows with standard udev rules and offline SHA-256 unpack.',
                    },
                  ].map((row) => (
                    <div
                      key={row.os}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1"
                    >
                      <div className="font-bold text-slate-900 dark:text-slate-100">{row.os}</div>
                      <div className="font-mono text-[11px] text-blue-700 dark:text-blue-400">
                        {row.mode}
                      </div>
                      <p className="text-slate-600 dark:text-slate-400">{row.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
