/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  Building2,
  Layers,
  Activity,
  Download,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Smartphone,
  HardDrive,
  FileText,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Radio,
  Webhook,
  Plus,
  Trash2,
  Send,
} from 'lucide-react';
import type { BootLatencyRecord } from './BootLatencyChart';
import type { OEMProfile } from '../types';
import {
  FleetStagingThroughputDashboard,
  type ShiftThroughputSummary,
  type ShiftThroughputSnapshot,
} from './FleetStagingThroughputDashboard';
import { WarehouseBatchManifestTracker } from './WarehouseBatchManifestTracker';
import {
  generateShiftHandoverPdf,
  type ManifestAuditSnapshot,
} from '../utils/shiftHandoverPdfGenerator';
import { WorkbenchIllustrationCard } from './WorkbenchIllustrationCard';
import {
  FleetRealtimeClient,
  getOrCreateLocalStationId,
  type LiveFleetEvent,
  type LiveFleetStation,
} from '../utils/fleetRealtimeClient';
import { unifiedConsoleBridge, getVerifiedLiveChannels } from '../utils/unifiedConsoleBridge';

const HANDOVER_META_STORAGE_KEY = 'powerstage_shift_handover_meta_v1';

interface HandoverMetadata {
  facilityName: string;
  outgoingSupervisor: string;
  incomingSupervisor: string;
  handoverNotes: string;
}

const DEFAULT_HANDOVER_META: HandoverMetadata = {
  facilityName: 'PowerStage Central Staging Depot',
  outgoingSupervisor: '',
  incomingSupervisor: '',
  handoverNotes: '',
};

function loadHandoverMeta(): HandoverMetadata {
  try {
    const raw = localStorage.getItem(HANDOVER_META_STORAGE_KEY);
    if (!raw) return DEFAULT_HANDOVER_META;
    const parsed = JSON.parse(raw) as Partial<HandoverMetadata>;
    return {
      facilityName: parsed.facilityName ?? DEFAULT_HANDOVER_META.facilityName,
      outgoingSupervisor: parsed.outgoingSupervisor ?? '',
      incomingSupervisor: parsed.incomingSupervisor ?? '',
      handoverNotes: parsed.handoverNotes ?? '',
    };
  } catch {
    return DEFAULT_HANDOVER_META;
  }
}

