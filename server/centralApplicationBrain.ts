/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Central Application Brain — Executive Orchestrator for the Unified Resource Arbitration Layer
 * ---------------------------------------------------------------------------------------------
 * Runs above the independent Resource Arbitration Engine to coordinate multi-subsystem goals
 * across PowerStagePro, Nexus Control, Strata, and SemantLink.
 *
 * Invariants:
 *   - Treats all four subsystems as equal clients of the neutral arbitration plane.
 *   - Never overrides the Golden Invariant (never forcibly steals an active resource lease).
 *   - Uses deterministic policy loops (autonomous / supervised / observe) to:
 *       1. Sweep expired leases & advance Priority Scheduler aging
 *       2. Detect contention & execute/propose safe migrations for queued work
 *       3. Issue Cooperative Handoff advisories when critical workloads wait on lower-priority owners
 *       4. Trigger Recovery Coordinator diagnostics & health restores on faulted resources
 *       5. Decompose high-level operational intents into multi-subsystem arbitration plans
 */

import { randomBytes } from 'node:crypto';
import {
  type AccessMode,
  type AllocationRequestInput,
  type ArbitrationDecisionRecord,
  type ArbitrationOutcome,
  type PriorityTier,
  type ResourceArbitrationEngine,
  resourceArbitrationEngine,
} from './resourceArbitrationEngine';

export type BrainOperatingMode = 'autonomous' | 'supervised' | 'observe';

export type BrainIntentPresetId =
  | 'qc_and_sign_pipeline'
  | 'strata_semantlink_sync'
  | 'nexus_fleet_surge'
  | 'failover_resilience_drill'
  | 'rebalance_and_recover';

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
  separationPrinciple: string;
  mode: BrainOperatingMode;
  posture: 'NOMINAL' | 'CONTENTION' | 'RECOVERY_ACTIVE';
  healthScore: number;
  tickCount: number;
  lastTickIso: string | null;
  autoTickIntervalMs: number;
  reportedDecisionCount: number;
  reportedDecisions: ArbitrationDecisionRecord[];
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

function makeBrainId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
}

const INTENT_PRESET_CATALOG: CentralBrainSnapshot['intentPresets'] = [
  {
    id: 'qc_and_sign_pipeline',
    title: 'Multi-Subsystem QC + Cryptographic Cert Pipeline',
    summary:
      'Allocates Bench USB port for PowerStagePro QC, taps live telemetry for Strata, and claims an ECDSA signer slot for verifiable certification.',
    involvedClients: ['PowerStagePro', 'Strata', 'Nexus Control'],
  },
  {
    id: 'strata_semantlink_sync',
    title: 'Strata Telemetry + SemantLink Knowledge Indexing',
    summary:
      'Coordinates shared telemetry reads on the LAN relay and allocates compute + semantic channels for cross-subsystem indexing without preempting active bench flashes.',
    involvedClients: ['Strata', 'SemantLink'],
  },
  {
    id: 'nexus_fleet_surge',
    title: 'Nexus Control High-Priority Fleet Surge',
    summary:
      'Submits competing exclusive USB and flash requests from Nexus Control to demonstrate non-preemptive Migration, Queuing, and Cooperative Handoff advisories.',
    involvedClients: ['Nexus Control', 'PowerStagePro'],
  },
  {
    id: 'failover_resilience_drill',
    title: 'Controlled Fault & Recovery Failover Drill',
    summary:
      'Simulates a transport fault on usb-adb-port-01 so the Recovery Coordinator automatically quarantines the port and reassigns active workloads to healthy siblings.',
    involvedClients: ['PowerStagePro', 'Nexus Control', 'Recovery Coordinator'],
  },
  {
    id: 'rebalance_and_recover',
    title: 'Autonomous Recovery & Queue Rebalance Sweep',
    summary:
      'Probes all faulted/degraded resources, restores healthy nodes to available, sweeps expired leases, and promotes waiting workloads in strict priority order.',
    involvedClients: ['All Registered Clients'],
  },
];

