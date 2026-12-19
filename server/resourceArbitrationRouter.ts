/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Independent HTTP API Router for the Unified Resource Arbitration Layer
 * and Central Application Brain.
 * Mounted at `/api/v1/arbitration` so PowerStagePro, Nexus Control, Strata,
 * SemantLink, and external agents consume the exact same neutral REST contract.
 */

import express, { type NextFunction, type Request, type Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import {
  type AccessMode,
  type PriorityTier,
  type ResourceKind,
  type ResourceLifecycleState,
  resourceArbitrationEngine,
} from './resourceArbitrationEngine';
import {
  type BrainIntentPresetId,
  type BrainOperatingMode,
  centralApplicationBrain,
} from './centralApplicationBrain';
import { buildUralContractV1Document } from './uralContractV1';

const ALLOWED_ACCESS_MODES: AccessMode[] = ['exclusive', 'shared_read', 'shared_cooperative'];
const ALLOWED_PRIORITIES: PriorityTier[] = ['critical', 'high', 'normal', 'background'];
const ALLOWED_RESOURCE_KINDS: ResourceKind[] = [
  'usb_port',
  'flash_lane',
  'rf_serial',
  'network_relay',
  'compute_worker',
  'semantic_channel',
  'crypto_signer',
  'telemetry_bus',
];
const ALLOWED_LIFECYCLE_STATES: ResourceLifecycleState[] = [
  'available',
  'allocated',
  'shared',
  'draining',
  'degraded',
  'faulted',
  'recovering',
  'offline',
];
const ALLOWED_BRAIN_MODES: BrainOperatingMode[] = ['autonomous', 'supervised', 'observe'];
const ALLOWED_INTENT_PRESETS: BrainIntentPresetId[] = [
  'qc_and_sign_pipeline',
  'strata_semantlink_sync',
  'nexus_fleet_surge',
  'failover_resilience_drill',
  'rebalance_and_recover',
];

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function isSameOriginBrowserRequest(req: Request): boolean {
  const expectedHosts = new Set<string>();
  for (const raw of [req.get('x-forwarded-host'), req.get('host')]) {
    if (!raw) continue;
    const first = raw.split(',')[0].trim().toLowerCase();
    if (first) expectedHosts.add(first);
  }
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) {
    try {
      expectedHosts.add(new URL(appUrl).host.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }
  if (expectedHosts.size === 0) return false;

  const origin = (req.get('origin') || '').trim();
  if (origin) {
    try {
      return expectedHosts.has(new URL(origin).host.toLowerCase());
    } catch {
      return false;
    }
  }

  const referer = (req.get('referer') || '').trim();
  if (referer) {
    try {
      return expectedHosts.has(new URL(referer).host.toLowerCase());
    } catch {
      return false;
    }
  }

  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    (req.get('sec-fetch-site') || '').trim().toLowerCase() === 'same-origin'
  ) {
    return true;
  }

  return false;
}

function requireArbitrationMutationAuth(req: Request, res: Response, next: NextFunction): any {
  const configuredKey = (process.env.POWERSTAGE_API_KEY || '').trim();
  if (!configuredKey) return next();

  const authHeader = (req.get('authorization') || '').trim();
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const xApiKey = (req.get('x-api-key') || '').trim();
  const clientHeader = (req.get('x-powerstage-client') || '').trim().toLowerCase();

  if (
    (xApiKey && safeTimingEqual(xApiKey, configuredKey)) ||
    (bearer && safeTimingEqual(bearer, configuredKey)) ||
    (isSameOriginBrowserRequest(req) && clientHeader === 'web-ui')
  ) {
    return next();
  }

  return res.status(401).json({
    ok: false,
    error: 'Missing or invalid API key for arbitration mutation.',
    code: 'UNAUTHORIZED_ARBITRATION_CALLER',
  });
}

function parseAllocationBody(body: Record<string, unknown>) {
  const clientId = String(body.clientId || '').trim().toLowerCase().slice(0, 48);
  const targetResourceId = String(body.targetResourceId || '').trim().toLowerCase().slice(0, 48);
  const requiredCapability = String(body.requiredCapability || '').trim().toLowerCase().slice(0, 64);
  const accessMode = ALLOWED_ACCESS_MODES.includes(body.accessMode as AccessMode)
    ? (body.accessMode as AccessMode)
    : 'shared_cooperative';
  const priority = ALLOWED_PRIORITIES.includes(body.priority as PriorityTier)
    ? (body.priority as PriorityTier)
    : 'normal';

  if (!clientId || !targetResourceId || !requiredCapability) {
    throw new Error('clientId, targetResourceId, and requiredCapability are required.');
  }

  return {
    clientId,
    targetResourceId,
    requiredCapability,
    accessMode,
    priority,
    workloadLabel: typeof body.workloadLabel === 'string' ? body.workloadLabel.slice(0, 120) : undefined,
    allowMigration: body.allowMigration !== false,
    allowQueue: body.allowQueue !== false,
    ttlSeconds: typeof body.ttlSeconds === 'number' ? body.ttlSeconds : 600,
  };
}

export function createResourceArbitrationRouter() {
  const router = express.Router();

  // Combined snapshot (Arbitration Layer + Central Application Brain + URAL v1.0 Contract)
  router.get('/state', (_req: Request, res: Response): any => {
    const arbitration = resourceArbitrationEngine.getSnapshot();
    return res.json({
      ok: true,
      arbitration,
      brain: centralApplicationBrain.getSnapshot(),
      contract: buildUralContractV1Document(arbitration.clients),
    });
  });

  // Formal Shared Subsystem Contract: URAL v1.0
  router.get('/contract', (_req: Request, res: Response): any => {
    const arbitration = resourceArbitrationEngine.getSnapshot();
    return res.json({
      ok: true,
      contract: buildUralContractV1Document(arbitration.clients),
    });
  });

  // 1. Client Registration (independent subsystems connect as equal clients)
  router.post('/clients/register', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const priority = ALLOWED_PRIORITIES.includes(body.defaultPriority as PriorityTier)
        ? (body.defaultPriority as PriorityTier)
        : 'normal';
      const client = resourceArbitrationEngine.registerClient({
        id: String(body.id || ''),
        name: String(body.name || ''),
        role: String(body.role || 'External Arbitration Client'),
        defaultPriority: priority,
      });
      return res.status(201).json({
        ok: true,
        client,
        arbitration: resourceArbitrationEngine.getSnapshot(),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Failed to register client.' });
    }
  });

  // 2. Resource Registry
  router.post('/resources', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const kind = ALLOWED_RESOURCE_KINDS.includes(body.kind as ResourceKind)
        ? (body.kind as ResourceKind)
        : 'usb_port';
      const capabilities = Array.isArray(body.capabilities)
        ? body.capabilities.map((c) => String(c))
        : String(body.capabilities || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      const exclusiveCapabilities = Array.isArray(body.exclusiveCapabilities)
        ? body.exclusiveCapabilities.map((c) => String(c))
        : [];
      const resource = resourceArbitrationEngine.registerResource({
        id: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined,
        name: String(body.name || ''),
        kind,
        zone: typeof body.zone === 'string' ? body.zone : 'Bench-General',
        capabilities,
        exclusiveCapabilities,
        maxConcurrentShared: Number(body.maxConcurrentShared || 2),
        supportsMigration: body.supportsMigration !== false,
      });
      return res.status(201).json({
        ok: true,
        resource,
        arbitration: resourceArbitrationEngine.getSnapshot(),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Failed to register resource.' });
    }
  });

  // 3. Lifecycle Manager transition
  router.patch('/resources/:id/lifecycle', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const nextState = body.state as ResourceLifecycleState;
      if (!ALLOWED_LIFECYCLE_STATES.includes(nextState)) {
        return res.status(400).json({ ok: false, error: `Invalid lifecycle state "${String(nextState)}".` });
      }
      const resource = resourceArbitrationEngine.setResourceLifecycle(
        String(req.params.id || '').trim(),
        nextState,
        String(body.reason || 'Operator lifecycle update').slice(0, 200),
        String(body.actor || 'operator').slice(0, 48)
      );
      return res.json({
        ok: true,
        resource,
        arbitration: resourceArbitrationEngine.getSnapshot(),
        brain: centralApplicationBrain.getSnapshot(),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Lifecycle update failed.' });
    }
  });

  // 4. Conflict Detector dry-run evaluation (non-mutating)
  router.post('/evaluate', (req: Request, res: Response): any => {
    try {
      const parsed = parseAllocationBody((req.body || {}) as Record<string, unknown>);
      const evaluation = resourceArbitrationEngine.evaluateRequest(parsed);
      return res.json({ ok: true, evaluation });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Evaluation failed.' });
    }
  });

  // 5. Allocation Engine: Submit live request
  router.post('/allocate', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const parsed = parseAllocationBody((req.body || {}) as Record<string, unknown>);
      const result = resourceArbitrationEngine.requestAllocation(parsed);
      return res.status(result.evaluation.decision === 'REJECT' ? 409 : 200).json({
        ok: result.evaluation.decision !== 'REJECT',
        ...result,
        arbitration: resourceArbitrationEngine.getSnapshot(),
        brain: centralApplicationBrain.getSnapshot(),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Allocation request failed.' });
    }
  });

  // 6. Allocation Engine: Voluntary Release (owner enforced)
  router.post('/leases/:leaseId/release', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const actorClientId = String(body.clientId || '').trim().toLowerCase();
      if (!actorClientId) {
        return res.status(400).json({ ok: false, error: 'clientId of the releasing owner is required.' });
      }
      const result = resourceArbitrationEngine.releaseLease(String(req.params.leaseId || ''), actorClientId);
      return res.json({
        ok: true,
        ...result,
        arbitration: resourceArbitrationEngine.getSnapshot(),
        brain: centralApplicationBrain.getSnapshot(),
      });
    } catch (err: any) {
      const status = String(err?.message || '').includes('Ownership violation') ? 403 : 400;
      return res.status(status).json({ ok: false, error: err?.message || 'Release failed.' });
    }
  });

  // 6b. Cooperative Handoff (owner voluntarily yields to top queued waiter)
  router.post('/leases/:leaseId/handoff', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const ownerClientId = String(body.clientId || '').trim().toLowerCase();
      if (!ownerClientId) {
        return res.status(400).json({ ok: false, error: 'owner clientId is required to approve cooperative handoff.' });
      }
      const result = resourceArbitrationEngine.approveCooperativeHandoff(
        String(req.params.leaseId || ''),
        ownerClientId
      );
      return res.json({
        ok: true,
        ...result,
        arbitration: resourceArbitrationEngine.getSnapshot(),
        brain: centralApplicationBrain.getSnapshot(),
      });
    } catch (err: any) {
      const status = String(err?.message || '').includes('Only the current owner') ? 403 : 400;
      return res.status(status).json({ ok: false, error: err?.message || 'Handoff failed.' });
    }
  });

  // 6c. Lease Heartbeat
  router.post('/leases/:leaseId/heartbeat', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const lease = resourceArbitrationEngine.heartbeatLease(
        String(req.params.leaseId || ''),
        String(body.clientId || '').trim().toLowerCase(),
        Number(body.extendSeconds || 300)
      );
      return res.json({
        ok: true,
        lease,
        arbitration: resourceArbitrationEngine.getSnapshot(),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Heartbeat failed.' });
    }
  });

  // 7. Priority Scheduler: Cancel queued item
  router.delete('/queue/:requestId', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const removed = resourceArbitrationEngine.cancelQueuedRequest(String(req.params.requestId || ''));
      return res.json({
        ok: true,
        removed,
        arbitration: resourceArbitrationEngine.getSnapshot(),
        brain: centralApplicationBrain.getSnapshot(),
      });
    } catch (err: any) {
      return res.status(404).json({ ok: false, error: err?.message || 'Queued request not found.' });
    }
  });

  // 8. Recovery Coordinator: Fault + Auto-Reassign & Restore
  router.post('/recovery/fault', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const resourceId = String(body.resourceId || '').trim().toLowerCase();
      if (!resourceId) return res.status(400).json({ ok: false, error: 'resourceId is required.' });
      const result = resourceArbitrationEngine.reportFaultAndReassign(
        resourceId,
        String(body.reason || 'Hardware transport fault detected').slice(0, 200),
        String(body.actor || 'recovery_coordinator').slice(0, 48)
      );
      centralApplicationBrain.runTick('post_fault');
      return res.json({
        ok: true,
        ...result,
        arbitration: resourceArbitrationEngine.getSnapshot(),
        brain: centralApplicationBrain.getSnapshot(),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Fault handling failed.' });
    }
  });

  router.post('/recovery/restore', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const resourceId = String(body.resourceId || '').trim().toLowerCase();
      if (!resourceId) return res.status(400).json({ ok: false, error: 'resourceId is required.' });
      const result = resourceArbitrationEngine.recoverResource(
        resourceId,
        String(body.actor || 'recovery_coordinator').slice(0, 48)
      );
      return res.json({
        ok: true,
        ...result,
        arbitration: resourceArbitrationEngine.getSnapshot(),
        brain: centralApplicationBrain.getSnapshot(),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Recovery restore failed.' });
    }
  });

  router.post('/reset', requireArbitrationMutationAuth, (_req: Request, res: Response): any => {
    const arbitration = resourceArbitrationEngine.resetToDefaultTopology();
    centralApplicationBrain.runTick('post_reset');
    return res.json({
      ok: true,
      arbitration,
      brain: centralApplicationBrain.getSnapshot(),
    });
  });

  // =========================================================================
  // Central Application Brain Routes
  // =========================================================================
  router.get('/brain/state', (_req: Request, res: Response): any => {
    return res.json({
      ok: true,
      brain: centralApplicationBrain.getSnapshot(),
    });
  });

  router.post('/brain/mode', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    const mode = (req.body || {}).mode as BrainOperatingMode;
    if (!ALLOWED_BRAIN_MODES.includes(mode)) {
      return res.status(400).json({ ok: false, error: 'mode must be autonomous, supervised, or observe.' });
    }
    const brain = centralApplicationBrain.setMode(mode);
    return res.json({ ok: true, brain });
  });

  router.post('/brain/tick', requireArbitrationMutationAuth, (_req: Request, res: Response): any => {
    const result = centralApplicationBrain.runTick('manual');
    return res.json({
      ok: true,
      tickNumber: result.tickNumber,
      actions: result.actions,
      arbitration: resourceArbitrationEngine.getSnapshot(),
      brain: result.snapshot,
    });
  });

  router.post('/brain/intent', requireArbitrationMutationAuth, (req: Request, res: Response): any => {
    const presetId = String((req.body || {}).presetId || '') as BrainIntentPresetId;
    if (!ALLOWED_INTENT_PRESETS.includes(presetId)) {
      return res.status(400).json({ ok: false, error: `Unsupported intent preset "${presetId}".` });
    }
    try {
      const report = centralApplicationBrain.executeIntentPreset(presetId);
      return res.json({
        ok: true,
        report,
        arbitration: resourceArbitrationEngine.getSnapshot(),
        brain: centralApplicationBrain.getSnapshot(),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || 'Intent execution failed.' });
    }
  });

  router.post(
    '/brain/recommendations/:id/resolve',
    requireArbitrationMutationAuth,
    (req: Request, res: Response): any => {
      try {
        const decision = (req.body || {}).decision === 'dismiss' ? 'dismiss' : 'approve';
        const result = centralApplicationBrain.resolveRecommendation(String(req.params.id || ''), decision);
        return res.json({
          ok: true,
          ...result,
          arbitration: resourceArbitrationEngine.getSnapshot(),
          brain: centralApplicationBrain.getSnapshot(),
        });
      } catch (err: any) {
        return res.status(400).json({ ok: false, error: err?.message || 'Recommendation action failed.' });
      }
    }
  );

  return router;
}
