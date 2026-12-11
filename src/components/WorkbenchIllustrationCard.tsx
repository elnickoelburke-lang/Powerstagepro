/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  WORKBENCH_ILLUSTRATIONS,
  type WorkbenchIllustrationId,
} from '../constants/workbenchIllustrations';

interface WorkbenchIllustrationCardProps {
  illustrationId: WorkbenchIllustrationId;
  className?: string;
  compact?: boolean;
  showCaption?: boolean;
}

const FallbackIsometricSchematic: React.FC<{ id: WorkbenchIllustrationId }> = ({ id }) => (
  <div className="w-full h-full flex flex-col items-center justify-center p-4 bg-slate-100 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300">
    <svg
      viewBox="0 0 240 120"
      className="w-44 h-24 text-blue-600 dark:text-blue-400"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="16"
        y="24"
        width="64"
        height="72"
        rx="8"
        stroke="currentColor"
        strokeWidth="1.5"
        className="opacity-80"
      />
      <rect
        x="88"
        y="36"
        width="64"
        height="48"
        rx="8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray="4 3"
        className="opacity-70"
      />
      <rect
        x="160"
        y="24"
        width="64"
        height="72"
        rx="8"
        stroke="#059669"
        strokeWidth="1.5"
        className="opacity-85"
      />
      <path
        d="M80 60H88M152 60H160"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <circle cx="48" cy="60" r="8" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="192" cy="60" r="8" stroke="#059669" strokeWidth="1.5" />
    </svg>
    <span className="mt-1 font-mono text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
      {id.replace('_', ' ')} schematic
    </span>
  </div>
);

export const WorkbenchIllustrationCard: React.FC<WorkbenchIllustrationCardProps> = ({
  illustrationId,
  className = '',
  compact = false,
  showCaption = true,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const spec = WORKBENCH_ILLUSTRATIONS[illustrationId];

  return (
    <figure
      className={`group rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 overflow-hidden flex flex-col ${className}`}
    >
      <div
        className={`relative w-full ${spec.aspectClass} overflow-hidden bg-slate-100 dark:bg-slate-900`}
      >
        {!imgFailed ? (
          <img
            src={spec.src}
            alt={spec.alt}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.015] dark:brightness-95 dark:contrast-105"
          />
        ) : (
          <FallbackIsometricSchematic id={illustrationId} />
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-slate-900/5 dark:ring-white/10"
        />
      </div>

      {showCaption && (
        <figcaption
          className={`${
            compact ? 'px-3.5 py-2.5' : 'px-4 py-3'
          } border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-0.5`}
        >
          <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-medium text-blue-600 dark:text-blue-400">
            <span>{spec.eyebrow}</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span className="font-mono text-slate-600 dark:text-slate-400">{spec.title}</span>
          </div>
          {!compact && (
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {spec.caption}
            </p>
          )}
        </figcaption>
      )}
    </figure>
  );
};
