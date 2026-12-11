/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Layers,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Star,
  Terminal,
  Trash2,
  Usb,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type { OEMProfile } from '../types';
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
  WORKSPACE_GROUPS,
  type WorkspaceGroupId,
} from '../constants/workspaceCatalog';
import type { TabKey } from './TopNav';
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
  DEFAULT_STARTER_PINS,
  isTileKeyEssential,
  loadExpandedCategoryRows,
  loadPinnedStations,
  loadRecentStations,
  loadWorkspaceComplexityMode,
  recordRecentStation,
  saveExpandedCategoryRows,
  savePinnedStations,
  saveWorkspaceComplexityMode,
  togglePinnedStation,
  type CategoryRowId,
  type WorkspaceComplexityMode,
} from '../utils/workspacePreferences';
import {
  executeJobWorkflow,
  loadJobWorkflows,
  type JobWorkflowDefinition,
  type JobWorkflowRunReport,
} from '../utils/jobWorkflowEngine';
import type { CommandPlane, DualPlaneCommandResult } from '../utils/dualPlaneCommandBus';
import {
  buildAppCompatSdbAuditCommand,
  buildDseTestSigningCommand,
  buildLegacyCompatInspectCommand,
  buildWindowsGodModeCommand,
  buildWow64SubsystemAuditCommand,
} from '../utils/windowsHostShortcuts';
import { SingleStreamBrainPanel } from './console/SingleStreamBrainPanel';

type QuickShellLane = Extract<CommandPlane, 'powershell' | 'adb' | 'serial' | 'auto'>;

const QUICK_SHELL_STORAGE_KEY = 'powerstage_quick_shell_plane_v1';

const QUICK_SHELL_LANES: Array<{
  id: QuickShellLane;
  label: string;
  promptTag: string;
  placeholder: string;
  presets: Array<{ label: string; cmd: string }>;
}> = [
  {
    id: 'powershell',
    label: 'PowerShell (Host)',
    promptTag: 'ps>',
    placeholder: 'Type PowerShell command on host PC, e.g. adb devices -l or $PSVersionTable.PSVersion',
    presets: [
      { label: 'adb devices -l', cmd: 'adb devices -l' },
      { label: 'USB PnP Devices', cmd: 'Get-PnpDevice -PresentOnly | Select-Object -First 8 FriendlyName,Status' },
      { label: '$PSVersionTable', cmd: '$PSVersionTable.PSVersion' },
      { label: 'ADB Services', cmd: "Get-Service | Where-Object Name -like '*adb*'" },
      { label: 'God Mode Folder', cmd: buildWindowsGodModeCommand('Desktop') },
      { label: 'WoW64 Audit', cmd: buildWow64SubsystemAuditCommand() },
      { label: 'DSE Signing Audit', cmd: buildDseTestSigningCommand('audit') },
      { label: 'AppCompat .sdb', cmd: buildAppCompatSdbAuditCommand() },
      { label: 'Legacy Mode Layers', cmd: buildLegacyCompatInspectCommand() },
    ],
  },
  {
    id: 'adb',
    label: 'ADB Shell',
    promptTag: 'adb>',
    placeholder: 'Type Android shell command, e.g. getprop ro.product.model or pm list packages -3',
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
    placeholder: 'Send UART / AT frame to open COM port, e.g. AT+CGMI or ATI',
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
    placeholder: 'Auto-route or prefix with ps:, adb:, fastboot:, serial:, host:, or app:',
    presets: [
      { label: 'ps: adb devices', cmd: 'ps: adb devices -l' },
      { label: 'adb: serialno', cmd: 'adb: getprop ro.serialno' },
      { label: 'fastboot: unlocked', cmd: 'fastboot: getvar:unlocked' },
      { label: 'adb: battery', cmd: 'adb: dumpsys battery | head -n 8' },
    ],
  },
];

function loadSavedQuickShellLane(): QuickShellLane {
  try {
    const raw = localStorage.getItem(QUICK_SHELL_STORAGE_KEY);
    if (raw === 'powershell' || raw === 'adb' || raw === 'serial' || raw === 'auto') {
      return raw;
    }
  } catch {
    // ignore SSR/storage errors
  }
  return 'powershell';
}

export type TargetPlatform = 'android' | 'ios';

