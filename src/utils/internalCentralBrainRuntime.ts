/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Internal Autonomous Central Brain Runtime Bridge (Stage 1: URAL v1.0 -> Stage 2: CAB)
 * -------------------------------------------------------------------------------------
 * Invisible internal architectural backbone — NOT a user-facing UI tab or add-on.
 *
 * Enforces strict two-stage ordering across EVERY command, hardware transport,
 * scan, workflow, and UI category transition in the application:
 *   Stage 1 (Arbitration Layer — URAL v1.0):
 *     - Evaluates non-preemptive resource ownership (GRANT / SHARE / MIGRATE / DEFERRED)
 *     - Prevents exclusive flashing/wiping lanes from being interrupted or colliding
 *     - Mirrors allocations & voluntary releases to /api/v1/arbitration/*
 *   Stage 2 (Central Application Brain — CAB):
 *     - Receives the arbitrated lease, classifies domain/category intent, records the
 *       ordered execution ledger, correlates cross-layer faults, and feeds recovery signals
 *     - Runs autonomous background `adb mdns services` (`_adb-tls-connect._tcp.`) port re-locking
 */

import {
  ResourceArbitrationClient,
  type AccessMode,
  type PriorityTier,
} from '../services/resourceArbitrationClient';
import {
  unifiedSystemStream,
  type SystemStreamEvent,
  type UnifiedStreamPlane,
} from './unifiedSystemStream';
import { sharedHostWsClient } from './hostWebSocketClient';

export interface DiscoveredMdnsAdbService {
  instanceName: string;
  serviceType: '_adb-tls-connect._tcp' | '_adb-tls-pairing._tcp';
  endpoint: string; // ip:port
}

export type ArbitrationVerdict = 'GRANT' | 'SHARE' | 'MIGRATE' | 'DEFERRED';

export interface InternalLeaseHandle {
  localId: string;
  remoteLeaseId?: string;
  resourceId: string;
  capability: string;
  accessMode: AccessMode;
  ownerFeature: string;
  acquiredAtMs: number;
  migratedFrom?: string;
  verdict: ArbitrationVerdict;
}

export interface OrderedPipelineDescriptor {
  domain: 'connect' | 'stage' | 'hardware' | 'fleet' | 'compliance' | 'system';
  channelId: string;
  operation: string;
  command?: string;
  ownerFeature: string;
  priority?: PriorityTier;
  exclusive?: boolean;
  streamPlane?: UnifiedStreamPlane;
  silent?: boolean;
}

export interface OrderedPipelineExecutionRecord {
  id: string;
  timestampIso: string;
  domain: OrderedPipelineDescriptor['domain'];
  ownerFeature: string;
  operation: string;
  stage1UralVerdict: ArbitrationVerdict;
  stage1ResourceId: string;
  stage2BrainStatus: 'dispatched' | 'completed' | 'fault_reported';
  durationMs: number;
}

export interface OrderedPipelineSnapshot {
  booted: boolean;
  activeDomain: OrderedPipelineDescriptor['domain'];
  activeTab: string;
  activeExclusiveLocks: Array<{
    resourceId: string;
    ownerFeature: string;
    capability: string;
  }>;
  totalArbitratedOps: number;
  recentLedger: OrderedPipelineExecutionRecord[];
}

interface LocalExclusiveLock {
  localId: string;
  resourceId: string;
  ownerFeature: string;
  capability: string;
  acquiredAtMs: number;
  expiresAtMs: number;
}

