/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef } from 'react';
import {
  Bug,
  RefreshCw,
  X,
  Copy,
  Check,
  ShieldCheck,
  AlertTriangle,
  Upload,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface CrashForensicBlackboxModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface CrashEvent {
  timestamp: string;
  type: 'KERNEL_PANIC' | 'TOMBSTONE_SIGSEGV' | 'THERMAL_SHUTDOWN' | 'PSTORE_LOG' | 'LOCAL_IMPORT';
  culprit: string;
  logSnippet: string;
  severity: 'CRITICAL' | 'WARN' | 'INFO';
}

export const CrashForensicBlackboxModal: React.FC<CrashForensicBlackboxModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry,
}) => {
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [selectedEventIndex, setSelectedEventIndex] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [crashHistory, setCrashHistory] = useState<CrashEvent[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleExtractLogs = async () => {
    setIsExtracting(true);
    setExtractError(null);
    const cmd = 'ls -la /sys/fs/pstore/ /data/tombstones/ 2>/dev/null; cat /sys/fs/pstore/console-ramoops* 2>/dev/null | tail -n 80';
    onLogTelemetry?.('action', `Extracting live PSTORE & tombstones from ${selectedProfile.name}`, cmd);

    const res = await executeLiveAdbShell(cmd);
    setIsExtracting(false);

    if (!res.ok) {
      setExtractError(`[HARDWARE REQUIRED] ${res.error || 'Connect an authorized ADB device via WebUSB or Host Bridge (127.0.0.1:8765) to dump /sys/fs/pstore and /data/tombstones/.'}`);
      onLogTelemetry?.('warn', `Crash blackbox extract blocked: ${res.error || 'Hardware disconnected'}`, cmd);
      return;
    }

    const stdout = (res.stdout || '').trim();
    const nowIso = new Date().toISOString();
    const hasCrashSig = /SIGSEGV|SIGABRT|panic|watchdog|OVERHEAT/i.test(stdout);

    const extractedEvent: CrashEvent = {
      timestamp: nowIso,
      type: stdout.includes('SIGSEGV')
        ? 'TOMBSTONE_SIGSEGV'
        : stdout.includes('OVERHEAT')
        ? 'THERMAL_SHUTDOWN'
        : stdout.includes('panic')
        ? 'KERNEL_PANIC'
        : 'PSTORE_LOG',
      culprit: `${selectedProfile.name} (${res.transport})`,
      logSnippet: stdout || '(Empty /sys/fs/pstore and /data/tombstones output — no panic records present on device)',
      severity: hasCrashSig ? 'CRITICAL' : 'INFO',
    };

    setCrashHistory((prev) => [extractedEvent, ...prev]);
    setSelectedEventIndex(0);
    onLogTelemetry?.('success', `Extracted live crash blackbox output via ${res.transport} (${res.latencyMs}ms)`);
  };

  const handleImportLocalDump = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const hasCrit = /SIGSEGV|SIGABRT|panic|fatal/i.test(text);
      setCrashHistory((prev) => [
        {
          timestamp: new Date().toISOString(),
          type: 'LOCAL_IMPORT',
          culprit: file.name,
          logSnippet: text.slice(0, 12000),
          severity: hasCrit ? 'CRITICAL' : 'INFO',
        },
        ...prev,
      ]);
      setSelectedEventIndex(0);
      setExtractError(null);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const selectedEvent = crashHistory[selectedEventIndex] || null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">

        {/* Header */}
        <div className="p-6 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center">
              <Bug className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-rose-50 text-rose-700 border border-rose-200">
                  Kernel Crash Blackbox
                </span>
                <span className="text-xs text-slate-500 font-mono">PSTORE &amp; RAMOOPS Forensic Inspector</span>
              </div>
              <h2 className="text-xl font-bold tracking-tight mt-0.5 text-slate-900">
                Android Crash, Tombstone &amp; Kernel Panic Analyzer
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.log,.ramoops,.tombstone"
              onChange={handleImportLocalDump}
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Log</span>
            </button>
            <button
              onClick={handleExtractLogs}
              disabled={isExtracting}
              className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isExtracting ? 'animate-spin' : ''}`} />
              <span>{isExtracting ? 'Dumping PSTORE...' : 'Extract Live RAMOOPS'}</span>
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 bg-white">
          {extractError && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{extractError}</span>
            </div>
          )}

          {crashHistory.length === 0 ? (
            <div className="p-8 rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-center space-y-2">
              <ShieldCheck className="w-8 h-8 text-slate-400 mx-auto" />
              <h3 className="text-sm font-bold text-slate-900">No Crash Logs Extracted Yet</h3>
              <p className="text-xs text-slate-600 max-w-lg mx-auto">
                Connect a physical Android device via WebUSB ADB or Host Companion and click <strong>Extract Live RAMOOPS</strong>, or import a local tombstone/pstore file for inspection.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* Event List */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase font-mono block">
                  Captured Records ({crashHistory.length})
                </label>
                <div className="space-y-1.5">
                  {crashHistory.map((ev, idx) => (
                    <button
                      key={idx}
                      onClick={() => setSelectedEventIndex(idx)}
                      className={`w-full text-left p-3 rounded-2xl border transition cursor-pointer text-xs ${
                        selectedEventIndex === idx
                          ? 'bg-rose-50 border-rose-300 text-slate-900 ring-1 ring-rose-300'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[11px] font-mono">{ev.type}</span>
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase ${
                          ev.severity === 'CRITICAL'
                            ? 'bg-rose-100 text-rose-800'
                            : ev.severity === 'WARN'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {ev.severity}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-600 mt-1 truncate">{ev.culprit}</div>
                      <div className="text-[9px] font-mono text-slate-500 mt-0.5">{ev.timestamp}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Log Detail Viewer */}
              {selectedEvent && (
                <div className="md:col-span-2 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-slate-600 font-bold uppercase">
                      Log Output: {selectedEvent.type}
                    </span>
                    <button
                      onClick={() => handleCopy(selectedEvent.logSnippet, 'log')}
                      className="px-2.5 py-1 rounded bg-slate-100 border border-slate-200 hover:bg-slate-200 text-slate-800 text-[11px] font-mono flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'log' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedKey === 'log' ? 'Copied' : 'Copy Log'}</span>
                    </button>
                  </div>

                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 font-mono text-[11px] text-slate-800 max-h-72 overflow-y-auto leading-relaxed select-all">
                    <pre className="whitespace-pre-wrap">{selectedEvent.logSnippet}</pre>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-[11px] text-slate-500 font-mono">
            Direct PSTORE &amp; ramoops persistent crash inspector
          </div>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 cursor-pointer"
          >
            Close
          </button>
        </div>

      </div>
    </div>
  );
};
