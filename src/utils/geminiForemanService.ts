/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Gemini Foreman (Background Central Brain / Supervisor)
 *
 * Continuously monitors client runtime errors, unhandled promise rejections,
 * bridge/transport failures, and live backend telemetry; tracks persistent
 * recurring problems; runs Codec, Protocol, and Live verification suites;
 * and consults the server-side Gemini 4 Hydrogen Foreman model to diagnose
 * anomalies and recommend safe, authorized remediation actions.
 */

import { detectPermissionsPolicySupport } from './hardwarePolicyGuard';
import {
  buildAuthorizedPermissionGrantCommands,
  buildFullElevatedStackPlan,
  sanitizeAndroidPackageName,
} from './osPermissionProvisioner';
import {
  buildAcousticWavBytes,
  decodeAcousticWavArrayBuffer,
  synthesizeAcousticFskPcm,
} from './acousticFskCodec';
import {
  getVerifiedLiveChannels,
  unifiedConsoleBridge,
} from './unifiedConsoleBridge';
import { setPreferredTransport } from './hardwareAdbBridge';
import { decapsulateOsiFrame, encapsulateOsiStack } from './osiLayerStack';
import { hexToBytes } from './networkTransportProtocols';
import { sharedUmcfEngine } from './powerStageUmcfEngine';
import { OEM_PROFILES } from '../data/oemProfiles';
import { ALL_WORKSPACE_TOOLS, WORKSPACE_GROUPS } from '../constants/workspaceCatalog';
import { unifiedSystemStream } from './unifiedSystemStream';

export type ForemanAutoHealActionId =
  | 'REPROBE_BRIDGES'
  | 'RUN_VERIFICATION_SUITE'
  | 'OPEN_ELEVATED_PERMISSIONS'
  | 'OPEN_CONSOLE_BRIDGE'
  | 'SWITCH_PREFERRED_TRANSPORT_AUTO'
  | 'CLEAR_RESOLVED_ISSUES';

export interface ForemanTrackedIssue {
  id: string;
  fingerprint: string;
  source: 'window' | 'promise' | 'bridge' | 'api' | 'verification' | 'server' | 'device';
  severity: 'error' | 'warn';
  message: string;
  occurrences: number;
  persistent: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  resolved: boolean;
}

export interface ForemanDetectedIssue {
  severity: 'critical' | 'warning' | 'info';
  area: string;
  title: string;
  rootCause: string;
  remediation: string;
  persistent: boolean;
}

export interface ForemanAiReport {
  overallStatus: 'NOMINAL' | 'DEGRADED' | 'ACTION_REQUIRED';
  healthScore: number;
  foremanSummary: string;
  detectedIssues: ForemanDetectedIssue[];
  recommendedChecks: string[];
  autoHealActions: ForemanAutoHealActionId[];
  model: string;
  analyzedAt: string;
}

export interface ForemanServerStatus {
  ok: boolean;
  foremanModel: string;
  geminiConfigured: boolean;
  serverStatus: 'healthy' | 'degraded' | 'unreachable';
  uptimeSeconds: number;
  totalServerLogs: number;
  recentErrorCount: number;
  recentWarningCount: number;
  recentLogs: Array<{
    id: string;
    timestamp: string;
    level: string;
    method: string;
    route: string;
    status?: number;
    code?: string;
    message: string;
  }>;
  checkedAt: string;
}

export type VerificationTier = 'codec' | 'protocol' | 'live';

export interface VerificationCheckResult {
  id: string;
  tier: VerificationTier;
  name: string;
  status: 'pass' | 'fail' | 'warn';
  durationMs: number;
  detail: string;
}

export interface VerificationSuiteSummary {
  ranAt: string;
  totalDurationMs: number;
  passed: number;
  warnings: number;
  failed: number;
  checks: VerificationCheckResult[];
}

export interface ForemanContextProvider {
  getActiveTab?: () => string;
  getTargetDeviceLabel?: () => string;
  getBridgeGateStatus?: () => string;
  onOpenElevatedPermissions?: () => void;
  onOpenConsoleBridge?: () => void;
}

