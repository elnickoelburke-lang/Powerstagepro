/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Workspace Home Hub & Group Sub-Menu Screens.
 * Organizes PowerStage Pro's 50+ workbenches cleanly into 5 Core Groups with
 * dedicated Sub-Menu category screens and live instant search.
 */

import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Cable,
  Cpu,
  FolderOpen,
  Layers,
  Lock,
  Package,
  Search,
  Settings,
  ShieldCheck,
  Terminal,
  Trash2,
  Usb,
  X,
  Zap,
} from 'lucide-react';
import {
  WORKSPACE_GROUPS,
  getGroupDefinition,
  searchWorkspaceTools,
  type WorkspaceGroupId,
  type WorkspaceToolItem,
} from '../constants/workspaceCatalog';
import {
  getFloorPresetDefinition,
  isTabVisibleInFloorPreset,
  type FloorPresetId,
} from '../constants/floorPresets';
import type { TabKey } from './TopNav';

export interface WorkspaceHomeHubProps {
  mode: 'home' | 'group_hub';
  selectedGroupId: WorkspaceGroupId;
  floorPreset: FloorPresetId;
  liveChannelCount: number;
  armedRuleCount: number;
  isConnectionLocked?: boolean;
  lockedChannelLabels?: string[];
  connectedDeviceLabels?: string[];
  onTerminateConnection?: () => void;
  onOpenDevOptionsAdb?: () => void;
  onOpenGroupHub: (groupId: WorkspaceGroupId) => void;
  onOpenTool: (tab: TabKey) => void;
  onBackHome: () => void;
  onResetFloorPreset?: () => void;
}

const GROUP_ICONS: Record<WorkspaceGroupId, React.ComponentType<{ className?: string }>> = {
  connect: Cable,
  stage: Zap,
  hardware: Cpu,
  fleet: Layers,
  compliance: ShieldCheck,
};

