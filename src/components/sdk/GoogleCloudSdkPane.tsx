/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Database,
  FileCode2,
  KeyRound,
  Play,
  RefreshCw,
  ScrollText,
  ShieldCheck,
} from 'lucide-react';
import { callSdkGateway } from './sdkCatalog';

interface GoogleCloudSdkPaneProps {
  googleBearerToken: string | null;
  gcpEnvConfigured: boolean;
  onRequestGoogleScopes: () => Promise<string | null>;
  onAuditCompleted?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

type GcpModuleKey = 'storage' | 'kms' | 'logging' | 'iam';

export const GoogleCloudSdkPane: React.FC<GoogleCloudSdkPaneProps> = ({
  googleBearerToken,
  gcpEnvConfigured,
  onRequestGoogleScopes,
  onAuditCompleted,
  onLogTelemetry,
}) => {
  const [activeModule, setActiveModule] = useState<GcpModuleKey>('storage');
  const [projectId, setProjectId] = useState<string>('');
  const [bucketName, setBucketName] = useState<string>('');
  const [objectPrefix, setObjectPrefix] = useState<string>('');
  const [kmsLocation, setKmsLocation] = useState<string>('global');
  const [keyRingId, setKeyRingId] = useState<string>('powerstage-keys');
  const [cryptoKeyId, setCryptoKeyId] = useState<string>('attestation-ec');
  const [kmsPayloadText, setKmsPayloadText] = useState<string>('POWERSTAGE-ATTESTATION-2026');
  const [logFilter, setLogFilter] = useState<string>('severity>=INFO');
  const [logName, setLogName] = useState<string>('powerstage-fleet-audit');
  const [logNote, setLogNote] = useState<string>('Verified fleet staging check');

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [responseMeta, setResponseMeta] = useState<{ status: number; ok: boolean; durationMs: number } | null>(null);
  const [responseJson, setResponseJson] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rightView, setRightView] = useState<'response' | 'sdk_code'>('response');

  const hasCredential = Boolean(googleBearerToken || gcpEnvConfigured);

  const runAction = async (
    route: string,
    payload: Record<string, unknown>,
    label: string
  ) => {
    setIsRunning(true);
    setRightView('response');
    try {
      const res = await callSdkGateway(route, {
        method: 'POST',
        body: { projectId: projectId.trim(), ...payload },
        googleBearerToken,
      });
      setResponseMeta({ status: res.status, ok: res.ok, durationMs: res.durationMs });
      setResponseJson(JSON.stringify(res.data, null, 2));
      onAuditCompleted?.();
      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `GCP ${label} -> HTTP ${res.status} (${res.durationMs}ms)`
      );
    } catch (err: any) {
      setResponseMeta({ status: 500, ok: false, durationMs: 0 });
      setResponseJson(JSON.stringify({ ok: false, error: err?.message || 'Request failed' }, null, 2));
    } finally {
      setIsRunning(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {}
  };

  const nodeSdkSnippet = (() => {
    const pid = projectId.trim() || 'your-gcp-project-id';
    if (activeModule === 'storage') {
      return `import { Storage } from '@google-cloud/storage';

const storage = new Storage({ projectId: '${pid}' });
const [buckets] = await storage.getBuckets({ maxResults: 30 });
console.log(buckets.map((b) => b.name));`;
    }
    if (activeModule === 'kms') {
      return `import { KeyManagementServiceClient } from '@google-cloud/kms';
import { createHash } from 'node:crypto';

const kms = new KeyManagementServiceClient();
const name = kms.cryptoKeyVersionPath('${pid}', '${kmsLocation}', '${keyRingId}', '${cryptoKeyId}', '1');
const digest = createHash('sha256').update('${kmsPayloadText}').digest();
const [signRes] = await kms.asymmetricSign({ name, digest: { sha256: digest } });`;
    }
    if (activeModule === 'logging') {
      return `import { Logging } from '@google-cloud/logging';

const logging = new Logging({ projectId: '${pid}' });
const log = logging.log('${logName}');
const entry = log.entry({ resource: { type: 'global' }, severity: 'INFO' }, { note: '${logNote}' });
await log.write(entry);`;
    }
    return `import { google } from 'googleapis';

const crm = google.cloudresourcemanager({ version: 'v3', auth });
const { data } = await crm.projects.testIamPermissions({
  resource: 'projects/${pid}',
  requestBody: { permissions: ['storage.buckets.list', 'cloudkms.keyRings.list'] },
});`;
  })();

  const modules: Array<{ id: GcpModuleKey; label: string; pkg: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'storage', label: 'Cloud Storage', pkg: '@google-cloud/storage', icon: Database },
    { id: 'kms', label: 'Cloud KMS', pkg: '@google-cloud/kms', icon: KeyRound },
    { id: 'logging', label: 'Cloud Logging', pkg: '@google-cloud/logging', icon: ScrollText },
    { id: 'iam', label: 'IAM & Policy', pkg: 'googleapis iam/v1', icon: ShieldCheck },
  ];

