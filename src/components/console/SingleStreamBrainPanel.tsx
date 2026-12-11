/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Single Stream Central Brain Panel
 *
 * Clean, zero-clutter control surface for the Single Stream Brain:
 *   - Stream posture & health score (tabular-nums)
 *   - 7-layer OSI L1–L7 live matrix strip
 *   - Cross-layer correlated incident cards + 1-click remediation
 *   - Natural-language & multi-plane intent bar wired straight to `singleStreamBrain`
 */

import React, { useEffect, useState } from 'react';
import {
  Activity,
  Brain,
  CheckCircle2,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  singleStreamBrain,
  type BrainActionId,
  type SingleStreamBrainSnapshot,
} from '../../utils/singleStreamBrain';

interface SingleStreamBrainPanelProps {
  compact?: boolean;
  onInspectFullStream?: () => void;
}

const INTENT_SUGGESTIONS: Array<{ label: string; query: string }> = [
  { label: 'Diagnose Bottleneck', query: 'why is stream degraded' },
  { label: 'Probe Bridges', query: 'probe' },
  { label: 'DSE Driver Signing', query: 'audit dse driver signing' },
  { label: 'AppCompat .sdb', query: 'audit appcompat sdb shims' },
  { label: 'KnownDLLs Order', query: 'audit knowndlls search order' },
  { label: 'UAC & Auto-Elevate', query: 'audit uac autoelevate' },
];