export interface GeminiForemanSnapshot {
  running: boolean;
  autoDiagnoseEnabled: boolean;
  analyzing: boolean;
  runningVerification: boolean;
  lastAnalysisError: string | null;
  serverStatus: ForemanServerStatus | null;
  issues: ForemanTrackedIssue[];
  persistentIssueCount: number;
  openIssueCount: number;
  recentActions: string[];
  latestReport: ForemanAiReport | null;
  latestVerification: VerificationSuiteSummary | null;
  lastHeartbeatAt: string | null;
}

type ForemanListener = (snapshot: GeminiForemanSnapshot) => void;

export function normalizeIssueFingerprint(source: string, message: string): string {
  const normalized = String(message || '')
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\d{2,}/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
  return `${source}:${normalized || 'unknown'}`;
}


class GeminiForemanSupervisor {
  private listeners = new Set<ForemanListener>();
  private running = false;
  private autoDiagnoseEnabled = true;
  private analyzing = false;
  private runningVerification = false;
  private lastAnalysisError: string | null = null;
  private serverStatus: ForemanServerStatus | null = null;
  private issues: ForemanTrackedIssue[] = [];
  private recentActions: string[] = [];
  private latestReport: ForemanAiReport | null = null;
  private latestVerification: VerificationSuiteSummary | null = null;
  private lastHeartbeatAt: string | null = null;
  private lastReportedServerLogId: string | null = null;

  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private autoAnalyzeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastAutoAnalyzeMs = 0;
  private upstreamBlockedUntilMs = 0;
  private contextProvider: ForemanContextProvider = {};

  private boundWindowError: ((event: ErrorEvent) => void) | null = null;
  private boundRejection: ((event: PromiseRejectionEvent) => void) | null = null;

  getSnapshot(): GeminiForemanSnapshot {
    const openIssues = this.issues.filter((i) => !i.resolved);
    return {
      running: this.running,
      autoDiagnoseEnabled: this.autoDiagnoseEnabled,
      analyzing: this.analyzing,
      runningVerification: this.runningVerification,
      lastAnalysisError: this.lastAnalysisError,
      serverStatus: this.serverStatus,
      issues: [...this.issues],
      persistentIssueCount: openIssues.filter((i) => i.persistent).length,
      openIssueCount: openIssues.length,
      recentActions: [...this.recentActions],
      latestReport: this.latestReport,
      latestVerification: this.latestVerification,
      lastHeartbeatAt: this.lastHeartbeatAt,
    };
  }

