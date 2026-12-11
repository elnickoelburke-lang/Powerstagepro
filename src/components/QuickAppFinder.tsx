/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Search,
  X,
  ArrowRight,
  Usb,
  Cpu,
  Smartphone,
  Terminal,
  Sparkles,
  Zap,
  Unlink,
  ShieldAlert,
  Camera,
  Package,
  QrCode,
  Activity,
  Wifi,
  Settings,
} from 'lucide-react';
import { OBJECTIVES, TabKey } from './TopNav';
import { ALLIANCE_SAMPLE_APPS } from '../data/allianceAppDatabase';
import type { StagingIntentRequest } from './GuidedStagingWizardModal';

export interface QuickFinderItem {
  id: string;
  title: string;
  subtitle: string;
  category: 'Workspace App' | 'USB & Hardware' | 'Android Package';
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface QuickAppFinderProps {
  activeTab: TabKey;
  targetPlatform: 'android' | 'ios';
  onSelectTab: (tab: TabKey) => void;
  onOpenWizardIntent: (intent: StagingIntentRequest) => void;
  onOpenSerialBridge: () => void;
  onOpenAppleIos: () => void;
  onOpenItunesUnpair: () => void;
  onOpenCommandBus: () => void;
  onOpenRecoveryTriage: () => void;
  onOpenScanner: () => void;
  onOpenCopilot: () => void;
  onSwapPlatform: (platform: 'android' | 'ios') => void;
  onOpenPackageInManager: (query: string, appId?: string) => void;
  onOpenWebApk?: () => void;
  onOpenConnectionHistory?: () => void;
  onOpenNonAdbDebugEnabler?: () => void;
  compactSidebar?: boolean;
}

export const QuickAppFinder: React.FC<QuickAppFinderProps> = ({
  activeTab,
  targetPlatform,
  onSelectTab,
  onOpenWizardIntent,
  onOpenSerialBridge,
  onOpenAppleIos,
  onOpenItunesUnpair,
  onOpenCommandBus,
  onOpenRecoveryTriage,
  onOpenScanner,
  onOpenCopilot,
  onSwapPlatform,
  onOpenPackageInManager,
  onOpenWebApk,
  onOpenConnectionHistory,
  onOpenNonAdbDebugEnabler,
  compactSidebar = false,
}) => {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const allItems = useMemo<QuickFinderItem[]>(() => {
    const items: QuickFinderItem[] = [];

    // 1. Hardware & USB Quick Actions
    items.push(
      {
        id: 'action-pair-usb',
        title: 'Pair & Stage USB Phone',
        subtitle: 'Direct Chrome WebUSB-C OTG or Local Hub link',
        category: 'USB & Hardware',
        keywords: 'usb otg connect pair phone cable webadb',
        icon: Usb,
        onSelect: () => {
          onSelectTab('staging');
          onOpenWizardIntent({ id: 'pair_usb' });
        },
      },
      {
        id: 'action-alt-usb',
        title: 'Other USB Modes (Serial / MTP / AOA)',
        subtitle: 'Non-ADB USB probe, AT modem COM, MTP GetDeviceInfo, AOA EP0, Fastboot',
        category: 'USB & Hardware',
        keywords: 'usb non adb serial modem mtp ptp aoa accessory fastboot hid rsa fail',
        icon: Cpu,
        onSelect: () => {
          onSelectTab('staging');
          onOpenWizardIntent({ id: 'alt_usb' });
        },
      },
      {
        id: 'action-exit-setup',
        title: 'Exit Setup Wizard -> Open Home Screen',
        subtitle: 'Dismiss Android OOBE setup wizard and launch Home screen',
        category: 'USB & Hardware',
        keywords: 'oobe setup wizard exit skip home screen provision',
        icon: Zap,
        onSelect: () => {
          onSelectTab('staging');
          onOpenWizardIntent({ id: 'exit_setup', autoGrantPermissions: true });
        },
      },
      {
        id: 'action-serial-com',
        title: 'WebSerial COM & AT Modem Bridge',
        subtitle: 'Open physical COM / CDC-ACM / VCOM ports without ADB',
        category: 'USB & Hardware',
        keywords: 'serial uart com modem at command ati imei sahara mtk vcom',
        icon: Terminal,
        onSelect: onOpenSerialBridge,
      },
      {
        id: 'action-ios-hub',
        title: 'Apple iOS Usbmuxd & Lockdown Lab',
        subtitle: 'Inspect iPhone / iPad USB lockdown, activation lock & Sysdiagnose',
        category: 'USB & Hardware',
        keywords: 'apple ios iphone ipad usbmuxd lockdown activation recovery dfu',
        icon: Smartphone,
        onSelect: onOpenAppleIos,
      },
      {
        id: 'action-itunes-unpair',
        title: 'iTunes Unpair & Lockdown Reset',
        subtitle: 'Clear pairing records and trust tokens for iOS devices',
        category: 'USB & Hardware',
        keywords: 'itunes unpair lockdown apple trust ios reset',
        icon: Unlink,
        onSelect: onOpenItunesUnpair,
      },
      {
        id: 'action-direct-inject',
        title: 'Direct Command Bus (Ctrl+K)',
        subtitle: 'Dual-plane command dispatcher across USB ADB, Fastboot, Serial & Host',
        category: 'USB & Hardware',
        keywords: 'command bus direct inject shell adb fastboot terminal',
        icon: Terminal,
        onSelect: onOpenCommandBus,
      },
      {
        id: 'action-frp-triage',
        title: 'FRP & Recovery Triage',
        subtitle: 'Inspect Factory Reset Protection and recovery boot routes',
        category: 'USB & Hardware',
        keywords: 'frp recovery lock boot triage',
        icon: ShieldAlert,
        onSelect: onOpenRecoveryTriage,
      },
      {
        id: 'action-scan-imei',
        title: 'Camera IMEI & Barcode Scanner',
        subtitle: 'Scan device IMEI, serial barcode or GSMA label',
        category: 'USB & Hardware',
        keywords: 'imei barcode qr scanner camera label',
        icon: Camera,
        onSelect: onOpenScanner,
      },
      {
        id: 'action-copilot',
        title: 'AI Copilot Hardware Assistant',
        subtitle: 'Troubleshoot drivers, USB errors and staging workflows',
        category: 'USB & Hardware',
        keywords: 'ai copilot assistant help chat diagnose',
        icon: Sparkles,
        onSelect: onOpenCopilot,
      },
      {
        id: 'action-webapk-link',
        title: 'WebAPK Link, QR Code & Install App',
        subtitle: 'Copy live WebAPK URL, scan QR, install PWA, or download iPad WebClip',
        category: 'USB & Hardware',
        keywords: 'webapk apk link qr install pwa manifest download shortcut',
        icon: QrCode,
        onSelect: () => {
          if (onOpenWebApk) {
            onOpenWebApk();
          } else {
            onSelectTab('zerotouch');
          }
        },
      },
      {
        id: 'action-connection-history',
        title: 'Connection History & Error Diagnostics',
        subtitle: 'Inspect USB / usbmuxd / Host Bridge failures, clear caches & run 1-click fixes',
        category: 'USB & Hardware',
        keywords: 'connection history log error crash usb fail usbmuxd bridge cache',
        icon: Activity,
        onSelect: () => {
          if (onOpenConnectionHistory) {
            onOpenConnectionHistory();
          } else {
            onOpenCommandBus();
          }
        },
      },
      {
        id: 'action-ipad-fast',
        title: 'iPad Fast Provisioning (usbmuxd & .mobileconfig)',
        subtitle: 'Switch to iOS Hub for ideviceinfo bridge & zero-cable iPad Wi-Fi profiles',
        category: 'USB & Hardware',
        keywords: 'ipad ios usbmux usbmuxd mobileconfig provision ideviceinfo pair',
        icon: Smartphone,
        onSelect: () => {
          onSwapPlatform('ios');
          onSelectTab('staging');
        },
      },
      {
        id: 'action-swap-platform',
        title: targetPlatform === 'android' ? 'Switch Target OS to iOS' : 'Switch Target OS to Android',
        subtitle:
          targetPlatform === 'android'
            ? 'Open iOS Staging Hub (usbmuxd & Lockdown)'
            : 'Return to Android Staging Hub (WebUSB & ADB)',
        category: 'USB & Hardware',
        keywords: 'switch swap android ios apple toggle',
        icon: Smartphone,
        onSelect: () => {
          onSwapPlatform(targetPlatform === 'android' ? 'ios' : 'android');
          onSelectTab('staging');
        },
      },
      {
        id: 'action-knox-suite',
        title: 'Samsung Knox Command Suite',
        subtitle: 'Knox Vault probe, Knox Guard (KG), Knox Matrix Trust Chain, KME & E-FOTA',
        category: 'USB & Hardware',
        keywords: 'samsung knox guard matrix kme efota vault dualdar prokiosk odin csc',
        icon: ShieldAlert,
        onSelect: () => onSelectTab('knox-suite'),
      },
      {
        id: 'action-unified-console',
        title: 'Unified Command Console',
        subtitle: 'Single multi-plane console for USB ADB, Host Bridge, Hotspot TCP (9877), Room, Fastboot, iOS & Serial',
        category: 'USB & Hardware',
        keywords: 'unified command console terminal adb host hotspot switchboard fastboot batch',
        icon: Terminal,
        onSelect: () => onSelectTab('command-console'),
      },
      {
        id: 'action-dev-hotspot',
        title: 'sdk.oem · Dev Console & Multi-Vendor APIs',
        subtitle: 'Google Cloud (GCS/KMS/Log/IAM), Android EMM/ZTE, Samsung Knox/AssetLink, Apple ABM/APNs/DDM & Hotspot TCP 9877',
        category: 'USB & Hardware',
        keywords: 'sdk.oem sdk dev tab api google cloud gcp storage kms logging iam android management zte samsung knox assetlink guard kme apple abm asm apns ddm swift kotlin hotspot 9877',
        icon: Wifi,
        onSelect: () => onSelectTab('sdk-oem'),
      },
      {
        id: 'action-non-adb-usb-debug',
        title: 'Enable USB Debugging (No-ADB Protocols)',
        subtitle: 'AOA v2 HID keyboard, CDC-ACM AT modem, Wireless ADB pair, Device Owner DPM & dialer codes',
        category: 'USB & Hardware',
        keywords: 'enable usb debugging non adb aoa hid at modem dialer *#0808# wireless pair dpm',
        icon: Usb,
        onSelect: () => {
          if (onOpenNonAdbDebugEnabler) {
            onOpenNonAdbDebugEnabler();
          } else {
            onSelectTab('switchboard');
          }
        },
      },
      {
        id: 'action-oem-protocols',
        title: 'Google & Samsung Protocols Hub',
        subtitle: 'Fastboot, AOA v1/v2, Fast Pair, Odin/LOKE, Exynos EUB, SAP, MDC, SCP03/11, ACME, IR32 & Matter',
        category: 'USB & Hardware',
        keywords: 'google pixel samsung galaxy fastboot aoa fast pair odin loke pit exynos eub modem at *#0808# sap mdc scp03 scp11 acme knox ir32 infrared smartthings matter zigbee zwave 0x18d1 0x04e8',
        icon: Cpu,
        onSelect: () => onSelectTab('oem-protocols'),
      },
      {
        id: 'action-setup-settings',
        title: 'Setup Exit Settings',
        subtitle: 'Toggle automatic boot setup exit and manage monitored setup wizard packages',
        category: 'USB & Hardware',
        keywords: 'setup exit settings toggle auto dismiss package list monitor accessibility boot oobe',
        icon: Settings,
        onSelect: () => onSelectTab('setup-settings'),
      }
    );

    // 2. All Workspace Tabs / Apps from OBJECTIVES
    for (const obj of OBJECTIVES) {
      for (const sub of obj.subTabs) {
        items.push({
          id: `tab-${sub.id}`,
          title: sub.label,
          subtitle: `${obj.shortLabel} · ${sub.description}`,
          category: 'Workspace App',
          keywords: `${sub.label} ${sub.id} ${sub.badge || ''} ${obj.label} ${sub.description}`.toLowerCase(),
          icon: sub.icon,
          onSelect: () => onSelectTab(sub.id),
        });
      }
    }

    // 3. Installed / Known Android Packages (Alliance App Database)
    for (const app of ALLIANCE_SAMPLE_APPS) {
      items.push({
        id: `pkg-${app.id}`,
        title: app.appName,
        subtitle: `${app.packageName} · ${app.activities.length} activities`,
        category: 'Android Package',
        keywords: `${app.appName} ${app.packageName} ${app.activities.map((a) => a.name).join(' ')}`.toLowerCase(),
        icon: Package,
        onSelect: () => onOpenPackageInManager(app.packageName, app.id),
      });
    }

    return items;
  }, [
    targetPlatform,
    onSelectTab,
    onOpenWizardIntent,
    onOpenSerialBridge,
    onOpenAppleIos,
    onOpenItunesUnpair,
    onOpenCommandBus,
    onOpenRecoveryTriage,
    onOpenScanner,
    onOpenCopilot,
    onSwapPlatform,
    onOpenPackageInManager,
    onOpenWebApk,
    onOpenConnectionHistory,
    onOpenNonAdbDebugEnabler,
  ]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show top quick apps/actions when focused with empty query
      return allItems.slice(0, 8);
    }

    const terms = q.split(/\s+/).filter(Boolean);
    const matches = allItems.filter((item) => {
      const haystack = `${item.title} ${item.subtitle} ${item.category} ${item.keywords}`.toLowerCase();
      return terms.every((t) => haystack.includes(t));
    });

    // Always append a direct Package Manager search fallback for custom package queries
    const results = matches.slice(0, 10);
    results.push({
      id: `pkg-query-${q}`,
      title: `Search "${query.trim()}" in Package Manager`,
      subtitle: 'Filter connected device apps, system packages, activities & services',
      category: 'Android Package',
      keywords: q,
      icon: Package,
      onSelect: () => onOpenPackageInManager(query.trim()),
    });
    return results;
  }, [query, allItems, onOpenPackageInManager]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query, isOpen]);

  // Global "/" shortcut to jump to Quick App Finder when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      e.preventDefault();
      inputRef.current?.focus();
      setIsOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const handleSelectItem = (item: QuickFinderItem) => {
    item.onSelect();
    setIsOpen(false);
    setQuery('');
    inputRef.current?.blur();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setIsOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filteredItems.length ? (prev + 1) % filteredItems.length : 0
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filteredItems.length ? (prev - 1 + filteredItems.length) % filteredItems.length : 0
      );
    } else if (e.key === 'Enter' && filteredItems[highlightedIndex]) {
      e.preventDefault();
      handleSelectItem(filteredItems[highlightedIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      inputRef.current?.blur();
    }
  };

  return (
    <div ref={containerRef} className={`relative w-full ${compactSidebar ? '' : 'max-w-md'}`}>
      <div
        className={`flex items-center gap-2 min-h-[38px] px-3 rounded-xl border bg-white dark:bg-slate-900 transition-all ${
          isOpen
            ? 'border-blue-600 dark:border-blue-500 ring-2 ring-blue-100 dark:ring-blue-950/60'
            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
        }`}
      >
        <Search className={`w-4 h-4 shrink-0 ${isOpen ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'}`} />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-label="Quick app finder"
          value={query}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleInputKeyDown}
          placeholder={compactSidebar ? 'Find modules, USB modes, packages…' : 'Quick app finder — apps, USB modes, tools...'}
          className="w-full min-w-0 bg-transparent text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
        />
        {query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            aria-label="Clear search"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
            /
          </kbd>
        )}
      </div>

      {isOpen && (
        <div
          role="listbox"
          className={`absolute left-0 mt-1.5 z-50 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden max-h-[380px] flex flex-col ${
            compactSidebar ? 'w-[min(360px,calc(100vw-2rem))]' : 'right-0'
          }`}
        >
          <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span>
              {query.trim()
                ? `${filteredItems.length} quick match${filteredItems.length === 1 ? '' : 'es'}`
                : 'Quick Finder'}
            </span>
            <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
              {activeTab}
            </span>
          </div>

          <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {filteredItems.map((item, idx) => {
              const Icon = item.icon;
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => handleSelectItem(item)}
                  className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isHighlighted
                      ? 'bg-blue-50 dark:bg-blue-950/50'
                      : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                        isHighlighted
                          ? 'bg-white dark:bg-slate-800 border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div
                        className={`text-xs font-semibold truncate ${
                          isHighlighted
                            ? 'text-blue-900 dark:text-blue-200'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {item.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.category} · {item.subtitle}
                      </div>
                    </div>
                  </div>

                  <ArrowRight
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isHighlighted ? 'text-blue-600 dark:text-blue-400' : 'text-slate-300 dark:text-slate-600'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
