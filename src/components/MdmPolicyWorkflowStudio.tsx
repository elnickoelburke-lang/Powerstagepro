/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Layers,
  Lock,
  Play,
  Plus,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import { QrCodeGenerator } from './QrCodeGenerator';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import {
  MDM_PRESET_SUMMARIES,
  WORKFLOW_PHASE_LABELS,
  buildAndroidManagementPolicyJson,
  buildAndroidProvisioningQrPayload,
  buildAppleMobileConfigXml,
  buildWorkflowRunbookMarkdown,
  createDefaultConfigFromPreset,
  loadSavedMdmPolicyDrafts,
  saveMdmPolicyDrafts,
  validateMdmPolicyWorkflow,
  type AndroidManagementMode,
  type AppInstallType,
  type AppPermissionPolicy,
  type EnrollmentWorkflowStep,
  type ManagedAppPolicyEntry,
  type MdmPolicyPlatform,
  type MdmPolicyWorkflowConfig,
  type MdmPresetId,
  type PasswordQualityRule,
  type WorkflowPhaseId,
} from '../utils/mdmPolicyWorkflowEngine';

export interface MdmPolicyWorkflowStudioProps {
  selectedProfile?: OEMProfile;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

type EditorTab = 'workflow' | 'security' | 'apps_wifi';
type PreviewTab = 'artifact' | 'qr_or_runbook' | 'audit';

interface DryRunStepResult {
  stepId: string;
  title: string;
  phase: WorkflowPhaseId;
  status: 'passed' | 'warning' | 'blocked';
  note: string;
}

export const MdmPolicyWorkflowStudio: React.FC<MdmPolicyWorkflowStudioProps> = ({
  selectedProfile,
  onLogTelemetry,
}) => {
  const [drafts, setDrafts] = useState<MdmPolicyWorkflowConfig[]>(() =>
    loadSavedMdmPolicyDrafts()
  );
  const [activeDraftId, setActiveDraftId] = useState<string>(
    () => loadSavedMdmPolicyDrafts()[0]?.id || ''
  );

  const [editorTab, setEditorTab] = useState<EditorTab>('workflow');
  const [previewTab, setPreviewTab] = useState<PreviewTab>('artifact');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Add recovery admin email input
  const [newRecoveryEmail, setNewRecoveryEmail] = useState<string>('');

  // Add managed app inputs
  const [newAppPkg, setNewAppPkg] = useState<string>('');
  const [newAppName, setNewAppName] = useState<string>('');
  const [newAppInstallType, setNewAppInstallType] =
    useState<AppInstallType>('FORCE_INSTALLED');

  // Add workflow step inputs
  const [newStepPhase, setNewStepPhase] = useState<WorkflowPhaseId>('policy');
  const [newStepTitle, setNewStepTitle] = useState<string>('');
  const [newStepDesc, setNewStepDesc] = useState<string>('');
  const [newStepCheck, setNewStepCheck] = useState<string>('');
  const [newStepCmd, setNewStepCmd] = useState<string>('');

  // Dry-run state
  const [dryRunResults, setDryRunResults] = useState<DryRunStepResult[] | null>(
    null
  );

  const activeConfig =
    drafts.find((d) => d.id === activeDraftId) || drafts[0] || createDefaultConfigFromPreset('corp_fully_managed');

  const commitDrafts = (next: MdmPolicyWorkflowConfig[]) => {
    const saved = saveMdmPolicyDrafts(next);
    setDrafts(saved);
  };

  const updateConfig = (
    updater: (prev: MdmPolicyWorkflowConfig) => MdmPolicyWorkflowConfig
  ) => {
    const next = drafts.map((d) =>
      d.id === activeConfig.id
        ? { ...updater(d), updatedAtIso: new Date().toISOString() }
        : d
    );
    commitDrafts(next);
    setDryRunResults(null);
  };

  const handleLoadPreset = (presetId: MdmPresetId) => {
    const fresh = createDefaultConfigFromPreset(presetId);
    fresh.id = `cfg_${presetId}_${Date.now().toString(36)}`;
    const next = [fresh, ...drafts];
    commitDrafts(next);
    setActiveDraftId(fresh.id);
    setDryRunResults(null);
    onLogTelemetry?.(
      'info',
      `Created MDM policy & workflow draft from "${fresh.name}" preset.`
    );
  };

  const handleDeleteDraft = (id: string) => {
    if (drafts.length <= 1) return;
    const next = drafts.filter((d) => d.id !== id);
    commitDrafts(next);
    if (activeDraftId === id) {
      setActiveDraftId(next[0].id);
    }
    setDryRunResults(null);
  };

  const handleResetStudio = () => {
    const fresh = createDefaultConfigFromPreset('corp_fully_managed');
    commitDrafts([fresh]);
    setActiveDraftId(fresh.id);
    setDryRunResults(null);
    onLogTelemetry?.('info', 'Reset MDM Policy & Workflow Studio to default preset.');
  };

  const validationFindings = useMemo(
    () => validateMdmPolicyWorkflow(activeConfig),
    [activeConfig]
  );

  const errorCount = validationFindings.filter(
    (f) => f.severity === 'error'
  ).length;
  const warningCount = validationFindings.filter(
    (f) => f.severity === 'warning'
  ).length;

  const amapiPolicyText = useMemo(
    () =>
      JSON.stringify(buildAndroidManagementPolicyJson(activeConfig), null, 2),
    [activeConfig]
  );

  const qrProvisioningPayload = useMemo(
    () => buildAndroidProvisioningQrPayload(activeConfig),
    [activeConfig]
  );

  const appleXmlText = useMemo(
    () => buildAppleMobileConfigXml(activeConfig),
    [activeConfig]
  );

  const runbookMarkdown = useMemo(
    () => buildWorkflowRunbookMarkdown(activeConfig),
    [activeConfig]
  );

  const primaryArtifactText =
    activeConfig.platform === 'android_enterprise'
      ? amapiPolicyText
      : appleXmlText;

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleDownloadPrimaryArtifact = () => {
    const slug =
      activeConfig.policyId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'mdm_policy';
    if (activeConfig.platform === 'android_enterprise') {
      downloadBlob(
        amapiPolicyText,
        `${slug}_amapi_policy.json`,
        'application/json'
      );
      onLogTelemetry?.('success', `Exported ${slug}_amapi_policy.json`);
    } else {
      downloadBlob(
        appleXmlText,
        `${slug}.mobileconfig`,
        'application/x-apple-aspen-config'
      );
      onLogTelemetry?.('success', `Exported ${slug}.mobileconfig`);
    }
  };

  const handleDownloadRunbook = () => {
    const slug =
      activeConfig.policyId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'mdm_workflow';
    downloadBlob(
      runbookMarkdown,
      `${slug}_enrollment_runbook.md`,
      'text/markdown'
    );
    onLogTelemetry?.('success', `Exported ${slug}_enrollment_runbook.md`);
  };

  const handleRunDryRun = () => {
    const enabledSteps = activeConfig.workflowSteps.filter((s) => s.enabled);
    const hasNetError = validationFindings.some(
      (f) => f.section === 'Network' && f.severity === 'error'
    );
    const hasAppError = validationFindings.some(
      (f) => f.section === 'Applications' && f.severity === 'error'
    );
    const hasIdError = validationFindings.some(
      (f) => f.section === 'Identity' && f.severity === 'error'
    );
    const hasSecWarning = validationFindings.some(
      (f) => f.section === 'Security' && f.severity === 'warning'
    );

    const results: DryRunStepResult[] = enabledSteps.map((step) => {
      if (step.phase === 'preflight' && hasIdError) {
        return {
          stepId: step.id,
          title: step.title,
          phase: step.phase,
          status: 'blocked',
          note: 'Blocked: Organization name or domain identity is missing.',
        };
      }
      if (step.phase === 'network' && hasNetError) {
        return {
          stepId: step.id,
          title: step.title,
          phase: step.phase,
          status: 'blocked',
          note: 'Blocked: Pre-staged Wi-Fi SSID or WPA passphrase validation failed.',
        };
      }
      if (step.phase === 'policy' && hasAppError) {
        return {
          stepId: step.id,
          title: step.title,
          phase: step.phase,
          status: 'blocked',
          note: 'Blocked: Managed application or Kiosk package requirement is incomplete.',
        };
      }
      if (step.phase === 'attestation' && hasSecWarning) {
        return {
          stepId: step.id,
          title: step.title,
          phase: step.phase,
          status: 'warning',
          note: 'Passed with advisory: check passcode strength or enterprise recovery admin assignment.',
        };
      }
      return {
        stepId: step.id,
        title: step.title,
        phase: step.phase,
        status: 'passed',
        note: `Verified: ${step.verificationCheck}`,
      };
    });

    setDryRunResults(results);
    const blockedCount = results.filter((r) => r.status === 'blocked').length;
    onLogTelemetry?.(
      blockedCount === 0 ? 'success' : 'warn',
      blockedCount === 0
        ? `Workflow readiness check passed (${results.length} steps verified).`
        : `Workflow readiness check flagged ${blockedCount} blocked step(s).`
    );
  };

  const handleMoveStep = (index: number, delta: -1 | 1) => {
    updateConfig((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.workflowSteps.length) return prev;
      const copy = [...prev.workflowSteps];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return { ...prev, workflowSteps: copy };
    });
  };

