/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 1-Click Job Workflows Engine
 *
 * Chains everyday technician operations (device probe, startup custom launcher
 * injection, OOBE setup exit, fleet defaults, hardware triage, lock audit,
 * and station handoffs) into 1-click sequential jobs persisted locally.
 */

import type { OEMProfile } from '../types';
import type { TabKey } from '../components/TopNav';
import { unifiedTransportMesh } from './unifiedTransportMesh';
import {
  executeCustomLauncherInjection,
  loadLauncherInjectionConfig,
  type AdbExecutorFn,
} from './customLauncherInjector';
import { executePairEnableAdbElevatePipeline } from './pairAdbElevatePipeline';
import { auditDeviceElevatedPermissions } from './osPermissionProvisioner';

export type JobWorkflowCategory =
  | 'intake'
  | 'staging'
  | 'repair'
  | 'resale'
  | 'fleet';

export type JobStepActionType =
  | 'probe_identity'
  | 'inject_custom_launcher'
  | 'oobe_exit'
  | 'fleet_standards'
  | 'battery_health'
  | 'lock_audit'
  | 'pair_adb_elevate'
  | 'audit_elevated'
  | 'nist_sanitize_prep'
  | 'custom_shell'
  | 'open_tab';

export interface JobWorkflowStep {
  id: string;
  label: string;
  actionType: JobStepActionType;
  command?: string;
  targetTab?: TabKey;
  continueOnError?: boolean;
}

export interface JobWorkflowDefinition {
  id: string;
  name: string;
  subtitle: string;
  category: JobWorkflowCategory;
  estimatedTimeLabel: string;
  pinnedToHome: boolean;
  isBuiltin?: boolean;
  steps: JobWorkflowStep[];
  updatedAtIso: string;
}

export interface JobStepExecutionResult {
  stepId: string;
  label: string;
  actionType: JobStepActionType;
  status: 'passed' | 'degraded' | 'failed' | 'skipped';
  detail: string;
  durationMs: number;
}

export interface JobWorkflowRunReport {
  runId: string;
  workflowId: string;
  workflowName: string;
  ok: boolean;
  passedSteps: number;
  totalSteps: number;
  durationMs: number;
  startedAtIso: string;
  stepResults: JobStepExecutionResult[];
  summary: string;
}

export const JOB_WORKFLOW_STEP_CATALOG: Array<{
  actionType: JobStepActionType;
  label: string;
  description: string;
}> = [
  {
    actionType: 'probe_identity',
    label: 'Probe Device Identity',
    description: 'Reads manufacturer, model, Android OS version, and serial number.',
  },
  {
    actionType: 'inject_custom_launcher',
    label: 'Inject Custom Startup Launcher',
    description: 'Terminates active Setup Wizards, binds custom HOME role, and opens home.',
  },
  {
    actionType: 'oobe_exit',
    label: 'Exit OOBE & Commit Setup Flags',
    description: 'Commits device_provisioned=1, user_setup_complete=1, and OEM setup flags.',
  },
  {
    actionType: 'fleet_standards',
    label: 'Apply Shop Standards (0.5x & Awake)',
    description: 'Sets snappy 0.5x animations and stay_on_while_plugged_in=3 over USB.',
  },
  {
    actionType: 'battery_health',
    label: 'Battery & Storage Checkup',
    description: 'Captures battery charge/temperature and /data storage availability.',
  },
  {
    actionType: 'lock_audit',
    label: 'Read-Only Lock & Owner Audit',
    description: 'Checks FRP partition status, bootloader lock, and Device Owner enrollment.',
  },
  {
    actionType: 'pair_adb_elevate',
    label: 'Pair -> ADB -> Elevate Admin',
    description: 'Runs full privilege escalation stack across the active bridge.',
  },
  {
    actionType: 'audit_elevated',
    label: 'Verify Elevated VIP Grants',
    description: 'Audits Device Owner status and granted runtime permissions.',
  },
  {
    actionType: 'nist_sanitize_prep',
    label: 'Pre-Wipe Crypto & Reset Readiness',
    description: 'Verifies hardware encryption state and active Device Owner before wipe.',
  },
  {
    actionType: 'open_tab',
    label: 'Open Target Workbench Window',
    description: 'Launches File Transfer, QC Suite, or Resale Certs at the end of the job.',
  },
  {
    actionType: 'custom_shell',
    label: 'Custom ADB Shell Command',
    description: 'Runs any operator-supplied ADB shell directive cleanly.',
  },
];