interface WarehouseFleetDashboardProps {
  bootLatencyHistory?: BootLatencyRecord[];
  selectedProfile?: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

interface StagingBench {
  id: string;
  name: string;
  technician: string;
  activeProfile: string;
  unitsToday: number;
  status: 'active' | 'idle' | 'warning';
  activeHubPorts: number;
  lastJobDurationMs: number;
}

export const WarehouseFleetDashboard: React.FC<WarehouseFleetDashboardProps> = ({
  bootLatencyHistory = [],
  selectedProfile,
  onLogTelemetry
}) => {
  const [benches, setBenches] = useState<StagingBench[]>([]);
  const [usbEndpointCount, setUsbEndpointCount] = useState<number>(0);
  const [shiftThroughput, setShiftThroughput] = useState<ShiftThroughputSummary | null>(null);
  const [shiftSnapshot, setShiftSnapshot] = useState<ShiftThroughputSnapshot | null>(null);
  const [manifestSummary, setManifestSummary] = useState<ManifestAuditSnapshot | null>(null);
  const [throughputRefreshNonce, setThroughputRefreshNonce] = useState<number>(0);

  const [handoverMeta, setHandoverMeta] = useState<HandoverMetadata>(() => loadHandoverMeta());
  const [showHandoverMeta, setShowHandoverMeta] = useState<boolean>(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [pdfFeedback, setPdfFeedback] = useState<string | null>(null);

  // Real-time WebSocket Multi-Bench Fleet Sync
  const [wsState, setWsState] = useState<'connecting' | 'connected' | 'reconnecting' | 'disconnected'>('connecting');
  const [liveStations, setLiveStations] = useState<LiveFleetStation[]>([]);
  const [liveEvents, setLiveEvents] = useState<LiveFleetEvent[]>([]);
  const fleetClientRef = useRef<FleetRealtimeClient | null>(null);
  const localStationIdRef = useRef<string>(getOrCreateLocalStationId());

  // Outbound HTTPS Webhook Automation State
  interface WebhookView {
    id: string;
    name: string;
    url: string;
    events: string[];
    hasSecret: boolean;
    enabled: boolean;
    createdAtIso: string;
    lastDeliveryAtIso?: string;
    lastStatusCode?: number;
    lastDeliveryOk?: boolean;
    lastError?: string;
  }
  const [webhooks, setWebhooks] = useState<WebhookView[]>([]);
  const [webhookName, setWebhookName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookEvents, setWebhookEvents] = useState<string[]>([
    'certificate.signed',
    'staging.completed',
    'safety.gate',
    'recovery.triggered',
  ]);
  const [webhookFeedback, setWebhookFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [webhookBusy, setWebhookBusy] = useState(false);

  const loadWebhooks = useCallback(async () => {
    try {
      const resp = await fetch('/api/v1/webhooks', {
        headers: { 'x-powerstage-client': 'web-ui' },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data?.ok && Array.isArray(data.webhooks)) {
        setWebhooks(data.webhooks);
      }
    } catch {
      // ignore offline webhook fetch error
    }
  }, []);

  useEffect(() => {
    void loadWebhooks();
  }, [loadWebhooks]);

  useEffect(() => {
    const client = new FleetRealtimeClient({
      onConnectionState: setWsState,
      onSnapshot: (stations, events) => {
        setLiveStations(stations);
        setLiveEvents(events.slice(0, 40));
      },
      onStationsUpdated: (stations) => {
        setLiveStations(stations);
      },
      onEvent: (evt) => {
        setLiveEvents((prev) => {
          if (prev.some((existing) => existing.id === evt.id)) return prev;
          return [evt, ...prev].slice(0, 40);
        });
      },
    });
    fleetClientRef.current = client;
    client.connect();

    return () => {
      client.dispose();
      fleetClientRef.current = null;
    };
  }, []);

  // Broadcast this station's real hardware/USB heartbeat whenever state updates
  useEffect(() => {
    const client = fleetClientRef.current;
    if (!client) return;
    const bridgeSnap = unifiedConsoleBridge.getSnapshot();
    const liveChannels = getVerifiedLiveChannels(bridgeSnap.channels).map((c) => c.shortLabel);
    client.sendStationHeartbeat({
      stationId: localStationIdRef.current,
      stationName: handoverMeta.facilityName || 'PowerStage Central Depot',
      technician: handoverMeta.outgoingSupervisor || 'Active Operator',
      activeProfile: selectedProfile ? `${selectedProfile.manufacturer} ${selectedProfile.name}` : 'Standby',
      usbEndpoints: usbEndpointCount,
      unitsToday: Math.max(usbEndpointCount, shiftThroughput?.totalStagings ?? 0),
      status: usbEndpointCount > 0 || liveChannels.length > 0 ? 'active' : 'idle',
      transports: liveChannels.length > 0 ? liveChannels : usbEndpointCount > 0 ? ['WebUSB'] : ['Standby'],
    });
  }, [
    wsState,
    handoverMeta.facilityName,
    handoverMeta.outgoingSupervisor,
    selectedProfile,
    usbEndpointCount,
    shiftThroughput?.totalStagings,
  ]);

  const handleRegisterWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (webhookBusy) return;
    setWebhookBusy(true);
    setWebhookFeedback(null);
    try {
      const resp = await fetch('/api/v1/webhooks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-powerstage-client': 'web-ui',
        },
        body: JSON.stringify({
          name: webhookName.trim() || 'Workshop Webhook',
          url: webhookUrl.trim(),
          secret: webhookSecret.trim() || undefined,
          events: webhookEvents,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.ok) {
        setWebhookFeedback({ ok: false, text: data?.error || 'Could not save webhook.' });
      } else {
        setWebhookName('');
        setWebhookUrl('');
        setWebhookSecret('');
        setWebhookFeedback({
          ok: true,
          text: `Registered HTTPS webhook "${data.webhook?.name}".`,
        });
        await loadWebhooks();
      }
    } finally {
      setWebhookBusy(false);
    }
  };

  const handleTestWebhook = async (id: string) => {
    setWebhookFeedback(null);
    try {
      const resp = await fetch(`/api/v1/webhooks/${encodeURIComponent(id)}/test`, {
        method: 'POST',
        headers: { 'x-powerstage-client': 'web-ui' },
      });
      const data = await resp.json().catch(() => ({}));
      const delivery = data?.delivery;
      setWebhookFeedback({
        ok: Boolean(data?.ok),
        text: data?.ok
          ? `Test webhook delivered (HTTP ${delivery?.statusCode ?? 200}).`
          : delivery?.error || data?.error || 'Webhook test delivery failed.',
      });
      await loadWebhooks();
    } catch {
      setWebhookFeedback({ ok: false, text: 'Network error while testing webhook.' });
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    try {
      const resp = await fetch(`/api/v1/webhooks/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'x-powerstage-client': 'web-ui' },
      });
      if (resp.ok) {
        setWebhookFeedback({ ok: true, text: 'Webhook removed.' });
        await loadWebhooks();
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(HANDOVER_META_STORAGE_KEY, JSON.stringify(handoverMeta));
    } catch {
      // Ignore storage quota errors
    }
  }, [handoverMeta]);

  const handleThroughputSummary = useCallback((summary: ShiftThroughputSummary) => {
    setShiftThroughput(summary);
  }, []);

  const handleThroughputSnapshot = useCallback((snapshot: ShiftThroughputSnapshot) => {
    setShiftSnapshot(snapshot);
  }, []);

  const handleManifestRunRecorded = useCallback(() => {
    setThroughputRefreshNonce((n) => n + 1);
  }, []);

  const scanConnectedBenches = async () => {
    const usb = (navigator as unknown as { usb?: { getDevices: () => Promise<Array<{ productName?: string; serialNumber?: string }>> } }).usb;
    if (!usb) {
      if (onLogTelemetry) {
        onLogTelemetry('warn', 'WebUSB unavailable in this browser session');
      }
      return;
    }
    try {
      const devices = await usb.getDevices();
      setUsbEndpointCount(devices.length);
      if (devices.length > 0) {
        const localBench: StagingBench = {
          id: 'bench-local',
          name: 'Local Station (WebUSB)',
          technician: 'Active Operator',
          activeProfile: devices.map((d) => d.productName || 'Android USB').join(', '),
          unitsToday: devices.length,
          status: 'active',
          activeHubPorts: devices.length,
          lastJobDurationMs: 0,
        };
        setBenches([localBench]);
        onLogTelemetry?.('success', `Detected ${devices.length} connected WebUSB bench endpoint(s)`);
      } else {
        setBenches([]);
        onLogTelemetry?.('info', 'No physical WebUSB devices attached to local bench');
      }
    } catch {
      setBenches([]);
    }
  };

  // Merge live WebSocket multi-bench stations with any local WebUSB bench scan
  const mergedBenches: StagingBench[] = React.useMemo(() => {
    const byId = new Map<string, StagingBench>();
    for (const s of liveStations) {
      byId.set(s.stationId, {
        id: s.stationId,
        name:
          s.stationId === localStationIdRef.current
            ? `${s.stationName} (This Station)`
            : s.stationName,
        technician: s.technician,
        activeProfile: s.activeProfile,
        unitsToday: s.unitsToday,
        status: s.status,
        activeHubPorts: s.usbEndpoints,
        lastJobDurationMs: 0,
      });
    }
    for (const b of benches) {
      if (!byId.has(b.id) && byId.size === 0) {
        byId.set(b.id, b);
      }
    }
    return Array.from(byId.values());
  }, [liveStations, benches]);

  const benchUnits = mergedBenches.reduce((acc, b) => acc + b.unitsToday, 0);
  const totalUnits = Math.max(benchUnits, shiftThroughput?.totalStagings ?? 0);
  const activeTechnicians = mergedBenches.filter(b => b.status === 'active').length;
  const canExportAudit = mergedBenches.length > 0 || (shiftThroughput?.totalStagings ?? 0) > 0;

  const handleDownloadShiftPdf = async () => {
    setIsGeneratingPdf(true);
    setPdfFeedback(null);
    try {
      const now = new Date();
      const summary: ShiftThroughputSummary = shiftSnapshot?.summary ?? shiftThroughput ?? {
        shiftLabel: 'Current Shift Window',
        windowStartIso: now.toISOString(),
        windowEndIso: now.toISOString(),
        successfulStagings: 0,
        failedStagings: 0,
        totalStagings: 0,
        successRatePct: null,
        peakHourlyThroughput: 0,
        avgDurationMs: null,
      };

      const result = await generateShiftHandoverPdf({
        facilityName: handoverMeta.facilityName,
        outgoingSupervisor: handoverMeta.outgoingSupervisor,
        incomingSupervisor: handoverMeta.incomingSupervisor,
        handoverNotes: handoverMeta.handoverNotes,
        activeBenches: activeTechnicians,
        usbEndpoints: usbEndpointCount,
        summary,
        buckets: shiftSnapshot?.buckets ?? [],
        runs: shiftSnapshot?.runs ?? [],
        manifest: manifestSummary,
      });

      setPdfFeedback(`Downloaded ${result.filename} (${result.reportId})`);
      onLogTelemetry?.(
        'success',
        `Downloaded Shift Handover PDF Audit Report: ${result.filename} (SHA-256 ${result.digestSha256.slice(0, 12)})`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'PDF generation failed';
      setPdfFeedback(`PDF error: ${msg}`);
      onLogTelemetry?.('warn', `Shift PDF export failed: ${msg}`);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const exportWarehouseReport = () => {
    const report = {
      facility: handoverMeta.facilityName || 'PowerStage Central Staging Depot',
      timestamp: new Date().toISOString(),
      metrics: {
        totalUnitsStagedToday: totalUnits,
        activeWorkstations: benches.length,
        connectedUsbEndpoints: usbEndpointCount,
      },
      shiftThroughput,
      manifestSummary,
      benches
    };

    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PowerStage-Fleet-Report-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);

    if (onLogTelemetry) {
      onLogTelemetry('success', `Exported Enterprise Warehouse Telemetry Report (${totalUnits} units)`);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Split Top Banner with Isometric 16-Port Hub Render */}
      <div className="p-5 sm:p-8 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm space-y-5">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          <div className="xl:col-span-7 flex flex-col justify-between gap-5">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                  Supervisory Operations Command
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {benches.length} Active Workstation Bench{benches.length === 1 ? '' : 'es'}
                </span>
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                Multi-Bench Warehouse Fleet HUD
              </h2>
              <p className="text-sm max-w-2xl leading-relaxed text-slate-600 dark:text-slate-400">
                Real-time workstation telemetry for enterprise depot operations managers: track connected WebUSB hubs, current-shift successful vs. failed staging throughput, and batch manifest progress.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={scanConnectedBenches}
                className="min-h-[40px] px-4 py-2 rounded-xl font-semibold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Scan Live USB Benches</span>
              </button>

              <button
                type="button"
                onClick={() => void handleDownloadShiftPdf()}
                disabled={isGeneratingPdf}
                className="min-h-[40px] px-4 py-2 rounded-xl font-semibold text-xs bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-900 shadow-sm transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <FileText className="w-4 h-4" />
                <span>{isGeneratingPdf ? 'Generating PDF...' : 'Download Shift PDF'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowHandoverMeta((v) => !v)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl font-semibold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <span>Handover Info</span>
                {showHandoverMeta ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={exportWarehouseReport}
                disabled={!canExportAudit}
                className="min-h-[40px] px-4 py-2 rounded-xl font-semibold text-xs bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white shadow-sm transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>Export Audit (JSON)</span>
              </button>
            </div>
          </div>

          <div className="xl:col-span-5 flex flex-col justify-center">
            <WorkbenchIllustrationCard illustrationId="warehouse_fleet" compact={true} />
          </div>
        </div>

        {/* Collapsible Supervisor Handover Metadata Bar */}
        {showHandoverMeta && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Facility Name
              </label>
              <input
                type="text"
                value={handoverMeta.facilityName}
                onChange={(e) =>
                  setHandoverMeta((prev) => ({ ...prev, facilityName: e.target.value }))
                }
                placeholder="PowerStage Central Staging Depot"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Outgoing Supervisor
              </label>
              <input
                type="text"
                value={handoverMeta.outgoingSupervisor}
                onChange={(e) =>
                  setHandoverMeta((prev) => ({ ...prev, outgoingSupervisor: e.target.value }))
                }
                placeholder="Name / Badge ID"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Incoming Supervisor
              </label>
              <input
                type="text"
                value={handoverMeta.incomingSupervisor}
                onChange={(e) =>
                  setHandoverMeta((prev) => ({ ...prev, incomingSupervisor: e.target.value }))
                }
                placeholder="Name / Badge ID"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Shift Handover Notes
              </label>
              <input
                type="text"
                value={handoverMeta.handoverNotes}
                onChange={(e) =>
                  setHandoverMeta((prev) => ({ ...prev, handoverNotes: e.target.value }))
                }
                placeholder="Rework pallets, hub status..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          </div>
        )}

        {pdfFeedback && (
          <div className="px-4 py-2 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{pdfFeedback}</span>
          </div>
        )}
      </div>

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        <div className="p-5 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">Shift Units Processed</span>
            <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="font-mono tabular-nums text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {totalUnits.toLocaleString()}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-2 font-medium">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              {shiftThroughput && shiftThroughput.totalStagings > 0
                ? `${shiftThroughput.successfulStagings} passed · ${shiftThroughput.failedStagings} failed`
                : benches.length > 0
                ? 'Live bench telemetry active'
                : 'Awaiting bench connection'}
            </span>
          </div>
        </div>

        <div className="p-5 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">USB Endpoints</span>
            <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="font-mono tabular-nums text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {usbEndpointCount} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">live</span>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-2">
            <span>Enumerated via WebUSB</span>
          </div>
        </div>

        <div className="p-5 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">Transport Policy</span>
            <ShieldCheck className="w-4 h-4 text-purple-600 dark:text-purple-400" />
          </div>
          <div className="font-mono text-xl font-bold tracking-tight text-emerald-700 dark:text-emerald-400 pt-1">
            LIVE HARDWARE
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-2">
            <span>Simulated telemetry disabled</span>
          </div>
        </div>

        <div className="p-5 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">Active Benches</span>
            <Building2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="font-mono tabular-nums text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {activeTechnicians} / {mergedBenches.length}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-2">
            <span>
              WebSocket {wsState === 'connected' ? 'Connected' : wsState === 'reconnecting' ? 'Reconnecting' : 'Connecting'}
            </span>
          </div>
        </div>
      </div>

      {/* Real-Time Recharts Fleet Staging Throughput Dashboard */}
      <FleetStagingThroughputDashboard
        bootLatencyHistory={bootLatencyHistory}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
        onSummaryChange={handleThroughputSummary}
        onSnapshotChange={handleThroughputSnapshot}
        externalRefreshNonce={throughputRefreshNonce}
      />

      {/* Bulk CSV / Excel Device Manifest Import & Live Reconciliation Tracker */}
      <WarehouseBatchManifestTracker
        runs={shiftSnapshot?.runs ?? []}
        selectedProfile={selectedProfile}
        onManifestSummaryChange={setManifestSummary}
        onRunRecorded={handleManifestRunRecorded}
        onLogTelemetry={onLogTelemetry}
      />

      {/* Bench Station Monitor Table (Real-Time WebSocket Multi-Bench Presence) */}
      <div className="p-6 rounded-3xl border overflow-hidden bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Live Multi-Bench Workstation Monitor</span>
          </h3>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Radio className={`w-3.5 h-3.5 ${wsState === 'connected' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'}`} />
            <span>
              {wsState === 'connected' ? 'WebSocket Live Stream' : 'Syncing Fleet Stream'} · {mergedBenches.length} Bench{mergedBenches.length === 1 ? '' : 'es'}
            </span>
          </span>
        </div>

        {mergedBenches.length === 0 ? (
          <div className="p-6 sm:p-8 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 flex flex-col md:flex-row items-center gap-6 text-xs text-slate-600 dark:text-slate-400">
            <div className="w-full md:w-64 shrink-0">
              <WorkbenchIllustrationCard
                illustrationId="warehouse_fleet"
                compact={true}
                showCaption={false}
              />
            </div>
            <div className="space-y-2 text-center md:text-left">
              <div className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100 text-sm">
                <HardDrive className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>Waiting for Live Workstation Benches</span>
              </div>
              <p className="max-w-lg text-slate-500 dark:text-slate-400 leading-relaxed">
                Open this Fleet HUD on multiple benches or attach physical Android handsets to a powered USB hub and click <strong>Scan Live USB Benches</strong> above to stream live multi-station presence.
              </p>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-3">Bench ID &amp; Name</th>
                  <th className="py-2.5 px-3">Lead Technician</th>
                  <th className="py-2.5 px-3">Active Target / Profile</th>
                  <th className="py-2.5 px-3">Connected Ports</th>
                  <th className="py-2.5 px-3">Units</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                {mergedBenches.map(bench => (
                  <tr key={bench.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition">
                    <td className="py-3 px-3 font-bold text-slate-900 dark:text-slate-100">
                      {bench.name}
                    </td>
                    <td className="py-3 px-3 font-sans font-medium text-slate-700 dark:text-slate-300">
                      {bench.technician}
                    </td>
                    <td className="py-3 px-3 text-blue-700 dark:text-blue-400">
                      {bench.activeProfile}
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-400 tabular-nums">
                      {bench.activeHubPorts} USB Endpoints
                    </td>
                    <td className="py-3 px-3 font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {bench.unitsToday} units
                    </td>
                    <td className={`py-3 px-3 font-semibold ${bench.status === 'active' ? 'text-emerald-700 dark:text-emerald-400' : bench.status === 'warning' ? 'text-amber-700 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}`}>
                      {bench.status.toUpperCase()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Real-Time Fleet Event Stream + Outbound Webhook Automation */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Live Fleet Event Stream */}
        <div className="p-6 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Activity className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Real-Time Fleet Event Stream</span>
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {liveEvents.length} recent
            </span>
          </div>
          {liveEvents.length === 0 ? (
            <div className="p-5 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              Safety-gate approvals, signed compliance certificates, recovery events, and bench join notifications stream here in real time over WebSockets.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-72 overflow-y-auto">
              {liveEvents.slice(0, 16).map((evt) => (
                <div key={evt.id} className="py-2.5 text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {evt.stationName}
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span
                        className={`font-mono ${
                          evt.severity === 'critical'
                            ? 'text-rose-600 dark:text-rose-400'
                            : evt.severity === 'warn'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-blue-600 dark:text-blue-400'
                        }`}
                      >
                        {evt.eventType}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                      {new Date(evt.timestampIso).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-snug">{evt.summary}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Outbound HTTPS Webhook Automation */}
        <div className="p-6 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Webhook className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Outbound Webhook Automation</span>
            </h3>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              HTTPS · HMAC-SHA256
            </span>
          </div>

          <form onSubmit={handleRegisterWebhook} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={webhookName}
                onChange={(e) => setWebhookName(e.target.value)}
                placeholder="Label (e.g. Slack Depot Alerts)"
                className="h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
              <input
                type="password"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder="Optional HMAC Signing Secret"
                className="h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex gap-2">
              <input
                type="url"
                required
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/... or ERP endpoint"
                className="flex-1 h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={webhookBusy || !webhookUrl.trim()}
                className="h-9 px-3.5 rounded-xl bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-3 text-[11px] text-slate-600 dark:text-slate-400">
              {(['certificate.signed', 'staging.completed', 'safety.gate', 'recovery.triggered'] as const).map((evtKey) => (
                <label key={evtKey} className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={webhookEvents.includes(evtKey)}
                    onChange={() =>
                      setWebhookEvents((prev) =>
                        prev.includes(evtKey) ? prev.filter((x) => x !== evtKey) : [...prev, evtKey]
                      )
                    }
                    className="accent-blue-600"
                  />
                  <span className="font-mono">{evtKey}</span>
                </label>
              ))}
            </div>
          </form>

          {webhookFeedback && (
            <div
              className={`px-3 py-2 rounded-xl border text-xs ${
                webhookFeedback.ok
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                  : 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
              }`}
            >
              {webhookFeedback.text}
            </div>
          )}

          {webhooks.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              No webhooks configured yet. Add any public HTTPS endpoint to receive signed event payloads automatically.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-xl">
              {webhooks.map((wh) => (
                <div key={wh.id} className="p-3 text-xs flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {wh.name}
                      {wh.hasSecret ? ' · HMAC Signed' : ''}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {wh.url}
                    </div>
                    {wh.lastDeliveryAtIso && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Last delivery: {wh.lastDeliveryOk ? `OK (${wh.lastStatusCode ?? 200})` : wh.lastError || 'Failed'}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleTestWebhook(wh.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      <span>Test</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteWebhook(wh.id)}
                      aria-label={`Remove webhook ${wh.name}`}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
