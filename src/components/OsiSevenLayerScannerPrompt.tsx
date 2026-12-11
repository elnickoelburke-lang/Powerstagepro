/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Mobile-First Stateful 7-Layer OSI Scanner & Batch Device Settings Prompt
 * Scans L1 Physical through L7 Application, discovers reachable devices, reads live Android
 * settings state in one batched shell query, and lets operators flip live ON/OFF toggles or
 * check multiple settings/actions to apply sequentially in a single batch.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Globe,
  Layers,
  ListChecks,
  Play,
  Radar,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Smartphone,
  Terminal,
  Wifi,
  X,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import type { TabKey } from './TopNav';
import type { CentralModalActionId } from '../constants/centralUiRegistry';
import {
  ANDROID_LIVE_TOGGLE_SPECS,
  buildDeviceSettingsPromptOptions,
  executeBatchDeviceQueue,
  executeDeviceSettingOption,
  executeLiveDeviceToggle,
  readLiveDeviceSettingsSnapshot,
  runOsiSevenLayerDeviceScan,
  type BatchExecutionSummary,
  type BatchQueueItem,
  type DetectedOsiDevice,
  type DeviceLiveToggleSpec,
  type DeviceSettingCategory,
  type DeviceSettingExecutionResult,
  type DeviceSettingOption,
  type LiveDeviceSettingsSnapshot,
  type LiveToggleKey,
  type OsiSevenLayerScanReport,
} from '../utils/osiDeviceScanner';
import { unifiedConsoleBridge } from '../utils/unifiedConsoleBridge';

export interface OsiSevenLayerScannerPromptProps {
  isOpen: boolean;
  onClose: () => void;
  selectedOem: OEMProfile;
  targetPlatform: 'android' | 'ios';
  onSelectTab: (tab: TabKey) => void;
  onOpenModal: (modalId: CentralModalActionId) => void;
  onAutoDetectUsb: () => void;
  onOpenLifecycle: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

type CategoryFilter = 'all' | DeviceSettingCategory;
type MobilePane = 'layers' | 'devices' | 'settings';

const CATEGORY_TABS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'connection_osi', label: 'Connection' },
  { id: 'diagnostics_security', label: 'Diagnostics' },
  { id: 'lifecycle_stations', label: 'Power & Tools' },
];

/**
 * Android option IDs now superseded by the interactive Live Stateful Toggles above,
 * kept deduplicated so the prompt stays clean and scannable on mobile viewports.
 */
const ANDROID_TOGGLE_SUPERSEDED_OPTION_IDS = new Set<string>([
  'android_stay_awake_on',
  'android_screen_timeout_5m',
  'android_fast_animations',
  'android_complete_oobe',
  'android_toggle_wifi_on',
]);

