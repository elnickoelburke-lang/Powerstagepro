/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { BellRing, Building2, Check, Copy, FileCode2, KeyRound, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  buildAppleSwiftMdmSnippet,
  callSdkGateway,
  type HydratedDeviceContext,
} from './sdkCatalog';

interface AppleEnterpriseSdkPaneProps {
  deviceCtx: HydratedDeviceContext;
  appleAbmEnvConfigured: boolean;
  appleApnsEnvConfigured: boolean;
  onAuditCompleted?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

export const AppleEnterpriseSdkPane: React.FC<AppleEnterpriseSdkPaneProps> = ({
  deviceCtx,
  appleAbmEnvConfigured,
  appleApnsEnvConfigured,
  onAuditCompleted,
  onLogTelemetry,
}) => {
  const [moduleTab, setModuleTab] = useState<'abm' | 'apns' | 'ddm'>('abm');

  // ABM / ASM state
  const [abmPlatform, setAbmPlatform] = useState<'business' | 'school'>('business');
  const [abmClientId, setAbmClientId] = useState<string>('');
  const [abmKeyId, setAbmKeyId] = useState<string>('');
  const [abmPrivateKeyP8, setAbmPrivateKeyP8] = useState<string>('');
  const [abmAccessToken, setAbmAccessToken] = useState<string>('');
  const [abmSerial, setAbmSerial] = useState<string>(deviceCtx.serial || '');
  const [abmMdmServerId, setAbmMdmServerId] = useState<string>('');

  // APNs HTTP/2 state
  const [apnsEnv, setApnsEnv] = useState<'production' | 'sandbox'>('production');
  const [apnsTeamId, setApnsTeamId] = useState<string>('');
  const [apnsKeyId, setApnsKeyId] = useState<string>('');
  const [apnsTopic, setApnsTopic] = useState<string>('com.apple.mgmt.External.powerstage');
  const [apnsP8, setApnsP8] = useState<string>('');
  const [apnsDeviceToken, setApnsDeviceToken] = useState<string>('');
  const [apnsPushMagic, setApnsPushMagic] = useState<string>('');

  // DDM compiler state
  const [ddmType, setDdmType] = useState<'passcode' | 'software_update' | 'status_subscription' | 'activation_bundle'>('passcode');
  const [ddmMinLength, setDdmMinLength] = useState<number>(6);
  const [ddmTargetOs, setDdmTargetOs] = useState<string>('18.3');

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [responseMeta, setResponseMeta] = useState<{ status: number; ok: boolean; durationMs: number } | null>(null);
  const [responseJson, setResponseJson] = useState<string>('');
  const [rightView, setRightView] = useState<'response' | 'swift'>('response');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const runAbmToken = async (exchangeLive: boolean) => {
    setIsRunning(true);
    setRightView('response');
    try {
      const res = await callSdkGateway<any>('/api/sdk/apple/abm/token', {
        method: 'POST',
        body: {
          platform: abmPlatform,
          clientId: abmClientId.trim(),
          keyId: abmKeyId.trim(),
          privateKeyP8: abmPrivateKeyP8.trim(),
          exchangeLive,
        },
      });
      if (res.ok && res.data?.data?.access_token) {
        setAbmAccessToken(String(res.data.data.access_token));
      }
      setResponseMeta({ status: res.status, ok: res.ok, durationMs: res.durationMs });
      setResponseJson(JSON.stringify(res.data, null, 2));
      onAuditCompleted?.();
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Apple ${abmPlatform.toUpperCase()} Auth -> HTTP ${res.status}`);
    } catch (err: any) {
      setResponseMeta({ status: 500, ok: false, durationMs: 0 });
      setResponseJson(JSON.stringify({ ok: false, error: err?.message || 'Apple Auth failed' }, null, 2));
    } finally {
      setIsRunning(false);
    }
  };

  const runAbmDispatch = async (
    action: 'list_org_devices' | 'get_org_device' | 'list_mdm_servers' | 'list_mdm_server_devices'
  ) => {
    setIsRunning(true);
    setRightView('response');
    try {
      const res = await callSdkGateway('/api/sdk/apple/abm/dispatch', {
        method: 'POST',
        body: {
          platform: abmPlatform,
          accessToken: abmAccessToken.trim(),
          action,
          serialNumber: abmSerial.trim(),
          mdmServerId: abmMdmServerId.trim(),
        },
      });
      setResponseMeta({ status: res.status, ok: res.ok, durationMs: res.durationMs });
      setResponseJson(JSON.stringify(res.data, null, 2));
      onAuditCompleted?.();
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Apple ${abmPlatform.toUpperCase()} ${action} -> HTTP ${res.status}`);
    } catch (err: any) {
      setResponseMeta({ status: 500, ok: false, durationMs: 0 });
      setResponseJson(JSON.stringify({ ok: false, error: err?.message || 'ABM dispatch failed' }, null, 2));
    } finally {
      setIsRunning(false);
    }
  };

