/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  AreaChart,
  Area,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import {
  Activity,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Pause,
  Play,
  Plus,
  Clock,
  BarChart3,
  TrendingUp,
  Search,
  ShieldCheck,
  AlertTriangle,
  X,
} from 'lucide-react';
import type { BootLatencyRecord } from './BootLatencyChart';
import type { OEMProfile } from '../types';
import type { ShiftBucketExportRow } from '../utils/shiftHandoverPdfGenerator';
import type { ShiftRunLookupItem } from '../utils/manifestSpreadsheet';
import { STAGING_RUN_RECORDED_EVENT } from '../utils/autoStagePipeline';
import { useTheme } from '../contexts/ThemeContext';

export interface ServerStagingRun {
  runId: string;
  recordedAtUtc: string;
  deviceSerial: string;
  deviceModel: string;
  profileId: string;
  method: string;
  transport: string;
  status: 'completed' | 'failed' | 'partial';
  durationMs: number;
  verificationOutput: string;
  operator: string;
  receiptSha256?: string;
  signatureB64u?: string;
  issuerKid?: string;
}

export interface ShiftThroughputSummary {
  shiftLabel: string;
  windowStartIso: string;
  windowEndIso: string;
  successfulStagings: number;
  failedStagings: number;
  totalStagings: number;
  successRatePct: number | null;
  peakHourlyThroughput: number;
  avgDurationMs: number | null;
}

export interface ShiftThroughputSnapshot {
  summary: ShiftThroughputSummary;
  buckets: ShiftBucketExportRow[];
  runs: ShiftRunLookupItem[];
}

interface FleetStagingThroughputDashboardProps {
  bootLatencyHistory?: BootLatencyRecord[];
  selectedProfile?: OEMProfile;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    message: string,
    command?: string
  ) => void;
  onSummaryChange?: (summary: ShiftThroughputSummary) => void;
  onSnapshotChange?: (snapshot: ShiftThroughputSnapshot) => void;
  externalRefreshNonce?: number;
}

type ShiftPreset = 'current' | 'day' | 'swing' | 'night' | 'rolling_60m';
type BucketMinutes = 5 | 15 | 30 | 60;
type ChartMode = 'composed' | 'area';

interface NormalizedStagingEvent {
  id: string;
  timestampMs: number;
  recordedAtIso: string;
  deviceSerial: string;
  deviceModel: string;
  profileId: string;
  method: string;
  transport: string;
  outcome: 'success' | 'failed';
  rawStatus: 'completed' | 'failed' | 'partial';
  durationMs: number;
  operator: string;
  source: 'server' | 'session';
  receiptSha256?: string;
  verificationOutput?: string;
}