const CHANNEL_TO_RESOURCE: Record<string, { resourceId: string; siblingId?: string; capability: string }> = {
  webusb_adb: { resourceId: 'usb-adb-port-01', siblingId: 'usb-adb-port-02', capability: 'adb_shell' },
  native_webview: { resourceId: 'usb-adb-port-01', siblingId: 'usb-adb-port-02', capability: 'adb_shell' },
  host_bridge: { resourceId: 'usb-adb-port-02', siblingId: 'usb-adb-port-01', capability: 'adb_shell' },
  webusb_fastboot: { resourceId: 'flash-lane-01', capability: 'fastboot_flash' },
  apple_usbmuxd: { resourceId: 'usb-adb-port-02', siblingId: 'usb-adb-port-01', capability: 'qc_probe' },
  webserial_at: { resourceId: 'usb-adb-port-02', siblingId: 'usb-adb-port-01', capability: 'qc_probe' },
  webusb_universal: { resourceId: 'flash-lane-01', capability: 'exclusive_firmware_write' },
  webhid: { resourceId: 'usb-adb-port-02', capability: 'qc_probe' },
  switchboard_wss: { resourceId: 'net-relay-01', capability: 'ws_switchboard' },
  quic_stream: { resourceId: 'net-relay-01', capability: 'fleet_dispatch' },
  sctp_multistream: { resourceId: 'net-relay-01', capability: 'fleet_dispatch' },
  udp_datagram: { resourceId: 'net-relay-01', capability: 'shared_telemetry_read' },
  dccp_datagram: { resourceId: 'net-relay-01', capability: 'shared_telemetry_read' },
  hotspot_tcp: { resourceId: 'net-relay-01', capability: 'fleet_dispatch' },
  ui_navigation: { resourceId: 'net-relay-01', capability: 'shared_telemetry_read' },
  scanner_discovery: { resourceId: 'usb-adb-port-02', siblingId: 'usb-adb-port-01', capability: 'qc_probe' },
};

const EXCLUSIVE_CMD_PATTERN =
  /\b(fastboot\s+flash|fastboot\s+erase|wipe|format|odin|edl|brom|factory_reset|master_clear|flash_all|nist_wipe)\b/i;