  const runApnsPush = async (dryRunSignOnly: boolean) => {
    setIsRunning(true);
    setRightView('response');
    try {
      const res = await callSdkGateway('/api/sdk/apple/apns/push', {
        method: 'POST',
        body: {
          environment: apnsEnv,
          teamId: apnsTeamId.trim(),
          keyId: apnsKeyId.trim(),
          topic: apnsTopic.trim(),
          privateKeyP8: apnsP8.trim(),
          deviceToken: apnsDeviceToken.trim(),
          pushType: 'mdm',
          pushMagic: apnsPushMagic.trim() || undefined,
          dryRunSignOnly,
        },
      });
      setResponseMeta({ status: res.status, ok: res.ok, durationMs: res.durationMs });
      setResponseJson(JSON.stringify(res.data, null, 2));
      onAuditCompleted?.();
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Apple APNs HTTP/2 -> HTTP ${res.status}`);
    } catch (err: any) {
      setResponseMeta({ status: 500, ok: false, durationMs: 0 });
      setResponseJson(JSON.stringify({ ok: false, error: err?.message || 'APNs push failed' }, null, 2));
    } finally {
      setIsRunning(false);
    }
  };

  const compileDdm = async () => {
    setIsRunning(true);
    setRightView('response');
    try {
      const res = await callSdkGateway('/api/sdk/apple/ddm/compile', {
        method: 'POST',
        body: {
          declarationType: ddmType,
          minimumPasscodeLength: ddmMinLength,
          targetOsVersion: ddmTargetOs,
          udid: deviceCtx.udid || undefined,
        },
      });
      setResponseMeta({ status: res.status, ok: res.ok, durationMs: res.durationMs });
      setResponseJson(JSON.stringify(res.data, null, 2));
      onLogTelemetry?.('success', `Compiled Apple DDM declaration (${ddmType})`);
    } catch (err: any) {
      setResponseMeta({ status: 500, ok: false, durationMs: 0 });
      setResponseJson(JSON.stringify({ ok: false, error: err?.message || 'DDM compile failed' }, null, 2));
    } finally {
      setIsRunning(false);
    }
  };

  const swiftSnippet = buildAppleSwiftMdmSnippet(deviceCtx);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId('apple-copy');
      setTimeout(() => setCopiedId(null), 1500);
    } catch {}
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">Apple ABM · ASM · APNs HTTP/2 · Declarative MDM (DDM)</h3>
            <span
              className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold ${
                abmAccessToken || appleAbmEnvConfigured || appleApnsEnvConfigured
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-slate-100 text-slate-700 border border-slate-200'
              }`}
            >
              ES256 + HTTP/2
            </span>
          </div>
          <p className="text-xs text-slate-600">
            Server-signed ES256 client assertions for Apple Business &amp; School Manager REST APIs, real Node HTTP/2 APNs MDM wake pushes, and Declarative Device Management declaration compilation.
          </p>
        </div>

        <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200 shrink-0">
          {[
            { id: 'abm', label: 'ABM & ASM API', icon: ShieldCheck },
            { id: 'apns', label: 'APNs HTTP/2', icon: BellRing },
            { id: 'ddm', label: 'DDM Compiler', icon: FileCode2 },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setModuleTab(t.id as any)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                moduleTab === t.id ? 'bg-white text-blue-600' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          {moduleTab === 'abm' && (
            <>
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-900">ABM / ASM ES256 OAuth2 &amp; Fleet API</h4>
                <select
                  value={abmPlatform}
                  onChange={(e) => setAbmPlatform(e.target.value as any)}
                  className="h-8 px-2 rounded border border-slate-300 text-xs font-medium bg-white"
                >
                  <option value="business">Apple Business Manager</option>
                  <option value="school">Apple School Manager</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={abmClientId}
                  onChange={(e) => setAbmClientId(e.target.value)}
                  placeholder="Client ID (BUSINESSAPI...)"
                  className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="text"
                  value={abmKeyId}
                  onChange={(e) => setAbmKeyId(e.target.value)}
                  placeholder="Key ID (kid)"
                  className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="password"
                  value={abmPrivateKeyP8}
                  onChange={(e) => setAbmPrivateKeyP8(e.target.value)}
                  placeholder="ES256 .p8 Private Key PEM (session-only)"
                  className="col-span-2 h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="password"
                  value={abmAccessToken}
                  onChange={(e) => setAbmAccessToken(e.target.value)}
                  placeholder="Bearer Access Token (auto-filled on exchange)"
                  className="col-span-2 h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="text"
                  value={abmSerial}
                  onChange={(e) => setAbmSerial(e.target.value)}
                  placeholder="Org Device Serial (optional)"
                  className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="text"
                  value={abmMdmServerId}
                  onChange={(e) => setAbmMdmServerId(e.target.value)}
                  placeholder="MDM Server ID (optional)"
                  className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runAbmToken(false)}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Sign Assertion</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runAbmToken(true)}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Exchange Token</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runAbmDispatch('list_org_devices')}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  List Org Devices
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runAbmDispatch('list_mdm_servers')}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  MDM Servers
                </button>
              </div>
            </>
          )}

          {moduleTab === 'apns' && (
            <>
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-900">APNs HTTP/2 MDM Wake Push</h4>
                <select
                  value={apnsEnv}
                  onChange={(e) => setApnsEnv(e.target.value as any)}
                  className="h-8 px-2 rounded border border-slate-300 text-xs font-medium bg-white"
                >
                  <option value="production">Production (api.push.apple.com)</option>
                  <option value="sandbox">Sandbox (api.sandbox.push.apple.com)</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={apnsTeamId}
                  onChange={(e) => setApnsTeamId(e.target.value)}
                  placeholder="Apple Team ID (10 chars)"
                  className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="text"
                  value={apnsKeyId}
                  onChange={(e) => setApnsKeyId(e.target.value)}
                  placeholder="APNs Key ID (10 chars)"
                  className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="text"
                  value={apnsTopic}
                  onChange={(e) => setApnsTopic(e.target.value)}
                  placeholder="Topic (com.apple.mgmt.External...)"
                  className="col-span-2 h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="password"
                  value={apnsP8}
                  onChange={(e) => setApnsP8(e.target.value)}
                  placeholder="APNs ES256 .p8 Private Key PEM"
                  className="col-span-2 h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="text"
                  value={apnsDeviceToken}
                  onChange={(e) => setApnsDeviceToken(e.target.value)}
                  placeholder="Hex APNs Device Token (64+ hex chars)"
                  className="col-span-2 h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <input
                  type="text"
                  value={apnsPushMagic}
                  onChange={(e) => setApnsPushMagic(e.target.value)}
                  placeholder="MDM PushMagic UUID (auto-generated if blank)"
                  className="col-span-2 h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runApnsPush(true)}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  Dry-Run Sign JWT
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runApnsPush(false)}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Send HTTP/2 Wake Push</span>
                </button>
              </div>
            </>
          )}

          {moduleTab === 'ddm' && (
            <>
              <div>
                <h4 className="text-xs font-semibold text-slate-900">Declarative Device Management (DDM)</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Compile Apple DDM JSON declarations with deterministic ServerToken digests and DeclarativeManagement MDM plists.
                </p>
              </div>
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Declaration Schema</label>
                  <select
                    value={ddmType}
                    onChange={(e) => setDdmType(e.target.value as any)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-900"
                  >
                    <option value="passcode">com.apple.configuration.passcode.settings</option>
                    <option value="software_update">com.apple.configuration.softwareupdate.enforcement.specific</option>
                    <option value="status_subscription">com.apple.configuration.management.status-subscriptions</option>
                    <option value="activation_bundle">com.apple.activation.simple</option>
                  </select>
                </div>
                {ddmType === 'passcode' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Minimum Passcode Length</label>
                    <input
                      type="number"
                      min={4}
                      max={16}
                      value={ddmMinLength}
                      onChange={(e) => setDdmMinLength(Number(e.target.value) || 6)}
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                    />
                  </div>
                )}
                {ddmType === 'software_update' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Target iOS/macOS Version</label>
                    <input
                      type="text"
                      value={ddmTargetOs}
                      onChange={(e) => setDdmTargetOs(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                    />
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => void compileDdm()}
                className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Compile DDM Declaration &amp; Plist</span>
              </button>
            </>
          )}
        </div>

        {/* Right Column: Response & Swift SDK Codegen */}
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
                onClick={() => setRightView('swift')}
                className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  rightView === 'swift' ? 'bg-white text-blue-700 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>Swift MDM / DeviceCheck SDK</span>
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
                onClick={() => void handleCopy(rightView === 'swift' ? swiftSnippet : responseJson || '{}')}
                className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'apple-copy' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedId === 'apple-copy' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <div className="flex-1 p-4 overflow-auto bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed">
            {isRunning ? (
              <div className="flex items-center gap-2 text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Communicating with Apple Enterprise Gateway...</span>
              </div>
            ) : rightView === 'swift' ? (
              <pre className="whitespace-pre-wrap break-words">{swiftSnippet}</pre>
            ) : responseJson ? (
              <pre className="whitespace-pre-wrap break-words">{responseJson}</pre>
            ) : (
              <div className="text-slate-400">
                Configure ABM/ASM credentials, send an HTTP/2 APNs MDM wake push, or compile an Apple DDM declaration to inspect live output.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
