/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Embedded Preview Permissions-Policy & Standalone Launch Bar
 * Informs users immediately when running inside an embedded iframe where direct
 * WebUSB / WebSerial / WebHID / Microphone APIs are restricted by frame policy,
 * with a zero-popup <a target="_blank"> standalone launch and 1-click bridge setup.
 */

import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Laptop,
  ShieldAlert,
  X,
} from 'lucide-react';
import { detectPermissionsPolicySupport } from '../utils/hardwarePolicyGuard';

export interface StandaloneEnvironmentBannerProps {
  onOpenHostSetup?: () => void;
  compact?: boolean;
}

export const StandaloneEnvironmentBanner: React.FC<
  StandaloneEnvironmentBannerProps
> = ({ onOpenHostSetup, compact = false }) => {
  const [dismissed, setDismissed] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const policy = useMemo(() => detectPermissionsPolicySupport(), []);

  if (dismissed || !policy.isEmbedded || policy.restrictedApis.length === 0) {
    return null;
  }

  const handleCopyUrl = async () => {
    if (!policy.standaloneUrl) return;
    try {
      await navigator.clipboard.writeText(policy.standaloneUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard blocked in some embedded frames; user still has <a target="_blank">
    }
  };

  return (
    <div
      role="region"
      aria-label="Embedded Preview Hardware Access Notice"
      className={`rounded-xl border border-amber-200/90 dark:border-amber-900/70 bg-amber-50/75 dark:bg-amber-950/30 text-slate-900 dark:text-slate-100 ${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3'
      } flex flex-col sm:flex-row sm:items-center justify-between gap-3`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="min-w-0 text-xs leading-relaxed">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            Embedded Preview Policy Active
          </span>
          <span className="text-slate-700 dark:text-slate-300">
            {' '}
            — {policy.restrictedApis.join(', ')} {policy.restrictedApis.length === 1 ? 'is' : 'are'} restricted inside this preview iframe. Open in a standalone Chrome tab for direct USB cable access, or use Host Bridge / Switchboard.
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {policy.standaloneUrl && (
          <a
            href={policy.standaloneUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open Standalone Tab</span>
          </a>
        )}
        {policy.standaloneUrl && (
          <button
            type="button"
            onClick={() => void handleCopyUrl()}
            className="h-8 px-2.5 rounded-lg border border-amber-300/80 dark:border-amber-800/80 bg-white dark:bg-slate-900 hover:bg-amber-100/50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            {copiedUrl ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedUrl ? 'Copied URL' : 'Copy URL'}</span>
          </button>
        )}
        {onOpenHostSetup && (
          <button
            type="button"
            onClick={onOpenHostSetup}
            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Laptop className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Bridge Setup</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss hardware policy notice"
          className="h-8 w-8 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-amber-100/70 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
