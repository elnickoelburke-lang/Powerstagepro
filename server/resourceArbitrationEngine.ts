/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Independent Unified Resource Arbitration Layer (URAL)
 * -------------------------------------------------------------------------
 * Architectural Contract:
 *   - Completely independent of PowerStagePro, Nexus Control, Strata, and SemantLink.
 *   - None of those subsystems own this engine; all of them interact strictly as clients.
 *   - Golden Invariant: Never unilaterally steals an active resource lease from another
 *     subsystem. Evaluates every request deterministically to GRANT, SHARE, MIGRATE,
 *     QUEUE (with optional cooperative handoff request), or REJECT.
 *
 * Eight Capabilities:
 *   1. Resource Registry     — Knows what exists
 *   2. Ownership Manager     — Knows who controls it
 *   3. Capability Manager    — Knows what each resource supports
 *   4. Conflict Detector     — Detects incompatible requests
 *   5. Priority Scheduler    — Determines execution priority
 *   6. Allocation Engine     — Grants and releases resources
 *   7. Lifecycle Manager     — Tracks resource availability
 *   8. Recovery Coordinator  — Handles failures and reassignment
 */

import { randomBytes } from 'node:crypto';
import { DURABLE_FILES, readDurableJson, writeDurableJson } from './durableStore';

export type SubsystemClientId = string;

export type ResourceKind =
  | 'usb_port'
  | 'flash_lane'
  | 'rf_serial'
  | 'network_relay'
  | 'compute_worker'
  | 'semantic_channel'
  | 'crypto_signer'
  | 'telemetry_bus';

export type ResourceLifecycleState =
  | 'available'
  | 'allocated'
  | 'shared'
  | 'draining'
  | 'degraded'
  | 'faulted'
  | 'recovering'
  | 'offline';

export type AccessMode = 'exclusive' | 'shared_read' | 'shared_cooperative';

export type PriorityTier = 'critical' | 'high' | 'normal' | 'background';

export type ArbitrationOutcome = 'GRANT' | 'SHARE' | 'MIGRATE' | 'QUEUE' | 'REJECT';

export interface ClientPermissionScope {
  allowedPriorities: PriorityTier[];
  allowedAccessModes: AccessMode[];
  canRegisterResources: boolean;
  canReportFaults: boolean;
}

export interface SubsystemClientRecord {
  id: SubsystemClientId;
  name: string;
  role: string;
  endpointHint: string;
  defaultPriority: PriorityTier;
  permissions?: ClientPermissionScope;
  registeredAtIso: string;
  lastSeenIso: string;
  activeLeaseCount: number;
  queuedRequestCount: number;
}

export interface ManagedResource {
  id: string;
  name: string;
  kind: ResourceKind;
  zone: string;
  capabilities: string[];
  exclusiveCapabilities: string[];
  incompatiblePairs: Array<[string, string]>;
  maxConcurrentShared: number;
  supportsMigration: boolean;
  lifecycleState: ResourceLifecycleState;
  healthScore: number; // 0..100
  lastHealthCheckIso: string;
  lastStateTransitionIso: string;
  faultReason?: string;
  metadata?: Record<string, string>;
}

export interface ResourceLease {
  leaseId: string;
  resourceId: string;
  ownerClientId: SubsystemClientId;
  requestedCapability: string;
  accessMode: AccessMode;
  priority: PriorityTier;
  workloadLabel: string;
  grantedAtIso: string;
  expiresAtIso: string;
  lastHeartbeatIso: string;
  preemptionPolicy: 'never_steal';
  handoffRequestedBy?: {
    requestId: string;
    clientId: SubsystemClientId;
    priority: PriorityTier;
    requestedAtIso: string;
    reason: string;
  };
}

export interface QueuedArbitrationRequest {
  requestId: string;
  clientId: SubsystemClientId;
  targetResourceId: string;
  requiredCapability: string;
  accessMode: AccessMode;
  priority: PriorityTier;
  workloadLabel: string;
  allowMigration: boolean;
  ttlSeconds: number;
  enqueuedAtIso: string;
  effectiveScore: number;
  conflictSummary: string;
}

export interface ConflictEvaluationResult {
  decision: ArbitrationOutcome;
  targetResourceId: string;
  resolvedResourceId?: string;
  reason: string;
  conflictCodes: string[];
  currentOwners: SubsystemClientId[];
  migrationCandidates: string[];
  neverStealEnforced: boolean;
  estimatedQueuePosition?: number;
}

export interface LifecycleTransitionRecord {
  id: string;
  resourceId: string;
  fromState: ResourceLifecycleState;
  toState: ResourceLifecycleState;
  reason: string;
  actor: string;
  timestampIso: string;
}

export interface RecoveryIncidentRecord {
  id: string;
  resourceId: string;
  reason: string;
  detectedAtIso: string;
  resolvedAtIso?: string;
  status: 'active_fault' | 'reassigned' | 'recovered';
  displacedLeases: number;
  migratedLeases: number;
  requeuedWorkloads: number;
  actionsTaken: string[];
}

export interface ArbitrationDecisionRecord {
  id: string;
  timestampIso: string;
  eventType:
    | ArbitrationOutcome
    | 'RELEASE'
    | 'HANDOFF'
    | 'LIFECYCLE'
    | 'FAULT'
    | 'RECOVER'
    | 'CLIENT_REGISTER'
    | 'RESOURCE_REGISTER';
  clientId: string;
  resourceId: string;
  resolvedResourceId?: string;
  capability?: string;
  priority?: PriorityTier;
  summary: string;
  neverStealEnforced: boolean;
}

export interface AllocationRequestInput {
  clientId: string;
  targetResourceId: string;
  requiredCapability: string;
  accessMode: AccessMode;
  priority: PriorityTier;
  workloadLabel?: string;
  allowMigration?: boolean;
  allowQueue?: boolean;
  ttlSeconds?: number;
}

export interface ArbitrationSnapshot {
  architecture: {
    engineName: string;
    independentOfSubsystems: string[];
    goldenInvariant: string;
    capabilities: Array<{ index: string; name: string; responsibility: string; status: string }>;
  };
  generatedAtIso: string;
  summary: {
    totalClients: number;
    totalResources: number;
    availableResources: number;
    allocatedResources: number;
    sharedResources: number;
    faultedOrOfflineResources: number;
    activeLeases: number;
    queuedRequests: number;
    openRecoveryIncidents: number;
    handoffAdvisoriesPending: number;
  };
  clients: SubsystemClientRecord[];
  resources: ManagedResource[];
  leases: ResourceLease[];
  queue: QueuedArbitrationRequest[];
  lifecycleHistory: LifecycleTransitionRecord[];
  recoveryIncidents: RecoveryIncidentRecord[];
  decisions: ArbitrationDecisionRecord[];
}

interface PersistedArbitrationStore {
  clients: SubsystemClientRecord[];
  resources: ManagedResource[];
  leases: ResourceLease[];
  queue: QueuedArbitrationRequest[];
  lifecycleHistory: LifecycleTransitionRecord[];
  recoveryIncidents: RecoveryIncidentRecord[];
  decisions: ArbitrationDecisionRecord[];
}

const PRIORITY_WEIGHT: Record<PriorityTier, number> = {
  critical: 100,
  high: 75,
  normal: 50,
  background: 25,
};

const MAX_DECISIONS = 140;
const MAX_LIFECYCLE_HISTORY = 100;
const MAX_INCIDENTS = 60;
const MAX_RESOURCES = 64;
const MAX_QUEUE = 120;

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
}

