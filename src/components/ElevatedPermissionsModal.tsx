/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import {
  ELEVATED_ALL_PERMISSION_IDS,
  ELEVATED_ONLY_PERMISSION_IDS,
  ENTERPRISE_GRANTABLE_PERMISSIONS,
  auditDeviceElevatedPermissions,
  buildAuthorizedPermissionGrantCommands,
  buildFullElevatedStackPlan,
  buildLinuxUdevRulesScript,
  buildMacOsAdminElevationScript,
  buildWindowsAdminElevationScript,
  buildWindowsUacAuditCommand,
  buildWindowsUacConsentCommand,
  buildWindowsUacSelfElevatingScript,
  executeElevatedPermissionStack,
  parseWindowsUacAuditOutput,
  sanitizeAndroidPackageName,
  type ElevatedCommandRunResult,
  type ElevatedPermissionAuditReport,
  type WindowsUacAuditReport,
} from '../utils/osPermissionProvisioner';
import {
  activateElevatedBrowserCapabilities,
  inspectElevatedBrowserCapabilities,
  releaseElevatedWakeLock,
  type ElevatedBrowserCapabilitiesState,
} from '../utils/hardwarePolicyGuard';
import { loadHostBridgeConfig } from '../utils/dualPlaneCommandBus';
import {
  WINDOWS_COMPAT_FLAG_OPTIONS,
  WINDOWS_GOD_MODE_FOLDER_NAME,
  WINDOWS_HOST_SHORTCUTS,
  buildDseTestSigningCommand,
  buildLegacyCompatApplyCommand,
  buildNtfsAdsInspectCommand,
  buildWindowsUnattendXml,
  type WindowsCompatFlag,
} from '../utils/windowsHostShortcuts';
import { unifiedConsoleBridge } from '../utils/unifiedConsoleBridge';
import { downloadBlob } from '../utils/stagingRecipeExporter';

export interface ElevatedPermissionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultPackageName?: string;
  defaultAdminComponent?: string;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    message: string,
    command?: string
  ) => void;
}

type ModalTab = 'android' | 'browser' | 'workstation';
type HostOsTab = 'windows' | 'linux' | 'macos';

