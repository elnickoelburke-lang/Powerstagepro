/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified Resource Arbitration Layer & Central Application Brain Control Plane
 * ----------------------------------------------------------------------------
 * Independent control surface for:
 *   - Central Application Brain (autonomous / supervised / observe orchestration)
 *   - 8 Core Arbitration Capabilities (Registry, Ownership, Capability, Conflict,
 *     Priority Scheduler, Allocation Engine, Lifecycle, Recovery Coordinator)
 *   - Equal peer clients: PowerStagePro, Nexus Control, Strata, SemantLink
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  Brain,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  GitBranch,
  HeartPulse,
  Layers,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  type AccessMode,
  type ArbitrationOutcome,
  type ArbitrationSnapshot,
  type BrainIntentExecutionReport,
  type BrainIntentPresetId,
  type BrainOperatingMode,
  type CentralBrainSnapshot,
  type ConflictEvaluationResult,
  type ManagedResource,
  type PriorityTier,
  ResourceArbitrationClient,
  type ResourceKind,
  type ResourceLifecycleState,
  type UralContractV1Document,
} from '../services/resourceArbitrationClient';

type WorkbenchTab = 'architecture' | 'registry' | 'arbitrator' | 'queue_recovery' | 'ledger';

const LIFECYCLE_OPTIONS: ResourceLifecycleState[] = [
  'available',
  'draining',
  'degraded',
  'faulted',
  'recovering',
  'offline',
];

const RESOURCE_KIND_OPTIONS: Array<{ value: ResourceKind; label: string }> = [
  { value: 'usb_port', label: 'USB Port' },
  { value: 'flash_lane', label: 'Flash Lane' },
  { value: 'rf_serial', label: 'RF / Serial' },
  { value: 'network_relay', label: 'Network Relay' },
  { value: 'compute_worker', label: 'Compute Worker' },
  { value: 'semantic_channel', label: 'Semantic Channel' },
  { value: 'crypto_signer', label: 'Crypto Signer' },
  { value: 'telemetry_bus', label: 'Telemetry Bus' },
];

const ACCESS_MODE_OPTIONS: Array<{ value: AccessMode; label: string; hint: string }> = [
  { value: 'exclusive', label: 'Exclusive', hint: 'Single owner only; never preempted' },
  { value: 'shared_cooperative', label: 'Shared Cooperative', hint: 'Concurrent compatible workloads' },
  { value: 'shared_read', label: 'Shared Read', hint: 'Non-destructive telemetry or read tap' },
];

const PRIORITY_OPTIONS: PriorityTier[] = ['critical', 'high', 'normal', 'background'];

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatTtlRemaining(expiresAtIso: string): string {
  const diffSec = Math.max(0, Math.round((Date.parse(expiresAtIso) - Date.now()) / 1000));
  if (diffSec >= 60) {
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `${mins}m ${secs}s`;
  }
  return `${diffSec}s`;
}

function lifecycleTextColor(state: ResourceLifecycleState): string {
  switch (state) {
    case 'available':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'allocated':
      return 'text-blue-600 dark:text-blue-400';
    case 'shared':
      return 'text-cyan-600 dark:text-cyan-400';
    case 'draining':
    case 'degraded':
    case 'recovering':
      return 'text-amber-600 dark:text-amber-400';
    case 'faulted':
    case 'offline':
      return 'text-rose-600 dark:text-rose-400';
    default:
      return 'text-zinc-600 dark:text-zinc-400';
  }
}

function outcomeTextColor(decision: ArbitrationOutcome | string): string {
  switch (decision) {
    case 'GRANT':
    case 'RECOVER':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'SHARE':
    case 'HANDOFF':
      return 'text-cyan-600 dark:text-cyan-400';
    case 'MIGRATE':
      return 'text-blue-600 dark:text-blue-400';
    case 'QUEUE':
    case 'LIFECYCLE':
      return 'text-amber-600 dark:text-amber-400';
    case 'REJECT':
    case 'FAULT':
      return 'text-rose-600 dark:text-rose-400';
    default:
      return 'text-zinc-600 dark:text-zinc-400';
  }
}

function postureTextColor(posture: CentralBrainSnapshot['posture']): string {
  switch (posture) {
    case 'NOMINAL':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'CONTENTION':
      return 'text-amber-600 dark:text-amber-400';
    case 'RECOVERY_ACTIVE':
      return 'text-rose-600 dark:text-rose-400';
  }
}

