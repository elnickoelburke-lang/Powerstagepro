/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  X,
  Activity,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ExternalLink,
  RefreshCw,
  Trash2,
  Copy,
  Check,
  Usb,
  Laptop,
  Cable,
  ShieldAlert,
  Wrench,
  Terminal,
} from 'lucide-react';
import {
  ConnectionHistoryEntry,
  ConnectionPlane,
  LiveConnectionDiagnostics,
  clearConnectionHistory,
  getActiveConnectionProblemCount,
  getConnectionHistory,
  registerConnectionDiagnosticsAuthProvider,
  resolveConnectionProblems,
  runLiveConnectionDiagnostics,
  subscribeConnectionHistory,
  unregisterServiceWorkersAndClearCaches,
} from '../utils/connectionHistory';
import { loadHostBridgeConfig } from '../utils/dualPlaneCommandBus';
import { getClientAuthHeaders } from '../utils/authHeaders';

interface LabQaMatrixItem {
  deviceKey: string;
  oem: string;
  model: string;
  transport: string;
  signedOffBy: string;
  signedOffAtIso: string;
  passedChecks: string[];
  notes: string;
}

export interface ConnectionHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenCommandBus?: () => void;
}

const PLANE_LABELS: Record<ConnectionPlane, string> = {
  adb: 'USB ADB',
  fastboot: 'Fastboot',
  ios_usbmux: 'iOS usbmuxd',
  mtp: 'MTP / PTP',
  aoa: 'Android AOA',
  serial: 'Serial COM',
  hid: 'WebHID',
  host_bridge: 'Host Bridge',
  firebase: 'Firebase',
  runtime: 'App Runtime',
};

