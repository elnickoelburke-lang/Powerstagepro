/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Independent Client SDK for the Unified Resource Arbitration Layer (URAL)
 * and Central Application Brain.
 *
 * Architectural contract:
 *   PowerStagePro, Nexus Control, Strata, and SemantLink each instantiate this
 *   lightweight client against `/api/v1/arbitration`. None of them own the engine.
 */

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

export type BrainOperatingMode = 'autonomous' | 'supervised' | 'observe';

export type BrainIntentPresetId =
  | 'qc_and_sign_pipeline'
  | 'strata_semantlink_sync'
  | 'nexus_fleet_surge'
  | 'failover_resilience_drill'
  | 'rebalance_and_recover';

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
  healthScore: number;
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

export interface BrainRecommendation {
  id: string;
  createdAtIso: string;
  severity: 'info' | 'warn' | 'critical';
  category: 'migration' | 'handoff_advisory' | 'recovery' | 'lease_hygiene' | 'capacity';
  title: string;
  rationale: string;
  actionType: 'drain_queue' | 'recover_resource' | 'approve_handoff' | 'allocate_request';
  actionPayload: Record<string, string>;
  status: 'pending' | 'approved' | 'dismissed' | 'auto_executed';
  resolvedAtIso?: string;
}

export interface BrainTraceEntry {
  id: string;
  timestampIso: string;
  phase: 'tick' | 'intent' | 'policy' | 'recovery' | 'handoff';
  mode: BrainOperatingMode;
  summary: string;
  details: string[];
  outcome: 'ok' | 'degraded' | 'blocked';
}

export interface IntentExecutionStepResult {
  stepIndex: number;
  clientId: string;
  targetResourceId: string;
  requiredCapability: string;
  accessMode: AccessMode;
  priority: PriorityTier;
  decision: ArbitrationOutcome;
  resolvedResourceId?: string;
  leaseId?: string;
  queuedRequestId?: string;
  reason: string;
}

export interface BrainIntentExecutionReport {
  intentId: string;
  title: string;
  executedAtIso: string;
  mode: BrainOperatingMode;
  steps: IntentExecutionStepResult[];
  summary: string;
}

export interface CentralBrainSnapshot {
  brainName: string;
  separationPrinciple?: string;
  mode: BrainOperatingMode;
  posture: 'NOMINAL' | 'CONTENTION' | 'RECOVERY_ACTIVE';
  healthScore: number;
  tickCount: number;
  lastTickIso: string | null;
  autoTickIntervalMs: number;
  reportedDecisionCount?: number;
  reportedDecisions?: ArbitrationDecisionRecord[];
  activePolicies: Array<{
    id: string;
    name: string;
    rule: string;
    enforced: boolean;
  }>;
  intentPresets: Array<{
    id: BrainIntentPresetId;
    title: string;
    summary: string;
    involvedClients: string[];
  }>;
  pendingRecommendations: BrainRecommendation[];
  recentRecommendations: BrainRecommendation[];
  recentIntentReports: BrainIntentExecutionReport[];
  reasoningTrace: BrainTraceEntry[];
}

export interface UralContractClause {
  index: string;
  id: string;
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

export interface CombinedArbitrationState {
  ok: boolean;
  arbitration: ArbitrationSnapshot;
  brain: CentralBrainSnapshot;
  contract?: UralContractV1Document;
}

export interface AllocationRequestPayload {
  clientId?: string;
  targetResourceId: string;
  requiredCapability: string;
  accessMode: AccessMode;
  priority: PriorityTier;
  workloadLabel?: string;
  allowMigration?: boolean;
  allowQueue?: boolean;
  ttlSeconds?: number;
}

export interface AllocationResponse {
  ok: boolean;
  evaluation: ConflictEvaluationResult;
  lease?: ResourceLease;
  queuedRequest?: QueuedArbitrationRequest;
  arbitration: ArbitrationSnapshot;
  brain: CentralBrainSnapshot;
  error?: string;
}

export class ResourceArbitrationClient {
  private readonly baseUrl: string;
  private clientId: string;

  constructor(options?: { clientId?: string; baseUrl?: string }) {
    this.clientId = options?.clientId || 'powerstage_pro';
    this.baseUrl = (options?.baseUrl || '/api/v1/arbitration').replace(/\/+$/, '');
  }

  public setClientId(clientId: string): void {
    this.clientId = clientId;
  }

  public getClientId(): string {
    return this.clientId;
  }