export const OsiSevenLayerScannerPrompt: React.FC<OsiSevenLayerScannerPromptProps> = ({
  isOpen,
  onClose,
  selectedOem,
  targetPlatform,
  onSelectTab,
  onOpenModal,
  onAutoDetectUsb,
  onOpenLifecycle,
  onLogTelemetry,
}) => {
  const [scanReport, setScanReport] = useState<OsiSevenLayerScanReport | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [includeLiveNetProbe, setIncludeLiveNetProbe] = useState(true);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [mobilePane, setMobilePane] = useState<MobilePane>('settings');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [optionSearch, setOptionSearch] = useState('');
  const [expandedLayer, setExpandedLayer] = useState<number | null>(null);

  // Live stateful toggles snapshot for the selected device
  const [liveSettings, setLiveSettings] = useState<LiveDeviceSettingsSnapshot | null>(null);
  const [isSyncingState, setIsSyncingState] = useState(false);
  const [busyToggleKey, setBusyToggleKey] = useState<LiveToggleKey | null>(null);

  // Batch selection state: map of queued toggle desired states + checked option IDs
  const [queuedToggles, setQueuedToggles] = useState<Partial<Record<LiveToggleKey, boolean>>>({});
  const [checkedOptionIds, setCheckedOptionIds] = useState<string[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    index: number;
    total: number;
    label: string;
  } | null>(null);
  const [lastBatchSummary, setLastBatchSummary] = useState<BatchExecutionSummary | null>(null);

  // Individual action execution, destructive confirmation, custom shell, and output drawer
  const [runningOptionId, setRunningOptionId] = useState<string | null>(null);
  const [confirmingOptionId, setConfirmingOptionId] = useState<string | null>(null);
  const [executionHistory, setExecutionHistory] = useState<DeviceSettingExecutionResult[]>([]);
  const [outputExpanded, setOutputExpanded] = useState(false);
  const [customCmd, setCustomCmd] = useState('');
  const [customBusy, setCustomBusy] = useState(false);

  // Stable refs prevent parent prop re-creations from ever causing effect loops
  const selectedOemRef = useRef(selectedOem);
  const targetPlatformRef = useRef(targetPlatform);
  const onLogTelemetryRef = useRef(onLogTelemetry);
  const onCloseRef = useRef(onClose);
  const scanInFlightRef = useRef(false);
  const stateSyncInFlightRef = useRef(false);
  const isMountedRef = useRef(true);

  selectedOemRef.current = selectedOem;
  targetPlatformRef.current = targetPlatform;
  onLogTelemetryRef.current = onLogTelemetry;
  onCloseRef.current = onClose;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const syncDeviceLiveState = useCallback(async (device: DetectedOsiDevice | null) => {
    if (!device || stateSyncInFlightRef.current) return;
    stateSyncInFlightRef.current = true;
    setIsSyncingState(true);
    try {
      const snap = await readLiveDeviceSettingsSnapshot(device);
      if (isMountedRef.current) {
        setLiveSettings(snap);
      }
    } finally {
      stateSyncInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsSyncingState(false);
      }
    }
  }, []);

  const runScan = useCallback(
    async (withLiveProbes: boolean) => {
      if (scanInFlightRef.current) return;
      scanInFlightRef.current = true;
      setIsScanning(true);
      try {
        const report = await runOsiSevenLayerDeviceScan({
          selectedOem: selectedOemRef.current,
          targetPlatform: targetPlatformRef.current,
          includeLiveNetworkProbes: withLiveProbes,
        });
        if (!isMountedRef.current) return;
        setScanReport(report);
        let chosenDevice: DetectedOsiDevice | null = null;
        setSelectedDeviceId((prev) => {
          const matched = report.devices.find((d) => d.id === prev);
          chosenDevice = matched || report.devices[0] || null;
          return matched ? prev : report.recommendedDeviceId;
        });
        const targetForSync =
          chosenDevice ||
          report.devices.find((d) => d.id === report.recommendedDeviceId) ||
          report.devices[0] ||
          null;
        void syncDeviceLiveState(targetForSync);
        onLogTelemetryRef.current?.(
          'success',
          `OSI L1–L7 Scan complete: ${report.detectedLayerCount}/7 layers detected, ${report.devices.length} device(s) ready`,
          'osi: scan-7-layers'
        );
      } finally {
        scanInFlightRef.current = false;
        if (isMountedRef.current) {
          setIsScanning(false);
        }
      }
    },
    [syncDeviceLiveState]
  );

  useEffect(() => {
    if (!isOpen) return;
    void runScan(includeLiveNetProbe);
  }, [isOpen, includeLiveNetProbe, runScan]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const selectedDevice: DetectedOsiDevice | null = useMemo(() => {
    if (!scanReport) return null;
    return (
      scanReport.devices.find((d) => d.id === selectedDeviceId) ||
      scanReport.devices[0] ||
      null
    );
  }, [scanReport, selectedDeviceId]);

  const showAndroidLiveToggles = selectedDevice?.platform === 'android';

  const allOptions = useMemo(() => {
    if (!selectedDevice) return [];
    const raw = buildDeviceSettingsPromptOptions(selectedDevice);
    if (selectedDevice.platform === 'android') {
      return raw.filter((opt) => !ANDROID_TOGGLE_SUPERSEDED_OPTION_IDS.has(opt.id));
    }
    return raw;
  }, [selectedDevice]);

  const filteredToggles = useMemo(() => {
    if (!showAndroidLiveToggles) return [];
    const q = optionSearch.trim().toLowerCase();
    if (!q) return ANDROID_LIVE_TOGGLE_SPECS;
    return ANDROID_LIVE_TOGGLE_SPECS.filter((t) =>
      `${t.label} ${t.description} ${t.onLabel} ${t.offLabel} l${t.requiredLayer}`
        .toLowerCase()
        .includes(q)
    );
  }, [showAndroidLiveToggles, optionSearch]);

  const filteredOptions = useMemo(() => {
    const q = optionSearch.trim().toLowerCase();
    return allOptions.filter((opt) => {
      if (categoryFilter !== 'all' && opt.category !== categoryFilter) return false;
      if (!q) return true;
      return `${opt.label} ${opt.description} ${opt.commandPreview || ''} l${opt.requiredLayer}`
        .toLowerCase()
        .includes(q);
    });
  }, [allOptions, categoryFilter, optionSearch]);

  const queuedToggleKeys = useMemo(
    () =>
      (Object.keys(queuedToggles) as LiveToggleKey[]).filter(
        (k) => typeof queuedToggles[k] === 'boolean'
      ),
    [queuedToggles]
  );

  const batchCount = queuedToggleKeys.length + checkedOptionIds.length;
  const anyBusy = isBatchRunning || Boolean(runningOptionId) || Boolean(busyToggleKey);

  const handleSelectDevice = (dev: DetectedOsiDevice) => {
    setSelectedDeviceId(dev.id);
    setConfirmingOptionId(null);
    setQueuedToggles({});
    setCheckedOptionIds([]);
    setLastBatchSummary(null);
    setMobilePane('settings');
    void syncDeviceLiveState(dev);
  };

  const handleToggleQueueCheckbox = (spec: DeviceLiveToggleSpec) => {
    setQueuedToggles((prev) => {
      const next = { ...prev };
      if (typeof next[spec.key] === 'boolean') {
        delete next[spec.key];
      } else {
        const currentVal = liveSettings?.values[spec.key];
        // Queue the inverted state when known, or ON by default if standby
        next[spec.key] = currentVal === true ? false : true;
      }
      return next;
    });
  };

  const handleToggleOptionCheckbox = (optionId: string) => {
    setCheckedOptionIds((prev) =>
      prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId]
    );
  };

  const handleClearBatch = () => {
    setQueuedToggles({});
    setCheckedOptionIds([]);
  };

  const handleFlipLiveToggleNow = async (spec: DeviceLiveToggleSpec) => {
    if (!selectedDevice || anyBusy) return;
    const currentVal = liveSettings?.values[spec.key];
    const nextEnabled = currentVal === true ? false : true;

    setBusyToggleKey(spec.key);
    try {
      const result = await executeLiveDeviceToggle(spec, nextEnabled, selectedDevice);
      if (!isMountedRef.current) return;
      setExecutionHistory((prev) => [result, ...prev].slice(0, 16));
      setOutputExpanded(true);
      if (result.ok) {
        // Optimistically reflect state immediately, then re-read real device state
        setLiveSettings((prev) =>
          prev
            ? {
                ...prev,
                status: 'live',
                values: { ...prev.values, [spec.key]: nextEnabled },
                rawDisplay: {
                  ...prev.rawDisplay,
                  [spec.key]: nextEnabled ? spec.onLabel : spec.offLabel,
                },
              }
            : prev
        );
        void syncDeviceLiveState(selectedDevice);
      }
      onLogTelemetryRef.current?.(
        result.ok ? 'success' : 'info',
        `[${selectedDevice.label}] ${result.label}`,
        nextEnabled ? spec.onCommand : spec.offCommand
      );
    } finally {
      if (isMountedRef.current) {
        setBusyToggleKey(null);
      }
    }
  };

  const handleRunOption = async (option: DeviceSettingOption) => {
    if (!selectedDevice || anyBusy) return;
    if (option.dangerLevel === 'destructive' && confirmingOptionId !== option.id) {
      setConfirmingOptionId(option.id);
      return;
    }

    setConfirmingOptionId(null);
    setRunningOptionId(option.id);
    try {
      const result = await executeDeviceSettingOption(option, selectedDevice, {
        onSelectTab,
        onOpenModal,
        onAutoDetectUsb,
        onOpenLifecycle,
        onClosePrompt: onClose,
      });
      if (!isMountedRef.current) return;
      setExecutionHistory((prev) => [result, ...prev].slice(0, 16));
      setOutputExpanded(true);
      if (option.kind === 'auto_mdns' && result.ok) {
        void runScan(false);
      }
      onLogTelemetryRef.current?.(
        result.ok ? 'success' : 'info',
        `[${selectedDevice.label}] ${option.label}: ${result.output.split('\n')[0]}`,
        option.commandPreview || option.payload
      );
    } finally {
      if (isMountedRef.current) {
        setRunningOptionId(null);
      }
    }
  };

  const handleApplyBatch = async () => {
    if (!selectedDevice || batchCount === 0 || anyBusy) return;

    const queue: BatchQueueItem[] = [];
    for (const key of queuedToggleKeys) {
      const spec = ANDROID_LIVE_TOGGLE_SPECS.find((t) => t.key === key);
      const desired = queuedToggles[key];
      if (spec && typeof desired === 'boolean') {
        queue.push({ kind: 'toggle', id: `toggle:${key}`, spec, desiredState: desired });
      }
    }
    for (const optId of checkedOptionIds) {
      const option = allOptions.find((o) => o.id === optId);
      if (option && option.dangerLevel !== 'destructive') {
        queue.push({ kind: 'option', id: optId, option });
      }
    }
    if (queue.length === 0) return;

    setIsBatchRunning(true);
    setLastBatchSummary(null);
    setOutputExpanded(true);
    try {
      const summary = await executeBatchDeviceQueue(
        queue,
        selectedDevice,
        {
          onSelectTab,
          onOpenModal,
          onAutoDetectUsb,
          onOpenLifecycle,
          onClosePrompt: onClose,
        },
        (step) => {
          if (isMountedRef.current) {
            setBatchProgress(step);
          }
        }
      );
      if (!isMountedRef.current) return;
      setLastBatchSummary(summary);
      setExecutionHistory((prev) => [...summary.results.slice().reverse(), ...prev].slice(0, 20));
      handleClearBatch();
      void syncDeviceLiveState(selectedDevice);
      onLogTelemetryRef.current?.(
        summary.failed === 0 ? 'success' : 'info',
        `[${selectedDevice.label}] Batch Apply: ${summary.succeeded}/${summary.total} succeeded (${summary.totalDurationMs}ms)`,
        `batch:${summary.total}`
      );
    } finally {
      if (isMountedRef.current) {
        setIsBatchRunning(false);
        setBatchProgress(null);
      }
    }
  };

  const handleRunCustomSetting = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = customCmd.trim();
    if (!raw || !selectedDevice || customBusy) return;
    setCustomBusy(true);
    const startedAt = Date.now();
    try {
      const plane =
        selectedDevice.platform === 'workstation' || selectedDevice.platform === 'network'
          ? 'powershell'
          : 'adb';
      const res = await unifiedConsoleBridge.executeCommand(raw, { preferredPlane: plane });
      const output =
        (res.output || '').trim() ||
        (res.ok ? `Executed: ${raw}` : 'No active bridge session for custom command.');
      const entry: DeviceSettingExecutionResult = {
        ok: res.ok,
        optionId: `custom_${startedAt}`,
        label: `Custom (${plane.toUpperCase()})`,
        output,
        durationMs: Math.max(1, Date.now() - startedAt),
        transportUsed: res.modeTag || plane.toUpperCase(),
      };
      if (isMountedRef.current) {
        setExecutionHistory((prev) => [entry, ...prev].slice(0, 16));
        setOutputExpanded(true);
        setCustomCmd('');
      }
    } finally {
      if (isMountedRef.current) {
        setCustomBusy(false);
      }
    }
  };

  if (!isOpen) return null;

  const latestResult = executionHistory[0] || null;

  const renderLayersList = () => (
    <div className="p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          <span>01. Detected OSI Layers (L7 → L1)</span>
        </h3>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Tap layer to inspect
        </span>
      </div>

      {isScanning && !scanReport ? (
        <div className="space-y-2">
          {[7, 6, 5, 4, 3, 2, 1].map((n) => (
            <div
              key={n}
              className="h-12 rounded-lg bg-slate-200/70 dark:bg-slate-800/70 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <div className="divide-y divide-slate-200/80 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-950 overflow-hidden">
          {(scanReport?.layers || [])
            .slice()
            .reverse()
            .map((layer) => {
              const isExpanded = expandedLayer === layer.layer;
              const statusColor =
                layer.status === 'detected'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : layer.status === 'ready'
                    ? 'text-blue-700 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400';

              return (
                <div key={layer.layer}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedLayer((prev) => (prev === layer.layer ? null : layer.layer))
                    }
                    className="w-full min-h-[48px] px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-900/70 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono tabular-nums text-xs font-bold text-slate-700 dark:text-slate-300 w-6 shrink-0">
                          {layer.code}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {layer.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] shrink-0 font-mono tabular-nums">
                        <span className={`font-semibold ${statusColor}`}>{layer.statusLabel}</span>
                        <span className="text-slate-400 dark:text-slate-500">
                          {layer.detectedItems.length}
                        </span>
                      </div>
                    </div>
                    <p className="mt-0.5 pl-8 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {layer.summary}
                    </p>
                  </button>

                  {isExpanded && (
                    <div className="px-3 pb-3 pt-1.5 pl-11 bg-slate-50/80 dark:bg-slate-900/60 border-t border-slate-100 dark:border-slate-800/80 space-y-1">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {layer.group} · Protocols: {layer.protocols.join(', ')}
                      </div>
                      {layer.detectedItems.length > 0 ? (
                        <ul className="space-y-0.5 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                          {layer.detectedItems.map((item, idx) => (
                            <li key={idx} className="break-all">
                              • {item}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          No active endpoints detected on {layer.code} yet.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      )}
    </div>
  );

  const renderDevicesList = () => (
    <div className="p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
          <Smartphone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          <span>02. Select Device</span>
        </h3>
        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
          {scanReport?.devices.length || 0} found
        </span>
      </div>

      <div className="space-y-2">
        {(scanReport?.devices || []).map((dev) => {
          const isSelected = selectedDevice?.id === dev.id;
          const DevIcon =
            dev.platform === 'network'
              ? Globe
              : dev.platform === 'workstation'
                ? Cpu
                : Smartphone;
          const stateText =
            dev.connectionState === 'connected'
              ? 'Connected'
              : dev.connectionState === 'detected_lan'
                ? 'LAN Detected'
                : 'Target Profile';

          return (
            <button
              key={dev.id}
              type="button"
              onClick={() => handleSelectDevice(dev)}
              className={`w-full min-h-[60px] p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                isSelected
                  ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 dark:border-blue-500'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <DevIcon
                    className={`w-4 h-4 shrink-0 ${
                      isSelected
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  />
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {dev.label}
                  </span>
                </div>
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                    dev.connectionState === 'connected'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : dev.connectionState === 'detected_lan'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {stateText}
                </span>
              </div>
              <div className="mt-1 pl-6 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {dev.subtitle}
              </div>
              <div className="mt-1 pl-6 flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                <span>Layers: {dev.detectedLayers.map((l) => `L${l}`).join('/')}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{dev.transportLabel}</span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderSettingsPane = () => (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Selected Device Summary + Filter Controls */}
      <div className="px-3.5 sm:px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Settings2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {selectedDevice?.label || 'Selected Device'}
              </h3>
            </div>
            {selectedDevice && (
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                <span>{selectedDevice.transportLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedDevice.detectedLayers.map((l) => `L${l}`).join('/')}</span>
                {selectedDevice.ipAddress && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{selectedDevice.ipAddress}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void syncDeviceLiveState(selectedDevice)}
            disabled={isSyncingState || !selectedDevice}
            className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingState ? 'animate-spin' : ''}`} />
            <span>{isSyncingState ? 'Syncing…' : 'Sync State'}</span>
          </button>
        </div>

        {/* Category Filter + Search */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div
            role="tablist"
            aria-label="Filter device settings category"
            className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto"
          >
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={categoryFilter === tab.id}
                onClick={() => setCategoryFilter(tab.id)}
                className={`min-h-[36px] sm:min-h-[30px] px-3 sm:px-2.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  categoryFilter === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[150px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={optionSearch}
              onChange={(e) => setOptionSearch(e.target.value)}
              placeholder="Filter toggles, Wi-Fi, reboot…"
              aria-label="Filter device settings options"
              className="w-full h-10 sm:h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>
      </div>

      {/* Scrollable Body: Live Stateful Toggles + Batch Action Options + Custom Shell */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-4 space-y-4">
        {/* LIVE STATEFUL TOGGLES (Android targets) */}
        {showAndroidLiveToggles && categoryFilter === 'all' && (
          <section aria-label="Live Stateful Device Toggles" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Live Device Toggles
                </h4>
                <span
                  className={`text-[11px] font-mono tabular-nums font-semibold ${
                    liveSettings?.status === 'live'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {isSyncingState
                    ? '· Reading live state…'
                    : liveSettings?.status === 'live'
                      ? `· Live (${liveSettings.durationMs}ms)`
                      : '· Standby (Pair to read live state)'}
                </span>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Tap switch to flip · Check to batch
              </span>
            </div>

            {liveSettings?.status !== 'live' && !isSyncingState && (
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  No live ADB shell attached yet. Connect over Wireless Debugging or USB to read
                  real ON/OFF states and apply toggles.
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const mdnsOpt = allOptions.find((o) => o.kind === 'auto_mdns');
                      if (mdnsOpt) void handleRunOption(mdnsOpt);
                    }}
                    disabled={anyBusy}
                    className="min-h-[40px] sm:min-h-[32px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    Auto-Connect (mDNS)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenLifecycle();
                      onClose();
                    }}
                    className="min-h-[40px] sm:min-h-[32px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    Pair This Phone
                  </button>
                </div>
              </div>
            )}

            <div className="divide-y divide-slate-200/80 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-950 overflow-hidden">
              {filteredToggles.map((spec) => {
                const liveVal = liveSettings?.values[spec.key] ?? null;
                const rawText = liveSettings?.rawDisplay[spec.key];
                const queuedState = queuedToggles[spec.key];
                const isQueued = typeof queuedState === 'boolean';
                const isThisBusy = busyToggleKey === spec.key;

                const statusText =
                  liveVal === true
                    ? rawText || spec.onLabel
                    : liveVal === false
                      ? rawText || spec.offLabel
                      : 'Standby';

                return (
                  <div
                    key={spec.key}
                    className={`px-2.5 sm:px-3 py-2 flex items-center gap-2 transition-colors ${
                      isQueued ? 'bg-blue-50/50 dark:bg-blue-950/25' : ''
                    }`}
                  >
                    {/* >=44px Touch Batch Checkbox */}
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isQueued}
                      aria-label={`Queue ${spec.label} for batch apply`}
                      onClick={() => handleToggleQueueCheckbox(spec)}
                      disabled={isBatchRunning}
                      className="min-h-[44px] min-w-[44px] -ml-1 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
                          isQueued
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                        }`}
                      >
                        {isQueued && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                      </span>
                    </button>

                    {/* Label + Live Value */}
                    <div className="min-w-0 flex-1 py-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {spec.label}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          · L{spec.requiredLayer}
                        </span>
                        <span
                          className={`text-[11px] font-mono tabular-nums font-semibold ${
                            liveVal === true
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : liveVal === false
                                ? 'text-slate-600 dark:text-slate-400'
                                : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          · {statusText}
                        </span>
                        {isQueued && (
                          <span className="text-[11px] font-mono font-semibold text-blue-700 dark:text-blue-400">
                            → Queued: {queuedState ? spec.onLabel : spec.offLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {spec.description}
                      </p>
                    </div>

                    {/* Live ON/OFF Switch (>=44px touch container) */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={liveVal === true}
                      aria-label={`Toggle ${spec.label}`}
                      onClick={() => void handleFlipLiveToggleNow(spec)}
                      disabled={anyBusy}
                      className="min-h-[44px] px-1.5 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <span
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                          isThisBusy
                            ? 'bg-blue-500'
                            : liveVal === true
                              ? 'bg-emerald-600'
                              : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform ${
                            liveVal === true ? 'translate-x-5.5' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* ACTIONS, PROBES & WORKBENCH JUMPS (with Batch Checkboxes on Non-Destructive Options) */}
        <section aria-label="Device Actions and Operations" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
              {showAndroidLiveToggles && categoryFilter === 'all'
                ? 'Connection, Diagnostics & Power Actions'
                : 'Device Options & Actions'}
            </h4>
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {filteredOptions.length} option(s)
            </span>
          </div>

          {filteredOptions.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No device options match "{optionSearch}". Clear the filter to view all options.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredOptions.map((option) => {
                const isRunning = runningOptionId === option.id;
                const isConfirming = confirmingOptionId === option.id;
                const isDestructive = option.dangerLevel === 'destructive';
                const isChecked = checkedOptionIds.includes(option.id);

                return (
                  <div
                    key={option.id}
                    className={`p-2.5 sm:p-3 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                      isChecked
                        ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/25'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-950'
                    }`}
                  >
                    <div className="flex items-start gap-1.5 min-w-0 flex-1">
                      {/* Batch Checkbox (Excluded for destructive power actions) */}
                      {!isDestructive ? (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isChecked}
                          aria-label={`Select ${option.label} for batch apply`}
                          onClick={() => handleToggleOptionCheckbox(option.id)}
                          disabled={isBatchRunning}
                          className="min-h-[44px] min-w-[44px] -ml-1.5 -my-1 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
                              isChecked
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                            }`}
                          >
                            {isChecked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                          </span>
                        </button>
                      ) : (
                        <div className="min-h-[44px] min-w-[44px] -ml-1.5 -my-1 flex items-center justify-center shrink-0 text-rose-600 dark:text-rose-400">
                          <ShieldAlert className="w-4 h-4" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {option.label}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            · L{option.requiredLayer}
                          </span>
                          {isDestructive && (
                            <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              · Confirm required
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {option.description}
                        </p>
                        {option.commandPreview && (
                          <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {option.commandPreview}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pl-10 sm:pl-0 shrink-0">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setConfirmingOptionId(null)}
                            className="min-h-[44px] sm:min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 cursor-pointer whitespace-nowrap"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRunOption(option)}
                            className="min-h-[44px] sm:min-h-[34px] px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Confirm Run
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleRunOption(option)}
                          disabled={anyBusy}
                          className={`min-h-[44px] sm:min-h-[34px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors disabled:opacity-50 ${
                            isDestructive
                              ? 'border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                              : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white'
                          }`}
                        >
                          <Play className="w-3 h-3" />
                          <span>{isRunning ? 'Running…' : 'Run'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Custom Direct Command Input */}
        <form onSubmit={handleRunCustomSetting} className="pt-1 flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Terminal className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={customCmd}
              onChange={(e) => setCustomCmd(e.target.value)}
              placeholder={
                selectedDevice?.platform === 'workstation' ||
                selectedDevice?.platform === 'network'
                  ? 'Custom host command (e.g. adb devices -l)'
                  : 'Custom device setting (e.g. settings get system screen_brightness)'
              }
              aria-label="Run custom command on selected device"
              className="w-full h-11 sm:h-9 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>
          <button
            type="submit"
            disabled={customBusy || !customCmd.trim()}
            className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {customBusy ? 'Sending…' : 'Execute'}
          </button>
        </form>
      </div>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="osi-scanner-prompt-title"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl h-[94dvh] sm:h-auto sm:max-h-[92dvh] rounded-t-2xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Mobile Sheet Drag Affordance */}
        <div className="sm:hidden pt-2 pb-0.5 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Compact Header */}
        <div className="px-4 sm:px-5 py-2.5 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Radar className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2
                id="osi-scanner-prompt-title"
                className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate"
              >
                7-Layer OSI Scan &amp; Device Settings
              </h2>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {scanReport ? (
                <>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    {scanReport.detectedLayerCount}/7 detected
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{scanReport.readyLayerCount} ready</span>
                  <span aria-hidden="true">·</span>
                  <span>{scanReport.devices.length} device(s)</span>
                  <span aria-hidden="true">·</span>
                  <span>{scanReport.totalDurationMs}ms</span>
                </>
              ) : (
                <span>Probing Physical (L1) through Application (L7)…</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <label className="hidden md:inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none mr-1">
              <input
                type="checkbox"
                checked={includeLiveNetProbe}
                onChange={(e) => setIncludeLiveNetProbe(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 accent-blue-600"
              />
              <span>Live DNS/TLS</span>
            </label>

            <button
              type="button"
              onClick={() => void runScan(includeLiveNetProbe)}
              disabled={isScanning}
              className="hidden sm:inline-flex h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
              <span>{isScanning ? 'Scanning…' : 'Rescan L1–L7'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close 7-layer OSI scanner"
              className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile 3-Tab Switcher (< lg): Prevents endless scrolling on phone screens */}
        <div
          role="tablist"
          aria-label="Scanner sections"
          className="lg:hidden px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 grid grid-cols-3 gap-1 shrink-0"
        >
          {(
            [
              {
                id: 'layers',
                label: `Layers (${scanReport?.detectedLayerCount ?? 0}/7)`,
              },
              {
                id: 'devices',
                label: `Devices (${scanReport?.devices.length ?? 0})`,
              },
              {
                id: 'settings',
                label: batchCount > 0 ? `Settings (${batchCount})` : 'Settings',
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={mobilePane === tab.id}
              onClick={() => setMobilePane(tab.id)}
              className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                mobilePane === tab.id
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Main Content: Mobile Single Active Pane | Desktop 2-Column Split */}
        <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
          {/* Desktop Left Column (Layers + Devices) */}
          <div className="hidden lg:flex lg:col-span-5 flex-col min-h-0 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 bg-slate-50/50 dark:bg-slate-950/60">
            {renderLayersList()}
            {renderDevicesList()}
          </div>

          {/* Mobile Active Pane (Layers OR Devices) */}
          {mobilePane === 'layers' && (
            <div className="lg:hidden flex-1 min-h-0 overflow-y-auto bg-slate-50/50 dark:bg-slate-950/60">
              {renderLayersList()}
            </div>
          )}
          {mobilePane === 'devices' && (
            <div className="lg:hidden flex-1 min-h-0 overflow-y-auto bg-slate-50/50 dark:bg-slate-950/60">
              {renderDevicesList()}
            </div>
          )}

          {/* Settings Prompt Pane (Always visible on lg+, active tab on mobile) */}
          <div
            className={`${
              mobilePane === 'settings' ? 'flex' : 'hidden lg:flex'
            } lg:col-span-7 flex-1 min-h-0 flex-col overflow-hidden bg-white dark:bg-slate-950`}
          >
            {renderSettingsPane()}
          </div>
        </div>

        {/* Collapsible Live Execution & Batch Output Strip */}
        {(latestResult || batchProgress || lastBatchSummary) && (
          <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80 shrink-0">
            <button
              type="button"
              onClick={() => setOutputExpanded((prev) => !prev)}
              className="w-full min-h-[40px] px-4 py-1.5 flex items-center justify-between gap-2 text-left text-[11px] font-mono tabular-nums cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-800/60"
            >
              <div className="flex items-center gap-2 min-w-0">
                {batchProgress ? (
                  <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
                ) : latestResult?.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Wifi className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                )}
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {batchProgress
                    ? `Batch ${batchProgress.index}/${batchProgress.total}: ${batchProgress.label}`
                    : lastBatchSummary
                      ? `Batch done: ${lastBatchSummary.succeeded}/${lastBatchSummary.total} OK (${lastBatchSummary.totalDurationMs}ms)`
                      : latestResult?.label}
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 shrink-0">
                <span>{executionHistory.length} log(s)</span>
                {outputExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5" />
                )}
              </span>
            </button>

            {outputExpanded && executionHistory.length > 0 && (
              <div className="px-4 pb-2.5 max-h-36 overflow-y-auto space-y-1.5">
                {executionHistory.slice(0, 6).map((item, idx) => (
                  <div
                    key={`${item.optionId}_${idx}`}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-2 text-[11px] font-mono"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-semibold truncate ${
                          item.ok
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {item.ok ? 'OK' : 'STANDBY'} · {item.label}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                        {item.transportUsed || 'Bridge'} · {item.durationMs}ms
                      </span>
                    </div>
                    <pre className="mt-1 text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">
                      {item.output}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sticky Bottom Thumb-Zone Batch Action Bar */}
        <div className="px-3.5 sm:px-5 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-center justify-between gap-2 shrink-0">
          {batchCount > 0 ? (
            <>
              <button
                type="button"
                onClick={handleClearBatch}
                disabled={isBatchRunning}
                className="min-h-[44px] sm:min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Clear ({batchCount})
              </button>
              <button
                type="button"
                onClick={() => void handleApplyBatch()}
                disabled={anyBusy}
                className="flex-1 sm:flex-none min-h-[44px] sm:min-h-[38px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.99] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap transition-transform"
              >
                <ListChecks className="w-4 h-4" />
                <span>
                  {isBatchRunning && batchProgress
                    ? `Applying ${batchProgress.index}/${batchProgress.total}…`
                    : `Apply Selected (${batchCount})`}
                </span>
              </button>
            </>
          ) : (
            <>
              <span className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                Check toggles or actions to batch apply, or tap any switch to run immediately.
              </span>
              <button
                type="button"
                onClick={() => void runScan(includeLiveNetProbe)}
                disabled={isScanning}
                className="sm:hidden min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                <span>{isScanning ? 'Scanning…' : 'Rescan'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
