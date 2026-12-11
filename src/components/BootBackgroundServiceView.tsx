/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Play,
  RotateCcw,
  Terminal,
  Code2,
  Copy,
  Check,
  Download,
  Layers,
  ShieldCheck,
  Zap,
  Activity,
  Cpu,
  CheckCircle2,
  FileCode,
  AlertTriangle,
  BatteryCharging,
  PowerOff,
  Lock,
  Sliders,
  FolderArchive,
  Cloud,
  Smartphone,
  QrCode,
  Link2,
  ExternalLink,
  Power,
  Usb,
  XCircle,
} from 'lucide-react';
import QRCode from 'qrcode';
import { OEMProfile, DeviceAdminState } from '../types';
import {
  AndroidBootServiceConfig,
  AndroidServiceCodeFile,
  DEFAULT_BOOT_SERVICE_CONFIG,
  generateAndroidBackgroundServiceFiles,
} from '../data/androidBackgroundServiceCode';
import { executeLiveAdbShell, isAnyHardwareConnected, sharedWebUsbAdb } from '../utils/hardwareAdbBridge';
import {
  auditPostRebootDaemonState,
  executeRebootAndMonitorDaemon,
  RebootDaemonPhase,
  RebootVerificationReport,
} from '../utils/rebootDaemonMonitor';
import {
  detectSetupWizardState,
  requestAccessibilityPermission,
  navigateOrExitSetupWizardViaAccessibility,
} from '../utils/setupWizardDetector';
import { createZipBlob, triggerBlobDownload } from '../utils/zipBuilder';

const COMPANION_APK_URL_STORAGE_KEY = 'powerstage_companion_apk_release_input_v1';

/**
 * Resolves either a GitHub `owner/repo` shorthand, a GitHub repository URL,
 * or a direct HTTPS `.apk` URL into a safe, direct 1-click HTTPS download link.
 */
function resolveSafeCompanionApkUrl(rawInput: string): {
  url: string | null;
  sourceLabel: string | null;
  error: string | null;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { url: null, sourceLabel: null, error: null };
  }

  // Match `owner/repo` shorthand (e.g. `myuser/powerstage-companion`)
  const shorthandMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  if (shorthandMatch) {
    const [, owner, repo] = shorthandMatch;
    return {
      url: `https://github.com/${owner}/${repo}/releases/download/latest/powerstage-companion.apk`,
      sourceLabel: `GitHub Releases (${owner}/${repo})`,
      error: null,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      url: null,
      sourceLabel: null,
      error: 'Enter a GitHub repo (owner/repo) or a valid https://...apk URL.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      url: null,
      sourceLabel: null,
      error: 'Only secure HTTPS URLs are allowed for direct APK downloads.',
    };
  }

  // Convert bare GitHub repo URL `https://github.com/owner/repo` into latest release APK link
  if (parsed.hostname === 'github.com') {
    const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length === 2 && parts[0] && parts[1]) {
      const repoName = parts[1].replace(/\.git$/, '');
      return {
        url: `https://github.com/${parts[0]}/${repoName}/releases/download/latest/powerstage-companion.apk`,
        sourceLabel: `GitHub Releases (${parts[0]}/${repoName})`,
        error: null,
      };
    }
  }

  return {
    url: parsed.toString(),
    sourceLabel: `Direct HTTPS (${parsed.hostname})`,
    error: null,
  };
}

interface BootBackgroundServiceViewProps {
  selectedProfile: OEMProfile;
  adminState: DeviceAdminState;
  onOpenAdmin?: () => void;
}

type ExecutionStage =
  | 'idle'
  | 'broadcast_sent'
  | 'provision_committed'
  | 'process_terminated'
  | 'launcher_surfaced'
  | 'error';

interface LogcatMessage {
  id: string;
  timestamp: string;
  tag: string;
  level: 'I' | 'D' | 'W' | 'E';
  message: string;
}

