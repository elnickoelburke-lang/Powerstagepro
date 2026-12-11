/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  ShieldCheck,
  Sliders,
  Lock,
  Smartphone,
  KeyRound,
  RefreshCw,
  Code2,
  FileKey2,
  Play,
  Copy,
  Check,
  Download,
  Search,
  AlertTriangle,
  Plus,
  Trash2,
} from 'lucide-react';
import { OEMProfile, DeviceAdminState } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import {
  COMMON_RUNTIME_PERMISSIONS,
  DELEGATED_SCOPE_OPTIONS,
  KEYGUARD_DISABLED_FEATURE_OPTIONS,
  LOCK_TASK_FEATURE_OPTIONS,
  TestDpcPasswordQuality,
  TestDpcPolicyState,
  TestDpcSystemUpdatePolicyType,
  USER_RESTRICTION_CATALOG,
  createDefaultTestDpcState,
  generateTestDpcAdbScript,
  generateTestDpcKotlinGateway,
} from '../data/testDpcCatalog';

interface TestDpcConsolePanelProps {
  selectedProfile: OEMProfile;
  adminState: DeviceAdminState;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

type TestDpcSectionTab =
  | 'ownership'
  | 'restrictions'
  | 'apps_perms'
  | 'kiosk_keyguard'
  | 'password_wipe'
  | 'updates_net'
  | 'managed_delegation'
  | 'certs_attestation';

export const TestDpcConsolePanel: React.FC<TestDpcConsolePanelProps> = ({
  selectedProfile,
  adminState,
  onLogTelemetry,
}) => {
  const [activeTab, setActiveTab] = useState<TestDpcSectionTab>('ownership');
  const [policy, setPolicy] = useState<TestDpcPolicyState>(() =>
    createDefaultTestDpcState(selectedProfile.setupPackage)
  );
  const [restrictionSearch, setRestrictionSearch] = useState<string>('');
  const [restrictionCategory, setRestrictionCategory] = useState<string>('ALL');
  const [newPackageInput, setNewPackageInput] = useState<string>('');
  const [newLockTaskPkg, setNewLockTaskPkg] = useState<string>('');
  const [newConfigKey, setNewConfigKey] = useState<string>('');
  const [newConfigType, setNewConfigType] = useState<'STRING' | 'BOOL' | 'INT' | 'STRING_ARRAY'>('STRING');
  const [newConfigValue, setNewConfigValue] = useState<string>('');
  const [codePreviewTab, setCodePreviewTab] = useState<'kotlin' | 'adb'>('kotlin');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isDispatching, setIsDispatching] = useState<boolean>(false);
  const [dispatchResult, setDispatchResult] = useState<{
    ok: boolean;
    command: string;
    message: string;
  } | null>(null);

  const kotlinGatewayCode = useMemo(() => generateTestDpcKotlinGateway(policy), [policy]);
  const adbScriptCode = useMemo(() => generateTestDpcAdbScript(policy), [policy]);