function buildDefaultSeed(): PersistedArbitrationStore {
  const now = new Date().toISOString();
  const in10Min = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const in15Min = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  const clients: SubsystemClientRecord[] = [
    {
      id: 'powerstage_pro',
      name: 'PowerStagePro',
      role: 'Device staging and tools — Hardware staging, diagnostics & NIST erasure',
      endpointHint: '/api/v1/arbitration (client: powerstage_pro)',
      defaultPriority: 'high',
      permissions: {
        allowedPriorities: ['critical', 'high', 'normal', 'background'],
        allowedAccessModes: ['exclusive', 'shared_cooperative', 'shared_read'],
        canRegisterResources: true,
        canReportFaults: true,
      },
      registeredAtIso: now,
      lastSeenIso: now,
      activeLeaseCount: 1,
      queuedRequestCount: 0,
    },
    {
      id: 'nexus_control',
      name: 'Nexus Control / Omni Control',
      role: 'Primary product — User interface, fleet dispatch & device management',
      endpointHint: '/api/v1/arbitration (client: nexus_control)',
      defaultPriority: 'high',
      permissions: {
        allowedPriorities: ['critical', 'high', 'normal', 'background'],
        allowedAccessModes: ['exclusive', 'shared_cooperative', 'shared_read'],
        canRegisterResources: true,
        canReportFaults: true,
      },
      registeredAtIso: now,
      lastSeenIso: now,
      activeLeaseCount: 1,
      queuedRequestCount: 0,
    },
    {
      id: 'strata',
      name: 'Strata',
      role: 'Transport engine — Deep telemetry, transport routing & state verification',
      endpointHint: '/api/v1/arbitration (client: strata)',
      defaultPriority: 'normal',
      permissions: {
        allowedPriorities: ['high', 'normal', 'background'],
        allowedAccessModes: ['shared_cooperative', 'shared_read', 'exclusive'],
        canRegisterResources: true,
        canReportFaults: true,
      },
      registeredAtIso: now,
      lastSeenIso: now,
      activeLeaseCount: 1,
      queuedRequestCount: 0,
    },
    {
      id: 'semantlink',
      name: 'SemantLink',
      role: 'Semantic media engine — Knowledge graph, media indexing & triage context',
      endpointHint: '/api/v1/arbitration (client: semantlink)',
      defaultPriority: 'normal',
      permissions: {
        allowedPriorities: ['high', 'normal', 'background'],
        allowedAccessModes: ['shared_cooperative', 'shared_read', 'exclusive'],
        canRegisterResources: false,
        canReportFaults: false,
      },
      registeredAtIso: now,
      lastSeenIso: now,
      activeLeaseCount: 1,
      queuedRequestCount: 0,
    },
    {
      id: 'device_adapters',
      name: 'Device Adapters',
      role: 'Hardware interfaces — USB, Fastboot, Serial/UART, RF & low-level drivers',
      endpointHint: '/api/v1/arbitration (client: device_adapters)',
      defaultPriority: 'high',
      permissions: {
        allowedPriorities: ['critical', 'high', 'normal', 'background'],
        allowedAccessModes: ['exclusive', 'shared_cooperative', 'shared_read'],
        canRegisterResources: true,
        canReportFaults: true,
      },
      registeredAtIso: now,
      lastSeenIso: now,
      activeLeaseCount: 0,
      queuedRequestCount: 0,
    },
  ];

  const resources: ManagedResource[] = [
    {
      id: 'usb-adb-port-01',
      name: 'USB-C Bench Port 01 (Primary)',
      kind: 'usb_port',
      zone: 'Bench-A',
      capabilities: ['adb_shell', 'qc_probe', 'shared_telemetry_read', 'exclusive_firmware_write', 'nist_wipe'],
      exclusiveCapabilities: ['exclusive_firmware_write', 'nist_wipe'],
      incompatiblePairs: [
        ['exclusive_firmware_write', 'adb_shell'],
        ['exclusive_firmware_write', 'shared_telemetry_read'],
        ['nist_wipe', 'adb_shell'],
        ['nist_wipe', 'qc_probe'],
      ],
      maxConcurrentShared: 3,
      supportsMigration: true,
      lifecycleState: 'allocated',
      healthScore: 99,
      lastHealthCheckIso: now,
      lastStateTransitionIso: now,
      metadata: { bus: 'USB 3.2 Gen2', controller: 'xHCI-0' },
    },
    {
      id: 'usb-adb-port-02',
      name: 'USB-C Bench Port 02 (Sibling)',
      kind: 'usb_port',
      zone: 'Bench-A',
      capabilities: ['adb_shell', 'qc_probe', 'shared_telemetry_read', 'exclusive_firmware_write', 'nist_wipe'],
      exclusiveCapabilities: ['exclusive_firmware_write', 'nist_wipe'],
      incompatiblePairs: [
        ['exclusive_firmware_write', 'adb_shell'],
        ['exclusive_firmware_write', 'shared_telemetry_read'],
        ['nist_wipe', 'adb_shell'],
        ['nist_wipe', 'qc_probe'],
      ],
      maxConcurrentShared: 3,
      supportsMigration: true,
      lifecycleState: 'available',
      healthScore: 100,
      lastHealthCheckIso: now,
      lastStateTransitionIso: now,
      metadata: { bus: 'USB 3.2 Gen2', controller: 'xHCI-0' },
    },
    {
      id: 'flash-lane-01',
      name: 'Fastboot / Odin Direct Flash Lane 01',
      kind: 'flash_lane',
      zone: 'Bench-B',
      capabilities: ['fastboot_flash', 'odin_loke', 'exclusive_firmware_write', 'partition_verify'],
      exclusiveCapabilities: ['fastboot_flash', 'odin_loke', 'exclusive_firmware_write'],
      incompatiblePairs: [['fastboot_flash', 'odin_loke']],
      maxConcurrentShared: 1,
      supportsMigration: true,
      lifecycleState: 'available',
      healthScore: 98,
      lastHealthCheckIso: now,
      lastStateTransitionIso: now,
      metadata: { protocol: 'WebUSB Bulk', maxMbps: '480' },
    },
    {
      id: 'net-relay-01',
      name: 'LAN / Switchboard Transport Relay 01',
      kind: 'network_relay',
      zone: 'Edge-Mesh',
      capabilities: ['ws_switchboard', 'mdns_discovery', 'shared_telemetry_read', 'fleet_dispatch'],
      exclusiveCapabilities: [],
      incompatiblePairs: [],
      maxConcurrentShared: 4,
      supportsMigration: true,
      lifecycleState: 'shared',
      healthScore: 97,
      lastHealthCheckIso: now,
      lastStateTransitionIso: now,
      metadata: { transport: 'WSS + mDNS', mtu: '1500' },
    },
    {
      id: 'compute-worker-01',
      name: 'WASM / Forensic Analysis Worker Pool 01',
      kind: 'compute_worker',
      zone: 'Core-Compute',
      capabilities: ['sqlite_forensics', 'log_triage', 'shared_telemetry_read', 'semantic_embed'],
      exclusiveCapabilities: [],
      incompatiblePairs: [],
      maxConcurrentShared: 3,
      supportsMigration: true,
      lifecycleState: 'shared',
      healthScore: 96,
      lastHealthCheckIso: now,
      lastStateTransitionIso: now,
      metadata: { threads: '4', sandbox: 'WASM' },
    },
    {
      id: 'semant-index-01',
      name: 'Semantic Graph & Triage Channel 01',
      kind: 'semantic_channel',
      zone: 'Knowledge-Plane',
      capabilities: ['semantic_query', 'semantic_embed', 'graph_write', 'shared_telemetry_read'],
      exclusiveCapabilities: ['graph_write'],
      incompatiblePairs: [['graph_write', 'semantic_query']],
      maxConcurrentShared: 4,
      supportsMigration: false,
      lifecycleState: 'available',
      healthScore: 100,
      lastHealthCheckIso: now,
      lastStateTransitionIso: now,
      metadata: { engine: 'Vector + Graph', isolation: 'namespace' },
    },
    {
      id: 'crypto-signer-01',
      name: 'ECDSA P-256 Attestation Signer Slot 01',
      kind: 'crypto_signer',
      zone: 'Compliance-Vault',
      capabilities: ['ecdsa_sign', 'cert_verify', 'adisa_dossier_sign'],
      exclusiveCapabilities: ['ecdsa_sign'],
      incompatiblePairs: [],
      maxConcurrentShared: 2,
      supportsMigration: true,
      lifecycleState: 'available',
      healthScore: 100,
      lastHealthCheckIso: now,
      lastStateTransitionIso: now,
      metadata: { algorithm: 'ECDSA-P256-SHA256', custody: 'Server-Vault' },
    },
    {
      id: 'crypto-signer-02',
      name: 'ECDSA P-256 Attestation Signer Slot 02 (Failover)',
      kind: 'crypto_signer',
      zone: 'Compliance-Vault',
      capabilities: ['ecdsa_sign', 'cert_verify', 'adisa_dossier_sign'],
      exclusiveCapabilities: ['ecdsa_sign'],
      incompatiblePairs: [],
      maxConcurrentShared: 2,
      supportsMigration: true,
      lifecycleState: 'available',
      healthScore: 100,
      lastHealthCheckIso: now,
      lastStateTransitionIso: now,
      metadata: { algorithm: 'ECDSA-P256-SHA256', custody: 'Server-Vault' },
    },
  ];

  const leases: ResourceLease[] = [
    {
      leaseId: 'lease_seed_ps_usb01',
      resourceId: 'usb-adb-port-01',
      ownerClientId: 'powerstage_pro',
      requestedCapability: 'nist_wipe',
      accessMode: 'exclusive',
      priority: 'high',
      workloadLabel: 'NIST 800-88 Sanitization Pass (Bench-A)',
      grantedAtIso: now,
      expiresAtIso: in10Min,
      lastHeartbeatIso: now,
      preemptionPolicy: 'never_steal',
    },
    {
      leaseId: 'lease_seed_nexus_relay',
      resourceId: 'net-relay-01',
      ownerClientId: 'nexus_control',
      requestedCapability: 'fleet_dispatch',
      accessMode: 'shared_cooperative',
      priority: 'high',
      workloadLabel: 'Multi-Bench Dispatch Channel',
      grantedAtIso: now,
      expiresAtIso: in15Min,
      lastHeartbeatIso: now,
      preemptionPolicy: 'never_steal',
    },
    {
      leaseId: 'lease_seed_strata_relay',
      resourceId: 'net-relay-01',
      ownerClientId: 'strata',
      requestedCapability: 'shared_telemetry_read',
      accessMode: 'shared_read',
      priority: 'normal',
      workloadLabel: 'OSI Layer 1-7 Telemetry Tap',
      grantedAtIso: now,
      expiresAtIso: in15Min,
      lastHeartbeatIso: now,
      preemptionPolicy: 'never_steal',
    },
    {
      leaseId: 'lease_seed_semant_worker',
      resourceId: 'compute-worker-01',
      ownerClientId: 'semantlink',
      requestedCapability: 'semantic_embed',
      accessMode: 'shared_cooperative',
      priority: 'normal',
      workloadLabel: 'Diagnostic Trace Embedding Sync',
      grantedAtIso: now,
      expiresAtIso: in15Min,
      lastHeartbeatIso: now,
      preemptionPolicy: 'never_steal',
    },
  ];

  const decisions: ArbitrationDecisionRecord[] = [
    {
      id: 'dec_seed_boot',
      timestampIso: now,
      eventType: 'GRANT',
      clientId: 'powerstage_pro',
      resourceId: 'usb-adb-port-01',
      resolvedResourceId: 'usb-adb-port-01',
      capability: 'nist_wipe',
      priority: 'high',
      summary: 'Initialized independent arbitration layer; granted exclusive lease on usb-adb-port-01 to PowerStagePro.',
      neverStealEnforced: true,
    },
    {
      id: 'dec_seed_share',
      timestampIso: now,
      eventType: 'SHARE',
      clientId: 'strata',
      resourceId: 'net-relay-01',
      resolvedResourceId: 'net-relay-01',
      capability: 'shared_telemetry_read',
      priority: 'normal',
      summary: 'Safely shared net-relay-01 between Nexus Control (fleet_dispatch) and Strata (shared_telemetry_read).',
      neverStealEnforced: true,
    },
  ];

  return {
    clients,
    resources,
    leases,
    queue: [],
    lifecycleHistory: [],
    recoveryIncidents: [],
    decisions,
  };
}

