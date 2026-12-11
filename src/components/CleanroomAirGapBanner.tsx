/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ShieldCheck, Lock, WifiOff, Cpu } from 'lucide-react';

interface CleanroomAirGapBannerProps {
  compact?: boolean;
}

export const CleanroomAirGapBanner: React.FC<CleanroomAirGapBannerProps> = ({ compact = false }) => {
  if (compact) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-mono font-bold">
        <WifiOff className="w-3 h-3 text-blue-600" />
        <span>AIR-GAP LOCAL ENGINE</span>
      </div>
    );
  }

  return (
    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
      <div className="flex items-start sm:items-center gap-3">
        <div className="p-2 rounded-xl bg-white border border-slate-200 text-blue-600 shrink-0">
          <Lock className="w-4 h-4" />
        </div>
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-slate-900">Cleanroom Air-Gapped Hardware &amp; WebCrypto Engine</span>
            <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-mono text-[9px] font-bold uppercase">
              Zero Cloud Upload
            </span>
          </div>
          <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
            All WebUSB ADB/Fastboot streams, SHA-256 bit verification, and SQLite parsing run 100% locally in-memory on this browser workstation. No exhibit binaries or IMEI identifiers leave your bench.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono text-slate-700">
        <span className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 flex items-center gap-1.5 font-semibold shadow-xs">
          <Cpu className="w-3.5 h-3.5 text-slate-600" />
          <span>Local WASM</span>
        </span>
        <span className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 flex items-center gap-1.5 font-semibold shadow-xs">
          <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
          <span>FRE 902(14)</span>
        </span>
      </div>
    </div>
  );
};
