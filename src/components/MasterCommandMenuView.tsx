/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Clean-Room Command Lab ('master-menu')
 *
 * Single focused operational canvas uniting:
 *   1. Hero Single-Prompt Elevation & Bootstrap Pipeline (1-Click Connect & Elevate)
 *   2. Live Parallel-Race & Smart Failover Transport Mesh (all 10 methods working together)
 *   3. Workstation UAC & Gemini Foreman Health Watchdog
 *   4. Unified Failover Command Console + Contextual Quick Actions
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Brain,
  CheckCircle2,
  LayoutGrid,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
  Usb,
  Zap,
} from 'lucide-react';
import { OEM_PROFILES } from '../data/oemProfiles';
import type { DeviceAdminState, DeviceDeveloperState, OEMProfile } from '../types';
import type { UsbPlatformDetectionResult } from '../utils/usbPlatformDetector';
import type { TabKey } from './TopNav';
import {
  findCentralModalLauncher,
  type CentralModalActionId,
} from '../constants/centralUiRegistry';
import { PLAIN_CHANNEL_GUIDES } from '../constants/plainEnglishGuides';
import {
  unifiedConsoleBridge,
  type UnifiedBridgeChannelId,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';
import {
  unifiedTransportMesh,
  type UnifiedMeshSnapshot,
} from '../utils/unifiedTransportMesh';
import {
  DEFAULT_SINGLE_PROMPT_CONFIG,
  runSinglePromptUnifiedBootstrap,
  type BootstrapPhaseState,
  type SinglePromptBootstrapConfig,
  type SinglePromptBootstrapReport,
} from '../utils/singlePromptBootstrapper';
import { UnifiedElevationPromptModal } from './UnifiedElevationPromptModal';
import { unifiedLifecycleTrigger } from '../utils/transportLiaisonLifecycle';
import { loadHostBridgeConfig } from '../utils/dualPlaneCommandBus';
import { hotspotControlService } from '../utils/hotspotControlService';
import {
  auditDeviceElevatedPermissions,
  buildFullElevatedStackPlan,
  buildWindowsUacAuditCommand,
  buildWindowsUacConsentCommand,
  executeElevatedPermissionStack,
  parseWindowsUacAuditOutput,
  type WindowsUacAuditReport,
} from '../utils/osPermissionProvisioner';
import {
  geminiForeman,
  type ForemanAutoHealActionId,
  type GeminiForemanSnapshot,
} from '../utils/geminiForemanService';
import { executePairEnableAdbElevatePipeline } from '../utils/pairAdbElevatePipeline';
import { getSafeStandaloneAppUrl } from '../utils/hardwarePolicyGuard';
import { unifiedSystemStream } from '../utils/unifiedSystemStream';

export interface MasterCommandMenuViewProps {
  selectedOem: OEMProfile;
  allOemProfiles?: OEMProfile[];
  onSelectOem: (profile: OEMProfile) => void;
  targetPlatform: 'android' | 'ios';
  onChangeTargetPlatform: (platform: 'android' | 'ios') => void;
  onAutoDetectUsb?: () => void;
  isDetectingUsbOs?: boolean;
  lastUsbDetection?: UsbPlatformDetectionResult | null;
  adminState?: DeviceAdminState;
  developerState?: DeviceDeveloperState;
  onGrantAdmin?: (isOwner?: boolean) => void;
  onRevokeAdmin?: () => void;
  onToggleAdbDebugging?: (enabled?: boolean) => void;
  onToggleOemUnlock?: (enabled?: boolean) => void;
  onOpenTool: (tab: TabKey) => void;
  onOpenModal?: (modalId: CentralModalActionId) => void;
  onOpenToolDrawer?: () => void;
  onOpenNonAdbDebugEnabler?: () => void;
  onTriggerOobeExit: () => void;
  onRebootNormal?: () => void;
  onEnterFastboot?: () => void;
  onEnterRecovery?: () => void;
  onOpenElevatedPermissions: () => void;
  onOpenConsoleBridge: () => void;
  onOpenCopilot: () => void;
  onOpenHardwarePicker: () => void;
  onOpenProtocolSettings: () => void;
  onLogTelemetry: (
    level: 'info' | 'success' | 'warning' | 'error' | 'command',
    message: string,
    command?: string
  ) => void;
}

interface ActionOutputEntry {
  id: string;
  timestamp: string;
  label: string;
  ok: boolean;
  transport: string;
  failoverNote?: string;
  command?: string;
  output: string;
}

const AUTO_HEAL_LABELS: Record<ForemanAutoHealActionId, string> = {
  REPROBE_BRIDGES: 'Race All Transports',
  RUN_VERIFICATION_SUITE: 'Run Verification Suite',
  OPEN_ELEVATED_PERMISSIONS: 'Open Permissions Center',
  OPEN_CONSOLE_BRIDGE: 'Open Standalone Tab / Bridge',
  SWITCH_PREFERRED_TRANSPORT_AUTO: 'Switch Transport to Auto',
  CLEAR_RESOLVED_ISSUES: 'Clear Resolved Warnings',
};

const INITIAL_PHASES: BootstrapPhaseState[] = [
  {
    id: 'mesh_race',
    order: 1,
    label: '1. Parallel Mesh Race',
    status: 'pending',
    detail: 'Races USB, Host 8765, WebView, Room & Hotspot concurrently',
    durationMs: 0,
  },
  {
    id: 'host_uac',
    order: 2,
    label: '2. Host UAC & Policy',
    status: 'pending',
    detail: 'Audits Workstation Admin / UAC elevation posture',
    durationMs: 0,
  },
  {
    id: 'pair_handshake',
    order: 3,
    label: '3. Auto-Pair & Handshake',
    status: 'pending',
    detail: 'Locks target device & exchanges PS_CONVERGE_V1 handshake',
    durationMs: 0,
  },
  {
    id: 'enable_adb',
    order: 4,
    label: '4. Enable ADB',
    status: 'pending',
    detail: 'Commits USB & wireless debugging flags cleanly',
    durationMs: 0,
  },
  {
    id: 'elevate_access',
    order: 5,
    label: '5. Elevate Admin / Root',
    status: 'pending',
    detail: 'Enrolls Device Owner, probes Root & grants 17 permissions',
    durationMs: 0,
  },
  {
    id: 'bootstrap_verify',
    order: 6,
    label: '6. Bootstrap & Verify',
    status: 'pending',
    detail: 'Exits Setup Wizard + verifies Frontier & Foreman health',
    durationMs: 0,
  },
];

export const MasterCommandMenuView: React.FC<MasterCommandMenuViewProps> = ({
  selectedOem,
  allOemProfiles,
  onSelectOem,
  targetPlatform,
  onChangeTargetPlatform,
  onAutoDetectUsb,
  isDetectingUsbOs = false,
  lastUsbDetection,
  adminState,
  developerState,
  onGrantAdmin,
  onRevokeAdmin,
  onToggleAdbDebugging,
  onOpenTool,
  onOpenModal,
  onOpenToolDrawer,
  onOpenNonAdbDebugEnabler,
  onTriggerOobeExit,
  onOpenElevatedPermissions,
  onOpenConsoleBridge,
  onOpenCopilot,
  onLogTelemetry,
}) => {
  const [bridgeSnap, setBridgeSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [meshSnap, setMeshSnap] = useState<UnifiedMeshSnapshot>(() =>
    unifiedTransportMesh.getSnapshot()
  );
  const [foremanSnap, setForemanSnap] = useState<GeminiForemanSnapshot>(() =>
    geminiForeman.getSnapshot()
  );

  const [isPromptOpen, setIsPromptOpen] = useState(false);
  const [bootstrapConfig, setBootstrapConfig] = useState<SinglePromptBootstrapConfig>(
    DEFAULT_SINGLE_PROMPT_CONFIG
  );
  const [isBootstrapping, setIsBootstrapping] = useState(false);
  const [phases, setPhases] = useState<BootstrapPhaseState[]>(INITIAL_PHASES);
  const [lastReport, setLastReport] = useState<SinglePromptBootstrapReport | null>(null);

  const [uacReport, setUacReport] = useState<WindowsUacAuditReport | null>(null);
  const [runningUacAction, setRunningUacAction] = useState(false);
  const [connectingChannelId, setConnectingChannelId] = useState<UnifiedBridgeChannelId | null>(null);
  const [togglingLaneKey, setTogglingLaneKey] = useState<string | null>(null);
  const [runningActionId, setRunningActionId] = useState<string | null>(null);
  const [customShellInput, setCustomShellInput] = useState('');
  const [actionOutputs, setActionOutputs] = useState<ActionOutputEntry[]>([]);

  const [runningTierSuite, setRunningTierSuite] = useState(false);
  const [runningForemanAi, setRunningForemanAi] = useState(false);
  const [runningAutoHealId, setRunningAutoHealId] = useState<ForemanAutoHealActionId | null>(null);
  const [foremanOpen, setForemanOpen] = useState(false);

  const oemCatalog = allOemProfiles && allOemProfiles.length > 0 ? allOemProfiles : OEM_PROFILES;

  const pushOutput = (entry: Omit<ActionOutputEntry, 'id' | 'timestamp'>) => {
    const stamped: ActionOutputEntry = {
      ...entry,
      id: `out_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString(),
    };
    setActionOutputs((prev) => [stamped, ...prev].slice(0, 16));
    unifiedSystemStream.publish({
      sourceTool: `CommandLab/${entry.transport}`,
      plane: entry.transport.includes('foreman') ? 'foreman' : 'app',
      osiLayer: 7,
      action: entry.label,
      level: entry.ok ? 'success' : 'warn',
      ok: entry.ok,
      command: entry.command,
      output: entry.failoverNote ? `${entry.output} (${entry.failoverNote})` : entry.output,
    });
  };

  const launchModal = (id: CentralModalActionId, fallback?: () => void) => {
    geminiForeman.recordAction(`Launched overlay: ${id}`);
    if (onOpenModal) {
      onOpenModal(id);
      return;
    }
    fallback?.();
  };

  const handleRunSinglePromptBootstrap = async (cfg: SinglePromptBootstrapConfig) => {
    setBootstrapConfig(cfg);
    setIsPromptOpen(false);
    if (isBootstrapping) return;

    setIsBootstrapping(true);
    geminiForeman.recordAction('Started Single-Prompt Unified Bootstrap');
    try {
      const report = await runSinglePromptUnifiedBootstrap({
        config: {
          ...cfg,
          setupPackage: selectedOem.setupPackage,
        },
        onTriggerOobeExit,
        onProgress: (nextPhases) => setPhases(nextPhases),
      });
      setLastReport(report);
      setPhases(report.phases);
      if (report.uacReport) setUacReport(report.uacReport);

      pushOutput({
        label: 'Unified Single-Prompt Bootstrap',
        ok: report.ok,
        transport: report.primaryChannelId ? String(report.primaryChannelId) : 'mesh',
        output: report.summary,
      });
      onLogTelemetry(report.ok ? 'success' : 'info', report.summary);
    } catch (err: any) {
      const msg = err?.message || 'Unified bootstrap encountered an unexpected error.';
      pushOutput({
        label: 'Unified Single-Prompt Bootstrap',
        ok: false,
        transport: 'error',
        output: msg,
      });
      geminiForeman.reportIssue('bridge', msg, 'error');
      onLogTelemetry('error', msg);
    } finally {
      setIsBootstrapping(false);
    }
  };

  const bootstrapRef = useRef(handleRunSinglePromptBootstrap);
  bootstrapRef.current = handleRunSinglePromptBootstrap;

  useEffect(() => {
    const unsubBridge = unifiedConsoleBridge.subscribe(setBridgeSnap);
    const unsubMesh = unifiedTransportMesh.subscribe(setMeshSnap);
    const unsubForeman = geminiForeman.subscribe(setForemanSnap);

    const onRunUnified = () => {
      void bootstrapRef.current(DEFAULT_SINGLE_PROMPT_CONFIG);
    };
    window.addEventListener('powerstage:run-unified-convergence', onRunUnified);

    return () => {
      unsubBridge();
      unsubMesh();
      unsubForeman();
      window.removeEventListener('powerstage:run-unified-convergence', onRunUnified);
    };
  }, []);

  const handleRaceAllChannels = async () => {
    setRunningActionId('mesh_race');
    geminiForeman.recordAction('Raced all 14 transport lanes');
    try {
      const snap = await unifiedTransportMesh.raceAllChannels(true);
      const summary =
        snap.liveCount > 0
          ? `Primary lane locked: ${snap.primaryLabel} (${snap.standbyChannelIds.length} standby failover lane${snap.standbyChannelIds.length === 1 ? '' : 's'}, ${snap.lastRaceDurationMs}ms race).`
          : `Raced all 14 channels in ${snap.lastRaceDurationMs}ms — 0 live hardware channels attached yet.`;
      pushOutput({
        label: 'Parallel Transport Race',
        ok: snap.liveCount > 0,
        transport: snap.primaryChannelId || 'mesh',
        output: summary,
      });
      onLogTelemetry(snap.liveCount > 0 ? 'success' : 'info', summary);
    } finally {
      setRunningActionId(null);
    }
  };

  const handleConnectChannel = async (channelId: UnifiedBridgeChannelId) => {
    setConnectingChannelId(channelId);
    geminiForeman.recordAction(`Connecting channel: ${channelId}`);
    try {
      const result = await unifiedConsoleBridge.connectChannel(channelId);
      if (result.ok) {
        await unifiedTransportMesh.raceAllChannels(false);
      }
      pushOutput({
        label: `Connect ${channelId}`,
        ok: result.ok,
        transport: channelId,
        output: result.message,
      });
      onLogTelemetry(result.ok ? 'success' : 'warning', result.message);
      if (!result.ok) {
        geminiForeman.reportIssue('bridge', `${channelId}: ${result.message}`, 'warn');
      }
    } catch (err: any) {
      const msg = err?.message || `Failed to connect ${channelId}`;
      pushOutput({ label: `Connect ${channelId}`, ok: false, transport: channelId, output: msg });
      onLogTelemetry('error', msg);
    } finally {
      setConnectingChannelId(null);
    }
  };

  const handleToggleLaneUsbDebugging = async (channelId: UnifiedBridgeChannelId) => {
    const key = `${channelId}:usb`;
    setTogglingLaneKey(key);
    geminiForeman.recordAction(`Toggling USB Debugging on ${channelId}`);
    try {
      const res = await unifiedConsoleBridge.toggleChannelUsbDebugging(channelId);
      pushOutput({
        label: `USB Debug (${channelId})`,
        ok: res.ok,
        transport: channelId,
        output: res.message,
      });
      onToggleAdbDebugging?.(res.enabled);
      onLogTelemetry(res.ok ? 'success' : 'info', res.message);
    } finally {
      setTogglingLaneKey((prev) => (prev === key ? null : prev));
    }
  };

  const handleToggleLaneAdbAuth = async (channelId: UnifiedBridgeChannelId) => {
    const key = `${channelId}:auth`;
    setTogglingLaneKey(key);
    geminiForeman.recordAction(`Toggling ADB Auth on ${channelId}`);
    try {
      const res = await unifiedConsoleBridge.toggleChannelAdbAuth(channelId);
      pushOutput({
        label: `ADB Auth (${channelId})`,
        ok: res.ok,
        transport: channelId,
        output: res.message,
      });
      onLogTelemetry(res.ok ? 'success' : 'info', res.message);
    } finally {
      setTogglingLaneKey((prev) => (prev === key ? null : prev));
    }
  };

  const handleShellWithFailover = async (id: string, label: string, shellCmd: string) => {
    setRunningActionId(id);
    geminiForeman.recordAction(`Executed via Failover Mesh: ${label}`);
    onLogTelemetry('command', `Mesh Failover: ${label}`, shellCmd);
    try {
      const res = await unifiedTransportMesh.executeWithMeshFailover(shellCmd);
      const outText =
        res.stdout ||
        res.stderr ||
        res.error ||
        (res.ok ? 'Completed cleanly.' : 'Execution failed.');
      const failoverNote = res.failoverTriggered
        ? `Recovered via failover (${res.recoveredFromChannelId} -> ${res.usedChannelId})`
        : undefined;
      pushOutput({
        label,
        ok: res.ok,
        transport: res.transport,
        failoverNote,
        command: shellCmd,
        output: outText,
      });
      onLogTelemetry(res.ok ? 'success' : 'warning', `${label}: ${res.ok ? 'OK' : outText}`);
      if (!res.ok) {
        geminiForeman.reportIssue('device', `${label}: ${outText}`, 'warn');
      }
    } catch (err: any) {
      const msg = err?.message || 'Mesh execution error.';
      pushOutput({ label, ok: false, transport: 'mesh', command: shellCmd, output: msg });
      onLogTelemetry('error', msg);
    } finally {
      setRunningActionId(null);
    }
  };

  const handleDispatchCommand = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const raw = customShellInput.trim();
    if (!raw) return;

    setRunningActionId('custom_cmd');
    geminiForeman.recordAction(`Command Lab Dispatch: ${raw}`);
    onLogTelemetry('command', `Command Lab: ${raw}`, raw);

    try {
      const hasExplicitPlane = /^(both|all|host|pc|hotspot|hs|switchboard|room|fastboot|fb|ios|lockdown|serial|at|universal|usb|mtp|aoa|hid|udp|quic|h3|sctp|dccp|osi|l[1-7]|app|bridge|conn|connect)\s*:/i.test(
        raw
      );

      if (!hasExplicitPlane) {
        const res = await unifiedTransportMesh.executeWithMeshFailover(raw);
        pushOutput({
          label: `Mesh Shell · ${res.transport}`,
          ok: res.ok,
          transport: res.transport,
          failoverNote: res.failoverTriggered
            ? `Auto-failover from ${res.recoveredFromChannelId} to ${res.usedChannelId}`
            : undefined,
          command: raw,
          output: res.stdout || res.stderr || res.error || '(no output)',
        });
        onLogTelemetry(res.ok ? 'success' : 'warning', `${res.transport}: ${res.ok ? 'OK' : res.error || 'Failed'}`);
        return;
      }

      const hsState = bridgeSnap.hotspotState;
      const res = await unifiedConsoleBridge.executeCommand(raw, {
        preferredPlane: 'auto',
        hostConfig: loadHostBridgeConfig(),
        hotspotTarget: {
          ip: hsState.targetGatewayIp,
          port: hsState.targetGatewayPort,
        },
        onAppAction: async (actionCmd) => {
          const clean = actionCmd.trim().toLowerCase();
          if (clean === 'stage-device' || clean === 'exit-oobe') {
            onTriggerOobeExit();
            return { ok: true, message: `Exited Setup Wizard for ${selectedOem.name}.` };
          }
          if (clean === 'unify' || clean === 'bootstrap') {
            void handleRunSinglePromptBootstrap(bootstrapConfig);
            return { ok: true, message: 'Launched 6-phase unified bootstrap.' };
          }
          if (clean === 'hotspot-on') {
            const st = await hotspotControlService.setControlHotspotEnabled(true);
            return { ok: true, message: `Control Hotspot enabled (:9877). ${st.lastActionResult || ''}` };
          }
          if (clean === 'hotspot-off') {
            const st = await hotspotControlService.setControlHotspotEnabled(false);
            return { ok: true, message: `Control Hotspot disabled. ${st.lastActionResult || ''}` };
          }
          if (clean.startsWith('modal:')) {
            const modalId = clean.slice(6).trim() as CentralModalActionId;
            if (!findCentralModalLauncher(modalId)) {
              return { ok: false, message: `Unknown overlay "${modalId}".` };
            }
            launchModal(modalId);
            return { ok: true, message: `Opened overlay ${modalId}.` };
          }
          if (clean.startsWith('tab:')) {
            const target = clean.slice(4).trim() as TabKey;
            onOpenTool(target);
            return { ok: true, message: `Switched to ${target}.` };
          }
          return { ok: false, message: `Unsupported app action: ${actionCmd}` };
        },
      });

      pushOutput({
        label: `Bus · ${res.modeTag}`,
        ok: res.ok,
        transport: res.modeTag,
        command: raw,
        output: res.output || '(no output)',
      });
    } finally {
      setRunningActionId(null);
    }
  };

  const handleAuditWindowsUac = async () => {
    setRunningUacAction(true);
    geminiForeman.recordAction('Audited Windows UAC & Token Integrity');
    try {
      const cmd = buildWindowsUacAuditCommand();
      const res = await unifiedConsoleBridge.executeCommand(cmd, { preferredPlane: 'host' });
      const parsed = parseWindowsUacAuditOutput(res.output);
      setUacReport(parsed);
      pushOutput({
        label: 'Windows UAC Integrity Audit',
        ok: res.ok && parsed.ok,
        transport: res.modeTag,
        output: parsed.ok
          ? `${parsed.integrityLevel} Integrity (${parsed.username}) · UAC=${parsed.uacEnabled ? 'Enabled' : 'Disabled'} · PromptPolicy=${parsed.consentPromptBehaviorAdmin}`
          : parsed.recommendation || parsed.error || 'UAC audit unavailable',
      });
      onLogTelemetry(
        parsed.integrityLevel === 'High' ? 'success' : 'info',
        parsed.recommendation || parsed.error || 'UAC audit completed'
      );
    } finally {
      setRunningUacAction(false);
    }
  };

  const handleTriggerWindowsUac = async () => {
    setRunningUacAction(true);
    geminiForeman.recordAction('Triggered Windows UAC -Verb RunAs Consent');
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.pro';
      const cmd = buildWindowsUacConsentCommand('usb_policy', origin);
      const res = await unifiedConsoleBridge.executeCommand(cmd, { preferredPlane: 'host' });
      pushOutput({
        label: 'Windows UAC Consent (-Verb RunAs)',
        ok: res.ok,
        transport: res.modeTag,
        output: res.output || 'Dispatched elevated PowerShell consent prompt.',
      });
      await handleAuditWindowsUac();
    } finally {
      setRunningUacAction(false);
    }
  };

  const handleGrantFullStack = async () => {
    setRunningActionId('grant_stack');
    try {
      const plan = buildFullElevatedStackPlan('com.powerstage.staging');
      const report = await executeElevatedPermissionStack(plan, async (cmd) => {
        const res = await unifiedTransportMesh.executeWithMeshFailover(cmd);
        return {
          ok: res.ok,
          transport: res.transport,
          stdout: res.stdout,
          stderr: res.stderr,
          error: res.error,
        };
      });
      const audit = await auditDeviceElevatedPermissions('com.powerstage.staging', async (cmd) => {
        const res = await unifiedTransportMesh.executeWithMeshFailover(cmd);
        return {
          ok: res.ok,
          transport: res.transport,
          stdout: res.stdout,
          stderr: res.stderr,
          error: res.error,
        };
      });
      unifiedTransportMesh.setConvergenceContext({
        authorityLevel: audit.hasRootShell
          ? 'root'
          : audit.isDeviceOwner || audit.isActiveAdmin
            ? 'device_owner_admin'
            : audit.grantedCount > 0
              ? 'elevated_adb_appops'
              : 'standard',
      });
      pushOutput({
        label: 'Elevated Permission Stack',
        ok: report.succeeded > 0,
        transport: 'mesh_failover',
        output: `${report.succeeded}/${report.results.length} grants executed · Live audit: ${audit.grantedCount}/${audit.totalCount} active (${audit.isDeviceOwner ? 'Device Owner' : 'ADB Shell'}).`,
      });
    } finally {
      setRunningActionId(null);
    }
  };

  const handleRunVerification = async () => {
    setRunningTierSuite(true);
    try {
      const summary = await geminiForeman.runFullAppVerificationSuite();
      pushOutput({
        label: 'Live & Protocol Verification Suite',
        ok: summary.failed === 0,
        transport: 'foreman_suite',
        output: `${summary.passed}/${summary.checks.length} checks passed (${summary.totalDurationMs}ms).`,
      });
    } finally {
      setRunningTierSuite(false);
    }
  };

  const handleConsultForeman = async () => {
    setRunningForemanAi(true);
    try {
      const report = await geminiForeman.requestForemanAnalysis('command_lab_manual');
      setForemanOpen(true);
      if (report) {
        pushOutput({
          label: `Gemini Foreman · ${report.overallStatus}`,
          ok: report.overallStatus !== 'ACTION_REQUIRED',
          transport: report.model,
          output: report.foremanSummary,
        });
      }
    } finally {
      setRunningForemanAi(false);
    }
  };

  const handleAutoHeal = async (actionId: ForemanAutoHealActionId) => {
    setRunningAutoHealId(actionId);
    try {
      if (actionId === 'OPEN_CONSOLE_BRIDGE') {
        const url = getSafeStandaloneAppUrl();
        if (url && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url).catch(() => null);
        }
        onOpenConsoleBridge();
        return;
      }
      if (actionId === 'REPROBE_BRIDGES') {
        await handleRaceAllChannels();
      }
      const msg = await geminiForeman.executeAutoHealAction(actionId);
      pushOutput({
        label: `Auto-Heal: ${AUTO_HEAL_LABELS[actionId]}`,
        ok: true,
        transport: 'foreman',
        output: msg,
      });
    } finally {
      setRunningAutoHealId(null);
    }
  };

  const completedPhases = phases.filter((p) => p.status === 'completed').length;

  return (
    <div className="space-y-8 text-slate-900 dark:text-slate-100">
      {/* Single Combined Authorization Prompt Modal */}
      <UnifiedElevationPromptModal
        isOpen={isPromptOpen}
        onClose={() => setIsPromptOpen(false)}
        initialConfig={bootstrapConfig}
        isBusy={isBootstrapping}
        onAuthorizeAndRun={(cfg) => void handleRunSinglePromptBootstrap(cfg)}
      />

      {/* ===================================================================== */}
      {/* 1. HERO CONVERGENCE PIPELINE                                          */}
      {/* ===================================================================== */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{targetPlatform === 'ios' ? 'Apple iOS' : 'Android'}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedOem.name}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {meshSnap.liveCount > 0
                  ? `${meshSnap.primaryLabel} + ${meshSnap.standbyChannelIds.length} standby`
                  : 'No live channel yet'}
              </span>
              {meshSnap.authorityLevel !== 'standard' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    Authority: {meshSnap.authorityLevel}
                  </span>
                </>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
              One prompt to connect, pair, elevate, and link every tool
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Approve hardware and privilege access once. PowerStage races all 14 transport methods concurrently, locks onto the fastest healthy channel with automatic mid-session failover, enables ADB, elevates to Admin or Root, and shares that live session across every workbench.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => unifiedLifecycleTrigger.openForChannel('auto')}
              className="h-9 px-3.5 rounded-lg border border-rose-300/90 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/30 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:hover:bg-rose-600 dark:hover:border-rose-600 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Reset &amp; Provision</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRaceAllChannels()}
              disabled={meshSnap.isRacing || runningActionId === 'mesh_race'}
              className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${meshSnap.isRacing ? 'animate-spin' : ''}`}
              />
              <span>Race Transports</span>
            </button>

            {onOpenToolDrawer && (
              <button
                type="button"
                onClick={onOpenToolDrawer}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span>All Tools</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsPromptOpen(true)}
              disabled={isBootstrapping}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
            >
              <Zap className="w-3.5 h-3.5 shrink-0" />
              <span>{isBootstrapping ? 'Bootstrapping…' : 'Connect & Elevate'}</span>
            </button>
          </div>
        </div>

        {/* Target Device Bar */}
        <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Target Operating System"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <button
                type="button"
                onClick={() => onChangeTargetPlatform('android')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  targetPlatform === 'android'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Android
              </button>
              <button
                type="button"
                onClick={() => onChangeTargetPlatform('ios')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  targetPlatform === 'ios'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Apple iOS
              </button>
            </div>

            {targetPlatform === 'android' && (
              <select
                aria-label="Select Target Manufacturer Profile"
                value={selectedOem.id}
                onChange={(e) => {
                  const found = oemCatalog.find((p) => p.id === e.target.value);
                  if (found) onSelectOem(found);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-600"
              >
                {oemCatalog.map((oem) => (
                  <option key={oem.id} value={oem.id}>
                    {oem.manufacturer} · {oem.name}
                  </option>
                ))}
              </select>
            )}

            {onAutoDetectUsb && (
              <button
                type="button"
                onClick={onAutoDetectUsb}
                disabled={isDetectingUsbOs}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Usb className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>{isDetectingUsbOs ? 'Scanning USB…' : 'Detect Plugged Device'}</span>
              </button>
            )}
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {lastUsbDetection && lastUsbDetection.platform !== 'unknown'
              ? `${lastUsbDetection.deviceLabel}`
              : meshSnap.convergedDeviceLabel || 'Waiting for device attachment'}
          </div>
        </div>

        {/* 6-Phase Horizontal Convergence Stepper (Flat Hairline Grid) */}
        <div className="mt-6 rounded-xl border border-slate-200/90 dark:border-slate-800/90 overflow-hidden grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-px bg-slate-200/80 dark:bg-slate-800/80">
          {phases.map((phase) => {
            const stateBg =
              phase.status === 'completed'
                ? 'bg-emerald-50/40 dark:bg-emerald-950/25'
                : phase.status === 'running'
                  ? 'bg-blue-50/50 dark:bg-blue-950/30'
                  : phase.status === 'failed'
                    ? 'bg-rose-50/50 dark:bg-rose-950/25'
                    : 'bg-slate-50/70 dark:bg-slate-950/70';

            const statusLabel =
              phase.status === 'completed'
                ? 'Done'
                : phase.status === 'running'
                  ? 'Running'
                  : phase.status === 'failed'
                    ? 'Failed'
                    : phase.status === 'degraded'
                      ? 'Standby'
                      : 'Pending';

            const statusTextClass =
              phase.status === 'completed'
                ? 'text-emerald-700 dark:text-emerald-400'
                : phase.status === 'running'
                  ? 'text-blue-700 dark:text-blue-400'
                  : phase.status === 'failed'
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-slate-500 dark:text-slate-400';

            return (
              <div
                key={phase.id}
                className={`p-3.5 transition-colors ${stateBg}`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                  <span className={statusTextClass}>{statusLabel}</span>
                  {phase.durationMs > 0 && (
                    <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500">
                      {phase.durationMs}ms
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {phase.label}
                </div>
                <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  {phase.detail}
                </p>
              </div>
            );
          })}
        </div>

        {lastReport && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
              {lastReport.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              )}
              <span>{lastReport.summary}</span>
            </div>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {completedPhases}/6 stages · {lastReport.failoverRecoveries} failovers
            </span>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* 2. PARALLEL TRANSPORT MESH + HOST UAC & GEMINI FOREMAN                */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Cols: Live 10-Channel Parallel Mesh Data Table */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Unified Transport Mesh (Parallel Race &amp; Failover)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Primary channel executes immediately; connected standby lanes take over automatically if a cable or socket drops.
              </p>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {meshSnap.liveCount}/{meshSnap.totalChannels} live · {meshSnap.totalCommandsRouted} routed
            </div>
          </div>

          {meshSnap.lastFailoverEvent && (
            <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-amber-50/60 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
              <span>
                Smart failover active: recovered from <strong>{meshSnap.lastFailoverEvent.fromChannel}</strong> to{' '}
                <strong>{meshSnap.lastFailoverEvent.toChannel}</strong> ({meshSnap.lastFailoverEvent.recoveryMs}ms)
              </span>
              <span className="font-mono tabular-nums">{meshSnap.failoverCount} total</span>
            </div>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {meshSnap.lanes.map((lane) => {
              const guide = PLAIN_CHANNEL_GUIDES[lane.channelId];
              const isBusy = connectingChannelId === lane.channelId;
              const isConnected = lane.status === 'connected';
              const roleText =
                lane.role === 'primary'
                  ? 'Primary Active'
                  : lane.role === 'standby'
                    ? 'Standby Failover'
                    : lane.role === 'ready'
                      ? 'Ready'
                      : lane.role === 'unsupported'
                        ? 'Needs Standalone Chrome'
                        : 'Standby';

              return (
                <div
                  key={lane.channelId}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {lane.label}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                      <span
                        className={`font-medium ${
                          lane.role === 'primary'
                            ? 'text-blue-600 dark:text-blue-400 font-semibold'
                            : lane.role === 'standby'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : lane.role === 'unsupported'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {roleText}
                      </span>
                      {lane.latencyMs > 0 && isConnected && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {lane.latencyMs}ms
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {guide ? guide.whenToPick : lane.detail}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      aria-pressed={lane.usbDebuggingEnabled}
                      disabled={togglingLaneKey === `${lane.channelId}:usb`}
                      onClick={() => void handleToggleLaneUsbDebugging(lane.channelId)}
                      title={`Toggle USB Debugging on ${lane.label}`}
                      className={`px-2 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors disabled:opacity-50 ${
                        lane.usbDebuggingEnabled
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {togglingLaneKey === `${lane.channelId}:usb`
                        ? 'USB Debug…'
                        : `USB Debug: ${lane.usbDebuggingEnabled ? 'ON' : 'OFF'}`}
                    </button>
                    <button
                      type="button"
                      aria-pressed={lane.adbAuthEnabled}
                      disabled={togglingLaneKey === `${lane.channelId}:auth`}
                      onClick={() => void handleToggleLaneAdbAuth(lane.channelId)}
                      title={`Toggle ADB Auth / RSA Trust on ${lane.label}`}
                      className={`px-2 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors disabled:opacity-50 ${
                        lane.adbAuthEnabled
                          ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {togglingLaneKey === `${lane.channelId}:auth`
                        ? 'ADB Auth…'
                        : `ADB Auth: ${lane.adbAuthEnabled ? 'ON' : 'OFF'}`}
                    </button>
                    {isConnected && lane.role !== 'primary' && (
                      <button
                        type="button"
                        onClick={() => unifiedTransportMesh.promoteChannel(lane.channelId)}
                        className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        Make Primary
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleConnectChannel(lane.channelId)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                        isConnected
                          ? 'border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {isBusy ? 'Connecting…' : isConnected ? 'Re-Verify' : 'Connect'}
                    </button>
                    <button
                      type="button"
                      onClick={() => unifiedLifecycleTrigger.openForChannel(lane.channelId)}
                      title={`1-Click Connect, Pair, Elevate, Reset & Provision from ${lane.label}`}
                      className="px-2.5 py-1.5 rounded-md border border-rose-200/90 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/30 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:hover:bg-rose-600 dark:hover:border-rose-600 text-rose-700 dark:text-rose-300 text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Reset &amp; Stage</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right 5 Cols: Host UAC + Device Privilege Posture + Foreman Watchdog */}
        <div className="lg:col-span-5 space-y-6">
          {/* Privilege & Workstation UAC */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Workstation &amp; Device Privileges
              </h2>
              <button
                type="button"
                onClick={onOpenElevatedPermissions}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Permissions Center
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Windows UAC / Host Rights
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    {uacReport?.ok
                      ? `${uacReport.integrityLevel} integrity · ${uacReport.username}`
                      : 'Audit via Host Bridge 8765 when fixing USB drivers'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={runningUacAction}
                    onClick={() => void handleAuditWindowsUac()}
                    className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    Audit UAC
                  </button>
                  <button
                    type="button"
                    disabled={runningUacAction}
                    onClick={() => void handleTriggerWindowsUac()}
                    className="px-2.5 py-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap"
                  >
                    Elevate PC
                  </button>
                </div>
              </div>

              <div className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Target Device Authority
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    {adminState?.isActive
                      ? adminState.isDeviceOwner
                        ? 'Device Owner Admin active'
                        : 'Active Admin armed'
                      : `Authority: ${meshSnap.authorityLevel}`}
                    {' · '}
                    ADB {developerState?.isAdbEnabled ? 'On' : 'Standby'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      adminState?.isActive ? onRevokeAdmin?.() : onGrantAdmin?.(true)
                    }
                    className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    {adminState?.isActive ? 'Disarm Boss' : 'Arm Boss'}
                  </button>
                  <button
                    type="button"
                    disabled={runningActionId === 'grant_stack'}
                    onClick={() => void handleGrantFullStack()}
                    className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    17 Grants
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Gemini Foreman Watchdog */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Brain className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    System Health Watchdog
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {foremanSnap.openIssueCount} open warnings · {foremanSnap.persistentIssueCount} recurring
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setForemanOpen((v) => !v)}
                className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                {foremanOpen ? 'Hide Details' : 'Inspect'}
              </button>
            </div>

            {foremanSnap.latestReport && (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {foremanSnap.latestReport.foremanSummary}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={runningForemanAi}
                onClick={() => void handleConsultForeman()}
                className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {runningForemanAi ? 'Analyzing…' : 'Diagnose Health'}
              </button>
              <button
                type="button"
                disabled={runningTierSuite}
                onClick={() => void handleRunVerification()}
                className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {runningTierSuite ? 'Testing…' : 'Run Verification Suite'}
              </button>
              <button
                type="button"
                onClick={onOpenCopilot}
                className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Ask Copilot
              </button>
            </div>

            {foremanOpen && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                {foremanSnap.latestReport?.autoHealActions &&
                  foremanSnap.latestReport.autoHealActions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {foremanSnap.latestReport.autoHealActions.map((act) => (
                        <button
                          key={act}
                          type="button"
                          disabled={runningAutoHealId === act}
                          onClick={() => void handleAutoHeal(act)}
                          className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold cursor-pointer"
                        >
                          {AUTO_HEAL_LABELS[act] || act}
                        </button>
                      ))}
                    </div>
                  )}

                {foremanSnap.latestVerification && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {foremanSnap.latestVerification.checks.slice(0, 6).map((row) => (
                      <div
                        key={row.id}
                        className="py-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="truncate text-slate-700 dark:text-slate-300">
                          {row.name}
                        </span>
                        <span
                          className={`font-mono tabular-nums font-semibold shrink-0 ${
                            row.status === 'pass'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : row.status === 'warn'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {row.status.toUpperCase()} · {row.durationMs}ms
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 3. UNIFIED FAILOVER COMMAND CONSOLE + CONTEXTUAL QUICK ACTIONS        */}
      {/* ===================================================================== */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Unified Failover Command Console
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Plain ADB commands auto-failover across live lanes</span>
            <span aria-hidden="true">·</span>
            <span>
              Prefixes: <code className="font-mono">host:</code>{' '}
              <code className="font-mono">udp:</code>{' '}
              <code className="font-mono">quic:</code>{' '}
              <code className="font-mono">sctp:</code>{' '}
              <code className="font-mono">dccp:</code>{' '}
              <code className="font-mono">osi:</code>{' '}
              <code className="font-mono">fastboot:</code>{' '}
              <code className="font-mono">serial:</code>{' '}
              <code className="font-mono">ios:</code>{' '}
              <code className="font-mono">room:</code>
            </span>
          </div>
        </div>

        <form onSubmit={(e) => void handleDispatchCommand(e)} className="flex gap-2">
          <input
            type="text"
            value={customShellInput}
            onChange={(e) => setCustomShellInput(e.target.value)}
            placeholder="Type any ADB shell or prefixed protocol command (e.g. getprop ro.product.model, host:whoami)..."
            className="flex-1 min-w-0 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
          />
          <button
            type="submit"
            disabled={runningActionId === 'custom_cmd'}
            className="px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Run</span>
          </button>
        </form>

        {/* Contextual Top 6 Quick Actions (Everything else sits neatly in ⌘K Drawer) */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTriggerOobeExit}
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3 h-3 text-blue-600 dark:text-blue-400" />
            <span>Exit Setup Wizard</span>
          </button>
          <button
            type="button"
            onClick={() =>
              void handleShellWithFailover(
                'probe_id',
                'Probe Device Identity',
                'echo "$(getprop ro.product.manufacturer) $(getprop ro.product.model) | Android $(getprop ro.build.version.release)"'
              )
            }
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
          >
            Probe Phone Info
          </button>
          <button
            type="button"
            onClick={() => void handleShellWithFailover('battery', 'Battery Check', 'dumpsys battery | head -n 10')}
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
          >
            Check Battery
          </button>
          <button
            type="button"
            onClick={() =>
              void executePairEnableAdbElevatePipeline({ packageName: 'com.powerstage.staging' }).then(
                (r) =>
                  pushOutput({
                    label: 'Pair -> ADB -> Elevate',
                    ok: r.ok,
                    transport: r.transport,
                    output: r.summary,
                  })
              )
            }
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
          >
            Pair + ADB + Elevate
          </button>
          <button
            type="button"
            onClick={() => launchModal('screen_mirror')}
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
          >
            Screen Mirror
          </button>
          <button
            type="button"
            onClick={() =>
              onOpenNonAdbDebugEnabler
                ? onOpenNonAdbDebugEnabler()
                : onOpenTool('switchboard')
            }
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
          >
            USB Debug Helper
          </button>
          <button
            type="button"
            onClick={() => {
              onToggleAdbDebugging?.();
            }}
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
          >
            Toggle ADB Flag
          </button>
          {onOpenToolDrawer && (
            <button
              type="button"
              onClick={onOpenToolDrawer}
              className="px-3 py-1.5 rounded-md text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer ml-auto"
            >
              <span>Browse all 135+ tools</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Clean Tabular Output Feed */}
        {actionOutputs.length > 0 ? (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 divide-y divide-slate-800 max-h-72 overflow-y-auto">
            {actionOutputs.map((entry) => (
              <div key={entry.id} className="p-3.5 space-y-1 font-mono text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-2">
                    <span className={entry.ok ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                      {entry.ok ? 'OK' : 'ERR'}
                    </span>
                    <span className="text-slate-200 font-semibold">{entry.label}</span>
                    <span className="text-slate-500">· {entry.transport}</span>
                    {entry.failoverNote && (
                      <span className="text-amber-300">· {entry.failoverNote}</span>
                    )}
                  </span>
                  <span className="tabular-nums text-slate-500">{entry.timestamp}</span>
                </div>
                {entry.command && (
                  <div className="text-[11px] text-blue-400">$ {entry.command}</div>
                )}
                <pre className="whitespace-pre-wrap break-words text-[11px] text-slate-300 leading-relaxed">
                  {entry.output}
                </pre>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
            Command responses, automatic failover logs, and device identity reads will appear here.
          </div>
        )}
      </section>
    </div>
  );
};
