/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Layers,
  Terminal,
  ShieldCheck,
  GitBranch,
  Rocket,
  Table2,
  Copy,
  Check,
  Download,
  Play,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Usb,
  CloudUpload,
  Wrench,
  QrCode,
  AlertTriangle,
  Globe,
  Cpu,
  Save,
  Archive,
  CheckCircle2,
  RefreshCw,
  Upload,
  ArrowLeftRight,
  KeyRound,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { MdmActivationCodesPanel } from './sdk/MdmActivationCodesPanel';
import {
  UemBlueprintCloudRecord,
  createUemBlueprint,
  deleteUemBlueprint,
  saveWorkspaceRecord,
  subscribeUemBlueprints,
  updateUemBlueprint,
  updateUemBlueprintStatus,
} from '../services/firestoreSyncService';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import {
  CanaryRolloutStage,
  DEFAULT_CANARY_PIPELINE,
  DEFAULT_FREESTYLE_WORKFLOW,
  DEFAULT_SOTI_FILE_SYNC_ITEMS,
  DEFAULT_UNIFIED_UEM_BLUEPRINT,
  DriftFinding,
  FreestyleStepKind,
  FreestyleWorkflowStep,
  GeofenceBreachAction,
  LiveHardwareProbeSnapshot,
  OemConfigVendor,
  SotiFileSyncItem,
  UEM_PARITY_MATRIX,
  UnifiedUemBlueprint,
  buildEsperBlueprintJson,
  buildEsperPipelineJsonAndCli,
  buildIntuneCompliancePolicyJson,
  buildIntuneDeviceConfigJson,
  buildIntuneGraphPowerShellAndCurl,
  buildIntuneOemConfigJson,
  buildSotiApiV2Scripts,
  buildSotiFileSyncManifest,
  buildSotiXsightAlertRules,
  buildWorkspaceOneFreestyleJson,
  buildWorkspaceOneTunnelAndSensorBundle,
  compileFreestyleStepToAdbCheck,
  compileSotiJsScript,
  compileSotiLegacyScript,
  evaluateBlueprintDrift,
  parseHardwareProbeOutput,
  translateSotiScriptToAdbCommands,
  loadActiveUemBlueprint,
  saveActiveUemBlueprint,
  importVendorPolicyToUnifiedBlueprint,
  SAMPLE_VENDOR_POLICIES,
  type UemImportSourceVendor,
  type UemPolicyImportResult,
} from '../utils/uemSuperSuiteEngine';

type SuperSuiteTab = 'unified' | 'activation_codes' | 'import' | 'soti' | 'intune' | 'ws1' | 'esper' | 'live_api' | 'matrix';
type LiveUemVendor = 'intune' | 'soti' | 'workspace_one' | 'esper';

interface BatchHubDeviceResult {
  serial: string;
  model: string | null;
  agentId: string;
  hostname: string;
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

interface BatchHubExecutionReport {
  label: string;
  command: string;
  totalDevices: number;
  succeeded: number;
  failed: number;
  results: BatchHubDeviceResult[];
}

interface LiveUemApiResponse {
  ok: boolean;
  vendor: LiveUemVendor;
  action: string;
  status?: number;
  durationMs?: number;
  endpoint?: string;
  error?: string;
  code?: string;
  data?: unknown;
}

const DEFAULT_VENDOR_TENANT_URLS: Record<LiveUemVendor, string> = {
  intune: 'https://graph.microsoft.com',
  soti: 'https://s01.mobicontrolcloud.com',
  workspace_one: 'https://as123.awmdm.com',
  esper: 'https://yourtenant-api.esper.cloud',
};

const HARDWARE_PROBE_SHELL_CMD =
  'echo "SER=$(getprop ro.serialno)|MOD=$(getprop ro.product.model)|OSVER=$(getprop ro.build.version.release)|VB=$(getprop ro.boot.verifiedbootstate)|BLEVEL=$(dumpsys battery | awk \'/level:/ {print $2; exit}\')|BTEMP=$(dumpsys battery | awk \'/temperature:/ {print $2; exit}\')|BHEALTH=$(dumpsys battery | awk \'/health:/ {print $2; exit}\')|DFUSED=$(df /data | awk \'NR==2 {print $5}\')|BRIGHT=$(settings get system screen_brightness)|TIMEOUT=$(settings get system screen_off_timeout)|ADB=$(settings get global adb_enabled)"';

function extractNormalizedUemDevices(
  vendor: LiveUemVendor,
  data: unknown
): Array<{ id: string; name: string; serial: string; os: string; state: string }> {
  if (!data || typeof data !== 'object') return [];
  const obj = data as Record<string, unknown>;
  let rows: unknown[] = [];
  if (vendor === 'intune' && Array.isArray(obj.value)) rows = obj.value;
  else if (vendor === 'workspace_one' && Array.isArray(obj.Devices)) rows = obj.Devices;
  else if (vendor === 'esper' && Array.isArray(obj.results)) rows = obj.results;
  else if (Array.isArray(data)) rows = data;
  else if (Array.isArray(obj.devices)) rows = obj.devices;

  return rows.slice(0, 20).map((item, idx) => {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const id = String(r.id ?? r.DeviceId ?? r.device_name ?? r.Id ?? `dev-${idx + 1}`);
    const name = String(r.deviceName ?? r.DeviceName ?? r.DeviceFriendlyName ?? r.alias_name ?? r.device_name ?? id);
    const serial = String(r.serialNumber ?? r.SerialNumber ?? r.hardwareInfo ?? r.serial_number ?? '--');
    const os = String(r.osVersion ?? r.OperatingSystem ?? r.OSVersion ?? r.softwareInfo ?? '--');
    const state = String(r.complianceState ?? r.ComplianceStatus ?? r.EnrollmentStatus ?? r.state ?? 'enrolled');
    return { id, name, serial, os, state };
  });
}

interface EnterpriseUemSuperSuiteProps {
  selectedProfile: OEMProfile;
  usbConnected: boolean;
  requestedTab?: SuperSuiteTab | null;
  requestedTabNonce?: number;
  onOpenSixTapQr?: () => void;
  onOpenMdmModal?: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

const FREESTYLE_KIND_OPTIONS: Array<{ kind: FreestyleStepKind; label: string; defaultParam: string }> = [
  { kind: 'condition_battery', label: 'IF Battery >= %', defaultParam: '35' },
  { kind: 'condition_wifi', label: 'IF Wi-Fi SSID Matches', defaultParam: 'CORP-WAREHOUSE-5G' },
  { kind: 'condition_os', label: 'IF Android OS >=', defaultParam: '13' },
  { kind: 'action_push_cert', label: 'THEN Push Corporate CA / SCEP', defaultParam: 'corp-root-ca-2026' },
  { kind: 'action_install_app', label: 'THEN Install Managed App', defaultParam: 'com.powerstage.staging' },
  { kind: 'action_apply_oemconfig', label: 'THEN Apply OEMConfig', defaultParam: 'zebra-warehouse-mx' },
  { kind: 'action_enable_kiosk', label: 'THEN Lock Kiosk Mode', defaultParam: 'com.powerstage.staging' },
  { kind: 'action_run_sensor', label: 'THEN Run Intelligence Sensor', defaultParam: 'hw-attestation-v1' },
  { kind: 'action_quarantine', label: 'ELSE Quarantine & Lock', defaultParam: 'bench-quarantine' },
];

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const EnterpriseUemSuperSuite: React.FC<EnterpriseUemSuperSuiteProps> = ({
  selectedProfile,
  usbConnected,
  requestedTab,
  requestedTabNonce,
  onOpenSixTapQr,
  onOpenMdmModal,
  onLogTelemetry,
}) => {
  const {
    user,
    effectiveRole,
    isAdmin,
    canWriteFleet,
    canAuthorBlueprints,
    orgGovernance,
    activeTeamEmails,
    googleSdkAccessToken,
    zteAccessToken,
    connectGoogleSdkScopes,
  } = useFirebaseAuth();

  const [activeTab, setActiveTab] = useState<SuperSuiteTab>('unified');

  useEffect(() => {
    if (requestedTab) {
      setActiveTab(requestedTab);
    }
  }, [requestedTab, requestedTabNonce]);
  const [bp, setBp] = useState<UnifiedUemBlueprint>(() => {
    const saved = loadActiveUemBlueprint();
    return {
      ...saved,
      fleetGroup: saved.fleetGroup || `${selectedProfile.manufacturer.replace(/\s+/g, '-')}-Enterprise-Fleet`,
    };
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isSealingCloud, setIsSealingCloud] = useState<boolean>(false);

  // Reverse Cross-UEM Policy Importer state
  const [importSourceVendor, setImportSourceVendor] = useState<UemImportSourceVendor>('auto');
  const [importRawText, setImportRawText] = useState<string>('');
  const [importPreview, setImportPreview] = useState<UemPolicyImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    saveActiveUemBlueprint(bp);
  }, [bp]);

  // SOTI state
  const [sotiScriptMode, setSotiScriptMode] = useState<'js' | 'legacy'>('js');
  const [customSotiScript, setCustomSotiScript] = useState<string>('');
  const [sotiFileSyncItems, setSotiFileSyncItems] = useState<SotiFileSyncItem[]>(
    DEFAULT_SOTI_FILE_SYNC_ITEMS
  );
  const [newSyncFile, setNewSyncFile] = useState<string>('');
  const [newSyncTarget, setNewSyncTarget] = useState<string>('/sdcard/Download/');
  const [sotiRunOutput, setSotiRunOutput] = useState<string | null>(null);
  const [isRunningSoti, setIsRunningSoti] = useState<boolean>(false);

  // Workspace ONE Freestyle state
  const [freestyleSteps, setFreestyleSteps] = useState<FreestyleWorkflowStep[]>(
    DEFAULT_FREESTYLE_WORKFLOW
  );
  const [newStepKind, setNewStepKind] = useState<FreestyleStepKind>('action_run_sensor');
  const [newStepParam, setNewStepParam] = useState<string>('hw-attestation-v1');
  const [freestyleRunLog, setFreestyleRunLog] = useState<
    Array<{ stepId: string; label: string; ok: boolean; output: string }>
  >([]);
  const [isRunningFreestyle, setIsRunningFreestyle] = useState<boolean>(false);

  // Esper Canary Pipeline state
  const [canaryStages, setCanaryStages] = useState<CanaryRolloutStage[]>(DEFAULT_CANARY_PIPELINE);

  // Live Hardware Probe & Drift Audit (SOTI XSight + Esper Drift)
  const [probeSnapshot, setProbeSnapshot] = useState<LiveHardwareProbeSnapshot | null>(null);
  const [driftFindings, setDriftFindings] = useState<DriftFinding[]>([]);
  const [isProbingUsb, setIsProbingUsb] = useState<boolean>(false);
  const [isRemediatingDrift, setIsRemediatingDrift] = useState<boolean>(false);

