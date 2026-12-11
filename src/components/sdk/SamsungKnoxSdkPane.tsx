/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  FileCode2,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import type { OEMProfile } from '../../types';
import {
  buildSamsungKotlinSdkSnippet,
  callSdkGateway,
  type HydratedDeviceContext,
} from './sdkCatalog';

interface SamsungKnoxSdkPaneProps {
  selectedProfile: OEMProfile;
  deviceCtx: HydratedDeviceContext;
  knoxEnvConfigured: boolean;
  onAuditCompleted?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

const KNOX_REGIONS = [
  { id: 'global', label: 'Global (kcs.samsungknox.com)', origin: 'https://kcs.samsungknox.com' },
  { id: 'us', label: 'US (us-kcs-api.samsungknox.com)', origin: 'https://us-kcs-api.samsungknox.com' },
  { id: 'eu', label: 'EU (eu-kcs-api.samsungknox.com)', origin: 'https://eu-kcs-api.samsungknox.com' },
  { id: 'ap', label: 'APAC (ap-kcs-api.samsungknox.com)', origin: 'https://ap-kcs-api.samsungknox.com' },
];

export const SamsungKnoxSdkPane: React.FC<SamsungKnoxSdkPaneProps> = ({
  selectedProfile,
  deviceCtx,
  knoxEnvConfigured,
  onAuditCompleted,
  onLogTelemetry,
}) => {
  const [regionOrigin, setRegionOrigin] = useState<string>(KNOX_REGIONS[0].origin);
  const [clientIdentifier, setClientIdentifier] = useState<string>('');
  const [privateKeyPem, setPrivateKeyPem] = useState<string>('');
  const [accessToken, setAccessToken] = useState<string>('');
  const [targetImeiOrSerial, setTargetImeiOrSerial] = useState<string>(deviceCtx.imei || deviceCtx.serial || '');
  const [serviceTab, setServiceTab] = useState<'assetlink' | 'kg' | 'kme' | 'efota'>('assetlink');
  const [lockMessage, setLockMessage] = useState<string>('Managed Enterprise Hardware - Contact IT Depot');
  const [kmeProfileId, setKmeProfileId] = useState<string>('');
  const [bulkIdentifiersText, setBulkIdentifiersText] = useState<string>('');

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [responseMeta, setResponseMeta] = useState<{ status: number; ok: boolean; durationMs: number } | null>(null);
  const [responseJson, setResponseJson] = useState<string>('');
  const [rightView, setRightView] = useState<'response' | 'kotlin'>('response');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const parsedTargetUids = (() => {
    const raw = bulkIdentifiersText.trim() || targetImeiOrSerial.trim();
    if (!raw) return [];
    return raw
      .split(/[\r\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 50);
  })();

  const handleExchangeToken = async (exchangeLive: boolean) => {
    setIsRunning(true);
    setRightView('response');
    try {
      const res = await callSdkGateway<any>('/api/sdk/samsung/token', {
        method: 'POST',
        body: {
          regionOrigin,
          clientIdentifier: clientIdentifier.trim(),
          privateKeyPem: privateKeyPem.trim(),
          validityMinutes: 30,
          exchangeLive,
        },
      });
      if (res.ok && res.data?.data?.accessToken) {
        setAccessToken(String(res.data.data.accessToken));
      }
      setResponseMeta({ status: res.status, ok: res.ok, durationMs: res.durationMs });
      setResponseJson(JSON.stringify(res.data, null, 2));
      onAuditCompleted?.();
      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `Samsung Knox Auth (${exchangeLive ? 'Live Exchange' : 'JWT Sign'}) -> HTTP ${res.status}`
      );
    } catch (err: any) {
      setResponseMeta({ status: 500, ok: false, durationMs: 0 });
      setResponseJson(JSON.stringify({ ok: false, error: err?.message || 'Knox Auth failed' }, null, 2));
    } finally {
      setIsRunning(false);
    }
  };

  const runKnoxAction = async (
    service: 'assetlink' | 'kg' | 'kme' | 'efota',
    action: string,
    payload: Record<string, unknown> = {}
  ) => {
    setIsRunning(true);
    setRightView('response');
    try {
      const res = await callSdkGateway('/api/sdk/samsung/dispatch', {
        method: 'POST',
        body: {
          regionOrigin,
          accessToken: accessToken.trim(),
          clientIdentifier: clientIdentifier.trim(),
          service,
          action,
          payload,
        },
      });
      setResponseMeta({ status: res.status, ok: res.ok, durationMs: res.durationMs });
      setResponseJson(JSON.stringify(res.data, null, 2));
      onAuditCompleted?.();
      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `Samsung ${service.toUpperCase()} ${action} -> HTTP ${res.status} (${res.durationMs}ms)`
      );
    } catch (err: any) {
      setResponseMeta({ status: 500, ok: false, durationMs: 0 });
      setResponseJson(JSON.stringify({ ok: false, error: err?.message || 'Knox dispatch failed' }, null, 2));
    } finally {
      setIsRunning(false);
    }
  };

