/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Persistent Unified Bench, Hub & System Strip
 *
 * Displayed seamlessly inside the active workspace above every bench, console,
 * flasher, hub, and compliance tool so operators keep shared target lock,
 * primary + liaison transport telemetry, quick bench jumping, UMCF rollback,
 * and 1-Click Connect / Reset / Provision everywhere in the app.
 */

import React, { useEffect, useState } from 'react';
import { RotateCcw, Trash2, Zap } from 'lucide-react';
import type { TabKey } from './TopNav';
import {
  unifiedBenchSession,
  type UnifiedBenchSessionSnapshot,
} from '../utils/unifiedBenchSession';
import { unifiedLifecycleTrigger } from '../utils/transportLiaisonLifecycle';
import { sharedUmcfEngine } from '../utils/powerStageUmcfEngine';

export interface UnifiedBenchBarProps {
  activeTab: TabKey;
  isOnHomeScreen: boolean;
  onNavigateTab: (tab: TabKey) => void;
  onOpenConnectElevate: () => void;
  onRollbackState?: () => void;
}

const UNIFIED_BENCH_SHORTCUTS: Array<{ id: TabKey; label: string }> = [
  { id: 'master-menu', label: 'Command Lab' },
  { id: 'it-breakthrough', label: 'IT Core' },
  { id: 'command-console', label: 'Console' },
  { id: 'staging', label: 'Staging' },
  { id: 'bulk', label: '16-Port Batch' },
  { id: 'fastboot', label: 'Flashing' },
  { id: 'zerotouch', label: 'MDM & QR' },
  { id: 'qc', label: '30-Pt QC' },
  { id: 'nist-warroom', label: 'NIST Audit' },
];

export const UnifiedBenchBar: React.FC<UnifiedBenchBarProps> = ({
  activeTab,
  isOnHomeScreen,
  onNavigateTab,
  onOpenConnectElevate,
  onRollbackState,
}) => {
  const [snap, setSnap] = useState<UnifiedBenchSessionSnapshot>(() =>
    unifiedBenchSession.getSnapshot()
  );

  useEffect(() => {
    return unifiedBenchSession.subscribe(setSnap);
  }, []);

  const handleRollback = () => {
    sharedUmcfEngine.rollbackToLastStable();
    onRollbackState?.();
  };

  return (
    <section
      aria-label="Unified Workstation & Bench Bar"
      className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-slate-900 px-4 py-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3"
    >
      {/* Left Zone: Converged Device, Profile & Active Liaison Spine */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs min-w-0">
        <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
          {snap.deviceLabel}
        </span>
        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
        <span className="text-slate-600 dark:text-slate-400 font-mono tabular-nums text-[11px] whitespace-nowrap">
          {snap.liveChannelCount > 0 ? `${snap.primaryChannelLabel} (${snap.liveChannelCount} live)` : 'No Live Transport'}
        </span>
        {snap.recruitedLiaisonChannels.length > 0 && (
          <>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-blue-600 dark:text-blue-400 font-mono text-[11px] whitespace-nowrap">
              Liaison {snap.recruitedLiaisonChannels.join('+')}
            </span>
          </>
        )}
        {snap.isDeviceOwner && (
          <>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-emerald-700 dark:text-emerald-400 font-semibold whitespace-nowrap">
              Device Owner
            </span>
          </>
        )}
        {snap.lastQcGrade && (
          <>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-slate-600 dark:text-slate-300 font-mono tabular-nums text-[11px] whitespace-nowrap">
              QC {snap.lastQcGrade}
            </span>
          </>
        )}
        {snap.lastResetReceipt && (
          <>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-slate-600 dark:text-slate-300 font-mono tabular-nums text-[11px] whitespace-nowrap">
              Reset {snap.lastResetReceipt.sha256.slice(0, 8)}
            </span>
          </>
        )}
      </div>

      {/* Center Zone: Unified Bench & Hub Instant Jumpers */}
      <nav
        aria-label="Unified Workbench Switcher"
        className="inline-flex flex-wrap items-center gap-0.5 p-1 rounded-lg bg-slate-100/80 dark:bg-slate-950/80 border border-slate-200/80 dark:border-slate-800/80"
      >
        {UNIFIED_BENCH_SHORTCUTS.map((item) => {
          const isCurrent = !isOnHomeScreen && activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigateTab(item.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                isCurrent
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Right Zone: Universal 1-Click Pipeline + Rollback (Single Solid Focal CTA) */}
      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {snap.umcfHistoryDepth > 1 && (
          <button
            type="button"
            onClick={handleRollback}
            title="Roll back UMCF-5 state snapshot"
            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Rollback</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => unifiedLifecycleTrigger.openForChannel('auto')}
          className="h-8 px-2.5 rounded-lg border border-rose-300/90 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/30 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:hover:bg-rose-600 dark:hover:border-rose-600 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Reset &amp; Provision</span>
        </button>

        <button
          type="button"
          onClick={onOpenConnectElevate}
          className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Zap className="w-3.5 h-3.5" />
          <span>Connect &amp; Elevate</span>
        </button>
      </div>
    </section>
  );
};
