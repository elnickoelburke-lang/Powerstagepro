/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { findGroupForTab, findToolEntry } from '../constants/workspaceCatalog';
import type { TabKey } from './TopNav';

interface CenteredFeatureOverlayProps {
  isOpen: boolean;
  tab: TabKey | null;
  onClose: () => void;
  children: React.ReactNode;
}

export const CenteredFeatureOverlay: React.FC<CenteredFeatureOverlayProps> = ({
  isOpen,
  tab,
  onClose,
  children,
}) => {
  const meta = useMemo(() => {
    if (!tab) return null;
    if (tab === 'all-features') {
      return {
        title: 'All App Features Menu',
        subtitle: 'Secondary Navigation Directory',
        groupTitle: 'Navigation',
      };
    }
    const tool = findToolEntry(tab);
    const group = findGroupForTab(tab);
    return {
      title: tool?.label || tab,
      subtitle: tool?.shortTag || group.title,
      groupTitle: group.shortTitle,
    };
  }, [tab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Yield if a higher-level z-50 dialog is open inside the DOM
        const openDialogs = document.querySelectorAll('[role="dialog"]');
        if (openDialogs.length > 1) return;
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !tab) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={meta?.title || 'Feature Window'}
      className="fixed inset-0 z-[45] flex items-center justify-center p-2 sm:p-5 bg-slate-950/60 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-6xl max-h-[90vh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Clean Breadcrumb Header */}
        <div className="px-4 py-3 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Unified Menu</span>
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span>{meta?.groupTitle}</span>
                <span aria-hidden="true">/</span>
                <span className="truncate">{meta?.subtitle}</span>
              </div>
              <h2 className="font-[family-name:var(--font-display)] text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
                {meta?.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close feature window"
            title="Return to Unified Menu (Esc)"
            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <span className="hidden sm:inline">Close Window</span>
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Station Workbench Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-50/40 dark:bg-slate-950">
          {children}
        </div>
      </div>
    </div>
  );
};