const STRICT_IPV4_PORT_REGEX = /^((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d):(\d{1,5})$/;

export function parseAdbMdnsServicesOutput(stdout: string): DiscoveredMdnsAdbService[] {
  const results: DiscoveredMdnsAdbService[] = [];
  const seen = new Set<string>();
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    if (/^list of discovered/i.test(line)) continue;
    const isConnect = /_adb-tls-connect\._tcp/i.test(line);
    const isPairing = /_adb-tls-pairing\._tcp/i.test(line);
    if (!isConnect && !isPairing) continue;

    const parts = line.split(/\s+/);
    const instanceName = (parts[0] || '').trim();
    const rawEndpoint = parts.find((p) => STRICT_IPV4_PORT_REGEX.test(p));
    if (!instanceName || !rawEndpoint) continue;

    const port = Number(rawEndpoint.split(':')[1]);
    if (!Number.isFinite(port) || port < 1 || port > 65535) continue;

    const dedupeKey = `${instanceName}|${rawEndpoint}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    results.push({
      instanceName,
      serviceType: isConnect ? '_adb-tls-connect._tcp' : '_adb-tls-pairing._tcp',
      endpoint: rawEndpoint,
    });
  }
  return results;
}

class InternalCentralBrainRuntime {
  private readonly client = new ResourceArbitrationClient({
    clientId: 'powerstage_pro',
    baseUrl: '/api/v1/arbitration',
  });
  private booted = false;
  private localExclusiveLocks = new Map<string, LocalExclusiveLock>();
  private reportedFaultCooldown = new Map<string, number>();
  private knownMdnsPortByInstance = new Map<string, string>();
  private mdnsConnectAttemptCooldown = new Map<string, number>();
  private mdnsPollInFlight = false;
  private wasHostBridgeAuthed = false;
  private streamUnsub: (() => void) | null = null;
  private hostWsUnsub: (() => void) | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private mdnsTimer: ReturnType<typeof setInterval> | null = null;
  private lastStreamEventId: string | null = null;
  private activeDomain: OrderedPipelineDescriptor['domain'] = 'connect';
  private activeTab = 'master-menu';
  private totalArbitratedOps = 0;
  private recentLedger: OrderedPipelineExecutionRecord[] = [];

  /**
   * Boots the internal Stage 1 (URAL) -> Stage 2 (CAB) runtime silently once per browser session.
   * Safe to call multiple times; never throws into UI callers.
   */
  public boot(): void {
    if (this.booted || typeof window === 'undefined') return;
    this.booted = true;

    // 1. Subscribe silently to the unified system stream to correlate cross-feature faults
    this.streamUnsub = unifiedSystemStream.subscribe((events) => {
      const latest = events[0];
      if (!latest || latest.id === this.lastStreamEventId) return;
      this.lastStreamEventId = latest.id;
      this.observeStreamEvent(latest);
    });

    // 2. Watch Host Companion Bridge auth transitions to trigger immediate mDNS auto-discovery
    this.hostWsUnsub = sharedHostWsClient.subscribe((snap) => {
      const isAuthed = Boolean(snap.connected && snap.authenticated);
      if (isAuthed && !this.wasHostBridgeAuthed) {
        this.wasHostBridgeAuthed = true;
        void this.pollMdnsWirelessAdb();
      } else if (!isAuthed) {
        this.wasHostBridgeAuthed = false;
      }
    });

    // 3. Autonomous mDNS _adb-tls-connect._tcp watcher (re-locks dynamic ports on reboot/Wi-Fi toggle)
    this.mdnsTimer = setInterval(() => {
      const snap = sharedHostWsClient.getSnapshot();
      if (snap.connected && snap.authenticated) {
        void this.pollMdnsWirelessAdb();
      }
    }, 15_000);

    // 4. Ensure server CAB is active and keep autonomous lease hygiene synced in background
    void this.syncBackgroundTick();
    this.tickTimer = setInterval(() => {
      this.pruneExpiredLocalLocks();
      void this.syncBackgroundTick();
    }, 30_000);
  }

  public shutdown(): void {
    this.streamUnsub?.();
    this.streamUnsub = null;
    this.hostWsUnsub?.();
    this.hostWsUnsub = null;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.mdnsTimer) {
      clearInterval(this.mdnsTimer);
      this.mdnsTimer = null;
    }
    this.booted = false;
  }

  public getOrderedPipelineSnapshot(): OrderedPipelineSnapshot {
    this.pruneExpiredLocalLocks();
    return {
      booted: this.booted,
      activeDomain: this.activeDomain,
      activeTab: this.activeTab,
      activeExclusiveLocks: Array.from(this.localExclusiveLocks.values()).map((l) => ({
        resourceId: l.resourceId,
        ownerFeature: l.ownerFeature,
        capability: l.capability,
      })),
      totalArbitratedOps: this.totalArbitratedOps,
      recentLedger: [...this.recentLedger],
    };
  }

  private pushLedger(entry: OrderedPipelineExecutionRecord): void {
    this.totalArbitratedOps += 1;
    this.recentLedger = [entry, ...this.recentLedger].slice(0, 60);
  }

  /**
   * Synchronous 2-Stage Pipeline for UI Category/Tab Navigation, Modals, and Direct Actions:
   *   Stage 1 (URAL v1.0): Checks active hardware lock posture & grants cooperative UI domain access.
   *   Stage 2 (Central Application Brain): Updates active domain context & logs ordered intent.
   */
  public routeUiIntent(params: {
    domain: OrderedPipelineDescriptor['domain'];
    intentType: 'navigate_tab' | 'open_modal' | 'direct_action';
    target: string;
    detail?: string;
  }): {
    allowed: boolean;
    verdict: ArbitrationVerdict;
    activeExclusiveConflict?: string;
  } {
    this.boot();
    this.pruneExpiredLocalLocks();
    const t0 = Date.now();

    // Stage 1: URAL Domain Arbitration check
    const flashLock = this.localExclusiveLocks.get('flash-lane-01');
    const verdict: ArbitrationVerdict = flashLock ? 'SHARE' : 'GRANT';

    // Stage 2: Central Application Brain context update + ledger record
    this.activeDomain = params.domain;
    if (params.intentType === 'navigate_tab') {
      this.activeTab = params.target;
    }

    this.pushLedger({
      id: `cab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      timestampIso: new Date().toISOString(),
      domain: params.domain,
      ownerFeature: `ui:${params.intentType}`,
      operation: `${params.target}${params.detail ? ` (${params.detail})` : ''}`,
      stage1UralVerdict: verdict,
      stage1ResourceId: flashLock ? flashLock.resourceId : 'net-relay-01',
      stage2BrainStatus: 'completed',
      durationMs: Math.max(1, Date.now() - t0),
    });

    return {
      allowed: true,
      verdict,
      activeExclusiveConflict: flashLock
        ? `${flashLock.ownerFeature} holds exclusive ${flashLock.resourceId}`
        : undefined,
    };
  }

  /**
   * Canonical Async 2-Stage Pipeline for ALL Hardware Commands, Scans, Connections, and Workflows:
   *   Stage 1: Arbitration Layer (URAL v1.0) — acquires non-preemptive lease first.
   *   Stage 2: Central Application Brain (CAB) — registers ordered intent, executes, correlates faults,
   *            and releases the URAL lease cleanly in `finally`.
   */
  public async runOrderedPipeline<T>(
    descriptor: OrderedPipelineDescriptor,
    executor: (ctx: { lease: InternalLeaseHandle }) => Promise<T>
  ): Promise<T> {
    this.boot();
    const t0 = Date.now();

    // Stage 1: Arbitration Layer (URAL v1.0) FIRST
    const lease = this.acquireTransportLease({
      channelId: descriptor.channelId,
      command: descriptor.command || descriptor.operation,
      ownerFeature: descriptor.ownerFeature,
      priority: descriptor.priority,
      forceExclusive: descriptor.exclusive,
    });

    // Stage 2: Central Application Brain (CAB) SECOND — record ordered dispatch
    this.activeDomain = descriptor.domain;
    const recordId = `pipe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    try {
      const result = await executor({ lease });
      this.pushLedger({
        id: recordId,
        timestampIso: new Date().toISOString(),
        domain: descriptor.domain,
        ownerFeature: descriptor.ownerFeature,
        operation: descriptor.operation.slice(0, 96),
        stage1UralVerdict: lease.verdict,
        stage1ResourceId: lease.resourceId,
        stage2BrainStatus: 'completed',
        durationMs: Math.max(1, Date.now() - t0),
      });
      return result;
    } catch (err: any) {
      this.pushLedger({
        id: recordId,
        timestampIso: new Date().toISOString(),
        domain: descriptor.domain,
        ownerFeature: descriptor.ownerFeature,
        operation: descriptor.operation.slice(0, 96),
        stage1UralVerdict: lease.verdict,
        stage1ResourceId: lease.resourceId,
        stage2BrainStatus: 'fault_reported',
        durationMs: Math.max(1, Date.now() - t0),
      });

      if (!descriptor.silent) {
        void this.client
          .updateLifecycle(
            lease.resourceId,
            'degraded',
            `CAB ordered fault (${descriptor.ownerFeature}): ${err?.message || descriptor.operation}`.slice(0, 180),
            'powerstage_pro'
          )
          .catch(() => null);
      }
      throw err;
    } finally {
      this.releaseTransportLease(lease);
    }
  }

  /**
   * Autonomously polls `adb mdns services` via the Host Companion Bridge whenever connected,
   * auto-connecting new `_adb-tls-connect._tcp.` devices and re-locking onto dynamic port changes.
   * Executes strictly through Stage 1 (URAL) -> Stage 2 (CAB).
   */
  public async pollMdnsWirelessAdb(): Promise<void> {
    if (this.mdnsPollInFlight) return;
    const snap = sharedHostWsClient.getSnapshot();
    if (!snap.connected || !snap.authenticated) return;

    this.mdnsPollInFlight = true;
    try {
      await this.runOrderedPipeline(
        {
          domain: 'connect',
          channelId: 'host_bridge',
          operation: 'adb mdns services',
          ownerFeature: 'CentralBrain·mDNS',
          priority: 'normal',
          silent: true,
        },
        async () => {
          const mdnsRes = await sharedHostWsClient.execRawAdb('mdns services');
          if (!mdnsRes?.ok || !mdnsRes.stdout) return;

          const discovered = parseAdbMdnsServicesOutput(mdnsRes.stdout).filter(
            (svc) => svc.serviceType === '_adb-tls-connect._tcp'
          );
          if (discovered.length === 0) return;

          const liveReadySerials = new Set(
            (sharedHostWsClient.getSnapshot().devices || [])
              .filter((d) => d.state === 'device')
              .map((d) => d.serial)
          );

          const now = Date.now();
          let newlyConnectedCount = 0;

          for (const svc of discovered) {
            const prevEndpoint = this.knownMdnsPortByInstance.get(svc.instanceName);
            const portChanged = Boolean(prevEndpoint && prevEndpoint !== svc.endpoint);
            const alreadyOnline =
              liveReadySerials.has(svc.endpoint) || liveReadySerials.has(svc.instanceName);

            if (alreadyOnline && !portChanged) {
              this.knownMdnsPortByInstance.set(svc.instanceName, svc.endpoint);
              continue;
            }

            const lastAttempt = this.mdnsConnectAttemptCooldown.get(svc.endpoint) || 0;
            if (!portChanged && now - lastAttempt < 45_000) {
              continue;
            }
            this.mdnsConnectAttemptCooldown.set(svc.endpoint, now);

            const connectRes = await sharedHostWsClient
              .execRawAdb(`connect ${svc.endpoint}`)
              .catch(() => null);
            const out = String(connectRes?.stdout || connectRes?.stderr || '').trim();
            const connectedOk = Boolean(connectRes?.ok && /connected to|already connected/i.test(out));

            if (connectedOk) {
              newlyConnectedCount += 1;
              this.knownMdnsPortByInstance.set(svc.instanceName, svc.endpoint);
              unifiedSystemStream.publish({
                sourceTool: 'CentralBrain·mDNS',
                plane: 'adb',
                osiLayer: 5,
                level: 'action',
                ok: true,
                action: portChanged
                  ? `Re-locked mDNS TLS port (${svc.instanceName})`
                  : `Auto-connected Wireless ADB (${svc.instanceName})`,
                command: `adb connect ${svc.endpoint}`,
                durationMs: 1,
                output: portChanged
                  ? `Port changed ${prevEndpoint} -> ${svc.endpoint}. ${out}`
                  : `Discovered _adb-tls-connect._tcp. ${svc.endpoint}. ${out}`,
              });
            }
          }

          if (newlyConnectedCount > 0) {
            await sharedHostWsClient.refreshDevices().catch(() => null);
            void this.client.recoverResource('net-relay-01', 'powerstage_pro').catch(() => null);
          }
        }
      );
    } catch {
      // Strictly non-blocking background watcher
    } finally {
      this.mdnsPollInFlight = false;
    }
  }

  private pruneExpiredLocalLocks(): void {
    const now = Date.now();
    for (const [resId, lock] of this.localExclusiveLocks.entries()) {
      if (lock.expiresAtMs <= now) {
        this.localExclusiveLocks.delete(resId);
      }
    }
  }

  private async syncBackgroundTick(): Promise<void> {
    try {
      await this.client.runBrainTick();
    } catch {
      // Strictly non-blocking — offline or local-only sessions continue via local arbitration guard
    }
  }

  private observeStreamEvent(ev: SystemStreamEvent): void {
    if (ev.ok || ev.level !== 'error') return;
    const plane = String(ev.plane || '').toLowerCase();
    const mapped =
      plane === 'fastboot'
        ? 'flash-lane-01'
        : plane === 'adb' || plane === 'usb' || plane === 'serial'
          ? 'usb-adb-port-01'
          : plane === 'switchboard' || plane === 'quic' || plane === 'sctp' || plane === 'hotspot'
            ? 'net-relay-01'
            : null;
    if (!mapped) return;

    const now = Date.now();
    const lastReported = this.reportedFaultCooldown.get(mapped) || 0;
    if (now - lastReported < 45_000) return;
    this.reportedFaultCooldown.set(mapped, now);

    // Report degraded/faulted transport signal to URAL Recovery Coordinator in background
    void this.client
      .updateLifecycle(
        mapped,
        'degraded',
        `Autonomous stream correlation (${ev.sourceTool}): ${ev.action}`.slice(0, 180),
        'powerstage_pro'
      )
      .catch(() => {
        // Non-blocking background telemetry
      });
  }

  /**
   * Stage 1 (URAL v1.0): Acquires a fast, non-preemptive lease before an internal feature
   * dispatches on a transport channel. Enforces local non-preemption synchronously and mirrors
   * the allocation to the server URAL v1.0 engine asynchronously.
   */
  public acquireTransportLease(params: {
    channelId: string;
    command: string;
    ownerFeature?: string;
    priority?: PriorityTier;
    forceExclusive?: boolean;
  }): InternalLeaseHandle {
    this.boot();
    this.pruneExpiredLocalLocks();

    const mapping = CHANNEL_TO_RESOURCE[params.channelId] || {
      resourceId: 'usb-adb-port-01',
      siblingId: 'usb-adb-port-02',
      capability: 'adb_shell',
    };

    const isExclusive =
      Boolean(params.forceExclusive) ||
      EXCLUSIVE_CMD_PATTERN.test(params.command) ||
      mapping.capability === 'fastboot_flash' ||
      mapping.capability === 'exclusive_firmware_write';

    const accessMode: AccessMode = isExclusive ? 'exclusive' : 'shared_cooperative';
    const ownerFeature = params.ownerFeature || `transport:${params.channelId}`;
    const priority: PriorityTier = params.priority || (isExclusive ? 'high' : 'normal');

    let resolvedResourceId = mapping.resourceId;
    let migratedFrom: string | undefined;
    let verdict: ArbitrationVerdict = isExclusive ? 'GRANT' : 'SHARE';

    // Local fast-path Golden Invariant: if primary resource is exclusively held by another feature,
    // transparently migrate to healthy sibling instead of stealing the active lock.
    const existingLock = this.localExclusiveLocks.get(mapping.resourceId);
    if (existingLock && existingLock.ownerFeature !== ownerFeature) {
      if (mapping.siblingId && !this.localExclusiveLocks.get(mapping.siblingId)) {
        migratedFrom = mapping.resourceId;
        resolvedResourceId = mapping.siblingId;
        verdict = 'MIGRATE';
      } else {
        verdict = 'DEFERRED';
      }
    }

    const localId = `ural_loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    if (isExclusive && verdict !== 'DEFERRED') {
      this.localExclusiveLocks.set(resolvedResourceId, {
        localId,
        resourceId: resolvedResourceId,
        ownerFeature,
        capability: isExclusive ? 'exclusive_firmware_write' : mapping.capability,
        acquiredAtMs: Date.now(),
        expiresAtMs: Date.now() + 90_000,
      });
    }

    const handle: InternalLeaseHandle = {
      localId,
      resourceId: resolvedResourceId,
      capability: isExclusive && resolvedResourceId.startsWith('usb-') ? 'exclusive_firmware_write' : mapping.capability,
      accessMode,
      ownerFeature,
      acquiredAtMs: Date.now(),
      migratedFrom,
      verdict,
    };

    // Mirror lease asynchronously to the independent server URAL v1.0 engine
    void this.client
      .allocate({
        clientId: 'powerstage_pro',
        targetResourceId: handle.resourceId,
        requiredCapability: handle.capability,
        accessMode: handle.accessMode,
        priority,
        workloadLabel: `${ownerFeature}: ${params.command.slice(0, 60)}`,
        allowMigration: true,
        allowQueue: false,
        ttlSeconds: 120,
      })
      .then((res) => {
        if (res.lease?.leaseId) {
          handle.remoteLeaseId = res.lease.leaseId;
        }
      })
      .catch(() => {
        // Keep transport execution resilient even if backend API is temporarily unreachable
      });

    return handle;
  }

  /**
   * Voluntarily releases an acquired transport lease once the feature operation completes.
   */
  public releaseTransportLease(handle: InternalLeaseHandle): void {
    const existing = this.localExclusiveLocks.get(handle.resourceId);
    if (existing && existing.localId === handle.localId) {
      this.localExclusiveLocks.delete(handle.resourceId);
    }
    if (handle.remoteLeaseId) {
      void this.client.releaseLease(handle.remoteLeaseId, 'powerstage_pro').catch(() => {
        // Best-effort voluntary release; TTL expiry covers network drops
      });
    }
  }

  /**
   * Notifies URAL's Recovery Coordinator autonomously when a transport lane drops and fails over.
   */
  public reportTransportFailover(
    fromChannelId: string,
    toChannelId: string,
    reason: string
  ): void {
    this.boot();
    const failedResource = CHANNEL_TO_RESOURCE[fromChannelId]?.resourceId;
    const recoveredResource = CHANNEL_TO_RESOURCE[toChannelId]?.resourceId;
    if (!failedResource) return;

    this.localExclusiveLocks.delete(failedResource);

    void this.client
      .reportFault(
        failedResource,
        `Autonomous mesh failover (${fromChannelId} -> ${toChannelId}): ${reason}`.slice(0, 180),
        'powerstage_pro'
      )
      .then(() => {
        if (recoveredResource && recoveredResource !== failedResource) {
          return this.client.recoverResource(recoveredResource, 'powerstage_pro');
        }
        return undefined;
      })
      .catch(() => {
        // Non-blocking background recovery sync
      });
  }
}

export const internalCentralBrainRuntime = new InternalCentralBrainRuntime();
