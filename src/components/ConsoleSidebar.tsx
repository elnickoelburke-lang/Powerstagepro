/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Cable,
  Camera,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  CreditCard,
  Globe,
  Gauge,
  Home,
  Layers,
  LayoutGrid,
  Monitor,
  PanelLeftOpen,
  Play,
  QrCode,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
  Unlink,
  Usb,
  Wifi,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  getObjectiveForTab,
  OBJECTIVES,
  type ObjectiveKey,
  type TabKey,
} from './TopNav';
import { QuickAppFinder } from './QuickAppFinder';
import type { StagingIntentRequest } from './GuidedStagingWizardModal';
import { sharedHostWsClient, type HostWsSnapshot } from '../utils/hostWebSocketClient';
import { sharedSwitchboardRoom, type SwitchboardRoomSnapshot } from '../utils/switchboardRoomClient';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { getSafeNavigatorUsb } from '../utils/universalUsbConnector';
import type { UsbPlatformDetectionResult } from '../utils/usbPlatformDetector';
import {
  getFloorPresetDefinition,
  isObjectiveVisibleInFloorPreset,
  isTabVisibleInFloorPreset,
  type FloorPresetId,
} from '../constants/floorPresets';
import {
  unifiedTransportMesh,
  type UnifiedMeshSnapshot,
} from '../utils/unifiedTransportMesh';

interface ConsoleSidebarProps {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  targetPlatform: 'android' | 'ios';
  onSwapPlatform: (platform: 'android' | 'ios') => void;
  onAutoDetectUsb: () => void;
  isDetectingUsbOs: boolean;
  lastUsbDetection: UsbPlatformDetectionResult | null;
  uiMode: 'operator' | 'engineering';
  onToggleUiMode: (mode: 'operator' | 'engineering') => void;
  hostViewMode: 'desktop' | 'mobile';
  onChangeHostView: (mode: 'desktop' | 'mobile') => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenWizardIntent: (intent: StagingIntentRequest) => void;
  onOpenPackageInManager: (query: string, appId?: string) => void;
  onOpenCopilot: () => void;
  onOpenCommandBus: () => void;
  onOpenSerialBridge: () => void;
  onOpenBootRomLab: () => void;
  onOpenFactoryReset: () => void;
  onOpenVelocityLab: () => void;
  onOpenWindowsDriverFix: () => void;
  onOpenWarehousePolicy: () => void;
  onOpenOemExpansion: () => void;
  onOpenWebApk: () => void;
  onOpenRecoveryTriage: () => void;
  onOpenScanner: () => void;
  onOpenAppleIos: () => void;
  onOpenItunesUnpair: () => void;
  onOpenAdbConflict: () => void;
  onOpenConnectionHistory: () => void;
  onOpenNonAdbDebugEnabler?: () => void;
  onOpenIap: () => void;
  availablePhoneCredits?: number;
  isUnlimitedCredits?: boolean;
  floorPreset?: FloorPresetId;
  onResetFloorPreset?: () => void;
  isOnHomeScreen?: boolean;
  onOpenHome?: () => void;
  isOnMasterMenu?: boolean;
  onOpenMasterMenu?: () => void;
}

