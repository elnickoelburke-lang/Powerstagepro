/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Single-Prompt Unified Elevation & Bootstrapper
 *
 * Prompts the operator ONCE to authorize hardware access, workstation UAC posture,
 * and device bootstrap scope, then runs parallel channel racing, smart failover,
 * pairing, ADB activation, Admin/Root elevation, OOBE exit, and verification
 * automatically without interrupting the user again.
 */

import { detectPermissionsPolicySupport } from './hardwarePolicyGuard';
import {
  buildWindowsUacAuditCommand,
  parseWindowsUacAuditOutput,
  sanitizeAndroidPackageName,
  type AdbShellExecutor,
  type WindowsUacAuditReport,
} from './osPermissionProvisioner';
import {
  buildProtocolHandshakePacket,
  executePairEnableAdbElevatePipeline,
  type PairAdbElevateResult,
  type PrivilegeAuthorityLevel,
} from './pairAdbElevatePipeline';
import { unifiedConsoleBridge, type UnifiedBridgeChannelId } from './unifiedConsoleBridge';
import {
  unifiedTransportMesh,
  type UnifiedMeshSnapshot,
} from './unifiedTransportMesh';
import {
  runFrontierMilestoneAudit,
  type FrontierMilestoneReport,
} from './frontierMilestoneEngine';
import {
  geminiForeman,
  type ForemanAiReport,
} from './geminiForemanService';
import {
  inspectUiHierarchyForAccountLock,
  type AccountVerificationScreenGuard,
} from './setupWizardDetector';

export type BootstrapUsbAttachMode =
  | 'auto_existing_or_adb'
  | 'webusb_adb'
  | 'webusb_fastboot'
  | 'apple_usbmuxd'
  | 'webserial_at'
  | 'skip_picker';

export type BootstrapPrivilegeGoal =
  | 'root_and_admin'
  | 'device_owner_admin'
  | 'elevated_adb_appops';

export interface SinglePromptBootstrapConfig {
  usbAttachMode: BootstrapUsbAttachMode;
  includeHostUac: boolean;
  enableAdbFlags: boolean;
  privilegeGoal: BootstrapPrivilegeGoal;
  autoExitOobe: boolean;
  runFrontierAndForeman: boolean;
  packageName?: string;
  setupPackage?: string;
}

export type BootstrapPhaseId =
  | 'mesh_race'
  | 'host_uac'
  | 'pair_handshake'
  | 'enable_adb'
  | 'elevate_access'
  | 'bootstrap_verify';

export type BootstrapPhaseStatus = 'pending' | 'running' | 'completed' | 'degraded' | 'failed';

export interface BootstrapPhaseState {
  id: BootstrapPhaseId;
  order: number;
  label: string;
  status: BootstrapPhaseStatus;
  detail: string;
  durationMs: number;
}

export interface SinglePromptBootstrapReport {
  ok: boolean;
  config: SinglePromptBootstrapConfig;
  phases: BootstrapPhaseState[];
  primaryChannelId: UnifiedBridgeChannelId | 'custom_bridge' | null;
  standbyChannels: UnifiedBridgeChannelId[];
  uacReport: WindowsUacAuditReport | null;
  pipelineResult: PairAdbElevateResult | null;
  frontierReport: FrontierMilestoneReport | null;
  foremanReport: ForemanAiReport | null;
  authorityLevel: PrivilegeAuthorityLevel;
  deviceLabel: string;
  failoverRecoveries: number;
  frpGuardPaused?: boolean;
  accountVerificationGuard?: AccountVerificationScreenGuard;
  summary: string;
  completedAtIso: string;
}

export interface RunSinglePromptBootstrapOptions {
  config: SinglePromptBootstrapConfig;
  executor?: AdbShellExecutor;
  hostExecutor?: (cmd: string) => Promise<{ ok: boolean; output: string }>;
  onTriggerOobeExit?: () => void;
  onProgress?: (phases: BootstrapPhaseState[]) => void;
}

