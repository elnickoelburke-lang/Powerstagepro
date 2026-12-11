/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Download,
  History,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Terminal,
  Undo2,
  Wrench,
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  OEM_CONFIG_PRESETS,
  OEM_CONFIG_VENDORS,
  OemConfigMdmFormat,
  OemConfigPolicyFlags,
  OemConfigPresetId,
  OemConfigVendorId,
  buildMdmExportPayload,
  resolveOemConfigVendorFromProfile,
} from '../data/oemConfigProfiles';

interface OemConfigProfileSwitcherProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string) => void;
}

interface SwitchHistoryEntry {
  id: string;
  timestamp: string;
  vendorId: OemConfigVendorId;
  fromPreset: OemConfigPresetId;
  toPreset: OemConfigPresetId;
  flagsSnapshot: OemConfigPolicyFlags;
}

export const OemConfigProfileSwitcher: React.FC<OemConfigProfileSwitcherProps> = ({
  selectedProfile,
  onLogTelemetry,
}) => {
  const [vendorId, setVendorId] = useState<OemConfigVendorId>(() =>
    resolveOemConfigVendorFromProfile(selectedProfile)
  );
  const [activePresetId, setActivePresetId] = useState<OemConfigPresetId>('staging_adb');
  const [previousSnapshot, setPreviousSnapshot] = useState<{
    presetId: OemConfigPresetId;
    flags: OemConfigPolicyFlags;
  } | null>(null);
  const [flags, setFlags] = useState<OemConfigPolicyFlags>(
    () => ({ ...OEM_CONFIG_PRESETS[0].defaults })
  );
  const [mdmFormat, setMdmFormat] = useState<OemConfigMdmFormat>('amapi');
  const [history, setHistory] = useState<SwitchHistoryEntry[]>([]);
  const [copied, setCopied] = useState<boolean>(false);

  // Auto-align OEMConfig vendor when the user switches the selected hardware OEM profile
  useEffect(() => {
    const inferred = resolveOemConfigVendorFromProfile(selectedProfile);
    setVendorId(inferred);
  }, [selectedProfile]);

  const activeVendor = useMemo(
    () => OEM_CONFIG_VENDORS.find((v) => v.id === vendorId) ?? OEM_CONFIG_VENDORS[0],
    [vendorId]
  );

  const activePreset = useMemo(
    () => OEM_CONFIG_PRESETS.find((p) => p.id === activePresetId) ?? OEM_CONFIG_PRESETS[0],
    [activePresetId]
  );

  const handleSwitchPreset = (nextPresetId: OemConfigPresetId) => {
    if (nextPresetId === activePresetId) return;
    const nextMeta = OEM_CONFIG_PRESETS.find((p) => p.id === nextPresetId);
    if (!nextMeta) return;

    const prevPreset = activePresetId;
    const prevFlags = { ...flags };

    setPreviousSnapshot({ presetId: prevPreset, flags: prevFlags });
    setActivePresetId(nextPresetId);
    setFlags({ ...nextMeta.defaults });

    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now
      .getMinutes()
      .toString()
      .padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;

    setHistory((prev) => [
      {
        id: crypto.randomUUID(),
        timestamp: timeStr,
        vendorId,
        fromPreset: prevPreset,
        toPreset: nextPresetId,
        flagsSnapshot: prevFlags,
      },
      ...prev.slice(0, 5),
    ]);

    onLogTelemetry?.(
      'action',
      `Switched ${activeVendor.appName} OEMConfig profile: ${prevPreset} → ${nextPresetId}`
    );
  };

  const handleRollback = () => {
    if (!previousSnapshot) return;
    const restorePreset = previousSnapshot.presetId;
    const restoreFlags = { ...previousSnapshot.flags };
    setPreviousSnapshot({ presetId: activePresetId, flags: { ...flags } });
    setActivePresetId(restorePreset);
    setFlags(restoreFlags);
    onLogTelemetry?.(
      'info',
      `Rolled back ${activeVendor.appName} OEMConfig profile to ${restorePreset}`
    );
  };

  const exportPayload = useMemo(
    () => buildMdmExportPayload(vendorId, activePresetId, flags, mdmFormat),
    [vendorId, activePresetId, flags, mdmFormat]
  );

  const formattedJson = useMemo(() => JSON.stringify(exportPayload, null, 2), [exportPayload]);

  const diffItems = useMemo(() => {
    if (!previousSnapshot) return [];
    const changes: Array<{ field: string; before: string; after: string }> = [];
    const prev = previousSnapshot.flags;
    if (prev.allowUsbDebugging !== flags.allowUsbDebugging) {
      changes.push({
        field: 'USB Debugging (ADB)',
        before: prev.allowUsbDebugging ? 'Enabled' : 'Disabled',
        after: flags.allowUsbDebugging ? 'Enabled' : 'Disabled',
      });
    }
    if (prev.allowDeveloperOptions !== flags.allowDeveloperOptions) {
      changes.push({
        field: 'Developer Options',
        before: prev.allowDeveloperOptions ? 'Allowed' : 'Blocked',
        after: flags.allowDeveloperOptions ? 'Allowed' : 'Blocked',
      });
    }
    if (prev.allowFactoryReset !== flags.allowFactoryReset) {
      changes.push({
        field: 'Factory Reset',
        before: prev.allowFactoryReset ? 'Allowed' : 'Blocked',
        after: flags.allowFactoryReset ? 'Allowed' : 'Blocked',
      });
    }
    if (prev.usbMode !== flags.usbMode) {
      changes.push({
        field: 'USB Transport Mode',
        before: prev.usbMode,
        after: flags.usbMode,
      });
    }
    if (prev.stayAwakeOnUsb !== flags.stayAwakeOnUsb) {
      changes.push({
        field: 'Stay Awake on USB',
        before: prev.stayAwakeOnUsb ? 'ON' : 'OFF',
        after: flags.stayAwakeOnUsb ? 'ON' : 'OFF',
      });
    }
    return changes;
  }, [previousSnapshot, flags]);

  const handleCopyJson = () => {
    void navigator.clipboard.writeText(formattedJson);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadJson = () => {
    const filename = `oemconfig-${vendorId}-${activePresetId}-${mdmFormat}.json`;
    const blob = new Blob([formattedJson], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', `Exported OEMConfig profile JSON (${filename})`);
  };

  return (
    <div className="space-y-5">
      {/* Header & Vendor Switcher */}
      <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700">
                <ArrowLeftRight className="w-4 h-4" />
              </span>
              <h3 className="text-base font-bold text-slate-900">
                Android Enterprise OEMConfig Profile Switcher
              </h3>
            </div>
            <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
              Switch managed configuration profiles (Staging / ADB ↔ Field Diagnostics ↔ Production Hardened) for your MDM-owned fleet and export ready-to-push JSON for AMAPI, Microsoft Intune, or Workspace ONE—no device wipe required.
            </p>
          </div>

          {previousSnapshot && (
            <button
              type="button"
              onClick={handleRollback}
              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Rollback to {previousSnapshot.presetId.replace('_', ' ')}</span>
            </button>
          )}
        </div>

        {/* Vendor Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {OEM_CONFIG_VENDORS.map((vendor) => {
            const isSelected = vendor.id === vendorId;
            return (
              <button
                key={vendor.id}
                type="button"
                onClick={() => setVendorId(vendor.id)}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-indigo-50 border-indigo-400 text-slate-900 shadow-2xs'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">{vendor.appName}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                </div>
                <div className="text-[11px] font-mono text-indigo-700 truncate mt-1">
                  {vendor.packageName}
                </div>
                <div className="text-[10px] text-slate-500 mt-1">{vendor.minAndroidVersion}</div>
              </button>
            );
          })}
        </div>

        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            <strong>Hardware &amp; MDM Boundary:</strong> {activeVendor.appName} ({activeVendor.packageName}) only applies to{' '}
            {activeVendor.supportedOems.join(', ')} devices managed by your own MDM console. You can switch profiles freely within the same vendor without re-enrolling.
          </span>
        </div>
      </div>

      {/* Main Split: Profile Switcher & Overrides (5 cols) + MDM JSON Export (7 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Preset Switcher + Custom Toggles */}
        <div className="lg:col-span-5 space-y-5">
          {/* 3-Way Preset Switcher */}
          <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                1. Switch Active Profile Preset
              </h4>
              <span className="text-[11px] font-mono text-indigo-700 font-semibold">
                {activePreset.shortLabel}
              </span>
            </div>

            <div className="space-y-2.5">
              {OEM_CONFIG_PRESETS.map((preset) => {
                const isSelected = preset.id === activePresetId;
                const Icon =
                  preset.riskLevel === 'staging'
                    ? Terminal
                    : preset.riskLevel === 'maintenance'
                    ? Wrench
                    : Lock;

                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSwitchPreset(preset.id)}
                    className={`w-full p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                      isSelected
                        ? preset.riskLevel === 'hardened'
                          ? 'bg-emerald-50 border-emerald-400 text-slate-900'
                          : preset.riskLevel === 'maintenance'
                          ? 'bg-amber-50 border-amber-400 text-slate-900'
                          : 'bg-indigo-50 border-indigo-400 text-slate-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                        <Icon className="w-3.5 h-3.5 text-indigo-600" />
                        <span>{preset.label}</span>
                      </div>
                      <span className="text-[10px] font-mono font-semibold text-slate-600">
                        {isSelected ? 'ACTIVE' : 'SWITCH →'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                      {preset.summary}
                    </p>
                  </button>
                );
              })}
            </div>

            {diffItems.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Live Transition Diff
                </div>
                {diffItems.map((d) => (
                  <div key={d.field} className="flex items-center justify-between text-[11px] font-mono">
                    <span className="text-slate-700 font-sans font-medium">{d.field}</span>
                    <span>
                      <span className="text-slate-400 line-through mr-1.5">{d.before}</span>
                      <span className="text-emerald-700 font-semibold">{d.after}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Fine-Grained Policy Toggles */}
          <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-3">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-indigo-600" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                2. Fine-Tune Policy Keys
              </h4>
            </div>

            <div className="space-y-2">
              {(
                [
                  {
                    key: 'allowUsbDebugging',
                    label: 'Allow USB Debugging (ADB)',
                    sub: 'Clears DISALLOW_DEBUGGING_FEATURES & toggles ADB',
                  },
                  {
                    key: 'allowDeveloperOptions',
                    label: 'Allow Developer Options',
                    sub: 'Permits Developer Settings menu access',
                  },
                  {
                    key: 'allowFactoryReset',
                    label: 'Allow Local Factory Reset',
                    sub: 'Keep OFF for field/production MDM fleets',
                  },
                  {
                    key: 'stayAwakeOnUsb',
                    label: 'Stay Awake While Plugged Into USB',
                    sub: 'Prevents screen lock timeout during depot staging',
                  },
                ] as const
              ).map((item) => {
                const enabled = flags[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      setFlags((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                    }
                    className={`w-full px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      enabled
                        ? 'bg-indigo-50 border-indigo-200 text-slate-900'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{item.label}</div>
                      <div className="text-[10px] text-slate-500">{item.sub}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 ${
                        enabled
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}

              <div className="pt-1">
                <label className="text-[11px] font-semibold text-slate-600 block mb-1.5">
                  Default USB Transport Mode
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'adb', label: 'ADB Debug' },
                      { id: 'mtp', label: 'MTP Files' },
                      { id: 'charging_only', label: 'Charge Only' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setFlags((prev) => ({ ...prev, usbMode: mode.id }))}
                      className={`py-2 px-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        flags.usbMode === mode.id
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: MDM Payload Preview + Switch History */}
        <div className="lg:col-span-7 space-y-5">
          <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'amapi', label: 'Android Management API (AMAPI)' },
                    { id: 'intune', label: 'Microsoft Intune JSON' },
                    { id: 'raw_managed_config', label: 'Workspace ONE / Raw Config' },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setMdmFormat(fmt.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      mdmFormat === fmt.id
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy JSON</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export .json</span>
                </button>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2.5 text-xs text-slate-600">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <strong className="text-slate-900">{activeVendor.appName}</strong> ·{' '}
                <code className="text-indigo-700">{activeVendor.packageName}</code> — {activeVendor.notes}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 overflow-hidden font-mono text-xs">
              <div className="flex items-center justify-between px-4 py-2 bg-slate-100 border-b border-slate-200 text-[11px] text-slate-600">
                <span>
                  oemconfig-{vendorId}-{activePresetId}-{mdmFormat}.json
                </span>
                <span>{formattedJson.split('\n').length} lines</span>
              </div>
              <pre className="p-4 text-slate-800 overflow-x-auto max-h-[380px] leading-relaxed select-text">
                <code>{formattedJson}</code>
              </pre>
            </div>
          </div>

          {/* Profile Switch Trail */}
          {history.length > 0 && (
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-700 uppercase tracking-wider">
                <History className="w-3.5 h-3.5 text-indigo-600" />
                <span>Recent Profile Switches</span>
              </div>
              <div className="divide-y divide-slate-100">
                {history.map((entry) => (
                  <div
                    key={entry.id}
                    className="py-2 flex items-center justify-between text-xs font-mono text-slate-700"
                  >
                    <div>
                      <span className="text-slate-400 mr-2">{entry.timestamp}</span>
                      <span className="text-slate-600">{entry.fromPreset}</span>
                      <span className="mx-1.5 text-indigo-600">→</span>
                      <span className="font-semibold text-slate-900">{entry.toPreset}</span>
                    </div>
                    <span className="text-[10px] text-slate-500">{entry.vendorId}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
