/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { CustomWizardTarget, WizardExitTriggerConfig } from '../types';
import { DEFAULT_WIZARD_TARGETS } from '../utils/customWizardTargets';

export type SetupExitActionMode = 'home_only' | 'provision_and_home' | 'disable_and_home';

export interface SetupExitBehaviorConfig {
  actionMode: SetupExitActionMode;
  includeSecondaryPackages: boolean;
  bootDelaySeconds: number;
}

const BEHAVIOR_STORAGE_KEY = 'powerstage_setup_exit_behavior_v1';

const DEFAULT_BEHAVIOR: SetupExitBehaviorConfig = {
  actionMode: 'home_only',
  includeSecondaryPackages: true,
  bootDelaySeconds: 0,
};

function loadBehaviorConfig(): SetupExitBehaviorConfig {
  if (typeof window === 'undefined') return DEFAULT_BEHAVIOR;
  try {
    const raw = localStorage.getItem(BEHAVIOR_STORAGE_KEY);
    if (!raw) return DEFAULT_BEHAVIOR;
    const parsed = JSON.parse(raw);
    return {
      actionMode:
        parsed.actionMode === 'provision_and_home' || parsed.actionMode === 'disable_and_home'
          ? parsed.actionMode
          : 'home_only',
      includeSecondaryPackages: parsed.includeSecondaryPackages !== false,
      bootDelaySeconds: Number.isFinite(Number(parsed.bootDelaySeconds))
        ? Number(parsed.bootDelaySeconds)
        : 0,
    };
  } catch {
    return DEFAULT_BEHAVIOR;
  }
}

function saveBehaviorConfig(cfg: SetupExitBehaviorConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(BEHAVIOR_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota failures
  }
}

interface SetupExitSettingsViewProps {
  autoExitEnabled: boolean;
  onToggleAutoExit: (enabled: boolean) => void;
  targets: CustomWizardTarget[];
  onUpdateTargets: (targets: CustomWizardTarget[]) => void;
  triggerConfig: WizardExitTriggerConfig;
  onUpdateTriggerConfig: (config: WizardExitTriggerConfig) => void;
  onLogTelemetry?: (level: 'info' | 'action' | 'success' | 'warn', message: string, command?: string) => void;
}

