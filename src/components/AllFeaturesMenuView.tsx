/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Full Feature Menu Screen (Secondary Navigation Directory)
 * Displays every station, workbench, protocol, and direct utility modal in a single
 * searchable, categorized directory with compact list & detailed card views.
 */

import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  LayoutGrid,
  List,
  Maximize2,
  Minimize2,
  Search,
  Sparkles,
  Terminal,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type { TabKey } from './TopNav';
import {
  ALL_WORKSPACE_TOOLS,
  WORKSPACE_GROUPS,
  type WorkspaceGroupId,
} from '../constants/workspaceCatalog';

export interface QuickModalMenuAction {
  id: string;
  label: string;
  shortTag: string;
  description: string;
  onLaunch: () => void;
}

export interface AllFeaturesMenuViewProps {
  activeTab: TabKey;
  onSelectFeature: (tab: TabKey) => void;
  quickActions: QuickModalMenuAction[];
  onClose?: () => void;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
}

type CategoryFilter = 'all' | 'quick_actions' | WorkspaceGroupId;

export const AllFeaturesMenuView: React.FC<AllFeaturesMenuViewProps> = ({
  activeTab,
  onSelectFeature,
  quickActions,
  onClose,
  isFullScreen = false,
  onToggleFullScreen,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [viewLayout, setViewLayout] = useState<'list' | 'cards'>('list');

  const normalizedQuery = query.trim().toLowerCase();

  const filteredQuickActions = useMemo(() => {
    if (category !== 'all' && category !== 'quick_actions') return [];
    if (!normalizedQuery) return quickActions;
    return quickActions.filter((a) =>
      `${a.label} ${a.shortTag} ${a.description}`.toLowerCase().includes(normalizedQuery)
    );
  }, [category, normalizedQuery, quickActions]);

  const filteredGroups = useMemo(() => {
    if (category === 'quick_actions') return [];
    return WORKSPACE_GROUPS.filter((g) => category === 'all' || g.id === category)
      .map((group) => {
        const subGroups = group.subGroups
          .map((sg) => {
            const tools = sg.tools.filter((tool) => {
              if (!normalizedQuery) return true;
              const haystack = `${tool.label} ${tool.shortTag} ${tool.description} ${tool.plainSummary} ${tool.subGroupTitle} ${tool.keywords.join(' ')}`.toLowerCase();
              return haystack.includes(normalizedQuery);
            });
            return { ...sg, tools };
          })
          .filter((sg) => sg.tools.length > 0);
        return { ...group, subGroups };
      })
      .filter((group) => group.subGroups.length > 0);
  }, [category, normalizedQuery]);

  const totalCatalogCount = ALL_WORKSPACE_TOOLS.length + quickActions.length;
  const visibleCount =
    filteredQuickActions.length +
    filteredGroups.reduce(
      (acc, g) => acc + g.subGroups.reduce((sAcc, sg) => sAcc + sg.tools.length, 0),
      0
    );

  return (
    <div
      className={`w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5 text-slate-900 dark:text-slate-100 ${
        isFullScreen ? 'max-w-none' : 'max-w-6xl'
      }`}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
            <LayoutGrid className="w-4 h-4 shrink-0" />
            <span>Unified Main Menu Directory</span>
          </div>
          <h1 className="font-[family-name:var(--font-display)] text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            All Tools ({totalCatalogCount})
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Every workbench, protocol, hardware utility, modal dialog, and 1-click workflow in PowerStage Pro in one searchable place.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => setViewLayout('list')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                viewLayout === 'list'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>List</span>
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('cards')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                viewLayout === 'cards'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Detailed</span>
            </button>
          </div>
          {onToggleFullScreen && (
            <button
              type="button"
              onClick={onToggleFullScreen}
              title={isFullScreen ? 'Exit Full Screen (Esc)' : 'Expand All Tools to Full Screen'}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                isFullScreen
                  ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
              }`}
            >
              {isFullScreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Exit Full Screen</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Full Screen</span>
                </>
              )}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Overview Hub
            </button>
          )}
        </div>
      </div>

      {/* Search + Category Filter Strip */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search every tool by name, protocol, OEM, or task (e.g. ADB, Knox, QR, Odin, NIST, Termux, Webhook)..."
            aria-label="Search all tools"
            className="w-full h-10 pl-10 pr-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setCategory('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors border ${
              category === 'all'
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            All ({totalCatalogCount})
          </button>
          <button
            type="button"
            onClick={() => setCategory('quick_actions')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors border ${
              category === 'quick_actions'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            Quick Actions ({quickActions.length})
          </button>
          {WORKSPACE_GROUPS.map((g) => {
            const count = g.subGroups.reduce((acc, sg) => acc + sg.tools.length, 0);
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setCategory(g.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors border ${
                  category === g.id
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {g.shortTitle} ({count})
              </button>
            );
          })}
        </div>

        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          Showing <strong className="text-slate-900 dark:text-slate-100">{visibleCount}</strong> of {totalCatalogCount} tools
        </div>
      </div>

      {/* Quick Utility Modals & Direct Workflows */}
      {filteredQuickActions.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Quick Actions &amp; Utility Modals ({filteredQuickActions.length})</span>
            </h2>
          </div>

          {viewLayout === 'list' ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {filteredQuickActions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={act.onLaunch}
                  className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer group"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                        {act.label}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        · {act.shortTag}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {act.description}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0" />
                </button>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredQuickActions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={act.onLaunch}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-400 dark:hover:border-blue-600 text-left space-y-1.5 transition-colors cursor-pointer group"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                      {act.label}
                    </span>
                    <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 shrink-0 mt-0.5" />
                  </div>
                  <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                    {act.shortTag}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {act.description}
                  </p>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Full Categorized App Workbenches & Stations */}
      {filteredGroups.map((group) => {
        const groupToolCount = group.subGroups.reduce((acc, sg) => acc + sg.tools.length, 0);
        return (
          <section key={group.id} className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {group.title}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">{group.summary}</p>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {groupToolCount} tools
              </span>
            </div>

            {group.subGroups.map((sg) => (
              <div key={sg.title} className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Wrench className="w-3 h-3" />
                  <span>{sg.title}</span>
                </div>

                {viewLayout === 'list' ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                    {sg.tools.map((tool) => {
                      const isCurrent = activeTab === tool.id;
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          onClick={() => onSelectFeature(tool.id)}
                          className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer group ${
                            isCurrent
                              ? 'bg-blue-50/70 dark:bg-blue-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                                {tool.label}
                              </span>
                              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                · {tool.shortTag}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {tool.plainSummary || tool.description}
                            </p>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {sg.tools.map((tool) => (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => onSelectFeature(tool.id)}
                        className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-400 dark:hover:border-blue-600 text-left space-y-1.5 transition-colors cursor-pointer group"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                            {tool.label}
                          </span>
                          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 shrink-0 mt-0.5" />
                        </div>
                        <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                          {tool.shortTag}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {tool.plainSummary || tool.description}
                        </p>
                        {tool.howToUse && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
                            {tool.howToUse}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </section>
        );
      })}

      {/* Empty Search State */}
      {visibleCount === 0 && (
        <div className="p-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
          <Terminal className="w-6 h-6 mx-auto text-slate-400" />
          <div className="font-semibold text-sm">No matching tools for &ldquo;{query}&rdquo;</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Try clearing your search or switching back to &ldquo;All&rdquo; categories.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategory('all');
            }}
            className="mt-2 px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Reset Filters</span>
          </button>
        </div>
      )}
    </div>
  );
};