export interface UnifiedStationMenuViewProps {
  selectedOem: OEMProfile;
  allOemProfiles: OEMProfile[];
  onSelectOem: (profile: OEMProfile) => void;
  targetPlatform: TargetPlatform;
  onChangeTargetPlatform: (platform: TargetPlatform) => void;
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
  onOpenOverlayTab: (tab: TabKey) => void;
  onOpenModal: (modalId: CentralModalActionId) => void;
  onExecuteDirectAction: (action: DirectCommandActionMeta) => void;
  onOpenToolDrawer: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

interface UnifiedTileItem {
  key: string;
  title: string;
  subtitle: string;
  detail: string;
  kindLabel: 'Action' | 'Window' | 'Dialog';
  requiresLink: 'none' | 'adb_or_host' | 'usb' | 'host';
  isEssential: boolean;
  searchBlob: string;
  onSelect: () => void;
}

interface CategoryRowSpec {
  id: CategoryRowId;
  indexCode: string;
  title: string;
  summary: string;
  icon: React.ComponentType<{ className?: string }>;
  items: UnifiedTileItem[];
}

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

function inferLinkRequirement(
  keywords: string[],
  id: string
): UnifiedTileItem['requiresLink'] {
  const hay = `${id} ${keywords.join(' ')}`.toLowerCase();
  if (
    hay.includes('uac') ||
    hay.includes('winusb') ||
    hay.includes('udev') ||
    hay.includes('host')
  ) {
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

export const UnifiedStationMenuView: React.FC<UnifiedStationMenuViewProps> = ({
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
  onOpenOverlayTab,
  onOpenModal,
  onExecuteDirectAction,
  onOpenToolDrawer,
  onLogTelemetry,
}) => {
  const [bridgeSnap, setBridgeSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [internalComplexity, setInternalComplexity] =
    useState<WorkspaceComplexityMode>(() => loadWorkspaceComplexityMode());
  const complexityMode = controlledComplexity ?? internalComplexity;

  const setComplexity = (nextMode: WorkspaceComplexityMode) => {
    setInternalComplexity(nextMode);
    saveWorkspaceComplexityMode(nextMode);
    onChangeComplexityMode?.(nextMode);
  };

  const [pinnedKeys, setPinnedKeys] = useState<string[]>(() => loadPinnedStations());
  const [recentKeys, setRecentKeys] = useState<string[]>(() => loadRecentStations());
  const [searchQuery, setSearchQuery] = useState('');
  const [readyOnly, setReadyOnly] = useState(false);
  const [isConverging, setIsConverging] = useState(false);
  const [convergeMessage, setConvergeMessage] = useState<string | null>(null);
  const [expandedRows, setExpandedRows] = useState<Record<CategoryRowId, boolean>>(() =>
    loadExpandedCategoryRows()
  );
  const [jobWorkflows, setJobWorkflows] = useState<JobWorkflowDefinition[]>(() =>
    loadJobWorkflows()
  );
  const [runningWorkflowId, setRunningWorkflowId] = useState<string | null>(null);
  const [workflowProgressLabel, setWorkflowProgressLabel] = useState<string | null>(null);
  const [lastWorkflowReport, setLastWorkflowReport] =
    useState<JobWorkflowRunReport | null>(null);
  const [quickShellLane, setQuickShellLane] = useState<QuickShellLane>(() =>
    loadSavedQuickShellLane()
  );
  const [quickShellInput, setQuickShellInput] = useState('');
  const [quickShellRunning, setQuickShellRunning] = useState(false);
  const [quickShellHistory, setQuickShellHistory] = useState<string[]>([]);
  const [quickShellHistIdx, setQuickShellHistIdx] = useState(-1);
  const [quickShellOutput, setQuickShellOutput] =
    useState<DualPlaneCommandResult | null>(null);
  const rowRefs = useRef<Partial<Record<CategoryRowId, HTMLElement | null>>>({});

  useEffect(() => {
    return unifiedConsoleBridge.subscribe(setBridgeSnap);
  }, []);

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
    if (!jumpRequest) return;
    setExpandedRows((prev) => {
      const next = { ...prev, [jumpRequest.category]: true };
      saveExpandedCategoryRows(next);
      return next;
    });
    const el = rowRefs.current[jumpRequest.category];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [jumpRequest]);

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

  const isTileReady = (req: UnifiedTileItem['requiresLink']): boolean => {
    if (req === 'none') return true;
    if (req === 'host') return linkCapability.hasHost;
    if (req === 'usb') return linkCapability.hasUsb || linkCapability.hasHost;
    return linkCapability.hasAdbOrHost;
  };

  const getReadinessText = (
    req: UnifiedTileItem['requiresLink']
  ): { text: string; ready: boolean } => {
    const ready = isTileReady(req);
    if (ready) {
      return {
        text: req === 'none' ? 'Ready' : 'Live Link Ready',
        ready: true,
      };
    }
    if (req === 'host') return { text: 'Needs Host Bridge', ready: false };
    if (req === 'usb') return { text: 'Needs USB', ready: false };
    return { text: 'Needs Link', ready: false };
  };

  const runUnifiedConnectAndElevate = async () => {
    if (isConverging) return;
    setIsConverging(true);
    setConvergeMessage(null);
    try {
      await unifiedConsoleBridge.autoPickBestChannel({
        connectLocalIfNeeded: true,
        preferExisting: true,
      });
      const pkg = 'com.powerstage.staging';
      const result = await runUnifiedMasterConvergence({
        channelId: 'auto',
        packageName: pkg,
        setupPackage: selectedOem.setupPackage,
        onProgress: (phases: UnifiedPhaseState[]) => {
          const active =
            phases.find((p) => p.status === 'running') || phases[phases.length - 1];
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
        result.overallStatus === 'UNIFIED_READY' ? 'success' : 'warn',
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
    return () =>
      window.removeEventListener('powerstage:run-unified-convergence', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRunQuickWorkflow = async (wf: JobWorkflowDefinition) => {
    if (runningWorkflowId) return;
    setRunningWorkflowId(wf.id);
    setLastWorkflowReport(null);
    setWorkflowProgressLabel(`Starting ${wf.name}...`);
    onLogTelemetry?.('action', `Running 1-click job "${wf.name}"...`, `workflow:${wf.id}`);

    try {
      const report = await executeJobWorkflow({
        workflow: wf,
        oemProfile: selectedOem,
        onOpenTab: onOpenOverlayTab,
        onStepProgress: (idx, total, step) => {
          setWorkflowProgressLabel(`Step ${idx + 1}/${total}: ${step.label}`);
        },
      });
      setLastWorkflowReport(report);
      onLogTelemetry?.(report.ok ? 'success' : 'warn', report.summary, `workflow:${wf.id}`);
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

  const handleRunQuickShell = async (rawCmd: string, laneOverride?: QuickShellLane) => {
    const trimmed = rawCmd.trim();
    if (!trimmed || quickShellRunning) return;
    const lane = laneOverride ?? quickShellLane;
    setQuickShellRunning(true);
    setQuickShellHistory((prev) =>
      [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 20)
    );
    setQuickShellHistIdx(-1);

    try {
      const res = await unifiedConsoleBridge.executeCommand(trimmed, {
        preferredPlane: lane,
      });
      setQuickShellOutput(res);
      onLogTelemetry?.(
        res.ok ? 'action' : 'warn',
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
    action();
  };

  const handleTogglePin = (e: React.MouseEvent, tileKey: string) => {
    e.stopPropagation();
    setPinnedKeys((prev) => togglePinnedStation(prev, tileKey));
  };

  const categoryRows = useMemo<CategoryRowSpec[]>(() => {
    const quickItems: UnifiedTileItem[] = DIRECT_COMMAND_ACTIONS.map((action) => {
      const req: UnifiedTileItem['requiresLink'] =
        action.kind === 'audit_windows_uac' || action.kind === 'trigger_windows_uac'
          ? 'host'
          : action.kind === 'verification_suite' ||
              action.kind === 'foreman_diagnose' ||
              action.kind === 'modal' ||
              action.kind === 'console_bridge' ||
              action.kind === 'protocol_settings' ||
              action.kind === 'it_breakthrough' ||
              action.kind === 'file_transfer' ||
              action.kind === 'custom_launcher' ||
              action.kind === 'job_workflows'
            ? 'none'
            : 'adb_or_host';
      const key = `action:${action.id}`;
      return {
        key,
        title: action.title,
        subtitle: action.category,
        detail: action.plainDetail,
        kindLabel:
          action.kind === 'modal'
            ? 'Dialog'
            : action.kind === 'console_bridge' ||
                action.kind === 'protocol_settings' ||
                action.kind === 'it_breakthrough' ||
                action.kind === 'file_transfer' ||
                action.kind === 'custom_launcher' ||
                action.kind === 'job_workflows' ||
                action.kind === 'non_adb_debug_enabler'
              ? 'Window'
              : 'Action',
        requiresLink: req,
        isEssential: isTileKeyEssential(key),
        searchBlob: `${action.id} ${action.title} ${action.category} ${action.plainDetail} ${action.technicalDetail}`.toLowerCase(),
        onSelect: () => {
          if (
            action.kind === 'single_prompt_bootstrap' ||
            action.kind === 'unify_everything'
          ) {
            void runUnifiedConnectAndElevate();
            return;
          }
          if (action.kind === 'console_bridge') {
            onOpenOverlayTab('command-console');
            return;
          }
          if (action.kind === 'protocol_settings') {
            onOpenOverlayTab('sdk-oem');
            return;
          }
          if (action.kind === 'it_breakthrough') {
            onOpenOverlayTab('it-breakthrough');
            return;
          }
          if (action.kind === 'file_transfer') {
            onOpenOverlayTab('file-transfer');
            return;
          }
          if (action.kind === 'custom_launcher') {
            onOpenOverlayTab('custom-launcher');
            return;
          }
          if (action.kind === 'job_workflows') {
            onOpenOverlayTab('job-workflows');
            return;
          }
          if (action.kind === 'non_adb_debug_enabler') {
            onOpenOverlayTab('switchboard');
            return;
          }
          onExecuteDirectAction(action);
        },
      };
    });

    const groupRows: CategoryRowSpec[] = WORKSPACE_GROUPS.map((grp) => {
      const workbenchTiles: UnifiedTileItem[] = grp.subGroups.flatMap((sg) =>
        sg.tools
          .filter((t) => t.id !== 'master-menu')
          .map((tool) => {
            const key = `tab:${tool.id}`;
            return {
              key,
              title: tool.label,
              subtitle: tool.shortTag,
              detail: tool.plainSummary || tool.description,
              kindLabel: 'Window',
              requiresLink: inferLinkRequirement(tool.keywords, tool.id),
              isEssential: isTileKeyEssential(key),
              searchBlob: `${tool.id} ${tool.label} ${tool.shortTag} ${tool.description} ${tool.plainSummary} ${tool.subGroupTitle} ${tool.keywords.join(' ')}`.toLowerCase(),
              onSelect: () => onOpenOverlayTab(tool.id),
            };
          })
      );

      const modalDomains = MODAL_DOMAIN_BY_GROUP[grp.id] || [];
      const modalTiles: UnifiedTileItem[] = ALL_CENTRAL_MODAL_LAUNCHERS.filter((m) =>
        modalDomains.includes(m.domain)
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
        summary: grp.summary,
        icon: GROUP_ICONS[grp.id],
        items: [...workbenchTiles, ...modalTiles],
      };
    });

    return [
      {
        id: 'quick_actions',
        indexCode: '00',
        title: 'Quick Actions & Autopilot',
        summary:
          'One-click Connect & Elevate, Reset & Provision, OOBE setup skip, and file transfer.',
        icon: GROUP_ICONS.quick_actions,
        items: quickItems,
      },
      ...groupRows,
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkCapability, onOpenOverlayTab, onOpenModal, onExecuteDirectAction]);

  const tileByKey = useMemo(() => {
    const map = new Map<string, UnifiedTileItem>();
    for (const row of categoryRows) {
      for (const item of row.items) {
        map.set(item.key, item);
      }
    }
    return map;
  }, [categoryRows]);

  const quickStripItems = useMemo(() => {
    const combinedKeys = [...pinnedKeys, ...recentKeys.filter((k) => !pinnedKeys.includes(k))];
    const resolved: Array<{ item: UnifiedTileItem; isPinned: boolean }> = [];
    for (const key of combinedKeys) {
      const found = tileByKey.get(key);
      if (!found) continue;
      if (complexityMode === 'simple' && !found.isEssential) continue;
      resolved.push({ item: found, isPinned: pinnedKeys.includes(key) });
      if (resolved.length >= 8) break;
    }
    return resolved;
  }, [pinnedKeys, recentKeys, tileByKey, complexityMode]);

  const normalizedQuery = searchQuery.trim().toLowerCase().replace(/[-_/]+/g, ' ');

  const { filteredRows, visibleStationsCount, totalModeStationsCount, hiddenAdvancedMatches } =
    useMemo(() => {
      let modeTotal = 0;
      let visibleCount = 0;
      let hiddenMatches = 0;

      const rows = categoryRows
        .map((row) => {
          const items = row.items.filter((item) => {
            const matchesMode = complexityMode === 'advanced' || item.isEssential;
            if (matchesMode) modeTotal++;

            const matchesQuery =
              !normalizedQuery ||
              item.searchBlob.replace(/[-_/]+/g, ' ').includes(normalizedQuery);
            const matchesReady = !readyOnly || isTileReady(item.requiresLink);

            if (!matchesMode) {
              if (normalizedQuery && matchesQuery && matchesReady) {
                hiddenMatches++;
              }
              return false;
            }
            if (!matchesReady || !matchesQuery) return false;
            visibleCount++;
            return true;
          });
          return { ...row, items };
        })
        .filter((row) => row.items.length > 0);

      return {
        filteredRows: rows,
        visibleStationsCount: visibleCount,
        totalModeStationsCount: modeTotal,
        hiddenAdvancedMatches: hiddenMatches,
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [categoryRows, complexityMode, normalizedQuery, readyOnly, linkCapability]);

  const setAllExpanded = (open: boolean) => {
    const next: Record<CategoryRowId, boolean> = {
      quick_actions: open,
      connect: open,
      stage: open,
      hardware: open,
      fleet: open,
      compliance: open,
    };
    setExpandedRows(next);
    saveExpandedCategoryRows(next);
  };

  const toggleRowExpanded = (id: CategoryRowId) => {
    setExpandedRows((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveExpandedCategoryRows(next);
      return next;
    });
  };

  return (
    <div className="w-full space-y-6">
      {/* Unified Command Hub Hero (Single Primary Focal Anchor + Complexity Toggle) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
        <div className="px-5 py-5 sm:px-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-blue-600 dark:text-blue-400">
                {complexityMode === 'simple' ? 'Simple Bench' : 'Full Hardware Lab'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {totalModeStationsCount} stations
              </span>
              <span aria-hidden="true">·</span>
              {liveChannels.length > 0 ? (
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  {liveChannels.length} live ({liveChannels[0].shortLabel})
                </span>
              ) : (
                <span>Standby — offline ready</span>
              )}
              {connectionLocked && onTerminateConnection && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-600 dark:text-slate-300">
                    Session locked
                    {lockedSessionChannels[0] ? ` (${lockedSessionChannels[0].label})` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={onTerminateConnection}
                    className="font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    Disconnect
                  </button>
                </>
              )}
            </div>

            <h1 className="font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              PowerStage Workbench
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              {complexityMode === 'simple'
                ? 'Focused on everyday staging, file transfer, QC checks, and data wipes. Switch to Full Lab anytime for flashing and forensics.'
                : 'Showing all engineering stations, chipset flashers, DFIR extractors, RF/OBD field labs, and fleet provisioning tools.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* Simple Mode vs Full Hardware Lab Switcher */}
            <div
              role="group"
              aria-label="Workspace Complexity Mode"
              className="inline-flex items-center h-9 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900"
            >
              <button
                type="button"
                onClick={() => setComplexity('simple')}
                aria-pressed={complexityMode === 'simple'}
                className={`h-full px-3 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  complexityMode === 'simple'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Simple Mode
              </button>
              <button
                type="button"
                onClick={() => setComplexity('advanced')}
                aria-pressed={complexityMode === 'advanced'}
                className={`h-full px-3 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                  complexityMode === 'advanced'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Full Hardware Lab</span>
              </button>
            </div>

            {/* Single Primary Focal CTA */}
            <button
              type="button"
              onClick={() => void runUnifiedConnectAndElevate()}
              disabled={isConverging}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <Zap className="w-4 h-4" />
              <span>{isConverging ? 'Connecting…' : '1-Click Connect & Elevate'}</span>
            </button>
          </div>
        </div>

        {/* Clean Target Device & Quick Posture Row */}
        <div className="px-4 py-3 sm:px-6 bg-slate-50/60 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0 w-full lg:w-auto">
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeTargetPlatform('android')}
                className={`h-7 px-2.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  targetPlatform === 'android'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Android
              </button>
              <button
                type="button"
                onClick={() => onChangeTargetPlatform('ios')}
                className={`h-7 px-2.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  targetPlatform === 'ios'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Apple iOS
              </button>
            </div>

            {targetPlatform === 'android' && (
              <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-400 min-w-0 max-w-full flex-1 sm:flex-initial">
                <span className="font-medium shrink-0">Brand</span>
                <select
                  aria-label="Target device OEM profile"
                  value={selectedOem.id}
                  onChange={(e) => {
                    const match = allOemProfiles.find((p) => p.id === e.target.value);
                    if (match) onSelectOem(match);
                  }}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100 min-w-0 w-full sm:w-auto sm:max-w-[260px] truncate"
                >
                  {allOemProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.manufacturer} · {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <button
              type="button"
              onClick={onAutoDetectUsb}
              disabled={isDetectingUsbOs}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Usb className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{isDetectingUsbOs ? 'Detecting…' : 'Detect USB'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span className={adbDebugEnabled ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
              USB Debug {adbDebugEnabled ? 'ON' : 'Standby'}
            </span>
            <span aria-hidden="true">·</span>
            <span className={adminIsActive ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
              {adminIsActive ? 'Device Owner Armed' : 'Standard Mode'}
            </span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => unifiedLifecycleTrigger.openForChannel('auto')}
              className="font-medium text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset &amp; Provision</span>
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={onOpenToolDrawer}
              className="font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Quick Search ⌘K
            </button>
          </div>
        </div>

        {convergeMessage && (
          <div className="px-5 py-2.5 sm:px-6 border-t border-slate-200 dark:border-slate-800 bg-blue-50/70 dark:bg-blue-950/30 text-xs text-blue-900 dark:text-blue-200 flex items-center justify-between gap-3">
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
      </section>

      {/* Pinned Quick Shell Bar (PowerShell Host Default + ADB / Serial / Auto) */}
      {(() => {
        const activeLaneMeta =
          QUICK_SHELL_LANES.find((l) => l.id === quickShellLane) || QUICK_SHELL_LANES[0];
        return (
          <section
            aria-label="Quick Shell Command Bar"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden"
          >
            <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Terminal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Quick Shell</span>
                </div>
                <div
                  role="group"
                  aria-label="Quick Shell Target Plane"
                  className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900"
                >
                  {QUICK_SHELL_LANES.map((lane) => {
                    const selected = quickShellLane === lane.id;
                    return (
                      <button
                        key={lane.id}
                        type="button"
                        onClick={() => handleSelectQuickShellLane(lane.id)}
                        aria-pressed={selected}
                        className={`h-6 px-2.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                          selected
                            ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {lane.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenModal('command_bus')}
                className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>Open Full Command Bus</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            </div>

            <div className="p-4 sm:px-5 space-y-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const cmd = quickShellInput;
                  setQuickShellInput('');
                  void handleRunQuickShell(cmd);
                }}
                className="flex items-center gap-2"
              >
                <div className="relative flex-1 min-w-0">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 select-none">
                    {activeLaneMeta.promptTag}
                  </span>
                  <input
                    type="text"
                    value={quickShellInput}
                    onChange={(e) => setQuickShellInput(e.target.value)}
                    onKeyDown={handleQuickShellKeyDown}
                    placeholder={activeLaneMeta.placeholder}
                    aria-label="Quick Shell command input"
                    className="w-full h-9 pl-14 pr-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={quickShellRunning || !quickShellInput.trim()}
                  className="h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>{quickShellRunning ? 'Running…' : 'Run'}</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-0.5">
                  Quick Snippets:
                </span>
                {activeLaneMeta.presets.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={quickShellRunning}
                    onClick={() => void handleRunQuickShell(preset.cmd)}
                    className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/70 hover:border-blue-400 dark:hover:border-blue-600 text-[11px] font-mono text-slate-700 dark:text-slate-300 cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {quickShellOutput && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 min-w-0 font-mono">
                      <span
                        className={
                          quickShellOutput.ok
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-amber-600 dark:text-amber-400 font-semibold'
                        }
                      >
                        {quickShellOutput.modeTag}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="truncate text-slate-700 dark:text-slate-300">
                        {quickShellOutput.rawInput}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>{quickShellOutput.durationMs}ms</span>
                      <button
                        type="button"
                        onClick={() => setQuickShellOutput(null)}
                        className="font-sans font-semibold hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <pre className="p-3.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200">
                    {quickShellOutput.output}
                  </pre>
                </div>
              )}
            </div>
          </section>
        );
      })()}

      {/* Single Stream Central Brain */}
      <SingleStreamBrainPanel
        compact
        onInspectFullStream={() => onOpenOverlayTab('command-console')}
      />

      {/* Pinned & Recent Local Quick-Launch Strip */}
      {!normalizedQuery && quickStripItems.length > 0 && (
        <section
          aria-label="Pinned and recent stations"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden"
        >
          <div className="px-5 py-3 flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Pinned &amp; Recent
              </span>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {quickStripItems.length} quick stations
              </span>
            </div>
            {pinnedKeys.join(',') !== DEFAULT_STARTER_PINS.join(',') && (
              <button
                type="button"
                onClick={() => setPinnedKeys(savePinnedStations([...DEFAULT_STARTER_PINS]))}
                className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                Reset pins
              </button>
            )}
          </div>
          <div className="bg-slate-200 dark:bg-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px">
            {quickStripItems.map(({ item, isPinned }) => (
              <div
                key={`quick:${item.key}`}
                className="bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900/90 px-4 py-3 flex items-center justify-between gap-2.5 transition-colors group"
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
                    {item.subtitle}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => handleTogglePin(e, item.key)}
                  aria-label={isPinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
                  title={isPinned ? 'Unpin station' : 'Pin station'}
                  className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    isPinned
                      ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                      : 'text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${isPinned ? 'fill-current' : ''}`} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 1-Click Job Workflows Runner Strip */}
      {!normalizedQuery && jobWorkflows.length > 0 && (() => {
        const pinnedJobs = jobWorkflows.filter((w) => w.pinnedToHome);
        const visibleJobs = (pinnedJobs.length > 0 ? pinnedJobs : jobWorkflows).slice(0, 6);
        return (
          <section
            aria-label="1-Click Job Workflows"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden"
          >
            <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  1-Click Job Workflows
                </span>
                <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {visibleJobs.length} instant jobs
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenOverlayTab('job-workflows')}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Manage &amp; Build Jobs</span>
              </button>
            </div>

            <div className="bg-slate-200 dark:bg-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px">
              {visibleJobs.map((wf) => {
                const isRunning = runningWorkflowId === wf.id;
                return (
                  <div
                    key={wf.id}
                    className="bg-white dark:bg-slate-950 p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="capitalize">{wf.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {wf.steps.length} steps
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {wf.estimatedTimeLabel}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {wf.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                        {wf.subtitle}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onOpenOverlayTab('job-workflows')}
                        className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        Edit steps
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRunQuickWorkflow(wf)}
                        disabled={Boolean(runningWorkflowId) || wf.steps.length === 0}
                        className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>{isRunning ? 'Running…' : 'Run Job'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {workflowProgressLabel && (
              <div className="px-5 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-blue-50/70 dark:bg-blue-950/30 text-xs font-medium text-blue-900 dark:text-blue-200">
                {workflowProgressLabel}
              </div>
            )}

            {lastWorkflowReport && (
              <div
                className={`px-5 py-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs ${
                  lastWorkflowReport.ok
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                    : 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                }`}
              >
                <div className="inline-flex items-center gap-2 min-w-0">
                  {lastWorkflowReport.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate font-medium">
                    {lastWorkflowReport.summary}
                  </span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenOverlayTab('job-workflows')}
                    className="font-semibold underline underline-offset-2 cursor-pointer"
                  >
                    Inspect Details
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastWorkflowReport(null)}
                    className="opacity-75 hover:opacity-100 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </section>
        );
      })()}

      {/* Search & Category Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              complexityMode === 'simple'
                ? 'Search bench stations (File Transfer, Staging, QC, Screen Mirror, Wipe)...'
                : 'Search all stations, Odin, Fastboot, EDL, Knox, NIST, QR, ADB, UAC...'
            }
            aria-label="Filter all stations, hubs, and features"
            className="w-full h-10 pl-9 pr-9 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setReadyOnly((v) => !v)}
            aria-pressed={readyOnly}
            className={`h-10 px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              readyOnly
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{readyOnly ? 'Live Link Only' : 'All Ready States'}</span>
          </button>
          <button
            type="button"
            onClick={() => setAllExpanded(true)}
            className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer transition-colors whitespace-nowrap"
          >
            Expand All
          </button>
          <button
            type="button"
            onClick={() => setAllExpanded(false)}
            className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer transition-colors whitespace-nowrap"
          >
            Collapse All
          </button>
        </div>
      </div>

      {/* Inline Cross-Discovery Callout when Simple Mode hides matching Advanced Labs */}
      {complexityMode === 'simple' && hiddenAdvancedMatches > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-slate-600 dark:text-slate-300">
            Found <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{hiddenAdvancedMatches}</strong> additional match{hiddenAdvancedMatches === 1 ? '' : 'es'} hidden inside Advanced Hardware Labs.
          </span>
          <button
            type="button"
            onClick={() => setComplexity('advanced')}
            className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 font-semibold cursor-pointer hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            Switch to Full Hardware Lab
          </button>
        </div>
      )}

      {/* Collapsible Category Rows with Breathable 2-Line Station Tiles */}
      {filteredRows.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {visibleStationsCount === 0 ? 'No stations matched your filter' : 'No matches'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {hiddenAdvancedMatches > 0
              ? `${hiddenAdvancedMatches} matching tool(s) are available in Full Hardware Lab.`
              : 'Clear your search query or reset readiness filters.'}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            {hiddenAdvancedMatches > 0 && (
              <button
                type="button"
                onClick={() => setComplexity('advanced')}
                className="h-8 px-3.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                Show in Full Hardware Lab
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setReadyOnly(false);
              }}
              className="h-8 px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
          {filteredRows.map((row) => {
            const Icon = row.icon;
            const isExpanded = Boolean(normalizedQuery) || expandedRows[row.id];

            return (
              <section
                key={row.id}
                ref={(el) => {
                  rowRefs.current[row.id] = el;
                }}
                aria-labelledby={`row-title-${row.id}`}
                className="scroll-mt-16"
              >
                <button
                  type="button"
                  onClick={() => toggleRowExpanded(row.id)}
                  aria-expanded={isExpanded}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50/70 dark:hover:bg-slate-900/40 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {isExpanded ? (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <div className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                          {row.indexCode}
                        </span>
                        <h2
                          id={`row-title-${row.id}`}
                          className="font-[family-name:var(--font-display)] text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
                        >
                          {row.title}
                        </h2>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {row.summary}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                      {row.items.length}
                    </span>
                    <span className="hidden sm:inline">
                      {isExpanded ? 'Hide' : 'Show'}
                    </span>
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px">
                    {row.items.map((item) => {
                      const readiness = getReadinessText(item.requiresLink);
                      const isPinned = pinnedKeys.includes(item.key);
                      return (
                        <div
                          key={item.key}
                          onClick={() => launchAndTrack(item.key, item.onSelect)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              launchAndTrack(item.key, item.onSelect);
                            }
                          }}
                          className="bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900/90 p-5 text-left flex flex-col justify-between gap-3 cursor-pointer transition-colors group"
                        >
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="truncate">{item.subtitle}</span>
                              <button
                                type="button"
                                onClick={(e) => handleTogglePin(e, item.key)}
                                aria-label={
                                  isPinned ? `Unpin ${item.title}` : `Pin ${item.title}`
                                }
                                title={isPinned ? 'Unpin station' : 'Pin station'}
                                className={`h-6 w-6 rounded flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                                  isPinned
                                    ? 'text-amber-500'
                                    : 'text-slate-300 dark:text-slate-600 opacity-70 group-hover:opacity-100 hover:text-amber-500'
                                }`}
                              >
                                <Star
                                  className={`w-3.5 h-3.5 ${isPinned ? 'fill-current' : ''}`}
                                />
                              </button>
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors leading-snug">
                              {item.title}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                              {item.detail}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                            <span
                              className={
                                readiness.ready
                                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                  : 'text-amber-600 dark:text-amber-400 font-medium'
                              }
                            >
                              {readiness.text}
                            </span>
                            <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                              {item.kindLabel === 'Action' ? (
                                <>
                                  <Play className="w-3 h-3" />
                                  <span>Run</span>
                                </>
                              ) : (
                                <>
                                  <span>Open</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </>
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
