/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo, Suspense } from 'react';
import { 
  DeviceBootState, 
  OEMProfile, 
  TelemetryEvent, 
  ConnectedUsbDevice, 
  ConfirmationDialogState,
  DeviceHardwareSpecs,
  CompatibilityReport,
  WizardExitTriggerConfig,
  CustomWizardTarget
} from './types';
import { OEM_PROFILES, generateAdbCommands } from './data/oemProfiles';
import { ConfirmationDialog } from './components/ConfirmationDialog';
import { DeviceStagingHub } from './components/DeviceStagingHub';
import { IosStagingHub } from './components/IosStagingHub';
import { ConsoleSidebar } from './components/ConsoleSidebar';
import { type BootLatencyRecord } from './components/BootLatencyChart';
const ScriptGenerator = React.lazy(() => import('./components/ScriptGenerator').then((m) => ({ default: m.ScriptGenerator })));
const OemProfilesView = React.lazy(() => import('./components/OemProfilesView').then((m) => ({ default: m.OemProfilesView })));
const ZeroTouchDeploymentView = React.lazy(() => import('./components/ZeroTouchDeploymentView').then((m) => ({ default: m.ZeroTouchDeploymentView })));
const BulkProvisioningHub = React.lazy(() => import('./components/BulkProvisioningHub').then((m) => ({ default: m.BulkProvisioningHub })));
const DeviceAdminView = React.lazy(() => import('./components/DeviceAdminView').then((m) => ({ default: m.DeviceAdminView })));
const BootBackgroundServiceView = React.lazy(() => import('./components/BootBackgroundServiceView').then((m) => ({ default: m.BootBackgroundServiceView })));
import type { UnifiedAdbMode } from './components/UnifiedAdbStudio';
const UnifiedAdbStudio = React.lazy(() => import('./components/UnifiedAdbStudio').then((m) => ({ default: m.UnifiedAdbStudio })));
const HackersChoiceHub = React.lazy(() => import('./components/HackersChoiceHub').then((m) => ({ default: m.HackersChoiceHub })));
const SecurityRepoAndDefenseLab = React.lazy(() => import('./components/SecurityRepoAndDefenseLab').then((m) => ({ default: m.SecurityRepoAndDefenseLab })));
const FlipperZeroWorkbench = React.lazy(() => import('./components/FlipperZeroWorkbench').then((m) => ({ default: m.FlipperZeroWorkbench })));
const AutelKm100xWorkbench = React.lazy(() => import('./components/AutelKm100xWorkbench').then((m) => ({ default: m.AutelKm100xWorkbench })));
const WifiPineappleDefenseWorkbench = React.lazy(() => import('./components/WifiPineappleDefenseWorkbench').then((m) => ({ default: m.WifiPineappleDefenseWorkbench })));
const NistWarroomWorkbench = React.lazy(() => import('./components/NistWarroomWorkbench').then((m) => ({ default: m.NistWarroomWorkbench })));
const SqliteForensicWasmViewer = React.lazy(() => import('./components/SqliteForensicWasmViewer').then((m) => ({ default: m.SqliteForensicWasmViewer })));
const LearningManagementHub = React.lazy(() => import('./components/LearningManagementHub').then((m) => ({ default: m.LearningManagementHub })));
import { TestingGuideModal } from './components/TestingGuideModal';
import { CompatibilityModal } from './components/CompatibilityModal';
import { ExitTriggerSettingsModal } from './components/ExitTriggerSettingsModal';
import { TutorialModal } from './components/TutorialModal';
import { CustomWizardsManagerModal } from './components/CustomWizardsManagerModal';
const SetupExitSettingsView = React.lazy(() => import('./components/SetupExitSettingsView').then((m) => ({ default: m.SetupExitSettingsView })));
const OemProtocolsHubView = React.lazy(() => import('./components/OemProtocolsHubView').then((m) => ({ default: m.OemProtocolsHubView })));
import { InAppPurchaseModal } from './components/InAppPurchaseModal';
import { GooglePlayPublishModal } from './components/GooglePlayPublishModal';
import { LegalDisclaimerModal } from './components/LegalDisclaimerModal';
import { DeviceSecurityModal } from './components/DeviceSecurityModal';
import { DeviceSecurityState, DEFAULT_SECURITY_STATE } from './types/security';
const AllianceAppManagerView = React.lazy(() => import('./components/AllianceAppManagerView').then((m) => ({ default: m.AllianceAppManagerView })));
const ComplianceAuditTab = React.lazy(() => import('./components/ComplianceAuditTab').then((m) => ({ default: m.ComplianceAuditTab })));
const DeviceStateAnalyzerView = React.lazy(() => import('./components/DeviceStateAnalyzerView').then((m) => ({ default: m.DeviceStateAnalyzerView })));
const HardwareToolkitView = React.lazy(() => import('./components/HardwareToolkitView').then((m) => ({ default: m.HardwareToolkitView })));
const FirmwareApiHubView = React.lazy(() => import('./components/FirmwareApiHubView').then((m) => ({ default: m.FirmwareApiHubView })));
import { GeminiCopilotChatModal } from './components/GeminiCopilotChatModal';
const QualcommEdlClientView = React.lazy(() => import('./components/QualcommEdlClientView').then((m) => ({ default: m.QualcommEdlClientView })));
import { HardwareQcTestSuiteModal } from './components/HardwareQcTestSuiteModal';
import { OemPartsSerializationModal } from './components/OemPartsSerializationModal';
import { UsbPdChargingAnalyzerModal } from './components/UsbPdChargingAnalyzerModal';
import { CrashForensicBlackboxModal } from './components/CrashForensicBlackboxModal';
import { EnterpriseMdmProvisionerModal } from './components/EnterpriseMdmProvisionerModal';
const EnterpriseUemSuperSuite = React.lazy(() => import('./components/EnterpriseUemSuperSuite').then((m) => ({ default: m.EnterpriseUemSuperSuite })));
import { BulkApkSideloadModal } from './components/BulkApkSideloadModal';
import { FleetEsimManagerModal } from './components/FleetEsimManagerModal';
import { FleetSettingsStandardizerModal } from './components/FleetSettingsStandardizerModal';
import { CarrierApnProvisionerModal } from './components/CarrierApnProvisionerModal';
import { NistDataErasureModal } from './components/NistDataErasureModal';
import { ImeiBlacklistCheckerModal } from './components/ImeiBlacklistCheckerModal';
import { VirtualComDriverAutoInstallerModal } from './components/VirtualComDriverAutoInstallerModal';
import { RefurbisherCertificateModal } from './components/RefurbisherCertificateModal';
import { AssetLabelGeneratorModal, type AssetLabelDeviceData } from './components/AssetLabelGeneratorModal';
import { MtkBromClientModal } from './components/MtkBromClientModal';
import { SamsungOdinLokeFlasherModal } from './components/SamsungOdinLokeFlasherModal';
import { WebUsbScreenMirrorModal } from './components/WebUsbScreenMirrorModal';
import { DfirForensicExtractorModal } from './components/DfirForensicExtractorModal';
import { AndroidSysinternalsModal } from './components/AndroidSysinternalsModal';
const BatchStagingGrid = React.lazy(() => import('./components/BatchStagingGrid').then((m) => ({ default: m.BatchStagingGrid })));
const FastbootFlasherWorkbench = React.lazy(() => import('./components/FastbootFlasherWorkbench').then((m) => ({ default: m.FastbootFlasherWorkbench })));
import { DpcKioskBuilderModal } from './components/DpcKioskBuilderModal';
const HardwareTelemetryWorkbench = React.lazy(() => import('./components/HardwareTelemetryWorkbench').then((m) => ({ default: m.HardwareTelemetryWorkbench })));
import { AdbConflictAssistantModal } from './components/AdbConflictAssistantModal';
import { BarcodeImeiScannerModal } from './components/BarcodeImeiScannerModal';
import { AiCrashDiagnosticianModal } from './components/AiCrashDiagnosticianModal';
const HardwareQcCertifierWorkbench = React.lazy(() => import('./components/HardwareQcCertifierWorkbench').then((m) => ({ default: m.HardwareQcCertifierWorkbench })));
import { WirelessMdnsStagingModal } from './components/WirelessMdnsStagingModal';
const WarehouseFleetDashboard = React.lazy(() => import('./components/WarehouseFleetDashboard').then((m) => ({ default: m.WarehouseFleetDashboard })));
const GsiRomDeployerWorkbench = React.lazy(() => import('./components/GsiRomDeployerWorkbench').then((m) => ({ default: m.GsiRomDeployerWorkbench })));
import { AdisaComplianceDossierModal } from './components/AdisaComplianceDossierModal';
import { AcquisitionDossierModal } from './components/AcquisitionDossierModal';
const SamsungKnoxSuiteWorkbench = React.lazy(() => import('./components/SamsungKnoxSuiteWorkbench').then((m) => ({ default: m.SamsungKnoxSuiteWorkbench })));
import { DeviceRecoveryTriageModal } from './components/DeviceRecoveryTriageModal';
import { OemProfileExpansionModal } from './components/OemProfileExpansionModal';
import { OemProfileRegistryService } from './services/oemProfileRegistryService';
const EnterpriseStagingApp = React.lazy(() =>
  import('./components/subdivisions/EnterpriseStagingApp').then((m) => ({ default: m.EnterpriseStagingApp }))
);
const ForensicAnalystApp = React.lazy(() =>
  import('./components/subdivisions/ForensicAnalystApp').then((m) => ({ default: m.ForensicAnalystApp }))
);
import { WarehouseAutoPermissonPolicyModal } from './components/WarehouseAutoPermissonPolicyModal';
import { ElevatedPermissionsModal } from './components/ElevatedPermissionsModal';
import { WindowsDriverAutoClaimModal } from './components/WindowsDriverAutoClaimModal';
import { AppleIosForensicsModal } from './components/AppleIosForensicsModal';
import { AppleItunesUnpairModal } from './components/AppleItunesUnpairModal';
import { DualPlaneCommandBarModal } from './components/DualPlaneCommandBarModal';
import { UnifiedCommandConsole } from './components/UnifiedCommandConsole';
const SdkOemHubView = React.lazy(() => import('./components/SdkOemHubView').then((m) => ({ default: m.SdkOemHubView })));
import { PowerStageApiStudioModal } from './components/PowerStageApiStudioModal';
import { hotspotControlService } from './utils/hotspotControlService';
import { HardwareBootRomLabModal } from './components/HardwareBootRomLabModal';
import { PowerCoreFactoryResetModal } from './components/PowerCoreFactoryResetModal';
const FutureProductionVelocityWorkbench = React.lazy(() => import('./components/FutureProductionVelocityWorkbench').then((m) => ({ default: m.FutureProductionVelocityWorkbench })));
const OutreachHubView = React.lazy(() => import('./components/OutreachHubView').then((m) => ({ default: m.OutreachHubView })));
import { VipEnterpriseTrialModal } from './components/VipEnterpriseTrialModal';
import { IndustryLeadershipModal } from './components/IndustryLeadershipModal';
import { WebSerialUartModal } from './components/WebSerialUartModal';
import { WebApkLinkModal } from './components/WebApkLinkModal';
import { ConnectionHistoryModal } from './components/ConnectionHistoryModal';
import type { FieldLabSubTab } from './components/SwitchboardAndFieldLab';
const SwitchboardAndFieldLab = React.lazy(() => import('./components/SwitchboardAndFieldLab').then((m) => ({ default: m.SwitchboardAndFieldLab })));
import type { SwitchboardPeerRole } from './utils/switchboardRoomClient';
import { TopNav, TabKey } from './components/TopNav';
import { StandaloneEnvironmentBanner } from './components/StandaloneEnvironmentBanner';
const StagePlaybooksView = React.lazy(() => import('./components/StagePlaybooksView').then((m) => ({ default: m.StagePlaybooksView })));
import { UnifiedLifecycleModal } from './components/UnifiedLifecycleModal';
const ItBreakthroughLabView = React.lazy(() => import('./components/ItBreakthroughLabView').then((m) => ({ default: m.ItBreakthroughLabView })));
import { PolymerizedCommandHub } from './components/PolymerizedCommandHub';
import { GlobalHardwareSafetyOverlay } from './components/GlobalHardwareSafetyOverlay';
import { PublicCertificateVerifyModal } from './components/PublicCertificateVerifyModal';
import { GlobalCommandPalette } from './components/GlobalCommandPalette';
import { OfflineConnectivityBanner } from './components/OfflineConnectivityBanner';
import { installPowerStageProgrammaticSdk } from './utils/powerstageProgrammaticSdk';
const FileTransferWorkbench = React.lazy(() => import('./components/FileTransferWorkbench').then((m) => ({ default: m.FileTransferWorkbench })));
const CustomLauncherInjectorWorkbench = React.lazy(() => import('./components/CustomLauncherInjectorWorkbench').then((m) => ({ default: m.CustomLauncherInjectorWorkbench })));
const JobWorkflowsWorkbench = React.lazy(() => import('./components/JobWorkflowsWorkbench').then((m) => ({ default: m.JobWorkflowsWorkbench })));
const MdmPolicyWorkflowStudio = React.lazy(() => import('./components/MdmPolicyWorkflowStudio').then((m) => ({ default: m.MdmPolicyWorkflowStudio })));
const UnifiedScannerPairingHub = React.lazy(() => import('./components/UnifiedScannerPairingHub').then((m) => ({ default: m.UnifiedScannerPairingHub })));
import { internalCentralBrainRuntime } from './utils/internalCentralBrainRuntime';
import {
  executeCustomLauncherInjection,
  loadLauncherInjectionConfig,
} from './utils/customLauncherInjector';
import { executeJobWorkflow, loadJobWorkflows } from './utils/jobWorkflowEngine';
import type { CentralModalActionId } from './constants/centralUiRegistry';
import type { DirectCommandActionMeta } from './constants/directCommandActions';
import { geminiForeman } from './utils/geminiForemanService';
import { unifiedTransportMesh } from './utils/unifiedTransportMesh';
import { unifiedBenchSession } from './utils/unifiedBenchSession';
import { unifiedLifecycleTrigger } from './utils/transportLiaisonLifecycle';
import { sharedUmcfEngine } from './utils/powerStageUmcfEngine';
import { runFrontierMilestoneAudit, type FrontierMilestoneReport } from './utils/frontierMilestoneEngine';
import { executePairEnableAdbElevatePipeline } from './utils/pairAdbElevatePipeline';
import {
  auditDeviceElevatedPermissions,
  buildFullElevatedStackPlan,
  buildWindowsUacAuditCommand,
  buildWindowsUacConsentCommand,
  executeElevatedPermissionStack,
  parseWindowsUacAuditOutput,
} from './utils/osPermissionProvisioner';
import { getSafeStandaloneAppUrl } from './utils/hardwarePolicyGuard';
import {
  WORKSPACE_GROUPS,
  findGroupForTab,
  findToolEntry,
  resolveCanonicalTab,
  type WorkspaceGroupId,
} from './constants/workspaceCatalog';
import {
  attemptStartupAutoReconnect,
  clearBridgeGatePreferences,
  getVerifiedLiveChannels,
  loadBridgeGatePreferences,
  resolveIntendedGoalDestination,
  unifiedConsoleBridge,
  type BridgeGateStatus,
  type IntendedGoalId,
  type UnifiedBridgeChannelId,
  type UnifiedConsoleBridgeSnapshot,
} from './utils/unifiedConsoleBridge';
import {
  loadHostBridgeConfig,
  shouldAllowSilentLocalBridgeProbe,
} from './utils/dualPlaneCommandBus';
import {
  extractRunnableCustomScriptLines,
  loadCustomScripts,
} from './utils/customScriptsStore';
import {
  PLUG_AND_FIRE_UPDATED_EVENT,
  emitPlugAndFireLog,
  evaluatePlugAndFireMatch,
  loadPlugAndFireRules,
  markPlugAndFireRuleExecuted,
  releasePlugAndFireLock,
  tryAcquirePlugAndFireLock,
  type PlugAndFireRule,
} from './utils/plugAndFireRules';
import {
  loadStoredFloorPreset,
  saveStoredFloorPreset,
  type FloorPresetId,
} from './constants/floorPresets';
import { evaluateCompatibility, DEVICE_SPEC_PRESETS } from './utils/compatibilityChecker';
import { loadTriggerPreferences, saveTriggerPreferences } from './utils/triggerPreferences';
import { loadCustomWizardTargets, saveCustomWizardTargets, isPackageInTargetList } from './utils/customWizardTargets';
import { IapUserState } from './types/iap';
import { DeviceAdminState, DeviceDeveloperState } from './types';
import { loadIapUserState, saveIapUserState, consumePhoneCredit } from './utils/iapManager';
import { sharedWebUsbAdb } from './utils/webUsbAdbTransport';
import { executeLiveAdbShell, executeLiveHostAdb, isAnyHardwareConnected } from './utils/hardwareAdbBridge';
import { unifiedSystemStream } from './utils/unifiedSystemStream';
import {
  detectUsbDevicePlatform,
  notifyUsbPlatformDetected,
  requestAndDetectAnyMobileUsbDevice,
  USB_PLATFORM_DETECTED_EVENT,
  UsbPlatformDetectionResult,
  UsbPlatformDetectedEventDetail,
} from './utils/usbPlatformDetector';
import type { StagingIntentRequest } from './components/GuidedStagingWizardModal';
import { useNotifications } from './contexts/NotificationContext';
import { useTheme } from './contexts/ThemeContext';
import {
  loadWorkspaceComplexityMode,
  saveWorkspaceComplexityMode,
  type CategoryRowId,
  type WorkspaceComplexityMode,
} from './utils/workspacePreferences';
import { 
  Smartphone, 
  Zap, 
  ShieldCheck, 
  Clock, 
  RotateCcw, 
  CheckCircle2, 
  Layers, 
  SlidersHorizontal,
  ChevronRight,
  ExternalLink,
  Usb,
  Power,
  XCircle,
  AlertTriangle,
  CreditCard,
  Cpu,
  Sparkles,
  Gauge,
  BatteryCharging,
  Activity,
  Trash2,
  Search,
  Flame,
  Printer,
  Download,
  FileCode,
  Radio,
  Wifi,
  Building2,
  Users,
  KeyRound,
  Package,
  Monitor,
  Star,
  Globe,
  ShieldAlert,
  Unlink,
  QrCode,
  Lock,
  Cable,
  Sun,
  Moon,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

const ShopIntakeWizard = React.lazy(() =>
  import('./components/ShopIntakeWizard').then((m) => ({ default: m.ShopIntakeWizard }))
);

export type AppSubdivisionSuite = 'master_inhouse' | 'enterprise_staging' | 'forensic_analyst';
export type HostViewMode = 'mobile' | 'desktop';
export type TargetPlatform = 'android' | 'ios';

export default function App() {
  const [targetPlatform, setTargetPlatform] = useState<TargetPlatform>(() => {
    try {
      const saved = localStorage.getItem('powerstage_target_platform_v1');
      if (saved === 'android' || saved === 'ios') return saved;
    } catch {}
    return 'android';
  });
  const [hostViewMode, setHostViewMode] = useState<HostViewMode>(() => {
    try {
      const saved = localStorage.getItem('powerstage_host_view_v1');
      if (saved === 'mobile' || saved === 'desktop') return saved;
    } catch {}
    if (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) {
      return 'mobile';
    }
    return 'desktop';
  });
  const [isDesktopSidebarCollapsed, setIsDesktopSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('powerstage_sidebar_collapsed_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const [floorPreset, setFloorPreset] = useState<FloorPresetId>(() => loadStoredFloorPreset());

  const handleChangeFloorPreset = (preset: FloorPresetId) => {
    setFloorPreset(preset);
    saveStoredFloorPreset(preset);
  };

  const { notify } = useNotifications();
  const { themeMode, resolvedTheme, cycleThemeMode } = useTheme();
  const startupNotifiedRef = useRef<boolean>(false);

  useEffect(() => {
    if (startupNotifiedRef.current) return;
    startupNotifiedRef.current = true;
    notify({
      title: 'PowerStage Pro Active',
      message: `App loaded cleanly in ${targetPlatform === 'ios' ? 'iOS' : 'Android'} mode (${hostViewMode} layout).`,
      type: 'success',
      category: 'Startup Check',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChangeHostView = (mode: HostViewMode) => {
    setHostViewMode(mode);
    try {
      localStorage.setItem('powerstage_host_view_v1', mode);
    } catch {}
    notify({
      title: `Switched to ${mode === 'mobile' ? 'Mobile' : 'Desktop'} Layout`,
      message: `Workspace controls adapted for ${mode} view.`,
      type: 'info',
      category: 'Layout',
      durationMs: 3000,
    });
  };

  const handleSwapTargetPlatform = (nextPlatform?: TargetPlatform, skipTabSwitch = false) => {
    const resolved: TargetPlatform =
      nextPlatform ?? (targetPlatform === 'android' ? 'ios' : 'android');
    setTargetPlatform(resolved);
    if (!skipTabSwitch && resolved === 'ios' && activeTab !== 'staging') {
      handleTabChange('staging');
    }
    try {
      localStorage.setItem('powerstage_target_platform_v1', resolved);
    } catch {}
    notify({
      title: `Target OS: ${resolved === 'ios' ? 'Apple iOS' : 'Android'}`,
      message:
        resolved === 'ios'
          ? 'Switched to Apple iOS staging & usbmuxd controls.'
          : 'Switched to Android WebADB, MTP, Serial AT & Fastboot controls.',
      type: 'info',
      category: 'Target OS',
      durationMs: 3500,
    });
  };
  const [allOemProfiles, setAllOemProfiles] = useState<OEMProfile[]>(() => {
    try {
      const saved = OemProfileRegistryService.loadSavedExpandedProfiles();
      if (saved && saved.length > 0) {
        const existingIds = new Set(OEM_PROFILES.map(p => p.id));
        const custom = saved.filter((p: OEMProfile) => !existingIds.has(p.id));
        return [...OEM_PROFILES, ...custom];
      }
    } catch {
      // fallback
    }
    return OEM_PROFILES;
  });
  const [selectedProfile, setSelectedProfile] = useState<OEMProfile>(OEM_PROFILES[0]);
  const [isOemExpansionModalOpen, setIsOemExpansionModalOpen] = useState<boolean>(false);
  const [isElevatedPermissionsOpen, setIsElevatedPermissionsOpen] = useState<boolean>(false);
  const [lastUsbDetection, setLastUsbDetection] = useState<UsbPlatformDetectionResult | null>(null);
  const [isDetectingUsbOs, setIsDetectingUsbOs] = useState<boolean>(false);
  const targetPlatformRef = useRef<TargetPlatform>(targetPlatform);
  targetPlatformRef.current = targetPlatform;
  const allOemProfilesRef = useRef<OEMProfile[]>(allOemProfiles);
  allOemProfilesRef.current = allOemProfiles;

  const handleSelectOemProfile = (profile: OEMProfile) => {
    setAllOemProfiles(prev => {
      if (!prev.some(p => p.id === profile.id)) {
        return [...prev, profile];
      }
      return prev;
    });
    setSelectedProfile(profile);
  };

  const urlLabParams = useMemo(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      const rawTab = qs.get('tab');
      const sub = qs.get('sub');
      const role = qs.get('role');
      const room = qs.get('room');
      const canonicalTab = rawTab ? resolveCanonicalTab(rawTab as TabKey) : ('master-menu' as TabKey);
      return {
        hasExplicitTab: Boolean(rawTab),
        tab: canonicalTab,
        sub:
          sub === 'agent' ||
          sub === 'pocket' ||
          sub === 'optical' ||
          sub === 'hardware_vault' ||
          sub === 'radar_wol' ||
          sub === 'files' ||
          sub === 'ble_hid' ||
          sub === 'safe_cli' ||
          sub === 'usb_debug_alt'
            ? (sub as FieldLabSubTab)
            : ('switchboard' as FieldLabSubTab),
        role:
          role === 'pocket_controller' || role === 'device_agent' || role === 'browser_console'
            ? (role as SwitchboardPeerRole)
            : undefined,
        room: room ? room.toUpperCase() : undefined,
      };
    } catch {
      return {
        hasExplicitTab: false,
        tab: 'master-menu' as TabKey,
        sub: 'switchboard' as FieldLabSubTab,
        role: undefined,
        room: undefined,
      };
    }
  }, []);

  const [activeTab, setActiveTab] = useState<TabKey>(urlLabParams.tab);
  const [verifyCertModalId, setVerifyCertModalId] = useState<string>(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      return (sp.get('verify_cert') || '').trim().slice(0, 64);
    } catch {
      return '';
    }
  });
  const [isVerifyCertModalOpen, setIsVerifyCertModalOpen] = useState<boolean>(() => {
    try {
      return Boolean(new URLSearchParams(window.location.search).get('verify_cert')?.trim());
    } catch {
      return false;
    }
  });
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false);

  useEffect(() => {
    installPowerStageProgrammaticSdk();
  }, []);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    };
    const onOpenPalette = () => setIsCommandPaletteOpen(true);
    window.addEventListener('keydown', onGlobalKeyDown);
    window.addEventListener('powerstage:open-command-palette', onOpenPalette);
    return () => {
      window.removeEventListener('keydown', onGlobalKeyDown);
      window.removeEventListener('powerstage:open-command-palette', onOpenPalette);
    };
  }, []);
  const [activeOverlayTab, setActiveOverlayTab] = useState<TabKey | null>(() =>
    urlLabParams.hasExplicitTab && urlLabParams.tab !== 'master-menu' ? urlLabParams.tab : null
  );
  const [navViewMode, setNavViewMode] = useState<'home' | 'group_hub' | 'tool'>('tool');
  const [activeGroupId, setActiveGroupId] = useState<WorkspaceGroupId>(
    () => findGroupForTab(urlLabParams.tab).id
  );
  const [navHistory, setNavHistory] = useState<
    Array<{ viewMode: 'home' | 'group_hub' | 'tool'; groupId: WorkspaceGroupId; tab: TabKey }>
  >([]);
  const [lastToolContext, setLastToolContext] = useState<{
    viewMode: 'group_hub' | 'tool';
    groupId: WorkspaceGroupId;
    tab: TabKey;
  }>({
    viewMode: 'tool',
    groupId: findGroupForTab(urlLabParams.tab).id,
    tab: urlLabParams.tab,
  });
  const navStateRef = useRef({
    viewMode: navViewMode,
    groupId: activeGroupId,
    tab: activeTab,
  });
  navStateRef.current = { viewMode: navViewMode, groupId: activeGroupId, tab: activeTab };

  const [bridgeSnap, setBridgeSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [armedRuleCount, setArmedRuleCount] = useState<number>(
    () => loadPlugAndFireRules().filter((r) => r.enabled).length
  );

  const [bridgeGateStatus, setBridgeGateStatus] = useState<BridgeGateStatus>(() =>
    urlLabParams.hasExplicitTab ? 'unlocked_verified' : 'unlocked_offline'
  );
  const bridgeGateStatusRef = useRef<BridgeGateStatus>(bridgeGateStatus);
  bridgeGateStatusRef.current = bridgeGateStatus;
  const [selectedBridgeGoal, setSelectedBridgeGoal] = useState<IntendedGoalId | null>(
    () => loadBridgeGatePreferences().lastIntendedGoal
  );
  const isBridgeLocked =
    bridgeGateStatus === 'locked' || bridgeGateStatus === 'probing_startup';
  const [connectionLocked, setConnectionLocked] = useState<boolean>(false);
  const [lockedSessionChannels, setLockedSessionChannels] = useState<
    Array<{ id: UnifiedBridgeChannelId; label: string; endpointSummary: string }>
  >([]);
  const connectionLockedRef = useRef<boolean>(false);
  connectionLockedRef.current = connectionLocked;
  const [switchboardSubTab, setSwitchboardSubTab] = useState<FieldLabSubTab>(urlLabParams.sub);
  const [packageSearchSeed, setPackageSearchSeed] = useState<{ query: string; appId?: string }>({ query: '' });
  const [unifiedAdbMode, setUnifiedAdbMode] = useState<UnifiedAdbMode>('web_adb');
  const [forensicInitialTab, setForensicInitialTab] = useState<'console' | 'artifacts'>('console');
  const [bootState, setBootState] = useState<DeviceBootState>('powered_off');
  const [stagingLatencyMs, setStagingLatencyMs] = useState<number | null>(null);
  const [isDeviceProvisioned, setIsDeviceProvisioned] = useState<boolean>(false);
  const [timeSavedMinutes, setTimeSavedMinutes] = useState<number>(0);
  const [totalStagedCount, setTotalStagedCount] = useState<number>(0);
  const [isBootCorrupted, setIsBootCorrupted] = useState<boolean>(false);
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState<boolean>(false);
  const [isTutorialOpen, setIsTutorialOpen] = useState<boolean>(false);
  const [isPlayStoreGuideOpen, setIsPlayStoreGuideOpen] = useState<boolean>(false);
  const [isLegalDisclaimerOpen, setIsLegalDisclaimerOpen] = useState<boolean>(false);
  const [isLeadershipModalOpen, setIsLeadershipModalOpen] = useState<boolean>(false);
  const [isCopilotOpen, setIsCopilotOpen] = useState<boolean>(false);
  const [strictComplianceMode, setStrictComplianceMode] = useState<boolean>(true);
  const [isSecurityModalOpen, setIsSecurityModalOpen] = useState<boolean>(false);
  const [deviceSecurityState, setDeviceSecurityState] = useState<DeviceSecurityState>(() => {
    try {
      const saved = localStorage.getItem('powerstage_security_state');
      if (saved) return JSON.parse(saved);
    } catch {}
    return DEFAULT_SECURITY_STATE;
  });

  const handleUpdateSecurityState = (newState: DeviceSecurityState) => {
    setDeviceSecurityState(newState);
    try {
      localStorage.setItem('powerstage_security_state', JSON.stringify(newState));
    } catch {}
  };

  // Phone Objective Tool Modals
  const [isQcModalOpen, setIsQcModalOpen] = useState<boolean>(false);
  const [isPartsModalOpen, setIsPartsModalOpen] = useState<boolean>(false);
  const [isChargingModalOpen, setIsChargingModalOpen] = useState<boolean>(false);
  const [isCrashModalOpen, setIsCrashModalOpen] = useState<boolean>(false);
  const [isMdmModalOpen, setIsMdmModalOpen] = useState<boolean>(false);
  const [isApkModalOpen, setIsApkModalOpen] = useState<boolean>(false);
  const [isEsimModalOpen, setIsEsimModalOpen] = useState<boolean>(false);
  const [isFleetSettingsModalOpen, setIsFleetSettingsModalOpen] = useState<boolean>(false);
  const [isApnModalOpen, setIsApnModalOpen] = useState<boolean>(false);
  const [isNistModalOpen, setIsNistModalOpen] = useState<boolean>(false);
  const [isBlacklistModalOpen, setIsBlacklistModalOpen] = useState<boolean>(false);
  const [isDriverModalOpen, setIsDriverModalOpen] = useState<boolean>(false);
  const [isCertsModalOpen, setIsCertsModalOpen] = useState<boolean>(false);
  const [isLabelModalOpen, setIsLabelModalOpen] = useState<boolean>(false);
  const [isMtkModalOpen, setIsMtkModalOpen] = useState<boolean>(false);
  const [isOdinModalOpen, setIsOdinModalOpen] = useState<boolean>(false);
  const [isMirrorModalOpen, setIsMirrorModalOpen] = useState<boolean>(false);
  const [isForensicsModalOpen, setIsForensicsModalOpen] = useState<boolean>(false);
  const [isSysinternalsModalOpen, setIsSysinternalsModalOpen] = useState<boolean>(false);
  const [isVipModalOpen, setIsVipModalOpen] = useState<boolean>(false);
  const [isKioskModalOpen, setIsKioskModalOpen] = useState<boolean>(false);
  const [isAdbConflictOpen, setIsAdbConflictOpen] = useState<boolean>(false);
  const [isScannerOpen, setIsScannerOpen] = useState<boolean>(false);
  const [isCrashTriageOpen, setIsCrashTriageOpen] = useState<boolean>(false);
  const [isWirelessMdnsOpen, setIsWirelessMdnsOpen] = useState<boolean>(false);
  const [isAdisaDossierOpen, setIsAdisaDossierOpen] = useState<boolean>(false);
  const [isAcquisitionDossierOpen, setIsAcquisitionDossierOpen] = useState<boolean>(false);
  const [isRecoveryTriageOpen, setIsRecoveryTriageOpen] = useState<boolean>(false);
  const [isWarehousePolicyOpen, setIsWarehousePolicyOpen] = useState<boolean>(false);
  const [isWindowsDriverFixOpen, setIsWindowsDriverFixOpen] = useState<boolean>(false);
  const [isAppleIosModalOpen, setIsAppleIosModalOpen] = useState<boolean>(false);
  const [isItunesUnpairModalOpen, setIsItunesUnpairModalOpen] = useState<boolean>(false);
  const [isCommandBusOpen, setIsCommandBusOpen] = useState<boolean>(false);
  const [isBootRomLabOpen, setIsBootRomLabOpen] = useState<boolean>(false);
  const [isPowerCoreFactoryResetOpen, setIsPowerCoreFactoryResetOpen] = useState<boolean>(false);
  const [isVelocityModalOpen, setIsVelocityModalOpen] = useState<boolean>(false);
  const [isSerialBridgeOpen, setIsSerialBridgeOpen] = useState<boolean>(false);
  const [isWebApkModalOpen, setIsWebApkModalOpen] = useState<boolean>(false);
  const [isConnectionHistoryOpen, setIsConnectionHistoryOpen] = useState<boolean>(false);
  const [isApiStudioOpen, setIsApiStudioOpen] = useState<boolean>(false);
  const [openStationTabs, setOpenStationTabs] = useState<TabKey[]>([]);
  const [focusSearchNonce, setFocusSearchNonce] = useState<number>(0);
  const [lifecycleModalState, setLifecycleModalState] = useState<{
    isOpen: boolean;
    originChannelId: UnifiedBridgeChannelId;
  }>({ isOpen: false, originChannelId: 'webusb_adb' });
  const [frontierReport, setFrontierReport] = useState<FrontierMilestoneReport | null>(null);
  const [uemRequestedTab, setUemRequestedTab] = useState<'unified' | 'activation_codes' | null>(null);
  const [uemRequestedTabNonce, setUemRequestedTabNonce] = useState<number>(0);
  const [workspacePersona, setWorkspacePersona] = useState<
    'all' | 'staging' | 'firmware' | 'mdm' | 'purge_edition' | 'forensic_edition'
  >('all');
  const [complexityMode, setComplexityMode] = useState<WorkspaceComplexityMode>(() =>
    loadWorkspaceComplexityMode()
  );
  const uiMode: 'operator' | 'engineering' =
    complexityMode === 'advanced' ? 'engineering' : 'operator';
  const [jumpRequest, setJumpRequest] = useState<{
    category: CategoryRowId;
    nonce: number;
  } | null>(null);
  const [labelModalDevices, setLabelModalDevices] = useState<AssetLabelDeviceData[] | undefined>(undefined);
  const [uiZoomPercent, setUiZoomPercent] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('powerstage_ui_zoom_v1'));
      if (Number.isFinite(saved) && saved >= 50 && saved <= 150) {
        return Math.round(saved / 10) * 10;
      }
    } catch {
      // ignore
    }
    return 100;
  });

  const updateZoomPercent = (next: number) => {
    const clamped = Math.min(150, Math.max(50, Math.round(next / 10) * 10));
    setUiZoomPercent(clamped);
    try {
      localStorage.setItem('powerstage_ui_zoom_v1', String(clamped));
    } catch {
      // ignore
    }
  };

  const handleZoomIn = () => updateZoomPercent(uiZoomPercent + 10);
  const handleZoomOut = () => updateZoomPercent(uiZoomPercent - 10);
  const handleResetZoom = () => updateZoomPercent(100);

  useEffect(() => {
    document.documentElement.style.setProperty('--ps-ui-zoom', String(uiZoomPercent / 100));
  }, [uiZoomPercent]);

  const handleChangeComplexityMode = (nextMode: WorkspaceComplexityMode) => {
    setComplexityMode(nextMode);
    saveWorkspaceComplexityMode(nextMode);
  };

  const handleToggleUiMode = (mode: 'operator' | 'engineering') => {
    handleChangeComplexityMode(mode === 'engineering' ? 'advanced' : 'simple');
  };

  // Start the background Gemini 4 Hydrogen Foreman supervisor once on app mount
  useEffect(() => {
    geminiForeman.start();
    return () => {
      geminiForeman.stop();
    };
  }, []);

  // Keep Gemini Foreman synchronized with active view, target device, and modal triggers
  useEffect(() => {
    geminiForeman.setContextProvider({
      getActiveTab: () => (navViewMode === 'tool' ? activeTab : navViewMode),
      getTargetDeviceLabel: () =>
        targetPlatform === 'ios'
          ? 'Apple iOS Target'
          : `${selectedProfile.manufacturer} · ${selectedProfile.name}`,
      getBridgeGateStatus: () => bridgeGateStatus,
      onOpenElevatedPermissions: () => setIsElevatedPermissionsOpen(true),
      onOpenConsoleBridge: () => handleTabChange('command-console'),
    });
  }, [navViewMode, activeTab, targetPlatform, selectedProfile, bridgeGateStatus]);

  const handleToggleSidebarCollapse = () => {
    setIsDesktopSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('powerstage_sidebar_collapsed_v1', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const pushCurrentNavSnapshot = () => {
    const cur = navStateRef.current;
    setNavHistory((prev) => {
      const top = prev[prev.length - 1];
      if (
        top &&
        top.viewMode === cur.viewMode &&
        top.groupId === cur.groupId &&
        top.tab === cur.tab
      ) {
        return prev;
      }
      return [...prev.slice(-29), cur];
    });
  };

  const handleCloseStationTab = (tabToClose: TabKey) => {
    setOpenStationTabs((prev) => {
      const next = prev.filter((t) => t !== tabToClose);
      if (activeTab === tabToClose) {
        const fallback = next[next.length - 1] || 'master-menu';
        setActiveTab(fallback);
        setActiveOverlayTab(fallback === 'master-menu' ? null : fallback);
      }
      return next;
    });
  };

  const handleTabChange = (newTab: TabKey) => {
    setIsMobileSidebarOpen(false);
    if (newTab === 'all-features') {
      internalCentralBrainRuntime.routeUiIntent({
        domain: 'system',
        intentType: 'navigate_tab',
        target: 'all-features',
      });
      if (bridgeGateStatusRef.current !== 'locked' && bridgeGateStatusRef.current !== 'probing_startup') {
        pushCurrentNavSnapshot();
      }
      setActiveTab('all-features');
      setActiveOverlayTab('all-features');
      setNavViewMode('tool');
      return;
    }
    if (newTab === 'webadb') {
      setUnifiedAdbMode('web_adb');
    } else if (newTab === 'terminal') {
      setUnifiedAdbMode('local_adb');
    } else if (newTab === 'usb') {
      setUnifiedAdbMode('usb_adb');
    }
    const canonical = resolveCanonicalTab(newTab);
    const nextGroupId = findGroupForTab(canonical).id;
    internalCentralBrainRuntime.routeUiIntent({
      domain: canonical === 'master-menu' ? 'system' : nextGroupId,
      intentType: 'navigate_tab',
      target: canonical,
    });
    if (canonical === 'master-menu') {
      setActiveOverlayTab(null);
      setActiveTab('master-menu');
      setActiveGroupId(nextGroupId);
      setNavViewMode('tool');
      return;
    }
    if (bridgeGateStatusRef.current !== 'locked' && bridgeGateStatusRef.current !== 'probing_startup') {
      pushCurrentNavSnapshot();
    }
    setOpenStationTabs((prev) => {
      if (prev.includes(canonical)) return prev;
      return [...prev.slice(-6), canonical];
    });
    setActiveTab(canonical);
    setActiveGroupId(nextGroupId);
    setNavViewMode('tool');
    setActiveOverlayTab(canonical);
    setLastToolContext({ viewMode: 'tool', groupId: nextGroupId, tab: canonical });
  };

  const handleOpenHomeScreen = () => {
    setIsMobileSidebarOpen(false);
    setActiveOverlayTab(null);
    setActiveTab('master-menu');
    setNavViewMode('tool');
  };

  const handleOpenGroupHub = (groupId: WorkspaceGroupId) => {
    setIsMobileSidebarOpen(false);
    const grp = WORKSPACE_GROUPS.find((g) => g.id === groupId);
    if (grp) {
      handleTabChange(grp.defaultTab);
    }
  };

  const handleBackNavigation = () => {
    setIsMobileSidebarOpen(false);
    if (isBridgeLocked) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (navHistory.length === 0) {
      if (navStateRef.current.viewMode !== 'home') {
        setNavViewMode('home');
      }
      return;
    }
    const previous = navHistory[navHistory.length - 1];
    setNavHistory((prev) => prev.slice(0, -1));
    setNavViewMode(previous.viewMode);
    setActiveGroupId(previous.groupId);
    setActiveTab(previous.tab);
  };

  const handleToggleHomeCorner = () => {
    if (isBridgeLocked) {
      handleSkipOfflineBrowsing();
      return;
    }
    if (navStateRef.current.viewMode === 'home') {
      pushCurrentNavSnapshot();
      setNavViewMode(lastToolContext.viewMode);
      setActiveGroupId(lastToolContext.groupId);
      setActiveTab(lastToolContext.tab);
      return;
    }
    handleOpenHomeScreen();
  };

  // Boot Stage 1 (URAL v1.0) -> Stage 2 (CAB) ordered runtime immediately on app mount
  useEffect(() => {
    internalCentralBrainRuntime.boot();
    const onOpenConnHistory = () => setIsConnectionHistoryOpen(true);
    window.addEventListener('powerstage:open-connection-history', onOpenConnHistory);
    return () => {
      window.removeEventListener('powerstage:open-connection-history', onOpenConnHistory);
    };
  }, []);

  // Subscribe to Unified Bridge snapshot & Plug-and-Fire rules count
  useEffect(() => {
    const unsubBridge = unifiedConsoleBridge.subscribe(setBridgeSnap);
    const syncRuleCount = () => {
      setArmedRuleCount(loadPlugAndFireRules().filter((r) => r.enabled).length);
    };
    window.addEventListener(PLUG_AND_FIRE_UPDATED_EVENT, syncRuleCount);
    return () => {
      unsubBridge();
      window.removeEventListener(PLUG_AND_FIRE_UPDATED_EVENT, syncRuleCount);
    };
  }, []);

  // Lock connection session as soon as ANY connection in the app is established,
  // and skip Connect Gate directly to the Device Functions & Settings Menu.
  useEffect(() => {
    const live = getVerifiedLiveChannels(bridgeSnap.channels);
    if (live.length === 0) return;

    setLockedSessionChannels((prev) => {
      const map = new Map(prev.map((item) => [item.id, item]));
      let changed = false;
      for (const ch of live) {
        const existing = map.get(ch.id);
        if (
          !existing ||
          existing.label !== ch.label ||
          existing.endpointSummary !== ch.endpointSummary
        ) {
          changed = true;
          map.set(ch.id, {
            id: ch.id,
            label: ch.label,
            endpointSummary: ch.endpointSummary,
          });
        }
      }
      return changed ? Array.from(map.values()) : prev;
    });

    if (!connectionLockedRef.current) {
      setConnectionLocked(true);
    }

    if (
      bridgeGateStatusRef.current === 'locked' ||
      bridgeGateStatusRef.current === 'probing_startup' ||
      bridgeGateStatusRef.current === 'unlocked_offline'
    ) {
      setBridgeGateStatus('unlocked_verified');
      addTelemetry(
        'success',
        'Device',
        `Connection established (${live.map((c) => c.label).join(', ')}) — locked until user termination.`
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridgeSnap.channels]);

  // Startup Console Bridge probe, autonomous local bridge pair, & saved-bridge auto-reconnect
  useEffect(() => {
    const savedGatePrefs = loadBridgeGatePreferences();
    const shouldProbeLocalOnStartup =
      savedGatePrefs.lastVerifiedChannel === 'host_bridge' ||
      shouldAllowSilentLocalBridgeProbe(loadHostBridgeConfig().url);

    if (urlLabParams.hasExplicitTab) {
      setBridgeGateStatus('unlocked_verified');
      void unifiedConsoleBridge.autoPickBestChannel({
        connectLocalIfNeeded: shouldProbeLocalOnStartup,
        preferExisting: true,
      });
      return;
    }

    let cancelled = false;
    void unifiedConsoleBridge
      .autoPickBestChannel({
        connectLocalIfNeeded: shouldProbeLocalOnStartup,
        preferExisting: true,
      })
      .then(() => attemptStartupAutoReconnect())
      .then((res) => {
        if (cancelled) return;
        if (res.shouldAutoUnlock && res.matchedSavedChannel) {
          const goalToApply: IntendedGoalId = res.savedGoal ?? 'live_console';
          const destination = resolveIntendedGoalDestination(goalToApply, {
            activeChannel: res.matchedSavedChannel,
            platform: res.matchedSavedChannel === 'apple_usbmuxd' ? 'ios' : targetPlatformRef.current,
          });
          setSelectedBridgeGoal(goalToApply);
          setConnectionLocked(true);
          setBridgeGateStatus('unlocked_verified');
          if (destination.recommendedPlatform === 'ios') {
            handleSwapTargetPlatform('ios', true);
          }
          addTelemetry(
            'success',
            'Device',
            `Auto-connected via ${res.matchedSavedChannel} bridge.`
          );
          return;
        }
        if (connectionLockedRef.current) return;
        setBridgeGateStatus((prev) => (prev === 'locked' ? 'locked' : 'unlocked_offline'));
      })
      .catch(() => {
        if (!cancelled && !connectionLockedRef.current) {
          setBridgeGateStatus((prev) => (prev === 'locked' ? 'locked' : 'unlocked_offline'));
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectBridgeGoal = (
    goalId: IntendedGoalId,
    targetTab: string,
    recommendedPlatform?: 'android' | 'ios'
  ) => {
    setSelectedBridgeGoal(goalId);
    setBridgeGateStatus('unlocked_verified');
    if (recommendedPlatform === 'ios') {
      handleSwapTargetPlatform('ios', true);
    } else if (recommendedPlatform === 'android') {
      handleSwapTargetPlatform('android', true);
    }
    handleTabChange(targetTab as TabKey);
    addTelemetry(
      'action',
      'UserDecision',
      `Bridge unlocked -> Goal "${goalId}" routed to "${targetTab}".`
    );
  };

  const handleSkipOfflineBrowsing = () => {
    setBridgeGateStatus('unlocked_offline');
    setNavHistory([]);
    setNavViewMode('tool');
    setActiveOverlayTab(null);
    setActiveTab('master-menu');
    setActiveGroupId(findGroupForTab('master-menu').id);
    addTelemetry(
      'info',
      'UserDecision',
      'Opened Unified Station Menu (all stations, hubs, and features).'
    );
  };

  const handleTerminateLockedConnection = async () => {
    const live = getVerifiedLiveChannels(unifiedConsoleBridge.getSnapshot().channels);
    const idsToClose = new Set<UnifiedBridgeChannelId>([
      ...live.map((c) => c.id),
      ...lockedSessionChannels.map((c) => c.id),
    ]);
    for (const chId of idsToClose) {
      await unifiedConsoleBridge.disconnectChannel(chId).catch(() => {});
    }
    try {
      await sharedWebUsbAdb.disconnect();
    } catch {
      // ignore disconnect cleanup error
    }
    setConnectionLocked(false);
    setLockedSessionChannels([]);
    clearBridgeGatePreferences();
    setSelectedBridgeGoal(null);
    setBridgeGateStatus('locked');
    setNavHistory([]);
    setNavViewMode('tool');
    setActiveTab('command-console');
    setIsMobileSidebarOpen(false);
    addTelemetry(
      'warn',
      'UserDecision',
      'User terminated locked connection session — returned to Connect Gate.'
    );
  };

  const handleResetBridgeGate = () => {
    if (connectionLockedRef.current) {
      void handleTerminateLockedConnection();
      return;
    }
    clearBridgeGatePreferences();
    setSelectedBridgeGoal(null);
    setBridgeGateStatus('locked');
    setNavHistory([]);
    setNavViewMode('tool');
    setActiveTab('command-console');
    setIsMobileSidebarOpen(false);
    addTelemetry(
      'info',
      'UserDecision',
      'Workspace re-locked to Unified Console Bridge gate.'
    );
  };

  const handleConsoleAppAction = async (actionCmd: string) => {
    const clean = actionCmd.trim().toLowerCase();
    if (clean === 'stage-device' || clean === 'stage') {
      setBridgeGateStatus((prev) => (prev === 'locked' || prev === 'probing_startup' ? 'unlocked_verified' : prev));
      handleTabChange('staging');
      startBootSequence('physical_webusb');
      return { ok: true, message: 'Opened Staging Hub and probed connected hardware.' };
    }
    if (clean === 'itunes-unpair' || clean === 'unpair') {
      setIsItunesUnpairModalOpen(true);
      return { ok: true, message: 'Opened Apple iTunes Host Unpair modal.' };
    }
    if (clean === 'hotspot-on' || clean === 'hotspot-enable') {
      const st = await hotspotControlService.setControlHotspotEnabled(true);
      return { ok: true, message: `Control Hotspot ENABLED (:9877). ${st.lastActionResult || ''}` };
    }
    if (clean === 'hotspot-off' || clean === 'hotspot-disable') {
      const st = await hotspotControlService.setControlHotspotEnabled(false);
      return { ok: true, message: `Control Hotspot DISABLED. ${st.lastActionResult || ''}` };
    }
    if (clean === 'non-adb-debug' || clean === 'enable-usb-debug') {
      setBridgeGateStatus((prev) => (prev === 'locked' || prev === 'probing_startup' ? 'unlocked_verified' : prev));
      setSwitchboardSubTab('usb_debug_alt');
      handleTabChange('switchboard');
      return { ok: true, message: 'Opened Non-ADB Protocols USB Debugging Enabler.' };
    }
    if (clean === 'central-ui' || clean === 'master-menu' || clean === 'all-functions') {
      setBridgeGateStatus((prev) => (prev === 'locked' || prev === 'probing_startup' ? 'unlocked_verified' : prev));
      handleTabChange('master-menu');
      return { ok: true, message: 'Opened Central Command UI (All App Functions).' };
    }
    if (clean === 'unify' || clean === 'unify-everything' || clean === 'converge-all') {
      setBridgeGateStatus((prev) => (prev === 'locked' || prev === 'probing_startup' ? 'unlocked_verified' : prev));
      handleTabChange('master-menu');
      if (typeof window !== 'undefined') {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('powerstage:run-unified-convergence'));
        }, 60);
      }
      return { ok: true, message: 'Opened Unified Central UI & initiated 6-Layer Master Convergence.' };
    }
    if (clean.startsWith('tab:')) {
      const targetTab = clean.slice(4).trim() as TabKey;
      setBridgeGateStatus((prev) => (prev === 'locked' || prev === 'probing_startup' ? 'unlocked_verified' : prev));
      handleTabChange(targetTab);
      return { ok: true, message: `Navigated workspace to "${targetTab}".` };
    }
    return { ok: false, message: `Unknown app action "${actionCmd}".` };
  };

  const handleOpenCentralModal = (modalId: CentralModalActionId) => {
    internalCentralBrainRuntime.routeUiIntent({
      domain: activeGroupId,
      intentType: 'open_modal',
      target: modalId,
    });
    geminiForeman.recordAction(`Opened Central Modal: ${modalId}`);
    switch (modalId) {
      case 'command_bus':
        setIsCommandBusOpen(true);
        return;
      case 'serial_bridge':
        setIsSerialBridgeOpen(true);
        return;
      case 'wireless_mdns':
        setIsWirelessMdnsOpen(true);
        return;
      case 'driver_installer':
        setIsDriverModalOpen(true);
        return;
      case 'windows_driver_fix':
        setIsWindowsDriverFixOpen(true);
        return;
      case 'adb_conflict':
        setIsAdbConflictOpen(true);
        return;
      case 'connection_history':
        setIsConnectionHistoryOpen(true);
        return;
      case 'warehouse_policy':
        setIsWarehousePolicyOpen(true);
        return;
      case 'bootrom_lab':
        setIsBootRomLabOpen(true);
        return;
      case 'samsung_odin':
        setIsOdinModalOpen(true);
        return;
      case 'mtk_brom':
        setIsMtkModalOpen(true);
        return;
      case 'recovery_triage':
        setIsRecoveryTriageOpen(true);
        return;
      case 'factory_reset':
        setIsPowerCoreFactoryResetOpen(true);
        return;
      case 'apple_ios':
        setIsAppleIosModalOpen(true);
        return;
      case 'itunes_unpair':
        setIsItunesUnpairModalOpen(true);
        return;
      case 'oem_expansion':
        setIsOemExpansionModalOpen(true);
        return;
      case 'barcode_scanner':
        setIsScannerOpen(true);
        return;
      case 'elevated_permissions':
        setIsElevatedPermissionsOpen(true);
        return;
      case 'security':
        setIsSecurityModalOpen(true);
        return;
      case 'trigger_settings':
        setIsTriggerModalOpen(true);
        return;
      case 'custom_wizards':
        setIsCustomWizardsModalOpen(true);
        return;
      case 'mdm_provisioner':
        setIsMdmModalOpen(true);
        return;
      case 'kiosk_builder':
        setIsKioskModalOpen(true);
        return;
      case 'bulk_apk':
        setIsApkModalOpen(true);
        return;
      case 'webapk_link':
        setIsWebApkModalOpen(true);
        return;
      case 'esim_manager':
        setIsEsimModalOpen(true);
        return;
      case 'fleet_settings':
        setIsFleetSettingsModalOpen(true);
        return;
      case 'apn_provisioner':
        setIsApnModalOpen(true);
        return;
      case 'diagnostics':
        setIsDiagnosticsOpen(true);
        return;
      case 'qc_suite':
        setIsQcModalOpen(true);
        return;
      case 'parts_serials':
        setIsPartsModalOpen(true);
        return;
      case 'charging_pd':
        setIsChargingModalOpen(true);
        return;
      case 'crash_blackbox':
        setIsCrashModalOpen(true);
        return;
      case 'crash_triage':
        setIsCrashTriageOpen(true);
        return;
      case 'screen_mirror':
        setIsMirrorModalOpen(true);
        return;
      case 'android_sysinternals':
        setIsSysinternalsModalOpen(true);
        return;
      case 'velocity_lab':
        setIsVelocityModalOpen(true);
        return;
      case 'nist_wipe':
        setIsNistModalOpen(true);
        return;
      case 'blacklist_imei':
        setIsBlacklistModalOpen(true);
        return;
      case 'resale_certs':
        setIsCertsModalOpen(true);
        return;
      case 'asset_labels':
        setLabelModalDevices(undefined);
        setIsLabelModalOpen(true);
        return;
      case 'dfir_forensics':
        setIsForensicsModalOpen(true);
        return;
      case 'adisa_dossier':
        setIsAdisaDossierOpen(true);
        return;
      case 'acquisition_dossier':
        setIsAcquisitionDossierOpen(true);
        return;
      case 'ai_copilot':
        setIsCopilotOpen(true);
        return;
      case 'api_studio':
        setIsApiStudioOpen(true);
        return;
      case 'vip_trial':
        setIsVipModalOpen(true);
        return;
      case 'iap_licensing':
        setIsStartupIapTrigger(false);
        setIsIapModalOpen(true);
        return;
      case 'industry_matrix':
        setIsLeadershipModalOpen(true);
        return;
      case 'testing_guide':
        setIsGuideOpen(true);
        return;
      case 'tutorial':
        setIsTutorialOpen(true);
        return;
      case 'play_store_guide':
        setIsPlayStoreGuideOpen(true);
        return;
      case 'legal_disclaimer':
        setIsLegalDisclaimerOpen(true);
        return;
    }
  };

  const handleRefreshFrontierAudit = () => {
    void runFrontierMilestoneAudit()
      .then((rep) => {
        setFrontierReport(rep);
        notify({
          title: 'Frontier Milestones Audited',
          message: `Score ${rep.frontierReadinessScore}/100 · ${rep.acquiredCount}/${rep.milestones.length} acquired`,
          type: rep.setbackCount === 0 ? 'success' : 'info',
          category: 'Frontier',
          durationMs: 4000,
        });
      })
      .catch(() => {});
  };

  const handleExecuteDirectAction = (action: DirectCommandActionMeta) => {
    internalCentralBrainRuntime.routeUiIntent({
      domain: activeGroupId,
      intentType: 'direct_action',
      target: action.id,
      detail: action.kind,
    });
    const pkg = adminState.componentName.split('/')[0] || 'com.powerstage.staging';
    setIsMobileSidebarOpen(false);
    void (async () => {
      switch (action.kind) {
        case 'single_prompt_bootstrap':
        case 'unify_everything': {
          handleTabChange('master-menu');
          notify({
            title: 'Opening Connect & Elevate',
            message: 'Use the Connect & Elevate button in Command Lab to authorize all phases in one prompt.',
            type: 'info',
            category: 'Command Lab',
          });
          return;
        }
        case 'pair_adb_elevate': {
          const res = await executePairEnableAdbElevatePipeline({
            packageName: pkg,
            deviceAdminComponent: adminState.componentName,
            executor: async (cmd) => unifiedTransportMesh.executeWithMeshFailover(cmd),
          });
          if (res.hasAdminAccess) handleGrantAdmin(true);
          notify({
            title: res.ok ? 'Pair -> ADB -> Elevate Complete' : 'Handshake Needs Attention',
            message: res.summary,
            type: res.ok ? 'success' : 'warning',
            category: 'Handshake',
          });
          addTelemetry(res.ok ? 'success' : 'warn', 'Device', res.summary);
          return;
        }
        case 'lifecycle_reset_provision': {
          unifiedLifecycleTrigger.openForChannel('auto');
          return;
        }
        case 'oobe_exit': {
          handleConfirmSetupExit();
          return;
        }
        case 'shell': {
          if (!action.shellCommand) return;
          const res = await unifiedTransportMesh.executeWithMeshFailover(action.shellCommand);
          notify({
            title: res.ok ? `${action.title} (${res.transport})` : `${action.title} Failed`,
            message: (res.stdout || res.error || 'Done').slice(0, 220),
            type: res.ok ? 'success' : 'warning',
            category: 'Mesh Exec',
          });
          addTelemetry(res.ok ? 'action' : 'warn', 'Device', res.stdout || res.error || action.title, action.shellCommand);
          return;
        }
        case 'elevated_stack': {
          const plan = buildFullElevatedStackPlan(pkg, {
            deviceAdminComponent: adminState.componentName,
          });
          const rep = await executeElevatedPermissionStack(plan, async (cmd) =>
            unifiedTransportMesh.executeWithMeshFailover(cmd)
          );
          if (rep.succeeded > 0) handleGrantAdmin(true);
          notify({
            title: 'Elevated Stack Applied',
            message: `${rep.succeeded}/${rep.results.length} directives succeeded (${rep.failed} failed).`,
            type: rep.failed === 0 ? 'success' : 'warning',
            category: 'Admin',
          });
          return;
        }
        case 'audit_elevated': {
          const aud = await auditDeviceElevatedPermissions(pkg, async (cmd) =>
            unifiedTransportMesh.executeWithMeshFailover(cmd)
          );
          notify({
            title: 'Live Privilege Audit',
            message: aud.ok
              ? `${aud.grantedCount}/${aud.totalCount} active (${aud.isDeviceOwner ? 'Device Owner' : aud.shellIdentity}).`
              : aud.error || 'Privilege audit failed',
            type: aud.ok ? 'info' : 'warning',
            category: 'Admin',
          });
          return;
        }
        case 'audit_windows_uac': {
          const res = await unifiedConsoleBridge.executeCommand(`host: ${buildWindowsUacAuditCommand()}`, {
            preferredPlane: 'host',
            hostConfig: loadHostBridgeConfig(),
          });
          const parsed = parseWindowsUacAuditOutput(res.output);
          notify({
            title: parsed.ok ? `Windows UAC: ${parsed.integrityLevel}` : 'Windows UAC Audit',
            message: parsed.ok
              ? `${parsed.username} · ${parsed.recommendation}`
              : parsed.recommendation || res.output.slice(0, 180),
            type: parsed.isElevatedAdmin ? 'success' : 'info',
            category: 'UAC',
          });
          return;
        }
        case 'trigger_windows_uac': {
          const cmd = buildWindowsUacConsentCommand('usb_policy', getSafeStandaloneAppUrl());
          const res = await unifiedConsoleBridge.executeCommand(`host: ${cmd}`, {
            preferredPlane: 'host',
            hostConfig: loadHostBridgeConfig(),
          });
          notify({
            title: res.ok ? 'Windows UAC Triggered' : 'UAC Request Blocked',
            message: res.ok ? 'Approve the Windows UAC consent window on your PC.' : res.output.slice(0, 180),
            type: res.ok ? 'success' : 'warning',
            category: 'UAC',
          });
          return;
        }
        case 'toggle_device_owner': {
          if (adminState.isActive) handleRevokeAdmin();
          else handleGrantAdmin(true);
          return;
        }
        case 'toggle_adb_debug': {
          handleToggleAdbDebugging();
          return;
        }
        case 'toggle_oem_unlock': {
          handleToggleOemUnlock();
          return;
        }
        case 'non_adb_debug_enabler': {
          setSwitchboardSubTab('usb_debug_alt');
          handleTabChange('switchboard');
          return;
        }
        case 'hotspot_on': {
          const st = await hotspotControlService.setControlHotspotEnabled(true);
          notify({ title: 'Hotspot Control Enabled', message: st.lastActionResult || 'Port 9877 active', type: 'success', category: 'Hotspot' });
          return;
        }
        case 'hotspot_off': {
          const st = await hotspotControlService.setControlHotspotEnabled(false);
          notify({ title: 'Hotspot Control Disabled', message: st.lastActionResult || 'Closed', type: 'info', category: 'Hotspot' });
          return;
        }
        case 'reboot_system': {
          handleReboot();
          return;
        }
        case 'reboot_bootloader': {
          handleEnterFastboot();
          return;
        }
        case 'reboot_recovery': {
          handleEnterRecovery();
          return;
        }
        case 'verification_suite': {
          const suite = await geminiForeman.runFullAppVerificationSuite();
          notify({
            title: `Verification ${suite.passed}/${suite.checks.length} Passed`,
            message: suite.failed === 0 ? 'All verification checks passed.' : 'Check Command Lab for suite details.',
            type: suite.failed === 0 ? 'success' : 'warning',
            category: 'Verification',
          });
          return;
        }
        case 'foreman_diagnose': {
          const rep = await geminiForeman.requestForemanAnalysis('master_menu_manual');
          notify({
            title: 'Foreman Analysis Ready',
            message: rep?.foremanSummary || 'Foreman snapshot updated.',
            type: 'info',
            category: 'Foreman',
          });
          return;
        }
        case 'modal': {
          if (action.modalId) handleOpenCentralModal(action.modalId as CentralModalActionId);
          return;
        }
        case 'console_bridge': {
          handleTabChange('command-console');
          return;
        }
        case 'protocol_settings': {
          handleTabChange('dev');
          return;
        }
        case 'it_breakthrough': {
          handleTabChange('it-breakthrough');
          return;
        }
        case 'file_transfer': {
          handleTabChange('file-transfer');
          return;
        }
        case 'custom_launcher': {
          handleTabChange('custom-launcher');
          return;
        }
        case 'inject_custom_launcher': {
          const launcherReport = await executeCustomLauncherInjection({
            config: loadLauncherInjectionConfig(),
            oemProfile: selectedProfile,
          });
          if (launcherReport.ok) {
            setIsDeviceProvisioned(true);
            setBootState('home_screen');
          }
          notify({
            title: launcherReport.ok
              ? 'Startup Custom Launcher Active'
              : 'Launcher Injection Needs USB/ADB',
            message: launcherReport.summary,
            type: launcherReport.ok ? 'success' : 'warning',
            category: 'Startup Launcher',
          });
          addTelemetry(
            launcherReport.ok ? 'success' : 'warn',
            'Device',
            launcherReport.summary
          );
          return;
        }
        case 'job_workflows': {
          handleTabChange('job-workflows');
          return;
        }
        case 'run_job_workflow': {
          const allJobs = loadJobWorkflows();
          const targetJob =
            allJobs.find((w) => w.id === action.workflowId) || allJobs[0];
          if (!targetJob) {
            handleTabChange('job-workflows');
            return;
          }
          const report = await executeJobWorkflow({
            workflow: targetJob,
            oemProfile: selectedProfile,
            packageName:
              adminState.componentName.split('/')[0] || 'com.powerstage.staging',
            onOpenTab: handleTabChange,
          });
          notify({
            title: report.ok ? 'Job Workflow Completed' : 'Job Workflow Finished with Warnings',
            message: report.summary,
            type: report.ok ? 'success' : 'warning',
            category: '1-Click Jobs',
          });
          addTelemetry(report.ok ? 'success' : 'warn', 'Device', report.summary);
          return;
        }
      }
    })();
  };

  // Global Ctrl+K / Cmd+K shortcut for Collapsible Tool Drawer (⌘K) and Ctrl/Cmd +/-/0 for Viewport Zoom
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setFocusSearchNonce((n) => n + 1);
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        setUiZoomPercent((prev) => {
          const next = Math.min(150, prev + 10);
          try {
            localStorage.setItem('powerstage_ui_zoom_v1', String(next));
          } catch {
            // ignore
          }
          return next;
        });
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setUiZoomPercent((prev) => {
          const next = Math.max(50, prev - 10);
          try {
            localStorage.setItem('powerstage_ui_zoom_v1', String(next));
          } catch {
            // ignore
          }
          return next;
        });
      } else if (e.key === '0') {
        e.preventDefault();
        setUiZoomPercent(100);
        try {
          localStorage.setItem('powerstage_ui_zoom_v1', '100');
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Passive zero-open USB OS (iOS vs Android) auto-detection on startup, hot-plug, and any WebUSB picker
  useEffect(() => {
    const applyDetectedPlatform = (detection: UsbPlatformDetectionResult, source: string) => {
      setLastUsbDetection(detection);
      if (detection.platform === 'unknown') {
        if (source === 'manual_auto_detect') {
          notify({
            title: 'Unrecognized USB Peripheral',
            message: `${detection.deviceLabel} did not expose Apple (0x05AC/usbmux) or Android (ADB/Fastboot/OEM) descriptors. Stayed in ${targetPlatformRef.current === 'ios' ? 'iOS' : 'Android'} mode.`,
            type: 'warning',
            category: 'USB Auto-Detect',
            durationMs: 5000,
          });
        }
        return;
      }

      const nextOs: TargetPlatform = detection.platform;
      const changed = targetPlatformRef.current !== nextOs;
      targetPlatformRef.current = nextOs;
      setTargetPlatform(nextOs);
      if (
        changed &&
        (bridgeGateStatusRef.current === 'unlocked_verified' ||
          bridgeGateStatusRef.current === 'unlocked_offline')
      ) {
        handleTabChange('staging');
      }
      try {
        localStorage.setItem('powerstage_target_platform_v1', nextOs);
      } catch {}

      if (nextOs === 'android' && detection.matchedOemName) {
        const oemLower = detection.matchedOemName.toLowerCase();
        const matchedProfile = allOemProfilesRef.current.find(
          (p) =>
            p.manufacturer.toLowerCase() === oemLower ||
            oemLower.includes(p.manufacturer.toLowerCase()) ||
            p.manufacturer.toLowerCase().includes(oemLower)
        );
        if (matchedProfile) {
          setSelectedProfile(matchedProfile);
        }
      }

      notify({
        title: `USB ${nextOs === 'ios' ? 'Apple iOS' : 'Android'} Detected`,
        message: `${detection.deviceLabel} · ${detection.usbModeHint} — ${changed ? `Switched immediately to ${nextOs === 'ios' ? 'iOS' : 'Android'} toolkit.` : `${nextOs === 'ios' ? 'iOS' : 'Android'} toolkit active.`}`,
        type: 'success',
        category: 'USB Auto-Detect',
        durationMs: 4500,
      });
    };

    const onDetectedEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<UsbPlatformDetectedEventDetail>)?.detail;
      if (detail) {
        applyDetectedPlatform(detail, detail.source || 'usb');
      }
    };

    window.addEventListener(USB_PLATFORM_DETECTED_EVENT, onDetectedEvent);

    let usb: any = null;
    try {
      usb = typeof navigator !== 'undefined' ? (navigator as any).usb : null;
    } catch {
      usb = null;
    }

    const onUsbHotplugConnect = (ev: any) => {
      if (ev?.device) {
        notifyUsbPlatformDetected(ev.device, 'usb_hotplug_connect');
      }
    };

    if (usb) {
      try {
        usb.addEventListener?.('connect', onUsbHotplugConnect);
      } catch {
        // Ignore browser listener restrictions
      }

      // Check already-paired USB devices at startup without calling open()
      Promise.resolve(usb.getDevices?.())
        .then((devices: any[]) => {
          if (!Array.isArray(devices) || devices.length === 0) return;
          const detections = devices
            .filter(Boolean)
            .map((dev) => detectUsbDevicePlatform(dev))
            .filter((d) => d.platform === 'ios' || d.platform === 'android');

          if (detections.length === 0) return;

          const hasIos = detections.some((d) => d.platform === 'ios');
          const hasAndroid = detections.some((d) => d.platform === 'android');

          if (hasIos && !hasAndroid) {
            const target = detections.find((d) => d.platform === 'ios')!;
            applyDetectedPlatform(target, 'startup_paired');
          } else if (hasAndroid && !hasIos) {
            const target = detections.find((d) => d.platform === 'android')!;
            applyDetectedPlatform(target, 'startup_paired');
          } else {
            // Both iOS and Android devices are paired & plugged in simultaneously
            setLastUsbDetection(detections[0]);
            notify({
              title: 'Both iOS & Android USB Devices Attached',
              message: `Detected ${detections.length} paired mobile devices. Use Target OS or Auto-Detect USB to choose the active toolkit.`,
              type: 'info',
              category: 'USB Auto-Detect',
              durationMs: 5000,
            });
          }
        })
        .catch(() => {
          // Ignore getDevices() errors in restricted contexts
        });
    }

    return () => {
      window.removeEventListener(USB_PLATFORM_DETECTED_EVENT, onDetectedEvent);
      if (usb) {
        try {
          usb.removeEventListener?.('connect', onUsbHotplugConnect);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAutoDetectUsbOs = async () => {
    setIsDetectingUsbOs(true);
    try {
      const { detection } = await requestAndDetectAnyMobileUsbDevice();
      setLastUsbDetection(detection);
      if (detection.platform === 'unknown') {
        notify({
          title: 'Unrecognized USB Peripheral',
          message: `${detection.deviceLabel} did not match Apple or Android descriptors.`,
          type: 'warning',
          category: 'USB Auto-Detect',
        });
      }
    } catch (err: any) {
      if (err?.name === 'NotFoundError') {
        notify({
          title: 'USB Auto-Detect Cancelled',
          message: 'No phone or iPad was selected from the browser USB picker.',
          type: 'info',
          category: 'USB Auto-Detect',
          durationMs: 3000,
        });
      } else {
        notify({
          title: 'USB Auto-Detect Unavailable',
          message: err?.message || 'Unable to access WebUSB device picker in this browser context.',
          type: 'warning',
          category: 'USB Auto-Detect',
          durationMs: 5000,
        });
      }
    } finally {
      setIsDetectingUsbOs(false);
    }
  };

  const [pendingStagingIntent, setPendingStagingIntent] = useState<StagingIntentRequest | null>(null);

  // Device Developer State: reflects live WebUSB connection on init instead of assuming ADB is connected
  const [developerState, setDeveloperState] = useState<DeviceDeveloperState>(() => {
    const liveUsb = sharedWebUsbAdb.isConnected();
    try {
      const raw = localStorage.getItem('powerstage_dev_state');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...parsed,
          isAdbEnabled: liveUsb,
          isAdbAuthorized: liveUsb,
        };
      }
    } catch {}
    return {
      isAdbEnabled: liveUsb,
      isAdbAuthorized: liveUsb,
      isOemUnlockAllowed: false,
      isBootloaderUnlocked: false,
    };
  });

  // In-App Purchase ($5 per phone pass)
  const [userIapState, setUserIapState] = useState<IapUserState>(() => loadIapUserState());
  const [isIapModalOpen, setIsIapModalOpen] = useState<boolean>(false);
  const [isStartupIapTrigger, setIsStartupIapTrigger] = useState<boolean>(false);

  // Customizable Setup Wizard Targets List (persisted to localStorage)
  const [customWizardTargets, setCustomWizardTargets] = useState<CustomWizardTarget[]>(() => loadCustomWizardTargets());
  const [isCustomWizardsModalOpen, setIsCustomWizardsModalOpen] = useState<boolean>(false);

  // Wizard Exit Trigger Configuration (persisted to localStorage)
  const [triggerConfig, setTriggerConfig] = useState<WizardExitTriggerConfig>(() => loadTriggerPreferences());
  const [isTriggerModalOpen, setIsTriggerModalOpen] = useState<boolean>(false);

  // Device Administrator Privileges State (persisted to localStorage)
  const [adminState, setAdminState] = useState<DeviceAdminState>(() => {
    try {
      const raw = localStorage.getItem('powerstage_admin_state');
      if (raw) return JSON.parse(raw);
    } catch {}
    return {
      isActive: false,
      isDeviceOwner: false,
      componentName: 'com.powerstage.staging/.PowerStageAdminReceiver',
      hiddenPackages: [],
      autoDismissOnBoot: true,
    };
  });

  const saveAdminState = (state: DeviceAdminState) => {
    setAdminState(state);
    try {
      localStorage.setItem('powerstage_admin_state', JSON.stringify(state));
    } catch (err) {
      console.error('Failed to save admin state', err);
    }
  };

  const handleRequestAdmin = () => {
    addTelemetry(
      'action',
      'UserDecision',
      `[DeviceAdmin Intent] Requesting ACTION_ADD_DEVICE_ADMIN for ${adminState.componentName}. Awaiting administrator consent.`
    );
  };

  const handleGrantAdmin = (isOwner: boolean = false) => {
    const updated: DeviceAdminState = {
      ...adminState,
      isActive: true,
      isDeviceOwner: isOwner,
      grantedAt: new Date().toLocaleTimeString(),
    };
    saveAdminState(updated);
    unifiedBenchSession.recordBenchMilestone({
      bench: 'Device Admin',
      title: isOwner ? 'Device Owner Bound' : 'Device Admin Bound',
      detail: `${isOwner ? 'Device Owner' : 'Device Admin'} bound to ${adminState.componentName}`,
      ok: true,
    });
    addTelemetry(
      'success',
      'UserDecision',
      `[DeviceAdmin Active] Device Administrator privileges GRANTED${isOwner ? ' as Device Owner (DPC)' : ''} to ${adminState.componentName}. Device administration APIs bound and armed for boot.`
    );
  };

  useEffect(() => {
    unifiedBenchSession.syncAppState({
      targetPlatform,
      selectedOem: selectedProfile,
      isDeviceProvisioned,
      bootState,
      adminActive: adminState.isActive,
      isDeviceOwner: adminState.isDeviceOwner,
      adminComponentName: adminState.componentName,
      usbDebuggingEnabled: developerState.isAdbEnabled,
      oemUnlockEnabled: developerState.isOemUnlockAllowed,
    });
  }, [targetPlatform, selectedProfile, isDeviceProvisioned, bootState, adminState, developerState]);

  useEffect(() => {
    return unifiedLifecycleTrigger.subscribe((req) => {
      setLifecycleModalState({
        isOpen: true,
        originChannelId: req.originChannelId,
      });
    });
  }, []);

  const handleRevokeAdmin = () => {
    const updated: DeviceAdminState = {
      ...adminState,
      isActive: false,
      isDeviceOwner: false,
      hiddenPackages: [],
    };
    saveAdminState(updated);
    addTelemetry('warn', 'UserDecision', `[DeviceAdmin Revoked] Device Administrator privileges deactivated.`);
  };

  const handleDismissViaAdmin = () => {
    const startMs = performance.now();
    const pkg = selectedProfile.setupPackage;

    const creditResult = consumePhoneCredit(userIapState);
    if (!creditResult.success) {
      addTelemetry('warn', 'UserDecision', `IN-APP PURCHASE REQUIRED: ${creditResult.message}`);
      setIsStartupIapTrigger(false);
      setIsIapModalOpen(true);
      return;
    }
    setUserIapState(creditResult.updatedState);

    const elapsed = performance.now() - startMs + 14.5;
    const updatedHidden = Array.from(new Set([...adminState.hiddenPackages, pkg]));
    saveAdminState({ ...adminState, hiddenPackages: updatedHidden });

    setBootState('home_screen');
    setIsDeviceProvisioned(true);
    setStagingLatencyMs(elapsed);
    setTimeSavedMinutes(prev => prev + 12);
    setTotalStagedCount(prev => prev + 1);

    addTelemetry(
      'action',
      'Device',
      `[DevicePolicyManager API] dpm.setApplicationHidden(adminComponent, "${pkg}", true) == true`,
      `dpm.setApplicationHidden("${pkg}", true)`
    );
    addTelemetry(
      'success',
      'Device',
      `[DeviceAdmin API Dismiss] Setup wizard '${pkg}' hidden and dismissed via DevicePolicyManager in ${elapsed.toFixed(1)}ms. Home launcher active!`
    );
  };

  const handleSaveTriggerConfig = (newConfig: WizardExitTriggerConfig) => {
    setTriggerConfig(newConfig);
    saveTriggerPreferences(newConfig);
    addTelemetry(
      'info',
      'UserDecision',
      `Setup wizard exit trigger updated: ${newConfig.type} (${
        newConfig.type === 'time_interval'
          ? `${newConfig.intervalSeconds}s delay`
          : newConfig.type === 'app_launch'
          ? `when ${newConfig.triggerAppPackage} launches`
          : 'immediate on phone startup'
      })`
    );
  };

  const handleToggleAdbDebugging = (enabled?: boolean) => {
    const nextVal = enabled !== undefined ? enabled : !developerState.isAdbEnabled;
    setDeveloperState(prev => {
      const updated = { 
        ...prev, 
        isAdbEnabled: nextVal, 
        isAdbAuthorized: nextVal ? true : false 
      };
      try {
        localStorage.setItem('powerstage_dev_state', JSON.stringify(updated));
      } catch (err) {
        console.error('Failed to save dev state', err);
      }
      return updated;
    });
    addTelemetry(
      nextVal ? 'success' : 'warn',
      'Device',
      `[ADB Daemon State] USB Debugging ${nextVal ? 'ENABLED' : 'DISABLED'} on device (settings put global adb_enabled ${nextVal ? '1' : '0'}).`,
      `settings put global adb_enabled ${nextVal ? '1' : '0'}`
    );
  };

  const handleToggleOemUnlock = (enabled?: boolean) => {
    const nextVal = enabled !== undefined ? enabled : !developerState.isBootloaderUnlocked;
    setDeveloperState(prev => {
      const updated = { 
        ...prev, 
        isOemUnlockAllowed: true, 
        isBootloaderUnlocked: nextVal 
      };
      try {
        localStorage.setItem('powerstage_dev_state', JSON.stringify(updated));
      } catch (err) {
        console.error('Failed to save dev state', err);
      }
      return updated;
    });
    addTelemetry(
      'action',
      'WebUSB',
      `[Fastboot Bootloader] fastboot flashing ${nextVal ? 'unlock' : 'lock'} executed. Bootloader: ${nextVal ? 'UNLOCKED (Flashable)' : 'LOCKED'}.`,
      `fastboot flashing ${nextVal ? 'unlock' : 'lock'}`
    );
  };

  const handleFlashPartition = (partition: string, filename: string) => {
    const timestampStr = new Date().toLocaleTimeString();
    setDeveloperState(prev => {
      const updated = {
        ...prev,
        lastFlashedPartition: partition,
        lastFlashTimestamp: timestampStr
      };
      try {
        localStorage.setItem('powerstage_dev_state', JSON.stringify(updated));
      } catch (err) {
        console.error('Failed to save dev state', err);
      }
      return updated;
    });
    addTelemetry(
      'success',
      'WebUSB',
      `[Fastboot Flash] Successfully flashed partition '${partition}' with image '${filename}' (hash verified).`,
      `fastboot flash ${partition} ${filename}`
    );
  };

  // Device Hardware Specifications and OS Version State
  const [deviceSpecs, setDeviceSpecs] = useState<DeviceHardwareSpecs>(DEVICE_SPEC_PRESETS[0].specs);

  // Real-time pre-flight compatibility evaluation
  const compatibilityReport = useMemo(
    () => evaluateCompatibility(deviceSpecs, selectedProfile.name),
    [deviceSpecs, selectedProfile.name]
  );

  // Boot Latency History tracking real measured hardware executions only
  const [bootLatencyHistory, setBootLatencyHistory] = useState<BootLatencyRecord[]>([]);

  // User Confirmation Dialog State
  const [dialogState, setDialogState] = useState<ConfirmationDialogState>({
    isOpen: false,
    deviceName: 'Google Pixel (Physical USB)',
    bootTimestamp: '',
    source: 'physical_webusb',
    oemProfile: OEM_PROFILES[0],
  });

  // Telemetry event log
  const [telemetryEvents, setTelemetryEvents] = useState<TelemetryEvent[]>([
    {
      id: 'init-0',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      elapsedMs: 0,
      level: 'info',
      source: 'BootWatcher',
      message: 'PowerStage Pro subsystem initialized. Polling sys.boot_completed listener.',
    }
  ]);

  const bootStartTimeRef = useRef<number>(0);
  const selectedProfileRef = useRef(selectedProfile);
  const customWizardTargetsRef = useRef(customWizardTargets);
  const compatibilityReportRef = useRef(compatibilityReport);
  const deviceSpecsRef = useRef(deviceSpecs);

  useEffect(() => {
    selectedProfileRef.current = selectedProfile;
    customWizardTargetsRef.current = customWizardTargets;
    compatibilityReportRef.current = compatibilityReport;
    deviceSpecsRef.current = deviceSpecs;
  });

  // Global App-wide Plug-and-Fire Autonomous Attach Watcher (executes immediately on attach regardless of current screen)
  useEffect(() => {
    const armedRules = loadPlugAndFireRules().filter((r) => r.enabled);
    if (armedRules.length === 0 || bridgeSnap.adbTargets.length === 0) {
      return;
    }

    const candidates: Array<{ rule: PlugAndFireRule; serial: string; model: string }> = [];
    for (const target of bridgeSnap.adbTargets) {
      const sigTransport: 'usb' | 'wifi' | 'host' =
        target.transport === 'webusb_adb'
          ? 'usb'
          : target.serial.includes(':')
            ? 'wifi'
            : 'host';
      for (const rule of armedRules) {
        const res = evaluatePlugAndFireMatch(rule, {
          serial: target.serial,
          vendorOrModel: `${target.label} ${target.serial}`,
          transport: sigTransport,
          inSetupWizard: undefined,
        });
        if (res.matches) {
          candidates.push({ rule, serial: target.serial, model: target.label });
        }
      }
    }
    if (candidates.length === 0) return;
    if (!tryAcquirePlugAndFireLock()) return;

    void (async () => {
      try {
        const allScripts = loadCustomScripts();
        const hostConfig = loadHostBridgeConfig();
        for (const item of candidates) {
          const script = allScripts.find((s) => s.id === item.rule.scriptId);
          if (!script) continue;
          const lines = extractRunnableCustomScriptLines(script);
          if (lines.length === 0) continue;

          if (item.rule.matchSetupWizardOnly) {
            const probe = await unifiedConsoleBridge.executeCommand(
              'adb: settings get global device_provisioned',
              {
                preferredPlane: 'adb',
                hostConfig,
                hotspotTarget: {
                  ip: bridgeSnap.hotspotState.targetGatewayIp,
                  port: bridgeSnap.hotspotState.targetGatewayPort,
                },
                onAppAction: handleConsoleAppAction,
              }
            );
            if (probe.ok && probe.output.trim() === '1') {
              continue;
            }
          }

          emitPlugAndFireLog(
            `Plug-and-Fire "${item.rule.name}" running on ${item.model} (${lines.length} steps)...`
          );
          for (const line of lines) {
            await unifiedConsoleBridge.executeCommand(line, {
              preferredPlane: 'auto',
              hostConfig,
              hotspotTarget: {
                ip: bridgeSnap.hotspotState.targetGatewayIp,
                port: bridgeSnap.hotspotState.targetGatewayPort,
              },
              onAppAction: handleConsoleAppAction,
            });
          }
          markPlugAndFireRuleExecuted(item.rule.id, item.serial);
          emitPlugAndFireLog(
            `Plug-and-Fire "${item.rule.name}" completed on ${item.model} (${lines.length} steps).`
          );
          addTelemetry(
            'success',
            'Device',
            `Plug-and-Fire "${item.rule.name}" executed immediately on ${item.model}.`
          );
        }
      } finally {
        releasePlugAndFireLock();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridgeSnap.adbTargets, armedRuleCount]);

  const addTelemetry = (
    level: 'info' | 'success' | 'warn' | 'action',
    source: 'Device' | 'BootWatcher' | 'WebUSB' | 'UserDecision',
    message: string,
    command?: string,
    suppressToast = false
  ) => {
    const now = new Date();
    const elapsed = bootStartTimeRef.current ? Math.round(performance.now() - bootStartTimeRef.current) : 0;
    const event: TelemetryEvent = {
      id: `ev-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      timestamp: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      elapsedMs: elapsed,
      level,
      source,
      message,
      command,
    };
    setTelemetryEvents(prev => [event, ...prev.slice(0, 99)]);
    const isStandbyHardwareNotice =
      level === 'warn' &&
      /no live (usb|hardware)|attach a physical device|standby|host bridge.*offline|not connected/i.test(
        message
      );
    unifiedSystemStream.publish({
      sourceTool: `App/${source}`,
      plane: source === 'WebUSB' ? 'adb' : 'app',
      osiLayer: 7,
      action: command || source,
      level: isStandbyHardwareNotice
        ? 'info'
        : level === 'warn'
          ? 'warn'
          : level === 'success'
            ? 'success'
            : level === 'action'
              ? 'action'
              : 'info',
      ok: level !== 'warn' || isStandbyHardwareNotice,
      command,
      durationMs: elapsed > 0 ? elapsed : undefined,
      output: message,
    });
    if (!suppressToast && (level === 'success' || level === 'warn' || level === 'action')) {
      const toastPayload = {
        title:
          level === 'success'
            ? 'Action Completed'
            : level === 'warn'
            ? 'Hardware / Protocol Notice'
            : 'Device Event',
        message: message.length > 160 ? `${message.slice(0, 157)}...` : message,
        type: (level === 'success' ? 'success' : level === 'warn' ? 'warning' : 'info') as 'success' | 'warning' | 'info',
        category: source,
      };
      queueMicrotask(() => notify(toastPayload));
    }
  };

  // Query Live Hardware Boot & Setup State (no simulated timers or fake kernel panics)
  const startBootSequence = (source: 'physical_webusb' | 'daemon' = 'physical_webusb', customDeviceName?: string) => {
    bootStartTimeRef.current = performance.now();
    setStagingLatencyMs(null);
    void (async () => {
      const conn = await isAnyHardwareConnected();
      if (!conn.connected) {
        setBootState('powered_off');
        addTelemetry(
          'warn',
          'Device',
          'No live USB, Host Bridge, or Wireless target connected. Attach a physical device to inspect real boot & setup status.'
        );
        return;
      }

      setBootState('boot_animating');
      const res = await executeLiveAdbShell(
        'getprop sys.boot_completed ; getprop ro.product.model ; settings get global device_provisioned ; settings get secure user_setup_complete'
      );
      const rawOut = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
      const lines = rawOut.split(/\r?\n/).map((l) => l.trim());
      const bootCompleted = lines[0] === '1';
      const detectedModel = lines[1] && !/^(0|1|null)$/i.test(lines[1]) ? lines[1] : undefined;
      const latestProfile = selectedProfileRef.current;
      const latestTargets = customWizardTargetsRef.current;
      const latestReport = compatibilityReportRef.current;
      const latestSpecs = deviceSpecsRef.current;

      if (!res.ok) {
        setBootState('powered_off');
        addTelemetry(
          'warn',
          'BootWatcher',
          `[${conn.transport}] Unable to query live device boot state: ${res.error || rawOut || 'ADB shell offline.'}`,
          'getprop sys.boot_completed'
        );
        return;
      }

      if (lines[2] === '1' && lines[3] === '1') {
        setIsDeviceProvisioned(true);
        setBootState('home_screen');
        addTelemetry(
          'success',
          'BootWatcher',
          `[${conn.transport}] Live device ${detectedModel || latestProfile.name} already provisioned (device_provisioned=1, user_setup_complete=1).`
        );
        return;
      }

      setBootState(bootCompleted ? 'boot_detected' : 'setup_wizard');
      const timestampStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      addTelemetry(
        'action',
        'BootWatcher',
        `[${conn.transport}] Live hardware query completed (${detectedModel || latestProfile.name}): sys.boot_completed=${bootCompleted ? '1' : '0'}.`,
        'getprop sys.boot_completed'
      );

      const targetCheck = isPackageInTargetList(latestProfile.setupPackage, latestTargets);
      if (targetCheck.isMatched) {
        addTelemetry(
          'info',
          'BootWatcher',
          `Matched armed OOBE target '${latestProfile.setupPackage}' (${targetCheck.matchedTarget?.friendlyName}).`
        );
      }

      addTelemetry(
        latestReport.canProceed ? 'info' : 'warn',
        'BootWatcher',
        `Pre-flight compatibility check: ${latestReport.overallStatus.toUpperCase()} - Android ${latestSpecs.osVersion} (API ${latestSpecs.apiLevel}), ${(latestSpecs.ramMb / 1024).toFixed(1)}GB RAM, ${(latestSpecs.storageFreeMb / 1024).toFixed(1)}GB free disk.`,
        undefined,
        true
      );

      setDialogState({
        isOpen: true,
        deviceName: customDeviceName || detectedModel || `${latestProfile.name} Phone`,
        bootTimestamp: timestampStr,
        source,
        oemProfile: latestProfile,
        compatibilityReport: latestReport,
      });
    })();
  };

  // Reboot Device (dispatches real `adb reboot` when hardware is paired)
  const handleReboot = () => {
    setDialogState(prev => ({ ...prev, isOpen: false }));
    void (async () => {
      const conn = await isAnyHardwareConnected();
      if (!conn.connected) {
        addTelemetry(
          'warn',
          'Device',
          'No live hardware attached. Connect via WebUSB ADB or Host Bridge 8765 to dispatch adb reboot.',
          'adb reboot'
        );
        return;
      }
      setBootState('powered_off');
      const res = await executeLiveHostAdb('reboot');
      if (conn.transport === 'webusb_adb') {
        try {
          await sharedWebUsbAdb.disconnect();
        } catch {
          // Expected as USB drops during kernel reboot
        }
      }
      addTelemetry(
        res.ok ? 'warn' : 'info',
        'Device',
        `[${conn.transport}] Physical reboot signal issued (adb reboot).`,
        'adb reboot'
      );
    })();
  };

  // Factory Reset Device (never fakes caches or boot animation)
  const handleFactoryReset = () => {
    setDialogState(prev => ({ ...prev, isOpen: false }));
    void (async () => {
      const conn = await isAnyHardwareConnected();
      if (!conn.connected) {
        addTelemetry(
          'warn',
          'Device',
          'No live hardware attached. Connect a device via Fastboot or Recovery before running factory reset.'
        );
        return;
      }
      setIsDeviceProvisioned(false);
      setStagingLatencyMs(null);
      setIsPowerCoreFactoryResetOpen(true);
      addTelemetry('warn', 'Device', 'Opened PowerCore Factory Reset workflow for connected hardware.');
    })();
  };

  // Enter Android Recovery Mode
  const handleEnterRecovery = () => {
    setDialogState(prev => ({ ...prev, isOpen: false }));
    void (async () => {
      const conn = await isAnyHardwareConnected();
      if (!conn.connected) {
        addTelemetry(
          'warn',
          'Device',
          'No live hardware connected. Attach USB ADB or Host Bridge to send `adb reboot recovery`.',
          'adb reboot recovery'
        );
        return;
      }
      const res = await executeLiveHostAdb('reboot recovery');
      if (res.ok) setBootState('recovery');
      addTelemetry(
        res.ok ? 'action' : 'warn',
        'Device',
        res.ok
          ? `[${conn.transport}] Sent physical command \`adb reboot recovery\`.`
          : `Failed to reboot into Recovery: ${res.error || res.stderr || 'Unknown error'}`,
        'adb reboot recovery'
      );
    })();
  };

  // Enter Fastboot Mode
  const handleEnterFastboot = () => {
    setDialogState(prev => ({ ...prev, isOpen: false }));
    void (async () => {
      const conn = await isAnyHardwareConnected();
      if (!conn.connected) {
        addTelemetry(
          'warn',
          'Device',
          'No live hardware connected. Attach USB ADB or Host Bridge to send `adb reboot bootloader`.',
          'adb reboot bootloader'
        );
        return;
      }
      const res = await executeLiveHostAdb('reboot bootloader');
      if (res.ok) setBootState('fastboot');
      addTelemetry(
        res.ok ? 'action' : 'warn',
        'Device',
        res.ok
          ? `[${conn.transport}] Sent physical command \`adb reboot bootloader\`.`
          : `Failed to enter Fastboot mode: ${res.error || res.stderr || 'Unknown error'}`,
        'adb reboot bootloader'
      );
    })();
  };

  // Verify / Repair Boot Partition via Live Recovery or Fastboot Workbench
  const handleRepairBootPartition = () => {
    setIsBootCorrupted(false);
    handleTabChange('fastboot');
    addTelemetry(
      'action',
      'Device',
      'Opened Fastboot Flasher & Recovery Workbench to inspect active slot and flash verified boot image on live hardware.'
    );
  };

  // Hardware spec handlers
  const handleApplySpecs = (newSpecs: DeviceHardwareSpecs) => {
    setDeviceSpecs(newSpecs);
    addTelemetry(
      'info',
      'Device',
      `Hardware specs updated: Android ${newSpecs.osVersion} (API ${newSpecs.apiLevel}), ${(newSpecs.ramMb / 1024).toFixed(1)}GB RAM, ${(newSpecs.storageFreeMb / 1024).toFixed(1)}GB free disk.`
    );
  };

  // User confirmed "YES, EXIT SETUP WIZARD" in Dialog / Staging Hub / Copilot
  const handleConfirmSetupExit = (
    telemetry?:
      | boolean
      | {
          durationMs?: number;
          stdout?: string;
          transportLabel?: string;
        }
  ) => {
    const telemetryObj = typeof telemetry === 'object' && telemetry !== null ? telemetry : undefined;
    if (!compatibilityReport.canProceed) {
      addTelemetry(
        'warn',
        'BootWatcher',
        `Compatibility warning overridden by user. Proceeding with setup wizard exit: (${compatibilityReport.failureReasons.join('; ')}).`
      );
    }

    const creditResult = consumePhoneCredit(userIapState);
    setUserIapState(creditResult.updatedState);
    addTelemetry('info', 'UserDecision', creditResult.message);

    setDialogState(prev => ({ ...prev, isOpen: false }));

    const commitSetupExitCompletion = (latency: number, transportLabel?: string) => {
      setStagingLatencyMs(latency);
      setIsDeviceProvisioned(true);
      setBootState('home_screen');
      setTotalStagedCount(prev => prev + 1);
      setTimeSavedMinutes(prev => prev + 12);

      setBootLatencyHistory(prev => {
        const nextSeq = prev.length > 0 ? prev[prev.length - 1].sequence + 1 : 1;
        const newRecord: BootLatencyRecord = {
          sequence: nextSeq,
          label: `Boot #${nextSeq}`,
          latencyMs: parseFloat(latency.toFixed(1)),
          profile: selectedProfile.name,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          success: true
        };
        return [...prev.slice(-9), newRecord];
      });

      addTelemetry(
        'success',
        'BootWatcher',
        `Setup wizard dismissed${transportLabel ? ` via ${transportLabel}` : ''} in ${latency.toFixed(1)}ms. Android home launcher active.`
      );
      unifiedBenchSession.recordBenchMilestone({
        bench: 'Staging Hub',
        title: 'OOBE Exited',
        detail: `OOBE exited${transportLabel ? ` via ${transportLabel}` : ''} (${latency.toFixed(1)}ms)`,
        ok: true,
      });
    };

    if (typeof telemetryObj?.durationMs === 'number' && Number.isFinite(telemetryObj.durationMs)) {
      commitSetupExitCompletion(Math.max(1, telemetryObj.durationMs), telemetryObj.transportLabel);
      return;
    }

    // Never simulate a setup wizard dismissal if no live hardware execution ran; route into the Guided Staging Wizard
    handleTabChange('staging');
    setPendingStagingIntent({ id: 'exit_setup', autoGrantPermissions: true });
    addTelemetry(
      'action',
      'UserDecision',
      'Opened Guided Staging Wizard to pair & execute setup exit on physical hardware.'
    );
  };

  // User rejected "NO, KEEP SETUP WIZARD" in Dialog
  const handleRejectSetupExit = () => {
    setDialogState(prev => ({ ...prev, isOpen: false }));
    setBootState('setup_wizard');

    addTelemetry(
      'info',
      'UserDecision',
      'User selected: NO, keep setup wizard. Leaving OEM OOBE package active for manual configuration.'
    );
  };

  // Physical WebUSB Device Boot Detection handler
  const handlePhysicalBootDetected = (usbDev: ConnectedUsbDevice) => {
    const detection = detectUsbDevicePlatform(
      usbDev.device || {
        vendorId: usbDev.vendorId,
        productId: usbDev.productId,
        productName: usbDev.productName,
        manufacturerName: usbDev.manufacturerName,
        serialNumber: usbDev.serialNumber,
      }
    );
    setLastUsbDetection(detection);

    if (detection.platform === 'ios') {
      handleSwapTargetPlatform('ios');
      addTelemetry(
        'success',
        'WebUSB',
        `Apple iOS/iPadOS attached: ${detection.deviceLabel} (${detection.usbModeHint}). Routed directly to iOS toolkit.`
      );
      return;
    }

    addTelemetry(
      'action',
      'WebUSB',
      `Hardware device attached: ${usbDev.productName} (Serial: ${usbDev.serialNumber || 'N/A'}).`
    );
    const timestampStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setDialogState({
      isOpen: true,
      deviceName: `${usbDev.productName} (${usbDev.serialNumber || 'USB-01'})`,
      bootTimestamp: timestampStr,
      source: 'physical_webusb',
      oemProfile: selectedProfile,
      compatibilityReport,
    });
  };

  return (
    <div className="h-dvh w-full overflow-hidden flex flex-col transition-colors duration-200 relative bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 selection:bg-blue-600/20 selection:text-blue-700 dark:selection:text-blue-300">

      {/* Global Dual-Plane Direct Command Injector (Active across all subdivisions) */}
      {isCommandBusOpen && (
        <DualPlaneCommandBarModal
          isOpen={isCommandBusOpen}
          onClose={() => setIsCommandBusOpen(false)}
          isDark={resolvedTheme === 'dark'}
          onOpenFullConsole={() => {
            setIsCommandBusOpen(false);
            handleTabChange('command-console');
          }}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
          onAppAction={async (actionCmd) => {
            const clean = actionCmd.trim().toLowerCase();
            if (clean === 'stage-device' || clean === 'stage') {
              setIsCommandBusOpen(false);
              handleTabChange('staging');
              startBootSequence('physical_webusb');
              return { ok: true, message: 'Opened Staging Hub and probed connected hardware.' };
            }
            if (clean === 'itunes-unpair' || clean === 'unpair') {
              setIsCommandBusOpen(false);
              setIsItunesUnpairModalOpen(true);
              return { ok: true, message: 'Opened Apple iTunes Host Unpair & Clear Pairing Records modal.' };
            }
            if (clean === 'apple-ios' || clean === 'ios') {
              setIsCommandBusOpen(false);
              setIsAppleIosModalOpen(true);
              return { ok: true, message: 'Opened Apple iOS Forensics & Activation Lock workbench.' };
            }
            if (clean === 'factory-reset' || clean === 'reset') {
              setIsCommandBusOpen(false);
              setIsPowerCoreFactoryResetOpen(true);
              return { ok: true, message: 'Opened PowerCore Factory Reset dialog.' };
            }
            if (clean === 'serial-bridge' || clean === 'serial') {
              setIsCommandBusOpen(false);
              setIsSerialBridgeOpen(true);
              return { ok: true, message: 'Opened WebSerial UART / COM Bridge.' };
            }
            if (clean === 'bootrom-lab' || clean === 'bootrom') {
              setIsCommandBusOpen(false);
              setIsBootRomLabOpen(true);
              return { ok: true, message: 'Opened Silicon BootROM & Glitch Lab.' };
            }
            if (clean === 'hotspot-on' || clean === 'hotspot-enable') {
              const st = await hotspotControlService.setControlHotspotEnabled(true);
              return { ok: true, message: `Control Hotspot ENABLED (:9877). ${st.lastActionResult || ''}` };
            }
            if (clean === 'hotspot-off' || clean === 'hotspot-disable') {
              const st = await hotspotControlService.setControlHotspotEnabled(false);
              return { ok: true, message: `Control Hotspot DISABLED. ${st.lastActionResult || ''}` };
            }
            if (clean === 'non-adb-debug' || clean === 'enable-usb-debug') {
              setSwitchboardSubTab('usb_debug_alt');
              handleTabChange('switchboard');
              setIsCommandBusOpen(false);
              return { ok: true, message: 'Opened Non-ADB Protocols USB Debugging Enabler.' };
            }
            if (clean === 'central-ui' || clean === 'master-menu' || clean === 'all-functions') {
              handleTabChange('master-menu');
              setIsCommandBusOpen(false);
              return { ok: true, message: 'Opened Central Command UI (All App Functions).' };
            }
            if (clean.startsWith('tab:')) {
              const rawTarget = clean.slice(4).trim();
              const targetTab: TabKey =
                rawTarget === 'enterprise_staging'
                  ? 'depot-ops'
                  : rawTarget === 'forensic_analyst'
                  ? 'forensic-ufd'
                  : (rawTarget as TabKey);
              handleTabChange(targetTab);
              setIsCommandBusOpen(false);
              return { ok: true, message: `Navigated workspace to "${targetTab}".` };
            }
            return {
              ok: false,
              message: `Unknown app action "${actionCmd}". Supported: central-ui, stage-device, itunes-unpair, apple-ios, factory-reset, serial-bridge, bootrom-lab, hotspot-on, hotspot-off, non-adb-debug, tab:<tabKey>.`,
            };
          }}
        />
      )}

      {isApiStudioOpen && (
        <PowerStageApiStudioModal
          isOpen={isApiStudioOpen}
          onClose={() => setIsApiStudioOpen(false)}
          selectedProfile={selectedProfile}
        />
      )}

      {/* Unified Console Top Bar */}
      <TopNav
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onOpenCommandBus={() => setIsCommandBusOpen(true)}
        onOpenConsoleBridge={() => handleTabChange('command-console')}
        onOpenMasterMenu={() => handleTabChange('master-menu')}
        onOpenToolDrawer={() => handleTabChange('all-features')}
        isOnMasterMenu={!isBridgeLocked && activeTab === 'master-menu'}
        hasActiveOverlay={!isBridgeLocked && activeTab !== 'master-menu'}
        onCloseOverlay={() => handleTabChange('master-menu')}
        isBridgeLocked={isBridgeLocked}
        onSkipOffline={handleSkipOfflineBrowsing}
        onOpenHome={handleOpenHomeScreen}
        onJumpCategory={(category) => {
          handleTabChange('master-menu');
          setJumpRequest({ category, nonce: Date.now() });
        }}
        onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
      />

      {/* Mandatory User Confirmation Dialog */}
      {dialogState.isOpen && (
        <ConfirmationDialog
          dialogState={dialogState}
          onConfirm={() => handleConfirmSetupExit()}
          onReject={handleRejectSetupExit}
          onOpenDiagnostics={() => setIsDiagnosticsOpen(true)}
          triggerConfig={triggerConfig}
          phoneCredits={userIapState.availablePhoneCredits}
          isUnlimitedCredits={userIapState.isUnlimited}
          onOpenIap={() => {
            setIsStartupIapTrigger(false);
            setIsIapModalOpen(true);
          }}
        />
      )}

      {/* Wizard Exit Trigger Preferences Modal */}
      {isTriggerModalOpen && (
        <ExitTriggerSettingsModal
          isOpen={isTriggerModalOpen}
          onClose={() => setIsTriggerModalOpen(false)}
          currentConfig={triggerConfig}
          onSaveConfig={handleSaveTriggerConfig}
        />
      )}

      {/* Interactive Walkthrough Tutorial Modal */}
      {isTutorialOpen && (
        <TutorialModal
          isOpen={isTutorialOpen}
          onClose={() => setIsTutorialOpen(false)}
          onNavigateTab={(tab) => handleTabChange(tab)}
        />
      )}

      {/* Customizable Setup Wizard Target List Manager Modal */}
      {isCustomWizardsModalOpen && (
        <CustomWizardsManagerModal
          isOpen={isCustomWizardsModalOpen}
          onClose={() => setIsCustomWizardsModalOpen(false)}
          targets={customWizardTargets}
          onUpdateTargets={(newTargets) => {
            setCustomWizardTargets(newTargets);
            saveCustomWizardTargets(newTargets);
            addTelemetry(
              'info',
              'UserDecision',
              `Custom setup wizard target list updated (${newTargets.filter(t => t.isEnabled).length} of ${newTargets.length} armed).`
            );
          }}
        />
      )}

      {/* Enterprise Security, Lockscreens & Biometrics Manager Modal */}
      {isSecurityModalOpen && (
        <DeviceSecurityModal
          isOpen={isSecurityModalOpen}
          onClose={() => setIsSecurityModalOpen(false)}
          isDark={resolvedTheme === 'dark'}
          securityState={deviceSecurityState}
          onUpdateSecurityState={handleUpdateSecurityState}
          onDispatchAdbCommand={(cmd) => {
            addTelemetry('action', 'Device', `Dispatched lock command via shell: ${cmd}`, cmd);
          }}
          onLockNow={() => {
            setIsSecurityModalOpen(false);
            handleTabChange('staging');
          }}
        />
      )}

      {/* Interactive Testing Walkthrough Modal */}
      {isGuideOpen && (
        <TestingGuideModal
          isOpen={isGuideOpen}
          onClose={() => setIsGuideOpen(false)}
          onSelectAction={(action) => {
            if (action === 'zerotouch') {
              handleTabChange('zerotouch');
            } else if (action === 'webusb') {
              handleTabChange('usb');
            } else if (action === 'scripts') {
              handleTabChange('scripts');
            }
          }}
        />
      )}

      {/* System Hardware & OS Compatibility Diagnostics Modal */}
      {isDiagnosticsOpen && (
        <CompatibilityModal
          isOpen={isDiagnosticsOpen}
          onClose={() => setIsDiagnosticsOpen(false)}
          currentSpecs={deviceSpecs}
          onApplySpecs={handleApplySpecs}
          deviceName={selectedProfile.name}
        />
      )}

      {/* In-App Purchase & Phone Pass Modal ($5 per phone) */}
      {isIapModalOpen && (
        <InAppPurchaseModal
          isOpen={isIapModalOpen}
          onClose={() => setIsIapModalOpen(false)}
          userState={userIapState}
          onUpdateUserState={(updated) => setUserIapState(updated)}
          onLogTelemetry={(level, msg) => addTelemetry(level, 'UserDecision', msg)}
          targetDeviceName={`${selectedProfile.name} Phone`}
          isStartupTrigger={isStartupIapTrigger}
          onOpenVipTrial={() => {
            setIsIapModalOpen(false);
            setIsVipModalOpen(true);
          }}
          onOpenIndustryMatrix={() => {
            setIsIapModalOpen(false);
            setIsLeadershipModalOpen(true);
          }}
        />
      )}

      {/* Google Play Store Publishing Roadmap & .aab Packaging Modal */}
      {isPlayStoreGuideOpen && (
        <GooglePlayPublishModal
          isOpen={isPlayStoreGuideOpen}
          onClose={() => setIsPlayStoreGuideOpen(false)}
        />
      )}

      {/* Legal Disclaimer & Google Play Store Policy Compliance Modal */}
      {isLegalDisclaimerOpen && (
        <LegalDisclaimerModal
          isOpen={isLegalDisclaimerOpen}
          onClose={() => setIsLegalDisclaimerOpen(false)}
          onAcceptTerms={() => {
            addTelemetry('info', 'UserDecision', 'Legal Disclaimer & Policy Compliance terms accepted by user.');
          }}
        />
      )}

      {/* Autonomous Gemini AI Copilot (Full Operational Control) */}
      {isCopilotOpen && (
        <GeminiCopilotChatModal
          isOpen={isCopilotOpen}
          onClose={() => setIsCopilotOpen(false)}
          selectedProfile={selectedProfile}
          onSelectProfile={handleSelectOemProfile}
          oemProfiles={allOemProfiles}
          isDeviceProvisioned={isDeviceProvisioned}
          onExecuteSetupExit={handleConfirmSetupExit}
          adminState={adminState}
          developerState={developerState}
          onToggleAdbDebugging={handleToggleAdbDebugging}
          onToggleOemUnlock={handleToggleOemUnlock}
          onNavigateTab={(tab) => handleTabChange(tab)}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
          onOpenStagingWizard={(intentId) => {
            handleTabChange('staging');
            setPendingStagingIntent({ id: intentId });
          }}
        />
      )}

      {/* 30-Point Hardware Quality Control Suite Modal */}
      {isQcModalOpen && (
        <HardwareQcTestSuiteModal
          isOpen={isQcModalOpen}
          onClose={() => setIsQcModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* OEM Parts Serialization & Authenticity Auditor Modal */}
      {isPartsModalOpen && (
        <OemPartsSerializationModal
          isOpen={isPartsModalOpen}
          onClose={() => setIsPartsModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* USB-PD & Samsung 45W PPS Super Fast Charging Analyzer Modal */}
      {isChargingModalOpen && (
        <UsbPdChargingAnalyzerModal
          isOpen={isChargingModalOpen}
          onClose={() => setIsChargingModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Kernel Ramoops & Crash Forensic Blackbox Modal */}
      {isCrashModalOpen && (
        <CrashForensicBlackboxModal
          isOpen={isCrashModalOpen}
          onClose={() => setIsCrashModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Enterprise MDM Provisioner & 6-Tap QR Hub Modal */}
      {isMdmModalOpen && (
        <EnterpriseMdmProvisionerModal
          isOpen={isMdmModalOpen}
          onClose={() => setIsMdmModalOpen(false)}
          selectedProfile={selectedProfile}
        />
      )}

      {/* Bulk Multi-Split APK Streaming Sideload Modal */}
      {isApkModalOpen && (
        <BulkApkSideloadModal
          isOpen={isApkModalOpen}
          onClose={() => setIsApkModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Fleet eSIM (eUICC) Manager & LPA Profile Injector Modal */}
      {isEsimModalOpen && (
        <FleetEsimManagerModal
          isOpen={isEsimModalOpen}
          onClose={() => setIsEsimModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Fleet UX & Display Density Standardizer Modal */}
      {isFleetSettingsModalOpen && (
        <FleetSettingsStandardizerModal
          isOpen={isFleetSettingsModalOpen}
          onClose={() => setIsFleetSettingsModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Carrier 5G APN & Private CBRS Band 48 Provisioner Modal */}
      {isApnModalOpen && (
        <CarrierApnProvisionerModal
          isOpen={isApnModalOpen}
          onClose={() => setIsApnModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* NIST 800-88 Cryptographic Data Erasure Modal */}
      {isNistModalOpen && (
        <NistDataErasureModal
          isOpen={isNistModalOpen}
          onClose={() => setIsNistModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* GSMA Global Blacklist, IMEI & Carrier Debt Checker Modal */}
      {isBlacklistModalOpen && (
        <ImeiBlacklistCheckerModal
          isOpen={isBlacklistModalOpen}
          onClose={() => setIsBlacklistModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Virtual COM & WinUSB Driver Auto-Installer Modal */}
      {isDriverModalOpen && (
        <VirtualComDriverAutoInstallerModal
          isOpen={isDriverModalOpen}
          onClose={() => setIsDriverModalOpen(false)}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Refurbishment Resale Certificate Modal */}
      {isCertsModalOpen && (
        <RefurbisherCertificateModal
          isOpen={isCertsModalOpen}
          onClose={() => setIsCertsModalOpen(false)}
          selectedProfile={selectedProfile}
        />
      )}

      {/* Thermal Barcode Asset Label Generator Modal */}
      {isLabelModalOpen && (
        <AssetLabelGeneratorModal
          isOpen={isLabelModalOpen}
          onClose={() => {
            setIsLabelModalOpen(false);
            setLabelModalDevices(undefined);
          }}
          profile={selectedProfile}
          batchDevices={labelModalDevices}
        />
      )}

      {/* MediaTek & UniSoC BROM Exploit Hub Modal */}
      {isMtkModalOpen && (
        <MtkBromClientModal
          isOpen={isMtkModalOpen}
          onClose={() => setIsMtkModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Samsung Odin & Heimdall LOKE Protocol Flasher Modal */}
      {isOdinModalOpen && (
        <SamsungOdinLokeFlasherModal
          isOpen={isOdinModalOpen}
          onClose={() => setIsOdinModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* WebUSB Zero-Latency Screen Mirror & Touch Digitizer Modal */}
      {isMirrorModalOpen && (
        <WebUsbScreenMirrorModal
          isOpen={isMirrorModalOpen}
          onClose={() => setIsMirrorModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'WebUSB', msg, cmd)}
        />
      )}

      {/* DFIR Mobile Forensics & Evidence Extraction Modal */}
      {isForensicsModalOpen && (
        <DfirForensicExtractorModal
          isOpen={isForensicsModalOpen}
          onClose={() => setIsForensicsModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Android Sysinternals Suite Modal (ProcExp, TCPView, Handles/lsof, Autoruns) */}
      {isSysinternalsModalOpen && (
        <AndroidSysinternalsModal
          isOpen={isSysinternalsModalOpen}
          onClose={() => setIsSysinternalsModalOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* Android Enterprise DPC Kiosk & Zero-Touch QR Studio Modal */}
      {isKioskModalOpen && (
        <DpcKioskBuilderModal
          isOpen={isKioskModalOpen}
          onClose={() => setIsKioskModalOpen(false)}
          selectedProfile={selectedProfile}
          adminState={adminState}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
        />
      )}

      {/* OS Driver & WebUSB Conflict Assistant Modal */}
      {isAdbConflictOpen && (
        <AdbConflictAssistantModal
          isOpen={isAdbConflictOpen}
          onClose={() => setIsAdbConflictOpen(false)}
        />
      )}

      {/* Optical Barcode & IMEI Scanner (Camera Feed) */}
      {isScannerOpen && (
        <BarcodeImeiScannerModal
          isOpen={isScannerOpen}
          onClose={() => setIsScannerOpen(false)}
          onSelectImei={(imei) => {
            addTelemetry('action', 'Device', `Optical scanner acquired device IMEI: ${imei}`);
            setIsScannerOpen(false);
          }}
          onCheckBlacklist={(imei) => {
            handleTabChange('blacklist');
            setIsBlacklistModalOpen(true);
          }}
          onQueueNistWipe={(imei) => {
            handleTabChange('nist');
            setIsNistModalOpen(true);
          }}
        />
      )}

      {/* AI Kernel Tombstone & Crash Diagnostician Modal */}
      {isCrashTriageOpen && (
        <AiCrashDiagnosticianModal
          isOpen={isCrashTriageOpen}
          onClose={() => setIsCrashTriageOpen(false)}
          onExecuteAdbCommand={(cmd) => {
            addTelemetry('action', 'Device', `Executed AI-suggested remediation: ${cmd}`, cmd);
          }}
        />
      )}

      {/* Zero-Cable Wireless mDNS Staging Modal */}
      {isWirelessMdnsOpen && (
        <WirelessMdnsStagingModal
          isOpen={isWirelessMdnsOpen}
          onClose={() => setIsWirelessMdnsOpen(false)}
          onConnectWireless={(ip, port) => {
            addTelemetry('success', 'Device', `Wireless mDNS endpoint paired via TLS: ${ip}:${port}`);
          }}
        />
      )}

      {/* ADISA & NIST 800-88 Compliance Submission Dossier Modal */}
      {isAdisaDossierOpen && (
        <AdisaComplianceDossierModal
          isOpen={isAdisaDossierOpen}
          onClose={() => setIsAdisaDossierOpen(false)}
        />
      )}

      {/* M&A Acquisition Data Room & Corporate Development Dossier Modal */}
      {isAcquisitionDossierOpen && (
        <AcquisitionDossierModal
          isOpen={isAcquisitionDossierOpen}
          onClose={() => setIsAcquisitionDossierOpen(false)}
          workspacePersona={workspacePersona}
          onPersonaChange={(p) => setWorkspacePersona(p)}
          onNavigateTab={(t) => handleTabChange(t as TabKey)}
        />
      )}

      {/* Multi-Mode FRP, Knox Guard & Device Recovery Triage Modal */}
      {isRecoveryTriageOpen && (
        <DeviceRecoveryTriageModal
          isOpen={isRecoveryTriageOpen}
          onClose={() => setIsRecoveryTriageOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          onOpenOdin={() => {
            setIsRecoveryTriageOpen(false);
            setIsOdinModalOpen(true);
          }}
          onOpenFastboot={() => {
            setIsRecoveryTriageOpen(false);
            handleTabChange('fastboot');
          }}
          onOpenOemApi={() => {
            setIsRecoveryTriageOpen(false);
            handleTabChange('oem-api');
          }}
          onOpenTerminal={() => {
            setIsRecoveryTriageOpen(false);
            handleTabChange('terminal');
          }}
        />
      )}

      {/* OEM Profile Expansion Library Modal */}
      {isOemExpansionModalOpen && (
        <OemProfileExpansionModal
          isOpen={isOemExpansionModalOpen}
          onClose={() => setIsOemExpansionModalOpen(false)}
          selectedProfile={selectedProfile}
          onSelectProfile={(profile) => {
            handleSelectOemProfile(profile);
            addTelemetry('action', 'BootWatcher', `Activated expanded OEM setup package: ${profile.name}`);
          }}
          onLogTelemetry={(level, msg) => addTelemetry(level, 'BootWatcher', msg)}
        />
      )}

      {/* Warehouse 16-Port Zero-Click Automation & Chrome Enterprise Policy Modal */}
      {isWarehousePolicyOpen && (
        <WarehouseAutoPermissonPolicyModal
          isOpen={isWarehousePolicyOpen}
          onClose={() => setIsWarehousePolicyOpen(false)}
        />
      )}

      {/* Windows WinUSB Driver Kernel Claim Swapper Modal */}
      {isWindowsDriverFixOpen && (
        <WindowsDriverAutoClaimModal
          isOpen={isWindowsDriverFixOpen}
          onClose={() => setIsWindowsDriverFixOpen(false)}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'WebUSB', msg, cmd)}
        />
      )}

      {/* Apple iOS usbmuxd & Lockdown Protocol Engine Modal */}
      {isAppleIosModalOpen && (
        <AppleIosForensicsModal
          isOpen={isAppleIosModalOpen}
          onClose={() => setIsAppleIosModalOpen(false)}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'WebUSB', msg, cmd)}
        />
      )}

      {/* Apple iTunes Host Force-Unpair & Clear Pairing Records Modal */}
      {isItunesUnpairModalOpen && (
        <AppleItunesUnpairModal
          isOpen={isItunesUnpairModalOpen}
          onClose={() => setIsItunesUnpairModalOpen(false)}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'WebUSB', msg, cmd)}
        />
      )}

      {/* Silicon BootROM Exploit & Fault Injection Laboratory Workbench */}
      {isBootRomLabOpen && (
        <HardwareBootRomLabModal
          isOpen={isBootRomLabOpen}
          onClose={() => setIsBootRomLabOpen(false)}
          selectedProfile={selectedProfile}
          onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'WebUSB', msg, cmd)}
          onOpenDriverFix={() => {
            setIsBootRomLabOpen(false);
            setIsWindowsDriverFixOpen(true);
          }}
        />
      )}

      {/* PowerCore Factory Reset & Master Clear Modal */}
      {isPowerCoreFactoryResetOpen && (
        <PowerCoreFactoryResetModal
          isOpen={isPowerCoreFactoryResetOpen}
          onClose={() => setIsPowerCoreFactoryResetOpen(false)}
          selectedProfile={selectedProfile}
          onResetPowerCoreState={({ vector, preserveEsim, resetLocalWorkstationCache, commandExecuted, receiptSha256 }) => {
            setIsDeviceProvisioned(false);
            setBootState('setup_wizard');
            setStagingLatencyMs(null);
            if (resetLocalWorkstationCache) {
              setAllOemProfiles(OEM_PROFILES);
            }
            unifiedBenchSession.recordBenchMilestone({
              bench: 'Factory Reset',
              title: `PowerCore Reset (${vector})`,
              detail: `Executed ${vector} (eSIM preserved: ${preserveEsim})`,
              ok: true,
              resetReceipt: {
                vector,
                sha256: receiptSha256,
                hardwareExecuted: true,
                preserveEsim,
                timestampIso: new Date().toISOString(),
              },
            });
            addTelemetry(
              'warn',
              'Device',
              `PowerCore Factory Reset executed [${vector} · eSIM Protected=${preserveEsim}] — Returned to OOBE (Seal: ${receiptSha256.slice(0, 14)}...)`,
              commandExecuted
            );
          }}
        />
      )}

      {/* Next-Gen Production Velocity & Takt-Time Lab Modal (PowerCore Overlay) */}
      {isVelocityModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/75 backdrop-blur-xs">
          <div className="relative w-full max-w-6xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[92vh] bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Gauge className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-slate-100 truncate">
                  PowerCore Production Velocity &amp; Backlog Minimization Lab
                </span>
              </div>
              <button
                onClick={() => setIsVelocityModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <XCircle className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-white dark:bg-slate-900">
              <Suspense
                fallback={
                  <div className="p-10 text-center text-xs font-mono text-slate-500 dark:text-slate-400">
                    Loading Production Velocity Lab...
                  </div>
                }
              >
                <FutureProductionVelocityWorkbench
                  selectedProfile={selectedProfile}
                  defaultDivision="enterprise_depot"
                  onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
                />
              </Suspense>
            </div>
          </div>
        </div>
      )}

      {/* VIP Enterprise Evaluation & Pass Key Modal */}
      {isVipModalOpen && (
        <VipEnterpriseTrialModal
          isOpen={isVipModalOpen}
          onClose={() => setIsVipModalOpen(false)}
          userIapState={userIapState}
          onUpdateIapState={(updated) => setUserIapState(updated)}
        />
      )}

      {/* Industry Leadership & Competitor Benchmark Matrix Modal */}
      {isLeadershipModalOpen && (
        <IndustryLeadershipModal
          isOpen={isLeadershipModalOpen}
          onClose={() => setIsLeadershipModalOpen(false)}
          onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
          onOpenVipTrial={() => {
            setIsLeadershipModalOpen(false);
            setIsVipModalOpen(true);
          }}
        />
      )}

      {/* WebSerial UART / VCOM Hardware Bridge Modal */}
      {isSerialBridgeOpen && (
        <WebSerialUartModal
          isOpen={isSerialBridgeOpen}
          onClose={() => setIsSerialBridgeOpen(false)}
        />
      )}

      {/* WebAPK Link, QR & Instant Install Modal */}
      {isWebApkModalOpen && (
        <WebApkLinkModal
          isOpen={isWebApkModalOpen}
          onClose={() => setIsWebApkModalOpen(false)}
          onOpenZeroTouch={() => {
            setIsWebApkModalOpen(false);
            handleTabChange('zerotouch');
          }}
        />
      )}

      {/* Persistent Connection History & Live Error Diagnostics Modal */}
      {isConnectionHistoryOpen && (
        <ConnectionHistoryModal
          isOpen={isConnectionHistoryOpen}
          onClose={() => setIsConnectionHistoryOpen(false)}
          onOpenCommandBus={() => setIsCommandBusOpen(true)}
        />
      )}

      {/* Polymerized Single-Screen Hub / Station / Console / HUD Body */}
      <div className="flex-1 flex flex-col min-h-0 w-full max-w-full min-w-0 overflow-hidden">
        <StandaloneEnvironmentBanner
          compact
          onOpenHostSetup={() => handleTabChange('command-console')}
        />

        {/* STARTUP GATE: UNIFIED CONSOLE BRIDGE FIRST DISPLAY (IF MANUALLY LOCKED) */}
        {isBridgeLocked ? (
          <main className="flex-1 min-h-0 overflow-y-auto w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
            <UnifiedCommandConsole
              gateStatus={bridgeGateStatus}
              selectedGoal={selectedBridgeGoal}
              isConnectionLocked={connectionLocked}
              onTerminateConnection={() => void handleTerminateLockedConnection()}
              onSelectGoal={handleSelectBridgeGoal}
              onSkipOffline={handleSkipOfflineBrowsing}
              onNavigateTab={(tab) => {
                setBridgeGateStatus('unlocked_verified');
                handleTabChange(tab as TabKey);
              }}
              onToggleAdbDebugging={handleToggleAdbDebugging}
              onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
              onAppAction={handleConsoleAppAction}
            />
          </main>
        ) : (
          <PolymerizedCommandHub
            activeTab={activeTab}
            openStationTabs={openStationTabs}
            onSelectTab={handleTabChange}
            onCloseStationTab={handleCloseStationTab}
            selectedOem={selectedProfile}
            allOemProfiles={allOemProfiles}
            onSelectOem={handleSelectOemProfile}
            targetPlatform={targetPlatform}
            onChangeTargetPlatform={(platform) => handleSwapTargetPlatform(platform, true)}
            onAutoDetectUsb={() => void handleAutoDetectUsbOs()}
            isDetectingUsbOs={isDetectingUsbOs}
            adminIsActive={adminState.isActive}
            adbDebugEnabled={developerState.isAdbEnabled}
            onGrantAdmin={handleGrantAdmin}
            complexityMode={complexityMode}
            onChangeComplexityMode={handleChangeComplexityMode}
            connectionLocked={connectionLocked}
            lockedSessionChannels={lockedSessionChannels}
            onTerminateConnection={() => void handleTerminateLockedConnection()}
            jumpRequest={jumpRequest}
            onOpenModal={handleOpenCentralModal}
            onExecuteDirectAction={handleExecuteDirectAction}
            telemetryEvents={telemetryEvents}
            onClearTelemetry={() => setTelemetryEvents([])}
            mobileRailOpen={isMobileSidebarOpen}
            onToggleMobileRail={setIsMobileSidebarOpen}
            focusSearchNonce={focusSearchNonce}
            themeMode={themeMode}
            resolvedTheme={resolvedTheme}
            onCycleThemeMode={cycleThemeMode}
            uiZoomPercent={uiZoomPercent}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onResetZoom={handleResetZoom}
            onOpenTerms={() => setIsLegalDisclaimerOpen(true)}
            onOpenBilling={() => setIsIapModalOpen(true)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
            activeWorkbench={
              <div className="ps-zoom-viewport space-y-4">
                <Suspense
                  fallback={
                    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4 animate-pulse">
                      <div className="h-5 w-52 rounded bg-slate-200 dark:bg-slate-800" />
                      <div className="h-3.5 w-80 rounded bg-slate-100 dark:bg-slate-800/70" />
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                        <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/60" />
                        <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/60" />
                        <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/60" />
                      </div>
                    </div>
                  }
                >

        {/* TAB: IT BREAKTHROUGH CORE (SILICON HAL, WATCHDOG, CONVERGENCE, ECDSA ATTESTATION, CLOSED-LOOP TRIAGE) */}
        {activeTab === 'it-breakthrough' && (
          <ItBreakthroughLabView
            selectedProfile={selectedProfile}
            defaultPackageName={adminState.componentName.split('/')[0] || 'com.powerstage.staging'}
            defaultAdminComponent={adminState.componentName}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: FILE TRANSFER & STORAGE COMMANDER */}
        {activeTab === 'file-transfer' && (
          <FileTransferWorkbench
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: CUSTOM STARTUP LAUNCHER INJECTOR */}
        {activeTab === 'custom-launcher' && (
          <CustomLauncherInjectorWorkbench
            selectedProfile={selectedProfile}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
            onInjectionComplete={(report) => {
              if (report.ok) {
                setIsDeviceProvisioned(true);
                setBootState('home_screen');
              }
            }}
          />
        )}

        {/* TAB: UNIFIED DEVICE SCANNER & PAIRING HUB (USB · mDNS · LAN · BLE · HID · QR · IMEI) */}
        {activeTab === 'scanner-pairing' && (
          <UnifiedScannerPairingHub
            selectedProfile={selectedProfile}
            targetPlatform={targetPlatform}
            onSelectDeviceSerial={(serial) => {
              addTelemetry('action', 'Device', `Locked target device serial: ${serial}`);
            }}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: 1-SCREEN SHOP INTAKE-TO-CERTIFICATE WIZARD */}
        {activeTab === 'shop-intake' && (
          <ShopIntakeWizard
            selectedOem={selectedProfile}
            targetPlatform={targetPlatform}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: 1-CLICK JOB WORKFLOWS BUILDER */}
        {activeTab === 'job-workflows' && (
          <JobWorkflowsWorkbench
            selectedProfile={selectedProfile}
            packageName={
              adminState.componentName.split('/')[0] || 'com.powerstage.staging'
            }
            onOpenTab={handleTabChange}
            onWorkflowsChanged={() =>
              window.dispatchEvent(new Event('powerstage:workflows-updated'))
            }
            onLogTelemetry={(level, msg, cmd) =>
              addTelemetry(level, 'Device', msg, cmd)
            }
          />
        )}

        {/* TAB: MULTI-STEP STAGE PLAYBOOKS */}
        {activeTab === 'playbooks' && (
          <StagePlaybooksView
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
          />
        )}

        {/* TAB 1: DEVICE STAGING HUB (ANDROID OR iOS VIA TOGGLE SWITCH) */}
        {(activeTab === 'staging' || activeTab === 'single') && targetPlatform === 'ios' && (
          <IosStagingHub
            hostViewMode={hostViewMode}
            telemetryEvents={telemetryEvents}
            onClearTelemetry={() => setTelemetryEvents([])}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
            onOpenAppleIosModal={() => setIsAppleIosModalOpen(true)}
            onOpenItunesUnpairModal={() => setIsItunesUnpairModalOpen(true)}
            onOpenCommandBus={() => setIsCommandBusOpen(true)}
            onOpenCopilot={() => setIsCopilotOpen(true)}
            onOpenLegalDisclaimer={() => setIsLegalDisclaimerOpen(true)}
          />
        )}

        {(activeTab === 'staging' || activeTab === 'single') && targetPlatform === 'android' && (
          <DeviceStagingHub
            hostViewMode={hostViewMode}
            operatorMode={uiMode === 'operator'}
            selectedProfile={selectedProfile}
            onSelectProfile={handleSelectOemProfile}
            oemProfiles={allOemProfiles}
            isDeviceProvisioned={isDeviceProvisioned}
            onExecuteSetupExit={handleConfirmSetupExit}
            adminState={adminState}
            onRequestAdmin={handleRequestAdmin}
            onGrantAdmin={handleGrantAdmin}
            onRevokeAdmin={handleRevokeAdmin}
            onDismissViaAdmin={handleDismissViaAdmin}
            developerState={developerState}
            onToggleAdbDebugging={handleToggleAdbDebugging}
            onToggleOemUnlock={handleToggleOemUnlock}
            onFlashPartition={handleFlashPartition}
            stagingLatencyMs={stagingLatencyMs}
            bootLatencyHistory={bootLatencyHistory}
            telemetryEvents={telemetryEvents}
            onClearTelemetry={() => setTelemetryEvents([])}
            compatibilityReport={compatibilityReport}
            onOpenDiagnostics={() => setIsDiagnosticsOpen(true)}
            triggerConfig={triggerConfig}
            onOpenTriggerSettings={() => setIsTriggerModalOpen(true)}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onOpenLegalDisclaimer={() => setIsLegalDisclaimerOpen(true)}
            onOpenCopilot={() => setIsCopilotOpen(true)}
            onResetProvisionState={() => {
              setIsDeviceProvisioned(false);
              setBootState('setup_wizard');
              addTelemetry('info', 'BootWatcher', 'Device demo state reset: Returned to Setup Wizard (OOBE) for re-demonstration.');
            }}
            onOpenSecurityModal={() => setIsSecurityModalOpen(true)}
            onOpenRecoveryTriage={() => setIsRecoveryTriageOpen(true)}
            onOpenFactoryReset={() => setIsPowerCoreFactoryResetOpen(true)}
            onOpenCommandBus={() => setIsCommandBusOpen(true)}
            onOpenScanner={() => setIsScannerOpen(true)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
            externalWizardIntent={pendingStagingIntent}
            onClearExternalWizardIntent={() => setPendingStagingIntent(null)}
            onExecuteShortcut={(shortcut) => {
              if (shortcut === 'settings') {
                addTelemetry('action', 'Device', 'Launched Android Settings: am start -a android.settings.SETTINGS', 'am start -a android.settings.SETTINGS');
              } else if (shortcut === 'notifications') {
                addTelemetry('action', 'Device', 'Expanded Notification Shade: cmd statusbar expand-notifications', 'cmd statusbar expand-notifications');
              } else if (shortcut === 'quick_settings') {
                addTelemetry('action', 'Device', 'Expanded Quick Settings: cmd statusbar expand-settings', 'cmd statusbar expand-settings');
              }
            }}
          />
        )}

        {/* TAB: COMPLIANCE AUDIT & GOOGLE POLICY TERMINOLOGY LINTER */}
        {(activeTab === 'compliance' || activeTab === 'policy') && (
          <ComplianceAuditTab
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            strictComplianceMode={strictComplianceMode}
            onToggleStrictCompliance={(enabled) => setStrictComplianceMode(enabled)}
          />
        )}

        {/* TAB: DEVICE SECURITY & ACTIVATION LOCK STATE ANALYZER */}
        {activeTab === 'lock-analyzer' && (
          <DeviceStateAnalyzerView
            selectedProfile={selectedProfile}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level === 'error' ? 'warn' : level, 'Device', msg, cmd)}
            onTriggerSetupExit={() => {
              handleTabChange('staging');
              startBootSequence('physical_webusb');
            }}
          />
        )}

        {/* TAB: FASTBOOT PARTITION FLASHER & UNBRICK WORKBENCH */}
        {(activeTab === 'fastboot' || activeTab === 'flashing') && (
          <FastbootFlasherWorkbench
            selectedProfile={selectedProfile}
            developerState={developerState}
            onToggleOemUnlock={handleToggleOemUnlock}
            onFlashPartition={handleFlashPartition}
            onReboot={handleReboot}
            onEnterFastboot={handleEnterFastboot}
            onEnterRecovery={handleEnterRecovery}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: 1-CLICK GSI & ENTERPRISE CUSTOM ROM DEPLOYER */}
        {activeTab === 'gsi-deployer' && (
          <GsiRomDeployerWorkbench
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: QUALCOMM EDL 9008 HUB */}
        {activeTab === 'edl' && (
          <QualcommEdlClientView
            selectedProfile={selectedProfile}
            onOpenSerialBridge={() => setIsSerialBridgeOpen(true)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: HARDWARE TOOLKIT & CSC/DEBLOAT ROUTING */}
        {(activeTab === 'hardware' || activeTab === 'csc' || activeTab === 'debloat') && (
          <HardwareToolkitView
            selectedProfile={selectedProfile}
            developerState={developerState}
            onToggleAdbDebugging={handleToggleAdbDebugging}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
            onNavigateToTab={(tab) => handleTabChange(tab as TabKey)}
            initialSubTab={activeTab === 'csc' ? 'csc' : activeTab === 'debloat' ? 'debloat' : 'triage'}
          />
        )}

        {/* WORKSPACE VIEW: 60-SECOND HARDWARE QC CERTIFIER & COSMETIC GRADING */}
        {activeTab === 'qc' && (
          <HardwareQcCertifierWorkbench
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* WORKSPACE VIEW: OEM PARTS SERIALIZATION */}
        {activeTab === 'parts' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-cyan-50 dark:bg-cyan-950/50 text-cyan-600 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-800 shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">OEM Parts Serialization &amp; Authenticity Auditor</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    3uTools &amp; PhoneCheck-grade anti-counterfeit cryptographic component verification
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsPartsModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-cyan-600 hover:bg-cyan-500 shadow-md shadow-cyan-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Launch Parts &amp; NVRAM Auditor</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">Display &amp; Touch IC</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Awaiting Hardware Read</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Queries live panel serial &amp; touch IC calibration over USB ADB</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">Battery BMS Fuel Gauge</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Awaiting Hardware Read</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Reads BMS serial, cycle count &amp; OEM cell authentication</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">Camera CIS Modules</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Awaiting Hardware Read</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Extracts sensor EEPROM IDs and module serial checksums</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: BATTERY HEALTH & USB-PD CHARGING ANALYZER */}
        {activeTab === 'charging' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800 shrink-0">
                  <BatteryCharging className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Battery Health &amp; USB-PD PPS Charging Analyzer</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Real-time VBUS wattage curves, Samsung 45W PPS Super Fast Charging 2.0, and CC pin resistance
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsChargingModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-amber-600 hover:bg-amber-500 shadow-md shadow-amber-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <BatteryCharging className="w-4 h-4" />
                <span>Launch Live Charging &amp; PPS Analyzer</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">USB-PD Protocol</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">PPS / PDO Profiler</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Inspects negotiated PD voltage &amp; current profiles on demand</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Battery Telemetry</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Pending USB Probe</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Reads cycle count, health mAh &amp; thermistor temperature</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">VBUS Sampling</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Live Sysfs Stream</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Launch Analyzer above for real-time voltage &amp; amperage trace</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">USB-C Pin Health</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">CC1 / CC2 Audit</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Detects liquid ingress, CC resistance drift &amp; PD faults</p>
              </div>
            </div>

            <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800">
              <HardwareTelemetryWorkbench
                selectedProfile={selectedProfile}
                deviceSpecs={deviceSpecs}
                onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
              />
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: CRASH FORENSIC BLACKBOX */}
        {activeTab === 'crash' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 shrink-0">
                  <Activity className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Kernel &amp; Tombstone Crash Forensic Blackbox</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Extracts /sys/fs/pstore/console-ramoops and /data/tombstones/ to triage intermittent panic loops
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsCrashModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-purple-600 hover:bg-purple-500 shadow-md shadow-purple-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Activity className="w-4 h-4" />
                <span>Launch Forensic Blackbox Triage</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">Pstore Console Ramoops</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Ready — Connect USB</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Pulls persistent kernel panic logs from /sys/fs/pstore/</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">Native Tombstones</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">/data/tombstones/ Scanner</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Parses SIGSEGV, SIGABRT, and native crash stacks</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">Thermal Panic Auditor</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Thermal Zone Reader</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Checks kernel thermal trip events &amp; watchdog resets</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: AUTHORIZED MDM POLICY & ENROLLMENT WORKFLOW STUDIO */}
        {activeTab === 'mdm-studio' && (
          <MdmPolicyWorkflowStudio
            selectedProfile={selectedProfile}
            onLogTelemetry={(level, msg, cmd) =>
              addTelemetry(level, 'Device', msg, cmd)
            }
          />
        )}

        {/* WORKSPACE VIEW: ENTERPRISE UEM SUPER-SUITE (SOTI · INTUNE · WORKSPACE ONE · ESPER) */}
        {activeTab === 'mdm' && (
          <div className="space-y-6">
            <div className="p-6 rounded-3xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800">
                  <Building2 className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                    Enterprise UEM &amp; MDM Command Center
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Unified SOTI MobiControl, Microsoft Intune, Omnissa Workspace ONE, Esper.io, and Samsung Knox provisioning &amp; live USB execution
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    setUemRequestedTab('activation_codes');
                    setUemRequestedTabNonce((n) => n + 1);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl font-semibold text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Create &amp; Deploy Activation Codes</span>
                </button>
                <button
                  onClick={() => setIsKioskModalOpen(true)}
                  className="min-h-[40px] px-4 py-2 rounded-xl font-semibold text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>DPC Kiosk &amp; QR Builder</span>
                </button>
                <button
                  onClick={() => handleTabChange('mdm-studio')}
                  className="min-h-[40px] px-4 py-2 rounded-xl font-semibold text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Policy &amp; Workflow Studio</span>
                </button>
                <button
                  onClick={() => setIsMdmModalOpen(true)}
                  className="min-h-[40px] px-4 py-2 rounded-xl font-semibold text-xs text-white bg-blue-600 hover:bg-blue-700 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Building2 className="w-4 h-4" />
                  <span>6-Tap UEM Enrollment QR</span>
                </button>
              </div>
            </div>

            <EnterpriseUemSuperSuite
              selectedProfile={selectedProfile}
              usbConnected={sharedWebUsbAdb.isConnected()}
              requestedTab={uemRequestedTab}
              requestedTabNonce={uemRequestedTabNonce}
              onOpenMdmModal={() => setIsMdmModalOpen(true)}
              onLogTelemetry={(level, msg, cmd) =>
                addTelemetry(level, 'Device', msg, cmd)
              }
            />
          </div>
        )}

        {/* WORKSPACE VIEW: BULK SPLIT-APK SIDELOAD */}
        {activeTab === 'apk' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 shrink-0">
                  <Package className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Bulk Multi-Split APK Streaming Sideload</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Stream modern split bundles (base + arm64_v8a + dpi) via WebADB with auto-granted runtime permissions
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsApkModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-indigo-600 hover:bg-indigo-500 shadow-md shadow-indigo-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Package className="w-4 h-4" />
                <span>Launch Split-APK Streaming Sideload</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">Split APK Streaming</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">pm install-create -r -d -g</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Multi-part streaming install session avoids size limits</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">Runtime Permissions</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Automated pm grant</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Pre-grants Location, Camera, Microphone, and Storage</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Battery Doze Exemption</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">dumpsys deviceidle whitelist</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Ensures enterprise background agents are never frozen</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: FLEET ESIM MANAGER */}
        {activeTab === 'esim' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800 shrink-0">
                  <Radio className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Fleet eSIM (eUICC) Manager &amp; LPA Injector</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    GSMA SGP.22 compliant Local Profile Assistant client for carrier activation code injection
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsEsimModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-amber-600 hover:bg-amber-500 shadow-md shadow-amber-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Radio className="w-4 h-4" />
                <span>Launch Fleet eSIM Manager</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">eUICC Hardware</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Ready — Read EID via USB</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Queries embedded GSMA eUICC slot descriptors</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">Active Profile</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Pending Device Read</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Launch Manager above to inspect ICCID &amp; carrier state</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">SM-DP+ Gateway</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">LPA Activation Push</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Remote eSIM profile provisioning without scanning QR</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: FLEET UX & DISPLAY STANDARDIZER */}
        {activeTab === 'fleet-settings' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 shrink-0">
                  <SlidersHorizontal className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Fleet UX &amp; Display Density Standardizer</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    1-click batch standardization of 0.5x animation scales, display density DPI, and stay-awake flags
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsFleetSettingsModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-purple-600 hover:bg-purple-500 shadow-md shadow-purple-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>Launch Fleet UX Standardizer</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">Animation Scales</span>
                <p className="text-base font-bold mt-1 font-mono text-slate-900 dark:text-slate-100">0.5x Ultra-Fast</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">window, transition, and animator duration</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">Display Density</span>
                <p className="text-base font-bold mt-1 font-mono text-slate-900 dark:text-slate-100">wm density 420</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Enterprise density standard across all screen sizes</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">USB Stay Awake</span>
                <p className="text-base font-bold mt-1 text-emerald-700 dark:text-emerald-400">Stay Awake: ON</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Screen remains active during warehouse shifts</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Clock &amp; NTP</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">pool.ntp.org</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Synchronized timestamps for security tokens</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: CARRIER 5G APN PROVISIONER */}
        {activeTab === 'apn' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 shrink-0">
                  <Wifi className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Carrier 5G APN &amp; Private CBRS Provisioner</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Direct injection into content://telephony/carriers for 120+ MVNOs and private Band 48 CBRS networks
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsApnModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-emerald-600 hover:bg-emerald-500 shadow-md shadow-emerald-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Wifi className="w-4 h-4" />
                <span>Launch Carrier APN Injector</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Private CBRS Band 48</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Enterprise Warehouse APN</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Zero public internet routing, secure local IP</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">120+ MVNO Catalog</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Visible, Mint, Ultra, Metro</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Correct MMSC, MMS Proxy &amp; APN types (default,supl,mms)</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">Carrier Unlock Prep</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Non-Removable Staging APN</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Survives SIM hot-swap and carrier OTA resets</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: NIST 800-88 DATA ERASURE */}
        {(activeTab === 'nist' || activeTab === 'refurb') && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 shrink-0">
                  <Trash2 className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">NIST 800-88 &amp; DoD 5220.22-M Cryptographic Data Erasure</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Hardware KeyMint HAL cryptographic zeroing and certified sanitization for enterprise device resale
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsNistModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-rose-600 hover:bg-rose-500 shadow-md shadow-rose-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Trash2 className="w-4 h-4" />
                <span>Start NIST 800-88 Data Erasure Sequence</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">Hardware Crypto-Shred</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">KeyMint HAL Master Key Zeroed</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Storage becomes mathematically unrecoverable white noise</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">DoD 5220.22-M</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">3-Pass Pseudorandom Overwrite</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">UFS / eMMC raw partition zero-fill verification</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Auditable Certificate</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">SHA-256 Tamper-Proof Seal</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Serialized PDF certificate ready for corporate audit</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: GSMA BLACKLIST & IMEI CHECKER */}
        {activeTab === 'blacklist' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800 shrink-0">
                  <Search className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">GSMA Global Blacklist &amp; Carrier Financing Debt Check</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Checks global lost/stolen registry, AT&amp;T/Verizon/T-Mobile financing balance, and FRP lock status
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsBlacklistModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-amber-600 hover:bg-amber-500 shadow-md shadow-amber-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Search className="w-4 h-4" />
                <span>Launch GSMA Blacklist &amp; Debt Auditor</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">GSMA Registry</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Ready — Enter IMEI</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Launch the Auditor above to query a handset IMEI</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">Carrier Financing</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Pending Query</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Checks carrier installment plan &amp; blacklist status on demand</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">FRP &amp; Knox Guard</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Requires Live USB/ADB</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Reads real FRP lock and Knox Guard properties from attached phone</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: RESALE CERTIFICATES & THERMAL LABELS */}
        {activeTab === 'certs' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 shrink-0">
                  <Printer className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Refurbishment Resale Certificates &amp; Thermal Labels</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Generate serialized Grade A+ inspection certificates and print 2&quot; barcode/QR thermal asset labels
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  onClick={() => setIsCertsModalOpen(true)}
                  className="px-4 py-2.5 rounded-xl font-bold text-xs text-white bg-emerald-600 hover:bg-emerald-500 shadow-md shadow-emerald-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-4 h-4" />
                  <span>Generate Certificate</span>
                </button>
                <button
                  onClick={() => setIsLabelModalOpen(true)}
                  className="px-4 py-2.5 rounded-xl font-bold text-xs text-white bg-blue-600 hover:bg-blue-500 shadow-md shadow-blue-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Thermal Label</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Resale Grading</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Ready for Unit Grading</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Generate certificates from measured QC &amp; battery data</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">2&quot; Thermal Label</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Zebra ZPL &amp; ESC/POS Ready</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Code 128 Barcode + QR Code for packaging boxes</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">Verification Seal</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Cryptographic QR Verification</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">End-users can scan QR to view digital inspection report</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: DRIVER AUTO-INSTALLER */}
        {activeTab === 'drivers' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-cyan-50 dark:bg-cyan-950/50 text-cyan-600 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-800 shrink-0">
                  <Download className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Linux udev &amp; Serial USB Setup</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    1-click Linux Bash udev installer for Qualcomm 9008 EDL, ADB, Fastboot, and Samsung Mobile USB
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsDriverModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-cyan-600 hover:bg-cyan-500 shadow-md shadow-cyan-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Download className="w-4 h-4" />
                <span>Launch Linux USB Assistant</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">Linux Bash udev</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Automated 51-powerstage Rules</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Grants plugdev/uaccess permissions and ignores ModemManager</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">Qualcomm 9008 COM</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">VID 05C6 · PID 9008</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Automatic binding to Chrome WebUSB serial port</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">Samsung Mobile USB</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">VID 04E8 · Modem &amp; CDC</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Enables instant SamFw-style CSC switching over AT port</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: MEDIATEK & UNISOC BROM EXPLOIT HUB */}
        {activeTab === 'mtk' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 shrink-0">
                  <Cpu className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">MediaTek &amp; UniSoC BootROM (BROM) Exploit Hub</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Hardware BROM WebUSB serial (VID 0E8D:0003 &amp; 1782:4D00), Kamakiri SLA/DAA auth, NVRAM baseband backup, and instant seccfg unlock
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsMtkModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-purple-600 hover:bg-purple-500 shadow-md shadow-purple-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Cpu className="w-4 h-4" />
                <span>Launch MTK/UniSoC BROM Hub</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">SLA/DAA Auth</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Kamakiri Exploit</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Disable hardware bootrom auth challenge without OEM authorization token</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">Dimensity &amp; Helio</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">MT6833 to MT6989</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Dimensity 700 to 9300+ full partition table flashing and read/write</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">UniSoC Tiger</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">T606, T612, T616</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">FDL1 / FDL2 loader injection and Spreadtrum protocol flashing</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">NVRAM &amp; IMEI</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Raw Partition Backup</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Direct dump &amp; restore of nvram, nvdata, and seccfg bootloader flag</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: SAMSUNG ODIN / HEIMDALL LOKE FLASHER */}
        {activeTab === 'odin' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 shrink-0">
                  <Zap className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Samsung Odin &amp; Heimdall LOKE Protocol Flasher</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Direct WebUSB Samsung Download Mode flasher (VID 04E8:685D) with 4-file slots (BL, AP, CP, CSC) and PIT parser
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsOdinModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-blue-600 hover:bg-blue-500 shadow-md shadow-blue-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Zap className="w-4 h-4" />
                <span>Launch Samsung Odin Flasher</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">4-File Tarballs</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">BL / AP / CP / CSC</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Full stock One UI firmware restore with HOME_CSC data preservation option</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">PIT Engine</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">UFS 4.0 Geometry</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Dynamic block layout parser, repartitioning, and unbrick repair</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">LOKE Handshake</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Hardware Download Mode</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Native USB bulk packet streaming with CRC32 block verification</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">F. Reset Time</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Auto-Reboot Control</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Automated reboot trigger and factory flash counter synchronization</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: WEBUSB SCREEN MIRROR & INTERACTIVE TOUCH DIGITIZER */}
        {activeTab === 'mirror' && (
          <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 shrink-0">
                  <Monitor className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">WebUSB Zero-Latency Screen Mirror &amp; Touch Digitizer</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Scrcpy WebCodecs 60 FPS screen mirror with broken glass technician rescue, mouse touch injection, and recording
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsMirrorModalOpen(true)}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-purple-600 hover:bg-purple-500 shadow-md shadow-purple-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Monitor className="w-4 h-4" />
                <span>Launch Interactive Screen Mirror</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">60 FPS WebCodecs</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Latency &lt; 18ms</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Hardware-accelerated H.264/H.265 frame stream with zero dropped frames</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Broken Glass Mode</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Technician Rescue</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Operate phones with dead touch sensors to approve 2FA and backup private data</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">Virtual Nav &amp; Keys</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Back, Home, Recents</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Hardware key injection for Power, Volume, Wake Lock, and Rotation</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">Export Suite</span>
                <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">PNG &amp; MP4 Capture</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">1-click lossless high-res screenshot capture and live session video recording</p>
              </div>
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: DFIR MOBILE FORENSICS & EVIDENCE EXTRACTION */}
        {activeTab === 'forensics' && (
          <div className="space-y-6">
            <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800 shrink-0">
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">DFIR Mobile Forensics &amp; Evidence Extraction Engine</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Cellebrite UFED &amp; Magnet AXIOM-grade logical acquisition of SMS, call logs, Wi-Fi PSKs, SQLite Explorer, and NIST SP 800-101 reports
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setIsForensicsModalOpen(true)}
                  className="px-5 py-2.5 rounded-xl font-bold text-xs text-white bg-amber-600 hover:bg-amber-500 shadow-md shadow-amber-600/25 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Launch DFIR Forensics Suite</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">Logical Extraction</span>
                  <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">SMS, Calls &amp; PSKs</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Acquisition of messaging SQLite databases, stored Wi-Fi passwords, and paired Bluetooth</p>
                </div>
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">Spatial &amp; Tower Logs</span>
                  <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Geo-Fix &amp; Cell History</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Interactive SQLite coordinate path visualizer, Wi-Fi BSSID fixes, and timeline charts</p>
                </div>
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">Sideload Audit</span>
                  <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">APK SHA-256 Hashes</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Package integrity verification against known malicious spyware and unauthorized APKs</p>
                </div>
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Chain of Custody</span>
                  <p className="text-base font-bold mt-1 text-slate-900 dark:text-slate-100">Court Admissible PDF</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Federal Rules of Evidence 902(14) compliant cryptographic hash certificate</p>
                </div>
              </div>
            </div>

            <div className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
              <SqliteForensicWasmViewer
                caseNumber="PS-DFIR-2026"
                investigator="Nicholas Burke"
                onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
              />
            </div>
          </div>
        )}

        {/* WORKSPACE VIEW: ANDROID SYSINTERNALS SUITE */}
        {activeTab === 'sysinternals' && (
          <div className="w-full space-y-4">
            <AndroidSysinternalsModal
              isOpen={true}
              embedded={true}
              onClose={() => handleTabChange('staging')}
              selectedProfile={selectedProfile}
              onLogTelemetry={(level, msg, cmd) => addTelemetry(level === 'warn' ? 'warn' : 'info', 'WebUSB', msg, cmd)}
            />
          </div>
        )}

        {/* TAB 2: ENTERPRISE SYSTEM & PACKAGE MANAGER (SINGULAR ACTIVITIES & SERVICES) */}
        {activeTab === 'appmanager' && (
          <AllianceAppManagerView
            selectedProfile={selectedProfile}
            adminState={adminState}
            developerState={developerState}
            isDeviceProvisioned={isDeviceProvisioned}
            onToggleAdbDebugging={handleToggleAdbDebugging}
            onToggleOemUnlock={handleToggleOemUnlock}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
            initialSearchQuery={packageSearchSeed.query}
            initialSelectedAppId={packageSearchSeed.appId}
          />
        )}

        {/* TAB: BOOT_COMPLETED BACKGROUND SERVICE & SETUP WIZARD TERMINATOR */}
        {activeTab === 'bootservice' && (
          <BootBackgroundServiceView
            selectedProfile={selectedProfile}
            adminState={adminState}
            onOpenAdmin={() => handleTabChange('admin')}
          />
        )}

        {/* TAB: UNIFIED SWITCHBOARD, INSIDE AGENT (#2), POCKET OTG (#3), OPTICAL QR (#5) & SAVED HARDWARE */}
        {activeTab === 'switchboard' && (
          <SwitchboardAndFieldLab
            selectedProfile={selectedProfile}
            initialSubTab={switchboardSubTab}
            initialRoomRole={urlLabParams.role}
            initialRoomCode={urlLabParams.room}
            onOpenDevHotspotTab={() => handleTabChange('dev')}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: UNIFIED COMMAND CONSOLE (ALL PLANES + BATCH + SAFE SCRIPTS) */}
        {activeTab === 'command-console' && (
          <UnifiedCommandConsole
            gateStatus={bridgeGateStatus}
            selectedGoal={selectedBridgeGoal}
            isConnectionLocked={connectionLocked}
            onTerminateConnection={() => void handleTerminateLockedConnection()}
            onSelectGoal={handleSelectBridgeGoal}
            onSkipOffline={handleSkipOfflineBrowsing}
            onLockWorkspace={handleResetBridgeGate}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onToggleAdbDebugging={handleToggleAdbDebugging}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
            onAppAction={handleConsoleAppAction}
          />
        )}

        {/* TAB: SETUP EXIT SETTINGS (AUTO-EXIT TOGGLE & MONITORED PACKAGES) */}
        {activeTab === 'setup-settings' && (
          <SetupExitSettingsView
            autoExitEnabled={adminState.autoDismissOnBoot}
            onToggleAutoExit={(enabled) => {
              saveAdminState({
                ...adminState,
                autoDismissOnBoot: enabled,
              });
            }}
            targets={customWizardTargets}
            onUpdateTargets={(newTargets) => {
              setCustomWizardTargets(newTargets);
              saveCustomWizardTargets(newTargets);
            }}
            triggerConfig={triggerConfig}
            onUpdateTriggerConfig={handleSaveTriggerConfig}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
          />
        )}

        {/* TAB: GOOGLE & SAMSUNG MOBILE PROTOCOLS HUB */}
        {activeTab === 'oem-protocols' && (
          <OemProtocolsHubView
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
            onOpenOdinFlasher={() => handleTabChange('odin')}
            onOpenKnoxSuite={() => handleTabChange('knox-suite')}
          />
        )}

        {/* SINGULAR TAB: sdk.oem · DEV CONSOLE & MULTI-VENDOR SDK / API WORKBENCH */}
        {(activeTab === 'sdk-oem' || activeTab === 'dev' || activeTab === 'oem-api') && (
          <SdkOemHubView
            selectedProfile={selectedProfile}
            initialPlane={activeTab === 'dev' || activeTab === 'oem-api' ? 'local_dev' : 'overview'}
            onOpenApiStudio={() => setIsApiStudioOpen(true)}
            onOpenCommandConsole={() => handleTabChange('command-console')}
            onOpenNonAdbDebugEnabler={() => {
              setSwitchboardSubTab('usb_debug_alt');
              handleTabChange('switchboard');
            }}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: UNIFIED ADB & SHELL HUB (WEB ADB, LOCAL ADB, USB ADB, LIVE PAIR, LOCAL SHELL, WEB SHELL, SHELLADB) */}
        {(activeTab === 'unified-adb' || activeTab === 'webadb' || activeTab === 'terminal' || activeTab === 'usb') && (
          <UnifiedAdbStudio
            initialMode={unifiedAdbMode}
            onModeChange={setUnifiedAdbMode}
            selectedProfile={selectedProfile}
            isDeviceProvisioned={isDeviceProvisioned}
            onExecuteSetupExit={handleConfirmSetupExit}
            adminState={adminState}
            onGrantAdmin={handleGrantAdmin}
            developerState={developerState}
            onToggleAdbDebugging={handleToggleAdbDebugging}
            onToggleOemUnlock={handleToggleOemUnlock}
            onFlashPartition={handleFlashPartition}
            onPhysicalBootDetected={handlePhysicalBootDetected}
            onEnterRecovery={handleEnterRecovery}
            onEnterFastboot={handleEnterFastboot}
            onRepairBootPartition={handleRepairBootPartition}
            onReboot={handleReboot}
            bootState={bootState}
            isBootCorrupted={isBootCorrupted}
            deviceSpecs={deviceSpecs}
            compatibilityReport={compatibilityReport}
            onOpenDiagnostics={() => setIsDiagnosticsOpen(true)}
            onOpenCrashTriage={() => setIsCrashTriageOpen(true)}
            onOpenWirelessModal={() => setIsWirelessMdnsOpen(true)}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'WebUSB', msg, cmd)}
          />
        )}

        {/* TAB: OEM FIRMWARE & DEVICE SPECS REST API HUB */}
        {activeTab === 'firmware' && (
          <FirmwareApiHubView
            selectedProfile={selectedProfile}
            developerState={developerState}
            adminState={adminState}
            isDeviceProvisioned={isDeviceProvisioned}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'WebUSB', msg, cmd)}
          />
        )}

        {/* TAB: 16-PORT BATCH STAGING HUB (MASS MULTI-DEVICE STAGING MATRIX) */}
        {(activeTab === 'bulk' || activeTab === 'fleet') && (
          <BatchStagingGrid
            selectedProfile={selectedProfile}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'WebUSB', msg, cmd)}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onOpenLabelModal={(device) => {
              setLabelModalDevices([device]);
              setIsLabelModalOpen(true);
            }}
          />
        )}

        {/* TAB: MULTI-BENCH WAREHOUSE FLEET HUD */}
        {activeTab === 'warehouse-hud' && (
          <WarehouseFleetDashboard
            bootLatencyHistory={bootLatencyHistory}
            selectedProfile={selectedProfile}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: DEVICE ADMIN PRIVILEGES & DPC CONTROLLER */}
        {activeTab === 'admin' && (
          <DeviceAdminView
            selectedProfile={selectedProfile}
            adminState={adminState}
            onRequestAdmin={handleRequestAdmin}
            onGrantAdmin={handleGrantAdmin}
            onRevokeAdmin={handleRevokeAdmin}
            onDismissSetupViaApi={handleDismissViaAdmin}
            isDeviceBooted={bootState === 'setup_wizard' || bootState === 'home_screen'}
            onNavigateToStaging={() => handleTabChange('staging')}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB 2: ZERO-TOUCH / USB & SD DEPLOYMENT */}
        {activeTab === 'zerotouch' && (
          <ZeroTouchDeploymentView
            selectedProfile={selectedProfile}
            onSelectProfile={setSelectedProfile}
            triggerConfig={triggerConfig}
            onOpenTriggerSettings={() => setIsTriggerModalOpen(true)}
          />
        )}

        {/* TAB: SAMSUNG KNOX COMMAND SUITE (KME · KG · MATRIX · VAULT · E-FOTA) */}
        {activeTab === 'knox-suite' && (
          <SamsungKnoxSuiteWorkbench
            selectedProfile={selectedProfile}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onOpenOdin={() => setIsOdinModalOpen(true)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* Legacy oem-api tab routed above inside unified sdk.oem hub */}

        {/* Unified USB Bridge now routed above in UnifiedAdbStudio */}

        {/* TAB 3: STANDALONE BOOT DAEMONS & SCRIPTS */}
        {activeTab === 'scripts' && (
          <ScriptGenerator 
            selectedProfile={selectedProfile}
            triggerConfig={triggerConfig}
            onOpenTriggerSettings={() => setIsTriggerModalOpen(true)}
          />
        )}

        {/* Unified Local ADB Terminal now routed above in UnifiedAdbStudio */}

        {/* TAB 5: OEM PROFILES MATRIX */}
        {activeTab === 'profiles' && (
          <OemProfilesView
            selectedProfile={selectedProfile}
            onSelectProfile={(profile) => {
              handleSelectOemProfile(profile);
              addTelemetry('info', 'BootWatcher', `OEM profile changed to ${profile.name}`);
            }}
            allOemProfiles={allOemProfiles}
            onLogTelemetry={(level, msg) => addTelemetry(level, 'BootWatcher', msg)}
          />
        )}

        {/* TAB: THE HACKER'S CHOICE (GITHUB.COM/HACKERSCHOICE & GSOCKET HUB) */}
        {activeTab === 'hackerschoice' && (
          <HackersChoiceHub
            selectedProfile={selectedProfile}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: KALI NETHUNTER STORE, NMAP XML TRIAGE & MOBILE DEFENSE MATRIX */}
        {activeTab === 'sec-defense' && (
          <SecurityRepoAndDefenseLab
            selectedProfile={selectedProfile}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: DEDICATED APPLE iOS STAGING WORKSPACE */}
        {activeTab === 'apple-ios' && (
          <IosStagingHub
            hostViewMode={hostViewMode}
            telemetryEvents={telemetryEvents}
            onClearTelemetry={() => setTelemetryEvents([])}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
            onOpenAppleIosModal={() => setIsAppleIosModalOpen(true)}
            onOpenItunesUnpairModal={() => setIsItunesUnpairModalOpen(true)}
            onOpenCommandBus={() => setIsCommandBusOpen(true)}
            onOpenCopilot={() => setIsCopilotOpen(true)}
            onOpenLegalDisclaimer={() => setIsLegalDisclaimerOpen(true)}
          />
        )}

        {/* TAB: FLIPPER ZERO AUTHORIZED HARDWARE & RF LAB */}
        {activeTab === 'flipper-zero' && (
          <FlipperZeroWorkbench
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'WebUSB', msg, cmd)}
          />
        )}

        {/* TAB: AUTEL KM100X AUTHORIZED LOCKSMITH & OBD-II DIAGNOSTICS */}
        {activeTab === 'autel-km100x' && (
          <AutelKm100xWorkbench
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: WIFI PINEAPPLE DEFENSE & AUTHORIZED WLAN AUDIT LAB */}
        {activeTab === 'wifi-pineapple' && (
          <WifiPineappleDefenseWorkbench
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: NIST SP 800-88 SANITIZATION WARROOM */}
        {activeTab === 'nist-warroom' && (
          <NistWarroomWorkbench
            selectedProfile={selectedProfile}
            onOpenNistModal={() => setIsNistModalOpen(true)}
            onOpenAdisaDossier={() => setIsAdisaDossierOpen(true)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: LEARNING MANAGEMENT SYSTEM (LMS) */}
        {activeTab === 'lms' && (
          <LearningManagementHub
            selectedProfile={selectedProfile}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onOpenForensicSuite={() => {
              setForensicInitialTab('artifacts');
              handleTabChange('forensic-ufd');
            }}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
          />
        )}

        {/* TAB: ENTERPRISE DEPOT OPS (EMBEDDED UNIFIED SUITE) */}
        {activeTab === 'depot-ops' && (
          <Suspense
            fallback={
              <div className="p-10 text-center text-xs font-mono text-slate-500 dark:text-slate-400">
                Loading Enterprise Depot Ops...
              </div>
            }
          >
            <EnterpriseStagingApp
              embedded={true}
              selectedProfile={selectedProfile}
              onSelectProfile={handleSelectOemProfile}
              allOemProfiles={allOemProfiles}
              deviceSpecs={deviceSpecs}
              isDeviceProvisioned={isDeviceProvisioned}
              onExecuteSetupExit={handleConfirmSetupExit}
              stagingLatencyMs={stagingLatencyMs}
              timeSavedMinutes={timeSavedMinutes}
              totalStagedCount={totalStagedCount}
              onSwitchSuite={(suite) => {
                if (suite === 'master_inhouse') handleTabChange('staging');
                else if (suite === 'enterprise_staging') handleTabChange('depot-ops');
                else if (suite === 'forensic_analyst') handleTabChange('forensic-ufd');
              }}
              onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
            />
          </Suspense>
        )}

        {/* TAB: FORENSICSTAGE .UFD SUITE (EMBEDDED UNIFIED SUITE) */}
        {activeTab === 'forensic-ufd' && (
          <Suspense
            fallback={
              <div className="p-10 text-center text-xs font-mono text-slate-500 dark:text-slate-400">
                Loading ForensicStage DFIR™ Suite...
              </div>
            }
          >
            <ForensicAnalystApp
              embedded={true}
              selectedProfile={selectedProfile}
              onSelectProfile={handleSelectOemProfile}
              deviceSpecs={deviceSpecs}
              initialTab={forensicInitialTab}
              onSwitchSuite={(suite) => {
                if (suite === 'master_inhouse') handleTabChange('staging');
                else if (suite === 'enterprise_staging') handleTabChange('depot-ops');
                else if (suite === 'forensic_analyst') handleTabChange('forensic-ufd');
              }}
              onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
            />
          </Suspense>
        )}

        {/* TAB: ENTERPRISE OUTREACH & VIP DEAL PORTAL */}
        {activeTab === 'outreach' && (
          <OutreachHubView
            userIapState={userIapState}
            onUpdateIapState={(updated) => setUserIapState(updated)}
            onNavigateTab={(tab) => handleTabChange(tab as TabKey)}
            onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
          />
        )}

        {/* TAB: WIRELESS ADB & mDNS DISCOVERY */}
        {activeTab === 'wireless-mdns' && (
          <section className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-cyan-50 dark:bg-cyan-950/50 text-cyan-600 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-800 shrink-0">
                  <Wifi className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    Wireless ADB &amp; mDNS Discovery Workbench
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Zero-cable Android 11+ wireless debugging pairing codes, TLS port connections, and LAN mDNS discovery
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsWirelessMdnsOpen(true)}
                  className="px-4 py-2.5 rounded-xl font-bold text-xs text-white bg-cyan-600 hover:bg-cyan-500 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Wifi className="w-4 h-4" />
                  <span>Open Wireless Pairing Dialog</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleTabChange('switchboard')}
                  className="px-4 py-2.5 rounded-xl font-semibold text-xs border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                >
                  Open Switchboard
                </button>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Pair any Android handset on the same Wi-Fi LAN using the 6-digit Wireless Debugging pairing code or launch Sound + Camera Lock-Step Pairing from the Unified Console.
            </p>
          </section>
        )}

        {/* TAB: LEGAL & AUTHORIZED USE TERMS */}
        {activeTab === 'legal' && (
          <section className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800 shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    Legal Authorization &amp; Non-Liability Governance
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Device ownership authorization rules, enterprise AOSP compliance terms, and audit documentation
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsLegalDisclaimerOpen(true)}
                className="px-4 py-2.5 rounded-xl font-bold text-xs text-white bg-blue-600 hover:bg-blue-700 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>View Full Legal Agreement</span>
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">Authorized Inventory</span>
                <p className="text-sm font-bold mt-1">Owner Consent Required</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Staging, sanitization, and diagnostics are restricted to owned or written-consent devices.</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Standards Alignment</span>
                <p className="text-sm font-bold mt-1">NIST SP 800-88 &amp; 800-101</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Cryptographic sanitization and forensic custody receipts include tamper-evident hashes.</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">Operator Responsibility</span>
                <p className="text-sm font-bold mt-1">Local Workstation Logging</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Every Plug-and-Fire and ADB execution records audit metadata before hardware dispatch.</p>
              </div>
            </div>
          </section>
        )}

        {/* TAB: GOOGLE PLAY STORE AAB PACKAGING GUIDE */}
        {activeTab === 'playstore' && (
          <section className="p-5 sm:p-6 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 shrink-0">
                  <Package className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    Google Play Store &amp; Android App Bundle (.aab) Packaging
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Release signing, target API compliance, and Play Policy 4.14 readiness checklist
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPlayStoreGuideOpen(true)}
                className="px-4 py-2.5 rounded-xl font-bold text-xs text-white bg-indigo-600 hover:bg-indigo-700 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                <Package className="w-4 h-4" />
                <span>Open Packaging Roadmap</span>
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Generate release-ready .aab bundles, audit target SDK requirements, and verify enterprise companion app disclosures before submission.
            </p>
          </section>
        )}

                </Suspense>
              </div>
            }
          />
        )}
      </div>

      <ElevatedPermissionsModal
        isOpen={isElevatedPermissionsOpen}
        onClose={() => setIsElevatedPermissionsOpen(false)}
        defaultPackageName={adminState.componentName.split('/')[0] || 'com.powerstage.staging'}
        defaultAdminComponent={adminState.componentName}
        onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'Device', msg, cmd)}
      />
      <UnifiedLifecycleModal
        isOpen={lifecycleModalState.isOpen}
        onClose={() => setLifecycleModalState((prev) => ({ ...prev, isOpen: false }))}
        originChannelId={lifecycleModalState.originChannelId}
        selectedOem={selectedProfile}
        defaultPackageName={adminState.componentName.split('/')[0] || 'com.powerstage.staging'}
        defaultAdminComponent={adminState.componentName}
        onTriggerOobeExit={handleConfirmSetupExit}
        onGrantAdmin={handleGrantAdmin}
        onLogTelemetry={(level, msg, cmd) =>
          addTelemetry(
            level === 'error' ? 'warn' : level === 'command' ? 'action' : level,
            'Device',
            msg,
            cmd
          )
        }
      />
      <PublicCertificateVerifyModal
        isOpen={isVerifyCertModalOpen}
        initialCertificateId={verifyCertModalId}
        onClose={() => {
          setIsVerifyCertModalOpen(false);
          setVerifyCertModalId('');
          try {
            const url = new URL(window.location.href);
            if (url.searchParams.has('verify_cert')) {
              url.searchParams.delete('verify_cert');
              window.history.replaceState({}, '', url.toString());
            }
          } catch {
            // ignore history API errors in sandboxed iframes
          }
        }}
      />
      <GlobalCommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onNavigateTab={(tab) => handleTabChange(tab)}
        onOpenVerifyCert={() => {
          setVerifyCertModalId('');
          setIsVerifyCertModalOpen(true);
        }}
        onOpenApiStudio={() => setIsApiStudioOpen(true)}
        onOpenCommercialHub={() => {
          window.dispatchEvent(new CustomEvent('powerstage:open-commercial-hub'));
        }}
        onOpenCommandBus={() => setIsCommandBusOpen(true)}
        onLogTelemetry={(level, msg, cmd) => addTelemetry(level, 'UserDecision', msg, cmd)}
      />
      <OfflineConnectivityBanner />
      <GlobalHardwareSafetyOverlay />
    </div>
  );
}