export const DEFAULT_SINGLE_PROMPT_CONFIG: SinglePromptBootstrapConfig = {
  usbAttachMode: 'auto_existing_or_adb',
  includeHostUac: true,
  enableAdbFlags: true,
  privilegeGoal: 'root_and_admin',
  autoExitOobe: true,
  runFrontierAndForeman: true,
  packageName: 'com.powerstage.staging',
  setupPackage: 'com.google.android.setupwizard',
};

export async function runSinglePromptUnifiedBootstrap(
  options: RunSinglePromptBootstrapOptions
): Promise<SinglePromptBootstrapReport> {
  const cfg = {
    ...DEFAULT_SINGLE_PROMPT_CONFIG,
    ...options.config,
    packageName: sanitizeAndroidPackageName(options.config.packageName || 'com.powerstage.staging'),
    setupPackage: options.config.setupPackage || 'com.google.android.setupwizard',
  };

  const phases: BootstrapPhaseState[] = [
    {
      id: 'mesh_race',
      order: 1,
      label: '1. Parallel Mesh Race',
      status: 'running',
      detail: 'Racing all 14 communication channels to lock fastest lane & standby backups...',
      durationMs: 0,
    },
    {
      id: 'host_uac',
      order: 2,
      label: '2. Host UAC & Policy',
      status: 'pending',
      detail: 'Waiting for transport race...',
      durationMs: 0,
    },
    {
      id: 'pair_handshake',
      order: 3,
      label: '3. Auto-Pair & Handshake',
      status: 'pending',
      detail: 'Waiting for transport lock...',
      durationMs: 0,
    },
    {
      id: 'enable_adb',
      order: 4,
      label: '4. Enable ADB',
      status: 'pending',
      detail: 'Waiting for paired device...',
      durationMs: 0,
    },
    {
      id: 'elevate_access',
      order: 5,
      label: '5. Elevate Admin / Root',
      status: 'pending',
      detail: 'Waiting for ADB channel...',
      durationMs: 0,
    },
    {
      id: 'bootstrap_verify',
      order: 6,
      label: '6. Bootstrap & Verify',
      status: 'pending',
      detail: 'Waiting for elevation...',
      durationMs: 0,
    },
  ];

  const notify = () => {
    options.onProgress?.(phases.map((p) => ({ ...p })));
  };
  notify();

  // =========================================================================
  // PHASE 1: PARALLEL TRANSPORT RACE (WITH OPTIONAL ONE-SHOT HARDWARE PICKER)
  // =========================================================================
  const p1Start = Date.now();
  let meshSnap: UnifiedMeshSnapshot = unifiedTransportMesh.getSnapshot();
  const policy = detectPermissionsPolicySupport();

  if (!options.executor && cfg.usbAttachMode !== 'skip_picker') {
    const preLive = meshSnap.liveCount;
    if (preLive === 0 || cfg.usbAttachMode !== 'auto_existing_or_adb') {
      const targetChannel: UnifiedBridgeChannelId =
        cfg.usbAttachMode === 'auto_existing_or_adb' ? 'webusb_adb' : cfg.usbAttachMode;
      // Call synchronously inside user click flow if no hardware attached yet
      if (
        (targetChannel === 'webusb_adb' ||
          targetChannel === 'webusb_fastboot' ||
          targetChannel === 'apple_usbmuxd' ||
          targetChannel === 'webserial_at') &&
        preLive === 0
      ) {
        await unifiedConsoleBridge
          .connectChannel(targetChannel, { preferExisting: cfg.usbAttachMode === 'auto_existing_or_adb' })
          .catch(() => null);
      }
    }
  }

  if (!options.executor) {
    meshSnap = await unifiedTransportMesh.raceAllChannels(true);
  }

  const liveCount = options.executor ? 1 : meshSnap.liveCount;
  const primaryChannelId: UnifiedBridgeChannelId | 'custom_bridge' | null = options.executor
    ? 'custom_bridge'
    : meshSnap.primaryChannelId;
  const standbyChannels = options.executor ? [] : meshSnap.standbyChannelIds;
  const policyBlocked = policy.restrictedApis.some(
    (api) => api === 'WebUSB' || api === 'WebSerial' || api === 'WebHID'
  );

  phases[0] = {
    ...phases[0],
    status: liveCount > 0 ? 'completed' : 'degraded',
    detail: options.executor
      ? 'Custom bridge transport locked.'
      : liveCount > 0
        ? `Primary: ${meshSnap.primaryLabel} · ${standbyChannels.length} standby failover lane(s) armed (${meshSnap.lastRaceDurationMs}ms race).`
        : policyBlocked
          ? `0 live channels · Embedded iframe restricts ${policy.restrictedApis.join(', ')}. Open standalone tab or start Host Bridge 8765.`
          : '0 live channels · Connect USB cable or start Host Bridge / Switchboard peer.',
    durationMs: Math.max(1, Date.now() - p1Start),
  };

  // =========================================================================
  // PHASE 2: WORKSTATION UAC & HOST PRIVILEGE AUDIT
  // =========================================================================
  phases[1] = {
    ...phases[1],
    status: 'running',
    detail: cfg.includeHostUac
      ? 'Checking Workstation UAC / Host OS administrator posture...'
      : 'Skipped Workstation UAC elevation per single-prompt preference.',
  };
  notify();

  const p2Start = Date.now();
  let uacReport: WindowsUacAuditReport | null = null;
  if (cfg.includeHostUac) {
    try {
      if (options.hostExecutor) {
        const res = await options.hostExecutor(buildWindowsUacAuditCommand());
        uacReport = parseWindowsUacAuditOutput(res.output);
      } else {
        const hostLane = meshSnap.lanes.find(
          (l) => l.channelId === 'host_bridge' && l.status === 'connected'
        );
        if (hostLane) {
          const res = await unifiedConsoleBridge.executeCommand(buildWindowsUacAuditCommand(), {
            preferredPlane: 'host',
          });
          uacReport = parseWindowsUacAuditOutput(res.output);
        }
      }
      phases[1] = {
        ...phases[1],
        status: uacReport?.ok
          ? uacReport.integrityLevel === 'High'
            ? 'completed'
            : 'degraded'
          : 'degraded',
        detail: uacReport?.ok
          ? uacReport.integrityLevel === 'High'
            ? `Windows UAC High Integrity (${uacReport.username}) · Host scripts unlocked.`
            : `Windows UAC Medium (${uacReport.username}) · Ready for -Verb RunAs elevation if needed.`
          : 'Browser-direct mode active (Host Bridge 8765 not connected for Windows UAC check).',
        durationMs: Math.max(1, Date.now() - p2Start),
      };
    } catch (err: any) {
      phases[1] = {
        ...phases[1],
        status: 'degraded',
        detail: err?.message || 'Host UAC check skipped.',
        durationMs: Math.max(1, Date.now() - p2Start),
      };
    }
  } else {
    phases[1] = {
      ...phases[1],
      status: 'completed',
      detail: 'Skipped workstation UAC check.',
      durationMs: Math.max(1, Date.now() - p2Start),
    };
  }

  // =========================================================================
  // PHASES 3, 4, 5: AUTO-PAIR & HANDSHAKE -> ENABLE ADB -> ELEVATE PERMISSIONS
  // =========================================================================
  phases[2] = {
    ...phases[2],
    status: 'running',
    detail: 'Executing PS_CONVERGE_V1 handshake and auto-pairing device...',
  };
  notify();

  const p345Start = Date.now();
  let pipelineResult: PairAdbElevateResult | null = null;

  // Wrap execution through Unified Mesh Failover when operating against live hardware
  const failoverExecutor: AdbShellExecutor = options.executor
    ? options.executor
    : async (shellCmd: string) => {
        const res = await unifiedTransportMesh.executeWithMeshFailover(shellCmd);
        return {
          ok: res.ok,
          transport: res.transport,
          stdout: res.stdout,
          stderr: res.stderr,
          error: res.error,
        };
      };

  const packet = buildProtocolHandshakePacket(
    primaryChannelId === 'custom_bridge' || !primaryChannelId ? 'auto' : primaryChannelId,
    { packageName: cfg.packageName }
  );

  if (options.executor || liveCount > 0) {
    pipelineResult = await executePairEnableAdbElevatePipeline({
      channelId:
        !options.executor && primaryChannelId && primaryChannelId !== 'custom_bridge'
          ? primaryChannelId
          : 'auto',
      packageName: cfg.packageName,
      enrollDeviceOwner: cfg.privilegeGoal !== 'elevated_adb_appops',
      probeRootAccess: cfg.privilegeGoal === 'root_and_admin',
      executor: failoverExecutor,
      onProgress: (subStages) => {
        const pairStage = subStages.find((s) => s.id === 'pair');
        const adbStage = subStages.find((s) => s.id === 'enable_adb');
        const elevStage = subStages.find((s) => s.id === 'elevate_permissions');
        if (pairStage) {
          phases[2] = {
            ...phases[2],
            status: pairStage.status === 'failed' ? 'failed' : pairStage.status === 'completed' ? 'completed' : 'running',
            detail: `${pairStage.detail} [${packet.protocol}]`,
            durationMs: pairStage.durationMs,
          };
        }
        if (adbStage) {
          phases[3] = {
            ...phases[3],
            status: adbStage.status === 'failed' ? 'failed' : adbStage.status === 'completed' ? 'completed' : adbStage.status === 'running' ? 'running' : 'pending',
            detail: adbStage.detail,
            durationMs: adbStage.durationMs,
          };
        }
        if (elevStage) {
          phases[4] = {
            ...phases[4],
            status: elevStage.status === 'failed' ? 'failed' : elevStage.status === 'completed' ? 'completed' : elevStage.status === 'running' ? 'running' : 'pending',
            detail: elevStage.detail,
            durationMs: elevStage.durationMs,
          };
        }
        notify();
      },
    });
  } else {
    phases[2] = {
      ...phases[2],
      status: 'degraded',
      detail: `Awaiting live hardware attachment (${packet.protocol} armed).`,
      durationMs: Math.max(1, Date.now() - p345Start),
    };
    phases[3] = {
      ...phases[3],
      status: 'degraded',
      detail: 'Skipped ADB activation because no live channel was active.',
      durationMs: 1,
    };
    phases[4] = {
      ...phases[4],
      status: 'degraded',
      detail: 'Skipped privilege elevation because no live target was attached.',
      durationMs: 1,
    };
  }

  const authorityLevel: PrivilegeAuthorityLevel = pipelineResult?.authorityLevel || 'standard';
  const deviceLabel = pipelineResult?.deviceLabel || meshSnap.convergedDeviceLabel || 'Target Device';

  unifiedTransportMesh.setConvergenceContext({
    authorityLevel,
    deviceLabel,
  });

  // =========================================================================
  // PHASE 6: DAY-0 OOBE BOOTSTRAP + FRONTIER & FOREMAN VERIFICATION
  // =========================================================================
  phases[5] = {
    ...phases[5],
    status: 'running',
    detail: 'Completing OOBE bootstrap, Frontier readiness checks, and Foreman audit...',
  };
  notify();

  const p6Start = Date.now();
  let oobeCompleted = false;
  let accountVerificationGuard: AccountVerificationScreenGuard | undefined;

  if (cfg.autoExitOobe && (options.executor || pipelineResult?.ok)) {
    try {
      const [focusCheck, treeCheck] = await Promise.all([
        failoverExecutor(
          'dumpsys window displays 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | head -n 4'
        ).catch(() => ({ ok: false, stdout: '' })),
        failoverExecutor(
          'uiautomator dump /data/local/tmp/ps_setup_tree.xml >/dev/null 2>&1 && cat /data/local/tmp/ps_setup_tree.xml && rm -f /data/local/tmp/ps_setup_tree.xml'
        ).catch(() => ({ ok: false, stdout: '' })),
      ]);

      const guard = inspectUiHierarchyForAccountLock(
        treeCheck.stdout || '',
        focusCheck.stdout || ''
      );

      if (guard.shouldPauseAutomation) {
        accountVerificationGuard = guard;
        oobeCompleted = false;
      } else {
        const oobe1 = await failoverExecutor('settings put global device_provisioned 1');
        const oobe2 = await failoverExecutor('settings put secure user_setup_complete 1');
        const oobe3 = await failoverExecutor(`am force-stop ${cfg.setupPackage}`);
        oobeCompleted = Boolean(oobe1.ok && oobe2.ok && oobe3.ok);
        if (oobeCompleted) {
          options.onTriggerOobeExit?.();
        }
      }
    } catch {
      oobeCompleted = false;
    }
  }

  let frontierReport: FrontierMilestoneReport | null = null;
  let foremanReport: ForemanAiReport | null = null;
  if (cfg.runFrontierAndForeman) {
    try {
      frontierReport = await runFrontierMilestoneAudit();
    } catch {
      frontierReport = null;
    }
    try {
      foremanReport = await geminiForeman.requestForemanAnalysis('unified_single_prompt');
    } catch {
      foremanReport = null;
    }
  }

  const frpGuardPaused = Boolean(accountVerificationGuard?.shouldPauseAutomation);
  const meshAfter = unifiedTransportMesh.getSnapshot();
  phases[5] = {
    ...phases[5],
    status: frpGuardPaused
      ? 'degraded'
      : pipelineResult?.ok
        ? 'completed'
        : liveCount === 0
          ? 'degraded'
          : 'completed',
    detail: [
      frpGuardPaused
        ? accountVerificationGuard?.operatorActionRequired
        : cfg.autoExitOobe
          ? oobeCompleted
            ? 'OOBE exited'
            : 'OOBE standby'
          : 'OOBE preserved',
      frontierReport
        ? `Frontier ${frontierReport.acquiredCount}/${frontierReport.milestones.length}`
        : null,
      foremanReport ? `Foreman ${foremanReport.overallStatus}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    durationMs: Math.max(1, Date.now() - p6Start),
  };
  notify();

  const ok = Boolean(
    pipelineResult?.ok ||
      (liveCount > 0 && phases.slice(0, 5).every((p) => p.status !== 'failed'))
  );

  const summary = frpGuardPaused
    ? `${deviceLabel}: ${accountVerificationGuard?.operatorActionRequired}`
    : pipelineResult?.ok
      ? `${deviceLabel} converged via ${pipelineResult.transport}: ADB active · Authority=${authorityLevel}${oobeCompleted ? ' · Setup exited' : ''}.`
      : liveCount === 0
        ? 'Mesh raced all 14 transports cleanly, but no phone or Host Bridge is attached yet.'
        : `Converged ${phases.filter((p) => p.status === 'completed').length}/6 phases on ${deviceLabel}.`;

  return {
    ok,
    config: cfg,
    phases,
    primaryChannelId,
    standbyChannels,
    uacReport,
    pipelineResult,
    frontierReport,
    foremanReport,
    authorityLevel,
    deviceLabel,
    failoverRecoveries: meshAfter.failoverCount,
    frpGuardPaused,
    accountVerificationGuard,
    summary,
    completedAtIso: new Date().toISOString(),
  };
}
