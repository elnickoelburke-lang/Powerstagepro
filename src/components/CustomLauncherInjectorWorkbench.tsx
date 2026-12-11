/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Home,
  LayoutGrid,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import {
  LAUNCHER_PRESETS,
  createDefaultLauncherConfig,
  executeCustomLauncherInjection,
  formatComponentName,
  generateBootLauncherDaemonScript,
  generateLightweightLauncherKotlinArtifacts,
  loadLauncherInjectionConfig,
  saveLauncherInjectionConfig,
  serializeLauncherDevicePayload,
  type CustomLauncherInjectionConfig,
  type CustomLauncherInjectionReport,
  type LauncherPresetId,
  type LauncherStageProgress,
} from '../utils/customLauncherInjector';
import { unifiedTransportMesh } from '../utils/unifiedTransportMesh';
import { sharedFileTransferEngine } from '../utils/fileTransferService';

export interface CustomLauncherInjectorWorkbenchProps {
  selectedProfile?: OEMProfile;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
  onInjectionComplete?: (report: CustomLauncherInjectionReport) => void;
}

type CodeTabId = 'bash' | 'powershell' | 'manifest' | 'receiver' | 'activity';

export const CustomLauncherInjectorWorkbench: React.FC<
  CustomLauncherInjectorWorkbenchProps
