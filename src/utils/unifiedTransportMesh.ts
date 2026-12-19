/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Unified Parallel-Race & Smart Failover Transport Mesh
 *
 * Merges all 10 communication & transport protocols (WebUSB ADB, Host Bridge 8765,
 * Native WebView, Switchboard WSS Room, Hotspot TCP 9877, Fastboot, WebSerial AT,
 * Apple iOS usbmuxd, Universal USB MTP/AOA/EDL/BROM, and WebHID) into one
 * latency-scored mesh with concurrent channel racing and automatic mid-session failover.
 */

import {
  executeLiveAdbShell,
  setPreferredTransport,
  type LiveAdbExecutionResult,
  type PreferredAdbTransport,
} from './hardwareAdbBridge';
import {
  CHANNEL_CATALOG,
  getVerifiedLiveChannels,
  unifiedConsoleBridge,
  type ConsolePlaneSelection,
  type UnifiedBridgeChannelId,
  type UnifiedBridgeChannelInfo,
  type UnifiedBridgeChannelStatus,
  type UnifiedConsoleBridgeSnapshot,
} from './unifiedConsoleBridge';
import { sharedHostWsClient } from './hostWebSocketClient';
import { sharedSwitchboardRoom } from './switchboardRoomClient';
import { hotspotControlService } from './hotspotControlService';
import { channelIdToProtocolId, networkTransportClient } from './networkTransportClient';
import { buildProtocolHandshakePacket, type PrivilegeAuthorityLevel } from './pairAdbElevatePipeline';
import { unifiedSystemStream } from './unifiedSystemStream';
import { internalCentralBrainRuntime } from './internalCentralBrainRuntime';

export type MeshLaneRole = 'primary' | 'standby' | 'ready' | 'offline' | 'unsupported';

export interface UnifiedMeshLane {
  channelId: UnifiedBridgeChannelId;
  label: string;
  shortLabel: string;
  track: UnifiedBridgeChannelInfo['track'];
  endpointSummary: string;
  status: UnifiedBridgeChannelStatus;
  role: MeshLaneRole;
  latencyMs: number;
  score: number;
  canShell: boolean;
  canHostScripts: boolean;
  canBootloaderOrRaw: boolean;
  usbDebuggingEnabled: boolean;
  adbAuthEnabled: boolean;
  detail: string;
}

export interface MeshFailoverEvent {
  id: string;
  timestampIso: string;
  fromChannel: UnifiedBridgeChannelId | 'auto';
  toChannel: UnifiedBridgeChannelId;
  commandPreview: string;
  reason: string;
  recoveryMs: number;
}

export interface UnifiedMeshSnapshot {
  updatedAtIso: string;
  isRacing: boolean;
  primaryChannelId: UnifiedBridgeChannelId | null;
  primaryLabel: string;
  standbyChannelIds: UnifiedBridgeChannelId[];
  liveCount: number;
  totalChannels: number;
  lastRaceDurationMs: number;
  totalCommandsRouted: number;
  failoverCount: number;
  lastFailoverEvent: MeshFailoverEvent | null;
  failoverHistory: MeshFailoverEvent[];
  authorityLevel: PrivilegeAuthorityLevel;
  convergedDeviceLabel: string;
  lanes: UnifiedMeshLane[];
}

export interface FailoverExecutionResult {
  ok: boolean;
  usedChannelId: UnifiedBridgeChannelId | 'custom';
  attemptedChannels: Array<UnifiedBridgeChannelId | 'custom'>;
  failoverTriggered: boolean;
  recoveredFromChannelId?: UnifiedBridgeChannelId;
  transport: string;
  stdout: string;
  stderr?: string;
  error?: string;
  latencyMs: number;
}

export interface FailoverLaneCandidate {
  channelId: UnifiedBridgeChannelId;
  execute: (command: string) => Promise<{
    ok: boolean;
    stdout: string;
    stderr?: string;
    error?: string;
    transport?: string;
  }>;
}

const CHANNEL_CAPABILITIES: Record<
  UnifiedBridgeChannelId,
  { baseWeight: number; canShell: boolean; canHostScripts: boolean; canBootloaderOrRaw: boolean }