  private async requestJson<T>(
    path: string,
    init?: RequestInit & { allowConflictStatus?: boolean }
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-PowerStage-Client': 'web-ui',
      ...((init?.headers as Record<string, string>) || {}),
    };

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok && !(init?.allowConflictStatus && res.status === 409)) {
      throw new Error(
        (data && typeof data.error === 'string' && data.error) ||
          `Arbitration API request failed (${res.status})`
      );
    }
    return data as T;
  }

  public getState(): Promise<CombinedArbitrationState> {
    return this.requestJson<CombinedArbitrationState>('/state', { method: 'GET' });
  }

  public getContract(): Promise<{ ok: boolean; contract: UralContractV1Document }> {
    return this.requestJson('/contract', { method: 'GET' });
  }

  public registerClient(input: {
    id: string;
    name: string;
    role: string;
    defaultPriority: PriorityTier;
  }): Promise<{ ok: boolean; client: SubsystemClientRecord; arbitration: ArbitrationSnapshot }> {
    return this.requestJson('/clients/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  public registerResource(input: {
    id?: string;
    name: string;
    kind: ResourceKind;
    zone: string;
    capabilities: string[];
    exclusiveCapabilities?: string[];
    maxConcurrentShared?: number;
    supportsMigration?: boolean;
  }): Promise<{ ok: boolean; resource: ManagedResource; arbitration: ArbitrationSnapshot }> {
    return this.requestJson('/resources', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  public updateLifecycle(
    resourceId: string,
    state: ResourceLifecycleState,
    reason: string,
    actor?: string
  ): Promise<{
    ok: boolean;
    resource: ManagedResource;
    arbitration: ArbitrationSnapshot;
    brain: CentralBrainSnapshot;
  }> {
    return this.requestJson(`/resources/${encodeURIComponent(resourceId)}/lifecycle`, {
      method: 'PATCH',
      body: JSON.stringify({ state, reason, actor: actor || this.clientId }),
    });
  }

  public evaluate(
    payload: AllocationRequestPayload
  ): Promise<{ ok: boolean; evaluation: ConflictEvaluationResult }> {
    return this.requestJson('/evaluate', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        clientId: payload.clientId || this.clientId,
      }),
    });
  }

  public allocate(payload: AllocationRequestPayload): Promise<AllocationResponse> {
    return this.requestJson<AllocationResponse>('/allocate', {
      method: 'POST',
      allowConflictStatus: true,
      body: JSON.stringify({
        ...payload,
        clientId: payload.clientId || this.clientId,
      }),
    });
  }

  public releaseLease(
    leaseId: string,
    ownerClientId?: string
  ): Promise<{
    ok: boolean;
    releasedLease: ResourceLease;
    promotedLeases: ResourceLease[];
    arbitration: ArbitrationSnapshot;
    brain: CentralBrainSnapshot;
  }> {
    return this.requestJson(`/leases/${encodeURIComponent(leaseId)}/release`, {
      method: 'POST',
      body: JSON.stringify({ clientId: ownerClientId || this.clientId }),
    });
  }

  public approveHandoff(
    leaseId: string,
    ownerClientId?: string
  ): Promise<{
    ok: boolean;
    handedOffFrom: ResourceLease;
    grantedTo?: ResourceLease;
    arbitration: ArbitrationSnapshot;
    brain: CentralBrainSnapshot;
  }> {
    return this.requestJson(`/leases/${encodeURIComponent(leaseId)}/handoff`, {
      method: 'POST',
      body: JSON.stringify({ clientId: ownerClientId || this.clientId }),
    });
  }

  public heartbeatLease(
    leaseId: string,
    ownerClientId?: string,
    extendSeconds = 300
  ): Promise<{ ok: boolean; lease: ResourceLease; arbitration: ArbitrationSnapshot }> {
    return this.requestJson(`/leases/${encodeURIComponent(leaseId)}/heartbeat`, {
      method: 'POST',
      body: JSON.stringify({ clientId: ownerClientId || this.clientId, extendSeconds }),
    });
  }

  public cancelQueuedRequest(
    requestId: string
  ): Promise<{
    ok: boolean;
    removed: QueuedArbitrationRequest;
    arbitration: ArbitrationSnapshot;
    brain: CentralBrainSnapshot;
  }> {
    return this.requestJson(`/queue/${encodeURIComponent(requestId)}`, {
      method: 'DELETE',
    });
  }

  public reportFault(
    resourceId: string,
    reason: string,
    actor?: string
  ): Promise<{
    ok: boolean;
    incident: RecoveryIncidentRecord;
    arbitration: ArbitrationSnapshot;
    brain: CentralBrainSnapshot;
  }> {
    return this.requestJson('/recovery/fault', {
      method: 'POST',
      body: JSON.stringify({ resourceId, reason, actor: actor || this.clientId }),
    });
  }

  public recoverResource(
    resourceId: string,
    actor?: string
  ): Promise<{
    ok: boolean;
    resource: ManagedResource;
    promotedLeases: ResourceLease[];
    arbitration: ArbitrationSnapshot;
    brain: CentralBrainSnapshot;
  }> {
    return this.requestJson('/recovery/restore', {
      method: 'POST',
      body: JSON.stringify({ resourceId, actor: actor || this.clientId }),
    });
  }

  public resetTopology(): Promise<CombinedArbitrationState> {
    return this.requestJson('/reset', { method: 'POST', body: '{}' });
  }

  // Central Application Brain endpoints
  public setBrainMode(
    mode: BrainOperatingMode
  ): Promise<{ ok: boolean; brain: CentralBrainSnapshot }> {
    return this.requestJson('/brain/mode', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
  }

  public runBrainTick(): Promise<{
    ok: boolean;
    tickNumber: number;
    actions: string[];
    arbitration: ArbitrationSnapshot;
    brain: CentralBrainSnapshot;
  }> {
    return this.requestJson('/brain/tick', { method: 'POST', body: '{}' });
  }

  public executeBrainIntent(
    presetId: BrainIntentPresetId
  ): Promise<{
    ok: boolean;
    report: BrainIntentExecutionReport;
    arbitration: ArbitrationSnapshot;
    brain: CentralBrainSnapshot;
  }> {
    return this.requestJson('/brain/intent', {
      method: 'POST',
      body: JSON.stringify({ presetId }),
    });
  }

  public resolveBrainRecommendation(
    recommendationId: string,
    decision: 'approve' | 'dismiss'
  ): Promise<{
    ok: boolean;
    recommendation: BrainRecommendation;
    note: string;
    arbitration: ArbitrationSnapshot;
    brain: CentralBrainSnapshot;
  }> {
    return this.requestJson(
      `/brain/recommendations/${encodeURIComponent(recommendationId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ decision }),
      }
    );
  }
}

export const defaultArbitrationClient = new ResourceArbitrationClient({
  clientId: 'powerstage_pro',
  baseUrl: '/api/v1/arbitration',
});