  const handleAddStep = () => {
    if (!newStepTitle.trim()) return;
    const step: EnrollmentWorkflowStep = {
      id: `step_${Date.now().toString(36)}`,
      phase: newStepPhase,
      title: newStepTitle.trim(),
      description:
        newStepDesc.trim() ||
        'Custom authorized enrollment validation or configuration task.',
      verificationCheck:
        newStepCheck.trim() || 'Confirm expected MDM policy state on device.',
      targetCommand: newStepCmd.trim() || 'MDM Enrollment Step',
      enabled: true,
    };
    updateConfig((prev) => ({
      ...prev,
      workflowSteps: [...prev.workflowSteps, step],
    }));
    setNewStepTitle('');
    setNewStepDesc('');
    setNewStepCheck('');
    setNewStepCmd('');
  };

  const handleAddManagedApp = () => {
    const pkg = newAppPkg.trim();
    if (!pkg) return;
    const entry: ManagedAppPolicyEntry = {
      id: `app_${Date.now().toString(36)}`,
      packageName: pkg,
      displayName: newAppName.trim() || pkg.split('.').pop() || pkg,
      installType: newAppInstallType,
      defaultPermissionPolicy: 'PROMPT',
      autoUpdateMode: 'AUTO_UPDATE_DEFAULT',
    };
    updateConfig((prev) => ({
      ...prev,
      managedApps: [...prev.managedApps, entry],
    }));
    setNewAppPkg('');
    setNewAppName('');
  };

