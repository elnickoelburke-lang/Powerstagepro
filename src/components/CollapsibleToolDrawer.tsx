/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Collapsible Tool Drawer (⌘K / Slide-Over Drawer)
 * Houses all Workbenches, 53 Pop-Up Overlays, 26 Quick Actions, and 7 Frontier Checks
 * cleanly off the main viewport with live search and Easy Guide / Pro Spec toggle.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Play,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { TabKey } from './TopNav';
import {
  CENTRAL_MODAL_DOMAINS,
  searchCentralModalLaunchers,
  type CentralModalActionId,
  type CentralModalDomainId,
} from '../constants/centralUiRegistry';
import { searchWorkspaceTools } from '../constants/workspaceCatalog';
import {
  searchDirectCommandActions,
  type DirectCommandActionMeta,
} from '../constants/directCommandActions';
import { PLAIN_FRONTIER_GUIDES } from '../constants/plainEnglishGuides';
import type { FrontierMilestoneReport } from '../utils/frontierMilestoneEngine';
import {
  isActionEssential,
  isModalEssential,
  isWorkbenchEssential,
  loadWorkspaceComplexityMode,
  saveWorkspaceComplexityMode,
  type WorkspaceComplexityMode,
} from '../utils/workspacePreferences';

export type ToolDrawerSection = 'all' | 'actions' | 'overlays' | 'workbenches' | 'frontier';

export interface CollapsibleToolDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  initialSection?: ToolDrawerSection;
  complexityMode?: WorkspaceComplexityMode;
  onChangeComplexityMode?: (mode: WorkspaceComplexityMode) => void;
  frontierReport?: FrontierMilestoneReport | null;
  onRunFrontierAudit?: () => void;
  onOpenTool: (tab: TabKey) => void;
  onOpenModal: (modalId: CentralModalActionId) => void;
  onExecuteDirectAction: (action: DirectCommandActionMeta) => void;
}