  // Cloud Firestore Versioned UEM Blueprint Library
  const [cloudBlueprints, setCloudBlueprints] = useState<UemBlueprintCloudRecord[]>([]);
  const [activeCloudBpId, setActiveCloudBpId] = useState<string | null>(null);
  const [isSavingCloudBp, setIsSavingCloudBp] = useState<boolean>(false);

  // Parallel Multi-Device Bench Hub Batch Execution
  const [isRunningBatchHub, setIsRunningBatchHub] = useState<boolean>(false);
  const [batchReport, setBatchReport] = useState<BatchHubExecutionReport | null>(null);

  // Live Cloud UEM API Proxy Connector (credentials held strictly in React state)
  const [liveVendor, setLiveVendor] = useState<LiveUemVendor>('intune');
  const [liveTenantUrl, setLiveTenantUrl] = useState<string>(DEFAULT_VENDOR_TENANT_URLS.intune);
  const [liveAccessToken, setLiveAccessToken] = useState<string>('');
  const [liveTenantApiKey, setLiveTenantApiKey] = useState<string>('');
  const [liveEnterpriseId, setLiveEnterpriseId] = useState<string>('');
  const [liveDeviceId, setLiveDeviceId] = useState<string>('');
  const [isDispatchingUem, setIsDispatchingUem] = useState<boolean>(false);
  const [liveApiResponse, setLiveApiResponse] = useState<LiveUemApiResponse | null>(null);

  useEffect(() => {
    if (!user?.uid || !user.emailVerified) {
      setCloudBlueprints([]);
      setActiveCloudBpId(null);
      return;
    }
    const unsub = subscribeUemBlueprints(
      user.uid,
      (records) => {
        setCloudBlueprints(records);
      },
      user.email
    );
    return () => unsub();
  }, [user?.uid, user?.email, user?.emailVerified]);

  const activeCloudBlueprint = useMemo(
    () => cloudBlueprints.find((rec) => rec.id === activeCloudBpId) || null,
    [cloudBlueprints, activeCloudBpId]
  );

  const liveNormalizedDevices = useMemo(
    () => (liveApiResponse?.ok ? extractNormalizedUemDevices(liveApiResponse.vendor, liveApiResponse.data) : []),
    [liveApiResponse]
  );

  // Compiled outputs
  const compiledSotiScript = useMemo(
    () => (sotiScriptMode === 'js' ? compileSotiJsScript(bp) : compileSotiLegacyScript(bp)),
    [bp, sotiScriptMode]
  );
  const activeSotiScript = customSotiScript.trim() ? customSotiScript : compiledSotiScript;
  const sotiTranslatedAdb = useMemo(
    () => translateSotiScriptToAdbCommands(activeSotiScript),
    [activeSotiScript]
  );
  const sotiFileSync = useMemo(
    () => buildSotiFileSyncManifest(bp, sotiFileSyncItems),
    [bp, sotiFileSyncItems]
  );
  const sotiApiV2 = useMemo(() => buildSotiApiV2Scripts(bp), [bp]);
  const sotiXsightRules = useMemo(() => buildSotiXsightAlertRules(bp), [bp]);

  const intuneComplianceJson = useMemo(() => buildIntuneCompliancePolicyJson(bp), [bp]);
  const intuneConfigJson = useMemo(() => buildIntuneDeviceConfigJson(bp), [bp]);
  const intuneOemConfigJson = useMemo(() => buildIntuneOemConfigJson(bp), [bp]);
  const intuneGraphScripts = useMemo(() => buildIntuneGraphPowerShellAndCurl(bp), [bp]);

  const ws1FreestyleJson = useMemo(
    () => buildWorkspaceOneFreestyleJson(bp, freestyleSteps),
    [bp, freestyleSteps]
  );
  const ws1Bundle = useMemo(() => buildWorkspaceOneTunnelAndSensorBundle(bp), [bp]);

  const esperBlueprintJson = useMemo(() => buildEsperBlueprintJson(bp), [bp]);
  const esperPipelineBundle = useMemo(
    () => buildEsperPipelineJsonAndCli(bp, canaryStages),
    [bp, canaryStages]
  );

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleExportUnifiedBundle = () => {
    const bundle = {
      exportedAtIso: new Date().toISOString(),
      generator: 'PowerStage Pro Enterprise UEM Super-Suite',
      targetProfile: selectedProfile.name,
      unifiedBlueprint: bp,
      sotiMobiControl: {
        legacyScript: compileSotiLegacyScript(bp),
        modernJsScript: compileSotiJsScript(bp),
        fileSyncManifest: JSON.parse(sotiFileSync.manifestJson),
        xsightAlertRules: JSON.parse(sotiXsightRules),
      },
      microsoftIntune: {
        compliancePolicy: JSON.parse(intuneComplianceJson),
        deviceConfiguration: JSON.parse(intuneConfigJson),
        oemConfig: JSON.parse(intuneOemConfigJson),
      },
      workspaceOneUem: {
        freestyleOrchestrator: JSON.parse(ws1FreestyleJson),
        perAppTunnel: JSON.parse(ws1Bundle.tunnelJson),
        intelligenceSensor: ws1Bundle.sensorScript,
      },
      esperIo: {
        declarativeBlueprint: JSON.parse(esperBlueprintJson),
        canaryPipeline: JSON.parse(esperPipelineBundle.pipelineJson),
      },
    };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(
      JSON.stringify(bundle, null, 2),
      `powerstage-all-uem-bundle-${stamp}.json`,
      'application/json;charset=utf-8'
    );
    setStatusNotice(
      'Exported unified multi-UEM bundle covering SOTI MobiControl, Microsoft Intune, Workspace ONE, and Esper.io.'
    );
    onLogTelemetry?.('success', 'Exported compiled multi-UEM bundle (SOTI + Intune + WS1 + Esper)');
  };

  const handleSealBlueprintToFirestore = async () => {
    if (!user) {
      setStatusNotice('Sign in with Google in Cloud Fleet Inventory above to seal UEM blueprint receipts to Firestore.');
      return;
    }
    setIsSealingCloud(true);
    try {
      const canonical = JSON.stringify({
        blueprint: bp,
        freestyleSteps,
        canaryStages,
      });
      const digest = await sha256Hex(canonical);
      const recId = `uem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await saveWorkspaceRecord(user.uid, {
        id: recId,
        recordType: 'qc_audit',
        title: `UEM Blueprint: ${bp.blueprintName}`,
        referenceId: bp.fleetGroup,
        digestSha256: digest,
        summary: `Compiled SOTI + Intune + WS1 (${freestyleSteps.length} steps) + Esper (${canaryStages.length} rings) for ${selectedProfile.name}`,
        recordedAtIso: new Date().toISOString(),
        sharedWithEmails: orgGovernance.sharedWorkspaceEnabled ? activeTeamEmails : [],
      });
      setStatusNotice(`Sealed UEM Blueprint receipt (${digest.slice(0, 12)}...) to Cloud Firestore.`);
      onLogTelemetry?.('success', `Sealed UEM Blueprint ${bp.blueprintName} SHA-256 to Firestore`);
    } catch (err: any) {
      setStatusNotice(err?.message || 'Unable to seal blueprint receipt to Firestore.');
    } finally {
      setIsSealingCloud(false);
    }
  };

  // Cloud Firestore Versioned Blueprint Handlers
  const handleLoadCloudBlueprint = (rec: UemBlueprintCloudRecord) => {
    setActiveCloudBpId(rec.id);
    if (rec.blueprint && typeof rec.blueprint === 'object') {
      setBp((prev) => ({
        ...prev,
        ...(rec.blueprint as Partial<UnifiedUemBlueprint>),
        blueprintName: rec.name || prev.blueprintName,
        fleetGroup: rec.fleetGroup || prev.fleetGroup,
        oemConfigVendor: rec.oemConfigVendor || prev.oemConfigVendor,
      }));
    }
    if (Array.isArray(rec.freestyleSteps) && rec.freestyleSteps.length > 0) {
      setFreestyleSteps(rec.freestyleSteps as unknown as FreestyleWorkflowStep[]);
    }
    if (Array.isArray(rec.canaryStages) && rec.canaryStages.length > 0) {
      setCanaryStages(rec.canaryStages as unknown as CanaryRolloutStage[]);
    }
    setStatusNotice(`Loaded Cloud Blueprint "${rec.name}" (v${rec.version} · ${rec.status.toUpperCase()}).`);
    onLogTelemetry?.('info', `Loaded Firestore UEM Blueprint ${rec.name} v${rec.version}`);
  };

  const handleSaveNewCloudBlueprint = async () => {
    if (!user?.uid) {
      setStatusNotice('Sign in with Google in Cloud Fleet Inventory above to save versioned blueprints.');
      return;
    }
    setIsSavingCloudBp(true);
    try {
      const newId = `uembp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const savedId = await createUemBlueprint(user.uid, {
        id: newId,
        name: bp.blueprintName || 'Enterprise-Blueprint',
        fleetGroup: bp.fleetGroup || 'Enterprise-Fleet',
        oemConfigVendor: bp.oemConfigVendor,
        status: 'draft',
        blueprint: bp as unknown as Record<string, unknown>,
        freestyleSteps: freestyleSteps as unknown as Array<Record<string, unknown>>,
        canaryStages: canaryStages as unknown as Array<Record<string, unknown>>,
        updatedBy: user.email || user.displayName || 'Fleet Engineer',
        sharedWithEmails: orgGovernance.sharedWorkspaceEnabled ? activeTeamEmails : [],
      });
      if (savedId) {
        setActiveCloudBpId(savedId);
        setStatusNotice(`Saved new Cloud Blueprint "${bp.blueprintName}" (v1 · draft) to Firestore.`);
        onLogTelemetry?.('success', `Created Firestore UEM Blueprint ${bp.blueprintName} v1`);
      }
    } catch (err: any) {
      setStatusNotice(err?.message || 'Unable to create Cloud Blueprint in Firestore.');
    } finally {
      setIsSavingCloudBp(false);
    }
  };

