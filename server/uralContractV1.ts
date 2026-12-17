/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified Resource Arbitration Layer — URAL v1.0 Shared Subsystem Contract
 * ------------------------------------------------------------------------
 * Formal machine-readable specification defining the boundary between:
 *   - NEXUS CONTROL / OMNI CONTROL (Primary product · UI · Device management)
 *   - CAB — Central Application Brain (Independent software subsystem · decides what should happen)
 *   - URAL — Unified Resource Arbitration Layer (Shared infrastructure · determines whether resources can safely be allocated and how)
 *   - Client Subsystems: PowerStagePro, Strata, SemantLink, Device Adapters
 */

import type {
  AccessMode,
  PriorityTier,
  SubsystemClientRecord,
} from './resourceArbitrationEngine';

export interface UralContractClause {
  index: string;
  id:
    | 'subsystem_registration'
    | 'resource_requirements'
    | 'request_and_release'
    | 'conflict_resolution'
    | 'priorities_and_permissions'
    | 'failure_handling'
    | 'cab_decision_reporting';
  title: string;
  summary: string;
  endpoints: string[];
  rules: string[];
}

export interface UralArchitectureLayer {
  tier: number;
  id: string;
  name: string;
  classification: string;
  responsibility: string;
  children?: Array<{
    id: string;
    name: string;
    role: string;
  }>;
}

export interface UralContractV1Document {
  specName: string;
  version: string;
  status: 'active';
  separationPrinciple: {
    cabRole: string;
    uralRole: string;
    summary: string;
  };
  goldenInvariant: string;
  architectureStack: UralArchitectureLayer[];
  clauses: UralContractClause[];
  priorityWeights: Record<PriorityTier, number>;
  accessModes: AccessMode[];
  clientPermissionMatrix: Array<{
    clientId: string;
    name: string;
    defaultPriority: PriorityTier;
    allowedPriorities: PriorityTier[];
    allowedAccessModes: AccessMode[];
    canRegisterResources: boolean;
    canReportFaults: boolean;
  }>;
}

export const URAL_ARCHITECTURE_STACK: UralArchitectureLayer[] = [
  {
    tier: 1,
    id: 'nexus_omni_control',
    name: 'NEXUS CONTROL / OMNI CONTROL',
    classification: 'Primary product · User interface · Device management',
    responsibility:
      'Operator-facing workspace, fleet oversight, and device lifecycle control that expresses high-level operator goals to CAB without directly grabbing hardware.',
  },
  {
    tier: 2,
    id: 'cab',
    name: 'CAB — Central Application Brain',
    classification: 'Independent software subsystem',
    responsibility:
      'System intelligence, orchestration, and decision-making. Decides WHAT should happen across subsystems and consumes all reported URAL decisions.',
  },
  {
    tier: 3,
    id: 'ural_v1',
    name: 'URAL — Unified Resource Arbitration Layer (v1.0)',
    classification: 'Shared infrastructure',
    responsibility:
      'Resource allocation, ownership, scheduling, and conflict resolution. Determines WHETHER the required resources can safely be allocated and HOW.',
  },
  {
    tier: 4,
    id: 'peer_subsystems',
    name: 'Registered Client Subsystems',
    classification: 'Equal clients of URAL (none own the arbitration engine)',
    responsibility:
      'Consume URAL over the shared v1.0 subsystem contract before touching any hardware, transport, compute, or semantic resource.',
    children: [
      {
        id: 'powerstage_pro',
        name: 'PowerStagePro',
        role: 'Device staging and tools',
      },
      {
        id: 'strata',
        name: 'Strata',
        role: 'Transport engine',
      },
      {
        id: 'semantlink',
        name: 'SemantLink',
        role: 'Semantic media engine',
      },
      {
        id: 'device_adapters',
        name: 'Device adapters',
        role: 'Hardware interfaces',
      },
    ],
  },
];

