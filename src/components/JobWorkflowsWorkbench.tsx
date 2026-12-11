/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import type { TabKey } from './TopNav';
import {
  JOB_WORKFLOW_STEP_CATALOG,
  executeJobWorkflow,
  loadJobWorkflowRuns,
  loadJobWorkflows,
  resetJobWorkflowsToDefaults,
  saveJobWorkflows,
  type JobStepActionType,
  type JobWorkflowCategory,
  type JobWorkflowDefinition,
  type JobWorkflowRunReport,
  type JobWorkflowStep,
} from '../utils/jobWorkflowEngine';

export interface JobWorkflowsWorkbenchProps {
  selectedProfile?: OEMProfile;
  packageName?: string;
  onOpenTab?: (tab: TabKey) => void;
  onWorkflowsChanged?: (workflows: JobWorkflowDefinition[]) => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

const TARGET_TAB_CHOICES: Array<{ id: TabKey; label: string }> = [
  { id: 'staging', label: 'Staging Hub (OOBE Exit)' },
  { id: 'custom-launcher', label: 'Custom Startup Launcher' },
  { id: 'file-transfer', label: 'File Transfer & Storage' },
  { id: 'qc', label: '30-Point QC Suite' },
  { id: 'mirror', label: 'Screen Mirror' },
  { id: 'nist', label: 'NIST 800-88 Wipe' },
  { id: 'certs', label: 'Resale Certificates' },
  { id: 'lock-analyzer', label: 'Lock & Security Analyzer' },
  { id: 'mdm-studio', label: 'MDM Policy & Workflow Studio' },
];

export const JobWorkflowsWorkbench: React.FC<JobWorkflowsWorkbenchProps> = ({
  selectedProfile,
  packageName,
  onOpenTab,
  onWorkflowsChanged,
  onLogTelemetry,
}) => {
  const [workflows, setWorkflows] = useState<JobWorkflowDefinition[]>(() =>
    loadJobWorkflows()
  );
  const [selectedId, setSelectedId] = useState<string>(
    () => loadJobWorkflows()[0]?.id || ''
  );
  const [runs, setRuns] = useState<JobWorkflowRunReport[]>(() =>
    loadJobWorkflowRuns()
  );
  const [runningId, setRunningId] = useState<string | null>(null);
  const [liveStepLabel, setLiveStepLabel] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<JobWorkflowRunReport | null>(
    null
  );

  const selectedWorkflow =
    workflows.find((w) => w.id === selectedId) || workflows[0] || null;

  const commitWorkflows = (next: JobWorkflowDefinition[]) => {
    const saved = saveJobWorkflows(next);
    setWorkflows(saved);
    onWorkflowsChanged?.(saved);
  };

  const updateSelected = (
    updater: (wf: JobWorkflowDefinition) => JobWorkflowDefinition
  ) => {
    if (!selectedWorkflow) return;
    const next = workflows.map((w) =>
      w.id === selectedWorkflow.id
        ? { ...updater(w), updatedAtIso: new Date().toISOString() }
        : w
    );
    commitWorkflows(next);
  };

  const handleCreateWorkflow = () => {
    const id = `wf_custom_${Date.now().toString(36)}`;
    const fresh: JobWorkflowDefinition = {
      id,
      name: 'New Shop Job Workflow',
      subtitle: 'Custom multi-step 1-click technician workflow.',
      category: 'staging',
      estimatedTimeLabel: '~20s',
      pinnedToHome: true,
      isBuiltin: false,
      updatedAtIso: new Date().toISOString(),
      steps: [
        {
          id: `st_${Date.now().toString(36)}`,
          label: 'Probe device identity',
          actionType: 'probe_identity',
        },
        {
          id: `st_${Date.now().toString(36)}_2`,
          label: 'Inject startup custom launcher',
          actionType: 'inject_custom_launcher',
        },
      ],
    };
    commitWorkflows([fresh, ...workflows]);
    setSelectedId(id);
    setActiveReport(null);
  };

  const handleDeleteWorkflow = (id: string) => {
    const next = workflows.filter((w) => w.id !== id);
    commitWorkflows(next);
    if (selectedId === id) {
      setSelectedId(next[0]?.id || '');
    }
  };

  const handleResetDefaults = () => {
    const defaults = resetJobWorkflowsToDefaults();
    setWorkflows(defaults);
    setSelectedId(defaults[0]?.id || '');
    onWorkflowsChanged?.(defaults);
  };

  const handleAddStep = (actionType: JobStepActionType) => {
    const catalogItem = JOB_WORKFLOW_STEP_CATALOG.find(
      (c) => c.actionType === actionType
    );
    const newStep: JobWorkflowStep = {
      id: `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      label: catalogItem?.label || actionType,
      actionType,
      targetTab: actionType === 'open_tab' ? 'file-transfer' : undefined,
      command:
        actionType === 'custom_shell'
          ? 'getprop ro.product.model'
          : undefined,
      continueOnError: false,
    };
    updateSelected((wf) => ({
      ...wf,
      steps: [...wf.steps, newStep],
    }));
  };

  const handleMoveStep = (index: number, delta: -1 | 1) => {
    updateSelected((wf) => {
      const target = index + delta;
      if (target < 0 || target >= wf.steps.length) return wf;
      const copy = [...wf.steps];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return { ...wf, steps: copy };
    });
  };

  const handleRunWorkflow = async (wf: JobWorkflowDefinition) => {
    if (runningId) return;
    setRunningId(wf.id);
    setActiveReport(null);
    setLiveStepLabel(`Starting ${wf.name}...`);
    onLogTelemetry?.('action', `Running 1-click workflow "${wf.name}"...`);

    try {
      const report = await executeJobWorkflow({
        workflow: wf,
        oemProfile: selectedProfile,
        packageName,
        onOpenTab,
        onStepProgress: (idx, total, step) => {
          setLiveStepLabel(`Step ${idx + 1}/${total}: ${step.label}`);
        },
      });
      setActiveReport(report);
      setRuns(loadJobWorkflowRuns());
      onLogTelemetry?.(report.ok ? 'success' : 'warn', report.summary);
    } finally {
      setRunningId(null);
      setLiveStepLabel(null);
    }
  };

  return (
    <div className="space-y-5 text-slate-900 dark:text-slate-100">
      {/* Workbench Header */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Local Job Automation · Zero Sign-In
          </div>
          <h3 className="font-[family-name:var(--font-display)] text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            1-Click Job Workflows
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
            Chain repeatable customer setups, trade-in intakes, cleanups, and file backups into instant 1-click jobs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Defaults</span>
          </button>
          <button
            type="button"
            onClick={handleCreateWorkflow}
            className="h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Job Workflow</span>
          </button>
        </div>
      </section>

      {/* Two-Column Selector + Step Builder */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Saved Job List */}
        <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-between">
            <span>Saved Jobs</span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {workflows.length}
            </span>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {workflows.map((wf) => {
              const active = selectedWorkflow?.id === wf.id;
              const isRunning = runningId === wf.id;
              return (
                <div
                  key={wf.id}
                  onClick={() => {
                    setSelectedId(wf.id);
                    setActiveReport(null);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(wf.id);
                    }
                  }}
                  className={`p-4 flex items-start justify-between gap-3 cursor-pointer transition-colors ${
                    active
                      ? 'bg-blue-50/70 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="capitalize">{wf.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {wf.steps.length} steps
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {wf.estimatedTimeLabel}
                      </span>
                      {wf.pinnedToHome && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-600 dark:text-blue-400 font-medium">
                            On Home
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {wf.name}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      {wf.subtitle}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleRunWorkflow(wf);
                    }}
                    disabled={Boolean(runningId)}
                    className="h-8 px-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 hover:opacity-90 disabled:opacity-50 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>{isRunning ? 'Running…' : 'Run'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right: Step Editor + Live Results */}
        <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 sm:p-6 space-y-5">
          {!selectedWorkflow ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Select or create a workflow to edit its steps.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 flex-1 min-w-[200px]">
                  <input
                    type="text"
                    value={selectedWorkflow.name}
                    onChange={(e) =>
                      updateSelected((wf) => ({ ...wf, name: e.target.value }))
                    }
                    className="w-full text-base sm:text-lg font-semibold bg-transparent border-b border-transparent focus:border-blue-500 focus:outline-none text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={selectedWorkflow.subtitle}
                    onChange={(e) =>
                      updateSelected((wf) => ({ ...wf, subtitle: e.target.value }))
                    }
                    className="w-full text-xs bg-transparent border-b border-transparent focus:border-blue-500 focus:outline-none text-slate-500 dark:text-slate-400"
                  />
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      updateSelected((wf) => ({
                        ...wf,
                        pinnedToHome: !wf.pinnedToHome,
                      }))
                    }
                    className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                      selectedWorkflow.pinnedToHome
                        ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                    <span>
                      {selectedWorkflow.pinnedToHome
                        ? 'Pinned on Menu'
                        : 'Pin to Menu'}
                    </span>
                  </button>

                  {!selectedWorkflow.isBuiltin && (
                    <button
                      type="button"
                      onClick={() => handleDeleteWorkflow(selectedWorkflow.id)}
                      aria-label="Delete workflow"
                      className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-500 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleRunWorkflow(selectedWorkflow)}
                    disabled={Boolean(runningId) || selectedWorkflow.steps.length === 0}
                    className="h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>
                      {runningId === selectedWorkflow.id
                        ? 'Running Job…'
                        : 'Run 1-Click Job'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="block space-y-1">
                  <span className="text-slate-500 dark:text-slate-400">
                    Job Category
                  </span>
                  <select
                    value={selectedWorkflow.category}
                    onChange={(e) =>
                      updateSelected((wf) => ({
                        ...wf,
                        category: e.target.value as JobWorkflowCategory,
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  >
                    <option value="staging">Staging &amp; Setup</option>
                    <option value="intake">Trade-In &amp; Intake</option>
                    <option value="repair">Repair &amp; Backup</option>
                    <option value="resale">Resale &amp; Cleanse</option>
                    <option value="fleet">Enterprise Fleet</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-500 dark:text-slate-400">
                    Add Workflow Step
                  </span>
                  <select
                    value=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      handleAddStep(e.target.value as JobStepActionType);
                    }}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  >
                    <option value="">+ Select step action to append...</option>
                    {JOB_WORKFLOW_STEP_CATALOG.map((item) => (
                      <option key={item.actionType} value={item.actionType}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Ordered Step List */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
                {selectedWorkflow.steps.map((step, index) => (
                  <div key={step.id} className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-400">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <input
                          type="text"
                          value={step.label}
                          onChange={(e) =>
                            updateSelected((wf) => ({
                              ...wf,
                              steps: wf.steps.map((s) =>
                                s.id === step.id
                                  ? { ...s, label: e.target.value }
                                  : s
                              ),
                            }))
                          }
                          className="flex-1 min-w-0 font-medium bg-transparent focus:outline-none text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleMoveStep(index, -1)}
                          disabled={index === 0}
                          aria-label="Move step up"
                          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveStep(index, 1)}
                          disabled={index === selectedWorkflow.steps.length - 1}
                          aria-label="Move step down"
                          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelected((wf) => ({
                              ...wf,
                              steps: wf.steps.filter((s) => s.id !== step.id),
                            }))
                          }
                          aria-label="Remove step"
                          className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="pl-6 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{step.actionType}</span>
                      {step.actionType === 'open_tab' && (
                        <select
                          value={step.targetTab || 'file-transfer'}
                          onChange={(e) =>
                            updateSelected((wf) => ({
                              ...wf,
                              steps: wf.steps.map((s) =>
                                s.id === step.id
                                  ? {
                                      ...s,
                                      targetTab: e.target.value as TabKey,
                                    }
                                  : s
                              ),
                            }))
                          }
                          className="h-7 px-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                        >
                          {TARGET_TAB_CHOICES.map((tab) => (
                            <option key={tab.id} value={tab.id}>
                              {tab.label}
                            </option>
                          ))}
                        </select>
                      )}
                      {step.actionType === 'custom_shell' && (
                        <input
                          type="text"
                          value={step.command || ''}
                          onChange={(e) =>
                            updateSelected((wf) => ({
                              ...wf,
                              steps: wf.steps.map((s) =>
                                s.id === step.id
                                  ? { ...s, command: e.target.value }
                                  : s
                              ),
                            }))
                          }
                          placeholder="adb shell command"
                          className="flex-1 min-w-[180px] h-7 px-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 font-mono text-slate-800 dark:text-slate-200"
                        />
                      )}
                      <label className="ml-auto inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={Boolean(step.continueOnError)}
                          onChange={(e) =>
                            updateSelected((wf) => ({
                              ...wf,
                              steps: wf.steps.map((s) =>
                                s.id === step.id
                                  ? {
                                      ...s,
                                      continueOnError: e.target.checked,
                                    }
                                  : s
                              ),
                            }))
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Continue on warning</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              {liveStepLabel && (
                <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 px-4 py-2.5 text-xs font-medium text-blue-900 dark:text-blue-200">
                  {liveStepLabel}
                </div>
              )}

              {activeReport && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
                  <div
                    className={`px-4 py-2.5 text-xs font-semibold flex items-center justify-between ${
                      activeReport.ok
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                        : 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    <span>{activeReport.summary}</span>
                    <span className="font-mono tabular-nums">
                      {activeReport.durationMs}ms
                    </span>
                  </div>
                  {activeReport.stepResults.map((res) => (
                    <div
                      key={res.stepId}
                      className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        {res.status === 'passed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {res.label}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 break-words">
                            {res.detail}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                        {res.durationMs}ms
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* Recent Local Runs */}
      {runs.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>Recent Job Runs</span>
            </span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {runs.length} recorded locally
            </span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-48 overflow-y-auto">
            {runs.slice(0, 6).map((run) => (
              <div
                key={run.runId}
                className="px-5 py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {run.workflowName}
                  </span>
                  <span className="text-slate-400 mx-1.5" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {run.passedSteps}/{run.totalSteps} steps passed
                  </span>
                </div>
                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                  {run.durationMs}ms
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