export const ElevatedPermissionsModal: React.FC<ElevatedPermissionsModalProps> = ({
  isOpen,
  onClose,
  defaultPackageName = 'com.powerstage.staging',
  defaultAdminComponent = 'com.powerstage.staging/.PowerStageAdminReceiver',
  onLogTelemetry,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('android');
  const [hostOs, setHostOs] = useState<HostOsTab>('windows');

  // Android elevated grant plan state
  const [pkgName, setPkgName] = useState<string>(defaultPackageName);
  const [adminComponent, setAdminComponent] = useState<string>(defaultAdminComponent);
  const [enrollDeviceOwner, setEnrollDeviceOwner] = useState<boolean>(true);
  const [exemptDoze, setExemptDoze] = useState<boolean>(true);
  const [bindA11y, setBindA11y] = useState<boolean>(true);
  const [selectedPermIds, setSelectedPermIds] = useState<string[]>([
    ...ELEVATED_ALL_PERMISSION_IDS,
  ]);

  // Execution & audit state
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [auditReport, setAuditReport] = useState<ElevatedPermissionAuditReport | null>(null);
  const [runResults, setRunResults] = useState<ElevatedCommandRunResult[]>([]);
  const [statusBanner, setStatusBanner] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Browser elevated capabilities state
  const [browserCaps, setBrowserCaps] = useState<ElevatedBrowserCapabilitiesState | null>(null);
  const [browserNotes, setBrowserNotes] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Windows UAC audit & consent launcher state
  const [uacReport, setUacReport] = useState<WindowsUacAuditReport | null>(null);
  const [uacBusy, setUacBusy] = useState<boolean>(false);
  const [uacActionNote, setUacActionNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [winScriptMode, setWinScriptMode] = useState<'uac_self_elevate' | 'direct_admin'>(
    'uac_self_elevate'
  );
  const [legacyTargetExe, setLegacyTargetExe] = useState<string>(
    'C:\\Program Files (x86)\\VendorTools\\LegacyFlasher.exe'
  );
  const [legacyCompatFlags, setLegacyCompatFlags] = useState<WindowsCompatFlag[]>([
    'WIN8RTM',
    'HIGHDPIAWARE',
  ]);
  const [shortcutBusy, setShortcutBusy] = useState<boolean>(false);
  const [shortcutActionNote, setShortcutActionNote] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [unattendAdminUser, setUnattendAdminUser] = useState<string>('PowerStageAdmin');
  const [unattendRunSyncCmd, setUnattendRunSyncCmd] = useState<string>(
    'powershell -NoProfile -Command "Set-ExecutionPolicy RemoteSigned -Scope LocalMachine -Force"'
  );
  const [unattendSkipOobe, setUnattendSkipOobe] = useState<boolean>(true);
  const [unattendOfflineNro, setUnattendOfflineNro] = useState<boolean>(true);
  const [adsTargetFile, setAdsTargetFile] = useState<string>(
    'C:\\Users\\Public\\Downloads\\powerstage-host-bridge.mjs'
  );

  useEffect(() => {
    if (!isOpen) return;
    void inspectElevatedBrowserCapabilities().then(setBrowserCaps);
  }, [isOpen]);

  const currentPlan = useMemo(
    () => ({
      packageName: sanitizeAndroidPackageName(pkgName),
      deviceAdminComponent: adminComponent,
      enrollDeviceOwner,
      enrollActiveAdmin: !enrollDeviceOwner,
      exemptBatteryOptimization: exemptDoze,
      bindAccessibilityService: bindA11y,
      permissionIds: selectedPermIds,
    }),
    [pkgName, adminComponent, enrollDeviceOwner, exemptDoze, bindA11y, selectedPermIds]
  );

  const previewCommands = useMemo(
    () => buildAuthorizedPermissionGrantCommands(currentPlan),
    [currentPlan]
  );

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.pro';

  const hostScripts = useMemo(
    () => ({
      windows: {
        filename:
          winScriptMode === 'uac_self_elevate'
            ? 'Install-PowerStage-UAC-SelfElevate.ps1'
            : 'Install-PowerStage-Elevated-Host.ps1',
        mime: 'text/plain',
        label:
          winScriptMode === 'uac_self_elevate'
            ? 'Windows UAC Self-Elevating (.ps1)'
            : 'Windows #Requires Admin (.ps1)',
        content:
          winScriptMode === 'uac_self_elevate'
            ? buildWindowsUacSelfElevatingScript(origin)
            : buildWindowsAdminElevationScript(origin),
      },
      linux: {
        filename: 'install-powerstage-elevated-linux.sh',
        mime: 'text/x-shellscript',
        label: 'Linux sudo udev + Chrome Policy (.sh)',
        content: buildLinuxUdevRulesScript(origin),
      },
      macos: {
        filename: 'install-powerstage-elevated-macos.sh',
        mime: 'text/x-shellscript',
        label: 'macOS Admin Chrome USB Policy (.sh)',
        content: buildMacOsAdminElevationScript(origin),
      },
    }),
    [origin, winScriptMode]
  );

  if (!isOpen) return null;

  const copyText = (text: string, id: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const applyPreset = (preset: 'full_owner' | 'elevated_adb' | 'elevated_only') => {
    const cleanPkg = sanitizeAndroidPackageName(pkgName);
    if (preset === 'full_owner') {
      const plan = buildFullElevatedStackPlan(cleanPkg, {
        deviceAdminComponent: adminComponent,
        enrollDeviceOwner: true,
      });
      setEnrollDeviceOwner(true);
      setExemptDoze(true);
      setBindA11y(true);
      setSelectedPermIds(plan.permissionIds);
    } else if (preset === 'elevated_adb') {
      setEnrollDeviceOwner(false);
      setExemptDoze(true);
      setBindA11y(true);
      setSelectedPermIds([...ELEVATED_ALL_PERMISSION_IDS]);
    } else {
      setEnrollDeviceOwner(false);
      setExemptDoze(true);
      setBindA11y(false);
      setSelectedPermIds([...ELEVATED_ONLY_PERMISSION_IDS]);
    }
  };

  const handleAuditDevice = async () => {
    setIsBusy(true);
    setStatusBanner(null);
    try {
      const report = await auditDeviceElevatedPermissions(pkgName, executeLiveAdbShell);
      setAuditReport(report);
      if (!report.ok) {
        setStatusBanner({
          ok: false,
          message: report.error || 'No connected Android device found for live privilege audit.',
        });
      } else {
        setStatusBanner({
          ok: true,
          message: `Audited ${report.packageName} via ${report.transport}: ${report.grantedCount}/${report.totalCount} elevated privileges active (${report.shellIdentity}).`,
        });
        onLogTelemetry?.(
          'info',
          `Live privilege audit on ${report.packageName}: ${report.grantedCount}/${report.totalCount} active (${report.shellIdentity}).`
        );
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleGrantStackNow = async () => {
    setIsBusy(true);
    setStatusBanner(null);
    setRunResults([]);
    try {
      const execution = await executeElevatedPermissionStack(currentPlan, executeLiveAdbShell);
      setRunResults(execution.results);
      if (execution.succeeded === 0) {
        const firstErr = execution.results[0]?.output || 'Connect an authorized ADB device first.';
        setStatusBanner({
          ok: false,
          message: `Hardware bridge required: ${firstErr}`,
        });
        onLogTelemetry?.('warn', `Elevated grant stack failed: ${firstErr}`);
      } else {
        const msg = `Elevated stack dispatched: ${execution.succeeded} succeeded, ${execution.failed} returned restrictions.`;
        setStatusBanner({
          ok: execution.failed === 0,
          message: msg,
        });
        onLogTelemetry?.('success', msg, previewCommands.slice(0, 3).join(' && '));
        const refreshed = await auditDeviceElevatedPermissions(pkgName, executeLiveAdbShell);
        if (refreshed.ok) setAuditReport(refreshed);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleActivateBrowserElevated = async () => {
    setIsBusy(true);
    try {
      const res = await activateElevatedBrowserCapabilities();
      setBrowserCaps(res.state);
      setBrowserNotes(res.notes);
      onLogTelemetry?.(
        'success',
        `Activated elevated browser session capabilities (${res.notes.length} checks).`
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleReleaseWakeLock = async () => {
    await releaseElevatedWakeLock();
    const updated = await inspectElevatedBrowserCapabilities();
    setBrowserCaps(updated);
    setBrowserNotes(['Screen Wake Lock released cleanly.']);
  };

  const handleAuditWindowsUac = async () => {
    setUacBusy(true);
    setUacActionNote(null);
    const auditCmd = buildWindowsUacAuditCommand();
    try {
      const res = await unifiedConsoleBridge.executeCommand(auditCmd, {
        preferredPlane: 'host',
        hostConfig: loadHostBridgeConfig(),
      });
      const parsed = parseWindowsUacAuditOutput(res.output);
      setUacReport(parsed);
      setUacActionNote({
        ok: parsed.ok,
        message: parsed.ok
          ? `Windows UAC Audit (${parsed.hostname} · ${parsed.username}): ${parsed.integrityLevel} Integrity · ${parsed.consentBehaviorLabel}`
          : parsed.error || 'Could not audit Windows UAC posture.',
      });
      onLogTelemetry?.(
        parsed.ok ? 'info' : 'warn',
        parsed.ok
          ? `Windows UAC posture: ${parsed.integrityLevel} integrity (Admin=${parsed.isElevatedAdmin}, EnableLUA=${parsed.enableLua ?? 'null'}).`
          : parsed.error || 'Windows UAC audit unavailable.'
      );
    } finally {
      setUacBusy(false);
    }
  };

  const handleTriggerWindowsUac = async (
    action: 'usb_policy' | 'elevated_shell' | 'host_bridge_elevated'
  ) => {
    setUacBusy(true);
    setUacActionNote(null);
    const consentCmd = buildWindowsUacConsentCommand(action, origin);
    try {
      const res = await unifiedConsoleBridge.executeCommand(consentCmd, {
        preferredPlane: 'host',
        hostConfig: loadHostBridgeConfig(),
      });
      if (!res.ok) {
        setUacActionNote({
          ok: false,
          message:
            res.output ||
            'Windows Host Bridge offline or non-Windows host. Download Install-PowerStage-UAC-SelfElevate.ps1 below to trigger UAC locally.',
        });
        onLogTelemetry?.('warn', `Windows UAC -Verb RunAs dispatch failed: ${res.output}`);
      } else {
        const label =
          action === 'usb_policy'
            ? 'Windows UAC Consent prompt (-Verb RunAs) completed for Chrome/Edge USB policy & powercfg.'
            : action === 'host_bridge_elevated'
              ? 'Opened High-Integrity Elevated PowerShell prompt (-Verb RunAs) for Host Bridge.'
              : 'Opened High-Integrity Administrator PowerShell prompt via official UAC Consent.';
        setUacActionNote({ ok: true, message: label });
        onLogTelemetry?.('success', label, 'Start-Process powershell.exe -Verb RunAs');
        const reaudit = await unifiedConsoleBridge.executeCommand(buildWindowsUacAuditCommand(), {
          preferredPlane: 'host',
          hostConfig: loadHostBridgeConfig(),
        });
        const parsed = parseWindowsUacAuditOutput(reaudit.output);
        if (parsed.ok) setUacReport(parsed);
      }
    } finally {
      setUacBusy(false);
    }
  };

  const handleToggleLegacyFlag = (flag: WindowsCompatFlag) => {
    setLegacyCompatFlags((prev) =>
      prev.includes(flag) ? prev.filter((f) => f !== flag) : [...prev, flag]
    );
  };

  const handleRunWindowsShortcut = async (label: string, psCommand: string) => {
    setShortcutBusy(true);
    setShortcutActionNote(null);
    try {
      const res = await unifiedConsoleBridge.executeCommand(psCommand, {
        preferredPlane: 'powershell',
        hostConfig: loadHostBridgeConfig(),
      });
      if (!res.ok) {
        setShortcutActionNote({
          ok: false,
          message:
            res.output ||
            `Host Bridge offline or non-Windows host. Copy the ${label} PowerShell snippet to run locally.`,
        });
        onLogTelemetry?.('warn', `Windows shortcut (${label}) failed: ${res.output}`);
      } else {
        setShortcutActionNote({
          ok: true,
          message: `${label}: ${res.output || 'Executed cleanly in PowerShell.'}`,
        });
        onLogTelemetry?.('success', `Executed Windows shortcut: ${label}`, psCommand);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setShortcutActionNote({ ok: false, message: msg });
    } finally {
      setShortcutBusy(false);
    }
  };

  const elevatedPerms = ENTERPRISE_GRANTABLE_PERMISSIONS.filter((p) => p.tier === 'elevated');
  const standardPerms = ENTERPRISE_GRANTABLE_PERMISSIONS.filter((p) => p.tier === 'standard');
  const activeHostScript = hostScripts[hostOs];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Elevated Permissions Control Center"
    >
      <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-emerald-600/10 dark:bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                Elevated Permissions Control Center
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Grant official Android Enterprise DPC / ADB / AppOps privileges, browser hardware permissions, and host USB policies.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Elevated Permissions Control Center"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 px-5 pt-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          {(
            [
              { id: 'android' as const, label: 'Android DPC & ADB Grants', Icon: Smartphone },
              { id: 'browser' as const, label: 'Browser & Hardware Policy', Icon: Zap },
              { id: 'workstation' as const, label: 'Workstation Admin Elevation', Icon: Laptop },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`px-3.5 py-2 rounded-t-lg text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/30'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {activeTab === 'android' && (
            <div className="space-y-4">
              {/* Presets & Live Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 mr-1">
                    Elevation Preset:
                  </span>
                  <button
                    type="button"
                    onClick={() => applyPreset('full_owner')}
                    className="px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer hover:bg-emerald-700"
                  >
                    Full Enterprise Stack (DPC + All 17)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('elevated_adb')}
                    className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-[11px] font-semibold cursor-pointer hover:border-blue-500"
                  >
                    Elevated ADB (No Wipe)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('elevated_only')}
                    className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-[11px] font-semibold cursor-pointer hover:border-blue-500"
                  >
                    Protected Grants Only
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleAuditDevice()}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                    <span>Audit Connected Device</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleGrantStackNow()}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Grant Elevated Stack ({previewCommands.length} cmds)</span>
                  </button>
                </div>
              </div>

              {statusBanner && (
                <div
                  className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                    statusBanner.ok
                      ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                      : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  {statusBanner.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <span className="font-mono break-words">{statusBanner.message}</span>
                </div>
              )}

              {/* Target Package & Authority Flags */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Target Android Package
                  </label>
                  <input
                    type="text"
                    value={pkgName}
                    onChange={(e) => setPkgName(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Device Admin / DPC Receiver
                  </label>
                  <input
                    type="text"
                    value={adminComponent}
                    onChange={(e) => setAdminComponent(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enrollDeviceOwner}
                    onChange={(e) => setEnrollDeviceOwner(e.target.checked)}
                  />
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Device Owner (dpm)
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Full MDM authority (falls back to Active Admin if unchecked)
                    </div>
                  </div>
                </label>

                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exemptDoze}
                    onChange={(e) => setExemptDoze(e.target.checked)}
                  />
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Doze / Battery Exempt
                    </div>
                    <div className="text-[10px] text-slate-500">
                      dumpsys deviceidle whitelist +pkg
                    </div>
                  </div>
                </label>

                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bindA11y}
                    onChange={(e) => setBindA11y(e.target.checked)}
                  />
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Bind Accessibility Service
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Enables unattended OOBE navigation
                    </div>
                  </div>
                </label>
              </div>

              {/* Elevated Protected Permissions Matrix */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Elevated Protected &amp; AppOps Permissions ({elevatedPerms.filter((p) => selectedPermIds.includes(p.id)).length}/{elevatedPerms.length})
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    pm grant · appops set
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {elevatedPerms.map((perm) => {
                    const active = selectedPermIds.includes(perm.id);
                    const auditItem = auditReport?.items.find((i) => i.id === perm.id);
                    return (
                      <button
                        key={perm.id}
                        type="button"
                        title={perm.description}
                        onClick={() =>
                          setSelectedPermIds((prev) =>
                            prev.includes(perm.id)
                              ? prev.filter((id) => id !== perm.id)
                              : [...prev, perm.id]
                          )
                        }
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-mono cursor-pointer transition-colors ${
                          active
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {auditItem?.granted ? '● ' : active ? '✓ ' : '+ '}
                        {perm.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Standard Runtime Permissions */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Hardware Runtime Permissions ({standardPerms.filter((p) => selectedPermIds.includes(p.id)).length}/{standardPerms.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {standardPerms.map((perm) => {
                    const active = selectedPermIds.includes(perm.id);
                    const auditItem = auditReport?.items.find((i) => i.id === perm.id);
                    return (
                      <button
                        key={perm.id}
                        type="button"
                        title={perm.description}
                        onClick={() =>
                          setSelectedPermIds((prev) =>
                            prev.includes(perm.id)
                              ? prev.filter((id) => id !== perm.id)
                              : [...prev, perm.id]
                          )
                        }
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-mono cursor-pointer transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {auditItem?.granted ? '● ' : active ? '✓ ' : '+ '}
                        {perm.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live Audit Breakdown */}
              {auditReport?.ok && (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      Live Device Privilege Audit ({auditReport.grantedCount}/{auditReport.totalCount} Active)
                    </span>
                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {auditReport.shellIdentity} · {auditReport.transport}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono">
                    {auditReport.items.slice(0, 8).map((item) => (
                      <div
                        key={item.id}
                        className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2"
                      >
                        <span className="truncate text-slate-800 dark:text-slate-200">
                          {item.label}
                        </span>
                        <span
                          className={`shrink-0 font-bold ${
                            item.granted
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {item.granted ? 'GRANTED' : 'MISSING'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Live Command Execution Output */}
              {runResults.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    Live Execution Output ({runResults.length} commands)
                  </div>
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-[11px] font-mono bg-white dark:bg-slate-900">
                    {runResults.map((r, idx) => (
                      <div key={idx} className="px-3.5 py-1.5 flex items-start justify-between gap-2">
                        <span className="text-slate-800 dark:text-slate-200 break-all">
                          $ adb shell {r.command}
                        </span>
                        <span
                          className={`shrink-0 font-bold ${
                            r.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'
                          }`}
                        >
                          {r.ok ? 'OK' : r.output.slice(0, 48)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Generated ADB Command Preview */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5" />
                    <span>Generated ADB Elevation Script ({previewCommands.length} commands)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        previewCommands.map((c) => `adb shell ${c}`).join('\n'),
                        'adb_preview'
                      )
                    }
                    className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === 'adb_preview' ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedId === 'adb_preview' ? 'Copied' : 'Copy Commands'}</span>
                  </button>
                </div>
                <pre className="p-3 text-[11px] font-mono bg-slate-950 text-emerald-300 overflow-x-auto max-h-36 leading-relaxed">
                  {previewCommands.map((c) => `adb shell ${c}`).join('\n')}
                </pre>
              </div>
            </div>
          )}

          {activeTab === 'browser' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Browser Hardware &amp; Unattended Session Permissions
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Request Persistent Storage (protects staging logs/manifests), Screen Wake Lock (prevents sleep during batch runs), and Desktop Alerts.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleActivateBrowserElevated()}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>Activate Elevated Browser Mode</span>
                  </button>
                  {browserCaps?.wakeLockActive && (
                    <button
                      type="button"
                      onClick={() => void handleReleaseWakeLock()}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold cursor-pointer"
                    >
                      Release Wake Lock
                    </button>
                  )}
                </div>
              </div>

              {browserNotes.length > 0 && (
                <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
                  {browserNotes.map((n, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{n}</span>
                    </div>
                  ))}
                </div>
              )}

              {browserCaps && (
                <>
                  {browserCaps.policy.isEmbedded && browserCaps.policy.restrictedApis.length > 0 && (
                    <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex items-start gap-2">
                        <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          Running inside an embedded frame restricts{' '}
                          <strong>{browserCaps.policy.restrictedApis.join(', ')}</strong>. Open in a standalone Chrome/Edge tab for full direct hardware access.
                        </span>
                      </div>
                      {browserCaps.policy.standaloneUrl && (
                        <a
                          href={browserCaps.policy.standaloneUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open Standalone Tab</span>
                        </a>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                    {[
                      { label: 'WebUSB (ADB / Fastboot)', ok: browserCaps.policy.usbAllowed, value: browserCaps.policy.usbAllowed ? 'Allowed' : 'Restricted' },
                      { label: 'WebSerial (UART / AT)', ok: browserCaps.policy.serialAllowed, value: browserCaps.policy.serialAllowed ? 'Allowed' : 'Restricted' },
                      { label: 'WebHID (Hardware Keys)', ok: browserCaps.policy.hidAllowed, value: browserCaps.policy.hidAllowed ? 'Allowed' : 'Restricted' },
                      { label: 'WebBluetooth (BLE)', ok: browserCaps.policy.bluetoothAllowed, value: browserCaps.policy.bluetoothAllowed ? 'Allowed' : 'Restricted' },
                      { label: 'Camera (QR / Barcode)', ok: browserCaps.policy.cameraAllowed, value: browserCaps.policy.cameraAllowed ? 'Allowed' : 'Restricted' },
                      { label: 'Microphone (Acoustic)', ok: browserCaps.policy.microphoneAllowed, value: browserCaps.policy.microphoneAllowed ? 'Allowed' : 'Restricted' },
                      {
                        label: 'Persistent Storage',
                        ok: browserCaps.persistentStorage === 'granted',
                        value: browserCaps.persistentStorage,
                      },
                      {
                        label: 'Screen Wake Lock',
                        ok: browserCaps.wakeLockActive,
                        value: browserCaps.wakeLockActive
                          ? 'Active'
                          : browserCaps.wakeLockSupported
                            ? 'Ready'
                            : 'Unsupported',
                      },
                      {
                        label: 'Desktop Alerts',
                        ok: browserCaps.notifications === 'granted',
                        value: browserCaps.notifications,
                      },
                    ].map((cap) => (
                      <div
                        key={cap.label}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-center justify-between gap-2"
                      >
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {cap.label}
                        </span>
                        <span
                          className={`font-mono text-[11px] font-bold uppercase shrink-0 ${
                            cap.ok
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {cap.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'workstation' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'windows' as const, label: 'Windows (UAC & Admin PowerShell)' },
                      { id: 'linux' as const, label: 'Linux (sudo udev + Policy)' },
                      { id: 'macos' as const, label: 'macOS (Admin Chrome Policy)' },
                    ] as const
                  ).map((os) => (
                    <button
                      key={os.id}
                      type="button"
                      onClick={() => setHostOs(os.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                        hostOs === os.id
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {os.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyText(activeHostScript.content, `host_${hostOs}_${winScriptMode}`)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === `host_${hostOs}_${winScriptMode}` ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedId === `host_${hostOs}_${winScriptMode}` ? 'Copied' : 'Copy Script'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        activeHostScript.content,
                        activeHostScript.filename,
                        activeHostScript.mime
                      )
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download {activeHostScript.filename}</span>
                  </button>
                </div>
              </div>

              {hostOs === 'windows' && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                        Windows UAC (User Account Control) & Token Integrity
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Inspect live Medium vs High integrity level, <code className="font-mono">EnableLUA</code> policy, and trigger official Windows UAC Consent (<code className="font-mono">-Verb RunAs</code>) via Host Bridge.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={uacBusy}
                        onClick={() => void handleAuditWindowsUac()}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${uacBusy ? 'animate-spin' : ''}`} />
                        <span>Audit Host UAC</span>
                      </button>
                      <button
                        type="button"
                        disabled={uacBusy}
                        onClick={() => void handleTriggerWindowsUac('usb_policy')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Request UAC Consent (-Verb RunAs)</span>
                      </button>
                      <button
                        type="button"
                        disabled={uacBusy}
                        onClick={() => void handleTriggerWindowsUac('elevated_shell')}
                        className="px-3 py-1.5 rounded-lg border border-blue-600/40 bg-blue-600/10 text-blue-700 dark:text-blue-300 hover:bg-blue-600/20 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Terminal className="w-3.5 h-3.5" />
                        <span>Elevated Admin Shell</span>
                      </button>
                    </div>
                  </div>

                  {uacActionNote && (
                    <div
                      className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                        uacActionNote.ok
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                          : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      {uacActionNote.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <span>{uacActionNote.message}</span>
                    </div>
                  )}

                  {uacReport && uacReport.ok && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                        <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">
                            Token Integrity
                          </div>
                          <div
                            className={`font-mono font-bold mt-0.5 ${
                              uacReport.integrityLevel === 'High' ||
                              uacReport.integrityLevel === 'System'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {uacReport.integrityLevel}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">
                            Administrator Role
                          </div>
                          <div className="font-mono font-bold mt-0.5 text-slate-900 dark:text-slate-100">
                            {uacReport.isElevatedAdmin ? 'Elevated Admin' : 'Standard Filtered'}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">
                            EnableLUA / Desktop
                          </div>
                          <div className="font-mono font-bold mt-0.5 text-slate-900 dark:text-slate-100">
                            {uacReport.enableLua ?? 'null'} ·{' '}
                            {uacReport.promptOnSecureDesktop === 1 ? 'Secure Desktop' : 'Standard'}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">
                            Consent Behavior
                          </div>
                          <div className="font-mono font-bold mt-0.5 text-slate-900 dark:text-slate-100 truncate">
                            Level {uacReport.consentPromptBehaviorAdmin ?? '?'}
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        {uacReport.recommendation}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      PowerShell Launcher Mode:
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setWinScriptMode('uac_self_elevate')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                          winScriptMode === 'uac_self_elevate'
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        Auto UAC Consent (-Verb RunAs)
                      </button>
                      <button
                        type="button"
                        onClick={() => setWinScriptMode('direct_admin')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                          winScriptMode === 'direct_admin'
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        Direct #Requires Admin
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {hostOs === 'windows' && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                        Windows Shortcuts, OOBE Provisioning, WoW64 &amp; Legacy Mode
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Create <code className="font-mono">{WINDOWS_GOD_MODE_FOLDER_NAME}</code>, launch classic Run utilities (<code className="font-mono">cleanmgr</code>, <code className="font-mono">charmap</code>, <code className="font-mono">changepk</code>, <code className="font-mono">psr</code>), inspect WoW64 (<code className="font-mono">SysWOW64</code> vs <code className="font-mono">System32</code>), trigger Audit Mode (<code className="font-mono">sysprep.exe</code>), or configure Windows Legacy Mode layers via PowerShell.
                      </p>
                    </div>
                  </div>

                  {shortcutActionNote && (
                    <div
                      className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                        shortcutActionNote.ok
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                          : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      {shortcutActionNote.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <span className="font-mono break-all">{shortcutActionNote.message}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {WINDOWS_HOST_SHORTCUTS.map((sc) => (
                      <div
                        key={sc.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {sc.label}
                            </span>
                            <code className="text-[10px] font-mono text-blue-600 dark:text-blue-400 truncate max-w-[140px]">
                              {sc.commandToken}
                            </code>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                            {sc.description}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            disabled={shortcutBusy}
                            onClick={() => void handleRunWindowsShortcut(sc.label, sc.powershellScript)}
                            className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            <span>Run via PS</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText(sc.powershellScript, sc.id)}
                            className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedId === sc.id ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedId === sc.id ? 'Copied' : 'Copy PS'}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Legacy Mode Compatibility Configurator */}
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Legacy Mode Compatibility Configurator
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">
                          Run an executable in a compatibility state mimicking older Windows behavior or dependencies via <code className="font-mono">AppCompatFlags\Layers</code>.
                        </p>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={legacyTargetExe}
                      onChange={(e) => setLegacyTargetExe(e.target.value)}
                      placeholder="C:\Program Files (x86)\VendorTools\LegacyFlasher.exe"
                      aria-label="Target executable path for Legacy Mode"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                    />

                    <div className="flex flex-wrap items-center gap-1.5">
                      {WINDOWS_COMPAT_FLAG_OPTIONS.map((opt) => {
                        const active = legacyCompatFlags.includes(opt.flag);
                        return (
                          <button
                            key={opt.flag}
                            type="button"
                            onClick={() => handleToggleLegacyFlag(opt.flag)}
                            title={opt.summary}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                              active
                                ? 'border-blue-600 bg-blue-600 text-white'
                                : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {opt.label} ({opt.flag})
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={shortcutBusy || !legacyTargetExe.trim()}
                        onClick={() => {
                          const cmd = buildLegacyCompatApplyCommand(
                            legacyTargetExe,
                            legacyCompatFlags,
                            { registerInRegistry: true }
                          );
                          void handleRunWindowsShortcut('Register Legacy Mode Layer', cmd);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Save Legacy Layer (HKCU)</span>
                      </button>
                      <button
                        type="button"
                        disabled={shortcutBusy || !legacyTargetExe.trim()}
                        onClick={() => {
                          const cmd = buildLegacyCompatApplyCommand(
                            legacyTargetExe,
                            legacyCompatFlags,
                            { registerInRegistry: false }
                          );
                          void handleRunWindowsShortcut('Launch Session in Legacy Mode', cmd);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-blue-600/40 bg-blue-600/10 text-blue-700 dark:text-blue-300 hover:bg-blue-600/20 disabled:opacity-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Launch One-Shot (__COMPAT_LAYER)</span>
                      </button>
                    </div>
                  </div>

                  {/* Unattend.xml Answer File Builder */}
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Unattend.xml Answer File Builder (Windows Setup &amp; RunSynchronous)
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">
                          Generates <code className="font-mono">autounattend.xml</code> to inject a local Administrator account, automate OOBE prompts, and run pre-login <code className="font-mono">RunSynchronous</code> commands under <code className="font-mono">SYSTEM</code>.
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              buildWindowsUnattendXml({
                                localAdminUser: unattendAdminUser,
                                runSyncCommand: unattendRunSyncCmd,
                                skipOobeScreens: unattendSkipOobe,
                                enableOfflineOobe: unattendOfflineNro,
                              }),
                              'unattend_xml'
                            )
                          }
                          className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedId === 'unattend_xml' ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === 'unattend_xml' ? 'Copied' : 'Copy XML'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadBlob(
                              buildWindowsUnattendXml({
                                localAdminUser: unattendAdminUser,
                                runSyncCommand: unattendRunSyncCmd,
                                skipOobeScreens: unattendSkipOobe,
                                enableOfflineOobe: unattendOfflineNro,
                              }),
                              'autounattend.xml',
                              'application/xml'
                            )
                          }
                          className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>Download autounattend.xml</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={unattendAdminUser}
                        onChange={(e) => setUnattendAdminUser(e.target.value)}
                        placeholder="Local Admin username (PowerStageAdmin)"
                        aria-label="Unattend local administrator account"
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                      />
                      <input
                        type="text"
                        value={unattendRunSyncCmd}
                        onChange={(e) => setUnattendRunSyncCmd(e.target.value)}
                        placeholder="SYSTEM RunSynchronous command"
                        aria-label="Unattend RunSynchronous command"
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-700 dark:text-slate-300">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={unattendSkipOobe}
                          onChange={(e) => setUnattendSkipOobe(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <span>Skip Interactive OOBE UI Screens</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={unattendOfflineNro}
                          onChange={(e) => setUnattendOfflineNro(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <span>Include Offline Local Account NRO Entry</span>
                      </label>
                    </div>
                  </div>

                  {/* NTFS Alternate Data Streams (ADS / Zone.Identifier) & DSE Signing Audit */}
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        NTFS Alternate Data Streams (Zone.Identifier) &amp; DSE Driver Signing
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        Inspect NTFS metadata streams (<code className="font-mono">-Stream *</code>) or <code className="font-mono">Zone.Identifier</code> Mark-of-the-Web tags on local files, and audit Boot Configuration Data Driver Signature Enforcement posture.
                      </p>
                    </div>

                    <input
                      type="text"
                      value={adsTargetFile}
                      onChange={(e) => setAdsTargetFile(e.target.value)}
                      placeholder="C:\Users\Public\Downloads\tool.exe"
                      aria-label="Target file path for NTFS Alternate Data Streams audit"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={shortcutBusy || !adsTargetFile.trim()}
                        onClick={() => {
                          const cmd = buildNtfsAdsInspectCommand(adsTargetFile, {
                            removeZoneIdentifier: false,
                          });
                          void handleRunWindowsShortcut('Inspect NTFS Alternate Streams', cmd);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>Inspect NTFS Streams</span>
                      </button>
                      <button
                        type="button"
                        disabled={shortcutBusy || !adsTargetFile.trim()}
                        onClick={() => {
                          const cmd = buildNtfsAdsInspectCommand(adsTargetFile, {
                            removeZoneIdentifier: true,
                          });
                          void handleRunWindowsShortcut('Unblock Zone.Identifier', cmd);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Unblock Mark-of-the-Web</span>
                      </button>
                      <button
                        type="button"
                        disabled={shortcutBusy}
                        onClick={() => {
                          const cmd = buildDseTestSigningCommand('audit');
                          void handleRunWindowsShortcut('Audit DSE Test Signing (BCD)', cmd);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-blue-600/40 bg-blue-600/10 text-blue-700 dark:text-blue-300 hover:bg-blue-600/20 disabled:opacity-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Audit BCD Driver Signing</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/20 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2">
                <Lock className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <span>
                  Installs the official Chromium <code className="font-mono">UsbAllowDevicesForUrls</code> enterprise policy for{' '}
                  <code className="font-mono">{origin}</code> (plus Linux <code className="font-mono">udev</code> rules or Windows USB power optimization) so Chrome/Edge auto-claims connected phones with zero popup dialogs.
                </span>
              </div>

              <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-72 leading-relaxed">
                {activeHostScript.content}
              </pre>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400 font-mono truncate">
            Official Android Enterprise DPC · ADB · AppOps · W3C Permissions-Policy
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