export const SetupExitSettingsView: React.FC<SetupExitSettingsViewProps> = ({
  autoExitEnabled,
  onToggleAutoExit,
  targets,
  onUpdateTargets,
  triggerConfig,
  onUpdateTriggerConfig,
  onLogTelemetry,
}) => {
  const [behavior, setBehavior] = useState<SetupExitBehaviorConfig>(() => loadBehaviorConfig());
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused'>('all');

  const [pkgInput, setPkgInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [vendorInput, setVendorInput] = useState('');

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [syncFormat, setSyncFormat] = useState<'linux_adb' | 'agent_json'>('linux_adb');
  const [showSyncPanel, setShowSyncPanel] = useState(false);

  const updateBehavior = (patch: Partial<SetupExitBehaviorConfig>) => {
    const next = { ...behavior, ...patch };
    setBehavior(next);
    saveBehaviorConfig(next);
  };

  const activeTargets = useMemo(() => targets.filter((t) => t.isEnabled), [targets]);

  const allActivePackageNames = useMemo(() => {
    const set = new Set<string>();
    for (const t of activeTargets) {
      if (t.packageName.trim()) set.add(t.packageName.trim());
      if (behavior.includeSecondaryPackages && t.secondaryPackages) {
        for (const sec of t.secondaryPackages) {
          if (sec.trim()) set.add(sec.trim());
        }
      }
    }
    return Array.from(set);
  }, [activeTargets, behavior.includeSecondaryPackages]);

  const filteredTargets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return targets.filter((t) => {
      if (statusFilter === 'active' && !t.isEnabled) return false;
      if (statusFilter === 'paused' && t.isEnabled) return false;
      if (!q) return true;
      const inSecondary = (t.secondaryPackages || []).some((s) => s.toLowerCase().includes(q));
      return (
        t.packageName.toLowerCase().includes(q) ||
        t.friendlyName.toLowerCase().includes(q) ||
        t.manufacturer.toLowerCase().includes(q) ||
        inSecondary
      );
    });
  }, [targets, searchQuery, statusFilter]);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  const handleAddPackage = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPkg = pkgInput.trim();
    if (!cleanPkg) return;

    const newTarget: CustomWizardTarget = {
      id: `pkg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      packageName: cleanPkg,
      friendlyName: labelInput.trim() || cleanPkg,
      manufacturer: vendorInput.trim() || 'Custom',
      isEnabled: true,
      isDefault: false,
      addedAt: new Date().toISOString(),
    };

    onUpdateTargets([newTarget, ...targets]);
    onLogTelemetry?.('info', `Added setup package to monitor list: ${cleanPkg}`);
    setPkgInput('');
    setLabelInput('');
    setVendorInput('');
  };

  const handleToggleTarget = (id: string) => {
    const next = targets.map((t) => (t.id === id ? { ...t, isEnabled: !t.isEnabled } : t));
    onUpdateTargets(next);
  };

  const handleRemoveTarget = (id: string) => {
    const removed = targets.find((t) => t.id === id);
    onUpdateTargets(targets.filter((t) => t.id !== id));
    if (removed) {
      onLogTelemetry?.('info', `Removed package from setup monitor list: ${removed.packageName}`);
    }
  };

  const handleSetAllEnabled = (enabled: boolean) => {
    onUpdateTargets(targets.map((t) => ({ ...t, isEnabled: enabled })));
  };

  const handleRestoreDefaults = () => {
    onUpdateTargets(DEFAULT_WIZARD_TARGETS.map((t) => ({ ...t })));
    updateBehavior(DEFAULT_BEHAVIOR);
    onLogTelemetry?.('info', 'Restored default monitored setup wizard package list.');
  };

  const agentConfigJson = useMemo(
    () =>
      JSON.stringify(
        {
          autoExitEnabled,
          actionMode: behavior.actionMode,
          autoHomeOnExit: triggerConfig.autoHomeOnExit,
          bootDelaySeconds: behavior.bootDelaySeconds,
          includeSecondaryPackages: behavior.includeSecondaryPackages,
          monitoredPackages: allActivePackageNames,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
    [autoExitEnabled, behavior, triggerConfig.autoHomeOnExit, allActivePackageNames]
  );

  const linuxAdbWatcherScript = useMemo(() => {
    const pkgList = allActivePackageNames.map((p) => `  "${p}"`).join('\n');
    const actionBlock =
      behavior.actionMode === 'disable_and_home'
        ? `      adb shell pm disable-user --user 0 "$pkg" >/dev/null 2>&1 || true\n      adb shell input keyevent KEYCODE_HOME`
        : behavior.actionMode === 'provision_and_home'
          ? `      adb shell settings put global device_provisioned 1\n      adb shell settings put secure user_setup_complete 1\n      adb shell input keyevent KEYCODE_HOME`
          : `      adb shell input keyevent KEYCODE_HOME`;

    const delayLine =
      behavior.bootDelaySeconds > 0 ? `sleep ${behavior.bootDelaySeconds}\n` : '';

    return `#!/usr/bin/env bash
# PowerStage Pro — Linux ADB Setup Wizard Monitor
# Auto-exit: ${autoExitEnabled ? 'ENABLED' : 'DISABLED'} | Action: ${behavior.actionMode}
set -euo pipefail

AUTO_EXIT=${autoExitEnabled ? '1' : '0'}
PACKAGES=(
${pkgList || '  # (no active packages selected)'}
)

if [ "$AUTO_EXIT" -ne 1 ]; then
  echo "Automatic setup exit is disabled in settings."
  exit 0
fi

adb wait-for-device
${delayLine}while true; do
  top_pkg="$(adb shell dumpsys window 2>/dev/null | grep -m1 -E 'mCurrentFocus|mFocusedApp' || true)"
  for pkg in "\${PACKAGES[@]}"; do
    if printf '%s' "$top_pkg" | grep -Fq "$pkg"; then
      echo "[setup-exit] Detected $pkg — executing ${behavior.actionMode}"
${actionBlock}
      sleep 1
    fi
  done
  sleep 1
done`;
  }, [allActivePackageNames, autoExitEnabled, behavior.actionMode, behavior.bootDelaySeconds]);

  const handleExportConfig = () => {
    const isJson = !showSyncPanel || syncFormat === 'agent_json';
    const content = isJson ? agentConfigJson : linuxAdbWatcherScript;
    const mime = isJson ? 'application/json' : 'text/x-shellscript';
    const ext = isJson ? 'json' : 'sh';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `powerstage_setup_exit.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Staging &amp; QC / Setup Exit Settings
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Setup Exit Settings
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Toggle automatic setup wizard handling and manage the Android package names monitored on boot.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRestoreDefaults}
            className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            <span>Restore defaults</span>
          </button>
          <button
            type="button"
            onClick={handleExportConfig}
            className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Export config</span>
          </button>
        </div>
      </div>

      <section aria-labelledby="auto-exit-heading" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
        <div className="p-5 flex items-start sm:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 id="auto-exit-heading" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Automatic setup exit
              </h2>
              <span
                className={`text-xs font-medium font-mono tabular-nums ${
                  autoExitEnabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {autoExitEnabled ? 'Enabled' : 'Disabled'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Automatically intercept matching setup wizard activities during device boot and trigger the configured exit action.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={autoExitEnabled}
            aria-label="Toggle automatic setup exit"
            onClick={() => {
              const next = !autoExitEnabled;
              onToggleAutoExit(next);
              onLogTelemetry?.(
                'info',
                `Automatic setup exit ${next ? 'enabled' : 'disabled'} (${allActivePackageNames.length} packages monitored).`
              );
            }}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
              autoExitEnabled ? 'bg-blue-600' : 'bg-slate-200 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                autoExitEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div className={`p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-opacity ${autoExitEnabled ? 'opacity-100' : 'opacity-60'}`}>
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Action on detection</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Choose what happens when a monitored setup package enters the foreground.
            </div>
          </div>

          <div
            role="group"
            aria-label="Action on detection"
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 self-start sm:self-auto"
          >
            {(
              [
                { id: 'home_only', label: 'Home button' },
                { id: 'provision_and_home', label: 'Provision + Home' },
                { id: 'disable_and_home', label: 'Disable + Home' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateBehavior({ actionMode: opt.id })}
                className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  behavior.actionMode === opt.id
                    ? 'bg-white dark:bg-slate-950 text-blue-700 dark:text-blue-400 font-semibold shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className={`p-5 grid grid-cols-1 sm:grid-cols-2 gap-5 transition-opacity ${autoExitEnabled ? 'opacity-100' : 'opacity-60'}`}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <label htmlFor="boot-delay-input" className="text-sm font-medium text-slate-900 dark:text-slate-100 block">
                Boot wait delay (seconds)
              </label>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                0 runs immediately when boot completes.
              </span>
            </div>
            <input
              id="boot-delay-input"
              type="text"
              inputMode="numeric"
              value={String(behavior.bootDelaySeconds)}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                updateBehavior({ bootDelaySeconds: Number.isFinite(parsed) ? parsed : 0 });
              }}
              className="w-20 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-right text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div className="flex items-center justify-between gap-3 sm:pl-5 sm:border-l sm:border-slate-200 dark:sm:border-slate-800">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Monitor secondary packages</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Include OEM companion setup components.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={behavior.includeSecondaryPackages}
              aria-label="Monitor secondary packages"
              onClick={() =>
                updateBehavior({ includeSecondaryPackages: !behavior.includeSecondaryPackages })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
                behavior.includeSecondaryPackages ? 'bg-blue-600' : 'bg-slate-200 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                  behavior.includeSecondaryPackages ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        <div className={`px-5 py-4 flex items-center justify-between gap-4 transition-opacity ${autoExitEnabled ? 'opacity-100' : 'opacity-60'}`}>
          <div>
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Return to Home launcher after setup exit</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Broadcast <span className="font-mono text-slate-700 dark:text-slate-300">CATEGORY_HOME</span> immediately after dismissing a detected wizard.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={triggerConfig.autoHomeOnExit}
            aria-label="Return to Home launcher after setup exit"
            onClick={() =>
              onUpdateTriggerConfig({
                ...triggerConfig,
                autoHomeOnExit: !triggerConfig.autoHomeOnExit,
              })
            }
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
              triggerConfig.autoHomeOnExit ? 'bg-blue-600' : 'bg-slate-200 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                triggerConfig.autoHomeOnExit ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </section>

      <section aria-labelledby="monitored-packages-heading" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-baseline gap-2.5">
              <h2 id="monitored-packages-heading" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Monitored Setup Packages
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {activeTargets.length} of {targets.length} active · {allActivePackageNames.length} total IDs
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Package names watched by the accessibility service and Linux ADB monitor for setup wizard activities.
            </p>
          </div>

          <div className="flex items-center gap-3 text-xs shrink-0">
            <button
              type="button"
              onClick={() => handleSetAllEnabled(true)}
              className="font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 cursor-pointer whitespace-nowrap"
            >
              Enable all
            </button>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => handleSetAllEnabled(false)}
              className="font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer whitespace-nowrap"
            >
              Pause all
            </button>
          </div>
        </div>

        <form
          onSubmit={handleAddPackage}
          className="px-5 py-3.5 bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row items-stretch md:items-center gap-2.5"
        >
          <input
            type="text"
            value={pkgInput}
            onChange={(e) => setPkgInput(e.target.value)}
            placeholder="com.vendor.setupwizard"
            aria-label="Package name to monitor"
            className="flex-[2] min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
          <input
            type="text"
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder="Label (optional)"
            aria-label="Friendly label"
            className="flex-1 min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
          <input
            type="text"
            value={vendorInput}
            onChange={(e) => setVendorInput(e.target.value)}
            placeholder="Vendor (optional)"
            aria-label="Manufacturer or vendor"
            className="md:w-36 min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
          <button
            type="submit"
            className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add package</span>
          </button>
        </form>

        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter packages, labels, or vendors…"
              aria-label="Filter monitored packages"
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div
            role="group"
            aria-label="Filter packages by status"
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 self-start sm:self-auto"
          >
            {(
              [
                { id: 'all', label: `All (${targets.length})` },
                { id: 'active', label: `Active (${activeTargets.length})` },
                { id: 'paused', label: `Paused (${targets.length - activeTargets.length})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-medium font-mono tabular-nums cursor-pointer transition-colors whitespace-nowrap ${
                  statusFilter === f.id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-semibold shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredTargets.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-3">
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {targets.length === 0
                ? 'No setup wizard packages in your monitor list'
                : 'No packages match your current filter'}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {targets.length === 0
                ? 'Add a package name above or restore the default OEM setup wizard targets.'
                : 'Adjust your search query or switch the status filter back to All.'}
            </p>
            <div>
              {targets.length === 0 ? (
                <button
                  type="button"
                  onClick={handleRestoreDefaults}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Restore default packages
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredTargets.map((target) => {
              const isCopied = copiedId === target.id;
              return (
                <li
                  key={target.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`font-mono text-sm truncate ${
                          target.isEnabled
                            ? 'text-slate-900 dark:text-slate-100 font-medium'
                            : 'text-slate-400 line-through'
                        }`}
                        title={target.packageName}
                      >
                        {target.packageName}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <span className="text-slate-700 dark:text-slate-300 font-medium">{target.friendlyName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{target.manufacturer}</span>
                      {!target.isDefault && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700 dark:text-blue-400 font-medium">Custom</span>
                        </>
                      )}
                      {target.secondaryPackages && target.secondaryPackages.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-full"
                            title={target.secondaryPackages.join(', ')}
                          >
                            +{target.secondaryPackages.length} secondary ({target.secondaryPackages.join(', ')})
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => copyText(target.id, target.packageName)}
                      title={`Copy ${target.packageName}`}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-slate-400" />
                          <span>Copy ID</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={target.isEnabled}
                      aria-label={`Toggle monitoring for ${target.packageName}`}
                      onClick={() => handleToggleTarget(target.id)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
                        target.isEnabled ? 'bg-blue-600' : 'bg-slate-200 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                          target.isEnabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRemoveTarget(target.id)}
                      aria-label={`Remove ${target.packageName}`}
                      title="Remove package from list"
                      className="min-h-[36px] min-w-[36px] p-1.5 rounded-lg border border-transparent hover:border-rose-200 dark:hover:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShowSyncPanel((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Linux ADB &amp; Android Agent Sync
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Generated Bash watcher and JSON payload synced with your {allActivePackageNames.length} active package IDs.
              </div>
            </div>
          </div>
          <span className="text-xs font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0 flex items-center gap-1">
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {showSyncPanel ? 'Hide' : 'View'}
          </span>
        </button>

        {showSyncPanel && (
          <div className="border-t border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Sync output format"
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                <button
                  type="button"
                  onClick={() => setSyncFormat('linux_adb')}
                  className={`min-h-[32px] px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    syncFormat === 'linux_adb'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-semibold shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Linux Bash (ADB)
                </button>
                <button
                  type="button"
                  onClick={() => setSyncFormat('agent_json')}
                  className={`min-h-[32px] px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    syncFormat === 'agent_json'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-semibold shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Agent Config JSON
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  copyText(
                    'sync-snippet',
                    syncFormat === 'linux_adb' ? linuxAdbWatcherScript : agentConfigJson
                  )
                }
                className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiedId === 'sync-snippet' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                    <span>Copy {syncFormat === 'linux_adb' ? 'script' : 'JSON'}</span>
                  </>
                )}
              </button>
            </div>

            <pre className="p-4 rounded-lg bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto max-h-80">
              <code>{syncFormat === 'linux_adb' ? linuxAdbWatcherScript : agentConfigJson}</code>
            </pre>
          </div>
        )}
      </section>
    </div>
  );
};