  const handleSaveCloudBlueprintRevision = async () => {
    if (!user?.uid || !activeCloudBlueprint) return;
    if (activeCloudBlueprint.status === 'archived') {
      setStatusNotice('Archived blueprints are read-only locked. Save as a New v1 blueprint instead.');
      return;
    }
    setIsSavingCloudBp(true);
    try {
      const nextVersion = activeCloudBlueprint.version + 1;
      await updateUemBlueprint(user.uid, {
        id: activeCloudBlueprint.id,
        name: bp.blueprintName || activeCloudBlueprint.name,
        fleetGroup: bp.fleetGroup || activeCloudBlueprint.fleetGroup,
        oemConfigVendor: bp.oemConfigVendor,
        status: activeCloudBlueprint.status,
        version: nextVersion,
        blueprint: bp as unknown as Record<string, unknown>,
        freestyleSteps: freestyleSteps as unknown as Array<Record<string, unknown>>,
        canaryStages: canaryStages as unknown as Array<Record<string, unknown>>,
        updatedBy: user.email || user.displayName || 'Fleet Engineer',
      });
      setStatusNotice(`Saved revision v${nextVersion} of "${bp.blueprintName}" to Cloud Firestore.`);
      onLogTelemetry?.('success', `Updated Firestore UEM Blueprint ${bp.blueprintName} -> v${nextVersion}`);
    } catch (err: any) {
      setStatusNotice(err?.message || 'Unable to save blueprint revision.');
    } finally {
      setIsSavingCloudBp(false);
    }
  };

  const handleTransitionCloudBlueprintStatus = async (nextStatus: 'published' | 'archived') => {
    if (!user?.uid || !activeCloudBlueprint) return;
    setIsSavingCloudBp(true);
    try {
      await updateUemBlueprintStatus(
        activeCloudBlueprint.id,
        nextStatus,
        user.email || user.displayName || 'Fleet Engineer'
      );
      setStatusNotice(
        nextStatus === 'archived'
          ? `Archived "${activeCloudBlueprint.name}" (v${activeCloudBlueprint.version}). Record is now locked.`
          : `Published "${activeCloudBlueprint.name}" (v${activeCloudBlueprint.version}) for fleet rollout.`
      );
      onLogTelemetry?.('info', `Transitioned UEM Blueprint ${activeCloudBlueprint.name} -> ${nextStatus}`);
    } catch (err: any) {
      setStatusNotice(err?.message || 'Unable to update blueprint status.');
    } finally {
      setIsSavingCloudBp(false);
    }
  };

  const handleDeleteCloudBlueprint = async () => {
    if (!activeCloudBlueprint) return;
    setIsSavingCloudBp(true);
    try {
      const deletedName = activeCloudBlueprint.name;
      await deleteUemBlueprint(activeCloudBlueprint.id);
      setActiveCloudBpId(null);
      setStatusNotice(`Deleted Cloud Blueprint "${deletedName}" from Firestore.`);
      onLogTelemetry?.('warn', `Deleted Firestore UEM Blueprint ${deletedName}`);
    } catch (err: any) {
      setStatusNotice(err?.message || 'Unable to delete Cloud Blueprint.');
    } finally {
      setIsSavingCloudBp(false);
    }
  };

