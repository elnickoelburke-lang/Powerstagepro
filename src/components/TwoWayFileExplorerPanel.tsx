/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  File,
  Folder,
  FolderPlus,
  HardDrive,
  RefreshCw,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  HostFileEntry,
  HostUsbAdbDevice,
  PhoneFileEntry,
  sharedHostWsClient,
} from '../utils/hostWebSocketClient';

interface TwoWayFileExplorerPanelProps {
  wsConnected: boolean;
  devices: HostUsbAdbDevice[];
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

export const TwoWayFileExplorerPanel: React.FC<TwoWayFileExplorerPanelProps> = ({
  wsConnected,
  devices,
  onLogTelemetry,
}) => {
  const [selectedSerial, setSelectedSerial] = useState<string>('');
  const [hostRelPath, setHostRelPath] = useState<string>('');
  const [hostBenchRoot, setHostBenchRoot] = useState<string>('~/PowerStageBench');
  const [hostEntries, setHostEntries] = useState<HostFileEntry[]>([]);
  const [newFolderName, setNewFolderName] = useState<string>('');
  const [pendingDeleteHost, setPendingDeleteHost] = useState<string | null>(null);

  const [phonePath, setPhonePath] = useState<string>('/sdcard');
  const [phoneEntries, setPhoneEntries] = useState<PhoneFileEntry[]>([]);
  const [transferStatus, setTransferStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  useEffect(() => {
    if (devices.length > 0 && !selectedSerial) {
      setSelectedSerial(devices[0].serial);
    }
  }, [devices, selectedSerial]);

  const loadHostDir = async (rel = hostRelPath) => {
    if (!wsConnected) return;
    const res = await sharedHostWsClient.listHostFiles(rel);
    if (res.ok) {
      setHostRelPath(res.currentPath || '');
      if (res.benchRoot) setHostBenchRoot(res.benchRoot);
      setHostEntries(res.entries || []);
    } else {
      setTransferStatus(res.stderr || res.error || 'Could not read computer folder.');
    }
  };

  const loadPhoneDir = async (remote = phonePath) => {
    if (!wsConnected) return;
    const res = await sharedHostWsClient.adbListFiles(remote, selectedSerial || undefined);
    if (res.ok) {
      setPhonePath(res.remotePath || remote);
      setPhoneEntries(res.entries || []);
    } else {
      setTransferStatus(res.stderr || res.error || 'Connect a phone with USB Debugging to browse its folders.');
    }
  };

  useEffect(() => {
    if (wsConnected) {
      void loadHostDir('');
      if (devices.length > 0) {
        void loadPhoneDir('/sdcard');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsConnected]);

  const handleHostUp = () => {
    if (!hostRelPath) return;
    const parts = hostRelPath.split('/').filter(Boolean);
    parts.pop();
    void loadHostDir(parts.join('/'));
  };

  const handlePhoneUp = () => {
    if (phonePath === '/' || phonePath === '/sdcard') {
      if (phonePath === '/sdcard') return;
    }
    const parts = phonePath.split('/').filter(Boolean);
    parts.pop();
    const next = parts.length ? `/${parts.join('/')}` : '/sdcard';
    void loadPhoneDir(next);
  };

  const handleCreateHostFolder = async () => {
    const clean = newFolderName.trim().replace(/[/\\]/g, '');
    if (!clean) return;
    const target = hostRelPath ? `${hostRelPath}/${clean}` : clean;
    const res = await sharedHostWsClient.mkdirHostDir(target);
    if (res.ok) {
      setNewFolderName('');
      await loadHostDir(hostRelPath);
      setTransferStatus(`Created folder "${target}" in PowerStageBench.`);
    } else {
      setTransferStatus(res.stderr || res.error || 'Could not create folder.');
    }
  };

  const handleUploadBrowserFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!wsConnected) {
      setTransferStatus('Connect your Host WebSocket Bridge first.');
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const base64 = btoa(bin);
      const target = hostRelPath ? `${hostRelPath}/${file.name}` : file.name;
      const res = await sharedHostWsClient.writeHostTextFile(target, base64);
      setTransferStatus(res.stdout || res.stderr || res.error || 'Saved file.');
      await loadHostDir(hostRelPath);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteHostEntry = async (name: string) => {
    const target = hostRelPath ? `${hostRelPath}/${name}` : name;
    if (pendingDeleteHost !== target) {
      setPendingDeleteHost(target);
      return;
    }
    setPendingDeleteHost(null);
    const res = await sharedHostWsClient.deleteHostPath(target);
    setTransferStatus(res.stdout || res.stderr || res.error || 'Removed item.');
    await loadHostDir(hostRelPath);
  };

  const handlePushToPhone = async (entry: HostFileEntry) => {
    setBusy(true);
    try {
      const localRel = hostRelPath ? `${hostRelPath}/${entry.name}` : entry.name;
      const dest = `${phonePath.replace(/\/+$/, '')}/${entry.name}`;
      setTransferStatus(`Sending ${entry.name} to phone (${dest})...`);
      const res = await sharedHostWsClient.adbPushFile(localRel, dest, selectedSerial || undefined);
      setTransferStatus(res.ok ? `Sent ${entry.name} -> ${dest}` : res.stderr || res.error || 'Push failed.');
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `ADB Push ${localRel} -> ${dest}`);
      await loadPhoneDir(phonePath);
    } finally {
      setBusy(false);
    }
  };

  const handlePullToComputer = async (entry: PhoneFileEntry) => {
    setBusy(true);
    try {
      const remoteSrc = `${phonePath.replace(/\/+$/, '')}/${entry.name}`;
      const localRel = hostRelPath ? `${hostRelPath}/${entry.name}` : entry.name;
      setTransferStatus(`Copying ${entry.name} from phone to ${hostBenchRoot}...`);
      const res = await sharedHostWsClient.adbPullFile(remoteSrc, localRel, selectedSerial || undefined);
      setTransferStatus(
        res.ok ? `Copied ${entry.name} into ~/PowerStageBench/${localRel}` : res.stderr || res.error || 'Pull failed.'
      );
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `ADB Pull ${remoteSrc} -> ${localRel}`);
      await loadHostDir(hostRelPath);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Target Device Selector */}
      <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
              Clean Two-Way Bench File Mover
            </div>
            <h2 className="text-base font-bold text-slate-900">
              Computer Folder ({hostBenchRoot}) &harr; Android Phone ({phonePath})
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Safely move APK installers, logs, backups, or setup files back and forth. Your computer side stays neatly locked inside one dedicated bench folder (<code className="font-mono">~/PowerStageBench</code>).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={selectedSerial}
              onChange={(e) => setSelectedSerial(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
            >
              {devices.length === 0 ? (
                <option value="">No USB/Wi-Fi phone selected</option>
              ) : (
                devices.map((d) => (
                  <option key={d.serial} value={d.serial}>
                    {d.serial} · {d.model || d.state}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={!wsConnected || busy}
              onClick={() => {
                void loadHostDir(hostRelPath);
                void loadPhoneDir(phonePath);
              }}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>Refresh Both</span>
            </button>
          </div>
        </div>

        {transferStatus && (
          <div className="p-3 rounded-xl border border-blue-200 bg-blue-50 font-mono text-xs text-blue-950">
            {transferStatus}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* LEFT PANE: COMPUTER BENCH FOLDER */}
        <section className="rounded-3xl bg-white border border-slate-200 p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-blue-600" />
              <span className="text-sm font-bold text-slate-900">
                Computer: /{hostRelPath}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                disabled={!hostRelPath}
                onClick={handleHostUp}
                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white disabled:opacity-40 font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
              >
                <ArrowUp className="w-3 h-3" />
                <span>Up</span>
              </button>
              <label className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1 cursor-pointer">
                <Upload className="w-3 h-3" />
                <span>Add File</span>
                <input type="file" className="hidden" onChange={(e) => void handleUploadBrowserFile(e)} />
              </label>
            </div>
          </div>

          <div className="flex gap-2 text-xs">
            <input
              type="text"
              placeholder="New folder name..."
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              className="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
            />
            <button
              type="button"
              disabled={!wsConnected}
              onClick={() => void handleCreateHostFolder()}
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-800 flex items-center gap-1 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Create</span>
            </button>
          </div>

          <div className="space-y-1.5 max-h-80 overflow-y-auto text-xs">
            {hostEntries.length === 0 ? (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-slate-500 text-center">
                {wsConnected ? 'This bench folder is empty. Click "Add File" or pull a file from your phone.' : 'Connect the Host WebSocket Bridge to browse your computer bench folder.'}
              </div>
            ) : (
              hostEntries.map((entry) => {
                const target = hostRelPath ? `${hostRelPath}/${entry.name}` : entry.name;
                const confirming = pendingDeleteHost === target;
                return (
                  <div
                    key={entry.name}
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (entry.isDirectory) void loadHostDir(target);
                      }}
                      className={`flex items-center gap-2 text-left truncate ${
                        entry.isDirectory ? 'font-semibold text-blue-700 cursor-pointer' : 'text-slate-900'
                      }`}
                    >
                      {entry.isDirectory ? <Folder className="w-4 h-4 shrink-0" /> : <File className="w-4 h-4 shrink-0 text-slate-500" />}
                      <span className="truncate">{entry.name}</span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!entry.isDirectory && (
                        <span className="font-mono text-[11px] text-slate-500">
                          {(entry.size / 1024).toFixed(1)} KB
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePushToPhone(entry)}
                        title="Send to Android phone"
                        className="px-2 py-1 rounded-lg bg-slate-900 text-white font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <span>Push</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteHostEntry(entry.name)}
                        className={`px-2 py-1 rounded-lg border font-semibold cursor-pointer ${
                          confirming
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:text-rose-600'
                        }`}
                      >
                        {confirming ? 'Confirm?' : <Trash2 className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* RIGHT PANE: ANDROID PHONE STORAGE */}
        <section className="rounded-3xl bg-white border border-slate-200 p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-600" />
              <span className="text-sm font-bold text-slate-900">
                Phone: {phonePath}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={handlePhoneUp}
                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
              >
                <ArrowUp className="w-3 h-3" />
                <span>Up</span>
              </button>
              <button
                type="button"
                disabled={!wsConnected}
                onClick={() => void loadPhoneDir(phonePath)}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
              >
                List Folder
              </button>
            </div>
          </div>

          <div className="flex gap-2 text-xs">
            <input
              type="text"
              value={phonePath}
              onChange={(e) => setPhonePath(e.target.value)}
              className="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
            />
            {(['/sdcard/Download', '/data/local/tmp'] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => void loadPhoneDir(preset)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 font-mono text-[11px] text-slate-700 cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="space-y-1.5 max-h-80 overflow-y-auto text-xs">
            {phoneEntries.length === 0 ? (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-slate-500 text-center">
                {wsConnected ? 'Click "List Folder" with an Android phone connected to view its files.' : 'Connect the Host WebSocket Bridge to browse Android folders.'}
              </div>
            ) : (
              phoneEntries.map((entry) => (
                <div
                  key={entry.name}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (entry.isDirectory) {
                        const next = `${phonePath.replace(/\/+$/, '')}/${entry.name}`;
                        void loadPhoneDir(next);
                      }
                    }}
                    className={`flex items-center gap-2 text-left truncate ${
                      entry.isDirectory ? 'font-semibold text-emerald-700 cursor-pointer' : 'text-slate-900'
                    }`}
                  >
                    {entry.isDirectory ? <Folder className="w-4 h-4 shrink-0" /> : <File className="w-4 h-4 shrink-0 text-slate-500" />}
                    <span className="truncate">{entry.name}</span>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] text-slate-500">{entry.sizeText}</span>
                    {!entry.isDirectory && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePullToComputer(entry)}
                        title="Download to computer ~/PowerStageBench"
                        className="px-2 py-1 rounded-lg bg-emerald-600 text-white font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <ArrowLeft className="w-3 h-3" />
                        <span>Pull</span>
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