export const WorkspaceHomeHub: React.FC<WorkspaceHomeHubProps> = ({
  mode,
  selectedGroupId,
  floorPreset,
  liveChannelCount,
  armedRuleCount,
  isConnectionLocked = false,
  lockedChannelLabels = [],
  connectedDeviceLabels = [],
  onTerminateConnection,
  onOpenDevOptionsAdb,
  onOpenGroupHub,
  onOpenTool,
  onBackHome,
  onResetFloorPreset,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showAllFloorTools, setShowAllFloorTools] = useState<boolean>(false);

  const activePresetDef = getFloorPresetDefinition(floorPreset);
  const currentGroup = getGroupDefinition(selectedGroupId);

  const searchMatches = useMemo(() => {
    if (!searchQuery.trim()) return [];
    return searchWorkspaceTools(searchQuery);
  }, [searchQuery]);

  const filterVisibleTools = (tools: WorkspaceToolItem[]): WorkspaceToolItem[] => {
    if (floorPreset === 'all' || showAllFloorTools) return tools;
    const filtered = tools.filter((t) => isTabVisibleInFloorPreset(floorPreset, t.id));
    return filtered;
  };

  if (mode === 'group_hub') {
    const GroupIcon = GROUP_ICONS[currentGroup.id];
    const filteredSubGroups = currentGroup.subGroups
      .map((sg) => ({
        ...sg,
        visibleTools: filterVisibleTools(sg.tools),
      }))
      .filter((sg) => sg.visibleTools.length > 0);

    return (
      <div className="space-y-6">
        {/* Sub-Menu Header & Group Switcher */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <button
                  type="button"
                  onClick={onBackHome}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Home Screen</span>
                </button>
                <span aria-hidden="true">/</span>
                <span className="font-mono tabular-nums">{currentGroup.indexLabel}</span>
                <span aria-hidden="true">·</span>
                <span>Sub-Menu Hub</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
                <GroupIcon className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>{currentGroup.title}</span>
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {currentGroup.summary}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {floorPreset !== 'all' && (
                <button
                  type="button"
                  onClick={() => setShowAllFloorTools((prev) => !prev)}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                >
                  {showAllFloorTools
                    ? `Filtered: ${activePresetDef.shortLabel}`
                    : `Showing ${activePresetDef.shortLabel} · Show All`}
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenTool(currentGroup.defaultTab)}
                className="min-h-[36px] px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <span>Open Primary Tool</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Fast Sibling Group Switcher */}
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            {WORKSPACE_GROUPS.map((grp) => {
              const active = grp.id === currentGroup.id;
              return (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => onOpenGroupHub(grp.id)}
                  className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                      : 'bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  {grp.indexLabel}. {grp.shortTitle}
                </button>
              );
            })}
          </div>
        </section>

        {/* Sub-Group Cards */}
        {filteredSubGroups.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No tools in "{currentGroup.title}" match the active "{activePresetDef.label}" floor preset.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setShowAllFloorTools(true)}
                className="min-h-[36px] px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                Show All Tools in Group
              </button>
              {onResetFloorPreset && (
                <button
                  type="button"
                  onClick={onResetFloorPreset}
                  className="min-h-[36px] px-4 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  Reset Floor View
                </button>
              )}
            </div>
          </div>
        ) : (
          filteredSubGroups.map((sg) => (
            <section key={sg.id} className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {sg.title}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {sg.description}
                  </p>
                </div>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {sg.visibleTools.length} tools
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {sg.visibleTools.map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => onOpenTool(tool.id)}
                    className="group text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 dark:hover:border-blue-500 transition-colors flex flex-col justify-between gap-3 cursor-pointer"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                          {tool.label}
                        </h3>
                        <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0 mt-0.5 transition-transform group-hover:translate-x-0.5" />
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {tool.shortTag}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {tool.description}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    );
  }

  // HOME SCREEN VIEW: 5 Core Groups + Instant Tool Search
  return (
    <div className="space-y-6">
      {/* Home Command Header + Search */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Device Functions &amp; Settings Menu</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">5 Core Groups</span>
              <span aria-hidden="true">·</span>
              {isConnectionLocked ? (
                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                  <Lock className="w-3 h-3" />
                  <span>
                    Locked: {lockedChannelLabels.join(', ') || `${liveChannelCount} Live`}
                    {connectedDeviceLabels.length > 0 ? ` (${connectedDeviceLabels[0]})` : ''}
                  </span>
                </span>
              ) : (
                <span className="font-mono tabular-nums">{liveChannelCount} Live Bridge{liveChannelCount === 1 ? '' : 's'}</span>
              )}
              {armedRuleCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                    {armedRuleCount} Auto-Rule{armedRuleCount === 1 ? '' : 's'} Armed
                  </span>
                </>
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {isConnectionLocked
                ? 'Connection Locked — Device Functions & Settings'
                : 'Device Functions, Settings & Workspace Groups'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {isConnectionLocked
                ? 'Your connection stays locked until you click Terminate Connection. Pick any device function, ADB/Developer Options workflow, hardware diagnostic, or OS setting below.'
                : 'Select a direct device function or OS setting below, or explore the five organized groups. Floating Back and Home controls stay available on every screen.'}
            </p>
          </div>

          {/* Search Input */}
          <div className="w-full lg:w-80 shrink-0">
            <label htmlFor="workspace-home-search" className="sr-only">
              Search any tool or workflow
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="workspace-home-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tools (Odin, OOBE, Wipe, APN...)"
                className="w-full min-h-[40px] pl-9 pr-9 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Quick Operator Accelerators */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
            Quick Open:
          </span>
          <button
            type="button"
            onClick={() => onOpenTool('master-menu')}
            className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Central UI &amp; Gemini Foreman</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTool('command-console')}
            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Terminal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Console Bridge &amp; Scripts</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTool('staging')}
            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Zap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Staging Hub</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTool('switchboard')}
            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Cable className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Switchboard &amp; QR</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTool('forensic-ufd')}
            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Forensics &amp; .UFD</span>
          </button>
          {isConnectionLocked && onTerminateConnection && (
            <button
              type="button"
              onClick={onTerminateConnection}
              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ml-auto"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Terminate Connection</span>
            </button>
          )}
        </div>
      </section>

      {/* DEVICE FUNCTIONS & SETTINGS QUICK MATRIX (SHOWN ABOVE GROUPS WHEN NOT SEARCHING) */}
      {!searchQuery.trim() && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Device Functions &amp; Settings
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Direct actions for Developer Options, ADB authorization, OOBE setup, OS permissions, hardware QC, and firmware
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                id: 'dev-adb-enabler',
                title: 'Developer Options & ADB Auth',
                tag: 'AOA HID · AT COM · Wireless adb pair · *#0808#',
                desc: 'Toggle Developer Options, enable adb_enabled=1, or pair Wireless Debugging without prior USB ADB.',
                icon: Usb,
                onClick: () =>
                  onOpenDevOptionsAdb ? onOpenDevOptionsAdb() : onOpenTool('switchboard'),
              },
              {
                id: 'staging-oobe',
                title: 'Setup Wizard & OOBE Exit',
                tag: 'Day-0 Provisioning · FRP / Legal Safe',
                desc: 'Skip Setup Wizard screens, mark device provisioned, and launch Home or Kiosk Launcher.',
                icon: Zap,
                onClick: () => onOpenTool('staging'),
              },
              {
                id: 'setup-settings-ctl',
                title: 'Device Settings & Auto-Exit',
                tag: 'Monitored Packages · Boot Guard',
                desc: 'Configure monitored OOBE targets, boot termination rules, and device settings policies.',
                icon: Settings,
                onClick: () => onOpenTool('setup-settings'),
              },
              {
                id: 'app-perms',
                title: 'Apps & OS Permissions (dpm)',
                tag: 'pm grant · appops · Device Owner',
                desc: 'Manage packages, pre-grant CAMERA / LOCATION / WRITE_SECURE_SETTINGS, or enroll Device Owner.',
                icon: Package,
                onClick: () => onOpenTool('appmanager'),
              },
              {
                id: 'qc-diag',
                title: 'Hardware Diagnostics & QC',
                tag: 'Battery · Sensors · Crash · Parts',
                desc: 'Run live hardware triage, battery health checks, and replacement parts validation.',
                icon: Activity,
                onClick: () => onOpenTool('qc'),
              },
              {
                id: 'flash-oem',
                title: 'Odin, Fastboot & EDL Flash',
                tag: 'Bootloader · Partitions · Unbrick',
                desc: 'Inspect bootloader state, switch slots, flash factory images, or trigger Samsung Odin/EDL.',
                icon: Cpu,
                onClick: () => onOpenTool('fastboot'),
              },
              {
                id: 'mdm-uem',
                title: 'Multi-UEM, MDM & Zero-Touch',
                tag: 'Intune · Knox KME · 6-Tap QR',
                desc: 'Enroll fleets into Enterprise MDM or generate Zero-Touch & Samsung Knox QR payloads.',
                icon: ShieldCheck,
                onClick: () => onOpenTool('mdm'),
              },
              {
                id: 'nist-wipe',
                title: 'NIST 800-88 Wipe & Sanitize',
                tag: 'Cryptographic Erase · Audit Receipt',
                desc: 'Execute certified sanitization workflows and generate tamper-evident custody reports.',
                icon: Trash2,
                onClick: () => onOpenTool('nist'),
              },
            ].map((fn) => {
              const FnIcon = fn.icon;
              return (
                <button
                  key={fn.id}
                  type="button"
                  onClick={fn.onClick}
                  className="group text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 dark:hover:border-blue-500 transition-colors flex flex-col justify-between gap-2 cursor-pointer"
                >
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FnIcon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span className="text-xs font-bold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                          {fn.title}
                        </span>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 shrink-0 mt-0.5" />
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {fn.tag}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug line-clamp-2">
                      {fn.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Instant Search Results OR 5 Core Groups Grid */}
      {searchQuery.trim() ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              Search Results ({searchMatches.length})
            </h2>
          </div>
          {searchMatches.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No tools matched "{searchQuery}". Clear the search box to browse all 5 workspace groups.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {searchMatches.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onOpenTool(tool.id)}
                  className="group text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 dark:hover:border-blue-500 transition-colors flex flex-col justify-between gap-2 cursor-pointer"
                >
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                        {tool.label}
                      </span>
                      <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 shrink-0" />
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {tool.subGroupTitle} · {tool.shortTag}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {tool.description}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {WORKSPACE_GROUPS.map((grp) => {
            const Icon = GROUP_ICONS[grp.id];
            const toolTotal = grp.subGroups.reduce((acc, sg) => acc + sg.tools.length, 0);
            return (
              <div
                key={grp.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {grp.indexLabel} · {grp.subGroups.length} Sub-Menus · {toolTotal} Tools
                        </div>
                        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                          {grp.title}
                        </h2>
                      </div>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {grp.summary}
                  </p>

                  {/* Sub-Menu Preview Links */}
                  <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                    {grp.subGroups.map((sg) => (
                      <div
                        key={sg.id}
                        className="flex items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300 py-0.5"
                      >
                        <span className="truncate">{sg.title}</span>
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                          {sg.tools.length}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => onOpenGroupHub(grp.id)}
                    className="flex-1 min-h-[38px] px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                  >
                    <span>Open Sub-Menu</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenTool(grp.defaultTab)}
                    className="min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
                  >
                    Direct Launch
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
};