  const handleAddRecoveryEmail = () => {
    const email = newRecoveryEmail.trim();
    if (!email) return;
    if (activeConfig.recoveryAdminEmails.includes(email)) {
      setNewRecoveryEmail('');
      return;
    }
    updateConfig((prev) => ({
      ...prev,
      recoveryAdminEmails: [...prev.recoveryAdminEmails, email],
    }));
    setNewRecoveryEmail('');
  };

  return (
    <div className="space-y-6 text-slate-900 dark:text-slate-100">
      {/* Header Bar */}
      <div className="p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Authorized Enterprise Enrollment</span>
            <span aria-hidden="true">·</span>
            <span>
              {activeConfig.platform === 'android_enterprise'
                ? 'Android Management API'
                : 'Apple Supervised MDM'}
            </span>
            {selectedProfile && (
              <>
                <span aria-hidden="true">·</span>
                <span>Target OEM: {selectedProfile.name}</span>
              </>
            )}
          </div>
          <h2 className="text-xl font-semibold tracking-tight mt-1 text-slate-900 dark:text-slate-100">
            MDM Policy &amp; Enrollment Workflow Studio
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Author step-by-step device onboarding workflows alongside standards-compliant Android Management JSON policies, 6-tap provisioning QR payloads, and Apple .mobileconfig profiles.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={handleRunDryRun}
            className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Run Readiness Check</span>
          </button>
          <button
            onClick={handleDownloadRunbook}
            className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileCode2 className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
            <span>Export Runbook</span>
          </button>
          <button
            onClick={handleDownloadPrimaryArtifact}
            className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {activeConfig.platform === 'android_enterprise'
                ? 'Export Policy JSON'
                : 'Export .mobileconfig'}
            </span>
          </button>
        </div>
      </div>

      {/* Starter Presets & Saved Drafts Strip */}
      <div className="p-5 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Saved Drafts &amp; Starter Templates
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {drafts.length} saved configuration(s) · {errorCount} blocking issue(s) · {warningCount} advisory note(s)
            </p>
          </div>
          <button
            onClick={handleResetStudio}
            className="min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Defaults</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {MDM_PRESET_SUMMARIES.map((preset) => (
            <button
              key={preset.id}
              onClick={() => handleLoadPreset(preset.id)}
              className="text-left p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-500 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-white dark:hover:bg-slate-800/80 transition-colors cursor-pointer flex flex-col justify-between gap-2"
            >
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {preset.label}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                  {preset.summary}
                </p>
              </div>
              <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 flex items-center gap-1">
                <Plus className="w-3 h-3" />
                <span>Create Draft from Template</span>
              </span>
            </button>
          ))}
        </div>

        {drafts.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
              Active Draft:
            </span>
            {drafts.map((d) => {
              const isSelected = d.id === activeConfig.id;
              return (
                <div
                  key={d.id}
                  className={`inline-flex items-center rounded-lg border text-xs transition-colors ${
                    isSelected
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100 font-semibold'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <button
                    onClick={() => {
                      setActiveDraftId(d.id);
                      setDryRunResults(null);
                    }}
                    className="px-3 py-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {d.name}
                  </button>
                  {drafts.length > 1 && (
                    <button
                      onClick={() => handleDeleteDraft(d.id)}
                      aria-label={`Delete ${d.name}`}
                      className="pr-2.5 pl-1 py-1.5 opacity-70 hover:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Two-Column Split: Editor (7 cols) + Live Output & QR/Audit (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Configuration & Workflow Editor */}
        <div className="lg:col-span-7 space-y-6">
          {/* Identity & Platform Header Card */}
          <div className="p-5 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Policy Identity &amp; Target Platform
              </h3>
              <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    { id: 'android_enterprise', label: 'Android Enterprise' },
                    { id: 'apple_supervised', label: 'Apple Supervised' },
                  ] as Array<{ id: MdmPolicyPlatform; label: string }>
                ).map((plat) => (
                  <button
                    key={plat.id}
                    onClick={() =>
                      updateConfig((prev) => ({ ...prev, platform: plat.id }))
                    }
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      activeConfig.platform === plat.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {plat.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300 block">
                  Workflow &amp; Policy Name
                </span>
                <input
                  type="text"
                  value={activeConfig.name}
                  onChange={(e) =>
                    updateConfig((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300 block">
                  Policy ID
                </span>
                <input
                  type="text"
                  value={activeConfig.policyId}
                  onChange={(e) =>
                    updateConfig((prev) => ({
                      ...prev,
                      policyId: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300 block">
                  Organization Name
                </span>
                <input
                  type="text"
                  value={activeConfig.organizationName}
                  onChange={(e) =>
                    updateConfig((prev) => ({
                      ...prev,
                      organizationName: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300 block">
                  Reverse-DNS Identifier
                </span>
                <input
                  type="text"
                  value={activeConfig.organizationDomain}
                  onChange={(e) =>
                    updateConfig((prev) => ({
                      ...prev,
                      organizationDomain: e.target.value,
                    }))
                  }
                  placeholder="com.company.mdm"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
            </div>

            {activeConfig.platform === 'android_enterprise' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-slate-300 block">
                    Android Management Mode
                  </span>
                  <select
                    value={activeConfig.managementMode}
                    onChange={(e) =>
                      updateConfig((prev) => ({
                        ...prev,
                        managementMode: e.target.value as AndroidManagementMode,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="FULLY_MANAGED">
                      Corporate Fully Managed (Device Owner)
                    </option>
                    <option value="DEDICATED_KIOSK">
                      Dedicated Single-App Kiosk (LockTask)
                    </option>
                    <option value="COPE_WORK_PROFILE">
                      Company-Owned Work Profile (COPE)
                    </option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-slate-300 block">
                    Enrollment Token (6-Tap QR Extras)
                  </span>
                  <input
                    type="text"
                    value={activeConfig.enrollmentToken}
                    onChange={(e) =>
                      updateConfig((prev) => ({
                        ...prev,
                        enrollmentToken: e.target.value,
                      }))
                    }
                    placeholder="Paste AMAPI or Intune enrollment token"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Section Sub-Navigation Tabs */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            {(
              [
                {
                  id: 'workflow',
                  label: `Enrollment Workflow (${activeConfig.workflowSteps.filter((s) => s.enabled).length})`,
                  icon: Layers,
                },
                {
                  id: 'security',
                  label: 'Security & Recovery Policy',
                  icon: Lock,
                },
                {
                  id: 'apps_wifi',
                  label: `Wi-Fi & Managed Apps (${activeConfig.managedApps.length})`,
                  icon: Wifi,
                },
              ] as Array<{ id: EditorTab; label: string; icon: React.ComponentType<{ className?: string }> }>
            ).map((tab) => {
              const Icon = tab.icon;
              const active = editorTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setEditorTab(tab.id)}
                  className={`flex-1 min-h-[40px] px-3 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: Ordered Enrollment Workflow Composer */}
          {editorTab === 'workflow' && (
            <div className="p-5 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Ordered Enrollment Workflow Steps
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Reorder, toggle, or add deployment &amp; verification stages from factory-clean intake through MDM compliance attestation.
                  </p>
                </div>
                <button
                  onClick={handleRunDryRun}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Verify Sequence</span>
                </button>
              </div>

              {dryRunResults && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Readiness Dry-Run Summary
                  </div>
                  <div className="space-y-1.5">
                    {dryRunResults.map((res, idx) => (
                      <div
                        key={res.stepId}
                        className="flex items-start justify-between gap-3 text-xs py-1.5 border-b last:border-b-0 border-slate-200/80 dark:border-slate-800"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          {res.status === 'passed' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          ) : res.status === 'warning' ? (
                            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                              {idx + 1}. {res.title}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400">
                              {res.note}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold uppercase tracking-wide shrink-0 text-slate-700 dark:text-slate-300">
                          {res.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {activeConfig.workflowSteps.map((step, idx) => (
                  <div
                    key={step.id}
                    className={`p-4 space-y-2.5 transition-colors ${
                      step.enabled
                        ? 'bg-white dark:bg-slate-900'
                        : 'bg-slate-50/70 dark:bg-slate-950/50 opacity-65'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={step.enabled}
                          onChange={(e) =>
                            updateConfig((prev) => ({
                              ...prev,
                              workflowSteps: prev.workflowSteps.map((s) =>
                                s.id === step.id
                                  ? { ...s, enabled: e.target.checked }
                                  : s
                              ),
                            }))
                          }
                          aria-label={`Enable step ${step.title}`}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600 cursor-pointer"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                            Step {idx + 1} · {WORKFLOW_PHASE_LABELS[step.phase]}
                          </div>
                          <input
                            type="text"
                            value={step.title}
                            onChange={(e) =>
                              updateConfig((prev) => ({
                                ...prev,
                                workflowSteps: prev.workflowSteps.map((s) =>
                                  s.id === step.id
                                    ? { ...s, title: e.target.value }
                                    : s
                                ),
                              }))
                            }
                            className="w-full font-semibold text-sm text-slate-900 dark:text-slate-100 bg-transparent border-b border-transparent focus:border-blue-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => handleMoveStep(idx, -1)}
                          disabled={idx === 0}
                          aria-label="Move step up"
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleMoveStep(idx, 1)}
                          disabled={idx === activeConfig.workflowSteps.length - 1}
                          aria-label="Move step down"
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() =>
                            updateConfig((prev) => ({
                              ...prev,
                              workflowSteps: prev.workflowSteps.filter(
                                (s) => s.id !== step.id
                              ),
                            }))
                          }
                          aria-label="Delete step"
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      value={step.description}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          workflowSteps: prev.workflowSteps.map((s) =>
                            s.id === step.id
                              ? { ...s, description: e.target.value }
                              : s
                          ),
                        }))
                      }
                      className="w-full text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                        <span className="font-semibold shrink-0">Action:</span>
                        <input
                          type="text"
                          value={step.targetCommand}
                          onChange={(e) =>
                            updateConfig((prev) => ({
                              ...prev,
                              workflowSteps: prev.workflowSteps.map((s) =>
                                s.id === step.id
                                  ? { ...s, targetCommand: e.target.value }
                                  : s
                              ),
                            }))
                          }
                          className="w-full font-mono bg-slate-50 dark:bg-slate-950 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
                        />
                      </div>
                      <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                        <span className="font-semibold shrink-0">Verify:</span>
                        <input
                          type="text"
                          value={step.verificationCheck}
                          onChange={(e) =>
                            updateConfig((prev) => ({
                              ...prev,
                              workflowSteps: prev.workflowSteps.map((s) =>
                                s.id === step.id
                                  ? { ...s, verificationCheck: e.target.value }
                                  : s
                              ),
                            }))
                          }
                          className="w-full bg-slate-50 dark:bg-slate-950 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Add Workflow Step */}
              <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 space-y-3 bg-slate-50/50 dark:bg-slate-950/40">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Add Enrollment Step
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <select
                    value={newStepPhase}
                    onChange={(e) =>
                      setNewStepPhase(e.target.value as WorkflowPhaseId)
                    }
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {Object.entries(WORKFLOW_PHASE_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newStepTitle}
                    onChange={(e) => setNewStepTitle(e.target.value)}
                    placeholder="Step title (e.g. Apply VPN Certificate)"
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="text"
                    value={newStepCmd}
                    onChange={(e) => setNewStepCmd(e.target.value)}
                    placeholder="Action or command (optional)"
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                  <input
                    type="text"
                    value={newStepCheck}
                    onChange={(e) => setNewStepCheck(e.target.value)}
                    placeholder="Verification criterion (optional)"
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={newStepDesc}
                    onChange={(e) => setNewStepDesc(e.target.value)}
                    placeholder="Operator instructions for this step..."
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                  <button
                    onClick={handleAddStep}
                    disabled={!newStepTitle.trim()}
                    className="min-h-[38px] px-4 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-40 cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Step</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Security, Restrictions & Authorized Recovery */}
          {editorTab === 'security' && (
            <div className="p-5 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 space-y-6">
              {/* Passcode Policy */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Device Passcode Compliance
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Enforced on lockscreen or work container depending on enrollment mode.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeConfig.passcodeEnabled}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          passcodeEnabled: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>Enforce Passcode</span>
                  </label>
                </div>

                {activeConfig.passcodeEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700 dark:text-slate-300 block">
                        Complexity Rule
                      </span>
                      <select
                        value={activeConfig.passwordQuality}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            passwordQuality: e.target
                              .value as PasswordQualityRule,
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="NUMERIC">Numeric PIN</option>
                        <option value="NUMERIC_COMPLEX">
                          Complex Numeric (No Repeats)
                        </option>
                        <option value="ALPHABETIC">Alphabetic</option>
                        <option value="ALPHANUMERIC">Alphanumeric</option>
                        <option value="COMPLEX">Complex (+ Symbols)</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700 dark:text-slate-300 block">
                        Minimum Length
                      </span>
                      <input
                        type="number"
                        min={4}
                        max={16}
                        value={activeConfig.passwordMinimumLength}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            passwordMinimumLength: Number(e.target.value) || 6,
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700 dark:text-slate-300 block">
                        Max Failed Attempts Before Wipe
                      </span>
                      <input
                        type="number"
                        min={3}
                        max={30}
                        value={activeConfig.maxFailedPasswordsForWipe}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            maxFailedPasswordsForWipe:
                              Number(e.target.value) || 10,
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Hardware & OS Restrictions */}
              <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Hardware &amp; OS Restrictions
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {(
                    [
                      { key: 'cameraDisabled', label: 'Disable Hardware Camera' },
                      {
                        key: 'usbFileTransferDisabled',
                        label: 'Block USB File Transfer (MTP)',
                      },
                      {
                        key: 'screenCaptureDisabled',
                        label: 'Disable Screenshots & Screen Recording',
                      },
                      {
                        key: 'bluetoothDisabled',
                        label: 'Disable Bluetooth Radios',
                      },
                      {
                        key: 'safeBootDisabled',
                        label: 'Disable Android Safe Boot',
                      },
                      {
                        key: 'factoryResetDisabled',
                        label: 'Lock End-User Factory Reset Menu',
                      },
                    ] as Array<{
                      key: keyof Pick<
                        MdmPolicyWorkflowConfig,
                        | 'cameraDisabled'
                        | 'usbFileTransferDisabled'
                        | 'screenCaptureDisabled'
                        | 'bluetoothDisabled'
                        | 'safeBootDisabled'
                        | 'factoryResetDisabled'
                      >;
                      label: string;
                    }>
                  ).map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer"
                    >
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {item.label}
                      </span>
                      <input
                        type="checkbox"
                        checked={activeConfig[item.key]}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            [item.key]: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                    </label>
                  ))}
                </div>

                {activeConfig.platform === 'apple_supervised' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs pt-2">
                    <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
                      <span>Allow AirDrop</span>
                      <input
                        type="checkbox"
                        checked={activeConfig.appleAllowAirDrop}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            appleAllowAirDrop: e.target.checked,
                          }))
                        }
                        className="h-4 w-4"
                      />
                    </label>
                    <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
                      <span>Allow User Erase Settings</span>
                      <input
                        type="checkbox"
                        checked={activeConfig.appleAllowEraseContentAndSettings}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            appleAllowEraseContentAndSettings: e.target.checked,
                          }))
                        }
                        className="h-4 w-4"
                      />
                    </label>
                    <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
                      <span>Force Encrypted Backup</span>
                      <input
                        type="checkbox"
                        checked={activeConfig.appleForceEncryptedBackup}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            appleForceEncryptedBackup: e.target.checked,
                          }))
                        }
                        className="h-4 w-4"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Authorized Enterprise Recovery Admin Accounts */}
              {activeConfig.platform === 'android_enterprise' && (
                <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Authorized Enterprise Recovery IDs (frpAdminIds)
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Applied only to enrolled company-owned devices so authorized IT administrators can reassign hardware cleanly after an approved reset.
                    </p>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="email"
                      value={newRecoveryEmail}
                      onChange={(e) => setNewRecoveryEmail(e.target.value)}
                      placeholder="mdm-recovery@company.example"
                      className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                    <button
                      onClick={handleAddRecoveryEmail}
                      disabled={!newRecoveryEmail.trim()}
                      className="min-h-[36px] px-4 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      Add Admin ID
                    </button>
                  </div>

                  {activeConfig.recoveryAdminEmails.length > 0 && (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                      {activeConfig.recoveryAdminEmails.map((email) => (
                        <div
                          key={email}
                          className="flex items-center justify-between px-3 py-2 text-xs"
                        >
                          <span className="font-mono text-slate-800 dark:text-slate-200">
                            {email}
                          </span>
                          <button
                            onClick={() =>
                              updateConfig((prev) => ({
                                ...prev,
                                recoveryAdminEmails:
                                  prev.recoveryAdminEmails.filter(
                                    (e) => e !== email
                                  ),
                              }))
                            }
                            aria-label={`Remove ${email}`}
                            className="text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Wi-Fi & Managed Applications */}
          {editorTab === 'apps_wifi' && (
            <div className="p-5 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 space-y-6">
              {/* Corporate Wi-Fi */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Pre-Staged Corporate Wi-Fi
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Embedded in both Android 6-Tap provisioning QR and Apple .mobileconfig payloads.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeConfig.wifiEnabled}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          wifiEnabled: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>Include Wi-Fi</span>
                  </label>
                </div>

                {activeConfig.wifiEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700 dark:text-slate-300 block">
                        Network SSID
                      </span>
                      <input
                        type="text"
                        value={activeConfig.wifiSsid}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            wifiSsid: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700 dark:text-slate-300 block">
                        Security Type
                      </span>
                      <select
                        value={activeConfig.wifiSecurity}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            wifiSecurity: e.target.value as
                              | 'WPA_PSK'
                              | 'WPA_EAP'
                              | 'OPEN',
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="WPA_PSK">WPA2 / WPA3 Personal</option>
                        <option value="WPA_EAP">WPA2 Enterprise (EAP)</option>
                        <option value="OPEN">Open Network</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700 dark:text-slate-300 block">
                        Passphrase
                      </span>
                      <input
                        type="text"
                        value={activeConfig.wifiPassword}
                        disabled={activeConfig.wifiSecurity === 'OPEN'}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            wifiPassword: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Managed Applications */}
              <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Managed Applications Catalog
                </h3>

                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Application</th>
                        <th className="px-3 py-2.5 font-semibold">Install Mode</th>
                        <th className="px-3 py-2.5 font-semibold">Permissions</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {activeConfig.managedApps.length === 0 ? (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-3 py-6 text-center text-slate-500 dark:text-slate-400"
                          >
                            No managed apps assigned yet. Add a package ID below.
                          </td>
                        </tr>
                      ) : (
                        activeConfig.managedApps.map((app) => (
                          <tr key={app.id}>
                            <td className="px-3 py-2.5">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {app.displayName}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {app.packageName}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <select
                                value={app.installType}
                                onChange={(e) =>
                                  updateConfig((prev) => ({
                                    ...prev,
                                    managedApps: prev.managedApps.map((a) =>
                                      a.id === app.id
                                        ? {
                                            ...a,
                                            installType: e.target
                                              .value as AppInstallType,
                                          }
                                        : a
                                    ),
                                  }))
                                }
                                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                              >
                                <option value="FORCE_INSTALLED">FORCE_INSTALLED</option>
                                <option value="KIOSK">KIOSK</option>
                                <option value="PREINSTALLED">PREINSTALLED</option>
                                <option value="AVAILABLE">AVAILABLE</option>
                                <option value="BLOCKED">BLOCKED</option>
                              </select>
                            </td>
                            <td className="px-3 py-2.5">
                              <select
                                value={app.defaultPermissionPolicy}
                                onChange={(e) =>
                                  updateConfig((prev) => ({
                                    ...prev,
                                    managedApps: prev.managedApps.map((a) =>
                                      a.id === app.id
                                        ? {
                                            ...a,
                                            defaultPermissionPolicy: e.target
                                              .value as AppPermissionPolicy,
                                          }
                                        : a
                                    ),
                                  }))
                                }
                                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                              >
                                <option value="GRANT">GRANT</option>
                                <option value="PROMPT">PROMPT</option>
                                <option value="DENY">DENY</option>
                              </select>
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <button
                                onClick={() =>
                                  updateConfig((prev) => ({
                                    ...prev,
                                    managedApps: prev.managedApps.filter(
                                      (a) => a.id !== app.id
                                    ),
                                  }))
                                }
                                className="text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                  <input
                    type="text"
                    value={newAppPkg}
                    onChange={(e) => setNewAppPkg(e.target.value)}
                    placeholder="com.company.app"
                    className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                  <input
                    type="text"
                    value={newAppName}
                    onChange={(e) => setNewAppName(e.target.value)}
                    placeholder="Display Name"
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <div className="flex gap-2">
                    <select
                      value={newAppInstallType}
                      onChange={(e) =>
                        setNewAppInstallType(e.target.value as AppInstallType)
                      }
                      className="flex-1 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="FORCE_INSTALLED">Force Install</option>
                      <option value="KIOSK">Kiosk</option>
                      <option value="AVAILABLE">Available</option>
                    </select>
                    <button
                      onClick={handleAddManagedApp}
                      disabled={!newAppPkg.trim()}
                      className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Live Output Artifact, 6-Tap QR & Validation Audit */}
        <div className="lg:col-span-5 space-y-4">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <button
              onClick={() => setPreviewTab('artifact')}
              className={`flex-1 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                previewTab === 'artifact'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {activeConfig.platform === 'android_enterprise'
                ? 'AMAPI Policy JSON'
                : 'Apple .mobileconfig'}
            </button>
            <button
              onClick={() => setPreviewTab('qr_or_runbook')}
              className={`flex-1 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                previewTab === 'qr_or_runbook'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {activeConfig.platform === 'android_enterprise' ? (
                <>
                  <QrCode className="w-3.5 h-3.5" />
                  <span>6-Tap QR</span>
                </>
              ) : (
                <>
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Runbook</span>
                </>
              )}
            </button>
            <button
              onClick={() => setPreviewTab('audit')}
              className={`flex-1 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                previewTab === 'audit'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Audit ({errorCount === 0 ? 'Ready' : `${errorCount} Err`})
            </button>
          </div>

          {previewTab === 'artifact' && (
            <div className="p-5 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {activeConfig.platform === 'android_enterprise'
                      ? 'Android Management API Policy Schema'
                      : 'Apple Supervised .mobileconfig XML'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    {activeConfig.platform === 'android_enterprise'
                      ? `enterprises/.../policies/${activeConfig.policyId}`
                      : `${activeConfig.organizationDomain}.${activeConfig.policyId}`}
                  </p>
                </div>
                <button
                  onClick={() => copyText('artifact', primaryArtifactText)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === 'artifact' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-[540px] leading-relaxed border border-slate-800">
                {primaryArtifactText}
              </pre>
            </div>
          )}

          {previewTab === 'qr_or_runbook' && (
            <div className="space-y-4">
              {activeConfig.platform === 'android_enterprise' ? (
                <>
                  <QrCodeGenerator
                    payload={qrProvisioningPayload}
                    title="Android Enterprise 6-Tap Provisioning QR"
                    subtitle="Tap Welcome screen 6 times on a factory-reset handset, then scan to enroll with Wi-Fi and CloudDPC extras."
                    size={240}
                  />
                  <div className="p-4 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Provisioning Extras JSON
                      </span>
                      <button
                        onClick={() =>
                          copyText(
                            'qr_json',
                            JSON.stringify(qrProvisioningPayload, null, 2)
                          )
                        }
                        className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {copiedKey === 'qr_json' ? 'Copied' : 'Copy JSON'}
                      </button>
                    </div>
                    <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-60 border border-slate-800">
                      {JSON.stringify(qrProvisioningPayload, null, 2)}
                    </pre>
                  </div>
                </>
              ) : (
                <div className="p-5 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Apple Supervised Enrollment Runbook
                    </h3>
                    <button
                      onClick={() => copyText('runbook', runbookMarkdown)}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {copiedKey === 'runbook' ? 'Copied' : 'Copy Markdown'}
                    </button>
                  </div>
                  <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-[540px] whitespace-pre-wrap border border-slate-800">
                    {runbookMarkdown}
                  </pre>
                </div>
              )}
            </div>
          )}

          {previewTab === 'audit' && (
            <div className="p-5 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Policy &amp; Workflow Readiness Audit
                  </h3>
                </div>
                <span className="text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                  {errorCount === 0 ? 'Pass · Ready' : `${errorCount} Blocking`}
                </span>
              </div>

              <div className="space-y-2.5">
                {validationFindings.map((finding) => (
                  <div
                    key={finding.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-start gap-2.5"
                  >
                    {finding.severity === 'pass' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : finding.severity === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {finding.section} ·{' '}
                        {finding.severity === 'pass'
                          ? 'Verified'
                          : finding.severity === 'warning'
                            ? 'Advisory'
                            : 'Blocking Error'}
                      </div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {finding.title}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        {finding.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