const OPERATOR_CORE_ITEMS: Array<{
  id: TabKey;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'master-menu', label: 'Command Lab', subtitle: 'Single-prompt mesh & pipeline', icon: LayoutGrid },
  { id: 'it-breakthrough', label: 'IT Breakthrough Core', subtitle: 'HAL · Drift · ECDSA · Triage', icon: Cpu },
  { id: 'staging', label: 'Staging Bench', subtitle: 'Day-0 OOBE & UEM bridge', icon: Zap },
  { id: 'playbooks', label: 'Stage Playbooks', subtitle: 'Multi-step runner & sync', icon: Play },
  { id: 'warehouse-hud', label: 'Warehouse HUD', subtitle: 'Shift manifest & KPIs', icon: Building2 },
  { id: 'switchboard', label: 'Switchboard & Lab', subtitle: 'Host WS · Agent · QR', icon: Cable },
  { id: 'bulk', label: '16-Port Batch Hub', subtitle: 'Parallel USB matrix', icon: Layers },
  { id: 'mdm', label: 'Multi-UEM Bridge', subtitle: 'Intune · WS1 · SOTI', icon: ServerIconFallback },
  { id: 'zerotouch', label: 'Zero-Touch & QR', subtitle: '6-Tap & WebAPK links', icon: QrCode },
  { id: 'nist', label: 'NIST 800-88 Wipe', subtitle: 'Cryptographic erasure', icon: Trash2 },
  { id: 'unified-adb', label: 'ADB & Shell Hub', subtitle: 'WebUSB & local shell', icon: Terminal },
  { id: 'command-console', label: 'Unified Console', subtitle: 'All planes · Batch · Live', icon: Terminal },
  { id: 'sdk-oem', label: 'sdk.oem · Dev & API', subtitle: 'Google · GCP · Knox · Apple', icon: Code2 },
  { id: 'setup-settings', label: 'Setup Settings', subtitle: 'Auto-exit & packages', icon: Settings },
  { id: 'oem-protocols', label: 'Google & Samsung', subtitle: 'USB · AT · Boot · BLE', icon: Cpu },
  { id: 'knox-suite', label: 'Samsung Knox Suite', subtitle: 'KME · Guard · Matrix', icon: ShieldCheck },
  { id: 'depot-ops', label: 'Enterprise Depot Ops', subtitle: 'High-volume fleet suite', icon: Building2 },
];

function ServerIconFallback({ className }: { className?: string }) {
  return <ShieldCheck className={className} />;
}