export class CentralApplicationBrain {
  private engine: ResourceArbitrationEngine;
  private mode: BrainOperatingMode = 'supervised';
  private tickCount = 0;
  private lastTickIso: string | null = null;
  private readonly autoTickIntervalMs = 15_000;
  private recommendations: BrainRecommendation[] = [];
  private intentReports: BrainIntentExecutionReport[] = [];
  private trace: BrainTraceEntry[] = [];
  private reportedDecisions: ArbitrationDecisionRecord[] = [];
  private reportedDecisionCount = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(engine: ResourceArbitrationEngine) {
    this.engine = engine;
    this.reportedDecisions = engine.getSnapshot().decisions.slice(0, 40);
    this.reportedDecisionCount = this.reportedDecisions.length;

    // URAL v1.0 Clause 07: All URAL arbitration decisions are reported directly to CAB
    this.engine.subscribeDecisions((decision) => {
      this.reportedDecisionCount += 1;
      this.reportedDecisions.unshift(decision);
      if (this.reportedDecisions.length > 60) {
        this.reportedDecisions.length = 60;
      }
      if (decision.eventType === 'QUEUE' || decision.eventType === 'REJECT' || decision.eventType === 'FAULT') {
        this.pushTrace({
          phase: decision.eventType === 'FAULT' ? 'recovery' : 'policy',
          summary: `URAL v1.0 reported ${decision.eventType} for ${decision.clientId} on ${decision.resourceId}`,
          details: [decision.summary],
          outcome: decision.eventType === 'FAULT' ? 'degraded' : decision.eventType === 'REJECT' ? 'blocked' : 'ok',
        });
      }
    });

    this.pushTrace({
      phase: 'policy',
      summary: 'CAB (Central Application Brain) initialized above URAL v1.0 with live decision reporting.',
      details: [
        'Separation principle: CAB decides what should happen; URAL determines whether required resources can safely be allocated and how.',
        'Subscribed to URAL v1.0 decision bus across PowerStagePro, Nexus Control / Omni Control, Strata, SemantLink, and Device Adapters.',
      ],
      outcome: 'ok',
    });

    this.timer = setInterval(() => {
      try {
        this.runTick('scheduled_heartbeat');
      } catch {
        // Keep supervisor loop resilient
      }
    }, this.autoTickIntervalMs);
    this.timer.unref?.();
  }

  private pushTrace(entry: Omit<BrainTraceEntry, 'id' | 'timestampIso' | 'mode'>): void {
    this.trace.unshift({
      id: makeBrainId('trace'),
      timestampIso: new Date().toISOString(),
      mode: this.mode,
      ...entry,
    });
    if (this.trace.length > 80) {
      this.trace.length = 80;
    }
  }

  private upsertPendingRecommendation(
    rec: Omit<BrainRecommendation, 'id' | 'createdAtIso' | 'status'>
  ): BrainRecommendation {
    const duplicate = this.recommendations.find(
      (r) =>
        r.status === 'pending' &&
        r.actionType === rec.actionType &&
        JSON.stringify(r.actionPayload) === JSON.stringify(rec.actionPayload)
    );
    if (duplicate) return duplicate;

    const created: BrainRecommendation = {
      id: makeBrainId('rec'),
      createdAtIso: new Date().toISOString(),
      status: 'pending',
      ...rec,
    };
    this.recommendations.unshift(created);
    if (this.recommendations.length > 60) {
      this.recommendations.length = 60;
    }
    return created;
  }

  public setMode(newMode: BrainOperatingMode): CentralBrainSnapshot {
    const prev = this.mode;
    this.mode = newMode;
    this.pushTrace({
      phase: 'policy',
      summary: `Brain operating mode switched from ${prev} -> ${newMode}.`,
      details: [
        newMode === 'autonomous'
          ? 'Autonomous mode enabled: Brain auto-drains compatible migrations and restores verified faulted resources without ever stealing active leases.'
          : newMode === 'supervised'
            ? 'Supervised mode enabled: Brain detects opportunities and queues 1-click recommendations for operator approval.'
            : 'Observe mode enabled: Read-only supervision and contention telemetry.',
      ],
      outcome: 'ok',
    });
    return this.getSnapshot();
  }

