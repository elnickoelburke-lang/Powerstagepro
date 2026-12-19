/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Single Stream Central Brain
 *
 * Cognitive orchestration layer sitting atop `unifiedSystemStream`.
 * Continuously senses all L1–L7 events across hardware, host, and wireless planes;
 * correlates cascading errors to their lowest-layer root cause; scores per-plane
 * health; routes plain-English or prefixed intents; and dispatches closed-loop
 * remediation directly back onto the single stream.
 */

import {
  unifiedSystemStream,
  type OsiLayerNum,
  type SystemStreamEvent,
  type UnifiedStreamPlane,
} from './unifiedSystemStream';
import {
  getVerifiedLiveChannels,
  unifiedConsoleBridge,
} from './unifiedConsoleBridge';
import { resolveConnectionProblems } from './connectionHistory';
import { setPreferredTransport } from './hardwareAdbBridge';
import { geminiForeman } from './geminiForemanService';
import { internalCentralBrainRuntime } from './internalCentralBrainRuntime';
import {
  buildAppCompatSdbAuditCommand,
  buildDseTestSigningCommand,
  buildEnvironmentPathAuditCommand,
  buildKnownDllsAuditCommand,
  buildUacAutoElevateManifestAuditCommand,
  buildWow64SubsystemAuditCommand,
} from './windowsHostShortcuts';
import { buildWindowsUacAuditCommand } from './osPermissionProvisioner';

export type BrainPosture = 'OPTIMAL' | 'STANDBY' | 'DEGRADED' | 'INCIDENT';

export type BrainActionId =
  | 'PROBE_BRIDGES'
  | 'SWITCH_AUTO_TRANSPORT'
  | 'RUN_DIAGNOSTICS'
  | 'AUDIT_WIN_POSTURE'
  | 'ESCALATE_FOREMAN'
  | 'MITIGATE_INCIDENTS'
  | 'CLEAR_NOISE';

export interface BrainOsiLayerHealth {
  layer: OsiLayerNum;
  code: string;
  name: string;
  total: number;
  okCount: number;
  warnCount: number;
  errorCount: number;
  avgDurationMs: number;
  status: 'healthy' | 'warn' | 'error' | 'idle';
}

export interface BrainPlaneSummary {
  plane: string;
  total: number;
  okCount: number;
  issueCount: number;
  avgLatencyMs: number;
  status: 'healthy' | 'warn' | 'error';
}

export interface StreamBrainIncident {
  id: string;
  signature: string;
  rootOsiLayer: OsiLayerNum;
  affectedPlanes: UnifiedStreamPlane[];
  title: string;
  rootCause: string;
  remediation: string;
  confidence: number;
  occurrences: number;
  status: 'active' | 'mitigated';
  recommendedActionId: BrainActionId;
  recommendedLabel: string;
  firstSeenIso: string;
  lastSeenIso: string;
}

export interface BrainDecisionRecord {
  id: string;
  timestampIso: string;
  trigger: 'stream_correlation' | 'intent_router' | 'auto_heal' | 'user_action';
  intent: string;
  verdict: string;
  actionId?: BrainActionId;
  ok: boolean;
  durationMs: number;
}

export interface SingleStreamBrainSnapshot {
  updatedAtIso: string;
  posture: BrainPosture;
  healthScore: number;
  headline: string;
  rootBottleneckLayer: OsiLayerNum | null;
  totalEventsAnalyzed: number;
  eventsLast60s: number;
  p95LatencyMs: number;
  noiseSuppressedCount: number;
  activeIncidentCount: number;
  autoRemediateEnabled: boolean;
  osiMatrix: BrainOsiLayerHealth[];
  planeSummaries: BrainPlaneSummary[];
  incidents: StreamBrainIncident[];
  decisions: BrainDecisionRecord[];
  recommendedAction: {
    actionId: BrainActionId;
    label: string;
    reason: string;
  };
}

type BrainListener = (snapshot: SingleStreamBrainSnapshot) => void;

const OSI_NAMES: Record<OsiLayerNum, string> = {
  1: 'Physical',
  2: 'Data Link',
  3: 'Network',
  4: 'Transport',
  5: 'Session',
  6: 'Presentation',
  7: 'Application',
};

