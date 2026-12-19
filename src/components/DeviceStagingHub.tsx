/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, Suspense } from 'react';
import { 
  OEMProfile, 
  DeviceAdminState, 
  DeviceDeveloperState,
  WizardExitTriggerConfig,
  CompatibilityReport,
  TelemetryEvent
} from '../types';
import { 
  Zap, 
  Terminal, 
  Cpu, 
  ShieldCheck, 
  Layers, 
  Smartphone, 
  CheckCircle2, 
  ChevronRight, 
  Scale, 
  Sparkles,
  Lock,
  Usb,
  RotateCcw,
  Check,
  Key,
  KeyRound,
  ShieldAlert,
  RefreshCw,
  Settings,
  Bell,
  Server,
  Laptop,
  QrCode,
  Wrench,
  Power
} from 'lucide-react';
import { BootLatencyChart, BootLatencyRecord } from './BootLatencyChart';
import { TelemetryLog } from './TelemetryLog';
import { AndroidSixTapQrModal } from './AndroidSixTapQrModal';
import { PowerStageApiStudioModal } from './PowerStageApiStudioModal';
import { InstantAdbWorkbench } from './InstantAdbWorkbench';
import { ZeroAdbWorkbench } from './ZeroAdbWorkbench';
import { AnimatedSuccessCheckmark } from './AnimatedSuccessCheckmark';
import { CloudFleetInventorySection } from './CloudFleetInventorySection';
const EnterpriseUemSuperSuite = React.lazy(() =>
  import('./EnterpriseUemSuperSuite').then((m) => ({ default: m.EnterpriseUemSuperSuite }))
);
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import { sharedHostWsClient } from '../utils/hostWebSocketClient';
import {
  HostBridgeStatus,
  loadHostBridgeConfig,
  pingHostBridge,
} from '../utils/dualPlaneCommandBus';
import {
  GuidedStagingWizardModal,
  StagingIntentRequest,
} from './GuidedStagingWizardModal';
import { AppErrorBoundary } from './AppErrorBoundary';
import { getSafeNavigatorUsb } from '../utils/universalUsbConnector';
import {
  executeDay0AutoStageOnTransport,
  loadActiveManifestSnapshot,
  lookupManifestDevice,
  type AutoStagePipelineResult,
} from '../utils/autoStagePipeline';
import { loadActiveUemBlueprint } from '../utils/uemSuperSuiteEngine';
import type { ManifestDeviceRow } from '../utils/manifestSpreadsheet';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import {
  auditPostRebootDaemonState,
  executeRebootAndMonitorDaemon,
  RebootDaemonPhase,
} from '../utils/rebootDaemonMonitor';
import {
  detectSetupWizardState,
  getAccessibilityPermissionStatus,
  requestAccessibilityPermission,
  navigateOrExitSetupWizardViaAccessibility,
  type SetupWizardDetectionResult,
  type AccessibilityPermissionStatus,
  type SetupWizardNavigationResult,
} from '../utils/setupWizardDetector';
import { WorkbenchIllustrationCard } from './WorkbenchIllustrationCard';

interface DeviceStagingHubProps {
  selectedProfile: OEMProfile;
  onSelectProfile: (profile: OEMProfile) => void;
  oemProfiles: OEMProfile[];
  isDeviceProvisioned: boolean;
  onExecuteSetupExit: (telemetry?: {
    durationMs?: number;
    stdout?: string;
    transportLabel?: string;
  }) => void;
  adminState: DeviceAdminState;
  onRequestAdmin: () => void;
  onGrantAdmin: (isOwner?: boolean) => void;
  onRevokeAdmin: () => void;
  onDismissViaAdmin: () => void;
  developerState: DeviceDeveloperState;
  onToggleAdbDebugging: (enabled?: boolean) => void;
  onToggleOemUnlock: (enabled?: boolean) => void;
  onFlashPartition: (partition: string, filename: string) => void;
  stagingLatencyMs: number | null;
  bootLatencyHistory: BootLatencyRecord[];
  telemetryEvents: TelemetryEvent[];
  onClearTelemetry: () => void;
  compatibilityReport: CompatibilityReport;
  onOpenDiagnostics: () => void;
  triggerConfig: WizardExitTriggerConfig;
  onOpenTriggerSettings: () => void;
  onNavigateTab: (tab: any) => void;
  onOpenLegalDisclaimer: () => void;
  onOpenCopilot?: () => void;
  onResetProvisionState?: () => void;
  onOpenSecurityModal?: () => void;
  onExecuteShortcut?: (shortcut: 'settings' | 'notifications' | 'quick_settings' | 'home') => void;
  onOpenRecoveryTriage?: () => void;
  onOpenFactoryReset?: () => void;
  onOpenCommandBus?: () => void;
  onOpenScanner?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
  externalWizardIntent?: StagingIntentRequest | null;
  onClearExternalWizardIntent?: () => void;
  hostViewMode?: 'mobile' | 'desktop';
  operatorMode?: boolean;
}