export const SingleStreamBrainPanel: React.FC<SingleStreamBrainPanelProps> = ({
  compact = false,
  onInspectFullStream,
}) => {
  const [snap, setSnap] = useState<SingleStreamBrainSnapshot>(() =>
    singleStreamBrain.getSnapshot()
  );
  const [intentInput, setIntentInput] = useState('');
  const [runningAction, setRunningAction] = useState<BrainActionId | 'intent' | null>(null);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(!compact);

  useEffect(() => {
    return singleStreamBrain.subscribe(setSnap);
  }, []);

  const handleRunAction = async (actionId: BrainActionId) => {
    if (runningAction) return;
    setRunningAction(actionId);
    try {
      const result = await singleStreamBrain.executeAction(actionId);
      setLastFeedback(result);
    } finally {
      setRunningAction(null);
    }
  };

  const handleDispatchIntent = async (rawQuery?: string) => {
    const q = (rawQuery ?? intentInput).trim();
    if (!q || runningAction) return;
    if (!rawQuery) setIntentInput('');
    setRunningAction('intent');
    try {
      const res = await singleStreamBrain.dispatchIntent(q);
      setLastFeedback(`${res.intentLabel} (${res.durationMs}ms): ${res.output.slice(0, 220)}`);
    } finally {
      setRunningAction(null);
    }
  };

  const postureTextClass =
    snap.posture === 'INCIDENT'
      ? 'text-rose-700 dark:text-rose-400'
      : snap.posture === 'DEGRADED'
        ? 'text-amber-700 dark:text-amber-400'
        : snap.posture === 'OPTIMAL'
          ? 'text-emerald-700 dark:text-emerald-400'
          : 'text-slate-600 dark:text-slate-400';

  const activeIncidents = snap.incidents.filter((i) => i.status === 'active');

  return (
    <section
      aria-label="Single Stream Central Brain"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-4 py-3 sm:px-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0">
            <Brain className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Single Stream Central Brain
              </h3>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className={`font-semibold ${postureTextClass}`}>{snap.posture}</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                {snap.healthScore}/100
              </span>
              {snap.p95LatencyMs > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    p95 {snap.p95LatencyMs}ms
                  </span>
                </>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
              {snap.headline}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => singleStreamBrain.setAutoRemediateEnabled(!snap.autoRemediateEnabled)}
            className={`h-8 px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              snap.autoRemediateEnabled
                ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {snap.autoRemediateEnabled ? 'Auto-Heal: Armed' : 'Advisory Mode'}
          </button>

          <button
            type="button"
            onClick={() => void handleRunAction(snap.recommendedAction.actionId)}
            disabled={Boolean(runningAction)}
            className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            {runningAction === snap.recommendedAction.actionId ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>{snap.recommendedAction.label}</span>
          </button>

          {compact && (
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer whitespace-nowrap"
            >
              {showDetails ? 'Hide OSI' : 'Inspect OSI'}
            </button>
          )}

          {onInspectFullStream && (
            <button
              type="button"
              onClick={onInspectFullStream}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer whitespace-nowrap"
            >
              Stream Console
            </button>
          )}
        </div>
      </div>

      {showDetails && (
        <div className="p-4 sm:px-5 space-y-4">
          {/* KPI Strip + OSI L1-L7 Live Matrix */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {snap.osiMatrix.map((layer) => {
              const isRoot = snap.rootBottleneckLayer === layer.layer;
              const statusColor =
                layer.status === 'error'
                  ? 'border-rose-300 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/30'
                  : layer.status === 'warn'
                    ? 'border-amber-300 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/30'
                    : layer.status === 'healthy'
                      ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40';

              return (
                <div
                  key={layer.layer}
                  className={`px-2.5 py-2 rounded-lg border ${statusColor} ${
                    isRoot ? 'ring-1 ring-rose-500/60' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[11px]">
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {layer.code}
                    </span>
                    <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                      {layer.total}
                    </span>
                  </div>
                  <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate mt-0.5">
                    {layer.name}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                    {layer.errorCount + layer.warnCount > 0
                      ? `${layer.errorCount + layer.warnCount} issue`
                      : layer.total > 0
                        ? `${layer.avgDurationMs}ms avg`
                        : 'Idle'}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Active Correlated Incidents */}
          {activeIncidents.length > 0 && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
              <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Correlated Root-Cause Incidents ({activeIncidents.length})
                </span>
                <button
                  type="button"
                  onClick={() => void handleRunAction('MITIGATE_INCIDENTS')}
                  className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  Acknowledge all
                </button>
              </div>
              {activeIncidents.slice(0, 3).map((inc) => (
                <div
                  key={inc.id}
                  className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-rose-700 dark:text-rose-400">
                        L{inc.rootOsiLayer}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {inc.title}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {inc.occurrences}x · {inc.affectedPlanes.join(', ')}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400 leading-snug">
                      {inc.rootCause}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRunAction(inc.recommendedActionId)}
                    disabled={Boolean(runningAction)}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 shrink-0 self-start sm:self-center cursor-pointer whitespace-nowrap"
                  >
                    {inc.recommendedLabel}
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Intent Router Bar */}
          <div className="space-y-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleDispatchIntent();
              }}
              className="flex items-center gap-2"
            >
              <div className="relative flex-1 min-w-0">
                <Activity className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={intentInput}
                  onChange={(e) => setIntentInput(e.target.value)}
                  placeholder="Ask the Brain or route an intent (e.g. why is stream degraded, audit dse driver signing, ps: adb devices)"
                  aria-label="Single Stream Brain intent input"
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={Boolean(runningAction) || !intentInput.trim()}
                className="h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Route</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRunAction('CLEAR_NOISE')}
                title="Clear stream log and reset incidents"
                aria-label="Reset stream and clear noise"
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 flex items-center justify-center cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-1.5">
              {INTENT_SUGGESTIONS.map((item) => (
                <button
                  key={item.query}
                  type="button"
                  onClick={() => void handleDispatchIntent(item.query)}
                  disabled={Boolean(runningAction)}
                  className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap transition-colors"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Latest Brain Verdict / Decision Trace */}
          {(lastFeedback || snap.decisions.length > 0) && (
            <div className="px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-start justify-between gap-3 text-xs">
              <div className="flex items-start gap-2 min-w-0">
                {snap.posture === 'OPTIMAL' || snap.posture === 'STANDBY' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 font-mono text-[11px] text-slate-700 dark:text-slate-300 break-words">
                  {lastFeedback || `${snap.decisions[0].intent} -> ${snap.decisions[0].verdict}`}
                </div>
              </div>
              <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                {snap.eventsLast60s}/min · {snap.noiseSuppressedCount} filtered
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
