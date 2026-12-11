/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — First-Run Physical Device Onboarding Checklist
 * Guides technicians & admins through standalone Chrome/PWA launch, fastest physical
 * or Termux/Wireless bridge attach, and automatic locked Device Functions Menu transition.
 */

import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Lock,
  Smartphone,
  Terminal,
  Usb,
  Wifi,
} from 'lucide-react';
import { detectPermissionsPolicySupport } from '../../utils/hardwarePolicyGuard';
import {
  generateHostBridgeNodeScript,
  generateTermuxFindAndRunOneLiner,
  type HostBridgeConfig,
} from '../../utils/dualPlaneCommandBus';
import { downloadBlob } from '../../utils/stagingRecipeExporter';

export interface FirstRunDeviceOnboardingCardProps {
  hostConfig: HostBridgeConfig;
  verifiedChannelCount: number;
  isConnectionLocked: boolean;
  onConnectUsbAdb: () => void;
  onOpenWirelessPair?: () => void;
  onOpenHostDrawer: () => void;
}

export const FirstRunDeviceOnboardingCard: React.FC<
  FirstRunDeviceOnboardingCardProps
> = ({
  hostConfig,
  verifiedChannelCount,
  isConnectionLocked,
  onConnectUsbAdb,
  onOpenWirelessPair,
  onOpenHostDrawer,
}) => {
  const policy = useMemo(() => detectPermissionsPolicySupport(), []);
  const [expanded, setExpanded] = useState<boolean>(
    () => verifiedChannelCount === 0
  );
  const [copiedTermux, setCopiedTermux] = useState(false);

  const termuxOneLiner = useMemo(
    () => generateTermuxFindAndRunOneLiner(hostConfig.token),
    [hostConfig.token]
  );

  const handleCopyTermux = async () => {
    try {
      await navigator.clipboard.writeText(termuxOneLiner);
      setCopiedTermux(true);
      setTimeout(() => setCopiedTermux(false), 1800);
    } catch {
      // Fallback: open host setup drawer where user can manually select & copy
      onOpenHostDrawer();
    }
  };

  const handleDownloadBridge = () => {
    const content = generateHostBridgeNodeScript(hostConfig.token, 8765);
    downloadBlob(content, 'powerstage-host-bridge.mjs', 'text/javascript');
  };

  return (
    <section className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-slate-900 overflow-hidden">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/50 border-b border-slate-200/90 dark:border-slate-800/90">
        <div className="flex items-center gap-2.5 min-w-0">
          <Compass className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
              First-Run Physical Device Onboarding
            </h2>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              {verifiedChannelCount > 0
                ? `${verifiedChannelCount} active channel${verifiedChannelCount === 1 ? '' : 's'} ready${isConnectionLocked ? ' (session locked until termination)' : ''}.`
                : '3-step quickstart: standalone USB access, Termux/PC Bridge, or Wireless ADB.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
        >
          <span>{expanded ? 'Hide Guide' : 'Show Guide'}</span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {expanded && (
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200/80 dark:divide-slate-800/80">
          {/* Step 1: Standalone Chrome / PWA */}
          <div className="p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Step 1 · Browser Access
                </span>
                <Smartphone className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              </div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {policy.isEmbedded
                  ? 'Open Standalone Chrome / PWA'
                  : 'Running in Full Hardware Tab'}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                {policy.isEmbedded
                  ? 'Preview frames block direct USB cable & mic prompts. Open in its own Chrome tab (or Install App) before plugging in hardware.'
                  : 'Direct WebUSB, Microphone, and Camera APIs are active in this standalone Chrome window.'}
              </p>
            </div>
            {policy.standaloneUrl && policy.isEmbedded && (
              <a
                href={policy.standaloneUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Full Tab</span>
              </a>
            )}
          </div>

          {/* Step 2: Connect Cable, Termux, or Wireless */}
          <div className="p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Step 2 · Link Hardware
                </span>
                <Terminal className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              </div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Plug USB OTG, Termux, or Wi-Fi ADB
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Connect directly via USB ADB, or run the zero-dependency Node bridge on your PC/Termux phone with <code className="font-mono">--self-adb</code>.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onConnectUsbAdb}
                className="h-8 px-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Usb className="w-3 h-3" />
                <span>Pair USB ADB</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadBridge}
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Download className="w-3 h-3" />
                <span>Bridge .mjs</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyTermux()}
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                {copiedTermux ? (
                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedTermux ? 'Copied' : 'Termux Cmd'}</span>
              </button>
              {onOpenWirelessPair && (
                <button
                  type="button"
                  onClick={onOpenWirelessPair}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Wifi className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                  <span>Wi-Fi Pair</span>
                </button>
              )}
            </div>
          </div>

          {/* Step 3: Session Lock + Device Functions Menu */}
          <div className="p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Step 3 · Auto-Lock Menu
                </span>
                <Lock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              </div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Locks Until You Terminate
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                As soon as any channel authenticates, PowerStage opens the Device Functions &amp; Settings Menu until you tap Terminate Connection.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenHostDrawer}
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <span>Inspect Local Host Bridge Port (:8765)</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