const STANDBY_NOISE_PATTERNS = [
  /unable to reach http:\/\/(127\.0\.0\.1|localhost):(8765|8766)/i,
  /blocks plain http.*mixed content/i,
  /blocks unencrypted ws:\/\/.*mixed content/i,
  /workstation host bridge.*is offline/i,
  /host companion offline/i,
  /host bridge offline/i,
  /does not have host 'adb'/i,
  /no usb\/wi-fi adb phone/i,
  /hardware required:/i,
  /\[usb \/ loopback adb required\]/i,
  /\[fastboot transport offline\]/i,
  /\[apple ios usbmuxd required\]/i,
  /\[webserial com required\]/i,
  /switchboard room is offline/i,
  /no device agent or pocket controller/i,
  /hotspot tcp routing requires an active host bridge/i,
  /no live hardware targets discovered/i,
  /no live usb, host bridge, or wireless target connected/i,
  /no webhid device selected/i,
  /no device selected/i,
  /\(armed\)/i,
  /prepayment credits/i,
  /awaiting usb\/wireless/i,
  /no physical usb device/i,
  /standby/i,
];

function isExpectedStandbyNoise(ev: SystemStreamEvent): boolean {
  const hay = `${ev.action} ${ev.output} ${ev.sourceTool}`;
  if (ev.ok) return false;
  if (ev.level === 'info') return true;
  if (
    (ev.plane === 'host' || ev.plane === 'app') &&
    (/probe|health|status/i.test(ev.action) || /failed to fetch|host bridge unreachable/i.test(ev.output))
  ) {
    return true;
  }
  return STANDBY_NOISE_PATTERNS.some((rx) => rx.test(hay));
}