export const ConnectionHistoryModal: React.FC<ConnectionHistoryModalProps> = ({
  isOpen,
  onClose,
  onOpenCommandBus,
}) => {
  const [entries, setEntries] = useState<ConnectionHistoryEntry[]>(() => getConnectionHistory());
  const [filter, setFilter] = useState<'all' | 'problems' | 'success'>('all');
  const [diagnostics, setDiagnostics] = useState<LiveConnectionDiagnostics | null>(null);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [isClearingCache, setIsClearingCache] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);
  const [qaEntries, setQaEntries] = useState<LabQaMatrixItem[]>([]);
  const [qaOem, setQaOem] = useState<string>('Samsung');
  const [qaModel, setQaModel] = useState<string>('Galaxy S25 Ultra');
  const [qaTransport, setQaTransport] = useState<string>('WebUSB ADB');
  const [qaNotes, setQaNotes] = useState<string>('WinUSB driver + RSA trust + Stage 01 passed');
  const [qaFeedback, setQaFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [isSavingQa, setIsSavingQa] = useState<boolean>(false);

  const refreshAll = useCallback(async () => {
    setEntries(getConnectionHistory());
    setIsScanning(true);
    try {
      const [diag, qaRes] = await Promise.all([
        runLiveConnectionDiagnostics(),
        fetch('/api/qa/matrix', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      setDiagnostics(diag);
      if (qaRes && Array.isArray(qaRes.entries)) {
        setQaEntries(qaRes.entries);
      }
    } finally {
      setIsScanning(false);
    }
  }, []);

  useEffect(() => {
    registerConnectionDiagnosticsAuthProvider(getClientAuthHeaders);
    if (!isOpen) return;
    void refreshAll();
    const unsub = subscribeConnectionHistory(() => {
      setEntries(getConnectionHistory());
    });
    return unsub;
  }, [isOpen, refreshAll]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const problemCount = getActiveConnectionProblemCount();
  const filtered = entries.filter((e) => {
    if (filter === 'problems') return !e.resolved && (e.outcome === 'error' || e.outcome === 'blocked');
    if (filter === 'success') return e.outcome === 'success';
    return true;
  });

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleResetCaches = async () => {
    setIsClearingCache(true);
    try {
      const res = await unregisterServiceWorkersAndClearCaches();
      setCacheMessage(
        `Cleared ${res.unregisteredCount} Service Worker(s) and ${res.clearedCachesCount} cache bucket(s). Reloading to load fresh modules...`
      );
      await refreshAll();
      setTimeout(() => {
        window.location.reload();
      }, 900);
    } finally {
      setIsClearingCache(false);
    }
  };

  const handleClearServerLogs = async () => {
    try {
      const headers = await getClientAuthHeaders();
      await fetch('/api/logs', { method: 'DELETE', headers });
      await refreshAll();
    } catch {
      // ignore clear error
    }
  };

  const handleSaveQaSignoff = async () => {
    setQaFeedback(null);
    setIsSavingQa(true);
    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/qa/matrix', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          oem: qaOem,
          model: qaModel,
          transport: qaTransport,
          passedChecks: ['WebUSB Handshake', 'Driver Bound', 'Host Bridge Fallback'],
          notes: qaNotes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setQaFeedback({
          ok: false,
          msg: data.error || 'Verified admin sign-in is required to record Lab QA sign-offs.',
        });
        return;
      }
      setQaFeedback({ ok: true, msg: `Recorded Lab QA sign-off for ${qaOem} ${qaModel}.` });
      await refreshAll();
    } catch (err: any) {
      setQaFeedback({ ok: false, msg: err?.message || 'Unable to save Lab QA sign-off.' });
    } finally {
      setIsSavingQa(false);
    }
  };

  const hostCfg = loadHostBridgeConfig();
  const syncedBridgeStartCmd = `POWERSTAGE_BRIDGE_TOKEN="${hostCfg.token}" node powerstage-host-bridge.mjs`;

  const copyFullReport = () => {
    const report = {
      diagnostics,
      recentEvents: entries.slice(0, 40),
    };
    handleCopy(JSON.stringify(report, null, 2), 'full-report');
  };

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-5 bg-slate-900/45 backdrop-blur-xs">
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 shrink-0">
              <Activity className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
                  Connection History &amp; Live Error Diagnostics
                </h2>
                {problemCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                    {problemCount} Failure{problemCount === 1 ? '' : 's'} Logged
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 truncate">
                Persistent log of WebUSB ADB, Fastboot, iOS usbmuxd, WebSerial, WebHID, Host Bridge, and Runtime errors with 1-click fixes
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close connection history"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-slate-50">
          {/* Iframe Blocker Warning */}
          {diagnostics?.inIframe && (
            <div className="p-4 rounded-2xl border border-amber-300 bg-amber-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-950 space-y-1">
                  <p className="font-bold text-sm">Running Inside Embedded Preview Frame (Iframe)</p>
                  <p className="leading-relaxed">
                    Chrome frequently blocks direct WebUSB (ADB / Fastboot / iPad usbmux), WebHID, WebSerial, and Localhost Host Bridge calls inside embedded iframes with{' '}
                    <code className="font-mono bg-white px-1 py-0.5 rounded border border-amber-200">SecurityError</code> or network timeouts. Open directly in a standalone Chrome tab for unrestricted hardware access.
                  </p>
                </div>
              </div>
              <a
                href={typeof window !== 'undefined' ? window.location.href : '/'}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap shadow-xs"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Open Full Chrome Tab</span>
              </a>
            </div>
          )}

          {/* Live Environment & Hardware Readiness Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                <span className="flex items-center gap-1.5"><Usb className="w-3.5 h-3.5 text-blue-600" />WebUSB API</span>
                <span className={diagnostics?.webUsbSupported ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                  {diagnostics ? (diagnostics.webUsbSupported ? 'Ready' : 'Blocked') : '...'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Paired USB devices: <strong className="text-slate-800">{diagnostics?.pairedUsbCount ?? 0}</strong>
              </p>
              {diagnostics?.pairedUsbNames && diagnostics.pairedUsbNames.length > 0 && (
                <p className="text-[10px] font-mono text-slate-600 truncate" title={diagnostics.pairedUsbNames.join(', ')}>
                  {diagnostics.pairedUsbNames[0]}
                </p>
              )}
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                <span className="flex items-center gap-1.5"><Cable className="w-3.5 h-3.5 text-blue-600" />Serial &amp; HID</span>
                <span className={diagnostics?.webSerialSupported || diagnostics?.webHidSupported ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                  {diagnostics ? `${diagnostics.webSerialSupported ? 'COM✓' : 'COM✗'} · ${diagnostics.webHidSupported ? 'HID✓' : 'HID✗'}` : '...'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Paired: <strong className="text-slate-800">{diagnostics?.pairedSerialCount ?? 0}</strong> Serial,{' '}
                <strong className="text-slate-800">{diagnostics?.pairedHidCount ?? 0}</strong> HID
              </p>
              <p className="text-[10px] text-slate-500">
                RSA Key: {diagnostics?.adbRsaKeyPresent ? 'Cached in Browser' : 'Generated on 1st ADB'}
              </p>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                <span className="flex items-center gap-1.5"><Laptop className="w-3.5 h-3.5 text-blue-600" />Host Bridge</span>
                <span className={diagnostics?.hostBridgeOnline ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                  {diagnostics ? (diagnostics.hostBridgeOnline ? `Online (${diagnostics.hostBridgeLatencyMs}ms)` : 'Offline') : '...'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-mono truncate">{diagnostics?.hostBridgeUrl || 'http://127.0.0.1:8765'}</p>
              {diagnostics?.hostBridgeError && (
                <p className="text-[10px] text-rose-700 truncate" title={diagnostics.hostBridgeError}>
                  {diagnostics.hostBridgeError}
                </p>
              )}
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                <span className="flex items-center gap-1.5"><Wrench className="w-3.5 h-3.5 text-blue-600" />Service Worker</span>
                <span className="text-slate-800 font-bold">
                  {diagnostics ? `${diagnostics.swRegistrationsCount} Active` : '...'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Context: {diagnostics?.isSecureContext ? 'HTTPS Secure' : 'Non-HTTPS'} · {diagnostics?.inIframe ? 'Iframe' : 'Top Tab'}
              </p>
              <button
                type="button"
                onClick={handleResetCaches}
                disabled={isClearingCache}
                className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 underline cursor-pointer"
              >
                {isClearingCache ? 'Clearing...' : 'Unregister SW & Clear Caches'}
              </button>
            </div>
          </div>

          {cacheMessage && (
            <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-medium">
              {cacheMessage}
            </div>
          )}

          {/* Quick Remediation Bar */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-blue-600" />
                <span>Instant USB &amp; Host Bridge Unblockers</span>
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void refreshAll()}
                  disabled={isScanning}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                  <span>Re-Test Environment</span>
                </button>
                {onOpenCommandBus && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCommandBus();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Open Host Bridge &amp; Command Bus
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-col justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900">1. Android ADB Locked / Busy</p>
                  <p className="text-[11px] text-slate-600 mt-0.5">Frees USB port held by PC `adb` or Android Studio.</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('adb kill-server', 'fix-adb')}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-mono text-[11px] text-blue-700 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate">adb kill-server</span>
                  {copiedId === 'fix-adb' ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
                </button>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-col justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900">2. iPad / iPhone usbmuxd Busy</p>
                  <p className="text-[11px] text-slate-600 mt-0.5">Pauses macOS usbmuxd (or use Host Bridge Track 1).</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('sudo killall -STOP -c usbmuxd', 'fix-ios')}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-mono text-[11px] text-blue-700 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate">sudo killall -STOP -c usbmuxd</span>
                  {copiedId === 'fix-ios' ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
                </button>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-col justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900">3. Sync Host Bridge Token</p>
                  <p className="text-[11px] text-slate-600 mt-0.5">Fixes HTTP 401 when switching tabs/origins.</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(syncedBridgeStartCmd, 'fix-token')}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-mono text-[11px] text-blue-700 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate">Copy Synced Bridge Start Cmd</span>
                  {copiedId === 'fix-token' ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
                </button>
              </div>
            </div>
          </div>

          {/* OS USB Driver Readiness & Hardware Lab QA Sign-Off Matrix */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Usb className="w-3.5 h-3.5 text-emerald-600" />
                <span>OS USB Driver Readiness &amp; Hardware Lab QA Matrix ({qaEntries.length} Signed Off)</span>
              </h3>
              <span className="text-[11px] text-slate-500">
                Windows WinUSB + Linux udev 51-android.rules + Persistent Bench Sign-Off
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
                <p className="font-bold text-slate-900">Windows (WinUSB / Zadig Claim Unblocker)</p>
                <p className="text-[11px] text-slate-600">
                  If Chrome fails with AccessDenied or NetworkError on Win10/11, bind Interface 0/1 to <strong>WinUSB (v6.1+)</strong> in Zadig, or verify driver status via PowerShell:
                </p>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(
                      'pnputil /enum-devices /class USB | findstr /i "ADB Android Apple WinUSB"',
                      'winusb-check'
                    )
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-mono text-[10px] text-blue-700 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate">pnputil /enum-devices /class USB | findstr /i &quot;ADB Android WinUSB&quot;</span>
                  {copiedId === 'winusb-check' ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
                </button>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
                <p className="font-bold text-slate-900">Linux / ChromeOS (udev Plugdev Permissions)</p>
                <p className="text-[11px] text-slate-600">
                  Ensure Google (18d1), Samsung (04e8), Xiaomi (2717), Motorola (22b8), and Apple (05ac) USB interfaces allow non-root WebUSB access:
                </p>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(
                      'sudo tee /etc/udev/rules.d/51-powerstage.rules <<< \'SUBSYSTEM=="usb", MODE="0666", GROUP="plugdev"\' && sudo udevadm control --reload-rules',
                      'udev-rule'
                    )
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-mono text-[10px] text-blue-700 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate">sudo udevadm control --reload-rules (51-powerstage.rules)</span>
                  {copiedId === 'udev-rule' ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
                </button>
              </div>
            </div>

            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                <input
                  type="text"
                  value={qaOem}
                  onChange={(e) => setQaOem(e.target.value)}
                  placeholder="OEM (e.g. Samsung)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs"
                />
                <input
                  type="text"
                  value={qaModel}
                  onChange={(e) => setQaModel(e.target.value)}
                  placeholder="Device Model"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs"
                />
                <select
                  value={qaTransport}
                  onChange={(e) => setQaTransport(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs"
                >
                  <option value="WebUSB ADB">WebUSB ADB</option>
                  <option value="WebUSB Fastboot">WebUSB Fastboot</option>
                  <option value="Host Bridge Native">Host Bridge Native</option>
                  <option value="iOS usbmuxd">iOS usbmuxd</option>
                </select>
                <button
                  type="button"
                  disabled={isSavingQa}
                  onClick={() => void handleSaveQaSignoff()}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {isSavingQa ? 'Recording...' : 'Record QA Sign-Off'}
                </button>
              </div>
              <input
                type="text"
                value={qaNotes}
                onChange={(e) => setQaNotes(e.target.value)}
                placeholder="Bench validation notes (e.g. Android 16 ADB RSA accepted, Stage 01-05 OK)"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs"
              />
              {qaFeedback && (
                <p className={`text-[11px] font-semibold ${qaFeedback.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {qaFeedback.msg}
                </p>
              )}
              {qaEntries.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {qaEntries.slice(0, 6).map((item) => (
                    <span
                      key={item.deviceKey}
                      className="px-2 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 text-[10px] font-mono"
                      title={item.notes || item.signedOffBy}
                    >
                      {item.oem} {item.model} ({item.transport})
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Backend Server & API Error Logs */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  Backend Server &amp; API Error Logs ({diagnostics?.serverLogsCount ?? 0})
                </h3>
                {diagnostics && diagnostics.serverLogsCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                    Active Backend Faults
                  </span>
                )}
              </div>
              {(diagnostics?.serverLogsCount ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearServerLogs()}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Server Logs</span>
                </button>
              )}
            </div>

            {diagnostics?.serverLogsAuthStatus === 'unauthenticated' ||
            diagnostics?.serverLogsAuthStatus === 'forbidden' ? (
              <div className="p-4 text-xs text-amber-800 bg-amber-50 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  {diagnostics.serverLogsAuthStatus === 'unauthenticated'
                    ? 'Backend server error logs are admin-protected. Sign in with a verified administrator account to inspect or clear server diagnostics.'
                    : 'Signed-in account does not have administrator permissions to inspect backend error logs.'}
                </span>
              </div>
            ) : !diagnostics || diagnostics.serverLogs.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>No Express API or backend route errors logged since server startup.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-[220px] overflow-y-auto">
                {diagnostics.serverLogs.map((srv) => (
                  <div key={srv.id} className="p-3.5 space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-mono">
                        <span className="px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[10px]">
                          HTTP {srv.status} · {srv.code}
                        </span>
                        <span className="font-bold text-slate-900">
                          {srv.method} {srv.route}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">
                        {new Date(srv.timestampIso).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-rose-900 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 break-words">
                      {srv.message}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Connection History Stream */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  Recorded Connection History ({filtered.length})
                </h3>
                <div className="inline-flex p-0.5 rounded-lg bg-slate-200/70 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer font-semibold ${
                      filter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    All ({entries.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilter('problems')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer font-semibold ${
                      filter === 'problems' ? 'bg-white text-rose-700 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Errors ({problemCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilter('success')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer font-semibold ${
                      filter === 'success' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Success
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {problemCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      resolveConnectionProblems();
                      setEntries(getConnectionHistory());
                    }}
                    className="px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Mark All Resolved</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={copyFullReport}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'full-report' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copy Diagnostic JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearConnectionHistory();
                    setEntries([]);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No matching connection events recorded yet. Every WebUSB, iOS usbmuxd, Fastboot, Serial, HID, Host Bridge, and runtime failure will appear here with its exact cause and fix.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-[380px] overflow-y-auto">
                {filtered.map((item) => {
                  const isError = (item.outcome === 'error' || item.outcome === 'blocked') && !item.resolved;
                  const isCancelled = item.outcome === 'cancelled';
                  return (
                    <div key={item.id} className="p-4 space-y-2 hover:bg-slate-50/70">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          {item.outcome === 'success' || item.resolved ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : isError ? (
                            <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          )}
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono text-[10px] font-bold text-slate-700">
                            {PLANE_LABELS[item.plane]}
                          </span>
                          {item.osiLayer && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 font-mono text-[10px] font-bold text-blue-700">
                              L{item.osiLayer}
                            </span>
                          )}
                          {(item.count || 1) > 1 && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 font-mono tabular-nums text-[10px] font-bold">
                              ×{item.count}
                            </span>
                          )}
                          {item.resolved && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono text-[10px] font-semibold">
                              RESOLVED
                            </span>
                          )}
                          <span className="text-xs font-bold text-slate-900 break-words">{item.action}</span>
                          <span className="text-[11px] font-mono text-slate-500 truncate max-w-[200px]">[{item.target}]</span>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                          {new Date(item.timestampIso).toLocaleTimeString()}
                        </span>
                      </div>

                      <div
                        className={`p-2.5 rounded-xl border text-xs font-mono break-words ${
                          isError
                            ? 'bg-rose-50 border-rose-200 text-rose-900'
                            : isCancelled
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        }`}
                      >
                        {item.errorName ? `${item.errorName}: ` : ''}
                        {item.message}
                      </div>

                      {(item.probableCause || item.recommendedFix || item.fixCommand) && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] text-slate-700 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                          {item.probableCause && (
                            <div>
                              <span className="font-bold text-slate-900">Root Cause: </span>
                              <span>{item.probableCause}</span>
                            </div>
                          )}
                          {item.recommendedFix && (
                            <div className="flex flex-col gap-1.5">
                              <div>
                                <span className="font-bold text-blue-700">Fix: </span>
                                <span>{item.recommendedFix}</span>
                              </div>
                              {item.fixCommand && (
                                <button
                                  type="button"
                                  onClick={() => handleCopy(item.fixCommand!, `cmd-${item.id}`)}
                                  className="self-start px-2 py-1 rounded-md border border-blue-200 bg-white hover:bg-blue-50 text-blue-700 font-mono text-[10px] flex items-center gap-1.5 cursor-pointer"
                                >
                                  <span>$ {item.fixCommand}</span>
                                  {copiedId === `cmd-${item.id}` ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              )}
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
        </div>
      </div>
    </div>
  );
};