  return (
    <div className="space-y-4">
      {/* Credential & Project Context Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">Google Cloud Platform Official Node SDKs</h3>
            <span
              className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold ${
                hasCredential ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'
              }`}
            >
              {googleBearerToken ? 'OAUTH BEARER' : gcpEnvConfigured ? 'SERVER CREDENTIALS' : 'AUTH REQUIRED'}
            </span>
          </div>
          <p className="text-xs text-slate-600">
            Executes server-side Google Cloud Storage, Cloud KMS, Cloud Logging, and IAM SDK calls with your scoped Google OAuth session or server service account.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            type="text"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            placeholder="GCP Project ID (e.g. fleet-prod-01)"
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 w-60"
          />
          <button
            type="button"
            onClick={() => void onRequestGoogleScopes()}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
          >
            {googleBearerToken ? 'Refresh Google Scopes' : 'Connect Google Cloud OAuth'}
          </button>
        </div>
      </div>

      {/* Sub-module selector */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {modules.map((m) => {
          const Icon = m.icon;
          const active = activeModule === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setActiveModule(m.id)}
              className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                active
                  ? 'border-blue-600 bg-blue-50/50 text-slate-900'
                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">{m.label}</span>
                <Icon className={`w-4 h-4 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
              </div>
              <div className="mt-1 text-[11px] font-mono text-slate-500 truncate">{m.pkg}</div>
            </button>
          );
        })}
      </div>

      {/* Two-Column Execution Bench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
          {activeModule === 'storage' && (
            <>
              <div>
                <h4 className="text-xs font-semibold text-slate-900">Cloud Storage Operations</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  List buckets, inspect object keys, or archive staging manifests as JSON.
                </p>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Bucket Name</label>
                  <input
                    type="text"
                    value={bucketName}
                    onChange={(e) => setBucketName(e.target.value)}
                    placeholder="powerstage-staging-manifests"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Object Prefix (optional)</label>
                  <input
                    type="text"
                    value={objectPrefix}
                    onChange={(e) => setObjectPrefix(e.target.value)}
                    placeholder="powerstage-manifests/"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runAction('/api/sdk/gcp/storage', { action: 'list_buckets' }, 'List Buckets')}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>List Buckets</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runAction(
                      '/api/sdk/gcp/storage',
                      { action: 'list_objects', bucketName, prefix: objectPrefix },
                      'List Objects'
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  List Objects
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runAction(
                      '/api/sdk/gcp/storage',
                      {
                        action: 'upload_manifest',
                        bucketName,
                        manifestPayload: { status: 'verified', tool: 'PowerStage sdk.oem' },
                      },
                      'Upload Manifest'
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Upload Manifest JSON
                </button>
              </div>
            </>
          )}

          {activeModule === 'kms' && (
            <>
              <div>
                <h4 className="text-xs font-semibold text-slate-900">Cloud KMS Key Rings & Digest Signing</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Browse KMS key rings and sign SHA-256 firmware/audit digests via HSM keys.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Location</label>
                  <input
                    type="text"
                    value={kmsLocation}
                    onChange={(e) => setKmsLocation(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">KeyRing ID</label>
                  <input
                    type="text"
                    value={keyRingId}
                    onChange={(e) => setKeyRingId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">CryptoKey ID</label>
                  <input
                    type="text"
                    value={cryptoKeyId}
                    onChange={(e) => setCryptoKeyId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Payload to Sign (SHA-256)</label>
                  <input
                    type="text"
                    value={kmsPayloadText}
                    onChange={(e) => setKmsPayloadText(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runAction('/api/sdk/gcp/kms', { action: 'list_keyrings', locationId: kmsLocation }, 'List KeyRings')
                  }
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>List KeyRings</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runAction(
                      '/api/sdk/gcp/kms',
                      { action: 'list_keys', locationId: kmsLocation, keyRingId },
                      'List CryptoKeys'
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  List CryptoKeys
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runAction(
                      '/api/sdk/gcp/kms',
                      {
                        action: 'sign_digest',
                        locationId: kmsLocation,
                        keyRingId,
                        cryptoKeyId,
                        payloadText: kmsPayloadText,
                      },
                      'Asymmetric Sign'
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Sign Digest
                </button>
              </div>
            </>
          )}

          {activeModule === 'logging' && (
            <>
              <div>
                <h4 className="text-xs font-semibold text-slate-900">Cloud Logging Fleet Stream</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Query project audit entries or write structured PowerStage events directly into Cloud Logging.
                </p>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Entry Filter</label>
                  <input
                    type="text"
                    value={logFilter}
                    onChange={(e) => setLogFilter(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Target Log Stream</label>
                  <input
                    type="text"
                    value={logName}
                    onChange={(e) => setLogName(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Structured Audit Note</label>
                  <input
                    type="text"
                    value={logNote}
                    onChange={(e) => setLogNote(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runAction('/api/sdk/gcp/logging', { action: 'list_entries', filter: logFilter }, 'Query Logs')
                  }
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Query Entries</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runAction(
                      '/api/sdk/gcp/logging',
                      { action: 'write_entry', logName, severity: 'INFO', payload: { note: logNote } },
                      'Write Log Entry'
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Write Audit Entry
                </button>
              </div>
            </>
          )}

          {activeModule === 'iam' && (
            <>
              <div>
                <h4 className="text-xs font-semibold text-slate-900">Cloud IAM & Permissions Inspector</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Enumerate project service accounts, verify caller permissions, or inspect project IAM bindings.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runAction('/api/sdk/gcp/iam', { action: 'list_service_accounts' }, 'List Service Accounts')
                  }
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>List Service Accounts</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runAction('/api/sdk/gcp/iam', { action: 'test_permissions' }, 'Test Caller Permissions')
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Test IAM Permissions
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runAction('/api/sdk/gcp/iam', { action: 'get_policy' }, 'Get IAM Policy')}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Inspect Policy
                </button>
              </div>
            </>
          )}
        </div>

        {/* Right Column: Live Response Inspector & Node SDK Codegen */}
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
                onClick={() => setRightView('sdk_code')}
                className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  rightView === 'sdk_code' ? 'bg-white text-blue-700 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>Node SDK Code</span>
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
                onClick={() =>
                  void handleCopy('gcp-right', rightView === 'response' ? responseJson || '{}' : nodeSdkSnippet)
                }
                className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'gcp-right' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedId === 'gcp-right' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <div className="flex-1 p-4 overflow-auto bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed">
            {isRunning ? (
              <div className="flex items-center gap-2 text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Executing Google Cloud Node SDK operation...</span>
              </div>
            ) : rightView === 'sdk_code' ? (
              <pre className="whitespace-pre-wrap break-words">{nodeSdkSnippet}</pre>
            ) : responseJson ? (
              <pre className="whitespace-pre-wrap break-words">{responseJson}</pre>
            ) : (
              <div className="text-slate-400">
                Enter a GCP Project ID and run any Cloud Storage, KMS, Logging, or IAM action to inspect live JSON results.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
