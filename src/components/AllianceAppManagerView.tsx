/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import { 
  ShieldCheck, 
  Search, 
  SlidersHorizontal, 
  Play, 
  Power, 
  RotateCcw, 
  Zap, 
  Trash2, 
  CheckCircle2, 
  AlertCircle, 
  Layers, 
  Terminal, 
  ExternalLink, 
  Check, 
  Copy, 
  ChevronRight, 
  ChevronDown, 
  Activity, 
  Radio, 
  Cpu, 
  Smartphone, 
  Lock, 
  Unlock,
  ToggleLeft,
  ToggleRight,
  Filter,
  Eye,
  EyeOff
} from 'lucide-react';
import { ALLIANCE_SAMPLE_APPS, AllianceAppItem, AndroidActivityInfo, AndroidServiceInfo } from '../data/allianceAppDatabase';
import { OEMProfile, DeviceAdminState, DeviceDeveloperState } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';

interface AllianceAppManagerViewProps {
  selectedProfile: OEMProfile;
  adminState: DeviceAdminState;
  developerState?: DeviceDeveloperState;
  isDeviceProvisioned?: boolean;
  onToggleAdbDebugging?: (enabled?: boolean) => void;
  onToggleOemUnlock?: (enabled?: boolean) => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
  initialSearchQuery?: string;
  initialSelectedAppId?: string;
}