export const URAL_V1_CLAUSES: UralContractClause[] = [
  {
    index: '01',
    id: 'subsystem_registration',
    title: 'How subsystems register themselves',
    summary:
      'Every subsystem (PowerStagePro, Nexus Control, Strata, SemantLink, Device Adapters, or future services) registers as an equal client with explicit identity, role, default priority, and permission ceiling.',
    endpoints: ['POST /api/v1/arbitration/clients/register', 'GET /api/v1/arbitration/state'],
    rules: [
      'No subsystem owns or embeds URAL; every subsystem authenticates as a named client.',
      'Re-registering an existing clientId updates heartbeat/metadata without revoking active leases.',
      'Client IDs are normalized to lowercase alphanumeric identifiers (max 48 chars).',
    ],
  },
  {
    index: '02',
    id: 'resource_requirements',
    title: 'How subsystems declare resource requirements',
    summary:
      'Subsystems declare exact resource targets, required capabilities, access modes (exclusive, shared_cooperative, shared_read), lease TTL, and whether migration or priority queuing is acceptable.',
    endpoints: ['POST /api/v1/arbitration/resources', 'POST /api/v1/arbitration/evaluate'],
    rules: [
      'Capability Manager validates that the target resource actually supports the requested capability before allocation.',
      'Exclusive-only capabilities automatically require exclusive access regardless of caller hints.',
      'Incompatible capability pairs on the same resource are rejected or queued deterministically.',
    ],
  },
  {
    index: '03',
    id: 'request_and_release',
    title: 'How subsystems request and release resources',
    summary:
      'All allocations flow through dry-run evaluation or atomic lease grants with bounded TTL, explicit heartbeat renewal, owner-verified voluntary release, and cooperative handoff.',
    endpoints: [
      'POST /api/v1/arbitration/allocate',
      'POST /api/v1/arbitration/leases/:leaseId/heartbeat',
      'POST /api/v1/arbitration/leases/:leaseId/release',
      'POST /api/v1/arbitration/leases/:leaseId/handoff',
    ],
    rules: [
      'Only the current lease owner may release, extend, or approve a cooperative handoff for its lease.',
      'Voluntary release or TTL expiration immediately drains compatible queued requests in priority order.',
      'Heartbeats extend TTL without interrupting ownership continuity.',
    ],
  },
  {
    index: '04',
    id: 'conflict_resolution',
    title: 'How resource conflicts are resolved',
    summary:
      'URAL never unilaterally takes a resource away from another subsystem. Every contested request deterministically resolves to GRANT, SHARE, MIGRATE, QUEUE (with optional cooperative handoff advisory), or REJECT.',
    endpoints: ['POST /api/v1/arbitration/evaluate', 'POST /api/v1/arbitration/allocate'],
    rules: [
      'SHARE: Granted concurrently when access modes and capabilities are mutually compatible and under maxConcurrentShared.',
      'MIGRATE: Redirected to a healthy sibling resource offering the same capability when migration is permitted.',
      'QUEUE: Placed into the Priority Scheduler; higher-priority waiters attach a non-binding cooperative handoff advisory to current owners.',
      'REJECT: Returned when the resource lacks the capability, caller lacks permission, or migration/queuing is disabled.',
    ],
  },
  {
    index: '05',
    id: 'priorities_and_permissions',
    title: 'How priorities and permissions work',
    summary:
      'Execution order uses weighted priority tiers (critical=100, high=75, normal=50, background=25) with starvation-prevention wait aging (+1 per 15s, max +30) bounded by each client’s permission scope.',
    endpoints: ['GET /api/v1/arbitration/contract', 'DELETE /api/v1/arbitration/queue/:requestId'],
    rules: [
      'Each registered client defines allowedPriorities and allowedAccessModes enforced on every evaluation.',
      'Starvation-prevention aging guarantees background and normal jobs advance cleanly over time.',
      'Cross-client lease revocation attempts fail with HTTP 403 Ownership Violation.',
    ],
  },
  {
    index: '06',
    id: 'failure_handling',
    title: 'How the system handles failures',
    summary:
      'When a resource degrades or faults, the Recovery Coordinator quarantines the unhealthy node, migrates displaced workloads to healthy equivalent siblings, requeues pinned work, and restores capacity after health verification.',
    endpoints: [
      'PATCH /api/v1/arbitration/resources/:id/lifecycle',
      'POST /api/v1/arbitration/recovery/fault',
      'POST /api/v1/arbitration/recovery/restore',
    ],
    rules: [
      'Faulted resources immediately transition to faulted (health=0) and reject new direct allocations.',
      'Displaced active leases are automatically migrated to healthy sibling resources when possible.',
      'Restoring a resource transitions it back to available and immediately promotes compatible queued requests.',
    ],
  },
  {
    index: '07',
    id: 'cab_decision_reporting',
    title: 'How all decisions are reported to the Central Application Brain',
    summary:
      'Every URAL decision (GRANT, SHARE, MIGRATE, QUEUE, REJECT, RELEASE, HANDOFF, FAULT, RECOVER, LIFECYCLE) is emitted in real time over the internal decision-reporting bus directly into CAB.',
    endpoints: ['GET /api/v1/arbitration/brain/state', 'POST /api/v1/arbitration/brain/tick'],
    rules: [
      'CAB subscribes to URAL decision events rather than bypassing URAL to mutate resources directly.',
      'CAB maintains an immutable decision-intake log and uses contention/fault signals to propose migrations, handoffs, or recovery probes.',
      'Separation of concerns: CAB decides what should happen; URAL determines whether resources can safely be allocated and how.',
    ],
  },
];

export function buildUralContractV1Document(
  clients: SubsystemClientRecord[]
): UralContractV1Document {
  return {
    specName: 'Unified Resource Arbitration Layer — URAL v1.0',
    version: '1.0.0',
    status: 'active',
    separationPrinciple: {
      cabRole: 'Decides what should happen (system intelligence, orchestration, and goal decomposition).',
      uralRole:
        'Determines whether the required resources can safely be allocated and how (ownership, conflicts, scheduling, and recovery).',
      summary:
        'CAB decides what should happen; URAL determines whether the required resources can safely be allocated and how.',
    },
    goldenInvariant:
      'Never unilaterally take a resource away from another subsystem; deterministically SHARE, MIGRATE, QUEUE (with cooperative handoff advisory), or REJECT.',
    architectureStack: URAL_ARCHITECTURE_STACK,
    clauses: URAL_V1_CLAUSES,
    priorityWeights: {
      critical: 100,
      high: 75,
      normal: 50,
      background: 25,
    },
    accessModes: ['exclusive', 'shared_cooperative', 'shared_read'],
    clientPermissionMatrix: clients.map((c) => ({
      clientId: c.id,
      name: c.name,
      defaultPriority: c.defaultPriority,
      allowedPriorities: c.permissions?.allowedPriorities || [
        'critical',
        'high',
        'normal',
        'background',
      ],
      allowedAccessModes: c.permissions?.allowedAccessModes || [
        'exclusive',
        'shared_cooperative',
        'shared_read',
      ],
      canRegisterResources: c.permissions?.canRegisterResources ?? true,
      canReportFaults: c.permissions?.canReportFaults ?? true,
    })),
  };
}
