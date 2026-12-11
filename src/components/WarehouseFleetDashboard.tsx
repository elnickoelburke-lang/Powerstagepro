/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useCallback, useEffect } from 'react';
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

  const benchUnits = benches.reduce((acc, b) => acc + b.unitsToday, 0);
  const totalUnits = Math.max(benchUnits, shiftThroughput?.totalStagings ?? 0);
  const activeTechnicians = benches.filter(b => b.status === 'active').length;
  const canExportAudit = benches.length > 0 || (shiftThroughput?.totalStagings ?? 0) > 0;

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
            {activeTechnicians} / {benches.length}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-2">
            <span>{benches.length > 0 ? 'Station online' : 'No benches bound'}</span>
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

      {/* Bench Station Monitor Table */}
      <div className="p-6 rounded-3xl border overflow-hidden bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Technician Workstation Benches</span>
          </h3>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">Live WebUSB Enumeration</span>
        </div>

        {benches.length === 0 ? (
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
                <span>No Live Workstation Benches Bound</span>
              </div>
              <p className="max-w-lg text-slate-500 dark:text-slate-400 leading-relaxed">
                Attach physical Android handsets to a 16-port powered USB hub and click <strong>Scan Live USB Benches</strong> above to enumerate real device endpoints and shift throughput.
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
                  <th className="py-2.5 px-3">Connected Targets</th>
                  <th className="py-2.5 px-3">Connected Ports</th>
                  <th className="py-2.5 px-3">Units</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                {benches.map(bench => (
                  <tr key={bench.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition">
                    <td className="py-3 px-3 font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      <span>{bench.name}</span>
                    </td>
                    <td className="py-3 px-3 font-sans font-medium text-slate-700 dark:text-slate-300">
                      {bench.technician}
                    </td>
                    <td className="py-3 px-3 text-blue-700 dark:text-blue-400">
                      {bench.activeProfile}
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-400">
                      {bench.activeHubPorts} USB Endpoints
                    </td>
                    <td className="py-3 px-3 font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {bench.unitsToday} units
                    </td>
                    <td className="py-3 px-3 font-semibold text-emerald-700 dark:text-emerald-400">
                      {bench.status.toUpperCase()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