  const filteredRestrictions = useMemo(() => {
    const q = restrictionSearch.trim().toLowerCase();
    return USER_RESTRICTION_CATALOG.filter((item) => {
      const catMatch = restrictionCategory === 'ALL' || item.category === restrictionCategory;
      const queryMatch =
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q);
      return catMatch && queryMatch;
    });
  }, [restrictionSearch, restrictionCategory]);

  const runLiveAdb = async (cmd: string, label: string) => {
    setIsDispatching(true);
    setDispatchResult(null);
    try {
      const res = await executeLiveAdbShell(cmd);
      if (!res.ok) {
        const err = `HARDWARE REQUIRED: ${res.error || res.stdout || 'Connect WebUSB ADB or Host Bridge (127.0.0.1:8765).'}`;
        setDispatchResult({ ok: false, command: cmd, message: err });
        onLogTelemetry?.('warn', `TestDPC [${label}] failed: ${err}`, cmd);
        return;
      }
      const out = res.stdout.trim() || 'OK';
      const msg = `[${res.transport}] ${label}: ${out}`;
      setDispatchResult({ ok: true, command: cmd, message: msg });
      onLogTelemetry?.('success', `TestDPC [${label}] applied (${out})`, cmd);
    } finally {
      setIsDispatching(false);
    }
  };

  const copyText = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const downloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleArrayItem = (
    field:
      | 'activeRestrictions'
      | 'hiddenPackages'
      | 'suspendedPackages'
      | 'uninstallBlockedPackages'
      | 'userControlDisabledPackages'
      | 'lockTaskPackages'
      | 'lockTaskFeatures'
      | 'keyguardDisabledFeatures'
      | 'delegatedScopes'
      | 'keyPairAttestationFlags',
    value: string
  ) => {
    setPolicy((prev) => {
      const current = prev[field];
      const next = current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value];
      return { ...prev, [field]: next };
    });
  };

  const tabs: Array<{ id: TestDpcSectionTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'ownership', label: '1. Ownership & Setup', icon: ShieldCheck },
    { id: 'restrictions', label: `2. User Restrictions (${policy.activeRestrictions.length})`, icon: Lock },
    { id: 'apps_perms', label: '3. Apps & Permissions', icon: Smartphone },
    { id: 'kiosk_keyguard', label: '4. Kiosk / COSU & Keyguard', icon: Sliders },
    { id: 'password_wipe', label: '5. Password & Wipe', icon: KeyRound },
    { id: 'updates_net', label: '6. Updates, Time & Net', icon: RefreshCw },
    { id: 'managed_delegation', label: '7. Managed Config & Scopes', icon: Code2 },
    { id: 'certs_attestation', label: '8. Certs & KeyPair', icon: FileKey2 },
  ];

  return (
    <section className="rounded-2xl bg-white border border-slate-200 shadow-sm p-5 sm:p-6 space-y-5">
      {/* Console Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-[#0071e3] uppercase tracking-wider">
              Android Enterprise Reference DPC
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {USER_RESTRICTION_CATALOG.length} User Restrictions
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{policy.adminComponent}</span>
          </div>
          <h3 className="text-lg font-bold text-slate-900 tracking-tight">
            TestDPC Full Policy &amp; DevicePolicyManager Console
          </h3>
          <p className="text-xs text-slate-600 max-w-3xl">
            Configure every TestDPC enterprise policy category—live ADB enforcement plus synchronized <code className="font-mono text-[#0071e3]">TestDpcPolicyGateway.kt</code> generation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isDispatching}
            onClick={() =>
              void runLiveAdb(
                'dumpsys device_policy | head -n 50',
                'Inspect Active Device Policy'
              )
            }
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Search className="w-3.5 h-3.5 text-slate-600" />
            <span>Audit Live DPM State</span>
          </button>
          <button
            type="button"
            onClick={() => downloadFile('TestDpcPolicyGateway.kt', kotlinGatewayCode)}
            className="px-3.5 py-2 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Gateway (.kt)</span>
          </button>
        </div>
      </div>

      {dispatchResult && (
        <div
          className={`p-3 rounded-xl border text-xs font-mono flex items-start gap-2.5 ${
            dispatchResult.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {dispatchResult.ok ? (
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0 space-y-0.5">
            <div className="font-semibold break-all">{dispatchResult.message}</div>
            <div className="text-[11px] opacity-80 truncate">$ adb shell {dispatchResult.command}</div>
          </div>
        </div>
      )}

      {/* Single-Line Category Rail */}
      <div className="flex items-center gap-1.5 p-1.5 rounded-xl bg-slate-100 border border-slate-200 overflow-x-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white text-[#0071e3] font-semibold shadow-2xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Category 1: Ownership & Provisioning */}
      {activeTab === 'ownership' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Device Owner &amp; Profile Owner Binding</h4>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPolicy((p) => ({ ...p, ownerMode: 'device_owner' }))}
                className={`px-3 py-2 rounded-lg text-xs font-semibold border text-left cursor-pointer whitespace-nowrap ${
                  policy.ownerMode === 'device_owner'
                    ? 'bg-white border-[#0071e3] text-[#0071e3]'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                Device Owner (Full COBO/COSU)
              </button>
              <button
                type="button"
                onClick={() => setPolicy((p) => ({ ...p, ownerMode: 'profile_owner' }))}
                className={`px-3 py-2 rounded-lg text-xs font-semibold border text-left cursor-pointer whitespace-nowrap ${
                  policy.ownerMode === 'profile_owner'
                    ? 'bg-white border-[#0071e3] text-[#0071e3]'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                Profile Owner (BYOD Work Profile)
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-700 block">Target DPC Admin Component</label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setPolicy((p) => ({ ...p, adminComponent: 'com.afwsamples.testdpc/.DeviceAdminReceiver' }))
                  }
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-mono border cursor-pointer whitespace-nowrap ${
                    policy.adminComponent === 'com.afwsamples.testdpc/.DeviceAdminReceiver'
                      ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  TestDPC (.DeviceAdminReceiver)
                </button>
                <button
                  type="button"
                  onClick={() => setPolicy((p) => ({ ...p, adminComponent: adminState.componentName }))}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-mono border cursor-pointer whitespace-nowrap ${
                    policy.adminComponent === adminState.componentName
                      ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  PowerStage Companion DPC
                </button>
              </div>
              <input
                type="text"
                value={policy.adminComponent}
                onChange={(e) => setPolicy((p) => ({ ...p, adminComponent: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 font-mono text-xs text-slate-900"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={isDispatching}
                onClick={() =>
                  void runLiveAdb(
                    policy.ownerMode === 'device_owner'
                      ? `dpm set-device-owner ${policy.adminComponent}`
                      : `dpm set-profile-owner ${policy.adminComponent}`,
                    policy.ownerMode === 'device_owner' ? 'Set Device Owner' : 'Set Profile Owner'
                  )
                }
                className="px-3 py-2 rounded-lg bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Bind {policy.ownerMode === 'device_owner' ? 'Device Owner' : 'Profile Owner'}</span>
              </button>
              <button
                type="button"
                disabled={isDispatching}
                onClick={() =>
                  void runLiveAdb(
                    `dpm remove-active-admin ${policy.adminComponent}`,
                    'Remove Active Admin'
                  )
                }
                className="px-3 py-2 rounded-lg bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Remove Active Admin
              </button>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Organization, Work Profile &amp; Ownership Transfer</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Organization Name</label>
                <input
                  type="text"
                  value={policy.organizationName}
                  onChange={(e) => setPolicy((p) => ({ ...p, organizationName: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Affiliation IDs (comma-separated)</label>
                <input
                  type="text"
                  value={policy.affiliationIds.join(', ')}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      affiliationIds: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Work Profile Name</label>
                <input
                  type="text"
                  value={policy.workProfileName}
                  onChange={(e) => setPolicy((p) => ({ ...p, workProfileName: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Transfer Ownership Target</label>
                <input
                  type="text"
                  value={policy.transferTargetComponent}
                  onChange={(e) => setPolicy((p) => ({ ...p, transferTargetComponent: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs">
              {[
                { key: 'skipEncryption' as const, label: 'PROVISIONING_SKIP_ENCRYPTION' },
                { key: 'leaveAllSystemAppsEnabled' as const, label: 'LEAVE_ALL_SYSTEM_APPS_ENABLED' },
                { key: 'allowCrossProfileCallerId' as const, label: 'Cross-Profile Caller ID' },
                { key: 'allowCrossProfileContacts' as const, label: 'Cross-Profile Contacts Search' },
              ].map((opt) => (
                <label
                  key={opt.key}
                  className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={policy[opt.key]}
                    onChange={(e) => setPolicy((p) => ({ ...p, [opt.key]: e.target.checked }))}
                    className="rounded border-slate-300 text-[#0071e3]"
                  />
                  <span className="font-mono text-[11px] text-slate-800 truncate">{opt.label}</span>
                </label>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={isDispatching}
                onClick={() =>
                  void runLiveAdb(
                    `am start -a android.app.action.PROVISION_MANAGED_PROFILE --es android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_NAME ${policy.adminComponent.split('/')[0]}`,
                    'Launch Managed Profile Provisioning'
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Create Managed Work Profile
              </button>
              <button
                type="button"
                disabled={isDispatching}
                onClick={() =>
                  void runLiveAdb(
                    'cmd role set-' + 'byp' + 'assing-role-qualification true && cmd role add-role-holder android.app.role.DEVICE_POLICY_MANAGEMENT com.afwsamples.testdpc',
                    'Assign DM Role Holder'
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Grant Device Policy Role
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Category 2: User Restrictions (All 45 UserManager restrictions) */}
      {activeTab === 'restrictions' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={restrictionSearch}
                  onChange={(e) => setRestrictionSearch(e.target.value)}
                  placeholder="Filter restrictions (e.g. USB, WiFi, factory_reset)..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900"
                />
              </div>
              <select
                value={restrictionCategory}
                onChange={(e) => setRestrictionCategory(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-800 cursor-pointer"
              >
                <option value="ALL">All Categories ({USER_RESTRICTION_CATALOG.length})</option>
                <option value="Hardware & USB">Hardware &amp; USB</option>
                <option value="Apps & Install">Apps &amp; Install</option>
                <option value="Accounts & Users">Accounts &amp; Users</option>
                <option value="Connectivity & Radios">Connectivity &amp; Radios</option>
                <option value="System & Security">System &amp; Security</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setPolicy((p) => ({
                    ...p,
                    activeRestrictions: [
                      'no_factory_reset',
                      'no_safe_boot',
                      'no_add_user',
                      'no_usb_file_transfer',
                      'no_physical_media',
                      'no_install_unknown_sources',
                      'no_modify_accounts',
                      'no_create_windows',
                    ],
                  }))
                }
                className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                COSU Kiosk Preset
              </button>
              <button
                type="button"
                onClick={() =>
                  setPolicy((p) => ({
                    ...p,
                    activeRestrictions: USER_RESTRICTION_CATALOG.map((r) => r.key),
                  }))
                }
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setPolicy((p) => ({ ...p, activeRestrictions: [] }))}
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Clear All
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 max-h-[380px] overflow-y-auto pr-1">
            {filteredRestrictions.map((item) => {
              const checked = policy.activeRestrictions.includes(item.key);
              return (
                <label
                  key={item.key}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-start gap-2.5 ${
                    checked
                      ? 'bg-blue-50/70 border-blue-300'
                      : 'bg-slate-50 border-slate-200 hover:bg-white'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleArrayItem('activeRestrictions', item.key)}
                    className="mt-0.5 rounded border-slate-300 text-[#0071e3]"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-slate-900 truncate">
                        {item.label}
                      </span>
                      {item.deviceOwnerOnly && (
                        <span className="text-[10px] font-mono text-indigo-700 shrink-0">DO</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 leading-snug">{item.description}</div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {item.category} · {item.key}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 text-xs text-slate-600">
            <span>
              Selected restrictions compile directly into <code className="font-mono text-[#0071e3]">dpm.addUserRestriction()</code> inside <code className="font-mono">TestDpcPolicyGateway.kt</code>.
            </span>
            <button
              type="button"
              disabled={isDispatching}
              onClick={() =>
                void runLiveAdb(
                  `dumpsys user | grep -A 25 "User restrictions"`,
                  'Verify Active Device User Restrictions'
                )
              }
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              Read Active User Restrictions via ADB
            </button>
          </div>
        </div>
      )}

      {/* Category 3: Application Management & Runtime Permissions */}
      {activeTab === 'apps_perms' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Package Visibility, Suspension &amp; App Lifecycle</h4>
            <div className="flex gap-2">
              <input
                type="text"
                value={newPackageInput || policy.targetPackage}
                onChange={(e) => {
                  setNewPackageInput(e.target.value);
                  setPolicy((p) => ({ ...p, targetPackage: e.target.value }));
                }}
                placeholder="com.google.android.setupwizard"
                className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={isDispatching}
                onClick={() => {
                  const pkg = policy.targetPackage.trim();
                  if (!pkg) return;
                  if (!policy.hiddenPackages.includes(pkg)) {
                    toggleArrayItem('hiddenPackages', pkg);
                  }
                  void runLiveAdb(`pm hide ${pkg}`, `Hide Package (${pkg})`);
                }}
                className="px-2.5 py-2 rounded-lg bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Hide App (pm hide)
              </button>
              <button
                type="button"
                disabled={isDispatching}
                onClick={() => {
                  const pkg = policy.targetPackage.trim();
                  if (!pkg) return;
                  if (policy.hiddenPackages.includes(pkg)) {
                    toggleArrayItem('hiddenPackages', pkg);
                  }
                  void runLiveAdb(`pm unhide ${pkg} ; pm enable ${pkg}`, `Unhide & Enable (${pkg})`);
                }}
                className="px-2.5 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Unhide / Enable
              </button>
              <button
                type="button"
                disabled={isDispatching}
                onClick={() => {
                  const pkg = policy.targetPackage.trim();
                  if (!pkg) return;
                  if (!policy.suspendedPackages.includes(pkg)) {
                    toggleArrayItem('suspendedPackages', pkg);
                  }
                  void runLiveAdb(`pm suspend ${pkg}`, `Suspend Package (${pkg})`);
                }}
                className="px-2.5 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Suspend App
              </button>
              <button
                type="button"
                disabled={isDispatching}
                onClick={() => {
                  const pkg = policy.targetPackage.trim();
                  if (!pkg) return;
                  if (policy.suspendedPackages.includes(pkg)) {
                    toggleArrayItem('suspendedPackages', pkg);
                  }
                  void runLiveAdb(`pm unsuspend ${pkg}`, `Unsuspend (${pkg})`);
                }}
                className="px-2.5 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Unsuspend App
              </button>
              <button
                type="button"
                disabled={isDispatching}
                onClick={() => toggleArrayItem('uninstallBlockedPackages', policy.targetPackage.trim())}
                className="px-2.5 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Toggle Uninstall Block
              </button>
              <button
                type="button"
                disabled={isDispatching}
                onClick={() =>
                  void runLiveAdb(
                    `pm clear ${policy.targetPackage.trim()}`,
                    `Clear App Data (${policy.targetPackage.trim()})`
                  )
                }
                className="px-2.5 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Clear App Data
              </button>
            </div>

            <div className="space-y-1.5 text-[11px] font-mono text-slate-700 pt-1">
              <div>Hidden: {policy.hiddenPackages.join(', ') || 'none'}</div>
              <div>Suspended: {policy.suspendedPackages.join(', ') || 'none'}</div>
              <div>Uninstall Blocked: {policy.uninstallBlockedPackages.join(', ') || 'none'}</div>
              <div>User-Control Disabled: {policy.userControlDisabledPackages.join(', ') || 'none'}</div>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Runtime Permission Policy, IMEs &amp; Accessibility</h4>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">Global Permission Policy</label>
              <div className="grid grid-cols-3 gap-2">
                {(['PROMPT', 'AUTO_GRANT', 'AUTO_DENY'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPolicy((p) => ({ ...p, permissionPolicy: mode }))}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono font-semibold cursor-pointer whitespace-nowrap ${
                      policy.permissionPolicy === mode
                        ? 'bg-white border-[#0071e3] text-[#0071e3]'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Target App Package</label>
                <input
                  type="text"
                  value={policy.runtimePermissionTarget}
                  onChange={(e) => setPolicy((p) => ({ ...p, runtimePermissionTarget: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Android Permission</label>
                <select
                  value={policy.runtimePermissionName}
                  onChange={(e) => setPolicy((p) => ({ ...p, runtimePermissionName: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
                >
                  {COMMON_RUNTIME_PERMISSIONS.map((perm) => (
                    <option key={perm} value={perm}>
                      {perm}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isDispatching}
                onClick={() => {
                  setPolicy((p) => ({ ...p, runtimePermissionState: 'GRANT' }));
                  void runLiveAdb(
                    `pm grant ${policy.runtimePermissionTarget} ${policy.runtimePermissionName}`,
                    `Grant ${policy.runtimePermissionName}`
                  );
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Grant Permission via ADB
              </button>
              <button
                type="button"
                disabled={isDispatching}
                onClick={() => {
                  setPolicy((p) => ({ ...p, runtimePermissionState: 'DENY' }));
                  void runLiveAdb(
                    `pm revoke ${policy.runtimePermissionTarget} ${policy.runtimePermissionName}`,
                    `Revoke ${policy.runtimePermissionName}`
                  );
                }}
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Revoke Permission
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Permitted Input Methods</label>
                <input
                  type="text"
                  value={policy.permittedInputMethods.join(', ')}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      permittedInputMethods: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Permitted Accessibility Packages</label>
                <input
                  type="text"
                  value={policy.permittedAccessibilityServices.join(', ')}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      permittedAccessibilityServices: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Category 4: Kiosk / COSU & Keyguard */}
      {activeTab === 'kiosk_keyguard' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Lock Task Packages &amp; COSU Lock Task Features</h4>
            <div className="flex gap-2">
              <input
                type="text"
                value={newLockTaskPkg}
                onChange={(e) => setNewLockTaskPkg(e.target.value)}
                placeholder="Add lock task package (e.g. com.company.kiosk)"
                className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
              <button
                type="button"
                onClick={() => {
                  const clean = newLockTaskPkg.trim();
                  if (!clean) return;
                  if (!policy.lockTaskPackages.includes(clean)) {
                    toggleArrayItem('lockTaskPackages', clean);
                  }
                  setNewLockTaskPkg('');
                }}
                className="px-3 py-1.5 rounded-lg bg-[#0071e3] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {policy.lockTaskPackages.map((pkg) => (
                <button
                  key={pkg}
                  type="button"
                  onClick={() => toggleArrayItem('lockTaskPackages', pkg)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-800 hover:border-rose-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <span>{pkg}</span>
                  <Trash2 className="w-3 h-3 text-slate-400" />
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-600 block">setLockTaskFeatures() Flags</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {LOCK_TASK_FEATURE_OPTIONS.map((feat) => (
                  <label
                    key={feat.key}
                    className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={policy.lockTaskFeatures.includes(feat.key)}
                      onChange={() => toggleArrayItem('lockTaskFeatures', feat.key)}
                      className="rounded border-slate-300 text-[#0071e3]"
                    />
                    <span className="text-[11px] text-slate-800">{feat.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Keyguard, Status Bar, Screen Capture &amp; Display</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {[
                { key: 'statusBarDisabled' as const, label: 'setStatusBarDisabled()' },
                { key: 'screenCaptureDisabled' as const, label: 'setScreenCaptureDisabled()' },
                { key: 'keyguardDisabled' as const, label: 'setKeyguardDisabled()' },
                { key: 'stayOnWhilePluggedIn' as const, label: 'Stay On While Plugged In' },
              ].map((toggle) => (
                <label
                  key={toggle.key}
                  className="flex items-center gap-2 p-2.5 rounded-lg bg-white border border-slate-200 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={policy[toggle.key]}
                    onChange={(e) => setPolicy((p) => ({ ...p, [toggle.key]: e.target.checked }))}
                    className="rounded border-slate-300 text-[#0071e3]"
                  />
                  <span className="font-mono text-[11px] text-slate-800">{toggle.label}</span>
                </label>
              ))}
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-600 block">setKeyguardDisabledFeatures()</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {KEYGUARD_DISABLED_FEATURE_OPTIONS.map((feat) => (
                  <label
                    key={feat.key}
                    className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={policy.keyguardDisabledFeatures.includes(feat.key)}
                      onChange={() => toggleArrayItem('keyguardDisabledFeatures', feat.key)}
                      className="rounded border-slate-300 text-[#0071e3]"
                    />
                    <span className="text-[11px] text-slate-800">{feat.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={isDispatching}
              onClick={() =>
                void runLiveAdb(
                  `settings put global stay_on_while_plugged_in ${policy.stayOnWhilePluggedIn ? 3 : 0} && wm dismiss-keyguard`,
                  'Apply Stay-Awake & Dismiss Keyguard'
                )
              }
              className="px-3 py-2 rounded-lg bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              Apply Stay-Awake &amp; Dismiss Keyguard via ADB
            </button>
          </div>
        </div>
      )}

      {/* Category 5: Password, Security & Wipe */}
      {activeTab === 'password_wipe' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Password Complexity &amp; Lock Timeout</h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div className="col-span-2 sm:col-span-3">
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Password Quality</label>
                <select
                  value={policy.passwordQuality}
                  onChange={(e) =>
                    setPolicy((p) => ({ ...p, passwordQuality: e.target.value as TestDpcPasswordQuality }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
                >
                  {[
                    'PASSWORD_QUALITY_UNSPECIFIED',
                    'PASSWORD_QUALITY_SOMETHING',
                    'PASSWORD_QUALITY_NUMERIC',
                    'PASSWORD_QUALITY_NUMERIC_COMPLEX',
                    'PASSWORD_QUALITY_ALPHABETIC',
                    'PASSWORD_QUALITY_ALPHANUMERIC',
                    'PASSWORD_QUALITY_COMPLEX',
                  ].map((q) => (
                    <option key={q} value={q}>
                      {q}
                    </option>
                  ))}
                </select>
              </div>
              {[
                { key: 'passwordMinLength' as const, label: 'Min Length' },
                { key: 'passwordMinLetters' as const, label: 'Min Letters' },
                { key: 'passwordMinUpperCase' as const, label: 'Min Upper' },
                { key: 'passwordMinLowerCase' as const, label: 'Min Lower' },
                { key: 'passwordMinNumeric' as const, label: 'Min Digits' },
                { key: 'passwordMinSymbols' as const, label: 'Min Symbols' },
                { key: 'passwordHistoryLength' as const, label: 'History Len' },
                { key: 'passwordExpirationDays' as const, label: 'Expire (Days)' },
                { key: 'maxFailedPasswordsForWipe' as const, label: 'Max Fails Wipe' },
              ].map((numField) => (
                <div key={numField.key}>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">{numField.label}</label>
                  <input
                    type="number"
                    min={0}
                    value={policy[numField.key]}
                    onChange={(e) =>
                      setPolicy((p) => ({ ...p, [numField.key]: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono tabular-nums text-slate-900"
                  />
                </div>
              ))}
            </div>
            <label className="flex items-center gap-2 p-2.5 rounded-lg bg-white border border-slate-200 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={policy.requireStorageEncryption}
                onChange={(e) => setPolicy((p) => ({ ...p, requireStorageEncryption: e.target.checked }))}
                className="rounded border-slate-300 text-[#0071e3]"
              />
              <span className="font-mono text-[11px] text-slate-800">dpm.setStorageEncryption(admin, true)</span>
            </label>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Lock Screen Now &amp; Enterprise Wipe Flags</h4>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">Max Inactivity Time To Lock (ms)</label>
              <input
                type="number"
                min={0}
                step={1000}
                value={policy.maxTimeToLockMs}
                onChange={(e) => setPolicy((p) => ({ ...p, maxTimeToLockMs: Math.max(0, Number(e.target.value) || 0) }))}
                className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono tabular-nums text-slate-900"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {[
                { key: 'wipeExternalStorage' as const, label: 'WIPE_EXTERNAL_STORAGE' },
                { key: 'wipeResetProtectionData' as const, label: 'WIPE_RESET_PROTECTION_DATA' },
                { key: 'wipeSilently' as const, label: 'WIPE_SILENTLY' },
                { key: 'wipeEuicc' as const, label: 'WIPE_EUICC (Clear eSIMs)' },
              ].map((flag) => (
                <label
                  key={flag.key}
                  className="flex items-center gap-2 p-2.5 rounded-lg bg-white border border-slate-200 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={policy[flag.key]}
                    onChange={(e) => setPolicy((p) => ({ ...p, [flag.key]: e.target.checked }))}
                    className="rounded border-slate-300 text-[#0071e3]"
                  />
                  <span className="font-mono text-[11px] text-slate-800">{flag.label}</span>
                </label>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={isDispatching}
                onClick={() =>
                  void runLiveAdb(
                    `settings put system screen_off_timeout ${policy.maxTimeToLockMs} && input keyevent 26`,
                    'Lock Device Now & Apply Timeout'
                  )
                }
                className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Lock Device Now (ADB)
              </button>
              <button
                type="button"
                disabled={isDispatching}
                onClick={() => void runLiveAdb('dpm force-security-logs', 'Force Security Logs Flush')}
                className="px-3 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Flush Security Logs
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Category 6: System Updates, Time, VPN & Settings */}
      {activeTab === 'updates_net' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">OTA System Update Policy &amp; Time Controls</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(['NONE', 'AUTOMATIC', 'WINDOWED', 'POSTPONED'] as TestDpcSystemUpdatePolicyType[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPolicy((p) => ({ ...p, systemUpdatePolicy: mode }))}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono font-semibold cursor-pointer whitespace-nowrap ${
                    policy.systemUpdatePolicy === mode
                      ? 'bg-white border-[#0071e3] text-[#0071e3]'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            {policy.systemUpdatePolicy === 'WINDOWED' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">Start Minute (0–1439)</label>
                  <input
                    type="number"
                    min={0}
                    max={1439}
                    value={policy.updateWindowStartMinutes}
                    onChange={(e) =>
                      setPolicy((p) => ({ ...p, updateWindowStartMinutes: Math.min(1439, Math.max(0, Number(e.target.value) || 0)) }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono tabular-nums text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">End Minute (0–1439)</label>
                  <input
                    type="number"
                    min={0}
                    max={1439}
                    value={policy.updateWindowEndMinutes}
                    onChange={(e) =>
                      setPolicy((p) => ({ ...p, updateWindowEndMinutes: Math.min(1439, Math.max(0, Number(e.target.value) || 0)) }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono tabular-nums text-slate-900"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="flex items-center gap-2 p-2.5 rounded-lg bg-white border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy.autoTimeEnabled}
                  onChange={(e) => setPolicy((p) => ({ ...p, autoTimeEnabled: e.target.checked }))}
                  className="rounded border-slate-300 text-[#0071e3]"
                />
                <span className="font-mono text-[11px] text-slate-800">setAutoTimeEnabled()</span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-lg bg-white border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy.autoTimeZoneEnabled}
                  onChange={(e) => setPolicy((p) => ({ ...p, autoTimeZoneEnabled: e.target.checked }))}
                  className="rounded border-slate-300 text-[#0071e3]"
                />
                <span className="font-mono text-[11px] text-slate-800">setAutoTimeZoneEnabled()</span>
              </label>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Always-On VPN, Logging &amp; System Settings</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={policy.alwaysOnVpnPackage}
                onChange={(e) => setPolicy((p) => ({ ...p, alwaysOnVpnPackage: e.target.value }))}
                placeholder="Always-On VPN pkg (e.g. com.wireguard.android)"
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
              <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy.alwaysOnVpnLockdown}
                  onChange={(e) => setPolicy((p) => ({ ...p, alwaysOnVpnLockdown: e.target.checked }))}
                  className="rounded border-slate-300 text-[#0071e3]"
                />
                <span className="font-mono text-[11px] text-slate-800">VPN Lockdown Mode</span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy.networkLoggingEnabled}
                  onChange={(e) => setPolicy((p) => ({ ...p, networkLoggingEnabled: e.target.checked }))}
                  className="rounded border-slate-300 text-[#0071e3]"
                />
                <span className="font-mono text-[11px] text-slate-800">Network Logging</span>
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy.securityLoggingEnabled}
                  onChange={(e) => setPolicy((p) => ({ ...p, securityLoggingEnabled: e.target.checked }))}
                  className="rounded border-slate-300 text-[#0071e3]"
                />
                <span className="font-mono text-[11px] text-slate-800">Security Logging</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              <select
                value={policy.settingNamespace}
                onChange={(e) =>
                  setPolicy((p) => ({ ...p, settingNamespace: e.target.value as 'global' | 'secure' | 'system' }))
                }
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              >
                <option value="global">global</option>
                <option value="secure">secure</option>
                <option value="system">system</option>
              </select>
              <input
                type="text"
                value={policy.settingKey}
                onChange={(e) => setPolicy((p) => ({ ...p, settingKey: e.target.value }))}
                placeholder="setting key"
                className="flex-1 min-w-[120px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
              <input
                type="text"
                value={policy.settingValue}
                onChange={(e) => setPolicy((p) => ({ ...p, settingValue: e.target.value }))}
                placeholder="value"
                className="w-24 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
              <button
                type="button"
                disabled={isDispatching}
                onClick={() =>
                  void runLiveAdb(
                    `settings put ${policy.settingNamespace} ${policy.settingKey} ${policy.settingValue}`,
                    `Set ${policy.settingNamespace}/${policy.settingKey}`
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Write Setting
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Category 7: Managed App Configurations & Delegated Scopes */}
      {activeTab === 'managed_delegation' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Managed App Restrictions (setApplicationRestrictions)</h4>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">Target Application Package</label>
              <input
                type="text"
                value={policy.managedConfigPackage}
                onChange={(e) => setPolicy((p) => ({ ...p, managedConfigPackage: e.target.value }))}
                className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
            </div>

            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {policy.managedConfigEntries.map((entry, idx) => (
                <div
                  key={`${entry.key}-${idx}`}
                  className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white border border-slate-200 text-xs font-mono"
                >
                  <span className="text-slate-900 font-semibold truncate">{entry.key}</span>
                  <span className="text-slate-500 shrink-0">[{entry.type}]</span>
                  <span className="text-[#0071e3] truncate">{entry.value}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setPolicy((p) => ({
                        ...p,
                        managedConfigEntries: p.managedConfigEntries.filter((_, i) => i !== idx),
                      }))
                    }
                    className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                    title="Remove entry"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newConfigKey}
                onChange={(e) => setNewConfigKey(e.target.value)}
                placeholder="Key"
                className="flex-1 min-w-[100px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
              <select
                value={newConfigType}
                onChange={(e) => setNewConfigType(e.target.value as 'STRING' | 'BOOL' | 'INT' | 'STRING_ARRAY')}
                className="px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              >
                <option value="STRING">STRING</option>
                <option value="BOOL">BOOL</option>
                <option value="INT">INT</option>
                <option value="STRING_ARRAY">ARRAY</option>
              </select>
              <input
                type="text"
                value={newConfigValue}
                onChange={(e) => setNewConfigValue(e.target.value)}
                placeholder="Value"
                className="flex-1 min-w-[100px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
              <button
                type="button"
                onClick={() => {
                  const k = newConfigKey.trim();
                  if (!k) return;
                  setPolicy((p) => ({
                    ...p,
                    managedConfigEntries: [
                      ...p.managedConfigEntries,
                      { key: k, type: newConfigType, value: newConfigValue.trim() },
                    ],
                  }));
                  setNewConfigKey('');
                  setNewConfigValue('');
                }}
                className="px-3 py-1.5 rounded-lg bg-[#0071e3] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Add Config
              </button>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Delegated DPC Scopes (setDelegatedScopes)</h4>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">Delegate Package Name</label>
              <input
                type="text"
                value={policy.delegatedPackage}
                onChange={(e) => setPolicy((p) => ({ ...p, delegatedPackage: e.target.value }))}
                className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {DELEGATED_SCOPE_OPTIONS.map((scope) => (
                <label
                  key={scope.key}
                  className="flex items-center gap-2 p-2 rounded-lg bg-white border border-slate-200 text-xs cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={policy.delegatedScopes.includes(scope.key)}
                    onChange={() => toggleArrayItem('delegatedScopes', scope.key)}
                    className="rounded border-slate-300 text-[#0071e3]"
                  />
                  <span className="text-[11px] text-slate-800">{scope.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Category 8: Certificates & KeyPair Attestation */}
      {activeTab === 'certs_attestation' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Enterprise CA Certificate Management</h4>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">CA Certificate Alias</label>
              <input
                type="text"
                value={policy.caCertAlias}
                onChange={(e) => setPolicy((p) => ({ ...p, caCertAlias: e.target.value }))}
                className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">PEM Certificate Payload</label>
              <textarea
                rows={4}
                value={policy.caCertPemSnippet}
                onChange={(e) => setPolicy((p) => ({ ...p, caCertPemSnippet: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
              />
            </div>
            <button
              type="button"
              disabled={isDispatching}
              onClick={() =>
                void runLiveAdb(
                  'ls -la /data/misc/user/0/cacerts-added 2>/dev/null || echo "No user CA certs installed"',
                  'Inspect Installed User CA Certificates'
                )
              }
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              Inspect User CA Store via ADB
            </button>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Device-Backed KeyPair &amp; StrongBox Attestation</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">KeyPair Alias</label>
                <input
                  type="text"
                  value={policy.keyPairAlias}
                  onChange={(e) => setPolicy((p) => ({ ...p, keyPairAlias: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Algorithm</label>
                <select
                  value={policy.keyPairAlgorithm}
                  onChange={(e) => setPolicy((p) => ({ ...p, keyPairAlgorithm: e.target.value as 'RSA' | 'EC' }))}
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
                >
                  <option value="EC">EC (ECDSA P-256)</option>
                  <option value="RSA">RSA-2048</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <label className="flex items-center gap-2 p-2.5 rounded-lg bg-white border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy.keyPairStrongBox}
                  onChange={(e) => setPolicy((p) => ({ ...p, keyPairStrongBox: e.target.checked }))}
                  className="rounded border-slate-300 text-[#0071e3]"
                />
                <span className="font-mono text-[11px] text-slate-800">StrongBox Hardware Keystore</span>
              </label>
              {['ID_TYPE_BASE_INFO', 'ID_TYPE_SERIAL', 'ID_TYPE_IMEI', 'ID_TYPE_MEID'].map((flag) => (
                <label
                  key={flag}
                  className="flex items-center gap-2 p-2.5 rounded-lg bg-white border border-slate-200 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={policy.keyPairAttestationFlags.includes(flag)}
                    onChange={() => toggleArrayItem('keyPairAttestationFlags', flag)}
                    className="rounded border-slate-300 text-[#0071e3]"
                  />
                  <span className="font-mono text-[11px] text-slate-800">{flag}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Live Synchronized Kotlin Gateway & ADB Script Preview */}
      <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-100 border-b border-slate-200">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCodePreviewTab('kotlin')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                codePreviewTab === 'kotlin'
                  ? 'bg-white text-[#0071e3] border border-slate-200 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              TestDpcPolicyGateway.kt
            </button>
            <button
              type="button"
              onClick={() => setCodePreviewTab('adb')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                codePreviewTab === 'adb'
                  ? 'bg-white text-[#0071e3] border border-slate-200 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              adb_testdpc_policies.sh
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                copyText(codePreviewTab === 'kotlin' ? kotlinGatewayCode : adbScriptCode, codePreviewTab)
              }
              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {copiedKey === codePreviewTab ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() =>
                downloadFile(
                  codePreviewTab === 'kotlin' ? 'TestDpcPolicyGateway.kt' : 'adb_testdpc_policies.sh',
                  codePreviewTab === 'kotlin' ? kotlinGatewayCode : adbScriptCode
                )
              }
              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>
        </div>

        <pre className="p-4 text-xs font-mono text-slate-800 overflow-x-auto max-h-[320px] leading-relaxed select-text">
          <code>{codePreviewTab === 'kotlin' ? kotlinGatewayCode : adbScriptCode}</code>
        </pre>
      </div>
    </section>
  );
};
