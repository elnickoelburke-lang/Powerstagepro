/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Sparkles, X, Terminal, Copy, FileText, Play } from 'lucide-react';

interface AiCrashDiagnosticianModalProps {
  isOpen: boolean;
  onClose: () => void;
  onExecuteAdbCommand?: (command: string) => void;
}

interface TriageResult {
  faultSummary: string;
  faultSignal: string;
  faultingBinary: string;
  severity: 'CRITICAL_BOOTLOOP' | 'HIGH_SYSTEM_HALT' | 'MEDIUM_APP_CRASH' | 'LOW_POLICY_DENIAL';
  rootCauseAnalysis: string;
  recommendedAdbCommands: string[];
  remediationStrategy: string;
  selinuxFixRule?: string;
}

const SAMPLE_CRASH_DUMPS = [
  {
    title: 'Kernel Tombstone: SIGSEGV in libart.so (ART Null Pointer)',
    dump: `*** *** *** *** *** *** *** *** *** *** *** *** *** *** *** ***
Build fingerprint: 'google/husky/husky:15/AP3A.241005.015/12423377:user/release-keys'
Revision: 'MP1.0'
ABI: 'arm64'
Timestamp: 2026-11-07 06:12:44.819203110-0800
Process uptime: 14s
Cmdline: system_server
pid: 1482, tid: 1530, name: Binder:1482_3  >>> system_server <<<
uid: 1000
signal 11 (SIGSEGV), code 1 (SEGV_MAPERR), fault addr 0x0000000000000028
Cause: null pointer dereference
    x0  0000000000000000  x1  00000078b401d8e0  x2  00000078b401d900  x3  0000000000000004
    sp  00000078a0050720  lr  0000007b22a0142c  pc  0000007b22989b50
backtrace:
      #00 pc 0000000000489b50  /apex/com.android.art/lib64/libart.so (art::ClassLinker::FindClass+128)`,
  },
  {
    title: 'SELinux Policy Block: AVC Denial on Battery Sysfs',
    dump: `type=1400 audit(1762512800.124:948): avc: denied { read } for pid=1892 comm="system_server" name="capacity" dev="sysfs" ino=48911 scontext=u:r:system_server:s0 tcontext=u:object_r:sysfs_batteryinfo:s0 tclass=file permissive=0`,
  },
  {
    title: 'Native Abort: SIGABRT in SurfaceFlinger Display HAL',
    dump: `pid: 890, tid: 914, name: SurfaceFlinger  >>> /system/bin/surfaceflinger <<<
signal 6 (SIGABRT), code -1 (SI_QUEUE)
Abort message: '[HWC2] getDisplayCapabilities failed for display 0: BAD_PARAMETER (-4)'`,
  },
];

