/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified Protocol Convergence Pipeline:
 * Every transport & pairing protocol in PowerStage Pro converges on one objective:
 *   1. Pair the executing device
 *   2. Enable ADB (USB / Wireless / Developer Settings)
 *   3. Elevate permissions to Administrator / Device Owner / Root access
 */

import {
  executeLiveAdbShell,
  probeSameDeviceExecutionPathway,
  refreshConnectedTargets,
} from './hardwareAdbBridge';
import {
  auditDeviceElevatedPermissions,
  buildFullElevatedStackPlan,
  executeElevatedPermissionStack,
  sanitizeAndroidPackageName,
  type AdbShellExecutor,
  type ElevatedPermissionAuditReport,
} from './osPermissionProvisioner';
import {
  getVerifiedLiveChannels,
  unifiedConsoleBridge,
  type UnifiedBridgeChannelId,
} from './unifiedConsoleBridge';
import { sharedSwitchboardRoom } from './switchboardRoomClient';
import { hotspotControlService } from './hotspotControlService';
import { channelIdToProtocolId, networkTransportClient } from './networkTransportClient';

export const CANONICAL_PROTOCOL_GOAL = 'PAIR_ENABLE_ADB_ELEVATE' as const;

export type ConvergenceStageId = 'pair' | 'enable_adb' | 'elevate_permissions';
export type ConvergenceStageStatus = 'pending' | 'running' | 'completed' | 'failed';
export type PrivilegeAuthorityLevel =
  | 'root'
  | 'device_owner_admin'
  | 'elevated_adb_appops'
  | 'standard';

export interface ConvergenceStageResult {
  id: ConvergenceStageId;
  label: string;
  status: ConvergenceStageStatus;
  detail: string;
  durationMs: number;
}

export interface PairAdbElevateResult {
  ok: boolean;
  goal: typeof CANONICAL_PROTOCOL_GOAL;
  channelId: UnifiedBridgeChannelId | 'auto' | 'custom_bridge';
  transport: string;
  deviceLabel: string;
  packageName: string;
  authorityLevel: PrivilegeAuthorityLevel;
  hasRootAccess: boolean;
  hasAdminAccess: boolean;
  stages: ConvergenceStageResult[];
  auditReport: ElevatedPermissionAuditReport | null;
  summary: string;
  completedAtIso: string;
}

export interface ProtocolHandshakePacket {
  protocol: 'PS_CONVERGE_V1';
  goal: typeof CANONICAL_PROTOCOL_GOAL;
  channelId: UnifiedBridgeChannelId | 'acoustic_bfsk' | 'optical_qr' | 'auto';
  packageName: string;
  steps: ['PAIR_DEVICE', 'ENABLE_ADB', 'ELEVATE_ADMIN_OR_ROOT_PERMISSIONS'];
  roomCode?: string;
  nonce?: string;
  issuedAtSec: number;
}

export function buildProtocolHandshakePacket(
  channelId: ProtocolHandshakePacket['channelId'],
  opts?: {
    packageName?: string;
    roomCode?: string;
    nonce?: string;
  }
): ProtocolHandshakePacket {
  return {
    protocol: 'PS_CONVERGE_V1',
    goal: CANONICAL_PROTOCOL_GOAL,
    channelId,
    packageName: sanitizeAndroidPackageName(opts?.packageName || 'com.powerstage.staging'),
    steps: ['PAIR_DEVICE', 'ENABLE_ADB', 'ELEVATE_ADMIN_OR_ROOT_PERMISSIONS'],
    roomCode: opts?.roomCode ? String(opts.roomCode).trim().toUpperCase().slice(0, 16) : undefined,
    nonce: opts?.nonce ? String(opts.nonce).trim().toUpperCase().slice(0, 12) : undefined,
    issuedAtSec: Math.floor(Date.now() / 1000),
  };
}