export const CollapsibleToolDrawer: React.FC<CollapsibleToolDrawerProps> = ({
  isOpen,
  onClose,
  initialSection = 'all',
  complexityMode: controlledComplexity,
  onChangeComplexityMode,
  frontierReport = null,
  onRunFrontierAudit,
  onOpenTool,
  onOpenModal,
  onExecuteDirectAction,
}) => {
  const [section, setSection] = useState<ToolDrawerSection>(initialSection);
  const [modalDomain, setModalDomain] = useState<'all' | CentralModalDomainId>('all');
  const [query, setQuery] = useState('');
  const [easyGuide, setEasyGuide] = useState(true);
  const [internalComplexity, setInternalComplexity] = useState<WorkspaceComplexityMode>(() =>
    loadWorkspaceComplexityMode()
  );
  const complexityMode = controlledComplexity ?? internalComplexity;
  const inputRef = useRef<HTMLInputElement | null>(null);

  const setComplexity = (nextMode: WorkspaceComplexityMode) => {
    setInternalComplexity(nextMode);
    saveWorkspaceComplexityMode(nextMode);
    onChangeComplexityMode?.(nextMode);
    if (nextMode === 'simple' && section === 'frontier') {
      setSection('all');
    }
  };

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (complexityMode === 'simple' && section === 'frontier') {
      setSection('all');
    }
  }, [complexityMode, section]);

  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => {
      inputRef.current?.focus();
    }, 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  const rawActions = useMemo(() => searchDirectCommandActions(query), [query]);
  const rawModals = useMemo(
    () => searchCentralModalLaunchers(query, modalDomain),
    [query, modalDomain]
  );
  const rawWorkbenches = useMemo(() => searchWorkspaceTools(query), [query]);
  const rawMilestones = useMemo(() => {
    const entries = Object.entries(PLAIN_FRONTIER_GUIDES);
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(([id, g]) =>
      `${id} ${g.plainTitle} ${g.plainSetback} ${g.plainFix} ${g.howToUse}`
        .toLowerCase()
        .includes(q)
    );
  }, [query]);

  const filteredActions = useMemo(
    () => (complexityMode === 'simple' ? rawActions.filter((a) => isActionEssential(a.id)) : rawActions),
    [rawActions, complexityMode]
  );
  const filteredModals = useMemo(
    () => (complexityMode === 'simple' ? rawModals.filter((m) => isModalEssential(m.id)) : rawModals),
    [rawModals, complexityMode]
  );
  const filteredWorkbenches = useMemo(
    () =>
      complexityMode === 'simple'
        ? rawWorkbenches.filter((t) => isWorkbenchEssential(t.id))
        : rawWorkbenches,
    [rawWorkbenches, complexityMode]
  );
  const filteredMilestones = useMemo(
    () => (complexityMode === 'simple' ? [] : rawMilestones),
    [rawMilestones, complexityMode]
  );

  const hiddenAdvancedCount = useMemo(() => {
    if (complexityMode !== 'simple') return 0;
    return (
      rawActions.length -
      filteredActions.length +
      (rawModals.length - filteredModals.length) +
      (rawWorkbenches.length - filteredWorkbenches.length) +
      rawMilestones.length
    );
  }, [
    complexityMode,
    rawActions.length,
    filteredActions.length,
    rawModals.length,
    filteredModals.length,
    rawWorkbenches.length,
    filteredWorkbenches.length,
    rawMilestones.length,
  ]);

  if (!isOpen) return null;

  const totalMatches =
    filteredActions.length +
    filteredModals.length +
    filteredWorkbenches.length +
    filteredMilestones.length;

  const sectionTabs: Array<{ id: ToolDrawerSection; label: string }> = [
    { id: 'all', label: `All (${totalMatches})` },
    { id: 'actions', label: `Quick Actions (${filteredActions.length})` },
    { id: 'overlays', label: `Pop-Up Tools (${filteredModals.length})` },
    { id: 'workbenches', label: `Workbenches (${filteredWorkbenches.length})` },
    ...(complexityMode === 'advanced'
      ? [{ id: 'frontier' as const, label: `Frontier (${filteredMilestones.length})` }]
      : []),
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="All Tools Drawer">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-Over Panel */}
      <aside className="relative z-10 w-full max-w-2xl h-full bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col text-slate-900 dark:text-slate-100">
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {complexityMode === 'simple' ? 'Essential Tools & Stations' : 'All Compiled Tools & Workbenches'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {totalMatches} {complexityMode === 'simple' ? 'essential tools' : 'total functions'}
              {complexityMode === 'simple' && hiddenAdvancedCount > 0
                ? ` · ${hiddenAdvancedCount} advanced labs hidden`
                : ' · Wired to your local session'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Tool drawer complexity scope"
              className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900"
            >
              <button
                type="button"
                onClick={() => setComplexity('simple')}
                aria-pressed={complexityMode === 'simple'}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  complexityMode === 'simple'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Simple
              </button>
              <button
                type="button"
                onClick={() => setComplexity('advanced')}
                aria-pressed={complexityMode === 'advanced'}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  complexityMode === 'advanced'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Full Lab
              </button>
            </div>
            <button
              type="button"
              onClick={() => setEasyGuide((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{easyGuide ? 'Easy Guide' : 'Pro Spec'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close tools drawer"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search + Segmented Filter */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 space-y-3 shrink-0 bg-slate-50/70 dark:bg-slate-900/40">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder='Search anything (e.g. "file transfer", "wipe", "battery", "samsung")...'
              className="w-full pl-9 pr-16 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Tool drawer categories"
            className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            {sectionTabs.map((tab) => {
              const active = section === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSection(tab.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {(section === 'all' || section === 'overlays') && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setModalDomain('all')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  modalDomain === 'all'
                    ? 'bg-blue-600 text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                All Domains
              </button>
              {CENTRAL_MODAL_DOMAINS.map((dom) => (
                <button
                  key={dom.id}
                  type="button"
                  onClick={() => setModalDomain(dom.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                    modalDomain === dom.id
                      ? 'bg-blue-600 text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  {dom.label}
                </button>
              ))}
            </div>
          )}

          {complexityMode === 'simple' && query.trim().length > 0 && hiddenAdvancedCount > 0 && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 text-xs">
              <span className="text-slate-700 dark:text-slate-200 tabular-nums">
                {hiddenAdvancedCount} additional match{hiddenAdvancedCount === 1 ? '' : 'es'} in Full Hardware Lab
              </span>
              <button
                type="button"
                onClick={() => setComplexity('advanced')}
                className="font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
              >
                Switch to Full Lab
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Results List (Flat Hairline Rows — Zero Nested Card Clutter) */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
          {totalMatches === 0 && (
            <div className="p-10 text-center space-y-2.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                No essential tools matched "{query}"
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {complexityMode === 'simple' && hiddenAdvancedCount > 0
                  ? `${hiddenAdvancedCount} matching specialist tools are in Full Hardware Lab.`
                  : 'Try plain terms like "transfer", "wipe", "battery", "samsung", or "screen".'}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                {complexityMode === 'simple' && hiddenAdvancedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setComplexity('advanced')}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Show {hiddenAdvancedCount} in Full Lab
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setModalDomain('all');
                    setSection('all');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  Reset filters
                </button>
              </div>
            </div>
          )}

          {/* Direct Quick Actions */}
          {(section === 'all' || section === 'actions') && filteredActions.length > 0 && (
            <div className="py-3">
              <div className="px-5 pb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                Direct Quick Actions · {filteredActions.length}
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredActions.map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => {
                      onExecuteDirectAction(act);
                      onClose();
                    }}
                    className="w-full px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900/70 transition-colors flex items-start justify-between gap-4 cursor-pointer group"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>{act.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{act.id}</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                        {act.title}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {easyGuide ? act.plainDetail : act.technicalDetail}
                      </p>
                      {easyGuide && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">How to use:</span>{' '}
                          {act.howToUse}
                        </p>
                      )}
                    </div>
                    <span className="mt-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 group-hover:border-blue-600 group-hover:text-blue-600 dark:group-hover:text-blue-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                      <Play className="w-3 h-3" />
                      <span>Run</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Pop-Up Tool Overlays (53) */}
          {(section === 'all' || section === 'overlays') && filteredModals.length > 0 && (
            <div className="py-3">
              <div className="px-5 pb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                Pop-Up Tool Overlays · {filteredModals.length}
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredModals.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onOpenModal(m.id);
                      onClose();
                    }}
                    className="w-full px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900/70 transition-colors flex items-start justify-between gap-4 cursor-pointer group"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>{m.shortTag}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{m.id}</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                        {m.label}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {easyGuide ? m.plainSummary : m.description}
                      </p>
                      {easyGuide && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">How to use:</span>{' '}
                          {m.howToUse}
                        </p>
                      )}
                    </div>
                    <span className="mt-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 group-hover:border-blue-600 group-hover:text-blue-600 dark:group-hover:text-blue-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                      <span>Open</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Full Workbenches (59) */}
          {(section === 'all' || section === 'workbenches') && filteredWorkbenches.length > 0 && (
            <div className="py-3">
              <div className="px-5 pb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                Full Workbenches · {filteredWorkbenches.length}
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredWorkbenches.map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => {
                      onOpenTool(tool.id);
                      onClose();
                    }}
                    className="w-full px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900/70 transition-colors flex items-start justify-between gap-4 cursor-pointer group"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>{tool.subGroupTitle}</span>
                        <span aria-hidden="true">·</span>
                        <span>{tool.shortTag}</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                        {tool.label}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {easyGuide ? tool.plainSummary : tool.description}
                      </p>
                      {easyGuide && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">How to use:</span>{' '}
                          {tool.howToUse}
                        </p>
                      )}
                    </div>
                    <span className="mt-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 group-hover:border-blue-600 group-hover:text-blue-600 dark:group-hover:text-blue-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                      <span>Launch</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Frontier 7 Milestones */}
          {(section === 'all' || section === 'frontier') && filteredMilestones.length > 0 && (
            <div className="py-3">
              <div className="px-5 pb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Frontier Capability Checks · {filteredMilestones.length}
                </span>
                {onRunFrontierAudit && (
                  <button
                    type="button"
                    onClick={onRunFrontierAudit}
                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Re-run All 7 Checks
                  </button>
                )}
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredMilestones.map(([id, guide]) => {
                  const liveItem = frontierReport?.milestones.find((m) => m.id === id);
                  const acquired = liveItem?.status === 'acquired';
                  return (
                    <div key={id} className="px-5 py-3 flex items-start justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span
                            className={`font-semibold ${
                              acquired
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {acquired ? 'Acquired' : liveItem?.status === 'setback' ? 'Action Needed' : 'Pending Check'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{id}</span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {easyGuide ? guide.plainTitle : liveItem?.title || guide.plainTitle}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {easyGuide ? guide.plainFix : liveItem?.evidence || guide.plainFix}
                        </p>
                        {easyGuide && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">How to use:</span>{' '}
                            {guide.howToUse}
                          </p>
                        )}
                      </div>
                      <ShieldCheck
                        className={`w-4 h-4 shrink-0 mt-1 ${
                          acquired ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                        }`}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