> = {
  native_webview: { baseWeight: 100, canShell: true, canHostScripts: false, canBootloaderOrRaw: false },
  webusb_adb: { baseWeight: 95, canShell: true, canHostScripts: false, canBootloaderOrRaw: false },
  host_bridge: { baseWeight: 92, canShell: true, canHostScripts: true, canBootloaderOrRaw: true },
  quic_stream: { baseWeight: 82, canShell: true, canHostScripts: false, canBootloaderOrRaw: false },
  sctp_multistream: { baseWeight: 80, canShell: true, canHostScripts: false, canBootloaderOrRaw: false },
  switchboard_wss: { baseWeight: 78, canShell: true, canHostScripts: false, canBootloaderOrRaw: false },
  udp_datagram: { baseWeight: 76, canShell: true, canHostScripts: false, canBootloaderOrRaw: false },
  dccp_datagram: { baseWeight: 74, canShell: true, canHostScripts: false, canBootloaderOrRaw: false },
  hotspot_tcp: { baseWeight: 72, canShell: true, canHostScripts: false, canBootloaderOrRaw: false },
  webusb_fastboot: { baseWeight: 68, canShell: false, canHostScripts: false, canBootloaderOrRaw: true },
  apple_usbmuxd: { baseWeight: 66, canShell: false, canHostScripts: false, canBootloaderOrRaw: true },
  webserial_at: { baseWeight: 62, canShell: false, canHostScripts: false, canBootloaderOrRaw: true },
  webusb_universal: { baseWeight: 55, canShell: false, canHostScripts: false, canBootloaderOrRaw: true },
  webhid: { baseWeight: 45, canShell: false, canHostScripts: false, canBootloaderOrRaw: true },
};

function computeLaneScore(
  ch: UnifiedBridgeChannelInfo,
  latencyMs: number
): number {
  const cap = CHANNEL_CAPABILITIES[ch.id];
  if (ch.status === 'unsupported') return -1;
  if (ch.status === 'standby') return Math.round(cap.baseWeight * 0.25);
  if (ch.status === 'ready') return Math.round(cap.baseWeight * 0.45);
  if (ch.status === 'connecting') return Math.round(cap.baseWeight * 0.6);
  // Connected channels score highest, penalized slightly by latency
  const latencyPenalty = Math.min(25, Math.round(latencyMs / 20));
  return cap.baseWeight + 100 - latencyPenalty;
}

type MeshListener = (snap: UnifiedMeshSnapshot) => void;

class UnifiedTransportMeshCoordinator {
  private listeners = new Set<MeshListener>();
  private initialized = false;
  private isRacing = false;
  private manualPrimaryOverride: UnifiedBridgeChannelId | null = null;
  private lastRaceDurationMs = 0;
  private totalCommandsRouted = 0;
  private failoverCount = 0;
  private failoverHistory: MeshFailoverEvent[] = [];
  private authorityLevel: PrivilegeAuthorityLevel = 'standard';
  private convergedDeviceLabel = '';
  private measuredLatencies = new Map<UnifiedBridgeChannelId, number>();
  private cachedSnapshot: UnifiedMeshSnapshot | null = null;

  private ensureInit(): void {
    if (this.initialized) return;
    this.initialized = true;
    unifiedConsoleBridge.subscribe(() => {
      this.emit();
    });
  }