  public runTick(trigger = 'manual'): {
    tickNumber: number;
    actions: string[];
    snapshot: CentralBrainSnapshot;
  } {
    this.tickCount += 1;
    this.lastTickIso = new Date().toISOString();
    const actions: string[] = [];

    // 1. Always sweep naturally expired leases (TTL elapsed — safe & non-preemptive)
    const sweep = this.engine.sweepExpiredLeases();
    if (sweep.expiredCount > 0) {
      actions.push(
        `Swept ${sweep.expiredCount} expired lease(s) and promoted ${sweep.promotedCount} waiting request(s).`
      );
    }

    // 2. Refresh priority scheduler aging scores
    this.engine.refreshQueuePriorities();
    const snap = this.engine.getSnapshot();

    // 3. Check if queued requests can now be safely migrated/granted onto idle compatible siblings
    if (snap.queue.length > 0) {
      const migratable = snap.queue.filter((q) => {
        const evalRes = this.engine.evaluateRequest({
          clientId: q.clientId,
          targetResourceId: q.targetResourceId,
          requiredCapability: q.requiredCapability,
          accessMode: q.accessMode,
          priority: q.priority,
          allowMigration: q.allowMigration,
          allowQueue: false,
          ttlSeconds: q.ttlSeconds,
        });
        return evalRes.decision === 'GRANT' || evalRes.decision === 'SHARE' || evalRes.decision === 'MIGRATE';
      });

      if (migratable.length > 0) {
        if (this.mode === 'autonomous') {
          const promoted = this.engine.drainCompatibleQueue();
          if (promoted.length > 0) {
            actions.push(`Autonomously promoted/migrated ${promoted.length} queued request(s) to compatible resources.`);
          }
        } else if (this.mode === 'supervised') {
          this.upsertPendingRecommendation({
            severity: 'warn',
            category: 'migration',
            title: `Promote ${migratable.length} queued request(s) onto free capacity`,
            rationale: `Compatible idle or shareable capacity is available for ${migratable.map((m) => m.clientId).join(', ')} without preempting active owners.`,
            actionType: 'drain_queue',
            actionPayload: { count: String(migratable.length) },
          });
          actions.push(`Queued supervised recommendation to promote ${migratable.length} waiting request(s).`);
        }
      }
    }

    // 4. Check for faulted resources that can be probed & recovered
    const faulted = snap.resources.filter((r) => r.lifecycleState === 'faulted');
    for (const res of faulted) {
      if (this.mode === 'autonomous' && trigger === 'manual') {
        const recovered = this.engine.recoverResource(res.id, 'central_brain');
        actions.push(
          `Autonomously verified & recovered "${res.id}" (${recovered.promoted.length} queued request(s) promoted).`
        );
      } else if (this.mode === 'supervised') {
        this.upsertPendingRecommendation({
          severity: 'critical',
          category: 'recovery',
          title: `Run recovery probe on faulted "${res.id}"`,
          rationale: `Resource "${res.name}" is faulted (${res.faultReason || 'transport fault'}). Verify health and restore it to the available pool.`,
          actionType: 'recover_resource',
          actionPayload: { resourceId: res.id },
        });
      }
    }

    // 5. Surface cooperative handoff advisories (NEVER auto-steals even in autonomous mode!)
    for (const lease of snap.leases) {
      if (lease.handoffRequestedBy) {
        this.upsertPendingRecommendation({
          severity: 'warn',
          category: 'handoff_advisory',
          title: `Cooperative handoff requested on ${lease.resourceId}`,
          rationale: `${lease.handoffRequestedBy.clientId} (${lease.handoffRequestedBy.priority}) is waiting behind ${lease.ownerClientId}. Approve only when owner workload can safely yield.`,
          actionType: 'approve_handoff',
          actionPayload: { leaseId: lease.leaseId, ownerClientId: lease.ownerClientId },
        });
      }
    }

    if (actions.length > 0 || trigger === 'manual') {
      this.pushTrace({
        phase: 'tick',
        summary:
          actions.length > 0
            ? `Brain tick #${this.tickCount} (${trigger}) completed with ${actions.length} action(s).`
            : `Brain tick #${this.tickCount} (${trigger}): topology nominal, 0 contention interventions required.`,
        details:
          actions.length > 0
            ? actions
            : [
                `${snap.summary.activeLeases} active lease(s), ${snap.summary.queuedRequests} queued, ${snap.summary.availableResources}/${snap.summary.totalResources} resources immediately available.`,
              ],
        outcome: faulted.length > 0 ? 'degraded' : 'ok',
      });
    }

    return {
      tickNumber: this.tickCount,
      actions,
      snapshot: this.getSnapshot(),
    };
  }

