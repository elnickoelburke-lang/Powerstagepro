/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cloud,
  Download,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Save,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import {
  deleteStagingPlaybook,
  loadLocalStagingPlaybooks,
  saveLocalStagingPlaybooks,
  saveStagingPlaybook,
  subscribeStagingPlaybooks,
  type StagingPlaybookCategory,
  type StagingPlaybookPlane,
  type StagingPlaybookPlatform,
  type StagingPlaybookRecord,
  type StagingPlaybookStep,
} from '../services/firestoreSyncService';
import { dispatchDualPlaneCommand, type DualPlaneCommandResult } from '../utils/dualPlaneCommandBus';
import {
  getTransportSelection,
  subscribeTransportSelection,
  type TransportSelectionSnapshot,
} from '../utils/hardwareAdbBridge';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { WorkbenchIllustrationCard } from './WorkbenchIllustrationCard';

interface StagePlaybooksViewProps {
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

interface StepRunState {
  stepId: string;
  status: 'pending' | 'running' | 'passed' | 'failed' | 'skipped';
  result?: DualPlaneCommandResult;
}

const PLANE_OPTIONS: Array<{ value: StagingPlaybookPlane; label: string }> = [
  { value: 'adb', label: 'Android ADB Shell' },
  { value: 'fastboot', label: 'Bootloader / Fastboot' },
  { value: 'ios', label: 'Apple iOS usbmuxd' },
  { value: 'serial', label: 'WebSerial COM / AT' },
  { value: 'host', label: 'Host OS Bridge' },
  { value: 'hotspot', label: 'Hotspot Control TCP' },
  { value: 'switchboard', label: 'Switchboard Room' },
  { value: 'app', label: 'App In-UI Action' },
];

const BUILTIN_TEMPLATES: StagingPlaybookRecord[] = [
  {
    id: 'tpl_warehouse_oobe_38ms',
    name: 'Warehouse Day-0 OOBE & Telemetry Check',
    description:
      'Verifies active device identity, sets device_provisioned=1 & user_setup_complete=1, wakes launcher, and confirms setup state.',
    targetPlatform: 'android',
    category: 'warehouse_staging',
    createdBy: 'PowerStage Default',
    updatedAtIso: '2026-12-01T00:00:00.000Z',
    steps: [
      {
        id: 'step_oobe_1',
        label: 'Read device model, Android SDK & serial',
        plane: 'adb',
        command: 'echo "$(getprop ro.product.manufacturer) $(getprop ro.product.model) SDK=$(getprop ro.build.version.sdk) SN=$(getprop ro.serialno)"',
        stopOnError: true,
      },
      {
        id: 'step_oobe_2',
        label: 'Complete Android OOBE flags',
        plane: 'adb',
        command: 'settings put global device_provisioned 1 ; settings put secure user_setup_complete 1',
        stopOnError: true,
      },
      {
        id: 'step_oobe_3',
        label: 'Bring Home Launcher to foreground',
        plane: 'adb',
        command: 'am start -a android.intent.action.MAIN -c android.intent.category.HOME',
        stopOnError: false,
      },
      {
        id: 'step_oobe_4',
        label: 'Verify provisioning flag commit',
        plane: 'adb',
        command: 'echo "PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"',
        stopOnError: true,
      },
    ],
  },
  {
    id: 'tpl_dfir_prewipe_capture',
    name: 'DFIR Pre-Wipe Identity & Lock Audit',
    description:
      'Read-only identity, FRP partition, bootloader flash lock, and active Device Owner audit prior to NIST sanitization.',
    targetPlatform: 'android',
    category: 'forensic_wipe',
    createdBy: 'PowerStage Default',
    updatedAtIso: '2026-12-01T00:00:00.000Z',
    steps: [
      {
        id: 'step_dfir_1',
        label: 'Capture hardware identity & build fingerprint',
        plane: 'adb',
        command: 'getprop ro.product.model ; getprop ro.serialno ; getprop ro.build.fingerprint',
        stopOnError: true,
      },
      {
        id: 'step_dfir_2',
        label: 'Inspect FRP partition & verified boot state',
        plane: 'adb',
        command: 'echo "FRP=$(getprop ro.frp.pst) BOOT_LOCKED=$(getprop ro.boot.flash.locked) VB_STATE=$(getprop ro.boot.verifiedbootstate)"',
        stopOnError: false,
      },
      {
        id: 'step_dfir_3',
        label: 'List active DPM Device / Profile Owners',
        plane: 'adb',
        command: 'dpm list-owners',
        stopOnError: false,
      },
    ],
  },
  {
    id: 'tpl_it_mdm_posture',
    name: 'IT MDM & Knox / Carrier Diagnostics',
    description:
      'Audits battery health, enterprise Wi-Fi connectivity, Samsung CSC / carrier code, and active packages.',
    targetPlatform: 'android',
    category: 'it_mdm',
    createdBy: 'PowerStage Default',
    updatedAtIso: '2026-12-01T00:00:00.000Z',
    steps: [
      {
        id: 'step_mdm_1',
        label: 'Check battery charge & voltage telemetry',
        plane: 'adb',
        command: 'dumpsys battery | grep -E "level|status|voltage|temperature"',
        stopOnError: false,
      },
      {
        id: 'step_mdm_2',
        label: 'Read carrier CSC / operator properties',
        plane: 'adb',
        command: 'echo "CSC=$(getprop ro.csc.sales_code) SIM=$(getprop gsm.sim.operator.alpha)"',
        stopOnError: false,
      },
      {
        id: 'step_mdm_3',
        label: 'Audit installed DPC & MDM agents',
        plane: 'adb',
        command: 'pm list packages | grep -E "work|knox|intune|airwatch|mobicontrol|esper|powerstage" || echo "No enterprise DPC detected"',
        stopOnError: false,
      },
    ],
  },
  {
    id: 'tpl_bench_fastboot_probe',
    name: 'Bench Fastboot Bootloader & A/B Slot Probe',
    description: 'Queries hardware bootloader state, active A/B slot, and product descriptor over WebUSB Fastboot.',
    targetPlatform: 'android',
    category: 'bench_repair',
    createdBy: 'PowerStage Default',
    updatedAtIso: '2026-12-01T00:00:00.000Z',
    steps: [
      {
        id: 'step_fb_1',
        label: 'Read bootloader product identifier',
        plane: 'fastboot',
        command: 'getvar:product',
        stopOnError: true,
      },
      {
        id: 'step_fb_2',
        label: 'Check bootloader unlock flag',
        plane: 'fastboot',
        command: 'getvar:unlocked',
        stopOnError: false,
      },
      {
        id: 'step_fb_3',
        label: 'Read active A/B boot slot',
        plane: 'fastboot',
        command: 'getvar:current-slot',
        stopOnError: false,
      },
    ],
  },
];

export const StagePlaybooksView: React.FC<StagePlaybooksViewProps> = ({ onLogTelemetry }) => {
  const { user, signInWithGoogle } = useFirebaseAuth();
  const [cloudPlaybooks, setCloudPlaybooks] = useState<StagingPlaybookRecord[]>([]);
  const [localPlaybooks, setLocalPlaybooks] = useState<StagingPlaybookRecord[]>(() =>
    loadLocalStagingPlaybooks()
  );
  const [selectedId, setSelectedId] = useState<string>(BUILTIN_TEMPLATES[0].id);
  const [draft, setDraft] = useState<StagingPlaybookRecord>(() => BUILTIN_TEMPLATES[0]);
  const [transportSnap, setTransportSnap] = useState<TransportSelectionSnapshot>(() =>
    getTransportSelection()
  );

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [stepStates, setStepStates] = useState<Record<string, StepRunState>>({});
  const abortRunRef = useRef<boolean>(false);

  useEffect(() => {
    return subscribeTransportSelection(setTransportSnap);
  }, []);

  useEffect(() => {
    if (!user?.uid || !user.emailVerified) {
      setCloudPlaybooks([]);
      return;
    }
    const unsub = subscribeStagingPlaybooks(
      user.uid,
      (list) => {
        setCloudPlaybooks(list);
        setSyncError(null);
      },
      user.email,
      (err) => setSyncError(err.message)
    );
    return unsub;
  }, [user?.uid, user?.email, user?.emailVerified]);

  const allPlaybooks = useMemo(() => {
    const customMap = new Map<string, StagingPlaybookRecord>();
    for (const p of localPlaybooks) customMap.set(p.id, p);
    for (const p of cloudPlaybooks) customMap.set(p.id, p);
    return [...Array.from(customMap.values()), ...BUILTIN_TEMPLATES];
  }, [cloudPlaybooks, localPlaybooks]);

  const isBuiltinSelected = BUILTIN_TEMPLATES.some((t) => t.id === draft.id);

  const handleSelectPlaybook = (pb: StagingPlaybookRecord) => {
    setSelectedId(pb.id);
    setDraft(JSON.parse(JSON.stringify(pb)) as StagingPlaybookRecord);
    setStepStates({});
    setSaveMessage(null);
    setConfirmDeleteId(null);
  };

  const handleCreateNew = () => {
    const fresh: StagingPlaybookRecord = {
      id: `pb_${Date.now()}`,
      name: 'New Staging Playbook',
      description: 'Custom multi-step sequence executed sequentially across connected transport.',
      targetPlatform: 'android',
      category: 'custom',
      createdBy: user?.displayName || user?.email || 'Bench Operator',
      updatedAtIso: new Date().toISOString(),
      steps: [
        {
          id: `step_${Date.now()}`,
          label: 'Verify Device Identity',
          plane: 'adb',
          command: 'getprop ro.product.model',
          stopOnError: true,
        },
      ],
    };
    handleSelectPlaybook(fresh);
  };

  const handleSavePlaybook = async () => {
    setIsSaving(true);
    setSaveMessage(null);
    setSyncError(null);
    try {
      const targetId = isBuiltinSelected ? `pb_${Date.now()}` : draft.id;
      const toSave: StagingPlaybookRecord = {
        ...draft,
        id: targetId,
        createdBy: user?.displayName || user?.email || draft.createdBy || 'Bench Operator',
        updatedAtIso: new Date().toISOString(),
      };

      const nextLocal = [toSave, ...localPlaybooks.filter((p) => p.id !== toSave.id)];
      setLocalPlaybooks(nextLocal);
      saveLocalStagingPlaybooks(nextLocal);
      setSelectedId(toSave.id);
      setDraft(toSave);

      if (user?.uid && user.emailVerified) {
        const savedId = await saveStagingPlaybook(user.uid, toSave);
        if (!savedId) {
          throw new Error('Playbook needs a non-empty name and at least one command step.');
        }
        setSaveMessage('Saved to Firestore & synced across signed-in stations.');
      } else {
        setSaveMessage('Saved locally to browser storage. Sign in with Google to sync to Firestore.');
      }
      onLogTelemetry?.('success', `Saved playbook "${toSave.name}" (${toSave.steps.length} steps)`);
    } catch (err: any) {
      setSyncError(err?.message || 'Failed to persist playbook.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeletePlaybook = async (playbookId: string) => {
    setConfirmDeleteId(null);
    const nextLocal = localPlaybooks.filter((p) => p.id !== playbookId);
    setLocalPlaybooks(nextLocal);
    saveLocalStagingPlaybooks(nextLocal);

    if (user?.uid && cloudPlaybooks.some((p) => p.id === playbookId)) {
      try {
        await deleteStagingPlaybook(playbookId);
      } catch (err: any) {
        setSyncError(err?.message || 'Failed to delete playbook from Firestore.');
      }
    }
    if (selectedId === playbookId) {
      handleSelectPlaybook(BUILTIN_TEMPLATES[0]);
    }
  };

  const addStep = () => {
    if (draft.steps.length >= 20) return;
    const nextStep: StagingPlaybookStep = {
      id: `step_${Date.now()}_${draft.steps.length + 1}`,
      label: `Step ${draft.steps.length + 1}`,
      plane: 'adb',
      command: 'echo "step_ready"',
      stopOnError: true,
    };
    setDraft((prev) => ({ ...prev, steps: [...prev.steps, nextStep] }));
  };

  const updateStep = (index: number, patch: Partial<StagingPlaybookStep>) => {
    setDraft((prev) => ({
      ...prev,
      steps: prev.steps.map((s, idx) => (idx === index ? { ...s, ...patch } : s)),
    }));
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.steps.length) return;
    setDraft((prev) => {
      const next = [...prev.steps];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, steps: next };
    });
  };

  const removeStep = (index: number) => {
    if (draft.steps.length <= 1) return;
    setDraft((prev) => ({
      ...prev,
      steps: prev.steps.filter((_, idx) => idx !== index),
    }));
  };

  const handleRunPlaybook = async () => {
    if (isRunning || draft.steps.length === 0) return;
    abortRunRef.current = false;
    setIsRunning(true);

    const initial: Record<string, StepRunState> = {};
    for (const s of draft.steps) {
      initial[s.id] = { stepId: s.id, status: 'pending' };
    }
    setStepStates(initial);

    let halted = false;
    for (const step of draft.steps) {
      if (abortRunRef.current || halted) {
        setStepStates((prev) => ({
          ...prev,
          [step.id]: { stepId: step.id, status: 'skipped' },
        }));
        continue;
      }

      setStepStates((prev) => ({
        ...prev,
        [step.id]: { stepId: step.id, status: 'running' },
      }));

      const res = await dispatchDualPlaneCommand(step.command, {
        preferredPlane: step.plane,
      });

      setStepStates((prev) => ({
        ...prev,
        [step.id]: {
          stepId: step.id,
          status: res.ok ? 'passed' : 'failed',
          result: res,
        },
      }));

      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `Playbook "${draft.name}" · ${step.label} (${res.durationMs}ms via ${res.modeTag})`,
        step.command
      );

      if (!res.ok && step.stopOnError) {
        halted = true;
      }
    }

    setIsRunning(false);
  };

