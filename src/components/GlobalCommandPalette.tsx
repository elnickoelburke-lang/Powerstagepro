/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  CornerDownLeft,
  X,
  ArrowRight,
  Terminal,
  ShieldCheck,
  Building2,
  Code2,
  QrCode,
  Layers,
} from 'lucide-react';
import { WORKSPACE_GROUPS } from '../constants/workspaceCatalog';
import type { TabKey } from './TopNav';
import { unifiedConsoleBridge } from '../utils/unifiedConsoleBridge';

export interface CommandPaletteActionItem {
  id: string;
  label: string;
  subtitle: string;
  section: 'Quick Actions' | 'Workbenches' | 'Safe Diagnostics';
  keywords: string;
  onSelect: () => void;
}

interface GlobalCommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateTab: (tab: TabKey) => void;
  onOpenVerifyCert: () => void;
  onOpenApiStudio: () => void;
  onOpenCommercialHub: () => void;
  onOpenCommandBus: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    message: string,
    command?: string
  ) => void;
}

export const GlobalCommandPalette: React.FC<GlobalCommandPaletteProps> = ({
  isOpen,
  onClose,
  onNavigateTab,
  onOpenVerifyCert,
  onOpenApiStudio,
  onOpenCommercialHub,
  onOpenCommandBus,
  onLogTelemetry,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const allItems = useMemo<CommandPaletteActionItem[]>(() => {
    const quickActions: CommandPaletteActionItem[] = [
      {
        id: 'qa-all-tools',
        label: 'All Tools Directory (Every Workbench & Utility)',
        subtitle: 'Browse and search every single workbench, protocol, modal dialog, and quick action in one place',
        section: 'Quick Actions',
        keywords: 'all tools menu hub directory catalog index features every tool',
        onSelect: () => onNavigateTab('all-features'),
      },
      {
        id: 'qa-resource-arbitration',
        label: 'URAL v1.0 & Central Application Brain (CAB)',
        subtitle:
          'Independent Unified Resource Arbitration Layer (8 capabilities, v1.0 contract) & Central Application Brain orchestrator',
        section: 'Quick Actions',
        keywords:
          'ural cab central application brain arbitration layer nexus control omni strata semantlink device adapters contract conflict',
        onSelect: () => onNavigateTab('resource-arbitration'),
      },
      {
        id: 'qa-resource-arbitration',
        label: 'URAL v1.0 & Central Application Brain (CAB)',
        subtitle:
          'Independent Unified Resource Arbitration Layer (8 capabilities, v1.0 contract) & Central Application Brain orchestrator',
        section: 'Quick Actions',
        keywords:
          'ural cab central application brain arbitration layer nexus control omni strata semantlink device adapters contract conflict',
        onSelect: () => onNavigateTab('resource-arbitration'),
      },
      {
        id: 'qa-shop-intake',
        label: '1-Screen Shop Intake-to-Certificate Wizard',
        subtitle: 'Ticket intake, IMEI lock check, live QC probe, signed ECDSA PDF certificate & customer receipt',
        section: 'Quick Actions',
        keywords: 'shop intake wizard ticket receipt imei qc pdf certificate refurb trade-in',
        onSelect: () => onNavigateTab('shop-intake'),
      },
      {
        id: 'qa-storefront-beta',
        label: 'Commercial Storefront & Guided Beta Tester Portal (?beta=1)',
        subtitle: 'Flat per-bench pricing showcase, shareable tester link, and external beta feedback collection',
        section: 'Quick Actions',
        keywords: 'storefront landing pricing beta tester feedback portal invite pilot',
        onSelect: () => window.dispatchEvent(new CustomEvent('powerstage:open-beta-portal')),
      },
      {
        id: 'qa-market-advantage',
        label: 'Market Advantage Suite (IMEI · ADISA PCT · Driver Kits · Flat TCO)',
        subtitle: 'Wholesale IMEI/lock checks, ECDSA-signed ADISA lab dossier, bare-metal USB driver kits & flat-bench savings',
        section: 'Quick Actions',
        keywords: 'imei gsma blacklist fmi icloud adisa pct r2v3 driver kit udev windows macos linux tco pricing',
        onSelect: () => window.dispatchEvent(new CustomEvent('powerstage:open-market-advantage')),
      },
      {
        id: 'qa-fleet-hud',
        label: 'Multi-Bench Warehouse Fleet HUD',
        subtitle: 'Live WebSocket multi-station sync, throughput, and webhook automation',
        section: 'Quick Actions',
        keywords: 'fleet warehouse benches live websocket webhooks shift pdf',
        onSelect: () => onNavigateTab('warehouse-hud'),
      },
      {
        id: 'qa-verify-cert',
        label: 'Verify Compliance Certificate (ECDSA P-256)',
        subtitle: 'Open the public QR & certificate ID verification portal',
        section: 'Quick Actions',
        keywords: 'verify certificate qr ecdsa nist compliance proof',
        onSelect: () => onOpenVerifyCert(),
      },
      {
        id: 'qa-api-studio',
        label: 'PowerStage Programmatic API v1 Studio',
        subtitle: 'Test server REST endpoints, safety classifier, recovery API & browser SDK',
        section: 'Quick Actions',
        keywords: 'api rest sdk contract safety recovery endpoints studio',
        onSelect: () => onOpenApiStudio(),
      },
      {
        id: 'qa-commercial-hub',
        label: 'Commercial Launch, Signed Certificates & Evidence Packs',
        subtitle: 'Sign NIST wipe certificates, export Compliance Evidence Packs, and QA sign-offs',
        section: 'Quick Actions',
        keywords: 'commercial launch compliance evidence pack pdf signoff billing',
        onSelect: () => onOpenCommercialHub(),
      },
      {
        id: 'qa-dual-plane',
        label: 'Dual-Plane Command Bar',
        subtitle: 'Dispatch safe or gated ADB, Fastboot, Host, or Companion commands',
        section: 'Quick Actions',
        keywords: 'command bar adb fastboot shell terminal bus',
        onSelect: () => onOpenCommandBus(),
      },
    ];

    const diagnostics: CommandPaletteActionItem[] = [
      {
        id: 'diag-adb-devices',
        label: 'Run Safe Probe: adb devices -l',
        subtitle: 'Enumerate connected Android USB/wireless endpoints via active bridge',
        section: 'Safe Diagnostics',
        keywords: 'adb devices list usb probe diagnostic',
        onSelect: () => {
          void unifiedConsoleBridge
            .executeCommand('adb devices -l', {
              preferredPlane: 'host',
              sourceLabel: 'CommandPalette',
            })
            .then((res) => {
              onLogTelemetry?.(
                res.ok ? 'success' : 'warn',
                res.ok
                  ? `adb devices -l completed (${res.plane})`
                  : res.output || 'No bridge connected for adb devices -l',
                'adb devices -l'
              );
            });
        },
      },
      {
        id: 'diag-build-prop',
        label: 'Run Safe Probe: getprop ro.build.version.release',
        subtitle: 'Read target Android OS build version over active hardware channel',
        section: 'Safe Diagnostics',
        keywords: 'getprop android version build fingerprint diagnostic',
        onSelect: () => {
          void unifiedConsoleBridge
            .executeCommand('getprop ro.build.version.release', {
              preferredPlane: 'auto',
              sourceLabel: 'CommandPalette',
            })
            .then((res) => {
              onLogTelemetry?.(
                res.ok ? 'success' : 'warn',
                res.ok
                  ? `Target Android release: ${(res.output || '').trim() || 'ok'}`
                  : res.output || 'Connect a device to read OS release',
                'getprop ro.build.version.release'
              );
            });
        },
      },
      {
        id: 'diag-fastboot-devices',
        label: 'Run Safe Probe: fastboot devices',
        subtitle: 'Check for handsets currently waiting in bootloader / fastboot mode',
        section: 'Safe Diagnostics',
        keywords: 'fastboot bootloader devices check diagnostic',
        onSelect: () => {
          void unifiedConsoleBridge
            .executeCommand('fastboot devices', {
              preferredPlane: 'host',
              sourceLabel: 'CommandPalette',
            })
            .then((res) => {
              onLogTelemetry?.(
                res.ok ? 'success' : 'warn',
                res.ok
                  ? `fastboot devices completed (${res.plane})`
                  : res.output || 'No Fastboot endpoint reachable',
                'fastboot devices'
              );
            });
        },
      },
    ];

    const seenTabs = new Set<string>(['warehouse-hud']);
    const workbenches: CommandPaletteActionItem[] = [];
    for (const group of WORKSPACE_GROUPS) {
      for (const subGroup of group.subGroups) {
        for (const tool of subGroup.tools) {
          if (seenTabs.has(tool.id)) continue;
          seenTabs.add(tool.id);
          workbenches.push({
            id: `tab-${tool.id}`,
            label: tool.label,
            subtitle: `${group.title} · ${tool.description}`,
            section: 'Workbenches',
            keywords: `${tool.id} ${tool.label} ${group.title} ${tool.description} ${tool.keywords.join(' ')}`.toLowerCase(),
            onSelect: () => onNavigateTab(tool.id as TabKey),
          });
        }
      }
    }

    return [...quickActions, ...diagnostics, ...workbenches];
  }, [onNavigateTab, onOpenVerifyCert, onOpenApiStudio, onOpenCommercialHub, onOpenCommandBus, onLogTelemetry]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 14);
    const terms = q.split(/\s+/).filter(Boolean);
    return allItems
      .filter((item) => {
        const hay = `${item.label} ${item.subtitle} ${item.keywords}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 18);
  }, [allItems, query]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        const selected = filtered[activeIndex];
        onClose();
        selected.onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, filtered, activeIndex, onClose]);

  if (!isOpen) return null;

  const getIcon = (item: CommandPaletteActionItem) => {
    if (item.id === 'qa-fleet-hud') return <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
    if (item.id === 'qa-verify-cert') return <QrCode className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    if (item.id === 'qa-api-studio') return <Code2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
    if (item.id === 'qa-commercial-hub') return <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    if (item.section === 'Safe Diagnostics') return <Terminal className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
    return <Layers className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />;
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center pt-[10vh] px-4 bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Global Command Palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to workbench, run safe diagnostic, verify certificate, or open APIs..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[56vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-900">
          {filtered.length === 0 ? (
            <div className="px-6 py-10 text-center space-y-1">
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No matching workbenches or actions
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Try searching for &ldquo;fleet&rdquo;, &ldquo;fastboot&rdquo;, &ldquo;certificate&rdquo;, &ldquo;api&rdquo;, or &ldquo;adb&rdquo;.
              </p>
            </div>
          ) : (
            filtered.map((item, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onClose();
                    item.onSelect();
                  }}
                  className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-blue-50/80 dark:bg-blue-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {getIcon(item)}
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.label}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {item.section} · {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <ArrowRight
                    className={`w-4 h-4 shrink-0 transition-opacity ${
                      isSelected ? 'opacity-100 text-blue-600 dark:text-blue-400' : 'opacity-0'
                    }`}
                  />
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono">
          <span>↑↓ Navigate · Enter Open · Esc Close</span>
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft className="w-3 h-3" />
            Ctrl+K / ⌘K
          </span>
        </div>
      </div>
    </div>
  );
};