export const BUILTIN_JOB_WORKFLOWS: JobWorkflowDefinition[] = [
  {
    id: 'wf_ready_to_use',
    name: 'Ready-to-Use Customer Setup',
    subtitle: 'Identify phone, kill Setup Wizards via custom home launcher, and apply snappy shop settings.',
    category: 'staging',
    estimatedTimeLabel: '~20s',
    pinnedToHome: true,
    isBuiltin: true,
    updatedAtIso: '2026-12-09T00:00:00.000Z',
    steps: [
      { id: 's1', label: 'Probe device identity', actionType: 'probe_identity' },
      {
        id: 's2',
        label: 'Inject custom startup launcher & skip wizards',
        actionType: 'inject_custom_launcher',
      },
      { id: 's3', label: 'Apply 0.5x animations & USB stay-awake', actionType: 'fleet_standards' },
    ],
  },
  {
    id: 'wf_refurb_intake',
    name: 'Trade-In Intake & Health Triage',
    subtitle: 'Checks identity, battery & storage health, lock/FRP posture, then opens QC grading.',
    category: 'intake',
    estimatedTimeLabel: '~15s',
    pinnedToHome: true,
    isBuiltin: true,
    updatedAtIso: '2026-12-09T00:00:00.000Z',
    steps: [
      { id: 's1', label: 'Probe identity & serial', actionType: 'probe_identity' },
      { id: 's2', label: 'Check battery & storage health', actionType: 'battery_health' },
      { id: 's3', label: 'Audit FRP & bootloader lock state', actionType: 'lock_audit', continueOnError: true },
      { id: 's4', label: 'Open 30-Point QC Suite', actionType: 'open_tab', targetTab: 'qc' },
    ],
  },
  {
    id: 'wf_resale_cleanse',
    name: 'Resale Audit & Certificate Prep',
    subtitle: 'Captures identity, checks encryption/lock clearance, and opens Resale Certificates.',
    category: 'resale',
    estimatedTimeLabel: '~15s',
    pinnedToHome: true,
    isBuiltin: true,
    updatedAtIso: '2026-12-09T00:00:00.000Z',
    steps: [
      { id: 's1', label: 'Probe device serial & model', actionType: 'probe_identity' },
      { id: 's2', label: 'Verify crypto & lock state pre-wipe', actionType: 'nist_sanitize_prep' },
      { id: 's3', label: 'Open Resale Certificates', actionType: 'open_tab', targetTab: 'certs' },
    ],
  },
  {
    id: 'wf_repair_backup',
    name: 'Repair Bench Triage & Backup',
    subtitle: 'Snapshots phone identity, battery status, and opens File Transfer Commander for backup.',
    category: 'repair',
    estimatedTimeLabel: '~10s',
    pinnedToHome: true,
    isBuiltin: true,
    updatedAtIso: '2026-12-09T00:00:00.000Z',
    steps: [
      { id: 's1', label: 'Probe device identity', actionType: 'probe_identity' },
      { id: 's2', label: 'Read battery & storage health', actionType: 'battery_health' },
      { id: 's3', label: 'Open File Transfer & Storage', actionType: 'open_tab', targetTab: 'file-transfer' },
    ],
  },
  {
    id: 'wf_fleet_elevate',
    name: 'Enterprise Fleet Elevate & Home',
    subtitle: 'Arms Device Owner + VIP grants, terminates Setup Wizards, and verifies permissions.',
    category: 'fleet',
    estimatedTimeLabel: '~30s',
    pinnedToHome: true,
    isBuiltin: true,
    updatedAtIso: '2026-12-09T00:00:00.000Z',
    steps: [
      { id: 's1', label: 'Pair -> ADB -> Elevate Admin', actionType: 'pair_adb_elevate' },
      { id: 's2', label: 'Inject startup custom launcher', actionType: 'inject_custom_launcher' },
      { id: 's3', label: 'Audit live VIP permissions', actionType: 'audit_elevated' },
    ],
  },
];

export const JOB_WORKFLOWS_STORAGE_KEY = 'powerstage_job_workflows_v1';
export const JOB_WORKFLOW_RUNS_STORAGE_KEY = 'powerstage_job_workflow_runs_v1';

export function loadJobWorkflows(): JobWorkflowDefinition[] {
  try {
    const raw = localStorage.getItem(JOB_WORKFLOWS_STORAGE_KEY);
    if (!raw) return BUILTIN_JOB_WORKFLOWS.map((w) => ({ ...w, steps: w.steps.map((s) => ({ ...s })) }));
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .filter(
          (w): w is JobWorkflowDefinition =>
            Boolean(w && typeof w === 'object' && typeof (w as JobWorkflowDefinition).id === 'string' && Array.isArray((w as JobWorkflowDefinition).steps))
        )
        .slice(0, 30);
    }
  } catch {
    // ignore SSR/storage errors
  }
  return BUILTIN_JOB_WORKFLOWS.map((w) => ({ ...w, steps: w.steps.map((s) => ({ ...s })) }));
}

