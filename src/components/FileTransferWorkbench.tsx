/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Copy,
  Download,
  File as FileIcon,
  Folder,
  FolderPlus,
  HardDrive,
  Link2,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  Upload,
  Usb,
  Zap,
} from 'lucide-react';
import {
  buildHostLanShareUrl,
  formatByteSize,
  isProtectedRemotePath,
  parentPosixPath,
  sharedFileTransferEngine,
  type FileTransferPlane,
  type FileTransferSnapshot,
  type UnifiedHostFileItem,
  type UnifiedPhoneFileItem,
} from '../utils/fileTransferService';
import {
  unifiedConsoleBridge,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { loadHostBridgeConfig } from '../utils/dualPlaneCommandBus';

export interface FileTransferWorkbenchProps {
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

export const FileTransferWorkbench: React.FC<FileTransferWorkbenchProps> = ({
  onLogTelemetry,
}) => {
  const [bridgeSnap, setBridgeSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [transferSnap, setTransferSnap] = useState<FileTransferSnapshot>(() =>
    sharedFileTransferEngine.getSnapshot('auto')
  );
  const [preferredPlane, setPreferredPlane] = useState<FileTransferPlane>('auto');
  const [selectedSerial, setSelectedSerial] = useState<string>('');

  // Right Pane — Phone Storage
  const [phonePath, setPhonePath] = useState<string>('/sdcard/Download');
  const [phonePathInput, setPhonePathInput] = useState<string>('/sdcard/Download');
  const [phoneEntries, setPhoneEntries] = useState<UnifiedPhoneFileItem[]>([]);
  const [phoneLoading, setPhoneLoading] = useState<boolean>(false);
  const [phoneFilter, setPhoneFilter] = useState<string>('');
  const [newPhoneFolder, setNewPhoneFolder] = useState<string>('');
  const [showNewPhoneFolder, setShowNewPhoneFolder] = useState<boolean>(false);
  const [pendingDeletePhonePath, setPendingDeletePhonePath] = useState<string | null>(null);

  // Left Pane — Host Bench & Queue Tabs
  const [leftTab, setLeftTab] = useState<'host' | 'history'>('host');
  const [hostRelPath, setHostRelPath] = useState<string>('');
  const [hostBenchRoot, setHostBenchRoot] = useState<string>('~/PowerStageBench');
  const [hostEntries, setHostEntries] = useState<UnifiedHostFileItem[]>([]);
  const [hostLoading, setHostLoading] = useState<boolean>(false);
  const [newHostFolder, setNewHostFolder] = useState<string>('');
  const [pendingDeleteHostRel, setPendingDeleteHostRel] = useState<string | null>(null);
  const [sharedFileUrl, setSharedFileUrl] = useState<string | null>(null);
  const [copiedShareUrl, setCopiedShareUrl] = useState<boolean>(false);

  // Upload / Status feedback
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const [isAutoPicking, setIsAutoPicking] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsubBridge = unifiedConsoleBridge.subscribe(setBridgeSnap);
    const unsubFt = sharedFileTransferEngine.subscribe(
      (snap) => setTransferSnap(snap),
      preferredPlane
    );
    return () => {
      unsubBridge();
      unsubFt();
    };
  }, [preferredPlane]);

  const resolvedPlane = useMemo(
    () => sharedFileTransferEngine.resolveActivePlane(preferredPlane),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preferredPlane, bridgeSnap, transferSnap.jobs.length]
  );

  useEffect(() => {
    if (bridgeSnap.allDevices.length > 0 && !selectedSerial) {
      const firstSerial = bridgeSnap.allDevices[0]?.serial || '';
      setSelectedSerial(bridgeSnap.selectedAdbSerial || firstSerial);
    }
  }, [bridgeSnap.allDevices, bridgeSnap.selectedAdbSerial, selectedSerial]);

  const loadPhoneFolder = async (targetPath = phonePath) => {
    const clean = (targetPath || '/sdcard').trim() || '/sdcard';
    setPhoneLoading(true);
    try {
      const res = await sharedFileTransferEngine.listPhoneDirectory(
        clean,
        selectedSerial || undefined,
        preferredPlane
      );
      if (res.ok) {
        setPhonePath(res.remotePath);
        setPhonePathInput(res.remotePath);
        setPhoneEntries(res.entries);
        setPendingDeletePhonePath(null);
      } else {
        setStatusMessage({
          tone: 'error',
          text: res.error || 'Could not browse phone storage.',
        });
      }
    } finally {
      setPhoneLoading(false);
    }
  };

  const loadHostFolder = async (rel = hostRelPath) => {
    setHostLoading(true);
    try {
      const res = await sharedFileTransferEngine.listHostDirectory(rel);
      if (res.ok) {
        setHostRelPath(res.currentPath);
        setHostBenchRoot(res.benchRoot);
        setHostEntries(res.entries);
        setPendingDeleteHostRel(null);
      }
    } finally {
      setHostLoading(false);
    }
  };

  useEffect(() => {
    if (resolvedPlane.plane !== 'none') {
      void loadPhoneFolder(phonePath);
    }
    if (bridgeSnap.wsSnapshot.authenticated) {
      void loadHostFolder(hostRelPath);
    } else {
      setLeftTab((prev) => (prev === 'host' && resolvedPlane.plane === 'webusb_sync' ? 'history' : prev));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedPlane.plane, bridgeSnap.wsSnapshot.authenticated]);

  const handleAutoPickLink = async () => {
    setIsAutoPicking(true);
    try {
      const res = await unifiedConsoleBridge.autoPickBestChannel({
        connectLocalIfNeeded: true,
        preferExisting: true,
      });
      setStatusMessage({
        tone: res.pickedChannel ? 'success' : 'error',
        text: res.reason,
      });
      onLogTelemetry?.(res.pickedChannel ? 'success' : 'warn', res.reason, 'file-transfer:autopick');
      if (res.pickedChannel) {
        await loadPhoneFolder(phonePath);
      }
    } finally {
      setIsAutoPicking(false);
    }
  };

  const handleConnectWebUsbAdb = async () => {
    try {
      const info = await sharedWebUsbAdb.connectAndAuthenticate((msg: string) =>
        setStatusMessage({ tone: 'info', text: msg })
      );
      await unifiedConsoleBridge.probeAllChannels(true);
      setStatusMessage({
        tone: 'success',
        text: `Connected WebUSB ADB to ${info.productName || info.serialNumber || 'Android Device'}.`,
      });
      onLogTelemetry?.(
        'success',
        `File Transfer WebUSB connected: ${info.productName || 'Android'}`,
        'webusb:connect'
      );
      await loadPhoneFolder(phonePath);
    } catch (err: any) {
      setStatusMessage({
        tone: 'error',
        text: err?.message || 'WebUSB connection failed or cancelled.',
      });
    }
  };

  const handleBrowserFilesChosen = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);

    if (resolvedPlane.plane === 'none' && !bridgeSnap.wsSnapshot.authenticated) {
      setStatusMessage({
        tone: 'error',
        text: 'Connect a phone via WebUSB ADB or Host Bridge before sending files.',
      });
      return;
    }

    let okCount = 0;
    for (const f of files) {
      const buf = new Uint8Array(await f.arrayBuffer());
      if (resolvedPlane.plane !== 'none') {
        setStatusMessage({
          tone: 'info',
          text: `Sending ${f.name} (${formatByteSize(buf.byteLength)}) to ${phonePath}...`,
        });
        const res = await sharedFileTransferEngine.pushBrowserFileToPhone(
          { name: f.name, bytes: buf },
          phonePath,
          selectedSerial || undefined,
          preferredPlane
        );
        if (res.ok) {
          okCount++;
          onLogTelemetry?.('success', `Transferred ${f.name} -> ${res.destPath}`, 'adb:push');
        } else {
          setStatusMessage({ tone: 'error', text: res.error || `Failed sending ${f.name}` });
        }
      } else {
        const res = await sharedFileTransferEngine.uploadBrowserFileToHost(
          { name: f.name, bytes: buf },
          hostRelPath
        );
        if (res.ok) okCount++;
      }
    }

    if (okCount > 0) {
      setStatusMessage({
        tone: 'success',
        text: `Transferred ${okCount}/${files.length} file(s) to ${
          resolvedPlane.plane !== 'none' ? phonePath : hostBenchRoot
        }.`,
      });
      if (resolvedPlane.plane !== 'none') await loadPhoneFolder(phonePath);
      if (bridgeSnap.wsSnapshot.authenticated) await loadHostFolder(hostRelPath);
    }
  };

  const handlePullToBrowser = async (entry: UnifiedPhoneFileItem) => {
    setStatusMessage({
      tone: 'info',
      text: `Downloading ${entry.name} from phone...`,
    });
    const res = await sharedFileTransferEngine.pullPhoneFileToBrowser(
      entry.fullPath,
      entry.sizeBytes || 0,
      selectedSerial || undefined,
      preferredPlane,
      true
    );
    if (res.ok) {
      setStatusMessage({
        tone: 'success',
        text: `Downloaded ${res.fileName} (${formatByteSize(res.bytes?.byteLength || 0)} · SHA-256 ${res.sha256?.slice(0, 10)}...)`,
      });
      onLogTelemetry?.('success', `Pulled ${entry.fullPath} to browser`, 'adb:pull');
    } else {
      setStatusMessage({ tone: 'error', text: res.error || 'Download failed.' });
    }
  };

  const handlePullToHost = async (entry: UnifiedPhoneFileItem) => {
    setStatusMessage({
      tone: 'info',
      text: `Copying ${entry.name} to ${hostBenchRoot}...`,
    });
    const res = await sharedFileTransferEngine.pullPhoneFileToHost(
      entry.fullPath,
      hostRelPath,
      selectedSerial || undefined
    );
    if (res.ok) {
      setStatusMessage({
        tone: 'success',
        text: `Saved ${entry.name} into ${hostBenchRoot}/${res.localRelPath}.`,
      });
      onLogTelemetry?.('success', `Saved ${entry.fullPath} -> ${res.localRelPath}`, 'adb:pull');
      await loadHostFolder(hostRelPath);
    } else {
      setStatusMessage({ tone: 'error', text: res.error || 'Copy to computer failed.' });
    }
  };

  const handleDeletePhoneEntry = async (entry: UnifiedPhoneFileItem) => {
    if (entry.isDirectory || isProtectedRemotePath(entry.fullPath)) return;
    if (pendingDeletePhonePath !== entry.fullPath) {
      setPendingDeletePhonePath(entry.fullPath);
      return;
    }
    setPendingDeletePhonePath(null);
    const res = await sharedFileTransferEngine.deletePhoneFile(
      entry.fullPath,
      selectedSerial || undefined,
      preferredPlane
    );
    if (res.ok) {
      setStatusMessage({ tone: 'success', text: `Deleted ${entry.name} from phone.` });
      await loadPhoneFolder(phonePath);
    } else {
      setStatusMessage({ tone: 'error', text: res.error || 'Delete failed.' });
    }
  };

  const handleCreatePhoneFolder = async () => {
    const clean = newPhoneFolder.trim();
    if (!clean) return;
    const res = await sharedFileTransferEngine.createPhoneFolder(
      phonePath,
      clean,
      selectedSerial || undefined,
      preferredPlane
    );
    if (res.ok) {
      setNewPhoneFolder('');
      setShowNewPhoneFolder(false);
      setStatusMessage({ tone: 'success', text: `Created ${res.remotePath}.` });
      await loadPhoneFolder(phonePath);
    } else {
      setStatusMessage({ tone: 'error', text: res.error || 'Could not create phone folder.' });
    }
  };

  const handleCreateHostFolder = async () => {
    const clean = newHostFolder.trim().replace(/[/\\]/g, '');
    if (!clean) return;
    const target = hostRelPath ? `${hostRelPath}/${clean}` : clean;
    const res = await import('../utils/hostWebSocketClient').then((m) =>
      m.sharedHostWsClient.mkdirHostDir(target)
    );
    if (res.ok) {
      setNewHostFolder('');
      setStatusMessage({ tone: 'success', text: `Created computer folder ${target}.` });
      await loadHostFolder(hostRelPath);
    } else {
      setStatusMessage({ tone: 'error', text: res.stderr || res.error || 'Could not create folder.' });
    }
  };

  const handleDeleteHostEntry = async (entry: UnifiedHostFileItem) => {
    if (pendingDeleteHostRel !== entry.relPath) {
      setPendingDeleteHostRel(entry.relPath);
      return;
    }
    setPendingDeleteHostRel(null);
    const res = await import('../utils/hostWebSocketClient').then((m) =>
      m.sharedHostWsClient.deleteHostPath(entry.relPath)
    );
    if (res.ok) {
      setStatusMessage({ tone: 'success', text: `Removed ${entry.name} from computer bench.` });
      await loadHostFolder(hostRelPath);
    } else {
      setStatusMessage({ tone: 'error', text: res.stderr || res.error || 'Delete failed.' });
    }
  };

  const filteredPhoneEntries = useMemo(() => {
    const q = phoneFilter.trim().toLowerCase();
    if (!q) return phoneEntries;
    return phoneEntries.filter((e) => e.name.toLowerCase().includes(q));
  }, [phoneEntries, phoneFilter]);

  const activeJob = useMemo(
    () => transferSnap.jobs.find((j) => j.status === 'transferring'),
    [transferSnap.jobs]
  );

  return (
    <div className="space-y-4">
      {/* Top Bar: Connection Channel, Mode Switch & Quick Actions */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              File Transfer & Storage Commander
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
              <span>
                Active Channel:{' '}
                <strong
                  className={
                    resolvedPlane.plane !== 'none'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }
                >
                  {resolvedPlane.label}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>Works over direct WebUSB ADB or Host Bridge</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              {(
                [
                  { id: 'auto', label: 'Auto' },
                  { id: 'webusb_sync', label: 'WebUSB' },
                  { id: 'host_bridge_adb', label: 'Host Bridge' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPreferredPlane(opt.id)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    preferredPlane === opt.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {bridgeSnap.allDevices.length > 0 && (
              <select
                aria-label="Target Android device for file transfer"
                value={selectedSerial}
                onChange={(e) => {
                  setSelectedSerial(e.target.value);
                  if (e.target.value) unifiedConsoleBridge.selectAdbSerial(e.target.value);
                }}
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono text-slate-800 dark:text-slate-100 max-w-[190px]"
              >
                {bridgeSnap.allDevices.map((d) => (
                  <option key={d.id} value={d.serial || d.id}>
                    {d.label} · {d.mode}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => void handleConnectWebUsbAdb()}
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Usb className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Connect USB</span>
            </button>

            <button
              type="button"
              disabled={isAutoPicking}
              onClick={() => void handleAutoPickLink()}
              className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
            >
              <Zap className={`w-3.5 h-3.5 ${isAutoPicking ? 'animate-pulse' : ''}`} />
              <span>{isAutoPicking ? 'Detecting...' : 'Auto-Pick Link'}</span>
            </button>
          </div>
        </div>

        {/* Drag-and-Drop Multi-File Push Target */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingOver(true);
          }}
          onDragLeave={() => setIsDraggingOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingOver(false);
            void handleBrowserFilesChosen(e.dataTransfer.files);
          }}
          className={`rounded-xl border border-dashed p-4 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isDraggingOver
              ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
              : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50'
          }`}
        >
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Drop APKs, configs, media, or zip files here to send straight to{' '}
              <span className="font-mono text-blue-600 dark:text-blue-400">{phonePath}</span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Streams binary chunks directly over WebUSB ADB SYNC or your connected Host Bridge with SHA-256 verification.
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleBrowserFilesChosen(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Send Files to Phone</span>
            </button>
          </div>
        </div>

        {/* Live Transfer Progress / Feedback */}
        {activeJob && (
          <div className="rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-blue-900 dark:text-blue-200 truncate">
                Transferring {activeJob.fileName} ({activeJob.transportUsed})
              </span>
              <span className="font-mono tabular-nums text-blue-700 dark:text-blue-300 shrink-0">
                {activeJob.percent}% · {formatByteSize(activeJob.transferredBytes)} /{' '}
                {formatByteSize(activeJob.totalBytes)}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-blue-200/70 dark:bg-blue-900/60 overflow-hidden">
              <div
                className="h-full bg-blue-600 dark:bg-blue-400 transition-all duration-150"
                style={{ width: `${activeJob.percent}%` }}
              />
            </div>
          </div>
        )}

        {statusMessage && (
          <div
            className={`px-3 py-2 rounded-lg border text-xs font-mono ${
              statusMessage.tone === 'error'
                ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
                : statusMessage.tone === 'success'
                  ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        {sharedFileUrl && (
          <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
                {sharedFileUrl}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(sharedFileUrl);
                setCopiedShareUrl(true);
                setTimeout(() => setCopiedShareUrl(false), 1800);
              }}
              className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedShareUrl ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              <span>{copiedShareUrl ? 'Copied' : 'Copy Wi-Fi URL'}</span>
            </button>
          </div>
        )}
      </section>

      {/* Dual-Pane Explorer Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LEFT PANE: Computer Bench + Transfer Ledger */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setLeftTab('host')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                  leftTab === 'host'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5" />
                <span>Computer Bench</span>
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('history')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                  leftTab === 'history'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span>Transfer Log ({transferSnap.jobs.length})</span>
              </button>
            </div>

            {leftTab === 'host' ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!hostRelPath || !bridgeSnap.wsSnapshot.authenticated}
                  onClick={() => {
                    const parts = hostRelPath.split('/').filter(Boolean);
                    parts.pop();
                    void loadHostFolder(parts.join('/'));
                  }}
                  className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ArrowUp className="w-3 h-3" />
                  <span>Up</span>
                </button>
                <button
                  type="button"
                  disabled={!bridgeSnap.wsSnapshot.authenticated || hostLoading}
                  onClick={() => void loadHostFolder(hostRelPath)}
                  className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${hostLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => sharedFileTransferEngine.clearHistory()}
                className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Clear Log
              </button>
            )}
          </div>

          {leftTab === 'host' ? (
            <>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {hostBenchRoot}/{hostRelPath}
              </div>

              {bridgeSnap.wsSnapshot.authenticated && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    placeholder="New computer folder..."
                    value={newHostFolder}
                    onChange={(e) => setNewHostFolder(e.target.value)}
                    className="h-8 flex-1 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateHostFolder()}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>New</span>
                  </button>
                </div>
              )}

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-[380px] overflow-y-auto">
                {!bridgeSnap.wsSnapshot.authenticated ? (
                  <div className="p-5 text-center space-y-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Host Computer Folder Offline
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      You can still drag and drop files above or pull phone files straight to Chrome over WebUSB ADB. Start your Local Bridge if you want to browse {hostBenchRoot}.
                    </p>
                  </div>
                ) : hostEntries.length === 0 ? (
                  <div className="p-5 text-center text-xs text-slate-500 dark:text-slate-400">
                    Folder is empty. Pull files from your phone or drop files above.
                  </div>
                ) : (
                  hostEntries.map((entry) => {
                    const isDeleting = pendingDeleteHostRel === entry.relPath;
                    return (
                      <div
                        key={entry.relPath}
                        className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (entry.isDirectory) void loadHostFolder(entry.relPath);
                          }}
                          className={`flex items-center gap-2 text-left min-w-0 flex-1 ${
                            entry.isDirectory
                              ? 'font-semibold text-blue-700 dark:text-blue-400 cursor-pointer'
                              : 'text-slate-800 dark:text-slate-200 cursor-default'
                          }`}
                        >
                          {entry.isDirectory ? (
                            <Folder className="w-4 h-4 shrink-0 text-blue-500" />
                          ) : (
                            <FileIcon className="w-4 h-4 shrink-0 text-slate-400" />
                          )}
                          <span className="text-xs truncate">{entry.name}</span>
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          {!entry.isDirectory && (
                            <>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mr-1">
                                {entry.sizeText}
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await sharedFileTransferEngine.pushHostFileToPhone(
                                    entry.relPath,
                                    phonePath,
                                    entry.sizeBytes,
                                    selectedSerial || undefined
                                  );
                                  setStatusMessage({
                                    tone: res.ok ? 'success' : 'error',
                                    text: res.ok
                                      ? `Sent ${entry.name} -> ${res.destPath}`
                                      : res.error || 'Push failed',
                                  });
                                  if (res.ok) await loadPhoneFolder(phonePath);
                                }}
                                title="Send to Android phone"
                                className="h-7 px-2 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <span>Push</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void sharedFileTransferEngine.downloadHostFileToBrowser(entry.relPath)}
                                title="Download to browser"
                                className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const cfg = loadHostBridgeConfig();
                                  setSharedFileUrl(buildHostLanShareUrl(cfg.url, entry.relPath));
                                }}
                                title="Get local HTTP share URL"
                                className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center cursor-pointer"
                              >
                                <Link2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteHostEntry(entry)}
                            className={`h-7 px-2 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                              isDeleting
                                ? 'bg-rose-600 text-white border-rose-600'
                                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-rose-600'
                            }`}
                          >
                            {isDeleting ? 'Confirm' : <Trash2 className="w-3 h-3" />}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-[420px] overflow-y-auto">
              {transferSnap.jobs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No transfers recorded yet in this session.
                </div>
              ) : (
                transferSnap.jobs.map((job) => (
                  <div key={job.id} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {job.fileName}
                      </span>
                      <span
                        className={`text-[11px] font-mono font-semibold shrink-0 ${
                          job.status === 'completed'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : job.status === 'failed'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-blue-600 dark:text-blue-400'
                        }`}
                      >
                        {job.status === 'transferring' ? `${job.percent}%` : job.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                      <span>{job.transportUsed}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatByteSize(job.totalBytes)}</span>
                      {job.durationMs !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{job.durationMs} ms</span>
                        </>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {job.sourceLabel} &rarr; {job.targetLabel}
                    </div>
                    {job.sha256 && (
                      <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate">
                        SHA-256: {job.sha256}
                      </div>
                    )}
                    {job.error && (
                      <div className="text-[11px] text-rose-600 dark:text-rose-400">{job.error}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {/* RIGHT PANE: Android Device Storage */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Smartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                Phone Storage
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={phonePath === '/' || resolvedPlane.plane === 'none'}
                onClick={() => void loadPhoneFolder(parentPosixPath(phonePath))}
                className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowUp className="w-3 h-3" />
                <span>Up</span>
              </button>
              <button
                type="button"
                disabled={resolvedPlane.plane === 'none'}
                onClick={() => setShowNewPhoneFolder((v) => !v)}
                className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FolderPlus className="w-3 h-3" />
                <span>New Folder</span>
              </button>
              <button
                type="button"
                disabled={resolvedPlane.plane === 'none' || phoneLoading}
                onClick={() => void loadPhoneFolder(phonePath)}
                className="h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${phoneLoading ? 'animate-spin' : ''}`} />
                <span>{phoneLoading ? 'Reading...' : 'Refresh'}</span>
              </button>
            </div>
          </div>

          {/* Path Bar + Presets + Search */}
          <div className="space-y-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadPhoneFolder(phonePathInput);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                aria-label="Android phone path"
                value={phonePathInput}
                onChange={(e) => setPhonePathInput(e.target.value)}
                className="h-8 flex-1 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={resolvedPlane.plane === 'none'}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Go
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {(['/sdcard', '/sdcard/Download', '/sdcard/DCIM', '/sdcard/Documents', '/data/local/tmp'] as const).map(
                  (preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={resolvedPlane.plane === 'none'}
                      onClick={() => void loadPhoneFolder(preset)}
                      className={`px-2 py-1 rounded-md border font-mono text-[11px] whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-40 ${
                        phonePath === preset
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {preset}
                    </button>
                  )
                )}
              </div>

              <div className="relative w-full sm:w-44">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Filter files..."
                  value={phoneFilter}
                  onChange={(e) => setPhoneFilter(e.target.value)}
                  className="h-7 w-full pl-8 pr-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {showNewPhoneFolder && (
              <div className="flex items-center gap-1.5 pt-1">
                <input
                  type="text"
                  placeholder="New folder name on phone..."
                  value={newPhoneFolder}
                  onChange={(e) => setNewPhoneFolder(e.target.value)}
                  className="h-8 flex-1 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => void handleCreatePhoneFolder()}
                  className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Create Folder
                </button>
              </div>
            )}
          </div>

          {/* Phone Directory Listing */}
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-[380px] overflow-y-auto">
            {resolvedPlane.plane === 'none' ? (
              <div className="p-6 text-center space-y-2.5">
                <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No Active Device Channel
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Plug in an Android phone with USB Debugging enabled and click Connect USB, or click Auto-Pick Link to attach your Local Bridge or Switchboard tunnel.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleConnectWebUsbAdb()}
                    className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Usb className="w-3.5 h-3.5" />
                    <span>Connect USB Device</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAutoPickLink()}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Auto-Pick Link
                  </button>
                </div>
              </div>
            ) : filteredPhoneEntries.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {phoneLoading
                  ? 'Reading device directory...'
                  : 'This directory has no matching files. Drop a file above to send one here.'}
              </div>
            ) : (
              filteredPhoneEntries.map((entry) => {
                const isConfirmDelete = pendingDeletePhonePath === entry.fullPath;
                return (
                  <div
                    key={entry.fullPath}
                    className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (entry.isDirectory) void loadPhoneFolder(entry.fullPath);
                      }}
                      className={`flex items-center gap-2 text-left min-w-0 flex-1 ${
                        entry.isDirectory
                          ? 'font-semibold text-emerald-700 dark:text-emerald-400 cursor-pointer'
                          : 'text-slate-800 dark:text-slate-200 cursor-default'
                      }`}
                    >
                      {entry.isDirectory ? (
                        <Folder className="w-4 h-4 shrink-0 text-emerald-500" />
                      ) : (
                        <FileIcon className="w-4 h-4 shrink-0 text-slate-400" />
                      )}
                      <span className="text-xs truncate">{entry.name}</span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mr-1">
                        {entry.sizeText}
                      </span>
                      {!entry.isDirectory && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handlePullToBrowser(entry)}
                            title="Download file to browser"
                            className="h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download</span>
                          </button>
                          {bridgeSnap.wsSnapshot.authenticated && (
                            <button
                              type="button"
                              onClick={() => void handlePullToHost(entry)}
                              title={`Save to ${hostBenchRoot}`}
                              className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <ArrowLeft className="w-3 h-3" />
                              <span>To PC</span>
                            </button>
                          )}
                          {!isProtectedRemotePath(entry.fullPath) && (
                            <button
                              type="button"
                              onClick={() => void handleDeletePhoneEntry(entry)}
                              title="Delete file from phone"
                              className={`h-7 px-2 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                                isConfirmDelete
                                  ? 'bg-rose-600 text-white border-rose-600'
                                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-rose-600'
                              }`}
                            >
                              {isConfirmDelete ? 'Confirm' : <Trash2 className="w-3 h-3" />}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