export const ConsoleSidebar: React.FC<ConsoleSidebarProps> = ({
  activeTab,
  onSelectTab,
  targetPlatform,
  onSwapPlatform,
  onAutoDetectUsb,
  isDetectingUsbOs,
  lastUsbDetection,
  uiMode,
  onToggleUiMode,
  hostViewMode,
  onChangeHostView,
  isCollapsed,
  onToggleCollapse,
  isMobileOpen,
  onCloseMobile,
  onOpenWizardIntent,
  onOpenPackageInManager,
  onOpenCopilot,
  onOpenCommandBus,
  onOpenSerialBridge,
  onOpenBootRomLab,
  onOpenFactoryReset,
  onOpenVelocityLab,
  onOpenWindowsDriverFix,
  onOpenWarehousePolicy,
  onOpenOemExpansion,
  onOpenWebApk,
  onOpenRecoveryTriage,
  onOpenScanner,
  onOpenAppleIos,
  onOpenItunesUnpair,
  onOpenAdbConflict,
  onOpenConnectionHistory,
  onOpenNonAdbDebugEnabler,
  onOpenIap,
  availablePhoneCredits = 0,
  isUnlimitedCredits = false,
  floorPreset = 'all',
  onResetFloorPreset,
  isOnHomeScreen = false,
  onOpenHome,
  isOnMasterMenu = false,
  onOpenMasterMenu,
}) => {
  const activePresetDef = getFloorPresetDefinition(floorPreset);
  const visibleOperatorItems = OPERATOR_CORE_ITEMS.filter((item) =>
    isTabVisibleInFloorPreset(floorPreset, item.id)
  );
  const visibleObjectives = OBJECTIVES.filter((obj) =>
    isObjectiveVisibleInFloorPreset(floorPreset, obj.key)
  );
  const [hostSnap, setHostSnap] = useState<HostWsSnapshot>(() => sharedHostWsClient.getSnapshot());
  const [roomSnap, setRoomSnap] = useState<SwitchboardRoomSnapshot>(() =>
    sharedSwitchboardRoom.getSnapshot()
  );
  const [usbPaired, setUsbPaired] = useState<boolean>(() => sharedWebUsbAdb.isConnected());
  const [meshSnap, setMeshSnap] = useState<UnifiedMeshSnapshot>(() =>
    unifiedTransportMesh.getSnapshot()
  );
  const [utilitiesOpen, setUtilitiesOpen] = useState<boolean>(false);

  const activeObjectiveKey = getObjectiveForTab(activeTab);
  const [expandedGroups, setExpandedGroups] = useState<Record<ObjectiveKey, boolean>>({
    single: activeObjectiveKey === 'single',
    refurb: activeObjectiveKey === 'refurb',
    flashing: activeObjectiveKey === 'flashing',
    fleet: activeObjectiveKey === 'fleet',
    compliance: activeObjectiveKey === 'compliance',
  });

  useEffect(() => {
    setExpandedGroups((prev) => ({
      ...prev,
      [activeObjectiveKey]: true,
    }));
  }, [activeObjectiveKey]);

  useEffect(() => {
    const unsubHost = sharedHostWsClient.subscribe(setHostSnap);
    const unsubRoom = sharedSwitchboardRoom.subscribe(setRoomSnap);
    const unsubMesh = unifiedTransportMesh.subscribe(setMeshSnap);

    const syncUsb = () => {
      const next = sharedWebUsbAdb.isConnected();
      setUsbPaired((prev) => (prev === next ? prev : next));
    };
    const usb = getSafeNavigatorUsb();
    try {
      usb?.addEventListener?.('connect', syncUsb);
      usb?.addEventListener?.('disconnect', syncUsb);
    } catch {
      // ignore iframe restrictions
    }
    window.addEventListener('focus', syncUsb);
    document.addEventListener('visibilitychange', syncUsb);

    return () => {
      unsubHost();
      unsubRoom();
      unsubMesh();
      window.removeEventListener('focus', syncUsb);
      document.removeEventListener('visibilitychange', syncUsb);
      try {
        usb?.removeEventListener?.('connect', syncUsb);
        usb?.removeEventListener?.('disconnect', syncUsb);
      } catch {
        // ignore
      }
    };
  }, []);

  useEffect(() => {
    if (!isMobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobileOpen, onCloseMobile]);

  const handleNavClick = (tab: TabKey) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const toggleGroup = (key: ObjectiveKey) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const usbLabel = usbPaired ? 'Paired' : 'Standby';
  const bridgeLabel = hostSnap.authenticated
    ? hostSnap.transportMode === 'wss_switchboard_relay'
      ? 'WSS Tunnel'
      : 'Direct WS'
    : 'Standby';
  const roomPeersCount = roomSnap.peers.length;
  const roomLabel = roomSnap.connected ? `${roomPeersCount} peer${roomPeersCount === 1 ? '' : 's'}` : 'Offline';

  const utilityItems: Array<{
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    onClick: () => void;
  }> = [
    { id: 'copilot', label: 'AI Copilot', icon: Sparkles, onClick: onOpenCopilot },
    { id: 'serial', label: 'Serial COM Bridge', icon: Cable, onClick: onOpenSerialBridge },
    { id: 'bootrom', label: 'BootROM Lab', icon: Cpu, onClick: onOpenBootRomLab },
    { id: 'reset', label: 'Factory Reset', icon: RotateCcw, onClick: onOpenFactoryReset },
    { id: 'velocity', label: 'Velocity Lab', icon: Gauge, onClick: onOpenVelocityLab },
    { id: 'winusb', label: 'Linux USB udev', icon: ShieldAlert, onClick: onOpenWindowsDriverFix },
    { id: 'policy', label: '16-Port Policy', icon: Zap, onClick: onOpenWarehousePolicy },
    { id: 'oem', label: 'OEM Registry', icon: Globe, onClick: onOpenOemExpansion },
    { id: 'webapk', label: 'WebAPK & QR', icon: QrCode, onClick: onOpenWebApk },
    { id: 'frp', label: 'FRP Triage', icon: ShieldAlert, onClick: onOpenRecoveryTriage },
    { id: 'scanner', label: 'Scan IMEI', icon: Camera, onClick: onOpenScanner },
    { id: 'ios', label: 'Apple iOS Tools', icon: Smartphone, onClick: onOpenAppleIos },
    { id: 'unpair', label: 'iTunes Unpair', icon: Unlink, onClick: onOpenItunesUnpair },
    { id: 'conflicts', label: 'ADB Conflicts', icon: AlertTriangle, onClick: onOpenAdbConflict },
  ];

  const renderExpandedContent = (isDrawer: boolean) => (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {isDrawer && (
        <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">Console Navigation</span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation drawer"
            className="min-h-[36px] min-w-[36px] p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Context Strip: Target OS + Auto-Detect + Live Transport Status + Quick Finder */}
      <div className="p-3.5 border-b border-slate-200/90 dark:border-slate-800/90 space-y-2.5 shrink-0">
        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label="Target OS"
            className="inline-flex items-center h-8 p-0.5 rounded-lg bg-slate-100/80 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0"
          >
            <button
              type="button"
              onClick={() => onSwapPlatform('android')}
              className={`h-full px-2.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                targetPlatform === 'android'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Android
            </button>
            <button
              type="button"
              onClick={() => onSwapPlatform('ios')}
              className={`h-full px-2.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                targetPlatform === 'ios'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              iOS
            </button>
          </div>

          <button
            type="button"
            onClick={onAutoDetectUsb}
            disabled={isDetectingUsbOs}
            className="flex-1 h-8 min-w-0 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            title="Detect plugged-in USB device OS automatically"
          >
            <Usb className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="truncate">{isDetectingUsbOs ? 'Detecting…' : 'Detect USB'}</span>
          </button>
        </div>

        {lastUsbDetection && lastUsbDetection.platform !== 'unknown' && (
          <div
            className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 truncate"
            title={lastUsbDetection.matchedReason}
          >
            {lastUsbDetection.platform === 'ios' ? 'iOS' : 'Android'} · {lastUsbDetection.deviceLabel}
          </div>
        )}

        {/* Live Unified Mesh Readiness Strip */}
        <button
          type="button"
          onClick={() => (onOpenMasterMenu ? onOpenMasterMenu() : handleNavClick('master-menu'))}
          className="w-full px-3 py-2 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 text-left transition-colors cursor-pointer"
          title="Open Command Lab & Transport Mesh"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold">
            <span className="text-slate-800 dark:text-slate-200 truncate">
              {meshSnap.liveCount > 0 ? meshSnap.primaryLabel : 'Mesh Standby'}
            </span>
            <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400 shrink-0">
              {meshSnap.liveCount}/{meshSnap.totalChannels} live
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>
              Standby {meshSnap.standbyChannelIds.length} · Failovers {meshSnap.failoverCount}
            </span>
            <span
              className={
                usbPaired || hostSnap.authenticated || roomSnap.connected
                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              {usbLabel === 'Paired' || bridgeLabel !== 'Standby' || roomPeersCount > 0 ? 'Armed' : 'Idle'}
            </span>
          </div>
        </button>

        {/* Quick App Finder */}
        <QuickAppFinder
          compactSidebar={true}
          activeTab={activeTab}
          targetPlatform={targetPlatform}
          onSelectTab={(tab) => handleNavClick(tab)}
          onOpenWizardIntent={(intent) => {
            onOpenWizardIntent(intent);
            onCloseMobile();
          }}
          onOpenSerialBridge={() => {
            onOpenSerialBridge();
            onCloseMobile();
          }}
          onOpenAppleIos={() => {
            onOpenAppleIos();
            onCloseMobile();
          }}
          onOpenItunesUnpair={() => {
            onOpenItunesUnpair();
            onCloseMobile();
          }}
          onOpenCommandBus={() => {
            onOpenCommandBus();
            onCloseMobile();
          }}
          onOpenRecoveryTriage={() => {
            onOpenRecoveryTriage();
            onCloseMobile();
          }}
          onOpenScanner={() => {
            onOpenScanner();
            onCloseMobile();
          }}
          onOpenCopilot={() => {
            onOpenCopilot();
            onCloseMobile();
          }}
          onSwapPlatform={onSwapPlatform}
          onOpenPackageInManager={(query, appId) => {
            onOpenPackageInManager(query, appId);
            onCloseMobile();
          }}
          onOpenWebApk={() => {
            onOpenWebApk();
            onCloseMobile();
          }}
          onOpenConnectionHistory={() => {
            onOpenConnectionHistory();
            onCloseMobile();
          }}
          onOpenNonAdbDebugEnabler={() => {
            onOpenNonAdbDebugEnabler?.();
            onCloseMobile();
          }}
        />
      </div>

      {/* Scrollable Navigation Groups */}
      <nav aria-label="Console Modules" className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {onOpenHome && (
          <button
            type="button"
            onClick={() => {
              onOpenHome();
              onCloseMobile();
            }}
            className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center gap-2.5 text-xs font-semibold transition-colors cursor-pointer ${
              isOnHomeScreen
                ? 'bg-blue-600 text-white'
                : 'border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
            }`}
          >
            <Home className={`w-4 h-4 shrink-0 ${isOnHomeScreen ? 'text-white' : 'text-blue-600 dark:text-blue-400'}`} />
            <span className="truncate">Home Screen (5 Groups)</span>
          </button>
        )}

        {floorPreset !== 'all' && (
          <div className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-600 dark:text-slate-400 truncate">
              Preset: <strong className="text-slate-900 dark:text-slate-100">{activePresetDef.shortLabel}</strong>
            </span>
            {onResetFloorPreset && (
              <button
                type="button"
                onClick={onResetFloorPreset}
                className="font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Show All
              </button>
            )}
          </div>
        )}

        {uiMode === 'operator' ? (
          <div className="space-y-1">
            <div className="px-2 pb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
              Operator Console
            </div>
            {visibleOperatorItems.map((item) => {
              const Icon = item.icon;
              const isActive = item.id === 'master-menu' ? isOnMasterMenu || activeTab === 'master-menu' : activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'master-menu' && onOpenMasterMenu) {
                      onOpenMasterMenu();
                      onCloseMobile();
                    } else {
                      handleNavClick(item.id);
                    }
                  }}
                  className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'}`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs truncate">{item.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-normal truncate">
                      {item.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2">
            {visibleObjectives.map((obj) => {
              const ObjIcon = obj.icon;
              const isExpanded = expandedGroups[obj.key];
              const filteredSubTabs = obj.subTabs.filter((s) =>
                isTabVisibleInFloorPreset(floorPreset, s.id)
              );
              const subTabsToRender = filteredSubTabs.length > 0 ? filteredSubTabs : obj.subTabs;
              const hasActiveChild = subTabsToRender.some((s) => s.id === activeTab);
              return (
                <div key={obj.key} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleGroup(obj.key)}
                    className={`w-full px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs font-semibold transition-colors cursor-pointer ${
                      hasActiveChild
                        ? 'text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-900/70 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <ObjIcon
                        className={`w-3.5 h-3.5 shrink-0 ${
                          hasActiveChild ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                        }`}
                      />
                      <span className="truncate">{obj.label}</span>
                    </span>
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {isExpanded && (
                    <div className="pl-3 space-y-0.5 pt-0.5">
                      {subTabsToRender.map((sub) => {
                        const SubIcon = sub.icon;
                        const isActive = activeTab === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => handleNavClick(sub.id)}
                            title={sub.description}
                            className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center gap-2 transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-100 font-medium'
                            }`}
                          >
                            <SubIcon
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                              }`}
                            />
                            <span className="truncate">{sub.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Collapsible Bench & Hardware Utilities */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80">
          <button
            type="button"
            onClick={() => setUtilitiesOpen((v) => !v)}
            className="w-full px-2 py-1.5 rounded-lg flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Wrench className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              <span>Bench &amp; Hardware Tools</span>
            </span>
            {utilitiesOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
          </button>

          {utilitiesOpen && (
            <div className="mt-1 space-y-0.5 pl-2">
              {utilityItems.map((u) => {
                const Icon = u.icon;
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      u.onClick();
                      onCloseMobile();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-100 flex items-center gap-2 cursor-pointer"
                  >
                    <Icon className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                    <span className="truncate">{u.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </nav>

      {/* Pinned Console Density & Layout Footer */}
      <div className="p-3 border-t border-slate-200/90 dark:border-slate-800/90 bg-slate-50/40 dark:bg-slate-950 space-y-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label="Workspace Density Mode"
            className="flex-1 grid grid-cols-2 h-8 p-0.5 rounded-lg bg-slate-100/80 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800"
          >
            <button
              type="button"
              onClick={() => onToggleUiMode('operator')}
              className={`h-full px-2 rounded-md text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                uiMode === 'operator'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Operator
            </button>
            <button
              type="button"
              onClick={() => onToggleUiMode('engineering')}
              className={`h-full px-2 rounded-md text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                uiMode === 'engineering'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Full Suite
            </button>
          </div>

          <div
            role="group"
            aria-label="Screen Layout Switcher"
            className="inline-flex items-center h-8 p-0.5 rounded-lg bg-slate-100/80 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0"
          >
            <button
              type="button"
              onClick={() => onChangeHostView('desktop')}
              title="Desktop layout"
              className={`h-full px-1.5 rounded-md cursor-pointer transition-colors flex items-center justify-center ${
                hostViewMode === 'desktop'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChangeHostView('mobile')}
              title="Mobile thumb layout"
              className={`h-full px-1.5 rounded-md cursor-pointer transition-colors flex items-center justify-center ${
                hostViewMode === 'mobile'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            onOpenIap();
            onCloseMobile();
          }}
          className="w-full h-8 px-2.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-400 flex items-center justify-between cursor-pointer transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
            <span>Console License</span>
          </span>
          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
            {isUnlimitedCredits ? 'Unlimited' : `${availablePhoneCredits} credits`}
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar (Expanded w-64 or Collapsed Rail w-16) */}
      <aside
        aria-label="Console Sidebar"
        className={`hidden lg:flex flex-col shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 sticky top-14 h-[calc(100vh-3.5rem)] transition-all duration-150 ${
          isCollapsed ? 'w-16' : 'w-64'
        }`}
      >
        {isCollapsed ? (
          <div className="flex flex-col items-center justify-between h-full overflow-y-auto py-3 px-2 gap-3">
            <div className="flex flex-col items-center gap-2 w-full">
              <button
                type="button"
                onClick={onToggleCollapse}
                title="Expand sidebar"
                aria-label="Expand sidebar"
                className="w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => onSwapPlatform(targetPlatform === 'android' ? 'ios' : 'android')}
                title={`Target OS: ${targetPlatform === 'ios' ? 'iOS' : 'Android'} (click to switch)`}
                className="w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-blue-600 dark:text-blue-400 text-[10px] font-bold flex items-center justify-center cursor-pointer"
              >
                {targetPlatform === 'ios' ? 'iOS' : 'AND'}
              </button>

              {onOpenHome && (
                <button
                  type="button"
                  onClick={onOpenHome}
                  title="5-Group Home Screen"
                  aria-label="5-Group Home Screen"
                  className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                    isOnHomeScreen
                      ? 'bg-blue-600 text-white'
                      : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-blue-600 dark:text-blue-400'
                  }`}
                >
                  <Home className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => (onOpenMasterMenu ? onOpenMasterMenu() : handleNavClick('master-menu'))}
                title="Central Command UI (All 135 Functions & Foreman)"
                aria-label="Central Command UI"
                className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  isOnMasterMenu || activeTab === 'master-menu'
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-blue-600 dark:text-blue-400'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>

              <div className="w-8 border-t border-slate-200 dark:border-slate-800 my-1" />

              {visibleObjectives.map((obj) => {
                const Icon = obj.icon;
                const isActive = activeObjectiveKey === obj.key;
                return (
                  <button
                    key={obj.key}
                    type="button"
                    onClick={() => handleNavClick(obj.defaultTab)}
                    title={obj.label}
                    className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => handleNavClick('switchboard')}
                title="Switchboard & Field Lab"
                className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  activeTab === 'switchboard'
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Cable className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => handleNavClick('setup-settings')}
                title="Setup Exit Settings"
                className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  activeTab === 'setup-settings'
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Settings className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => handleNavClick('sdk-oem')}
                title="sdk.oem · Dev Console & Multi-Vendor APIs"
                className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  activeTab === 'sdk-oem' || activeTab === 'dev' || activeTab === 'oem-api'
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Code2 className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => handleNavClick('oem-protocols')}
                title="Google & Samsung Protocols"
                className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  activeTab === 'oem-protocols'
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Cpu className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onOpenCopilot}
                title="AI Copilot"
                className="w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onToggleUiMode(uiMode === 'operator' ? 'engineering' : 'operator')
                }
                title={`Mode: ${uiMode === 'operator' ? 'Operator' : 'Full Suite'} (click to toggle)`}
                className="w-10 h-9 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                {uiMode === 'operator' ? 'OPS' : 'ALL'}
              </button>
            </div>
          </div>
        ) : (
          renderExpandedContent(false)
        )}
      </aside>

      {/* Mobile & Tablet Slide-Over Drawer */}
      {isMobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside
            aria-label="Mobile Console Drawer"
            className="relative z-10 w-80 max-w-[85vw] h-full bg-white dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
          >
            {renderExpandedContent(true)}
          </aside>
        </div>
      )}
    </>
  );
};
