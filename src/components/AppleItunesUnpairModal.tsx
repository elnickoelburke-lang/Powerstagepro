/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { getClientAuthHeaders } from '../utils/authHeaders';
import {
  X,
  Unlink,
  Trash2,
  WifiOff,
  Terminal,
  RefreshCw,
  Zap,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  Download,
  HardDrive,
  ShieldCheck,
  Laptop,
} from 'lucide-react';
import {
  AppleUsbmuxdBareMetalTransport,
  AppleDeviceRecord,
  LockdownHostTarget,
  buildLockdownPairingDeletionPlan,
  sharedAppleUsbmuxd,
} from '../utils/appleUsbmuxdProtocol';
import {
  loadHostBridgeConfig,
  pingHostBridge,
  executeHostBridgeCommand,
} from '../utils/dualPlaneCommandBus';
import { UsbPacketLogEntry } from '../utils/webUsbBareMetalTransports';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { saveWorkspaceRecord } from '../services/firestoreSyncService';

export interface AppleItunesUnpairModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark?: boolean;
  deviceRecord?: AppleDeviceRecord;
  transport?: AppleUsbmuxdBareMetalTransport;
  onDeviceUpdated?: (patch: Partial<AppleDeviceRecord>) => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface UnpairAuditEntry {
  id: string;
  action: 'clear_pairing_records' | 'force_unpair_host';
  udid: string;
  hostId: string;
  deletedPathsCount: number;
  sha256: string;
  timestampIso: string;
}

const UNPROBED_APPLE_DEVICE: AppleDeviceRecord = {
  productType: 'Unprobed iOS Hardware',
  deviceName: 'No Device Paired',
  productVersion: 'Unprobed',
  buildVersion: '--',
  udid: '',
  serialNumber: '',
  hostId: '',
  systemBuid: '',
  isTrustedHostAttached: false,
  wifiSyncEnabled: false,
  itunesHostName: 'Unprobed (Connect Hardware)',
  pairingRecordCount: 0,
};