  const kotlinSnippet = buildSamsungKotlinSdkSnippet(selectedProfile, deviceCtx);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId('knox-copy');
      setTimeout(() => setCopiedId(null), 1500);
    } catch {}
  };

  return (
    <div className="space-y-4">
      {/* Knox Auth Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-semibold text-slate-900">Samsung Knox Cloud, Guard, KME &amp; AssetLink SDKs</h3>
              <span
                className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold ${
                  accessToken || knoxEnvConfigured
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                }`}
              >
                {accessToken ? 'SESSION TOKEN READY' : knoxEnvConfigured ? 'SERVER CREDS' : 'SIGN JWT'}
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Signs RS512/ES256 client assertion JWTs on the server and dispatches live Knox Guard, KME, AssetLink (KAI), and E-FOTA REST operations.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={regionOrigin}
              onChange={(e) => setRegionOrigin(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900"
            >
              {KNOX_REGIONS.map((r) => (
                <option key={r.id} value={r.origin}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 pt-1">
          <input
            type="text"
            value={clientIdentifier}
            onChange={(e) => setClientIdentifier(e.target.value)}
            placeholder="Knox Client Identifier (or leave blank for server env)"
            className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
          />
          <input
            type="password"
            value={privateKeyPem}
            onChange={(e) => setPrivateKeyPem(e.target.value)}
            placeholder="PKCS#8 Private Key PEM (session-only, never stored)"
            className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => void handleExchangeToken(false)}
              className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Sign JWT</span>
            </button>
            <button
              type="button"
              disabled={isRunning}
              onClick={() => void handleExchangeToken(true)}
              className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Exchange Access Token</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Split Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="grid grid-cols-4 p-0.5 rounded-lg bg-slate-100 border border-slate-200">
            {[
              { id: 'assetlink', label: 'AssetLink' },
              { id: 'kg', label: 'Knox Guard' },
              { id: 'kme', label: 'KME v2' },
              { id: 'efota', label: 'E-FOTA' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setServiceTab(t.id as any)}
                className={`py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                  serviceTab === t.id ? 'bg-white text-blue-600' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Active Access Token (optional if set in server env)</label>
              <input
                type="password"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="x-knox-apitoken / Bearer"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Target Device IMEI or Serial</label>
              <input
                type="text"
                value={targetImeiOrSerial}
                onChange={(e) => setTargetImeiOrSerial(e.target.value)}
                placeholder="350000000000000 / R58..."
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
              />
            </div>
          </div>

          {serviceTab === 'assetlink' && (
            <div className="space-y-3 pt-1">
              <p className="text-[11px] text-slate-500">
                AssetLink / Knox Asset Intelligence (KAI) fleet device health, battery/thermal alerts, and enterprise telemetry queries.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runKnoxAction('assetlink', 'kai_devices')}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>List AssetLink Devices</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runKnoxAction('assetlink', 'kai_alerts')}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  Query Fleet Alerts
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runKnoxAction('assetlink', 'kai_telemetry', {
                      deviceIds: targetImeiOrSerial ? [targetImeiOrSerial] : [],
                    })
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  Device Telemetry
                </button>
              </div>
            </div>
          )}

          {serviceTab === 'kg' && (
            <div className="space-y-3 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Lock Screen Message</label>
                <input
                  type="text"
                  value={lockMessage}
                  onChange={(e) => setLockMessage(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runKnoxAction('kg', 'kg_authorization')}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Check KG Auth
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runKnoxAction('kg', 'kg_list')}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  List KG Fleet
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runKnoxAction('kg', 'kg_lock', {
                      deviceUid: parsedTargetUids,
                      message: lockMessage,
                    })
                  }
                  className="h-9 px-3 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Lock ({parsedTargetUids.length || 0})</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runKnoxAction('kg', 'kg_unlock', {
                      deviceUid: parsedTargetUids,
                    })
                  }
                  className="h-9 px-3 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Unlock ({parsedTargetUids.length || 0})</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runKnoxAction('kg', 'kg_complete', {
                      deviceUid: parsedTargetUids,
                    })
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  Complete Lease
                </button>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Optional Bulk Knox Guard IMEI / Serial List (1 per line, max 50)
                </label>
                <textarea
                  rows={2}
                  value={bulkIdentifiersText}
                  onChange={(e) => setBulkIdentifiersText(e.target.value)}
                  placeholder="Leave blank to use single Target Device field above"
                  className="w-full p-2 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
            </div>
          )}

          {serviceTab === 'kme' && (
            <div className="space-y-3 pt-1">
              <p className="text-[11px] text-slate-500">
                Knox Mobile Enrollment (KME) profile inspection, batch IMEI/Serial device upload, and clean unassignment prior to resale.
              </p>
              <div className="grid grid-cols-1 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    KME Profile ID (required for Batch Upload)
                  </label>
                  <input
                    type="text"
                    value={kmeProfileId}
                    onChange={(e) => setKmeProfileId(e.target.value)}
                    placeholder="kme-profile-uuid"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Bulk IMEI / Serial List (1 per line or comma-separated, max 50 · parsed: {parsedTargetUids.length})
                  </label>
                  <textarea
                    rows={3}
                    value={bulkIdentifiersText}
                    onChange={(e) => setBulkIdentifiersText(e.target.value)}
                    placeholder={'352099110011223\nR58X1102'}
                    className="w-full p-2 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runKnoxAction('kme', 'list_profiles')}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  List KME Profiles
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runKnoxAction('kme', 'list_devices')}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  List KME Devices
                </button>
                <button
                  type="button"
                  disabled={isRunning || parsedTargetUids.length === 0 || !kmeProfileId.trim()}
                  onClick={() =>
                    void runKnoxAction('kme', 'upload_devices', {
                      profileId: kmeProfileId.trim(),
                      deviceList: parsedTargetUids.map((id) =>
                        /^\d{14,16}$/.test(id) ? { imei: id } : { serialNumber: id }
                      ),
                    })
                  }
                  className="h-9 px-3 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40 text-xs font-semibold text-emerald-800 cursor-pointer"
                >
                  Batch Upload ({parsedTargetUids.length})
                </button>
                <button
                  type="button"
                  disabled={isRunning || parsedTargetUids.length === 0}
                  onClick={() =>
                    void runKnoxAction('kme', 'unassign_devices', {
                      deviceList: parsedTargetUids,
                    })
                  }
                  className="h-9 px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-40 text-xs font-semibold text-amber-900 cursor-pointer"
                >
                  Unassign IMEI/SN ({parsedTargetUids.length})
                </button>
              </div>
            </div>
          )}

          {serviceTab === 'efota' && (
            <div className="space-y-3 pt-1">
              <p className="text-[11px] text-slate-500">
                Query Samsung Knox E-FOTA OS firmware campaigns and Knox Configure dynamic enrollment profiles.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runKnoxAction('efota', 'efota_campaigns')}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  List E-FOTA Campaigns
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Response Inspector & Knox Kotlin SDK */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col min-h-[340px]">
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setRightView('response')}
                className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                  rightView === 'response' ? 'bg-white text-blue-700 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Response Inspector
              </button>
              <button
                type="button"
                onClick={() => setRightView('kotlin')}
                className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  rightView === 'kotlin' ? 'bg-white text-blue-700 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>Samsung Knox Kotlin SDK</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              {responseMeta && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums font-semibold ${
                    responseMeta.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  HTTP {responseMeta.status} · {responseMeta.durationMs}ms
                </span>
              )}
              <button
                type="button"
                onClick={() => void handleCopy(rightView === 'kotlin' ? kotlinSnippet : responseJson || '{}')}
                className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'knox-copy' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedId === 'knox-copy' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <div className="flex-1 p-4 overflow-auto bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed">
            {isRunning ? (
              <div className="flex items-center gap-2 text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Executing Samsung Knox Cloud API...</span>
              </div>
            ) : rightView === 'kotlin' ? (
              <pre className="whitespace-pre-wrap break-words">{kotlinSnippet}</pre>
            ) : responseJson ? (
              <pre className="whitespace-pre-wrap break-words">{responseJson}</pre>
            ) : (
              <div className="text-slate-400">
                Sign a Knox JWT or enter an active Knox Access Token to execute live AssetLink (KAI), Knox Guard, KME, or E-FOTA operations.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