interface ShiftBucketPoint {
  bucketStartMs: number;
  bucketEndMs: number;
  label: string;
  rangeLabel: string;
  successful: number;
  failed: number;
  total: number;
  successRate: number | null;
  avgDurationMs: number | null;
  isCurrentBucket: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatClockWithSeconds(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function detectActiveShiftKey(now: Date): 'day' | 'swing' | 'night' {
  const h = now.getHours();
  if (h >= 6 && h < 14) return 'day';
  if (h >= 14 && h < 22) return 'swing';
  return 'night';
}

function resolveShiftWindow(
  preset: ShiftPreset,
  nowMs: number
): { startMs: number; endMs: number; label: string; activeShiftKey: 'day' | 'swing' | 'night' | 'rolling_60m' } {
  const now = new Date(nowMs);
  if (preset === 'rolling_60m') {
    const endAligned = Math.ceil(nowMs / (5 * 60_000)) * (5 * 60_000);
    const startAligned = endAligned - 60 * 60_000;
    return {
      startMs: startAligned,
      endMs: endAligned,
      label: 'Rolling 60m Live Window',
      activeShiftKey: 'rolling_60m',
    };
  }

  const effectiveShift = preset === 'current' ? detectActiveShiftKey(now) : preset;
  const start = new Date(now);
  start.setMinutes(0, 0, 0);

  if (effectiveShift === 'day') {
    start.setHours(6, 0, 0, 0);
    return {
      startMs: start.getTime(),
      endMs: start.getTime() + 8 * 3600_000,
      label: 'Day Shift (06:00 – 14:00)',
      activeShiftKey: 'day',
    };
  }

  if (effectiveShift === 'swing') {
    start.setHours(14, 0, 0, 0);
    return {
      startMs: start.getTime(),
      endMs: start.getTime() + 8 * 3600_000,
      label: 'Swing Shift (14:00 – 22:00)',
      activeShiftKey: 'swing',
    };
  }

  // Night shift: 22:00 – 06:00 (handles post-midnight rollover)
  if (now.getHours() < 6) {
    start.setDate(start.getDate() - 1);
  }
  start.setHours(22, 0, 0, 0);
  return {
    startMs: start.getTime(),
    endMs: start.getTime() + 8 * 3600_000,
    label: 'Night Shift (22:00 – 06:00)',
    activeShiftKey: 'night',
  };
}

function parseSessionTimestampMs(ts: string, fallbackMs: number): number {
  const direct = Date.parse(ts);
  if (!Number.isNaN(direct)) return direct;

  // Handle locale time strings like "2:15:30 PM" or "14:15:30"
  const match = ts.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (match) {
    let hours = Number(match[1]);
    const minutes = Number(match[2]);
    const seconds = Number(match[3] || 0);
    const meridiem = match[4]?.toUpperCase();
    if (meridiem === 'PM' && hours < 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
    const d = new Date(fallbackMs);
    d.setHours(hours, minutes, seconds, 0);
    return d.getTime();
  }
  return fallbackMs;
}

export const FleetStagingThroughputDashboard: React.FC<FleetStagingThroughputDashboardProps> = ({
  bootLatencyHistory = [],
  selectedProfile,
  onLogTelemetry,
  onSummaryChange,
  onSnapshotChange,
  externalRefreshNonce = 0,
}) => {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const [serverRuns, setServerRuns] = useState<ServerStagingRun[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [lastSyncedMs, setLastSyncedMs] = useState<number | null>(null);
  const [livePolling, setLivePolling] = useState<boolean>(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [shiftPreset, setShiftPreset] = useState<ShiftPreset>('current');
  const [bucketMinutes, setBucketMinutes] = useState<BucketMinutes>(30);
  const [chartMode, setChartMode] = useState<ChartMode>('composed');
  const [transportFilter, setTransportFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Inline real operator logging drawer (writes directly to POST /api/v1/staging/runs)
  const [showLogForm, setShowLogForm] = useState<boolean>(false);
  const [logSerial, setLogSerial] = useState<string>('');
  const [logModel, setLogModel] = useState<string>(selectedProfile?.name || 'Google Pixel 9 Pro');
  const [logTransport, setLogTransport] = useState<string>('WEBUSB_ADB');
  const [logMethod, setLogMethod] = useState<string>('flag_setup_complete');
  const [logStatus, setLogStatus] = useState<'completed' | 'failed'>('completed');
  const [logDurationMs, setLogDurationMs] = useState<string>('42');
  const [logOperator, setLogOperator] = useState<string>('bench-lead');
  const [logNotes, setLogNotes] = useState<string>('');
  const [isSubmittingRun, setIsSubmittingRun] = useState<boolean>(false);
  const [submitFeedback, setSubmitFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (selectedProfile?.name && !showLogForm) {
      setLogModel(selectedProfile.name);
    }
  }, [selectedProfile?.name, showLogForm]);

  const fetchStagingRuns = useCallback(async (manual = false) => {
    if (manual) setIsRefreshing(true);
    try {
      const res = await fetch('/api/v1/staging/runs?limit=100', {
        headers: {
          Accept: 'application/json',
          'X-PowerStage-Client': 'web-ui',
        },
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`Staging API returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as { ok?: boolean; runs?: ServerStagingRun[] };
      if (Array.isArray(data.runs)) {
        setServerRuns(data.runs);
      }
      setFetchError(null);
      setLastSyncedMs(Date.now());
      setNowMs(Date.now());
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reach staging telemetry API.';
      setFetchError(msg);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Initial load + 5-second live polling + external refresh trigger
  useEffect(() => {
    fetchStagingRuns(false);
  }, [fetchStagingRuns]);

  useEffect(() => {
    if (externalRefreshNonce > 0) {
      fetchStagingRuns(false);
    }
  }, [externalRefreshNonce, fetchStagingRuns]);

  useEffect(() => {
    const onRunRecorded = () => {
      void fetchStagingRuns(false);
    };
    window.addEventListener(STAGING_RUN_RECORDED_EVENT, onRunRecorded);
    return () => window.removeEventListener(STAGING_RUN_RECORDED_EVENT, onRunRecorded);
  }, [fetchStagingRuns]);

  useEffect(() => {
    if (!livePolling) return;
    const pollTimer = setInterval(() => {
      fetchStagingRuns(false);
    }, 5000);
    return () => clearInterval(pollTimer);
  }, [livePolling, fetchStagingRuns]);

  // Keep clock fresh every 30s so active shift bucket stays aligned
  useEffect(() => {
    const clockTimer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(clockTimer);
  }, []);

  const shiftWindow = useMemo(() => resolveShiftWindow(shiftPreset, nowMs), [shiftPreset, nowMs]);

  const effectiveBucketMinutes: BucketMinutes =
    shiftPreset === 'rolling_60m' ? 5 : bucketMinutes === 5 ? 30 : bucketMinutes;

  // Normalize & merge real backend runs with real local session WebUSB/ADB staging runs
  const allNormalizedEvents = useMemo<NormalizedStagingEvent[]>(() => {
    const fromServer: NormalizedStagingEvent[] = serverRuns
      .map((r): NormalizedStagingEvent | null => {
        const ts = Date.parse(r.recordedAtUtc);
        if (Number.isNaN(ts)) return null;
        return {
          id: r.runId,
          timestampMs: ts,
          recordedAtIso: r.recordedAtUtc,
          deviceSerial: r.deviceSerial,
          deviceModel: r.deviceModel || 'Unknown Android Device',
          profileId: r.profileId || 'generic',
          method: r.method || 'flag_setup_complete',
          transport: (r.transport || 'WEBUSB_ADB').toUpperCase(),
          outcome: r.status === 'completed' ? 'success' : 'failed',
          rawStatus: r.status,
          durationMs: Number.isFinite(r.durationMs) ? r.durationMs : 0,
          operator: r.operator || 'bench-operator',
          source: 'server',
          receiptSha256: r.receiptSha256,
          verificationOutput: r.verificationOutput,
        };
      })
      .filter((item): item is NormalizedStagingEvent => item !== null);

    const fromSession: NormalizedStagingEvent[] = bootLatencyHistory.map((h) => {
      const ts = parseSessionTimestampMs(h.timestamp, nowMs);
      return {
        id: `session-${h.sequence}-${h.label}`,
        timestampMs: ts,
        recordedAtIso: new Date(ts).toISOString(),
        deviceSerial: h.label || `USB-${h.sequence}`,
        deviceModel: h.profile || selectedProfile?.name || 'Local WebUSB Target',
        profileId: selectedProfile?.id || 'local-session',
        method: 'oobe_stage',
        transport: 'WEBUSB_ADB',
        outcome: h.success ? 'success' : 'failed',
        rawStatus: h.success ? 'completed' : 'failed',
        durationMs: Math.round(h.latencyMs),
        operator: 'local-session',
        source: 'session' as const,
      };
    });

    return [...fromServer, ...fromSession].sort((a, b) => b.timestampMs - a.timestampMs);
  }, [serverRuns, bootLatencyHistory, nowMs, selectedProfile]);

  const availableTransports = useMemo(() => {
    const set = new Set<string>(['WEBUSB_ADB', 'HOST_ADB', 'FASTBOOT', 'QR_ZTE']);
    allNormalizedEvents.forEach((e) => {
      if (e.transport) set.add(e.transport);
    });
    return Array.from(set);
  }, [allNormalizedEvents]);

  // Filter events strictly to the active shift window & transport filter
  const shiftEvents = useMemo(() => {
    return allNormalizedEvents.filter((ev) => {
      if (ev.timestampMs < shiftWindow.startMs || ev.timestampMs >= shiftWindow.endMs) {
        return false;
      }
      if (transportFilter !== 'ALL' && ev.transport !== transportFilter) {
        return false;
      }
      return true;
    });
  }, [allNormalizedEvents, shiftWindow, transportFilter]);

  // Build Recharts time-series buckets across the shift window
  const chartBuckets = useMemo<ShiftBucketPoint[]>(() => {
    const stepMs = effectiveBucketMinutes * 60_000;
    const buckets: ShiftBucketPoint[] = [];

    for (let t = shiftWindow.startMs; t < shiftWindow.endMs; t += stepMs) {
      const bucketEnd = Math.min(t + stepMs, shiftWindow.endMs);
      buckets.push({
        bucketStartMs: t,
        bucketEndMs: bucketEnd,
        label: formatClock(t),
        rangeLabel: `${formatClock(t)} – ${formatClock(bucketEnd)}`,
        successful: 0,
        failed: 0,
        total: 0,
        successRate: null,
        avgDurationMs: null,
        isCurrentBucket: nowMs >= t && nowMs < bucketEnd,
      });
    }

    const durationSums = new Array<number>(buckets.length).fill(0);
    const durationCounts = new Array<number>(buckets.length).fill(0);

    for (const ev of shiftEvents) {
      const idx = Math.floor((ev.timestampMs - shiftWindow.startMs) / stepMs);
      if (idx >= 0 && idx < buckets.length) {
        const b = buckets[idx];
        if (ev.outcome === 'success') {
          b.successful += 1;
        } else {
          b.failed += 1;
        }
        b.total += 1;
        if (ev.durationMs > 0) {
          durationSums[idx] += ev.durationMs;
          durationCounts[idx] += 1;
        }
      }
    }

    buckets.forEach((b, idx) => {
      if (b.total > 0) {
        b.successRate = Math.round((b.successful / b.total) * 1000) / 10;
      }
      if (durationCounts[idx] > 0) {
        b.avgDurationMs = Math.round(durationSums[idx] / durationCounts[idx]);
      }
    });

    return buckets;
  }, [shiftEvents, shiftWindow, effectiveBucketMinutes, nowMs]);

  const currentBucketLabel = useMemo(() => {
    const active = chartBuckets.find((b) => b.isCurrentBucket);
    return active?.label ?? null;
  }, [chartBuckets]);

  // Aggregate shift KPI metrics
  const metrics = useMemo(() => {
    let successful = 0;
    let failed = 0;
    let durSum = 0;
    let durCount = 0;

    for (const ev of shiftEvents) {
      if (ev.outcome === 'success') successful += 1;
      else failed += 1;
      if (ev.durationMs > 0) {
        durSum += ev.durationMs;
        durCount += 1;
      }
    }

    const total = successful + failed;
    const successRatePct = total > 0 ? Math.round((successful / total) * 1000) / 10 : null;
    const avgDurationMs = durCount > 0 ? Math.round(durSum / durCount) : null;

    // Peak units/hr extrapolated from the highest-volume bucket
    const multiplierToHour = 60 / effectiveBucketMinutes;
    const peakBucketVolume = chartBuckets.reduce((max, b) => Math.max(max, b.total), 0);
    const peakHourlyThroughput = Math.round(peakBucketVolume * multiplierToHour);

    return {
      successful,
      failed,
      total,
      successRatePct,
      avgDurationMs,
      peakHourlyThroughput,
    };
  }, [shiftEvents, chartBuckets, effectiveBucketMinutes]);

  // Notify parent WarehouseFleetDashboard so JSON audit, Shift PDF, and Manifest Tracker sync live
  useEffect(() => {
    const summary: ShiftThroughputSummary = {
      shiftLabel: shiftWindow.label,
      windowStartIso: new Date(shiftWindow.startMs).toISOString(),
      windowEndIso: new Date(shiftWindow.endMs).toISOString(),
      successfulStagings: metrics.successful,
      failedStagings: metrics.failed,
      totalStagings: metrics.total,
      successRatePct: metrics.successRatePct,
      peakHourlyThroughput: metrics.peakHourlyThroughput,
      avgDurationMs: metrics.avgDurationMs,
    };

    onSummaryChange?.(summary);

    if (onSnapshotChange) {
      onSnapshotChange({
        summary,
        buckets: chartBuckets.map((b) => ({
          rangeLabel: b.rangeLabel,
          successful: b.successful,
          failed: b.failed,
          total: b.total,
          successRate: b.successRate,
          avgDurationMs: b.avgDurationMs,
        })),
        runs: shiftEvents.map((ev) => ({
          id: ev.id,
          recordedAtIso: ev.recordedAtIso,
          deviceSerial: ev.deviceSerial,
          deviceModel: ev.deviceModel,
          transport: ev.transport,
          operator: ev.operator,
          durationMs: ev.durationMs,
          outcome: ev.outcome,
          rawStatus: ev.rawStatus,
          receiptSha256: ev.receiptSha256,
          verificationOutput: ev.verificationOutput,
        })),
      });
    }
  }, [metrics, shiftWindow, chartBuckets, shiftEvents, onSummaryChange, onSnapshotChange]);

  const filteredShiftFeed = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return shiftEvents.slice(0, 12);
    return shiftEvents
      .filter(
        (ev) =>
          ev.deviceSerial.toLowerCase().includes(q) ||
          ev.deviceModel.toLowerCase().includes(q) ||
          ev.operator.toLowerCase().includes(q) ||
          ev.method.toLowerCase().includes(q) ||
          ev.transport.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [shiftEvents, searchQuery]);

  const handleRecordStagingRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSerial = logSerial.trim();
    if (!cleanSerial) {
      setSubmitFeedback({ kind: 'err', text: 'Enter a device serial number to record this staging run.' });
      return;
    }

    setIsSubmittingRun(true);
    setSubmitFeedback(null);
    try {
      const res = await fetch('/api/v1/staging/runs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
        },
        body: JSON.stringify({
          deviceSerial: cleanSerial,
          deviceModel: logModel.trim() || selectedProfile?.name || 'Android Target',
          profileId: selectedProfile?.id || 'google-pixel-10',
          method: logMethod,
          transport: logTransport,
          status: logStatus,
          durationMs: Math.max(0, Number(logDurationMs) || 0),
          verificationOutput:
            logNotes.trim() ||
            (logStatus === 'completed'
              ? 'SETUP=1 PROV=1 (OOBE Exit Confirmed)'
              : 'ERR: ADB shell timeout or FRP policy block'),
          operator: logOperator.trim() || 'bench-lead',
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        run?: ServerStagingRun;
      };

      if (!res.ok || !payload.ok || !payload.run) {
        throw new Error(payload.error || `Failed to log staging run (HTTP ${res.status}).`);
      }

      setServerRuns((prev) => [payload.run!, ...prev]);
      setLastSyncedMs(Date.now());
      setNowMs(Date.now());
      setLogSerial('');
      setLogNotes('');
      setSubmitFeedback({
        kind: 'ok',
        text: `Signed receipt ${payload.run.runId} recorded (${logStatus === 'completed' ? 'Successful' : 'Failed'} staging run).`,
      });
      onLogTelemetry?.(
        logStatus === 'completed' ? 'success' : 'warn',
        `Shift throughput recorded: ${cleanSerial} (${logStatus === 'completed' ? 'Stage OK' : 'Stage Failed'})`
      );
    } catch (err: unknown) {
      setSubmitFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to record staging run.',
      });
    } finally {
      setIsSubmittingRun(false);
    }
  };

  const maxBucketTotal = useMemo(
    () => Math.max(4, ...chartBuckets.map((b) => b.total)),
    [chartBuckets]
  );

  return (
    <section
      aria-label="Fleet Staging Throughput Dashboard"
      className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden"
    >
      {/* Top Bar: Title, Shift Context & Live Controls */}
      <div className="px-5 sm:px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
              Fleet Staging Throughput
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 font-medium">
              {shiftWindow.label}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {lastSyncedMs ? `Synced ${formatClockWithSeconds(lastSyncedMs)}` : 'Syncing telemetry…'}
            </span>
          </div>
          <h3 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Successful vs. Failed Staging Runs Over Time
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLivePolling((prev) => !prev)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              livePolling
                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
            title={livePolling ? 'Pause 5-second live polling' : 'Resume 5-second live polling'}
          >
            {livePolling ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{livePolling ? 'Live 5s Poll' : 'Polling Paused'}</span>
          </button>

          <button
            type="button"
            onClick={() => fetchStagingRuns(true)}
            disabled={isRefreshing}
            className="px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowLogForm((v) => !v);
              setSubmitFeedback(null);
            }}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 shadow-xs"
          >
            {showLogForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showLogForm ? 'Close Logger' : 'Record Staging Result'}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Operator Staging Logger (Real POST /api/v1/staging/runs) */}
      {showLogForm && (
        <form
          onSubmit={handleRecordStagingRun}
          className="px-5 sm:px-6 py-4 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Record Signed Shift Staging Event
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Persists an ECDSA-signed staging run to <code className="font-mono text-slate-800 dark:text-slate-200">/api/v1/staging/runs</code> and plots it immediately in the current shift timeline.
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setLogStatus('completed')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  logStatus === 'completed'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Successful Run</span>
              </button>
              <button
                type="button"
                onClick={() => setLogStatus('failed')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  logStatus === 'failed'
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Failed Run</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400 block">Device Serial *</span>
              <input
                type="text"
                value={logSerial}
                onChange={(e) => setLogSerial(e.target.value)}
                placeholder="e.g. R5CW804K91P"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400 block">Device Model</span>
              <input
                type="text"
                value={logModel}
                onChange={(e) => setLogModel(e.target.value)}
                placeholder="Samsung Galaxy S24"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400 block">Transport</span>
              <select
                value={logTransport}
                onChange={(e) => setLogTransport(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              >
                <option value="WEBUSB_ADB">WEBUSB_ADB</option>
                <option value="HOST_ADB">HOST_ADB</option>
                <option value="FASTBOOT">FASTBOOT</option>
                <option value="QR_ZTE">QR_ZTE</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400 block">Method</span>
              <select
                value={logMethod}
                onChange={(e) => setLogMethod(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              >
                <option value="flag_setup_complete">flag_setup_complete</option>
                <option value="testdpc_do">testdpc_do</option>
                <option value="launch_deferred_setup">launch_deferred_setup</option>
                <option value="zero_touch_qr">zero_touch_qr</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400 block">Latency (ms)</span>
              <input
                type="number"
                min={0}
                max={600000}
                value={logDurationMs}
                onChange={(e) => setLogDurationMs(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono tabular-nums text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400 block">Operator</span>
              <input
                type="text"
                value={logOperator}
                onChange={(e) => setLogOperator(e.target.value)}
                placeholder="bench-lead"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
            </label>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <input
              type="text"
              value={logNotes}
              onChange={(e) => setLogNotes(e.target.value)}
              placeholder={
                logStatus === 'completed'
                  ? 'Optional verification note (default: SETUP=1 PROV=1)'
                  : 'Failure reason (e.g. FRP lock active, USB unauthorized, ADB timeout)'
              }
              className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
            />
            <button
              type="submit"
              disabled={isSubmittingRun}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {isSubmittingRun ? 'Signing & Logging…' : 'Sign & Record Run'}
            </button>
          </div>

          {submitFeedback && (
            <div
              className={`text-xs font-medium flex items-center gap-1.5 ${
                submitFeedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
              }`}
            >
              {submitFeedback.kind === 'ok' ? (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{submitFeedback.text}</span>
            </div>
          )}
        </form>
      )}

      {/* Structured Shift KPI Strip (Single-Elevation, Subtle Dividers, Tabular Numerals) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
        <div className="px-5 py-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Successful Runs</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-emerald-700 dark:text-emerald-400">
            {metrics.successful.toLocaleString()}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Confirmed OOBE exits</div>
        </div>

        <div className="px-5 py-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Failed Runs</span>
            <XCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-red-600 dark:text-red-400">
            {metrics.failed.toLocaleString()}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Errors, FRP blocks &amp; partials</div>
        </div>

        <div className="px-5 py-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>First-Pass Yield</span>
            <TrendingUp className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
            {metrics.successRatePct !== null ? `${metrics.successRatePct.toFixed(1)}%` : '--'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {metrics.total} total shift attempt{metrics.total === 1 ? '' : 's'}
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Peak Run Rate</span>
            <BarChart3 className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
            {metrics.peakHourlyThroughput.toLocaleString()}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1">/hr</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Peak bucket pace</div>
        </div>

        <div className="px-5 py-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Avg Stage Time</span>
            <Clock className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
          </div>
          <div className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
            {metrics.avgDurationMs !== null ? (
              <>
                {metrics.avgDurationMs.toLocaleString()}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1">ms</span>
              </>
            ) : (
              '--'
            )}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Measured execution latency</div>
        </div>
      </div>

      {/* Filter & Granularity Control Bar */}
      <div className="px-5 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
        {/* Shift Selector */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mr-1">
            Shift:
          </span>
          {(
            [
              { id: 'current', label: 'Current Shift' },
              { id: 'rolling_60m', label: 'Live 60m' },
              { id: 'day', label: 'Day (06–14)' },
              { id: 'swing', label: 'Swing (14–22)' },
              { id: 'night', label: 'Night (22–06)' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setShiftPreset(opt.id)}
              className={`px-2.5 py-1.5 rounded-lg font-medium transition cursor-pointer whitespace-nowrap shrink-0 border ${
                shiftPreset === opt.id
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Bucket Interval, Transport & Chart Mode */}
        <div className="flex flex-wrap items-center gap-2">
          {shiftPreset !== 'rolling_60m' && (
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5">
              {([15, 30, 60] as const).map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setBucketMinutes(mins)}
                  className={`px-2.5 py-1 rounded-md font-mono tabular-nums font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                    effectiveBucketMinutes === mins
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {mins === 60 ? '1h' : `${mins}m`}
                </button>
              ))}
            </div>
          )}

          <select
            aria-label="Filter by transport"
            value={transportFilter}
            onChange={(e) => setTransportFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-mono text-xs cursor-pointer focus:outline-none focus:border-blue-600"
          >
            <option value="ALL">All Transports</option>
            {availableTransports.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5">
            <button
              type="button"
              onClick={() => setChartMode('composed')}
              className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                chartMode === 'composed'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Bars + Yield
            </button>
            <button
              type="button"
              onClick={() => setChartMode('area')}
              className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                chartMode === 'area'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Area Trend
            </button>
          </div>
        </div>
      </div>

      {/* Main Recharts Visualization Canvas */}
      <div className="px-5 sm:px-6 py-5 space-y-4">
        {fetchError && (
          <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Backend telemetry polling warning: {fetchError}. Local session events remain active.</span>
            </span>
            <button
              type="button"
              onClick={() => fetchStagingRuns(true)}
              className="underline font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Inline Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-slate-700 dark:text-slate-300 font-medium">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
              <span>Successful Runs</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
              <span>Failed Runs</span>
            </span>
            {chartMode === 'composed' && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-0.5 bg-blue-600 dark:bg-blue-400 inline-block" />
                <span>Pass Rate (%)</span>
              </span>
            )}
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Interval: {effectiveBucketMinutes} min buckets
          </span>
        </div>

        {/* Chart Area with Loading / Populated / Empty Handling */}
        <div className="relative h-72 sm:h-80 w-full">
          {isLoading ? (
            <div className="h-full w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-6 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="h-3 w-40 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-2.5 w-64 rounded bg-slate-200/70 dark:bg-slate-800/70" />
              </div>
              <div className="grid grid-cols-12 items-end gap-2 h-44">
                {[35, 55, 42, 70, 62, 48, 80, 66, 52, 40, 60, 45].map((pct, i) => (
                  <div
                    key={i}
                    style={{ height: `${pct}%` }}
                    className="rounded-t bg-slate-200/80 dark:bg-slate-800"
                  />
                ))}
              </div>
            </div>
          ) : (
            <>
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'composed' ? (
                  <ComposedChart
                    data={chartBuckets}
                    margin={{ top: 12, right: 8, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#1e293b' : '#e2e8f0'} vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke={isDark ? '#94a3b8' : '#64748b'}
                      fontSize={11}
                      tickLine={false}
                      axisLine={{ stroke: isDark ? '#334155' : '#cbd5e1' }}
                      minTickGap={18}
                    />
                    <YAxis
                      yAxisId="counts"
                      stroke={isDark ? '#94a3b8' : '#64748b'}
                      fontSize={11}
                      allowDecimals={false}
                      domain={[0, Math.ceil(maxBucketTotal * 1.15)]}
                      tickLine={false}
                      axisLine={{ stroke: isDark ? '#334155' : '#cbd5e1' }}
                    />
                    <YAxis
                      yAxisId="rate"
                      orientation="right"
                      stroke={isDark ? '#60a5fa' : '#2563eb'}
                      fontSize={11}
                      domain={[0, 100]}
                      tickLine={false}
                      axisLine={false}
                      unit="%"
                      width={38}
                    />
                    <Tooltip
                      cursor={{ fill: isDark ? 'rgba(51, 65, 85, 0.28)' : 'rgba(148, 163, 184, 0.12)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const point = payload[0].payload as ShiftBucketPoint;
                        return (
                          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 shadow-lg text-xs min-w-[210px] space-y-1.5">
                            <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-1.5">
                              <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                                {point.rangeLabel}
                              </span>
                              {point.isCurrentBucket && (
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                                  Now
                                </span>
                              )}
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-xs bg-emerald-600" />
                                Successful
                              </span>
                              <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                {point.successful}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-xs bg-red-600" />
                                Failed
                              </span>
                              <span className="font-mono tabular-nums font-bold text-red-600 dark:text-red-400">
                                {point.failed}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-100 dark:border-slate-800">
                              <span className="text-slate-600 dark:text-slate-400">Pass Rate</span>
                              <span className="font-mono tabular-nums font-bold text-blue-600 dark:text-blue-400">
                                {point.successRate !== null ? `${point.successRate.toFixed(1)}%` : '--'}
                              </span>
                            </div>
                            {point.avgDurationMs !== null && (
                              <div className="flex items-center justify-between gap-4 text-[11px]">
                                <span className="text-slate-500 dark:text-slate-400">Avg Latency</span>
                                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                  {point.avgDurationMs} ms
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      }}
                    />
                    {currentBucketLabel && (
                      <ReferenceLine
                        yAxisId="counts"
                        x={currentBucketLabel}
                        stroke={isDark ? '#60a5fa' : '#2563eb'}
                        strokeDasharray="4 4"
                        label={{
                          value: 'Now',
                          position: 'insideTopRight',
                          fill: isDark ? '#60a5fa' : '#2563eb',
                          fontSize: 10,
                          fontWeight: 600,
                        }}
                      />
                    )}
                    <Bar
                      yAxisId="counts"
                      dataKey="successful"
                      name="Successful Runs"
                      stackId="stagingRuns"
                      fill="#16a34a"
                      radius={[0, 0, 0, 0]}
                      maxBarSize={28}
                    />
                    <Bar
                      yAxisId="counts"
                      dataKey="failed"
                      name="Failed Runs"
                      stackId="stagingRuns"
                      fill="#dc2626"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                    />
                    <Line
                      yAxisId="rate"
                      type="monotone"
                      dataKey="successRate"
                      name="Pass Rate (%)"
                      stroke={isDark ? '#60a5fa' : '#2563eb'}
                      strokeWidth={2}
                      connectNulls
                      dot={{ r: 3, fill: isDark ? '#60a5fa' : '#2563eb', stroke: isDark ? '#0f172a' : '#ffffff', strokeWidth: 1.5 }}
                      activeDot={{ r: 5, fill: isDark ? '#60a5fa' : '#2563eb', stroke: isDark ? '#0f172a' : '#ffffff', strokeWidth: 2 }}
                    />
                  </ComposedChart>
                ) : (
                  <AreaChart
                    data={chartBuckets}
                    margin={{ top: 12, right: 12, left: -16, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="fleetStageSuccessGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#16a34a" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#16a34a" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="fleetStageFailGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#dc2626" stopOpacity={0.26} />
                        <stop offset="95%" stopColor="#dc2626" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#1e293b' : '#e2e8f0'} vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke={isDark ? '#94a3b8' : '#64748b'}
                      fontSize={11}
                      tickLine={false}
                      axisLine={{ stroke: isDark ? '#334155' : '#cbd5e1' }}
                      minTickGap={18}
                    />
                    <YAxis
                      stroke={isDark ? '#94a3b8' : '#64748b'}
                      fontSize={11}
                      allowDecimals={false}
                      domain={[0, Math.ceil(maxBucketTotal * 1.15)]}
                      tickLine={false}
                      axisLine={{ stroke: isDark ? '#334155' : '#cbd5e1' }}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const point = payload[0].payload as ShiftBucketPoint;
                        return (
                          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 shadow-lg text-xs min-w-[200px] space-y-1.5">
                            <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-1">
                              {point.rangeLabel}
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-slate-600 dark:text-slate-400">Successful Runs</span>
                              <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                {point.successful}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-slate-600 dark:text-slate-400">Failed Runs</span>
                              <span className="font-mono tabular-nums font-bold text-red-600 dark:text-red-400">
                                {point.failed}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-100 dark:border-slate-800">
                              <span className="text-slate-600 dark:text-slate-400">Pass Rate</span>
                              <span className="font-mono tabular-nums font-bold text-blue-600 dark:text-blue-400">
                                {point.successRate !== null ? `${point.successRate.toFixed(1)}%` : '--'}
                              </span>
                            </div>
                          </div>
                        );
                      }}
                    />
                    {currentBucketLabel && (
                      <ReferenceLine
                        x={currentBucketLabel}
                        stroke={isDark ? '#60a5fa' : '#2563eb'}
                        strokeDasharray="4 4"
                        label={{
                          value: 'Now',
                          position: 'insideTopRight',
                          fill: isDark ? '#60a5fa' : '#2563eb',
                          fontSize: 10,
                          fontWeight: 600,
                        }}
                      />
                    )}
                    <Area
                      type="monotone"
                      dataKey="successful"
                      name="Successful Runs"
                      stroke="#16a34a"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#fleetStageSuccessGrad)"
                      dot={{ r: 2.5, fill: '#16a34a', strokeWidth: 0 }}
                      activeDot={{ r: 5, fill: '#16a34a', stroke: isDark ? '#0f172a' : '#ffffff', strokeWidth: 2 }}
                    />
                    <Area
                      type="monotone"
                      dataKey="failed"
                      name="Failed Runs"
                      stroke="#dc2626"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#fleetStageFailGrad)"
                      dot={{ r: 2.5, fill: '#dc2626', strokeWidth: 0 }}
                      activeDot={{ r: 5, fill: '#dc2626', stroke: isDark ? '#0f172a' : '#ffffff', strokeWidth: 2 }}
                    />
                  </AreaChart>
                )}
              </ResponsiveContainer>

              {/* Transparent Empty-State Overlay when no staging runs exist in this shift window */}
              {shiftEvents.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="pointer-events-auto max-w-md mx-4 px-5 py-4 rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-sm text-center space-y-2">
                    <Activity className="w-5 h-5 text-blue-600 dark:text-blue-400 mx-auto" />
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      No Staging Runs Logged in {shiftWindow.label}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      Execute a WebUSB/ADB staging run from any bench or log a signed run directly to populate live successful vs. failed throughput for this shift.
                    </p>
                    <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowLogForm(true)}
                        className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                      >
                        Log First Shift Run
                      </button>
                      {allNormalizedEvents.length > 0 && shiftPreset !== 'current' && (
                        <button
                          type="button"
                          onClick={() => setShiftPreset('current')}
                          className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                        >
                          Jump to Current Shift
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Compact Shift Staging Event Ledger */}
      <div className="border-t border-slate-200 dark:border-slate-800 px-5 sm:px-6 py-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Shift Staging Ledger
            </h4>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              ({shiftEvents.length} in window · {allNormalizedEvents.length} total stored)
            </span>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter serial, model, operator…"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-blue-600"
            />
          </div>
        </div>

        {filteredShiftFeed.length === 0 ? (
          <div className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
            {shiftEvents.length === 0
              ? 'Waiting for signed bench runs or live WebUSB staging completions in this shift.'
              : 'No shift staging records match your search filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold">
                  <th className="py-2 px-2.5">Time</th>
                  <th className="py-2 px-2.5">Device Serial</th>
                  <th className="py-2 px-2.5">Model</th>
                  <th className="py-2 px-2.5">Transport</th>
                  <th className="py-2 px-2.5">Operator</th>
                  <th className="py-2 px-2.5 text-right">Duration</th>
                  <th className="py-2 px-2.5 text-right">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredShiftFeed.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <td className="py-2.5 px-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {formatClockWithSeconds(ev.timestampMs)}
                    </td>
                    <td className="py-2.5 px-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {ev.deviceSerial}
                    </td>
                    <td className="py-2.5 px-2.5 text-slate-700 dark:text-slate-300 max-w-[180px] truncate">
                      {ev.deviceModel}
                    </td>
                    <td className="py-2.5 px-2.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {ev.transport}
                    </td>
                    <td className="py-2.5 px-2.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {ev.operator}
                    </td>
                    <td className="py-2.5 px-2.5 font-mono tabular-nums text-slate-700 dark:text-slate-300 text-right whitespace-nowrap">
                      {ev.durationMs > 0 ? `${ev.durationMs} ms` : '--'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                      {ev.outcome === 'success' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Success</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-red-600 dark:text-red-400">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{ev.rawStatus === 'partial' ? 'Partial' : 'Failed'}</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