export const AiCrashDiagnosticianModal: React.FC<AiCrashDiagnosticianModalProps> = ({
  isOpen,
  onClose,
  onExecuteAdbCommand,
}) => {
  const [inputDump, setInputDump] = useState(SAMPLE_CRASH_DUMPS[0].dump);
  const [selectedEngine, setSelectedEngine] = useState<'gpt-4o' | 'gpt-4o-mini' | 'gemini-4-hydrogen'>('gpt-4o');
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<TriageResult | null>(null);
  const [triagedSource, setTriagedSource] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  if (!isOpen) return null;

  const isOpenAi = selectedEngine.startsWith('gpt-');

  const handleRunTriage = async () => {
    if (!inputDump.trim()) return;
    setIsLoading(true);
    setErrorMsg(null);

    try {
      const response = await fetch('/api/ai/triage-crash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawDump: inputDump,
          provider: isOpenAi ? 'openai' : 'gemini',
          requestedModel: selectedEngine,
          deviceContext: {
            model: 'Connected Silicon',
            androidVersion: 'Android 15 / 16',
            bootState: 'bootloop_tombstone',
          },
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || `Triage request failed with HTTP status ${response.status}`);
      }

      if (data.result) {
        setResult(data.result);
        setTriagedSource(data.source || selectedEngine);
      } else {
        throw new Error('No analysis data received from backend');
      }
    } catch (err: any) {
      console.error('Triage failed:', err);
      setErrorMsg(err.message || 'Failed to triage crash dump');
    } finally {
      setIsLoading(false);
    }
  };

  const copyCommand = (cmd: string) => {
    navigator.clipboard.writeText(cmd);
    setCopiedCmd(cmd);
    setTimeout(() => setCopiedCmd(null), 2000);
  };

  const getSeverityStyle = (sev: string) => {
    switch (sev) {
      case 'CRITICAL_BOOTLOOP':
        return 'bg-rose-50 text-rose-800 border-rose-200';
      case 'HIGH_SYSTEM_HALT':
        return 'bg-amber-50 text-amber-800 border-amber-200';
      case 'MEDIUM_APP_CRASH':
        return 'bg-indigo-50 text-indigo-800 border-indigo-200';
      default:
        return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-3xl rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-tr from-indigo-600 to-purple-600 text-white shadow-xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base tracking-tight text-slate-900">AI Kernel Tombstone &amp; Crash Diagnostician</h3>
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                  {isOpenAi ? 'OpenAI ChatGPT' : 'Google Gemini'}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Automated stack trace symbolizer, memory fault analyzer &amp; remediation generator
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl transition-colors cursor-pointer hover:bg-slate-200/70 text-slate-500 hover:text-slate-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-6 overflow-y-auto bg-white">
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-600">
              Load Sample Tombstone / Crash Signature:
            </span>
            <div className="flex flex-wrap gap-2">
              {SAMPLE_CRASH_DUMPS.map((sample, idx) => (
                <button
                  key={idx}
                  onClick={() => setInputDump(sample.dump)}
                  className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium transition cursor-pointer"
                >
                  {sample.title}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold flex items-center justify-between text-slate-700">
              <span className="flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-blue-600" />
                <span>Raw Tombstone Dump / Logcat Stack Trace:</span>
              </span>
              <span className="text-[10px] font-mono text-slate-500">/data/tombstones/*</span>
            </label>
            <textarea
              value={inputDump}
              onChange={(e) => setInputDump(e.target.value)}
              rows={6}
              placeholder="Paste raw logcat crash trace, SIGSEGV tombstone, or SELinux denial..."
              className="w-full p-3.5 rounded-2xl font-mono text-xs border border-slate-300 bg-slate-50 text-slate-900 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-purple-500/40"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-mono">
                Tokens: ~{Math.round(inputDump.length / 4)}
              </span>
              <select
                value={selectedEngine}
                onChange={(e) => setSelectedEngine(e.target.value as any)}
                className="text-xs font-mono px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 cursor-pointer"
                title="Select AI Engine"
              >
                <option value="gpt-4o">OpenAI ChatGPT (gpt-4o)</option>
                <option value="gpt-4o-mini">OpenAI ChatGPT (gpt-4o-mini)</option>
                <option value="gemini-4-hydrogen">Google Gemini (gemini-4-hydrogen)</option>
              </select>
            </div>
            <button
              onClick={handleRunTriage}
              disabled={isLoading || !inputDump.trim()}
              className="px-5 py-2.5 rounded-xl font-bold text-xs bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition-all cursor-pointer disabled:opacity-50 flex items-center gap-2"
            >
              {isLoading ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Symbolizing &amp; Analyzing...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>{isOpenAi ? 'Diagnose Crash with ChatGPT' : 'Diagnose Crash with Gemini'}</span>
                </>
              )}
            </button>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {errorMsg}
            </div>
          )}

          {result && (
            <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-0.5 text-xs font-bold font-mono rounded-md border ${getSeverityStyle(result.severity)}`}>
                    {result.severity}
                  </span>
                  <span className="text-xs font-bold font-mono text-slate-600">
                    Signal: <span className="text-purple-700 font-semibold">{result.faultSignal}</span>
                  </span>
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  Engine Source: {triagedSource}
                </span>
              </div>

              <div>
                <h4 className="font-bold text-sm tracking-tight mb-1 text-slate-900">
                  {result.faultSummary}
                </h4>
                <p className="text-xs leading-relaxed text-slate-700">
                  {result.rootCauseAnalysis}
                </p>
                <div className="mt-2 text-xs font-mono text-slate-600">
                  Faulting Module: <span className="text-indigo-700">{result.faultingBinary}</span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-purple-50 border border-purple-200 text-xs text-purple-900">
                <span className="font-bold">Remediation Blueprint: </span>
                <span>{result.remediationStrategy}</span>
              </div>

              {result.selinuxFixRule && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">Generated SELinux Policy (`te` allow rule):</span>
                    <button
                      onClick={() => copyCommand(result.selinuxFixRule || '')}
                      className="text-[11px] font-mono text-blue-600 hover:underline cursor-pointer"
                    >
                      Copy Policy
                    </button>
                  </div>
                  <pre className="p-3 rounded-xl bg-white border border-slate-200 font-mono text-xs text-emerald-800 overflow-x-auto">
                    {result.selinuxFixRule}
                  </pre>
                </div>
              )}

              {result.recommendedAdbCommands && result.recommendedAdbCommands.length > 0 && (
                <div className="space-y-2">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-blue-600" />
                    <span>Recommended Recovery ADB / Fastboot Commands:</span>
                  </span>
                  <div className="space-y-1.5">
                    {result.recommendedAdbCommands.map((cmd, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between p-2.5 rounded-xl bg-white font-mono text-xs text-slate-900 border border-slate-200"
                      >
                        <span className="truncate mr-2 text-emerald-700">$ {cmd}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() => copyCommand(cmd)}
                            className="px-2 py-1 rounded-md text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer flex items-center gap-1"
                          >
                            <Copy className="w-3 h-3" />
                            <span>{copiedCmd === cmd ? 'Copied' : 'Copy'}</span>
                          </button>
                          {onExecuteAdbCommand && (
                            <button
                              onClick={() => {
                                onExecuteAdbCommand(cmd);
                                onClose();
                              }}
                              className="px-2 py-1 rounded-md text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white transition cursor-pointer flex items-center gap-1"
                            >
                              <Play className="w-3 h-3" />
                              <span>Execute</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-[11px] text-slate-500">
          <span>Server-side AI Engine · OpenAI ChatGPT &amp; Google Gemini</span>
          <button
            onClick={onClose}
            className="font-medium text-slate-700 hover:underline cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