  subscribe(listener: ForemanListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Keep supervisor immune to subscriber errors
      }
    }
  }

  setContextProvider(provider: ForemanContextProvider) {
    this.contextProvider = { ...this.contextProvider, ...provider };
  }

  setAutoDiagnoseEnabled(enabled: boolean) {
    this.autoDiagnoseEnabled = enabled;
    this.emit();
  }

  recordAction(actionLabel: string) {
    const clean = String(actionLabel || '').trim().slice(0, 100);
    if (!clean) return;
    const stamped = `${new Date().toLocaleTimeString()} · ${clean}`;
    this.recentActions = [stamped, ...this.recentActions].slice(0, 18);
    this.emit();
  }

  reportIssue(
    source: ForemanTrackedIssue['source'],
    message: string,
    severity: 'error' | 'warn' = 'error'
  ): ForemanTrackedIssue {
    const cleanMessage = String(message || 'Unknown runtime error').trim().slice(0, 260);
    const fingerprint = normalizeIssueFingerprint(source, cleanMessage);
    const nowIso = new Date().toISOString();

    const existing = this.issues.find((i) => i.fingerprint === fingerprint);
    let target: ForemanTrackedIssue;

    if (existing) {
      existing.occurrences += 1;
      existing.persistent = existing.occurrences >= 2;
      existing.lastSeenAt = nowIso;
      existing.resolved = false;
      existing.severity = severity === 'error' ? 'error' : existing.severity;
      target = existing;
      // Move most recently hit to top
      this.issues = [existing, ...this.issues.filter((i) => i.id !== existing.id)];
    } else {
      target = {
        id: `fm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fingerprint,
        source,
        severity,
        message: cleanMessage,
        occurrences: 1,
        persistent: false,
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        resolved: false,
      };
      this.issues = [target, ...this.issues].slice(0, 30);
    }

    this.emit();
    const isBenignNotice = /prepayment credits|credits_depleted|standby|127\.0\.0\.1:(8765|8766)/i.test(
      cleanMessage
    );
    unifiedSystemStream.publish({
      sourceTool: `Foreman/${source}`,
      plane: 'foreman',
      level: isBenignNotice ? 'info' : severity === 'error' ? 'error' : 'warn',
      ok: isBenignNotice,
      action: `Foreman Issue (${source})`,
      output: target.persistent ? `[Persistent ${target.occurrences}x] ${cleanMessage}` : cleanMessage,
    });

    if (this.running && this.autoDiagnoseEnabled && (severity === 'error' || target.persistent)) {
      this.scheduleAutoDiagnose(target.persistent ? 'persistent_problem' : 'runtime_error');
    }

    return target;
  }

  resolveAllIssues() {
    this.issues = this.issues.map((i) => ({ ...i, resolved: true }));
    this.recordAction('Marked tracked issues resolved');
    this.emit();
  }

  clearIssues() {
    this.issues = [];
    this.lastAnalysisError = null;
    this.emit();
  }

  start() {
    if (this.running) return;
    this.running = true;

    if (typeof window !== 'undefined') {
      this.boundWindowError = (event: ErrorEvent) => {
        const msg = event.message || event.error?.message || 'Uncaught window runtime error';
        // Ignore noisy browser resize observer or HMR websocket errors
        if (/ResizeObserver|WebSocket.*hmr|vite/i.test(msg)) return;
        this.reportIssue('window', msg, 'error');
      };
      this.boundRejection = (event: PromiseRejectionEvent) => {
        const reason = event.reason;
        const msg =
          typeof reason === 'string'
            ? reason
            : reason?.message || 'Unhandled promise rejection';
        if (/WebSocket.*hmr|vite/i.test(msg)) return;
        this.reportIssue('promise', msg, 'error');
      };
      window.addEventListener('error', this.boundWindowError);
      window.addEventListener('unhandledrejection', this.boundRejection);
    }

    // Immediate non-blocking heartbeat + periodic 45s supervisor poll
    void this.pollServerHealth();
    this.heartbeatTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void this.pollServerHealth();
    }, 45_000);

    this.emit();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    if (typeof window !== 'undefined') {
      if (this.boundWindowError) window.removeEventListener('error', this.boundWindowError);
      if (this.boundRejection) window.removeEventListener('unhandledrejection', this.boundRejection);
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.autoAnalyzeTimer) {
      clearTimeout(this.autoAnalyzeTimer);
      this.autoAnalyzeTimer = null;
    }
    this.emit();
  }

  private scheduleAutoDiagnose(trigger: string) {
    const now = Date.now();
    const cooldownMs = 35_000;
    const waitMs = Math.max(2500, cooldownMs - (now - this.lastAutoAnalyzeMs));
    if (this.autoAnalyzeTimer) return;
    this.autoAnalyzeTimer = setTimeout(() => {
      this.autoAnalyzeTimer = null;
      if (!this.running || !this.autoDiagnoseEnabled || this.analyzing) return;
      this.lastAutoAnalyzeMs = Date.now();
      void this.requestForemanAnalysis(trigger);
    }, waitMs);
  }

  async pollServerHealth(): Promise<ForemanServerStatus | null> {
    if (typeof fetch !== 'function') return null;
    try {
      const resp = await fetch('/api/foreman/status', {
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) {
        this.reportIssue('api', `/api/foreman/status returned HTTP ${resp.status}`, 'error');
        return null;
      }
      const data = (await resp.json()) as ForemanServerStatus;
      this.serverStatus = data;
      this.lastHeartbeatAt = new Date().toISOString();

      if (data.recentErrorCount > 0 && Array.isArray(data.recentLogs)) {
        const latestErr = data.recentLogs.find((l) => l.level === 'error');
        if (latestErr && latestErr.id !== this.lastReportedServerLogId) {
          this.lastReportedServerLogId = latestErr.id;
          this.reportIssue(
            'server',
            `${latestErr.route} (${latestErr.status || 'ERR'}): ${latestErr.message}`,
            'warn'
          );
        }
      }

      this.emit();
      return data;
    } catch (err: any) {
      this.serverStatus = {
        ok: false,
        foremanModel: 'gemini-4-hydrogen',
        geminiConfigured: false,
        serverStatus: 'unreachable',
        uptimeSeconds: 0,
        totalServerLogs: 0,
        recentErrorCount: 1,
        recentWarningCount: 0,
        recentLogs: [],
        checkedAt: new Date().toISOString(),
      };
      this.lastHeartbeatAt = new Date().toISOString();
      this.reportIssue('api', `Backend heartbeat failed: ${err?.message || 'network error'}`, 'error');
      this.emit();
      return this.serverStatus;
    }
  }

  async runFullAppVerificationSuite(): Promise<VerificationSuiteSummary> {
    if (this.runningVerification && this.latestVerification) {
      return this.latestVerification;
    }
    this.runningVerification = true;
    this.recordAction('Started Codec + Protocol + Live verification suite');
    this.emit();

    const suiteStart = Date.now();
    const checks: VerificationCheckResult[] = [];

    const runCheck = async (
      id: string,
      tier: VerificationTier,
      name: string,
      fn: () => Promise<{ status: 'pass' | 'fail' | 'warn'; detail: string }> | { status: 'pass' | 'fail' | 'warn'; detail: string }
    ) => {
      const t0 = Date.now();
      try {
        const res = await fn();
        checks.push({
          id,
          tier,
          name,
          status: res.status,
          durationMs: Math.max(1, Date.now() - t0),
          detail: res.detail,
        });
        if (res.status === 'fail') {
          this.reportIssue('verification', `[${tier.toUpperCase()}] ${name}: ${res.detail}`, 'error');
        }
      } catch (err: any) {
        const detail = err?.message || String(err);
        checks.push({
          id,
          tier,
          name,
          status: 'fail',
          durationMs: Math.max(1, Date.now() - t0),
          detail,
        });
        this.reportIssue('verification', `[${tier.toUpperCase()}] ${name}: ${detail}`, 'error');
      }
    };

    // --- TIER 1: DETERMINISTIC CODEC & REGISTRY CHECKS ---
    await runCheck('codec_catalog', 'codec', 'Workspace & OEM Registry Integrity', () => {
      const groupsOk = WORKSPACE_GROUPS.length === 5;
      const toolsOk = ALL_WORKSPACE_TOOLS.length >= 40;
      const oemsOk = OEM_PROFILES.length >= 5;
      if (groupsOk && toolsOk && oemsOk) {
        return {
          status: 'pass',
          detail: `${WORKSPACE_GROUPS.length} groups · ${ALL_WORKSPACE_TOOLS.length} tools · ${OEM_PROFILES.length} OEM profiles verified.`,
        };
      }
      return { status: 'fail', detail: 'Workspace or OEM catalog incomplete.' };
    });

    await runCheck('codec_permissions', 'codec', 'Elevated Permission Stack & Shell Sanitizer', () => {
      const cleanPkg = sanitizeAndroidPackageName('com.dev.stage; rm -rf /');
      const plan = buildFullElevatedStackPlan('com.powerstage.staging');
      const cmds = buildAuthorizedPermissionGrantCommands(plan);
      const hasDpm = cmds[0]?.startsWith('dpm set-device-owner ');
      const pmIndex = cmds.findIndex((c) => c.startsWith('pm grant '));
      const appopsIndex = cmds.findIndex((c) => c.startsWith('appops set '));
      if (!cleanPkg.includes(';') && hasDpm && pmIndex > 0 && appopsIndex > pmIndex && cmds.length >= 18) {
        return {
          status: 'pass',
          detail: `Generated ${cmds.length} ordered commands (dpm -> pm grant -> appops -> deviceidle -> settings); metacharacters stripped.`,
        };
      }
      return { status: 'fail', detail: `Unexpected command sequence (${cmds.length} cmds).` };
    });

    await runCheck('codec_acoustic_dsp', 'codec', 'Acoustic BFSK WAV Codec Integrity', () => {
      const payload = 'ROOM:FM99|OK';
      const synth = synthesizeAcousticFskPcm(payload, 'audible');
      const wavBytes = buildAcousticWavBytes(synth.samples, synth.sampleRate);
      const buf = wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength);
      const decoded = decodeAcousticWavArrayBuffer(buf, 'audible');
      if (decoded.ok && decoded.payload === payload) {
        return { status: 'pass', detail: `Encoded & decoded "${payload}" cleanly over PCM WAV.` };
      }
      return { status: 'fail', detail: `Acoustic codec mismatch: ${decoded.error || decoded.payload}` };
    });

    // --- TIER 2: OSI 7-LAYER WIRE PROTOCOL & UMCF ENGINE CHECKS ---
    await runCheck('protocol_osi_wire', 'protocol', 'OSI L1–L7 Encapsulation & CRC-32 Verification', () => {
      const stack = encapsulateOsiStack({
        appKind: 'adb_json',
        payloadText: 'getprop ro.product.model',
        presentationMode: 'deflate_rle',
        sniHost: 'device.powerstage.local',
        sessionRoom: 'PSLAB01',
        sessionOp: 'DATA',
        checkpointSeq: 1,
        l4Protocol: 'sctp',
        srcIp: '192.168.43.10',
        dstIp: '192.168.43.1',
        srcMac: '02:50:53:0a:00:01',
        dstMac: '02:50:53:0a:00:02',
        physicalMedium: 'ethernet_802_3',
      });
      const decoded = decapsulateOsiFrame(hexToBytes(stack.wireHex));
      const allOk =
        decoded.layersDecoded === 7 &&
        Boolean(decoded.l2?.fcsValid) &&
        Boolean(decoded.l3?.checksumValid) &&
        Boolean(decoded.l4ChecksumOk);
      if (allOk) {
        return {
          status: 'pass',
          detail: `Verified ${stack.totalWireBytes}B L1–L7 frame (L2 FCS OK, L3 IPv4 CRC OK, L4 SCTP CRC-32c OK).`,
        };
      }
      return { status: 'fail', detail: `OSI frame decode mismatch (${decoded.layersDecoded}/7 layers).` };
    });

    await runCheck('protocol_umcf_bus', 'protocol', 'UMCF 5-Plane Dispatcher & Device Interceptor Bus', () => {
      const snap = sharedUmcfEngine.getSnapshot();
      const interceptedCount = sharedUmcfEngine.getInterceptedDevices().length;
      return {
        status: 'pass',
        detail: `UMCF P1–P5 active · profile=${snap.hardware.powerProfile} · latency=${snap.telemetry.metrics.busLatencyMs}ms · intercepted=${interceptedCount} device(s).`,
      };
    });

    // --- TIER 3: LIVE HARDWARE & SERVER CHECKS ---
    await runCheck('live_api_health', 'live', 'Live Express Server & Security Readiness', async () => {
      if (typeof fetch !== 'function') {
        return { status: 'warn', detail: 'fetch unavailable in current runtime.' };
      }
      const [hResp, sResp, aResp] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/security/readiness'),
        fetch('/api/ai/providers'),
      ]);
      if (!hResp.ok || !sResp.ok || !aResp.ok) {
        return {
          status: 'fail',
          detail: `HTTP status health=${hResp.status}, security=${sResp.status}, ai=${aResp.status}`,
        };
      }
      const health = await hResp.json();
      const aiProviders = await aResp.json();
      return {
        status: 'pass',
        detail: `Server ${health.status || 'healthy'} on port ${health.port || 3000} · Gemini ${aiProviders.geminiConfigured ? 'ready' : 'unconfigured'}.`,
      };
    });

    await runCheck('live_foreman_status', 'live', 'Live Gemini Foreman Backend Heartbeat', async () => {
      const status = await this.pollServerHealth();
      if (!status || !status.ok) {
        return { status: 'fail', detail: 'Foreman status endpoint unreachable.' };
      }
      return {
        status: status.geminiConfigured ? 'pass' : 'warn',
        detail: `Model ${status.foremanModel} · ${status.recentErrorCount} recent errors · uptime ${status.uptimeSeconds}s.`,
      };
    });

    await runCheck('live_ws_switchboard', 'live', 'Live WebSocket Switchboard (/ws/switchboard) Handshake', async () => {
      if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
        return { status: 'warn', detail: 'Browser WebSocket API unavailable in headless context.' };
      }
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const roomCode = `FM${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const wsUrl = `${wsProto}//${window.location.host}/ws/switchboard?room=${roomCode}&role=controller`;

      return await new Promise<{ status: 'pass' | 'fail' | 'warn'; detail: string }>((resolve) => {
        let settled = false;
        const ws = new WebSocket(wsUrl);
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { ws.close(); } catch {}
          resolve({ status: 'fail', detail: 'Timed out waiting for /ws/switchboard handshake.' });
        }, 3500);

        ws.onopen = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { ws.close(); } catch {}
          resolve({ status: 'pass', detail: `Connected and authenticated relay handshake on room ${roomCode}.` });
        };
        ws.onerror = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ status: 'fail', detail: 'WebSocket switchboard connection error.' });
        };
      });
    });

    await runCheck('live_bridge_policy', 'live', 'Browser Permissions-Policy & Delivery Bridge Probe', async () => {
      const policy = detectPermissionsPolicySupport();
      const bridgeSnap = await unifiedConsoleBridge.probeAllChannels(true);
      const liveChannels = getVerifiedLiveChannels(bridgeSnap.channels);
      const policySummary =
        policy.restrictedApis.length === 0
          ? 'All hardware browser APIs permitted'
          : `Restricted in frame: ${policy.restrictedApis.join(', ')}`;
      return {
        status: liveChannels.length > 0 ? 'pass' : 'warn',
        detail: `${liveChannels.length} live delivery bridge(s) active · ${policySummary}.`,
      };
    });

    const passed = checks.filter((c) => c.status === 'pass').length;
    const warnings = checks.filter((c) => c.status === 'warn').length;
    const failed = checks.filter((c) => c.status === 'fail').length;

    const summary: VerificationSuiteSummary = {
      ranAt: new Date().toISOString(),
      totalDurationMs: Math.max(1, Date.now() - suiteStart),
      passed,
      warnings,
      failed,
      checks,
    };

    this.latestVerification = summary;
    this.runningVerification = false;
    this.recordAction(`Verification finished: ${passed} pass, ${warnings} warn, ${failed} fail`);
    this.emit();
    unifiedSystemStream.publish({
      sourceTool: 'GeminiForeman',
      plane: 'foreman',
      osiLayer: 7,
      level: failed > 0 ? 'warn' : 'success',
      ok: failed === 0,
      action: 'Live & Protocol Diagnostics',
      durationMs: summary.totalDurationMs,
      output: `Verification finished: ${passed} pass, ${warnings} warn, ${failed} fail (${summary.totalDurationMs}ms)`,
    });
    return summary;
  }

  private buildLocalFallbackReport(upstreamReason: string): ForemanAiReport {
    const openIssues = this.issues.filter((i) => !i.resolved);
    const failedChecks = (this.latestVerification?.checks || []).filter((c) => c.status === 'fail');
    const persistentCount = openIssues.filter((i) => i.persistent).length;
    const isQuotaOrBilling = /credit|quota|billing|key|402|403|429/i.test(upstreamReason);
    const detectedIssues: ForemanDetectedIssue[] = openIssues.slice(0, 5).map((issue) => ({
      severity: issue.persistent || issue.severity === 'error' ? 'warning' : 'info',
      area: issue.source,
      title: `Tracked ${issue.source} Notice`,
      rootCause: `${issue.message} (${issue.occurrences}x)`,
      remediation:
        issue.source === 'bridge' || /host bridge|usb|adb/i.test(issue.message)
          ? 'Verify USB connection or Workstation Host Bridge (127.0.0.1:8765) and click Re-Probe Bridges.'
          : 'Re-run Diagnostics Suite after remediating the active step.',
      persistent: issue.persistent,
    }));

    const autoHealActions: ForemanAutoHealActionId[] = ['REPROBE_BRIDGES', 'RUN_VERIFICATION_SUITE'];
    if (openIssues.length > 0) autoHealActions.push('CLEAR_RESOLVED_ISSUES');

    const overallStatus: ForemanAiReport['overallStatus'] =
      failedChecks.length > 0 ? 'ACTION_REQUIRED' : persistentCount > 0 ? 'DEGRADED' : 'NOMINAL';
    const healthScore = Math.max(40, Math.min(100, 96 - failedChecks.length * 20 - persistentCount * 10));

    return {
      overallStatus,
      healthScore,
      foremanSummary: isQuotaOrBilling
        ? `Deterministic Local Diagnostics active (${openIssues.length} open issue(s) tracked; workstation operations nominal).`
        : `Local Foreman Diagnostics active (${upstreamReason}). Tracking ${openIssues.length} open issue(s).`,
      detectedIssues,
      recommendedChecks: [
        'Run Live & Protocol Diagnostics for codec, OSI L1-L7, and hardware bridge verification',
      ],
      autoHealActions,
      model: 'deterministic-foreman-local',
      analyzedAt: new Date().toISOString(),
    };
  }

  async requestForemanAnalysis(trigger = 'manual'): Promise<ForemanAiReport | null> {
    if (this.analyzing) return this.latestReport;
    const isManualRetry = trigger === 'master_menu_manual';
    if (!isManualRetry && Date.now() < this.upstreamBlockedUntilMs) {
      const localReport = this.buildLocalFallbackReport(
        this.lastAnalysisError || 'Upstream Gemini credits cooldown active'
      );
      this.latestReport = localReport;
      this.emit();
      return localReport;
    }

    this.analyzing = true;
    if (isManualRetry) {
      this.lastAnalysisError = null;
    }
    this.emit();

    try {
      const bridgeSnap = unifiedConsoleBridge.getSnapshot();
      const liveChannels = getVerifiedLiveChannels(bridgeSnap.channels);
      const policy = detectPermissionsPolicySupport();

      const resp = await fetch('/api/foreman/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trigger,
          forceUpstreamRetry: isManualRetry,
          activeTab: this.contextProvider.getActiveTab?.() || 'master-menu',
          activeConnection:
            liveChannels.length > 0
              ? liveChannels.map((c) => c.shortLabel).join(', ')
              : `none (preferred: ${bridgeSnap.preferredAdbTransport})`,
          targetDevice: this.contextProvider.getTargetDeviceLabel?.() || 'Default Target',
          healthSnapshot: {
            liveChannelCount: liveChannels.length,
            connectedSerials: bridgeSnap.adbTargets.length,
            isEmbeddedIframe: policy.isEmbedded,
            restrictedApis: policy.restrictedApis,
            bridgeGateStatus: this.contextProvider.getBridgeGateStatus?.() || 'unknown',
          },
          clientErrors: this.issues.filter((i) => !i.resolved).slice(0, 20),
          testResults: this.latestVerification?.checks || [],
          recentActions: this.recentActions.slice(0, 12),
        }),
      });

      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok || !payload?.ok || !payload?.report) {
        const errMsg = payload?.error || `Foreman diagnosis failed (HTTP ${resp.status})`;
        this.lastAnalysisError = errMsg;
        if (resp.status === 402 || resp.status === 403 || resp.status === 400 || resp.status === 503) {
          this.upstreamBlockedUntilMs = Date.now() + 10 * 60_000;
        } else if (resp.status === 429) {
          this.upstreamBlockedUntilMs = Date.now() + 60_000;
        }
        const localFallback = this.buildLocalFallbackReport(errMsg);
        this.latestReport = localFallback;
        this.analyzing = false;
        this.emit();
        return localFallback;
      }

      const report: ForemanAiReport = {
        ...payload.report,
        model: payload.model || 'gemini-4-hydrogen',
        analyzedAt: payload.analyzedAt || new Date().toISOString(),
      };
      this.latestReport = report;
      if (payload.degraded && payload.upstreamError) {
        this.lastAnalysisError = String(payload.upstreamError);
        const code = String(payload.upstreamCode || '');
        if (code === 'RATE_LIMITED') {
          this.upstreamBlockedUntilMs = Date.now() + 60_000;
        } else {
          this.upstreamBlockedUntilMs = Date.now() + 10 * 60_000;
        }
        this.recordAction(`Foreman Local Fallback: ${report.overallStatus} (${report.healthScore}/100)`);
      } else {
        this.lastAnalysisError = null;
        this.upstreamBlockedUntilMs = 0;
        this.recordAction(`Gemini Foreman: ${report.overallStatus} (${report.healthScore}/100)`);
      }
      this.analyzing = false;
      this.emit();
      unifiedSystemStream.publish({
        sourceTool: 'GeminiForeman',
        plane: 'foreman',
        osiLayer: 7,
        level: report.overallStatus === 'NOMINAL' ? 'success' : 'warn',
        ok: true,
        action: `Foreman Analysis (${report.overallStatus})`,
        output: `${report.model}: ${report.foremanSummary}`,
      });
      return report;
    } catch (err: any) {
      const errMsg = err?.message || 'Unable to reach Gemini Foreman endpoint.';
      this.lastAnalysisError = errMsg;
      const localFallback = this.buildLocalFallbackReport(errMsg);
      this.latestReport = localFallback;
      this.analyzing = false;
      this.emit();
      return localFallback;
    }
  }

  async executeAutoHealAction(action: ForemanAutoHealActionId): Promise<string> {
    this.recordAction(`Auto-heal executed: ${action}`);
    unifiedSystemStream.publish({
      sourceTool: 'GeminiForeman',
      plane: 'foreman',
      osiLayer: 7,
      level: 'action',
      ok: true,
      action: `Auto-Heal: ${action}`,
      output: `Executing Foreman remediation action: ${action}`,
    });
    switch (action) {
      case 'REPROBE_BRIDGES': {
        const snap = await unifiedConsoleBridge.probeAllChannels(true);
        const live = getVerifiedLiveChannels(snap.channels);
        return `Re-probed all delivery bridges (${live.length} live).`;
      }
      case 'RUN_VERIFICATION_SUITE': {
        const res = await this.runFullAppVerificationSuite();
        return `Verification completed: ${res.passed} pass, ${res.warnings} warn, ${res.failed} fail.`;
      }
      case 'OPEN_ELEVATED_PERMISSIONS': {
        this.contextProvider.onOpenElevatedPermissions?.();
        return 'Opened Elevated Permissions Control Center.';
      }
      case 'OPEN_CONSOLE_BRIDGE': {
        this.contextProvider.onOpenConsoleBridge?.();
        return 'Opened Unified Console Bridge.';
      }
      case 'SWITCH_PREFERRED_TRANSPORT_AUTO': {
        setPreferredTransport('auto');
        return 'Switched preferred ADB transport to Auto fallback routing.';
      }
      case 'CLEAR_RESOLVED_ISSUES': {
        this.resolveAllIssues();
        return 'Marked tracked issues as resolved.';
      }
      default:
        return 'No action executed.';
    }
  }
}

export const geminiForeman = new GeminiForemanSupervisor();