> = ({ selectedProfile, onLogTelemetry, onInjectionComplete }) => {
  const [config, setConfig] = useState<CustomLauncherInjectionConfig>(() =>
    loadLauncherInjectionConfig()
  );
  const [stagedApkFile, setStagedApkFile] = useState<{
    name: string;
    bytes: Uint8Array;
  } | null>(null);
  const [isInjecting, setIsInjecting] = useState(false);
  const [stages, setStages] = useState<LauncherStageProgress[]>([]);
  const [report, setReport] = useState<CustomLauncherInjectionReport | null>(null);
  const [probeSummary, setProbeSummary] = useState<string | null>(null);
  const [newTileLabel, setNewTileLabel] = useState('');
  const [newTilePackage, setNewTilePackage] = useState('');
  const [codeTab, setCodeTab] = useState<CodeTabId>('bash');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const apkInputRef = useRef<HTMLInputElement | null>(null);

  const updateConfig = (
    updater:
      | Partial<CustomLauncherInjectionConfig>
      | ((prev: CustomLauncherInjectionConfig) => CustomLauncherInjectionConfig)
  ) => {
    setConfig((prev) => {
      const next =
        typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
      return saveLauncherInjectionConfig(next);
    });
  };

  const handleSelectPreset = (presetId: LauncherPresetId) => {
    const preset = LAUNCHER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    updateConfig({
      presetId,
      launcherPackage: preset.packageName,
      launcherActivity: preset.activityName,
      homeTitle:
        presetId === 'kiosk_single_app'
          ? 'Operator Kiosk Home'
          : presetId === 'aosp_clean_home'
            ? 'Clean Stock Home'
            : 'Quick Home',
    });
  };

  const handleApkPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    setStagedApkFile({ name: file.name, bytes: buf });
    if (config.presetId !== 'custom_package') {
      updateConfig({ presetId: 'custom_package' });
    }
    onLogTelemetry?.(
      'info',
      `Staged custom launcher APK "${file.name}" (${Math.round(buf.byteLength / 1024)} KB) for injection.`
    );
  };

  const handleProbeDeviceWizards = async () => {
    setProbeSummary('Probing device boot state and active setup wizard processes...');
    const res = await unifiedTransportMesh.executeWithMeshFailover(
      'echo "BOOT=$(getprop sys.boot_completed)" ; echo "PROV=$(settings get global device_provisioned)" ; echo "SETUP=$(settings get secure user_setup_complete)" ; echo "HOME=$(cmd package resolve-activity --brief -c android.intent.category.HOME -a android.intent.action.MAIN 2>/dev/null | tail -n 1)" ; pm list packages | grep -iE "setupwizard|provision|startupguide" || true'
    );
    if (!res.ok) {
      const msg =
        res.error ||
        'No live ADB bridge connected yet. Connect USB or Host Bridge before probing.';
      setProbeSummary(msg);
      onLogTelemetry?.('warn', msg);
      return;
    }
    const cleanOut = res.stdout.trim().replace(/\r?\n/g, ' · ');
    setProbeSummary(cleanOut || 'Probe finished cleanly.');
    onLogTelemetry?.('info', `Startup launcher probe (${res.transport}): ${cleanOut}`);
  };

  const handleRunInjection = async () => {
    if (isInjecting) return;
    setIsInjecting(true);
    setReport(null);
    onLogTelemetry?.(
      'action',
      `Starting startup custom launcher injection (${formatComponentName(
        config.launcherPackage,
        config.launcherActivity
      )})...`
    );

    try {
      const result = await executeCustomLauncherInjection({
        config,
        oemProfile: selectedProfile,
        apkPushAndInstallFn: stagedApkFile
          ? async () => {
              const pushRes = await sharedFileTransferEngine.pushBrowserFileToPhone(
                stagedApkFile,
                '/data/local/tmp'
              );
              if (!pushRes.ok) {
                return {
                  ok: false,
                  detail: `APK upload failed: ${pushRes.error || 'unknown transport error'}`,
                };
              }
              const installCmd = `pm install -r -d -g ${pushRes.destPath}`;
              const instRes = await unifiedTransportMesh.executeWithMeshFailover(
                installCmd
              );
              return {
                ok: instRes.ok,
                command: installCmd,
                detail: instRes.ok
                  ? `Installed ${stagedApkFile.name} to ${config.launcherPackage}`
                  : `APK push succeeded, install returned: ${
                      instRes.error || instRes.stdout
                    }`,
              };
            }
          : undefined,
        onProgress: (nextStages) => setStages(nextStages),
      });

      setReport(result);
      setStages(result.stages);
      onLogTelemetry?.(result.ok ? 'success' : 'warn', result.summary);
      if (result.ok) {
        onInjectionComplete?.(result);
      }
    } finally {
      setIsInjecting(false);
    }
  };

  const handleAddTile = () => {
    const label = newTileLabel.trim();
    const pkg = newTilePackage.trim();
    if (!label || !pkg) return;
    updateConfig((prev) => ({
      ...prev,
      shortcuts: [
        ...prev.shortcuts,
        {
          id: `tile_${Date.now().toString(36)}`,
          label: label.slice(0, 24),
          packageName: pkg,
          enabled: true,
        },
      ].slice(0, 12),
    }));
    setNewTileLabel('');
    setNewTilePackage('');
  };

  const kotlinArtifacts = useMemo(
    () => generateLightweightLauncherKotlinArtifacts(config),
    [config]
  );

  const activeCodeSample = useMemo(() => {
    if (codeTab === 'bash') {
      return {
        filename: 'powerstage_startup_launcher.sh',
        content: generateBootLauncherDaemonScript(config, 'bash'),
      };
    }
    if (codeTab === 'powershell') {
      return {
        filename: 'powerstage_startup_launcher.ps1',
        content: generateBootLauncherDaemonScript(config, 'powershell'),
      };
    }
    if (codeTab === 'manifest') {
      return {
        filename: kotlinArtifacts[0].filename,
        content: kotlinArtifacts[0].content,
      };
    }
    if (codeTab === 'receiver') {
      return {
        filename: kotlinArtifacts[1].filename,
        content: kotlinArtifacts[1].content,
      };
    }
    return {
      filename: kotlinArtifacts[2].filename,
      content: kotlinArtifacts[2].content,
    };
  }, [codeTab, config, kotlinArtifacts]);

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  const handleDownloadFile = (filename: string, text: string) => {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const enabledTiles = config.shortcuts.filter((s) => s.enabled);

  return (
    <div className="space-y-6 text-slate-900 dark:text-slate-100">
      {/* Primary Action Strip */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Instant Boot-to-Home</span>
              <span aria-hidden="true">·</span>
              <span>
                Target OEM: {selectedProfile?.manufacturer || 'Android'} ·{' '}
                {selectedProfile?.name || 'Generic'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                {formatComponentName(
                  config.launcherPackage,
                  config.launcherActivity
                )}
              </span>
            </div>
            <h3 className="font-[family-name:var(--font-display)] text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Custom Startup Launcher Injector
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-3xl">
              Terminates active Setup Wizard processes immediately at startup, binds a
              lightweight custom HOME handler via Android RoleManager, and opens directly
              to the home screen.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleProbeDeviceWizards()}
              className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Probe Wizards</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRunInjection()}
              disabled={isInjecting}
              className="h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shadow-xs"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>
                {isInjecting
                  ? 'Injecting Startup Launcher…'
                  : 'Inject Launcher & Launch Home'}
              </span>
            </button>
          </div>
        </div>

        {probeSummary && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-4 py-2.5 text-xs font-mono text-slate-700 dark:text-slate-300 break-all">
            {probeSummary}
          </div>
        )}

        {/* 4-Stage Pipeline Output */}
        {stages.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
            {stages.map((st) => (
              <div
                key={st.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-900/40 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        st.status === 'completed'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : st.status === 'failed'
                            ? 'text-rose-600 dark:text-rose-400'
                            : st.status === 'degraded'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-blue-600 dark:text-blue-400'
                      }`}
                    />
                    <span>{st.label}</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 pl-5">
                    {st.detail}
                  </p>
                </div>
                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 pl-5 sm:pl-0 shrink-0">
                  {st.status}
                  {st.durationMs > 0 ? ` · ${st.durationMs}ms` : ''}
                </span>
              </div>
            ))}
          </div>
        )}

        {report && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2 ${
              report.ok
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
            }`}
          >
            <span className="font-medium">{report.summary}</span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">
              HOME: {report.resolvedHomeComponent || report.targetComponent}
            </span>
          </div>
        )}
      </section>

      {/* Configuration & Live Preview Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Launcher Profile, Directives & Optional APK Upload */}
        <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                1. Launcher Profile &amp; Boot Rules
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Saved locally with zero sign-in friction.
              </p>
            </div>
            <button
              type="button"
              onClick={() => updateConfig(createDefaultLauncherConfig())}
              className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {LAUNCHER_PRESETS.map((preset) => {
              const active = config.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset.id)}
                  aria-pressed={active}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer space-y-1 ${
                    active
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {preset.label}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                      {preset.estimatedFootprint}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug line-clamp-2">
                    {preset.summary}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Launcher Package ID
              </span>
              <input
                type="text"
                value={config.launcherPackage}
                onChange={(e) =>
                  updateConfig({ launcherPackage: e.target.value })
                }
                placeholder="com.powerstage.agent"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                HOME Activity Class
              </span>
              <input
                type="text"
                value={config.launcherActivity}
                onChange={(e) =>
                  updateConfig({ launcherActivity: e.target.value })
                }
                placeholder=".CustomHomeLauncherActivity"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </label>
          </div>

          {/* Optional APK Attach */}
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {stagedApkFile
                  ? `Staged APK: ${stagedApkFile.name} (${Math.round(
                      stagedApkFile.bytes.byteLength / 1024
                    )} KB)`
                  : 'Optional: Stage & Install Custom Launcher .APK'}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Pushed automatically to /data/local/tmp and installed before setting HOME.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={apkInputRef}
                type="file"
                accept=".apk"
                className="hidden"
                onChange={(e) => void handleApkPicked(e)}
              />
              {stagedApkFile && (
                <button
                  type="button"
                  onClick={() => setStagedApkFile(null)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => apkInputRef.current?.click()}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Choose .APK</span>
              </button>
            </div>
          </div>

          {/* Startup Behavior Checkboxes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs">
            {(
              [
                {
                  key: 'terminateAllWizards',
                  label: 'Force-stop all native Setup Wizard processes',
                },
                {
                  key: 'disableWizardsAfterStop',
                  label: 'Disable Setup Wizards for user 0',
                },
                {
                  key: 'commitProvisioningFlags',
                  label: 'Seal device_provisioned & user_setup_complete',
                },
                {
                  key: 'bindHomeRole',
                  label: 'Bind default Android HOME RoleManager holder',
                },
                {
                  key: 'armBootAutoLaunch',
                  label: 'Arm LOCKED_BOOT_COMPLETED auto-launch receiver',
                },
                {
                  key: 'pushConfigJsonToDevice',
                  label: 'Push tile config JSON to /sdcard/Download',
                },
              ] as const
            ).map((opt) => (
              <label
                key={opt.key}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 cursor-pointer select-none"
              >
                <input
                  type="checkbox"
                  checked={config[opt.key]}
                  onChange={(e) =>
                    updateConfig({ [opt.key]: e.target.checked } as Partial<CustomLauncherInjectionConfig>)
                  }
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-slate-700 dark:text-slate-300">{opt.label}</span>
              </label>
            ))}
          </div>
        </section>

        {/* Right: Lightweight Launcher Layout & Live Home Preview */}
        <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 sm:p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  2. Home Screen Tiles Preview
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {enabledTiles.length} active tiles · {config.columns}-column grid
                </p>
              </div>
              <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
                {([3, 4] as const).map((cols) => (
                  <button
                    key={cols}
                    type="button"
                    onClick={() => updateConfig({ columns: cols })}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer tabular-nums ${
                      config.columns === cols
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {cols} col
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Launcher Home Header Title
              </span>
              <input
                type="text"
                value={config.homeTitle}
                onChange={(e) => updateConfig({ homeTitle: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
              />
            </label>

            {/* Realistic Phone Screen Frame */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-900 text-slate-100 p-4 space-y-3">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                  <Home className="w-3.5 h-3.5 text-blue-400" />
                  <span>{config.homeTitle || 'Quick Home'}</span>
                </span>
                <span className="font-mono tabular-nums">Setup Terminated · HOME Ready</span>
              </div>

              <div
                className={`grid gap-2 ${
                  config.columns === 3 ? 'grid-cols-3' : 'grid-cols-4'
                }`}
              >
                {enabledTiles.map((tile) => (
                  <div
                    key={tile.id}
                    className="rounded-lg bg-slate-800/90 border border-slate-700/80 px-2 py-3 text-center space-y-1"
                  >
                    <LayoutGrid className="w-3.5 h-3.5 text-blue-400 mx-auto" />
                    <div className="text-[11px] font-semibold truncate text-slate-100">
                      {tile.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Editable Shortcut List */}
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl max-h-44 overflow-y-auto">
              {config.shortcuts.map((tile) => (
                <div
                  key={tile.id}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tile.enabled}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          shortcuts: prev.shortcuts.map((s) =>
                            s.id === tile.id
                              ? { ...s, enabled: e.target.checked }
                              : s
                          ),
                        }))
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {tile.label}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 truncate">
                      {tile.packageName}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      updateConfig((prev) => ({
                        ...prev,
                        shortcuts: prev.shortcuts.filter((s) => s.id !== tile.id),
                      }))
                    }
                    aria-label={`Remove ${tile.label}`}
                    className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={newTileLabel}
              onChange={(e) => setNewTileLabel(e.target.value)}
              placeholder="Label"
              className="w-24 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs"
            />
            <input
              type="text"
              value={newTilePackage}
              onChange={(e) => setNewTilePackage(e.target.value)}
              placeholder="com.vendor.app"
              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
            />
            <button
              type="button"
              onClick={handleAddTile}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>
        </section>
      </div>

      {/* Exportable Startup Scripts & Lightweight Android Source */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'bash', label: 'Boot Watcher (.sh)' },
                { id: 'powershell', label: 'PowerShell (.ps1)' },
                { id: 'manifest', label: 'AndroidManifest.xml' },
                { id: 'receiver', label: 'BootReceiver.kt' },
                { id: 'activity', label: 'HomeActivity.kt' },
              ] as Array<{ id: CodeTabId; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCodeTab(tab.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  codeTab === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                handleDownloadFile(
                  'powerstage_launcher_config.json',
                  serializeLauncherDevicePayload(config)
                )
              }
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Config JSON</span>
            </button>
            <button
              type="button"
              onClick={() =>
                void handleCopyText(activeCodeSample.filename, activeCodeSample.content)
              }
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedKey === activeCodeSample.filename ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copiedKey === activeCodeSample.filename ? 'Copied' : 'Copy'}
              </span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleDownloadFile(
                  activeCodeSample.filename,
                  activeCodeSample.content
                )
              }
              className="h-8 px-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>
        </div>

        <pre className="p-4 sm:p-5 text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-slate-50/60 dark:bg-slate-950 overflow-x-auto max-h-64 leading-relaxed">
          {activeCodeSample.content}
        </pre>
      </section>
    </div>
  );
};