function classifyIncidentRule(ev: SystemStreamEvent): {
  signature: string;
  rootOsiLayer: OsiLayerNum;
  title: string;
  rootCause: string;
  remediation: string;
  confidence: number;
  recommendedActionId: BrainActionId;
  recommendedLabel: string;
} {
  const hay = `${ev.plane} ${ev.action} ${ev.output} ${ev.errorName || ''}`.toLowerCase();

  if (
    hay.includes('unable to claim') ||
    hay.includes('securityerror') ||
    hay.includes('winusb') ||
    hay.includes('permissions-policy') ||
    (ev.osiLayer <= 2 && hay.includes('usb'))
  ) {
    return {
      signature: 'L2_USB_INTERFACE_LOCK',
      rootOsiLayer: 2,
      title: 'USB Interface Claim / Driver Lock',
      rootCause:
        'Another host process (desktop adb server or OEM daemon) or browser frame policy holds the USB interface.',
      remediation:
        'Switch ADB transport to Auto or release conflicting host USB handles via Diagnostics.',
      confidence: 94,
      recommendedActionId: 'SWITCH_AUTO_TRANSPORT',
      recommendedLabel: 'Switch Transport to Auto',
    };
  }

  if (
    hay.includes('unauthorized') ||
    hay.includes('rsa') ||
    hay.includes('debugging')
  ) {
    return {
      signature: 'L5_ADB_RSA_AUTH',
      rootOsiLayer: 5,
      title: 'ADB RSA Session Authorization Pending',
      rootCause:
        'Device USB debugging key handshake has not been confirmed on the target screen.',
      remediation:
        'Accept the RSA debugging prompt on the device and re-probe bridges.',
      confidence: 92,
      recommendedActionId: 'PROBE_BRIDGES',
      recommendedLabel: 'Re-Probe Bridges',
    };
  }

  if (
    hay.includes('access is denied') ||
    hay.includes('elevation') ||
    hay.includes('uac') ||
    hay.includes('testsigning') ||
    hay.includes('runas')
  ) {
    return {
      signature: 'L7_HOST_PRIVILEGE_REQUIRED',
      rootOsiLayer: 7,
      title: 'Workstation Privilege / UAC Policy Check Needed',
      rootCause:
        'Requested host inspection or BCD modification requires elevated Administrator context.',
      remediation:
        'Run the Workstation Windows Posture Audit to inspect UAC Integrity and Driver Signing state.',
      confidence: 90,
      recommendedActionId: 'AUDIT_WIN_POSTURE',
      recommendedLabel: 'Audit Windows Posture',
    };
  }

  if (
    hay.includes("does not have host 'adb'") ||
    hay.includes('workstation host bridge') ||
    hay.includes('hardware required:') ||
    hay.includes('host companion offline')
  ) {
    return {
      signature: 'L7_BRIDGE_OR_USB_REQUIRED',
      rootOsiLayer: 7,
      title: 'Target Hardware / Host Bridge Required',
      rootCause:
        'Command requires a paired USB handset, On-Device APK, or running Workstation/Termux Host Bridge.',
      remediation:
        'Connect USB OTG, open Termux Host Bridge (:8765), or join a Switchboard room.',
      confidence: 92,
      recommendedActionId: 'PROBE_BRIDGES',
      recommendedLabel: 'Probe All Bridges',
    };
  }

  if (
    ev.plane === 'udp' ||
    ev.plane === 'quic' ||
    ev.plane === 'sctp' ||
    ev.plane === 'dccp' ||
    ev.plane === 'switchboard' ||
    ev.plane === 'hotspot' ||
    hay.includes('econnrefused') ||
    hay.includes('timed out') ||
    hay.includes('socket')
  ) {
    return {
      signature: 'L4_TRANSPORT_UNREACHABLE',
      rootOsiLayer: 4,
      title: 'IP / Socket Transport Unreachable',
      rootCause:
        'Target listener port (Switchboard WSS, Hotspot TCP, or RFC transport socket) did not respond.',
      remediation:
        'Re-probe live channels or verify the companion listener on the target network.',
      confidence: 88,
      recommendedActionId: 'PROBE_BRIDGES',
      recommendedLabel: 'Probe All Bridges',
    };
  }

  return {
    signature: `L${ev.osiLayer}_${ev.plane.toUpperCase()}_ANOMALY`,
    rootOsiLayer: ev.osiLayer,
    title: `${ev.plane.toUpperCase()} L${ev.osiLayer} Execution Anomaly`,
    rootCause: ev.output.slice(0, 180) || ev.action,
    remediation:
      'Run full L1–L7 Verification Suite or escalate diagnostics to the Foreman analyzer.',
    confidence: 78,
    recommendedActionId: 'RUN_DIAGNOSTICS',
    recommendedLabel: 'Run Diagnostics Suite',
  };
}

class SingleStreamBrainEngine {
  private listeners = new Set<BrainListener>();
  private initialized = false;
  private autoRemediateEnabled = true;
  private mitigatedSignatures = new Set<string>();
  private decisions: BrainDecisionRecord[] = [];
  private cached: SingleStreamBrainSnapshot;

  constructor() {
    this.cached = this.computeSnapshot([]);
  }

  private ensureInit(): void {
    if (this.initialized) return;
    this.initialized = true;
    internalCentralBrainRuntime.boot();
    unifiedSystemStream.subscribe((events) => {
      this.cached = this.computeSnapshot(events);
      this.emit();
    });
  }

  public getSnapshot(): SingleStreamBrainSnapshot {
    this.ensureInit();
    return this.cached;
  }

