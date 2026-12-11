/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  FileSpreadsheet,
  Upload,
  Download,
  Search,
  Trash2,
  CheckCircle2,
  XCircle,
  Clock,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import type { ManifestAuditSnapshot } from '../utils/shiftHandoverPdfGenerator';
import {
  parseManifestSpreadsheet,
  reconcileManifestWithRuns,
  exportReconciledManifestWorkbook,
  downloadManifestTemplate,
  type ManifestDeviceRow,
  type ShiftRunLookupItem,
} from '../utils/manifestSpreadsheet';

const MANIFEST_STORAGE_KEY = 'powerstage_warehouse_manifest_v1';
const PAGE_SIZE = 50;

interface StoredManifestPayload {
  manifestName: string;
  importedAtIso: string;
  rows: ManifestDeviceRow[];
}

interface WarehouseBatchManifestTrackerProps {
  runs: ShiftRunLookupItem[];
  selectedProfile?: OEMProfile;
  onManifestSummaryChange?: (summary: ManifestAuditSnapshot | null) => void;
  onRunRecorded?: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    message: string,
    command?: string
  ) => void;
}

type StatusFilter = 'all' | 'passed' | 'failed' | 'pending';

function loadStoredManifest(): StoredManifestPayload | null {
  try {
    const raw = localStorage.getItem(MANIFEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredManifestPayload>;
    if (!parsed || typeof parsed.manifestName !== 'string' || !Array.isArray(parsed.rows)) {
      return null;
    }
    return {
      manifestName: parsed.manifestName,
      importedAtIso: parsed.importedAtIso || new Date().toISOString(),
      rows: parsed.rows,
    };
  } catch {
    return null;
  }
}

export const WarehouseBatchManifestTracker: React.FC<WarehouseBatchManifestTrackerProps> = ({
  runs,
  selectedProfile,
  onManifestSummaryChange,
  onRunRecorded,
  onLogTelemetry,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [manifest, setManifest] = useState<StoredManifestPayload | null>(() => loadStoredManifest());
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [recordingSerial, setRecordingSerial] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (manifest) {
        localStorage.setItem(MANIFEST_STORAGE_KEY, JSON.stringify(manifest));
      } else {
        localStorage.removeItem(MANIFEST_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors cleanly
    }
  }, [manifest]);

  const reconciledDevices = useMemo(() => {
    if (!manifest) return [];
    return reconcileManifestWithRuns(manifest.rows, runs);
  }, [manifest, runs]);

  const stats = useMemo(() => {
    if (!manifest || reconciledDevices.length === 0) {
      return {
        totalDevices: 0,
        passedCount: 0,
        failedCount: 0,
        pendingCount: 0,
        completionPct: 0,
      };
    }
    let passedCount = 0;
    let failedCount = 0;
    let pendingCount = 0;
    for (const d of reconciledDevices) {
      if (d.status === 'passed') passedCount += 1;
      else if (d.status === 'failed') failedCount += 1;
      else pendingCount += 1;
    }
    const totalDevices = reconciledDevices.length;
    const processed = passedCount + failedCount;
    const completionPct =
      totalDevices > 0 ? Math.round((processed / totalDevices) * 1000) / 10 : 0;
    return {
      totalDevices,
      passedCount,
      failedCount,
      pendingCount,
      completionPct,
    };
  }, [manifest, reconciledDevices]);

  useEffect(() => {
    if (!onManifestSummaryChange) return;
    if (!manifest || stats.totalDevices === 0) {
      onManifestSummaryChange(null);
    } else {
      onManifestSummaryChange({
        manifestName: manifest.manifestName,
        totalDevices: stats.totalDevices,
        passedCount: stats.passedCount,
        failedCount: stats.failedCount,
        pendingCount: stats.pendingCount,
        completionPct: stats.completionPct,
      });
    }
  }, [manifest, stats, onManifestSummaryChange]);

  const filteredDevices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reconciledDevices.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.serialNumber.toLowerCase().includes(q) ||
        d.imei.toLowerCase().includes(q) ||
        d.deviceModel.toLowerCase().includes(q) ||
        d.oemProfile.toLowerCase().includes(q) ||
        d.batchCode.toLowerCase().includes(q)
      );
    });
  }, [reconciledDevices, statusFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredDevices.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedDevices = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredDevices.slice(start, start + PAGE_SIZE);
  }, [filteredDevices, safePage]);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, searchQuery, manifest?.manifestName]);

  const handleImportFile = async (file: File) => {
    setIsParsing(true);
    setFeedback(null);
    try {
      const parsed = await parseManifestSpreadsheet(file);
      const nextManifest: StoredManifestPayload = {
        manifestName: file.name,
        importedAtIso: new Date().toISOString(),
        rows: parsed.rows,
      };
      setManifest(nextManifest);
      setStatusFilter('all');
      setSearchQuery('');
      setPage(1);
      const skippedText =
        parsed.skippedCount > 0 ? ` (${parsed.skippedCount} duplicate/blank rows skipped)` : '';
      setFeedback({
        kind: 'ok',
        text: `Imported ${parsed.rows.length.toLocaleString()} devices from ${file.name}${skippedText}. Synced to live shift runs.`,
      });
      onLogTelemetry?.(
        'success',
        `Loaded warehouse manifest "${file.name}" (${parsed.rows.length} devices)`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to parse spreadsheet file.';
      setFeedback({ kind: 'err', text: msg });
      onLogTelemetry?.('warn', `Manifest import failed: ${msg}`);
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleImportFile(file);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleImportFile(file);
    }
  };

  const handleClearManifest = () => {
    setManifest(null);
    setFeedback(null);
    setSearchQuery('');
    setStatusFilter('all');
    onLogTelemetry?.('info', 'Cleared active warehouse batch manifest from local browser storage');
  };

  const handleExport = (format: 'xlsx' | 'csv') => {
    if (!manifest || reconciledDevices.length === 0) return;
    const filename = exportReconciledManifestWorkbook(
      reconciledDevices,
      manifest.manifestName,
      format
    );
    setFeedback({
      kind: 'ok',
      text: `Exported ${reconciledDevices.length.toLocaleString()} reconciled rows to ${filename}.`,
    });
    onLogTelemetry?.('success', `Exported reconciled manifest ${filename}`);
  };

  const handleQuickRecordOutcome = async (
    device: typeof reconciledDevices[number],
    status: 'completed' | 'failed'
  ) => {
    setRecordingSerial(device.serialNumber);
    setFeedback(null);
    try {
      const imeiToken = device.imei ? ` IMEI=${device.imei}` : '';
      const verificationOutput =
        status === 'completed'
          ? `SETUP=1 PROV=1${imeiToken} (Manifest Verified)`
          : `ERR: Rework required${imeiToken}`;

      const res = await fetch('/api/v1/staging/runs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
        },
        body: JSON.stringify({
          deviceSerial: device.serialNumber,
          deviceModel: device.deviceModel || selectedProfile?.name || 'Android Target',
          profileId: selectedProfile?.id || 'manifest-batch',
          method: 'manifest_bench_stage',
          transport: 'WEBUSB_ADB',
          status,
          durationMs: status === 'completed' ? 45 : 120,
          verificationOutput,
          operator: 'bench-lead',
        }),
      });

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `HTTP ${res.status}`);
      }

      onRunRecorded?.();
      onLogTelemetry?.(
        status === 'completed' ? 'success' : 'warn',
        `Manifest unit ${device.serialNumber} marked ${status.toUpperCase()}`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to record staging status.';
      setFeedback({ kind: 'err', text: `Failed to log ${device.serialNumber}: ${msg}` });
    } finally {
      setRecordingSerial(null);
    }
  };

  return (
    <div className="p-5 sm:p-6 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.xlsx,.xls"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Section Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
              Bulk Manifest Reconciliation
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {manifest
                ? `${stats.totalDevices.toLocaleString()} Devices Loaded`
                : 'Up to 2,500 Serials / IMEIs'}
            </span>
          </div>
          <h3 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>CSV &amp; Excel Batch Manifest Tracker</span>
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
            Drop an incoming pallet CSV or Excel manifest to track live staging completion against active shift runs, filter pending rework units, and export signed results.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {manifest ? (
            <>
              <button
                type="button"
                onClick={() => handleExport('xlsx')}
                className="px-3.5 py-2 rounded-xl font-bold text-xs bg-blue-600 hover:bg-blue-700 text-white transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export XLSX</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('csv')}
                className="px-3.5 py-2 rounded-xl font-bold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isParsing}
                className="px-3.5 py-2 rounded-xl font-bold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Replace File</span>
              </button>
              <button
                type="button"
                onClick={handleClearManifest}
                className="px-3 py-2 rounded-xl font-bold text-xs bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-700 dark:text-rose-400 border border-slate-300 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-800 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
                title="Clear manifest from local browser storage"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isParsing}
                className="px-4 py-2.5 rounded-xl font-bold text-xs bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" />
                <span>{isParsing ? 'Parsing Sheet...' : 'Import CSV / Excel'}</span>
              </button>
              <button
                type="button"
                onClick={() => downloadManifestTemplate('csv')}
                className="px-3.5 py-2.5 rounded-xl font-bold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV Template</span>
              </button>
              <button
                type="button"
                onClick={() => downloadManifestTemplate('xlsx')}
                className="px-3.5 py-2.5 rounded-xl font-bold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel Template</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Empty State vs Active Reconciled Table */}
      {!manifest ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`p-8 rounded-2xl border-2 border-dashed text-center cursor-pointer transition-colors ${
            isDragging
              ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
              : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 hover:border-slate-400 dark:hover:border-slate-600 hover:bg-slate-100/70 dark:hover:bg-slate-900'
          }`}
        >
          <FileSpreadsheet className="w-8 h-8 mx-auto text-slate-400 dark:text-slate-500 mb-2" />
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Drop a 500-device CSV or Excel (.xlsx / .xls) manifest here
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto mt-1">
            Automatically detects Serial, IMEI, Model, OEM, and Batch columns. Stored locally in your browser and reconciled in real time against every signed staging run.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Manifest Metadata & Progress Bar */}
          <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="font-mono text-slate-700 dark:text-slate-300 break-all sm:break-normal">
                Active Manifest: <strong className="text-slate-900 dark:text-slate-100">{manifest.manifestName}</strong>{' '}
                <span className="text-slate-500 dark:text-slate-400">
                  · Imported {new Date(manifest.importedAtIso).toLocaleTimeString()}
                </span>
              </div>
              <div className="font-mono tabular-nums font-bold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                {stats.completionPct.toFixed(1)}% Staged (
                {(stats.passedCount + stats.failedCount).toLocaleString()} /{' '}
                {stats.totalDevices.toLocaleString()})
              </div>
            </div>

            <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
              {stats.totalDevices > 0 && (
                <>
                  <div
                    className="h-full bg-emerald-600 transition-all duration-300"
                    style={{ width: `${(stats.passedCount / stats.totalDevices) * 100}%` }}
                  />
                  <div
                    className="h-full bg-rose-600 transition-all duration-300"
                    style={{ width: `${(stats.failedCount / stats.totalDevices) * 100}%` }}
                  />
                </>
              )}
            </div>

            {/* 5-Column KPI Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Manifest Total
                </div>
                <div className="font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {stats.totalDevices.toLocaleString()}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  Passed
                </div>
                <div className="font-mono tabular-nums text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {stats.passedCount.toLocaleString()}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                  Failed / Rework
                </div>
                <div className="font-mono tabular-nums text-xl font-bold text-rose-700 dark:text-rose-400 mt-0.5">
                  {stats.failedCount.toLocaleString()}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Pending
                </div>
                <div className="font-mono tabular-nums text-xl font-bold text-slate-700 dark:text-slate-300 mt-0.5">
                  {stats.pendingCount.toLocaleString()}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 col-span-2 sm:col-span-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                  Completion
                </div>
                <div className="font-mono tabular-nums text-xl font-bold text-blue-700 dark:text-blue-400 mt-0.5">
                  {stats.completionPct.toFixed(1)}%
                </div>
              </div>
            </div>
          </div>

          {/* Filter & Search Toolbar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${stats.totalDevices})` },
                  { id: 'passed', label: `Passed (${stats.passedCount})` },
                  { id: 'failed', label: `Failed (${stats.failedCount})` },
                  { id: 'pending', label: `Pending (${stats.pendingCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 font-mono tabular-nums ${
                    statusFilter === tab.id
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search serial, IMEI, model, batch..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          </div>

          {/* Paginated Manifest Reconciliation Table */}
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-2xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">#</th>
                  <th className="py-2.5 px-3 font-semibold">Serial Number</th>
                  <th className="py-2.5 px-3 font-semibold">IMEI</th>
                  <th className="py-2.5 px-3 font-semibold">Model / OEM</th>
                  <th className="py-2.5 px-3 font-semibold">Batch</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold">Latency / Transport</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Bench Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pagedDevices.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      No manifest devices match the current search or status filter.
                    </td>
                  </tr>
                ) : (
                  pagedDevices.map((d) => {
                    const isBusy = recordingSerial === d.serialNumber;
                    return (
                      <tr key={`${d.rowNumber}-${d.serialNumber}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {d.rowNumber}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {d.serialNumber}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {d.imei || '--'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200">
                          <span className="font-medium">{d.deviceModel}</span>
                          {d.oemProfile && (
                            <span className="text-slate-500 dark:text-slate-400 ml-1.5">· {d.oemProfile}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {d.batchCode || '--'}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold whitespace-nowrap">
                          {d.status === 'passed' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              PASSED
                            </span>
                          )}
                          {d.status === 'failed' && (
                            <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400">
                              <XCircle className="w-3.5 h-3.5" />
                              FAILED
                            </span>
                          )}
                          {d.status === 'pending' && (
                            <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                              <Clock className="w-3.5 h-3.5" />
                              PENDING
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {d.status === 'pending'
                            ? 'Awaiting bench scan'
                            : `${d.matchedDurationMs ? `${d.matchedDurationMs} ms` : '--'} · ${
                                d.matchedTransport || 'WEBUSB_ADB'
                              }`}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickRecordOutcome(d, 'completed')}
                              className="px-2 py-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 font-bold text-[11px] cursor-pointer disabled:opacity-40 whitespace-nowrap"
                            >
                              Pass
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickRecordOutcome(d, 'failed')}
                              className="px-2 py-1 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-800 dark:text-rose-300 font-bold text-[11px] cursor-pointer disabled:opacity-40 whitespace-nowrap"
                            >
                              Fail
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          {filteredDevices.length > PAGE_SIZE && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 pt-1">
              <div className="font-mono tabular-nums">
                Showing {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, filteredDevices.length)} of{' '}
                {filteredDevices.length.toLocaleString()} devices
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer flex items-center gap-1 font-semibold whitespace-nowrap shrink-0"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <span className="font-mono tabular-nums font-semibold">
                  Page {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer flex items-center gap-1 font-semibold whitespace-nowrap shrink-0"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