export const AllianceAppManagerView: React.FC<AllianceAppManagerViewProps> = ({
  selectedProfile,
  adminState,
  developerState = {
    isAdbEnabled: true,
    isAdbAuthorized: true,
    isOemUnlockAllowed: false,
    isBootloaderUnlocked: false,
  },
  isDeviceProvisioned = false,
  onToggleAdbDebugging,
  onToggleOemUnlock,
  onLogTelemetry,
  initialSearchQuery,
  initialSelectedAppId,
}) => {
  void selectedProfile;
  void adminState;
  void isDeviceProvisioned;
  const [apps, setApps] = useState<AllianceAppItem[]>(ALLIANCE_SAMPLE_APPS);
  const [selectedAppId, setSelectedAppId] = useState<string>(initialSelectedAppId || ALLIANCE_SAMPLE_APPS[0].id);
  const [isLoadingPackages, setIsLoadingPackages] = useState<boolean>(false);
  const [showSystemApps, setShowSystemApps] = useState<boolean>(true);
  const [searchTerm, setSearchTerm] = useState<string>(initialSearchQuery || '');
  const [activeFilter, setActiveFilter] = useState<'all' | 'wizards' | 'system' | 'user' | 'disabled'>('all');
  const [detailTab, setDetailTab] = useState<'activities' | 'services' | 'receivers' | 'app_info'>('activities');

  useEffect(() => {
    if (initialSearchQuery !== undefined) {
      setSearchTerm(initialSearchQuery);
    }
    if (initialSelectedAppId) {
      setSelectedAppId(initialSelectedAppId);
    }
  }, [initialSearchQuery, initialSelectedAppId]);

  // Command feedback state
  const [lastExecutedCommand, setLastExecutedCommand] = useState<{
    command: string;
    output: string;
    timestamp: string;
    isSuccess: boolean;
  } | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };
  void copiedKey;
  void copyToClipboard;

  const selectedApp = apps.find(a => a.id === selectedAppId) || apps[0];

  // Filtering
  const filteredApps = useMemo(() => {
    return apps.filter(app => {
      if (!showSystemApps && app.isSystem) return false;
      if (activeFilter === 'system' && !app.isSystem) return false;
      if (activeFilter === 'user' && app.isSystem) return false;
      if (activeFilter === 'disabled' && app.isEnabled) return false;
      if (activeFilter === 'wizards' && !app.packageName.toLowerCase().includes('setup') && !app.packageName.toLowerCase().includes('provision')) return false;

      if (!searchTerm) return true;
      const q = searchTerm.toLowerCase();
      const inApp = app.appName.toLowerCase().includes(q) || app.packageName.toLowerCase().includes(q);
      const inActivities = app.activities.some(act => act.name.toLowerCase().includes(q) || act.component.toLowerCase().includes(q));
      const inServices = app.services.some(srv => srv.name.toLowerCase().includes(q));
      return inApp || inActivities || inServices;
    });
  }, [apps, showSystemApps, activeFilter, searchTerm]);

  const logAction = (cmd: string, output: string, isSuccess: boolean = true) => {
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setLastExecutedCommand({
      command: cmd,
      output,
      timestamp,
      isSuccess,
    });
    if (onLogTelemetry) {
      onLogTelemetry(isSuccess ? 'success' : 'warn', `[System Manager] ${output}`, cmd);
    }
  };

  const runLiveShellCommand = async (shellCmd: string, onSuccess?: (stdout: string) => void) => {
    const fullCmd = `adb shell ${shellCmd}`;
    const res = await executeLiveAdbShell(shellCmd);
    if (!res.ok) {
      logAction(fullCmd, `HARDWARE REQUIRED: ${res.error || 'No physical ADB device attached.'}`, false);
      return false;
    }
    const out = (res.stdout || '').trim() || `Executed cleanly via ${res.transport}`;
    logAction(fullCmd, `[${res.transport}] ${out}`, true);
    onSuccess?.(res.stdout || '');
    return true;
  };

  const handleLoadLivePackages = async () => {
    setIsLoadingPackages(true);
    try {
      const res = await executeLiveAdbShell('pm list packages -e ; echo "---DISABLED---" ; pm list packages -d');
      if (!res.ok) {
        logAction('adb shell pm list packages', `HARDWARE REQUIRED: ${res.error || 'Connect phone via WebUSB ADB or Host Bridge.'}`, false);
        return;
      }
      const lines = (res.stdout || '').split(/\r?\n/);
      let readingDisabled = false;
      const liveItems: AllianceAppItem[] = [];
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed === '---DISABLED---') {
          readingDisabled = true;
          continue;
        }
        if (trimmed.startsWith('package:')) {
          const pkg = trimmed.slice('package:'.length).trim();
          if (!pkg) continue;
          const existing = ALLIANCE_SAMPLE_APPS.find((a) => a.packageName === pkg);
          if (existing) {
            liveItems.push({ ...existing, isEnabled: !readingDisabled });
          } else {
            liveItems.push({
              id: `live-${pkg}`,
              appName: pkg.split('.').slice(-1)[0] || pkg,
              packageName: pkg,
              isSystem: pkg.startsWith('com.android.') || pkg.startsWith('com.google.android.') || pkg.startsWith('com.sec.'),
              isEnabled: !readingDisabled,
              version: 'live',
              uid: 0,
              dataDir: `/data/user/0/${pkg}`,
              activities: [],
              services: [],
              receivers: [],
            });
          }
        }
      }
      if (liveItems.length > 0) {
        setApps(liveItems);
        setSelectedAppId(liveItems[0].id);
        logAction('adb shell pm list packages', `[${res.transport}] Loaded ${liveItems.length} live packages from attached phone.`, true);
      } else {
        logAction('adb shell pm list packages', 'No packages parsed from device output.', false);
      }
    } finally {
      setIsLoadingPackages(false);
    }
  };

  const handleLaunchActivity = (activity: AndroidActivityInfo) => {
    void runLiveShellCommand(`am start -n ${activity.component}`);
  };

  const handleToggleActivity = (activityComponent: string) => {
    const targetAct = selectedApp.activities.find((a) => a.component === activityComponent);
    if (!targetAct) return;
    const nextState = !targetAct.isEnabled;
    void runLiveShellCommand(`pm ${nextState ? 'enable' : 'disable'} ${activityComponent}`, () => {
      setApps(prev => prev.map(app => {
        if (app.id !== selectedApp.id) return app;
        return {
          ...app,
          activities: app.activities.map(act =>
            act.component === activityComponent ? { ...act, isEnabled: nextState } : act
          ),
        };
      }));
    });
  };

  const handleStartService = (service: AndroidServiceInfo) => {
    void runLiveShellCommand(`am startservice -n ${service.component}`);
  };

  const handleStopService = (service: AndroidServiceInfo) => {
    void runLiveShellCommand(`am stopservice -n ${service.component}`);
  };

  const handleToggleService = (serviceComponent: string) => {
    const targetSrv = selectedApp.services.find((s) => s.component === serviceComponent);
    if (!targetSrv) return;
    const nextState = !targetSrv.isEnabled;
    void runLiveShellCommand(`pm ${nextState ? 'enable' : 'disable'} ${serviceComponent}`, () => {
      setApps(prev => prev.map(app => {
        if (app.id !== selectedApp.id) return app;
        return {
          ...app,
          services: app.services.map(srv =>
            srv.component === serviceComponent ? { ...srv, isEnabled: nextState } : srv
          ),
        };
      }));
    });
  };

  const handleToggleFreezePackage = (pkgName: string) => {
    const targetApp = apps.find((a) => a.packageName === pkgName);
    if (!targetApp) return;
    const nextState = !targetApp.isEnabled;
    void runLiveShellCommand(`pm ${nextState ? 'enable' : 'disable-user --user 0'} ${pkgName}`, () => {
      setApps(prev => prev.map(app => app.packageName === pkgName ? { ...app, isEnabled: nextState } : app));
    });
  };

  const handleForceStop = (pkgName: string) => {
    void runLiveShellCommand(`am force-stop ${pkgName}`);
  };

  const handleClearData = (pkgName: string) => {
    void runLiveShellCommand(`pm clear ${pkgName}`);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Header Banner - Enterprise System Manager */}
      <div className="p-6 rounded-2xl border bg-gradient-to-r from-blue-50/80 via-white to-cyan-50/80 border-slate-200 shadow-sm text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full border bg-cyan-50 text-cyan-800 border-cyan-200 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-cyan-600" />
                <span>System Manager Mode</span>
              </span>
              <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full border font-mono bg-indigo-50 text-indigo-800 border-indigo-200">
                Component Activator & MDM
              </span>
              <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full border font-mono bg-emerald-50 text-emerald-800 border-emerald-200">
                Device Owner API
              </span>
            </div>

            <h1 className="text-2xl lg:text-3xl font-bold tracking-tight flex items-center gap-3 text-slate-900">
              <Layers className="w-8 h-8 text-blue-600" />
              <span>App Manager & Activity Activator</span>
            </h1>

            <p className="text-xs sm:text-sm max-w-3xl leading-relaxed text-slate-600">
              Inspect all installed Android applications, toggle singular <code className="text-blue-700 font-semibold bg-slate-100 px-1.5 py-0.5 rounded font-mono">Activities</code> and <code className="text-indigo-700 font-semibold bg-slate-100 px-1.5 py-0.5 rounded font-mono">Services</code> on or off, launch individual screens directly without setup wizard blockers, and freeze OEM packages via DPC or ADB.
            </p>
          </div>

          {/* Quick Authority & Developer Toggles */}
          <div className="flex flex-wrap lg:flex-col items-start lg:items-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const nextState = !developerState.isAdbEnabled;
                void runLiveShellCommand(`settings put global adb_enabled ${nextState ? '1' : '0'}`, () => {
                  onToggleAdbDebugging?.(nextState);
                });
              }}
              className={`px-3.5 py-2 text-xs font-bold rounded-xl transition-all shadow-sm flex items-center gap-2 cursor-pointer ${
                developerState.isAdbEnabled
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-amber-500 hover:bg-amber-600 text-white'
              }`}
              title="Toggle Android USB Debugging on attached phone"
            >
              <Zap className="w-4 h-4 fill-current" />
              <span>{developerState.isAdbEnabled ? 'ADB Debugging: Active' : 'Enable ADB Debugging'}</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                const nextOem = !developerState.isBootloaderUnlocked;
                if (!sharedWebUsbFastboot.isConnected()) {
                  logAction(
                    `fastboot ${nextOem ? 'flashing unlock' : 'flashing lock'}`,
                    'HARDWARE REQUIRED: Pair a device in Fastboot mode via WebUSB before issuing flashing lock/unlock.',
                    false
                  );
                  return;
                }
                try {
                  const res = await sharedWebUsbFastboot.command(nextOem ? 'flashing unlock' : 'flashing lock');
                  onToggleOemUnlock?.(nextOem);
                  logAction(`fastboot ${nextOem ? 'flashing unlock' : 'flashing lock'}`, `${res.status}: ${res.payload}`, true);
                } catch (err: any) {
                  logAction(`fastboot ${nextOem ? 'flashing unlock' : 'flashing lock'}`, err?.message || 'Fastboot command failed', false);
                }
              }}
              className={`px-3.5 py-2 text-xs font-semibold rounded-xl border transition-all flex items-center gap-2 cursor-pointer ${
                developerState.isBootloaderUnlocked
                  ? 'bg-purple-50 hover:bg-purple-100 border-purple-300 text-purple-800'
                  : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
              }`}
              title="Send Fastboot OEM Bootloader Unlock/Lock to paired WebUSB Bootloader"
            >
              <Unlock className="w-4 h-4" />
              <span>{developerState.isBootloaderUnlocked ? 'Bootloader: UNLOCKED' : 'OEM Unlock (Fastboot)'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Control Strip: Search, System Apps Toggle, Filters */}
      <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search apps, package names, or singular activities (e.g. SetupWizardActivity, Settings)..."
              className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 transition-colors font-mono"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleLoadLivePackages}
              disabled={isLoadingPackages}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-all flex items-center gap-2 cursor-pointer"
              title="Query pm list packages from physical connected phone"
            >
              <Smartphone className="w-4 h-4" />
              <span>{isLoadingPackages ? 'Loading...' : 'Load From Phone (ADB)'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSystemApps(!showSystemApps)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all flex items-center gap-2 cursor-pointer ${
                showSystemApps
                  ? 'bg-blue-50 text-blue-800 border-blue-200'
                  : 'bg-slate-100 text-slate-600 border-slate-300 hover:text-slate-900'
              }`}
              title="Show or hide core Android OS system packages"
            >
              {showSystemApps ? <Eye className="w-4 h-4 text-blue-600" /> : <EyeOff className="w-4 h-4" />}
              <span>System Apps: {showSystemApps ? 'SHOWING' : 'HIDDEN'}</span>
            </button>
          </div>
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pt-1 text-xs">
          {[
            { id: 'all', label: `All Apps (${apps.length})` },
            { id: 'wizards', label: 'Setup Wizards & OOBE' },
            { id: 'system', label: 'System Only' },
            { id: 'user', label: 'User Apps' },
            { id: 'disabled', label: 'Frozen / Disabled' },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveFilter(tab.id as any)}
              className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
                activeFilter === tab.id
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Master-Detail Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Apps List (5 Cols) */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-500 px-1 font-mono">
            <span>Showing {filteredApps.length} packages</span>
            <span>Selected: {selectedApp.appName}</span>
          </div>

          <div className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
            {filteredApps.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-xs bg-white border border-slate-200 rounded-xl">
                No packages match your search or filter criteria.
              </div>
            ) : (
              filteredApps.map(app => {
                const isSelected = app.id === selectedAppId;
                return (
                  <div
                    key={app.id}
                    onClick={() => setSelectedAppId(app.id)}
                    className={`p-3.5 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-3 ${
                      isSelected
                        ? 'bg-blue-50 border-blue-500 shadow-sm ring-1 ring-blue-500/20'
                        : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${
                          app.isEnabled ? 'bg-emerald-500' : 'bg-rose-500'
                        }`} />
                        <h3 className="text-sm font-semibold text-slate-900 truncate">
                          {app.appName}
                        </h3>
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                          {app.isSystem ? 'SYSTEM' : 'USER'}
                        </span>
                      </div>

                      <div className="text-xs font-mono text-blue-700 truncate">
                        {app.packageName}
                      </div>

                      <div className="text-[10px] text-slate-500 flex items-center gap-3 pt-0.5">
                        <span>{app.activities.length} Activities</span>
                        <span>{app.services.length} Services</span>
                        <span>UID {app.uid}</span>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold uppercase ${
                        app.isEnabled
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}>
                        {app.isEnabled ? 'ACTIVE' : 'FROZEN'}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Component Inspector & Activator (7 Cols) */}
        <div className="lg:col-span-7 space-y-4">
          <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-6">
            {/* App Detail Header & Quick Controls */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900 tracking-wide">
                    {selectedApp.appName}
                  </h2>
                  <span className={`text-[10px] font-mono px-2 py-0.5 rounded uppercase font-bold ${
                    selectedApp.isEnabled
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}>
                    {selectedApp.isEnabled ? 'ACTIVE' : 'DISABLED'}
                  </span>
                </div>
                <div className="text-xs font-mono text-blue-700 mt-0.5 break-all">
                  {selectedApp.packageName}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleToggleFreezePackage(selectedApp.packageName)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                    selectedApp.isEnabled
                      ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
                  }`}
                  title={selectedApp.isEnabled ? 'Freeze / Disable app (pm disable-user)' : 'Unfreeze app'}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{selectedApp.isEnabled ? 'Freeze App' : 'Unfreeze App'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleForceStop(selectedApp.packageName)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Kill all tasks (am force-stop)"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
                  <span>Force Stop</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleClearData(selectedApp.packageName)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Clear data and cache (pm clear)"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                  <span>Clear Data</span>
                </button>
              </div>
            </div>

            {/* Component Navigation Sub-Tabs */}
            <div className="flex items-center gap-2 border-b border-slate-200 text-xs font-medium pb-2">
              <button
                type="button"
                onClick={() => setDetailTab('activities')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                  detailTab === 'activities'
                    ? 'bg-blue-600 text-white font-semibold shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 bg-slate-100'
                }`}
              >
                <Activity className={`w-3.5 h-3.5 ${detailTab === 'activities' ? 'text-white' : 'text-blue-600'}`} />
                <span>Activities ({selectedApp.activities.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setDetailTab('services')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                  detailTab === 'services'
                    ? 'bg-blue-600 text-white font-semibold shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 bg-slate-100'
                }`}
              >
                <Cpu className={`w-3.5 h-3.5 ${detailTab === 'services' ? 'text-white' : 'text-indigo-600'}`} />
                <span>Services ({selectedApp.services.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setDetailTab('receivers')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                  detailTab === 'receivers'
                    ? 'bg-blue-600 text-white font-semibold shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 bg-slate-100'
                }`}
              >
                <Radio className={`w-3.5 h-3.5 ${detailTab === 'receivers' ? 'text-white' : 'text-emerald-600'}`} />
                <span>Receivers ({selectedApp.receivers.length})</span>
              </button>
            </div>

            {/* TAB 1: ACTIVITIES */}
            {detailTab === 'activities' && (
              <div className="space-y-3">
                <div className="text-xs text-slate-600 leading-relaxed">
                  Click <strong className="text-slate-900">Launch</strong> to start any singular activity directly via <code className="text-blue-700 font-mono bg-slate-100 px-1 rounded">am start -n</code>, stepping straight into any target activity.
                </div>

                <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                  {selectedApp.activities.map((activity, idx) => (
                    <div
                      key={`${activity.component}-${idx}`}
                      className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 hover:border-blue-300 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className={`w-2 h-2 rounded-full ${activity.isEnabled ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                            <h4 className="text-xs font-bold text-slate-900 font-mono">
                              {activity.name}
                            </h4>
                            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                              {activity.isExported ? 'EXPORTED' : 'INTERNAL'}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-blue-700 break-all">
                            {activity.component}
                          </div>
                          {activity.description && (
                            <p className="text-[11px] text-slate-600 leading-snug pt-0.5">
                              {activity.description}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleLaunchActivity(activity)}
                            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                            title="Launch this activity screen directly (am start -n)"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>Launch</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleActivity(activity.component)}
                            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                              activity.isEnabled
                                ? 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                            title={activity.isEnabled ? 'Disable this component' : 'Enable this component'}
                          >
                            {activity.isEnabled ? <ToggleRight className="w-4 h-4 text-emerald-600" /> : <ToggleLeft className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB 2: SERVICES */}
            {detailTab === 'services' && (
              <div className="space-y-3">
                <div className="text-xs text-slate-600 leading-relaxed">
                  Start, stop, or toggle background services directly without killing the parent process.
                </div>

                <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                  {selectedApp.services.length === 0 ? (
                    <div className="p-8 text-center text-slate-500 text-xs">
                      No background services declared in this package manifest.
                    </div>
                  ) : (
                    selectedApp.services.map((service, idx) => (
                      <div
                        key={`${service.component}-${idx}`}
                        className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 hover:border-indigo-300 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className={`w-2 h-2 rounded-full ${service.isEnabled ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                              <h4 className="text-xs font-bold text-slate-900 font-mono">
                                {service.name}
                              </h4>
                              {service.isForeground && (
                                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  FOREGROUND
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-indigo-700 break-all">
                              {service.component}
                            </div>
                            {service.description && (
                              <p className="text-[11px] text-slate-600 leading-snug pt-0.5">
                                {service.description}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleStartService(service)}
                              className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs flex items-center gap-1 transition-colors cursor-pointer"
                              title="Start service (am startservice)"
                            >
                              <Play className="w-3 h-3 fill-current" />
                              <span>Start</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleStopService(service)}
                              className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                              title="Stop service (am stopservice)"
                            >
                              <span>Stop</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleToggleService(service.component)}
                              className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 cursor-pointer"
                              title={service.isEnabled ? 'Disable service' : 'Enable service'}
                            >
                              {service.isEnabled ? <ToggleRight className="w-4 h-4 text-emerald-600" /> : <ToggleLeft className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: RECEIVERS */}
            {detailTab === 'receivers' && (
              <div className="space-y-3">
                <div className="text-xs text-slate-600">
                  Broadcast receivers registered in the Android manifest listening for system events.
                </div>

                <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                  {selectedApp.receivers.length === 0 ? (
                    <div className="p-8 text-center text-slate-500 text-xs">
                      No static broadcast receivers declared.
                    </div>
                  ) : (
                    selectedApp.receivers.map((receiver, idx) => (
                      <div
                        key={`${receiver.component}-${idx}`}
                        className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <h4 className="text-xs font-bold text-slate-900 font-mono">
                              {receiver.name}
                            </h4>
                            <div className="text-[11px] font-mono text-blue-700 break-all">
                              {receiver.component}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap pt-1">
                              {receiver.intentFilters.map((action, actionIdx) => (
                                <span
                                  key={actionIdx}
                                  className="text-[10px] font-mono px-2 py-0.5 rounded bg-white border border-slate-200 text-emerald-700"
                                >
                                  {action}
                                </span>
                              ))}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              const action = receiver.intentFilters[0] || 'android.intent.action.BOOT_COMPLETED';
                              void runLiveShellCommand(`am broadcast -a ${action} -n ${receiver.component}`);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                          >
                            <Zap className="w-3.5 h-3.5 fill-current" />
                            <span>Broadcast</span>
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Real-Time Action Feedback Terminal */}
            {lastExecutedCommand && (
              <div className={`p-3 rounded-xl border font-mono text-xs space-y-1 ${
                lastExecutedCommand.isSuccess
                  ? 'bg-slate-50 border-slate-200'
                  : 'bg-rose-50 border-rose-200'
              }`}>
                <div className="flex items-center justify-between text-slate-500 text-[10px]">
                  <span>Last Executed ADB Command:</span>
                  <span>{lastExecutedCommand.timestamp}</span>
                </div>
                <div className="text-blue-700 font-semibold break-all">
                  $ {lastExecutedCommand.command}
                </div>
                <div className={`text-[11px] pt-0.5 ${lastExecutedCommand.isSuccess ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {lastExecutedCommand.output}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
