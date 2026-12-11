/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Brain,
  ChevronDown,
  ChevronUp,
  Trash2,
} from 'lucide-react';
import type { TelemetryEvent } from '../types';
import {
  unifiedSystemStream,
  type SystemStreamEvent,
} from '../utils/unifiedSystemStream';
import {
  singleStreamBrain,
  type SingleStreamBrainSnapshot,
} from '../utils/singleStreamBrain';

interface FloatingTelemetryCardProps {
  telemetryEvents?: TelemetryEvent[];
  onClearTelemetry?: () => void;
  hasBottomMobileDock?: boolean;
}

interface MergedLogItem {
  id: string;
  timeText: string;
  osiCode: string;
  source: string;
  level: 'info' | 'action' | 'success' | 'warn' | 'error';
  message: string;
  command?: string;
  repeatCount?: number;
}

export const FloatingTelemetryCard: React.FC<FloatingTelemetryCardProps> = ({
  telemetryEvents = [],
  onClearTelemetry,
  hasBottomMobileDock = false,
}) => {
  const [streamEvents, setStreamEvents] = useState<SystemStreamEvent[]>(() =>
    unifiedSystemStream.getEvents()
  );
  const [brainSnap, setBrainSnap] = useState<SingleStreamBrainSnapshot>(() =>
    singleStreamBrain.getSnapshot()
  );
  const [expanded, setExpanded] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'errors'>('all');

  useEffect(() => {
    const unsubStream = unifiedSystemStream.subscribe(setStreamEvents);
    const unsubBrain = singleStreamBrain.subscribe(setBrainSnap);
    return () => {
      unsubStream();
      unsubBrain();
    };
  }, []);

  const mergedItems = useMemo<MergedLogItem[]>(() => {
    const streamMapped: MergedLogItem[] = streamEvents.map((ev) => ({
      id: ev.id,
      timeText: new Date(ev.timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      osiCode: ev.osiCode || 'L7',
      source: `${ev.plane.toUpperCase()} · ${ev.sourceTool}`,
      level: ev.level,
      message: ev.output || ev.action,
      command: ev.command,
      repeatCount: ev.repeatCount,
    }));

    const seenMessages = new Set(streamMapped.map((m) => m.message));
    const fallbackMapped: MergedLogItem[] = telemetryEvents
      .filter((ev) => !seenMessages.has(ev.message))
      .map((ev) => ({
        id: ev.id,
        timeText: ev.timestamp,
        osiCode: 'L7',
        source: ev.source,
        level: ev.level,
        message: ev.message,
        command: ev.command,
      }));

    return [...streamMapped, ...fallbackMapped];
  }, [streamEvents, telemetryEvents]);

  const actionableIssues = useMemo(() => {
    return mergedItems.filter(
      (item) =>
        (item.level === 'error' || item.level === 'warn') &&
        !/standby|unable to reach http:\/\/(127\.0\.0\.1|localhost):(8765|8766)|host companion offline|waiting for handset|prepayment credits/i.test(
          item.message
        )
    );
  }, [mergedItems]);

  const filteredItems = useMemo(() => {
    if (filterMode === 'all') return mergedItems;
    return actionableIssues;
  }, [mergedItems, actionableIssues, filterMode]);

  const activeIssueCount = brainSnap.activeIncidentCount;
  const latestItem = mergedItems[0] || null;

  const postureTextClass =
    brainSnap.posture === 'INCIDENT'
      ? 'text-rose-600 dark:text-rose-400'
      : brainSnap.posture === 'DEGRADED'
        ? 'text-amber-600 dark:text-amber-400'
        : brainSnap.posture === 'OPTIMAL'
          ? 'text-emerald-600 dark:text-emerald-400'
          : 'text-slate-500 dark:text-slate-400';

  const handleClear = () => {
    singleStreamBrain.clearSuppressedStreamNoise();
    onClearTelemetry?.();
  };

  return (
    <aside
      aria-label="Single Stream Live Telemetry"
      className={`fixed right-3 sm:right-4 z-40 transition-all ${
        hasBottomMobileDock ? 'bottom-[74px] sm:bottom-4' : 'bottom-4'
      } ${
        expanded
          ? 'w-[calc(100vw-1.5rem)] sm:w-[420px]'
          : 'w-auto max-w-[calc(100vw-1.5rem)] sm:max-w-[340px]'
      }`}
    >
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md text-slate-900 dark:text-slate-100 shadow-lg overflow-hidden">
        {/* Compact Header / Collapsed Bar */}
        <div className="px-3 py-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer overflow-hidden"
            aria-expanded={expanded}
          >
            <Activity className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-tight">
                <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  Single Stream
                </span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {mergedItems.length}
                </span>
                <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                  ·
                </span>
                <span className={`font-semibold whitespace-nowrap font-mono tabular-nums ${postureTextClass}`}>
                  {brainSnap.posture} {brainSnap.healthScore}
                </span>
                {activeIssueCount > 0 && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400 whitespace-nowrap">
                      {activeIssueCount} {activeIssueCount === 1 ? 'issue' : 'issues'}
                    </span>
                  </>
                )}
              </div>
              {!expanded && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {latestItem ? `${latestItem.osiCode} · ${latestItem.message}` : brainSnap.headline}
                </p>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? 'Collapse telemetry card' : 'Expand telemetry card'}
            className="h-6 w-6 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center cursor-pointer shrink-0"
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Expanded Filter & Clear Bar (separate row prevents mobile header collisions) */}
        {expanded && (
          <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`h-6 px-2 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                  filterMode === 'all'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                All ({mergedItems.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('errors')}
                className={`h-6 px-2 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                  filterMode === 'errors'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Issues{actionableIssues.length > 0 ? ` (${actionableIssues.length})` : ''}
              </button>
            </div>
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear telemetry log"
              title="Clear telemetry log"
              className="h-6 px-2 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          </div>
        )}

        {/* Central Brain Correlated Summary Strip inside Expanded View */}
        {expanded && (
          <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <Brain className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="text-slate-700 dark:text-slate-300 truncate">
                {brainSnap.headline}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void singleStreamBrain.executeAction(brainSnap.recommendedAction.actionId)}
              className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 cursor-pointer whitespace-nowrap"
            >
              {brainSnap.recommendedAction.label}
            </button>
          </div>
        )}

        {/* Expanded Chronological Live Log List (height capped cleanly for mobile dock clearance) */}
        {expanded && (
          <div className="border-t border-slate-200 dark:border-slate-800 max-h-[34vh] sm:max-h-[280px] overflow-y-auto overscroll-contain divide-y divide-slate-200/80 dark:divide-slate-800/80 pb-1">
            {filteredItems.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {filterMode === 'errors'
                  ? 'No active issues or warnings.'
                  : 'No telemetry events recorded yet.'}
              </div>
            ) : (
              filteredItems.slice(0, 50).map((item) => {
                const levelText =
                  item.level === 'error'
                    ? 'text-rose-600 dark:text-rose-400'
                    : item.level === 'warn'
                      ? 'text-amber-600 dark:text-amber-400'
                      : item.level === 'success'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-blue-600 dark:text-blue-400';

                return (
                  <div key={item.id} className="px-3 py-2 space-y-0.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={`font-mono tabular-nums font-semibold ${levelText}`}>
                          {item.osiCode}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-medium text-slate-700 dark:text-slate-300 truncate">
                          {item.source}
                        </span>
                        {item.repeatCount && item.repeatCount > 1 && (
                          <span className="font-mono tabular-nums text-[10px] text-slate-400">
                            ×{item.repeatCount}
                          </span>
                        )}
                      </div>
                      <span className="font-mono tabular-nums text-[10px] text-slate-400 shrink-0">
                        {item.timeText}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 leading-snug break-words">
                      {item.message}
                    </p>
                    {item.command && (
                      <p className="font-mono text-[10px] text-slate-400 dark:text-slate-500 truncate">
                        $ {item.command}
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