  private buildSnapshot(bridgeSnap?: UnifiedConsoleBridgeSnapshot): UnifiedMeshSnapshot {
    const snap = bridgeSnap || unifiedConsoleBridge.getSnapshot();
    const ntState = networkTransportClient.getState();
    const hostWsOnline = Boolean(snap.wsSnapshot?.connected && snap.wsSnapshot?.authenticated);
    const srvAdbReady = Boolean(ntState.serverStatus?.kernelCapabilities?.adbAvailable);
    const lanesUnsorted: UnifiedMeshLane[] = snap.channels.map((ch) => {
      const cap = CHANNEL_CAPABILITIES[ch.id];
      const measured =
        ch.latencyMs ??
        this.measuredLatencies.get(ch.id) ??
        (ch.status === 'connected' ? 12 : 0);
      const score = computeLaneScore(ch, measured);
      const protoCanShell =
        ch.id === 'udp_datagram' ||
        ch.id === 'quic_stream' ||
        ch.id === 'sctp_multistream' ||
        ch.id === 'dccp_datagram'
          ? Boolean(
              (hostWsOnline && ntState.hostListenersActive[channelIdToProtocolId(ch.id)]) ||
                srvAdbReady
            )
          : cap.canShell;
      return {
        channelId: ch.id,
        label: ch.label,
        shortLabel: ch.shortLabel,
        track: ch.track,
        endpointSummary: ch.endpointSummary,
        status: ch.status,
        role: 'offline',
        latencyMs: measured,
        score,
        canShell: protoCanShell,
        canHostScripts: cap.canHostScripts,
        canBootloaderOrRaw: cap.canBootloaderOrRaw,
        usbDebuggingEnabled: ch.usbDebuggingEnabled,
        adbAuthEnabled: ch.adbAuthEnabled,
        detail: ch.detail,
      };
    });

    const connectedLanes = lanesUnsorted
      .filter((l) => l.status === 'connected')
      .sort((a, b) => {
        if (this.manualPrimaryOverride === a.channelId) return -1;
        if (this.manualPrimaryOverride === b.channelId) return 1;
        return b.score - a.score;
      });

    const primaryChannelId = connectedLanes[0]?.channelId ?? null;
    const standbyChannelIds = connectedLanes.slice(1).map((l) => l.channelId);

    const lanes = lanesUnsorted.map((lane): UnifiedMeshLane => {
      let role: MeshLaneRole = 'offline';
      if (lane.status === 'unsupported') role = 'unsupported';
      else if (lane.channelId === primaryChannelId) role = 'primary';
      else if (lane.status === 'connected') role = 'standby';
      else if (lane.status === 'ready' || lane.status === 'connecting') role = 'ready';
      return { ...lane, role };
    });

    const primaryLane = lanes.find((l) => l.channelId === primaryChannelId);
    const activeTarget =
      snap.adbTargets.find((t) => t.serial === snap.selectedAdbSerial) || snap.adbTargets[0];

    return {
      updatedAtIso: new Date().toISOString(),
      isRacing: this.isRacing,
      primaryChannelId,
      primaryLabel: primaryLane?.label || 'No Active Channel',
      standbyChannelIds,
      liveCount: connectedLanes.length,
      totalChannels: CHANNEL_CATALOG.length,
      lastRaceDurationMs: this.lastRaceDurationMs,
      totalCommandsRouted: this.totalCommandsRouted,
      failoverCount: this.failoverCount,
      lastFailoverEvent: this.failoverHistory[0] || null,
      failoverHistory: [...this.failoverHistory],
      authorityLevel: this.authorityLevel,
      convergedDeviceLabel:
        this.convergedDeviceLabel ||
        activeTarget?.label ||
        snap.allDevices[0]?.label ||
        '',
      lanes,
    };
  }

  private emit(bridgeSnap?: UnifiedConsoleBridgeSnapshot): void {
    this.cachedSnapshot = this.buildSnapshot(bridgeSnap);
    for (const fn of this.listeners) {
      try {
        fn(this.cachedSnapshot);
      } catch {
        // ignore listener failure
      }
    }
  }

  public getSnapshot(): UnifiedMeshSnapshot {
    this.ensureInit();
    if (!this.cachedSnapshot) {
      this.cachedSnapshot = this.buildSnapshot();
    }
    return this.cachedSnapshot;
  }

