/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Polymerized Single-Screen Command Hub / HUD / Station / Console
 * Fuses every feature, workbench, quick action, 1-click workflow, direct modal launcher,
 * live transport channel deck, Quick Shell, and Single-Stream Telemetry Brain into ONE
 * unified, interconnected viewport screen.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Cpu,
  Home,
  Layers,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Radar,
  Radio,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  ShieldCheck,
  Smartphone,
  Star,
  Sun,
  Terminal,
  Trash2,
  Usb,
  Wifi,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { OEMProfile, TelemetryEvent } from '../types';
import type { TabKey } from './TopNav';
import {
  ALL_WORKSPACE_TOOLS,
  WORKSPACE_GROUPS,
  findGroupForTab,
  findToolEntry,
  type WorkspaceGroupId,
} from '../constants/workspaceCatalog';
import {
  ALL_CENTRAL_MODAL_LAUNCHERS,
  type CentralModalActionId,
  type CentralModalDomainId,
} from '../constants/centralUiRegistry';
import {
  DIRECT_COMMAND_ACTIONS,
  type DirectCommandActionMeta,
} from '../constants/directCommandActions';
import {
  DEFAULT_STARTER_PINS,
  isTileKeyEssential,
  loadPinnedStations,
  loadRecentStations,
  loadWorkspaceComplexityMode,
  recordRecentStation,
  savePinnedStations,
  saveWorkspaceComplexityMode,
  togglePinnedStation,
  type CategoryRowId,
  type WorkspaceComplexityMode,
} from '../utils/workspacePreferences';
import {
  getVerifiedLiveChannels,
  unifiedConsoleBridge,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';
import { unifiedLifecycleTrigger } from '../utils/transportLiaisonLifecycle';
import {
  runUnifiedMasterConvergence,
  type UnifiedPhaseState,
} from '../utils/unifiedMasterOrchestrator';
import { runFrontierMilestoneAudit } from '../utils/frontierMilestoneEngine';
import { geminiForeman } from '../utils/geminiForemanService';
import {
  executeJobWorkflow,
  loadJobWorkflows,
  type JobWorkflowDefinition,
  type JobWorkflowRunReport,
} from '../utils/jobWorkflowEngine';
import type { CommandPlane, DualPlaneCommandResult } from '../utils/dualPlaneCommandBus';
import { sharedHostWsClient } from '../utils/hostWebSocketClient';
import {
  unifiedSystemStream,
  type SystemStreamEvent,
} from '../utils/unifiedSystemStream';
import {
  singleStreamBrain,
  type SingleStreamBrainSnapshot,
} from '../utils/singleStreamBrain';
import {
  buildAppCompatSdbAuditCommand,
  buildDseTestSigningCommand,
  buildLegacyCompatInspectCommand,
  buildWindowsGodModeCommand,
  buildWow64SubsystemAuditCommand,
} from '../utils/windowsHostShortcuts';
import { OsiSevenLayerScannerPrompt } from './OsiSevenLayerScannerPrompt';
import { CommercialLaunchModal, type CommercialTab } from './CommercialLaunchModal';
import { CommercialStorefrontModal } from './CommercialStorefrontModal';
import { WorkshopOperationsModal, type WorkshopOpsTab } from './WorkshopOperationsModal';
import { AllFeaturesMenuView, type QuickModalMenuAction } from './AllFeaturesMenuView';
import {
  classifyHardwareCommand,
  diagnoseHardwareFailure,
  type HardwareCommandRiskAssessment,
  type HardwareRecoveryPlaybook,
} from '../utils/hardwareSafetyGuard';
import { recordDualOperationalAudit } from '../utils/operationalAuditSync';

type QuickShellLane = Extract<CommandPlane, 'powershell' | 'adb' | 'serial' | 'auto'>;
type DockTab = 'shell' | 'stream' | 'channels';
type RailFilterMode = 'all' | 'simple' | 'ready';

const QUICK_SHELL_STORAGE_KEY = 'powerstage_quick_shell_plane_v1';
const COMMERCIAL_PROD_STORAGE_KEY = 'powerstage_commercial_prod_mode_v1';

/**
 * Experimental / R&D lab tools hidden when Commercial Production Mode is active
 * so shop technicians only see verified commercial workflows.
 */
const EXPERIMENTAL_LAB_TOKENS = [
  'it-breakthrough',
  'custom-launcher',
  'velocity',
  'flipper',
  'wifi-defense',
  'bootrom',
  'mtk-brom',
  'dfir',
  'god-mode',
  'god_mode',
  'wow64',
  'dse',
  'appcompat',
  'legacy-compat',
];

function isExperimentalLabNode(node: UnifiedFeatureNode): boolean {
  const hay = `${node.key} ${node.tabId || ''}`.toLowerCase();
  return EXPERIMENTAL_LAB_TOKENS.some((token) => hay.includes(token));
}

function loadCommercialProductionMode(): boolean {
  try {
    return localStorage.getItem(COMMERCIAL_PROD_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * Direct actions that are already bound directly into the HUD bar,
 * a workspace station tab, a 1-click workflow card, or a modal launcher.
 */
const REDUNDANT_DIRECT_ACTION_IDS = new Set<string>([
  'unify_everything',
  'pair_adb_elevate',
  'lifecycle_reset_provision',
  'run_ready_to_use_workflow',
  'open_console_bridge',
  'open_protocol_settings',
  'open_it_breakthrough',
  'open_file_transfer',
  'open_custom_launcher',
  'open_job_workflows',
  'non_adb_debug_enabler',
  'open_elevated_modal',
  'open_hardware_picker',
  'open_copilot',
]);

/**
 * Station tabs that duplicate another fuller station tab (same job under a different name,
 * or sub-tabs of the exact same component). Keeping the fuller unified station for each.
 */
const REDUNDANT_STATION_TAB_IDS = new Set<TabKey>([
  'master-menu',
  'playbooks',     // unified into 'job-workflows' (1-Click Job Workflows)
  'mdm',           // unified into 'mdm-studio' (MDM Policy & Workflow Studio)
  'warehouse-hud', // unified into 'depot-ops' (Enterprise Depot Ops)
  'csc',           // bound sub-tab inside 'hardware' (Hardware Triage, CSC & Debloat)
  'debloat',       // bound sub-tab inside 'hardware' (Hardware Triage, CSC & Debloat)
]);

const BOUND_STATION_TITLES: Partial<Record<TabKey, { title: string; subtitle: string }>> = {
  hardware: {
    title: 'Hardware Triage, CSC & Debloat',
    subtitle: 'Modem Triage · Samsung CSC · Carrier Debloater',
  },
  'mdm-studio': {
    title: 'Enterprise MDM & Policy Studio',
    subtitle: 'Intune / SOTI / AMAPI · .mobileconfig · Workflows',
  },
  'job-workflows': {
    title: '1-Click Job Workflows & Playbooks',
    subtitle: 'Custom Multi-Step Shop Routines & Recipes',
  },
  'depot-ops': {
    title: 'Enterprise Depot & Warehouse HUD',
    subtitle: 'Multi-Bench Throughput · SLA · Kitting',
  },
};

/**
 * Modal launchers that duplicate an inline station tab or HUD lifecycle action.
 * Only genuinely unique dialogs stay listed alongside the stations.
 */
const REDUNDANT_MODAL_LAUNCHER_IDS = new Set<CentralModalActionId>([
  'samsung_odin',
  'mtk_brom',
  'bootrom_lab',
  'recovery_triage',
  'factory_reset',
  'apple_ios',
  'wireless_mdns',
  'driver_installer',
  'windows_driver_fix',
  'mdm_provisioner',
  'kiosk_builder',
  'bulk_apk',
  'webapk_link',
  'esim_manager',
  'fleet_settings',
  'apn_provisioner',
  'qc_suite',
  'parts_serials',
  'charging_pd',
  'crash_blackbox',
  'crash_triage',
  'screen_mirror',
  'android_sysinternals',
  'velocity_lab',
  'nist_wipe',
  'blacklist_imei',
  'resale_certs',
  'asset_labels',
  'dfir_forensics',
  'adisa_dossier',
  'acquisition_dossier',
  'api_studio',
  'vip_trial',
  'iap_licensing',
  'industry_matrix',
  'testing_guide',
  'play_store_guide',
  'legal_disclaimer',
  'trigger_settings',
  'custom_wizards',
  'oem_expansion',
]);

const QUICK_SHELL_LANES: Array<{
  id: QuickShellLane;
  label: string;
  promptTag: string;
  placeholder: string;
  presets: Array<{ label: string; cmd: string }>;
}> = [
  {
    id: 'powershell',
    label: 'PowerShell',
    promptTag: 'ps>',
    placeholder: 'Host PowerShell command (e.g. adb devices -l or $PSVersionTable.PSVersion)',
    presets: [
      { label: 'adb devices -l', cmd: 'adb devices -l' },
      { label: 'USB PnP', cmd: 'Get-PnpDevice -PresentOnly | Select-Object -First 8 FriendlyName,Status' },
      { label: 'God Mode', cmd: buildWindowsGodModeCommand('Desktop') },
      { label: 'WoW64 Audit', cmd: buildWow64SubsystemAuditCommand() },
      { label: 'DSE Audit', cmd: buildDseTestSigningCommand('audit') },
      { label: 'AppCompat', cmd: buildAppCompatSdbAuditCommand() },
      { label: 'Legacy Layers', cmd: buildLegacyCompatInspectCommand() },
    ],
  },
  {
    id: 'adb',
    label: 'ADB Shell',
    promptTag: 'adb>',
    placeholder: 'Android ADB shell command (e.g. getprop ro.product.model or pm list packages -3)',
    presets: [
      { label: 'Model', cmd: 'getprop ro.product.model' },
      { label: 'User Apps', cmd: 'pm list packages -3 | head -n 15' },
      { label: 'Battery', cmd: 'dumpsys battery | head -n 10' },
      { label: 'Setup Flag', cmd: 'settings get secure user_setup_complete' },
    ],
  },
  {
    id: 'serial',
    label: 'Serial COM',
    promptTag: 'at>',
    placeholder: 'UART / AT modem frame (e.g. ATI, AT+CGMI, AT+CGSN)',
    presets: [
      { label: 'ATI', cmd: 'ATI' },
      { label: 'AT+CGMI', cmd: 'AT+CGMI' },
      { label: 'AT+CGMM', cmd: 'AT+CGMM' },
      { label: 'AT+CGSN', cmd: 'AT+CGSN' },
    ],
  },
  {
    id: 'auto',
    label: 'Auto',
    promptTag: 'auto>',
    placeholder: 'Auto-route or prefix ps:, adb:, host:, fastboot:, serial:, udp:, quic:, osi:',
    presets: [
      { label: 'bridge:probe', cmd: 'bridge:probe' },
      { label: 'adb: serialno', cmd: 'adb: getprop ro.serialno' },
      { label: 'fastboot: unlocked', cmd: 'fastboot: getvar:unlocked' },
      { label: 'osi: inspect', cmd: 'osi: inspect' },
    ],
  },
];

const MODAL_DOMAIN_BY_GROUP: Record<WorkspaceGroupId, CentralModalDomainId[]> = {
  connect: ['delivery'],
  stage: ['telemetry_qc', 'ai_platform'],
  hardware: ['hardware_flash'],
  fleet: ['provisioning'],
  compliance: ['forensics_wipe'],
};

const GROUP_ICONS: Record<CategoryRowId, React.ComponentType<{ className?: string }>> = {
  quick_actions: Zap,
  connect: Terminal,
  stage: Smartphone,
  hardware: Cpu,
  fleet: Layers,
  compliance: Trash2,
};

function loadSavedQuickShellLane(): QuickShellLane {
  try {
    const raw = localStorage.getItem(QUICK_SHELL_STORAGE_KEY);
    if (raw === 'powershell' || raw === 'adb' || raw === 'serial' || raw === 'auto') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'adb';
}

function inferLinkRequirement(
  keywords: string[],
  id: string
): 'none' | 'adb_or_host' | 'usb' | 'host' {
  const hay = `${id} ${keywords.join(' ')}`.toLowerCase();
  if (hay.includes('uac') || hay.includes('winusb') || hay.includes('udev') || hay.includes('host')) {
    return 'host';
  }
  if (
    hay.includes('fastboot') ||
    hay.includes('odin') ||
    hay.includes('edl') ||
    hay.includes('brom') ||
    hay.includes('gsi') ||
    hay.includes('ios') ||
    hay.includes('flipper')
  ) {
    return 'usb';
  }
  if (
    hay.includes('adb') ||
    hay.includes('oobe') ||
    hay.includes('mirror') ||
    hay.includes('nist') ||
    hay.includes('package') ||
    hay.includes('sysinternals') ||
    hay.includes('forensics') ||
    hay.includes('esim') ||
    hay.includes('apn') ||
    hay.includes('debloat') ||
    hay.includes('csc') ||
    hay.includes('dpc') ||
    hay.includes('knox')
  ) {
    return 'adb_or_host';
  }
  return 'none';
}

interface UnifiedFeatureNode {
  key: string;
  tabId?: TabKey;
  title: string;
  subtitle: string;
  detail: string;
  kindLabel: 'Station' | 'Action' | 'Dialog';
  requiresLink: 'none' | 'adb_or_host' | 'usb' | 'host';
  isEssential: boolean;
  searchBlob: string;
  onSelect: () => void;
}

interface RailCategoryGroup {
  id: CategoryRowId;
  indexCode: string;
  title: string;
  shortTitle: string;
  summary: string;
  icon: React.ComponentType<{ className?: string }>;
  items: UnifiedFeatureNode[];
}

export interface PolymerizedCommandHubProps {
  activeTab: TabKey;
  openStationTabs: TabKey[];
  onSelectTab: (tab: TabKey) => void;
  onCloseStationTab: (tab: TabKey) => void;
  selectedOem: OEMProfile;
  allOemProfiles: OEMProfile[];
  onSelectOem: (profile: OEMProfile) => void;
  targetPlatform: 'android' | 'ios';
  onChangeTargetPlatform: (platform: 'android' | 'ios') => void;
  onAutoDetectUsb: () => void;
  isDetectingUsbOs?: boolean;
  adminIsActive?: boolean;
  adbDebugEnabled?: boolean;
  onGrantAdmin?: (isOwner?: boolean) => void;
  complexityMode?: WorkspaceComplexityMode;
  onChangeComplexityMode?: (mode: WorkspaceComplexityMode) => void;
  connectionLocked?: boolean;
  lockedSessionChannels?: Array<{ id: string; label: string; endpointSummary: string }>;
  onTerminateConnection?: () => void;
  jumpRequest?: { category: CategoryRowId; nonce: number } | null;
  onOpenModal: (modalId: CentralModalActionId) => void;
  onExecuteDirectAction: (action: DirectCommandActionMeta) => void;
  telemetryEvents: TelemetryEvent[];
  onClearTelemetry: () => void;
  mobileRailOpen: boolean;
  onToggleMobileRail: (open: boolean) => void;
  focusSearchNonce?: number;
  themeMode?: 'system' | 'light' | 'dark';
  resolvedTheme?: 'light' | 'dark';
  onCycleThemeMode?: () => void;
  uiZoomPercent?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetZoom?: () => void;
  onOpenTerms?: () => void;
  onOpenBilling?: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
  /** Rendered workbench JSX when activeTab !== 'master-menu' */
  activeWorkbench: React.ReactNode;
}

export const PolymerizedCommandHub: React.FC<PolymerizedCommandHubProps> = ({
  activeTab,
  openStationTabs,
  onSelectTab,
  onCloseStationTab,
  selectedOem,
  allOemProfiles,
  onSelectOem,
  targetPlatform,
  onChangeTargetPlatform,
  onAutoDetectUsb,
  isDetectingUsbOs = false,
  adminIsActive = false,
  adbDebugEnabled = false,
  onGrantAdmin,
  complexityMode: controlledComplexity,
  onChangeComplexityMode,
  connectionLocked = false,
  lockedSessionChannels = [],
  onTerminateConnection,
  jumpRequest = null,
  onOpenModal,
  onExecuteDirectAction,
  telemetryEvents,
  onClearTelemetry,
  mobileRailOpen,
  onToggleMobileRail,
  focusSearchNonce = 0,
  themeMode = 'system',
  resolvedTheme = 'light',
  onCycleThemeMode,
  uiZoomPercent = 100,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onOpenTerms,
  onOpenBilling,
  onLogTelemetry,
  activeWorkbench,
}) => {
  const [bridgeSnap, setBridgeSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [streamEvents, setStreamEvents] = useState<SystemStreamEvent[]>(() =>
    unifiedSystemStream.getEvents()
  );
  const [brainSnap, setBrainSnap] = useState<SingleStreamBrainSnapshot>(() =>
    singleStreamBrain.getSnapshot()
  );

  const [internalComplexity, setInternalComplexity] =
    useState<WorkspaceComplexityMode>(() => loadWorkspaceComplexityMode());
  const complexityMode = controlledComplexity ?? internalComplexity;
  const setComplexity = (nextMode: WorkspaceComplexityMode) => {
    setInternalComplexity(nextMode);
    saveWorkspaceComplexityMode(nextMode);
    onChangeComplexityMode?.(nextMode);
  };

  const [desktopRailCollapsed, setDesktopRailCollapsed] = useState(false);
  const [stageFullScreen, setStageFullScreen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [railFilter, setRailFilter] = useState<RailFilterMode>('all');
  const [expandedGroups, setExpandedGroups] = useState<Record<CategoryRowId, boolean>>({
    quick_actions: true,
    connect: true,
    stage: true,
    hardware: false,
    fleet: false,
    compliance: false,
  });
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(() => loadPinnedStations());
  const [recentKeys, setRecentKeys] = useState<string[]>(() => loadRecentStations());

  // Convergence & 1-click workflow states
  const [isConverging, setIsConverging] = useState(false);
  const [convergeMessage, setConvergeMessage] = useState<string | null>(null);
  const [jobWorkflows, setJobWorkflows] = useState<JobWorkflowDefinition[]>(() =>
    loadJobWorkflows()
  );
  const [runningWorkflowId, setRunningWorkflowId] = useState<string | null>(null);
  const [workflowProgressLabel, setWorkflowProgressLabel] = useState<string | null>(null);
  const [lastWorkflowReport, setLastWorkflowReport] = useState<JobWorkflowRunReport | null>(null);

  // Bottom Polymerized Dock (Quick Shell + Live Single Stream + 14 Channels)
  const [dockExpanded, setDockExpanded] = useState(false);
  const [dockTab, setDockTab] = useState<DockTab>('shell');
  const [streamFilter, setStreamFilter] = useState<'all' | 'issues'>('all');
  const [quickShellLane, setQuickShellLane] = useState<QuickShellLane>(() =>
    loadSavedQuickShellLane()
  );
  const [quickShellInput, setQuickShellInput] = useState('');
  const [quickShellRunning, setQuickShellRunning] = useState(false);
  const [quickShellHistory, setQuickShellHistory] = useState<string[]>([]);
  const [quickShellHistIdx, setQuickShellHistIdx] = useState(-1);
  const [quickShellOutput, setQuickShellOutput] = useState<DualPlaneCommandResult | null>(null);
  const [pendingDestructiveCmd, setPendingDestructiveCmd] = useState<{
    cmd: string;
    lane: QuickShellLane;
    risk: HardwareCommandRiskAssessment;
  } | null>(null);
  const [quickShellRecovery, setQuickShellRecovery] = useState<HardwareRecoveryPlaybook | null>(null);
  const [channelBusyMsg, setChannelBusyMsg] = useState<string | null>(null);
  const [osiScannerOpen, setOsiScannerOpen] = useState(false);
  const [commercialModalOpen, setCommercialModalOpen] = useState(false);
  const [commercialModalTab, setCommercialModalTab] = useState<CommercialTab>('installers');
  const [storefrontOpen, setStorefrontOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('beta') === '1' || params.get('preview') === 'storefront';
  });
  const [storefrontSection, setStorefrontSection] = useState<'storefront' | 'beta'>(() => {
    if (typeof window === 'undefined') return 'storefront';
    const params = new URLSearchParams(window.location.search);
    return params.get('beta') === '1' ? 'beta' : 'storefront';
  });
  const [workshopOpsOpen, setWorkshopOpsOpen] = useState(false);
  const [workshopOpsTab, setWorkshopOpsTab] = useState<WorkshopOpsTab>('audit');
  const [workshopRecoveryError, setWorkshopRecoveryError] = useState('');
  const [commercialProductionMode, setCommercialProductionMode] = useState<boolean>(() =>
    loadCommercialProductionMode()
  );

  const handleToggleCommercialProductionMode = (enabled: boolean) => {
    setCommercialProductionMode(enabled);
    try {
      localStorage.setItem(COMMERCIAL_PROD_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
    onLogTelemetry?.(
      'info',
      enabled
        ? 'Commercial Production Mode enabled — experimental R&D tools hidden from technician rail.'
        : 'Full Engineering Mode restored — all tools and R&D labs visible.'
    );
  };

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const stageScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsubBridge = unifiedConsoleBridge.subscribe(setBridgeSnap);
    const unsubStream = unifiedSystemStream.subscribe(setStreamEvents);
    const unsubBrain = singleStreamBrain.subscribe(setBrainSnap);
    const onOpenCommercialHub = () => {
      setCommercialModalTab('installers');
      setCommercialModalOpen(true);
    };
    const onOpenMarketAdvantage = () => {
      setCommercialModalTab('market_advantage');
      setCommercialModalOpen(true);
    };
    const onOpenStorefront = () => {
      setStorefrontSection('storefront');
      setStorefrontOpen(true);
    };
    const onOpenBetaPortal = () => {
      setStorefrontSection('beta');
      setStorefrontOpen(true);
    };
    window.addEventListener('powerstage:open-commercial-hub', onOpenCommercialHub);
    window.addEventListener('powerstage:open-market-advantage', onOpenMarketAdvantage);
    window.addEventListener('powerstage:open-storefront', onOpenStorefront);
    window.addEventListener('powerstage:open-beta-portal', onOpenBetaPortal);
    return () => {
      unsubBridge();
      unsubStream();
      unsubBrain();
      window.removeEventListener('powerstage:open-commercial-hub', onOpenCommercialHub);
      window.removeEventListener('powerstage:open-market-advantage', onOpenMarketAdvantage);
      window.removeEventListener('powerstage:open-storefront', onOpenStorefront);
      window.removeEventListener('powerstage:open-beta-portal', onOpenBetaPortal);
    };
  }, []);

  // Allow pressing Escape to exit Full Screen cleanly when no top modal is open
  useEffect(() => {
    if (!stageFullScreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !osiScannerOpen &&
        !commercialModalOpen &&
        !storefrontOpen &&
        !workshopOpsOpen
      ) {
        setStageFullScreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stageFullScreen, osiScannerOpen, commercialModalOpen, storefrontOpen, workshopOpsOpen]);

  useEffect(() => {
    const refreshWorkflows = () => setJobWorkflows(loadJobWorkflows());
    window.addEventListener('powerstage:workflows-updated', refreshWorkflows);
    window.addEventListener('storage', refreshWorkflows);
    return () => {
      window.removeEventListener('powerstage:workflows-updated', refreshWorkflows);
      window.removeEventListener('storage', refreshWorkflows);
    };
  }, []);

  useEffect(() => {
    if (focusSearchNonce > 0) {
      setDesktopRailCollapsed(false);
      onToggleMobileRail(true);
      setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 40);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSearchNonce]);

  useEffect(() => {
    if (!jumpRequest) return;
    setExpandedGroups((prev) => ({ ...prev, [jumpRequest.category]: true }));
    onSelectTab('master-menu');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpRequest]);

  // Reset center stage scroll to top whenever switching active station
  useEffect(() => {
    if (stageScrollRef.current) {
      stageScrollRef.current.scrollTop = 0;
    }
  }, [activeTab]);

  const liveChannels = useMemo(
    () => getVerifiedLiveChannels(bridgeSnap.channels),
    [bridgeSnap.channels]
  );

  const linkCapability = useMemo(() => {
    const ids = new Set(liveChannels.map((c) => c.id));
    const hasHost = ids.has('host_bridge');
    const hasUsb =
      ids.has('webusb_adb') ||
      ids.has('webusb_fastboot') ||
      ids.has('apple_usbmuxd') ||
      ids.has('webserial_at') ||
      ids.has('webusb_universal') ||
      ids.has('webhid');
    const hasAdbOrHost =
      hasHost ||
      ids.has('webusb_adb') ||
      ids.has('native_webview') ||
      ids.has('switchboard_wss') ||
      ids.has('hotspot_tcp') ||
      ids.has('udp_datagram') ||
      ids.has('quic_stream') ||
      ids.has('sctp_multistream') ||
      ids.has('dccp_datagram');
    return { hasHost, hasUsb, hasAdbOrHost };
  }, [liveChannels]);

  const isTileReady = (req: UnifiedFeatureNode['requiresLink']): boolean => {
    if (req === 'none') return true;
    if (req === 'host') return linkCapability.hasHost;
    if (req === 'usb') return linkCapability.hasUsb || linkCapability.hasHost;
    return linkCapability.hasAdbOrHost;
  };

  const runUnifiedConnectAndElevate = async () => {
    if (isConverging) return;
    setIsConverging(true);
    setConvergeMessage('Probing active channels & converging device state…');
    try {
      await unifiedConsoleBridge.autoPickBestChannel({
        connectLocalIfNeeded: true,
        preferExisting: true,
      });
      const result = await runUnifiedMasterConvergence({
        channelId: 'auto',
        packageName: 'com.powerstage.staging',
        setupPackage: selectedOem.setupPackage,
        onProgress: (phases: UnifiedPhaseState[]) => {
          const active = phases.find((p) => p.status === 'running') || phases[phases.length - 1];
          if (active) setConvergeMessage(active.detail);
        },
      });
      if (result.pipelineResult?.ok && onGrantAdmin) {
        onGrantAdmin(true);
      }
      await runFrontierMilestoneAudit().catch(() => null);
      geminiForeman.recordAction(`Connect & Elevate: ${result.summary}`);
      setConvergeMessage(result.summary);
      onLogTelemetry?.(
        result.overallStatus === 'UNIFIED_READY' ? 'success' : 'info',
        result.summary,
        'autopilot:converge'
      );
    } catch (err: any) {
      const msg = err?.message || 'Convergence pipeline interrupted.';
      setConvergeMessage(msg);
      onLogTelemetry?.('warn', msg);
    } finally {
      setIsConverging(false);
    }
  };

  useEffect(() => {
    const handler = () => {
      void runUnifiedConnectAndElevate();
    };
    window.addEventListener('powerstage:run-unified-convergence', handler);
    return () => window.removeEventListener('powerstage:run-unified-convergence', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRunQuickWorkflow = async (wf: JobWorkflowDefinition) => {
    if (runningWorkflowId) return;
    setRunningWorkflowId(wf.id);
    setLastWorkflowReport(null);
    setWorkflowProgressLabel(`Starting ${wf.name}…`);
    onLogTelemetry?.('action', `Running 1-click job "${wf.name}"…`, `workflow:${wf.id}`);
    try {
      const report = await executeJobWorkflow({
        workflow: wf,
        oemProfile: selectedOem,
        onOpenTab: onSelectTab,
        onStepProgress: (idx, total, step) => {
          setWorkflowProgressLabel(`Step ${idx + 1}/${total}: ${step.label}`);
        },
      });
      setLastWorkflowReport(report);
      onLogTelemetry?.(report.ok ? 'success' : 'info', report.summary, `workflow:${wf.id}`);
    } finally {
      setRunningWorkflowId(null);
      setWorkflowProgressLabel(null);
    }
  };

  const handleSelectQuickShellLane = (lane: QuickShellLane) => {
    setQuickShellLane(lane);
    try {
      localStorage.setItem(QUICK_SHELL_STORAGE_KEY, lane);
    } catch {
      // ignore
    }
  };

  const handleRunQuickShell = async (
    rawCmd: string,
    laneOverride?: QuickShellLane,
    skipSafetyConfirmation = false
  ) => {
    const trimmed = rawCmd.trim();
    if (!trimmed || quickShellRunning) return;
    const lane = laneOverride ?? quickShellLane;

    // Stage 3 Safety Gate: pause destructive firmware/erase/wipe commands for explicit confirmation
    if (!skipSafetyConfirmation) {
      const risk = classifyHardwareCommand(trimmed, lane);
      if (risk.requiresConfirmation) {
        setPendingDestructiveCmd({ cmd: trimmed, lane, risk });
        setDockExpanded(true);
        setDockTab('shell');
        onLogTelemetry?.(
          'warn',
          `[Safety Gate] Confirmation required before executing ${risk.category}: ${trimmed}`,
          trimmed
        );
        return;
      }
    }

    setPendingDestructiveCmd(null);
    setQuickShellRecovery(null);
    setQuickShellRunning(true);
    setDockExpanded(true);
    setDockTab('shell');
    setQuickShellHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 25));
    setQuickShellHistIdx(-1);
    try {
      const res = await unifiedConsoleBridge.executeCommand(trimmed, {
        preferredPlane: lane,
        safetyConfirmed: skipSafetyConfirmation,
        sourceLabel: 'QuickShell',
      });
      setQuickShellOutput(res);
      if (!res.ok) {
        const playbook = diagnoseHardwareFailure(res.output, trimmed);
        setQuickShellRecovery(playbook);
      }
      if (skipSafetyConfirmation) {
        // Dual-write confirmed destructive operation to server ledger + Firestore operational_audit_events
        void recordDualOperationalAudit({
          category: 'firmware_safety',
          action: 'destructive_command_confirmed',
          severity: 'critical',
          outcome: res.ok ? 'success' : 'failed',
          detail: `Confirmed & executed [${lane}] "${trimmed.slice(0, 140)}" -> ${res.ok ? 'OK' : 'ERROR'}`,
        });
      }
      onLogTelemetry?.(
        res.ok ? 'action' : 'info',
        `[Quick Shell · ${lane.toUpperCase()}] ${trimmed}`,
        res.rawInput
      );
    } finally {
      setQuickShellRunning(false);
    }
  };

  const handleQuickShellKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      if (quickShellHistory.length === 0) return;
      e.preventDefault();
      const next = Math.min(quickShellHistIdx + 1, quickShellHistory.length - 1);
      setQuickShellHistIdx(next);
      setQuickShellInput(quickShellHistory[next]);
    } else if (e.key === 'ArrowDown') {
      if (quickShellHistIdx <= 0) {
        setQuickShellHistIdx(-1);
        setQuickShellInput('');
        return;
      }
      e.preventDefault();
      const next = quickShellHistIdx - 1;
      setQuickShellHistIdx(next);
      setQuickShellInput(quickShellHistory[next]);
    }
  };

  const launchAndTrack = (tileKey: string, action: () => void) => {
    setRecentKeys((prev) => recordRecentStation(prev, tileKey));
    onToggleMobileRail(false);
    action();
  };

  const handleTogglePin = (e: React.MouseEvent, tileKey: string) => {
    e.stopPropagation();
    setPinnedKeys((prev) => togglePinnedStation(prev, tileKey));
  };

  const handleAutoConnectThisPhone = async () => {
    setChannelBusyMsg('Scanning Wireless Debugging mDNS services on Host Bridge…');
    try {
      const res = await sharedHostWsClient.autoConnectWirelessAdb();
      await unifiedConsoleBridge.probeAllChannels(true);
      const summary = res.ok
        ? res.connectedEndpoints && res.connectedEndpoints.length > 0
          ? `Connected via Wireless ADB: ${res.connectedEndpoints.join(', ')}`
          : 'Connected to this handset via Wireless ADB.'
        : res.error ||
          'No paired Wireless Debugging port detected yet. Use Reset & Provision -> Pair This Phone.';
      setChannelBusyMsg(summary);
    } catch (err: any) {
      setChannelBusyMsg(err?.message || 'mDNS scan finished.');
    }
  };

  const handleProbeAllChannels = async () => {
    setChannelBusyMsg('Probing all 14 transport channels…');
    try {
      await unifiedConsoleBridge.probeAllChannels(false);
      setChannelBusyMsg('Channel probe complete.');
    } finally {
      setTimeout(() => setChannelBusyMsg(null), 2500);
    }
  };

  // Build the unified, deduplicated catalog of ALL stations, unique direct actions, and unique dialogs
  const allGroups = useMemo<RailCategoryGroup[]>(() => {
    const quickItems: UnifiedFeatureNode[] = DIRECT_COMMAND_ACTIONS.filter(
      (action) => !REDUNDANT_DIRECT_ACTION_IDS.has(action.id)
    ).map((action) => {
      const req: UnifiedFeatureNode['requiresLink'] =
        action.kind === 'audit_windows_uac' || action.kind === 'trigger_windows_uac'
          ? 'host'
          : action.kind === 'verification_suite' || action.kind === 'foreman_diagnose'
            ? 'none'
            : 'adb_or_host';
      const key = `action:${action.id}`;
      return {
        key,
        title: action.title,
        subtitle: action.category,
        detail: action.plainDetail,
        kindLabel: 'Action',
        requiresLink: req,
        isEssential: isTileKeyEssential(key),
        searchBlob: `${action.id} ${action.title} ${action.category} ${action.plainDetail} ${action.technicalDetail}`.toLowerCase(),
        onSelect: () => onExecuteDirectAction(action),
      };
    });

    const groupRows: RailCategoryGroup[] = WORKSPACE_GROUPS.map((grp) => {
      const workbenchNodes: UnifiedFeatureNode[] = grp.subGroups.flatMap((sg) =>
        sg.tools
          .filter((t) => !REDUNDANT_STATION_TAB_IDS.has(t.id))
          .map((tool) => {
            const key = `tab:${tool.id}`;
            const bound = BOUND_STATION_TITLES[tool.id];
            const title = bound?.title || tool.label;
            const subtitle = bound?.subtitle || tool.shortTag;
            return {
              key,
              tabId: tool.id,
              title,
              subtitle,
              detail: tool.plainSummary || tool.description,
              kindLabel: 'Station',
              requiresLink: inferLinkRequirement(tool.keywords, tool.id),
              isEssential: isTileKeyEssential(key),
              searchBlob: `${tool.id} ${title} ${subtitle} ${tool.label} ${tool.shortTag} ${tool.description} ${tool.plainSummary} ${tool.subGroupTitle} ${tool.keywords.join(' ')}`.toLowerCase(),
              onSelect: () => onSelectTab(tool.id),
            };
          })
      );

      const modalDomains = MODAL_DOMAIN_BY_GROUP[grp.id] || [];
      const modalNodes: UnifiedFeatureNode[] = ALL_CENTRAL_MODAL_LAUNCHERS.filter(
        (m) => modalDomains.includes(m.domain) && !REDUNDANT_MODAL_LAUNCHER_IDS.has(m.id)
      ).map((m) => {
        const key = `modal:${m.id}`;
        return {
          key,
          title: m.label,
          subtitle: m.shortTag,
          detail: m.plainSummary || m.description,
          kindLabel: 'Dialog',
          requiresLink: inferLinkRequirement(m.keywords, m.id),
          isEssential: isTileKeyEssential(key),
          searchBlob: `${m.id} ${m.label} ${m.shortTag} ${m.description} ${m.plainSummary} ${m.keywords.join(' ')}`.toLowerCase(),
          onSelect: () => onOpenModal(m.id),
        };
      });

      return {
        id: grp.id,
        indexCode: grp.indexLabel,
        title: grp.title,
        shortTitle: grp.shortTitle,
        summary: grp.summary,
        icon: GROUP_ICONS[grp.id],
        items: [...workbenchNodes, ...modalNodes],
      };
    });

    return [
      {
        id: 'quick_actions',
        indexCode: '00',
        title: 'Quick Actions & Autopilot',
        shortTitle: 'Quick',
        summary: '1-click Connect & Elevate, Reset & Provision, OOBE skip, and direct host/device tools.',
        icon: GROUP_ICONS.quick_actions,
        items: quickItems,
      },
      ...groupRows,
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkCapability, onSelectTab, onOpenModal, onExecuteDirectAction]);

  const nodeByKey = useMemo(() => {
    const map = new Map<string, UnifiedFeatureNode>();
    for (const grp of allGroups) {
      for (const item of grp.items) {
        map.set(item.key, item);
      }
    }
    return map;
  }, [allGroups]);

  const totalFeatureCount = useMemo(
    () => allGroups.reduce((acc, g) => acc + g.items.length, 0),
    [allGroups]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase().replace(/[-_/]+/g, ' ');

  const filteredGroups = useMemo(() => {
    return allGroups
      .map((grp) => {
        const items = grp.items.filter((item) => {
          if (commercialProductionMode && isExperimentalLabNode(item)) return false;
          if (railFilter === 'simple' && !item.isEssential) return false;
          if (railFilter === 'ready' && !isTileReady(item.requiresLink)) return false;
          if (normalizedQuery && !item.searchBlob.replace(/[-_/]+/g, ' ').includes(normalizedQuery)) {
            return false;
          }
          return true;
        });
        return { ...grp, items };
      })
      .filter((grp) => grp.items.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allGroups, commercialProductionMode, railFilter, normalizedQuery, linkCapability]);

  const visibleCount = useMemo(
    () => filteredGroups.reduce((acc, g) => acc + g.items.length, 0),
    [filteredGroups]
  );

  const pinnedQuickItems = useMemo(() => {
    const combined = [...pinnedKeys, ...recentKeys.filter((k) => !pinnedKeys.includes(k))];
    const resolved: Array<{ item: UnifiedFeatureNode; isPinned: boolean }> = [];
    for (const key of combined) {
      const found = nodeByKey.get(key);
      if (!found) continue;
      resolved.push({ item: found, isPinned: pinnedKeys.includes(key) });
      if (resolved.length >= 8) break;
    }
    return resolved;
  }, [pinnedKeys, recentKeys, nodeByKey]);

  // Merged live telemetry feed for the docked Single-Stream Console
  const mergedTelemetry = useMemo(() => {
    const streamMapped = streamEvents.map((ev) => ({
      id: ev.id,
      timeText: new Date(ev.timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      osiCode: ev.osiCode || 'L7',
      source: `${ev.plane.toUpperCase()} · ${ev.sourceTool}`,
      level: ev.level,
      message: ev.output || ev.action,
      command: ev.command,
      repeatCount: ev.repeatCount,
    }));

    const seen = new Set(streamMapped.map((m) => m.message));
    const fallbackMapped = telemetryEvents
      .filter((ev) => !seen.has(ev.message))
      .map((ev) => ({
        id: ev.id,
        timeText: ev.timestamp,
        osiCode: 'L7',
        source: ev.source,
        level: ev.level,
        message: ev.message,
        command: ev.command,
        repeatCount: 1,
      }));

    return [...streamMapped, ...fallbackMapped];
  }, [streamEvents, telemetryEvents]);

  const actionableIssues = useMemo(
    () =>
      mergedTelemetry.filter(
        (item) =>
          (item.level === 'error' || item.level === 'warn') &&
          !/standby|unable to reach http:\/\/(127\.0\.0\.1|localhost):(8765|8766)|host companion offline|waiting for handset|prepayment credits/i.test(
            item.message
          )
      ),
    [mergedTelemetry]
  );

  const visibleStreamItems = streamFilter === 'issues' ? actionableIssues : mergedTelemetry;
  const latestStreamItem = mergedTelemetry[0] || null;
  const activeLaneMeta =
    QUICK_SHELL_LANES.find((l) => l.id === quickShellLane) || QUICK_SHELL_LANES[0];

  const allToolsQuickActions = useMemo<QuickModalMenuAction[]>(() => {
    const hudActions: QuickModalMenuAction[] = [
      {
        id: 'hud-connect-elevate',
        label: '1-Click Connect & Elevate',
        shortTag: 'AUTOPILOT',
        description: 'Auto-probe all active transport channels and converge USB/Wireless ADB & elevation.',
        onLaunch: () => void runUnifiedConnectAndElevate(),
      },
      {
        id: 'hud-reset-provision',
        label: 'Reset & Provision Lifecycle',
        shortTag: 'LIFECYCLE',
        description: 'Run paired handset wipe, OOBE bypass, and clean staging provisioning flow.',
        onLaunch: () => unifiedLifecycleTrigger.openForChannel('auto'),
      },
      {
        id: 'hud-osi-scanner',
        label: 'Scan 7 OSI Hardware Layers',
        shortTag: 'OSI L1-L7',
        description: 'Inspect physical USB/serial links through application transport bridges in one diagnostic pass.',
        onLaunch: () => setOsiScannerOpen(true),
      },
      {
        id: 'hud-commercial-certs',
        label: 'Commercial Launch, Signed Certs & Evidence Packs',
        shortTag: 'COMPLIANCE',
        description: 'Sign NIST wipe certificates, export tamper-evident Compliance Evidence Packs, and QA sign-offs.',
        onLaunch: () => {
          setCommercialModalTab('installers');
          setCommercialModalOpen(true);
        },
      },
      {
        id: 'hud-market-advantage',
        label: 'Market Advantage Suite (IMEI · ADISA PCT · Driver Kits · Flat TCO)',
        shortTag: 'ENTERPRISE',
        description: 'Run wholesale IMEI/blacklist/iCloud checks, sign ADISA PCT lab dossiers, download bare-metal USB driver kits, and model flat per-bench savings.',
        onLaunch: () => {
          setCommercialModalTab('market_advantage');
          setCommercialModalOpen(true);
        },
      },
      {
        id: 'hud-storefront-beta',
        label: 'Public Storefront & Guided Beta Tester Portal (?beta=1)',
        shortTag: 'PILOT & BETA',
        description: 'Shareable external tester onboarding, flat per-bench pricing showcase, and live beta device report submission.',
        onLaunch: () => {
          setStorefrontSection('beta');
          setStorefrontOpen(true);
        },
      },
      {
        id: 'hud-audit-safety',
        label: 'Audit Ledger & Hardware Safety Ops',
        shortTag: 'AUDIT / OPS',
        description: 'Review dual-written operational audit logs, safety gates, and hardware recovery playbooks.',
        onLaunch: () => {
          setWorkshopOpsTab('audit');
          setWorkshopOpsOpen(true);
        },
      },
      {
        id: 'hud-quick-jump',
        label: 'Quick Jump Command Palette (Ctrl+K)',
        shortTag: 'SEARCH',
        description: 'Instant keyboard launcher for workbenches, safe diagnostic probes, and API tools.',
        onLaunch: () => window.dispatchEvent(new CustomEvent('powerstage:open-command-palette')),
      },
    ];

    const directItems: QuickModalMenuAction[] = DIRECT_COMMAND_ACTIONS.filter(
      (action) => !REDUNDANT_DIRECT_ACTION_IDS.has(action.id)
    ).map((action) => ({
      id: `direct-${action.id}`,
      label: action.title,
      shortTag: action.category.toUpperCase(),
      description: action.plainDetail,
      onLaunch: () => onExecuteDirectAction(action),
    }));

    const modalItems: QuickModalMenuAction[] = ALL_CENTRAL_MODAL_LAUNCHERS.map((m) => ({
      id: `modal-${m.id}`,
      label: m.label,
      shortTag: m.shortTag,
      description: m.plainSummary || m.description,
      onLaunch: () => onOpenModal(m.id),
    }));

    return [...hudActions, ...directItems, ...modalItems];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onExecuteDirectAction, onOpenModal]);

  const allToolsDirectoryCount = ALL_WORKSPACE_TOOLS.length + allToolsQuickActions.length;

  const activeStationMeta = useMemo(() => {
    if (activeTab === 'master-menu') {
      return { title: 'Unified Overview Hub', group: 'Hub', shortTag: `${totalFeatureCount} Fused Features` };
    }
    if (activeTab === 'all-features') {
      return { title: 'All Tools', group: 'Main Menu', shortTag: `${allToolsDirectoryCount} Tools & Utilities` };
    }
    const tool = findToolEntry(activeTab);
    const grp = findGroupForTab(activeTab);
    return {
      title: tool?.label || activeTab,
      group: grp.shortTitle,
      shortTag: tool?.shortTag || grp.title,
    };
  }, [activeTab, totalFeatureCount, allToolsDirectoryCount]);

  const postureTextClass =
    brainSnap.posture === 'INCIDENT'
      ? 'text-rose-600 dark:text-rose-400'
      : brainSnap.posture === 'DEGRADED'
        ? 'text-amber-600 dark:text-amber-400'
        : brainSnap.posture === 'OPTIMAL'
          ? 'text-emerald-600 dark:text-emerald-400'
          : 'text-slate-500 dark:text-slate-400';

  const renderRailContent = () => (
    <div className="h-full flex flex-col bg-white dark:bg-slate-950 select-none">
      {/* Rail Header + Unified Search */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onSelectTab('master-menu');
              onToggleMobileRail(false);
            }}
            className={`flex-1 h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
              activeTab === 'master-menu'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <Home className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Overview Hub</span>
            <span className="ml-auto font-mono tabular-nums text-[10px] opacity-80">
              {totalFeatureCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDesktopRailCollapsed(true)}
            aria-label="Collapse navigation rail"
            title="Collapse rail"
            className="hidden lg:flex h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-800 items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-900 cursor-pointer shrink-0"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onToggleMobileRail(false)}
            aria-label="Close navigation rail"
            className="lg:hidden flex h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-800 items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onSelectTab('all-features');
            onToggleMobileRail(false);
          }}
          className={`w-full h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'all-features'
              ? 'bg-blue-600 text-white'
              : 'bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800'
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">All Tools</span>
          <span className="ml-auto font-mono tabular-nums text-[10px] opacity-80">
            {allToolsDirectoryCount}
          </span>
        </button>

        {/* Unified Instant Search */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search all features, ADB, Knox…"
            aria-label="Search all features in unified hub"
            className="w-full h-8 pl-8 pr-7 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear feature search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Segmented Filter */}
        <div
          role="group"
          aria-label="Filter features"
          className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
        >
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'simple', label: 'Simple' },
              { id: 'ready', label: 'Ready' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setRailFilter(f.id);
                if (f.id === 'simple') setComplexity('simple');
                if (f.id === 'all') setComplexity('advanced');
              }}
              className={`h-6 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                railFilter === f.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Categorized Tree of ALL Features */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 space-y-1">
        {/* Direct 1-Click Lifecycle Trigger */}
        <button
          type="button"
          onClick={() => {
            onToggleMobileRail(false);
            unifiedLifecycleTrigger.openForChannel('auto');
          }}
          className="w-full px-2.5 py-2 rounded-lg border border-blue-200/80 dark:border-blue-900/70 bg-blue-50/60 dark:bg-blue-950/30 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 text-left flex items-center gap-2 transition-colors cursor-pointer mb-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-blue-900 dark:text-blue-200 truncate">
              1-Click Reset &amp; Provision
            </div>
            <div className="text-[10px] text-blue-700/80 dark:text-blue-400/80 truncate">
              Pair this phone · Elevate · Wipe · QR
            </div>
          </div>
        </button>

        {/* Direct 7-Layer OSI Scan & Selected Device Settings Prompt Trigger */}
        <button
          type="button"
          onClick={() => {
            onToggleMobileRail(false);
            setOsiScannerOpen(true);
          }}
          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-left flex items-center gap-2 transition-colors cursor-pointer mb-1.5"
        >
          <Radar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              Scan 7 OSI Layers
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              Detect L1–L7 · Device Settings Prompt
            </div>
          </div>
        </button>

        {/* Commercial Launch Hub (Installers · Bench QA · Signed PDFs · Compliance) */}
        <button
          type="button"
          onClick={() => {
            onToggleMobileRail(false);
            setCommercialModalOpen(true);
          }}
          className="w-full px-2.5 py-2 rounded-lg border border-emerald-200/80 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/20 hover:bg-emerald-100/60 dark:hover:bg-emerald-950/40 text-left flex items-center gap-2 transition-colors cursor-pointer mb-1.5"
        >
          <Briefcase className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate flex items-center justify-between gap-1">
              <span>Commercial &amp; Certs</span>
              {commercialProductionMode && (
                <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                  PROD
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              Installers · Bench QA · Signed PDFs
            </div>
          </div>
        </button>

        {filteredGroups.map((grp) => {
          const Icon = grp.icon;
          const isOpen = Boolean(normalizedQuery) || expandedGroups[grp.id];
          return (
            <div key={grp.id} className="space-y-0.5">
              <button
                type="button"
                onClick={() =>
                  setExpandedGroups((prev) => ({ ...prev, [grp.id]: !prev[grp.id] }))
                }
                className="w-full px-2 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-900 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Icon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {grp.indexCode}. {grp.shortTitle}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-slate-500">
                    {grp.items.length}
                  </span>
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </div>
              </button>

              {isOpen && (
                <div className="pl-2 space-y-0.5">
                  {grp.items.map((item) => {
                    const isActive = item.tabId && activeTab === item.tabId;
                    const isPinned = pinnedKeys.includes(item.key);
                    return (
                      <div
                        key={item.key}
                        className={`group flex items-center gap-1 rounded-md transition-colors ${
                          isActive
                            ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => launchAndTrack(item.key, item.onSelect)}
                          className="flex-1 min-w-0 px-2 py-1.5 text-left cursor-pointer"
                          title={item.detail}
                        >
                          <div className="text-xs font-medium truncate leading-snug">
                            {item.title}
                          </div>
                          <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate">
                            {item.kindLabel} · {item.subtitle}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleTogglePin(e, item.key)}
                          aria-label={isPinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
                          className={`p-1 mr-1 rounded cursor-pointer transition-opacity ${
                            isPinned
                              ? 'text-amber-500 opacity-100'
                              : 'text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-700 dark:hover:text-slate-200'
                          }`}
                        >
                          <Star className={`w-3 h-3 ${isPinned ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {visibleCount === 0 && (
          <div className="p-4 text-center space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No features match &ldquo;{searchQuery}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setRailFilter('all');
              }}
              className="px-2.5 py-1 rounded-md bg-blue-600 text-white text-[11px] font-semibold cursor-pointer"
            >
              Reset Filter
            </button>
          </div>
        )}
      </div>

      {/* Compact Bound Workspace Utilities (Theme, Zoom, Link History, Terms) */}
      <div className="px-2.5 py-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5 shrink-0 bg-slate-50/50 dark:bg-slate-900/40">
        <div className="flex items-center justify-between gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          <button
            type="button"
            onClick={() => onOpenModal('connection_history')}
            className="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            Link History
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onOpenModal('command_bus')}
            className="font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Command Bus
          </button>
          {onOpenTerms && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={onOpenTerms}
                className="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                Terms
              </button>
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-1.5">
          {onCycleThemeMode && (
            <button
              type="button"
              onClick={onCycleThemeMode}
              aria-label="Toggle color theme"
              className="h-6 px-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer"
            >
              {themeMode === 'system' ? (
                <Monitor className="w-3 h-3 text-blue-600 dark:text-blue-400" />
              ) : resolvedTheme === 'dark' ? (
                <Moon className="w-3 h-3 text-blue-400" />
              ) : (
                <Sun className="w-3 h-3 text-amber-500" />
              )}
              <span>
                {themeMode === 'system' ? 'Auto' : resolvedTheme === 'dark' ? 'Dark' : 'Light'}
              </span>
            </button>
          )}

          {onZoomIn && onZoomOut && onResetZoom && (
            <div className="inline-flex items-center h-6 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
              <button
                type="button"
                onClick={onZoomOut}
                disabled={uiZoomPercent <= 50}
                aria-label="Zoom out"
                className="h-full px-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 disabled:opacity-35 cursor-pointer"
              >
                <ZoomOut className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onResetZoom}
                className="h-full px-1.5 border-x border-slate-200 dark:border-slate-800 font-mono tabular-nums text-[10px] text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                {uiZoomPercent}%
              </button>
              <button
                type="button"
                onClick={onZoomIn}
                disabled={uiZoomPercent >= 150}
                aria-label="Zoom in"
                className="h-full px-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 disabled:opacity-35 cursor-pointer"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex-1 min-h-0 flex w-full max-w-full overflow-hidden bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Collapsible Left Unified Feature Rail */}
      {!desktopRailCollapsed && (
        <aside
          aria-label="Unified All-Features Navigation Rail"
          className="hidden lg:block w-[272px] shrink-0 border-r border-slate-200 dark:border-slate-800 h-full overflow-hidden"
        >
          {renderRailContent()}
        </aside>
      )}

      {/* Mobile / Tablet Slide-Over Unified Feature Rail (inside the single HUD) */}
      {mobileRailOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex bg-slate-950/50 backdrop-blur-xs"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onToggleMobileRail(false);
          }}
        >
          <aside
            aria-label="Mobile Unified All-Features Rail"
            className="w-[300px] max-w-[86vw] h-full border-r border-slate-200 dark:border-slate-800 shadow-2xl"
          >
            {renderRailContent()}
          </aside>
        </div>
      )}

      {/* Right Main Polymerized Stage + Docked Command & Single-Stream Console */}
      <div
        className={
          stageFullScreen
            ? 'fixed inset-0 z-[45] w-screen h-[100dvh] bg-slate-50 dark:bg-slate-950 flex flex-col overflow-hidden'
            : 'flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden'
        }
      >
        {/* Integrated HUD Context & Target Bar */}
        {!stageFullScreen && (
        <div className="px-3 sm:px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {/* Rail Open Trigger (Mobile always; Desktop when collapsed) */}
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
                  setDesktopRailCollapsed(false);
                } else {
                  onToggleMobileRail(true);
                }
              }}
              className={`${
                desktopRailCollapsed ? 'inline-flex' : 'inline-flex lg:hidden'
              } min-h-[44px] sm:min-h-0 sm:h-8 px-3 sm:px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold items-center gap-1.5 cursor-pointer shrink-0`}
            >
              <PanelLeftOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>All Features</span>
            </button>

            {/* Target Platform Segmented Control */}
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeTargetPlatform('android')}
                className={`min-h-[38px] sm:min-h-0 sm:h-7 px-3 sm:px-2.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  targetPlatform === 'android'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Android
              </button>
              <button
                type="button"
                onClick={() => onChangeTargetPlatform('ios')}
                className={`min-h-[38px] sm:min-h-0 sm:h-7 px-3 sm:px-2.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  targetPlatform === 'ios'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Apple iOS
              </button>
            </div>

            {targetPlatform === 'android' && (
              <select
                aria-label="Target device OEM profile"
                value={selectedOem.id}
                onChange={(e) => {
                  const match = allOemProfiles.find((p) => p.id === e.target.value);
                  if (match) onSelectOem(match);
                }}
                className="min-h-[44px] sm:min-h-0 sm:h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100 max-w-[200px] sm:max-w-[250px] truncate"
              >
                {allOemProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.manufacturer} · {p.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={onAutoDetectUsb}
              disabled={isDetectingUsbOs}
              className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 sm:px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Usb className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden sm:inline">{isDetectingUsbOs ? 'Detecting…' : 'Detect USB'}</span>
            </button>

            <button
              type="button"
              onClick={() => setOsiScannerOpen(true)}
              className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 sm:px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Radar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Scan 7 OSI Layers</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCommercialModalTab('installers');
                setCommercialModalOpen(true);
              }}
              className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 sm:px-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/25 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Briefcase className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Commercial &amp; Certs</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStorefrontSection('beta');
                setStorefrontOpen(true);
              }}
              className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 sm:px-2.5 rounded-lg border border-blue-200 dark:border-blue-900/70 bg-blue-50/50 dark:bg-blue-950/25 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Rocket className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Storefront &amp; Beta</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setWorkshopOpsTab('audit');
                setWorkshopOpsOpen(true);
              }}
              className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 sm:px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Audit &amp; Safety</span>
            </button>

            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('powerstage:open-command-palette'))}
              title="Open Quick Jump Command Palette (Ctrl+K)"
              className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 sm:px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Quick Jump</span>
              <span className="hidden md:inline font-mono text-[10px] text-slate-400">Ctrl+K</span>
            </button>
          </div>

          {/* Live Unboxed Posture Metadata + Primary Action */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="hidden xl:flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span className={liveChannels.length > 0 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                {liveChannels.length > 0 ? `${liveChannels.length} live (${liveChannels[0].shortLabel})` : 'Standby'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={adbDebugEnabled ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                ADB {adbDebugEnabled ? 'ON' : 'Standby'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={adminIsActive ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                {adminIsActive ? 'Device Owner' : 'Standard'}
              </span>
              {connectionLocked && onTerminateConnection && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onTerminateConnection}
                    className="font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    Disconnect ({lockedSessionChannels[0]?.label || 'Locked'})
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => unifiedLifecycleTrigger.openForChannel('auto')}
              className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 sm:px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Reset &amp; Provision</span>
            </button>

            <button
              type="button"
              onClick={() => void runUnifiedConnectAndElevate()}
              disabled={isConverging}
              className="min-h-[44px] sm:min-h-0 sm:h-8 px-3.5 sm:px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{isConverging ? 'Connecting…' : '1-Click Connect & Elevate'}</span>
            </button>
          </div>
        </div>
        )}

        {/* Live Convergence Banner (when active) */}
        {convergeMessage && (
          <div className="px-4 py-1.5 border-b border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 text-xs text-blue-900 dark:text-blue-200 flex items-center justify-between gap-3 shrink-0">
            <span className="truncate">{convergeMessage}</span>
            <button
              type="button"
              onClick={() => setConvergeMessage(null)}
              className="text-[11px] font-semibold opacity-75 hover:opacity-100 cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Multi-Station Live Tab Bar (Switch Instantly Between Open Workbenches Inside the Single Screen) */}
        <div className="px-3 sm:px-4 h-9 border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/60 flex items-center gap-1 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => onSelectTab('master-menu')}
            className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === 'master-menu'
                ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-800'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Home className="w-3.5 h-3.5" />
            <span>Overview Hub</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('all-features')}
            className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === 'all-features'
                ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-800'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>All Tools</span>
          </button>

          {openStationTabs
            .filter((t) => t !== 'master-menu' && t !== 'all-features')
            .map((tabId) => {
              const tool = findToolEntry(tabId);
              const label = tool?.label || tabId;
              const isCurrent = activeTab === tabId;
              return (
                <div
                  key={tabId}
                  className={`h-7 pl-2.5 pr-1 rounded-md text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                    isCurrent
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-semibold border border-slate-200 dark:border-slate-800'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-white/60 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectTab(tabId)}
                    className="cursor-pointer truncate max-w-[160px]"
                  >
                    {label}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseStationTab(tabId);
                    }}
                    aria-label={`Close ${label} tab`}
                    className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}

          <div className="ml-auto flex items-center gap-2 whitespace-nowrap shrink-0 pl-3">
            <div className="hidden md:flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>{activeStationMeta.group}</span>
              <span aria-hidden="true">/</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {activeStationMeta.shortTag}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setStageFullScreen((v) => !v)}
              aria-label={stageFullScreen ? 'Exit full screen' : 'Expand active tab to full screen'}
              title={stageFullScreen ? 'Exit Full Screen (Esc)' : 'Expand to Full Screen'}
              className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                stageFullScreen
                  ? 'bg-blue-600 hover:bg-blue-700 text-white'
                  : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              {stageFullScreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Exit Full Screen</span>
                  <span className="hidden sm:inline font-mono text-[10px] opacity-80">Esc</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span className="hidden sm:inline">Full Screen</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Center Live Viewport Canvas */}
        <div
          ref={stageScrollRef}
          className={`min-h-0 flex-1 overflow-y-auto py-4 sm:py-5 ${
            stageFullScreen ? 'px-4 sm:px-8' : 'px-3 sm:px-6'
          }`}
        >
          {activeTab === 'master-menu' ? (
            <div className={`mx-auto space-y-6 ${stageFullScreen ? 'w-full max-w-none' : 'max-w-6xl'}`}>
              {/* Overview Header */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div className="space-y-1">
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                    <span className="font-medium text-blue-600 dark:text-blue-400">
                      Unified Single-Screen Command Station
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{totalFeatureCount} fused features</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {selectedOem.manufacturer} {selectedOem.name}
                    </span>
                  </div>
                  <h1 className="font-[family-name:var(--font-display)] text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                    PowerStage Master Hub
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
                    Every workbench, protocol, 1-click workflow, live shell, and telemetry feed runs directly inside this single screen. Select any station from the rail or below to open it inline.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setStageFullScreen((v) => !v)}
                    className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      stageFullScreen
                        ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {stageFullScreen ? (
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
                  <button
                    type="button"
                    onClick={() => onSelectTab('resource-arbitration')}
                    className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    <span>URAL &amp; Central Brain</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('resource-arbitration')}
                    className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    <span>URAL &amp; Central Brain</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('shop-intake')}
                    className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    <span>Shop Intake Wizard</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('all-features')}
                    className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>All Tools ({allToolsDirectoryCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('command-console')}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Console Bridge</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('staging')}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Staging Hub</span>
                  </button>
                </div>
              </div>

              {/* 1-Click Job Workflows Strip */}
              {jobWorkflows.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      1-Click Job Workflows
                    </h2>
                    <button
                      type="button"
                      onClick={() => onSelectTab('job-workflows')}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Manage Workflows
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {jobWorkflows.slice(0, 4).map((wf) => {
                      const isRunning = runningWorkflowId === wf.id;
                      return (
                        <button
                          key={wf.id}
                          type="button"
                          disabled={Boolean(runningWorkflowId)}
                          onClick={() => void handleRunQuickWorkflow(wf)}
                          className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-blue-400 dark:hover:border-blue-600 text-left space-y-1 transition-colors cursor-pointer disabled:opacity-60 group"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                              {wf.name}
                            </span>
                            <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {isRunning ? workflowProgressLabel || 'Running…' : `${wf.steps.length} steps`}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                            {wf.subtitle}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                  {lastWorkflowReport && (
                    <div className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs flex items-center justify-between gap-2">
                      <span className="text-slate-700 dark:text-slate-300 truncate">
                        {lastWorkflowReport.summary}
                      </span>
                      <button
                        type="button"
                        onClick={() => setLastWorkflowReport(null)}
                        className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* Pinned & Recent Favorites */}
              {pinnedQuickItems.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Pinned &amp; Recent Stations
                    </h2>
                    {pinnedKeys.join(',') !== DEFAULT_STARTER_PINS.join(',') && (
                      <button
                        type="button"
                        onClick={() => setPinnedKeys(savePinnedStations([...DEFAULT_STARTER_PINS]))}
                        className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        Reset pins
                      </button>
                    )}
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden">
                    {pinnedQuickItems.map(({ item, isPinned }) => (
                      <div
                        key={`pin:${item.key}`}
                        className="bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900 px-3.5 py-3 flex items-center justify-between gap-2 transition-colors group"
                      >
                        <button
                          type="button"
                          onClick={() => launchAndTrack(item.key, item.onSelect)}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {item.kindLabel} · {item.subtitle}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleTogglePin(e, item.key)}
                          aria-label={isPinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
                          className={`p-1 rounded cursor-pointer shrink-0 ${
                            isPinned ? 'text-amber-500' : 'text-slate-400 hover:text-slate-700'
                          }`}
                        >
                          <Star className={`w-3.5 h-3.5 ${isPinned ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Full Categorized Station Matrix */}
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    All Polymerized Stations &amp; Tools ({visibleCount})
                  </h2>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Click any item to launch inline inside this screen
                  </span>
                </div>

                {filteredGroups.map((grp) => (
                  <div
                    key={`overview:${grp.id}`}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden"
                  >
                    <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex flex-wrap items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {grp.indexCode}. {grp.title}
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {grp.summary}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                        {grp.items.length} items
                      </span>
                    </div>

                    <div className="bg-slate-100 dark:bg-slate-800/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px">
                      {grp.items.map((item) => {
                        const ready = isTileReady(item.requiresLink);
                        return (
                          <button
                            key={`card:${item.key}`}
                            type="button"
                            onClick={() => launchAndTrack(item.key, item.onSelect)}
                            className="bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900 px-3.5 py-3 text-left flex flex-col justify-between gap-1.5 transition-colors cursor-pointer group"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                                  {item.title}
                                </span>
                                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 shrink-0" />
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                                {item.detail}
                              </p>
                            </div>
                            <div className="text-[10px] text-slate-400 dark:text-slate-500 flex items-center gap-1.5 pt-0.5">
                              <span>{item.kindLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{item.subtitle}</span>
                              {ready && item.requiresLink !== 'none' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-emerald-600 dark:text-emerald-400 font-medium shrink-0">
                                    Live
                                  </span>
                                </>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </section>
            </div>
          ) : activeTab === 'all-features' ? (
            <AllFeaturesMenuView
              activeTab={activeTab}
              onSelectFeature={onSelectTab}
              quickActions={allToolsQuickActions}
              onClose={() => onSelectTab('master-menu')}
              isFullScreen={stageFullScreen}
              onToggleFullScreen={() => setStageFullScreen((v) => !v)}
            />
          ) : (
            <div className={`mx-auto ${stageFullScreen ? 'w-full max-w-none' : 'max-w-7xl'}`}>
              {/* Compact Inline Back-to-Overview Breadcrumb when inside a station */}
              <div className="mb-3 pb-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectTab('master-menu')}
                    className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Overview</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('all-features')}
                    className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
                  >
                    <LayoutGrid className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>All Tools</span>
                  </button>
                  <span className="text-xs text-slate-400" aria-hidden="true">/</span>
                  <h2 className="font-[family-name:var(--font-display)] text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activeStationMeta.title}
                  </h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="hidden sm:inline text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {activeStationMeta.shortTag}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStageFullScreen((v) => !v)}
                    className={`h-7 px-2.5 rounded-md border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      stageFullScreen
                        ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {stageFullScreen ? (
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
                </div>
              </div>

              {activeWorkbench}
            </div>
          )}
        </div>

        {/* Docked Polymerized Command Shell + Single-Stream Telemetry + Live Channels Console */}
        {!stageFullScreen && (
        <section
          aria-label="Polymerized Command Shell and Single-Stream Telemetry Dock"
          className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shrink-0"
        >
          {/* Compact Always-Accessible 1-Row Command & Telemetry Bar */}
          <div className="px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2">
            {/* Inline Quick Shell Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cmd = quickShellInput;
                setQuickShellInput('');
                void handleRunQuickShell(cmd);
              }}
              className="flex items-center gap-1.5 flex-1 min-w-[220px] max-w-xl"
            >
              <button
                type="button"
                onClick={() => {
                  const idx = QUICK_SHELL_LANES.findIndex((l) => l.id === quickShellLane);
                  const next = QUICK_SHELL_LANES[(idx + 1) % QUICK_SHELL_LANES.length];
                  handleSelectQuickShellLane(next.id);
                }}
                title="Click to cycle shell plane (PowerShell / ADB / Serial / Auto)"
                className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400 cursor-pointer shrink-0"
              >
                {activeLaneMeta.promptTag}
              </button>
              <input
                type="text"
                value={quickShellInput}
                onChange={(e) => setQuickShellInput(e.target.value)}
                onKeyDown={handleQuickShellKeyDown}
                placeholder={activeLaneMeta.placeholder}
                aria-label="Docked quick shell command"
                className="flex-1 min-w-0 h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={quickShellRunning || !quickShellInput.trim()}
                className="h-7 px-2.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-[11px] font-semibold cursor-pointer shrink-0"
              >
                {quickShellRunning ? '…' : 'Run'}
              </button>
            </form>

            {/* Live Single-Stream Brain Posture + Dock Drawer Tabs */}
            <div className="flex items-center gap-2 shrink-0 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setDockTab('stream');
                  setDockExpanded(true);
                }}
                className="hidden sm:inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer max-w-[260px]"
              >
                <Activity className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className={`font-mono tabular-nums font-semibold ${postureTextClass}`}>
                  {brainSnap.posture} {brainSnap.healthScore}
                </span>
                <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                <span className="truncate text-slate-500 dark:text-slate-400">
                  {latestStreamItem ? latestStreamItem.message : 'Single stream ready'}
                </span>
              </button>

              <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900 p-0.5">
                {(
                  [
                    { id: 'shell', label: 'Shell' },
                    { id: 'stream', label: `Stream (${mergedTelemetry.length})` },
                    { id: 'channels', label: `Links (${liveChannels.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      if (dockExpanded && dockTab === t.id) {
                        setDockExpanded(false);
                      } else {
                        setDockTab(t.id);
                        setDockExpanded(true);
                      }
                    }}
                    className={`h-6 px-2 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                      dockExpanded && dockTab === t.id
                        ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setDockExpanded((v) => !v)}
                aria-label={dockExpanded ? 'Collapse docked console' : 'Expand docked console'}
                className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                {dockExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Expanded Polymerized Dock Content */}
          {dockExpanded && (
            <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 max-h-[260px] overflow-y-auto px-3 sm:px-4 py-3">
              {dockTab === 'shell' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {QUICK_SHELL_LANES.map((lane) => (
                        <button
                          key={lane.id}
                          type="button"
                          onClick={() => handleSelectQuickShellLane(lane.id)}
                          className={`h-6 px-2.5 rounded-md text-[11px] font-semibold cursor-pointer border ${
                            quickShellLane === lane.id
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          {lane.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenModal('command_bus')}
                      className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Open Dual-Plane Command Bar
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeLaneMeta.presets.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        disabled={quickShellRunning}
                        onClick={() => void handleRunQuickShell(preset.cmd)}
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-blue-400 text-[11px] font-mono text-slate-700 dark:text-slate-300 cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {pendingDestructiveCmd && (
                    <div className="p-3 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-rose-800 dark:text-rose-300">
                          Safety Gate · {pendingDestructiveCmd.risk.title}
                        </div>
                        <span className="font-mono text-[11px] text-rose-700 dark:text-rose-400">
                          {pendingDestructiveCmd.risk.category}
                        </span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300">
                        {pendingDestructiveCmd.risk.impactSummary}
                      </p>
                      <div className="font-mono text-[11px] p-2 rounded bg-white dark:bg-slate-950 border border-rose-200 dark:border-rose-900 text-slate-900 dark:text-slate-100 break-all">
                        {pendingDestructiveCmd.cmd}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingDestructiveCmd(null)}
                          className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleRunQuickShell(
                              pendingDestructiveCmd.cmd,
                              pendingDestructiveCmd.lane,
                              true
                            )
                          }
                          className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          Confirm &amp; Execute
                        </button>
                      </div>
                    </div>
                  )}

                  {quickShellOutput ? (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className={quickShellOutput.ok ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                          {quickShellOutput.modeTag} · {quickShellOutput.rawInput}
                        </span>
                        <div className="flex items-center gap-2 text-slate-500">
                          <span className="tabular-nums">{quickShellOutput.durationMs}ms</span>
                          <button
                            type="button"
                            onClick={() => {
                              setQuickShellOutput(null);
                              setQuickShellRecovery(null);
                            }}
                            className="font-sans font-semibold hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                      <pre className="p-2.5 max-h-32 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[11px] text-slate-800 dark:text-slate-200">
                        {quickShellOutput.output}
                      </pre>
                      {quickShellRecovery && (
                        <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 bg-amber-50/70 dark:bg-amber-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <span className="font-bold text-amber-800 dark:text-amber-300">
                              Recovery Guidance ({quickShellRecovery.errorClass}):
                            </span>{' '}
                            <span className="text-slate-700 dark:text-slate-300">
                              {quickShellRecovery.recoverySteps[0]}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setWorkshopRecoveryError(quickShellOutput.output);
                              setWorkshopOpsTab('recovery');
                              setWorkshopOpsOpen(true);
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Open Full Recovery Playbook
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Run any PowerShell, ADB, Serial COM, or prefixed command above — destructive firmware/wipe commands trigger an automatic confirmation gate, and failures open instant recovery guidance.
                    </p>
                  )}
                </div>
              )}

              {dockTab === 'stream' && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className={`font-mono tabular-nums font-semibold ${postureTextClass}`}>
                        {brainSnap.posture} ({brainSnap.healthScore}/100)
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-slate-600 dark:text-slate-400">{brainSnap.headline}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setStreamFilter('all')}
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                          streamFilter === 'all'
                            ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        All ({mergedTelemetry.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setStreamFilter('issues')}
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                          streamFilter === 'issues'
                            ? 'bg-amber-600 text-white'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        Issues ({actionableIssues.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          singleStreamBrain.clearSuppressedStreamNoise();
                          onClearTelemetry();
                        }}
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  {visibleStreamItems.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                      {streamFilter === 'issues'
                        ? 'Zero active issues across all streams and telemetry.'
                        : 'Single stream is idle and listening across L1–L7.'}
                    </p>
                  ) : (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-100 dark:divide-slate-800/80">
                      {visibleStreamItems.slice(0, 30).map((item) => (
                        <div
                          key={item.id}
                          className="px-3 py-1.5 text-[11px] flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="font-mono text-slate-400 mr-2">{item.osiCode}</span>
                            <span className="font-medium text-slate-600 dark:text-slate-400 mr-2">
                              {item.source}
                            </span>
                            <span
                              className={
                                item.level === 'error'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : item.level === 'warn'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : item.level === 'success'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-slate-800 dark:text-slate-200'
                              }
                            >
                              {item.message}
                            </span>
                          </div>
                          <span className="font-mono tabular-nums text-[10px] text-slate-400 shrink-0">
                            {item.timeText}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {dockTab === 'channels' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Live Transport Mesh ({liveChannels.length} / {bridgeSnap.channels.length} online)
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleAutoConnectThisPhone()}
                        className="h-7 px-2.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Wifi className="w-3 h-3" />
                        <span>Auto-Connect This Phone (mDNS)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleProbeAllChannels()}
                        className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Probe All</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setOsiScannerOpen(true)}
                        className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Radar className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                        <span>Scan 7 OSI Layers</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectTab('command-console')}
                        className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Radio className="w-3 h-3" />
                        <span>Bridge Setup</span>
                      </button>
                    </div>
                  </div>

                  {channelBusyMsg && (
                    <div className="text-[11px] text-blue-700 dark:text-blue-300 font-mono">
                      {channelBusyMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {bridgeSnap.channels.map((ch) => {
                      const online = ch.status === 'connected' || ch.status === 'ready';
                      return (
                        <div
                          key={ch.id}
                          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {ch.shortLabel}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              {ch.detail || ch.statusText}
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-mono font-semibold shrink-0 ${
                              online
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {online ? 'LIVE' : 'STANDBY'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
        )}
      </div>

      <OsiSevenLayerScannerPrompt
        isOpen={osiScannerOpen}
        onClose={() => setOsiScannerOpen(false)}
        selectedOem={selectedOem}
        targetPlatform={targetPlatform}
        onSelectTab={onSelectTab}
        onOpenModal={onOpenModal}
        onAutoDetectUsb={onAutoDetectUsb}
        onOpenLifecycle={() => unifiedLifecycleTrigger.openForChannel('auto')}
        onLogTelemetry={onLogTelemetry}
      />

      <CommercialLaunchModal
        isOpen={commercialModalOpen}
        initialTab={commercialModalTab}
        onClose={() => setCommercialModalOpen(false)}
        selectedOem={selectedOem}
        targetPlatform={targetPlatform}
        commercialProductionMode={commercialProductionMode}
        onToggleCommercialProductionMode={handleToggleCommercialProductionMode}
        onOpenBillingModal={() => {
          setCommercialModalOpen(false);
          if (onOpenBilling) {
            onOpenBilling();
          } else {
            onOpenModal('iap_licensing');
          }
        }}
        onOpenTermsModal={() => {
          setCommercialModalOpen(false);
          if (onOpenTerms) {
            onOpenTerms();
          } else {
            onOpenModal('legal_disclaimer');
          }
        }}
        onOpenLifecycleModal={() => {
          setCommercialModalOpen(false);
          unifiedLifecycleTrigger.openForChannel('auto');
        }}
        onSelectTab={onSelectTab}
        onLogTelemetry={onLogTelemetry}
      />

      <CommercialStorefrontModal
        isOpen={storefrontOpen}
        initialSection={storefrontSection}
        onClose={() => setStorefrontOpen(false)}
        onEnterWorkbench={() => onSelectTab('master-menu')}
        onOpenShopIntake={() => onSelectTab('shop-intake')}
        onOpenBillingModal={() => {
          if (onOpenBilling) {
            onOpenBilling();
          } else {
            onOpenModal('iap_licensing');
          }
        }}
        onOpenInstallers={() => {
          setCommercialModalTab('installers');
          setCommercialModalOpen(true);
        }}
        onLogTelemetry={onLogTelemetry}
      />

      <WorkshopOperationsModal
        isOpen={workshopOpsOpen}
        initialTab={workshopOpsTab}
        initialRecoveryError={workshopRecoveryError}
        onClose={() => setWorkshopOpsOpen(false)}
        onSelectTab={onSelectTab}
        onOpenCommercialLaunch={() => setCommercialModalOpen(true)}
        onRunSafeCommand={(cmd) => void handleRunQuickShell(cmd, 'auto')}
      />
    </div>
  );
};