  const handleStopRun = () => {
    abortRunRef.current = true;
  };

  const handleExportReceipt = () => {
    const payload = {
      playbookId: draft.id,
      playbookName: draft.name,
      targetPlatform: draft.targetPlatform,
      category: draft.category,
      targetSerial: transportSnap.targetSerial || 'default',
      preferredTransport: transportSnap.preferredTransport,
      exportedAtIso: new Date().toISOString(),
      results: draft.steps.map((step) => ({
        stepId: step.id,
        label: step.label,
        plane: step.plane,
        command: step.command,
        runState: stepStates[step.id] || { stepId: step.id, status: 'pending' },
      })),
    };
    downloadBlob(
      JSON.stringify(payload, null, 2),
      `playbook-receipt-${draft.id}.json`,
      'application/json'
    );
  };

  const passedCount = Object.values(stepStates).filter((s) => s.status === 'passed').length;
  const failedCount = Object.values(stepStates).filter((s) => s.status === 'failed').length;

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Split Hero Banner with Isometric Sequential Pipeline Rendering */}
      <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-sm">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          <div className="xl:col-span-7 flex flex-col justify-between gap-5">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                  Multi-Step Playbook Runner
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  Target: {transportSnap.targetSerial || 'Auto / First Available'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  Transport: {transportSnap.preferredTransport}
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                Stage Playbooks &amp; Automated Compliance Sequences
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
                Build ordered multi-plane sequences across Android ADB, Fastboot, Host Bridge, iOS Lockdown, and Serial AT, execute them sequentially with per-step latency telemetry, and sync playbooks across stations.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {isRunning ? (
                <button
                  type="button"
                  onClick={handleStopRun}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop Sequence</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleRunPlaybook()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Run Playbook ({draft.steps.length} Steps)</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCreateNew}
                className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                <span>New Playbook</span>
              </button>
              {!user?.emailVerified && (
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Cloud className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Sign In to Sync Cloud</span>
                </button>
              )}
            </div>
          </div>

          <div className="xl:col-span-5 flex flex-col justify-center">
            <WorkbenchIllustrationCard illustrationId="playbook_pipeline" compact={true} />
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Catalog */}
        <section className="xl:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Playbook Library</h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {cloudPlaybooks.length} synced · {localPlaybooks.length} local · {BUILTIN_TEMPLATES.length} built-in
              </p>
            </div>
          </div>

          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {allPlaybooks.map((pb) => {
              const active = pb.id === selectedId;
              const isBuiltin = BUILTIN_TEMPLATES.some((t) => t.id === pb.id);
              const isCloud = cloudPlaybooks.some((t) => t.id === pb.id);
              return (
                <div
                  key={pb.id}
                  className={`rounded-xl border p-3 transition-colors ${
                    active
                      ? 'border-blue-500 dark:border-blue-600 bg-blue-50/50 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectPlaybook(pb)}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">{pb.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {pb.steps.length} step{pb.steps.length === 1 ? '' : 's'} · {pb.targetPlatform} ·{' '}
                        {isCloud ? 'Firestore' : isBuiltin ? 'Template' : 'Local'}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                        {pb.description}
                      </p>
                    </button>

                    {!isBuiltin && (
                      <div className="shrink-0">
                        {confirmDeleteId === pb.id ? (
                          <button
                            type="button"
                            onClick={() => void handleDeletePlaybook(pb.id)}
                            className="px-2 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(pb.id)}
                            title="Delete playbook"
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right Editor & Live Step Runner */}
        <section className="xl:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          {/* Playbook Metadata Editor */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="sm:col-span-6">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Playbook Name
              </label>
              <input
                type="text"
                maxLength={100}
                value={draft.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Category
              </label>
              <select
                value={draft.category}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    category: e.target.value as StagingPlaybookCategory,
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="warehouse_staging">Warehouse Staging</option>
                <option value="it_mdm">IT &amp; MDM</option>
                <option value="bench_repair">Bench Repair</option>
                <option value="forensic_wipe">DFIR &amp; Wipe</option>
                <option value="custom">Custom</option>
              </select>
            </div>

            <div className="sm:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Target OS
              </label>
              <select
                value={draft.targetPlatform}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    targetPlatform: e.target.value as StagingPlaybookPlatform,
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="android">Android</option>
                <option value="ios">Apple iOS</option>
                <option value="any">Cross-Platform</option>
              </select>
            </div>

            <div className="sm:col-span-12">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Description
              </label>
              <input
                type="text"
                maxLength={300}
                value={draft.description}
                onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-300"
              />
            </div>
          </div>

          {/* Save / Receipt / Status Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
              {Object.keys(stepStates).length > 0 ? (
                <span>
                  Run summary: <strong className="text-emerald-700 dark:text-emerald-400">{passedCount} passed</strong> ·{' '}
                  <strong className={failedCount > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}>
                    {failedCount} failed
                  </strong>{' '}
                  / {draft.steps.length} total
                </span>
              ) : (
                <span>Ready for sequential execution across active USB, Loopback, or Serial transport.</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={addStep}
                disabled={draft.steps.length >= 20 || isRunning}
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Step ({draft.steps.length}/20)</span>
              </button>
              <button
                type="button"
                onClick={() => setStepStates({})}
                disabled={isRunning || Object.keys(stepStates).length === 0}
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear Run</span>
              </button>
              <button
                type="button"
                onClick={handleExportReceipt}
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Receipt</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSavePlaybook()}
                disabled={isSaving}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Saving...' : isBuiltinSelected ? 'Save Copy' : 'Save Playbook'}</span>
              </button>
            </div>
          </div>

          {saveMessage && (
            <div className="p-2.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-900 dark:text-emerald-200">
              {saveMessage}
            </div>
          )}
          {syncError && (
            <div className="p-2.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-900 dark:text-rose-200">
              {syncError}
            </div>
          )}

          {/* Ordered Steps List */}
          <div className="space-y-3">
            {draft.steps.map((step, index) => {
              const runState = stepStates[step.id];
              const res = runState?.result;
              return (
                <div
                  key={step.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="font-mono tabular-nums text-xs font-bold text-slate-500 dark:text-slate-400 w-6">
                        {String(index + 1).padStart(2, '0')}.
                      </span>
                      <input
                        type="text"
                        maxLength={100}
                        value={step.label}
                        disabled={isRunning}
                        onChange={(e) => updateStep(index, { label: e.target.value })}
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-slate-100"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <select
                        value={step.plane}
                        disabled={isRunning}
                        onChange={(e) =>
                          updateStep(index, { plane: e.target.value as StagingPlaybookPlane })
                        }
                        className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-800 dark:text-slate-100"
                      >
                        {PLANE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      <label className="flex items-center gap-1 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={step.stopOnError}
                          disabled={isRunning}
                          onChange={(e) => updateStep(index, { stopOnError: e.target.checked })}
                        />
                        <span>Halt on fail</span>
                      </label>

                      <button
                        type="button"
                        disabled={isRunning || index === 0}
                        onClick={() => moveStep(index, -1)}
                        title="Move up"
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isRunning || index === draft.steps.length - 1}
                        onClick={() => moveStep(index, 1)}
                        title="Move down"
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isRunning || draft.steps.length <= 1}
                        onClick={() => removeStep(index)}
                        title="Remove step"
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-40 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    maxLength={500}
                    value={step.command}
                    disabled={isRunning}
                    onChange={(e) => updateStep(index, { command: e.target.value })}
                    placeholder="Command to execute on this transport plane..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />

                  {runState && runState.status !== 'pending' && (
                    <div
                      className={`p-2.5 rounded-lg border text-xs font-mono whitespace-pre-wrap break-words ${
                        runState.status === 'running'
                          ? 'border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
                          : runState.status === 'passed'
                            ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-200'
                            : runState.status === 'skipped'
                              ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                              : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-950 dark:text-rose-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1 font-sans text-[11px] font-semibold">
                        <span className="flex items-center gap-1.5">
                          {runState.status === 'running' && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                          )}
                          {runState.status === 'passed' && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          )}
                          {runState.status === 'failed' && (
                            <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                          )}
                          <span className="uppercase">{runState.status}</span>
                          {res?.modeTag && <span>· {res.modeTag}</span>}
                        </span>
                        {res && (
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {res.durationMs}ms
                          </span>
                        )}
                      </div>
                      {res ? res.output : runState.status === 'running' ? 'Executing...' : 'Skipped after error'}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