  public subscribe(listener: MeshListener): () => void {
    this.ensureInit();
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setConvergenceContext(ctx: {
    authorityLevel?: PrivilegeAuthorityLevel;
    deviceLabel?: string;
  }): void {
    if (ctx.authorityLevel) this.authorityLevel = ctx.authorityLevel;
    if (ctx.deviceLabel !== undefined) this.convergedDeviceLabel = ctx.deviceLabel;
    this.emit();
  }

  public promoteChannel(channelId: UnifiedBridgeChannelId): void {
    this.manualPrimaryOverride = channelId;
    unifiedConsoleBridge.setActiveChannel(channelId);
    const cat = CHANNEL_CATALOG.find((c) => c.id === channelId);
    if (cat?.adbTransportPreference) {
      setPreferredTransport(cat.adbTransportPreference);
    }
    this.emit();
  }

  /**
   * Concurrently races all reachable transport channels, measures latency,
   * promotes the fastest live channel to Primary, and populates Standby failover lanes.
   */
  public async raceAllChannels(force = true): Promise<UnifiedMeshSnapshot> {
    this.ensureInit();
    this.isRacing = true;
    this.emit();
    const start = Date.now();
    try {
      // Run unified bridge scan once concurrently with socket ping probes (avoid double-probing)
      let scannedSnap: UnifiedConsoleBridgeSnapshot | null = null;
      const probePromises = CHANNEL_CATALOG.map(async (cat) => {
        const chStart = performance.now();
        if (cat.id === 'host_bridge') {
          scannedSnap = await unifiedConsoleBridge.probeAllChannels(force).catch(() => null);
        } else if (cat.id === 'hotspot_tcp' && sharedHostWsClient.isReady()) {
          const hs = hotspotControlService.getState();
          await sharedHostWsClient
            .sendHotspotTcpCommand(hs.targetGatewayIp, hs.targetGatewayPort, { type: 'ping' })
            .catch(() => null);
        } else if (
          cat.id === 'udp_datagram' ||
          cat.id === 'quic_stream' ||
          cat.id === 'sctp_multistream' ||
          cat.id === 'dccp_datagram'
        ) {
          await networkTransportClient
            .dispatchCommand(channelIdToProtocolId(cat.id), 'ping')
            .catch(() => null);
        }
        const elapsed = Math.max(1, Math.round(performance.now() - chStart));
        this.measuredLatencies.set(cat.id, elapsed);
      });

      await Promise.allSettled(probePromises);
      const bridgeSnap = scannedSnap || unifiedConsoleBridge.getSnapshot();
      this.lastRaceDurationMs = Math.max(1, Date.now() - start);

      const snapshotAfter = this.buildSnapshot(bridgeSnap);
      if (snapshotAfter.primaryChannelId) {
        unifiedConsoleBridge.setActiveChannel(snapshotAfter.primaryChannelId);
        const cat = CHANNEL_CATALOG.find((c) => c.id === snapshotAfter.primaryChannelId);
        if (cat?.adbTransportPreference) {
          setPreferredTransport(cat.adbTransportPreference);
        }
      } else {
        setPreferredTransport('auto');
      }

      // Share unified PS_CONVERGE_V1 mesh state across Switchboard peers if connected
      const room = sharedSwitchboardRoom.getSnapshot();
      if (room.connected && snapshotAfter.primaryChannelId) {
        const packet = buildProtocolHandshakePacket(snapshotAfter.primaryChannelId, {
          roomCode: room.room,
        });
        sharedSwitchboardRoom
          .sendDirective('MESH_HEARTBEAT_SYNC', {
            protocol: packet.protocol,
            primaryChannelId: snapshotAfter.primaryChannelId,
            standbyChannelIds: snapshotAfter.standbyChannelIds,
          })
          .catch(() => null);
      }

      this.emit(bridgeSnap);
      unifiedSystemStream.publish({
        sourceTool: 'UnifiedTransportMesh',
        plane: 'sctp',
        osiLayer: 4,
        level: snapshotAfter.liveCount > 0 ? 'success' : 'info',
        ok: true,
        action: 'Mesh Channel Race',
        durationMs: this.lastRaceDurationMs,
        output: `Raced ${snapshotAfter.totalChannels} channels (${this.lastRaceDurationMs}ms) · Primary=${snapshotAfter.primaryLabel} · Live=${snapshotAfter.liveCount}`,
      });
      return this.getSnapshot();
    } finally {
      this.isRacing = false;
      this.emit();
    }
  }

  /**
   * Executes an ADB shell / target command with automatic Smart Failover:
   * tries the highest-ranked active channel first; on disconnect or transport failure,
   * promotes each standby channel in priority order until one succeeds.
   */
  public async executeWithMeshFailover(
    command: string,
    opts?: {
      preferredChannel?: UnifiedBridgeChannelId | 'auto';
      customLanes?: FailoverLaneCandidate[];
      customExecutor?: (cmd: string) => Promise<LiveAdbExecutionResult>;
    }
  ): Promise<FailoverExecutionResult> {
    this.ensureInit();
    this.totalCommandsRouted += 1;
    const t0 = Date.now();

    if (opts?.customExecutor) {
      const res = await opts.customExecutor(command);
      return {
        ok: res.ok,
        usedChannelId: 'custom',
        attemptedChannels: ['custom'],
        failoverTriggered: false,
        transport: res.transport,
        stdout: res.stdout,
        stderr: res.stderr,
        error: res.error,
        latencyMs: Math.max(1, Date.now() - t0),
      };
    }

    // Deterministic candidate path (used both by real shell lanes and unit tests)
    if (opts?.customLanes && opts.customLanes.length > 0) {
      const attempted: Array<UnifiedBridgeChannelId | 'custom'> = [];
      let lastError = 'All transport lanes failed.';
      for (let i = 0; i < opts.customLanes.length; i += 1) {
        const lane = opts.customLanes[i];
        attempted.push(lane.channelId);
        try {
          const out = await lane.execute(command);
          if (out.ok) {
            const failoverTriggered = i > 0;
            const recoveredFrom = failoverTriggered ? opts.customLanes[0].channelId : undefined;
            if (failoverTriggered && recoveredFrom) {
              this.recordFailover(recoveredFrom, lane.channelId, command, lastError, Date.now() - t0);
            }
            return {
              ok: true,
              usedChannelId: lane.channelId,
              attemptedChannels: attempted,
              failoverTriggered,
              recoveredFromChannelId: recoveredFrom,
              transport: out.transport || lane.channelId.toUpperCase(),
              stdout: out.stdout,
              stderr: out.stderr,
              latencyMs: Math.max(1, Date.now() - t0),
            };
          }
          lastError = out.error || out.stderr || `Lane ${lane.channelId} returned non-zero status.`;
        } catch (err: any) {
          lastError = err?.message || `Lane ${lane.channelId} threw transport error.`;
        }
      }
      return {
        ok: false,
        usedChannelId: opts.customLanes[opts.customLanes.length - 1].channelId,
        attemptedChannels: attempted,
        failoverTriggered: attempted.length > 1,
        transport: 'MESH_EXHAUSTED',
        stdout: '',
        error: lastError,
        latencyMs: Math.max(1, Date.now() - t0),
      };
    }

    const snap = this.getSnapshot();
    const liveShellLanes = snap.lanes
      .filter((l) => l.status === 'connected' && l.canShell)
      .sort((a, b) => {
        if (opts?.preferredChannel && opts.preferredChannel !== 'auto') {
          if (a.channelId === opts.preferredChannel) return -1;
          if (b.channelId === opts.preferredChannel) return 1;
        }
        if (a.role === 'primary') return -1;
        if (b.role === 'primary') return 1;
        return b.score - a.score;
      });

    if (liveShellLanes.length === 0) {
      const fallback = await executeLiveAdbShell(command);
      return {
        ok: fallback.ok,
        usedChannelId: snap.primaryChannelId || 'webusb_adb',
        attemptedChannels: [snap.primaryChannelId || 'webusb_adb'],
        failoverTriggered: false,
        transport: fallback.transport,
        stdout: fallback.stdout,
        stderr: fallback.stderr,
        error: fallback.error,
        latencyMs: Math.max(1, Date.now() - t0),
      };
    }

    const attempted: UnifiedBridgeChannelId[] = [];
    let lastError = '';
    for (let i = 0; i < liveShellLanes.length; i += 1) {
      const lane = liveShellLanes[i];
      attempted.push(lane.channelId);

      const lease = internalCentralBrainRuntime.acquireTransportLease({
        channelId: lane.channelId,
        command,
        ownerFeature: `mesh:${lane.channelId}`,
      });
      let bridgeRes;
      try {
        bridgeRes = await this.dispatchOnSpecificChannel(lane.channelId, command);
      } finally {
        internalCentralBrainRuntime.releaseTransportLease(lease);
      }
      if (bridgeRes.ok) {
        const failoverTriggered = i > 0;
        const recoveredFrom = failoverTriggered ? liveShellLanes[0].channelId : undefined;
        if (failoverTriggered && recoveredFrom) {
          this.promoteChannel(lane.channelId);
          this.recordFailover(
            recoveredFrom,
            lane.channelId,
            command,
            lastError || 'Primary lane dropped',
            Date.now() - t0
          );
        } else {
          this.emit();
        }
        return {
          ok: true,
          usedChannelId: lane.channelId,
          attemptedChannels: attempted,
          failoverTriggered,
          recoveredFromChannelId: recoveredFrom,
          transport: bridgeRes.transport,
          stdout: bridgeRes.stdout,
          latencyMs: Math.max(1, Date.now() - t0),
        };
      }
      lastError = bridgeRes.error || `Channel ${lane.shortLabel} unavailable`;
    }

    return {
      ok: false,
      usedChannelId: liveShellLanes[0].channelId,
      attemptedChannels: attempted,
      failoverTriggered: attempted.length > 1,
      transport: 'MESH_FAILOVER_EXHAUSTED',
      stdout: '',
      error: lastError || 'All live shell channels failed to execute command.',
      latencyMs: Math.max(1, Date.now() - t0),
    };
  }

  private async dispatchOnSpecificChannel(
    channelId: UnifiedBridgeChannelId,
    command: string
  ): Promise<{ ok: boolean; stdout: string; transport: string; error?: string }> {
    if (channelId === 'native_webview' || channelId === 'webusb_adb' || channelId === 'host_bridge') {
      const pref: PreferredAdbTransport = channelId;
      const prevPref = unifiedConsoleBridge.getSnapshot().preferredAdbTransport;
      setPreferredTransport(pref);
      try {
        const res = await executeLiveAdbShell(command, { allowFailover: false });
        return {
          ok: res.ok,
          stdout: res.stdout,
          transport: res.transport,
          error: res.error,
        };
      } finally {
        if (prevPref !== pref) {
          setPreferredTransport(prevPref);
        }
      }
    }

    if (channelId === 'switchboard_wss') {
      const agentRes = await sharedSwitchboardRoom.sendDirective('EXEC_ADB_SHELL', {
        command,
      });
      return {
        ok: agentRes.ok,
        stdout: agentRes.output,
        transport: 'SWITCHBOARD_WSS',
        error: agentRes.ok ? undefined : agentRes.output,
      };
    }

    if (channelId === 'hotspot_tcp') {
      const hs = hotspotControlService.getState();
      const hsRes = await hotspotControlService.sendTcpCommand({
        hostIp: hs.targetGatewayIp,
        port: hs.targetGatewayPort,
        type: 'adb_shell',
        command,
      });
      return {
        ok: hsRes.ok,
        stdout: hsRes.output,
        transport: 'HOTSPOT_TCP',
        error: hsRes.ok ? undefined : hsRes.output,
      };
    }

    if (
      channelId === 'udp_datagram' ||
      channelId === 'quic_stream' ||
      channelId === 'sctp_multistream' ||
      channelId === 'dccp_datagram'
    ) {
      const proto = channelIdToProtocolId(channelId);
      const ntRes = await networkTransportClient.dispatchCommand(proto, command);
      return {
        ok: ntRes.ok,
        stdout: ntRes.stdout,
        transport: `${proto.toUpperCase()}_${ntRes.via.toUpperCase()}`,
        error: ntRes.ok ? undefined : ntRes.error || ntRes.stdout,
      };
    }

    // Protocol-specific fallback through unifiedConsoleBridge
    const planeMap: Partial<Record<UnifiedBridgeChannelId, ConsolePlaneSelection>> = {
      webusb_fastboot: 'fastboot',
      apple_usbmuxd: 'ios',
      webserial_at: 'serial',
      webusb_universal: 'universal',
      webhid: 'hid',
      udp_datagram: 'udp',
      quic_stream: 'quic',
      sctp_multistream: 'sctp',
      dccp_datagram: 'dccp',
    };
    const res = await unifiedConsoleBridge.executeCommand(command, {
      preferredPlane: planeMap[channelId] || 'auto',
    });
    return {
      ok: res.ok,
      stdout: res.output,
      transport: res.modeTag,
      error: res.ok ? undefined : res.output,
    };
  }

  private recordFailover(
    fromChannel: UnifiedBridgeChannelId,
    toChannel: UnifiedBridgeChannelId,
    command: string,
    reason: string,
    recoveryMs: number
  ): void {
    this.failoverCount += 1;
    const evt: MeshFailoverEvent = {
      id: `fo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestampIso: new Date().toISOString(),
      fromChannel,
      toChannel,
      commandPreview: command.slice(0, 64),
      reason,
      recoveryMs,
    };
    this.failoverHistory = [evt, ...this.failoverHistory].slice(0, 20);
    this.emit();
    internalCentralBrainRuntime.reportTransportFailover(fromChannel, toChannel, reason);
    unifiedSystemStream.publish({
      sourceTool: 'UnifiedTransportMesh',
      plane: 'sctp',
      osiLayer: 4,
      level: 'warn',
      ok: true,
      action: `Transport Failover (${fromChannel} -> ${toChannel})`,
      command: command.slice(0, 64),
      durationMs: recoveryMs,
      output: `Failover ${fromChannel} -> ${toChannel} recovered in ${recoveryMs}ms (${reason})`,
    });
  }

  public resetTelemetryForTests(): void {
    this.manualPrimaryOverride = null;
    this.failoverCount = 0;
    this.totalCommandsRouted = 0;
    this.failoverHistory = [];
    this.authorityLevel = 'standard';
    this.convergedDeviceLabel = '';
    this.emit();
  }
}

export const unifiedTransportMesh = new UnifiedTransportMeshCoordinator();
export { getVerifiedLiveChannels };