  public executeIntentPreset(presetId: BrainIntentPresetId): BrainIntentExecutionReport {
    const executedAtIso = new Date().toISOString();
    const steps: IntentExecutionStepResult[] = [];

    const runStep = (idx: number, req: AllocationRequestInput) => {
      const result = this.engine.requestAllocation(req);
      steps.push({
        stepIndex: idx,
        clientId: req.clientId,
        targetResourceId: req.targetResourceId,
        requiredCapability: req.requiredCapability,
        accessMode: req.accessMode,
        priority: req.priority,
        decision: result.evaluation.decision,
        resolvedResourceId: result.evaluation.resolvedResourceId,
        leaseId: result.lease?.leaseId,
        queuedRequestId: result.queuedRequest?.requestId,
        reason: result.evaluation.reason,
      });
    };

    let title = 'Central Brain Orchestration Intent';
    let summary = '';

    if (presetId === 'qc_and_sign_pipeline') {
      title = 'Multi-Subsystem QC + Cryptographic Cert Pipeline';
      runStep(1, {
        clientId: 'powerstage_pro',
        targetResourceId: 'usb-adb-port-01',
        requiredCapability: 'qc_probe',
        accessMode: 'shared_cooperative',
        priority: 'high',
        workloadLabel: '30-Point Hardware QC Bench Pass',
        allowMigration: true,
        allowQueue: true,
      });
      runStep(2, {
        clientId: 'strata',
        targetResourceId: 'net-relay-01',
        requiredCapability: 'shared_telemetry_read',
        accessMode: 'shared_read',
        priority: 'normal',
        workloadLabel: 'Strata Live QC Sensor Capture',
        allowMigration: true,
        allowQueue: true,
      });
      runStep(3, {
        clientId: 'powerstage_pro',
        targetResourceId: 'crypto-signer-01',
        requiredCapability: 'ecdsa_sign',
        accessMode: 'exclusive',
        priority: 'high',
        workloadLabel: 'Sign NIST 800-88 Compliance PDF',
        allowMigration: true,
        allowQueue: true,
      });
      summary = `Orchestrated 3-step QC & attestation pipeline: ${steps.map((s) => `${s.clientId}->${s.decision}`).join(' · ')}.`;
    } else if (presetId === 'strata_semantlink_sync') {
      title = 'Strata Telemetry + SemantLink Knowledge Indexing';
      runStep(1, {
        clientId: 'strata',
        targetResourceId: 'compute-worker-01',
        requiredCapability: 'log_triage',
        accessMode: 'shared_cooperative',
        priority: 'normal',
        workloadLabel: 'Strata Kernel & Bus Log Triage',
        allowMigration: true,
        allowQueue: true,
      });
      runStep(2, {
        clientId: 'semantlink',
        targetResourceId: 'semant-index-01',
        requiredCapability: 'semantic_query',
        accessMode: 'shared_read',
        priority: 'normal',
        workloadLabel: 'SemantLink Cross-Bench Context Query',
        allowMigration: true,
        allowQueue: true,
      });
      summary = `Coordinated Strata + SemantLink read/compute mesh: ${steps.map((s) => `${s.clientId}->${s.decision}`).join(' · ')}.`;
    } else if (presetId === 'nexus_fleet_surge') {
      title = 'Nexus Control High-Priority Fleet Surge';
      runStep(1, {
        clientId: 'nexus_control',
        targetResourceId: 'usb-adb-port-01',
        requiredCapability: 'exclusive_firmware_write',
        accessMode: 'exclusive',
        priority: 'critical',
        workloadLabel: 'Nexus Fleet Emergency Firmware Dispatch',
        allowMigration: true,
        allowQueue: true,
      });
      runStep(2, {
        clientId: 'nexus_control',
        targetResourceId: 'usb-adb-port-01',
        requiredCapability: 'nist_wipe',
        accessMode: 'exclusive',
        priority: 'critical',
        workloadLabel: 'Nexus Priority Erasure Queue Test',
        allowMigration: false,
        allowQueue: true,
      });
      summary = `Dispatched critical Nexus Control surge without stealing active leases: ${steps.map((s) => s.decision).join(' · ')}.`;
    } else if (presetId === 'failover_resilience_drill') {
      title = 'Controlled Fault & Recovery Failover Drill';
      const { incident, migratedLeases } = this.engine.reportFaultAndReassign(
        'usb-adb-port-01',
        'Simulated USB-C xHCI host controller reset during resilience drill',
        'central_brain'
      );
      summary = `Quarantined usb-adb-port-01 (${incident.displacedLeases} lease(s) displaced, ${migratedLeases.length} auto-migrated to sibling port, ${incident.requeuedWorkloads} requeued).`;
    } else {
      title = 'Autonomous Recovery & Queue Rebalance Sweep';
      const snap = this.engine.getSnapshot();
      let recoveredCount = 0;
      for (const r of snap.resources) {
        if (r.lifecycleState === 'faulted' || r.lifecycleState === 'degraded') {
          this.engine.recoverResource(r.id, 'central_brain');
          recoveredCount += 1;
        }
      }
      const sweep = this.engine.sweepExpiredLeases();
      const promoted = this.engine.drainCompatibleQueue();
      summary = `Recovered ${recoveredCount} resource(s), swept ${sweep.expiredCount} expired lease(s), and promoted ${promoted.length + sweep.promotedCount} queued workload(s).`;
    }

    const report: BrainIntentExecutionReport = {
      intentId: makeBrainId('intent'),
      title,
      executedAtIso,
      mode: this.mode,
      steps,
      summary,
    };
    this.intentReports.unshift(report);
    if (this.intentReports.length > 30) {
      this.intentReports.length = 30;
    }

    this.pushTrace({
      phase: 'intent',
      summary: `Executed intent "${title}": ${summary}`,
      details:
        steps.length > 0
          ? steps.map(
              (s) =>
                `Step ${s.stepIndex} [${s.clientId}] ${s.requiredCapability} on ${s.targetResourceId} => ${s.decision}${s.resolvedResourceId && s.resolvedResourceId !== s.targetResourceId ? ` -> ${s.resolvedResourceId}` : ''}`
            )
          : [summary],
      outcome: steps.some((s) => s.decision === 'REJECT') ? 'degraded' : 'ok',
    });

    // Run a quick post-intent tick to refresh advisories
    this.runTick('post_intent');
    return report;
  }