export const AppleItunesUnpairModal: React.FC<AppleItunesUnpairModalProps> = ({
  isOpen,
  onClose,
  deviceRecord,
  transport: sharedTransport,
  onDeviceUpdated,
  onLogTelemetry,
}) => {
  const { user } = useFirebaseAuth();

  const [localDevice, setLocalDevice] = useState<AppleDeviceRecord>(() => ({
    ...UNPROBED_APPLE_DEVICE,
    ...deviceRecord,
  }));
  const [bridgeConnected, setBridgeConnected] = useState<boolean>(false);
  const [isConnectingBridge, setIsConnectingBridge] = useState<boolean>(false);

  // Explicit force-unpair options
  const [hostScope, setHostScope] = useState<'all_hosts' | 'active_host'>('all_hosts');
  const [targetHostOs] = useState<LockdownHostTarget>('linux');
  const [targetLibraryHost, setTargetLibraryHost] = useState<string>(
    deviceRecord?.itunesHostName || ''
  );
  const [disableWifiSync, setDisableWifiSync] = useState<boolean>(true);
  const [purgeItunesPrefs, setPurgeItunesPrefs] = useState<boolean>(true);
  const [restartUsbmuxDaemon, setRestartUsbmuxDaemon] = useState<boolean>(true);
  const [executionTarget, setExecutionTarget] = useState<'both' | 'phone' | 'host'>('both');
  const [hostBridgeOnline, setHostBridgeOnline] = useState<boolean>(false);

  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [auditEntries, setAuditEntries] = useState<UnpairAuditEntry[]>([]);

  const [bridgeLogs, setBridgeLogs] = useState<UsbPacketLogEntry[]>([
    {
      timestamp: new Date().toLocaleTimeString(),
      direction: 'INFO',
      bytesHex: '',
      description: 'iOS Forensics Bridge initialized (usbmuxd / com.apple.mobile.lockdownd · Port 62078).',
    },
  ]);

  const activeTransport = sharedTransport || sharedAppleUsbmuxd;

  // Keep synced with incoming parent deviceRecord when opened or updated
  useEffect(() => {
    if (deviceRecord) {
      setLocalDevice((prev) => ({ ...prev, ...deviceRecord }));
      if (deviceRecord.itunesHostName && deviceRecord.itunesHostName !== 'Unpaired (None)') {
        setTargetLibraryHost(deviceRecord.itunesHostName);
      }
    }
  }, [deviceRecord]);

  // Attach log forwarding safely + probe localhost host bridge availability
  useEffect(() => {
    if (!isOpen) return;
    setStatusMessage(null);
    if (activeTransport.isConnected()) {
      setBridgeConnected(true);
    }
    const cfg = loadHostBridgeConfig();
    void pingHostBridge(cfg, { silent: true }).then((st) => setHostBridgeOnline(st.online));

    const prevHandler = activeTransport.onLog;
    activeTransport.onLog = (entry) => {
      prevHandler?.(entry);
      setBridgeLogs((prev) => [...prev.slice(-120), entry]);
    };
    return () => {
      activeTransport.onLog = prevHandler;
    };
  }, [isOpen, activeTransport]);

  const deletionPlan = useMemo(() => {
    return buildLockdownPairingDeletionPlan(
      localDevice.udid || '<DEVICE_UDID>',
      localDevice.hostId || '<HOST_ID>',
      targetHostOs,
      hostScope === 'all_hosts'
    );
  }, [localDevice.udid, localDevice.hostId, targetHostOs, hostScope]);

  const shellCleanupScript = useMemo(() => {
    const udid = deletionPlan.udid;
    const wildcard = hostScope === 'all_hosts';
    const restartBlock = restartUsbmuxDaemon
      ? 'sudo systemctl restart usbmuxd || true'
      : '# Daemon restart skipped per operator option';

    return `#!/usr/bin/env bash
# PowerStage Pro (Linux) — Force-Unpair Host & Clear Lockdown Pairing Records
set -euo pipefail
UDID="${udid}"
echo "[1/3] Unpairing device from lockdownd host trust..."
idevicepair -u "$UDID" unpair || true
echo "[2/3] Deleting Linux usbmuxd lockdown pairing record plists..."
${wildcard ? 'sudo rm -f /var/lib/lockdown/*.plist' : `sudo rm -f "/var/lib/lockdown/${udid}.plist"`}
echo "[3/3] Refreshing Linux usbmuxd service..."
${restartBlock}
echo "Done: Lockdown pairing records cleared for $UDID."
`;
  }, [deletionPlan.udid, hostScope, restartUsbmuxDaemon]);

  if (!isOpen) return null;

  const appendBridgeLog = (direction: 'TX' | 'RX' | 'INFO' | 'ERROR', description: string, bytesHex = '') => {
    setBridgeLogs((prev) => [
      ...prev.slice(-120),
      {
        timestamp: new Date().toLocaleTimeString(),
        direction,
        bytesHex,
        description,
      },
    ]);
  };

  const handleConnectBridge = async () => {
    setIsConnectingBridge(true);
    setStatusMessage(null);
    appendBridgeLog('INFO', 'Connecting to WebUSB iOS Forensics Bridge (VID 0x05AC / lockdownd)...');

    try {
      const dev = await activeTransport.requestDevice();
      await activeTransport.openAndClaim(dev);
      await activeTransport.sendUsbmuxdListen();
      await activeTransport.connectToLockdown();
      const queried = await activeTransport.queryLockdownAllValues();
      setLocalDevice((prev) => ({ ...prev, ...queried }));
      if (queried.itunesHostName) {
        setTargetLibraryHost(queried.itunesHostName);
      }
      onDeviceUpdated?.(queried);
      setBridgeConnected(true);
      onLogTelemetry?.('success', `iOS Forensics Bridge connected to ${queried.productType} (${queried.udid})`);
    } catch (err: any) {
      const errMsg = err?.message || 'Unable to claim physical iOS USB interface (VID 0x05AC).';
      setBridgeConnected(false);
      appendBridgeLog('ERROR', `WebUSB iOS claim failed: ${errMsg}`);
      setStatusMessage({
        ok: false,
        text: `Hardware required: ${errMsg} Connect a physical iPhone/iPad over WebUSB or switch Execution Plane to Host Device Only with the local Host Bridge running.`,
      });
      onLogTelemetry?.('warn', `iOS bridge claim failed: ${errMsg}`);
    } finally {
      setIsConnectingBridge(false);
    }
  };

  const executeUnpairWorkflow = async (mode: 'clear_pairing_records' | 'force_unpair_host') => {
    setIsExecuting(true);
    setStatusMessage(null);

    const activeUdid = localDevice.udid?.trim() || '';
    const activeHostId = localDevice.hostId?.trim() || '';
    const isFullClear = mode === 'clear_pairing_records';
    const runPhone = executionTarget === 'both' || executionTarget === 'phone';
    const runHost = executionTarget === 'both' || executionTarget === 'host';

    try {
      if (!activeUdid && runPhone) {
        throw new Error('Target iOS UDID required. Click "Connect iOS Bridge" or enter a valid device UDID first.');
      }
      if (runPhone && !activeTransport.isConnected()) {
        throw new Error('WebUSB iOS Bridge not connected. Pair a physical Apple device (VID 0x05AC) or select "Host Device Only".');
      }

      // 1. Dispatch live Lockdown & file deletion commands over WebUSB (Connected Phone)
      if (runPhone) {
        if (isFullClear) {
          await activeTransport.clearLockdownPairingRecords(activeUdid, activeHostId || 'WILDCARD', {
            purgeWildcardHosts: hostScope === 'all_hosts',
            purgeItunesPrefs,
            disableWifiSync,
            targetHostOs,
          });
        } else {
          if (!activeHostId) {
            throw new Error('HostID UUID is required to unpair a specific host over Lockdown.');
          }
          await activeTransport.unpairLockdownHost(activeHostId);
          if (purgeItunesPrefs) {
            await activeTransport.removeLockdownValue('com.apple.mobile.iTunes', 'HostAttached');
            await activeTransport.removeLockdownValue('com.apple.mobile.iTunes', 'LibraryID');
          }
          if (disableWifiSync) {
            await activeTransport.disableItunesWifiSync();
          }
        }
      }

      // 1b. Live Host Device execution via Host Companion Bridge
      if (runHost) {
        const cfg = loadHostBridgeConfig();
        const hostPing = await pingHostBridge(cfg);
        setHostBridgeOnline(hostPing.online);
        if (!hostPing.online) {
          if (executionTarget === 'host') {
            throw new Error(
              'Host Companion Bridge (127.0.0.1:8765) is offline. Start powerstage-host-bridge.mjs or download the Linux .sh cleanup script.'
            );
          }
          appendBridgeLog(
            'ERROR',
            'Host Bridge (127.0.0.1:8765) offline — phone Lockdown protocol completed, host OS plist purge skipped.'
          );
        } else {
          const hostCmds = isFullClear
            ? deletionPlan.deletionCommands
            : [`idevicepair -u "${activeUdid || ''}" unpair`];
          for (const hCmd of hostCmds) {
            const hRes = await executeHostBridgeCommand(cfg, hCmd);
            appendBridgeLog(
              hRes.ok ? 'RX' : 'ERROR',
              `HOST_AGENT (${hostPing.hostname || 'localhost'}) $ ${hCmd} -> exit ${hRes.exitCode}${hRes.stdout ? `: ${hRes.stdout.trim()}` : ''}`
            );
            if (!hRes.ok) {
              throw new Error(hRes.stderr || hRes.error || `Host command failed (exit ${hRes.exitCode}): ${hCmd}`);
            }
          }
        }
      }

      // 2. Call server unpair endpoint for signed audit digest
      const res = await fetch('/api/apple/unpair', {
        method: 'POST',
        headers: await getClientAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          udid: activeUdid,
          serialNumber: localDevice.serialNumber,
          hostId: activeHostId,
          clearWifiSync: disableWifiSync,
          clearItunesPrefs: purgeItunesPrefs,
          hostScope,
          targetHostOs,
          clearedRecordPaths: isFullClear ? deletionPlan.recordPaths : [],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }

      // 3. Synchronize local & parent device state
      const patch: Partial<AppleDeviceRecord> = {
        isTrustedHostAttached: false,
        wifiSyncEnabled: disableWifiSync ? false : localDevice.wifiSyncEnabled,
        itunesHostName: 'Unpaired (None)',
        pairingRecordCount: 0,
      };
      setLocalDevice((prev) => ({ ...prev, ...patch }));
      onDeviceUpdated?.(patch);

      const receiptId = `PAIR-${Date.now().toString(36).toUpperCase()}`;
      setAuditEntries((prev) => [
        {
          id: receiptId,
          action: mode,
          udid: activeUdid,
          hostId: activeHostId,
          deletedPathsCount: isFullClear ? deletionPlan.recordPaths.length : 1,
          sha256: data.receiptSha256,
          timestampIso: data.unpairedAtUtc || new Date().toISOString(),
        },
        ...prev.slice(0, 9),
      ]);

      setStatusMessage({
        ok: true,
        text: isFullClear
          ? `Cleared ${deletionPlan.recordPaths.length} lockdown pairing record target(s) and force-unpaired ${activeUdid} from "${targetLibraryHost}".`
          : `Force-unpaired ${activeUdid} from iTunes/Music host "${targetLibraryHost}" and revoked trust certificates.`,
      });

      onLogTelemetry?.(
        'success',
        isFullClear
          ? `Cleared iOS lockdown pairing records (${deletionPlan.recordPaths.length} targets) & unpaired iTunes host for ${activeUdid}`
          : `Force-unpaired iTunes/Music library host (${targetLibraryHost}) for ${activeUdid}`,
        deletionPlan.deletionCommands[0]
      );

      if (user?.uid && data.receiptSha256) {
        try {
          await saveWorkspaceRecord(user.uid, {
            id: `ios_pair_${Date.now()}_${data.receiptSha256.slice(0, 6)}`,
            recordType: 'qc_audit',
            title: isFullClear
              ? `Clear Lockdown Pairing Records · ${localDevice.serialNumber || activeUdid}`
              : `iTunes Host Force-Unpair · ${localDevice.serialNumber || activeUdid}`,
            referenceId: activeUdid,
            digestSha256: data.receiptSha256,
            summary: `Host=${targetLibraryHost}, Scope=${hostScope}, OS=${targetHostOs}, Paths=${deletionPlan.recordPaths.length}`,
            recordedAtIso: new Date().toISOString(),
          });
        } catch (cloudErr) {
          console.warn('Could not sync pairing audit receipt to Firestore:', cloudErr);
        }
      }
    } catch (err: any) {
      setStatusMessage({
        ok: false,
        text: err?.message || 'Failed to execute lockdown pairing cleanup over iOS forensics bridge.',
      });
    } finally {
      setIsExecuting(false);
    }
  };

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2200);
  };

  const surfaceBase = 'bg-white border-slate-200 text-slate-900';
  const subPanel = 'bg-slate-50 border-slate-200';
  const mutedText = 'text-slate-600';
  const inputStyle = 'bg-white border-slate-300 text-slate-900 placeholder-slate-400';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-xs">
      <div className={`relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${surfaceBase}`}>
        {/* Modal Header */}
        <div className="px-5 py-4 border-b flex items-center justify-between gap-4 border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl border shrink-0 bg-cyan-50 border-cyan-200 text-cyan-700">
              <Unlink className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold tracking-tight truncate text-slate-900">
                Apple iTunes / Music Unpair &amp; Lockdown Pairing Purge
              </h3>
              <p className={`text-xs mt-0.5 truncate ${mutedText}`}>
                Force-unpair associated library hosts and delete host/device lockdown pairing records over the WebUSB iOS bridge
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg transition cursor-pointer shrink-0 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Bridge Status Strip */}
        <div className="px-5 py-3 border-b flex flex-wrap items-center justify-between gap-3 text-xs bg-slate-50 border-slate-200">
          <div className="flex flex-wrap items-center gap-2.5 font-mono">
            <span className="font-semibold text-xs font-sans text-slate-900">
              {localDevice.productType}
            </span>
            <span aria-hidden="true" className={mutedText}>·</span>
            <span className="text-cyan-700 tabular-nums">UDID: {localDevice.udid}</span>
            <span aria-hidden="true" className={mutedText}>·</span>
            <span className={`font-semibold ${localDevice.isTrustedHostAttached ? 'text-amber-700' : 'text-emerald-700'}`}>
              Trust: {localDevice.isTrustedHostAttached ? `Paired (${localDevice.pairingRecordCount ?? 1} record)` : 'Unpaired (0 records)'}
            </span>
          </div>

          <button
            type="button"
            onClick={handleConnectBridge}
            disabled={isConnectingBridge}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {bridgeConnected ? <RefreshCw className="w-3.5 h-3.5 text-cyan-300" /> : <Zap className="w-3.5 h-3.5 text-cyan-300" />}
            <span>{isConnectingBridge ? 'Connecting Bridge...' : bridgeConnected ? 'Refresh iOS Bridge' : 'Connect iOS Bridge'}</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1 text-xs sm:text-sm">
          {/* Device & Associated Host Identifiers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedText}`}>
                Target iOS Device UDID
              </label>
              <input
                type="text"
                value={localDevice.udid || ''}
                onChange={(e) => setLocalDevice((prev) => ({ ...prev, udid: e.target.value }))}
                className={`w-full px-3 py-2 rounded-lg border text-xs font-mono ${inputStyle}`}
                placeholder="00008130-..."
              />
            </div>

            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedText}`}>
                Associated iTunes / Music Library Host &amp; HostID
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={targetLibraryHost}
                  onChange={(e) => setTargetLibraryHost(e.target.value)}
                  className={`w-full px-3 py-2 rounded-lg border text-xs ${inputStyle}`}
                  placeholder="MacBook-Pro-iTunes-Host"
                />
                <input
                  type="text"
                  value={localDevice.hostId || ''}
                  onChange={(e) => setLocalDevice((prev) => ({ ...prev, hostId: e.target.value }))}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-mono ${inputStyle}`}
                  placeholder="HostID UUID"
                />
              </div>
            </div>
          </div>

          {/* Force-Unpair Options Panel */}
          <div className={`p-4 rounded-xl border space-y-4 ${subPanel}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="font-bold text-sm flex items-center gap-2">
                  <Laptop className="w-4 h-4 text-cyan-500" />
                  <span>Force-Unpair Scope &amp; Target Host Platform</span>
                </h4>
                <p className={`text-xs mt-0.5 ${mutedText}`}>
                  Select whether to revoke all associated iTunes/Apple Music hosts or only the currently active HostID trust record.
                </p>
              </div>
            </div>

            {/* Host Scope Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setHostScope('all_hosts')}
                className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                  hostScope === 'all_hosts'
                    ? 'border-rose-600 bg-rose-50 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs">Force-Unpair All Associated Hosts (Wildcard Purge)</div>
                <div className={`text-[11px] mt-0.5 ${mutedText}`}>
                  Clears every cached iTunes, Finder, and Apple Music workstation trust certificate
                </div>
              </button>

              <button
                type="button"
                onClick={() => setHostScope('active_host')}
                className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                  hostScope === 'active_host'
                    ? 'border-cyan-600 bg-cyan-50 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs">Unpair Active HostID Only ({localDevice.hostId?.slice(0, 8)}...)</div>
                <div className={`text-[11px] mt-0.5 ${mutedText}`}>
                  Revokes only the current workstation HostID and UDID pairing plist
                </div>
              </button>
            </div>

            {/* Target OS Indicator (Linux Only) */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`font-semibold mr-1 ${mutedText}`}>Target Host OS Lockdown Store:</span>
              <span className="px-3 py-1.5 rounded-lg border text-xs font-medium bg-cyan-50 border-cyan-600 text-cyan-800">
                Linux (/var/lib/lockdown)
              </span>
            </div>

            {/* Checkboxes */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={disableWifiSync}
                  onChange={(e) => setDisableWifiSync(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Disable Wi-Fi Sync (EnableWifiSync=false)</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={purgeItunesPrefs}
                  onChange={(e) => setPurgeItunesPrefs(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Purge com.apple.mobile.iTunes LibraryID</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restartUsbmuxDaemon}
                  onChange={(e) => setRestartUsbmuxDaemon(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Restart Linux usbmuxd service</span>
              </label>
            </div>
          </div>

          {/* Targeted Lockdown Pairing Files & Commands Preview */}
          <div className={`p-4 rounded-xl border space-y-3 ${subPanel}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-rose-500" />
                <span className="font-semibold text-xs">
                  Lockdown Pairing Records &amp; Bridge Deletion Sequence ({deletionPlan.recordPaths.length} targets)
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(deletionPlan.deletionCommands.join('\n'), 'cmd_list')}
                  className="px-2.5 py-1 rounded border bg-white border-slate-300 text-slate-700 hover:bg-slate-100 text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'cmd_list' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>Copy Commands</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      shellCleanupScript,
                      `clear_pairing_records_${localDevice.serialNumber || 'ios'}.sh`,
                      'text/x-shellscript'
                    )
                  }
                  className="px-2.5 py-1 rounded bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Linux (.sh)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 font-mono text-[11px]">
              <div className="p-3 rounded-lg border space-y-1 bg-white border-slate-200 text-slate-800">
                <div className={`text-[10px] font-sans font-semibold uppercase tracking-wider mb-1 ${mutedText}`}>
                  Target Pairing Plist Paths
                </div>
                {deletionPlan.recordPaths.map((p) => (
                  <div key={p} className="truncate text-rose-700">
                    - {p}
                  </div>
                ))}
              </div>

              <div className="p-3 rounded-lg border space-y-1 bg-white border-slate-200 text-slate-800">
                <div className={`text-[10px] font-sans font-semibold uppercase tracking-wider mb-1 ${mutedText}`}>
                  Bridge &amp; Host Deletion Commands
                </div>
                {deletionPlan.deletionCommands.map((cmd, idx) => (
                  <div key={idx} className="truncate text-cyan-700">
                    $ {cmd}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {statusMessage && (
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                statusMessage.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {statusMessage.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {/* Execution Target Selector: Host Device / Connected Phone / Both */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`font-semibold mr-1 ${mutedText}`}>Execution Plane:</span>
            {[
              { id: 'both' as const, label: 'Both (Phone + Host Device)' },
              { id: 'phone' as const, label: 'Connected Phone Only (WebUSB Lockdown)' },
              { id: 'host' as const, label: `Host Device Only (${hostBridgeOnline ? 'Bridge Online' : 'Bridge Offline'})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setExecutionTarget(t.id)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition ${
                  executionTarget === t.id
                    ? 'bg-cyan-50 border-cyan-600 text-cyan-800'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Primary Action Buttons */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => executeUnpairWorkflow('clear_pairing_records')}
              disabled={isExecuting}
              className="px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs sm:text-sm flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>{isExecuting ? 'Clearing Pairing Records...' : 'Clear Pairing Records'}</span>
            </button>

            <button
              type="button"
              onClick={() => executeUnpairWorkflow('force_unpair_host')}
              disabled={isExecuting}
              className="px-4 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs sm:text-sm flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Unlink className="w-4 h-4" />
              <span>Force-Unpair iTunes Host Only</span>
            </button>

            {disableWifiSync && (
              <span className={`text-xs flex items-center gap-1.5 ${mutedText}`}>
                <WifiOff className="w-3.5 h-3.5" />
                <span>Wi-Fi Sync will also be disabled on lockdownd</span>
              </span>
            )}
          </div>

          {/* Live iOS Forensics Bridge Command & Packet Log */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold flex items-center gap-1.5 text-slate-900">
                <Terminal className="w-3.5 h-3.5 text-cyan-600" />
                <span>iOS Forensics Bridge Execution Log ({bridgeLogs.length})</span>
              </span>
              <button
                type="button"
                onClick={() => setBridgeLogs([])}
                className={`cursor-pointer hover:underline ${mutedText}`}
              >
                Clear Log
              </button>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] max-h-44 overflow-y-auto space-y-1 text-slate-800">
              {bridgeLogs.map((entry, idx) => (
                <div key={idx} className="flex items-start gap-2 leading-relaxed">
                  <span className="text-slate-500 shrink-0 tabular-nums">[{entry.timestamp}]</span>
                  <span
                    className={`px-1.5 py-0.2 rounded font-bold text-[10px] shrink-0 ${
                      entry.direction === 'TX'
                        ? 'bg-blue-50 text-blue-700 border border-blue-200'
                        : entry.direction === 'RX'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : entry.direction === 'ERROR'
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {entry.direction}
                  </span>
                  <span className="text-slate-800 break-all">{entry.description}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Cryptographic Audit Receipts */}
          {auditEntries.length > 0 && (
            <div className={`p-3.5 rounded-xl border space-y-1.5 ${subPanel}`}>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-1.5 text-slate-900">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Verified Unpair &amp; Pairing Purge Receipts ({auditEntries.length})</span>
                </span>
                <span className={mutedText}>
                  {user ? 'Synced to Firestore workspace_records' : 'Session ledger'}
                </span>
              </div>
              <div className="space-y-1 font-mono text-[11px] tabular-nums">
                {auditEntries.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200 text-slate-800"
                  >
                    <span>
                      {r.action === 'clear_pairing_records' ? 'CLEAR_PAIRING_RECORDS' : 'FORCE_UNPAIR'} · {r.udid} ({r.deletedPathsCount} targets)
                    </span>
                    <span className={mutedText}>
                      SHA256:{r.sha256.slice(0, 12)} · {new Date(r.timestampIso).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t flex items-center justify-between gap-3 border-slate-200 bg-slate-50">
          <span className={`text-xs font-mono ${mutedText}`}>
            com.apple.mobile.lockdownd (Port 62078) · idevicepair &amp; iTunes Host Purge
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