export const ResourceArbitrationHub: React.FC = () => {
  const [arbitration, setArbitration] = useState<ArbitrationSnapshot | null>(null);
  const [brain, setBrain] = useState<CentralBrainSnapshot | null>(null);
  const [contract, setContract] = useState<UralContractV1Document | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkbenchTab>('architecture');
  const [actingClientId, setActingClientId] = useState<string>('powerstage_pro');
  const [showRegisterClient, setShowRegisterClient] = useState(false);
  const [showRegisterResource, setShowRegisterResource] = useState(false);
  const [showSdkSnippet, setShowSdkSnippet] = useState(false);
  const [copiedSdk, setCopiedSdk] = useState(false);
  const [copiedContract, setCopiedContract] = useState(false);

  // New client form
  const [newClientId, setNewClientId] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [newClientRole, setNewClientRole] = useState('');
  const [newClientPriority, setNewClientPriority] = useState<PriorityTier>('normal');

  // New resource form
  const [newResId, setNewResId] = useState('');
  const [newResName, setNewResName] = useState('');
  const [newResKind, setNewResKind] = useState<ResourceKind>('usb_port');
  const [newResZone, setNewResZone] = useState('Bench-C');
  const [newResCaps, setNewResCaps] = useState('adb_debug, fastboot_flash, telemetry_read');
  const [newResExclCaps, setNewResExclCaps] = useState('fastboot_flash');
  const [newResMaxShared, setNewResMaxShared] = useState(2);
  const [newResMigratable, setNewResMigratable] = useState(true);

  // Conflict Arbitrator composer state
  const [targetResourceId, setTargetResourceId] = useState<string>('usb-adb-port-01');
  const [requiredCapability, setRequiredCapability] = useState<string>('fastboot_flash');
  const [accessMode, setAccessMode] = useState<AccessMode>('exclusive');
  const [priority, setPriority] = useState<PriorityTier>('high');
  const [workloadLabel, setWorkloadLabel] = useState<string>('Cross-subsystem allocation test');
  const [allowMigration, setAllowMigration] = useState<boolean>(true);
  const [allowQueue, setAllowQueue] = useState<boolean>(true);
  const [ttlSeconds, setTtlSeconds] = useState<number>(600);
  const [dryRunResult, setDryRunResult] = useState<ConflictEvaluationResult | null>(null);

  // Intent execution report drawer
  const [lastIntentReport, setLastIntentReport] = useState<BrainIntentExecutionReport | null>(null);
  const [ledgerFilter, setLedgerFilter] = useState<string>('ALL');

  const client = useMemo(
    () => new ResourceArbitrationClient({ clientId: actingClientId, baseUrl: '/api/v1/arbitration' }),
    [actingClientId]
  );

  const loadState = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const data = await client.getState();
        setArbitration(data.arbitration);
        setBrain(data.brain);
        if (data.contract) {
          setContract(data.contract);
        }
        setErrorBanner(null);
      } catch (err: any) {
        setErrorBanner(err?.message || 'Unable to load arbitration layer state.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [client]
  );

  useEffect(() => {
    void loadState(false);
    const interval = window.setInterval(() => {
      void loadState(true);
    }, 8000);
    return () => window.clearInterval(interval);
  }, [loadState]);

  const selectedResource: ManagedResource | undefined = useMemo(() => {
    if (!arbitration) return undefined;
    return arbitration.resources.find((r) => r.id === targetResourceId) || arbitration.resources[0];
  }, [arbitration, targetResourceId]);

  // Keep requiredCapability aligned when switching target resource
  useEffect(() => {
    if (selectedResource && !selectedResource.capabilities.includes(requiredCapability)) {
      setRequiredCapability(selectedResource.capabilities[0] || '');
    }
  }, [selectedResource, requiredCapability]);

  const runAction = useCallback(
    async (key: string, fn: () => Promise<void>) => {
      setBusyAction(key);
      setErrorBanner(null);
      try {
        await fn();
      } catch (err: any) {
        setErrorBanner(err?.message || 'Action failed.');
      } finally {
        setBusyAction(null);
      }
    },
    []
  );

  const handleSetBrainMode = (mode: BrainOperatingMode) =>
    runAction(`mode:${mode}`, async () => {
      const res = await client.setBrainMode(mode);
      setBrain(res.brain);
      setNoticeBanner(`Central Application Brain switched to ${mode.toUpperCase()} mode.`);
    });

  const handleBrainTick = () =>
    runAction('brain_tick', async () => {
      const res = await client.runBrainTick();
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setNoticeBanner(
        res.actions.length > 0
          ? `Brain tick #${res.tickNumber}: ${res.actions.join(' ')}`
          : `Brain tick #${res.tickNumber} completed: all active leases healthy, zero policy violations.`
      );
    });

  const handleExecuteIntent = (presetId: BrainIntentPresetId) =>
    runAction(`intent:${presetId}`, async () => {
      const res = await client.executeBrainIntent(presetId);
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setLastIntentReport(res.report);
      setNoticeBanner(res.report.summary);
    });

  const handleResolveRecommendation = (recId: string, decision: 'approve' | 'dismiss') =>
    runAction(`rec:${recId}`, async () => {
      const res = await client.resolveBrainRecommendation(recId, decision);
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setNoticeBanner(res.note);
    });

  const handleDryRunEvaluate = () =>
    runAction('evaluate', async () => {
      const res = await client.evaluate({
        clientId: actingClientId,
        targetResourceId,
        requiredCapability,
        accessMode,
        priority,
        workloadLabel,
        allowMigration,
        allowQueue,
        ttlSeconds,
      });
      setDryRunResult(res.evaluation);
    });

  const handleAllocate = () =>
    runAction('allocate', async () => {
      const res = await client.allocate({
        clientId: actingClientId,
        targetResourceId,
        requiredCapability,
        accessMode,
        priority,
        workloadLabel,
        allowMigration,
        allowQueue,
        ttlSeconds,
      });
      setDryRunResult(res.evaluation);
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setNoticeBanner(
        `[${res.evaluation.decision}] ${res.evaluation.reason}`
      );
    });

  const handleReleaseLease = (leaseId: string, ownerClientId: string) =>
    runAction(`release:${leaseId}`, async () => {
      const res = await client.releaseLease(leaseId, ownerClientId);
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setNoticeBanner(
        res.promotedLeases.length > 0
          ? `Released ${leaseId} (${ownerClientId}); promoted ${res.promotedLeases.length} waiting request(s).`
          : `Released ${leaseId} voluntarily by owner ${ownerClientId}.`
      );
    });

  const handleApproveHandoff = (leaseId: string, ownerClientId: string) =>
    runAction(`handoff:${leaseId}`, async () => {
      const res = await client.approveHandoff(leaseId, ownerClientId);
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setNoticeBanner(
        res.grantedTo
          ? `Cooperative handoff completed: ${ownerClientId} yielded ${res.handedOffFrom.resourceId} to ${res.grantedTo.ownerClientId}.`
          : `Owner ${ownerClientId} yielded ${res.handedOffFrom.resourceId}.`
      );
    });

  const handleHeartbeatLease = (leaseId: string, ownerClientId: string) =>
    runAction(`hb:${leaseId}`, async () => {
      const res = await client.heartbeatLease(leaseId, ownerClientId, 300);
      setArbitration(res.arbitration);
      setNoticeBanner(`Renewed lease ${leaseId} (+300s TTL) for ${ownerClientId}.`);
    });

  const handleLifecycleChange = (resourceId: string, nextState: ResourceLifecycleState) =>
    runAction(`lc:${resourceId}`, async () => {
      const res = await client.updateLifecycle(
        resourceId,
        nextState,
        `Operator lifecycle transition to ${nextState}`,
        actingClientId
      );
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setNoticeBanner(`Resource ${resourceId} transitioned to ${nextState}.`);
    });

  const handleTriggerFault = (resourceId: string) =>
    runAction(`fault:${resourceId}`, async () => {
      const res = await client.reportFault(
        resourceId,
        'Simulated transport disconnect for Recovery Coordinator failover',
        actingClientId
      );
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setNoticeBanner(
        `Fault quarantined on ${resourceId}: ${res.incident.migratedLeases} migrated, ${res.incident.requeuedWorkloads} requeued.`
      );
    });

  const handleRecoverResource = (resourceId: string) =>
    runAction(`recover:${resourceId}`, async () => {
      const res = await client.recoverResource(resourceId, actingClientId);
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setNoticeBanner(
        `Recovered ${resourceId} to healthy pool (${res.promotedLeases.length} queued request(s) promoted).`
      );
    });

  const handleCancelQueueItem = (requestId: string) =>
    runAction(`cancelq:${requestId}`, async () => {
      const res = await client.cancelQueuedRequest(requestId);
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setNoticeBanner(`Removed queued request ${requestId}.`);
    });

  const handleRegisterClientSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientId.trim() || !newClientName.trim()) return;
    void runAction('register_client', async () => {
      const res = await client.registerClient({
        id: newClientId.trim(),
        name: newClientName.trim(),
        role: newClientRole.trim() || 'Independent Arbitration Client',
        defaultPriority: newClientPriority,
      });
      setArbitration(res.arbitration);
      setActingClientId(res.client.id);
      setNewClientId('');
      setNewClientName('');
      setNewClientRole('');
      setShowRegisterClient(false);
      setNoticeBanner(`Registered independent subsystem client "${res.client.name}" (${res.client.id}).`);
    });
  };

  const handleRegisterResourceSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newResName.trim()) return;
    void runAction('register_resource', async () => {
      const capabilities = newResCaps
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      const exclusiveCapabilities = newResExclCaps
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      const res = await client.registerResource({
        id: newResId.trim() || undefined,
        name: newResName.trim(),
        kind: newResKind,
        zone: newResZone.trim() || 'Bench-General',
        capabilities,
        exclusiveCapabilities,
        maxConcurrentShared: newResMaxShared,
        supportsMigration: newResMigratable,
      });
      setArbitration(res.arbitration);
      setTargetResourceId(res.resource.id);
      setNewResId('');
      setNewResName('');
      setShowRegisterResource(false);
      setNoticeBanner(`Registered resource "${res.resource.name}" (${res.resource.id}) in the neutral registry.`);
    });
  };

  const handleResetTopology = () =>
    runAction('reset_topology', async () => {
      const res = await client.resetTopology();
      setArbitration(res.arbitration);
      setBrain(res.brain);
      setDryRunResult(null);
      setLastIntentReport(null);
      setNoticeBanner('Reset topology to clean multi-subsystem baseline.');
    });

  const sdkSnippet = useMemo(
    () => `import { ResourceArbitrationClient } from './services/resourceArbitrationClient';

// Independent clients — none of them own the arbitration engine
const powerStage = new ResourceArbitrationClient({ clientId: 'powerstage_pro' });
const nexus      = new ResourceArbitrationClient({ clientId: 'nexus_control' });
const strata     = new ResourceArbitrationClient({ clientId: 'strata' });
const semantLink = new ResourceArbitrationClient({ clientId: 'semantlink' });

// 1. Dry-run Conflict Detector (never preempts existing owners)
const check = await nexus.evaluate({
  targetResourceId: 'usb-adb-port-01',
  requiredCapability: 'fastboot_flash',
  accessMode: 'exclusive',
  priority: 'critical',
  allowMigration: true,
});
// => check.evaluation.decision: 'GRANT' | 'SHARE' | 'MIGRATE' | 'QUEUE' | 'REJECT'

// 2. Execute allocation or let the Central Application Brain orchestrate
const allocation = await strata.allocate({
  targetResourceId: 'net-lan-relay-01',
  requiredCapability: 'telemetry_stream',
  accessMode: 'shared_read',
  priority: 'normal',
});`,
    []
  );

  const handleCopySdk = () => {
    navigator.clipboard?.writeText(sdkSnippet).catch(() => {});
    setCopiedSdk(true);
    window.setTimeout(() => setCopiedSdk(false), 1800);
  };

  const filteredDecisions = useMemo(() => {
    if (!arbitration) return [];
    if (ledgerFilter === 'ALL') return arbitration.decisions;
    return arbitration.decisions.filter((d) => d.eventType === ledgerFilter);
  }, [arbitration, ledgerFilter]);

  if (loading && !arbitration) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-8 bg-white dark:bg-zinc-950 text-center">
          <RefreshCw className="w-5 h-5 animate-spin mx-auto text-zinc-500 mb-3" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Connecting to Unified Resource Arbitration Layer &amp; Central Application Brain…
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 text-zinc-900 dark:text-zinc-100">
      {/* Header & Top Actions */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            <Brain className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>Neutral Control Plane</span>
            <span>·</span>
            <span>/api/v1/arbitration</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Unified Resource Arbitration Layer &amp; Central Application Brain
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-3xl">
            <span className="font-medium text-zinc-900 dark:text-zinc-200">
              CAB decides what should happen; URAL v1.0 determines whether the required resources
              can safely be allocated and how.
            </span>{' '}
            Serves PowerStagePro, Nexus Control / Omni Control, Strata, SemantLink, and Device
            Adapters as equal peer clients without ever unilaterally preempting an active lease.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadState(false)}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleBrainTick()}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition whitespace-nowrap shrink-0"
          >
            <Zap className="w-3.5 h-3.5" />
            Run Brain Tick
          </button>
          <button
            type="button"
            onClick={() => setShowSdkSnippet((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition whitespace-nowrap shrink-0"
          >
            <Terminal className="w-3.5 h-3.5" />
            Client SDK
          </button>
          <button
            type="button"
            onClick={() => void handleResetTopology()}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-50 dark:hover:bg-zinc-900 text-zinc-700 dark:text-zinc-300 transition whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Baseline
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {errorBanner && (
        <div className="flex items-start justify-between gap-3 px-4 py-3 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-sm text-rose-800 dark:text-rose-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="p-0.5 hover:opacity-75 shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {noticeBanner && (
        <div className="flex items-start justify-between gap-3 px-4 py-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-900 dark:text-emerald-200">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{noticeBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setNoticeBanner(null)}
            className="p-0.5 hover:opacity-75 shrink-0"
            aria-label="Dismiss notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Optional Decoupled Client SDK Drawer */}
      {showSdkSnippet && (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">Decoupled Subsystem Client Contract</h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Every subsystem connects as an equal client over HTTP — zero ownership coupling.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopySdk}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
              >
                {copiedSdk ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSdk ? 'Copied' : 'Copy SDK'}
              </button>
              <button
                type="button"
                onClick={() => setShowSdkSnippet(false)}
                className="p-1 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                aria-label="Close SDK panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <pre className="text-xs font-mono overflow-x-auto p-3.5 rounded-lg bg-zinc-950 text-zinc-100 border border-zinc-800 leading-relaxed">
            {sdkSnippet}
          </pre>
        </div>
      )}

      {/* KPI Strip (Single Row, Clean Hairline, Tabular Nums) */}
      {arbitration && brain && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">Brain Posture</div>
            <div className={`mt-1 text-lg font-semibold font-mono ${postureTextColor(brain.posture)}`}>
              {brain.posture}
            </div>
            <div className="mt-1 text-xs font-mono tabular-nums text-zinc-500">
              Health {brain.healthScore}/100 · Tick #{brain.tickCount}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">Registered Resources</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
              {arbitration.summary.totalResources}
            </div>
            <div className="mt-1 text-xs font-mono tabular-nums text-zinc-500">
              {arbitration.summary.availableResources} free · {arbitration.summary.faultedOrOfflineResources} faulted
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">Active Leases</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
              {arbitration.summary.activeLeases}
            </div>
            <div className="mt-1 text-xs font-mono tabular-nums text-zinc-500">
              {arbitration.summary.sharedResources} shared · 0 stolen
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">Priority Queue</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
              {arbitration.summary.queuedRequests}
            </div>
            <div className="mt-1 text-xs font-mono tabular-nums text-zinc-500">
              {arbitration.summary.handoffAdvisoriesPending} handoff advisory
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">Peer Clients</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
              {arbitration.summary.totalClients}
            </div>
            <div className="mt-1 text-xs text-zinc-500 truncate">
              Equal client privileges
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">Open Incidents</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
              {arbitration.summary.openRecoveryIncidents}
            </div>
            <div className="mt-1 text-xs font-mono tabular-nums text-zinc-500">
              {brain.pendingRecommendations.length} pending advisories
            </div>
          </div>
        </div>
      )}

      {/* Central Application Brain Executive Console */}
      {brain && (
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Brain className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h2 className="text-sm font-semibold">Central Application Brain</h2>
                <span className="text-xs font-mono text-zinc-500">
                  · Last tick {formatShortTime(brain.lastTickIso)}
                </span>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
                Executive orchestrator supervising lease hygiene, priority aging, multi-subsystem
                intents, cooperative handoffs, and autonomous failover recovery.
              </p>
            </div>

            {/* Operating Mode Segmented Control */}
            <div className="inline-flex items-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-0.5 shrink-0">
              {(['autonomous', 'supervised', 'observe'] as BrainOperatingMode[]).map((mode) => {
                const active = brain.mode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => void handleSetBrainMode(mode)}
                    disabled={busyAction !== null}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {mode}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Multi-Subsystem Intent Orchestrator */}
            <div className="lg:col-span-7 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Multi-Subsystem Operational Intents
                </h3>
                <span className="text-xs text-zinc-500">
                  Dispatches coordinated plans through the neutral engine
                </span>
              </div>

              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg">
                {brain.intentPresets.map((preset) => (
                  <div
                    key={preset.id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40 transition"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-medium">{preset.title}</div>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        {preset.summary}
                      </p>
                      <div className="text-[11px] font-mono text-zinc-500 pt-0.5">
                        Clients: {preset.involvedClients.join(' · ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleExecuteIntent(preset.id)}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition whitespace-nowrap shrink-0 self-start sm:self-center"
                    >
                      <Play className="w-3 h-3" />
                      {busyAction === `intent:${preset.id}` ? 'Running…' : 'Execute'}
                    </button>
                  </div>
                ))}
              </div>

              {/* Last Intent Step-by-Step Report */}
              {lastIntentReport && (
                <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold">
                      Latest Plan Report · {lastIntentReport.title}
                    </div>
                    <span className="text-[11px] font-mono text-zinc-500">
                      {formatShortTime(lastIntentReport.executedAtIso)}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">{lastIntentReport.summary}</p>
                  {lastIntentReport.steps.length > 0 && (
                    <div className="space-y-1.5">
                      {lastIntentReport.steps.map((step) => (
                        <div
                          key={`${step.stepIndex}-${step.clientId}-${step.targetResourceId}`}
                          className="text-xs font-mono flex flex-wrap items-center gap-x-2 gap-y-0.5 bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded px-2.5 py-1.5"
                        >
                          <span className="text-zinc-400">#{step.stepIndex}</span>
                          <span className={`font-semibold ${outcomeTextColor(step.decision)}`}>
                            {step.decision}
                          </span>
                          <span>{step.clientId}</span>
                          <span className="text-zinc-400">→</span>
                          <span>{step.resolvedResourceId || step.targetResourceId}</span>
                          <span className="text-zinc-500">({step.requiredCapability})</span>
                          <span className="text-zinc-500 font-sans text-[11px] ml-auto">
                            {step.reason}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Column: Pending Recommendations + Enforced Policy Invariants */}
            <div className="lg:col-span-5 space-y-4">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Pending Brain Advisories ({brain.pendingRecommendations.length})
                  </h3>
                  <span className="text-[11px] font-mono text-zinc-500 uppercase">
                    Mode: {brain.mode}
                  </span>
                </div>

                {brain.pendingRecommendations.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 p-4 text-xs text-zinc-500 dark:text-zinc-400">
                    No pending advisories. Run a surge or fault drill to inspect how the Brain
                    coordinates migrations, cooperative handoffs, and recovery proposals.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {brain.pendingRecommendations.map((rec) => (
                      <div
                        key={rec.id}
                        className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-semibold leading-snug">{rec.title}</div>
                          <span className="text-[11px] font-mono uppercase text-amber-600 dark:text-amber-400 shrink-0">
                            {rec.category.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                          {rec.rationale}
                        </p>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => void handleResolveRecommendation(rec.id, 'approve')}
                            disabled={busyAction !== null}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
                          >
                            <Check className="w-3 h-3" />
                            Approve Action
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleResolveRecommendation(rec.id, 'dismiss')}
                            disabled={busyAction !== null}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Active Policy Invariants */}
              <div className="space-y-2">
                <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Enforced Brain Invariants
                </h3>
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg">
                  {brain.activePolicies.map((pol) => (
                    <div key={pol.id} className="p-2.5 flex items-start gap-2.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">{pol.name}</div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
                          {pol.rule}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Equal Peer Clients Selector + 8-Capability Strip */}
      {arbitration && (
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">
                Independent Client Subsystems — Acting Identity Selector
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Select which subsystem client you are acting as when testing allocations, voluntary
                releases, or cooperative handoffs. None of these clients own the engine.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRegisterClient((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Register Client
            </button>
          </div>

          {showRegisterClient && (
            <form
              onSubmit={handleRegisterClientSubmit}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50"
            >
              <input
                type="text"
                placeholder="Client ID (e.g. edge_probe)"
                value={newClientId}
                onChange={(e) => setNewClientId(e.target.value)}
                required
                className="px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
              />
              <input
                type="text"
                placeholder="Display Name"
                value={newClientName}
                onChange={(e) => setNewClientName(e.target.value)}
                required
                className="px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950"
              />
              <input
                type="text"
                placeholder="Subsystem Role"
                value={newClientRole}
                onChange={(e) => setNewClientRole(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950"
              />
              <select
                value={newClientPriority}
                onChange={(e) => setNewClientPriority(e.target.value as PriorityTier)}
                className="px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950"
              >
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    Default: {p}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="flex-1 px-3 py-1.5 text-xs font-medium rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 whitespace-nowrap"
                >
                  Add Client
                </button>
                <button
                  type="button"
                  onClick={() => setShowRegisterClient(false)}
                  className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {arbitration.clients.map((c) => {
              const selected = c.id === actingClientId;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActingClientId(c.id)}
                  className={`text-left p-3.5 rounded-lg border transition ${
                    selected
                      ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : 'border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold truncate">{c.name}</span>
                    <span
                      className={`text-[11px] font-mono uppercase shrink-0 ${
                        selected
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-zinc-400'
                      }`}
                    >
                      {selected ? 'Acting' : c.defaultPriority}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 line-clamp-2">
                    {c.role}
                  </div>
                  <div className="mt-2.5 pt-2 border-t border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                    <span>{c.id}</span>
                    <span>
                      {c.activeLeaseCount} leases · {c.queuedRequestCount} queued
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 8 Capabilities Architecture Grid */}
          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
            <div className="text-xs font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2.5">
              Eight Built-In Arbitration Capabilities
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {arbitration.architecture.capabilities.map((cap) => (
                <div
                  key={cap.index}
                  className="px-3 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">
                      <span className="font-mono text-zinc-400 mr-1.5">{cap.index}</span>
                      {cap.name}
                    </span>
                    <span className="text-[10px] font-mono uppercase text-emerald-600 dark:text-emerald-400">
                      {cap.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5">
                    {cap.responsibility}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Workbench Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-zinc-200 dark:border-zinc-800">
        {(
          [
            { id: 'architecture', label: 'Architecture & URAL v1.0 Contract', icon: ShieldCheck },
            { id: 'registry', label: 'Registry, Ownership & Lifecycle', icon: Layers },
            { id: 'arbitrator', label: 'Conflict Arbitrator & Allocator', icon: GitBranch },
            { id: 'queue_recovery', label: 'Priority Queue & Recovery', icon: HeartPulse },
            { id: 'ledger', label: 'Decision Ledger & Brain Trace', icon: Activity },
          ] as Array<{ id: WorkbenchTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition whitespace-nowrap shrink-0 -mb-px ${
                active
                  ? 'border-emerald-600 dark:border-emerald-400 text-zinc-950 dark:text-zinc-50'
                  : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 0: Platform Architecture Stack & Formal URAL v1.0 Shared Subsystem Contract */}
      {activeTab === 'architecture' && contract && brain && (
        <section className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Layered Architecture Hierarchy Diagram */}
            <div className="lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
              <div>
                <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
                  Platform Architecture Stack
                </div>
                <h2 className="text-sm font-semibold mt-0.5">
                  CAB ↔ URAL v1.0 Separation Blueprint
                </h2>
              </div>

              <div className="space-y-2.5">
                {/* Tier 1: Nexus Control / Omni Control */}
                <div className="rounded-lg bg-slate-900 dark:bg-slate-800 text-white p-4 text-center space-y-1">
                  <div className="text-sm font-semibold tracking-wide">
                    NEXUS CONTROL / OMNI CONTROL
                  </div>
                  <div className="text-xs text-slate-300">
                    Primary product · User interface · Device management
                  </div>
                </div>

                <div className="text-center text-xs font-mono text-zinc-400">↓</div>

                {/* Tier 2: CAB */}
                <div className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/60 p-4 text-center space-y-1">
                  <div className="text-sm font-semibold">CAB — Central Application Brain</div>
                  <div className="text-[11px] font-mono uppercase text-blue-600 dark:text-blue-400">
                    Independent software subsystem · Mode: {brain.mode}
                  </div>
                  <div className="text-xs text-zinc-600 dark:text-zinc-400">
                    System intelligence, orchestration and decision-making — decides{' '}
                    <span className="italic font-medium text-zinc-900 dark:text-zinc-200">
                      what should happen
                    </span>
                  </div>
                </div>

                <div className="text-center text-xs font-mono text-zinc-400">
                  ↓ intents &nbsp;·&nbsp; ↑ {brain.reportedDecisionCount ?? 0} reported decisions
                </div>

                {/* Tier 3: URAL v1.0 */}
                <div className="rounded-lg border-2 border-emerald-600 dark:border-emerald-500 bg-emerald-50/30 dark:bg-emerald-950/20 p-4 text-center space-y-1">
                  <div className="text-sm font-semibold">
                    URAL — Unified Resource Arbitration Layer v{contract.version}
                  </div>
                  <div className="text-[11px] font-mono uppercase text-emerald-700 dark:text-emerald-400">
                    Shared infrastructure · Golden invariant enforced
                  </div>
                  <div className="text-xs text-zinc-600 dark:text-zinc-400">
                    Resource allocation, ownership, scheduling and conflict resolution — determines{' '}
                    <span className="italic font-medium text-zinc-900 dark:text-zinc-200">
                      whether resources can safely be allocated and how
                    </span>
                  </div>
                </div>

                <div className="text-center text-xs font-mono text-zinc-400">↓</div>

                {/* Tier 4: 4 Peer Subsystems */}
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { id: 'powerstage_pro', name: 'PowerStagePro', role: 'Device staging and tools' },
                    { id: 'strata', name: 'Strata', role: 'Transport engine' },
                    { id: 'semantlink', name: 'SemantLink', role: 'Semantic media engine' },
                    { id: 'device_adapters', name: 'Device adapters', role: 'Hardware interfaces' },
                  ].map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => {
                        setActingClientId(sub.id);
                        setActiveTab('arbitrator');
                      }}
                      className={`text-left rounded-lg border p-3 transition ${
                        actingClientId === sub.id
                          ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900/50'
                      }`}
                    >
                      <div className="text-xs font-semibold">{sub.name}</div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">{sub.role}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* URAL v1.0 Formal 7-Clause Shared Subsystem Contract */}
            <div className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    Shared Subsystem Contract · GET /api/v1/arbitration/contract
                  </div>
                  <h2 className="text-sm font-semibold mt-0.5">
                    {contract.specName} (v{contract.version})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard
                      ?.writeText(JSON.stringify(contract, null, 2))
                      .catch(() => {});
                    setCopiedContract(true);
                    window.setTimeout(() => setCopiedContract(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0"
                >
                  {copiedContract ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedContract ? 'Copied JSON' : 'Copy Contract JSON'}
                </button>
              </div>

              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg">
                {contract.clauses.map((clause) => (
                  <div key={clause.id} className="p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="text-xs font-semibold">
                        <span className="font-mono text-zinc-400 mr-1.5">{clause.index}</span>
                        {clause.title}
                      </div>
                      <span className="text-[11px] font-mono text-zinc-500">
                        {clause.endpoints[0]}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      {clause.summary}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Client Permission Matrix (Clause 05) + Live CAB Decision Intake (Clause 07) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3">
              <div>
                <h3 className="text-sm font-semibold">
                  Clause 05 · Subsystem Priority &amp; Permission Matrix
                </h3>
                <p className="text-xs text-zinc-500">
                  Enforced live by URAL v1.0 on every dry-run evaluation and allocation request.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[11px] font-mono uppercase text-zinc-500">
                      <th className="py-2 pr-3 font-medium">Client</th>
                      <th className="py-2 pr-3 font-medium">Default</th>
                      <th className="py-2 pr-3 font-medium">Allowed Priorities</th>
                      <th className="py-2 pr-3 font-medium">Register / Fault</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                    {contract.clientPermissionMatrix.map((row) => (
                      <tr key={row.clientId}>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium">{row.name}</div>
                          <div className="font-mono text-[11px] text-zinc-500">{row.clientId}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono uppercase">{row.defaultPriority}</td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
                          {row.allowedPriorities.join(', ')}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">
                          {row.canRegisterResources ? 'register' : 'no-register'} ·{' '}
                          {row.canReportFaults ? 'faults' : 'no-faults'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">
                    Clause 07 · Live URAL → CAB Decision Feed
                  </h3>
                  <p className="text-xs text-zinc-500">
                    Every URAL decision is automatically reported to CAB.
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {brain.reportedDecisionCount ?? 0} reported
                </span>
              </div>

              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg max-h-[260px] overflow-y-auto">
                {(brain.reportedDecisions || []).slice(0, 12).map((dec) => (
                  <div key={dec.id} className="p-2.5 space-y-0.5">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span>
                        <span className={`font-semibold ${outcomeTextColor(dec.eventType)}`}>
                          {dec.eventType}
                        </span>{' '}
                        {dec.clientId} → {dec.resolvedResourceId || dec.resourceId}
                      </span>
                      <span className="text-zinc-400">{formatShortTime(dec.timestampIso)}</span>
                    </div>
                    <div className="text-[11px] text-zinc-600 dark:text-zinc-400 line-clamp-2">
                      {dec.summary}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB 1: Registry, Ownership & Lifecycle */}
      {activeTab === 'registry' && arbitration && (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">
                Resource Registry, Active Ownership &amp; Lifecycle Controls
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Inspect every registered physical/logical resource, its capabilities, active leases
                (with strict owner-only release &amp; cooperative handoff), and lifecycle state.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRegisterResource((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-50 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Register Resource
            </button>
          </div>

          {showRegisterResource && (
            <form
              onSubmit={handleRegisterResourceSubmit}
              className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-4 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Resource ID (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="usb-adb-port-03"
                    value={newResId}
                    onChange={(e) => setNewResId(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Resource Name *
                  </label>
                  <input
                    type="text"
                    placeholder="Bench C USB-C Hub Port 3"
                    value={newResName}
                    onChange={(e) => setNewResName(e.target.value)}
                    required
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">Kind</label>
                  <select
                    value={newResKind}
                    onChange={(e) => setNewResKind(e.target.value as ResourceKind)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                  >
                    {RESOURCE_KIND_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">Zone</label>
                  <input
                    type="text"
                    value={newResZone}
                    onChange={(e) => setNewResZone(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Capabilities (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={newResCaps}
                    onChange={(e) => setNewResCaps(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Exclusive-Only Capabilities
                  </label>
                  <input
                    type="text"
                    value={newResExclCaps}
                    onChange={(e) => setNewResExclCaps(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                  />
                </div>
                <div className="flex items-end gap-3">
                  <div className="w-28">
                    <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                      Max Shared
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={newResMaxShared}
                      onChange={(e) => setNewResMaxShared(Number(e.target.value) || 1)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs pb-2">
                    <input
                      type="checkbox"
                      checked={newResMigratable}
                      onChange={(e) => setNewResMigratable(e.target.checked)}
                    />
                    Migratable
                  </label>
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="ml-auto px-3 py-1.5 text-xs font-medium rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 whitespace-nowrap shrink-0"
                  >
                    Save Resource
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="space-y-3">
            {arbitration.resources.map((res) => {
              const resLeases = arbitration.leases.filter((l) => l.resourceId === res.id);
              const resQueued = arbitration.queue.filter((q) => q.targetResourceId === res.id);
              return (
                <div
                  key={res.id}
                  className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 space-y-3"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-sm font-semibold">{res.name}</span>
                        <span className="text-xs font-mono text-zinc-500">{res.id}</span>
                        <span className="text-zinc-300 dark:text-zinc-700">·</span>
                        <span className={`text-xs font-mono uppercase font-semibold ${lifecycleTextColor(res.lifecycleState)}`}>
                          {res.lifecycleState}
                        </span>
                        <span className="text-zinc-300 dark:text-zinc-700">·</span>
                        <span className="text-xs font-mono tabular-nums text-zinc-500">
                          Health {res.healthScore}%
                        </span>
                        <span className="text-zinc-300 dark:text-zinc-700">·</span>
                        <span className="text-xs text-zinc-500">
                          {res.zone} · max {res.maxConcurrentShared} shared ·{' '}
                          {res.supportsMigration ? 'migratable' : 'pinned'}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-zinc-600 dark:text-zinc-400">
                        Capabilities: {res.capabilities.join(', ')}
                        {res.exclusiveCapabilities.length > 0 && (
                          <span className="text-zinc-400">
                            {' '}
                            (exclusive: {res.exclusiveCapabilities.join(', ')})
                          </span>
                        )}
                      </div>
                      {res.faultReason && (
                        <div className="text-xs text-rose-600 dark:text-rose-400">
                          Fault reason: {res.faultReason}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        aria-label={`Lifecycle state for ${res.id}`}
                        value={res.lifecycleState}
                        onChange={(e) =>
                          void handleLifecycleChange(res.id, e.target.value as ResourceLifecycleState)
                        }
                        disabled={busyAction !== null}
                        className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900"
                      >
                        <option value={res.lifecycleState}>{res.lifecycleState}</option>
                        {LIFECYCLE_OPTIONS.filter((st) => st !== res.lifecycleState).map((st) => (
                          <option key={st} value={st}>
                            Set → {st}
                          </option>
                        ))}
                      </select>

                      {res.lifecycleState === 'faulted' || res.lifecycleState === 'degraded' || res.lifecycleState === 'offline' ? (
                        <button
                          type="button"
                          onClick={() => void handleRecoverResource(res.id)}
                          disabled={busyAction !== null}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
                        >
                          <Wrench className="w-3.5 h-3.5" />
                          Restore
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleTriggerFault(res.id)}
                          disabled={busyAction !== null}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap shrink-0"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          Fault Drill
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setTargetResourceId(res.id);
                          setRequiredCapability(res.capabilities[0] || '');
                          setActiveTab('arbitrator');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0"
                      >
                        Request
                      </button>
                    </div>
                  </div>

                  {/* Active Leases Table for this Resource */}
                  {resLeases.length > 0 ? (
                    <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-2">
                      <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
                        Active Ownership Leases ({resLeases.length})
                        {resQueued.length > 0 && ` · ${resQueued.length} waiting in queue`}
                      </div>
                      <div className="space-y-2">
                        {resLeases.map((lease) => {
                          const isOwner = lease.ownerClientId === actingClientId;
                          return (
                            <div
                              key={lease.leaseId}
                              className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 px-3 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5"
                            >
                              <div className="space-y-0.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                  <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                                    {lease.ownerClientId}
                                  </span>
                                  <span className="text-zinc-400">·</span>
                                  <span className="font-mono text-zinc-600 dark:text-zinc-300">
                                    {lease.requestedCapability}
                                  </span>
                                  <span className="text-zinc-400">·</span>
                                  <span className="font-mono uppercase text-[11px] text-zinc-500">
                                    {lease.accessMode} · {lease.priority}
                                  </span>
                                  <span className="text-zinc-400">·</span>
                                  <span className="font-mono tabular-nums text-[11px] text-zinc-500">
                                    TTL {formatTtlRemaining(lease.expiresAtIso)}
                                  </span>
                                </div>
                                <div className="text-xs text-zinc-600 dark:text-zinc-400 truncate">
                                  {lease.workloadLabel}{' '}
                                  <span className="font-mono text-[11px] text-zinc-400">
                                    ({lease.leaseId})
                                  </span>
                                </div>
                                {lease.handoffRequestedBy && (
                                  <div className="text-xs text-amber-700 dark:text-amber-400 pt-0.5">
                                    Cooperative handoff requested by{' '}
                                    <span className="font-mono font-semibold">
                                      {lease.handoffRequestedBy.clientId}
                                    </span>{' '}
                                    ({lease.handoffRequestedBy.priority}): {lease.handoffRequestedBy.reason}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {isOwner ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleHeartbeatLease(lease.leaseId, lease.ownerClientId)
                                      }
                                      disabled={busyAction !== null}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                                    >
                                      <Clock className="w-3 h-3" />
                                      Extend
                                    </button>
                                    {lease.handoffRequestedBy && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleApproveHandoff(lease.leaseId, lease.ownerClientId)
                                        }
                                        disabled={busyAction !== null}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-amber-600 hover:bg-amber-700 text-white whitespace-nowrap shrink-0"
                                      >
                                        <ArrowRightLeft className="w-3 h-3" />
                                        Approve Handoff
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleReleaseLease(lease.leaseId, lease.ownerClientId)
                                      }
                                      disabled={busyAction !== null}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                                    >
                                      Release
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setActingClientId(lease.ownerClientId)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 whitespace-nowrap shrink-0"
                                    title="Golden Invariant: only the owning subsystem may release or hand off this lease"
                                  >
                                    <Shield className="w-3 h-3" />
                                    Owned by {lease.ownerClientId} (Switch to Act)
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="border-t border-zinc-200/70 dark:border-zinc-800/70 pt-2.5 text-xs text-zinc-500">
                      No active leases — ready for immediate allocation.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* TAB 2: Conflict Arbitrator & Allocation Engine */}
      {activeTab === 'arbitrator' && arbitration && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold">
                Conflict Detector &amp; Allocation Request Composer
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
                Dry-run any cross-subsystem request first to see how the arbitration layer resolves
                incompatibilities without ever preempting an active owner.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Requesting Client Subsystem
                </label>
                <select
                  value={actingClientId}
                  onChange={(e) => setActingClientId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
                >
                  {arbitration.clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.id})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Target Resource
                </label>
                <select
                  value={targetResourceId}
                  onChange={(e) => setTargetResourceId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
                >
                  {arbitration.resources.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id} — {r.name} [{r.lifecycleState}]
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Required Capability
                </label>
                <select
                  value={requiredCapability}
                  onChange={(e) => setRequiredCapability(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
                >
                  {(selectedResource?.capabilities || []).map((cap) => (
                    <option key={cap} value={cap}>
                      {cap}
                      {selectedResource?.exclusiveCapabilities.includes(cap) ? ' (exclusive)' : ''}
                    </option>
                  ))}
                  <option value="unsupported_probe_cap">
                    unsupported_probe_cap (test capability rejection)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Priority Tier
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as PriorityTier)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
                >
                  {PRIORITY_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                Access Mode
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {ACCESS_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setAccessMode(opt.value)}
                    className={`text-left p-2.5 rounded-lg border transition ${
                      accessMode === opt.value
                        ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                        : 'border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">{opt.hint}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Workload Description
                </label>
                <input
                  type="text"
                  value={workloadLabel}
                  onChange={(e) => setWorkloadLabel(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Lease TTL (sec)
                </label>
                <input
                  type="number"
                  min={30}
                  max={7200}
                  value={ttlSeconds}
                  onChange={(e) => setTtlSeconds(Number(e.target.value) || 600)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-1 text-xs">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={allowMigration}
                  onChange={(e) => setAllowMigration(e.target.checked)}
                />
                Allow Migration to equivalent healthy sibling
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={allowQueue}
                  onChange={(e) => setAllowQueue(e.target.checked)}
                />
                Allow Priority Queuing + Cooperative Handoff advisory
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => void handleDryRunEvaluate()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
              >
                <Cpu className="w-3.5 h-3.5" />
                Dry-Run Evaluate
              </button>
              <button
                type="button"
                onClick={() => void handleAllocate()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
              >
                <Zap className="w-3.5 h-3.5" />
                Execute Allocation
              </button>
            </div>
          </div>

          {/* Evaluation Output Panel */}
          <div className="lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Deterministic Arbitration Verdict</h2>
              <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                NEVER_STEAL_ENFORCED
              </span>
            </div>

            {!dryRunResult ? (
              <div className="rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 p-6 text-xs text-zinc-500 text-center">
                Click <span className="font-medium text-zinc-800 dark:text-zinc-200">Dry-Run Evaluate</span>{' '}
                or <span className="font-medium text-zinc-800 dark:text-zinc-200">Execute Allocation</span>{' '}
                to inspect the Conflict Detector decision, migration candidates, and queue position.
              </div>
            ) : (
              <div className="space-y-3.5">
                <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-4 space-y-1.5">
                  <div className="text-[11px] font-mono uppercase text-zinc-500">Decision</div>
                  <div className={`text-2xl font-bold font-mono ${outcomeTextColor(dryRunResult.decision)}`}>
                    {dryRunResult.decision}
                  </div>
                  <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    {dryRunResult.reason}
                  </p>
                </div>

                <dl className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
                    <dt className="text-zinc-500">Target Resource</dt>
                    <dd className="font-mono font-medium mt-0.5">{dryRunResult.targetResourceId}</dd>
                  </div>
                  <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
                    <dt className="text-zinc-500">Resolved Target</dt>
                    <dd className="font-mono font-medium mt-0.5">
                      {dryRunResult.resolvedResourceId || '—'}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
                    <dt className="text-zinc-500">Current Owners</dt>
                    <dd className="font-mono mt-0.5">
                      {dryRunResult.currentOwners.length > 0
                        ? dryRunResult.currentOwners.join(', ')
                        : 'None'}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
                    <dt className="text-zinc-500">Migration Candidates</dt>
                    <dd className="font-mono mt-0.5">
                      {dryRunResult.migrationCandidates.length > 0
                        ? dryRunResult.migrationCandidates.join(', ')
                        : 'None'}
                    </dd>
                  </div>
                </dl>

                {dryRunResult.conflictCodes.length > 0 && (
                  <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
                    <div className="text-[11px] font-mono uppercase text-zinc-500 mb-1">
                      Conflict Codes
                    </div>
                    <div className="text-xs font-mono text-zinc-700 dark:text-zinc-300">
                      {dryRunResult.conflictCodes.join(' · ')}
                    </div>
                  </div>
                )}

                {typeof dryRunResult.estimatedQueuePosition === 'number' && (
                  <div className="text-xs font-mono text-amber-600 dark:text-amber-400">
                    Estimated Priority Queue Position: #{dryRunResult.estimatedQueuePosition}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: Priority Queue & Recovery Coordinator */}
      {activeTab === 'queue_recovery' && arbitration && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Priority Scheduler Queue */}
          <div className="lg:col-span-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold">Priority Scheduler Queue</h2>
                <p className="text-xs text-zinc-500">
                  Ordered by tier weight + starvation-prevention wait aging.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                {arbitration.queue.length} waiting
              </span>
            </div>

            {arbitration.queue.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 p-6 text-xs text-zinc-500 text-center">
                Priority queue is empty. Submit a conflicting exclusive request (or run the Nexus
                Control Fleet Surge intent) to observe non-preemptive queuing and aging.
              </div>
            ) : (
              <div className="space-y-2.5">
                {arbitration.queue.map((q, idx) => (
                  <div
                    key={q.requestId}
                    className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-x-2 text-xs">
                        <span className="font-mono font-semibold text-zinc-400">#{idx + 1}</span>
                        <span className="font-mono font-semibold">{q.clientId}</span>
                        <span className="text-zinc-400">→</span>
                        <span className="font-mono">{q.targetResourceId}</span>
                        <span className="text-zinc-400">·</span>
                        <span className="font-mono uppercase text-amber-600 dark:text-amber-400">
                          {q.priority} ({q.effectiveScore})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCancelQueueItem(q.requestId)}
                        disabled={busyAction !== null}
                        className="p-1 text-zinc-400 hover:text-rose-600 transition shrink-0"
                        aria-label={`Cancel queued request ${q.requestId}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-xs text-zinc-700 dark:text-zinc-300">
                      {q.workloadLabel}{' '}
                      <span className="font-mono text-[11px] text-zinc-500">
                        ({q.requiredCapability} · {q.accessMode})
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {q.conflictSummary} · Enqueued {formatShortTime(q.enqueuedAtIso)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recovery Coordinator Incidents */}
          <div className="lg:col-span-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold">Recovery Coordinator Incidents</h2>
                <p className="text-xs text-zinc-500">
                  Automatic quarantine, healthy sibling reassignment, and restore verification.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                {arbitration.recoveryIncidents.length} recorded
              </span>
            </div>

            {arbitration.recoveryIncidents.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 p-6 text-xs text-zinc-500 text-center">
                No fault incidents recorded. Trigger a <span className="font-medium">Fault Drill</span>{' '}
                on any active resource or run the <span className="font-medium">Controlled Fault &amp; Recovery Failover Drill</span>{' '}
                intent above.
              </div>
            ) : (
              <div className="space-y-2.5">
                {arbitration.recoveryIncidents.map((inc) => (
                  <div
                    key={inc.id}
                    className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-semibold">{inc.resourceId}</span>
                        <span className="text-zinc-400">·</span>
                        <span
                          className={`font-mono uppercase font-semibold ${
                            inc.status === 'recovered'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : inc.status === 'reassigned'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {inc.status.replace('_', ' ')}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-zinc-500">
                        {formatShortTime(inc.detectedAtIso)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">{inc.reason}</p>
                    <div className="text-[11px] font-mono tabular-nums text-zinc-500">
                      Displaced: {inc.displacedLeases} · Migrated: {inc.migratedLeases} · Requeued:{' '}
                      {inc.requeuedWorkloads}
                    </div>
                    {inc.actionsTaken.length > 0 && (
                      <ul className="space-y-1 text-[11px] text-zinc-600 dark:text-zinc-400 pt-1 border-t border-zinc-100 dark:border-zinc-800">
                        {inc.actionsTaken.map((act, i) => (
                          <li key={i} className="font-mono">
                            → {act}
                          </li>
                        ))}
                      </ul>
                    )}
                    {inc.status !== 'recovered' && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => void handleRecoverResource(inc.resourceId)}
                          disabled={busyAction !== null}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
                        >
                          <Wrench className="w-3 h-3" />
                          Restore {inc.resourceId}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 4: Decision Ledger & Brain Reasoning Trace */}
      {activeTab === 'ledger' && arbitration && brain && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Arbitration Decisions Ledger */}
          <div className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Arbitration Decision Ledger</h2>
              <select
                value={ledgerFilter}
                onChange={(e) => setLedgerFilter(e.target.value)}
                className="px-2.5 py-1 text-xs font-mono rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900"
              >
                <option value="ALL">All Events ({arbitration.decisions.length})</option>
                {['GRANT', 'SHARE', 'MIGRATE', 'QUEUE', 'REJECT', 'RELEASE', 'HANDOFF', 'FAULT', 'RECOVER', 'LIFECYCLE'].map(
                  (ev) => (
                    <option key={ev} value={ev}>
                      {ev}
                    </option>
                  )
                )}
              </select>
            </div>

            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg max-h-[540px] overflow-y-auto">
              {filteredDecisions.length === 0 ? (
                <div className="p-6 text-xs text-zinc-500 text-center">
                  No decisions match the selected filter.
                </div>
              ) : (
                filteredDecisions.map((d) => (
                  <div key={d.id} className="p-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span className={`font-semibold ${outcomeTextColor(d.eventType)}`}>
                          {d.eventType}
                        </span>
                        <span>{d.clientId}</span>
                        <span className="text-zinc-400">→</span>
                        <span>{d.resolvedResourceId || d.resourceId}</span>
                        {d.capability && <span className="text-zinc-500">({d.capability})</span>}
                      </div>
                      <span className="text-[11px] text-zinc-400">
                        {formatShortTime(d.timestampIso)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">{d.summary}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Central Brain Reasoning Trace */}
          <div className="lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Central Brain Reasoning Trace</h2>
              <span className="text-[11px] font-mono text-zinc-500">
                {brain.reasoningTrace.length} entries
              </span>
            </div>

            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg max-h-[540px] overflow-y-auto">
              {brain.reasoningTrace.map((entry) => (
                <div key={entry.id} className="p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="uppercase text-zinc-500">
                      {entry.phase} · {entry.mode}
                    </span>
                    <span className="text-zinc-400">{formatShortTime(entry.timestampIso)}</span>
                  </div>
                  <div className="text-xs font-medium">{entry.summary}</div>
                  {entry.details.length > 0 && (
                    <ul className="space-y-0.5 text-[11px] text-zinc-600 dark:text-zinc-400">
                      {entry.details.map((line, i) => (
                        <li key={i}>• {line}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
};

export default ResourceArbitrationHub;
