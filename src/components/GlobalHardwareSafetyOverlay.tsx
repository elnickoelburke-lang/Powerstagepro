/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Global Destructive Command Safety Gate & Failure Recovery Overlay
 *
 * Mounted once at the application root. Intercepts every destructive hardware
 * command dispatched from ANY surface (Quick Shell, Command Console, Batch Job
 * Workflows, Fastboot Flashers, ADB Terminal, Station Menu) and surfaces an
 * automatic failure-recovery bar whenever a hardware operation fails.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  LifeBuoy,
  Play,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import {
  registerDestructiveGateHandler,
  registerSafetyAuditRecorder,
  subscribeHardwareFailure,
  type DestructiveGateRequest,
  type HardwareFailureEvent,
} from '../utils/globalHardwareSafetyBus';
import { recordDualOperationalAudit } from '../utils/operationalAuditSync';
import { unifiedConsoleBridge } from '../utils/unifiedConsoleBridge';

interface PendingGateItem {
  request: DestructiveGateRequest;
  resolve: (approved: boolean) => void;
}

export const GlobalHardwareSafetyOverlay: React.FC = () => {
  const [gateQueue, setGateQueue] = useState<PendingGateItem[]>([]);
  const [activeFailure, setActiveFailure] = useState<HardwareFailureEvent | null>(null);
  const [recoveryOutput, setRecoveryOutput] = useState<string | null>(null);
  const [runningRecoveryCmd, setRunningRecoveryCmd] = useState<string | null>(null);
  const queueRef = useRef<PendingGateItem[]>([]);
  queueRef.current = gateQueue;

  useEffect(() => {
    const unregisterGate = registerDestructiveGateHandler((request) => {
      return new Promise<boolean>((resolve) => {
        setGateQueue((prev) => [...prev, { request, resolve }]);
      });
    });

    const unregisterAudit = registerSafetyAuditRecorder((entry) => {
      void recordDualOperationalAudit({
        category: 'firmware_safety',
        action: entry.action,
        severity: 'critical',
        targetDevice: entry.targetDevice,
        outcome: entry.outcome,
        detail: entry.detail,
      });
    });

    const unsubFailure = subscribeHardwareFailure((event) => {
      // Only show actionable failure recovery strip when a known hardware/transport
      // failure occurs or an explicit non-empty command failed.
      if (!event.rawError) return;
      setActiveFailure(event);
      setRecoveryOutput(null);
    });

    return () => {
      unregisterGate();
      unregisterAudit();
      unsubFailure();
      for (const item of queueRef.current) {
        item.resolve(false);
      }
    };
  }, []);

  const currentGate = gateQueue[0] || null;

  const resolveCurrentGate = (approved: boolean) => {
    if (!currentGate) return;
    const item = currentGate;
    setGateQueue((prev) => prev.slice(1));
    item.resolve(approved);
  };

  useEffect(() => {
    if (!currentGate) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        resolveCurrentGate(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentGate]);

  const handleRunSafeRecovery = async (command: string, plane: 'adb' | 'fastboot' | 'host') => {
    setRunningRecoveryCmd(command);
    setRecoveryOutput(null);
    try {
      const res = await unifiedConsoleBridge.executeCommand(command, {
        preferredPlane: plane === 'host' ? 'host' : plane,
        safetyConfirmed: true,
        sourceLabel: 'GlobalRecoveryBar',
      });
      setRecoveryOutput(res.output || (res.ok ? 'OK' : 'Recovery command returned no output.'));
    } catch (err: any) {
      setRecoveryOutput(err?.message || 'Recovery command failed.');
    } finally {
      setRunningRecoveryCmd(null);
    }
  };

  return (
    <>
      {/* GLOBAL DESTRUCTIVE COMMAND CONFIRMATION MODAL */}
      {currentGate && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-3 sm:p-5">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="global-safety-gate-title"
            className="w-full max-w-xl rounded-2xl border-2 border-rose-500/80 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="flex items-start justify-between gap-3 px-5 py-4 bg-rose-600 text-white">
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-6 h-6 shrink-0 mt-0.5" />
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-rose-100">
                    Global Hardware Safety Gate · {currentGate.request.assessment.category}
                  </div>
                  <h2 id="global-safety-gate-title" className="text-base font-bold leading-snug">
                    {currentGate.request.assessment.title}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => resolveCurrentGate(false)}
                aria-label="Abort destructive command"
                className="p-1.5 rounded-lg text-rose-100 hover:bg-rose-700 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div>
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  <span>COMMAND PENDING EXECUTION</span>
                  <span className="font-mono uppercase">{currentGate.request.source} · {currentGate.request.plane}</span>
                </div>
                <pre className="p-3 rounded-xl bg-slate-950 text-rose-300 font-mono text-xs overflow-x-auto border border-rose-900/60">
                  {currentGate.request.command}
                </pre>
              </div>

              <div className="rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-950 dark:text-amber-100 leading-relaxed">
                <div className="font-bold flex items-center gap-1.5 mb-1">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Impact Assessment</span>
                </div>
                {currentGate.request.assessment.impactSummary}
              </div>

              {currentGate.request.assessment.preflightChecks.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Required Technician Pre-Flight Checks
                  </div>
                  <ul className="space-y-1.5">
                    {currentGate.request.assessment.preflightChecks.map((check, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700/60"
                      >
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>{check}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {currentGate.request.assessment.rollbackCommand && (
                <div className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2 bg-slate-100 dark:bg-slate-800/70 px-3 py-2 rounded-lg">
                  <Terminal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>Recovery / verification command:</span>
                  <code className="font-mono font-semibold text-slate-900 dark:text-white">
                    {currentGate.request.assessment.rollbackCommand}
                  </code>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => resolveCurrentGate(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold transition-colors"
                >
                  Cancel (Safe Abort)
                </button>
                <button
                  type="button"
                  onClick={() => resolveCurrentGate(true)}
                  className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm transition-colors"
                >
                  Confirm, Log Audit &amp; Execute
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* AUTOMATIC GLOBAL HARDWARE FAILURE RECOVERY BAR */}
      {activeFailure && !currentGate && (
        <div className="fixed bottom-3 right-3 left-3 sm:left-auto sm:w-[460px] z-[125] rounded-2xl border border-amber-400/80 dark:border-amber-600/80 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-amber-500/15 dark:bg-amber-950/60 border-b border-amber-300/60 dark:border-amber-800/70">
            <div className="flex items-center gap-2 min-w-0">
              <LifeBuoy className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {activeFailure.playbook.headline}
                </div>
                <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 truncate">
                  {activeFailure.source} · {activeFailure.playbook.errorClass}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveFailure(null)}
              aria-label="Dismiss failure recovery guidance"
              className="p-1 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3.5 space-y-2.5 text-xs max-h-72 overflow-y-auto">
            <div className="text-slate-700 dark:text-slate-200 leading-snug">
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">Device State: </span>
              {activeFailure.playbook.deviceStateAssessment}
            </div>

            <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
              {activeFailure.playbook.recoverySteps.slice(0, 3).map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>

            {activeFailure.playbook.safeRecoveryCommands.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {activeFailure.playbook.safeRecoveryCommands.map((rc) => (
                  <button
                    key={rc.command}
                    type="button"
                    disabled={runningRecoveryCmd !== null}
                    onClick={() => void handleRunSafeRecovery(rc.command, rc.plane)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-[11px] font-semibold transition-colors disabled:opacity-50"
                  >
                    <Play className="w-3 h-3 text-emerald-400" />
                    <span>{runningRecoveryCmd === rc.command ? 'Running…' : rc.label}</span>
                  </button>
                ))}
              </div>
            )}

            {recoveryOutput && (
              <pre className="p-2 rounded-lg bg-slate-950 text-emerald-300 font-mono text-[10px] overflow-x-auto max-h-24">
                {recoveryOutput}
              </pre>
            )}
          </div>
        </div>
      )}
    </>
  );
};