export function DeviceStagingHub({
  selectedProfile,
  onSelectProfile,
  oemProfiles,
  isDeviceProvisioned,
  onExecuteSetupExit,
  adminState,
  onRequestAdmin,
  onGrantAdmin,
  onRevokeAdmin,
  onDismissViaAdmin,
  developerState,
  onToggleAdbDebugging,
  onToggleOemUnlock,
  onFlashPartition,
  stagingLatencyMs,
  bootLatencyHistory,
  telemetryEvents,
  onClearTelemetry,
  compatibilityReport,
  onOpenDiagnostics,
  triggerConfig,
  onOpenTriggerSettings,
  onNavigateTab,
  onOpenLegalDisclaimer,
  onOpenCopilot,
  onResetProvisionState,
  onOpenSecurityModal,
  onExecuteShortcut,
  onOpenRecoveryTriage,
  onOpenFactoryReset,
  onOpenCommandBus,
  onOpenScanner,
  onLogTelemetry,
  externalWizardIntent,
  onClearExternalWizardIntent,
  hostViewMode = 'desktop',
  operatorMode = false,
}: DeviceStagingHubProps) {
  const [showFastbootModal, setShowFastbootModal] = useState(false);
  const [showSixTapQrModal, setShowSixTapQrModal] = useState(false);
  const [showApiStudioModal, setShowApiStudioModal] = useState(false);
  const [fastbootFeedback, setFastbootFeedback] = useState<string | null>(null);
  const [shortcutFeedback, setShortcutFeedback] = useState<string | null>(null);
  const [hostBridgeStatus, setHostBridgeStatus] = useState<HostBridgeStatus>({ online: false });
  const [autoGrantPermissions, setAutoGrantPermissions] = useState<boolean>(true);
  const [stagingFeedback, setStagingFeedback] = useState<string | null>(null);
  const [activeWizardIntent, setActiveWizardIntent] = useState<StagingIntentRequest | null>(null);
  const [usbConnected, setUsbConnected] = useState<boolean>(() => sharedWebUsbAdb.isConnected());
  const prevUsbConnectedRef = useRef<boolean>(usbConnected);
  const prevProvisionedRef = useRef<boolean>(isDeviceProvisioned);
  const [provisionAnimKey, setProvisionAnimKey] = useState<number>(0);
  const [showLabTools, setShowLabTools] = useState<boolean>(false);
  const [activeWorkbenchTab, setActiveWorkbenchTab] = useState<
    'zero_adb' | 'bench_adb' | 'uem_bridge' | 'cloud_fleet' | 'device_tools'
  >(() => (sharedWebUsbAdb.isConnected() ? 'bench_adb' : 'zero_adb'));

  // Connected Auto-Stage Pipeline state (Day-0 + Manifest + Active Multi-UEM Blueprint)
  const [scanInput, setScanInput] = useState<string>('');
  const [scannedManifestMatch, setScannedManifestMatch] = useState<{
    manifestName: string;
    device: ManifestDeviceRow;
  } | null>(null);
  const [manifestCount, setManifestCount] = useState<number>(() => loadActiveManifestSnapshot()?.rows.length ?? 0);
  const [activeBlueprintName, setActiveBlueprintName] = useState<string>(() => loadActiveUemBlueprint().blueprintName);
  const [isAutoStaging, setIsAutoStaging] = useState<boolean>(false);
  const [autoStageProgress, setAutoStageProgress] = useState<string | null>(null);
  const [autoStageResult, setAutoStageResult] = useState<AutoStagePipelineResult | null>(null);
  const [hubRebootPhase, setHubRebootPhase] = useState<RebootDaemonPhase>('idle');
  const [hubRebootMsg, setHubRebootMsg] = useState<string | null>(null);
  const [isHubDpcBusy, setIsHubDpcBusy] = useState<boolean>(false);
  const [setupDetection, setSetupDetection] = useState<SetupWizardDetectionResult | null>(null);
  const [a11yPermStatus, setA11yPermStatus] = useState<AccessibilityPermissionStatus | null>(null);
  const [a11yNavResult, setA11yNavResult] = useState<SetupWizardNavigationResult | null>(null);
  const [a11yFeedback, setA11yFeedback] = useState<string | null>(null);
  const [isA11yBusy, setIsA11yBusy] = useState<boolean>(false);

  const handleProbeSetupWizardAndA11y = async () => {
    setIsA11yBusy(true);
    setA11yFeedback(null);
    try {
      const [det, perm] = await Promise.all([
        detectSetupWizardState({
          extraPackages: [selectedProfile.setupPackage, ...(selectedProfile.secondaryPackages || [])],
        }),
        getAccessibilityPermissionStatus(),
      ]);
      setSetupDetection(det);
      setA11yPermStatus(perm);
      setA11yFeedback(
        det.error ||
          `Detected state=${det.state} (${det.confidence}% confidence) · Accessibility=${
            perm.isTargetServiceEnabled ? 'enabled' : 'disabled'
          }`
      );
      onLogTelemetry?.(
        det.inSetupWizard ? 'warn' : 'info',
        `Setup Wizard probe: state=${det.state} (${det.confidence}%), focused=${det.focusedPackage || 'none'}, a11y=${perm.isTargetServiceEnabled}`
      );
    } finally {
      setIsA11yBusy(false);
    }
  };

  const handleRequestA11yPermission = async (strategy: 'auto_adb_then_ui' | 'settings_ui') => {
    setIsA11yBusy(true);
    try {
      const res = await requestAccessibilityPermission({ strategy });
      setA11yPermStatus(res.status);
      setA11yFeedback(res.message);
      onLogTelemetry?.(res.ok ? 'success' : 'warn', res.message, res.executedCommand);
    } finally {
      setIsA11yBusy(false);
    }
  };

  const handleNavigateOrExitSetup = async (mode: 'navigate_steps' | 'auto' | 'exit_direct') => {
    setIsA11yBusy(true);
    try {
      const res = await navigateOrExitSetupWizardViaAccessibility({
        mode,
        targetWizardPackage: selectedProfile.setupPackage,
      });
      setA11yNavResult(res);
      setSetupDetection(res.afterDetection);
      setA11yFeedback(res.message);
      if (res.exitedSetupWizard) {
        setProvisionAnimKey((k) => k + 1);
        onExecuteSetupExit({
          durationMs: 420,
          stdout: `A11Y_SETUP_EXIT=${res.afterDetection.state}`,
          transportLabel: 'Accessibility Navigator',
        });
      }
      onLogTelemetry?.(res.ok ? 'success' : 'warn', res.message);
    } finally {
      setIsA11yBusy(false);
    }
  };

  useEffect(() => {
    const refreshContext = () => {
      setManifestCount(loadActiveManifestSnapshot()?.rows.length ?? 0);
      setActiveBlueprintName(loadActiveUemBlueprint().blueprintName);
    };
    refreshContext();
    window.addEventListener('focus', refreshContext);
    return () => window.removeEventListener('focus', refreshContext);
  }, [activeWorkbenchTab]);

  const handleManifestBarcodeScan = (rawCode: string) => {
    const clean = rawCode.trim();
    if (!clean) {
      setScannedManifestMatch(null);
      return;
    }
    const hit = lookupManifestDevice(clean);
    setScannedManifestMatch(hit);
    if (hit) {
      onLogTelemetry?.(
        'success',
        `Scanned unit ${hit.device.serialNumber} matched in ${hit.manifestName} (Row #${hit.device.rowNumber} · ${hit.device.deviceModel})`
      );
    } else {
      onLogTelemetry?.('info', `Scanned ${clean} (not found in active manifest; will stage with live USB serial)`);
    }
  };

  const handleRunConnectedAutoStage = async () => {
    setIsAutoStaging(true);
    setAutoStageResult(null);
    setAutoStageProgress('Checking live WebUSB ADB transport...');
    try {
      if (!sharedWebUsbAdb.isConnected()) {
        await sharedWebUsbAdb.connectAndAuthenticate((msg) => setAutoStageProgress(msg), true);
        setUsbConnected(sharedWebUsbAdb.isConnected());
      }
      const res = await executeDay0AutoStageOnTransport(sharedWebUsbAdb, {
        selectedProfile,
        scannedOverrideSerial: scanInput.trim() || undefined,
        autoGrantPermissions,
        onProgress: (msg) => setAutoStageProgress(msg),
      });
      setAutoStageResult(res);
      setAutoStageProgress(null);
      if (res.ok) {
        setProvisionAnimKey((k) => k + 1);
        onExecuteSetupExit({
          durationMs: res.durationMs,
          stdout: `AUTO_STAGE_UEM=${res.blueprintApplied}`,
          transportLabel: 'Auto-Stage + Multi-UEM',
        });
        onLogTelemetry?.(
          'success',
          `Auto-Stage completed for ${res.serial} in ${res.durationMs}ms (Blueprint: ${res.blueprintApplied}${
            res.manifestMatched ? ` · Manifest Row #${res.manifestMatched.rowNumber}` : ''
          })`
        );
      } else {
        onLogTelemetry?.('warn', `Auto-Stage failed for ${res.serial}: ${res.error || 'ADB error'}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'WebUSB connection required for Auto-Stage';
      setAutoStageProgress(null);
      setAutoStageResult({
        ok: false,
        serial: scanInput.trim() || 'USB-DISCONNECTED',
        model: selectedProfile.name,
        imei: '',
        durationMs: 0,
        manifestMatched: scannedManifestMatch?.device ?? null,
        manifestName: scannedManifestMatch?.manifestName ?? null,
        blueprintApplied: activeBlueprintName,
        appliedCommandsCount: 0,
        error: msg,
      });
    } finally {
      setIsAutoStaging(false);
    }
  };

  const handleHubRebootAndVerifyDaemon = async () => {
    const primaryWiz = selectedProfile.setupPackage || 'com.google.android.setupwizard';
    setHubRebootPhase('issuing_reboot');
    setHubRebootMsg('Initiating hardware reboot & monitoring Setup Wizard boot daemon...');
    const report = await executeRebootAndMonitorDaemon({
      targetWizardPackage: primaryWiz,
      secondaryWizardPackages: selectedProfile.secondaryPackages,
      forceTerminateIfStillActive: true,
      onPhaseChange: (phase, msg) => {
        setHubRebootPhase(phase);
        setHubRebootMsg(msg);
      },
      onLog: (tag, level, msg) => {
        onLogTelemetry?.(
          level === 'E' || level === 'W' ? 'warn' : level === 'I' ? 'info' : 'action',
          `[${tag}] ${msg}`
        );
      },
    });
    setUsbConnected(sharedWebUsbAdb.isConnected());
    if (report.ok) {
      setProvisionAnimKey((k) => k + 1);
      onExecuteSetupExit({
        durationMs: report.elapsedMs,
        stdout: `BOOT_DAEMON_VERIFIED=${report.bootCompleted} BOOT_COUNT=${report.bootCountAfter} WIZARD_STOPPED=${report.wizardTerminated}`,
        transportLabel: report.transport,
      });
    }
  };

  const handleHubRepairWebUsbDaemon = async () => {
    const primaryWiz = selectedProfile.setupPackage || 'com.google.android.setupwizard';
    try {
      setHubRebootMsg('Requesting WebUSB ADB interface after device reboot...');
      await sharedWebUsbAdb.connectAndAuthenticate((msg) => setHubRebootMsg(msg), true);
      setUsbConnected(sharedWebUsbAdb.isConnected());
      const report = await auditPostRebootDaemonState({
        targetWizardPackage: primaryWiz,
        secondaryWizardPackages: selectedProfile.secondaryPackages,
        forceTerminateIfStillActive: true,
        onPhaseChange: (phase, msg) => {
          setHubRebootPhase(phase);
          setHubRebootMsg(msg);
        },
        onLog: (tag, level, msg) => {
          onLogTelemetry?.(
            level === 'E' || level === 'W' ? 'warn' : level === 'I' ? 'info' : 'action',
            `[${tag}] ${msg}`
          );
        },
      });
      if (report.ok) {
        setProvisionAnimKey((k) => k + 1);
        onExecuteSetupExit({
          durationMs: report.elapsedMs,
          stdout: `BOOT_DAEMON_VERIFIED=${report.bootCompleted} WIZARD_STOPPED=${report.wizardTerminated}`,
          transportLabel: report.transport,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to re-pair WebUSB handset.';
      setHubRebootPhase('error');
      setHubRebootMsg(msg);
      onLogTelemetry?.('warn', `WebUSB post-reboot re-pair failed: ${msg}`);
    }
  };

  const handleHubQuickTestDpcPreset = async () => {
    const primaryWiz = selectedProfile.setupPackage || 'com.google.android.setupwizard';
    setIsHubDpcBusy(true);
    try {
      const cmd = [
        'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver 2>&1 || true',
        `pm disable-user --user 0 ${primaryWiz} 2>/dev/null || pm hide ${primaryWiz} 2>/dev/null || true`,
        'settings put global device_provisioned 1',
        'settings put secure user_setup_complete 1',
        'am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000',
      ].join(' && ');
      const res = await executeLiveAdbShell(cmd);
      if (res.ok) {
        onGrantAdmin(true);
        setProvisionAnimKey((k) => k + 1);
        setHubRebootPhase('verified');
        setHubRebootMsg(
          `[${res.transport}] TestDPC Device Owner preset + Setup Wizard suppress applied (${res.latencyMs ?? 0}ms).`
        );
        onLogTelemetry?.(
          'success',
          `TestDPC Device Owner preset executed via ${res.transport}`,
          cmd
        );
      } else {
        const errMsg = res.error || 'Hardware required: connect USB or Host Bridge first.';
        setHubRebootPhase('error');
        setHubRebootMsg(errMsg);
        onLogTelemetry?.('warn', `TestDPC preset aborted: ${errMsg}`, cmd);
      }
    } finally {
      setIsHubDpcBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    const unsubHost = sharedHostWsClient.subscribe((snap) => {
      if (!active) return;
      if (snap.connected && snap.authenticated) {
        setHostBridgeStatus({
          online: true,
          hostname: snap.hostname,
          platform: snap.platform,
          arch: snap.arch,
          latencyMs: snap.latencyMs ?? 1,
        });
      } else if (!snap.connecting) {
        setHostBridgeStatus((prev) =>
          prev.online ? { online: false, error: snap.error } : prev
        );
      }
    });

    void pingHostBridge(loadHostBridgeConfig(), { silent: true }).then((st) => {
      if (active) setHostBridgeStatus(st);
    });
    const syncUsb = () => {
      if (active) setUsbConnected(sharedWebUsbAdb.isConnected());
    };
    const usb = getSafeNavigatorUsb();
    try {
      if (usb?.addEventListener) {
        usb.addEventListener('connect', syncUsb);
        usb.addEventListener('disconnect', syncUsb);
      }
    } catch {
      // Ignore WebUSB listener errors inside restricted iframes
    }
    return () => {
      active = false;
      unsubHost();
      try {
        if (usb?.removeEventListener) {
          usb.removeEventListener('connect', syncUsb);
          usb.removeEventListener('disconnect', syncUsb);
        }
      } catch {
        // ignore
      }
    };
  }, []);

  useEffect(() => {
    if (externalWizardIntent) {
      setActiveWizardIntent(externalWizardIntent);
      onClearExternalWizardIntent?.();
    }
  }, [externalWizardIntent, onClearExternalWizardIntent]);

  useEffect(() => {
    if (!prevUsbConnectedRef.current && usbConnected && activeWorkbenchTab === 'zero_adb') {
      setActiveWorkbenchTab('bench_adb');
    }
    prevUsbConnectedRef.current = usbConnected;
  }, [usbConnected, activeWorkbenchTab]);

  useEffect(() => {
    if (isDeviceProvisioned && !prevProvisionedRef.current) {
      setProvisionAnimKey((k) => k + 1);
    }
    prevProvisionedRef.current = isDeviceProvisioned;
  }, [isDeviceProvisioned]);

  const isHardwareReady = usbConnected || hostBridgeStatus.online;

  void onRequestAdmin;
  void onGrantAdmin;
  void onRevokeAdmin;
  void onDismissViaAdmin;
  void compatibilityReport;
  void triggerConfig;
  void onOpenTriggerSettings;
  void onOpenCopilot;

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Focused Hero Card with Isometric Day-0 Bench Schematic */}
      <section className="rounded-3xl p-6 sm:p-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          <div className="xl:col-span-7 flex flex-col justify-between gap-5">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                  Day-0 Staging Bench &amp; Multi-UEM Bridge
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-slate-700 dark:text-slate-300 font-medium">{selectedProfile.name}</span>
                <span aria-hidden="true">·</span>
                <span className={`font-medium ${isHardwareReady ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>
                  {usbConnected
                    ? 'USB-C OTG Paired'
                    : hostBridgeStatus.online
                    ? `Hub Live (${hostBridgeStatus.hostname || 'Companion'})`
                    : 'Hardware Standby'}
                </span>
                {isDeviceProvisioned && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      key={`hero-prov-${provisionAnimKey}`}
                      className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400"
                    >
                      <AnimatedSuccessCheckmark sizeClass="w-4 h-4" />
                      <span>Device Provisioned</span>
                    </span>
                  </>
                )}
              </div>

              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                Enterprise Fleet Staging Bench
              </h1>

              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
                Stage factory-sealed or ADB-off handsets via 6-Tap QR, MTP Push, Serial AT, Google Zero-Touch API, or Pre-OS flashers—or execute full ADB shell provisioning when USB Debugging is enabled.
              </p>
            </div>

            {/* 3 Primary Actions */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  setActiveWizardIntent({
                    id: 'exit_setup',
                    autoGrantPermissions,
                  })
                }
                className={`min-h-[42px] px-4 py-2.5 rounded-xl font-semibold text-sm shadow-xs transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap text-white ${
                  isDeviceProvisioned
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {isDeviceProvisioned ? (
                  <React.Fragment key={`cta-prov-${provisionAnimKey}`}>
                    <AnimatedSuccessCheckmark variant="on-primary" sizeClass="w-4 h-4" />
                    <span>Device Provisioned · Stage Again</span>
                  </React.Fragment>
                ) : (
                  <>
                    <Zap className="w-4 h-4 fill-white" />
                    <span>Exit Setup Wizard</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveWizardIntent({ id: 'pair_usb' })}
                className={`min-h-[42px] px-4 py-2.5 rounded-xl font-semibold text-sm border transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                  usbConnected
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-950'
                    : 'bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-700'
                }`}
              >
                <Usb className={`w-4 h-4 ${usbConnected ? 'text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-slate-400'}`} />
                <span>{usbConnected ? 'USB Paired' : 'Pair USB'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSixTapQrModal(true)}
                className="min-h-[42px] px-4 py-2.5 rounded-xl font-semibold text-sm border bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-700 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <QrCode className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>6-Tap QR</span>
              </button>
            </div>
          </div>

          <div className="xl:col-span-5">
            <WorkbenchIllustrationCard illustrationId="staging_bench" compact={true} className="h-full" />
          </div>
        </div>

        {stagingFeedback && (
          <div
            key={`feedback-prov-${provisionAnimKey}`}
            className="text-xs font-mono px-4 py-2.5 rounded-xl border bg-emerald-50 dark:bg-emerald-950/50 text-emerald-950 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800 flex items-center gap-2"
          >
            <AnimatedSuccessCheckmark sizeClass="w-4 h-4" />
            <span>{stagingFeedback}</span>
          </div>
        )}

        {/* Compact Single-Row Target Profile & Collapsible Bench Utilities */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <span className="font-medium text-slate-600 dark:text-slate-400">Target OEM:</span>
              <select
                value={selectedProfile.id}
                onChange={(e) => {
                  const prof = oemProfiles.find((p) => p.id === e.target.value) || oemProfiles[0];
                  onSelectProfile(prof);
                }}
                className="rounded-lg px-2.5 py-1.5 font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
              >
                {oemProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.manufacturer})
                  </option>
                ))}
              </select>
            </div>

            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 select-none">
              <input
                type="checkbox"
                checked={autoGrantPermissions}
                onChange={(e) => setAutoGrantPermissions(e.target.checked)}
                className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
              />
              <span>Auto-grant PowerStage permissions &amp; suppress Setup Wizard</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('custom-launcher')}
              className="px-3 py-1.5 rounded-lg font-semibold text-xs border bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Custom Startup Launcher</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveWizardIntent({ id: 'alt_usb' })}
              className="px-3 py-1.5 rounded-lg font-semibold text-xs border bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-950 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-800 transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Cpu className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Zero-ADB USB (MTP / AT / AOA)</span>
            </button>
            {isDeviceProvisioned && onResetProvisionState && (
              <button
                type="button"
                onClick={onResetProvisionState}
                className="px-2.5 py-1.5 rounded-lg font-medium text-xs border bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>Reset OOBE</span>
              </button>
            )}
            {!operatorMode && (
              <button
                type="button"
                onClick={() => setShowLabTools((v) => !v)}
                className={`px-3 py-1.5 rounded-lg font-semibold text-xs border transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  showLabTools
                    ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>{showLabTools ? 'Hide Bench Tools' : 'Bench & Lab Tools'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Secondary Utilities Drawer (Engineering Mode) */}
        {!operatorMode && showLabTools && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setActiveWizardIntent({ id: 'hub_setup' })}
              className="px-3 py-1.5 rounded-lg font-medium border bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Laptop className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>{hostBridgeStatus.online ? 'Local Hub Settings' : 'Connect Local Hub'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowApiStudioModal(true)}
              className="px-3 py-1.5 rounded-lg font-medium border bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Server className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>API &amp; CLI Studio</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('terminal')}
              className="px-3 py-1.5 rounded-lg font-medium border bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Terminal className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>ADB Terminal</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('appmanager')}
              className="px-3 py-1.5 rounded-lg font-medium border bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>System Manager</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveWizardIntent({ id: 'alt_usb' })}
              className="px-3 py-1.5 rounded-lg font-medium border bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Cpu className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Serial / MTP / AOA</span>
            </button>
            {hostViewMode === 'desktop' && (
              <>
                <button
                  type="button"
                  onClick={() => setShowFastbootModal(true)}
                  className="px-3 py-1.5 rounded-lg font-medium border bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Cpu className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Fastboot Flash</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('sysinternals')}
                  className="px-3 py-1.5 rounded-lg font-medium border bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Cpu className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Sysinternals</span>
                </button>
                {onOpenRecoveryTriage && (
                  <button
                    type="button"
                    onClick={onOpenRecoveryTriage}
                    className="px-3 py-1.5 rounded-lg font-medium border bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ShieldAlert className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    <span>FRP &amp; Recovery</span>
                  </button>
                )}
                {onOpenFactoryReset && (
                  <button
                    type="button"
                    onClick={onOpenFactoryReset}
                    className="px-3 py-1.5 rounded-lg font-medium border bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    <span>Factory Reset</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={onOpenLegalDisclaimer}
              className="px-3 py-1.5 rounded-lg font-medium border bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ml-auto"
            >
              <Scale className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Policy &amp; Disclaimer</span>
            </button>
          </div>
        )}

        {/* TestDPC & Setup Wizard Boot Daemon Quick Bar */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700 dark:text-slate-300">DPC &amp; Boot Daemon:</span>
            <button
              type="button"
              onClick={() => void handleHubRebootAndVerifyDaemon()}
              disabled={
                hubRebootPhase === 'issuing_reboot' ||
                hubRebootPhase === 'awaiting_disconnect' ||
                hubRebootPhase === 'awaiting_reconnect' ||
                hubRebootPhase === 'polling_boot_completed' ||
                hubRebootPhase === 'auditing_daemon'
              }
              className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Power className="w-3.5 h-3.5" />
              <span>Reboot &amp; Verify Boot Daemon</span>
            </button>
            <button
              type="button"
              disabled={isHubDpcBusy}
              onClick={() => void handleHubQuickTestDpcPreset()}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#0071e3] dark:text-blue-400" />
              <span>{isHubDpcBusy ? 'Applying TestDPC...' : 'Apply TestDPC DO Preset'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('admin')}
              className="px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-950 text-blue-800 dark:text-blue-300 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Open TestDPC Console</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('bootservice')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Cpu className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
              <span>Boot Daemon Studio</span>
            </button>
          </div>
        </div>

        {hubRebootMsg && (
          <div
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-mono flex flex-wrap items-center justify-between gap-2 ${
              hubRebootPhase === 'verified'
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : hubRebootPhase === 'webusb_reselect_needed'
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-200'
                : hubRebootPhase === 'error'
                ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                : 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-slate-900 dark:text-blue-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {hubRebootPhase === 'verified' && <AnimatedSuccessCheckmark sizeClass="w-4 h-4" />}
              <span>{hubRebootMsg}</span>
            </div>
            {hubRebootPhase === 'webusb_reselect_needed' && (
              <button
                type="button"
                onClick={() => void handleHubRepairWebUsbDaemon()}
                className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-sans font-semibold text-xs cursor-pointer whitespace-nowrap"
              >
                Re-Pair USB &amp; Verify Daemon
              </button>
            )}
          </div>
        )}
      </section>

      {/* Focused 4-Tab Core Workbench Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div
          role="tablist"
          aria-label="Staging Bench Sections"
          className="inline-flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: 'zero_adb', label: '0. Zero-ADB Bench (QR / MTP / AT)' },
              { id: 'bench_adb', label: '1. Live Bench & ADB' },
              { id: 'uem_bridge', label: '2. Multi-UEM Bridge' },
              { id: 'cloud_fleet', label: '3. Cloud Fleet & Team' },
              { id: 'device_tools', label: '4. Shortcuts & Permissions' },
            ] as const
          ).map((tab) => {
            const isSelected = activeWorkbenchTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveWorkbenchTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 border ${
                  isSelected
                    ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600 shadow-2xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 0: ZERO-ADB HARDWARE, QR, MTP, SERIAL AT & CLOUD BENCH */}
      {activeWorkbenchTab === 'zero_adb' && (
        <ZeroAdbWorkbench
          selectedProfile={selectedProfile}
          onOpenSixTapQr={() => setShowSixTapQrModal(true)}
          onNavigateTab={(tab) => onNavigateTab(tab)}
          onOpenScanner={onOpenScanner}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {/* TAB 1: LIVE BENCH & ADB + PLUG-AND-GO AUTO-STAGE PIPELINE */}
      {activeWorkbenchTab === 'bench_adb' && (
        <div className="space-y-6">
          {/* Connected Plug-and-Go Auto-Stage Pipeline */}
          <section className="rounded-3xl p-5 sm:p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                    Plug-and-Go Auto-Stage Pipeline
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    Manifest: {manifestCount > 0 ? `${manifestCount.toLocaleString()} devices synced` : 'None loaded'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    UEM Blueprint: {activeBlueprintName}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  1-Click Day-0 Staging + Multi-UEM Policy Push + Manifest Check-Off
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="text"
                  value={scanInput}
                  onChange={(e) => {
                    setScanInput(e.target.value);
                    if (e.target.value.trim() === '') setScannedManifestMatch(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleManifestBarcodeScan(scanInput);
                    }
                  }}
                  placeholder="Scan Serial or IMEI (Enter)..."
                  className="w-56 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
                <button
                  type="button"
                  disabled={isAutoStaging}
                  onClick={() => void handleRunConnectedAutoStage()}
                  className="min-h-[38px] px-4 py-2 rounded-xl font-semibold text-xs bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 text-white transition cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{isAutoStaging ? 'Running Auto-Stage...' : 'Run Auto-Stage Pipeline'}</span>
                </button>
              </div>
            </div>

            {scannedManifestMatch && (
              <div className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-mono text-slate-800 dark:text-slate-200">
                  Manifest Match Row #{scannedManifestMatch.device.rowNumber}:{' '}
                  <strong className="text-slate-900 dark:text-slate-100">{scannedManifestMatch.device.serialNumber}</strong>
                  {scannedManifestMatch.device.imei && (
                    <span className="text-slate-500 dark:text-slate-400 ml-2">IMEI {scannedManifestMatch.device.imei}</span>
                  )}
                  <span className="font-sans text-slate-700 dark:text-slate-300 ml-2">
                    · {scannedManifestMatch.device.deviceModel}
                    {scannedManifestMatch.device.batchCode ? ` (${scannedManifestMatch.device.batchCode})` : ''}
                  </span>
                </div>
                <span className="text-blue-700 dark:text-blue-400 font-semibold">Queued for Auto-Stage</span>
              </div>
            )}

            {autoStageProgress && (
              <div className="px-4 py-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-xs font-mono text-blue-900 dark:text-blue-200">
                {autoStageProgress}
              </div>
            )}

            {autoStageResult && (
              <div
                key={`autostage-res-${provisionAnimKey}`}
                className={`px-4 py-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  autoStageResult.ok
                    ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
                    : 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {autoStageResult.ok && (
                    <AnimatedSuccessCheckmark sizeClass="w-4 h-4" className="mt-0.5" />
                  )}
                  <div className="space-y-0.5">
                    <div className="font-semibold">
                      {autoStageResult.ok
                        ? `Staged ${autoStageResult.serial} (${autoStageResult.model}) in ${autoStageResult.durationMs}ms`
                        : `Auto-Stage failed for ${autoStageResult.serial}: ${autoStageResult.error}`}
                    </div>
                  <div className="font-mono text-[11px] opacity-85">
                    UEM Blueprint: {autoStageResult.blueprintApplied} ({autoStageResult.appliedCommandsCount} commands)
                    {autoStageResult.manifestMatched
                      ? ` · Manifest Row #${autoStageResult.manifestMatched.rowNumber} marked ${
                          autoStageResult.ok ? 'PASSED' : 'FAILED'
                        }`
                      : ''}
                    {autoStageResult.receiptRunId ? ` · Receipt ${autoStageResult.receiptRunId}` : ''}
                  </div>
                </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('warehouse-hud')}
                  className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                >
                  View in Warehouse HUD
                </button>
              </div>
            )}
          </section>

          <div id="instant-adb" className="scroll-mt-20">
            <InstantAdbWorkbench
              selectedProfile={selectedProfile}
              usbConnected={usbConnected}
              hostBridgeStatus={hostBridgeStatus}
              onUsbConnectedChange={setUsbConnected}
              onHostBridgeStatusChange={setHostBridgeStatus}
              onOpenSixTapQr={() => setShowSixTapQrModal(true)}
              onOpenApiCliStudio={() => setShowApiStudioModal(true)}
              onLogTelemetry={onLogTelemetry}
              onExecuteSetupExit={onExecuteSetupExit}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6">
              <BootLatencyChart
                history={bootLatencyHistory}
                currentLatencyMs={stagingLatencyMs}
              />
            </div>
            <div className="lg:col-span-6">
              <TelemetryLog
                events={telemetryEvents}
                onClear={onClearTelemetry}
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MULTI-UEM POLICY BRIDGE */}
      {activeWorkbenchTab === 'uem_bridge' && (
        <div id="uem-suite" className="scroll-mt-20">
          <Suspense
            fallback={
              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Loading Multi-UEM Policy Bridge...
              </div>
            }
          >
            <EnterpriseUemSuperSuite
              selectedProfile={selectedProfile}
              usbConnected={usbConnected}
              onOpenSixTapQr={() => setShowSixTapQrModal(true)}
              onLogTelemetry={onLogTelemetry}
            />
          </Suspense>
        </div>
      )}

      {/* TAB 3: CLOUD FLEET INVENTORY & TEAM GOVERNANCE */}
      {activeWorkbenchTab === 'cloud_fleet' && (
        <div id="cloud-fleet" className="scroll-mt-20">
          <CloudFleetInventorySection
            selectedProfile={selectedProfile}
            usbConnected={usbConnected}
            onOpenSixTapQr={() => setShowSixTapQrModal(true)}
            onLogTelemetry={onLogTelemetry}
          />
        </div>
      )}

      {/* TAB 4: DEVICE SHORTCUTS, STATUS & PERMISSION AUTOMATION */}
      {activeWorkbenchTab === 'device_tools' && (
        <div className="space-y-6">
          <section id="hardware-hub" className="scroll-mt-20 rounded-3xl p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Live Hardware Status &amp; Direct Shortcuts
                </h2>
                <p className="text-xs mt-1 text-slate-500 dark:text-slate-400">
                  Direct ADB actions and real-time device status for attached USB handsets
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveWizardIntent({ id: 'flag_setup_complete' })}
                  title="adb shell settings put secure user_setup_complete 1 && settings put global device_provisioned 1"
                  className="px-3 py-2 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Flag Setup Complete</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveWizardIntent({ id: 'launch_deferred_setup' })}
                  className="px-3 py-2 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                >
                  <Terminal className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                  <span>Deferred Setup</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveWizardIntent({ id: 'shortcut_settings' })}
                  className="px-3 py-2 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                >
                  <Settings className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                  <span>Settings</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveWizardIntent({ id: 'shortcut_notifications' })}
                  className="px-3 py-2 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                >
                  <Bell className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                  <span>Notifications</span>
                </button>

                {onOpenSecurityModal && (
                  <button
                    type="button"
                    onClick={onOpenSecurityModal}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                    <span>Locks &amp; Biometrics</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onOpenDiagnostics}
                  className="px-3 py-2 rounded-xl border text-xs font-medium transition flex items-center gap-1.5 cursor-pointer bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                  <span>Diagnostics</span>
                </button>

                {onOpenCommandBus && (
                  <button
                    type="button"
                    onClick={onOpenCommandBus}
                    className="px-3 py-2 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    <Terminal className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                    <span>Command Bar</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onNavigateTab('unified-adb')}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>ADB &amp; Shell Hub</span>
                </button>
              </div>
            </div>

            {shortcutFeedback && (
              <div
                key={`shortcut-${shortcutFeedback}`}
                className="mb-4 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs flex items-center gap-2"
              >
                <AnimatedSuccessCheckmark variant="blue" sizeClass="w-4 h-4" />
                <span className="font-mono">{shortcutFeedback}</span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
              <div className="p-3.5 rounded-2xl border bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 space-y-1">
                <span className="text-[11px] font-medium block text-slate-500 dark:text-slate-400">Device Model</span>
                <div className="text-sm font-bold truncate text-slate-900 dark:text-slate-100">{selectedProfile.name}</div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">ARM64-v8a · {selectedProfile.manufacturer}</div>
              </div>

              <div className="p-3.5 rounded-2xl border bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 space-y-1">
                <span className="text-[11px] font-medium block text-slate-500 dark:text-slate-400">Provisioning State</span>
                <div className="flex items-center gap-1.5">
                  {isDeviceProvisioned ? (
                    <React.Fragment key={`card-prov-${provisionAnimKey}`}>
                      <AnimatedSuccessCheckmark sizeClass="w-4 h-4" />
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">Device Provisioned</span>
                    </React.Fragment>
                  ) : (
                    <>
                      <span className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-500" />
                      <span className="font-bold text-slate-900 dark:text-slate-100">Setup Pending</span>
                    </>
                  )}
                </div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  USER_SETUP_COMPLETE={isDeviceProvisioned ? '1' : '0'}
                </div>
              </div>

              <div className="p-3.5 rounded-2xl border bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 space-y-1">
                <span className="text-[11px] font-medium block text-slate-500 dark:text-slate-400">Phone Link</span>
                <div className="flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${isHardwareReady ? 'bg-blue-600' : 'bg-slate-400 dark:bg-slate-500'}`} />
                  <span className={`font-bold ${isHardwareReady ? 'text-blue-700 dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'}`}>
                    {usbConnected
                      ? 'USB-C OTG Live'
                      : hostBridgeStatus.online
                      ? 'Companion Live'
                      : 'Not Paired'}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  {hostBridgeStatus.online
                    ? `${hostBridgeStatus.hostname || 'Local Hub'} (${hostBridgeStatus.latencyMs ?? 1}ms)`
                    : usbConnected
                    ? sharedWebUsbAdb.getSessionInfo()?.productName || 'WebUSB ADB Authorized'
                    : 'Click Pair USB'}
                </div>
              </div>

              <div className="p-3.5 rounded-2xl border bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 space-y-1">
                <span className="text-[11px] font-medium block text-slate-500 dark:text-slate-400">Bootloader Lock</span>
                <div className="flex items-center gap-1.5">
                  <Lock className={`w-3.5 h-3.5 ${developerState.isBootloaderUnlocked ? 'text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-slate-400'}`} />
                  <span className={`font-bold ${developerState.isBootloaderUnlocked ? 'text-blue-700 dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'}`}>
                    {developerState.isBootloaderUnlocked ? 'UNLOCKED' : 'LOCKED'}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">AVB 2.0 · Verified Boot</div>
              </div>

              <div className="p-3.5 rounded-2xl border bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 space-y-1">
                <span className="text-[11px] font-medium block text-slate-500 dark:text-slate-400">Device Admin DPC</span>
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className={`w-3.5 h-3.5 ${adminState.isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'}`} />
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    {adminState.isActive ? (adminState.isDeviceOwner ? 'Device Owner' : 'Active') : 'Unbound'}
                  </span>
                </div>
                <div className="text-[10px] font-mono truncate text-slate-500 dark:text-slate-400">
                  {adminState.hiddenPackages.length} pkgs hidden
                </div>
              </div>

              <div className="p-3.5 rounded-2xl border bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 space-y-1">
                <span className="text-[11px] font-medium block text-slate-500 dark:text-slate-400">Post-Boot Speed</span>
                <div className="text-sm font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                  {stagingLatencyMs !== null ? `${stagingLatencyMs.toFixed(1)}ms` : 'Pending USB'}
                </div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">OOBE Disarm Speed</div>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="p-6 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-2xl border bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700">
                  <Layers className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    System Manager &amp; Activity Controller
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Inspect and toggle activities, packages &amp; background services
                  </p>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Invoke activities (<code className="text-slate-900 dark:text-slate-200 font-mono">am start -n</code>), trigger services (<code className="text-slate-900 dark:text-slate-200 font-mono">am startservice</code>), or disable app components over live ADB.
              </p>

              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigateTab('appmanager')}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <span>Launch App Manager</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('oem-api')}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 transition cursor-pointer"
                >
                  OEM API Gateway
                </button>
              </div>
            </div>

            <div className="p-6 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-2xl border bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700">
                  <Key className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    Privileged Permission Automation
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Zero-touch pm grant &amp; appops set pipeline
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="p-2.5 rounded-xl border bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-950 dark:text-blue-200">
                  <div className="font-bold flex items-center gap-1.5 text-blue-700 dark:text-blue-400">
                    <Check className="w-3.5 h-3.5" />
                    <span>GRANT → PowerStage</span>
                  </div>
                  <div className="text-[10px] text-slate-700 dark:text-slate-300 mt-1 space-y-0.5">
                    <div>• WRITE_SECURE_SETTINGS</div>
                    <div>• PACKAGE_USAGE_STATS</div>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl border bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100">
                  <div className="font-bold flex items-center gap-1.5 text-slate-800 dark:text-slate-200">
                    <ShieldAlert className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                    <span>DECLINE → Setup Wizard</span>
                  </div>
                  <div className="text-[10px] text-slate-600 dark:text-slate-400 mt-1 space-y-0.5">
                    <div className="truncate">• {selectedProfile.setupPackage}</div>
                    <div>• pm disable-user --user 0</div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setActiveWizardIntent({ id: 'apply_permissions' })}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Grant PowerStage &amp; Decline Setup</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveWizardIntent({ id: 'decline_setup_only' })}
                  className="px-3 py-2 rounded-xl text-xs font-semibold border bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 transition cursor-pointer"
                >
                  Decline Setup Only
                </button>
              </div>
            </div>
          </div>

          <section className="p-6 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Setup Wizard State Detector &amp; Accessibility Navigator
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Detects active Setup Wizard state via provisioning flags, window focus, and running processes, requests Android Accessibility permission, and traverses UI controls or exits Setup Wizard.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isA11yBusy}
                  onClick={() => void handleProbeSetupWizardAndA11y()}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {isA11yBusy ? 'Inspecting...' : 'Detect Setup Wizard State'}
                </button>
                <button
                  type="button"
                  disabled={isA11yBusy}
                  onClick={() => void handleRequestA11yPermission('auto_adb_then_ui')}
                  className="px-3.5 py-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-950 text-blue-800 dark:text-blue-300 text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Request Accessibility Permission
                </button>
                <button
                  type="button"
                  disabled={isA11yBusy}
                  onClick={() => void handleRequestA11yPermission('settings_ui')}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Open Accessibility Settings
                </button>
                <button
                  type="button"
                  disabled={isA11yBusy}
                  onClick={() => void handleNavigateOrExitSetup('auto')}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Navigate / Exit Setup Wizard
                </button>
              </div>
            </div>

            {a11yNavResult?.pausedForAccountVerification?.shouldPauseAutomation && (
              <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      {a11yNavResult.pausedForAccountVerification.kind ===
                      'enterprise_account_verification'
                        ? 'Enterprise Verification Screen Detected — Automation Paused'
                        : 'Factory Reset Protection / Account Verification Screen — Automation Paused'}
                    </span>
                  </div>
                  {onOpenRecoveryTriage && (
                    <button
                      type="button"
                      onClick={onOpenRecoveryTriage}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Open FRP &amp; ZTE Unclaim Triage
                    </button>
                  )}
                </div>
                <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
                  {a11yNavResult.pausedForAccountVerification.operatorActionRequired}
                </p>
                {a11yNavResult.pausedForAccountVerification.matchedSignals.length > 0 && (
                  <div className="font-mono text-[11px] text-amber-800/90 dark:text-amber-300/90">
                    Signals: {a11yNavResult.pausedForAccountVerification.matchedSignals.join(' · ')}
                  </div>
                )}
              </div>
            )}

            {a11yFeedback && (
              <div className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-mono text-slate-800 dark:text-slate-200">
                {a11yFeedback}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Setup Wizard State</div>
                <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {setupDetection
                    ? `${setupDetection.state} (${setupDetection.confidence}%)`
                    : isDeviceProvisioned
                      ? 'provisioned (local)'
                      : 'Not scanned yet'}
                </div>
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate">
                  {setupDetection
                    ? `device_provisioned=${setupDetection.deviceProvisioned ? 1 : 0} · user_setup=${setupDetection.userSetupComplete ? 1 : 0}`
                    : `Target: ${selectedProfile.setupPackage}`}
                </div>
              </div>

              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Accessibility Permission</div>
                <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                  {a11yPermStatus
                    ? a11yPermStatus.isTargetServiceEnabled
                      ? 'Granted & Bound'
                      : 'Not Enabled'
                    : 'Pending Check'}
                </div>
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate">
                  {a11yPermStatus
                    ? `WRITE_SECURE=${a11yPermStatus.writeSecureSettingsGranted ? 'granted' : 'denied'} · ${a11yPermStatus.enabledServices.length} active`
                    : 'com.powerstage.staging/.service.IntroScreenGuardAccessibilityService'}
                </div>
              </div>

              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Foreground Focus &amp; Steps</div>
                <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 truncate">
                  {setupDetection?.focusedPackage || 'Awaiting device scan'}
                </div>
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                  {a11yNavResult
                    ? `${a11yNavResult.stepsExecuted.length} step(s) executed · exited=${a11yNavResult.exitedSetupWizard}`
                    : 'Supports Skip / Next / Agree / Home exit'}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {showFastbootModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-3xl p-6 shadow-xl space-y-5 border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <Cpu className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <h3 className="font-bold text-base">Fastboot &amp; OEM Firmware Flasher</h3>
              </div>
              <button
                onClick={() => setShowFastbootModal(false)}
                className="p-1.5 rounded-lg cursor-pointer text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                ✕
              </button>
            </div>

            {fastbootFeedback && (
              <div
                key={`fb-${fastbootFeedback}`}
                className={`p-3 rounded-xl border text-xs font-mono flex items-center gap-2 ${
                  fastbootFeedback.includes('HARDWARE')
                    ? 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                    : 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200'
                }`}
              >
                {fastbootFeedback.includes('HARDWARE') ? (
                  <Check className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                ) : (
                  <AnimatedSuccessCheckmark variant="blue" sizeClass="w-4 h-4" />
                )}
                <span>{fastbootFeedback}</span>
              </div>
            )}

            <div className="p-4 rounded-2xl border bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold block text-slate-900 dark:text-slate-100">OEM Bootloader State</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">fastboot flashing unlock</span>
                </div>
                <button
                  onClick={async () => {
                    if (!sharedWebUsbFastboot.isConnected()) {
                      setFastbootFeedback('[HARDWARE REQUIRED] Pair a handset in Fastboot bootloader mode via Fastboot Flasher workbench first.');
                      return;
                    }
                    onToggleOemUnlock(!developerState.isBootloaderUnlocked);
                    setFastbootFeedback('Dispatched bootloader state toggle over WebUSB Fastboot.');
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold border bg-blue-600 hover:bg-blue-700 text-white border-blue-600 transition cursor-pointer"
                >
                  {developerState.isBootloaderUnlocked ? 'Lock Bootloader' : 'Unlock Bootloader'}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-semibold block text-slate-700 dark:text-slate-300">
                Inspect / Stage Partition Target (Requires WebUSB Fastboot)
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  { part: 'boot', file: 'stock_boot.img' },
                  { part: 'recovery', file: 'recovery.img' },
                  { part: 'dtbo', file: 'dtbo.img' },
                  { part: 'vbmeta', file: 'vbmeta.img' },
                ].map((item) => (
                  <button
                    key={item.part}
                    onClick={() => {
                      if (!sharedWebUsbFastboot.isConnected()) {
                        setFastbootFeedback(`[HARDWARE REQUIRED] Connect WebUSB Fastboot to flash ${item.part}. Use Boot & Flash tab to select a firmware file.`);
                        return;
                      }
                      onFlashPartition(item.part, item.file);
                      setFastbootFeedback(`Dispatched ${item.part} image staging request to active Fastboot transport.`);
                    }}
                    className="p-3 rounded-xl border text-left font-mono cursor-pointer transition bg-slate-50 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 border-slate-200 dark:border-slate-700 text-blue-700 dark:text-blue-400"
                  >
                    flash {item.part}.img
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={() => setShowFastbootModal(false)}
              className="min-h-[44px] w-full py-2.5 rounded-xl font-semibold text-xs cursor-pointer transition bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100"
            >
              Close
            </button>
          </div>
        </div>
      )}

      <AndroidSixTapQrModal
        isOpen={showSixTapQrModal}
        onClose={() => setShowSixTapQrModal(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <PowerStageApiStudioModal
        isOpen={showApiStudioModal}
        onClose={() => setShowApiStudioModal(false)}
        selectedProfile={selectedProfile}
      />

      {activeWizardIntent && (
        <AppErrorBoundary
          compact
          title="USB Connection Wizard Interrupted"
          onReset={() => {
            setActiveWizardIntent(null);
            setUsbConnected(sharedWebUsbAdb.isConnected());
          }}
        >
          <GuidedStagingWizardModal
            intent={activeWizardIntent}
            selectedProfile={selectedProfile}
            onClose={() => {
              setActiveWizardIntent(null);
              setUsbConnected(sharedWebUsbAdb.isConnected());
            }}
            onOpenSixTapQr={() => {
              setActiveWizardIntent(null);
              setShowSixTapQrModal(true);
            }}
            onOpenTransportTab={(tab) => {
              setActiveWizardIntent(null);
              onNavigateTab(tab);
            }}
            onSetupExitCompleted={({ durationMs, stdout, transportLabel }) => {
              onExecuteSetupExit({ durationMs, stdout, transportLabel });
              setProvisionAnimKey((k) => k + 1);
              setUsbConnected(sharedWebUsbAdb.isConnected());
              if (!developerState.isAdbEnabled) {
                onToggleAdbDebugging(true);
              }
              const summary = `Staged via ${transportLabel} in ${durationMs}ms (${stdout || 'OK'})`;
              setStagingFeedback(summary);
              onLogTelemetry?.('success', summary);
              setTimeout(() => setStagingFeedback(null), 5000);
            }}
            onAdbConnected={() => {
              setUsbConnected(sharedWebUsbAdb.isConnected());
              if (!developerState.isAdbEnabled) {
                onToggleAdbDebugging(true);
              }
            }}
            onShortcutCompleted={(shortcut) => {
              onExecuteShortcut?.(shortcut);
              setShortcutFeedback(`Executed ${shortcut} on attached handset.`);
              setTimeout(() => setShortcutFeedback(null), 4000);
            }}
            onHostBridgeStatusChange={setHostBridgeStatus}
            onLogTelemetry={onLogTelemetry}
          />
        </AppErrorBoundary>
      )}
    </div>
  );
}