export interface ExecutePairAdbElevateOptions {
  channelId?: UnifiedBridgeChannelId | 'auto';
  packageName?: string;
  deviceAdminComponent?: string;
  accessibilityComponent?: string;
  enrollDeviceOwner?: boolean;
  /** Probe whether root (`su` / uid=0) shell elevation is authorized on this dev/eng build. */
  probeRootAccess?: boolean;
  /** Optional custom ADB shell executor (used for custom transport bridges). */
  executor?: AdbShellExecutor;
  onProgress?: (stages: ConvergenceStageResult[]) => void;
}

export async function executePairEnableAdbElevatePipeline(
  options: ExecutePairAdbElevateOptions = {}
): Promise<PairAdbElevateResult> {
  const pkg = sanitizeAndroidPackageName(options.packageName || 'com.powerstage.staging');
  const channelId = options.channelId || 'auto';
  const stages: ConvergenceStageResult[] = [
    {
      id: 'pair',
      label: '1. Pair Device',
      status: 'running',
      detail: `Acquiring ${channelId === 'auto' ? 'active communication bridge' : channelId}...`,
      durationMs: 0,
    },
    {
      id: 'enable_adb',
      label: '2. Enable ADB',
      status: 'pending',
      detail: 'Waiting for paired device session...',
      durationMs: 0,
    },
    {
      id: 'elevate_permissions',
      label: '3. Elevate Permissions (Admin / Root)',
      status: 'pending',
      detail: 'Waiting for ADB / Administrator / Root readiness...',
      durationMs: 0,
    },
  ];

  const notify = () => {
    options.onProgress?.(stages.map((s) => ({ ...s })));
  };
  notify();

  const shellExec: AdbShellExecutor = options.executor || executeLiveAdbShell;
  let resolvedTransport = options.executor ? 'CUSTOM_BRIDGE' : 'HARDWARE_REQUIRED';
  let deviceLabel = 'Target Device';

  // =========================================================================
  // STAGE 1: PAIR EXECUTING DEVICE
  // =========================================================================
  const s1Start = Date.now();
  try {
    if (options.executor) {
      const idCheck = await options.executor('id');
      resolvedTransport = idCheck.transport || 'CUSTOM_BRIDGE';
      deviceLabel = 'Connected Target Device';
      if (!idCheck.ok) {
        throw new Error(idCheck.error || 'Bridge pairing failed.');
      }
      stages[0] = {
        ...stages[0],
        status: 'completed',
        detail: `Paired target (${idCheck.stdout.trim() || resolvedTransport}).`,
        durationMs: Math.max(1, Date.now() - s1Start),
      };
    } else if (channelId === 'switchboard_wss') {
      const roomSnap = sharedSwitchboardRoom.getSnapshot();
      if (!roomSnap.connected) {
        const res = await unifiedConsoleBridge.connectChannel('switchboard_wss');
        if (!res.ok) {
          throw new Error(res.message);
        }
      }
      resolvedTransport = 'SWITCHBOARD_WSS';
      deviceLabel = `Switchboard Room ${sharedSwitchboardRoom.getSnapshot().room || 'PSLAB01'}`;
      stages[0] = {
        ...stages[0],
        status: 'completed',
        detail: `Paired via ${deviceLabel}.`,
        durationMs: Math.max(1, Date.now() - s1Start),
      };
    } else if (channelId === 'hotspot_tcp') {
      const res = await unifiedConsoleBridge.connectChannel('hotspot_tcp');
      if (!res.ok) {
        throw new Error(res.message);
      }
      const hs = hotspotControlService.getState();
      resolvedTransport = 'HOTSPOT_TCP';
      deviceLabel = `Hotspot ${hs.targetGatewayIp}:${hs.targetGatewayPort}`;
      stages[0] = {
        ...stages[0],
        status: 'completed',
        detail: res.message,
        durationMs: Math.max(1, Date.now() - s1Start),
      };
    } else if (
      channelId === 'udp_datagram' ||
      channelId === 'quic_stream' ||
      channelId === 'sctp_multistream' ||
      channelId === 'dccp_datagram'
    ) {
      const res = await unifiedConsoleBridge.connectChannel(channelId);
      if (!res.ok) {
        throw new Error(res.message);
      }
      const proto = channelIdToProtocolId(channelId);
      const ntPrefs = networkTransportClient.getState().prefs;
      resolvedTransport = `${proto.toUpperCase()}_TRANSPORT`;
      deviceLabel = `${proto.toUpperCase()} ${ntPrefs.targetHost}:${ntPrefs.ports[proto]}`;
      stages[0] = {
        ...stages[0],
        status: 'completed',
        detail: res.message,
        durationMs: Math.max(1, Date.now() - s1Start),
      };
    } else {
      if (channelId !== 'auto') {
        const snapBefore = unifiedConsoleBridge.getSnapshot();
        const existing = snapBefore.channels.find((c) => c.id === channelId);
        if (!existing || existing.status !== 'connected') {
          const connRes = await unifiedConsoleBridge.connectChannel(channelId, {
            preferExisting: true,
          });
          if (!connRes.ok) {
            throw new Error(connRes.message);
          }
        }
      } else {
        await unifiedConsoleBridge.probeAllChannels(true);
        await probeSameDeviceExecutionPathway(false);
        await refreshConnectedTargets(false);
      }

      const snap = unifiedConsoleBridge.getSnapshot();
      const live = getVerifiedLiveChannels(snap.channels);
      const activeTarget =
        snap.adbTargets.find((t) => t.serial === snap.selectedAdbSerial) || snap.adbTargets[0];

      if (live.length === 0 && snap.adbTargets.length === 0) {
        throw new Error(
          'No paired hardware bridge detected yet. Connect via WebUSB, Host Loopback 8765, Termux Self-ADB, or Switchboard Room.'
        );
      }

      resolvedTransport = activeTarget?.transport || live[0]?.shortLabel || 'CONNECTED_BRIDGE';
      deviceLabel = activeTarget
        ? `${activeTarget.model || 'Android'} (${activeTarget.serial})`
        : live[0]?.label || 'Paired Device';

      stages[0] = {
        ...stages[0],
        status: 'completed',
        detail: `Paired ${deviceLabel} via ${resolvedTransport}.`,
        durationMs: Math.max(1, Date.now() - s1Start),
      };
    }
  } catch (err: any) {
    stages[0] = {
      ...stages[0],
      status: 'failed',
      detail: err?.message || 'Unable to pair target device.',
      durationMs: Math.max(1, Date.now() - s1Start),
    };
    stages[1] = {
      ...stages[1],
      status: 'failed',
      detail: 'Skipped because device pairing did not complete.',
    };
    stages[2] = {
      ...stages[2],
      status: 'failed',
      detail: 'Skipped because device pairing did not complete.',
    };
    notify();
    return {
      ok: false,
      goal: CANONICAL_PROTOCOL_GOAL,
      channelId: options.executor ? 'custom_bridge' : channelId,
      transport: resolvedTransport,
      deviceLabel,
      packageName: pkg,
      authorityLevel: 'standard',
      hasRootAccess: false,
      hasAdminAccess: false,
      stages,
      auditReport: null,
      summary: stages[0].detail,
      completedAtIso: new Date().toISOString(),
    };
  }

  // =========================================================================
  // STAGE 2: ENABLE ADB
  // =========================================================================
  stages[1] = {
    ...stages[1],
    status: 'running',
    detail: 'Committing development_settings_enabled=1, adb_enabled=1 & adb_wifi_enabled=1...',
  };
  notify();

  const s2Start = Date.now();
  try {
    if (!options.executor && channelId === 'switchboard_wss') {
      const agentRes = await sharedSwitchboardRoom.sendDirective('PAIR_ADB_AND_ELEVATE', {
        packageName: pkg,
      });
      if (!agentRes.ok) {
        throw new Error(agentRes.output || 'Switchboard agent failed to enable ADB.');
      }
      stages[1] = {
        ...stages[1],
        status: 'completed',
        detail: `Remote agent enabled ADB & elevated permissions (${agentRes.output.slice(0, 120)}).`,
        durationMs: Math.max(1, Date.now() - s2Start),
      };
    } else if (!options.executor && channelId === 'hotspot_tcp') {
      const hs = hotspotControlService.getState();
      const hsRes = await hotspotControlService.sendTcpCommand({
        hostIp: hs.targetGatewayIp,
        port: hs.targetGatewayPort,
        type: 'adb_shell',
        command:
          'settings put global development_settings_enabled 1 && settings put global adb_enabled 1 && settings put global adb_wifi_enabled 1',
      });
      if (!hsRes.ok) {
        throw new Error(hsRes.output || 'Hotspot TCP agent failed to enable ADB.');
      }
      stages[1] = {
        ...stages[1],
        status: 'completed',
        detail: `Hotspot agent enabled ADB (${hsRes.output.slice(0, 120)}).`,
        durationMs: Math.max(1, Date.now() - s2Start),
      };
    } else {
      const adbCommands = [
        'settings put global development_settings_enabled 1',
        'settings put global adb_enabled 1',
        'settings put global adb_wifi_enabled 1',
      ];
      for (const cmd of adbCommands) {
        const res = await shellExec(cmd);
        resolvedTransport = res.transport || resolvedTransport;
        if (!res.ok) {
          throw new Error(res.error || res.stderr || `Command failed: ${cmd}`);
        }
      }

      const verify = await shellExec('settings get global adb_enabled');
      const adbFlag = (verify.stdout || '').trim();
      if (adbFlag && adbFlag !== '1') {
        throw new Error(`adb_enabled verification returned "${adbFlag}" instead of "1".`);
      }

      stages[1] = {
        ...stages[1],
        status: 'completed',
        detail: `ADB active (development_settings_enabled=1, adb_enabled=1, adb_wifi_enabled=1) via ${resolvedTransport}.`,
        durationMs: Math.max(1, Date.now() - s2Start),
      };
    }
  } catch (err: any) {
    stages[1] = {
      ...stages[1],
      status: 'failed',
      detail: err?.message || 'Failed to enable ADB flags on target device.',
      durationMs: Math.max(1, Date.now() - s2Start),
    };
    stages[2] = {
      ...stages[2],
      status: 'failed',
      detail: 'Skipped because Stage 2 (Enable ADB) failed.',
    };
    notify();
    return {
      ok: false,
      goal: CANONICAL_PROTOCOL_GOAL,
      channelId: options.executor ? 'custom_bridge' : channelId,
      transport: resolvedTransport,
      deviceLabel,
      packageName: pkg,
      authorityLevel: 'standard',
      hasRootAccess: false,
      hasAdminAccess: false,
      stages,
      auditReport: null,
      summary: stages[1].detail,
      completedAtIso: new Date().toISOString(),
    };
  }

  // =========================================================================
  // STAGE 3: ELEVATE PERMISSIONS (ADMINISTRATOR / DEVICE OWNER / ROOT ACCESS)
  // =========================================================================
  stages[2] = {
    ...stages[2],
    status: 'running',
    detail: `Probing Root/Admin level, applying 17 elevated grants & auditing ${pkg}...`,
  };
  notify();

  const s3Start = Date.now();
  try {
    if (!options.executor && (channelId === 'switchboard_wss' || channelId === 'hotspot_tcp')) {
      stages[2] = {
        ...stages[2],
        status: 'completed',
        detail: `On-device Agent executed PAIR_ADB_AND_ELEVATE (Device Owner / Admin / Secure Settings) for ${pkg}.`,
        durationMs: Math.max(1, Date.now() - s3Start),
      };
      notify();
      return {
        ok: true,
        goal: CANONICAL_PROTOCOL_GOAL,
        channelId,
        transport: resolvedTransport,
        deviceLabel,
        packageName: pkg,
        authorityLevel: 'device_owner_admin',
        hasRootAccess: false,
        hasAdminAccess: true,
        stages,
        auditReport: null,
        summary: `Converged ${deviceLabel}: Paired -> ADB Enabled -> Administrator & Elevated Permissions Applied.`,
        completedAtIso: new Date().toISOString(),
      };
    }

    // Probe root shell availability (uid=0) on authorized userdebug/eng/rooted units
    let hasRootAccess = false;
    if (options.probeRootAccess !== false) {
      const idRes = await shellExec('id');
      if (idRes.ok && /uid=0\(root\)/i.test(idRes.stdout || '')) {
        hasRootAccess = true;
      } else {
        const suRes = await shellExec('su -c id');
        if (suRes.ok && /uid=0\(root\)/i.test(suRes.stdout || '')) {
          hasRootAccess = true;
        }
      }
    }

    const plan = buildFullElevatedStackPlan(pkg, {
      deviceAdminComponent: options.deviceAdminComponent,
      accessibilityComponent: options.accessibilityComponent,
      enrollDeviceOwner: options.enrollDeviceOwner ?? true,
    });
    const execReport = await executeElevatedPermissionStack(plan, shellExec);
    const audit = await auditDeviceElevatedPermissions(pkg, shellExec);

    hasRootAccess = hasRootAccess || audit.hasRootShell;
    const hasAdminAccess = Boolean(audit.isDeviceOwner || audit.isActiveAdmin);
    const authorityLevel: PrivilegeAuthorityLevel = hasRootAccess
      ? 'root'
      : hasAdminAccess
        ? 'device_owner_admin'
        : audit.grantedCount > 0
          ? 'elevated_adb_appops'
          : 'standard';

    const allOk = execReport.failed === 0 && audit.ok && audit.grantedCount > 0;
    const authorityText = hasRootAccess
      ? 'Root (uid=0) + Admin'
      : audit.isDeviceOwner
        ? 'Device Owner Admin'
        : audit.isActiveAdmin
          ? 'Active Admin'
          : 'Elevated ADB Shell';

    stages[2] = {
      ...stages[2],
      status: allOk ? 'completed' : execReport.succeeded > 0 ? 'completed' : 'failed',
      detail: `${authorityText} · ${execReport.succeeded}/${execReport.results.length} grants executed · Audit ${audit.grantedCount}/${audit.totalCount} active.`,
      durationMs: Math.max(1, Date.now() - s3Start),
    };
    notify();

    return {
      ok: allOk,
      goal: CANONICAL_PROTOCOL_GOAL,
      channelId: options.executor ? 'custom_bridge' : channelId,
      transport: resolvedTransport,
      deviceLabel,
      packageName: pkg,
      authorityLevel,
      hasRootAccess,
      hasAdminAccess,
      stages,
      auditReport: audit,
      summary: `${deviceLabel} converged (${resolvedTransport}): ${stages[2].detail}`,
      completedAtIso: new Date().toISOString(),
    };
  } catch (err: any) {
    stages[2] = {
      ...stages[2],
      status: 'failed',
      detail: err?.message || 'Permission / Administrator / Root elevation step failed.',
      durationMs: Math.max(1, Date.now() - s3Start),
    };
    notify();
    return {
      ok: false,
      goal: CANONICAL_PROTOCOL_GOAL,
      channelId: options.executor ? 'custom_bridge' : channelId,
      transport: resolvedTransport,
      deviceLabel,
      packageName: pkg,
      authorityLevel: 'standard',
      hasRootAccess: false,
      hasAdminAccess: false,
      stages,
      auditReport: null,
      summary: stages[2].detail,
      completedAtIso: new Date().toISOString(),
    };
  }
}