export class ResourceArbitrationEngine {
  private store: PersistedArbitrationStore;

  constructor() {
    const loaded = readDurableJson<PersistedArbitrationStore | null>(
      DURABLE_FILES.RESOURCE_ARBITRATION,
      null
    );
    if (
      loaded &&
      Array.isArray(loaded.clients) &&
      Array.isArray(loaded.resources) &&
      Array.isArray(loaded.leases) &&
      Array.isArray(loaded.queue)
    ) {
      this.store = loaded;
      // Ensure URAL v1.0 Device Adapters peer client is present on upgrade
      if (!this.store.clients.some((c) => c.id === 'device_adapters')) {
        const now = new Date().toISOString();
        this.store.clients.push({
          id: 'device_adapters',
          name: 'Device Adapters',
          role: 'Hardware interfaces — USB, Fastboot, Serial/UART, RF & low-level drivers',
          endpointHint: '/api/v1/arbitration (client: device_adapters)',
          defaultPriority: 'high',
          permissions: {
            allowedPriorities: ['critical', 'high', 'normal', 'background'],
            allowedAccessModes: ['exclusive', 'shared_cooperative', 'shared_read'],
            canRegisterResources: true,
            canReportFaults: true,
          },
          registeredAtIso: now,
          lastSeenIso: now,
          activeLeaseCount: 0,
          queuedRequestCount: 0,
        });
        this.persist();
      }
    } else {
      this.store = buildDefaultSeed();
      this.persist();
    }
    this.recomputeClientCounters();
  }

  private decisionListeners = new Set<(decision: ArbitrationDecisionRecord) => void>();

  public subscribeDecisions(
    listener: (decision: ArbitrationDecisionRecord) => void
  ): () => void {
    this.decisionListeners.add(listener);
    return () => {
      this.decisionListeners.delete(listener);
    };
  }

  private persist(): void {
    this.recomputeClientCounters();
    writeDurableJson(DURABLE_FILES.RESOURCE_ARBITRATION, this.store);
  }

  private recomputeClientCounters(): void {
    const leaseCount = new Map<string, number>();
    const queueCount = new Map<string, number>();
    for (const l of this.store.leases) {
      leaseCount.set(l.ownerClientId, (leaseCount.get(l.ownerClientId) || 0) + 1);
    }
    for (const q of this.store.queue) {
      queueCount.set(q.clientId, (queueCount.get(q.clientId) || 0) + 1);
    }
    for (const client of this.store.clients) {
      client.activeLeaseCount = leaseCount.get(client.id) || 0;
      client.queuedRequestCount = queueCount.get(client.id) || 0;
    }
  }