  public resolveRecommendation(
    recId: string,
    decision: 'approve' | 'dismiss'
  ): { recommendation: BrainRecommendation; detail: string } {
    const rec = this.recommendations.find((r) => r.id === recId);
    if (!rec) throw new Error(`Brain recommendation "${recId}" not found.`);
    if (rec.status !== 'pending') {
      return { recommendation: rec, detail: `Recommendation already ${rec.status}.` };
    }

    if (decision === 'dismiss') {
      rec.status = 'dismissed';
      rec.resolvedAtIso = new Date().toISOString();
      this.pushTrace({
        phase: 'policy',
        summary: `Operator dismissed recommendation: ${rec.title}`,
        details: [rec.rationale],
        outcome: 'ok',
      });
      return { recommendation: rec, detail: 'Recommendation dismissed.' };
    }

    let detail = 'Recommendation executed.';
    if (rec.actionType === 'drain_queue') {
      const promoted = this.engine.drainCompatibleQueue();
      detail = `Promoted/migrated ${promoted.length} queued request(s).`;
    } else if (rec.actionType === 'recover_resource' && rec.actionPayload.resourceId) {
      const res = this.engine.recoverResource(rec.actionPayload.resourceId, 'central_brain');
      detail = `Recovered "${res.resource.id}" and promoted ${res.promoted.length} waiting request(s).`;
    } else if (
      rec.actionType === 'approve_handoff' &&
      rec.actionPayload.leaseId &&
      rec.actionPayload.ownerClientId
    ) {
      const handoff = this.engine.approveCooperativeHandoff(
        rec.actionPayload.leaseId,
        rec.actionPayload.ownerClientId
      );
      detail = `Owner "${handoff.released.ownerClientId}" cooperatively yielded "${handoff.released.resourceId}"; promoted ${handoff.promoted.length} waiter(s).`;
    }

    rec.status = 'approved';
    rec.resolvedAtIso = new Date().toISOString();
    this.pushTrace({
      phase: rec.category === 'recovery' ? 'recovery' : rec.category === 'handoff_advisory' ? 'handoff' : 'policy',
      summary: `Approved & executed: ${rec.title}`,
      details: [detail],
      outcome: 'ok',
    });
    return { recommendation: rec, detail };
  }

