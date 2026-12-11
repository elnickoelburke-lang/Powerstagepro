/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { RefreshCw, Smartphone, SlidersHorizontal, Usb, Wifi, Terminal, Cable, Home, ShieldCheck, Brain, LayoutGrid } from 'lucide-react';
import {
  setPreferredTransport,
  setTargetSerial,
  type PreferredAdbTransport,
} from '../utils/hardwareAdbBridge';
import {
  getVerifiedLiveChannels,
  unifiedConsoleBridge,
  type BridgeGateStatus,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';
import { geminiForeman, type GeminiForemanSnapshot } from '../utils/geminiForemanService';
import { FLOOR_PRESETS, type FloorPresetId } from '../constants/floorPresets';

interface WorkspaceTransportBarProps {
  floorPreset: FloorPresetId;
  onChangeFloorPreset: (preset: FloorPresetId) => void;
  onOpenProtocolSettings?: () => void;
  onOpenConsoleBridge?: () => void;
  onOpenElevatedPermissions?: () => void;
  onOpenMasterMenu?: () => void;
  isOnMasterMenu?: boolean;
  bridgeGateStatus?: BridgeGateStatus;
  onOpenHome?: () => void;
  isOnHomeScreen?: boolean;
}

export const WorkspaceTransportBar: React.FC<WorkspaceTransportBarProps> = ({
  floorPreset,
  onChangeFloorPreset,
  onOpenProtocolSettings,
  onOpenConsoleBridge,
  onOpenElevatedPermissions,
  onOpenMasterMenu,
  isOnMasterMenu = false,
  bridgeGateStatus = 'unlocked_verified',
  onOpenHome,
  isOnHomeScreen = false,
}) => {
  const [snap, setSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [foremanSnap, setForemanSnap] = useState<GeminiForemanSnapshot>(() =>
    geminiForeman.getSnapshot()
  );

  useEffect(() => {
    const unsubBridge = unifiedConsoleBridge.subscribe(setSnap);
    const unsubForeman = geminiForeman.subscribe(setForemanSnap);
    return () => {
      unsubBridge();
      unsubForeman();
    };
  }, []);

  const handleReprobe = async () => {
    await unifiedConsoleBridge.probeAllChannels(true);
  };

  const liveChannels = getVerifiedLiveChannels(snap.channels);
  const activeChannel = snap.sameDeviceProbe?.activeChannel ?? 'none';
  const primarySummary =
    liveChannels.length > 0
      ? `${liveChannels.length} Live: ${liveChannels[0].shortLabel}${liveChannels.length > 1 ? ` +${liveChannels.length - 1}` : ''}`
      : bridgeGateStatus === 'unlocked_offline'
        ? 'Offline Mode'
        : activeChannel === 'native_webview'
          ? 'Native WebView'
          : activeChannel === 'loopback_ws'
            ? 'Loopback 127.0.0.1'
            : activeChannel === 'webusb_adb'
              ? 'WebUSB ADB'
              : 'No Live Bridge';

  const activePreset = FLOOR_PRESETS.find((p) => p.id === floorPreset) || FLOOR_PRESETS[0];

  return (
    <div
      className="w-full bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300 transition-colors duration-200"
      role="region"
      aria-label="Active Console Bridge and Floor Preset Bar"
    >
      {/* Left: Unified Console Bridge CTA + Preference + Serial Selector */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full">
        {onOpenHome && (
          <button
            type="button"
            onClick={onOpenHome}
            title="Toggle 5-Group Home Screen"
            className={`h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              isOnHomeScreen
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
            }`}
          >
            <Home className="w-3.5 h-3.5 shrink-0" />
            <span>Home</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => (onOpenConsoleBridge ? onOpenConsoleBridge() : onOpenProtocolSettings?.())}
          title="Open Unified Console Bridge & Connection Matrix"
          className={`h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            liveChannels.length > 0
              ? 'border-emerald-300 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50'
              : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
          }`}
        >
          <Cable className="w-3.5 h-3.5 shrink-0" />
          <span>Bridge</span>
          <span aria-hidden="true">·</span>
          <span>{primarySummary}</span>
          {snap.hostStatus.latencyMs && (
            <span className="font-mono tabular-nums text-[10px] opacity-80">
              {snap.hostStatus.latencyMs}ms
            </span>
          )}
        </button>

        {/* Transport Preference Switcher */}
        <div
          className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 shrink-0 overflow-x-auto max-w-full"
          role="group"
          aria-label="Preferred ADB transport"
        >
          {(
            [
              { id: 'auto', label: 'Auto', Icon: Terminal },
              { id: 'native_webview', label: 'Native', Icon: Smartphone },
              { id: 'webusb_adb', label: 'USB', Icon: Usb },
              { id: 'host_bridge', label: 'Loopback', Icon: Wifi },
            ] as Array<{ id: PreferredAdbTransport; label: string; Icon: React.FC<{ className?: string }> }>
          ).map(({ id, label, Icon }) => {
            const active = snap.preferredAdbTransport === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setPreferredTransport(id)}
                className={`h-6 px-2 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs border border-slate-200 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Multi-Device -s <serial> Selector */}
        <label className="flex items-center gap-1.5 min-w-0 max-w-full sm:w-auto">
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">ADB -s</span>
          <select
            value={snap.selectedAdbSerial}
            onChange={(e) => setTargetSerial(e.target.value)}
            aria-label="Target ADB Device Serial"
            className="h-7 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono text-slate-900 dark:text-slate-100 max-w-[170px] sm:max-w-[230px]"
          >
            <option value="">
              {snap.adbTargets.length === 0
                ? 'Default (No active serial)'
                : `Auto (${snap.adbTargets.length} target${snap.adbTargets.length === 1 ? '' : 's'})`}
            </option>
            {snap.adbTargets.map((t) => (
              <option key={t.id} value={t.serial}>
                {t.label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={() => void handleReprobe()}
          disabled={snap.isProbing}
          title="Re-probe all 10 hardware, host, and wireless bridges"
          className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${snap.isProbing ? 'animate-spin' : ''}`} />
          <span>Re-Probe</span>
        </button>

        {onOpenMasterMenu && (
          <button
            type="button"
            onClick={onOpenMasterMenu}
            title="Open Step-by-Step Master Menu (Delivery -> Target -> All Actions) & Background Gemini Foreman"
            className={`h-7 px-2.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              isOnMasterMenu
                ? 'border-blue-600 bg-blue-600 text-white'
                : foremanSnap.persistentIssueCount > 0
                  ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
            <span>Central UI</span>
            <span aria-hidden="true">·</span>
            <Brain className="w-3 h-3 shrink-0" />
            <span className="tabular-nums">
              {foremanSnap.analyzing
                ? 'Analyzing'
                : foremanSnap.openIssueCount > 0
                  ? `${foremanSnap.openIssueCount} Issue${foremanSnap.openIssueCount === 1 ? '' : 's'}`
                  : 'Foreman OK'}
            </span>
          </button>
        )}

        {onOpenElevatedPermissions && (
          <button
            type="button"
            onClick={onOpenElevatedPermissions}
            title="Open Elevated Permissions Control Center (Android DPC/ADB/AppOps, Browser Policy, Workstation Admin)"
            className="h-7 px-2.5 rounded-md border border-emerald-300 dark:border-emerald-800/80 bg-emerald-50/80 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Elevated Permissions</span>
          </button>
        )}
      </div>

      {/* Right: Floor Preset Selector */}
      <div className="flex items-center gap-2 shrink-0">
        <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap hidden sm:inline">
          Floor View
        </span>
        <select
          value={floorPreset}
          onChange={(e) => onChangeFloorPreset(e.target.value as FloorPresetId)}
          aria-label="Floor Role Preset"
          title={activePreset.description}
          className="h-7 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-900 dark:text-slate-100"
        >
          {FLOOR_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};