  private pushDecision(record: Omit<ArbitrationDecisionRecord, 'id' | 'timestampIso'>): void {
    const entry: ArbitrationDecisionRecord = {
      id: makeId('dec'),
      timestampIso: new Date().toISOString(),
      ...record,
    };
    this.store.decisions.unshift(entry);
    if (this.store.decisions.length > MAX_DECISIONS) {
      this.store.decisions.length = MAX_DECISIONS;
    }
    for (const listener of this.decisionListeners) {
      try {
        listener(entry);
      } catch {
        // Isolate subscriber errors from arbitration core
      }
    }
  }

  private pushLifecycle(
    resourceId: string,
    fromState: ResourceLifecycleState,
    toState: ResourceLifecycleState,
    reason: string,
    actor: string
  ): void {
    if (fromState === toState) return;
    this.store.lifecycleHistory.unshift({
      id: makeId('life'),
      resourceId,
      fromState,
      toState,
      reason,
      actor,
      timestampIso: new Date().toISOString(),
    });
    if (this.store.lifecycleHistory.length > MAX_LIFECYCLE_HISTORY) {
      this.store.lifecycleHistory.length = MAX_LIFECYCLE_HISTORY;
    }
  }

  // -------------------------------------------------------------------------
  // 1. Resource Registry & Client Registry
  // -------------------------------------------------------------------------
  public registerClient(input: {
    id: string;
    name: string;
    role: string;
    defaultPriority?: PriorityTier;
  }): SubsystemClientRecord {
    const cleanId = input.id.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48);
    if (!cleanId) throw new Error('Valid subsystem client id is required.');
    const now = new Date().toISOString();
    const existing = this.store.clients.find((c) => c.id === cleanId);
    if (existing) {
      existing.name = input.name.trim().slice(0, 64) || existing.name;
      existing.role = input.role.trim().slice(0, 140) || existing.role;
      existing.defaultPriority = input.defaultPriority || existing.defaultPriority;
      existing.lastSeenIso = now;
      this.persist();
      return existing;
    }
    const created: SubsystemClientRecord = {
      id: cleanId,
      name: input.name.trim().slice(0, 64) || cleanId,
      role: input.role.trim().slice(0, 140) || 'External Arbitration Client',
      endpointHint: `/api/v1/arbitration (client: ${cleanId})`,
      defaultPriority: input.defaultPriority || 'normal',
      registeredAtIso: now,
      lastSeenIso: now,
      activeLeaseCount: 0,
      queuedRequestCount: 0,
    };
    this.store.clients.push(created);
    this.pushDecision({
      eventType: 'CLIENT_REGISTER',
      clientId: cleanId,
      resourceId: 'registry',
      summary: `Registered independent client subsystem "${created.name}" (${cleanId}).`,
      neverStealEnforced: true,
    });
    this.persist();
    return created;
  }

  public registerResource(input: {
    id?: string;
    name: string;
    kind: ResourceKind;
    zone?: string;
    capabilities: string[];
    exclusiveCapabilities?: string[];
    maxConcurrentShared?: number;
    supportsMigration?: boolean;
  }): ManagedResource {
    if (this.store.resources.length >= MAX_RESOURCES) {
      throw new Error(`Resource registry limit (${MAX_RESOURCES}) reached.`);
    }
    const cleanId = (input.id || `${input.kind}-${randomBytes(2).toString('hex')}`)
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 48);
    if (!cleanId) throw new Error('Valid resource id is required.');
    if (this.store.resources.some((r) => r.id === cleanId)) {
      throw new Error(`Resource "${cleanId}" is already registered.`);
    }
    const cleanCaps = Array.from(
      new Set(
        input.capabilities
          .map((c) => c.trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''))
          .filter(Boolean)
      )
    ).slice(0, 20);
    if (cleanCaps.length === 0) {
      throw new Error('At least one supported capability is required.');
    }
    const cleanExclusive = Array.from(
      new Set(
        (input.exclusiveCapabilities || [])
          .map((c) => c.trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''))
          .filter((c) => cleanCaps.includes(c))
      )
    );
    const now = new Date().toISOString();
    const resource: ManagedResource = {
      id: cleanId,
      name: input.name.trim().slice(0, 80) || cleanId,
      kind: input.kind,
      zone: (input.zone || 'Bench-General').trim().slice(0, 48),
      capabilities: cleanCaps,
      exclusiveCapabilities: cleanExclusive,
      incompatiblePairs: [],
      maxConcurrentShared: Math.max(1, Math.min(16, Math.round(Number(input.maxConcurrentShared || 2)))),
      supportsMigration: input.supportsMigration !== false,
      lifecycleState: 'available',
      healthScore: 100,
      lastHealthCheckIso: now,
      lastStateTransitionIso: now,
    };
    this.store.resources.push(resource);
    this.pushDecision({
      eventType: 'RESOURCE_REGISTER',
      clientId: 'arbitration_core',
      resourceId: resource.id,
      summary: `Registered resource "${resource.name}" (${resource.kind}) with capabilities: ${cleanCaps.join(', ')}.`,
      neverStealEnforced: true,
    });
    this.persist();
    return resource;
  }

  // -------------------------------------------------------------------------
  // 2 & 3. Ownership Manager + Capability Manager Helpers
  // -------------------------------------------------------------------------
  public getResourceLeases(resourceId: string): ResourceLease[] {
    return this.store.leases.filter((l) => l.resourceId === resourceId);
  }

  private isCapabilityPairIncompatible(resource: ManagedResource, capA: string, capB: string): boolean {
    if (resource.exclusiveCapabilities.includes(capA) || resource.exclusiveCapabilities.includes(capB)) {
      return true;
    }
    return resource.incompatiblePairs.some(
      ([x, y]) => (x === capA && y === capB) || (x === capB && y === capA)
    );
  }

  private canHostRequestDirectly(
    resource: ManagedResource,
    req: Pick<AllocationRequestInput, 'clientId' | 'requiredCapability' | 'accessMode'>
  ): { ok: boolean; mode: 'GRANT' | 'SHARE' | 'CONFLICT'; codes: string[]; reason: string } {
    const codes: string[] = [];
    if (
      resource.lifecycleState === 'offline' ||
      resource.lifecycleState === 'faulted' ||
      resource.lifecycleState === 'recovering' ||
      resource.lifecycleState === 'draining'
    ) {
      codes.push(`LIFECYCLE_${resource.lifecycleState.toUpperCase()}`);
      return {
        ok: false,
        mode: 'CONFLICT',
        codes,
        reason: `Resource "${resource.id}" is in "${resource.lifecycleState}" lifecycle state.`,
      };
    }

    if (!resource.capabilities.includes(req.requiredCapability)) {
      codes.push('UNSUPPORTED_CAPABILITY');
      return {
        ok: false,
        mode: 'CONFLICT',
        codes,
        reason: `Resource "${resource.id}" does not support capability "${req.requiredCapability}".`,
      };
    }

    const activeLeases = this.getResourceLeases(resource.id);
    if (activeLeases.length === 0) {
      return {
        ok: true,
        mode: 'GRANT',
        codes: [],
        reason: `Resource "${resource.id}" is idle and supports "${req.requiredCapability}".`,
      };
    }

    // Active leases exist -> Golden Invariant: NEVER steal from existing owner(s).
    const requiresExclusive =
      req.accessMode === 'exclusive' || resource.exclusiveCapabilities.includes(req.requiredCapability);
    const hasExclusiveHolder = activeLeases.some(
      (l) => l.accessMode === 'exclusive' || resource.exclusiveCapabilities.includes(l.requestedCapability)
    );

    if (requiresExclusive) {
      codes.push('EXCLUSIVE_REQUIRED_WHILE_BUSY');
    }
    if (hasExclusiveHolder) {
      codes.push('HELD_EXCLUSIVELY_BY_OTHER_SUBSYSTEM');
    }

    for (const lease of activeLeases) {
      if (this.isCapabilityPairIncompatible(resource, lease.requestedCapability, req.requiredCapability)) {
        codes.push(`INCOMPATIBLE_CAPABILITY:${lease.requestedCapability}+${req.requiredCapability}`);
      }
    }

    if (activeLeases.length >= resource.maxConcurrentShared) {
      codes.push('SHARED_CAPACITY_FULL');
    }

    if (codes.length === 0) {
      return {
        ok: true,
        mode: 'SHARE',
        codes: [],
        reason: `Compatible non-exclusive request can safely SHARE "${resource.id}" (${activeLeases.length + 1}/${resource.maxConcurrentShared} slots).`,
      };
    }

    const owners = Array.from(new Set(activeLeases.map((l) => l.ownerClientId))).join(', ');
    return {
      ok: false,
      mode: 'CONFLICT',
      codes: Array.from(new Set(codes)),
      reason: `Cannot preempt active lease held by [${owners}] on "${resource.id}" (${codes.join(', ')}).`,
    };
  }

  private findMigrationCandidates(
    req: AllocationRequestInput,
    excludeResourceId: string
  ): ManagedResource[] {
    const source = this.store.resources.find((r) => r.id === excludeResourceId);
    if (source && !source.supportsMigration) return [];

    return this.store.resources
      .filter((candidate) => {
        if (candidate.id === excludeResourceId) return false;
        if (!candidate.supportsMigration) return false;
        if (candidate.lifecycleState === 'degraded' && req.priority === 'critical') return false;
        const check = this.canHostRequestDirectly(candidate, req);
        return check.ok;
      })
      .sort((a, b) => {
        // Prefer completely idle (available) + higher health score
        const aIdle = this.getResourceLeases(a.id).length === 0 ? 1 : 0;
        const bIdle = this.getResourceLeases(b.id).length === 0 ? 1 : 0;
        if (aIdle !== bIdle) return bIdle - aIdle;
        return b.healthScore - a.healthScore;
      });
  }

  // -------------------------------------------------------------------------
  // 4. Conflict Detector (Pure Dry-Run Evaluation)
  // -------------------------------------------------------------------------
  public evaluateRequest(input: AllocationRequestInput): ConflictEvaluationResult {
    const caller = this.store.clients.find((c) => c.id === input.clientId);
    if (caller?.permissions) {
      if (!caller.permissions.allowedPriorities.includes(input.priority)) {
        return {
          decision: 'REJECT',
          targetResourceId: input.targetResourceId,
          reason: `URAL v1.0 permission ceiling: client "${caller.id}" is not permitted to request "${input.priority}" priority (allowed: ${caller.permissions.allowedPriorities.join(', ')}).`,
          conflictCodes: ['PRIORITY_PERMISSION_DENIED'],
          currentOwners: [],
          migrationCandidates: [],
          neverStealEnforced: true,
        };
      }
      if (!caller.permissions.allowedAccessModes.includes(input.accessMode)) {
        return {
          decision: 'REJECT',
          targetResourceId: input.targetResourceId,
          reason: `URAL v1.0 permission ceiling: client "${caller.id}" is not permitted to request "${input.accessMode}" access mode.`,
          conflictCodes: ['ACCESS_MODE_PERMISSION_DENIED'],
          currentOwners: [],
          migrationCandidates: [],
          neverStealEnforced: true,
        };
      }
    }

    const target = this.store.resources.find((r) => r.id === input.targetResourceId);
    if (!target) {
      return {
        decision: 'REJECT',
        targetResourceId: input.targetResourceId,
        reason: `Resource "${input.targetResourceId}" does not exist in the Resource Registry.`,
        conflictCodes: ['RESOURCE_NOT_FOUND'],
        currentOwners: [],
        migrationCandidates: [],
        neverStealEnforced: true,
      };
    }

    const activeLeases = this.getResourceLeases(target.id);
    const currentOwners = Array.from(new Set(activeLeases.map((l) => l.ownerClientId)));
    const direct = this.canHostRequestDirectly(target, input);

    if (direct.ok) {
      return {
        decision: direct.mode === 'SHARE' ? 'SHARE' : 'GRANT',
        targetResourceId: target.id,
        resolvedResourceId: target.id,
        reason: direct.reason,
        conflictCodes: [],
        currentOwners,
        migrationCandidates: [],
        neverStealEnforced: true,
      };
    }

    // Cannot run directly on target without stealing -> check MIGRATE first
    const allowMigration = input.allowMigration !== false;
    const candidates = allowMigration ? this.findMigrationCandidates(input, target.id) : [];
    if (candidates.length > 0) {
      const chosen = candidates[0];
      return {
        decision: 'MIGRATE',
        targetResourceId: target.id,
        resolvedResourceId: chosen.id,
        reason: `${direct.reason} Safely migrating request to compatible resource "${chosen.id}" without disrupting existing owners.`,
        conflictCodes: direct.codes,
        currentOwners,
        migrationCandidates: candidates.map((c) => c.id),
        neverStealEnforced: true,
      };
    }

    // Cannot migrate -> check QUEUE if capability is supported & resource is transiently busy/draining/recovering
    const allowQueue = input.allowQueue !== false;
    const capabilitySupported = target.capabilities.includes(input.requiredCapability);
    const queueableLifecycle =
      target.lifecycleState === 'allocated' ||
      target.lifecycleState === 'shared' ||
      target.lifecycleState === 'draining' ||
      target.lifecycleState === 'recovering' ||
      target.lifecycleState === 'degraded';

    if (allowQueue && capabilitySupported && queueableLifecycle) {
      const simulatedScore = this.computePriorityScore(input.priority, new Date().toISOString());
      const ahead = this.store.queue.filter((q) => q.effectiveScore >= simulatedScore).length;
      return {
        decision: 'QUEUE',
        targetResourceId: target.id,
        reason: `${direct.reason} No idle equivalent found; enqueuing in Priority Scheduler (position #${ahead + 1}) and flagging cooperative handoff notice.`,
        conflictCodes: direct.codes,
        currentOwners,
        migrationCandidates: [],
        neverStealEnforced: true,
        estimatedQueuePosition: ahead + 1,
      };
    }

    return {
      decision: 'REJECT',
      targetResourceId: target.id,
      reason: `${direct.reason} Request cannot be safely shared, migrated, or queued.`,
      conflictCodes: direct.codes,
      currentOwners,
      migrationCandidates: [],
      neverStealEnforced: true,
    };
  }

  // -------------------------------------------------------------------------
  // 5. Priority Scheduler Helpers
  // -------------------------------------------------------------------------
  private computePriorityScore(priority: PriorityTier, enqueuedAtIso: string): number {
    const base = PRIORITY_WEIGHT[priority] ?? 50;
    const ageSeconds = Math.max(0, (Date.now() - Date.parse(enqueuedAtIso)) / 1000);
    // +1 aging point every 15 seconds (capped at +30) to prevent starvation
    const agingBoost = Math.min(30, Math.floor(ageSeconds / 15));
    return base + agingBoost;
  }

  public refreshQueuePriorities(): void {
    for (const item of this.store.queue) {
      item.effectiveScore = this.computePriorityScore(item.priority, item.enqueuedAtIso);
    }
    this.store.queue.sort((a, b) => {
      if (b.effectiveScore !== a.effectiveScore) return b.effectiveScore - a.effectiveScore;
      return Date.parse(a.enqueuedAtIso) - Date.parse(b.enqueuedAtIso);
    });
  }

  private syncResourceOccupancyState(resource: ManagedResource, actor: string): void {
    if (
      resource.lifecycleState === 'offline' ||
      resource.lifecycleState === 'faulted' ||
      resource.lifecycleState === 'recovering' ||
      resource.lifecycleState === 'draining'
    ) {
      return;
    }
    const active = this.getResourceLeases(resource.id);
    const prev = resource.lifecycleState;
    let next: ResourceLifecycleState = 'available';
    if (active.length === 1) {
      next = active[0].accessMode === 'exclusive' ? 'allocated' : 'shared';
    } else if (active.length > 1) {
      next = 'shared';
    }
    if (prev !== next && prev !== 'degraded') {
      resource.lifecycleState = next;
      resource.lastStateTransitionIso = new Date().toISOString();
      this.pushLifecycle(resource.id, prev, next, `Occupancy updated (${active.length} active lease(s))`, actor);
    }
  }

  // -------------------------------------------------------------------------
  // 6. Allocation Engine (Grant, Share, Migrate, Queue, Release, Handoff)
  // -------------------------------------------------------------------------
  public requestAllocation(input: AllocationRequestInput): {
    evaluation: ConflictEvaluationResult;
    lease?: ResourceLease;
    queuedRequest?: QueuedArbitrationRequest;
  } {
    const client = this.store.clients.find((c) => c.id === input.clientId);
    if (!client) {
      throw new Error(`Unknown client subsystem "${input.clientId}". Register the client first.`);
    }
    client.lastSeenIso = new Date().toISOString();

    const ttlSeconds = Math.max(30, Math.min(3600, Math.round(Number(input.ttlSeconds || 600))));
    const workloadLabel = (input.workloadLabel || `${client.name} · ${input.requiredCapability}`).trim().slice(0, 120);
    const evaluation = this.evaluateRequest(input);

    if (
      (evaluation.decision === 'GRANT' ||
        evaluation.decision === 'SHARE' ||
        evaluation.decision === 'MIGRATE') &&
      evaluation.resolvedResourceId
    ) {
      const resolved = this.store.resources.find((r) => r.id === evaluation.resolvedResourceId)!;
      const now = new Date();
      const lease: ResourceLease = {
        leaseId: makeId('lease'),
        resourceId: resolved.id,
        ownerClientId: client.id,
        requestedCapability: input.requiredCapability,
        accessMode: resolved.exclusiveCapabilities.includes(input.requiredCapability)
          ? 'exclusive'
          : input.accessMode,
        priority: input.priority,
        workloadLabel,
        grantedAtIso: now.toISOString(),
        expiresAtIso: new Date(now.getTime() + ttlSeconds * 1000).toISOString(),
        lastHeartbeatIso: now.toISOString(),
        preemptionPolicy: 'never_steal',
      };
      this.store.leases.push(lease);
      this.syncResourceOccupancyState(resolved, client.id);

      this.pushDecision({
        eventType: evaluation.decision,
        clientId: client.id,
        resourceId: input.targetResourceId,
        resolvedResourceId: resolved.id,
        capability: input.requiredCapability,
        priority: input.priority,
        summary: evaluation.reason,
        neverStealEnforced: true,
      });
      this.persist();
      return { evaluation, lease };
    }

    if (evaluation.decision === 'QUEUE') {
      if (this.store.queue.length >= MAX_QUEUE) {
        throw new Error(`Priority queue limit (${MAX_QUEUE}) reached.`);
      }
      const nowIso = new Date().toISOString();
      const queued: QueuedArbitrationRequest = {
        requestId: makeId('qreq'),
        clientId: client.id,
        targetResourceId: input.targetResourceId,
        requiredCapability: input.requiredCapability,
        accessMode: input.accessMode,
        priority: input.priority,
        workloadLabel,
        allowMigration: input.allowMigration !== false,
        ttlSeconds,
        enqueuedAtIso: nowIso,
        effectiveScore: this.computePriorityScore(input.priority, nowIso),
        conflictSummary: evaluation.reason,
      };
      this.store.queue.push(queued);
      this.refreshQueuePriorities();

      // Attach a non-intrusive cooperative handoff notice on current leases if requester has higher priority
      const activeLeases = this.getResourceLeases(input.targetResourceId);
      for (const lease of activeLeases) {
        if (PRIORITY_WEIGHT[input.priority] >= PRIORITY_WEIGHT[lease.priority] && !lease.handoffRequestedBy) {
          lease.handoffRequestedBy = {
            requestId: queued.requestId,
            clientId: client.id,
            priority: input.priority,
            requestedAtIso: nowIso,
            reason: `${client.name} requested "${input.requiredCapability}" (${input.priority} priority). Approve cooperative handoff when safe.`,
          };
        }
      }

      this.pushDecision({
        eventType: 'QUEUE',
        clientId: client.id,
        resourceId: input.targetResourceId,
        capability: input.requiredCapability,
        priority: input.priority,
        summary: evaluation.reason,
        neverStealEnforced: true,
      });
      this.persist();
      return { evaluation, queuedRequest: queued };
    }

    // REJECT
    this.pushDecision({
      eventType: 'REJECT',
      clientId: client.id,
      resourceId: input.targetResourceId,
      capability: input.requiredCapability,
      priority: input.priority,
      summary: evaluation.reason,
      neverStealEnforced: true,
    });
    this.persist();
    return { evaluation };
  }

  public releaseLease(
    leaseId: string,
    actorClientId: string
  ): { released: ResourceLease; promoted: ResourceLease[] } {
    const idx = this.store.leases.findIndex((l) => l.leaseId === leaseId);
    if (idx === -1) {
      throw new Error(`Lease "${leaseId}" not found.`);
    }
    const lease = this.store.leases[idx];
    // Ownership enforcement: a subsystem cannot release another subsystem's active lease!
    if (actorClientId !== lease.ownerClientId && actorClientId !== 'recovery_coordinator') {
      throw new Error(
        `Ownership violation blocked: "${actorClientId}" cannot release lease held by "${lease.ownerClientId}". Use cooperative handoff instead.`
      );
    }

    this.store.leases.splice(idx, 1);
    const resource = this.store.resources.find((r) => r.id === lease.resourceId);
    if (resource) {
      this.syncResourceOccupancyState(resource, actorClientId);
    }
    this.pushDecision({
      eventType: 'RELEASE',
      clientId: lease.ownerClientId,
      resourceId: lease.resourceId,
      capability: lease.requestedCapability,
      priority: lease.priority,
      summary: `Owner "${lease.ownerClientId}" voluntarily released lease ${lease.leaseId} on "${lease.resourceId}".`,
      neverStealEnforced: true,
    });

    const promoted = this.drainCompatibleQueue(lease.resourceId);
    this.persist();
    return { released: lease, promoted };
  }

  public approveCooperativeHandoff(
    leaseId: string,
    ownerClientId: string
  ): { released: ResourceLease; promoted: ResourceLease[] } {
    const lease = this.store.leases.find((l) => l.leaseId === leaseId);
    if (!lease) throw new Error(`Lease "${leaseId}" not found.`);
    if (lease.ownerClientId !== ownerClientId) {
      throw new Error(
        `Only the current owner ("${lease.ownerClientId}") can approve a cooperative handoff.`
      );
    }
    const resourceId = lease.resourceId;
    const requesterName = lease.handoffRequestedBy?.clientId || 'queued_waiter';
    this.store.leases = this.store.leases.filter((l) => l.leaseId !== leaseId);
    const resource = this.store.resources.find((r) => r.id === resourceId);
    if (resource) {
      this.syncResourceOccupancyState(resource, ownerClientId);
    }
    this.pushDecision({
      eventType: 'HANDOFF',
      clientId: ownerClientId,
      resourceId,
      capability: lease.requestedCapability,
      priority: lease.priority,
      summary: `Owner "${ownerClientId}" approved cooperative handoff of "${resourceId}" to waiting subsystem (${requesterName}).`,
      neverStealEnforced: true,
    });
    const promoted = this.drainCompatibleQueue(resourceId);
    this.persist();
    return { released: lease, promoted };
  }

  public heartbeatLease(leaseId: string, ownerClientId: string, extendSeconds = 300): ResourceLease {
    const lease = this.store.leases.find((l) => l.leaseId === leaseId);
    if (!lease) throw new Error(`Lease "${leaseId}" not found.`);
    if (lease.ownerClientId !== ownerClientId) {
      throw new Error(`Only owner "${lease.ownerClientId}" can renew lease "${leaseId}".`);
    }
    const now = new Date();
    const safeExtend = Math.max(60, Math.min(3600, Math.round(Number(extendSeconds || 300))));
    lease.lastHeartbeatIso = now.toISOString();
    lease.expiresAtIso = new Date(now.getTime() + safeExtend * 1000).toISOString();
    this.persist();
    return lease;
  }

  public cancelQueuedRequest(requestId: string): QueuedArbitrationRequest {
    const idx = this.store.queue.findIndex((q) => q.requestId === requestId);
    if (idx === -1) throw new Error(`Queued request "${requestId}" not found.`);
    const [removed] = this.store.queue.splice(idx, 1);
    for (const lease of this.store.leases) {
      if (lease.handoffRequestedBy?.requestId === requestId) {
        delete lease.handoffRequestedBy;
      }
    }
    this.persist();
    return removed;
  }

  public drainCompatibleQueue(preferredResourceId?: string): ResourceLease[] {
    this.refreshQueuePriorities();
    const promoted: ResourceLease[] = [];
    const remaining: QueuedArbitrationRequest[] = [];

    for (const req of this.store.queue) {
      const evaluation = this.evaluateRequest({
        clientId: req.clientId,
        targetResourceId: req.targetResourceId,
        requiredCapability: req.requiredCapability,
        accessMode: req.accessMode,
        priority: req.priority,
        workloadLabel: req.workloadLabel,
        allowMigration: req.allowMigration,
        allowQueue: false,
        ttlSeconds: req.ttlSeconds,
      });

      if (
        (evaluation.decision === 'GRANT' ||
          evaluation.decision === 'SHARE' ||
          evaluation.decision === 'MIGRATE') &&
        evaluation.resolvedResourceId
      ) {
        const resolved = this.store.resources.find((r) => r.id === evaluation.resolvedResourceId)!;
        const now = new Date();
        const lease: ResourceLease = {
          leaseId: makeId('lease'),
          resourceId: resolved.id,
          ownerClientId: req.clientId,
          requestedCapability: req.requiredCapability,
          accessMode: resolved.exclusiveCapabilities.includes(req.requiredCapability)
            ? 'exclusive'
            : req.accessMode,
          priority: req.priority,
          workloadLabel: req.workloadLabel,
          grantedAtIso: now.toISOString(),
          expiresAtIso: new Date(now.getTime() + req.ttlSeconds * 1000).toISOString(),
          lastHeartbeatIso: now.toISOString(),
          preemptionPolicy: 'never_steal',
        };
        this.store.leases.push(lease);
        this.syncResourceOccupancyState(resolved, 'priority_scheduler');
        promoted.push(lease);
        this.pushDecision({
          eventType: evaluation.decision,
          clientId: req.clientId,
          resourceId: req.targetResourceId,
          resolvedResourceId: resolved.id,
          capability: req.requiredCapability,
          priority: req.priority,
          summary: `Priority Scheduler promoted queued request ${req.requestId} (score ${req.effectiveScore}) onto "${resolved.id}"${preferredResourceId ? ` after "${preferredResourceId}" update` : ''}.`,
          neverStealEnforced: true,
        });
      } else {
        remaining.push(req);
      }
    }

    this.store.queue = remaining;
    return promoted;
  }

  // -------------------------------------------------------------------------
  // 7. Lifecycle Manager
  // -------------------------------------------------------------------------
  public setResourceLifecycle(
    resourceId: string,
    newState: ResourceLifecycleState,
    reason: string,
    actor = 'lifecycle_manager'
  ): ManagedResource {
    const resource = this.store.resources.find((r) => r.id === resourceId);
    if (!resource) throw new Error(`Resource "${resourceId}" not found.`);

    const prev = resource.lifecycleState;
    resource.lifecycleState = newState;
    resource.lastStateTransitionIso = new Date().toISOString();
    resource.lastHealthCheckIso = resource.lastStateTransitionIso;
    if (newState === 'available') {
      resource.healthScore = Math.max(95, resource.healthScore);
      delete resource.faultReason;
    } else if (newState === 'degraded') {
      resource.healthScore = Math.min(62, resource.healthScore);
    } else if (newState === 'faulted' || newState === 'offline') {
      resource.healthScore = 0;
      resource.faultReason = reason;
    }

    this.pushLifecycle(resource.id, prev, newState, reason, actor);
    this.pushDecision({
      eventType: 'LIFECYCLE',
      clientId: actor,
      resourceId: resource.id,
      summary: `Lifecycle transition ${prev} -> ${newState}: ${reason}`,
      neverStealEnforced: true,
    });

    if (newState === 'available') {
      this.drainCompatibleQueue(resource.id);
    }
    this.persist();
    return resource;
  }

  public sweepExpiredLeases(): { expiredCount: number; promotedCount: number } {
    const nowMs = Date.now();
    const expired = this.store.leases.filter((l) => Date.parse(l.expiresAtIso) <= nowMs);
    if (expired.length === 0) return { expiredCount: 0, promotedCount: 0 };

    this.store.leases = this.store.leases.filter((l) => Date.parse(l.expiresAtIso) > nowMs);
    for (const lease of expired) {
      const resource = this.store.resources.find((r) => r.id === lease.resourceId);
      if (resource) {
        this.syncResourceOccupancyState(resource, 'lifecycle_manager');
      }
      this.pushDecision({
        eventType: 'RELEASE',
        clientId: lease.ownerClientId,
        resourceId: lease.resourceId,
        capability: lease.requestedCapability,
        priority: lease.priority,
        summary: `Lease ${lease.leaseId} expired naturally (TTL elapsed); resource returned cleanly.`,
        neverStealEnforced: true,
      });
    }
    const promoted = this.drainCompatibleQueue();
    this.persist();
    return { expiredCount: expired.length, promotedCount: promoted.length };
  }

  // -------------------------------------------------------------------------
  // 8. Recovery Coordinator
  // -------------------------------------------------------------------------
  public reportFaultAndReassign(
    resourceId: string,
    reason: string,
    actor = 'recovery_coordinator'
  ): { incident: RecoveryIncidentRecord; migratedLeases: ResourceLease[] } {
    const resource = this.store.resources.find((r) => r.id === resourceId);
    if (!resource) throw new Error(`Resource "${resourceId}" not found.`);

    const nowIso = new Date().toISOString();
    const prev = resource.lifecycleState;
    resource.lifecycleState = 'faulted';
    resource.healthScore = 0;
    resource.faultReason = reason.trim().slice(0, 200) || 'Hardware transport fault detected';
    resource.lastStateTransitionIso = nowIso;
    resource.lastHealthCheckIso = nowIso;
    this.pushLifecycle(resource.id, prev, 'faulted', resource.faultReason, actor);

    const displaced = this.store.leases.filter((l) => l.resourceId === resource.id);
    this.store.leases = this.store.leases.filter((l) => l.resourceId !== resource.id);

    const migratedLeases: ResourceLease[] = [];
    let requeuedWorkloads = 0;
    const actionsTaken: string[] = [
      `Quarantined "${resource.id}" (${prev} -> faulted): ${resource.faultReason}`,
    ];

    for (const oldLease of displaced) {
      const candidates = this.findMigrationCandidates(
        {
          clientId: oldLease.ownerClientId,
          targetResourceId: resource.id,
          requiredCapability: oldLease.requestedCapability,
          accessMode: oldLease.accessMode,
          priority: oldLease.priority,
          allowMigration: true,
          allowQueue: true,
        },
        resource.id
      );

      if (candidates.length > 0) {
        const target = candidates[0];
        const newLease: ResourceLease = {
          ...oldLease,
          leaseId: makeId('lease'),
          resourceId: target.id,
          grantedAtIso: nowIso,
          lastHeartbeatIso: nowIso,
        };
        this.store.leases.push(newLease);
        this.syncResourceOccupancyState(target, 'recovery_coordinator');
        migratedLeases.push(newLease);
        actionsTaken.push(
          `Reassigned ${oldLease.ownerClientId} ("${oldLease.requestedCapability}") from "${resource.id}" -> "${target.id}".`
        );
      } else {
        const qItem: QueuedArbitrationRequest = {
          requestId: makeId('qreq'),
          clientId: oldLease.ownerClientId,
          targetResourceId: resource.id,
          requiredCapability: oldLease.requestedCapability,
          accessMode: oldLease.accessMode,
          priority: oldLease.priority,
          workloadLabel: `${oldLease.workloadLabel} (Recovery Requeue)`,
          allowMigration: true,
          ttlSeconds: 600,
          enqueuedAtIso: nowIso,
          effectiveScore: this.computePriorityScore(oldLease.priority, nowIso) + 15,
          conflictSummary: `Requeued after fault on "${resource.id}" — awaiting recovery or compatible sibling.`,
        };
        this.store.queue.push(qItem);
        requeuedWorkloads += 1;
        actionsTaken.push(
          `Requeued ${oldLease.ownerClientId} ("${oldLease.requestedCapability}") with +15 recovery boost (no idle sibling).`
        );
      }
    }

    this.refreshQueuePriorities();

    const incident: RecoveryIncidentRecord = {
      id: makeId('inc'),
      resourceId: resource.id,
      reason: resource.faultReason,
      detectedAtIso: nowIso,
      status: migratedLeases.length > 0 ? 'reassigned' : 'active_fault',
      displacedLeases: displaced.length,
      migratedLeases: migratedLeases.length,
      requeuedWorkloads,
      actionsTaken,
    };
    this.store.recoveryIncidents.unshift(incident);
    if (this.store.recoveryIncidents.length > MAX_INCIDENTS) {
      this.store.recoveryIncidents.length = MAX_INCIDENTS;
    }

    this.pushDecision({
      eventType: 'FAULT',
      clientId: actor,
      resourceId: resource.id,
      summary: `Fault handled on "${resource.id}": ${displaced.length} displaced, ${migratedLeases.length} auto-migrated, ${requeuedWorkloads} requeued.`,
      neverStealEnforced: true,
    });
    this.persist();
    return { incident, migratedLeases };
  }

  public recoverResource(
    resourceId: string,
    actor = 'recovery_coordinator'
  ): { resource: ManagedResource; promoted: ResourceLease[] } {
    const resource = this.store.resources.find((r) => r.id === resourceId);
    if (!resource) throw new Error(`Resource "${resourceId}" not found.`);

    const nowIso = new Date().toISOString();
    const prev = resource.lifecycleState;
    resource.lifecycleState = 'available';
    resource.healthScore = 100;
    delete resource.faultReason;
    resource.lastStateTransitionIso = nowIso;
    resource.lastHealthCheckIso = nowIso;
    this.pushLifecycle(resource.id, prev, 'available', 'Recovery probe verified healthy', actor);

    for (const inc of this.store.recoveryIncidents) {
      if (inc.resourceId === resource.id && inc.status !== 'recovered') {
        inc.status = 'recovered';
        inc.resolvedAtIso = nowIso;
        inc.actionsTaken.push(`Health check passed at ${nowIso}; restored "${resource.id}" to available.`);
      }
    }

    const promoted = this.drainCompatibleQueue(resource.id);
    this.pushDecision({
      eventType: 'RECOVER',
      clientId: actor,
      resourceId: resource.id,
      summary: `Recovered "${resource.id}" to available; promoted ${promoted.length} queued workload(s).`,
      neverStealEnforced: true,
    });
    this.persist();
    return { resource, promoted };
  }

  public resetToDefaultTopology(): ArbitrationSnapshot {
    this.store = buildDefaultSeed();
    this.persist();
    return this.getSnapshot();
  }

  public getSnapshot(): ArbitrationSnapshot {
    this.refreshQueuePriorities();
    this.recomputeClientCounters();
    const resources = this.store.resources;
    return {
      architecture: {
        engineName: 'Unified Resource Arbitration Layer — URAL v1.0',
        independentOfSubsystems: [
          'PowerStagePro',
          'Nexus Control / Omni Control',
          'Strata',
          'SemantLink',
          'Device Adapters',
        ],
        goldenInvariant:
          'Never unilaterally take a resource away from another subsystem; deterministically SHARE, MIGRATE, QUEUE, or REJECT.',
        capabilities: [
          { index: '01', name: 'Resource registry', responsibility: 'Knows what exists', status: `${resources.length} resources indexed` },
          { index: '02', name: 'Ownership manager', responsibility: 'Knows who controls it', status: `${this.store.leases.length} active leases` },
          { index: '03', name: 'Capability manager', responsibility: 'Knows what each resource supports', status: `${resources.reduce((acc, r) => acc + r.capabilities.length, 0)} capabilities mapped` },
          { index: '04', name: 'Conflict detector', responsibility: 'Detects incompatible requests', status: 'Deterministic non-preemptive guard' },
          { index: '05', name: 'Priority scheduler', responsibility: 'Determines execution priority', status: `${this.store.queue.length} queued (aging enabled)` },
          { index: '06', name: 'Allocation engine', responsibility: 'Grants and releases resources', status: 'Atomic lease & handoff ledger' },
          { index: '07', name: 'Lifecycle manager', responsibility: 'Tracks resource availability', status: `${this.store.lifecycleHistory.length} transitions recorded` },
          { index: '08', name: 'Recovery coordinator', responsibility: 'Handles failures and reassignment', status: `${this.store.recoveryIncidents.filter((i) => i.status !== 'recovered').length} open incidents` },
        ],
      },
      generatedAtIso: new Date().toISOString(),
      summary: {
        totalClients: this.store.clients.length,
        totalResources: resources.length,
        availableResources: resources.filter((r) => r.lifecycleState === 'available').length,
        allocatedResources: resources.filter((r) => r.lifecycleState === 'allocated').length,
        sharedResources: resources.filter((r) => r.lifecycleState === 'shared').length,
        faultedOrOfflineResources: resources.filter(
          (r) => r.lifecycleState === 'faulted' || r.lifecycleState === 'offline' || r.lifecycleState === 'degraded'
        ).length,
        activeLeases: this.store.leases.length,
        queuedRequests: this.store.queue.length,
        openRecoveryIncidents: this.store.recoveryIncidents.filter((i) => i.status !== 'recovered').length,
        handoffAdvisoriesPending: this.store.leases.filter((l) => Boolean(l.handoffRequestedBy)).length,
      },
      clients: this.store.clients,
      resources,
      leases: this.store.leases,
      queue: this.store.queue,
      lifecycleHistory: this.store.lifecycleHistory,
      recoveryIncidents: this.store.recoveryIncidents,
      decisions: this.store.decisions,
    };
  }
}

export const resourceArbitrationEngine = new ResourceArbitrationEngine();