export function saveJobWorkflows(
  workflows: JobWorkflowDefinition[]
): JobWorkflowDefinition[] {
  const capped = workflows.slice(0, 30);
  try {
    localStorage.setItem(JOB_WORKFLOWS_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // ignore
  }
  return capped;
}

export function resetJobWorkflowsToDefaults(): JobWorkflowDefinition[] {
  const defaults = BUILTIN_JOB_WORKFLOWS.map((w) => ({
    ...w,
    steps: w.steps.map((s) => ({ ...s })),
  }));
  return saveJobWorkflows(defaults);
}

export function loadJobWorkflowRuns(): JobWorkflowRunReport[] {
  try {
    const raw = localStorage.getItem(JOB_WORKFLOW_RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.slice(0, 20) as JobWorkflowRunReport[];
    }
  } catch {
    // ignore
  }
  return [];
}

export function recordJobWorkflowRun(
  report: JobWorkflowRunReport
): JobWorkflowRunReport[] {
  const existing = loadJobWorkflowRuns();
  const next = [report, ...existing].slice(0, 20);
  try {
    localStorage.setItem(JOB_WORKFLOW_RUNS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export interface ExecuteJobWorkflowOptions {
  workflow: JobWorkflowDefinition;
  oemProfile?: OEMProfile;
  packageName?: string;
  executor?: AdbExecutorFn;
  onOpenTab?: (tab: TabKey) => void;
  onStepProgress?: (
    stepIndex: number,
    totalSteps: number,
    step: JobWorkflowStep,
    completedSoFar: JobStepExecutionResult[]
  ) => void;
}

export async function executeJobWorkflow(
  options: ExecuteJobWorkflowOptions
): Promise<JobWorkflowRunReport> {
  const { workflow, oemProfile, onOpenTab, onStepProgress } = options;
  const startedAt = Date.now();
  const startedAtIso = new Date().toISOString();
  const pkg = options.packageName || 'com.powerstage.staging';

  const exec: AdbExecutorFn =
    options.executor ||
    (async (cmd) => {
      const res = await unifiedTransportMesh.executeWithMeshFailover(cmd);
      return {
        ok: res.ok,
        stdout: res.stdout,
        transport: res.transport,
        error: res.error,
      };
    });

  const stepResults: JobStepExecutionResult[] = [];
  let halted = false;

  for (let i = 0; i < workflow.steps.length; i++) {
    const step = workflow.steps[i];
    onStepProgress?.(i, workflow.steps.length, step, [...stepResults]);

    if (halted) {
      stepResults.push({
        stepId: step.id,
        label: step.label,
        actionType: step.actionType,
        status: 'skipped',
        detail: 'Skipped due to earlier blocking failure.',
        durationMs: 0,
      });
      continue;
    }

    const stepStart = Date.now();
    try {
      let ok = true;
      let detail = 'Done';

      switch (step.actionType) {
        case 'probe_identity': {
          const r = await exec(
            'echo "$(getprop ro.product.manufacturer) $(getprop ro.product.model) | Android $(getprop ro.build.version.release) (SDK $(getprop ro.build.version.sdk)) | Serial $(getprop ro.serialno)"'
          );
          ok = r.ok;
          detail = r.ok
            ? r.stdout.trim() || 'Identity probed'
            : r.error || 'ADB link required';
          break;
        }
        case 'inject_custom_launcher': {
          const rep = await executeCustomLauncherInjection({
            config: loadLauncherInjectionConfig(),
            oemProfile,
            executor: exec,
          });
          ok = rep.ok;
          detail = rep.summary;
          break;
        }
        case 'oobe_exit': {
          const oemExtra = oemProfile?.provisionSettings?.length
            ? oemProfile.provisionSettings
                .filter((s) => /^[a-z0-9_]+$/i.test(s.key) && /^[a-z0-9._-]+$/i.test(s.value))
                .map((s) => `settings put ${s.namespace} ${s.key} ${s.value}`)
                .join(' && ')
            : '';
          const cmd = [
            'settings put global device_provisioned 1',
            'settings put secure user_setup_complete 1',
            oemExtra,
            'am start -a android.intent.action.MAIN -c android.intent.category.HOME',
          ]
            .filter(Boolean)
            .join(' && ');
          const r = await exec(cmd);
          ok = r.ok;
          detail = r.ok
            ? 'Setup Wizard exited & Home screen brought forward.'
            : r.error || 'OOBE exit command failed';
          break;
        }
        case 'fleet_standards': {
          const r = await exec(
            'settings put global window_animation_scale 0.5 && settings put global transition_animation_scale 0.5 && settings put global animator_duration_scale 0.5 && settings put global stay_on_while_plugged_in 3'
          );
          ok = r.ok;
          detail = r.ok
            ? 'Applied 0.5x animation scale & USB stay-awake.'
            : r.error || 'Failed updating settings';
          break;
        }
        case 'battery_health': {
          const r = await exec(
            'dumpsys battery | grep -E "level|status|temperature" ; df -h /data 2>/dev/null | tail -n 1'
          );
          ok = r.ok;
          detail = r.ok
            ? r.stdout.trim().replace(/\r?\n/g, ' · ') || 'Battery telemetry read'
            : r.error || 'Battery check failed';
          break;
        }
        case 'lock_audit': {
          const r = await exec(
            'echo "FRP=$(getprop ro.frp.pst) BOOT_LOCKED=$(getprop ro.boot.flash.locked)" ; dpm list-owners'
          );
          ok = r.ok;
          detail = r.ok
            ? r.stdout.trim().replace(/\r?\n/g, ' · ') || 'Lock audit finished'
            : r.error || 'Lock audit failed';
          break;
        }
        case 'pair_adb_elevate': {
          const shellExec = async (cmd: string) => {
            const r = await exec(cmd);
            return { ...r, transport: r.transport || 'ACTIVE_BRIDGE' };
          };
          const rep = await executePairEnableAdbElevatePipeline({
            packageName: pkg,
            executor: shellExec,
          });
          ok = rep.ok;
          detail = rep.summary;
          break;
        }
        case 'audit_elevated': {
          const shellExec = async (cmd: string) => {
            const r = await exec(cmd);
            return { ...r, transport: r.transport || 'ACTIVE_BRIDGE' };
          };
          const aud = await auditDeviceElevatedPermissions(pkg, shellExec);
          ok = aud.ok;
          detail = aud.ok
            ? `${aud.grantedCount}/${aud.totalCount} elevated privileges active (${aud.isDeviceOwner ? 'Device Owner' : aud.shellIdentity})`
            : aud.error || 'Privilege audit failed';
          break;
        }
        case 'nist_sanitize_prep': {
          const r = await exec(
            'echo "CRYPTO=$(getprop ro.crypto.state) FRP=$(getprop ro.frp.pst)" ; dpm list-owners'
          );
          ok = r.ok;
          detail = r.ok
            ? r.stdout.trim().replace(/\r?\n/g, ' · ') || 'Pre-wipe posture verified'
            : r.error || 'Sanitize precheck failed';
          break;
        }
        case 'open_tab': {
          const target = step.targetTab || 'staging';
          onOpenTab?.(target);
          ok = true;
          detail = `Opened ${target} workbench`;
          break;
        }
        case 'custom_shell': {
          const rawCmd = (step.command || '').trim();
          if (!rawCmd) {
            ok = false;
            detail = 'No shell command specified for custom_shell step.';
          } else {
            const r = await exec(rawCmd);
            ok = r.ok;
            detail = r.ok ? r.stdout.trim() || 'Executed cleanly' : r.error || 'Command failed';
          }
          break;
        }
      }

      const dur = Math.max(1, Date.now() - stepStart);
      if (!ok && !step.continueOnError) {
        halted = true;
      }
      stepResults.push({
        stepId: step.id,
        label: step.label,
        actionType: step.actionType,
        status: ok ? 'passed' : step.continueOnError ? 'degraded' : 'failed',
        detail,
        durationMs: dur,
      });
    } catch (err: any) {
      const dur = Math.max(1, Date.now() - stepStart);
      if (!step.continueOnError) halted = true;
      stepResults.push({
        stepId: step.id,
        label: step.label,
        actionType: step.actionType,
        status: step.continueOnError ? 'degraded' : 'failed',
        detail: err?.message || 'Unexpected step error',
        durationMs: dur,
      });
    }
  }

  const passedSteps = stepResults.filter((s) => s.status === 'passed').length;
  const failedSteps = stepResults.filter((s) => s.status === 'failed').length;
  const totalDurationMs = Math.max(1, Date.now() - startedAt);
  const ok = failedSteps === 0;

  const report: JobWorkflowRunReport = {
    runId: `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    workflowId: workflow.id,
    workflowName: workflow.name,
    ok,
    passedSteps,
    totalSteps: workflow.steps.length,
    durationMs: totalDurationMs,
    startedAtIso,
    stepResults,
    summary: ok
      ? `${workflow.name}: ${passedSteps}/${workflow.steps.length} steps passed in ${totalDurationMs}ms.`
      : `${workflow.name}: completed ${passedSteps}/${workflow.steps.length} (${failedSteps} failed).`,
  };

  recordJobWorkflowRun(report);
  return report;
}
