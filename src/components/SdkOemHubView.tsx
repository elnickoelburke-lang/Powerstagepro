/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  Cloud,
  Code2,
  Cpu,
  KeyRound,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Smartphone,
  Terminal,
  Wifi,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedAppleUsbmuxd } from '../utils/appleUsbmuxdProtocol';
import { DevConsoleTab } from './DevConsoleTab';
import { OemApiIntegrationHub } from './OemApiIntegrationHub';
import { GoogleAndroidSdkPane } from './sdk/GoogleAndroidSdkPane';
import { GoogleCloudSdkPane } from './sdk/GoogleCloudSdkPane';
import { SamsungKnoxSdkPane } from './sdk/SamsungKnoxSdkPane';
import { AppleEnterpriseSdkPane } from './sdk/AppleEnterpriseSdkPane';
import { MdmActivationCodesPanel } from './sdk/MdmActivationCodesPanel';
import {
  callSdkGateway,
  type HydratedDeviceContext,
  type SdkAuditEntry,
  type SdkPlaneKey,
  type SdkServerStatusResponse,
} from './sdk/sdkCatalog';

interface SdkOemHubViewProps {
  selectedProfile: OEMProfile;
  initialPlane?: SdkPlaneKey;
  onOpenApiStudio?: () => void;
  onOpenCommandConsole?: () => void;
  onOpenNonAdbDebugEnabler?: () => void;
  onNavigateTab?: (tab: string) => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

const PLANE_TABS: Array<{
  id: SdkPlaneKey;
  label: string;
  breadcrumb: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview & Audit', breadcrumb: 'Overview', icon: Activity },
  { id: 'activation_codes', label: 'MDM Activation Codes', breadcrumb: 'Create & Deploy Codes', icon: KeyRound },
  { id: 'google_android', label: 'Google & Android', breadcrumb: 'Android EMM · ZTE', icon: Smartphone },
  { id: 'gcp', label: 'Google Cloud SDK', breadcrumb: 'GCS · KMS · Log · IAM', icon: Cloud },
  { id: 'samsung', label: 'Samsung Knox SDK', breadcrumb: 'AssetLink · KG · KME', icon: ShieldCheck },
  { id: 'apple', label: 'Apple ABM · APNs · DDM', breadcrumb: 'ABM · ASM · APNs · DDM', icon: Building2 },
  { id: 'local_dev', label: 'Dev Console & Local API', breadcrumb: 'Hotspot 9877 · REST v1', icon: Terminal },
];

export const SdkOemHubView: React.FC<SdkOemHubViewProps> = ({
  selectedProfile,
  initialPlane = 'overview',
  onOpenApiStudio,
  onOpenCommandConsole,
  onOpenNonAdbDebugEnabler,
  onNavigateTab,
  onLogTelemetry,
}) => {
  const {
    user,
    googleSdkAccessToken,
    zteAccessToken,
    googleSdkScopes,
    connectGoogleSdkScopes,
    clearGoogleSdkAccessToken,
  } = useFirebaseAuth();

  const activeGoogleToken = googleSdkAccessToken || zteAccessToken || null;

  const [activePlane, setActivePlane] = useState<SdkPlaneKey>(initialPlane);
  const [localSubView, setLocalSubView] = useState<'hotspot_dev' | 'oem_gateway'>('hotspot_dev');
  const [serverStatus, setServerStatus] = useState<SdkServerStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState<boolean>(true);
  const [auditSearch, setAuditSearch] = useState<string>('');
  const [auditVendorFilter, setAuditVendorFilter] = useState<string>('all');

  const [deviceCtx, setDeviceCtx] = useState<HydratedDeviceContext>(() => ({
    model: selectedProfile.name,
    manufacturer: selectedProfile.manufacturer,
    serial: 'PENDING-USB',
    imei: '',
    udid: '',
    csc: 'XSA',
    osVersion: (selectedProfile as { androidVersions?: string[] }).androidVersions?.[0] || 'Android 15',
  }));
  const [isProbingDevice, setIsProbingDevice] = useState<boolean>(false);

  useEffect(() => {
    setActivePlane(initialPlane);
  }, [initialPlane]);

  const fetchSdkStatus = useCallback(async () => {
    setIsLoadingStatus(true);
    try {
      const res = await callSdkGateway<SdkServerStatusResponse>('/api/sdk/status', { method: 'GET' });
      if (res.ok && res.data) {
        setServerStatus(res.data);
      }
    } catch {
      // ignore offline preview transient
    } finally {
      setIsLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchSdkStatus();
  }, [fetchSdkStatus]);

  const handleHydrateConnectedDevice = async () => {
    setIsProbingDevice(true);
    try {
      const appleConnected = sharedAppleUsbmuxd.isConnected();
      const adbConnected = sharedWebUsbAdb.isConnected();

      if (adbConnected) {
        const res = await executeLiveAdbShell(
          'echo "MFG=$(getprop ro.product.manufacturer) MOD=$(getprop ro.product.model) SER=$(getprop ro.serialno) CSC=$(getprop ro.csc.sales_code) OS=$(getprop ro.build.version.release)"'
        );
        const out = res.stdout || '';
        const getVal = (k: string) => {
          const match = out.match(new RegExp(`${k}=([^\\s\\r\\n]+)`));
          return match ? match[1] : '';
        };
        setDeviceCtx((prev) => ({
          ...prev,
          manufacturer: getVal('MFG') || prev.manufacturer,
          model: getVal('MOD') || prev.model,
          serial: getVal('SER') || prev.serial,
          csc: getVal('CSC') || prev.csc,
          osVersion: getVal('OS') ? `Android ${getVal('OS')}` : prev.osVersion,
        }));
        onLogTelemetry?.('success', 'Hydrated sdk.oem context from live Android ADB USB device.');
      } else if (appleConnected) {
        setDeviceCtx((prev) => ({
          ...prev,
          manufacturer: 'Apple Inc.',
          model: 'Apple iOS Device (usbmuxd)',
          osVersion: 'iOS / iPadOS',
        }));
        onLogTelemetry?.('success', 'Hydrated sdk.oem context for Apple usbmuxd transport.');
      } else {
        setDeviceCtx((prev) => ({
          ...prev,
          model: selectedProfile.name,
          manufacturer: selectedProfile.manufacturer,
        }));
        onLogTelemetry?.('info', `Hydrated sdk.oem context from active OEM profile (${selectedProfile.name}).`);
      }
    } finally {
      setIsProbingDevice(false);
    }
  };

  const filteredAudits = useMemo<SdkAuditEntry[]>(() => {
    const list = serverStatus?.recentAudits || [];
    const q = auditSearch.trim().toLowerCase();
    return list.filter((entry) => {
      if (auditVendorFilter !== 'all' && entry.vendor !== auditVendorFilter) return false;
      if (!q) return true;
      return (
        entry.module.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.target.toLowerCase().includes(q)
      );
    });
  }, [serverStatus?.recentAudits, auditSearch, auditVendorFilter]);

  const currentPlaneMeta = PLANE_TABS.find((t) => t.id === activePlane) || PLANE_TABS[0];

  return (
    <div className="space-y-4 min-w-0 max-w-full">
      {/* Top Bar Contract (3_saas_dashboard.md: Breadcrumb Left, Max 2 Actions Right) */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Code2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-mono text-slate-500 truncate">
              <span className="font-semibold text-slate-900">sdk.oem</span>
              <span>/</span>
              <span className="text-blue-600 font-medium truncate">{currentPlaneMeta.breadcrumb}</span>
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              Unified Google Cloud, Android EMM/ZTE, Samsung Knox, Apple ABM/APNs/DDM &amp; Local Bench API
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
          <button
            type="button"
            onClick={() => (activeGoogleToken ? clearGoogleSdkAccessToken() : void connectGoogleSdkScopes())}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <KeyRound className={`w-3.5 h-3.5 ${activeGoogleToken ? 'text-emerald-600' : 'text-blue-600'}`} />
            <span>
              {activeGoogleToken
                ? `Google Scopes Active (${googleSdkScopes.length || 1})`
                : 'Connect Google OAuth'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              void fetchSdkStatus();
              void handleHydrateConnectedDevice();
            }}
            disabled={isLoadingStatus || isProbingDevice}
            className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingStatus || isProbingDevice ? 'animate-spin' : ''}`} />
            <span>Probe SDKs</span>
          </button>
        </div>
      </div>

      {/* Single-Row Segmented Plane Switcher */}
      <div className="bg-white border border-slate-200 rounded-lg p-1.5 overflow-x-auto max-w-full">
        <div className="flex items-center gap-1 min-w-max">
          {PLANE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activePlane === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActivePlane(tab.id)}
                className={`px-3 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-blue-400' : 'text-slate-400'}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Plane 1: Overview & Live Dispatch Audit */}
      {activePlane === 'overview' && (
        <div className="space-y-4">
          {/* 4-Vendor SDK Readiness Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => setActivePlane('google_android')}
              className="bg-white border border-slate-200 hover:border-blue-300 rounded-lg p-4 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Google &amp; Android</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                    activeGoogleToken ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {activeGoogleToken ? 'OAUTH LIVE' : 'NEEDS OAUTH'}
                </span>
              </div>
              <div className="mt-1.5 text-[11px] text-slate-600">Android Management EMM · Zero-Touch ZTE · Kotlin DPC</div>
            </button>

            <button
              type="button"
              onClick={() => setActivePlane('gcp')}
              className="bg-white border border-slate-200 hover:border-blue-300 rounded-lg p-4 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Google Cloud SDK</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                    activeGoogleToken || serverStatus?.environmentConfig.gcpServiceAccountConfigured
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {serverStatus?.environmentConfig.gcpServiceAccountConfigured
                    ? 'SA ENV'
                    : activeGoogleToken
                    ? 'BEARER'
                    : 'STANDBY'}
                </span>
              </div>
              <div className="mt-1.5 text-[11px] text-slate-600">Cloud Storage · Cloud KMS · Cloud Logging · IAM v1</div>
            </button>

            <button
              type="button"
              onClick={() => setActivePlane('samsung')}
              className="bg-white border border-slate-200 hover:border-blue-300 rounded-lg p-4 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Samsung Knox</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                    serverStatus?.environmentConfig.knoxClientConfigured ||
                    serverStatus?.environmentConfig.knoxTokenConfigured
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {serverStatus?.environmentConfig.knoxTokenConfigured ? 'ENV TOKEN' : 'JWT SIGNER'}
                </span>
              </div>
              <div className="mt-1.5 text-[11px] text-slate-600">AssetLink (KAI) · Knox Guard · KME · E-FOTA · Kotlin</div>
            </button>

            <button
              type="button"
              onClick={() => setActivePlane('apple')}
              className="bg-white border border-slate-200 hover:border-blue-300 rounded-lg p-4 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Apple Enterprise</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                    serverStatus?.environmentConfig.appleAbmConfigured ||
                    serverStatus?.environmentConfig.appleApnsConfigured
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  ES256 + H2
                </span>
              </div>
              <div className="mt-1.5 text-[11px] text-slate-600">ABM &amp; ASM API · APNs HTTP/2 · DDM Compiler · Swift</div>
            </button>
          </div>

          {/* Connected Hardware Context Hydration Strip */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-blue-600" />
                <h3 className="text-xs font-semibold text-slate-900">Active Target Hardware Hydration</h3>
              </div>
              <span className="text-[11px] text-slate-500">
                Operator: <span className="font-mono text-slate-700">{user?.email || 'Local Workstation'}</span>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">Model</label>
                <input
                  type="text"
                  value={deviceCtx.model}
                  onChange={(e) => setDeviceCtx((p) => ({ ...p, model: e.target.value }))}
                  className="w-full h-8 px-2.5 rounded border border-slate-200 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">Manufacturer</label>
                <input
                  type="text"
                  value={deviceCtx.manufacturer}
                  onChange={(e) => setDeviceCtx((p) => ({ ...p, manufacturer: e.target.value }))}
                  className="w-full h-8 px-2.5 rounded border border-slate-200 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">Serial Number</label>
                <input
                  type="text"
                  value={deviceCtx.serial}
                  onChange={(e) => setDeviceCtx((p) => ({ ...p, serial: e.target.value }))}
                  className="w-full h-8 px-2.5 rounded border border-slate-200 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">IMEI (Android/ZTE/KME)</label>
                <input
                  type="text"
                  value={deviceCtx.imei}
                  onChange={(e) => setDeviceCtx((p) => ({ ...p, imei: e.target.value }))}
                  placeholder="35..."
                  className="w-full h-8 px-2.5 rounded border border-slate-200 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">Apple UDID</label>
                <input
                  type="text"
                  value={deviceCtx.udid}
                  onChange={(e) => setDeviceCtx((p) => ({ ...p, udid: e.target.value }))}
                  placeholder="00008130-..."
                  className="w-full h-8 px-2.5 rounded border border-slate-200 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">Samsung CSC</label>
                <input
                  type="text"
                  value={deviceCtx.csc}
                  onChange={(e) => setDeviceCtx((p) => ({ ...p, csc: e.target.value }))}
                  className="w-full h-8 px-2.5 rounded border border-slate-200 text-xs font-mono text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Live Dispatch Audit Table (Compact 36px-44px rows, Search & Filter, State Completeness) */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden min-w-0 max-w-full">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
              <div className="min-w-0">
                <h3 className="text-xs font-semibold text-slate-900">SDK Gateway Dispatch Ledger</h3>
                <p className="text-[11px] text-slate-500">Live telemetry of server-executed vendor SDK operations</p>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto min-w-0">
                <div className="relative w-full sm:w-52 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Filter module, action, target..."
                    className="h-8 pl-8 pr-2.5 rounded border border-slate-300 text-xs text-slate-900 w-full min-w-0"
                  />
                </div>
                <select
                  value={auditVendorFilter}
                  onChange={(e) => setAuditVendorFilter(e.target.value)}
                  className="h-8 px-2 rounded border border-slate-300 bg-white text-xs text-slate-800 w-full sm:w-auto min-w-0"
                >
                  <option value="all">All Vendors</option>
                  <option value="google_android">Google / Android</option>
                  <option value="gcp">Google Cloud</option>
                  <option value="samsung_knox">Samsung Knox</option>
                  <option value="apple_enterprise">Apple Enterprise</option>
                </select>
              </div>
            </div>

            {isLoadingStatus ? (
              <div className="p-4 space-y-2">
                {[1, 2, 3].map((row) => (
                  <div key={row} className="h-10 rounded bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : filteredAudits.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <div className="text-xs font-semibold text-slate-900">No SDK Dispatches Recorded Yet</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Select Google Cloud, Android Management, Samsung Knox, or Apple Enterprise above to execute your first SDK operation.
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setActivePlane('gcp')}
                    className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Open Google Cloud SDK
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                      <th className="py-2 px-4">Timestamp</th>
                      <th className="py-2 px-3">Module</th>
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Target</th>
                      <th className="py-2 px-3 text-right">Status</th>
                      <th className="py-2 px-4 text-right">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredAudits.map((item) => (
                      <tr key={item.id} className="h-10 hover:bg-slate-50">
                        <td className="px-4 font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                          {new Date(item.timestampIso).toLocaleTimeString()}
                        </td>
                        <td className="px-3 font-medium text-slate-900 whitespace-nowrap">{item.module}</td>
                        <td className="px-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">{item.action}</td>
                        <td className="px-3 font-mono text-[11px] text-slate-500 truncate max-w-[200px]">{item.target}</td>
                        <td className="px-3 text-right whitespace-nowrap">
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono tabular-nums text-[11px] font-semibold ${
                              item.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {item.status}
                          </span>
                        </td>
                        <td className="px-4 text-right font-mono tabular-nums text-[11px] text-slate-600 whitespace-nowrap">
                          {item.durationMs}ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {activePlane === 'activation_codes' && (
        <MdmActivationCodesPanel
          selectedProfile={selectedProfile}
          deviceCtx={deviceCtx}
          googleBearerToken={activeGoogleToken}
          onRequestGoogleScopes={connectGoogleSdkScopes}
          onAuditCompleted={() => void fetchSdkStatus()}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {activePlane === 'google_android' && (
        <GoogleAndroidSdkPane
          selectedProfile={selectedProfile}
          deviceCtx={deviceCtx}
          googleBearerToken={activeGoogleToken}
          onRequestGoogleScopes={connectGoogleSdkScopes}
          onAuditCompleted={() => void fetchSdkStatus()}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {activePlane === 'gcp' && (
        <GoogleCloudSdkPane
          googleBearerToken={activeGoogleToken}
          gcpEnvConfigured={Boolean(serverStatus?.environmentConfig.gcpServiceAccountConfigured)}
          onRequestGoogleScopes={connectGoogleSdkScopes}
          onAuditCompleted={() => void fetchSdkStatus()}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {activePlane === 'samsung' && (
        <SamsungKnoxSdkPane
          selectedProfile={selectedProfile}
          deviceCtx={deviceCtx}
          knoxEnvConfigured={Boolean(
            serverStatus?.environmentConfig.knoxClientConfigured ||
              serverStatus?.environmentConfig.knoxTokenConfigured
          )}
          onAuditCompleted={() => void fetchSdkStatus()}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {activePlane === 'apple' && (
        <AppleEnterpriseSdkPane
          deviceCtx={deviceCtx}
          appleAbmEnvConfigured={Boolean(serverStatus?.environmentConfig.appleAbmConfigured)}
          appleApnsEnvConfigured={Boolean(serverStatus?.environmentConfig.appleApnsConfigured)}
          onAuditCompleted={() => void fetchSdkStatus()}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {activePlane === 'local_dev' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200">
              <button
                type="button"
                onClick={() => setLocalSubView('hotspot_dev')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  localSubView === 'hotspot_dev' ? 'bg-white text-blue-600' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Wifi className="w-3.5 h-3.5" />
                <span>Hotspot TCP 9877 &amp; Kotlin Agent</span>
              </button>
              <button
                type="button"
                onClick={() => setLocalSubView('oem_gateway')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  localSubView === 'oem_gateway' ? 'bg-white text-blue-600' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Server className="w-3.5 h-3.5" />
                <span>OEM Gateway (Zebra · Moto · TestDPC)</span>
              </button>
            </div>

            {onOpenApiStudio && (
              <button
                type="button"
                onClick={onOpenApiStudio}
                className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Terminal className="w-3.5 h-3.5 text-blue-600" />
                <span>Open PowerStage REST v1 &amp; CLI Studio</span>
              </button>
            )}
          </div>

          {localSubView === 'hotspot_dev' ? (
            <DevConsoleTab
              selectedProfile={selectedProfile}
              onOpenApiStudio={onOpenApiStudio}
              onOpenCommandConsole={onOpenCommandConsole}
              onOpenNonAdbDebugEnabler={onOpenNonAdbDebugEnabler}
              onLogTelemetry={onLogTelemetry}
            />
          ) : (
            <OemApiIntegrationHub
              selectedProfile={selectedProfile}
              onLogTelemetry={onLogTelemetry}
              onNavigateTab={onNavigateTab}
            />
          )}
        </div>
      )}
    </div>
  );
};