  public getSnapshot(): CentralBrainSnapshot {
    const arb = this.engine.getSnapshot();
    const openIncidents = arb.summary.openRecoveryIncidents;
    const queued = arb.summary.queuedRequests;
    const faulted = arb.summary.faultedOrOfflineResources;

    const posture: CentralBrainSnapshot['posture'] =
      faulted > 0 || openIncidents > 0
        ? 'RECOVERY_ACTIVE'
        : queued > 0 || arb.summary.handoffAdvisoriesPending > 0
          ? 'CONTENTION'
          : 'NOMINAL';

    const healthScore = Math.max(
      25,
      100 - faulted * 18 - openIncidents * 10 - Math.min(20, queued * 4)
    );

    return {
      brainName: 'CAB — Central Application Brain',
      separationPrinciple:
        'CAB decides what should happen; URAL determines whether the required resources can safely be allocated and how.',
      mode: this.mode,
      posture,
      healthScore,
      tickCount: this.tickCount,
      lastTickIso: this.lastTickIso,
      autoTickIntervalMs: this.autoTickIntervalMs,
      reportedDecisionCount: this.reportedDecisionCount,
      reportedDecisions: this.reportedDecisions.slice(0, 40),
      activePolicies: [
        {
          id: 'pol_separation_of_concerns',
          name: 'CAB ↔ URAL v1.0 Separation Principle',
          rule: 'CAB decides what should happen; URAL v1.0 determines whether required resources can safely be allocated and how.',
          enforced: true,
        },
        {
          id: 'pol_never_steal',
          name: 'Strict Non-Preemption Guard',
          rule: 'Never unilaterally revoke an active lease from another subsystem; always share, migrate, queue, or request cooperative handoff.',
          enforced: true,
        },
        {
          id: 'pol_neutral_clients',
          name: 'Neutral Multi-Subsystem Plane',
          rule: 'PowerStagePro, Nexus Control / Omni Control, Strata, SemantLink, and Device Adapters connect as equal clients of URAL.',
          enforced: true,
        },
        {
          id: 'pol_starvation_aging',
          name: 'Fair Priority Aging & Permissions',
          rule: 'Queued requests gain +1 score every 15s (max +30) bounded by each subsystem’s URAL v1.0 permission scope.',
          enforced: true,
        },
      ],
      intentPresets: INTENT_PRESET_CATALOG,
      pendingRecommendations: this.recommendations.filter((r) => r.status === 'pending'),
      recentRecommendations: this.recommendations.slice(0, 20),
      recentIntentReports: this.intentReports.slice(0, 12),
      reasoningTrace: this.trace.slice(0, 40),
    };
  }
}

export const centralApplicationBrain = new CentralApplicationBrain(resourceArbitrationEngine);
