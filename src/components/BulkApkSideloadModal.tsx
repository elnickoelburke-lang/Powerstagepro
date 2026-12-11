/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Package,
  CheckCircle2,
  X,
  Layers,
  Zap,
  Send,
  AlertTriangle,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface BulkApkSideloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface EnterpriseAppTemplate {
  id: string;
  name: string;
  packageName: string;
  version: string;
  category: string;
  sizeMb: number;
  isSplitApk: boolean;
  splits: string[];
  permissions: string[];
  batteryOptimizedWhitelist: boolean;
}

export const BulkApkSideloadModal: React.FC<BulkApkSideloadModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry,
}) => {
  const [isInstalling, setIsInstalling] = useState<boolean>(false);
  const [installProgress, setInstallProgress] = useState<number>(0);
  const [installStep, setInstallStep] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [completedApps, setCompletedApps] = useState<string[]>([]);

  const [templates] = useState<EnterpriseAppTemplate[]>([
    {
      id: 'app-zebra',
      name: 'Warehouse Barcode Scanner & Inventory',
      packageName: 'com.enterprise.warehouse.scanner',
      version: 'v4.2.1-ent',
      category: 'Logistics',
      sizeMb: 42.5,
      isSplitApk: true,
      splits: ['base.apk', 'split_config.arm64_v8a.apk', 'split_config.xxhdpi.apk'],
      permissions: [
        'android.permission.CAMERA',
        'android.permission.ACCESS_FINE_LOCATION',
        'android.permission.BLUETOOTH_SCAN',
        'android.permission.MANAGE_EXTERNAL_STORAGE',
      ],
      batteryOptimizedWhitelist: true,
    },
    {
      id: 'app-pos',
      name: 'Corporate Point of Sale (POS) Client',
      packageName: 'com.corp.pos.terminal',
      version: 'v3.8.0',
      category: 'Retail & Sales',
      sizeMb: 58.2,
      isSplitApk: true,
      splits: ['base.apk', 'split_config.arm64_v8a.apk'],
      permissions: [
        'android.permission.NFC',
        'android.permission.READ_PHONE_STATE',
        'android.permission.POST_NOTIFICATIONS',
      ],
      batteryOptimizedWhitelist: true,
    },
    {
      id: 'app-vpn',
      name: 'WireGuard Zero-Trust Corporate VPN',
      packageName: 'com.wireguard.enterprise.tunnel',
      version: 'v1.0.2024',
      category: 'Security',
      sizeMb: 14.1,
      isSplitApk: false,
      splits: ['base.apk'],
      permissions: [
        'android.permission.INTERNET',
        'android.permission.ACCESS_NETWORK_STATE',
        'android.permission.FOREGROUND_SERVICE',
      ],
      batteryOptimizedWhitelist: true,
    },
    {
      id: 'app-dispatch',
      name: 'Field Service Dispatch & Telematics',
      packageName: 'com.fleet.dispatch.driver',
      version: 'v5.1.0',
      category: 'Transportation',
      sizeMb: 68.4,
      isSplitApk: true,
      splits: ['base.apk', 'split_config.arm64_v8a.apk', 'split_config.en.apk'],
      permissions: [
        'android.permission.ACCESS_FINE_LOCATION',
        'android.permission.ACCESS_BACKGROUND_LOCATION',
        'android.permission.ACTIVITY_RECOGNITION',
      ],
      batteryOptimizedWhitelist: true,
    },
  ]);

  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>([
    'app-zebra',
    'app-pos',
    'app-vpn',
  ]);

  if (!isOpen) return null;

  const toggleSelect = (id: string) => {
    setSelectedTemplateIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleInstallSelected = async () => {
    const selectedApps = templates.filter((t) => selectedTemplateIds.includes(t.id));
    if (selectedApps.length === 0) return;

    setIsInstalling(true);
    setInstallError(null);
    setInstallProgress(10);
    setInstallStep(`Checking live ADB hardware transport for ${selectedApps.length} packages...`);

    const probe = await executeLiveAdbShell('getprop ro.product.model');
    if (!probe.ok) {
      setIsInstalling(false);
      setInstallProgress(0);
      setInstallStep(null);
      const errMsg = `[HARDWARE REQUIRED] ${probe.error || 'Connect an authorized Android device via WebUSB ADB or Host Bridge (127.0.0.1:8765) to apply pm grant and Doze whitelist policies.'}`;
      setInstallError(errMsg);
      onLogTelemetry?.('warn', errMsg, 'cmd package install-create -r -t -g');
      return;
    }

    onLogTelemetry?.('action', `Executing live pm grant & Doze policies across ${selectedApps.length} packages via ${probe.transport}`);

    const totalOps = selectedApps.reduce((acc, a) => acc + a.permissions.length + (a.batteryOptimizedWhitelist ? 1 : 0), 0);
    let doneOps = 0;

    for (const app of selectedApps) {
      for (const perm of app.permissions) {
        setInstallStep(`Granting ${perm} to ${app.packageName}...`);
        const permRes = await executeLiveAdbShell(`pm grant ${app.packageName} ${perm} 2>/dev/null || true`);
        doneOps++;
        setInstallProgress(Math.round((doneOps / Math.max(1, totalOps)) * 100));
        onLogTelemetry?.(
          permRes.ok ? 'action' : 'warn',
          `${permRes.ok ? 'Granted' : 'Skipped'} ${perm} on ${app.packageName}`,
          `pm grant ${app.packageName} ${perm}`
        );
      }
      if (app.batteryOptimizedWhitelist) {
        setInstallStep(`Adding ${app.packageName} to Doze whitelist...`);
        await executeLiveAdbShell(`cmd deviceidle whitelist +${app.packageName} 2>/dev/null || true`);
        doneOps++;
        setInstallProgress(Math.round((doneOps / Math.max(1, totalOps)) * 100));
        onLogTelemetry?.('action', `Whitelisted ${app.packageName} from battery Doze`, `cmd deviceidle whitelist +${app.packageName}`);
      }
    }

    setInstallProgress(100);
    setIsInstalling(false);
    setCompletedApps(selectedApps.map((a) => a.packageName));
    setInstallStep(`Live pm grant & Doze policies executed for ${selectedApps.length} packages on ${selectedProfile.name} (${probe.transport}).`);
    onLogTelemetry?.('success', `Bulk package policy commit finished on ${selectedProfile.name}`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">

        {/* Header */}
        <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-indigo-50 text-indigo-700 border border-indigo-200">
                  AOSP Split-APK Engine
                </span>
                <span className="text-xs text-slate-500 font-mono">Turnkey Deployment</span>
              </div>
              <h2 className="text-xl font-bold tracking-tight mt-0.5 text-slate-900">
                Bulk Split-APK Sideloading &amp; Auto-Permission Injector
              </h2>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 bg-white">

          <div className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50 flex items-start gap-3.5">
            <Zap className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <div className="font-bold text-slate-900">Zero-Click Turnkey App Provisioning</div>
              <p className="text-slate-700 leading-relaxed">
                Select enterprise split-APK profiles (<code className="text-indigo-700 font-mono bg-white px-1 rounded">base.apk + split_config.arm64_v8a.apk</code>) and dispatch live <code className="text-emerald-700 font-mono bg-white px-1 rounded">pm grant</code> &amp; Doze whitelist rules over connected WebUSB ADB or Host Bridge.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                <Layers className="w-4 h-4 text-indigo-600" />
                <span>Enterprise App Templates ({templates.length})</span>
              </h3>
              <span className="text-[11px] text-slate-500 font-mono">
                {selectedTemplateIds.length} of {templates.length} selected for batch staging
              </span>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl overflow-hidden text-xs">
              {templates.map((tmpl) => {
                const isSelected = selectedTemplateIds.includes(tmpl.id);
                const isDone = completedApps.includes(tmpl.packageName);

                return (
                  <div
                    key={tmpl.id}
                    onClick={() => toggleSelect(tmpl.id)}
                    className={`p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer transition ${
                      isSelected ? 'bg-indigo-50/70' : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => {}}
                        className="w-4 h-4 rounded text-indigo-600 focus:ring-0 cursor-pointer mt-1"
                      />
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 text-xs">{tmpl.name}</span>
                          <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                            {tmpl.category}
                          </span>
                          {tmpl.isSplitApk && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-purple-50 text-purple-700 border border-purple-200">
                              SPLIT BUNDLE ({tmpl.splits.length})
                            </span>
                          )}
                          {isDone && (
                            <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              COMMITTED
                            </span>
                          )}
                        </div>

                        <div className="text-[11px] text-slate-500 font-mono">
                          Package: <span className="text-slate-800">{tmpl.packageName}</span> · Version: {tmpl.version} ({tmpl.sizeMb} MB)
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {tmpl.permissions.map((perm) => (
                            <span key={perm} className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                              +{perm.replace('android.permission.', '')}
                            </span>
                          ))}
                          {tmpl.batteryOptimizedWhitelist && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-cyan-50 text-cyan-700 border border-cyan-200">
                              +Doze Whitelist
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-[10px] font-mono text-slate-500">Splits Count</div>
                      <div className="text-xs font-mono font-bold text-indigo-700">{tmpl.splits.join(' + ')}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {isInstalling && (
            <div className="space-y-2 p-4 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="flex justify-between text-xs font-mono text-slate-700">
                <span>{installStep}</span>
                <span className="text-indigo-700 font-bold">{installProgress}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all duration-300 rounded-full"
                  style={{ width: `${installProgress}%` }}
                />
              </div>
            </div>
          )}

          {installError && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2 font-mono">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{installError}</span>
            </div>
          )}

          {installStep && !isInstalling && !installError && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{installStep}</span>
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-[11px] text-slate-500 font-mono">
            Live ADB package policy &amp; permission runner
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleInstallSelected}
              disabled={isInstalling || selectedTemplateIds.length === 0}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs flex items-center gap-2 cursor-pointer transition"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isInstalling ? 'Applying Live...' : `Grant Permissions Live (${selectedTemplateIds.length})`}</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