  public subscribe(listener: BrainListener): () => void {
    this.ensureInit();
    this.listeners.add(listener);
    listener(this.cached);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setAutoRemediateEnabled(enabled: boolean): void {
    this.autoRemediateEnabled = enabled;
    this.recordDecision({
      trigger: 'user_action',
      intent: `Auto-remediation ${enabled ? 'enabled' : 'paused'}`,
      verdict: enabled
        ? 'Central Brain armed to auto-heal eligible transport anomalies'
        : 'Central Brain switched to advisory mode',
      ok: true,
      durationMs: 1,
    });
    this.cached = this.computeSnapshot(unifiedSystemStream.getEvents());
    this.emit();
  }

  public mitigateAllIncidents(): void {
    for (const inc of this.cached.incidents) {
      this.mitigatedSignatures.add(inc.signature);
    }
    resolveConnectionProblems();
    this.recordDecision({
      trigger: 'user_action',
      intent: 'Acknowledge & mitigate correlated incidents',
      verdict: `Marked ${this.cached.incidents.length} correlated incident cluster(s) as mitigated.`,
      actionId: 'MITIGATE_INCIDENTS',
      ok: true,
      durationMs: 1,
    });
    this.cached = this.computeSnapshot(unifiedSystemStream.getEvents());
    this.emit();
  }

  public clearSuppressedStreamNoise(): void {
    this.mitigateAllIncidents();
    resolveConnectionProblems();
    unifiedSystemStream.clear();
    this.recordDecision({
      trigger: 'user_action',
      intent: 'Reset & clear noisy stream history',
      verdict: 'Cleared stream ring buffer and reset correlated incident baseline.',
      actionId: 'CLEAR_NOISE',
      ok: true,
      durationMs: 1,
    });
  }

  private recordDecision(
    input: Omit<BrainDecisionRecord, 'id' | 'timestampIso'>
  ): BrainDecisionRecord {
    const rec: BrainDecisionRecord = {
      id: `bd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestampIso: new Date().toISOString(),
      ...input,
    };
    this.decisions = [rec, ...this.decisions].slice(0, 20);
    return rec;
  }

  private computeSnapshot(events: SystemStreamEvent[]): SingleStreamBrainSnapshot {
    const now = Date.now();
    const osiBuckets = new Map<
      OsiLayerNum,
      { total: number; ok: number; warn: number; err: number; sumDur: number }
    >();
    for (let i = 1 as OsiLayerNum; i <= 7; i = (i + 1) as OsiLayerNum) {
      osiBuckets.set(i, { total: 0, ok: 0, warn: 0, err: 0, sumDur: 0 });
    }

    const planeBuckets = new Map<
      string,
      { total: number; ok: number; issues: number; sumDur: number }
    >();
    const incidentMap = new Map<string, StreamBrainIncident>();

    let noiseSuppressedCount = 0;
    let eventsLast60s = 0;
    const durations: number[] = [];

    for (const ev of events) {
      if (now - ev.timestamp <= 60_000) {
        eventsLast60s += 1;
      }
      if (typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs)) {
        durations.push(ev.durationMs);
      }

      const suppressed = isExpectedStandbyNoise(ev);
      if (suppressed) {
        noiseSuppressedCount += 1;
      }

      const osiBucket = osiBuckets.get(ev.osiLayer) || {
        total: 0,
        ok: 0,
        warn: 0,
        err: 0,
        sumDur: 0,
      };
      osiBucket.total += 1;
      osiBucket.sumDur += ev.durationMs || 1;
      if (ev.ok || suppressed || ev.level === 'info') {
        osiBucket.ok += 1;
      } else if (ev.level === 'warn') {
        osiBucket.warn += 1;
      } else {
        osiBucket.err += 1;
      }
      osiBuckets.set(ev.osiLayer, osiBucket);

      const pBucket = planeBuckets.get(ev.plane) || {
        total: 0,
        ok: 0,
        issues: 0,
        sumDur: 0,
      };
      pBucket.total += 1;
      pBucket.sumDur += ev.durationMs || 1;
      if (ev.ok || suppressed || ev.level === 'info') {
        pBucket.ok += 1;
      } else {
        pBucket.issues += 1;
      }
      planeBuckets.set(ev.plane, pBucket);

      if (!ev.ok && !suppressed && ev.level !== 'info') {
        const rule = classifyIncidentRule(ev);
        const existing = incidentMap.get(rule.signature);
        if (existing) {
          existing.occurrences += ev.repeatCount || 1;
          if (!existing.affectedPlanes.includes(ev.plane)) {
            existing.affectedPlanes.push(ev.plane);
          }
          if (ev.timestampIso > existing.lastSeenIso) {
            existing.lastSeenIso = ev.timestampIso;
          }
          if (ev.timestampIso < existing.firstSeenIso) {
            existing.firstSeenIso = ev.timestampIso;
          }
        } else {
          incidentMap.set(rule.signature, {
            id: `inc_${rule.signature}`,
            signature: rule.signature,
            rootOsiLayer: rule.rootOsiLayer,
            affectedPlanes: [ev.plane],
            title: rule.title,
            rootCause: rule.rootCause,
            remediation: rule.remediation,
            confidence: rule.confidence,
            occurrences: ev.repeatCount || 1,
            status: this.mitigatedSignatures.has(rule.signature) ? 'mitigated' : 'active',
            recommendedActionId: rule.recommendedActionId,
            recommendedLabel: rule.recommendedLabel,
            firstSeenIso: ev.timestampIso,
            lastSeenIso: ev.timestampIso,
          });
        }
      }
    }

    const osiMatrix: BrainOsiLayerHealth[] = (
      [1, 2, 3, 4, 5, 6, 7] as OsiLayerNum[]
    ).map((layer) => {
      const b = osiBuckets.get(layer)!;
      const status: BrainOsiLayerHealth['status'] =
        b.total === 0
          ? 'idle'
          : b.err > 0
            ? 'error'
            : b.warn > 0
              ? 'warn'
              : 'healthy';
      return {
        layer,
        code: `L${layer}`,
        name: OSI_NAMES[layer],
        total: b.total,
        okCount: b.ok,
        warnCount: b.warn,
        errorCount: b.err,
        avgDurationMs: b.total > 0 ? Math.round(b.sumDur / b.total) : 0,
        status,
      };
    });

    const planeSummaries: BrainPlaneSummary[] = Array.from(planeBuckets.entries())
      .map(([plane, b]) => ({
        plane,
        total: b.total,
        okCount: b.ok,
        issueCount: b.issues,
        avgLatencyMs: b.total > 0 ? Math.round(b.sumDur / b.total) : 0,
        status: (b.issues === 0
          ? 'healthy'
          : b.issues >= b.ok
            ? 'error'
            : 'warn') as BrainPlaneSummary['status'],
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 8);

    const incidents = Array.from(incidentMap.values()).sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      if (a.rootOsiLayer !== b.rootOsiLayer) return a.rootOsiLayer - b.rootOsiLayer;
      return b.occurrences - a.occurrences;
    });

    const activeIncidents = incidents.filter((i) => i.status === 'active');
    const rootBottleneckLayer =
      activeIncidents.length > 0 ? activeIncidents[0].rootOsiLayer : null;

    durations.sort((a, b) => a - b);
    const p95LatencyMs =
      durations.length > 0
        ? Math.max(1, durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))])
        : 0;

    const penalty = activeIncidents.reduce(
      (acc, inc) => acc + Math.min(20, 8 + inc.occurrences * 2),
      0
    );
    const healthScore = Math.max(35, Math.min(100, 100 - penalty));

    const posture: BrainPosture =
      activeIncidents.some((i) => i.rootOsiLayer <= 4 || i.occurrences >= 3)
        ? 'INCIDENT'
        : activeIncidents.length > 0
          ? 'DEGRADED'
          : events.length === 0
            ? 'STANDBY'
            : 'OPTIMAL';

    const topIncident = activeIncidents[0] || null;
    const headline = topIncident
      ? `Root bottleneck at L${topIncident.rootOsiLayer} (${OSI_NAMES[topIncident.rootOsiLayer]}): ${topIncident.title} (${topIncident.occurrences}x)`
      : events.length === 0
        ? 'Single stream standing by. Connect USB/Host or run an intent below.'
        : noiseSuppressedCount > 0
          ? `Stream nominal (${events.length} events correlated · ${noiseSuppressedCount} expected standby probes filtered).`
          : `All active OSI layers L1–L7 nominal across ${planeSummaries.length} plane(s).`;

    const recommendedAction = topIncident
      ? {
          actionId: topIncident.recommendedActionId,
          label: topIncident.recommendedLabel,
          reason: topIncident.remediation,
        }
      : {
          actionId: 'PROBE_BRIDGES' as BrainActionId,
          label: 'Probe Live Bridges',
          reason: 'Verify attached USB, Host 8765, and Switchboard paths.',
        };

    return {
      updatedAtIso: new Date().toISOString(),
      posture,
      healthScore,
      headline,
      rootBottleneckLayer,
      totalEventsAnalyzed: events.length,
      eventsLast60s,
      p95LatencyMs,
      noiseSuppressedCount,
      activeIncidentCount: activeIncidents.length,
      autoRemediateEnabled: this.autoRemediateEnabled,
      osiMatrix,
      planeSummaries,
      incidents,
      decisions: [...this.decisions],
      recommendedAction,
    };
  }

  public async executeAction(actionId: BrainActionId): Promise<string> {
    const start = Date.now();
    let verdict = 'Done';
    let ok = true;

    try {
      switch (actionId) {
        case 'PROBE_BRIDGES': {
          const snap = await unifiedConsoleBridge.probeAllChannels(true);
          const live = getVerifiedLiveChannels(snap.channels);
          verdict = `Probed 14 transports: ${live.length} live (${live.map((c) => c.shortLabel).join(', ') || 'standby'}).`;
          break;
        }
        case 'SWITCH_AUTO_TRANSPORT': {
          setPreferredTransport('auto');
          verdict = 'Switched ADB transport preference to Auto multi-path routing.';
          break;
        }
        case 'RUN_DIAGNOSTICS': {
          const res = await geminiForeman.runFullAppVerificationSuite();
          ok = res.failed === 0;
          verdict = `Verification suite finished: ${res.passed} pass, ${res.warnings} warn, ${res.failed} fail.`;
          break;
        }
        case 'AUDIT_WIN_POSTURE': {
          const cmd = `${buildWindowsUacAuditCommand()} ; ${buildDseTestSigningCommand('audit')}`;
          const res = await unifiedConsoleBridge.executeCommand(cmd, { preferredPlane: 'host' });
          ok = res.ok;
          verdict = res.output.slice(0, 220);
          break;
        }
        case 'ESCALATE_FOREMAN': {
          const report = await geminiForeman.requestForemanAnalysis('single_stream_brain');
          verdict = report
            ? `Foreman verdict (${report.healthScore}/100): ${report.foremanSummary}`
            : 'Foreman report generated.';
          break;
        }
        case 'MITIGATE_INCIDENTS': {
          this.mitigateAllIncidents();
          return 'Correlated stream incidents mitigated.';
        }
        case 'CLEAR_NOISE': {
          this.clearSuppressedStreamNoise();
          return 'Cleared stream buffer and reset incident baseline.';
        }
      }
    } catch (err: any) {
      ok = false;
      verdict = err?.message || 'Brain action encountered an error.';
    }

    const durationMs = Math.max(1, Date.now() - start);
    this.recordDecision({
      trigger: 'auto_heal',
      intent: `Execute ${actionId}`,
      verdict,
      actionId,
      ok,
      durationMs,
    });

    unifiedSystemStream.publish({
      sourceTool: 'SingleStreamBrain',
      plane: 'foreman',
      osiLayer: 7,
      level: ok ? 'success' : 'warn',
      ok,
      action: `Brain Action (${actionId})`,
      durationMs,
      output: verdict,
    });

    return verdict;
  }

  public async dispatchIntent(rawQuery: string): Promise<{
    ok: boolean;
    intentLabel: string;
    output: string;
    durationMs: number;
  }> {
    const start = Date.now();
    const q = rawQuery.trim();
    if (!q) {
      return {
        ok: false,
        intentLabel: 'Empty intent',
        output: 'Enter a command, OSI question, or Windows/Android intent.',
        durationMs: 1,
      };
    }

    const lower = q.toLowerCase();
    let intentLabel = 'Stream Intent';
    let output = '';
    let ok = true;

    // 1. Cognitive diagnostic questions answered directly from live Brain correlation
    if (
      /^(why|diagnose|status|health|bottleneck|what'?s wrong|explain)/.test(lower)
    ) {
      intentLabel = 'Root-Cause Diagnostic';
      const snap = this.getSnapshot();
      const active = snap.incidents.filter((i) => i.status === 'active');
      output =
        active.length > 0
          ? `${snap.headline}\nCause: ${active[0].rootCause}\nFix: ${active[0].remediation}`
          : `${snap.headline}\nHealth: ${snap.healthScore}/100 · p95 latency: ${snap.p95LatencyMs}ms.`;
    } else if (/driver\s*sign|dse|bcd|testsigning/.test(lower)) {
      intentLabel = 'Windows DSE & BCD Signing Audit';
      const res = await unifiedConsoleBridge.executeCommand(
        buildDseTestSigningCommand('audit'),
        { preferredPlane: 'powershell' }
      );
      ok = res.ok;
      output = res.output;
    } else if (/appcompat|\.sdb|shim|runasinvoker/.test(lower)) {
      intentLabel = 'Windows AppCompat .sdb Audit';
      const res = await unifiedConsoleBridge.executeCommand(
        buildAppCompatSdbAuditCommand(),
        { preferredPlane: 'powershell' }
      );
      ok = res.ok;
      output = res.output;
    } else if (/knowndll|dll\s*search/.test(lower)) {
      intentLabel = 'Windows KnownDLLs & Search Order Audit';
      const res = await unifiedConsoleBridge.executeCommand(
        buildKnownDllsAuditCommand(),
        { preferredPlane: 'powershell' }
      );
      ok = res.ok;
      output = res.output;
    } else if (/env|windir|systemroot|hkcu/.test(lower)) {
      intentLabel = 'Windows HKCU Environment Audit';
      const res = await unifiedConsoleBridge.executeCommand(
        buildEnvironmentPathAuditCommand(),
        { preferredPlane: 'powershell' }
      );
      ok = res.ok;
      output = res.output;
    } else if (/wow64|syswow64|sysnative/.test(lower)) {
      intentLabel = 'Windows WoW64 Subsystem Audit';
      const res = await unifiedConsoleBridge.executeCommand(
        buildWow64SubsystemAuditCommand(),
        { preferredPlane: 'powershell' }
      );
      ok = res.ok;
      output = res.output;
    } else if (/uac|autoelevate|admin\s*posture/.test(lower)) {
      intentLabel = 'Windows UAC & Auto-Elevation Audit';
      const res = await unifiedConsoleBridge.executeCommand(
        `${buildWindowsUacAuditCommand()} ; ${buildUacAutoElevateManifestAuditCommand()}`,
        { preferredPlane: 'powershell' }
      );
      ok = res.ok;
      output = res.output;
    } else if (/^(probe|scan|connect)\b/.test(lower)) {
      intentLabel = 'Probe All Bridges';
      output = await this.executeAction('PROBE_BRIDGES');
    } else if (/^(verify|test suite|diagnostics)\b/.test(lower)) {
      intentLabel = 'Full Verification Suite';
      output = await this.executeAction('RUN_DIAGNOSTICS');
    } else {
      // Forward direct prefixed or auto commands onto UnifiedConsoleBridge
      intentLabel = 'Multi-Plane Command Dispatch';
      const res = await unifiedConsoleBridge.executeCommand(q, {
        preferredPlane: 'auto',
      });
      ok = res.ok;
      output = `[${res.plane.toUpperCase()} · ${res.modeTag}] ${res.output}`;
    }

    const durationMs = Math.max(1, Date.now() - start);
    this.recordDecision({
      trigger: 'intent_router',
      intent: `${intentLabel}: ${q}`,
      verdict: output.slice(0, 220),
      ok,
      durationMs,
    });

    unifiedSystemStream.publish({
      sourceTool: 'SingleStreamBrain',
      plane: 'foreman',
      osiLayer: 7,
      level: ok ? 'action' : 'warn',
      ok,
      action: intentLabel,
      command: q,
      durationMs,
      output,
    });

    this.cached = this.computeSnapshot(unifiedSystemStream.getEvents());
    this.emit();
    return { ok, intentLabel, output, durationMs };
  }

  private emit(): void {
    for (const fn of this.listeners) {
      try {
        fn(this.cached);
      } catch {
        // isolate subscriber errors
      }
    }
  }
}

export const singleStreamBrain = new SingleStreamBrainEngine();