export const BootBackgroundServiceView: React.FC<BootBackgroundServiceViewProps> = ({
  selectedProfile,
  adminState,
  onOpenAdmin,
}) => {
  const [selectedFileId, setSelectedFileId] = useState<string>('main_activity');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [apkGuideTab, setApkGuideTab] = useState<'one_click_qr' | 'cloud_github' | 'local_gradle' | 'target_install'>('one_click_qr');
  const [zipExported, setZipExported] = useState<boolean>(false);
  const [apkReleaseInput, setApkReleaseInput] = useState<string>(() => {
    try {
      return localStorage.getItem(COMPANION_APK_URL_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [apkQrDataUrl, setApkQrDataUrl] = useState<string | null>(null);

  // Configurable Android Boot Service Generator State
  const [packageName, setPackageName] = useState<string>(DEFAULT_BOOT_SERVICE_CONFIG.packageName);
  const [targetPackage, setTargetPackage] = useState<string>(selectedProfile.setupPackage);
  const [enableDirectBoot, setEnableDirectBoot] = useState<boolean>(DEFAULT_BOOT_SERVICE_CONFIG.enableDirectBoot);
  const [autoDisableAfterProvision, setAutoDisableAfterProvision] = useState<boolean>(
    DEFAULT_BOOT_SERVICE_CONFIG.autoDisableReceiverAfterProvision
  );
  const [enableDpcHiddenApi, setEnableDpcHiddenApi] = useState<boolean>(DEFAULT_BOOT_SERVICE_CONFIG.enableDpcHiddenApi);
  const [enableIntroScreenDismissal, setEnableIntroScreenDismissal] = useState<boolean>(
    DEFAULT_BOOT_SERVICE_CONFIG.enableIntroScreenDismissal
  );
  const [enableAccessibilityFallback, setEnableAccessibilityFallback] = useState<boolean>(
    DEFAULT_BOOT_SERVICE_CONFIG.enableAccessibilityFallback
  );

  // Live ADB Hardware Broadcast & Worker Execution State
  const [execStage, setExecStage] = useState<ExecutionStage>('idle');
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [broadcastAction, setBroadcastAction] = useState<'BOOT_COMPLETED' | 'LOCKED_BOOT_COMPLETED'>('BOOT_COMPLETED');
  const [executionTimeMs, setExecutionTimeMs] = useState<number | null>(null);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [logcatLogs, setLogcatLogs] = useState<LogcatMessage[]>([]);
  const logContainerRef = useRef<HTMLDivElement>(null);

  // Real Hardware Reboot & Setup Wizard Boot Daemon Reconnect State
  const [rebootPhase, setRebootPhase] = useState<RebootDaemonPhase>('idle');
  const [rebootStatusText, setRebootStatusText] = useState<string>('');
  const [rebootReport, setRebootReport] = useState<RebootVerificationReport | null>(null);
  const [rebootBaselineCount, setRebootBaselineCount] = useState<string>('unknown');
  const [rebootElapsedSec, setRebootElapsedSec] = useState<number>(0);
  const rebootAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const active =
      rebootPhase === 'issuing_reboot' ||
      rebootPhase === 'awaiting_disconnect' ||
      rebootPhase === 'awaiting_reconnect' ||
      rebootPhase === 'polling_boot_completed' ||
      rebootPhase === 'auditing_daemon';
    if (!active) return;
    const t0 = Date.now();
    setRebootElapsedSec(0);
    const id = setInterval(() => {
      setRebootElapsedSec(Math.floor((Date.now() - t0) / 1000));
    }, 500);
    return () => clearInterval(id);
  }, [rebootPhase]);

  useEffect(() => {
    setTargetPackage(selectedProfile.setupPackage);
  }, [selectedProfile]);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logcatLogs]);

  const resolvedApk = useMemo(
    () => resolveSafeCompanionApkUrl(apkReleaseInput),
    [apkReleaseInput]
  );

  useEffect(() => {
    try {
      if (apkReleaseInput.trim()) {
        localStorage.setItem(COMPANION_APK_URL_STORAGE_KEY, apkReleaseInput.trim());
      } else {
        localStorage.removeItem(COMPANION_APK_URL_STORAGE_KEY);
      }
    } catch {}
  }, [apkReleaseInput]);

  useEffect(() => {
    let cancelled = false;
    if (!resolvedApk.url) {
      setApkQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(resolvedApk.url, {
      width: 200,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (!cancelled) setApkQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setApkQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedApk.url]);

  const serviceConfig: AndroidBootServiceConfig = useMemo(
    () => ({
      ...DEFAULT_BOOT_SERVICE_CONFIG,
      packageName: packageName.trim() || DEFAULT_BOOT_SERVICE_CONFIG.packageName,
      targetSetupPackage: targetPackage.trim() || selectedProfile.setupPackage,
      oemLabel: selectedProfile.name,
      enableDirectBoot,
      autoDisableReceiverAfterProvision: autoDisableAfterProvision,
      enableDpcHiddenApi,
      enableIntroScreenDismissal,
      enableAccessibilityFallback,
    }),
    [
      packageName,
      targetPackage,
      selectedProfile.setupPackage,
      selectedProfile.name,
      enableDirectBoot,
      autoDisableAfterProvision,
      enableDpcHiddenApi,
      enableIntroScreenDismissal,
      enableAccessibilityFallback,
    ]
  );

  const serviceFiles = useMemo(
    () => generateAndroidBackgroundServiceFiles(serviceConfig),
    [serviceConfig]
  );

  const activeFile = serviceFiles.find((f) => f.id === selectedFileId) || serviceFiles[0];

  const copyToClipboard = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleCopyAllBundle = () => {
    const combined = serviceFiles
      .map(
        (file) =>
          `// =============================================================================\n// FILE: ${file.pathHint}\n// =============================================================================\n${file.code}`
      )
      .join('\n\n');
    copyToClipboard(combined, 'all_bundle');
  };

  const handleDownloadFile = (file: AndroidServiceCodeFile) => {
    const blob = new Blob([file.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadProjectZip = () => {
    const zipBlob = createZipBlob(
      serviceFiles.map((file) => ({
        path: `powerstage-companion-android/${file.pathHint}`,
        content: file.code,
      }))
    );
    triggerBlobDownload(zipBlob, 'powerstage-companion-android.zip');
    setZipExported(true);
    setTimeout(() => setZipExported(false), 3000);
  };

  const addLog = (tag: string, level: LogcatMessage['level'], message: string) => {
    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}.${now.getMilliseconds().toString().padStart(3, '0')}`;
    setLogcatLogs((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        timestamp: timeStr,
        tag,
        level,
        message,
      },
    ]);
  };

  const runLiveBootSequence = async () => {
    if (isExecuting) return;
    setIsExecuting(true);
    setHardwareError(null);
    setExecutionTimeMs(null);
    setLogcatLogs([]);

    const startTime = performance.now();
    const conn = await isAnyHardwareConnected();
    if (!conn.connected) {
      setExecStage('error');
      const msg =
        'HARDWARE REQUIRED: Pair a physical Android device via WebUSB ADB or start Host Companion Bridge (127.0.0.1:8765).';
      setHardwareError(msg);
      addLog('ADB_Bridge', 'E', msg);
      setIsExecuting(false);
      return;
    }

    const intentName =
      broadcastAction === 'BOOT_COMPLETED'
        ? 'android.intent.action.BOOT_COMPLETED'
        : 'android.intent.action.LOCKED_BOOT_COMPLETED';

    const cleanPkg = serviceConfig.packageName;
    const cleanWizard = serviceConfig.targetSetupPackage;

    setExecStage('broadcast_sent');
    const bootPropRes = await executeLiveAdbShell('getprop sys.boot_completed');
    const bootCompletedVal = bootPropRes.stdout.trim() || 'unknown';
    addLog('BootMonitor', 'I', `[${conn.transport}] sys.boot_completed=${bootCompletedVal}; dispatching ${intentName}`);

    const provRes = await executeLiveAdbShell(
      'settings put global device_provisioned 1 && settings put secure user_setup_complete 1'
    );
    if (!provRes.ok) {
      setExecStage('error');
      setHardwareError(provRes.error || provRes.stdout || 'Failed to set provisioning flags');
      addLog('SettingsProvider', 'E', provRes.error || provRes.stdout);
      setIsExecuting(false);
      return;
    }
    setExecStage('provision_committed');
    addLog('SettingsProvider', 'I', 'Committed device_provisioned=1 and user_setup_complete=1 on physical device.');

    const disableRes = await executeLiveAdbShell(
      `am force-stop ${cleanWizard} ; pm disable-user --user 0 ${cleanWizard}`
    );
    addLog('PackageManager', disableRes.ok ? 'I' : 'W', disableRes.stdout || disableRes.error || `am force-stop & pm disable-user ${cleanWizard}`);
    setExecStage('process_terminated');

    const homeRes = await executeLiveAdbShell(
      `am broadcast -a ${intentName} -n ${cleanPkg}/.service.BootCompletedReceiver ; am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000`
    );
    addLog('ActivityManager', homeRes.ok ? 'I' : 'W', homeRes.stdout || homeRes.error || 'Home intent dispatched');

    const logRes = await executeLiveAdbShell('logcat -d -t 15 -s PowerStage_BootReceiver:* PowerStage_DismissWorker:* ActivityTaskManager:*');
    if (logRes.ok && logRes.stdout.trim()) {
      for (const line of logRes.stdout.split(/\r?\n/).filter(Boolean).slice(-8)) {
        addLog('DeviceLogcat', 'D', line);
      }
    }

    setExecutionTimeMs(Math.round(performance.now() - startTime));
    setExecStage('launcher_surfaced');
    setIsExecuting(false);
  };

  const runRebootAndVerifyDaemon = async () => {
    if (isExecuting) return;
    rebootAbortRef.current?.abort();
    const controller = new AbortController();
    rebootAbortRef.current = controller;

    setIsExecuting(true);
    setHardwareError(null);
    setRebootReport(null);
    setExecutionTimeMs(null);
    setExecStage('idle');
    setLogcatLogs([]);

    try {
      const report = await executeRebootAndMonitorDaemon({
        targetWizardPackage: serviceConfig.targetSetupPackage,
        secondaryWizardPackages: selectedProfile.secondaryPackages,
        forceTerminateIfStillActive: true,
        signal: controller.signal,
        onPhaseChange: (phase, text) => {
          setRebootPhase(phase);
          setRebootStatusText(text);
          if (phase === 'polling_boot_completed') setExecStage('broadcast_sent');
          if (phase === 'auditing_daemon') setExecStage('process_terminated');
          if (phase === 'verified') setExecStage('launcher_surfaced');
          if (phase === 'error') setExecStage('error');
        },
        onLog: (tag, level, message) => addLog(tag, level, message),
      });
      setRebootBaselineCount(report.bootCountBefore);
      setRebootReport(report);
      if (report.error) setHardwareError(report.error);
      if (report.elapsedMs > 0) setExecutionTimeMs(report.elapsedMs);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Reboot verification aborted';
      setRebootPhase('error');
      setRebootStatusText(msg);
      setHardwareError(msg);
    } finally {
      setIsExecuting(false);
    }
  };

  const handleRepairWebUsbAfterReboot = async () => {
    if (isExecuting) return;
    setIsExecuting(true);
    setHardwareError(null);
    try {
      const hw = await isAnyHardwareConnected();
      if (!hw.connected) {
        await sharedWebUsbAdb.connectAndAuthenticate((msg) => addLog('WebUSB_ADB', 'I', msg), true);
      }
      const report = await auditPostRebootDaemonState(
        {
          targetWizardPackage: serviceConfig.targetSetupPackage,
          secondaryWizardPackages: selectedProfile.secondaryPackages,
          forceTerminateIfStillActive: true,
          onPhaseChange: (phase, text) => {
            setRebootPhase(phase);
            setRebootStatusText(text);
            if (phase === 'verified') setExecStage('launcher_surfaced');
          },
          onLog: (tag, level, message) => addLog(tag, level, message),
        },
        rebootBaselineCount
      );
      setRebootReport(report);
      if (report.error) setHardwareError(report.error);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to re-pair WebUSB handset after reboot.';
      setHardwareError(msg);
      addLog('WebUSB_ADB', 'E', msg);
    } finally {
      setIsExecuting(false);
    }
  };

  const resetLogs = () => {
    rebootAbortRef.current?.abort();
    setExecStage('idle');
    setRebootPhase('idle');
    setRebootStatusText('');
    setRebootReport(null);
    setIsExecuting(false);
    setHardwareError(null);
    setExecutionTimeMs(null);
    setLogcatLogs([]);
  };

  const runSetupWizardAndAccessibilityAction = async (
    action: 'detect' | 'request_a11y' | 'navigate_exit'
  ) => {
    if (isExecuting) return;
    setIsExecuting(true);
    setHardwareError(null);
    try {
      if (action === 'detect') {
        const res = await detectSetupWizardState({
          extraPackages: [serviceConfig.targetSetupPackage, ...(selectedProfile.secondaryPackages || [])],
        });
        if (res.error) {
          setHardwareError(res.error);
          addLog('SetupDetect', 'W', res.error);
        } else {
          addLog(
            'SetupDetect',
            res.inSetupWizard ? 'W' : 'I',
            `state=${res.state} (${res.confidence}%) · focused=${res.focusedPackage || 'none'} · provisioned=${res.deviceProvisioned} · setupDone=${res.userSetupComplete}`
          );
        }
      } else if (action === 'request_a11y') {
        const res = await requestAccessibilityPermission({
          targetComponent: `${serviceConfig.packageName}/.service.IntroScreenGuardAccessibilityService`,
          strategy: 'auto_adb_then_ui',
        });
        if (!res.ok) setHardwareError(res.message);
        addLog('A11yPerm', res.ok ? 'I' : 'W', res.message);
      } else {
        const res = await navigateOrExitSetupWizardViaAccessibility({
          mode: 'auto',
          targetWizardPackage: serviceConfig.targetSetupPackage,
          targetComponent: `${serviceConfig.packageName}/.service.IntroScreenGuardAccessibilityService`,
        });
        if (!res.ok && res.error) setHardwareError(res.error);
        addLog('A11yNav', res.ok ? 'I' : 'W', res.message);
      }
    } finally {
      setIsExecuting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-10">
      {/* Header Banner */}
      <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap text-xs font-mono text-slate-600">
              <span className="px-2 py-0.5 font-semibold rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                Android Native Kotlin
              </span>
              <span className="px-2 py-0.5 font-semibold rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                Zero-Drain One-Shot
              </span>
              <span className="px-2 py-0.5 font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
                API 26–35 (Android 15)
              </span>
            </div>
            <h1 className="text-xl lg:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
              <Cpu className="w-6 h-6 text-indigo-600" />
              <span>Android Boot Completion Monitor &amp; Setup / Intro Screen Terminator</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 max-w-3xl leading-relaxed">
              Battery-minimal <code className="text-indigo-700 bg-slate-100 px-1.5 py-0.5 rounded">BootCompletedReceiver</code>, Direct-Boot <code className="text-indigo-700 bg-slate-100 px-1.5 py-0.5 rounded">JobService</code>, expedited <code className="text-indigo-700 bg-slate-100 px-1.5 py-0.5 rounded">CoroutineWorker</code>, and auto-disabling <code className="text-indigo-700 bg-slate-100 px-1.5 py-0.5 rounded">AccessibilityService</code> that monitors boot completion status and immediately terminates active setup wizards and introductory screens with minimal battery drain.
            </p>
          </div>

          <div className="flex flex-wrap lg:flex-col items-start lg:items-end gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <button
                onClick={handleCopyAllBundle}
                className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedKey === 'all_bundle' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700">Copied All ({serviceFiles.length})</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy All Files</span>
                  </>
                )}
              </button>
              <button
                onClick={handleDownloadProjectZip}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-2 transition-all shadow-sm cursor-pointer"
              >
                {zipExported ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-200" />
                    <span>Downloaded .zip ({serviceFiles.length} files)</span>
                  </>
                ) : (
                  <>
                    <FolderArchive className="w-4 h-4" />
                    <span>Download Android Project (.zip)</span>
                  </>
                )}
              </button>
            </div>
            {onOpenAdmin && (
              <button
                onClick={onOpenAdmin}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center gap-1.5 border border-slate-200 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Device Admin DPC Settings</span>
              </button>
            )}
          </div>
        </div>

        {/* Battery & Power-Efficiency Architecture Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
              <BatteryCharging className="w-4 h-4 shrink-0" />
              <span>Event-Driven One-Shot</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Wakes strictly on OS boot intents. Zero background polling loops, zero persistent foreground services, and deduplicated via <code className="text-slate-800">ExistingWorkPolicy.KEEP</code>.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-2 text-indigo-700 font-semibold text-xs">
              <Zap className="w-4 h-4 shrink-0" />
              <span>Zero Manual WakeLocks</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Delegates wakefulness strictly to OS-managed <code className="text-slate-800">WorkManager</code> / <code className="text-slate-800">JobScheduler</code> with an 8s hard timeout and exponential backoff (150ms→600ms).
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-2 text-blue-700 font-semibold text-xs">
              <PowerOff className="w-4 h-4 shrink-0" />
              <span>&lt;2ms Skip &amp; Self-Disable</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Exits immediately if already provisioned and optionally calls <code className="text-slate-800">COMPONENT_ENABLED_STATE_DISABLED</code> for 0 mAh impact on future boots.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-2 text-amber-700 font-semibold text-xs">
              <Lock className="w-4 h-4 shrink-0" />
              <span>Direct-Boot Safe</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Routes pre-unlock <code className="text-slate-800">LOCKED_BOOT_COMPLETED</code> to a lightweight <code className="text-slate-800">JobService</code> on Device-Protected Storage, avoiding CE-storage crashes.
            </p>
          </div>
        </div>
      </div>

      {/* Interactive Service Generator Options */}
      <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-bold text-slate-900">Service Generator Configuration</h2>
          </div>
          <span className="text-[11px] font-mono text-slate-500">
            Live-compiles all {serviceFiles.length} Kotlin, XML &amp; Gradle files below
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="text-[11px] font-semibold text-slate-600 block mb-1">App Package Namespace</label>
            <input
              type="text"
              value={packageName}
              onChange={(e) => setPackageName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-500"
              placeholder="com.powerstage.staging"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-600 block mb-1">Primary Setup Wizard Target</label>
            <input
              type="text"
              value={targetPackage}
              onChange={(e) => setTargetPackage(e.target.value)}
              disabled={isExecuting}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-500"
              placeholder="com.google.android.setupwizard"
            />
          </div>

          <button
            type="button"
            onClick={() => setEnableIntroScreenDismissal((v) => !v)}
            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
              enableIntroScreenDismissal
                ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Intro &amp; Welcome Screens</span>
              <span className="font-mono text-[10px]">{enableIntroScreenDismissal ? 'ON' : 'OFF'}</span>
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">Tips, Restore, OMC &amp; Deferred OOBE</div>
          </button>

          <button
            type="button"
            onClick={() => setEnableAccessibilityFallback((v) => !v)}
            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
              enableAccessibilityFallback
                ? 'bg-blue-50 border-blue-300 text-blue-900'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Non-Root Intro Guard</span>
              <span className="font-mono text-[10px]">{enableAccessibilityFallback ? 'ON' : 'OFF'}</span>
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">Auto-disabling AccessibilityService</div>
          </button>

          <button
            type="button"
            onClick={() => setEnableDirectBoot((v) => !v)}
            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
              enableDirectBoot
                ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Direct Boot (Pre-Unlock)</span>
              <span className="font-mono text-[10px]">{enableDirectBoot ? 'ON' : 'OFF'}</span>
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">LOCKED_BOOT_COMPLETED JobService</div>
          </button>

          <button
            type="button"
            onClick={() => setAutoDisableAfterProvision((v) => !v)}
            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
              autoDisableAfterProvision
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Auto Self-Disable</span>
              <span className="font-mono text-[10px]">{autoDisableAfterProvision ? 'ON' : 'OFF'}</span>
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">0 mAh drain on future reboots</div>
          </button>

          <button
            type="button"
            onClick={() => setEnableDpcHiddenApi((v) => !v)}
            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer lg:col-span-2 ${
              enableDpcHiddenApi
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Enterprise Device Owner DPC (setApplicationHidden)</span>
              <span className="font-mono text-[10px]">{enableDpcHiddenApi ? 'ON' : 'OFF'}</span>
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">Officially terminates &amp; hides system setup wizards without root</div>
          </button>
        </div>
      </div>

      {/* Build & Install Native Kotlin Companion APK Guide */}
      <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-indigo-600" />
              <span>Build &amp; Install Native Kotlin Companion APK on Target Device</span>
            </h2>
            <p className="text-xs text-slate-600">
              Complete Gradle project with <code className="text-indigo-700">MainActivity.kt</code>, root build files, and a cloud APK workflow — ready to compile straight to <code className="text-slate-800">app-debug.apk</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0">
            <button
              type="button"
              onClick={() => setApkGuideTab('one_click_qr')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer ${
                apkGuideTab === 'one_click_qr'
                  ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>1-Click APK Link &amp; QR</span>
            </button>
            <button
              type="button"
              onClick={() => setApkGuideTab('cloud_github')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer ${
                apkGuideTab === 'cloud_github'
                  ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Cloud Build Setup</span>
            </button>
            <button
              type="button"
              onClick={() => setApkGuideTab('local_gradle')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                apkGuideTab === 'local_gradle'
                  ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Android Studio / Gradle
            </button>
            <button
              type="button"
              onClick={() => setApkGuideTab('target_install')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                apkGuideTab === 'target_install'
                  ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Post-Install Permissions
            </button>
          </div>
        </div>

        {apkGuideTab === 'one_click_qr' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-8 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-indigo-600" />
                  <span>GitHub Repo (<code className="text-indigo-700">owner/repo</code>) or Direct HTTPS <code className="text-indigo-700">.apk</code> URL</span>
                </label>
                {resolvedApk.sourceLabel && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                    {resolvedApk.sourceLabel}
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={apkReleaseInput}
                  onChange={(e) => setApkReleaseInput(e.target.value)}
                  placeholder="your-username/powerstage-companion  OR  https://.../powerstage-companion.apk"
                  className="flex-1 px-3 py-2 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:border-indigo-500"
                />
                {apkReleaseInput && (
                  <button
                    type="button"
                    onClick={() => setApkReleaseInput('')}
                    className="px-3 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-600 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              {resolvedApk.error && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {resolvedApk.error}
                </div>
              )}

              {resolvedApk.url ? (
                <div className="space-y-3 pt-1">
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-800 break-all select-text">
                    {resolvedApk.url}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={resolvedApk.url}
                      download="powerstage-companion.apk"
                      rel="noopener noreferrer"
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-2 shadow-sm transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>1-Click Download Companion APK</span>
                      <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                    </a>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(resolvedApk.url!, 'direct_apk_url')}
                      className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'direct_apk_url' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-emerald-700">Copied Direct Link</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Direct Link</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Open this link on your target Android phone (or scan the QR code on the right), tap <strong>powerstage-companion.apk</strong>, and allow <em>Install unknown apps</em> once. Saved automatically in this browser for future staging sessions.
                  </p>
                </div>
              ) : (
                <div className="p-3.5 rounded-lg bg-white border border-dashed border-slate-300 text-xs text-slate-600 space-y-1.5 leading-relaxed">
                  <div className="font-semibold text-slate-800">How to activate your permanent 1-click APK link in 2 minutes:</div>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>Click <strong>Download Android Project (.zip)</strong> above and push it to a GitHub repo (see <strong>Cloud Build Setup</strong> tab).</li>
                    <li>GitHub Actions compiles the signed debug APK and publishes it automatically to <code className="text-indigo-700">/releases/download/latest/powerstage-companion.apk</code>.</li>
                    <li>Paste <code className="text-slate-900">owner/repo</code> above once to unlock the permanent <strong>1-Click Download button</strong> and <strong>scannable QR code</strong>.</li>
                  </ol>
                </div>
              )}
            </div>

            <div className="lg:col-span-4 p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col items-center justify-center text-center gap-2.5">
              {apkQrDataUrl && resolvedApk.url ? (
                <>
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-2xs">
                    <img
                      src={apkQrDataUrl}
                      alt="Scan with target Android phone camera to download Companion APK"
                      className="w-36 h-36 block"
                    />
                  </div>
                  <div className="text-xs font-bold text-slate-900">Scan on Target Phone</div>
                  <div className="text-[11px] text-slate-600">
                    Point the target Android camera here to download &amp; install in 1 tap.
                  </div>
                </>
              ) : (
                <>
                  <div className="w-28 h-28 rounded-xl bg-white border border-dashed border-slate-300 flex items-center justify-center text-slate-400">
                    <QrCode className="w-10 h-10" />
                  </div>
                  <div className="text-xs font-semibold text-slate-700">Live Install QR Code</div>
                  <div className="text-[11px] text-slate-500 max-w-[200px]">
                    Enter your <code className="text-slate-700">owner/repo</code> or HTTPS APK link on the left to generate a scannable target-phone QR.
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {apkGuideTab === 'local_gradle' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs text-slate-700">
              <div className="font-semibold text-slate-900">1. Compile APK in Android Studio or Terminal</div>
              <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                <li>Click <strong>Download Android Project (.zip)</strong> above and extract <code className="text-indigo-700">powerstage-companion-android.zip</code>.</li>
                <li>Open the extracted folder in <strong>Android Studio (Ladybug+)</strong> → click <strong>Build → Build Bundle(s) / APK(s) → Build APK(s)</strong> (or run Gradle from terminal).</li>
                <li>Install the generated <code className="text-slate-900">app-debug.apk</code> onto the target Android phone via USB ADB or by copying the APK to the phone and tapping it.</li>
              </ol>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">2. Build &amp; Install Commands</span>
                <button
                  type="button"
                  onClick={() =>
                    copyToClipboard(
                      `cd powerstage-companion-android\ngradle assembleDebug\nadb install -r app/build/outputs/apk/debug/app-debug.apk`,
                      'cmd_local_build'
                    )
                  }
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'cmd_local_build' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'cmd_local_build' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto select-text">
{`cd powerstage-companion-android
gradle assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk`}
              </pre>
            </div>
          </div>
        )}

        {apkGuideTab === 'cloud_github' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs text-slate-700">
              <div className="font-semibold text-slate-900">Auto-Publish a Permanent 1-Click APK Release Without Android Studio</div>
              <p className="leading-relaxed">
                The exported ZIP includes <code className="text-indigo-700">.github/workflows/build-apk.yml</code> (JDK 17 + Gradle 8.10.2 + automatic GitHub Release publishing).
              </p>
              <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                <li>Download and unzip <code className="text-indigo-700">powerstage-companion-android.zip</code>.</li>
                <li>Push the folder to a GitHub repository (public repo gives unauthenticated 1-tap downloads on any phone).</li>
                <li>Wait ~2 minutes for <strong>Actions → Build &amp; Publish 1-Click Companion APK</strong> to finish.</li>
                <li>Switch to the <strong>1-Click APK Link &amp; QR</strong> tab and paste <code className="text-slate-900">owner/repo</code> — your permanent direct APK link and QR code will activate immediately.</li>
              </ol>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Quick Git Push Commands</span>
                <button
                  type="button"
                  onClick={() =>
                    copyToClipboard(
                      `cd powerstage-companion-android\ngit init && git add .\ngit commit -m "PowerStage Kotlin Companion"\ngit branch -M main\ngit remote add origin <YOUR_GITHUB_REPO_URL>\ngit push -u origin main`,
                      'cmd_cloud_push'
                    )
                  }
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'cmd_cloud_push' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'cmd_cloud_push' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto select-text">
{`cd powerstage-companion-android
git init && git add .
git commit -m "PowerStage Kotlin Companion"
git branch -M main
git remote add origin <YOUR_GITHUB_REPO_URL>
git push -u origin main`}
              </pre>
            </div>
          </div>
        )}

        {apkGuideTab === 'target_install' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Grant Secure Settings</span>
                <button
                  type="button"
                  onClick={() =>
                    copyToClipboard(
                      `adb shell pm grant ${serviceConfig.packageName} android.permission.WRITE_SECURE_SETTINGS`,
                      'cmd_grant_secure'
                    )
                  }
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'cmd_grant_secure' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'cmd_grant_secure' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto select-text">
{`adb shell pm grant ${serviceConfig.packageName} android.permission.WRITE_SECURE_SETTINGS`}
              </pre>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Allows committing <code className="text-slate-800">device_provisioned=1</code> and <code className="text-slate-800">user_setup_complete=1</code> without root (via USB ADB or Wireless Debugging).
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Enable Accessibility Guard</span>
                <button
                  type="button"
                  onClick={() =>
                    copyToClipboard(
                      `adb shell settings put secure enabled_accessibility_services ${serviceConfig.packageName}/.service.IntroScreenGuardAccessibilityService\nadb shell settings put secure accessibility_enabled 1`,
                      'cmd_enable_a11y'
                    )
                  }
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'cmd_enable_a11y' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'cmd_enable_a11y' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto select-text">
{`adb shell settings put secure enabled_accessibility_services ${serviceConfig.packageName}/.service.IntroScreenGuardAccessibilityService
adb shell settings put secure accessibility_enabled 1`}
              </pre>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Activates <code className="text-slate-800">IntroScreenGuardAccessibilityService</code> to detect foreground setup wizards and dispatch <code className="text-slate-800">GLOBAL_ACTION_HOME</code>.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Elevate to Device Owner (DPC)</span>
                <button
                  type="button"
                  onClick={() =>
                    copyToClipboard(
                      `adb shell dpm set-device-owner ${serviceConfig.packageName}/.PowerStageAdminReceiver`,
                      'cmd_dpm_owner'
                    )
                  }
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'cmd_dpm_owner' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'cmd_dpm_owner' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto select-text">
{`adb shell dpm set-device-owner ${serviceConfig.packageName}/.PowerStageAdminReceiver`}
              </pre>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Requires zero Google/OEM accounts signed in on the device. Unlocks official <code className="text-slate-800">dpm.setApplicationHidden()</code> without root.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Main Grid: Live Hardware Executor + Code Explorer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Live Hardware ADB Dispatcher (5 Cols) */}
        <div className="lg:col-span-5 space-y-6">
          <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="w-5 h-5 text-indigo-600" />
                <h2 className="text-base font-bold text-slate-900">Live ADB Boot Test Dispatcher</h2>
              </div>
              <span
                className={`px-2 py-0.5 text-xs font-mono font-semibold rounded border ${
                  isExecuting
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : execStage === 'launcher_surfaced'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : execStage === 'error'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {isExecuting
                  ? 'DISPATCHING'
                  : execStage === 'launcher_surfaced'
                  ? 'COMMITTED'
                  : execStage === 'error'
                  ? 'HW REQUIRED'
                  : 'STANDBY'}
              </span>
            </div>

            {hardwareError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{hardwareError}</span>
              </div>
            )}

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1.5">Broadcast Intent Action</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => setBroadcastAction('BOOT_COMPLETED')}
                    disabled={isExecuting}
                    className={`px-3 py-2 text-xs font-medium rounded-lg text-left transition-all border cursor-pointer ${
                      broadcastAction === 'BOOT_COMPLETED'
                        ? 'bg-indigo-50 text-indigo-900 border-indigo-300 shadow-2xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div className="font-semibold">BOOT_COMPLETED</div>
                    <div className="text-[10px] text-slate-500">Expedited WorkManager</div>
                  </button>
                  <button
                    onClick={() => setBroadcastAction('LOCKED_BOOT_COMPLETED')}
                    disabled={isExecuting}
                    className={`px-3 py-2 text-xs font-medium rounded-lg text-left transition-all border cursor-pointer ${
                      broadcastAction === 'LOCKED_BOOT_COMPLETED'
                        ? 'bg-indigo-50 text-indigo-900 border-indigo-300 shadow-2xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div className="font-semibold">LOCKED_BOOT_COMPLETED</div>
                    <div className="text-[10px] text-slate-500">Direct Boot JobService</div>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void runLiveBootSequence()}
                  disabled={isExecuting}
                  className="flex-1 min-w-[160px] py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className={`w-3.5 h-3.5 ${isExecuting && rebootPhase === 'idle' ? 'animate-spin' : ''}`} />
                  <span>{isExecuting && rebootPhase === 'idle' ? 'Dispatching...' : 'Dispatch Live Boot Intent'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void runRebootAndVerifyDaemon()}
                  disabled={isExecuting}
                  className="flex-1 min-w-[175px] py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>Reboot &amp; Run Boot Daemon</span>
                </button>
                {isExecuting && rebootPhase !== 'idle' && (
                  <button
                    type="button"
                    onClick={() => rebootAbortRef.current?.abort()}
                    className="p-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 transition-colors cursor-pointer"
                    title="Cancel reboot watcher"
                  >
                    <XCircle className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetLogs}
                  disabled={isExecuting || (execStage === 'idle' && rebootPhase === 'idle')}
                  className="p-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 transition-colors cursor-pointer disabled:opacity-40"
                  title="Clear execution state"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => void runSetupWizardAndAccessibilityAction('detect')}
                  disabled={isExecuting}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 text-[11px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Detect Setup Wizard State
                </button>
                <button
                  type="button"
                  onClick={() => void runSetupWizardAndAccessibilityAction('request_a11y')}
                  disabled={isExecuting}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-blue-700 text-[11px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Grant Accessibility Permission
                </button>
                <button
                  type="button"
                  onClick={() => void runSetupWizardAndAccessibilityAction('navigate_exit')}
                  disabled={isExecuting}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Auto-Navigate / Exit Setup
                </button>
              </div>

              {rebootPhase !== 'idle' && (
                <div
                  className={`p-3 rounded-xl border text-xs space-y-2 ${
                    rebootPhase === 'verified'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : rebootPhase === 'webusb_reselect_needed'
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : rebootPhase === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : 'bg-blue-50 border-blue-200 text-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="truncate">{rebootStatusText || `Phase: ${rebootPhase}`}</span>
                    <span className="font-mono tabular-nums text-[11px] shrink-0">{rebootElapsedSec}s</span>
                  </div>
                  {rebootPhase === 'webusb_reselect_needed' && (
                    <button
                      type="button"
                      onClick={() => void handleRepairWebUsbAfterReboot()}
                      className="w-full py-2 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Usb className="w-3.5 h-3.5" />
                      <span>Re-Pair USB Handset &amp; Verify Daemon</span>
                    </button>
                  )}
                  {rebootReport && rebootReport.bootCountAfter !== 'pending_reselect' && (
                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px] pt-1 border-t border-black/10">
                      <div>BOOT_COUNT: {rebootReport.bootCountBefore} → {rebootReport.bootCountAfter}</div>
                      <div>wizard_active: {rebootReport.activeWizardProcesses.length === 0 ? '0 (terminated)' : rebootReport.activeWizardProcesses.join(', ')}</div>
                      <div>device_provisioned: {rebootReport.deviceProvisioned}</div>
                      <div>user_setup_complete: {rebootReport.userSetupComplete}</div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Execution Pipeline */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Hardware Pipeline</div>
              {[
                {
                  title: '1. Commit Provisioning Flags',
                  desc: 'settings put global device_provisioned 1',
                  done:
                    execStage === 'provision_committed' ||
                    execStage === 'process_terminated' ||
                    execStage === 'launcher_surfaced',
                },
                {
                  title: '2. Dismiss Target Setup Wizard',
                  desc: `pm disable-user --user 0 ${serviceConfig.targetSetupPackage}`,
                  done: execStage === 'process_terminated' || execStage === 'launcher_surfaced',
                },
                {
                  title: '3. Fire Boot Receiver & Surface Home',
                  desc: `am broadcast -a ${broadcastAction} -n ${serviceConfig.packageName}/.service.BootCompletedReceiver`,
                  badge: executionTimeMs ? `${executionTimeMs}ms` : adminState.isDeviceOwner ? 'DPC' : 'ADB',
                  done: execStage === 'launcher_surfaced',
                },
              ].map((item, idx) => (
                <div
                  key={idx}
                  className={`flex items-start gap-3 p-3 rounded-xl border ${
                    item.done ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="mt-0.5">
                    {item.done ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <div className="w-4 h-4 rounded-full border border-slate-300 shrink-0" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                      {item.badge && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 text-indigo-700 bg-indigo-50 rounded border border-indigo-200 shrink-0">
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 truncate mt-0.5">{item.desc}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Live Hardware Logcat Stream */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-blue-600" />
                  Live ADB Dispatch Log
                </span>
                <span className="text-[10px] font-mono text-slate-500">{logcatLogs.length} lines</span>
              </div>
              <div
                ref={logContainerRef}
                className="h-44 p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 overflow-y-auto space-y-1.5 select-text"
              >
                {logcatLogs.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-slate-500 text-xs italic">
                    Connect a physical phone and click &ldquo;Dispatch Live Boot Intent&rdquo;.
                  </div>
                ) : (
                  logcatLogs.map((log) => (
                    <div key={log.id} className="leading-relaxed">
                      <span className="text-slate-500 mr-1.5">{log.timestamp}</span>
                      <span
                        className={`font-semibold mr-1.5 ${
                          log.level === 'E'
                            ? 'text-rose-600'
                            : log.level === 'W'
                            ? 'text-amber-600'
                            : log.level === 'D'
                            ? 'text-cyan-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {log.level}/
                      </span>
                      <span className="text-indigo-700 font-medium mr-1.5">{log.tag}:</span>
                      <span className={log.level === 'E' ? 'text-rose-700' : 'text-slate-800'}>{log.message}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Production Source Files (7 Cols) */}
        <div className="lg:col-span-7 space-y-6">
          <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-5">
            <div className="flex items-center justify-between gap-4 flex-wrap pb-3 border-b border-slate-200">
              <div className="flex items-center gap-1.5 overflow-x-auto py-1 max-w-full">
                {serviceFiles.map((file) => {
                  const isActive = file.id === activeFile.id;
                  return (
                    <button
                      key={file.id}
                      onClick={() => setSelectedFileId(file.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                        isActive ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <FileCode className="w-3.5 h-3.5" />
                      <span>{file.filename}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => copyToClipboard(activeFile.code, activeFile.id)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedKey === activeFile.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Code</span>
                    </>
                  )}
                </button>
                <button
                  onClick={() => handleDownloadFile(activeFile)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-3">
              <div className="p-2 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-600 mt-0.5">
                <Code2 className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 font-mono truncate">{activeFile.filename}</h3>
                  <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-slate-200 text-slate-700 shrink-0">
                    {activeFile.language}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-indigo-700 truncate mt-0.5">{activeFile.pathHint}</div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{activeFile.description}</p>
              </div>
            </div>

            <div className="relative rounded-xl bg-slate-50 border border-slate-200 overflow-hidden font-mono text-xs">
              <div className="flex items-center justify-between px-4 py-2 bg-slate-100 border-b border-slate-200 text-[11px] text-slate-600">
                <span className="truncate">{activeFile.pathHint}</span>
                <span className="shrink-0 ml-2">{activeFile.code.split('\n').length} lines</span>
              </div>
              <pre className="p-4 text-slate-800 overflow-x-auto max-h-[440px] leading-relaxed select-text">
                <code>{activeFile.code}</code>
              </pre>
            </div>
          </div>
        </div>
      </div>

      {/* OEM Coverage Matrix */}
      <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-5 h-5 text-indigo-600" />
              <span>OEM Setup Wizard Identification Matrix</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Target packages handled by <code className="text-indigo-700">SetupWizardDismissalWorker.kt</code> and Android 11+ <code className="text-indigo-700">&lt;queries&gt;</code> manifest entries.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Manufacturer / OS</th>
                <th className="px-4 py-3">Setup Wizard Package</th>
                <th className="px-4 py-3">Provision Settings</th>
                <th className="px-4 py-3">Default Launcher</th>
                <th className="px-4 py-3 text-right">Dismissal Mechanism</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-mono text-[11px]">
              {[
                {
                  oem: 'Google Pixel / AOSP',
                  pkg: 'com.google.android.setupwizard',
                  settings: 'device_provisioned=1, user_setup_complete=1',
                  launcher: 'com.google.android.apps.nexuslauncher',
                  method: 'dpm.setApplicationHidden / pm disable-user',
                },
                {
                  oem: 'Samsung (One UI)',
                  pkg: 'com.sec.android.app.SecSetupWizard',
                  settings: 'sec_setupwizard_complete=1, user_setup_complete=1',
                  launcher: 'com.sec.android.app.launcher',
                  method: 'Knox DPC hide / Home redirect',
                },
                {
                  oem: 'Xiaomi / POCO (HyperOS / MIUI)',
                  pkg: 'com.miui.setupwizard',
                  settings: 'miui_provisioned=1, device_provisioned=1',
                  launcher: 'com.mi.android.globallauncher',
                  method: 'dpm.setApplicationHidden / killBackgroundProcesses',
                },
                {
                  oem: 'Motorola (MyUX / Hello UI)',
                  pkg: 'com.motorola.setup',
                  settings: 'device_provisioned=1, user_setup_complete=1',
                  launcher: 'com.motorola.launcher3',
                  method: 'DPC hide + CATEGORY_HOME dispatch',
                },
                {
                  oem: 'OnePlus / Oppo (OxygenOS / ColorOS)',
                  pkg: 'com.coloros.setupwizard',
                  settings: 'user_setup_complete=1',
                  launcher: 'com.oppo.launcher',
                  method: 'dpm.setApplicationHidden / Home redirect',
                },
                {
                  oem: 'Google Pixel / AOSP (Intro & Deferred)',
                  pkg: 'com.google.android.apps.tips, com.google.android.apps.restore',
                  settings: 'device_provisioned=1, user_setup_complete=1',
                  launcher: 'com.google.android.apps.nexuslauncher',
                  method: 'DPC hide + IntroGuard GLOBAL_ACTION_HOME',
                },
                {
                  oem: 'Samsung (Deferred & Smart Switch)',
                  pkg: 'com.samsung.android.setupwizard.deferred, com.sec.android.easyMover',
                  settings: 'sec_setupwizard_complete=1',
                  launcher: 'com.sec.android.app.launcher',
                  method: 'DPC hide + IntroGuard window dismiss',
                },
                {
                  oem: 'Huawei / Honor (EMUI / MagicOS)',
                  pkg: 'com.huawei.hwstartupguide',
                  settings: 'device_provisioned=1',
                  launcher: 'com.huawei.android.launcher',
                  method: 'pm disable-user --user 0',
                },
              ].map((row, i) => (
                <tr key={i} className="hover:bg-slate-50 transition-colors">
                  <td className="px-4 py-3 font-sans font-semibold text-slate-900">{row.oem}</td>
                  <td className="px-4 py-3 text-blue-700">{row.pkg}</td>
                  <td className="px-4 py-3 text-slate-600">{row.settings}</td>
                  <td className="px-4 py-3 text-indigo-700">{row.launcher}</td>
                  <td className="px-4 py-3 text-right text-emerald-700 font-semibold">{row.method}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