  // Parallel Multi-Device Bench Hub Execution (/api/v1/adb/exec-batch)
  const handleRunBatchOnBenchHub = async (command: string, label: string) => {
    setIsRunningBatchHub(true);
    setStatusNotice(null);
    try {
      const resp = await fetch('/api/v1/adb/exec-batch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
        },
        body: JSON.stringify({
          command,
          mode: 'shell',
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(json.results)) {
        setStatusNotice(
          json?.error ||
            'No linked Bench Bridge agent with online ADB devices found. Start the Bench Bridge in API & CLI Studio to run parallel multi-device commands.'
        );
        return;
      }
      const report: BatchHubExecutionReport = {
        label,
        command: String(json.command || command),
        totalDevices: Number(json.totalDevices || json.results.length),
        succeeded: Number(json.succeeded || 0),
        failed: Number(json.failed || 0),
        results: json.results as BatchHubDeviceResult[],
      };
      setBatchReport(report);
      setStatusNotice(
        `Parallel Bench Hub "${label}" completed across ${report.totalDevices} device(s): ${report.succeeded} succeeded, ${report.failed} failed.`
      );
      onLogTelemetry?.(
        report.failed === 0 ? 'success' : 'warn',
        `Parallel Bench Hub (${label}): ${report.succeeded}/${report.totalDevices} devices passed`
      );
    } catch (err: any) {
      setStatusNotice(err?.message || 'Parallel Bench Hub dispatch failed.');
    } finally {
      setIsRunningBatchHub(false);
    }
  };

  // Live Cloud UEM API Proxy Dispatch (/api/v1/uem/dispatch)
  const handleDispatchLiveUem = async (
    action: 'ping' | 'list_devices' | 'push_policy' | 'sync_device',
    overrideDeviceId?: string
  ) => {
    if (!liveAccessToken.trim()) {
      setStatusNotice('Enter a short-lived Bearer access token first (stored in memory only, never saved to disk).');
      return;
    }
    setIsDispatchingUem(true);
    setStatusNotice(null);
    try {
      let policyPayload: Record<string, unknown> | undefined;
      if (action === 'push_policy') {
        if (liveVendor === 'intune') {
          policyPayload = JSON.parse(intuneComplianceJson) as Record<string, unknown>;
        } else if (liveVendor === 'esper') {
          policyPayload = JSON.parse(esperPipelineBundle.pipelineJson) as Record<string, unknown>;
        } else if (liveVendor === 'soti') {
          policyPayload = {
            Action: 'SendScript',
            ScriptType: sotiScriptMode === 'js' ? 'JavaScript' : 'Legacy',
            Script: activeSotiScript,
          };
        } else {
          policyPayload = JSON.parse(ws1FreestyleJson) as Record<string, unknown>;
        }
      }

      const resp = await fetch('/api/v1/uem/dispatch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
        },
        body: JSON.stringify({
          vendor: liveVendor,
          tenantUrl: liveTenantUrl.trim(),
          accessToken: liveAccessToken.trim(),
          tenantApiKey: liveVendor === 'workspace_one' ? liveTenantApiKey.trim() : undefined,
          enterpriseId: liveVendor === 'esper' ? liveEnterpriseId.trim() : undefined,
          deviceId: (overrideDeviceId ?? liveDeviceId).trim() || undefined,
          action,
          payload: policyPayload,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as LiveUemApiResponse;
      setLiveApiResponse({
        ...json,
        vendor: liveVendor,
        action,
        status: json.status ?? resp.status,
      });
      if (json.ok) {
        setStatusNotice(
          `${liveVendor.toUpperCase()} "${action}" succeeded (HTTP ${json.status ?? resp.status} · ${json.durationMs ?? 0}ms).`
        );
        onLogTelemetry?.('success', `Live UEM API (${liveVendor}) ${action} -> HTTP ${json.status ?? resp.status}`);
      } else {
        setStatusNotice(
          json.error || `UEM API "${action}" returned HTTP ${json.status ?? resp.status}.`
        );
        onLogTelemetry?.('warn', `Live UEM API (${liveVendor}) ${action} failed (HTTP ${json.status ?? resp.status})`);
      }
    } catch (err: any) {
      setLiveApiResponse({
        ok: false,
        vendor: liveVendor,
        action,
        error: err?.message || 'Network request failed.',
      });
      setStatusNotice(err?.message || 'Live UEM API request failed.');
    } finally {
      setIsDispatchingUem(false);
    }
  };

  // Live USB Hardware Probe (SOTI XSight + Esper Drift Audit)
  const handleRunLiveUsbProbe = async () => {
    if (!sharedWebUsbAdb.isConnected()) {
      setStatusNotice(
        'Connect an Android device via USB-C OTG in the Instant ADB Command Deck above to run a live XSight & Blueprint Drift probe.'
      );
      return;
    }
    setIsProbingUsb(true);
    setStatusNotice(null);
    try {
      const raw = await sharedWebUsbAdb.shell(HARDWARE_PROBE_SHELL_CMD);
      const snap = parseHardwareProbeOutput(raw);
      const findings = evaluateBlueprintDrift(bp, snap);
      setProbeSnapshot(snap);
      setDriftFindings(findings);
      const driftCount = findings.filter((f) => f.status !== 'aligned').length;
      setStatusNotice(
        `Live USB probe completed for ${snap.model} (${snap.serial}): ${driftCount} drift/alert item(s) detected against ${bp.blueprintName}.`
      );
      onLogTelemetry?.(
        driftCount === 0 ? 'success' : 'warn',
        `XSight & Esper Drift Probe on ${snap.serial}: ${driftCount} item(s) require attention`
      );
    } catch (err: any) {
      setStatusNotice(err?.message || 'Live USB probe failed.');
    } finally {
      setIsProbingUsb(false);
    }
  };

  const handleRemediateAllDrift = async () => {
    if (!sharedWebUsbAdb.isConnected()) {
      setStatusNotice('USB device disconnected. Reconnect WebUSB ADB to apply drift remediation.');
      return;
    }
    const cmds = driftFindings
      .filter((f) => f.status !== 'aligned' && f.remediationAdb)
      .map((f) => f.remediationAdb as string);
    if (cmds.length === 0) {
      setStatusNotice('No remediable ADB drift commands pending.');
      return;
    }
    setIsRemediatingDrift(true);
    try {
      for (const cmd of cmds) {
        await sharedWebUsbAdb.shell(cmd);
      }
      onLogTelemetry?.('success', `Executed ${cmds.length} Esper/XSight drift remediation command(s) over USB ADB`);
      await handleRunLiveUsbProbe();
    } catch (err: any) {
      setStatusNotice(err?.message || 'Drift remediation failed.');
    } finally {
      setIsRemediatingDrift(false);
    }
  };

  // SOTI Script Live USB ADB Executor
  const handleRunSotiScriptOverUsb = async () => {
    if (sotiTranslatedAdb.length === 0) {
      setSotiRunOutput('No translatable commands found in current SOTI script.');
      return;
    }
    if (!sharedWebUsbAdb.isConnected()) {
      setSotiRunOutput(
        `[Preview — Connect WebUSB ADB to execute live]\nTranslated ${sotiTranslatedAdb.length} SOTI command(s):\n${sotiTranslatedAdb
          .map((c) => `  adb shell ${c}`)
          .join('\n')}`
      );
      return;
    }
    setIsRunningSoti(true);
    const logs: string[] = [];
    try {
      for (const cmd of sotiTranslatedAdb) {
        const out = await sharedWebUsbAdb.shell(cmd);
        logs.push(`$ adb shell ${cmd}\n${(out || 'OK').trim()}`);
      }
      setSotiRunOutput(logs.join('\n\n'));
      onLogTelemetry?.('success', `Executed ${sotiTranslatedAdb.length} SOTI script command(s) via WebUSB ADB`);
    } catch (err: any) {
      setSotiRunOutput(`Error executing SOTI script: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsRunningSoti(false);
    }
  };

  // Workspace ONE Freestyle Step Helpers
  const handleAddFreestyleStep = () => {
    const meta = FREESTYLE_KIND_OPTIONS.find((o) => o.kind === newStepKind) || FREESTYLE_KIND_OPTIONS[0];
    const next: FreestyleWorkflowStep = {
      id: `fs_${Date.now().toString(36)}`,
      order: freestyleSteps.length + 1,
      kind: newStepKind,
      label: meta.label,
      parameter: newStepParam.trim() || meta.defaultParam,
      onFailure: newStepKind.startsWith('condition_') ? 'halt' : 'continue',
    };
    setFreestyleSteps((prev) => [...prev, next]);
  };

  const handleMoveFreestyleStep = (index: number, delta: -1 | 1) => {
    setFreestyleSteps((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy.map((s, i) => ({ ...s, order: i + 1 }));
    });
  };

  const handleRunFreestyleWorkflow = async () => {
    setIsRunningFreestyle(true);
    const results: Array<{ stepId: string; label: string; ok: boolean; output: string }> = [];
    const live = sharedWebUsbAdb.isConnected();

    try {
      for (const step of freestyleSteps) {
        const check = compileFreestyleStepToAdbCheck(step);
        if (!live) {
          results.push({
            stepId: step.id,
            label: `${step.label} (${step.parameter})`,
            ok: true,
            output: `DRY-RUN READY · adb shell ${check.adbCommand}`,
          });
          continue;
        }
        try {
          const out = await sharedWebUsbAdb.shell(check.adbCommand);
          const trimmed = (out || 'OK').trim();
          let passed = true;
          if (step.kind === 'condition_battery') {
            const match = trimmed.match(/(\d+)/);
            const lvl = match ? parseInt(match[1], 10) : 0;
            passed = lvl >= (parseInt(step.parameter, 10) || 20);
          } else if (step.kind === 'condition_os') {
            const ver = parseInt(trimmed, 10);
            passed = Number.isFinite(ver) && ver >= (parseInt(step.parameter, 10) || 10);
          } else if (trimmed.includes('APP_NOT_INSTALLED')) {
            passed = false;
          }
          results.push({
            stepId: step.id,
            label: `${step.label} (${step.parameter})`,
            ok: passed,
            output: trimmed.slice(0, 180) || 'OK',
          });
          if (!passed && step.onFailure === 'halt') {
            break;
          }
        } catch (err: any) {
          results.push({
            stepId: step.id,
            label: `${step.label} (${step.parameter})`,
            ok: false,
            output: err?.message || 'Command failed',
          });
          if (step.onFailure === 'halt') break;
        }
      }
      setFreestyleRunLog(results);
      onLogTelemetry?.(
        'info',
        `Executed Workspace ONE Freestyle workflow (${results.length} steps · ${live ? 'LIVE USB' : 'DRY-RUN'})`
      );
    } finally {
      setIsRunningFreestyle(false);
    }
  };

  // Esper Canary Ring Actions
  const handlePromoteNextRing = () => {
    setCanaryStages((prev) => {
      const activeIdx = prev.findIndex((s) => s.status === 'active');
      if (activeIdx === -1) {
        return prev.map((s, idx) => (idx === 0 ? { ...s, status: 'active' } : s));
      }
      return prev.map((s, idx) => {
        if (idx === activeIdx) return { ...s, status: 'passed' };
        if (idx === activeIdx + 1) return { ...s, status: 'active' };
        return s;
      });
    });
    setStatusNotice('Promoted Canary Rollout Pipeline to next fleet ring.');
  };

  const handleRollbackAllRings = () => {
    setCanaryStages((prev) =>
      prev.map((s, idx) => ({
        ...s,
        status: idx === 0 ? 'rolled_back' : 'pending',
      }))
    );
    const primary = bp.managedApps[0];
    setStatusNotice(
      `Triggered instant ring rollback for ${primary?.packageName || 'managed app'} -> versionCode ${
        primary?.rollbackVersionCode || 'previous'
      }.`
    );
    onLogTelemetry?.('warn', `Triggered Esper Canary Pipeline rollback on ${bp.blueprintName}`);
  };

  const driftCount = driftFindings.filter((f) => f.status !== 'aligned').length;

  return (
    <section className="rounded-3xl bg-white border border-slate-200 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-6 py-5 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="text-base font-semibold tracking-tight text-slate-900">
              Enterprise UEM Super-Suite
            </h2>
            <span className="text-xs text-slate-500">
              SOTI MobiControl · Microsoft Intune · Omnissa Workspace ONE · Esper.io
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Configure once and compile native scripts, Graph compliance policies, Freestyle workflows, and Esper canary pipelines — or execute directly on USB hardware.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isProbingUsb}
            onClick={() => void handleRunLiveUsbProbe()}
            className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Usb className="w-3.5 h-3.5 text-blue-600" />
            <span>{isProbingUsb ? 'Probing USB...' : 'USB Drift & XSight Probe'}</span>
          </button>

          <button
            type="button"
            disabled={isRunningBatchHub}
            onClick={() => void handleRunBatchOnBenchHub(HARDWARE_PROBE_SHELL_CMD, 'XSight & Drift Probe')}
            className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Cpu className="w-3.5 h-3.5 text-blue-600" />
            <span>{isRunningBatchHub ? 'Running Batch...' : 'Parallel Hub Probe'}</span>
          </button>

          {canWriteFleet && (
            <button
              type="button"
              disabled={isSealingCloud}
              onClick={() => void handleSealBlueprintToFirestore()}
              className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <CloudUpload className="w-3.5 h-3.5 text-blue-600" />
              <span>{isSealingCloud ? 'Sealing...' : 'Seal Receipt'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportUnifiedBundle}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export All 4 UEM Bundles</span>
          </button>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="px-6 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white border border-slate-200">
          {(
            [
              { id: 'unified', label: 'Unified Compiler', icon: Layers },
              { id: 'activation_codes', label: 'Activation Codes', icon: KeyRound },
              { id: 'import', label: 'Import Any UEM', icon: ArrowLeftRight },
              { id: 'soti', label: 'SOTI MobiControl', icon: Terminal },
              { id: 'intune', label: 'Microsoft Intune', icon: ShieldCheck },
              { id: 'ws1', label: 'Workspace ONE', icon: GitBranch },
              { id: 'esper', label: 'Esper.io Pipelines', icon: Rocket },
              { id: 'live_api', label: 'Live Cloud UEM API', icon: Globe },
              { id: 'matrix', label: 'Capability Matrix', icon: Table2 },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
          <span>
            USB: <strong className={usbConnected ? 'text-emerald-700' : 'text-slate-500'}>{usbConnected ? 'Live ADB Ready' : 'Offline Compiler'}</strong>
          </span>
          {onOpenSixTapQr && (
            <>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <button
                type="button"
                onClick={onOpenSixTapQr}
                className="text-blue-700 hover:text-blue-900 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>6-Tap QR</span>
              </button>
            </>
          )}
          {onOpenMdmModal && (
            <>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <button
                type="button"
                onClick={onOpenMdmModal}
                className="text-blue-700 hover:text-blue-900 font-semibold cursor-pointer whitespace-nowrap"
              >
                Enrollment QR Modal
              </button>
            </>
          )}
        </div>
      </div>

      {/* Cloud Firestore Versioned Blueprint Library Bar */}
      <div className="px-6 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-semibold text-slate-800 whitespace-nowrap">Cloud Blueprints:</span>
          {user ? (
            <>
              <select
                value={activeCloudBpId || ''}
                onChange={(e) => {
                  const chosen = cloudBlueprints.find((c) => c.id === e.target.value);
                  if (chosen) handleLoadCloudBlueprint(chosen);
                  else setActiveCloudBpId(null);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900 max-w-[260px]"
              >
                <option value="">
                  {cloudBlueprints.length === 0
                    ? 'Unsaved Local Blueprint (0 in Firestore)'
                    : `Select saved blueprint (${cloudBlueprints.length})`}
                </option>
                {cloudBlueprints.map((rec) => (
                  <option key={rec.id} value={rec.id}>
                    {rec.name} · v{rec.version} · {rec.status}
                  </option>
                ))}
              </select>
              {activeCloudBlueprint && (
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  v{activeCloudBlueprint.version} ·{' '}
                  <strong
                    className={
                      activeCloudBlueprint.status === 'published'
                        ? 'text-emerald-700'
                        : activeCloudBlueprint.status === 'archived'
                        ? 'text-slate-500'
                        : 'text-blue-700'
                    }
                  >
                    {activeCloudBlueprint.status.toUpperCase()}
                  </strong>
                </span>
              )}
            </>
          ) : (
            <span className="text-slate-500">
              Sign in via Cloud Fleet Inventory to persist versioned blueprints in Firestore.
            </span>
          )}
        </div>

        {user && canAuthorBlueprints ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={isSavingCloudBp}
              onClick={() => void handleSaveNewCloudBlueprint()}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5 text-blue-600" />
              <span>Save New v1</span>
            </button>

            {activeCloudBlueprint && activeCloudBlueprint.status !== 'archived' && (
              <button
                type="button"
                disabled={isSavingCloudBp}
                onClick={() => void handleSaveCloudBlueprintRevision()}
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save v{activeCloudBlueprint.version + 1}</span>
              </button>
            )}

            {activeCloudBlueprint && activeCloudBlueprint.status === 'draft' && (
              <button
                type="button"
                disabled={isSavingCloudBp}
                onClick={() => void handleTransitionCloudBlueprintStatus('published')}
                className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Publish</span>
              </button>
            )}

            {activeCloudBlueprint && activeCloudBlueprint.status !== 'archived' && (
              <button
                type="button"
                disabled={isSavingCloudBp}
                onClick={() => void handleTransitionCloudBlueprintStatus('archived')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Archive</span>
              </button>
            )}

            {activeCloudBlueprint &&
              (isAdmin ||
                (activeCloudBlueprint.status !== 'archived' &&
                  !orgGovernance.enforceImmutableReceipts)) && (
                <button
                  type="button"
                  disabled={isSavingCloudBp}
                  onClick={() => void handleDeleteCloudBlueprint()}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:text-rose-600 disabled:opacity-50 text-slate-500 cursor-pointer"
                  title="Delete blueprint from Firestore"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
          </div>
        ) : user ? (
          <span className="text-[11px] text-slate-500">
            Role ({effectiveRole === 'bench_tech' ? 'Bench Technician' : 'Auditor'}): Load, compile &amp; deploy approved blueprints (authoring requires Fleet Engineer or Admin).
          </span>
        ) : null}
      </div>

      {/* Inline Feedback / Live Hardware Drift / Parallel Batch Hub Results */}
      {(statusNotice || probeSnapshot || batchReport) && (
        <div className="px-6 pt-4 space-y-3">
          {statusNotice && (
            <div className="px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-xs text-blue-900 flex items-center justify-between gap-3">
              <span>{statusNotice}</span>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                className="text-blue-700 hover:text-blue-950 font-semibold cursor-pointer whitespace-nowrap"
              >
                Dismiss
              </button>
            </div>
          )}

          {batchReport && (
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="text-slate-800 tabular-nums">
                  <strong className="text-slate-900">Parallel Bench Hub: {batchReport.label}</strong>
                  <span className="mx-2 text-slate-300">·</span>
                  <span>{batchReport.totalDevices} device(s)</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="text-emerald-700 font-semibold">{batchReport.succeeded} passed</span>
                  {batchReport.failed > 0 && (
                    <>
                      <span className="mx-2 text-slate-300">·</span>
                      <span className="text-rose-700 font-semibold">{batchReport.failed} failed</span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setBatchReport(null)}
                  className="text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                      <th className="py-2 px-3">Device Serial</th>
                      <th className="py-2 px-3">Bench Host</th>
                      <th className="py-2 px-3">Latency</th>
                      <th className="py-2 px-3">Output</th>
                      <th className="py-2 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {batchReport.results.map((r) => {
                      const isProbeOutput = r.stdout.includes('SER=') && r.stdout.includes('MOD=');
                      return (
                        <tr key={`${r.agentId}-${r.serial}`}>
                          <td className="py-2 px-3 text-slate-900 font-semibold">
                            {r.serial}
                            {r.model && <span className="font-sans font-normal text-slate-500 ml-1.5">({r.model})</span>}
                          </td>
                          <td className="py-2 px-3 font-sans text-slate-600">{r.hostname}</td>
                          <td className="py-2 px-3 text-slate-600">{r.durationMs}ms</td>
                          <td className="py-2 px-3 text-slate-700 max-w-xs truncate">
                            {(r.stdout || r.stderr || 'OK').trim()}
                          </td>
                          <td className="py-2 px-3 text-right font-sans">
                            <div className="inline-flex items-center gap-2">
                              {isProbeOutput && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const snap = parseHardwareProbeOutput(r.stdout);
                                    setProbeSnapshot(snap);
                                    setDriftFindings(evaluateBlueprintDrift(bp, snap));
                                  }}
                                  className="text-blue-700 hover:text-blue-900 font-semibold cursor-pointer"
                                >
                                  Inspect Drift
                                </button>
                              )}
                              <span className={r.ok ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                                {r.ok ? 'PASS' : `ERR ${r.exitCode}`}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {probeSnapshot && (
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-700 tabular-nums">
                  <strong className="text-slate-900">{probeSnapshot.model}</strong>{' '}
                  <span className="font-mono text-slate-500">({probeSnapshot.serial})</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span>Android {probeSnapshot.androidVersion}</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span>Battery {probeSnapshot.batteryLevelPct ?? '--'}%</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span>Temp {probeSnapshot.batteryTempC ?? '--'}°C</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span>Free Storage {probeSnapshot.storageFreePct ?? '--'}%</span>
                </div>
                {driftCount > 0 && (
                  <button
                    type="button"
                    disabled={isRemediatingDrift}
                    onClick={() => void handleRemediateAllDrift()}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>
                      {isRemediatingDrift
                        ? 'Remediating...'
                        : `Remediate ${driftCount} Drift Item(s) via USB`}
                    </span>
                  </button>
                )}
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                      <th className="py-2 px-3">Policy Check</th>
                      <th className="py-2 px-3">Blueprint Target</th>
                      <th className="py-2 px-3">Live Device Value</th>
                      <th className="py-2 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {driftFindings.map((f) => (
                      <tr key={f.field}>
                        <td className="py-2 px-3 font-sans font-medium text-slate-900">{f.field}</td>
                        <td className="py-2 px-3 text-slate-600">{f.expected}</td>
                        <td className="py-2 px-3 text-slate-900">{f.actual}</td>
                        <td className="py-2 px-3 text-right font-sans font-semibold">
                          <span
                            className={
                              f.status === 'aligned'
                                ? 'text-emerald-700'
                                : f.status === 'alert'
                                ? 'text-rose-700'
                                : 'text-amber-700'
                            }
                          >
                            {f.status === 'aligned'
                              ? 'Aligned'
                              : f.status === 'alert'
                              ? 'Threshold Alert'
                              : 'Drifted'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: UNIFIED COMPILER ("WRITE ONCE, DEPLOY TO ALL 4 UEMS") */}
      {activeTab === 'unified' && (
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Shared Blueprint Form */}
            <div className="lg:col-span-5 space-y-4">
              <div className="text-xs font-semibold text-slate-900">
                Single-Source Fleet Blueprint (Compiles to SOTI, Intune, Workspace ONE &amp; Esper)
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Blueprint Name</label>
                  <input
                    type="text"
                    value={bp.blueprintName}
                    onChange={(e) => setBp((p) => ({ ...p, blueprintName: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Fleet / Device Group</label>
                  <input
                    type="text"
                    value={bp.fleetGroup}
                    onChange={(e) => setBp((p) => ({ ...p, fleetGroup: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Kiosk Mode</label>
                  <select
                    value={bp.kioskMode}
                    onChange={(e) =>
                      setBp((p) => ({
                        ...p,
                        kioskMode: e.target.value as UnifiedUemBlueprint['kioskMode'],
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                  >
                    <option value="multi_app_launcher">Multi-App Launcher</option>
                    <option value="single_app">Single-App Kiosk</option>
                    <option value="none">Standard Managed</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">OEMConfig Vendor</label>
                  <select
                    value={bp.oemConfigVendor}
                    onChange={(e) =>
                      setBp((p) => ({ ...p, oemConfigVendor: e.target.value as OemConfigVendor }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                  >
                    <option value="zebra">Zebra OEMConfig (MX)</option>
                    <option value="samsung_ksp">Samsung Knox (KSP)</option>
                    <option value="honeywell">Honeywell UEMConnect</option>
                    <option value="datalogic">Datalogic OEMConfig</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Min Android OS</label>
                  <input
                    type="number"
                    value={bp.minAndroidVersion}
                    onChange={(e) =>
                      setBp((p) => ({
                        ...p,
                        minAndroidVersion: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Brightness (%)</label>
                  <input
                    type="number"
                    value={bp.brightnessPercent}
                    onChange={(e) =>
                      setBp((p) => ({
                        ...p,
                        brightnessPercent: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900 tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Screen Timeout (s)</label>
                  <input
                    type="number"
                    value={bp.screenTimeoutSec}
                    onChange={(e) =>
                      setBp((p) => ({
                        ...p,
                        screenTimeoutSec: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900 tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Primary Kiosk App</label>
                  <input
                    type="text"
                    value={bp.kioskPackage}
                    onChange={(e) => setBp((p) => ({ ...p, kioskPackage: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Corporate Wi-Fi SSID</label>
                  <input
                    type="text"
                    value={bp.wifiSsid}
                    onChange={(e) => setBp((p) => ({ ...p, wifiSsid: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Per-App VPN / Tunnel</label>
                  <input
                    type="text"
                    value={bp.perAppVpnServer}
                    onChange={(e) => setBp((p) => ({ ...p, perAppVpnServer: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              {/* Security & Shift-Worker Checkboxes */}
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                {(
                  [
                    ['sharedDeviceModeEnabled', 'Entra Shared Device Mode'],
                    ['requirePlayIntegrityHardware', 'Play Integrity Attestation'],
                    ['blockRootedOrUnlockedBootloader', 'Block Root / Unlocked BL'],
                    ['disableFactoryReset', 'Lock Factory Reset'],
                    ['disableUsbFileTransfer', 'Block USB File Transfer'],
                    ['stayAwakePlugged', 'Stay Awake on Cradle'],
                    ['rotationLocked', 'Lock Portrait Orientation'],
                    ['geofenceEnabled', 'Enforce Site Geofence'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer hover:bg-white"
                  >
                    <input
                      type="checkbox"
                      checked={bp[key]}
                      onChange={(e) => setBp((p) => ({ ...p, [key]: e.target.checked }))}
                      className="rounded text-blue-600"
                    />
                    <span className="text-slate-800">{label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Live 4-Platform Compiled Previews */}
            <div className="lg:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                {
                  key: 'soti_unified',
                  title: 'SOTI MobiControl JS Script',
                  subtitle: 'MobiControl 15.6+ Engine',
                  payload: compileSotiJsScript(bp),
                  filename: `soti-${bp.blueprintName}.js`,
                  targetTab: 'soti' as SuperSuiteTab,
                },
                {
                  key: 'intune_unified',
                  title: 'Microsoft Intune Graph Policy',
                  subtitle: 'Android Enterprise Compliance',
                  payload: intuneComplianceJson,
                  filename: `intune-compliance-${bp.blueprintName}.json`,
                  targetTab: 'intune' as SuperSuiteTab,
                },
                {
                  key: 'ws1_unified',
                  title: 'Workspace ONE Freestyle DAG',
                  subtitle: `${freestyleSteps.length}-Step Conditional Workflow`,
                  payload: ws1FreestyleJson,
                  filename: `ws1-freestyle-${bp.blueprintName}.json`,
                  targetTab: 'ws1' as SuperSuiteTab,
                },
                {
                  key: 'esper_unified',
                  title: 'Esper Declarative Blueprint',
                  subtitle: 'Hardware + Apps + Geofence',
                  payload: esperBlueprintJson,
                  filename: `esper-blueprint-${bp.blueprintName}.json`,
                  targetTab: 'esper' as SuperSuiteTab,
                },
              ].map((card) => (
                <div
                  key={card.key}
                  className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">{card.title}</div>
                      <div className="text-[11px] text-slate-500">{card.subtitle}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopy(card.key, card.payload)}
                        className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                        title="Copy payload"
                      >
                        {copiedKey === card.key ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadBlob(card.payload, card.filename, 'text/plain;charset=utf-8')
                        }
                        className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                        title="Download file"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-40 leading-relaxed">
                    {card.payload}
                  </pre>
                  <button
                    type="button"
                    onClick={() => setActiveTab(card.targetTab)}
                    className="text-left text-[11px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    Open full {card.title.split(' ')[0]} workbench →
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SOTI MOBICONTROL (SCRIPTING, XTREME FILE SYNC, XSIGHT WATCHDOG, API V2) */}
      {activeTab === 'soti' && (
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* SOTI Script Engine + Live USB Runner */}
            <div className="lg:col-span-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    SOTI MobiControl Script Engine &amp; Direct USB ADB Runner
                  </div>
                  <div className="text-xs text-slate-500">
                    Author Legacy .cmd or Modern JS (15.6+) scripts — export to MobiControl or translate &amp; run over USB ADB immediately.
                  </div>
                </div>
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setSotiScriptMode('js');
                      setCustomSotiScript('');
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                      sotiScriptMode === 'js' ? 'bg-white text-slate-900' : 'text-slate-600'
                    }`}
                  >
                    Modern JS
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSotiScriptMode('legacy');
                      setCustomSotiScript('');
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                      sotiScriptMode === 'legacy' ? 'bg-white text-slate-900' : 'text-slate-600'
                    }`}
                  >
                    Legacy .cmd
                  </button>
                </div>
              </div>

              <textarea
                rows={11}
                value={activeSotiScript}
                onChange={(e) => setCustomSotiScript(e.target.value)}
                className="w-full p-3.5 rounded-2xl border border-slate-300 bg-slate-900 text-slate-100 font-mono text-xs leading-relaxed"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isRunningSoti}
                  onClick={() => void handleRunSotiScriptOverUsb()}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {isRunningSoti
                      ? 'Executing...'
                      : usbConnected
                      ? `Run ${sotiTranslatedAdb.length} Cmd(s) via USB ADB`
                      : `Preview ${sotiTranslatedAdb.length} ADB Cmd(s)`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isRunningBatchHub || sotiTranslatedAdb.length === 0}
                  onClick={() =>
                    void handleRunBatchOnBenchHub(
                      sotiTranslatedAdb.join(' && '),
                      `SOTI Script (${sotiTranslatedAdb.length} cmds)`
                    )
                  }
                  className="min-h-[38px] px-3.5 py-2 rounded-xl border border-blue-300 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 text-blue-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Cpu className="w-3.5 h-3.5 text-blue-600" />
                  <span>{isRunningBatchHub ? 'Dispatching...' : 'Run Across Bench Hub (Batch)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy('soti_script', activeSotiScript)}
                  className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedKey === 'soti_script' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copy Script</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      activeSotiScript,
                      `soti-${bp.blueprintName}.${sotiScriptMode === 'js' ? 'js' : 'cmd'}`,
                      'text/plain;charset=utf-8'
                    )
                  }
                  className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .{sotiScriptMode === 'js' ? 'js' : 'cmd'}</span>
                </button>
              </div>

              {sotiRunOutput && (
                <pre className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50 text-slate-900 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                  {sotiRunOutput}
                </pre>
              )}
            </div>

            {/* SOTI XTreme File Sync + XSight Watchdog + REST API v2 */}
            <div className="lg:col-span-5 space-y-5">
              {/* XTreme File Sync */}
              <div className="space-y-2.5 pb-5 border-b border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900">
                    XTreme File Sync &amp; Package Staging (.pcg / ADB Push)
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        sotiFileSync.adbPushScript,
                        `soti-filesync-${bp.blueprintName}.sh`,
                        'text/x-shellscript;charset=utf-8'
                      )
                    }
                    className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer whitespace-nowrap"
                  >
                    Download .sh
                  </button>
                </div>

                <div className="space-y-1.5">
                  {sotiFileSyncItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-900 truncate">
                          {item.fileName}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500 truncate">
                          → {item.targetPath}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setSotiFileSyncItems((prev) => prev.filter((x) => x.id !== item.id))
                        }
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                        title="Remove file sync item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newSyncFile}
                    onChange={(e) => setNewSyncFile(e.target.value)}
                    placeholder="config.ini or app.apk"
                    className="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                  <input
                    type="text"
                    value={newSyncTarget}
                    onChange={(e) => setNewSyncTarget(e.target.value)}
                    placeholder="/sdcard/Download/"
                    className="w-40 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newSyncFile.trim()) return;
                      const dest = newSyncTarget.endsWith('/')
                        ? `${newSyncTarget}${newSyncFile.trim()}`
                        : newSyncTarget;
                      setSotiFileSyncItems((prev) => [
                        ...prev,
                        {
                          id: `sync_${Date.now()}`,
                          fileName: newSyncFile.trim(),
                          targetPath: dest,
                          sha256: 'auto-verify-at-push',
                          postInstallScript: '',
                        },
                      ]);
                      setNewSyncFile('');
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Add
                  </button>
                </div>
              </div>

              {/* XSight Hardware Watchdog Thresholds */}
              <div className="space-y-2.5 pb-5 border-b border-slate-200">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-900">
                    XSight Hardware Watchdog Thresholds
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('xsight_rules', sotiXsightRules)}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    {copiedKey === 'xsight_rules' ? 'Copied JSON' : 'Copy Rules JSON'}
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 block">Min Battery %</span>
                    <input
                      type="number"
                      value={bp.watchdogMinBatteryHealthPct}
                      onChange={(e) =>
                        setBp((p) => ({
                          ...p,
                          watchdogMinBatteryHealthPct: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 block">Max Temp (°C)</span>
                    <input
                      type="number"
                      value={bp.watchdogMaxTempC}
                      onChange={(e) =>
                        setBp((p) => ({ ...p, watchdogMaxTempC: Number(e.target.value) || 0 }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 block">Min Storage %</span>
                    <input
                      type="number"
                      value={bp.watchdogMinFreeStoragePct}
                      onChange={(e) =>
                        setBp((p) => ({
                          ...p,
                          watchdogMinFreeStoragePct: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono tabular-nums"
                    />
                  </label>
                </div>
              </div>

              {/* SOTI REST API v2 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-900">
                    SOTI MobiControl REST API v2 Commands
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('soti_api', sotiApiV2)}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    {copiedKey === 'soti_api' ? 'Copied' : 'Copy cURL'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-40 leading-relaxed">
                  {sotiApiV2}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: MICROSOFT INTUNE (GRAPH COMPLIANCE, SHARED DEVICE MODE, OEMCONFIG) */}
      {activeTab === 'intune' && (
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-4">
              <div className="text-sm font-semibold text-slate-900">
                Microsoft Intune &amp; Entra ID Compliance Controls
              </div>
              <div className="space-y-2 text-xs">
                <label className="flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                  <span>
                    <strong className="text-slate-900 block">Entra Shared Device Mode</strong>
                    <span className="text-[11px] text-slate-500">
                      Auto-sign-out &amp; wipe shift-worker app data between frontline shifts
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={bp.sharedDeviceModeEnabled}
                    onChange={(e) =>
                      setBp((p) => ({ ...p, sharedDeviceModeEnabled: e.target.checked }))
                    }
                    className="rounded text-blue-600"
                  />
                </label>

                <label className="flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                  <span>
                    <strong className="text-slate-900 block">Google Play Integrity Hardware Attestation</strong>
                    <span className="text-[11px] text-slate-500">
                      Block uncertified ROMs &amp; tampered SafetyNet profiles
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={bp.requirePlayIntegrityHardware}
                    onChange={(e) =>
                      setBp((p) => ({ ...p, requirePlayIntegrityHardware: e.target.checked }))
                    }
                    className="rounded text-blue-600"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">
                      Defender Max Threat Level
                    </label>
                    <select
                      value={bp.requireDefenderThreatMax}
                      onChange={(e) =>
                        setBp((p) => ({
                          ...p,
                          requireDefenderThreatMax: e.target
                            .value as UnifiedUemBlueprint['requireDefenderThreatMax'],
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                    >
                      <option value="secured">Secured (Strictest)</option>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">
                      OEMConfig Target Vendor
                    </label>
                    <select
                      value={bp.oemConfigVendor}
                      onChange={(e) =>
                        setBp((p) => ({
                          ...p,
                          oemConfigVendor: e.target.value as OemConfigVendor,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                    >
                      <option value="zebra">Zebra OEMConfig (MX)</option>
                      <option value="samsung_ksp">Samsung Knox Service Plugin</option>
                      <option value="honeywell">Honeywell UEMConnect</option>
                      <option value="datalogic">Datalogic OEMConfig</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Linux Graph cURL + Dynamic Group Rule */}
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Entra Dynamic Group &amp; Linux Graph cURL
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('intune_bash', intuneGraphScripts)}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    {copiedKey === 'intune_bash' ? 'Copied' : 'Copy Script'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-48 leading-relaxed">
                  {intuneGraphScripts}
                </pre>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4">
              {[
                {
                  key: 'intune_comp',
                  title: '1. Graph API Compliance Policy (#microsoft.graph.androidDeviceOwnerCompliancePolicy)',
                  payload: intuneComplianceJson,
                  file: `intune-compliance-${bp.blueprintName}.json`,
                },
                {
                  key: 'intune_cfg',
                  title: '2. Device Restrictions & Shared Device Mode Profile',
                  payload: intuneConfigJson,
                  file: `intune-device-config-${bp.blueprintName}.json`,
                },
                {
                  key: 'intune_oem',
                  title: `3. OEMConfig Managed Configuration (${bp.oemConfigVendor.toUpperCase()})`,
                  payload: intuneOemConfigJson,
                  file: `intune-oemconfig-${bp.oemConfigVendor}.json`,
                },
              ].map((block) => (
                <div key={block.key} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">{block.title}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopy(block.key, block.payload)}
                        className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                      >
                        {copiedKey === block.key ? 'Copied' : 'Copy JSON'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadBlob(block.payload, block.file, 'application/json;charset=utf-8')
                        }
                        className="text-xs font-semibold text-slate-700 hover:text-slate-950 cursor-pointer"
                      >
                        Download
                      </button>
                    </div>
                  </div>
                  <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-40 leading-relaxed">
                    {block.payload}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: OMNISSA WORKSPACE ONE (FREESTYLE ORCHESTRATOR, SENSORS & PER-APP TUNNEL) */}
      {activeTab === 'ws1' && (
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Interactive Freestyle DAG Builder */}
            <div className="lg:col-span-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    Freestyle Orchestrator Visual Workflow Builder
                  </div>
                  <div className="text-xs text-slate-500">
                    Chain conditional IF/THEN/ELSE staging steps — export to Workspace ONE UEM or execute live over USB ADB.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isRunningFreestyle || freestyleSteps.length === 0}
                  onClick={() => void handleRunFreestyleWorkflow()}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {isRunningFreestyle
                      ? 'Running Workflow...'
                      : usbConnected
                      ? 'Execute Workflow on USB Phone'
                      : 'Dry-Run Workflow Steps'}
                  </span>
                </button>
              </div>

              {/* Ordered Workflow Steps */}
              <div className="space-y-2">
                {freestyleSteps.map((step, idx) => {
                  const isCondition = step.kind.startsWith('condition_');
                  return (
                    <div
                      key={step.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono font-semibold text-slate-500 tabular-nums w-5">
                          {idx + 1}.
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            <span className={isCondition ? 'text-blue-700' : 'text-slate-900'}>
                              {step.label}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-600 truncate">
                            Param: {step.parameter} · On Failure: {step.onFailure.toUpperCase()}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          value={step.onFailure}
                          onChange={(e) =>
                            setFreestyleSteps((prev) =>
                              prev.map((s) =>
                                s.id === step.id
                                  ? {
                                      ...s,
                                      onFailure: e.target.value as FreestyleWorkflowStep['onFailure'],
                                    }
                                  : s
                              )
                            )
                          }
                          className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] text-slate-800"
                        >
                          <option value="halt">Halt</option>
                          <option value="continue">Continue</option>
                          <option value="quarantine">Quarantine</option>
                        </select>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveFreestyleStep(idx, -1)}
                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                          title="Move up"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === freestyleSteps.length - 1}
                          onClick={() => handleMoveFreestyleStep(idx, 1)}
                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                          title="Move down"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setFreestyleSteps((prev) =>
                              prev
                                .filter((s) => s.id !== step.id)
                                .map((s, i) => ({ ...s, order: i + 1 }))
                            )
                          }
                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:text-rose-600 cursor-pointer"
                          title="Remove step"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add Freestyle Step Bar */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                <select
                  value={newStepKind}
                  onChange={(e) => {
                    const nextKind = e.target.value as FreestyleStepKind;
                    setNewStepKind(nextKind);
                    const def = FREESTYLE_KIND_OPTIONS.find((o) => o.kind === nextKind);
                    if (def) setNewStepParam(def.defaultParam);
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                >
                  {FREESTYLE_KIND_OPTIONS.map((opt) => (
                    <option key={opt.kind} value={opt.kind}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newStepParam}
                  onChange={(e) => setNewStepParam(e.target.value)}
                  placeholder="Step parameter value"
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
                <button
                  type="button"
                  onClick={handleAddFreestyleStep}
                  className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Step</span>
                </button>
              </div>

              {/* Execution Log */}
              {freestyleRunLog.length > 0 && (
                <div className="border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-900">
                    Freestyle Execution Trace
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {freestyleRunLog.map((r) => (
                      <div key={r.stepId} className="px-3.5 py-2 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900">{r.label}</div>
                          <div className="font-mono text-[11px] text-slate-600 break-all">
                            {r.output}
                          </div>
                        </div>
                        <span
                          className={`font-semibold shrink-0 ${
                            r.ok ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {r.ok ? 'PASS' : 'FAIL'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: WS1 Per-App Tunnel + Intelligence Sensor + REST API */}
            <div className="lg:col-span-5 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Per-App Zero-Trust Tunnel Profile
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('ws1_tunnel', ws1Bundle.tunnelJson)}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    {copiedKey === 'ws1_tunnel' ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-40 leading-relaxed">
                  {ws1Bundle.tunnelJson}
                </pre>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Workspace ONE Intelligence Custom Sensor
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('ws1_sensor', ws1Bundle.sensorScript)}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    {copiedKey === 'ws1_sensor' ? 'Copied' : 'Copy Sensor'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-36 leading-relaxed">
                  {ws1Bundle.sensorScript}
                </pre>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    WS1 UEM REST API Commands
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('ws1_api', ws1Bundle.restApiCurl)}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    {copiedKey === 'ws1_api' ? 'Copied' : 'Copy cURL'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-36 leading-relaxed">
                  {ws1Bundle.restApiCurl}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: ESPER.IO (STAGED CANARY PIPELINES, DECLARATIVE BLUEPRINTS & GEOFENCE) */}
      {activeTab === 'esper' && (
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Canary Ring Pipeline Manager */}
            <div className="lg:col-span-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    Staged Canary Rollout Pipeline (Ring Deployment &amp; Instant Rollback)
                  </div>
                  <div className="text-xs text-slate-500">
                    Gate APK &amp; blueprint releases across Canary → Pilot → Global rings with automated crash-rate rollback.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRollbackAllRings}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Instant Rollback</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePromoteNextRing}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    <span>Promote Next Ring</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Ring Stage</th>
                      <th className="py-2.5 px-3">Fleet %</th>
                      <th className="py-2.5 px-3">Bake (hrs)</th>
                      <th className="py-2.5 px-3">Max Crash %</th>
                      <th className="py-2.5 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {canaryStages.map((stage) => (
                      <tr key={stage.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">{stage.ringName}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {stage.groupTag}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="number"
                            value={stage.targetPercent}
                            onChange={(e) =>
                              setCanaryStages((prev) =>
                                prev.map((s) =>
                                  s.id === stage.id
                                    ? {
                                        ...s,
                                        targetPercent: Number(e.target.value) || 0,
                                      }
                                    : s
                                )
                              )
                            }
                            className="w-16 px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="number"
                            value={stage.bakeHours}
                            onChange={(e) =>
                              setCanaryStages((prev) =>
                                prev.map((s) =>
                                  s.id === stage.id
                                    ? { ...s, bakeHours: Number(e.target.value) || 0 }
                                    : s
                                )
                              )
                            }
                            className="w-16 px-2 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700">
                          &le; {stage.maxCrashRatePct}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold">
                          <span
                            className={
                              stage.status === 'passed'
                                ? 'text-emerald-700'
                                : stage.status === 'active'
                                ? 'text-blue-700'
                                : stage.status === 'rolled_back'
                                ? 'text-rose-700'
                                : 'text-slate-500'
                            }
                          >
                            {stage.status === 'rolled_back'
                              ? 'Rolled Back'
                              : stage.status.charAt(0).toUpperCase() + stage.status.slice(1)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Geofence & Time-Fence Policy */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Geofence &amp; OTA Maintenance Freeze Window
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bp.geofenceEnabled}
                      onChange={(e) => setBp((p) => ({ ...p, geofenceEnabled: e.target.checked }))}
                      className="rounded text-blue-600"
                    />
                    <span>Active</span>
                  </label>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 block">Latitude</span>
                    <input
                      type="number"
                      step="0.0001"
                      value={bp.geofenceLat}
                      onChange={(e) =>
                        setBp((p) => ({ ...p, geofenceLat: Number(e.target.value) || 0 }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 block">Longitude</span>
                    <input
                      type="number"
                      step="0.0001"
                      value={bp.geofenceLng}
                      onChange={(e) =>
                        setBp((p) => ({ ...p, geofenceLng: Number(e.target.value) || 0 }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 block">Radius (m)</span>
                    <input
                      type="number"
                      value={bp.geofenceRadiusMeters}
                      onChange={(e) =>
                        setBp((p) => ({
                          ...p,
                          geofenceRadiusMeters: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-600 block">On Exit Action</span>
                    <select
                      value={bp.geofenceBreachAction}
                      onChange={(e) =>
                        setBp((p) => ({
                          ...p,
                          geofenceBreachAction: e.target.value as GeofenceBreachAction,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs"
                    >
                      <option value="notify">Alert Ops Only</option>
                      <option value="lock_screen">Lock Screen</option>
                      <option value="disable_kiosk">Disable Kiosk</option>
                      <option value="enterprise_wipe">Enterprise Wipe</option>
                    </select>
                  </label>
                </div>
              </div>
            </div>

            {/* Right Column: Esper Blueprint JSON + espercli Commands */}
            <div className="lg:col-span-5 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Esper Declarative Blueprint JSON
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy('esper_bp', esperBlueprintJson)}
                      className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                    >
                      {copiedKey === 'esper_bp' ? 'Copied' : 'Copy JSON'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadBlob(
                          esperBlueprintJson,
                          `esper-blueprint-${bp.blueprintName}.json`,
                          'application/json;charset=utf-8'
                        )
                      }
                      className="text-xs font-semibold text-slate-700 hover:text-slate-950 cursor-pointer"
                    >
                      Download
                    </button>
                  </div>
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-48 leading-relaxed">
                  {esperBlueprintJson}
                </pre>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    espercli &amp; Pipelines API Commands
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy('esper_cli', esperPipelineBundle.esperCliCommands)
                    }
                    className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    {copiedKey === 'esper_cli' ? 'Copied' : 'Copy CLI'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-48 leading-relaxed">
                  {esperPipelineBundle.esperCliCommands}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: LIVE CLOUD UEM API CONNECTOR (PROXY) */}
      {activeTab === 'live_api' && (
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-4">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Live Cloud UEM API Dispatch Proxy
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Push active policies, pull enrolled devices, or trigger remote check-ins directly against your live tenant. Access tokens stay in browser memory only and are never saved or logged.
                </div>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Target UEM Platform</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'intune', label: 'Microsoft Intune' },
                        { id: 'soti', label: 'SOTI MobiControl' },
                        { id: 'workspace_one', label: 'Workspace ONE' },
                        { id: 'esper', label: 'Esper.io' },
                      ] as const
                    ).map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => {
                          setLiveVendor(v.id);
                          setLiveTenantUrl(DEFAULT_VENDOR_TENANT_URLS[v.id]);
                          setLiveApiResponse(null);
                        }}
                        className={`px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer text-left ${
                          liveVendor === v.id
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    Tenant HTTPS Base URL (Port 443 public FQDN only)
                  </label>
                  <input
                    type="url"
                    value={liveTenantUrl}
                    readOnly={liveVendor === 'intune'}
                    onChange={(e) => setLiveTenantUrl(e.target.value)}
                    placeholder={DEFAULT_VENDOR_TENANT_URLS[liveVendor]}
                    className={`w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono text-slate-900 ${
                      liveVendor === 'intune' ? 'bg-slate-100 text-slate-600' : 'bg-white'
                    }`}
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-semibold text-slate-600">
                      Bearer Access Token (Session Memory Only)
                    </label>
                    {liveAccessToken && (
                      <button
                        type="button"
                        onClick={() => setLiveAccessToken('')}
                        className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    autoComplete="off"
                    value={liveAccessToken}
                    onChange={(e) => setLiveAccessToken(e.target.value)}
                    placeholder="Paste short-lived OAuth2 / API Bearer token..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>

                {liveVendor === 'esper' && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">
                      Esper Enterprise ID (Required)
                    </label>
                    <input
                      type="text"
                      value={liveEnterpriseId}
                      onChange={(e) => setLiveEnterpriseId(e.target.value)}
                      placeholder="e.g. a1b2c3d4-5678-90ab-cdef-1234567890ab"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                  </div>
                )}

                {liveVendor === 'workspace_one' && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">
                      Workspace ONE Tenant Code (aw-tenant-code)
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={liveTenantApiKey}
                      onChange={(e) => setLiveTenantApiKey(e.target.value)}
                      placeholder="Optional REST API tenant key"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    Target Device ID / Serial (for Remote Sync or SOTI SendScript)
                  </label>
                  <input
                    type="text"
                    value={liveDeviceId}
                    onChange={(e) => setLiveDeviceId(e.target.value)}
                    placeholder="Optional until triggering Sync or SOTI Script push"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isDispatchingUem}
                    onClick={() => void handleDispatchLiveUem('ping')}
                    className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-900 text-xs font-semibold cursor-pointer"
                  >
                    {isDispatchingUem ? 'Connecting...' : 'Test Connection'}
                  </button>
                  <button
                    type="button"
                    disabled={isDispatchingUem}
                    onClick={() => void handleDispatchLiveUem('list_devices')}
                    className="min-h-[38px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    Pull Live Devices
                  </button>
                  <button
                    type="button"
                    disabled={isDispatchingUem}
                    onClick={() => void handleDispatchLiveUem('push_policy')}
                    className="min-h-[38px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    Push Active Policy
                  </button>
                  <button
                    type="button"
                    disabled={isDispatchingUem}
                    onClick={() => void handleDispatchLiveUem('sync_device')}
                    className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-blue-600" />
                    <span>Sync Device</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">
                  Live Tenant Response &amp; Enrolled Devices
                </span>
                {liveApiResponse && (
                  <span className="text-xs font-mono tabular-nums text-slate-600">
                    HTTP {liveApiResponse.status ?? '--'} · {liveApiResponse.durationMs ?? 0}ms ·{' '}
                    <strong className={liveApiResponse.ok ? 'text-emerald-700' : 'text-rose-700'}>
                      {liveApiResponse.ok ? 'OK' : 'ERROR'}
                    </strong>
                  </span>
                )}
              </div>

              {liveNormalizedDevices.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                        <th className="py-2 px-3">Device</th>
                        <th className="py-2 px-3">Serial</th>
                        <th className="py-2 px-3">OS</th>
                        <th className="py-2 px-3">State</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                      {liveNormalizedDevices.map((d) => (
                        <tr key={d.id}>
                          <td className="py-2 px-3 font-sans font-semibold text-slate-900">{d.name}</td>
                          <td className="py-2 px-3 text-slate-700">{d.serial}</td>
                          <td className="py-2 px-3 text-slate-600">{d.os}</td>
                          <td className="py-2 px-3 font-sans text-slate-700">{d.state}</td>
                          <td className="py-2 px-3 text-right font-sans">
                            <button
                              type="button"
                              disabled={isDispatchingUem}
                              onClick={() => {
                                setLiveDeviceId(d.id);
                                void handleDispatchLiveUem('sync_device', d.id);
                              }}
                              className="text-blue-700 hover:text-blue-900 font-semibold cursor-pointer"
                            >
                              Check-In
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <pre className="p-4 rounded-2xl bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-80 leading-relaxed">
                {liveApiResponse
                  ? JSON.stringify(liveApiResponse, null, 2)
                  : `// Ready to dispatch live HTTPS API requests to ${liveVendor.toUpperCase()}.\n// Click "Test Connection" or "Pull Live Devices" after pasting your short-lived Bearer token.\n// Server proxy enforces HTTPS-only port 443 and blocks private/internal networks.`}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: CAPABILITY DOMINANCE MATRIX */}
      {activeTab === 'matrix' && (
        <div className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-slate-900">
                Enterprise UEM Capability Coverage Matrix
              </div>
              <div className="text-xs text-slate-500">
                Every core operational strength of SOTI MobiControl, Microsoft Intune, Omnissa Workspace ONE, and Esper.io unified with PowerStage Pro&apos;s zero-agent USB staging.
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-2xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-semibold">
                  <th className="py-2.5 px-3.5">Enterprise Capability</th>
                  <th className="py-2.5 px-3.5 text-blue-800 bg-blue-50/70">PowerStage Pro</th>
                  <th className="py-2.5 px-3.5">SOTI MobiControl</th>
                  <th className="py-2.5 px-3.5">Microsoft Intune</th>
                  <th className="py-2.5 px-3.5">Workspace ONE</th>
                  <th className="py-2.5 px-3.5">Esper.io</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {UEM_PARITY_MATRIX.map((row) => (
                  <tr key={row.capability} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3.5 font-medium text-slate-900">{row.capability}</td>
                    <td className="py-2.5 px-3.5 font-semibold text-emerald-800 bg-blue-50/30">
                      {row.powerstage}
                    </td>
                    <td className="py-2.5 px-3.5 text-slate-600">{row.soti}</td>
                    <td className="py-2.5 px-3.5 text-slate-600">{row.intune}</td>
                    <td className="py-2.5 px-3.5 text-slate-600">{row.workspaceOne}</td>
                    <td className="py-2.5 px-3.5 text-slate-600">{row.esper}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-start gap-2.5 text-xs text-slate-600 pt-1">
            <AlertTriangle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>
              API snippets use environment variable placeholders (<code className="font-mono text-slate-800">$SOTI_TOKEN</code>, <code className="font-mono text-slate-800">$MS_GRAPH_ACCESS_TOKEN</code>, <code className="font-mono text-slate-800">$WS1_OAUTH_TOKEN</code>, <code className="font-mono text-slate-800">$ESPER_API_KEY</code>) so tenant credentials never sit inside browser storage or exported JSON files.
            </span>
          </div>
        </div>
      )}
      {/* TAB 8: REVERSE CROSS-UEM POLICY IMPORTER */}
      {activeTab === 'import' && (
        <div className="p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Reverse Cross-UEM Policy Importer (Paste Any Vendor → Translate to All 4)
              </h4>
              <p className="text-xs text-slate-600 mt-0.5">
                Drop in an exported Microsoft Intune JSON, Workspace ONE Freestyle/profile JSON, SOTI .cmd/JS script, or Esper Blueprint to normalize it into PowerStage&apos;s Unified Blueprint and re-export across competing platforms or push over USB.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5 text-blue-600" />
                <span>Upload Policy File</span>
                <input
                  type="file"
                  accept=".json,.cmd,.js,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    void file.text().then((txt) => {
                      setImportRawText(txt);
                      setImportError(null);
                      try {
                        const res = importVendorPolicyToUnifiedBlueprint(txt, importSourceVendor, bp);
                        setImportPreview(res);
                      } catch (err: unknown) {
                        setImportPreview(null);
                        setImportError(err instanceof Error ? err.message : 'Unable to parse file');
                      }
                    });
                    e.target.value = '';
                  }}
                />
              </label>

              <select
                value={importSourceVendor}
                onChange={(e) => setImportSourceVendor(e.target.value as UemImportSourceVendor)}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 cursor-pointer"
              >
                <option value="auto">Auto-Detect Source UEM</option>
                <option value="intune">Microsoft Intune (Graph JSON)</option>
                <option value="workspace_one">Workspace ONE (Freestyle / Profile)</option>
                <option value="soti">SOTI MobiControl (.cmd / JS)</option>
                <option value="esper">Esper.io (Blueprint JSON)</option>
              </select>
            </div>
          </div>

          {/* Sample Loaders */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 font-semibold">Load Sample Export:</span>
            {(
              [
                { id: 'intune', label: 'Intune Graph JSON' },
                { id: 'workspace_one', label: 'Workspace ONE DAG' },
                { id: 'soti', label: 'SOTI Script' },
                { id: 'esper', label: 'Esper Blueprint' },
              ] as const
            ).map((sample) => (
              <button
                key={sample.id}
                type="button"
                onClick={() => {
                  const raw = SAMPLE_VENDOR_POLICIES[sample.id];
                  setImportSourceVendor(sample.id);
                  setImportRawText(raw);
                  setImportError(null);
                  const res = importVendorPolicyToUnifiedBlueprint(raw, sample.id, bp);
                  setImportPreview(res);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-medium cursor-pointer"
              >
                {sample.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-7 space-y-3">
              <textarea
                value={importRawText}
                onChange={(e) => {
                  setImportRawText(e.target.value);
                  setImportError(null);
                }}
                rows={14}
                placeholder="Paste exported Intune JSON, Workspace ONE JSON, SOTI .cmd/JS script, or Esper Blueprint JSON here..."
                className="w-full p-4 rounded-2xl border border-slate-300 bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setImportError(null);
                    try {
                      const res = importVendorPolicyToUnifiedBlueprint(importRawText, importSourceVendor, bp);
                      setImportPreview(res);
                    } catch (err: unknown) {
                      setImportPreview(null);
                      setImportError(err instanceof Error ? err.message : 'Unable to parse policy');
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Parse &amp; Preview Translation
                </button>

                {importPreview && (
                  <button
                    type="button"
                    onClick={() => {
                      setBp(importPreview.blueprint);
                      if (importPreview.importedFreestyleSteps && importPreview.importedFreestyleSteps.length > 0) {
                        setFreestyleSteps(importPreview.importedFreestyleSteps);
                      }
                      saveActiveUemBlueprint(importPreview.blueprint);
                      setStatusNotice(
                        `Translated ${importPreview.detectedVendor.toUpperCase()} policy "${importPreview.blueprint.blueprintName}" into Unified Blueprint — now live across Intune, SOTI, Workspace ONE, Esper, and Day-0 Auto-Stage.`
                      );
                      onLogTelemetry?.(
                        'success',
                        `Cross-UEM imported ${importPreview.detectedVendor.toUpperCase()} policy "${importPreview.blueprint.blueprintName}"`
                      );
                      setActiveTab('unified');
                    }}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Apply &amp; Translate to All 4 UEMs
                  </button>
                )}
              </div>

              {importError && (
                <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800">
                  {importError}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 p-5 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
              <div className="flex items-center justify-between">
                <h5 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Parsed Normalization Preview
                </h5>
                {importPreview && (
                  <span className="font-mono text-[11px] font-bold text-blue-700">
                    SOURCE: {importPreview.detectedVendor.toUpperCase()}
                  </span>
                )}
              </div>

              {!importPreview ? (
                <p className="text-xs text-slate-500 leading-relaxed">
                  Click a sample or paste a vendor policy on the left, then click <strong>Parse &amp; Preview Translation</strong> to inspect mapped security, Wi-Fi, kiosk, and app rules before overwriting the active blueprint.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="text-xs text-slate-800 space-y-1">
                    <div>
                      Blueprint: <strong className="font-mono">{importPreview.blueprint.blueprintName}</strong>
                    </div>
                    <div>
                      Fleet Group: <strong className="font-mono">{importPreview.blueprint.fleetGroup}</strong>
                    </div>
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-700 border-t border-slate-200 pt-3">
                    {importPreview.summaryChanges.map((chg, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{chg}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="pt-2 border-t border-slate-200 text-[11px] text-slate-500">
                    Once applied, switch to any vendor tab (SOTI, Intune, Workspace ONE, Esper) to export the cross-translated artifacts immediately.
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {activeTab === 'activation_codes' && (
        <div className="p-6">
          <MdmActivationCodesPanel
            selectedProfile={selectedProfile}
            googleBearerToken={googleSdkAccessToken || zteAccessToken || null}
            onRequestGoogleScopes={connectGoogleSdkScopes}
            onLogTelemetry={onLogTelemetry}
          />
        </div>
      )}
    </section>
  );
};
